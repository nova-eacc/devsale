import { defineConfig, devices } from '@playwright/test';

/** `pnpm e2e:local` runs this against the real stack it started (validator, server, web); it starts no server itself. */
export default defineConfig({
  testDir: 'e2e-local',
  fullyParallel: false,
  workers: 1,
  timeout: 600_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL, trace: 'retain-on-failure', actionTimeout: 30_000 },
  outputDir: process.env.E2E_SHOTS ? `${process.env.E2E_SHOTS}/playwright` : 'test-results-local',
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }],
});
