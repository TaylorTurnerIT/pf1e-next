import { describe, expect, it } from "vitest";
import { isConditionOrTraitImmune, escalateCondition } from "../../module/combat-next/conditions-next";
import {
  buildSpellTargetInputFromToken,
  buildTargetCombatProfileFromToken,
  extractActorDefenses,
} from "../../module/combat-next/target-defense-adapter";
import { resolveAction, createSequenceRng } from "../../module/combat-next/action-resolver";
import { resolveSpellCast, createSequenceRng as createSpellRng } from "../../module/combat-next/spell-resolver";
import { buildUnifiedStrikes } from "../../module/combat-next/strike-factory";
import { computeNeededConcentrationRolls } from "../../module/ux-next/sheets/character-sheet";
import { buildCharacterScopedToggles } from "../../module/ux-next/sheets/roll-options-dock";
import { filterStancesForStrike } from "../../module/ux-next/sheets/friction-helpers";
import { stepDamageDie } from "../../module/rules/elements/damage-dice";
import { POLYMORPH_FORM_CATALOG } from "../../module/combat-next/polymorph-manager";
import {
  BUILDER_CLASSES,
  createCharacterBuilderState,
  prepareCharacterBuilderContext,
} from "../../module/ux-next/apps/character-builder";
import { DEFAULT_ACTOR_PREPARATION_PIPELINE } from "../../module/rules/pipeline";
import { adaptCanvasTokenToTactical } from "../../module/ux-next/canvas/tactical-overlay-controller";
import {
  adaptFoundryTokenToTactical,
  extractStrikeItemInput,
  buildPipelineBundleFromActor,
  synthesizeActorStanceRules,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { extractSpellActionProfile } from "../../module/applications/actor/alt-spell-bridge.mjs";
// @ts-expect-error untyped upstream utility module
import { parseAndFormatResistanceEntry } from "../../module/utils/internal.mjs";

describe("Audit Remediation Systemic Regressions", () => {
  it("formats conjunction DR entries with 'and' instead of hardcoding 'or'", () => {
    const mockConfig = {
      damageResistances: { bludgeoning: "Bludgeoning", magic: "Magic", silver: "Silver" },
    };
    const prevPf1 = (globalThis as Record<string, unknown>).pf1;
    const prevGame = (globalThis as Record<string, unknown>).game;
    (globalThis as Record<string, unknown>).pf1 = {
      config: mockConfig,
      registry: {
        damageTypes: new Map([["bludgeoning", { name: "Bludgeoning" }], ["magic", { name: "Magic" }]]),
        materials: new Map([["silver", { name: "Silver" }]]),
      },
      utils: {
        i18n: {
          join: (arr: string[], type: string) => arr.join(type === "c" ? " and " : " or "),
        },
      },
    };
    (globalThis as Record<string, unknown>).game = {
      i18n: {
        lang: "en",
        localize: (k: string) => k,
        format: (_k: string, d: Record<string, string>) => `${d.amount}/${d.type}`,
      },
    };
    try {
      const conj = parseAndFormatResistanceEntry(
        { amount: 15, types: ["bludgeoning", "magic"], operator: "and" },
        "dr",
      );
      const disj = parseAndFormatResistanceEntry(
        { amount: 15, types: ["good", "silver"], operator: "or" },
        "dr",
      );
      expect(conj.toLowerCase()).toContain("and");
      expect(conj.toLowerCase()).not.toContain(" or ");
      expect(disj.toLowerCase()).toContain("or");
    } finally {
      (globalThis as Record<string, unknown>).pf1 = prevPf1;
      (globalThis as Record<string, unknown>).game = prevGame;
    }
  });

  it("checks raw sleep & mind-affecting condition immunities before canonical aliasing", () => {
    expect(isConditionOrTraitImmune("sleep", ["sleep"])).toBe(true);
    expect(isConditionOrTraitImmune("unconscious", ["sleep"])).toBe(false);
    expect(isConditionOrTraitImmune("shaken", ["mind-affecting"])).toBe(true);
    const esc = escalateCondition([], "shaken", { immunities: ["mindAffecting"] });
    expect(esc.blockedByImmunity).toBe(true);
    expect(esc.applied).toBeNull();
  });

  it("extracts Force Mage Armor/Shield/Bracers into incorporealTouchAc and parses word-boundary Regeneration", () => {
    const actor = {
      id: "wiz-1",
      name: "Aurelius",
      type: "character",
      system: {
        attributes: {
          ac: { normal: { total: 22 }, touch: { total: 14 }, flatFooted: { total: 18 } },
          cmd: { total: 20, flatFootedTotal: 16 },
          savingThrows: { fort: { total: 8 }, ref: { total: 8 }, will: { total: 12 } },
        },
        traits: {
          regen: "5 (good weapons, good spells)",
          creatureTypes: ["outsider"],
          creatureSubtypes: ["devil"],
        },
      },
      items: [
        {
          id: "b1",
          name: "Mage Armor",
          type: "buff",
          system: { active: true, changes: [{ target: "aac", formula: "4", value: 4 }] },
        },
        {
          id: "b2",
          name: "Shield",
          type: "buff",
          system: { active: true, changes: [{ target: "sac", formula: "4", value: 4 }] },
        },
      ],
    };
    const defs = extractActorDefenses(actor);
    expect(defs.ghostTouchArmorBonus).toBe(8);
    expect(defs.regeneration).toEqual({ amount: 5, suppressedBy: ["good"] });

    const profile = buildTargetCombatProfileFromToken({ id: "tok-1", actor });
    expect(profile?.incorporealTouchAc).toBe(22);
    expect(profile?.defense?.regeneration).toEqual({ amount: 5, suppressedBy: ["good"] });
  });

  it("enforces Swarm crit, combat-maneuver, single-target spell immunity and +50% AoE vulnerability", () => {
    const swarmActor = {
      id: "wasp-1",
      name: "Wasp Swarm",
      type: "npc",
      system: {
        abilities: { int: { total: null } },
        attributes: {
          ac: { normal: { total: 15 }, touch: { total: 15 }, flatFooted: { total: 14 } },
          cmd: { total: 10 },
          savingThrows: { fort: { total: 5 }, ref: { total: 3 }, will: { total: 3 } },
        },
        traits: { size: { base: "dim", value: 1 }, creatureTypes: ["vermin"], creatureSubtypes: ["swarm"], ci: ["mindAffecting"] },
      },
      items: [{ id: "st-1", name: "Swarm traits", type: "feat", system: {} }],
    };

    const combatProfile = buildTargetCombatProfileFromToken({ id: "sw-tok", actor: swarmActor })!;
    expect(combatProfile.defense?.swarmSize).toBe("diminutive");
    expect(combatProfile.defense?.immuneCritical).toBe(true);

    const tripRes = resolveAction({
      actionName: "Trip",
      attackKind: "maneuver",
      maneuverType: "trip",
      baseAttackBonus: 20,
      damageInstances: [],
      target: combatProfile,
      rng: createSequenceRng([20]),
    });
    expect(tripRes.attacks[0]!.hitStatus).toBe("miss");

    const spellTarget = buildSpellTargetInputFromToken({ id: "sw-tok", disposition: -1, actor: swarmActor })!;
    expect(spellTarget.mindless).toBe(true);

    // Single-target spell is blocked against Swarm
    const mmRes = resolveSpellCast({
      spellName: "Magic Missile",
      spellLevel: 1,
      caster: { name: "Wizard", casterLevel: 5 },
      sr: true,
      damageParts: [{ amount: 10, damageType: "force" }],
      targets: [spellTarget],
      rng: createSpellRng([10]),
    });
    expect(mmRes.outcomes[0]!.affected).toBe(false);
    expect(mmRes.outcomes[0]!.finalHpDamage).toBe(0);

    // AoE Fireball deals +50% vs Swarm!
    const fbRes = resolveSpellCast({
      spellName: "Fireball",
      spellLevel: 3,
      caster: { name: "Wizard", casterLevel: 6 },
      sr: true,
      save: { type: "ref", dc: 20, effect: "half" },
      template: { type: "burst", distance: 20 },
      damageParts: [{ amount: 20, damageType: "fire" }],
      targets: [spellTarget],
      rng: createSpellRng([2]),
    });
    expect(fbRes.outcomes[0]!.affected).toBe(true);
    expect(fbRes.outcomes[0]!.finalHpDamage).toBe(30);
  });

  it("heals living targets on Heal spells, boosts Intensified dice cap by +5, and adds Elven Magic +2 vs SR", () => {
    const caster = {
      id: "druid-1",
      name: "Grimjaw",
      type: "character",
      system: {
        abilities: { wis: { total: 22, mod: 6 }, int: { total: 18, mod: 4 } },
        details: { level: { value: 12 } },
      },
      items: [
        { id: "em", name: "Elven Magic", type: "feat", system: {} },
        { id: "sp", name: "Spell Penetration", type: "feat", system: {} },
      ],
    };

    const healSpell = {
      id: "heal-1",
      name: "Heal",
      type: "spell",
      system: {
        level: 6,
        actions: [{ actionType: "heal", damage: { parts: [{ formula: "min(150, @cl * 10)", types: ["positive"] }] } }],
      },
    };
    const healProfile = extractSpellActionProfile(healSpell, caster);
    expect(healProfile.energyPolarity).toBe("heal-living-harm-undead");
    expect(healProfile.damageSpecs[0]?.formula).toBe("120");
    expect(healProfile.spellPenetrationBonus).toBe(4);

    const healCast = resolveSpellCast({
      spellName: "Heal",
      spellLevel: 6,
      caster: { name: "Grimjaw", casterLevel: 12 },
      sr: false,
      energyPolarity: healProfile.energyPolarity,
      damageParts: [{ amount: 120, damageType: "positive" }],
      targets: [
        { id: "ally", name: "Fighter", disposition: "friendly", isNpc: false, saves: { fort: 8, ref: 4, will: 4 }, currentHp: 50, maxHp: 130 },
        { id: "lich", name: "Lich", disposition: "hostile", isNpc: true, isUndead: true, saves: { fort: 6, ref: 6, will: 12 }, currentHp: 140, maxHp: 140 },
      ],
    });
    expect(healCast.outcomes[0]!.finalHpDamage).toBe(0);
    expect(healCast.outcomes[0]!.hpHealAmount).toBe(80);
    expect(healCast.outcomes[1]!.finalHpDamage).toBe(120);

    const sgSpell = {
      id: "sg-1",
      name: "Shocking Grasp",
      type: "spell",
      system: {
        level: 1,
        actions: [{ actionType: "msak", damage: { parts: [{ formula: "(min(5, @cl))d6", types: ["electricity"] }] } }],
      },
    };
    const sgProfile = extractSpellActionProfile(sgSpell, caster, {
      pf1NextMetamagic: { appliedMetamagicKeys: ["intensified spell"], effectiveSlotLevel: 2, effectiveDcSpellLevel: 1 },
    });
    expect(sgProfile.damageSpecs[0]?.formula).toBe("10d6");
    expect(sgProfile.requiresTouchAttack).toBe(true);
  });

  it("computes exact CRB p. 206 Vigorous (10+SL) and Violent (15+SL) Concentration DCs", () => {
    const rows = computeNeededConcentrationRolls(14, 4);
    expect(rows.find((r) => r.label === "Vigorous Motion")?.dc).toBe(14);
    expect(rows.find((r) => r.label === "Violent Motion")?.dc).toBe(19);
  });

  it("handles Splash weapons, Dervish Dance + Spell Combat, Furious Focus, Flurry, Vital Strike, and constant folding", () => {
    // 1. Splash weapon (Alchemist's Fire) -> thrown touch, 10 ft, no STR to damage
    const splashInput = extractStrikeItemInput({
      id: "af-1",
      name: "Alchemist's Fire",
      type: "weapon",
      system: {
        equipped: true,
        weaponSubtype: "splash",
        actions: [{ actionType: "twak", damage: { parts: [{ formula: "1d6", types: ["fire"] }] } }],
      },
    });
    const splashStrikes = buildUnifiedStrikes(
      { bab: 6, abilityMods: { str: 4, dex: 3, con: 1, int: 2, wis: 0, cha: 0 } },
      [splashInput],
      { includeUnarmed: false },
    );
    expect(splashStrikes[0]!.grip).toBe("thrown");
    expect(splashStrikes[0]!.isTouch).toBe(true);
    expect(splashStrikes[0]!.rangeIncrementFt).toBe(10);
    expect(splashStrikes[0]!.damageParts[0]!.formula).toBe("1d6");

    // 2. Dervish Dance on Scimitar remains legal with Spell Combat when off-hand is free
    const scimitarStrikes = buildUnifiedStrikes(
      { bab: 9, abilityMods: { str: -1, dex: 6, con: 2, int: 5, wis: 1, cha: 0 } },
      [{
        id: "scim-1",
        name: "+2 Scimitar",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        held: "1h",
        enh: 2,
        damageDice: "1d6",
        damageTypes: ["slashing"],
        baseTypes: ["scimitar"],
        critRange: 18,
        critMultiplier: 2,
      }],
      { dervishDance: true, spellCombat: true, includeUnarmed: false },
    );
    // BAB 9 + DEX 6 + enh 2 - 2 (Spell Combat) = +15; dmg DEX 6 + enh 2 = +8
    expect(scimitarStrikes[0]!.attacks[0]!.bonus).toBe(15);
    expect(scimitarStrikes[0]!.damageParts[0]!.formula).toBe("1d6+8");

    // 3. Furious Focus removes PA penalty from first 2H swing only + Vital Strike extra dice + constant folding
    const falchionStrikes = buildUnifiedStrikes(
      { bab: 12, abilityMods: { str: 6, dex: 1, con: 2, int: 0, wis: 1, cha: 0 } },
      [{
        id: "falch-1",
        name: "+3 Falchion",
        type: "weapon",
        equipped: true,
        weaponSubtype: "2h",
        held: "2h",
        enh: 3,
        damageDice: "2d4+2",
        damageTypes: ["slashing"],
        properties: ["rch"],
      }],
      { powerAttack: true, furiousFocus: true, improvedVitalStrike: true, includeUnarmed: false },
    );
    // BAB 12 + STR 6 + enh 3 = 21; PA = -4 atk, +12 dmg (2H). Furious Focus restores +4 on attack 1!
    expect(falchionStrikes[0]!.attacks[0]!.bonus).toBe(21);
    expect(falchionStrikes[0]!.attacks[1]!.bonus).toBe(12);
    expect(falchionStrikes[0]!.damageParts[0]!.formula).toBe("2d4+26");
    expect(falchionStrikes[0]!.damageParts.some((p) => p.category === "vital-strike" && p.formula === "4d4")).toBe(true);
    expect(falchionStrikes[0]!.minReachFt).toBe(10);

    // 4. Flurry of Blows adds top-BAB extra attack on unarmed strikes
    const flurryStrikes = buildUnifiedStrikes(
      { bab: 8, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 3, cha: 0 }, unarmedDamageDie: "1d10" },
      [],
      { flurryOfBlows: true, includeUnarmed: true },
    );
    expect(flurryStrikes[0]!.attacks.some((c) => c.tag === "Flurry")).toBe(true);
  });

  it("matches parenthetical stance names, Boots of Speed, Dexterity Mutagen, and marks Spell Combat melee full-attack", () => {
    const prepared = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "magus-1",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
      baseAbilities: { str: 10, dex: 20, con: 14, int: 18, wis: 12, cha: 10 },
      level: 12,
      bab: 9,
      classes: { magus: 12 },
    });
    const toggles = buildCharacterScopedToggles(prepared, [
      { id: "ap", name: "Arcane Pool (9/day)", type: "feat" },
      { id: "mut", name: "Mutagen (120 min)", type: "feat" },
      { id: "ivs", name: "Improved Vital Strike", type: "feat" },
      { id: "bos", name: "Boots of Speed", type: "buff", tag: "boots_of_speed" },
    ]);
    const optIds = toggles.map((t) => t.option);
    expect(optIds).toContain("self:mode:arcane-pool");
    expect(optIds).toContain("self:mode:mutagen");
    expect(optIds).toContain("self:mode:vital-strike");
    expect(optIds).toContain("self:buff:haste");

    const dexRules = synthesizeActorStanceRules(
      [{ id: "m1", name: "Dexterity Mutagen", type: "buff" }],
      new Set(["self:mode:mutagen"]),
    );
    expect(dexRules.some((r) => r.selector === "dex" && r.value === 4 && r.bonusType === "alchemical")).toBe(true);
    expect(dexRules.some((r) => r.selector === "wis" && r.value === -2 && r.bonusType === "penalty")).toBe(true);
    expect(dexRules.some((r) => r.selector === "ac" && r.value === 2 && r.bonusType === "naturalArmor")).toBe(true);
    expect(dexRules.some((r) => r.selector === "melee-attack")).toBe(false);

    const rangedFiltered = filterStancesForStrike(
      [{ id: "self:mode:spell-combat", label: "Spell Combat", active: true }],
      { category: "ranged", mode: "full" },
    );
    expect(rangedFiltered).toHaveLength(0);
    const meleeSingle = filterStancesForStrike(
      [{ id: "self:mode:spell-combat", label: "Spell Combat", active: true }],
      { category: "melee", mode: "single" },
    );
    expect(meleeSingle[0]!.paused).toBe(true);
  });

  it("supports Carnivorous Crystal 7d8 -> 16d8 Strong Jaw, Vigilante class, and zero double racial bonus on imported actors", () => {
    expect(POLYMORPH_FORM_CATALOG["cave-druid-ooze-carnivorous-crystal"]!.rule.naturalAttacks![0]!.dice).toBe("7d8");
    expect(POLYMORPH_FORM_CATALOG["cave-druid-ooze-gelatinous-cube"]).toBeDefined();
    expect(POLYMORPH_FORM_CATALOG["cave-druid-ooze-ochre-jelly"]).toBeDefined();
    expect(stepDamageDie("7d8", 4)).toBe("16d8");

    const vig = BUILDER_CLASSES.find((c) => c.tag === "vigilante");
    expect(vig).toBeDefined();
    expect(vig!.goodSaves).toEqual({ fort: false, ref: true, will: true });
    expect(vig!.skillsPerLevel).toBe(6);

    const importedState = createCharacterBuilderState({
      name: "Kaelen",
      raceId: "human",
      racialAbilityBonus: null,
      abilityGenMode: "imported",
      primaryClassTag: "fighter",
      classLevels: { fighter: 12 },
      baseAbilities: { str: 20, dex: 14, con: 16, int: 10, wis: 12, cha: 8 },
    });
    const ctx = prepareCharacterBuilderContext(importedState);
    const strRow = ctx.abilityRows.find((a) => a.key === "str");
    expect(strRow?.total).toBe(20);
  });

  it("preserves 0 ft Swarm reach and Swarm flanking immunity in tactical canvas adapters", () => {
    const swarmToken = {
      id: "sw-1",
      name: "Wasp Swarm",
      x: 100,
      y: 100,
      document: { id: "sw-1", width: 2, height: 2, disposition: -1, x: 100, y: 100 },
      actor: {
        id: "wasp-1",
        name: "Wasp Swarm",
        system: {
          traits: {
            size: { base: "dim", value: 1 },
            reach: { total: { melee: 0 } },
            creatureTypes: ["vermin"],
            creatureSubtypes: ["swarm"],
          },
        },
        items: [{ name: "Swarm traits", type: "feat", system: {} }],
      },
    };
    const tactical = adaptFoundryTokenToTactical(swarmToken, 100);
    expect(tactical?.naturalReachFt).toBe(0);
    expect(tactical?.cannotBeFlanked).toBe(true);

    const canvasTok = adaptCanvasTokenToTactical(swarmToken, 100);
    expect(canvasTok.size).toBe("dim");
    expect(canvasTok.naturalReachFt).toBe(0);
  });

  it("excludes save/other attack abilities from Unified Strikes while surfacing showInCombat feat attacks", () => {
    const actor = {
      id: "alc-1",
      name: "Vespera",
      type: "character",
      system: {
        abilities: { str: { total: 10, mod: 0 }, dex: { total: 20, mod: 5 }, con: { total: 14, mod: 2 }, int: { total: 22, mod: 6 }, wis: { total: 12, mod: 1 }, cha: { total: 8, mod: -1 } },
        attributes: { bab: { total: 9 }, ac: { normal: { total: 22 } }, savingThrows: { fort: { base: 8, total: 10 }, ref: { base: 8, total: 13 }, will: { base: 4, total: 5 } } },
        details: { level: { value: 12 } },
        traits: { size: { base: "med", value: 4 } },
      },
      items: [
        {
          id: "bomb-1",
          name: "Bomb",
          type: "feat",
          system: {
            showInCombat: true,
            uses: { value: 18, max: 18, per: "day" },
            actions: [{ actionType: "twak", touch: true, ability: { attack: "dex", damage: "int" }, range: { value: 20 }, damage: { parts: [{ formula: "6d6", types: ["fire"] }] } }],
          },
        },
        {
          id: "breath-1",
          name: "Breath Weapon",
          type: "attack",
          system: {
            subType: "ability",
            actions: [{ actionType: "save", damage: { parts: [{ formula: "12d10", types: ["fire"] }] } }],
          },
        },
      ],
    };
    const bundle = buildPipelineBundleFromActor(actor);
    const names = bundle.unifiedStrikes.map((s) => s.label);
    expect(names).toContain("Bomb");
    expect(names).not.toContain("Breath Weapon");
    const bomb = bundle.unifiedStrikes.find((s) => s.label === "Bomb")!;
    expect(bomb.isTouch).toBe(true);
    expect(bomb.damageParts[0]!.formula).toBe("6d6+6");
  });
});
