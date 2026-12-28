import { defineConfig } from 'vitest/config';

export default defineConfig({
  cacheDir: './.vitest-cache',
  test: {
    environment: 'node',
    include: ['test/integration/**/*.spec.ts'],
    globals: true,
    testTimeout: 30000,
  },
});
