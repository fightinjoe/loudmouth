import { execFileSync } from 'node:child_process'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { getApiConfiguration } from './src/js/api-config'

// Emits dist/release.json with the built commit, so api/scripts/release.js can tell when a
// deployment of that commit is live. The release script passes RELEASE_COMMIT; other builds ask git.
function releaseMarker() {
  return {
    name: 'release-marker',
    apply: 'build',
    generateBundle() {
      let commit = process.env.RELEASE_COMMIT || null
      if (!commit) {
        try {
          commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
        } catch {
          commit = null
        }
      }
      this.emitFile({ type: 'asset', fileName: 'release.json', source: `${JSON.stringify({ commit })}\n` })
    },
  }
}

function parsePort(value, name, fallback) {
  const candidate = value ?? String(fallback)
  if (!/^[1-9]\d*$/.test(candidate)) {
    throw new Error(`${name} must be an integer from 1 to 65535`)
  }

  const port = Number(candidate)
  if (port > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535`)
  }
  return port
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Every deployable build, including staging mode, must use safe explicit inputs.
  if (command === 'build') getApiConfiguration(env, true)

  return {
    optimizeDeps: {
      include: ['@catchphrase/card-schema'],
      // predev rebuilds this local CommonJS package without changing the lockfile.
      // Rebundle on startup so an old validator cannot reject current API responses.
      force: true,
    },
    build: {
      commonjsOptions: {
        include: [/node_modules/, /api\/src\/schema\//],
      },
    },
    server: {
      host: true,
      allowedHosts: ['tiny'],
      port: parsePort(env.VITE_DEV_PORT, 'VITE_DEV_PORT', 8000),
      strictPort: true,
    },
    plugins: [
      releaseMarker(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: null,
        manifest: {
          id: '/',
          name: 'HatchPhrase',
          short_name: 'HatchPhrase',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#f5f1e6',
          start_url: '/',
          scope: '/',
          handle_links: 'preferred',
          icons: [
            {
              src: '/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any maskable',
            },
            // TODO: add actual PNG icons
            // { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            // { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          ],
        },
        workbox: {
          globPatterns: [
            '**/*.{js,css,html,ico,png,svg}',
            'assets/*-latin-*-normal*.woff2',
          ],
          globIgnores: ['**/release.json'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/privacy\.html$/, /^\/release\.json$/],
          ignoreURLParametersMatching: [/.*/],
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.woff2?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'bundled-fonts',
                expiration: {
                  maxEntries: 250,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
          ],
        },
      }),
    ],
  }
})
