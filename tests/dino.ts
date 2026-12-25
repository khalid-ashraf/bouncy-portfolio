import type { Page } from "@playwright/test";

interface Frame {
  rects: { x: number; y: number; w: number; h: number; colour: string }[];
  arcs: { x: number; y: number; r: number; colour: string }[];
  texts: { text: string; middle: number; left: number; right: number; font: string; colour: string }[];
}

declare global {
  interface Window {
    dinoFrame: Frame;
  }
}

/**
 * Opens the dino game with its clock stopped, so a test decides how much time passes.
 * The random numbers are the same in every run, so the game is too.
 */
export async function openDino(page: Page, url: string) {
  await page.clock.install();
  await page.addInitScript(() => {
    let seed = 1;
    Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

    // Keeps a list of what the last frame drew, in the game's own 600 by 150 units.
    const canvas = CanvasRenderingContext2D.prototype;
    const { setTransform, fillRect, arc, fillText } = canvas;
    canvas.setTransform = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      // Every frame starts with this call.
      window.dinoFrame = { rects: [], arcs: [], texts: [] };
      return setTransform.apply(this, args as Parameters<typeof setTransform>);
    } as typeof setTransform;
    canvas.fillRect = function (x, y, w, h) {
      window.dinoFrame.rects.push({ x, y, w, h, colour: String(this.fillStyle) });
      fillRect.call(this, x, y, w, h);
    };
    canvas.arc = function (...args) {
      const [x, y, r] = args;
      window.dinoFrame.arcs.push({ x, y, r, colour: String(this.fillStyle) });
      arc.apply(this, args);
    };
    canvas.fillText = function (text, x, y) {
      const { width, actualBoundingBoxLeft, actualBoundingBoxRight } = this.measureText(text);
      window.dinoFrame.texts.push({
        text,
        middle: this.textAlign === "right" ? x - width / 2 : x,
        left: x - actualBoundingBoxLeft,
        right: x + actualBoundingBoxRight,
        font: this.font,
        colour: String(this.fillStyle),
      });
      fillText.call(this, text, x, y);
    };
  });
  await page.goto(url);
  await page.locator("canvas").waitFor();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.clock.runFor(100);
}

/** What the last frame drew. The score is not there while it flashes, nor the high score before there is one. */
export async function lastFrame(page: Page) {
  const frame = await page.evaluate(() => window.dinoFrame);
  // Both numbers are drawn letter by letter.
  const letters = frame.texts.filter(({ text }) => text.length === 1).sort((a, b) => a.left - b.left);
  const [, high, score] = letters.map(({ text }) => text).join("").match(/^(?:HI (\d{5}))?(\d{5})?$/)!;
  return { ...frame, letters, high, score };
}

/** Starts the game and lets it run into the first obstacle. */
export async function crash(page: Page) {
  await page.keyboard.press("Space");
  await page.clock.runFor(8000);
}

/** Jumps over or ducks under every obstacle, until the page is closed. */
export async function autoplay(page: Page) {
  await page.keyboard.press("Space");
  await page.evaluate(() => {
    const dino = { left: 25, right: 67, ground: 130 };
    const held = { Space: false, ArrowDown: false };
    const hold = (code: keyof typeof held, down: boolean) => {
      if (held[code] === down) return;
      held[code] = down;
      window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code }));
    };
    let frames = 0;
    const play = () => {
      requestAnimationFrame(play);
      const speed = 6 + 0.001 * ++frames;
      const { rects } = window.dinoFrame;
      const inAir = !rects.some(({ y, h, colour }) => colour === "#c6f135" && y + h === dino.ground);
      // Leaves out the ground, the stars, and the highest flyers, which pass overhead.
      const obstacles = rects.filter(
        ({ x, y, w, h, colour }) =>
          colour === "#f5f5f5" && w + h > 4 && y < dino.ground && y + h > 70 && x + w > dino.left,
      );
      const front = Math.min(...obstacles.map(({ x }) => x));
      const near = front - dino.right < 5.5 * speed;
      // The flyers in the middle are too high to jump over.
      const bottom = Math.max(...obstacles.filter(({ x }) => x < front + 46).map(({ y, h }) => y + h));
      const duck = near && bottom <= 100;
      // In the air, the same key brings the dino down faster, in time for the next obstacle.
      hold("ArrowDown", inAir ? !near : duck);
      // A longer press is a higher jump, so Space stays down until the dino lands.
      if (inAir !== held.Space) hold("Space", inAir);
      else if (!inAir && near && !duck) hold("Space", true);
    };
    requestAnimationFrame(play);
  });
}
