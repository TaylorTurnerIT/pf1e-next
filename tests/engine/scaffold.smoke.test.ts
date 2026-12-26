import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assertFuzz } from "../fuzz/_fuzz-config";

import {
  ABILITY_KEYS,
  DEFAULT_PROVENANCE,
  PF1_BONUS_TYPE_RANK,
  PF1_BONUS_TYPES,
  PF1_CANONICAL_BONUS_TYPES,
  PF1_RULE_ELEMENT_KEYS,
  PF1_STACKING_BONUS_TYPES,
  PF1E_NEXT_ENGINE_VERSION,
  PF1E_NEXT_MIGRATION_SCHEMA_VERSION,
  PF1E_NEXT_SYSTEM_ID,
  SAVE_KEYS,
  SPECIFICITY_TIER_ORDER,
  SpecificityTier,
  createRuleCitation,
  type PF1BonusType,
} from "../../module/engine/index";
import {
  PIPELINE_STAGES,
  RULE_ELEMENT_DESCRIPTORS,
  createRuleElementRegistry,
} from "../../module/rules/index";
import { COMBAT_NEXT_STATUS } from "../../module/combat-next/index";
import { UX_NEXT_STATUS } from "../../module/ux-next/index";
import {
  COMPAT_SEAM_STATUS,
  LEGACY_SYSTEM_ID,
  NEXT_SYSTEM_ID,
} from "../../module/compat/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

describe("PF1e-Next Wave 0A Scaffold Smoke Tests", () => {
  it("defines all 23 canonical PF1e bonus types plus penalty with injective ranks", () => {
    const expectedCanonical: readonly string[] = [
      "dodge",
      "untyped",
      "circumstance",
      "racial",
      "enhancement",
      "armorEnhancement",
      "shieldEnhancement",
      "naturalArmorEnhancement",
      "deflection",
      "naturalArmor",
      "armor",
      "shield",
      "resistance",
      "morale",
      "luck",
      "sacred",
      "profane",
      "insight",
      "competence",
      "alchemical",
      "size",
      "trait",
      "inherent",
    ];

    expect(PF1_CANONICAL_BONUS_TYPES).toHaveLength(23);
    expect(new Set(PF1_CANONICAL_BONUS_TYPES)).toEqual(new Set(expectedCanonical));

    expect(PF1_BONUS_TYPES).toHaveLength(24);
    expect(new Set(PF1_BONUS_TYPES).size).toBe(24);
    expect(PF1_BONUS_TYPES).toContain("penalty");

    expect(PF1_STACKING_BONUS_TYPES).toEqual(["dodge", "untyped", "circumstance", "racial"]);

    const rankValues = PF1_BONUS_TYPES.map((type) => PF1_BONUS_TYPE_RANK[type]);
    expect(new Set(rankValues).size).toBe(24);
    expect(PF1_BONUS_TYPE_RANK.dodge).toBe(0);
    expect(PF1_BONUS_TYPE_RANK.inherent).toBe(22);
    expect(PF1_BONUS_TYPE_RANK.penalty).toBe(23);

    const bonusTypeArb = fc.constantFrom<PF1BonusType>(...PF1_BONUS_TYPES);
    assertFuzz(
      fc.property(bonusTypeArb, bonusTypeArb, (a, b) => {
        if (a === b) {
          expect(PF1_BONUS_TYPE_RANK[a]).toBe(PF1_BONUS_TYPE_RANK[b]);
        } else {
          expect(PF1_BONUS_TYPE_RANK[a]).not.toBe(PF1_BONUS_TYPE_RANK[b]);
        }
      }),
      { baseRuns: 100, fileHint: "tests/engine/scaffold.smoke.test.ts" },
    );
  });

  it("defines the 7-tier SpecificityTier lattice in strict ascending order", () => {
    expect(SPECIFICITY_TIER_ORDER).toHaveLength(7);
    expect(SpecificityTier.CORE_GENERAL).toBe(0);
    expect(SpecificityTier.SUBSYSTEM_DEFAULT).toBe(1);
    expect(SpecificityTier.CLASS_FEATURE).toBe(2);
    expect(SpecificityTier.ARCHETYPE_OVERRIDE).toBe(3);
    expect(SpecificityTier.FEAT_OR_SPELL_EXCEPTION).toBe(4);
    expect(SpecificityTier.SPECIFIC_ITEM_OR_TRAIT).toBe(5);
    expect(SpecificityTier.EXPLICIT_PROHIBITION_OR_ERRATA).toBe(6);

    for (let i = 1; i < SPECIFICITY_TIER_ORDER.length; i += 1) {
      const prev = SPECIFICITY_TIER_ORDER[i - 1];
      const curr = SPECIFICITY_TIER_ORDER[i];
      expect(prev).toBeDefined();
      expect(curr).toBeDefined();
      expect(curr!).toBeGreaterThan(prev!);
    }
  });

  it("exposes all 14 Rule Element contracts, 5 pipeline stages, and module seams", () => {
    expect(ABILITY_KEYS).toEqual(["str", "dex", "con", "int", "wis", "cha"]);
    expect(SAVE_KEYS).toEqual(["fort", "ref", "will"]);

    expect(PF1_RULE_ELEMENT_KEYS).toHaveLength(14);
    expect(Object.keys(RULE_ELEMENT_DESCRIPTORS)).toHaveLength(14);
    for (const key of PF1_RULE_ELEMENT_KEYS) {
      expect(RULE_ELEMENT_DESCRIPTORS[key].key).toBe(key);
    }

    expect(PIPELINE_STAGES.map((entry) => entry.stage)).toEqual([1, 2, 3, 4, 5]);

    const registry = createRuleElementRegistry();
    expect(registry.keys()).toEqual([]);
    expect(registry.has("FlatModifier")).toBe(false);

    expect(PF1E_NEXT_SYSTEM_ID).toBe("pf1-next");
    expect(PF1E_NEXT_MIGRATION_SCHEMA_VERSION).toBe("12.0.0");
    expect(PF1E_NEXT_ENGINE_VERSION).toBe(PF1E_NEXT_MIGRATION_SCHEMA_VERSION);
    expect(COMBAT_NEXT_STATUS).toBe("phase-1-implemented");
    expect(UX_NEXT_STATUS).toBe("phase-1-implemented");
    expect(COMPAT_SEAM_STATUS).toBe("phase-0a-scaffold");
    expect(LEGACY_SYSTEM_ID).toBe("pf1");
    expect(NEXT_SYSTEM_ID).toBe("pf1-next");
  });

  it("enforces honest original_book_verified=false provenance defaults", () => {
    expect(DEFAULT_PROVENANCE.original_book_verified).toBe(false);
    expect(DEFAULT_PROVENANCE.originalBookVerified).toBe(false);

    const citation = createRuleCitation("Core Rulebook", { page: 208, faqId: "v5748eaic9sgk" });
    expect(citation).toEqual({
      book: "Core Rulebook",
      page: 208,
      faqId: "v5748eaic9sgk",
      originalBookVerified: false,
    });
  });

  it("configures public/system.json with independent pf1-next identity and preserved upstream authors", () => {
    const manifestPath = path.join(REPO_ROOT, "public", "system.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      id: string;
      title: string;
      version: string;
      description: string;
      authors: Array<{ name: string }>;
      media?: Array<{ type: string; thumbnail?: string }>;
      manifest?: string;
      download?: string;
    };

    expect(manifest.id).toBe("pf1-next");
    expect(manifest.title).toBe("Pathfinder 1e Next (PF1e-Next)");
    expect(manifest.version).not.toBe("12.0.0-next.0");
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    expect(manifest.description).toContain("GPL-3.0");
    expect(manifest.description).toContain("OGL v1.0a");

    const authorNames = manifest.authors.map((a) => a.name);
    for (const upstreamAuthor of ["Furyspark", "Noon", "Ethaks", "MKAh"]) {
      expect(authorNames.some((name) => name.includes(upstreamAuthor))).toBe(true);
    }

    const setupMedia = manifest.media?.find((m) => m.type === "setup");
    expect(setupMedia?.thumbnail).toBe("systems/pf1-next/pf1-logo.webp");

    expect(manifest.manifest ?? "").not.toContain("gitlab.com/foundryvtt_pathfinder1e");
    expect(manifest.download ?? "").not.toContain("gitlab.com/foundryvtt_pathfinder1e");
  });

  it("preserves GPL-3.0 LICENSE.txt, OGL.txt, and CREDITS.md intact", () => {
    const license = fs.readFileSync(path.join(REPO_ROOT, "LICENSE.txt"), "utf8");
    const ogl = fs.readFileSync(path.join(REPO_ROOT, "OGL.txt"), "utf8");
    const credits = fs.readFileSync(path.join(REPO_ROOT, "CREDITS.md"), "utf8");

    expect(license).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(license).toContain("Version 3");

    expect(ogl).toContain("OPEN GAME LICENSE Version 1.0a");
    expect(ogl).toContain("COPYRIGHT NOTICE");

    expect(credits.trim().length).toBeGreaterThan(100);
    expect(credits).toContain("Ethaks");
  });

  it("runs module/engine cleanly without Foundry VTT globals", () => {
    expect((globalThis as Record<string, unknown>).game).toBeUndefined();
    expect((globalThis as Record<string, unknown>).foundry).toBeUndefined();
    expect((globalThis as Record<string, unknown>).Hooks).toBeUndefined();
    expect((globalThis as Record<string, unknown>).canvas).toBeUndefined();
  });
});
