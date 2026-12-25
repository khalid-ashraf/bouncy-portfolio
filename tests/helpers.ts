import type { Page } from "@playwright/test";

/** A live list of the page's requests that leave the site at `origin`. */
export function outsideRequests(page: Page, origin: string) {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== origin) outside.push(url.href);
  });
  return outside;
}
