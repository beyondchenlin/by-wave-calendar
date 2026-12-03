import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import path from "node:path";
import test from "node:test";
import { build } from "./build.mjs";

const assets = build();
for (const scope of ["demo", "lite"]) {
  const read = file => assets.get(scope + "/" + file).toString();
  test(scope + " has a clean calendar, its own install route and a removable Web Clip", () => {
    const html = read("index.html");
    assert.doesNotMatch(html, /shortcuts:\/\/|install-sheet|startInstallUi|已添加，请从桌面图标打开/);
    assert.equal((html.match(/beforeinstallprompt/g) || []).length, 1);
    assert.equal((html.match(/href="\.\/ios\.mobileconfig"/g) || []).length, 1);
    const seed = JSON.parse(html.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
    assert.deepEqual(seed.items, []);
    assert.equal(seed.id, scope === "demo" ? "demo-pwa-v1" : "share-v1");
    const sample = html.match(/<script id="demo" type="application\/json">([^<]+)</);
    if (scope === "demo") {
      assert.equal(JSON.parse(sample[1]).series.reduce((n, s) => n + s.dates.length, 0), 3770);
    } else {
      assert.equal(sample, null);
    }
    const app = JSON.parse(read("manifest.webmanifest"));
    for (const k of ["id", "start_url", "scope"]) assert.equal(app[k], "/" + scope + "/");
    for (const icon of app.icons) assert.ok(assets.has(scope + "/" + icon.src));
    const url = "https://tangyou.dongfengqi.top/" + scope + "/";
    assert.ok(html.includes('href="' + url + 'install.html"'));
    const clip = read("ios.mobileconfig");
    assert.ok(clip.includes("<key>IsRemovable</key><true/>"));
    assert.ok(clip.includes("<key>URL</key><string>" + url + "</string>"));
    assert.equal((clip.match(/<key>PayloadType<\/key>/g) || []).length, 2);
    assert.ok(clip.includes("<string>com.apple.webClip.managed</string>"));
  });
}

// Optional browser checks use an isolated local origin, no production accounts or data.
test("file and web installation, all-day validation, concurrent tabs and cache recovery", {
  skip: !process.env.PLAYWRIGHT_MODULE && "Set PLAYWRIGHT_MODULE to the Playwright ESM entry URL",
  timeout: 90000,
}, async t => {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname.slice(1);
    const file = pathname.replace(/\/(?:install\.html)?$/, "/index.html");
    const body = assets.get(file);
    if (!body) return response.writeHead(404).end();
    const types = { html: "text/html; charset=utf-8", js: "application/javascript",
      png: "image/png", webmanifest: "application/manifest+json" };
    response.writeHead(200, { "Content-Type": types[file.split(".").pop()] || "application/octet-stream" });
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1";
  const phone = { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } };
  const add = async (page, title) => {
    await page.locator("#fab").tap();
    await page.fill("[name=title]", title);
    await page.fill("[name=start]", "");
    await page.check("[name=all]");
    await page.locator("#editor button:not([type=button])").tap();
    await page.waitForSelector("#editor", { state: "hidden" });
  };
  for (const scope of ["lite", "demo"]) {
    const url = origin + "/" + scope + "/";
    const file = pathToFileURL(path.resolve(import.meta.dirname, "../../release",
      scope === "demo" ? "糖友日历-示例版.html" : "糖友日历-.html")).href;
    const android = await browser.newPage({ ...phone, viewport: { width: 320, height: 640 },
      userAgent: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36" });
    android.setDefaultTimeout(6500);
    const errors = [];
    android.on("pageerror", e => errors.push(e.message));
    await android.goto(file);
    await android.waitForSelector("main #go-install");
    assert.equal(await android.locator("dialog[open]").count(), 0);
    assert.equal(await android.locator("#install-bar").count(), 0);
    assert.equal(await android.locator("#go-install").getAttribute("href"),
      "https://tangyou.dongfengqi.top/" + scope + "/install.html");
    assert.ok(await android.locator("#install-guide").evaluate(el => el.scrollWidth <= el.clientWidth));
    await android.locator("#go-install").evaluate(a => a.onclick = e => e.preventDefault());
    await android.locator("#go-install").tap();
    // A refresh while the browser is handling the file must not discard the fallback.
    await android.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await android.waitForSelector("#install-backup input");
    assert.equal(await android.inputValue("#install-backup input"),
      "https://tangyou.dongfengqi.top/" + scope + "/install.html");
    await android.locator("nav [data-do=profile]").tap();
    assert.equal(await android.locator("#go-install").count(), 1);
    // Android can report appinstalled before the launcher has created an icon.
    await android.addInitScript(() => {
      window.addEventListener("beforeinstallprompt", e => {
        if (e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); }
      }, true);
    });
    await android.goto(url + "install.html");
    await android.waitForSelector("#install-guide");
    assert.ok(await android.locator("#native-install").isHidden());
    assert.equal(await android.locator("dialog[open],a[href*=mobileconfig]").count(), 0);
    assert.match(await android.innerText("#install-guide"), /安装应用.*添加到主屏幕/);
    for (const outcome of ["dismissed", "unavailable"]) {
      await android.evaluate(outcome => {
        const ev = new Event("beforeinstallprompt", { cancelable: true });
        ev.prompt = async () => {
          if (outcome === "unavailable") throw new Error("Prompt expired");
          return { outcome };
        };
        window.dispatchEvent(ev);
      }, outcome);
      await android.locator("#native-install").tap();
      await android.locator("#install-menu").waitFor();
      assert.equal(await android.locator("#native-install,dialog[open]").count(), 0);
      assert.ok(await android.locator("#toast").isHidden());
    }
    await android.evaluate(() => {
      const ev = new Event("beforeinstallprompt", { cancelable: true });
      ev.prompt = async () => {
        window.guideWasClosed = !document.querySelector("dialog").open && navigator.userActivation.isActive;
        window.dispatchEvent(new Event("appinstalled"));
        return { outcome: "accepted" };
      };
      window.dispatchEvent(ev);
    });
    await android.locator("#native-install").tap();
    assert.ok(await android.evaluate(() => window.guideWasClosed));
    assert.ok(await android.locator("#toast").isHidden());
    assert.equal(await android.evaluate(key => localStorage.getItem(key),
      "tangyou.install.v2." + scope + ".web.done"), null);
    await android.locator("nav [data-do=profile]").tap();
    assert.match(await android.innerText("#install-guide"), /桌面确认/);
    assert.equal(await android.locator("dialog[open]").count(), 0);
    await android.locator("header [data-do=search]").tap();
    assert.ok(await android.locator("dialog[open]:not(.install-sheet) #query").isVisible());
    assert.deepEqual(errors, []);
    await android.close();
    const embedded = await browser.newPage({ ...phone, userAgent: safari + " MicroMessenger/8.0" });
    await embedded.goto(url + "install.html");
    await embedded.waitForSelector("#install-guide");
    assert.equal(embedded.url(), url + "install.html");
    assert.equal(await embedded.locator("dialog[open],a[href*=mobileconfig]").count(), 0);
    assert.ok(await embedded.locator("[data-do=copyInstall]").isVisible());
    const ctx = await browser.newContext({ ...phone, userAgent: safari });
    ctx.setDefaultTimeout(6500);
    const first = await ctx.newPage(), second = await ctx.newPage();
    await first.goto(embedded.url());
    await first.waitForSelector("#install-guide");
    assert.equal(first.url(), url);
    assert.match(await first.locator("#install-guide").innerText(), /分享/);
    assert.equal(await first.locator("dialog[open]").count(), 0);
    const profile = first.locator("#install-guide a[href='./ios.mobileconfig']");
    assert.ok(await profile.isHidden());
    await first.locator("#install-guide summary").tap();
    assert.ok(await profile.isVisible());
    assert.equal(await profile.evaluate(link => link.href), url + "ios.mobileconfig");
    await first.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.ok(await profile.isVisible(), "Keep the expanded iPhone instructions when returning from Settings");
    await first.locator("header [data-do=search]").tap();
    await second.goto(url);
    await add(second, "全天安排");
    await first.locator("#sheet [data-do=close]").tap();
    await first.locator(".agenda .item b", { hasText: "全天安排" }).first().waitFor();
    await first.locator("nav [data-do=calendar]").tap();
    await first.fill("#quick input", "未提交的内容");
    await add(second, "另一项");
    await first.locator("nav [data-do=profile]").tap();
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    await first.locator("nav [data-do=calendar]").tap();
    await first.fill("#quick input", "保留草稿");
    await first.evaluate(() => {
      window.updated = new Promise(resolve => window.addEventListener("storage", () => resolve(true), { once: true }));
    });
    await add(second, "第三项");
    await first.evaluate(() => window.updated);
    assert.equal(await first.inputValue("#quick input"), "保留草稿");
    await ctx.setOffline(true);
    await first.evaluate(async () => {
      const key = (await caches.keys()).find(k => k.startsWith("tangyou-"));
      await (await caches.open(key)).delete(location.href);
    });
    await first.locator("nav [data-do=profile]").tap();
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("联网刷新"));
    await ctx.setOffline(false);
    await first.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    await ctx.setOffline(true);
    await first.reload();
    assert.equal(await first.locator(".agenda .item").count(), 3);
    await ctx.close();
    await embedded.close();
    const installed = await browser.newPage(phone);
    await installed.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    await installed.goto(url + "install.html");
    await installed.locator("nav [data-do=profile]").tap();
    assert.equal(await installed.locator("dialog[open],#install-guide,[data-do=install]").count(), 0);
    await installed.close();
  }
  // Both icons share one origin. Exported files and offline launches must
  // stay separate, and neither app may evict the other's cached home page.
  const shared = await browser.newContext(phone);
  shared.setDefaultTimeout(6500);
  const page = await shared.newPage();
  const titles = { lite: "正式版的安排", demo: "演示版的安排" };
  for (const [scope, title] of Object.entries(titles)) {
    await page.goto(origin + "/" + scope + "/");
    await add(page, title);
    await page.locator("nav [data-do=profile]").tap();
    await page.waitForFunction(() => document.querySelector("#offlineState")?.textContent.includes("已可离线"));
    const download = page.waitForEvent("download");
    await page.locator("[data-do=portable]").tap();
    const stream = await (await download).createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const file = Buffer.concat(chunks).toString();
    assert.doesNotMatch(file, /<link rel="manifest"/);
    const personal = JSON.parse(file.match(/<script id="seed" type="application\/json">([^<]+)</)[1]);
    assert.deepEqual(personal.items.map(item => item.title), [title]);
    assert.ok(file.includes('href="https://tangyou.dongfengqi.top/' + scope + '/install.html"'));
  }
  await shared.setOffline(true);
  for (const [scope, title] of Object.entries(titles)) {
    await page.goto(origin + "/" + scope + "/install.html");
    assert.deepEqual(await page.locator(".agenda .item b").allTextContents(), [title]);
  }
  await shared.close();
});
