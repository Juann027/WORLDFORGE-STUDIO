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
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * Servidor HTTP local. Regras: escuta só em 127.0.0.1; token de sessão obrigatório (exceto /v1/ping);
 * Origin/Host restritos a localhost (anti DNS rebinding); corpo ≤ 16 KiB; apenas operações listadas.
 */
final class BridgeServer {
    static final int PROTOCOL = 1;
    static final int MAX_BODY = 16 * 1024;
    /** Só /v1/apply leva o datapack no corpo (JSON ≤ 512 KiB de texto + NBTs em base64, ver ClientWorlds). */
    static final int MAX_APPLY_BODY = ClientWorlds.MAX_TEXT_TOTAL * 2 + (ClientWorlds.MAX_BINARY_TOTAL / 3 + 1) * 4 + 512 * 1024;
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

    /** Endereço fixo IPv4: independente de java.net.preferIPv6Addresses e da resolução de "localhost". */
    static final InetAddress BIND = bindAddress();
    private static final Object LOCK = new Object();
    // Referências fortes: servidor e executor vivem enquanto o jogo roda (nunca ficam só em variáveis locais).
    private static volatile HttpServer http;
    private static volatile ExecutorService executor;
    private static volatile BridgeServer instance;
    private static volatile String status = "parado";

    private static InetAddress bindAddress() {
        try { return InetAddress.getByAddress("127.0.0.1", new byte[]{127, 0, 0, 1}); }
        catch (IOException e) { throw new IllegalStateException(e); }
    }

    static String status() { return status; }

    static void start(BridgeConfig config, String bridgeVersion) {
        synchronized (LOCK) {
            instance = new BridgeServer(config, bridgeVersion);
            bind();
        }
        selfCheckAsync("início", true);
    }

    /** Cria e inicia o HttpServer. Chamado com LOCK. Erros de bind viram diagnóstico explícito no log. */
    private static boolean bind() {
        BridgeConfig config = instance.config;
        stopQuietly();
        try {
            HttpServer server = HttpServer.create();
            server.bind(new InetSocketAddress(BIND, config.port()), 16);
            server.createContext("/", instance::handle);
            ExecutorService ex = Executors.newFixedThreadPool(2, r -> {
                Thread t = new Thread(r, "WorldForge-Bridge-HTTP");
                t.setDaemon(true);
                t.setUncaughtExceptionHandler((th, e) -> WorldForgeBridge.LOG.error("[WorldForge] thread {} morreu", th.getName(), e));
                return t;
            });
            server.setExecutor(ex);
            server.start();
            http = server;
            executor = ex;
            status = "escutando " + server.getAddress();
            writeSession(config, "iniciando");
            WorldForgeBridge.LOG.info("[WorldForge] Bridge em http://127.0.0.1:{} (bind {}) — token em {}", config.port(), server.getAddress(), config.dir().resolve("session.json"));
            return true;
        } catch (java.net.BindException e) {
            status = "porta ocupada/reservada";
            WorldForgeBridge.LOG.error("[WorldForge] Bridge NÃO iniciou: porta {} em 127.0.0.1 indisponível ({}). Outro processo usa a porta ou o Windows a reservou "
                + "(veja 'netsh interface ipv4 show excludedportrange protocol=tcp'). Defina outra em worldforge-bridge/config.properties (port=...) ou -Dworldforge.bridge.port=...", config.port(), e.getMessage());
        } catch (IOException | RuntimeException e) {
            status = "falha: " + e;
            WorldForgeBridge.LOG.error("[WorldForge] Bridge NÃO iniciou na porta {}", config.port(), e);
        }
        return false;
    }

    private static void stopQuietly() {
        HttpServer old = http;
        http = null;
        if (old != null) { try { old.stop(0); } catch (RuntimeException ignored) { } }
        ExecutorService oldEx = executor;
        executor = null;
        if (oldEx != null) oldEx.shutdownNow();
    }

    private static void writeSession(BridgeConfig config, String selfCheck) {
        try {
            Files.createDirectories(config.dir());
            JsonObject s = new JsonObject();
            s.addProperty("url", "http://127.0.0.1:" + config.port());
            s.addProperty("token", config.token());
            s.addProperty("protocol", PROTOCOL);
            s.addProperty("pid", ProcessHandle.current().pid());
            s.addProperty("selfCheck", selfCheck);
            Files.writeString(config.dir().resolve("session.json"), GSON.toJson(s));
        } catch (IOException e) {
            WorldForgeBridge.LOG.error("[WorldForge] não foi possível gravar session.json em {}: {}", config.dir(), e.toString());
        }
    }

    /**
     * Autoteste real: abre um socket TCP para 127.0.0.1:porta, envia GET /v1/ping e exige HTTP 200 em 3 s.
     * Em falha, registra o diagnóstico (threads do servidor vivas?) e, se permitido, recria o servidor uma vez.
     */
    static void selfCheckAsync(String reason, boolean allowRestart) {
        Thread t = new Thread(() -> selfCheck(reason, allowRestart), "WorldForge-Bridge-SelfCheck");
        t.setDaemon(true);
        t.start();
    }

    private static void selfCheck(String reason, boolean allowRestart) {
        BridgeServer b = instance;
        if (b == null) return;
        int port = b.config.port();
        String result = probe(port);
        if (result == null) {
            status = "ok (" + reason + ")";
            writeSession(b.config, "ok");
            WorldForgeBridge.LOG.info("[WorldForge] Autoteste OK ({}): GET http://127.0.0.1:{}/v1/ping respondeu 200", reason, port);
            return;
        }
        boolean dispatcher = Thread.getAllStackTraces().keySet().stream().anyMatch(th -> th.getName().startsWith("HTTP-Dispatcher") && th.isAlive());
        status = "autoteste falhou: " + result;
        writeSession(b.config, "falhou: " + result);
        WorldForgeBridge.LOG.error("[WorldForge] Autoteste FALHOU ({}): {} | servidor={} dispatcher vivo={} | java={} preferIPv4Stack={} preferIPv6Addresses={}",
            reason, result, http == null ? "nulo" : http.getAddress(), dispatcher, System.getProperty("java.version"),
            System.getProperty("java.net.preferIPv4Stack"), System.getProperty("java.net.preferIPv6Addresses"));
        if (allowRestart) {
            WorldForgeBridge.LOG.warn("[WorldForge] Recriando o servidor HTTP do Bridge…");
            boolean ok;
            synchronized (LOCK) { ok = bind(); }
            if (ok) selfCheck(reason + ", após reinício", false);
        }
    }

    /** null = sucesso; senão, a descrição do problema. */
    static String probe(int port) {
        try (Socket sock = new Socket()) {
            sock.connect(new InetSocketAddress(BIND, port), 3000);
            sock.setSoTimeout(3000);
            OutputStream out = sock.getOutputStream();
            out.write(("GET /v1/ping HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.flush();
            byte[] head = sock.getInputStream().readNBytes(12);
            String line = new String(head, StandardCharsets.US_ASCII);
            return line.startsWith("HTTP/1.1 200") ? null : "resposta inesperada '" + line + "'";
        } catch (java.net.ConnectException e) {
            return "conexão recusada (nada escutando em 127.0.0.1:" + port + ")";
        } catch (java.net.SocketTimeoutException e) {
            return "sem resposta em 3 s (porta aberta, servidor HTTP travado)";
        } catch (IOException e) {
            return e.toString();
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
            JsonObject body = method.equals("POST") ? readBody(ex, path.equals("/v1/apply") ? MAX_APPLY_BODY : MAX_BODY) : new JsonObject();
            Map<String, String> q = query(ex.getRequestURI().getRawQuery());
            JsonObject out = switch (method + " " + path) {
                case "GET /v1/hello" -> ops.hello();
                case "POST /v1/sample" -> ops.sample(body);
                case "POST /v1/sample/start" -> ops.sampleStart(body);
                case "GET /v1/sample/status" -> ops.sampleStatus(q.getOrDefault("id", ""), parseInt(q.get("have")));
                case "POST /v1/sample/cancel" -> ops.sampleCancel(body);
                case "POST /v1/apply" -> ops.apply(body);
                case "GET /v1/apply/status" -> ops.applyStatus();
                case "POST /v1/preview/cancel" -> ops.previewCancel(body);
                case "POST /v1/preview/move" -> ops.previewMove(body);
                case "POST /v1/teleport" -> ops.teleport(body);
                case "GET /v1/worlds" -> ops.worlds();
                case "POST /v1/worlds/protect" -> ops.worldsProtect(body);
                case "POST /v1/worlds/delete" -> ops.worldsDelete(body);
                case "POST /v1/worlds/retention" -> ops.worldsRetention(body);
                default -> {
                    if (method.equals("GET") && path.startsWith("/v1/content/")) yield ops.content(path.substring("/v1/content/".length()), q);
                    if (method.equals("GET") && path.startsWith("/v1/registry/")) yield ops.registry(path.substring("/v1/registry/".length()));
                    throw new BridgeException(404, "operação não permitida: " + method + " " + path);
                }
            };
            send(ex, 200, out);
        } catch (BridgeException e) {
            send(ex, e.status, error(e.getMessage()));
        } catch (Throwable e) {
            // Inclui Error: no HttpServer do JDK um Error escapando mata a thread e deixa a conexão sem resposta.
            WorldForgeBridge.LOG.warn("[WorldForge] erro na requisição", e);
            try { send(ex, 500, error(e.getClass().getSimpleName() + ": " + e.getMessage())); } catch (IOException | RuntimeException ignored) { }
        } finally {
            ex.close(); // fecha só depois de responder (try-with-resources fecharia antes do catch)
        }
    }

    private boolean authorized(String header) {
        if (header == null || !header.startsWith("Bearer ")) return false;
        return MessageDigest.isEqual(token, header.substring(7).trim().getBytes(StandardCharsets.UTF_8));
    }

    private static Map<String, String> query(String raw) {
        Map<String, String> m = new HashMap<>();
        if (raw == null) return m;
        for (String kv : raw.split("&")) {
            int i = kv.indexOf('=');
            if (i > 0) m.put(URLDecoder.decode(kv.substring(0, i), StandardCharsets.UTF_8), URLDecoder.decode(kv.substring(i + 1), StandardCharsets.UTF_8));
        }
        return m;
    }

    private static int parseInt(String s) {
        try { return s == null ? 0 : Integer.parseInt(s); } catch (NumberFormatException e) { return 0; }
    }

    private static JsonObject readBody(HttpExchange ex, int max) throws IOException {
        try (InputStream in = ex.getRequestBody()) {
            byte[] b = in.readNBytes(max + 1);
            if (b.length > max) throw new BridgeException(413, "corpo excede " + max + " bytes");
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
