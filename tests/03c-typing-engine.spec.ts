import { expect, type Page, test } from "@playwright/test";
import { work } from "../src/content/site";
import { countFrames, expectIdle, typingLetters } from "./helpers";

const url = work.projects.find(({ id }) => id === "typing")!.demo!;
const wrong = "#";

const shownText = async (page: Page) => (await typingLetters(page).allTextContents()).join("");
const chooseType = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

/** The numbers above the text. */
async function stats(page: Page) {
  const number = async (label: string) =>
    Number((await page.getByText(new RegExp(`^${label}:`)).textContent())!.match(/\d+/)![0]);
  return { wpm: await number("WPM"), accuracy: await number("Accuracy"), time: await number("Time") };
}

/** Opens the typing test with its clock stopped, so a test decides how much time passes. */
async function openTyping(page: Page) {
  await page.clock.install();
  await page.goto(url);
  await typingLetters(page).first().waitFor();
  await page.clock.pauseAt(Date.now() + 60_000);
}

// The expected numbers are worked out here from the scoring rules, not read from the game's code.
test.describe("the numbers on screen", () => {
  test.beforeEach(({ page }) => openTyping(page));

  test("50 correct letters and then nothing: 10 WPM and 100%", async ({ page }) => {
    const text = await shownText(page);
    expect(await stats(page)).toEqual({ wpm: 0, accuracy: 100, time: 60 });

    await page.keyboard.type(text.slice(0, 50));
    await page.clock.runFor(30_000);
    // 50 letters and spaces are 10 words, typed in half a minute so far.
    await expect.poll(() => stats(page)).toEqual({ wpm: 20, accuracy: 100, time: 30 });
    await expect(page.getByText("Test Finished")).toBeHidden();

    await page.clock.runFor(30_000);
    await expect(page.getByText("Test Finished")).toBeVisible();
    expect(await stats(page)).toEqual({ wpm: 10, accuracy: 100, time: 0 });
    await expect(page.locator("nav p")).toHaveText("Personal Best: 10 WPM");
  });

  test("a run with a corrected mistake, extra letters and a word left too early", async ({ page }) => {
    const words = (await shownText(page)).split(" ");
    let correct = 0;
    let presses = 0;
    for (let i = 0; i < 40; i += 4) {
      const [first, second, third, fourth] = words.slice(i, i + 4);
      // One mistake, taken back. The word counts.
      await page.keyboard.type(first.slice(0, -1) + wrong);
      await page.keyboard.press("Backspace");
      await page.keyboard.type(`${first.at(-1)} `);
      // Two mistakes. The word is lost, but the ones after it are not.
      await page.keyboard.type(`${second}${wrong}${wrong} `);
      await page.keyboard.type(`${third} `);
      // The space comes too early, which is a mistake.
      await page.keyboard.type(`${fourth.slice(0, -1)} `);
      correct += first.length + third.length + 2;
      presses += first.length + 2 + second.length + 3 + third.length + 1 + fourth.length;
    }
    await page.clock.runFor(60_000);
    await expect(page.getByText("Test Finished")).toBeVisible();
    expect(await stats(page)).toEqual({
      wpm: Math.round(correct / 5),
      accuracy: Math.floor(((presses - 40) * 100) / presses),
      time: 0,
    });
  });

  test("the whole text in 45.5 seconds", async ({ page }) => {
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await page.clock.runFor(45_500);
    await page.locator("textarea").fill(text);
    await expect(page.getByText("Test Finished")).toBeVisible();
    expect(await stats(page)).toEqual({ wpm: Math.round(text.length / 5 / (45.5 / 60)), accuracy: 100, time: 15 });
  });

  test("keys after the end change nothing", async ({ page }) => {
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 20));
    await page.clock.runFor(60_000);
    await expect(page.getByText("Test Finished")).toBeVisible();
    const before = { stats: await stats(page), page: await page.locator("#root").innerHTML() };

    await page.keyboard.type(text.slice(20, 60));
    await page.keyboard.press("Backspace");
    await page.clock.runFor(5_000);
    expect({ stats: await stats(page), page: await page.locator("#root").innerHTML() }).toEqual(before);
  });

  // Dictation and the emoji panel insert text without a key press.
  for (const held of [false, true]) {
    test(`text inserted after the end changes nothing, with Shift ${held ? "held" : "pressed"} before it`, async ({
      page,
    }) => {
      const text = await shownText(page);
      await page.keyboard.type(text.slice(0, 5));
      await page.clock.runFor(30_000);
      await page.keyboard.down("Shift");
      if (!held) await page.keyboard.up("Shift");
      await page.clock.runFor(30_000);
      await expect(page.getByText("Test Finished")).toBeVisible();
      const before = await page.locator("#root").innerHTML();

      await page.keyboard.insertText(text.slice(5, 15));
      await page.clock.runFor(1_000);
      expect((await page.locator("#root").innerHTML()) === before, "the page is unchanged").toBe(true);
    });
  }

  test("a run with less than 80% accuracy is no personal best", async ({ page }) => {
    await page.keyboard.type((await shownText(page)).slice(0, 50) + wrong.repeat(20));
    await page.clock.runFor(60_000);
    await expect(page.getByText("Test Finished")).toBeVisible();
    expect((await stats(page)).accuracy).toBe(71);
    await expect(page.locator("nav p")).toHaveText("Personal Best: -- WPM");
  });
});

test("the main thread rests while nobody types", { tag: "@timing" }, async ({ page }) => {
  await countFrames(page);
  await page.goto(url);
  await typingLetters(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  await expectIdle(page, 5);
});

for (const { name, looksLike } of [
  { name: "Easy", looksLike: /^[a-z ]+$/ },
  { name: "Medium", looksLike: /^(?=.*[.,])[a-z ,.']+$/ },
  { name: "Hard", looksLike: /^(?=.*[A-Z])(?=.*\d)(?=.*[.,?!:])[ -~]+$/ },
]) {
  test(`${name} starts with another text after every reset`, async ({ page }) => {
    await page.goto(url);
    await chooseType(page, name);
    const starts: string[] = [];
    for (let i = 0; i <= 10; i++) {
      const text = await shownText(page);
      expect(text).toMatch(looksLike);
      starts.push(text.split(" ").slice(0, name === "Easy" ? 1 : 4).join(" "));
      await page.getByRole("button", { name: "Reset" }).click();
    }
    starts.forEach((start, i) => expect(start).not.toBe(starts[i + 1]));
    expect(new Set(starts).size).toBeGreaterThanOrEqual(3);
  });
}

test("typing never scrolls the page in a low window", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 536 });
  await page.goto(url);
  const text = await shownText(page);
  const spare = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(spare, "the text is taller than the window").toBeGreaterThan(0);

  await page.keyboard.type(text.slice(0, 30));
  await expect(page.locator(".cursor-text .text-green-600")).toHaveCount(30);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

for (const { width, height } of [
  { width: 360, height: 640 },
  { width: 402, height: 874 },
]) {
  test(`after a restart at ${width}px wide, the new text starts on the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    const reset = page.getByRole("button", { name: "Reset" });
    const restarts = {
      mouse: () => reset.click(),
      keyboard: async () => {
        await page.keyboard.press("Tab");
        await expect(reset).toBeFocused();
        await page.keyboard.press("Enter");
      },
    };
    for (const name of ["Easy", "Medium", "Hard"]) {
      await chooseType(page, name);
      for (const [by, restart] of Object.entries(restarts)) {
        const before = await shownText(page);
        await reset.scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => window.scrollY), "Reset is further down").toBeGreaterThan(0);
        await restart();
        await expect.poll(() => shownText(page)).not.toBe(before);
        await expect(typingLetters(page).first(), `${name}, by ${by}`).toBeInViewport({ ratio: 1 });

        await page.keyboard.type((await shownText(page))[0]);
        await expect(typingLetters(page).first()).toHaveClass(/text-green/);
        await expect(typingLetters(page).first()).toBeInViewport({ ratio: 1 });
      }
    }
  });
}
