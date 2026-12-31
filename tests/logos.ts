// Ways to test the falling logos. Their fall is random, so these check limits, not exact places.
import { expect, type Page } from "@playwright/test";

const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

/** The six copies that fall. The originals stay in the hero. */
export const falling = ".logo-layer [data-logo]";

/** Opens the page with a stopped clock, on which the logos float at the top. */
export async function openStopped(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(falling)).toHaveCount(6);
  await page.clock.pauseAt(Date.now() + 60_000);
}

/** Scrolls there at once, and waits until the page has heard of it. Also with a stopped clock. */
export const scrollPage = (page: Page, top: number) =>
  page.evaluate(async (top) => {
    const before = scrollY;
    const heard = new Promise((done) => addEventListener("scroll", done, { once: true }));
    scrollTo({ top, behavior: "instant" });
    if (scrollY !== before) await heard;
    return scrollY;
  }, top);

/** Scrolls down in steps of 80px, about as fast as a reader, until the story heading is on screen. */
export async function scrollToStory(page: Page, pause: () => Promise<unknown> = () => wait(50)) {
  const seen = () =>
    page.evaluate(() => document.querySelector("[data-landing]")!.getBoundingClientRect().bottom <= innerHeight);
  for (let top = await page.evaluate(() => scrollY); !(await seen()); ) {
    top += 80;
    if ((await scrollPage(page, top)) < top - 80) throw new Error("The page ends before the story heading.");
    await pause();
  }
}

/**
 * Waits until the page has asked for no frame for a second. The physics stops after 15 seconds at
 * the latest, but nearly always within 8. Call `countFrames` before opening the page.
 */
export async function atRest(page: Page) {
  const count = () => page.evaluate(() => document.documentElement.dataset.frames);
  let before = await count();
  if (!before) throw new Error("The frames are not counted.");
  let since = Date.now();
  for (const end = Date.now() + 17_000; Date.now() < end; ) {
    await wait(100);
    const now = await count();
    if (now !== before) since = Date.now();
    else if (Date.now() - since >= 1000) return;
    before = now;
  }
  throw new Error("The logos still move after 16 seconds.");
}

/**
 * The resting check of "Testing the logos" in one list of problems. A logo rests on what its lower
 * half touches, and on another logo only if that one rests too. It must not cover the story heading,
 * because it would stay there.
 */
export const restingProblems = (page: Page) =>
  page.evaluate((falling) => {
    interface Box {
      name: string;
      x: number;
      y: number;
      width: number;
      height: number;
      radius: number;
      angle: number;
    }
    /** How far a point is outside a box with round corners, or inside it if negative. */
    const distance = (px: number, py: number, { x, y, width, height, radius, angle }: Box) => {
      const [dx, dy] = [px - x, py - y];
      const across = Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) - width / 2 + radius;
      const down = Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) - height / 2 + radius;
      return Math.hypot(Math.max(across, 0), Math.max(down, 0)) + Math.min(Math.max(across, down), 0) - radius;
    };
    const flat = (name: string, left: number, top: number, width: number, height: number): Box => ({
      name, x: left + width / 2, y: top + scrollY + height / 2, width, height, radius: 0, angle: 0,
    });
    const placed = (el: HTMLElement, name: string, radius: number, angle: number): Box => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return { name, x: left + width / 2, y: top + scrollY + height / 2, width: el.offsetWidth, height: el.offsetHeight, radius, angle };
    };

    const context = document.createElement("canvas").getContext("2d")!;
    const letters = (heading: HTMLElement) => {
      const { font } = getComputedStyle(heading);
      context.font = font;
      const line = context.measureText("x");
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const boxes: Box[] = [];
      while (walker.nextNode()) {
        [...walker.currentNode.textContent!].forEach((letter, index) => {
          if (!letter.trim()) return;
          range.setStart(walker.currentNode, index);
          range.setEnd(walker.currentNode, index + 1);
          const { left, top, width, height } = range.getBoundingClientRect();
          const ink = context.measureText(letter);
          const baseline = top + (height + line.fontBoundingBoxAscent - line.fontBoundingBoxDescent) / 2;
          const inkTop = baseline - ink.actualBoundingBoxAscent;
          boxes.push(flat(`"${letter}"`, left, inkTop, width, baseline + ink.actualBoundingBoxDescent - inkTop));
        });
      }
      return boxes;
    };
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    const heading = letters(all("[data-landing]")[0]);
    const lastTop = Math.max(...heading.map(({ y, height }) => y - height / 2));
    const baseline = Math.min(
      ...heading.filter(({ y, height }) => y - height / 2 > lastTop - 3).map(({ y, height }) => y + height / 2),
    );
    const supports = [
      ...heading,
      ...all("[data-letters]").flatMap(letters),
      ...all("[data-solid]").map((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return flat(el.textContent!.trim(), left, top, width, height);
      }),
      ...all("[data-swings]").map((el) => {
        const { rotate } = getComputedStyle(el);
        const angle = parseFloat(rotate) * (rotate.endsWith("rad") ? 1 : Math.PI / 180);
        return placed(el, "a tile or window", el.dataset.swings === "small" ? el.offsetWidth / 4 : 12, angle);
      }),
      flat("the heading's line", -10_000, baseline - scrollY, 20_000, 1000),
    ];

    const logos = all(falling).map((el) => {
      // It turns around its centre, so the turn does not change where the transform puts that.
      const { a, b, e, f } = new DOMMatrix(getComputedStyle(el).transform);
      const { offsetWidth: width, offsetHeight: height } = el;
      const angle = Math.atan2(b, a);
      return { name: el.dataset.logo!, x: e + width / 2, y: f + height / 2, width, height, radius: width / 4, angle };
    });
    /** Between the lower half of the logo's edge and the thing. Negative if they overlap. */
    const gap = (logo: Box, support: Box) => {
      let nearest = Infinity;
      for (let turn = 0; turn <= 180; turn += 1) {
        // From the centre to the logo's edge, in every direction of its lower half.
        const [dx, dy] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        let [near, far] = [0, logo.width];
        for (let tries = 0; tries < 14; tries++) {
          const middle = (near + far) / 2;
          if (distance(logo.x + dx * middle, logo.y + dy * middle, logo) < 0) near = middle;
          else far = middle;
        }
        nearest = Math.min(nearest, distance(logo.x + dx * near, logo.y + dy * near, support));
      }
      return nearest;
    };
    // Deeper than `overlap`, it hangs in front of the thing instead of lying on it.
    const touches = (logo: Box, support: Box, overlap = 4) => {
      const pixels = gap(logo, support);
      return pixels < 3 && pixels > -overlap;
    };
    const resting = new Set(logos.filter((logo) => supports.some((support) => touches(logo, support))));
    for (let found = -1; found !== resting.size; ) {
      found = resting.size;
      for (const logo of logos) {
        // Logos never fall through each other, but a heavy one presses into the one below.
        if ([...resting].some((other) => other !== logo && touches(logo, other, 12))) resting.add(logo);
      }
    }
    const gaps = (logo: Box) =>
      [...supports, ...logos.filter((other) => other !== logo)]
        .map((thing) => ({ name: thing.name, pixels: gap(logo, thing) }))
        .sort((a, b) => a.pixels - b.pixels)
        .slice(0, 3)
        .map(({ name, pixels }) => `${pixels.toFixed(1)}px to ${name}`)
        .join(", ");
    const width = document.documentElement.clientWidth;
    return [
      ...(logos.length === 6 ? [] : [`${logos.length} logos`]),
      ...logos.flatMap((logo) => {
        const at = `${logo.name} at ${Math.round(logo.x)}, ${Math.round(logo.y)}`;
        return [
          ...(logo.y < baseline ? [] : [`${at} is below the story heading`]),
          ...(logo.x >= -logo.width / 2 && logo.x <= width + logo.width / 2 ? [] : [`${at} is off the page`]),
          ...heading
            .filter((letter) => distance(letter.x, letter.y, logo) < 0)
            .map((letter) => `${at} covers ${letter.name} of the story heading`),
          ...(resting.has(logo) ? [] : [`${at} rests on nothing. Gaps: ${gaps(logo)}`]),
        ];
      }),
    ];
  }, falling);
