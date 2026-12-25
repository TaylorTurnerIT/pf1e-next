import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  createSequenceRng,
  resolveSpellCast,
  sanitizePublicSpellResolution,
} from "../../module/combat-next/spell-resolver";
import {
  buildTargetCombatProfileFromToken,
  extractActorDefenses,
} from "../../module/combat-next/target-defense-adapter";
import {
  checkFeatPrerequisites,
  effectiveShadowSlotLevel,
  evaluateShadowCast,
  resolveDamage,
} from "../../module/engine/index";
import {
  createCompiledRuleIndex,
  toFeatDefinition,
  type CompiledArchetypeRulesPack,
  type CompiledEitrOverridesManifest,
  type CompiledFeatsPrereqsPack,
} from "../../module/rules/compiled-index";
import {
  extractPipelineItemMetadata,
  type FoundryLikeActorContext,
} from "../../module/rules/pipeline-item-metadata";

const PACKS_DIR = path.resolve(import.meta.dirname, "../../packs/next-overrides");
function readPack<T>(filename: string): T {
  return JSON.parse(fs.readFileSync(path.join(PACKS_DIR, filename), "utf8")) as T;
}
import {
  createCharacterBuilderState,
  pickFeat,
  selectClass,
  selectRace,
  setAbilityScores,
} from "../../module/ux-next/apps/character-builder";

describe("Fix Wave: P0 Privacy, P1 Shadow/Incorporeal/EitR, P2 isBroken Deprecation", () => {
  describe("P0 — sanitizePublicSpellResolution redacts NPC caster and NPC target true names", () => {
    it("redacts NPC caster identity and visible NPC targets in outcomes and skippedTargets", () => {
      const casterSecret = "CANARY_CASTER_BALOR_TRUE_NAME";
      const targetSecret = "CANARY_TARGET_LICH_TRUE_NAME";
      const skippedSecret = "CANARY_SKIPPED_SPY_TRUE_NAME";
      const hiddenSecret = "CANARY_HIDDEN_ASSASSIN_TRUE_NAME";

      const res = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "actor-npc-balor-999",
          name: casterSecret,
          publicName: "Hooded Stranger",
          casterLevel: 10,
          spellPenetrationBonus: 0,
          isNpc: true,
        },
        sr: false,
        save: { type: "ref", dc: 18, effect: "half" },
        damageParts: [{ amount: 24, damageType: "fire" }],
        excludedTargetIds: ["tok-skipped"],
        targets: [
          {
            id: "tok-visible-npc",
            name: targetSecret,
            publicName: "Cloaked Scholar",
            disposition: "hostile",
            isNpc: true,
            hidden: false,
            saves: { fort: 5, ref: 5, will: 8 },
            defenses: {},
          },
          {
            id: "tok-skipped",
            name: skippedSecret,
            publicName: "Town Guard",
            disposition: "hostile",
            isNpc: true,
            hidden: false,
            saves: { fort: 3, ref: 3, will: 2 },
            defenses: {},
          },
          {
            id: "tok-hidden",
            name: hiddenSecret,
            publicName: "Shadow",
            disposition: "secret",
            isNpc: true,
            hidden: true,
            saves: { fort: 4, ref: 9, will: 4 },
            defenses: {},
          },
        ],
        rng: createSequenceRng([10, 10]),
      });

      const sanitized = sanitizePublicSpellResolution(res);
      expect(sanitized.caster.id).toBe("npc-caster");
      expect(sanitized.caster.name).toBe("Hooded Stranger");
      expect(sanitized.caster.publicName).toBe("Hooded Stranger");
      expect(sanitized.outcomes).toHaveLength(1);
      expect(sanitized.outcomes[0]?.targetName).toBe("Cloaked Scholar");
      expect(sanitized.skippedTargets).toHaveLength(1);
      expect(sanitized.skippedTargets[0]?.targetName).toBe("Town Guard");

      const serialized = JSON.stringify(sanitized);
      expect(serialized).not.toContain("actor-npc-balor-999");
      expect(serialized).not.toContain(casterSecret);
      expect(serialized).not.toContain(targetSecret);
      expect(serialized).not.toContain(skippedSecret);
      expect(serialized).not.toContain(hiddenSecret);
    });

    it("masks NPC caster name to 'Caster' when publicName is omitted while leaving PC identities intact", () => {
      const npcRes = resolveSpellCast({
        spellName: "Magic Missile",
        spellLevel: 1,
        caster: {
          id: "npc-id-secret",
          name: "Hidden Archmage",
          casterLevel: 5,
          spellPenetrationBonus: 0,
          isNpc: true,
        },
        sr: false,
        damageParts: [{ amount: 7, damageType: "force" }],
        targets: [
          {
            id: "pc-ally",
            name: "Valeros",
            publicName: "Target",
            disposition: "friendly",
            isNpc: false,
            saves: { fort: 5, ref: 3, will: 2 },
            defenses: {},
          },
        ],
      });
      const sanNpc = sanitizePublicSpellResolution(npcRes);
      expect(sanNpc.caster.id).toBe("npc-caster");
      expect(sanNpc.caster.name).toBe("Caster");
      expect(sanNpc.outcomes[0]?.targetName).toBe("Valeros");

      const pcRes = resolveSpellCast({
        spellName: "Magic Missile",
        spellLevel: 1,
        caster: {
          id: "pc-ezren",
          name: "Ezren",
          casterLevel: 5,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: false,
        damageParts: [{ amount: 7, damageType: "force" }],
        targets: [],
      });
      const sanPc = sanitizePublicSpellResolution(pcRes);
      expect(sanPc.caster.id).toBe("pc-ezren");
      expect(sanPc.caster.name).toBe("Ezren");
    });
  });

  describe("P1 — Shadow Magic reducer cap and metamagic rod tier/charge enforcement", () => {
    it("rejects metamagicReducer > 1 with zero expected and disbelieved floor value", () => {
      const res = evaluateShadowCast({
        spellKey: "shadow_conjuration",
        targetWillMod: 8,
        baseValue: 40,
        casterStatMod: 6,
        solidShadows: true,
        metamagicReducer: 2,
      });
      expect(res.legal).toBe(false);
      expect(res.blockedReason).toBe("metamagic_reducer_2_exceeds_max_trait_cap_1");
      expect(res.expectedValue).toBe(0);
      expect(res.disbelievedFloorValue).toBe(0);
    });

    it("enforces metamagicReducer <= 1 legality and zeroes EV for illegal L10 Shades casts (Round-10 RAW parity)", () => {
      const legalShades = evaluateShadowCast({
        spellKey: "shades",
        targetWillMod: 11,
        baseValue: 45,
        casterStatMod: 6,
        solidShadows: true,
        metamagicReducer: 1,
      });
      expect(legalShades.legal).toBe(true);
      expect(legalShades.effectiveSlotLevel).toBe(9);

      const goldenIllegalShades = evaluateShadowCast({
        spellKey: "shades",
        targetWillMod: 11,
        baseValue: 45,
        casterStatMod: 6,
        spellFocusBonus: 2,
        solidShadows: true,
        metamagicRod: false,
        metamagicReducer: 0,
      });
      expect(goldenIllegalShades.legal).toBe(false);
      expect(goldenIllegalShades.effectiveSlotLevel).toBe(10);
      expect(goldenIllegalShades.expectedValue).toBe(0);
      expect(goldenIllegalShades.disbelievedFloorValue).toBe(0);
    });

    it("enforces metamagicRodTier max spell levels and requires remaining charges > 0", () => {
      // Lesser rod caps at spell level 3 -> cannot apply to Shadow Conjuration (L4)
      expect(
        effectiveShadowSlotLevel({
          spellKey: "shadow_conjuration",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "lesser",
          chargesRemaining: 3,
        }),
      ).toBe(5);

      // Normal rod caps at spell level 6 -> applies to Shadow Evocation (L5), NOT Greater Shadow Conjuration (L7)
      expect(
        effectiveShadowSlotLevel({
          spellKey: "shadow_evocation",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "normal",
          chargesRemaining: 1,
        }),
      ).toBe(5);
      expect(
        effectiveShadowSlotLevel({
          spellKey: "greater_shadow_conjuration",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "normal",
          chargesRemaining: 3,
        }),
      ).toBe(8);

      // Greater rod covers up to L9 when charged, grants 0 reduction when depleted
      expect(
        effectiveShadowSlotLevel({
          spellKey: "shades",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "greater",
          metamagicRodCharges: 1,
        }),
      ).toBe(9);
      expect(
        effectiveShadowSlotLevel({
          spellKey: "shades",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "greater",
          metamagicRodCharges: 0,
        }),
      ).toBe(10);
      expect(
        effectiveShadowSlotLevel({
          spellKey: "shadow_evocation",
          solidShadows: true,
          metamagicRod: true,
          metamagicRodTier: "normal",
          chargesRemaining: 0,
        }),
      ).toBe(6);
    });
  });

  describe("P1 — Resistance/DR incorporeal handling respects force trait without leaking riders", () => {
    it("deals full damage for physical weapons carrying the force trait", () => {
      const mundaneForce = resolveDamage(
        {
          parts: [{ amount: 20, damageType: "piercing" }],
          traits: ["force"],
          isMagical: false,
        },
        { incorporeal: true },
      );
      expect(mundaneForce.finalHpDamage).toBe(20);
      expect(mundaneForce.incorporealReducedTotal).toBe(0);

      const magicForce = resolveDamage(
        {
          parts: [{ amount: 20, damageType: "slashing" }],
          traits: ["force"],
          isMagical: true,
        },
        { incorporeal: true },
      );
      expect(magicForce.finalHpDamage).toBe(20);
      expect(magicForce.incorporealReducedTotal).toBe(0);
    });

    it("halves mundane/magical physical parts when force is only a separate damage part or omitted", () => {
      const mixedParts = resolveDamage(
        {
          parts: [
            { amount: 20, damageType: "slashing" },
            { amount: 10, damageType: "force" },
          ],
          isMagical: true,
        },
        { incorporeal: true },
      );
      expect(mixedParts.finalHpDamage).toBe(20);
      expect(mixedParts.incorporealReducedTotal).toBe(10);

      const perPartOverride = resolveDamage(
        {
          parts: [
            { amount: 20, damageType: "piercing", partTraits: ["force"] },
            { amount: 20, damageType: "piercing", partTraits: [] },
          ],
          isMagical: true,
        },
        { incorporeal: true },
      );
      expect(perPartOverride.finalHpDamage).toBe(30);
      expect(perPartOverride.incorporealReducedTotal).toBe(10);

      const mundaneNoForce = resolveDamage(
        {
          parts: [{ amount: 20, damageType: "piercing" }],
          isMagical: false,
        },
        { incorporeal: true },
      );
      expect(mundaneNoForce.finalHpDamage).toBe(0);
    });
  });

  describe("P1 — EitR 2021 Weapon Focus and Rapid Reload weapon-group proficiency gates", () => {
    const index = createCompiledRuleIndex({
      featsPrereqs: readPack<CompiledFeatsPrereqsPack>("compiled_feats_prereqs.json"),
      archetypeRules: readPack<CompiledArchetypeRulesPack>("compiled_archetype_rules.json"),
      eitrOverrides: readPack<CompiledEitrOverridesManifest>("eitr_2021_overrides.json"),
    });

    it("allows Fighter L1 to pick Weapon Focus (blades_heavy) under eitr_2021", () => {
      let state = createCharacterBuilderState({ name: "EitR Fighter", rulesetVariant: "eitr_2021" });
      state = selectRace(state, "human", { flexibleAbility: "str" });
      state = selectClass(state, "fighter", 1, { index });
      state = setAbilityScores(state, { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 });

      const picked = pickFeat(state, "feat:weapon_focus", { choiceValue: "blades_heavy", index });
      expect(picked.lastFeedback?.kind).toBe("accepted");
      expect(picked.selectedFeats.some((f) => f.featId === "feat:weapon_focus")).toBe(true);

      const firearmsBlocked = pickFeat(state, "feat:weapon_focus", { choiceValue: "firearms", index });
      expect(firearmsBlocked.lastFeedback?.kind).toBe("blocked");
      expect(firearmsBlocked.lastFeedback?.code).toBe("feat-prereq-unmet");
    });

    it("blocks Wizard L1 and L2 from Weapon Focus (blades_heavy) under eitr_2021 while allowing Wizard L2 blades_light", () => {
      let wiz1 = createCharacterBuilderState({ name: "EitR Wiz1", rulesetVariant: "eitr_2021" });
      wiz1 = selectRace(wiz1, "elf");
      wiz1 = selectClass(wiz1, "wizard", 1, { index });
      wiz1 = setAbilityScores(wiz1, { str: 8, dex: 14, con: 12, int: 18, wis: 12, cha: 10 });

      const blockedWiz1 = pickFeat(wiz1, "feat:weapon_focus", { choiceValue: "blades_heavy", index });
      expect(blockedWiz1.lastFeedback?.kind).toBe("blocked");
      expect(blockedWiz1.lastFeedback?.code).toBe("feat-prereq-unmet");

      // Wizard L2 has BAB +1, isolating the weapon-group proficiency gate itself
      const wiz2 = selectClass(wiz1, "wizard", 2, { mode: "replace", index });
      const blockedWiz2Heavy = pickFeat(wiz2, "feat:weapon_focus", { choiceValue: "blades_heavy", index });
      expect(blockedWiz2Heavy.lastFeedback?.kind).toBe("blocked");
      expect(blockedWiz2Heavy.lastFeedback?.code).toBe("feat-prereq-unmet");

      // Wizard is proficient with dagger (in blades_light)
      const allowedWiz2Light = pickFeat(wiz2, "feat:weapon_focus", { choiceValue: "blades_light", index });
      expect(allowedWiz2Light.lastFeedback?.kind).toBe("accepted");
    });

    it("handles Rapid Reload crossbow group proficiency under eitr_2021 and blocks bastard_sword under paizo_1pp", () => {
      const rrDef = toFeatDefinition(index.getCompiledFeatPrereq("Rapid Reload")!);
      expect(
        checkFeatPrerequisites(rrDef, {
          rulesetVariant: "eitr_2021",
          characterLevel: 1,
          bab: 1,
          alignment: "N",
          abilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
          classLevels: { fighter: 1 },
          skillRanks: {},
          ownedFeats: [],
        }).legal,
      ).toBe(true);
      expect(
        checkFeatPrerequisites(rrDef, {
          rulesetVariant: "eitr_2021",
          characterLevel: 1,
          bab: 1,
          alignment: "N",
          abilities: { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
          classLevels: {},
          skillRanks: {},
          ownedFeats: [],
        }).legal,
      ).toBe(false);

      let ftr1pp = createCharacterBuilderState({ name: "1PP Fighter", rulesetVariant: "paizo_1pp" });
      ftr1pp = selectRace(ftr1pp, "human", { flexibleAbility: "str" });
      ftr1pp = selectClass(ftr1pp, "fighter", 1, { index });
      ftr1pp = setAbilityScores(ftr1pp, { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 });
      const blockedBastard = pickFeat(ftr1pp, "feat:weapon_focus", { choiceValue: "bastard_sword", index });
      expect(blockedBastard.lastFeedback?.kind).toBe("blocked");
      expect(blockedBastard.lastFeedback?.code).toBe("feat-prereq-unmet");
    });
  });

  describe("P2 — Never touch deprecated ItemPhysicalPF#isBroken when system.broken / system.isBroken exist", () => {
    it("reads system.broken and system.isBroken cleanly across defense adapter and item metadata extractor", () => {
      const makeArmorItem = (sysBroken: boolean, sysIsBroken: boolean) => {
        const item = {
          id: "armor-1",
          name: "Ghost Touch Breastplate",
          type: "equipment",
          get isBroken(): boolean {
            throw new Error("deprecated ItemPhysicalPF#isBroken getter must not be invoked");
          },
          system: {
            subType: "armor",
            equipmentSubtype: "mediumArmor",
            equipped: true,
            broken: sysBroken,
            get isBroken(): boolean {
              return sysIsBroken;
            },
            armor: { value: 6, enh: 1, dex: 3 },
          },
        };
        return item;
      };

      const intact = makeArmorItem(false, false);
      const actorIntact = {
        id: "act-1",
        name: "Knight",
        type: "character",
        system: { attributes: { ac: { normal: { total: 17 }, touch: { total: 10 } } }, traits: {} },
        items: [intact],
      };

      const metaIntact = extractPipelineItemMetadata(intact, actorIntact as unknown as FoundryLikeActorContext);
      expect(metaIntact.equippedArmor?.isBroken).toBe(false);
      expect(extractActorDefenses(actorIntact).ghostTouchArmorBonus).toBe(7);
      expect(buildTargetCombatProfileFromToken({ id: "t1", name: "Knight", actor: actorIntact })?.armorAcBonus).toBe(7);

      // Damaged below half HP: system.broken === false, system.isBroken === true
      // CRB p. 566: broken armor halves AC (floor(7 / 2) = 3), including Ghost Touch AC!
      const damaged = makeArmorItem(false, true);
      const actorDamaged = { ...actorIntact, items: [damaged] };
      const metaDamaged = extractPipelineItemMetadata(damaged, actorDamaged as unknown as FoundryLikeActorContext);
      expect(metaDamaged.equippedArmor?.isBroken).toBe(true);
      expect(extractActorDefenses(actorDamaged).ghostTouchArmorBonus).toBe(3);
      expect(buildTargetCombatProfileFromToken({ id: "t2", name: "Knight", actor: actorDamaged })?.armorAcBonus).toBe(3);

      // Legacy mock without system.broken/system.isBroken/item.broken still falls back to item.isBroken
      const legacyBroken = {
        id: "armor-legacy",
        name: "Chainmail",
        type: "equipment",
        isBroken: true,
        system: { subType: "armor", equipmentSubtype: "mediumArmor", equipped: true, armor: { value: 6, enh: 0 } },
      };
      expect(extractPipelineItemMetadata(legacyBroken).equippedArmor?.isBroken).toBe(true);
    });
  });

  describe("R3 — target-defense-adapter preserves normalized DR operator: 'and'", () => {
    it("extracts operator 'and', legacy operator false, and logic 'and' as bypassLogic 'and' while keeping 'or' as 'or'", () => {
      const actor = {
        id: "act-dr-and",
        name: "Fey Guardian",
        type: "npc",
        system: {
          traits: {
            dr: [
              { amount: 10, types: new Set(["coldIron", "good"]), operator: "and" },
              { amount: 5, types: new Set(["silver", "magic"]), operator: "or" },
              { amount: 15, types: new Set(["adamantine", "evil"]), operator: false },
            ],
          },
        },
        items: [],
      };
      const extracted = extractActorDefenses(actor);
      expect(extracted.dr).toHaveLength(3);
      expect(extracted.dr[0]?.bypassLogic).toBe("and");
      expect(extracted.dr[1]?.bypassLogic).toBe("or");
      expect(extracted.dr[2]?.bypassLogic).toBe("and");

      // Only coldIron without good must NOT bypass the DR 10/coldIron and good entry
      const onlyColdIron = resolveDamage(
        { parts: [{ amount: 20, damageType: "slashing" }], traits: ["coldIron"] },
        { dr: [extracted.dr[0]!] },
      );
      expect(onlyColdIron.finalHpDamage).toBe(10);
      expect(onlyColdIron.drApplied).toBe(10);

      const bothTraits = resolveDamage(
        { parts: [{ amount: 20, damageType: "slashing" }], traits: ["coldIron", "good"] },
        { dr: [extracted.dr[0]!] },
      );
      expect(bothTraits.finalHpDamage).toBe(20);
      expect(bothTraits.drApplied).toBe(0);
    });
  });

  describe("R4 — Spells and supernatural attacks ignore DR by default (CRB p. 562)", () => {
    it("bypasses DR for isSpellOrSupernatural physical damage unless ignoresDR is explicitly false", () => {
      const drDefense = {
        dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["adamantine"] }],
      };

      const spellPhysical = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "bludgeoning" }],
          isSpellOrSupernatural: true,
        },
        drDefense,
      );
      expect(spellPhysical.finalHpDamage).toBe(25);
      expect(spellPhysical.drApplied).toBe(0);

      // Explicit ignoresDR: false keeps DR active for exceptions
      const spellExplicitDr = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "bludgeoning" }],
          isSpellOrSupernatural: true,
          ignoresDR: false,
        },
        drDefense,
      );
      expect(spellExplicitDr.finalHpDamage).toBe(15);
      expect(spellExplicitDr.drApplied).toBe(10);

      // Non-spell mundane weapon is still reduced by DR
      const weaponHit = resolveDamage(
        {
          parts: [{ amount: 25, damageType: "bludgeoning" }],
        },
        drDefense,
      );
      expect(weaponHit.finalHpDamage).toBe(15);
      expect(weaponHit.drApplied).toBe(10);

      // resolveSpellCast: SR: Yes physical spell ignores DR, SR: No physical spell (e.g. Stone Call) respects DR
      const srYesSpell = resolveSpellCast({
        spellName: "Arcane Crush",
        spellLevel: 3,
        caster: { id: "wiz", name: "Wizard", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
        sr: true,
        damageParts: [{ amount: 25, damageType: "bludgeoning" }],
        targets: [
          {
            id: "golem",
            name: "Golem",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 5, ref: 2, will: 2 },
            sr: 0,
            defenses: drDefense,
          },
        ],
      });
      expect(srYesSpell.outcomes[0]?.finalHpDamage).toBe(25);
      expect(srYesSpell.outcomes[0]?.damage?.drApplied).toBe(0);

      const srNoPhysical = resolveSpellCast({
        spellName: "Stone Call",
        spellLevel: 2,
        caster: { id: "drd", name: "Druid", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
        sr: false,
        damageParts: [{ amount: 25, damageType: "bludgeoning" }],
        targets: [
          {
            id: "golem",
            name: "Golem",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 5, ref: 2, will: 2 },
            sr: 0,
            defenses: drDefense,
          },
        ],
      });
      expect(srNoPhysical.outcomes[0]?.finalHpDamage).toBe(15);
      expect(srNoPhysical.outcomes[0]?.damage?.drApplied).toBe(10);
    });
  });
});
