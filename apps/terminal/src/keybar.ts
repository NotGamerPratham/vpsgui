import { h } from './dom';
import type { Sessions } from './session';

/**
 * The keys a phone keyboard does not have, in one scrolling row above it. Arrow keys use the
 * application-mode sequences when the program asked for them (vim, less), as a real terminal does.
 */
export function mountKeybar(root: HTMLElement, sessions: Sessions): { sync: () => void } {
  const arrow = (final: 'A' | 'B' | 'C' | 'D') => () => {
    const app = sessions.active?.term.modes.applicationCursorKeysMode ?? false;
    sessions.sendKey(`\x1b${app ? 'O' : '['}${final}`);
  };
  const keys: Array<{ label: string; aria: string; run: () => void; sticky?: boolean }> = [
    { label: 'Esc', aria: 'Escape', run: () => sessions.sendKey('\x1b') },
    { label: 'Tab', aria: 'Tab', run: () => sessions.sendKey('\t') },
    { label: 'Ctrl', aria: 'Control, applies to the next key', run: () => (sessions.ctrl = !sessions.ctrl), sticky: true },
    { label: '←', aria: 'Left', run: arrow('D') },
    { label: '↓', aria: 'Down', run: arrow('B') },
    { label: '↑', aria: 'Up', run: arrow('A') },
    { label: '→', aria: 'Right', run: arrow('C') },
    { label: '|', aria: 'Pipe', run: () => sessions.sendKey('|') },
    { label: '/', aria: 'Slash', run: () => sessions.sendKey('/') },
    { label: '-', aria: 'Hyphen', run: () => sessions.sendKey('-') },
    { label: '~', aria: 'Tilde', run: () => sessions.sendKey('~') },
    { label: '$', aria: 'Dollar', run: () => sessions.sendKey('$') },
  ];
  const buttons = keys.map((k) =>
    h('button', {
      type: 'button',
      class: 'key',
      'aria-label': k.aria,
      text: k.label,
      // pointerdown, not click: keeps focus in the terminal so the soft keyboard stays up.
      onpointerdown: (e: Event) => {
        e.preventDefault();
        k.run();
        sync();
      },
    }),
  );
  root.replaceChildren(...buttons);

  const sync = () => {
    root.hidden = !sessions.active || sessions.active.state !== 'open';
    buttons[2].classList.toggle('on', sessions.ctrl);
  };
  sync();
  return { sync };
}
