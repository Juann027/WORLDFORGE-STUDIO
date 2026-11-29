package dev.worldforge.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Servidor HTTP local. Regras: escuta só em 127.0.0.1; token de sessão obrigatório (exceto /v1/ping);
 * Origin/Host restritos a localhost (anti DNS rebinding); corpo ≤ 16 KiB; apenas operações listadas.
 */
final class BridgeServer {
    static final int PROTOCOL = 1;
    static final int MAX_BODY = 16 * 1024;
    private static final Pattern LOCAL_ORIGIN = Pattern.compile("^http://(localhost|127\\.0\\.0\\.1)(:\\d{1,5})?$");
    private static final Pattern LOCAL_HOST = Pattern.compile("^(localhost|127\\.0\\.0\\.1)(:\\d{1,5})?$");
    private static final Gson GSON = new Gson();

    private final BridgeConfig config;
    private final Operations ops;
    private final byte[] token;

    private BridgeServer(BridgeConfig config, String bridgeVersion) {
        this.config = config;
        this.ops = new Operations(config, bridgeVersion);
        this.token = config.token().getBytes(StandardCharsets.UTF_8);
    }

    static void start(BridgeConfig config, String bridgeVersion) {
        try {
            BridgeServer b = new BridgeServer(config, bridgeVersion);
            HttpServer http = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), config.port()), 8);
            http.createContext("/", b::handle);
            http.setExecutor(Executors.newFixedThreadPool(2, r -> { Thread t = new Thread(r, "WorldForge-Bridge-HTTP"); t.setDaemon(true); return t; }));
            http.start();
            Files.createDirectories(config.dir());
            JsonObject s = new JsonObject();
            s.addProperty("url", "http://127.0.0.1:" + config.port());
            s.addProperty("token", config.token());
            s.addProperty("protocol", PROTOCOL);
            Files.writeString(config.dir().resolve("session.json"), GSON.toJson(s));
            WorldForgeBridge.LOG.info("[WorldForge] Bridge em http://127.0.0.1:{} — token em {}", config.port(), config.dir().resolve("session.json"));
        } catch (IOException e) {
            WorldForgeBridge.LOG.error("[WorldForge] Bridge não iniciou na porta {}: {}", config.port(), e.toString());
        }
    }

    private void handle(HttpExchange ex) throws IOException {
        try {
            String origin = ex.getRequestHeaders().getFirst("Origin");
            String host = ex.getRequestHeaders().getFirst("Host");
            if (host == null || !LOCAL_HOST.matcher(host).matches()) { send(ex, 403, error("host não local")); return; }
            if (origin != null) {
                if (!LOCAL_ORIGIN.matcher(origin).matches()) { send(ex, 403, error("origem não permitida")); return; }
                ex.getResponseHeaders().add("Access-Control-Allow-Origin", origin);
                ex.getResponseHeaders().add("Vary", "Origin");
                ex.getResponseHeaders().add("Access-Control-Allow-Headers", "Authorization, Content-Type");
                ex.getResponseHeaders().add("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            }
            String method = ex.getRequestMethod().toUpperCase(Locale.ROOT);
            if (method.equals("OPTIONS")) { ex.sendResponseHeaders(204, -1); return; }
            String path = ex.getRequestURI().getPath();
            if (path.equals("/v1/ping")) { send(ex, 200, ops.ping()); return; }
            if (!authorized(ex.getRequestHeaders().getFirst("Authorization"))) { send(ex, 401, error("token inválido")); return; }
            JsonObject body = method.equals("POST") ? readBody(ex) : new JsonObject();
            JsonObject out = switch (method + " " + path) {
                case "GET /v1/hello" -> ops.hello();
                case "POST /v1/sample" -> ops.sample(body);
                case "POST /v1/teleport" -> ops.teleport(body);
                default -> {
                    if (method.equals("GET") && path.startsWith("/v1/registry/")) yield ops.registry(path.substring("/v1/registry/".length()));
                    throw new BridgeException(404, "operação não permitida: " + method + " " + path);
                }
            };
            send(ex, 200, out);
        } catch (BridgeException e) {
            send(ex, e.status, error(e.getMessage()));
        } catch (RuntimeException e) {
            WorldForgeBridge.LOG.warn("[WorldForge] erro na requisição", e);
            send(ex, 500, error(e.getClass().getSimpleName() + ": " + e.getMessage()));
        } finally {
            ex.close(); // fecha só depois de responder (try-with-resources fecharia antes do catch)
        }
    }

    private boolean authorized(String header) {
        if (header == null || !header.startsWith("Bearer ")) return false;
        return MessageDigest.isEqual(token, header.substring(7).trim().getBytes(StandardCharsets.UTF_8));
    }

    private static JsonObject readBody(HttpExchange ex) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            byte[] b = in.readNBytes(MAX_BODY + 1);
            if (b.length > MAX_BODY) throw new BridgeException(413, "corpo excede " + MAX_BODY + " bytes");
            if (b.length == 0) return new JsonObject();
            try { return JsonParser.parseString(new String(b, StandardCharsets.UTF_8)).getAsJsonObject(); }
            catch (RuntimeException e) { throw new BridgeException(400, "JSON inválido"); }
        }
    }

    private static JsonObject error(String msg) { JsonObject o = new JsonObject(); o.addProperty("error", msg); return o; }

    private static void send(HttpExchange ex, int status, JsonObject body) throws IOException {
        byte[] b = GSON.toJson(body).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(status, b.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(b); }
    }
}
