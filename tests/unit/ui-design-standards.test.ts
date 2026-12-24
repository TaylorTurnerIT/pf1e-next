import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const TOKENS_PATH = path.join(ROOT, "css/next/tokens.css");
const SUBSYSTEMS_CSS_PATH = path.join(ROOT, "css/next/subsystems-hub.css");
const BUILDER_CSS_PATH = path.join(ROOT, "css/next/builder.css");
const SUBSYSTEMS_HBS_PATH = path.join(ROOT, "public/templates/ux-next/subsystems-hub.hbs");
const BUILDER_HBS_PATH = path.join(ROOT, "public/templates/ux-next/character-builder.hbs");
const CSS_INDEX_PATH = path.join(ROOT, "css/next/_index.css");
const UX_INDEX_PATH = path.join(ROOT, "module/ux-next/index.ts");
const PF1_MJS_PATH = path.join(ROOT, "module/pf1.mjs");
const ALT_SHEET_MJS_PATH = path.join(ROOT, "module/applications/actor/alt-character-sheet.mjs");
const ACTOR_HEADER_HBS_PATH = path.join(ROOT, "public/templates/actors/alt/alt-sheet.hbs");

interface RGB {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function parseHexColor(raw: string): RGB {
  const cleaned = raw.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = cleaned.charAt(0);
    const g = cleaned.charAt(1);
    const b = cleaned.charAt(2);
    return {
      r: Number.parseInt(r + r, 16),
      g: Number.parseInt(g + g, 16),
      b: Number.parseInt(b + b, 16),
    };
  }
  if (cleaned.length === 6) {
    return {
      r: Number.parseInt(cleaned.slice(0, 2), 16),
      g: Number.parseInt(cleaned.slice(2, 4), 16),
      b: Number.parseInt(cleaned.slice(4, 6), 16),
    };
  }
  throw new Error(`Unsupported hex color format: ${raw}`);
}

function linearizeChannel(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: RGB): number {
  return (
    0.2126 * linearizeChannel(rgb.r)
    + 0.7152 * linearizeChannel(rgb.g)
    + 0.0722 * linearizeChannel(rgb.b)
  );
}

function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(parseHexColor(fgHex));
  const l2 = relativeLuminance(parseHexColor(bgHex));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseTokenBlock(cssText: string, selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cssText.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`Token block not found for selector: ${selector}`);
  }
  const blockBody = match[1];
  if (blockBody === undefined) {
    throw new Error(`Empty token block for selector: ${selector}`);
  }
  const map = new Map<string, string>();
  for (const line of blockBody.split(/\r?\n/)) {
    const decl = line.match(/^\s*(--pf1n-[a-z0-9-]+)\s*:\s*([^;]+);/);
    const key = decl?.[1];
    const value = decl?.[2];
    if (key && value) {
      map.set(key, value.trim());
    }
  }
  return map;
}

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function stripHbsComments(hbsText: string): string {
  return hbsText
    .replace(/\{\{!--[\s\S]*?--\}\}/g, "")
    .replace(/\{\{![\s\S]*?\}\}/g, "");
}

function extractReducedMotionBlock(cssText: string): string {
  const match = cssText.match(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/);
  if (!match || match.index === undefined) return "";
  let depth = 0;
  let start = -1;
  for (let i = match.index; i < cssText.length; i += 1) {
    if (cssText[i] === "{") {
      if (depth === 0) start = i;
      depth += 1;
    }
    else if (cssText[i] === "}") {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        return cssText.slice(match.index, i + 1);
      }
    }
  }
  return "";
}

describe("UI Design Standards: Tokens, WCAG AA Contrast & Unslop Guards", () => {
  it("computes accurate W3C relative luminance contrast ratios", () => {
    expect(wcagContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
    expect(wcagContrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio("#777777", "#ffffff")).toBeLessThan(4.5);
    expect(wcagContrastRatio("#949494", "#ffffff")).toBeGreaterThanOrEqual(3.0);
  });

  it("enforces WCAG AA contrast across :root, .theme-light, and .theme-dark in tokens.css", () => {
    const tokensCss = fs.readFileSync(TOKENS_PATH, "utf8");
    const textPairs: ReadonlyArray<readonly [string, string, string, number]> = [
      ["ink on bg-surface", "--pf1n-ink", "--pf1n-bg-surface", 4.5],
      ["ink on bg-elevated", "--pf1n-ink", "--pf1n-bg-elevated", 4.5],
      ["ink on bg-canvas", "--pf1n-ink", "--pf1n-bg-canvas", 4.5],
      ["ink-muted on bg-surface", "--pf1n-ink-muted", "--pf1n-bg-surface", 4.5],
      ["ink-muted on bg-elevated", "--pf1n-ink-muted", "--pf1n-bg-elevated", 4.5],
      ["box-header-ink on box-header-bg", "--pf1n-box-header-ink", "--pf1n-box-header-bg", 4.5],
      ["primary-ink on primary", "--pf1n-primary-ink", "--pf1n-primary", 4.5],
      ["accent-ink on accent", "--pf1n-accent-ink", "--pf1n-accent", 4.5],
      ["crimson-ink on crimson", "--pf1n-crimson-ink", "--pf1n-crimson", 4.5],
      ["ink-faint on bg-surface (large/meta)", "--pf1n-ink-faint", "--pf1n-bg-surface", 3.0],
      ["accent on bg-surface (UI/links)", "--pf1n-accent", "--pf1n-bg-surface", 3.0],
      ["accent on bg-elevated (UI/links)", "--pf1n-accent", "--pf1n-bg-elevated", 3.0],
      ["green on bg-elevated", "--pf1n-green", "--pf1n-bg-elevated", 3.0],
      ["blue on bg-elevated", "--pf1n-blue", "--pf1n-bg-elevated", 3.0],
      ["red on bg-elevated", "--pf1n-red", "--pf1n-bg-elevated", 3.0],
      ["violet on bg-elevated", "--pf1n-violet", "--pf1n-bg-elevated", 3.0],
      ["amber on bg-elevated", "--pf1n-amber", "--pf1n-bg-elevated", 3.0],
      ["border-strong on bg-surface (interactive boundary)", "--pf1n-border-strong", "--pf1n-bg-surface", 3.0],
      ["border-strong on bg-elevated (interactive boundary)", "--pf1n-border-strong", "--pf1n-bg-elevated", 3.0],
      ["border-strong on bg-canvas (interactive boundary)", "--pf1n-border-strong", "--pf1n-bg-canvas", 3.0],
    ];

    for (const selector of [":root", ".theme-light", ".theme-dark"]) {
      const tokens = parseTokenBlock(tokensCss, selector);
      for (const [label, fgToken, bgToken, minRatio] of textPairs) {
        const fg = tokens.get(fgToken);
        const bg = tokens.get(bgToken);
        expect(fg, `${selector} missing ${fgToken}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        expect(bg, `${selector} missing ${bgToken}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        const ratio = wcagContrastRatio(fg!, bg!);
        expect(
          ratio,
          `${selector} ${label} (${fg} on ${bg}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`,
        ).toBeGreaterThanOrEqual(minRatio);
      }
    }
  });

  it("enforces strict token purity and accessibility rules on css/next/subsystems-hub.css", () => {
    const raw = fs.readFileSync(SUBSYSTEMS_CSS_PATH, "utf8");
    const css = stripCssComments(raw);

    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(css.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(css.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(css.match(/transition\s*:\s*all\b/gi) ?? []).toEqual([]);

    expect(css).toMatch(/@media\s*\(\s*hover\s*:\s*hover\s*\)\s*and\s*\(\s*pointer\s*:\s*fine\s*\)/);
    expect(css).toContain(":focus-visible");
    expect(css).toMatch(/@container\s*\(/);

    const reducedMotion = extractReducedMotionBlock(css);
    expect(reducedMotion, "missing @media (prefers-reduced-motion: reduce)").not.toBe("");
    expect(reducedMotion).toMatch(/\banimation\s*:\s*none\b/);
    expect(reducedMotion).toMatch(/\btransition\s*:\s*none\b/);
  });

  it("enforces strict token purity and accessibility rules on Wave UI-1A C6/C7 sections of css/next/builder.css", () => {
    const raw = fs.readFileSync(BUILDER_CSS_PATH, "utf8");
    const css = stripCssComments(raw);

    const sectionStart = raw.indexOf("/* Wave UI-1A:");
    expect(sectionStart, "missing Wave UI-1A C6/C7 section marker in builder.css").toBeGreaterThan(-1);
    const sectionEnd = raw.indexOf(".pf1b-footer {", sectionStart);
    expect(sectionEnd, "missing .pf1b-footer after Wave UI-1A section in builder.css").toBeGreaterThan(sectionStart);
    const c6c7Section = stripCssComments(raw.slice(sectionStart, sectionEnd));

    expect(c6c7Section.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(c6c7Section.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(c6c7Section.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(c6c7Section.match(/transition\s*:\s*all\b/gi) ?? []).toEqual([]);

    expect(c6c7Section).toMatch(/@media\s*\(\s*hover\s*:\s*hover\s*\)\s*and\s*\(\s*pointer\s*:\s*fine\s*\)/);
    expect(c6c7Section).toContain(":focus-visible");
    expect(c6c7Section).toMatch(/@container\s*\(/);

    // Whole file guards
    expect(css.match(/transition\s*:\s*all\b/gi) ?? []).toEqual([]);
    const reducedMotion = extractReducedMotionBlock(css);
    expect(reducedMotion, "missing @media (prefers-reduced-motion: reduce) in builder.css").not.toBe("");
    expect(reducedMotion).toMatch(/\banimation\s*:\s*none\b/);
    expect(reducedMotion).toMatch(/\btransition\s*:\s*none\b/);
  });

  it("forbids inline style=, hand-coded <svg>, and unsafe triple-stash {{{ in UX-Next templates", () => {
    for (const tplPath of [SUBSYSTEMS_HBS_PATH, BUILDER_HBS_PATH]) {
      const hbs = stripHbsComments(fs.readFileSync(tplPath, "utf8"));
      const rel = path.relative(ROOT, tplPath);
      expect(hbs.match(/\bstyle\s*=/gi) ?? [], `${rel} contains inline style=`).toEqual([]);
      expect(hbs.match(/<svg\b/gi) ?? [], `${rel} contains <svg>`).toEqual([]);
      expect(hbs.match(/\{\{\{/g) ?? [], `${rel} contains unsafe {{{`).toEqual([]);
    }
  });

  it("verifies live registration and AltCharacterSheetPF launcher wiring", () => {
    expect(fs.readFileSync(CSS_INDEX_PATH, "utf8")).toContain('@import "subsystems-hub.css";');
    expect(fs.readFileSync(UX_INDEX_PATH, "utf8")).toContain('export * from "./apps/subsystems-hub";');
    const pf1Mjs = fs.readFileSync(PF1_MJS_PATH, "utf8");
    expect(pf1Mjs).toContain('import { registerSubsystemsHubUI } from "./applications/ux-next/alt-subsystems-hub-app.mjs";');
    expect(pf1Mjs).toContain("pf1.applications.subsystemsHubUI = registerSubsystemsHubUI();");
    const altSheetMjs = fs.readFileSync(ALT_SHEET_MJS_PATH, "utf8");
    expect(altSheetMjs).toContain("openSubsystemsHub");
    const altSheetHbs = fs.readFileSync(ACTOR_HEADER_HBS_PATH, "utf8");
    expect(altSheetHbs).toContain('data-action="openSubsystemsHub"');
    expect(altSheetHbs).toContain("pf1alt-next-tool");
  });
});
