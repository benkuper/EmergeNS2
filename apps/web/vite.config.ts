import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig, normalizePath, type Plugin } from 'vite'

const repo = new URL('../../', import.meta.url)
const rootPath = (path: string) => normalizePath(fileURLToPath(new URL(path, repo)))
const wasmAssets = ['mean.wasm', 'web_bindings.js', 'web_bindings_bg.wasm'].map((name) =>
  rootPath(`apps/web/src/lib/wasm/${name}`),
)
const crates = ['analysis', 'engine', 'model', 'web-bindings'].map((name) => `crates/${name}`)
const sourceDirs = crates.map((path) => rootPath(`${path}/src`))
const buildInputs = new Set(
  [
    'Cargo.toml',
    'Cargo.lock',
    'scripts/wasm.mjs',
    'extensions/mean/lib.rs',
    ...crates.map((path) => `${path}/Cargo.toml`),
  ].map(rootPath),
)

function devWasm(): Plugin {
  const watch = process.env.EMERGENS_WATCH_WASM === '1'
  return {
    name: 'emergens-dev-wasm',
    apply: 'serve',
    // Reload once after the build has written all generated assets.
    config: () => (watch ? { server: { watch: { ignored: ['**/src/lib/wasm/**'] } } } : undefined),
    async configureServer(server) {
      const { logger } = server.config
      const controller = new AbortController()
      let building = false
      let pending = false
      let timer: ReturnType<typeof setTimeout> | undefined

      function queueBuild() {
        pending = true
        if (building) return
        clearTimeout(timer)
        timer = setTimeout(() => void build(), 150)
      }

      async function build(initial = false) {
        pending = false
        building = true
        try {
          if (!initial) logger.info('[wasm] Rebuilding after source changes')
          const child = spawn(process.execPath, ['scripts/wasm.mjs', '--setup'], {
            cwd: repo,
            signal: controller.signal,
            stdio: 'inherit',
          })
          const [code] = await once(child, 'close')
          if (code !== 0) throw new Error('Wasm build failed')
          if (!initial) {
            const client = server.environments.client
            for (const file of wasmAssets) client.moduleGraph.onFileChange(file)
            client.hot.send({ type: 'full-reload', path: '*' })
            logger.info('[wasm] Rebuilt and reloaded')
          }
        } catch (error) {
          if (!watch) throw error
          if (!controller.signal.aborted) logger.error(`[wasm] ${error}. Waiting for source changes.`)
        } finally {
          building = false
          if (pending && !controller.signal.aborted) queueBuild()
        }
      }

      if (watch) {
        server.watcher.add([...buildInputs, ...sourceDirs])
        server.watcher.on('all', (event, file) => {
          if (event !== 'add' && event !== 'change' && event !== 'unlink') return
          const path = normalizePath(file)
          if (
            buildInputs.has(path) ||
            (path.endsWith('.rs') && sourceDirs.some((dir) => path.startsWith(`${dir}/`)))
          ) {
            queueBuild()
          }
        })
      }
      server.httpServer?.once('close', () => {
        clearTimeout(timer)
        controller.abort()
      })
      await build(true)
    },
  }
}

function devLab(): Plugin {
  const origin = process.env.EMERGENS_DEV_LAB_ORIGIN
  const token = process.env.EMERGENS_DEV_LAB_TOKEN
  return {
    name: 'emergens-dev-lab',
    apply: 'serve',
    config() {
      if (origin) return { server: { proxy: { '/api/': origin } } }
    },
    configureServer: {
      order: 'pre',
      handler(server) {
        if (!origin) return
        const deployment = `${server.config.base}deployment.json`
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split('?')[0]
          const host = req.headers.host ?? ''
          const loopback =
            /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i.test(host) &&
            ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
          const automatic = Boolean(token && loopback)
          if (path?.startsWith('/api/v1/') && automatic) {
            // Only the local workbench can use the credential added by this proxy.
            const originHeader = req.headers.origin
            const fetchSite = req.headers['sec-fetch-site']
            if (
              (originHeader && originHeader !== `http://${host}`) ||
              (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
            ) {
              res.statusCode = 403
              return res.end()
            }
            req.headers.authorization ??= `Bearer ${token}`
          }
          if (path !== deployment) return next()
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ apiBase: '/api/v1', automatic }))
        })
      },
    },
  }
}

export default defineConfig({
  plugins: [sveltekit(), devWasm(), devLab()],
  server: { fs: { allow: [rootPath('packages/extension-host')] } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
})
