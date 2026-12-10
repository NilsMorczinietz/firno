import { defineConfig, devices } from '@playwright/test';

// Browser smoke tests against the production build (`npm run build` first).
// WebGL runs on SwiftShader, so no GPU is needed (CI, WSL).
// PW_PORT: use another port when 4173 is taken (reuseExistingServer would otherwise test whatever runs there).
const port = Number(process.env.PW_PORT ?? 4173);
const webgl = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'retain-on-failure',
    launchOptions: webgl,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions: webgl } },
    { name: 'mobile', use: { ...devices['Pixel 7'], launchOptions: webgl } },
  ],
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
