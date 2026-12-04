import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { build } from "./build.mjs";

const assets = build();
const versions = { lite: "正式版", demo: "演示版" };
for (const [scope, label] of Object.entries(versions)) {
  const read = file => assets.get(scope + "/" + file).toString();
  test(scope + " has an empty personal calendar and a self-contained v11 PWA", () => {
    const html = read("index.html");
    assert.equal([...assets.keys()].filter(k => k.startsWith(scope + "/")).length, 6);
    assert.equal((html.match(/beforeinstallprompt/g) || []).length, 1);
    assert.equal((html.match(/id="calendar-install-script"/g) || []).length, 1);
    assert.ok(html.includes('<link rel="manifest" href="./manifest.webmanifest">'));
    assert.ok(html.includes("worker-src 'self'"));
    assert.ok(html.includes("manifest-src 'self'"));
    assert.ok(html.includes("apple-mobile-web-app-capable"));
    assert.ok(!html.includes("ios.mobileconfig"));
    const seed = JSON.parse(html.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
    assert.deepEqual(seed.items, []);
    assert.equal(seed.id, scope === "demo" ? "starter" : "share-v1");
    const sample = html.match(/<script id="demo" type="application\/json">([^<]+)</);
    if (scope === "demo") {
      assert.equal(JSON.parse(sample[1]).series.reduce((n, s) => n + s.dates.length, 0), 3770);
    } else {
      assert.equal(sample, null);
    }
    const app = JSON.parse(read("manifest.webmanifest"));
    assert.equal(app.name, "糖友日历 v11 · " + label + "（含资料袋）");
    assert.equal(app.short_name, scope === "lite" ? "糖友日历" : "糖友演示");
    for (const k of ["id", "start_url", "scope"]) assert.equal(app[k], "./");
    assert.equal(app.display, "standalone");
    assert.deepEqual(app.icons.map(i => i.purpose), ["any", "any", "maskable"]);
    for (const icon of app.icons) {
      const png = assets.get(path.posix.join(scope, icon.src));
      assert.equal(icon.type, "image/png");
      assert.equal(icon.sizes, png.readUInt32BE(16) + "x" + png.readUInt32BE(20));
    }
  });

  test(scope + " activation removes only its own obsolete caches", async () => {
    const other = scope === "lite" ? "demo" : "lite";
    const old = ["tangyou-" + scope + "-old", "tangyou-v10-" + scope + "-r1"];
    const keep = ["tangyou-v11-" + scope + "-r1", "tangyou-v11-" + other + "-r1",
      "tangyou-" + other + "-old", "unrelated"];
    const keys = new Set([...old, ...keep]);
    const handlers = {};
    let claimed = false;
    vm.runInNewContext(read("sw.js"), {
      self: { addEventListener: (name, cb) => { handlers[name] = cb; },
        clients: { claim: () => { claimed = true; } } },
      caches: { keys: async () => [...keys], delete: async key => keys.delete(key) },
    });
    let pending;
    handlers.activate({ waitUntil: p => { pending = p; } });
    await pending;
    assert.equal(claimed, true);
    assert.deepEqual([...keys], keep);
  });
}

// These tests run on a loopback origin in a disposable browser profile.
test("v11 browser regression", {
  skip: !process.env.PLAYWRIGHT_MODULE && "Set PLAYWRIGHT_MODULE to the Playwright ESM entry URL",
  timeout: 120000,
}, async t => {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname.slice(1);
    const file = pathname.replace(/\/$/, "/index.html");
    const body = assets.get(file);
    if (!body) return response.writeHead(404).end();
    const types = { html: "text/html; charset=utf-8", js: "application/javascript",
      png: "image/png", webmanifest: "application/manifest+json" };
    response.writeHead(200, { "Content-Type": types[file.split(".").pop()], "Cache-Control": "no-cache" });
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const phone = { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } };
  const url = scope => origin + "/" + scope + "/";
  const nav = (page, tab) => page.locator("nav [data-do=" + tab + "]").tap();
  const ready = page => page.locator("#offlineState", { hasText: "已可离线使用" }).waitFor();
  const add = async (page, title) => {
    await page.locator("#fab").tap();
    await page.fill("[name=title]", title);
    await page.fill("[name=start]", "");
    await page.check("[name=all]");
    await page.locator("#editor button:not([type=button])").tap();
    await page.waitForSelector("#editor", { state: "hidden" });
  };
  const open = async context => {
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    t.after(() => assert.deepEqual(errors, []));
    return page;
  };
  for (const [scope, label] of Object.entries(versions)) {
    await t.test(scope + " file, calendar views, documents and installation", async () => {
      const ctx = await browser.newContext(phone);
      const page = await open(ctx);
      const file = path.resolve(import.meta.dirname, "../../release", "糖友日历v11-" + label + ".html");
      await page.goto(pathToFileURL(file).href);
      assert.equal(await page.evaluate(() => window.TANGYOU_PWA.isWeb), false);
      await nav(page, "profile");
      await page.locator("#offlineState", { hasText: "本地文件可离线打开" }).waitFor();
      await page.goto(url(scope));
      assert.equal(await page.title(), "糖友日历 v11 · " + label + "（含资料袋）");
      assert.deepEqual(await page.locator("nav button").allTextContents(), ["首页", "日历", "资料袋", "我的"]);
      await nav(page, "calendar");
      await page.locator("#grid.week").waitFor();
      for (const view of ["day", "month", "week"]) {
        await page.locator("[data-view=" + view + "]").click();
        await page.locator("#grid." + view).waitFor();
      }
      await nav(page, "folder");
      assert.deepEqual(await page.locator("[data-do=doctab] .t-name").allTextContents(),
        ["化验单", "资质尺", "准备表"]);
      await nav(page, "profile");
      await ready(page);
      assert.equal(await page.locator("#offlineState").evaluate(el => getComputedStyle(el).color), "rgb(32, 110, 100)");
      await page.locator(".pwa-card h3", { hasText: "添加到手机桌面" }).waitFor();
      await page.evaluate(() => {
        const ev = new Event("beforeinstallprompt", { cancelable: true });
        ev.prompt = async () => { window.promptTapped = navigator.userActivation.isActive; };
        ev.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(ev);
      });
      await page.locator("[data-do=pwa-install]").tap();
      assert.equal(await page.evaluate(() => window.promptTapped), true);
      await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
      await page.locator(".pwa-card.installed").waitFor();
      await ctx.close();
    });
  }
  await t.test("concurrent tabs preserve drafts and synchronize all-day changes", async () => {
    const ctx = await browser.newContext(phone);
    const first = await open(ctx), second = await open(ctx);
    await first.goto(url("lite"));
    await first.locator("header [data-do=search]").tap();
    await second.goto(url("lite"));
    await add(second, "全天安排");
    await first.locator("#sheet [data-do=close]").first().tap();
    await first.locator(".agenda .item b", { hasText: "全天安排" }).first().waitFor();
    await nav(first, "calendar");
    await first.fill("#quick input", "保留草稿");
    await first.evaluate(() => {
      window.updated = new Promise(resolve => window.addEventListener("storage", () => resolve(true), { once: true }));
    });
    await add(second, "另一项");
    await first.evaluate(() => window.updated);
    assert.equal(await first.inputValue("#quick input"), "保留草稿");
    await ctx.close();
  });
  await t.test("export and offline reload keep both apps separate on the same origin", async () => {
    const ctx = await browser.newContext(phone);
    const page = await open(ctx);
    const titles = { lite: "正式版的安排", demo: "演示版的安排" };
    for (const [scope, title] of Object.entries(titles)) {
      await page.goto(url(scope));
      await add(page, title);
      await nav(page, "profile");
      await ready(page);
      const download = page.waitForEvent("download");
      await page.locator("[data-do=portable]").tap();
      const stream = await (await download).createReadStream();
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const file = Buffer.concat(chunks).toString();
      assert.ok(!file.includes('<link rel="manifest"'));
      assert.equal((file.match(/id="calendar-install-script"/g) || []).length, 1);
      const personal = JSON.parse(file.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
      assert.deepEqual(personal.items.map(item => item.title), [title]);
    }
    await ctx.setOffline(true);
    for (const [scope, title] of Object.entries(titles)) {
      await page.goto(url(scope));
      await page.reload();
      assert.deepEqual(await page.locator(".agenda .item b").allTextContents(), [title]);
    }
    await ctx.close();
  });
});
