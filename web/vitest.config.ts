import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    restoreMocks: true,
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/**/*.test.ts'], exclude: ['tests/**/*.db.test.ts'] } },
      { extends: true, test: { name: 'db', include: ['tests/**/*.db.test.ts'], testTimeout: 30_000 } }
    ]
  }
});
