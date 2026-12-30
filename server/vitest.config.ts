import { defineConfig } from 'vitest/config'

// Each test file makes its own database and runs every migration: allow for that when all files run at once.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 60_000 } })
