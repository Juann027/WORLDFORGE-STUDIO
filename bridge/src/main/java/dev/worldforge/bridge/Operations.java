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
import net.minecraft.world.level.NoiseColumn;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.RandomState;
import net.neoforged.fml.ModList;

import java.util.LinkedHashMap;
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
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(r, "WorldForge-Bridge-Sampler"); t.setDaemon(true); t.setPriority(Thread.MIN_PRIORITY); return t; });
    private final AtomicBoolean busy = new AtomicBoolean();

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
        }
        o.add("server", srv);
        JsonArray opsArr = new JsonArray();
        for (String s : List.of("GET /v1/hello", "GET /v1/registry/{" + String.join("|", REGISTRIES) + "}", "POST /v1/sample", "POST /v1/teleport")) opsArr.add(s);
        o.add("operations", opsArr);
        JsonObject lim = new JsonObject();
        lim.addProperty("maxPoints", MAX_POINTS);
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

    JsonObject sample(JsonObject req) {
        MinecraftServer server = requireServer();
        ServerLevel level = level(server, str(req, "dimension", "minecraft:overworld"));
        int step = Math.max(1, num(req, "step", 4));
        int size = Math.min(MAX_SIZE, Math.max(step, num(req, "size", 256)));
        int n = (int) Math.ceil(size / (double) step);
        if ((long) n * n > MAX_POINTS) n = (int) Math.floor(Math.sqrt(MAX_POINTS));
        int half = (n * step) / 2;
        int ox = num(req, "centerX", 0) - half, oz = num(req, "centerZ", 0) - half;
        if (!busy.compareAndSet(false, true)) throw new BridgeException(429, "amostra em andamento");
        try {
            final int w = n;
            return CompletableFuture.supplyAsync(() -> sampleOff(server, level, ox, oz, w, step), worker).get(60, TimeUnit.SECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            throw new BridgeException(504, "amostra excedeu 60 s; reduza size ou aumente step");
        } catch (java.util.concurrent.ExecutionException e) {
            throw e.getCause() instanceof RuntimeException r ? r : new RuntimeException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BridgeException(503, "interrompido");
        } finally {
            busy.set(false);
        }
    }

    /** Fora da thread do servidor: só funções puras do gerador (coluna base + bioma do ruído). Não gera nem salva chunks. */
    private JsonObject sampleOff(MinecraftServer server, ServerLevel level, int ox, int oz, int n, int step) {
        ChunkGenerator gen = level.getChunkSource().getGenerator();
        RandomState rs = level.getChunkSource().randomState();
        int minY = gen.getMinY(), maxY = minY + gen.getGenDepth() - 1, sea = gen.getSeaLevel();
        int[] heights = new int[n * n], water = new int[n * n], biomes = new int[n * n], surface = new int[n * n];
        Map<String, Integer> biomePal = new LinkedHashMap<>(), surfPal = new LinkedHashMap<>();
        for (int j = 0; j < n; j++) {
            for (int i = 0; i < n; i++) {
                int x = ox + i * step, z = oz + j * step, k = j * n + i;
                NoiseColumn col = gen.getBaseColumn(x, z, level, rs);
                int y = maxY;
                while (y > minY && col.getBlock(y).isAir()) y--;
                boolean fluid = false;
                while (y > minY && !col.getBlock(y).getFluidState().isEmpty() && !blocksMotion(col.getBlock(y))) { fluid = true; y--; }
                heights[k] = y;
                water[k] = fluid ? 1 : 0;
                surface[k] = idx(surfPal, BuiltInRegistries.BLOCK.getKey(col.getBlock(y).getBlock()).toString());
                Holder<Biome> b = gen.getBiomeSource().getNoiseBiome(QuartPos.fromBlock(x), QuartPos.fromBlock(Math.max(y, sea)), QuartPos.fromBlock(z), rs.sampler());
                biomes[k] = idx(biomePal, b.unwrapKey().map(key -> key.location().toString()).orElse("?"));
            }
        }
        int loaded = refineLoadedSurface(server, level, ox, oz, n, step, heights, surface, surfPal);
        JsonObject o = new JsonObject();
        o.addProperty("source", "native");
        o.addProperty("dimension", level.dimension().location().toString());
        o.addProperty("originX", ox);
        o.addProperty("originZ", oz);
        o.addProperty("step", step);
        o.addProperty("width", n);
        o.addProperty("depth", n);
        o.addProperty("seaLevel", sea);
        o.add("heights", arr(heights));
        o.add("water", arr(water));
        o.add("biomePalette", keys(biomePal));
        o.add("biomes", arr(biomes));
        o.add("surfacePalette", keys(surfPal));
        o.add("surface", arr(surface));
        o.addProperty("surfaceSource", loaded == 0 ? "base" : loaded == n * n ? "loaded" : "mixed:" + loaded);
        return o;
    }

    /** Na thread do servidor e apenas para chunks JÁ carregados: troca o bloco base pelo bloco real (com surface rules). */
    private int refineLoadedSurface(MinecraftServer server, ServerLevel level, int ox, int oz, int n, int step, int[] heights, int[] surface, Map<String, Integer> pal) {
        try {
            return server.submit(() -> {
                int c = 0;
                BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
                for (int k = 0; k < n * n; k++) {
                    int x = ox + (k % n) * step, z = oz + (k / n) * step;
                    LevelChunk chunk = level.getChunkSource().getChunkNow(x >> 4, z >> 4);
                    if (chunk == null) continue;
                    BlockState s = chunk.getBlockState(pos.set(x, heights[k], z));
                    if (s.isAir()) continue;
                    surface[k] = idx(pal, BuiltInRegistries.BLOCK.getKey(s.getBlock()).toString());
                    c++;
                }
                return c;
            }).get(5, TimeUnit.SECONDS);
        } catch (Exception e) {
            return 0;
        }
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
