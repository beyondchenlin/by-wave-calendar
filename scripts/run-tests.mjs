#!/usr/bin/env node
// Tests historically write cwd/data and cwd/src/public/uploads. Always run against
// an exact, disposable source snapshot, never the live application's directories.
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const originalCwd = process.cwd();
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const temporaryParent = realpathSync(tmpdir());
const work = mkdtempSync(path.join(temporaryParent, "bwc-tests-"));
const token = randomUUID();
const marker = path.join(work, ".bwc-test-snapshot.json");
const modules = path.join(work, "node_modules");
const manifest = { token, sourceRoot: root, work, files: [], createdAt: new Date().toISOString() };
writeFileSync(marker, JSON.stringify({ token, sourceRoot: root }));
let child;
let interrupted;
let evidenceDirectory;
let code = 1;

function isPrivateOrRuntime(relative) {
  const rel = relative.replaceAll("\\", "/");
  const parts = rel.split("/");
  if (parts.some(p => p === "..") || path.isAbsolute(relative)) return true;
  if (/^(?:data|node_modules|dist|release|\.git)(?:\/|$)/.test(rel)) return true;
  if (rel.startsWith("src/public/uploads/")) return true;
  if (parts.some(p => p.startsWith(".env") && p !== ".env.example")) return true;
  return /\.(?:pem|key|p8|p12|pfx)$/i.test(rel) && rel !== "deploy/update-signing-pub.pem";
}
function sources() {
  return [...new Set(execFileSync("git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0").filter(p => p && !isPrivateOrRuntime(p) && existsSync(path.join(root, p))))].sort();
}
function copyFile(relative) {
  const from = path.join(root, relative);
  if (!lstatSync(from).isFile()) throw new Error("Snapshot requires a regular source file: " + relative);
  const bytes = readFileSync(from);
  const to = path.join(work, relative);
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  manifest.files.push({ path: relative.replaceAll("\\", "/"), sha256: hash(bytes), bytes: bytes.length });
}
function copyGenerated(relative) {
  const from = path.join(root, relative);
  if (!existsSync(from)) return;
  const info = lstatSync(from);
  if (info.isSymbolicLink()) throw new Error("Generated assets cannot be symlinks: " + relative);
  if (info.isDirectory()) {
    for (const name of readdirSync(from)) copyGenerated(path.join(relative, name));
  } else if (info.isFile()) copyFile(relative);
}
function reportPathArguments(args) {
  return args.map((arg, index) => {
    if (/^--outputFile(?:\.[^=]+)?=/.test(arg)) {
      const eq = arg.indexOf("=");
      return arg.slice(0, eq + 1) + path.resolve(originalCwd, arg.slice(eq + 1));
    }
    if (index && /^--outputFile(?:\.[^=]+)?$/.test(args[index - 1])) {
      return path.resolve(originalCwd, arg);
    }
    return arg;
  });
}
function cleanup() {
  if (path.dirname(work) !== temporaryParent ||
      !path.basename(work).startsWith("bwc-tests-") ||
      JSON.parse(readFileSync(marker, "utf8")).token !== token) {
    throw new Error("Snapshot cleanup ownership check failed; preserved at " + work);
  }
  // Unlink the junction itself before recursive removal; never traverse dependencies.
  if (existsSync(modules) || (() => { try { return lstatSync(modules).isSymbolicLink(); } catch { return false; } })()) {
    if (!lstatSync(modules).isSymbolicLink()) throw new Error("Expected dependency junction: " + modules);
    unlinkSync(modules);
  }
  rmSync(work, { recursive: true, force: false, maxRetries: 20, retryDelay: 100 });
}
function signalHandler(signal) {
  interrupted = signal;
  if (child && child.exitCode === null) child.kill(signal);
}
process.once("SIGINT", () => signalHandler("SIGINT"));
process.once("SIGTERM", () => signalHandler("SIGTERM"));

try {
  const listed = sources();
  for (const relative of listed) copyFile(relative);
  for (const generated of ["src/public/lib", "src/public/css/styles.css", "src/public/_built", "asset-version.txt"]) {
    copyGenerated(generated);
  }
  // A concurrent edit must not produce a mixed candidate snapshot.
  if (JSON.stringify(sources()) !== JSON.stringify(listed) ||
      manifest.files.some(file => hash(readFileSync(path.join(root, file.path))) !== file.sha256)) {
    throw new Error("Source changed while creating test snapshot. Retry after edits finish.");
  }
  symlinkSync(path.join(root, "node_modules"), modules, process.platform === "win32" ? "junction" : "dir");
  manifest.snapshotSha256 = hash(JSON.stringify(manifest.files));
  console.log("[test-isolation] Source snapshot: " + manifest.snapshotSha256);
  console.log("[test-isolation] Temporary working directory: " + work);
  if (process.env.BWC_TEST_EVIDENCE_DIR) {
    evidenceDirectory = path.resolve(originalCwd, process.env.BWC_TEST_EVIDENCE_DIR);
    mkdirSync(evidenceDirectory, { recursive: true });
    writeFileSync(path.join(evidenceDirectory, "snapshot-" + token + ".json"), JSON.stringify(manifest, null, 2));
  }
  const args = reportPathArguments(process.argv.slice(2));
  if (args.some(arg => /^--(?:root|config|dir|setupFiles|globalSetup|passWithNoTests|dangerouslyIgnoreUnhandledErrors)(?:=|$)/.test(arg) || /^-[cr]/.test(arg))) {
    throw new Error("Test root/config/dir overrides are not allowed outside the isolated snapshot.");
  }
  const systemEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|HOME|LANG|LC_.*|TZ|TERM|CI|NO_COLOR|FORCE_COLOR|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|BWC_BENCH|BWC_CHROME|BWC_SHOTS_DIR|BWC_BUNDLE_TAG|BWC_DEBUG|BWC_INTERACT)$/i.test(key)));
  const integration = args[0] === "--integration";
  if (integration) args.shift();
  // Native npm run check also leaves machine-readable evidence when requested.
  if (evidenceDirectory && !args.some(arg => /^--(?:reporter|outputFile)(?:[.=]|$)/.test(arg))) {
    args.push("--reporter=default", "--reporter=json",
      "--outputFile=" + path.join(evidenceDirectory, "vitest-" + (integration ? "integration-" : "unit-") + token + ".json"));
  }
  const vitestArgs = ["run", "--root", work, "--config",
    path.join(work, integration ? "vitest.integration.config.ts" : "vitest.config.ts"), ...args];
  child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), ...vitestArgs], {
    cwd: work,
    stdio: "inherit",
    shell: false,
    env: {
      ...systemEnv,
      NODE_ENV: "test",
      DATABASE_URL: "postgres://bwc_test:bwc_test@127.0.0.1:1/bwc_test",
      SESSION_SECRET: "isolated-test-only-secret-0123456789abcdef",
      PUBLIC_BASE_URL: "http://127.0.0.1:3000",
      HOST: "127.0.0.1",
      PORT: "3000",
    },
  });
  code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (status, signal) => resolve(signal ? (signal === "SIGINT" ? 130 : 143) : (status ?? 1)));
  });
  if (interrupted && code === 0) code = interrupted === "SIGINT" ? 130 : 143;
} catch (error) {
  console.error("[test-isolation] " + (error instanceof Error ? error.stack : String(error)));
  code = 1;
} finally {
  try { cleanup(); }
  catch (error) {
    console.error("[test-isolation] Cleanup failed; temporary evidence retained: " + work);
    console.error(error instanceof Error ? error.message : error);
    if (code === 0) code = 1;
  }
}
process.exitCode = code;
