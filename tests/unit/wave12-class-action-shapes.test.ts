import { describe, expect, it, vi } from "vitest";
import {
  evaluateAlchemistBomb,
  evaluateAlchemistMutagen,
  evaluateBardicPerformance,
  evaluateChannelEnergy,
  evaluateFighterArmorTraining,
  evaluateFighterWeaponTraining,
  evaluateInquisitorBane,
  evaluateInquisitorJudgments,
  evaluateLayOnHands,
  evaluateMagusSpellRecall,
  evaluateMonkKiPool,
  evaluateOpportuneParryAndRiposte,
  evaluatePanachePoolRegain,
  evaluateRageEndEffects,
  evaluateResourcePoolTransaction,
  evaluateSmiteEvil,
  evaluateSpellWeaponDelivery,
  evaluateStunningFist,
  evaluateTurnStartModeTicks,
  evaluateWeaponEnhancementBudget,
  getBardicPerformanceActionCost,
  getMaxSimultaneousJudgments,
  normalizeResourcePoolTransaction,
  resolveRageProfile,
} from "../../module/combat-next/class-actions-engine";
import { evaluateRollOptions } from "../../module/rules/elements/roll-option";
import {
  applyToggleUpdate,
  buildCharacterScopedToggles,
} from "../../module/ux-next/sheets/roll-options-dock";
import {
  evaluateConditionLegalityGates,
  findMatchingSpellRecallSource,
} from "../../module/ux-next/sheets/friction-helpers";
import { DEFAULT_ACTOR_PREPARATION_PIPELINE } from "../../module/rules/pipeline";
import { instantiateCoreTemplate } from "../../module/rules/templates/core-mechanics";
import { buildUnifiedStrikes } from "../../module/combat-next/strike-factory";
import { resolveAction, createSequenceRng } from "../../module/combat-next/action-resolver";
import { resolveDamage } from "../../module/engine/resistance-dr";
import {
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  synthesizeActorStanceRules,
  toggleStanceWithExclusivity,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { validateSpellCastResources } from "../../module/applications/actor/alt-spell-bridge.mjs";
import {
  buildTurnStartStripContext,
  evaluateRageDropHazard,
} from "../../module/ux-next/apps/turn-start-strip";
import { processActorCombatTurnStart } from "../../module/combat-next/foundry-clock-bridge.mjs";

function makePipelineActor(input: {
  actorId?: string;
  baseAbilities: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
  bab: number;
  classes?: Record<string, number>;
  items?: any[];
  rules?: any[];
  options?: string[];
}) {
  const values = new Map<string, number | string>();
  for (const [k, v] of Object.entries(input.classes ?? {})) {
    values.set(`class:${k}:level`, v);
  }
  return DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
    actorId: input.actorId ?? "test-actor",
    rulesetVariant: "paizo_1pp",
    baseAbilities: input.baseAbilities,
    bab: input.bab,
    classes: input.classes ?? {},
    items: input.items ?? [],
    rules: input.rules ?? [],
    baseRollContext: { options: new Set(input.options ?? []), values },
  });
}

describe("Wave 12 — 6 Generalized Class Action Shapes, Stance Economy & Clock Privacy", () => {
  /* ---------------------------------------------------------------------- */
  /*  1. ResourceBackedMode / ResourcePoolTransaction                       */
  /* ---------------------------------------------------------------------- */
  describe("1. ResourceBackedMode & Stance Resource Economy", () => {
    it("blocks activating Smite Evil or Bardic Performance when 0 uses remain and ticks per-round pools cleanly", () => {
      const txSmite = normalizeResourcePoolTransaction({ poolTag: "smite-evil", amount: 1, per: "use" });
      const blocked = evaluateResourcePoolTransaction({ transaction: txSmite, phase: "activate", available: 0 });
      expect(blocked.allowed).toBe(false);
      expect(blocked.blocked).toBe(true);
      expect(blocked.reason).toBe("insufficient-resource");

      const ok = evaluateResourcePoolTransaction({ transaction: txSmite, phase: "activate", available: 2 });
      expect(ok.allowed).toBe(true);
      expect(ok.debited).toBe(1);
      expect(ok.nextRemaining).toBe(1);

      // Dock applyToggleUpdate enforces live resourcePools
      const smiteRules = instantiateCoreTemplate("smite-evil", { classLevel: 5 });
      const prepared = makePipelineActor({
        baseAbilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
        bab: 5,
        classes: { paladin: 5 },
        items: [{ id: "smite", name: "Smite Evil", type: "feat", rules: smiteRules }],
      });

      const deniedToggle = applyToggleUpdate(prepared, "self:mode:smite-evil", true, {
        resourcePools: { "smite-evil": 0 },
      });
      expect(deniedToggle.blocked).toBe(true);
      expect(deniedToggle.enabled).toBe(false);
      expect(deniedToggle.activeOptions.has("self:mode:smite-evil")).toBe(false);

      const allowedToggle = applyToggleUpdate(prepared, "self:mode:smite-evil", true, {
        resourcePools: { "smite-evil": 2 },
      });
      expect(allowedToggle.blocked).toBe(false);
      expect(allowedToggle.enabled).toBe(true);
      expect(allowedToggle.resourceDelta).toEqual({
        poolTag: "smite-evil",
        debited: 1,
        remainingAfter: 1,
      });

      // Live toggleStanceWithExclusivity also blocks 0-use pool items on Foundry actors
      const emptyPaladin: any = {
        statuses: new Set(),
        items: [{ id: "smite-1", name: "Smite Evil", type: "feat", system: { uses: { value: 0, max: 2 } } }],
      };
      const liveBlocked: any = (toggleStanceWithExclusivity as any)(new Set(), "self:mode:smite-evil", emptyPaladin);
      expect(liveBlocked.blocked).toBe(true);
      expect(liveBlocked.nextStances.has("self:mode:smite-evil")).toBe(false);

      // Per-round maintenance tick auto-expires depleted stances
      const tickRes = evaluateTurnStartModeTicks({
        activeModes: ["self:mode:rage", "self:mode:inspire-courage"],
        pools: { rage: 3, "bardic-performance": 0 },
      });
      expect(tickRes.updatedPools.rage).toBe(2);
      expect(tickRes.expiredModes).toContain("self:mode:inspire-courage");
      expect(tickRes.expiredModes).not.toContain("self:mode:rage");
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  2. Barbarian (Chained vs Unchained) & Bloodrager Rage                 */
  /* ---------------------------------------------------------------------- */
  describe("2. Chained Barbarian / Bloodrager vs Unchained Barbarian Rage", () => {
    it("computes distinct RAW stats for Chained, Bloodrager, and Unchained Rage (untyped stacks with Heroism)", () => {
      const chainedL1 = resolveRageProfile({ isUnchainedBarbarian: false, classLevel: 1, totalHitDice: 1 });
      expect(chainedL1.strBonus).toBe(4);
      expect(chainedL1.conBonus).toBe(4);
      expect(chainedL1.strConBonusType).toBe("morale");
      expect(chainedL1.willSaveBonus).toBe(2);
      expect(chainedL1.willBonusType).toBe("morale");
      expect(chainedL1.realHpGain).toBe(2);
      expect(chainedL1.hpIsTemporary).toBe(false);

      const chainedL11 = resolveRageProfile({ isUnchainedBarbarian: false, classLevel: 11, totalHitDice: 11 });
      expect(chainedL11.strBonus).toBe(6);
      expect(chainedL11.conBonus).toBe(6);
      expect(chainedL11.realHpGain).toBe(33);

      const bloodragerL20 = resolveRageProfile({ isUnchainedBarbarian: false, isBloodrager: true, classLevel: 20, totalHitDice: 20 });
      expect(bloodragerL20.strBonus).toBe(8);
      expect(bloodragerL20.conBonus).toBe(8);
      expect(bloodragerL20.allowsBloodragerSpells).toBe(true);
      expect(bloodragerL20.preventsPostRageFatigue).toBe(true);

      const unchainedL11 = resolveRageProfile({ isUnchainedBarbarian: true, classLevel: 11 });
      expect(unchainedL11.offenseBonusType).toBe("untyped");
      expect(unchainedL11.meleeAttackBonus).toBe(3);
      expect(unchainedL11.meleeDamageBonus).toBe(3);
      expect(unchainedL11.thrownDamageBonus).toBe(3);
      expect(unchainedL11.willBonusType).toBe("untyped");
      expect(unchainedL11.tempHpGain).toBe(33);
      expect(unchainedL11.hpIsTemporary).toBe(true);

      // Synthesized bridge rules emit morale Str/Con for Chained and untyped melee/thrown/will for Unchained
      const chainedRules = synthesizeActorStanceRules(
        [{ id: "r", name: "Rage", type: "feat" }],
        new Set(["self:mode:rage"]),
        { barbarian: 11 },
      );
      expect(chainedRules.some((r) => r.selector === "str" && r.value === 6 && r.bonusType === "morale")).toBe(true);
      expect(chainedRules.some((r) => r.selector === "con" && r.value === 6 && r.bonusType === "morale")).toBe(true);
      expect(chainedRules.some((r) => r.selector === "will" && r.value === 3 && r.bonusType === "morale")).toBe(true);

      const unchainedRules = synthesizeActorStanceRules(
        [
          { id: "c", name: "Unchained Barbarian", type: "class", system: { level: 11 } },
          { id: "r", name: "Rage", type: "feat" },
        ],
        new Set(["self:mode:rage"]),
        { "unchained-barbarian": 11 },
      );
      expect(unchainedRules.some((r) => r.selector === "melee-attack" && r.value === 3 && r.bonusType === "untyped")).toBe(true);
      expect(unchainedRules.some((r) => r.selector === "will" && r.value === 3 && r.bonusType === "untyped")).toBe(true);
    });

    it("enforces Fatigue/Exhaustion Rage entry legality, Bloodrage drop guard, post-rage fatigue, and spellcasting lockout", () => {
      // Condition legality gate respects fatigueImmune/exhaustionImmune and includes self:mode:bloodrage
      const blockedBloodrage = evaluateConditionLegalityGates({
        statuses: ["fatigued"],
        requestedStances: ["self:mode:bloodrage"],
      });
      expect(blockedBloodrage.blocks.some((b) => b.code === "fatigued-rage")).toBe(true);

      const lameOracleExempt = evaluateConditionLegalityGates({
        statuses: ["fatigued"],
        requestedStances: ["self:mode:bloodrage"],
        fatigueImmune: true,
      });
      expect(lameOracleExempt.blocks.some((b) => b.code === "fatigued-rage")).toBe(false);

      // Exhaustion still blocks Lame Oracle (only fatigueImmune, not exhaustionImmune)
      const lameExhausted = evaluateConditionLegalityGates({
        statuses: ["exhausted"],
        requestedStances: ["self:mode:rage"],
        fatigueImmune: true,
        exhaustionImmune: false,
      });
      expect(lameExhausted.blocks.some((b) => b.code === "fatigued-rage")).toBe(true);

      // Post-rage fatigue (2 * roundsRaged) and Tireless Rage skip
      const postRage = evaluateRageEndEffects({
        isUnchainedBarbarian: false,
        classLevel: 5,
        totalHitDice: 5,
        roundsRaged: 3,
        currentHp: 8,
      });
      expect(postRage.applyFatigued).toBe(true);
      expect(postRage.fatiguedRounds).toBe(6);
      expect(postRage.realHpRemoved).toBe(10);
      expect(postRage.projectedHp).toBe(-2);
      expect(postRage.suddenDeathHazard).toBe(true);

      const tireless = evaluateRageEndEffects({
        isUnchainedBarbarian: true,
        classLevel: 17,
        roundsRaged: 4,
        currentHp: 50,
        currentTempHp: 30,
      });
      expect(tireless.applyFatigued).toBe(false);
      expect(tireless.realHpRemoved).toBe(0);
      expect(tireless.tempHpRemoved).toBe(30);

      // Bloodrage Sudden Death guard in turn-start-strip
      const bloodrageHazard = evaluateRageDropHazard({
        currentHp: 10,
        barbarianLevel: 0,
        bloodragerLevel: 6,
        modeOption: "self:mode:bloodrage",
        totalHitDice: 6,
        isUnchainedBarbarian: false,
      });
      expect(bloodrageHazard.hazardous).toBe(true);
      expect(bloodrageHazard.hpLoss).toBe(12);
      expect(bloodrageHazard.warningText).toContain("Bloodrage");

      // Spellcasting lockout during Rage with Bloodrager L4+ and Moment of Clarity carve-outs
      const ragingWiz: any = {
        flags: { "pf1-next": { activeStances: ["self:mode:rage"] } },
        items: [{ id: "cls1", name: "Barbarian", type: "class", system: { level: 4 } }],
      };
      const spell: any = { id: "sp1", name: "Fireball", type: "spell", system: { level: 3 } };
      const profile: any = { spellName: "Fireball", baseSpellLevel: 3, effectiveSlotLevel: 3, spellbook: { name: "Wizard" } };
      const blockedCast = validateSpellCastResources(ragingWiz, spell, profile);
      expect(blockedCast.ok).toBe(false);
      expect(blockedCast.reason).toContain("Rage");

      const bloodragerActor: any = {
        flags: { "pf1-next": { activeStances: ["self:mode:bloodrage"] } },
        items: [{ id: "cls-br", name: "Bloodrager", type: "class", system: { tag: "bloodrager", level: 4 } }],
        system: { abilities: { cha: { total: 14 } } },
      };
      const brSpell: any = {
        id: "sp-br",
        name: "Shield",
        type: "spell",
        system: { level: 1, learnedAt: { class: { bloodrager: 1 } } },
      };
      const brProfile: any = {
        spellName: "Shield",
        baseSpellLevel: 1,
        effectiveSlotLevel: 1,
        isAtWill: true,
        spellbook: { name: "Bloodrager", class: "bloodrager" },
      };
      const allowedBrCast = validateSpellCastResources(bloodragerActor, brSpell, brProfile);
      expect(allowedBrCast.ok).toBe(true);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  3. Paladin Smite Evil (DR Bypass, max(0, Cha), 2x First-Hit, Privacy) */
  /* ---------------------------------------------------------------------- */
  describe("3. Paladin Smite Evil", () => {
    it("uses max(0, Cha), 2x first-hit vs evil outsider/dragon/undead, target-scoped AC, and wires attack-bypass-dr-all end-to-end", () => {
      // Cha 8 (-1 mod) never penalizes attack or deflection AC
      const negCha = evaluateSmiteEvil({
        paladinLevel: 5,
        chaMod: -1,
        targetIsEvil: true,
        targetCreatureTypes: ["outsider"],
        isFirstHit: true,
      });
      expect(negCha.attackBonus).toBe(0);
      expect(negCha.deflectionAcBonus).toBe(0);
      expect(negCha.damageBonus).toBe(10); // 2x paladin level on first hit vs evil outsider!
      expect(negCha.isDoubleFirstHit).toBe(true);
      expect(negCha.bypassAllDr).toBe(true);
      expect(negCha.deflectionScopedToTargetOnly).toBe(true);

      // Non-evil target wastes daily use without leaking alignment under GM Privacy Mode
      const nonEvilPrivate = evaluateSmiteEvil({
        paladinLevel: 5,
        chaMod: 3,
        targetIsEvil: false,
        gmPrivacyMode: true,
        targetName: "Mysterious Knight",
      });
      expect(nonEvilPrivate.effective).toBe(false);
      expect(nonEvilPrivate.bypassAllDr).toBe(false);
      expect(nonEvilPrivate.spendDailyUse).toBe(true);
      expect(nonEvilPrivate.warningMessage).not.toContain("non-Evil");

      // End-to-end DR bypass: core-mechanics `attack-bypass-dr-all` -> strike-factory -> action-resolver -> resistance-dr
      const smiteRules = instantiateCoreTemplate("smite-evil", { classLevel: 8 });
      const prepared = makePipelineActor({
        baseAbilities: { str: 18, dex: 10, con: 14, int: 10, wis: 10, cha: 16 },
        bab: 8,
        classes: { paladin: 8 },
        options: ["self:mode:smite-evil", "target:smited-by-self", "target:alignment:evil", "attack:first-hit", "target:type:outsider"],
        items: [{ id: "smite", name: "Smite Evil", type: "feat", rules: smiteRules }],
      });
      const strikes = buildUnifiedStrikes(
        prepared,
        [
          {
            id: "ls-1",
            name: "Longsword",
            type: "weapon",
            equipped: true,
            weaponSubtype: "1h",
            held: "1h",
            enh: 0,
            damageDice: "1d8",
            damageTypes: ["slashing"],
          },
        ],
        ["self:mode:smite-evil", "target:smited-by-self", "target:alignment:evil", "attack:first-hit", "target:type:outsider"],
      );
      const sword = strikes.find((s) => s.sourceItemId === "ls-1")!;
      expect(sword.ignoresDR).toBe(true);
      expect(sword.drBypassTraits).toContain("bypass-all-dr");

      // Resolve attack against DR 15/good and silver demon -> ALL DR bypassed!
      const actionRes = resolveAction({
        actionName: "Longsword (Smite Evil)",
        attackKind: "melee",
        baseAttackBonus: sword.attacks[0]!.bonus,
        damageInstances: [{ formula: "1d8+20", damageType: "slashing", category: "weapon-base", multiplyOnCrit: true }],
        traits: sword.drBypassTraits,
        ignoresDR: sword.ignoresDR,
        target: {
          tokenId: "demon-1",
          name: "Barbed Devil",
          ac: 20,
          touchAc: 12,
          flatFootedAc: 18,
          defense: {
            dr: [{ value: 15, bypassLogic: "and", bypassTraits: ["good", "alchemicalSilver"] }],
          },
        },
        rng: createSequenceRng([15, 6]),
      });
      expect(actionRes.attacks[0]!.damage?.resolution.drApplied).toBe(0);
      expect(actionRes.attacks[0]!.damage?.resolution.drBypassed).toBe(true);

      // Direct resistance-dr check with ignoresDR: true
      const drRes = resolveDamage(
        { parts: [{ amount: 25, damageType: "slashing" }], ignoresDR: true },
        { dr: [{ value: 10, bypassLogic: "none", bypassTraits: [] }] },
      );
      expect(drRes.drApplied).toBe(0);
      expect(drRes.drBypassed).toBe(true);
      expect(drRes.finalHpDamage).toBe(25);

      // Synthesized bridge Smite Evil uses max(0, @abilities.cha.mod) and scopes AC to target:smited-by-self
      const bridgeRules = synthesizeActorStanceRules(
        [{ id: "se", name: "Smite Evil", type: "feat" }],
        new Set(["self:mode:smite-evil"]),
        { paladin: 6 },
      );
      const atkRule = bridgeRules.find((r) => r.selector === "attack");
      const acRule = bridgeRules.find((r) => r.selector === "ac");
      expect(atkRule?.value).toBe("max(0, @abilities.cha.mod)");
      expect(acRule?.predicate).toContain("target:smited-by-self");
      expect(bridgeRules.some((r) => r.selector === "attack-bypass-dr-all")).toBe(true);

      // Preview suppression uses non-leaking message under non-player-owned NPC
      const preview = computeAttackDialogPreview({
        strike: sword,
        mode: "single",
        tactical: { hasTargetToken: true, targetIsEvil: false, targetName: "Hidden Spy", targetToken: { actor: { hasPlayerOwner: false } } } as any,
        formState: {},
        activeStances: new Set(["self:mode:smite-evil"]),
        actor: { system: { abilities: { cha: { mod: 3 } } }, items: [{ type: "class", name: "Paladin", system: { level: 6 } }] },
      });
      expect(preview.advisoryWarnings.some((w) => w.includes("daily use still expended"))).toBe(true);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  4. Magus (Arcane Pool Budget, Spellstrike, Spell Recall) & Inquisitor */
  /* ---------------------------------------------------------------------- */
  describe("4. Magus WeaponEnhancementBudget / Spellstrike / Spell Recall & Inquisitor Judgment / Bane", () => {
    it("allocates Arcane Pool weapon properties within +5 enh / +10 total cap and enforces +1 min enh", () => {
      // Magus L5 (+2 pool) on +4 Scimitar: +1 enh + Keen (+1) without wasting a point!
      const optimal = evaluateWeaponEnhancementBudget({
        baseNumericEnh: 4,
        pointBudget: 2,
        classLevel: 5,
        selectedProperties: ["keen"],
      });
      expect(optimal.valid).toBe(true);
      expect(optimal.addedNumericEnh).toBe(1);
      expect(optimal.finalNumericEnh).toBe(5);
      expect(optimal.appliedProperties.map((p) => p.key)).toEqual(["keen"]);
      expect(optimal.totalEquivalentBonus).toBe(6);

      // Masterwork (+0 enh) weapon cannot receive properties without >= +1 numeric enhancement
      const invalidZeroEnh = evaluateWeaponEnhancementBudget({
        baseNumericEnh: 0,
        pointBudget: 1,
        classLevel: 5,
        allocatedNumericEnh: 0,
        selectedProperties: ["shock"],
      });
      expect(invalidZeroEnh.valid).toBe(false);
      expect(invalidZeroEnh.errors.some((e) => e.includes("at least +1 numeric enhancement"))).toBe(true);

      // +10 total bonus equivalent cap
      const overTen = evaluateWeaponEnhancementBudget({
        baseNumericEnh: 5,
        baseSpecialEquivalent: 4,
        pointBudget: 3,
        classLevel: 13,
        selectedProperties: ["speed"],
      });
      expect(overTen.valid).toBe(false);
      expect(overTen.errors.some((e) => e.includes("exceeds PF1e maximum of +10"))).toBe(true);
    });

    it("resolves Magus Spellstrike (weapon threat range, x2 spell crit cap) and Spell Recall / Improved Spell Recall", () => {
      // Keen Scythe (x4 weapon crit) still caps Shocking Grasp crit multiplier at x2!
      const delivery = evaluateSpellWeaponDelivery({
        spellName: "Shocking Grasp",
        isMeleeTouchSpell: true,
        weaponCritThreatMin: 15,
        weaponCritMultiplier: 4,
        spellCombatActive: true,
        spellDamageFormula: "5d6",
        spellDamageType: "electricity",
        weaponDamageFormula: "1d6+5",
        weaponDamageType: "slashing",
      });
      expect(delivery.allowed).toBe(true);
      expect(delivery.effectiveCritThreatMin).toBe(15);
      expect(delivery.weaponCritMultiplier).toBe(4);
      expect(delivery.spellCritMultiplier).toBe(2);
      expect(delivery.attackPenalty).toBe(-2);
      expect(delivery.targetsNormalAc).toBe(true);

      // Magus L4 Spell Recall vs L11 Improved Spell Recall
      const recallL4 = evaluateMagusSpellRecall({ magusLevel: 4, spellLevel: 2, arcanePoolRemaining: 3, spellWasPreparedToday: true });
      expect(recallL4.allowed).toBe(true);
      expect(recallL4.poolCost).toBe(2);
      expect(recallL4.actionCost).toBe("swift");

      const recallL11 = evaluateMagusSpellRecall({ magusLevel: 11, spellLevel: 3, arcanePoolRemaining: 2, spellWasPreparedToday: true });
      expect(recallL11.allowed).toBe(true);
      expect(recallL11.poolCost).toBe(1); // floor(3/2) = 1
      expect(recallL11.usedImprovedRecall).toBe(true);

      const unpreparedL11 = evaluateMagusSpellRecall({ magusLevel: 11, spellLevel: 3, arcanePoolRemaining: 3, spellWasPreparedToday: false });
      expect(unpreparedL11.allowed).toBe(true);
      expect(unpreparedL11.poolCost).toBe(3);

      // Generalized friction-helpers SpellPoolRecall matches Arcane Pool
      const match = findMatchingSpellRecallSource({
        spellLevel: 3,
        preparedValue: 0,
        preparedMax: 1,
        ownedItems: [],
        magusLevel: 11,
        arcanePoolItemId: "ap-1",
        arcanePoolRemaining: 4,
      });
      expect(match?.kind).toBe("magus-improved-spell-recall");
      expect(match?.poolCost).toBe(1);
      expect(match?.actionCost).toBe("swift");
    });

    it("resolves all 9 Inquisitor Judgments (Second/Third Judgment, L10+ scaling, profane/sacred) and Bane effective enhancement + non-stacking", () => {
      expect(getMaxSimultaneousJudgments(7)).toBe(1);
      expect(getMaxSimultaneousJudgments(8)).toBe(2);
      expect(getMaxSimultaneousJudgments(16)).toBe(3);

      const judg = evaluateInquisitorJudgments({
        inquisitorLevel: 16,
        activeJudgments: ["destruction", "healing", "smiting", "justice"],
        alignment: "le",
      });
      expect(judg.activeJudgments).toEqual(["destruction", "healing", "smiting"]); // capped at 3
      expect(judg.truncatedJudgments).toEqual(["justice"]);
      expect(judg.bonusType).toBe("profane");
      expect(judg.damageBonus).toBe(6); // 1 + floor(16/3)
      expect(judg.fastHealing).toBe(6);
      expect(judg.smitingDrBypassTraits).toEqual(["magic", "evil", "lawful", "adamantine"]);

      const l10Resiliency = evaluateInquisitorJudgments({
        inquisitorLevel: 10,
        activeJudgments: ["resiliency", "justice"],
        alignment: "lg",
      });
      expect(l10Resiliency.drBypassTrait).toBe("evil"); // opposite of LG at L10+
      expect(l10Resiliency.critConfirmExtraBonus).toBe(3); // doubled on crit confirm at L10+

      // Multi-suboption RollOption evaluation activates multiple Judgments simultaneously
      const judgRules = instantiateCoreTemplate("inquisitor-judgment", { classLevel: 12, alignment: "lg" });
      const roRules = judgRules.filter((r) => r.key === "RollOption") as any;
      const roEval = evaluateRollOptions(roRules, { "self:mode:judgment": ["destruction", "healing"] }, { options: new Set(), values: new Map() });
      expect(roEval.activeOptions.has("self:mode:judgment:destruction")).toBe(true);
      expect(roEval.activeOptions.has("self:mode:judgment:healing")).toBe(true);

      // Inquisitor Bane: +1 weapon + Bane -> +3 effective enh bypassing cold iron/silver; never double-stacks with weapon Bane!
      const banePure = evaluateInquisitorBane({
        inquisitorLevel: 8,
        baseWeaponEnh: 1,
        selectedBaneType: "undead",
        targetCreatureTypes: ["undead"],
      });
      expect(banePure.effectiveEnhancementBonus).toBe(3);
      expect(banePure.bonusDiceCount).toBe(2);
      expect(banePure.bonusDamageCategory).toBe("weapon-base");

      const baneNoStack = evaluateInquisitorBane({
        inquisitorLevel: 8,
        baseWeaponEnh: 1,
        selectedBaneType: "undead",
        targetCreatureTypes: ["undead"],
        weaponAlreadyHasMatchingBane: true,
      });
      expect(baneNoStack.doubleStackPrevented).toBe(true);
      expect(baneNoStack.addedEnhancementBonus).toBe(0);
      expect(baneNoStack.bonusDiceCount).toBe(0);

      // Live bridge + Strike Factory: +1 Longsword + Inquisitor Bane reaches +3 -> bypasses coldIron & alchemicalSilver!
      const inqActor: any = {
        id: "inq-1",
        name: "Imrijka",
        type: "character",
        system: {
          details: { level: { value: 8 }, alignment: "lg" },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 16, mod: 3 }, dex: { total: 12, mod: 1 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 16, mod: 3 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
        },
        items: [
          { id: "cls-inq", name: "Inquisitor", type: "class", system: { tag: "inquisitor", level: 8 } },
          { id: "f-bane", name: "Bane", type: "feat", system: {} },
          { id: "f-judg", name: "Judgment", type: "feat", system: {} },
          {
            id: "wpn-1",
            name: "+1 Longsword",
            type: "weapon",
            system: { equipped: true, weaponSubtype: "1h", held: "1h", enh: 1, masterwork: true, isProficient: true, actions: { a: { actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] } } } },
          },
        ],
      };
      const bundle = buildPipelineBundleFromActor(
        inqActor,
        new Set(["self:mode:inquisitor-bane", "self:mode:judgment"]),
        {},
        { "self:mode:judgment": "destruction,justice" },
      );
      const sword = bundle.unifiedStrikes.find((s) => s.sourceItemId === "wpn-1")!;
      expect(sword.drBypassTraits).toContain("coldIron");
      expect(sword.drBypassTraits).toContain("alchemicalSilver");
      expect(sword.damageParts.some((p) => p.formula === "2d6" && p.category === "weapon-base" && !p.multiplyOnCrit)).toBe(true);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  5. Channel Energy, Lay on Hands, Parry/Riposte, Bard, Alch, Ftr, Monk */
  /* ---------------------------------------------------------------------- */
  describe("5. EnergyBurstAction, CombatReactionTrigger, Bard, Alchemist, Fighter & Monk", () => {
    it("enforces exclusive-choice Channel Energy + Selective Channeling + Channel Resistance and Lay on Hands + Mercies", () => {
      const channelRes = evaluateChannelEnergy({
        clericLevel: 5,
        chaMod: 2,
        choice: "positive-harm-undead",
        rolledAmount: 12,
        hasSelectiveChanneling: true,
        excludedTargetIds: ["ally-undead-1"],
        targets: [
          { id: "living-1", name: "Fighter", isUndead: false },
          { id: "ally-undead-1", name: "Friendly Dhampir", isUndead: true, channelResistance: 2, willSaveBonus: 4, willSaveRoll: 5 },
          { id: "enemy-undead-1", name: "Vampire Spawn", isUndead: true, channelResistance: 2, willSaveBonus: 4, willSaveRoll: 9 },
        ],
      });
      expect(channelRes.diceCount).toBe(3);
      expect(channelRes.saveDc).toBe(14); // 10 + 2 + 2
      expect(channelRes.maxDailyUses).toBe(5);
      // Living target is NOT healed during a harm-undead burst (CRB p. 40 exclusive choice!)
      expect(channelRes.outcomes[0]!.effect).toBe("none");
      // Excluded target unaffected
      expect(channelRes.outcomes[1]!.excludedBySelective).toBe(true);
      // Enemy undead adds +2 Channel Resistance to Will (+4+2 = +6; 9+6 = 15 >= 14 -> saves for half = 6)
      expect(channelRes.outcomes[2]!.effectiveWillSaveBonus).toBe(6);
      expect(channelRes.outcomes[2]!.savePassed).toBe(true);
      expect(channelRes.outcomes[2]!.amount).toBe(6);

      // Negative Cha reduces daily Channel Energy uses properly
      const negChaChannel = evaluateChannelEnergy({
        clericLevel: 3,
        chaMod: -2,
        choice: "positive-heal-living",
        rolledAmount: 6,
        targets: [],
      });
      expect(negChaChannel.maxDailyUses).toBe(1);

      // Lay on Hands: Swift self + Mercies condition removal, Standard touch vs undead
      const lohSelf = evaluateLayOnHands({
        paladinLevel: 6,
        chaMod: 3,
        targetIsSelf: true,
        ownedMercies: ["fatigued", "diseased"],
        targetActiveConditions: ["fatigued", "shaken"],
      });
      expect(lohSelf.actionCost).toBe("swift");
      expect(lohSelf.formula).toBe("3d6");
      expect(lohSelf.maxDailyUses).toBe(6);
      expect(lohSelf.removedConditions).toEqual(["fatigued"]);

      const lohUndead = evaluateLayOnHands({
        paladinLevel: 6,
        chaMod: -1,
        targetIsSelf: false,
        targetIsUndead: true,
      });
      expect(lohUndead.actionCost).toBe("standard");
      expect(lohUndead.requiresMeleeTouchAttack).toBe(true);
      expect(lohUndead.maxDailyUses).toBe(2); // max(1, 3 - 1)
    });

    it("resolves Swashbuckler Opportune Parry & Riposte in ActionResolver (Panache + AoO + size penalty + Grace)", () => {
      // Blocked with Longbow or 0 AoO
      const bowParry = evaluateOpportuneParryAndRiposte({
        weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
        panacheRemaining: 2,
        aoosRemaining: 1,
        attackerSize: "med",
        defenderSize: "med",
        parryAttackBonus: 12,
        parryD20Roll: 15,
        incomingAttackTotal: 20,
      });
      expect(bowParry.eligible).toBe(false);
      expect(bowParry.blockReason).toBe("ineligible-weapon");

      const noAoo = evaluateOpportuneParryAndRiposte({
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
        panacheRemaining: 2,
        aoosRemaining: 0,
        attackerSize: "med",
        defenderSize: "med",
        parryAttackBonus: 12,
        parryD20Roll: 15,
        incomingAttackTotal: 20,
      });
      expect(noAoo.blockReason).toBe("no-aoo");

      // Slashing Grace scimitar vs Huge attacker (-4 size penalty), wired live through ActionResolver!
      const actionRes = resolveAction({
        actionName: "Giant Slam",
        attackKind: "melee",
        baseAttackBonus: 10,
        damageInstances: [{ formula: "2d6+8", damageType: "bludgeoning", category: "weapon-base", multiplyOnCrit: true }],
        target: { tokenId: "swash-1", name: "Swashbuckler", ac: 20, touchAc: 15, flatFootedAc: 16 },
        defenderParryReaction: {
          weapon: { isMelee: true, handedness: "1h", damageTypes: ["slashing"], name: "Scimitar" },
          weaponEquivalenceFeats: ["Slashing Grace"],
          panacheRemaining: 2,
          aoosRemaining: 2,
          attackerSize: "huge", // 2 sizes larger than med -> -4 penalty
          defenderSize: "med",
          parryAttackBonus: 14,
          parryD20Roll: 16, // 16 + 14 - 4 = 26 >= 25 (d20 15 + 10)
          targetWithinMeleeReach: true,
          immediateActionAvailable: true,
        },
        rng: createSequenceRng([15]),
      });
      expect(actionRes.attacks[0]!.hitStatus).toBe("miss");
      expect(actionRes.attacks[0]!.parryReaction?.sizePenalty).toBe(-4);
      expect(actionRes.attacks[0]!.parryReaction?.parrySucceeded).toBe(true);
      expect(actionRes.attacks[0]!.parryReaction?.riposteEligible).toBe(true);
      expect(actionRes.attacks[0]!.parryReaction?.panacheRemainingAfter).toBe(1);

      // Panache regain check
      const regain = evaluatePanachePoolRegain({
        chaMod: 3,
        currentPanache: 1,
        event: "confirmed-crit",
        targetHitDice: 4,
        characterLevel: 6,
        weaponEligible: true,
      });
      expect(regain.regained).toBe(1);
      expect(regain.nextPanache).toBe(2);
    });

    it("resolves Bardic Performance scaling/exclusivity, Alchemist Mutagen/Bombs, Fighter Training, and Monk Ki/Stunning Fist", () => {
      // Bardic Performance
      expect(getBardicPerformanceActionCost(1)).toBe("standard");
      expect(getBardicPerformanceActionCost(7)).toBe("move");
      expect(getBardicPerformanceActionCost(13)).toBe("swift");
      const ic = evaluateBardicPerformance({ mode: "inspire-courage", bardLevel: 11 });
      expect(ic.attackBonus).toBe(3);
      expect(ic.saveVsCharmFearBonus).toBe(3);
      const comp = evaluateBardicPerformance({ mode: "inspire-competence", bardLevel: 7 });
      expect(comp.skillCompetenceBonus).toBe(3);
      expect(comp.affectsSelf).toBe(false);
      const dirge = evaluateBardicPerformance({ mode: "dirge-of-doom", bardLevel: 8 });
      expect(dirge.appliesShakenNoEscalation).toBe(true);

      // Dock Mutagen STR/DEX/CON picker & Bardic exclusivity
      const preparedBardAlch = makePipelineActor({
        baseAbilities: { str: 12, dex: 14, con: 12, int: 16, wis: 10, cha: 16 },
        bab: 6,
        classes: { bard: 8, alchemist: 5 },
      });
      const toggles = buildCharacterScopedToggles(preparedBardAlch, [
        { id: "ic", name: "Inspire Courage", type: "feat" },
        { id: "dd", name: "Dirge of Doom", type: "feat" },
        { id: "mut", name: "Mutagen", type: "feat" },
      ]);
      const mutToggle = toggles.find((t) => t.option === "self:mode:mutagen")!;
      expect(mutToggle.suboptions.map((s) => s.value)).toEqual(["str", "dex", "con"]);
      const icToggle = toggles.find((t) => t.option === "self:mode:inspire-courage")!;
      expect(icToggle.actionCost).toBe("move"); // L8 Bard!
      expect(icToggle.mutuallyExclusiveWith).toContain("self:mode:dirge-of-doom");

      // Alchemist Mutagen (-2 mental penalty!) & Precise Bombs
      const strMut = evaluateAlchemistMutagen({ variant: "str" });
      expect(strMut.abilityDeltas).toEqual({ str: 4, int: -2 });
      expect(strMut.naturalArmorBonus).toBe(2);
      const bomb = evaluateAlchemistBomb({ alchemistLevel: 5, intMod: 4, hasPreciseBombs: true, hasFastBombs: false, excludedTargetIds: ["a1", "a2", "a3", "a4", "a5"] });
      expect(bomb.baseDiceFormula).toBe("1d6");
      expect(bomb.extraDiceFormula).toBe("2d6");
      expect(bomb.splashDamage).toBe(5);
      expect(bomb.splashSaveDc).toBe(16);
      expect(bomb.excludedTargetIds).toHaveLength(4);
      expect(bomb.allowFullAttack).toBe(false);

      // Fighter Armor Training & Weapon Training (+ Gloves of Dueling)
      const at = evaluateFighterArmorTraining({
        fighterLevel: 7,
        armorCategory: "heavy",
        baseAcp: -6,
        baseMaxDex: 1,
        baseSpeedFt: 30,
      });
      expect(at.acpReduction).toBe(2);
      expect(at.effectiveAcp).toBe(-4);
      expect(at.effectiveMaxDex).toBe(3);
      expect(at.fullSpeedInHeavyArmor).toBe(true);
      expect(at.effectiveSpeedFt).toBe(30);

      const wt = evaluateFighterWeaponTraining({
        fighterLevel: 9,
        weaponGroups: ["heavy-blades"],
        trainedGroups: ["heavy-blades", "bows"],
        hasGlovesOfDueling: true,
      });
      expect(wt.attackBonus).toBe(4); // +2 base at L9 + 2 Gloves of Dueling
      expect(wt.cmdVsDisarmSunderBonus).toBe(4);

      // Monk Ki Pool DR bypass (L4/7/10/16) & Stunning Fist
      const ki16 = evaluateMonkKiPool({ monkLevel: 16, abilityMod: 4, currentKi: 5 });
      expect(ki16.drBypassTraits).toEqual(["magic", "coldIron", "alchemicalSilver", "lawful", "adamantine"]);
      const sf = evaluateStunningFist({
        monkLevel: 8,
        totalCharacterLevel: 8,
        wisMod: 4,
        usesRemaining: 3,
        targetCreatureTypes: ["humanoid"],
      });
      expect(sf.allowed).toBe(true);
      expect(sf.fortDc).toBe(18);
      const sfUndead = evaluateStunningFist({
        monkLevel: 8,
        totalCharacterLevel: 8,
        wisMod: 4,
        usesRemaining: 3,
        targetCreatureTypes: ["undead"],
      });
      expect(sfUndead.allowed).toBe(false);
      expect(sfUndead.reason).toBe("target-immune");

      // Monk Ki Pool wired live into Strike Factory DR bypass traits
      const monkPrepared = makePipelineActor({
        bab: 10,
        classes: { monk: 10 },
        baseAbilities: { str: 16, dex: 16, con: 14, int: 10, wis: 16, cha: 10 },
        items: [{ id: "ius", name: "Improved Unarmed Strike", type: "feat" }],
        options: ["self:feat:improved-unarmed-strike", "self:feature:ki-pool-active"],
      });
      const monkStrikes = buildUnifiedStrikes(
        monkPrepared,
        [],
        ["self:feature:ki-pool-active"],
      );
      const unarmed = monkStrikes.find((s) => s.sourceItemId === "unarmed-strike")!;
      expect(unarmed.drBypassTraits).toEqual(expect.arrayContaining(["magic", "coldIron", "alchemicalSilver", "lawful"]));
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  6. Cross-Wave Clock/Strip Hookups (Mythic Hard to Kill + #56.W16.9)   */
  /* ---------------------------------------------------------------------- */
  describe("6. Turn-Start Strip Mythic Hard to Kill & Foundry Clock Bridge UMR + Fail-Closed Privacy", () => {
    it("wires Mythic Hard to Kill (-2 * Con death threshold & auto-stabilize) and stance ticks into turn-start-strip", () => {
      // Con 14: normal death at -14; Mythic Tier 1 Hard to Kill survives at -20 HP (dies at -28) and auto-stabilizes!
      const strip = buildTurnStartStripContext(
        {
          id: "mythic-1",
          name: "Mythic Valeros",
          isOwner: true,
          hasPlayerOwner: true,
          hp: -20,
          maxHp: 80,
          conScore: 14,
          mythicTier: 1,
          fastHealing: 5,
          activeResourceModes: ["self:mode:rage"],
          resourcePools: { rage: 4 },
        },
        { isGM: false },
      );
      expect(strip.shouldDisplay).toBe(true);
      expect(strip.deathThresholdHp).toBe(-28);
      expect(strip.hardToKillActive).toBe(true);
      // Hard to Kill auto-stabilizes, so no dying stabilize prompt; fast healing + stance tick show cleanly
      expect(strip.prompts.some((p) => p.kind === "stabilize")).toBe(false);
      expect(strip.prompts.some((p) => p.kind === "fast-healing")).toBe(true);
      expect(strip.prompts.some((p) => p.kind === "stance-resource-tick")).toBe(true);

      // At -28 HP (<= -2 * Con), Mythic character IS dead -> strip hides
      const deadMythic = buildTurnStartStripContext(
        {
          id: "mythic-1",
          name: "Mythic Valeros",
          isOwner: true,
          hasPlayerOwner: true,
          hp: -28,
          maxHp: 80,
          conScore: 14,
          mythicTier: 1,
          fastHealing: 5,
        },
        { isGM: false },
      );
      expect(deadMythic.shouldDisplay).toBe(false);
    });

    it("wires evaluateTurnStartUmrTicks and fails closed on private villain turn-start whispers (#56.W16.9)", async () => {
      const createdMessages: any[] = [];
      const mockChatMessage: any = {
        create: vi.fn(async (data) => {
          createdMessages.push(data);
          return data;
        }),
        getWhisperRecipients: vi.fn(() => []), // Empty GM list -> MUST fail closed for private actors!
      };
      const villainActor: any = {
        id: "villain-char-1",
        uuid: "Actor.villain-char-1",
        name: "BBEG Character-Type Villain",
        type: "character", // character-type villain with hasPlayerOwner: false!
        hasPlayerOwner: false,
        statuses: new Set(),
        system: {
          attributes: { hp: { value: 120, max: 120 } },
          abilities: { con: { total: 18 } },
        },
        flags: {
          "pf1-next": {
            umrTurnTicks: {
              breathWeapon: {
                kind: "breath-weapon",
                hitDice: 16,
                conMod: 4,
                shape: "cone",
                lengthFt: 60,
                rechargeRoundsRemaining: 2,
              },
            },
          },
        },
        items: [],
        getActiveTokens: () => [],
        update: vi.fn(async () => ({})),
      };

      const res = await processActorCombatTurnStart(villainActor, {
        gameObj: { user: { isActiveGM: true }, time: { worldTime: 60 }, settings: { get: () => false } },
        ChatMessageClass: mockChatMessage,
      });

      // UMR tick evaluated and emitted in events
      expect(res.events.some((e: any) => e.kind === "umr-breath-weapon-tick")).toBe(true);
      // Fail-closed: zero public ChatMessage created when GM whisper recipients are empty!
      expect(createdMessages).toHaveLength(0);

      // When GM recipients exist, villain card is whispered strictly to GM IDs
      mockChatMessage.getWhisperRecipients = vi.fn(() => [{ id: "gm-user-1" }]);
      await processActorCombatTurnStart(villainActor, {
        gameObj: { user: { isActiveGM: true }, time: { worldTime: 66 }, settings: { get: () => false } },
        ChatMessageClass: mockChatMessage,
      });
      expect(createdMessages).toHaveLength(1);
      expect(createdMessages[0].whisper).toEqual(["gm-user-1"]);
    });
  });
});
