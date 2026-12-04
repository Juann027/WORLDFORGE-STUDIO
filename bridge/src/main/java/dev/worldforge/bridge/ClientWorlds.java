package dev.worldforge.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.storage.LevelResource;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.common.NeoForge;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;

/**
 * "Preview in Minecraft" (só cliente). Cria um mundo NOVO e descartável "wf-<ns>-<hash>" com o datapack exportado.
 * Regras: nunca escreve em mundos existentes, exceto os criados por aqui (marcador worldforge-disposable.json);
 * nunca sai de um mundo que não seja descartável; o mesmo datapack (mesmo hash) reabre o mesmo mundo.
 * Worldgen novo exige mundo novo no 1.21.1: não há hot reload.
 */
final class ClientWorlds {
    static final String MARKER = "worldforge-disposable.json";
    private static final Pattern NS = Pattern.compile("^[a-z0-9_][a-z0-9_.-]{0,63}$");
    private static final Pattern FILE = Pattern.compile("^(pack\\.mcmeta|data/[a-z0-9_][a-z0-9_.-]*/[a-z0-9_][a-z0-9_./-]*\\.json)$");
    /** Binários aceitos: só Structure NBT (gzip) em data/<ns>/structure/. Limites espelham project-core/structures.ts. */
    private static final Pattern BINARY = Pattern.compile("^data/[a-z0-9_][a-z0-9_.-]*/structure/[a-z0-9_][a-z0-9_./-]*\\.nbt$");
    static final int MAX_FILES = 2048;
    static final int MAX_TEXT_TOTAL = 4 * 1024 * 1024;
    static final int MAX_BINARY = 1024 * 1024;
    static final int MAX_BINARY_TOTAL = 3 * 1024 * 1024;

    private static volatile String state = "idle"; // idle|leaving|creating|opening|ready|failed
    private static volatile String world, dimension, error, action;
    private static volatile long seed;
    private static boolean listening;
    private static volatile NativePreview.Session session;
    private static volatile String leavingWorld;
    private static volatile boolean cancelRequested;
    private static volatile long closingAt, closedMs;
    private static MinecraftServer exitServer;
    private static final java.util.concurrent.ExecutorService EXIT = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread worker = new Thread(r, "WorldForge-Preview-Exit");
        worker.setDaemon(true);
        return worker;
    });

    static synchronized JsonObject apply(JsonObject req, BridgeConfig config) {
        Minecraft mc = Minecraft.getInstance();
        String ns = req.has("namespace") ? req.get("namespace").getAsString() : "";
        if (!NS.matcher(ns).matches() || ns.contains("..")) throw new BridgeException(400, "namespace inválido");
        if (busyTransition()) throw new BridgeException(409, "já existe um preview em preparação ou encerramento");
        String requestedDimension = req.has("dimension") ? req.get("dimension").getAsString() : ns + ":islands";
        long requestedSeed;
        try { requestedSeed = Long.parseLong(req.get("seed").getAsString()); } catch (RuntimeException e) { throw new BridgeException(400, "seed inválida"); }
        if (!req.has("files") || !req.get("files").isJsonObject()) throw new BridgeException(400, "files ausente");
        Map<String, byte[]> files = new TreeMap<>();
        long text = 0, bin = 0;
        for (Map.Entry<String, JsonElement> e : req.getAsJsonObject("files").entrySet()) {
            String p = e.getKey();
            if (!FILE.matcher(p).matches() || p.contains("..") || p.contains("//")) throw new BridgeException(400, "caminho não permitido: " + p);
            String content = e.getValue().getAsString();
            try { JsonParser.parseString(content); } catch (RuntimeException ex) { throw new BridgeException(400, "JSON inválido: " + p); }
            byte[] b = content.getBytes(StandardCharsets.UTF_8);
            text += b.length;
            files.put(p, b);
        }
        if (req.has("binaries")) {
            if (!req.get("binaries").isJsonObject()) throw new BridgeException(400, "binaries inválido");
            for (Map.Entry<String, JsonElement> e : req.getAsJsonObject("binaries").entrySet()) {
                String p = e.getKey();
                if (!BINARY.matcher(p).matches() || p.contains("..") || p.contains("//") || files.containsKey(p)) throw new BridgeException(400, "binário não permitido: " + p);
                byte[] b = decodeNbt(p, e.getValue().getAsString());
                bin += b.length;
                files.put(p, b);
            }
        }
        if (text > MAX_TEXT_TOTAL || bin > MAX_BINARY_TOTAL) throw new BridgeException(413, "datapack excede o limite (texto ≤ 4 MiB, NBT ≤ 3 MiB)");
        if (files.isEmpty() || files.size() > MAX_FILES || !files.containsKey("pack.mcmeta")) throw new BridgeException(400, "datapack precisa de pack.mcmeta e ≤ " + MAX_FILES + " arquivos");
        String hash = hash(files, requestedSeed);
        JsonObject options = req.has("preview") ? req.getAsJsonObject("preview") : null;
        PreviewBudget budget = options == null ? null : PreviewBudget.read(options);
        String name = config.disposablePrefix() + ns.replace('.', '_') + "-" + hash.substring(0, 8) + (budget == null ? "" : budget.saveSuffix());
        Path saves = mc.getLevelSource().getBaseDir();
        Path dir = saves.resolve(name).normalize();
        if (!dir.getParent().equals(saves.normalize())) throw new BridgeException(400, "nome de mundo inválido");

        String current = mc.getSingleplayerServer() != null ? mc.getSingleplayerServer().getWorldData().getLevelName() : null;
        String currentDir = mc.getSingleplayerServer() != null ? mc.getSingleplayerServer().getWorldPath(net.minecraft.world.level.storage.LevelResource.ROOT).normalize().getFileName().toString() : null;
        if (mc.level != null && mc.getSingleplayerServer() == null) throw new BridgeException(409, "conectado a um servidor multiplayer: saia para o menu e tente de novo");
        if (current != null && (currentDir == null || !currentDir.startsWith(config.disposablePrefix()) ||
                DisposableWorlds.marker(DisposableWorlds.resolve(saves,currentDir)) == null))
            throw new BridgeException(409, "saia de seu mundo atual antes de iniciar um preview");

        boolean exists = Files.exists(dir, java.nio.file.LinkOption.NOFOLLOW_LINKS);
        JsonObject marker = exists ? DisposableWorlds.marker(dir) : null;
        if (exists && (marker==null || !marker.has("datapackSha256") || !hash.equals(marker.get("datapackSha256").getAsString())))
            throw new BridgeException(409, "pasta de preview existente sem marcador/hash correspondente");
        NativePreview.Session next = budget == null ? null : newSession(name,requestedDimension,options,budget);
        if (!exists) writePack(dir, ns, files, hash, requestedDimension, requestedSeed);
        world=name; dimension=requestedDimension; seed=requestedSeed;
        session=next; error=null; cancelRequested=false; closedMs=0; closingAt=0;
        leavingWorld=currentDir;
        action=name.equals(currentDir)?"already-open":exists?"open-existing":"create";
        state=name.equals(currentDir)?(session==null?"ready":"arming"):current!=null?"leaving":exists?"opening":"creating";
        listen();
        runRetention(config);
        return status();
    }

    /** Base64 → bytes; exige gzip válido que o leitor NBT do Minecraft aceite (com limite de memória). Bytes ficam intactos. */
    static byte[] decodeNbt(String path, String b64) {
        byte[] b;
        try { b = java.util.Base64.getDecoder().decode(b64); } catch (IllegalArgumentException e) { throw new BridgeException(400, "base64 inválido: " + path); }
        if (b.length == 0 || b.length > MAX_BINARY) throw new BridgeException(413, "NBT acima de " + (MAX_BINARY / 1024) + " KiB: " + path);
        try {
            net.minecraft.nbt.CompoundTag tag = net.minecraft.nbt.NbtIo.readCompressed(new java.io.ByteArrayInputStream(b), net.minecraft.nbt.NbtAccounter.create(64L * 1024 * 1024));
            if (!tag.contains("size", net.minecraft.nbt.Tag.TAG_LIST)) throw new IOException("sem size");
        } catch (IOException | RuntimeException e) { throw new BridgeException(400, "Structure NBT inválido: " + path); }
        return b;
    }

    private static void writePack(Path dir, String ns, Map<String, byte[]> files, String hash, String dimension, long seed) {
        try {
            Path pack = dir.resolve("datapacks").resolve("worldforge_" + ns).normalize();
            for (Map.Entry<String, byte[]> e : files.entrySet()) {
                Path f = pack.resolve(e.getKey()).normalize();
                if (!f.startsWith(pack)) throw new BridgeException(400, "caminho fora do datapack");
                Files.createDirectories(f.getParent());
                Files.write(f, e.getValue());
            }
            JsonObject m = new JsonObject();
            m.addProperty("createdBy", "worldforge_bridge");
            m.addProperty("namespace", ns);
            m.addProperty("dimension", dimension);
            m.addProperty("seed", seed);
            m.addProperty("datapackSha256", hash);
            m.addProperty("createdAt", System.currentTimeMillis());
            Files.writeString(dir.resolve(MARKER), new Gson().toJson(m));
        } catch (IOException e) {
            throw new BridgeException(500, "não foi possível gravar o datapack: " + e.getMessage());
        }
    }

    /** sha256(seed, (caminho \0 bytes \0)* em ordem) — texto em UTF-8, igual ao previewWorldKey do editor. */
    static String hash(Map<String, byte[]> files, long seed) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            md.update(Long.toString(seed).getBytes(StandardCharsets.UTF_8));
            for (Map.Entry<String, byte[]> e : files.entrySet()) {
                md.update(e.getKey().getBytes(StandardCharsets.UTF_8)); md.update((byte) 0);
                md.update(e.getValue()); md.update((byte) 0);
            }
            return HexFormat.of().formatHex(md.digest());
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    private static synchronized void listen() {
        if (listening) return;
        listening = true;
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> tick());
    }

    private static boolean busyTransition() {
        return !java.util.Set.of("idle","ready","closed","failed").contains(state);
    }

    private static NativePreview.Session newSession(String world,String dimension,JsonObject opts,PreviewBudget budget) {
        ResourceLocation id=ResourceLocation.tryParse(dimension);
        if(id==null || opts==null) throw new BridgeException(400,"dimensão ou perfil de preview inválido");
        try {
            int x=opts.has("x")?opts.getAsJsonPrimitive("x").getAsBigDecimal().intValueExact():0;
            int z=opts.has("z")?opts.getAsJsonPrimitive("z").getAsBigDecimal().intValueExact():0;
            if(x < -29_999_968 || x > 29_999_968 || z < -29_999_968 || z > 29_999_968) throw new ArithmeticException();
            return new NativePreview.Session(world,id,x,z,budget);
        } catch(ArithmeticException | IllegalStateException e) { throw new BridgeException(400,"coordenadas inválidas para o preview"); }
    }

    static synchronized JsonObject move(JsonObject req) {
        var server=Minecraft.getInstance().getSingleplayerServer();
        if(!state.equals("ready") || session==null || server==null || NativePreview.forServer(server)!=session)
            throw new BridgeException(409,"abra primeiro uma sessão de preview adaptativo");
        String target=req.has("dimension")?req.get("dimension").getAsString():dimension;
        session=newSession(world,target,req,session.budget);
        dimension=target; cancelRequested=false; action="move"; state="arming";
        return status();
    }

    static synchronized JsonObject cancel(JsonObject req) {
        if(session==null || state.equals("closed") || state.equals("idle")) return status();
        if(req.has("id") && !Long.toString(session.id).equals(req.get("id").getAsString()))
            throw new BridgeException(409,"a solicitação pertence a outro preview");
        if(!cancelRequested) {
            cancelRequested=true;
            closingAt=System.nanoTime();
            session.stopping=true;
        }
        return status();
    }

    private static String worldId(MinecraftServer server) {
        return server==null?null:server.getWorldPath(LevelResource.ROOT).normalize().getFileName().toString();
    }

    /** halt pode aguardar o servidor integrado; fica fora do cliente. Desconecta só após o save terminar. */
    private static boolean leave(Minecraft mc,String expected) {
        var server=mc.getSingleplayerServer();
        if(server==null || !worldId(server).equals(expected)) return true;
        if(!server.isShutdown() || server.getRunningThread().isAlive()) {
            NativePreview.Session closing=NativePreview.forServer(server);
            if(closing!=null) closing.stopping=true;
            if(exitServer!=server) {
                exitServer=server;
                EXIT.execute(()->{
                    try { server.halt(false); }
                    catch(RuntimeException ex) { WorldForgeBridge.LOG.error("[WorldForge] Encerramento do preview",ex); }
                });
            }
            return false;
        }
        mc.disconnect();
        exitServer=null;
        return true;
    }

    private static void enterNative(Minecraft mc) {
        var s=session;
        if(s==null){state="ready";return;}
        NativePreview.activate(s,mc.getSingleplayerServer());
        state="preparing";
    }

    /** Coordena recursos de cliente. Geração e teleporte seguro acontecem no tick de servidor. */
    private static void tick() {
        Minecraft mc = Minecraft.getInstance();
        try {
            if(cancelRequested) {
                state="closing";
                String current=worldId(mc.getSingleplayerServer());
                if(current!=null && (current.equals(world)||current.equals(leavingWorld)) && !leave(mc,current)) return;
                NativePreview.activate(null,null);
                state="closed";
                closedMs=java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-closingAt);
                cancelRequested=false;
                return;
            }
            switch (state) {
                case "leaving" -> {
                    if(leave(mc,leavingWorld)) state=action.equals("create")?"creating":"opening";
                }
                case "arming" -> enterNative(mc);
                case "creating" -> {
                    if (mc.level != null || mc.getSingleplayerServer() != null) return;
                    state = "loading";
                    NativePreview.activate(session,null);
                    LevelSettings ls = new LevelSettings(world, GameType.CREATIVE, false, session==null?Difficulty.PEACEFUL:Difficulty.NORMAL,
                        true, new GameRules(), WorldDataConfiguration.DEFAULT);
                    mc.createWorldOpenFlows().createFreshLevel(world, ls, new WorldOptions(seed, false, false), WorldPresets::createNormalWorldDimensions, mc.screen);
                }
                case "opening" -> {
                    if (mc.level != null || mc.getSingleplayerServer() != null) return;
                    state = "loading";
                    NativePreview.activate(session,null);
                    mc.createWorldOpenFlows().openWorld(world, () -> { state = "failed"; error = "abertura cancelada/falhou"; });
                }
                case "loading" -> {
                    var srv = mc.getSingleplayerServer();
                    if(srv!=null && mc.player!=null && world.equals(worldId(srv))) {
                        if(session==null) state="ready";
                        else {
                            NativePreview.bind(srv);
                            state="preparing";
                        }
                    }
                }
                case "preparing", "arriving", "ready" -> {
                    var s=session;
                    if(s==null) return;
                    if(mc.getSingleplayerServer()==null || !world.equals(worldId(mc.getSingleplayerServer()))) {
                        NativePreview.activate(null,null);
                        state="closed";
                        return;
                    }
                    state=s.phase;
                    if(s.error!=null) error=s.error;
                    if(mc.level!=null && mc.player!=null && mc.level.dimension().equals(s.destination)) {
                        var chunks=mc.level.getChunkSource();
                        s.clientLoaded=chunks.getLoadedChunksCount();
                        var pos=s.landing;
                        if(state.equals("arriving") && pos!=null && Math.abs(mc.player.getX()-pos.getX()-0.5)<0.8 &&
                                Math.abs(mc.player.getZ()-pos.getZ()-0.5)<0.8) {
                            if(chunks.getChunk(pos.getX()>>4,pos.getZ()>>4,ChunkStatus.FULL,false)!=null) s.received=true;
                            else {
                                mc.player.setDeltaMovement(net.minecraft.world.phys.Vec3.ZERO);
                                if(Math.abs(mc.player.getY()-pos.getY())>0.5)
                                    mc.player.setPos(pos.getX()+0.5,pos.getY(),pos.getZ()+0.5);
                            }
                        }
                    }
                }
                default -> { }
            }
        } catch (RuntimeException e) {
            state = "failed";
            error = e.toString();
            WorldForgeBridge.LOG.error("[WorldForge] Preview in Minecraft falhou", e);
        }
    }

    // ---- Test Worlds Manager (0.9.1): listar/proteger/excluir mundos descartáveis; disco fora da thread do render ----
    private static final java.util.concurrent.ExecutorService DISK = java.util.concurrent.Executors.newSingleThreadExecutor((r) -> { Thread t = new Thread(r, "WorldForge-Worlds"); t.setDaemon(true); return t; });
    private static volatile int retentionDays = -1;

    private static Path saves() { return Minecraft.getInstance().getLevelSource().getBaseDir(); }

    /** Mundo aberto + destino de um Preview em andamento: nunca excluíveis. */
    private static java.util.Set<String> busy() {
        java.util.Set<String> s = new java.util.HashSet<>();
        var srv = Minecraft.getInstance().getSingleplayerServer();
        if (srv != null) s.add(srv.getWorldPath(net.minecraft.world.level.storage.LevelResource.ROOT).normalize().getFileName().toString());
        if (world != null && busyTransition()) s.add(world);
        return s;
    }

    /** Executa no thread de disco (nunca no render/servidor) e espera o resultado com limite. */
    private static <T> T onDisk(java.util.concurrent.Callable<T> c) {
        try { return DISK.submit(c).get(120, java.util.concurrent.TimeUnit.SECONDS); }
        catch (java.util.concurrent.ExecutionException e) { if (e.getCause() instanceof BridgeException b) throw b; throw new BridgeException(500, String.valueOf(e.getCause())); }
        catch (java.util.concurrent.TimeoutException e) { throw new BridgeException(504, "operação de disco demorou demais (continua em segundo plano)"); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new BridgeException(500, "interrompido"); }
    }

    static int retentionDays(BridgeConfig c) {
        if (retentionDays < 0) {
            java.util.Properties p = new java.util.Properties();
            try (var r = Files.newBufferedReader(c.dir().resolve("worlds.properties"))) { p.load(r); } catch (IOException ignored) { }
            try { retentionDays = Math.max(0, Integer.parseInt(p.getProperty("retentionDays", "0").trim())); } catch (NumberFormatException e) { retentionDays = 0; }
        }
        return retentionDays;
    }

    static JsonObject worlds(BridgeConfig c) {
        java.util.Set<String> b = busy();
        JsonObject o = onDisk(() -> DisposableWorlds.list(saves(), b, c.disposablePrefix()));
        o.addProperty("retentionDays", retentionDays(c));
        o.addProperty("saves", saves().toAbsolutePath().toString());
        return o;
    }

    static JsonObject protect(JsonObject req, BridgeConfig c) {
        String name = req.has("name") ? req.get("name").getAsString() : null;
        boolean v = !req.has("protected") || req.get("protected").getAsBoolean();
        onDisk(() -> { DisposableWorlds.setProtected(saves(), name, v); return null; });
        return worlds(c);
    }

    static JsonObject delete(JsonObject req, BridgeConfig c) {
        if (!req.has("confirm") || !req.get("confirm").isJsonPrimitive() || !req.get("confirm").getAsBoolean()) throw new BridgeException(400, "exclusão exige confirm: true");
        if (!req.has("names") || !req.get("names").isJsonArray() || req.getAsJsonArray("names").size() == 0 || req.getAsJsonArray("names").size() > 64) throw new BridgeException(400, "names: 1..64 mundos");
        java.util.List<String> names = new java.util.ArrayList<>();
        req.getAsJsonArray("names").forEach((e) -> names.add(e.getAsString()));
        java.util.Set<String> b = busy();
        JsonObject r = onDisk(() -> DisposableWorlds.delete(saves(), names, b));
        WorldForgeBridge.LOG.info("[WorldForge] mundos excluídos: {}; recusados: {}", r.get("deleted"), r.get("refused"));
        r.add("list", worlds(c));
        return r;
    }

    static JsonObject retention(JsonObject req, BridgeConfig c) {
        int d = req.has("days") ? req.get("days").getAsInt() : -1;
        if (d < 0 || d > 3650) throw new BridgeException(400, "days: 0 (desligada) .. 3650");
        onDisk(() -> {
            Files.createDirectories(c.dir());
            Files.writeString(c.dir().resolve("worlds.properties"), "# WorldForge Test Worlds Manager\nretentionDays=" + d + "\n");
            return null;
        });
        retentionDays = d;
        runRetention(c);
        return worlds(c);
    }

    /** Retenção automática (desligada por padrão): roda no thread de disco, nunca bloqueia o jogo. */
    static void runRetention(BridgeConfig c) {
        if (!net.neoforged.fml.loading.FMLEnvironment.dist.isClient() || retentionDays(c) <= 0) return;
        java.util.Set<String> b = busy();
        DISK.submit(() -> {
            DisposableWorlds.cleanTrash(saves());
            var names = DisposableWorlds.expired(saves(), b, c.disposablePrefix(), retentionDays);
            if (!names.isEmpty()) WorldForgeBridge.LOG.info("[WorldForge] retenção ({} dias): {}", retentionDays, DisposableWorlds.delete(saves(), names, b));
        });
    }

    static JsonObject status() {
        JsonObject o = new JsonObject();
        o.addProperty("state", state);
        if (world != null) o.addProperty("world", world);
        if (dimension != null) o.addProperty("dimension", dimension);
        if (action != null) o.addProperty("action", action);
        if (error != null) o.addProperty("error", error);
        var s=session;
        if(s!=null) {
            o.addProperty("id",Long.toString(s.id));
            var progress=s.metrics;
            if(s.server!=null && !s.server.isPaused() && s.lastTick!=0 && !s.stopping) {
                long stall=java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-s.lastTick);
                if(stall>1500) {
                    progress=progress.deepCopy();
                    progress.addProperty("stallMs",stall);
                    progress.addProperty("overloaded",true);
                }
            }
            o.add("progress",progress);
            o.addProperty("elapsedMs",s.elapsed());
        }
        if(closingAt!=0) o.addProperty("closingMs",state.equals("closed")?closedMs:java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-closingAt));
        return o;
    }
}
