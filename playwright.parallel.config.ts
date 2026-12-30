import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Several tests at once, for the first two parts of "pnpm test:all": all but the ones tagged @speed. */
export default defineConfig({
  ...base,
  fullyParallel: true,
  // The computers that run CI have few cores. More workers only make each test slower there.
  workers: process.env.CI ? 2 : 4,
});
