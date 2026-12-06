/**
 * Is this page being served in a way that exposes what is typed into it?
 *
 * The bundled nginx listens on plain HTTP until the operator adds a certificate, so a first sign-in
 * from another machine sends the password, and then the session cookie, readable to anyone on the
 * network path. Loopback is exempt: nothing leaves the machine.
 */

export interface LocationLike {
  protocol: string;
  hostname: string;
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

/** True for plain HTTP to anything but this machine. */
export function isInsecureConnection(location: LocationLike): boolean {
  return location.protocol === 'http:' && !isLoopbackHost(location.hostname);
}
