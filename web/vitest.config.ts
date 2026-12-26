import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    restoreMocks: true,
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/**/*.test.js'], exclude: ['tests/**/*.db.test.js'] } },
      { extends: true, test: { name: 'db', include: ['tests/**/*.db.test.js'], testTimeout: 30_000 } }
    ]
  }
});
