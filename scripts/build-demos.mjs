// Builds the playable projects into public/demos/. The projects are separate repos,
// expected in the folder above this one, and nothing is written to them.
// The built demos are committed, so the site itself builds without those repos.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

/** Changes made to the built files only. Each one must match exactly `count` times. */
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
];

const demos = [
  { name: "dino", repo: "../react/dino-game", patches: [] },
  { name: "typing", repo: "../prac/typing-test", patches: typingPatches },
  { name: "seats", repo: "../react/seat-booking", patches: [] },
].map(({ name, repo, patches }) => {
  const repoDir = resolve(root, repo);
  return {
    name,
    patches,
    repoDir,
    vite: join(repoDir, "node_modules/vite/bin/vite.js"),
    outDir: join(root, "public/demos", name),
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

function patch({ name, outDir }, { what, files, find, replace, count }) {
  let found = 0;
  for (const file of globSync(files, { cwd: outDir })) {
    const path = join(outDir, file);
    const patched = readFileSync(path, "utf8").replace(find, () => {
      found++;
      return replace;
    });
    writeFileSync(path, patched);
  }
  if (found !== count) {
    throw new Error(`${name}: expected ${count} of "${what}" in ${files}, but found ${found}`);
  }
}

try {
  // Check everything first, so a missing project does not leave the demos half rebuilt.
  demos.forEach(checkRepo);
  for (const demo of demos) {
    build(demo);
    for (const change of demo.patches) patch(demo, change);
  }
  console.log("\nBuilt all demos into public/demos/. Commit any changes.");
} catch (error) {
  console.error(`\nERROR: ${error.message}`);
  process.exitCode = 1;
}
