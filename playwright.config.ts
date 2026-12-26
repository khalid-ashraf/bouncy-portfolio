import { defineConfig } from "@playwright/test";

const url = "http://localhost:4329";

export default defineConfig({
  testDir: "tests",
  forbidOnly: !!process.env.CI,
  // Parallel tests would distort the physics timing. "pnpm test:all" runs the tests without
  // the @timing tag in parallel first, and then the ones with it alone.
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL: url, channel: "chrome" },
  webServer: {
    // Without --ignore-lock, Astro refuses to start while another preview of this project is open.
    command: "pnpm exec astro preview --ignore-lock --port 4329",
    url,
    // Never test a server left over from an older build.
    reuseExistingServer: false,
  },
});
