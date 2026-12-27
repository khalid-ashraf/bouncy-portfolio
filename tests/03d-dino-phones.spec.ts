import { createHash } from "node:crypto";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { work } from "../src/content/site";
import { autoplay, crash, dino, isOver, lastFrame, type Obstacle, openDino } from "./dino";

declare global {
  interface Window {
    dinoMet: { name: string; appeared: number; arrival?: number }[];
  }
}

const url = work.projects.find(({ id }) => id === "dino")!.demo!;
const upright = { width: 360, height: 640 };
const sideways = { width: 640, height: 360 };
const desktop = { width: 960, height: 640 };
const phone = { viewport: upright, hasTouch: true, isMobile: true };
/** How much of the track the two views show. */
const PHONE = 360;
const WIDE = 600;

const standing = { top: 82, bottom: 130 };
const ducking = { top: 104, bottom: 130 };

/** How much of the track is in view, from the line of the ground. */
const shown = async (page: Page) =>
  (await lastFrame(page)).rects.find(({ y, w, h }) => y === 130 && h === 2 && w > 100)!.w;

const cactus = (kind: "cactusSmall" | "cactusLarge", size: number, x: number): Obstacle => {
  const [w, h] = kind === "cactusSmall" ? [16, 34] : [24, 50];
  return { kind, size, x, y: 130 - h, w: w * size, h, frame: 0 };
};
const flyer = (y: number, x: number, frame = 0): Obstacle => ({ kind: "ptera", size: 1, x, y, w: 46, h: 40, frame });

/** Makes these the only obstacles in a running game. */
const place = (page: Page, ...obstacles: Obstacle[]) =>
  page.evaluate((obstacles) => {
    window.dinoGame.obstacles = obstacles.map((o) => ({ gap: 9999, speedOffset: 0, frameTimer: 0, ...o }));
  }, obstacles);

/** Starts the game with a key and waits until the first jump is over. */
async function start(page: Page) {
  await page.keyboard.press("Space");
  await page.clock.runFor(1000);
  expect(await dino(page)).toEqual(standing);
}

/** A real finger, so the browser itself decides whether the page scrolls. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  let at = { x: 0, y: 0 };
  return {
    async down(x: number, y: number) {
      at = { x, y };
      await send("touchStart", [at]);
    },
    async move(x: number, y: number) {
      at = { x: at.x + x, y: at.y + y };
      await send("touchMove", [at]);
    },
    up: () => send("touchEnd", []),
  };
}

/** The bottom of the dino after each of the next frames. */
async function path(page: Page, ms: number) {
  const bottoms: number[] = [];
  for (let passed = 0; passed < ms; passed += 16) {
    await page.clock.runFor(16);
    bottoms.push((await dino(page)).bottom);
  }
  return bottoms;
}

for (const viewport of [upright, { width: 402, height: 874 }]) {
  test.describe(`on an upright phone of ${viewport.width}px`, () => {
    test.use({ ...phone, viewport });

    test("the game is at least 1.6 times as big, and nothing is cut off", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("dino-game:hi", "99999"));
      await openDino(page, url);

      /** Checks the picture, and gives the top and bottom of the dino. */
      const check = async (state: string) => {
        const box = (await page.locator("canvas").boundingBox())!;
        const view = await shown(page);
        expect(box.width, state).toBe(viewport.width - 32);
        expect(box.width / box.height, "not stretched").toBeCloseTo(view / 150, 1);
        await expect(page.locator("canvas")).toBeInViewport({ ratio: 1 });
        // Before, the same width showed 600 units, and everything had the same size in units.
        expect(600 / view, state).toBeGreaterThanOrEqual(1.6);

        const { rects, texts, letters } = await lastFrame(page);
        for (const { x, y, w, h } of rects.filter(({ colour }) => colour === "#c6f135")) {
          expect(x >= 0 && x + w <= view && y >= 0 && y + h <= 150, `${state}: the dino is in view`).toBe(true);
        }
        expect(letters.map(({ text }) => text).join(""), state).toMatch(/^HI \d{10}$/);
        for (const { font } of letters) expect(font, state).toMatch(/ 14px /);
        for (const { left, right } of texts) expect(left > 0 && right < view, `${state}: text in view`).toBe(true);
        return dino(page);
      };
      expect(await check("waiting")).toEqual(standing);
      await start(page);
      expect(await check("running")).toEqual(standing);
      await page.keyboard.down("ArrowDown");
      await page.clock.runFor(50);
      expect(await check("ducking")).toEqual(ducking);
      // Still ducking when the game ends.
      await place(page, cactus("cactusLarge", 1, 100));
      await page.clock.runFor(1000);
      expect(await isOver(page)).toBe(true);
      expect(await check("GAME OVER")).toEqual(standing);
      const { width, height } = await page.evaluate(() => {
        const { scrollWidth: width, scrollHeight: height } = document.documentElement;
        return { width, height };
      });
      expect({ width, height }).toEqual(viewport);
    });
  });
}

// The number stands for 80 pictures of the version before this view existed.
for (const [name, viewport] of Object.entries({
  "at 960px": desktop,
  "at 1440px": { width: 1440, height: 900 },
  "on a phone held sideways": sideways,
  // The game is narrower than 600px here, as on an upright phone.
  "on a small phone held sideways": { width: 568, height: 320 },
  "on a tablet held upright": { width: 768, height: 1024 },
})) {
  test(`the picture and the speed are the same as before ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openDino(page, url);
    await autoplay(page);
    const pictures = createHash("sha256");
    for (let i = 0; i < 80; i++) {
      await page.clock.runFor(500);
      const { rects, arcs } = await lastFrame(page);
      pictures.update(JSON.stringify([rects, arcs]));
    }
    expect(await isOver(page)).toBe(false);
    expect(pictures.digest("hex").slice(0, 16)).toBe("d3337066892a20f1");
  });
}

/** What the automatic player meets in 40 seconds at one speed. */
async function playAt(context: BrowserContext, viewport: typeof upright, speed: number) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  await openDino(page, url);
  await autoplay(page);
  await page.evaluate((speed) => {
    const met = new Map<Obstacle, { name: string; appeared: number; arrival?: number }>();
    const look = () => {
      requestAnimationFrame(look);
      // The game gets faster by itself.
      window.dinoGame.speed = speed;
      for (const obstacle of window.dinoGame.obstacles) {
        const { kind, size, x, y } = obstacle;
        const name = kind === "ptera" ? `flyer at ${y}` : `${kind} x${size}`;
        if (!met.has(obstacle)) met.set(obstacle, { name, appeared: performance.now() });
        const seen = met.get(obstacle)!;
        // The front of the dino is at 67.
        if (x <= 67) seen.arrival ??= performance.now() - seen.appeared;
      }
      window.dinoMet = [...met.values()];
    };
    look();
  }, speed);
  const points = () => page.evaluate(() => window.dinoGame.score);
  const before = await points();
  await page.clock.runFor(40_000);
  expect(await isOver(page), `the game ended at speed ${speed}`).toBe(false);

  const met = (await page.evaluate(() => window.dinoMet)).filter(({ arrival }) => arrival);
  // Flyers are a little faster or slower than the rest.
  const cacti = met.filter(({ name }) => name.startsWith("cactus"));
  return {
    names: [...new Set(met.map(({ name }) => name))].sort(),
    arrival: cacti.reduce((sum, { arrival }) => sum + arrival!, 0) / cacti.length,
    points: (await points()) - before,
  };
}

const everything = [
  ...["cactusLarge x1", "cactusLarge x2", "cactusLarge x3", "cactusSmall x1", "cactusSmall x2", "cactusSmall x3"],
  ...["flyer at 30", "flyer at 60", "flyer at 84"],
];
for (const { speed, name, obstacles } of [
  // Two or three cacti together come later there, when the dino is fast enough to jump over them.
  { speed: 6, name: "lowest", obstacles: ["cactusLarge x1", "cactusSmall x1"] },
  { speed: 13, name: "highest", obstacles: everything },
]) {
  test(`at the ${name} speed on a phone, every obstacle can be cleared and arrives about as fast`, async ({ context }) => {
    const wide = await playAt(context, desktop, speed);
    const narrow = await playAt(context, upright, speed);
    expect(narrow.names).toEqual(obstacles);
    expect(narrow.arrival / wide.arrival).toBeGreaterThan(0.85);
    expect(narrow.arrival / wide.arrival).toBeLessThan(1.05);
    expect(Math.abs(narrow.points - wide.points), "points in 40 seconds").toBeLessThanOrEqual(1);
  });
}

test("a whole run on a phone, up to the highest speed, can be survived", async ({ page }) => {
  await page.setViewportSize(upright);
  await openDino(page, url);
  await autoplay(page);
  for (let i = 0; i < 13; i++) {
    await page.clock.runFor(10_000);
    expect(await isOver(page), `the game ended after ${i + 1}0 seconds`).toBe(false);
  }
  expect(await page.evaluate(() => window.dinoGame.speed)).toBe(13);
});

test("turning the screen keeps the run going", async ({ page }) => {
  await page.setViewportSize(upright);
  await openDino(page, url);
  const turn = async (viewport: typeof upright, view: number) => {
    await page.setViewportSize(viewport);
    // The browser tells the game about the new size when it draws the page.
    await expect(page.locator("canvas")).toHaveJSProperty("height", view === PHONE ? 150 : 300);
    await page.clock.runFor(50);
    expect(await shown(page)).toBe(view);
  };
  await turn(sideways, WIDE);
  await turn(upright, PHONE);
  await autoplay(page);

  let points = 0;
  let turnsWithObstacles = 0;
  let turnsInTheAir = 0;
  for (let i = 0; i < 16; i++) {
    // Not in step with the obstacles, so the turns come at any moment of a jump.
    await page.clock.runFor(4000 + i * 130);
    turnsWithObstacles += await page.evaluate(() => Math.min(window.dinoGame.obstacles.length, 1));
    if ((await dino(page)).bottom < 130) turnsInTheAir++;
    await (i % 2 ? turn(upright, PHONE) : turn(sideways, WIDE));
    // The ground reaches the edge right away.
    const { rects } = await lastFrame(page);
    const bumps = rects.filter(({ y, h }) => y > 132 && h === 2).map(({ x }) => x);
    expect(Math.max(...bumps)).toBeGreaterThan((i % 2 ? PHONE : WIDE) - 80);

    expect(await isOver(page), `the game ended at turn ${i + 1}`).toBe(false);
    const score = await page.evaluate(() => window.dinoGame.score);
    expect(score).toBeGreaterThan(points);
    points = score;
  }
  expect(turnsWithObstacles).toBeGreaterThan(5);
  expect(turnsInTheAir).toBeGreaterThan(2);
});

for (const [name, viewport] of Object.entries({ "on a phone": upright, "in the wide view": desktop })) {
  test(`after a crash ${name}, nothing touches the restart arrow or hides what ended the game`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openDino(page, url);
    await crash(page);
    expect(await isOver(page)).toBe(true);

    const view = await shown(page);
    const kinds = [
      ...[1, 2, 3].flatMap((size) => [cactus("cactusSmall", size, 0), cactus("cactusLarge", size, 0)]),
      ...[30, 60, 84].flatMap((y) => [flyer(y, 0, 0), flyer(y, 0, 1)]),
    ];
    // The dino is from 25 to 67, so the first ones touch it.
    const places = Array.from({ length: Math.floor((view - 26) / 5) }, (_, i) => 26 + i * 5);
    const seen = await page.evaluate(
      ([kinds, places]) => {
        const draw = (obstacles: Obstacle[]) => {
          window.dinoGame.obstacles = obstacles;
          window.dinoGame.draw();
          return window.dinoFrame;
        };
        const empty = new Set(draw([]).rects.map((rect) => JSON.stringify(rect)));
        const look = (obstacle: Obstacle) => {
          const { rects, arcs, texts } = draw([obstacle]);
          return {
            parts: rects.filter((rect) => !empty.has(JSON.stringify(rect))),
            arrow: arcs.find(({ r }) => r === 11)!,
            words: texts.find(({ text }) => text === "GAME OVER")!,
          };
        };
        return kinds.map((kind) => ({
          kind,
          whole: look({ ...kind, x: 0 }).parts.length,
          looks: places.map((x) => ({ x, ...look({ ...kind, x }) })),
        }));
      },
      [kinds, places] as const,
    );
    const problems: string[] = [];
    for (const { kind, whole, looks } of seen) {
      expect(whole).toBeGreaterThan(0);
      expect(looks.filter(({ parts }) => !parts.length).length, "hidden near the middle").toBeGreaterThan(0);
      for (const { x, parts, arrow, words } of looks) {
        const isWhole = parts.length === whole;
        const check = (ok: boolean, what: string) => {
          if (!ok) problems.push(`${kind.kind} x${kind.size} at ${x}, ${kind.y}: ${what}`);
        };
        check(isWhole || !parts.length, "only a part is drawn");
        check(isWhole || x >= 67, "it touches the dino, but is hidden");
        for (const part of parts) {
          // With its line and its tip, the arrow is 13 in every direction.
          const besideArrow = part.x + part.w < arrow.x - 13 || part.x > arrow.x + 13;
          const aboveOrBelow = part.y + part.h < arrow.y - 13 || part.y > arrow.y + 13;
          check(besideArrow || aboveOrBelow, "it touches the arrow");
          // The words stand on 55.
          const besideWords = part.x + part.w < words.left || part.x > words.right;
          check(besideWords || part.y >= 55, "it touches the words");
        }
        check(words.right < view, "the words are cut off");
        // They only move aside for a high flyer at the dino.
        check(arrow.x === view / 2 || (kind.y === 30 && x < 67), "the arrow is not in the middle");
      }
    }
    expect(problems).toEqual([]);
  });
}

test.describe("with a finger", () => {
  test.use(phone);

  test("a tap makes one jump, also if the finger moves a little", async ({ context }) => {
    const jump = async (...moves: [number, number][]) => {
      const page = await context.newPage();
      await openDino(page, url);
      await start(page);
      const { down, move, up } = await finger(page);
      await down(180, 500);
      for (const [x, y] of moves) await move(x, y);
      await page.clock.runFor(64);
      await up();
      return path(page, 1000);
    };
    const still = await jump();
    // In the air at once, and back on the ground only once.
    expect(still[0]).toBeLessThan(130);
    const landing = still.indexOf(130);
    expect(landing).toBeGreaterThan(10);
    expect(new Set(still.slice(landing))).toEqual(new Set([130]));
    expect(await jump([4, 6], [-3, 8])).toEqual(still);
    expect(await jump([0, -15], [0, 15])).toEqual(still);
    expect(await jump([60, 5])).toEqual(still);
  });

  test("holding a tap jumps higher", async ({ context }) => {
    const highest = async (ms: number) => {
      const page = await context.newPage();
      await openDino(page, url);
      await start(page);
      const { down, up } = await finger(page);
      await down(180, 500);
      await page.clock.runFor(16);
      const first = await path(page, ms);
      await up();
      return Math.min(...first, ...(await path(page, 1000)));
    };
    expect(await highest(500)).toBeLessThan((await highest(32)) - 10);
  });

  test("swiping down ducks under a flyer until the finger lifts", async ({ page }) => {
    await openDino(page, url);
    await start(page);
    // Too low to stand under, and it takes about 2 seconds to pass.
    await place(page, flyer(60, 250));
    const { down, move, up } = await finger(page);
    await down(180, 400);
    for (let i = 0; i < 5; i++) {
      await page.clock.runFor(16);
      await move(1, 12);
    }
    await page.clock.runFor(200);
    expect(await dino(page)).toEqual(ducking);
    for (let i = 0; i < 15; i++) {
      await page.clock.runFor(100);
      // A finger is never quite still, and may move back up a little.
      await move(0, i % 2 ? 3 : -4);
      expect(await dino(page)).toEqual(ducking);
    }
    expect(await page.evaluate(() => window.dinoGame.obstacles), "the flyer has passed").toEqual([]);
    await up();
    await page.clock.runFor(50);
    expect(await dino(page)).toEqual(standing);
    expect(await isOver(page)).toBe(false);

    await place(page, flyer(60, 250));
    await page.clock.runFor(2000);
    expect(await isOver(page), "standing up, the same flyer ends the game").toBe(true);
  });

  test("swiping down in the air lands sooner, and a new tap jumps again", async ({ context }) => {
    const landing = async (swipe: boolean) => {
      const page = await context.newPage();
      await openDino(page, url);
      await start(page);
      const { down, move, up } = await finger(page);
      await down(180, 400);
      await page.clock.runFor(200);
      if (swipe) await move(0, 40);
      const bottoms = await path(page, 800);
      await up();
      await page.clock.runFor(50);
      expect(await dino(page)).toEqual(standing);
      await down(180, 400);
      await page.clock.runFor(100);
      expect((await dino(page)).bottom).toBeLessThan(130);
      await up();
      return bottoms.indexOf(130);
    };
    expect(await landing(true)).toBeLessThan((await landing(false)) / 2);
  });

  /** Two real fingers, which start at different places. */
  async function twoFingers(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    const send = async (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number; id: number }[]) => {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
      await page.clock.runFor(50);
    };
    const first = { x: 100, y: 400, id: 1 };
    const second = { x: 250, y: 400, id: 2 };
    const swiped = { ...first, y: 450 };
    return { send, first, second, swiped };
  }

  for (const [name, secondLifts] of [["taps", true], ["stays down", false]] as const) {
    test(`the first finger keeps ducking when a second one ${name}`, async ({ page }) => {
      await openDino(page, url);
      await start(page);
      const { send, first, second, swiped } = await twoFingers(page);
      await send("touchStart", first);
      await send("touchMove", swiped);
      await page.clock.runFor(300);
      expect(await dino(page)).toEqual(ducking);

      // Too low to stand under.
      await place(page, flyer(60, 250));
      await send("touchStart", swiped, second);
      expect(await dino(page)).toEqual(ducking);
      if (secondLifts) await send("touchEnd", second);
      for (let i = 0; i < 15; i++) {
        await page.clock.runFor(100);
        expect(await dino(page)).toEqual(ducking);
      }
      expect(await page.evaluate(() => window.dinoGame.obstacles), "the flyer has passed").toEqual([]);

      await send("touchEnd", swiped);
      expect(await dino(page), "the finger that ducks has lifted").toEqual(standing);
      expect(await isOver(page)).toBe(false);
    });
  }

  for (const order of ["first", "second"] as const) {
    test(`after two fingers swiped down, the dino ducks until both lift, the ${order} one first`, async ({ page }) => {
      await openDino(page, url);
      await start(page);
      const { send, first, second, swiped } = await twoFingers(page);
      const secondSwiped = { ...second, y: 450 };
      await send("touchStart", first);
      await send("touchMove", swiped);
      await send("touchStart", swiped, second);
      await send("touchMove", swiped, secondSwiped);
      const lifts = order === "first" ? [swiped, secondSwiped] : [secondSwiped, swiped];
      await send("touchEnd", lifts[0]);
      await page.clock.runFor(300);
      expect(await dino(page)).toEqual(ducking);
      await send("touchEnd", lifts[1]);
      expect(await dino(page)).toEqual(standing);
    });
  }

  test("a second finger can jump while the first one rests on the screen", async ({ context }) => {
    const jump = async (firstLifts: boolean) => {
      const page = await context.newPage();
      await openDino(page, url);
      await start(page);
      const { send, first, second } = await twoFingers(page);
      await send("touchStart", first);
      await page.clock.runFor(1000);
      expect(await dino(page)).toEqual(standing);
      await send("touchStart", first, second);
      expect((await dino(page)).bottom).toBeLessThan(130);
      // Only the finger that jumped can cut its jump short.
      if (firstLifts) await send("touchEnd", first);
      else await page.clock.runFor(50);
      return path(page, 1000);
    };
    expect(await jump(true)).toEqual(await jump(false));
  });

  for (const [name, wait] of [["rests", 800], ["holds a jump", 100]] as const) {
    test(`a long swipe with one finger ducks while another one ${name}`, async ({ page }) => {
      await openDino(page, url);
      await start(page);
      const { send, first, second } = await twoFingers(page);
      await send("touchStart", first);
      await page.clock.runFor(wait);
      // Too low to stand under.
      await place(page, flyer(60, 300));
      await send("touchStart", first, second);
      // Long enough for the browser to see a pinch, if it may.
      for (let i = 1; i <= 6; i++) await send("touchMove", first, { ...second, y: 400 + i * 20 });
      for (let i = 0; i < 20; i++) {
        await page.clock.runFor(100);
        expect(await dino(page)).toEqual(ducking);
      }
      // The next cactus may be there already.
      const kinds = await page.evaluate(() => window.dinoGame.obstacles.map(({ kind }) => kind));
      expect(kinds, "the flyer has passed").not.toContain("ptera");
      expect(await isOver(page)).toBe(false);
      expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);

      await send("touchEnd", { ...second, y: 520 });
      expect(await dino(page), "the finger that ducks has lifted").toEqual(standing);
    });
  }

  for (const state of ["waiting", "over"] as const) {
    test(`pinching zooms the page while the game is ${state}`, async ({ page }) => {
      await openDino(page, url);
      if (state === "over") {
        await crash(page);
        expect(await isOver(page)).toBe(true);
      }
      const { send, first, second } = await twoFingers(page);
      // The two fingers of a pinch never land at the same moment, so the first one starts a run.
      await send("touchStart", first);
      await page.clock.runFor(150);
      expect(await isOver(page)).toBe(false);
      await send("touchStart", first, second);
      for (let i = 1; i <= 6; i++) {
        await send("touchMove", { ...first, x: 100 - i * 10 }, { ...second, x: 250 + i * 10 });
      }
      await send("touchEnd");
      await expect.poll(() => page.evaluate(() => visualViewport!.scale)).toBeGreaterThan(1.2);
    });
  }

  test("swiping never scrolls or reloads the page", async ({ page }) => {
    await openDino(page, url);
    let loads = 0;
    page.on("framenavigated", () => loads++);
    // The page fits the screen, so there is nothing to scroll without this.
    await page.addStyleTag({ content: "body{height:3000px}" });
    await page.evaluate(() => {
      window.addEventListener("pointercancel", () => (document.documentElement.dataset.cancelled = ""));
    });
    const { down, move, up } = await finger(page);
    for (const [y, step] of [[60, 50], [300, 50], [600, -50]]) {
      await down(180, y);
      for (let i = 0; i < 6; i++) {
        await move(0, step);
        await page.clock.runFor(50);
      }
      await up();
    }
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // The browser takes a touch away from the page to scroll with it.
    await expect(page.locator("html")).not.toHaveAttribute("data-cancelled");
    expect(loads).toBe(0);
  });

  test("the hint is about fingers, and fits on one line", async ({ page }) => {
    await openDino(page, url);
    const hint = page.getByText("Tap to jump · swipe down to duck", { exact: true });
    await expect(hint).toBeInViewport({ ratio: 1 });
    const lines = await hint.evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      return new Set([...range.getClientRects()].map(({ top }) => top)).size;
    });
    expect(lines).toBe(1);
  });

  test("tapping and swiping work in real time", { tag: "@timing" }, async ({ page }) => {
    await openDino(page, url);
    await page.clock.resume();
    const { down, move, up } = await finger(page);
    await down(180, 400);
    await expect.poll(async () => (await dino(page)).bottom).toBeLessThan(130);
    await move(0, 15);
    await move(0, 15);
    await expect.poll(() => dino(page), { timeout: 2000 }).toEqual(ducking);
    await up();
    await expect.poll(() => dino(page), { timeout: 2000 }).toEqual(standing);
  });

  test("ducking with a second finger works in real time", { tag: "@timing" }, async ({ page }) => {
    await openDino(page, url);
    await start(page);
    // Far away, so nothing else comes.
    await place(page, flyer(60, 100_000));
    await page.clock.resume();
    const cdp = await page.context().newCDPSession(page);
    const first = { x: 80, y: 430, id: 1 };
    const second = { x: 280, y: 430, id: 2 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
    await expect.poll(async () => (await dino(page)).bottom).toBeLessThan(130);
    await expect.poll(() => dino(page)).toEqual(standing);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
    for (let i = 0; i < 12; i++) {
      second.y += 10;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [first, second] });
    }
    await expect.poll(() => dino(page), { timeout: 2000 }).toEqual(ducking);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [second] });
    await expect.poll(() => dino(page), { timeout: 2000 }).toEqual(standing);
  });
});

test("clicking the page takes the focus off a button, so Space plays again", async ({ page }) => {
  await openDino(page, url);
  await page.evaluate(() => {
    const button = document.createElement("button");
    button.textContent = "Test";
    button.onclick = () => (button.dataset.presses = String(Number(button.dataset.presses ?? 0) + 1));
    document.body.prepend(button);
  });
  const button = page.getByRole("button", { name: "Test" });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("data-presses", "1");

  await page.mouse.click(480, 600);
  await expect(button).not.toBeFocused();
  await page.clock.runFor(1000);
  expect(await dino(page)).toEqual(standing);
  await page.keyboard.press("Space");
  await page.clock.runFor(100);
  expect((await dino(page)).bottom, "in the air").toBeLessThan(130);
  await expect(button).toHaveAttribute("data-presses", "1");
});

test("only the main mouse button plays, and dragging it does not duck", async ({ page }) => {
  await openDino(page, url);
  const picture = async () => JSON.stringify((await lastFrame(page)).rects);
  const waiting = await picture();
  for (const button of ["right", "middle"] as const) {
    await page.mouse.click(480, 100, { button });
    await page.clock.runFor(500);
    expect(await picture(), `waiting, ${button}`).toBe(waiting);
  }
  await start(page);
  for (const button of ["right", "middle"] as const) {
    await page.mouse.click(480, 300, { button });
    expect(new Set(await path(page, 200)), `running, ${button}`).toEqual(new Set([130]));
  }
  await page.mouse.move(480, 100);
  await page.mouse.down();
  await page.mouse.move(480, 300);
  await page.clock.runFor(100);
  expect((await dino(page)).bottom).toBeLessThan(130);
  await page.clock.runFor(900);
  expect(await dino(page)).toEqual(standing);
  await page.mouse.up();

  await page.clock.runFor(8000);
  expect(await isOver(page)).toBe(true);
  for (const button of ["right", "middle"] as const) {
    await page.mouse.click(480, 300, { button });
    await page.clock.runFor(100);
    expect(await isOver(page), `GAME OVER, ${button}`).toBe(true);
  }
});

// The site's copy has no theme button, but the original game does.
test("pressing a button on the page does not start the game", async ({ page }) => {
  await openDino(page, url);
  await page.evaluate(() => {
    const button = document.createElement("button");
    button.innerHTML = "<span>Test</span>";
    button.onclick = () => (button.dataset.pressed = "");
    document.body.prepend(button);
  });
  await page.getByText("Test").click();
  await page.clock.runFor(500);
  await expect(page.getByRole("button")).toHaveAttribute("data-pressed", "");
  expect(await dino(page)).toEqual(standing);
  expect(await lastFrame(page)).toMatchObject({ score: "00000" });
});
