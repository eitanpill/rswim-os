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
        'src/bot-policies.ts',
        'src/agent-policies.ts',
        'src/coach-policies.ts',
        'src/forecast-policies.ts',
        'src/monthly-policies.ts',
        'src/memory-policies.ts',
        'src/learning-policies.ts',
        'src/lead-bot-policies.ts',
        'src/diver-bot-policies.ts',
      ],
      thresholds: { branches: 100, functions: 100, lines: 100, statements: 100 },
    },
  },
});
