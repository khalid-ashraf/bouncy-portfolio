import { expect, type Page, test } from "@playwright/test";
import { countFrames, expectIdle } from "./helpers";
import { settled } from "./kit";
import { atRest, falling, openStopped, restingProblems, scrollPage, scrollToStory } from "./logos";

const messButton = (page: Page) => page.getByRole("button", { name: "Make a mess" });

const press = (page: Page) => messButton(page).evaluate((button: HTMLButtonElement) => button.click());

const heights = (page: Page) =>
  page.locator(falling).evaluateAll((logos) => logos.map((logo) => new DOMMatrix(getComputedStyle(logo).transform).f));

const fall = (page: Page) => scrollToStory(page, () => page.clock.runFor(48));

async function rises(page: Page, passFrame: () => Promise<unknown>) {
  const before = await heights(page);
  const highest = [...before];
  for (let frame = 0; frame < 25; frame++) {
    await passFrame();
    (await heights(page)).forEach((height, index) => (highest[index] = Math.min(highest[index], height)));
  }
  return before.map((height, index) => height - highest[index]);
}

async function expectRestWithin10Seconds(page: Page, message: string) {
  await page.clock.runFor(9000);
  const frames = page.locator("html");
  const before = (await frames.getAttribute("data-frames"))!;
  await page.clock.runFor(1000);
  await expect(frames, `${message}: frames in the last second`).toHaveAttribute("data-frames", before);
  expect(await restingProblems(page), message).toEqual([]);
}

test("one click, Enter or Space throws every resting logo at least 150px up", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  await fall(page);
  const button = messButton(page);
  for (const use of [
    () => button.click(),
    () => button.press("Enter"),
    () => button.press("Space"),
    () => press(page),
    () => press(page),
  ]) {
    await page.clock.runFor(16_000);
    await use();
    const lowest = Math.min(...(await rises(page, () => page.clock.runFor(48))));
    expect(lowest, `pixels, ${use}`).toBeGreaterThanOrEqual(150);
  }
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
]) {
  test(`the logos rest again within 10 seconds of 20 quick presses at ${size.width}px, 5 times`, async ({ page }) => {
    await openStopped(page, size);
    await fall(page);
    await page.clock.runFor(16_000);
    for (let time = 1; time <= 5; time++) {
      for (let presses = 0; presses < 20; presses++) {
        await press(page);
        await page.clock.runFor(100);
      }
      await expectRestWithin10Seconds(page, `throw ${time}`);
    }
  });
}

test("a toss that is interrupted by scrolling, a drag or a new width ends well", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  await fall(page);
  const toss = async (time: number) => {
    await press(page);
    await page.clock.runFor(time);
  };
  for (let time = 1; time <= 5; time++) {
    await page.clock.runFor(16_000);
    await toss(300);
    await scrollPage(page, 0);
    await page.clock.runFor(4000);
    const homes = await page
      .locator("[data-hero] [data-logo]")
      .evaluateAll((logos) => logos.map((logo) => logo.getBoundingClientRect().y));
    (await heights(page)).forEach((height, index) => expect(Math.abs(height - homes[index])).toBeLessThan(2));

    await fall(page);
    await page.clock.runFor(16_000);
    await toss(300);
    await scrollPage(page, 100_000);
    await expectRestWithin10Seconds(page, `scrolled to the bottom ${time}`);

    await toss(150);
    const logo = (await page.locator(falling).nth(time).boundingBox())!;
    await page.mouse.move(logo.x + logo.width / 2, logo.y + logo.height / 2);
    await page.mouse.down();
    await page.clock.runFor(300);
    await page.mouse.up();
    await expectRestWithin10Seconds(page, `grabbed ${time}`);

    await toss(200);
    await page.setViewportSize({ width: time % 2 ? 1100 : 1440, height: 900 });
    await settled(page);
    await page.clock.runFor(200);
    await fall(page);
    await expectRestWithin10Seconds(page, `new width ${time}`);
  }
});

test("the button appears without moving the page, and a click on it leaves the page idle again", { tag: "@timing" }, async ({ page }) => {
  await countFrames(page);
  await page.route("**/logoPhysics*.js", async (route) => {
    await expect(page.locator("main")).toBeVisible();
    await expect(messButton(page)).toBeHidden();
    await page.evaluate(() => {
      new PerformanceObserver((list) => (document.body.dataset.shifts = String(list.getEntries().length))).observe({
        type: "layout-shift",
      });
      document.body.dataset.height = String(document.body.offsetHeight);
    });
    await route.continue();
  });
  await page.goto("/");
  await expect(messButton(page)).toBeVisible();
  expect(await page.evaluate(() => document.body.dataset.height === String(document.body.offsetHeight))).toBe(true);
  await expect(page.locator("body")).not.toHaveAttribute("data-shifts");

  await scrollToStory(page);
  await atRest(page);
  await messButton(page).click();
  expect(Math.min(...(await rises(page, () => page.waitForTimeout(48))))).toBeGreaterThanOrEqual(150);
  await atRest(page);
  expect(await restingProblems(page)).toEqual([]);
  await expectIdle(page, 2);
});

test("with reduced motion, the button cannot be seen or focused, also if that is switched on later", async ({ page }) => {
  await page.goto("/");
  await expect(messButton(page)).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(messButton(page)).toBeHidden();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("[data-mess]")).toBeHidden();
  await page.locator("[data-mess]").focus();
  await expect(page.locator("[data-mess]")).not.toBeFocused();
});
