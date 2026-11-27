#!/usr/bin/env node
// Keep the historical type-error ratchet identical on Windows, Linux and macOS.
// Unexpected compiler/configuration errors must fail instead of being lost in a pipe.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
// All six historical files have been repaired. Reintroducing ANY exclusion fails.
const ceiling = new Set();
function readConfig(name) {
  // Strip JSONC comments while leaving quoted paths and URLs untouched.
  const text = readFileSync(path.join(root, name), "utf8").replace(
    /"(?:\\[\s\S]|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
    token => token.startsWith("/") ? token.replace(/[^\r\n]/g, " ") : token,
  );
  return JSON.parse(text);
}
function normalized(file) {
  const local = path.isAbsolute(file) ? path.relative(root, file) : file;
  return local.replaceAll("\\", "/").replace(/^\.\//, "");
}
function main() {
  const expected = new Set(readConfig("tsconfig.test.backlog.json").files.map(normalized));
  const excluded = new Set(readConfig("tsconfig.test.json").exclude
    .map(normalized).filter(file => file !== "node_modules" && file !== "dist"));
  if (expected.size !== excluded.size || [...expected].some(file => !excluded.has(file) || !ceiling.has(file))) {
    throw new Error("The test backlog and test exclusions differ, or new debt was added.");
  }
  const compiler = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
  const result = spawnSync(process.execPath,
    [compiler, "-p", "tsconfig.test.backlog.json", "--noEmit", "--pretty", "false"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.signal || result.status === null || result.status > 2) {
    throw new Error("TypeScript did not complete: " + (result.signal ?? result.status));
  }
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  const actual = new Set();
  const unexpected = [];
  for (const line of output.split(/\r?\n/).filter(line => line.trim())) {
    const diagnostic = /^(.*?)\(\d+,\d+\): error TS\d+:/.exec(line);
    if (diagnostic) {
      const file = normalized(diagnostic[1]);
      actual.add(file);
      if (!expected.has(file)) unexpected.push(line);
    } else if (!/^\s/.test(line)) {
      unexpected.push(line);
    }
  }
  const repaired = [...expected].filter(file => !actual.has(file));
  if (unexpected.length || repaired.length || (actual.size > 0 && result.status === 0) ||
      (actual.size === 0 && result.status !== 0)) {
    process.stderr.write(output);
    if (repaired.length) console.error("Remove repaired files from BOTH backlog and exclusions:\n  " + repaired.join("\n  "));
    if (unexpected.length) console.error("Unexpected diagnostics:\n  " + unexpected.join("\n  "));
    return 1;
  }
  console.log("Historical type-error ratchet verified: " + expected.size + " files; no new exclusions.");
  return 0;
}
try { process.exitCode = main(); }
catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
