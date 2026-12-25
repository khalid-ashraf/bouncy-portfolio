// Stops private terms from being published. The terms are in private-terms.txt,
// which is never committed. Checks every commit that is not on origin/main yet
// (author, message, file names and changes), and any text files given as arguments.
// Says where a term was found, but not which one.
// Exit codes: 0 = clean, 1 = private term found, 2 = could not check.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 30, stdio: ["ignore", "pipe", "pipe"] });

try {
  const root = git("rev-parse", "--show-toplevel").trim();
  const terms = readFileSync(join(root, "private-terms.txt"), "utf8")
    .split(/\r?\n/)
    .map((term) => term.trim())
    .filter(Boolean);
  if (terms.length === 0) throw new Error("private-terms.txt is empty");

  // Whole words only, so a longer word that starts with a term is allowed.
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  const pattern = new RegExp(`(?<![a-z0-9])(?:${escaped.join("|")})(?![a-z0-9])`, "i");

  const published = git("branch", "-r", "--list", "origin/main").trim() !== "";
  const commits = git("rev-list", published ? "origin/main..HEAD" : "HEAD").split("\n").filter(Boolean);
  const format = "--format=%an %ae%n%cn %ce%n%B";

  const found = [];
  for (const commit of commits) {
    if (pattern.test(git("show", "-m", "-p", format, commit))) found.push(`commit ${commit.slice(0, 7)}`);
  }
  const files = process.argv.slice(2);
  for (const file of files) {
    if (pattern.test(readFileSync(file, "utf8"))) found.push(file);
  }

  for (const place of found) console.log(`PRIVATE TERM in ${place}`);
  if (found.length === 0) console.log(`OK: no private terms in ${commits.length} commits and ${files.length} files.`);
  process.exitCode = found.length === 0 ? 0 : 1;
} catch (error) {
  console.error(`ERROR: could not check. ${error.message}`);
  process.exitCode = 2;
}
