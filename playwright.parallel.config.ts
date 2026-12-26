import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** The first half of "pnpm test:all": every test without the @timing tag, several at once. */
export default defineConfig({
  ...base,
  grepInvert: /@timing/,
  fullyParallel: true,
  // The computers that run CI have few cores. More workers only make each test slower there.
  workers: process.env.CI ? 2 : 4,
});
