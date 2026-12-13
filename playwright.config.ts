import { defineConfig } from '@playwright/test'

/** Browser tests run against the production build served under the GitHub Pages subpath. Build first: `npm run build`. */
const executablePath = process.env.PW_CHROMIUM ?? '/opt/pw-browsers/chromium'
const launchOptions = { executablePath, args: ['--no-sandbox'] }
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 2,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', launchOptions, trace: 'off' },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/rescueSim/', reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
})
