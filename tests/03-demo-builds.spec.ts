import { globSync, readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { dev } from "astro";
import { work } from "../src/content/site";
import { buildStandIns, standIns } from "./demo-stand-ins";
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

/** Checks for one second that the page asks for no frames, changes nothing and leaves the processor alone. */
async function expectIdle(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const read = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  };
  await page.evaluate(() => {
    document.documentElement.dataset.changes = "0";
    new MutationObserver((changes) => {
      const { dataset } = document.documentElement;
      dataset.changes = String(Number(dataset.changes) + changes.length);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const frames = () => page.evaluate(() => Number(document.documentElement.dataset.frames));
  const framesBefore = await frames();
  expect(framesBefore, "the frames are counted").not.toBeNaN();

  const before = await read();
  await page.waitForTimeout(1000);
  const after = await read();
  await cdp.detach();
  const busy = (after.TaskDuration - before.TaskDuration) / (after.Timestamp - before.Timestamp);
  expect(busy, "share of the time the page was busy").toBeLessThan(0.1);
  expect(await frames(), "frames").toBe(framesBefore);
  await expect(page.locator("html"), "changes to the page").toHaveAttribute("data-changes", "0");
}

// The typing test once rendered itself again and again, and took a whole processor core.
// The dino game once drew the same picture on every frame.
test.describe("while nobody plays", { tag: "@timing" }, () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const request = window.requestAnimationFrame;
      let frames = 0;
      const show = () => (document.documentElement.dataset.frames = String(frames));
      document.addEventListener("DOMContentLoaded", show);
      window.requestAnimationFrame = (callback) => {
        frames++;
        show();
        return request(callback);
      };
    });
  });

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
    const text = (await page.locator(".cursor-text > span").allTextContents()).join("");
    await page.locator("textarea").fill(text);
    await expect(page.getByText("Test Finished")).toBeVisible();
    await expectIdle(page);
  });
});

test("typing the shown text correctly changes the stats", { tag: "@timing" }, async ({ page }) => {
  await page.goto(demoUrl("typing"));
  const wpm = page.getByText(/^WPM:/);
  const accuracy = page.getByText(/^Accuracy:/);
  await expect(wpm).toHaveText("WPM: 0");
  await expect(accuracy).toHaveText("Accuracy: 0%");

  // Each letter is its own element.
  const letters = await page.locator(".cursor-text > span").allTextContents();
  const start = letters.slice(0, 20).join("");
  expect(start).toMatch(/^[a-z]+ [a-z ]+$/);
  await page.keyboard.type(start);

  await expect(accuracy).toHaveText(/ [1-9]\d*%$/);
  await expect(wpm).toHaveText(/ [1-9]\d*$/);
});

/** The words of the typing text whose letters are not all on one line. */
const brokenWords = (page: Page) =>
  page.locator(".cursor-text").evaluate((text) => {
    const broken: string[] = [];
    let word = "";
    let tops = new Set<number>();
    for (const letter of [...text.children, null]) {
      if (letter?.textContent?.trim()) {
        word += letter.textContent;
        tops.add(letter.getBoundingClientRect().top);
      } else {
        if (tops.size > 1) broken.push(word);
        word = "";
        tops = new Set();
      }
    }
    return broken;
  });

for (const width of [360, 402, 960]) {
  test(`the typing demo fits a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 874 });
    await page.goto(demoUrl("typing"));
    const text = page.locator(".cursor-text");
    let shown = (await text.textContent())!;
    // "Easy" is chosen at the start, so it comes last.
    for (const name of ["Medium", "Hard", "Easy"]) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      await button.click();
      await expect(text).not.toHaveText(shown);
      shown = (await text.textContent())!;
      expect(shown.split(/\s/).length, "the text has words").toBeGreaterThan(10);

      const { scrollWidth, clientWidth } = await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return { scrollWidth, clientWidth };
      });
      expect(clientWidth).toBe(width);
      expect(scrollWidth).toBe(width);
      // Wider screens keep the original look, which breaks words.
      if (width < 960) expect(await brokenWords(page)).toEqual([]);
    }
  });
}

test("the typing demo stays where the visitor scrolled it on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(demoUrl("typing"));
  const letters = page.locator(".cursor-text > span");
  const scrollY = () => page.evaluate(() => window.scrollY);

  await page.getByRole("button", { name: "Hard", exact: true }).click();
  await expect.poll(() => letters.count()).toBeGreaterThan(300);
  const bottom = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(bottom, "the hard text is taller than the screen").toBeGreaterThan(100);
  expect(await scrollY()).toBe(0);
  await expect(page.getByRole("button", { name: "Easy", exact: true })).toBeInViewport({ ratio: 1 });

  const text = (await letters.allTextContents()).join("");
  await page.keyboard.type(text.slice(0, 10));
  await expect(page.getByText(/^Accuracy:/)).toHaveText(/ [1-9]\d*%$/);
  expect(await scrollY()).toBe(0);
  await expect(letters.first()).toBeInViewport({ ratio: 1 });

  // Further down the text, typing must not pull the page back up.
  await page.evaluate((y) => window.scrollTo(0, y), bottom);
  await page.keyboard.type(text.slice(10, 20));
  await expect(letters.nth(19)).toHaveClass(/text-green/);
  expect(await scrollY()).toBe(bottom);
});

test("the notices cover the libraries inside the demos", () => {
  const notices = readFileSync("THIRD_PARTY_NOTICES.md", "utf8").replaceAll("\r\n", "\n");
  for (const [name, owner] of [
    ["React", "Meta Platforms, Inc. and affiliates."],
    ["Tailwind CSS", "Tailwind Labs, Inc."],
  ]) {
    const section = notices.split(/^## /m).find((part) => part.startsWith(`${name}\n`));
    expect(section, name).toContain(`Copyright (c) ${owner}`);
    expect(section, name).toContain("Permission is hereby granted, free of charge");
    expect(section, name).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  }
});

// The real repos are not in CI, so these build stand-ins for them.
test.describe("build:demos", () => {
  const { css, js, html } = standIns.typing;
  const hiddenTitle = '<meta name="robots" content="noindex">\n<title>demo</title>\n';

  test("hides both demos and patches the typing test", ({}, testInfo) => {
    const { status, stderr, built } = buildStandIns(testInfo.outputDir);
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(built("typing/assets/index.css")).toBe(
      "#root{width:100%;max-width:1280px;margin:0 auto}" +
        ".left-\\[-9999px\\]{left:-9999px}" +
        "@media(width<960px){.left-\\[-9999px\\]{position:fixed;top:50%}}" +
        ".justify-between{justify-content:space-between}" +
        "@media(width<960px){.justify-between{flex-wrap:wrap;gap:.5rem}}" +
        ".whitespace-pre-wrap{white-space:pre-wrap}" +
        "@media(width>=960px){.whitespace-pre-wrap{white-space:break-spaces;line-break:anywhere}}",
    );
    expect(built("typing/assets/index.js")).toBe('const show=l=>l===" "?" ":l;');
    expect(built("typing/index.html")).toBe(`<link\n  rel="icon"\n  href="data:,"\n/>\n${hiddenTitle}`);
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
      name: "the width is not found",
      options: { typing: { css: css.replace("1280px", "100%") } },
      error: 'typing: expected 1 of "fixed 1280px width" in assets/*.css, but found 0',
    },
    {
      name: "a font link is gone",
      options: { typing: { html: html.replace("https://fonts.gstatic.com", "/") } },
      error: 'typing: expected 3 of "Google Fonts links" in index.html, but found 2',
    },
    {
      name: "the icon is found twice",
      options: { typing: { html: html + '<link href="/vite.svg">' } },
      error: 'typing: expected 1 of "missing icon" in index.html, but found 2',
    },
    {
      name: "the spaces are not found",
      options: { typing: { js: js.replace("\u00a0", " ") } },
      error: 'typing: expected 1 of "non-breaking space" in assets/*.js, but found 0',
    },
    {
      name: "the typing text rule is not found",
      options: { typing: { css: css.replace("pre-wrap}", "pre-line}") } },
      error: 'typing: expected 1 of "typing text rule" in assets/*.css, but found 0',
    },
    {
      name: "the header row rule is found twice",
      options: { typing: { css: css + ".justify-between{justify-content:space-between}" } },
      error: 'typing: expected 1 of "header row rule" in assets/*.css, but found 2',
    },
    {
      name: "the hidden input rule is not found",
      options: { typing: { css: css.replace("left:-9999px", "left:0") } },
      error: 'typing: expected 1 of "hidden input rule" in assets/*.css, but found 0',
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
