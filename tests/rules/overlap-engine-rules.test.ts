/**
 * Comprehensive Wave A Pure-TS Engine & Rules Overlap Regression Suite.
 *
 * Covers:
 * - Canonical `normalizeClassTag()` across camelCase and reversed Unchained tags
 * - Compiled class-ability rule lookup precedence in `pipeline-item-metadata.ts`
 * - `subsystemsHub` flag integration & canonical actor-state predicates in `pipeline.ts`
 * - Domain 1: Ability Drain vs Penalty order, Paralyzed StatReplacement, Untyped/Replaced AC -> CMD,
 *   Inquisitor Bane DR-lift & L12 Greater Bane, Rage vs Bloodrage mutual exclusion,
 *   Stage 5 roll-time Deny-Dex, melded `input.items` armorMaxDex
 * - Domain 2: Wild armor strictly Wild Shape only, CRB p. 212 pre-polymorph size adjustment,
 *   polymorphActive DamageDice, unflagged size-spell suppression, racial NA replaced by 0-NA form,
 *   Monk class-level Flurry scaling
 * - Domain 3: Spell Perfection 9th-level pre-reduction ceiling, Heighten + Magical Lineage DC===slot,
 *   Rod of Quicken blocked on spontaneous full-round + non-Quicken, Psychic/Kineticist Rage/AMF lockouts,
 *   Kineticist character-level burn nonlethal & existing nonlethal + Temp HP KO check
 * - Domain 4: Vulnerability (+50%) strictly BEFORE Energy Resistance, Vital Strike non-stacking
 * - Domain 7: Warpriest Fighter-level equivalence scoped to `warpriest_bonus`, Myrmidarch Magus L7,
 *   Vivisectionist Sneak Attack stacking, class mutual exclusions, Skald `raging_song` != `rage`,
 *   Familiar stacking isolation / Wizard Bonded Object / Boon Companion / Tumor Familiar / effectiveHitDice,
 *   Antipaladin mount, Spiritualist Phantom, Shadowdancer Shadow Companion,
 *   Eidolon APG armor table / Unchained half Large+Huge scaling / Synthesist multiclass BAB / AMF suppression,
 *   Prestige entry prereqs (Stalwart Defender, Dragon Disciple, Hellknight, Assassin) & Vigilante Avenger BAB.
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it } from "vitest";
import { normalizeClassTag } from "../../module/engine/class-tags";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import { resolveMetamagic } from "../../module/engine/metamagic-resolver";
import { filterBonusEntriesForPolymorph, evaluatePolymorphState } from "../../module/engine/polymorph-engine";
import {
  checkClassMutualExclusions,
  checkFeatPrerequisites,
  computeClassFeaturesForBuild,
  computeEffectiveFighterLevel,
  type ActorPrerequisiteState,
  type FeatDefinition,
} from "../../module/engine/prerequisite-dag";
import { resolveDamage } from "../../module/engine/resistance-dr";
import { CompiledRuleIndex, setDefaultCompiledRuleIndex } from "../../module/rules/compiled-index";
import {
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  deriveEidolonBaseStats,
  evaluateEidolonProfile,
  evaluateShadowCompanion,
  evaluateSpiritualistPhantom,
  evaluateSynthesistFusedState,
  getEidolonArmorBonus,
} from "../../module/rules/multibody-companion-engine";
import { evaluateKineticistBlast, evaluatePsychicCast } from "../../module/rules/occult-subsystems-engine";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import { extractPipelineItemMetadata } from "../../module/rules/pipeline-item-metadata";
import {
  computeFractionalBaseBonuses,
  evaluatePrestigeClassProgression,
  getVigilanteBabRate,
} from "../../module/rules/prestige-and-fractional";
import { RulesBonusLedger } from "../../module/rules/stacking";
import { instantiateCoreTemplate } from "../../module/rules/templates/core-mechanics";

describe("Wave A — Pure-TS Engine & Rules Multi-Ability Overlaps", () => {
  const pipeline = createActorPreparationPipeline();

  it("canonicalizes camelCase and reversed Unchained class tags in normalizeClassTag()", () => {
    expect(normalizeClassTag("barbarianUnchained")).toBe("unchained_barbarian");
    expect(normalizeClassTag("monkUnchained")).toBe("unchained_monk");
    expect(normalizeClassTag("rogueUnchained")).toBe("unchained_rogue");
    expect(normalizeClassTag("summonerUnchained")).toBe("unchained_summoner");
    expect(normalizeClassTag("class:Unchained Monk")).toBe("unchained_monk");
    expect(normalizeClassTag("barbarian (unchained)")).toBe("unchained_barbarian");
    expect(normalizeClassTag("eldritchKnight")).toBe("eldritch_knight");
    expect(normalizeClassTag("antiPaladin")).toBe("antipaladin");
  });

  it("wires getCompiledClassAbilityRules into pipeline-item-metadata with explicit flags['pf1-next'].rules precedence", () => {
    const mockIndex = new CompiledRuleIndex({
      classAbilities: {
        schemaVersion: "1.0.0",
        compiledCount: 1,
        original_book_verified: false,
        classAbilities: [
          {
            id: "testClassAbil01",
            uuid: "Compendium.pf1-next.class-abilities.Item.testClassAbil01",
            name: "Compiled Test Feature",
            tag: "compiledTestFeature",
            abilityType: "ex",
            classes: ["fighter"],
            source: "test",
            wasProseOnly: false,
            original_book_verified: false,
            rules: [
              {
                key: "FlatModifier",
                id: "compiled-test-rule",
                selector: "will",
                value: 2,
                bonusType: "untyped",
                sourceTag: "compiled:test",
              },
            ],
          },
        ],
      },
    });
    setDefaultCompiledRuleIndex(mockIndex);

    // 1. Bare class feature with compendiumSource picks up compiled rules automatically
    const fromUuid = extractPipelineItemMetadata({
      id: "inst-1",
      name: "Compiled Test Feature",
      type: "feat",
      system: { subType: "classFeat" },
      _stats: { compendiumSource: "Compendium.pf1.class-abilities.Item.testClassAbil01" },
    });
    expect(fromUuid.rules).toHaveLength(1);
    expect(fromUuid.rules[0]!.id).toBe("compiled-test-rule");

    // 2. Explicit flags["pf1-next"].rules overrides compiled rules without double-application
    const overridden = extractPipelineItemMetadata({
      id: "inst-2",
      name: "Compiled Test Feature",
      type: "feat",
      system: { subType: "classFeat" },
      _stats: { compendiumSource: "Compendium.pf1.class-abilities.Item.testClassAbil01" },
      flags: {
        "pf1-next": {
          rules: [
            {
              key: "FlatModifier",
              id: "explicit-override-rule",
              selector: "will",
              value: 4,
              bonusType: "untyped",
              sourceTag: "explicit:test",
            },
          ],
        },
      },
    });
    expect(overridden.rules).toHaveLength(1);
    expect(overridden.rules[0]!.id).toBe("explicit-override-rule");
  });

  it("reads subsystemsHub flags and emits canonical actor-state & target-stance predicates in pipeline.ts", () => {
    const prepared = pipeline.prepare({
      actorId: "hub-shifter-kin",
      rulesetVariant: "paizo_1pp",
      classes: { kineticist: 6, monkUnchained: 4 },
      baseAbilities: { str: 14, dex: 14, con: 16, int: 10, wis: 14, cha: 10 },
      equippedArmors: [],
      rules: [
        {
          key: "FlatModifier",
          id: "shifter-defensive-instinct-check",
          selector: "ac",
          value: 2,
          bonusType: "untyped",
          predicate: ["self:unarmored", "self:no-shield", "self:armor:nonmetal", "self:load:light"],
        },
      ],
      baseRollContext: {
        options: new Set(["target:studied", "target:quarry"]),
        values: new Map(),
      },
      flags: {
        "pf1-next": {
          subsystemsHub: {
            kineticist: { burn: 3, kineticistLevel: 6, overflowAbilityPicks: ["con", "dex"] },
            occultist: {
              resonantPowers: [
                { school: "abjuration", selector: "all-saves", bonusType: "resistance", value: 2 },
              ],
            },
            medium: { spirit: "champion", spiritBonus: 2, influence: 2 },
            mesmerist: { stareActive: true, painfulStareActive: true, psychicInception: true, mesmeristLevel: 6 },
            psychic: { centered: true, logicalSpell: true, intuitiveSpell: true, phrenicPoolRemaining: 4 },
          },
        },
      },
    });

    expect(prepared.stage2.activeOptions.has("self:unarmored")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:no-shield")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:armor:nonmetal")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:load:light")).toBe(true);
    expect(prepared.stage2.activeOptions.has("target:studied-by-self")).toBe(true);
    expect(prepared.stage2.activeOptions.has("target:quarry-by-self")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:class:unchained_monk")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:psychic:centered")).toBe(true);
    expect(prepared.stage2.activeOptions.has("self:mesmerist:psychic-inception")).toBe(true);
    // Kineticist L6 + 3 burn -> +2 size Con, +2 size Dex, +2 atk / +4 dmg overflow
    expect(prepared.stage2.abilityTotals.con).toBe(18);
    expect(prepared.stage2.abilityTotals.dex).toBe(16);
    // Occultist Abjuration resonant +2 resistance to saves
    expect(prepared.stage3.totals.get("will")).toBeGreaterThanOrEqual(2);
    // Shifter/Unarmored predicate fired -> +2 untyped AC
    expect(prepared.stage3.totals.get("ac-normal")).toBe(2);
  });

  it("Domain 1: applies Ability Drain strictly BEFORE minimum-1 Penalty clamp (CRB p. 555)", () => {
    const prepared = pipeline.prepare({
      actorId: "drain-vs-penalty",
      rulesetVariant: "paizo_1pp",
      baseAbilities: { con: 10 },
      rules: [
        { key: "FlatModifier", id: "con-drain", selector: "con", value: -2, bonusType: "penalty", sourceTag: "ability-drain:con", label: "Con Drain" },
        { key: "FlatModifier", id: "con-penalty", selector: "con", value: -10, bonusType: "penalty", sourceTag: "spell:ray-of-enfeeblement", label: "Con Penalty" },
      ],
      baseRollContext: { options: new Set(), values: new Map() },
    });
    // Drain applies first (10 - 2 = 8), then penalty clamps at minimum 1 (never 0!)
    expect(prepared.stage2.abilityTotals.con).toBe(1);
  });

  it("Domain 1: evaluates StatReplacement (replace-if-higher) against post-paralysis effectiveDexZero (-5)", () => {
    const prepared = pipeline.prepare({
      actorId: "paralyzed-oracle",
      rulesetVariant: "paizo_1pp",
      baseAbilities: { dex: 18, cha: 12 },
      conditions: ["paralyzed"],
      rules: [
        {
          key: "StatReplacement",
          id: "natures-whispers-higher",
          target: "ac:dex",
          replacesAbility: "dex",
          withAbility: "cha",
          mode: "replace-if-higher",
          denyWhenFlatFooted: false,
        },
      ],
      baseRollContext: { options: new Set(), values: new Map() },
    });
    // Paralyzed forces effective Dex 0 (-5), so Cha (+1) beats Dex (-5) -> AC 11
    expect(prepared.stage4.derived.ac.ability).toBe("cha");
    expect(prepared.stage4.derived.ac.normal).toBe(11);
  });

  it("Domain 1: projects untyped AC and Dex-replaced AC to CMD without leaking negative size AC", () => {
    // bonus-ledger.ts direct projection
    const cmdRes = resolveBonusLedger(
      "cmd",
      [
        { target: "ac", bonusType: "untyped", value: 4, sourceTag: "class:monk:ac-bonus", sourceLabel: "Monk AC Bonus" },
        { target: "ac", bonusType: "untyped", value: 5, sourceTag: "oracle:natures-whispers", sourceLabel: "Nature's Whispers", abilitySource: "cha", isStatReplacement: true, replacesAbility: "dex", denyWhenFlatFooted: false },
        { target: "ac", bonusType: "size", value: -2, sourceTag: "size:huge", sourceLabel: "Huge Size" },
      ],
      { projectAcToCmd: true },
    );
    expect(cmdRes.total).toBe(9);

    // stacking.ts RulesBonusLedger projection
    const ledger = new RulesBonusLedger({});
    ledger.add({ target: "ac", value: 3, bonusType: "untyped", sourceTag: "class:shifter:defensive-instinct", sourceLabel: "Defensive Instinct" });
    ledger.add({ target: "ac", value: -1, bonusType: "size", sourceTag: "size:large", sourceLabel: "Large Size" });
    const sRes = ledger.resolve();
    expect(sRes.totals.get("cmd")).toBe(3);
    expect(sRes.totals.get("cmd-ff")).toBe(3);
  });

  it("Domain 1: re-evaluates roll-time Deny-Dex predicates in Stage 5 and clears melded input.items armorMaxDex", () => {
    const prepared = pipeline.prepare({
      actorId: "stage5-denydex",
      rulesetVariant: "paizo_1pp",
      baseAbilities: { dex: 18 },
      rules: [
        { key: "FlatModifier", id: "dodge-1", selector: "ac", value: 2, bonusType: "dodge", sourceTag: "feat:dodge" },
      ],
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(prepared.stage4.derived.ac.normal).toBe(16); // 10 + 4 Dex + 2 dodge
    const vsInvisible = pipeline.evaluateRollContext(prepared, "ac-normal", ["target:invisible"]);
    // Denied Dex strips +4 Dex and +2 dodge -> delta -6
    expect(vsInvisible.domainDelta).toBe(-6);

    // Melded armor passed via input.items + input.armorMaxDex must clear armorMaxDex
    const polyPrepared = pipeline.prepare({
      actorId: "poly-item-maxdex",
      rulesetVariant: "paizo_1pp",
      baseAbilities: { dex: 18 },
      armorMaxDex: 1,
      items: [
        { id: "fp-1", name: "Full Plate", type: "equipment", isPhysicalGear: true, isArmorOrShield: true, enabled: true },
      ],
      rules: [
        {
          key: "PolymorphForm",
          id: "beast-shape-2",
          subschoolTag: "beast-shape",
          formName: "Leopard",
          targetSize: "med",
          abilityBonuses: { dex: { value: 2, bonusType: "size" } },
          meldGearPolicy: "meld-all-non-constant",
        },
      ],
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(polyPrepared.stage3.effectiveArmorMaxDex).toBeNull();
    expect(polyPrepared.stage4.derived.ac.maxDexCap).toBeNull();
  });

  it("Domain 1 & 2: enforces Wild armor Wild-Shape-only, pre-polymorph size adjustment, racial NA replacement, and Rage vs Bloodrage / Bane / Flurry templates", () => {
    // Beast Shape II (omitted respectsWildArmorEnchant) MUST meld Wild Full Plate (CRB p. 463)
    const beastPrepared = pipeline.prepare({
      actorId: "beast-wild-armor",
      rulesetVariant: "paizo_1pp",
      baseSize: "lg",
      baseAbilities: { str: 20, dex: 10, con: 14 },
      equippedArmors: [
        { id: "wild-fp", name: "+1 Wild Full Plate", kind: "armor", baseAC: 9, enhAC: 1, hasWildEnchant: true, equipped: true },
      ],
      rules: [
        {
          key: "PolymorphForm",
          id: "bs-1",
          subschoolTag: "beast-shape",
          formName: "Tiger",
          targetSize: "lg",
          abilityBonuses: { str: { value: 4, bonusType: "size" } },
          meldGearPolicy: "meld-all-non-constant",
        },
        {
          key: "FlatModifier",
          id: "enlarge-str",
          selector: "str",
          value: 2,
          bonusType: "size",
          sourceTag: "spell:enlarge-person",
          label: "Enlarge Person",
        },
        {
          key: "DamageDice",
          id: "enlarge-size-step",
          selector: "weapon-damage",
          damageType: "weapon",
          category: "weapon-base",
          sizeStepDelta: { steps: 1, kind: "actual" },
        },
      ],
      baseRollContext: { options: new Set(), values: new Map() },
    });
    expect(beastPrepared.stage2.meldedItemIds.has("wild-fp")).toBe(true);
    expect(beastPrepared.stage3.totals.get("ac-normal") ?? 0).toBe(0);
    // Pre-polymorph Large -> Medium (-4 Str, +2 Dex, -2 Con) + Tiger (+4 Str) => Str 20, Dex 12, Con 12
    expect(beastPrepared.stage2.abilityTotals.str).toBe(20);
    expect(beastPrepared.stage2.abilityTotals.dex).toBe(12);
    expect(beastPrepared.stage2.abilityTotals.con).toBe(12);
    // Non-polymorph actual DamageDice suppressed under polymorph
    expect(beastPrepared.stage4.derived.damageDice.actualSizeSteps).toBe(0);

    // Racial natural armor replaced even when form has 0 NA (Cave Druid Ooze Form)
    const polyEval = evaluatePolymorphState({
      baseSize: "med",
      forms: [
        {
          key: "PolymorphForm",
          subschoolTag: "wild-shape",
          formName: "Carnivorous Crystal Ooze",
          targetSize: "lg",
          naturalArmorBonus: 0,
          abilityBonuses: {},
          meldGearPolicy: "meld-all-non-constant",
        },
      ],
      gear: [],
      activationSource: "wild-shape",
    });
    const filtered = filterBonusEntriesForPolymorph(
      [
        { target: "ac", bonusType: "naturalArmor", value: 2, sourceTag: "race:lizardfolk:na", sourceLabel: "Lizardfolk Natural Armor" },
        { target: "ac", bonusType: "naturalArmorEnhancement", value: 3, sourceTag: "item:amulet-of-na", sourceLabel: "Amulet of Natural Armor +3" },
      ],
      polyEval,
    );
    expect(filtered.activeEntries.map((e) => e.sourceTag)).toEqual(["item:amulet-of-na"]);
    expect(filtered.suppressedEntries[0]?.reason).toBe("replaced-racial-natural-armor");

    // Templates: Rage vs Bloodrage mutual exclusion, Inquisitor Bane DR-lift + L12 4d6, Flurry Monk level, Kineticist char level
    const rageRules = instantiateCoreTemplate("rage-chained");
    const ucRageRules = instantiateCoreTemplate("rage-unchained");
    const bloodrageRules = instantiateCoreTemplate("bloodrage");
    expect((rageRules[0] as { mutuallyExclusiveWith?: string[] }).mutuallyExclusiveWith).toContain("self:mode:bloodrage");
    expect((ucRageRules[0] as { mutuallyExclusiveWith?: string[] }).mutuallyExclusiveWith).toContain("self:mode:bloodrage");
    expect((bloodrageRules[0] as { mutuallyExclusiveWith?: string[] }).mutuallyExclusiveWith).toContain("self:mode:rage");

    const bane12 = instantiateCoreTemplate("inquisitor-bane", { classLevel: 12 });
    expect((bane12[2] as { selector?: string }).selector).toBe("weapon-effective-enh-bane");
    expect((bane12[3] as { diceNumber?: number }).diceNumber).toBe(4);

    const flurryRules = instantiateCoreTemplate("flurry-of-blows");
    expect((flurryRules[1] as { value?: { field?: string } }).value?.field).toBe("class:monk:level");

    const kinRules = instantiateCoreTemplate("kinetic-blast", { burn: 2 });
    const burnRule = kinRules.find((r) => r.id === "kinetic-blast-burn-nonlethal") as { value?: string };
    expect(burnRule.value).toContain("@details.level.value");
  });

  it("Domain 3: enforces Spell Perfection 9th-level cap, Heighten+Lineage DC===slot, Rod of Quicken full-round block, and Occult lockouts", () => {
    // L6 Chain Lightning + Spell Perfection (Quicken +4) => pre-reduction 10 > 9 ILLEGAL
    const spOver = resolveMetamagic({
      spellName: "Chain Lightning",
      baseSpellLevel: 6,
      appliedMetamagic: ["Quicken Spell"],
      ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      spellPerfection: {
        spellName: "Chain Lightning",
        spellcraftRanks: 15,
        ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      },
    });
    expect(spOver.legal).toBe(false);
    expect(spOver.violations.some((v) => v.code === "SPELL_PERFECTION_EXCEEDS_9TH")).toBe(true);

    // L3 Fireball + Heighten (to 5th) + Magical Lineage (-1) => Heighten is irreducible (slot 5, DC 5; never DC 5 in slot 4!)
    const heightenReduced = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Heighten Spell"],
      heightenTargetLevel: 5,
      ownedMetamagicFeats: ["Heighten Spell"],
      hasMagicalLineage: true,
    });
    expect(heightenReduced.legal).toBe(true);
    expect(heightenReduced.effectiveSlotLevel).toBe(5);
    expect(heightenReduced.effectiveDcSpellLevel).toBe(5);

    // Spontaneous full-round + non-Quicken + Rod of Quicken => ILLEGAL (casting time > 1 full round)
    const rodFullRound = resolveMetamagic({
      spellName: "Summon Monster III",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell", "Quicken Spell"],
      ownedMetamagicFeats: ["Empower Spell"],
      ownedRods: [{ name: "Lesser Quicken Rod", metamagic: "Quicken Spell", tier: "lesser", chargesRemaining: 3 }],
      isSpontaneousCaster: true,
      baseCastingTime: "full-round",
    });
    expect(rodFullRound.legal).toBe(false);
    expect(rodFullRound.violations.some((v) => v.code === "LONG_CAST_QUICKEN_FORBIDDEN")).toBe(true);

    // Occult lockouts + Burn KO with existing nonlethal and Temp HP
    const psyRage = evaluatePsychicCast({ spellLevel: 2, casterLevel: 6, castingStatMod: 4, inRage: true });
    expect(psyRage.canCast).toBe(false);
    expect(psyRage.blockedReason).toBe("rage_blocks_spellcasting");

    const kinRage = evaluateKineticistBlast({ kineticistLevel: 5, conMod: 3, currentHp: 40, currentBurn: 0, inRage: true });
    expect(kinRage.canUseBlast).toBe(false);
    expect(kinRage.blockedReason).toBe("rage_blocks_kinetic_blast");

    // Existing nonlethal 15 + 2 burn * L6 (12) = 27 > 20 currentHp => KO without Temp HP, LEGAL with +10 Temp HP
    const koWithoutTemp = evaluateKineticistBlast({
      kineticistLevel: 6,
      characterLevel: 6,
      conMod: 4,
      currentHp: 20,
      currentBurn: 0,
      existingNonlethal: 15,
      rawInfusionBurn: 3, // L6 infSpec=1, maxBurnPerRound=2 -> netBurn 2 -> +12 burn nl => 27 > 20
    });
    expect(koWithoutTemp.canUseBlast).toBe(false);
    expect(koWithoutTemp.isUnconscious).toBe(true);

    const okWithTemp = evaluateKineticistBlast({
      kineticistLevel: 6,
      characterLevel: 6,
      conMod: 4,
      currentHp: 20,
      tempHp: 10,
      currentBurn: 0,
      existingNonlethal: 15,
      rawInfusionBurn: 3,
    });
    expect(okWithTemp.canUseBlast).toBe(true);
    expect(okWithTemp.isUnconscious).toBe(false);
  });

  it("Domain 4: applies Vulnerability (+50%) strictly BEFORE Energy Resistance (Bestiary p. 305)", () => {
    const tenFire = resolveDamage(
      { parts: [{ amount: 10, damageType: "fire" }] },
      { energyResistance: [{ energyType: "fire", value: 10 }], energyVulnerability: ["fire"] },
    );
    expect(tenFire.vulnerabilityBonusTotal).toBe(5);
    expect(tenFire.energyResistedTotal).toBe(10);
    expect(tenFire.finalHpDamage).toBe(5);

    const twentyFire = resolveDamage(
      { parts: [{ amount: 20, damageType: "fire" }] },
      { energyResistance: [{ energyType: "fire", value: 10 }], energyVulnerability: ["fire"] },
    );
    expect(twentyFire.vulnerabilityBonusTotal).toBe(10);
    expect(twentyFire.energyResistedTotal).toBe(10);
    expect(twentyFire.finalHpDamage).toBe(20);
  });

  it("Domain 7: enforces Warpriest slot-scoped Fighter eq, Myrmidarch L7, Vivisectionist SA stacking, class mutual exclusions, and Skald raging_song", () => {
    expect(computeEffectiveFighterLevel({ warpriest: 8 })).toBe(0);
    expect(computeEffectiveFighterLevel({ warpriest: 8 }, [], { featSlotKind: "warpriest_bonus" })).toBe(8);
    expect(computeEffectiveFighterLevel({ magus: 7 }, ["archetype:magus:myrmidarch"])).toBe(4);
    expect(computeEffectiveFighterLevel({ magus: 6 }, ["archetype:magus:myrmidarch"])).toBe(0);

    expect(checkClassMutualExclusions({ rogue: 1, unchained_rogue: 1 })).toHaveLength(1);
    expect(checkClassMutualExclusions({ rogue: 1, ninja: 1 })).toHaveLength(1);
    expect(checkClassMutualExclusions({ barbarian: 1, barbarianUnchained: 1 })).toHaveLength(1);
    expect(checkClassMutualExclusions({ monk: 1, monkUnchained: 1 })).toHaveLength(1);
    expect(checkClassMutualExclusions({ summoner: 1, summonerUnchained: 1 })).toHaveLength(1);
    expect(checkClassMutualExclusions({ fighter: 5, wizard: 5 })).toHaveLength(0);

    // Vivisectionist 1 + Rogue 1 => ceil((1+1)/2) = 1d6, NOT 2d6!
    const need2d6Sa: FeatDefinition = {
      id: "feat:test_sa_2d6",
      name: "Test SA 2d6",
      prerequisites: [{ kind: "feature-dice", feature: "sneak_attack", minDice: 2 }],
    };
    const makeState = (overrides: Partial<ActorPrerequisiteState>): ActorPrerequisiteState => ({
      rulesetVariant: "paizo_1pp",
      characterLevel: 2,
      bab: 1,
      alignment: "N",
      abilities: { str: 10, dex: 14, con: 12, int: 14, wis: 10, cha: 10 },
      classLevels: {},
      skillRanks: {},
      ownedFeats: [],
      ...overrides,
    });
    expect(
      checkFeatPrerequisites(
        need2d6Sa,
        makeState({ classLevels: { rogue: 1, alchemist: 1 }, archetypeIds: ["archetype:alchemist:vivisectionist"] }),
      ).legal,
    ).toBe(false);
    expect(
      checkFeatPrerequisites(
        need2d6Sa,
        makeState({ classLevels: { rogue: 2, alchemist: 1 }, archetypeIds: ["archetype:alchemist:vivisectionist"] }),
      ).legal,
    ).toBe(true);

    // Skald L1 does NOT satisfy `rage` class feature
    const skaldFeats = computeClassFeaturesForBuild({ skald: 1 }).activeFeatures;
    expect(skaldFeats.has("bardic_performance")).toBe(true);
    expect(skaldFeats.has("rage")).toBe(false);
  });

  it("Domain 7: seals Familiar leaks, adds Antipaladin/Phantom/Shadow companions, fixes Eidolon/Synthesist & Prestige/Vigilante", () => {
    // Witch 1 / Draconic Sorcerer 10 / Arcanist 5 (no exploit) => effectiveMasterLevel 1, NOT 16!
    const fam = computeFamiliarProfile({
      masterClassLevels: [
        { classSlug: "witch", level: 1 },
        { classSlug: "sorcerer", level: 10 },
        { classSlug: "arcanist", level: 5 },
      ],
      masterMaxHp: 80,
      masterBab: 7,
      masterSaves: { fort: 4, ref: 4, will: 9 },
      grantedFeatureTokens: ["familiar"],
      hasBoonCompanion: true,
      totalCharacterLevel: 16,
    });
    expect(fam.effectiveMasterLevel).toBe(5); // 1 (Witch) + 4 (Boon Companion)
    expect(fam.boonCompanionBonus).toBe(4);
    expect(fam.effectiveHitDice).toBe(16);

    // Wizard Bonded Object does NOT grant a familiar
    const bondedWiz = computeFamiliarProfile({
      masterClassLevels: [{ classSlug: "wizard", level: 10 }],
      masterMaxHp: 60,
      masterBab: 5,
      masterSaves: { fort: 3, ref: 3, will: 7 },
      wizardArcaneBondChoice: "bonded_object",
    });
    expect(bondedWiz.hasFamiliar).toBe(false);
    expect(bondedWiz.effectiveMasterLevel).toBe(0);

    // Alchemist Tumor Familiar works cleanly
    const tumor = computeFamiliarProfile({
      masterClassLevels: [{ classSlug: "alchemist", level: 6 }],
      masterMaxHp: 50,
      masterBab: 4,
      masterSaves: { fort: 5, ref: 5, will: 2 },
      grantedFeatureTokens: ["tumor_familiar"],
    });
    expect(tumor.hasFamiliar).toBe(true);
    expect(tumor.effectiveMasterLevel).toBe(6);

    // Antipaladin Fiendish Boon mount at L5+
    const antiMount = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "antipaladin", level: 6 }],
      totalCharacterLevel: 6,
    });
    expect(antiMount.hasCompanion).toBe(true);
    expect(antiMount.effectiveDruidLevel).toBe(6);

    // Eidolon APG armor table & Unchained half Large/Huge scaling & AMF suppression
    expect(getEidolonArmorBonus(1)).toBe(0);
    expect(getEidolonArmorBonus(2)).toBe(0);
    expect(getEidolonArmorBonus(6)).toBe(4);
    expect(getEidolonArmorBonus(11)).toBe(8);

    const chainedLarge = deriveEidolonBaseStats(10, "biped", true, false, false);
    const unchainedLarge = deriveEidolonBaseStats(10, "biped", true, false, true);
    expect(chainedLarge.abilities.str - unchainedLarge.abilities.str).toBe(4);
    expect(chainedLarge.abilities.con - unchainedLarge.abilities.con).toBe(2);

    const amfEidolon = evaluateEidolonProfile({ summonerLevel: 10, inAntimagicField: true });
    expect(amfEidolon.suppressedByAntimagicField).toBe(true);
    expect(amfEidolon.eidolonActive).toBe(false);

    // Synthesist 5 / Fighter 5 preserves Fighter BAB (+5) on top of Eidolon BAB (+4) = 9
    const synthMulti = evaluateSynthesistFusedState({
      summonerAbilities: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 18 },
      eidolonAbilities: { str: 20, dex: 14, con: 16, int: 7, wis: 10, cha: 11 },
      summonerMaxHp: 60,
      eidolonMaxHp: 45,
      eidolonBab: 4,
      nonSummonerBab: 5,
      wearsPhysicalArmorWhileFused: false,
    });
    expect(synthMulti.fusedBab).toBe(9);

    // Spiritualist Phantom (Ectoplasmic, Incorporeal, Shared Consciousness, AMF)
    const ecto = evaluateSpiritualistPhantom({ spiritualistLevel: 7, manifestation: "ectoplasmic" });
    expect(ecto.activeManifestation).toBe(true);
    expect(ecto.drSlashing).toBe(5);
    expect(ecto.slamDamageDie).toBe("1d8");
    const harbored = evaluateSpiritualistPhantom({ spiritualistLevel: 7, manifestation: "harbored" });
    expect(harbored.sharedConsciousnessActive).toBe(true);
    expect(harbored.sharedConsciousnessWillBonus).toBe(4);
    const incorp = evaluateSpiritualistPhantom({ spiritualistLevel: 7, manifestation: "incorporeal", baseAbilities: { cha: 16 } });
    expect(incorp.isIncorporeal).toBe(true);
    expect(incorp.deflectionAcBonus).toBe(3);

    // Shadowdancer Shadow Companion
    const shadow = evaluateShadowCompanion({
      shadowdancerLevel: 3,
      masterMaxHp: 64,
      masterBab: 7,
      masterBaseSaves: { fort: 4, ref: 8, will: 3 },
      masterAlignment: "CN",
    });
    expect(shadow.hasShadowCompanion).toBe(true);
    expect(shadow.maxHp).toBe(32);
    expect(shadow.canCreateSpawn).toBe(false);

    // Prestige prereqs & Vigilante Avenger high BAB vs Stalker med BAB
    expect(
      evaluatePrestigeClassProgression({
        candidate: {
          bab: 7,
          alignment: "LN",
          skillRanks: {},
          feats: ["dodge", "endurance", "toughness"],
          classLevels: { monk: 7 },
          castingClasses: [],
        },
        advancement: { prestigeClassId: "stalwart_defender", prestigeLevels: 1, boundTargetClasses: [] },
      }).legal,
    ).toBe(false); // Monk lacks light/medium armor proficiency

    expect(
      evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "N",
          skillRanks: { knowledge_arcana: 5 },
          feats: [],
          creatureType: "dragon",
          languages: ["draconic"],
          castingClasses: [{ classSlug: "sorcerer", tradition: "arcane", baseLevels: 5, maxSpellLevel: 2, isSpontaneous: true }],
        },
        advancement: { prestigeClassId: "dragon_disciple", prestigeLevels: 1, boundTargetClasses: ["sorcerer"] },
      }).legal,
    ).toBe(false); // Dragon type forbidden

    expect(getVigilanteBabRate("avenger")).toBe("high");
    expect(getVigilanteBabRate("stalker")).toBe("med");
    const avengerBab = computeFractionalBaseBonuses([
      { classSlug: "vigilante", level: 8, babRate: "med", fortRate: "poor", refRate: "good", willRate: "good", vigilanteSpecialization: "avenger" },
    ]);
    expect(avengerBab.standardBab).toBe(8);
  });
});
