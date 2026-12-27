import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// A relative base lets the same build run on GitHub Pages and locally.
export default defineConfig({
  base: './',
  plugins: [react()],
  test: { include: ['tests/**/*.test.ts'] },
})
