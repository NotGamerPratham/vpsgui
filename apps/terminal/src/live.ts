import { asConnectError, type Api } from './api';
import { securityAndTunnelsDialog } from './dialogs';
import { $, h, icon, toast } from './dom';
import { formatBytes, formatUptime, hostLabel } from './logic';
import type { Sessions } from './session';
import type { Host, VpsLiveSnapshot } from './types';

/**
 * Real-time header HUD mounted inside `#bar`:
 *  - Encrypted SSH security & port-tunnels shield button
 *  - Multi-VPS Broadcast input toggle (when 2+ sessions are open)
 *  - Real-time VPS CPU & RAM pill
 *  - Live Concurrent Users pill (highlights when 2+ users are logged into the same VPS simultaneously)
 */
export class LiveHud {
  readonly el: HTMLElement;
  private readonly secBtn: HTMLButtonElement;
  private readonly bcastBtn: HTMLButtonElement;
  private readonly statsBtn: HTMLButtonElement;
  private readonly statsLabel: HTMLElement;
  private readonly usersBtn: HTMLButtonElement;
  private readonly usersLabel: HTMLElement;

  private timer = 0;
  private polling = false;
  private latest: VpsLiveSnapshot | null = null;

  constructor(private readonly api: Api, private readonly sessions: Sessions) {
    this.secBtn = h(
      'button',
      {
        type: 'button',
        class: 'hud-pill hud-secure',
        title: 'Inspect verified SSH host key & manage encrypted port tunnels (-L)',
        onclick: () => void this.openSecurity(),
      },
      icon('shield', 13),
      h('span', { text: 'SSH-2' }),
    ) as HTMLButtonElement;

    this.bcastBtn = h(
      'button',
      {
        type: 'button',
        class: 'hud-pill',
        title: 'Broadcast keystrokes to all open SSH tabs simultaneously',
        hidden: true,
        onclick: () => {
          this.sessions.broadcast = !this.sessions.broadcast;
          this.sync();
          toast(
            this.sessions.broadcast
              ? `Broadcast enabled across ${this.sessions.list.length} open hosts.`
              : 'Broadcast disabled.',
          );
        },
      },
      icon('broadcast', 13),
      h('span', { text: 'Broadcast' }),
    ) as HTMLButtonElement;

    this.statsLabel = h('span', { class: 'mono', text: 'Live VPS' });
    this.statsBtn = h(
      'button',
      {
        type: 'button',
        class: 'hud-pill',
        title: 'Open real-time VPS telemetry, processes & active users',
        onclick: () => {
          const active = this.sessions.active;
          if (active) void openLiveVpsModal(this.api, active.host, this.latest);
        },
      },
      icon('activity', 13),
      this.statsLabel,
    ) as HTMLButtonElement;

    this.usersLabel = h('span', { class: 'mono', text: '--' });
    this.usersBtn = h(
      'button',
      {
        type: 'button',
        class: 'hud-pill hud-users',
        title: 'Live users logged into this VPS right now',
        onclick: () => {
          const active = this.sessions.active;
          if (active) void openLiveVpsModal(this.api, active.host, this.latest, true);
        },
      },
      icon('users', 13),
      this.usersLabel,
    ) as HTMLButtonElement;

    this.el = h('div', { class: 'live-hud', hidden: true }, this.secBtn, this.bcastBtn, this.statsBtn, this.usersBtn);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.pollOnce();
    });
    this.timer = window.setInterval(() => void this.pollOnce(), 6000);
  }

  sync(): void {
    const active = this.sessions.active;
    const isOpen = Boolean(active && active.state === 'open' && active.id);
    // SSH details (host key, tunnels, telemetry) mean nothing for a local shell or a serial port,
    // but broadcasting keystrokes to every tab still does.
    const local = Boolean(active?.host.kind && active.host.kind !== 'ssh');
    this.el.hidden = !isOpen;
    this.secBtn.hidden = local;
    this.statsBtn.hidden = local;
    this.usersBtn.hidden = local;

    const multiTabs = this.sessions.list.filter((s) => s.state === 'open').length > 1;
    this.bcastBtn.hidden = !multiTabs;
    this.bcastBtn.dataset.active = String(this.sessions.broadcast && multiTabs);

    if (!isOpen || local) {
      this.latest = null;
      this.statsLabel.textContent = 'Live VPS';
      this.usersLabel.textContent = '--';
      delete this.usersBtn.dataset.multi;
      return;
    }

    if (!this.latest || this.latest.hostId !== active!.host.id) {
      this.latest = null;
      this.statsLabel.textContent = 'Live...';
      this.usersLabel.textContent = '...';
      void this.pollOnce();
    }
  }

  private async openSecurity(): Promise<void> {
    const active = this.sessions.active;
    if (!active || !active.id) return;
    const sec = await this.api.securityInfo(active.id).catch(() => null);
    await securityAndTunnelsDialog(this.api, active.host, sec);
  }

  private async pollOnce(): Promise<void> {
    if (this.polling || document.hidden) return;
    if (this.sessions.active?.host.kind && this.sessions.active.host.kind !== 'ssh') return;
    const active = this.sessions.active;
    if (!active || active.state !== 'open' || !active.id) return;

    this.polling = true;
    const targetHostId = active.host.id;
    try {
      const snap = await this.api.vpsLiveStatus(targetHostId);
      if (this.sessions.active?.host.id !== targetHostId) return;
      this.latest = snap;
      this.statsLabel.textContent = `CPU ${Math.round(snap.cpuPercent)}% · RAM ${Math.round(snap.memPercent)}%`;
      const count = snap.users.length;
      this.usersLabel.textContent = count === 1 ? '1 user' : `${count} users`;
      if (count > 1) this.usersBtn.dataset.multi = 'true';
      else delete this.usersBtn.dataset.multi;
      this.usersBtn.title =
        count > 1
          ? `${count} users concurrently logged into ${active.host.name} (${snap.users.map((u) => `${u.username}@${u.from}`).join(', ')})`
          : `${count} user logged into ${active.host.name}`;
    } catch {
      /* background HUD stays quiet if remote shell lacks /proc */
    } finally {
      this.polling = false;
    }
  }

  dispose(): void {
    clearInterval(this.timer);
  }
}

/**
 * Full real-time VPS resource & concurrent multi-user session inspector modal.
 * Refreshes live every 4 seconds over a background SSH exec channel while open.
 */
export function openLiveVpsModal(
  api: Api,
  host: Host,
  initial: VpsLiveSnapshot | null = null,
  focusUsers = false,
): Promise<void> {
  return new Promise((resolve) => {
    const layer = $('#modal');
    let closed = false;
    let inFlight = false;
    let snap: VpsLiveSnapshot | null = initial;
    let errText: string | null = null;

    const bodyBox = h('div', { class: 'live-modal-body' });

    const refresh = async () => {
      if (closed || inFlight) return;
      inFlight = true;
      try {
        snap = await api.vpsLiveStatus(host.id);
        errText = null;
      } catch (e) {
        errText = asConnectError(e).message;
      } finally {
        inFlight = false;
        if (!closed) draw();
      }
    };

    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(interval);
      document.removeEventListener('keydown', onKey);
      layer.removeEventListener('pointerdown', onOutside);
      layer.classList.remove('in');
      setTimeout(() => {
        layer.hidden = true;
        layer.replaceChildren();
      }, 180);
      resolve();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onOutside = (e: PointerEvent) => {
      if (e.target === layer) close();
    };

    const meter = (label: string, valueText: string, subText: string, pct: number) => {
      const clamped = Math.max(0, Math.min(100, pct));
      const level = clamped >= 88 ? 'crit' : clamped >= 70 ? 'warn' : 'ok';
      return h(
        'div',
        { class: 'live-meter' },
        h('div', { class: 'live-meter-top' }, h('span', { class: 'label', text: label }), h('span', { class: 'mono', text: valueText })),
        h('div', { class: 'live-bar', 'data-level': level }, h('i', { style: `width:${clamped}%` })),
        h('span', { class: 'sub mono', text: subText }),
      );
    };

    const draw = () => {
      if (errText && !snap) {
        bodyBox.replaceChildren(h('p', { class: 'error', text: errText }));
        return;
      }
      if (!snap) {
        bodyBox.replaceChildren(h('p', { class: 'note', text: `Sampling real-time telemetry from ${hostLabel(host)}...` }));
        return;
      }

      const uniqueNames = new Set(snap.users.map((u) => u.username));
      const multiSession = snap.users.length > 1;

      const usersBanner = h(
        'div',
        { class: multiSession ? 'users-banner multi' : 'users-banner' },
        icon('users', 15),
        h(
          'span',
          {
            text: multiSession
              ? `${snap.users.length} live sessions (${uniqueNames.size} distinct user${uniqueNames.size === 1 ? '' : 's'}) active on this VPS right now`
              : snap.users.length === 1
                ? '1 active login session on this VPS'
                : 'No interactive PTY login sessions reported by who/w',
          },
        ),
      );

      const usersSection = h(
        'div',
        { class: 'live-section', id: 'live-users-sec' },
        h('h3', { class: 'subhead', text: 'Live Users Connected to This Machine' }),
        usersBanner,
        snap.users.length > 0
          ? h(
              'div',
              { class: 'live-table' },
              h(
                'div',
                { class: 'live-tr live-th' },
                h('span', { text: 'User' }),
                h('span', { text: 'TTY' }),
                h('span', { text: 'Source IP / Host' }),
                h('span', { text: 'Login / Idle' }),
                h('span', { text: 'Active Command' }),
              ),
              ...snap.users.map((u) =>
                h(
                  'div',
                  { class: 'live-tr' },
                  h('span', { class: 'mono live-user-name', text: u.username }),
                  h('span', { class: 'mono muted', text: u.tty }),
                  h('span', { class: 'mono', text: u.from }),
                  h('span', { class: 'mono muted', text: `${u.loginTime} · ${u.idle}` }),
                  h('span', { class: 'mono live-cmd', text: u.command }),
                ),
              ),
            )
          : null,
      );

      const procsSection = h(
        'div',
        { class: 'live-section' },
        h('h3', { class: 'subhead', text: 'Top Live Processes' }),
        snap.topProcesses.length > 0
          ? h(
              'div',
              { class: 'live-table live-procs' },
              h(
                'div',
                { class: 'live-tr live-th' },
                h('span', { text: 'PID' }),
                h('span', { text: 'User' }),
                h('span', { text: 'CPU' }),
                h('span', { text: 'MEM' }),
                h('span', { text: 'Process' }),
              ),
              ...snap.topProcesses.map((p) =>
                h(
                  'div',
                  { class: 'live-tr' },
                  h('span', { class: 'mono muted', text: String(p.pid) }),
                  h('span', { class: 'mono', text: p.user }),
                  h('span', { class: 'mono', text: `${p.cpuPercent.toFixed(1)}%` }),
                  h('span', { class: 'mono', text: `${p.memPercent.toFixed(1)}%` }),
                  h('span', { class: 'mono live-cmd', text: p.command }),
                ),
              ),
            )
          : h('p', { class: 'note', text: 'Process list unavailable on this host.' }),
      );

      bodyBox.replaceChildren(
        h(
          'div',
          { class: 'live-meta-strip mono' },
          h('span', { text: `${snap.hostname} (${snap.kernel})` }),
          h('span', { text: `Uptime ${formatUptime(snap.uptimeSecs)}` }),
          h('span', { text: `Load ${snap.load1.toFixed(2)} / ${snap.load5.toFixed(2)} / ${snap.load15.toFixed(2)}` }),
          h('span', { text: `${snap.activeConnections} TCP sockets` }),
        ),
        h(
          'div',
          { class: 'live-meters-grid' },
          meter('CPU Usage', `${snap.cpuPercent.toFixed(1)}%`, `${snap.cpuCores} vCPU core(s)`, snap.cpuPercent),
          meter(
            'Memory',
            `${snap.memPercent.toFixed(1)}%`,
            `${formatBytes(snap.memUsedBytes)} / ${formatBytes(snap.memTotalBytes)}${snap.swapTotalBytes > 0 ? ` · Swap ${formatBytes(snap.swapUsedBytes)}` : ''}`,
            snap.memPercent,
          ),
          meter(
            'Root Disk (/)',
            `${snap.diskPercent.toFixed(1)}%`,
            `${formatBytes(snap.diskUsedBytes)} / ${formatBytes(snap.diskTotalBytes)}`,
            snap.diskPercent,
          ),
          meter(
            'Live Network I/O',
            `${formatBytes(snap.netRxBytesPerSec)}/s`,
            `Down ${formatBytes(snap.netRxBytesPerSec)}/s · Up ${formatBytes(snap.netTxBytesPerSec)}/s`,
            Math.min(100, ((snap.netRxBytesPerSec + snap.netTxBytesPerSec) / (10 * 1024 * 1024)) * 100),
          ),
        ),
        usersSection,
        procsSection,
      );

      if (focusUsers) {
        focusUsers = false;
        queueMicrotask(() => usersSection.scrollIntoView({ block: 'nearest' }));
      }
    };

    const card = h(
      'div',
      { class: 'card card-xl', role: 'dialog', 'aria-modal': 'true' },
      h(
        'div',
        { class: 'form' },
        h(
          'div',
          { class: 'live-head' },
          h(
            'div',
            {},
            h('h2', { text: `Live VPS Monitor · ${host.name}` }),
            h('p', { class: 'target', text: `${hostLabel(host)} · Real-time SSH telemetry (4s interval)` }),
          ),
          h(
            'div',
            { class: 'inline-acts' },
            h('button', { type: 'button', class: 'copybtn', onclick: () => void refresh() }, icon('refresh', 13), 'Refresh'),
            h('button', { type: 'button', class: 'primary', onclick: close, text: 'Done' }),
          ),
        ),
        bodyBox,
      ),
    );

    layer.replaceChildren(card);
    layer.hidden = false;
    requestAnimationFrame(() => layer.classList.add('in'));
    document.addEventListener('keydown', onKey);
    layer.addEventListener('pointerdown', onOutside);

    draw();
    void refresh();
    const interval = window.setInterval(() => void refresh(), 4000);
  });
}
