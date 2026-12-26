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
import {
  evaluateConcealmentMissChance,
  evaluateMirrorImageHit,
  type ConcealmentAttackerCounters,
  type ConcealmentSourceSpec,
  type SpellDefenseProtectionsResult,
} from "./spell-defense-mechanics";
import { createRuleCitation, type RuleCitation, type SaveKey } from "../engine/types";
import { isConditionOrTraitImmune } from "./conditions-next";
import { evaluateSwarmDefenses, isSwarmImmuneToSingleTargetSpell } from "./universal-monster-rules";
import { evaluateMesmeristStare } from "../rules/occult-subsystems-engine";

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

export type TargetDisposition = "hostile" | "friendly" | "neutral" | "secret";
export type TargetFilterMode = "hostile" | "friendly" | "all";
export type SpellSaveResolutionMode = "auto-all" | "auto-npc-prompt-pc" | "prompt-all";

/**
 * Explicit opt-in energy polarity mode (Master Spec v2.5 L2.4, `CegarHardening.lean:588`).
 * NEVER auto-inverts positive/negative damage inside `ActorPF#applyDamage`; polarity resolves
 * at most once here in the action / spell layer.
 */
export type EnergyPolarityMode =
  | "none"
  | "heal-living-harm-undead"
  | "harm-living-heal-undead"
  | "damage-undead-only";

export type EnergyPolarityOutcomeKind =
  | "damage"
  | "heal"
  | "immune-construct"
  | "unaffected";

export interface EnergyPolarityTargetInfo {
  readonly isUndead?: boolean;
  /** Living creatures healed by negative energy and harmed by positive energy (e.g., Dhampir). */
  readonly negativeEnergyAffinity?: boolean;
  /** Constructs are immune to positive/negative energy healing and damage (CRB p. 307). */
  readonly isConstruct?: boolean;
  readonly currentHp?: number;
  readonly maxHp?: number;
}

export interface EnergyPolarityResolution {
  readonly mode: EnergyPolarityMode;
  readonly effect: EnergyPolarityOutcomeKind;
  readonly rawAmount: number;
  readonly finalHpDamage: number;
  readonly hpHealAmount: number;
  readonly resultingHp: number | null;
  readonly floorApplied: boolean;
  readonly clampedAtMaxHp: boolean;
}

/**
 * Resolves explicit opt-in action-layer positive/negative energy polarity against a single target.
 * - `"none"` passes raw damage straight through without auto-inversion.
 * - Constructs are immune to energy polarity effects (`immune-construct`, 0 damage / 0 heal).
 * - Undead and living creatures with `negativeEnergyAffinity` (e.g., Dhampir) heal from negative
 *   energy and take damage from positive energy.
 * - Healing clamps at `target.maxHp` when provided; damage respects `minHpFloor` (e.g., *Harm* `1`).
 */
export function resolveActionEnergyPolarity(input: {
  readonly energyPolarity?: EnergyPolarityMode;
  readonly amount: number;
  readonly target: EnergyPolarityTargetInfo;
  readonly minHpFloor?: number;
}): EnergyPolarityResolution {
  const mode: EnergyPolarityMode = input.energyPolarity ?? "none";
  const rawAmount = Math.max(0, Math.floor(Number.isFinite(input.amount) ? input.amount : 0));
  const curHp = typeof input.target.currentHp === "number" && Number.isFinite(input.target.currentHp)
    ? Math.trunc(input.target.currentHp)
    : undefined;
  const maxHp = typeof input.target.maxHp === "number" && Number.isFinite(input.target.maxHp)
    ? Math.trunc(input.target.maxHp)
    : undefined;
  const floor = typeof input.minHpFloor === "number" && Number.isFinite(input.minHpFloor)
    ? Math.trunc(input.minHpFloor)
    : undefined;

  if (mode === "none") {
    return {
      mode,
      effect: "damage",
      rawAmount,
      finalHpDamage: rawAmount,
      hpHealAmount: 0,
      resultingHp: curHp !== undefined ? curHp - rawAmount : null,
      floorApplied: false,
      clampedAtMaxHp: false,
    };
  }

  if (input.target.isConstruct === true) {
    return {
      mode,
      effect: "immune-construct",
      rawAmount,
      finalHpDamage: 0,
      hpHealAmount: 0,
      resultingHp: curHp ?? null,
      floorApplied: false,
      clampedAtMaxHp: false,
    };
  }

  const healedByNegative = Boolean(input.target.isUndead || input.target.negativeEnergyAffinity);

  const applyHeal = (): EnergyPolarityResolution => {
    if (curHp !== undefined && maxHp !== undefined) {
      const missing = Math.max(0, maxHp - curHp);
      const hpHealAmount = Math.min(rawAmount, missing);
      return {
        mode,
        effect: "heal",
        rawAmount,
        finalHpDamage: 0,
        hpHealAmount,
        resultingHp: curHp + hpHealAmount,
        floorApplied: false,
        clampedAtMaxHp: hpHealAmount < rawAmount,
      };
    }
    return {
      mode,
      effect: "heal",
      rawAmount,
      finalHpDamage: 0,
      hpHealAmount: rawAmount,
      resultingHp: curHp !== undefined ? curHp + rawAmount : null,
      floorApplied: false,
      clampedAtMaxHp: false,
    };
  };

  const applyDamage = (): EnergyPolarityResolution => {
    if (curHp !== undefined && floor !== undefined) {
      const maxAllowedDamage = Math.max(0, curHp - floor);
      const finalHpDamage = Math.min(rawAmount, maxAllowedDamage);
      return {
        mode,
        effect: "damage",
        rawAmount,
        finalHpDamage,
        hpHealAmount: 0,
        resultingHp: curHp - finalHpDamage,
        floorApplied: finalHpDamage < rawAmount,
        clampedAtMaxHp: false,
      };
    }
    return {
      mode,
      effect: "damage",
      rawAmount,
      finalHpDamage: rawAmount,
      hpHealAmount: 0,
      resultingHp: curHp !== undefined ? curHp - rawAmount : null,
      floorApplied: false,
      clampedAtMaxHp: false,
    };
  };

  if (mode === "heal-living-harm-undead") {
    return healedByNegative ? applyDamage() : applyHeal();
  }
  if (mode === "harm-living-heal-undead") {
    return healedByNegative ? applyHeal() : applyDamage();
  }
  // mode === "damage-undead-only" (e.g., Disrupt Undead)
  if (input.target.isUndead === true) {
    return applyDamage();
  }
  return {
    mode,
    effect: "unaffected",
    rawAmount,
    finalHpDamage: 0,
    hpHealAmount: 0,
    resultingHp: curHp ?? null,
    floorApplied: false,
    clampedAtMaxHp: false,
  };
}

/**
 * Normalizes symbolic or Foundry numeric token dispositions (-2, -1, 0, 1).
 */
export function normalizeDisposition(
  raw: TargetDisposition | -2 | -1 | 0 | 1,
): TargetDisposition {
  if (raw === -2 || raw === "secret") return "secret";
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
  readonly targetUuid?: string | null;
  readonly name: string;
  /** Player-safe display name honoring Foundry token `displayName` privacy (defaults to `name`). */
  readonly publicName?: string;
  readonly disposition: TargetDisposition | -2 | -1 | 0 | 1;
  /** True when the Foundry token is hidden (omitted completely from player-facing card views). */
  readonly hidden?: boolean;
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
  /** Target condition immunities (e.g., `["sleep", "mind-affecting", "poison"]`). */
  readonly conditionImmunity?: readonly string[];
  /** True when target is mindless (Int — or Mindless trait: immune to mind-affecting effects). */
  readonly mindless?: boolean;
  /** Opt-in energy polarity creature metadata (Master Spec v2.5 L2.4). */
  readonly isUndead?: boolean;
  readonly negativeEnergyAffinity?: boolean;
  readonly isConstruct?: boolean;
  readonly currentHp?: number;
  readonly maxHp?: number;
  /** Target Touch AC for weaponlike ray/touch spells (CRB p. 184). */
  readonly touchAc?: number;
  /** True when the target has an active *Shield* spell (blocks *Magic Missile*, CRB p. 342). */
  readonly hasShieldSpell?: boolean;
  /** Active concealment/miss-chance sources on target (Blur, Displacement, Blink, Invisibility, etc.). */
  readonly concealmentSources?: readonly ConcealmentSourceSpec[];
  /** Active *Mirror Image* figment count (0..8). */
  readonly mirrorImages?: number;
  /** True when the target is invisible (for Mirror Image / concealment evaluation). */
  readonly invisible?: boolean;
  /** True when the target is an unattended object (auto-disbelieves Shadow Magic per CRB pp. 340-341). */
  readonly isObject?: boolean;
  /** True when the target stands inside an Antimagic Field (CRB p. 241). */
  readonly inAntimagicField?: boolean;
  /** Optional active Mesmerist Hypnotic Stare & Psychic Inception metadata on this target (OA pp. 39-43). */
  readonly mesmeristStare?: {
    readonly mesmeristLevel: number;
    readonly targetStaredAt?: boolean;
    readonly rangeFt?: number;
    readonly hasPsychicInception?: boolean;
    /** Optional deterministic d100 roll (`<= 50` succeeds) for Psychic Inception's 50% mind-affecting bypass. */
    readonly psychicInceptionRoll?: number;
  } | null;
  /** Evaluated active protective buff immunities & non-stacking bonuses from `evaluateSpellDefenseProtections`. */
  readonly spellProtections?: SpellDefenseProtectionsResult;
  /** Optional pre-rolled d20 values for interactive table play or targeted overrides. */
  readonly preRolled?: {
    readonly sr?: number;
    readonly disbelief?: number;
    readonly save?: number;
    readonly persistentSave?: number;
    readonly attackRolls?: readonly number[];
  };
}

export interface SpellTouchAttackSpec {
  readonly kind: "melee-touch" | "ranged-touch";
  readonly bonus: number;
  readonly attackMode?: "melee" | "ranged" | "force";
  readonly critThreatMin?: number;
  readonly critMultiplier?: number;
  readonly counters?: ConcealmentAttackerCounters;
  /** Number of rays/projectiles aimed at this target (default 1). */
  readonly projectileCount?: number;
  /** Optional per-projectile damage parts (defaults to spell's `damageParts` per ray). */
  readonly projectileDamageParts?: readonly (readonly DamagePart[])[];
}

export interface SpellTouchProjectileOutcome {
  readonly projectileIndex: number;
  readonly natural: number;
  readonly attackBonus: number;
  readonly total: number;
  readonly targetTouchAc: number;
  readonly hitsAc: boolean;
  readonly concealmentMissChance: number;
  readonly concealmentMissed: boolean;
  readonly mirrorImageOutcome: string | null;
  readonly hitRealTarget: boolean;
  readonly critThreat: boolean;
  readonly critConfirmNatural: number | null;
  readonly critConfirmed: boolean;
  readonly critMultiplier: number;
  readonly finalHpDamage: number;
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
  readonly extraMetamagicAdjustment?: number;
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
  /** Explicit override for damaging vs nondamaging shadow spells (defaults to `rawParts.length > 0`). */
  readonly isDamaging?: boolean;
}

/**
 * Psychic Emotion Component fear / negative-emotion block (Master Spec v2.5 L4.5;
 * Tier4Systems.lean:33, Tier5Unified.lean:143).
 */
export const PSYCHIC_EMOTION_BLOCKING_CONDITIONS: ReadonlySet<string> = Object.freeze(
  new Set(["shaken", "frightened", "panicked", "cowering"]),
);

export function evaluatePsychicEmotionRestriction(
  statuses: Iterable<string> | null | undefined,
  hasEmotionComponent: boolean,
): { readonly allowed: boolean; readonly blockingCondition: string | null; readonly reason: string | null } {
  if (!hasEmotionComponent) {
    return Object.freeze({ allowed: true, blockingCondition: null, reason: null });
  }
  for (const raw of statuses ?? []) {
    const key = String(raw ?? "").trim().toLowerCase();
    if (PSYCHIC_EMOTION_BLOCKING_CONDITIONS.has(key)) {
      return Object.freeze({
        allowed: false,
        blockingCondition: key,
        reason: `Cannot cast a spell with an emotion component while affected by ${key} (OA p. 144).`,
      });
    }
  }
  return Object.freeze({ allowed: true, blockingCondition: null, reason: null });
}

export interface SpellCasterInput {
  readonly id?: string;
  readonly name: string;
  /** Optional player-safe display name honoring NPC caster token `displayName` privacy. */
  readonly publicName?: string;
  readonly casterLevel: number;
  /** Combined Spell Penetration / Greater Spell Penetration / racial CL bonus vs SR. */
  readonly spellPenetrationBonus?: number;
  /** True if the caster is an NPC (used by GM Privacy Mode to hide spell DC from players). */
  readonly isNpc?: boolean;
  /** True when the caster is inside an Antimagic Field (CRB p. 241). */
  readonly inAntimagicField?: boolean;
  /** True when the caster is in Barbarian / Unchained Barbarian Rage (CRB p. 33). */
  readonly isRaging?: boolean;
  /** True when the caster is in Bloodrager Bloodrage (ACG p. 17). */
  readonly isBloodraging?: boolean;
  /** True when the caster has Bloodcasting (ACG p. 17: permits Bloodrager spells during Bloodrage). */
  readonly hasBloodcasting?: boolean;
  /** True when the cast spell belongs to the Bloodrager spell list (for Bloodcasting exemption). */
  readonly isBloodragerSpell?: boolean;
  /** True when the caster accepted Skald Inspired Rage (ACG p. 49: blocks spellcasting). */
  readonly isInspiredRage?: boolean;
  readonly acceptedInspiredRage?: boolean;
  /** Active polymorph spellcasting component restrictions from `evaluatePolymorphSpellcastingRestrictions` (CRB p. 212). */
  readonly polymorphRestrictions?: {
    readonly canSpeak?: boolean;
    readonly canPerformSomatic?: boolean;
    readonly canAccessMaterialComponents?: boolean;
    readonly canBypassInexpensiveMaterials?: boolean;
  } | null;
  /** Active condition slugs on the caster (e.g. `["shaken"]` for Psychic emotion component lockouts, OA p. 144). */
  readonly statuses?: readonly string[];
  /** Optional active roll-option tags on the caster (`self:mode:rage`, `self:mode:bloodrage`, `self:mode:inspired-rage`, `self:feature:bloodcasting`, `self:condition:antimagic-field`). */
  readonly activeOptions?: readonly string[] | ReadonlySet<string>;
}

export interface SpellComponentsSpec {
  readonly verbal?: boolean;
  readonly somatic?: boolean;
  readonly material?: boolean;
  readonly costlyMaterial?: boolean;
  readonly focus?: boolean;
  readonly emotion?: boolean;
  readonly thought?: boolean;
}

export interface SpellCastContextMetadata {
  readonly descriptors?: readonly string[];
  readonly casterIsEvil?: boolean;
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
  /**
   * Controls whether saving throws resolve eagerly at cast time or wait for interactive clicks:
   * - `"auto-all"` (default): resolves all targets immediately (deterministic simulation / tests).
   * - `"auto-npc-prompt-pc"`: auto-resolves NPC targets privately while leaving PC targets `"pending"` for player clicks.
   * - `"prompt-all"`: leaves all non-willing save targets `"pending"` until rolled individually or via GM batch button.
   */
  readonly saveResolutionMode?: SpellSaveResolutionMode;
  /** Optional spell descriptors (e.g. `["fear"]`, `["charm"]`) and caster alignment context for aura save modifiers. */
  readonly spellContext?: SpellCastContextMetadata;
  /** Optional compact metamagic tag string shown in the card subtitle (e.g., `"Empowered, Persistent"`). */
  readonly metamagicSummary?: string | null;
  /** Optional rolled damage formula headline shown on the card (e.g., `"10d6 fire (35)"`). */
  readonly damageFormulaLabel?: string | null;
  /** Explicit opt-in positive/negative energy polarity mode (default `"none"`). */
  readonly energyPolarity?: EnergyPolarityMode;
  /** Optional minimum HP floor for damaging spells such as *Harm* (`minHpFloor: 1`). */
  readonly minHpFloor?: number;
  /** Explicit area-of-effect flag (triggers Swarm +50% AoE vulnerability and bypasses single-target swarm immunity). */
  readonly isAreaEffect?: boolean;
  /** True for *Magic Missile* (auto-hits, blocked by *Shield* spell, bypasses Mirror Image). */
  readonly isMagicMissile?: boolean;
  /** Number of auto-hit projectiles (e.g. *Magic Missile* 1..5 missiles) when not using `touchAttack`. */
  readonly projectileCount?: number;
  /** Per-projectile damage parts for multi-missile auto-hit spells (e.g. *Magic Missile*). */
  readonly projectileDamageParts?: readonly (readonly DamagePart[])[];
  /** Weaponlike spell touch-attack spec (CRB pp. 184, 337: Touch AC, concealment, Mirror Image, 20/×2 crits). */
  readonly touchAttack?: SpellTouchAttackSpec;
  /** Optional spell component requirements enforced against Polymorph & Psychic emotion lockouts. */
  readonly components?: SpellComponentsSpec;
  /** True when the cast occurs inside an Antimagic Field (CRB p. 241). */
  readonly inAntimagicField?: boolean;
  /** True when the spell is cast from the Bloodrager spell list (permits Bloodcasting while Bloodraging). */
  readonly isBloodragerSpell?: boolean;
  /** Optional caster-side Mesmerist Hypnotic Stare configuration (applies to targets in `targetIds` or all included targets). */
  readonly mesmeristStare?: {
    readonly mesmeristLevel: number;
    readonly targetStaredAt?: boolean;
    readonly rangeFt?: number;
    readonly hasPsychicInception?: boolean;
    readonly targetIds?: readonly string[];
    readonly psychicInceptionRoll?: number;
  } | null;
  readonly targets: readonly SpellTargetInput[];
  readonly rng?: SpellRngInput;
}

// ============================================================================
// Resolution Result Types
// ============================================================================

export interface SpellResistanceOutcome {
  readonly checked: boolean;
  readonly status: "not-applicable" | "no-sr" | "lowered" | "pending" | "overcome" | "resisted";
  readonly targetSr: number;
  readonly natural: number | null;
  readonly casterLevel: number;
  readonly spellPenetrationBonus: number;
  readonly total: number | null;
  readonly overcome: boolean;
}

export interface ShadowDisbeliefOutcome {
  readonly active: true;
  readonly status?: "resolved" | "pending" | "willing";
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
  readonly status: "none" | "pending" | "skipped-sr" | "forgone-willing" | "pass" | "fail";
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

export interface TargetSpellResolutionState {
  readonly saves: TargetSaves;
  readonly sr: number;
  readonly willing?: boolean;
  readonly lowersSr?: boolean;
  readonly defenses?: TargetDefenseProfile;
  readonly conditionImmunity?: readonly string[];
  readonly mindless?: boolean;
  readonly isUndead?: boolean;
  readonly negativeEnergyAffinity?: boolean;
  readonly isConstruct?: boolean;
  readonly currentHp?: number;
  readonly maxHp?: number;
  readonly spellProtections?: SpellDefenseProtectionsResult;
}

export interface TargetSpellOutcome {
  readonly targetId: string;
  readonly targetUuid: string | null;
  readonly targetName: string;
  readonly publicName: string;
  readonly disposition: TargetDisposition;
  readonly hidden: boolean;
  readonly isNpc: boolean;
  readonly affected: boolean;
  readonly sr: SpellResistanceOutcome;
  readonly shadow: ShadowDisbeliefOutcome | null;
  readonly save: SavingThrowOutcome | null;
  readonly damage: DamageResolutionResult | null;
  readonly rawDamageParts: readonly DamagePart[];
  readonly finalHpDamage: number;
  readonly hpHealAmount?: number;
  readonly polarityOutcome?: EnergyPolarityOutcomeKind;
  readonly touchAttacks?: readonly SpellTouchProjectileOutcome[];
  readonly mirrorImagesRemaining?: number;
  readonly appliedConditions: readonly AppliedSpellCondition[];
  readonly notes: readonly string[];
  /** Private target stats snapshot for deterministic interactive save/SR follow-ups (kept GM-only). */
  readonly targetState?: TargetSpellResolutionState;
}

export interface SkippedSpellTarget {
  readonly targetId: string;
  readonly targetName: string;
  readonly publicName?: string;
  readonly disposition: TargetDisposition;
  readonly hidden?: boolean;
  readonly isNpc?: boolean;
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
    readonly publicName?: string;
    readonly casterLevel: number;
    readonly spellPenetrationBonus: number;
    readonly isNpc: boolean;
  };
  readonly spellContext?: SpellCastContextMetadata;
  readonly srApplies: boolean;
  readonly saveSpec: SpellSaveSpec | null;
  readonly saveResolutionMode: SpellSaveResolutionMode;
  readonly targetFilter: TargetFilterMode;
  readonly rawDamageTotal: number;
  readonly rawDamageParts: readonly DamagePart[];
  readonly conditions: readonly SpellConditionSpec[];
  readonly shadowMagic: ShadowMagicSpellConfig | null;
  readonly shadowAnalytics: ShadowCastResult | null;
  readonly metamagicSummary: string | null;
  readonly damageFormulaLabel: string | null;
  readonly energyPolarity?: EnergyPolarityMode;
  readonly minHpFloor?: number;
  readonly isAreaEffect?: boolean;
  readonly outcomes: readonly TargetSpellOutcome[];
  readonly skippedTargets: readonly SkippedSpellTarget[];
  readonly blocked?: boolean;
  readonly blockedReason?: string | null;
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
    const isNpc = target.isNpc ?? disposition !== "friendly";
    const publicName = target.publicName !== undefined ? target.publicName : undefined;
    if (excluded.has(target.id)) {
      skipped.push({
        targetId: target.id,
        targetName: target.name,
        ...(publicName !== undefined ? { publicName } : {}),
        disposition,
        ...(target.hidden ? { hidden: true } : {}),
        isNpc,
        reason: "selective-excluded",
      });
      continue;
    }
    if (filter !== "all" && disposition !== filter) {
      skipped.push({
        targetId: target.id,
        targetName: target.name,
        ...(publicName !== undefined ? { publicName } : {}),
        disposition,
        ...(target.hidden ? { hidden: true } : {}),
        isNpc,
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

function evaluateTargetDamageAndConditions(
  rawParts: readonly DamagePart[],
  conditions: readonly SpellConditionSpec[],
  shadowMagic: ShadowMagicSpellConfig | null,
  defenses: TargetDefenseProfile | undefined,
  saveOutcome: SavingThrowOutcome | null,
  saveSpec: SpellSaveSpec | null,
  shadowOutcome: ShadowDisbeliefOutcome | null,
  rng: SpellRng,
  notes: string[],
  polarityContext?: {
    readonly energyPolarity?: EnergyPolarityMode;
    readonly minHpFloor?: number;
    readonly targetInfo?: EnergyPolarityTargetInfo;
  },
  srApplies = true,
  isAreaEffect = false,
  spellDescriptors: readonly string[] = [],
  targetConditionImmunity: readonly string[] = [],
  spellProtections?: SpellDefenseProtectionsResult,
): {
  readonly damage: DamageResolutionResult | null;
  readonly finalHpDamage: number;
  readonly hpHealAmount: number;
  readonly polarityOutcome?: EnergyPolarityOutcomeKind;
  readonly appliedConditions: readonly AppliedSpellCondition[];
} {
  if (saveOutcome?.status === "pending" || shadowOutcome?.status === "pending") {
    return {
      damage: null,
      finalHpDamage: 0,
      hpHealAmount: 0,
      appliedConditions: [],
    };
  }

  let saveContextForDamage: SaveResolutionContext | undefined;
  if (saveOutcome && saveSpec && (saveOutcome.status === "pass" || saveOutcome.status === "fail")) {
    saveContextForDamage = {
      saveType: saveSpec.type,
      saveEffect: saveSpec.effect,
      result: saveOutcome.status,
      ...(saveSpec.partialMultiplier !== undefined
        ? { partialMultiplier: saveSpec.partialMultiplier }
        : {}),
    };
  }

  let damageResult: DamageResolutionResult | null = null;
  let finalHpDamage = 0;
  let hpHealAmount = 0;
  let polarityOutcome: EnergyPolarityOutcomeKind | undefined;
  const polarityMode = polarityContext?.energyPolarity ?? "none";

  if (rawParts.length > 0) {
    const realityMult = shadowOutcome ? shadowOutcome.realityMultiplier : 1.0;
    const scaledParts: DamagePart[] = rawParts.map((part) => ({
      ...part,
      amount: realityMult === 1.0 ? part.amount : Math.floor(part.amount * realityMult),
    }));
    const rawScaledTotal = scaledParts.reduce((sum, p) => sum + Math.max(0, Math.floor(p.amount)), 0);

    if (polarityMode !== "none") {
      const targetInfo = polarityContext?.targetInfo ?? {};
      const probe = resolveActionEnergyPolarity({
        energyPolarity: polarityMode,
        amount: rawScaledTotal,
        target: targetInfo,
        minHpFloor: polarityContext?.minHpFloor,
      });
      polarityOutcome = probe.effect;
      if (probe.effect === "heal") {
        hpHealAmount = probe.hpHealAmount;
        finalHpDamage = 0;
        notes.push(
          probe.clampedAtMaxHp
            ? `Heals +${hpHealAmount} HP (clamped to max HP)`
            : `Heals +${hpHealAmount} HP`,
        );
      } else if (probe.effect === "immune-construct") {
        hpHealAmount = 0;
        finalHpDamage = 0;
        notes.push("Construct immune to positive/negative energy");
      } else if (probe.effect === "unaffected") {
        hpHealAmount = 0;
        finalHpDamage = 0;
        notes.push("Target unaffected by undead-only energy");
      } else {
        damageResult = resolveDamage(
          {
            parts: scaledParts,
            isSpellOrSupernatural: true,
            isMagical: true,
            isAreaEffect,
            ...(spellDescriptors.length > 0 ? { traits: spellDescriptors } : {}),
            ...(!srApplies ? { ignoresDR: false } : {}),
            ...(saveContextForDamage ? { save: saveContextForDamage } : {}),
          },
          defenses ?? {},
        );
        const postFloor = resolveActionEnergyPolarity({
          energyPolarity: polarityMode,
          amount: damageResult.finalHpDamage,
          target: targetInfo,
          minHpFloor: polarityContext?.minHpFloor,
        });
        finalHpDamage = postFloor.finalHpDamage;
        if (postFloor.floorApplied && polarityContext?.minHpFloor !== undefined) {
          notes.push(`Damage capped to leave target at ${polarityContext.minHpFloor} HP minimum`);
        }
      }
    } else {
      damageResult = resolveDamage(
        {
          parts: scaledParts,
          isSpellOrSupernatural: true,
          isMagical: true,
          isAreaEffect,
          ...(spellDescriptors.length > 0 ? { traits: spellDescriptors } : {}),
          // SR: No physical spells (e.g. Conjuration (creation) Stone Call) deal physical damage subject to DR;
          // SR: Yes spells and all energy/force damage ignore DR per CRB p. 562.
          ...(!srApplies ? { ignoresDR: false } : {}),
          ...(saveContextForDamage ? { save: saveContextForDamage } : {}),
        },
        defenses ?? {},
      );
      finalHpDamage = damageResult.finalHpDamage;
    }
  }

  const appliedConditions: AppliedSpellCondition[] = [];
  const savePassed = saveOutcome?.status === "pass";
  const saveFailed = saveOutcome?.status === "fail" || saveOutcome?.status === "forgone-willing";
  const saveFeatures = defenses?.saveFeatures;
  const nonDamageMettleOrStalwart =
    savePassed &&
    !damageResult &&
    Boolean(saveSpec) &&
    (saveSpec!.type === "fort" || saveSpec!.type === "will") &&
    (saveSpec!.effect === "partial" || saveSpec!.effect === "half") &&
    Boolean(saveFeatures) &&
    saveFeatures!.helpless !== true &&
    (
      Boolean(saveFeatures!.mettle) ||
      Boolean(saveFeatures!.improvedMettle) ||
      (Boolean(saveFeatures!.stalwart) && saveFeatures!.armorCategory !== "heavy")
    );
  const negatedPartialRiderByFeature =
    (savePassed &&
      (damageResult?.saveFeatureTriggered === "stalwart" ||
        damageResult?.saveFeatureTriggered === "mettle" ||
        damageResult?.saveFeatureTriggered === "improved-mettle")) ||
    nonDamageMettleOrStalwart;
  if (nonDamageMettleOrStalwart && conditions.some((c) => c.applyOn === "pass")) {
    const featName = saveFeatures!.improvedMettle
      ? "Improved Mettle"
      : (saveFeatures!.mettle ? "Mettle" : "Stalwart");
    notes.push(`${featName} negated partial effect`);
  }

  // CRB p. 340: For disbelieved nondamaging shadow effects:
  // - Shadow Evocation / Greater Shadow Evocation have NO effect (0%) against disbelievers.
  // - Shadow Conjuration / Greater Shadow Conjuration / Shades roll a SINGLE per-target d100
  //   against effectiveReality * 100 (NOT a separate roll per condition!).
  let shadowNonDamagingConditionsBlocked = false;
  if (
    shadowOutcome?.disbelieved &&
    shadowMagic?.rollNonDamagingRealityCheck &&
    shadowOutcome.realityMultiplier < 1.0
  ) {
    const isShadowEvocation =
      shadowOutcome.spellKey === "shadow_evocation" ||
      shadowOutcome.spellKey === "greater_shadow_evocation";
    if (isShadowEvocation) {
      shadowNonDamagingConditionsBlocked = true;
      if (conditions.length > 0) {
        notes.push("Disbelieved nondamaging Shadow Evocation has no effect (CRB p. 340)");
      }
    } else if (conditions.length > 0) {
      const pctRoll = rng.rollDie(100);
      if (pctRoll > shadowOutcome.realityPercent) {
        shadowNonDamagingConditionsBlocked = true;
        notes.push(`Disbelieved shadow nondamaging effect avoided (d% ${pctRoll} > ${shadowOutcome.realityPercent}%)`);
      }
    }
  }

  const fomBlocksCondition = (condId: string): boolean => {
    if (!spellProtections?.freedomOfMovement.active) return false;
    const norm = condId.trim().toLowerCase();
    return norm === "paralyzed" || norm === "grappled" || norm === "entangled";
  };

  for (const cond of conditions) {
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

    if (shouldApply && shadowNonDamagingConditionsBlocked) {
      shouldApply = false;
    }

    if (shouldApply && fomBlocksCondition(cond.conditionId)) {
      notes.push(`Freedom of Movement blocked ${formatConditionLabel(cond)}`);
      shouldApply = false;
    }

    if (shouldApply) {
      if (targetConditionImmunity.length > 0 && isConditionOrTraitImmune(cond.conditionId, targetConditionImmunity)) {
        notes.push(`Target is immune to ${formatConditionLabel(cond)}`);
        continue;
      }
      appliedConditions.push({
        conditionId: cond.conditionId,
        label: formatConditionLabel(cond),
        ...(cond.duration !== undefined ? { duration: cond.duration } : {}),
      });
    }
  }

  return {
    damage: damageResult,
    finalHpDamage,
    hpHealAmount,
    ...(polarityOutcome ? { polarityOutcome } : {}),
    appliedConditions,
  };
}

/**
 * Resolves a single spell or AoE cast against all disposition-filtered targets.
 */
export function resolveSpellCast(input: SpellCastInput): SpellCastResolution {
  const rng = normalizeRng(input.rng);
  const targetFilter = input.targetFilter ?? "all";
  const saveResolutionMode: SpellSaveResolutionMode = input.saveResolutionMode ?? "auto-all";
  const spBonus = Math.trunc(input.caster.spellPenetrationBonus ?? 0);
  const casterLevel = Math.max(0, Math.trunc(input.caster.casterLevel));
  const casterIsNpc = Boolean(input.caster.isNpc);
  const rawParts = (input.damageParts ?? []).map((p) => ({ ...p }));
  const conditions = (input.conditions ?? []).map((c) => ({ ...c }));

  const { included, skipped } = filterTargetsByDisposition(
    input.targets,
    targetFilter,
    input.excludedTargetIds ?? [],
  );

  // CRB pp. 340-341: Shadow Magic spells ALWAYS allow Spell Resistance (`SR: yes`), even when mimicking `SR: no`.
  const effectiveSrApplies = Boolean(input.sr || input.shadowMagic);

  // Cast-time lockout enforcement: Antimagic Field (CRB p. 241), Rage / Bloodrage (unless Bloodcasting) /
  // Inspired Rage (CRB p. 33, ACG pp. 17, 49), Polymorph V/S/M restrictions (CRB p. 212), and Psychic emotion (OA p. 144).
  const casterOpts = new Set<string>(
    input.caster.activeOptions
      ? [...input.caster.activeOptions].map((o) => String(o).trim().toLowerCase())
      : [],
  );
  const makeBlockedResolution = (reason: string, analytics: ShadowCastResult | null = null): SpellCastResolution => ({
    spellId: input.id ?? input.spellName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    spellName: input.spellName,
    spellLevel: Math.max(0, Math.trunc(input.spellLevel)),
    school: input.school ?? null,
    img: input.img ?? null,
    caster: {
      id: input.caster.id ?? "caster",
      name: input.caster.name,
      ...(input.caster.publicName ? { publicName: input.caster.publicName } : {}),
      casterLevel,
      spellPenetrationBonus: spBonus,
      isNpc: casterIsNpc,
    },
    ...(input.spellContext ? { spellContext: input.spellContext } : {}),
    srApplies: effectiveSrApplies,
    saveSpec: input.save ?? null,
    saveResolutionMode,
    targetFilter,
    rawDamageTotal: 0,
    rawDamageParts: [],
    conditions: [],
    shadowMagic: input.shadowMagic ?? null,
    shadowAnalytics: analytics,
    metamagicSummary: input.metamagicSummary ?? null,
    damageFormulaLabel: input.damageFormulaLabel ?? null,
    outcomes: [],
    skippedTargets: skipped,
    blocked: true,
    blockedReason: reason,
    effectUuid: input.effectUuid ?? null,
    effectLabel: input.effectLabel ?? null,
    template: input.template ?? null,
    originalBookVerified: false,
  });

  if (
    input.inAntimagicField
    || input.caster.inAntimagicField
    || casterOpts.has("self:condition:antimagic-field")
    || casterOpts.has("in-antimagic-field")
  ) {
    return makeBlockedResolution("Spellcasting is suppressed inside an Antimagic Field (CRB p. 241).");
  }

  const casterIsRaging = Boolean(
    input.caster.isRaging
    || casterOpts.has("self:mode:rage")
    || casterOpts.has("self:condition:raging")
    || casterOpts.has("self:condition:rage"),
  );
  const casterIsInspiredRage = Boolean(
    input.caster.isInspiredRage
    || input.caster.acceptedInspiredRage
    || casterOpts.has("self:mode:inspired-rage")
    || casterOpts.has("self:condition:inspired-rage"),
  );
  const casterIsBloodraging = Boolean(
    input.caster.isBloodraging
    || casterOpts.has("self:mode:bloodrage")
    || casterOpts.has("self:condition:bloodrage"),
  );
  const casterHasBloodcasting = Boolean(
    input.caster.hasBloodcasting
    || casterOpts.has("self:feature:bloodcasting"),
  );
  const isBloodragerSpell = input.isBloodragerSpell ?? input.caster.isBloodragerSpell ?? true;

  if (casterIsRaging) {
    return makeBlockedResolution("Cannot cast spells while Raging (CRB p. 33).");
  }
  if (casterIsInspiredRage) {
    return makeBlockedResolution("Cannot cast spells while accepting Skald Inspired Rage (ACG p. 49).");
  }
  if (casterIsBloodraging && !(casterHasBloodcasting && isBloodragerSpell)) {
    return makeBlockedResolution(
      casterHasBloodcasting
        ? "Bloodcasting permits only Bloodrager spells while Bloodraging (ACG p. 17)."
        : "Cannot cast spells while Bloodraging without Bloodcasting (ACG p. 17).",
    );
  }

  if (input.caster.polymorphRestrictions && input.components) {
    const poly = input.caster.polymorphRestrictions;
    const comp = input.components;
    if (comp.verbal && poly.canSpeak === false) {
      return makeBlockedResolution("Polymorph form cannot provide Verbal (V) component (CRB p. 212).");
    }
    if (comp.somatic && poly.canPerformSomatic === false) {
      return makeBlockedResolution("Polymorph form cannot provide Somatic (S) component (CRB p. 212).");
    }
    if ((comp.costlyMaterial || comp.focus) && poly.canAccessMaterialComponents === false) {
      return makeBlockedResolution("Melded gear blocks costly Material/Focus component while polymorphed (CRB p. 212).");
    }
    if (
      comp.material
      && poly.canAccessMaterialComponents === false
      && !poly.canBypassInexpensiveMaterials
    ) {
      return makeBlockedResolution("Melded gear blocks Material (M) component without Eschew Materials (CRB p. 212).");
    }
  }

  if (input.components?.emotion && input.caster.statuses && input.caster.statuses.length > 0) {
    const emotionRes = evaluatePsychicEmotionRestriction(input.caster.statuses, true);
    if (!emotionRes.allowed) {
      return makeBlockedResolution(emotionRes.reason ?? "Blocked by Psychic emotion component restriction (OA p. 144).");
    }
  }

  let shadowAnalytics: ShadowCastResult | null = null;
  let shadowDisbeliefDc = 0;
  let shadowEffectiveReality = 1.0;

  if (input.shadowMagic) {
    const sm = input.shadowMagic;
    const shadowIsDamaging = sm.isDamaging ?? (rawParts.length > 0);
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
      extraMetamagicAdjustment: sm.extraMetamagicAdjustment,
      extraDcBonus: sm.extraDcBonus,
      dcOverride: shadowDisbeliefDc,
      mimickedSpellLevel: sm.mimickedSpellLevel,
      metamagicReducer: sm.metamagicReducer,
      metamagicRod: sm.metamagicRod,
      isDamaging: shadowIsDamaging,
    });

    // Master Spec v2.5 L4.4 (Tier3Systems.lean:281, Tier5Unified.lean:120):
    // Enforce cast-time shadow legality gate BEFORE emitting any target damage or outcomes!
    if (!shadowAnalytics.legal) {
      return makeBlockedResolution(
        shadowAnalytics.blockedReason ?? "Illegal shadow magic spell cast.",
        shadowAnalytics,
      );
    }
  }

  const outcomes: TargetSpellOutcome[] = [];
  const isAreaEffect = Boolean(input.isAreaEffect || input.template);
  const spellDescriptors = (input.spellContext?.descriptors ?? [])
    .map((d) => String(d ?? "").trim().toLowerCase())
    .filter(Boolean);
  const isMindAffectingSpell =
    spellDescriptors.includes("mind-affecting") || spellDescriptors.includes("mindaffecting");
  const isDeathSpell = spellDescriptors.includes("death");
  const isSleepSpell =
    spellDescriptors.includes("sleep") || /^(sleep|deep slumber)$/i.test(input.spellName.trim());
  const isMentalControlSpell =
    spellDescriptors.includes("charm") || spellDescriptors.includes("compulsion");
  const isNegativeEnergySpell =
    spellDescriptors.includes("negative")
    || rawParts.some((p) => String(p.damageType ?? "").trim().toLowerCase() === "negative")
    || input.energyPolarity === "harm-living-heal-undead";
  const isInfoDivinationSpell = String(input.school ?? "").trim().toLowerCase().startsWith("div");
  const isMagicMissile = Boolean(
    input.isMagicMissile || /^magic\s+missile$/i.test(input.spellName.trim()),
  );

  for (const target of included) {
    const disposition = normalizeDisposition(target.disposition);
    const isNpc = target.isNpc ?? disposition !== "friendly";
    const hidden = Boolean(target.hidden);
    const publicName = target.publicName ?? target.name;
    const targetUuid = target.targetUuid ?? null;
    const targetSr = Math.max(0, Math.trunc(target.sr ?? 0));
    const notes: string[] = [];
    const targetCondImm = target.conditionImmunity ?? [];
    const creatureTypesLower = (target.defenses?.creatureTypes ?? []).map((t) => String(t).trim().toLowerCase());
    const targetIsUndead = Boolean(
      target.isUndead || target.defenses?.isUndead || creatureTypesLower.includes("undead"),
    );
    const targetIsConstruct = Boolean(
      target.isConstruct || target.defenses?.isConstruct || creatureTypesLower.includes("construct"),
    );
    const targetIsPlant = creatureTypesLower.includes("plant");
    const targetIsOoze = creatureTypesLower.includes("ooze");
    // Bestiary p. 310: Vermin are mindless (immune to mind-affecting) unless explicitly intelligent (`mindless === false`).
    const targetIsMindlessVermin = creatureTypesLower.includes("vermin") && target.mindless !== false;
    const targetIsObject = Boolean(target.isObject || creatureTypesLower.includes("object"));
    const targetProtections = target.spellProtections;

    const rawTargetImmuneMindAffecting = Boolean(
      target.mindless
      || targetIsUndead
      || targetIsConstruct
      || targetIsPlant
      || targetIsOoze
      || targetIsMindlessVermin
      || isConditionOrTraitImmune("mind-affecting", targetCondImm),
    );

    // Mesmerist Hypnotic Stare (`-2` / `-3` Will) & Psychic Inception (50% mind-affecting immunity bypass, OA pp. 39-43).
    const activeStareInput =
      target.mesmeristStare
      ?? (input.mesmeristStare && (!input.mesmeristStare.targetIds || input.mesmeristStare.targetIds.includes(target.id))
        ? input.mesmeristStare
        : null);
    const mesmeristStareResult = activeStareInput
      ? evaluateMesmeristStare({
          mesmeristLevel: activeStareInput.mesmeristLevel,
          targetStaredAt: activeStareInput.targetStaredAt ?? true,
          triggerSource: "mesmerist",
          ...(activeStareInput.rangeFt !== undefined ? { rangeFt: activeStareInput.rangeFt } : {}),
          targetImmuneMindAffecting: rawTargetImmuneMindAffecting,
          hasPsychicInception: activeStareInput.hasPsychicInception,
        })
      : null;
    const stareWillPenalty = mesmeristStareResult?.hypnoticStareActive
      ? mesmeristStareResult.willSavePenalty
      : 0;
    if (stareWillPenalty < 0) {
      notes.push(`Mesmerist Hypnotic Stare (${stareWillPenalty} Will)`);
    }

    const targetState: TargetSpellResolutionState = {
      saves: { ...target.saves },
      sr: targetSr,
      ...(target.willing !== undefined ? { willing: target.willing } : {}),
      ...(target.lowersSr !== undefined ? { lowersSr: target.lowersSr } : {}),
      ...(target.defenses ? { defenses: target.defenses } : {}),
      ...(targetCondImm.length > 0 ? { conditionImmunity: targetCondImm } : {}),
      ...(target.mindless ? { mindless: true } : {}),
      ...(target.isUndead !== undefined ? { isUndead: target.isUndead } : {}),
      ...(target.negativeEnergyAffinity !== undefined ? { negativeEnergyAffinity: target.negativeEnergyAffinity } : {}),
      ...(target.isConstruct !== undefined ? { isConstruct: target.isConstruct } : {}),
      ...(target.currentHp !== undefined ? { currentHp: target.currentHp } : {}),
      ...(target.maxHp !== undefined ? { maxHp: target.maxHp } : {}),
      ...(targetProtections ? { spellProtections: targetProtections } : {}),
    };

    // 0. Antimagic Field / Creature-type / Swarm / Protective-Buff / Shield / Condition Spell Immunities
    let spellImmunityReason: string | null = null;
    if (target.inAntimagicField) {
      spellImmunityReason = "Target is inside an Antimagic Field (CRB p. 241)";
    }
    if (!spellImmunityReason && isMagicMissile && target.hasShieldSpell) {
      spellImmunityReason = "Blocked by Shield spell (CRB p. 342)";
    }
    if (!spellImmunityReason && !isAreaEffect && target.defenses?.swarmSize) {
      const swarmDef = evaluateSwarmDefenses({
        constituentSize: target.defenses.swarmSize,
        isHiveMindOrIntelligent: !target.mindless,
      });
      if (swarmDef && isSwarmImmuneToSingleTargetSpell(swarmDef, { isMindAffecting: isMindAffectingSpell })) {
        spellImmunityReason = "Swarm is immune to single-target spells";
      }
    }
    if (!spellImmunityReason && isMindAffectingSpell && rawTargetImmuneMindAffecting) {
      if (mesmeristStareResult?.hypnoticStareActive && mesmeristStareResult.psychicInceptionActive) {
        const inceptionRoll = activeStareInput?.psychicInceptionRoll ?? rng.rollDie(100);
        if (inceptionRoll <= mesmeristStareResult.mindAffectingEffectChancePct) {
          notes.push(
            `Mesmerist Psychic Inception bypassed mind-affecting immunity (d% ${inceptionRoll} <= ${mesmeristStareResult.mindAffectingEffectChancePct}%)`,
          );
        } else {
          spellImmunityReason = `Mesmerist Psychic Inception 50% check failed (d% ${inceptionRoll} > ${mesmeristStareResult.mindAffectingEffectChancePct}%)`;
        }
      } else {
        spellImmunityReason = "Target is immune to mind-affecting effects";
      }
    }
    if (!spellImmunityReason && isDeathSpell && (targetIsUndead || targetIsConstruct)) {
      spellImmunityReason = "Target is immune to death effects";
    }
    if (!spellImmunityReason && isSleepSpell && isConditionOrTraitImmune("sleep", targetCondImm)) {
      spellImmunityReason = "Target is immune to sleep effects";
    }
    // Protective buff immunities from `evaluateSpellDefenseProtections` (CRB pp. 264, 314, 327)
    if (
      !spellImmunityReason
      && targetProtections?.deathWard.blocksNegativeEnergy
      && isNegativeEnergySpell
      && !targetIsUndead
      && !target.negativeEnergyAffinity
    ) {
      spellImmunityReason = "Death Ward blocks negative energy and energy drain (CRB p. 264)";
    }
    if (
      !spellImmunityReason
      && targetProtections?.mindBlank.blocksInfoDivination
      && isInfoDivinationSpell
    ) {
      spellImmunityReason = "Mind Blank blocks information-gathering divination (CRB p. 314)";
    }
    if (
      !spellImmunityReason
      && targetProtections?.protectionFromAlignment.blocksMentalControl
      && isMentalControlSpell
    ) {
      spellImmunityReason = "Protection from Alignment blocks mental control (CRB p. 327)";
    }
    if (spellImmunityReason) {
      notes.push(spellImmunityReason);
      outcomes.push({
        targetId: target.id,
        targetUuid,
        targetName: target.name,
        publicName,
        disposition,
        hidden,
        isNpc,
        affected: false,
        sr: {
          checked: false,
          status: effectiveSrApplies ? (targetSr > 0 ? "not-applicable" : "no-sr") : "not-applicable",
          targetSr,
          natural: null,
          casterLevel,
          spellPenetrationBonus: spBonus,
          total: null,
          overcome: false,
        },
        shadow: null,
        save: null,
        damage: null,
        rawDamageParts: rawParts,
        finalHpDamage: 0,
        appliedConditions: [],
        notes,
        targetState,
      });
      continue;
    }

    // 1. Spell Resistance Check (CRB pp. 340-341: Shadow Magic ALWAYS allows SR even if `input.sr === false`).
    let srOutcome: SpellResistanceOutcome;
    if (!effectiveSrApplies) {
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
        targetUuid,
        targetName: target.name,
        publicName,
        disposition,
        hidden,
        isNpc,
        affected: false,
        sr: srOutcome,
        shadow: null,
        save: skippedSave,
        damage: null,
        rawDamageParts: rawParts,
        finalHpDamage: 0,
        appliedConditions: [],
        notes,
        targetState,
      });
      continue;
    }

    // 2. Shadow Magic Disbelief Check (CRB pp. 340-341: willing allies get 100% reality;
    //    objects automatically disbelieve; nondamaging Shadow Evocation uses `disbelievedMultiplier` = 0%;
    //    defer PC disbelief in prompt modes instead of eagerly auto-rolling!)
    let shadowOutcome: ShadowDisbeliefOutcome | null = null;
    if (input.shadowMagic && shadowAnalytics) {
      const willing = Boolean(target.willing);
      const disbelievedMult = shadowAnalytics.disbelievedMultiplier;
      const effectiveWillForShadow = target.saves.will + stareWillPenalty;
      const shouldDeferDisbelief =
        !willing
        && !targetIsObject
        && target.preRolled?.disbelief === undefined
        && (saveResolutionMode === "prompt-all" || (saveResolutionMode === "auto-npc-prompt-pc" && !isNpc));
      if (targetIsObject) {
        const realityPercent = Math.round(disbelievedMult * 100);
        shadowOutcome = {
          active: true,
          status: "resolved",
          spellKey: shadowAnalytics.spellKey,
          spellName: shadowAnalytics.spellName,
          solidShadows: shadowAnalytics.solidShadows,
          legal: shadowAnalytics.legal,
          blockedReason: shadowAnalytics.blockedReason,
          effectiveSlotLevel: shadowAnalytics.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: false,
          checked: false,
          natural: null,
          willBonus: effectiveWillForShadow,
          total: null,
          disbelieved: true,
          baseReality: shadowAnalytics.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: disbelievedMult,
          realityPercent,
          originalBookVerified: false,
        };
        notes.push(`Object automatically disbelieves shadow spell (${realityPercent}% reality, CRB pp. 340-341)`);
      } else if (willing) {
        shadowOutcome = {
          active: true,
          status: "willing",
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
          willBonus: effectiveWillForShadow,
          total: null,
          disbelieved: false,
          baseReality: shadowAnalytics.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: 1.0,
          realityPercent: 100,
          originalBookVerified: false,
        };
        notes.push("Willing target accepts shadow spell at 100% reality");
      } else if (shouldDeferDisbelief) {
        shadowOutcome = {
          active: true,
          status: "pending",
          spellKey: shadowAnalytics.spellKey,
          spellName: shadowAnalytics.spellName,
          solidShadows: shadowAnalytics.solidShadows,
          legal: shadowAnalytics.legal,
          blockedReason: shadowAnalytics.blockedReason,
          effectiveSlotLevel: shadowAnalytics.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: false,
          checked: false,
          natural: null,
          willBonus: effectiveWillForShadow,
          total: null,
          disbelieved: false,
          baseReality: shadowAnalytics.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: 1.0,
          realityPercent: 100,
          originalBookVerified: false,
        };
      } else {
        const roll = rollSavingThrow(
          "will",
          shadowDisbeliefDc,
          effectiveWillForShadow,
          rng,
          target.preRolled?.disbelief,
        );
        const disbelieved = roll.passed;
        const realityMultiplier = disbelieved ? disbelievedMult : 1.0;
        const realityPercent = Math.round(realityMultiplier * 100);
        shadowOutcome = {
          active: true,
          status: "resolved",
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
          willBonus: effectiveWillForShadow,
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

    // 2b. Weaponlike Spell Touch Attack / Multi-Ray Resolution (CRB pp. 184, 337)
    let touchAttacks: SpellTouchProjectileOutcome[] | undefined;
    let mirrorImagesRemaining: number | undefined;
    let effectiveDamagePartsForTarget: readonly DamagePart[] = rawParts;
    let touchHitAny = true;
    let multiRayDamageOverride: { damage: DamageResolutionResult | null; finalHpDamage: number } | null = null;

    if (input.touchAttack) {
      const ta = input.touchAttack;
      const projCount = Math.max(1, Math.trunc(ta.projectileCount ?? input.projectileCount ?? 1));
      const targetTouchAc = typeof target.touchAc === "number" && Number.isFinite(target.touchAc)
        ? Math.trunc(target.touchAc)
        : 10;
      const critThreatMin = Math.max(2, Math.min(20, Math.trunc(ta.critThreatMin ?? 20)));
      const critMultiplier = Math.max(2, Math.trunc(ta.critMultiplier ?? 2));
      const attackMode = ta.attackMode ?? (ta.kind === "melee-touch" ? "melee" : "ranged");
      let currentImages = Math.max(0, Math.min(8, Math.trunc(target.mirrorImages ?? 0)));
      const concealmentSources: readonly ConcealmentSourceSpec[] = target.concealmentSources ?? [];
      const combatRngAdapter = { rollDie: (sides: number) => rng.rollDie(sides) };
      const preAttackRolls = target.preRolled?.attackRolls ?? [];
      let preRollIdx = 0;
      const nextAttackD20 = (): number => {
        if (preRollIdx < preAttackRolls.length) {
          const v = preAttackRolls[preRollIdx]!;
          preRollIdx += 1;
          return Math.max(1, Math.min(20, Math.trunc(v)));
        }
        return rng.rollDie(20);
      };

      touchAttacks = [];
      let hitCount = 0;
      let totalRayFinalHp = 0;
      let lastRayDamageResult: DamageResolutionResult | null = null;
      const combinedPartBreakdowns: DamageResolutionResult["partBreakdowns"][number][] = [];
      let volleyPrecisionApplied = false;
      const shadowPending = shadowOutcome?.status === "pending";

      for (let pIdx = 0; pIdx < projCount; pIdx += 1) {
        const nat = nextAttackD20();
        const total = nat + Math.trunc(ta.bonus);
        const hitsAc = nat === 1 ? false : (nat === 20 ? true : total >= targetTouchAc);
        let concealmentMissChance = 0;
        let concealmentMissed = false;
        let unseenInDarknessOrFog = false;
        let mirrorImageOutcome: string | null = null;
        let hitRealTarget = hitsAc;
        let critThreat = false;
        let critConfirmNatural: number | null = null;
        let critConfirmed = false;
        let appliedCritMult = 1;
        let projFinalHp = 0;

        if (concealmentSources.length > 0 || ta.counters?.attackerBlinded) {
          const concRes = evaluateConcealmentMissChance({
            sources: concealmentSources,
            attackMode,
            requiresAttackRoll: true,
            counters: ta.counters,
            ...(hitsAc ? { rng: combatRngAdapter } : {}),
          });
          unseenInDarknessOrFog = concRes.evaluatedSources.some(
            (s) =>
              s.effectivePercent >= 50
              && (
                s.kind === "darkness"
                || s.kind === "magicalDarkness"
                || (s.kind === "customPercent" && /fog|smoke|dark|obscur|unseen/i.test(s.label))
              ),
          );
          if (hitsAc) {
            concealmentMissChance = concRes.effectiveMissChance;
            if (concRes.missed === true) {
              concealmentMissed = true;
              hitRealTarget = false;
            }
          }
        }

        if (currentImages > 0 && !concealmentMissed) {
          const missMargin = hitsAc ? 0 : Math.max(1, targetTouchAc - total);
          const miRes = evaluateMirrorImageHit({
            currentImages,
            attackHitsTargetAc: hitsAc,
            missMargin,
            isAreaEffect: false,
            isMagicMissile: false,
            attackerHasTrueSeeing: ta.counters?.trueSeeing,
            attackerHasBlindsight: ta.counters?.blindsight,
            attackerEyesClosedOrBlinded: Boolean(ta.counters?.attackerBlinded || unseenInDarknessOrFog),
            targetInvisible: target.invisible,
            attackerSeesInvisible: ta.counters?.seeInvisibility,
            rng: combatRngAdapter,
          });
          mirrorImageOutcome = miRes.outcome;
          currentImages = miRes.imagesRemaining;
          if (miRes.outcome === "hits-image") {
            hitRealTarget = false;
          }
        }

        if (hitRealTarget) {
          hitCount += 1;
          critThreat = nat >= critThreatMin;
          if (critThreat && !target.defenses?.immuneCritical) {
            critConfirmNatural = nextAttackD20();
            const confirmTotal = critConfirmNatural + Math.trunc(ta.bonus);
            critConfirmed = critConfirmNatural === 20
              || (critConfirmNatural !== 1 && confirmTotal >= targetTouchAc);
            if (critConfirmed) {
              appliedCritMult = critMultiplier;
              notes.push(`Ray #${pIdx + 1} confirmed critical hit (×${critMultiplier})`);
            }
          }

          if (!shadowPending) {
            const baseProjParts = ta.projectileDamageParts?.[pIdx] ?? rawParts;
            const realityMult = shadowOutcome ? shadowOutcome.realityMultiplier : 1.0;
            // CRB p. 184 & Paizo Volley FAQ: Precision damage NEVER multiplies on critical hits
            // and applies strictly ONCE per multi-ray volley (to the first hitting ray only!).
            const scaledProjParts: DamagePart[] = [];
            let rayUsedPrecision = false;
            for (const part of baseProjParts) {
              if (part.isPrecision) {
                if (volleyPrecisionApplied) continue;
                rayUsedPrecision = true;
                const baseAmt = Math.max(0, Math.floor(part.amount));
                scaledProjParts.push({
                  ...part,
                  amount: realityMult === 1.0 ? baseAmt : Math.floor(baseAmt * realityMult),
                });
              } else {
                const critAmt = Math.max(0, Math.floor(part.amount)) * appliedCritMult;
                scaledProjParts.push({
                  ...part,
                  amount: realityMult === 1.0 ? critAmt : Math.floor(critAmt * realityMult),
                });
              }
            }
            if (rayUsedPrecision) {
              volleyPrecisionApplied = true;
            }
            if (scaledProjParts.length > 0 && (!input.energyPolarity || input.energyPolarity === "none") && !input.save) {
              const rayRes = resolveDamage(
                {
                  parts: scaledProjParts,
                  isSpellOrSupernatural: true,
                  isMagical: true,
                  isAreaEffect: false,
                  ...(spellDescriptors.length > 0 ? { traits: spellDescriptors } : {}),
                  ...(!effectiveSrApplies ? { ignoresDR: false } : {}),
                },
                target.defenses ?? {},
              );
              projFinalHp = rayRes.finalHpDamage;
              totalRayFinalHp += projFinalHp;
              lastRayDamageResult = rayRes;
              for (const pb of rayRes.partBreakdowns) combinedPartBreakdowns.push(pb);
            }
          }
        }

        touchAttacks.push({
          projectileIndex: pIdx,
          natural: nat,
          attackBonus: Math.trunc(ta.bonus),
          total,
          targetTouchAc,
          hitsAc,
          concealmentMissChance,
          concealmentMissed,
          mirrorImageOutcome,
          hitRealTarget,
          critThreat,
          critConfirmNatural,
          critConfirmed,
          critMultiplier: appliedCritMult,
          finalHpDamage: projFinalHp,
        });
      }

      mirrorImagesRemaining = currentImages;
      touchHitAny = hitCount > 0;
      if (!touchHitAny) {
        effectiveDamagePartsForTarget = [];
        notes.push("Touch attack missed");
      } else if (shadowPending) {
        multiRayDamageOverride = null;
      } else if (!input.save && (!input.energyPolarity || input.energyPolarity === "none")) {
        multiRayDamageOverride = {
          damage: lastRayDamageResult
            ? {
                ...lastRayDamageResult,
                finalHpDamage: totalRayFinalHp,
                partBreakdowns: combinedPartBreakdowns,
              }
            : null,
          finalHpDamage: totalRayFinalHp,
        };
      } else {
        // Scale parts for single-save/polarity touch spells (e.g., Disintegrate, Harm, Inflict); never multiply precision!
        const hitRay = touchAttacks.find((r) => r.hitRealTarget)!;
        const mult = hitRay.critMultiplier;
        effectiveDamagePartsForTarget = mult > 1
          ? rawParts.map((p) => ({
              ...p,
              amount: p.isPrecision
                ? Math.max(0, Math.floor(p.amount))
                : Math.max(0, Math.floor(p.amount)) * mult,
            }))
          : rawParts;
      }
    } else if (
      isMagicMissile
      && Array.isArray(input.projectileDamageParts)
      && input.projectileDamageParts.length > 1
    ) {
      // Multi-missile Magic Missile: aggregate all missiles' force damage parts cleanly
      effectiveDamagePartsForTarget = input.projectileDamageParts.flat();
    }

    if (input.touchAttack && !touchHitAny) {
      outcomes.push({
        targetId: target.id,
        targetUuid,
        targetName: target.name,
        publicName,
        disposition,
        hidden,
        isNpc,
        affected: false,
        sr: srOutcome,
        shadow: shadowOutcome,
        save: null,
        damage: null,
        rawDamageParts: rawParts,
        finalHpDamage: 0,
        touchAttacks,
        ...(mirrorImagesRemaining !== undefined ? { mirrorImagesRemaining } : {}),
        appliedConditions: [],
        notes,
        targetState,
      });
      continue;
    }

    // 3. Primary Saving Throw (Fort / Ref / Will) with protective buff bonuses (Death Ward +4 morale, Mind Blank +8 res, Prot +2 res)
    let saveOutcome: SavingThrowOutcome | null = null;
    let protectionSaveBonus = 0;
    if (targetProtections) {
      if (isDeathSpell && targetProtections.deathWard.moraleBonusVsDeathEffects > 0) {
        protectionSaveBonus += targetProtections.deathWard.moraleBonusVsDeathEffects;
        notes.push(`Death Ward +${targetProtections.deathWard.moraleBonusVsDeathEffects} morale vs death`);
      }
      if (isMindAffectingSpell && targetProtections.mindBlank.resistanceBonusAddedVsMindAffecting > 0) {
        protectionSaveBonus += targetProtections.mindBlank.resistanceBonusAddedVsMindAffecting;
        notes.push(`Mind Blank +${targetProtections.mindBlank.resistanceBonusAddedVsMindAffecting} resistance vs mind-affecting`);
      }
      if (targetProtections.protectionFromAlignment.resistanceSaveBonusAdded > 0) {
        protectionSaveBonus += targetProtections.protectionFromAlignment.resistanceSaveBonusAdded;
        notes.push(`Protection from Alignment +${targetProtections.protectionFromAlignment.resistanceSaveBonusAdded} resistance`);
      }
    }

    if (input.save) {
      const saveSpec = input.save;
      const saveBonus =
        target.saves[saveSpec.type]
        + protectionSaveBonus
        + (saveSpec.type === "will" ? stareWillPenalty : 0);
      const shouldDeferSave =
        target.preRolled?.save === undefined && (
          saveResolutionMode === "prompt-all" ||
          (saveResolutionMode === "auto-npc-prompt-pc" && !isNpc)
        );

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
      } else if (shouldDeferSave) {
        saveOutcome = {
          checked: false,
          status: "pending",
          saveType: saveSpec.type,
          dc: saveSpec.dc,
          effect: saveSpec.effect,
          natural: null,
          saveBonus,
          total: null,
          autoResult: null,
        };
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
      }
    }

    // 4 & 5. Damage + Condition Resolution (deferred cleanly while save or shadow disbelief is "pending")
    const evaluated = multiRayDamageOverride && shadowOutcome?.status !== "pending"
      ? {
          ...evaluateTargetDamageAndConditions(
            [],
            conditions,
            input.shadowMagic ?? null,
            target.defenses,
            saveOutcome,
            input.save ?? null,
            shadowOutcome,
            rng,
            notes,
            undefined,
            effectiveSrApplies,
            isAreaEffect,
            spellDescriptors,
            targetCondImm,
            targetProtections,
          ),
          damage: multiRayDamageOverride.damage,
          finalHpDamage: multiRayDamageOverride.finalHpDamage,
        }
      : evaluateTargetDamageAndConditions(
          effectiveDamagePartsForTarget,
          conditions,
          input.shadowMagic ?? null,
          target.defenses,
          saveOutcome,
          input.save ?? null,
          shadowOutcome,
          rng,
          notes,
          input.energyPolarity && input.energyPolarity !== "none"
            ? {
              energyPolarity: input.energyPolarity,
              ...(input.minHpFloor !== undefined ? { minHpFloor: input.minHpFloor } : {}),
              targetInfo: {
                isUndead: target.isUndead,
                negativeEnergyAffinity: target.negativeEnergyAffinity,
                isConstruct: target.isConstruct,
                currentHp: target.currentHp,
                maxHp: target.maxHp,
              },
            }
            : undefined,
          effectiveSrApplies,
          isAreaEffect,
          spellDescriptors,
          targetCondImm,
          targetProtections,
        );

    outcomes.push({
      targetId: target.id,
      targetUuid,
      targetName: target.name,
      publicName,
      disposition,
      hidden,
      isNpc,
      affected: true,
      sr: srOutcome,
      shadow: shadowOutcome,
      save: saveOutcome,
      damage: evaluated.damage,
      rawDamageParts: rawParts,
      finalHpDamage: evaluated.finalHpDamage,
      ...(evaluated.hpHealAmount > 0 ? { hpHealAmount: evaluated.hpHealAmount } : {}),
      ...(evaluated.polarityOutcome ? { polarityOutcome: evaluated.polarityOutcome } : {}),
      ...(touchAttacks ? { touchAttacks } : {}),
      ...(mirrorImagesRemaining !== undefined ? { mirrorImagesRemaining } : {}),
      appliedConditions: evaluated.appliedConditions,
      notes,
      targetState,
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
      ...(input.caster.publicName ? { publicName: input.caster.publicName } : {}),
      casterLevel,
      spellPenetrationBonus: spBonus,
      isNpc: casterIsNpc,
    },
    ...(input.spellContext ? { spellContext: input.spellContext } : {}),
    srApplies: effectiveSrApplies,
    saveSpec: input.save ?? null,
    saveResolutionMode,
    targetFilter,
    rawDamageTotal: rawParts.reduce(
      (sum, part) => sum + Math.max(0, Math.floor(part.amount)),
      0,
    ),
    rawDamageParts: rawParts,
    conditions,
    shadowMagic: input.shadowMagic ?? null,
    shadowAnalytics,
    metamagicSummary: input.metamagicSummary ?? null,
    damageFormulaLabel: input.damageFormulaLabel ?? null,
    ...(input.energyPolarity && input.energyPolarity !== "none" ? { energyPolarity: input.energyPolarity } : {}),
    ...(input.minHpFloor !== undefined ? { minHpFloor: input.minHpFloor } : {}),
    ...(isAreaEffect ? { isAreaEffect: true } : {}),
    outcomes,
    skippedTargets: skipped,
    effectUuid: input.effectUuid ?? null,
    effectLabel: input.effectLabel ?? null,
    template: input.template ?? null,
    originalBookVerified: false,
  };
}

/**
 * Pure deterministic state transition for an interactive Spell Resistance caster-level roll
 * (`1d20 + CL + SP >= SR`) against a specific target row on a spell resolution.
 */
export function applyTargetSrRoll(
  resolution: SpellCastResolution,
  targetId: string,
  natural: number,
  options: {
    readonly rng?: SpellRngInput;
    readonly autoResolveSave?: boolean;
    /** Explicit override allowing re-rolling an already-resolved SR check (defaults to `false`). */
    readonly forceOverwrite?: boolean;
  } = {},
): SpellCastResolution {
  const rng = normalizeRng(options.rng);
  const clampedNat = Math.max(1, Math.min(20, Math.trunc(natural)));

  let changed = false;
  const nextOutcomes = resolution.outcomes.map((outcome) => {
    if (outcome.targetId !== targetId && outcome.targetUuid !== targetId) return outcome;
    if (!resolution.srApplies) return outcome;
    if (!options.forceOverwrite && outcome.sr.status !== "pending") return outcome;
    const targetSr = outcome.targetState?.sr ?? outcome.sr.targetSr;
    if (targetSr <= 0) return outcome;

    changed = true;
    const total = clampedNat + resolution.caster.casterLevel + resolution.caster.spellPenetrationBonus;
    const overcome = total >= targetSr;
    const srOutcome: SpellResistanceOutcome = {
      checked: true,
      status: overcome ? "overcome" : "resisted",
      targetSr,
      natural: clampedNat,
      casterLevel: resolution.caster.casterLevel,
      spellPenetrationBonus: resolution.caster.spellPenetrationBonus,
      total,
      overcome,
    };

    const notes = outcome.notes.filter((n) => n !== "Spell resisted by SR");
    if (!overcome) {
      notes.push("Spell resisted by SR");
      const skippedSave: SavingThrowOutcome | null = resolution.saveSpec
        ? {
          checked: false,
          status: "skipped-sr",
          saveType: resolution.saveSpec.type,
          dc: resolution.saveSpec.dc,
          effect: resolution.saveSpec.effect,
          natural: null,
          saveBonus: outcome.save?.saveBonus ?? outcome.targetState?.saves[resolution.saveSpec.type] ?? 0,
          total: null,
          autoResult: null,
        }
        : null;
      return {
        ...outcome,
        affected: false,
        sr: srOutcome,
        save: skippedSave,
        damage: null,
        finalHpDamage: 0,
        appliedConditions: [],
        notes,
      };
    }

    // SR overcome: evaluate Shadow disbelief (CRB p. 340: overcoming SR triggers Shadow Will disbelief!)
    let nextShadow: ShadowDisbeliefOutcome | null = outcome.shadow;
    if (resolution.shadowMagic && resolution.shadowAnalytics && !nextShadow) {
      const sm = resolution.shadowMagic;
      const sa = resolution.shadowAnalytics;
      const shadowEffectiveReality = effectiveRealityFraction(sm.spellKey, Boolean(sm.solidShadows));
      const shadowDisbeliefDc = computeShadowDC({
        spellKey: sm.spellKey,
        casterStatMod: sm.casterStatMod ?? 0,
        spellFocusBonus: sm.spellFocusBonus ?? 0,
        extraDcBonus: sm.extraDcBonus ?? 0,
        dcOverride: sm.disbeliefDc,
      });
      const willing = Boolean(outcome.targetState?.willing);
      const willBonus = outcome.targetState?.saves.will ?? 0;
      const shouldDeferDisbelief =
        !willing
        && !options.autoResolveSave
        && (
          resolution.saveResolutionMode === "prompt-all"
          || (resolution.saveResolutionMode === "auto-npc-prompt-pc" && !outcome.isNpc)
        );
      if (willing) {
        nextShadow = {
          active: true,
          status: "willing",
          spellKey: sa.spellKey,
          spellName: sa.spellName,
          solidShadows: sa.solidShadows,
          legal: sa.legal,
          blockedReason: sa.blockedReason,
          effectiveSlotLevel: sa.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: true,
          checked: false,
          natural: null,
          willBonus,
          total: null,
          disbelieved: false,
          baseReality: sa.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: 1.0,
          realityPercent: 100,
          originalBookVerified: false,
        };
        notes.push("Willing target accepts shadow spell at 100% reality");
      } else if (shouldDeferDisbelief) {
        nextShadow = {
          active: true,
          status: "pending",
          spellKey: sa.spellKey,
          spellName: sa.spellName,
          solidShadows: sa.solidShadows,
          legal: sa.legal,
          blockedReason: sa.blockedReason,
          effectiveSlotLevel: sa.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: false,
          checked: false,
          natural: null,
          willBonus,
          total: null,
          disbelieved: false,
          baseReality: sa.baseReality,
          effectiveReality: shadowEffectiveReality,
          realityMultiplier: 1.0,
          realityPercent: 100,
          originalBookVerified: false,
        };
      } else {
        const disbeliefRoll = rollSavingThrow("will", shadowDisbeliefDc, willBonus, rng);
        const disbelieved = disbeliefRoll.passed;
        const realityMultiplier = disbelieved ? shadowEffectiveReality : 1.0;
        const realityPercent = Math.round(realityMultiplier * 100);
        nextShadow = {
          active: true,
          status: "resolved",
          spellKey: sa.spellKey,
          spellName: sa.spellName,
          solidShadows: sa.solidShadows,
          legal: sa.legal,
          blockedReason: sa.blockedReason,
          effectiveSlotLevel: sa.effectiveSlotLevel,
          disbeliefDc: shadowDisbeliefDc,
          willing: false,
          checked: true,
          natural: disbeliefRoll.natural,
          willBonus,
          total: disbeliefRoll.total,
          disbelieved,
          baseReality: sa.baseReality,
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

    // SR overcome: transition save to pending (or auto-resolve if requested) and re-evaluate damage/conditions
    let nextSave: SavingThrowOutcome | null = outcome.save;
    if (resolution.saveSpec) {
      const saveBonus = outcome.targetState?.saves[resolution.saveSpec.type] ?? outcome.save?.saveBonus ?? 0;
      if (options.autoResolveSave) {
        const roll = rollSavingThrow(resolution.saveSpec.type, resolution.saveSpec.dc, saveBonus, rng);
        let finalPassed = roll.passed;
        let persistentReroll: SavingThrowOutcome["persistentReroll"];
        if (resolution.saveSpec.persistent && roll.passed) {
          const second = rollSavingThrow(resolution.saveSpec.type, resolution.saveSpec.dc, saveBonus, rng);
          finalPassed = second.passed;
          persistentReroll = { natural: second.natural, total: second.total, passed: second.passed };
        }
        nextSave = {
          checked: true,
          status: finalPassed ? "pass" : "fail",
          saveType: resolution.saveSpec.type,
          dc: resolution.saveSpec.dc,
          effect: resolution.saveSpec.effect,
          natural: roll.natural,
          saveBonus,
          total: roll.total,
          autoResult: roll.autoResult,
          ...(persistentReroll ? { persistentReroll } : {}),
        };
      } else if (!nextSave || nextSave.status === "skipped-sr") {
        nextSave = {
          checked: false,
          status: "pending",
          saveType: resolution.saveSpec.type,
          dc: resolution.saveSpec.dc,
          effect: resolution.saveSpec.effect,
          natural: null,
          saveBonus,
          total: null,
          autoResult: null,
        };
      }
    }

    const evaluated = evaluateTargetDamageAndConditions(
      outcome.rawDamageParts.length > 0 ? outcome.rawDamageParts : resolution.rawDamageParts,
      resolution.conditions,
      resolution.shadowMagic,
      outcome.targetState?.defenses,
      nextSave,
      resolution.saveSpec,
      nextShadow,
      rng,
      notes,
      resolution.energyPolarity && resolution.energyPolarity !== "none"
        ? {
          energyPolarity: resolution.energyPolarity,
          ...(resolution.minHpFloor !== undefined ? { minHpFloor: resolution.minHpFloor } : {}),
          targetInfo: {
            isUndead: outcome.targetState?.isUndead,
            negativeEnergyAffinity: outcome.targetState?.negativeEnergyAffinity,
            isConstruct: outcome.targetState?.isConstruct,
            currentHp: outcome.targetState?.currentHp,
            maxHp: outcome.targetState?.maxHp,
          },
        }
        : undefined,
      resolution.srApplies,
      Boolean(resolution.isAreaEffect || resolution.template),
      resolution.spellContext?.descriptors ?? [],
      outcome.targetState?.conditionImmunity ?? [],
      outcome.targetState?.spellProtections,
    );

    return {
      ...outcome,
      affected: true,
      sr: srOutcome,
      shadow: nextShadow,
      save: nextSave,
      damage: evaluated.damage,
      finalHpDamage: evaluated.finalHpDamage,
      ...(evaluated.hpHealAmount > 0 ? { hpHealAmount: evaluated.hpHealAmount } : {}),
      ...(evaluated.polarityOutcome ? { polarityOutcome: evaluated.polarityOutcome } : {}),
      appliedConditions: evaluated.appliedConditions,
      notes,
    };
  });

  return changed ? { ...resolution, outcomes: nextOutcomes } : resolution;
}

/**
 * Pure deterministic state transition for an interactive saving throw roll on a target row
 * (e.g. a player clicking `Roll Reflex` quietly in place on a Fireball card).
 * Automatically enforces Persistent Spell double-saves, Evasion, Improved Evasion, Stalwart,
 * Mettle, ER, Immunity, and Vulnerability through the canonical `ResistanceDRResolver`.
 */
export function applyTargetSaveRoll(
  resolution: SpellCastResolution,
  targetId: string,
  natural: number,
  options: {
    readonly persistentNatural?: number;
    readonly saveBonusOverride?: number;
    readonly rng?: SpellRngInput;
    /** Explicit override allowing re-rolling a non-pending save (defaults to `false` to prevent spoofed re-rolls). */
    readonly forceOverwrite?: boolean;
  } = {},
): SpellCastResolution {
  if (!resolution.saveSpec) return resolution;
  const saveSpec = resolution.saveSpec;
  const rng = normalizeRng(options.rng);
  const clampedNat = Math.max(1, Math.min(20, Math.trunc(natural)));

  let changed = false;
  const nextOutcomes = resolution.outcomes.map((outcome) => {
    if (outcome.targetId !== targetId && outcome.targetUuid !== targetId) return outcome;
    if (!outcome.sr.overcome) return outcome;
    if (!options.forceOverwrite && outcome.save?.status !== "pending") return outcome;

    changed = true;
    const saveBonus = options.saveBonusOverride !== undefined && Number.isFinite(options.saveBonusOverride)
      ? Math.trunc(options.saveBonusOverride)
      : (outcome.targetState?.saves[saveSpec.type] ?? outcome.save?.saveBonus ?? 0);

    const firstRoll = rollSavingThrow(saveSpec.type, saveSpec.dc, saveBonus, rng, clampedNat);
    const notes = outcome.notes.filter((n) => !n.startsWith("Persistent Spell "));
    let finalPassed = firstRoll.passed;
    let persistentReroll: SavingThrowOutcome["persistentReroll"];

    if (saveSpec.persistent && firstRoll.passed) {
      const secondRoll = rollSavingThrow(
        saveSpec.type,
        saveSpec.dc,
        saveBonus,
        rng,
        options.persistentNatural !== undefined
          ? Math.max(1, Math.min(20, Math.trunc(options.persistentNatural)))
          : undefined,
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

    const saveOutcome: SavingThrowOutcome = {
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

    const evaluated = evaluateTargetDamageAndConditions(
      outcome.rawDamageParts.length > 0 ? outcome.rawDamageParts : resolution.rawDamageParts,
      resolution.conditions,
      resolution.shadowMagic,
      outcome.targetState?.defenses,
      saveOutcome,
      saveSpec,
      outcome.shadow,
      rng,
      notes,
      resolution.energyPolarity && resolution.energyPolarity !== "none"
        ? {
          energyPolarity: resolution.energyPolarity,
          ...(resolution.minHpFloor !== undefined ? { minHpFloor: resolution.minHpFloor } : {}),
          targetInfo: {
            isUndead: outcome.targetState?.isUndead,
            negativeEnergyAffinity: outcome.targetState?.negativeEnergyAffinity,
            isConstruct: outcome.targetState?.isConstruct,
            currentHp: outcome.targetState?.currentHp,
            maxHp: outcome.targetState?.maxHp,
          },
        }
        : undefined,
      resolution.srApplies,
      Boolean(resolution.isAreaEffect || resolution.template),
      resolution.spellContext?.descriptors ?? [],
      outcome.targetState?.conditionImmunity ?? [],
    );

    return {
      ...outcome,
      affected: true,
      save: saveOutcome,
      damage: evaluated.damage,
      finalHpDamage: evaluated.finalHpDamage,
      ...(evaluated.hpHealAmount > 0 ? { hpHealAmount: evaluated.hpHealAmount } : {}),
      ...(evaluated.polarityOutcome ? { polarityOutcome: evaluated.polarityOutcome } : {}),
      appliedConditions: evaluated.appliedConditions,
      notes,
    };
  });

  return changed ? { ...resolution, outcomes: nextOutcomes } : resolution;
}

/**
 * Resolves all pending NPC saving throws in deterministic order (used by the GM's
 * one-click `Roll All NPC Saves` batch action on spell matrix cards).
 */
export function resolvePendingNpcTargets(
  resolution: SpellCastResolution,
  rngInput?: SpellRngInput,
): SpellCastResolution {
  const rng = normalizeRng(rngInput);
  let current = resolution;
  for (const outcome of resolution.outcomes) {
    if (!outcome.isNpc) continue;
    if (!outcome.sr.overcome) continue;
    if (outcome.save?.status === "pending") {
      const nat = rng.rollDie(20);
      current = applyTargetSaveRoll(current, outcome.targetId, nat, { rng });
    }
  }
  return current;
}

/**
 * Pure deterministic state transition for a deferred Shadow Magic Will disbelief save
 * (used when a PC target's Shadow disbelief was deferred in `"auto-npc-prompt-pc"` / `"prompt-all"` mode).
 */
export function applyTargetShadowDisbeliefRoll(
  resolution: SpellCastResolution,
  targetId: string,
  natural: number,
  options: {
    readonly willBonusOverride?: number;
    readonly rng?: SpellRngInput;
    readonly forceOverwrite?: boolean;
  } = {},
): SpellCastResolution {
  if (!resolution.shadowMagic || !resolution.shadowAnalytics) return resolution;
  const rng = normalizeRng(options.rng);
  const clampedNat = Math.max(1, Math.min(20, Math.trunc(natural)));

  let changed = false;
  const nextOutcomes = resolution.outcomes.map((outcome) => {
    if (outcome.targetId !== targetId && outcome.targetUuid !== targetId) return outcome;
    if (!outcome.sr.overcome || !outcome.shadow) return outcome;
    if (!options.forceOverwrite && outcome.shadow.status !== "pending") return outcome;

    changed = true;
    const willBonus = options.willBonusOverride !== undefined && Number.isFinite(options.willBonusOverride)
      ? Math.trunc(options.willBonusOverride)
      : (outcome.targetState?.saves.will ?? outcome.shadow.willBonus);
    const roll = rollSavingThrow("will", outcome.shadow.disbeliefDc, willBonus, rng, clampedNat);
    const disbelieved = roll.passed;
    const realityMultiplier = disbelieved ? outcome.shadow.effectiveReality : 1.0;
    const realityPercent = Math.round(realityMultiplier * 100);
    const nextShadow: ShadowDisbeliefOutcome = {
      ...outcome.shadow,
      status: "resolved",
      checked: true,
      natural: roll.natural,
      willBonus,
      total: roll.total,
      disbelieved,
      realityMultiplier,
      realityPercent,
    };
    const notes = outcome.notes.filter((n) => !n.startsWith("Disbelieved shadow "));
    if (disbelieved) {
      notes.push(`Disbelieved shadow spell (${realityPercent}% reality)`);
    }

    const evaluated = evaluateTargetDamageAndConditions(
      outcome.rawDamageParts.length > 0 ? outcome.rawDamageParts : resolution.rawDamageParts,
      resolution.conditions,
      resolution.shadowMagic,
      outcome.targetState?.defenses,
      outcome.save,
      resolution.saveSpec,
      nextShadow,
      rng,
      notes,
      resolution.energyPolarity && resolution.energyPolarity !== "none"
        ? {
          energyPolarity: resolution.energyPolarity,
          ...(resolution.minHpFloor !== undefined ? { minHpFloor: resolution.minHpFloor } : {}),
          targetInfo: {
            isUndead: outcome.targetState?.isUndead,
            negativeEnergyAffinity: outcome.targetState?.negativeEnergyAffinity,
            isConstruct: outcome.targetState?.isConstruct,
            currentHp: outcome.targetState?.currentHp,
            maxHp: outcome.targetState?.maxHp,
          },
        }
        : undefined,
      resolution.srApplies,
      Boolean(resolution.isAreaEffect || resolution.template),
      resolution.spellContext?.descriptors ?? [],
      outcome.targetState?.conditionImmunity ?? [],
      outcome.targetState?.spellProtections,
    );

    return {
      ...outcome,
      shadow: nextShadow,
      damage: evaluated.damage,
      finalHpDamage: evaluated.finalHpDamage,
      ...(evaluated.hpHealAmount > 0 ? { hpHealAmount: evaluated.hpHealAmount } : {}),
      ...(evaluated.polarityOutcome ? { polarityOutcome: evaluated.polarityOutcome } : {}),
      appliedConditions: evaluated.appliedConditions,
      notes,
    };
  });

  return changed ? { ...resolution, outcomes: nextOutcomes } : resolution;
}

// ============================================================================
// Pure-TS Dispel Magic / Greater Dispel Magic & Counterspell Engine (CRB pp. 207, 221, 272)
// ============================================================================

export type AbilitySourceType = "spell" | "spell-like" | "supernatural" | "extraordinary";

export const ABILITY_TYPE_DISPEL_COUNTER_RULES: Readonly<Record<AbilitySourceType, {
  readonly subjectToDispel: boolean;
  readonly counterspellable: boolean;
  readonly canCounterspell: boolean;
}>> = Object.freeze({
  spell: Object.freeze({ subjectToDispel: true, counterspellable: true, canCounterspell: true }),
  "spell-like": Object.freeze({ subjectToDispel: true, counterspellable: false, canCounterspell: false }),
  supernatural: Object.freeze({ subjectToDispel: false, counterspellable: false, canCounterspell: false }),
  extraordinary: Object.freeze({ subjectToDispel: false, counterspellable: false, canCounterspell: false }),
});

export interface DispellableEffectSpec {
  readonly id: string;
  readonly name: string;
  readonly casterLevel: number;
  readonly abilityType?: AbilitySourceType;
  /** Set `false` for explicitly undispellable effects (e.g., *Wall of Force*, instant effects). */
  readonly dispellable?: boolean;
  readonly targetId?: string;
}

export interface DispelCheckInput {
  readonly mode: "targeted" | "area" | "magic-item";
  readonly casterLevel: number;
  readonly dispelBonus?: number;
  readonly isGreaterDispel?: boolean;
  readonly effects: readonly DispellableEffectSpec[];
  /** Optional pre-rolled d20 values in descending-CL check order (for deterministic tests). */
  readonly preRolledD20s?: readonly number[];
  /** Optional pre-rolled d4 for `magic-item` suppression duration (`1..4` rounds). */
  readonly preRolledSuppressD4?: number;
  readonly rng?: SpellRngInput;
}

export interface DispelEffectAttempt {
  readonly effectId: string;
  readonly effectName: string;
  readonly targetId: string | null;
  readonly effectCasterLevel: number;
  readonly abilityType: AbilitySourceType;
  readonly skippedReason: "not-dispellable" | "cap-reached" | null;
  readonly dc: number;
  readonly natural: number | null;
  readonly total: number | null;
  readonly dispelled: boolean;
}

export interface DispelCheckResult {
  readonly mode: "targeted" | "area" | "magic-item";
  readonly isGreaterDispel: boolean;
  readonly casterLevel: number;
  readonly dispelBonus: number;
  readonly maxDispelled: number;
  readonly attempts: readonly DispelEffectAttempt[];
  readonly dispelledEffectIds: readonly string[];
  readonly suppressedRounds: number | null;
  readonly originalBookVerified: false;
}

/**
 * Resolves PF1e *Dispel Magic* / *Greater Dispel Magic* caster-level checks (CRB p. 272;
 * `engine/ability_types.py`):
 * - `1d20 + casterLevel + dispelBonus >= 11 + effectCL` (NO auto-fail on 1, NO auto-pass on 20).
 * - Supernatural (`Su`) and Extraordinary (`Ex`) abilities are immune to dispelling.
 * - Checks effects in descending caster-level order.
 * - Targeted *Dispel Magic*: stops at 1 dispelled effect.
 * - Targeted *Greater Dispel Magic*: dispels up to `max(1, floor(CL / 4))` effects.
 * - Area *Greater Dispel Magic*: dispels up to 1 highest-CL effect per target.
 * - Magic Item targeted dispel: suppresses the item for `1d4` rounds on success.
 */
export function resolveDispelCheck(input: DispelCheckInput): DispelCheckResult {
  const rng = normalizeRng(input.rng);
  const cl = Number.isFinite(input.casterLevel) ? Math.max(1, Math.trunc(input.casterLevel)) : 1;
  const bonus = typeof input.dispelBonus === "number" && Number.isFinite(input.dispelBonus)
    ? Math.trunc(input.dispelBonus)
    : 0;
  const isGreater = Boolean(input.isGreaterDispel);
  const maxDispelled = input.mode === "targeted"
    ? (isGreater ? Math.max(1, Math.floor(cl / 4)) : 1)
    : (input.mode === "magic-item" ? 1 : Number.POSITIVE_INFINITY);

  // Sort strictly highest caster level first (stable tie-break by original order)
  const sorted = input.effects
    .map((eff, idx) => ({ eff, idx }))
    .sort((a, b) => {
      const clA = Number.isFinite(a.eff.casterLevel) ? Math.trunc(a.eff.casterLevel) : 0;
      const clB = Number.isFinite(b.eff.casterLevel) ? Math.trunc(b.eff.casterLevel) : 0;
      return clB !== clA ? clB - clA : a.idx - b.idx;
    })
    .map((x) => x.eff);

  let rollIdx = 0;
  const nextD20 = (): number => {
    if (input.preRolledD20s && rollIdx < input.preRolledD20s.length) {
      const v = input.preRolledD20s[rollIdx]!;
      rollIdx += 1;
      return Math.max(1, Math.min(20, Math.trunc(v)));
    }
    return rng.rollDie(20);
  };

  const attempts: DispelEffectAttempt[] = [];
  const dispelledEffectIds: string[] = [];
  const areaDispelledByTarget = new Set<string>();
  let suppressedRounds: number | null = null;

  for (const eff of sorted) {
    const abilityType: AbilitySourceType = eff.abilityType ?? "spell";
    const effectCl = Number.isFinite(eff.casterLevel) ? Math.max(0, Math.trunc(eff.casterLevel)) : 0;
    const dc = 11 + effectCl;
    const targetKey = eff.targetId ?? "__default__";

    if (eff.dispellable === false || !ABILITY_TYPE_DISPEL_COUNTER_RULES[abilityType].subjectToDispel) {
      attempts.push({
        effectId: eff.id,
        effectName: eff.name,
        targetId: eff.targetId ?? null,
        effectCasterLevel: effectCl,
        abilityType,
        skippedReason: "not-dispellable",
        dc,
        natural: null,
        total: null,
        dispelled: false,
      });
      continue;
    }

    const hitCap = input.mode === "area"
      ? areaDispelledByTarget.has(targetKey)
      : dispelledEffectIds.length >= maxDispelled;
    if (hitCap) {
      attempts.push({
        effectId: eff.id,
        effectName: eff.name,
        targetId: eff.targetId ?? null,
        effectCasterLevel: effectCl,
        abilityType,
        skippedReason: "cap-reached",
        dc,
        natural: null,
        total: null,
        dispelled: false,
      });
      continue;
    }

    const natural = nextD20();
    const total = natural + cl + bonus;
    // CRB p. 272: Caster level checks do NOT auto-fail on 1 or auto-succeed on 20!
    const dispelled = total >= dc;
    if (dispelled) {
      dispelledEffectIds.push(eff.id);
      if (input.mode === "area") {
        areaDispelledByTarget.add(targetKey);
      }
      if (input.mode === "magic-item" && suppressedRounds === null) {
        const rawD4 = input.preRolledSuppressD4 !== undefined && Number.isFinite(input.preRolledSuppressD4)
          ? Math.trunc(input.preRolledSuppressD4)
          : rng.rollDie(4);
        suppressedRounds = Math.max(1, Math.min(4, rawD4));
      }
    }

    attempts.push({
      effectId: eff.id,
      effectName: eff.name,
      targetId: eff.targetId ?? null,
      effectCasterLevel: effectCl,
      abilityType,
      skippedReason: null,
      dc,
      natural,
      total,
      dispelled,
    });
  }

  return {
    mode: input.mode,
    isGreaterDispel: isGreater,
    casterLevel: cl,
    dispelBonus: bonus,
    maxDispelled: Number.isFinite(maxDispelled) ? maxDispelled : dispelledEffectIds.length,
    attempts,
    dispelledEffectIds,
    suppressedRounds,
    originalBookVerified: false,
  };
}

export type CounterspellMethod = "exact" | "opposite" | "improved-counterspell" | "dispel";

export interface CounterspellInput {
  readonly incomingSpellName: string;
  readonly incomingSpellLevel: number;
  readonly incomingSpellSchool?: string;
  readonly incomingCasterLevel: number;
  readonly incomingAbilityType?: AbilitySourceType;
  readonly counterAbilityType?: AbilitySourceType;
  readonly method: CounterspellMethod;
  readonly counterSpellName?: string;
  readonly counterSpellLevel?: number;
  readonly counterSpellSchool?: string;
  readonly counterCasterLevel?: number;
  readonly isGreaterDispel?: boolean;
  readonly dispelBonus?: number;
  readonly hasReadiedAction?: boolean;
  readonly hasImprovedCounterspell?: boolean;
  /** Spellcraft total modifier for DC `15 + incomingSpellLevel` identification (CRB p. 106). */
  readonly spellcraftBonus?: number;
  readonly alreadyIdentified?: boolean;
  readonly preRolledSpellcraftD20?: number;
  readonly preRolledClCheckD20?: number;
  readonly rng?: SpellRngInput;
}

export interface CounterspellResult {
  readonly countered: boolean;
  readonly identified: boolean;
  readonly spellcraftDc: number;
  readonly spellcraftRoll: number | null;
  readonly spellcraftTotal: number | null;
  readonly clCheckDc: number | null;
  readonly clCheckRoll: number | null;
  readonly clCheckTotal: number | null;
  readonly reason: string;
  readonly originalBookVerified: false;
}

/**
 * Resolves a PF1e Counterspell action (CRB pp. 106, 207, 221, 272; `engine/ability_types.py`):
 * - Spell-like, Supernatural, and Extraordinary abilities CANNOT be counterspelled and CANNOT counterspell.
 * - Requires a readied action and Spellcraft DC `15 + incomingSL` (unless already identified).
 * - Exact spell, explicit opposite spell, or Improved Counterspell (same school, level >= SL + 1) auto-succeed.
 * - *Dispel Magic* rolls `1d20 + CL + bonus >= 11 + incomingCL` (*Greater Dispel Magic* adds `+4` bonus, CRB p. 272; no nat 1/20 auto).
 */
export function resolveCounterspell(input: CounterspellInput): CounterspellResult {
  const rng = normalizeRng(input.rng);
  const incomingSl = Number.isFinite(input.incomingSpellLevel) ? Math.max(0, Math.trunc(input.incomingSpellLevel)) : 0;
  const incomingCl = Number.isFinite(input.incomingCasterLevel) ? Math.max(1, Math.trunc(input.incomingCasterLevel)) : 1;
  const incomingType: AbilitySourceType = input.incomingAbilityType ?? "spell";
  const counterType: AbilitySourceType = input.counterAbilityType ?? "spell";
  const spellcraftDc = 15 + incomingSl;

  if (!ABILITY_TYPE_DISPEL_COUNTER_RULES[incomingType].counterspellable) {
    return {
      countered: false,
      identified: false,
      spellcraftDc,
      spellcraftRoll: null,
      spellcraftTotal: null,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: `Cannot counterspell a ${incomingType} ability (CRB p. 221).`,
      originalBookVerified: false,
    };
  }
  if (!ABILITY_TYPE_DISPEL_COUNTER_RULES[counterType].canCounterspell) {
    return {
      countered: false,
      identified: false,
      spellcraftDc,
      spellcraftRoll: null,
      spellcraftTotal: null,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: `A ${counterType} ability cannot be used to counterspell (CRB p. 221).`,
      originalBookVerified: false,
    };
  }
  if (input.hasReadiedAction === false) {
    return {
      countered: false,
      identified: false,
      spellcraftDc,
      spellcraftRoll: null,
      spellcraftTotal: null,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: "Counterspelling requires a readied action (CRB p. 207).",
      originalBookVerified: false,
    };
  }

  let identified = Boolean(input.alreadyIdentified);
  let spellcraftRoll: number | null = null;
  let spellcraftTotal: number | null = null;
  if (!identified) {
    const rawSc = input.preRolledSpellcraftD20 !== undefined && Number.isFinite(input.preRolledSpellcraftD20)
      ? Math.max(1, Math.min(20, Math.trunc(input.preRolledSpellcraftD20)))
      : rng.rollDie(20);
    const scBonus = typeof input.spellcraftBonus === "number" && Number.isFinite(input.spellcraftBonus)
      ? Math.trunc(input.spellcraftBonus)
      : 0;
    spellcraftRoll = rawSc;
    spellcraftTotal = rawSc + scBonus;
    identified = spellcraftTotal >= spellcraftDc;
    if (!identified) {
      return {
        countered: false,
        identified: false,
        spellcraftDc,
        spellcraftRoll,
        spellcraftTotal,
        clCheckDc: null,
        clCheckRoll: null,
        clCheckTotal: null,
        reason: `Failed Spellcraft check (${spellcraftTotal} vs DC ${spellcraftDc}) to identify ${input.incomingSpellName}.`,
        originalBookVerified: false,
      };
    }
  }

  if (input.method === "exact") {
    const sameSpell = Boolean(
      input.counterSpellName
      && input.counterSpellName.trim().toLowerCase() === input.incomingSpellName.trim().toLowerCase(),
    );
    return {
      countered: sameSpell,
      identified: true,
      spellcraftDc,
      spellcraftRoll,
      spellcraftTotal,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: sameSpell
        ? `Countered ${input.incomingSpellName} with exact matching spell (CRB p. 207).`
        : `Spell "${input.counterSpellName ?? ""}" does not match "${input.incomingSpellName}".`,
      originalBookVerified: false,
    };
  }

  if (input.method === "opposite") {
    return {
      countered: true,
      identified: true,
      spellcraftDc,
      spellcraftRoll,
      spellcraftTotal,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: `Countered ${input.incomingSpellName} with opposing spell ${input.counterSpellName ?? ""} (CRB p. 207).`,
      originalBookVerified: false,
    };
  }

  if (input.method === "improved-counterspell") {
    const counterSl = typeof input.counterSpellLevel === "number" && Number.isFinite(input.counterSpellLevel)
      ? Math.trunc(input.counterSpellLevel)
      : 0;
    const sameSchool = Boolean(
      input.incomingSpellSchool
      && input.counterSpellSchool
      && input.incomingSpellSchool.trim().toLowerCase() === input.counterSpellSchool.trim().toLowerCase(),
    );
    if (!input.hasImprovedCounterspell) {
      return {
        countered: false,
        identified: true,
        spellcraftDc,
        spellcraftRoll,
        spellcraftTotal,
        clCheckDc: null,
        clCheckRoll: null,
        clCheckTotal: null,
        reason: "Requires the Improved Counterspell feat (CRB p. 126).",
        originalBookVerified: false,
      };
    }
    const valid = sameSchool && counterSl >= incomingSl + 1;
    return {
      countered: valid,
      identified: true,
      spellcraftDc,
      spellcraftRoll,
      spellcraftTotal,
      clCheckDc: null,
      clCheckRoll: null,
      clCheckTotal: null,
      reason: valid
        ? `Countered ${input.incomingSpellName} via Improved Counterspell (same school, level ${counterSl} >= ${incomingSl + 1}).`
        : `Improved Counterspell requires a same-school spell of at least level ${incomingSl + 1}.`,
      originalBookVerified: false,
    };
  }

  // Dispel Magic / Greater Dispel Magic counterspell (CRB p. 272: Greater Dispel grants +4 bonus)
  const counterCl = typeof input.counterCasterLevel === "number" && Number.isFinite(input.counterCasterLevel)
    ? Math.max(1, Math.trunc(input.counterCasterLevel))
    : 1;
  const greaterBonus = input.isGreaterDispel ? 4 : 0;
  const extraBonus = typeof input.dispelBonus === "number" && Number.isFinite(input.dispelBonus)
    ? Math.trunc(input.dispelBonus)
    : 0;
  const clCheckDc = 11 + incomingCl;
  const clCheckRoll = input.preRolledClCheckD20 !== undefined && Number.isFinite(input.preRolledClCheckD20)
    ? Math.max(1, Math.min(20, Math.trunc(input.preRolledClCheckD20)))
    : rng.rollDie(20);
  const clCheckTotal = clCheckRoll + counterCl + greaterBonus + extraBonus;
  const countered = clCheckTotal >= clCheckDc;
  return {
    countered,
    identified: true,
    spellcraftDc,
    spellcraftRoll,
    spellcraftTotal,
    clCheckDc,
    clCheckRoll,
    clCheckTotal,
    reason: countered
      ? `Dispel counterspell succeeded (${clCheckTotal} vs DC ${clCheckDc}).`
      : `Dispel counterspell failed (${clCheckTotal} vs DC ${clCheckDc}).`,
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
  | "extremely-violent"
  | "distracting-spell"
  | "weather-wind-rain"
  | "weather-wind-hail";

export interface ConcentrationDCInput {
  readonly situation: ConcentrationSituation;
  readonly spellLevel: number;
  /** Required for `injury` and `continuous-damage`. */
  readonly damageTaken?: number;
  /** Required for `grappled` (grappler's Combat Maneuver Bonus). */
  readonly enemyCmb?: number;
  /** Required for `distracting-spell` (non-damaging distracting spell's save DC, CRB Table 9-1). */
  readonly distractingSpellDc?: number;
  /** Psychic Thought component (+10 Concentration DC unless centered via move action; OA p. 144). */
  readonly hasThoughtComponent?: boolean;
  /** True when the psychic caster spent a move action to center themselves (removes +10 Thought penalty). */
  readonly centeredSelf?: boolean;
}

export interface ConcentrationDCResult {
  readonly situation: ConcentrationSituation;
  readonly spellLevel: number;
  readonly dc: number;
  readonly thoughtPenaltyApplied?: number;
  readonly formula: string;
  readonly breakdown: string;
  readonly citation: RuleCitation;
  readonly originalBookVerified: false;
}

/**
 * Computes exact PF1e Concentration DCs per CRB p. 206 Table 9-1 and OA p. 144 (Thought +10).
 *
 * Fixes upstream RE-010/RE-017 (+5 injury DC bug):
 * - Injury: 10 + damage + SL (NOT 15 + SL + damage)
 * - Cast Defensively: 15 + 2 * SL
 * - Grappled or Pinned: 10 + enemyCMB + SL
 * - Vigorous Motion: 10 + SL
 * - Violent Motion: 15 + SL
 * - Entangled: 15 + SL
 * - Psychic Thought component (uncentered): +10 DC (`centeredSelf: true` -> +0)
 */
export function computeConcentrationDC(input: ConcentrationDCInput): ConcentrationDCResult {
  const safeInt = (v: number | undefined, fallback = 0): number =>
    typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : fallback;
  const sl = Math.max(0, safeInt(input.spellLevel, 0));
  const citation = createRuleCitation("CRB", { page: 206 });
  const thoughtPenalty = input.hasThoughtComponent === true && input.centeredSelf !== true ? 10 : 0;

  const finalize = (
    situation: ConcentrationSituation,
    baseDc: number,
    baseFormula: string,
    baseBreakdown: string,
  ): ConcentrationDCResult => {
    const dc = baseDc + thoughtPenalty;
    const formula = thoughtPenalty > 0 ? `${baseFormula} + 10 (Thought)` : baseFormula;
    const breakdown = thoughtPenalty > 0
      ? `${baseBreakdown.replace(/ = \d+$/, "")} + 10 (Thought) = ${dc}`
      : baseBreakdown;
    return {
      situation,
      spellLevel: sl,
      dc,
      ...(thoughtPenalty > 0 ? { thoughtPenaltyApplied: thoughtPenalty } : {}),
      formula,
      breakdown,
      citation,
      originalBookVerified: false,
    };
  };

  switch (input.situation) {
    case "injury": {
      const dmg = Math.max(0, safeInt(input.damageTaken, 0));
      const dc = 10 + dmg + sl;
      return finalize("injury", dc, "10 + damage + SL", `10 (Base) + ${dmg} (Damage) + ${sl} (SL) = ${dc}`);
    }
    case "continuous-damage": {
      const halfDmg = Math.floor(Math.max(0, safeInt(input.damageTaken, 0)) / 2);
      const dc = 10 + halfDmg + sl;
      return finalize(
        "continuous-damage",
        dc,
        "10 + floor(damage / 2) + SL",
        `10 (Base) + ${halfDmg} (Half Continuous Damage) + ${sl} (SL) = ${dc}`,
      );
    }
    case "defensive": {
      const dc = 15 + 2 * sl;
      return finalize("defensive", dc, "15 + 2*SL", `15 (Base) + ${2 * sl} (2 × SL ${sl}) = ${dc}`);
    }
    case "grappled": {
      const cmb = safeInt(input.enemyCmb, 0);
      const dc = 10 + cmb + sl;
      return finalize("grappled", dc, "10 + enemyCMB + SL", `10 (Base) + ${cmb} (Grappler CMB) + ${sl} (SL) = ${dc}`);
    }
    case "vigorous": {
      const dc = 10 + sl;
      return finalize("vigorous", dc, "10 + SL", `10 (Base) + ${sl} (SL) = ${dc}`);
    }
    case "violent": {
      const dc = 15 + sl;
      return finalize("violent", dc, "15 + SL", `15 (Base) + ${sl} (SL) = ${dc}`);
    }
    case "extremely-violent": {
      const dc = 20 + sl;
      return finalize("extremely-violent", dc, "20 + SL", `20 (Base) + ${sl} (SL) = ${dc}`);
    }
    case "entangled": {
      const dc = 15 + sl;
      return finalize("entangled", dc, "15 + SL", `15 (Base) + ${sl} (SL) = ${dc}`);
    }
    case "distracting-spell": {
      // CRB Table 9-1: Affected by a non-damaging distracting spell -> DC = spell's save DC + SL
      const spellDc = Math.max(0, safeInt(input.distractingSpellDc, 10));
      const dc = spellDc + sl;
      return finalize("distracting-spell", dc, "saveDC + SL", `${spellDc} (Distracting Spell DC) + ${sl} (SL) = ${dc}`);
    }
    case "weather-wind-rain": {
      // CRB Table 9-1: Wind with rain or sleet -> DC = 5 + SL
      const dc = 5 + sl;
      return finalize("weather-wind-rain", dc, "5 + SL", `5 (Wind/Rain) + ${sl} (SL) = ${dc}`);
    }
    case "weather-wind-hail": {
      // CRB Table 9-1: Wind with hail and debris -> DC = 10 + SL
      const dc = 10 + sl;
      return finalize("weather-wind-hail", dc, "10 + SL", `10 (Wind/Hail) + ${sl} (SL) = ${dc}`);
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
  const rawNat = input.preRolled !== undefined && Number.isFinite(input.preRolled)
    ? Math.max(1, Math.min(20, Math.trunc(input.preRolled)))
    : rng.rollDie(20);
  const natural = rawNat;
  const casterLevel = Number.isFinite(input.casterLevel) ? Math.max(0, Math.trunc(input.casterLevel)) : 0;
  const castingAbilityMod = Number.isFinite(input.castingAbilityMod) ? Math.trunc(input.castingAbilityMod) : 0;
  const bonus = typeof input.bonus === "number" && Number.isFinite(input.bonus) ? Math.trunc(input.bonus) : 0;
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

export interface SpellChatConditionActionView {
  readonly targetId: string;
  readonly targetUuid: string | null;
  readonly conditionId: string;
  readonly label: string;
  readonly duration: string | null;
}

export interface SpellChatTargetRowView {
  readonly targetId: string;
  readonly targetUuid: string | null;
  readonly targetName: string;
  readonly isNpc: boolean;
  readonly statusClass: "resisted" | "passed" | "failed" | "affected" | "pending";
  /** Clean compact PF2e-style summary, e.g. `Passed (Evasion: 0)` (GM) or `Passed` (Player privacy). */
  readonly summaryText: string;
  readonly finalHpDamage: number;
  readonly hpHealAmount?: number;
  readonly rawDamageTotal: number;
  readonly canRollSave: boolean;
  readonly saveType: SaveKey | null;
  readonly rollSaveLabel: string | null;
  readonly canApplyDamage: boolean;
  readonly applyDamageLabel: string;
  readonly hasDrPoolAbsorption: boolean;
  readonly canApplyHalf: boolean;
  readonly preMitigated: boolean;
  readonly saveContextJson: string | null;
  readonly appliedConditions: readonly string[];
  readonly conditionActions: readonly SpellChatConditionActionView[];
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
    readonly metamagicSummary: string | null;
    readonly damageFormulaLabel: string | null;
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
    readonly applyAll: {
      readonly label: string;
      readonly totalDamage: number;
      readonly targetCount: number;
    } | null;
    readonly rollNpcSaves: {
      readonly label: string;
      readonly pendingCount: number;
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

function buildTargetSummaryText(
  outcome: TargetSpellOutcome,
  redactNpcMath: boolean,
  rawDamageTotal: number,
): string {
  if (!outcome.sr.overcome) {
    return "Resisted (SR)";
  }
  if (outcome.sr.status === "pending") {
    return "SR Pending";
  }
  if (outcome.save?.status === "pending" || outcome.shadow?.status === "pending") {
    return "Pending";
  }

  // Strict GM Privacy Mode: for NPC targets viewed by players, NEVER leak Evasion, Improved Evasion,
  // Stalwart, Mettle, Immunity, ER-reduced damage, or Vulnerability-amplified HP numbers.
  if (redactNpcMath) {
    const condLabels = outcome.appliedConditions.map((c) => c.label);
    const condStr = condLabels.join(", ");
    if (outcome.save) {
      if (outcome.save.status === "pass") {
        return condStr ? `Passed (${condStr})` : "Passed";
      }
      if (outcome.save.status === "fail") {
        return condStr ? `Failed (${condStr})` : "Failed";
      }
      if (outcome.save.status === "forgone-willing") {
        return condStr ? `Willing (${condStr})` : "Willing";
      }
    }
    if (outcome.shadow) {
      if (outcome.shadow.willing) {
        return condStr ? `Willing (${condStr})` : "Willing";
      }
      if (outcome.shadow.disbelieved) {
        return condStr ? `Disbelieved (${condStr})` : "Disbelieved";
      }
      return condStr ? `Believed (${condStr})` : "Believed";
    }
    if (condStr) return condStr;
    // Never reveal "Unaffected" for redacted NPCs on positive-damage spells (would leak total immunity/ER).
    return "Affected";
  }

  const parts: string[] = [];

  if (outcome.shadow?.disbelieved) {
    parts.push(`${outcome.shadow.realityPercent}% shadow`);
  }

  const healAmt = Math.max(0, Math.floor(Number(outcome.hpHealAmount ?? 0) || 0));
  if (healAmt > 0) {
    parts.push(`Heals +${healAmt} HP`);
  } else if (outcome.polarityOutcome === "immune-construct") {
    parts.push("Immune (Construct)");
  } else if (outcome.polarityOutcome === "unaffected") {
    parts.push("Unaffected");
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
    if (redactNpcMath || redactCasterDc) {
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
  } else if (outcome.sr.status === "lowered" && !redactNpcMath) {
    lines.push("SR: Lowered voluntarily");
  }

  // Shadow disbelief details
  if (outcome.shadow) {
    if (outcome.shadow.willing) {
      lines.push("Shadow: Willing ally (100% reality)");
    } else if (redactNpcMath) {
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.shadow.disbeliefDc}`;
      lines.push(
        `Shadow Will${dcText}: ${outcome.shadow.disbelieved ? "Disbelieved" : "Failed disbelief"}`,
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
      const persistentNote = outcome.save.persistentReroll ? " [Persistent]" : "";
      lines.push(
        `${saveName} Save${dcText}: ${outcome.save.status === "pass" ? "Passed" : "Failed"}${persistentNote}`,
      );
    } else {
      const sign = outcome.save.saveBonus >= 0 ? `+${outcome.save.saveBonus}` : `${outcome.save.saveBonus}`;
      const dcText = redactCasterDc ? "" : ` vs DC ${outcome.save.dc}`;
      const autoTag = outcome.save.autoResult ? ` [${outcome.save.autoResult}]` : "";
      const persistentTag = outcome.save.persistentReroll
        ? ` -> Persistent reroll d20(${outcome.save.persistentReroll.natural}) = ${outcome.save.persistentReroll.total} (${outcome.save.persistentReroll.passed ? "Passed" : "Failed"})`
        : "";
      lines.push(
        `${saveName} Save: d20(${outcome.save.natural}) ${sign} = ${outcome.save.total}${dcText}${autoTag} (${outcome.save.status === "pass" ? "Passed" : "Failed"})${persistentTag}`,
      );
    }
  } else if (outcome.save?.status === "pending") {
    lines.push(`${SAVE_LABELS[outcome.save.saveType]} Save: Awaiting roll`);
  }

  // Damage math details (strictly omitted for redacted NPC targets so ER/Immunity/Evasion/Vulnerability never leak)
  if (outcome.damage && !redactNpcMath) {
    for (const part of outcome.damage.partBreakdowns) {
      const rawText = `${part.rawAmount} ${part.damageType}`;
      const noteText = part.notes.length > 0 ? ` (${part.notes.join("; ")})` : "";
      lines.push(`Damage: ${rawText} -> ${part.finalDamage} ${part.damageType}${noteText}`);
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
 * Produce a strictly player-safe public `SpellCastResolution` copy that unconditionally
 * strips hidden and `SECRET` disposition targets from both `outcomes` and `skippedTargets`,
 * redacts NPC caster identity when `caster.isNpc === true`, and masks visible NPC target
 * true names with `publicName` when present and different — independent of `showNpcDcAndAc`
 * / `gmPrivacyMode` (Master Spec v2.5 L7.1).
 */
export function sanitizePublicSpellResolution(resolution: SpellCastResolution): SpellCastResolution {
  const caster = resolution.caster.isNpc
    ? (() => {
        const publicCasterName = resolution.caster.publicName?.trim() || "Caster";
        return {
          ...resolution.caster,
          id: "npc-caster",
          name: publicCasterName,
          publicName: publicCasterName,
        };
      })()
    : resolution.caster;
  const isHiddenOrSecret = (entry: { readonly hidden?: boolean; readonly disposition?: unknown }): boolean =>
    Boolean(entry.hidden || entry.disposition === "secret" || entry.disposition === -2);
  const visibleOutcomes = resolution.outcomes
    .filter((o) => !isHiddenOrSecret(o))
    .map((o) => {
      const publicName = o.publicName?.trim();
      if (o.isNpc && publicName && publicName !== o.targetName) {
        return { ...o, targetName: publicName };
      }
      return o;
    });
  const visibleSkipped = resolution.skippedTargets
    .filter((s) => !isHiddenOrSecret(s))
    .map((s) => {
      const isNpcTarget = s.isNpc ?? s.disposition !== "friendly";
      const publicName = s.publicName?.trim();
      if (isNpcTarget && publicName && publicName !== s.targetName) {
        return { ...s, targetName: publicName };
      }
      return s;
    });
  return {
    ...resolution,
    caster,
    outcomes: visibleOutcomes,
    skippedTargets: visibleSkipped,
  };
}

/**
 * Builds the compact, progressive-disclosure Handlebars view model for `spell-next-card.hbs`.
 * Strictly enforces GM Privacy Mode so players never see exact NPC Save bonuses, SR values,
 * NPC Evasion/Immunity/ER outcomes, hidden/SECRET tokens, or hidden NPC Spell DCs.
 */
export function buildSpellChatCardViewModel(
  resolution: SpellCastResolution,
  options: SpellChatCardOptions = {},
): SpellChatCardViewModel {
  const viewer = options.viewer ?? "gm";
  const gmPrivacyMode = options.gmPrivacyMode ?? true;
  const isPlayerViewer = viewer === "player";
  const isPlayerWithPrivacy = isPlayerViewer && gmPrivacyMode;
  const hideSpellDc = isPlayerWithPrivacy && resolution.caster.isNpc;
  const isHiddenOutcome = (o: TargetSpellOutcome): boolean =>
    Boolean(o.hidden || o.disposition === "secret" || (o.disposition as unknown) === -2);
  const visibleOutcomes = isPlayerViewer
    ? resolution.outcomes.filter((o) => !isHiddenOutcome(o))
    : resolution.outcomes;

  const saveAction = resolution.saveSpec
    ? {
      saveType: resolution.saveSpec.type,
      dc: hideSpellDc ? null : resolution.saveSpec.dc,
      label: hideSpellDc
        ? `${SAVE_LABELS[resolution.saveSpec.type]} Save`
        : `${SAVE_LABELS[resolution.saveSpec.type]} DC ${resolution.saveSpec.dc}`,
    }
    : null;

  const hasPendingSrTarget = visibleOutcomes.some((o) => o.sr.status === "pending");
  const showSrCheckButton = resolution.srApplies
    && !hideSpellDc
    && (visibleOutcomes.length === 0 || hasPendingSrTarget);
  const srCheckAction = showSrCheckButton
    ? {
      label: `SR Check (+${resolution.caster.casterLevel + resolution.caster.spellPenetrationBonus})`,
    }
    : null;

  const redactedDamageLabel = hideSpellDc
    ? (resolution.rawDamageParts.length > 0
      ? resolution.rawDamageParts.map((p) => `${Math.max(0, Math.floor(p.amount))} ${p.damageType}`).join(" + ")
      : null)
    : resolution.damageFormulaLabel;

  const damageAction =
    resolution.rawDamageTotal > 0
      ? {
        totalRaw: resolution.rawDamageTotal,
        label: redactedDamageLabel ?? "Apply Damage",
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

  const concAction = options.concentration && !hideSpellDc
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
  let gmApplyAllDamageTotal = 0;
  let gmApplyAllHealTotal = 0;
  let gmApplyAllTargetCount = 0;
  let gmPendingNpcCount = 0;

  for (const outcome of resolution.outcomes) {
    // Hidden or SECRET disposition tokens are UNCONDITIONALLY omitted from player-facing views (independent of showNpcDcAndAc)!
    if (isPlayerViewer && isHiddenOutcome(outcome)) {
      continue;
    }

    const redactNpcMath = isPlayerWithPrivacy && outcome.isNpc;
    const trimmedPublicName = outcome.publicName?.trim();
    const displayName = isPlayerViewer && (isPlayerWithPrivacy || outcome.isNpc)
      ? (trimmedPublicName || outcome.targetName)
      : outcome.targetName;
    const isPending =
      outcome.save?.status === "pending"
      || outcome.sr.status === "pending"
      || outcome.shadow?.status === "pending";

    let statusClass: SpellChatTargetRowView["statusClass"] = "affected";
    if (!outcome.sr.overcome) {
      statusClass = "resisted";
    } else if (isPending) {
      statusClass = "pending";
    } else if (outcome.save?.status === "pass") {
      statusClass = "passed";
    } else if (outcome.save?.status === "fail") {
      statusClass = "failed";
    }

    const canRollSave = Boolean(
      outcome.sr.overcome
      && outcome.save?.status === "pending"
      && (!isPlayerWithPrivacy || !outcome.isNpc),
    );
    const saveType = outcome.save?.saveType ?? null;
    const rollSaveLabel = canRollSave && saveType ? `Roll ${SAVE_LABELS[saveType]}` : null;

    const healAmount = Math.max(0, Math.floor(Number(outcome.hpHealAmount ?? 0) || 0));
    const hasDrPoolAbsorption = Boolean(
      outcome.damage?.poolUpdates?.some((u) => u.kind === "dr" && Number(u.absorbed ?? 0) > 0),
    );
    const canApplyDamage = !redactNpcMath && !isPending && (outcome.finalHpDamage > 0 || healAmount > 0 || hasDrPoolAbsorption);
    const applyDamageLabel = healAmount > 0 && outcome.finalHpDamage <= 0
      ? "Heal"
      : (outcome.finalHpDamage <= 0 && hasDrPoolAbsorption ? "Absorb" : "Apply");
    const canApplyHalf = !redactNpcMath && !isPending && resolution.rawDamageTotal > 0 && outcome.sr.overcome;
    const exposedDamage = redactNpcMath ? 0 : outcome.finalHpDamage;
    const exposedHeal = redactNpcMath ? 0 : healAmount;

    let saveContextJson: string | null = null;
    if (!redactNpcMath && outcome.save && (outcome.save.status === "pass" || outcome.save.status === "fail")) {
      saveContextJson = JSON.stringify({
        saveType: outcome.save.saveType,
        saveEffect: outcome.save.effect,
        result: outcome.save.status,
      });
    }

    const conditionActions: SpellChatConditionActionView[] = redactNpcMath
      ? []
      : outcome.appliedConditions.map((c) => ({
        targetId: outcome.targetId,
        targetUuid: outcome.targetUuid,
        conditionId: c.conditionId,
        label: c.label,
        duration: c.duration ?? null,
      }));

    if (viewer === "gm") {
      if (!isPending && (outcome.finalHpDamage > 0 || healAmount > 0 || hasDrPoolAbsorption)) {
        gmApplyAllDamageTotal += outcome.finalHpDamage;
        gmApplyAllHealTotal += healAmount;
        gmApplyAllTargetCount += 1;
      }
      if (outcome.isNpc && outcome.sr.overcome && outcome.save?.status === "pending") {
        gmPendingNpcCount += 1;
      }
    }

    targetRows.push({
      targetId: outcome.targetId,
      targetUuid: outcome.targetUuid,
      targetName: displayName,
      isNpc: outcome.isNpc,
      statusClass,
      summaryText: buildTargetSummaryText(outcome, redactNpcMath, resolution.rawDamageTotal),
      finalHpDamage: exposedDamage,
      ...(exposedHeal > 0 ? { hpHealAmount: exposedHeal } : {}),
      rawDamageTotal: resolution.rawDamageTotal,
      canRollSave,
      saveType,
      rollSaveLabel,
      canApplyDamage,
      applyDamageLabel,
      hasDrPoolAbsorption,
      canApplyHalf,
      preMitigated: !redactNpcMath,
      saveContextJson,
      appliedConditions: outcome.appliedConditions.map((c) => c.label),
      conditionActions,
    });

    const lines = buildTargetDetailLines(outcome, resolution, redactNpcMath, hideSpellDc);
    if (lines.length > 0) {
      detailRows.push({
        targetName: displayName,
        lines,
      });
    }
  }

  const applyAllAction = viewer === "gm" && gmApplyAllTargetCount > 0
    ? {
      label: gmApplyAllDamageTotal > 0
        ? `Apply All (${gmApplyAllDamageTotal})`
        : (gmApplyAllHealTotal > 0 ? `Apply All (+${gmApplyAllHealTotal} HP)` : "Apply All (Absorb)"),
      totalDamage: gmApplyAllDamageTotal,
      targetCount: gmApplyAllTargetCount,
    }
    : null;

  const rollNpcSavesAction = viewer === "gm" && gmPendingNpcCount > 0
    ? {
      label: `Roll NPC Saves (${gmPendingNpcCount})`,
      pendingCount: gmPendingNpcCount,
    }
    : null;

  const hasRedactedNpcTarget = isPlayerWithPrivacy && visibleOutcomes.some((o) => o.isNpc);
  const shadowTag = resolution.shadowAnalytics && !hasRedactedNpcTarget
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
      metamagicSummary: resolution.metamagicSummary,
      damageFormulaLabel: redactedDamageLabel,
    },
    caster: {
      id: isPlayerViewer && resolution.caster.isNpc ? "npc-caster" : resolution.caster.id,
      name: isPlayerViewer && resolution.caster.isNpc
        ? (resolution.caster.publicName?.trim() || "Caster")
        : resolution.caster.name,
    },
    actions: {
      save: saveAction,
      srCheck: srCheckAction,
      damage: damageAction,
      applyAll: applyAllAction,
      rollNpcSaves: rollNpcSavesAction,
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
