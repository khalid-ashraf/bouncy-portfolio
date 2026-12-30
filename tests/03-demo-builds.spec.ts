import { globSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { dev } from "astro";
import { work } from "../src/content/site";
import { buildStandIns, standIns } from "./demo-stand-ins";
import { countFrames, expectIdle, outsideRequests } from "./helpers";
import { expectFinished, field, numbers, shownText } from "./typing";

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
  expect(demos.map(({ id }) => id)).toEqual(["dino", "typing"]);
  expect(await problemsAt(page, baseURL!)).toEqual([]);
});

// Stopping the dev server takes very long while other tests keep the processor busy.
test("the demos load cleanly in dev", { tag: "@timing" }, async ({ page }) => {
  const server = await dev({ server: { port: 4330 }, logLevel: "error" });
  try {
    expect(await problemsAt(page, `http://localhost:${server.address.port}`)).toEqual([]);
  } finally {
    await server.stop();
  }
});

test("search engines are told to skip the demos", async ({ page }) => {
  for (const { demo } of demos) {
    await page.goto(demo);
    await expect(page.locator("head > meta[name=robots]"), demo).toHaveAttribute("content", "noindex");
  }
});

// The demos stay hidden until they match the look of the site.
test("no page of the built site mentions the demos", () => {
  const files = globSync("dist/**/*.{html,js}").map((file) => file.replaceAll("\\", "/"));
  expect(files).toContain("dist/index.html");
  expect(files.filter((file) => readFileSync(file, "utf8").includes("/demos/"))).toEqual([]);
});

test("dino stands still until Space is pressed", { tag: "@timing" }, async ({ page }) => {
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

// The typing test once rendered itself again and again, and took a whole processor core.
// The dino game once drew the same picture on every frame.
test.describe("while nobody plays", { tag: "@timing" }, () => {
  test.beforeEach(({ page }) => countFrames(page));

  for (const { id, demo } of demos) {
    test(`the ${id} demo does nothing before the start`, async ({ page }) => {
      await page.goto(demo);
      await expect(page.locator("#root > *").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expectIdle(page);
    });
  }

  test("the dino demo does nothing after GAME OVER", async ({ page }) => {
    await page.addInitScript(() => {
      const { fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        if (args[0] === "GAME OVER") document.documentElement.dataset.over = "";
        fillText.apply(this, args);
      };
    });
    await page.goto(demoUrl("dino"));
    await page.locator("canvas").waitFor();
    await page.keyboard.press("Space");
    // Nobody jumps, so the first obstacle ends the game.
    await expect(page.locator("html")).toHaveAttribute("data-over", "", { timeout: 15_000 });
    await expectIdle(page);
  });

  test("the typing demo does nothing after the end", async ({ page }) => {
    await page.goto(demoUrl("typing"));
    await field(page).fill(await shownText(page));
    await expectFinished(page);
    await expectIdle(page);
  });
});

test("typing the shown text correctly changes the stats", { tag: "@timing" }, async ({ page }) => {
  await page.goto(demoUrl("typing"));
  expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });

  const start = (await shownText(page)).slice(0, 20);
  expect(start).toMatch(/^[a-z]+ [a-z ,.']+$/);
  await page.keyboard.type(start);
  await expect(page.locator(".numbers")).toHaveText(/^1[34]s *[1-9]\d* WPM$/);
  await expect(page.locator(".wrong")).toHaveCount(0);
});

test("the notices cover the libraries inside the demos", () => {
  const notices = readFileSync("THIRD_PARTY_NOTICES.md", "utf8").replaceAll("\r\n", "\n");
  const section = notices.split(/^## /m).find((part) => part.startsWith("React\n"));
  expect(section).toContain("Copyright (c) Meta Platforms, Inc. and affiliates.");
  expect(section).toContain("Permission is hereby granted, free of charge");
  expect(section).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  // The typing test no longer uses it.
  expect(notices).not.toContain("Tailwind Labs");
});

// The real repos are not in CI, so these build stand-ins for them.
test.describe("build:demos", () => {
  const { css, js, html } = standIns.typing;

  test("hides both demos, links the theme, and changes nothing else in the typing test", ({}, testInfo) => {
    const { status, stderr, built } = buildStandIns(testInfo.outputDir);
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(built("typing/assets/index.css")).toBe(css);
    expect(built("typing/assets/index.js")).toBe(js);
    expect(built("typing/index.html")).toBe(
      '<link rel="icon" href="data:,">\n<meta name="robots" content="noindex">\n' +
        '<link rel="stylesheet" href="../theme/theme.css">\n<title>demo</title>\n',
    );
    expect(built("dino/index.html")).toContain('<meta name="robots" content="noindex">');
  });

  test("writes the pages with the same line endings on every computer", ({}, testInfo) => {
    const unix = buildStandIns(testInfo.outputPath("unix"));
    const windows = buildStandIns(testInfo.outputPath("windows"), {
      dino: { html: standIns.dino.html.replaceAll("\n", "\r\n") },
      typing: { html: html.replaceAll("\n", "\r\n") },
    });
    for (const file of ["dino/index.html", "typing/index.html"]) expect(windows.built(file)).toBe(unix.built(file));
  });

  const failures = [
    { name: "a project is missing", options: { remove: "prac/typing-test" }, error: "typing: the project is missing" },
    {
      name: "dependencies are missing",
      options: { remove: "react/dino-game/node_modules" },
      error: "dino: Vite is missing",
    },
    {
      name: "there is no place for the noindex tag",
      options: { typing: { html: html.replace("<title>demo</title>", "") } },
      error: 'typing: expected 1 of "place for the noindex tag" in index.html, but found 0',
    },
    {
      name: "there are two places for the noindex tag",
      options: { typing: { html: html + "<title>another</title>" } },
      error: 'typing: expected 1 of "place for the noindex tag" in index.html, but found 2',
    },
  ];
  for (const { name, options, error } of failures) {
    test(`stops with a clear error when ${name}`, ({}, testInfo) => {
      const { status, stderr } = buildStandIns(testInfo.outputDir, options);
      expect(status).toBe(1);
      expect(stderr).toContain(`ERROR: ${error}`);
    });
  }
});
