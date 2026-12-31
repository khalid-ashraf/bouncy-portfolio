import type { Page } from "@playwright/test";

interface Frame {
  rects: { x: number; y: number; w: number; h: number; colour: string }[];
  arcs: { x: number; y: number; r: number; colour: string }[];
  texts: { text: string; middle: number; left: number; right: number; font: string; colour: string }[];
}

export interface Obstacle {
  kind: "cactusSmall" | "cactusLarge" | "ptera";
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
  frame: number;
  frameTimer?: number;
  speedOffset?: number;
}

declare global {
  interface Window {
    dinoFrame: Frame;
    dinoGame: {
      ctx: CanvasRenderingContext2D;
      score: number;
      speed: number;
      trackSpeed: number;
      obstacles: Obstacle[];
      draw(): void;
    };
  }
}

export async function openDino(page: Page, url: string) {
  await page.clock.install();
  await page.route("**/demos/dino/**/*.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("collides(){", "$&window.dinoGame=this;");
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    let seed = 1;
    Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

    const canvas = CanvasRenderingContext2D.prototype;
    const { setTransform, fillRect, arc, fillText } = canvas;
    canvas.setTransform = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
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
  // The page gets a frame at every multiple of 16ms. Starting on one makes the frames the same in every run.
  const now = await page.evaluate(() => performance.now());
  await page.clock.runFor(112 - (Math.floor(now) % 16));
}

export async function lastFrame(page: Page) {
  const frame = await page.evaluate(() => window.dinoFrame);
  const letters = frame.texts.filter(({ text }) => text.length === 1).sort((a, b) => a.left - b.left);
  const [, high, score] = letters.map(({ text }) => text).join("").match(/^(?:HI (\d{5}))?(\d{5})?$/)!;
  return { ...frame, letters, high, score };
}

export async function dino(page: Page) {
  const rects = (await lastFrame(page)).rects.filter(({ colour }) => colour === "#c6f135");
  return { top: Math.min(...rects.map(({ y }) => y)), bottom: Math.max(...rects.map(({ y, h }) => y + h)) };
}

export const isOver = async (page: Page) => (await lastFrame(page)).texts.some(({ text }) => text === "GAME OVER");

export async function crash(page: Page) {
  await page.keyboard.press("Space");
  await page.clock.runFor(8000);
}

export async function autoplay(page: Page) {
  await page.keyboard.press("Space");
  await page.clock.runFor(20);
  await page.evaluate(() => {
    const dino = { left: 25, right: 67, ground: 130 };
    const held = { Space: false, ArrowDown: false };
    const hold = (code: keyof typeof held, down: boolean) => {
      if (held[code] === down) return;
      held[code] = down;
      window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code }));
    };
    const play = () => {
      requestAnimationFrame(play);
      const speed = window.dinoGame.trackSpeed;
      const { rects } = window.dinoFrame;
      const inAir = !rects.some(({ y, h, colour }) => colour === "#c6f135" && y + h === dino.ground);
      const obstacles = rects.filter(
        ({ x, y, w, h, colour }) =>
          colour === "#f5f5f5" && w + h > 4 && y < dino.ground && y + h > 70 && x + w > dino.left,
      );
      const front = Math.min(...obstacles.map(({ x }) => x));
      const near = front - dino.right < 5.5 * speed;
      const bottom = Math.max(...obstacles.filter(({ x }) => x < front + 46).map(({ y, h }) => y + h));
      const duck = near && bottom <= 100;
      hold("ArrowDown", inAir ? !near : duck);
      if (inAir !== held.Space) hold("Space", inAir);
      else if (!inAir && near && !duck) hold("Space", true);
    };
    requestAnimationFrame(play);
  });
}
