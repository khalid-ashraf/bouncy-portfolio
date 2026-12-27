import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { countFrames, drawnFonts, expectIdle } from "./helpers";
import {
  expectFinished,
  field,
  fixTexts,
  numbers,
  openTyping,
  option,
  restartButton,
  shownText,
  typingLetters,
  typingUrl,
  typingWords,
  wrong,
} from "./typing";

const startHint = "Start typing. The clock waits for you.";
const cancelNote = "You left, so the run is cancelled. Case adjourned.";
const typeNames = ["Plain", "Office", "Picky"];
const lime = "rgb(198, 241, 53)";

const message = (page: Page) => page.locator("footer p");
const focusHint = (page: Page) => page.getByText("Click here to type.");
const best = (page: Page) => page.locator(".best");

/** What the visitor typed so far, as the game sees it. */
const typedText = (page: Page) => field(page).inputValue();

const saved = (page: Page, name: "options" | "bests") =>
  page.evaluate((name) => JSON.parse(localStorage.getItem(`typing-test:${name}`) ?? "null"), name);

/** Types the start of the text correctly, and returns it. */
async function typeStart(page: Page, length: number) {
  const start = (await shownText(page)).slice(0, length);
  await page.keyboard.type(start);
  await expect(field(page)).toHaveValue(start);
  return start;
}

/** Clicks on the empty page, outside everything. */
const clickOutside = (page: Page) => page.mouse.click(3, 3);

async function expectCancelled(page: Page, before: string) {
  await expect(message(page)).toHaveText(cancelNote);
  expect(await shownText(page), "a new text").not.toBe(before);
  expect(await typedText(page)).toBe("");
  expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });
  expect(await saved(page, "bests")).toBeNull();
}

/** Waits until every animation that ends has ended. */
const stillness = (page: Page) =>
  page.waitForFunction(() =>
    document.getAnimations().every(
      (animation) => animation.effect!.getComputedTiming().iterations === Infinity || animation.playState === "finished",
    ),
  );

/**
 * How far the cursor is from the letter to type next, and which of the three rows it is in.
 * The place in the text comes from the field, so it does not depend on how the game draws it.
 */
const cursorPlace = (page: Page) =>
  page.evaluate(() => {
    const typed = document.querySelector<HTMLInputElement>("input[type=text]")!.value.split(" ");
    const letters = document.querySelectorAll(".text .word")[typed.length - 1].children;
    const at = typed.at(-1)!.length;
    const letter = letters[Math.min(at, letters.length - 1)].getBoundingClientRect();
    const cursor = document.querySelector(".cursor")!.getBoundingClientRect();
    const rows = document.querySelector(".rows")!.getBoundingClientRect();
    const middleOf = ({ top, height }: DOMRect) => top + height / 2;
    return {
      x: Math.round(cursor.left + cursor.width / 2 - (at < letters.length ? letter.left : letter.right)),
      y: Math.round(middleOf(cursor) - middleOf(letter)),
      row: Math.floor((middleOf(cursor) - rows.top) / (rows.height / 3)),
    };
  });

/** The cursor may be a pixel or two off, because it stands between two letters. */
async function expectCursorOnLetter(page: Page, row?: number) {
  await expect
    .poll(async () => {
      const place = await cursorPlace(page);
      const isOnLetter = Math.abs(place.x) <= 2 && Math.abs(place.y) <= 3;
      return isOnLetter && (row === undefined || place.row === row) ? "on the letter" : place;
    })
    .toBe("on the letter");
}

test.describe("the first screen", () => {
  test("is ready to type, with the default options", async ({ page }) => {
    // The game once kept its best here. It was measured with other rules.
    await page.addInitScript(() => sessionStorage.setItem("typingTestPersonalBest", "250"));
    await openTyping(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Typing test");
    await expect(best(page)).toHaveText("Best: --");
    await expect(message(page)).toHaveText(startHint);
    await expect(focusHint(page)).toBeHidden();
    await expect(option(page, "15s")).toBeChecked();
    await expect(option(page, "Office")).toBeChecked();
    await expect(page.getByRole("radio")).toHaveCount(6);
    expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });
    await expect(page.locator(".cursor")).toHaveCSS("background-color", lime);
    await expect(page.locator(".cursor")).toHaveCSS("animation-name", "blink");
    await expectCursorOnLetter(page, 0);

    // Nothing needs a click first.
    await typeStart(page, 1);
    await expect(typingLetters(page).first()).toHaveClass("right");
    await expect(message(page)).toHaveText("");
    await expect(page.locator(".cursor")).toHaveCSS("animation-name", "none");
  });

  test("Tab goes from the options to the text, and then to Restart", async ({ page }) => {
    await openTyping(page);
    const stops = [option(page, "15s"), option(page, "Office"), field(page), restartButton(page)];
    await expect(field(page)).toBeFocused();
    for (const stop of stops.slice(0, 2).reverse()) {
      await page.keyboard.press("Shift+Tab");
      await expect(stop).toBeFocused();
    }
    for (const stop of stops.slice(1)) {
      await page.keyboard.press("Tab");
      await expect(stop).toBeFocused();
    }
  });
});

test.describe("the look", () => {
  test("follows the site", async ({ page }) => {
    await openTyping(page);
    await typeStart(page, 1);
    await page.keyboard.type(wrong);

    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    const box = page.locator(".box");
    await expect(box).toHaveCSS("background-color", "rgb(17, 17, 17)");
    await expect(box).toHaveCSS("border", "1px solid rgba(255, 255, 255, 0.14)");
    await expect(box).toHaveCSS("border-radius", "16px");
    await expect(typingLetters(page).nth(0)).toHaveCSS("color", "rgb(245, 245, 245)");
    await expect(typingLetters(page).nth(1)).toHaveCSS("text-decoration-line", "underline");
    await expect(typingLetters(page).nth(2)).toHaveCSS("color", "rgb(163, 163, 163)");
    await expect(page.locator(".numbers")).toHaveCSS("font-variant-numeric", "tabular-nums");

    await expect(option(page, "15s")).toHaveCSS("background-color", lime);
    await expect(page.getByText("15s", { exact: true }).first()).toHaveCSS("color", "rgb(0, 0, 0)");
    for (const control of [option(page, "30s"), restartButton(page)]) {
      await expect(control).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(control).toHaveCSS("border", "1px solid rgba(255, 255, 255, 0.14)");
    }
    for (const control of [...(await page.getByRole("radio").all()), restartButton(page)]) {
      expect((await control.boundingBox())!.height).toBe(44);
      await expect(control).toHaveCSS("border-radius", "10px");
    }

    await page.evaluate(() => document.fonts.ready);
    const fontOf = async (selector: string) => (await drawnFonts(page, page.locator(selector).first()))[0];
    expect(await fontOf("h1")).toEqual({
      familyName: expect.stringMatching(/^Bricolage Grotesque/),
      isCustomFont: true,
    });
    for (const selector of [".word > *", ".numbers", ".choices span", "footer button"]) {
      expect(await fontOf(selector), selector).toEqual({
        familyName: expect.stringMatching(/^Inter/),
        isCustomFont: true,
      });
    }
  });

  test("every control has the focus ring of the site", async ({ page }) => {
    await openTyping(page);
    const ring = async (control: ReturnType<typeof option>) => {
      await expect(control).toBeFocused();
      await expect(control).toHaveCSS("outline-color", lime);
      await expect(control).toHaveCSS("outline-width", "2px");
      await expect(control).toHaveCSS("outline-style", "solid");
      await expect(control).toHaveCSS("outline-offset", "2px");
    };
    await page.keyboard.press("Tab");
    await ring(restartButton(page));
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await ring(option(page, "Office"));
    await page.keyboard.press("Shift+Tab");
    await ring(option(page, "15s"));
  });

  test("is the same without the theme of the site, except for the fonts", async ({ page }) => {
    const colours = () =>
      page.evaluate(() =>
        ["body", ".box", ".text", ".time", "footer p", "input:checked", "input:checked + span", "button"].map((selector) => {
          const { color, backgroundColor, borderTopColor } = getComputedStyle(document.querySelector(selector)!);
          return { selector, color, backgroundColor, borderTopColor };
        }),
      );
    await page.goto(typingUrl);
    const withTheme = await colours();
    await page.route("**/theme.css", (route) => route.abort());
    await page.reload();
    expect(await colours()).toEqual(withTheme);
  });

  test("all text has enough contrast, also in the faded options, and nothing is blue or green", async ({ page }) => {
    await openTyping(page);
    /** Finds the text with too little contrast, and every blue or green colour, except for the lime. */
    const problems = () =>
      page.evaluate((lime) => {
        type Colour = [number, number, number, number];
        const parse = (text: string): Colour => {
          const [r, g, b, a = 1] = text.match(/[\d.]+/g)!.map(Number);
          return [r, g, b, a];
        };
        const over = ([r, g, b, a]: Colour, below: Colour, opacity = 1): Colour => {
          const mix = (top: number, bottom: number) => top * a * opacity + bottom * (1 - a * opacity);
          return [mix(r, below[0]), mix(g, below[1]), mix(b, below[2]), 1];
        };
        const light = (colour: Colour) => {
          const [r, g, b] = colour.map((value) => {
            const part = value / 255;
            return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const black: Colour = [0, 0, 0, 1];
        const found: string[] = [];
        for (const el of document.querySelectorAll("body *:not(script)")) {
          const style = getComputedStyle(el);
          for (const property of ["color", "backgroundColor", "borderTopColor", "textDecorationColor"] as const) {
            const [r, g, b, a] = parse(style[property]);
            const isHidden = property === "borderTopColor" && style.borderTopWidth === "0px";
            if (a === 0 || isHidden || style[property] === lime) continue;
            if (b > r + 10 || g > r + 10) found.push(`${el.className || el.tagName}: ${property} ${style[property]}`);
          }
          const text = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim());
          if (!text || el.tagName === "LEGEND") continue;
          // The options fade as a whole, with the text and the box around it.
          const opacity = Number(getComputedStyle(el.closest(".options") ?? el).opacity);
          const fade = (colour: Colour) => over(colour, black, opacity);
          const input = el.previousElementSibling?.matches("input") ? el.previousElementSibling : null;
          let below = el.closest(".box") && !el.matches(".unfocused") ? parse("rgb(17, 17, 17)") : black;
          if (input) below = over(parse(getComputedStyle(input).backgroundColor), below);
          const [first, second] = [light(fade(over(parse(style.color), below))), light(fade(below))];
          const contrast = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
          if (contrast < 4.5) found.push(`${el.textContent}: ${contrast.toFixed(2)}`);
        }
        return found;
      }, lime);

    expect(await problems(), "first screen").toEqual([]);
    await typeStart(page, 1);
    await page.keyboard.type(`${wrong} ab`);
    await stillness(page);
    await expect(page.locator(".options")).toHaveCSS("opacity", "0.6");
    expect(await problems(), "typing").toEqual([]);
    await clickOutside(page);
    await expect(message(page)).toHaveText(cancelNote);
    await stillness(page);
    expect(await problems(), "cancelled").toEqual([]);
    await field(page).click();
    await typeStart(page, 5);
    await page.clock.runFor(15_000);
    await expectFinished(page);
    expect(await problems(), "finished").toEqual([]);
  });

  test("axe finds nothing serious on any screen", async ({ page }) => {
    await page.goto(typingUrl);
    const serious = async () => {
      await stillness(page);
      const { violations } = await new AxeBuilder({ page }).analyze();
      return violations.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id }) => id);
    };
    expect(await serious(), "first screen").toEqual([]);
    await typeStart(page, 5);
    await page.keyboard.type(wrong);
    expect(await serious(), "typing").toEqual([]);
    await clickOutside(page);
    await expect(message(page)).toHaveText(cancelNote);
    expect(await serious(), "cancelled").toEqual([]);
    await field(page).click();
    await page.keyboard.insertText(await shownText(page));
    await expectFinished(page);
    expect(await serious(), "finished").toEqual([]);
  });
});

test.describe("the layout", () => {
  for (const { width, height } of [
    { width: 960, height: 536 },
    { width: 360, height: 640 },
  ]) {
    test(`at ${width}x${height}, everything fits and nothing moves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      const layout = async () => {
        await stillness(page);
        const { scrollWidth, scrollHeight, scrollY } = await page.evaluate(() => {
          const { scrollWidth, scrollHeight } = document.documentElement;
          return { scrollWidth, scrollHeight, scrollY: window.scrollY };
        });
        expect({ scrollWidth, scrollHeight, scrollY }).toEqual({ scrollWidth: width, scrollHeight: height, scrollY: 0 });
        const boxes = [];
        for (const selector of ["h1", ".choices >> nth=0", ".choices >> nth=1", ".time", ".box", "footer button"]) {
          await expect(page.locator(selector)).toBeInViewport({ ratio: 1 });
          boxes.push((await page.locator(selector).boundingBox())!);
        }
        return boxes;
      };
      const first = await layout();
      const expectSame = async (when: string) => {
        (await layout()).forEach((box, i) => {
          for (const side of ["x", "y", "width", "height"] as const) {
            expect(Math.abs(box[side] - first[i][side]), `${when}: ${side} of ${i}`).toBeLessThanOrEqual(1);
          }
        });
      };
      await typeStart(page, 1);
      await expectSame("first key");
      await page.keyboard.type((await shownText(page)).slice(1, 120) + wrong.repeat(3));
      await expectSame("after some rows");
      await page.clock.runFor(3000);
      expect((await numbers(page)).wpm).toBeGreaterThan(0);
      await expectSame("with the speed");
      await page.keyboard.press("Tab");
      await expect(focusHint(page)).toBeVisible();
      await expectSame("on Restart");
      await page.keyboard.press("Shift+Tab");
      await page.clock.runFor(12_000);
      await expectFinished(page);
      await expectSame("finished");
      await restartButton(page).click();
      await typeStart(page, 1);
      await clickOutside(page);
      await expect(message(page)).toHaveText(cancelNote);
      await expectSame("cancelled");
    });
  }

  // Each run has other texts, and together they have all of these.
  const hardWords = {
    Plain: ["tomorrow", "together", "evening", "another"],
    Office: ["improvements,", "description,", "committee.", "connection.", "dashboard."],
    Picky: ["unsubscribe.", "exclamation", "marks!!!", "Final-v7", "environments:", "paragraphs"],
  };
  for (const width of [360, 402, 768, 960, 1440]) {
    test(`no word breaks and nothing is cut off at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 874 });
      await fixTexts(page);
      await page.goto(typingUrl);
      await page.evaluate(() => document.fonts.ready);
      await option(page, "60s").click();
      for (const name of typeNames) {
        await option(page, name).click();
        await expect(option(page, name)).toBeChecked();
        const seen = new Set<string>();
        for (let i = 0; i < 6; i++) {
          for (const word of (await shownText(page)).split(" ")) seen.add(word);
          const problems = await page.evaluate(() => {
            const problems: string[] = [];
            const rows = document.querySelector(".rows")!.getBoundingClientRect();
            for (const word of document.querySelectorAll(".word")) {
              const letters = [...word.children].map((letter) => letter.getBoundingClientRect());
              if (new Set(letters.map(({ top }) => Math.round(top))).size > 1) problems.push(`broken: ${word.textContent}`);
              if (letters.some(({ left, right }) => left < rows.left || right > rows.right)) {
                problems.push(`outside the box: ${word.textContent}`);
              }
            }
            if (document.documentElement.scrollWidth !== innerWidth) problems.push("sideways scrolling");
            for (const el of document.querySelectorAll("h1, .best, .choices label, .numbers, footer p, button")) {
              const { left, right } = el.getBoundingClientRect();
              if (left < 0 || right > innerWidth || el.scrollWidth > el.clientWidth) problems.push(`cut off: ${el.textContent}`);
            }
            return problems;
          });
          expect(problems).toEqual([]);
          await restartButton(page).click();
        }
        for (const word of hardWords[name as keyof typeof hardWords].filter((word) => !seen.has(word))) {
          throw new Error(`"${word}" was not in any of the texts`);
        }
      }
    });
  }

  test("the longest numbers and messages fit at 360px", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.addInitScript(() => localStorage.setItem("typing-test:bests", '{"60-office":999}'));
    await openTyping(page);
    await option(page, "60s").click();
    await expect(best(page)).toHaveText("Best: 999 WPM");
    const heading = (await page.locator("h1").boundingBox())!;
    expect((await best(page).boundingBox())!.y, "on the same row as the heading").toBeLessThan(heading.y + heading.height);
    const endOf = async (text: RegExp | string) => {
      const { x, width } = (await page.locator(".numbers").getByText(text).boundingBox())!;
      return x + width;
    };
    await page.keyboard.type((await shownText(page)).slice(0, 80));
    await turnCapsLock(page, true);
    await page.clock.runFor(1000);
    expect(await numbers(page)).toMatchObject({ time: 59, wpm: 960 });
    expect(await endOf(/WPM/)).toBeLessThan((await page.locator(".caps-lock").boundingBox())!.x);
    expect(await endOf("Caps Lock is on.")).toBeLessThanOrEqual(340);

    await page.keyboard.insertText((await shownText(page)).slice(80, 700));
    await page.clock.runFor(60_000);
    await expectFinished(page);
    expect(await numbers(page)).toMatchObject({ time: 0, wpm: 140, accuracy: 100 });
    expect(await endOf("% accuracy")).toBeLessThanOrEqual(340);
  });

  for (const width of [360, 390, 402]) {
    test(`the note about a cancelled run leaves no word alone on a line at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 874 });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      const place = async () => ({
        note: await message(page).boundingBox(),
        restart: await restartButton(page).boundingBox(),
      });
      const before = await place();
      await typeStart(page, 1);
      await clickOutside(page);
      await expect(message(page)).toHaveText(cancelNote);
      const lines = await message(page).evaluate((el) => {
        const note = el.firstChild!;
        const lines = new Map<number, string>();
        for (const { 0: word, index } of note.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(note, index);
          range.setEnd(note, index + word.length);
          const { top } = range.getBoundingClientRect();
          lines.set(top, [lines.get(top), word].filter(Boolean).join(" "));
        }
        return [...lines.values()];
      });
      expect(lines).toEqual(["You left, so the run is cancelled.", "Case adjourned."]);
      expect(await place(), "nothing moves").toEqual(before);
    });
  }

  // A visitor can add any letters to a word, so these tests do not depend on the text that was picked.
  test("a row never ends inside a word", async ({ page }) => {
    await page.goto(typingUrl);
    const [first, second] = (await shownText(page)).split(" ");
    const word = `${second}-x/x?x-x`;
    await page.keyboard.type(`${first} ${word}`);
    await expect(typingWords(page).nth(1)).toHaveText(word);

    // Makes the text narrower in small steps, until the word no longer fits after the first one.
    const seen = await page.locator(".text").evaluate((text) => {
      const [first, word] = [...text.querySelectorAll(".word")].map((word) => [...word.children]);
      const top = (letter: Element) => letter.getBoundingClientRect().top;
      const row = word.at(-1)!.getBoundingClientRect().right - first[0].getBoundingClientRect().left;
      const seen: string[] = [];
      for (let width = Math.ceil(row) + 2; seen.at(-1) !== "next row" && width > 0; width -= 2) {
        (text as HTMLElement).style.width = `${width}px`;
        const tops = new Set(word.map(top));
        const now = tops.size > 1 ? "broken" : tops.has(top(first[0])) ? "same row" : "next row";
        if (now !== seen.at(-1)) seen.push(now);
      }
      return seen;
    });
    expect(seen).toEqual(["same row", "next row"]);
  });

  for (const width of [360, 402, 960]) {
    test(`a word longer than a row stays inside the box at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 874 });
      await openTyping(page);
      const [first, second] = (await shownText(page)).split(" ");
      const long = [first + "x".repeat(100), second + "-x".repeat(50)];
      await page.keyboard.type(long.join(" "));
      await expect(typingWords(page).nth(1)).toHaveText(long[1]);
      await expectCursorOnLetter(page, 1);

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const { rows, outside } = await page.locator(".rows").evaluate((el) => {
        const box = el.getBoundingClientRect();
        const letters = [...el.querySelectorAll(".word > *")].map((letter) => letter.getBoundingClientRect());
        return {
          rows: new Set(letters.slice(0, 100).map(({ top }) => top)).size,
          outside: letters.filter(({ left, right }) => left < box.left || right > box.right).length,
        };
      });
      expect(rows, "the word takes several rows").toBeGreaterThan(1);
      expect(outside, "letters outside the box").toBe(0);
    });
  }
});

test.describe("the cursor", () => {
  /** How many letters and spaces come before the row with this number, counted from 0. */
  const lettersBefore = (page: Page, row: number) =>
    page.evaluate((row) => {
      const words = [...document.querySelectorAll(".word")];
      const tops = [...new Set(words.map((word) => word.getBoundingClientRect().top))];
      const at = words.findIndex((word) => word.getBoundingClientRect().top === tops[row]);
      return words.slice(0, at).reduce((sum, word) => sum + word.children.length + 1, 0);
    }, row);

  test("is on the next letter in every row, and the current row is the middle one from the second on", async ({ page }) => {
    await page.setViewportSize({ width: 402, height: 874 });
    await openTyping(page);
    await page.evaluate(() => document.fonts.ready);
    const text = await shownText(page);
    let typed = 0;
    /** Types up to the first letter of the row with this number, counted from 0. */
    const typeToRow = async (row: number) => {
      const letters = await lettersBefore(page, row);
      await page.keyboard.type(text.slice(typed, letters - 1));
      await expectCursorOnLetter(page, row === 1 ? 0 : 1);
      await page.keyboard.type(text[letters - 1]);
      typed = letters;
      await expectCursorOnLetter(page, 1);
    };
    await expectCursorOnLetter(page, 0);
    for (const row of [1, 2, 3]) await typeToRow(row);

    // An extra letter in the word before, and then all the way back over the start of the row.
    await page.keyboard.type(`${wrong} `);
    await page.keyboard.press("Backspace");
    await expectCursorOnLetter(page, 1);
    await page.keyboard.press("Backspace");
    await expectCursorOnLetter(page, 1);
  });

  test("goes back a row with Backspace", async ({ page }) => {
    await page.setViewportSize({ width: 402, height: 874 });
    await openTyping(page);
    const words = (await shownText(page)).split(" ");
    // Every word is wrong, so Backspace can go back over all of them.
    const letters = words.slice(0, 12).map((word) => word.slice(0, -1) + wrong).join(" ");
    await page.keyboard.type(letters);
    await expectCursorOnLetter(page, 1);
    for (let i = 0; i < letters.length; i++) await page.keyboard.press("Backspace");
    expect(await typedText(page)).toBe("");
    await expectCursorOnLetter(page, 0);
  });

  test("stays on its letter when the window changes and the phone turns", async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 536 });
    await openTyping(page);
    await typeStart(page, 150);
    await expectCursorOnLetter(page, 1);
    for (const [width, height] of [[402, 874], [874, 402], [360, 640], [1440, 900], [641, 700], [639, 700]]) {
      await page.setViewportSize({ width, height });
      await expectCursorOnLetter(page, 1);
    }
  });

  test("stays on its letter when the fonts arrive late, or never", async ({ page }) => {
    let deliver = () => {};
    const isLate = new Promise<void>((done) => (deliver = done));
    await page.route("**/*.woff2", async (route) => {
      await isLate;
      await route.continue();
    });
    await page.setViewportSize({ width: 402, height: 874 });
    await openTyping(page);
    await typeStart(page, 90);
    await expectCursorOnLetter(page, 1);
    const box = async () => (await page.locator(".box").boundingBox())!;
    const before = await box();
    const widthOf = () => typingWords(page).nth(2).evaluate((el) => el.getBoundingClientRect().width);
    const width = await widthOf();

    deliver();
    await expect.poll(widthOf, "the other font is in use").not.toBe(width);
    await expectCursorOnLetter(page, 1);
    const after = await box();
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(1);
    }
  });

  test("at the end of the text, its row is still the middle one of three", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    const before = (await page.locator(".box").boundingBox())!.height;
    await page.keyboard.insertText(text.slice(0, -1));
    await expectCursorOnLetter(page, 1);
    expect((await page.locator(".box").boundingBox())!.height).toBe(before);
    await page.keyboard.type(text.at(-1)!);
    await expectFinished(page);
    await expect(page.locator(".cursor")).toBeHidden();
    expect((await page.locator(".box").boundingBox())!.height).toBe(before);
  });

  test("glides, and the rows slide", async ({ page }) => {
    await openTyping(page);
    await expect(page.locator(".cursor")).toHaveCSS("transition-property", "translate");
    await expect(page.locator(".cursor")).toHaveCSS("transition-duration", "0.1s");
    await expect(page.locator(".text")).toHaveCSS("transition-duration", "0.2s");
  });

  for (const width of [402, 1440]) {
    test(`stays on the middle line while the rows slide at ${width}px`, { tag: "@timing" }, async ({ page }) => {
      await page.setViewportSize({ width, height: 874 });
      await fixTexts(page);
      await page.goto(typingUrl);
      await page.evaluate(() => document.fonts.ready);
      // Every word is wrong, so Backspace can go back over all of them.
      const text = (await shownText(page)).replace(/\S(?= )/g, wrong);
      const start = await lettersBefore(page, 1);
      const end = (await lettersBefore(page, 3)) + 3;
      await page.keyboard.insertText(text.slice(0, start));
      await expectCursorOnLetter(page, 1);
      await stillness(page);

      /** Watches every frame until the rows stand still again. */
      const watch = async (type: () => Promise<void>) => {
        const frames = await page.evaluateHandle(() => {
          const frames: { cursor: number; text: number }[] = [];
          const middleOf = (selector: string) => {
            const { top, height } = document.querySelector(selector)!.getBoundingClientRect();
            return top + height / 2;
          };
          const look = () => {
            const rows = middleOf(".rows");
            frames.push({ cursor: middleOf(".cursor") - rows, text: middleOf(".text") - rows });
            requestAnimationFrame(look);
          };
          look();
          return frames;
        });
        await type();
        await stillness(page);
        const seen = await frames.jsonValue();
        // Two rows, and several frames of each slide.
        expect(new Set(seen.map(({ text }) => text)).size, "the rows slide").toBeGreaterThan(8);
        const distances = seen.map(({ cursor }) => Math.abs(cursor));
        expect(Math.max(...distances), "pixels from the middle line").toBeLessThanOrEqual(1);
      };
      // Quickly, so that the next letters come during a slide.
      await watch(() => page.keyboard.type(text.slice(start, end), { delay: 25 }));
      await expectCursorOnLetter(page, 1);
      await watch(async () => {
        for (let i = start; i < end; i++) await page.keyboard.press("Backspace", { delay: 25 });
      });
      await expectCursorOnLetter(page, 1);
      expect(await typedText(page)).toBe(text.slice(0, start));
    });
  }

  test("with reduced motion, it is steady, and everything jumps", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTyping(page);
    await expect(page.locator(".cursor")).toHaveCSS("animation-name", "none");
    for (const selector of [".cursor", ".text", ".options"]) {
      await expect(page.locator(selector)).toHaveCSS("transition-duration", "0s");
    }
    await typeStart(page, 100);
    // At once, without waiting.
    expect(await cursorPlace(page)).toMatchObject({ row: 1 });
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });

  test("blinks only while the text waits for the first letter", async ({ page }) => {
    await openTyping(page);
    const cursor = page.locator(".cursor");
    await expect(cursor).toHaveCSS("animation-name", "blink");
    await clickOutside(page);
    await expect(cursor).toHaveCSS("animation-name", "none");
    await field(page).click();
    await expect(cursor).toHaveCSS("animation-name", "blink");
    await typeStart(page, 1);
    await expect(cursor).toHaveCSS("animation-name", "none");
  });
});

test.describe("the clock", () => {
  test("the speed shows once a second has passed, and changes once a second", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 10));
    await page.clock.runFor(999);
    expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });
    await page.clock.runFor(1);
    // 10 letters and spaces are two words, but the last word may be half typed. It is right so far.
    await expect.poll(() => numbers(page)).toEqual({ time: 14, wpm: 120, accuracy: undefined });
    await page.keyboard.type(text.slice(10, 20));
    await page.clock.runFor(999);
    expect(await numbers(page)).toEqual({ time: 14, wpm: 120, accuracy: undefined });
    await page.clock.runFor(1);
    await expect.poll(() => numbers(page)).toEqual({ time: 13, wpm: 120, accuracy: undefined });

    const speed = page.getByText(/\d+ WPM$/).last();
    const { x } = (await speed.boundingBox())!;
    await page.clock.runFor(4000);
    await expect.poll(async () => (await numbers(page)).time).toBe(9);
    expect((await speed.boundingBox())!.x, "it stays in place when the time gets shorter").toBe(x);
  });

  for (const seconds of [15, 30, 60]) {
    test(`a run of ${seconds} seconds ends on time`, async ({ page }) => {
      await openTyping(page);
      await option(page, `${seconds}s`).click();
      await typeStart(page, 5);
      await page.clock.runFor(seconds * 1000 - 1);
      expect(await numbers(page)).toMatchObject({ time: 1, accuracy: undefined });
      await page.clock.runFor(1);
      await expectFinished(page);
      expect(await numbers(page)).toEqual({ time: 0, wpm: 60 / seconds, accuracy: 100 });
    });
  }

  test("a run in real time shows the numbers and ends", { tag: "@timing" }, async ({ page }) => {
    test.setTimeout(40_000);
    await page.goto(typingUrl);
    await expect(page.locator(".word").first()).toBeVisible();
    const text = await shownText(page);
    const start = Date.now();
    await page.keyboard.type(text.slice(0, 60), { delay: 100 });
    await expect(page.locator(".numbers")).toHaveText(/^[789]s *\d+ WPM$/);
    await expect(page.getByText("% accuracy")).toBeVisible({ timeout: 15_000 });
    const passed = Date.now() - start;
    expect(passed).toBeGreaterThan(14_900);
    expect(passed).toBeLessThan(16_000);
    // 60 letters and spaces in a quarter of a minute. A half-typed last word counts.
    expect(await numbers(page)).toEqual({ time: 0, wpm: 48, accuracy: 100 });
    await expect(best(page)).toHaveText("Best: 48 WPM");
  });
});

test.describe("the options", () => {
  test("are remembered, and each change brings a new text", async ({ page }) => {
    await openTyping(page);
    let text = await shownText(page);
    for (const name of ["30s", "Picky"]) {
      await option(page, name).click();
      await expect(option(page, name)).toBeChecked();
      expect(await shownText(page)).not.toBe(text);
      await expect(field(page)).toBeFocused();
      text = await shownText(page);
    }
    expect(await numbers(page)).toMatchObject({ time: 30 });
    await page.reload();
    await expect(option(page, "30s")).toBeChecked();
    await expect(option(page, "Picky")).toBeChecked();
    expect(await numbers(page)).toMatchObject({ time: 30 });
    expect(await shownText(page)).toMatch(/[A-Z]/);
  });

  test("fade while typing", async ({ page }) => {
    await openTyping(page);
    const options = page.locator(".options");
    await expect(options).toHaveCSS("opacity", "1");
    await typeStart(page, 1);
    await expect(options).toHaveCSS("opacity", "0.6");
    await page.clock.runFor(15_000);
    await expectFinished(page);
    await expect(options).toHaveCSS("opacity", "1");
  });

  test("another one during a run starts over without the note", async ({ page }) => {
    await openTyping(page);
    for (const name of ["Plain", "60s"]) {
      const before = await shownText(page);
      await typeStart(page, 12);
      await page.clock.runFor(2000);
      await option(page, name).click();
      await expect(message(page)).toHaveText(startHint);
      expect(await shownText(page)).not.toBe(before);
      expect(await typedText(page)).toBe("");
      await expect(field(page)).toBeFocused();
      await expect(page.locator(".options")).toHaveCSS("opacity", "1");
    }
    expect(await saved(page, "bests")).toBeNull();
  });

  test("the chosen one during a run changes nothing", async ({ page }) => {
    await openTyping(page);
    const start = await typeStart(page, 12);
    await option(page, "Office").click();
    await expect(field(page)).toBeFocused();
    expect(await typedText(page)).toBe(start);
    await page.keyboard.press("Tab");
    await option(page, "15s").click();
    await expect(field(page)).toBeFocused();
    expect(await typedText(page)).toBe(start);
  });

  test("pressing on one and letting go somewhere else changes nothing", async ({ page }) => {
    await openTyping(page);
    const start = await typeStart(page, 5);
    await option(page, "60s").hover();
    await page.mouse.down();
    await page.mouse.move(3, 3);
    await page.mouse.up();
    await expect(option(page, "15s")).toBeChecked();
    await expect(field(page)).toBeFocused();
    expect(await typedText(page)).toBe(start);
  });

  test("the arrow keys choose, and the focus stays on the options", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.press("Shift+Tab");
    await expect(option(page, "Office")).toBeFocused();
    await expect(focusHint(page)).toBeVisible();
    for (const name of ["Picky", "Plain", "Office"]) {
      const before = await shownText(page);
      await page.keyboard.press("ArrowRight");
      await expect(option(page, name)).toBeChecked();
      await expect(option(page, name)).toBeFocused();
      expect(await shownText(page)).not.toBe(before);
    }
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowDown");
    await expect(option(page, "30s")).toBeFocused();
    await expect(option(page, "30s")).toBeChecked();
    expect(await saved(page, "options")).toEqual({ seconds: 30, type: "office" });
  });
});

test.describe("leaving", () => {
  test("a click outside before a run asks for a click, and loses nothing", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await clickOutside(page);
    await expect(focusHint(page)).toBeVisible();
    await expect(message(page)).toHaveText(startHint);
    await page.keyboard.type(text.slice(0, 3));
    expect(await typedText(page)).toBe("");
    // The words themselves can be clicked too.
    const { x, y, width, height } = (await focusHint(page).boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(focusHint(page)).toBeHidden();
    expect(await shownText(page)).toBe(text);
    await typeStart(page, 3);
  });

  test("a click outside during a run cancels it, and the note stays until the next letter", async ({ page }) => {
    await openTyping(page);
    const before = await shownText(page);
    await typeStart(page, 30);
    await page.clock.runFor(3000);
    await clickOutside(page);
    await expectCancelled(page, before);
    await expect(focusHint(page)).toBeVisible();
    await page.clock.runFor(60_000);
    await expectCancelled(page, before);

    await field(page).click();
    await expect(focusHint(page)).toBeHidden();
    await expect(message(page)).toHaveText(cancelNote);
    // A space does not start the run.
    await page.keyboard.press("Space");
    await expect(message(page)).toHaveText(cancelNote);
    await typeStart(page, 1);
    await expect(message(page)).toHaveText("");
  });

  /** Opens another tab in front of the page. The browser then takes the focus away, as for a visitor. */
  async function switchTab(page: Page, context: BrowserContext) {
    const cdp = await context.newCDPSession(page);
    // Playwright makes every page believe that it has the focus.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const other = await context.newPage();
    await other.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
  }

  test("another tab during a run cancels it", { tag: "@timing" }, async ({ page, context }) => {
    await openTyping(page);
    const before = await shownText(page);
    await typeStart(page, 30);
    await switchTab(page, context);
    await expectCancelled(page, before);
    await expect(focusHint(page)).toBeVisible();
    await page.bringToFront();
    await expect(focusHint(page)).toBeHidden();
    await expect(message(page)).toHaveText(cancelNote);
  });

  test("a hidden page cancels the run, also when the focus stays", async ({ page }) => {
    await openTyping(page);
    const before = await shownText(page);
    await typeStart(page, 30);
    const setHidden = (hidden: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await setHidden(false);
    expect(await shownText(page), "becoming visible is not leaving").toBe(before);
    await setHidden(true);
    await expectCancelled(page, before);
  });

  test("Restart is not leaving, and the clock runs on", async ({ page }) => {
    await openTyping(page);
    const start = await typeStart(page, 10);
    await page.keyboard.press("Tab");
    await expect(restartButton(page)).toBeFocused();
    await expect(focusHint(page)).toBeVisible();
    await page.clock.runFor(5000);
    await expect.poll(async () => (await numbers(page)).time).toBe(10);
    await page.keyboard.press("Shift+Tab");
    await expect(field(page)).toBeFocused();
    expect(await typedText(page)).toBe(start);
    await page.keyboard.press("Tab");
    await page.clock.runFor(10_000);
    await expectFinished(page);
    await expect(message(page)).toHaveText("");
  });

  test("from Restart to anything but the text is leaving", async ({ page }) => {
    await openTyping(page);
    const before = await shownText(page);
    await typeStart(page, 10);
    await page.keyboard.press("Tab");
    await clickOutside(page);
    await expectCancelled(page, before);
  });

  test("from the text back to the options is leaving", async ({ page }) => {
    await openTyping(page);
    const before = await shownText(page);
    await typeStart(page, 10);
    await page.keyboard.press("Shift+Tab");
    await expectCancelled(page, before);
    await expect(option(page, "Office")).toBeFocused();
  });

  test("clicking, dragging and right-clicking in the text box is not leaving", async ({ page }) => {
    await openTyping(page);
    const start = await typeStart(page, 20);
    const box = async () => (await page.locator(".box").boundingBox())!;
    // The border is part of the box too. Zoomed out to 50%, the browser draws it two pixels wide.
    for (const border of [1, 2]) {
      await page.addStyleTag({ content: `.box { border-width: ${border}px !important; }` });
      const { x, y, width, height } = await box();
      const [left, middle, right] = [Math.round(x), Math.round(x + width / 2), Math.round(x + width) - 1];
      const [top, centre, bottom] = [Math.round(y), Math.round(y + height / 2), Math.round(y + height) - 1];
      for (const [atX, atY] of [
        [left, centre], [right, centre], [middle, top], [middle, bottom],
        [left, top], [right, top], [left, bottom], [right, bottom],
      ]) {
        await page.mouse.click(atX, atY);
        expect(await typedText(page), `a border of ${border}px, after a click at ${atX}, ${atY}`).toBe(start);
      }
    }
    const { x, y, width, height } = await box();
    await page.mouse.click(x + 10, y + 10);
    await page.mouse.click(x + width - 5, y + height - 5);
    await page.mouse.dblclick(x + width / 2, y + height / 2);
    await page.mouse.move(x + 30, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width - 30, y + height / 2, { steps: 5 });
    await page.mouse.up();
    await page.mouse.click(x + width / 2, y + 20, { button: "right" });
    await expect(field(page)).toBeFocused();
    expect(await typedText(page)).toBe(start);
    const next = (await shownText(page))[20];
    await page.keyboard.type(next);
    expect(await typedText(page), "typing goes on at the end").toBe(start + next);
  });

  /** Moves the clock past the end of the run, before the timer of the game can notice. */
  const passTheEnd = async (page: Page) => {
    await page.clock.runFor(14_999);
    await page.evaluate(() => {
      const stamp = performance.now() + 2;
      Object.defineProperty(Event.prototype, "timeStamp", { get: () => stamp });
    });
  };

  test("after the time is up, but before the screen shows it, is a finished run", async ({ page }) => {
    await openTyping(page);
    await typeStart(page, 25);
    await passTheEnd(page);
    await clickOutside(page);
    await expectFinished(page);
    expect(await numbers(page)).toEqual({ time: 0, wpm: 20, accuracy: 100 });
    expect(await saved(page, "bests")).toEqual({ "15-office": 20 });
    await expect(message(page)).toHaveText("");
  });

  test("a letter after the time is up ends the run and does not count", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await typeStart(page, 25);
    await passTheEnd(page);
    await page.keyboard.type(text[25]);
    await expectFinished(page);
    expect(await numbers(page)).toEqual({ time: 0, wpm: 20, accuracy: 100 });
    expect(await typedText(page)).toBe(text.slice(0, 25));
  });

  test("a finished run changes nothing", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await typeStart(page, 25);
    await page.clock.runFor(15_000);
    await expectFinished(page);
    const before = await page.locator("#root").innerHTML();
    await clickOutside(page);
    expect(await page.locator("#root").innerHTML()).toBe(before);
    await field(page).click();
    await page.keyboard.press("Shift+Tab");
    expect(await shownText(page)).toBe(text);
    await expect(page.getByText("% accuracy")).toBeVisible();
    await expect(focusHint(page)).toBeHidden();
  });
});

test.describe("Restart", () => {
  const ways = {
    "a click": (page: Page) => restartButton(page).click(),
    "Tab and Enter": async (page: Page) => {
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
    },
    "Tab and Space": async (page: Page) => {
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
    },
  };
  for (const [name, restart] of Object.entries(ways)) {
    test(`with ${name} during a run gives a new text, without the note, and saves nothing`, async ({ page }) => {
      await openTyping(page);
      const before = await shownText(page);
      await typeStart(page, 40);
      await page.clock.runFor(5000);
      await restart(page);
      await expect(message(page)).toHaveText(startHint);
      await expect(field(page)).toBeFocused();
      expect(await shownText(page)).not.toBe(before);
      expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });
      expect(await saved(page, "bests")).toBeNull();
      // The old clock does not run on.
      await page.clock.runFor(20_000);
      expect(await numbers(page)).toEqual({ time: 15, wpm: undefined, accuracy: undefined });
      await typeStart(page, 5);
    });
  }

  test("five runs in a row, with the keyboard only", async ({ page }) => {
    await fixTexts(page);
    await openTyping(page);
    const texts = new Set<string>();
    for (let i = 1; i <= 5; i++) {
      texts.add(await shownText(page));
      await typeStart(page, i * 10);
      await page.clock.runFor(15_000);
      await expectFinished(page);
      await expect(best(page)).toHaveText(`Best: ${i * 8} WPM`);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(message(page)).toHaveText(startHint);
    }
    expect(texts.size).toBe(5);
  });

  // With the same random number every time, the same text would come again if nothing prevented it.
  test("no way to a new text ever gives the same start again", async ({ page }) => {
    await fixTexts(page, 0.5);
    await openTyping(page);
    const start = async () => (await shownText(page)).split(" ").slice(0, 4).join(" ");
    const ways = [
      () => restartButton(page).click(),
      () => option(page, "30s").click(),
      () => option(page, "15s").click(),
      async () => {
        await typeStart(page, 1);
        await clickOutside(page);
        await expect(message(page)).toHaveText(cancelNote);
        await field(page).click();
      },
    ];
    for (const way of [...ways, ...ways]) {
      const before = await start();
      await way();
      expect(await start()).not.toBe(before);
    }
  });
});

test.describe("keys and text that must not break the run", () => {
  let start: string;
  let next: string;
  test.beforeEach(async ({ page }) => {
    await openTyping(page);
    // Stops in the middle of a word, so that Backspace can take back the next letter.
    const text = await shownText(page);
    const words = text.split(" ");
    const at = words.findIndex((word, i) => i > 4 && word.length > 3);
    start = await typeStart(page, words.slice(0, at).join(" ").length + 3);
    next = text[start.length];
  });

  /** Nothing changed, and the next letter goes where it should. */
  async function expectUntouched(page: Page, what: string) {
    expect(await typedText(page), what).toBe(start);
    await expectCursorOnLetter(page);
    await page.keyboard.type(next);
    expect(await typedText(page), what).toBe(start + next);
    await page.keyboard.press("Backspace");
    expect(await typedText(page), what).toBe(start);
  }

  test("Home, the arrows, selecting, undo, redo, cut, Enter, Delete and Escape", async ({ page }) => {
    for (const key of [
      ...["Home", "End", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown"],
      ...["Control+Home", "Control+ArrowLeft", "Shift+Home", "Shift+ArrowLeft", "Control+a"],
      ...["Control+z", "Control+y", "Control+Shift+Z", "Control+x", "Shift+Delete", "Control+Delete", "Delete"],
      ...["Enter", "Escape", "Shift", "Control", "Alt", "F2", "Insert"],
    ]) {
      await page.keyboard.press(key);
      await expectUntouched(page, key);
      await page.keyboard.press(key);
      await page.keyboard.press(key);
      await expectUntouched(page, `${key}, twice`);
    }
    await expect(field(page)).toBeFocused();
  });

  test("text that arrives without a key press goes to the end", async ({ page }) => {
    for (const key of ["Home", "Control+a", "Shift+ArrowLeft"]) {
      await page.keyboard.press(key);
      // Without the wait, the text really replaces the selection. The next test is about that.
      await expect
        .poll(() => field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]))
        .toEqual([start.length, start.length]);
      await page.keyboard.insertText(next);
      expect(await typedText(page), key).toBe(start + next);
      await page.keyboard.press("Backspace");
    }
  });

  test("text that replaces everything leaves the correct words alone", async ({ page }) => {
    await field(page).evaluate((el: HTMLInputElement) => {
      el.select();
      document.execCommand("insertText", false, "x");
    });
    const kept = start.slice(0, start.lastIndexOf(" ") + 1);
    expect(await typedText(page)).toBe(`${kept}x`);
    await expectCursorOnLetter(page);
    await expect(typingWords(page).first().locator(".wrong")).toHaveCount(0);
  });

  test("a word that is composed letter by letter", async ({ page, context }) => {
    const cdp = await context.newCDPSession(page);
    const rest = (await shownText(page)).slice(start.length).split(" ")[0];
    for (let i = 1; i <= rest.length; i++) {
      const text = rest.slice(0, i);
      await cdp.send("Input.imeSetComposition", { text, selectionStart: i, selectionEnd: i });
      expect(await typedText(page)).toBe(start + text);
    }
    await cdp.send("Input.insertText", { text: rest });
    expect(await typedText(page)).toBe(start + rest);
    await page.keyboard.type(" ");
    expect(await typedText(page)).toBe(`${start + rest} `);
  });

  test("holding a key adds one letter, and holding Backspace deletes on", async ({ page }) => {
    const hold = async (key: string) => {
      for (let i = 0; i < 6; i++) await page.keyboard.down(key);
      await page.keyboard.up(key);
    };
    await hold("q");
    expect(await typedText(page)).toBe(`${start}q`);
    await hold("Backspace");
    expect((await typedText(page)).length).toBeLessThan(start.length);
    await page.keyboard.type("qq");
    const before = await typedText(page);
    await hold("Space");
    expect(await typedText(page)).toBe(`${before} `);
  });

  test("Ctrl+Backspace deletes the whole word, whatever is in it", async ({ page }) => {
    const base = start.slice(0, start.lastIndexOf(" ") + 1);
    await page.keyboard.press("Control+Backspace");
    expect(await typedText(page)).toBe(base);
    for (const word of ["isn't", "final-v7", "a-b'c.d", "x", "(really),", "-'-"]) {
      await page.keyboard.type(word);
      expect(await typedText(page)).toBe(base + word);
      await page.keyboard.press("Control+Backspace");
      expect(await typedText(page), word).toBe(base);
      // After the space, it is the word before.
      await page.keyboard.type(`${word} `);
      await page.keyboard.press("Control+Backspace");
      expect(await typedText(page), `${word} and a space`).toBe(base);
      await expectCursorOnLetter(page);
    }
    // The word before is correct, so it stays.
    await page.keyboard.press("Control+Backspace");
    expect(await typedText(page)).toBe(base);
  });

  test("pasting is blocked", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate((text) => navigator.clipboard.writeText(text), next);
    for (const keys of ["Control+v", "Shift+Insert", "Control+Shift+V"]) {
      await page.keyboard.press(keys);
      await expectUntouched(page, keys);
    }
    // The same keys do paste into another field, so this test would notice.
    await addField(page);
    for (const keys of ["Control+v", "Shift+Insert", "Control+Shift+V"]) {
      await page.locator("#other").fill("");
      await page.keyboard.press(keys);
      await expect(page.locator("#other"), keys).toHaveValue(next);
    }
  });

  test("dropping text is blocked", async ({ page }) => {
    await addField(page);
    /** Drags the selected text of the other field to the target. */
    const drag = async (to: { x: number; y: number }) => {
      await page.locator("#other").fill("dragged");
      await page.locator("#other").selectText();
      const from = (await page.locator("#other").boundingBox())!;
      await page.mouse.move(from.x + 12, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
    };
    const middle = async (selector: string) => {
      const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
      return { x: x + width / 2, y: y + height / 2 };
    };
    // Selecting text elsewhere is leaving, so this is about the text before a run.
    await drag(await middle(".box"));
    expect(await typedText(page)).toBe("");
    await expect(message(page)).toHaveText(cancelNote);
    // The same movement does drop it into another field, so this test would notice.
    await drag(await middle("#target"));
    await expect(page.locator("#target")).toHaveValue("dragged");
  });

  /** Two ordinary fields over the top of the page. */
  const addField = (page: Page) =>
    page.evaluate(() => {
      for (const id of ["other", "target"]) {
        const field = document.createElement("input");
        field.id = id;
        field.style.cssText = `position: fixed; top: 0; z-index: 1; width: 200px; left: ${id === "other" ? 0 : 300}px`;
        document.body.append(field);
      }
    });
});

/** Presses and releases a key, with Caps Lock on or off. Playwright cannot turn it on. */
const turnCapsLock = (page: Page, isOn: boolean) =>
  field(page).evaluate((el, modifierCapsLock) => {
    for (const type of ["keydown", "keyup"]) {
      el.dispatchEvent(new KeyboardEvent(type, { key: "CapsLock", bubbles: true, modifierCapsLock }));
    }
  }, isOn);

test("a small warning shows while Caps Lock is on", async ({ page }) => {
  await openTyping(page);
  const warning = page.getByText("Caps Lock is on.");
  await expect(warning).toBeHidden();
  await turnCapsLock(page, true);
  await expect(warning).toBeVisible();
  await turnCapsLock(page, false);
  await expect(warning).toBeHidden();
  // A key press without Caps Lock takes it away too, if it was turned off somewhere else.
  await turnCapsLock(page, true);
  await expect(warning).toBeVisible();
  await typeStart(page, 1);
  await expect(warning).toBeHidden();
});

test.describe("saved bests", () => {
  /** Finishes a run with this many correct letters. In 15 seconds, 5 letters are 4 WPM. */
  async function finishRun(page: Page, letters: number) {
    await typeStart(page, letters);
    await page.clock.runFor(15_000);
    await expectFinished(page);
  }

  test("one for each time and text, also after the tab was closed", async ({ page, context }) => {
    await openTyping(page);
    await finishRun(page, 50);
    await expect(best(page)).toHaveText("Best: 40 WPM");
    await option(page, "Plain").click();
    await expect(best(page)).toHaveText("Best: --");
    await finishRun(page, 25);
    await expect(best(page)).toHaveText("Best: 20 WPM");
    await option(page, "Office").click();
    await expect(best(page)).toHaveText("Best: 40 WPM");
    // A slower run does not replace it.
    await finishRun(page, 20);
    await expect(best(page)).toHaveText("Best: 40 WPM");
    expect(await saved(page, "bests")).toEqual({ "15-office": 40, "15-plain": 20 });
    await page.close();

    const later = await context.newPage();
    await later.goto(typingUrl);
    await expect(best(later)).toHaveText("Best: 40 WPM");
    await option(later, "30s").click();
    await expect(best(later)).toHaveText("Best: --");
  });

  test("a second tab does not lose a better one", async ({ page }) => {
    await openTyping(page);
    const saveElsewhere = (bests: object) =>
      page.evaluate((bests) => localStorage.setItem("typing-test:bests", JSON.stringify(bests)), bests);
    await saveElsewhere({ "15-office": 90, "60-picky": 70 });
    await finishRun(page, 50);
    expect(await saved(page, "bests")).toEqual({ "15-office": 90, "60-picky": 70 });
    await expect(best(page)).toHaveText("Best: 90 WPM");

    await saveElsewhere({ "15-office": 30, "60-picky": 75 });
    await restartButton(page).click();
    await finishRun(page, 125);
    expect(await saved(page, "bests")).toEqual({ "15-office": 100, "60-picky": 75 });
  });

  const junk = [
    "", "null", "[]", "7", '"text"', "{", "undefined", '{"seconds":999,"type":"constructor"}',
    ...["null", '"fast"', "-5", "0", "12.5", "1e999", "1e21", "[40]", "{}", "true"].map((value) => `{"15-office":${value}}`),
    '{"__proto__":{"15-office":50}}',
  ];
  test("junk in the storage changes nothing", async ({ page }) => {
    await openTyping(page);
    const problems: string[] = [];
    page.on("pageerror", ({ message }) => problems.push(message));
    for (const value of junk) {
      await page.evaluate((value) => {
        for (const name of ["options", "bests"]) localStorage.setItem(`typing-test:${name}`, value);
      }, value);
      await page.reload();
      await expect(best(page), value).toHaveText("Best: --");
      await expect(option(page, "15s"), value).toBeChecked();
      await expect(option(page, "Office"), value).toBeChecked();
      await finishRun(page, 50);
      await expect(best(page), value).toHaveText("Best: 40 WPM");
      expect(await saved(page, "bests"), value).toMatchObject({ "15-office": 40 });
    }
    expect(problems).toEqual([]);
  });

  for (const blocked of ["everything", "writing"]) {
    test(`with ${blocked} blocked, the game works and remembers the best until the end of the visit`, async ({ page }) => {
      const problems: string[] = [];
      page.on("pageerror", ({ message }) => problems.push(message));
      await page.addInitScript((blocked) => {
        const refuse = () => {
          throw new DOMException("blocked", "SecurityError");
        };
        if (blocked === "everything") Object.defineProperty(window, "localStorage", { get: refuse });
        else Storage.prototype.setItem = refuse;
      }, blocked);
      await openTyping(page);
      await finishRun(page, 50);
      await expect(best(page)).toHaveText("Best: 40 WPM");
      await option(page, "Plain").click();
      await expect(option(page, "Plain")).toBeChecked();
      await finishRun(page, 25);
      await option(page, "Office").click();
      await expect(best(page)).toHaveText("Best: 40 WPM");
      expect(problems).toEqual([]);
    });
  }
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 402, height: 874 } });

  test("taps on the text, the options and Restart work", async ({ page }) => {
    await openTyping(page);
    const start = await typeStart(page, 5);
    await field(page).tap();
    expect(await typedText(page)).toBe(start);
    await option(page, "Office").tap();
    expect(await typedText(page), "the chosen option").toBe(start);
    await option(page, "Picky").tap();
    await expect(option(page, "Picky")).toBeChecked();
    await expect(message(page)).toHaveText(startHint);
    await typeStart(page, 5);
    await restartButton(page).tap();
    await expect(message(page)).toHaveText(startHint);
    await expect(field(page)).toBeFocused();
    await typeStart(page, 5);
    await page.touchscreen.tap(3, 3);
    await expect(message(page)).toHaveText(cancelNote);
    await expect(focusHint(page)).toBeVisible();
    await field(page).tap();
    await expect(focusHint(page)).toBeHidden();
  });
});

test.describe("the work for the browser", { tag: "@timing" }, () => {
  test("nothing happens without focus, after a cancelled run", async ({ page }) => {
    await countFrames(page);
    await page.goto(typingUrl);
    await typeStart(page, 5);
    await clickOutside(page);
    await expect(message(page)).toHaveText(cancelNote);
    await stillness(page);
    await expectIdle(page, 5);
  });

  test("on a four times slower processor, a key shows within 50ms", async ({ page }) => {
    await fixTexts(page);
    await page.goto(typingUrl);
    await option(page, "60s").click();
    await option(page, "Picky").click();
    const text = await shownText(page);
    await page.waitForLoadState("networkidle");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.evaluate(() => {
      // The browser measures the time from a key press until the screen shows what it did.
      const times: number[] = [];
      Object.assign(window, { times });
      new PerformanceObserver((list) => {
        for (const { name, duration } of list.getEntries()) if (name === "keydown") times.push(duration);
      }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    });
    // Several rows, with mistakes and corrections.
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press(i % 10 === 9 ? wrong : text[i]);
      if (i % 10 === 9) {
        await page.keyboard.press("Backspace");
        await page.keyboard.press(text[i]);
      }
      await page.waitForTimeout(30);
    }
    await expect(field(page)).toHaveValue(text.slice(0, 120));
    await expect.poll(() => page.evaluate(() => (window as unknown as { times: number[] }).times.length)).toBeGreaterThan(10);
    const times = await page.evaluate(() => (window as unknown as { times: number[] }).times);
    times.sort((a, b) => a - b);
    // Any other program can hold up a single frame, so this leaves out the slowest one in twenty.
    expect(times[Math.floor(times.length * 0.95)], `all times: ${times}`).toBeLessThanOrEqual(50);
  });
});
