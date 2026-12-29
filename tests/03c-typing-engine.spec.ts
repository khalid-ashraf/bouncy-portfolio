import { expect, type Page, test } from "@playwright/test";
import { countFrames, expectIdle } from "./helpers";
import {
  clickOutside,
  expectFinished,
  field,
  fixTexts,
  numbers,
  openTyping,
  option,
  restartButton,
  results,
  shownText,
  typingLetters,
  typingUrl as url,
  typingWords,
  wrong,
} from "./typing";

// The expected numbers are worked out here from the scoring rules, not read from the game's code.
test.describe("the numbers on screen", () => {
  test.beforeEach(async ({ page }) => {
    await openTyping(page);
    await option(page, "60s").click();
  });

  test("50 correct letters and then nothing: 10 WPM and 100%", async ({ page }) => {
    const text = await shownText(page);
    expect(await numbers(page)).toEqual({ wpm: undefined, accuracy: undefined, time: 60 });

    await page.keyboard.type(text.slice(0, 50));
    await page.clock.runFor(30_000);
    // 50 letters and spaces are 10 words, typed in half a minute so far.
    await expect.poll(() => numbers(page)).toEqual({ wpm: 20, accuracy: undefined, time: 30 });

    await page.clock.runFor(30_000);
    await expectFinished(page);
    expect(await results(page)).toEqual({ wpm: 10, accuracy: 100, raw: 10, best: 10, length: 60 });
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
    await expectFinished(page);
    expect(await results(page)).toMatchObject({
      wpm: Math.round(correct / 5),
      accuracy: Math.floor(((presses - 40) * 100) / presses),
      raw: Math.round(presses / 5),
      length: 60,
    });
  });

  test("the whole text in 45.5 seconds", async ({ page }) => {
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await page.clock.runFor(45_500);
    await page.keyboard.insertText(text.slice(1));
    await expectFinished(page);
    const wpm = Math.round(text.length / 5 / (45.5 / 60));
    expect(await results(page)).toEqual({ wpm, accuracy: 100, raw: wpm, best: wpm, length: 45.5 });
  });

  test("keys after the end change nothing", async ({ page }) => {
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 20));
    await page.clock.runFor(60_000);
    await expectFinished(page);
    const before = await page.locator("#root").innerHTML();

    await page.keyboard.type(text.slice(20, 60));
    await page.keyboard.press("Backspace");
    await page.clock.runFor(5_000);
    expect((await page.locator("#root").innerHTML()) === before, "the page is unchanged").toBe(true);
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
      await expectFinished(page);
      const before = await page.locator("#root").innerHTML();

      await page.keyboard.insertText(text.slice(5, 15));
      await page.clock.runFor(1_000);
      expect((await page.locator("#root").innerHTML()) === before, "the page is unchanged").toBe(true);
    });
  }

  test("a run with less than 80% accuracy is no personal best", async ({ page }) => {
    await page.keyboard.type((await shownText(page)).slice(0, 50) + wrong.repeat(20));
    await page.clock.runFor(60_000);
    await expectFinished(page);
    expect(await results(page)).toMatchObject({ accuracy: 71, best: undefined });
  });
});

test("the main thread rests while nobody types", { tag: "@timing" }, async ({ page }) => {
  await countFrames(page);
  await page.goto(url);
  await typingWords(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  await expectIdle(page, 5);
});

for (const { name, looksLike } of [
  { name: "Plain", looksLike: /^[a-z ]+$/ },
  { name: "Office", looksLike: /^(?=.*[.,])[a-z ,.']+$/ },
  { name: "Picky", looksLike: /^(?=.*[A-Z])(?=.*\d)(?=.*[.,?!:])[ -~]+$/ },
]) {
  /** The first text of the run at the start, and after each of ten restarts. */
  const starts = async (page: Page) => {
    await page.goto(url);
    await option(page, name).click();
    const found: string[] = [];
    for (let i = 0; i <= 10; i++) {
      const text = await shownText(page);
      expect(text).toMatch(looksLike);
      found.push(text.split(" ").slice(0, name === "Plain" ? 1 : 4).join(" "));
      await restartButton(page).click();
    }
    return found;
  };

  test(`${name} starts with at least three different texts in ten restarts`, async ({ page }) => {
    await fixTexts(page);
    expect(new Set(await starts(page)).size).toBeGreaterThanOrEqual(3);
  });

  // With the same random number every time, the same text would come again if nothing prevented it.
  for (const number of [0, 0.5, 0.999]) {
    test(`${name} never starts with the same text twice in a row, always picking ${number}`, async ({ page }) => {
      await fixTexts(page, number);
      const found = await starts(page);
      found.forEach((start, i) => expect(start).not.toBe(found[i + 1]));
    });
  }
}

test("typing never scrolls the page in a low window", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 330 });
  await page.goto(url);
  const text = await shownText(page);
  // While the text has the focus, the heading and the options make room for it.
  await clickOutside(page);
  const spare = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(spare, "the page is taller than the window").toBeGreaterThan(0);
  await field(page).click();

  const start = text.slice(0, 200);
  await page.keyboard.type(start);
  await expect(page.locator(".right")).toHaveCount(start.replaceAll(" ", "").length);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

for (const { width, height } of [
  { width: 360, height: 400 },
  { width: 402, height: 420 },
]) {
  test(`after a restart at ${width}px wide, the new text starts on the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    // On a slow computer, the game may take the focus only after the first click, and hide the options.
    await expect(field(page)).toBeFocused();
    const restart = restartButton(page);
    const restarts = {
      mouse: async () => {
        // Without the focus, everything shows, and Restart is further down.
        await clickOutside(page);
        await restart.scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        await restart.click();
      },
      keyboard: async () => {
        await page.keyboard.press("Tab");
        await expect(restart).toBeFocused();
        await page.keyboard.press("Enter");
      },
    };
    for (const name of ["Plain", "Office", "Picky"]) {
      await clickOutside(page);
      await option(page, name).click();
      for (const [by, startAgain] of Object.entries(restarts)) {
        const before = await shownText(page);
        await startAgain();
        await expect.poll(() => shownText(page)).not.toBe(before);
        await expect(typingLetters(page).first(), `${name}, by ${by}`).toBeInViewport({ ratio: 1 });

        await page.keyboard.type((await shownText(page))[0]);
        await expect(typingLetters(page).first()).toHaveClass("right");
        await expect(typingLetters(page).first()).toBeInViewport({ ratio: 1 });
      }
    }
  });
}
