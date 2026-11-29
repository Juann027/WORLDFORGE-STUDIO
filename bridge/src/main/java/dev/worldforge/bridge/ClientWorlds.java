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
    static final int MAX_FILES = 200;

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
        Map<String, String> files = new TreeMap<>();
        for (Map.Entry<String, JsonElement> e : req.getAsJsonObject("files").entrySet()) {
            String p = e.getKey();
            if (!FILE.matcher(p).matches() || p.contains("..") || p.contains("//")) throw new BridgeException(400, "caminho não permitido: " + p);
            String content = e.getValue().getAsString();
            try { JsonParser.parseString(content); } catch (RuntimeException ex) { throw new BridgeException(400, "JSON inválido: " + p); }
            files.put(p, content);
        }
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
        return status();
    }

    private static void writePack(Path dir, String ns, Map<String, String> files, String hash) {
        try {
            Path pack = dir.resolve("datapacks").resolve("worldforge_" + ns).normalize();
            for (Map.Entry<String, String> e : files.entrySet()) {
                Path f = pack.resolve(e.getKey()).normalize();
                if (!f.startsWith(pack)) throw new BridgeException(400, "caminho fora do datapack");
                Files.createDirectories(f.getParent());
                Files.writeString(f, e.getValue(), StandardCharsets.UTF_8);
            }
            JsonObject m = new JsonObject();
            m.addProperty("createdBy", "worldforge_bridge");
            m.addProperty("namespace", ns);
            m.addProperty("dimension", dimension);
            m.addProperty("seed", seed);
            m.addProperty("datapackSha256", hash);
            Files.writeString(dir.resolve(MARKER), new Gson().toJson(m));
        } catch (IOException e) {
            throw new BridgeException(500, "não foi possível gravar o datapack: " + e.getMessage());
        }
    }

    private static String hash(Map<String, String> files, long seed) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            md.update(Long.toString(seed).getBytes(StandardCharsets.UTF_8));
            for (Map.Entry<String, String> e : files.entrySet()) {
                md.update(e.getKey().getBytes(StandardCharsets.UTF_8)); md.update((byte) 0);
                md.update(e.getValue().getBytes(StandardCharsets.UTF_8)); md.update((byte) 0);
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
