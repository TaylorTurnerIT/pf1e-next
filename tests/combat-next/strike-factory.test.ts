import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import type { PolymorphFormRule } from "../../module/engine/types";
import { createActorPreparationPipeline } from "../../module/rules/index";
import type { StrikeViewModel } from "../../module/combat-next/index";
import {
  DEFAULT_UNARMED_STRIKE_IMG,
  buildUnifiedStrikes,
  detectRedundantLegacyAttacks,
  type StrikeActorState,
  type StrikeItemInput,
  type UnifiedStrikeViewModel,
} from "../../module/combat-next/strike-factory";
import {
  STRIKES_NEXT_PART_CONFIG,
  STRIKES_NEXT_TEMPLATE,
  createStrikesActionHandlers,
  prepareStrikesContext,
  toggleInspectedStrike,
} from "../../module/ux-next/sheets/strikes-part";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

/**
 * Minimal pure-TS Handlebars renderer for `strikes-next.hbs` supporting the standard
 * `{{#if}}...{{else}}...{{/if}}`, `{{#each}}...{{/each}}`, `{{this}}`, `{{../key}}`,
 * and dotted paths (`{{inspect.critSummary}}`) used in the template.
 */
function renderSimpleHandlebars(template: string, rootContext: Record<string, unknown>): string {
  const resolvePath = (expr: string, scopes: unknown[]): unknown => {
    const trimmed = expr.trim();
    if (trimmed === "this") return scopes[scopes.length - 1];

    let depth = 0;
    let rest = trimmed;
    while (rest.startsWith("../")) {
      depth += 1;
      rest = rest.slice(3);
    }

    const startIdx = Math.max(0, scopes.length - 1 - depth);
    const parts = rest.split(".");

    const lookupIn = (scope: unknown): { found: boolean; value: unknown } => {
      let current: unknown = scope;
      for (const part of parts) {
        if (current !== null && current !== undefined && typeof current === "object" && part in current) {
          current = (current as Record<string, unknown>)[part];
        } else {
          return { found: false, value: undefined };
        }
      }
      return { found: true, value: current };
    };

    if (depth > 0) {
      return lookupIn(scopes[startIdx]).value;
    }

    for (let i = startIdx; i >= 0; i -= 1) {
      const hit = lookupIn(scopes[i]);
      if (hit.found) return hit.value;
    }
    return undefined;
  };

  const escapeHtml = (val: unknown): string => {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };

  const isTruthy = (val: unknown): boolean => {
    if (Array.isArray(val)) return val.length > 0;
    return Boolean(val);
  };

  const renderBlock = (src: string, scopes: unknown[]): string => {
    let out = "";
    let i = 0;

    while (i < src.length) {
      const open = src.indexOf("{{", i);
      if (open === -1) {
        out += src.slice(i);
        break;
      }
      out += src.slice(i, open);
      const close = src.indexOf("}}", open + 2);
      if (close === -1) {
        out += src.slice(open);
        break;
      }

      const tag = src.slice(open + 2, close).trim();
      i = close + 2;

      if (tag.startsWith("#if ") || tag.startsWith("#each ")) {
        const isEach = tag.startsWith("#each ");
        const kind = isEach ? "each" : "if";
        const expr = tag.slice(isEach ? 6 : 4).trim();

        // Find matching close tag (and optional top-level {{else}}), tracking all nested blocks
        let depth = 1;
        let scan = i;
        let elseStart = -1;
        let elseEnd = -1;
        let endStart = -1;
        let endEnd = -1;

        while (scan < src.length && depth > 0) {
          const nextOpen = src.indexOf("{{", scan);
          if (nextOpen === -1) break;
          const nextClose = src.indexOf("}}", nextOpen + 2);
          if (nextClose === -1) break;
          const innerTag = src.slice(nextOpen + 2, nextClose).trim();

          if (innerTag.startsWith("#if ") || innerTag.startsWith("#each ")) {
            depth += 1;
          } else if (innerTag === "/if" || innerTag === "/each") {
            depth -= 1;
            if (depth === 0) {
              endStart = nextOpen;
              endEnd = nextClose + 2;
              break;
            }
          } else if (depth === 1 && innerTag === "else" && elseStart === -1) {
            elseStart = nextOpen;
            elseEnd = nextClose + 2;
          }
          scan = nextClose + 2;
        }

        if (endStart === -1 || endEnd === -1) {
          throw new Error(`Unclosed Handlebars block #${kind} ${expr}`);
        }

        const primaryBody = elseStart !== -1 ? src.slice(i, elseStart) : src.slice(i, endStart);
        const elseBody = elseStart !== -1 ? src.slice(elseEnd, endStart) : "";
        i = endEnd;

        const val = resolvePath(expr, scopes);
        if (isEach) {
          if (Array.isArray(val) && val.length > 0) {
            for (const entry of val) {
              out += renderBlock(primaryBody, [...scopes, entry]);
            }
          } else if (elseBody) {
            out += renderBlock(elseBody, scopes);
          }
        } else if (isTruthy(val)) {
          out += renderBlock(primaryBody, scopes);
        } else if (elseBody) {
          out += renderBlock(elseBody, scopes);
        }
      } else {
        out += escapeHtml(resolvePath(tag, scopes));
      }
    }

    return out;
  };

  return renderBlock(template, [rootContext]);
}

describe("P1-1 Unified Strikes Factory & Sheet Part", () => {
  it("runs headlessly with zero Foundry VTT globals", () => {
    expect((globalThis as Record<string, unknown>).game).toBeUndefined();
    expect((globalThis as Record<string, unknown>).foundry).toBeUndefined();
    expect((globalThis as Record<string, unknown>).Hooks).toBeUndefined();
  });

  it("synthesizes Level 12 2H Greatsword Fighter with Power Attack + Haste accurately", () => {
    const fighter: StrikeActorState = {
      actorId: "fighter-12",
      bab: 12,
      level: 12,
      size: "med",
      abilityMods: { str: 6, dex: 2, con: 3, int: 0, wis: 1, cha: 0 },
      weaponChoices: {
        weaponFocus: ["greatsword"],
        greaterWeaponFocus: ["greatsword"],
        weaponSpecialization: ["greatsword"],
      },
      bonusEntries: [
        {
          target: "melee-attack",
          value: 2,
          bonusType: "untyped",
          sourceTag: "class:weapon-training",
          sourceLabel: "Weapon Training (Heavy Blades)",
        },
        {
          target: "melee-damage",
          value: 2,
          bonusType: "untyped",
          sourceTag: "class:weapon-training",
          sourceLabel: "Weapon Training (Heavy Blades)",
        },
      ],
    };

    const greatsword: StrikeItemInput = {
      id: "wep-greatsword",
      name: "+3 Greatsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      held: "2h",
      enh: 3,
      damageDice: "2d6",
      damageTypes: ["slashing"],
      critRange: 19,
      critMultiplier: 2,
      baseTypes: ["greatsword"],
      weaponGroups: ["bladesHeavy"],
      system: { showInCombat: false }, // pf1-core's 0/507 bug must NOT hide equipped weapons!
    };

    const strikes = buildUnifiedStrikes(fighter, [greatsword], {
      powerAttack: true,
      haste: true,
      includeUnarmed: false,
    });

    expect(strikes).toHaveLength(1);
    const gs: StrikeViewModel & UnifiedStrikeViewModel = strikes[0]!;

    // Attack: 12 BAB + 6 Str + 3 enh + 1 WF + 1 GWF + 2 WT + 1 Haste - 4 PA = +22
    // Iteratives with Haste at BAB +12: +22 / +22 (Haste) / +17 / +12
    expect(gs.iterativeBonuses).toEqual([22, 22, 17, 12]);
    expect(gs.attacks.map((c) => c.kind)).toEqual(["primary", "haste", "iterative", "iterative"]);
    expect(gs.attacks[1]!.tag).toBe("Haste");

    // Damage: 2d6 + floor(6*1.5)=9 Str + 3 enh + 4*2*1.5=12 PA + 2 WS + 2 WT = 2d6+28 S
    expect(gs.damageFormula).toBe("2d6+28");
    expect(gs.damageSummary).toBe("2d6+28 S");
    expect(gs.critRange).toBe("19-20");
    expect(gs.critMultiplier).toBe(2);
    expect(gs.critSummary).toBe("19-20/×2");

    // +3 Enhancement bypasses magic, coldIron, and alchemicalSilver DR (not adamantine yet!)
    expect(gs.drBypassTraits).toEqual(["alchemicalSilver", "coldIron", "magic", "slashing"]);
    expect(gs.drBypassTraits).not.toContain("adamantine");
    expect(gs.availableGrips).toEqual(["2h"]);
  });

  it("enforces exact DR bypass enhancement tiers (+1, +3, +4, +5) and explicit materials/alignments", () => {
    const actor: StrikeActorState = {
      bab: 10,
      abilityMods: { str: 4, dex: 1, con: 2, int: 0, wis: 0, cha: 0 },
    };

    const makeSword = (id: string, enh: number, extra: Partial<StrikeItemInput> = {}): StrikeItemInput => ({
      id,
      name: `+${enh} Longsword`,
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      enh,
      damageDice: "1d8",
      damageTypes: ["slashing"],
      ...extra,
    });

    const strikes = buildUnifiedStrikes(
      actor,
      [
        makeSword("s1", 1),
        makeSword("s3", 3),
        makeSword("s4", 4),
        makeSword("s5", 5),
        makeSword("s1-holy-mithral", 1, { material: "mithral", specialQualities: ["holy"] }),
      ],
      { includeUnarmed: false },
    );

    const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));
    expect(byId.get("s1")!.drBypassTraits).toEqual(["magic", "slashing"]);
    expect(byId.get("s3")!.drBypassTraits).toEqual(["alchemicalSilver", "coldIron", "magic", "slashing"]);
    expect(byId.get("s4")!.drBypassTraits).toEqual(["adamantine", "alchemicalSilver", "coldIron", "magic", "slashing"]);
    expect(byId.get("s5")!.drBypassTraits).toEqual([
      "adamantine",
      "alchemicalSilver",
      "chaotic",
      "coldIron",
      "evil",
      "good",
      "lawful",
      "magic",
      "slashing",
    ]);
    // Mithral counts as alchemicalSilver + Holy adds good + 2d6 good damage
    expect(byId.get("s1-holy-mithral")!.drBypassTraits).toEqual(["alchemicalSilver", "good", "magic", "slashing"]);
    expect(byId.get("s1-holy-mithral")!.damageSummary).toBe("1d8+5 S + 2d6 Good");
  });

  it("synthesizes TWF Kukri Slayer with light off-hand vs one-handed off-hand penalty math, ITWF/GTWF, and Keen non-stacking", () => {
    const slayer: StrikeActorState = {
      actorId: "slayer-11",
      bab: 11,
      level: 11,
      abilityMods: { str: 2, dex: 5, con: 2, int: 1, wis: 1, cha: 0 },
      weaponChoices: {
        improvedCritical: ["kukri"],
      },
    };

    const mainKukri: StrikeItemInput = {
      id: "kukri-main",
      name: "+2 Keen Agile Kukri",
      type: "weapon",
      equipped: true,
      weaponSubtype: "light",
      held: "1h",
      enh: 2,
      damageDice: "1d4",
      damageTypes: ["slashing"],
      critRange: 18,
      critMultiplier: 2,
      keen: true,
      baseTypes: ["kukri"],
      weaponGroups: ["bladesLight"],
      specialQualities: ["agile", "keen"],
    };

    const offKukri: StrikeItemInput = {
      id: "kukri-off",
      name: "+1 Agile Kukri",
      type: "weapon",
      equipped: true,
      weaponSubtype: "light",
      held: "offhand",
      enh: 1,
      damageDice: "1d4",
      damageTypes: ["slashing"],
      critRange: 18,
      critMultiplier: 2,
      baseTypes: ["kukri"],
      weaponGroups: ["bladesLight"],
      specialQualities: ["agile"],
    };

    const twfStrikes = buildUnifiedStrikes(slayer, [mainKukri, offKukri], {
      weaponFinesse: true,
      twoWeaponFighting: true,
      improvedTwoWeaponFighting: true,
      greaterTwoWeaponFighting: true,
      includeUnarmed: false,
    });

    expect(twfStrikes).toHaveLength(2);
    const main = twfStrikes[0]!;
    const off = twfStrikes[1]!;

    // Light off-hand + TWF feat => -2 / -2 penalties
    // Main-hand: 11 BAB + 5 Dex + 2 enh - 2 TWF = +16 / +11 / +6
    expect(main.iterativeBonuses).toEqual([16, 11, 6]);
    expect(main.damageSummary).toBe("1d4+7 S"); // 5 Dex (Agile 1x) + 2 enh

    // Keen + Improved Critical MUST NOT double-stack (18-20 -> 15-20, never 12-20!)
    expect(main.critRange).toBe("15-20");
    expect(main.breakdown.shadowedThreatExpansions).toHaveLength(1);

    // Off-hand with TWF + ITWF + GTWF: 11 BAB + 5 Dex + 1 enh - 2 TWF = +15 / +10 / +5
    expect(off.iterativeBonuses).toEqual([15, 10, 5]);
    expect(off.attacks.map((a) => a.tag)).toEqual(["OH", "ITWF", "GTWF"]);
    // Off-hand Agile damage: floor(5 * 0.5) = 2 + 1 enh = +3
    expect(off.damageSummary).toBe("1d4+3 S");

    // With Double Slice, off-hand retains full 1.0x ability mod (+5 + 1 = +6)
    const doubleSliceStrikes = buildUnifiedStrikes(slayer, [mainKukri, offKukri], {
      weaponFinesse: true,
      twoWeaponFighting: true,
      improvedTwoWeaponFighting: true,
      doubleSlice: true,
      includeUnarmed: false,
    });
    expect(doubleSliceStrikes[1]!.iterativeBonuses).toEqual([15, 10]); // Only ITWF (no GTWF)
    expect(doubleSliceStrikes[1]!.damageSummary).toBe("1d4+6 S");

    // Non-light (1H) off-hand Longsword increases TWF penalties to -4 / -4 (with TWF feat)
    const offLongsword: StrikeItemInput = {
      id: "ls-off",
      name: "+1 Longsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      held: "offhand",
      enh: 1,
      damageDice: "1d8",
      damageTypes: ["slashing"],
    };
    const heavyOffStrikes = buildUnifiedStrikes(slayer, [mainKukri, offLongsword], {
      weaponFinesse: true,
      twoWeaponFighting: true,
      includeUnarmed: false,
    });
    // Main: 11 BAB + 5 Dex + 2 enh - 4 TWF = +14
    expect(heavyOffStrikes[0]!.iterativeBonuses).toEqual([14, 9, 4]);
    // Off-hand 1H Longsword (not finessable): 11 BAB + 2 Str + 1 enh - 4 TWF = +10 (single off-hand without ITWF)
    expect(heavyOffStrikes[1]!.iterativeBonuses).toEqual([10]);

    // Untrained TWF (no TWF feat) with 1H off-hand: -6 primary / -10 off-hand
    const untrainedStrikes = buildUnifiedStrikes(slayer, [mainKukri, offLongsword], {
      weaponFinesse: true,
      options: ["attack:twf-untrained"],
      includeUnarmed: false,
    });
    expect(untrainedStrikes[0]!.iterativeBonuses[0]).toBe(12); // 11 + 5 + 2 - 6
    expect(untrainedStrikes[1]!.iterativeBonuses[0]).toBe(4); // 11 + 2 + 1 - 10
  });

  it("enforces Weapon Finesse and Fencing Grace Dex-to-hit/dmg (and Paizo FAQ 1H-only / no-TWF guard)", () => {
    const swashbuckler: StrikeActorState = {
      bab: 6,
      abilityMods: { str: 0, dex: 5, con: 2, int: 1, wis: 0, cha: 3 },
    };

    const rapier: StrikeItemInput = {
      id: "rapier-1",
      name: "+1 Rapier",
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      held: "1h",
      enh: 1,
      damageDice: "1d6",
      damageTypes: ["piercing"],
      critRange: 18,
      critMultiplier: 2,
      baseTypes: ["rapier"],
      properties: ["fin"],
    };

    // 1H without TWF: Fencing Grace grants Dex (+5) to hit and damage
    const grace1h = buildUnifiedStrikes(swashbuckler, [rapier], {
      weaponFinesse: true,
      fencingGrace: true,
      includeUnarmed: false,
    })[0]!;
    expect(grace1h.iterativeBonuses).toEqual([12, 7]); // 6 BAB + 5 Dex + 1 enh
    expect(grace1h.damageSummary).toBe("1d6+6 P"); // 5 Dex + 1 enh

    // Switching grip to 2H or enabling TWF disables Fencing Grace damage (falls back to Str +0)
    const grace2h = buildUnifiedStrikes(swashbuckler, [rapier], {
      weaponFinesse: true,
      fencingGrace: true,
      gripOverrides: { "rapier-1": "2h" },
      includeUnarmed: false,
    })[0]!;
    expect(grace2h.damageSummary).toBe("1d6+1 P");

    const graceTwf = buildUnifiedStrikes(swashbuckler, [rapier], {
      weaponFinesse: true,
      fencingGrace: true,
      twoWeaponFighting: true,
      includeUnarmed: false,
    })[0]!;
    expect(graceTwf.damageSummary).toBe("1d6+1 P");
  });

  it("synthesizes Pure Archer Ranger with Rapid Shot + Manyshot + Clustered Shots + Deadly Aim + Composite Str + Ammo", () => {
    const ranger: StrikeActorState = {
      actorId: "ranger-12",
      bab: 12,
      level: 12,
      abilityMods: { str: 4, dex: 6, con: 2, int: 0, wis: 2, cha: 0 },
    };

    const compositeBow: StrikeItemInput = {
      id: "bow-1",
      name: "+3 Composite Longbow (+3 Str)",
      type: "weapon",
      equipped: true,
      weaponSubtype: "ranged",
      enh: 3,
      damageDice: "1d8",
      damageTypes: ["piercing"],
      critRange: 20,
      critMultiplier: 3,
      baseTypes: ["longbow"],
      weaponGroups: ["bows"],
      isComposite: true,
      compositeStrCap: 3, // Actor has +4 Str, capped at +3 by bow rating!
      rangeIncrementFt: 110,
      ammo: {
        itemId: "ammo-cold-iron",
        name: "Cold Iron Arrows",
        remaining: 40,
        material: "coldIron",
      },
    };

    const strikes = buildUnifiedStrikes(ranger, [compositeBow], {
      rapidShot: true,
      manyshot: true,
      clusteredShots: true,
      deadlyAim: true,
      pointBlankShot: true,
      includeUnarmed: false,
    });

    expect(strikes).toHaveLength(1);
    const bow = strikes[0]!;

    // Attack: 12 BAB + 6 Dex + 3 enh + 1 PBS - 4 Deadly Aim - 2 Rapid Shot = +16
    // Full attack: +16 (Manyshot 2x) / +16 (Rapid Shot) / +11 / +6
    expect(bow.iterativeBonuses).toEqual([16, 16, 11, 6]);
    expect(bow.attacks[0]!.kind).toBe("manyshot");
    expect(bow.attacks[0]!.manyshot).toBe(true);
    expect(bow.attacks[0]!.projectiles).toBe(2);
    expect(bow.attacks[1]!.kind).toBe("rapid-shot");
    expect(bow.attacks[1]!.projectiles).toBe(1);
    expect(bow.manyshotFirstStrike).toBe(true);
    expect(bow.clusteredShots).toBe(true);
    expect(bow.traits).toContain("clustered-shots");
    expect(bow.traits).toContain("manyshot");

    // Damage: 1d8 + 3 Str (composite cap) + 3 enh + 8 Deadly Aim + 1 PBS = 1d8+15 P
    expect(bow.damageSummary).toBe("1d8+15 P");
    expect(bow.critSummary).toBe("20/×3");
    expect(bow.ammo).toEqual({
      itemId: "ammo-cold-iron",
      name: "Cold Iron Arrows",
      remaining: 40,
      capacity: null,
      perShot: 1,
    });
    expect(bow.rangeIncrementFt).toBe(110);
    expect(bow.drBypassTraits).toEqual(["alchemicalSilver", "coldIron", "magic", "piercing"]);

    // Verify Crossbow never activates Manyshot and never adds Str damage
    const crossbow: StrikeItemInput = {
      id: "xbow-1",
      name: "+1 Heavy Crossbow",
      type: "weapon",
      equipped: true,
      weaponSubtype: "ranged",
      enh: 1,
      damageDice: "1d10",
      damageTypes: ["piercing"],
      critRange: 19,
      critMultiplier: 2,
    };
    const xbowStrike = buildUnifiedStrikes(ranger, [crossbow], {
      manyshot: true,
      includeUnarmed: false,
    })[0]!;
    expect(xbowStrike.manyshotFirstStrike).toBe(false);
    expect(xbowStrike.attacks[0]!.projectiles).toBe(1);
    expect(xbowStrike.damageSummary).toBe("1d10+1 P"); // +1 enh only, zero Str!
  });

  it("synthesizes Natural-Attack Cave Druid (primary + secondary -5, zero BAB iteratives, melded gear, sole 1.5x Str)", () => {
    const caveWildShape: PolymorphFormRule = {
      key: "PolymorphForm",
      subschoolTag: "wild-shape",
      formName: "Cave Predator (Large)",
      targetSize: "lg",
      abilityBonuses: { str: { value: 4, bonusType: "size" } },
      naturalArmorBonus: 4,
      reachFt: 10,
      naturalAttacks: [
        { name: "Bite", dice: "1d8", damageTypes: ["bludgeoning", "piercing", "slashing"], primary: true, count: 1, limbId: "head" },
        { name: "Claws", dice: "1d6", damageTypes: ["slashing"], primary: true, count: 2, limbId: "arms" },
        { name: "Tail Slap", dice: "1d6", damageTypes: ["bludgeoning"], primary: false, count: 1, limbId: "tail" },
      ],
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: true,
      suppressNonPolymorphSizeSpells: true,
    };

    const caveDruid: StrikeActorState = {
      actorId: "cave-druid-8",
      bab: 6, // Would produce 2 BAB iteratives (+6/+1) on weapons, MUST produce ZERO BAB iteratives on naturals!
      level: 8,
      size: "lg",
      reachFt: 10,
      abilityMods: { str: 5, dex: 2, con: 3, int: 0, wis: 4, cha: -1 },
      activePolymorph: caveWildShape,
      attackerDrTraits: ["magic"], // Bestiary UMR DR/magic natural attack inheritance
    };

    const quarterstaff: StrikeItemInput = {
      id: "wep-staff",
      name: "+1 Quarterstaff",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      enh: 1,
      damageDice: "1d6",
      damageTypes: ["bludgeoning"],
    };

    const strikes = buildUnifiedStrikes(caveDruid, [quarterstaff], {
      includeUnarmed: false,
    });

    // Equipped Quarterstaff is melded by Wild Shape and omitted; 3 polymorph natural strikes appear
    expect(strikes.map((s) => s.label)).toEqual(["Bite", "Claws (×2)", "Tail Slap"]);

    const [bite, claws, tail] = strikes;
    // Primary Bite: 6 BAB + 5 Str - 1 Large = +10 (single attack, NO +5 BAB iterative!)
    expect(bite!.iterativeBonuses).toEqual([10]);
    expect(bite!.isNaturalPrimary).toBe(true);
    expect(bite!.damageSummary).toBe("1d8+5 B/P/S");
    expect(bite!.drBypassTraits).toContain("magic");

    // Primary 2 Claws: 2 attacks both at +10, NO BAB iteratives
    expect(claws!.iterativeBonuses).toEqual([10, 10]);
    expect(claws!.isNaturalPrimary).toBe(true);
    expect(claws!.damageSummary).toBe("1d6+5 S");

    // Secondary Tail Slap: -5 attack (+5), 0.5x Str = floor(5 * 0.5) = +2
    expect(tail!.iterativeBonuses).toEqual([5]);
    expect(tail!.isNaturalPrimary).toBe(false);
    expect(tail!.damageSummary).toBe("1d6+2 B");

    // With Multiattack, secondary penalty reduces from -5 to -2 (+8)
    const multiStrikes = buildUnifiedStrikes(caveDruid, [quarterstaff], {
      multiattack: true,
      includeUnarmed: false,
    });
    expect(multiStrikes[2]!.iterativeBonuses).toEqual([8]);

    // With Haste, +1 applies to all attacks and ONLY the first primary natural attack gets the extra Haste swing
    const hastedStrikes = buildUnifiedStrikes(caveDruid, [quarterstaff], {
      haste: true,
      includeUnarmed: false,
    });
    expect(hastedStrikes[0]!.iterativeBonuses).toEqual([11, 11]); // Bite + Haste extra
    expect(hastedStrikes[1]!.iterativeBonuses).toEqual([11, 11]); // 2 Claws (no duplicated Haste extra)
    expect(hastedStrikes[2]!.iterativeBonuses).toEqual([6]); // Tail Slap (+1 Haste, -5 secondary)

    // Sole natural attack (only 1 natural attack total) gets 1.5x Str and 1.5x Power Attack (Bestiary UMR p. 302)
    const soleDruid: StrikeActorState = {
      bab: 8,
      size: "med",
      abilityMods: { str: 6, dex: 2, con: 2, int: 0, wis: 4, cha: 0 },
    };
    const soleBiteItem: StrikeItemInput = {
      id: "nat-bite",
      name: "Bite",
      type: "attack",
      subType: "natural",
      naturalPrimary: true,
      naturalCount: 1,
      damageDice: "2d6",
      damageTypes: ["bludgeoning", "piercing", "slashing"],
    };
    const soleStrike = buildUnifiedStrikes(soleDruid, [soleBiteItem], {
      powerAttack: true,
      includeUnarmed: false,
    })[0]!;
    // Attack: 8 BAB + 6 Str - 3 PA = +11 (no BAB iterative!)
    expect(soleStrike.iterativeBonuses).toEqual([11]);
    // Damage: 1.5x Str (+9) + 1.5x PA (3*2*1.5 = +9) = +18
    expect(soleStrike.damageSummary).toBe("2d6+18 B/P/S");
  });

  it("syncs live weapon upgrades with zero drift and respects equipped state over showInCombat", () => {
    const actor: StrikeActorState = {
      bab: 8,
      abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
    };

    const stashedWeapon: StrikeItemInput = {
      id: "wep-stashed",
      name: "Backpack Dagger",
      type: "weapon",
      equipped: false,
      weaponSubtype: "light",
      damageDice: "1d4",
      damageTypes: ["piercing"],
    };

    const liveSword: StrikeItemInput = {
      id: "wep-ls",
      name: "+1 Longsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      held: "1h",
      enh: 1,
      damageDice: "1d8",
      damageTypes: ["slashing"],
      critRange: 19,
      critMultiplier: 2,
      system: { showInCombat: false },
    };

    const initial = buildUnifiedStrikes(actor, [liveSword, stashedWeapon], { includeUnarmed: false });
    expect(initial).toHaveLength(1);
    expect(initial[0]!.iterativeBonuses).toEqual([13, 8]); // 8 BAB + 4 Str + 1 enh
    expect(initial[0]!.damageSummary).toBe("1d8+5 S");
    expect(initial[0]!.drBypassTraits).toEqual(["magic", "slashing"]);

    // Upgrade the inventory weapon in place to +3 Flaming Adamantine & switch to 2H grip
    const upgradedSword: StrikeItemInput = {
      ...liveSword,
      name: "+3 Flaming Adamantine Longsword",
      enh: 3,
      held: "2h",
      material: "adamantine",
      specialQualities: ["flaming"],
    };

    const afterUpgrade = buildUnifiedStrikes(actor, [upgradedSword, stashedWeapon], {
      powerAttack: true,
      includeUnarmed: false,
    });
    expect(afterUpgrade).toHaveLength(1);
    // Attack: 8 BAB + 4 Str + 3 enh - 3 PA = +12 / +7
    expect(afterUpgrade[0]!.iterativeBonuses).toEqual([12, 7]);
    // Damage: 1d8 + 6 (1.5x Str) + 3 enh + 9 (1.5x PA) = 1d8+18 S + 1d6 Fire
    expect(afterUpgrade[0]!.damageSummary).toBe("1d8+18 S + 1d6 Fire");
    expect(afterUpgrade[0]!.drBypassTraits).toEqual([
      "adamantine",
      "alchemicalSilver",
      "coldIron",
      "magic",
      "slashing",
    ]);

    // Broken condition immediately applies -2 attack/damage and forces 20/x2 crit
    const brokenSword: StrikeItemInput = { ...liveSword, broken: true };
    const afterBroken = buildUnifiedStrikes(actor, [brokenSword], { includeUnarmed: false })[0]!;
    expect(afterBroken.iterativeBonuses).toEqual([11, 6]);
    expect(afterBroken.damageSummary).toBe("1d8+3 S");
    expect(afterBroken.critSummary).toBe("20/×2");
  });

  it("detects and deduplicates legacy cloned Attack items without suppressing natural or standalone attacks", () => {
    const items: StrikeItemInput[] = [
      {
        id: "wep-ls-1",
        name: "+2 Flaming Longsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        enh: 2,
        damageDice: "1d8",
        damageTypes: ["slashing"],
        baseTypes: ["longsword"],
        specialQualities: ["flaming"],
        childIds: ["atk-linked"],
      },
      {
        id: "atk-linked",
        name: "+1 Longsword",
        type: "attack",
        subType: "weapon",
        enh: 1,
        damageDice: "1d8",
        damageTypes: ["slashing"],
        baseTypes: ["longsword"],
      },
      {
        id: "wep-bow-1",
        name: "+2 Composite Longbow",
        type: "weapon",
        equipped: true,
        weaponSubtype: "ranged",
        enh: 2,
        damageDice: "1d8",
        damageTypes: ["piercing"],
        baseTypes: ["longbow"],
      },
      {
        id: "atk-unlinked-clone",
        name: "+1 Composite Longbow",
        type: "attack",
        subType: "weapon",
        enh: 1,
        damageDice: "1d8",
        damageTypes: ["piercing"],
        baseTypes: ["longbow"],
      },
      {
        id: "atk-natural-bite",
        name: "Bite",
        type: "attack",
        subType: "natural",
        naturalPrimary: true,
        damageDice: "1d6",
        damageTypes: ["piercing"],
      },
      {
        id: "atk-standalone-dart",
        name: "Acid Dart",
        type: "attack",
        subType: "misc",
        weaponSubtype: "ranged",
        damageDice: "1d6",
        damageTypes: ["acid"],
      },
    ];

    const redundant = detectRedundantLegacyAttacks(items);
    expect(redundant).toHaveLength(2);

    const linkedMatch = redundant.find((m) => m.legacyAttackId === "atk-linked")!;
    expect(linkedMatch.matchedWeaponId).toBe("wep-ls-1");
    expect(linkedMatch.matchReason).toBe("linked-child");
    expect(linkedMatch.hasDrift).toBe(true);
    expect(linkedMatch.driftFields).toEqual(expect.arrayContaining(["name", "enh", "qualities"]));

    const baseMatch = redundant.find((m) => m.legacyAttackId === "atk-unlinked-clone")!;
    expect(baseMatch.matchedWeaponId).toBe("wep-bow-1");
    expect(baseMatch.matchReason).toBe("base-weapon-match");
    expect(baseMatch.hasDrift).toBe(true);
    expect(baseMatch.driftFields).toEqual(expect.arrayContaining(["name", "enh"]));

    const actor: StrikeActorState = {
      bab: 6,
      abilityMods: { str: 3, dex: 3, con: 2, int: 0, wis: 0, cha: 0 },
    };
    const strikes = buildUnifiedStrikes(actor, items, { includeUnarmed: false });

    // Only live equipped weapons + natural Bite + standalone Acid Dart appear; both stale clones hidden!
    expect(strikes.map((s) => s.sourceItemId)).toEqual([
      "wep-ls-1",
      "wep-bow-1",
      "atk-standalone-dart",
      "atk-natural-bite",
    ]);
  });

  it("integrates directly with ActorPreparationPipeline (Stages 1-5), BonusLedger shadowing, and EitR maneuvers", () => {
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare({
      actorId: "paladin-10",
      rulesetVariant: "eitr_2021",
      bab: 10,
      level: 10,
      baseSize: "med",
      baseAbilities: { str: 20, dex: 16, con: 14, int: 10, wis: 10, cha: 16 },
      baseRollContext: { options: new Set<string>(), values: new Map() },
      rules: [
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: 4,
          bonusType: "enhancement",
          sourceTag: "spell:greater-magic-weapon",
          label: "Greater Magic Weapon (+4)",
          predicate: ["item:base:longsword"],
        },
        {
          key: "FlatModifier",
          selector: "attack",
          value: 2,
          bonusType: "morale",
          sourceTag: "spell:heroism",
          label: "Heroism",
        },
        {
          key: "FlatModifier",
          selector: "attack",
          value: 1,
          bonusType: "morale",
          sourceTag: "spell:bless",
          label: "Bless",
        },
      ],
    });

    const longsword: StrikeItemInput = {
      id: "wep-paladin-ls",
      name: "+2 Longsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      enh: 2,
      damageDice: "1d8",
      damageTypes: ["slashing"],
      baseTypes: ["longsword"],
    };

    const strikes = buildUnifiedStrikes(
      {
        bab: 10,
        abilityMods: prepared.stage2.abilityMods,
        rulesetVariant: "eitr_2021",
        preparedState: prepared,
        enabledManeuvers: ["trip", "hamstring"],
      },
      [longsword],
      { includeUnarmed: true },
    );

    const lsStrike = strikes.find((s) => s.sourceItemId === "wep-paladin-ls")!;
    // 10 BAB + 5 Str + 4 GMW (overrides +2 enh!) + 2 Heroism (overrides +1 Bless!) = +21 / +16
    expect(lsStrike.iterativeBonuses).toEqual([21, 16]);
    expect(lsStrike.shadowed.map((s) => s.sourceTag)).toEqual(
      expect.arrayContaining(["weapon:enh:wep-paladin-ls", "spell:bless"]),
    );

    // Unarmed Strike + Trip + Hamstring (EitR 2021 enabled!)
    const unarmed = strikes.find((s) => s.category === "unarmed")!;
    expect(unarmed.damageSummary).toBe("1d3+5 B");
    expect(unarmed.traits).toContain("nonlethal");

    const trip = strikes.find((s) => s.maneuverId === "trip")!;
    expect(trip.iterativeBonuses).toEqual([19]); // 10 BAB + 5 Str + 2 weapon enh + 2 Heroism

    const hamstring = strikes.find((s) => s.maneuverId === "hamstring")!;
    expect(hamstring).toBeDefined();

    // Under paizo_1pp, EitR-only Hamstring is cleanly gated out
    const paizo1ppStrikes = buildUnifiedStrikes(
      {
        bab: 10,
        abilityMods: { str: 5, dex: 3, con: 2, int: 0, wis: 0, cha: 3 },
        rulesetVariant: "paizo_1pp",
        enabledManeuvers: ["trip", "hamstring"],
      },
      [longsword],
      { includeUnarmed: false },
    );
    expect(paizo1ppStrikes.some((s) => s.maneuverId === "hamstring")).toBe(false);
    expect(paizo1ppStrikes.some((s) => s.maneuverId === "trip")).toBe(true);
  });

  it("prepares clean ApplicationV2 context and renders zero-clutter strikes-next.hbs with click-to-inspect disclosure", () => {
    expect(STRIKES_NEXT_PART_CONFIG.id).toBe("strikes");
    expect(STRIKES_NEXT_PART_CONFIG.template).toBe(STRIKES_NEXT_TEMPLATE);

    const actor: StrikeActorState = {
      bab: 11,
      abilityMods: { str: 5, dex: 3, con: 2, int: 0, wis: 1, cha: 0 },
      enabledManeuvers: ["trip", "disarm"],
      bonusEntries: [
        { target: "attack", value: 2, bonusType: "morale", sourceTag: "spell:heroism", sourceLabel: "Heroism" },
        { target: "attack", value: 1, bonusType: "morale", sourceTag: "spell:bless", sourceLabel: "Bless" },
      ],
    };

    const items: StrikeItemInput[] = [
      {
        id: "wep-ls",
        name: "+2 Longsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        held: "1h",
        enh: 2,
        damageDice: "1d8",
        damageTypes: ["slashing"],
        critRange: 19,
        critMultiplier: 2,
      },
      {
        id: "wep-bow",
        name: "+1 Longbow",
        type: "weapon",
        equipped: true,
        weaponSubtype: "ranged",
        enh: 1,
        damageDice: "1d8",
        damageTypes: ["piercing"],
        critRange: 20,
        critMultiplier: 3,
        ammo: { name: "Arrows", remaining: 24 },
      },
    ];

    const templateSrc = fs.readFileSync(
      path.join(REPO_ROOT, "public/templates/actors/parts/strikes-next.hbs"),
      "utf8",
    );

    // 1. Default collapsed state: zero breakdown drawer, zero tooltips, zero counts/banners
    const collapsedCtx = prepareStrikesContext({
      actorState: actor,
      items,
      rollOptions: { includeUnarmed: true },
    });

    expect(collapsedCtx.hasStrikes).toBe(true);
    expect(collapsedCtx.strikes).toHaveLength(3); // Longsword, Longbow, Unarmed Strike
    expect(collapsedCtx.hasManeuvers).toBe(true);
    expect(collapsedCtx.maneuvers.map((m) => m.label)).toEqual(["Trip", "Disarm"]);

    const lsRow = collapsedCtx.strikes[0]!;
    expect(lsRow.iterativeSummary).toBe("+20 / +15 / +10");
    expect(lsRow.damageSummary).toBe("1d8+7 S");
    expect(lsRow.showGripControl).toBe(true);
    expect(lsRow.showAmmoControl).toBe(false);
    expect(lsRow.isInspected).toBe(false);
    expect(lsRow.inspect).toBeNull();

    const bowRow = collapsedCtx.strikes[1]!;
    expect(bowRow.showGripControl).toBe(false);
    expect(bowRow.showAmmoControl).toBe(true);
    expect(bowRow.ammoLabel).toBe("24");

    const collapsedHtml = renderSimpleHandlebars(templateSrc, collapsedCtx as unknown as Record<string, unknown>);
    expect(collapsedHtml).toContain("+20");
    expect(collapsedHtml).toContain("1d8+7 S");
    expect(collapsedHtml).toContain('data-action="inspect-strike"');
    expect(collapsedHtml).toContain('data-action="roll-strike-attack"');
    expect(collapsedHtml).toContain('data-action="roll-strike-damage"');
    expect(collapsedHtml).toContain('data-action="set-strike-grip"');
    expect(collapsedHtml).not.toContain("pf1-next-strike-drawer");
    expect(collapsedHtml).not.toContain("data-tooltip");
    expect(collapsedHtml).not.toMatch(/rules loaded|modifiers active/i);

    // 2. Click-to-inspect disclosure: opens drawer ONLY for the inspected strike
    const nextInspectedId = toggleInspectedStrike(collapsedCtx.inspectedStrikeId, lsRow.id);
    expect(nextInspectedId).toBe("strike:wep-ls");
    expect(toggleInspectedStrike(nextInspectedId, lsRow.id)).toBeNull();

    const inspectedCtx = prepareStrikesContext({
      actorState: actor,
      items,
      rollOptions: { includeUnarmed: true },
      inspectedStrikeId: nextInspectedId,
    });

    expect(inspectedCtx.strikes[0]!.isInspected).toBe(true);
    expect(inspectedCtx.strikes[0]!.inspect).not.toBeNull();
    expect(inspectedCtx.strikes[0]!.inspect!.hasShadowed).toBe(true);
    expect(inspectedCtx.strikes[1]!.inspect).toBeNull();

    const inspectedHtml = renderSimpleHandlebars(templateSrc, inspectedCtx as unknown as Record<string, unknown>);
    expect(inspectedHtml).toContain('data-strike-drawer="strike:wep-ls"');
    expect(inspectedHtml).toContain("Crit 19-20/×2");
    expect(inspectedHtml).toContain("Heroism");
    expect(inspectedHtml).toContain("Bless");
    expect(inspectedHtml).toContain("Non-Stacking");

    // 3. Action handlers wire cleanly without Foundry globals
    const onRollAttack = vi.fn();
    const onSetGrip = vi.fn();
    const onInspectStrike = vi.fn();
    const handlers = createStrikesActionHandlers({
      onRollAttack,
      onSetGrip,
      onInspectStrike,
    });

    handlers["roll-strike-attack"]!({ shiftKey: false }, { dataset: { strikeId: "strike:wep-ls", attackIndex: "1" } });
    expect(onRollAttack).toHaveBeenCalledWith({ strikeId: "strike:wep-ls", attackIndex: 1, skipDialog: true });

    handlers["roll-strike-attack"]!({ shiftKey: true }, { dataset: { strikeId: "strike:wep-ls", attackIndex: "0" } });
    expect(onRollAttack).toHaveBeenCalledWith({ strikeId: "strike:wep-ls", attackIndex: 0, skipDialog: false });

    handlers["set-strike-grip"]!({}, { dataset: { strikeId: "strike:wep-ls", itemId: "wep-ls", grip: "2h" } });
    expect(onSetGrip).toHaveBeenCalledWith({ strikeId: "strike:wep-ls", itemId: "wep-ls", grip: "2h" });

    handlers["inspect-strike"]!({}, { dataset: { strikeId: "strike:wep-ls" } });
    expect(onInspectStrike).toHaveBeenCalledWith({ strikeId: "strike:wep-ls" });

    // 4. CSS stylesheet uses root `--pf1n-*` tokens, container queries, and reduced motion
    const cssSrc = fs.readFileSync(path.join(REPO_ROOT, "css/next/strikes.css"), "utf8");
    expect(cssSrc).toContain(".pf1-next-strikes");
    expect(cssSrc).toContain("var(--pf1n-");
    expect(cssSrc).not.toContain("--strike-");
    expect(cssSrc).toContain("@container");
    expect(cssSrc).toContain("prefers-reduced-motion");
  });

  it("enforces PF1e RAW edge cases: negative Str (no 1.5x), light 2H guard, non-composite bow Str penalty, and thrown weapons", () => {
    const weakActor: StrikeActorState = {
      bab: 4,
      abilityMods: { str: -2, dex: 4, con: 1, int: 0, wis: 0, cha: 0 },
    };

    const greatsword: StrikeItemInput = {
      id: "wep-weak-gs",
      name: "Greatsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      damageDice: "2d6",
      damageTypes: ["slashing"],
    };
    const regularBow: StrikeItemInput = {
      id: "wep-regular-bow",
      name: "Longbow",
      type: "weapon",
      equipped: true,
      weaponSubtype: "ranged",
      damageDice: "1d8",
      damageTypes: ["piercing"],
      baseTypes: ["longbow"],
      weaponGroups: ["bows"],
    };
    const dagger: StrikeItemInput = {
      id: "wep-dagger",
      name: "Dagger",
      type: "weapon",
      equipped: true,
      weaponSubtype: "light",
      damageDice: "1d4",
      damageTypes: ["piercing", "slashing"],
      properties: ["thr"],
    };

    const strikes = buildUnifiedStrikes(weakActor, [greatsword, regularBow, dagger], {
      gripOverrides: { "wep-dagger": "thrown" },
      includeUnarmed: false,
    });

    // Negative Str stays -2 on 2H Greatsword (never multiplied to -3!)
    expect(strikes[0]!.damageSummary).toBe("2d6-2 S");
    // Non-composite bow still applies Str penalty (-2) per CRB p. 143
    expect(strikes[1]!.damageSummary).toBe("1d8-2 P");
    // Thrown Dagger uses Dex to hit (+4 + 4 = +8) and Str to damage (-2)
    expect(strikes[2]!.grip).toBe("thrown");
    expect(strikes[2]!.iterativeBonuses).toEqual([8]);
    expect(strikes[2]!.damageSummary).toBe("1d4-2 P/S");

    // Strong actor trying to wield a light weapon 2H still gets 1.0x Str (CRB p. 141) and non-composite bow gets +0 Str
    const strongActor: StrikeActorState = {
      bab: 4,
      abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
    };
    const strongStrikes = buildUnifiedStrikes(strongActor, [regularBow, dagger], {
      gripOverrides: { "wep-dagger": "2h" },
      powerAttack: true,
      includeUnarmed: false,
    });
    // Non-composite bow gets 0 positive Str
    expect(strongStrikes[0]!.damageSummary).toBe("1d8 P");
    // Light Dagger forced to 2H still gets 1.0x Str (+4) + 1.0x PA (+4) = +8 (NOT 1.5x!)
    expect(strongStrikes[1]!.damageSummary).toBe("1d4+8 P/S");
  });

  it("assigns the bundled unarmed strike icon in buildUnifiedStrikes, prepareStrikesContext, and strikes-next.hbs", () => {
    const actor: StrikeActorState = {
      bab: 3,
      abilityMods: { str: 2, dex: 1, con: 1, int: 0, wis: 0, cha: 0 },
    };

    // Exact case-sensitive asset check on disk under public/
    const relIconPath = DEFAULT_UNARMED_STRIKE_IMG.replace(/^systems\/pf1-next\//, "");
    const iconDir = path.join(REPO_ROOT, "public", path.dirname(relIconPath));
    const iconBase = path.basename(relIconPath);
    expect(fs.readdirSync(iconDir)).toContain(iconBase);

    const strikes = buildUnifiedStrikes(actor, [], { includeUnarmed: true });
    const unarmed = strikes.find((s) => s.category === "unarmed")!;
    expect(unarmed).toBeDefined();
    expect(unarmed.img).toBe(DEFAULT_UNARMED_STRIKE_IMG);

    const ctx = prepareStrikesContext({ actorState: actor, items: [], strikes });
    const unarmedRow = ctx.strikes.find((row) => row.category === "unarmed")!;
    expect(unarmedRow.img).toBe(DEFAULT_UNARMED_STRIKE_IMG);

    const templatePath = path.join(REPO_ROOT, "public/templates/actors/parts/strikes-next.hbs");
    const template = fs.readFileSync(templatePath, "utf8");
    const html = renderSimpleHandlebars(template, ctx as unknown as Record<string, unknown>);
    expect(html).toContain(`<img class="pf1-next-strike-icon" src="${DEFAULT_UNARMED_STRIKE_IMG}"`);

    // Precomputed unarmed strikes without an explicit img also fall back to DEFAULT_UNARMED_STRIKE_IMG
    const { img: _omitted, ...unarmedWithoutImg } = unarmed;
    const fallbackCtx = prepareStrikesContext({
      actorState: actor,
      items: [],
      strikes: [unarmedWithoutImg],
    });
    expect(fallbackCtx.strikes[0]!.img).toBe(DEFAULT_UNARMED_STRIKE_IMG);
  });
});
