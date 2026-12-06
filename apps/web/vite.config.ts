import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Ports live in the repo-root `.env` (see `.env.example`), shared with apps/server/src/http/ports.ts.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
// react, react-dom and scheduler, also under Bun's `node_modules/.bun/<pkg>/node_modules/` layout.
const REACT_MODULE =
  /[\\/]node_modules[\\/](?:\.bun[\\/][^\\/]+[\\/]node_modules[\\/])?(react|react-dom|scheduler)[\\/]/

export default defineConfig(({ mode }) => {
  // loadEnv lets shell variables override the file.
  const env = loadEnv(mode, repoRoot, 'AGENT_DESK_')
  const webPort = Number(env.AGENT_DESK_WEB_PORT || 3100)
  const serverPort = Number(env.AGENT_DESK_SERVER_PORT || process.env.PORT || 3110)

  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          // React rarely changes between deploys; its own chunk stays cached when only app code does.
          manualChunks: (id) => (REACT_MODULE.test(id) ? 'react' : undefined),
        },
      },
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      host: '0.0.0.0',
      port: webPort,
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${serverPort}`,
          changeOrigin: true,
          ws: true,
          // The server tells this machine's browser from other devices by the forwarded client address.
          xfwd: true,
          timeout: 0,
          proxyTimeout: 0,
        },
        '/auth': {
          target: `http://127.0.0.1:${serverPort}`,
          changeOrigin: true,
          xfwd: true,
          timeout: 0,
          proxyTimeout: 0,
        },
      },
    },
  }
})
