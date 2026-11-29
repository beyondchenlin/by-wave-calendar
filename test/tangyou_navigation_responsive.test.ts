import { describe, expect, it } from "vitest";
import postcss, { type AtRule, type Rule } from "postcss";
import { readFileSync } from "node:fs";

const css = postcss.parse(readFileSync("src/public/tangyou.css", "utf8"));

function declaration(selector: string, property: string, scope: string[] = []) {
  let result = "";
  css.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return;
    const ancestry: string[] = [];
    let parent = rule.parent;
    while (parent && parent.type !== "root") {
      if (parent.type === "atrule") ancestry.unshift((parent as AtRule).name + ":" + (parent as AtRule).params);
      parent = parent.parent;
    }
    if (JSON.stringify(ancestry) !== JSON.stringify(scope)) return;
    rule.walkDecls(property, item => { result = item.value; });
  });
  return result;
}

describe("Tangyou shared navigation and fluid content", () => {
  it("keeps the tablet top navigation visible from 700px to 895px", () => {
    const tablet = ["media:(min-width:43.75em) and (max-width:55.999em)"];
    expect(declaration(".ty-home-header .ty-desktop-nav", "display", tablet)).toBe("flex");
    expect(declaration(".ty-home-header .ty-nav-label", "display", tablet)).toBe("inline");
  });

  it("uses the same left sidebar on every desktop Tangyou route", () => {
    const desktop = ["media:(min-width:56em)"];
    expect(declaration("body:has(.ty-home-header) > header.ty-header", "position", desktop)).toBe("fixed");
    expect(declaration("body:has(.ty-home-header) > header.ty-header", "width", desktop)).toBe("4.75em");
    expect(declaration("body:has(.ty-home-header) > main", "margin-left", desktop)).toBe("4.75em");
    const wide = ["media:(min-width:90em)"];
    expect(declaration("body:has(.ty-home-header) > header.ty-header", "width", wide)).toBe("14em");
    expect(declaration("body:has(.ty-home-header) > main", "margin-left", wide)).toBe("14em");
  });

  it("lets the remaining desktop viewport grow while keeping inner pages bounded", () => {
    const desktop = ["media:(min-width:56em)"];
    const ultraWide = ["media:(min-width:120em)"];
    expect(declaration("body:has(.ty-home-header) > main", "max-width", desktop)).toBe("none");
    expect(declaration("body:has(.ty-home-header) > main > .ty-page", "width", desktop)).toBe("100%");
    expect(declaration("body:has(.ty-home-header) > main > .ty-page", "width", ultraWide)).toBe("100%");
    expect(declaration(".ty-home-layout", "grid-template-columns", ["media:(min-width:56em)", "container:ty-shell (min-width:80em)"])).toContain("30cqw");
  });

  it("centers the date number in empty desktop week columns without changing populated columns", () => {
    const desktop = ["media:(min-width:56em)"];
    expect(declaration(".ty-date-button.is-empty-day .ty-date-number", "margin-block", desktop)).toBe("auto");
    expect(declaration(".ty-date-button.is-empty-day .ty-board-events", "display", desktop)).toBe("none");
    expect(declaration(".ty-date-button.is-empty-day .ty-day-count", "display", desktop)).toBe("none");
  });

  it("hides the bottom bar only after the shared tablet navigation takes over", () => {
    expect(declaration("#bwc-mobile-bottom-nav.ty-bottom-nav", "display")).toBe("none");
    expect(declaration(".ty-home-header .ty-desktop-nav", "display", ["media:(max-width:699px)"])).toBe("none");
    expect(declaration("html[data-tangyou=\"true\"]", "--ty-nav-height", ["media:(max-width:699px)"])).toBe("calc(80px + env(safe-area-inset-bottom,0px))");
  });
});
