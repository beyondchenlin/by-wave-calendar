import { afterEach, describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import ejs from "ejs";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const views = resolve(root, "src/views");
const pages: JSDOM[] = [];
const sections = [
  ["home", "/app/home"],
  ["calendar", "/app"],
  ["notifications", "/app/notifications"],
  ["profile", "/app/profile"],
] as const;

const defaultLocals = {
  t: (key: string) => key,
  tySection: "home",
  user: { displayName: "测试用户", email: "demo@example.test", isAdmin: false },
  csrfToken: "test-csrf-token",
  currentPath: "/app/profile",
  currentLocale: "zh-CN",
  locales: [
    { code: "zh-CN", label: "简体中文" },
    { code: "en", label: "English" },
  ],
  localeLabel: (locale: { label: string }) => locale.label,
};

afterEach(() => {
  for (const page of pages.splice(0)) page.window.close();
});

function render(relativePath: string, locals: Record<string, unknown> = {}) {
  const filename = resolve(views, relativePath);
  return ejs.render(readFileSync(filename, "utf8"), { ...defaultLocals, ...locals }, {
    filename,
    views: [views],
  });
}

function mount(markup: string) {
  const page = new JSDOM("<!doctype html><html><body>" + markup + "</body></html>", {
    url: "https://calendar.test/app/profile",
  });
  pages.push(page);
  return page.window.document;
}

function inlineHandlers(document: Document) {
  return Array.from(document.querySelectorAll("*"))
    .flatMap(element => Array.from(element.attributes)
      .filter(attribute => /^on/i.test(attribute.name))
      .map(attribute => element.tagName + ":" + attribute.name));
}

describe.each([
  ["桌面主导航", "partials/tangyou-header.ejs"],
  ["手机底部导航", "partials/tangyou-bottom-nav.ejs"],
] as const)("%s", (_name, template) => {
  it.each(sections)("在 %s 页面只标记当前入口", (section, expectedHref) => {
    const document = mount(render(template, { tySection: section }));
    const navigation = document.querySelector("nav")!;
    const links = Array.from(navigation.querySelectorAll("a"));
    const active = navigation.querySelectorAll('[aria-current="page"]');

    expect(navigation.getAttribute("aria-label")).toBe("ty.mainNav");
    expect(links.map(link => link.getAttribute("href"))).toEqual(sections.map(([, href]) => href));
    expect(active).toHaveLength(1);
    expect(active[0]!.getAttribute("href")).toBe(expectedHref);
    for (const link of links) expect(link.textContent?.trim()).toBeTruthy();
    expect(inlineHandlers(document)).toEqual([]);
  });
});

describe("糖友应用壳层与账户入口", () => {
  it("保留搜索、通知徽标和字号快捷入口，装饰图标不抢读屏焦点", () => {
    const document = mount(render("partials/tangyou-header.ejs") + render("partials/tangyou-bottom-nav.ejs"));

    const search = document.querySelector('a[href="/app/search"]')!;
    expect(search.getAttribute("aria-label")).toBe("nav.search");
    expect(search.textContent?.trim()).toBe("nav.search");
    expect(search.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(search.hasAttribute("data-bwc-search")).toBe(false);
    expect(document.querySelector("#bwc-notif-badge")?.closest("a")?.getAttribute("href")).toBe("/app/notifications");
    const fontButton = document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    expect(fontButton.tagName).toBe("BUTTON");
    expect(fontButton.textContent?.trim()).toBe("ty.fontShort");
    expect(fontButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(fontButton.getAttribute("aria-expanded")).toBe("false");
    const popover = document.getElementById(fontButton.getAttribute("aria-controls")!)!;
    expect(popover.hidden).toBe(true);
    expect(popover.getAttribute("role")).toBe("dialog");
    expect(Array.from(popover.querySelectorAll("[data-reading-preset]"), button => button.getAttribute("data-reading-preset"))).toEqual(["100", "115", "130"]);
    expect(popover.querySelector('a[href="/app/profile#reading"]')?.textContent?.trim()).toBe("ty.moreReadingSettings");
    for (const icon of document.querySelectorAll("svg")) expect(icon.getAttribute("aria-hidden")).toBe("true");
    const ids = Array.from(document.querySelectorAll("[id]"), element => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(["calendar", "notifications", "profile"])("首页以外的 %s 保留原搜索和阅读设置入口", section => {
    const document = mount(render("partials/tangyou-header.ejs", { tySection: section }));
    expect(document.querySelector('a[href="/app/search"][data-bwc-search]')?.getAttribute("aria-label")).toBe("nav.search");
    const fontToggle = document.querySelector<HTMLButtonElement>("[data-reading-toggle]")!;
    expect(fontToggle.textContent?.trim()).toBe("ty.fontShort");
    expect(document.querySelector('a[href="/app/search"][data-bwc-search]')?.textContent?.trim()).toBe("nav.search");
    expect(fontToggle.getAttribute("aria-controls")).toBe("ty-reading-popover");
    const popover = document.getElementById("ty-reading-popover")!;
    expect(popover.hidden).toBe(true);
    expect(popover.querySelector('a[href="/app/profile#reading"]')?.textContent?.trim()).toBe("ty.moreReadingSettings");
    expect(popover.querySelectorAll("[data-reading-preset]")).toHaveLength(3);
  });

  it("导航翻译作为文本及属性值转义，不生成可执行节点或行内事件", () => {
    const text = '<img src="x" onerror="alert(1)"> & "label"';
    const locals = { t: () => text };
    const document = mount(render("partials/tangyou-header.ejs", locals) + render("partials/tangyou-bottom-nav.ejs", locals));

    expect(document.querySelector("img, script")).toBeNull();
    expect(document.querySelector("nav")?.getAttribute("aria-label")).toBe(text);
    expect(document.querySelector(".ty-brand strong")?.textContent).toBe(text);
    expect(inlineHandlers(document)).toEqual([]);
  });

  it("账户显示名、邮箱及防伪令牌只作为数据渲染", () => {
    const displayName = '<img src="x" onerror="alert(1)"> & 显示名';
    const email = 'person@example.test"><svg onload="alert(1)">';
    const csrfToken = 'token" onmouseover="alert(1)';
    const document = mount(render("app/tangyou-profile.ejs", {
      user: { displayName, email, isAdmin: false }, csrfToken,
    }));

    expect(document.querySelector("#ty-account-name")?.textContent).toBe(displayName);
    expect(document.querySelector("#ty-account-name")?.children).toHaveLength(0);
    expect(document.querySelector(".ty-account-email")?.textContent).toBe(email);
    expect(document.querySelector(".ty-account-email")?.children).toHaveLength(0);
    expect(document.querySelector("img, script, svg[onload]")).toBeNull();
    expect(inlineHandlers(document)).toEqual([]);
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="_csrf"]')) {
      expect(input.value).toBe(csrfToken);
    }
  });

  it.each([false, true])("保留管理入口与原有账户操作，管理员状态为 %s", isAdmin => {
    const document = mount(render("app/tangyou-profile.ejs", {
      user: { ...defaultLocals.user, isAdmin },
    }));
    const destinations = new Set(Array.from(document.querySelectorAll("a"), link => link.getAttribute("href")));

    for (const path of [
      "/app/settings",
      "/app/calendars",
      "/app/settings/notifications",
      "/app/settings/calendar-sync",
      "/app/settings/appearance",
      "/app/settings/security",
      "/app/shopping-lists",
      "/app/booking-links",
    ]) expect(destinations.has(path)).toBe(true);
    expect(destinations.has("/admin")).toBe(isAdmin);

    const signOut = document.querySelector<HTMLFormElement>('form[action="/sign-out"]')!;
    expect(signOut.method).toBe("post");
    expect(signOut.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value).toBe(defaultLocals.csrfToken);
    expect(signOut.querySelector<HTMLButtonElement>('button[type="submit"]')?.textContent).toBe("nav.signOut");

    const language = document.querySelector<HTMLFormElement>('form[action="/locale"]')!;
    expect(language.method).toBe("post");
    expect(language.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value).toBe(defaultLocals.csrfToken);
    expect(language.querySelector<HTMLInputElement>('input[name="return_to"]')?.value).toBe("/app/profile");
    expect(language.querySelector<HTMLSelectElement>('select[name="locale"]')?.value).toBe("zh-CN");
    expect(document.querySelector("#reading [data-reading-controls]")).not.toBeNull();
    expect(inlineHandlers(document)).toEqual([]);
  });
});


describe("糖友完整日历的共用快速输入", () => {
  const calendarLocals = {
    calendars: [],
    timezones: [],
    appShell: true,
    tySection: undefined,
    publicBaseUrl: "https://calendar.test",
    jsStrings: {},
    jsonForScript: (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c"),
  };

  it.each([
    { name: "实际日历路由", currentPath: "/app", currentUser: defaultLocals.user, bareLayout: false, tangyou: true },
    { name: "带日期查询的日历", currentPath: "/app?date=2026-11-28", currentUser: defaultLocals.user, bareLayout: false, tangyou: true },
    { name: "裸布局", currentPath: "/app", currentUser: defaultLocals.user, bareLayout: true, tangyou: false },
    { name: "无登录壳层", currentPath: "/app", currentUser: null, bareLayout: false, tangyou: false },
    { name: "非应用路径", currentPath: "/legacy-calendar", currentUser: defaultLocals.user, bareLayout: false, tangyou: false },
  ])("在 $name 使用真实页面上下文选择提示并保留原事件控制入口", ({ name: _name, tangyou, ...shell }) => {
    const document = mount(render("app/calendar-app.ejs", { ...calendarLocals, ...shell }));
    const expected = tangyou ? "ty.quickAddPlaceholder" : "app.event.nlPlaceholder";
    for (const id of ["quick-add-input", "nl-input"]) {
      const input = document.getElementById(id)!;
      expect(input.getAttribute("placeholder")).toBe(expected);
      expect(input.getAttribute("aria-label")).toBe(expected);
      expect(input.closest("div")?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
    for (const id of ["btn-toggle-sidebar", "btn-today", "btn-prev", "btn-next", "period-label", "btn-new-event"]) {
      expect(document.querySelector(".ty-calendar-toolbar")?.contains(document.getElementById(id))).toBe(true);
    }
    expect(document.querySelectorAll(".ty-calendar-views [data-view]")).toHaveLength(3);
    expect(document.querySelector(".ty-calendar-quickfill")?.className).not.toContain("violet");
    expect(document.getElementById("calendar")).not.toBeNull();
    expect(inlineHandlers(document)).toEqual([]);
  });

  it("快速输入提示作为属性文本转义", () => {
    const hostile = '提示"><img src=x onerror="alert(1)">';
    const document = mount(render("app/calendar-app.ejs", {
      ...calendarLocals,
      currentPath: "/app",
      currentUser: defaultLocals.user,
      t: (key: string) => key === "ty.quickAddPlaceholder" ? hostile : key,
    }));
    expect(document.querySelector("img")).toBeNull();
    for (const id of ["quick-add-input", "nl-input"]) {
      expect(document.getElementById(id)!.getAttribute("placeholder")).toBe(hostile);
      expect(document.getElementById(id)!.getAttribute("aria-label")).toBe(hostile);
    }
    expect(inlineHandlers(document)).toEqual([]);
  });
});
