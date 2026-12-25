import { describe, expect, it } from "vitest";

import {
  BonusLedger,
  collectDenyDexCauses,
  createRollContext,
  effectiveDenyDex,
  evaluateCharacterBenchpressing,
  evaluatePredicate,
  explainPredicate,
  getEmpiricalCRBenchmark,
  hasUncannyDodge,
  isAbilityTargetPath,
  normalizeLegacyBucketKey,
  reduceLegacyChanges,
  resolveBonusLedger,
  type DamageDiceRule,
  type FlatModifierRule,
  type PolymorphFormRule,
  type StatReplacementRule,
} from "../../module/engine/index";
import {
  createActorPreparationPipeline,
  evaluateFlatModifier,
  evaluateRollContext,
  evaluateStatReplacements,
  extractPipelineItemMetadata,
  projectTargetSelectors,
  RulesBonusLedger,
  validateFlatModifier,
  type ActorPipelineInput,
} from "../../module/rules/index";

function basePipelineInput(overrides: Partial<ActorPipelineInput> = {}): ActorPipelineInput {
  return {
    actorId: "wave2-test-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: createRollContext(),
    level: 10,
    bab: 5,
    baseSaves: { fort: 4, ref: 3, will: 3 },
    baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 18 },
    baseSize: "med",
    ...overrides,
  };
}

describe("Wave 2A — Bonus Algebra, Stacking, Legacy Reducer & 5-Stage Pipeline RAW Fixes", () => {
  /* ======================================================================== */
  /*  1. Inherent Non-Ability Cap & Legacy Reducer Hardening (#5.1, #5.13)    */
  /* ======================================================================== */
  describe("1. Inherent non-ability cap & legacy reducer hardening", () => {
    it("rejects positive inherent bonuses on non-ability targets by default while capping ability targets at +5", () => {
      const acInherent = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "inherent", value: 10, sourceTag: "exploit:ac" },
      ]);
      expect(acInherent.total).toBe(0);
      expect(acInherent.rejectedModifiers).toHaveLength(1);
      expect(acInherent.rejectedModifiers[0]?.reason).toBe("inherent-non-ability-target");

      // Positive boundary: ability target still clamps +7 -> +5
      const strInherent = resolveBonusLedger("str", [
        { target: "str", bonusType: "inherent", value: 7, sourceTag: "spell:wish" },
      ]);
      expect(strInherent.total).toBe(5);
      expect(strInherent.shadowedModifiers[0]?.reason).toBe("inherent-cap");
    });

    it("restricts isAbilityTargetPath to exact score paths and rejects non-ability inherent per-change without batch contamination", () => {
      expect(isAbilityTargetPath("system.abilities.str.total")).toBe(true);
      expect(isAbilityTargetPath("system.abilities.dex.base")).toBe(true);
      expect(isAbilityTargetPath("system.abilities.cha.value")).toBe(true);
      expect(isAbilityTargetPath("ability:wis")).toBe(true);
      expect(isAbilityTargetPath("con")).toBe(true);

      // Derived subpaths must NEVER qualify as ability score targets
      expect(isAbilityTargetPath("system.abilities.str.checkMod")).toBe(false);
      expect(isAbilityTargetPath("system.abilities.str.damage")).toBe(false);
      expect(isAbilityTargetPath("system.abilities.dex.mod")).toBe(false);
      expect(isAbilityTargetPath("system.attributes.savingThrows.will.total")).toBe(false);

      // Mixed batch: str.total (+7 -> +5) MUST NOT contaminate will (+7 -> rejected)
      const strCh = {
        id: "c-str",
        isActive: true,
        operator: "add",
        type: "inherent",
        value: 7,
        target: "system.abilities.str.total",
        document: { uuid: "Spell.wish" },
      };
      const willCh = {
        id: "c-will",
        isActive: true,
        operator: "add",
        type: "inherent",
        value: 7,
        target: "system.attributes.savingThrows.will.total",
        document: { uuid: "Spell.bogus" },
      };
      const checkModCh = {
        id: "c-chk",
        isActive: true,
        operator: "add",
        type: "inherent",
        value: 4,
        target: "system.abilities.str.checkMod",
        document: { uuid: "Spell.bogus2" },
      };

      const mixed = reduceLegacyChanges([strCh, willCh, checkModCh]);
      expect(mixed.total).toBe(5);
      expect(mixed.selected).toEqual([strCh]);
      expect(mixed.effectiveValues.get(strCh)).toBe(5);
    });

    it("normalizes compact legacy bucket aliases and breaks equal-value ties deterministically", () => {
      expect(normalizeLegacyBucketKey("natural  armor")).toBe("naturalArmor");
      expect(normalizeLegacyBucketKey("armor__enhancement")).toBe("armorEnhancement");
      expect(normalizeLegacyBucketKey("shield - enhancement")).toBe("shieldEnhancement");
      expect(normalizeLegacyBucketKey("base")).toBe("base");
      expect(normalizeLegacyBucketKey("haste")).toBe("haste");

      // Two equal-value morale bonuses from different sources pick deterministic winner regardless of order
      const a = { id: "a", isActive: true, operator: "add", type: "morale", value: 3, document: { uuid: "Item.alpha" } };
      const b = { id: "b", isActive: true, operator: "add", type: "morale", value: 3, document: { uuid: "Item.zeta" } };
      const fwd = reduceLegacyChanges([a, b]);
      const rev = reduceLegacyChanges([b, a]);
      expect(fwd.selected).toEqual([a]);
      expect(rev.selected).toEqual([a]);

      // Two equal-value untyped ability mods from different sources pick deterministic winner regardless of order
      const ab1 = { id: "ab1", isActive: true, operator: "add", type: "untyped", value: 4, abilitySource: "cha" as const, document: { uuid: "Item.alpha" } };
      const ab2 = { id: "ab2", isActive: true, operator: "add", type: "untyped", value: 4, abilitySource: "cha" as const, document: { uuid: "Item.zeta" } };
      expect(reduceLegacyChanges([ab1, ab2]).selected).toEqual([ab1]);
      expect(reduceLegacyChanges([ab2, ab1]).selected).toEqual([ab1]);
    });
  });

  /* ======================================================================== */
  /*  2. StatReplacement Ordering, Zero-Value, Flat-Footed & Non-Abilities    */
  /* ======================================================================== */
  describe("2. StatReplacement ordering, zero-value, flat-footed Dex & non-abilities", () => {
    it("executes StatReplacement BEFORE zero-value drop and BEFORE flat-footed Dex stripping", () => {
      // Scenario A1: Str 10 (0) vs Dex 8 (-1) with replace-if-higher Weapon Finesse -> 0 (not -1)
      const zeroStrVsNegDex = resolveBonusLedger("melee", [
        { target: "melee", bonusType: "untyped", value: 0, sourceTag: "base:str", abilitySource: "str" },
        {
          target: "melee",
          bonusType: "untyped",
          value: -1,
          sourceTag: "feat:weapon_finesse",
          abilitySource: "dex",
          isStatReplacement: true,
          replacesAbility: "str",
          replacementMode: "replace-if-higher",
        },
      ]);
      expect(zeroStrVsNegDex.total).toBe(0);

      // Scenario A2: Str 6 (-2) vs Dex 10 (0) with replace-if-higher Weapon Finesse -> 0 (not -2)
      const negStrVsZeroDex = resolveBonusLedger("melee", [
        { target: "melee", bonusType: "untyped", value: -2, sourceTag: "base:str", abilitySource: "str" },
        {
          target: "melee",
          bonusType: "untyped",
          value: 0,
          sourceTag: "feat:weapon_finesse",
          abilitySource: "dex",
          isStatReplacement: true,
          replacesAbility: "str",
          replacementMode: "replace-if-higher",
        },
      ]);
      expect(negStrVsZeroDex.total).toBe(0);

      // Scenario A3: Mandatory replace with Cha 10 (0) suppresses Dex +3 -> 0 (not +3)
      const mandatoryZero = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "untyped", value: 3, sourceTag: "base:dex", abilitySource: "dex" },
        {
          target: "ac",
          bonusType: "untyped",
          value: 0,
          sourceTag: "mystery:sidestep_secret",
          abilitySource: "cha",
          isStatReplacement: true,
          replacesAbility: "dex",
          replacementMode: "replace",
        },
      ]);
      expect(mandatoryZero.total).toBe(0);

      // Scenario B1: Sidestep Secret (Cha replaces Dex, default denyWhenFlatFooted: true) stripped on flatFooted
      const sidestepFF = resolveBonusLedger("flatFooted", [
        { target: "ac", bonusType: "untyped", value: 1, sourceTag: "base:dex", abilitySource: "dex" },
        {
          target: "ac",
          bonusType: "untyped",
          value: 4,
          sourceTag: "mystery:sidestep_secret",
          abilitySource: "cha",
          isStatReplacement: true,
          replacesAbility: "dex",
          replacementMode: "replace",
        },
      ]);
      expect(sidestepFF.total).toBe(0);
      expect(sidestepFF.rejectedModifiers.some((r) => r.reason === "ineligible-for-flat-footed-ac")).toBe(true);

      // Scenario B2: Nature's Whispers (explicit denyWhenFlatFooted: false) retains Cha on flatFooted
      const naturesWhispersFF = resolveBonusLedger("flatFooted", [
        { target: "ac", bonusType: "untyped", value: 1, sourceTag: "base:dex", abilitySource: "dex" },
        {
          target: "ac",
          bonusType: "untyped",
          value: 4,
          sourceTag: "mystery:natures_whispers",
          abilitySource: "cha",
          isStatReplacement: true,
          replacesAbility: "dex",
          replacementMode: "replace",
          denyWhenFlatFooted: false,
        },
      ]);
      expect(naturesWhispersFF.total).toBe(4);

      // Scenario B3: replace-if-higher Dex +3 vs Cha +1 (even with denyWhenFlatFooted: false)
      // must pick Dex +3 FIRST, then strip Dex +3 on flatFooted -> 0 (Cha +1 must NOT sneak in)
      const replaceIfHigherFF = resolveBonusLedger("flatFooted", [
        { target: "ac", bonusType: "untyped", value: 3, sourceTag: "base:dex", abilitySource: "dex" },
        {
          target: "ac",
          bonusType: "untyped",
          value: 1,
          sourceTag: "feature:cha_if_higher",
          abilitySource: "cha",
          isStatReplacement: true,
          replacesAbility: "dex",
          replacementMode: "replace-if-higher",
          denyWhenFlatFooted: false,
        },
      ]);
      expect(replaceIfHigherFF.total).toBe(0);
    });

    it("reverts respectsArmorMaxDex & denyWhenFlatFooted on replace-if-higher fallback and uses code-unit ordering", () => {
      const rule: StatReplacementRule = {
        key: "StatReplacement",
        target: "ac:dex",
        replacesAbility: "dex",
        withAbility: "cha",
        mode: "replace-if-higher",
        respectsArmorMaxDex: false,
        denyWhenFlatFooted: false,
        sourceTag: "test:cha-ac",
      };
      // Dex +4 > Cha +1 -> falls back to Dex, so both flags must revert to true
      const fallbackRes = evaluateStatReplacements(
        [rule],
        { str: 0, dex: 4, con: 0, int: 0, wis: 0, cha: 1 },
        createRollContext(),
      );
      const acRep = fallbackRes.byTarget.get("ac:dex")!;
      expect(acRep.effectiveAbility).toBe("dex");
      expect(acRep.usedReplacement).toBe(false);
      expect(acRep.respectsArmorMaxDex).toBe(true);
      expect(acRep.denyWhenFlatFooted).toBe(true);

      // Positive boundary: Cha +5 > Dex +2 -> replacement wins, keeping both false flags
      const activeRes = evaluateStatReplacements(
        [rule],
        { str: 0, dex: 2, con: 0, int: 0, wis: 0, cha: 5 },
        createRollContext(),
      );
      const activeAcRep = activeRes.byTarget.get("ac:dex")!;
      expect(activeAcRep.effectiveAbility).toBe("cha");
      expect(activeAcRep.usedReplacement).toBe(true);
      expect(activeAcRep.respectsArmorMaxDex).toBe(false);
      expect(activeAcRep.denyWhenFlatFooted).toBe(false);

      // Deterministic code-unit ordering ("B" < "a" in UTF-16, whereas localeCompare puts "a" < "B")
      const tiedRes = evaluateStatReplacements(
        [
          { key: "StatReplacement", target: "init", replacesAbility: "dex", withAbility: "int", mode: "replace", sourceTag: "a-src" },
          { key: "StatReplacement", target: "init", replacesAbility: "dex", withAbility: "cha", mode: "replace", sourceTag: "B-src" },
        ],
        { str: 0, dex: 0, con: 0, int: 4, wis: 0, cha: 4 },
        createRollContext(),
      );
      expect(tiedRes.byTarget.get("init")?.sourceTag).toBe("B-src");
    });

    it("handles damage:ranged fallback, hp:con, skill:<id>, and nullable non-abilities / incorporeal in pipeline", () => {
      const pipeline = createActorPreparationPipeline();

      // damage:ranged replace-if-higher with Str +4 > Dex +2 falls back to 0 on non-composite bow
      const rangedNonComp = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 18, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
        rules: [
          {
            key: "StatReplacement",
            target: "damage:ranged",
            replacesAbility: "str",
            withAbility: "dex",
            mode: "replace-if-higher",
            sourceTag: "feat:ranged-dex-if-higher",
          },
        ],
      }));
      expect(rangedNonComp.stage4.derived.damage.ranged).toBe(0);

      // Composite bow keeps Str +4 on fallback
      const rangedComp = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 18, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
        baseRollContext: createRollContext(["item:weapon:composite"]),
        rules: [
          {
            key: "StatReplacement",
            target: "damage:ranged",
            replacesAbility: "str",
            withAbility: "dex",
            mode: "replace-if-higher",
            sourceTag: "feat:ranged-dex-if-higher",
          },
        ],
      }));
      expect(rangedComp.stage4.derived.damage.ranged).toBe(4);

      // Undead Con === null + hp:con -> Cha +4 + skill:dip -> Int +3
      const undead = pipeline.prepare(basePipelineInput({
        level: 10,
        baseAbilities: { str: 14, dex: 12, con: null, int: 16, wis: 10, cha: 18 },
        knownSkills: ["diplomacy"],
        rules: [
          // Bear's Endurance must NOT modify Con — non-ability
          { key: "FlatModifier", selector: "con", value: 4, bonusType: "enhancement", sourceTag: "spell:bears_endurance" },
          { key: "StatReplacement", target: "hp:con", replacesAbility: "con", withAbility: "cha", mode: "replace", sourceTag: "trait:undead-hp" },
          { key: "StatReplacement", target: "save:fort", replacesAbility: "con", withAbility: "cha", mode: "replace", sourceTag: "trait:undead-fort" },
          { key: "StatReplacement", target: "skill:dip", replacesAbility: "cha", withAbility: "int", mode: "replace", sourceTag: "trait:clever-wordplay" },
        ],
      }));
      expect(undead.stage2.abilityTotals.con).toBe(0);
      expect(undead.stage2.abilityMods.con).toBe(0);
      expect(undead.stage4.derived.hp.ability).toBe("cha");
      expect(undead.stage4.derived.hp.abilityMod).toBe(4);
      expect(undead.stage4.derived.hp.abilityTotalBonus).toBe(40);
      expect(undead.stage4.derived.saves.fort).toBe(4 + 4);
      expect(undead.stage4.derived.skills.diplomacy?.ability).toBe("int");
      expect(undead.stage4.derived.skills.diplomacy?.abilityMod).toBe(3);
      expect(undead.stage4.derived.skills.diplomacy?.total).toBe(3);

      // Incorporeal hasNoStrScore: 0 Str in cmd.total and damage.melee (never +3 Str).
      // Incorporeal also grants Cha (+4) deflection AC which projects to CMD: 10 + 5 BAB + 0 Str + 2 Dex + 4 deflection = 21.
      const ghost = pipeline.prepare(basePipelineInput({
        bab: 5,
        baseAbilities: { str: 16, dex: 14, con: null, int: 10, wis: 10, cha: 18 },
        conditions: ["incorporeal"],
      }));
      expect(ghost.stage2.abilityMods.str).toBe(0);
      expect(ghost.stage4.derived.cmd.total).toBe(10 + 5 + 0 + 2 + 4);
      expect(ghost.stage4.derived.damage.melee).toBe(0);
    });
  });

  /* ======================================================================== */
  /*  3. Paizo June 2013 FAQ Double-Ability-Mod Ban & Penalty Clamping        */
  /* ======================================================================== */
  describe("3. Paizo June 2013 FAQ double-ability-mod ban & penalty clamp order", () => {
    it("defaults abilityDerivation to typedFromAbility for dodge/circumstance/racial/deflection/sacred and untypedAbilityMod only for untyped", () => {
      // BonusLedger: Osyluth Guile (dodge, Cha +4) stacks with untyped Cha-to-AC (+4) -> +8
      const osyluthLedger = resolveBonusLedger("ac", [
        { target: "ac", bonusType: "untyped", value: 4, sourceTag: "class:scaled_fist", abilitySource: "cha" },
        { target: "ac", bonusType: "dodge", value: 4, sourceTag: "feat:osyluth_guile", abilitySource: "cha" },
      ]);
      expect(osyluthLedger.total).toBe(8);

      // Legacy reducer parity
      const osyluthLegacy = reduceLegacyChanges([
        { id: "c1", isActive: true, operator: "add", type: "untyped", value: 4, abilitySource: "cha", document: { uuid: "Class.sf" } },
        { id: "c2", isActive: true, operator: "add", type: "dodge", value: 4, abilitySource: "cha", document: { uuid: "Feat.og" } },
      ]);
      expect(osyluthLegacy.total).toBe(8);

      // validateFlatModifier & evaluateFlatModifier
      for (const bt of ["dodge", "circumstance", "racial", "deflection", "sacred"] as const) {
        const validated = validateFlatModifier({
          key: "FlatModifier",
          selector: "ac",
          value: 4,
          bonusType: bt,
          abilitySource: "cha",
        });
        expect(validated.valid).toBe(true);
        expect(validated.rule?.abilityDerivation).toBe("typedFromAbility");

        const evaluated = evaluateFlatModifier(
          { key: "FlatModifier", selector: "ac", value: 4, bonusType: bt, abilitySource: "cha" },
          createRollContext(),
          {},
        );
        expect(evaluated[0]?.abilityDerivation).toBe("typedFromAbility");
      }

      const untypedValidated = validateFlatModifier({
        key: "FlatModifier",
        selector: "ac",
        value: 4,
        bonusType: "untyped",
        abilitySource: "cha",
      });
      expect(untypedValidated.rule?.abilityDerivation).toBe("untypedAbilityMod");
    });

    it("negates positive penalty values BEFORE minFloor/maxCap in evaluateFlatModifier (#12.16)", () => {
      const ctx = createRollContext();
      const floorRule: FlatModifierRule = {
        key: "FlatModifier",
        selector: "attack",
        value: "@level",
        bonusType: "penalty",
        minFloor: -5,
      };
      expect(evaluateFlatModifier(floorRule, ctx, { level: 8 })[0]?.value).toBe(-5);

      const capRule: FlatModifierRule = {
        key: "FlatModifier",
        selector: "attack",
        value: "@level",
        bonusType: "penalty",
        maxCap: -1,
      };
      expect(evaluateFlatModifier(capRule, ctx, { level: 3 })[0]?.value).toBe(-3);
    });

    it("deduplicates Divine Grace + Irrepressible, Agile Maneuvers + Fury's Fall, and applies Armor Max Dex AFTER dedup", () => {
      const pipeline = createActorPreparationPipeline();

      // Paladin 2 (Cha 20 -> +5) with Divine Grace (+5 untyped Cha to all-saves) + Irrepressible (save:will Wis->Cha)
      const paladin = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 20 },
        baseSaves: { fort: 3, ref: 0, will: 3 },
        rules: [
          {
            key: "FlatModifier",
            selector: "all-saves",
            value: "@abilities.cha.mod",
            bonusType: "untyped",
            abilitySource: "cha",
            sourceTag: "class:paladin:divine-grace",
            label: "Divine Grace",
          },
          {
            key: "StatReplacement",
            target: "save:will",
            replacesAbility: "wis",
            withAbility: "cha",
            mode: "replace",
            sourceTag: "trait:irrepressible",
            label: "Irrepressible",
          },
        ],
      }));
      // Base Will 3 + Cha 5 (deduped once, NOT 3 + 5 + 5 = 13!)
      expect(paladin.stage4.derived.saves.will).toBe(8);
      expect(paladin.stage4.derived.saves.fort).toBe(3 + 2 + 5);
      // Preserves shadowed diagnostic from resolveDerivedBucket (#12.25)
      expect(
        paladin.stage4.derived.diagnostics.shadowed.some(
          (d) => d.target === "will" && d.reason === "same-ability-untyped",
        ),
      ).toBe(true);

      // Agile Maneuvers + Fury's Fall on CMB: must NOT double-add Dex (+4 once, not +8)
      const agileFury = pipeline.prepare(basePipelineInput({
        bab: 5,
        baseAbilities: { str: 10, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        rules: [
          { key: "StatReplacement", target: "cmb", replacesAbility: "str", withAbility: "dex", mode: "replace", sourceTag: "feat:agile-maneuvers" },
          { key: "FlatModifier", selector: "cmb", value: "@abilities.dex.mod", bonusType: "untyped", abilitySource: "dex", sourceTag: "feat:furys-fall" },
        ],
      }));
      expect(agileFury.stage4.derived.cmb).toBe(5 + 4);

      // Positive boundary: Str-based CMB + Fury's Fall (Dex) legally stacks Str (+3) + Dex (+4)
      const strFury = pipeline.prepare(basePipelineInput({
        bab: 5,
        baseAbilities: { str: 16, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        rules: [
          { key: "FlatModifier", selector: "cmb", value: "@abilities.dex.mod", bonusType: "untyped", abilitySource: "dex", sourceTag: "feat:furys-fall" },
        ],
      }));
      expect(strFury.stage4.derived.cmb).toBe(5 + 3 + 4);

      // Armor Max Dex AFTER dedup: Dex +4, Full Plate (maxDex +1), plus untyped Dex-to-AC (+4) -> +1 (NOT +4)
      const maxDexTest = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 18 },
        equippedArmors: [
          { id: "fp", name: "Full Plate", kind: "armor", baseAC: 9, enhAC: 0, maxDex: 1, equipped: true },
        ],
        rules: [
          { key: "FlatModifier", selector: "ac", value: "@abilities.dex.mod", bonusType: "untyped", abilitySource: "dex", sourceTag: "exploit:dup-dex" },
          { key: "FlatModifier", selector: "ac", value: "@abilities.cha.mod", bonusType: "deflection", abilitySource: "cha", sourceTag: "class:smite-evil" },
        ],
      }));
      // 10 + 9 armor + 1 (Dex capped post-dedup) + 4 (deflection Cha, uncapped) = 24
      expect(maxDexTest.stage4.derived.ac.normal).toBe(24);
    });
  });

  /* ======================================================================== */
  /*  4. Leaf-Selector Guards, Dropped Selectors, Paralyzed/Helpless, Stage 5 */
  /* ======================================================================== */
  describe("4. Leaf-selector guards, dropped selectors, Paralyzed/Helpless, AMF & Stage 5", () => {
    it("enforces Touch/FF/Deny-Dex/CMD-penalty guards on direct leaf selectors and projects attack->cmb & all-checks->init", () => {
      // Normalized target aliases in projectTargetSelectors
      expect(projectTargetSelectors({ target: "allsaves", value: 2, bonusType: "resistance", sourceTag: "s1", sourceLabel: "S1" }).map((e) => e.target)).toEqual(["fort", "ref", "will"]);
      expect(projectTargetSelectors({ target: "all-attacks", value: 2, bonusType: "morale", sourceTag: "s2", sourceLabel: "S2" }).map((e) => e.target)).toEqual(["attack", "melee-attack", "ranged-attack", "cmb"]);
      expect(projectTargetSelectors({ target: "all-checks", value: -2, bonusType: "penalty", sourceTag: "s3", sourceLabel: "S3" }).map((e) => e.target)).toEqual(["ability-check:all", "init"]);

      // Direct leaf guards
      const blindCauses = collectDenyDexCauses({ statusIds: ["blinded"] });
      const ledger = new RulesBonusLedger({ denyDexCauses: blindCauses, hasUncannyDodge: false });
      ledger.add({ target: "ac-touch", value: 4, bonusType: "armor", sourceTag: "leaf:armor" , sourceLabel: "Armor" });
      ledger.add({ target: "ac-ff", value: 3, bonusType: "dodge", sourceTag: "leaf:dodge-ff", sourceLabel: "Dodge FF" });
      ledger.add({ target: "cmd-ff", value: 3, bonusType: "dodge", sourceTag: "leaf:dodge-cmdff", sourceLabel: "Dodge CMD-FF" });
      ledger.add({ target: "ac-normal", value: 3, bonusType: "dodge", sourceTag: "leaf:dodge-norm", sourceLabel: "Dodge Norm" });
      ledger.add({ target: "ac-normal", value: -4, bonusType: "penalty", sourceTag: "leaf:pen-norm", sourceLabel: "Penalty Norm" });
      ledger.add({ target: "ac", value: -1, bonusType: "size", sourceTag: "size:large", sourceLabel: "Large Size" });
      ledger.add({ target: "will", value: 5, bonusType: "inherent", sourceTag: "exploit:inh", sourceLabel: "Inherent Will" });

      const resolved = ledger.resolve();
      expect(resolved.totals.get("ac-touch") ?? 0).toBe(-1); // armor +4 excluded, only size -1 remains
      expect(resolved.totals.get("ac-ff") ?? 0).toBe(-1); // dodge +3 excluded
      expect(resolved.totals.get("cmd-ff") ?? 0).toBe(-4); // dodge +3 excluded, ac-normal -4 propagated, size -1 NOT propagated
      expect(resolved.totals.get("cmd") ?? 0).toBe(-4); // ac-normal -4 propagated, size -1 NOT propagated
      expect(resolved.totals.get("ac-normal") ?? 0).toBe(-5); // dodge +3 stripped under blind, -4 penalty -1 size = -5
      expect(resolved.totals.get("will") ?? 0).toBe(0); // inherent on non-ability rejected
    });

    it("propagates Shaken+Sickened to CMB/Init/AbilityChecks and energy-drained hp:max to hp.maxBonus", () => {
      const pipeline = createActorPreparationPipeline();
      const debuffed = pipeline.prepare(basePipelineInput({
        bab: 5,
        baseAbilities: { str: 18, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
        baseRollContext: createRollContext([], { "condition:energy-drained:stacks": 1 }),
        conditions: ["shaken", "sickened", "energy-drained"],
      }));
      // Shaken (-2) + Sickened (-2) + Energy-Drained (-1) = -5 to attacks/CMB/saves/checks/init
      expect(debuffed.stage4.derived.cmb).toBe(5 + 4 - 5);
      expect(debuffed.stage4.derived.init).toBe(2 - 5);
      expect(debuffed.stage4.derived.abilityChecks.str).toBe(4 - 5);
      expect(debuffed.stage4.derived.hp.maxBonus).toBe(-5);
    });

    it("enforces Paralyzed effectiveStrZero/effectiveDexZero across CMD/Ref/Init/Checks and ability penalty floor 1 vs drain floor 0", () => {
      const pipeline = createActorPreparationPipeline();
      const paralyzed = pipeline.prepare(basePipelineInput({
        bab: 5,
        baseSaves: { fort: 4, ref: 3, will: 3 },
        baseAbilities: { str: 20, dex: 18, con: 14, int: 10, wis: 12, cha: 10 },
        speeds: { land: 30 },
        conditions: ["paralyzed"],
      }));
      expect(paralyzed.stage4.derived.cmd.total).toBe(10 + 5 - 5 - 5); // 5
      expect(paralyzed.stage4.derived.saves.ref).toBe(3 - 5); // -2
      expect(paralyzed.stage4.derived.init).toBe(-5);
      expect(paralyzed.stage4.derived.abilityChecks.str).toBe(-5);
      expect(paralyzed.stage4.derived.abilityChecks.dex).toBe(-5);
      expect(paralyzed.stage4.derived.speed.land).toBe(0); // immobile

      // Exhausted (-6 penalty) on Str 5 floors score at 1 (CRB p. 555), while drain floors at 0
      const exhaustedVsDrain = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 5, dex: 10, con: 5, int: 10, wis: 10, cha: 10 },
        abilityDamage: { dex: 14 },
        abilityPenalty: { wis: -4 },
        conditions: ["exhausted"],
        rules: [
          { key: "FlatModifier", selector: "con", value: -6, bonusType: "penalty", sourceTag: "drain:shadow", label: "Shadow Drain" },
        ],
      }));
      expect(exhaustedVsDrain.stage2.abilityTotals.str).toBe(1); // penalty floors at 1
      expect(exhaustedVsDrain.stage2.abilityTotals.con).toBe(0); // drain floors at 0
      expect(exhaustedVsDrain.stage2.abilityMods.dex).toBe(-5); // computeAbilityMod floor -5 (not -7)
      expect(exhaustedVsDrain.stage2.abilityMods.wis).toBe(-2); // negative abilityPenalty (-4) -> -2 mod
    });

    it("fixes Stage 5 evaluateRollContext for 'ac', 'all-saves', and predicated StatReplacement with double-ability dedup", () => {
      const pipeline = createActorPreparationPipeline();
      const paladin = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 12, dex: 18, con: 12, int: 10, wis: 8, cha: 20 },
        conditions: ["prone"],
        rules: [
          {
            key: "FlatModifier",
            selector: "ac",
            value: "@abilities.cha.mod",
            bonusType: "deflection",
            abilitySource: "cha",
            predicate: ["target:smite-evil-target"],
            deferred: true,
            sourceTag: "class:paladin:smite-ac",
          },
          {
            key: "FlatModifier",
            selector: "all-saves",
            value: "@abilities.cha.mod",
            bonusType: "untyped",
            abilitySource: "cha",
            sourceTag: "class:paladin:divine-grace",
          },
          {
            key: "FlatModifier",
            selector: "all-saves",
            value: 2,
            bonusType: "morale",
            predicate: ["save:against:fear"],
            deferred: true,
            sourceTag: "spell:remove-fear",
          },
          {
            key: "StatReplacement",
            target: "attack:melee",
            replacesAbility: "str",
            withAbility: "dex",
            mode: "replace-if-higher",
            predicate: ["item:weapon:finesse"],
            sourceTag: "feat:weapon-finesse",
          },
          {
            key: "StatReplacement",
            target: "save:will",
            replacesAbility: "wis",
            withAbility: "cha",
            mode: "replace-if-higher",
            predicate: ["save:against:charm"],
            sourceTag: "trait:irrepressible",
          },
        ],
      }));

      // "ac" maps to "ac-normal"
      const smiteAc = evaluateRollContext(paladin, "ac", ["target:smite-evil-target"]);
      expect(smiteAc.domainTotal).toBe(5);
      expect(smiteAc.domainDelta).toBe(5);

      // Prone (-4 AC vs melee)
      const proneVsMelee = evaluateRollContext(paladin, "ac", ["attack:melee"]);
      expect(proneVsMelee.domainTotal).toBe(-4);
      expect(proneVsMelee.domainDelta).toBe(-4);

      // "all-saves" exposes leaf projections & delta
      const vsFear = evaluateRollContext(paladin, "all-saves", ["save:against:fear"]);
      expect(vsFear.domainDelta).toBe(2);
      expect(vsFear.modifiers.get("fort")).toBe(7);
      expect(vsFear.modifiers.get("will")).toBe(7);

      // Predicated Weapon Finesse in Stage 5 (Str +1 -> Dex +4 => +3 delta)
      const finesse = evaluateRollContext(paladin, "melee-attack", ["item:weapon:finesse"]);
      expect(finesse.statReplacements?.get("attack:melee")?.effectiveAbility).toBe("dex");
      expect(finesse.domainDelta).toBe(3);

      // Predicated Irrepressible vs Divine Grace in Stage 5: Wis -1 + Divine Grace +5 (=4) -> Cha +5 deduped (=5), delta +1 (NOT +6!)
      const charmWill = evaluateRollContext(paladin, "will", ["save:against:charm"]);
      expect(charmWill.statReplacements?.get("save:will")?.effectiveAbility).toBe("cha");
      expect(charmWill.domainDelta).toBe(1);
    });

    it("suppresses PolymorphForm, SpellEffectLink & magic armor rules in AMF while preserving Ex & mundane Adamantine", () => {
      const pipeline = createActorPreparationPipeline();
      const firePlateMeta = extractPipelineItemMetadata({
        id: "armor-fire-plate",
        name: "+2 Fire Resistance Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          equipped: true,
          armor: { value: 9, enh: 2, dex: 1 },
          rules: [
            { key: "ResistanceDR", kind: "energy-resistance", value: 10, energyTypes: ["fire"], sourceTag: "armor:fire-res" },
          ],
        },
      });
      expect(firePlateMeta.isConstantMagicBonus).toBe(false);
      expect(firePlateMeta.isMagicItem).toBe(true);

      const adamantineMeta = extractPipelineItemMetadata({
        id: "armor-adamantine",
        name: "Adamantine Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          equipped: true,
          armor: { value: 9, enh: 0, dex: 1, material: { normal: "adamantine" } },
          rules: [
            { key: "ResistanceDR", kind: "dr", value: 3, sourceTag: "armor:adamantine-dr" },
          ],
        },
      });
      expect(adamantineMeta.isMagicItem).toBe(false);

      const eaglePoly: PolymorphFormRule = {
        key: "PolymorphForm",
        subschoolTag: "beast-shape",
        formName: "Eagle",
        targetSize: "sm",
        abilityBonuses: { dex: { value: 2, bonusType: "size" } },
        speeds: { fly: 80 },
        senses: { scent: 30 },
        meldGearPolicy: "meld-all-non-constant",
      };

      const amfState = pipeline.prepare(basePipelineInput({
        inAntimagicField: true,
        items: [firePlateMeta.pipelineItem, adamantineMeta.pipelineItem],
        rules: [
          eaglePoly,
          {
            key: "SpellEffectLink",
            targetScope: "self",
            applyOn: "cast",
            duration: { formula: "1", units: "minute" },
            sourceTag: "spell:shield-link",
          },
        ],
      }));
      expect(amfState.stage2.activePolymorph).toBeNull();
      expect(amfState.stage4.derived.defenses.energyResistance.get("fire") ?? 0).toBe(0);
      expect(amfState.stage4.derived.defenses.dr.some((d) => d.value === 3)).toBe(true);
      expect(amfState.stage1.suppressedAntimagicCount).toBeGreaterThanOrEqual(3);
    });

    it("computes Uncanny Dodge after Steps 1A-1D, applies Polymorph speeds/senses/melded Max Dex, Tiny reach 5ft, Stage 2 size & itemLevel, and clean cycle count", () => {
      const pipeline = createActorPreparationPipeline();

      // Rogue 4 gets uncanny-dodge from baseClassFeatures -> retains Dex while flat-footed
      const rogue4 = pipeline.prepare(basePipelineInput({
        classes: { rogue: 4 },
        baseAbilities: { str: 10, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        baseClassFeatures: [{ classTag: "rogue", featureTag: "uncanny-dodge", minLevel: 4 }],
        conditions: ["flat-footed"],
      }));
      expect(rogue4.stage4.derived.ac.normal).toBe(14);
      expect(rogue4.stage4.derived.ac.flatFooted).toBe(14);
      // stage3.ledger reflects Stage 1 Uncanny Dodge
      expect(rogue4.stage3.ledger.resolve("flatFooted").total).toBe(0);

      // Archetype replacing uncanny-dodge revokes flat-footed protection
      const rogueArchetype = pipeline.prepare(basePipelineInput({
        classes: { rogue: 4 },
        baseAbilities: { str: 10, dex: 18, con: 10, int: 10, wis: 10, cha: 10 },
        baseClassFeatures: [{ classTag: "rogue", featureTag: "uncanny-dodge", minLevel: 4 }],
        conditions: ["flat-footed"],
        rules: [
          {
            key: "ArchetypeReplace",
            baseClassTag: "rogue",
            replaces: [{ featureTag: "uncanny-dodge" }],
            alters: [],
            adds: [],
            sourceTag: "arch:scout",
          },
        ],
      }));
      expect(rogueArchetype.stage4.derived.ac.normal).toBe(10);
      expect(rogueArchetype.stage4.derived.ac.flatFooted).toBe(10);

      // Wild Shape Eagle: speeds/senses applied + melded non-Wild Full Plate drops armorMaxDex cap
      const wildDruid = pipeline.prepare(basePipelineInput({
        baseAbilities: { str: 12, dex: 18, con: 12, int: 10, wis: 16, cha: 10 },
        armorMaxDex: 1, // legacy pre-polymorph cap from Full Plate
        equippedArmors: [
          { id: "fp", name: "Full Plate", kind: "armor", baseAC: 9, enhAC: 0, maxDex: 1, hasWildEnchant: false, equipped: true },
        ],
        rules: [
          {
            key: "PolymorphForm",
            subschoolTag: "beast-shape",
            formName: "Eagle",
            targetSize: "sm",
            abilityBonuses: { dex: { value: 2, bonusType: "size" } },
            speeds: { land: 10, fly: 80 },
            senses: { scent: 30, darkvision: 60 },
            meldGearPolicy: "meld-all-non-constant",
          },
        ],
      }));
      expect(wildDruid.stage3.effectiveArmorMaxDex).toBeNull();
      expect(wildDruid.stage4.derived.speed.land).toBe(10);
      expect(wildDruid.stage4.derived.speed.fly).toBe(80);
      expect(wildDruid.stage4.derived.senses.scent).toBe(30);
      expect(wildDruid.stage4.derived.senses.darkvision).toBe(60);

      // Entangled halves speed
      const entangled = pipeline.prepare(basePipelineInput({
        speeds: { land: 30 },
        conditions: ["entangled"],
      }));
      expect(entangled.stage4.derived.speed.land).toBe(15);

      // Tiny reach weapon is 5 ft (#12.17)
      const tiny = pipeline.prepare(basePipelineInput({ baseSize: "tiny" }));
      expect(tiny.stage4.derived.reach.melee).toBe(0);
      expect(tiny.stage4.derived.reach.reachWeapon).toBe(5);

      // Stage 2 updates size after Step 2C + per-item @item.level works in Stage 2 & ResistanceDR/CriticalSpec/Aura/DamageDice
      const itemLevelAndSize = pipeline.prepare(basePipelineInput({
        level: 10,
        baseSize: "med",
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        items: [
          {
            id: "item-l3",
            name: "Level 3 Relic",
            level: 3,
            rules: [
              // Step 2C enlarges med (4) -> lg (5); Step 2D reads post-size @size (5) + @item.level (3) = +8 Str
              { key: "FlatModifier", selector: "size", value: 1, bonusType: "untyped", sourceTag: "item:enlarge" },
              { key: "FlatModifier", selector: "str", value: "@size + @item.level", bonusType: "untyped", sourceTag: "item:str-scale" },
              { key: "ResistanceDR", kind: "dr", value: "@item.level * 2", sourceTag: "item:dr" },
              { key: "CriticalSpec", selector: "melee-attack", confirmBonus: "@item.level", sourceTag: "item:crit" },
              { key: "Aura", slug: "test-aura", radiusFt: "@item.level * 5", affects: "allies", effects: [] },
              { key: "DamageDice", selector: "melee-damage", diceNumber: "@item.level", dieSize: "d2", damageType: "fire", category: "elemental" } satisfies DamageDiceRule,
            ],
          },
        ],
      }));
      expect(itemLevelAndSize.stage2.size).toBe("lg");
      expect(itemLevelAndSize.stage2.abilityTotals.str).toBe(10 + 5 + 3);
      expect(itemLevelAndSize.stage4.derived.defenses.dr[0]?.value).toBe(6); // 3 * 2, not 10 * 2
      expect(itemLevelAndSize.stage4.derived.criticalSpec.confirmBonus).toBe(3); // 3, not 10
      expect(itemLevelAndSize.stage4.derived.auras[0]?.radiusFt).toBe(15); // 3 * 5, not 10 * 5
      expect(itemLevelAndSize.stage4.derived.damageDice.extraDice[0]?.formula).toBe("3d2"); // 3d2, not 10d2

      // Multi-selector Rage ["str", "con", "will"] must NOT falsely increment blockedAbilityCycleCount (#12.19)
      const rageActor = pipeline.prepare(basePipelineInput({
        rules: [
          { key: "FlatModifier", selector: ["str", "con", "will"], value: 4, bonusType: "morale", sourceTag: "class:rage" },
        ],
      }));
      expect(rageActor.stage3.blockedAbilityCycleCount).toBe(0);
      expect(rageActor.stage4.derived.diagnostics.blockedAbilityCycleCount).toBe(0);
    });
  });

  /* ======================================================================== */
  /*  5. Types, Deny-Dex, PredicateEvaluator & BenchpressingAdvisor           */
  /* ======================================================================== */
  describe("5. Selector aliases, Deny-Dex, PredicateEvaluator & BenchpressingAdvisor", () => {
    it("aliases all StatReplacementRule selectors in bonus-ledger so hierarchical projections match", () => {
      const ledger = new BonusLedger([
        { target: "allsaves", bonusType: "resistance", value: 4, sourceTag: "item:cloak4" },
        { target: "damage", bonusType: "morale", value: 2, sourceTag: "spell:heroism" },
      ]);
      expect(ledger.total("save:fort")).toBe(4);
      expect(ledger.total("save:ref")).toBe(4);
      expect(ledger.total("save:will")).toBe(4);
      expect(ledger.total("damage:melee")).toBe(2);
      expect(ledger.total("damage:ranged")).toBe(2);
    });

    it("hardens hasUncannyDodge against spells/loot/unequipped/negated items and preserves climbing/running/extraCauses", () => {
      expect(hasUncannyDodge({ items: [{ type: "spell", name: "Uncanny Dodge" }] })).toBe(false);
      expect(hasUncannyDodge({ items: [{ type: "consumable", name: "Scroll of Uncanny Dodge" }] })).toBe(false);
      expect(hasUncannyDodge({ items: [{ type: "loot", name: "Uncanny Dodge Manual" }] })).toBe(false);
      expect(hasUncannyDodge({ items: [{ type: "equipment", name: "Ring of Uncanny Dodge", system: { equipped: false } }] })).toBe(false);
      expect(hasUncannyDodge({ items: [{ type: "feat", name: "No Uncanny Dodge" }] })).toBe(false);
      expect(hasUncannyDodge({ items: [{ type: "feat", name: "Uncanny Dodge Suppressed" }] })).toBe(false);

      // Positive boundaries: equipped gear & active feature
      expect(hasUncannyDodge({ items: [{ type: "equipment", name: "Ring of Uncanny Dodge", system: { equipped: true } }] })).toBe(true);
      expect(hasUncannyDodge({ items: [{ type: "feat", name: "Uncanny Dodge", isActive: true }] })).toBe(true);

      // Non-exempt causes: climbing, running, immobilized, bound, tied-up, and unknown extraCauses -> "other"
      for (const status of ["climbing", "running", "immobilized", "bound", "tied-up"]) {
        const causes = collectDenyDexCauses({ statusIds: [status] });
        expect(causes.has("other")).toBe(true);
        expect(effectiveDenyDex(causes, true)).toBe(true);
      }
      const unknownExtra = collectDenyDexCauses({ extraCauses: ["balancing-narrow-ledge"] });
      expect(unknownExtra.has("other")).toBe(true);
      expect(effectiveDenyDex(unknownExtra, true)).toBe(true);
    });

    it("fixes PredicateEvaluator eq numeric-string coercion, NaN fallback, trimming & deterministic duplicate tags", () => {
      const ctxStr = createRollContext([" foo "], { " level ": "10" });
      expect(evaluatePredicate([" foo ", { eq: [" level ", 10] }, { gte: ["level", 10] }, { lte: ["level", 10] }], ctxStr)).toBe(true);
      expect(explainPredicate([{ eq: ["level", 10] }], ctxStr).matched).toBe(true);

      // NaN in values falls back to options
      const ctxNan = createRollContext(["level:10"], new Map<string, number | string>([["level", Number.NaN]]));
      expect(evaluatePredicate([{ eq: ["level", 10] }, { gte: ["level", 10] }], ctxNan)).toBe(true);

      // Duplicate numeric tags resolve deterministically regardless of Set insertion order
      const ctxAB = createRollContext(["level:3", "level:10"]);
      const ctxBA = createRollContext(["level:10", "level:3"]);
      expect(evaluatePredicate([{ gte: ["level", 10] }], ctxAB)).toBe(true);
      expect(evaluatePredicate([{ gte: ["level", 10] }], ctxBA)).toBe(true);
      expect(evaluatePredicate([{ eq: ["level", 10] }], ctxAB)).toBe(true);
      expect(evaluatePredicate([{ eq: ["level", 10] }], ctxBA)).toBe(true);
    });

    it("guards BenchpressingAdvisor against NaN level/rounds and flags Tank PRIMARY RED defenses", () => {
      expect(getEmpiricalCRBenchmark(Number.NaN).cr).toBe(1);
      expect(getEmpiricalCRBenchmark(Number.POSITIVE_INFINITY).cr).toBe(1);

      const evalNan = evaluateCharacterBenchpressing({
        name: "Tank With Bad AC",
        level: Number.NaN,
        role: "tank",
        stats: { ac: 10, hp: 5, fort: 6, ref: 5, will: 6 },
        sustainablePeakRoundsPerDay: Number.NaN,
      });
      expect(evalNan.level).toBe(1);
      expect(evalNan.attritionOverlay).toBeNull();
      // Tank has ac & hp as PRIMARY; both are RED with no BLUE defense -> must appear in standaloneRedCoreDefenses
      expect(evalNan.standaloneRedCoreDefenses).toContain("ac");
      expect(evalNan.standaloneRedCoreDefenses).toContain("hp");
    });
  });
});
