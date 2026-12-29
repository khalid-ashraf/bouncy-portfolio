// Takes the pictures of the projects for the site and saves them in src/assets/projects/.
// The games come from public/demos/. The 3D portfolio is a separate repo, expected in the folder
// above this one, with its build in dist/. Nothing is written to it.
// The pictures are committed, so the site itself builds without that repo.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { work } from "../src/content/site.ts";
import { autoplay, openDino } from "../tests/dino.ts";
import { drawnFonts } from "../tests/helpers.ts";
import { settled } from "../tests/kit.ts";
import { field, fixTexts, openTyping, shownText, wrong } from "../tests/typing.ts";

const root = resolve(import.meta.dirname, "..");
const demosRoot = join(root, "public");
const portfolioRoot = resolve(root, "../3d_porfolio/dist");
const outDir = join(root, "src/assets/projects");

const contentTypes = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
};

/** Serves a folder on a free port. */
async function serve(folder) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = join(folder, pathname === "/" ? "index.html" : pathname);
    try {
      const content = await readFile(file);
      response.setHeader("Content-Type", contentTypes[extname(file)] ?? "application/octet-stream");
      response.end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done, fail) => server.once("error", fail).listen(0, "localhost", done));
  return { url: `http://localhost:${server.address().port}`, stop: () => server.close() };
}

/** The dino jumps over a cactus. The clock and the random numbers are fixed, so every run is the same. */
async function playDino(page) {
  await openDino(page, work.projects.find(({ id }) => id === "dino").demo);
  await autoplay(page);
  // Chosen by eye, because here nothing covers the moon, the score or a cactus.
  await page.clock.runFor(26_256);
}

/** 60 characters at an even speed of 80 words per minute, with one mistake. */
async function playTyping(page) {
  await fixTexts(page, 0.25);
  await openTyping(page);
  await field(page).click();
  const text = await shownText(page);
  // The number 0.25 gives a text with "layout" in a place that is still in view on a phone at the end.
  expect(text.slice(0, 60)).toContain("layout");
  const mistake = text.indexOf("layout") + 1;
  for (let at = 0; at < 60; at++) {
    await page.keyboard.type(at === mistake ? wrong : text[at]);
    await page.clock.runFor(150);
  }
  await expect(page.locator(".text .wrong")).toHaveCount(1);
  await settled(page);
}

/** Waits for the model and the web font. Both come late, and the page looks unfinished without them. */
async function show3dPortfolio(page) {
  await page.goto("/");
  // The canvas is see-through until the model with all its textures is there.
  const drawnShare = () =>
    page.locator("canvas").first().evaluate((canvas) => {
      const copy = new OffscreenCanvas(100, 100).getContext("2d");
      copy.drawImage(canvas, 0, 0, 100, 100);
      const { data } = copy.getImageData(0, 0, 100, 100);
      return data.filter((value, at) => at % 4 === 3 && value > 0).length / 10_000;
    });
  await expect.poll(drawnShare, { message: "the 3D model", timeout: 60_000 }).toBeGreaterThan(0.2);
  await expect
    .poll(() => drawnFonts(page, page.locator("h1")), { message: "the web font", timeout: 10_000 })
    .toEqual([{ familyName: expect.stringContaining("Poppins"), isCustomFont: true }]);
  await page.evaluate(() => document.fonts.ready);
}

const pictures = [
  { file: "dino-hero.png", folder: demosRoot, width: 1040, height: 650, prepare: playDino },
  { file: "dino-work.png", folder: demosRoot, width: 960, height: 536, prepare: playDino },
  { file: "typing-work.png", folder: demosRoot, width: 960, height: 536, prepare: playTyping },
  { file: "typing-phone.png", folder: demosRoot, width: 402, height: 874, isPhone: true, prepare: playTyping },
  // As large as the others, but of a wider window: in a narrow one, the computer covers the text.
  {
    file: "portfolio-3d.png",
    folder: portfolioRoot,
    width: 1440,
    height: 804,
    scale: 1920 / 1440,
    prepare: show3dPortfolio,
  },
];

/** Takes one picture. Fails if anything went wrong on the page, such as a missing file. */
async function take(browser, urls, { file, folder, width, height, scale = 2, isPhone = false, prepare }) {
  const page = await browser.newPage({
    baseURL: urls.get(folder),
    viewport: { width, height },
    deviceScaleFactor: scale,
    hasTouch: isPhone,
    isMobile: isPhone,
    reducedMotion: "reduce",
  });
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("requestfailed", (request) => problems.push(`${request.failure().errorText} ${request.url()}`));
  page.on("response", (response) => {
    if (!response.ok()) problems.push(`${response.status()} ${response.url()}`);
  });
  await prepare(page).catch((error) => problems.push(error.message));
  const image = await page.screenshot();
  if (problems.length > 0) throw new Error(`${file}: ${problems.join("\n")}`);
  return image;
}

const servers = [];
let browser;
try {
  if (!existsSync(join(portfolioRoot, "index.html"))) {
    throw new Error(`3D portfolio: the build is missing. Expected it in ${portfolioRoot}`);
  }
  const urls = new Map();
  for (const folder of [demosRoot, portfolioRoot]) {
    const server = await serve(folder);
    servers.push(server);
    urls.set(folder, server.url);
  }
  // Without this flag, small text in the pictures gets coloured edges.
  browser = await chromium.launch({ channel: "chrome", args: ["--disable-lcd-text"] });
  const images = await Promise.all(pictures.map((picture) => take(browser, urls, picture)));
  // Saved only when all are there, so that a failure does not leave a mix of old and new pictures.
  mkdirSync(outDir, { recursive: true });
  pictures.forEach(({ file }, index) => writeFileSync(join(outDir, file), images[index]));
  console.log(`Saved ${pictures.length} pictures in src/assets/projects/. Look at each one before you commit.`);
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const { stop } of servers) stop();
}
