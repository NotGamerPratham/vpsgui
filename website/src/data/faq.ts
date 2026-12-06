import type { FaqItem } from '@/types';

/**
 * The awkward questions belong here, answered straight. A FAQ that only asks
 * flattering questions is marketing; this one has to survive someone reading it
 * after they have already installed the thing.
 */
export const faqs: FaqItem[] = [
  {
    id: 'terminal-app',
    question: 'Is there an app for SSH from my phone or laptop?',
    answer:
      'Yes, VPSGUI Terminal, in apps/terminal: one app for Windows, macOS, Linux, Android and iOS. It is a real SSH client with a Rust core. It asks you to trust a new server\'s fingerprint, refuses a server whose key has changed, and stores no passwords. It is separate from the console: you do not need VPSGUI installed on a server to SSH into it. It has been run on Windows against OpenSSH, and not yet on a phone.',
  },
  {
    id: 'installer',
    question: 'Is it safe to pipe the installer into sudo?',
    answer:
      'The documented command saves the installer to a file first (curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh), so you can read it before or after it runs. Piping it straight into sudo would run whatever the URL returns at that moment, unread, as root. The script is written so that a download that drops halfway runs nothing, and it verifies the release tarball against SHA256SUMS. That proves the download is intact, not that the release is authentic; for that use the signed apt or dnf repository.',
  },
  {
    id: 'create-user',
    question: 'How do I add another dashboard user?',
    answer:
      'Run vpsgui create <username> from a machine where you have run vpsgui login. It asks for the password twice with echo off. A password given on the command line works but stays in your shell history. Pick the least role that does the job with --role: the agent enforces it, but devops, admin and owner can take over the host.',
  },
  {
    id: 'hosted',
    question: 'Is VPSGUI a hosted service?',
    answer:
      'No. There is no VPSGUI cloud, no account to create and no telemetry sent anywhere. You clone the repository onto your own server and run it. The only thing that ever talks to your machine is the agent daemon you installed on it.',
  },
  {
    id: 'token',
    question: 'What exactly does the agent token grant?',
    answer:
      'Root-equivalent control of the host. The agent executes shell commands, installs packages, drives systemd and Docker, and reads and writes files. Anyone holding that token owns the machine, so treat it like a root password: keep it out of version control, serve the UI over HTTPS so it is not sent in the clear, and keep the agent bound to loopback behind the bundled nginx proxy.',
  },
  {
    id: 'auth',
    question: 'Does it have user accounts, roles or permissions?',
    answer:
      'Accounts and roles, yes; fine-grained permissions, no. Sign-in is real: passwords are scrypt-hashed, the session is an HttpOnly cookie, and repeated failures lock the client out. Create more accounts with `vpsgui create <username>`. The agent enforces five roles on every request: `viewer` reads monitoring data, `developer` adds file reads and container control, and `devops`, `admin` and `owner` can write files and install packages, so those three are root-equivalent. Only `admin` and `owner` get the shell and the secret store. Keep a VPN, firewall rule or authenticating reverse proxy in front of the console as well.',
  },
  {
    id: 'distros',
    question: 'Which distributions are supported?',
    answer:
      'Anything with Node.js 18 or newer and a package manager the agent recognises: apt, dnf, apk or pacman. That covers Ubuntu, Debian, CentOS and RHEL derivatives, Alpine and Arch. systemd is used for service control when present; pm2 supervises the agent itself by default.',
  },
  {
    id: 'mock',
    question: 'What does "zero mock data" actually mean?',
    answer:
      'That a reading you see on screen came from your host or is not shown at all. When the agent cannot determine something - SMART health without smartctl, per-process CPU on Windows, a database size it has no credentials for - it returns null and the UI renders an empty state. It never substitutes a placeholder. A fabricated "healthy" about a real disk is worse than a blank.',
  },
  {
    id: 'multi-host',
    question: 'Can one console manage several servers?',
    answer:
      'Yes. Install the agent on each additional host and add it from the console. Every host runs its own agent with its own token, so revoking one machine never touches the others.',
  },
  {
    id: 'docker',
    question: 'Do I need Docker installed?',
    answer:
      'No. Docker features light up when the daemon is present and the agent can reach its socket; without it those views report that Docker is unavailable and the rest of the workspace works normally.',
  },
  {
    id: 'updates',
    question: 'How do I update an existing install?',
    answer:
      'Pull the repository and run the deploy script again. It rebuilds the frontend, republishes it, reinstalls the agent and reloads nginx, preserving your existing agent token and configured file roots rather than regenerating them.',
  },
  {
    id: 'license',
    question: 'Is it really free, and can I fork it?',
    answer:
      'Yes to both. VPSGUI is MIT licensed with no paid tier, no feature gating and no contributor licence agreement. Fork it, ship it inside your product, or rip out the parts you want.',
  },
];
