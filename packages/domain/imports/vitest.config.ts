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
        'src/smart-policies.ts',
        'src/setup-policies.ts',
        'src/brain-policies.ts',
        'src/mandate-policies.ts',
        'src/layout-policies.ts',
        'src/catalog-policies.ts',
        'src/row-policies.ts',
        'src/sync-policies.ts',
        'src/learn-policies.ts',
        'src/whatsapp-scan-policies.ts',
        'src/arbox-policies.ts',
      ],
      thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
    },
  },
});
