import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { drawnFonts, expectLimeRing, outsideRequests } from "./helpers";

const WIDTHS = [360, 560, 768, 1080, 1440, 2560];
const CONTROLS = "a[href], button, summary, input, select, textarea, iframe, [tabindex]:not([tabindex='-1'])";

async function open(page: Page, width: number) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
}

test("headings and body text use the site's own fonts", async ({ page, baseURL }) => {
  const outside = outsideRequests(page, baseURL!);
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

test("the js class is set before <body> exists, so before the first paint", async ({ page }) => {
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

  test(`no text is covered or cut off at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.addStyleTag({ content: "* { pointer-events: auto !important; scroll-behavior: auto !important }" });
    const { points, hidden } = await page.evaluate(() => {
      const hidden = new Set<string>();
      let points = 0;
      const isPainted = (el: Element) => {
        const { backgroundColor, backgroundImage } = getComputedStyle(el);
        return el.matches("img, svg, canvas, video, iframe") || backgroundColor !== "rgba(0, 0, 0, 0)" || backgroundImage !== "none";
      };
      const range = document.createRange();
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        const el = text.parentElement!;
        const name = text.textContent!.trim();
        if (!name || el.closest(".skip-link") || !el.checkVisibility({ visibilityProperty: true })) continue;
        el.scrollIntoView({ block: "center" });
        range.selectNodeContents(text);
        for (const { left, top, right, bottom } of range.getClientRects()) {
          for (let x = left + 1; x < right; x += 4) {
            for (const y of [top + (bottom - top) / 4, (top + bottom) / 2, bottom - (bottom - top) / 4]) {
              points++;
              const hits = document.elementsFromPoint(x, y);
              const cover = hits.slice(0, hits.indexOf(el)).find(isPainted);
              if (!hits.includes(el)) hidden.add(`"${name}" is cut off`);
              else if (cover) hidden.add(`"${name}" is under ${cover.outerHTML.slice(0, 80)}`);
            }
          }
        }
      }
      return { points, hidden: [...hidden] };
    });
    expect(points).toBeGreaterThan(500);
    expect(hidden).toEqual([]);
  });

  test(`buttons and standalone links are at least 44px high at ${width}px`, async ({ page }) => {
    await open(page, width);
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
      await expectLimeRing(focused, name);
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
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
