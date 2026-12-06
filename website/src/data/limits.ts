/**
 * The constraints, stated plainly. A page that only lists strengths is one an
 * operator stops trusting the moment they hit the first gap after installing,
 * and these are the gaps people actually hit.
 */
export const limits: Array<{ claim: string; detail: string }> = [
  {
    claim: 'It is not a hosted service.',
    detail:
      'There is no VPSGUI cloud and no account. You clone the repository onto your own server and run it, and the only thing that talks to your machine is the agent you installed on it.',
  },
  {
    claim: 'Its permissions are five coarse roles.',
    detail:
      'Sign-in is real (scrypt-hashed passwords, an HttpOnly session, lockout) and the agent enforces roles, but only viewer and developer are limited: devops, admin and owner can write files and install packages, which is enough to take over the host. Put a VPN or authenticating proxy in front as well.',
  },
  {
    claim: 'It is not a monitoring stack.',
    detail:
      'Readings are live. Nothing is retained as a time series, so there are no historical graphs, no alert rules and no paging. Keep Prometheus if you need those.',
  },
  {
    claim: 'The console is not an SSH client.',
    detail:
      'Its terminal runs commands through the agent over HTTP, not over SSH: no interactive programs, no port forwarding, no key-based session. For a real SSH session, use VPSGUI Terminal, the separate desktop and mobile app in apps/terminal.',
  },
  {
    claim: 'It has not been through a third-party audit.',
    detail:
      'The security model is written out in full and the source is short enough to read, which is the honest substitute. Decide accordingly before exposing it.',
  },
];
