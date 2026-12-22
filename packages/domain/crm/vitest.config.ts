import { defineConfig } from 'vitest/config';

// Pure policy functions carry the 100% bar (brief §0); services are covered by integration tests.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 240_000,
    coverage: {
      provider: 'v8',
      include: [
        'src/policies.ts',
        'src/lead-policies.ts',
        'src/smart-policies.ts',
        'src/sync-policies.ts',
        'src/push-policies.ts',
        'src/arbox-lead-policies.ts',
      ],
      thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
    },
  },
});
