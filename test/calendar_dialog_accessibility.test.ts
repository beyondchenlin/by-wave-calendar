import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const source = readFileSync(new URL("../src/public/calendar-app.js", import.meta.url), "utf8");
const appSource = readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
const paletteSource = readFileSync(new URL("../src/public/palette.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/styles/input.css", import.meta.url), "utf8");
function section(text: string, start: string, end: string) {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error("Production dialog section is missing");
  return text.slice(from, to);
}
const dialogs = section(source, "  const MODAL_LEAVE_MS =", "  // ---------- helpers used by event modal");
const keyboard = section(source, "  // ---------- Keyboard shortcuts ----------", "  // ---------- Mini calendar");
const recurring = section(source, "  function promptRecurringScope(action)", "  // The 入会密码");
const motionCss = section(css, '/* ---------- Modal + drawer + FAB motion ----------', "/* Sidebar (mobile drawer)");
const pages: JSDOM[] = [];
afterEach(() => { for (const page of pages.splice(0)) page.window.close(); });

type DialogHarness = {
  open(id: string | HTMLElement, options?: { onEscape(): void }): void;
  close(id: string | HTMLElement): void;
  scope(action: string): Promise<string | null>;
};
type CommonDialogs = {
  confirm(options: { message: string; title?: string; danger?: boolean }): Promise<boolean>;
  dialogs: { top(): HTMLElement | null };
};
function mount() {
  const page = new JSDOM(`<!doctype html><html><head><style>.hidden {display:none} .fixed {position:fixed} #modal-event {z-index:50} #modal-tz,#bwc-palette {z-index:60} .bwc-confirm-overlay {z-index:100} ${motionCss}</style></head><body>
    <button id="btn-new-event">New event</button><a id="outside" href="/app/home">Home</a>
    <div id="modal-event" class="fixed hidden"><div><h3 id="modal-event-title">Plan</h3>
      <button id="first">Edit</button><input id="title-input">
      <button id="disabled" disabled>Unavailable</button>
      <div class="hidden"><button id="invisible">Hidden</button></div>
      <button id="nested-trigger">Time zone</button><button id="last">Save</button>
    </div></div>
    <div id="modal-tz" class="fixed hidden"><div><h3>Time zone</h3><input id="tz-search"><button id="tz-last">Select</button></div></div>
    <div id="modal-empty" class="fixed hidden"><div><h3>Busy</h3><button disabled>Wait</button></div></div>
    <div id="bwc-palette" class="fixed hidden"><div><input id="palette-input" placeholder="Search"><ul id="palette-results"></ul></div></div>
  </body></html>`, { url: "https://calendar.test/app", runScripts: "outside-only", pretendToBeVisual: true });
  pages.push(page);
  // JSDOM has no layout engine. Supply only geometric visibility; all focus,
  // DOM events, disabled controls and the shipped dialog code remain real.
  page.window.HTMLElement.prototype.getClientRects = function () {
    return (this.closest(".hidden,[hidden]") ? [] : [{}]) as unknown as DOMRectList;
  };
  // Load the complete common production script before the calendar, just as
  // layout.ejs does. Confirmations and calendar dialogs must share one owner.
  page.window.eval(appSource);
  page.window.eval(`const $ = selector => document.querySelector(selector);
    const T = key => key;
    const shortcutsPanel = null;
    const cal = { today(){}, prev(){}, next(){} };
    function refresh(){} function saveViewState(){} function scrollGridToNow(){}
    ${dialogs}
    ${keyboard}
    ${recurring}
    window.dialogHarness = { open: openModal, close: closeModal, scope: promptRecurringScope };`);
  page.window.eval(paletteSource);
  const api = (page.window as unknown as { dialogHarness: DialogHarness }).dialogHarness;
  const get = (id: string) => page.window.document.getElementById(id)!;
  get("btn-new-event").addEventListener("click", () => api.open("#modal-event"));
  const key = (value: string, shiftKey = false, target: Element | null = page.window.document.activeElement) => {
    const event = new page.window.KeyboardEvent("keydown", { key: value, shiftKey, bubbles: true, cancelable: true });
    (target || page.window.document.body).dispatchEvent(event);
    return event;
  };
  const closed = (id: string) => vi.waitFor(() => expect(get(id).classList.contains("hidden")).toBe(true));
  const common = (page.window as unknown as { bwc: CommonDialogs }).bwc;
  const togglePalette = () => {
    const event = new page.window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
    (page.window.document.activeElement || page.window.document.body).dispatchEvent(event);
  };
  return { page, api, common, get, key, closed, togglePalette, document: page.window.document };
}

describe("calendar dialog keyboard access", () => {
  it("opens through the existing keyboard shortcut, labels the dialog, and focuses its container without opening a phone keyboard", () => {
    const app = mount();
    app.get("btn-new-event").focus();
    app.key("n");
    const dialog = app.get("modal-event");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe("modal-event-title");
    expect(app.document.activeElement).toBe(dialog);
    expect(app.document.activeElement).not.toBe(app.get("title-input"));
  });

  it("cycles Tab and Shift+Tab among visible enabled controls and keeps scripted focus inside", () => {
    const app = mount();
    app.api.open("#modal-event");
    expect(app.key("Tab").defaultPrevented).toBe(true);
    expect(app.document.activeElement).toBe(app.get("first"));
    app.key("Tab", true);
    expect(app.document.activeElement).toBe(app.get("last"));
    app.key("Tab");
    expect(app.document.activeElement).toBe(app.get("first"));
    app.get("outside").focus();
    expect(app.document.activeElement).toBe(app.get("modal-event"));
  });

  it("closes from a text field with Escape and returns to the initiating button", async () => {
    const app = mount();
    app.get("btn-new-event").focus();
    app.get("btn-new-event").click();
    app.get("title-input").focus();
    expect(app.key("Escape").defaultPrevented).toBe(true);
    await app.closed("modal-event");
    expect(app.document.activeElement).toBe(app.get("btn-new-event"));
    expect(app.get("modal-event").getAttribute("aria-hidden")).toBe("true");
  });

  it("closes only the top nested dialog and restores focus inside its parent", async () => {
    const app = mount();
    app.get("btn-new-event").focus();
    app.api.open("#modal-event");
    app.get("nested-trigger").focus();
    app.api.open("#modal-tz");
    expect(app.get("modal-event").getAttribute("aria-modal")).toBe("false");
    expect(app.get("modal-tz").getAttribute("aria-modal")).toBe("true");
    expect(app.get("modal-tz").getAttribute("aria-labelledby")).toBe("modal-tz-label");
    app.get("tz-search").focus();
    app.key("Escape");
    await app.closed("modal-tz");
    expect(app.get("modal-event").classList.contains("hidden")).toBe(false);
    expect(app.get("modal-event").getAttribute("aria-modal")).toBe("true");
    expect(app.document.activeElement).toBe(app.get("nested-trigger"));
  });

  it("keeps keyboard focus on a dialog that has no enabled controls", () => {
    const app = mount();
    app.api.open("#modal-empty");
    expect(app.key("Tab").defaultPrevented).toBe(true);
    expect(app.document.activeElement).toBe(app.get("modal-empty"));
  });

  it("cancels a close animation when reopened and still restores the original trigger later", async () => {
    const app = mount();
    app.get("btn-new-event").focus();
    app.api.open("#modal-event");
    app.api.close("#modal-event");
    app.api.open("#modal-event");
    await new Promise(resolve => setTimeout(resolve, 380));
    expect(app.get("modal-event").classList.contains("hidden")).toBe(false);
    expect(app.document.activeElement).toBe(app.get("modal-event"));
    app.api.close("#modal-event");
    await app.closed("modal-event");
    expect(app.document.activeElement).toBe(app.get("btn-new-event"));
  });

  it("keeps a dropdown's already-handled Escape from closing its surrounding dialog", () => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("title-input").addEventListener("keydown", event => event.preventDefault());
    app.get("title-input").focus();
    app.key("Escape");
    expect(app.get("modal-event").classList.contains("is-open")).toBe(true);
  });

  it("does not apply backdrop opacity to the event heading or generated nested-dialog heading", () => {
    const app = mount();
    app.api.open("#modal-event");
    expect(app.page.window.getComputedStyle(app.get("modal-event")).opacity).toBe("1");
    expect(app.page.window.getComputedStyle(app.get("modal-event-title")).opacity).not.toBe("0");
    app.api.open("#modal-tz");
    expect(app.page.window.getComputedStyle(app.get("modal-tz-label")).opacity).not.toBe("0");
  });
});

describe("shared dialog ownership with real common confirmations", () => {
  it("lets a conflict confirmation own focus, semantics and both tab boundaries above the event form", async () => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("last").focus();
    const result = app.common.confirm({ title: "Time conflict", message: "Save anyway?" });
    const card = app.common.dialogs.top()!;
    const cancel = card.querySelector<HTMLElement>("[data-bwc-cancel]")!;
    const ok = card.querySelector<HTMLElement>("[data-bwc-ok]")!;
    expect(card.classList.contains("bwc-confirm-card")).toBe(true);
    expect(card.getAttribute("role")).toBe("dialog");
    expect(card.getAttribute("aria-modal")).toBe("true");
    expect(app.document.getElementById(card.getAttribute("aria-labelledby")!)?.textContent).toBe("Time conflict");
    expect(app.document.getElementById(card.getAttribute("aria-describedby")!)?.textContent).toBe("Save anyway?");
    expect(app.get("modal-event").getAttribute("aria-modal")).toBe("false");
    expect(app.document.activeElement).toBe(ok);
    expect(app.key("Tab").defaultPrevented).toBe(true);
    expect(app.document.activeElement).toBe(cancel);
    app.key("Tab", true);
    expect(app.document.activeElement).toBe(ok);
    app.get("title-input").focus();
    expect(app.document.activeElement).toBe(card);
    app.key("Tab");
    expect(app.document.activeElement).toBe(cancel);
    app.key("Enter");
    expect(await result).toBe(false);
    expect(app.document.activeElement).toBe(app.get("last"));
  });

  it.each([
    ["confirm", true],
    ["cancel", false],
    ["escape", false],
    ["backdrop", false],
  ] as const)("handles %s on the top confirmation and returns to the form without closing it", async (action, expected) => {
    const app = mount();
    app.get("btn-new-event").focus();
    app.api.open("#modal-event");
    app.get("last").focus();
    const result = app.common.confirm({ message: "Conflict" });
    const card = app.common.dialogs.top()!;
    const overlay = card.parentElement!;
    if (action === "cancel") card.querySelector<HTMLElement>("[data-bwc-cancel]")!.focus();
    if (action === "backdrop") overlay.click();
    else app.key(action === "escape" ? "Escape" : "Enter");
    expect(await result).toBe(expected);
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
    expect(app.get("modal-event").classList.contains("is-open")).toBe(true);
    expect(app.get("modal-event").getAttribute("aria-modal")).toBe("true");
    expect(app.document.activeElement).toBe(app.get("last"));
    expect(overlay.getAttribute("aria-hidden")).toBe("true");
    expect(overlay.hasAttribute("inert")).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(app.document.activeElement).toBe(app.get("last"));
  });

  it("uses the same confirmation owner outside the calendar and restores its caller", async () => {
    const app = mount();
    app.get("outside").focus();
    const result = app.common.confirm({ message: "Delete?", danger: true });
    expect(app.common.dialogs.top()?.getAttribute("role")).toBe("dialog");
    app.key("Escape");
    expect(await result).toBe(false);
    expect(app.common.dialogs.top()).toBeNull();
    expect(app.document.activeElement).toBe(app.get("outside"));
  });

  it.each(["instance", "future", "series", null] as const)("keeps recurring choice %s above the event form with correct return focus", async (scope) => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("nested-trigger").focus();
    const result = app.api.scope("delete");
    const chooser = app.common.dialogs.top()!;
    expect(chooser.getAttribute("role")).toBe("dialog");
    expect(app.document.activeElement).toBe(chooser);
    expect(app.key("Tab").defaultPrevented).toBe(true);
    expect((app.document.activeElement as HTMLElement).dataset.scope).toBe("instance");
    app.key("Tab", true);
    expect((app.document.activeElement as HTMLElement).dataset.scope).toBe("");
    if (scope) chooser.querySelector<HTMLElement>('[data-scope="' + scope + '"]')!.click();
    else app.key("Escape");
    expect(await result).toBe(scope);
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
    expect(app.get("modal-event").classList.contains("is-open")).toBe(true);
    expect(app.document.activeElement).toBe(app.get("nested-trigger"));
  });

  it("unwinds a confirmation above a recurring chooser one layer at a time", async () => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("last").focus();
    const scope = app.api.scope("edit");
    const chooser = app.common.dialogs.top()!;
    const scopeButton = chooser.querySelector<HTMLElement>('[data-scope="series"]')!;
    scopeButton.focus();
    const result = app.common.confirm({ message: "Continue?" });
    app.key("Escape");
    expect(await result).toBe(false);
    expect(app.common.dialogs.top()).toBe(chooser);
    expect(app.document.activeElement).toBe(scopeButton);
    app.key("Escape");
    expect(await scope).toBeNull();
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
    expect(app.document.activeElement).toBe(app.get("last"));
  });

  it("runs the nested dialog's own dismissal cleanup without closing its parent", async () => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("nested-trigger").focus();
    const dismiss = vi.fn(() => app.api.close("#modal-tz"));
    app.api.open("#modal-tz", { onEscape: dismiss });
    app.key("Escape");
    expect(dismiss).toHaveBeenCalledOnce();
    await app.closed("modal-tz");
    expect(app.get("modal-event").classList.contains("is-open")).toBe(true);
    expect(app.document.activeElement).toBe(app.get("nested-trigger"));
  });
});

describe("existing command palette in the shared dialog stack", () => {
  it("keeps Ctrl+K, input focus and Escape working above an event dialog", async () => {
    const app = mount();
    app.api.open("#modal-event");
    app.get("last").focus();
    app.togglePalette();
    expect(app.common.dialogs.top()).toBe(app.get("bwc-palette"));
    expect(app.get("bwc-palette").getAttribute("aria-label")).toBe("Search");
    expect(app.document.activeElement).toBe(app.get("palette-input"));
    app.key("Tab");
    expect(app.document.activeElement).toBe(app.get("palette-input"));
    app.get("last").focus();
    expect(app.document.activeElement).toBe(app.get("bwc-palette"));
    app.key("Escape");
    await app.closed("bwc-palette");
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
    expect(app.get("modal-event").classList.contains("is-open")).toBe(true);
    expect(app.document.activeElement).toBe(app.get("last"));
  });

  it("does not let the palette's capture listener consume a nested confirmation choice", async () => {
    const app = mount();
    app.api.open("#modal-event");
    app.togglePalette();
    const result = app.common.confirm({ message: "Proceed?" });
    const card = app.common.dialogs.top()!;
    expect(Number(card.parentElement!.style.zIndex)).toBeGreaterThan(Number(app.get("bwc-palette").style.zIndex));
    card.querySelector<HTMLElement>("[data-bwc-cancel]")!.focus();
    app.key("Enter");
    expect(await result).toBe(false);
    expect(app.common.dialogs.top()).toBe(app.get("bwc-palette"));
    expect(app.get("bwc-palette").classList.contains("is-open")).toBe(true);
    expect(app.document.activeElement).toBe(app.get("palette-input"));
    app.key("Escape");
    await app.closed("bwc-palette");
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
  });

  it("keeps visual order and focus order equal when a lower default layer opens later", async () => {
    const app = mount();
    app.api.open("#modal-event");
    const result = app.common.confirm({ message: "Proceed?" });
    const card = app.common.dialogs.top()!;
    const confirmLayer = Number(card.parentElement!.style.zIndex);
    app.togglePalette();
    expect(app.common.dialogs.top()).toBe(app.get("bwc-palette"));
    expect(Number(app.get("bwc-palette").style.zIndex)).toBeGreaterThan(confirmLayer);
    app.key("Escape");
    await app.closed("bwc-palette");
    expect(app.get("bwc-palette").style.zIndex).toBe("");
    expect(app.common.dialogs.top()).toBe(card);
    expect(app.document.activeElement).toBe(card.querySelector("[data-bwc-ok]"));
    app.key("Escape");
    expect(await result).toBe(false);
    expect(app.common.dialogs.top()).toBe(app.get("modal-event"));
  });
});
