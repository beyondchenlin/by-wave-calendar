import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const checker = readFileSync(new URL("../scripts/check-test-type-backlog.mjs", import.meta.url), "utf8");
const fixtureDirs: string[] = [];
function run(output: string, status: number, expected: string[] = [], excluded = expected) {
  const dir = mkdtempSync(path.join(tmpdir(), "bwc-type-ratchet-"));
  fixtureDirs.push(dir);
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  mkdirSync(path.join(dir, "node_modules/typescript/bin"), { recursive: true });
  writeFileSync(path.join(dir, "scripts/check-test-type-backlog.mjs"), checker);
  writeFileSync(path.join(dir, "tsconfig.test.backlog.json"), "// JSONC configuration\n" + JSON.stringify({ files: expected }));
  writeFileSync(path.join(dir, "tsconfig.test.json"), JSON.stringify({ exclude: ["node_modules", "dist", ...excluded] }));
  writeFileSync(path.join(dir, "node_modules/typescript/package.json"), JSON.stringify({ name: "typescript" }));
  writeFileSync(path.join(dir, "node_modules/typescript/bin/tsc"),
    "process.stdout.write(" + JSON.stringify(output) + "); process.exitCode = " + status + ";");
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-test-type-backlog.mjs")],
    { encoding: "utf8", cwd: dir, timeout: 10000 });
}
afterEach(() => {
  for (const dir of fixtureDirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
describe("zero-debt test typecheck gate", () => {
  it("accepts a clean compiler with every test included", () => {
    expect(run("", 0).status).toBe(0);
  });
  it("rejects test errors with Windows path separators", () => {
    expect(run("test\\api_token_scope.test.ts(2,3): error TS2339: regression\n", 2).status).toBe(1);
  });
  it("rejects reintroduced historical exclusions even if both lists agree", () => {
    expect(run("", 0, ["test/api_token_scope.test.ts"]).status).toBe(1);
  });
  it("rejects new test errors", () => {
    expect(run("test/new_bug.test.ts(2,3): error TS2339: new error\n", 2).status).toBe(1);
  });
  it("rejects source errors and does not count only test diagnostics", () => {
    expect(run("src/server.ts(1,1): error TS1005: bad\n", 2).status).toBe(1);
  });
  it("rejects configuration errors without a file location", () => {
    expect(run("error TS5083: Cannot read configuration file.\n", 1).status).toBe(1);
  });
  it("rejects a failed compiler with no diagnostics", () => {
    expect(run("", 1).status).toBe(1);
  });
  it("rejects a compiler that reports errors while claiming success", () => {
    expect(run("src/server.ts(1,1): error TS1005: bad\n", 0).status).toBe(1);
  });
  it("rejects exclusions that use glob patterns", () => {
    expect(run("", 0, [], ["**/*.test.ts"]).status).toBe(1);
  });
  it("fails when the compiler executable is missing", () => {
    const result = run("", 0);
    const dir = fixtureDirs[fixtureDirs.length - 1];
    if (!dir) throw new Error("Compiler fixture was not created");
    rmSync(path.join(dir, "node_modules/typescript/bin/tsc"));
    const failure = spawnSync(process.execPath, [path.join(dir, "scripts/check-test-type-backlog.mjs")],
      { encoding: "utf8", cwd: dir, timeout: 10000 });
    expect(result.status).toBe(0);
    expect(failure.status).toBe(1);
  });
});
