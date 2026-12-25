import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const WIDTHS = [360, 560, 768, 1080, 1440, 2560];
const LIME = "rgb(198, 241, 53)";
const CONTROLS = "a[href], button, summary, input, select, textarea, iframe, [tabindex]:not([tabindex='-1'])";

/** Opens the page at rest: no entrance or smooth scrolling, and the fonts are in. */
async function open(page: Page, width: number) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
}

/** The font files the browser really drew the element's own text with. */
async function drawnFonts(page: Page, locator: Locator) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  await locator.evaluate((el) => el.setAttribute("data-font-probe", ""));
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-font-probe]" });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  await locator.evaluate((el) => el.removeAttribute("data-font-probe"));
  await cdp.detach();
  return fonts.map(({ familyName, isCustomFont }) => ({ familyName, isCustomFont }));
}

test("headings and body text use the site's own fonts", async ({ page, baseURL }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== baseURL) outside.push(url.href);
  });
  await open(page, 1440);
  await page.waitForLoadState("networkidle");

  const bricolage = { familyName: expect.stringMatching(/^Bricolage Grotesque/), isCustomFont: true };
  const inter = { familyName: expect.stringMatching(/^Inter/), isCustomFont: true };
  expect(await drawnFonts(page, page.getByRole("heading", { level: 1 }))).toEqual([bricolage]);
  expect(await drawnFonts(page, page.getByRole("navigation").getByRole("link", { name: "Khalid" }))).toEqual([inter]);
  expect(await drawnFonts(page, page.getByRole("contentinfo").getByRole("paragraph"))).toEqual([inter]);
  expect(outside).toEqual([]);
});

test("the nav links to the sections and to GitHub, and stays on top", async ({ page }) => {
  await open(page, 1440);
  const nav = page.getByRole("navigation");
  const links = nav.getByRole("link");
  await expect(links).toHaveText(["Khalid", "Work", "Experience", "GitHub"]);
  await expect(links.nth(1)).toHaveAttribute("href", "#work");
  await expect(links.nth(2)).toHaveAttribute("href", "#experience");
  await expect(links.nth(3)).toHaveAttribute("href", "https://github.com/khalid-ashraf");

  await page.addStyleTag({ content: "main { min-height: 3000px }" });
  await page.evaluate(() => scrollTo(0, 1000));
  expect(await page.evaluate(() => scrollY)).toBe(1000);
  expect(await nav.boundingBox()).toEqual({ x: 0, y: 0, width: 1440, height: 60 });
  await expect(nav).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("the footer credits the source", async ({ page }) => {
  await open(page, 1440);
  await expect(page.getByRole("contentinfo")).toHaveText(
    "Physics and layout ideas adapted from T3 Code (MIT). Not affiliated.",
  );
});

test("the js class is set before the first paint", async ({ page }) => {
  // The browser cannot paint before <body> exists.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      observer.disconnect();
      document.documentElement.dataset.jsAtBody = String(document.documentElement.classList.contains("js"));
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-js-at-body", "true");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the heading is visible", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).not.toHaveClass(/js/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("opacity", "1");
  });
});

for (const width of WIDTHS) {
  test(`nothing goes past the screen edge at ${width}px`, async ({ page }) => {
    await open(page, width);
    const { scrollWidth, clientWidth, checked, cut } = await page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      // These may lean over the edge: hero windows, floating logos and the hidden skip link.
      const exempt = "[data-swings='large'], [data-logo], .skip-link";
      const cut: string[] = [];
      let checked = 0;
      const check = (el: Element, name: string, rects: Iterable<DOMRect>) => {
        if (el.closest(exempt) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
        for (const { left, right, width } of rects) {
          if (width === 0) continue;
          checked++;
          if (left < -0.5 || right > clientWidth + 0.5) cut.push(`${name}: ${left} to ${right}`);
        }
      };

      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        if (!text.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        check(text.parentElement!, text.textContent.trim(), range.getClientRects());
      }
      for (const el of document.querySelectorAll("a, button")) check(el, el.outerHTML, el.getClientRects());
      return { scrollWidth, clientWidth, checked, cut };
    });
    expect(scrollWidth).toBe(clientWidth);
    expect(checked).toBeGreaterThan(0);
    expect(cut).toEqual([]);
  });

  test(`buttons and standalone links are at least 44px high at ${width}px`, async ({ page }) => {
    await open(page, width);
    // Links inside a sentence are not standalone. offsetHeight ignores tilting.
    const heights = await page
      .locator("a[href]:not(p a), button")
      .evaluateAll((els) =>
        els
          .filter((el) => el.checkVisibility({ visibilityProperty: true }))
          .map((el) => ({ name: el.textContent!.trim(), height: (el as HTMLElement).offsetHeight })),
      );
    expect(heights.length).toBeGreaterThan(0);
    expect(heights.filter(({ height }) => height < 44)).toEqual([]);
  });
}

for (const width of [360, 1440]) {
  test(`Tab reaches every control with a lime ring at ${width}px`, async ({ page }) => {
    await open(page, width);
    const controls = await page.locator(CONTROLS).evaluateAll((els) =>
      els
        .filter((el) => el.checkVisibility({ visibilityProperty: true }) && !el.matches(":disabled"))
        .map((el, index) => {
          el.setAttribute("data-tab-stop", String(index));
          return el.textContent!.trim();
        }),
    );
    expect(controls[0]).toBe("Skip to content");

    for (const [index, name] of controls.entries()) {
      await page.keyboard.press("Tab");
      const focused = page.locator(":focus");
      await expect(focused, name).toHaveAttribute("data-tab-stop", String(index));
      await expect(focused, name).toBeInViewport();
      // Not the "outline" shorthand: Chrome versions disagree on the order of its parts.
      await expect(focused, name).toHaveCSS("outline-color", LIME);
      await expect(focused, name).toHaveCSS("outline-style", "solid");
      await expect(focused, name).toHaveCSS("outline-width", "2px");
    }
  });

  test(`axe finds no serious problems at ${width}px`, async ({ page }) => {
    await open(page, width);
    const { violations } = await new AxeBuilder({ page }).analyze();
    const bad = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
    expect(bad.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
  });
}

test("the skip link jumps past the nav", async ({ page }) => {
  await open(page, 1440);
  const skipLink = page.getByRole("link", { name: "Skip to content" });
  await expect(skipLink).not.toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("navigation").locator(":focus")).toHaveCount(0);
});

test("reduced motion turns off smooth scrolling and the entrance", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const html = page.locator("html");
  const rising = page.locator("[data-rise]").first();
  await expect(html).toHaveCSS("scroll-behavior", "smooth");
  await expect(rising).toHaveCSS("animation-name", "rise");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(html).toHaveCSS("scroll-behavior", "auto");
  await expect(rising).toHaveCSS("animation-name", "none");
});
