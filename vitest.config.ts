import { defineConfig } from 'vitest/config';

// Integration tests run only when INTEGRATION_DATABASE_URL points at a migrated
// and seeded PostGIS database (see README). Unit tests never touch the database.
export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-that-is-long-enough-to-pass',
      DATABASE_URL:
        process.env.INTEGRATION_DATABASE_URL ?? 'postgres://unused:unused@127.0.0.1:1/unused',
      LOG_LEVEL: 'silent',
    },
  },
});
