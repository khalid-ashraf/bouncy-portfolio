import { expect, type Locator, type Page, test } from "@playwright/test";
import { countFrames, drawnFonts, expectIdle, stillness } from "./helpers";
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
  passTheEnd,
  results,
  seriousProblems,
  shownText,
  switchTab,
  typingUrl,
  verdict,
  wrong,
} from "./typing";

const lime = "rgb(198, 241, 53)";

const missed = (page: Page) => page.locator(".missed");
const chart = (page: Page) => page.getByRole("img", { name: /^Raw speed/ });
const bestStat = (page: Page) => page.locator(".stat").last();
const lineToCopy = (page: Page) => page.getByRole("textbox", { name: "Copy it by hand:" });
const summary = (page: Page) => page.getByRole("status").first();

const saveBests = (page: Page, bests: object) =>
  page.evaluate((bests) => localStorage.setItem("typing-test:bests", JSON.stringify(bests)), bests);

/** Presses the keys at a steady speed over the given seconds, and stops the clock after the last one. */
async function typeOver(page: Page, keys: string, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    const [from, to] = [i, i + 1].map((second) => Math.round((keys.length * second) / seconds));
    if (i > 0) await page.clock.runFor(1000);
    await page.keyboard.type(keys.slice(from, to));
  }
}

/** Types this many correct letters at once, and waits for the end. */
async function finishRun(page: Page, letters = 50, seconds = 15) {
  await page.keyboard.type((await shownText(page)).slice(0, letters));
  await page.clock.runFor(seconds * 1000);
  await expectFinished(page);
}

/** Everything on the page, to see whether anything changed. */
const wholePage = (page: Page) => page.locator("#root").innerHTML();

test.describe("the numbers, the chart and the missed keys", () => {
  /** A key press. The expected results are worked out from this list, not with the game's code. */
  type Press = { key: string; time: number; isWrong: boolean };

  // 137ms, so that no key comes exactly at a whole second.
  const GAP = 137;

  async function play(page: Page, keys: { key: string; isWrong?: boolean }[], length = 15_000) {
    const presses: Press[] = [];
    for (const [i, { key, isWrong = false }] of keys.entries()) {
      if (i > 0) await page.clock.runFor(GAP);
      await page.keyboard.press(key === " " ? "Space" : key);
      presses.push({ key, isWrong, time: i * GAP });
    }
    await page.clock.runFor(length - (keys.length - 1) * GAP);
    await expectFinished(page);
    return presses.filter(({ key }) => key !== "Backspace");
  }

  /** The points of the line and the crosses, as milliseconds and raw WPM. */
  async function drawn(page: Page, length: number, highest: number) {
    const [line, crosses] = await page.locator(".plot").evaluate((plot) => [
      plot.querySelector(".line")!.getAttribute("d")!.match(/[\d.e-]+ [\d.e-]+/g)!.map((pair) => pair.split(" ").map(Number)),
      [...plot.querySelectorAll(".cross")].map((cross) => ["x", "y"].map((side) => parseFloat(cross.getAttribute(side)!))),
    ]);
    const toPoint = ([x, y]: number[]) => ({ time: (x / 100) * length, raw: ((100 - y) / 100) * highest });
    return { line: line.map(toPoint), crosses: crosses.map(toPoint) };
  }

  async function expectChart(page: Page, presses: Press[], length = 15_000) {
    const times = [...Array(Math.ceil(length / 1000)).keys()].map((second) => second * 1000).concat(length);
    const line = times.map((time) => {
      const [from, to] = [Math.max(0, time - 1000), Math.min(length, time + 1000)];
      const count = presses.filter((press) => press.time >= from && press.time <= to).length;
      return { time, raw: count / 5 / ((to - from) / 60_000) };
    });
    const highest = Math.max(...line.map(({ raw }) => raw));
    const crosses = presses.filter(({ isWrong }) => isWrong).map(({ time }) => {
      const next = Math.max(1, line.findIndex((point) => point.time >= time));
      const [before, after] = [line[next - 1], line[next]];
      return { time, raw: before.raw + ((after.raw - before.raw) * (time - before.time)) / (after.time - before.time) };
    });

    const shown = await drawn(page, length, highest);
    for (const [name, points, expected] of [["line", shown.line, line], ["crosses", shown.crosses, crosses]] as const) {
      expect(points, name).toHaveLength(expected.length);
      points.forEach(({ time, raw }, i) => {
        expect(time, `${name} ${i}`).toBeCloseTo(expected[i].time, 3);
        expect(raw, `${name} ${i}`).toBeCloseTo(expected[i].raw, 3);
      });
    }

    const [first, top, last] = [line[0].raw, highest, line.at(-1)!.raw].map(Math.round);
    const count = crosses.length === 0 ? "No mistakes" : crosses.length === 1 ? "1 mistake" : `${crosses.length} mistakes`;
    await expect(chart(page)).toHaveAccessibleName(
      `Raw speed: ${first} WPM at the start, ${top} WPM at its highest and ${last} WPM at the end. ${count}.`,
    );
    await expect(chart(page)).toContainText(`Raw speed, up to ${top} WPM`);
    await expect(chart(page).getByText("Mistake")).toHaveCount(crosses.length > 0 ? 1 : 0);
    expect((await results(page)).length).toBe(Math.round(length / 100) / 10);
  }

  test.beforeEach(async ({ page }) => {
    await fixTexts(page);
    await openTyping(page);
  });

  test("of a clean run", async ({ page }) => {
    const text = (await shownText(page)).slice(0, 70);
    const presses = await play(page, [...text].map((key) => ({ key })));
    // 70 letters and spaces in a quarter of a minute.
    expect(await results(page)).toEqual({ wpm: 56, accuracy: 100, raw: 56, best: 56, length: 15 });
    await expectChart(page, presses);
    await expect(missed(page)).toHaveCount(0);
  });

  test("of a run with mistakes", async ({ page }) => {
    const words = (await shownText(page)).split(" ").slice(0, 12);
    const keys: { key: string; isWrong?: boolean }[] = [];
    const misses = new Map<string, number>();
    const miss = (letter: string) => misses.set(letter, (misses.get(letter) ?? 0) + 1);
    let correct = 0;
    words.forEach((word, i) => {
      const letters: { key: string; isWrong?: boolean }[] = [...word].map((key) => ({ key }));
      if (i % 4 === 1) {
        // The first letter is wrong and stays wrong.
        letters[0] = { key: wrong, isWrong: true };
        miss(word[0]);
      } else if (i % 4 === 2) {
        // The first letter is wrong and is corrected.
        letters.unshift({ key: wrong, isWrong: true }, { key: "Backspace" });
        miss(word[0]);
      } else if (i % 4 === 3) {
        // An extra letter misses no key.
        letters.push({ key: wrong, isWrong: true });
      }
      if (i % 4 === 0 || i % 4 === 2) correct += word.length + 1;
      keys.push(...letters, { key: " " });
    });
    const presses = await play(page, keys);
    const mistakes = presses.filter(({ isWrong }) => isWrong).length;
    expect(mistakes).toBe(9);
    expect(await results(page)).toMatchObject({
      wpm: Math.round((correct / 5) * 4),
      accuracy: Math.floor(((presses.length - mistakes) * 100) / presses.length),
      raw: Math.round((presses.length / 5) * 4),
    });
    await expectChart(page, presses);
    const worst = [...misses].sort(([, a], [, b]) => b - a).slice(0, 3);
    const names = worst.map(([letter, count]) => `${letter.toUpperCase()} (${count})`);
    expect(names).toHaveLength(3);
    await expect(missed(page)).toHaveText(`Missed most: ${names.join(", ")}`);
  });

  test("of a single letter, right or wrong", async ({ page }) => {
    for (const isWrong of [false, true]) {
      const letter = (await shownText(page))[0];
      const presses = await play(page, [{ key: isWrong ? wrong : letter, isWrong }]);
      expect(await results(page)).toMatchObject({ wpm: isWrong ? 0 : 1, accuracy: isWrong ? 0 : 100, raw: 1 });
      await expectChart(page, presses);
      await expect(chart(page)).toHaveAccessibleName(/^Raw speed: 12 WPM at the start, 12 WPM at its highest and 0 WPM at the end\./);
      if (isWrong) await expect(missed(page)).toHaveText(`Missed most: ${letter.toUpperCase()} (1)`);
      else await expect(missed(page)).toHaveCount(0);
      await againButton(page).click();
    }
  });

  test("of a text that ends early, and of one that ends at once", async ({ page }) => {
    const text = await shownText(page);
    await page.keyboard.type(text[0]);
    await page.clock.runFor(3400);
    await page.keyboard.insertText(text.slice(1));
    await expectFinished(page);
    const presses = [...text].map((key, i) => ({ key, time: i === 0 ? 0 : 3400, isWrong: false }));
    await expectChart(page, presses, 3400);

    await againButton(page).click();
    await page.keyboard.insertText(`${(await shownText(page)).slice(0, -1)}${wrong} `);
    await expectFinished(page);
    expect(await results(page)).toMatchObject({ wpm: 0, raw: 0, length: 0 });
    // One flat line, and the crosses at its start.
    await expect(page.locator(".line")).toHaveAttribute("d", "M0 100H100");
    for (const cross of await page.locator(".plot .cross").all()) {
      await expect(cross).toHaveAttribute("x", "0%");
      await expect(cross).toHaveAttribute("y", "100%");
    }
    await expect(page.locator(".plot .cross")).not.toHaveCount(0);
    expect(await wholePage(page)).not.toMatch(/NaN|Infinity|undefined/);
  });

  test("a small letter in place of a capital is named Shift, also in the verdict", async ({ page }) => {
    await option(page, "Picky").click();
    const text = await shownText(page);
    const places = [...text.matchAll(/[A-Z]/g)].map(({ index }) => index);
    await typeOver(page, text.slice(0, places[2] + 1).toLowerCase(), 10);
    await page.clock.runFor(6000);
    await expectFinished(page);
    await expect(missed(page)).toHaveText("Missed most: Shift (3)");
    await expect(verdict(page)).toContainText(/the Shift key/i);
    await expect(chart(page)).toHaveAccessibleName(/ 3 mistakes\.$/);
  });

  test("a capital in place of a small letter, and extra letters, name no key", async ({ page }) => {
    const text = await shownText(page);
    const [first] = text.split(" ");
    await page.keyboard.type(first.toUpperCase() + wrong.repeat(3));
    await page.clock.runFor(15_000);
    await expectFinished(page);
    await expect(chart(page)).toHaveAccessibleName(new RegExp(` ${first.length + 3} mistakes\\.$`));
    await expect(missed(page)).toHaveCount(0);
  });

  test("punctuation has a readable name", async ({ page }) => {
    // Each of these choices starts with another text. At least one has a comma that is reached in time.
    for (let i = 0; i < 20; i++) {
      const comma = (await shownText(page)).indexOf(",");
      if (comma > 0 && comma < 90) {
        await page.keyboard.type((await shownText(page)).slice(0, comma) + wrong);
        await page.clock.runFor(15_000);
        await expect(missed(page)).toHaveText("Missed most: comma (1)");
        return;
      }
      await option(page, i % 2 ? "15s" : "30s").click();
      await option(page, "15s").click();
    }
    throw new Error("no text had a comma");
  });
});

/** The approved lines. {n} is any number and {key} any key. */
const verdicts: Record<string, string[]> = {
  "hardly typed": [
    "The judge looked down, looked up, and it was over.",
    "Not enough evidence. Case dismissed.",
    "That was a very short statement. No further questions.",
  ],
  "new best": [
    "{n} WPM. Your old best was {n}. It has been informed.",
    "New best: {n} WPM. Please update your statement.",
    "Up from {n} to {n} WPM. The court stands corrected.",
  ],
  "one bad key": [
    "The {key} key is pressing charges. {n} of them.",
    "You missed the {key} key {n} times. It took it personally.",
    "The {key} key was right where you left it. {n} times.",
  ],
  "many corrections": [
    "{n} letters withdrawn. The court has kept copies.",
    "Backspace would like to be named as a co-author.",
    "You deleted {n} letters. The judge had already seen them.",
  ],
  "fast with many mistakes": [
    "{n} WPM raw, {n}% accurate. One of those needs a lawyer.",
    "You got there very quickly. It was not where the text was going.",
    "{n} mistakes at high speed. Very efficient.",
  ],
  "fast and accurate": [
    "{n} WPM, {n}% accurate. The judge has asked to see your keyboard.",
    "Fast and tidy. The court finds this very inconvenient.",
    "{n} WPM. The prosecution had a speech ready. It has gone home.",
  ],
  "slowed down": [
    "The keys went quiet towards the end. The text noticed.",
    "The opening statement was brisk. The closing one took its time.",
    "You slowed down near the end. So does every project.",
  ],
  careful: [
    "No mistakes. The text is grateful, and in no hurry either.",
    "Zero mistakes at {n} WPM. Nothing to judge, so the judge is bored.",
    "100% accurate. Every letter got its own appointment.",
  ],
  average: [
    "{n} WPM. The average is 52. The jury went out for lunch.",
    "The average is 52 WPM. You got {n}. That is very hard to joke about.",
    "{n} WPM. The average is 52, and it enjoys the company.",
  ],
  "anything else": [
    "The judge has seen everything, and would like a moment.",
    "{n} WPM, {n}% accurate. The court has written it down.",
    "The jury is split. One of them was watching the cursor.",
  ],
};

/** Every line of the judge, with the longest numbers and key name. */
const longestLines = Object.values(verdicts).flat().map((line) => line.replaceAll("{n}", "188").replace("{key}", "exclamation mark"));

/** Puts the longest content there can be into the results of a run with a mistake, except the verdict. */
const showLongest = (page: Page) =>
  page.evaluate(() => {
    document.querySelectorAll(".stat").forEach((stat, i) => {
      stat.innerHTML = ["<strong>188</strong> WPM", "<strong>100%</strong> accuracy", "<strong>188</strong> raw WPM", "<strong>188</strong> New best"][i];
    });
    document.querySelector(".missed")!.textContent = "Missed most: exclamation mark (12), question mark (12), right bracket (12)";
    document.querySelector(".chart p")!.textContent = "Raw speed, up to 1888 WPM";
  });

/** Finishes a run with a mistake, so that every part of the results shows. */
async function finishWithMistake(page: Page) {
  await page.keyboard.type(wrong + (await shownText(page)).slice(1, 30));
  await page.clock.runFor(15_000);
  await expectFinished(page);
  await stillness(page);
}

test.describe("the verdict", () => {
  /** The start of the text, with extra letters after some of its words. They miss no key. */
  const withExtras = (text: string, extras: number) =>
    text.split(" ").map((word, i) => (i < extras ? word + wrong : word)).join(" ");

  const runs: Record<string, (page: Page, text: string) => Promise<void>> = {
    "hardly typed": (page, text) => page.keyboard.type(text.slice(0, 9)),
    "new best": (page, text) => typeOver(page, text.slice(0, 60), 15),
    "one bad key": (page, text) => typeOver(page, text.slice(0, 75).replaceAll("e", wrong), 15),
    "many corrections": async (page, text) => {
      for (const word of text.split(" ").slice(0, 9)) {
        await page.keyboard.type(word + wrong + wrong);
        for (let i = 0; i < 2; i++) await page.keyboard.press("Backspace");
        await page.keyboard.type(" ");
        await page.clock.runFor(1500);
      }
    },
    "fast with many mistakes": (page, text) => typeOver(page, withExtras(text, 14).slice(0, 100), 15),
    "fast and accurate": (page, text) => typeOver(page, text.slice(0, 100), 15),
    "slowed down": (page, text) => typeOver(page, text.slice(0, 40), 9),
    careful: (page, text) => typeOver(page, text.slice(0, 45), 15),
    average: (page, text) => typeOver(page, text.slice(0, 65), 15),
    "anything else": (page, text) => typeOver(page, text.slice(0, 75), 15),
  };

  // With each of these, every random choice is made with that number, and the judge picks another line.
  for (const [at, number] of [0, 0.2, 0.5].entries()) {
    test(`line ${at + 1} of every case can be seen, and its numbers are real`, async ({ page }) => {
      await fixTexts(page, number);
      await openTyping(page);
      for (const [name, type] of Object.entries(runs)) {
        await saveBests(page, name === "new best" ? { "15-office": 30 } : {});
        await page.reload();
        await type(page, await shownText(page));
        await page.clock.runFor(15_000);
        await expectFinished(page);

        const line = (await verdict(page).textContent())!;
        const words = verdicts[name][at].replace(/[.?]/g, "\\$&").replaceAll("{n}", "\\d+").replace("{key}", "E");
        expect(line, name).toMatch(new RegExp(`^${words}$`));

        const { wpm, raw, accuracy } = await results(page);
        const mistakes = await page.locator(".plot .cross").count();
        const misses = Number((await page.locator(".missed").allTextContents()).join().match(/\d+/)?.[0]);
        const real = [wpm, raw, accuracy, mistakes, misses, name === "new best" ? 30 : NaN, name === "many corrections" ? 18 : NaN, 52];
        for (const number of line.match(/\d+/g) ?? []) expect(real, line).toContain(Number(number));
      }
    });
  }

  test("is the largest text on the screen, in the font of the headings", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await page.evaluate(() => document.fonts.ready);
    const sizes = await page.locator(".screen *:not(svg, svg *)").evaluateAll((all) =>
      all.map((el) => ({ name: el.className, size: parseFloat(getComputedStyle(el).fontSize) })).sort((a, b) => b.size - a.size),
    );
    expect(sizes[0].name).toBe("verdict");
    expect(sizes[0].size).toBeGreaterThan(sizes[1].size);
    expect(await drawnFonts(page, verdict(page))).toEqual([
      { familyName: expect.stringMatching(/^Bricolage Grotesque/), isCustomFont: true },
    ]);
  });

  test("stays the same after a resize, a copy and a better run in another tab", async ({ page }) => {
    await openTyping(page);
    await finishRun(page, 65);
    const before = await summary(page).innerHTML();
    await page.setViewportSize({ width: 402, height: 874 });
    await copyButton(page).click();
    await saveBests(page, { "15-office": 300 });
    await page.setViewportSize({ width: 874, height: 402 });
    await page.clock.runFor(60_000);
    expect(await summary(page).innerHTML()).toBe(before);
    expect((await results(page)).best).toBe(52);
  });
});

test.describe("the best", () => {
  test("shows once, and is new only if the run beat an earlier one", async ({ page }) => {
    await openTyping(page);
    const finishWith = async (letters: number) => {
      await finishRun(page, letters);
      await expect(page.locator(".best"), "not in the header too").toHaveCount(0);
    };
    // The first run just becomes the best.
    await finishWith(50);
    await expect(bestStat(page)).toHaveText("40 best");
    for (const [letters, shown] of [[50, "40 best"], [45, "40 best"], [55, "44 New best"], [50, "44 best"]] as const) {
      await againButton(page).click();
      await expect(page.locator(".best")).toBeVisible();
      await finishWith(letters);
      await expect(bestStat(page)).toHaveText(shown);
    }
  });

  test("is -- if there is none", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.type(wrong);
    await page.clock.runFor(15_000);
    await expect(bestStat(page)).toHaveText("-- best");
  });

  test("of another tab counts, also for the verdict", async ({ page }) => {
    await openTyping(page);
    await saveBests(page, { "15-office": 48 });
    await finishRun(page, 65);
    await expect(bestStat(page)).toHaveText("52 New best");
    await expect(verdict(page)).toContainText(/old best was 48|New best: 52|Up from 48 to 52/);

    await againButton(page).click();
    await saveBests(page, { "15-office": 90 });
    await finishRun(page, 70);
    await expect(bestStat(page)).toHaveText("90 best");
    await expect(verdict(page)).not.toContainText(/best|Up from/);
  });
});

test.describe("the first 0.8 seconds", () => {
  const ignored = ["a", "Space", "Enter", "Tab", "Shift+Tab", "Backspace", "PageDown", "ArrowDown", "End"];

  test("ignore every key, and then Enter starts a new run", async ({ page }) => {
    // Low enough to scroll, if a key could do that.
    await page.setViewportSize({ width: 960, height: 330 });
    await openTyping(page);
    const text = await shownText(page);
    await finishRun(page);
    const before = await wholePage(page);
    for (const wait of [0, 400, 399]) {
      await page.clock.runFor(wait);
      for (const key of ignored) {
        await page.keyboard.press(key);
        await expect(againButton(page), key).toBeFocused();
      }
    }
    expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.clock.runFor(1);
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    expect(await shownText(page)).not.toBe(text);
    await page.keyboard.type((await shownText(page))[0]);
    await expect(page.locator(".right")).toHaveCount(1);
  });

  test("then Space presses the button too", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await page.clock.runFor(800);
    await page.keyboard.press("Space");
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("");
  });

  for (const key of ["Space", "Enter", "Tab", "PageDown"]) {
    test(`${key} does nothing when it is pressed in that time, and held or let go later`, async ({ page }) => {
      await page.setViewportSize({ width: 960, height: 330 });
      await openTyping(page);
      await finishRun(page);
      const before = await wholePage(page);
      await page.clock.runFor(799);
      await page.keyboard.down(key);
      await page.clock.runFor(500);
      for (let i = 0; i < 3; i++) await page.keyboard.down(key);
      await page.keyboard.up(key);
      await expect(againButton(page)).toBeFocused();
      expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      // The next press counts.
      await page.keyboard.press("Space");
      await expect(field(page)).toBeFocused();
    });
  }

  for (const key of ["Space", "Enter"]) {
    test(`${key} does nothing while it is held since before the end`, async ({ page }) => {
      await openTyping(page);
      await page.keyboard.type((await shownText(page)).split(" ")[0]);
      await page.clock.runFor(14_000);
      await page.keyboard.down(key);
      await page.clock.runFor(1000);
      await expectFinished(page);
      const before = await wholePage(page);
      for (let i = 0; i < 4; i++) {
        await page.clock.runFor(500);
        await page.keyboard.down(key);
      }
      await page.keyboard.up(key);
      expect((await wholePage(page)) === before, "the page is unchanged").toBe(true);
    });

    test(`${key} presses a button once, however long it is held`, async ({ page }) => {
      await page.addInitScript(() => {
        const copies: string[] = [];
        Object.assign(window, { copies });
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async (text: string) => void copies.push(text) },
        });
      });
      await openTyping(page);
      await finishRun(page);
      await page.clock.runFor(800);
      for (let i = 0; i < 2; i++) await page.keyboard.press("Tab");
      await expect(copyButton(page)).toBeFocused();
      const hold = async () => {
        for (let i = 0; i < 5; i++) await page.keyboard.down(key);
        await page.keyboard.up(key);
      };
      await hold();
      await expect(page.getByText("Copied.")).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { copies: string[] }).copies.length)).toBe(1);

      for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+Tab");
      await hold();
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveValue("");
    });
  }

  test("leave shortcuts and Escape alone", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await page.evaluate(() => {
      const keys: string[] = [];
      Object.assign(window, { keys });
      for (const type of ["keydown", "keyup"]) {
        window.addEventListener(type, (e) => {
          const { key, defaultPrevented } = e as KeyboardEvent;
          keys.push(`${key} ${defaultPrevented ? "blocked" : "free"}`);
        });
      }
    });
    const seen = () => page.evaluate(() => (window as unknown as { keys: string[] }).keys.splice(0));
    await page.keyboard.press("Escape");
    expect(await seen()).toEqual(["Escape free", "Escape free"]);
    for (const modifier of ["Control", "Alt", "Meta"]) {
      await page.keyboard.press(`${modifier}+j`);
      expect((await seen()).slice(0, 2), modifier).toEqual([`${modifier} free`, "j free"]);
    }
    await page.keyboard.press("j");
    expect(await seen()).toEqual(["j blocked", "j blocked"]);
  });

  test("do not hold up the mouse", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await againButton(page).click();
    await expect(field(page)).toBeFocused();
    await finishRun(page);
    await option(page, "Plain").click();
    await expect(field(page)).toBeFocused();
    await expect(option(page, "Plain")).toBeChecked();
  });
});

test.describe("the focus", () => {
  test("goes to Appeal, also from Restart, and then through the page in order", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await expect(againButton(page)).toBeFocused();
    // Not the "outline" shorthand: Chrome versions disagree on the order of its parts.
    await expect(againButton(page)).toHaveCSS("outline-color", lime);
    await expect(againButton(page)).toHaveCSS("outline-style", "solid");
    await expect(againButton(page)).toHaveCSS("outline-width", "2px");
    await expect(page.getByRole("button", { name: "Restart" })).toHaveCount(0);
    await page.clock.runFor(800);
    for (const stop of [evidenceButton(page), copyButton(page)]) {
      await page.keyboard.press("Tab");
      await expect(stop).toBeFocused();
    }
    for (const stop of [evidenceButton(page), againButton(page), option(page, "Office"), option(page, "15s")]) {
      await page.keyboard.press("Shift+Tab");
      await expect(stop).toBeFocused();
    }

    await againButton(page).click();
    await page.keyboard.type((await shownText(page)).slice(0, 5));
    await page.keyboard.press("Tab");
    await page.clock.runFor(15_000);
    await expect(againButton(page)).toBeFocused();
  });

  const waysOut: Record<string, (page: Page) => Promise<void>> = {
    "a click outside": clickOutside,
    "a click on the heading": (page) => page.locator("h1").click(),
    "Shift and Tab": (page) => page.keyboard.press("Shift+Tab"),
  };
  for (const [name, leave] of Object.entries(waysOut)) {
    test(`goes to Appeal after ${name}, once the time is up`, async ({ page }) => {
      await openTyping(page);
      await page.keyboard.type((await shownText(page)).slice(0, 5));
      await passTheEnd(page);
      await leave(page);
      await expectFinished(page);
      await expect(againButton(page)).toBeFocused();
    });
  }

  test("is on Appeal when the visitor comes back from another tab", { tag: "@timing" }, async ({ page }) => {
    await openTyping(page);
    await page.keyboard.type((await shownText(page)).slice(0, 5));
    await passTheEnd(page);
    await switchTab(page);
    await expectFinished(page);
    await page.bringToFront();
    await expect(againButton(page)).toBeFocused();
  });

  test("stays on the page around the game if the visitor is there", async ({ page }) => {
    const game = await openFramed(page);
    await game.getByRole("textbox").click();
    await page.keyboard.type((await game.locator(".text").textContent())!.slice(0, 5));
    await passTheEnd(page, game);
    const outside = page.getByRole("button", { name: "Before" });
    await outside.click();
    await expect(game.locator(".verdict")).toBeVisible();
    await expect(outside).toBeFocused();
    expect(await page.evaluate(() => document.activeElement!.tagName)).toBe("BUTTON");

    // It is on Appeal when they come back into the game.
    await page.locator("iframe").focus();
    await expect(game.getByRole("button", { name: "Appeal: try again" })).toBeFocused();
  });
});

test.describe("the options", () => {
  test("start a new round with a click, which gives the focus to the text", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    const before = await wholePage(page);
    // The one that is chosen already changes nothing.
    await option(page, "Office").click();
    expect(await wholePage(page)).toBe(before);

    for (const name of ["Picky", "30s"]) {
      await option(page, name).click();
      await expect(option(page, name)).toBeChecked();
      await expect(verdict(page)).toHaveCount(0);
      await expect(field(page)).toBeFocused();
      await expect(page.getByText("Click here to type.")).toBeHidden();
      await finishRun(page, 20, 30);
    }
  });

  test("keep the focus with the arrow keys", async ({ page }) => {
    await openTyping(page);
    await finishRun(page);
    await page.clock.runFor(800);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowRight");
    await expect(option(page, "Picky")).toBeChecked();
    await expect(option(page, "Picky")).toBeFocused();
    await expect(page.getByText("Click here to type.")).toBeVisible();
    await expect(page.locator(".cursor")).toHaveCSS("animation-name", "none");
  });
});

test.describe("Copy result", () => {
  /** The line that the results on the screen should give. */
  async function expectedLine(page: Page, run: string) {
    const { wpm, accuracy } = await results(page);
    return `Typing test (${run}): ${wpm} WPM, ${accuracy}% accuracy. "${await verdict(page).textContent()}"`;
  }

  test("copies one line, and says so", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openTyping(page);
    await finishRun(page);
    await expect(page.getByText("Copied.")).toHaveCount(0);
    await copyButton(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied." })).toBeVisible();
    const line = await expectedLine(page, "15s, Office");
    expect(line).toMatch(/^Typing test \(15s, Office\): 40 WPM, 100% accuracy\. ".+\."$/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);

    await option(page, "60s").click();
    await option(page, "Picky").click();
    await finishRun(page, 30, 60);
    await expect(page.getByText("Copied."), "nothing was copied yet").toHaveCount(0);
    await copyButton(page).click();
    await expect(page.getByText("Copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await expectedLine(page, "60s, Picky"));
  });

  // In some of these, the message is next to the button, and in others it has its own row.
  for (const [width, height] of [[320, 568], [350, 500], [360, 400], [480, 600], [560, 560], [568, 320], [600, 500], [639, 400], [640, 400], [874, 402]]) {
    test(`says so on the screen at ${width}x${height}, also after it failed`, async ({ page }) => {
      await page.addInitScript(() => (navigator.clipboard.writeText = () => Promise.resolve()));
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await finishRun(page);
      const expectShown = async () => {
        await copyButton(page).click();
        await expect(page.getByText("Copied.")).toBeInViewport({ ratio: 1 });
      };
      await expectShown();
      await page.evaluate(() => window.scrollTo(0, 0));
      await expectShown();
      await page.evaluate(() => {
        const { writeText } = navigator.clipboard;
        navigator.clipboard.writeText = () => {
          navigator.clipboard.writeText = writeText;
          return Promise.reject(new Error("blocked"));
        };
      });
      await copyButton(page).click();
      await expect(lineToCopy(page)).toBeFocused();
      await page.evaluate(() => window.scrollTo(0, 0));
      await expectShown();
    });
  }

  for (const { name, isMissing } of [{ name: "is blocked", isMissing: false }, { name: "is not there", isMissing: true }]) {
    for (const [width, height] of [[960, 536], [640, 536], [402, 874], [360, 640]]) {
      test(`shows the line at ${width}x${height} if the clipboard ${name}`, async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.addInitScript((isMissing) => {
          if (isMissing) Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
          else navigator.clipboard.writeText = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
        }, isMissing);
        await page.setViewportSize({ width, height });
        await openTyping(page);
        await finishRun(page);
        await stillness(page);
        const places = async () => {
          const boxes = [];
          for (const place of [page.locator("h1"), page.locator(".options"), againButton(page), copyButton(page)]) {
            boxes.push(await place.boundingBox());
          }
          return boxes;
        };
        const before = await places();
        await copyButton(page).click();
        const line = lineToCopy(page);
        await expect(line).toBeFocused();
        await expect(line).toHaveValue(await expectedLine(page, "15s, Office"));
        await expect(line).toBeInViewport({ ratio: 1 });
        await expect(page.getByText("Copied.")).toHaveCount(0);
        const { x, width: length } = (await line.boundingBox())!;
        expect(x + length).toBeLessThanOrEqual(width - 20);
        const { scrollWidth, scrollHeight } = await page.evaluate(() => {
          const { scrollWidth, scrollHeight } = document.documentElement;
          return { scrollWidth, scrollHeight };
        });
        expect(scrollWidth).toBe(width);
        // On a smaller phone, the page scrolls to the line.
        if (height !== 640) {
          expect(scrollHeight).toBe(height);
          expect(await places()).toEqual(before);
        }

        // The line is ready again if copying fails a second time.
        await copyButton(page).click();
        await expect(line).toBeFocused();
        expect(await page.evaluate(() => getSelection()!.toString())).toBe(await line.inputValue());

        // Also within the first 0.8 seconds.
        await page.keyboard.press("Control+c");
        // Gives the page the real clipboard of the browser again.
        await page.evaluate((isMissing) => {
          if (isMissing) Reflect.deleteProperty(navigator, "clipboard");
          else Reflect.deleteProperty(navigator.clipboard, "writeText");
        }, isMissing);
        const copied = () => page.evaluate(() => navigator.clipboard.readText());
        expect(await copied()).toBe(await expectedLine(page, "15s, Office"));

        // Once copying works, the message takes the place of the line.
        await page.evaluate(() => navigator.clipboard.writeText("something else"));
        await copyButton(page).click();
        await expect(page.getByText("Copied.")).toBeVisible();
        await expect(line).toHaveCount(0);
        expect(await copied()).toBe(await expectedLine(page, "15s, Office"));
      });
    }
  }
});

test.describe("the line to copy after a run with mistakes", () => {
  /** Shows each verdict in turn, and tells where everything is. */
  const placesWith = (page: Page, lines: string[]) =>
    page.evaluate(
      (lines) =>
        lines.map((line) => {
          document.querySelector(".verdict")!.textContent = line;
          const places = [...document.querySelectorAll("h1, .options, .chart, .missed, button")].map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return { x, y, width, height };
          });
          return { line, places, scrollY: window.scrollY, height: document.documentElement.scrollHeight };
        }),
      lines,
    );

  /** Opens the results with the longest content there can be, and a clipboard that is blocked. */
  async function openLongest(page: Page, width: number, height: number) {
    await page.addInitScript(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"))));
    await page.setViewportSize({ width, height });
    await openTyping(page);
    await page.evaluate(() => document.fonts.ready);
    await finishWithMistake(page);
    await showLongest(page);
    const before = await placesWith(page, longestLines);
    // The page can only jump when the results are at their highest.
    const lowest = ({ places }: (typeof before)[number]) => places.at(-1)!.y;
    const highest = before.reduce((a, b) => (lowest(b) > lowest(a) ? b : a));
    await placesWith(page, [highest.line]);
    return before;
  }

  for (const [width, height] of [[960, 536], [640, 536], [402, 874], [390, 844], [384, 832]]) {
    test(`moves nothing at ${width}x${height}, and still fits`, async ({ page }) => {
      const before = await openLongest(page, width, height);
      await copyButton(page).click();
      await expect(lineToCopy(page)).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const after = await placesWith(page, longestLines);
      expect(after).toEqual(before);
      expect(after.filter((place) => place.height !== height)).toEqual([]);
    });
  }

  /** How much of the focus ring is above or below the window. */
  const cutOff = (place: Locator) =>
    place.evaluate((el) => {
      const { outlineWidth, outlineOffset } = getComputedStyle(el);
      const ring = parseFloat(outlineWidth) + parseFloat(outlineOffset);
      const { top, bottom } = el.getBoundingClientRect();
      return { above: Math.max(0, ring - top), below: Math.max(0, bottom + ring - innerHeight) };
    });

  for (const [width, height] of [[360, 640], [375, 667], [390, 664], [412, 780], [700, 450], [874, 402], [360, 400]]) {
    test(`shows its whole focus ring at ${width}x${height}, and so do the buttons`, async ({ page }) => {
      await openLongest(page, width, height);
      await page.clock.runFor(800);
      await page.keyboard.press("Shift+Tab");
      for (const button of [againButton(page), evidenceButton(page), copyButton(page)]) {
        await page.keyboard.press("Tab");
        await expect(button).toBeFocused();
        expect(await cutOff(button)).toEqual({ above: 0, below: 0 });
      }
      await page.keyboard.press("Enter");
      await expect(lineToCopy(page)).toBeFocused();
      expect(await cutOff(lineToCopy(page))).toEqual({ above: 0, below: 0 });
      for (const button of [copyButton(page), evidenceButton(page), againButton(page)]) {
        await page.keyboard.press("Shift+Tab");
        await expect(button).toBeFocused();
        expect(await cutOff(button)).toEqual({ above: 0, below: 0 });
      }
    });
  }
});

test.describe("for screen readers", () => {
  test("the verdict and the main numbers are told once, and are on the page once", async ({ page }) => {
    await openTyping(page);
    await expect(summary(page)).toHaveText("");
    // Counts how often the content of the region changes. It must be there before.
    await summary(page).evaluate((region) => {
      region.id = "region";
      new MutationObserver(() => (region.dataset.told = String(Number(region.dataset.told ?? 0) + 1))).observe(region, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await finishRun(page);
    const line = (await verdict(page).textContent())!;
    await expect(page.locator("#region")).toHaveText(`${line}40 WPM 100% accuracy`);
    await copyButton(page).click();
    await page.setViewportSize({ width: 402, height: 874 });
    await page.clock.runFor(5000);
    await expect(page.locator("#region")).toHaveAttribute("data-told", "1");

    const tree = await page.locator("body").ariaSnapshot();
    for (const part of [line, "accuracy", "raw WPM", "Raw speed"]) {
      expect(tree.split(part).length - 1, `"${part}" in ${tree}`).toBe(1);
    }
  });

  test("axe finds nothing serious, also with the line to copy", async ({ page }) => {
    await page.addInitScript(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"))));
    await page.goto(typingUrl);
    await page.keyboard.insertText(`${(await shownText(page)).slice(0, -1)}${wrong} `);
    await expectFinished(page);
    expect(await seriousProblems(page)).toEqual([]);
    await copyButton(page).click();
    await expect(lineToCopy(page)).toBeFocused();
    expect(await seriousProblems(page)).toEqual([]);
  });
});

test.describe("the chart", () => {
  for (const [width, height] of [[402, 874], [960, 536]]) {
    test(`shows the whole line at ${width}px, also with a mistake at almost every letter`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      const keys = (await shownText(page)).replace(/\S/g, wrong);
      let typed = 0;
      for (const count of [9, 4, 10, 7, 3, 8, 9, 6, 2, 9, 4, 9, 8, 5, 9]) {
        await typeOver(page, keys.slice(typed, (typed += count)), 1);
        await page.clock.runFor(1000);
      }
      await expectFinished(page);
      await stillness(page);
      expect(await page.locator(".plot .cross").count()).toBeGreaterThan(60);
      const onTop = await page.locator(".line").evaluate((el) => {
        const line = el as unknown as SVGPathElement;
        const [length, toScreen] = [line.getTotalLength(), line.getScreenCTM()!];
        return Array.from({ length: 199 }, (_, i) => {
          const { x, y } = line.getPointAtLength((length * (i + 1)) / 200).matrixTransform(toScreen);
          return document.elementFromPoint(x, y)!.getAttribute("class");
        });
      });
      expect(onTop.filter((name) => name !== "line")).toEqual([]);
    });
  }

  test("shows all four ends of a cross next to the line", async ({ page }) => {
    await openTyping(page);
    const text = await shownText(page);
    // Not in place of a space, or every letter after it would be a mistake too.
    const place = text.slice(35).search(/\S/) + 35;
    await typeOver(page, text.slice(0, place) + wrong + text.slice(place + 1, 75), 15);
    await page.clock.runFor(1000);
    await expectFinished(page);
    await stillness(page);
    const ends = await page.locator(".plot .cross path").evaluate((path) => {
      const { x, y, width, height } = path.getBoundingClientRect();
      const [middleX, middleY] = [x + width / 2, y + height / 2];
      return [[-3, -3], [3, -3], [-3, 3], [3, 3]].map(([right, down]) => document.elementFromPoint(middleX + right, middleY + down) === path);
    });
    expect(ends).toEqual([true, true, true, true]);
  });

  test("has crosses on a line, which stay visible in the contrast themes of Windows", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.type((await shownText(page)).slice(0, 20) + wrong);
    await page.clock.runFor(15_000);
    await expectFinished(page);
    const line = page.locator(".line");
    const cross = page.locator(".plot .cross path");
    await expect(line).toHaveCSS("stroke", lime);
    await expect(line).toHaveCSS("fill", "none");
    // Its shape, and not only its colour, is different.
    await expect(cross).toHaveAttribute("d", "M-4-4 4 4M-4 4 4-4");

    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ forcedColors: "active", colorScheme });
      const text = await page.locator("h1").evaluate((el) => getComputedStyle(el).color);
      expect(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(text);
      for (const shape of [line, cross]) await expect(shape).toHaveCSS("stroke", text);
    }
  });
});

test.describe("the layout", () => {
  const boxOf = async (place: Locator) => (await place.boundingBox())!;

  for (const [width, height] of [
    ...[[360, 640], [390, 844], [402, 874], [560, 800], [639, 700], [640, 536], [768, 900], [960, 536], [1080, 700], [1440, 900], [2560, 1440]],
    // Lower than the page, and a phone on its side.
    ...[[360, 400], [874, 402], [960, 330]],
  ]) {
    test(`at ${width}x${height}, the heading and the options stay in place, and nothing is cut off`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openTyping(page);
      await page.evaluate(() => document.fonts.ready);
      // In a low window, the heading and the options are out of sight while the text has the focus.
      const isLow = height < (width < 640 ? 521 : 479);
      if (isLow) await clickOutside(page);
      const fixed = [page.locator("h1"), ...(await page.locator(".choices").all())];
      const before = await Promise.all(fixed.map(boxOf));
      const heightBefore = await page.evaluate(() => document.documentElement.scrollHeight);
      if (isLow) await field(page).click();
      await finishWithMistake(page);
      for (const [i, place] of fixed.entries()) {
        const box = await boxOf(place);
        for (const side of ["x", "y", "width", "height"] as const) {
          expect(Math.abs(box[side] - before[i][side]), `${side} of ${i}`).toBeLessThanOrEqual(1);
        }
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      if (width >= 640) expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(heightBefore);

      // The longest content there can be. Every line of the judge must fit.
      await showLongest(page);
      const problems = await page.evaluate((lines) => {
        const problems: string[] = [];
        for (const row of document.querySelectorAll(".chart p")) {
          if (row.scrollWidth > row.clientWidth) problems.push(`cut off: ${row.textContent}`);
        }
        const { bottom: options } = document.querySelector(".options")!.getBoundingClientRect();
        for (const line of lines) {
          document.querySelector(".verdict")!.textContent = line;
          const boxes = [];
          for (const el of document.querySelectorAll(".verdict, .stat, .chart, .missed, .actions button")) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const box = el.matches(".stat, .verdict, .missed") ? range.getBoundingClientRect() : el.getBoundingClientRect();
            boxes.push({ name: `${el.className} ${el.textContent}`, box });
          }
          for (const [i, { name, box }] of boxes.entries()) {
            if (box.left < 20 || box.right > innerWidth - 20) problems.push(`outside: ${name}, ${line}`);
            if (box.top < options) problems.push(`over the options: ${name}`);
            if (box.bottom + scrollY > document.documentElement.scrollHeight - 4) problems.push(`below: ${name}, ${line}`);
            for (const other of boxes.slice(i + 1)) {
              const { left, right, top, bottom } = other.box;
              if (box.left < right && left < box.right && box.top < bottom - 1 && top < box.bottom - 1) {
                problems.push(`${name} touches ${other.name}: ${line}`);
              }
            }
          }
          const { scrollWidth, scrollHeight } = document.documentElement;
          if (scrollWidth !== innerWidth) problems.push(`sideways scrolling: ${line}`);
          const plot = document.querySelector(".plot")!.getBoundingClientRect().height;
          if (plot < 50) problems.push(`the chart is only ${plot}px high: ${line}`);
          const mustFit = ["960x536", "402x874", "390x844"].includes(`${innerWidth}x${innerHeight}`);
          if (mustFit && scrollHeight !== innerHeight) problems.push(`${scrollHeight}px high: ${line}`);
        }
        return problems;
      }, longestLines);
      expect(problems).toEqual([]);
    });
  }

  test("in a low window, the verdict and the numbers come first, and the next text is on the screen", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 400 });
    await openTyping(page);
    await finishRun(page);
    await stillness(page);
    await expect(verdict(page)).toBeInViewport({ ratio: 1 });
    await page.clock.runFor(800);
    await againButton(page).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    await expect(page.locator(".word").first()).toBeInViewport({ ratio: 1 });
  });

  test("the parts rise one after another in less than 0.6 seconds", async ({ page }) => {
    await openTyping(page);
    await page.keyboard.type(wrong);
    await page.clock.runFor(15_000);
    await expectFinished(page);
    const parts = [".verdict", ".summary .stats", ".more", ".chart", ".missed", ".actions"];
    const timings = () =>
      Promise.all(
        parts.map((part) =>
          page.locator(part).evaluate((el) => {
            const { animationName, animationDelay, animationDuration } = getComputedStyle(el);
            return { animationName, start: parseFloat(animationDelay), end: parseFloat(animationDelay) + parseFloat(animationDuration) };
          }),
        ),
      );
    const moving = await timings();
    moving.forEach(({ animationName, start, end }, i) => {
      expect(animationName).toBe("rise");
      expect(end).toBeLessThan(0.6);
      if (i > 0) expect(start, parts[i]).toBeGreaterThan(moving[i - 1].start);
    });

    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const { animationName } of await timings()) expect(animationName).toBe("none");
  });

  test("with reduced motion, everything shows at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTyping(page);
    await finishRun(page);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    await expect(page.locator(".actions")).toHaveCSS("opacity", "1");
  });
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 402, height: 874 } });

  test("a tap works after the first 0.8 seconds", async ({ page }) => {
    await openTyping(page);
    await field(page).tap();
    await finishRun(page);
    await page.clock.runFor(800);
    await againButton(page).tap();
    await expect(field(page)).toBeFocused();
    await finishRun(page);
    await page.clock.runFor(800);
    await option(page, "30s").tap();
    await expect(option(page, "30s")).toBeChecked();
    await expect(field(page)).toBeFocused();
  });
});

test.describe("in real time", { tag: "@timing" }, () => {
  test("nothing happens on this screen while nobody does anything", async ({ page }) => {
    await countFrames(page);
    await page.goto(typingUrl);
    await page.keyboard.insertText(`${(await shownText(page)).slice(0, -1)}${wrong} `);
    await expectFinished(page);
    await stillness(page);
    await expectIdle(page, 5);
  });

  test("typing on after the end does not leave the screen, and then Enter does", async ({ page }) => {
    test.setTimeout(40_000);
    await page.goto(typingUrl);
    await page.locator(".word").first().waitFor();
    await page.evaluate(() => {
      new MutationObserver(() => {
        const root = document.documentElement;
        if (!root.dataset.shownAt && document.querySelector(".verdict")) root.dataset.shownAt = String(performance.now());
      }).observe(document.body, { subtree: true, childList: true });
    });
    const sinceShown = () => page.evaluate(() => performance.now() - Number(document.documentElement.dataset.shownAt ?? NaN));
    // Types on, with the keys that could press a button or move the focus, until shortly before the pause is over.
    const typing = ["e", "Space", "a", "s", "Backspace"];
    const after = ["Space", "Enter", "Tab", "e"];
    for (let i = 0; !((await sinceShown()) > 600); i++) {
      const keys = (await verdict(page).isVisible()) ? after : typing;
      await page.keyboard.press(keys[i % keys.length], { delay: 40 });
    }
    await expect(verdict(page)).toBeVisible();
    await expect(againButton(page)).toBeFocused();
    await expect.poll(sinceShown).toBeGreaterThan(820);
    await page.keyboard.press("Enter");
    await expect(field(page)).toBeFocused();
    await expect(verdict(page)).toHaveCount(0);
  });
});
