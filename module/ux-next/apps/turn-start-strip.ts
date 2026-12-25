/**
 * Pure-TS Ephemeral Turn-Start Action Strip & Core Barbarian Rage-Drop Guard (Phase A3).
 *
 * Surfaces mandatory turn-start triggers ONLY when active (zero idle clutter):
 * - Dying (`hp < 0 && !stable && !dead`) -> `Stabilize (DC 10)`
 * - Active Bleed -> `Roll Bleed`
 * - Fast Healing (`> 0 && hp < maxHp`) -> `Apply +N Fast Healing`
 * - Regeneration (`> 0 && hp < maxHp`) -> `Apply +N Regen` (or muted `Regen suppressed` note)
 * - Active Concentration spells/buffs -> `Maintain Concentration`
 *
 * Strict GM Privacy & Ownership:
 * - NPC turn-start prompts display ONLY on GM clients (`hasPlayerOwner ? isOwner : isGM`).
 * - Never auto-rolls Stabilize or silently deducts Bleed HP — every action requires 1 click.
 */

import {
  isActorDeadOrDestroyed,
  type HpActorLifeState,
} from "../../combat-next/hp-state-machine";

export type TurnStartPromptKind =
  | "stabilize"
  | "bleed"
  | "burning-extinguish"
  | "fast-healing"
  | "regeneration"
  | "regeneration-suppressed"
  | "concentration";

export interface TurnStartPrompt {
  readonly id: string;
  readonly kind: TurnStartPromptKind;
  readonly label: string;
  readonly detail?: string;
  readonly tone: "crimson" | "steel" | "green" | "slate";
  readonly amount?: number;
  readonly formula?: string;
  readonly effectId?: string;
  readonly actionable: boolean;
}

export interface TurnStartActorInput {
  readonly id: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly hasPlayerOwner: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly nonlethal?: number;
  readonly conScore?: number | null;
  readonly hasNoConScore?: boolean;
  readonly isUndead?: boolean;
  readonly isConstruct?: boolean;
  readonly creatureTypes?: readonly string[];
  readonly hitDice?: number | null;
  readonly energyDrain?: number;
  readonly conDamage?: number;
  readonly statuses?: ReadonlySet<string> | readonly string[];
  readonly bleedFormula?: string | null;
  readonly fastHealing?: number;
  readonly regeneration?: number;
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedReason?: string | null;
  readonly concentrationEffects?: readonly { readonly id: string; readonly name: string }[];
  /** Periodic/actionable kinds already resolved during this combat round (prevents duplicate ticks). */
  readonly resolvedKinds?: ReadonlySet<string> | readonly string[];
}

export interface TurnStartStripContext {
  readonly shouldDisplay: boolean;
  readonly actorId: string;
  readonly actorName: string;
  readonly prompts: readonly TurnStartPrompt[];
}

function hasStatus(statuses: ReadonlySet<string> | readonly string[] | undefined, key: string): boolean {
  if (!statuses) return false;
  if (statuses instanceof Set) return statuses.has(key);
  return (statuses as readonly string[]).includes(key);
}

/**
 * Evaluate mandatory turn-start prompts for the incoming active combatant.
 */
export function buildTurnStartStripContext(
  actor: TurnStartActorInput | null | undefined,
  options: { readonly isGM?: boolean } = {},
): TurnStartStripContext {
  if (!actor) {
    return { shouldDisplay: false, actorId: "", actorName: "", prompts: [] };
  }

  // Privacy & ownership gate: NPCs never show periodic ticks to players
  const viewerAuthorized = actor.hasPlayerOwner ? Boolean(actor.isOwner || options.isGM) : Boolean(options.isGM);
  if (!viewerAuthorized) {
    return { shouldDisplay: false, actorId: actor.id, actorName: actor.name, prompts: [] };
  }

  const isResolved = (kind: string): boolean => hasStatus(actor.resolvedKinds, kind);
  const lifeState: HpActorLifeState = {
    conScore: actor.conScore,
    hasNoConScore: actor.hasNoConScore,
    isUndead: actor.isUndead,
    isConstruct: actor.isConstruct,
    creatureTypes: actor.creatureTypes,
    hitDice: actor.hitDice,
    energyDrain: actor.energyDrain,
    conDamage: actor.conDamage,
    regenerationAmount: actor.regeneration,
    regenerationSuppressed: actor.regenerationSuppressed,
    statuses: actor.statuses,
  };
  const deathEval = isActorDeadOrDestroyed(actor.hp, lifeState);
  if (deathEval.isDead) {
    return { shouldDisplay: false, actorId: actor.id, actorName: actor.name, prompts: [] };
  }
  const hasActiveRegen = deathEval.hasActiveRegeneration;

  const prompts: TurnStartPrompt[] = [];
  const isStable = hasStatus(actor.statuses, "stable");
  const currentNonlethal = Math.max(0, Math.floor(Number(actor.nonlethal ?? 0) || 0));
  const needsHealing = actor.hp < actor.maxHp || currentNonlethal > 0;
  const energyDrainPenalty = Math.max(0, Math.trunc(Number(actor.energyDrain ?? 0) || 0));

  // 1. Dying stabilization prompt (CRB pp. 190, 562; skipped for Undead/Constructs & while active Regeneration prevents dying)
  if (!deathEval.destroyedAtZero && (!hasActiveRegen || isResolved("regeneration")) && actor.hp < 0 && !isStable && !isResolved("stabilize")) {
    const penalty = Math.abs(Math.floor(actor.hp));
    const detail = energyDrainPenalty > 0
      ? `Con check (${-penalty} HP, ${-energyDrainPenalty} negative level${energyDrainPenalty > 1 ? "s" : ""})`
      : `Con check (${-penalty} penalty)`;
    prompts.push({
      id: "stabilize",
      kind: "stabilize",
      label: "Stabilize (DC 10)",
      detail,
      tone: "crimson",
      actionable: true,
    });
  }

  // 2. Active Bleed prompt
  const bleedFormula = (actor.bleedFormula ?? "").trim();
  if ((bleedFormula || hasStatus(actor.statuses, "bleed")) && !isResolved("bleed")) {
    prompts.push({
      id: "bleed",
      kind: "bleed",
      label: bleedFormula ? `Roll Bleed (${bleedFormula})` : "Roll Bleed",
      formula: bleedFormula || "1d6",
      tone: "crimson",
      actionable: true,
    });
  }

  // 2b. Burning (CRB p. 444: DC 15 Reflex save runs FIRST; success prevents that round's 1d6 fire damage)
  if (hasStatus(actor.statuses, "burning") && !isResolved("burning")) {
    prompts.push({
      id: "burning-extinguish",
      kind: "burning-extinguish",
      label: "Extinguish Fire (Ref DC 15)",
      detail: "Success prevents 1d6 fire this round (+4 if rolling)",
      formula: "1d6",
      tone: "crimson",
      actionable: true,
    });
  }

  // 3. Fast Healing (CRB p. 191, Bestiary 1 p. 300: triggers for missing lethal HP OR active nonlethal damage)
  const fh = Math.max(0, Math.floor(Number(actor.fastHealing ?? 0)));
  if (fh > 0 && needsHealing && !isResolved("fast-healing")) {
    prompts.push({
      id: "fast-healing",
      kind: "fast-healing",
      label: `Apply +${fh} Fast Healing`,
      amount: fh,
      tone: "green",
      actionable: true,
    });
  }

  // 4. Regeneration (honoring suppression from fire/acid etc.; triggers for missing lethal HP OR active nonlethal)
  const regen = Math.max(0, Math.floor(Number(actor.regeneration ?? 0)));
  if (regen > 0 && needsHealing && !isResolved("regeneration")) {
    if (actor.regenerationSuppressed) {
      prompts.push({
        id: "regen-suppressed",
        kind: "regeneration-suppressed",
        label: "Regeneration Suppressed",
        detail: actor.regenerationSuppressedReason ?? "Suppressed this round",
        tone: "slate",
        actionable: false,
      });
    } else {
      prompts.push({
        id: "regeneration",
        kind: "regeneration",
        label: `Apply +${regen} Regen`,
        amount: regen,
        tone: "green",
        actionable: true,
      });
    }
  }

  // 5. Active Concentration spells/buffs
  for (const eff of actor.concentrationEffects ?? []) {
    if (isResolved(`concentration:${eff.id}`) || isResolved(`concentration:conc-${eff.id}`)) {
      continue;
    }
    prompts.push({
      id: `conc-${eff.id}`,
      kind: "concentration",
      label: `Maintain: ${eff.name}`,
      effectId: eff.id,
      tone: "steel",
      actionable: true,
    });
  }

  return {
    shouldDisplay: prompts.length > 0,
    actorId: actor.id,
    actorName: actor.name,
    prompts,
  };
}

/* -------------------------------------------------------------------------- */
/*  Core Barbarian Rage-Drop Death Guard (CRB p. 32 vs. Unchained p. 10)      */
/* -------------------------------------------------------------------------- */

export interface RageDropHazardInput {
  readonly currentHp: number;
  readonly barbarianLevel: number;
  /** Total character Hit Dice (multiclass Core Barbarians lose `floor(conBonus/2) * totalHitDice`, CRB p. 32). Defaults to `barbarianLevel`. */
  readonly totalHitDice?: number;
  readonly isUnchainedBarbarian: boolean;
  readonly rageConBonus?: number;
}

export interface RageDropHazardResult {
  readonly hazardous: boolean;
  readonly hpLoss: number;
  readonly projectedHp: number;
  readonly warningText: string | null;
}

/**
 * Evaluate whether ending Rage on a Core Barbarian (whose Rage grants +Con HP rather than temp HP)
 * would drop the character to `<= 0` HP (Sudden Barbarian Death Syndrome!).
 * Uses `barbarianLevel` for the Rage Con bonus tier (+4/+6/+8) and `totalHitDice` for total HP loss.
 * Unchained Barbarians use temporary HP so dropping Rage never drops real HP.
 */
export function evaluateRageDropHazard(input: RageDropHazardInput): RageDropHazardResult {
  const barbLvl = Math.max(0, Math.floor(Number(input.barbarianLevel)));
  if (input.isUnchainedBarbarian || barbLvl <= 0) {
    return { hazardous: false, hpLoss: 0, projectedHp: input.currentHp, warningText: null };
  }
  const totalHd = Math.max(
    barbLvl,
    Math.floor(Number(input.totalHitDice ?? barbLvl)) || barbLvl,
  );
  const conBonus = input.rageConBonus !== undefined
    ? Math.max(0, Math.floor(input.rageConBonus))
    : (barbLvl >= 20 ? 8 : barbLvl >= 11 ? 6 : 4);
  const hpLoss = Math.floor(conBonus / 2) * totalHd;
  const projectedHp = input.currentHp - hpLoss;
  const hazardous = projectedHp <= 0;
  const warningText = hazardous
    ? `Ending Core Rage removes ${hpLoss} max/current HP (${input.currentHp} → ${projectedHp} HP). End Rage anyway?`
    : null;
  return { hazardous, hpLoss, projectedHp, warningText };
}
