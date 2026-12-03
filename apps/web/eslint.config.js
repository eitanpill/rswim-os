import base from '@rswim/config/eslint';

/** The shared rule's own selectors, kept when this file adds one. */
const shared = base.flatMap((c) => c.rules?.['no-restricted-syntax']?.slice(1) ?? []);

/**
 * Fix plan, stage 8: web code reaches the database through asUser / asAnon / asSystem (RLS applies). A bare
 * `db().select(...)` runs as the connection's own role, past RLS, so it is allowed only in the files listed here,
 * each of which needs it on purpose.
 */
const bareDb = {
  selector:
    "CallExpression[callee.type='MemberExpression'][callee.object.type='CallExpression'][callee.object.callee.name='db']",
  message: 'Use asUser/asAnon/asSystem: a bare db() call runs past row-level security.',
};

export default [
  ...base,
  { ignores: ['.next/**', 'next-env.d.ts', 'public/sw.js'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/lib/db.ts',
      'src/lib/rate-limit.ts',
      'src/app/api/health/route.ts',
      'src/app/signup/actions.ts',
    ],
    rules: { 'no-restricted-syntax': ['error', ...shared, bareDb] },
  },
];
