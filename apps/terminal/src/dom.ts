import {
  createElement,
  Braces,
  Clock,
  Download,
  House,
  CornerDownLeft,
  Palette,
  PanelRight,
  Pencil,
  Play,
  Plus,
  Rocket,
  Search,
  Server,
  Trash2,
  Unplug,
  X,
} from 'lucide';

const ICONS = {
  hosts: Rocket,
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

/** True on a small or slow device, so the app can skip what costs memory and battery. */
export const LITE: boolean = (() => {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.deviceMemory !== undefined && nav.deviceMemory <= 2) || navigator.hardwareConcurrency <= 2;
})();

export const TOUCH: boolean = window.matchMedia('(pointer: coarse)').matches;
