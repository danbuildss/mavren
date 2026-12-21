import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Live tests only run when explicitly requested (npm run test:live).
    exclude: process.env.MAVREN_LIVE ? [] : ['tests/live/**'],
  },
});
