import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Resolve the stylesheet and fonts from the KaTeX instance that emits the
// Markdown math markup, even when npm installs a different version at the root.
const requireFromRenderer = createRequire(import.meta.url);
const requireFromRehypeKatex = createRequire(requireFromRenderer.resolve('rehype-katex'));

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/main',
      lib: { entry: 'src/desktop/main.ts', formats: ['cjs'] },
      rollupOptions: { output: { entryFileNames: 'index.cjs' } },
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      lib: { entry: 'src/desktop/ask-dot-preload.ts', formats: ['cjs'] },
      rollupOptions: { output: { entryFileNames: 'index.cjs' } },
    },
  },
  renderer: {
    root: 'src/renderer',
    resolve: {
      alias: {
        'katex/dist/katex.min.css': requireFromRehypeKatex.resolve('katex/dist/katex.min.css'),
      },
    },
    plugins: [
      react(),
      {
        name: 'minima-board-dev-csp',
        apply: 'serve',
        transformIndexHtml(html) {
          return html.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';")
            .replace("connect-src 'self';", "connect-src 'self' ws://127.0.0.1:5190;");
        },
      },
    ],
    build: { outDir: resolve('dist/renderer'), minify: 'esbuild', rollupOptions: { input: resolve('src/renderer/index.html') } },
    server: { host: '127.0.0.1', port: 5190, strictPort: true },
  },
});
