import { site } from './site';

/**
 * What can honestly be downloaded, per platform.
 *
 * Nothing here is invented: the desktop installers are produced by the terminal-app workflow when a
 * `terminal-v*` tag is pushed and are attached to a GitHub release, so the button points at the
 * releases page and says what to pick. Android's CI build is a debug APK, and iOS cannot be built in
 * CI without an Apple Developer account, so both say so instead of promising a store listing.
 */
export type PlatformId = 'windows' | 'linux' | 'macos' | 'android' | 'iphone';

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
  steps: string[];
}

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
    steps: [
      'Open the releases page, choose the newest terminal-v* release, and pick the .msi or the -setup.exe asset.',
      'Run it. The installers are not code-signed yet, so SmartScreen asks you to confirm.',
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
    steps: [
      'Open the releases page, choose the newest terminal-v* release, and pick the .AppImage, .deb or .rpm asset.',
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
    steps: [
      'Open the releases page, choose the newest terminal-v* release, and pick the aarch64 .dmg (Apple silicon) or the x64 .dmg (Intel).',
      'The app is not notarized yet, so open it with right-click, then Open, the first time.',
      'Add a host, and the first connection pins its SSH host key.',
    ],
  },
  {
    id: 'android',
    name: 'Android',
    blurb: 'Android 7 and newer',
    asset: 'A debug APK from the CI run',
    status: 'Debug build only. Release signing needs the publisher’s keystore.',
    href: `${site.repo}/actions/workflows/terminal-app.yml`,
    cta: 'Open the CI builds on GitHub',
    steps: [
      'Open the terminal-app run for the latest terminal-v* tag and download the APK artifact (a GitHub sign-in is required). Runs on main and pull requests do not produce one.',
      'Allow installs from your browser or file manager, then open the APK.',
      'Or build it yourself: the commands are in the app’s README.',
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
