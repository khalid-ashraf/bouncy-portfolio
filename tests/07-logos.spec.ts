import { expect, type Page, test } from "@playwright/test";
import { countFrames, expectIdle } from "./helpers";
import { startSite } from "./kit";
import { atRest, falling, restingProblems, scrollPage, scrollToStory } from "./logos";

const sizes = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];

/** How far the copies are from the logos in the hero, in pixels: the worst corner. A wrong angle counts too. */
const furthestFromHome = (page: Page) =>
  page.evaluate((falling) => {
    const boxes = (logos: string) =>
      [...document.querySelectorAll(`${logos} > *`)].map((card) => card.getBoundingClientRect());
    const homes = boxes("[data-hero] [data-logo]");
    return Math.max(...boxes(falling).map(({ x, y }, index) => Math.hypot(x - homes[index].x, y - homes[index].y)));
  }, falling);

/** Opens the page with a stopped clock, on which the logos float at the top. */
async function openStopped(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(falling)).toHaveCount(6);
  await page.clock.pauseAt(Date.now() + 60_000);
}

test("the logos fall, come to rest, leave the page idle and return to the hero", { tag: "@timing" }, async ({ page }) => {
  await page.setViewportSize(sizes[1]);
  await countFrames(page);
  await page.goto("/");
  await expect(page.locator(falling)).toHaveCount(6);
  await atRest(page);
  expect(await furthestFromHome(page)).toBeLessThan(2);

  await scrollToStory(page);
  await atRest(page);
  expect(await restingProblems(page)).toEqual([]);
  expect(await furthestFromHome(page)).toBeGreaterThan(300);
  await expectIdle(page, 2);

  await scrollPage(page, 0);
  await atRest(page);
  expect(await furthestFromHome(page)).toBeLessThan(2);
});

// One known bug is too rare for these: if the physics always stopped after 7 seconds, a logo that has
// just slipped off something would stay in the air. That happened in about 1 fall in 100.
for (const size of sizes) {
  test(`every logo rests on something at ${size.width}px in 5 falls, also after a pause in the air or a turn at the top`, async ({ page }) => {
    await openStopped(page, size);
    for (let fall = 1; fall <= 5; fall++) {
      await scrollPage(page, 0);
      await page.clock.runFor(3000);
      expect(await furthestFromHome(page)).toBeLessThan(2);
      await scrollToStory(page, () => page.clock.runFor(48));
      // Like a tab that was hidden for a while: time goes on, but there are no frames.
      await page.clock.fastForward(8000);
      await page.clock.runFor(16_000);
      expect(await restingProblems(page), `fall ${fall}`).toEqual([]);

      // Up to the top and straight down again, while the logos are still on their way back.
      await scrollPage(page, 0);
      await page.clock.runFor(100);
      await scrollToStory(page, () => page.clock.runFor(48));
      await page.clock.runFor(16_000);
      expect(await restingProblems(page), `fall ${fall}, after a short visit to the top`).toEqual([]);
    }
  });
}

// The bottom of the screen can hold a logo in front of a window or a tile. It then slides out sideways.
test("a logo in front of a window that is wider than the page does not slide back and forth", async ({ page }) => {
  await openStopped(page, { width: 768, height: 1024 });
  await scrollPage(page, 150);
  // It slides to the edge of the page first, for about 5 seconds.
  await page.clock.runFor(8000);
  const places = () =>
    page.locator(falling).evaluateAll((logos) => logos.map((logo) => logo.getBoundingClientRect().x));
  const before = await places();
  for (let check = 0; check < 5; check++) {
    await page.clock.runFor(400);
    const moved = (await places()).map((x, index) => Math.abs(x - before[index]));
    expect(Math.max(...moved), "pixels sideways").toBeLessThan(40);
  }
});

test("on a phone, no logo gets stuck at the edge of the page after a short visit to the top", async ({ page }) => {
  await openStopped(page, sizes[0]);
  await scrollToStory(page, () => page.clock.runFor(48));
  for (let visit = 1; visit <= 10; visit++) {
    await page.clock.runFor(8000);
    // The logos are still on their way back to the hero when the reader leaves the top and stops.
    await scrollPage(page, 0);
    await page.clock.runFor(100);
    await scrollPage(page, 150);
    await page.clock.runFor(3000);
    await scrollToStory(page, () => page.clock.runFor(48));
    await page.clock.runFor(16_000);
    expect(await restingProblems(page), `visit ${visit}`).toEqual([]);
  }
});

test("with reduced motion, the logos stay in the hero", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "networkidle" });
  await scrollToStory(page);
  await expect(page.locator(falling)).toHaveCount(0);
  await expect(page.locator("[data-hero] [data-logo]").filter({ visible: true })).toHaveCount(6);
});

test("only in development, the console names a missing part", { tag: "@timing" }, async ({ page, baseURL }) => {
  const messages: string[] = [];
  page.on("console", (message) => messages.push(message.text()));
  page.on("pageerror", (error) => messages.push(String(error)));
  const openWithout = async (part: string, url: string) => {
    messages.length = 0;
    await page.route(url, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll(new RegExp(` ${part}(?=[\\s=>])`, "g"), " data-gone");
      await route.fulfill({ response, body });
    });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.unroute(url);
  };
  // Without letters the logos still start, which shows when to look.
  await openWithout("data-letters", `${baseURL}/`);
  await expect(page.locator(falling)).toHaveCount(6);
  expect(messages).toEqual([]);

  const site = await startSite("dev");
  try {
    // Vite logs its own lines too.
    const warnings = () => messages.filter((text) => text.startsWith("Logo physics"));
    // Once with everything in place. Vite may load the page twice the first time.
    await openWithout("nothing", `${site.url}/`);
    await expect(page.locator(falling)).toHaveCount(6);
    expect(warnings()).toEqual([]);
    for (const part of ["data-landing", "data-logo", "data-letters", "data-solid", "data-swings"]) {
      await openWithout(part, `${site.url}/`);
      await expect.poll(warnings, { message: `without ${part}` }).toEqual([expect.stringContaining(`[${part}]`)]);
    }
  } finally {
    await site.stop();
  }
});
