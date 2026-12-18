import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

// These tests create disposable accounts and posts. Never run them against a hosted backend.
const backendURL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!backendURL || !anonKey) {
  throw new Error('E2E needs the local EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env or the environment.');
}
const backend = new URL(backendURL);
if (!['127.0.0.1', 'localhost'].includes(backend.hostname) || backend.port !== '54321') {
  throw new Error('E2E requires the local Supabase stack at localhost:54321. Hosted runs are refused.');
}

export default defineConfig({
  testDir: './e2e',
  outputDir: '.context/e2e-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: '.context/e2e-report', open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:8082',
    browserName: 'chromium',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile-web', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'desktop-web', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: process.env.GETGO_E2E_EXPORT === '1'
      ? 'npx expo export --platform web --output-dir .context/e2e-web && node e2e/serve-export.mjs'
      : 'npx expo start --web --port 8082',
    url: 'http://127.0.0.1:8082',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      CI: '1', EXPO_NO_TELEMETRY: '1', NODE_OPTIONS: '--max-old-space-size=8192',
      EXPO_PUBLIC_SUPABASE_URL: backend.origin,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    },
  },
});
