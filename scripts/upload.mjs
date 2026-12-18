// Publishes what `npm run release` built: creates the GitHub release for the version's tag and
// attaches the installer and latest.json. From then on installed copies are offered the update.
// Needs GitHub's command-line tool, signed in: https://cli.github.com
//
// `npm run upload -- --dry-run` runs every check and uploads nothing.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const fail = (message) => {
  console.error(`\nUpload stopped: ${message}`);
  process.exit(1);
};
const run = (command, args, input) => {
  const done = spawnSync(command, args, { cwd: root, encoding: "utf8", input });
  return { ok: done.status === 0, missing: done.error?.code === "ENOENT", out: (done.stdout ?? "").trim(), err: (done.stderr ?? "").trim() };
};
const git = (...args) => run("git", args);
// A terminal opened before the tool was installed doesn't have it on its path yet.
const ghPath = run("gh", ["--version"]).missing ? join(process.env.ProgramFiles ?? "", "GitHub CLI", "gh.exe") : "gh";
const gh = (...args) => run(ghPath, args);
/** The description goes in through standard input, so no character in it can be misread as an option. */
const ghWithNotes = (notes, ...args) => run(ghPath, [...args, "--notes-file", "-"], notes);

const version = /^version\s*=\s*"(\d+\.\d+\.\d+)"/m.exec(readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8"))?.[1];
if (!version) fail("no version found in src-tauri/Cargo.toml.");
const tag = `v${version}`;
const installer = join(root, "release", `2FA-Authenticator_${version}_x64-setup.exe`);
const manifest = join(root, "release", "latest.json");
if (!existsSync(installer) || !existsSync(manifest)) fail(`release/ has no files for ${version}. Run "npm run release" first.`);
const latest = JSON.parse(readFileSync(manifest, "utf8"));
if (latest.version !== version) fail(`release/latest.json is for ${latest.version}, not ${version}. Run "npm run release" again.`);

// The release must be the code the tag names, so the tag has to be this commit, on GitHub.
if (git("status", "--porcelain", "--untracked-files=no").out) fail("there are changes that aren't committed.");
const head = git("rev-parse", "HEAD").out;
if (git("rev-parse", `${tag}^{commit}`).out !== head) fail(`the tag ${tag} is missing or is not the current commit.`);
if (!git("ls-remote", "origin", `refs/tags/${tag}^{}`).out.startsWith(head)) fail(`the tag ${tag} isn't on GitHub yet. Push it first.`);

if (gh("--version").missing) fail("GitHub's command-line tool (gh) isn't installed.");
if (!gh("auth", "status").ok) fail('not signed in to GitHub. Run "gh auth login".');

const published = gh("release", "view", tag, "--json", "assets,isDraft,isPrerelease");
if (published.ok) {
  // Already there: say whether it is what was built here.
  const problem = publishedProblem(JSON.parse(published.out));
  if (problem) fail(`${tag} is already published, but ${problem}`);
  console.log(`${tag} is already published, and its files match the ones in release/.`);
  process.exit(0);
}
if (dryRun) {
  console.log(`Everything is ready. Without --dry-run this would publish ${tag} with:\n  ${installer}\n  ${manifest}`);
  process.exit(0);
}

const created = ghWithNotes(latest.notes, "release", "create", tag, installer, manifest, "--verify-tag", "--latest", "--title", `Version ${version}`);
if (!created.ok) fail(`GitHub refused the release.\n${created.err}`);
const after = gh("release", "view", tag, "--json", "assets,isDraft,isPrerelease");
const problem = after.ok ? publishedProblem(JSON.parse(after.out)) : "it could not be read back.";
if (problem) fail(`${tag} was published, but ${problem}`);
console.log(`Version ${version} is published: ${created.out}\nInstalled copies will be offered it the next time they check.`);

/** Compares a published release with the files in release/. Returns what is wrong, or "". */
function publishedProblem(release) {
  if (release.isDraft) return "it is still a draft, so nobody is offered it.";
  if (release.isPrerelease) return "it is marked as a pre-release, so nobody is offered it.";
  for (const file of [installer, manifest]) {
    const name = file.split(/[\\/]/).pop();
    const asset = release.assets.find((a) => a.name === name);
    if (!asset) return `${name} is not attached.`;
    const digest = `sha256:${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
    if (asset.digest !== digest) return `${name} on GitHub is not the file in release/.`;
  }
  return "";
}
