import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  PF1_NEXT_FLAG_NAMESPACE,
  PF1_NEXT_SYSTEM_ID,
  exportPF1NextActorToEngineBuild,
  exportPF1NextActorToRoguelikeCreature,
  importEngineBuildToPF1NextActor,
  verifyBridgeRoundTrip,
  type EngineBuildSpec,
} from "../../module/compat/roguelike-bridge";
import {
  createActorPreparationPipeline,
  validateRuleElement,
  type ActorPipelineInput,
} from "../../module/rules/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

const CANDIDATE_BUILD_ROOTS = [
  "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769/builds",
  path.resolve(REPO_ROOT, "../../.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769/builds"),
];

function resolveVerifiedBuildsRoot(): string | null {
  for (const candidate of CANDIDATE_BUILD_ROOTS) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  return null;
}

function loadJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

/* -------------------------------------------------------------------------- */
/*  Graceful Fallback Fixtures (Used Only When Local Builds Folder Absent)    */
/* -------------------------------------------------------------------------- */

const FALLBACK_GNOME_ILLUSIONIST: EngineBuildSpec = {
  schema_version: "1.0.0",
  build_id: "custom_01_gnome_illusionist_tactician",
  name: "Smoke & Shadow Tactician (Gnome Illusionist Wizard 12)",
  category: "player_viable",
  ruleset: "paizo_1pp",
  role: "Tactical Illusionist & Action-Economy Manipulator",
  tags: ["wizard", "illusion", "gnome", "shadow-magic", "controller"],
  summary: "20-point-buy Gnome Wizard 12 Illusionist tactician.",
  level: 12,
  race: "Gnome",
  alignment: "CG",
  class_levels: { "class:wizard": 12 },
  archetypes: [],
  racial_ability_bonuses: { str: -2, con: 2, cha: 2 },
  base_abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 10, cha: 12 },
  level_up_bumps: { level_4: "int", level_8: "int", level_12: "int" },
  gear_ability_bonuses: { int: 4, con: 2 },
  traits: ["Magical Lineage", "Clever Wordplay"],
  feats_by_level: [
    { level: 1, feat: "Effortless Trickery" },
    { level: 3, feat: "Spell Focus" },
    { level: 5, feat: "Shadow Gambit" },
    { level: 5, feat: "Threatening Illusion" },
    { level: 7, feat: "Deceitful" },
    { level: 9, feat: "Conceal Spell" },
    { level: 10, feat: "Solid Shadows" },
    { level: 11, feat: "Fleeting Spell" },
  ],
  skill_ranks: {
    Bluff: 12,
    "Sleight of Hand": 12,
    Stealth: 12,
    Spellcraft: 12,
    "Knowledge (arcana)": 12,
    Disguise: 10,
  },
  items: [
    { name: "Headband of Vast Intelligence +4", slot: "headband", cost_gp: 16000, ability_bonuses: { int: 4 } },
    { name: "Cloak of Resistance +4", slot: "shoulders", cost_gp: 16000 },
    { name: "Ring of Protection +2", slot: "ring", cost_gp: 8000 },
    { name: "Belt of Mighty Constitution +2", slot: "belt", cost_gp: 4000, ability_bonuses: { con: 2 } },
    { name: "Dusty Rose Prism Ioun Stone", slot: "slotless", cost_gp: 5000 },
    { name: "Eyes of the Eagle", slot: "eyes", cost_gp: 2500 },
  ],
  combat_summary: {
    hp: "92 avg",
    ac: "16 base (20 with Mage Armor, 24 with Shield; Touch 16, Flat-Footed 18 with Mage Armor)",
    saves: "Fort +11, Ref +10, Will +12",
    initiative: "+2",
  },
  tactics: ["Action-tax figments and Solid Shadows toolbox."],
  original_book_verified: false,
  verification: {
    ruleset: "paizo_1pp",
    z3_status: "PROVEN_LEGAL",
    lean_kernel_verified: true,
    computed_bab: 6,
    computed_saves: { fort: 4, ref: 4, will: 8 },
    original_book_verified: false,
  },
};

const FALLBACK_FIGHTER_GREATSWORD: EngineBuildSpec = {
  schema_version: "1.0.0",
  build_id: "std_01_fighter_greatsword_2h",
  name: "Greatsword Weapon Master (Fighter 12)",
  category: "player_viable",
  ruleset: "paizo_1pp",
  role: "frontliner",
  tags: ["fighter", "two-handed", "greatsword", "frontliner"],
  level: 12,
  race: "Human",
  alignment: "NG",
  class_levels: { "class:fighter": 12 },
  archetypes: [],
  racial_ability_bonuses: { str: 2 },
  base_abilities: { str: 18, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
  level_up_bumps: { level_4: "str", level_8: "str", level_12: "str" },
  gear_ability_bonuses: { str: 4, con: 4 },
  traits: ["Reactionary", "Indomitable Faith"],
  feats_by_level: [
    { level: 1, feat: "Power Attack" },
    { level: 1, feat: "Weapon Focus" },
    { level: 1, feat: "Improved Initiative" },
    { level: 2, feat: "Furious Focus" },
    { level: 3, feat: "Iron Will" },
    { level: 4, feat: "Weapon Specialization" },
    { level: 5, feat: "Toughness" },
    { level: 8, feat: "Greater Weapon Focus" },
    { level: 9, feat: "Improved Critical" },
    { level: 10, feat: "Critical Focus" },
    { level: 12, feat: "Greater Weapon Specialization" },
  ],
  skill_ranks: { Perception: 12, Intimidate: 12 },
  items: [
    { name: "+3 Greatsword", slot: "weapon", cost_gp: 18350, base_enhancement: 3 },
    { name: "+3 Full Plate", slot: "armor", cost_gp: 10650, base_enhancement: 3, armor_weight: "heavy" },
    { name: "Belt of Physical Might +4 (Str/Con)", slot: "belt", cost_gp: 40000, ability_bonuses: { str: 4, con: 4 } },
    { name: "Boots of Speed", slot: "feet", cost_gp: 12000 },
    { name: "Cloak of Resistance +3", slot: "shoulders", cost_gp: 9000 },
    { name: "Ring of Protection +2", slot: "ring", cost_gp: 8000 },
    { name: "Amulet of Natural Armor +2", slot: "neck", cost_gp: 8000 },
  ],
  combat_routine: {
    action_kind: "full_attack",
    weapon_grip: "2h",
    active_power_attack: true,
    furious_focus_exempt_attacks: 1,
    attack_count: 4,
  },
  combat_summary: {
    hp: "142 avg",
    ac: "28 base / 29 hasted (Touch 14, Flat-Footed 26)",
    saves: "Fort +15, Ref +9, Will +11",
    initiative: "+8",
    attack_line: "+26/+17/+12 PA; 2d6+31 (17-20/x2, +4 confirm)",
  },
  original_book_verified: false,
  verification: {
    ruleset: "paizo_1pp",
    z3_status: "PROVEN_LEGAL",
    lean_kernel_verified: true,
    computed_bab: 12,
    computed_saves: { fort: 8, ref: 4, will: 4 },
    original_book_verified: false,
  },
};

function loadBuildOrFallback(relativePath: string, fallback: EngineBuildSpec): EngineBuildSpec {
  const root = resolveVerifiedBuildsRoot();
  if (!root) return fallback;
  const fullPath = path.join(root, relativePath);
  if (!fs.existsSync(fullPath)) return fallback;
  return loadJsonFile<EngineBuildSpec>(fullPath);
}

function discoverAllVerifiedBuilds(): EngineBuildSpec[] {
  const root = resolveVerifiedBuildsRoot();
  if (!root) {
    return [FALLBACK_GNOME_ILLUSIONIST, FALLBACK_FIGHTER_GREATSWORD];
  }
  const subdirs = ["custom", "entries", "standard_30/entries"];
  const found: EngineBuildSpec[] = [];
  for (const sub of subdirs) {
    const dirPath = path.join(root, sub);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of fs.readdirSync(dirPath).filter((f) => f.endsWith(".json")).sort()) {
      found.push(loadJsonFile<EngineBuildSpec>(path.join(dirPath, file)));
    }
  }
  return found.length > 0 ? found : [FALLBACK_GNOME_ILLUSIONIST, FALLBACK_FIGHTER_GREATSWORD];
}

/* -------------------------------------------------------------------------- */
/*  Typed Bridge for tools/ap_encounter_assembler.mjs                         */
/* -------------------------------------------------------------------------- */

interface ValidationIssue {
  readonly code: string;
  readonly path: string;
  readonly severity: "error" | "warning";
  readonly message: string;
}

interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly ValidationIssue[];
  readonly warnings: readonly ValidationIssue[];
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

interface MapSelectionResult {
  readonly selectedVariant: "community" | "official" | "generated-tactical-grid";
  readonly src: string | null;
  readonly width: number;
  readonly height: number;
  readonly gridSize: number;
  readonly dpi: number;
  readonly gridAligned: boolean;
  readonly fallbackUsed: boolean;
  readonly reason: string;
  readonly original_book_verified: false;
}

interface AssembledEncounterPackage {
  readonly schemaVersion: string;
  readonly systemId: string;
  readonly foundryCoreVersion: string;
  readonly encounterId: string;
  readonly title: string;
  readonly scene: {
    readonly _id: string;
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly background: { readonly src: string | null };
    readonly grid: { readonly size: number; readonly distance: number; readonly units: string };
    readonly environment: {
      readonly darknessLevel: number;
      readonly globalLight: { readonly enabled: boolean };
    };
    readonly walls: readonly {
      readonly _id: string;
      readonly c: readonly number[];
      readonly door: number;
      readonly ds: number;
      readonly sight: number;
      readonly flags: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }[];
    readonly lights: readonly {
      readonly _id: string;
      readonly x: number;
      readonly y: number;
      readonly config: { readonly dim: number; readonly bright: number };
    }[];
    readonly regions: readonly {
      readonly _id: string;
      readonly name: string;
      readonly elevation: { readonly bottom: number; readonly top: number };
    }[];
    readonly tokens: readonly {
      readonly _id: string;
      readonly name: string;
      readonly actorId: string | null;
      readonly x: number;
      readonly y: number;
      readonly elevation: number;
      readonly flags: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }[];
    readonly playlist: string;
    readonly playlistSound: string | null;
    readonly flags: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly original_book_verified: false;
  };
  readonly actors: readonly {
    readonly _id: string;
    readonly name: string;
    readonly type: string;
    readonly system: {
      readonly attributes: {
        readonly hp: { readonly max: number };
        readonly ac: { readonly normal: { readonly total: number } };
      };
      readonly saves: {
        readonly fort: { readonly total: number };
        readonly ref: { readonly total: number };
        readonly will: { readonly total: number };
      };
      readonly details: { readonly cr: { readonly total: number } };
      readonly rules: readonly unknown[];
    };
    readonly items: readonly unknown[];
    readonly original_book_verified: false;
  }[];
  readonly playlist: {
    readonly _id: string;
    readonly name: string;
    readonly sounds: readonly {
      readonly _id: string;
      readonly name: string;
      readonly path: string;
      readonly repeat: boolean;
      readonly volume: number;
      readonly fade: number;
      readonly channel: string;
      readonly flags: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }[];
    readonly original_book_verified: false;
  };
  readonly journalNotes: {
    readonly _id: string;
    readonly name: string;
    readonly pages: readonly { readonly name: string; readonly text: { readonly content: string } }[];
    readonly original_book_verified: false;
  };
  readonly preflightReport: {
    readonly encounterId: string;
    readonly title: string;
    readonly ready: boolean;
    readonly crBudget: {
      readonly hostileTokenCount: number;
      readonly totalXp: number;
      readonly xpPerPlayer: number;
      readonly effectiveEncounterCr: number;
      readonly partySize: number;
      readonly partyApl: number;
      readonly crDelta: number;
      readonly difficultyBand: string;
    };
    readonly missingTokens: readonly { readonly actorRef: string; readonly name: string; readonly reason: string }[];
    readonly tokenAlignmentIssues: readonly { readonly tokenId: string; readonly name: string; readonly issue: string }[];
    readonly unlitDarkZones: {
      readonly darknessLevel: number;
      readonly globalLightEnabled: boolean;
      readonly unlitCoveragePct: number;
      readonly zones: readonly { readonly zone: string; readonly severity: string }[];
      readonly tokensInDarkness: readonly { readonly name: string; readonly hasDarkvision: boolean }[];
    };
    readonly weakSaveAlerts: readonly {
      readonly scope: string;
      readonly subject: string;
      readonly save: string;
      readonly bonus: number;
      readonly message: string;
    }[];
    readonly audioReadiness: {
      readonly trackCount: number;
      readonly hasAmbient: boolean;
      readonly hasCombat: boolean;
      readonly categories: readonly string[];
    };
    readonly mapReadiness: {
      readonly selectedVariant: string;
      readonly fallbackUsed: boolean;
      readonly wallCount: number;
      readonly doorCount: number;
      readonly lightCount: number;
      readonly regionCount: number;
      readonly tokenCount: number;
    };
    readonly copyrightHygiene: {
      readonly localOnly: boolean;
      readonly externalUrlsDetected: readonly string[];
      readonly redistributable: false;
      readonly original_book_verified: false;
    };
    readonly warnings: readonly string[];
    readonly original_book_verified: false;
    readonly originalBookVerified: false;
  };
  readonly mapSelection: MapSelectionResult;
  readonly validation: ValidationResult;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

interface EncounterAssemblerModule {
  readonly assembleEncounterPackage: (
    manifest: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => AssembledEncounterPackage;
  readonly validateEncounterManifest: (
    manifest: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => ValidationResult;
  readonly resolveEncounterMap: (mapConfig: Record<string, unknown>) => MapSelectionResult;
  readonly EncounterManifestValidationError: new (message: string, validation: ValidationResult) => Error & {
    readonly validation: ValidationResult;
    readonly errors: readonly ValidationIssue[];
  };
}

let assembler: EncounterAssemblerModule;

beforeAll(async () => {
  const modUrl = pathToFileURL(path.join(REPO_ROOT, "tools/ap_encounter_assembler.mjs")).href;
  assembler = (await import(modUrl)) as EncounterAssemblerModule;
});

/* -------------------------------------------------------------------------- */
/*  Part 1: Bidirectional Roguelike Bridge Tests                              */
/* -------------------------------------------------------------------------- */

describe("Phase 4-1: Bidirectional PF1e-Next <-> Roguelike / Engine Bridge", () => {
  it("losslessly round-trips custom_01_gnome_illusionist_tactician (Actor -> CreatureV2 -> BuildSpec)", () => {
    const build = loadBuildOrFallback(
      "custom/custom_01_gnome_illusionist_tactician.json",
      FALLBACK_GNOME_ILLUSIONIST,
    );

    const report = verifyBridgeRoundTrip(build);
    expect(report.ok, `Mismatches: ${report.mismatches.join("; ")}`).toBe(true);
    expect(report.mismatches).toEqual([]);
    expect(report.original_book_verified).toBe(false);
    expect(report.originalBookVerified).toBe(false);

    // Inspect imported PF1e-Next Actor document
    const { actor, creature, reconstructedBuild } = report;
    expect(actor._stats.systemId).toBe(PF1_NEXT_SYSTEM_ID);
    expect(actor.type).toBe("character");
    expect(actor.system.traits.size).toBe("sm");
    expect(actor.system.abilities.int.total).toBe(24);
    expect(actor.system.abilities.con.total).toBe(16);
    expect(actor.system.abilities.str.total).toBe(8);
    expect(actor.system.abilities.str.base).toBe(10);
    expect(actor.system.abilities.str.racial).toBe(-2);
    expect(actor.system.abilities.con.base).toBe(12);
    expect(actor.system.abilities.con.racial).toBe(2);
    expect(actor.system.attributes.hp.max).toBe(92);
    expect(actor.system.attributes.ac.normal.total).toBe(16);
    expect(actor.system.attributes.ac.touch.total).toBe(16);
    expect(actor.system.attributes.ac.flatFooted.total).toBe(18);
    expect(actor.system.saves.fort.total).toBe(11);
    expect(actor.system.saves.ref.total).toBe(10);
    expect(actor.system.saves.will.total).toBe(12);
    expect(actor.system.attributes.bab.total).toBe(6);

    // Check Gnome Illusionist class, race, feats, traits, and provenance flags
    expect(actor.items.some((i) => i.type === "race" && i.name === "Gnome")).toBe(true);
    expect(actor.items.some((i) => i.type === "class" && i.name === "Wizard")).toBe(true);
    const featNames = actor.items
      .filter((i) => i.type === "feat" && i.system.subType === "feat")
      .map((i) => i.name);
    expect(featNames).toEqual([
      "Effortless Trickery",
      "Spell Focus",
      "Shadow Gambit",
      "Threatening Illusion",
      "Deceitful",
      "Conceal Spell",
      "Solid Shadows",
      "Fleeting Spell",
    ]);
    expect(actor.flags[PF1_NEXT_FLAG_NAMESPACE].original_book_verified).toBe(false);
    expect(actor.flags[PF1_NEXT_FLAG_NAMESPACE].verification?.z3_status).toBe("PROVEN_LEGAL");
    expect(actor.flags[PF1_NEXT_FLAG_NAMESPACE].verification?.lean_kernel_verified).toBe(true);

    // Inspect exported CreatureV2 combatant payload
    expect(creature.size).toBe("Small");
    expect(creature.hp).toBe(92);
    expect(creature.ac).toBe(16);
    expect(creature.touch_ac).toBe(16);
    expect(creature.flat_footed_ac).toBe(18);
    expect(creature.fort).toBe(11);
    expect(creature.ref).toBe(10);
    expect(creature.will).toBe(12);
    expect(creature.bab).toBe(6);
    expect(creature.int_val).toBe(24);
    expect(creature.tactical_ai_profile.role).toBe("controller");
    expect(creature.spellbook_dcs.casting_ability).toBe("int");
    expect(creature.spellbook_dcs.base_dc).toBe(19); // 10 + 7 Int + 1 Gnome Magic + 1 Spell Focus
    expect(creature.controls.some((c) => c.name === "Glitterdust")).toBe(true);
    expect(creature.terrains.some((t) => t.name.includes("Silent Image"))).toBe(true);
    expect(creature.buffs.some((b) => b.name === "Mirror Image")).toBe(true);
    expect(creature.summons.some((s) => s.name === "Solid Shadow Conjuration")).toBe(true);
    expect(creature.original_book_verified).toBe(false);
    expect(creature.provenance.original_book_verified).toBe(false);

    // Reconstructed BuildSpec parity
    expect(reconstructedBuild.build_id).toBe(build.build_id);
    expect(reconstructedBuild.class_levels).toEqual(build.class_levels);
    expect(reconstructedBuild.original_book_verified).toBe(false);
  });

  it("preserves iterative attacks, weapon DR-bypass traits, crit ranges, DR, and Energy Resistance on martial & specialist builds", () => {
    const fighter = loadBuildOrFallback(
      "standard_30/entries/std_01_fighter_greatsword_2h.json",
      FALLBACK_FIGHTER_GREATSWORD,
    );
    const fighterReport = verifyBridgeRoundTrip(fighter);
    expect(fighterReport.ok, `Mismatches: ${fighterReport.mismatches.join("; ")}`).toBe(true);

    const { creature: fCreature } = fighterReport;
    expect(fCreature.bab).toBe(12);
    expect(fCreature.hp).toBe(142);
    expect(fCreature.ac).toBe(28);
    expect(fCreature.touch_ac).toBe(14);
    expect(fCreature.flat_footed_ac).toBe(26);
    expect(fCreature.fort).toBe(15);
    expect(fCreature.ref).toBe(9);
    expect(fCreature.will).toBe(11);
    expect(fCreature.melee_full).toHaveLength(3); // BAB +12 -> 3 iteratives
    expect(fCreature.melee_full[0]?.name).toBe("+3 Greatsword");
    expect(fCreature.melee_full[0]?.crit_range_min).toBe(17);
    expect(fCreature.melee_full[0]?.crit_mult).toBe(2);
    // +3 enhancement weapon bypasses DR/magic, cold iron, and silver per PF1e RAW
    expect(fCreature.melee_full[0]?.materials).toEqual(
      expect.arrayContaining(["magic", "cold_iron", "silver"]),
    );
    // Furious Focus exempts first swing from PA penalty; iteratives descend by 5 after PA
    expect(fCreature.melee_full[0]!.atk).toBeGreaterThan(fCreature.melee_full[1]!.atk);
    expect(fCreature.melee_full[1]!.atk - fCreature.melee_full[2]!.atk).toBe(5);

    // Check additional real verified builds when available on disk
    const root = resolveVerifiedBuildsRoot();
    if (root) {
      const barbarian = loadJsonFile<EngineBuildSpec>(
        path.join(root, "standard_30/entries/std_04_barbarian_invulnerable_rager.json"),
      );
      const barbReport = verifyBridgeRoundTrip(barbarian);
      expect(barbReport.ok).toBe(true);
      expect(barbReport.creature.dr_amount).toBe(6);
      expect(barbReport.creature.dr_bypass).toEqual([]);
      expect(barbReport.creature.melee_full[0]?.materials).toContain("adamantine");

      const oracle = loadJsonFile<EngineBuildSpec>(
        path.join(root, "standard_30/entries/std_28_oracle_life_healer.json"),
      );
      const oracleReport = verifyBridgeRoundTrip(oracle);
      expect(oracleReport.ok).toBe(true);
      expect(oracleReport.creature.energy_resist).toEqual([
        ["acid", 5],
        ["cold", 5],
        ["electricity", 5],
      ]);

      const oozeDruid = loadJsonFile<EngineBuildSpec>(
        path.join(root, "entries/druid12_cave_ooze_shaper.json"),
      );
      const oozeReport = verifyBridgeRoundTrip(oozeDruid);
      expect(oozeReport.ok).toBe(true);
      expect(oozeReport.creature.ctype).toBe("ooze");
      expect(oozeReport.creature.dr_amount).toBe(5);
      expect(oozeReport.creature.dr_bypass).toEqual(["piercing"]);
      expect(oozeReport.creature.precision_immune).toBe(true);

      const fastBombs = loadJsonFile<EngineBuildSpec>(
        path.join(root, "entries/alchemist12_fast_bombs_nova.json"),
      );
      const bombReport = verifyBridgeRoundTrip(fastBombs);
      expect(bombReport.ok).toBe(true);
      expect(bombReport.creature.ranged_full.length).toBeGreaterThanOrEqual(4);
      expect(bombReport.creature.ranged_full[0]?.is_touch).toBe(true);
    }
  });

  it("verifies lossless round-trip fidelity AND Rule Element schema validity across ALL discovered verified builds (41/41 when local corpus present)", () => {
    const builds = discoverAllVerifiedBuilds();
    const root = resolveVerifiedBuildsRoot();
    if (root) {
      expect(builds).toHaveLength(41);
    } else {
      expect(builds.length).toBeGreaterThanOrEqual(2);
    }

    let validatedRuleCount = 0;
    for (const build of builds) {
      const report = verifyBridgeRoundTrip(build);
      expect(
        report.ok,
        `Build ${build.build_id} failed round-trip: ${report.mismatches.join("; ")}`,
      ).toBe(true);
      expect(report.statsDelta).toEqual({
        hp: 0,
        ac: 0,
        touchAc: 0,
        flatFootedAc: 0,
        fort: 0,
        ref: 0,
        will: 0,
        bab: 0,
      });

      // Validate EVERY emitted Rule Element on Actor and Items with official PF1e-Next schema validators
      for (const rule of report.actor.system.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `Invalid actor rule on ${build.build_id}: ${res.errors.join("; ")}`).toBe(true);
        validatedRuleCount += 1;
      }
      for (const item of report.actor.items) {
        for (const rule of item.system.rules ?? []) {
          const res = validateRuleElement(rule);
          expect(
            res.valid,
            `Invalid item rule on ${build.build_id} / ${item.name}: ${res.errors.join("; ")}`,
          ).toBe(true);
          validatedRuleCount += 1;
        }
      }
    }

    expect(validatedRuleCount).toBeGreaterThan(20);
  });

  it("exports ANY hand-authored pf1-next Actor with live PreparedActorState (honoring Stage 4 AC/Saves/DR-AND/ER/Conditions) into CreatureV2 & BuildSpec", () => {
    const customNpc: Record<string, unknown> = {
      _id: "npcDemonicKnight01",
      name: "Brimstone Sentinel (Custom PF1e-Next NPC)",
      type: "npc",
      system: {
        abilities: {
          str: { value: 20 },
          dex: { value: 14 },
          con: { value: 18 },
          int: { value: 12 },
          wis: { value: 14 },
          cha: { value: 16 },
        },
        attributes: {
          hp: { value: 115, max: 115 },
          bab: { total: 10 },
          sr: { total: 21 },
          conditions: { shaken: true },
        },
        details: {
          level: { value: 10 },
          cr: { total: 10 },
          alignment: "LE",
          race: "Outsider",
        },
        traits: {
          size: "lg",
          ctype: "outsider",
        },
        rules: [],
      },
      items: [
        {
          _id: "clsFighter10",
          name: "Fighter",
          type: "class",
          system: { tag: "fighter", level: 10 },
        },
        {
          _id: "wpnGlaive01",
          name: "+2 Flaming Glaive",
          type: "weapon",
          system: {
            equipped: true,
            enh: 2,
            damageDice: "1d10",
            damageType: "slashing",
            critRangeMin: 20,
            critMult: 3,
            isReach: true,
            grip: "2h",
            specialAbilities: ["Flaming"],
          },
        },
        {
          _id: "featPA",
          name: "Power Attack",
          type: "feat",
          system: { subType: "feat" },
        },
      ],
    };

    // Run real 5-stage ActorPreparationPipeline on the NPC's rules (including DR/cold iron AND good!)
    const pipeline = createActorPreparationPipeline();
    const pipelineInput: ActorPipelineInput = {
      actorId: "npcDemonicKnight01",
      rulesetVariant: "paizo_1pp",
      baseSize: "lg",
      level: 10,
      bab: 10,
      baseAbilities: { str: 20, dex: 14, con: 18, int: 12, wis: 14, cha: 16 },
      baseSaves: { fort: 7, ref: 3, will: 3 },
      conditions: ["shaken"],
      baseRollContext: {
        options: new Set<string>(["condition:shaken"]),
        values: new Map<string, number | string>(),
      },
      rules: [
        {
          key: "FlatModifier",
          label: "Natural Armor",
          sourceTag: "npc-nac",
          selector: "ac",
          value: 8,
          bonusType: "naturalArmor",
        },
        {
          key: "FlatModifier",
          label: "Cloak of Resistance +3",
          sourceTag: "npc-cloak",
          selector: ["fort", "ref", "will"],
          value: 3,
          bonusType: "resistance",
        },
        {
          key: "ResistanceDR",
          label: "DR 10/cold iron and good",
          sourceTag: "npc-dr",
          kind: "dr",
          value: 10,
          bypass: { logic: "and", traits: ["cold iron", "good"] },
        },
        {
          key: "ResistanceDR",
          label: "Fire Resistance 20",
          sourceTag: "npc-er-fire",
          kind: "energy-resistance",
          value: 20,
          energyTypes: ["fire"],
        },
        {
          key: "ResistanceDR",
          label: "Cold Vulnerability",
          sourceTag: "npc-vuln-cold",
          kind: "vulnerability",
          energyTypes: ["cold"],
        },
      ],
    };
    const stage1 = pipeline.runStage1(pipelineInput);
    const stage2 = pipeline.runStage2(stage1);
    const stage3 = pipeline.runStage3(stage1, stage2);
    const stage4 = pipeline.runStage4(stage1, stage2, stage3);
    const preparedState = { stage1, stage2, stage3, stage4 };

    const creature = exportPF1NextActorToRoguelikeCreature(customNpc, preparedState, {
      activeConditions: ["hasted"],
    });

    // Stage 4 totals must flow cleanly into CreatureV2
    expect(creature.ac).toBe(stage4.derived.ac.normal);
    expect(creature.touch_ac).toBe(stage4.derived.ac.touch);
    expect(creature.flat_footed_ac).toBe(stage4.derived.ac.flatFooted);
    expect(creature.fort).toBe(stage4.derived.saves.fort);
    expect(creature.ref).toBe(stage4.derived.saves.ref);
    expect(creature.will).toBe(stage4.derived.saves.will);
    expect(creature.size).toBe("Large");
    expect(creature.footprint).toBe(2);
    expect(creature.reach_sq).toBe(2);
    expect(creature.sr).toBe(21);
    expect(creature.dr_amount).toBe(10);
    expect(creature.dr_bypass_all).toBe(true); // Exact DR/X AND Y preservation!
    expect(creature.dr_bypass).toEqual(["cold iron", "good"]);
    expect(creature.energy_resist).toEqual([["fire", 20]]);
    expect(creature.energy_vulnerable).toEqual(["cold"]);
    expect(creature.active_conditions).toEqual(["hasted", "shaken"]);
    expect(creature.melee_full[0]?.bonus_dice_dmg).toBe(3.5); // Flaming 1d6
    expect(creature.original_book_verified).toBe(false);

    // Exporting back to EngineBuildSpec also works on hand-authored Actors without bridge flags
    const synthesizedBuild = exportPF1NextActorToEngineBuild(customNpc);
    expect(synthesizedBuild.name).toBe("Brimstone Sentinel (Custom PF1e-Next NPC)");
    expect(synthesizedBuild.class_levels).toEqual({ "class:fighter": 10 });
    expect(synthesizedBuild.original_book_verified).toBe(false);
  });

  it("supports deterministic import of builds with levelOverride and rulesetOverride (EitR 2021)", () => {
    const fighter = loadBuildOrFallback(
      "standard_30/entries/std_01_fighter_greatsword_2h.json",
      FALLBACK_FIGHTER_GREATSWORD,
    );
    const actor = importEngineBuildToPF1NextActor(fighter, {
      levelOverride: 6,
      rulesetOverride: "eitr_2021",
    });
    expect(actor.system.details.level.value).toBe(6);
    expect(actor.system.details.rulesetVariant).toBe("eitr_2021");

    const creature = exportPF1NextActorToRoguelikeCreature(actor);
    expect(creature.hit_dice).toBe(6);
    expect(creature.use_elephant_in_the_room).toBe(true);
    expect(creature.bab).toBe(6);
    expect(creature.melee_full).toHaveLength(2); // BAB +6 -> 2 iteratives
    expect(creature.original_book_verified).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  Part 2: Encounter-by-Encounter AP Assembler Tests                         */
/* -------------------------------------------------------------------------- */

function buildGoblinAmbushBossSanctumManifest(): Record<string, unknown> {
  return {
    id: "enc-ogl-goblin-ambush-boss-sanctum",
    title: "Goblin Ambush & Boss Sanctum (OGL Demo)",
    summary: "Local OGL multi-monster ambush leading into a torchlit sanctum throne room.",
    party: {
      size: 4,
      apl: 3,
      members: [
        { name: "Valeros (Fighter)", saves: { fort: 6, ref: 3, will: 0 } },
        { name: "Seoni (Sorcerer)", saves: { fort: 2, ref: 3, will: 5 } },
        { name: "Kyra (Cleric)", saves: { fort: 5, ref: 1, will: 6 } },
        { name: "Merisiel (Rogue)", saves: { fort: 2, ref: 6, will: 1 } },
      ],
    },
    actors: [
      { id: "gob-scout", bestiaryKey: "goblin", name: "Goblin Ambush Scout" },
      { id: "gob-commando", bestiaryKey: "goblin-commando", name: "Goblin Gate Commando" },
      { id: "gob-alchemist", bestiaryKey: "goblin-alchemist", name: "Goblin Pyromancer" },
      {
        id: "gob-boss",
        bestiaryKey: "goblin-warchief",
        name: "Sanctum Warchief",
        statblock: {
          hp: 54,
          ac: 21,
          spells: [
            { name: "Intimidating Roar (Frightened)", level: 2, category: "control", dc: 15, saveType: "will" },
          ],
        },
      },
    ],
    map: {
      name: "Goblin Sanctum Hall",
      width: 2400,
      height: 1600,
      gridSize: 100,
      gridDistance: 5,
      gridUnits: "ft",
      preferCommunityUpgrade: true,
      lightingPreset: "torchlit-dungeon",
      official: {
        src: "worlds/local-ap/maps/official/sanctum_70dpi.webp",
        width: 1680,
        height: 1120,
        gridSize: 70,
        dpi: 70,
        gridAligned: true,
      },
      community: {
        src: "worlds/local-ap/maps/community/sanctum_remake_140dpi.webp",
        width: 3360,
        height: 2240,
        gridSize: 140,
        dpi: 140,
        gridAligned: true,
        creator: "Community Cartographer (Local Copy)",
        license: "CC-BY-NC-4.0-local",
      },
      walls: [
        // Perimeter walls & boss sanctum partition
        { c: [0, 0, 2400, 0], kind: "wall" },
        { c: [2400, 0, 2400, 1600], kind: "wall" },
        { c: [1200, 0, 1200, 600], kind: "wall" },
        { c: [1200, 600, 1200, 800], kind: "door", ds: 0 },
        { c: [1200, 800, 1200, 1000], kind: "secret-door", ds: 0 },
        { c: [800, 400, 1000, 400], kind: "terrain" },
      ],
      lights: [
        // Lit entrance & throne braziers (deliberately leaves far corners dark for pre-flight check)
        { x: 420, y: 420, bright: 20, dim: 40, color: "#ff9933", alpha: 0.45 },
        { x: 1820, y: 840, bright: 25, dim: 45, color: "#ff6622", alpha: 0.55 },
      ],
      elevationZones: [
        { name: "Sanctum Dais", elevation: 10, x: 1680, y: 560, width: 560, height: 560, terrainType: "dais" },
        { name: "Rubble Choke", elevation: 0, x: 700, y: 700, width: 280, height: 280, difficultTerrain: true },
      ],
      spawns: [
        { actorRef: "gob-scout", name: "Goblin Scout 1", gridX: 4, gridY: 3 },
        { actorRef: "gob-scout", name: "Goblin Scout 2", gridX: 4, gridY: 8 },
        { actorRef: "gob-scout", name: "Goblin Scout 3", gridX: 6, gridY: 5 },
        { actorRef: "gob-commando", name: "Gate Commando", gridX: 8, gridY: 6 },
        { actorRef: "gob-alchemist", name: "Sanctum Pyromancer", gridX: 13, gridY: 5, elevation: 10 },
        { actorRef: "gob-boss", name: "Sanctum Warchief", gridX: 15, gridY: 6, elevation: 10 },
      ],
    },
    playlist: {
      name: "Goblin Ambush & Sanctum Soundscape",
      mode: "soundboard",
      fade: 1500,
      tracks: [
        {
          name: "Dripping Cavern Ambience",
          path: "audio/local-royalty-free/cavern-drip.ogg",
          category: "ambient",
          volume: 0.45,
          fade: 2000,
          repeat: true,
          channel: "environment",
        },
        {
          name: "Skirmish Drums (Ambush)",
          path: "audio/local-royalty-free/skirmish-drums.ogg",
          category: "combat",
          volume: 0.75,
          fade: 1000,
          repeat: true,
          channel: "music",
        },
        {
          name: "Sanctum Warchief Clash (Boss)",
          path: "audio/local-royalty-free/boss-clash.ogg",
          category: "boss",
          volume: 0.85,
          fade: 1200,
          repeat: true,
          channel: "music",
          phase: 2,
        },
      ],
    },
  };
}

describe("Phase 4-1: Encounter-by-Encounter AP Assembler (tools/ap_encounter_assembler.mjs)", () => {
  it("assembles a full Foundry v14 Scene + Actors + Playlist + Journal + Pre-Flight package for a multi-monster OGL Goblin Ambush & Boss Sanctum", () => {
    const manifest = buildGoblinAmbushBossSanctumManifest();
    const pkg = assembler.assembleEncounterPackage(manifest);

    // Core package & provenance hygiene
    expect(pkg.systemId).toBe("pf1-next");
    expect(pkg.foundryCoreVersion).toBe("14.370");
    expect(pkg.original_book_verified).toBe(false);
    expect(pkg.originalBookVerified).toBe(false);
    expect(pkg.validation.valid).toBe(true);

    // Official vs Community map upgrade selection: 140 DPI grid-aligned community wins over 70 DPI official
    expect(pkg.mapSelection.selectedVariant).toBe("community");
    expect(pkg.mapSelection.dpi).toBe(140);
    expect(pkg.mapSelection.fallbackUsed).toBe(false);
    expect(pkg.scene.background.src).toBe("worlds/local-ap/maps/community/sanctum_remake_140dpi.webp");
    expect(pkg.scene.grid.size).toBe(140);
    expect(pkg.scene.width).toBe(3360);
    expect(pkg.scene.height).toBe(2240);

    // Walls, Doors, Secret Doors, Terrain walls, Lights, Elevation regions, and Grid-aligned Tokens
    expect(pkg.scene.walls).toHaveLength(6);
    expect(pkg.scene.walls.filter((w) => w.door === 1)).toHaveLength(1);
    expect(pkg.scene.walls.filter((w) => w.door === 2)).toHaveLength(1);
    expect(pkg.scene.walls.filter((w) => w.sight === 10)).toHaveLength(1);
    expect(pkg.scene.lights).toHaveLength(2);
    expect(pkg.scene.regions).toHaveLength(2);
    expect(pkg.scene.regions[0]?.elevation.bottom).toBe(10);
    expect(pkg.scene.tokens).toHaveLength(6);
    expect(pkg.scene.tokens.every((t) => t.actorId !== null)).toBe(true);
    expect(pkg.scene.tokens.every((t) => t.flags["pf1-next"]?.gridAligned === true)).toBe(true);

    // Actors: 4 unique NPC templates with OGL stats + Rule Elements
    expect(pkg.actors).toHaveLength(4);
    const warchief = pkg.actors.find((a) => a.name === "Sanctum Warchief");
    expect(warchief).toBeDefined();
    expect(warchief?.system.attributes.hp.max).toBe(54);
    expect(warchief?.system.attributes.ac.normal.total).toBe(21);
    expect(warchief?.system.rules.length).toBeGreaterThanOrEqual(1); // DR 2/- ResistanceDR rule
    expect(warchief?.original_book_verified).toBe(false);

    // Ambient + Combat + Boss Playlist Assembly & Scene Linkage
    expect(pkg.playlist.sounds).toHaveLength(3);
    expect(pkg.scene.playlist).toBe(pkg.playlist._id);
    expect(pkg.scene.playlistSound).toBe(pkg.playlist.sounds[0]?._id);
    expect(pkg.playlist.sounds[0]?.repeat).toBe(true);
    expect(pkg.playlist.sounds[0]?.fade).toBe(2000);
    expect(pkg.playlist.sounds[0]?.volume).toBe(0.45);
    expect(pkg.playlist.sounds[1]?.flags["pf1-next"]?.trigger).toBe("on-combat-start");
    expect(pkg.playlist.sounds[2]?.flags["pf1-next"]?.phase).toBe(2);

    // Journal Notes
    expect(pkg.journalNotes.pages).toHaveLength(2);
    expect(pkg.journalNotes.original_book_verified).toBe(false);

    // Built-in Pre-Flight Encounter Readiness Report
    const { preflightReport } = pkg;
    expect(preflightReport.ready).toBe(true);
    expect(preflightReport.original_book_verified).toBe(false);
    expect(preflightReport.crBudget.hostileTokenCount).toBe(6);
    // 3x Goblin (135) + 1x Commando (400) + 1x Alchemist (600) + 1x Warchief (1200) = 2605 XP (~CR 6)
    expect(preflightReport.crBudget.totalXp).toBe(3 * 135 + 400 + 600 + 1200);
    expect(preflightReport.crBudget.effectiveEncounterCr).toBeGreaterThanOrEqual(6);
    expect(preflightReport.missingTokens).toEqual([]);
    expect(preflightReport.tokenAlignmentIssues).toEqual([]);
    expect(preflightReport.unlitDarkZones.unlitCoveragePct).toBeGreaterThan(0);
    expect(preflightReport.unlitDarkZones.zones.length).toBeGreaterThan(0);
    expect(preflightReport.weakSaveAlerts.some((a) => a.scope === "enemy-vulnerability" && a.save === "will")).toBe(true);
    expect(preflightReport.weakSaveAlerts.some((a) => a.scope === "party-risk" && a.subject === "Valeros (Fighter)")).toBe(true);
    expect(preflightReport.audioReadiness.hasAmbient).toBe(true);
    expect(preflightReport.audioReadiness.hasCombat).toBe(true);
    expect(preflightReport.copyrightHygiene.localOnly).toBe(true);
    expect(preflightReport.copyrightHygiene.redistributable).toBe(false);
    expect(preflightReport.copyrightHygiene.original_book_verified).toBe(false);
  });

  it("handles official-vs-community map fallback hierarchy (preferCommunityUpgrade=false, unaligned community, and tactical grid fallback)", () => {
    const manifest = buildGoblinAmbushBossSanctumManifest();
    const mapCfg = manifest.map as Record<string, unknown>;

    // 1. preferCommunityUpgrade: false -> chooses official map
    const officialChoice = assembler.resolveEncounterMap({
      ...mapCfg,
      preferCommunityUpgrade: false,
    });
    expect(officialChoice.selectedVariant).toBe("official");
    expect(officialChoice.src).toBe("worlds/local-ap/maps/official/sanctum_70dpi.webp");
    expect(officialChoice.fallbackUsed).toBe(false);

    // 2. Unaligned community map -> falls back cleanly to official map
    const unalignedFallback = assembler.resolveEncounterMap({
      ...mapCfg,
      preferCommunityUpgrade: true,
      community: {
        src: "worlds/local-ap/maps/community/unaligned.webp",
        dpi: 200,
        gridAligned: false,
      },
    });
    expect(unalignedFallback.selectedVariant).toBe("official");
    expect(unalignedFallback.fallbackUsed).toBe(true);

    // 3. No official or community map -> falls back cleanly to generated tactical grid
    const gridFallback = assembler.resolveEncounterMap({
      width: 2000,
      height: 1500,
      gridSize: 100,
      preferCommunityUpgrade: true,
    });
    expect(gridFallback.selectedVariant).toBe("generated-tactical-grid");
    expect(gridFallback.src).toBeNull();
    expect(gridFallback.fallbackUsed).toBe(true);
    expect(gridFallback.original_book_verified).toBe(false);
  });

  it("flags missing tokens, off-grid spawns, overlapping spawns, and dark-zone coverage in Pre-Flight report", () => {
    const manifest = buildGoblinAmbushBossSanctumManifest();
    const mapCfg = manifest.map as Record<string, unknown>;
    mapCfg.lightingPreset = "pitch-dark";
    mapCfg.lights = [];
    // Omit gob-boss spawn (missing token) and put one off-grid + one overlapping spawn
    mapCfg.spawns = [
      { actorRef: "gob-scout", name: "Off-Grid Scout", x: 155, y: 210 },
      { actorRef: "gob-commando", name: "Commando A", x: 560, y: 560 },
      { actorRef: "gob-alchemist", name: "Overlapping Alchemist", x: 560, y: 560 },
    ];

    const pkg = assembler.assembleEncounterPackage(manifest);
    expect(pkg.preflightReport.ready).toBe(false);
    expect(pkg.preflightReport.missingTokens.map((m) => m.actorRef)).toEqual(["gob-boss"]);
    expect(pkg.preflightReport.tokenAlignmentIssues.length).toBeGreaterThanOrEqual(2);
    expect(pkg.preflightReport.unlitDarkZones.unlitCoveragePct).toBe(100);
    expect(pkg.preflightReport.unlitDarkZones.zones).toHaveLength(16);
  });

  it("rejects invalid manifests with structured errors (wall bounds/enums, light radii, unknown actorRef, bad playlist track)", () => {
    const badManifest = buildGoblinAmbushBossSanctumManifest();
    const mapCfg = badManifest.map as Record<string, unknown>;
    mapCfg.lightingPreset = "neon-disco-invalid";
    mapCfg.walls = [
      { c: [100, 100, 100, 100], door: 0, ds: 0 }, // zero-length
      { c: [-50, 0, 5000, 0], door: 0, ds: 1, sight: 99 }, // out-of-bounds + bad sight + ds on non-door
    ];
    mapCfg.lights = [
      { x: 9999, y: 100, bright: 60, dim: 20, alpha: 1.8 }, // out-of-bounds + bright > dim + alpha > 1
    ];
    mapCfg.spawns = [
      { actorRef: "nonexistent-dragon", gridX: 2, gridY: 2 },
    ];
    badManifest.playlist = {
      name: "Broken Playlist",
      tracks: [
        { name: "Bad Track", path: "", category: "dubstep", volume: 2.5, fade: -100, repeat: "yes" },
      ],
    };

    const validation = assembler.validateEncounterManifest(badManifest);
    expect(validation.valid).toBe(false);
    expect(validation.original_book_verified).toBe(false);

    const codes = validation.errors.map((e) => e.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "invalid-lighting-preset",
        "wall-zero-length",
        "wall-out-of-bounds",
        "wall-invalid-sight",
        "wall-door-state-on-non-door",
        "light-out-of-bounds-x",
        "light-bright-exceeds-dim",
        "light-invalid-alpha",
        "spawn-unknown-actor-ref",
        "track-missing-path",
        "track-invalid-category",
        "track-invalid-volume",
        "track-invalid-fade",
        "track-invalid-repeat",
      ]),
    );

    expect(() => assembler.assembleEncounterPackage(badManifest)).toThrow(
      assembler.EncounterManifestValidationError,
    );
  });

  it("supports CLI execution (--input / --output) cleanly and writes valid Foundry package JSON", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pf1-next-ap-asm-"));
    try {
      const inputPath = path.join(tmpDir, "encounter-manifest.json");
      const outputPath = path.join(tmpDir, "encounter-package.json");
      fs.writeFileSync(
        inputPath,
        JSON.stringify(buildGoblinAmbushBossSanctumManifest(), null, 2),
        "utf8",
      );

      const cliPath = path.join(REPO_ROOT, "tools/ap_encounter_assembler.mjs");
      const stdout = execFileSync(
        process.execPath,
        [cliPath, "--input", inputPath, "--output", outputPath],
        { encoding: "utf8" },
      );

      const summary = JSON.parse(stdout) as {
        encounterId: string;
        mapSelected: string;
        actors: number;
        tokens: number;
        ready: boolean;
        original_book_verified: boolean;
      };
      expect(summary.encounterId).toBe("enc-ogl-goblin-ambush-boss-sanctum");
      expect(summary.mapSelected).toBe("community");
      expect(summary.actors).toBe(4);
      expect(summary.tokens).toBe(6);
      expect(summary.ready).toBe(true);
      expect(summary.original_book_verified).toBe(false);

      const written = loadJsonFile<AssembledEncounterPackage>(outputPath);
      expect(written.scene.tokens).toHaveLength(6);
      expect(written.playlist.sounds).toHaveLength(3);
      expect(written.preflightReport.original_book_verified).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
