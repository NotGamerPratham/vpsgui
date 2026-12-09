import { site } from './site';

/**
 * What can honestly be downloaded, per platform.
 *
 * Nothing here is invented: the desktop installers are produced by the terminal-app workflow when a
 * `terminal-v*` tag is pushed and are attached to a GitHub release, so the button points at the
 * releases page and says what to pick. The Android APK is signed with the project's key but is on no
 * store, and iOS cannot be built in CI without an Apple Developer account, so both say so.
 */
export type PlatformId = 'windows' | 'linux' | 'macos' | 'android' | 'iphone';

/** A file a visitor can download straight away. */
export interface DirectDownload {
  label: string;
  href: string;
}

export interface PlatformInfo {
  id: PlatformId;
  name: string;
  /** One line under the name in the picker. */
  blurb: string;
  /** What the visitor should pick from the release assets, or do instead. */
  asset: string;
  /** Short, factual status line. */
  status: string;
  /** Primary button. */
  href: string;
  cta: string;
  /** Direct links to the release files, when the platform has them. */
  direct?: DirectDownload[];
  steps: string[];
}

/** The terminal release the direct links point at. Bump it, and the tag, together. */
export const TERMINAL_VERSION = '0.6.0';
const file = (name: string) => `${site.repo}/releases/download/terminal-v${TERMINAL_VERSION}/${name}`;

export const releasesUrl = `${site.repo}/releases`;
// The releases page, not /releases/latest: until a release is published, /latest is a 404, and the
// terminal-app workflow attaches installers to a DRAFT release that the maintainer publishes by hand.
// The newest release may also be a console release with no installers, so the steps say to pick the
// latest terminal-v* one.
export const latestReleaseUrl = `${site.repo}/releases`;
export const terminalAppDocs = `${site.repo}/tree/main/apps/terminal`;

export const platforms: PlatformInfo[] = [
  {
    id: 'windows',
    name: 'Windows',
    blurb: 'Windows 10 and 11, 64-bit',
    asset: 'The .msi or -setup.exe installer',
    status: 'Built by CI on every terminal-v* tag, attached to a release once it is published.',
    href: latestReleaseUrl,
    cta: 'Download from GitHub',
    direct: [
      { label: 'Installer (.exe)', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_x64-setup.exe`) },
      { label: 'MSI', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_x64_en-US.msi`) },
    ],
    steps: [
      'Download the installer above (or pick a file from the releases page).',
      'Run it. The installer has no Microsoft developer certificate yet, so SmartScreen asks you to confirm. From then on, updates install from inside the app.',
      'Add a host, and the first connection pins its SSH host key.',
    ],
  },
  {
    id: 'linux',
    name: 'Linux',
    blurb: 'x86-64, glibc 2.34 or newer (Ubuntu 22.04, Debian 12)',
    asset: 'The .AppImage, .deb or .rpm',
    status: 'Built by CI on every terminal-v* tag, attached to a release once it is published.',
    href: latestReleaseUrl,
    cta: 'Download from GitHub',
    direct: [
      { label: 'AppImage', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_amd64.AppImage`) },
      { label: '.deb', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_amd64.deb`) },
      { label: '.rpm', href: file(`VPSGUI.Terminal-${TERMINAL_VERSION}-1.x86_64.rpm`) },
    ],
    steps: [
      'Download the AppImage, .deb or .rpm above.',
      'AppImage: chmod +x it and run it. deb and rpm install with your package manager.',
      'The app needs WebKitGTK 4.1, which most current distributions ship.',
    ],
  },
  {
    id: 'macos',
    name: 'macOS',
    blurb: 'Apple silicon and Intel',
    asset: 'The .dmg for your chip',
    status: 'Built by CI on every terminal-v* tag, attached to a release once it is published.',
    href: latestReleaseUrl,
    cta: 'Download from GitHub',
    direct: [
      { label: 'Apple silicon (.dmg)', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_aarch64.dmg`) },
      { label: 'Intel (.dmg)', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_x64.dmg`) },
    ],
    steps: [
      'Download the .dmg for your chip: Apple silicon for an M-series Mac, Intel for an older one.',
      'The app is not notarized yet, so open it with right-click, then Open, the first time.',
      'Add a host, and the first connection pins its SSH host key.',
    ],
  },
  {
    id: 'android',
    name: 'Android',
    blurb: 'Android 7 and newer',
    asset: 'The universal .apk (every phone and tablet: arm64, armv7, x86, x86_64)',
    status: 'Attached to every release and signed with the project’s key, so later versions install over it. Not on Google Play.',
    href: latestReleaseUrl,
    cta: 'All files on GitHub',
    direct: [{ label: 'Download the APK', href: file(`VPSGUI.Terminal_${TERMINAL_VERSION}_android-universal.apk`) }],
    steps: [
      'Download the APK on the phone (or copy it over).',
      'Open it. Android asks you to allow installs from your browser or file manager once; allow it, then install.',
      'Play Protect may warn about an app from outside the store. The APK is built by this project’s public CI from the tagged source.',
    ],
  },
  {
    id: 'iphone',
    name: 'iPhone',
    blurb: 'iOS 15 and newer',
    asset: 'Build it from source',
    status: 'Not published. An iOS build needs a Mac and an Apple Developer account.',
    href: terminalAppDocs,
    cta: 'Read the build steps on GitHub',
    steps: [
      'There is no App Store or TestFlight build, and none is promised here.',
      'On a Mac with Xcode, follow the iOS steps in the app’s README to build to your own device.',
      'Until then, the VPSGUI console works in Safari on iPhone.',
    ],
  },
];
