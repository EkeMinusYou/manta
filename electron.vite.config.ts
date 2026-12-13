import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    build: {
      rolldownOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'integration-runner': resolve('src/main/integration-runtime/integration-runner.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()],
    // #144: the syntax-highlight worker loads shiki grammars through
    // dynamic imports; keep the worker an ES module so the bundler
    // emits those as separate lazy chunks instead of inlining the
    // whole grammar bundle into one multi-megabyte worker file.
    worker: {
      format: 'es'
    }
  }
})
