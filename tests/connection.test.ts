import { describe, expect, it } from 'vitest';

import { isInsecureConnection, isLoopbackHost } from '../src/lib/connection';

describe('isInsecureConnection', () => {
  it('flags plain HTTP to another machine, by name or address', () => {
    expect(isInsecureConnection({ protocol: 'http:', hostname: 'vps.example.com' })).toBe(true);
    expect(isInsecureConnection({ protocol: 'http:', hostname: '203.0.113.7' })).toBe(true);
    expect(isInsecureConnection({ protocol: 'http:', hostname: '192.168.1.10' })).toBe(true);
  });

  it('does not flag HTTPS', () => {
    expect(isInsecureConnection({ protocol: 'https:', hostname: 'vps.example.com' })).toBe(false);
  });

  it('does not flag this machine: nothing leaves it', () => {
    for (const hostname of ['localhost', 'app.localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
      expect(isInsecureConnection({ protocol: 'http:', hostname }), hostname).toBe(false);
    }
  });

  it('is not fooled by a hostname that merely contains localhost or 127', () => {
    expect(isLoopbackHost('localhost.evil.example')).toBe(false);
    expect(isLoopbackHost('127.0.0.1.evil.example')).toBe(false);
    expect(isLoopbackHost('notlocalhost')).toBe(false);
  });
});
