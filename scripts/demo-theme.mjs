// The look the demos share with the site: its colours, fonts and focus ring. They are read from
// the site's own stylesheet and font packages, so they are not written down a second time.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const stylesheet = "src/styles/global.css";

/** The only part of the file that matches. */
function extract(path, what, find) {
  const found = readFileSync(join(root, path), "utf8").match(find) ?? [];
  if (found.length !== 1) throw new Error(`expected 1 of "${what}" in ${path}, but found ${found.length}`);
  return found[0];
}

const siteRule = (selector) => extract(stylesheet, selector, new RegExp(`^${selector} \\{[^}]*\\}`, "gm"));
const variables = siteRule(":root");
const siteRules = [variables, siteRule("html"), siteRule("body"), siteRule(":focus-visible")];

const fonts = ["bricolage-grotesque", "inter"].map((name) => {
  const folder = `node_modules/@fontsource-variable/${name}`;
  const file = `files/${name}-latin-wght-normal.woff2`;
  const rule = extract(`${folder}/index.css`, file, new RegExp(`@font-face \\{[^}]*/${file}[^}]*\\}`, "g"));
  return { path: join(root, folder, file), rule };
});

/** Writes theme.css, and the font files it uses, to the folder. */
export function writeTheme(dir) {
  mkdirSync(join(dir, "files"), { recursive: true });
  for (const { path } of fonts) cpSync(path, join(dir, "files", basename(path)));
  const note = `/* Made by scripts/demo-theme.mjs from ${stylesheet}. Do not edit. */`;
  writeFileSync(join(dir, "theme.css"), `${[note, ...fonts.map(({ rule }) => rule), ...siteRules].join("\n\n")}\n`);
}

/** The value of one of the site's CSS variables, for code that cannot use var(). */
export function siteValue(name) {
  const value = variables.match(new RegExp(`^ *${name}: (.*);$`, "m"))?.[1];
  if (!value) throw new Error(`${stylesheet} has no ${name}`);
  return value;
}

/** One of the site's colours as "red,green,blue". */
export function siteRgb(name) {
  const hex = siteValue(name).replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`${name} in ${stylesheet} is not a hex colour`);
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join();
}
