import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: process.env.AX_TEST_URL ?? 'http://localhost:8080',
    channel: process.env.AX_TEST_BROWSER || undefined,
  }
});
