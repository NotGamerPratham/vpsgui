import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { downloadLabel, isDownloadable, isOnServer, parseImageRef } from '../src/features/catalog/catalogLogic';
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

  it('keeps a way to copy the command, and uses only Lucide icons', () => {
    expect(PAGE).toMatch(/Copy the run command/);
    expect(PAGE).toMatch(/from 'lucide-react'/);
  });
});
