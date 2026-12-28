import AxeBuilder from "@axe-core/playwright";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { outsideRequests, stillness } from "./helpers";
import {
  againButton,
  clickOutside,
  copyButton,
  evidenceButton,
  expectFinished,
  field,
  fixTexts,
  openFramed,
  openTyping,
  option,
  restartButton,
  results,
  shownText,
  startNote,
  typingUrl,
  verdict,
  wrong,
} from "./typing";

const lime = "rgb(198, 241, 53)";
const typeNames = ["Plain", "Office", "Picky"];
const cancelNote = "You left, so the run is cancelled. Case adjourned.";
const noClockHint = "Start typing. There is no clock.";
const fixHint = "Fix the last word, or press Space to finish.";
const tapHint = "Tap here, then type.";

const phone = { hasTouch: true, isMobile: true, viewport: { width: 402, height: 874 } };

const message = (page: Page) => page.locator("footer p");
const counter = (page: Page) => page.locator(".time");
const typedText = (page: Page) => field(page).inputValue();
const scrolled = (page: Page | Frame) => page.evaluate(() => window.scrollY);
const saved = (page: Page, name: string) =>
  page.evaluate((name) => JSON.parse(localStorage.getItem(`typing-test:${name}`) ?? "null"), name);

/** The box of an element, which must be on the page. */
const boxOf = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

/**
 * Changes the field as an on-screen keyboard does: it selects some of the last letters and puts text
 * in their place, without a key press. The browser then sends the same events as on a phone.
 */
const insert = (page: Page, text: string, replaced = 0) =>
  field(page).evaluate(
    (el: HTMLInputElement, { text, replaced }) => {
      const { length } = el.value;
      if (replaced) el.setSelectionRange(length - replaced, length);
      document.execCommand(text ? "insertText" : "delete", false, text);
    },
    { text, replaced },
  );

/** Chooses "No clock" in a page that has just been opened. */
async function chooseNoClock(page: Page) {
  await option(page, "No clock").click();
  await expect(field(page)).toBeFocused();
}

async function seriousProblems(page: Page) {
  await stillness(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id }) => id);
}

test.describe("on-screen keyboards", () => {
  test.beforeEach(async ({ page }) => {
    await fixTexts(page);
    await openTyping(page);
  });

  test("get no help from the browser, and never make an iPhone zoom in", async ({ page }) => {
    for (const [name, value] of [
      ["autocapitalize", "none"],
      ["autocorrect", "off"],
      ["autocomplete", "off"],
      ["spellcheck", "false"],
    ]) {
      await expect(field(page)).toHaveAttribute(name, value);
    }
    const sizeOf = (selector: string) =>
      page.locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(await sizeOf(".field")).toBeGreaterThanOrEqual(16);

    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await page.keyboard.type("a");
    await page.clock.runFor(15_000);
    await copyButton(page).click();
    expect(await sizeOf(".actions input")).toBeGreaterThanOrEqual(16);
  });

  test("single letters, whole words, and words with a space before or after them count", async ({ page }) => {
    const [first, second, third, fourth] = (await shownText(page)).split(" ");
    for (const letter of first) await insert(page, letter);
    expect(await typedText(page)).toBe(first);
    await insert(page, ` ${second}`);
    await insert(page, ` ${third} `);
    await insert(page, fourth);
    expect(await typedText(page)).toBe([first, second, third, fourth].join(" "));
    await expect(page.locator(".wrong")).toHaveCount(0);
    await expect(page.locator(".right")).toHaveCount((first + second + third + fourth).length);

    await page.clock.runFor(15_000);
    await expectFinished(page);
    const length = [first, second, third, fourth].join(" ").length;
    expect(await results(page)).toMatchObject({ wpm: Math.round((length / 5) * 4), accuracy: 100 });
  });

  test("Backspace takes back letters, also a whole word at once", async ({ page }) => {
    const [first, second] = (await shownText(page)).split(" ");
    await insert(page, `${first} ${second}`);
    await insert(page, "");
    expect(await typedText(page)).toBe(`${first} ${second.slice(0, -1)}`);
    await insert(page, "", second.length - 1);
    expect(await typedText(page)).toBe(`${first} `);
    // The word before is correct, so it stays, and so does what stands in the field.
    await insert(page, "");
    expect(await typedText(page)).toBe(`${first} `);
    await insert(page, second);
    await expect(page.locator(".wrong")).toHaveCount(0);
  });

  test("a word that is replaced counts as corrected by hand, and its mistakes stay", async ({ page }) => {
    const [first, second] = (await shownText(page)).split(" ");
    const slip = second.slice(0, -2) + wrong + wrong;
    await insert(page, `${first} ${slip}`);
    await expect(page.locator(".wrong")).toHaveCount(2);
    await insert(page, second, slip.length);
    expect(await typedText(page)).toBe(`${first} ${second}`);
    await expect(page.locator(".wrong")).toHaveCount(0);

    await page.clock.runFor(15_000);
    // Two wrong letters, and two right ones in their place.
    const presses = `${first} ${second}`.length + 2;
    expect((await results(page)).accuracy).toBe(Math.floor(((presses - 2) * 100) / presses));
  });

  test("a word stays selected long enough to be replaced, and then the cursor goes back to the end", async ({ page }) => {
    const [first, second] = (await shownText(page)).split(" ");
    await insert(page, `${first} ${second.slice(0, -1)}`);
    const selection = () => field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
    const [start, end] = [first.length + 1, `${first} ${second}`.length - 1];
    await field(page).evaluate((el: HTMLInputElement, [start, end]) => el.setSelectionRange(start, end), [start, end]);
    await page.clock.runFor(100);
    expect(await selection()).toEqual([start, end]);
    await insert(page, second);
    expect(await typedText(page)).toBe(`${first} ${second}`);

    await field(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 3));
    await page.clock.runFor(200);
    await expect.poll(selection).toEqual([end + 1, end + 1]);
  });

  // Android sends a key press for every change, but does not say which key it was.
  for (const press of [{ key: "Unidentified", keyCode: 229 }, { key: "Unidentified", keyCode: 0 }, { key: "Process", keyCode: 229 }]) {
    for (const type of ["keydown", "keyup"]) {
      test(`a word is replaced where it stands after a ${type} of ${press.key} (${press.keyCode})`, async ({ page }) => {
        const [first, second] = (await shownText(page)).split(" ");
        const slip = second.slice(0, -1) + wrong;
        await insert(page, `${first} ${slip}`);
        await field(page).evaluate(
          (el: HTMLInputElement, { length, type, press, second }) => {
            el.setSelectionRange(el.value.length - length, el.value.length);
            el.dispatchEvent(new KeyboardEvent(type, { ...press, bubbles: true, cancelable: true }));
            document.execCommand("insertText", false, second);
          },
          { length: slip.length, type, press, second },
        );
        expect(await typedText(page)).toBe(`${first} ${second}`);
        await expect(page.locator(".wrong")).toHaveCount(0);
      });
    }
  }

  test("a full stop from two spaces counts as that full stop", async ({ page }) => {
    const text = await shownText(page);
    const sentence = text.slice(0, text.indexOf(". "));
    await insert(page, sentence);
    await insert(page, " ");
    await insert(page, ". ", 1);
    expect(await typedText(page)).toBe(`${sentence}. `);
    await expect(page.locator(".wrong")).toHaveCount(0);
    await insert(page, text[sentence.length + 2]);
    await expect(page.locator(".wrong")).toHaveCount(0);
  });

  test("the quotes, apostrophes and dashes of a phone count as the plain ones", async ({ page }) => {
    await option(page, "Picky").click();
    const seen = new Set<string>();
    for (let i = 0; i < 40 && seen.size < 3; i++) {
      const words = (await shownText(page)).split(" ").slice(0, 25);
      for (const word of words) {
        const onPhone = word.replace(/^"/, "“").replace(/"/g, "”").replace(/'/g, "’").replace(/-/g, "–");
        for (const character of `'"-`) if (word.includes(character)) seen.add(character);
        await insert(page, `${onPhone} `);
      }
      expect(await typedText(page)).toHaveLength(words.join(" ").length + 1);
      await expect(page.locator(".wrong")).toHaveCount(0);
      await restartButton(page).click();
    }
    expect([...seen].sort()).toEqual(['"', "'", "-"]);
  });

  test("an emoji changes nothing", async ({ page }) => {
    const [first, second] = (await shownText(page)).split(" ");
    await insert(page, first);
    await insert(page, "😀");
    expect(await typedText(page)).toBe(first);
    await insert(page, ` ${second}`);
    expect(await typedText(page)).toBe(`${first} ${second}`);
  });

  test.describe("a word that is being composed", () => {
    const compose = async (page: Page, text: string) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await cdp.detach();
    };

    test("shows letter by letter, and can be replaced before it is done", async ({ page }) => {
      const [first, second] = (await shownText(page)).split(" ");
      await insert(page, `${first} `);
      for (const text of [second[0], second.slice(0, 2), second.slice(0, 2) + wrong, second]) {
        await compose(page, text);
        expect(await typedText(page)).toBe(`${first} ${text}`);
      }
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.insertText", { text: second });
      await insert(page, " ");
      expect(await typedText(page)).toBe(`${first} ${second} `);
      await expect(page.locator(".wrong")).toHaveCount(0);
    });

    // On a phone, moving the cursor or writing to the field ends the composition. The keyboard then
    // starts again with the whole word, and it stands there twice.
    test("is not disturbed when it is not the last one", async ({ page }) => {
      await insert(page, `${wrong}${wrong} yy`);
      const cdp = await page.context().newCDPSession(page);
      // A tap on the first word, and then the keyboard works on that one.
      await field(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2));
      const cursor = { selectionStart: 2, selectionEnd: 2 };
      await cdp.send("Input.imeSetComposition", { text: "ab", ...cursor, replacementStart: 0, replacementEnd: 2 });
      expect(await typedText(page)).toBe("ab yy");
      await page.clock.runFor(1000);
      expect(await field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 2]);
      await compose(page, "abc");
      expect(await typedText(page)).toBe("abc yy");

      // After it, the cursor goes back to the end.
      await cdp.send("Input.insertText", { text: "abc" });
      await page.clock.runFor(200);
      await insert(page, "z");
      expect(await typedText(page)).toBe("abc yyz");
    });

    test("is not disturbed by something that does not count", async ({ page }) => {
      const [first] = (await shownText(page)).split(" ");
      await insert(page, `${first} `);
      await compose(page, "ab😀");
      await compose(page, "abc");
      expect(await typedText(page)).toBe(`${first} abc`);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.insertText", { text: "abc😀" });
      expect(await typedText(page), "the emoji goes away at the end").toBe(`${first} abc`);
    });
  });
});

test.describe("on a phone", () => {
  test.use(phone);

  test("the first line asks for a tap, and nothing has the focus before that", async ({ page }) => {
    await openTyping(page);
    await expect(page.getByText(tapHint)).toBeVisible();
    await expect(field(page)).not.toBeFocused();
    await expect(message(page)).toHaveText("Start typing. The clock waits for you.");
    await field(page).tap();
    await expect(field(page)).toBeFocused();
    await expect(page.getByText(tapHint)).toBeHidden();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe("manipulation");
  });

  test("a tap on an option, Restart or Appeal gives the focus to the text", async ({ page }) => {
    await openTyping(page);
    for (const control of [option(page, "30s"), option(page, "Picky"), restartButton(page), option(page, "15s")]) {
      await control.tap();
      await expect(field(page)).toBeFocused();
      await field(page).evaluate((el) => el.blur());
    }
    await field(page).tap();
    await page.keyboard.type("a");
    await page.clock.runFor(15_800);
    await againButton(page).tap();
    await expect(field(page)).toBeFocused();
  });

  test.describe("the first 0.8 seconds of the results", () => {
    test.beforeEach(async ({ page }) => {
      await openTyping(page);
      await field(page).tap();
      await page.keyboard.type((await shownText(page)).slice(0, 20));
    });
    const wholePage = (page: Page) => page.locator("#root").innerHTML();

    /** Puts fingers on the screen, or lifts all but the given ones. The browser wants one session for all of it. */
    async function touchScreen(page: Page) {
      const cdp = await page.context().newCDPSession(page);
      return (type: "touchStart" | "touchEnd", ...points: { x: number; y: number }[]) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
    }
    const middleOf = async (page: Page, selector: string) => {
      const { x, y, width, height } = await boxOf(page, selector);
      return { x: x + width / 2, y: y + height / 2 };
    };

    test("ignore taps on everything, and then a tap works", async ({ page }) => {
      await page.clock.runFor(15_000);
      await expectFinished(page);
      await stillness(page);
      const before = await wholePage(page);
      for (const wait of [0, 400, 399]) {
        await page.clock.runFor(wait);
        for (const control of [againButton(page), copyButton(page), option(page, "Picky"), option(page, "Office"), evidenceButton(page)]) {
          await control.tap();
          await expect(againButton(page)).toBeFocused();
        }
      }
      expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
      await page.clock.runFor(1);
      await againButton(page).tap();
      await expect(field(page)).toBeFocused();
    });

    test("ignore a finger that is lifted later", async ({ page }) => {
      await page.clock.runFor(15_000);
      await expectFinished(page);
      await stillness(page);
      const before = await wholePage(page);
      await page.clock.runFor(799);
      const touch = await touchScreen(page);
      await touch("touchStart", await middleOf(page, ".actions button"));
      await page.clock.runFor(300);
      await touch("touchEnd");
      await page.clock.runFor(1000);
      expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
      // The next one counts.
      await againButton(page).tap();
      await expect(field(page)).toBeFocused();
    });

    for (const lifted of [100, 900]) {
      test(`ignore a finger that was down before the end and is lifted ${lifted}ms after it`, async ({ page }) => {
        // Where "Appeal: try again" will be.
        await page.evaluate(() => {
          const clicks: string[] = [];
          Object.assign(window, { clicks });
          document.addEventListener("click", ({ target }) => clicks.push((target as Element).textContent!));
        });
        await page.clock.runFor(14_900);
        const touch = await touchScreen(page);
        await touch("touchStart", { x: 100, y: 700 });
        await page.clock.runFor(100);
        await expectFinished(page);
        await stillness(page);
        const { x, y, width, height } = (await againButton(page).boundingBox())!;
        expect(x < 100 && x + width > 100 && y < 750 && y + height > 650, "the finger is near the button").toBe(true);
        const before = await wholePage(page);
        await page.clock.runFor(lifted);
        await touch("touchEnd");
        await page.clock.runFor(1000);
        expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
        expect(await page.evaluate(() => (window as unknown as { clicks: string[] }).clicks)).toEqual([]);
        await againButton(page).tap();
        await expect(field(page)).toBeFocused();
      });
    }

    test("ignore two fingers", async ({ page }) => {
      await page.clock.runFor(15_000);
      await expectFinished(page);
      await stillness(page);
      const before = await wholePage(page);
      const [again, copy] = [await middleOf(page, ".actions button"), await middleOf(page, ".actions button + button")];
      const touch = await touchScreen(page);
      await touch("touchStart", again);
      await page.clock.runFor(900);
      await touch("touchStart", again, copy);
      await touch("touchEnd", again);
      await touch("touchEnd");
      await page.clock.runFor(1000);
      expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
    });
  });
});

test.describe("in a low window", () => {
  test.use(phone);

  /** Everything that must stay on the screen, and may not move. */
  const parts = [".time", ".box", ".rows", "footer button"];
  const allParts = ["h1", ".best", ".options", ...parts];
  const places = async (page: Page) => Promise.all(parts.map((part) => boxOf(page, part)));

  /**
   * Waits until the parts are between the top and the bottom of the area that can be seen, with the
   * letter to type next. A new size of the window reaches the page a moment later than the test.
   */
  async function expectInSight(page: Page, height: number, { top = 0, all = parts } = {}) {
    const problems = () =>
      page.evaluate(
        ({ all, top, bottom, size }) => {
          const problems: string[] = [];
          if (innerWidth !== size.width || innerHeight !== size.height) problems.push("the window has its old size");
          const boxOf = (name: string) => document.querySelector(name)!.getBoundingClientRect();
          for (const name of all) {
            const box = boxOf(name);
            if (box.top < top || box.bottom > bottom) problems.push(`${name} is from ${box.top} to ${box.bottom}px`);
            if (box.left < 0 || box.right > innerWidth) problems.push(`${name} is cut off at a side`);
          }
          // The letter to type next is in one of the rows that can be seen, with the cursor before it.
          const typed = document.querySelector<HTMLInputElement>(".field")!.value.split(" ");
          const letters = document.querySelectorAll(".text .word")[typed.length - 1].children;
          const letter = letters[Math.min(typed.at(-1)!.length, letters.length - 1)].getBoundingClientRect();
          const [cursor, rows] = [boxOf(".cursor"), boxOf(".rows")];
          if (letter.top < rows.top - 1 || letter.bottom > rows.bottom + 1) problems.push("the letter is out of sight");
          const distance = (cursor.top + cursor.bottom) / 2 - (letter.top + letter.bottom) / 2;
          if (Math.abs(distance) > 3) problems.push(`the cursor is ${distance}px from the letter`);

          const { scrollWidth, scrollHeight } = document.documentElement;
          if (scrollY !== 0) problems.push(`scrolled to ${scrollY}px`);
          if (scrollHeight !== innerHeight || scrollWidth !== innerWidth) problems.push("something to scroll");
          return problems;
        },
        { all, top, bottom: top + height, size: page.viewportSize()! },
      );
    await expect.poll(problems).toEqual([]);
    await stillness(page);
    expect(await problems(), "after every movement").toEqual([]);
  }

  for (const { width, height, rows } of [
    { width: 360, height: 330, rows: 3 },
    { width: 402, height: 400, rows: 3 },
    { width: 320, height: 330, rows: 3 },
    { width: 375, height: 290, rows: 3 },
    { width: 360, height: 220, rows: 2 },
    { width: 874, height: 402, rows: 3 },
    { width: 874, height: 186, rows: 1 },
    { width: 874, height: 185, rows: 2 },
    { width: 874, height: 150, rows: 1 },
    { width: 874, height: 140, rows: 1 },
    { width: 667, height: 150, rows: 1 },
  ]) {
    test(`at ${width}x${height}, the current line, the time and Restart stay in sight, and nothing moves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await fixTexts(page);
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      for (const type of typeNames) {
        for (const time of ["15s", "No clock"]) {
          for (const name of [type, time]) {
            await field(page).evaluate((el) => el.blur());
            await option(page, name).tap();
          }
          await expect(field(page)).toBeFocused();
          await expectInSight(page, height);
          const before = await places(page);
          const rowHeight = await page.locator(".text").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
          expect(before[2].height).toBe(rows * rowHeight);

          const whole = await shownText(page);
          const text = whole.slice(0, Math.min(whole.length - 5, 130));
          for (let at = 0; at < text.length; at += 26) {
            await page.keyboard.type(text.slice(at, at + 26));
            if (at === 26) await page.clock.runFor(1000);
            await expectInSight(page, height);
            expect(await places(page)).toEqual(before);
          }
          // The end of the text, with the message about the last word.
          if (time === "No clock") {
            await page.keyboard.insertText(`${whole.slice(text.length, -1)}${wrong}`);
            await expect(message(page)).toHaveText(fixHint);
            await expectInSight(page, height);
            expect(await places(page)).toEqual(before);
            await page.keyboard.press("Space");
          } else {
            await page.clock.runFor(14_000);
          }
          await expectFinished(page);
          await page.clock.runFor(1000);
          expect(await scrolled(page), "the results do not scroll either").toBe(0);
          await againButton(page).tap();
        }
      }
    });
  }

  for (const { width, fits } of [{ width: 402, fits: 521 }, { width: 874, fits: 479 }]) {
    test(`at ${width}px, everything shows from a height of ${fits}px on`, async ({ page }) => {
      await page.setViewportSize({ width, height: fits });
      await openTyping(page);
      await field(page).tap();
      for (const place of allParts) {
        await expect(page.locator(place)).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(fits);
      await page.setViewportSize({ width, height: fits - 1 });
      for (const place of ["h1", ".best", ".options"]) await expect(page.locator(place)).not.toBeInViewport();
      await expectInSight(page, fits - 1);
    });
  }

  for (const [width, height] of [[360, 330], [874, 150]]) {
    test(`at ${width}x${height}, the options come back with Tab`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await field(page).tap();
      for (const place of ["h1", ".best", ".options"]) await expect(page.locator(place)).not.toBeInViewport();
      for (const name of ["Office", "15s"]) {
        await page.keyboard.press("Shift+Tab");
        await expect(option(page, name)).toBeFocused();
        await expect(option(page, name)).toBeInViewport({ ratio: 1 });
        await expect(option(page, name)).toHaveCSS("outline-color", lime);
      }
      await page.keyboard.press("ArrowRight");
      await expect(option(page, "30s")).toBeChecked();
      await expect(option(page, "30s")).toBeInViewport({ ratio: 1 });
      // On to the text and Restart, where they are out of sight again.
      for (let i = 0; i < 2; i++) await page.keyboard.press("Tab");
      await expect(field(page)).toBeFocused();
      await expect(page.locator("h1")).not.toBeInViewport();
      await expectInSight(page, height);
      await page.keyboard.press("Tab");
      await expect(restartButton(page)).toBeFocused();
      await expectInSight(page, height);
    });
  }

  test("turning the phone, and opening and closing the keyboard, do not cancel a run", async ({ page }) => {
    await openTyping(page);
    await field(page).tap();
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 40));
    for (const [width, height] of [[402, 480], [402, 874], [874, 402], [874, 150], [402, 480], [402, 874]]) {
      await page.setViewportSize({ width, height });
      await expectInSight(page, height);
      expect(await typedText(page)).toBe(text.slice(0, 40));
      if (height === 874) await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
      else await expect(page.locator("h1")).not.toBeInViewport();
    }
    await expect(message(page)).toHaveText("");
    await page.keyboard.type(text.slice(40, 50));
    expect(await typedText(page)).toBe(text.slice(0, 50));
  });

  test.describe("on an iPhone, where the keyboard covers the page", () => {
    /** Stands in for the part of the page that can be seen, which only the iPhone changes. */
    async function fakeVisibleArea(page: Page) {
      await page.addInitScript(() => {
        const area = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
        Object.defineProperty(window, "visualViewport", { value: area });
      });
      return (change: { height?: number; offsetTop?: number; scale?: number }, type = "resize") =>
        page.evaluate(
          ({ change, type }) => {
            Object.assign(visualViewport!, change);
            visualViewport!.dispatchEvent(new Event(type));
          },
          { change, type },
        );
    }

    test("everything stays above the keyboard, also when the browser pushes the page up", async ({ page }) => {
      const setArea = await fakeVisibleArea(page);
      await openTyping(page);
      await field(page).tap();
      await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
      await setArea({ height: 420 });
      await expectInSight(page, 420);
      const text = await shownText(page);
      await page.keyboard.type(text.slice(0, 80));
      await expectInSight(page, 420);
      await setArea({ offsetTop: 210.5 }, "scroll");
      await expectInSight(page, 420, { top: 210 });
      await setArea({ height: 379.5 });
      await expectInSight(page, 380, { top: 210 });

      // Closing the keyboard brings everything back, and the run goes on.
      await setArea({ height: 874, offsetTop: 0 });
      await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
      expect(await typedText(page)).toBe(text.slice(0, 80));
      await expect(message(page)).toHaveText("");
    });

    // From the lowest height with room for everything to almost the whole page.
    for (const { width, height, visible } of [
      { width: 320, height: 568, visible: [521, 540] },
      { width: 402, height: 874, visible: [521, 540, 600.5, 800] },
      { width: 440, height: 956, visible: [530] },
      { width: 640, height: 900, visible: [479, 600] },
      { width: 820, height: 1106, visible: [726] },
      { width: 1180, height: 746, visible: [479, 500] },
    ]) {
      test(`at ${width}x${height}, everything stays above a keyboard that leaves room for it`, async ({ page }) => {
        const setArea = await fakeVisibleArea(page);
        await page.setViewportSize({ width, height });
        await openTyping(page);
        await page.evaluate(() => document.fonts.ready);
        await field(page).tap();
        await expectInSight(page, height, { all: allParts });
        const before = await places(page);
        const text = await shownText(page);
        let typed = 0;
        for (const area of visible) {
          // The browser can also push the page up, as far as the bottom of the page.
          for (const top of [0, (height - area) / 2, height - area]) {
            await setArea({ height: area, offsetTop: top });
            await expectInSight(page, area, { top, all: allParts });
            const open = await places(page);
            await page.keyboard.type(text.slice(typed, (typed += 5)));
            await expectInSight(page, area, { top, all: allParts });
            expect(await places(page), "typing moves nothing").toEqual(open);
          }
        }
        // Closing the keyboard brings everything back to its place, and the run goes on.
        await setArea({ height, offsetTop: 0 });
        await expectInSight(page, height, { all: allParts });
        expect(await places(page)).toEqual(before);
        expect(await typedText(page)).toBe(text.slice(0, typed));

        // The results do not need the room above the keyboard, which closes.
        await setArea({ height: visible[0], offsetTop: height - visible[0] });
        await page.clock.runFor(15_000);
        await expectFinished(page);
        await expect(page.locator("main")).toHaveCSS("margin-top", "0px");
      });
    }

    test("zooming in with two fingers does not count as a low window", async ({ page }) => {
      const setArea = await fakeVisibleArea(page);
      await openTyping(page);
      await field(page).tap();
      const before = await places(page);
      await setArea({ height: 874 / 3, offsetTop: 200, scale: 3 });
      await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
      expect(await places(page)).toEqual(before);
    });

    test("without this information, the size of the window counts", async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(window, "visualViewport", { value: null }));
      await page.setViewportSize({ width: 402, height: 400 });
      await openTyping(page);
      await field(page).tap();
      await expectInSight(page, 400);
      await page.setViewportSize({ width: 402, height: 874 });
      await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
    });
  });

  test("the page asks Android to make room for the keyboard", async ({ page }) => {
    await openTyping(page);
    await expect(page.locator("meta[name=viewport]")).toHaveAttribute("content", /interactive-widget=resizes-content/);
  });

  test("axe finds nothing serious, and the options are still there for screen readers", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 330 });
    await page.goto(typingUrl);
    expect(await seriousProblems(page), "first screen").toEqual([]);
    await field(page).tap();
    expect(await seriousProblems(page), "with the focus").toEqual([]);
    const tree = await page.locator("body").ariaSnapshot();
    for (const part of ['heading "Typing test"', 'radio "15s" [checked]', 'radio "No clock"']) expect(tree).toContain(part);
    await page.keyboard.type(wrong);
    expect(await seriousProblems(page), "typing").toEqual([]);
  });
});

test.describe("for screen readers", () => {
  test("the page is read in order, with the text once and the chosen options", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    const tree = await page.locator("main").ariaSnapshot();
    const order = [
      'heading "Typing test" [level=1]',
      'group "Time"',
      'radio "15s" [checked]',
      'radio "30s"',
      'radio "60s"',
      'radio "No clock"',
      'group "Text"',
      'radio "Plain"',
      'radio "Office" [checked]',
      'radio "Picky"',
      text,
      'textbox "Type the text here"',
      'button "Restart"',
    ];
    const places = order.map((part) => tree.indexOf(part));
    expect(places, tree).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
    expect(tree.split(text)).toHaveLength(2);
    expect(tree.match(/checked/g)).toHaveLength(2);

    await expect(page.locator(".rows")).toHaveAttribute("aria-hidden", "true");
    await expect(field(page)).toHaveAccessibleDescription("");
    // It stays the same while typing.
    await page.keyboard.type(text.slice(0, 5) + wrong);
    expect((await page.locator("main").ariaSnapshot()).split(text)).toHaveLength(2);
  });

  /** Lists everything that is told while the page is open. Moving to another screen starts new regions. */
  const listen = (page: Page) =>
    page.addInitScript(() => {
      const told: string[] = [];
      Object.assign(window, { told });
      const isLive = (node: Node) =>
        (node instanceof Element ? node : node.parentElement)?.closest('[role=status], [role=alert], [aria-live="polite"]');
      new MutationObserver((changes) => {
        const regions = new Set(changes.map(({ target }) => isLive(target)));
        for (const region of regions) if (region?.isConnected && region.textContent) told.push(region.textContent);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
  const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told.splice(0));

  test("the start, a cancelled run and the result are told once, and no letters or seconds", async ({ page }) => {
    await listen(page);
    await openTyping(page);
    const text = await shownText(page);
    expect(await told(page)).toEqual([]);
    await page.keyboard.type(text[0]);
    expect(await told(page)).toEqual([startNote]);
    await page.keyboard.type(text.slice(1, 30) + wrong);
    await field(page).evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "CapsLock", bubbles: true, modifierCapsLock: true })),
    );
    await expect(page.getByText("Caps Lock is on.")).toBeVisible();
    await page.clock.runFor(5000);
    expect(await told(page)).toEqual([]);

    await clickOutside(page);
    expect(await told(page)).toEqual([cancelNote]);
    await field(page).click();
    expect(await told(page)).toEqual([]);
    await page.keyboard.type((await shownText(page)).slice(0, 10));
    expect(await told(page)).toEqual([startNote]);
    await page.clock.runFor(15_000);
    await expectFinished(page);
    expect(await told(page)).toEqual([`${await verdict(page).textContent()}8 WPM 100% accuracy`]);
  });

  test("the note about the last word is told once", async ({ page }) => {
    await listen(page);
    await openTyping(page);
    await chooseNoClock(page);
    const text = await shownText(page);
    await page.keyboard.insertText(text.slice(0, -1));
    await told(page);
    await page.keyboard.type(wrong);
    expect(await told(page)).toEqual([fixHint]);
    await page.keyboard.type(wrong);
    await page.clock.runFor(3000);
    expect(await told(page)).toEqual([]);
  });

  test("the start of a run is told only once, also when the last word becomes too short again", async ({ page }) => {
    await listen(page);
    await openTyping(page);
    await chooseNoClock(page);
    const text = await shownText(page);
    // The word before the last one is wrong too, so Backspace can go back into it.
    const last = text.split(" ").at(-1)!;
    const typed = `${text.slice(0, -last.length - 2)}${wrong} ${last.slice(0, -1)}`;
    await told(page);
    await page.keyboard.type(typed[0]);
    expect(await told(page)).toEqual([startNote]);
    await page.keyboard.insertText(typed.slice(1));
    expect(await told(page)).toEqual([]);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.type(wrong);
      expect(await told(page)).toEqual([fixHint]);
      await page.keyboard.press("Backspace");
      expect(await told(page), "after Backspace").toEqual([]);
    }
    for (let i = 0; i < last.length; i++) await page.keyboard.press("Backspace");
    expect(await typedText(page), "back in the word before").toBe(typed.slice(0, -last.length));
    await page.keyboard.type(` ${last.slice(0, 1)}`);
    expect(await told(page)).toEqual([]);

    // The next run is a new start.
    await restartButton(page).click();
    await told(page);
    await page.keyboard.type((await shownText(page))[0]);
    expect(await told(page)).toEqual([startNote]);
  });

  test("the note about the start is on no screen", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.type("a");
    const { width, height } = await boxOf(page, "footer .for-readers");
    expect([width, height]).toEqual([1, 1]);
    await expect(page.locator("footer .for-readers")).toHaveCSS("clip-path", "inset(50%)");
  });
});

test.describe("No clock", () => {
  test("counts the words, and ends at the last right letter with the right numbers", async ({ page }) => {
    await openTyping(page);
    await chooseNoClock(page);
    await expect(message(page)).toHaveText(noClockHint);
    const text = await shownText(page);
    const words = text.split(" ");
    await expect(counter(page)).toHaveText(`0/${words.length}`);

    const seven = words.slice(0, 7).join(" ");
    await page.keyboard.type(seven);
    await expect(counter(page)).toHaveText(`6/${words.length}`);
    await page.keyboard.press("Space");
    await expect(counter(page)).toHaveText(`7/${words.length}`);
    await page.clock.runFor(1000);
    await expect(page.locator(".numbers")).toContainText(`${Math.round((seven.length + 1) * 12)} WPM`);
    // A pause of an hour counts, and does not end the run.
    await page.clock.runFor(3_599_000);
    await expect(verdict(page)).toHaveCount(0);
    await page.keyboard.insertText(text.slice(seven.length + 1, -1));
    await page.clock.runFor(1_800_000);
    await expect(message(page)).toHaveText("");
    await page.keyboard.type(text.at(-1)!);
    await expectFinished(page);
    const wpm = Math.round(text.length / 5 / 90);
    expect(await results(page)).toEqual({ wpm, accuracy: 100, raw: wpm, best: wpm || undefined, length: 5400 });
  });

  test("ends with Space if the last word is wrong, and has its own best and line to copy", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openTyping(page);
    await page.evaluate(() => localStorage.setItem("typing-test:bests", '{"15-office":90}'));
    await page.reload();
    await chooseNoClock(page);
    await expect(page.locator(".best")).toHaveText("Best: --");
    const text = await shownText(page);
    const last = text.split(" ").at(-1)!;
    await page.keyboard.insertText(text.slice(0, -last.length));
    await page.clock.runFor(30_000);

    await page.keyboard.type(last.slice(0, -1));
    await expect(message(page), "too short").toHaveText("");
    await page.keyboard.type(wrong);
    await expect(message(page), "as long, but wrong").toHaveText(fixHint);
    await page.keyboard.type(wrong);
    await expect(message(page), "longer").toHaveText(fixHint);
    for (let i = 0; i < 2; i++) await page.keyboard.press("Backspace");
    await expect(message(page), "too short again").toHaveText("");
    await page.keyboard.type(wrong);
    await page.keyboard.press("Space");
    await expectFinished(page);

    // The last word is lost: in half a minute, that many letters are twice the words per minute.
    const wpm = Math.round(((text.length - last.length) / 5) * 2);
    expect(await results(page)).toMatchObject({ wpm, best: wpm, length: 30 });
    expect(await saved(page, "bests")).toEqual({ "15-office": 90, "0-office": wpm });
    const { accuracy } = await results(page);
    await copyButton(page).click();
    await expect(page.getByText("Copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `Typing test (No clock, Office): ${wpm} WPM, ${accuracy}% accuracy. "${await verdict(page).textContent()}"`,
    );
  });

  test("is remembered, and leaving cancels it", async ({ page }) => {
    await openTyping(page);
    await chooseNoClock(page);
    expect(await saved(page, "options")).toEqual({ seconds: 0, type: "office" });
    await page.reload();
    await expect(option(page, "No clock")).toBeChecked();
    const before = await shownText(page);
    await page.keyboard.type(before.slice(0, 20));
    await clickOutside(page);
    await expect(message(page)).toHaveText(cancelNote);
    expect(await shownText(page)).not.toBe(before);
    expect(await saved(page, "bests")).toBeNull();
    // The hint has its own words for a run without a clock.
    await restartButton(page).click();
    await page.keyboard.type((await shownText(page))[0]);
    await restartButton(page).click();
    await expect(message(page)).toHaveText(noClockHint);
  });

  // Every choice of the texts is made with the same number, so together these reach the shortest and longest runs.
  for (const [name, fewest, most] of [["Plain", 25, 25], ["Office", 20, 34], ["Picky", 20, 34]] as const) {
    test(`${name} has whole lines and ${fewest === most ? fewest : `${fewest} to ${most}`} words`, async ({ page }) => {
      await fixTexts(page);
      await openTyping(page);
      await option(page, name).click();
      await chooseNoClock(page);
      const counts = new Set<number>();
      for (let i = 0; i < 40; i++) {
        const text = await shownText(page);
        counts.add(text.split(" ").length);
        await expect(counter(page)).toHaveText(`0/${text.split(" ").length}`);
        if (name !== "Plain") expect(text, "the last line is not cut off").toMatch(/[.!?"]$/);
        await restartButton(page).click();
      }
      expect(Math.min(...counts)).toBeGreaterThanOrEqual(fewest);
      expect(Math.max(...counts)).toBeLessThanOrEqual(most);
      if (fewest < most) expect(counts.size).toBeGreaterThan(5);
    });
  }

  test("has no verdict about being slow", async ({ page }) => {
    for (const [i, number] of [0, 0.2, 0.5].entries()) {
      await test.step(`line ${i + 1}`, async () => {
        await fixTexts(page, number);
        if (i === 0) {
          await openTyping(page);
          await chooseNoClock(page);
        }
        await page.evaluate(() => localStorage.removeItem("typing-test:bests"));
        await page.reload();
        const text = await shownText(page);
        // Slowly and without a mistake, and slower towards the end.
        await page.keyboard.insertText(text.slice(0, 60));
        await page.clock.runFor(60_000);
        await page.keyboard.insertText(text.slice(60));
        await expectFinished(page);
        await expect(verdict(page)).toHaveText(
          /^(The judge has seen everything|\d+ WPM, 100% accurate\. The court has written it down|The jury is split)/,
        );
      });
    }
  });

  for (const width of [320, 360, 402, 640, 960]) {
    test(`a speed that nobody can type is no best, and fits at ${width}px`, async ({ page }) => {
      const height = width < 640 ? 874 : 536;
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await page.evaluate(() => localStorage.setItem("typing-test:bests", '{"0-office":60}'));
      await page.reload();
      await page.evaluate(() => document.fonts.ready);
      await chooseNoClock(page);
      const text = await shownText(page);
      await page.keyboard.insertText(text.slice(0, 20));
      await page.clock.runFor(1);
      await page.keyboard.insertText(text.slice(20, -1) + wrong);
      await page.keyboard.press("Space");
      await expectFinished(page);
      await stillness(page);
      expect((await results(page)).wpm).toBeGreaterThan(1_000_000);
      expect((await results(page)).best).toBe(60);
      await expect(page.locator(".new")).toHaveCount(0);
      expect(await saved(page, "bests")).toEqual({ "0-office": 60 });
      const problems = await page.evaluate(() => {
        const problems: string[] = [];
        const boxes = [...document.querySelectorAll(".verdict, .stat, .chart, .missed, .actions button")].map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return { name: el.textContent, box: el.matches(".stat, .verdict") ? range.getBoundingClientRect() : el.getBoundingClientRect() };
        });
        for (const [i, { name, box }] of boxes.entries()) {
          if (box.left < 0 || box.right > innerWidth) problems.push(`outside: ${name}`);
          for (const other of boxes.slice(i + 1)) {
            const { left, right, top, bottom } = other.box;
            if (box.left < right && left < box.right && box.top < bottom - 1 && top < box.bottom - 1) {
              problems.push(`${name} touches ${other.name}`);
            }
          }
        }
        for (const row of document.querySelectorAll(".chart p")) {
          if (row.scrollWidth > row.clientWidth) problems.push(`cut off: ${row.textContent}`);
        }
        if (document.documentElement.scrollWidth > innerWidth) problems.push("sideways scrolling");
        return problems;
      });
      expect(problems).toEqual([]);
      if (width >= 640) expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
    });
  }

  test("axe finds nothing serious", async ({ page }) => {
    await page.goto(typingUrl);
    await chooseNoClock(page);
    expect(await seriousProblems(page), "first screen").toEqual([]);
    await page.keyboard.insertText(`${(await shownText(page)).slice(0, -1)}${wrong}`);
    await expect(message(page)).toHaveText(fixHint);
    expect(await seriousProblems(page), "the last word").toEqual([]);
    await page.keyboard.press("Space");
    await expectFinished(page);
    expect(await seriousProblems(page), "results").toEqual([]);
  });
});

test.describe("the controls", () => {
  for (const width of [320, 360, 402, 639, 640, 700, 768, 960, 1440]) {
    test(`the options fit at ${width}px, 44px high, with the times in one row`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      for (const time of ["15s", "No clock"]) {
        await option(page, time).click();
        const problems = await page.evaluate(() => {
          const problems: string[] = [];
          for (const label of document.querySelectorAll(".choices label")) {
            const [box, text] = [label.querySelector("input")!, label.querySelector("span")!].map((el) => el.getBoundingClientRect());
            if (box.height !== 44) problems.push(`${label.textContent} is ${box.height}px high`);
            if (text.height > 30) problems.push(`${label.textContent} takes two lines`);
            if (text.left < box.left + 1 || text.right > box.right - 1) problems.push(`${label.textContent} is cut off`);
            if (box.left < 20 || box.right > innerWidth - 20) problems.push(`${label.textContent} is outside`);
          }
          for (const group of document.querySelectorAll(".choices")) {
            const tops = new Set([...group.querySelectorAll("label")].map((el) => el.getBoundingClientRect().top));
            if (tops.size > 1) problems.push("a group takes two rows");
          }
          if (document.documentElement.scrollWidth !== innerWidth) problems.push("sideways scrolling");
          return problems;
        });
        expect(problems).toEqual([]);
      }
    });
  }

  for (const width of [320, 360]) {
    test(`the numbers and the Caps Lock warning fit at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      await chooseNoClock(page);
      const text = await shownText(page);
      await page.keyboard.insertText(text.slice(0, -2));
      await field(page).evaluate((el) =>
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "CapsLock", bubbles: true, modifierCapsLock: true })),
      );
      await page.clock.runFor(1000);
      expect(Number((await page.locator(".numbers").innerText()).match(/(\d+) WPM/)![1])).toBeGreaterThan(1000);
      const boxes = await Promise.all((await page.locator(".numbers > *").all()).map(async (part) => (await part.boundingBox())!));
      expect(boxes).toHaveLength(3);
      boxes.reduce((left, box) => {
        expect(box.x).toBeGreaterThan(left);
        return box.x + box.width;
      }, 0);
      expect(boxes[2].x + boxes[2].width).toBeLessThanOrEqual(width - 20 + 1);
      const options = await boxOf(page, ".options");
      expect(boxes[2].y).toBeGreaterThanOrEqual(options.y + options.height);
      expect(boxes[2].y + boxes[2].height).toBeLessThanOrEqual((await boxOf(page, ".box")).y);
    });
  }

  test("the whole game works with the keyboard alone, and every control has a ring and is 44px high", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await openTyping(page);
    const expectRing = async (control: ReturnType<typeof option>) => {
      await expect(control).toBeFocused();
      await expect(control).toHaveCSS("outline-color", lime);
      await expect(control).toHaveCSS("outline-style", "solid");
      await expect(control).toHaveCSS("outline-width", "2px");
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    };
    await page.keyboard.press("Shift+Tab");
    await expectRing(option(page, "Office"));
    await page.keyboard.press("Shift+Tab");
    await expectRing(option(page, "15s"));
    for (const name of ["30s", "60s", "No clock"]) {
      await page.keyboard.press("ArrowRight");
      await expectRing(option(page, name));
      await expect(option(page, name)).toBeChecked();
    }
    for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
    await expectRing(restartButton(page));
    await page.keyboard.press("Space");
    await expect(field(page)).toBeFocused();
    await page.keyboard.type(await shownText(page));
    await expectFinished(page);
    await page.clock.runFor(800);
    await expectRing(againButton(page));
    for (const button of [evidenceButton(page), copyButton(page)]) {
      await page.keyboard.press("Tab");
      await expectRing(button);
    }
    await page.keyboard.press("Space");
    await expectRing(page.getByRole("textbox", { name: "Copy it by hand:" }));
    for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    await expect(message(page)).toHaveText(noClockHint);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the cursor and the chosen options can be seen in a ${colorScheme} contrast theme of Windows`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      await openTyping(page);
      const colourOf = (selector: string, property: "color" | "backgroundColor") =>
        page.locator(selector).first().evaluate((el, property) => getComputedStyle(el)[property], property);
      const [ground, text] = [await colourOf("body", "backgroundColor"), await colourOf("h1", "color")];
      expect(ground).not.toBe(text);
      expect(await colourOf(".cursor", "backgroundColor")).toBe(text);

      const chosen = await colourOf(".choices input:checked", "backgroundColor");
      expect(chosen).not.toBe(await colourOf(".choices input:not(:checked)", "backgroundColor"));
      expect(chosen).not.toBe(ground);
      expect(await colourOf(".choices input:checked + span", "color")).not.toBe(chosen);

      // The ring of the chosen option has the colour of the theme, as every other ring.
      const ring = () => page.evaluate(() => getComputedStyle(document.activeElement!).outlineColor);
      await page.keyboard.press("Tab");
      await expect(restartButton(page)).toBeFocused();
      const ringOfRestart = await ring();
      expect(ringOfRestart).not.toBe(ground);
      for (const name of ["Office", "15s"]) {
        for (let i = 0; i < (name === "Office" ? 2 : 1); i++) await page.keyboard.press("Shift+Tab");
        await expect(option(page, name)).toBeFocused();
        await expect(option(page, name)).toHaveCSS("outline-style", "solid");
        expect(await ring(), `the ring of ${name}`).toBe(ringOfRestart);
      }
    });
  }
});

test.describe("inside a page", () => {
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

  test("Tab leaves the game in both directions, on every screen", async ({ page }) => {
    const game = await openFramed(page);
    await button(page, "Before").focus();
    await page.keyboard.press("Tab");
    await expect(game.getByRole("radio", { name: "15s" })).toBeFocused();
    for (const stop of [game.getByRole("radio", { name: "Office" }), game.getByRole("textbox"), game.getByRole("button")]) {
      await page.keyboard.press("Tab");
      await expect(stop).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(button(page, "After")).toBeFocused();
    expect(await page.evaluate(() => document.activeElement!.textContent)).toBe("After");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+Tab");
    await expect(button(page, "Before")).toBeFocused();

    await game.getByRole("textbox").click();
    await page.keyboard.type("a");
    await page.clock.runFor(16_000);
    await expect(game.locator(".verdict")).toBeVisible();
    await expect(game.getByRole("button", { name: "Appeal: try again" })).toBeFocused();
    for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
    await expect(button(page, "After")).toBeFocused();
    for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+Tab");
    await expect(button(page, "Before")).toBeFocused();
  });

  test("Escape reaches the page from every control", async ({ page }) => {
    const game = await openFramed(page);
    // The page around the game listens inside it, as the site does.
    await game.evaluate(() => {
      document.documentElement.dataset.escapes = "0";
      window.addEventListener("keydown", ({ key, defaultPrevented }) => {
        const { dataset } = document.documentElement;
        if (key === "Escape" && !defaultPrevented) dataset.escapes = String(Number(dataset.escapes) + 1);
      });
    });
    let presses = 0;
    const escape = async (where: string) => {
      await page.keyboard.press("Escape");
      await expect(game.locator("html"), where).toHaveAttribute("data-escapes", String(++presses));
    };
    await game.getByRole("textbox").click();
    await escape("the text");
    await page.keyboard.type("a");
    await escape("during a run");
    await page.keyboard.press("Tab");
    await escape("Restart");
    await page.clock.runFor(15_000);
    await expect(game.locator(".verdict")).toBeVisible();
    await escape("the first moments of the results");
    await page.clock.runFor(1000);
    await escape("Appeal");
    for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+Tab");
    await escape("an option");
  });

  for (const height of [900, 420]) {
    test(`typing and the keys in the text never scroll anything, in a window ${height}px high`, async ({ page }) => {
      await page.setViewportSize({ width: 1000, height });
      const game = await openFramed(page);
      await game.getByRole("textbox").click();
      const text = (await game.locator(".text").textContent())!;
      const start = await scrolled(page);
      const expectStill = async (what: string) => {
        expect(await scrolled(page), `the page, after ${what}`).toBe(start);
        expect(await scrolled(game), `the game, after ${what}`).toBe(0);
      };
      const keys = ["Space", "ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "PageDown", "PageUp", "End", "Home", "Shift+Space"];
      for (const isRunning of [false, true]) {
        if (isRunning) await page.keyboard.type(text.slice(0, 5));
        for (const key of keys) {
          for (let i = 0; i < 3; i++) await page.keyboard.press(key);
          await expectStill(`${key} ${isRunning ? "during" : "before"} a run`);
        }
      }
      for (let i = 0; i < 10; i++) await page.keyboard.down("Space");
      await page.keyboard.up("Space");
      await expectStill("holding Space");
      await page.keyboard.type(text.slice(0, 200));
      await expectStill("typing");
      await page.clock.runFor(20_000);
      await expect(game.locator(".verdict")).toBeVisible();
      await expectStill("the end");
    });
  }

  test("Space and Enter press the focused button", async ({ page }) => {
    const game = await openFramed(page);
    for (const key of ["Space", "Enter"]) {
      await game.getByRole("textbox").click();
      const before = await game.locator(".text").textContent();
      await page.keyboard.press("Tab");
      await page.keyboard.press(key);
      await expect(game.getByRole("textbox")).toBeFocused();
      expect(await game.locator(".text").textContent()).not.toBe(before);
      await page.keyboard.type("a");
      await page.clock.runFor(16_000);
      await expect(game.getByRole("button", { name: "Appeal: try again" })).toBeFocused();
      await page.keyboard.press(key);
      await expect(game.getByRole("textbox")).toBeFocused();
    }
    expect(await scrolled(page)).toBe(0);
  });
});

test("the title and the icon are the game's own, and nothing leaves the site", async ({ page, baseURL }) => {
  const outside = outsideRequests(page, baseURL!);
  await page.goto(typingUrl);
  await expect(page).toHaveTitle("Typing test");
  const icon = await page.locator("link[rel=icon]").evaluate((el: HTMLLinkElement) => el.href);
  expect(new URL(icon).origin).toBe(baseURL);
  const response = await page.request.get(icon);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/svg+xml");
  const width = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image.width;
  }, icon);
  expect(width).toBeGreaterThan(0);
  expect(outside).toEqual([]);
});

// With the clock stopped, Space at the end of a run would not scroll the page yet, because that takes some time.
test.describe("in real time", { tag: "@timing" }, () => {
  test.use({ ...phone, viewport: { width: 360, height: 330 } });

  test("a No clock run on a phone, with taps, ends and scrolls nothing", async ({ page }) => {
    await page.goto(typingUrl);
    await option(page, "No clock").tap();
    await expect(field(page)).toBeFocused();
    const text = await shownText(page);
    const start = Date.now();
    await insert(page, text.slice(0, 10));
    await page.keyboard.type(text.slice(10, -1), { delay: 15 });
    await page.keyboard.type(wrong);
    await expect(message(page)).toHaveText(fixHint);
    await page.waitForTimeout(1100);
    await expect(page.locator(".numbers")).toContainText("WPM");
    await page.keyboard.press("Space");
    await expectFinished(page);
    const passed = (Date.now() - start) / 1000;
    // At once, so this tap comes too early.
    await againButton(page).evaluate((el) => el.scrollIntoView({ block: "nearest", behavior: "instant" }));
    await againButton(page).tap({ force: true });
    await page.waitForTimeout(100);
    await expect(verdict(page)).toBeVisible();
    const { length } = await results(page);
    expect(length).toBeGreaterThan(1.1);
    expect(length).toBeLessThanOrEqual(Math.ceil(passed * 10) / 10);
    await page.waitForTimeout(900);
    await againButton(page).tap();
    await expect(field(page)).toBeFocused();
    expect(await scrolled(page)).toBe(0);
  });

  test("a change of the window never shows the old layout, not even for one frame", async ({ page }) => {
    await page.goto(typingUrl);
    await field(page).tap();
    await page.evaluate(() => {
      const frames: { size: string; isRight: boolean }[] = [];
      Object.assign(window, { frames });
      const boxOf = (name: string) => document.querySelector(name)!.getBoundingClientRect();
      const look = () => {
        const isRight = boxOf(".time").top >= 0 && [".box", "footer button"].every((name) => boxOf(name).bottom <= innerHeight);
        frames.push({ size: `${innerWidth}x${innerHeight}`, isRight });
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    type Frames = { frames: { size: string; isRight: boolean }[] };
    for (let i = 0; i < 3; i++) {
      for (const [width, height] of [[402, 874], [402, 480], [874, 402], [874, 150], [402, 480]]) {
        await page.setViewportSize({ width, height });
        const lastSize = () => page.evaluate(() => (window as unknown as Frames).frames.at(-1)?.size);
        await expect.poll(lastSize).toBe(`${width}x${height}`);
      }
    }
    const wrongFrames = await page.evaluate(() => (window as unknown as Frames).frames.filter(({ isRight }) => !isRight));
    expect(wrongFrames).toEqual([]);
  });

  for (const [what, end] of [["Space after a wrong last word", wrong], ["the last letter", ""]] as const) {
    test(`${what} does not scroll to the results`, async ({ page }) => {
      await page.goto(typingUrl);
      await option(page, "No clock").tap();
      const text = await shownText(page);
      await page.keyboard.insertText(text.slice(0, -1));
      if (end) await page.keyboard.type(end);
      await page.keyboard.press(end ? "Space" : text.at(-1)!);
      await expectFinished(page);
      await stillness(page);
      await page.waitForTimeout(500);
      expect(await scrolled(page)).toBe(0);
    });
  }
});
