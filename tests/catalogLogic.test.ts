import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  HOST_PORT_REMAP,
  downloadLabel,
  hostPortFor,
  isDownloadable,
  isOnServer,
  parseImageRef,
  portRemaps,
  runCommandFor,
} from '../src/features/catalog/catalogLogic';
import type { CatalogItem } from '../src/types/catalog';
import type { DockerImageItem } from '../src/types/docker';

const img = (repository: string, tag: string): DockerImageItem => ({
  id: `${repository}:${tag}`,
  repository,
  tag,
  size: '1MB',
  sizeMb: 1,
  digest: null,
  created: null,
});

const item = (over: Partial<CatalogItem>): CatalogItem => ({
  id: 'x',
  name: 'X',
  category: 'docker_images',
  version: '1',
  description: '',
  iconName: 'Box',
  publisher: 'p',
  official: true,
  downloadsCount: null,
  rating: null,
  tags: [],
  ...over,
});

describe('parseImageRef', () => {
  it('splits repository and tag', () => {
    expect(parseImageRef('nginx:stable-alpine')).toEqual({ repository: 'nginx', tag: 'stable-alpine' });
  });

  it('defaults to latest, as docker does', () => {
    expect(parseImageRef('redis')).toEqual({ repository: 'redis', tag: 'latest' });
  });

  it('does not mistake a registry port for a tag', () => {
    expect(parseImageRef('localhost:5000/app')).toEqual({ repository: 'localhost:5000/app', tag: 'latest' });
    expect(parseImageRef('localhost:5000/app:2')).toEqual({ repository: 'localhost:5000/app', tag: '2' });
  });

  it('drops the Docker Hub prefixes docker itself never prints', () => {
    expect(parseImageRef('docker.io/library/nginx:1')).toEqual({ repository: 'nginx', tag: '1' });
    expect(parseImageRef('library/nginx:1')).toEqual({ repository: 'nginx', tag: '1' });
  });

  it('keeps a third-party registry host, which docker does print', () => {
    expect(parseImageRef('ghcr.io/owner/app:3')).toEqual({ repository: 'ghcr.io/owner/app', tag: '3' });
  });
});

describe('isOnServer', () => {
  const local = [img('nginx', 'stable-alpine'), img('ghcr.io/owner/app', '3')];

  it('is true only for an image the agent actually listed, tag included', () => {
    expect(isOnServer('nginx:stable-alpine', local)).toBe(true);
    expect(isOnServer('ghcr.io/owner/app:3', local)).toBe(true);
    // Same repository, different tag: not the same image.
    expect(isOnServer('nginx:1.27', local)).toBe(false);
    expect(isOnServer('postgres:16-alpine', local)).toBe(false);
  });

  it('matches a bare name against latest', () => {
    expect(isOnServer('nginx', [img('nginx', 'latest')])).toBe(true);
    expect(isOnServer('nginx', [img('nginx', 'stable-alpine')])).toBe(false);
  });

  it('is unknown, not false, when the agent could not list images', () => {
    // "Could not read the image list" must never be shown as "not downloaded yet".
    expect(isOnServer('nginx:stable-alpine', null)).toBeNull();
  });

  it('is false for an entry with no image at all', () => {
    expect(isOnServer(undefined, local)).toBe(false);
    expect(isOnServer(undefined, null)).toBe(false);
  });

  it('treats an empty list as read, so the image is genuinely absent', () => {
    expect(isOnServer('nginx:stable-alpine', [])).toBe(false);
  });
});

describe('isDownloadable', () => {
  it('is true for a container image and false for everything else', () => {
    expect(isDownloadable(item({ image: 'nginx:stable-alpine' }))).toBe(true);
    // OS cloud images, VM appliances and stacks carry an install command, not an image.
    expect(isDownloadable(item({ installCommand: 'curl -fsSLO https://example.com/x.iso' }))).toBe(false);
    expect(isDownloadable(item({ image: '' }))).toBe(false);
  });
});

describe('downloadLabel', () => {
  it('names the state honestly', () => {
    expect(downloadLabel('idle', false)).toBe('Download to server');
    expect(downloadLabel('idle', null)).toBe('Download to server');
    expect(downloadLabel('pulling', false)).toBe('Downloading...');
    expect(downloadLabel('failed', false)).toBe('Retry download');
  });

  it('offers an update, not a first download, once the image is present', () => {
    expect(downloadLabel('idle', true)).toBe('Update on server');
    expect(downloadLabel('done', null)).toBe('Update on server');
  });

  it('shows a failure as a retry even when the image is already there', () => {
    expect(downloadLabel('failed', true)).toBe('Retry download');
  });
});

describe('runCommandFor: host ports VPSGUI already holds', () => {
  it('moves port 80 aside, because the console\x27s own nginx holds it', () => {
    // Regression: the generated "-p 80:80" made docker fail with "address already in use" on every
    // host running VPSGUI, for filebrowser and twelve other entries.
    const cmd = runCommandFor(item({ id: 'filebrowser', image: 'filebrowser/filebrowser:latest', defaultPorts: [80] }));
    expect(cmd).toBe('docker run -d --name filebrowser -p 8080:80 filebrowser/filebrowser:latest');
  });

  it('moves 80 and 443 together, and keeps the container side unchanged', () => {
    const cmd = runCommandFor(item({ id: 'caddy', image: 'caddy:2', defaultPorts: [80, 443] }));
    expect(cmd).toContain('-p 8080:80');
    expect(cmd).toContain('-p 8443:443');
  });

  it('leaves every other port alone', () => {
    const cmd = runCommandFor(item({ id: 'postgres', image: 'postgres:16-alpine', defaultPorts: [5432], defaultEnv: { POSTGRES_PASSWORD: 'change-me' } }));
    expect(cmd).toBe('docker run -d --name postgres -p 5432:5432 -e POSTGRES_PASSWORD=change-me postgres:16-alpine');
  });

  it('never maps onto the agent\x27s own port', () => {
    expect(hostPortFor(46509)).not.toBe(46509);
  });

  it('passes an install command through untouched, and returns null when there is nothing to run', () => {
    expect(runCommandFor(item({ installCommand: 'curl -fsSLO https://example.com/x.iso' }))).toBe('curl -fsSLO https://example.com/x.iso');
    expect(runCommandFor(item({}))).toBeNull();
  });

  it('reports which ports it moved, so the operator is told and not surprised', () => {
    expect(portRemaps(item({ defaultPorts: [80, 5432, 443] }))).toEqual([
      { from: 80, to: 8080 },
      { from: 443, to: 8443 },
    ]);
    expect(portRemaps(item({ defaultPorts: [5432] }))).toEqual([]);
    expect(portRemaps(item({}))).toEqual([]);
  });

  it('never remaps one reserved port onto another', () => {
    const targets = Object.values(HOST_PORT_REMAP);
    for (const reserved of Object.keys(HOST_PORT_REMAP).map(Number)) expect(targets).not.toContain(reserved);
  });
});

describe('catalog page wiring', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8');
  const PAGE = read('src/features/catalog/CatalogPage.tsx');
  const SERVICE = read('src/services/dockerService.ts');

  it('downloads through the docker service, never a direct fetch', () => {
    expect(PAGE).toMatch(/dockerService\.pullImage/);
    expect(PAGE).not.toMatch(/\bfetch\(/);
  });

  it('sends the pull to the image-action endpoint with a timeout the nginx proxy will outlast', () => {
    expect(SERVICE).toMatch(/action: 'pull'/);
    const ms = Number(/action: 'pull' \},\s*(\d+)/.exec(SERVICE)?.[1]);
    // deploy/nginx.conf waits 310s for the agent; the browser must give up first, not after.
    expect(ms).toBeGreaterThan(60000);
    expect(ms).toBeLessThan(310000);
  });

  it('re-reads the image list after a successful download instead of assuming it', () => {
    expect(PAGE).toMatch(/if \(res\.success\) void loadImages\(\)/);
  });

  it('builds its run command through the shared function, not a private copy', () => {
    expect(PAGE).toMatch(/const commandFor = runCommandFor/);
    // A plain substring check: inside a regex literal `${p}` is not interpolation, and `$` is an anchor.
    expect(PAGE.includes('-p ${p}:${p}')).toBe(false);
  });

  it('keeps a way to copy the command, and uses only Lucide icons', () => {
    expect(PAGE).toMatch(/Copy the run command/);
    expect(PAGE).toMatch(/from 'lucide-react'/);
  });
});
