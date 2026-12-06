package dev.vpsgui;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Java client for the VPSGUI agent API.
 *
 * <p>Every endpoint except {@link #health()} needs the agent token, which is root-equivalent on
 * the host: treat it like a root password and never commit it.
 *
 * <pre>{@code
 * VpsguiClient c = new VpsguiClient("https://vps.example.com/api/v1", System.getenv("VPSGUI_AGENT_TOKEN"));
 * Models.Telemetry t = c.telemetry();
 * System.out.printf("CPU %.0f%% / %d cores%n", t.cpuPercent, t.cpuCores);
 * }</pre>
 *
 * <p>Thread-safe; share one instance. Every failure is a {@link VpsguiException}.
 */
public class VpsguiClient {
    private static final ObjectMapper JSON = new ObjectMapper();

    private final String base;
    private final String token;
    private final HttpClient http;
    private Duration timeout = Duration.ofSeconds(15);

    /**
     * @param baseUrl the agent API, such as {@code https://vps.example.com/api/v1}
     * @param token the agent token; may be null for {@link #health()} only
     * @throws IllegalArgumentException when {@code baseUrl} is not an http(s) URL
     */
    public VpsguiClient(String baseUrl, String token) {
        this(baseUrl, token, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build());
    }

    /**
     * @param baseUrl the agent API
     * @param token the agent token
     * @param http the HTTP client to use (for a proxy, custom TLS roots, or tests)
     */
    public VpsguiClient(String baseUrl, String token, HttpClient http) {
        String b = baseUrl == null ? "" : baseUrl.replaceAll("/+$", "");
        URI u;
        try {
            u = URI.create(b);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("\"" + baseUrl + "\" is not an http(s) URL", e);
        }
        if (!("http".equals(u.getScheme()) || "https".equals(u.getScheme())) || u.getHost() == null || u.getHost().isEmpty()) {
            throw new IllegalArgumentException("\"" + baseUrl + "\" is not an http(s) URL");
        }
        this.base = b;
        this.token = token == null || token.isEmpty() ? null : token;
        this.http = Objects.requireNonNull(http, "http");
    }

    /**
     * From {@code VPSGUI_API_URL} and {@code VPSGUI_AGENT_TOKEN}, the variables the vpsgui CLI reads in CI.
     *
     * <p>The URL is normalised the way {@code vpsgui login} normalises one: a missing scheme is added
     * (http for localhost and bare IPs, https otherwise), trailing slashes are dropped and {@code /api/v1}
     * is appended, so {@code VPSGUI_API_URL=http://127.0.0.1:46509} works rather than 404ing.
     *
     * @return a client
     * @throws IllegalStateException when VPSGUI_API_URL is not set
     */
    public static VpsguiClient fromEnv() {
        String url = System.getenv("VPSGUI_API_URL");
        if (url == null || url.trim().isEmpty()) throw new IllegalStateException("VPSGUI_API_URL is not set");
        return new VpsguiClient(normaliseUrl(url), System.getenv("VPSGUI_AGENT_TOKEN"));
    }

    /**
     * Turn what an operator pastes from the address bar into an API root. Must match normaliseUrl in
     * sdk/node/src/config.ts and normalise_url in sdk/python/vpsgui/config.py.
     */
    static String normaliseUrl(String raw) {
        String url = raw.trim();
        String lower = url.toLowerCase(java.util.Locale.ROOT);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            String host = url.split("/", 2)[0].split(":", 2)[0];
            boolean local = host.equals("localhost") || host.equals("127.0.0.1") || host.matches("\\d+\\.\\d+\\.\\d+\\.\\d+");
            url = (local ? "http://" : "https://") + url;
        }
        url = url.replaceAll("/+$", "");
        if (!url.endsWith("/api/v1")) url += "/api/v1";
        return url;
    }

    /**
     * @param timeout the default per-request timeout (15 s); slow calls use longer ones of their own
     * @return this client
     */
    public VpsguiClient withTimeout(Duration timeout) {
        this.timeout = Objects.requireNonNull(timeout, "timeout");
        return this;
    }

    // ---- the one place requests are made ---------------------------------------------------------

    /**
     * Call any endpoint and decode the answer. For endpoints with no typed method yet, pass
     * {@code JsonNode.class}.
     *
     * @param method GET or POST
     * @param endpoint such as {@code /catalog}
     * @param body a JSON-serialisable body, or null
     * @param type what to decode into
     * @param timeout null for the default
     * @param <T> the result type
     * @return the decoded answer
     */
    public <T> T call(String method, String endpoint, Object body, Class<T> type, Duration timeout) {
        return call(method, endpoint, body, JSON.getTypeFactory().constructType(type), timeout);
    }

    private <T> T call(String method, String endpoint, Object body, JavaType type, Duration timeout) {
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(base + endpoint))
                .timeout(timeout == null ? this.timeout : timeout)
                .header("Accept", "application/json");
        if (token != null) req.header("Authorization", "Bearer " + token);
        if (body != null) {
            try {
                req.header("Content-Type", "application/json")
                        .method(method, HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
            } catch (JsonProcessingException e) {
                throw new VpsguiException(e.getMessage(), 0, endpoint, e);
            }
        } else {
            req.method(method, HttpRequest.BodyPublishers.noBody());
        }

        HttpResponse<String> res;
        try {
            res = http.send(req.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (HttpTimeoutException e) {
            throw new VpsguiException("request timed out", 0, endpoint, e);
        } catch (IOException e) {
            throw new VpsguiException(e.getMessage() == null ? e.toString() : e.getMessage(), 0, endpoint, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new VpsguiException("interrupted", 0, endpoint, e);
        }

        int status = res.statusCode();
        String text = res.body() == null ? "" : res.body();
        if (status < 200 || status > 299) {
            String message = "HTTP " + status;
            try {
                JsonNode err = JSON.readTree(text).get("error");
                if (err != null && err.isTextual()) message = err.asText();
            } catch (IOException ignored) {
                // A proxy's HTML error page: keep the status-based message.
            }
            throw new VpsguiException(message, status, endpoint, null);
        }
        if (text.isBlank()) text = "null";
        try {
            return JSON.readValue(text, type);
        } catch (IOException e) {
            throw new VpsguiException("the agent sent something that is not the expected JSON: " + e.getMessage(), status, endpoint, e);
        }
    }

    private <T> T get(String endpoint, Class<T> type) {
        return call("GET", endpoint, null, type, null);
    }

    private <T> List<T> getList(String endpoint, Class<T> item) {
        return call("GET", endpoint, null, JSON.getTypeFactory().constructCollectionType(List.class, item), null);
    }

    private <T> T post(String endpoint, Object body, Class<T> type, Duration timeout) {
        return call("POST", endpoint, body, type, timeout);
    }

    private static String q(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    // ---- agent -----------------------------------------------------------------------------------

    /** @return the liveness status; the one endpoint that needs no token */
    public String health() {
        JsonNode n = get("/health", JsonNode.class);
        return n != null && n.has("status") ? n.get("status").asText() : "";
    }

    /** @return the agent version, its file roots and its features */
    public Models.AgentInfo info() {
        return get("/agent/info", Models.AgentInfo.class);
    }

    // ---- system ----------------------------------------------------------------------------------

    /** @return one reading of the host */
    public Models.Telemetry telemetry() {
        return get("/system/telemetry", Models.Telemetry.class);
    }

    /** @return the process list */
    public List<Models.ProcessInfo> processes() {
        return getList("/system/processes", Models.ProcessInfo.class);
    }

    /** @return systemd services as the agent reports them */
    public JsonNode services() {
        return get("/system/services", JsonNode.class);
    }

    // ---- docker ----------------------------------------------------------------------------------

    /** @return Docker containers */
    public List<Models.Container> containers() {
        return getList("/docker/containers", Models.Container.class);
    }

    /** @return Docker images */
    public List<Models.Image> images() {
        return getList("/docker/images", Models.Image.class);
    }

    /**
     * @param id container id or name
     * @param action start, stop, restart or remove
     * @return what Docker said
     */
    public Models.CommandResult containerAction(String id, String action) {
        return post("/docker/containers/action", Map.of("id", id, "action", action), Models.CommandResult.class, Duration.ofSeconds(60));
    }

    // ---- files -----------------------------------------------------------------------------------

    /**
     * @param path a directory inside the agent's file roots
     * @return its entries
     */
    public List<Models.FileItem> listFiles(String path) {
        return getList("/files?path=" + q(path), Models.FileItem.class);
    }

    /**
     * @param path a file inside the agent's file roots
     * @return its contents
     */
    public Models.FileContent readFile(String path) {
        return get("/files/read?path=" + q(path), Models.FileContent.class);
    }

    /**
     * @param path the file to write
     * @param content its new contents
     * @return the outcome
     */
    public Models.MutationResult writeFile(String path, String content) {
        return post("/files/write", Map.of("path", path, "content", content), Models.MutationResult.class, null);
    }

    /**
     * @param path what to delete
     * @param recursive required to delete a non-empty directory
     * @return the outcome
     */
    public Models.MutationResult deleteFile(String path, boolean recursive) {
        return post("/files/delete", Map.of("path", path, "recursive", recursive), Models.MutationResult.class, null);
    }

    // ---- terminal, accounts ----------------------------------------------------------------------

    /**
     * Run a shell command as the agent's user: remote code execution by design, gated by the token.
     * An agent started with {@code AGENT_ENABLE_SHELL=0} answers 403.
     *
     * @param command the command line
     * @return its output
     */
    public Models.CommandResult exec(String command) {
        return post("/terminal/exec", Map.of("command", command), Models.CommandResult.class, Duration.ofSeconds(20));
    }

    /**
     * Create a dashboard account. Needs the agent token itself.
     *
     * @param username 3-32 characters: letters, digits, dot, underscore or hyphen
     * @param password at least 12 characters
     * @param role owner, admin, devops, developer or viewer; null for the default (owner for the
     *     first account, admin after)
     * @return the account
     */
    public Models.Account createAccount(String username, String password, String role) {
        ObjectNode body = JSON.createObjectNode().put("username", username).put("password", password);
        if (role != null) body.put("role", role);
        JsonNode res = post("/auth/accounts", body, JsonNode.class, null);
        try {
            return JSON.treeToValue(res == null ? null : res.get("user"), Models.Account.class);
        } catch (JsonProcessingException e) {
            throw new VpsguiException(e.getMessage(), 200, "/auth/accounts", e);
        }
    }
}
