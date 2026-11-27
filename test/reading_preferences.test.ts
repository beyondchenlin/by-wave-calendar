import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import ejs from "ejs";

const source = readFileSync("src/public/reading-preferences.js", "utf8");
const template = readFileSync("src/views/partials/reading-preferences.ejs", "utf8");
const pages: JSDOM[] = [];
const key = "bwc.readingScale";
afterEach(() => { for (const page of pages.splice(0)) page.window.close(); });

function mount(options: { stored?: string; blocked?: boolean; controls?: boolean; twoPanels?: boolean } = {}) {
  const render = (readingId: string) => ejs.render(template, { readingId, t: (value: string) => value });
  const markup = options.controls === false ? "" : render("reading") + (options.twoPanels ? render("reading-copy") : "");
  const page = new JSDOM("<!doctype html><html><body>" + markup + "</body></html>", {
    url: "https://calendar.test/app/profile", runScripts: "outside-only", pretendToBeVisual: true,
  });
  pages.push(page);
  if (options.stored !== undefined) page.window.localStorage.setItem(key, options.stored);
  if (options.blocked) Object.defineProperty(page.window, "localStorage", { get() { throw new Error("Storage unavailable"); } });
  page.window.eval(source);
  page.window.document.dispatchEvent(new page.window.Event("DOMContentLoaded"));
  const document = page.window.document;
  const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
  const range = document.querySelector<HTMLInputElement>("[data-reading-range]");
  const setRange = (value: string) => {
    range!.value = value;
    range!.dispatchEvent(new page.window.Event("input", { bubbles: true }));
  };
  return { page, document, click, range, setRange };
}

describe("device-local reading size controls", () => {
  it("restores a saved arbitrary percentage and applies it only once to the root", () => {
    const { document, range } = mount({ stored: "127" });
    expect(document.documentElement.style.fontSize).toBe("127%");
    expect(document.documentElement.dataset.readingScale).toBe("127");
    expect(document.documentElement.dataset.readingLarge).toBe("true");
    expect(range!.value).toBe("127");
    expect(document.querySelector("[data-reading-value]")!.textContent).toBe("127%");
    expect(document.querySelector<HTMLElement>(".ty-reading-preview")!.style.fontSize).toBe("");
    expect(document.querySelectorAll('[data-reading-preset][aria-pressed="true"]')).toHaveLength(0);
  });

  it("uses presets, one-percent steps, free adjustment and reset without submitting the page", () => {
    const { page, document, click, setRange } = mount();
    click('[data-reading-preset="115"]');
    expect(page.window.localStorage.getItem(key)).toBe("115");
    expect(document.querySelector('[data-reading-preset="115"]')!.getAttribute("aria-pressed")).toBe("true");
    click('[data-reading-step="1"]');
    expect(document.documentElement.style.fontSize).toBe("116%");
    click('[data-reading-step="-1"]');
    expect(document.documentElement.style.fontSize).toBe("115%");
    setRange("123");
    expect(document.documentElement.style.fontSize).toBe("123%");
    expect(page.window.localStorage.getItem(key)).toBe("123");
    expect(document.querySelectorAll('[data-reading-preset][aria-pressed="true"]')).toHaveLength(0);
    click("[data-reading-reset]");
    expect(document.documentElement.style.fontSize).toBe("100%");
    expect(page.window.localStorage.getItem(key)).toBe("100");
    expect(document.querySelector<HTMLButtonElement>('[data-reading-step="-1"]')!.disabled).toBe(true);
    for (const button of document.querySelectorAll("button")) expect(button.type).toBe("button");
  });

  it("enforces both limits and updates all controls when the same partial appears twice", () => {
    const { document, setRange, click } = mount({ twoPanels: true });
    setRange("140");
    expect(document.querySelector<HTMLButtonElement>('[data-reading-step="1"]')!.disabled).toBe(true);
    click('[data-reading-step="1"]');
    expect(document.documentElement.style.fontSize).toBe("140%");
    expect(Array.from(document.querySelectorAll<HTMLInputElement>("[data-reading-range]"), input => input.value)).toEqual(["140", "140"]);
    expect(new Set(Array.from(document.querySelectorAll("[id]"), element => element.id)).size).toBe(document.querySelectorAll("[id]").length);
    click("[data-reading-reset]");
    expect(document.querySelector<HTMLButtonElement>('[data-reading-step="-1"]')!.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-reading-step="1"]')!.disabled).toBe(false);
  });

  it.each([["NaN", "100"], ["Infinity", "100"], ["wrong", "100"], ["95", "100"], ["170", "140"], ["126.6", "127"]])("normalizes invalid or out-of-range stored value %s", (stored, expected) => {
    const { document } = mount({ stored });
    expect(document.documentElement.style.fontSize).toBe(expected + "%");
  });

  it("works when storage is blocked and explains that the preference cannot persist", () => {
    const { document, click, setRange } = mount({ blocked: true });
    expect(document.querySelector<HTMLElement>("[data-reading-storage-warning]")!.hidden).toBe(false);
    click('[data-reading-preset="130"]');
    expect(document.documentElement.style.fontSize).toBe("130%");
    setRange("121");
    expect(document.documentElement.style.fontSize).toBe("121%");
  });

  it("persists changes for the next page load", () => {
    const first = mount();
    first.setRange("119");
    const next = mount({ stored: first.page.window.localStorage.getItem(key)! });
    expect(next.document.documentElement.style.fontSize).toBe("119%");
    expect(next.range!.value).toBe("119");
  });

  it("syncs a storage change to another tab and triggers calendar layout without writing it back", async () => {
    const { page, document, range } = mount();
    const onResize = vi.fn();
    page.window.addEventListener("resize", onResize);
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key, newValue: "131", storageArea: page.window.localStorage }));
    expect(document.documentElement.style.fontSize).toBe("131%");
    expect(range!.value).toBe("131");
    expect(page.window.localStorage.getItem(key)).toBe(null);
    await vi.waitFor(() => expect(onResize).toHaveBeenCalled());
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key: "unrelated", newValue: "102" }));
    expect(range!.value).toBe("131");
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key, newValue: "110", storageArea: page.window.sessionStorage }));
    expect(range!.value).toBe("131");
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key: null, storageArea: page.window.localStorage }));
    expect(range!.value).toBe("100");
  });

  it("applies and synchronizes the preference on calendar pages without a settings panel", () => {
    const { page, document } = mount({ stored: "115", controls: false });
    expect(document.documentElement.style.fontSize).toBe("115%");
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key, newValue: "130" }));
    expect(document.documentElement.style.fontSize).toBe("130%");
  });
});
