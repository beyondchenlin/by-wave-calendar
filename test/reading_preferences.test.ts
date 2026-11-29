import { afterEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import ejs from "ejs";
import { resolve } from "node:path";

const source = readFileSync("src/public/reading-preferences.js", "utf8");
const template = readFileSync("src/views/partials/reading-preferences.ejs", "utf8");
const appSource = readFileSync("src/public/app.js", "utf8");
const paletteSource = readFileSync("src/public/palette.js", "utf8");
const pages: JSDOM[] = [];
const key = "bwc.readingScale";
afterEach(() => { for (const page of pages.splice(0)) page.window.close(); });

type ReadingAPI = {
  setScale(value: number | string): { scale: number; persisted: boolean };
  getScale(): number;
  isPanelOpen(): boolean;
  closePanel(): void;
};

function mount(options: { stored?: string; blocked?: boolean; controls?: boolean; twoPanels?: boolean; popover?: boolean; sharedDialogs?: boolean } = {}) {
  const render = (readingId: string) => ejs.render(template, { readingId, t: (value: string) => value });
  let markup = options.controls === false ? "" : render("reading") + (options.twoPanels ? render("reading-copy") : "");
  if (options.popover) {
    const filename = resolve("src/views/partials/tangyou-reading-popover.ejs");
    markup += ejs.render(readFileSync(filename, "utf8"), {
      readingPopoverId: "reading-popover",
      t: (value: string) => value === "reading.storageUnavailable" ? "Cannot save this preference." : value,
    }, { filename }) + '<button type="button" id="outside">Outside</button>';
  }
  if (options.sharedDialogs) markup += '<style>.hidden {display:none}</style><div id="bwc-palette" class="hidden"><input id="palette-input" aria-label="Search"><ul id="palette-results"></ul></div>';
  const page = new JSDOM("<!doctype html><html><body>" + markup + "</body></html>", {
    url: "https://calendar.test/app/profile", runScripts: "outside-only", pretendToBeVisual: true,
  });
  pages.push(page);
  if (options.stored !== undefined) page.window.localStorage.setItem(key, options.stored);
  if (options.blocked) Object.defineProperty(page.window, "localStorage", { get() { throw new Error("Storage unavailable"); } });
  page.window.eval(source);
  if (options.sharedDialogs) {
    Object.defineProperty(page.window.HTMLElement.prototype, "getClientRects", { configurable: true, value: () => [{ x: 0, y: 0, width: 100, height: 44 }] });
    page.window.eval(appSource);
    page.window.eval(paletteSource);
  }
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

describe("home reading popover", () => {
  it("calls the shared setter, persists presets, updates checks and returns focus", () => {
    const { page, document, click } = mount({ popover: true });
    const api = (page.window as unknown as { BwcReadingPreferences: ReadingAPI }).BwcReadingPreferences;
    const setScale = vi.spyOn(api, "setScale");
    const panel = document.querySelector<HTMLElement>("[data-reading-popover]")!;
    const toggle = document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    click("[data-reading-toggle]");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.documentElement.dataset.readingOpen).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(panel.querySelector('[data-reading-preset="100"]'));
    click('#reading-popover [data-reading-preset="130"]');
    expect(setScale).toHaveBeenCalledWith("130");
    expect(page.window.localStorage.getItem(key)).toBe("130");
    expect(api.getScale()).toBe(130);
    expect(api.isPanelOpen()).toBe(false);
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-reading-preset="130"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(panel.querySelector<HTMLElement>('[data-reading-preset="130"] [data-reading-check]')!.hidden).toBe(false);
    expect(panel.querySelector<HTMLElement>('[data-reading-preset="100"] [data-reading-check]')!.hidden).toBe(true);
  });

  it("closes on Escape or an outside click and restores the text button focus", () => {
    const { page, document, click } = mount({ popover: true });
    const panel = document.querySelector<HTMLElement>("[data-reading-popover]")!;
    const toggle = document.querySelector("[data-reading-toggle]")!;
    click("[data-reading-toggle]");
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
    click("[data-reading-toggle]");
    click("#outside");
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
    expect(document.documentElement.dataset.readingOpen).toBe("false");
  });

  it("does not close the popover for an input method Escape", () => {
    const { page, document, click } = mount({ popover: true });
    click("[data-reading-toggle]");
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
    expect(document.querySelector<HTMLElement>("[data-reading-popover]")!.hidden).toBe(false);
  });

  it("keeps a failed-save warning visible while applying the size for this page", () => {
    const { page, document, click } = mount({ popover: true });
    vi.spyOn(page.window.Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
    const api = (page.window as unknown as { BwcReadingPreferences: ReadingAPI }).BwcReadingPreferences;
    click("[data-reading-toggle]");
    click('#reading-popover [data-reading-preset="115"]');
    expect(document.documentElement.style.fontSize).toBe("115%");
    expect(page.window.localStorage.getItem(key)).toBe(null);
    expect(document.querySelector<HTMLElement>("[data-reading-popover]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("#reading-popover [data-reading-storage-warning]")!.hidden).toBe(false);
    expect(api.setScale(130)).toEqual({ scale: 130, persisted: false });
    expect(document.querySelector<HTMLElement>("#reading-popover [data-reading-storage-warning]")!.textContent).toContain("Cannot save");
  });

  it("synchronizes an open popover without choosing a preset for arbitrary sizes", () => {
    const { page, document, click } = mount({ popover: true, stored: "127" });
    const panel = document.querySelector<HTMLElement>("[data-reading-popover]")!;
    click("[data-reading-toggle]");
    expect(panel.querySelectorAll('[data-reading-preset][aria-pressed="true"]')).toHaveLength(0);
    expect(Array.from(panel.querySelectorAll<HTMLElement>("[data-reading-check]"), check => check.hidden)).toEqual([true, true, true]);
    page.window.dispatchEvent(new page.window.StorageEvent("storage", { key, newValue: "115", storageArea: page.window.localStorage }));
    expect(panel.querySelector('[data-reading-preset="115"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(panel.querySelector<HTMLElement>('[data-reading-preset="115"] [data-reading-check]')!.hidden).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(page.window.localStorage.getItem(key)).toBe("127");
  });
});

describe("reading popover with the real shared dialog stack", () => {
  it("lets Escape close only the palette above it, then restores each layer's own focus", async () => {
    const { page, document, click } = mount({ popover: true, sharedDialogs: true });
    const common = (page.window as unknown as { bwc: { dialogs: { top(): HTMLElement | null } } }).bwc;
    const toggle = document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    const panel = document.querySelector<HTMLElement>("[data-reading-popover]")!;
    const palette = document.getElementById("bwc-palette")!;
    click("[data-reading-toggle]");
    const selectedPreset = document.activeElement;
    selectedPreset!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(common.dialogs.top()).toBe(palette);
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(document.getElementById("palette-input"));
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(palette.classList.contains("hidden")).toBe(true));
    expect(common.dialogs.top()).toBeNull();
    expect(document.activeElement).toBe(selectedPreset);
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it("does not close or steal focus from beneath a shared dialog on outside clicks or API close", async () => {
    const { page, document, click } = mount({ popover: true, sharedDialogs: true });
    const api = (page.window as unknown as { BwcReadingPreferences: ReadingAPI }).BwcReadingPreferences;
    click("[data-reading-toggle]");
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    const paletteInput = document.getElementById("palette-input")!;
    expect(document.activeElement).toBe(paletteInput);
    paletteInput.click();
    api.closePanel();
    expect(document.querySelector<HTMLElement>("[data-reading-popover]")!.hidden).toBe(false);
    expect(document.activeElement).toBe(paletteInput);
    paletteInput.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.getElementById("bwc-palette")!.classList.contains("hidden")).toBe(true));
    api.closePanel();
    expect(document.querySelector<HTMLElement>("[data-reading-popover]")!.hidden).toBe(true);
    expect(document.activeElement).toBe(document.querySelector("[data-reading-toggle]"));
  });
});


describe("shared reading popover on every Tangyou page", () => {
  it.each(["home", "calendar", "notifications", "profile"])("uses the same persistence and focus path on %s", section => {
    const filename = resolve("src/views/partials/tangyou-header.ejs");
    const header = ejs.render(readFileSync(filename, "utf8"), {
      tySection: section, t: (value: string) => value,
    }, { filename });
    const settings = section === "profile" ? ejs.render(template, { readingId: "reading", t: (value: string) => value }) : "";
    const page = new JSDOM("<!doctype html><html><body>" + header + settings + "</body></html>", {
      url: "https://calendar.test/app/" + section, runScripts: "outside-only", pretendToBeVisual: true,
    });
    pages.push(page);
    page.window.eval(source);
    page.window.document.dispatchEvent(new page.window.Event("DOMContentLoaded"));
    const document = page.window.document;
    const api = (page.window as unknown as { BwcReadingPreferences: ReadingAPI }).BwcReadingPreferences;
    const setScale = vi.spyOn(api, "setScale");
    const toggle = document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    const ids = Array.from(document.querySelectorAll("[id]"), node => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    toggle.click();
    expect(panel.hidden).toBe(false);
    panel.querySelector<HTMLButtonElement>('[data-reading-preset="115"]')!.click();
    expect(setScale).toHaveBeenCalledWith("115");
    expect(page.window.localStorage.getItem(key)).toBe("115");
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
    expect(Array.from(document.querySelectorAll('[data-reading-preset="115"]'), button => button.getAttribute("aria-pressed"))).toEqual(section === "profile" ? ["true", "true"] : ["true"]);
    expect(Array.from(document.querySelectorAll('[data-reading-preset="115"]'), button => button.querySelector("span")?.textContent || button.textContent!.trim())).toEqual(section === "profile" ? ["ty.fontLarge", "ty.fontLarge"] : ["ty.fontLarge"]);
    toggle.click();
    document.activeElement!.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });
});
