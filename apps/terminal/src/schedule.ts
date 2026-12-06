import type { Api } from './api';
import { confirmDialog } from './dialogs';
import { $, h, icon, toast } from './dom';
import { afterRun, detectDangerousCommand, untilText, validateSchedule, type ScheduleSpec, type ScheduleState } from './logic';
import type { Session, Sessions } from './session';

/**
 * Commands set to run later in a tab, once or on repeat. They live with the tab: closing it (or
 * the app) cancels them, so both ask first. While any are waiting the computer is kept from
 * sleeping, because a sleeping laptop runs nothing.
 */
export class Scheduler {
  private readonly byTab = new Map<Session, ScheduleState[]>();
  private awake = false;

  constructor(
    private readonly api: Api,
    private readonly sessions: Sessions,
    private readonly changed: () => void,
  ) {
    window.setInterval(() => this.tick(), 1000);
  }

  list(s: Session): ScheduleState[] {
    return this.byTab.get(s) ?? [];
  }

  count(s?: Session): number {
    if (s) return this.list(s).length;
    let n = 0;
    for (const l of this.byTab.values()) n += l.length;
    return n;
  }

  add(s: Session, spec: ScheduleSpec): void {
    const item: ScheduleState = { ...spec, id: Math.random().toString(36).slice(2, 10), nextAt: Date.now() + spec.minutes * 60_000, runs: 0 };
    this.byTab.set(s, [...this.list(s), item]);
    this.sync();
  }

  cancel(s: Session, id: string): void {
    const left = this.list(s).filter((x) => x.id !== id);
    if (left.length) this.byTab.set(s, left);
    else this.byTab.delete(s);
    this.sync();
  }

  /** Forget the schedules of tabs that no longer exist. */
  prune(): void {
    let gone = false;
    for (const s of [...this.byTab.keys()]) {
      if (!this.sessions.list.includes(s)) {
        this.byTab.delete(s);
        gone = true;
      }
    }
    if (gone) this.sync();
  }

  private tick(): void {
    const now = Date.now();
    let changed = false;
    for (const [s, items] of this.byTab) {
      const keep: ScheduleState[] = [];
      for (const item of items) {
        if (item.nextAt > now) {
          keep.push(item);
          continue;
        }
        changed = true;
        item.runs += 1;
        const ran = this.sessions.sendTo(s, `${item.command}\r`);
        if (!ran) {
          s.say(`[Scheduled "${item.command}" did not run: this tab is not connected]`, 'red');
          if (s.state === 'closed') continue; // a dead tab drops its schedules
        }
        const next = afterRun(item, now);
        if (next !== null) keep.push({ ...item, nextAt: next });
      }
      if (keep.length) this.byTab.set(s, keep);
      else this.byTab.delete(s);
    }
    if (changed) this.sync();
  }

  private sync(): void {
    const want = this.count() > 0;
    if (want !== this.awake) {
      this.awake = want;
      this.api.keepAwake(want).catch((e: unknown) => {
        if (want) toast(`Schedules are set, but ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    this.changed();
  }
}

/** The schedule dialog for one tab: what is waiting, and a form to add another. */
export function scheduleDialog(s: Session, scheduler: Scheduler): void {
  const layer = $('#modal');
  const card = h('div', { class: 'card card-wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Scheduled commands' });

  const command = h('input', { type: 'text', placeholder: 'e.g. df -h && free -m', autocomplete: 'off', spellcheck: 'false', class: 'mono' }) as HTMLInputElement;
  const minutes = h('input', { type: 'number', min: '1', step: '1', value: '5' }) as HTMLInputElement;
  const kind = h('select', {}, h('option', { value: 'once', text: 'once, in' }), h('option', { value: 'every', text: 'every' })) as HTMLSelectElement;
  const maxRuns = h('input', { type: 'number', min: '0', step: '1', value: '0', title: '0 = until the tab closes' }) as HTMLInputElement;
  const runsField = h('label', { class: 'field inline', hidden: true }, h('span', { class: 'label', text: 'times (0 = no limit)' }), maxRuns);
  kind.addEventListener('change', () => (runsField.hidden = kind.value !== 'every'));
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const listEl = h('div', { class: 'sched-list' });

  const renderList = () => {
    const items = scheduler.list(s);
    listEl.replaceChildren(
      ...(items.length
        ? items.map((x) =>
            h(
              'div',
              { class: 'sched-row' },
              h('code', { text: x.command }),
              h('span', { class: 'sched-when', text: `${x.kind === 'every' ? `every ${x.minutes} min` : 'once'} · next ${untilText(x.nextAt, Date.now())}${x.runs ? ` · ran ${x.runs}x` : ''}` }),
              h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Cancel ${x.command}`, title: 'Cancel', onclick: () => (scheduler.cancel(s, x.id), renderList()) }, icon('trash', 14)),
            ),
          )
        : [h('p', { class: 'none', text: 'Nothing scheduled in this tab.' })]),
    );
  };
  renderList();
  const timer = window.setInterval(renderList, 1000);

  const close = () => {
    window.clearInterval(timer);
    document.removeEventListener('keydown', onKey);
    layer.classList.remove('in');
    setTimeout(() => {
      layer.hidden = true;
      layer.replaceChildren();
    }, 200);
    s.term.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };

  const form = h(
    'form',
    {
      class: 'form',
      novalidate: true,
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const spec: ScheduleSpec = { command: command.value.trim(), kind: kind.value === 'every' ? 'every' : 'once', minutes: Number(minutes.value), maxRuns: kind.value === 'every' ? Number(maxRuns.value || 0) : 0 };
        const problem = validateSchedule(spec);
        if (problem) {
          error.textContent = problem;
          error.hidden = false;
          return;
        }
        const danger = detectDangerousCommand(spec.command);
        if (danger && !(await confirmDialog('Schedule a destructive command?', `${danger.title}. It will run without asking again.`, 'Schedule it'))) {
          scheduleDialog(s, scheduler);
          return;
        }
        error.hidden = true;
        scheduler.add(s, spec);
        command.value = '';
        toast(spec.kind === 'once' ? `Runs in ${spec.minutes} min.` : `Runs every ${spec.minutes} min.`);
        // confirmDialog replaced this card; reopen it so the new entry is visible.
        if (!card.isConnected) scheduleDialog(s, scheduler);
        else renderList();
      },
    },
    h('h2', { text: `Scheduled commands · ${s.host.name}` }),
    h('p', { class: 'hint', text: 'Typed into this tab when due, as if you typed them. The computer is kept awake while any are waiting; closing the tab or the app cancels them, and both ask first.' }),
    listEl,
    error,
    h('label', { class: 'field' }, h('span', { class: 'label', text: 'Command' }), command),
    h('div', { class: 'sched-when-row' }, h('span', { text: 'Run' }), kind, minutes, h('span', { text: 'minutes' }), runsField),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'ghost', text: 'Done', onclick: close }), h('button', { type: 'submit', class: 'primary', text: 'Schedule' })),
  );
  card.append(form);
  layer.replaceChildren(card);
  layer.hidden = false;
  requestAnimationFrame(() => layer.classList.add('in'));
  document.addEventListener('keydown', onKey);
  layer.addEventListener('pointerdown', (e) => e.target === layer && close(), { once: true });
  queueMicrotask(() => command.focus());
}
