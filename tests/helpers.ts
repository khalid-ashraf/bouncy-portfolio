import type { Locator, Page } from "@playwright/test";

/** A live list of the page's requests that leave the site at `origin`. */
export function outsideRequests(page: Page, origin: string) {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== origin) outside.push(url.href);
  });
  return outside;
}

/** The font files the browser really drew the element's own text with. */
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
