import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { dev } from "astro";
import { work } from "../src/content/site";
import { outsideRequests } from "./helpers";

const demos = work.projects.flatMap(({ id, demo }) => (demo ? [{ id, demo }] : []));
const demoUrl = (id: string) => demos.find((demo) => demo.id === id)!.demo;

/** Opens each demo on the server at `origin` and lists everything that went wrong. */
async function problemsAt(page: Page, origin: string) {
  const problems: string[] = [];
  const outside = outsideRequests(page, origin);
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`failed: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  for (const { demo } of demos) {
    await page.goto(origin + demo);
    await expect(page.locator("#root > *").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  return [...problems, ...outside.map((url) => `outside: ${url}`)];
}

test("the demos load cleanly in preview", async ({ page, baseURL }) => {
  expect(demos.map(({ id }) => id)).toEqual(["dino", "typing", "seats"]);
  expect(await problemsAt(page, baseURL!)).toEqual([]);
});

test("the demos load cleanly in dev", async ({ page }) => {
  const server = await dev({ server: { port: 4330 }, logLevel: "error" });
  try {
    expect(await problemsAt(page, `http://localhost:${server.address.port}`)).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("dino stands still until Space is pressed", async ({ page }) => {
  await page.goto(demoUrl("dino"));
  const canvas = page.locator("canvas");
  const draw = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const hasPixels = () =>
    canvas.evaluate((el: HTMLCanvasElement) =>
      el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data.some((value) => value > 0),
    );
  // The game draws its first frame just after loading.
  await expect.poll(hasPixels).toBe(true);

  const before = await draw();
  await page.waitForTimeout(500);
  expect((await draw()) === before, "the canvas is unchanged").toBe(true);

  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  expect((await draw()) === before, "the canvas is unchanged").toBe(false);
});

test("typing the shown text correctly changes the stats", async ({ page }) => {
  await page.goto(demoUrl("typing"));
  const wpm = page.getByText(/^WPM:/);
  const accuracy = page.getByText(/^Accuracy:/);
  await expect(wpm).toHaveText("WPM: 0");
  await expect(accuracy).toHaveText("Accuracy: 0%");

  // Each letter is its own element, and the spaces are non-breaking.
  const letters = await page.locator(".cursor-text > span").allTextContents();
  const start = letters.slice(0, 20).join("").replaceAll("\u00a0", " ");
  expect(start).toMatch(/^[a-z]+ [a-z ]+$/);
  await page.keyboard.type(start);

  await expect(accuracy).toHaveText(/ [1-9]\d*%$/);
  await expect(wpm).toHaveText(/ [1-9]\d*$/);
});

test("clicking a free seat selects it", async ({ page }) => {
  await page.goto(demoUrl("seats"));
  const seat = page.getByRole("button", { name: /^Seat /, disabled: false }).first();
  await expect(seat).toHaveAttribute("aria-pressed", "false");
  await seat.click();
  await expect(seat).toHaveAttribute("aria-pressed", "true");
});

test("the typing demo does not scroll sideways at 960px", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await page.goto(demoUrl("typing"));
  await expect(page.locator(".cursor-text")).toBeVisible();
  const { scrollWidth, clientWidth } = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return { scrollWidth, clientWidth };
  });
  expect(clientWidth).toBe(960);
  expect(scrollWidth).toBe(960);
});

// The real repos are not in CI, so these run a copy of the script next to stand-ins for them.
test.describe("build:demos", () => {
  const css = "#root{width:1280px;margin:0 auto}";
  const html = `<link
  rel="icon"
  href="/vite.svg"
/>
<link
  rel="preconnect"
  href="https://fonts.googleapis.com"
/>
<link
  rel="preconnect"
  href="https://fonts.gstatic.com"
  crossorigin
/>
<link
  href="https://fonts.googleapis.com/css2?family=Sora&display=swap"
  rel="stylesheet"
/>
<title>demo</title>
`;
  // Stands in for Vite: writes the "built" files to the folder given as --outDir.
  const fakeVite = `
    const { mkdirSync, writeFileSync } = require("node:fs");
    const { css, html } = require("../built.json");
    const outDir = process.argv[process.argv.indexOf("--outDir") + 1];
    mkdirSync(outDir + "/assets", { recursive: true });
    writeFileSync(outDir + "/assets/index.css", css);
    writeFileSync(outDir + "/index.html", html);
  `;

  /** Runs the script with a typing test that builds to the given files. */
  function run(dir: string, { typing = { css, html }, remove = "" } = {}) {
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    for (const repo of ["react/dino-game", "prac/typing-test", "react/seat-booking"]) {
      const vite = `${repo}/node_modules/vite`;
      write(`${vite}/package.json`, '{ "type": "commonjs" }');
      write(`${vite}/built.json`, JSON.stringify(repo.endsWith("typing-test") ? typing : { css, html }));
      write(`${vite}/bin/vite.js`, fakeVite);
    }
    if (remove) rmSync(join(dir, remove), { recursive: true });
    mkdirSync(join(dir, "site"), { recursive: true });
    cpSync("scripts/build-demos.mjs", join(dir, "site/scripts/build-demos.mjs"));
    const { status, stderr } = spawnSync(process.execPath, [join(dir, "site/scripts/build-demos.mjs")], {
      encoding: "utf8",
    });
    const built = (path: string) => readFileSync(join(dir, "site/public/demos", path), "utf8");
    return { status, stderr, built };
  }

  test("patches only the typing test", ({}, testInfo) => {
    const { status, stderr, built } = run(testInfo.outputDir);
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(built("typing/assets/index.css")).toBe("#root{width:100%;max-width:1280px;margin:0 auto}");
    expect(built("typing/index.html")).toBe('<link\n  rel="icon"\n  href="data:,"\n/>\n<title>demo</title>\n');
    for (const name of ["dino", "seats"]) {
      expect(built(`${name}/assets/index.css`)).toBe(css);
      expect(built(`${name}/index.html`)).toBe(html);
    }
  });

  const failures = [
    { name: "a project is missing", options: { remove: "react/seat-booking" }, error: "seats: the project is missing" },
    {
      name: "dependencies are missing",
      options: { remove: "react/dino-game/node_modules" },
      error: "dino: Vite is missing",
    },
    {
      name: "the width is not found",
      options: { typing: { css: "", html } },
      error: 'typing: expected 1 of "fixed 1280px width" in assets/*.css, but found 0',
    },
    {
      name: "a font link is gone",
      options: { typing: { css, html: html.replace("https://fonts.gstatic.com", "/") } },
      error: 'typing: expected 3 of "Google Fonts links" in index.html, but found 2',
    },
    {
      name: "the icon is found twice",
      options: { typing: { css, html: html + '<link href="/vite.svg">' } },
      error: 'typing: expected 1 of "missing icon" in index.html, but found 2',
    },
  ];
  for (const { name, options, error } of failures) {
    test(`stops with a clear error when ${name}`, ({}, testInfo) => {
      const { status, stderr } = run(testInfo.outputDir, options);
      expect(status).toBe(1);
      expect(stderr).toContain(`ERROR: ${error}`);
    });
  }
});
