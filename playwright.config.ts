import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://127.0.0.1:4173' + (process.env.BASE_PATH || '') + '/' },
  webServer: { command: 'pnpm --dir apps/web exec vite preview --host 127.0.0.1', port: 4173 },
})
