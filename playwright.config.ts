import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:5180',
    trace: 'retain-on-failure'
  },
  webServer: [
    {
      command: 'APP_MODE=demo VITE_APP_MODE=demo SERVER_SQLITE_FILE= DATABASE_URL= SERVER_DATA_FILE= PORT=8790 npm run server:start',
      url: 'http://127.0.0.1:8790/api/health',
      reuseExistingServer: false,
      timeout: 60_000
    },
    {
      command: 'APP_MODE=demo VITE_APP_MODE=demo VITE_API_BASE_URL=http://127.0.0.1:8790 npm run dev -- --host 127.0.0.1 --port 5180 --strictPort',
      url: 'http://127.0.0.1:5180',
      reuseExistingServer: false,
      timeout: 60_000
    }
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
