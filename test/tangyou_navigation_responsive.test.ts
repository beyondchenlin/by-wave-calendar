import { describe, expect, it } from "vitest";
import postcss, { type AtRule, type Rule } from "postcss";
import { readFileSync } from "node:fs";

const css = postcss.parse(readFileSync("src/public/tangyou.css", "utf8"));
const desktop = ["media:(min-width:56em)"];
const wide = ["media:(min-width:90em)"];
const mobile = ["media:(max-width:55.999em)"];
const sharedMain = "body:has(.ty-home-header) > main";

function scopeOf(rule: Rule) {
  const ancestry: string[] = [];
  let parent = rule.parent;
  while (parent && parent.type !== "root") {
    if (parent.type === "atrule") ancestry.unshift((parent as AtRule).name + ":" + (parent as AtRule).params);
    parent = parent.parent;
  }
  return ancestry;
}

function declaration(selector: string, property: string, scope: string[] = []) {
  let result = "";
  css.walkRules(rule => {
    if (!rule.selectors.includes(selector) || JSON.stringify(scopeOf(rule)) !== JSON.stringify(scope)) return;
    rule.walkDecls(property, item => { result = item.value; });
  });
  return result;
}

// Ignore functional pseudo-class contents when finding the selected element.
// This catches main:has(...) as well as body:has(#home) > main, but not main > .page.
function outerSelector(selector: string) {
  let depth = 0;
  let outer = "";
  for (const character of selector) {
    if (character === "(") { depth++; continue; }
    if (character === ")") { depth--; continue; }
    if (depth === 0) outer += character;
  }
  return outer;
}

function claims(selectorMatches: (selector: string) => boolean, propertyMatches: (property: string) => boolean) {
  const result: { selector: string; property: string; value: string; scope: string[] }[] = [];
  css.walkRules(rule => {
    const selectors = rule.selectors.filter(selectorMatches);
    rule.walkDecls(item => {
      if (!propertyMatches(item.prop)) return;
      for (const selector of selectors) result.push({ selector, property: item.prop, value: item.value, scope: scopeOf(rule) });
    });
  });
  return result;
}

describe("Tangyou shared navigation and fluid content", () => {
  it("keeps the tablet top navigation visible from 700px to 895px", () => {
    const tablet = ["media:(min-width:43.75em) and (max-width:55.999em)"];
    expect(declaration(".ty-home-header .ty-desktop-nav", "display", tablet)).toBe("flex");
    expect(declaration(".ty-home-header .ty-nav-label", "display", tablet)).toBe("inline");
  });

  it("uses one sidebar width for both navigation and the space reserved by every page", () => {
    expect(declaration("body:has(.ty-home-header) > header.ty-header", "position", desktop)).toBe("fixed");
    expect(declaration("body:has(.ty-home-header) > header.ty-header", "width", desktop)).toBe("var(--ty-sidebar-width)");
    expect(declaration(sharedMain, "margin-left", desktop)).toBe("var(--ty-sidebar-width)");
    expect(declaration(sharedMain, "width", desktop)).toBe("calc(100% - var(--ty-sidebar-width))");
    expect(declaration("body:has(.ty-home-header)", "--ty-sidebar-width", desktop)).toBe("12.5em");
    expect(declaration("body:has(.ty-home-header)", "--ty-sidebar-width", wide)).toBe("14em");
    expect(declaration(".ty-home-header .ty-nav-label", "display", desktop)).toBe("inline");
    expect(declaration(".ty-home-header .ty-header-actions", "flex-direction", desktop)).toBe("column");
    expect(declaration(".ty-home-header .ty-utility-action", "min-height")).toBe("48px");
    expect(declaration(".ty-home-header .ty-utility-action", "border")).toBe("0");
    expect(declaration(".ty-home-header .ty-utility-action", "background")).toBe("transparent");
    expect(declaration(".ty-home-header .ty-utility-action", "color")).toBe("var(--ty-muted)");
  });

  it("rejects page-specific main geometry even when it has higher selector specificity", () => {
    const geometry = claims(
      selector => />\s*main(?:[.:#\[]\S*)?$/.test(outerSelector(selector).trim()),
      property => /^(?:(?:min-|max-)?(?:width|inline-size)|margin(?:-.+)?)$/.test(property),
    );
    expect(geometry.length).toBeGreaterThan(0);
    expect([...new Set(geometry.map(item => item.selector))]).toEqual([sharedMain]);
    expect(geometry.some(item => item.scope.some(scope => scope.startsWith("container:")))).toBe(false);
    // The old #tangyou-home width:100% / margin:0 and 4.75em desktop rule
    // violate this ownership check instead of silently winning the cascade.
  });

  it("keeps sidebar and navigation geometry out of reading-size-dependent container queries", () => {
    const offenders: string[] = [];
    css.walkRules(rule => {
      if (!scopeOf(rule).some(scope => scope.startsWith("container:"))) return;
      for (const selector of rule.selectors) {
        if (selector.includes(".ty-home-header")) offenders.push(selector);
      }
    });
    expect(offenders).toEqual([]);
    expect(claims(() => true, property => property === "--ty-sidebar-width")).toEqual([
      { selector: "body:has(.ty-home-header)", property: "--ty-sidebar-width", value: "12.5em", scope: desktop },
      { selector: "body:has(.ty-home-header)", property: "--ty-sidebar-width", value: "14em", scope: wide },
    ]);
  });

  it("anchors the mobile font popover to the complete utility group, retaining its desktop anchor", () => {
    const wrapperPositions = claims(
      selector => /(?:^|[ >+~])\.ty-reading-wrap(?:$|:)/.test(outerSelector(selector)),
      property => property === "position",
    );
    expect(wrapperPositions).toEqual([
      { selector: ".ty-reading-wrap", property: "position", value: "relative", scope: [] },
      { selector: ".ty-home-header .ty-reading-wrap", property: "position", value: "static", scope: mobile },
    ]);
    expect(claims(
      selector => selector.endsWith(".ty-header-actions"),
      property => property === "position",
    )).toEqual([
      { selector: ".ty-home-header .ty-header-actions", property: "position", value: "relative", scope: mobile },
    ]);
    expect(declaration(".ty-reading-popover", "max-width")).toBe("calc(100vw - 24px)");
    expect(declaration(".ty-home-header .ty-reading-popover", "top", mobile)).toBe("calc(100% + .4em)");
    expect(declaration(".ty-home-header .ty-reading-popover", "right", mobile)).toBe("0");
    expect(declaration(".ty-home-header .ty-reading-popover", "left", mobile)).toBe("auto");
    expect(declaration(".ty-home-header .ty-reading-popover", "bottom", mobile)).toBe("auto");
    expect(declaration(".ty-home-header .ty-reading-popover", "left", desktop)).toBe("calc(100% + .5em)");
    expect(declaration(".ty-home-header .ty-reading-popover", "right", desktop)).toBe("auto");
  });

  it("lets the remaining desktop viewport grow while keeping inner pages fluid", () => {
    expect(declaration(sharedMain, "max-width")).toBe("none");
    expect(declaration("body:has(.ty-home-header) > main > .ty-page", "width", desktop)).toBe("100%");
    expect(declaration("body:has(.ty-home-header) > main > .ty-page", "max-width", desktop)).toBe("none");
    expect(declaration(".ty-home-layout", "grid-template-columns", ["media:(min-width:56em)", "container:ty-shell (min-width:80em)"])).toContain("30cqw");
  });

  it("centers the date number in empty desktop week columns without changing populated columns", () => {
    expect(declaration(".ty-date-button.is-empty-day .ty-date-number", "margin-block", desktop)).toBe("auto");
    expect(declaration(".ty-date-button.is-empty-day .ty-board-events", "display", desktop)).toBe("none");
    expect(declaration(".ty-date-button.is-empty-day .ty-day-count", "display", desktop)).toBe("none");
  });

  it("hides the bottom bar only after the shared tablet navigation takes over", () => {
    expect(declaration("#bwc-mobile-bottom-nav.ty-bottom-nav", "display")).toBe("none");
    expect(declaration(".ty-home-header .ty-desktop-nav", "display", ["media:(max-width:699px)"])).toBe("none");
    expect(declaration('html[data-tangyou="true"]', "--ty-nav-height", ["media:(max-width:699px)"])).toBe("calc(80px + env(safe-area-inset-bottom,0px))");
  });
});
