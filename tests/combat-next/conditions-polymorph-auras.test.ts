import { describe, expect, it } from "vitest";

import {
  AuraManager,
  CANONICAL_AURA_TEMPLATES,
  createAntimagicField,
  createAntipaladinAuraOfCowardice,
  createBardicDirgeOfDoom,
  createBardicInspireCourage,
  createMagicCircleAgainstEvil,
  createPaladinAuraOfCourage,
  createPaladinAuraOfJustice,
  createPaladinAuraOfResolve,
  evaluateSpatialAuras,
  filterEffectsForAntimagic,
  measurePF1eDistanceFt,
  type AuraPowerType,
  type LineOfEffectBlocker,
  type SpatialAuraSource,
  type SpatialToken,
} from "../../module/combat-next/aura-manager";
import {
  BuffClockManager,
  computeDurationSeconds,
  formatShortDurationLabel,
} from "../../module/combat-next/buff-clock-manager";
import {
  PF1_CONDITION_IDS,
  PF1_NEXT_CONDITIONS,
  compileActiveConditionRules,
  escalateCondition,
  getConditionRules,
  resolveConditionId,
} from "../../module/combat-next/conditions-next";
import {
  POLYMORPH_FORM_CATALOG,
  PolymorphManager,
  checkWildShapeEligibility,
  type PolymorphActorBaseline,
} from "../../module/combat-next/polymorph-manager";
import { createRollContext } from "../../module/engine/predicate-evaluator";
import { SpecificityTier, createRuleCitation } from "../../module/engine/types";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  validateAura,
  validatePolymorphForm,
  validateRuleElement,
} from "../../module/rules/index";

/* ========================================================================== */
/*  1. 36 RAW Conditions & Upstream Bug Fixes                                 */
/* ========================================================================== */

describe("P2-3: PF1e-Next Conditions Engine (36 RAW Conditions)", () => {
  it("defines all 36 canonical PF1e conditions including fascinated and validates every Rule Element", () => {
    expect(PF1_CONDITION_IDS).toHaveLength(36);
    expect(Object.keys(PF1_NEXT_CONDITIONS)).toHaveLength(36);

    // Upstream pf1-core omitted fascinated completely
    expect(PF1_NEXT_CONDITIONS.fascinated).toBeDefined();
    expect(PF1_NEXT_CONDITIONS.fascinated.name).toBe("Fascinated");
    expect(getConditionRules("fascinated").length).toBeGreaterThan(0);

    for (const id of PF1_CONDITION_IDS) {
      const def = PF1_NEXT_CONDITIONS[id];
      expect(def.id).toBe(id);
      expect(def.citation.originalBookVerified).toBe(false);
      expect(def.rules.length).toBeGreaterThan(0);

      for (const rule of def.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `Rule ${rule.id ?? rule.key} in condition "${id}" failed: ${res.errors.join("; ")}`).toBe(true);
        expect(res.errors).toEqual([]);
      }
    }
  });

  it("fixes upstream pinned bug: denies Dex to AC/CMD and applies -4 AC/CMD WITHOUT zeroing Dex score or Reflex saves", () => {
    const compiled = compileActiveConditionRules(["pinned"]);

    expect(compiled.denyDexToAC).toBe(true);
    expect(compiled.effectiveDexZero).toBe(false);
    expect(compiled.immobile).toBe(true);
    expect(compiled.rollOptions.has("self:bound")).toBe(true);
    expect(compiled.rollOptions.has("self:immobile")).toBe(true);
    expect(compiled.rollOptions.has("self:lose-dex-to-ac")).toBe(true);

    // Verify zero rules target "dex" or "dexMod"
    const flatDexRules = compiled.rules.filter(
      (r) => r.key === "FlatModifier" && (Array.isArray(r.selector) ? r.selector.includes("dex") : r.selector === "dex"),
    );
    expect(flatDexRules).toHaveLength(0);

    // End-to-end verification through the 5-stage ActorPreparationPipeline
    const baseCtx = createRollContext();
    const unpinned = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "rogue-1",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: baseCtx,
      baseAbilities: { str: 12, dex: 18, con: 14, int: 10, wis: 12, cha: 10 },
      bab: 6,
      baseSaves: { fort: 2, ref: 5, will: 2 },
      loseDexToAC: false,
    });

    const pinned = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "rogue-1",
      rulesetVariant: "paizo_1pp",
      rules: compiled.rules,
      baseRollContext: baseCtx,
      baseAbilities: { str: 12, dex: 18, con: 14, int: 10, wis: 12, cha: 10 },
      bab: 6,
      baseSaves: { fort: 2, ref: 5, will: 2 },
      loseDexToAC: compiled.denyDexToAC,
    });

    // Dexterity score (+4 mod) and Reflex save MUST remain completely intact!
    expect(pinned.stage2.abilityTotals.dex).toBe(18);
    expect(pinned.stage2.abilityMods.dex).toBe(4);
    expect(pinned.stage4.derived.saves.ref).toBe(unpinned.stage4.derived.saves.ref);
    expect(pinned.stage4.derived.saves.ref).toBe(9); // base 5 + Dex 4

    // AC drops by Dex (+4) AND pinned penalty (-4) = -8 total (14 -> 6)
    expect(unpinned.stage4.derived.ac.normal).toBe(14);
    expect(pinned.stage4.derived.ac.normal).toBe(6);

    // CMD also drops by Dex (+4) AND pinned AC penalty (-4) (21 -> 13, fixing RE-006 & RE-015)
    expect(unpinned.stage4.derived.cmd.total).toBe(21); // 10 + 6 BAB + 1 Str + 4 Dex
    expect(pinned.stage4.derived.cmd.total).toBe(13); // 10 + 6 BAB + 1 Str + 0 Dex - 4 pinned
  });

  it("cleans up sleep/unconscious alias typo and couples helpless + prone cleanly", () => {
    expect(resolveConditionId("sleep")).toBe("unconscious");
    expect(resolveConditionId("sleeping")).toBe("unconscious");
    expect(resolveConditionId("asleep")).toBe("unconscious");
    expect(resolveConditionId("blind")).toBe("blinded");
    expect(resolveConditionId("deaf")).toBe("deafened");
    expect(resolveConditionId("flatFooted")).toBe("flat-footed");
    expect(resolveConditionId("energyDrain")).toBe("energy-drained");

    const compiled = compileActiveConditionRules(["sleep"]);
    expect(compiled.canonicalConditions).toEqual(["unconscious"]);
    expect(compiled.effectiveConditions).toContain("unconscious");
    expect(compiled.effectiveConditions).toContain("helpless");
    expect(compiled.effectiveConditions).toContain("prone");
    expect(compiled.denyDexToAC).toBe(true);
    expect(compiled.effectiveDexZero).toBe(true);
    expect(compiled.actionRestriction).toBe("none");
  });

  it("handles Fear track (shaken -> frightened -> panicked), Paladin Aura of Courage immunity, and Fatigue track escalations", () => {
    // Fear track progression
    const step1 = escalateCondition([], "shaken");
    expect(step1).toMatchObject({ applied: "shaken", reason: "applied", conditions: ["shaken"] });

    const step2 = escalateCondition(step1.conditions, "shaken");
    expect(step2).toMatchObject({
      applied: "frightened",
      escalatedFrom: "shaken",
      escalatedTo: "frightened",
      reason: "escalated",
      conditions: ["frightened"],
    });

    const step3 = escalateCondition(step2.conditions, "shaken");
    expect(step3).toMatchObject({
      applied: "panicked",
      escalatedFrom: "frightened",
      escalatedTo: "panicked",
      reason: "escalated",
      conditions: ["panicked"],
    });

    // Non-escalating fear (e.g. Demoralize / Dirge of Doom) stays at shaken
    const nonEsc = escalateCondition(["shaken"], "shaken", { allowFearEscalation: false });
    expect(nonEsc.conditions).toEqual(["shaken"]);
    expect(nonEsc.reason).toBe("already-active");

    // Paladin Aura of Courage blocks fear; Antipaladin Aura of Cowardice overrides fear immunity
    const blocked = escalateCondition([], "frightened", { hasPaladinAuraOfCourage: true });
    expect(blocked.blockedByImmunity).toBe(true);
    expect(blocked.conditions).toEqual([]);

    const stripped = escalateCondition([], "frightened", {
      hasPaladinAuraOfCourage: true,
      fearImmunitySuppressed: true,
    });
    expect(stripped.blockedByImmunity).toBe(false);
    expect(stripped.conditions).toEqual(["frightened"]);

    // Fatigue track: fatigued -> exhausted
    const fat1 = escalateCondition([], "fatigued");
    expect(fat1.conditions).toEqual(["fatigued"]);
    const fat2 = escalateCondition(fat1.conditions, "fatigued");
    expect(fat2).toMatchObject({
      applied: "exhausted",
      escalatedFrom: "fatigued",
      escalatedTo: "exhausted",
      reason: "escalated",
      conditions: ["exhausted"],
    });

    // Grapple track: pinned supersedes grappled cleanly (CRB p. 568)
    const pin = escalateCondition(["grappled"], "pinned");
    expect(pin.conditions).toEqual(["pinned"]);
    expect(pin.escalatedFrom).toBe("grappled");
    expect(pin.escalatedTo).toBe("pinned");
  });

  it("accurately encodes Blinded, Entangled, Grappled, Prone, Staggered, and Stunned mechanics", () => {
    const blinded = compileActiveConditionRules(["blinded"]);
    expect(blinded.denyDexToAC).toBe(true);
    expect(blinded.concealmentMissChance).toBe(50);
    expect(blinded.speedMultiplier).toBe(0.5);

    const entangled = compileActiveConditionRules(["entangled"]);
    expect(entangled.speedMultiplier).toBe(0.5);
    expect(entangled.blocksRunOrCharge).toBe(true);
    expect(entangled.concentrationRequirements[0]?.dcFormula).toBe("15 + @sl");

    const grappled = compileActiveConditionRules(["grappled"]);
    expect(grappled.immobile).toBe(true);
    expect(grappled.blocksTwoHandedActions).toBe(true);
    expect(grappled.concentrationRequirements[0]?.dcFormula).toBe("10 + @grappler.cmb + @sl");

    const staggered = compileActiveConditionRules(["staggered"]);
    expect(staggered.actionRestriction).toBe("single-move-or-standard");

    const stunned = compileActiveConditionRules(["stunned"]);
    expect(stunned.denyDexToAC).toBe(true);
    expect(stunned.dropsHeldItems).toBe(true);
    expect(stunned.actionRestriction).toBe("none");

    // Grappled Stage-5 check: -2 attack normally, exempt on grapple/escape maneuver!
    const grappledPrep = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "monk-1",
      rulesetVariant: "paizo_1pp",
      rules: grappled.rules,
      baseRollContext: createRollContext(),
      baseAbilities: { str: 14, dex: 16, con: 14, int: 10, wis: 14, cha: 10 },
      bab: 5,
    });
    expect(grappledPrep.stage2.abilityTotals.dex).toBe(12); // 16 - 4 grappled Dex penalty
    const normalAtk = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(grappledPrep, "attack", { options: [] });
    expect(normalAtk.modifiers.get("attack")).toBe(-2);
    const grappleCmb = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(grappledPrep, "cmb", {
      options: ["action:maneuver:grapple"],
    });
    expect(grappleCmb.modifiers.get("cmb") ?? 0).toBe(0);

    // Prone Stage-5 roll-time verification: -4 melee attack, -4 AC vs melee, +4 AC vs ranged
    const prone = compileActiveConditionRules(["prone"]);
    const prep = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "fighter-1",
      rulesetVariant: "paizo_1pp",
      rules: prone.rules,
      baseRollContext: createRollContext(),
      baseAbilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      bab: 5,
    });

    expect(prep.stage3.totals.get("melee-attack")).toBe(-4);
    const vsMelee = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(prep, "ac-normal", {
      options: ["attack:melee"],
    });
    expect(vsMelee.modifiers.get("ac-normal")).toBe(-4);
    const vsRanged = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(prep, "ac-normal", {
      options: ["attack:ranged"],
    });
    expect(vsRanged.modifiers.get("ac-normal")).toBe(4);
  });
});

/* ========================================================================== */
/*  2. Buff Clock Manager (Combat Rounds, World Time, Troll Regen & Bleed)    */
/* ========================================================================== */

describe("P2-3: BuffClockManager — Combat Rounds, World Time, Troll Regen & Bleed", () => {
  it("computes all 7 duration models and renders zero-clutter duration-ring labels", () => {
    expect(computeDurationSeconds({ kind: "round/level", casterLevel: 5 })).toBe(30);
    expect(computeDurationSeconds({ kind: "minute/level", casterLevel: 8 })).toBe(480);
    expect(computeDurationSeconds({ kind: "10 min/level", casterLevel: 3 })).toBe(1_800);
    expect(computeDurationSeconds({ kind: "hour/level", casterLevel: 3 })).toBe(10_800);
    expect(computeDurationSeconds({ kind: "fixed-rounds", rounds: 4 })).toBe(24);
    expect(computeDurationSeconds({ kind: "round/level", casterLevel: 5, multiplier: 2 })).toBe(60);
    expect(computeDurationSeconds({ kind: "concentration" })).toBeNull();
    expect(computeDurationSeconds({ kind: "permanent" })).toBeNull();

    expect(formatShortDurationLabel(24)).toBe("4r");
    expect(formatShortDurationLabel(480)).toBe("8m");
    expect(formatShortDurationLabel(10_800)).toBe("3h");
    expect(formatShortDurationLabel(null, { isConcentration: true })).toBe("C");
    expect(formatShortDurationLabel(null, { isPermanent: true })).toBe("∞");
  });

  it("expires buffs on caster turn start (not target turn end) and handles +10 min & Rest 8h world jumps", () => {
    const clock = new BuffClockManager({
      worldTimeSeconds: 0,
      inCombat: true,
      round: 1,
      initiativeOrder: ["cleric", "fighter", "troll"],
      activeTurnIndex: 0, // Cleric's turn in Round 1
    });

    // Cleric casts Haste (4 fixed rounds -> expires Cleric's turn start in Round 5)
    clock.addBuff({
      id: "haste",
      name: "Haste",
      casterId: "cleric",
      targetId: "fighter",
      duration: { kind: "fixed-rounds", rounds: 4 },
    });
    // Cleric casts Bless (minute/level CL 8 -> 8m)
    clock.addBuff({
      id: "bless",
      name: "Bless",
      casterId: "cleric",
      targetId: "fighter",
      duration: { kind: "minute/level", casterLevel: 8 },
    });
    // Cleric casts Barkskin (10 min/level CL 3 -> 30m)
    clock.addBuff({
      id: "barkskin",
      name: "Barkskin",
      casterId: "cleric",
      targetId: "fighter",
      duration: { kind: "10 min/level", casterLevel: 3 },
    });
    // Wizard (off-initiative / pre-combat) cast Mage Armor (hour/level CL 11 -> 11h)
    clock.addBuff({
      id: "mage-armor",
      name: "Mage Armor",
      casterId: "wizard",
      targetId: "fighter",
      duration: { kind: "hour/level", casterLevel: 11 },
    });
    // Cleric maintains Silent Image (concentration + 2 rounds linger)
    clock.addBuff({
      id: "silent-image",
      name: "Silent Image",
      casterId: "cleric",
      targetId: "cleric",
      duration: { kind: "concentration", concentrationPlusRounds: 2 },
    });
    // Permanent See Invisibility
    clock.addBuff({
      id: "see-invis",
      name: "See Invisibility (Permanent)",
      casterId: "wizard",
      targetId: "fighter",
      duration: { kind: "permanent" },
    });

    // Check initial clean ring metadata
    expect(clock.getDurationRing("haste")).toMatchObject({ shortLabel: "4r", fractionRemaining: 1 });
    expect(clock.getDurationRing("bless")).toMatchObject({ shortLabel: "8m", fractionRemaining: 1 });
    expect(clock.getDurationRing("mage-armor")).toMatchObject({ shortLabel: "11h", fractionRemaining: 1 });
    expect(clock.getDurationRing("silent-image")).toMatchObject({ shortLabel: "C", isConcentration: true });
    expect(clock.getDurationRing("see-invis")).toMatchObject({ shortLabel: "∞", isPermanent: true });

    // Advance to Fighter's turn (Round 1, idx 1): Fighter casts 1-round Shield of Faith on self
    clock.advanceCombatTurn();
    expect(clock.activeActorId).toBe("fighter");
    clock.addBuff({
      id: "fighter-1r",
      name: "Swift Guard",
      casterId: "fighter",
      targetId: "fighter",
      duration: { kind: "fixed-rounds", rounds: 1 },
    });

    // Advance to Troll (R1 idx 2) -> active
    clock.advanceCombatTurn();
    expect(clock.buffs.some((b) => b.id === "fighter-1r")).toBe(true);

    // Advance to Cleric (R2 idx 0): emits concentration prompt for Cleric; Fighter's buff MUST NOT expire yet!
    const clericR2 = clock.advanceCombatTurn();
    expect(clock.round).toBe(2);
    expect(clock.activeActorId).toBe("cleric");
    expect(clericR2.events.some((e) => e.kind === "concentration-prompt" && e.buffId === "silent-image")).toBe(true);
    expect(clock.buffs.some((b) => b.id === "fighter-1r")).toBe(true);

    // Advance to Fighter (R2 idx 1): Fighter's 1-round buff expires right at Fighter's turn start!
    const fighterR2 = clock.advanceCombatTurn();
    expect(fighterR2.expiredBuffs.map((b) => b.id)).toEqual(["fighter-1r"]);

    // Advance 3 full combat rounds -> reaches Round 5 -> Haste (4 rounds) expires!
    const r5 = clock.advanceCombatRound(3);
    expect(clock.round).toBe(5);
    expect(r5.expiredBuffs.some((b) => b.id === "haste")).toBe(true);
    expect(clock.buffs.some((b) => b.id === "bless")).toBe(true);

    // Exploration jump: +10 minutes -> Bless (8m) expires; Barkskin (30m -> ~20m left) survives!
    const plus10m = clock.advanceWorldTime({ minutes: 10 });
    expect(plus10m.expiredBuffs.map((b) => b.id)).toContain("bless");
    expect(clock.buffs.some((b) => b.id === "barkskin")).toBe(true);
    expect(clock.getDurationRing("barkskin")?.shortLabel).toBe("20m");

    // Rest 8 hours -> Barkskin expires, Silent Image concentration breaks, Mage Armor (11h -> 3h left!) & Permanent survive!
    const rest = clock.advanceWorldTime({ rest8h: true });
    const expiredIds = rest.expiredBuffs.map((b) => b.id);
    expect(expiredIds).toContain("barkskin");
    expect(expiredIds).toContain("silent-image");
    expect(rest.events.some((e) => e.kind === "buff-expired" && e.buffId === "silent-image" && e.reason === "rest-broke-concentration")).toBe(true);
    expect(rest.events.some((e) => e.kind === "rest-completed" && e.hoursRested === 8)).toBe(true);

    // Mage Armor still has ~2h 49m left -> "3h", Permanent still active ("∞")
    expect(clock.buffs.map((b) => b.id).sort()).toEqual(["mage-armor", "see-invis"]);
    expect(clock.getDurationRing("mage-armor")?.shortLabel).toBe("3h");
    expect(clock.getDurationRing("see-invis")?.shortLabel).toBe("∞");
  });

  it("handles Troll Regeneration suppression by fire/acid, Bleed ticks, Fast Healing, and Concentration linger rounds", () => {
    const clock = new BuffClockManager({
      worldTimeSeconds: 0,
      inCombat: true,
      round: 1,
      initiativeOrder: ["wizard", "troll", "fighter"],
      activeTurnIndex: 0,
      actors: [
        {
          actorId: "troll",
          name: "Cave Troll",
          hp: 30,
          maxHp: 63,
          conScore: 23,
          regeneration: { amount: 5, suppressedByDamageTypes: ["fire", "acid"] },
        },
        {
          actorId: "fighter",
          name: "Valeros",
          hp: 40,
          maxHp: 60,
          conScore: 14,
          bleed: { amount: 4 },
          fastHealing: 2,
        },
      ],
    });

    // Wizard casts Silent Image (concentration + 2 rounds) and drops concentration immediately -> lingers 2 rounds
    clock.addBuff({
      id: "illusion",
      name: "Silent Image",
      casterId: "wizard",
      targetId: "wizard",
      duration: { kind: "concentration", concentrationPlusRounds: 2 },
    });
    const dropped = clock.dropConcentration("illusion");
    expect(dropped.expiredBuffs).toHaveLength(0);
    expect(clock.getDurationRing("illusion")?.shortLabel).toBe("2r");

    // Round 1 -> Troll turn: NOT hit by fire/acid, regenerates 5 HP (30 -> 35)
    const trollR1 = clock.advanceCombatTurn();
    expect(trollR1.events).toContainEqual(expect.objectContaining({
      kind: "regeneration-tick",
      actorId: "troll",
      amountHealed: 5,
      hpBefore: 30,
      hpAfter: 35,
    }));
    expect(clock.getActor("troll")?.hp).toBe(35);

    // Round 1 -> Fighter turn: Fast Healing +2 (40 -> 42), then Bleed -4 (42 -> 38)
    const fighterR1 = clock.advanceCombatTurn();
    expect(fighterR1.events).toContainEqual(expect.objectContaining({ kind: "fast-healing-tick", amountHealed: 2 }));
    expect(fighterR1.events).toContainEqual(expect.objectContaining({ kind: "bleed-tick", damage: 4, hpAfter: 38 }));
    expect(clock.getActor("fighter")?.hp).toBe(38);

    // Round 2 -> Wizard turn: Wizard hits Troll with Scorching Ray (10 fire damage -> 25 HP & suppresses regen!)
    clock.advanceCombatTurn();
    clock.recordDamageTaken("troll", 10, "fire");
    expect(clock.getActor("troll")?.hp).toBe(25);

    // Round 2 -> Troll turn: Regeneration SUPPRESSED by fire! Stays at 25 HP!
    const trollR2 = clock.advanceCombatTurn();
    expect(trollR2.events).toContainEqual(expect.objectContaining({
      kind: "regeneration-suppressed",
      actorId: "troll",
      suppressedBy: "fire",
      hpBefore: 25,
      hpAfter: 25,
    }));
    expect(clock.getActor("troll")?.hp).toBe(25);

    // Magical healing stops Fighter's bleed before Round 2 turn
    clock.stopBleed("fighter");
    const fighterR2 = clock.advanceCombatTurn();
    expect(fighterR2.events.some((e) => e.kind === "bleed-tick")).toBe(false);
    expect(clock.getActor("fighter")?.hp).toBe(40); // 38 + 2 fast healing

    // Round 3 -> Wizard turn: Silent Image lingering 2 rounds expires now!
    const wizR3 = clock.advanceCombatTurn();
    expect(wizR3.expiredBuffs.map((b) => b.id)).toEqual(["illusion"]);

    // Round 3 -> Troll turn: No fire/acid since last turn -> Regeneration resumes (25 -> 30)!
    const trollR3 = clock.advanceCombatTurn();
    expect(trollR3.events).toContainEqual(expect.objectContaining({
      kind: "regeneration-tick",
      amountHealed: 5,
      hpBefore: 25,
      hpAfter: 30,
    }));

    // Fast Healing does NOT revive a dead actor (hp <= -conScore)
    clock.registerActor({
      actorId: "corpse",
      name: "Fallen Guard",
      hp: -14,
      maxHp: 30,
      conScore: 14,
      fastHealing: 5,
    });
    const deadClock = new BuffClockManager({
      inCombat: true,
      round: 1,
      initiativeOrder: ["corpse"],
      actors: [{ actorId: "corpse", name: "Fallen Guard", hp: -14, maxHp: 30, conScore: 14, fastHealing: 5 }],
    });
    const deadTick = deadClock.advanceCombatRound(1);
    expect(deadTick.events.some((e) => e.kind === "fast-healing-tick")).toBe(false);
    expect(deadClock.getActor("corpse")?.hp).toBe(-14);
  });
});

/* ========================================================================== */
/*  3. Polymorph Manager (Wild Shape Cave Druid, Melded Gear, Wild Armor)     */
/* ========================================================================== */

describe("P2-3: PolymorphManager — Catalog, Cave Druid Wild Shape, Gear Melding & Revert", () => {
  it("validates every form across Beast Shape I-IV, Elemental Body I-IV, Form of the Dragon I-III, Plant Shape I-III, Giant Form I-II", () => {
    const families = new Set(Object.values(POLYMORPH_FORM_CATALOG).map((e) => e.spellFamily));
    for (const required of [
      "beast-shape-1", "beast-shape-2", "beast-shape-3", "beast-shape-4",
      "elemental-body-1", "elemental-body-2", "elemental-body-3", "elemental-body-4",
      "form-of-the-dragon-1", "form-of-the-dragon-2", "form-of-the-dragon-3",
      "plant-shape-1", "plant-shape-2", "plant-shape-3",
      "giant-form-1", "giant-form-2",
    ] as const) {
      expect(families.has(required), `Missing polymorph spell family: ${required}`).toBe(true);
    }

    for (const entry of Object.values(POLYMORPH_FORM_CATALOG)) {
      expect(entry.citation.originalBookVerified).toBe(false);
      const valid = validatePolymorphForm(entry.rule);
      expect(valid.valid, `Form ${entry.id} failed validation: ${valid.errors.join("; ")}`).toBe(true);
    }
  });

  it("enforces Wild Shape progression including Cave Druid L6 delay and plant-form prohibition", () => {
    // Standard Druid unlocks Beast Shape I at L4 and Beast Shape II at L6
    expect(checkWildShapeEligibility({ druidLevel: 3, form: "beast-shape-1-wolf" }).eligible).toBe(false);
    expect(checkWildShapeEligibility({ druidLevel: 4, form: "beast-shape-1-wolf" }).eligible).toBe(true);
    expect(checkWildShapeEligibility({ druidLevel: 6, form: "beast-shape-2-tiger" }).eligible).toBe(true);

    // Cave Druid delays Wild Shape unlock to L6 (effective level = druidLevel - 2)
    const caveL5 = checkWildShapeEligibility({
      druidLevel: 5,
      archetype: "cave-druid",
      form: "beast-shape-1-wolf",
    });
    expect(caveL5.eligible).toBe(false);
    expect(caveL5.reason).toBe("cave-druid-wild-shape-delayed-to-level-6");

    // Cave Druid L6: effective level 4 -> Beast Shape I allowed, Beast Shape II needs L8, Plant forbidden
    const caveL6Wolf = checkWildShapeEligibility({
      druidLevel: 6,
      archetype: "cave-druid",
      form: "beast-shape-1-wolf",
    });
    expect(caveL6Wolf.eligible).toBe(true);
    expect(caveL6Wolf.effectiveWildShapeLevel).toBe(4);

    const caveL6Tiger = checkWildShapeEligibility({
      druidLevel: 6,
      archetype: "cave-druid",
      form: "beast-shape-2-tiger",
    });
    expect(caveL6Tiger.eligible).toBe(false);
    expect(caveL6Tiger.requiredDruidLevel).toBe(8);

    const caveL10Plant = checkWildShapeEligibility({
      druidLevel: 10,
      archetype: "cave-druid",
      form: "plant-shape-1-yellow-musk-creeper",
    });
    expect(caveL10Plant.eligible).toBe(false);
    expect(caveL10Plant.reason).toBe("cave-druid-cannot-assume-plant-form");

    // Cave Druid L8: effective level 6 -> Beast Shape II Dire Tiger is legal!
    const caveL8Tiger = checkWildShapeEligibility({
      druidLevel: 8,
      archetype: "cave-druid",
      form: "beast-shape-2-tiger",
    });
    expect(caveL8Tiger.eligible).toBe(true);
    expect(caveL8Tiger.effectiveWildShapeLevel).toBe(6);
  });

  it("Cave Druid Beast Shape II Tiger: melds Full Plate, keeps Wild Dragonhide Plate & Cloak of Resistance, blocks Enlarge Person double-stack, and reverts losslessly", () => {
    const baseRegularArmor: PolymorphActorBaseline = {
      actorId: "cave-druid-1",
      name: "Dorgath (Cave Druid 8)",
      baseSize: "med",
      bab: 6,
      abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 18, cha: 8 },
      reachFt: 5,
      speeds: { land: 20 },
      senses: { darkvision: 60 },
      gear: [
        {
          id: "full_plate",
          name: "+1 Dragonhide Full Plate",
          slot: "armor",
          activationMode: "constant",
          armorBonus: 9,
          enhancementBonus: 1,
          armorCheckPenalty: -5,
        },
        {
          id: "cloak_res",
          name: "Cloak of Resistance +3",
          slot: "shoulders",
          activationMode: "constant",
        },
        {
          id: "boots_speed",
          name: "Boots of Speed",
          slot: "feet",
          activationMode: "activated",
        },
      ],
      bonusEntries: [
        {
          id: "cloak_res",
          target: "all-saves",
          value: 3,
          bonusType: "resistance",
          sourceTag: "item:cloak_res",
          sourceLabel: "Cloak of Resistance +3",
        },
      ],
    };

    const mgr = new PolymorphManager(baseRegularArmor);
    const preSnapshot = mgr.state;
    expect(preSnapshot.effectiveSize).toBe("med");
    expect(preSnapshot.abilities.str).toBe(16);
    expect(preSnapshot.acBonusTotal).toBe(10); // +9 Full Plate +1 enhancement
    expect(preSnapshot.saveBonuses.will).toBe(3);

    // Block L5 Cave Druid attempt cleanly
    const rejected = mgr.applyForm("beast-shape-2-tiger", {
      wildShape: { druidLevel: 5, archetype: "cave-druid" },
    });
    expect(rejected.applied).toBe(false);
    expect(mgr.isPolymorphed).toBe(false);

    // Apply Beast Shape II Tiger as Level 8 Cave Druid
    const applied = mgr.applyForm("beast-shape-2-tiger", {
      wildShape: { druidLevel: 8, archetype: "cave-druid" },
    });
    expect(applied.applied).toBe(true);
    expect(mgr.isPolymorphed).toBe(true);

    // Full Plate & Boots of Speed are melded and suppressed; Cloak of Resistance +3 stays active!
    expect(mgr.state.evaluation.suppressedItemIds.has("full_plate")).toBe(true);
    expect(mgr.state.evaluation.suppressedItemIds.has("boots_speed")).toBe(true);
    expect(mgr.state.evaluation.retainedItemIds.has("cloak_res")).toBe(true);
    expect(mgr.state.saveBonuses).toEqual({ fort: 3, ref: 3, will: 3 });

    // Tiger stats: Large (-1 AC/atk), Str 16+4=20 (+5), Dex 12-2=10 (+0), +4 Natural Armor (no Full Plate!)
    expect(mgr.state.effectiveSize).toBe("lg");
    expect(mgr.state.abilities.str).toBe(20);
    expect(mgr.state.abilities.dex).toBe(10);
    expect(mgr.state.acBonusTotal).toBe(3); // +4 NA - 1 Large size (Full Plate +10 melded!)

    // Synthesized natural attacks: Bite 2d6+5 (+10 = 6 BAB + 5 Str - 1 Large), 2 Claws 2d4+5 (+10)
    expect(mgr.state.naturalAttacks).toHaveLength(2);
    expect(mgr.state.naturalAttacks[0]).toMatchObject({
      name: "Bite",
      count: 1,
      attackBonus: 10,
      damageFormula: "2d6+5",
    });
    expect(mgr.state.naturalAttacks[1]).toMatchObject({
      name: "Claw",
      count: 2,
      attackBonus: 10,
      damageFormula: "2d4+5",
    });

    // Casting Enlarge Person while polymorphed MUST NOT double-stack size or Strength!
    mgr.applySizeSpell("enlarge-person");
    expect(mgr.state.effectiveSize).toBe("lg"); // Still Large, NOT Huge!
    expect(mgr.state.abilities.str).toBe(20); // Still 20 (+4 Tiger), NOT 22!
    expect(mgr.state.evaluation.suppressedSizeEffectIds.has("spell:enlarge-person")).toBe(true);

    // Strong Jaw (effective size increase) DOES legally stack alongside Polymorph!
    mgr.applySizeSpell("strong-jaw");
    expect(mgr.state.evaluation.suppressedSizeEffectIds.has("spell:strong-jaw")).toBe(false);
    expect(mgr.state.evaluation.effectiveWeaponSizeSteps).toBe(2);
    expect(mgr.state.evaluation.totalEffectiveSizeIncreaseSteps).toBe(3);

    // Single-Polymorph Law: swapping directly to Elemental Body I replaces Tiger without losing original baseline
    const swap = mgr.applyForm("elemental-body-1-air", {
      wildShape: { druidLevel: 8, archetype: "cave-druid" },
    });
    expect(swap.applied).toBe(true);
    expect(mgr.state.activeFormId).toBe("elemental-body-1-air");
    expect(mgr.state.suppressedForms).toHaveLength(1);
    expect(mgr.state.effectiveSize).toBe("sm");

    // Clean baseline without Enlarge Person -> 1-click Revert Form restores exact original state losslessly
    const cleanMgr = new PolymorphManager(baseRegularArmor);
    cleanMgr.applyForm("beast-shape-2-tiger", { wildShape: { druidLevel: 8, archetype: "cave-druid" } });
    const reverted = cleanMgr.revertForm();
    expect(reverted.polymorphActive).toBe(false);
    expect(reverted.effectiveSize).toBe("med");
    expect(reverted.abilities).toEqual(baseRegularArmor.abilities);
    expect(reverted.acBonusTotal).toBe(10); // Full Plate +10 fully restored!
    expect(reverted.speeds).toEqual({ land: 20 });
    expect(reverted.naturalAttacks).toHaveLength(0);
    expect(reverted.evaluation.meldedItemIds.size).toBe(0);

    // Compare against Wild Dragonhide Full Plate: retains +10 armor AC while melded with ZERO ACP!
    const wildMgr = new PolymorphManager({
      ...baseRegularArmor,
      gear: [
        {
          id: "wild_plate",
          name: "+1 Wild Dragonhide Full Plate",
          slot: "armor",
          activationMode: "constant",
          hasWildEnchant: true,
          armorBonus: 9,
          enhancementBonus: 1,
          armorCheckPenalty: -5,
        },
        baseRegularArmor.gear[1]!,
      ],
    });
    wildMgr.applyForm("beast-shape-2-tiger", { wildShape: { druidLevel: 8, archetype: "cave-druid" } });
    expect(wildMgr.state.evaluation.retainedWildArmorIds.has("wild_plate")).toBe(true);
    const wildStatus = wildMgr.state.evaluation.gearStatuses.find((g) => g.itemId === "wild_plate");
    expect(wildStatus?.melded).toBe(true);
    expect(wildStatus?.armorAcRetained).toBe(true);
    // Wild armor preserves ACP/ASF/speed penalties while melded (FeatSchedule.lean:215; CRB p. 463).
    expect(wildStatus?.armorCheckPenaltyApplies).toBe(true);
    expect(wildStatus?.effectiveArmorCheckPenalty).toBe(-5);
    // AC bonus total = +9 armor +1 enh +4 NA -1 Large = +13!
    expect(wildMgr.state.acBonusTotal).toBe(13);
    expect(wildMgr.state.saveBonuses.will).toBe(3);

    // Humanoid Giant Form resizes and retains worn armor instead of melding
    const giantMgr = new PolymorphManager(baseRegularArmor);
    giantMgr.applyForm("giant-form-1-fire-giant");
    expect(giantMgr.state.evaluation.meldedItemIds.size).toBe(0);
    expect(giantMgr.state.acBonusTotal).toBe(13); // +9 armor +1 enh +4 NA -1 Large

    // Non-polymorph size spells apply cleanly when un-polymorphed and suppress when polymorphed
    const sizeMgr = new PolymorphManager(baseRegularArmor);
    sizeMgr.applySizeSpell("reduce-person");
    expect(sizeMgr.state.effectiveSize).toBe("sm");
    expect(sizeMgr.state.abilities.str).toBe(14); // 16 - 2 Reduce Person
    expect(sizeMgr.state.abilities.dex).toBe(14); // 12 + 2 Reduce Person

    sizeMgr.applyForm("beast-shape-2-tiger");
    expect(sizeMgr.state.effectiveSize).toBe("lg");
    expect(sizeMgr.state.abilities.str).toBe(20); // 16 + 4 Tiger (Reduce Person suppressed!)
    expect(sizeMgr.state.abilities.dex).toBe(10); // 12 - 2 Tiger (Reduce Person suppressed!)
    expect(sizeMgr.state.evaluation.suppressedSizeEffectIds.has("spell:reduce-person")).toBe(true);
  });
});

/* ========================================================================== */
/*  4. Spatial Aura Manager (1-2-1-2 Distance, LoE, AMF & Enter/Exit Symmetry)*/
/* ========================================================================== */

describe("P2-3: AuraManager — 1-2-1-2 Diagonal Distance, LoE, Canonical Auras, AMF & Symmetry", () => {
  it("validates all 8 canonical AuraRule templates recursively", () => {
    expect(CANONICAL_AURA_TEMPLATES).toHaveLength(8);
    for (const rule of CANONICAL_AURA_TEMPLATES) {
      expect(validateAura(rule).valid).toBe(true);
      const deep = validateRuleElement(rule);
      expect(deep.valid, `Aura ${rule.slug} failed: ${deep.errors.join("; ")}`).toBe(true);
    }
  });

  it("computes exact PF1e 2D and 3D 1-2-1-2 alternating diagonal distances", () => {
    const origin = { x: 0, y: 0, elevationFt: 0 };
    expect(measurePF1eDistanceFt(origin, { x: 0, y: 0 })).toBe(0);
    expect(measurePF1eDistanceFt(origin, { x: 1, y: 0 })).toBe(5);
    expect(measurePF1eDistanceFt(origin, { x: 2, y: 0 })).toBe(10);
    // 1-2-1-2 diagonals: 1 diag = 5ft, 2 diags = 15ft, 3 diags = 20ft, 4 diags = 30ft
    expect(measurePF1eDistanceFt(origin, { x: 1, y: 1 })).toBe(5);
    expect(measurePF1eDistanceFt(origin, { x: 2, y: 2 })).toBe(15);
    expect(measurePF1eDistanceFt(origin, { x: 3, y: 3 })).toBe(20);
    expect(measurePF1eDistanceFt(origin, { x: 4, y: 4 })).toBe(30);
    // Knight's move (2 straight + 1 diag) = 10 ft
    expect(measurePF1eDistanceFt(origin, { x: 2, y: 1 })).toBe(10);
    // 3D elevation checks
    expect(measurePF1eDistanceFt(origin, { x: 0, y: 0, elevationFt: 15 })).toBe(15);
    expect(measurePF1eDistanceFt(origin, { x: 1, y: 1, elevationFt: 5 })).toBe(10);
    expect(measurePF1eDistanceFt(origin, { x: 2, y: 0, elevationFt: 10 })).toBe(15);
  });

  it("propagates Paladin/Antipaladin/Bard/Magic Circle auras with 1-2-1-2 radius & Line-of-Effect wall blocking", () => {
    const tokens: SpatialToken[] = [
      { id: "paladin", name: "Seelah", x: 0, y: 0, disposition: "friendly" },
      { id: "ally-close", name: "Valeros", x: 2, y: 0, disposition: "friendly" }, // 10 ft orthogonal -> IN
      { id: "ally-diag2", name: "Ezren", x: 2, y: 2, disposition: "friendly" }, // 2 diags = 15 ft -> OUT of 10 ft!
      { id: "ally-walled", name: "Merisiel", x: -1, y: 0, disposition: "friendly" }, // 5 ft, behind wall -> BLOCKED!
      { id: "antipaladin", name: "Blight Knight", x: 1, y: 1, disposition: "hostile" }, // 1 diag = 5 ft -> IN!
      { id: "bard", name: "Lem", x: 0, y: 2, disposition: "friendly" }, // 10 ft
    ];

    const wall: LineOfEffectBlocker = {
      id: "stone-wall-west",
      x1: 0,
      y1: -2,
      x2: 0,
      y2: 2,
    };

    const auras: SpatialAuraSource[] = [
      createPaladinAuraOfCourage("paladin"),
      createPaladinAuraOfResolve("paladin"),
      createPaladinAuraOfJustice("paladin", { paladinChaMod: 4, paladinLevel: 11 }),
      createAntipaladinAuraOfCowardice("antipaladin"),
      createBardicInspireCourage("bard", 2),
      createBardicDirgeOfDoom("bard"),
      createMagicCircleAgainstEvil("paladin"),
    ];

    const result = evaluateSpatialAuras(tokens, auras, 5, { blockers: [wall] });

    // Ally at 10 ft orthogonal receives Paladin auras + Bard Inspire Courage + Magic Circle
    const closeSlugs = result.byTokenId["ally-close"]!.activeAuras.map((a) => a.slug);
    expect(closeSlugs).toContain("paladin-aura-of-courage");
    expect(closeSlugs).toContain("paladin-aura-of-resolve");
    expect(closeSlugs).toContain("paladin-aura-of-justice");
    expect(closeSlugs).toContain("bard-inspire-courage");
    expect(closeSlugs).toContain("magic-circle-against-evil");

    // Ally at 2 diagonals (15 ft) is OUTSIDE 10 ft Paladin auras, but INSIDE 30 ft Bard Inspire Courage!
    const diag2Slugs = result.byTokenId["ally-diag2"]!.activeAuras.map((a) => a.slug);
    expect(diag2Slugs).not.toContain("paladin-aura-of-courage");
    expect(diag2Slugs).not.toContain("magic-circle-against-evil");
    expect(diag2Slugs).toContain("bard-inspire-courage");

    // Ally behind solid stone wall is blocked from Paladin's auras by Line of Effect!
    const walled = result.byTokenId["ally-walled"]!;
    expect(walled.activeAuras.some((a) => a.slug === "paladin-aura-of-courage")).toBe(false);
    expect(walled.blockedByLineOfEffect.some((b) => b.slug === "paladin-aura-of-courage" && b.blockerId === "stone-wall-west")).toBe(true);

    // Antipaladin Aura of Cowardice (5 ft away) strips Paladin's fear immunity!
    const paladinState = result.byTokenId["paladin"]!;
    expect(paladinState.grantedImmunities).toContain("fear");
    expect(paladinState.strippedImmunities).toContain("fear");
    expect(paladinState.effectiveImmunities).not.toContain("fear");
    expect(paladinState.effectiveImmunities).toContain("charm"); // Aura of Resolve still active!

    // Bard's Dirge of Doom makes hostile Antipaladin shaken
    const antiState = result.byTokenId["antipaladin"]!;
    expect(antiState.appliedConditions).toContain("shaken");
  });

  it("Antimagic Field suppresses Su/Sp/spell/magic-item auras and bonuses while preserving Ex and mundane abilities", () => {
    const tokens: SpatialToken[] = [
      { id: "wizard", name: "Archmage", x: 0, y: 0, disposition: "friendly" },
      { id: "paladin", name: "Seelah", x: 1, y: 0, disposition: "friendly" }, // 5 ft -> INSIDE AMF
      { id: "marshal", name: "Tactician", x: 0, y: 1, disposition: "friendly" }, // 5 ft -> INSIDE AMF
      { id: "outside-ally", name: "Ranger", x: 4, y: 0, disposition: "friendly" }, // 20 ft -> OUTSIDE AMF
    ];

    // Extraordinary (Ex) tactical aura: must NOT be suppressed by Antimagic Field!
    const exTacticsAura: SpatialAuraSource = {
      id: "aura:ex-tactics:marshal",
      emitterTokenId: "marshal",
      powerType: "Ex",
      rule: {
        key: "Aura",
        id: "aura:ex-tactics:marshal",
        label: "Banner of Tactical Discipline (Ex)",
        sourceTag: "class:cavalier:banner",
        specificityTier: SpecificityTier.CLASS_FEATURE,
        slug: "cavalier-banner-ex",
        radiusFt: 30,
        shape: "emanation",
        affects: "self-and-allies",
        requiresLineOfEffect: true,
        suppressesMagic: false,
        citation: createRuleCitation("Advanced Player's Guide", { page: 33 }),
        effects: [
          {
            inlineRules: [
              {
                key: "FlatModifier",
                id: "aura:ex-tactics:charge-atk",
                label: "Banner (+1 Morale on Charge Attacks)",
                sourceTag: "class:cavalier:banner",
                selector: "attack",
                value: 1,
                bonusType: "morale",
                predicate: ["action:charge"],
                deferred: true,
                citation: createRuleCitation("Advanced Player's Guide", { page: 33 }),
              },
            ],
          },
        ],
      },
    };

    const auras: SpatialAuraSource[] = [
      createAntimagicField("wizard"),
      createPaladinAuraOfCourage("paladin"),
      createMagicCircleAgainstEvil("wizard"),
      exTacticsAura,
    ];

    const evalRes = evaluateSpatialAuras(tokens, auras, 5);

    // Tokens inside 10 ft AMF have magical auras (Su + spell) suppressed, but Ex aura stays ACTIVE!
    const paladin = evalRes.byTokenId["paladin"]!;
    expect(paladin.inAntimagicField).toBe(true);
    expect(paladin.suppressedAuras.map((s) => s.slug)).toContain("paladin-aura-of-courage");
    expect(paladin.suppressedAuras.map((s) => s.slug)).toContain("magic-circle-against-evil");
    expect(paladin.activeAuras.map((a) => a.slug)).toContain("cavalier-banner-ex");
    expect(paladin.activeAuras.map((a) => a.slug)).not.toContain("paladin-aura-of-courage");

    // Outside ally is NOT in AMF and still receives Ex aura
    const outside = evalRes.byTokenId["outside-ally"]!;
    expect(outside.inAntimagicField).toBe(false);
    expect(outside.activeAuras.map((a) => a.slug)).toContain("cavalier-banner-ex");

    // Effect-level AMF filter suppresses Su/Sp/spell/magic-item while keeping Ex & mundane intact
    const actorEffects: Array<{ id: string; powerType: AuraPowerType }> = [
      { id: "weapon-training", powerType: "Ex" },
      { id: "masterwork-sword", powerType: "mundane" },
      { id: "paladin-smite", powerType: "Su" },
      { id: "gnome-sla", powerType: "Sp" },
      { id: "haste-spell", powerType: "spell" },
      { id: "cloak-of-resistance", powerType: "magic-item" },
    ];
    const filtered = filterEffectsForAntimagic(actorEffects, paladin.inAntimagicField);
    expect(filtered.active.map((e) => e.id)).toEqual(["weapon-training", "masterwork-sword"]);
    expect(filtered.suppressed.map((e) => e.id)).toEqual([
      "paladin-smite",
      "gnome-sla",
      "haste-spell",
      "cloak-of-resistance",
    ]);
  });

  it("guarantees exact enter/exit symmetry when tokens move into and back out of aura radii", () => {
    const manager = new AuraManager();
    const paladin: SpatialToken = { id: "paladin", name: "Seelah", x: 0, y: 0, disposition: "friendly" };
    const auras: SpatialAuraSource[] = [
      createPaladinAuraOfCourage("paladin"),
      createMagicCircleAgainstEvil("paladin"),
    ];

    // Step 1: Ally starts OUTSIDE at (4, 0) = 20 ft
    const outsideStep = manager.sync(
      [paladin, { id: "ally", name: "Valeros", x: 4, y: 0, disposition: "friendly" }],
      auras,
    );
    const baselineAlly = outsideStep.evaluation.byTokenId["ally"]!;
    expect(baselineAlly.activeAuras).toHaveLength(0);
    expect(baselineAlly.activeRules).toHaveLength(0);

    // Step 2: Ally moves INSIDE to (1, 1) = 5 ft (1 diagonal)
    const enterStep = manager.sync(
      [paladin, { id: "ally", name: "Valeros", x: 1, y: 1, disposition: "friendly" }],
      auras,
    );
    const enteredIds = enterStep.diffs["ally"]!.enteredAuraIds;
    expect(enteredIds).toHaveLength(2);
    expect(enterStep.diffs["ally"]!.exitedAuraIds).toHaveLength(0);
    expect(enterStep.evaluation.byTokenId["ally"]!.activeAuras).toHaveLength(2);
    expect(enterStep.evaluation.byTokenId["ally"]!.activeRules.length).toBeGreaterThan(0);

    // Step 3: Ally moves BACK OUTSIDE to (2, 2) = 15 ft (2 diagonals under PF1e 1-2-1-2!)
    const exitStep = manager.sync(
      [paladin, { id: "ally", name: "Valeros", x: 2, y: 2, disposition: "friendly" }],
      auras,
    );
    expect(exitStep.diffs["ally"]!.enteredAuraIds).toHaveLength(0);
    expect([...exitStep.diffs["ally"]!.exitedAuraIds].sort()).toEqual([...enteredIds].sort());

    // Exact 100% restoration to pre-entry state (zero residual rules/conditions/auras)
    expect(exitStep.evaluation.byTokenId["ally"]).toEqual(baselineAlly);

    // 3D wall-height LoE clearance: 10 ft wall blocks ground tokens at 0 ft but NOT flyers at 20 ft
    const lowWall: LineOfEffectBlocker = {
      id: "low-wall-10ft",
      x1: 1,
      y1: -2,
      x2: 1,
      y2: 2,
      minElevationFt: 0,
      maxElevationFt: 10,
    };
    const res3d = evaluateSpatialAuras(
      [
        { id: "pal-fly", name: "Flying Paladin", x: 0, y: 0, elevationFt: 20, disposition: "friendly" },
        { id: "ally-fly", name: "Flying Ally", x: 1, y: 0, elevationFt: 20, disposition: "friendly" },
        { id: "ally-ground", name: "Ground Ally", x: 1, y: 0, elevationFt: 0, disposition: "friendly" },
      ],
      [createPaladinAuraOfCourage("pal-fly", { radiusFt: 30 })],
      5,
      { blockers: [lowWall] },
    );
    expect(res3d.byTokenId["ally-fly"]!.activeAuras.some((a) => a.slug === "paladin-aura-of-courage")).toBe(true);
    // Ray from z=20 at x=0.5 to z=0 at x=1.5 crosses wall x=1.0 at z=10 (<= maxElevationFt 10) -> blocked!
    expect(res3d.byTokenId["ally-ground"]!.activeAuras).toHaveLength(0);
    expect(res3d.byTokenId["ally-ground"]!.blockedByLineOfEffect[0]?.blockerId).toBe("low-wall-10ft");
  });
});
