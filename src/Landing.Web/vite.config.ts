import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The version and the changelog live at the repo root and are built into the page, so both show even
// when the board can't load. A missing file or version fails the build.
const read = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8')

function appVersion(): string {
  const version = /<Version>([^<]+)<\/Version>/.exec(read('Directory.Build.props'))?.[1]
  if (!version) throw new Error('No <Version> in Directory.Build.props')
  return version
}

function changelog(): string {
  const text = read('CHANGELOG.md')
  if (!/^## /m.test(text)) throw new Error('No "## <version> - <date>" entry in CHANGELOG.md')
  return text
}

// Built into the API's wwwroot, so one container serves page and API from the same origin.
// In dev, Vite serves the page and proxies /api and /health to the API on :8080 (ASP.NET's default).
export default defineConfig({
  plugins: [react()],
  // Declared for TypeScript in src/build-info.d.ts.
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
    __CHANGELOG__: JSON.stringify(changelog()),
  },
  build: {
    outDir: '../Landing.Api/wwwroot',
    emptyOutDir: true,
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/health': 'http://127.0.0.1:8080',
    },
  },
})
