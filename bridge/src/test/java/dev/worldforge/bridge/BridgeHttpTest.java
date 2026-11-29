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
        assertEquals(404, call("POST", "/v1/exec", "segredo", null, "{}").statusCode());
        assertEquals(409, call("POST", "/v1/sample", "segredo", null, "{}").statusCode());
        assertEquals(204, call("OPTIONS", "/v1/sample", null, "http://localhost:5173", null).statusCode());
        // Por último: após 413 o servidor encerra a conexão.
        assertEquals(413, call("POST", "/v1/sample", "segredo", null, "x".repeat(BridgeServer.MAX_BODY + 10)).statusCode());
    }
}
