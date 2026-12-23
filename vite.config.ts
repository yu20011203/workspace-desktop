import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': resolve('src/renderer') } },
  build: { target: 'esnext', outDir: 'dist/ui', chunkSizeWarningLimit: 1500 },
})
