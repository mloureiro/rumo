import { createServer } from 'node:net';
import { defineConfig, devices } from '@playwright/test';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });

process.env.RUMO_WEB_PHONE_PORT ||= String(await freePort());
const PORT = Number(process.env.RUMO_WEB_PHONE_PORT);

export default defineConfig({
  testDir: 'phone',
  retries: 0,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `pnpm exec vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [
    { name: 'chromium-phone', use: { ...devices['Pixel 7'] }, grepInvert: /@desktop/ },
    { name: 'webkit-phone', use: { ...devices['iPhone 14'] }, grepInvert: /@desktop/ },
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] }, grep: /@desktop/ },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'] }, grep: /@desktop/ },
  ],
});
