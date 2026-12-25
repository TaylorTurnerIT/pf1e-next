import { describe, expect, it, vi } from "vitest";
import {
  ALL_TWELVE_COMBAT_MANEUVERS,
  computeTripCmdLegBonus,
  evaluateCriticalRangeStacking,
  evaluateManeuverBonuses,
  evaluateRaySpellAttackInheritance,
  resolveCombatManeuver,
} from "../../module/combat-next/maneuver-inheritance";
import {
  SIZE_RANK_ORDER,
  UMR_ORIGINAL_BOOK_VERIFIED,
  advanceAfflictionRound,
  applyAdditionalPoisonDose,
  createAfflictionState,
  evaluateFastHealingTick,
  evaluateMonsterSpecialAttack,
  evaluateRegenerationTick,
  evaluateSpecialSensesDetection,
  evaluateSwarmAttack,
  evaluateSwarmDefenses,
  evaluateTurnStartUmrTicks,
  getSwarmWeaponDamageMultiplier,
} from "../../module/combat-next/universal-monster-rules";
import {
  applyTrackedConditionInstance,
  compileActiveConditionRules,
  escalateCondition,
  evaluateActionConditionRestrictions,
  getCreatureTypeImmunities,
  isAbilityDamageImmuneForCreatureTypes,
  mergeAbilityBleedAmounts,
  tickTrackedConditionInstances,
} from "../../module/combat-next/conditions-next";
import {
  TokenSpatialRegistry,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createFearAura,
  createFrightfulPresenceAura,
  createMagicCircleAgainstChaos,
  createMagicCircleAgainstGood,
  createMagicCircleAgainstLaw,
  createPaladinAuraOfCourage,
  doesAuraFullyEncompassTarget,
  evaluateSpatialAuras,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import { evaluateAuras, validateAura } from "../../module/rules/elements/aura";
import {
  collectTokenAuraSources,
  isActorUnconsciousOrDead,
  syncCanvasAuras,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import { buildUnifiedStrikes } from "../../module/combat-next/strike-factory";
import {
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import {
  buildPipelineBundleFromActor,
  executeStrikeAttackRoll,
  isActorBlinded,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { SpecificityTier, type AuraRule } from "../../module/engine/types";

describe("Waves 6 & 7 — UMRs, AfflictionEngine, 12 Maneuvers, Conditions, Auras, Senses & Attack Privacy", () => {
  /* ======================================================================== */
  /*  1. Auras & Spatial Registry (#26.2, #26.3, #26.4, #56.W16.9)            */
  /* ======================================================================== */
  describe("1. Auras & Spatial Registry", () => {
    it("preserves eff.predicate, visual, id, and explicit powerType on AuraRule & EvaluatedAura", () => {
      const rule: AuraRule = {
        key: "Aura",
        id: "aura:ex-frightful",
        label: "Dragon Frightful Presence",
        sourceTag: "umr:frightful-presence",
        specificityTier: SpecificityTier.CLASS_FEATURE,
        slug: "dragon-frightful-presence",
        radiusFt: 30,
        affects: "enemies",
        powerType: "Ex",
        visual: { color: "#aa3344", opacity: 0.2, showToPlayers: false },
        effects: [
          {
            predicate: ["self:is-aura-origin"],
            save: { type: "will", dc: "10 + floor(@level / 2) + @abilities.cha.mod", immuneOnSuccessHours: 24 },
          },
          {
            predicate: [{ not: "self:is-aura-origin" }],
            save: { type: "will", dc: "22", immuneOnSuccessHours: 24 },
          },
        ],
      };

      const validation = validateAura(rule);
      expect(validation.valid).toBe(true);
      expect(validation.rule?.powerType).toBe("Ex");

      const evaluated = evaluateAuras(
        [validation.rule!],
        { options: new Set(), values: new Map() },
        { level: 12, abilities: { cha: { mod: 4 } } },
      );
      expect(evaluated).toHaveLength(1);
      expect(evaluated[0]!.id).toBe("aura:ex-frightful");
      expect(evaluated[0]!.powerType).toBe("Ex");
      expect(evaluated[0]!.visual).toEqual({ color: "#aa3344", opacity: 0.2, showToPlayers: false });
      expect(evaluated[0]!.effects[0]!.predicate).toEqual(["self:is-aura-origin"]);
      expect(evaluated[0]!.effects[1]!.predicate).toEqual([{ not: "self:is-aura-origin" }]);
      expect(evaluated[0]!.effects[0]!.save).toEqual({ type: "will", dc: 20, immuneOnSuccessHours: 24 });
    });

    it("enforces Inspire Courage scaling (1 + floor((lvl + 1) / 6)), explicit override > +4, and conscious-only status rules", () => {
      const makeBard = (lvl: number, extraFlags: Record<string, unknown> = {}) => ({
        id: "act-bard",
        name: "Lem",
        statuses: new Set<string>(),
        system: { attributes: { hp: { value: 25 } } },
        classes: { bard: { level: lvl } },
        items: [
          {
            type: "buff",
            name: "Inspire Courage",
            system: { active: true, level: lvl },
            flags: { "pf1-next": extraFlags },
          },
        ],
      });

      // Level 4 Bard MUST get +1 (not +4!)
      const l4 = collectTokenAuraSources({ id: "t-b4", document: { id: "t-b4", disposition: 1 } }, makeBard(4));
      expect(l4[0]!.rule.label).toBe("Inspire Courage (+1)");
      const l5 = collectTokenAuraSources({ id: "t-b5", document: { id: "t-b5", disposition: 1 } }, makeBard(5));
      expect(l5[0]!.rule.label).toBe("Inspire Courage (+2)");
      const l11 = collectTokenAuraSources({ id: "t-b11", document: { id: "t-b11", disposition: 1 } }, makeBard(11));
      expect(l11[0]!.rule.label).toBe("Inspire Courage (+3)");
      const l17 = collectTokenAuraSources({ id: "t-b17", document: { id: "t-b17", disposition: 1 } }, makeBard(17));
      expect(l17[0]!.rule.label).toBe("Inspire Courage (+4)");

      // Master Performer / Banner explicit override scales cleanly to +5/+6 (no max-4 clamp!)
      const l17Master = collectTokenAuraSources(
        { id: "t-bm", document: { id: "t-bm", disposition: 1 } },
        makeBard(17, { inspireBonus: 6 }),
      );
      expect(l17Master[0]!.rule.label).toBe("Inspire Courage (+6)");
      expect(createBardicInspireCourage("t-bm", 6).rule.label).toBe("Inspire Courage (+6)");

      // Conscious-only: Paralyzed/helpless Paladin is still conscious -> keeps Aura of Courage!
      const paralyzedPaladin = {
        id: "act-pal",
        statuses: new Set(["paralyzed", "helpless"]),
        system: { attributes: { hp: { value: 40 } } },
        items: [{ type: "feat", name: "Aura of Courage", system: {} }],
      };
      expect(isActorUnconsciousOrDead(paralyzedPaladin)).toBe(false);

      // Diehard Paladin at negative HP remains conscious -> keeps Aura of Courage!
      const diehardPaladin = {
        id: "act-pal-dh",
        statuses: new Set(["dying"]),
        system: { attributes: { hp: { value: -4 } } },
        items: [
          { type: "feat", name: "Diehard", system: {} },
          { type: "feat", name: "Aura of Courage", system: {} },
        ],
      };
      expect(isActorUnconsciousOrDead(diehardPaladin)).toBe(false);

      // Unconscious Paladin drops conscious-only Aura of Courage
      const unconsciousPaladin = {
        id: "act-pal-ko",
        statuses: new Set(["unconscious"]),
        system: { attributes: { hp: { value: 10 } } },
        items: [{ type: "feat", name: "Aura of Courage", system: {} }],
      };
      expect(isActorUnconsciousOrDead(unconsciousPaladin)).toBe(true);
      expect(
        collectTokenAuraSources({ id: "t-ko", document: { id: "t-ko", disposition: 1 } }, unconsciousPaladin),
      ).toEqual([]);
    });

    it("allows SECRET (-2) hostile emitters to affect friendly PCs and clears stale tokenSpatialProjection on hidden tokens (#56.W16.9)", async () => {
      const tokens: SpatialToken[] = [
        { id: "sec-anti", name: "Hidden Antipaladin", x: 0, y: 0, disposition: "secret", hidden: true },
        { id: "pc", name: "Seelah", x: 1, y: 0, disposition: "friendly", baseImmunities: ["fear"] },
      ];
      const res = evaluateSpatialAuras(tokens, [createAntipaladinAuraOfCowardice("sec-anti")]);
      expect(res.byTokenId["pc"]!.strippedImmunities).toContain("fear");
      expect(res.byTokenId["pc"]!.effectiveImmunities).not.toContain("fear");

      // Sync clearing stale projection when token flips to hidden: true
      const updates: Array<Record<string, unknown>> = [];
      const newlyHiddenToken: Record<string, any> = {
        id: "tok-h",
        name: "Rogue",
        document: {
          id: "tok-h",
          name: "Rogue",
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          disposition: 1,
          hidden: true,
          flags: {
            "pf1-next": {
              tokenSpatialProjection: { sceneId: "sc1", tokenId: "tok-h", activeAuraIds: ["aura:stale"] },
            },
          },
          update: vi.fn(async (patch: Record<string, unknown>) => {
            updates.push(patch);
            delete newlyHiddenToken.document.flags["pf1-next"].tokenSpatialProjection;
          }),
        },
        actor: { id: "a-rog", uuid: "Actor.a-rog", statuses: new Set(), system: { attributes: { hp: { value: 20 } } }, items: [] },
      };

      const registry = new TokenSpatialRegistry();
      await syncCanvasAuras({
        game: { user: { isGM: true, isActiveGM: true } },
        registry,
        sceneId: "sc1",
        canvas: { tokens: { placeables: [newlyHiddenToken] }, scene: { id: "sc1", grid: { size: 100, distance: 5 } } },
      });
      expect(updates).toContainEqual({ "flags.pf1-next.-=tokenSpatialProjection": null });
      expect(registry.getPublicProjection({ sceneId: "sc1", tokenId: "tok-h" })).toBeNull();
    });

    it("supports Fear Aura (Su), Frightful Presence (Ex, strict < HD, ignores AMF), 24h receipts, Magic Circle variants & AMF partial-overlap", () => {
      const tokens: SpatialToken[] = [
        { id: "dragon", name: "Adult Dragon", x: 0, y: 0, disposition: "hostile", hitDice: 14 },
        { id: "low-pc", name: "Level 10 Fighter", x: 2, y: 0, disposition: "friendly", hitDice: 10 },
        { id: "equal-pc", name: "Level 14 Wizard", x: 2, y: 1, disposition: "friendly", hitDice: 14 },
        { id: "large-ally", name: "Large Elemental", x: 2, y: 0, footprintSquares: 2, disposition: "friendly" },
      ];
      const registry = new TokenSpatialRegistry();
      const amf = createAntimagicField("dragon", { radiusFt: 10 });
      const fearSu = createFearAura("dragon", { radiusFt: 30, saveDc: 21 });
      const frightEx = createFrightfulPresenceAura("dragon", { radiusFt: 30, monsterHd: 14, chaMod: 4 });

      // Large 2x2 creature at x=2..3 is partially outside 10-ft AMF centered at x=0 -> unaffected by AMF!
      expect(doesAuraFullyEncompassTarget(tokens[0]!, tokens[3]!, 10, 5)).toBe(false);

      const first = evaluateSpatialAuras(tokens, [amf, fearSu, frightEx], 5, {
        isImmuneToAuraSave: (targetId, emitterId, slug) =>
          registry.hasAuraSaveImmunity(`sc:${targetId}`, emitterId, slug, 1_000),
      });
      // AMF suppresses Fear Aura (Su), but Frightful Presence (Ex) ignores AMF!
      expect(first.byTokenId["low-pc"]!.suppressedAuras.map((s) => s.slug)).toContain("fear-aura");
      expect((first.byTokenId["low-pc"]!.pendingSaves ?? []).map((s) => s.slug)).toContain("frightful-presence");
      // Strict `<` HD cap: 14-HD PC is immune to 14-HD Dragon's Frightful Presence!
      expect((first.byTokenId["equal-pc"]!.pendingSaves ?? []).map((s) => s.slug)).not.toContain("frightful-presence");
      // Large creature partially outside AMF is unaffected
      expect(first.byTokenId["large-ally"]!.inAntimagicField).toBe(false);
      expect(first.byTokenId["large-ally"]!.partiallyOverlapsAntimagicField).toBe(true);

      // Record 24h immunity receipt -> subsequent evaluation excludes low-pc from Frightful Presence save
      registry.recordAuraSaveImmunity("sc:low-pc", "dragon", "frightful-presence", 24, 1_000);
      expect(registry.hasAuraSaveImmunity("sc:low-pc", "dragon", "frightful-presence", 1_000 + 3_600_000)).toBe(true);

      const second = evaluateSpatialAuras(tokens, [frightEx], 5, {
        isImmuneToAuraSave: (targetId, emitterId, slug) =>
          registry.hasAuraSaveImmunity(`sc:${targetId}`, emitterId, slug, 2_000),
      });
      expect(second.byTokenId["low-pc"]!.pendingSaves).toHaveLength(0);

      // Receipt expires cleanly after 24 hours
      expect(registry.hasAuraSaveImmunity("sc:low-pc", "dragon", "frightful-presence", 1_000 + 24 * 3_600_000)).toBe(false);

      // Magic Circle Good/Law/Chaos variants include mental-control suppression & summoned hedging
      const mcGood = createMagicCircleAgainstGood("cleric");
      const mcLaw = createMagicCircleAgainstLaw("cleric");
      const mcChaos = createMagicCircleAgainstChaos("cleric");
      for (const [mc, align] of [
        [mcGood, "good"],
        [mcLaw, "law"],
        [mcChaos, "chaos"],
      ] as const) {
        const ruleStr = JSON.stringify(mc.rule);
        expect(ruleStr).toContain(`magic-circle-against-${align}:suppress-mental-control`);
        expect(ruleStr).toContain(`magic-circle-against-${align}:hedge-summoned-${align}`);
      }
    });

    it("wires spatial appliedConditions (Dirge of Doom non-escalating shaken) into prepareActorRulesAndStrikes", () => {
      const bardTokens: SpatialToken[] = [
        { id: "t-bard", name: "Bard", x: 0, y: 0, disposition: "friendly" },
        { id: "t-gob", name: "Goblin", x: 2, y: 0, disposition: "hostile" },
      ];
      const spatialEval = evaluateSpatialAuras(bardTokens, [createBardicDirgeOfDoom("t-bard")]);
      const gobState = spatialEval.byTokenId["t-gob"]!;
      expect(gobState.appliedConditions).toContain("shaken");
      expect(gobState.nonEscalatingConditions).toContain("shaken");

      // Goblin already shaken from another source: Dirge of Doom MUST NOT escalate it to frightened!
      const goblinActor = {
        id: "act-gob",
        name: "Goblin",
        statuses: new Set(["shaken"]),
        system: {
          abilities: { str: { total: 10 }, dex: { total: 14 }, con: { total: 12 }, int: { total: 10 }, wis: { total: 10 }, cha: { total: 8 } },
          attributes: { bab: { total: 1 }, savingThrows: { fort: { base: 2 }, ref: { base: 0 }, will: { base: 0 } } },
          details: { level: { value: 1 } },
          traits: { size: "sm" },
        },
        items: [],
      };
      const bundle = buildPipelineBundleFromActor(goblinActor, new Set(), {}, {}, { spatialState: gobState });
      expect((bundle.pipelineInput as { conditions?: string[] }).conditions).toContain("shaken");
      expect((bundle.pipelineInput as { conditions?: string[] }).conditions).not.toContain("frightened");
    });
  });

  /* ======================================================================== */
  /*  2. Conditions Escalation & Creature-Type Immunities (#26.5, #26.6, #26.7)*/
  /* ======================================================================== */
  describe("2. Conditions Escalation, Creature-Type Immunities & Status Fixes", () => {
    it("preserves longer durations on Fear/Fatigue/Grapple escalation and blocks same-source escalation", () => {
      // shaken(10r, srcA) + shaken(1r, srcB) -> frightened(10r), then tick 1 -> downgrades to shaken(9r)!
      const s1 = applyTrackedConditionInstance([], { sourceId: "spell:cause-fear", conditionId: "shaken", durationTurns: 10 });
      expect(s1.effectiveConditions).toEqual(["shaken"]);
      expect(s1.effectiveDurations.shaken).toBe(10);

      // Re-applying from SAME source NEVER escalates!
      const sameSrc = applyTrackedConditionInstance(s1.instances, { sourceId: "spell:cause-fear", conditionId: "shaken", durationTurns: 3 });
      expect(sameSrc.sameSourceRefreshed).toBe(true);
      expect(sameSrc.escalated).toBe(false);
      expect(sameSrc.effectiveConditions).toEqual(["shaken"]);
      expect(sameSrc.effectiveDurations.shaken).toBe(10);

      // Distinct source escalates during overlap while preserving 10r max duration
      const s2 = applyTrackedConditionInstance(s1.instances, { sourceId: "aura:dragon", conditionId: "shaken", durationTurns: 1 });
      expect(s2.escalated).toBe(true);
      expect(s2.effectiveConditions).toEqual(["frightened"]);
      expect(s2.effectiveDurations.frightened).toBe(10);

      // After 1 round, short source expires -> cleanly downgrades back to shaken with 9 rounds left!
      const ticked = tickTrackedConditionInstances(s2.instances, 1);
      expect(ticked.expiredSourceIds).toEqual(["aura:dragon"]);
      expect(ticked.effectiveConditions).toEqual(["shaken"]);
      expect(ticked.effectiveDurations.shaken).toBe(9);

      // Fatigue: fatigued(10r) + fatigued(1r) -> exhausted(10r), then downgrades to fatigued(9r)
      const f1 = applyTrackedConditionInstance([], { sourceId: "src:march", conditionId: "fatigued", durationTurns: 10 });
      const f2 = applyTrackedConditionInstance(f1.instances, { sourceId: "src:ray", conditionId: "fatigued", durationTurns: 1 });
      expect(f2.effectiveConditions).toEqual(["exhausted"]);
      expect(f2.effectiveDurations.exhausted).toBe(10);
      expect(tickTrackedConditionInstances(f2.instances, 1).effectiveConditions).toEqual(["fatigued"]);

      // Grapple: pinned(5r) + grappled(1r) -> pinned(5r) (never shrinks to 1r!)
      const g1 = applyTrackedConditionInstance([], { sourceId: "grappler:a", conditionId: "pinned", durationTurns: 5 });
      const g2 = applyTrackedConditionInstance(g1.instances, { sourceId: "grappler:b", conditionId: "grappled", durationTurns: 1 });
      expect(g2.effectiveConditions).toEqual(["pinned"]);
      expect(g2.effectiveDurations.pinned).toBe(5);
    });

    it("enforces creature-type immunity tables (Undead physical-only vs Construct all-6) and fear-track cowering", () => {
      // Undead: immune to str/dex/con damage, vulnerable to int/wis/cha damage!
      expect(isAbilityDamageImmuneForCreatureTypes("str", ["undead"])).toBe(true);
      expect(isAbilityDamageImmuneForCreatureTypes("dex", ["undead"])).toBe(true);
      expect(isAbilityDamageImmuneForCreatureTypes("con", ["undead"])).toBe(true);
      expect(isAbilityDamageImmuneForCreatureTypes("int", ["undead"])).toBe(false);
      expect(isAbilityDamageImmuneForCreatureTypes("wis", ["undead"])).toBe(false);
      expect(isAbilityDamageImmuneForCreatureTypes("cha", ["undead"])).toBe(false);

      // Construct: immune to ALL 6 ability scores
      for (const ab of ["str", "dex", "con", "int", "wis", "cha"] as const) {
        expect(isAbilityDamageImmuneForCreatureTypes(ab, ["construct"])).toBe(true);
      }

      // Plant, Elemental, Vermin, Ooze
      expect(getCreatureTypeImmunities(["plant"])).toContain("mind-affecting");
      expect(getCreatureTypeImmunities(["elemental"])).toContain("critical-hits");
      expect(getCreatureTypeImmunities(["vermin"])).toContain("mind-affecting");
      expect(getCreatureTypeImmunities(["vermin"], { isMindless: false })).not.toContain("mind-affecting");
      expect(getCreatureTypeImmunities(["ooze"])).toContain("gaze");
      expect(getCreatureTypeImmunities(["ooze"])).toContain("trip");

      // Cowering is on fear track -> fear-immune Paladin is blocked, unless stripped by Cowardice
      const blocked = escalateCondition([], "cowering", { hasPaladinAuraOfCourage: true });
      expect(blocked.blockedByImmunity).toBe(true);
      const stripped = escalateCondition([], "cowering", {
        hasPaladinAuraOfCourage: true,
        fearImmunitySuppressed: true,
      });
      expect(stripped.blockedByImmunity).toBe(false);
      expect(stripped.applied).toBe("cowering");
    });

    it("preserves paralyzed mental-only, deduplicates unconscious melee AC penalty, fixes isActorBlinded, and separates ability bleed", () => {
      const para = compileActiveConditionRules(["paralyzed"]);
      expect(para.actionRestriction).toBe("mental-only");
      expect(para.effectiveStrZero).toBe(true);
      expect(evaluateActionConditionRestrictions(["paralyzed"], "standard").allowed).toBe(false);
      expect(evaluateActionConditionRestrictions(["paralyzed"], "standard").reason).toBe("paralyzed-mental-only");
      expect(evaluateActionConditionRestrictions(["paralyzed"], "spell-standard", { isPurelyMental: true }).allowed).toBe(true);

      // Unconscious (helpless + prone) MUST NOT double-stack -4 AC vs melee (-8)
      const ko = compileActiveConditionRules(["unconscious"]);
      const meleeAcPenalties = ko.rules.filter(
        (r) => r.key === "FlatModifier" && r.selector === "ac" && r.id?.includes("ac-vs-melee"),
      );
      expect(meleeAcPenalties).toHaveLength(1);

      // isActorBlinded matches BOTH Foundry "blind" and canonical "blinded"
      expect(isActorBlinded({ statuses: new Set(["blind"]) })).toBe(true);
      expect(isActorBlinded({ statuses: new Set(["blinded"]) })).toBe(true);
      expect(isActorBlinded({ system: { attributes: { conditions: { blind: true } } } })).toBe(true);
      expect(isActorBlinded({ statuses: new Set(["shaken"]) })).toBe(false);

      // Ability bleed stacks cumulatively (unlike HP bleed max)
      expect(mergeAbilityBleedAmounts(2, 3)).toBe(5);
    });
  });

  /* ======================================================================== */
  /*  3. Unified Combat Maneuver Engine — All 12 Maneuvers (Wave 6B)          */
  /* ======================================================================== */
  describe("3. Unified Combat Maneuver Engine (All 12 Maneuvers)", () => {
    it("resolves all 12 maneuvers including Feint, Aid Another, Drag, AoO damage penalty, and quadruped/legless Trip CMD", () => {
      expect(ALL_TWELVE_COMBAT_MANEUVERS).toHaveLength(12);

      // Feint: Bluff vs max(10+BAB+Wis, 10+Sense Motive), no AoO, move action with Improved Feint / Deft Maneuvers
      const feintBase = resolveCombatManeuver({
        maneuver: "feint",
        bab: 6,
        strMod: 3,
        dexMod: 2,
        bluffTotal: 14,
        targetBab: 6,
        targetWisMod: 2,
        targetSenseMotive: 12,
      })!;
      expect(feintBase.provokesAoo).toBe(false);
      expect(feintBase.actionType).toBe("standard");
      expect(feintBase.checkTotal).toBe(14);
      expect(feintBase.targetDc).toBe(22); // max(18, 22)

      const feintEitrDeft = resolveCombatManeuver({
        maneuver: "feint",
        rulesetVariant: "eitr_2021",
        bab: 6,
        strMod: 3,
        dexMod: 2,
        bluffTotal: 14,
        ownedFeats: ["deft-maneuvers"],
      })!;
      expect(feintEitrDeft.actionType).toBe("move");
      expect(feintEitrDeft.featCmbBonus).toBe(0); // Deft Maneuvers NEVER adds +2 CMB to Feint!

      // Aid Another: attack vs AC 10, no AoO, grants +2 bonus
      const aid = resolveCombatManeuver({
        maneuver: "aid-another",
        bab: 5,
        strMod: 3,
        dexMod: 1,
        weaponUsed: true,
        weaponEnhancement: 1,
      })!;
      expect(aid.targetDc).toBe(10);
      expect(aid.provokesAoo).toBe(false);
      expect(aid.aidAnotherBonus).toBe(2);
      expect(aid.checkTotal).toBe(9);

      // Drag with AoO damage penalty (CRB p. 198)
      const dragWithAooDmg = resolveCombatManeuver({
        maneuver: "drag",
        bab: 6,
        strMod: 4,
        dexMod: 1,
        aooDamageTaken: 7,
      })!;
      expect(dragWithAooDmg.provokesAoo).toBe(true);
      expect(dragWithAooDmg.aooDamagePenalty).toBe(-7);
      expect(dragWithAooDmg.checkTotal).toBe(3);

      // Quadruped (+4), 6-legged (+8), and legless (immune) Trip CMD
      expect(computeTripCmdLegBonus(4).cmdBonus).toBe(4);
      expect(computeTripCmdLegBonus(6).cmdBonus).toBe(8);
      expect(computeTripCmdLegBonus(0).immuneToTrip).toBe(true);
      expect(computeTripCmdLegBonus(2, { isFlyingOrSwimming: true }).immuneToTrip).toBe(true);

      const tripHorse = resolveCombatManeuver({
        maneuver: "trip",
        bab: 6,
        strMod: 4,
        dexMod: 2,
        targetBaseCmd: 20,
        targetIsQuadruped: true,
      })!;
      expect(tripHorse.targetDc).toBe(24);
    });

    it("enforces weapon-trait inheritance (Mancatcher grapple), unarmed Disarm -4, <2 hands Grapple -4, 1PP Weapon Finesse FAQ, and June 2013 FAQ Fury's Fall", () => {
      // +2 Mancatcher with `grapple` trait inherits +2 on Grapple
      const mancatcher = resolveCombatManeuver({
        maneuver: "grapple",
        bab: 6,
        strMod: 4,
        dexMod: 1,
        weaponUsed: true,
        weaponTraits: ["grapple"],
        weaponEnhancement: 2,
      })!;
      expect(mancatcher.weaponInheritance?.weaponBonusApplies).toBe(true);
      expect(mancatcher.checkTotal).toBe(12);

      // Unarmed Disarm -4 & Grapple <2 free hands -4
      const unarmedDisarm = resolveCombatManeuver({
        maneuver: "disarm",
        bab: 6,
        strMod: 4,
        dexMod: 1,
        weaponUsed: false,
        isUnarmed: true,
      })!;
      expect(unarmedDisarm.checkTotal).toBe(6); // 10 - 4

      const oneHandGrapple = resolveCombatManeuver({
        maneuver: "grapple",
        bab: 6,
        strMod: 4,
        dexMod: 1,
        freeHands: 1,
      })!;
      expect(oneHandGrapple.checkTotal).toBe(6); // 10 - 4

      // Paizo 1PP FAQ: Weapon Finesse applies Dex to Trip with finessable weapon even in paizo_1pp!
      const finesse1pp = resolveCombatManeuver({
        maneuver: "trip",
        rulesetVariant: "paizo_1pp",
        bab: 5,
        strMod: 0,
        dexMod: 4,
        ownedFeats: ["weapon-finesse"],
        weaponUsed: true,
        weaponFinessable: true,
      })!;
      expect(finesse1pp.checkAbility).toBe("dex");
      expect(finesse1pp.checkTotal).toBe(9);

      // Fury's Fall: Str+Dex stacks legally; Dex+Dex with Agile Maneuvers BLOCKED (June 2013 FAQ)!
      const furysLegal = resolveCombatManeuver({
        maneuver: "trip",
        bab: 5,
        strMod: 4,
        dexMod: 3,
        ownedFeats: ["furys-fall"],
      })!;
      expect(furysLegal.furysFallApplied).toBe(true);
      expect(furysLegal.checkTotal).toBe(12); // 5 + 4 + 3

      const furysBlocked = resolveCombatManeuver({
        maneuver: "trip",
        bab: 5,
        strMod: 1,
        dexMod: 4,
        ownedFeats: ["agile-maneuvers", "furys-fall"],
      })!;
      expect(furysBlocked.furysFallApplied).toBe(false);
      expect(furysBlocked.furysFallBlockedByFaq).toBe(true);
      expect(furysBlocked.checkTotal).toBe(9); // 5 + 4 (no double Dex!)

      // Greater Trip grants +4 CMB total and targetProvokesAooOnSuccess: true
      const greaterTrip = resolveCombatManeuver({
        maneuver: "trip",
        bab: 6,
        strMod: 3,
        dexMod: 1,
        ownedFeats: ["improved-trip", "greater-trip"],
      })!;
      expect(greaterTrip.featCmbBonus).toBe(4);
      expect(greaterTrip.provokesAoo).toBe(false);
      expect(greaterTrip.targetProvokesAooOnSuccess).toBe(true);

      // P2 hygiene: Manyshot bows only, non-volley precision per hit, NaN-safe crit stacking
      expect(evaluateRaySpellAttackInheritance({ mode: "standard-ranged", isBow: false }).manyshotAllowed).toBe(false);
      expect(evaluateRaySpellAttackInheritance({ mode: "standard-ranged", numRays: 3, isVolley: false }).precisionApplications).toBe(3);
      expect(evaluateCriticalRangeStacking({ baseThreatMin: Number.NaN }).effectiveThreatMin).toBe(20);
      expect(evaluateManeuverBonuses({ maneuver: "trip", bab: 6, abilityMod: 3, weaponUsed: true, weaponEnhancement: 2 }).total).toBe(11);
    });

    it("synthesizes Drag, Feint, and Aid Another strikes cleanly in strike-factory and resolves them in action-resolver", () => {
      const strikes = buildUnifiedStrikes(
        {
          bab: 6,
          size: "tiny",
          abilityMods: { str: -1, dex: 4, con: 1, int: 0, wis: 1, cha: 3 },
          bluffTotal: 11,
          enabledManeuvers: ["drag", "feint", "aid-another", "trip"],
        },
        [],
      );
      const feint = strikes.find((s) => s.maneuverId === "feint")!;
      const aid = strikes.find((s) => s.maneuverId === "aid-another")!;
      const drag = strikes.find((s) => s.maneuverId === "drag")!;
      expect(feint.breakdown.attackTotal).toBe(11);
      expect(feint.maneuverMeta?.provokesAoo).toBe(false);
      expect(aid.maneuverMeta?.defenseKind).toBe("ac-10");
      // Tiny creature automatically uses Dex (+4) + Size (-2) + BAB (6) = +8 for Drag!
      expect(drag.breakdown.attackTotal).toBe(8);

      // Action resolver enforces Trip legless immunity & quadruped +4 CMD
      const leglessTrip = resolveAction({
        actionName: "Trip",
        attackKind: "maneuver",
        maneuverType: "trip",
        baseAttackBonus: 15,
        damageInstances: [],
        target: { tokenId: "t-snake", name: "Giant Snake", ac: 15, touchAc: 12, flatFootedAc: 13, cmd: 18, isLegless: true },
        rng: createSequenceRng([18]),
      });
      expect(leglessTrip.hitCount).toBe(0);

      const horseTrip = resolveAction({
        actionName: "Trip",
        attackKind: "maneuver",
        maneuverType: "trip",
        baseAttackBonus: 10,
        damageInstances: [],
        target: { tokenId: "t-horse", name: "Warhorse", ac: 15, touchAc: 12, flatFootedAc: 13, cmd: 18, isQuadruped: true },
        rng: createSequenceRng([10]), // 20 vs 18+4=22 -> miss!
      });
      expect(horseTrip.hitCount).toBe(0);
      expect(horseTrip.attacks[0]!.targetDefenseValue).toBe(22);
    });
  });

  /* ======================================================================== */
  /*  4. Tier-2 UMRs & AfflictionEngine (Wave 7A)                             */
  /* ======================================================================== */
  describe("4. Tier-2 UMRs & AfflictionEngine", () => {
    it("fixes Regeneration 1-round suppression, Fast Healing dual nonlethal, Swarm Tiny bludgeoning, and core UMRs", () => {
      // Regeneration suppresses 1 round only on turn-start tick (suppressedRoundsAfter === 0, never 2 turns!)
      const regen = evaluateRegenerationTick({
        currentHp: 20,
        maxHp: 50,
        conScore: 14,
        regenerationAmount: 5,
        suppressedBy: ["fire"],
        incomingDamageParts: [{ damageType: "fire", amount: 8 }],
        consumeCurrentTurnSuppression: true,
      });
      expect(regen.suppressed).toBe(true);
      expect(regen.suppressedRoundsAfter).toBe(0);

      // Fast Healing heals nonlethal even at full HP
      const fh = evaluateFastHealingTick({ currentHp: 40, maxHp: 40, conScore: 14, fastHealingAmount: 5, nonlethal: 12 });
      expect(fh.amountHealed).toBe(0);
      expect(fh.nonlethalHealed).toBe(5);
      expect(fh.nonlethalAfter).toBe(7);

      // Swarm Tiny takes 100% bludgeoning, 50% slashing/piercing; Concentration DC 20 + SL
      const tinySwarm = evaluateSwarmDefenses({ constituentSize: "tiny" })!;
      expect(getSwarmWeaponDamageMultiplier(tinySwarm, "bludgeoning")).toBe(1);
      expect(getSwarmWeaponDamageMultiplier(tinySwarm, "slashing")).toBe(0.5);
      expect(evaluateSwarmAttack({ hitDice: 6, conMod: 1, swarmDamageFormula: "2d6", spellLevel: 3 }).concentrationDc).toBe(23);

      // Pounce blocked by Staggered
      const pounceStag = evaluateMonsterSpecialAttack({ kind: "pounce", isCharging: true, isStaggered: true });
      expect(pounceStag?.kind === "pounce" && pounceStag.triggered).toBe(false);
      expect(pounceStag?.kind === "pounce" && pounceStag.blockedByStaggered).toBe(true);

      // Grab: free no-AoO, -20 limb-only avoids grappled condition, +4 maintain
      const grabLimb = evaluateMonsterSpecialAttack({
        kind: "grab",
        attackerSizeRank: SIZE_RANK_ORDER.lg,
        targetSizeRank: SIZE_RANK_ORDER.med,
        baseGrappleCmb: 20,
        useLimbOnly: true,
      });
      if (grabLimb?.kind === "grab") {
        expect(grabLimb.provokesAoo).toBe(false);
        expect(grabLimb.effectiveGrappleCmb).toBe(4); // 20 + 4 - 20
        expect(grabLimb.attackerGainsGrappledCondition).toBe(false);
        expect(grabLimb.maintainGrappleBonus).toBe(4);
      }

      // Rend same-target guard
      const rendDiffTargets = evaluateMonsterSpecialAttack({
        kind: "rend",
        qualifyingHitsThisTurn: 2,
        sameTarget: false,
        damageFormula: "2d6+9",
      });
      expect(rendDiffTargets?.kind === "rend" && rendDiffTargets.triggered).toBe(false);

      // Frightful Presence strict `<` HD cap: 10-HD PC vs 10-HD Dragon MUST be unaffected!
      const fpEqualHd = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 10,
        targetHd: 10,
        chaMod: 4,
        targetWillSaveRoll: 1,
      });
      expect(fpEqualHd?.kind === "frightful-presence" && fpEqualHd.hdEligible).toBe(false);
      expect(fpEqualHd?.kind === "frightful-presence" && fpEqualHd.eligible).toBe(false);

      // Energy Drain: cmbPenalty + attacker +5 temp HP per negative level
      const ed = evaluateMonsterSpecialAttack({
        kind: "energy-drain",
        monsterHd: 10,
        chaMod: 4,
        targetHd: 10,
        incomingNegativeLevels: 2,
      });
      if (ed?.kind === "energy-drain") {
        expect(ed.cmbPenalty).toBe(-2);
        expect(ed.attackerTempHpGained).toBe(10);
      }

      // New UMRs: Crush, Trip-on-hit, Rock Catching, Channel Resistance
      const crush = evaluateMonsterSpecialAttack({
        kind: "crush",
        hitDice: 16,
        conMod: 5,
        attackerSizeRank: SIZE_RANK_ORDER.huge,
        targetSizeRank: SIZE_RANK_ORDER.sm,
        targetReflexSaveRoll: 15,
      });
      expect(crush?.kind === "crush" && crush.eligible && crush.conditionApplied === "pinned").toBe(true);

      const tripHit = evaluateMonsterSpecialAttack({
        kind: "trip-on-hit",
        hitSucceeded: true,
        baseTripCmb: 12,
        targetCmd: 20,
        tripRoll: 10,
      });
      expect(tripHit?.kind === "trip-on-hit" && tripHit.provokesAoo === false && tripHit.noCounterTripOnFailBy10 === true && tripHit.conditionApplied === "prone").toBe(true);

      const rockCatch = evaluateMonsterSpecialAttack({
        kind: "rock-catching",
        rockSize: "medium",
        isMagicalRock: true,
        reflexSaveRoll: 22,
      });
      expect(rockCatch?.kind === "rock-catching" && rockCatch.reflexDc === 22 && rockCatch.caught === true).toBe(true);

      const chanRes = evaluateMonsterSpecialAttack({
        kind: "channel-resistance",
        resistanceBonus: 4,
        baseWillSave: 8,
        baseHitDice: 6,
      });
      expect(chanRes?.kind === "channel-resistance" && chanRes.effectiveWillSave === 12 && chanRes.effectiveHdVsUndeadControl === 10).toBe(true);
      expect(UMR_ORIGINAL_BOOK_VERIFIED).toBe(false);
    });

    it("runs AfflictionEngine (immediate save on onset expiry, poison +2 DC/+50% duration stacking, consecutive cures & turn-tick bundle)", () => {
      let state = createAfflictionState({
        id: "poison:black-lotus",
        name: "Black Lotus Extract",
        kind: "poison",
        baseDc: 20,
        onsetRounds: 2,
        frequencyRounds: 1,
        maxDurationRounds: 6,
        consecutiveCuresRequired: 2,
        effect: { abilityDamage: { con: 3 }, conditions: ["sickened"] },
      });

      // Poison dose stacking: +2 DC, +50% base duration (+3 rounds -> 9)
      state = applyAdditionalPoisonDose(state, 1);
      expect(state.doses).toBe(2);
      expect(state.currentDc).toBe(22);
      expect(state.remainingDurationRounds).toBe(9);

      // Round 1: onset 2 -> 1 (no save yet)
      const t1 = advanceAfflictionRound(state, 5);
      expect(t1.saveRequired).toBe(false);
      // Round 2: onset 1 -> 0 -> triggers FIRST save IMMEDIATELY (no off-by-one extra wait!)
      const t2 = advanceAfflictionRound(t1.state, 15);
      expect(t2.saveRequired).toBe(true);
      expect(t2.saved).toBe(false);
      expect(t2.appliedEffect?.abilityDamage?.con).toBe(3);
      expect(t2.appliedEffect?.conditions).toEqual(["sickened"]);

      // 2 consecutive successful saves cure the poison
      const t3 = advanceAfflictionRound(t2.state, 22);
      expect(t3.saved).toBe(true);
      expect(t3.curedThisTick).toBe(false);
      const t4 = advanceAfflictionRound(t3.state, 25);
      expect(t4.curedThisTick).toBe(true);
      expect(t4.state.active).toBe(false);

      // Undead immunity blocks poison cleanly
      const undeadTick = advanceAfflictionRound(state, 1, { creatureTypes: ["undead"] });
      expect(undeadTick.blockedByImmunity).toBe(true);

      // Turn-start UMR tick aggregator
      const bundle = evaluateTurnStartUmrTicks({
        fastHealing: { currentHp: 10, maxHp: 20, conScore: 14, fastHealingAmount: 5, nonlethal: 4 },
        breathWeapon: { kind: "breath-weapon", hitDice: 10, conMod: 4, rechargeRoundsRemaining: 3 },
      });
      expect(bundle.fastHealing?.hpAfter).toBe(15);
      expect(bundle.breathWeapon?.rechargeRoundsAfterTick).toBe(2);
    });
  });

  /* ======================================================================== */
  /*  5. Special Senses Concealment Bridge & Attack-Card Privacy (#56.W16.2)  */
  /* ======================================================================== */
  describe("5. Special Senses Concealment Bridge & Attack-Card Privacy Seal", () => {
    it("bridges Blindsight, Lifesense (living non-dead only), Smoke Vision, and Tremorsense elevation into resolveAction", () => {
      // Blinded attacker WITH 30-ft Blindsight negates invisibility & Mirror Image at 15 ft!
      const blindsightRes = resolveAction({
        actionName: "Claw",
        attackKind: "melee",
        baseAttackBonus: 15,
        attackerBlind: true,
        observerSenses: { blindsightFt: 30 },
        targetDistanceFt: 15,
        damageInstances: [{ label: "Claw", formula: "1d6+4", damageType: "slashing", category: "weapon-base" }],
        target: { tokenId: "t-wiz", name: "Invisible Wizard", ac: 15, touchAc: 12, flatFootedAc: 12, cmd: 15, invisible: true, mirrorImages: 4 },
        rng: createSequenceRng([12, 4]),
      });
      expect(blindsightRes.specialSensesResult?.visualConcealmentNegated).toBe(true);
      expect(blindsightRes.attacks[0]!.concealment).toBeNull();
      expect(blindsightRes.attacks[0]!.mirrorImage).toBeNull();
      expect(blindsightRes.hitCount).toBe(1);

      // Lifesense detects living creature, NEVER detects Undead or Dead corpses!
      const lifesenseUndead = evaluateSpecialSensesDetection({
        senses: { lifesenseFt: 60 },
        distanceFt: 20,
        target: { isInvisible: true, isUndead: true },
      });
      expect(lifesenseUndead.detected).toBe(false);
      const lifesenseDead = evaluateSpecialSensesDetection({
        senses: { lifesenseFt: 60 },
        distanceFt: 10,
        target: { inMundaneDarkness: true, isLiving: true, isDead: true },
      });
      expect(lifesenseDead.detected).toBe(false);

      // Smoke Vision pierces smoke concealment
      const smokeVis = evaluateSpecialSensesDetection({
        senses: { smokeVision: true },
        distanceFt: 15,
        target: { inSmoke: true },
      });
      expect(smokeVis.effectiveConcealmentPercent).toBe(0);
      expect(smokeVis.sensesTriggered).toContain("smoke-vision");

      // Tremorsense blocked when target or observer is airborne (elevation > 0)
      const tremorAir = evaluateSpecialSensesDetection({
        senses: { tremorsenseFt: 60, observerIsTouchingGround: false },
        distanceFt: 10,
        target: { inMundaneDarkness: true, isTouchingGround: true },
      });
      expect(tremorAir.detected).toBe(false);
    });

    it("seals attack-card privacy (#56.W16.2): redacts saveLabel, strips GM gmReplay & NPC rawDamage traits, omits player defense dice/targetOverrides", async () => {
      // 1. action-resolver: saveLabel hides exact DC when !showDefenseDetails
      const resWithSave = resolveAction({
        actionName: "Venomous Bite",
        attackKind: "melee",
        baseAttackBonus: 14,
        damageInstances: [{ label: "Bite", formula: "1d8+5", damageType: "piercing", category: "weapon-base" }],
        onHitConditions: [{ conditionId: "poisoned", label: "Wyvern Poison", save: { type: "fort", dc: 22 } }],
        target: { tokenId: "t-val", name: "Valeros", ac: 15, touchAc: 12, flatFootedAc: 12, cmd: 15 },
        gmPrivacyMode: true,
        rng: createSequenceRng([15, 6]),
      });
      const playerCard = buildAttackChatCardContext(resWithSave, { isGM: false });
      const gmCard = buildAttackChatCardContext(resWithSave, { isGM: true });
      expect(playerCard.conditions[0]!.saveLabel).toBe("FORT Save");
      expect(playerCard.conditions[0]!.saveLabel).not.toContain("22");
      expect(gmCard.conditions[0]!.saveLabel).toBe("FORT DC 22");

      // 2. Live bridge: GM-authored NPC attack omits gmReplay & redacts rawDamageInstancesByAttack;
      //    Player-authored attack omits targetOverrides & concealmentRolls/mirrorImageRoll/fortificationRoll!
      const createdMessages: Array<{ flags: Record<string, any> }> = [];
      const prevChat = (globalThis as any).ChatMessage;
      const prevRender = (globalThis as any).renderTemplate;
      const prevRoll = (globalThis as any).Roll;
      (globalThis as any).renderTemplate = async () => "<div>card</div>";
      (globalThis as any).ChatMessage = {
        getSpeaker: () => ({ alias: "Speaker" }),
        create: async (data: any) => {
          const msg = { id: `msg-${createdMessages.length + 1}`, ...data };
          createdMessages.push(msg);
          return msg;
        },
      };
      (globalThis as any).Roll = class {
        formula: string;
        total = 15;
        constructor(f: string) { this.formula = f; }
        async evaluate() { return this; }
      };

      try {
        const npcActor = {
          id: "npc-assassin",
          uuid: "Actor.npc-assassin",
          name: "Shadow Assassin",
          type: "npc",
          hasPlayerOwner: false,
          statuses: new Set(),
          system: {
            abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 12, mod: 1 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
            attributes: { bab: { total: 8 }, savingThrows: { fort: { base: 2 }, ref: { base: 6 }, will: { base: 2 } } },
            details: { level: { value: 8 } },
            traits: { size: "med" },
          },
          items: [],
        };
        const strike = {
          id: "strike:dagger",
          label: "+2 Keen Dagger",
          category: "melee",
          grip: "1h",
          attacks: [{ index: 0, bonus: 14, formattedBonus: "+14", kind: "primary", projectiles: 1 }],
          damageParts: [
            { label: "Base", formula: "1d4+4", damageTypes: ["piercing"], category: "weapon-base" },
            { label: "Sneak Attack", formula: "4d6", damageTypes: ["piercing"], category: "precision", isPrecision: true },
          ],
          drBypassTraits: ["magic", "adamantine"],
          isActualAdamantine: true,
          critThreatMin: 17,
          critMultiplier: 2,
          breakdown: { attackTotal: 14, attackModifiers: [], damageTotal: 4, damageModifiers: [], shadowed: [], shadowedThreatExpansions: [] },
        };
        const targetToken = {
          id: "tok-pc",
          name: "Valeros",
          document: { id: "tok-pc", name: "Valeros", uuid: "Token.tok-pc", disposition: 1, hidden: false },
          actor: {
            id: "act-pc",
            name: "Valeros",
            hasPlayerOwner: true,
            statuses: new Set(),
            system: {
              attributes: { ac: { normal: { total: 16 }, touch: { total: 12 }, flatFooted: { total: 14 } }, cmd: { total: 18 } },
              traits: { size: "med" },
            },
            items: [],
          },
        };
        const tactical = {
          targetToken,
          targetTokenId: "tok-pc",
          targetTokenUuid: "Token.tok-pc",
          inRange: true,
          distanceFt: 5,
          autoConcealmentPercent: 20,
        };

        // GM-authored NPC attack under gmPrivacyMode: true
        await executeStrikeAttackRoll({
          actor: npcActor,
          strike,
          mode: "single",
          tactical: tactical as never,
          isGM: true,
          gmPrivacyMode: true,
        });
        const gmFlags = createdMessages[0]!.flags["pf1-next"];
        expect(gmFlags.gmReplay).toBeUndefined();
        const raw0 = gmFlags.rawDamageInstancesByAttack["0"] ?? [];
        for (const inst of raw0) {
          expect(inst.traits).toBeUndefined();
          expect(inst.enhancementBonus).toBeUndefined();
          expect(inst.isPrecision).toBeUndefined();
        }

        // Player-authored attack under gmPrivacyMode: true
        const pcActor = { ...npcActor, id: "pc-hero", type: "character", hasPlayerOwner: true };
        await executeStrikeAttackRoll({
          actor: pcActor,
          strike,
          mode: "single",
          tactical: tactical as never,
          formState: { cover: "cover", concealmentPercent: 20, concealmentTouched: true },
          isGM: false,
          gmPrivacyMode: true,
        });
        const pcFlags = createdMessages[1]!.flags["pf1-next"];
        expect(pcFlags.gmReplay).toBeDefined();
        expect(pcFlags.gmReplay.targetOverrides).toBeUndefined();
        for (const rec of pcFlags.gmReplay.recordedAttacks ?? []) {
          expect(rec.concealmentRolls).toBeUndefined();
          expect(rec.mirrorImageRoll).toBeUndefined();
          expect(rec.fortificationRoll).toBeUndefined();
        }
      } finally {
        (globalThis as any).ChatMessage = prevChat;
        (globalThis as any).renderTemplate = prevRender;
        (globalThis as any).Roll = prevRoll;
      }
    });
  });
});
