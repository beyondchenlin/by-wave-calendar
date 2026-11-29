import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { cases, inspectHome, inspectBottom, scrollHome } from "./visual-sweep-core.mjs";

// Standalone, opt-in visual tests. Never attaches to a user's existing browser.
const base = process.env.VISUAL_BASE_URL || "http://127.0.0.1:3000";
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname)) throw new Error("视觉测试仅允许本机应用");
const args = new Set(process.argv.slice(2));
const smoke = args.has("--smoke");
const matrix = cases({ smoke });
const out = path.resolve("docs/tangyou-home-redesign");
await mkdir(out, { recursive: true });
await writeFile(path.join(out, "visual-sweep-cases.json"), JSON.stringify({ generatedAt: new Date().toISOString(), smoke, combinationCount: matrix.length, cases: matrix }, null, 2));
if (args.has("--plan")) {
  console.log(JSON.stringify({ combinationCount: matrix.length, smoke }));
} else {
  const fixture = JSON.parse(await readFile(path.resolve(".local/visual-fixture.json"), "utf8"));
  if (fixture.version !== 2 || fixture.status !== "ready" || !fixture.runId) throw new Error("缺少已完成的独立测试数据清单");
  const accounts = fixture.accounts.filter(a => ["visual-a@tangyou.local", "visual-b@tangyou.local"].includes(a.email));
  if (accounts.length !== 2 || accounts.some(a => !a.password || !a.displayName.includes(fixture.runId))) throw new Error("测试账号清单无效");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  const results = [], errors = [], startedAt = new Date().toISOString();
  let navigationReadyAt = 0;
  async function pacedGoto(page, url) {
    const pause = navigationReadyAt - Date.now();
    if (pause > 0) await new Promise(resolve => setTimeout(resolve, pause));
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    navigationReadyAt = Date.now() + 35000;
    return response;
  }
  const reportPath = path.join(out, smoke ? "visual-sweep-smoke.json" : "visual-sweep.json");
  async function run(account) {
    const sessionPath = path.resolve(".local/visual-session-" + account.email.slice(0, 8) + ".json");
    let savedSession = null;
    try { const saved = JSON.parse(await readFile(sessionPath, "utf8")); if (saved.fixtureRunId === fixture.runId && Date.now() - saved.createdAt < 3600000) savedSession = saved.state; } catch (error) { if (error.code !== "ENOENT") throw error; }
    const context = await browser.newContext({ ...(savedSession ? { storageState: savedSession } : {}), locale: "zh-CN", timezoneId: "Asia/Shanghai", reducedMotion: "reduce", serviceWorkers: "block", viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();
    let activeCase = null;
    const scopedErrors = [];
    page.on("console", message => { if (message.type() === "error") scopedErrors.push({ caseId: activeCase?.id || "login", type: "console", text: message.text() }); });
    page.on("pageerror", error => scopedErrors.push({ caseId: activeCase?.id || "login", type: "pageerror", text: error.message }));
    page.on("response", response => {
      if (response.status() < 400) return;
      const retryAfter = Number(response.headers()["retry-after"]) || 0;
      if (response.status() === 429) navigationReadyAt = Math.max(navigationReadyAt, Date.now() + retryAfter * 1000 + 1000);
      scopedErrors.push({ caseId: activeCase?.id || "login", type: "http", status: response.status(), url: response.url(), retryAfter });
    });
    try {
      if (!savedSession) {
        const response = await pacedGoto(page, base + "/app/home");
        if (!response?.ok()) throw new Error("登录页HTTP状态：" + response?.status() + "；按服务器限流窗口等待后再运行");
        await page.locator('input[name="email"]').fill(account.email);
        await page.locator('input[name="password"]').fill(account.password);
        await page.locator('form[action="/login"] button[type="submit"]').click();
        await page.waitForURL(url => !url.pathname.endsWith("/login"), { timeout: 20000 });
        if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("登录要求额外验证，停止自动化");
        await writeFile(sessionPath, JSON.stringify({ fixtureRunId: fixture.runId, createdAt: Date.now(), state: await context.storageState() }), { mode: 0o600 });
      } else {
        await pacedGoto(page, base + "/app/home");
        if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("测试会话已失效，请删除本次测试会话文件后正常登录");
      }
      await page.clock.setFixedTime(new Date(fixture.fixedTime));
      let previousGroup = "", groupError = null;
      for (const row of matrix.filter(x => x.account === account.email)) {
        activeCase = row;
        const errorStart = scopedErrors.length;
        try {
          await page.setViewportSize({ width: row.width, height: row.height });
          const group = [row.palette, row.scale, row.mode].join("-");
          if (group === previousGroup && groupError) throw new Error(groupError);
          if (group !== previousGroup) {
            previousGroup = group; groupError = null;
            // Preferences follow the real reading script and existing theme cookies.
            await context.addCookies([{ name: "bwc_theme", value: row.palette, url: base, sameSite: "Lax" }, { name: "bwc_mode", value: row.mode, url: base, sameSite: "Lax" }]);
            await page.evaluate(scale => localStorage.setItem("bwc.readingScale", String(scale)), row.scale);
            await pacedGoto(page, base + "/app/home");
            await page.waitForFunction(() => document.querySelector("#tangyou-home")?.getAttribute("aria-busy") === "false", null, { timeout: 20000 });
            await page.waitForFunction(() => { const next = document.querySelector("#ty-next-card"); return !next || next.getAttribute("aria-busy") !== "true"; }, null, { timeout: 20000 });
            previousGroup = group;
          }
          await page.evaluate(scrollHome, "top");
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const check = await page.evaluate(inspectHome);
          if (check.measured?.scale !== row.scale || check.measured?.palette !== row.palette || check.measured?.mode !== row.mode) check.failures.push({ rule: "preference-application", expected: { scale: row.scale, palette: row.palette, mode: row.mode }, actual: check.measured });
          if (check.measured?.selectedDate !== "2026-11-28") check.failures.push({ rule: "fixed-clock", actual: check.measured?.selectedDate, expected: "2026-11-28" });
          if (row.width < 896) {
            await page.evaluate(scrollHome, "bottom");
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
            const bottomCheck = await page.evaluate(inspectBottom);
            check.failures.push(...bottomCheck.failures);
            check.bottomMeasured = bottomCheck.measured;
          }
          const consoleErrors = scopedErrors.slice(errorStart);
          if (consoleErrors.length) check.failures.push({ rule: "console-errors", errors: consoleErrors });
          results.push({ ...row, ...check });
        } catch (error) {
          if (!groupError) console.log(JSON.stringify({ executionFailure: row.id, message: error.message }));
          groupError = error.message;
          results.push({ ...row, failures: [{ rule: "execution", message: error.message }] });
        }
        if (results.length % (smoke ? 16 : 256) === 0) console.log(JSON.stringify({ progress: results.length, total: matrix.length, failed: results.filter(x => x.failures.length).length }));
      }
    } catch (error) {
      errors.push({ account: account.email, type: "setup", message: error.message });
    } finally {
      errors.push(...scopedErrors);
      await context.close();
    }
  }
  try {
    // Only this run's disposable fixture sessions; never an existing user's browser or session.
    // Sequential accounts avoid multiplying the app's normal per-IP request budget.
    for (const account of accounts) await run(account);
  } finally {
    await browser.close();
    results.sort((a, b) => a.id.localeCompare(b.id));
    const summary = { startedAt, finishedAt: new Date().toISOString(), source: "real local application /api/events", fixedTime: fixture.fixedTime, fixtureRunId: fixture.runId, smoke, expectedCombinationCount: matrix.length, combinationCount: results.length, failedCount: results.filter(x => x.failures.length).length, consoleErrorCount: errors.filter(x => x.type === "console" || x.type === "pageerror").length, httpErrorCount: errors.filter(x => x.type === "http").length, errors, results };
    await writeFile(reportPath, JSON.stringify(summary, null, 2) + "\n");
    const failureRules = {};
    for (const result of results) for (const failure of result.failures) failureRules[failure.rule] = (failureRules[failure.rule] || 0) + 1;
    console.log(JSON.stringify({ reportPath, combinationCount: summary.combinationCount, expected: matrix.length, failedCount: summary.failedCount, consoleErrorCount: summary.consoleErrorCount, errors: errors.slice(0, 8), failureRules }, null, 2));
    if (summary.combinationCount !== matrix.length || summary.failedCount || errors.length) process.exitCode = 1;
  }
}
