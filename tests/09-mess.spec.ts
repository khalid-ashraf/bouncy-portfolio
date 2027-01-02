import { expect, type Page, test } from "@playwright/test";
import { countFrames, expectIdle } from "./helpers";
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

test("one click, Enter or Space throws every resting logo up, also when a logo is in front of the button", async ({ page }) => {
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
    expect(lowest, `pixels, ${use}`).toBeGreaterThanOrEqual(100);
  }

  await page.clock.runFor(16_000);
  const { x, y } = (await button.boundingBox())!;
  await page.locator(falling).first().evaluate((logo, place) => (logo.style.transform = place), `translate(${x - 20}px, ${y + (await page.evaluate(() => scrollY)) - 40}px)`);
  await button.click({ timeout: 3000 });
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

test("on a phone, one press leaves no logo above the screen", async ({ page }) => {
  await openStopped(page, { width: 390, height: 844 });
  for (let time = 1; time <= 5; time++) {
    await scrollPage(page, 0);
    await page.clock.runFor(3000);
    const buttonEnd = await messButton(page).evaluate((button) => button.getBoundingClientRect().bottom);
    for (let top = 80; top < buttonEnd - 844 + 80; top += 80) {
      await scrollPage(page, top);
      await page.clock.runFor(48);
    }
    await page.clock.runFor(16_000);
    await press(page);
    await expectRestWithin10Seconds(page, `throw ${time}`);
    const highest = Math.min(...(await heights(page))) - (await page.evaluate(() => scrollY));
    expect(highest, `top of the highest logo on the screen, throw ${time}`).toBeGreaterThan(-40);
  }
});

test("a press does not throw logos that are still in the air even higher", async ({ page }) => {
  await openStopped(page, { width: 1440, height: 900 });
  await fall(page);
  for (let time = 1; time <= 5; time++) {
    await page.clock.runFor(16_000);
    await press(page);
    await page.clock.runFor(750);
    const before = await heights(page);
    await press(page);
    await page.clock.runFor(100);
    const higher = (await heights(page)).filter((height, index) => height < before[index] - 40);
    expect(higher.length, `logos that rise again, throw ${time}`).toBeLessThan(5);
  }
});

test("the button appears without moving the page, and a click on it leaves the page idle again", { tag: "@timing" }, async ({ page }) => {
  await countFrames(page);
  const tops = () =>
    page.locator("[data-mess], [data-landing]").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  let before: number[] = [];
  await page.route("**/logoPhysics*.js", async (route) => {
    await expect(page.locator("main")).toBeVisible();
    await expect(messButton(page)).toBeHidden();
    await page.evaluate(() => document.fonts.ready);
    before = await tops();
    await route.continue();
  });
  await page.goto("/");
  await expect(messButton(page)).toBeVisible();
  expect(await tops()).toEqual(before);

  await scrollToStory(page);
  await atRest(page);
  await messButton(page).click();
  expect(Math.min(...(await rises(page, () => page.waitForTimeout(48))))).toBeGreaterThanOrEqual(100);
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
