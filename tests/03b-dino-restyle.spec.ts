import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { work } from "../src/content/site";
import { buildStandIns, standIns } from "./demo-stand-ins";
import { autoplay, crash, lastFrame, openDino } from "./dino";
import { drawnFonts } from "./helpers";

declare global {
  interface Window {
    dinoGame: { ctx: CanvasRenderingContext2D; draw(): void };
  }
}

const url = work.projects.find(({ id }) => id === "dino")!.demo!;
const BLACK = "#000000";
const TEXT = "#f5f5f5";
const MUTED = "#a3a3a3";
const LIME = "#c6f135";
const CLOUD = "#3f3f3f";

/** The colour of the page, and the ones really seen in the corners of the canvas. */
const backgrounds = (page: Page) =>
  page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const pixel = (x: number, y: number) => canvas.getContext("2d")!.getImageData(x, y, 1, 1).data.join();
    const corners = [pixel(0, 0), pixel(width - 1, 0), pixel(0, height - 1), pixel(width - 1, height - 1)];
    return [getComputedStyle(document.body).backgroundColor, ...corners];
  });
const allBlack = ["rgb(0, 0, 0)", ...Array(4).fill("0,0,0,255")];

/** The top and bottom of the dino. The ground is at 130. */
async function dino(page: Page) {
  const rects = (await lastFrame(page)).rects.filter(({ colour }) => colour === LIME);
  return { top: Math.min(...rects.map(({ y }) => y)), bottom: Math.max(...rects.map(({ y, h }) => y + h)) };
}

/** Lets a test reach the game once it is running, to put things where it needs them. */
const exposeGame = (page: Page) =>
  page.route("**/*.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("collides(){", "$&window.dinoGame=this;");
    await route.fulfill({ response, body });
  });

const isOver = async (page: Page) => (await lastFrame(page)).texts.some(({ text }) => text === "GAME OVER");

for (const colorScheme of ["light", "dark"] as const) {
  test(`the game is black on a ${colorScheme} system, whatever theme was saved`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.addInitScript(() => localStorage.setItem("dino-game:theme", "light"));
    await openDino(page, url);
    expect(await backgrounds(page)).toEqual(allBlack);
    await crash(page);
    expect(await isOver(page)).toBe(true);
    expect(await backgrounds(page)).toEqual(allBlack);
  });
}

test("the page is already black while the game loads", async ({ page }) => {
  await page.route("**/*.js", (route) => route.abort());
  await page.goto(url);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
});

test("past 700 points, the sun replaces the moon and the background stays black", async ({ page }) => {
  await openDino(page, url);
  const skyRadii = async () => (await lastFrame(page)).arcs.map(({ r }) => r);
  // The moon is two circles.
  expect(await skyRadii()).toEqual([10, 9]);
  await autoplay(page);

  const colours = new Set<string>();
  let points = 0;
  while (points < 730) {
    await page.clock.runFor(500);
    const { score, rects, arcs, texts } = await lastFrame(page);
    for (const { colour } of [...rects, ...arcs, ...texts]) colours.add(colour);
    expect(await isOver(page), `the game ended at ${points} points`).toBe(false);
    expect(await backgrounds(page)).toEqual(allBlack);
    if (score) points = Number(score);
  }
  expect(await skyRadii()).toEqual([8]);
  expect([...colours].sort()).toEqual([BLACK, CLOUD, MUTED, LIME, TEXT].sort());
});

test("the dino is lime in every pose", async ({ page }) => {
  await openDino(page, url);
  // In the middle of its body.
  const body = () =>
    page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const scale = canvas.width / 600;
      return canvas.getContext("2d")!.getImageData(45 * scale, 112 * scale, 1, 1).data.join();
    });
  const lime = "198,241,53,255";
  expect(await body(), "waiting").toBe(lime);
  await page.keyboard.press("Space");
  await page.clock.runFor(1000);
  expect(await body(), "running").toBe(lime);
  await page.keyboard.down("ArrowDown");
  await page.clock.runFor(100);
  expect(await body(), "ducking").toBe(lime);
  await page.keyboard.up("ArrowDown");
  await page.clock.runFor(8000);
  expect(await isOver(page)).toBe(true);
  expect(await body(), "crashed").toBe(lime);
});

test("the hint, the score and GAME OVER use the site's fonts and colours", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dino-game:hi", "71101"));
  await openDino(page, url);
  await crash(page);

  const hint = page.getByText("Press space to jump · ↓ to duck");
  expect(await drawnFonts(page, hint)).toEqual([{ familyName: expect.stringMatching(/^Inter/), isCustomFont: true }]);
  await expect(hint).toHaveCSS("color", "rgb(163, 163, 163)");

  const { texts, letters, high, score, arcs } = await lastFrame(page);
  expect(high).toBe("71101");
  expect(Number(score)).toBeGreaterThan(0);
  expect(new Set(letters.map(({ font }) => font))).toEqual(
    new Set(['600 14px "Inter Variable", system-ui, sans-serif']),
  );
  expect(letters.map(({ colour }) => colour)).toEqual([...Array(8).fill(MUTED), ...Array(5).fill(TEXT)]);
  const title = texts.find(({ text }) => text === "GAME OVER")!;
  expect(title.font).toMatch(/^600 26px "Bricolage Grotesque Variable"/);
  expect(title.colour).toBe(TEXT);
  expect(arcs.map(({ r }) => r), "only the restart arrow, and no moon behind the words").toEqual([11]);

  // The canvas would quietly use another font if these had not loaded.
  const loaded = await page.evaluate(() => [...document.fonts].map(({ family, status }) => `${family}: ${status}`));
  expect(loaded.sort()).toEqual(["Bricolage Grotesque Variable: loaded", "Inter Variable: loaded"]);

  // The digits of each number are equally far apart, although a 1 is narrower than a 0.
  const middles = letters.filter(({ text }) => /\d/.test(text)).map(({ middle }) => middle);
  const steps = middles.slice(1).map((middle, i) => middle - middles[i]);
  steps.splice(4, 1); // From the high score to the score.
  for (const step of steps) expect(step).toBeCloseTo(steps[0], 3);
});

test("GAME OVER leaves no bits of the clouds and flyers behind it", async ({ page }) => {
  await exposeGame(page);
  // Chrome moves a canvas that is read often off the graphics card, which changes the edges of its
  // letters. This keeps it off from the start, so two frames can be compared.
  await page.addInitScript(() => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
      return getContext.call(this, type, { willReadFrequently: true });
    } as typeof getContext;
  });
  await openDino(page, url);
  await crash(page);
  expect(await isOver(page)).toBe(true);

  const seen = await page.evaluate(() => {
    const game = window.dinoGame;
    const { width, height } = game.ctx.canvas;
    const draw = (clouds: object[], obstacles: object[]) => {
      Object.assign(game, { clouds, obstacles });
      game.draw();
      return new Uint32Array(game.ctx.getImageData(0, 0, width, height).data.buffer);
    };
    const empty = draw([], []);
    /** How many pixels of the thing can be seen. */
    const count = (pixels: Uint32Array) => pixels.filter((pixel, i) => pixel !== empty[i]).length;

    // From the left of the words to the right of them.
    const places = Array.from({ length: 90 }, (_, i) => 100 + i * 4);
    const flyers = [0, 1].map((frame) =>
      places.map((x) => count(draw([], [{ kind: "ptera", x, y: 30, w: 46, h: 40, frame }]))),
    );
    const clouds = [30, 40, 52, 60, 71].flatMap((y) => places.map((x) => count(draw([{ x, y }], []))));
    return { flyers, clouds };
  });
  for (const flyer of seen.flyers) {
    const whole = flyer[0];
    expect(whole).toBeGreaterThan(0);
    expect(flyer.at(-1)).toBe(whole);
    expect(new Set(flyer), "the whole flyer or none of it").toEqual(new Set([whole, 0]));
  }
  expect(new Set(seen.clouds), "no clouds, like the rest of the sky").toEqual(new Set([0]));
});

test("flyers stay in sight all the way across the screen during play", async ({ page }) => {
  await exposeGame(page);
  await openDino(page, url);
  await page.keyboard.press("Space");
  await page.clock.runFor(100);

  const parts = await page.evaluate(() => {
    const count = (obstacles: object[]) => {
      Object.assign(window.dinoGame, { obstacles });
      window.dinoGame.draw();
      return window.dinoFrame.rects.length;
    };
    const empty = count([]);
    const places = Array.from({ length: 160 }, (_, i) => -40 + i * 4);
    // The three heights they fly at.
    return [30, 60, 84].map((y) =>
      places.map((x) => count([{ kind: "ptera", x, y, w: 46, h: 40, frame: 0 }]) - empty),
    );
  });
  // Four parts for the body, two for the wings, and an eye.
  for (const flyer of parts) expect(new Set(flyer)).toEqual(new Set([7]));
});

test("the first frame already has the site's font", { tag: "@timing" }, async ({ page }) => {
  // Much slower than the script.
  await page.route("**/*.woff2", async (route) => {
    await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await page.addInitScript(() => {
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      document.documentElement.dataset.fonts ??= [...document.fonts].map(({ status }) => status).join();
      fillText.apply(this, args);
    };
  });
  await page.goto(url);
  await expect(page.locator("html")).toHaveAttribute("data-fonts", "loaded,loaded");
});

test("the game starts without a font that never arrives", { tag: "@timing" }, async ({ page }) => {
  await page.route("**/inter-*.woff2", () => {});
  // The page's load event may wait for the font too.
  await page.goto(url, { waitUntil: "commit" });
  await expect(page.locator("canvas")).toBeVisible({ timeout: 10_000 });
});

test("the picture comes back after the browser cleared the canvas", async ({ page }) => {
  await openDino(page, url);
  const picture = () => page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await picture();
  // What happens when the graphics driver restarts.
  await page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    canvas.width = canvas.width;
  });
  expect(await picture(), "the canvas is empty").not.toBe(before);
  await page.locator("canvas").dispatchEvent("contextrestored");
  await page.clock.runFor(100);
  expect(await picture()).toBe(before);
});

test("there is no theme button, and no gap where it was", async ({ page }) => {
  await openDino(page, url);
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main").locator("> *")).toHaveCount(2);
  const { above, below } = await page.getByRole("main").evaluate((main) => ({
    above: main.firstElementChild!.getBoundingClientRect().top,
    below: innerHeight - main.lastElementChild!.getBoundingClientRect().bottom,
  }));
  expect(above).toBeCloseTo(below, 0);
});

test("the game starts, jumps, ducks, ends and restarts, and keeps the high score", async ({ page }) => {
  await openDino(page, url);
  const standing = { top: 82, bottom: 130 };
  expect(await dino(page)).toEqual(standing);
  expect(await lastFrame(page)).toMatchObject({ score: "00000", high: undefined });

  await page.keyboard.press("Space");
  await page.clock.runFor(150);
  expect((await dino(page)).bottom, "in the air").toBeLessThan(115);
  await page.clock.runFor(850);
  expect(await dino(page)).toEqual(standing);

  await page.keyboard.down("ArrowDown");
  await page.clock.runFor(50);
  expect(await dino(page), "ducking").toEqual({ top: 104, bottom: 130 });
  await page.keyboard.up("ArrowDown");
  await page.clock.runFor(50);
  expect(await dino(page)).toEqual(standing);

  await page.clock.runFor(8000);
  expect(await isOver(page)).toBe(true);
  const { score, high } = await lastFrame(page);
  expect(Number(score)).toBeGreaterThan(0);
  expect(high).toBe(score);

  await page.keyboard.press("Space");
  await page.clock.runFor(500);
  expect(await isOver(page)).toBe(false);
  const again = await lastFrame(page);
  expect(Number(again.score)).toBeLessThan(Number(score));
  expect(again.high).toBe(score);

  await page.reload();
  await page.locator("canvas").waitFor();
  await page.clock.runFor(100);
  expect(await lastFrame(page)).toMatchObject({ score: "00000", high: score });
});

for (const { input, hint, ...options } of [
  { input: "tap", hint: "Tap anywhere to jump", hasTouch: true, isMobile: true },
  { input: "click", hint: "Press space to jump · ↓ to duck", hasTouch: false, isMobile: false },
]) {
  test.describe(`with a ${input}`, () => {
    test.use({ ...options, viewport: { width: 360, height: 640 } });

    const press = (page: Page, x: number, y: number) =>
      input === "tap" ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);

    /** How often the dino leaves the ground in the next second. */
    const jumps = async (page: Page) => {
      let count = 0;
      let onGround = true;
      for (let ms = 0; ms < 1000; ms += 20) {
        await page.clock.runFor(20);
        const { bottom } = await dino(page);
        if (onGround && bottom < 130) count++;
        onGround = bottom === 130;
      }
      expect(onGround, "back on the ground").toBe(true);
      return count;
    };

    test("the game starts, jumps and restarts from anywhere on the page", async ({ page }) => {
      await openDino(page, url);
      await expect(page.getByRole("main").locator("p")).toHaveText(hint);
      await expect(page.getByText(hint)).toBeInViewport({ ratio: 1 });

      const places = await page.evaluate(() => {
        const canvas = document.querySelector("canvas")!.getBoundingClientRect();
        const text = document.querySelector("p")!.getBoundingClientRect();
        const middle = innerWidth / 2;
        return {
          above: [middle, canvas.top / 2],
          below: [middle, (text.bottom + innerHeight) / 2],
          corner: [2, innerHeight - 2],
          "the game": [middle, canvas.top + canvas.height / 2],
          "the hint": [middle, text.top + text.height / 2],
        } as Record<string, [number, number]>;
      });
      for (const [name, place] of Object.entries(places)) {
        // The first one starts the game with a jump, like Space.
        await press(page, ...place);
        expect(await jumps(page), name).toBe(1);

        await page.clock.runFor(8000);
        expect(await isOver(page)).toBe(true);
        await press(page, ...place);
        await page.clock.runFor(50);
        expect(await isOver(page), `restarted from ${name}`).toBe(false);
        expect(Number((await lastFrame(page)).score)).toBeLessThan(5);
        expect(await jumps(page), "a restart is not a jump").toBe(0);
      }
    });
  });
}

test("quick presses do not select the hint, and swipes and double taps do not move the page", async ({ page }) => {
  await openDino(page, url);
  await page.getByText("Press space to jump").click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
  // Pinching still zooms, for those who need it.
  await expect(page.locator("html")).toHaveCSS("touch-action", "pinch-zoom");
});

for (const width of [360, 402, 960]) {
  test(`the dino game fits a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.addInitScript(() => localStorage.setItem("dino-game:hi", "99999"));
    await openDino(page, url);
    await crash(page);

    const size = await page.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.documentElement;
      return { scrollWidth, scrollHeight };
    });
    expect(size).toEqual({ scrollWidth: width, scrollHeight: 640 });
    await expect(page.locator("canvas")).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("Press space to jump")).toBeInViewport({ ratio: 1 });
    const { texts } = await lastFrame(page);
    expect(texts).toHaveLength("HI 99999".length + "00000".length + 1);
    expect(Math.min(...texts.map(({ left }) => left))).toBeGreaterThan(0);
    expect(Math.max(...texts.map(({ right }) => right))).toBeLessThan(600);

    // axe waits on timers.
    await page.clock.resume();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual([]);
  });
}

test("the game has the colours, fonts and focus ring of the site", async ({ page }) => {
  /** Tabs to a button and reads the look it gets from the page. */
  const look = async () => {
    await page.evaluate(() => {
      const button = document.createElement("button");
      button.textContent = "Test";
      document.body.prepend(button);
    });
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Test" })).toBeFocused();
    return page.getByRole("button", { name: "Test" }).evaluate((button) => {
      const { color, backgroundColor, fontFamily } = getComputedStyle(document.body);
      // Not the "outline" shorthand: Chrome versions disagree on the order of its parts.
      const { outlineColor, outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(button);
      const outline = { outlineColor, outlineStyle, outlineWidth, outlineOffset };
      const names = ["--bg", "--card", "--fg", "--fg-muted", "--border", "--border-strong", "--accent", "--on-accent"];
      const colours = names.map((name) => {
        button.style.backgroundColor = `var(${name})`;
        return getComputedStyle(button).backgroundColor;
      });
      button.style.fontFamily = "var(--font-heading)";
      const headingFont = getComputedStyle(button).fontFamily;
      return { color, backgroundColor, fontFamily, outline, colours, headingFont };
    });
  };
  await page.goto("/");
  const site = await look();
  expect(site.outline).toMatchObject({
    outlineColor: "rgb(198, 241, 53)",
    outlineStyle: "solid",
    outlineWidth: "2px",
  });
  // Before the game runs, because it sets two of the variables itself.
  await page.route("**/*.js", (route) => route.abort());
  await page.goto(url);
  expect(await look()).toEqual(site);
});

// The real repo is not in CI, so these build a stand-in for it.
test.describe("build:demos", () => {
  const { css, js } = standIns.dino;

  test("restyles the dino game and writes the shared theme", ({}, testInfo) => {
    const { status, stderr, built } = buildStandIns(testInfo.outputDir);
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(built("dino/assets/index.css")).toBe(
      "body{margin:0}html{touch-action:pinch-zoom;-webkit-user-select:none;user-select:none}" +
        ".page{display:flex}.page p{color:var(--fg-muted);margin:0}",
    );
    expect(built("dino/index.html")).toBe(
      '<meta charset="UTF-8">\n<meta name="robots" content="noindex">\n<link rel="stylesheet" href="../theme/theme.css">\n<title>demo</title>\n',
    );
    expect(built("dino/assets/index.js")).not.toMatch(/Courier|onToggle|G A M E/);
    expect(built("typing/index.html")).not.toContain("theme.css");
    for (const font of ["inter", "bricolage-grotesque"]) {
      expect(built("theme/theme.css")).toContain(`url(./files/${font}-latin-wght-normal.woff2)`);
      expect(built(`theme/files/${font}-latin-wght-normal.woff2`)).toMatch(/^wOF2/);
    }
  });

  // Each of these is one patch, and a piece of the game it needs.
  const failures = [
    { what: "light and dark colours", needs: ":root{", expected: 2 },
    { what: "hint colour", needs: "opacity:.7" },
    { what: "page rule", needs: ".page{" },
    { what: "tap listener", needs: "e.addEventListener(`pointerdown`", expected: 2 },
    { what: "hint text", needs: "Press space" },
    { what: "start of the app", needs: "createRoot" },
    { what: "first theme", needs: "useState" },
    { what: "theme button", needs: "onToggle" },
    { what: "main colour", needs: "[83,83,83]" },
    { what: "background colour", needs: "[8,8,8]" },
    { what: "high score colour", needs: "[138,138,138]" },
    { what: "cloud colour", needs: "[63,63,63]" },
    { what: "sun colour", needs: "rgb(172,172,172)" },
    { what: "dino colour", needs: "this.drawDino(" },
    { what: "score font", needs: "bold 14px" },
    { what: "place for the score digits", needs: "drawHud(){" },
    { what: "score text", needs: "`HI ", expected: 2 },
    { what: "score width", needs: ".width+14" },
    { what: "sky drawing", needs: "this.drawSky(" },
    { what: "cloud drawing", needs: "of this.clouds)" },
    { what: "obstacle drawing", needs: "of this.obstacles)" },
    { what: "game over font", needs: "bold 18px" },
    { what: "game over text", needs: "G A M E" },
  ];
  for (const { what, needs, expected = 1 } of failures) {
    test(`stops with a clear error when "${what}" does not match`, ({}, testInfo) => {
      const type = css.includes(needs) ? "css" : "js";
      const dino = { css: css.replace(needs, "changed"), js: js.replace(needs, "changed") };
      const { status, stderr } = buildStandIns(testInfo.outputDir, { dino });
      expect(status).toBe(1);
      expect(stderr).toContain(
        `ERROR: dino: expected ${expected} of "${what}" in assets/*.${type}, but found ${expected - 1}`,
      );
    });
  }
});
