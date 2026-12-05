import type { ITheme } from '@xterm/xterm';

export interface AppTheme {
  id: string;
  name: string;
  /** Colours for the window around the terminal. */
  chrome: { bg: string; panel: string; line: string; fg: string; muted: string; accent: string };
  terminal: ITheme;
}

const ansi = (o: Partial<ITheme>): ITheme => o;

export const THEMES: AppTheme[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    chrome: { bg: '#000000', panel: '#0d0d0d', line: '#1c1c1c', fg: '#e8e8e8', muted: '#8a8a8a', accent: '#39e85f' },
    terminal: ansi({
      background: '#000000', foreground: '#e8e8e8', cursor: '#e8e8e8', cursorAccent: '#000000', selectionBackground: '#2b3a55',
      black: '#000000', red: '#ff5c57', green: '#39e85f', yellow: '#f3f99d', blue: '#5c8dff', magenta: '#ff6ac1', cyan: '#9aedfe', white: '#e8e8e8',
      brightBlack: '#686868', brightRed: '#ff6e67', brightGreen: '#5af78e', brightYellow: '#f4f99d', brightBlue: '#7aa5ff', brightMagenta: '#ff92d0', brightCyan: '#a4ffff', brightWhite: '#ffffff',
    }),
  },
  {
    id: 'dracula',
    name: 'Dracula',
    chrome: { bg: '#282a36', panel: '#21222c', line: '#343746', fg: '#f8f8f2', muted: '#8a90b0', accent: '#50fa7b' },
    terminal: ansi({
      background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', selectionBackground: '#44475a',
      black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
      brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff',
    }),
  },
  {
    id: 'solarized',
    name: 'Solarized Dark',
    chrome: { bg: '#002b36', panel: '#00212b', line: '#0a3a46', fg: '#eee8d5', muted: '#7f9aa1', accent: '#859900' },
    terminal: ansi({
      background: '#002b36', foreground: '#93a1a1', cursor: '#93a1a1', selectionBackground: '#073642',
      black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
      brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83', brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3',
    }),
  },
  {
    id: 'nord',
    name: 'Nord',
    chrome: { bg: '#2e3440', panel: '#272c36', line: '#3b4252', fg: '#eceff4', muted: '#8e99ad', accent: '#a3be8c' },
    terminal: ansi({
      background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', selectionBackground: '#434c5e',
      black: '#3b4252', red: '#bf616a', green: '#a3be8c', yellow: '#ebcb8b', blue: '#81a1c1', magenta: '#b48ead', cyan: '#88c0d0', white: '#e5e9f0',
      brightBlack: '#4c566a', brightRed: '#bf616a', brightGreen: '#a3be8c', brightYellow: '#ebcb8b', brightBlue: '#81a1c1', brightMagenta: '#b48ead', brightCyan: '#8fbcbb', brightWhite: '#eceff4',
    }),
  },
  {
    id: 'paper',
    name: 'Paper',
    chrome: { bg: '#fbfbf8', panel: '#f1f1ec', line: '#dcdcd4', fg: '#1f2328', muted: '#586070', accent: '#1a7f37' },
    terminal: ansi({
      background: '#fbfbf8', foreground: '#1f2328', cursor: '#1f2328', cursorAccent: '#fbfbf8', selectionBackground: '#cfe3ff',
      black: '#24292f', red: '#cf222e', green: '#1a7f37', yellow: '#9a6700', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
      brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#116329', brightYellow: '#7d4e00', brightBlue: '#0550ae', brightMagenta: '#6639ba', brightCyan: '#3192aa', brightWhite: '#8c959f',
    }),
  },
];

export const DEFAULT_THEME = THEMES[0];

export function themeById(id: string | undefined): AppTheme {
  return THEMES.find((t) => t.id === id) ?? DEFAULT_THEME;
}

/** Paint the window chrome from a theme's colours. */
export function applyChrome(theme: AppTheme, root: HTMLElement = document.documentElement): void {
  const c = theme.chrome;
  root.style.setProperty('--bg', c.bg);
  root.style.setProperty('--panel', c.panel);
  root.style.setProperty('--line', c.line);
  root.style.setProperty('--fg', c.fg);
  root.style.setProperty('--muted', c.muted);
  root.style.setProperty('--accent', c.accent);
}
