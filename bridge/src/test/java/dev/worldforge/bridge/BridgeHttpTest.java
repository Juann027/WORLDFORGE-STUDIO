package dev.worldforge.bridge;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

/** Regras de segurança e operações do servidor HTTP (sem mundo aberto). */
class BridgeHttpTest {
    static int port;
    static final HttpClient http = HttpClient.newHttpClient();

    @BeforeAll
    static void start() throws Exception {
        try (ServerSocket s = new ServerSocket(0)) { port = s.getLocalPort(); }
        Path dir = Files.createTempDirectory("wf-bridge");
        BridgeServer.start(new BridgeConfig(dir, port, "segredo", false, "wf-"), "test");
        assertTrue(Files.readString(dir.resolve("session.json")).contains("segredo"));
    }

    static HttpResponse<String> call(String method, String path, String token, String origin, String body) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(java.time.Duration.ofSeconds(10));
        if (token != null) b.header("Authorization", "Bearer " + token);
        if (origin != null) b.header("Origin", origin);
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void enforcesTokenOriginAndOperations() throws Exception {
        assertEquals(200, call("GET", "/v1/ping", null, null, null).statusCode());
        assertEquals(401, call("GET", "/v1/hello", null, null, null).statusCode());
        assertEquals(401, call("GET", "/v1/hello", "errado", null, null).statusCode());
        assertEquals(403, call("GET", "/v1/hello", "segredo", "http://evil.example", null).statusCode());
        HttpResponse<String> hello = call("GET", "/v1/hello", "segredo", "http://127.0.0.1:5173", null);
        assertEquals(200, hello.statusCode());
        assertEquals("http://127.0.0.1:5173", hello.headers().firstValue("Access-Control-Allow-Origin").orElse(""));
        assertTrue(hello.body().contains("\"minecraft\":\"1.21.1\""), hello.body());
        assertTrue(hello.body().contains("\"running\":false"));
        HttpResponse<String> blocks = call("GET", "/v1/registry/block", "segredo", null, null);
        assertEquals(200, blocks.statusCode());
        assertTrue(blocks.body().contains("minecraft:grass_block"));
        assertEquals(404, call("GET", "/v1/registry/item", "segredo", null, null).statusCode());
        HttpResponse<String> grass = call("GET", "/v1/content/block?q=grass_block&limit=5", "segredo", null, null);
        assertEquals(200, grass.statusCode(), grass.body());
        assertTrue(grass.body().contains("\"id\":\"minecraft:grass_block\"") && grass.body().contains("\"snowy\":[\"true\",\"false\"]"), grass.body());
        assertTrue(grass.body().contains("\"render\":\"cube\"") && grass.body().contains("\"mod\":\"minecraft\""), grass.body());
        HttpResponse<String> page = call("GET", "/v1/content/block?ns=minecraft&offset=10&limit=3", "segredo", null, null);
        assertTrue(page.body().contains("\"offset\":10") && page.body().contains("\"limit\":3") && page.body().contains("\"namespaces\""), page.body());
        HttpResponse<String> zombie = call("GET", "/v1/content/entity?q=zombie&limit=50", "segredo", null, null);
        assertTrue(zombie.body().contains("\"category\":\"monster\"") && zombie.body().contains("\"height\""), zombie.body());
        assertTrue(call("GET", "/v1/content/fluid?q=water", "segredo", null, null).body().contains("\"block\":\"minecraft:water\""));
        HttpResponse<String> item = call("GET", "/v1/content/item?q=diamond_sword", "segredo", null, null);
        assertEquals(200, item.statusCode(), item.body());
        assertTrue(item.body().contains("minecraft:diamond_sword") && item.body().contains("nameKey"), item.body());
        assertEquals(409, call("GET", "/v1/content/template_pool", "segredo", null, null).statusCode());
        assertEquals(409, call("GET", "/v1/content/dimension", "segredo", null, null).statusCode());
        assertEquals(409, call("GET", "/v1/content/biome", "segredo", null, null).statusCode());
        assertEquals(404, call("GET", "/v1/content/recipe", "segredo", null, null).statusCode());
        assertEquals(404, call("POST", "/v1/exec", "segredo", null, "{}").statusCode());
        assertEquals(409, call("POST", "/v1/sample", "segredo", null, "{}").statusCode());
        assertEquals(204, call("OPTIONS", "/v1/sample", null, "http://localhost:5173", null).statusCode());
        // Por último: após 413 o servidor encerra a conexão.
        assertEquals(413, call("POST", "/v1/sample", "segredo", null, "x".repeat(BridgeServer.MAX_BODY + 10)).statusCode());
    }
}
