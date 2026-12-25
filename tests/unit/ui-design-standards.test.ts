import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- tools/check-design-idioms.mjs is an untyped Node ESM guard script.
import { runDesignIdiomChecks as runDesignIdiomChecksRaw } from "../../tools/check-design-idioms.mjs";

interface DesignIdiomViolation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

interface DesignIdiomReport {
  readonly violations: readonly DesignIdiomViolation[];
  readonly counts: {
    readonly cssFiles: number;
    readonly hbsFiles: number;
    readonly mjsFiles: number;
    readonly toolWindowFiles: number;
    readonly staticActions: number;
    readonly totalFiles: number;
  };
}

const runDesignIdiomChecks = runDesignIdiomChecksRaw as (rootDir?: string) => DesignIdiomReport;

const ROOT = process.cwd();

const PF1_CSS_PATH = path.join(ROOT, "css/pf1.css");
const PF1_SYSTEM_CSS_PATH = path.join(ROOT, "css/pf1.system.css");
const TOKENS_PATH = path.join(ROOT, "css/next/tokens.css");
const RESET_CSS_PATH = path.join(ROOT, "css/next/reset.css");
const FOUNDRY_THEME_CSS_PATH = path.join(ROOT, "css/next/foundry-theme.css");
const PRIMITIVES_CSS_PATH = path.join(ROOT, "css/next/primitives.css");
const SUBSYSTEMS_CSS_PATH = path.join(ROOT, "css/next/subsystems-hub.css");
const BUILDER_CSS_PATH = path.join(ROOT, "css/next/builder.css");
const SUBSYSTEMS_HBS_PATH = path.join(ROOT, "public/templates/ux-next/subsystems-hub.hbs");
const BUILDER_HBS_PATH = path.join(ROOT, "public/templates/ux-next/character-builder.hbs");
const CSS_INDEX_PATH = path.join(ROOT, "css/next/_index.css");
const UX_INDEX_PATH = path.join(ROOT, "module/ux-next/index.ts");
const PF1_MJS_PATH = path.join(ROOT, "module/pf1.mjs");
const ALT_SHEET_MJS_PATH = path.join(ROOT, "module/applications/actor/alt-character-sheet.mjs");
const ACTOR_HEADER_HBS_PATH = path.join(ROOT, "public/templates/actors/alt/alt-sheet.hbs");

interface RGBA {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function parseHexColor(raw: string): RGBA {
  const cleaned = raw.trim().replace(/^#/, "");
  if (cleaned.length === 3) {
    const r = cleaned.charAt(0);
    const g = cleaned.charAt(1);
    const b = cleaned.charAt(2);
    return {
      r: Number.parseInt(r + r, 16),
      g: Number.parseInt(g + g, 16),
      b: Number.parseInt(b + b, 16),
      a: 1,
    };
  }
  if (cleaned.length === 6) {
    return {
      r: Number.parseInt(cleaned.slice(0, 2), 16),
      g: Number.parseInt(cleaned.slice(2, 4), 16),
      b: Number.parseInt(cleaned.slice(4, 6), 16),
      a: 1,
    };
  }
  throw new Error(`Unsupported hex color format: ${raw}`);
}

function parseRgbFunction(raw: string): RGBA | null {
  const match = raw
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!match) return null;
  return {
    r: Number.parseFloat(match[1]!),
    g: Number.parseFloat(match[2]!),
    b: Number.parseFloat(match[3]!),
    a: match[4] !== undefined ? Number.parseFloat(match[4]) : 1,
  };
}

function compositeOver(fg: RGBA, bg: RGBA): RGBA {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function resolveTokenColor(
  tokens: Map<string, string>,
  tokenOrValue: string,
  baseBg?: RGBA,
  depth = 0,
): RGBA {
  if (depth > 8) throw new Error(`Circular token reference: ${tokenOrValue}`);
  const raw = tokenOrValue.startsWith("--pf1n-")
    ? tokens.get(tokenOrValue)
    : tokenOrValue;
  if (!raw) throw new Error(`Missing token value for ${tokenOrValue}`);

  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{3,6}$/.test(trimmed)) return parseHexColor(trimmed);

  const rgba = parseRgbFunction(trimmed);
  if (rgba) {
    if (rgba.a < 1 && baseBg) return compositeOver(rgba, baseBg);
    return rgba;
  }

  const varMatch = trimmed.match(/^var\(\s*(--pf1n-[a-z0-9-]+)\s*\)$/);
  if (varMatch) {
    return resolveTokenColor(tokens, varMatch[1]!, baseBg, depth + 1);
  }

  const colorMixMatch = trimmed.match(
    /^color-mix\(\s*in\s+srgb\s*,\s*([^,]+?)\s+([\d.]+)%\s*,\s*(.+)\s*\)$/i,
  );
  if (colorMixMatch) {
    const fgExpr = colorMixMatch[1]!.trim();
    const alpha = Number.parseFloat(colorMixMatch[2]!) / 100;
    const bgExpr = colorMixMatch[3]!.trim();
    if (bgExpr.toLowerCase() === "transparent") {
      if (!baseBg) {
        throw new Error(`Cannot resolve translucent color-mix(${trimmed}) without baseBg`);
      }
      const fg = resolveTokenColor(tokens, fgExpr, baseBg, depth + 1);
      return compositeOver({ r: fg.r, g: fg.g, b: fg.b, a: fg.a * alpha }, baseBg);
    }
    const bgVarMatch = bgExpr.match(/^var\(\s*(--pf1n-[a-z0-9-]+)\s*\)$/);
    const resolvedBg = resolveTokenColor(tokens, bgVarMatch ? bgVarMatch[1]! : bgExpr, baseBg, depth + 1);
    const fg = resolveTokenColor(tokens, fgExpr, resolvedBg, depth + 1);
    return compositeOver({ r: fg.r, g: fg.g, b: fg.b, a: fg.a * alpha }, resolvedBg);
  }

  throw new Error(`Unsupported color expression for ${tokenOrValue}: ${trimmed}`);
}

function formatHex(color: RGBA): string {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${ch(color.r)}${ch(color.g)}${ch(color.b)}`;
}

function linearizeChannel(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: RGBA): number {
  return (
    0.2126 * linearizeChannel(rgb.r)
    + 0.7152 * linearizeChannel(rgb.g)
    + 0.0722 * linearizeChannel(rgb.b)
  );
}

function wcagContrastRatio(fg: RGBA | string, bg: RGBA | string): number {
  const fgRgb = typeof fg === "string" ? parseHexColor(fg) : fg;
  const bgRgb = typeof bg === "string" ? parseHexColor(bg) : bg;
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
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

describe("UI Design Standards: Layers, Alpha-Composited WCAG AA Tokens & Unslop Guards", () => {
  it("computes accurate W3C relative luminance contrast ratios", () => {
    expect(wcagContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
    expect(wcagContrastRatio("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrastRatio("#777777", "#ffffff")).toBeLessThan(4.5);
    expect(wcagContrastRatio("#949494", "#ffffff")).toBeGreaterThanOrEqual(3.0);
  });

  it("declares ordered cascade layers in css/pf1.css and zero duplicate imports in css/pf1.system.css", () => {
    const pf1Css = stripCssComments(fs.readFileSync(PF1_CSS_PATH, "utf8"));
    const pf1SystemCss = stripCssComments(fs.readFileSync(PF1_SYSTEM_CSS_PATH, "utf8"));

    expect(pf1Css).toMatch(
      /@layer\s+variables\.themes\s*,\s*system\.legacy\s*,\s*pf1n\.reset\s*,\s*pf1n\.tokens\s*,\s*pf1n\.base\s*,\s*pf1n\.layout\s*,\s*pf1n\.components\s*,\s*pf1n\.surfaces\s*,\s*pf1n\.utilities\s*,\s*pf1n\.overrides\s*;/,
    );
    expect(pf1Css).toContain("layer(system.legacy)");
    expect(pf1Css).toContain('@import "next/_index.css";');
    expect(pf1Css.indexOf("pf1.system.css")).toBeLessThan(pf1Css.indexOf("next/_index.css"));

    const systemImports = [...pf1SystemCss.matchAll(/@import\s+"([^"]+)"[^;]*;/g)].map((m) => m[1]!);
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const imp of systemImports) {
      if (seen.has(imp)) duplicates.push(imp);
      seen.add(imp);
    }
    expect(duplicates, `Duplicate @imports in css/pf1.system.css: ${duplicates.join(", ")}`).toEqual([]);
    expect(systemImports).not.toContain("next/_index.css");
  });

  it("enforces zero raw color literals and clean layer placement in reset.css and foundry-theme.css", () => {
    for (const filePath of [RESET_CSS_PATH, FOUNDRY_THEME_CSS_PATH]) {
      const css = stripCssComments(fs.readFileSync(filePath, "utf8"));
      const rel = path.relative(ROOT, filePath);
      expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], `${rel} contains raw hex color`).toEqual([]);
      expect(css.match(/\brgba?\s*\(/gi) ?? [], `${rel} contains raw rgb()/rgba()`).toEqual([]);
      expect(css.match(/\bhsla?\s*\(/gi) ?? [], `${rel} contains raw hsl()/hsla()`).toEqual([]);
    }

    const resetCss = stripCssComments(fs.readFileSync(RESET_CSS_PATH, "utf8"));
    expect(resetCss).toContain(":where(.pf1n-app:not(.pf1alt))");

    const themeCss = stripCssComments(fs.readFileSync(FOUNDRY_THEME_CSS_PATH, "utf8"));
    expect(themeCss).toContain("@layer pf1n.base");
    expect(themeCss).toContain("@layer pf1n.overrides");
    expect(themeCss).toContain("#chat-message");
    expect(themeCss).toContain('input[type="checkbox"]');
    expect(themeCss).toContain("--color-whisper-background: var(--pf1n-whisper-bg)");
    expect(themeCss).toContain("--color-blind-background: var(--pf1n-blind-bg)");
    const overridesIdx = themeCss.indexOf("@layer pf1n.overrides");
    const closeBtnIdx = themeCss.indexOf(".pf1b-close-btn");
    expect(closeBtnIdx).toBeGreaterThan(overridesIdx);
  });

  it("enforces Option A fonts, 6-step >=12px type scale, removed radius-pill, zero duplicate light block, and dark alias re-declarations", () => {
    const tokensCss = fs.readFileSync(TOKENS_PATH, "utf8");
    expect(tokensCss).toContain(":root,\n.theme-light");
    expect(tokensCss.match(/\.theme-light\s*\{/g) ?? []).toHaveLength(1);
    expect(tokensCss).not.toContain("--pf1n-radius-pill");
    expect(tokensCss).toContain("--pf1n-radius-tag:");

    const light = parseTokenBlock(tokensCss, ":root,\n.theme-light");
    const dark = parseTokenBlock(tokensCss, ".theme-dark");

    // Every color alias referencing a theme-varying token must be explicitly re-declared in .theme-dark
    // so CSS Custom Property computed-value inheritance does not lock descendants to light-mode hex values.
    const requiredDarkAliases: string[] = [];
    for (const [key, val] of light.entries()) {
      const refs = [...val.matchAll(/var\(\s*(--pf1n-[a-z0-9-]+)\s*\)/g)].map((m) => m[1]!);
      if (refs.some((ref) => dark.has(ref))) {
        requiredDarkAliases.push(key);
      }
    }
    const missingInDark = requiredDarkAliases.filter((k) => !dark.has(k));
    expect(
      missingInDark,
      `.theme-dark is missing re-declarations for theme-varying aliases: ${missingInDark.join(", ")}`,
    ).toEqual([]);

    expect(light.get("--pf1n-font-display")).toContain('"Modesto Condensed"');
    expect(light.get("--pf1n-font-sans")).toContain('"Signika"');
    expect(light.get("--pf1n-font-mono")).toContain("ui-monospace");

    const fsKeys = [...light.keys()].filter((k) => k.startsWith("--pf1n-fs-"));
    expect(fsKeys.sort()).toEqual([
      "--pf1n-fs-base",
      "--pf1n-fs-lg",
      "--pf1n-fs-md",
      "--pf1n-fs-sm",
      "--pf1n-fs-xl",
      "--pf1n-fs-xs",
    ]);
    for (const key of fsKeys) {
      const val = light.get(key)!;
      const rem = val.match(/^([\d.]+)rem$/);
      expect(rem, `${key} must use rem units (${val})`).not.toBeNull();
      expect(Number.parseFloat(rem![1]!), `${key} (${val}) violates 0.75rem / 12px floor`).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("enforces WCAG AAA contrast, hairline bounds, zero pure black/white, and CVD separation across light and dark tokens", () => {
    const tokensCss = fs.readFileSync(TOKENS_PATH, "utf8");
    expect(tokensCss, "tokens.css must not contain pure #000000 or #ffffff").not.toMatch(/#(?:000000|ffffff)\b/i);
    expect(tokensCss, "tokens.css must not contain shorthand pure #000 or #fff").not.toMatch(/#(?:000|fff)\b/i);

    const lightTokens = parseTokenBlock(tokensCss, ":root,\n.theme-light");
    const darkTokens = parseTokenBlock(tokensCss, ".theme-dark");

    const opaqueSurfaces = [
      "--pf1n-bg-canvas",
      "--pf1n-bg-surface",
      "--pf1n-bg-elevated",
      "--pf1n-box-header-bg",
      "--pf1n-box-content-bg",
      "--pf1n-whisper-bg",
      "--pf1n-blind-bg",
    ] as const;

    const baseOverlaySurfaces = [
      "--pf1n-bg-canvas",
      "--pf1n-bg-surface",
      "--pf1n-bg-elevated",
      "--pf1n-box-header-bg",
      "--pf1n-box-content-bg",
    ] as const;

    const translucentSurfaces = [
      "--pf1n-zebra-odd",
      "--pf1n-zebra-even",
      "--pf1n-bg-subtle",
      "--pf1n-bg-hover",
      "--pf1n-bg-active",
    ] as const;

    const textTokens = [
      "--pf1n-ink",
      "--pf1n-ink-muted",
      "--pf1n-ink-faint",
      "--pf1n-rollable",
      "--pf1n-accent",
      "--pf1n-status-ok",
      "--pf1n-status-warn",
      "--pf1n-status-danger",
      "--pf1n-green",
      "--pf1n-amber",
      "--pf1n-red",
      "--pf1n-blue",
      "--pf1n-slate-info",
      "--pf1n-violet",
    ] as const;

    const unlinearize = (x: number): number => {
      const clamped = Math.max(0, Math.min(1, x));
      return (clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055) * 255;
    };

    const rgbToOklab = (c: RGBA): readonly [number, number, number] => {
      const r = linearizeChannel(c.r);
      const g = linearizeChannel(c.g);
      const b = linearizeChannel(c.b);
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      ];
    };

    const oklabDistance = (c1: RGBA, c2: RGBA): number => {
      const a = rgbToOklab(c1);
      const b = rgbToOklab(c2);
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };

    const simCvd = (c: RGBA, kind: "deutan" | "protan" | "tritan"): RGBA => {
      const r = linearizeChannel(c.r);
      const g = linearizeChannel(c.g);
      const b = linearizeChannel(c.b);
      const m = kind === "deutan"
        ? [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]]
        : kind === "protan"
          ? [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]]
          : [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]];
      return {
        r: unlinearize(m[0]![0]! * r + m[0]![1]! * g + m[0]![2]! * b),
        g: unlinearize(m[1]![0]! * r + m[1]![1]! * g + m[1]![2]! * b),
        b: unlinearize(m[2]![0]! * r + m[2]![1]! * g + m[2]![2]! * b),
        a: 1,
      };
    };

    const themes: ReadonlyArray<readonly [string, Map<string, string>]> = [
      ["light", lightTokens],
      ["dark", darkTokens],
    ];

    for (const [themeName, tokens] of themes) {
      // 1. Every text/status token against every opaque surface (including whisper/blind) >= 7.0:1 AAA
      for (const fgToken of textTokens) {
        const fg = resolveTokenColor(tokens, fgToken);
        for (const bgToken of opaqueSurfaces) {
          const bg = resolveTokenColor(tokens, bgToken);
          const ratio = wcagContrastRatio(fg, bg);
          expect(
            ratio,
            `${themeName} ${fgToken} (${formatHex(fg)}) on ${bgToken} (${formatHex(bg)}) = ${ratio.toFixed(2)}:1 < 7.0:1`,
          ).toBeGreaterThanOrEqual(7.0);
        }
      }

      // 2. ALL text/faint/status tokens against ALL translucent overlays on ALL opaque surfaces >= 7.0:1 AAA
      for (const fgToken of textTokens) {
        const fg = resolveTokenColor(tokens, fgToken);
        for (const baseBgToken of baseOverlaySurfaces) {
          const baseBg = resolveTokenColor(tokens, baseBgToken);
          for (const overlayToken of translucentSurfaces) {
            const compBg = resolveTokenColor(tokens, overlayToken, baseBg);
            const ratio = wcagContrastRatio(fg, compBg);
            expect(
              ratio,
              `${themeName} ${fgToken} on ${overlayToken}/${baseBgToken} (${formatHex(compBg)}) = ${ratio.toFixed(2)}:1 < 7.0:1`,
            ).toBeGreaterThanOrEqual(7.0);
          }
        }
      }

      // 3. Semantic status text on its own alpha-composited 12% tinted surface >= 7.0:1 AAA
      const statusTintPairs: ReadonlyArray<readonly [string, string]> = [
        ["--pf1n-accent", "--pf1n-accent-surface"],
        ["--pf1n-status-ok", "--pf1n-status-ok-surface"],
        ["--pf1n-status-warn", "--pf1n-status-warn-surface"],
        ["--pf1n-status-danger", "--pf1n-status-danger-surface"],
        ["--pf1n-green", "--pf1n-green-surface"],
        ["--pf1n-amber", "--pf1n-amber-surface"],
        ["--pf1n-red", "--pf1n-red-surface"],
        ["--pf1n-blue", "--pf1n-blue-surface"],
        ["--pf1n-violet", "--pf1n-violet-surface"],
      ];
      for (const [fgToken, tintToken] of statusTintPairs) {
        const fg = resolveTokenColor(tokens, fgToken);
        for (const baseBgToken of baseOverlaySurfaces) {
          const baseBg = resolveTokenColor(tokens, baseBgToken);
          const compBg = resolveTokenColor(tokens, tintToken, baseBg);
          const ratio = wcagContrastRatio(fg, compBg);
          expect(
            ratio,
            `${themeName} ${fgToken} on ${tintToken}/${baseBgToken} (${formatHex(compBg)}) = ${ratio.toFixed(2)}:1 < 7.0:1`,
          ).toBeGreaterThanOrEqual(7.0);
        }
      }

      // 4. Button / header / hover / disabled / deep-anchor contrast checks >= 7.0:1 AAA
      const explicitPairs: ReadonlyArray<readonly [string, string, number]> = [
        ["--pf1n-box-header-ink", "--pf1n-box-header-bg", 7.0],
        ["--pf1n-charname", "--pf1n-box-header-bg", 7.0],
        ["--pf1n-anchor-ink", "--pf1n-anchor-bg", 7.0],
        ["--pf1n-anchor-ink", "--pf1n-anchor-bg-deep", 7.0],
        ["--pf1n-anchor-ink", "--pf1n-anchor-hover", 7.0],
        ["--pf1n-anchor-ink-muted", "--pf1n-anchor-bg", 7.0],
        ["--pf1n-anchor-ink-muted", "--pf1n-anchor-hover", 7.0],
        ["--pf1n-anchor-accent", "--pf1n-anchor-bg", 7.0],
        ["--pf1n-anchor-accent", "--pf1n-anchor-bg-deep", 7.0],
        ["--pf1n-anchor-accent", "--pf1n-anchor-hover", 7.0],
        ["--pf1n-anchor-rollable", "--pf1n-anchor-bg", 7.0],
        ["--pf1n-anchor-danger", "--pf1n-anchor-bg-deep", 7.0],
        ["--pf1n-ink", "--pf1n-well-bg", 7.0],
        ["--pf1n-ink-muted", "--pf1n-well-bg", 7.0],
        ["--pf1n-ink", "--pf1n-tier-vital-tint", 7.0],
        ["--pf1n-ink-muted", "--pf1n-tier-vital-tint", 7.0],
        ["--pf1n-ink", "--pf1n-tier-defense-tint", 7.0],
        ["--pf1n-ink", "--pf1n-tier-offense-tint", 7.0],
        ["--pf1n-ink", "--pf1n-tier-arcane-tint", 7.0],
        ["--pf1n-primary-ink", "--pf1n-primary", 7.0],
        ["--pf1n-primary-ink", "--pf1n-primary-hover", 7.0],
        ["--pf1n-accent-ink", "--pf1n-accent", 7.0],
        ["--pf1n-accent-ink", "--pf1n-accent-hover", 7.0],
        ["--pf1n-crimson-ink", "--pf1n-crimson", 7.0],
        ["--pf1n-crimson-ink", "--pf1n-crimson-hover", 7.0],
        ["--pf1n-danger-fill-ink", "--pf1n-danger-fill", 7.0],
        ["--pf1n-danger-fill-ink", "--pf1n-danger-fill-hover", 7.0],
        ["--pf1n-disabled-ink", "--pf1n-disabled-bg", 7.0],
      ];
      for (const [fgToken, bgToken, minRatio] of explicitPairs) {
        const fg = resolveTokenColor(tokens, fgToken);
        const bg = resolveTokenColor(tokens, bgToken);
        const ratio = wcagContrastRatio(fg, bg);
        expect(
          ratio,
          `${themeName} ${fgToken} (${formatHex(fg)}) on ${bgToken} (${formatHex(bg)}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`,
        ).toBeGreaterThanOrEqual(minRatio);
      }

      // 5. Non-text control/disabled/chat boundary borders >= 4.5:1 across all opaque surfaces
      for (const borderToken of ["--pf1n-border-control", "--pf1n-border-strong", "--pf1n-disabled-border"] as const) {
        const fg = resolveTokenColor(tokens, borderToken);
        for (const bgToken of [...opaqueSurfaces, "--pf1n-disabled-bg"] as const) {
          const bg = resolveTokenColor(tokens, bgToken);
          const ratio = wcagContrastRatio(fg, bg);
          expect(
            ratio,
            `${themeName} ${borderToken} (${formatHex(fg)}) on ${bgToken} (${formatHex(bg)}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const [borderToken, bgToken] of [
        ["--pf1n-whisper-border", "--pf1n-bg-surface"],
        ["--pf1n-whisper-border", "--pf1n-whisper-bg"],
        ["--pf1n-blind-border", "--pf1n-bg-surface"],
        ["--pf1n-blind-border", "--pf1n-blind-bg"],
      ] as const) {
        const fg = resolveTokenColor(tokens, borderToken);
        const bg = resolveTokenColor(tokens, bgToken);
        const ratio = wcagContrastRatio(fg, bg);
        expect(
          ratio,
          `${themeName} ${borderToken} (${formatHex(fg)}) on ${bgToken} (${formatHex(bg)}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      // 6. Structural hairline --pf1n-border-subtle stays subtle (1.8:1–2.6:1 on canvas/surface)
      const subtle = resolveTokenColor(tokens, "--pf1n-border-subtle");
      for (const bgToken of ["--pf1n-bg-canvas", "--pf1n-bg-surface"] as const) {
        const ratio = wcagContrastRatio(subtle, resolveTokenColor(tokens, bgToken));
        expect(
          ratio,
          `${themeName} --pf1n-border-subtle on ${bgToken} = ${ratio.toFixed(2)}:1 outside [1.8, 2.6]`,
        ).toBeGreaterThanOrEqual(1.8);
        expect(
          ratio,
          `${themeName} --pf1n-border-subtle on ${bgToken} = ${ratio.toFixed(2)}:1 outside [1.8, 2.6]`,
        ).toBeLessThanOrEqual(2.6);
      }

      // 7. Pairwise perceptual & simulated CVD separation across distinct category accents
      const categoryTokens = [
        "--pf1n-accent",
        "--pf1n-rollable",
        "--pf1n-status-ok",
        "--pf1n-status-warn",
        "--pf1n-status-danger",
        "--pf1n-violet",
      ] as const;
      for (let i = 0; i < categoryTokens.length; i += 1) {
        for (let j = i + 1; j < categoryTokens.length; j += 1) {
          const aTok = categoryTokens[i]!;
          const bTok = categoryTokens[j]!;
          const a = resolveTokenColor(tokens, aTok);
          const b = resolveTokenColor(tokens, bTok);
          const normDist = oklabDistance(a, b);
          expect(
            normDist,
            `${themeName} ${aTok} vs ${bTok} OKLab distance ${normDist.toFixed(3)} < 0.08`,
          ).toBeGreaterThanOrEqual(0.08);
          for (const cvd of ["deutan", "protan", "tritan"] as const) {
            const cvdDist = oklabDistance(simCvd(a, cvd), simCvd(b, cvd));
            expect(
              cvdDist,
              `${themeName} ${aTok} vs ${bTok} ${cvd} OKLab distance ${cvdDist.toFixed(3)} < 0.02`,
            ).toBeGreaterThanOrEqual(0.02);
          }
        }
      }
    }
  });

  it("enforces strict token purity, layer order, and canonical primitive rules on css/next/primitives.css", () => {
    const cssIndex = fs.readFileSync(CSS_INDEX_PATH, "utf8");
    const themeImportIdx = cssIndex.indexOf('@import "foundry-theme.css";');
    const primitivesImportIdx = cssIndex.indexOf('@import "primitives.css";');
    expect(themeImportIdx, "missing foundry-theme.css import in _index.css").toBeGreaterThan(-1);
    expect(primitivesImportIdx, "primitives.css must be imported without layer(...) right after foundry-theme.css")
      .toBeGreaterThan(themeImportIdx);
    expect(cssIndex).not.toMatch(/@import\s+"primitives\.css"\s+layer\(/);

    const raw = fs.readFileSync(PRIMITIVES_CSS_PATH, "utf8");
    const css = stripCssComments(raw);

    // Zero raw color literals, zero 999px pills, zero transition: all, zero opacity < 1
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], "primitives.css contains raw hex color").toEqual([]);
    expect(css.match(/\brgba?\s*\(/gi) ?? [], "primitives.css contains raw rgb()/rgba()").toEqual([]);
    expect(css.match(/\bhsla?\s*\(/gi) ?? [], "primitives.css contains raw hsl()/hsla()").toEqual([]);
    expect(css.match(/999px/gi) ?? [], "primitives.css contains forbidden 999px pill radius").toEqual([]);
    expect(css.match(/transition\s*:\s*all\b/gi) ?? [], "primitives.css contains forbidden transition: all").toEqual([]);
    expect(css.match(/\bopacity\s*:\s*0?\.\d+/gi) ?? [], "primitives.css contains opacity < 1").toEqual([]);

    // Every font-size declaration must use the closed 6-step >= 12px token scale
    const fontSizes = [...css.matchAll(/font-size\s*:\s*([^;]+);/gi)].map((m) => m[1]!.trim());
    expect(fontSizes.length).toBeGreaterThan(0);
    for (const fsVal of fontSizes) {
      expect(fsVal, `primitives.css invalid font-size: ${fsVal}`).toMatch(
        /^var\(--pf1n-fs-(?:xs|sm|base|md|lg|xl)\)$/,
      );
    }

    // Proper cascade layers
    expect(css).toContain("@layer pf1n.layout");
    expect(css).toContain("@layer pf1n.components");

    // Required canonical primitives
    const requiredClasses = [
      ".pf1n-app-shell",
      ".pf1n-app-header",
      ".pf1n-app-body",
      ".pf1n-app-footer",
      ".pf1n-grid-2",
      ".pf1n-grid-2--fill-odd",
      ".pf1n-data-list",
      ".pf1n-data-list-head",
      ".pf1n-data-list-row",
      ".pf1n-btn",
      ".pf1n-btn--primary",
      ".pf1n-btn--ghost",
      ".pf1n-btn--danger",
      ".pf1n-btn--sm",
      ".pf1n-tag",
      ".pf1n-tag--ok",
      ".pf1n-tag--warn",
      ".pf1n-tag--danger",
      ".pf1n-tag--accent",
      ".pf1n-tag--neutral",
      ".pf1n-toggle",
      ".pf1n-segmented",
      ".pf1n-segmented-btn",
      ".pf1n-tabs",
      ".pf1n-tab",
      ".pf1n-action-row",
      ".pf1n-card",
      ".pf1n-card-title",
      ".pf1n-kv",
      ".pf1n-table",
      ".pf1n-select-wrap",
      ".pf1n-disclosure",
      ".pf1n-banner",
      ".pf1n-empty-state",
      ".pf1n-list-truncation",
      ".pf1n-labeled-value",
      ".pf1n-media-frame",
      ".pf1n-media-monogram",
      ".pf1n-stepper-rail",
      ".pf1n-stepper-item",
      ".pf1n-catalog-picker",
      ".pf1n-input--num-sm",
      ".pf1n-next-card",
      ".pf1n-bench-matrix",
      ".pf1n-bench-exempt",
      ".pf1n-bench-stat-name",
      ".pf1n-bench-stat-rel",
      ".pf1n-bench-value",
      ".pf1n-bench-band",
      ".pf1n-bench-targets",
      ".pf1n-bench-context",
      ".pf1n-bench-note",
    ];
    for (const cls of requiredClasses) {
      expect(css, `primitives.css missing required primitive ${cls}`).toContain(cls);
    }

    // Never turn table cells into flex items
    for (const block of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = block[1]!.trim();
      const body = block[2]!;
      if (/\b(?:th|td)\b/.test(selector)) {
        expect(body, `primitives.css must not set display: flex on table cell selector: ${selector}`)
          .not.toMatch(/\bdisplay\s*:\s*(?:inline-)?flex\b/i);
      }
    }

    // Accessibility and motion rules
    expect(css).toContain(":focus-visible");
    expect(css).toMatch(/@media\s*\(\s*hover\s*:\s*hover\s*\)\s*and\s*\(\s*pointer\s*:\s*fine\s*\)/);
    expect(css).toMatch(/@container\s*\(/);
    const reducedMotion = extractReducedMotionBlock(css);
    expect(reducedMotion, "missing @media (prefers-reduced-motion: reduce) in primitives.css").not.toBe("");
    expect(reducedMotion).toMatch(/\banimation\s*:\s*none\b/);
    expect(reducedMotion).toMatch(/\btransition\s*:\s*none\b/);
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

  it("enforces strict token purity and accessibility rules across ALL of css/next/builder.css and css/next/inspector.css", () => {
    const cssIndex = fs.readFileSync(CSS_INDEX_PATH, "utf8");
    expect(cssIndex).toContain('@import "builder.css" layer(pf1n.surfaces);');
    expect(cssIndex).toContain('@import "inspector.css" layer(pf1n.surfaces);');

    const inspectorCssPath = path.join(ROOT, "css/next/inspector.css");
    for (const [cssPath, forbiddenDialect] of [
      [BUILDER_CSS_PATH, "--pf1b-"],
      [inspectorCssPath, "--pf1-insp-"],
    ] as const) {
      const raw = fs.readFileSync(cssPath, "utf8");
      const css = stripCssComments(raw);
      const rel = path.relative(ROOT, cssPath);

      expect(css, `${rel} must not declare nested @layer pf1n.surfaces`).not.toMatch(/@layer\s+pf1n\.surfaces\b/);
      expect(css, `${rel} must not contain local token dialect ${forbiddenDialect}`).not.toContain(forbiddenDialect);
      expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], `${rel} contains raw hex color`).toEqual([]);
      expect(css.match(/\brgba?\s*\(/gi) ?? [], `${rel} contains raw rgb()/rgba()`).toEqual([]);
      expect(css.match(/\bhsla?\s*\(/gi) ?? [], `${rel} contains raw hsl()/hsla()`).toEqual([]);
      expect(css.match(/999px/gi) ?? [], `${rel} contains forbidden 999px pill radius`).toEqual([]);
      expect(css.match(/transition\s*:\s*all\b/gi) ?? [], `${rel} contains forbidden transition: all`).toEqual([]);
      expect(css.match(/\bopacity\s*:\s*0?\.\d+/gi) ?? [], `${rel} contains opacity < 1`).toEqual([]);

      const fontSizes = [...css.matchAll(/font-size\s*:\s*([^;]+);/gi)].map((m) => m[1]!.trim());
      for (const fsVal of fontSizes) {
        expect(fsVal, `${rel} invalid font-size: ${fsVal}`).toMatch(
          /^var\(--pf1n-fs-(?:xs|sm|base|md|lg|xl)\)$/,
        );
      }

      expect(css).toMatch(/@media\s*\(\s*hover\s*:\s*hover\s*\)\s*and\s*\(\s*pointer\s*:\s*fine\s*\)/);
      expect(css).toContain(":focus-visible");
      const reducedMotion = extractReducedMotionBlock(css);
      expect(reducedMotion, `missing @media (prefers-reduced-motion: reduce) in ${rel}`).not.toBe("");
      expect(reducedMotion).toMatch(/\banimation\s*:\s*none\b/);
      expect(reducedMotion).toMatch(/\btransition\s*:\s*none\b/);
    }

    const builderCss = stripCssComments(fs.readFileSync(BUILDER_CSS_PATH, "utf8"));
    expect(builderCss).toMatch(/@container\s*\(/);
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
    expect(fs.readFileSync(CSS_INDEX_PATH, "utf8")).toContain('@import "subsystems-hub.css"');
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

  it("passes the full-corpus static design idiom guard with 0 violations and catches injected violations", () => {
    const report = runDesignIdiomChecks(ROOT);
    expect(report.counts.cssFiles).toBeGreaterThanOrEqual(24);
    expect(report.counts.hbsFiles).toBeGreaterThanOrEqual(32);
    expect(report.counts.mjsFiles).toBeGreaterThanOrEqual(15);
    expect(report.counts.toolWindowFiles).toBeGreaterThanOrEqual(9);
    expect(report.counts.staticActions).toBeGreaterThanOrEqual(167);
    expect(
      report.violations,
      report.violations.map((v) => `[${v.rule}] ${v.file}:${v.line} — ${v.message}`).join("\n"),
    ).toEqual([]);

    // Negative boundary test: verify the guard fails closed on injected antipatterns.
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pf1n-idiom-guard-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, "css/next"), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, "public/templates/ux-next"), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, "module/applications/ux-next"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "css/pf1.css"),
        "@layer pf1n.reset;\n",
      );
      fs.writeFileSync(
        path.join(tmpRoot, "css/next/_index.css"),
        '@import "bad.css" layer(pf1n.surfaces);\n',
      );
      fs.writeFileSync(
        path.join(tmpRoot, "css/next/bad.css"),
        [
          "@layer pf1n.surfaces {",
          "  .x { --pf1b-bg: #ff00aa; color: oklch(0.6 0.2 250); font-size: 10px; border-radius: 999px; opacity: 0.5; transition: all 1s; }",
          "}",
          "td { display: flex; }",
          ":where(.pf1alt.sheet, .pf1alt.app) :where(span, .attribute-value) { color: var(--pf1n-ink); }",
        ].join("\n"),
      );
      fs.writeFileSync(
        path.join(tmpRoot, "public/templates/ux-next/bad.hbs"),
        "<button style=\"color: red\" title=\"raw\" data-action='ghostAction'>{{{unsafeHtml}}} legacyBackup</button>",
      );
      fs.writeFileSync(
        path.join(tmpRoot, "module/applications/ux-next/bad-app.mjs"),
        'export const X = { classes: ["app", "pf1alt"] };',
      );

      const neg = runDesignIdiomChecks(tmpRoot);
      const rules = new Set(neg.violations.map((v) => v.rule));
      expect(rules).toContain("cascade-layers");
      expect(rules).toContain("app-local-tokens");
      expect(rules).toContain("literal-color");
      expect(rules).toContain("typography-floor");
      expect(rules).toContain("banned-idiom");
      expect(rules).toContain("inline-color-hijack");
      expect(rules).toContain("tool-window-classes");
      expect(rules).toContain("template-hygiene");
      expect(rules).toContain("dead-data-action");

      // Also verify nested container-wide `span { color: ... }` is caught, while `color: inherit` passes.
      fs.writeFileSync(
        path.join(tmpRoot, "css/next/bad.css"),
        [
          ".pf1alt.sheet {",
          "  span { color: var(--pf1n-ink); }",
          "}",
        ].join("\n"),
      );
      const nestedNeg = runDesignIdiomChecks(tmpRoot);
      expect(nestedNeg.violations.some((v) => v.rule === "inline-color-hijack")).toBe(true);

      fs.writeFileSync(
        path.join(tmpRoot, "css/next/bad.css"),
        [
          ".pf1alt.sheet .pf1-next-chip--full :is(span, i) { color: inherit; }",
          ".pf1alt.sheet .pf1-next-chip--full .pf1-next-combined-routine-label { color: var(--pf1n-primary-ink); }",
        ].join("\n"),
      );
      const inheritOk = runDesignIdiomChecks(tmpRoot);
      expect(inheritOk.violations.filter((v) => v.rule === "inline-color-hijack")).toEqual([]);
    }
    finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("preserves primary-ink inheritance and wrapping on combined routine chips in strikes.css and pf1-alt-sheet.css", () => {
    const altCss = stripCssComments(fs.readFileSync(path.join(ROOT, "css/alt-sheet/pf1-alt-sheet.css"), "utf8"));
    expect(altCss).not.toMatch(/:where\(\.pf1alt\.sheet,\s*\.pf1alt\.app\)\s*:where\(\s*span\b/);

    const strikesCss = stripCssComments(fs.readFileSync(path.join(ROOT, "css/next/strikes.css"), "utf8"));
    expect(strikesCss).toContain(".pf1-next-combined-routine-bar");
    expect(strikesCss).toContain(".pf1-next-combined-routine-btn");
    expect(strikesCss).toContain(".pf1-next-combined-routine-label");
    expect(strikesCss).toContain(".pf1-next-combined-routine-preview");
    expect(strikesCss).toContain(".pf1-next-chip--full :is(span, i)");
  });
});
