import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repo = path.resolve(import.meta.dirname, "../..");
const variants = [
  { scope: "lite", file: "糖友日历v11-正式版.html", seed: { id: "share-v1", items: [], scale: 100 } },
  { scope: "demo", file: "糖友日历v11-演示版.html", seed: { id: "starter", items: [], mode: "demo", scale: 100 } },
];
const readText = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
// Match the published v11 package byte-for-byte regardless of Git's checkout settings.
const publish = text => Buffer.from(text.replaceAll("\n", "\r\n"));
const installer = readText(path.join(import.meta.dirname, "install.js")).trimEnd();
const script = /<script id="calendar-install-script"[^>]*>[\s\S]*?<\/script>/g;

function installBlock(scope) {
  return '<script id="calendar-install-script" data-scope="' + scope + '" data-release="v11">\n'
    + installer + '\n</script>';
}

function syncInstaller() {
  for (const { file, scope } of variants) {
    const target = path.join(repo, "release", file);
    const before = readText(target);
    assert.equal(before.match(script)?.length, 1);
    const output = before.replace(script, () => installBlock(scope));
    if (before !== output) writeFileSync(target, publish(output));
  }
}

function onlinePage(file, app) {
  const seed = JSON.parse(file.match(/<script id="seed" type="application\/json">([^<]+)<\/script>/)?.[1]);
  assert.deepEqual(seed, app.seed, "Refusing to publish a personal backup");
  const demo = app.scope === "demo";
  assert.equal(file.includes('<script id="demo"'), demo);
  assert.ok(file.includes("https://tangyou.dongfengqi.top/" + app.scope + "/"));
  assert.ok(file.match(script)?.length === 1 && file.includes(installBlock(app.scope)),
    "Run node scripts/tangyou-mobile/build.mjs --sync-installer");

  // The export feature strips this block to produce a self-contained file.
  const links = '<!--WEB-->\n<link rel="manifest" href="./manifest.webmanifest">\n'
    + '<link rel="apple-touch-icon" sizes="192x192" href="./icon-192.png">\n<!--/WEB-->';
  const policy = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    + "img-src 'self' data: blob:; manifest-src 'self'; worker-src 'self'; connect-src 'self'; "
    + "object-src 'none'; base-uri 'self'; form-action 'none'";
  let page = file.replace(/^<link rel="apple-touch-icon" sizes="192x192" href="data:image\/png;base64,[^"]+">$/m, links)
    .replace(/^<meta http-equiv="Content-Security-Policy" content="[^"]+">$/m,
      '<meta http-equiv="Content-Security-Policy" content="' + policy + '">');
  assert.ok(page.includes(links) && page.includes(policy));
  if (demo && !page.includes("#offlineState{color:#206e64}")) {
    page = page.replace("</style>", "#offlineState{color:#206e64}</style>");
  }
  return page;
}

export function build(source = path.join(repo, "release")) {
  const output = new Map();
  const worker = readText(path.join(import.meta.dirname, "worker.js"));
  for (const app of variants) {
    const prefix = app.scope + "/";
    const html = onlinePage(readText(path.join(source, app.file)), app);
    const icons = ["192", "512", "maskable-512"].map(icon => {
      const file = "icon-" + icon + ".png";
      const size = icon.split("-").at(-1);
      output.set(prefix + file, readFileSync(path.join(import.meta.dirname, "icons", file)));
      return { src: "./" + file, sizes: size + "x" + size, type: "image/png",
        purpose: icon.startsWith("maskable") ? "maskable" : "any" };
    });
    const manifest = {
      id: "./",
      name: html.match(/<title>([^<]+)<\/title>/)[1],
      short_name: html.match(/<meta name="apple-mobile-web-app-title" content="([^"]+)">/)[1],
      description: "面向老糖友的离线大字版日程日历与三份配套资料袋工具（仅存本机，不上传云端）。",
      start_url: "./", scope: "./", display: "standalone", orientation: "portrait",
      background_color: "#f5f6f8", theme_color: "#4772fa", lang: "zh-CN", icons,
    };
    output.set(prefix + "index.html", publish(html));
    output.set(prefix + "manifest.webmanifest", publish(JSON.stringify(manifest, null, 2)));
    output.set(prefix + "sw.js", publish(worker.replaceAll("__SCOPE__", app.scope)));
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--sync-installer")) {
    syncInstaller();
    build();
    process.exit(0);
  }
  const destination = path.join(repo, ".local", "mobile-site");
  for (const [name, bytes] of build()) {
    const file = path.join(destination, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  console.log("Generated Lite and Demo in", destination);
}
