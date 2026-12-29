import AxeBuilder from "@axe-core/playwright";
import { expect, type Frame, type Page } from "@playwright/test";
import { work } from "../src/content/site.ts";
import { stillness } from "./helpers.ts";

export const typingUrl = work.projects.find(({ id }) => id === "typing")!.demo!;

/** A letter that is in none of the texts, so it is always a mistake. */
export const wrong = "#";

export const field = (page: Page) => page.getByRole("textbox", { name: "Type the text here" });
export const option = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
export const restartButton = (page: Page) => page.getByRole("button", { name: "Restart" });

/** The words of the text, and the letters in them. Each one is its own element. */
export const typingWords = (page: Page) => page.locator(".text .word");
export const typingLetters = (page: Page) => page.locator(".text .word > *");

export const shownText = async (page: Page) => (await page.locator(".text").textContent())!.trim();

/**
 * Makes the choice of the texts the same in every run. With one number, every choice is made with
 * that number. Without it, the numbers are different, but always the same ones.
 */
export function fixTexts(page: Page, number?: number) {
  return page.addInitScript((number) => {
    let seed = 1;
    Math.random = () => number ?? (seed = (seed * 48271) % 2147483647) / 2147483647;
  }, number);
}

/** Opens the typing test with its clock stopped, so a test decides how much time passes. */
export async function openTyping(page: Page, url = typingUrl) {
  await page.clock.install();
  await page.goto(url);
  await typingWords(page).first().waitFor();
  await page.clock.pauseAt(Date.now() + 60_000);
}

/** Opens the typing test inside a taller page, between two buttons, with the clock stopped. */
export async function openFramed(page: Page) {
  await page.route("**/around.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        '<body style="height: 3000px"><button>Before</button>' +
        `<iframe src="${typingUrl}" style="display: block; width: 960px; height: 536px"></iframe><button>After</button>`,
    }),
  );
  await page.clock.install();
  await page.goto("/around.html");
  const game = page.frames()[1];
  await game.locator(".text").waitFor();
  await page.clock.pauseAt(Date.now() + 60_000);
  return game;
}

/** What screen readers hear at the first letter. Nobody sees it. */
export const startNote = "Run started.";

/** Clicks on the empty page, outside everything. */
export const clickOutside = (page: Page) => page.mouse.click(3, 3);

/** Moves the clock past the end of a run of 15 seconds, before the timer of the game can notice. */
export async function passTheEnd(page: Page, game: Page | Frame = page) {
  await page.clock.runFor(14_999);
  await game.evaluate(() => {
    const stamp = performance.now() + 2;
    Object.defineProperty(Event.prototype, "timeStamp", { get: () => stamp });
  });
}

/** Opens another tab in front of the page. The browser then takes the focus away, as for a visitor. */
export async function switchTab(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  // Playwright makes every page believe that it has the focus.
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
  const other = await page.context().newPage();
  await other.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
}

/** Hides the page or shows it again, as far as the game can tell. The focus stays where it is. */
export const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

/** What the game saved under this name, or null. */
export const saved = (page: Page, name: string) =>
  page.evaluate((name) => JSON.parse(localStorage.getItem(`typing-test:${name}`) ?? "null"), name);

/** The number that the pattern finds, or undefined if it is not shown. */
function numberIn(text: string, find: RegExp) {
  const found = text.match(find)?.[1];
  return found === undefined ? undefined : Number(found);
}

/** The numbers above the text. */
export async function numbers(page: Page) {
  const text = (await page.locator(".numbers").innerText()).replace(/\s+/g, " ");
  return {
    time: numberIn(text, /(\d+)s/),
    wpm: numberIn(text, /(\d+) WPM/),
    accuracy: numberIn(text, /(\d+)% accuracy/),
  };
}

export const verdict = (page: Page) => page.locator(".verdict");
export const againButton = (page: Page) => page.getByRole("button", { name: "Appeal: try again" });
export const evidenceButton = (page: Page) => page.getByRole("button", { name: "See the evidence" });
export const copyButton = (page: Page) => page.getByRole("button", { name: "Copy result" });

/** Only the results have a verdict. */
export const expectFinished = (page: Page) => expect(verdict(page)).toBeVisible();

/** The numbers of the results, with the length of the run in seconds. The best is undefined if there is none. */
export async function results(page: Page) {
  const stats = (await page.locator(".stat").allInnerTexts()).join(" ");
  return {
    wpm: numberIn(stats, /(\d+) WPM/),
    accuracy: numberIn(stats, /(\d+)% accuracy/),
    raw: numberIn(stats, /(\d+) raw WPM/),
    best: numberIn(stats, /(\d+) (?:New )?best$/),
    length: numberIn(await page.locator(".chart").innerText(), /([\d.]+)s$/),
  };
}

/**
 * Lists everything that is told to screen readers while the page is open, for `told`. Call it before
 * opening the page. Moving to another screen starts new regions.
 */
export const listen = (page: Page) =>
  page.addInitScript(() => {
    const told: string[] = [];
    Object.assign(window, { told });
    const regionOf = (node: Node) =>
      (node instanceof Element ? node : node.parentElement)?.closest('[role=status], [role=alert], [aria-live="polite"]');
    new MutationObserver((changes) => {
      const regions = new Set(changes.map(({ target }) => regionOf(target)));
      for (const region of regions) if (region?.isConnected && region.textContent) told.push(region.textContent);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

/** What was told since the last time this was asked. */
export const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told.splice(0));

/** The serious problems that axe finds, once nothing moves. The clock of the page must run. */
export async function seriousProblems(page: Page) {
  await stillness(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id }) => id);
}
