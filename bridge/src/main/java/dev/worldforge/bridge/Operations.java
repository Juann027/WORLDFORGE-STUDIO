package dev.worldforge.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.QuartPos;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.RandomState;
import net.neoforged.fml.ModList;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Operações permitidas. Amostragem roda numa thread própria; leituras de chunks carregados e teleporte, na thread do servidor. */
final class Operations {
    static final int MAX_POINTS = 128 * 128;
    static final int MAX_SIZE = 4096;
    static final int MAX_REGISTRY = 20000;
    private static final List<String> REGISTRIES = List.of("block", "biome", "dimension", "dimension_type", "noise_settings");

    private final BridgeConfig config;
    private final String bridgeVersion;

    Operations(BridgeConfig config, String bridgeVersion) { this.config = config; this.bridgeVersion = bridgeVersion; }

    JsonObject ping() {
        JsonObject o = new JsonObject();
        o.addProperty("app", "worldforge-bridge");
        o.addProperty("protocol", BridgeServer.PROTOCOL);
        return o;
    }

    JsonObject hello() {
        JsonObject o = ping();
        o.addProperty("bridgeVersion", bridgeVersion);
        o.addProperty("minecraft", SharedConstants.getCurrentVersion().getName());
        o.addProperty("loader", "neoforge");
        o.addProperty("loaderVersion", ModList.get().getModContainerById("neoforge").map(c -> c.getModInfo().getVersion().toString()).orElse("?"));
        JsonArray mods = new JsonArray();
        ModList.get().getMods().forEach(m -> { JsonObject j = new JsonObject(); j.addProperty("id", m.getModId()); j.addProperty("version", m.getVersion().toString()); mods.add(j); });
        o.add("mods", mods);
        JsonObject srv = new JsonObject();
        MinecraftServer server = WorldForgeBridge.server();
        srv.addProperty("running", server != null);
        if (server != null) {
            String name = server.getWorldData().getLevelName();
            srv.addProperty("levelName", name);
            srv.addProperty("disposable", isDisposable(name));
            srv.addProperty("players", server.getPlayerCount());
            JsonArray dims = new JsonArray();
            server.levelKeys().forEach(k -> dims.add(k.location().toString()));
            srv.add("dimensions", dims);
            JsonArray packs = new JsonArray();
            server.getPackRepository().getSelectedIds().stream().sorted().forEach(packs::add);
            srv.add("packs", packs);
        }
        o.add("server", srv);
        JsonArray opsArr = new JsonArray();
        for (String s : List.of("GET /v1/hello", "GET /v1/registry/{" + String.join("|", REGISTRIES) + "}", "GET /v1/content/{" + String.join("|", Content.KINDS) + "}?q=&ns=&mod=&offset=&limit=&registry=", "POST /v1/sample/start", "GET /v1/sample/status?id=&have=", "POST /v1/sample/cancel", "POST /v1/sample", "POST /v1/teleport", "POST /v1/apply", "GET /v1/apply/status", "POST /v1/preview/cancel", "POST /v1/preview/move", "GET /v1/worlds", "POST /v1/worlds/protect", "POST /v1/worlds/delete", "POST /v1/worlds/retention")) opsArr.add(s);
        o.add("operations", opsArr);
        JsonObject lim = new JsonObject();
        lim.addProperty("maxPoints", MAX_POINTS);
        lim.addProperty("samplerThreads", Sampler.threads());
        lim.addProperty("maxSize", MAX_SIZE);
        lim.addProperty("maxBody", BridgeServer.MAX_BODY);
        o.add("limits", lim);
        return o;
    }

    JsonObject registry(String name) {
        if (!REGISTRIES.contains(name)) throw new BridgeException(404, "registry não exposto: " + name);
        JsonArray ids = new JsonArray();
        if (name.equals("block")) {
            BuiltInRegistries.BLOCK.keySet().stream().map(ResourceLocation::toString).sorted().limit(MAX_REGISTRY).forEach(ids::add);
        } else {
            MinecraftServer server = requireServer();
            if (name.equals("dimension")) server.levelKeys().stream().map(k -> k.location().toString()).sorted().forEach(ids::add);
            else {
                Registry<?> reg = switch (name) {
                    case "biome" -> server.registryAccess().registryOrThrow(Registries.BIOME);
                    case "dimension_type" -> server.registryAccess().registryOrThrow(Registries.DIMENSION_TYPE);
                    default -> server.registryAccess().registryOrThrow(Registries.NOISE_SETTINGS);
                };
                reg.keySet().stream().map(ResourceLocation::toString).sorted().limit(MAX_REGISTRY).forEach(ids::add);
            }
        }
        JsonObject o = new JsonObject();
        o.addProperty("registry", "minecraft:" + name);
        o.addProperty("count", ids.size());
        o.add("ids", ids);
        return o;
    }

    /** Conteúdo vanilla + mods com busca (q), namespace (ns), mod e paginação (offset/limit). */
    JsonObject content(String kind, Map<String, String> params) { return Content.query(kind, params); }

    // ---- amostragem nativa por job (progressiva, cancelável) ----
    private final ExecutorService jobRunner = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(r, "WorldForge-Sampler-Job"); t.setDaemon(true); t.setPriority(Thread.MIN_PRIORITY); return t; });
    private volatile Sampler.Job current;

    /** Inicia uma amostra. Uma por vez: a anterior é cancelada (nada acumula na fila). */
    JsonObject sampleStart(JsonObject req) {
        MinecraftServer server = requireServer();
        ServerLevel level = level(server, str(req, "dimension", "minecraft:overworld"));
        Sampler.Mode mode = Sampler.Mode.parse(str(req, "mode", "balanced"));
        Sampler.Plan plan = Sampler.plan(num(req, "centerX", 0), num(req, "centerZ", 0), num(req, "size", 512), num(req, "step", 4), mode);
        Sampler.GenSource src = Sampler.GenSource.of(level.dimension().location().toString(), level.getChunkSource().getGenerator(),
            level.getChunkSource().randomState(), level, level.getSeed());
        Sampler.Job old = current;
        if (old != null) old.cancel("substituída por nova amostra");
        Sampler.Job job = new Sampler.Job(src, plan, mode, loadedReader(server, level));
        current = job;
        jobRunner.execute(() -> { if (!job.stop()) job.run(); else job.state = "cancelled"; });
        return job.status(Integer.MAX_VALUE);
    }

    JsonObject sampleStatus(String id, int have) {
        Sampler.Job job = current;
        if (job == null || !job.id.equals(id)) throw new BridgeException(404, "amostra " + id + " não existe mais (substituída ou Bridge reiniciado)");
        job.lastPollNs = System.nanoTime();
        return job.status(have);
    }

    JsonObject sampleCancel(JsonObject req) {
        Sampler.Job job = current;
        String id = str(req, "id", "");
        if (job != null && (id.isEmpty() || job.id.equals(id))) job.cancel("cancelada pelo editor");
        JsonObject o = new JsonObject();
        o.addProperty("ok", true);
        return o;
    }

    /** Compatibilidade (protocolo 1): modo fast, espera até 20 s pela primeira grade completa. */
    JsonObject sample(JsonObject req) {
        if (!req.has("mode")) req.addProperty("mode", "fast");
        String id = sampleStart(req).get("id").getAsString();
        long end = System.nanoTime() + 20_000_000_000L;
        while (System.nanoTime() < end) {
            Sampler.Job job = current;
            if (job == null || !job.id.equals(id)) throw new BridgeException(409, "amostra substituída");
            job.lastPollNs = System.nanoTime();
            if (!job.state.equals("running")) {
                if (job.latest != null) return job.latest;
                throw new BridgeException(500, "amostra " + job.state + (job.error != null ? ": " + job.error : ""));
            }
            try { Thread.sleep(100); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        current.cancel("tempo da chamada síncrona esgotado");
        throw new BridgeException(504, "amostra rápida não terminou em 20 s; use /v1/sample/start (progressiva)");
    }

    /**
     * Chunks já carregados: lidos na thread do servidor em fatias de no máximo 2 ms, sem gerar nada.
     * Se o servidor não atender em 500 ms (ocupado/travado), desiste e o gerador cobre os pontos restantes.
     */
    private static Sampler.LoadedReader loadedReader(MinecraftServer server, ServerLevel level) {
        return (points, cancelled) -> {
            Map<Long, Sampler.Col> out = new java.util.concurrent.ConcurrentHashMap<>();
            java.util.concurrent.atomic.AtomicInteger next = new java.util.concurrent.atomic.AtomicInteger();
            AtomicBoolean abandon = new AtomicBoolean();
            while (next.get() < points.length && !cancelled.getAsBoolean()) {
                CompletableFuture<Void> f = server.submit(() -> {
                    if (abandon.get()) return;
                    long end = System.nanoTime() + 2_000_000;
                    BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
                    while (System.nanoTime() < end) {
                        int i = next.getAndIncrement();
                        if (i >= points.length) return;
                        int x = Sampler.px(points[i]), z = Sampler.pz(points[i]);
                        LevelChunk c = level.getChunkSource().getChunkNow(x >> 4, z >> 4);
                        if (c == null) continue;
                        int y = c.getHeight(Heightmap.Types.OCEAN_FLOOR, x & 15, z & 15);
                        BlockState top = c.getBlockState(pos.set(x, y, z));
                        boolean water = !c.getBlockState(pos.set(x, y + 1, z)).getFluidState().isEmpty();
                        String biome = c.getNoiseBiome(QuartPos.fromBlock(x), QuartPos.fromBlock(y), QuartPos.fromBlock(z)).unwrapKey().map(k -> k.location().toString()).orElse("?");
                        out.put(points[i], new Sampler.Col(y, water, BuiltInRegistries.BLOCK.getKey(top.getBlock()).toString(), biome, 'l'));
                    }
                });
                try { f.get(500, TimeUnit.MILLISECONDS); }
                catch (Exception e) { abandon.set(true); break; }
            }
            return out;
        };
    }

    JsonObject teleport(JsonObject req) {
        MinecraftServer server = requireServer();
        String name = server.getWorldData().getLevelName();
        if (!isDisposable(name)) throw new BridgeException(409, "mundo '" + name + "' não é descartável (prefixo '" + config.disposablePrefix() + "'); teleporte gera chunks e altera o save");
        ServerLevel level = level(server, str(req, "dimension", "minecraft:overworld"));
        int x = num(req, "x", 0), z = num(req, "z", 0);
        try {
            String who = server.submit(() -> {
                List<ServerPlayer> players = server.getPlayerList().getPlayers();
                if (players.isEmpty()) throw new BridgeException(409, "nenhum jogador conectado");
                ServerPlayer p = players.get(0);
                ChunkGenerator gen = level.getChunkSource().getGenerator();
                int y = gen.getBaseHeight(x, z, Heightmap.Types.WORLD_SURFACE_WG, level, level.getChunkSource().randomState()) + 1;
                p.teleportTo(level, x + 0.5, y, z + 0.5, p.getYRot(), p.getXRot());
                return p.getGameProfile().getName();
            }).get(10, TimeUnit.SECONDS);
            JsonObject o = new JsonObject();
            o.addProperty("ok", true);
            o.addProperty("player", who);
            return o;
        } catch (java.util.concurrent.ExecutionException e) {
            throw e.getCause() instanceof BridgeException b ? b : new BridgeException(500, String.valueOf(e.getCause()));
        } catch (Exception e) {
            throw new BridgeException(504, "teleporte não concluído: " + e);
        }
    }

    // ---- Preview in Minecraft: mundo descartável com o datapack (só no cliente) ----
    JsonObject apply(JsonObject req) {
        if (!net.neoforged.fml.loading.FMLEnvironment.dist.isClient())
            throw new BridgeException(409, "apply só no cliente (singleplayer); em servidor dedicado copie o datapack manualmente");
        return ClientWorlds.apply(req, config);
    }

    JsonObject applyStatus() {
        if (!net.neoforged.fml.loading.FMLEnvironment.dist.isClient()) throw new BridgeException(409, "apply só no cliente");
        return ClientWorlds.status();
    }

    JsonObject previewCancel(JsonObject req) { clientOnly(); return ClientWorlds.cancel(req); }
    JsonObject previewMove(JsonObject req) { clientOnly(); return ClientWorlds.move(req); }

    // ---- Test Worlds Manager (0.9.1) ----
    private static void clientOnly() { if (!net.neoforged.fml.loading.FMLEnvironment.dist.isClient()) throw new BridgeException(409, "gerência de mundos só no cliente"); }
    JsonObject worlds() { clientOnly(); return ClientWorlds.worlds(config); }
    JsonObject worldsProtect(JsonObject req) { clientOnly(); return ClientWorlds.protect(req, config); }
    JsonObject worldsDelete(JsonObject req) { clientOnly(); return ClientWorlds.delete(req, config); }
    JsonObject worldsRetention(JsonObject req) { clientOnly(); return ClientWorlds.retention(req, config); }

    private boolean isDisposable(String levelName) {
        return config.allowAnyWorld() || levelName.toLowerCase(Locale.ROOT).startsWith(config.disposablePrefix().toLowerCase(Locale.ROOT));
    }

    private static boolean blocksMotion(BlockState s) { return s.blocksMotion(); }

    private static MinecraftServer requireServer() {
        MinecraftServer s = WorldForgeBridge.server();
        if (s == null) throw new BridgeException(409, "nenhum mundo aberto; entre num mundo de teste");
        return s;
    }

    private static ServerLevel level(MinecraftServer server, String id) {
        ResourceLocation rl = ResourceLocation.tryParse(id);
        if (rl == null) throw new BridgeException(400, "dimensão inválida: " + id);
        ServerLevel level = server.getLevel(ResourceKey.create(Registries.DIMENSION, rl));
        if (level == null) throw new BridgeException(404, "dimensão não carregada: " + id);
        return level;
    }

    private static int idx(Map<String, Integer> pal, String key) { return pal.computeIfAbsent(key, k -> pal.size()); }
    private static JsonArray arr(int[] a) { JsonArray j = new JsonArray(a.length); for (int v : a) j.add(v); return j; }
    private static JsonArray keys(Map<String, Integer> m) { JsonArray j = new JsonArray(); m.keySet().forEach(j::add); return j; }
    private static String str(JsonObject o, String k, String d) { return o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsString() : d; }
    private static int num(JsonObject o, String k, int d) {
        try { return o.has(k) ? (int) Math.max(-30_000_000, Math.min(30_000_000, o.get(k).getAsLong())) : d; }
        catch (RuntimeException e) { throw new BridgeException(400, "campo numérico inválido: " + k); }
    }
}
