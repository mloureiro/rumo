import path from 'node:path';

import { defineConfig, devices } from '@playwright/test';

const windowSeconds = Number(process.env.SOAK_WINDOW_S ?? 120);
const AROUND_THE_WINDOWS_MS = 8 * 60_000;

export default defineConfig({
  testDir: 'soak',
  workers: 1,
  retries: 0,
  timeout: AROUND_THE_WINDOWS_MS + 2 * windowSeconds * 1000,
  outputDir: process.env.E2E_OUTPUT_DIR ?? path.join(import.meta.dirname, 'test-results'),
  reporter: [['list']],
  use: { screenshot: 'only-on-failure', actionTimeout: 10_000 },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
