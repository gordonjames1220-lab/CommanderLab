import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function readDesktopVersion(): string {
  try {
    const confPath = resolve(__dirname, '../launcher/src-tauri/tauri.conf.json')
    const parsed = JSON.parse(readFileSync(confPath, 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version.trim() : ''
  } catch {
    return ''
  }
}

export default defineConfig(() => {
  const desktopVersion = readDesktopVersion()
  return {
    plugins: [react()],
    base: process.env.TAURI_BUILD ? './' : '/',
    define: {
      'import.meta.env.VITE_TAURI_BUILD': JSON.stringify(process.env.TAURI_BUILD ? '1' : ''),
      'import.meta.env.VITE_DESKTOP_VERSION': JSON.stringify(desktopVersion),
    },
    build: {
      // A font small enough to inline would become a data: URL, which the proxy's CSP blocks
      // (APR-5); fonts always stay files.
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
    },
    server: {
      port: 5173,
      watch: {
        ignored: ['**/test-results*/**', '**/playwright-report/**', '**/e2e/shots/**', '**/dist/**'],
      },
      proxy: {
        '/ranking.json': {
          target: 'https://web.xmage-nexus.com',
          changeOrigin: true,
        },
        '/api': {
          target: 'http://127.0.0.1:8788',
          changeOrigin: true,
        },
      },
    },
  }
})
