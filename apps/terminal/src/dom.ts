import {
  createElement,
  Activity,
  ArrowLeftRight,
  ArrowUp,
  Braces,
  Cable,
  Check,
  Clock,
  Keyboard,
  PackagePlus,
  Copy,
  CornerDownLeft,
  Cpu,
  Download,
  Eye,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  House,
  KeyRound,
  Lock,
  Palette,
  PanelRight,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  TriangleAlert,
  Unplug,
  Upload,
  Users,
  X,
} from 'lucide';

const ICONS = {
  hosts: Rocket,
  keychain: KeyRound,
  snippets: Braces,
  history: Clock,
  themes: Palette,
  search: Search,
  plus: Plus,
  play: Play,
  edit: Pencil,
  trash: Trash2,
  close: X,
  panel: PanelRight,
  server: Server,
  enter: CornerDownLeft,
  unplug: Unplug,
  home: House,
  download: Download,
  upload: Upload,
  sftp: ArrowLeftRight,
  folder: Folder,
  file: File,
  folderPlus: FolderPlus,
  refresh: RefreshCw,
  copy: Copy,
  check: Check,
  arrowUp: ArrowUp,
  hardDrive: HardDrive,
  lock: Lock,
  eye: Eye,
  terminal: Terminal,
  generate: Sparkles,
  settings: Settings,
  activity: Activity,
  users: Users,
  shield: ShieldCheck,
  warning: TriangleAlert,
  folderOpen: FolderOpen,
  tunnel: Cable,
  broadcast: Radio,
  cpu: Cpu,
  keyboard: Keyboard,
  install: PackagePlus,
  serial: Cable,
  local: Terminal,
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): SVGElement {
  const svg = createElement(ICONS[name]);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

type Child = Node | string | number | null | false | undefined;
type Props = {
  class?: string;
  text?: string;
  [attr: string]: unknown;
};

/** Build an element: `h('button', { class: 'x', onclick: fn }, icon('plus'), 'New')`. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'text') el.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value as EventListener);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === false || child === undefined) continue;
    el.append(typeof child === 'object' ? child : String(child));
  }
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};

let toastTimer = 0;
/** A short message at the bottom of the window. */
export function toast(message: string): void {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600);
}

/** Copy text to clipboard with a plain textarea fallback for restricted WebViews. */
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = h('textarea', { style: 'position:fixed;opacity:0' }) as HTMLTextAreaElement;
    area.value = value;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/** True on a small or slow device, so the app can skip what costs memory and battery. */
export const LITE: boolean = (() => {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.deviceMemory !== undefined && nav.deviceMemory <= 2) || navigator.hardwareConcurrency <= 2;
})();

export const TOUCH: boolean = window.matchMedia('(pointer: coarse)').matches;
