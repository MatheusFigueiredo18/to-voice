import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // mcp.js roda sozinho, aberto pelos apps de IA
        input: { index: resolve(__dirname, 'src/main/index.ts'), mcp: resolve(__dirname, 'src/main/mcp.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          bar: resolve(__dirname, 'src/renderer/bar.html'),
          hub: resolve(__dirname, 'src/renderer/hub.html'),
          notice: resolve(__dirname, 'src/renderer/notice.html')
        }
      }
    }
  }
})
