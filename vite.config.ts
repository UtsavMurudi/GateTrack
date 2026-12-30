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
              '<title>GateTrack — GATE Command Center | Free Study Planner &amp; PYQ Tracker</title>',
              '<title>GateTrack — GATE Command Center (Web App &amp; Demo)</title>',
            )
            .replaceAll(
              'content="Free, open-source GATE study planner with adaptive timetable, FSRS-6 spaced repetition, Study Clock, 52-week ridgeline, GATE Wrapped, PYQ tracker, and a pre-loaded CS/IT syllabus. No login or cloud account."',
              'content="Try GateTrack free in your browser — explore the lived-in GATE demo or start your own private study workspace with adaptive timetable, FSRS-6 revision, Study Reports, and GATE Wrapped. Zero login required."',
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
