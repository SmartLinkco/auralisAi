import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // tests/*.test.cjs are the plain-Node legacy suites (run with `npm run test:legacy`)
    include: ['tests/v2/**/*.test.ts'],
    testTimeout: 30000
  }
});
