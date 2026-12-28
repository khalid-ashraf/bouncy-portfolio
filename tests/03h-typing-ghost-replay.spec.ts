import { expect, type Locator, type Page, test } from "@playwright/test";
import { countFrames, expectIdle, stillness } from "./helpers";
import {
  againButton,
  clickOutside,
  copyButton,
  evidenceButton,
  expectFinished,
  field,
  fixTexts,
  listen,
  openFramed,
  openTyping,
  option,
  restartButton,
  results,
  saved,
  seriousProblems,
  setHidden,
  shownText,
  told,
  typingUrl,
  verdict,
  wrong,
} from "./typing";

const lime = "rgb(198, 241, 53)";
const cancelNote = "You left, so the run is cancelled. Case adjourned.";
const playing = "Your run, in real time.";
const over = "The evidence rests.";

const raceSwitch = (page: Page) => page.getByRole("checkbox", { name: "Race your best" });
const ghost = (page: Page) => page.locator(".ghost");
const backButton = (page: Page) => page.getByRole("button", { name: "Back to results" });
/** The results stay on the page during a replay, but hidden, so this is the part that shows. */
const screen = (page: Page, part = "") => page.locator(`.screen:not([hidden]) ${part}`);
const message = (page: Page) => screen(page, "footer p");

const save = (page: Page, name: string, value: string) =>
  page.evaluate(([name, value]) => localStorage.setItem(`typing-test:${name}`, value), [name, value]);

/** A key, and how long to wait before it. */
type Step = { key: string; wait: number };

const press = (page: Page, key: string) => page.keyboard.press(key === " " ? "Space" : key);

/** Types with the clock stopped between the keys, up to the end of the run. */
async function play(page: Page, steps: Step[], length = 15_000) {
  let passed = 0;
  for (const { key, wait } of steps) {
    if (wait) await page.clock.runFor(wait);
    passed += wait;
    await press(page, key);
  }
  await page.clock.runFor(length - passed);
  await expectFinished(page);
}

/** The start of the text at an even speed, without mistakes. */
const evenly = (text: string, letters: number, wait: number): Step[] =>
  [...text.slice(0, letters)].map((key, i) => ({ key, wait: i ? wait : 0 }));

/**
 * The first 12 words, at an uneven speed. It has wrong letters that stay, corrected ones, extra
 * letters, a pause, and two ways back into the word before, one of them into a word left too early.
 */
function unevenRun(text: string): Step[] {
  const words = text.split(" ").slice(0, 12);
  const keys: string[] = [];
  words.forEach((word, i) => {
    if (i === 1) keys.push(...word, wrong, wrong, " ");
    else if (i === 2) keys.push(wrong, "Backspace", ...word, " ");
    else if (i === 4) keys.push(...word.slice(0, -1), wrong, " ", "Backspace", "Backspace", word.at(-1)!, " ");
    else if (i === 6) keys.push(word[0], " ", "Backspace", wrong, " ");
    else if (i === 8) keys.push(wrong, ...word.slice(1), " ");
    else keys.push(...word, " ");
  });
  return keys.map((key, i) => ({ key, wait: i === 0 ? 0 : i === 30 ? 1700 : [90, 170, 60, 240, 113][i % 5] }));
}

/**
 * Where the run is after each key, worked out here and not with the game's code: the characters of
 * the text it has passed, without extra letters.
 */
function placesOf(text: string, steps: Step[]) {
  const words = text.split(" ");
  const typed = [""];
  let time = 0;
  return steps.map(({ key, wait }) => {
    time += wait;
    if (key === " ") typed.push("");
    else if (key !== "Backspace") typed[typed.length - 1] += key;
    else if (typed.at(-1)) typed[typed.length - 1] = typed.at(-1)!.slice(0, -1);
    else typed.pop();
    const at = typed.length - 1;
    return { time, place: words.slice(0, at).join(" ").length + (at ? 1 : 0) + Math.min(typed[at].length, words[at].length) };
  });
}

const placeAt = (places: ReturnType<typeof placesOf>, time: number) => places.findLast((step) => step.time <= time)!.place;

/** Which place in the text the ghost stands at, as characters, or what is wrong with where it is. */
const ghostPlace = (page: Page) =>
  page.evaluate(() => {
    const mark = document.querySelector(".ghost");
    if (!mark) return "no ghost";
    const box = mark.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const isAt = (left: number, letter: DOMRect) => Math.abs(left - 1 - x) <= 1 && Math.abs(letter.top + letter.height / 2 - y) <= 3;
    const words = document.querySelector(".box .for-readers")!.textContent!.split(" ");
    let start = 0;
    for (const [i, word] of [...document.querySelectorAll(".text .word")].entries()) {
      const letters = [...word.children].slice(0, words[i].length).map((letter) => letter.getBoundingClientRect());
      const at = letters.findIndex((letter) => isAt(letter.left, letter));
      if (at >= 0) return start + at;
      if (isAt(letters.at(-1)!.right, letters.at(-1)!)) return start + letters.length;
      start += letters.length + 1;
    }
    return `at ${x}, ${y}, on no letter`;
  });

/** Opens the game and finishes a first run, so that there is a best run to race. */
async function openWithBest(page: Page, { letters = 60, wait = 200 } = {}) {
  await openTyping(page);
  await field(page).focus(); // On a touch screen, it waits for a tap
  await play(page, evenly(await shownText(page), letters, wait));
  await againButton(page).click();
  await expect(raceSwitch(page)).toBeVisible();
}

const boxOf = async (place: Locator) => (await place.boundingBox())!;

test.describe("the switch for the race", () => {
  test("is there only when the chosen time and text have a best run", async ({ page }) => {
    await openTyping(page);
    await expect(raceSwitch(page)).toHaveCount(0);
    await page.keyboard.type((await shownText(page)).slice(0, 5));
    await clickOutside(page);
    await expect(raceSwitch(page), "after a cancelled run").toHaveCount(0);
    await field(page).click();
    // Less than 80% accuracy is no best.
    await play(page, [...evenly(await shownText(page), 5, 100), ...[1, 2, 3].map(() => ({ key: wrong, wait: 50 }))]);
    await againButton(page).click();
    await expect(raceSwitch(page), "after a run that is no best").toHaveCount(0);

    await play(page, evenly(await shownText(page), 30, 100));
    await expect(raceSwitch(page), "on the results").toHaveCount(0);
    await againButton(page).click();
    await expect(raceSwitch(page)).toBeChecked();
    for (const name of ["Plain", "30s", "No clock"]) {
      await option(page, name).click();
      await expect(raceSwitch(page), name).toHaveCount(0);
    }
    await option(page, "Office").click();
    await option(page, "15s").click();
    await expect(raceSwitch(page)).toBeVisible();
    await page.reload();
    await expect(raceSwitch(page), "on the next visit").toBeVisible();
  });

  test("looks like the options, lime when it is on and outlined when it is off", async ({ page }) => {
    await openWithBest(page);
    const toggle = raceSwitch(page);
    const label = page.getByText("Race your best");
    await expect(toggle).toHaveCSS("background-color", lime);
    await expect(label).toHaveCSS("color", "rgb(0, 0, 0)");
    const box = await boxOf(toggle);
    expect(box.height).toBe(44);
    const restart = await boxOf(restartButton(page));
    expect(box.y).toBe(restart.y);
    expect(box.x - restart.x - restart.width).toBe(8);
    await toggle.click();
    await page.mouse.move(3, 3);
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(toggle).toHaveCSS("border", "1px solid rgba(255, 255, 255, 0.14)");
    await expect(label).toHaveCSS("color", "rgb(245, 245, 245)");
    for (const control of [restartButton(page), toggle]) {
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      await expect(control).toHaveCSS("outline-color", lime);
      await expect(control).toHaveCSS("outline-style", "solid");
    }
    await page.keyboard.press("Space");
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeFocused();
  });

  for (const hasTouch of [false, true]) {
    test.describe(hasTouch ? "with a tap" : "with a click", () => {
      test.use({ hasTouch });

      test("works at once in the middle of a run, which goes on", async ({ page }) => {
        await openWithBest(page);
        await field(page).click();
        const text = await shownText(page);
        await page.keyboard.type(text.slice(0, 3));
        await page.clock.runFor(2000);
        await expect(ghost(page)).toBeVisible();
        for (const isOn of [false, true]) {
          await (hasTouch ? raceSwitch(page).tap() : raceSwitch(page).click());
          await expect(raceSwitch(page)).toBeChecked({ checked: isOn });
          await expect(ghost(page)).toHaveCount(isOn ? 1 : 0);
          await expect(field(page)).toBeFocused();
          await expect(field(page)).toHaveValue(text.slice(0, 3));
        }
        // 11 letters after 2 seconds, and 5 more after the next one: it did not wait while it was off.
        await expect.poll(() => ghostPlace(page)).toBe(11);
        await raceSwitch(page).click();
        await page.clock.runFor(1000);
        await raceSwitch(page).click();
        await expect.poll(() => ghostPlace(page)).toBe(16);
        await page.keyboard.type(text[3]);
        await expect(field(page)).toHaveValue(text.slice(0, 4));
      });
    });
  }

  test("a right click on it changes nothing", async ({ page }) => {
    await openWithBest(page);
    await page.keyboard.type((await shownText(page)).slice(0, 3));
    await raceSwitch(page).click({ button: "right" });
    await expect(raceSwitch(page)).toBeChecked();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).not.toHaveValue("");
  });

  test("comes after Restart, and moving to it with Tab is leaving", async ({ page }) => {
    await openWithBest(page);
    await page.keyboard.type((await shownText(page)).slice(0, 5));
    await page.keyboard.press("Tab");
    await expect(restartButton(page)).toBeFocused();
    await expect(message(page)).toHaveText("");
    await page.keyboard.press("Tab");
    await expect(raceSwitch(page)).toBeFocused();
    await expect(message(page)).toHaveText(cancelNote);
    for (const stop of [restartButton(page), field(page), option(page, "Office"), option(page, "15s")]) {
      await page.keyboard.press("Shift+Tab");
      await expect(stop).toBeFocused();
    }
  });

  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    test(`with ${reducedMotion} for motion, starts ${reducedMotion === "reduce" ? "off" : "on"}, and a choice counts more`, async ({ page }) => {
      const isOn = reducedMotion !== "reduce";
      await page.emulateMedia({ reducedMotion });
      await openWithBest(page);
      await expect(raceSwitch(page)).toBeChecked({ checked: isOn });
      await page.keyboard.type((await shownText(page))[0]);
      await page.clock.runFor(1000);
      await expect(ghost(page)).toHaveCount(isOn ? 1 : 0);
      // Nothing is remembered before there is a choice.
      expect(await saved(page, "options")).toBeNull();

      await raceSwitch(page).click();
      expect(await saved(page, "options")).toEqual({ seconds: 15, type: "office", race: !isOn });
      await page.reload();
      await expect(raceSwitch(page)).toBeChecked({ checked: !isOn });
      // It counts for the other times and texts too.
      await option(page, "Plain").click();
      await play(page, evenly(await shownText(page), 30, 100));
      await againButton(page).click();
      await expect(raceSwitch(page)).toBeChecked({ checked: !isOn });
      expect(await saved(page, "options")).toEqual({ seconds: 15, type: "plain", race: !isOn });
    });
  }

  test("old and damaged options stay valid", async ({ page }) => {
    await openWithBest(page);
    for (const race of ["", ',"race":null', ',"race":"no"', ',"race":0', ',"race":[]']) {
      await save(page, "options", `{"seconds":15,"type":"office"${race}}`);
      await page.reload();
      await expect(raceSwitch(page), race).toBeChecked();
    }
  });

  for (const [width, height] of [[320, 568], [360, 640], [402, 874], [560, 800], [640, 536], [700, 536], [768, 900], [960, 536], [1440, 900], [2560, 1440]]) {
    test(`at ${width}x${height}, nothing moves during a run, and every message fits next to it`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      await option(page, "No clock").click();
      await page.keyboard.type((await shownText(page)).slice(0, 10));
      await page.clock.runFor(10_000);
      await page.keyboard.insertText((await shownText(page)).slice(10));
      await expectFinished(page);
      await againButton(page).click();

      const parts = ["h1", ".choices >> nth=0", ".choices >> nth=1", ".time", ".box", "footer button", ".controls .choice"];
      const layout = async (when: string) => {
        const { scrollWidth, scrollHeight, cutOff } = await page.evaluate(() => {
          const note = document.querySelector("footer p")!;
          const range = document.createRange();
          range.selectNodeContents(note);
          const [text, controls] = [range, document.querySelector(".controls")!].map((el) => el.getBoundingClientRect());
          const isBeside = innerWidth >= 640;
          const { scrollWidth, scrollHeight } = document.documentElement;
          return { scrollWidth, scrollHeight, cutOff: text.width > 0 && (isBeside ? text.right : text.bottom) > (isBeside ? controls.left : controls.top) };
        });
        expect({ scrollWidth, scrollHeight, cutOff }, when).toEqual({ scrollWidth: width, scrollHeight: height, cutOff: false });
        return Promise.all(parts.map((part) => boxOf(page.locator(part))));
      };
      const before = await layout("before");
      const last = before.at(-1)!;
      expect(last.x + last.width).toBeLessThanOrEqual(width - 20);
      const text = await shownText(page);
      await page.keyboard.type(text[0]);
      expect(await layout("the first key")).toEqual(before);
      for (const isOn of [true, false]) {
        await raceSwitch(page).click();
        await expect(raceSwitch(page)).toBeChecked({ checked: isOn });
        expect(await layout(isOn ? "switched on" : "switched off")).toEqual(before);
      }
      await page.keyboard.insertText(text.slice(1, -1));
      await page.clock.runFor(2000);
      expect(await layout("with the speed")).toEqual(before);
      await page.keyboard.type(wrong);
      await expect(message(page)).toHaveText("Fix the last word, or press Space to finish.");
      expect(await layout("the last word")).toEqual(before);
      await clickOutside(page);
      await expect(message(page)).toHaveText(cancelNote);
      expect(await layout("cancelled")).toEqual(before);
    });
  }

  for (const [width, height] of [[360, 330], [402, 400], [874, 402], [874, 150]]) {
    test(`at ${width}x${height}, is out of sight while typing, and comes back with Tab`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openWithBest(page);
      const places = () => Promise.all([".time", ".box", "footer button"].map((part) => boxOf(page.locator(part))));
      const before = await places();
      await expect(raceSwitch(page)).not.toBeInViewport();
      await page.keyboard.type((await shownText(page)).slice(0, 40));
      await page.clock.runFor(1000);
      expect(await places()).toEqual(before);
      await expect(raceSwitch(page)).not.toBeInViewport();
      for (const name of [".time", ".box", "footer button"]) await expect(page.locator(name)).toBeInViewport({ ratio: 1 });
      for (let i = 0; i < 2; i++) await page.keyboard.press("Tab");
      await expect(raceSwitch(page)).toBeFocused();
      await expect(raceSwitch(page)).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Space");
      await expect(raceSwitch(page)).not.toBeChecked();
      await page.keyboard.press("Shift+Tab");
      await expect(restartButton(page)).toBeFocused();
      await expect(raceSwitch(page)).not.toBeInViewport();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });
  }
});

test.describe("the ghost", () => {
  // Without motion it jumps, so that its place can be read at any moment.
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      if (!localStorage.getItem("typing-test:options")) {
        localStorage.setItem("typing-test:options", '{"seconds":15,"type":"office","race":true}');
      }
    });
    await fixTexts(page);
  });

  for (const width of [360, 960]) {
    test(`is where the best run was at every moment, in another text, at ${width}px`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 874 });
      await openTyping(page);
      const bestText = await shownText(page);
      const steps = unevenRun(bestText);
      await play(page, steps);
      const places = placesOf(bestText, steps);
      expect(places.some(({ place }, i) => i > 0 && place < places[i - 1].place - 1), "it goes back a word").toBe(true);

      await againButton(page).click();
      const text = await shownText(page);
      expect(text).not.toBe(bestText);
      await page.clock.runFor(3000);
      await expect(ghost(page), "it waits for the first letter").toHaveCount(0);
      await page.keyboard.press(wrong);
      let passed = 0;
      // Not in step with the keys of the best run. Now and then this run types on too, also extra letters.
      for (let i = 0; passed < 14_700; i++) {
        const wait = [37, 61, 143][i % 3];
        await page.clock.runFor(wait);
        passed += wait;
        await expect.poll(() => ghostPlace(page), `after ${passed}ms`).toBe(placeAt(places, passed));
        if (i % 9 === 0) await page.keyboard.press(wrong);
        if (i % 40 === 39) await page.keyboard.press("Space");
      }
    });
  }

  test("is always behind the letters and the cursor, faint and not lime, and as thin as the cursor", async ({ page }) => {
    await openWithBest(page);
    await page.keyboard.type((await shownText(page))[0]);
    await page.clock.runFor(1900);
    await expect.poll(() => ghostPlace(page)).toBe(10);
    const look = (selector: string) =>
      page.locator(selector).evaluate((el) => {
        const { backgroundColor, opacity } = getComputedStyle(el);
        const { width, height } = el.getBoundingClientRect();
        return { backgroundColor, opacity: Number(opacity), width, height };
      });
    const [mark, cursor] = [await look(".ghost"), await look(".cursor")];
    expect(mark.backgroundColor).toBe("rgb(245, 245, 245)");
    expect(mark.opacity).toBeLessThan(0.6);
    expect(cursor).toMatchObject({ backgroundColor: lime, width: mark.width, height: mark.height });

    // What is on top, with the ghost pushed over a letter and over the cursor.
    const onTop = await page.evaluate(() => {
      const mark = document.querySelector<HTMLElement>(".ghost")!;
      for (const el of document.querySelectorAll<HTMLElement>(".ghost, .cursor, .text *")) el.style.pointerEvents = "auto";
      document.querySelector<HTMLElement>(".field")!.style.pointerEvents = "none";
      const namesOver = (target: Element) => {
        mark.style.translate = "";
        const [to, from] = [target.getBoundingClientRect(), mark.getBoundingClientRect()];
        mark.style.translate = `${to.left - from.left}px ${to.top - from.top}px`;
        const all = document.elementsFromPoint(to.left + 1, to.top + to.height / 2);
        return [all.indexOf(target), all.indexOf(mark)];
      };
      return [namesOver(document.querySelectorAll(".word")[2].children[0]), namesOver(document.querySelector(".cursor")!)];
    });
    for (const [target, mark] of onTop) {
      expect(target).toBeGreaterThanOrEqual(0);
      expect(mark).toBeGreaterThan(target);
    }
  });

  test("does not show on the letter to type next, ahead and behind of it", async ({ page }) => {
    await openWithBest(page);
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await expect(ghost(page), "both start on the same letter").toBeHidden();
    await page.clock.runFor(200);
    await expect(ghost(page), "ahead").toBeVisible();
    await page.keyboard.type(text[1]);
    await expect(ghost(page), "caught up").toBeHidden();
    await page.keyboard.type(text[2]);
    await expect(ghost(page), "behind").toBeVisible();
    expect(await ghostPlace(page)).toBe(2);
    await page.clock.runFor(200);
    await expect(ghost(page), "caught up again").toBeHidden();
    // At the end of a word, extra letters do not matter: both have the space to type next.
    const end = text.indexOf(" ");
    await page.keyboard.type(text.slice(3, end) + wrong + wrong);
    await expect(ghost(page)).toBeVisible();
    await page.clock.runFor((end - 3) * 200);
    await expect(ghost(page)).toBeHidden();
  });

  test("moves with the rows, and is cut off outside them", async ({ page }) => {
    await page.setViewportSize({ width: 402, height: 874 });
    await openWithBest(page, { letters: 70, wait: 100 });
    const text = await shownText(page);
    await page.keyboard.insertText(text.slice(0, 150));
    await page.clock.runFor(1000);
    // The letter is in a row that has moved up, out of the box.
    await expect.poll(() => ghostPlace(page)).toBe(11);
    const { bottom } = await ghost(page).evaluate((el) => el.getBoundingClientRect());
    expect(bottom).toBeLessThan((await boxOf(page.locator(".rows"))).y);
    await expect(page.locator(".rows")).toHaveCSS("overflow-y", "clip");
    // Turning the phone brings it to the place of its letter there.
    for (const [width, height] of [[874, 402], [320, 568], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => ghostPlace(page), `${width}px`).toBe(11);
    }
  });

  test("stays on its letter when the fonts arrive late", async ({ page }) => {
    let deliver = () => {};
    const isLate = new Promise<void>((done) => (deliver = done));
    await page.route("**/*.woff2", async (route) => {
      await isLate;
      await route.continue();
    });
    await openWithBest(page);
    await page.keyboard.type((await shownText(page))[0]);
    await page.clock.runFor(8000);
    await expect.poll(() => ghostPlace(page)).toBe(41);
    const { x } = await boxOf(ghost(page));
    deliver();
    await expect.poll(async () => (await boxOf(ghost(page))).x, "the other font is in use").not.toBe(x);
    await expect.poll(() => ghostPlace(page)).toBe(41);
  });

  test("glides within a row as fast as the cursor, and jumps to another one", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 402, height: 874 });
    await openWithBest(page);
    await page.keyboard.type((await shownText(page))[0]);
    const cursor = await page.locator(".cursor").evaluate((el) => getComputedStyle(el).transition);
    const seen = new Set<string>();
    let row = (await boxOf(ghost(page))).y;
    for (let i = 0; i < 45; i++) {
      await page.clock.runFor(200);
      await expect.poll(async () => (await stillness(page), ghostPlace(page))).toBe(i + 2);
      const { y } = await boxOf(ghost(page));
      const transition = await ghost(page).evaluate((el) => getComputedStyle(el).transition);
      if (Math.abs(y - row) > 5) {
        seen.add("jump");
        expect(transition).not.toMatch(/0\.\d+s/);
      } else {
        seen.add("glide");
        expect(transition).toBe(cursor);
      }
      row = y;
    }
    expect([...seen].sort()).toEqual(["glide", "jump"]);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(ghost(page)).toHaveCSS("transition-duration", "0s");
  });

  test("never slides to its place when it is switched on again in the middle of a run", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 402, height: 874 });
    await openWithBest(page);
    await page.evaluate(() => {
      const root = document.documentElement;
      root.dataset.glides = "0";
      document.addEventListener("transitionrun", ({ target }) => {
        if ((target as Element).matches(".ghost")) root.dataset.glides = String(Number(root.dataset.glides) + 1);
      });
    });
    const glides = () => page.locator("html").getAttribute("data-glides");
    await page.keyboard.type((await shownText(page))[0]);
    const rows = new Set<number>();
    let passed = 0;
    const wait = async (time: number) => {
      await page.clock.runFor(time);
      passed += time;
    };
    // Off for less than a letter, for a few letters in the same row, and into another row.
    for (const [before, off] of [[500, 100], [400, 1000], [2000, 100], [900, 600], [1000, 2500], [100, 100]]) {
      await wait(before);
      await stillness(page);
      await raceSwitch(page).click();
      await wait(off);
      const glidesBefore = await glides();
      await raceSwitch(page).click();
      await expect(ghost(page)).toHaveCount(1);
      expect(await ghostPlace(page), `at once, after ${passed}ms`).toBe(Math.floor(passed / 200) + 1);
      await stillness(page);
      expect(await glides(), `after ${passed}ms`).toBe(glidesBefore);
      rows.add(Math.round((await boxOf(ghost(page))).y));
    }
    expect(rows.size, "in more than one row").toBeGreaterThan(1);
    // After that, it glides again.
    const glidesBefore = await glides();
    await wait(200);
    await expect.poll(glides).not.toBe(glidesBefore);
  });

  test("disappears when the best run is done with its text", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await page.clock.runFor(4000);
    await page.keyboard.insertText(text.slice(1, -1));
    await page.clock.runFor(1000);
    await page.keyboard.type(text.at(-1)!);
    await expectFinished(page);
    expect((await results(page)).best).toBeGreaterThan(300);
    await againButton(page).click();
    await page.keyboard.type((await shownText(page))[0]);
    await page.clock.runFor(4999);
    await expect(ghost(page)).toBeVisible();
    await page.clock.runFor(1);
    await expect(ghost(page)).toHaveCount(0);
    await expect(raceSwitch(page)).toBeChecked();
    await page.clock.runFor(5000);
    await expect(ghost(page)).toHaveCount(0);
  });

  test("stops at the end of a shorter text until its run is over", async ({ page }) => {
    await openTyping(page);
    await option(page, "No clock").click();
    // One with many words, and then one with fewer.
    const countWords = async () => (await shownText(page)).split(" ").length;
    while ((await countWords()) < 28) await restartButton(page).click();
    const long = await shownText(page);
    await page.keyboard.type(long[0]);
    await page.clock.runFor(1000);
    await page.keyboard.insertText(long.slice(1, -1));
    await page.clock.runFor(9000);
    await page.keyboard.type(long.at(-1)!);
    await againButton(page).click();
    while ((await shownText(page)).length > long.length - 20) await restartButton(page).click();
    const short = await shownText(page);
    await page.keyboard.type(short[0]);
    await page.clock.runFor(2000);
    await expect.poll(() => ghostPlace(page)).toBe(short.length);
    await page.keyboard.insertText(short.slice(1, -1));
    await expect(ghost(page)).toBeVisible();
    await page.keyboard.type(wrong);
    await expect(ghost(page), "both are at the end").toBeHidden();
    await page.keyboard.press("Backspace");
    await expect(ghost(page)).toBeVisible();
    await page.clock.runFor(7999);
    expect(await ghostPlace(page)).toBe(short.length);
    await page.clock.runFor(1);
    await expect(ghost(page)).toHaveCount(0);
  });

  test("a later best takes its place, and each time and text has its own", async ({ page }) => {
    await openWithBest(page, { letters: 30, wait: 100 });
    const afterASecond = async () => {
      await page.keyboard.type((await shownText(page))[0]);
      await page.clock.runFor(1000);
      return ghostPlace(page);
    };
    await expect.poll(afterASecond).toBe(11);
    await restartButton(page).click();
    // Slower, so the ghost stays the same.
    await play(page, evenly(await shownText(page), 20, 50));
    await againButton(page).click();
    expect(await afterASecond()).toBe(11);
    await restartButton(page).click();
    await play(page, evenly(await shownText(page), 60, 50));
    await againButton(page).click();
    expect(await afterASecond()).toBe(21);

    await option(page, "Picky").click();
    await play(page, evenly(await shownText(page), 40, 250));
    await againButton(page).click();
    expect(await afterASecond()).toBe(5);
    await option(page, "Office").click();
    expect(await afterASecond()).toBe(21);
  });

  test("the bests keep their format, and the run is saved next to them", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await play(page, evenly(text, 25, 100));
    expect(await saved(page, "bests")).toEqual({ "15-office": 20 });
    const { text: savedText, keys } = await saved(page, "best-run:15-office");
    expect(savedText).toBe(text);
    expect(keys.map(([key]: [string]) => key).join("")).toBe(text.slice(0, 25));
    expect(keys[0][1]).toBe(0);
  });

  test("a best from an earlier version, a damaged run, or another best shows no ghost and breaks nothing", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", ({ message }) => problems.push(message));
    await openTyping(page);
    await play(page, evenly(await shownText(page), 50, 100));
    const good = (await page.evaluate(() => localStorage.getItem("typing-test:best-run:15-office")))!;
    const run = JSON.parse(good);
    const change = (part: object) => JSON.stringify({ ...run, ...part });
    const damaged = {
      "no run": null,
      "empty": "",
      "cut off": good.slice(0, -20),
      "null": "null",
      "a list": "[]",
      "a number": "7",
      "a text": '"text"',
      "no keys": change({ keys: undefined }),
      "keys that are a number": change({ keys: 5 }),
      "no text": change({ text: undefined }),
      "a text that is null": change({ text: null }),
      "an empty text": change({ text: "" }),
      "another text": change({ text: "another text with the same keys" }),
      "an empty list of keys": change({ keys: [] }),
      "keys without times": change({ keys: run.keys.map(([key]: [string]) => [key]) }),
      "keys that are null": change({ keys: [null, ...run.keys] }),
      "times that are texts": change({ keys: run.keys.map(([key, time]: [string, number]) => [key, String(time)]) }),
      "half of the keys": change({ keys: run.keys.slice(0, 25) }),
    };
    const expectNoGhost = async (what: string) => {
      await page.reload();
      await expect(page.locator(".best"), what).toHaveText("Best: 40 WPM");
      await expect(raceSwitch(page), what).toHaveCount(0);
      await page.keyboard.type((await shownText(page)).slice(0, 5));
      await page.clock.runFor(1000);
      await expect(ghost(page), what).toHaveCount(0);
      await expect(page.locator(".numbers"), what).toContainText("WPM");
    };
    for (const [what, value] of Object.entries(damaged)) {
      if (value === null) await page.evaluate(() => localStorage.removeItem("typing-test:best-run:15-office"));
      else await save(page, "best-run:15-office", value);
      await expectNoGhost(what);
    }

    // The best of another tab with an older version of the game.
    await save(page, "best-run:15-office", good);
    await page.reload();
    await expect(raceSwitch(page), "the good run is accepted").toBeVisible();
    await save(page, "bests", '{"15-office":41}');
    await page.reload();
    await expect(raceSwitch(page)).toHaveCount(0);
    // Also when it is noticed at the end of a run.
    await save(page, "bests", '{"15-office":40}');
    await page.reload();
    await expect(raceSwitch(page)).toBeVisible();
    await save(page, "bests", '{"15-office":90}');
    await play(page, evenly(await shownText(page), 60, 100));
    expect((await results(page)).best).toBe(90);
    await againButton(page).click();
    await expect(raceSwitch(page)).toHaveCount(0);

    // Beating the best brings a ghost again.
    await play(page, evenly(await shownText(page), 120, 50));
    await againButton(page).click();
    await expect(raceSwitch(page)).toBeVisible();
    expect(problems).toEqual([]);
  });

  for (const blocked of ["everything", "writing", "only the runs"]) {
    test(`with ${blocked} blocked, it works until the page closes`, async ({ page }) => {
      const problems: string[] = [];
      page.on("pageerror", ({ message }) => problems.push(message));
      await page.addInitScript((blocked) => {
        const refuse = () => {
          throw new DOMException("blocked", "QuotaExceededError");
        };
        if (blocked === "everything") Object.defineProperty(window, "localStorage", { get: refuse });
        else if (blocked === "writing") Storage.prototype.setItem = refuse;
        else {
          // As if the storage was almost full.
          const { setItem } = Storage.prototype;
          Storage.prototype.setItem = function (name, value) {
            return name.includes("best-run") ? refuse() : setItem.call(this, name, value);
          };
        }
      }, blocked);
      await openTyping(page);
      await play(page, evenly(await shownText(page), 50, 100));
      await againButton(page).click();
      // Reduced motion is on, and the choice could not be saved before.
      if (!(await raceSwitch(page).isChecked())) await raceSwitch(page).click();
      await page.keyboard.type((await shownText(page))[0]);
      await page.clock.runFor(1000);
      await expect.poll(() => ghostPlace(page)).toBe(11);
      await page.reload();
      await expect(raceSwitch(page)).toHaveCount(0);
      expect(problems).toEqual([]);
    });
  }

  // As a real browser: times with fractions, and a number on screen that is rounded.
  test("a sound run is never refused because of rounding", async ({ page }) => {
    await openTyping(page);
    await option(page, "No clock").click();
    for (let i = 0; i < 12; i++) {
      const text = await shownText(page);
      await page.evaluate((offset) => {
        // Gives every event a time with a fraction.
        const { get } = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp")!;
        const real = (window as { realStamp?: () => number }).realStamp ?? get!;
        Object.assign(window, { realStamp: real });
        Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get() { return real.call(this) + offset; } });
      }, 0.1 + i * 0.0700000001);
      const pieces = text.match(/.{1,9}/g)!;
      for (const piece of pieces) {
        await page.keyboard.insertText(piece);
        await page.clock.runFor(1000 - i * 60);
      }
      await expectFinished(page);
      await againButton(page).click();
      await expect(raceSwitch(page), `run ${i}`).toBeVisible();
    }
  });

  test("a message is told only about the start, and the switch has a name and a state", async ({ page }) => {
    await listen(page);
    await openWithBest(page);
    await told(page);
    const text = await shownText(page);
    const tree = await page.locator("main").ariaSnapshot();
    expect(tree).toContain('checkbox "Race your best" [checked]');
    expect(tree.indexOf("Restart")).toBeLessThan(tree.indexOf("Race your best"));
    await page.keyboard.type(text[0]);
    await page.clock.runFor(5000);
    await expect(ghost(page)).toBeVisible();
    expect(await told(page)).toEqual(["Run started."]);
    const during = await page.locator("main").ariaSnapshot();
    expect(during.replace(/\d+s$|\d+ WPM/gm, "")).not.toMatch(/ghost/i);
    expect(during.split(text)).toHaveLength(2);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`can be seen in a ${colorScheme} contrast theme of Windows, and told from the cursor`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      await openWithBest(page);
      await page.keyboard.type((await shownText(page))[0]);
      await page.clock.runFor(2000);
      const text = await page.locator("h1").evaluate((el) => getComputedStyle(el).color);
      await expect(ghost(page)).toHaveCSS("border-left-style", "dotted");
      await expect(ghost(page)).toHaveCSS("border-left-color", text);
      await expect(ghost(page)).toHaveCSS("border-left-width", "2px");
      await expect(page.locator(".cursor")).toHaveCSS("border-left-style", "none");
      // Really on the screen, and not under a background: its middle part, with and without it.
      const { x, y, height } = await boxOf(ghost(page));
      const clip = { x: Math.floor(x), y: Math.round(y + height / 4), width: 3, height: Math.round(height / 2) };
      const isOnScreen = await page.screenshot({ clip });
      await ghost(page).evaluate((el) => (el.style.visibility = "hidden"));
      expect(isOnScreen.equals(await page.screenshot({ clip }))).toBe(false);
      await expect(page.locator(".right").first()).toHaveCSS("color", text);
      const colourOf = (place: Locator) => place.evaluate((el) => getComputedStyle(el).backgroundColor);
      const isOn = await colourOf(raceSwitch(page));
      await raceSwitch(page).click();
      expect(await colourOf(raceSwitch(page))).not.toBe(isOn);
    });
  }

  test("a run is raced to its end, and the next one races it if it was better", async ({ page }) => {
    await openWithBest(page, { letters: 50, wait: 200 });
    await play(page, evenly(await shownText(page), 100, 100));
    await expect(page.locator(".stat").last()).toHaveText("80 New best");
    await expect(ghost(page)).toHaveCount(0);
    await againButton(page).click();
    await page.keyboard.type((await shownText(page))[0]);
    await page.clock.runFor(1000);
    await expect.poll(() => ghostPlace(page)).toBe(11);
  });
});

/** What a replay shows: the numbers, and every letter with its colour, up to the cursor. */
const shownRun = (page: Page) =>
  screen(page).evaluate((screen) => ({
    numbers: [...screen.querySelectorAll(".numbers > *")].map((el) => el.textContent),
    words: [...screen.querySelectorAll(".word")].map((word) =>
      [...word.children].map((letter) => letter.textContent! + { right: "+", wrong: "-", "": "" }[letter.className]).join(""),
    ),
    cursor: screen.querySelector<HTMLElement>(".cursor")!.style.translate,
  }));

async function openReplay(page: Page) {
  await evidenceButton(page).click();
  await expect(backButton(page)).toBeFocused();
}

test.describe("the replay", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await fixTexts(page);
  });

  test("shows what the run showed at every moment, and ends in the same state", async ({ page }) => {
    test.setTimeout(60_000);
    await openTyping(page);
    const text = await shownText(page);
    const steps = unevenRun(text);
    // What the screen of the run showed after each key, and just after each second.
    const seen: { time: number; state: Awaited<ReturnType<typeof shownRun>> }[] = [];
    let passed = 0;
    const lookAt = async (time: number) => {
      while (passed < time) {
        const next = Math.min(time, (Math.floor(passed / 1000) + 1) * 1000);
        await page.clock.runFor(next - passed);
        passed = next;
        if (passed % 1000 === 0 && passed < 15_000) {
          await expect(page.locator(".time")).toHaveText(`${15 - passed / 1000}s`);
          seen.push({ time: passed, state: await shownRun(page) });
        }
      }
    };
    for (const { key, wait } of steps) {
      await lookAt(passed + wait);
      await press(page, key);
      seen.push({ time: passed, state: await shownRun(page) });
    }
    await lookAt(14_999);
    await page.clock.runFor(1);
    await expectFinished(page);
    const { wpm, accuracy } = await results(page);
    expect(accuracy).toBeLessThan(100);

    await openReplay(page);
    await expect(message(page)).toHaveText(playing);
    let played = 0;
    for (const { time, state } of seen) {
      await page.clock.runFor(time - played);
      played = time;
      // Two things can happen in the same millisecond. Then only the last one shows.
      const last = seen.findLast((other) => other.time === time)!.state;
      await expect.poll(() => shownRun(page), `after ${time}ms`).toEqual(last);
      expect(state.words).toHaveLength(last.words.length);
    }
    const end = seen.at(-1)!.state;
    await page.clock.runFor(14_999 - played);
    await expect(message(page)).toHaveText(playing);
    await page.clock.runFor(1);
    await expect(message(page)).toHaveText(over);
    expect(await shownRun(page)).toEqual({ ...end, numbers: ["0s", `${wpm} WPM`, `${accuracy}% accuracy`] });
    // It stays there.
    await page.clock.runFor(60_000);
    expect(await shownRun(page)).toEqual({ ...end, numbers: ["0s", `${wpm} WPM`, `${accuracy}% accuracy`] });
  });

  test("of a single letter waits until the time is up", async ({ page }) => {
    await openTyping(page);
    await play(page, [{ key: wrong, wait: 0 }]);
    await openReplay(page);
    await expect(screen(page, ".wrong")).toHaveCount(1);
    await page.clock.runFor(14_999);
    await expect(message(page)).toHaveText(playing);
    expect((await shownRun(page)).numbers).toEqual(["1s", "0 WPM"]);
    await page.clock.runFor(1);
    await expect(message(page)).toHaveText(over);
    expect((await shownRun(page)).numbers).toEqual(["0s", "0 WPM", "0% accuracy"]);
  });

  test("of a text that was done early ends there", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await page.clock.runFor(3400);
    await page.keyboard.insertText(text.slice(1));
    await expectFinished(page);
    const { wpm } = await results(page);
    await openReplay(page);
    await page.clock.runFor(3399);
    await expect(message(page)).toHaveText(playing);
    await expect(screen(page, ".right")).toHaveCount(1);
    await page.clock.runFor(1);
    await expect(message(page)).toHaveText(over);
    expect((await shownRun(page)).numbers).toEqual(["12s", `${wpm} WPM`, "100% accuracy"]);
    await expect(screen(page, ".right")).toHaveCount(text.replaceAll(" ", "").length);
  });

  test("of a run without a clock counts the words, also with a pause of an hour and a wrong last word", async ({ page }) => {
    await openTyping(page);
    await option(page, "No clock").click();
    const text = await shownText(page);
    const count = text.split(" ").length;
    const first = text.indexOf(" ") + 1;
    await page.keyboard.type(text.slice(0, first));
    await page.clock.runFor(3_600_000);
    await page.keyboard.insertText(`${text.slice(first, -1)}${wrong}`);
    await page.clock.runFor(500);
    await page.keyboard.press("Space");
    await expectFinished(page);
    const { wpm, accuracy } = await results(page);
    await openReplay(page);
    await page.clock.runFor(1000);
    await expect.poll(async () => (await shownRun(page)).numbers).toEqual([`1/${count}`, `${Math.round(first * 12)} WPM`]);
    await page.clock.runFor(3_599_000);
    await expect.poll(async () => (await shownRun(page)).numbers[0]).toBe(`${count - 1}/${count}`);
    await expect(message(page)).toHaveText(playing);
    await page.clock.runFor(500);
    await expect(message(page)).toHaveText(over);
    expect((await shownRun(page)).numbers).toEqual([`${count}/${count}`, `${wpm} WPM`, `${accuracy}% accuracy`]);
    await expect(screen(page, ".wrong")).toHaveCount(1);
  });

  test("of a text that arrived all at once ends at once", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.insertText(await shownText(page));
    await expectFinished(page);
    await openReplay(page);
    await expect(message(page)).toHaveText(over);
    expect((await shownRun(page)).numbers).toEqual(["15s", "0 WPM", "100% accuracy"]);
    await backButton(page).click();
    await expect(verdict(page)).toBeVisible();
  });

  test("has no ghost, no field and no Caps Lock warning, and fades nothing", async ({ page }) => {
    await openWithBest(page);
    await play(page, evenly(await shownText(page), 30, 100));
    await openReplay(page);
    await page.clock.runFor(2000);
    await expect(screen(page, ".right")).not.toHaveCount(0);
    await backButton(page).evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "CapsLock", bubbles: true, modifierCapsLock: true })),
    );
    for (const gone of [ghost(page), page.getByRole("textbox"), page.getByRole("checkbox"), page.locator(".caps-lock")]) {
      await expect(gone).toHaveCount(0);
    }
    await expect(page.locator(".options")).toHaveCSS("opacity", "1");
  });

  test("everything is as before after it, and it can be seen again from the start", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => (navigator.clipboard.writeText = () => Promise.resolve()));
    await openWithBest(page, { letters: 50 });
    await play(page, unevenRun(await shownText(page)));
    await stillness(page);
    await copyButton(page).click();
    await expect(page.getByText("Copied.")).toBeVisible();
    const storage = () => page.evaluate(() => JSON.stringify(localStorage));
    const parts = () =>
      page.locator(".results").evaluate((results) =>
        [...results.querySelectorAll("*")].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return `${el.className} ${el.textContent} ${x} ${y} ${width} ${height}`;
        }),
      );
    const [before, storedBefore] = [await parts(), await storage()];
    for (const wait of [2000, 16_000]) {
      await openReplay(page);
      await expect(screen(page, ".word").first().locator(".right")).toHaveCount(1);
      await page.clock.runFor(wait);
      await expect(message(page)).toHaveText(wait > 15_000 ? over : playing);
      await page.keyboard.press("Enter");
      await expect(evidenceButton(page)).toBeFocused();
      // At once: the parts do not rise again.
      expect(await page.evaluate(() => document.querySelector(".results")!.getAnimations({ subtree: true }).length)).toBe(0);
      expect(await parts()).toEqual(before);
      expect(await storage()).toBe(storedBefore);
      // And keys work at once.
      await page.keyboard.press("Tab");
      await expect(copyButton(page)).toBeFocused();
    }
    await againButton(page).click();
    await expect(field(page)).toBeFocused();
    await expect(raceSwitch(page)).toBeVisible();
  });

  test("the line to copy by hand is still there after it", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await openTyping(page);
    await play(page, evenly(await shownText(page), 20, 100));
    await copyButton(page).click();
    const line = page.getByRole("textbox", { name: "Copy it by hand:" });
    const text = await line.inputValue();
    await openReplay(page);
    await expect(line).toBeHidden();
    await backButton(page).click();
    await expect(line).toHaveValue(text);
    await expect(evidenceButton(page)).toBeFocused();
  });

  for (const key of ["Enter", "Space"]) {
    test(`holding ${key} on one of its two buttons does not press the other`, async ({ page }) => {
      await openTyping(page);
      await play(page, evenly(await shownText(page), 20, 100));
      await page.clock.runFor(800);
      await page.keyboard.press("Tab");
      await expect(evidenceButton(page)).toBeFocused();
      for (const [target, other] of [[backButton(page), evidenceButton(page)], [evidenceButton(page), backButton(page)]]) {
        for (let i = 0; i < 6; i++) await page.keyboard.down(key);
        await page.keyboard.up(key);
        await expect(target).toBeFocused();
        await page.clock.runFor(1000);
        await expect(target).toBeFocused();
        await expect(other).toBeHidden();
      }
    });
  }

  test("the button does nothing in the first 0.8 seconds of the results, except with the mouse", async ({ page }) => {
    await openTyping(page);
    await play(page, evenly(await shownText(page), 20, 100));
    await evidenceButton(page).focus();
    await page.clock.runFor(799);
    for (const key of ["Enter", "Space"]) await page.keyboard.press(key);
    await expect(verdict(page)).toBeVisible();
    await page.clock.runFor(1);
    await page.keyboard.press("Enter");
    await expect(backButton(page)).toBeFocused();
    await backButton(page).click();
    await againButton(page).click();
    await play(page, evenly(await shownText(page), 20, 100));
    await evidenceButton(page).click();
    await expect(backButton(page)).toBeFocused();
  });

  test("the options start a new round, also with the arrow keys", async ({ page }) => {
    await openTyping(page);
    await play(page, evenly(await shownText(page), 40, 100));
    await openReplay(page);
    await page.clock.runFor(1000);
    // The one that is chosen already changes nothing.
    await option(page, "Office").click();
    await expect(message(page)).toHaveText(playing);
    await option(page, "Picky").click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("");
    await expect(page.getByText(playing)).toHaveCount(0);
    await page.clock.runFor(20_000);
    await expect(page.locator(".time")).toHaveText("15s");
    await play(page, evenly(await shownText(page), 40, 100));
    await openReplay(page);
    await page.clock.runFor(800);
    await page.keyboard.press("Shift+Tab");
    await expect(option(page, "Picky")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowRight");
    await expect(option(page, "30s")).toBeChecked();
    await expect(option(page, "30s")).toBeFocused();
    await expect(page.getByText("Click here to type.")).toBeVisible();
  });

  test("a hidden tab pauses it, and it goes on where it was", async ({ page }) => {
    await openTyping(page);
    await play(page, evenly(await shownText(page), 60, 200));
    await openReplay(page);
    await page.clock.runFor(2350);
    const typed = screen(page, ".right, .wrong");
    const cursor = async () => (await shownRun(page)).cursor;
    // Becoming visible without having been hidden changes nothing.
    await setHidden(page, false);
    const [count, place] = [await typed.count(), await cursor()];
    for (const wait of [500, 60_000]) {
      await setHidden(page, true);
      await page.clock.runFor(wait);
      expect(await cursor()).toBe(place);
      await setHidden(page, false);
    }
    await page.clock.runFor(49);
    expect(await typed.count()).toBe(count);
    expect(await cursor()).toBe(place);
    await page.clock.runFor(1);
    await expect.poll(cursor).not.toBe(place);
    await page.clock.runFor(15_000 - 2400 - 1);
    await expect(message(page)).toHaveText(playing);
    await page.clock.runFor(1);
    await expect(message(page)).toHaveText(over);
    await setHidden(page, true);
    await setHidden(page, false);
    await page.clock.runFor(100);
    await expect(message(page)).toHaveText(over);
  });

  test("is told to screen readers once at the start and once at the end, with the text once", async ({ page }) => {
    await listen(page);
    await openTyping(page);
    const text = await shownText(page);
    await play(page, unevenRun(text));
    const line = (await verdict(page).textContent())!;
    await told(page);
    await openReplay(page);
    await page.clock.runFor(1);
    expect(await told(page)).toEqual([playing]);
    await page.clock.runFor(14_000);
    expect(await told(page)).toEqual([]);
    const tree = await page.locator("main").ariaSnapshot();
    const order = ['radio "Picky"', playing, text, 'button "Back to results"'].map((part) => tree.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const part of [playing, text]) expect(tree.split(part), part).toHaveLength(2);
    expect(tree).not.toContain(line);
    await page.clock.runFor(1000);
    await expect(message(page)).toHaveText(over);
    expect(await told(page)).toEqual([over]);
    await backButton(page).click();
    await page.clock.runFor(2000);
    expect(await told(page)).toEqual([]);
    expect((await page.locator("main").ariaSnapshot()).split(line)).toHaveLength(2);
  });

  test("axe finds nothing serious, also with the switch", { tag: "@timing" }, async ({ page }) => {
    await page.goto(typingUrl);
    await option(page, "No clock").click();
    await page.keyboard.insertText((await shownText(page)).slice(0, 20));
    await page.waitForTimeout(2500);
    await page.keyboard.insertText((await shownText(page)).slice(20));
    await expectFinished(page);
    await evidenceButton(page).click();
    expect(await seriousProblems(page), "playing").toEqual([]);
    await expect(message(page)).toHaveText(over);
    expect(await seriousProblems(page), "at the end").toEqual([]);
    await backButton(page).click();
    expect(await seriousProblems(page), "back").toEqual([]);
    await againButton(page).click();
    await expect(raceSwitch(page)).toBeVisible();
    await raceSwitch(page).click();
    await expect(raceSwitch(page)).toBeChecked();
    await page.keyboard.type((await shownText(page))[0]);
    expect(await seriousProblems(page), "racing").toEqual([]);
  });

  for (const [width, height] of [[320, 568], [360, 640], [402, 874], [560, 800], [640, 536], [768, 900], [960, 536], [1440, 900], [2560, 1440]]) {
    test(`at ${width}x${height}, the heading, the options and the button stay in place, and everything fits`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      const fixed = [page.locator("h1"), ...(await page.locator(".choices").all())];
      const boxes = (places: Locator[]) => Promise.all(places.map(boxOf));
      const [before, typing] = [await boxes(fixed), await boxes([".time", ".box"].map((part) => page.locator(part)))];
      // The longest numbers a run can really have.
      await page.keyboard.insertText((await shownText(page)).slice(0, 240));
      await page.clock.runFor(15_000);
      await expectFinished(page);
      await openReplay(page);
      const expectFit = async () => {
        (await boxes(fixed)).forEach((box, i) => {
          for (const side of ["x", "y", "width", "height"] as const) {
            expect(Math.abs(box[side] - before[i][side]), `${side} of ${i}`).toBeLessThanOrEqual(1);
          }
        });
        expect(await boxes([".time", ".box"].map((part) => screen(page, part)))).toEqual(typing);
        const { scrollWidth, scrollHeight, right } = await page.evaluate(() => {
          const { scrollWidth, scrollHeight } = document.documentElement;
          const parts = [...document.querySelectorAll(".screen:not([hidden]) .numbers > *")];
          return { scrollWidth, scrollHeight, right: Math.max(...parts.map((el) => el.getBoundingClientRect().right)) };
        });
        expect({ scrollWidth, scrollHeight }).toEqual({ scrollWidth: width, scrollHeight: height });
        expect(right).toBeLessThanOrEqual(width - 20);
        return boxOf(backButton(page));
      };
      const back = await expectFit();
      await page.clock.runFor(15_000);
      await expect(message(page)).toHaveText(over);
      expect(await expectFit(), "the button never moves").toEqual(back);
    });
  }

  for (const [width, height] of [[360, 330], [402, 400], [874, 402], [874, 150]]) {
    test(`at ${width}x${height}, the current line, the numbers and the button are in view`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await play(page, evenly(await shownText(page), 140, 80));
      await openReplay(page);
      const expectInView = async () => {
        for (const part of [".numbers", ".box", "footer p", "button"]) await expect(screen(page, part)).toBeInViewport({ ratio: 1 });
        const { cursor, rows } = await screen(page).evaluate((screen) => {
          const [cursor, rows] = [".cursor", ".rows"].map((part) => screen.querySelector(part)!.getBoundingClientRect());
          return { cursor: [cursor.top, cursor.bottom], rows: [rows.top, rows.bottom] };
        });
        expect(cursor[0]).toBeGreaterThanOrEqual(rows[0]);
        expect(cursor[1]).toBeLessThanOrEqual(rows[1]);
        expect(await page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight])).toEqual([0, height]);
      };
      await expectInView();
      // A click on the empty page does not bring the options into the way.
      await clickOutside(page);
      for (let i = 0; i < 4; i++) {
        await page.clock.runFor(4000);
        await expectInView();
      }
      await expect(message(page)).toHaveText(over);
      await backButton(page).focus();
      await page.keyboard.press("Shift+Tab");
      await expect(option(page, "Office")).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Tab");
      await expectInView();
      await page.keyboard.press("Enter");
      await expect(evidenceButton(page)).toBeFocused();
      await expect(evidenceButton(page)).toBeInViewport({ ratio: 1 });
    });
  }

  for (const [width, height] of [[1024, 400], [874, 402], [402, 400], [360, 330]]) {
    test(`at ${width}x${height}, the first click on the button counts, also from the options`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await play(page, evenly(await shownText(page), 40, 100));
      for (const [wait, note] of [[1000, playing], [15_000, over]] as const) {
        await openReplay(page);
        await page.clock.runFor(wait);
        await expect(message(page)).toHaveText(note);
        await page.keyboard.press("Shift+Tab");
        await expect(option(page, "Office")).toBeFocused();
        await backButton(page).hover();
        const before = await boxOf(backButton(page));
        await page.mouse.down();
        expect(await boxOf(backButton(page)), "it stays under the mouse").toEqual(before);
        await page.mouse.up();
        await expect(verdict(page)).toBeVisible();
        await expect(evidenceButton(page)).toBeFocused();
      }
    });
  }

  test("inside a page, Tab leaves it, and Escape reaches the page", async ({ page }) => {
    const game = await openFramed(page);
    await game.getByRole("textbox").click();
    await page.keyboard.type("a");
    await page.clock.runFor(16_000);
    await game.getByRole("button", { name: "See the evidence" }).click();
    const back = game.getByRole("button", { name: "Back to results" });
    await expect(back).toBeFocused();
    await game.evaluate(() =>
      window.addEventListener("keydown", ({ key, defaultPrevented }) => {
        if (key === "Escape" && !defaultPrevented) document.documentElement.dataset.escape = "free";
      }),
    );
    await page.keyboard.press("Escape");
    await expect(game.locator("html")).toHaveAttribute("data-escape", "free");
    await expect(back).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "After", exact: true })).toBeFocused();
    for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Before", exact: true })).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe("the replay on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 402, height: 874 } });

  test("starts and stops with a tap, but not in the first 0.8 seconds", async ({ page }) => {
    await openTyping(page);
    await field(page).tap();
    await play(page, evenly(await shownText(page), 30, 100));
    await stillness(page);
    await page.clock.runFor(799);
    await evidenceButton(page).tap();
    await expect(verdict(page)).toBeVisible();
    await page.clock.runFor(1);
    await evidenceButton(page).tap();
    await expect(backButton(page)).toBeFocused();
    // The phone turns halfway.
    await page.setViewportSize({ width: 874, height: 402 });
    await page.clock.runFor(1000);
    await expect(screen(page, ".box")).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 402, height: 874 });
    await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
    await backButton(page).tap();
    await expect(evidenceButton(page)).toBeFocused();
    await expect(verdict(page)).toBeVisible();
  });
});

test.describe("in real time", { tag: "@timing" }, () => {
  /** Notes the place of the ghost in every frame, and the time of every key, in milliseconds. */
  const watch = (page: Page) =>
    page.addInitScript(() => {
      const keys: number[] = [];
      const frames: { time: number; x: number; y: number }[] = [];
      Object.assign(window, { keys, frames });
      window.addEventListener("keydown", ({ timeStamp }) => keys.push(timeStamp), true);
      const look = () => {
        const mark = document.querySelector(".ghost");
        const text = document.querySelector(".text");
        if (mark && text) {
          const [box, origin] = [mark.getBoundingClientRect(), text.getBoundingClientRect()];
          frames.push({ time: performance.now(), x: box.left - origin.left, y: box.top - origin.top });
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  type Watched = { keys: number[]; frames: { time: number; x: number; y: number }[] };

  test("the ghost reaches each letter within 100ms of the best run, also while it glides", async ({ page }) => {
    test.setTimeout(60_000);
    await fixTexts(page);
    await watch(page);
    await page.goto(typingUrl);
    await page.evaluate(() => document.fonts.ready);
    const bestText = await shownText(page);
    for (const [i, key] of [...bestText.slice(0, 60)].entries()) {
      await press(page, key);
      await page.waitForTimeout([60, 150, 90, 220][i % 4]);
    }
    await expect(verdict(page)).toBeVisible({ timeout: 15_000 });
    const best = (await page.evaluate(() => (window as unknown as Watched).keys)).slice(0, 60);
    await page.waitForTimeout(900);
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    const text = await shownText(page);
    /** Where the ghost should be at each place, from the left and the top of the text. */
    const spots = await page.locator(".text").evaluate((text) => {
      const origin = text.getBoundingClientRect();
      return [...text.querySelectorAll(".word")].flatMap((word) => {
        const letters = [...word.children].map((letter) => letter.getBoundingClientRect());
        const y = letters[0].top + letters[0].height / 2 - origin.top;
        return [...letters.map(({ left }) => left), letters.at(-1)!.right].map((x) => ({ x: x - origin.left - 2, y }));
      });
    });
    await page.evaluate(() => (window as unknown as Watched).keys.splice(0));
    await page.keyboard.press(text[0]);
    await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
    const { keys, frames } = await page.evaluate(() => {
      const { keys, frames } = window as unknown as Watched;
      return { keys, frames };
    });
    const start = keys[0];
    let checked = 0;
    best.forEach((time, i) => {
      const [from, to] = [time - best[0], (best[i + 1] ?? Infinity) - best[0]];
      // While the ghost is on this letter, more than 100ms after the best run got there.
      const seen = frames.filter((frame) => frame.time - start > from + 100 && frame.time - start < to);
      for (const { x, y } of seen.slice(0, 40)) {
        expect(Math.abs(x - spots[i + 1].x), `x of letter ${i + 1}`).toBeLessThanOrEqual(1);
        expect(Math.abs(y + 17 - spots[i + 1].y), `y of letter ${i + 1}`).toBeLessThanOrEqual(5);
        checked++;
      }
      // And it never gets there before the best run did.
      const early = frames.filter((frame) => frame.time - start < from - 1 && frame.time - start > from - 50);
      for (const { x, y } of early) {
        expect(Math.abs(x - spots[i + 1].x) + Math.abs(y + 17 - spots[i + 1].y), `not yet at letter ${i + 1}`).toBeGreaterThan(1);
      }
    });
    expect(checked).toBeGreaterThan(100);
  });

  test("the ghost works without animation frames, and only while a run is going", async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      const timers = { count: 0 };
      Object.assign(window, { timers });
      const { setTimeout } = window;
      window.setTimeout = ((...all: Parameters<typeof setTimeout>) => (timers.count++, setTimeout(...all))) as typeof setTimeout;
    });
    await countFrames(page);
    await page.goto(typingUrl);
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 20), { delay: 60 });
    await expect(verdict(page)).toBeVisible({ timeout: 20_000 });
    await againButton(page).click();
    await expect(raceSwitch(page)).toBeChecked();
    await stillness(page);
    await expectIdle(page, 3);
    const timers = () => page.evaluate(() => (window as unknown as { timers: { count: number } }).timers.count);
    const frames = () => page.evaluate(() => document.documentElement.dataset.frames);
    const before = { timers: await timers(), frames: await frames() };
    await page.keyboard.press((await shownText(page))[0]);
    await page.waitForTimeout(3000);
    // One timer for each letter. A browser may come a little early once in a while.
    expect((await timers()) - before.timers).toBeLessThanOrEqual(30);
    expect(await frames()).toBe(before.frames);
    // The best run typed nothing more, so there is nothing left to do but the clock.
    const later = await timers();
    await page.waitForTimeout(2000);
    expect((await timers()) - later).toBeLessThanOrEqual(1);
  });

  test("on a four times slower processor, a key shows within 50ms while racing", async ({ page }) => {
    test.setTimeout(90_000);
    await fixTexts(page);
    await openTyping(page);
    await option(page, "60s").click();
    await option(page, "Picky").click();
    // As fast as the visitor in this test, so that both move all the time.
    const best = [...(await shownText(page)).slice(0, 400)];
    for (let i = 0; i < best.length; i += 5) {
      await page.keyboard.type(best.slice(i, i + 5).join(""));
      await page.clock.runFor(140);
    }
    await page.clock.runFor(60_000);
    await expectFinished(page);
    await page.clock.resume();
    await page.reload();
    await expect(raceSwitch(page)).toBeChecked();
    const text = await shownText(page);
    await page.waitForLoadState("networkidle");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.evaluate(() => {
      const times: number[] = [];
      Object.assign(window, { times });
      new PerformanceObserver((list) => {
        for (const { name, duration } of list.getEntries()) if (name === "keydown") times.push(duration);
      }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    });
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press(text[i]);
      await page.waitForTimeout(30);
    }
    await expect(field(page)).toHaveValue(text.slice(0, 120));
    await expect(ghost(page)).toHaveCount(1);
    const read = () => page.evaluate(() => (window as unknown as { times: number[] }).times);
    await expect.poll(async () => (await read()).length).toBeGreaterThan(10);
    const times = (await read()).sort((a, b) => a - b);
    // Any other program can hold up a single frame, so this leaves out the slowest one in twenty.
    expect(times[Math.floor(times.length * 0.95)], `all times: ${times}`).toBeLessThanOrEqual(50);
  });

  test("the replay takes as long as the run, without animation frames, and then rests", async ({ page }) => {
    test.setTimeout(60_000);
    await countFrames(page);
    await page.goto(typingUrl);
    await option(page, "No clock").click();
    const text = await shownText(page);
    await page.keyboard.type(text.slice(0, 40), { delay: 70 });
    await page.waitForTimeout(1200);
    await page.keyboard.type(text.slice(40), { delay: 20 });
    await expectFinished(page);
    const length = (await results(page)).length!;
    await stillness(page);
    const frames = await page.locator("html").getAttribute("data-frames");
    await page.evaluate(() => {
      const root = document.documentElement;
      new MutationObserver(() => {
        const text = document.querySelector(".screen:not([hidden]) footer p")?.textContent;
        if (text && root.dataset.at !== text) {
          root.dataset.at = text;
          root.dataset.times = `${root.dataset.times ?? ""} ${performance.now()}`;
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await evidenceButton(page).click();
    await expect(message(page)).toHaveText(over, { timeout: 20_000 });
    const [from, to] = (await page.locator("html").getAttribute("data-times"))!.trim().split(" ").map(Number);
    expect(Math.abs((to - from) / 1000 - length)).toBeLessThan(0.15);
    await expect(page.locator("html")).toHaveAttribute("data-frames", frames!);
    await stillness(page);
    await expectIdle(page, 3);
    await backButton(page).click();
    await expectIdle(page, 3);
  });
});
