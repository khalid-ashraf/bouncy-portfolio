import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
});
