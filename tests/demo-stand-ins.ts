import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What the real projects build to, cut down to the parts that build:demos patches. */
export const standIns = {
  dino: {
    css:
      ":root{--bg:#f7f7f7;color-scheme:light}:root[data-theme=dark]{--bg:#080808;color-scheme:dark}" +
      "body{margin:0}.page{display:flex}.page p{opacity:.7;margin:0}",
    js:
      "var D=[[83,83,83],[172,172,172]],O=[[247,247,247],[8,8,8]],A=[[117,117,117],[138,138,138]]," +
      "j=[[192,192,192],[63,63,63]],M=`rgb(172,172,172)`;" +
      "class G{constructor(e){e.addEventListener(`pointerdown`,this.onPointerDown)}" +
      "destroy(){this.canvas.removeEventListener(`pointerdown`,this.onPointerDown)}" +
      "draw(){this.drawSky(t,n);for(let t of this.clouds)c(e,t.x);" +
      "for(let r of this.obstacles)r.kind===`ptera`?p(r):k(r);this.drawDino(t,n),this.drawHud()}" +
      'drawHud(){e.font=`bold 14px "Courier New", monospace`,e.fillText(n,i,22),i-=e.measureText(n).width+14,' +
      "e.fillText(`HI ${t(this.hi)}`,i,22)}" +
      'drawGameOver(){t.font=`bold 18px "Courier New", monospace`,t.fillText(`G A M E   O V E R`,n,55)}}' +
      "function Y(){let[e,t]=(0,l.useState)(J);return(0,l.useLayoutEffect)(()=>{document.documentElement.dataset.theme=e},[e])," +
      "(0,W.jsxs)(`main`,{children:[(0,W.jsx)(K,{theme:e,onToggle:()=>{t(n);try{save(n)}catch{}}}),(0,W.jsx)(X,{}),(0,W.jsx)(`p`,{children:`Press space to jump · ↓ to duck`})]})}" +
      "(0,u.createRoot)(root).render(Y);",
    html: '<meta charset="UTF-8">\n<title>demo</title>\n',
  },
  typing: {
    css:
      "#root{width:1280px;margin:0 auto}" +
      ".left-\\[-9999px\\]{left:-9999px}" +
      ".justify-between{justify-content:space-between}.whitespace-pre-wrap{white-space:pre-wrap}",
    js: 'const show=l=>l===" "?"\u00a0":l;',
    html: `<link
  rel="icon"
  href="/vite.svg"
/>
<link
  rel="preconnect"
  href="https://fonts.googleapis.com"
/>
<link
  rel="preconnect"
  href="https://fonts.gstatic.com"
  crossorigin
/>
<link
  href="https://fonts.googleapis.com/css2?family=Sora&display=swap"
  rel="stylesheet"
/>
<title>demo</title>
`,
  },
};

// Stands in for Vite: writes the "built" files to the folder given as --outDir.
const fakeVite = `
  const { mkdirSync, writeFileSync } = require("node:fs");
  const { css, js, html } = require("../built.json");
  const outDir = process.argv[process.argv.indexOf("--outDir") + 1];
  mkdirSync(outDir + "/assets", { recursive: true });
  writeFileSync(outDir + "/assets/index.css", css);
  writeFileSync(outDir + "/assets/index.js", js);
  writeFileSync(outDir + "/index.html", html);
`;

type Built = Partial<typeof standIns.typing>;

/** Runs a copy of build:demos next to the stand-ins. `dino` and `typing` replace some of their files. */
export function buildStandIns(
  dir: string,
  { dino, typing, remove }: { dino?: Built; typing?: Built; remove?: string } = {},
) {
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  for (const [repo, files] of [
    ["react/dino-game", { ...standIns.dino, ...dino }],
    ["prac/typing-test", { ...standIns.typing, ...typing }],
  ] as const) {
    const vite = `${repo}/node_modules/vite`;
    write(`${vite}/package.json`, '{ "type": "commonjs" }');
    write(`${vite}/built.json`, JSON.stringify(files));
    write(`${vite}/bin/vite.js`, fakeVite);
  }
  // The script and what it reads from the site.
  const fonts = ["inter", "bricolage-grotesque"].flatMap((name) =>
    ["index.css", `files/${name}-latin-wght-normal.woff2`].map(
      (file) => `node_modules/@fontsource-variable/${name}/${file}`,
    ),
  );
  for (const path of ["scripts", "src/styles/global.css", ...fonts]) {
    cpSync(path, join(dir, "site", path), { recursive: true });
  }
  if (remove) rmSync(join(dir, remove), { recursive: true });

  const { status, stderr } = spawnSync(process.execPath, [join(dir, "site/scripts/build-demos.mjs")], {
    encoding: "utf8",
  });
  const built = (path: string) => readFileSync(join(dir, "site/public/demos", path), "utf8");
  return { status, stderr, built };
}
