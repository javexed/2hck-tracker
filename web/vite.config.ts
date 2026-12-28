import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// In development the pages come from Vite and /api goes to the Fastify server.
export default defineConfig({
  plugins: [vue()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
})
