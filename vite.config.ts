import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const resolve = createRequire(import.meta.url).resolve
const wasmLoader = resolve('@mediapipe/tasks-vision/vision_wasm_module_internal.js')
const packageFile = (name: string) => new URL(`../${name}`, pathToFileURL(wasmLoader))
const files = [
  ['vision_wasm_module_internal.js', wasmLoader, 'text/javascript'],
  ['vision_wasm_module_internal.wasm', resolve('@mediapipe/tasks-vision/vision_wasm_module_internal.wasm'), 'application/wasm'],
  ['LICENSE', packageFile('LICENSE'), 'text/plain'],
  ['NOTICE', packageFile('NOTICE'), 'text/plain'],
] as const
const directory = 'assets/mediapipe/'

function mediaPipeAssets(): Plugin {
  return {
    name: 'local-mediapipe-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.find(([name]) => request.url === `${server.config.base}${directory}${name}`)
        if (!file) return next()
        response.setHeader('Content-Type', file[2])
        createReadStream(file[1]).on('error', next).pipe(response)
      })
    },
    generateBundle() {
      for (const [name, path] of files) {
        this.emitFile({ type: 'asset', fileName: directory + name, source: readFileSync(path) })
      }
    },
  }
}

export default defineConfig({
  plugins: [mediaPipeAssets()],
  worker: { format: 'es' },
})
