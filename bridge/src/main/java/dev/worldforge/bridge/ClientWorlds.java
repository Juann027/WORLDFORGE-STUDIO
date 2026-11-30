package dev.worldforge.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.minecraft.client.Minecraft;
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

    static synchronized JsonObject apply(JsonObject req, BridgeConfig config) {
        Minecraft mc = Minecraft.getInstance();
        String ns = req.has("namespace") ? req.get("namespace").getAsString() : "";
        if (!NS.matcher(ns).matches() || ns.contains("..")) throw new BridgeException(400, "namespace inválido");
        dimension = req.has("dimension") ? req.get("dimension").getAsString() : ns + ":islands";
        try { seed = Long.parseLong(req.get("seed").getAsString()); } catch (RuntimeException e) { throw new BridgeException(400, "seed inválida"); }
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
        String hash = hash(files, seed);
        String name = config.disposablePrefix() + ns.replace('.', '_') + "-" + hash.substring(0, 8);
        Path saves = mc.getLevelSource().getBaseDir();
        Path dir = saves.resolve(name).normalize();
        if (!dir.getParent().equals(saves.normalize())) throw new BridgeException(400, "nome de mundo inválido");

        String current = mc.getSingleplayerServer() != null ? mc.getSingleplayerServer().getWorldData().getLevelName() : null;
        String currentDir = mc.getSingleplayerServer() != null ? mc.getSingleplayerServer().getWorldPath(net.minecraft.world.level.storage.LevelResource.ROOT).normalize().getFileName().toString() : null;
        if (mc.level != null && mc.getSingleplayerServer() == null) throw new BridgeException(409, "conectado a um servidor multiplayer: saia para o menu e tente de novo");
        if (current != null && !current.startsWith(config.disposablePrefix()) && !config.allowAnyWorld())
            throw new BridgeException(409, "mundo aberto '" + current + "' não é descartável: saia para o menu (o WorldForge nunca fecha mundos reais)");

        world = name;
        error = null;
        if (name.equals(currentDir)) {
            action = "already-open";
            state = "ready";
        } else {
            boolean exists = Files.isDirectory(dir);
            if (exists && !Files.isRegularFile(dir.resolve(MARKER))) throw new BridgeException(409, "pasta " + name + " existe e não foi criada pelo WorldForge; nada foi alterado");
            if (!exists) writePack(dir, ns, files, hash);
            action = exists ? "open-existing" : "create";
            state = current != null ? "leaving" : (exists ? "opening" : "creating");
            listen();
        }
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

    private static void writePack(Path dir, String ns, Map<String, byte[]> files, String hash) {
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

    /** Máquina de estados no tick do cliente (thread do render): sair → criar/abrir, um passo por vez. */
    private static void tick() {
        Minecraft mc = Minecraft.getInstance();
        try {
            switch (state) {
                case "leaving" -> {
                    if (mc.level != null) { mc.level.disconnect(); mc.disconnect(); }
                    else if (mc.getSingleplayerServer() == null) state = action.equals("create") ? "creating" : "opening";
                }
                case "creating" -> {
                    if (mc.level != null || mc.getSingleplayerServer() != null) return;
                    state = "loading";
                    LevelSettings ls = new LevelSettings(world, GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), WorldDataConfiguration.DEFAULT);
                    mc.createWorldOpenFlows().createFreshLevel(world, ls, new WorldOptions(seed, false, false), WorldPresets::createNormalWorldDimensions, mc.screen);
                }
                case "opening" -> {
                    if (mc.level != null || mc.getSingleplayerServer() != null) return;
                    state = "loading";
                    mc.createWorldOpenFlows().openWorld(world, () -> { state = "failed"; error = "abertura cancelada/falhou"; });
                }
                case "loading" -> {
                    var srv = mc.getSingleplayerServer();
                    if (srv != null && mc.player != null && srv.getWorldData().getLevelName().equals(world)) state = "ready";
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
        if (world != null && !state.equals("ready") && !state.equals("failed") && !state.equals("idle")) s.add(world);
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
        return o;
    }
}
