import type { ContainerItem } from '../../types/docker';
import type { HealthStatusMatrix, ProcessItem, TelemetryPoint } from '../../types/monitoring';

/**
 * Pure logic behind the dashboard's "Needs attention" strip and its Top processes, Storage, Services
 * and Health cards.
 *
 * Everything here is derived from what the agent actually reported. The one rule that shapes the
 * whole file is data honesty: a source the dashboard could not read is *unknown*, never "fine". An
 * unreadable disk list must not turn into "no disks are full", so every function takes `null` for
 * "could not be read" and the result says so (see `unavailable`), and `allClear` is only ever true
 * when every source was read AND nothing is wrong.
 *
 * The suite has no DOM renderer, which is why this is a plain module and not part of the component.
 */

/** Usage at or above which a reading is a warning, then critical. */
export const THRESHOLDS = {
  disk: { warn: 80, crit: 90 },
  memory: { warn: 85, crit: 95 },
  cpu: { warn: 85, crit: 95 },
  swap: { warn: 50, crit: 80 },
  /** Time the CPU spends waiting on disk. Sustained values this high mean the disk is the bottleneck. */
  iowait: { warn: 20, crit: 40 },
  /** Degrees Celsius. */
  temp: { warn: 80, crit: 90 },
} as const;

export type Level = 'ok' | 'warn' | 'crit';

export function levelFor(value: number | null | undefined, t: { warn: number; crit: number }): Level {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'ok';
  if (value >= t.crit) return 'crit';
  if (value >= t.warn) return 'warn';
  return 'ok';
}

/** Filesystems that are not storage anyone manages: showing them would bury the real disks. */
const PSEUDO_FS = new Set([
  'tmpfs',
  'devtmpfs',
  'squashfs',
  'overlay',
  'proc',
  'sysfs',
  'cgroup',
  'cgroup2',
  'devpts',
  'efivarfs',
  'ramfs',
  'fuse.lxcfs',
]);

export interface PartitionLike {
  device: string;
  mountPoint: string;
  fsType: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usagePercent: number;
}

export interface ServiceLike {
  id: string;
  name: string;
  status: 'active' | 'inactive' | 'failed';
}

export type SourceName = 'telemetry' | 'storage' | 'services' | 'health' | 'containers';

export interface Alert {
  id: string;
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
  /** Route that explains or fixes it. */
  to: string;
}

export interface InsightInputs {
  /** null: the sample could not be read. */
  telemetry: TelemetryPoint | null;
  partitions: PartitionLike[] | null;
  services: ServiceLike[] | null;
  health: HealthStatusMatrix[] | null;
  /**
   * undefined: not applicable on this host (no Docker), so it is skipped. null: Docker is there but
   * could not be read, which is reported. The Containers card shows a missing Docker on its own.
   */
  containers?: ContainerItem[] | null;
}

export interface Attention {
  alerts: Alert[];
  /** Sources that could not be read. Their absence from `alerts` means nothing. */
  unavailable: SourceName[];
  /**
   * Sources that were read AND had something to look at. This is what an all-clear may truthfully
   * name: "everything checked is healthy" is only a claim about these.
   */
  checked: SourceName[];
  /**
   * Sources that were read but came back empty. On a host the agent cannot inspect (it reads disks
   * and units through df and systemctl) an empty list means "could not look", not "nothing to worry
   * about", so these are reported as not checked and never counted as healthy.
   */
  empty: SourceName[];
  /** True only when every source was read and nothing needs attention. */
  allClear: boolean;
}

const pct = (n: number) => `${Math.round(n)}%`;

/** Real mounts only: pseudo filesystems dropped, one row per mount point, fullest first. */
export function realPartitions(partitions: PartitionLike[]): PartitionLike[] {
  const seen = new Set<string>();
  const out: PartitionLike[] = [];
  for (const p of partitions) {
    if (PSEUDO_FS.has(p.fsType) || !p.mountPoint || p.totalGb <= 0) continue;
    if (seen.has(p.mountPoint)) continue;
    seen.add(p.mountPoint);
    out.push(p);
  }
  return out.sort((a, b) => b.usagePercent - a.usagePercent);
}

export function summarizeServices(services: ServiceLike[]) {
  const failed = services.filter((s) => s.status === 'failed');
  return {
    total: services.length,
    active: services.filter((s) => s.status === 'active').length,
    inactive: services.filter((s) => s.status === 'inactive').length,
    failed: failed.length,
    failedUnits: failed,
  };
}

export function summarizeHealth(items: HealthStatusMatrix[]) {
  const red = items.filter((i) => i.status === 'red');
  const yellow = items.filter((i) => i.status === 'yellow');
  return {
    total: items.length,
    green: items.filter((i) => i.status === 'green').length,
    yellow: yellow.length,
    red: red.length,
    /** Worst first, so a truncated list still leads with what matters. */
    notGreen: [...red, ...yellow],
  };
}

/**
 * The n busiest processes.
 *
 * By CPU where the agent reports it. `cpuPercent` is null on platforms that cannot measure it, and a
 * null must never sort as zero (that would present an unmeasured process as idle), so those rows are
 * ranked after every measured one and fall back to memory among themselves.
 */
export function topProcesses(processes: ProcessItem[], by: 'cpu' | 'memory', n = 5): ProcessItem[] {
  const copy = [...processes];
  if (by === 'memory') return copy.sort((a, b) => b.memoryMb - a.memoryMb).slice(0, n);
  return copy
    .sort((a, b) => {
      const ac = a.cpuPercent;
      const bc = b.cpuPercent;
      if (ac === null && bc === null) return b.memoryMb - a.memoryMb;
      if (ac === null) return 1;
      if (bc === null) return -1;
      return bc - ac || b.memoryMb - a.memoryMb;
    })
    .slice(0, n);
}

/** Short executable name from a full command line, for a table cell. */
export function commandName(command: string): string {
  const first = command.trim().split(/\s+/)[0] ?? '';
  const base = first.split('/').pop() ?? first;
  return base || command.trim() || 'unknown';
}

/**
 * Everything on the host that currently needs a person.
 *
 * Critical before warning, then in the order the operator would act on it. Pass `null` for a source
 * that could not be read; it is reported in `unavailable` instead of being silently treated as fine.
 */
export function deriveAttention(input: InsightInputs): Attention {
  const alerts: Alert[] = [];
  const unavailable: SourceName[] = [];
  const checked: SourceName[] = [];
  const empty: SourceName[] = [];

  const t = input.telemetry;
  if (!t) {
    unavailable.push('telemetry');
  } else {
    checked.push('telemetry');
    const checks: Array<{
      id: string;
      label: string;
      value: number | null | undefined;
      th: { warn: number; crit: number };
      unit: string;
      to: string;
    }> = [
      { id: 'cpu', label: 'CPU', value: t.cpuPercent, th: THRESHOLDS.cpu, unit: '%', to: '/monitoring' },
      { id: 'memory', label: 'Memory', value: t.ramPercent, th: THRESHOLDS.memory, unit: '%', to: '/monitoring' },
      { id: 'swap', label: 'Swap', value: t.swapPercent, th: THRESHOLDS.swap, unit: '%', to: '/monitoring' },
      { id: 'iowait', label: 'Disk wait', value: t.iowaitPercent, th: THRESHOLDS.iowait, unit: '%', to: '/monitoring' },
      { id: 'temp', label: 'Temperature', value: t.tempC, th: THRESHOLDS.temp, unit: ' C', to: '/monitoring' },
    ];
    for (const c of checks) {
      const level = levelFor(c.value, c.th);
      if (level === 'ok' || typeof c.value !== 'number') continue;
      alerts.push({
        id: c.id,
        severity: level === 'crit' ? 'critical' : 'warning',
        title: `${c.label} is at ${Math.round(c.value)}${c.unit}`,
        detail:
          level === 'crit'
            ? `Above the ${c.th.crit}${c.unit} critical threshold.`
            : `Above the ${c.th.warn}${c.unit} warning threshold.`,
        to: c.to,
      });
    }
  }

  if (!input.partitions) {
    unavailable.push('storage');
  } else {
    (realPartitions(input.partitions).length > 0 ? checked : empty).push('storage');
    for (const p of realPartitions(input.partitions)) {
      const level = levelFor(p.usagePercent, THRESHOLDS.disk);
      if (level === 'ok') continue;
      alerts.push({
        id: `disk:${p.mountPoint}`,
        severity: level === 'crit' ? 'critical' : 'warning',
        title: `${p.mountPoint} is ${pct(p.usagePercent)} full`,
        detail: `${p.freeGb.toFixed(1)} GB free of ${p.totalGb.toFixed(1)} GB on ${p.device}.`,
        to: '/disks',
      });
    }
  }

  if (!input.services) {
    unavailable.push('services');
  } else {
    (input.services.length > 0 ? checked : empty).push('services');
    const { failed, failedUnits } = summarizeServices(input.services);
    if (failed > 0) {
      alerts.push({
        id: 'services:failed',
        severity: 'critical',
        title: `${failed} systemd ${failed === 1 ? 'unit has' : 'units have'} failed`,
        detail: failedUnits
          .slice(0, 3)
          .map((s) => s.name)
          .join(', ') + (failed > 3 ? `, and ${failed - 3} more` : ''),
        to: '/services',
      });
    }
  }

  if (!input.health) {
    unavailable.push('health');
  } else {
    (input.health.length > 0 ? checked : empty).push('health');
    const h = summarizeHealth(input.health);
    if (h.red > 0) {
      alerts.push({
        id: 'health:red',
        severity: 'critical',
        title: `${h.red} health ${h.red === 1 ? 'check is' : 'checks are'} failing`,
        detail: h.notGreen
          .filter((i) => i.status === 'red')
          .slice(0, 3)
          .map((i) => i.name)
          .join(', '),
        to: '/health',
      });
    }
    if (h.yellow > 0) {
      alerts.push({
        id: 'health:yellow',
        severity: 'warning',
        title: `${h.yellow} health ${h.yellow === 1 ? 'check is' : 'checks are'} degraded`,
        detail: h.notGreen
          .filter((i) => i.status === 'yellow')
          .slice(0, 3)
          .map((i) => i.name)
          .join(', '),
        to: '/health',
      });
    }
  }

  if (input.containers === null) {
    unavailable.push('containers');
  } else if (input.containers !== undefined) {
    checked.push('containers');
    // Stopped and exited are routine; a container that is crash-looping or has died is not.
    const bad = input.containers.filter((c) => c.state === 'restarting' || c.state === 'dead');
    if (bad.length > 0) {
      alerts.push({
        id: 'containers:unhealthy',
        severity: 'critical',
        title: `${bad.length} ${bad.length === 1 ? 'container is' : 'containers are'} restarting or dead`,
        detail: bad
          .slice(0, 3)
          .map((c) => c.name)
          .join(', '),
        to: '/docker/containers',
      });
    }
  }

  const rank = { critical: 0, warning: 1 } as const;
  alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);

  return { alerts, unavailable, checked, empty, allClear: alerts.length === 0 && unavailable.length === 0 };
}
