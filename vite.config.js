import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 51789,
    allowedHosts: ['dash.aliawdeh.com'],
    proxy: {
      '/api': {
        target: 'http://192.168.0.223:5000',
        changeOrigin: true,
      },
    },
  },
})
