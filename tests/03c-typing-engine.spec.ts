import { expect, test } from "@playwright/test";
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

  test("a run with less than 80% accuracy is no personal best", async ({ page }) => {
    await page.keyboard.type((await shownText(page)).slice(0, 50) + wrong.repeat(20));
    await page.clock.runFor(60_000);
    await expectFinished(page);
    expect(await results(page)).toMatchObject({ accuracy: 71, best: undefined });
  });
});

// Dictation and the emoji panel insert text without a key press. Such text once got the time of an older key.
test("text without a key press, some time after Shift, starts a run of the full 15 seconds", async ({ page }) => {
  await openTyping(page);
  await page.keyboard.press("Shift");
  await page.clock.runFor(5_000);
  await page.keyboard.insertText((await shownText(page)).slice(0, 5));
  await page.clock.runFor(14_999);
  expect(await numbers(page)).toMatchObject({ time: 1, accuracy: undefined });
  await page.clock.runFor(1);
  await expectFinished(page);
  expect(await results(page)).toMatchObject({ wpm: 4, accuracy: 100, length: 15 });
});

test("the main thread rests while nobody types", { tag: "@timing" }, async ({ page }) => {
  await countFrames(page);
  await page.goto(url);
  await typingWords(page).first().waitFor();
  await page.waitForLoadState("networkidle");
  await expectIdle(page, 5);
});

test("each type starts with at least three different texts in ten restarts, and never twice in a row with the same", async ({ page }) => {
  await fixTexts(page);
  for (const { name, looksLike } of [
    { name: "Plain", looksLike: /^[a-z ]+$/ },
    { name: "Office", looksLike: /^(?=.*[.,])[a-z ,.']+$/ },
    { name: "Picky", looksLike: /^(?=.*[A-Z])(?=.*\d)(?=.*[.,?!:])[ -~]+$/ },
  ]) {
    await page.goto(url);
    await option(page, name).click();
    /** The start of the first text, and of the one after each restart. */
    const starts: string[] = [];
    for (let i = 0; i <= 10; i++) {
      const text = await shownText(page);
      expect(text).toMatch(looksLike);
      starts.push(text.split(" ").slice(0, name === "Plain" ? 1 : 4).join(" "));
      await restartButton(page).click();
    }
    expect(new Set(starts).size, name).toBeGreaterThanOrEqual(3);
    starts.forEach((start, i) => expect(start, name).not.toBe(starts[i + 1]));
  }
});

test("after a restart at 360px wide, the new text starts on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 400 });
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
