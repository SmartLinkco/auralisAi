import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // tests/*.test.cjs are the plain-Node legacy suites (run with `npm run test:legacy`)
    include: ['tests/v2/**/*.test.ts'],
    testTimeout: 30000,
    // each file boots its own in-process Postgres; doing that in parallel starves the setup hooks
    hookTimeout: 120000,
    fileParallelism: false
  }
});
