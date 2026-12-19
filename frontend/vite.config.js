import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev (npm run dev) API calls go to the Python server on :8000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
