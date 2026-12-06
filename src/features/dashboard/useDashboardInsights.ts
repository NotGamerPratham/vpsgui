import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, apiClient } from '../../api/client';
import { isHaltingStatus, livePollDelay } from '../../lib/livePoll';
import type { HealthStatusMatrix, ProcessItem } from '../../types/monitoring';
import type { PartitionLike, ServiceLike } from './insights';

/**
 * How often the four slower sources are re-read.
 *
 * Telemetry already arrives every few seconds from the shared poller. These are heavier on the
 * host (the service list runs systemctl, the process list runs ps) and change slowly, so 15s keeps
 * the cards fresh without making a dashboard left open on a second monitor a load on the server.
 */
export const INSIGHTS_REFRESH_MS = 15000;

export interface DashboardSources {
  /** Each is null until read, and null again after a failed read: unknown, never "empty". */
  partitions: PartitionLike[] | null;
  services: ServiceLike[] | null;
  health: HealthStatusMatrix[] | null;
  processes: ProcessItem[] | null;
}

export interface InsightsState extends DashboardSources {
  /** False until the first round of reads has finished, so the UI can tell "loading" from "failed". */
  loaded: boolean;
  /** Set when the loop stopped because retrying cannot help (bad token, locked out). */
  haltReason: string | null;
  refreshing: boolean;
  refresh: () => void;
}

const EMPTY: DashboardSources = { partitions: null, services: null, health: null, processes: null };

async function readAll(): Promise<{ data: DashboardSources; halt: ApiError | null; failures: number }> {
  const results = await Promise.allSettled([
    apiClient.get<PartitionLike[]>('/storage/partitions'),
    apiClient.get<ServiceLike[]>('/system/services'),
    apiClient.get<HealthStatusMatrix[]>('/health/matrix'),
    apiClient.get<ProcessItem[]>('/system/processes'),
  ]);

  const val = <T,>(r: PromiseSettledResult<T>): T | null =>
    r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : null;

  let halt: ApiError | null = null;
  let failures = 0;
  for (const r of results) {
    if (r.status === 'rejected') {
      failures += 1;
      if (r.reason instanceof ApiError && isHaltingStatus(r.reason.status)) halt = r.reason;
    }
  }

  return {
    data: {
      partitions: val(results[0]),
      services: val(results[1]),
      health: val(results[2]),
      processes: val(results[3]),
    },
    halt,
    failures,
  };
}

/**
 * Reads partitions, systemd units, health checks and processes on a timer.
 *
 *  - Backs off while the agent is failing and settles back on the first success (livePollDelay).
 *  - Stops entirely on 401/403/429: the agent locks a client out after repeated bad auth, so a loop
 *    holding a stale token would keep re-arming that lockout and take the whole console down.
 *  - Sleeps while the tab is hidden and reads once on return, so a forgotten tab does no work.
 *  - A failed read sets that source to null. It is never replaced by an empty list, because
 *    "could not read the disks" and "there are no full disks" are different statements.
 */
export function useDashboardInsights(): InsightsState {
  const [sources, setSources] = useState<DashboardSources>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [haltReason, setHaltReason] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const halted = useRef(false);
  const alive = useRef(true);
  const inFlight = useRef(false);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const tick = useCallback(async (manual = false) => {
    if (inFlight.current || !alive.current) return;
    if (halted.current && !manual) return;
    if (typeof document !== 'undefined' && document.hidden && !manual) return;

    inFlight.current = true;
    setRefreshing(true);
    clear();
    const { data, halt, failures: failed } = await readAll();
    inFlight.current = false;
    if (!alive.current) return;

    setSources(data);
    setLoaded(true);
    setRefreshing(false);

    if (halt) {
      halted.current = true;
      setHaltReason(
        halt.status === 429
          ? 'The agent is rate limiting this browser after failed sign-ins. Wait a few minutes.'
          : halt.status === 403
            ? 'Your role cannot read this. Ask an admin for a different role.'
            : 'Your session has ended. Sign in again.',
      );
      return;
    }
    halted.current = false;
    setHaltReason(null);

    // Every source failing means the agent is unreachable; some failing is a partial outage that
    // should not slow the healthy ones down.
    failures.current = failed === 4 ? failures.current + 1 : 0;
    timer.current = setTimeout(() => void tick(), livePollDelay(INSIGHTS_REFRESH_MS, failures.current));
  }, []);

  useEffect(() => {
    alive.current = true;
    void tick();

    const onVisible = () => {
      if (!document.hidden && !halted.current) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', onVisible);
      clear();
    };
  }, [tick]);

  const refresh = useCallback(() => {
    failures.current = 0;
    void tick(true);
  }, [tick]);

  return { ...sources, loaded, haltReason, refreshing, refresh };
}
