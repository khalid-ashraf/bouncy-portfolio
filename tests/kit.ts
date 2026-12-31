import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import sharp from "sharp";

export const widths = [360, 560, 768, 1080, 1440, 2560];

const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer().once("error", fail);
    server.listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

export async function startSite(command: "preview" | "dev" = "preview") {
  const root = resolve(import.meta.dirname, "..");
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const astro = resolve(root, "node_modules/astro/bin/astro.mjs");
  const server: ChildProcess = spawn(process.execPath, [astro, command, "--ignore-lock", "--port", String(port)], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout!.on("data", (text) => (output += text));
  server.stderr!.on("data", (text) => (output += text));
  const stopped = new Promise<void>((done) => server.once("exit", () => done()));
  const stop = async () => {
    server.kill();
    await stopped;
  };
  for (let tries = 0; tries < 150; tries++) {
    if (server.exitCode !== null) throw new Error(`The site did not start. Did you run "pnpm build"?\n${output}`);
    if (await fetch(url).then(({ ok }) => ok, () => false)) return { url, stop };
    await wait(100);
  }
  await stop();
  throw new Error(`The site did not answer within 15 seconds.\n${output}`);
}

interface OpenOptions {
  path?: string;
  width?: number;
  height?: number;
  motion?: boolean;
  touch?: boolean;
}

export async function withSite(
  check: (site: { url: string; open: (options?: OpenOptions) => Promise<Page> }) => Promise<void>,
  { minutes = 3 } = {},
) {
  const { url, stop } = await startSite();
  const browser = await chromium.launch({ channel: "chrome" }).catch(async (error) => {
    await stop();
    throw error;
  });
  const open = async ({ path = "/", width = 1440, height = 900, motion = false, touch = false }: OpenOptions = {}) => {
    // Each page has its own context, so that stopping the clock in one does not stop the others.
    const page = await browser.newPage({
      baseURL: url,
      viewport: { width, height },
      reducedMotion: motion ? "no-preference" : "reduce",
      hasTouch: touch,
      isMobile: touch,
    });
    await page.goto(path);
    if (!motion) await settled(page);
    return page;
  };
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(`The check took longer than ${minutes} minutes.`)), minutes * 60_000);
  });
  try {
    await Promise.race([check({ url, open }), limit]);
  } finally {
    clearTimeout(timer);
    await browser.close();
    await stop();
  }
}

export async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const look = () =>
    page.evaluate(async () => {
      // A new observer reports after the next layout, when the page has heard of its new size.
      // Unlike requestAnimationFrame, it also works while a test has stopped the clock.
      for (let frames = 0; frames < 2; frames++) {
        await new Promise<void>((done) => {
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            done();
          });
          observer.observe(document.documentElement);
        });
      }
      return [...document.querySelectorAll("body, body *")].map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const name = `${el.tagName.toLowerCase()}${el.id && `#${el.id}`}${[...el.classList].map((c) => `.${c}`).join("")}`;
        return `${name} at ${[x, y, width, height].map((value) => value.toFixed(1)).join(", ")}`;
      });
    });
  let before = await look();
  let same = 0;
  let moving: string[] = [];
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    await wait(50);
    const now = await look();
    moving = now.filter((place, index) => place !== before[index]);
    same = moving.length || now.length !== before.length ? 0 : same + 1;
    if (same === 3) return;
    before = now;
  }
  throw new Error(`The page did not settle. Last moved: ${moving.slice(0, 5).join("; ") || "elements came or went"}`);
}

export async function track(page: Page, selectors: string[], act: () => Promise<unknown>, seconds = 1) {
  const recording = await page.evaluateHandle((selectors) => {
    const frames: { time: number; places: ({ x: number; y: number; width: number; height: number } | null)[] }[] = [];
    const start = performance.now();
    const state = { frames, running: true };
    const look = () => {
      const places = selectors.map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
      });
      frames.push({ time: Math.round(performance.now() - start), places });
      if (state.running) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    return state;
  }, selectors);
  await act();
  await wait(seconds * 1000);
  const frames = await recording.evaluate((state) => {
    state.running = false;
    return state.frames;
  });
  await recording.dispose();
  return selectors.map((selector, index) => ({
    selector,
    path: frames.map(({ time, places }) => ({ time, ...places[index] })),
  }));
}

export async function sheet(images: (string | Buffer)[], file: string, { columns = 4, width = 400 } = {}) {
  const gap = 8;
  const tiles = await Promise.all(
    images.map((image) => sharp(image).resize({ width }).png().toBuffer({ resolveWithObject: true })),
  );
  const height = Math.max(...tiles.map(({ info }) => info.height));
  await sharp({
    create: {
      width: Math.min(columns, tiles.length) * (width + gap) - gap,
      height: Math.ceil(tiles.length / columns) * (height + gap) - gap,
      channels: 3,
      background: "#ff00ff",
    },
  })
    .composite(
      tiles.map(({ data }, index) => ({
        input: data,
        left: (index % columns) * (width + gap),
        top: Math.floor(index / columns) * (height + gap),
      })),
    )
    .png()
    .toFile(file);
}

export async function film(page: Page, file: string, act: () => Promise<unknown>, { seconds = 1, frames = 16 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const shots: Buffer[] = [];
  cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
    shots.push(Buffer.from(data, "base64"));
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png" });
  await act();
  await wait(seconds * 1000);
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  const step = Math.max(1, (shots.length - 1) / (frames - 1));
  const chosen = shots.filter((_, index) => Math.floor(index / step) !== Math.floor((index - 1) / step));
  await sheet(chosen, file);
  return shots.length;
}

export async function compare(before: string | Buffer, after: string | Buffer, file?: string) {
  const read = (image: string | Buffer) => sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([read(before), read(after)]);
  const { width, height } = a.info;
  if (width !== b.info.width || height !== b.info.height) {
    throw new Error(`The sizes differ: ${width}×${height} and ${b.info.width}×${b.info.height}`);
  }
  const marked = Buffer.from(b.data);
  let different = 0;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let pixel = 0; pixel < width * height; pixel++) {
    const at = pixel * 3;
    if (a.data[at] === b.data[at] && a.data[at + 1] === b.data[at + 1] && a.data[at + 2] === b.data[at + 2]) continue;
    different++;
    const [x, y] = [pixel % width, Math.floor(pixel / width)];
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
    marked.set([255, 0, 255], at);
  }
  if (file) await sharp(marked, { raw: { width, height, channels: 3 } }).png().toFile(file);
  return { different, box: different ? { left, top, right, bottom } : null };
}
