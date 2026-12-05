/**
 * Publishes the installer at https://vpsgui.dev/install.sh.
 *
 *   node scripts/sync-installer.mjs
 *
 * scripts/install.sh at the repository root is the only copy anyone edits. This copies it into
 * public/, which Vite ships untouched, so the site can serve it. It runs before every build (the
 * `prebuild` script), so a deploy can never serve a stale installer, and the copy is committed too,
 * so a reviewer sees exactly what the site will serve. tests/installerSite.test.ts fails if the two
 * ever differ.
 */

import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../../scripts/install.sh');
const target = resolve(here, '../public/install.sh');

const text = readFileSync(source, 'utf8');
if (!text.startsWith('#!/bin/sh\n')) {
  throw new Error('scripts/install.sh must start with "#!/bin/sh" and use LF line endings.');
}
copyFileSync(source, target);
console.log('installer synced: website/public/install.sh');
