import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Drift guards for publishing the console image to ghcr.io. A container image cannot be unpublished
 * cleanly once people pull it, and a workflow that can push from a pull request or with a personal
 * token is a supply-chain hole, so these assert the safety properties, not just that the file exists.
 */

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8');
const WF = read('.github/workflows/container.yml');
const DOCKERFILE = read('Dockerfile');
const PUBLISH = read('.github/workflows/publish.yml');

describe('container workflow', () => {
  it('never pushes from a pull request', () => {
    expect(WF).toMatch(/push: \$\{\{ github\.event_name != 'pull_request' \}\}/);
    // The login step is also skipped for pull requests, so a fork's PR never sees a registry token.
    expect(WF).toMatch(/name: Log in to ghcr\.io\s+if: github\.event_name != 'pull_request'/);
  });

  it('authenticates with the job token, not a stored personal access token', () => {
    expect(WF).toMatch(/password: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
    expect(WF).not.toMatch(/secrets\.(?!GITHUB_TOKEN)[A-Z_]*(TOKEN|PAT|PASSWORD)/);
  });

  it('grants packages: write to the job only, with read-only contents at the top level', () => {
    const top = WF.slice(0, WF.indexOf('jobs:'));
    expect(top).toMatch(/permissions:\s+contents: read/);
    expect(top).not.toMatch(/packages: write/);
    expect(WF.slice(WF.indexOf('jobs:'))).toMatch(/packages: write/);
  });

  it('publishes under the repository name, lowercased by the metadata action', () => {
    // ghcr.io rejects uppercase, and this repository's owner has some.
    expect(WF).toMatch(/images: ghcr\.io\/\$\{\{ github\.repository \}\}/);
    expect(WF).toContain('docker/metadata-action@');
  });

  it('tags releases with the version and latest, and builds both architectures', () => {
    expect(WF).toMatch(/type=semver,pattern=\{\{version\}\}/);
    expect(WF).toMatch(/value=latest,enable=\$\{\{ github\.event_name == 'release' \}\}/);
    expect(WF).toMatch(/linux\/amd64,linux\/arm64/);
  });

  it('gives a manual run a pullable tag, not only a commit hash', () => {
    expect(WF).toMatch(/type=ref,event=branch,enable=\$\{\{ github\.event_name == 'workflow_dispatch' \}\}/);
  });

  it('rebuilds when anything baked into the image changes', () => {
    for (const p of ['Dockerfile', 'deploy/nginx.conf', 'src/**', 'package-lock.json']) {
      expect(WF, `${p} must trigger a pull-request build`).toContain(`'${p}'`);
    }
  });
});

describe('image contents', () => {
  it('copies the same nginx template the packages ship', () => {
    expect(DOCKERFILE).toMatch(/COPY deploy\/nginx\.conf \/etc\/nginx\/conf\.d\/vpsgui\.conf/);
    expect(existsSync(resolve(__dirname, '..', 'deploy/nginx.conf'))).toBe(true);
  });

  it('serves the console on 80 and reports health', () => {
    expect(DOCKERFILE).toMatch(/EXPOSE 80/);
    expect(DOCKERFILE).toMatch(/HEALTHCHECK/);
  });
});

describe('github packages (npm) stays scoped to the owner', () => {
  it('still publishes the SDK as @<owner>/vpsgui, the only name GitHub Packages accepts', () => {
    expect(PUBLISH).toMatch(/npm pkg set name="@\$owner\/vpsgui"/);
    expect(PUBLISH).toMatch(/registry-url: https:\/\/npm\.pkg\.github\.com/);
  });
});
