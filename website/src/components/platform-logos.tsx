import type { SVGProps } from 'react';

import type { PlatformId } from '@/data/downloads';

type P = SVGProps<SVGSVGElement>;

/**
 * Brand-coloured platform marks. These are the one place the otherwise monochrome site uses colour
 * on purpose: a platform picker is recognised by its logo, and grey logos read as disabled.
 * Simplified shapes drawn for this site, not the vendors' trademarked artwork files.
 */
function Windows(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path fill="#00A4EF" d="M2 4.6 10.5 3.4v7.6H2zM2 12.6h8.5v7.6L2 19z" />
      <path fill="#7FBA00" d="M12 3.2 22 1.8v9.2H12z" />
      <path fill="#FFB900" d="M12 12.6h10v9.6L12 20.8z" />
      <path fill="#F25022" d="M2 4.6 10.5 3.4v7.6H2z" />
    </svg>
  );
}

function Linux(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path fill="#1c1c1c" d="M12 2c-2.4 0-3.6 2-3.6 4.6 0 1.6-.4 2.6-1.4 4C5.6 12.4 4.5 14.6 5 17c.3 1.4 1.3 2.4 2.6 2.8l.2-1.4c-.7-.4-1.1-1-1.2-1.8-.3-1.7.6-3.4 1.7-4.8C9.4 10.3 10 9.3 10 7.8h4c0 1.5.6 2.5 1.7 3.9 1.1 1.4 2 3.100 1.7 4.800-.1.8-.5 1.400-1.200 1.800l.2 1.400c1.300-.4 2.300-1.400 2.600-2.800.5-2.400-.6-4.600-2-6.400-1-1.400-1.400-2.400-1.400-4C15.600 4 14.400 2 12 2z" />
      <ellipse cx="12" cy="16.5" rx="4.800" ry="5" fill="#1c1c1c" />
      <ellipse cx="12" cy="17.300" rx="3.300" ry="3.800" fill="#F5F0DC" />
      <path fill="#FCC624" d="M9.600 6.400 12 7.900l2.400-1.500c-.4-1-1.200-1.400-2.400-1.400s-2 .4-2.400 1.400z" />
      <path fill="#FCC624" d="M5.500 20.800c-.4 1 .6 1.600 2 1.200l2.600-.9c.1-.9-.6-1.600-1.600-1.600-1.200.1-2.600.5-3 1.300zM18.500 20.800c.4 1-.6 1.600-2 1.200l-2.600-.9c-.1-.9.6-1.600 1.600-1.600 1.200.1 2.600.5 3 1.300z" />
      <circle cx="10.600" cy="5.100" r=".6" fill="#fff" />
      <circle cx="13.400" cy="5.100" r=".6" fill="#fff" />
    </svg>
  );
}

function Apple(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path
        fill="#8E8E93"
        d="M12.152 6.896c-.948 0-2.415-1.078-3.960-1.040-2.040.027-3.910 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.090 1.013 1.454 2.208 3.090 3.792 3.039 1.520-.065 2.090-.987 3.935-.987 1.831 0 2.350.987 3.960.948 1.637-.026 2.676-1.480 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.220-4.857-.026-3.040 2.480-4.494 2.597-4.559-1.429-2.090-3.623-2.324-4.390-2.376-2-.156-3.675 1.090-4.610 1.090zM15.530 3.830c.843-1.012 1.400-2.427 1.245-3.830-1.207.052-2.662.805-3.532 1.818-.780.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </svg>
  );
}

function Android(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path fill="#3DDC84" d="M6 9.500h12v8.200a1.300 1.300 0 0 1-1.300 1.300H16v2.500a1.250 1.250 0 0 1-2.500 0V19h-3v2.500a1.250 1.250 0 0 1-2.500 0V19h-.700A1.300 1.300 0 0 1 6 17.700z" />
      <path fill="#3DDC84" d="M2.250 9.500a1.250 1.250 0 0 1 2.500 0v5.500a1.250 1.250 0 0 1-2.500 0zM19.250 9.500a1.250 1.250 0 0 1 2.500 0v5.500a1.250 1.250 0 0 1-2.500 0z" />
      <path fill="#3DDC84" d="M6.200 8.500a5.800 5.800 0 0 1 11.600 0zM7.600 3.300l1.100 1.600M16.400 3.300l-1.100 1.600" stroke="#3DDC84" strokeWidth=".9" strokeLinecap="round" />
      <circle cx="9.400" cy="6.200" r=".7" fill="#fff" />
      <circle cx="14.600" cy="6.200" r=".7" fill="#fff" />
    </svg>
  );
}

function Iphone(props: P) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <rect x="6" y="1.500" width="12" height="21" rx="3" fill="#0A84FF" />
      <rect x="7.200" y="3.200" width="9.600" height="17.600" rx="1.800" fill="#BFE0FF" />
      <rect x="9.800" y="3.800" width="4.400" height="1.300" rx=".65" fill="#0A84FF" />
      <rect x="10" y="19.200" width="4" height=".9" rx=".45" fill="#0A84FF" />
    </svg>
  );
}

const LOGOS: Record<PlatformId, (p: P) => JSX.Element> = {
  windows: Windows,
  linux: Linux,
  macos: Apple,
  android: Android,
  iphone: Iphone,
};

export function PlatformLogo({ id, ...props }: { id: PlatformId } & P) {
  const Logo = LOGOS[id];
  return <Logo {...props} />;
}
