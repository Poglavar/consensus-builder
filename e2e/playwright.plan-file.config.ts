// Portable-file fixtures supply their own DOM, while this server supplies the local app scripts.
import { defineConfig } from '@playwright/test';

const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests',
  testMatch: 'plan-file.spec.ts',
  workers: 1,
  reporter: 'list',
  // Relative navigation and uploads resolve against the same secure loopback origin in every test.
  // The fixture intercepts navigation before it reaches a server.
  use: { headless: true, baseURL },
  webServer: {
    command: `node scripts/control-server.mjs ${port}`,
    url: `${baseURL}/js/app-diagnostics.js`,
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
