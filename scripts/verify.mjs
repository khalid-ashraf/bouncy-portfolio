// Runs the type check, the build and all tests, and stops at the first failure.
// If they already passed on exactly these files, only the build runs again, because
// dist/ may be from other code. CI always runs everything, and so does "--fresh".
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const passFile = join(root, "node_modules/.cache/verify-pass.json");
// Chrome updates itself, so a pass does not count forever.
const maxAgeHours = 12;

/** Changes with any file Git does not ignore, committed or not, the installed packages and Node. */
function fingerprint() {
  const { status, stdout, error } = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });
  if (error || status !== 0) throw error ?? new Error("could not list the files");
  const hash = createHash("sha256").update(`${process.version} ${process.platform}\0`);
  const files = [...new Set(stdout.split("\0").filter(Boolean))].sort();
  for (const file of [...files, "node_modules/.pnpm/lock.yaml"]) {
    const path = join(root, file);
    // A deleted file is still listed until the deletion is committed.
    if (!existsSync(path)) continue;
    const content = readFileSync(path);
    hash.update(`${file}\0${content.length}\0`).update(content);
  }
  return hash.digest("hex");
}

/** When these files passed, or nothing if they did not, or too long ago. */
function earlierPass(files) {
  try {
    const pass = JSON.parse(readFileSync(passFile, "utf8"));
    const age = Date.now() - Date.parse(pass.at);
    return pass.files === files && age >= 0 && age < maxAgeHours * 3_600_000 ? pass.at : undefined;
  } catch {
    return undefined;
  }
}

function run(script) {
  const { status, error } = spawnSync(`pnpm run ${script}`, { cwd: root, stdio: "inherit", shell: true });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

const fresh = !!process.env.CI || process.argv.includes("--fresh");
const files = fingerprint();
const passedAt = fresh ? undefined : earlierPass(files);

if (passedAt) {
  run("build");
  console.log(`\nREUSED: the type check and all tests passed on exactly these files at ${passedAt}.`);
  console.log('They did not run again. "pnpm verify --fresh" runs everything.');
} else {
  rmSync(passFile, { force: true });
  for (const script of ["check", "build", "test:all"]) run(script);
  // If a file changed during the run, it is unclear what passed.
  if (fingerprint() === files) {
    mkdirSync(dirname(passFile), { recursive: true });
    writeFileSync(passFile, JSON.stringify({ files, at: new Date().toISOString() }));
  }
}
