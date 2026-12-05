import { asConnectError, loadApi } from './api';
import { hostKeyDialog } from './dialogs';
import { $, h, icon, LITE, toast } from './dom';
import { mountKeybar } from './keybar';
import { Panel } from './panel';
import { Sessions } from './session';
import { applyChrome, themeById } from './themes';
import './style.css';

async function main(): Promise<void> {
  if (LITE) document.documentElement.dataset.lite = '';

  const api = await loadApi();
  let theme = themeById((await api.settings()).theme);
  applyChrome(theme);

  const stage = $('#stage');
  const sessions = new Sessions(api, $('#term'), $('#tabs'), theme.terminal, () => {
    keybar.sync();
    panel.refresh();
    $('#empty').hidden = sessions.list.length > 0;
  });
  const keybar = mountKeybar($('#keybar'), sessions);

  const panel = new Panel($('#panel'), {
    api,
    sessions,
    theme: () => theme.id,
    setTheme: (id) => {
      theme = themeById(id);
      applyChrome(theme);
      sessions.setTheme(theme.terminal);
      void api.setTheme(theme.id);
    },
  });

  // The typed hint on the empty screen.
  const hint = $('#hint');
  const text = matchMedia('(max-width: 820px)').matches ? 'open the panel, pick a host' : 'pick a host on the right';
  hint.textContent = text;
  hint.style.setProperty('--n', String(text.length));

  // Panel toggle: docked on a wide window, a bottom sheet on a narrow one.
  const toggle = $('#toggle');
  toggle.append(icon('panel', 18));
  toggle.addEventListener('click', () => {
    const narrow = matchMedia('(max-width: 820px)').matches;
    document.body.classList.toggle(narrow ? 'panel-open' : 'panel-collapsed');
    // The terminal's width changes with a docked panel; refit once the next frame has laid out.
    requestAnimationFrame(() => sessions.refit());
  });
  // Tapping the terminal on a phone closes an open sheet.
  stage.addEventListener('pointerdown', () => document.body.classList.remove('panel-open'));

  await api.onHostKeyPrompt(async (p) => {
    const trust = await hostKeyDialog(p);
    await api.hostKeyDecision(p.requestId, trust);
  });
  await api.onClosed((e) => sessions.closed(e.id, e.reason));

  try {
    await panel.load();
  } catch (e) {
    toast(asConnectError(e).message);
  }
  $('#empty').hidden = false;
  stage.append(h('span', { class: 'ready' }));
}

main().catch((e) => {
  document.body.append(h('p', { class: 'fatal', text: e instanceof Error ? e.message : String(e) }));
});
