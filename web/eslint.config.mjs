import next from 'eslint-config-next';

const config = [
  ...next,
  { ignores: ['.next/**', '.next-e2e-local/**', 'node_modules/**', 'test-results/**', 'test-results-local/**', 'playwright-report/**', 'next-env.d.ts'] },
  { rules: { 'react-hooks/set-state-in-effect': 'off' } },
];

export default config;
