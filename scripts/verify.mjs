import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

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

function fingerprint() {
  try {
    // A copy of the project without its own .git may sit in a folder that another repo ignores.
    // Git then lists no files at all, and every change would go unnoticed.
    if (git("rev-parse", "--show-prefix").trim() !== "") return undefined;

    const settings = Object.entries(process.env).filter(([name]) => /^(ASTRO|NODE|PLAYWRIGHT|PUBLIC|PW|VITE)_/.test(name));
    const hash = createHash("sha256").update(JSON.stringify([process.version, process.platform, settings.sort()]));
    const listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
    const realRoot = realpathSync.native(root);
    for (const file of [...new Set(listed)].sort().concat("node_modules/.pnpm/lock.yaml")) {
      const path = join(root, file);
      // A deleted file is still listed until the deletion is committed.
      if (!existsSync(path)) continue;
      // On Windows, Git does not notice a rename that only changes upper or lower case.
      const nameOnDisk = relative(realRoot, realpathSync.native(path));
      const content = readFileSync(path);
      hash.update(`${file}\0${nameOnDisk}\0${content.length}\0`).update(content);
    }
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}

function readRecord() {
  try {
    return JSON.parse(readFileSync(recordFile, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function writeRecord(record) {
  if (!existsSync(join(root, "node_modules"))) return;
  try {
    mkdirSync(dirname(recordFile), { recursive: true });
    writeFileSync(recordFile, JSON.stringify(record));
  } catch (error) {
    try {
      rmSync(recordFile, { force: true });
    } catch {
    }
    console.warn(`\nWARNING: could not save the result, so use "pnpm verify --fresh" next time. ${error.message}`);
  }
}

const failedMeanwhile = () => readRecord().failedAt >= startedAt;

const env = process.env.CI ? process.env : { ...process.env, QUIET_TESTS: "1" };

function run(script) {
  const { status, error } = spawnSync(`pnpm run ${script}`, { cwd: root, env, stdio: "inherit", shell: true });
  if (!error && status === 0) return;
  writeRecord({ failedAt: Date.now() });
  if (error) throw error;
  process.exit(status ?? 1);
}

function reuse() {
  const files = fingerprint();
  const { files: passed, passedAt } = readRecord();
  const age = Date.now() - passedAt;
  if (!files || files !== passed || !(age >= 0 && age < maxAgeHours * 3_600_000)) return false;

  run("build");
  if (fingerprint() !== files || failedMeanwhile()) {
    console.log("\nA file changed or another run failed during the build, so everything runs.");
    return false;
  }
  console.log(`\nREUSED: the type check and all tests passed on exactly these files at ${new Date(passedAt).toISOString()}.`);
  console.log('They did not run again. "pnpm verify --fresh" runs everything.');
  return true;
}

function runEverything() {
  const files = fingerprint();
  writeRecord({ failedAt: readRecord().failedAt });
  for (const script of ["check", "build", "test:all"]) run(script);
  if (files && fingerprint() === files && !failedMeanwhile()) {
    writeRecord({ files, passedAt: Date.now() });
  }
}

const fresh = !!process.env.CI || process.argv.includes("--fresh");
if (fresh || !reuse()) runEverything();
