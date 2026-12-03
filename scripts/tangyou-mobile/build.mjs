import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repo = path.resolve(import.meta.dirname, "../..");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = [
  { scope: "lite", file: "糖友日历-.html", label: "糖友日历", seed: "share-v1",
    description: "保存在本机的个人日历，可离线使用，支持备份和恢复。" },
  { scope: "demo", file: "糖友日历-示例版.html", label: "糖友日历演示", seed: "starter",
    description: "体验带有示例日程的糖友日历，可离线浏览和试用。" },
];

function webClip(scope, label, icon) {
  const id = "top.dongfengqi.tangyou." + scope;
  const url = "https://tangyou.dongfengqi.top/" + scope + "/";
  // Stable payload identities let an update replace the same removable Web Clip.
  const uuid = sub => {
    const x = hash(id + "." + sub).toUpperCase();
    return [x.slice(0, 8), x.slice(8, 12), "4" + x.slice(13, 16),
      "8" + x.slice(17, 20), x.slice(20, 32)].join("-");
  };
  const str = (k, v) => "<key>" + k + "</key><string>" + v + "</string>\n";
  const meta = (type, sub) => str("PayloadType", type) + str("PayloadDisplayName", label)
    + str("PayloadUUID", uuid(sub)) + str("PayloadIdentifier", id + "." + sub)
    + "<key>PayloadVersion</key><integer>1</integer>\n";
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n',
    '<plist version="1.0"><dict>\n', meta("Configuration", "profile"),
    str("PayloadDescription", "仅添加一个可移除的主屏幕网页图标，打开 " + url),
    str("PayloadOrganization", "糖友日历"),
    "<key>PayloadRemovalDisallowed</key><false/><key>PayloadContent</key><array><dict>\n",
    meta("com.apple.webClip.managed", "webclip"), str("URL", url), str("Label", label),
    "<key>FullScreen</key><true/><key>IsRemovable</key><true/><key>Precomposed</key><true/>",
    "<key>Icon</key><data>", icon, "</data></dict></array></dict></plist>\n",
  ].join("");
}

function onlinePage(file, app) {
  const seed = JSON.parse(file.match(/<script id="seed" type="application\/json">([^<]+)<\/script>/)?.[1]);
  assert.deepEqual(seed.items, [], "Refusing to publish a personal backup");
  assert.equal(seed.id, app.seed);
  const demo = app.scope === "demo";
  assert.equal(file.includes('<script id="demo"'), demo);
  const link = "https://tangyou.dongfengqi.top/" + app.scope + "/install.html";
  assert.ok(file.includes('href="' + link + '"'));
  // The export feature strips this block to produce a self-contained file.
  const head = '<!--WEB--><link rel="manifest" href="./manifest.webmanifest">'
    + '<link rel="apple-touch-icon" href="./icon-180.png"><meta name="mobile-web-app-capable" content="yes">'
    + '<meta name="apple-mobile-web-app-title" content="' + app.label + '"><!--/WEB-->\n';
  const page = file.replace("connect-src 'none';", "connect-src 'self'; manifest-src 'self'; worker-src 'self';")
    .replace("img-src data:", "img-src 'self' data:")
    .replace('<style id="install-styles">', head + '<style id="install-styles">');
  assert.ok(page.includes(head) && page.includes("worker-src 'self'"));
  if (!demo) return page;
  // Keep the live demo's existing store separate from the file and Lite.
  assert.equal(seed.mode, "demo");
  return page.replace("<title>糖友日历 · 手机版</title>", "<title>糖友日历演示</title>")
    .replace('"id":"starter"', '"id":"demo-pwa-v1"');
}

export function build(source = path.join(repo, "release")) {
  const output = new Map();
  const worker = readFileSync(path.join(import.meta.dirname, "worker.js"), "utf8").replaceAll("\r\n", "\n");
  for (const app of variants) {
    const { scope, label } = app;
    const contents = new Map();
    const site = "/" + scope + "/";
    const html = onlinePage(readFileSync(path.join(source, app.file), "utf8"), app);
    const icons = ["180", "192", "512", "512-maskable"].map(size => {
      const src = "icon-" + size + ".png";
      const n = size.split("-")[0];
      contents.set(src, readFileSync(path.join(repo, "src/public/icons/tangyou-" + size + ".png")));
      return { src, sizes: n + "x" + n, type: "image/png", purpose: size.includes("maskable") ? "maskable" : "any" };
    });
    const manifest = JSON.stringify({
      id: site, scope: site, start_url: site, display: "standalone",
      name: scope === "lite" ? "糖友日历 · 单机版" : label, short_name: label, lang: "zh-CN",
      background_color: "#f5f6f8", theme_color: "#f5f6f8", description: app.description, icons,
    }, null, 2);
    const digest = hash(html + manifest + worker + icons.map(i => hash(contents.get(i.src))).join("")).slice(0, 16);
    const prefix = "tangyou-" + scope + "-";
    const settings = "const prefix=" + JSON.stringify(prefix) + ",version=prefix+" + JSON.stringify(digest)
      + ",icons=" + JSON.stringify(icons.map(i => i.src)) + ";\n";
    contents.set("index.html", html);
    contents.set("manifest.webmanifest", manifest);
    contents.set("sw.js", settings + worker);
    contents.set("ios.mobileconfig", webClip(scope, label, contents.get("icon-180.png").toString("base64")));
    for (const [name, bytes] of contents) output.set(scope + "/" + name, Buffer.from(bytes));
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destination = path.join(repo, ".local", "mobile-site");
  for (const [name, bytes] of build()) {
    const file = path.join(destination, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  console.log("Generated Lite and Demo in", destination);
}
