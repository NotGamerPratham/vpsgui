package dev.vpsgui;

/**
 * A failed call: the agent's message, the HTTP status (0 for a network failure or a timeout) and
 * the endpoint that was called.
 */
public class VpsguiException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int status;
    private final String endpoint;

    /**
     * @param message what went wrong, in the agent's words when it sent one
     * @param status the HTTP status, or 0 when no answer arrived
     * @param endpoint the endpoint that was called, such as {@code /system/telemetry}
     * @param cause the underlying error, or null
     */
    public VpsguiException(String message, int status, String endpoint, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.endpoint = endpoint;
    }

    /** @return the HTTP status, or 0 when no answer arrived (network failure or timeout) */
    public int getStatus() {
        return status;
    }

    /** @return the endpoint that was called */
    public String getEndpoint() {
        return endpoint;
    }

    /**
     * @return true when the token is missing, wrong, lacks permission, or is locked out after
     *     repeated failures (401, 403 or 429)
     */
    public boolean isAuthError() {
        return status == 401 || status == 403 || status == 429;
    }

    @Override
    public String toString() {
        return status == 0
                ? "vpsgui " + endpoint + ": " + getMessage()
                : "vpsgui " + endpoint + ": " + getMessage() + " (HTTP " + status + ")";
    }
}
