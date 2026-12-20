import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { qrguardRedirectPlugin } from './vite-plugin-redirect.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), qrguardRedirectPlugin()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
})
