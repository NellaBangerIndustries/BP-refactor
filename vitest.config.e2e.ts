import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e.ts'],
    // Base de test (<nom>_test), recréée par `pnpm db:test`.
    setupFiles: ['./test/setup-env.ts'],
    // Les fichiers partagent la même base : un à la fois.
    fileParallelism: false,
  },
});
