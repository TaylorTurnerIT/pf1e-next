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

export type TurnStartPromptKind =
  | "stabilize"
  | "bleed"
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
  readonly conScore?: number;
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
  const conScore = Number.isFinite(Number(actor.conScore)) && Number(actor.conScore) > 0
    ? Math.floor(Number(actor.conScore))
    : 10;
  const hasActiveRegen = Math.floor(Number(actor.regeneration ?? 0)) > 0 && !actor.regenerationSuppressed;
  const isDead = hasStatus(actor.statuses, "dead") || (!hasActiveRegen && actor.hp <= -conScore);
  if (isDead) {
    return { shouldDisplay: false, actorId: actor.id, actorName: actor.name, prompts: [] };
  }

  const prompts: TurnStartPrompt[] = [];
  const isStable = hasStatus(actor.statuses, "stable");

  // 1. Dying stabilization prompt (CRB p. 190; skipped while pending active Regeneration heals & prevents dying)
  if ((!hasActiveRegen || isResolved("regeneration")) && actor.hp < 0 && !isStable && !isResolved("stabilize")) {
    const penalty = Math.abs(Math.floor(actor.hp));
    prompts.push({
      id: "stabilize",
      kind: "stabilize",
      label: "Stabilize (DC 10)",
      detail: `Con check (${-penalty} penalty)`,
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

  // 3. Fast Healing
  const fh = Math.max(0, Math.floor(Number(actor.fastHealing ?? 0)));
  if (fh > 0 && actor.hp < actor.maxHp && !isResolved("fast-healing")) {
    prompts.push({
      id: "fast-healing",
      kind: "fast-healing",
      label: `Apply +${fh} Fast Healing`,
      amount: fh,
      tone: "green",
      actionable: true,
    });
  }

  // 4. Regeneration (honoring suppression from fire/acid etc.)
  const regen = Math.max(0, Math.floor(Number(actor.regeneration ?? 0)));
  if (regen > 0 && actor.hp < actor.maxHp && !isResolved("regeneration")) {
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
