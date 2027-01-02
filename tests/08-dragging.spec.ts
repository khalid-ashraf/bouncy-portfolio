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

type Place = { x: number; y: number };

const distances = (before: Place[], after: Place[]) =>
  after.map(({ x, y }, index) => Math.hypot(x - before[index].x, y - before[index].y));

const furthest = (before: Place[], after: Place[]) => Math.max(...distances(before, after));

const fall = (page: Page) => scrollToStory(page, () => page.clock.runFor(48));

test("a longer page moves no logo, and all rest again after the width changes", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  await fall(page);
  await page.clock.runFor(16_000);
  const before = await places(page);
  await page.locator("main").evaluate((main) => (main.style.paddingBottom = "300px"));
  await settled(page);
  await page.clock.runFor(4000);
  expect(furthest(before, await places(page))).toBeLessThan(2);

  await page.setViewportSize({ width: 1439, height: 900 });
  await settled(page);
  await page.clock.runFor(16_000);
  const moved = distances(before, await places(page)).filter((pixels) => pixels > 40);
  expect(moved.length, "logos that fell when the window became 1px narrower").toBeLessThan(3);

  await scrollPage(page, 0);
  await page.clock.runFor(3000);
  await fall(page);
  for (const width of [1100, 768, 1440, 768, 1440, 390, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    await page.clock.runFor(200);
    await fall(page);
    await page.clock.runFor(16_000);
    expect(await restingProblems(page), `now ${width}px wide`).toEqual([]);
  }
});

test("on a phone, a page that becomes 1px narrower throws no resting logo up", async ({ page }) => {
  const heights = () =>
    page.locator(falling).evaluateAll((logos) => logos.map((logo) => new DOMMatrix(getComputedStyle(logo).transform).f));
  await openStopped(page, { width: 390, height: 844 });
  for (let time = 1; time <= 8; time++) {
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    await fall(page);
    await page.clock.runFor(9000);
    const before = await heights();
    await page.setViewportSize({ width: 389, height: 844 });
    await settled(page);
    await page.clock.runFor(200);
    const jumps = (await heights()).map((height, index) => before[index] - height);
    expect(Math.max(...jumps), `pixels up, fall ${time}`).toBeLessThan(10);
  }
});

test("a logo that is pulled hard, out of the window and through the others, stays on the page and comes to rest", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 1100 });
  await page.clock.runFor(3000);
  const [home] = await places(page);
  await page.mouse.move(home.x, home.y);
  await page.mouse.down();
  await page.mouse.move(800, 60);
  await page.clock.runFor(500);
  expect(furthest([{ x: 800, y: 60 }], (await places(page)).slice(0, 1)), "it follows the mouse").toBeLessThan(20);
  await page.mouse.up();

  const pullTo = async (...points: [number, number][]) => {
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    await fall(page);
    await page.clock.runFor(16_000);
    const [react] = await places(page);
    await page.mouse.move(react.x, react.y);
    await page.mouse.down();
    for (const [x, y] of points) {
      await page.mouse.move(x, y);
      await page.clock.runFor(600);
    }
    await page.mouse.up();
    await page.clock.runFor(16_000);
    expect(await restingProblems(page), `pulled to ${points.join(" and ")}`).toEqual([]);
  };
  for (const point of [[-3000, 500], [4000, 500], [700, 4000], [0, 0]] as const) await pullTo([...point]);

  await fall(page);
  const left = (await page.locator("[data-swings=small]").nth(2).boundingBox())!;
  const right = (await page.locator("[data-swings=small]").nth(3).boundingBox())!;
  const gap = (left.x + left.width + right.x) / 2;
  for (let tries = 0; tries < 16; tries++) await pullTo([gap, left.y - 150], [gap, right.y + 240]);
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
    expect(furthest(before, await places(page)), `fall ${fall}`).toBeLessThan(40);
  }
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a swipe that starts on a logo scrolls the page and does not grab the logo", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(falling)).toHaveCount(6);
    const [{ x, y }] = await places(page);
    await page.evaluate(() =>
      addEventListener("pointerdown", (event) => (document.body.dataset.grabbed = String(event.defaultPrevented))),
    );
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number }[]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", [{ x, y }]);
    for (let step = 1; step <= 12; step++) await touch("touchMove", [{ x, y: y - step * 10 }]);
    await touch("touchEnd", []);
    await expect(page.locator("body")).toHaveAttribute("data-grabbed", "false");
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(80);
  });
});
