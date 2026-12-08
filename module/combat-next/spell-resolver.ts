/**
 * Pure-TypeScript PF1e Target-Aware Spell, AoE, Shadow Magic, and Concentration Resolver.
 *
 * Zero Foundry VTT globals — executes purely in the domain layer with deterministic
 * injectable RNG for headless Vitest testing and interactive chat-card resolution.
 *
 * Enforced PF1e RAW invariants (original_book_verified: false):
 * - Disposition filtering (`hostile` | `friendly` | `all`) and Selective Spell exclusions.
 * - Per-target Spell Resistance (`1d20 + CL + spBonus >= SR`), skipped when `sr === false`,
 *   when target has no SR, or when a willing target lowers SR (CRB p. 214: CL checks do not
 *   auto-fail on natural 1 or auto-succeed on natural 20).
 * - Per-target Saving Throws (Fort/Ref/Will; natural 1 always fails, natural 20 always passes)
 *   wired directly into `module/engine/resistance-dr.ts` for Evasion, Improved Evasion,
 *   Stalwart, Mettle, Improved Mettle, Energy Resistance, Immunity, +50% Vulnerability, DR,
 *   Incorporeal halving, and Hardness.
 * - Shadow Magic disbelief & reality scaling wired directly into `module/engine/shadow-disbelief.ts`
 *   (20%/40%/60%/80%/100% reality on disbelieved foes; 100% reality on willing allies).
 * - Exact PF1e Concentration DC formulas fixing RE-010/RE-017:
 *   Injury `10 + damage + SL`, Defensive `15 + 2*SL`, Grappled `10 + enemyCMB + SL`,
 *   Vigorous Motion `10 + SL`, Violent Motion `15 + SL`, Entangled `15 + SL` (CRB p. 206).
 * - Progressive-disclosure chat-card view model with GM Privacy Mode (never leaks exact
 *   NPC save bonuses, SR values, or NPC spell DCs to players).
 */

import {
  resolveDamage,
  type DamagePart,
  type DamageResolutionResult,
  type SaveResolutionContext,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import {
  computeShadowDC,
  effectiveRealityFraction,
  evaluateShadowCast,
  type ShadowCastResult,
  type ShadowSpellKey,
} from "../engine/shadow-disbelief";
import { createRuleCitation, type RuleCitation, type SaveKey } from "../engine/types";

// ============================================================================
// Deterministic Injectable RNG
// ============================================================================

export interface SpellRng {
  /** Returns an integer in [1, sides]. */
  rollDie(sides: number): number;
}

export type SpellRngInput = SpellRng | (() => number);

/**
 * Deterministic sequence roller for unit tests and replay verification.
 */
export function createSequenceRng(rolls: readonly number[]): SpellRng {
  let index = 0;
  return {
    rollDie(sides: number): number {
      if (index >= rolls.length) {
        throw new Error(
          `Deterministic RNG sequence exhausted after ${rolls.length} roll(s) (requested d${sides}).`,
        );
      }
      const value = Math.trunc(rolls[index]!);
      index += 1;
      if (value < 1 || value > sides) {
        throw new Error(`Rolled value ${value} is out of bounds for d${sides}.`);
      }
      return value;
    },
  };
}

/**
 * Deterministic Mulberry32 PRNG for reproducible simulation runs.
 */
export function createSeededRng(seed: number): SpellRng {
  let state = seed >>> 0;
  return {
    rollDie(sides: number): number {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return Math.floor(u * sides) + 1;
    },
  };
}

function normalizeRng(rng?: SpellRngInput): SpellRng {
  if (!rng) {
    return {
      rollDie(sides: number): number {
        return Math.floor(Math.random() * sides) + 1;
      },
    };
  }
  if (typeof rng === "function") {
    return {
      rollDie(sides: number): number {
        const u = Math.max(0, Math.min(0.999999999999, rng()));
        return Math.floor(u * sides) + 1;
      },
    };
  }
  return rng;
}

// ============================================================================
// Target, Disposition, and Spell Specifications
// ============================================================================

export type TargetDisposition = "hostile" | "friendly" | "neutral";
export type TargetFilterMode = "hostile" | "friendly" | "all";

/**
 * Normalizes symbolic or Foundry numeric token dispositions (-1, 0, 1).
 */
export function normalizeDisposition(
  raw: TargetDisposition | -1 | 0 | 1,
): TargetDisposition {
  if (raw === -1 || raw === "hostile") return "hostile";
  if (raw === 1 || raw === "friendly") return "friendly";
  return "neutral";
}

export interface TargetSaves {
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
}

export interface SpellTargetInput {
  readonly id: string;
  readonly name: string;
  readonly disposition: TargetDisposition | -1 | 0 | 1;
  readonly saves: TargetSaves;
  /** Spell Resistance value (0 or omitted means no SR). */
  readonly sr?: number;
  /** True for NPCs/monsters (triggers GM Privacy redaction for player viewers). Defaults to hostile !== false. */
  readonly isNpc?: boolean;
  /** True for willing targets (auto-forgoes harmless saves and receives 100% reality on Shadow Magic). */
  readonly willing?: boolean;
  /** True when target voluntarily lowers Spell Resistance (standard action in PF1e). */
  readonly lowersSr?: boolean;
  /** Target defensive profile wired into ResistanceDRResolver. */
  readonly defenses?: TargetDefenseProfile;
  /** Optional pre-rolled d20 values for interactive table play or targeted overrides. */
  readonly preRolled?: {
    readonly sr?: number;
    readonly disbelief?: number;
    readonly save?: number;
    readonly persistentSave?: number;
  };
}

export interface SpellSaveSpec {
  readonly type: SaveKey;
  readonly dc: number;
  readonly effect: "none" | "half" | "partial" | "negates";
  /** Multiplier on passed save when `effect === "partial"` (defaults to 0.5). */
  readonly partialMultiplier?: number;
  /** Harmless spells allow willing targets to automatically forego the save. */
  readonly harmless?: boolean;
  /** Persistent Spell metamagic forces targets who pass to roll a second save. */
  readonly persistent?: boolean;
}

export interface SpellConditionSpec {
  readonly conditionId: string;
  readonly label?: string;
  readonly applyOn: "always" | "fail" | "pass" | "sr-overcome";
  readonly duration?: string;
}

export interface ShadowMagicSpellConfig {
  readonly spellKey: ShadowSpellKey;
  readonly solidShadows?: boolean;
  readonly disbeliefDc?: number;
  readonly casterStatMod?: number;
  readonly spellFocusBonus?: number;
  readonly extraDcBonus?: number;
  readonly mimickedSpellLevel?: number;
  readonly metamagicReducer?: number;
  readonly metamagicRod?: boolean;
  /**
   * For non-damaging mimicked effects, disbelievers roll a d100 reality check
   * (<= effectiveReality * 100) per CRB p. 340.
   */
  readonly rollNonDamagingRealityCheck?: boolean;
}

export interface SpellCasterInput {
  readonly id?: string;
  readonly name: string;
  readonly casterLevel: number;
  /** Combined Spell Penetration / Greater Spell Penetration / racial CL bonus vs SR. */
  readonly spellPenetrationBonus?: number;
  /** True if the caster is an NPC (used by GM Privacy Mode to hide spell DC from players). */
  readonly isNpc?: boolean;
}

export interface SpellCastInput {
  readonly id?: string;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly school?: string;
  readonly img?: string;
  readonly caster: SpellCasterInput;
  /** Whether Spell Resistance applies to this spell (set false for SR: No spells like Glitterdust). */
  readonly sr: boolean;
  /** Optional saving throw specification. Omit for no-save spells. */
  readonly save?: SpellSaveSpec;
  /** Pre-rolled or fixed typed damage parts applied per target through ResistanceDRResolver. */
  readonly damageParts?: readonly DamagePart[];
  /** Conditions applied according to save / SR outcome (e.g. Blinded on Glitterdust fail). */
  readonly conditions?: readonly SpellConditionSpec[];
  /** Optional Shadow Magic configuration wired into ShadowDisbeliefResolver. */
  readonly shadowMagic?: ShadowMagicSpellConfig;
  /** Optional linked effect UUID (e.g., for buff/debuff enricher button on the chat card). */
  readonly effectUuid?: string;
  readonly effectLabel?: string;
  /** Optional template descriptor for AoE chat action button. */
  readonly template?: {
    readonly type: "burst" | "cone" | "line" | "emanation" | "ray" | "circle" | "rect";
    readonly distance: number;
  };
  /** Disposition filter applied to the candidate target list (default: "all"). */
  readonly targetFilter?: TargetFilterMode;
  /** Explicit target IDs excluded (e.g., via Selective Spell). */
  readonly excludedTargetIds?: readonly string[];
  readonly targets: readonly SpellTargetInput[];
  readonly rng?: SpellRngInput;
}

// ============================================================================
// Resolution Result Types
// ============================================================================

export interface SpellResistanceOutcome {
  readonly checked: boolean;
  readonly status: "not-applicable" | "no-sr" | "lowered" | "overcome" | "resisted";
  readonly targetSr: number;
  readonly natural: number | null;
  readonly casterLevel: number;
  readonly spellPenetrationBonus: number;
  readonly total: number | null;
  readonly overcome: boolean;
}

export interface ShadowDisbeliefOutcome {
  readonly active: true;
  readonly spellKey: ShadowSpellKey;
  readonly spellName: string;
  readonly solidShadows: boolean;
  readonly legal: boolean;
  readonly blockedReason: string | null;
  readonly effectiveSlotLevel: number;
  readonly disbeliefDc: number;
  readonly willing: boolean;
  readonly checked: boolean;
  readonly natural: number | null;
  readonly willBonus: number;
  readonly total: number | null;
  readonly disbelieved: boolean;
  readonly baseReality: number;
  readonly effectiveReality: number;
  /** Applied reality multiplier for this target (1.0 if willing or failed disbelief; effectiveReality if disbelieved). */
  readonly realityMultiplier: number;
  readonly realityPercent: number;
  readonly originalBookVerified: false;
}

export interface SavingThrowOutcome {
  readonly checked: boolean;
  readonly status: "none" | "skipped-sr" | "forgone-willing" | "pass" | "fail";
  readonly saveType: SaveKey;
  readonly dc: number;
  readonly effect: "none" | "half" | "partial" | "negates";
  readonly natural: number | null;
  readonly saveBonus: number;
  readonly total: number | null;
  readonly autoResult: "nat1-fail" | "nat20-pass" | null;
  readonly persistentReroll?: {
    readonly natural: number;
    readonly total: number;
    readonly passed: boolean;
  };
}

export interface AppliedSpellCondition {
  readonly conditionId: string;
  readonly label: string;
  readonly duration?: string;
}

export interface TargetSpellOutcome {
  readonly targetId: string;
  readonly targetName: string;
  readonly disposition: TargetDisposition;
  readonly isNpc: boolean;
  readonly affected: boolean;
  readonly sr: SpellResistanceOutcome;
  readonly shadow: ShadowDisbeliefOutcome | null;
  readonly save: SavingThrowOutcome | null;
  readonly damage: DamageResolutionResult | null;
  readonly finalHpDamage: number;
  readonly appliedConditions: readonly AppliedSpellCondition[];
  readonly notes: readonly string[];
}

export interface SkippedSpellTarget {
  readonly targetId: string;
  readonly targetName: string;
  readonly disposition: TargetDisposition;
  readonly reason: "disposition-filtered" | "selective-excluded";
}

export interface SpellCastResolution {
  readonly spellId: string;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly school: string | null;
  readonly img: string | null;
  readonly caster: {
    readonly id: string;
    readonly name: string;
    readonly casterLevel: number;
    readonly spellPenetrationBonus: number;
    readonly isNpc: boolean;
  };
  readonly srApplies: boolean;
  readonly saveSpec: SpellSaveSpec | null;
  readonly targetFilter: TargetFilterMode;
  readonly rawDamageTotal: number;
  readonly shadowAnalytics: ShadowCastResult | null;
  readonly outcomes: readonly TargetSpellOutcome[];
  readonly skippedTargets: readonly SkippedSpellTarget[];
  readonly effectUuid: string | null;
  readonly effectLabel: string | null;
  readonly template: { readonly type: string; readonly distance: number } | null;
  readonly originalBookVerified: false;
}

// ============================================================================
// Target Filtering & Spell Resolution Core
// ============================================================================

/**
 * Filters candidate spell targets by disposition (`hostile` | `friendly` | `all`)
 * and optional Selective Spell exclusions.
 */
export function filterTargetsByDisposition(
  targets: readonly SpellTargetInput[],
  filter: TargetFilterMode = "all",
  excludedTargetIds: readonly string[] = [],
): {
  readonly included: readonly SpellTargetInput[];
  readonly skipped: readonly SkippedSpellTarget[];
} {
  const excluded = new Set(excludedTargetIds);
  const included: SpellTargetInput[] = [];
  const skipped: SkippedSpellTarget[] = [];

  for (const target of targets) {
    const disposition = normalizeDisposition(target.disposition);
    if (excluded.has(target.id)) {
      skipped.push({
        targetId: target.id,
        targetName: target.name,
        disposition,
        reason: "selective-excluded",
      });
      continue;
    }
    if (filter !== "all" && disposition !== filter) {
      skipped.push({
        targetId: target.id,
        targetName: target.name,
        disposition,
        reason: "disposition-filtered",
      });
      continue;
    }
    included.push(target);
  }

  return { included, skipped };
}

function rollSavingThrow(
  saveType: SaveKey,
  dc: number,
  bonus: number,
  rng: SpellRng,
  preRolled?: number,
): {
  readonly natural: number;
  readonly total: number;
  readonly passed: boolean;
  readonly autoResult: "nat1-fail" | "nat20-pass" | null;
} {
  const natural = preRolled ?? rng.rollDie(20);
  const total = natural + bonus;
  if (natural === 1) {
    return { natural, total, passed: false, autoResult: "nat1-fail" };
  }
  if (natural === 20) {
    return { natural, total, passed: true, autoResult: "nat20-pass" };
  }
  return { natural, total, passed: total >= dc, autoResult: null };
}

function formatConditionLabel(spec: SpellConditionSpec): string {
  if (spec.label) return spec.label;
  return spec.conditionId
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Resolves a single spell or AoE cast against all disposition-filtered targets.
 */
export function resolveSpellCast(input: SpellCastInput): SpellCastResolution {
  const rng = normalizeRng(input.rng);
  const targetFilter = input.targetFilter ?? "all";
  const spBonus = Math.trunc(input.caster.spellPenetrationBonus ?? 0);
  const casterLevel = Math.max(0, Math.trunc(input.caster.casterLevel));
  const casterIsNpc = Boolean(input.caster.isNpc);

  const { included, skipped } = filterTargetsByDisposition(
    input.targets,
    targetFilter,
    input.excludedTargetIds ?? [],
  );

  let shadowAnalytics: ShadowCastResult | null = null;
  let shadowDisbeliefDc = 0;
  let shadowEffectiveReality = 1.0;

  if (input.shadowMagic) {
    const sm = input.shadowMagic;
    shadowEffectiveReality = effectiveRealityFraction(sm.spellKey, Boolean(sm.solidShadows));
    shadowDisbeliefDc = computeShadowDC({
      spellKey: sm.spellKey,
      casterStatMod: sm.casterStatMod ?? 0,
      spellFocusBonus: sm.spellFocusBonus ?? 0,
      extraDcBonus: sm.extraDcBonus ?? 0,
      dcOverride: sm.disbeliefDc,
    });
    shadowAnalytics = evaluateShadowCast({
      spellKey: sm.spellKey,
      targetWillMod: 0,
      baseValue: 1,
      casterStatMod: sm.casterStatMod,
      spellFocusBonus: sm.spellFocusBonus,
      solidShadows: sm.solidShadows,
      extraDcBonus: sm.extraDcBonus,
      dcOverride: shadowDisbeliefDc,
      mimickedSpellLevel: sm.mimickedSpellLevel,
      metamagicReducer: sm.metamagicReducer,
      metamagicRod: sm.metamagicRod,
    });
  }

  const outcomes: TargetSpellOutcome[] = [];

  for (const target of included) {
    const disposition = normalizeDisposition(target.disposition);
    const isNpc = target.isNpc ?? disposition !== "friendly";
    const targetSr = Math.max(0, Math.trunc(target.sr ?? 0));
    const notes: string[] = [];

    // 1. Spell Resistance Check (skipped cleanly when sr === false, target has no SR, or target lowers SR)
    let srOutcome: SpellResistanceOutcome;
    if (!input.sr) {
      srOutcome = {
        checked: false,
        status: "not-applicable",
        targetSr,
        natural: null,
        casterLevel,
        spellPenetrationBonus: spBonus,
        total: null,
        overcome: true,
      };
    } else if (targetSr <= 0) {
      srOutcome = {
        checked: false,
        status: "no-sr",
        targetSr: 0,
        natural: null,
        casterLevel,
        spellPenetrationBonus: spBonus,
        total: null,
        overcome: true,
      };
    } else if (target.lowersSr) {
      srOutcome = {
        checked: false,
        status: "lowered",
        targetSr,
        natural: null,
        casterLevel,
        spellPenetrationBonus: spBonus,
        total: null,
        overcome: true,
      };
      notes.push("Target lowered Spell Resistance");
    } else {
      const natural = target.preRolled?.sr ?? rng.rollDie(20);
      const total = natural + casterLevel + spBonus;
      const overcome = total >= targetSr;
      srOutcome = {
        checked: true,
        status: overcome ? "overcome" : "resisted",
        targetSr,
        natural,
        casterLevel,
        spellPenetrationBonus: spBonus,
        total,
        overcome,
      };
      if (!overcome) {
        notes.push("Spell resisted by SR");
      }
    }

    if (!srOutcome.overcome) {
      const skippedSave: SavingThrowOutcome | null = input.save
        ? {
          checked: false,
          status: "skipped-sr",
          saveType: input.save.type,
          dc: input.save.dc,
          effect: input.save.effect,
          natural: null,
          saveBonus: target.saves[input.save.type],
          total: null,
          autoResult: null,
        }
        : null;

      outcomes.push({
        targetId: target.id,
        targetName: target.name,
        disposition,
        isNpc,
        affected: false,
        sr: srOutcome,
        shadow: null,
        save: skippedSave,
        damage: null,
        finalHpDamage: 0,
        appliedConditions: [],
        notes,
      });
      continue;
    }

    // 2. Shadow Magic Disbelief Check (CRB pp. 340-341; willing allies always get 100% reality)
    let shadowOutcome: ShadowDisbeliefOutcome | null = null;
    if (input.shadowMagic && shadowAnalytics) {
      const willing = Boolean(target.willing);
      if (willing) {
        shadowOutcome = {
          active: true,
          spellKey: shadowAnalytics.spellKey,
          spellName: shadowAnalytics.spellName,
          solidShadows: shadowAnalytics.solidShadows,
          legal: shadowAnalytics.legal,
          blockedReason: shadowAnalytics.blockedReason,
          effectiveSlotLevel: shadowAnalytics.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: true,
          checked: false,
          natural: null,
          willBonus: target.saves.will,
          total: null,
          disbelieved: false,
          baseReality: shadowAnalytics.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: 1.0,
          realityPercent: 100,
          originalBookVerified: false,
        };
        notes.push("Willing target accepts shadow spell at 100% reality");
      } else {
        const roll = rollSavingThrow(
          "will",
          shadowDisbeliefDc,
          target.saves.will,
          rng,
          target.preRolled?.disbelief,
        );
        const disbelieved = roll.passed;
        const realityMultiplier = disbelieved ? shadowEffectiveReality : 1.0;
        const realityPercent = Math.round(realityMultiplier * 100);
        shadowOutcome = {
          active: true,
          spellKey: shadowAnalytics.spellKey,
          spellName: shadowAnalytics.spellName,
          solidShadows: shadowAnalytics.solidShadows,
          legal: shadowAnalytics.legal,
          blockedReason: shadowAnalytics.blockedReason,
          effectiveSlotLevel: shadowAnalytics.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: false,
          checked: true,
          natural: roll.natural,
          willBonus: target.saves.will,
          total: roll.total,
          disbelieved,
          baseReality: shadowAnalytics.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier,
          realityPercent,
          originalBookVerified: false,
        };
        if (disbelieved) {
          notes.push(`Disbelieved shadow spell (${realityPercent}% reality)`);
        }
      }
    }

    // 3. Primary Saving Throw (Fort / Ref / Will)
    let saveOutcome: SavingThrowOutcome | null = null;
    let saveContextForDamage: SaveResolutionContext | undefined;

    if (input.save) {
      const saveSpec = input.save;
      const saveBonus = target.saves[saveSpec.type];
      if (saveSpec.harmless && target.willing) {
        saveOutcome = {
          checked: false,
          status: "forgone-willing",
          saveType: saveSpec.type,
          dc: saveSpec.dc,
          effect: saveSpec.effect,
          natural: null,
          saveBonus,
          total: null,
          autoResult: null,
        };
        notes.push("Willing target forgoes harmless save");
      } else {
        const firstRoll = rollSavingThrow(
          saveSpec.type,
          saveSpec.dc,
          saveBonus,
          rng,
          target.preRolled?.save,
        );
        let finalPassed = firstRoll.passed;
        let persistentReroll: SavingThrowOutcome["persistentReroll"];

        if (saveSpec.persistent && firstRoll.passed) {
          const secondRoll = rollSavingThrow(
            saveSpec.type,
            saveSpec.dc,
            saveBonus,
            rng,
            target.preRolled?.persistentSave,
          );
          finalPassed = secondRoll.passed;
          persistentReroll = {
            natural: secondRoll.natural,
            total: secondRoll.total,
            passed: secondRoll.passed,
          };
          notes.push(
            secondRoll.passed
              ? "Persistent Spell reroll passed"
              : "Persistent Spell forced failed save on reroll",
          );
        }

        saveOutcome = {
          checked: true,
          status: finalPassed ? "pass" : "fail",
          saveType: saveSpec.type,
          dc: saveSpec.dc,
          effect: saveSpec.effect,
          natural: firstRoll.natural,
          saveBonus,
          total: firstRoll.total,
          autoResult: firstRoll.autoResult,
          ...(persistentReroll ? { persistentReroll } : {}),
        };

        saveContextForDamage = {
          saveType: saveSpec.type,
          saveEffect: saveSpec.effect,
          result: finalPassed ? "pass" : "fail",
          ...(saveSpec.partialMultiplier !== undefined
            ? { partialMultiplier: saveSpec.partialMultiplier }
            : {}),
        };
      }
    }

    // 4. Damage Resolution via ResistanceDRResolver (Evasion, Improved Evasion, Stalwart, Mettle, ER, Immunity, Vulnerability)
    let damageResult: DamageResolutionResult | null = null;
    const rawParts = input.damageParts ?? [];
    if (rawParts.length > 0) {
      const realityMult = shadowOutcome ? shadowOutcome.realityMultiplier : 1.0;
      const scaledParts: DamagePart[] = rawParts.map((part) => ({
        ...part,
        amount: realityMult === 1.0 ? part.amount : Math.floor(part.amount * realityMult),
      }));

      damageResult = resolveDamage(
        {
          parts: scaledParts,
          isSpellOrSupernatural: true,
          isMagical: true,
          ...(saveContextForDamage ? { save: saveContextForDamage } : {}),
        },
        target.defenses ?? {},
      );
    }

    // 5. Condition Application
    const appliedConditions: AppliedSpellCondition[] = [];
    const savePassed = saveOutcome?.status === "pass";
    const saveFailed = saveOutcome?.status === "fail" || saveOutcome?.status === "forgone-willing";
    const negatedPartialRiderByFeature =
      savePassed &&
      (damageResult?.saveFeatureTriggered === "stalwart" ||
        damageResult?.saveFeatureTriggered === "mettle" ||
        damageResult?.saveFeatureTriggered === "improved-mettle");

    for (const cond of input.conditions ?? []) {
      let shouldApply = false;
      switch (cond.applyOn) {
        case "always":
        case "sr-overcome":
          shouldApply = true;
          break;
        case "fail":
          shouldApply = !saveOutcome || saveFailed;
          break;
        case "pass":
          shouldApply = savePassed && !negatedPartialRiderByFeature;
          break;
      }

      if (
        shouldApply &&
        shadowOutcome?.disbelieved &&
        input.shadowMagic?.rollNonDamagingRealityCheck &&
        shadowOutcome.realityMultiplier < 1.0
      ) {
        const pctRoll = rng.rollDie(100);
        if (pctRoll > shadowOutcome.realityPercent) {
          shouldApply = false;
          notes.push(`Disbelieved shadow condition (${cond.conditionId}) avoided`);
        }
      }

      if (shouldApply) {
        appliedConditions.push({
          conditionId: cond.conditionId,
          label: formatConditionLabel(cond),
          ...(cond.duration !== undefined ? { duration: cond.duration } : {}),
        });
      }
    }

    outcomes.push({
      targetId: target.id,
      targetName: target.name,
      disposition,
      isNpc,
      affected: true,
      sr: srOutcome,
      shadow: shadowOutcome,
      save: saveOutcome,
      damage: damageResult,
      finalHpDamage: damageResult?.finalHpDamage ?? 0,
      appliedConditions,
      notes,
    });
  }

  return {
    spellId: input.id ?? input.spellName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    spellName: input.spellName,
    spellLevel: Math.max(0, Math.trunc(input.spellLevel)),
    school: input.school ?? null,
    img: input.img ?? null,
    caster: {
      id: input.caster.id ?? "caster",
      name: input.caster.name,
      casterLevel,
      spellPenetrationBonus: spBonus,
      isNpc: casterIsNpc,
    },
    srApplies: input.sr,
    saveSpec: input.save ?? null,
    targetFilter,
    rawDamageTotal: (input.damageParts ?? []).reduce(
      (sum, part) => sum + Math.max(0, Math.floor(part.amount)),
      0,
    ),
    shadowAnalytics,
    outcomes,
    skippedTargets: skipped,
    effectUuid: input.effectUuid ?? null,
    effectLabel: input.effectLabel ?? null,
    template: input.template ?? null,
    originalBookVerified: false,
  };
}

// ============================================================================
// Exact PF1e Concentration Resolver (RE-010 / RE-017 Fix)
// ============================================================================

export type ConcentrationSituation =
  | "injury"
  | "defensive"
  | "grappled"
  | "vigorous"
  | "violent"
  | "entangled"
  | "continuous-damage"
  | "extremely-violent";

export interface ConcentrationDCInput {
  readonly situation: ConcentrationSituation;
  readonly spellLevel: number;
  /** Required for `injury` and `continuous-damage`. */
  readonly damageTaken?: number;
  /** Required for `grappled` (grappler's Combat Maneuver Bonus). */
  readonly enemyCmb?: number;
}

export interface ConcentrationDCResult {
  readonly situation: ConcentrationSituation;
  readonly spellLevel: number;
  readonly dc: number;
  readonly formula: string;
  readonly breakdown: string;
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

/**
 * Computes exact PF1e Concentration DCs per CRB p. 206 Table 9-1.
 *
 * Fixes upstream RE-010/RE-017 (+5 injury DC bug):
 * - Injury: 10 + damage + SL (NOT 15 + SL + damage)
 * - Cast Defensively: 15 + 2 * SL
 * - Grappled or Pinned: 10 + enemyCMB + SL
 * - Vigorous Motion: 10 + SL
 * - Violent Motion: 15 + SL
 * - Entangled: 15 + SL
 */
export function computeConcentrationDC(input: ConcentrationDCInput): ConcentrationDCResult {
  const sl = Math.max(0, Math.trunc(input.spellLevel));
  const citation = createRuleCitation("CRB", { page: 206 });

  switch (input.situation) {
    case "injury": {
      const dmg = Math.max(0, Math.trunc(input.damageTaken ?? 0));
      const dc = 10 + dmg + sl;
      return {
        situation: "injury",
        spellLevel: sl,
        dc,
        formula: "10 + damage + SL",
        breakdown: `10 (Base) + ${dmg} (Damage) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "continuous-damage": {
      const halfDmg = Math.floor(Math.max(0, Math.trunc(input.damageTaken ?? 0)) / 2);
      const dc = 10 + halfDmg + sl;
      return {
        situation: "continuous-damage",
        spellLevel: sl,
        dc,
        formula: "10 + floor(damage / 2) + SL",
        breakdown: `10 (Base) + ${halfDmg} (Half Continuous Damage) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "defensive": {
      const dc = 15 + 2 * sl;
      return {
        situation: "defensive",
        spellLevel: sl,
        dc,
        formula: "15 + 2*SL",
        breakdown: `15 (Base) + ${2 * sl} (2 × SL ${sl}) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "grappled": {
      const cmb = Math.trunc(input.enemyCmb ?? 0);
      const dc = 10 + cmb + sl;
      return {
        situation: "grappled",
        spellLevel: sl,
        dc,
        formula: "10 + enemyCMB + SL",
        breakdown: `10 (Base) + ${cmb} (Grappler CMB) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "vigorous": {
      const dc = 10 + sl;
      return {
        situation: "vigorous",
        spellLevel: sl,
        dc,
        formula: "10 + SL",
        breakdown: `10 (Base) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "violent": {
      const dc = 15 + sl;
      return {
        situation: "violent",
        spellLevel: sl,
        dc,
        formula: "15 + SL",
        breakdown: `15 (Base) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "extremely-violent": {
      const dc = 20 + sl;
      return {
        situation: "extremely-violent",
        spellLevel: sl,
        dc,
        formula: "20 + SL",
        breakdown: `20 (Base) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
    case "entangled": {
      const dc = 15 + sl;
      return {
        situation: "entangled",
        spellLevel: sl,
        dc,
        formula: "15 + SL",
        breakdown: `15 (Base) + ${sl} (SL) = ${dc}`,
        citation,
        originalBookVerified: false,
      };
    }
  }
}

export interface ConcentrationCheckInput extends ConcentrationDCInput {
  readonly casterLevel: number;
  readonly castingAbilityMod: number;
  /** Bonus from Combat Casting (+4 defensive/grappled), traits, feats, or items. */
  readonly bonus?: number;
  readonly preRolled?: number;
  readonly rng?: SpellRngInput;
}

export interface ConcentrationCheckResult {
  readonly dcInfo: ConcentrationDCResult;
  readonly natural: number;
  readonly casterLevel: number;
  readonly castingAbilityMod: number;
  readonly bonus: number;
  readonly total: number;
  readonly dc: number;
  readonly passed: boolean;
  readonly margin: number;
  readonly spellLost: boolean;
  readonly originalBookVerified: false;
}

/**
 * Resolves a PF1e Concentration check (`1d20 + CL + castingAbilityMod + bonus >= DC`).
 * Per PF1e RAW, Concentration is a caster level check (no auto-fail on 1 / auto-pass on 20).
 */
export function resolveConcentrationCheck(
  input: ConcentrationCheckInput,
): ConcentrationCheckResult {
  const dcInfo = computeConcentrationDC(input);
  const rng = normalizeRng(input.rng);
  const natural = input.preRolled ?? rng.rollDie(20);
  const casterLevel = Math.max(0, Math.trunc(input.casterLevel));
  const castingAbilityMod = Math.trunc(input.castingAbilityMod);
  const bonus = Math.trunc(input.bonus ?? 0);
  const total = natural + casterLevel + castingAbilityMod + bonus;
  const passed = total >= dcInfo.dc;

  return {
    dcInfo,
    natural,
    casterLevel,
    castingAbilityMod,
    bonus,
    total,
    dc: dcInfo.dc,
    passed,
    margin: total - dcInfo.dc,
    spellLost: !passed,
    originalBookVerified: false,
  };
}

// ============================================================================
// Progressive-Disclosure Chat Card View Model (GM Privacy Enforced)
// ============================================================================

export interface SpellChatCardOptions {
  /** Viewer role. Players receive redacted NPC save bonuses, SR values, and NPC DCs when gmPrivacyMode is true. */
  readonly viewer?: "gm" | "player";
  /** Defaults to true per AGENTS.md GM Privacy Mode. */
  readonly gmPrivacyMode?: boolean;
  /** Optional concentration check button attached to the card (e.g., defensive cast or injury). */
  readonly concentration?: ConcentrationDCInput;
}

export interface SpellChatTargetRowView {
  readonly targetId: string;
  readonly targetName: string;
  readonly statusClass: "resisted" | "passed" | "failed" | "affected";
  /** Clean compact PF2e-style summary, e.g. `Passed (Evasion: 0)` or `Failed (35 fire, Blinded)`. */
  readonly summaryText: string;
  readonly finalHpDamage: number;
  readonly canApplyDamage: boolean;
  readonly appliedConditions: readonly string[];
}

export interface SpellChatDetailRowView {
  readonly targetName: string;
  readonly lines: readonly string[];
}

export interface SpellChatCardViewModel {
  readonly spell: {
    readonly id: string;
    readonly name: string;
    readonly level: number;
    readonly school: string | null;
    readonly img: string | null;
    readonly shadowTag: string | null;
  };
  readonly caster: {
    readonly id: string;
    readonly name: string;
  };
  readonly actions: {
    readonly save: {
      readonly saveType: SaveKey;
      readonly dc: number | null;
      readonly label: string;
    } | null;
    readonly srCheck: {
      readonly label: string;
    } | null;
    readonly damage: {
      readonly label: string;
      readonly totalRaw: number;
    } | null;
    readonly effect: {
      readonly uuid: string;
      readonly label: string;
    } | null;
    readonly template: {
      readonly type: string;
      readonly distance: number;
      readonly label: string;
    } | null;
    readonly concentration: {
      readonly dc: number;
      readonly situation: ConcentrationSituation;
      readonly label: string;
    } | null;
  };
  readonly targets: readonly SpellChatTargetRowView[];
  readonly hasDetails: boolean;
  readonly detailRows: readonly SpellChatDetailRowView[];
  readonly gmPrivacyActive: boolean;
}

const SAVE_LABELS: Readonly<Record<SaveKey, string>> = Object.freeze({
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
});

const SAVE_FEATURE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  evasion: "Evasion",
  "improved-evasion": "Improved Evasion",
  stalwart: "Stalwart",
  mettle: "Mettle",
  "improved-mettle": "Improved Mettle",
});

function formatDamageSummary(damage: DamageResolutionResult): string {
  const positiveParts = damage.partBreakdowns.filter((p) => p.finalDamage > 0);
  if (positiveParts.length === 0) {
    return "0";
  }
  return positiveParts.map((p) => `${p.finalDamage} ${p.damageType}`).join(" + ");
}

function buildTargetSummaryText(outcome: TargetSpellOutcome): string {
  if (!outcome.sr.overcome) {
    return "Resisted (SR)";
  }

  const parts: string[] = [];

  if (outcome.shadow?.disbelieved) {
    parts.push(`${outcome.shadow.realityPercent}% shadow`);
  }

  if (outcome.damage) {
    const feature = outcome.damage.saveFeatureTriggered;
    const dmgText = formatDamageSummary(outcome.damage);
    if (feature !== "none") {
      const featureLabel = SAVE_FEATURE_LABELS[feature] ?? feature;
      parts.push(`${featureLabel}: ${dmgText}`);
    } else if (
      outcome.damage.finalHpDamage === 0 &&
      outcome.damage.partBreakdowns.some((p) =>
        p.notes.some((n) => n.startsWith("immune to ")),
      )
    ) {
      parts.push("0 (Immune)");
    } else {
      parts.push(dmgText);
    }
  }

  for (const cond of outcome.appliedConditions) {
    parts.push(cond.label);
  }

  const detailStr = parts.join(", ");

  if (outcome.save) {
    if (outcome.save.status === "pass") {
      return detailStr ? `Passed (${detailStr})` : "Passed";
    }
    if (outcome.save.status === "fail") {
      return detailStr ? `Failed (${detailStr})` : "Failed";
    }
    if (outcome.save.status === "forgone-willing") {
      return detailStr ? `Willing (${detailStr})` : "Willing";
    }
  }

  if (outcome.shadow) {
    if (outcome.shadow.willing) {
      return detailStr ? `Willing (100%: ${detailStr})` : "Willing (100%)";
    }
    if (outcome.shadow.disbelieved) {
      return detailStr ? `Disbelieved (${detailStr})` : `Disbelieved (${outcome.shadow.realityPercent}%)`;
    }
    return detailStr ? `Believed (${detailStr})` : "Believed (100%)";
  }

  return detailStr || "Affected";
}

function buildTargetDetailLines(
  outcome: TargetSpellOutcome,
  resolution: SpellCastResolution,
  redactNpcMath: boolean,
  redactCasterDc: boolean,
): readonly string[] {
  const lines: string[] = [];

  // SR details
  if (outcome.sr.checked) {
    if (redactNpcMath) {
      const checkInfo = redactCasterDc ? "" : ` (Caster Check ${outcome.sr.total})`;
      lines.push(
        `SR: ${outcome.sr.overcome ? "Overcome" : "Resisted"}${checkInfo}`,
      );
    } else {
      const spPart =
        outcome.sr.spellPenetrationBonus !== 0
          ? ` + ${outcome.sr.spellPenetrationBonus} SP`
          : "";
      lines.push(
        `SR: d20(${outcome.sr.natural}) + ${outcome.sr.casterLevel} CL${spPart} = ${outcome.sr.total} vs SR ${outcome.sr.targetSr} (${outcome.sr.overcome ? "Overcome" : "Resisted"})`,
      );
    }
  } else if (outcome.sr.status === "lowered") {
    lines.push("SR: Lowered voluntarily");
  }

  // Shadow disbelief details
  if (outcome.shadow) {
    if (outcome.shadow.willing) {
      lines.push("Shadow: Willing ally (100% reality)");
    } else if (redactNpcMath) {
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.shadow.disbeliefDc}`;
      lines.push(
        `Shadow Will${dcText}: ${outcome.shadow.disbelieved ? `Disbelieved (${outcome.shadow.realityPercent}% reality)` : "Failed disbelief (100% reality)"}`,
      );
    } else {
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.shadow.disbeliefDc}`;
      const willSign = outcome.shadow.willBonus >= 0 ? `+ ${outcome.shadow.willBonus}` : `- ${Math.abs(outcome.shadow.willBonus)}`;
      lines.push(
        `Shadow Will: d20(${outcome.shadow.natural}) ${willSign} = ${outcome.shadow.total}${dcText} (${outcome.shadow.disbelieved ? `Disbelieved: ${outcome.shadow.realityPercent}%` : "Believed: 100%"})`,
      );
    }
  }

  // Primary Save details
  if (outcome.save && outcome.save.checked) {
    const saveName = SAVE_LABELS[outcome.save.saveType];
    if (redactNpcMath) {
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.save.dc}`;
      lines.push(
        `${saveName} Save${dcText}: ${outcome.save.status === "pass" ? "Passed" : "Failed"}`,
      );
    } else {
      const sign = outcome.save.saveBonus >= 0 ? `+${outcome.save.saveBonus}` : `${outcome.save.saveBonus}`;
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.save.dc}`;
      const autoTag = outcome.save.autoResult ? ` [${outcome.save.autoResult}]` : "";
      lines.push(
        `${saveName} Save: d20(${outcome.save.natural}) ${sign} = ${outcome.save.total}${dcText}${autoTag} (${outcome.save.status === "pass" ? "Passed" : "Failed"})`,
      );
    }
  }

  // Damage math details (DR, ER, Immunity, Vulnerability, Save multiplier)
  if (outcome.damage) {
    for (const part of outcome.damage.partBreakdowns) {
      const rawText = `${part.rawAmount} ${part.damageType}`;
      if (redactNpcMath) {
        lines.push(`Damage: ${part.finalDamage} ${part.damageType} applied`);
      } else {
        const noteText = part.notes.length > 0 ? ` (${part.notes.join("; ")})` : "";
        lines.push(`Damage: ${rawText} -> ${part.finalDamage} ${part.damageType}${noteText}`);
      }
    }
  }

  // Conditions
  if (outcome.appliedConditions.length > 0) {
    const condNames = outcome.appliedConditions
      .map((c) => (c.duration ? `${c.label} (${c.duration})` : c.label))
      .join(", ");
    lines.push(`Conditions: ${condNames}`);
  }

  // Include spell-level SR: No note only when explicitly relevant and not noisy
  if (!resolution.srApplies && lines.length === 0) {
    lines.push("SR: No");
  }

  return lines;
}

/**
 * Builds the compact, progressive-disclosure Handlebars view model for `spell-next-card.hbs`.
 * Strictly enforces GM Privacy Mode so players never see exact NPC Save bonuses, SR values,
 * or hidden NPC Spell DCs.
 */
export function buildSpellChatCardViewModel(
  resolution: SpellCastResolution,
  options: SpellChatCardOptions = {},
): SpellChatCardViewModel {
  const viewer = options.viewer ?? "gm";
  const gmPrivacyMode = options.gmPrivacyMode ?? true;
  const isPlayerWithPrivacy = viewer === "player" && gmPrivacyMode;
  const hideSpellDc = isPlayerWithPrivacy && resolution.caster.isNpc;

  const saveAction = resolution.saveSpec
    ? {
      saveType: resolution.saveSpec.type,
      dc: hideSpellDc ? null : resolution.saveSpec.dc,
      label: hideSpellDc
        ? `${SAVE_LABELS[resolution.saveSpec.type]} Save`
        : `${SAVE_LABELS[resolution.saveSpec.type]} DC ${resolution.saveSpec.dc}`,
    }
    : null;

  const srCheckAction = resolution.srApplies
    ? { label: `SR Check (+${resolution.caster.casterLevel + resolution.caster.spellPenetrationBonus})` }
    : null;

  const damageAction =
    resolution.rawDamageTotal > 0
      ? {
        totalRaw: resolution.rawDamageTotal,
        label: "Apply Damage",
      }
      : null;

  const effectAction = resolution.effectUuid
    ? {
      uuid: resolution.effectUuid,
      label: resolution.effectLabel ?? "Apply Effect",
    }
    : null;

  const templateAction = resolution.template
    ? {
      type: resolution.template.type,
      distance: resolution.template.distance,
      label: `${resolution.template.distance}-ft ${resolution.template.type}`,
    }
    : null;

  const concAction = options.concentration
    ? (() => {
      const dcRes = computeConcentrationDC(options.concentration);
      return {
        dc: dcRes.dc,
        situation: dcRes.situation,
        label: `Concentration DC ${dcRes.dc}`,
      };
    })()
    : null;

  const targetRows: SpellChatTargetRowView[] = [];
  const detailRows: SpellChatDetailRowView[] = [];

  for (const outcome of resolution.outcomes) {
    let statusClass: SpellChatTargetRowView["statusClass"] = "affected";
    if (!outcome.sr.overcome) {
      statusClass = "resisted";
    } else if (outcome.save?.status === "pass") {
      statusClass = "passed";
    } else if (outcome.save?.status === "fail") {
      statusClass = "failed";
    }

    targetRows.push({
      targetId: outcome.targetId,
      targetName: outcome.targetName,
      statusClass,
      summaryText: buildTargetSummaryText(outcome),
      finalHpDamage: outcome.finalHpDamage,
      canApplyDamage: outcome.finalHpDamage > 0,
      appliedConditions: outcome.appliedConditions.map((c) => c.label),
    });

    const redactNpcMath = isPlayerWithPrivacy && outcome.isNpc;
    const lines = buildTargetDetailLines(outcome, resolution, redactNpcMath, hideSpellDc);
    if (lines.length > 0) {
      detailRows.push({
        targetName: outcome.targetName,
        lines,
      });
    }
  }

  const shadowTag = resolution.shadowAnalytics
    ? `Shadow (${Math.round(resolution.shadowAnalytics.effectiveReality * 100)}%)`
    : null;

  return {
    spell: {
      id: resolution.spellId,
      name: resolution.spellName,
      level: resolution.spellLevel,
      school: resolution.school,
      img: resolution.img,
      shadowTag,
    },
    caster: {
      id: resolution.caster.id,
      name: resolution.caster.name,
    },
    actions: {
      save: saveAction,
      srCheck: srCheckAction,
      damage: damageAction,
      effect: effectAction,
      template: templateAction,
      concentration: concAction,
    },
    targets: targetRows,
    hasDetails: detailRows.length > 0,
    detailRows,
    gmPrivacyActive: isPlayerWithPrivacy,
  };
}
