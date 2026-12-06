package dev.vpsgui;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The client against a fake agent: health without a token, everything else needs the bearer token. */
class VpsguiClientTest {
    private static final String TOKEN = "test-token-0123456789";
    private static final ObjectMapper JSON = new ObjectMapper();
    private HttpServer server;
    private String base;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/", this::handle);
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort() + "/api/v1/";
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private void handle(HttpExchange ex) throws IOException {
        String path = ex.getRequestURI().getPath();
        String raw = ex.getRequestURI().getRawQuery();
        String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        int status = 200;
        String out;
        if (path.equals("/api/v1/health")) {
            out = "{\"status\":\"ok\"}";
        } else if (!("Bearer " + TOKEN).equals(ex.getRequestHeaders().getFirst("Authorization"))) {
            status = 401;
            out = "{\"error\":\"Unauthorized\"}";
        } else {
            switch (ex.getRequestMethod() + " " + path) {
                case "GET /api/v1/system/telemetry":
                    out = "{\"cpuPercent\":12.5,\"ramPercent\":40,\"tempC\":null,\"cpuCores\":4,\"loadAverage\":[0.1,0.2,0.3],\"futureField\":true}";
                    break;
                case "GET /api/v1/files":
                    assertEquals("path=%2Fetc%2Fa%20b%26c", raw);
                    out = "[{\"name\":\"hosts\",\"path\":\"/etc/hosts\",\"type\":\"file\",\"readable\":true}]";
                    break;
                case "POST /api/v1/terminal/exec":
                    assertEquals("application/json", ex.getRequestHeaders().getFirst("Content-Type"));
                    out = "{\"success\":true,\"output\":\"ran " + JSON.readTree(body).get("command").asText() + "\"}";
                    break;
                case "POST /api/v1/auth/accounts":
                    assertFalse(JSON.readTree(body).has("role"), "no role means the agent's default");
                    out = "{\"user\":{\"id\":\"u1\",\"username\":\"alice\",\"role\":\"owner\"}}";
                    break;
                case "GET /api/v1/slow":
                    try {
                        Thread.sleep(500);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    out = "{}";
                    break;
                case "GET /api/v1/proxy-error":
                    status = 502;
                    out = "<html>bad gateway</html>";
                    break;
                default:
                    status = 404;
                    out = "{\"error\":\"Not found\"}";
            }
        }
        byte[] bytes = out.getBytes(StandardCharsets.UTF_8);
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    @Test
    void typedCallsWithTheToken() {
        VpsguiClient c = new VpsguiClient(base, TOKEN);
        assertEquals("ok", c.health());
        Models.Telemetry t = c.telemetry();
        assertEquals(12.5, t.cpuPercent);
        assertEquals(4, t.cpuCores);
        assertNull(t.tempC);
        assertEquals(3, t.loadAverage.size());
        List<Models.FileItem> files = c.listFiles("/etc/a b&c");
        assertEquals("file", files.get(0).kind);
        assertTrue(files.get(0).readable);
        assertEquals("ran uptime", c.exec("uptime").output);
        Models.Account a = c.createAccount("alice", "a-long-password", null);
        assertEquals("alice", a.username);
        assertEquals("owner", a.role);
        JsonNode raw = c.call("GET", "/system/telemetry", null, JsonNode.class, null);
        assertTrue(raw.get("futureField").asBoolean());
    }

    @Test
    void errorsCarryTheStatusAndTheAgentsMessage() {
        VpsguiException e = assertThrows(VpsguiException.class, () -> new VpsguiClient(base, "wrong").telemetry());
        assertEquals(401, e.getStatus());
        assertEquals("Unauthorized", e.getMessage());
        assertEquals("/system/telemetry", e.getEndpoint());
        assertTrue(e.isAuthError());

        VpsguiClient c = new VpsguiClient(base, TOKEN);
        e = assertThrows(VpsguiException.class, () -> c.call("GET", "/proxy-error", null, JsonNode.class, null));
        assertEquals(502, e.getStatus());
        assertEquals("HTTP 502", e.getMessage());
        assertFalse(e.isAuthError());

        e = assertThrows(VpsguiException.class, () -> c.call("GET", "/slow", null, JsonNode.class, Duration.ofMillis(100)));
        assertEquals(0, e.getStatus());
        assertTrue(e.getMessage().contains("timed out"), e.getMessage());
    }

    @Test
    void badBaseUrlsAreRefused() {
        for (String u : new String[] {"", "vps.example.com", "ftp://x", "http://"}) {
            assertThrows(IllegalArgumentException.class, () -> new VpsguiClient(u, null), u);
        }
    }

    /** VPSGUI_API_URL is normalised like `vpsgui login`; used raw, http://127.0.0.1:46509 404'd on /node. */
    @Test
    void envUrlsAreNormalisedLikeLogin() {
        String[][] cases = {
            {"http://127.0.0.1:46509", "http://127.0.0.1:46509/api/v1"},
            {"https://vps.example.com/", "https://vps.example.com/api/v1"},
            {"https://vps.example.com/api/v1/", "https://vps.example.com/api/v1"},
            {"127.0.0.1:46509", "http://127.0.0.1:46509/api/v1"},
            {"localhost:46509", "http://localhost:46509/api/v1"},
            {"194.62.248.20:46509", "http://194.62.248.20:46509/api/v1"},
            {"vps.example.com", "https://vps.example.com/api/v1"},
            {"  https://vps.example.com  ", "https://vps.example.com/api/v1"},
        };
        for (String[] c : cases) {
            assertEquals(c[1], VpsguiClient.normaliseUrl(c[0]), c[0]);
        }
    }
}
