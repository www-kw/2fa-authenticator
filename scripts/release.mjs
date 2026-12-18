// Builds the installer for the version in Cargo.toml, signs it, and writes the two files a
// GitHub Release needs into release/: the installer and latest.json, which installed copies
// read to learn that a new version exists. Nothing is uploaded.
//
// The signing key is read from ~/.tauri/twofa-authenticator.key, or from the file named by
// TWOFA_SIGNING_KEY. Installed copies accept updates signed by that key and no other.
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/www-kw/2fa-authenticator";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fail = (message) => {
  console.error(`\nRelease stopped: ${message}`);
  process.exit(1);
};
const run = (name, command, args, env = {}) => {
  console.log(`\n> ${name}`);
  const done = spawnSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  if (done.status !== 0) fail(`${name} failed.`);
};

const version = /^version\s*=\s*"(\d+\.\d+\.\d+)"/m.exec(readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8"))?.[1];
if (!version) fail("no version found in src-tauri/Cargo.toml.");
const notes = releaseNotes(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
if (!notes) fail(`CHANGELOG.md has no section for ${version}. Describe the changes first.`);
const config = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const keyFile = process.env.TWOFA_SIGNING_KEY ?? join(homedir(), ".tauri", "twofa-authenticator.key");
if (!existsSync(keyFile)) fail(`the signing key is missing: ${keyFile}`);

// The tests also bring Cargo.lock up to date with the new version.
run("Tests", "cargo", ["test", "--manifest-path", "src-tauri/Cargo.toml"]);
run("Build", process.execPath, [join(root, "node_modules/@tauri-apps/cli/tauri.js"), "build"], {
  TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyFile, "utf8"),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TWOFA_SIGNING_KEY_PASSWORD ?? "",
});

const built = join(root, "src-tauri/target/release/bundle/nsis", `${config.productName}_${version}_x64-setup.exe`);
if (!existsSync(built) || !existsSync(`${built}.sig`)) fail(`the build did not produce ${built} and its .sig.`);
const signature = readFileSync(`${built}.sig`, "utf8");
const problem = signatureProblem(readFileSync(built), signature, config.plugins.updater.pubkey, version);
// Publishing a signature that installed copies reject would leave them unable to update.
if (problem) fail(`${problem} Installed copies would refuse this update.`);

// GitHub turns spaces in file names into dots, so the name has none.
const name = `2FA-Authenticator_${version}_x64-setup.exe`;
const out = join(root, "release");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
copyFileSync(built, join(out, name));
const latest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature, url: `${REPOSITORY}/releases/download/v${version}/${name}` } },
};
writeFileSync(join(out, "latest.json"), JSON.stringify(latest, null, 2) + "\n");

console.log(`
Version ${version} is built and its signature is valid. In release/:
  ${name}
  latest.json

To publish it:
  1. Commit, tag the commit v${version}, and push both.
  2. On GitHub, create a release from the tag v${version} and attach both files.
     Don't mark it as a pre-release: installed copies look at the latest full release.`);

/** The changelog section for a version, as plain text. */
function releaseNotes(changelog, wanted) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## ${wanted} `) || line === `## ${wanted}`);
  if (start < 0) return "";
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  const text = [];
  for (const line of lines.slice(start + 1, end < 0 ? undefined : end)) {
    if (line.startsWith("### ")) text.push("", `${line.slice(4)}:`);
    else if (line.startsWith("- ")) text.push(line);
    // A wrapped line belongs to the item or paragraph before it.
    else if (line.trim() && text.length && text.at(-1) !== "" && !text.at(-1).endsWith(":")) text.push(`${text.pop()} ${line.trim()}`);
    else if (line.trim()) text.push(line.trim());
    else text.push("");
  }
  return text.join("\n").replace(/\*\*/g, "").replace(/\n{3,}/g, "\n\n").replace(/:\n\n- /g, ":\n- ").trim();
}

/** Checks a Tauri (minisign) signature the way an installed copy does. Returns what is wrong, or "". */
function signatureProblem(file, signatureFile, publicKeyFile, wantedVersion) {
  const decode = (text) => Buffer.from(text, "base64");
  const publicKey = decode(decode(publicKeyFile).toString("utf8").trim().split("\n")[1]);
  const [, signatureLine, commentLine, globalLine] = decode(signatureFile).toString("utf8").trim().split("\n");
  const signed = decode(signatureLine);
  if (publicKey.length !== 42 || signed.length !== 74 || !commentLine?.startsWith("trusted comment: ")) {
    return "The signature file is not in the expected format.";
  }
  if (signed.subarray(0, 2).toString() !== "ED") return "The signature is not of the prehashed kind.";
  if (!signed.subarray(2, 10).equals(publicKey.subarray(2, 10))) {
    return "The installer was signed with a different key than the one in tauri.conf.json.";
  }
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicKey.subarray(10)]),
    format: "der",
    type: "spki",
  });
  const digest = createHash("blake2b512").update(file).digest();
  if (!verify(null, digest, key, signed.subarray(10))) return "The signature does not match the installer.";
  const comment = commentLine.slice("trusted comment: ".length);
  const signedComment = Buffer.concat([signed.subarray(10), Buffer.from(comment)]);
  if (!verify(null, signedComment, key, decode(globalLine))) return "The signature's comment was changed after signing.";
  if (!comment.split("\t").includes(`version:${wantedVersion}`)) return `The signature does not say it is for version ${wantedVersion}.`;
  return "";
}
