import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicKey = path.join(root, "deploy/tangyou/signing-public.pem");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const versionPattern = /^\d+\.\d+\.\d+-tangyou\.\d+$/;
const sourcePattern = /^(?:src\/(?!public\/uploads\/)|deploy\/tangyou\/|drizzle\/migrations\/(?:[^/]+\.sql$|meta\/_journal\.json$)|scripts\/(?:asset-version|build-nl-bundle|copy-vendor|minify-public-js)\.mjs$|scripts\/(?:create-admin|migrate)\.ts$|(?:package(?:-lock)?\.json|tsconfig\.json|tailwind\.config\.js|LICENSE)$)/;

function assertRegular(file) {
  if (!lstatSync(file).isFile()) throw new Error("Regular file required: " + file);
}

function write(to, bytes) {
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, bytes, { flag: "wx" });
}

function sources() {
  const listed = git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"])
    .split("\0").filter(p => {
      if ((!sourcePattern.test(p) && p !== "skills/tangyou-skill/examples/wang-shushu-2027/plan.json") || p.startsWith("src/web/private/")) return false;
      if (p.split("/").some(part => part.startsWith("."))) return false;
      if (/\.(?:pem|key|p8|p12|pfx|sqlite3?|dump)$/i.test(p) && p !== "deploy/tangyou/signing-public.pem") return false;
      return existsSync(path.join(root, p));
    });
  const files = [...new Set(listed)].sort().map(rel => {
    const from = path.join(root, rel);
    assertRegular(from);
    let bytes = readFileSync(from);
    if (rel.startsWith("deploy/tangyou/")) {
      bytes = Buffer.from(bytes.toString("utf8").replaceAll("\r\n", "\n"));
    }
    return { rel, bytes, digest: hash(bytes) };
  });
  const sha = hash(JSON.stringify(files.map(({ rel, digest }) => [rel, digest])));
  return { files, sha };
}

function keyFile(directory) {
  return path.resolve(directory, "tangyou-ed25519-private.pem");
}

function pinKey(directory) {
  const privateFile = keyFile(directory);
  const relative = path.relative(root, privateFile);
  if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
    throw new Error("Keep the private key outside the project.");
  }
  if (!existsSync(privateFile)) {
    if (existsSync(publicKey)) throw new Error("The public key is pinned. Locate the existing private key.");
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(privateFile, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  }
  const privateKey = createPrivateKey(readFileSync(privateFile));
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Expected the Tangyou Ed25519 private key.");
  const pem = createPublicKey(privateKey).export({ format: "pem", type: "spki" });
  if (!existsSync(publicKey)) write(publicKey, pem);
  const pinned = createPublicKey(readFileSync(publicKey)).export({ format: "pem", type: "spki" });
  if (pinned !== pem) throw new Error("Signing key does not match the pinned public key.");
  return { privateKey, pem };
}

function prepare(directory) {
  mkdirSync(directory);
  const { files, sha } = sources();
  for (const { rel, bytes } of files) write(path.join(directory, rel), bytes);
  const version = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")).version;
  if (!versionPattern.test(version)) throw new Error("Expected an independent Tangyou release version.");
  write(path.join(directory, "source.json"), JSON.stringify({
    version, sourceSha256: sha, baseCommit: git(["rev-parse", "HEAD"]).trim(),
  }, null, 2) + "\n");
  console.log("Prepared build " + version + " source SHA-256 " + sha);
}

function copyTree(build, payload, rel, exclude = () => false) {
  const from = path.join(build, rel);
  if (exclude(rel)) return;
  if (lstatSync(from).isDirectory()) {
    for (const name of readdirSync(from)) copyTree(build, payload, path.join(rel, name), exclude);
    return;
  }
  assertRegular(from);
  const to = path.join(payload, rel);
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
}

function pack(build, output, privateDirectory) {
  const { privateKey, pem } = pinKey(privateDirectory);
  const record = JSON.parse(readFileSync(path.join(build, "source.json"), "utf8"));
  if (!versionPattern.test(record.version) || sources().sha !== record.sourceSha256) {
    throw new Error("Prepared build and current release sources differ.");
  }
  const assetVersion = readFileSync(path.join(build, "asset-version.txt"), "utf8").trim();
  const nodeVersion = readFileSync(path.join(build, "linux-node-version.txt"), "utf8").trim();
  if (!/^[a-f0-9]{16}$/.test(assetVersion) || !/^v22\.\d+\.\d+$/.test(nodeVersion)) {
    throw new Error("Production asset stamp or Linux Node 22 build record is missing.");
  }
  const payload = path.join(output, "payload-" + record.version);
  const bundle = path.join(output, "tangyou-" + record.version + ".tar.gz");
  mkdirSync(payload);
  for (const rel of [
    "dist/src", "dist/skills/tangyou-skill/examples/wang-shushu-2027/plan.json", "dist/scripts/create-admin.js", "dist/scripts/migrate.js",
    "src/views", "src/public", "drizzle/migrations", "deploy/tangyou",
    "package.json", "package-lock.json", "LICENSE", "asset-version.txt",
  ]) {
    copyTree(build, payload, rel, name =>
      name.endsWith(".map") || path.basename(name) === "uploads" || path.basename(name) === ".DS_Store");
  }
  const minified = path.join(payload, "src/public/_built/calendar-app.js");
  assertRegular(minified);
  if (lstatSync(minified).size === 0) throw new Error("The compressed calendar script is empty.");
  const metadata = { ...record, assetVersion, nodeVersion, builtFor: "linux-x64" };
  write(path.join(payload, "tangyou-release.json"), JSON.stringify(metadata, null, 2) + "\n");
  if (existsSync(bundle)) throw new Error("Release already exists: " + bundle);
  execFileSync("tar", ["-czf", bundle, "-C", payload, "."], { stdio: "inherit" });
  const bytes = readFileSync(bundle);
  const signature = sign(null, bytes, privateKey);
  if (!verify(null, bytes, createPublicKey(pem), signature)) throw new Error("Release signature verification failed.");
  write(bundle + ".sig", signature);
  write(bundle + ".sha256", hash(bytes) + "  " + path.basename(bundle) + "\n");
  write(bundle + ".json", JSON.stringify({ ...metadata, archiveBytes: bytes.length, archiveSha256: hash(bytes) }, null, 2) + "\n");
  console.log("Signed " + bundle + " SHA-256 " + hash(bytes));
}

const [action, first, second, third] = process.argv.slice(2);
if (action === "pin-key" && first) {
  const { pem } = pinKey(first);
  console.log("Tangyou public key SHA-256 " + hash(pem));
} else if (action === "prepare" && first) {
  prepare(path.resolve(first));
} else if (action === "package" && first && second && third) {
  pack(path.resolve(first), path.resolve(second), path.resolve(third));
} else {
  throw new Error("Use pin-key <private-key-directory>, prepare <new-build-directory>, or package <linux-build-directory> <existing-output-directory> <private-key-directory>.");
}
