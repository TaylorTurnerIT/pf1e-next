import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BENCHPRESSING_MATRIX_TEMPLATE,
  UNIFIED_BENCHMARK_ROLES,
  containsRawDeveloperLeak,
  formatActorMonogram,
  formatLocalTime,
  formatSchoolName,
  formatTableChainNames,
  getRoleDisplayLabel,
  humanizeSlug,
  normalizeBenchmarkRole,
  paginateItems,
  stripFoundryDocIds,
  toBuilderRole,
  toInspectorRole,
} from "../../module/ux-next/formatters";
import * as uxNextIndex from "../../module/ux-next/index";
import { BENCHPRESSING_ROLES } from "../../module/engine/benchpressing-advisor";
import { INSPECTOR_PRIMARY_ROLES } from "../../module/ux-next/apps/build-inspector";

const ROOT = process.cwd();
const BENCH_PARTIAL_PATH = path.join(
  ROOT,
  "public/templates/ux-next/parts/benchpressing-matrix.hbs",
);
const TEMPLATE_LOADER_PATH = path.join(ROOT, "module/utils/handlebars/templates.mjs");

/**
 * Minimal pure-TS Handlebars subset compiler/renderer verifying balanced blocks
 * and rendered HTML output for `benchpressing-matrix.hbs` without requiring
 * the external `handlebars` package (which is provided at runtime by Foundry).
 */
function renderHandlebarsSubset(
  template: string,
  rootContext: Record<string, unknown>,
): string {
  const withoutComments = template
    .replaceAll(/\{\{!--[\s\S]*?--\}\}/g, "")
    .replaceAll(/\{\{![\s\S]*?\}\}/g, "");

  const resolvePath = (
    rawPath: string,
    ctx: Record<string, unknown>,
    parentCtx: Record<string, unknown> | null,
    meta: { first: boolean },
  ): unknown => {
    if (rawPath === "@first") return meta.first;
    if (rawPath === "this") return ctx;
    if (rawPath.startsWith("../")) {
      return parentCtx ? resolvePath(rawPath.slice(3), parentCtx, null, meta) : undefined;
    }
    return rawPath.split(".").reduce<unknown>((acc, key) => {
      if (acc && typeof acc === "object" && key in (acc as Record<string, unknown>)) {
        return (acc as Record<string, unknown>)[key];
      }
      return undefined;
    }, ctx);
  };

  const isTruthy = (val: unknown): boolean => {
    if (Array.isArray(val)) return val.length > 0;
    return Boolean(val);
  };

  const escapeHtml = (val: unknown): string =>
    String(val ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const evalBlock = (
    src: string,
    ctx: Record<string, unknown>,
    parentCtx: Record<string, unknown> | null,
    meta: { first: boolean },
  ): string => {
    let out = "";
    let i = 0;

    while (i < src.length) {
      const openIdx = src.indexOf("{{", i);
      if (openIdx === -1) {
        out += src.slice(i);
        break;
      }
      out += src.slice(i, openIdx);
      const closeIdx = src.indexOf("}}", openIdx + 2);
      if (closeIdx === -1) throw new Error(`Unclosed Handlebars tag near: ${src.slice(openIdx, openIdx + 40)}`);
      const expr = src.slice(openIdx + 2, closeIdx).trim();
      i = closeIdx + 2;

      if (expr.startsWith("#if ") || expr.startsWith("#unless ") || expr.startsWith("#each ")) {
        const spaceIdx = expr.indexOf(" ");
        const kind = expr.slice(1, spaceIdx);
        const target = expr.slice(spaceIdx + 1).trim();
        const closeTag = `{{/${kind}}}`;

        let depth = 1;
        let scan = i;
        let elseIdx = -1;
        while (scan < src.length && depth > 0) {
          const nextOpen = src.indexOf("{{", scan);
          if (nextOpen === -1) break;
          const nextClose = src.indexOf("}}", nextOpen + 2);
          if (nextClose === -1) break;
          const token = src.slice(nextOpen + 2, nextClose).trim();
          if (token.startsWith(`#${kind} `)) depth += 1;
          else if (token === `/${kind}`) {
            depth -= 1;
            if (depth === 0) {
              const body = src.slice(i, nextOpen);
              const truthyPart = elseIdx === -1 ? body : src.slice(i, elseIdx);
              const falsyPart = elseIdx === -1 ? "" : src.slice(elseIdx + "{{else}}".length, nextOpen);
              const value = resolvePath(target, ctx, parentCtx, meta);

              if (kind === "if") {
                out += isTruthy(value)
                  ? evalBlock(truthyPart, ctx, parentCtx, meta)
                  : evalBlock(falsyPart, ctx, parentCtx, meta);
              }
              else if (kind === "unless") {
                out += !isTruthy(value)
                  ? evalBlock(truthyPart, ctx, parentCtx, meta)
                  : evalBlock(falsyPart, ctx, parentCtx, meta);
              }
              else if (Array.isArray(value)) {
                value.forEach((item, idx) => {
                  const itemCtx =
                    item && typeof item === "object"
                      ? (item as Record<string, unknown>)
                      : (item as unknown as Record<string, unknown>);
                  out += evalBlock(body, itemCtx, ctx, { first: idx === 0 });
                });
              }

              i = nextClose + 2;
              break;
            }
          }
          else if (token === "else" && depth === 1) {
            elseIdx = nextOpen;
          }
          scan = nextClose + 2;
        }
        if (depth !== 0) throw new Error(`Missing closing tag ${closeTag}`);
      }
      else {
        const value = resolvePath(expr, ctx, parentCtx, meta);
        out += escapeHtml(value);
      }
    }

    return out;
  };

  return evalBlock(withoutComments, rootContext, null, { first: true });
}

describe("Phase 2B: Display Formatters, Unified Role Registry & Bench-Pressing Partial", () => {
  it("re-exports formatters from module/ux-next/index.ts", () => {
    expect(uxNextIndex.humanizeSlug).toBe(humanizeSlug);
    expect(uxNextIndex.UNIFIED_BENCHMARK_ROLES).toBe(UNIFIED_BENCHMARK_ROLES);
    expect(uxNextIndex.BENCHPRESSING_MATRIX_TEMPLATE).toBe(BENCHPRESSING_MATRIX_TEMPLATE);
  });

  describe("humanizeSlug", () => {
    it("formats snake_case, kebab-case, camelCase, colon-prefixed IDs, and preserves acronyms", () => {
      expect(humanizeSlug("bonus_feat")).toBe("Bonus Feat");
      expect(humanizeSlug("low-light-vision")).toBe("Low-Light Vision");
      expect(humanizeSlug("skilled")).toBe("Skilled");
      expect(humanizeSlug("legacyBackup")).toBe("Legacy Backup");
      expect(humanizeSlug("feat:two-weapon-fighting")).toBe("Two-Weapon Fighting");
      expect(humanizeSlug("base_ac_and_bab")).toBe("Base AC and BAB");
      expect(humanizeSlug("hp_cmb_cmd_sr_dr_dc")).toBe("HP CMB CMD SR DR DC");
      expect(humanizeSlug("eitr_combat_rules")).toBe("EitR Combat Rules");
      expect(humanizeSlug("spell_of_the_magus")).toBe("Spell of the Magus");
      expect(humanizeSlug("")).toBe("");
      expect(humanizeSlug("   ")).toBe("");
      expect(humanizeSlug(null)).toBe("");
      expect(humanizeSlug(undefined)).toBe("");
    });
  });

  describe("formatSchoolName", () => {
    it("maps all 9 PF1e spell school codes and falls back to humanizeSlug", () => {
      expect(formatSchoolName("abj")).toBe("Abjuration");
      expect(formatSchoolName("con")).toBe("Conjuration");
      expect(formatSchoolName("div")).toBe("Divination");
      expect(formatSchoolName("enc")).toBe("Enchantment");
      expect(formatSchoolName("evo")).toBe("Evocation");
      expect(formatSchoolName("ill")).toBe("Illusion");
      expect(formatSchoolName("nec")).toBe("Necromancy");
      expect(formatSchoolName("TRS")).toBe("Transmutation");
      expect(formatSchoolName(" uni ")).toBe("Universal");
      expect(formatSchoolName("evocation")).toBe("Evocation");
      expect(formatSchoolName("shadow_magic")).toBe("Shadow Magic");
      expect(formatSchoolName("")).toBe("");
      expect(formatSchoolName(null)).toBe("");
    });
  });

  describe("stripFoundryDocIds & formatTableChainNames", () => {
    it("strips 16-char alphanumeric Foundry IDs without mangling 16-letter English words", () => {
      expect(stripFoundryDocIds("Longsword (y7aKlmUJ8DQV1UaB)")).toBe("Longsword");
      expect(stripFoundryDocIds("Power Attack [a1B2c3D4e5F6g7H8]")).toBe("Power Attack");
      expect(stripFoundryDocIds("y7aKlmUJ8DQV1UaB")).toBe("");
      expect(stripFoundryDocIds("Buff (AbCdEfGhIjKlMnOp)")).toBe("Buff");
      expect(stripFoundryDocIds("Item a1b2c3d4e5f6g7h8 active")).toBe("Item active");

      // Ordinary 16-letter English words and PascalCase compounds MUST remain intact!
      expect("characterization").toHaveLength(16);
      expect("misunderstanding").toHaveLength(16);
      expect("unconstitutional").toHaveLength(16);
      expect("CharacterBuilder").toHaveLength(16);
      expect("PrestigiousSpell").toHaveLength(16);
      expect("PowerAttackBonus").toHaveLength(16);
      expect(stripFoundryDocIds("A characterization of misunderstanding")).toBe(
        "A characterization of misunderstanding",
      );
      expect(stripFoundryDocIds("(Characterization)")).toBe("(Characterization)");
      expect(stripFoundryDocIds("CharacterBuilder")).toBe("CharacterBuilder");
      expect(stripFoundryDocIds("(CharacterBuilder)")).toBe("(CharacterBuilder)");
      expect(stripFoundryDocIds("PrestigiousSpell")).toBe("PrestigiousSpell");
      expect(stripFoundryDocIds("(PrestigiousSpell)")).toBe("(PrestigiousSpell)");
      expect(stripFoundryDocIds("(PowerAttackBonus)")).toBe("(PowerAttackBonus)");
      expect(stripFoundryDocIds("UNCONSTITUTIONAL")).toBe("UNCONSTITUTIONAL");

      // Mismatched delimiters must NOT match as a paired wrapper
      expect(stripFoundryDocIds("Item (AbCdEfGhIjKlMnOp]")).toBe("Item (AbCdEfGhIjKlMnOp]");
      expect(stripFoundryDocIds("Item (a1B2c3D4e5F6g7H8]")).toBe("Item (]");
      expect(stripFoundryDocIds("")).toBe("");
      expect(stripFoundryDocIds(null)).toBe("");
    });

    it("cleans chain labels and separator spacing", () => {
      expect(
        formatTableChainNames("Shield Wall (y7aKlmUJ8DQV1UaB) -> Bastion (1a2B3c4D5e6F7g8H)"),
      ).toBe("Shield Wall -> Bastion");
      expect(
        formatTableChainNames("First (y7aKlmUJ8DQV1UaB)→Second (a1B2c3D4e5F6g7H8)"),
      ).toBe("First → Second");
      expect(formatTableChainNames("Shield Wall -> (1a2B3c4D5e6F7g8H)")).toBe("Shield Wall");
      expect(formatTableChainNames("(y7aKlmUJ8DQV1UaB) -> Bastion")).toBe("Bastion");
      expect(formatTableChainNames("-2 Penalty")).toBe("-2 Penalty");
      expect(formatTableChainNames("One, , Two (y7aKlmUJ8DQV1UaB), ")).toBe("One, Two");
      expect(formatTableChainNames(undefined)).toBe("");
    });
  });

  describe("formatLocalTime", () => {
    it("formats ISO timestamps, epoch ms, Dates, and bare times via Intl.DateTimeFormat without seconds", () => {
      const utcFormatted = formatLocalTime("2026-12-24T21:20:22Z", {
        hour12: false,
        locale: "en-US",
        timeZone: "UTC",
      });
      expect(utcFormatted).toBe("21:20");

      const estFormatted = formatLocalTime("2026-12-24T21:20:22Z", {
        hour12: true,
        locale: "en-US",
        timeZone: "America/New_York",
      });
      expect(estFormatted).toBe("4:20 PM");

      const fromDate = formatLocalTime(new Date("2026-12-24T21:20:22Z"), {
        hour12: false,
        locale: "en-US",
        timeZone: "UTC",
      });
      expect(fromDate).toBe("21:20");

      const fromEpoch = formatLocalTime(Date.UTC(2026, 11, 24, 21, 20, 22), {
        hour12: false,
        locale: "en-US",
        timeZone: "UTC",
      });
      expect(fromEpoch).toBe("21:20");

      const fromBare = formatLocalTime("21:20:22", { hour12: false, locale: "en-US" });
      expect(fromBare).toMatch(/^\d{1,2}:\d{2}$/);
      expect(fromBare).not.toContain(":22");

      expect(formatLocalTime("not-a-timestamp")).toBe("");
      expect(formatLocalTime(Number.NaN)).toBe("");
      expect(formatLocalTime(new Date("invalid"))).toBe("");
      expect(formatLocalTime("29:99:00")).toBe("");
      expect(formatLocalTime(null)).toBe("");
      expect(formatLocalTime("")).toBe("");
    });
  });

  describe("formatActorMonogram", () => {
    it("computes crisp 1-2 character monograms and detects placeholder SVG portraits", () => {
      expect(formatActorMonogram("Valerius Voss", "icons/svg/mystery-man.svg")).toEqual({
        monogram: "VV",
        isPlaceholderImg: true,
      });
      expect(formatActorMonogram("Redcap", "icons/svg/item-bag.svg")).toEqual({
        monogram: "RE",
        isPlaceholderImg: true,
      });
      expect(formatActorMonogram("Valerius Voss", "portraits/valerius.webp")).toEqual({
        monogram: "VV",
        isPlaceholderImg: false,
      });
      expect(formatActorMonogram("Seelah", "")).toEqual({
        monogram: "SE",
        isPlaceholderImg: true,
      });
      expect(formatActorMonogram("X", null)).toEqual({
        monogram: "X",
        isPlaceholderImg: true,
      });
      expect(formatActorMonogram("   ", "tokens/hero.png")).toEqual({
        monogram: "?",
        isPlaceholderImg: false,
      });
      expect(formatActorMonogram("Sir Galahad of Absalom", "icons/svg/mystery-man-black.svg")).toEqual({
        monogram: "SG",
        isPlaceholderImg: true,
      });
    });
  });

  describe("UNIFIED_BENCHMARK_ROLES", () => {
    it("covers every Builder role (7) and every Inspector primary role (5) cleanly", () => {
      expect(UNIFIED_BENCHMARK_ROLES).toHaveLength(7);

      const builderIds = new Set(UNIFIED_BENCHMARK_ROLES.map((r) => r.builderRole));
      for (const role of BENCHPRESSING_ROLES) {
        expect(builderIds.has(role)).toBe(true);
      }

      const inspectorIds = new Set(UNIFIED_BENCHMARK_ROLES.map((r) => r.inspectorRole));
      for (const role of INSPECTOR_PRIMARY_ROLES) {
        expect(inspectorIds.has(role)).toBe(true);
      }

      const primaryInspectorRows = UNIFIED_BENCHMARK_ROLES.filter((r) => r.isPrimaryInspectorRole);
      expect(primaryInspectorRows).toHaveLength(5);
    });

    it("normalizes aliases across casing/separators and fails closed on unknown strings", () => {
      expect(normalizeBenchmarkRole("melee_martial")).toBe("frontliner");
      expect(normalizeBenchmarkRole("melee-martial")).toBe("frontliner");
      expect(normalizeBenchmarkRole("Melee Martial")).toBe("frontliner");
      expect(normalizeBenchmarkRole("meleeMartial")).toBe("frontliner");
      expect(normalizeBenchmarkRole("primary_caster")).toBe("controller");
      expect(normalizeBenchmarkRole("primary-caster")).toBe("controller");
      expect(normalizeBenchmarkRole("skill_support")).toBe("support");
      expect(normalizeBenchmarkRole("Skill / Support")).toBe("support");
      expect(normalizeBenchmarkRole("tank")).toBe("tank");
      expect(normalizeBenchmarkRole("flanker")).toBe("flanker");
      expect(normalizeBenchmarkRole("ranged_martial")).toBe("ranged");
      expect(normalizeBenchmarkRole("gish")).toBe("gish");

      expect(toInspectorRole("frontliner")).toBe("melee-martial");
      expect(toInspectorRole("tank")).toBe("melee-martial");
      expect(toInspectorRole("flanker")).toBe("melee-martial");
      expect(toInspectorRole("ranged")).toBe("ranged-martial");
      expect(toInspectorRole("controller")).toBe("primary-caster");
      expect(toInspectorRole("support")).toBe("skill-support");
      expect(toBuilderRole("primary-caster")).toBe("controller");
      expect(toBuilderRole("ranged-martial")).toBe("ranged");

      expect(getRoleDisplayLabel("frontliner", "builder")).toBe("Frontliner");
      expect(getRoleDisplayLabel("frontliner", "inspector")).toBe("Melee Martial");
      expect(getRoleDisplayLabel("support", "inspector")).toBe("Skill / Support");
      expect(getRoleDisplayLabel("unknown_role")).toBe("Unknown Role");

      // Fail closed on unknown input
      expect(normalizeBenchmarkRole("banana_mage")).toBeNull();
      expect(normalizeBenchmarkRole("")).toBeNull();
      expect(normalizeBenchmarkRole(null)).toBeNull();
      expect(toInspectorRole("nonexistent")).toBeNull();
      expect(toBuilderRole("nonexistent")).toBeNull();
    });
  });

  describe("containsRawDeveloperLeak", () => {
    it("catches developer tokens, snake_case identifiers, and Foundry IDs without false positives on English words", () => {
      expect(
        containsRawDeveloperLeak(
          "Source: original_book_verified · legacyBackup · CHARACTER FLAG · bonus_feat (y7aKlmUJ8DQV1UaB)",
        ),
      ).toEqual(
        expect.arrayContaining([
          "original_book_verified",
          "legacyBackup",
          "CHARACTER FLAG",
          "bonus_feat",
          "y7aKlmUJ8DQV1UaB",
        ]),
      );

      expect(
        containsRawDeveloperLeak(
          "Valerius Voss — Level 12 Frontliner. A characterization of misunderstanding.",
        ),
      ).toEqual([]);
      expect(containsRawDeveloperLeak("")).toEqual([]);
      expect(containsRawDeveloperLeak(null)).toEqual([]);
    });
  });

  describe("benchpressing-matrix.hbs shared partial", () => {
    it("is registered in module/utils/handlebars/templates.mjs and obeys strict template hygiene", () => {
      expect(BENCHPRESSING_MATRIX_TEMPLATE).toBe(
        "systems/pf1-next/templates/ux-next/parts/benchpressing-matrix.hbs",
      );
      expect(fs.existsSync(BENCH_PARTIAL_PATH)).toBe(true);

      const loaderSource = fs.readFileSync(TEMPLATE_LOADER_PATH, "utf8");
      expect(loaderSource).toContain(BENCHPRESSING_MATRIX_TEMPLATE);

      const raw = fs.readFileSync(BENCH_PARTIAL_PATH, "utf8");
      const stripped = raw
        .replaceAll(/\{\{!--[\s\S]*?--\}\}/g, "")
        .replaceAll(/\{\{![\s\S]*?\}\}/g, "");

      expect(stripped).not.toMatch(/\bstyle\s*=/i);
      expect(stripped).not.toMatch(/\btitle\s*=/i);
      expect(stripped).not.toContain("{{{");
      expect(stripped).toContain('class="pf1n-table pf1n-bench-matrix"');
      expect(stripped).toContain("pf1n-bench-dot");
      expect(stripped).toContain("pf1n-bench-grade");
      expect(stripped).toContain("data-tooltip=");
    });

    it("renders both Inspector-style (with context + O/G/B parts) and Builder-style (targetSummary) rows cleanly", () => {
      const template = fs.readFileSync(BENCH_PARTIAL_PATH, "utf8");

      const inspectorHtml = renderHandlebarsSubset(template, {
        ariaLabel: "Role-Aware Benchmarks",
        showContext: true,
        inspectorRoleLabel: "Melee Martial",
        hasExemptMetrics: true,
        exemptMetricLabels: ["Spell Save DC"],
        metricRows: [
          {
            metric: "attack_bonus",
            label: "Attack Bonus",
            relevanceLabel: "Primary",
            formattedValue: "+21",
            grade: "GREEN",
            gradeClass: "is-green",
            gradeLabel: "Green",
            targetOrangeLabel: "+16",
            targetGreenLabel: "+19",
            targetBlueLabel: "+23",
            bestiaryMedianLabel: "+18",
            probabilitySummary: "65% hit vs median",
            note: "",
          },
          {
            metric: "will",
            label: "Will",
            relevanceLabel: "Core Defense",
            formattedValue: "+9",
            grade: "RED",
            gradeClass: "is-red",
            gradeLabel: "Red",
            targetOrangeLabel: "+11",
            targetGreenLabel: "+14",
            targetBlueLabel: "+17",
            bestiaryMedianLabel: "+13",
            probabilitySummary: "60% fail vs CR 12",
            note: "Below floor",
          },
        ],
      });

      expect(inspectorHtml).toContain('<table class="pf1n-table pf1n-bench-matrix" aria-label="Role-Aware Benchmarks">');
      expect(inspectorHtml).toContain('<th scope="col" class="is-num">Value</th>');
      expect(inspectorHtml).toContain('<th scope="col">Context</th>');
      expect(inspectorHtml).toContain('<th scope="row" class="pf1n-bench-stat">');
      expect(inspectorHtml).toContain('data-tooltip="Bestiary median: +18"');
      expect(inspectorHtml).toContain("+16 / +19 / +23");
      expect(inspectorHtml).toContain("65% hit vs median");
      expect(inspectorHtml).toContain("Exempt for Melee Martial:");
      expect(inspectorHtml).toContain("Spell Save DC");
      expect(inspectorHtml).toContain("pf1n-bench-dot is-green");
      expect(inspectorHtml).not.toMatch(/\bstyle\s*=/i);
      expect(inspectorHtml).not.toMatch(/\btitle\s*=/i);

      const builderHtml = renderHandlebarsSubset(template, {
        showContext: false,
        roleLabel: "Frontliner",
        hasExemptMetrics: false,
        exemptMetricLabels: [],
        metricRows: [
          {
            metric: "ac",
            label: "Armor Class",
            relevanceLabel: "Core Defense",
            formattedValue: "28",
            grade: "BLUE",
            gradeClass: "is-blue",
            gradeLabel: "Blue",
            targetSummary: "24 / 26 / 28",
            bestiaryMedianLabel: "Bestiary median 28 (n = 3658)",
            bestiaryMedianTooltip: "Bestiary median 28 (n = 3658)",
          },
        ],
      });

      expect(builderHtml).toContain("24 / 26 / 28");
      expect(builderHtml).toContain('data-tooltip="Bestiary median 28 (n = 3658)"');
      expect(builderHtml).not.toContain("Bestiary median: Bestiary median");
      expect(builderHtml).not.toContain('<th scope="col">Context</th>');
      expect(builderHtml).not.toContain("Exempt for");
      expect(builderHtml).toContain("pf1n-bench-dot is-blue");
    });
  });

  describe("paginateItems", () => {
    it("clamps pages cleanly and computes exact zero-scroll range metadata", () => {
      const sample = Array.from({ length: 25 }, (_, i) => `item-${i + 1}`);
      const p1 = paginateItems(sample, 1, 10, "tables");
      expect(p1.page).toBe(1);
      expect(p1.totalPages).toBe(3);
      expect(p1.items).toHaveLength(10);
      expect(p1.hasPrev).toBe(false);
      expect(p1.hasNext).toBe(true);
      expect(p1.showPager).toBe(true);
      expect(p1.rangeLabel).toBe("Page 1 / 3 · 1–10 of 25 tables");

      const p3 = paginateItems(sample, 99, 10, "tables");
      expect(p3.page).toBe(3);
      expect(p3.items).toHaveLength(5);
      expect(p3.hasPrev).toBe(true);
      expect(p3.hasNext).toBe(false);
      expect(p3.rangeLabel).toBe("Page 3 / 3 · 21–25 of 25 tables");

      const single = paginateItems(sample.slice(0, 4), 0, 10, "forms");
      expect(single.page).toBe(1);
      expect(single.showPager).toBe(false);
      expect(single.rangeLabel).toBe("4 forms");

      const empty = paginateItems([], 2, 10, "feats");
      expect(empty.page).toBe(1);
      expect(empty.totalPages).toBe(1);
      expect(empty.items).toEqual([]);
      expect(empty.rangeLabel).toBe("0 feats");
    });
  });
});
