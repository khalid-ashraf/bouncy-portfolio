// Runs the type check, the build and all tests, and stops at the first failure.
// If they already passed on exactly these files, only the build runs again, because
// dist/ may be from other code. CI always runs everything, and so does "--fresh".
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const recordFile = join(root, "node_modules/.cache/verify.json");
// Chrome updates itself, so a pass does not count forever.
const maxAgeHours = 12;
const startedAt = Date.now();

function git(...args) {
  const { status, stdout, error } = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28 });
  if (error || status !== 0) throw error ?? new Error(`git ${args[0]} failed`);
  return stdout;
}

/**
 * Changes with any file Git does not ignore, committed or not, the installed package versions,
 * Node, and the settings in the environment. Undefined if Git cannot tell which files there are.
 */
function fingerprint() {
  try {
    // A copy of the project without its own .git may sit in a folder that another repo ignores.
    // Git then lists no files at all, and every change would go unnoticed.
    if (git("rev-parse", "--show-prefix").trim() !== "") return undefined;

    const settings = Object.entries(process.env).filter(([name]) => /^(ASTRO|NODE|PLAYWRIGHT|PUBLIC|PW|VITE)_/.test(name));
    const hash = createHash("sha256").update(JSON.stringify([process.version, process.platform, settings.sort()]));
    const listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
    for (const file of [...new Set(listed)].sort().concat("node_modules/.pnpm/lock.yaml")) {
      const path = join(root, file);
      // A deleted file is still listed until the deletion is committed.
      if (!existsSync(path)) continue;
      const content = readFileSync(path);
      hash.update(`${file}\0${content.length}\0`).update(content);
    }
    return hash.digest("hex");
  } catch {
    // Not a repo, no Git, or something unreadable, such as another repo inside this one.
    return undefined;
  }
}

/** The last result: `{ files, passedAt }` or `{ failedAt }`, with times in milliseconds. */
function readRecord() {
  try {
    return JSON.parse(readFileSync(recordFile, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function writeRecord(record) {
  mkdirSync(dirname(recordFile), { recursive: true });
  writeFileSync(recordFile, JSON.stringify(record));
}

function run(script) {
  const { status, error } = spawnSync(`pnpm run ${script}`, { cwd: root, stdio: "inherit", shell: true });
  if (!error && status === 0) return;
  // Replaces any earlier pass, so the next run starts from the beginning.
  writeRecord({ failedAt: Date.now() });
  if (error) throw error;
  process.exit(status ?? 1);
}

/** Runs only the build if these files passed not long ago. Returns whether that was enough. */
function reuse() {
  const files = fingerprint();
  const { files: passed, passedAt } = readRecord();
  const age = Date.now() - passedAt;
  if (!files || files !== passed || !(age >= 0 && age < maxAgeHours * 3_600_000)) return false;

  run("build");
  if (fingerprint() !== files) {
    console.log("\nA file changed during the build, so everything runs.");
    return false;
  }
  console.log(`\nREUSED: the type check and all tests passed on exactly these files at ${new Date(passedAt).toISOString()}.`);
  console.log('They did not run again. "pnpm verify --fresh" runs everything.');
  return true;
}

function runEverything() {
  const files = fingerprint();
  for (const script of ["check", "build", "test:all"]) run(script);
  // If a file changed during the run, it is unclear what passed. And a run that failed
  // in the meantime counts more than this pass.
  if (files && fingerprint() === files && !(readRecord().failedAt >= startedAt)) {
    writeRecord({ files, passedAt: Date.now() });
  }
}

const fresh = !!process.env.CI || process.argv.includes("--fresh");
if (fresh || !reuse()) runEverything();
