import { chromium, expect, test } from "@playwright/test";
import { settled, widths } from "./kit";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test("nothing lies over or under the heading, the intro or the buttons", async ({ page }) => {
  await page.goto("/");
  // Logos let clicks through, so the browser would not report them.
  await page.addStyleTag({ content: "[data-logo] { pointer-events: auto }" });
  // Also both sides of the breakpoints where the layout changes.
  for (const width of [...widths, 561, 900, 901]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const { lines, points, touching } = await page.evaluate(() => {
      const touching = new Set<string>();
      let points = 0;
      for (const el of document.querySelectorAll("h1, [data-hero] [data-solid]")) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const boxes = el.matches("a") ? [el.getBoundingClientRect()] : [...range.getClientRects()];
        for (const { left, top, right, bottom } of boxes) {
          for (let x = left + 4; x < right; x += 4) {
            for (let y = top + 4; y < bottom; y += 4) {
              // Everything at this point, because the text is above the logos on narrow pages.
              const hits = document.elementsFromPoint(x, y);
              points++;
              if (!hits.length) touching.add(`${el.textContent!.trim()}: outside the window`);
              for (const hit of hits) {
                // Letters are a little taller than their line, so the parent may show around it.
                if (!el.contains(hit) && !hit.contains(el)) touching.add(`${el.textContent!.trim()}: ${hit.outerHTML.slice(0, 80)}`);
              }
            }
          }
        }
      }
      const heading = document.querySelector("h1")!;
      const lines = heading.offsetHeight / parseFloat(getComputedStyle(heading).lineHeight);
      return { lines, points, touching: [...touching] };
    });
    expect(points).toBeGreaterThan(1000);
    expect(touching, `at ${width}px`).toEqual([]);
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

test("the whole dino window can be clicked, also next to the text", async ({ page }) => {
  await page.goto("/");
  for (const width of [901, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const box = (await page.getByRole("link", { name: "dino game" }).boundingBox())!;
    // Just inside the left edge, at the height of the buttons.
    const { y, height } = (await page.locator("[data-hero] a").first().boundingBox())!;
    const link = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest("a")?.matches("[data-swings]"),
      [box.x + 50, y + height / 2],
    );
    expect(link, `at ${width}px`).toBe(true);
  }
});

test("the logos keep their places on a zoomed page between two whole widths", async ({ baseURL }) => {
  // Only real scaling and a frame give such a width: Playwright's own scaling rounds it.
  const browser = await chromium.launch({ channel: "chrome", args: ["--force-device-scale-factor=1.25"] });
  try {
    const page = await browser.newPage({ viewport: null });
    await page.goto(baseURL!);
    for (const width of [560.8, 900.8]) {
      await page.setContent(`<iframe src="${baseURL}" style="width: ${width}px; height: 800px; border: 0"></iframe>`);
      const frame = page.frameLocator("iframe");
      const logos = frame.locator("[data-logo]");
      await expect(logos).toHaveCount(6);
      const real = await frame.locator("html").evaluate((el) => el.getBoundingClientRect().width);
      expect(real).toBeCloseTo(width, 2);
      const left = await logos.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
      expect(new Set(left).size, `different places at ${width}px`).toBe(6);
    }
  } finally {
    await browser.close();
  }
});
