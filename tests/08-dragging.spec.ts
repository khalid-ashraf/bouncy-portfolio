import { expect, type Page, test } from "@playwright/test";
import { settled } from "./kit";
import { falling, openStopped, restingProblems, scrollPage, scrollToStory } from "./logos";

const places = (page: Page) =>
  page.locator(falling).evaluateAll((logos) =>
    logos.map((logo) => {
      const { x, y, width, height } = logo.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }),
  );

/** The furthest any logo is from where it was, in pixels. */
const furthest = (before: { x: number; y: number }[], after: { x: number; y: number }[]) =>
  Math.max(...after.map(({ x, y }, index) => Math.hypot(x - before[index].x, y - before[index].y)));

const fall = (page: Page) => scrollToStory(page, () => page.clock.runFor(48));

test("a longer page moves no logo, and all rest again after the width changes in the middle of a fall", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  await fall(page);
  await page.clock.runFor(16_000);
  const before = await places(page);
  await page.locator("main").evaluate((main) => (main.style.paddingBottom = "300px"));
  await settled(page);
  await page.clock.runFor(4000);
  expect(furthest(before, await places(page))).toBeLessThan(2);

  for (const width of [1100, 390, 1440]) {
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    await fall(page);
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    await page.clock.runFor(200);
    await fall(page);
    await page.clock.runFor(16_000);
    expect(await restingProblems(page), `now ${width}px wide`).toEqual([]);
  }
});

test("a logo that is pulled hard, out of the window and through the others, stays on the page and comes to rest", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 1100 });
  // At the top, where nothing is in the way.
  await page.clock.runFor(3000);
  const [home] = await places(page);
  await page.mouse.move(home.x, home.y);
  await page.mouse.down();
  await page.mouse.move(800, 60);
  await page.clock.runFor(500);
  expect(furthest([{ x: 800, y: 60 }], (await places(page)).slice(0, 1)), "it follows the mouse").toBeLessThan(20);
  await page.mouse.up();

  for (const [x, y] of [[-3000, 500], [4000, 500], [700, 4000], [0, 0]]) {
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    await fall(page);
    await page.clock.runFor(16_000);
    const [react] = await places(page);
    await page.mouse.move(react.x, react.y);
    await page.mouse.down();
    await page.mouse.move(x, y);
    await page.clock.runFor(500);
    await page.mouse.up();
    await page.clock.runFor(16_000);
    expect(await restingProblems(page), `pulled to ${x}, ${y}`).toEqual([]);
  }
});

test("a logo that the bottom of the screen stops in front of a headline does not slide along all of it", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  for (let fall = 1; fall <= 8; fall++) {
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    await scrollPage(page, 500);
    await page.clock.runFor(6500);
    const before = await places(page);
    await page.clock.runFor(1000);
    // One that tips over an edge can still creep a little.
    expect(furthest(before, await places(page)), `fall ${fall}`).toBeLessThan(40);
  }
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a swipe that starts on a logo scrolls the page", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(falling)).toHaveCount(6);
    const [{ x, y }] = await places(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number }[]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", [{ x, y }]);
    for (let step = 1; step <= 12; step++) await touch("touchMove", [{ x, y: y - step * 10 }]);
    await touch("touchEnd", []);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(80);
  });
});
