import { expect, type Locator, type Page } from "@playwright/test";

export function outsideRequests(page: Page, origin: string) {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== origin) outside.push(url.href);
  });
  return outside;
}

export async function drawnFonts(page: Page, locator: Locator) {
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

// Not the "outline" shorthand: Chrome versions disagree on the order of its parts.
export async function expectLimeRing(control: Locator, message?: string) {
  await expect(control, message).toHaveCSS("outline-color", "rgb(198, 241, 53)");
  await expect(control, message).toHaveCSS("outline-style", "solid");
  await expect(control, message).toHaveCSS("outline-width", "2px");
}

export const stillness = (page: Page) =>
  page.waitForFunction(() =>
    document.getAnimations().every(
      (animation) => animation.effect!.getComputedTiming().iterations === Infinity || animation.playState === "finished",
    ),
  );

export function countFrames(page: Page) {
  return page.addInitScript(() => {
    const request = window.requestAnimationFrame;
    let frames = 0;
    const show = () => (document.documentElement.dataset.frames = String(frames));
    document.addEventListener("DOMContentLoaded", show);
    window.requestAnimationFrame = (callback) => {
      frames++;
      show();
      return request(callback);
    };
  });
}

export async function expectIdle(page: Page, seconds = 1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busySeconds = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "TaskDuration")!.value;
  };
  await page.evaluate(() => {
    document.documentElement.dataset.changes = "0";
    new MutationObserver((changes) => {
      const { dataset } = document.documentElement;
      dataset.changes = String(Number(dataset.changes) + changes.length);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const frames = () => page.evaluate(() => Number(document.documentElement.dataset.frames));
  const framesBefore = await frames();
  expect(framesBefore, "the frames are counted").not.toBeNaN();

  const before = await busySeconds();
  await page.waitForTimeout(seconds * 1000);
  const busy = (await busySeconds()) - before;
  await cdp.detach();
  expect(busy, "seconds the page was busy").toBeLessThan(0.1);
  expect(await frames(), "frames").toBe(framesBefore);
  await expect(page.locator("html"), "changes to the page").toHaveAttribute("data-changes", "0");
}
