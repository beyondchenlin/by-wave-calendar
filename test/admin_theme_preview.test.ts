import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const script = readFileSync("src/public/admin-theme-preview.js", "utf8");
const templatePath = resolve("src/views/partials/tangyou-header.ejs");
const pages: JSDOM[] = [];
afterEach(() => { for (const page of pages.splice(0)) page.window.close(); });

function mount() {
  const page = new JSDOM(`<!doctype html><html data-theme="rose" data-density="compact"><body>
    <form action="/admin/theme">
      <label class="palette-card border-slate-200 bg-white"><input type="radio" name="palette" value="indigo"></label>
      <label class="palette-card border-brand-600 bg-brand-50"><input type="radio" name="palette" value="emerald" checked></label>
      <label data-theme-density-card><input type="radio" name="density" value="comfortable"></label>
      <label data-theme-density-card><input type="radio" name="density" value="compact" checked></label>
      <button type="reset">Cancel</button><button type="submit">Save</button>
    </form>
  </body></html>`, { url: "https://calendar.test/admin/theme", runScripts: "outside-only", pretendToBeVisual: true });
  pages.push(page);
  page.window.eval(script);
  return page;
}

describe("admin theme live preview", () => {
  it("applies the selected palette to the whole document before saving", () => {
    const page = mount();
    const form = page.window.document.querySelector("form")!;
    const palette = form.querySelector<HTMLInputElement>('input[name="palette"][value="indigo"]')!;
    const submit = vi.fn();
    form.addEventListener("submit", event => { event.preventDefault(); submit(); });
    palette.checked = true;
    palette.dispatchEvent(new page.window.Event("change", { bubbles: true }));
    expect(page.window.document.documentElement.dataset.theme).toBe("indigo");
    expect(submit).not.toHaveBeenCalled();
    expect(form.querySelector('.palette-card[aria-checked="true"] input')?.getAttribute("value")).toBe("indigo");
  });

  it("previews density and restores the prior user appearance on cancel", async () => {
    const page = mount();
    const form = page.window.document.querySelector("form")!;
    const density = form.querySelector<HTMLInputElement>('input[name="density"][value="comfortable"]')!;
    density.checked = true;
    density.dispatchEvent(new page.window.Event("change", { bubbles: true }));
    expect(page.window.document.documentElement.dataset.density).toBe("comfortable");
    form.reset();
    await new Promise(resolve => page.window.setTimeout(resolve, 0));
    expect(page.window.document.documentElement.dataset.theme).toBe("rose");
    expect(page.window.document.documentElement.dataset.density).toBe("compact");
  });

  it("uses one shared primary navigation partial on every TangYou route", () => {
    const source = readFileSync(templatePath, "utf8");
    expect(source).toContain("ty-home-header");
    expect(source).toContain("ty-desktop-nav");
    expect(readFileSync("src/views/partials/tangyou-bottom-nav.ejs", "utf8")).toContain("ty-bottom-nav");
    expect(source).toContain("tySection === item.id");
    for (const destination of ["/app/home", "/app", "/app/notifications", "/app/profile"]) {
      expect(source).toContain("href:'" + destination + "'");
    }
    expect(source.indexOf("ty-desktop-nav")).toBeLessThan(source.indexOf("if (tySection === 'home')"));
  });
});
