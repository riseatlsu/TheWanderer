import { Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createRelay } from './relay.ts'

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'wanderer-relay',
    configureServer(server) {
      if (server.httpServer instanceof Server) server.middlewares.use(createRelay(server.httpServer, process.env.PUBLISH_TOKEN))
    },
  }],
  build: {
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        marker: fileURLToPath(new URL('./marker.html', import.meta.url)),
      },
      output: {
        manualChunks: id => id.includes('/node_modules/three/build/') ? 'three' : undefined,
      },
    },
  },
})
