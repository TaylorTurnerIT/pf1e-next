import { describe, expect, it, vi } from "vitest";

import {
  PF1_DAMAGE_DIE_LADDER,
  evaluateDamageDice,
  scaleDamageDieBySize,
  stepDamageDie,
  validateDamageDice,
} from "../../module/rules/elements/damage-dice";
import {
  POLY_BONUS_TYPES,
  validatePolymorphForm,
} from "../../module/rules/elements/polymorph-form";
import {
  evaluatePolymorphState,
  getPrePolymorphSizeAdjustment,
  itemHasWildEnchant,
} from "../../module/engine/polymorph-engine";
import {
  POLYMORPH_FORM_CATALOG,
  PolymorphManager,
  applyPolymorphForm,
  createPolymorphState,
  evaluatePolymorphSpellcastingRestrictions,
} from "../../module/combat-next/polymorph-manager";
import {
  BuffClockManager,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  SECONDS_PER_ROUND,
  addTimedBuff,
  advanceCombatRound,
  advanceCombatTurn,
  computeDurationSeconds,
  createBuffClockState,
  getDurationRingMetadata,
  updateCombatantInitiative,
} from "../../module/combat-next/buff-clock-manager";
import {
  applyBleedToActor,
  evaluateNextEffectTurnExpiry,
  expireAllActorEffects,
  expireCasterAnchoredEffects,
  parseBleedSpec,
  processActorCombatTurnEnd,
  processActorCombatTurnStart,
} from "../../module/combat-next/foundry-clock-bridge.mjs";
import {
  ONE_ROUND_STANCE_MODES,
  buildCombatantAoOPips,
  buildDelayParkFlag,
  buildReadyParkFlag,
  computeActFromDelayPlan,
  computeTriggerReadyPlan,
  computeTurnStartStanceCleanup,
  isCombatantRound1FlatFooted,
  type CombatTrackerSnapshot,
} from "../../module/ux-next/apps/combat-tracker-state";
import { buildTurnStartStripContext } from "../../module/ux-next/apps/turn-start-strip";
import {
  buildSmartRestSummary,
  computeRawRestRecoveryPlan,
  planKeepYesterdaysPreparations,
  snapshotPreparedSpells,
} from "../../module/ux-next/apps/smart-rest-helpers";
import { createRollContext } from "../../module/engine/predicate-evaluator";

// @ts-expect-error .mjs module has no sibling .d.mts file.
import * as polymorphLiveRaw from "../../module/applications/ux-next/alt-polymorph-app.mjs";

const {
  previewPolymorphForm,
  applyLivePolymorphForm,
  revertLivePolymorphForm,
} = polymorphLiveRaw as {
  previewPolymorphForm: (actor: any, formId: string, opts?: any) => any;
  applyLivePolymorphForm: (actor: any, formId: string, opts?: any) => Promise<any>;
  revertLivePolymorphForm: (actor: any, opts?: any) => Promise<any>;
};

describe("Wave 11 — Domain B RAW Fixes (Polymorph, Die Ladders, Clocks, Combat Tracker & Smart Rest)", () => {
  /* ======================================================================== */
  /*  1. Weapon Damage Die Size Scaling Ladder (CRB Table 6-5 & May 2015 FAQ) */
  /* ======================================================================== */
  describe("1. Weapon Damage Die Size Scaling Ladder", () => {
    it("implements exact Paizo CRB Table 6-5 & May 2015 Size FAQ size-category scaling", () => {
      expect(PF1_DAMAGE_DIE_LADDER[0]).toBe("1");
      expect(PF1_DAMAGE_DIE_LADDER[1]).toBe("1d2");

      // Lead Blades / Enlarge Person textbook examples (APG p. 230; CRB p. 145)
      expect(scaleDamageDieBySize("1d8", "med", 1)).toBe("2d6");
      expect(scaleDamageDieBySize("2d6", "med", 1)).toBe("3d6");

      // Strong Jaw (+2 effective size categories) on Medium natural attacks
      expect(scaleDamageDieBySize("1d4", "med", 2)).toBe("1d8"); // 1d4 -> 1d6 (+1) -> 1d8 (+1)
      expect(scaleDamageDieBySize("1d6", "med", 2)).toBe("2d6"); // 1d6 -> 1d8 (+1) -> 2d6 (+2)

      // Small <-> Medium transitions (Paizo May 2015 FAQ)
      expect(scaleDamageDieBySize("1d8", "sm", 1)).toBe("1d10"); // Small <= Small -> +1 chart step
      expect(scaleDamageDieBySize("2d6", "med", -1)).toBe("1d10"); // Med <= Medium -> -1 chart step
      expect(scaleDamageDieBySize("3d6", "lg", -1)).toBe("2d6"); // Large > Medium & > 1d8 -> -2 chart steps

      // Non-ladder CRB dice conversions
      expect(scaleDamageDieBySize("1d12", "med", 1)).toBe("3d6");
      expect(scaleDamageDieBySize("1d12", "med", -1)).toBe("1d10");
      expect(scaleDamageDieBySize("2d4", "med", 1)).toBe("2d6");
      expect(scaleDamageDieBySize("2d4", "med", -1)).toBe("1d6");
      expect(scaleDamageDieBySize("2d10", "med", 1)).toBe("4d8");
      expect(scaleDamageDieBySize("2d10", "med", -1)).toBe("2d8");
      expect(scaleDamageDieBySize("2d10", "lg", -1)).toBe("2d6");

      // Floor at "1" below "1d2" and bare "d2" normalization
      expect(scaleDamageDieBySize("1d2", "med", -1)).toBe("1");
      expect(stepDamageDie("1d2", -1)).toBe("1");
      expect(scaleDamageDieBySize("d2", "med", 1)).toBe("1d3");
      expect(scaleDamageDieBySize("d2", "med", 0)).toBe("1d2");

      // Carnivorous Crystal 7d8 + Strong Jaw (+2 sizes) -> 16d8
      expect(scaleDamageDieBySize("7d8", "med", 2)).toBe("16d8");

      // Strong Jaw on Gargantuan / Colossal doubles natural attack damage dice (APG p. 247)
      expect(scaleDamageDieBySize("2d8", "grg", 2, { isStrongJaw: true })).toBe("4d8");
      expect(scaleDamageDieBySize("4d6", "col", 2, { isStrongJaw: true })).toBe("8d6");
    });

    it("accepts 'd2' in DamageDice validation and preserves polymorph-sourced actual size shifts", () => {
      const validD2 = validateDamageDice({
        key: "DamageDice",
        selector: "weapon-damage",
        diceNumber: 1,
        dieSize: "d2",
        damageType: "piercing",
        category: "weapon-base",
      });
      expect(validD2.valid).toBe(true);

      // Under polymorphActive: Enlarge Person (non-polymorph) is suppressed, while Giant Form (isPolymorphSource) applies
      const res = evaluateDamageDice(
        [
          {
            key: "DamageDice",
            selector: "weapon-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 1, kind: "actual" },
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 1, kind: "actual", isPolymorphSource: true } as any,
          },
          {
            key: "DamageDice",
            selector: "weapon-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 2, kind: "effective" },
          },
        ],
        createRollContext(),
        {},
        { polymorphActive: true },
      );
      expect(res.actualSizeSteps).toBe(1);
      expect(res.effectiveSizeSteps).toBe(2);
      expect(res.totalSizeSteps).toBe(3);
    });
  });

  /* ======================================================================== */
  /*  2. Polymorph & Wild Shape RAW Rules                                     */
  /* ======================================================================== */
  describe("2. Polymorph & Wild Shape RAW Rules", () => {
    it("removes illegal oversized catalog forms and fixes Cave Druid, Beast, Elemental, Dragon, Plant & Giant RAW stats", () => {
      // Illegal oversized forms removed
      expect(POLYMORPH_FORM_CATALOG["beast-shape-4-hydra"]).toBeUndefined();
      expect(POLYMORPH_FORM_CATALOG["cave-druid-ooze-black-pudding"]).toBeUndefined();
      expect(POLYMORPH_FORM_CATALOG["plant-shape-1-assassin-vine"]).toBeUndefined();

      // RAW replacements present and valid
      expect(POLYMORPH_FORM_CATALOG["beast-shape-4-chimera"]!.rule.targetSize).toBe("lg");
      expect(POLYMORPH_FORM_CATALOG["cave-druid-ooze-gelatinous-cube"]!.rule.targetSize).toBe("lg");
      expect(POLYMORPH_FORM_CATALOG["plant-shape-1-yellow-musk-creeper"]!.rule.targetSize).toBe("med");

      // Cave Druid Ooze forms: 0 NA, ooze immunities, exact L10/L12 stats
      for (const oozeId of [
        "cave-druid-ooze-carnivorous-crystal",
        "cave-druid-ooze-gelatinous-cube",
        "cave-druid-ooze-ochre-jelly",
      ]) {
        const entry = POLYMORPH_FORM_CATALOG[oozeId]!;
        expect(entry.rule.naturalArmorBonus).toBe(0);
        expect(entry.rule.specialQualities).toEqual(
          expect.arrayContaining(["immune-poison", "immune-sneak-attack", "immune-critical"]),
        );
      }
      const crystal = POLYMORPH_FORM_CATALOG["cave-druid-ooze-carnivorous-crystal"]!;
      expect(crystal.rule.speeds).toEqual({ land: 10, climb: 10 });
      expect(crystal.rule.naturalAttacks![0]!.damageTypes).toEqual(["piercing", "slashing"]);
      expect(crystal.rule.specialQualities).not.toContain("subsonic-hum");

      const ochre = POLYMORPH_FORM_CATALOG["cave-druid-ooze-ochre-jelly"]!;
      expect(ochre.spellFamily).toBe("beast-shape-4");
      expect(ochre.rule.abilityBonuses).toEqual({
        str: { value: 6, bonusType: "size" },
        dex: { value: -2, bonusType: "size" },
        con: { value: 2, bonusType: "size" },
      });
      expect(ochre.rule.senses).toEqual({ blindsense: 60 });
      expect(ochre.rule.reachFt).toBe(5);

      // Beast Shape / Elemental / Dragon / Plant / Giant fixes
      expect(POLYMORPH_FORM_CATALOG["beast-shape-1-wolf"]!.rule.naturalAttacks![0]!.traits).toBeUndefined();
      expect(POLYMORPH_FORM_CATALOG["beast-shape-2-tiger"]!.rule.naturalAttacks![1]!.dice).toBe("2d4");
      expect(POLYMORPH_FORM_CATALOG["beast-shape-2-tiger"]!.rule.specialQualities).not.toContain("rake");
      expect(POLYMORPH_FORM_CATALOG["beast-shape-3-behemoth-hippo"]!.rule.speeds).toEqual({ land: 50 });
      expect(POLYMORPH_FORM_CATALOG["beast-shape-3-behemoth-hippo"]!.rule.specialQualities).not.toContain("hold-breath");
      expect(POLYMORPH_FORM_CATALOG["elemental-body-4-earth"]!.rule.specialQualities).toContain("dr-5-untyped");
      expect(POLYMORPH_FORM_CATALOG["form-of-the-dragon-1-gold"]!.rule.senses).toEqual({ darkvision: 60 });
      expect(POLYMORPH_FORM_CATALOG["form-of-the-dragon-2-red"]!.rule.senses).toEqual({ darkvision: 60 });
      expect(POLYMORPH_FORM_CATALOG["form-of-the-dragon-2-red"]!.rule.specialQualities).toContain("resist-fire-30");
      expect(POLYMORPH_FORM_CATALOG["form-of-the-dragon-2-red"]!.rule.specialQualities).not.toContain("immune-fire");
      expect(POLYMORPH_FORM_CATALOG["form-of-the-dragon-3-gold"]!.rule.senses).toEqual({ darkvision: 120, blindsense: 60 });
      expect(POLYMORPH_FORM_CATALOG["plant-shape-2-shambling-mound"]!.rule.specialQualities).toEqual(
        expect.arrayContaining(["resist-electricity-20", "resist-fire-10"]),
      );
      expect(POLYMORPH_FORM_CATALOG["plant-shape-3-treant"]!.rule.senses).toEqual({ lowLightVision: true });
      expect(POLYMORPH_FORM_CATALOG["plant-shape-3-treant"]!.rule.specialQualities).toEqual(
        expect.arrayContaining(["dr-10-slashing", "vulnerability-fire"]),
      );
      expect(POLYMORPH_FORM_CATALOG["giant-form-1-fire-giant"]!.rule.specialQualities).toEqual(
        expect.arrayContaining(["vulnerability-cold", "rock-catching"]),
      );
      expect(POLYMORPH_FORM_CATALOG["giant-form-2-storm-giant"]!.rule.specialQualities).not.toContain("rock-throwing");
      expect(POLYMORPH_FORM_CATALOG["giant-form-2-storm-giant"]!.rule.specialQualities).toContain("speed-enhancement-10");
      expect(POLYMORPH_FORM_CATALOG["giant-form-2-storm-giant"]!.rule.speeds).toEqual({ land: 60, swim: 50 });
    });

    it("enforces POLY_BONUS_TYPES = ['size'], fey-form/ooze-form tags, sense replacement, NA replacement, CRB p.212 pre-size shifts & Wild armor gating", () => {
      // POLY_BONUS_TYPES strictly "size"
      expect(Array.from(POLY_BONUS_TYPES)).toEqual(["size"]);
      expect(
        validatePolymorphForm({
          key: "PolymorphForm",
          subschoolTag: "beast-shape",
          formName: "Bad Bonus Type",
          targetSize: "med",
          abilityBonuses: { str: { value: 2, bonusType: "polymorph" } },
          meldGearPolicy: "meld-all-non-constant",
        }).valid,
      ).toBe(false);
      expect(
        validatePolymorphForm({
          key: "PolymorphForm",
          subschoolTag: "fey-form",
          formName: "Nymph",
          targetSize: "med",
          abilityBonuses: { dex: { value: 2, bonusType: "size" } },
          meldGearPolicy: "resize-keep-worn",
        }).valid,
      ).toBe(true);
      expect(
        validatePolymorphForm({
          key: "PolymorphForm",
          subschoolTag: "ooze-form",
          formName: "Gray Ooze",
          targetSize: "med",
          abilityBonuses: { con: { value: 2, bonusType: "size" } },
          meldGearPolicy: "meld-all-non-constant",
        }).valid,
      ).toBe(true);

      // Wild armor regex false positives eliminated
      expect(itemHasWildEnchant({ id: "a1", name: "Armor of the Wild", slot: "armor", activationMode: "constant" })).toBe(false);
      expect(itemHasWildEnchant({ id: "a2", name: "Wildwood Breastplate", slot: "armor", activationMode: "constant" })).toBe(false);
      expect(itemHasWildEnchant({ id: "a3", name: "+1 Wild Dragonhide Breastplate", slot: "armor", activationMode: "constant" })).toBe(true);

      // Wild armor applies strictly to Wild Shape, NEVER spell-cast polymorph (CRB p. 463)
      const wolfRule = POLYMORPH_FORM_CATALOG["beast-shape-1-wolf"]!.rule;
      const wildArmor = {
        id: "wild_hide",
        name: "+1 Wild Hide Armor",
        slot: "armor" as const,
        activationMode: "constant" as const,
        hasWildEnchant: true,
        armorBonus: 4,
        enhancementBonus: 1,
      };
      const spellEval = evaluatePolymorphState({
        baseSize: "med",
        forms: [wolfRule],
        gear: [wildArmor],
        activationSource: "spell",
      });
      expect(spellEval.retainedWildArmorIds.has("wild_hide")).toBe(false);
      expect(spellEval.suppressedItemIds.has("wild_hide")).toBe(true);

      const wsEval = evaluatePolymorphState({
        baseSize: "med",
        forms: [{ ...wolfRule, respectsWildArmorEnchant: true }],
        gear: [wildArmor],
        activationSource: "wild-shape",
      });
      expect(wsEval.retainedWildArmorIds.has("wild_hide")).toBe(true);

      // Sense replacement + natural armor non-stacking + CRB p.212 pre-polymorph Large -> Medium shift
      expect(getPrePolymorphSizeAdjustment("lg")).toEqual({ str: -4, dex: 2, con: -2 });
      expect(getPrePolymorphSizeAdjustment("sm")).toEqual({ str: 0, dex: 0, con: 0 });
      expect(getPrePolymorphSizeAdjustment("tiny")).toEqual({ str: 4, dex: -4, con: 0 });

      const largeLizardfolk = new PolymorphManager({
        actorId: "ogre-lizard",
        name: "Large Lizardfolk",
        baseSize: "lg",
        bab: 6,
        abilities: { str: 20, dex: 10, con: 16, int: 10, wis: 12, cha: 8 },
        naturalArmorBase: 5,
        senses: { darkvision: 60 },
        retainedSenses: { seeInvisibility: true },
        gear: [],
      });
      // Base: +5 natural armor - 1 Large size = +4 AC bonus
      expect(largeLizardfolk.state.acBonusTotal).toBe(4);
      expect(largeLizardfolk.state.senses).toEqual({ darkvision: 60, seeInvisibility: true });

      // Polymorph into Medium Wolf (+2 Str, +2 NA):
      // Pre-polymorph Large->Med (-4 Str, +2 Dex, -2 Con) + Wolf (+2 Str) = net (-2 Str, +2 Dex, -2 Con)
      largeLizardfolk.applyForm("beast-shape-1-wolf");
      expect(largeLizardfolk.state.abilities.str).toBe(18);
      expect(largeLizardfolk.state.abilities.dex).toBe(12);
      expect(largeLizardfolk.state.abilities.con).toBe(14);
      // Natural armor REPLACES racial +5 with Wolf +2 (Med size mod 0 => +2, NOT +7!)
      expect(largeLizardfolk.state.acBonusTotal).toBe(2);
      // Biological darkvision 60 lost, class/magic seeInvisibility retained, Wolf senses gained!
      expect(largeLizardfolk.state.senses).toEqual({
        seeInvisibility: true,
        lowLightVision: true,
        scent: 30,
      });

      // Revert restores racial darkvision and +5 NA cleanly
      largeLizardfolk.revertForm();
      expect(largeLizardfolk.state.senses).toEqual({ darkvision: 60, seeInvisibility: true });
      expect(largeLizardfolk.state.acBonusTotal).toBe(4);
    });

    it("enforces spellcasting restrictions, Natural Spell strictly in Wild Shape, Wild Shape eligibility & non-debit on non-WS forms", async () => {
      // Wolf restricts V/S/M; Natural Spell waives all in Wild Shape ONLY (not spell-cast Beast Shape)
      const wolfEntry = POLYMORPH_FORM_CATALOG["beast-shape-1-wolf"]!;
      const wolfNoFeats = evaluatePolymorphSpellcastingRestrictions(wolfEntry, { isWildShape: true });
      expect(wolfNoFeats.verbalRestricted).toBe(true);
      expect(wolfNoFeats.somaticRestricted).toBe(true);
      expect(wolfNoFeats.materialRestricted).toBe(true);

      const wolfNatSpellWS = evaluatePolymorphSpellcastingRestrictions(wolfEntry, {
        isWildShape: true,
        hasNaturalSpell: true,
      });
      expect(wolfNatSpellWS.verbalRestricted).toBe(false);
      expect(wolfNatSpellWS.somaticRestricted).toBe(false);
      expect(wolfNatSpellWS.materialRestricted).toBe(false);

      const wolfNatSpellAsSpell = evaluatePolymorphSpellcastingRestrictions(wolfEntry, {
        isWildShape: false,
        hasNaturalSpell: true,
        hasEschewMaterials: true,
      });
      expect(wolfNatSpellAsSpell.verbalRestricted).toBe(true);
      expect(wolfNatSpellAsSpell.canBypassInexpensiveMaterials).toBe(true);

      // Live actor: Level 4 Druid with 2 Wild Shape uses
      const wsUpdate = vi.fn(async function (this: any, patch: Record<string, any>) {
        if ("system.uses.value" in patch) this.system.uses.value = patch["system.uses.value"];
      });
      const wsFeat = {
        id: "feat-ws",
        name: "Wild Shape",
        type: "feat",
        system: { uses: { value: 2, max: 2 } },
        update: wsUpdate,
      };
      const items: any[] = [
        { id: "cls-drd", name: "Druid", type: "class", system: { tag: "druid", level: 4 } },
        wsFeat,
      ];
      const actor: any = {
        id: "drd-4",
        uuid: "Actor.drd-4",
        name: "Lini",
        isOwner: true,
        system: {
          traits: { size: "med" },
          abilities: { str: { value: 12 }, dex: { value: 14 }, con: { value: 14 }, int: { value: 10 }, wis: { value: 18 }, cha: { value: 10 } },
          attributes: { bab: { total: 3 }, naturalAC: 5, speed: { land: { total: 30 } } },
        },
        prototypeToken: { width: 1, height: 1, texture: { scaleX: 1, scaleY: 1 } },
        items,
        effects: [],
        flags: {},
        getFlag(s: string, k: string) { return actor.flags[s]?.[k]; },
        async setFlag(s: string, k: string, v: any) { actor.flags[s] ??= {}; actor.flags[s][k] = structuredClone(v); },
        async unsetFlag(s: string, k: string) { if (actor.flags[s]) delete actor.flags[s][k]; },
        async update(patch: Record<string, any>) {
          if ("system.traits.size" in patch) actor.system.traits.size = patch["system.traits.size"];
          return actor;
        },
        async createEmbeddedDocuments(_t: string, docs: any[]) {
          const out = docs.map((d, i) => ({ ...d, id: `new-${items.length + i}`, _id: `new-${items.length + i}` }));
          items.push(...out);
          return out;
        },
        async deleteEmbeddedDocuments(_t: string, ids: string[]) {
          const set = new Set(ids);
          for (let i = items.length - 1; i >= 0; i -= 1) {
            if (set.has(items[i].id)) items.splice(i, 1);
          }
          return ids;
        },
        getActiveTokens: () => [],
      };
      const runtime = { game: { user: { isGM: true } }, canvas: { scene: { tokens: [] } } };

      // L4 Druid trying Treant via Wild Shape is blocked and spends 0 uses
      const blocked = await applyLivePolymorphForm(actor, "plant-shape-3-treant", {
        runtime,
        activationMode: "wild-shape",
      });
      expect(blocked.applied).toBe(false);
      expect(blocked.reason).toBe("wild-shape-ineligible");
      expect(wsFeat.system.uses.value).toBe(2);

      // Casting Form of the Dragon MUST NOT debit Wild Shape daily uses (fixes `undefined !== null` bug)
      const dragonRes = await applyLivePolymorphForm(actor, "form-of-the-dragon-1-gold", { runtime });
      expect(dragonRes.applied).toBe(true);
      expect(wsFeat.system.uses.value).toBe(2);

      // Polymorph buff uses operator: "set" on target: "nac" (replaces racial NA +5 rather than adding!)
      const polyBuff = items.find((i) => i.flags?.["pf1-next"]?.polymorphItemRole === "buff");
      const nacChange = Object.values(polyBuff.system.changes as Record<string, any>).find((c) => c.target === "nac");
      expect(nacChange?.operator).toBe("set");
      expect(nacChange?.formula).toBe("4");

      // Strong Jaw buff uses steps: 2 (size categories), NOT steps: 4
      const sjRes = await applyLivePolymorphForm(actor, "strong-jaw", { runtime });
      expect(sjRes.applied).toBe(true);
      const sjItem = items.find((i) => i.flags?.["pf1-next"]?.polymorphFormId === "strong-jaw");
      expect(sjItem.flags["pf1-next"].rules[0].sizeStepDelta).toEqual({ steps: 2, kind: "effective" });

      // Revert cleanly
      await revertLivePolymorphForm(actor, { runtime });

      // Eligible L4 Druid using Wild Shape Wolf spends 1 Wild Shape use (2 -> 1)
      const wolfRes = await applyLivePolymorphForm(actor, "beast-shape-1-wolf", {
        runtime,
        activationMode: "wild-shape",
      });
      expect(wolfRes.applied).toBe(true);
      expect(wsFeat.system.uses.value).toBe(1);
    });
  });

  /* ======================================================================== */
  /*  3. Buff Clocks, Delay/Ready Expiry & Periodic Ticks                     */
  /* ======================================================================== */
  describe("3. Buff Clocks, Delay/Ready Expiry & Periodic Ticks", () => {
    it("expires round-based buffs on originating initiative count across Delay & Ready (CRB p. 178)", async () => {
      // BuffClockManager: Wizard (20) casts 2-round spell in R1 -> expires in R3 at Init 20 BEFORE Goblin (15),
      // even after Wizard Delays to Init 5 in Round 2!
      const clock = new BuffClockManager({
        inCombat: true,
        round: 1,
        initiativeOrder: ["fighter", "wizard", "goblin"],
        initiativeScores: { fighter: 22, wizard: 20, goblin: 15 },
        activeTurnIndex: 1, // Wizard's turn in Round 1
      });
      clock.addBuff({
        id: "web-2r",
        name: "Glitterdust",
        casterId: "wizard",
        targetId: "goblin",
        duration: { kind: "fixed-rounds", rounds: 2 },
      });
      expect(clock.buffs[0]!.originInitiative).toBe(20);
      expect(clock.buffs[0]!.expiresOnRound).toBe(3);

      // R1 Goblin (15) -> R2 Fighter (22) -> R2 Wizard (20) Delays to Init 5!
      clock.advanceCombatTurn(); // R1 Goblin
      clock.advanceCombatTurn(); // R2 Fighter
      clock.advanceCombatTurn(); // R2 Wizard
      clock.updateInitiative("wizard", 5); // Order is now fighter (22), goblin (15), wizard (5)
      clock.advanceCombatTurn(); // wraps to R3 Fighter (22): count 22 > 20 -> STILL active!
      expect(clock.round).toBe(3);
      expect(clock.activeActorId).toBe("fighter");
      expect(clock.buffs.some((b) => b.id === "web-2r")).toBe(true);

      // R3 Goblin (15): count 15 < originInitiative 20 -> MUST expire BEFORE Goblin acts!
      const gobR3 = clock.advanceCombatTurn();
      expect(clock.activeActorId).toBe("goblin");
      expect(gobR3.expiredBuffs.map((b) => b.id)).toEqual(["web-2r"]);

      // Foundry clock bridge parity for Delay + Ready jump
      const effectDelayed = {
        flags: {
          "pf1-next": {
            expiryTiming: "caster-turn-start",
            casterActorUuid: "Actor.wizard",
            expiresOnRound: 3,
            originInitiative: 20,
          },
        },
      };
      // R3 at Init 22 (Fighter): NOT expired yet
      expect(evaluateNextEffectTurnExpiry(effectDelayed, {
        event: "turnStart",
        round: 3,
        activeActorUuid: "Actor.fighter",
        activeInitiative: 22,
      })).toBe(false);
      // R3 at Init 15 (Goblin, crossed past originInitiative 20): EXPIRES!
      expect(evaluateNextEffectTurnExpiry(effectDelayed, {
        event: "turnStart",
        round: 3,
        activeActorUuid: "Actor.goblin",
        activeInitiative: 15,
      })).toBe(true);

      // Ready jump: 1-round spell (expiresOnRound: 2, originInitiative: 20); Readier jumped to Init 25 in R2
      // -> expires when R2 passes Init 20 or when R3 starts (never lasts an extra round!)
      const effectReadied = {
        flags: {
          "pf1-next": {
            expiryTiming: "caster-turn-start",
            casterActorUuid: "Actor.readier",
            expiresOnRound: 2,
            originInitiative: 20,
          },
        },
      };
      expect(evaluateNextEffectTurnExpiry(effectReadied, {
        event: "turnStart",
        round: 2,
        activeActorUuid: "Actor.goblin",
        activeInitiative: 15,
      })).toBe(true);
      expect(evaluateNextEffectTurnExpiry(effectReadied, {
        event: "turnStart",
        round: 3,
        activeActorUuid: "Actor.readier",
        activeInitiative: 25,
      })).toBe(true);

      // Large world-time jump (> 6s) expires buffs even for actors in an active combat
      const inCombatHero = {
        id: "hero-1",
        uuid: "Actor.hero-1",
        effects: [{ id: "ae-short", flags: { "pf1-next": { expiresAtWorldTime: 100 } } }],
        deleteEmbeddedDocuments: vi.fn(async () => ["ae-short"]),
        expireActiveEffects: vi.fn(async () => undefined),
      };
      await expireAllActorEffects({
        event: "time",
        worldTime: 600,
        worldTimeDelta: 600,
        combat: { started: true, combatants: [{ actor: inCombatHero }] },
        gameObj: { user: { isActiveGM: true }, actors: [inCombatHero], scenes: [] },
        canvasObj: null,
      });
      expect(inCombatHero.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["ae-short"]);

      // expireCasterAnchoredEffects crosses originInitiative on Goblin's turn start
      const goblinTarget = {
        id: "gob-1",
        uuid: "Actor.gob-1",
        effects: [{ id: "ae-glitter", flags: effectDelayed.flags }],
        deleteEmbeddedDocuments: vi.fn(async () => ["ae-glitter"]),
      };
      const count = await expireCasterAnchoredEffects("Actor.gob-1", {
        combat: { round: 3, combatant: { initiative: 15 } },
        activeInitiative: 15,
        gameObj: { user: { isActiveGM: true }, actors: [goblinTarget], scenes: [] },
        canvasObj: null,
      });
      expect(count).toBe(1);
    });

    it("enforces dead checks, Undead/Construct null Con, regen suppression window, dice Bleed, Burning Reflex-first, move Concentration & clock edge cases", async () => {
      // 1. BuffClockManager: Dead Troll NEVER resurrects; Undead/Construct with conScore: null destroyed at <= 0 HP
      const clock = new BuffClockManager({
        inCombat: true,
        round: 1,
        initiativeOrder: ["troll", "skeleton"],
        actors: [
          {
            actorId: "troll",
            name: "Troll",
            hp: 5,
            maxHp: 63,
            conScore: 20,
            bleed: { amount: 2 },
            regeneration: { amount: 5, suppressedByDamageTypes: ["fire"] },
          },
          {
            actorId: "skeleton",
            name: "Skeleton",
            hp: 0,
            maxHp: 12,
            conScore: null,
            fastHealing: 5,
            bleed: { amount: 2 },
          },
        ],
      });
      // Fire kills Troll (-25 <= -20 Con) -> isDead = true; subsequent turns NEVER resurrect or tick Bleed!
      clock.recordDamageTaken("troll", 30, "fire");
      expect(clock.getActor("troll")?.isDead).toBe(true);
      const r2 = clock.advanceCombatRound(2);
      expect(r2.events.some((e) => (e.kind === "regeneration-tick" || e.kind === "bleed-tick") && e.actorId === "troll")).toBe(false);
      expect(r2.events.some((e) => (e.kind === "fast-healing-tick" || e.kind === "bleed-tick") && e.actorId === "skeleton")).toBe(false);
      expect(clock.getActor("troll")?.hp).toBe(-25);
      expect(clock.getActor("skeleton")?.hp).toBe(0);

      // 2. BuffClockManager: day/level & fixed-minutes/hours/days, simultaneous concentration blocked, 10-round cap removed,
      //    advanceCombatRound starts from activeTurnIndex, processActorTurnEnd honors expiresAtSeconds
      expect(computeDurationSeconds({ kind: "day/level", casterLevel: 3 })).toBe(3 * SECONDS_PER_DAY);
      expect(computeDurationSeconds({ kind: "fixed-minutes", minutes: 5 })).toBe(5 * SECONDS_PER_MINUTE);
      expect(computeDurationSeconds({ kind: "fixed-hours", hours: 2 })).toBe(2 * SECONDS_PER_HOUR);
      expect(computeDurationSeconds({ kind: "fixed-days", days: 4 })).toBe(4 * SECONDS_PER_DAY);

      // Simultaneous concentration spell drops prior concentration spell by same caster (CRB p. 206)
      let st = createBuffClockState({ inCombat: true, round: 1, initiativeOrder: ["wiz", "fgt"], activeTurnIndex: 0 });
      st = addTimedBuff(st, { id: "c1", name: "Silent Image", casterId: "wiz", targetId: "wiz", duration: { kind: "concentration" } });
      st = addTimedBuff(st, { id: "c2", name: "Detect Magic", casterId: "wiz", targetId: "wiz", duration: { kind: "concentration" } });
      expect(st.buffs.map((b) => b.id)).toEqual(["c2"]);

      // Duration ring has no 10-round cap (CL 12 round/level stays 12r!)
      st = addTimedBuff(st, { id: "cl12", name: "Haste CL12", casterId: "wiz", targetId: "fgt", duration: { kind: "round/level", casterLevel: 12 } });
      const cl12Buff = st.buffs.find((b) => b.id === "cl12")!;
      expect(getDurationRingMetadata(cl12Buff, 0, 1).remainingRounds).toBe(12);

      // advanceCombatRound from activeTurnIndex=1 (Fighter) advances exact remaining turns without double-processing
      let turnOrderState = createBuffClockState({
        inCombat: true,
        round: 1,
        initiativeOrder: ["a", "b", "c"],
        activeTurnIndex: 1, // B is active
        actors: [
          { actorId: "a", name: "A", hp: 10, maxHp: 30, fastHealing: 1 },
          { actorId: "b", name: "B", hp: 10, maxHp: 30, fastHealing: 1 },
          { actorId: "c", name: "C", hp: 10, maxHp: 30, fastHealing: 1 },
        ],
      });
      const roundAdv = advanceCombatRound(turnOrderState, 1);
      expect(roundAdv.state.round).toBe(2);
      expect(roundAdv.state.activeTurnIndex).toBe(1); // Still B's turn in Round 2
      expect(roundAdv.state.actors.a!.hp).toBe(11);
      expect(roundAdv.state.actors.b!.hp).toBe(11);
      expect(roundAdv.state.actors.c!.hp).toBe(11);
      // Next advanceCombatTurn moves to C (not double-processing B!)
      const nextStep = advanceCombatTurn(roundAdv.state);
      expect(nextStep.state.activeTurnIndex).toBe(2);

      // Pre-combat target-turn-end buff expires in combat via expiresAtSeconds
      let preCombat = createBuffClockState({ inCombat: false, worldTimeSeconds: 0 });
      preCombat = addTimedBuff(preCombat, {
        id: "pre-end",
        name: "Pre-Combat Debuff",
        casterId: "wiz",
        targetId: "orc",
        expiryTiming: "target-turn-end",
        duration: { kind: "fixed-rounds", rounds: 1 },
      });
      const combatWithPre = { ...preCombat, inCombat: true, round: 1, worldTimeSeconds: 12, initiativeOrder: ["orc", "wiz"], activeTurnIndex: 0 };
      const afterEnd = advanceCombatTurn(combatWithPre);
      expect(afterEnd.expiredBuffs.map((b) => b.id)).toEqual(["pre-end"]);

      // 3. foundry-clock-bridge: Dice bleed ("2d6"), Burning Reflex-first, Move concentration, Regen suppressed full round
      expect(parseBleedSpec("2d6")).toEqual({ isDice: true, formula: "2d6", flatAmount: null, average: 7 });
      const bleedTarget: any = {
        id: "bleeder",
        statuses: new Set<string>(),
        flags: {},
        update: vi.fn(async (patch: Record<string, any>) => {
          if ("flags.pf1-next.bleedAmount" in patch) {
            bleedTarget.flags["pf1-next"] = { bleedAmount: patch["flags.pf1-next.bleedAmount"] };
          }
        }),
        setConditions: vi.fn(async () => { bleedTarget.statuses.add("bleed"); }),
      };
      const appliedDiceBleed = await applyBleedToActor(bleedTarget, "2d6");
      expect(appliedDiceBleed.effectiveBleed).toBe("2d6");
      expect(bleedTarget.flags["pf1-next"].bleedAmount).toBe("2d6");

      const messages: any[] = [];
      const ChatMessage = { create: vi.fn(async (d: any) => { messages.push(d); return d; }) };
      const actorTick: any = {
        id: "pc-tick",
        uuid: "Actor.pc-tick",
        name: "Kyra",
        statuses: new Set(["bleed", "burning"]),
        system: { attributes: { hp: { value: 25, max: 40 } }, abilities: { con: { total: 14, mod: 2 } }, traits: {} },
        flags: {
          "pf1-next": {
            bleedAmount: "2d6",
            concentration: { active: true, spellName: "Flaming Sphere", actionCost: "move" },
          },
        },
        effects: [],
        update: vi.fn(async () => actorTick),
      };
      const tickRes = await processActorCombatTurnStart(actorTick, {
        combat: { round: 2 },
        gameObj: { user: { isActiveGM: true }, actors: [actorTick], scenes: [] },
        canvasObj: null,
        ChatMessageClass: ChatMessage,
      });
      const bleedEv = tickRes.events.find((e: any) => e.kind === "bleed-tick");
      expect(bleedEv?.formula).toBe("2d6");
      expect(String(messages[0]?.content)).toContain("2d6[bleed]");

      // Burning: Reflex extinguish event emitted BEFORE burning-tick damage event (CRB p. 444)
      const extIdx = tickRes.events.findIndex((e: any) => e.kind === "burning-extinguish-prompt");
      const burnIdx = tickRes.events.findIndex((e: any) => e.kind === "burning-tick");
      expect(extIdx).toBeGreaterThanOrEqual(0);
      expect(burnIdx).toBeGreaterThan(extIdx);
      expect(tickRes.events[extIdx]?.preventDamageOnSuccess).toBe(true);

      // Move concentration preserved (not coerced to "Standard")
      const concEv = tickRes.events.find((e: any) => e.kind === "concentration-prompt");
      expect(concEv?.actionCost).toBe("move");
      expect(String(messages[0]?.content)).toContain("Move action to maintain");

      // Regen suppression stays active through full round until turn end
      const troll: any = {
        id: "troll-sup",
        uuid: "Actor.troll-sup",
        name: "Troll",
        statuses: new Set(),
        system: { attributes: { hp: { value: 20, max: 63 } }, abilities: { con: { total: 20 } }, traits: { regen: "5 (fire)" } },
        flags: { "pf1-next": { regenSuppressed: { suppressedBy: "fire", turnsRemaining: 1 } } },
        effects: [],
        update: vi.fn(async (patch: Record<string, any>) => {
          if ("flags.pf1-next.regenSuppressed" in patch) {
            troll.flags["pf1-next"].regenSuppressed = patch["flags.pf1-next.regenSuppressed"];
          }
          if ("flags.pf1-next.-=regenSuppressed" in patch) {
            delete troll.flags["pf1-next"].regenSuppressed;
          }
        }),
      };
      await processActorCombatTurnStart(troll, {
        combat: { round: 2 },
        gameObj: { user: { isActiveGM: true }, actors: [troll], scenes: [] },
        canvasObj: null,
        ChatMessageClass: ChatMessage,
      });
      // Still suppressed during Round 2!
      expect(troll.flags["pf1-next"].regenSuppressed?.turnsRemaining).toBe(1);
      // Cleared cleanly at Round 2 turn end!
      await processActorCombatTurnEnd(troll, {
        combat: { round: 2 },
        departingRound: 2,
        gameObj: { user: { isActiveGM: true } },
        ChatMessageClass: ChatMessage,
      });
      expect(troll.flags["pf1-next"].regenSuppressed).toBeUndefined();

      // Turn-start strip: Undead/Construct with conScore: null at <= 0 HP gets NO Stabilize prompt
      const undeadStrip = buildTurnStartStripContext({
        id: "skel-1",
        name: "Skeleton",
        isOwner: true,
        hasPlayerOwner: true,
        hp: -2,
        maxHp: 12,
        conScore: null,
      });
      expect(undeadStrip.shouldDisplay).toBe(false);
    });
  });

  /* ======================================================================== */
  /*  4. Combat Tracker State (CRB pp. 120, 178, 180, 203)                    */
  /* ======================================================================== */
  describe("4. Combat Tracker State", () => {
    it("keeps Round-1 flat-footed into Round 2 for delayed un-acted combatants, zeros AoOs when flat-footed without Combat Reflexes, and cleans Combat Expertise", () => {
      const delayedUnacted = {
        hasActed: false,
        surpriseOverrideCleared: false,
        hasUncannyDodge: false,
        isOwner: true,
        hasPlayerOwner: true,
        defeated: false,
        turnPark: { kind: "delay" as const, round: 1, originalInit: 18 },
      };
      // Round 2 while still delayed without acting -> STILL flat-footed (CRB pp. 178, 203)!
      expect(isCombatantRound1FlatFooted({ started: true, round: 2 }, delayedUnacted)).toBe(true);
      // Once acted -> no longer flat-footed
      expect(isCombatantRound1FlatFooted({ started: true, round: 2 }, { ...delayedUnacted, hasActed: true })).toBe(false);

      // Flat-footed without Combat Reflexes -> 0 AoOs available (CRB p. 180)
      const ffNoCr = buildCombatantAoOPips(
        { isOwner: true, hasCombatReflexes: false, dexMod: 3, aoosUsed: 0 },
        { isFlatFooted: true },
      );
      expect(ffNoCr).toEqual({ visible: false, totalCapacity: 0, usedCount: 0, remainingCount: 0, redacted: false });

      // Flat-footed WITH Combat Reflexes -> retains full AoO capacity (CRB p. 119)
      const ffWithCr = buildCombatantAoOPips(
        { isOwner: true, hasCombatReflexes: true, dexMod: 3, aoosUsed: 0 },
        { isFlatFooted: true },
      );
      expect(ffWithCr.totalCapacity).toBe(4);
      expect(ffWithCr.remainingCount).toBe(4);

      // Combat Expertise included in ONE_ROUND_STANCE_MODES (CRB p. 120)
      expect(ONE_ROUND_STANCE_MODES).toContain("self:mode:combat-expertise");
      const cleaned = computeTurnStartStanceCleanup(["self:mode:combat-expertise", "self:mode:power-attack"]);
      expect(cleaned.clearedModes).toEqual(["self:mode:combat-expertise"]);
      expect(cleaned.remainingModes).toEqual(["self:mode:power-attack"]);

      // Delay rejects "before", un-parked combatants, and self-targeting; Ready rejects self-targeting
      const snap: CombatTrackerSnapshot = {
        started: true,
        round: 2,
        turn: 1,
        combatants: [
          { id: "c1", name: "Valeros", initiative: 18, turnPark: buildDelayParkFlag({ id: "c1", name: "Valeros", initiative: 18 }, 2) },
          { id: "c2", name: "Orc", initiative: 14 },
          { id: "c3", name: "Seoni", initiative: 10 },
        ],
      };
      expect(computeActFromDelayPlan(snap, "c1", "before" as any)).toBeNull();
      expect(computeActFromDelayPlan(snap, "c3", "after")).toBeNull(); // un-parked
      const selfDelaySnap: CombatTrackerSnapshot = {
        ...snap,
        turn: 0,
      };
      expect(computeActFromDelayPlan(selfDelaySnap, "c1", "after")).toBeNull(); // self-target
      const selfReadySnap: CombatTrackerSnapshot = {
        ...snap,
        turn: 2,
        combatants: [
          snap.combatants[0]!,
          snap.combatants[1]!,
          { id: "c3", name: "Seoni", initiative: 10, turnPark: buildReadyParkFlag({ id: "c3", name: "Seoni", initiative: 10 }, 2, "Orc attacks") },
        ],
      };
      expect(computeTriggerReadyPlan(selfReadySnap, "c3")).toBeNull(); // self-target
    });
  });

  /* ======================================================================== */
  /*  5. Smart Rest (CRB pp. 191, 218–220; OA p. 11)                          */
  /* ======================================================================== */
  describe("5. Smart Rest RAW Rules & Preview Accuracy", () => {
    it("strictly gates < 8h short rests, isolates Kineticist Burn, scales multi-day bed rest, and excludes non-living actors", () => {
      // Level 5 Kineticist with 10 burn (50 burn nonlethal) + 15 ordinary nonlethal = 65 total nonlethal, missing 20 lethal HP
      const kineticist = {
        id: "kin-5",
        system: {
          attributes: {
            hd: { total: 5 },
            hp: { value: 30, max: 50, nonlethal: 65 },
          },
          abilities: { str: { damage: 2, drain: 0 } },
        },
        flags: { "pf1-next": { kineticist: { burn: 10 } } },
        items: [
          { id: "feat-d", name: "Daily Talent", type: "feat", system: { uses: { per: "day", value: 0, max: 1 } } },
        ],
      };

      // 2-hour short rest: 0 lethal HP, 0 ability damage, 0 daily uses, heals ONLY 10 ordinary nonlethal (65 -> 55), 0 burn cleared!
      const shortPlan = computeRawRestRecoveryPlan(kineticist, {
        hours: 2,
        restoreHealth: true,
        restoreDailyUses: true,
        longTermCare: true,
        keepYesterdaysPreparations: true,
      });
      expect(shortPlan.isFullRest).toBe(false);
      expect(shortPlan.lethalHpHealed).toBe(0);
      expect(shortPlan.abilityDamageHealed).toBe(0);
      expect(shortPlan.effectiveLongTermCare).toBe(false);
      expect(shortPlan.effectiveRestoreDailyUses).toBe(false);
      expect(shortPlan.effectiveKeepPreparations).toBe(false);
      expect(shortPlan.ordinaryNonlethalHealed).toBe(10);
      expect(shortPlan.burnNonlethalCleared).toBe(0);
      expect(shortPlan.clearKineticistBurn).toBe(false);
      expect(shortPlan.nextNonlethalHp).toBe(55);

      // 8-hour full rest: clears ALL 10 burn (50 nonlethal) AND remaining 15 ordinary nonlethal -> 0 nonlethal, burn cleared!
      const fullPlan = computeRawRestRecoveryPlan(kineticist, {
        hours: 8,
        restoreHealth: true,
        restoreDailyUses: true,
      });
      expect(fullPlan.isFullRest).toBe(true);
      expect(fullPlan.lethalHpHealed).toBe(5);
      expect(fullPlan.burnNonlethalCleared).toBe(50);
      expect(fullPlan.clearKineticistBurn).toBe(true);
      expect(fullPlan.nextNonlethalHp).toBe(0);

      // 48-hour (2 full days) bed rest scales by floor(48 / 24) = 2 days -> 2 * (2 * 5 HD) = 20 lethal HP, 4 ability damage!
      const bedRest48 = computeRawRestRecoveryPlan(kineticist, {
        hours: 48,
        restoreHealth: true,
        restoreDailyUses: true,
      });
      expect(bedRest48.completeBedRestDays).toBe(2);
      expect(bedRest48.lethalHpHealed).toBe(20);
      expect(bedRest48.abilityDamageHealed).toBe(4);
      expect(bedRest48.extraBedRestHp).toBe(10);
      expect(bedRest48.extraBedRestAbilityDamage).toBe(2);

      // Keep Yesterday's Preparations gated on restoreDailyUses === true
      const noDailyPlan = computeRawRestRecoveryPlan(kineticist, {
        hours: 8,
        restoreHealth: true,
        restoreDailyUses: false,
        keepYesterdaysPreparations: true,
      });
      expect(noDailyPlan.effectiveKeepPreparations).toBe(false);

      // Non-living actor (Undead) -> restoreHealth recommended false + note
      const undead = {
        id: "und-1",
        system: {
          traits: { living: false, undead: true },
          attributes: { hp: { value: 10, max: 30, nonlethal: 0 } },
        },
        items: [],
      };
      const undSummary = buildSmartRestSummary(undead, { hours: 8 });
      expect(undSummary.isNonLiving).toBe(true);
      expect(undSummary.recommendedOptions.restoreHealth).toBe(false);
      expect(undSummary.nonRecoverableNotes.some((n) => n.toLowerCase().includes("non-living"))).toBe(true);
    });

    it("resolves elapsed buff time, '@cl' formulas, 'tenmin', concentration expiry, and partitions domain/school slots", () => {
      const cleric = {
        id: "cleric-6",
        system: {
          attributes: {
            hd: { total: 6 },
            hp: { value: 40, max: 40, nonlethal: 0 },
            spells: {
              spellbooks: {
                primary: {
                  domainSlotValue: 1,
                  spells: {
                    spell1: { value: 3, max: 3 },
                  },
                },
              },
            },
          },
        },
        items: [
          // 10h Mage Armor started at t=0; at t=21600 (6h elapsed -> 4h left), expires during 8h rest!
          { id: "b-ma", name: "Mage Armor", type: "buff", system: { active: true, duration: { value: 10, units: "hour", start: 0 } } },
          // @cl tenmin Barkskin (CL 6 -> 60m = 3600s) expires during 8h rest!
          { id: "b-bark", name: "Barkskin", type: "buff", system: { active: true, level: 6, duration: { value: "@cl", units: "tenmin" } } },
          // expiresAtWorldTime in flags["pf1-next"] (25000 - 21600 = 3400s remaining)
          { id: "b-flag", name: "Shield of Faith", type: "buff", system: { active: true }, flags: { "pf1-next": { expiresAtWorldTime: 25_000 } } },
          // Concentration actor buff expires on 8h rest, NOT on 2h rest
          { id: "b-conc", name: "Detect Magic", type: "buff", system: { active: true, duration: { units: "conc" } } },
          // 3 general 1st-level prepared spells + 1 domain 1st-level prepared spell (must NOT eat into the 3 general slots!)
          { id: "sp-bless", name: "Bless", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 2 } } },
          { id: "sp-clw", name: "Cure Light Wounds", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 1 } } },
          { id: "sp-dom", name: "Burning Hands (Domain)", type: "spell", system: { spellbook: "primary", level: 1, domain: true, preparation: { value: 0, max: 1 } } },
        ],
      };

      const summary8h = buildSmartRestSummary(cleric, { hours: 8, currentWorldTimeSeconds: 21_600 });
      expect(summary8h.expiringBuffs.map((b) => b.id)).toEqual(
        expect.arrayContaining(["b-ma", "b-bark", "b-flag", "b-conc"]),
      );

      // Short rest (2h) does NOT break concentration buff
      const summary2h = buildSmartRestSummary(cleric, { hours: 2, currentWorldTimeSeconds: 21_600 });
      expect(summary2h.expiringBuffs.map((b) => b.id)).not.toContain("b-conc");
      expect(summary2h.expiringBuffs.map((b) => b.id)).toContain("b-bark"); // 60m <= 2h

      // Domain slot partitioning: 3 general + 1 domain all restored without capping!
      const snap = snapshotPreparedSpells(cleric, { nowMs: 1000 });
      expect(snap?.entries.find((e) => e.spellId === "sp-dom")?.isDomainSlot).toBe(true);
      const plan = planKeepYesterdaysPreparations(snap, cleric);
      expect(plan.ok).toBe(true);
      expect(plan.cappedEntries).toHaveLength(0);
      expect(plan.totalPreparedRestored).toBe(4);
    });

    it("ActorRestDialog._rest gates short rest, clears Kineticist Burn on 8h, optionally advances world time & expires buffs", async () => {
      // Minimal Foundry shim for importing ActorRestDialog
      const origFoundry = (globalThis as any).foundry;
      const origGame = (globalThis as any).game;
      (globalThis as any).foundry ??= {
        applications: {
          api: {
            DocumentSheetV2: class {
              document: any;
              constructor(opts: any = {}) { this.document = opts.document; }
            },
            HandlebarsApplicationMixin: (Base: any) => class extends Base {},
          },
        },
      };
      const timeAdvance = vi.fn(async () => 28_800);
      (globalThis as any).game = {
        user: { isGM: true },
        time: { worldTime: 0, advance: timeAdvance },
      };

      try {
        // @ts-expect-error .mjs module has no sibling .d.mts file.
        const { ActorRestDialog } = await import("../../module/applications/actor/actor-rest.mjs");
        const performRest = vi.fn(async () => ({}));
        const update = vi.fn(async () => ({}));
        const updateEmbeddedDocuments = vi.fn(async () => []);
        const actor: any = {
          id: "kin-rest",
          name: "Yoon",
          isOwner: true,
          system: {
            attributes: { hd: { total: 5 }, hp: { value: 25, max: 50, nonlethal: 65 } },
            abilities: { str: { damage: 2 } },
          },
          flags: { "pf1-next": { kineticist: { burn: 10 } } },
          items: [
            { id: "b-exp", name: "Shield", type: "buff", system: { active: true, duration: { value: 5, units: "minute" } } },
            { id: "sp-1", name: "Grease", type: "spell", system: { spellbook: "primary", level: 1, preparation: { value: 0, max: 1 } } },
          ],
          getFlag: (s: string, k: string) => actor.flags[s]?.[k],
          setFlag: vi.fn(async () => ({})),
          performRest,
          update,
          updateEmbeddedDocuments,
        };

        const dlg = new ActorRestDialog({ document: actor });

        // 2h short rest: performRest gets restoreHealth=false, restoreDailyUses=false; only ordinary nonlethal healed (65->55)
        await ActorRestDialog._rest.call(dlg, {}, {}, {
          object: { restoreHealth: true, restoreDailyUses: true, longTermCare: true, hours: 2, keepYesterdaysPreparations: true },
        });
        expect(performRest).toHaveBeenCalledWith(expect.objectContaining({
          hours: 2,
          restoreHealth: false,
          restoreDailyUses: false,
          longTermCare: false,
        }));
        expect(update).toHaveBeenCalledWith({ "system.attributes.hp.nonlethal": 55 });
        expect(updateEmbeddedDocuments).not.toHaveBeenCalled();

        // 8h rest with advanceWorldTime & expireBuffs: clears all burn, advances world time by 28800s, deactivates expiring buff!
        performRest.mockClear();
        update.mockClear();
        updateEmbeddedDocuments.mockClear();
        await ActorRestDialog._rest.call(dlg, {}, {}, {
          object: { restoreHealth: true, restoreDailyUses: true, hours: 8, advanceWorldTime: true, expireBuffs: true },
        });
        expect(performRest).toHaveBeenCalledWith({ restoreHealth: true, restoreDailyUses: true, hours: 8 });
        expect(update).toHaveBeenCalledWith(expect.objectContaining({
          "system.attributes.hp.nonlethal": 0,
          "flags.pf1-next.kineticist.burn": 0,
        }));
        expect(timeAdvance).toHaveBeenCalledWith(28_800);
        expect(updateEmbeddedDocuments).toHaveBeenCalledWith("Item", [
          { _id: "b-exp", "system.active": false },
        ]);
      }
      finally {
        (globalThis as any).foundry = origFoundry;
        (globalThis as any).game = origGame;
      }
    });
  });
});
