/**
 * REST API Client
 * Developed by NotGamerPratham (https://notgamerpratham.com)
 *
 * Thin fetch wrapper around the vpsgui-agent REST API, bounded by a timeout so a hung agent cannot
 * wedge the UI.
 *
 * It authenticates with the HttpOnly session cookie the browser holds after sign-in, which this code
 * cannot read. It does NOT hold the agent token: that is a root-equivalent, non-expiring credential,
 * and keeping it in localStorage meant any script that ever ran on this origin could steal it. The
 * token is typed once to create the first account (see `post`'s `headers`) and never stored. The CLI
 * and SDKs keep using it.
 */

const DEFAULT_TIMEOUT_MS = 15000;
export const AGENT_TOKEN_STORAGE_KEY = 'vpsgui_auth_token';

/** Error carrying the HTTP status and the agent's own message, so callers can react to 401 vs 500. */
export class ApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  /**
   * The parsed error body, when the agent sent one.
   *
   * Several endpoints return context alongside `error` - a confinement failure
   * reports the configured `roots`, for instance - and that context is what
   * lets the UI explain how to fix the problem rather than just restating it.
   */
  readonly details: Record<string, unknown> | null;

  constructor(message: string, status: number, endpoint: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.endpoint = endpoint;
    this.details =
      details && typeof details === 'object' ? (details as Record<string, unknown>) : null;
  }

  /** The agent token is missing, wrong, or temporarily locked out after repeated failures. */
  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 429;
  }
}

const getBaseUrl = (): string => {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (configured) return configured.replace(/\/+$/, '');
  // Deployed on a VPS behind the bundled nginx config, the agent is proxied under the same origin.
  if (typeof window !== 'undefined' && window.location.origin) {
    return `${window.location.origin}/api/v1`;
  }
  return 'http://localhost:46509/api/v1';
};

/**
 * Remove an agent token an earlier version of the console saved in this browser.
 *
 * Safe to call any time; it is a no-op when there is nothing there or storage is unavailable.
 */
export function clearLegacyAgentToken(): void {
  try {
    localStorage.removeItem(AGENT_TOKEN_STORAGE_KEY);
  } catch (e) {
    // Storage can throw in private-browsing or sandboxed contexts; nothing to clear then.
  }
}

class ApiClient {
  private baseUrl = getBaseUrl();

  private getHeaders(method: string, extra?: Record<string, string>): HeadersInit {
    return {
      // Every state-changing request says it is JSON, even with no body. The agent refuses an unsafe
      // request on a cookie that is not JSON, because a page on another port of the same host can
      // forge a plain-text or form POST without a preflight.
      ...(method !== 'GET' && method !== 'HEAD' ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
      ...extra,
    };
  }

  private async request<T>(
    method: string,
    endpoint: string,
    body?: unknown,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    headers?: Record<string, string>,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${endpoint}`, {
        method,
        headers: this.getHeaders(method, headers),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        // Never let a stale service-worker or browser cache stand in for live host state.
        cache: 'no-store',
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError(`Request timed out after ${timeoutMs}ms`, 0, endpoint);
      }
      throw new ApiError(
        error instanceof Error ? error.message : 'Network request failed',
        0,
        endpoint
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 204) return undefined as T;

    const raw = await response.text();
    let parsed: unknown = undefined;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        // Non-JSON body (e.g. an nginx error page); fall through to the status-based message.
      }
    }

    if (!response.ok) {
      const detail =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `HTTP ${response.status} ${response.statusText}`;
      throw new ApiError(detail, response.status, endpoint, parsed);
    }

    return parsed as T;
  }

  get<T>(endpoint: string, timeoutMs?: number): Promise<T> {
    return this.request<T>('GET', endpoint, undefined, timeoutMs);
  }

  /**
   * `headers` is for the one request that must carry the agent token: creating the first account. It
   * is passed through for that call only and is never stored.
   */
  post<T>(endpoint: string, body: unknown, timeoutMs?: number, headers?: Record<string, string>): Promise<T> {
    return this.request<T>('POST', endpoint, body, timeoutMs, headers);
  }

  put<T>(endpoint: string, body: unknown, timeoutMs?: number): Promise<T> {
    return this.request<T>('PUT', endpoint, body, timeoutMs);
  }

  delete<T>(endpoint: string, timeoutMs?: number): Promise<T> {
    return this.request<T>('DELETE', endpoint, undefined, timeoutMs);
  }

  /**
   * Send a file's raw bytes as the request body.
   *
   * `request()` cannot carry this: it JSON-stringifies whatever it is given, which would corrupt
   * anything that is not UTF-8 text, and base64 would inflate the payload by a third before it hit
   * the agent's JSON body cap. The bytes go up untouched instead.
   *
   * The timeout is generous and separate from the default, because a large file over a slow uplink
   * is not a hung request.
   */
  async upload<T>(endpoint: string, file: Blob, timeoutMs = 10 * 60 * 1000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Accept: 'application/json',
        },
        body: file,
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError(`Upload timed out after ${timeoutMs}ms`, 0, endpoint);
      }
      throw new ApiError(error instanceof Error ? error.message : 'Upload failed', 0, endpoint);
    } finally {
      clearTimeout(timer);
    }

    const raw = await response.text();
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : undefined;
    } catch (e) {
      // Non-JSON body (an nginx 413 page, say); the status still carries the meaning.
    }

    if (!response.ok) {
      const detail =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `HTTP ${response.status} ${response.statusText}`;
      throw new ApiError(detail, response.status, endpoint, parsed);
    }
    return parsed as T;
  }

  /**
   * Fetch a binary response as a Blob.
   *
   * A plain `<a href>` would work with the session cookie, but fetching here lets a failure (a 403
   * for a role that may not download, a 404) come back as a message instead of a blank tab, and hands
   * back bytes the caller can save.
   */
  async download(endpoint: string, timeoutMs = 10 * 60 * 1000): Promise<Blob> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError(`Download timed out after ${timeoutMs}ms`, 0, endpoint);
      }
      throw new ApiError(error instanceof Error ? error.message : 'Download failed', 0, endpoint);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // The failure path is JSON even though the success path is not, so read it as text and try.
      const raw = await response.text().catch(() => '');
      let detail = `HTTP ${response.status} ${response.statusText}`;
      try {
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object' && 'error' in parsed) {
          detail = String((parsed as { error: unknown }).error);
        }
      } catch (e) {
        // Keep the status-based message.
      }
      throw new ApiError(detail, response.status, endpoint);
    }

    return response.blob();
  }
}

export const apiClient = new ApiClient();
