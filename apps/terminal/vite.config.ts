import { readFileSync } from 'node:fs';

import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string };

// Tauri serves the built files itself; in development it loads this dev server. 5173 is what
// tauri.conf.json's devUrl expects. `host: true` lets a phone on the same network reach it when
// running `tauri android dev` / `tauri ios dev`.
export default defineConfig({
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(version) },
  // This app is plain CSS. An empty inline PostCSS config stops Vite walking up to the repository
  // root and running this app's styles through the console's Tailwind setup.
  css: { postcss: { plugins: [] } },
  // Cargo writes and locks files under src-tauri/target while it builds; watching them crashes the
  // dev server on Windows (EBUSY).
  server: { port: 5173, strictPort: true, host: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
