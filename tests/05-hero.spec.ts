import { expect, test } from "@playwright/test";
import { settled, widths } from "./kit";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test("nothing covers the heading, the intro or the buttons", async ({ page }) => {
  await page.goto("/");
  // Logos let clicks through, so the browser would not report them.
  await page.addStyleTag({ content: "[data-logo] { pointer-events: auto }" });
  // Also both sides of the breakpoints where the layout changes.
  for (const width of [...widths, 561, 900, 901]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const { lines, points, covered } = await page.evaluate(() => {
      const covered = new Set<string>();
      let points = 0;
      for (const el of document.querySelectorAll("h1, [data-hero] [data-solid]")) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const boxes = el.matches("a") ? [el.getBoundingClientRect()] : [...range.getClientRects()];
        for (const { left, top, right, bottom } of boxes) {
          for (let x = left + 4; x < right; x += 4) {
            for (let y = top + 4; y < bottom; y += 4) {
              const hit = document.elementFromPoint(x, y);
              points++;
              // Letters are a little taller than their line, so the parent may show around it.
              if (!el.contains(hit) && !hit?.contains(el)) covered.add(`${el.textContent!.trim()}: ${hit?.outerHTML.slice(0, 80)}`);
            }
          }
        }
      }
      const heading = document.querySelector("h1")!;
      const lines = heading.offsetHeight / parseFloat(getComputedStyle(heading).lineHeight);
      return { lines, points, covered: [...covered] };
    });
    expect(points).toBeGreaterThan(1000);
    expect(covered, `at ${width}px`).toEqual([]);
    expect(lines, `lines in the heading at ${width}px`).toBeCloseTo(3, 1);
  }
});

test("screen readers get the text and four links, without the logos", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-hero] [data-logo]")).toHaveCount(6);
  await expect(page.getByRole("main")).toMatchAriaSnapshot(`
    - main:
      - /children: deep-equal
      - heading "I build interfaces. Some of them bounce." [level=1]
      - paragraph: I'm Khalid, a frontend engineer. React and TypeScript, mostly. This site is for fun.
      - link "See the work":
        - /url: "#work"
      - link "GitHub":
        - /url: https://github.com/khalid-ashraf
      - 'link "See the work: dino game"':
        - /url: "#work"
        - 'img "See the work: dino game"'
      - 'link "See the work: typing test"':
        - /url: "#work"
        - 'img "See the work: typing test"'
  `);
});

test("only links to other sites open in a new tab", async ({ page }) => {
  await page.goto("/");
  const targets = await page
    .locator("nav .links a, [data-hero] a")
    .evaluateAll((links) => links.map((link) => [link.getAttribute("href"), link.getAttribute("target")]));
  expect(targets.length).toBe(7);
  for (const [href, target] of targets) expect(target, href!).toBe(href!.startsWith("#") ? null : "_blank");
});
