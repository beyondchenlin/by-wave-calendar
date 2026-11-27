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

    expect(document.querySelector('a[href="/app/search"][data-bwc-search]')?.getAttribute("aria-label")).toBe("nav.search");
    expect(document.querySelector("#bwc-notif-badge")?.closest("a")?.getAttribute("href")).toBe("/app/notifications");
    expect(document.querySelector('a[href="/app/profile#reading"]')?.textContent).toBe("ty.fontShort");
    for (const icon of document.querySelectorAll("svg")) expect(icon.getAttribute("aria-hidden")).toBe("true");
    const ids = Array.from(document.querySelectorAll("[id]"), element => element.id);
    expect(new Set(ids).size).toBe(ids.length);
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
