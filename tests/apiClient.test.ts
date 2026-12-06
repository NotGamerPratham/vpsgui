/**
 * ApiClient tests.
 *
 * The previous suite asserted `expect(apiClient).toBeDefined()` and swallowed every error in a
 * try/catch with an `expect` that only ran on the failure path - it passed whether or not the
 * client worked. These stub global fetch and assert on real behaviour.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { apiClient, ApiError, AGENT_TOKEN_STORAGE_KEY, clearLegacyAgentToken } from '../src/api/client';
import { fetchReturning, fetchFailing, fetchHanging, FetchLike } from './helpers/fetchMock';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ApiClient', () => {
  it('names the key an earlier console saved the agent token under, so it can be deleted', () => {
    expect(AGENT_TOKEN_STORAGE_KEY).toBe('vpsgui_auth_token');
  });

  describe('the agent token is not the console\'s to hold', () => {
    // A root-equivalent, never-expiring credential in localStorage is readable by any script that ever
    // ran on this origin. The console authenticates with the HttpOnly session cookie instead.
    const stubStorage = (initial: Record<string, string>) => {
      const store = { ...initial };
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => (k in store ? store[k] : null),
        setItem: (k: string, v: string) => void (store[k] = v),
        removeItem: (k: string) => void delete store[k],
      });
      return store;
    };

    it('never sends a token it finds in storage', async () => {
      stubStorage({ [AGENT_TOKEN_STORAGE_KEY]: 'a-root-token-left-by-an-older-console' });
      const fetchMock = fetchReturning({});
      vi.stubGlobal('fetch', fetchMock);

      await apiClient.get('/system/telemetry');
      await apiClient.post('/docker/containers/action', { id: 'x', action: 'start' });
      await apiClient.upload('/files/upload?path=/tmp/a', new Blob(['x']));
      await apiClient.download('/files/download?path=/tmp/a').catch(() => {});

      for (const call of fetchMock.mock.calls) {
        const headers = JSON.stringify(call[1].headers ?? {});
        expect(headers).not.toMatch(/authorization|bearer|root-token/i);
      }
    });

    it('deletes a token an earlier console left behind', () => {
      const store = stubStorage({ [AGENT_TOKEN_STORAGE_KEY]: 'left-behind', other: 'kept' });
      clearLegacyAgentToken();
      expect(store[AGENT_TOKEN_STORAGE_KEY]).toBeUndefined();
      expect(store.other).toBe('kept');
    });

    it('does not throw where storage is unavailable', () => {
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('denied');
        },
        removeItem: () => {
          throw new Error('denied');
        },
      });
      expect(() => clearLegacyAgentToken()).not.toThrow();
    });

    it('lets one call carry the token explicitly (creating the first account), and only that call', async () => {
      const fetchMock = fetchReturning({});
      vi.stubGlobal('fetch', fetchMock);

      await apiClient.post('/auth/bootstrap', { username: 'a', password: 'b' }, undefined, { Authorization: 'Bearer typed-once' });
      await apiClient.post('/auth/login', { username: 'a', password: 'b' });

      expect((fetchMock.mock.calls[0][1].headers as Record<string, string>).Authorization).toBe('Bearer typed-once');
      expect((fetchMock.mock.calls[1][1].headers as Record<string, string>).Authorization).toBeUndefined();
    });
  });

  describe('state-changing requests always say they are JSON', () => {
    // The agent refuses an unsafe request on a cookie that is not application/json, because a page on
    // another port of the same host can forge a text/plain or form POST with no preflight.
    it('sends Content-Type: application/json on every POST, bodyless or not, and on no GET', async () => {
      const fetchMock = fetchReturning({});
      vi.stubGlobal('fetch', fetchMock);

      await apiClient.get('/system/telemetry');
      await apiClient.post('/auth/logout', {});
      await apiClient.post('/backups/create', undefined);

      const type = (n: number) => (fetchMock.mock.calls[n][1].headers as Record<string, string>)['Content-Type'];
      expect(type(0)).toBeUndefined();
      expect(type(1)).toBe('application/json');
      expect(type(2)).toBe('application/json');
    });
  });

  it('parses a successful JSON response', async () => {
    vi.stubGlobal("fetch", fetchReturning({ cpuPercent: 42 }));
    await expect(apiClient.get('/system/telemetry')).resolves.toEqual({ cpuPercent: 42 });
  });

  it('requests with cache disabled so stale host data is never served', async () => {
    const fetchMock = fetchReturning({});
    vi.stubGlobal('fetch', fetchMock);

    await apiClient.get('/system/telemetry');
    expect(fetchMock.mock.calls[0][1].cache).toBe('no-store');
  });

  it('throws an ApiError carrying the HTTP status', async () => {
    vi.stubGlobal('fetch', fetchReturning({ error: 'nope' }, { status: 401 }));

    await expect(apiClient.get('/system/telemetry')).rejects.toBeInstanceOf(ApiError);
    await expect(apiClient.get('/system/telemetry')).rejects.toMatchObject({ status: 401 });
  });

  it("surfaces the agent's own error message rather than a generic status line", async () => {
    vi.stubGlobal('fetch', fetchReturning({ error: 'Path is outside the configured agent file roots' }, { status: 403 }));

    await expect(apiClient.get('/files?path=/')).rejects.toThrow('Path is outside the configured agent file roots');
  });

  it('classifies 401/403/429 as auth errors and 500 as not', async () => {
    const authError = new ApiError('x', 401, '/e');
    const lockedOut = new ApiError('x', 429, '/e');
    const serverError = new ApiError('x', 500, '/e');

    expect(authError.isAuthError).toBe(true);
    expect(lockedOut.isAuthError).toBe(true);
    expect(serverError.isAuthError).toBe(false);
  });

  it('reports a network failure as status 0 instead of leaking a raw TypeError', async () => {
    vi.stubGlobal('fetch', fetchFailing());

    await expect(apiClient.get('/system/telemetry')).rejects.toMatchObject({ status: 0 });
  });

  it('aborts a hung request rather than pending forever', async () => {
    // Settles only when the AbortController fires, mimicking an agent that accepts the connection
    // and never answers. Without the timeout the returned promise would never settle.
    vi.stubGlobal('fetch', fetchHanging());

    await expect(apiClient.get('/system/telemetry', 50)).rejects.toThrow(/timed out/i);
  });

  it('handles a 204 with no body', async () => {
    vi.stubGlobal('fetch', vi.fn<FetchLike>(async () => new Response(null, { status: 204 })));
    await expect(apiClient.delete('/thing')).resolves.toBeUndefined();
  });

  it('does not choke on a non-JSON error body (e.g. an nginx error page)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>(async () => new Response('<html>502 Bad Gateway</html>', { status: 502 }))
    );

    await expect(apiClient.get('/system/telemetry')).rejects.toMatchObject({ status: 502 });
  });

  it('sends a JSON content-type only when there is a body', async () => {
    const fetchMock = fetchReturning({});
    vi.stubGlobal('fetch', fetchMock);

    await apiClient.get('/a');
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Content-Type');

    await apiClient.post('/b', { x: 1 });
    expect(fetchMock.mock.calls[1][1].headers).toHaveProperty('Content-Type', 'application/json');
  });
});
