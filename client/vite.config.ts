import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function demoHtmlPlugin(): Plugin {
  return {
    name: 'budgetapp-demo-html',
    transformIndexHtml(html) {
      return html
        .replace(/^\s*<link\s+rel="manifest"[^>]*>\s*\r?\n?/gm, '')
        .replace(/href="\/icons\//g, 'href="./icons/')
        .replace(
          /\s*<script>\s*\(function\s*\(\)\s*\{[\s\S]*?budgetapp-theme[\s\S]*?\}\)\(\);\s*<\/script>/,
          '',
        )
        .replace(
          /<\/head>/i,
          '    <meta name="budgetapp-build" content="demo" />\n  </head>',
        );
    },
  };
}

export default defineConfig(({ mode }) => {
  const isDemo = process.env.VITE_DEMO_MODE === 'true' || mode === 'demo';

  return {
    base: isDemo ? './' : '/',
    plugins: [react(), tailwindcss(), ...(isDemo ? [demoHtmlPlugin()] : [])],
    build: {
      outDir: isDemo ? 'dist-demo' : 'dist',
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'],
            recharts: ['recharts'],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
  };
});
