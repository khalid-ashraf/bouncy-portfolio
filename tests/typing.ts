import { expect, type Page } from "@playwright/test";
import { work } from "../src/content/site";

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

/** The numbers above the text. The speed and the accuracy are undefined while they are not shown. */
export async function numbers(page: Page) {
  const text = (await page.locator(".numbers").innerText()).replace(/\s+/g, " ");
  const number = (find: RegExp) => {
    const found = text.match(find)?.[1];
    return found === undefined ? undefined : Number(found);
  };
  return { time: number(/(\d+)s/), wpm: number(/(\d+) WPM/), accuracy: number(/(\d+)% accuracy/) };
}

/** Only the end shows the accuracy. */
export const expectFinished = (page: Page) => expect(page.getByText("% accuracy")).toBeVisible();
