import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const isDemo = mode === 'demo';
  const base = process.env.VITE_BASE_PATH || '/';

  return {
    base,
    plugins: [
      react(),
      {
        name: 'gcc-demo-html-title',
        transformIndexHtml(html) {
          if (!isDemo) return html;
          return html
            .replace(
              '<title>GATE Command Center</title>',
              '<title>GATE Command Center — Interactive Demo</title>',
            )
            .replaceAll(
              'content="Local-first GATE preparation hub with adaptive timetable, FSRS-6 spaced repetition, Study Clock, 52-week ridgeline, GATE Wrapped, and PYQ Grind tracking."',
              'content="Try the interactive GateTrack demo with full-year fake study data — adaptive timetable, FSRS-6 revision queue, Study Reports, and Highlights."',
            );
        },
      },
    ],
    define: {
      __GCC_DEMO_MODE__: JSON.stringify(isDemo),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@shared': path.resolve(__dirname, 'server'),
        '@demo-api': path.resolve(
          __dirname,
          isDemo ? 'src/demo/demoApi.ts' : 'src/demo/demoApiStub.ts',
        ),
        'node:crypto': path.resolve(__dirname, 'src/demo/cryptoShim.ts'),
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:3001',
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: isDemo ? 'dist-demo' : 'dist',
      emptyOutDir: true,
      sourcemap: false,
    },
  };
});
