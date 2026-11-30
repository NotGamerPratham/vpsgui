import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  THRESHOLDS,
  commandName,
  deriveAttention,
  levelFor,
  realPartitions,
  summarizeHealth,
  summarizeServices,
  topProcesses,
  type InsightInputs,
  type PartitionLike,
} from '../src/features/dashboard/insights';
import type { ContainerItem } from '../src/types/docker';
import type { HealthStatusMatrix, ProcessItem, TelemetryPoint } from '../src/types/monitoring';

const telemetry = (over: Partial<TelemetryPoint> = {}): TelemetryPoint => ({
  timestamp: '2026-01-01T00:00:00Z',
  cpuPercent: 10,
  ramPercent: 40,
  swapPercent: 0,
  diskPercent: 30,
  netRxKbps: 0,
  netTxKbps: 0,
  iowaitPercent: 1,
  tempC: 45,
  ...over,
});

const part = (over: Partial<PartitionLike> = {}): PartitionLike => ({
  device: '/dev/sda1',
  mountPoint: '/',
  fsType: 'ext4',
  totalGb: 100,
  usedGb: 30,
  freeGb: 70,
  usagePercent: 30,
  ...over,
});

const health = (status: HealthStatusMatrix['status'], name = 'check'): HealthStatusMatrix => ({
  id: name,
  category: 'service',
  name,
  target: 'x',
  status,
  latencyMs: 1,
  message: '',
  lastCheck: '',
});

const proc = (over: Partial<ProcessItem>): ProcessItem => ({
  pid: 1,
  user: 'root',
  cpuPercent: 0,
  memoryPercent: 0,
  memoryMb: 0,
  command: 'x',
  threads: 1,
  state: 'S',
  ...over,
});

/** A host where everything was read and everything is fine. */
const healthy = (): InsightInputs => ({
  telemetry: telemetry(),
  partitions: [part()],
  services: [{ id: 'a', name: 'nginx', status: 'active' }],
  health: [health('green')],
  containers: [],
});

describe('levelFor', () => {
  it('is ok below warn, warn from warn, crit from crit', () => {
    const t = THRESHOLDS.disk;
    expect(levelFor(t.warn - 1, t)).toBe('ok');
    expect(levelFor(t.warn, t)).toBe('warn');
    expect(levelFor(t.crit - 1, t)).toBe('warn');
    expect(levelFor(t.crit, t)).toBe('crit');
  });

  it('treats a missing or non-finite reading as ok, never as a problem it cannot see', () => {
    for (const v of [null, undefined, NaN, Infinity]) expect(levelFor(v as number, THRESHOLDS.cpu)).toBe('ok');
  });
});

describe('deriveAttention: data honesty', () => {
  it('is all clear only when every source was read and nothing is wrong', () => {
    const a = deriveAttention(healthy());
    expect(a.alerts).toEqual([]);
    expect(a.unavailable).toEqual([]);
    expect(a.allClear).toBe(true);
  });

  it('never calls a source it could not read "fine"', () => {
    for (const key of ['telemetry', 'partitions', 'services', 'health'] as const) {
      const a = deriveAttention({ ...healthy(), [key]: null });
      expect(a.allClear, `${key} unreadable must not be all clear`).toBe(false);
      expect(a.unavailable).toHaveLength(1);
    }
  });

  it('names the unreadable source so the UI can say what is missing', () => {
    expect(deriveAttention({ ...healthy(), partitions: null }).unavailable).toEqual(['storage']);
    expect(deriveAttention({ ...healthy(), services: null }).unavailable).toEqual(['services']);
  });

  it('skips containers when Docker is not applicable, but reports them when Docker failed', () => {
    const noDocker = healthy();
    delete noDocker.containers;
    expect(deriveAttention(noDocker).allClear).toBe(true);
    expect(deriveAttention({ ...healthy(), containers: null }).unavailable).toEqual(['containers']);
  });

  it('still reports real problems from the sources it could read', () => {
    const a = deriveAttention({ ...healthy(), services: null, partitions: [part({ usagePercent: 95 })] });
    expect(a.alerts.map((x) => x.id)).toContain('disk:/');
    expect(a.unavailable).toEqual(['services']);
    expect(a.allClear).toBe(false);
  });
});

describe('deriveAttention: what an all-clear may claim', () => {
  it('names every source it genuinely looked at', () => {
    const a = deriveAttention(healthy());
    expect(a.checked).toEqual(['telemetry', 'storage', 'services', 'health', 'containers']);
    expect(a.empty).toEqual([]);
  });

  it('does not count an empty disk or unit list as checked', () => {
    // Regression: on a host the agent cannot inspect (it reads disks via df and units via systemctl,
    // so a Windows machine returns []), the dashboard said "everything checked is healthy: disks,
    // systemd units...". An empty list is "could not look", not "looked and found nothing wrong".
    const a = deriveAttention({ ...healthy(), partitions: [], services: [] });
    expect(a.checked).toEqual(['telemetry', 'health', 'containers']);
    expect(a.empty).toEqual(['storage', 'services']);
    // Still nothing to alert on, so it is an all-clear, but one that names only what it checked.
    expect(a.allClear).toBe(true);
  });

  it('treats a list holding only pseudo filesystems as empty storage', () => {
    const a = deriveAttention({
      ...healthy(),
      partitions: [part({ device: 'tmpfs', mountPoint: '/run', fsType: 'tmpfs' })],
    });
    expect(a.empty).toContain('storage');
    expect(a.checked).not.toContain('storage');
  });

  it('keeps unreadable and empty apart: one means failed, the other means nothing reported', () => {
    const a = deriveAttention({ ...healthy(), partitions: null, services: [] });
    expect(a.unavailable).toEqual(['storage']);
    expect(a.empty).toEqual(['services']);
  });
});

describe('deriveAttention: alerts', () => {
  it('flags a nearly full disk, critical at 90 and warning at 80', () => {
    const crit = deriveAttention({ ...healthy(), partitions: [part({ mountPoint: '/var', usagePercent: 92 })] });
    expect(crit.alerts[0]).toMatchObject({ id: 'disk:/var', severity: 'critical', to: '/disks' });
    const warn = deriveAttention({ ...healthy(), partitions: [part({ usagePercent: 83 })] });
    expect(warn.alerts[0]).toMatchObject({ severity: 'warning' });
  });

  it('ignores pseudo filesystems, so a full tmpfs does not raise a disk alarm', () => {
    const a = deriveAttention({
      ...healthy(),
      partitions: [part(), part({ device: 'tmpfs', mountPoint: '/run', fsType: 'tmpfs', usagePercent: 100 })],
    });
    expect(a.alerts).toEqual([]);
  });

  it('flags failed systemd units and names them', () => {
    const a = deriveAttention({
      ...healthy(),
      services: [
        { id: '1', name: 'nginx.service', status: 'failed' },
        { id: '2', name: 'docker.service', status: 'active' },
      ],
    });
    expect(a.alerts[0]).toMatchObject({ id: 'services:failed', severity: 'critical', to: '/services' });
    expect(a.alerts[0].title).toBe('1 systemd unit has failed');
    expect(a.alerts[0].detail).toBe('nginx.service');
  });

  it('truncates a long list of failed units but says how many were left out', () => {
    const services = Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, name: `u${i}.service`, status: 'failed' as const }));
    const a = deriveAttention({ ...healthy(), services });
    expect(a.alerts[0].title).toBe('5 systemd units have failed');
    expect(a.alerts[0].detail).toBe('u0.service, u1.service, u2.service, and 2 more');
  });

  it('separates red health checks (critical) from yellow ones (warning)', () => {
    const a = deriveAttention({ ...healthy(), health: [health('red', 'db'), health('yellow', 'cert'), health('green')] });
    expect(a.alerts.map((x) => [x.id, x.severity])).toEqual([
      ['health:red', 'critical'],
      ['health:yellow', 'warning'],
    ]);
  });

  it('flags a restarting or dead container, but not a routinely stopped one', () => {
    const c = (state: ContainerItem['state']): ContainerItem => ({
      id: state, name: state, image: 'i', state, status: '', ports: [], cpuPercent: 0, memoryUsageMb: 0, created: null,
    });
    expect(deriveAttention({ ...healthy(), containers: [c('exited'), c('stopped'), c('running')] }).allClear).toBe(true);
    const a = deriveAttention({ ...healthy(), containers: [c('restarting'), c('dead')] });
    expect(a.alerts[0]).toMatchObject({ id: 'containers:unhealthy', severity: 'critical' });
    expect(a.alerts[0].title).toBe('2 containers are restarting or dead');
  });

  it('flags resource pressure from telemetry', () => {
    const a = deriveAttention({
      ...healthy(),
      telemetry: telemetry({ cpuPercent: 97, ramPercent: 88, swapPercent: 60, iowaitPercent: 45 }),
    });
    const bySeverity = Object.fromEntries(a.alerts.map((x) => [x.id, x.severity]));
    expect(bySeverity).toEqual({ cpu: 'critical', iowait: 'critical', memory: 'warning', swap: 'warning' });
  });

  it('does not invent a temperature alert when the host reports no sensor', () => {
    // The agent sends null, not 0, when there is no thermal zone.
    expect(deriveAttention({ ...healthy(), telemetry: telemetry({ tempC: null }) }).allClear).toBe(true);
    expect(deriveAttention({ ...healthy(), telemetry: telemetry({ tempC: 92 }) }).alerts[0]).toMatchObject({
      id: 'temp',
      severity: 'critical',
    });
  });

  it('orders critical before warning', () => {
    const a = deriveAttention({
      ...healthy(),
      telemetry: telemetry({ ramPercent: 90 }), // warning
      services: [{ id: '1', name: 'x', status: 'failed' }], // critical
    });
    expect(a.alerts.map((x) => x.severity)).toEqual(['critical', 'warning']);
  });
});

describe('realPartitions', () => {
  it('drops pseudo filesystems and empty volumes, dedupes mounts, and puts the fullest first', () => {
    const out = realPartitions([
      part({ mountPoint: '/', usagePercent: 40 }),
      part({ mountPoint: '/', usagePercent: 40 }),
      part({ mountPoint: '/boot', usagePercent: 10 }),
      part({ mountPoint: '/data', usagePercent: 85 }),
      part({ mountPoint: '/run', fsType: 'tmpfs', usagePercent: 99 }),
      part({ mountPoint: '/zero', totalGb: 0 }),
    ]);
    expect(out.map((p) => p.mountPoint)).toEqual(['/data', '/', '/boot']);
  });
});

describe('topProcesses', () => {
  it('ranks by CPU, then memory as the tie-break', () => {
    const out = topProcesses(
      [
        proc({ pid: 1, cpuPercent: 5, memoryMb: 10 }),
        proc({ pid: 2, cpuPercent: 50, memoryMb: 1 }),
        proc({ pid: 3, cpuPercent: 5, memoryMb: 200 }),
      ],
      'cpu',
    );
    expect(out.map((p) => p.pid)).toEqual([2, 3, 1]);
  });

  it('ranks a process with no CPU reading after every measured one, never as idle', () => {
    // Windows cannot report per-process CPU. A null must not sort as 0 and so look like a quiet process.
    const out = topProcesses(
      [proc({ pid: 1, cpuPercent: null, memoryMb: 900 }), proc({ pid: 2, cpuPercent: 0, memoryMb: 1 })],
      'cpu',
    );
    expect(out.map((p) => p.pid)).toEqual([2, 1]);
  });

  it('ranks by memory when asked, and respects the limit', () => {
    const many = Array.from({ length: 10 }, (_, i) => proc({ pid: i, memoryMb: i }));
    const out = topProcesses(many, 'memory', 3);
    expect(out.map((p) => p.pid)).toEqual([9, 8, 7]);
  });

  it('does not mutate its input', () => {
    const input = [proc({ pid: 1, cpuPercent: 1 }), proc({ pid: 2, cpuPercent: 2 })];
    topProcesses(input, 'cpu');
    expect(input.map((p) => p.pid)).toEqual([1, 2]);
  });
});

describe('dashboard data access', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8');
  const HOOK = read('src/features/dashboard/useDashboardInsights.ts');
  const UI = read('src/features/dashboard/DashboardInsights.tsx');
  const PAGE = read('src/features/dashboard/DashboardPage.tsx');

  it('reads only through apiClient, never fetch directly', () => {
    expect(HOOK).toMatch(/apiClient\.get/);
    expect(HOOK).not.toMatch(/\bfetch\(/);
  });

  it('stops on 401, 403 and 429 instead of retrying into the agent lockout', () => {
    expect(HOOK).toMatch(/isHaltingStatus/);
    expect(HOOK).toMatch(/halted\.current = true/);
  });

  it('backs off with the shared pacing rules and sleeps while the tab is hidden', () => {
    expect(HOOK).toMatch(/livePollDelay\(INSIGHTS_REFRESH_MS/);
    expect(HOOK).toMatch(/document\.hidden/);
  });

  it('never turns a failed read into an empty list', () => {
    // A failed source stays null. Replacing it with [] would read as "no failed units".
    expect(HOOK).toMatch(/Array\.isArray\(r\.value\) \? r\.value : null/);
  });

  it('has the dashboard render it, and passes a failed Docker read as not-applicable', () => {
    expect(PAGE).toContain('<DashboardInsights');
    expect(PAGE).toMatch(/dockerError \|\| containers === null \? undefined : containers/);
  });

  it('derives its all-clear wording from what was checked, not from a fixed sentence', () => {
    expect(UI).toMatch(/attention\.checked\.map/);
    expect(UI).not.toMatch(/Everything checked is healthy: resources, disks/);
  });

  it('uses only Lucide icons and no emoji', () => {
    expect(UI).toMatch(/from 'lucide-react'/);
    expect(UI).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});

describe('summaries', () => {
  it('counts services by state', () => {
    const s = summarizeServices([
      { id: '1', name: 'a', status: 'active' },
      { id: '2', name: 'b', status: 'failed' },
      { id: '3', name: 'c', status: 'inactive' },
    ]);
    expect(s).toMatchObject({ total: 3, active: 1, inactive: 1, failed: 1 });
    expect(s.failedUnits.map((u) => u.name)).toEqual(['b']);
  });

  it('counts health checks and lists the worst first', () => {
    const h = summarizeHealth([health('yellow', 'y'), health('green', 'g'), health('red', 'r')]);
    expect(h).toMatchObject({ total: 3, green: 1, yellow: 1, red: 1 });
    expect(h.notGreen.map((i) => i.name)).toEqual(['r', 'y']);
  });

  it('reduces a command line to a short executable name', () => {
    expect(commandName('/usr/sbin/nginx -g daemon off;')).toBe('nginx');
    expect(commandName('node agent/server.js')).toBe('node');
    expect(commandName('  ')).toBe('unknown');
  });
});
