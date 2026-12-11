import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  // `pnpm e2e:local` builds a test-wallet flavour of the site into its own directory, so it never mixes with `.next`.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  allowedDevOrigins: ['127.0.0.1'],
  turbopack: { root: new URL('..', import.meta.url).pathname },
  experimental: { externalDir: true },
};

export default config;
