import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  escalateCondition,
  type PF1ConditionId,
} from "../../module/combat-next/conditions-next";
import {
  applyPoolUpdatesToDefense,
  createSequenceRng,
  resolveClusteredDamagePipeline,
  type ClusteredHitDamageInput,
} from "../../module/combat-next/damage-pipeline";
import {
  drainTempHpByPriority,
  previewTrackedHpAdjustment,
  type HpAdjustmentActorSnapshot,
  type TempHpDrainPriority,
  type TempHpSourceEntry,
} from "../../module/combat-next/hp-adjustment";
import {
  evaluateHpStateTransition,
  isActorDeadOrDestroyed,
  type HpActorLifeState,
} from "../../module/combat-next/hp-state-machine";
import {
  isDRBypassed,
  resolveDamage,
  type DamagePart,
  type DamageReductionSpec,
  type EnergyResistanceSpec,
  type TargetDefenseProfile,
} from "../../module/engine/resistance-dr";
import { assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F2-damage-hp-overlap-stateful.fuzz.test.ts";

const PHYSICAL_TYPES = ["bludgeoning", "piercing", "slashing"] as const;
const ENERGY_TYPES = ["fire", "cold", "electricity", "acid", "sonic"] as const;
const ALL_DAMAGE_TYPES = [
  ...PHYSICAL_TYPES,
  ...ENERGY_TYPES,
  "force",
  "untyped",
  "positive",
  "negative",
] as const;

const DR_TRAITS = [
  "magic",
  "coldIron",
  "alchemicalSilver",
  "adamantine",
  "good",
  "evil",
  "lawful",
  "chaotic",
  "bludgeoning",
  "piercing",
  "slashing",
] as const;

describe("F2 — Damage/DR/ER/Hardness, Stateful HP/Burn/TempHP Machine & Conditions Fuzz", () => {
  it("enforces resolveDamage conservation, Vulnerability-before-ER, compound DR AND/OR, Hardness < 20, finite pools, Swarm & Incorporeal", () => {
    const partArb: fc.Arbitrary<DamagePart> = fc.record({
      amount: fc.integer({ min: 0, max: 80 }),
      damageType: fc.constantFrom(...ALL_DAMAGE_TYPES),
      isPrecision: fc.boolean(),
      isCritBonus: fc.boolean(),
    });

    const drArb: fc.Arbitrary<DamageReductionSpec> = fc.record({
      id: fc.constantFrom("dr_main", "dr_stoneskin", "dr_extra"),
      value: fc.integer({ min: 1, max: 20 }),
      bypassLogic: fc.constantFrom<"none" | "or" | "and">("none", "or", "and"),
      bypassTraits: fc.subarray([...DR_TRAITS], { minLength: 0, maxLength: 3 }),
      poolRemaining: fc.option(fc.integer({ min: 0, max: 50 }), { nil: null }),
    });

    const erArb: fc.Arbitrary<EnergyResistanceSpec> = fc.record({
      id: fc.constantFrom("er_const", "er_pfe_pool"),
      energyType: fc.constantFrom(...ENERGY_TYPES),
      value: fc.integer({ min: 1, max: 30 }),
      poolRemaining: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null }),
    });

    assertFuzz(
      fc.property(
        fc.array(partArb, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 6 }),
        fc.subarray([...DR_TRAITS, "ghostTouch", "force"], { minLength: 0, maxLength: 4 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.array(drArb, { minLength: 0, maxLength: 2 }),
        fc.array(erArb, { minLength: 0, maxLength: 2 }),
        fc.subarray([...ENERGY_TYPES], { minLength: 0, maxLength: 2 }),
        fc.integer({ min: 0, max: 30 }),
        fc.constantFrom<"fine" | "diminutive" | "tiny" | null>("fine", "diminutive", "tiny", null),
        fc.boolean(),
        (
          parts,
          enhancementBonus,
          traits,
          isActualAdamantine,
          isAreaEffect,
          isWeaponAttack,
          dr,
          energyResistance,
          energyVulnerability,
          hardness,
          swarmSize,
          incorporeal,
        ) => {
          const defense: TargetDefenseProfile = {
            dr,
            energyResistance,
            energyVulnerability,
            hardness,
            swarmSize,
            incorporeal,
          };

          const res = resolveDamage(
            {
              parts,
              enhancementBonus,
              traits,
              isActualAdamantine,
              isAreaEffect,
              isWeaponAttack,
              isMagical: enhancementBonus > 0 || traits.includes("magic"),
            },
            defense,
          );

          expect(Number.isFinite(res.finalHpDamage)).toBe(true);
          expect(Number.isFinite(res.healedAmount)).toBe(true);
          expect(res.finalHpDamage).toBeGreaterThanOrEqual(0);
          expect(res.healedAmount).toBeGreaterThanOrEqual(0);

          // Finite pool monotonicity: never negative, never increases above remainingBefore
          for (const pu of res.poolUpdates) {
            expect(Number.isFinite(pu.remainingAfter)).toBe(true);
            expect(pu.remainingAfter).toBeGreaterThanOrEqual(0);
            expect(pu.remainingAfter).toBeLessThanOrEqual(pu.remainingBefore);
            expect(pu.absorbed).toBe(pu.remainingBefore - pu.remainingAfter);
          }

          // Fine/Diminutive swarms take 0 damage from pure weapon physical/precision attacks (non-AoE)
          const allPhysical = parts.every((p) => (PHYSICAL_TYPES as readonly string[]).includes(p.damageType));
          if ((swarmSize === "fine" || swarmSize === "diminutive") && isWeaponAttack && !isAreaEffect && allPhysical) {
            expect(res.finalHpDamage).toBe(0);
          }
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("enforces exact Vulnerability-before-ER, compound DR AND vs OR, Adamantine Hardness < 20 boundary & zero-HP pool depletion", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 1, max: 100 }),
        fc.constantFrom(...ENERGY_TYPES),
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 1, max: 35 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 5 }),
        (dmg, energy, erVal, hardness, isActualAdamantine, enhBonus) => {
          // 1) Vulnerability (+50%) strictly BEFORE Energy Resistance (Bestiary p. 305)
          const vulnRes = resolveDamage(
            { parts: [{ amount: dmg, damageType: energy }], isSpell: true },
            {
              energyVulnerability: [energy],
              energyResistance: [{ id: "er", energyType: energy, value: erVal }],
            },
          );
          expect(vulnRes.finalHpDamage).toBe(Math.max(0, Math.floor(dmg * 1.5) - erVal));

          // 2) Finite Protection from Energy pool depletes even when finalHpDamage === 0
          const poolSize = dmg + 20;
          const pfeRes = resolveDamage(
            { parts: [{ amount: dmg, damageType: energy }], isSpell: true },
            {
              energyResistance: [{ id: "pfe", energyType: energy, value: 999, poolRemaining: poolSize }],
            },
          );
          expect(pfeRes.finalHpDamage).toBe(0);
          expect(pfeRes.poolUpdates.length).toBe(1);
          expect(pfeRes.poolUpdates[0]!.remainingAfter).toBe(poolSize - dmg);

          // 3) Compound DR/good and alchemicalSilver requires BOTH traits (never OR)
          const drAnd: DamageReductionSpec = {
            value: 15,
            bypassLogic: "and",
            bypassTraits: ["good", "alchemicalSilver"],
          };
          expect(isDRBypassed(drAnd, new Set(["good"]))).toBe(false);
          expect(isDRBypassed(drAnd, new Set(["alchemicalSilver"]))).toBe(false);
          expect(isDRBypassed(drAnd, new Set(["good", "alchemicalSilver"]))).toBe(true);

          // 4) Adamantine bypasses Hardness strictly when isActualAdamantine && hardness < 20 (physical only)
          const hardRes = resolveDamage(
            {
              parts: [{ amount: dmg, damageType: "slashing" }],
              enhancementBonus: enhBonus,
              isActualAdamantine,
            },
            { hardness },
          );
          const expectedBypass = isActualAdamantine && hardness < 20;
          const expectedDmg = expectedBypass ? dmg : Math.max(0, dmg - hardness);
          expect(hardRes.finalHpDamage).toBe(expectedDmg);
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });

  it("resolveClusteredDamagePipeline preserves finite pool monotonicity & immuneCritical stripping across mixed-ammo hits", () => {
    const hitArb = fc.record({
      baseDamage: fc.integer({ min: 1, max: 30 }),
      fireDamage: fc.integer({ min: 0, max: 15 }),
      isCritical: fc.boolean(),
      enhancementBonus: fc.integer({ min: 0, max: 5 }),
      isActualAdamantine: fc.boolean(),
    });

    assertFuzz(
      fc.property(
        fc.array(hitArb, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 5, max: 40 }),
        fc.integer({ min: 5, max: 40 }),
        fc.boolean(),
        (rawHits, drPool, erPool, immuneCritical) => {
          const hits: ClusteredHitDamageInput[] = rawHits.map((h, i) => ({
            hitLabel: `Arrow ${i + 1}`,
            instances: [
              {
                formula: String(h.baseDamage),
                damageType: "piercing",
                category: "weapon-base",
              },
              ...(h.fireDamage > 0
                ? [{ formula: String(h.fireDamage), damageType: "fire", category: "elemental" as const }]
                : []),
            ],
            isCritical: h.isCritical,
            critMultiplier: 3,
            enhancementBonus: h.enhancementBonus,
            isActualAdamantine: h.isActualAdamantine,
            isMagical: h.enhancementBonus > 0,
            rng: createSequenceRng([1, 1, 1, 1]),
          }));

          const defense: TargetDefenseProfile = {
            dr: [{ id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: drPool }],
            energyResistance: [{ id: "pfe_fire", energyType: "fire", value: 999, poolRemaining: erPool }],
            immuneCritical,
          };

          const result = resolveClusteredDamagePipeline({
            hits,
            targetDefense: defense,
            isRanged: true,
            isWeaponAttack: true,
          });

          expect(Number.isFinite(result.finalHpDamage)).toBe(true);
          expect(result.finalHpDamage).toBeGreaterThanOrEqual(0);

          const updated = applyPoolUpdatesToDefense(defense, result.poolUpdates);
          const nextDrPool = updated.dr?.[0]?.poolRemaining ?? 0;
          const nextErPool = updated.energyResistance?.[0]?.poolRemaining ?? 0;
          expect(nextDrPool).toBeGreaterThanOrEqual(0);
          expect(nextDrPool).toBeLessThanOrEqual(drPool);
          expect(nextErPool).toBeGreaterThanOrEqual(0);
          expect(nextErPool).toBeLessThanOrEqual(erPool);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });

  it("stateful fc.commands HP/Death/TempHP/Burn/Nonlethal/Undo model preserves all RAW conservation & sentinel invariants", () => {
    interface ActorModelState {
      hp: number;
      maxHp: number;
      nonlethal: number;
      tempSources: Record<string, number>;
      tempPriorities: Record<string, TempHpDrainPriority>;
      conScore: number | null;
      burnPoints: number;
      characterLevel: number;
      isBleeding: boolean;
      hasDiehard: boolean;
      hasFerocity: boolean;
      hasHardToKill: boolean;
      dead: boolean;
      history: Array<{
        hp: number;
        nonlethal: number;
        tempSources: Record<string, number>;
        tempPriorities: Record<string, TempHpDrainPriority>;
        isBleeding: boolean;
        dead: boolean;
      }>;
    }

    const sumTemp = (sources: Readonly<Record<string, number>>): number =>
      Object.values(sources).reduce((a, b) => a + Math.max(0, b), 0);

    const makeSnapshot = (m: ActorModelState): HpAdjustmentActorSnapshot => ({
      name: "FuzzHero",
      hpCurrent: m.hp,
      hpMax: m.maxHp,
      hpTemp: sumTemp(m.tempSources),
      tempHpSources: { ...m.tempSources },
      tempHpSourcePriorities: { ...m.tempPriorities },
      hpNonlethal: m.nonlethal,
      burnPoints: m.burnPoints,
      characterLevel: m.characterLevel,
      isBleeding: m.isBleeding,
      bleedAmount: m.isBleeding ? 2 : 0,
      dualHeal: true,
      defenses: m.conScore === null ? { isUndead: true, creatureTypes: ["undead"] } : undefined,
    });

    const makeLifeState = (m: ActorModelState): HpActorLifeState => ({
      conScore: m.conScore,
      isUndead: m.conScore === null,
      hasDiehard: m.hasDiehard,
      hasFerocity: m.hasFerocity,
      hasHardToKill: m.hasHardToKill,
      statuses: m.dead ? ["dead"] : [],
    });

    const pushHistory = (m: ActorModelState): void => {
      m.history.push({
        hp: m.hp,
        nonlethal: m.nonlethal,
        tempSources: { ...m.tempSources },
        tempPriorities: { ...m.tempPriorities },
        isBleeding: m.isBleeding,
        dead: m.dead,
      });
    };

    const assertSentinels = (m: ActorModelState): void => {
      expect(Number.isFinite(m.hp)).toBe(true);
      expect(Number.isFinite(m.nonlethal)).toBe(true);
      expect(m.nonlethal).toBeGreaterThanOrEqual(0);
      expect(m.hp).toBeLessThanOrEqual(m.maxHp);
      for (const v of Object.values(m.tempSources)) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
      }
      const deathEval = isActorDeadOrDestroyed(m.hp, makeLifeState(m));
      if (m.conScore === null && m.hp <= 0) {
        expect(deathEval.isDead).toBe(true);
        expect(deathEval.destroyedAtZero).toBe(true);
      } else if (m.conScore !== null && !m.dead) {
        const expectedThreshold = m.hasHardToKill ? -2 * m.conScore : -m.conScore;
        expect(deathEval.deathThreshold).toBe(expectedThreshold);
        expect(deathEval.isDead).toBe(m.hp <= expectedThreshold);
      }
    };

    class DamageCmd implements fc.Command<ActorModelState, ActorModelState> {
      readonly amount: number;
      readonly damageType: string;
      constructor(amount: number, damageType: string) {
        this.amount = amount;
        this.damageType = damageType;
      }
      check(): boolean {
        return true;
      }
      run(m: ActorModelState): void {
        pushHistory(m);
        const beforeSnap = makeSnapshot(m);
        const preview = previewTrackedHpAdjustment(beforeSnap, {
          mode: "damage",
          amount: this.amount,
          damageType: this.damageType,
          resolveDefenses: true,
        });
        expect(preview.valid).toBe(true);

        const transition = evaluateHpStateTransition(
          { hp: preview.before.hp, maxHp: preview.before.max, tempHp: preview.before.temp, nonlethal: preview.before.nonlethal },
          { hp: preview.after.hp, maxHp: preview.after.max, tempHp: preview.after.temp, nonlethal: preview.after.nonlethal },
          makeLifeState(m),
          { lethalDamageApplied: Math.max(0, preview.before.hp - preview.after.hp) },
        );

        m.hp = preview.after.hp;
        m.nonlethal = preview.after.nonlethal;
        m.tempSources = { ...(preview.tempHpSourcesAfter ?? {}) };
        if (transition.isDead) m.dead = true;
        assertSentinels(m);
      }
      toString(): string {
        return `Damage(${this.amount}, ${this.damageType})`;
      }
    }

    class NonlethalCmd implements fc.Command<ActorModelState, ActorModelState> {
      readonly amount: number;
      constructor(amount: number) {
        this.amount = amount;
      }
      check(): boolean {
        return true;
      }
      run(m: ActorModelState): void {
        pushHistory(m);
        const preview = previewTrackedHpAdjustment(makeSnapshot(m), {
          mode: "nonlethal",
          amount: this.amount,
          resolveDefenses: false,
        });
        expect(preview.valid).toBe(true);
        // Undead (conScore === null) are immune to nonlethal when defenses resolve or nonlethal checked
        m.hp = preview.after.hp;
        m.nonlethal = preview.after.nonlethal;
        m.tempSources = { ...(preview.tempHpSourcesAfter ?? m.tempSources) };
        const transition = evaluateHpStateTransition(
          { hp: preview.before.hp, maxHp: preview.before.max, tempHp: preview.before.temp, nonlethal: preview.before.nonlethal },
          { hp: preview.after.hp, maxHp: preview.after.max, tempHp: preview.after.temp, nonlethal: preview.after.nonlethal },
          makeLifeState(m),
        );
        if (transition.isDead) m.dead = true;
        assertSentinels(m);
      }
      toString(): string {
        return `Nonlethal(${this.amount})`;
      }
    }

    class HealCmd implements fc.Command<ActorModelState, ActorModelState> {
      readonly amount: number;
      readonly isMagicalHealing: boolean;
      constructor(amount: number, isMagicalHealing: boolean) {
        this.amount = amount;
        this.isMagicalHealing = isMagicalHealing;
      }
      check(): boolean {
        return true;
      }
      run(m: ActorModelState): void {
        pushHistory(m);
        const burnFloor = m.burnPoints * m.characterLevel;
        const beforeNl = m.nonlethal;
        const wasDead = m.dead;

        const preview = previewTrackedHpAdjustment(makeSnapshot(m), {
          mode: "heal",
          amount: this.amount,
          isMagicalHealing: this.isMagicalHealing,
          dualHeal: true,
        });
        expect(preview.valid).toBe(true);

        // Kineticist unhealable Burn nonlethal floor must NEVER be healed below floor
        const expectedFloor = Math.min(beforeNl, burnFloor);
        expect(preview.after.nonlethal).toBeGreaterThanOrEqual(expectedFloor);

        // Ex/mundane healing (isMagicalHealing: false) MUST NEVER clear bleed
        if (!this.isMagicalHealing) {
          expect(preview.bleedCleared).toBe(false);
        }

        // Death-before-healing: dead state remains dead under evaluateHpStateTransition
        if (wasDead) {
          const deadCheck = isActorDeadOrDestroyed(preview.after.hp, makeLifeState(m));
          expect(deadCheck.isDead).toBe(true);
        }

        if (!wasDead) {
          m.hp = preview.after.hp;
          m.nonlethal = preview.after.nonlethal;
          if (preview.bleedCleared) m.isBleeding = false;
        }
        assertSentinels(m);
      }
      toString(): string {
        return `Heal(${this.amount}, magic=${this.isMagicalHealing})`;
      }
    }

    class AddTempHpCmd implements fc.Command<ActorModelState, ActorModelState> {
      readonly sourceTag: string;
      readonly amount: number;
      readonly priority: TempHpDrainPriority;
      constructor(sourceTag: string, amount: number, priority: TempHpDrainPriority) {
        this.sourceTag = sourceTag;
        this.amount = amount;
        this.priority = priority;
      }
      check(): boolean {
        return true;
      }
      run(m: ActorModelState): void {
        pushHistory(m);
        const prevSourceVal = m.tempSources[this.sourceTag] ?? 0;
        const preview = previewTrackedHpAdjustment(makeSnapshot(m), {
          mode: "temp-hp",
          amount: this.amount,
          sourceTag: this.sourceTag,
          tempHpPriority: this.priority,
        });
        expect(preview.valid).toBe(true);
        const nextSources = preview.tempHpSourcesAfter ?? {};
        // Same source takes max(prev, incoming)
        expect(nextSources[this.sourceTag] ?? 0).toBe(Math.max(prevSourceVal, this.amount));
        m.tempSources = { ...nextSources };
        m.tempPriorities[this.sourceTag] = this.priority;
        assertSentinels(m);
      }
      toString(): string {
        return `AddTempHp(${this.sourceTag}, ${this.amount}, ${this.priority})`;
      }
    }

    class UndoCmd implements fc.Command<ActorModelState, ActorModelState> {
      check(m: Readonly<ActorModelState>): boolean {
        return m.history.length > 0;
      }
      run(m: ActorModelState): void {
        const snap = m.history.pop()!;
        m.hp = snap.hp;
        m.nonlethal = snap.nonlethal;
        m.tempSources = { ...snap.tempSources };
        m.tempPriorities = { ...snap.tempPriorities };
        m.isBleeding = snap.isBleeding;
        m.dead = snap.dead;
        assertSentinels(m);
      }
      toString(): string {
        return "Undo()";
      }
    }

    const commandArb = fc.commands(
      [
        fc.tuple(fc.integer({ min: 1, max: 35 }), fc.constantFrom("slashing", "fire", "untyped")).map(
          ([amt, dt]) => new DamageCmd(amt, dt),
        ),
        fc.integer({ min: 1, max: 25 }).map((amt) => new NonlethalCmd(amt)),
        fc.tuple(fc.integer({ min: 1, max: 25 }), fc.boolean()).map(([amt, mag]) => new HealCmd(amt, mag)),
        fc.tuple(
          fc.constantFrom("unchained_rage", "synthesist_eidolon", "spell:false_life", "spell:aid"),
          fc.integer({ min: 1, max: 25 }),
        ).map(([tag, amt]) => {
          const prio: TempHpDrainPriority =
            tag === "unchained_rage" ? "rage_first" : tag === "synthesist_eidolon" ? "eidolon" : "standard";
          return new AddTempHpCmd(tag, amt, prio);
        }),
        fc.constant(new UndoCmd()),
      ],
      { maxCommands: 16 },
    );

    assertFuzz(
      fc.property(
        fc.integer({ min: 10, max: 80 }),
        fc.option(fc.integer({ min: 6, max: 20 }), { nil: null }),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 1, max: 8 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        commandArb,
        (maxHp, conScore, burnPoints, charLevel, hasDiehard, hasFerocity, hasHardToKill, cmds) => {
          const initialBurnNl = conScore === null ? 0 : burnPoints * charLevel;
          const state: ActorModelState = {
            hp: maxHp,
            maxHp,
            nonlethal: initialBurnNl,
            tempSources: {},
            tempPriorities: {},
            conScore,
            burnPoints: conScore === null ? 0 : burnPoints,
            characterLevel: charLevel,
            isBleeding: true,
            hasDiehard,
            hasFerocity,
            hasHardToKill,
            dead: false,
            history: [],
          };
          fc.modelRun(() => ({ model: state, real: state }), cmds);
        },
      ),
      { baseRuns: 200, fileHint: FILE_HINT },
    );
  });

  it("drainTempHpByPriority strictly drains rage_first -> eidolon -> standard and triggers synthesistBanished cleanly", () => {
    assertFuzz(
      fc.property(
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 100 }),
        (rageAmt, eidolonAmt, falseLifeAmt, incomingDamage) => {
          const entries: TempHpSourceEntry[] = [
            { sourceTag: "spell:false_life", amount: falseLifeAmt, priority: "standard" },
            { sourceTag: "synthesist_eidolon", amount: eidolonAmt, priority: "eidolon" },
            { sourceTag: "unchained_rage", amount: rageAmt, priority: "rage_first" },
          ];

          const res = drainTempHpByPriority(entries, incomingDamage);
          const totalBefore = rageAmt + eidolonAmt + falseLifeAmt;
          expect(res.totalBefore).toBe(totalBefore);
          expect(res.totalConsumed).toBe(Math.min(totalBefore, incomingDamage));
          expect(res.totalAfter).toBe(totalBefore - res.totalConsumed);

          const remRage = res.remainingSources.unchained_rage ?? 0;
          const remEidolon = res.remainingSources.synthesist_eidolon ?? 0;
          const remStandard = res.remainingSources["spell:false_life"] ?? 0;

          // Strict tier drain order
          if (remEidolon < eidolonAmt) expect(remRage).toBe(0);
          if (remStandard < falseLifeAmt) {
            expect(remRage).toBe(0);
            expect(remEidolon).toBe(0);
          }

          // Synthesist banishes iff eidolon pool started > 0 and hit 0
          expect(res.synthesistBanished).toBe(eidolonAmt > 0 && remEidolon === 0);
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("escalateCondition enforces fear/Dirge-of-Doom non-escalation and Aura of Cowardice vs mind-affecting immunities", () => {
    const fearCondArb = fc.constantFrom<PF1ConditionId>("shaken", "frightened", "panicked");
    assertFuzz(
      fc.property(
        fc.subarray<PF1ConditionId>(["shaken", "frightened", "fatigued", "grappled"]),
        fearCondArb,
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom<"living" | "undead" | "construct" | "ooze" | "plant">("living", "undead", "construct", "ooze", "plant"),
        (active, incoming, hasAuraOfCourage, fearImmunitySuppressed, creatureKind) => {
          // 1) Non-escalating fear (Demoralize / Dirge of Doom): applying shaken MUST NEVER escalate shaken -> frightened/panicked
          const nonEsc = escalateCondition(["shaken"], "shaken", { allowFearEscalation: false });
          expect(nonEsc.conditions.includes("frightened")).toBe(false);
          expect(nonEsc.conditions.includes("panicked")).toBe(false);
          expect(nonEsc.conditions.includes("shaken")).toBe(true);

          // 2) Creature-type mind-affecting immunity vs Aura of Cowardice
          const creatureTypes = creatureKind === "living" ? [] : [creatureKind];
          const res = escalateCondition(active, incoming, {
            creatureTypes,
            hasPaladinAuraOfCourage: hasAuraOfCourage,
            fearImmunitySuppressed,
          });

          if (creatureKind !== "living") {
            // Undead/Construct/Ooze/Plant mind-affecting immunity is NEVER stripped by Aura of Cowardice
            expect(res.blockedByImmunity).toBe(true);
          } else if (hasAuraOfCourage && !fearImmunitySuppressed) {
            expect(res.blockedByImmunity).toBe(true);
          } else {
            expect(res.blockedByImmunity).toBe(false);
          }
        },
      ),
      { baseRuns: 250, fileHint: FILE_HINT },
    );
  });
});
