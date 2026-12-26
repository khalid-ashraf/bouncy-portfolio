// Builds the playable projects into public/demos/. The projects are separate repos,
// expected in the folder above this one, and nothing is written to them.
// The built demos are committed, so the site itself builds without those repos.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { siteRgb, siteValue, writeTheme } from "./demo-theme.mjs";

const root = resolve(import.meta.dirname, "..");
const demosDir = join(root, "public/demos");

// Patches change the built files only. Each one must match exactly `count` times. "$&" keeps the match.

const sharedPatches = [
  {
    // Keeps the demos out of search results.
    what: "place for the noindex tag",
    files: "index.html",
    find: /(\s*)<title>/g,
    replace: '$1<meta name="robots" content="noindex">$&',
    count: 1,
  },
];

// Comes before the demo's own styles, so those win.
const themeLink = {
  what: "place for the theme",
  files: "index.html",
  find: /(\s*)<title>/g,
  replace: '$1<link rel="stylesheet" href="../theme/theme.css">$&',
  count: 1,
};

/** The game fades between a day and a night colour. With both the same, it is always dark. */
const dayAndNight = (rgb) => `[[${rgb}],[${rgb}]]`;

const dinoPatches = [
  themeLink,
  {
    what: "light and dark colours",
    files: "assets/*.css",
    find: /:root(?:\[data-theme=dark\])?\{[^}]*\}/g,
    replace: "",
    count: 2,
  },
  {
    what: "hint colour",
    files: "assets/*.css",
    find: /(\.page p\{)opacity:\.7/g,
    replace: "$1color:var(--fg-muted)",
    count: 1,
  },
  {
    // Taps count anywhere on the page. They must not select the hint, zoom or reload the page,
    // but pinching still zooms.
    what: "page rule",
    files: "assets/*.css",
    find: /\.page\{/g,
    replace: "html{touch-action:pinch-zoom;-webkit-user-select:none;user-select:none}$&",
    count: 1,
  },
  {
    // On a phone, the canvas alone is too small to tap. One is added and one is removed.
    what: "tap listener",
    files: "assets/*.js",
    find: /[\w$.]+(\.(?:add|remove)EventListener\(`pointerdown`,this\.onPointerDown\))/g,
    replace: "window$1",
    count: 2,
  },
  {
    what: "hint text",
    files: "assets/*.js",
    find: /`Press space to jump · ↓ to duck`/g,
    replace: "matchMedia(`(pointer:coarse)`).matches?`Tap anywhere to jump`:$&",
    count: 1,
  },
  {
    // Text in a canvas does not wait for its font, so the game does, but for 3 seconds at most.
    what: "start of the app",
    files: "assets/*.js",
    find: /\(0,[\w$]+\.createRoot\)/g,
    replace:
      "await Promise.race([Promise.allSettled([...document.fonts].map(font=>font.load()))," +
      "new Promise(done=>setTimeout(done,3e3))]);$&",
    count: 1,
  },
  {
    // Ignores the system's theme and any saved one.
    what: "first theme",
    files: "assets/*.js",
    find: /(\.useState\)\()[\w$]+(?=\);return\(0,[\w$]+\.useLayoutEffect\)\(\(\)=>\{document\.documentElement\.dataset\.theme=)/g,
    replace: "$1`dark`",
    count: 1,
  },
  {
    what: "theme button",
    files: "assets/*.js",
    find: /\(0,[\w$]+\.jsx\)\([\w$]+,\{theme:[\w$]+,onToggle:.*?\}\}\}\),/g,
    replace: "",
    count: 1,
  },
  {
    what: "main colour",
    files: "assets/*.js",
    find: /\[\[83,83,83\],\[172,172,172\]\]/g,
    replace: dayAndNight(siteRgb("--fg")),
    count: 1,
  },
  {
    what: "background colour",
    files: "assets/*.js",
    find: /\[\[247,247,247\],\[8,8,8\]\]/g,
    replace: dayAndNight(siteRgb("--bg")),
    count: 1,
  },
  {
    what: "high score colour",
    files: "assets/*.js",
    find: /\[\[117,117,117\],\[138,138,138\]\]/g,
    replace: dayAndNight(siteRgb("--fg-muted")),
    count: 1,
  },
  {
    // The site has no dark grey for this, so the clouds keep the one they had at night.
    what: "cloud colour",
    files: "assets/*.js",
    find: /\[\[192,192,192\],\[63,63,63\]\]/g,
    replace: dayAndNight("63,63,63"),
    count: 1,
  },
  {
    what: "sun colour",
    files: "assets/*.js",
    find: /`rgb\(172,172,172\)`/g,
    replace: `\`${siteValue("--fg-muted")}\``,
    count: 1,
  },
  {
    what: "dino colour",
    files: "assets/*.js",
    find: /this\.drawDino\([\w$]+,/g,
    replace: `this.drawDino(\`${siteValue("--accent")}\`,`,
    count: 1,
  },
  {
    what: "score font",
    files: "assets/*.js",
    find: /`bold 14px "Courier New", monospace`/g,
    replace: `\`600 14px ${siteValue("--font-body")}\``,
    count: 1,
  },
  {
    // A canvas cannot ask a font for digits of equal width, so each digit gets the space of a zero.
    what: "place for the score digits",
    files: "assets/*.js",
    find: /drawHud\(\)\{/g,
    replace:
      "drawScore(text,right){let{ctx}=this,widthOf=char=>ctx.measureText(char).width;" +
      "for(let char of[...text].reverse()){let width=widthOf(char),space=/\\d/.test(char)?widthOf(`0`):width;" +
      "ctx.fillText(char,right-(space-width)/2,22),right-=space}}$&",
    count: 1,
  },
  {
    what: "score text",
    files: "assets/*.js",
    find: /[\w$]+\.fillText\(([\w$]+|`HI \$\{[^}]*\}`),([\w$]+),22\)/g,
    replace: "this.drawScore($1,$2)",
    count: 2,
  },
  {
    what: "score width",
    files: "assets/*.js",
    find: /\.measureText\(([\w$]+)\)\.width\+14/g,
    replace: ".measureText($1.replace(/\\d/g,`0`)).width+14",
    count: 1,
  },
  {
    // The moon and the sun are often right behind "GAME OVER", which made it hard to read.
    what: "sky drawing",
    files: "assets/*.js",
    find: /this\.drawSky\(/g,
    replace: "this.state===`crashed`||$&",
    count: 1,
  },
  {
    // Clouds behind the words made them hard to read too.
    what: "cloud drawing",
    files: "assets/*.js",
    find: /for\(let [\w$]+ of this\.clouds\)(?=[\w$]+\([\w$]+,)/g,
    replace: "if(this.state!==`crashed`)$&",
    count: 1,
  },
  {
    // Leaves out a flyer behind "GAME OVER", which is 168 wide around 300, with its bottom at 55.
    // The flyer that ended the game is never there, and the cacti are all lower.
    what: "obstacle drawing",
    files: "assets/*.js",
    find: /(for\(let [\w$]+ of this\.obstacles)\)(?=[\w$]+\.kind===)/g,
    replace: "$1.filter(({x,y,w})=>this.state!==`crashed`||y>55||x+w<206||x>394))",
    count: 1,
  },
  {
    what: "game over font",
    files: "assets/*.js",
    find: /`bold 18px "Courier New", monospace`/g,
    replace: `\`600 26px ${siteValue("--font-heading")}\``,
    count: 1,
  },
  {
    what: "game over text",
    files: "assets/*.js",
    find: /([\w$]+)\.fillText\(`G A M E   O V E R`,([\w$]+),55\)/g,
    replace: "$1.letterSpacing=`-1.17px`,$1.fillText(`GAME OVER`,$2,55),$1.letterSpacing=`0px`",
    count: 1,
  },
];

const typingPatches = [
  {
    what: "fixed 1280px width",
    files: "assets/*.css",
    find: /#root\{width:1280px/g,
    replace: "#root{width:100%;max-width:1280px",
    count: 1,
  },
  {
    what: "Google Fonts links",
    files: "index.html",
    find: /\s*<link\s[^>]*href="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>/g,
    replace: "",
    count: 3,
  },
  {
    // The file does not exist. With no icon at all, the browser would ask for /favicon.ico.
    what: "missing icon",
    files: "index.html",
    find: /href="\/vite\.svg"/g,
    replace: 'href="data:,"',
    count: 1,
  },
  {
    // The app shows every space as a non-breaking one, so lines could only break inside words.
    what: "non-breaking space",
    files: "assets/*.js",
    find: /===" "\?"\u00a0"/g,
    replace: '===" "?" "',
    count: 1,
  },
  {
    // Undoes the change above on wide screens, to keep the original look there.
    what: "typing text rule",
    files: "assets/*.css",
    find: /\.whitespace-pre-wrap\{white-space:pre-wrap\}/g,
    replace: "$&@media(width>=960px){.whitespace-pre-wrap{white-space:break-spaces;line-break:anywhere}}",
    count: 1,
  },
  {
    // On narrow screens, the difficulty buttons move under the stats instead of off the edge.
    what: "header row rule",
    files: "assets/*.css",
    find: /\.justify-between\{justify-content:space-between\}/g,
    replace: "$&@media(width<960px){.justify-between{flex-wrap:wrap;gap:.5rem}}",
    count: 1,
  },
  {
    // The input that takes the typing is hidden below the text. On small screens, the browser
    // scrolled down to it on every key, away from the buttons and the start of the text.
    what: "hidden input rule",
    files: "assets/*.css",
    find: /\.left-\\\[-9999px\\\]\{left:-9999px\}/g,
    replace: "$&@media(width<960px){.left-\\[-9999px\\]{position:fixed;top:50%}}",
    count: 1,
  },
];

const demos = [
  { name: "dino", repo: "../react/dino-game", patches: dinoPatches },
  { name: "typing", repo: "../prac/typing-test", patches: typingPatches },
].map(({ name, repo, patches }) => {
  const repoDir = resolve(root, repo);
  return {
    name,
    patches: [...sharedPatches, ...patches],
    repoDir,
    vite: join(repoDir, "node_modules/vite/bin/vite.js"),
    outDir: join(demosDir, name),
  };
});

function checkRepo({ name, repoDir, vite }) {
  if (!existsSync(repoDir)) throw new Error(`${name}: the project is missing. Expected it in ${repoDir}`);
  if (!existsSync(vite)) throw new Error(`${name}: Vite is missing. Install the dependencies in ${repoDir}`);
}

function build({ name, repoDir, vite, outDir }) {
  // Without "--configLoader native", Vite writes a temporary file into the repo's node_modules.
  const args = ["build", "--configLoader", "native", "--base", "./", "--outDir", outDir, "--emptyOutDir"];
  const { status, error } = spawnSync(process.execPath, [vite, ...args], { cwd: repoDir, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`${name}: the Vite build failed`);
}

/** With Windows line endings in a project, Git would show its pages and images as changed. */
function useUnixLineEndings({ outDir }) {
  for (const file of globSync("*.{html,svg}", { cwd: outDir })) {
    const path = join(outDir, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("\r", ""));
  }
}

function patch({ name, outDir }, { what, files, find, replace, count }) {
  let found = 0;
  for (const file of globSync(files, { cwd: outDir })) {
    const path = join(outDir, file);
    const text = readFileSync(path, "utf8");
    found += text.match(find)?.length ?? 0;
    writeFileSync(path, text.replace(find, replace));
  }
  if (found !== count) {
    throw new Error(`${name}: expected ${count} of "${what}" in ${files}, but found ${found}`);
  }
}

try {
  // Check everything first, so a missing project does not leave the demos half rebuilt.
  demos.forEach(checkRepo);
  writeTheme(join(demosDir, "theme"));
  for (const demo of demos) {
    build(demo);
    useUnixLineEndings(demo);
    for (const change of demo.patches) patch(demo, change);
  }
  console.log("\nBuilt all demos into public/demos/. Commit any changes.");
} catch (error) {
  console.error(`\nERROR: ${error.message}`);
  process.exitCode = 1;
}
