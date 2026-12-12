import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/build-dist.ts'],
    include: ['tests/**/*.test.ts'],
  },
})
