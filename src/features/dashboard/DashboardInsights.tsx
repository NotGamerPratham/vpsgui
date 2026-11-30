import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HardDrive,
  HeartPulse,
  Info,
  ListOrdered,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Settings2,
} from 'lucide-react';

import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Progress } from '../../components/ui/progress';
import type { ContainerItem } from '../../types/docker';
import type { TelemetryPoint } from '../../types/monitoring';
import {
  THRESHOLDS,
  commandName,
  deriveAttention,
  levelFor,
  realPartitions,
  summarizeHealth,
  summarizeServices,
  topProcesses,
  type SourceName,
} from './insights';
import { useDashboardInsights } from './useDashboardInsights';

const SOURCE_LABEL: Record<SourceName, string> = {
  telemetry: 'live telemetry',
  storage: 'disks',
  services: 'systemd units',
  health: 'health checks',
  containers: 'containers',
};

/** What an all-clear may name: only sources that were read and actually had something to look at. */
const CHECKED_LABEL: Record<SourceName, string> = {
  telemetry: 'CPU, memory and load',
  storage: 'disks',
  services: 'systemd units',
  health: 'health checks',
  containers: 'containers',
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Whole gigabytes for big volumes, one decimal for small ones, so a 100 MB EFI partition is not "0 / 0 GB". */
function formatGb(gb: number): string {
  return gb >= 10 ? gb.toFixed(0) : gb.toFixed(1);
}

function formatMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

const BAR: Record<'ok' | 'warn' | 'crit', string> = {
  ok: 'bg-primary',
  warn: 'bg-amber-500',
  crit: 'bg-rose-500',
};

/** Shown in a card whose source has not been read yet, or could not be. Never a fake empty list. */
function SourceState({ loaded, what }: { loaded: boolean; what: string }) {
  return (
    <p className="py-6 text-center text-xs text-muted-foreground">
      {loaded ? `Could not read ${what} from the agent.` : `Reading ${what}...`}
    </p>
  );
}

function CardLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-xs text-foreground/80 transition-colors hover:text-foreground"
    >
      {label}
      <ArrowRight aria-hidden className="h-3 w-3" />
    </Link>
  );
}

interface Props {
  /** The latest live sample, from the dashboard's own telemetry feed. */
  telemetry: TelemetryPoint | null;
  /**
   * undefined when Docker is not applicable or not readable (the Containers card reports that on its
   * own), so a host without Docker is not nagged forever.
   */
  containers: ContainerItem[] | undefined;
}

export function DashboardInsights({ telemetry, containers }: Props) {
  const s = useDashboardInsights();
  const [procSort, setProcSort] = useState<'cpu' | 'memory'>('cpu');

  const attention = useMemo(
    () =>
      deriveAttention({
        telemetry,
        partitions: s.partitions,
        services: s.services,
        health: s.health,
        containers,
      }),
    [telemetry, s.partitions, s.services, s.health, containers],
  );

  const parts = useMemo(() => (s.partitions ? realPartitions(s.partitions) : null), [s.partitions]);
  const procs = useMemo(() => (s.processes ? topProcesses(s.processes, procSort, 5) : null), [s.processes, procSort]);
  const services = useMemo(() => (s.services ? summarizeServices(s.services) : null), [s.services]);
  const health = useMemo(() => (s.health ? summarizeHealth(s.health) : null), [s.health]);

  const waiting = !s.loaded || telemetry === null;
  const critical = attention.alerts.filter((a) => a.severity === 'critical').length;

  return (
    <>
      {/* Needs attention */}
      <section aria-labelledby="attention-heading">
        <Card
          className={
            attention.alerts.length === 0
              ? undefined
              : critical > 0
                ? 'border-rose-500/30'
                : 'border-amber-500/30'
          }
        >
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/70 pb-4">
            <div className="flex items-center gap-2.5">
              {attention.alerts.length === 0 ? (
                <ShieldCheck aria-hidden className="h-4 w-4 text-emerald-400" />
              ) : (
                <ShieldAlert aria-hidden className={`h-4 w-4 ${critical > 0 ? 'text-rose-400' : 'text-amber-400'}`} />
              )}
              <CardTitle id="attention-heading" className="text-sm font-semibold">
                Needs attention
              </CardTitle>
              {attention.alerts.length > 0 ? (
                <Badge variant={critical > 0 ? 'destructive' : 'warning'}>{attention.alerts.length}</Badge>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={s.refresh}
              disabled={s.refreshing}
              aria-label="Re-check the host now"
              className="gap-1.5 text-xs"
            >
              <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${s.refreshing ? 'animate-spin' : ''}`} />
              Re-check
            </Button>
          </CardHeader>

          <CardContent className="pt-4">
            {s.haltReason ? (
              <p className="flex items-start gap-2 text-xs text-amber-400" role="alert">
                <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {s.haltReason} Checks are paused until then.
              </p>
            ) : waiting ? (
              <p className="text-xs text-muted-foreground">Checking the host...</p>
            ) : (
              <>
                {attention.alerts.length === 0 && attention.unavailable.length === 0 ? (
                  <p className="flex items-center gap-2 text-sm text-foreground/90">
                    <CheckCircle2 aria-hidden className="h-4 w-4 text-emerald-400" />
                    {attention.checked.length > 0
                      ? `Everything checked is healthy: ${joinList(attention.checked.map((c) => CHECKED_LABEL[c]))}.`
                      : 'Nothing to report.'}
                  </p>
                ) : null}

                {attention.empty.length > 0 ? (
                  <p
                    className={`flex items-start gap-2 text-xs text-muted-foreground ${attention.alerts.length || attention.checked.length ? 'mt-3' : ''}`}
                  >
                    <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Not checked, because the agent reported none: {joinList(attention.empty.map((c) => SOURCE_LABEL[c]))}.
                    {' '}That is expected on a host the agent cannot inspect, such as a non-Linux machine.
                  </p>
                ) : null}

                {attention.alerts.length > 0 ? (
                  <ul className="divide-y divide-border/60">
                    {attention.alerts.map((a) => (
                      <li key={a.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <AlertTriangle
                            aria-hidden
                            className={`mt-0.5 h-4 w-4 shrink-0 ${a.severity === 'critical' ? 'text-rose-400' : 'text-amber-400'}`}
                          />
                          <div className="min-w-0">
                            <p className="text-sm text-foreground">
                              <span className="sr-only">{a.severity}: </span>
                              {a.title}
                            </p>
                            {a.detail ? <p className="truncate text-xs text-muted-foreground">{a.detail}</p> : null}
                          </div>
                        </div>
                        <CardLink to={a.to} label="Open" />
                      </li>
                    ))}
                  </ul>
                ) : null}

                {attention.unavailable.length > 0 ? (
                  <p
                    className={`flex items-start gap-2 text-xs text-muted-foreground ${attention.alerts.length ? 'mt-4 border-t border-border/60 pt-3' : ''}`}
                  >
                    <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Could not read {attention.unavailable.map((u) => SOURCE_LABEL[u]).join(', ')}. Nothing is
                    assumed about{' '}
                    {attention.unavailable.length === 1 ? 'it' : 'them'}, so the all-clear is withheld.
                  </p>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Top processes, storage, services, health */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2 xl:grid-cols-4" aria-label="Host details">
        {/* Top processes */}
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/70 pb-4">
            <div className="flex items-center gap-2.5">
              <ListOrdered aria-hidden className="h-4 w-4 text-muted-foreground" />
              <CardTitle className="text-sm font-semibold">Top processes</CardTitle>
            </div>
            <div className="inline-flex rounded-md border border-border/70 p-0.5" role="group" aria-label="Sort processes by">
              {(['cpu', 'memory'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProcSort(key)}
                  aria-pressed={procSort === key}
                  className={`rounded px-2.5 py-1 text-xs transition-colors ${
                    procSort === key ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {key === 'cpu' ? 'CPU' : 'Memory'}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {procs === null ? (
              <SourceState loaded={s.loaded} what="processes" />
            ) : procs.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">The agent reported no processes.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-2 font-medium">Process</th>
                    <th className="py-2 text-right font-medium">CPU</th>
                    <th className="py-2 text-right font-medium">Memory</th>
                    <th className="hidden py-2 pl-4 font-medium sm:table-cell">User</th>
                  </tr>
                </thead>
                <tbody>
                  {procs.map((p) => (
                    <tr key={p.pid} className="border-t border-border/50">
                      <td className="max-w-[12rem] truncate py-2" title={p.command}>
                        {commandName(p.command)}
                        <span className="ml-2 text-xs text-muted-foreground">{p.pid}</span>
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {p.cpuPercent === null ? '—' : `${p.cpuPercent.toFixed(1)}%`}
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatMb(p.memoryMb)}</td>
                      <td className="hidden max-w-[7rem] truncate py-2 pl-4 text-muted-foreground sm:table-cell">{p.user}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="mt-3 flex justify-end">
              <CardLink to="/monitoring" label="All processes" />
            </div>
          </CardContent>
        </Card>

        {/* Storage */}
        <Card>
          <CardHeader className="flex flex-row items-center gap-2.5 border-b border-border/70 pb-4">
            <HardDrive aria-hidden className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm font-semibold">Storage</CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {parts === null ? (
              <SourceState loaded={s.loaded} what="disks" />
            ) : parts.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No mounted disks reported.</p>
            ) : (
              <ul className="space-y-4">
                {parts.slice(0, 5).map((p) => {
                  const level = levelFor(p.usagePercent, THRESHOLDS.disk);
                  return (
                    <li key={p.mountPoint}>
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate text-foreground" title={p.device}>
                          {p.mountPoint}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {formatGb(p.usedGb)} / {formatGb(p.totalGb)} GB
                          <span className="ml-1.5 text-foreground">{Math.round(p.usagePercent)}%</span>
                        </span>
                      </div>
                      <Progress
                        value={p.usagePercent}
                        className="mt-1.5 h-1.5"
                        indicatorClassName={BAR[level]}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-4 flex justify-end">
              <CardLink to="/disks" label="Manage disks" />
            </div>
          </CardContent>
        </Card>

        {/* Services and health */}
        <Card>
          <CardHeader className="flex flex-row items-center gap-2.5 border-b border-border/70 pb-4">
            <Settings2 aria-hidden className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm font-semibold">Services and health</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5 pt-4">
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">systemd units</span>
                <CardLink to="/services" label="Services" />
              </div>
              {services === null ? (
                <SourceState loaded={s.loaded} what="units" />
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="success">{services.active} active</Badge>
                    <Badge variant="outline">{services.inactive} inactive</Badge>
                    <Badge variant={services.failed > 0 ? 'destructive' : 'outline'}>{services.failed} failed</Badge>
                  </div>
                  {services.failedUnits.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-xs text-rose-400">
                      {services.failedUnits.slice(0, 3).map((u) => (
                        <li key={u.id} className="truncate">
                          {u.name}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </div>

            <div className="border-t border-border/60 pt-4">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <HeartPulse aria-hidden className="h-3.5 w-3.5" />
                  Health checks
                </span>
                <CardLink to="/health" label="Matrix" />
              </div>
              {health === null ? (
                <SourceState loaded={s.loaded} what="health checks" />
              ) : health.total === 0 ? (
                <p className="text-xs text-muted-foreground">No health checks reported.</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="success">{health.green} healthy</Badge>
                    <Badge variant={health.yellow > 0 ? 'warning' : 'outline'}>{health.yellow} degraded</Badge>
                    <Badge variant={health.red > 0 ? 'destructive' : 'outline'}>{health.red} failing</Badge>
                  </div>
                  {health.notGreen.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                      {health.notGreen.slice(0, 3).map((i) => (
                        <li key={i.id} className="truncate" title={i.message}>
                          <span className={i.status === 'red' ? 'text-rose-400' : 'text-amber-400'}>{i.name}</span>
                          {i.message ? <span> · {i.message}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </section>
    </>
  );
}
