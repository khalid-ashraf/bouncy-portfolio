import { expect, test } from "@playwright/test";
import { settled, widths } from "./kit";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test("every tile's name and caption is on one line, clear of the others", async ({ page }) => {
  await page.goto("/");
  const texts = page.locator("li:has([data-swings='small']) [data-solid]");
  await expect(texts).toHaveCount(12);
  // Also both sides of the breakpoints where the layout changes.
  for (const width of [...widths, 561, 900, 901, 1081]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const problems = await texts.evaluateAll((els) => {
      const boxes = els.map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return { text: el.textContent!, lines: range.getClientRects().length, box: range.getBoundingClientRect() };
      });
      return boxes.flatMap(({ text, lines, box: a }, index) => [
        ...(lines === 1 ? [] : [`${text}: ${lines} lines`]),
        ...boxes
          .slice(index + 1)
          .filter(({ box: b }) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
          .map((other) => `${text} overlaps ${other.text}`),
      ]);
    });
    expect(problems, `at ${width}px`).toEqual([]);
  }
});
