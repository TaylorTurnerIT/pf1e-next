/**
 * Pure-TS Combat Sheet, Attack Dialog & Spellbook Friction Reduction Helpers (Phase A2 + B5).
 *
 * Covers:
 * - Strike-filtered combat stances (melee vs ranged, full-attack-only pausing on single attack).
 * - Condition legality gates (`prone` blocks bows / allows crossbows, `grappled` blocks 2H,
 *   `blinded` pre-sets 50% concealment, `fatigued`/`exhausted` blocks Rage/Charge).
 * - Target-bound mode pausing (`smite-evil`, `challenge`, `studied-target`) without mutating
 *   sheet state or leaking unconfirmed NPC alignment.
 * - Reach dead-zone / out-of-reach single inline pivot chip (`Switch to <Backup>` or `Enable Lunge`).
 * - Shield equip 2H -> 1H versatile weapon grip stepping.
 * - 0-ammo Reload / Switch / Rapid Reload & Roll continuity (never auto-spending special material ammo).
 * - Spent prepared spell -> charged Pearl of Power / Runestone of Power 1-click confirm Recall.
 */

import { evaluateMagusSpellRecall } from "../../combat-next/class-actions-engine";

export interface StanceToggleDescriptor {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
}

export interface FilteredStanceDescriptor extends StanceToggleDescriptor {
  readonly paused: boolean;
  readonly pauseReason: string | null;
}

const MELEE_ONLY_STANCES = new Set([
  "self:mode:power-attack",
  "self:mode:piranha-strike",
  "self:mode:lunge",
  "self:mode:charge",
  "self:mode:flurry-of-blows",
  "self:mode:spell-combat",
  "self:mode:cleave",
  "self:mode:great-cleave",
]);

const RANGED_ONLY_STANCES = new Set([
  "self:mode:deadly-aim",
  "self:mode:rapid-shot",
  "self:mode:manyshot",
  "self:mode:clustered-shots",
]);

const FULL_ATTACK_ONLY_STANCES = new Set([
  "self:mode:rapid-shot",
  "self:mode:manyshot",
  "self:mode:twf",
  "self:mode:two-weapon-fighting",
  "self:mode:flurry-of-blows",
  "self:mode:spell-combat",
]);

const VITAL_STRIKE_STANCES = new Set([
  "self:mode:vital-strike",
  "self:mode:improved-vital-strike",
  "self:mode:greater-vital-strike",
]);

export const STANDARD_ATTACK_ONLY_STANCES = new Set([
  "self:mode:vital-strike",
  "self:mode:improved-vital-strike",
  "self:mode:greater-vital-strike",
  "self:mode:cleave",
  "self:mode:great-cleave",
]);

const TARGET_BOUND_STANCES = new Set([
  "self:mode:smite-evil",
  "self:mode:challenge",
  "self:mode:studied-target",
]);

/**
 * Filter combat stances to match the chosen strike category (`melee` vs `ranged`) and attack mode
 * (`single` vs `full`), pausing full-attack-only stances on single attacks and standard-attack-only
 * stances (`Vital Strike`, `Cleave`) on full attacks or ineligible charges.
 */
export function filterStancesForStrike(
  toggles: readonly StanceToggleDescriptor[],
  options: {
    readonly category: "melee" | "ranged";
    readonly mode: "single" | "full";
    readonly charge?: boolean;
    readonly springAttack?: boolean;
    readonly rulesetVariant?: "paizo_1pp" | "eitr_2021";
    readonly hasSavageCharge?: boolean;
  },
): readonly FilteredStanceDescriptor[] {
  const out: FilteredStanceDescriptor[] = [];
  const eitrSavageChargeOk = options.rulesetVariant === "eitr_2021"
    && Boolean(options.hasSavageCharge)
    && Boolean(options.charge || options.springAttack)
    && options.mode !== "full";

  for (const t of toggles) {
    if (options.category === "melee" && RANGED_ONLY_STANCES.has(t.id)) continue;
    if (options.category === "ranged" && MELEE_ONLY_STANCES.has(t.id)) continue;
    const pausedFullOnly = options.mode === "single" && t.active && FULL_ATTACK_ONLY_STANCES.has(t.id);
    const isStandardOnly = STANDARD_ATTACK_ONLY_STANCES.has(t.id);
    const isVitalStrike = VITAL_STRIKE_STANCES.has(t.id);
    const pausedStandardOnly = t.active && isStandardOnly && (
      options.mode === "full"
      || (Boolean(options.charge || options.springAttack) && !(isVitalStrike && eitrSavageChargeOk))
    );
    const paused = pausedFullOnly || pausedStandardOnly;
    let pauseReason: string | null = null;
    if (pausedFullOnly) pauseReason = "Requires Full Attack";
    else if (pausedStandardOnly) pauseReason = "Requires Standard Attack";
    out.push({
      ...t,
      paused,
      pauseReason,
    });
  }
  return out;
}

export interface ConditionLegalityResult {
  readonly blocks: readonly { readonly code: string; readonly reason: string; readonly overridable: true }[];
  readonly autoConcealmentPercent: number;
}

/**
 * Evaluate PF1e condition legality gates for an attack or stance toggle.
 */
export function evaluateConditionLegalityGates(input: {
  readonly statuses: ReadonlySet<string> | readonly string[];
  readonly isBow?: boolean;
  readonly isCrossbow?: boolean;
  readonly isTwoHanded?: boolean;
  readonly requestedStances?: readonly string[];
  readonly fatigueImmune?: boolean;
  readonly exhaustionImmune?: boolean;
}): ConditionLegalityResult {
  const st = input.statuses instanceof Set ? input.statuses : new Set(input.statuses);
  const blocks: { code: string; reason: string; overridable: true }[] = [];

  if (st.has("prone") && input.isBow && !input.isCrossbow) {
    blocks.push({
      code: "prone-bow",
      reason: "Prone characters cannot fire bows (crossbows remain legal; CRB p. 568).",
      overridable: true,
    });
  }
  if (st.has("grappled") && input.isTwoHanded) {
    blocks.push({
      code: "grappled-two-handed",
      reason: "Grappled creatures cannot attack with two-handed weapons (CRB p. 567).",
      overridable: true,
    });
  }
  const blockedByExhaustion = st.has("exhausted") && !input.exhaustionImmune;
  const blockedByFatigue = st.has("fatigued") && !input.fatigueImmune;
  if (blockedByExhaustion || blockedByFatigue) {
    const req = new Set(input.requestedStances ?? []);
    if (req.has("self:mode:rage") || req.has("self:mode:bloodrage")) {
      blocks.push({
        code: "fatigued-rage",
        reason: blockedByExhaustion
          ? "Exhausted characters cannot enter Rage or Bloodrage without exhaustion immunity (CRB p. 32)."
          : "Fatigued characters cannot enter Rage or Bloodrage without fatigue immunity (CRB p. 32).",
        overridable: true,
      });
    }
    if (req.has("self:mode:charge")) {
      blocks.push({
        code: "fatigued-charge",
        reason: "Fatigued or exhausted characters cannot Charge (CRB p. 567).",
        overridable: true,
      });
    }
  }

  return {
    blocks,
    autoConcealmentPercent: st.has("blinded") ? 50 : 0,
  };
}

/**
 * Pause target-bound modes (`Smite Evil`, `Challenge`, `Studied Target`) when attacking a different
 * target than the bound target UUID — without mutating sheet dock state or revealing alignment!
 */
export function evaluateTargetBoundModes(input: {
  readonly activeStances: readonly string[];
  readonly stanceTargets: Readonly<Record<string, string | null | undefined>>;
  readonly currentTargetUuid: string | null | undefined;
}): { readonly effectiveStances: readonly string[]; readonly pausedModes: readonly string[] } {
  const effective: string[] = [];
  const paused: string[] = [];
  for (const id of input.activeStances) {
    if (TARGET_BOUND_STANCES.has(id)) {
      const boundUuid = input.stanceTargets[id];
      if (boundUuid && input.currentTargetUuid && boundUuid !== input.currentTargetUuid) {
        paused.push(id);
        continue;
      }
    }
    effective.push(id);
  }
  return { effectiveStances: effective, pausedModes: paused };
}

export interface ReachPivotChip {
  readonly kind: "switch-backup" | "enable-lunge";
  readonly label: string;
  readonly backupItemId?: string;
}

/**
 * Emit at most ONE inline pivot chip when a melee strike is in a reach dead-zone or out of reach.
 */
export function buildReachPivotChip(input: {
  readonly rangeStatus: "in-reach" | "reach-dead-zone" | "out-of-reach";
  readonly targetDistanceFt: number;
  readonly backupWeapons?: readonly { readonly id: string; readonly name: string; readonly minReachFt: number; readonly maxReachFt: number }[];
  readonly hasLunge?: boolean;
  readonly lungeActive?: boolean;
  readonly currentMaxReachFt?: number;
}): ReachPivotChip | null {
  if (input.rangeStatus === "in-reach") return null;

  const matchingBackup = (input.backupWeapons ?? []).find(
    (w) => input.targetDistanceFt >= w.minReachFt && input.targetDistanceFt <= w.maxReachFt,
  );
  if (matchingBackup) {
    return {
      kind: "switch-backup",
      label: `Switch to ${matchingBackup.name}`,
      backupItemId: matchingBackup.id,
    };
  }

  if (
    input.rangeStatus === "out-of-reach"
    && input.hasLunge
    && !input.lungeActive
    && input.currentMaxReachFt !== undefined
    && input.targetDistanceFt <= input.currentMaxReachFt + 5
  ) {
    return { kind: "enable-lunge", label: "Enable Lunge (+5 ft)" };
  }

  return null;
}

/**
 * When equipping a non-buckler shield while holding a versatile `2h` weapon, step grip to `1h`.
 */
export function evaluateShieldGripStep(input: {
  readonly equippedShieldName: string;
  readonly isBuckler?: boolean;
  readonly heldWeapons: readonly { readonly id: string; readonly name: string; readonly held: string; readonly versatile1hCapable: boolean }[];
}): readonly { readonly itemId: string; readonly weaponName: string; readonly nextHeld: "1h" }[] {
  const isBuckler = input.isBuckler ?? /buckler/i.test(input.equippedShieldName);
  if (isBuckler) return [];
  return input.heldWeapons
    .filter((w) => w.held === "2h" && w.versatile1hCapable)
    .map((w) => ({ itemId: w.id, weaponName: w.name, nextHeld: "1h" as const }));
}

export interface ZeroAmmoAction {
  readonly kind: "normal" | "reload-and-roll" | "reload" | "switch-stack" | "empty";
  readonly label: string;
  readonly alternateStackId?: string;
}

/**
 * Morph 0-ammo attack triggers into explicit Reload / Switch Stack / Rapid Reload & Roll actions
 * without silently auto-spending expensive special-material ammo stacks.
 */
export function evaluateZeroAmmoContinuity(input: {
  readonly remainingAmmo: number;
  readonly hasTrackedMagazine: boolean;
  readonly hasRapidReload: boolean;
  readonly compatibleStacks: readonly { readonly id: string; readonly name: string; readonly quantity: number; readonly isSpecialMaterial?: boolean }[];
}): ZeroAmmoAction {
  if (input.remainingAmmo > 0) {
    return { kind: "normal", label: "Attack" };
  }
  const available = input.compatibleStacks.filter((s) => s.quantity > 0);
  if (input.hasTrackedMagazine && available.length > 0) {
    if (input.hasRapidReload) {
      return { kind: "reload-and-roll", label: "Reload & Roll", alternateStackId: available[0]!.id };
    }
    return { kind: "reload", label: "Reload", alternateStackId: available[0]!.id };
  }
  if (available.length > 0) {
    // Prefer mundane stack over special-material stack when suggesting a manual switch
    const preferred = available.find((s) => !s.isSpecialMaterial) ?? available[0]!;
    return {
      kind: "switch-stack",
      label: `Switch: ${preferred.name}`,
      alternateStackId: preferred.id,
    };
  }
  return { kind: "empty", label: "Out of Ammo" };
}

export interface SpellRecallMatch {
  readonly sourceType: "item" | "pool";
  readonly itemId: string;
  readonly itemName: string;
  readonly kind: "pearl-of-power" | "runestone-of-power" | "magus-spell-recall" | "magus-improved-spell-recall";
  readonly spellLevel: number;
  readonly chargesRemaining: number;
  readonly poolCost: number;
  readonly actionCost: "standard" | "swift";
  readonly allowUnpreparedSpellbook?: boolean;
}

export interface PreparedAttackSubmissionPlan {
  readonly effectiveStances: readonly string[];
  readonly pausedModes: readonly string[];
  readonly conditionGates: ConditionLegalityResult;
  readonly isBow: boolean;
  readonly isCrossbow: boolean;
  readonly blockedWithoutOverride: boolean;
  readonly actionModeTag: "action:standard-attack" | "action:full-attack" | "action:charge";
}

/**
 * Detect bow vs crossbow using structured weapon metadata first (`weaponGroups`, `tag`, `subType`),
 * falling back to label matching only when metadata is absent.
 */
export function classifyBowOrCrossbow(weapon: {
  readonly label?: string;
  readonly tag?: string;
  readonly weaponGroups?: readonly string[];
}): { readonly isBow: boolean; readonly isCrossbow: boolean } {
  const groups = (weapon.weaponGroups ?? []).map((g) => String(g).toLowerCase());
  const text = `${weapon.tag ?? ""} ${weapon.label ?? ""}`.toLowerCase();
  const isCrossbow = groups.some((g) => g.includes("crossbow")) || text.includes("crossbow");
  const isBow = !isCrossbow && (
    groups.some((g) => g === "bows" || g === "bow")
    || /\b(longbow|shortbow|composite\s+bow|bow)\b/i.test(text)
  );
  return { isBow, isCrossbow };
}

/**
 * Shared single-source attack preparation used by BOTH Attack Dialog preview AND submission
 * so paused target-bound modes, strike-category filtering, and condition legality blocks never diverge!
 */
export function prepareAttackSubmissionPlan(input: {
  readonly category: "melee" | "ranged";
  readonly mode: "single" | "full";
  readonly statuses: ReadonlySet<string> | readonly string[];
  readonly weapon: { readonly label?: string; readonly tag?: string; readonly weaponGroups?: readonly string[]; readonly weaponGrip?: string };
  readonly activeStances: readonly string[];
  readonly stanceTargets?: Readonly<Record<string, string | null | undefined>>;
  readonly currentTargetUuid?: string | null;
  readonly overrideConditionBlocks?: boolean;
  readonly charge?: boolean;
  readonly springAttack?: boolean;
  readonly rulesetVariant?: "paizo_1pp" | "eitr_2021";
  readonly hasSavageCharge?: boolean;
  readonly fatigueImmune?: boolean;
  readonly exhaustionImmune?: boolean;
}): PreparedAttackSubmissionPlan {
  const { isBow, isCrossbow } = classifyBowOrCrossbow(input.weapon);
  const chargeActive = Boolean(input.charge || input.activeStances.includes("self:mode:charge"));
  const targetBound = evaluateTargetBoundModes({
    activeStances: input.activeStances,
    stanceTargets: input.stanceTargets ?? {},
    currentTargetUuid: input.currentTargetUuid ?? null,
  });
  const strikeFiltered = filterStancesForStrike(
    targetBound.effectiveStances.map((id) => ({ id, label: id, active: true })),
    {
      category: input.category,
      mode: input.mode,
      charge: chargeActive,
      springAttack: input.springAttack,
      rulesetVariant: input.rulesetVariant,
      hasSavageCharge: input.hasSavageCharge,
    },
  );
  const effectiveStances = strikeFiltered.filter((s) => !s.paused).map((s) => s.id);
  const pausedModes = [
    ...targetBound.pausedModes,
    ...strikeFiltered.filter((s) => s.paused).map((s) => s.id),
  ];
  const requestedStancesForGates = chargeActive && !effectiveStances.includes("self:mode:charge")
    ? [...effectiveStances, "self:mode:charge"]
    : effectiveStances;
  const conditionGates = evaluateConditionLegalityGates({
    statuses: input.statuses,
    isBow,
    isCrossbow,
    isTwoHanded: input.weapon.weaponGrip === "2h",
    requestedStances: requestedStancesForGates,
    fatigueImmune: input.fatigueImmune,
    exhaustionImmune: input.exhaustionImmune,
  });
  const actionModeTag: "action:standard-attack" | "action:full-attack" | "action:charge" = chargeActive
    ? "action:charge"
    : (input.mode === "full" ? "action:full-attack" : "action:standard-attack");
  return {
    effectiveStances,
    pausedModes,
    conditionGates,
    isBow,
    isCrossbow,
    blockedWithoutOverride: conditionGates.blocks.length > 0 && !input.overrideConditionBlocks,
    actionModeTag,
  };
}

/**
 * Match a spent spell against an owned charged Pearl of Power (prepared casters) or
 * Runestone of Power (spontaneous casters) of matching spell level (confirm-first, never auto-cast!).
 */
export function findMatchingSpellRecallItem(input: {
  readonly spellLevel: number;
  readonly preparedValue: number;
  readonly preparedMax: number;
  /** Caster preparation mode: `"prepared"` matches Pearls of Power; `"spontaneous"` matches Runestones of Power. */
  readonly preparationMode?: "prepared" | "spontaneous" | "auto";
  readonly ownedItems: readonly { readonly id: string; readonly name: string; readonly charges: number }[];
}): SpellRecallMatch | null {
  const mode = input.preparationMode ?? "prepared";
  if (input.spellLevel <= 0) return null;
  if (mode === "prepared" && (input.preparedMax <= 0 || input.preparedValue > 0)) return null;
  if (mode === "spontaneous" && input.preparedValue > 0) return null;

  const levelWordMap: Record<number, string> = {
    1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", 6: "6th", 7: "7th", 8: "8th", 9: "9th",
  };
  const ord = levelWordMap[input.spellLevel];

  for (const item of input.ownedItems) {
    if (item.charges <= 0) continue;
    const lower = item.name.toLowerCase();
    const isPearl = lower.includes("pearl of power");
    const isRunestone = lower.includes("runestone of power");
    if (!isPearl && !isRunestone) continue;
    if (mode === "prepared" && !isPearl) continue;
    if (mode === "spontaneous" && !isRunestone) continue;
    const matchesLevel =
      (ord && lower.includes(ord))
      || new RegExp(`\\blevel\\s*${input.spellLevel}\\b`, "i").test(lower)
      || new RegExp(`\\(${input.spellLevel}\\)`).test(lower);
    if (matchesLevel) {
      return {
        sourceType: "item",
        itemId: item.id,
        itemName: item.name,
        kind: isPearl ? "pearl-of-power" : "runestone-of-power",
        spellLevel: input.spellLevel,
        chargesRemaining: item.charges,
        poolCost: 1,
        actionCost: "standard",
      };
    }
  }
  return null;
}

/**
 * Generalized `SpellPoolRecall` matcher supporting BOTH item-backed recall (Pearl/Runestone of Power)
 * and pool-backed recall (Magus Spell Recall L4+ / Improved Spell Recall L11+ via Arcane Pool).
 */
export function findMatchingSpellRecallSource(input: {
  readonly spellLevel: number;
  readonly preparedValue: number;
  readonly preparedMax: number;
  readonly preparationMode?: "prepared" | "spontaneous" | "auto";
  readonly ownedItems: readonly { readonly id: string; readonly name: string; readonly charges: number }[];
  readonly magusLevel?: number;
  readonly arcanePoolItemId?: string | null;
  readonly arcanePoolItemName?: string;
  readonly arcanePoolRemaining?: number;
  readonly spellWasPreparedToday?: boolean;
}): SpellRecallMatch | null {
  // Prefer swift-action Magus Spell Recall when available on a Magus spell
  if ((input.magusLevel ?? 0) >= 4 && (input.arcanePoolRemaining ?? 0) > 0 && input.preparedValue <= 0) {
    const wasPrepared = input.spellWasPreparedToday ?? (input.preparedMax > 0);
    const evalRes = evaluateMagusSpellRecall({
      magusLevel: input.magusLevel ?? 0,
      spellLevel: input.spellLevel,
      arcanePoolRemaining: input.arcanePoolRemaining ?? 0,
      spellWasPreparedToday: wasPrepared,
    });
    if (evalRes.allowed) {
      return {
        sourceType: "pool",
        itemId: input.arcanePoolItemId ?? "arcane-pool",
        itemName: input.arcanePoolItemName ?? (evalRes.usedImprovedRecall ? "Improved Spell Recall (Arcane Pool)" : "Spell Recall (Arcane Pool)"),
        kind: evalRes.usedImprovedRecall ? "magus-improved-spell-recall" : "magus-spell-recall",
        spellLevel: input.spellLevel,
        chargesRemaining: input.arcanePoolRemaining ?? 0,
        poolCost: evalRes.poolCost,
        actionCost: "swift",
        allowUnpreparedSpellbook: evalRes.usedImprovedRecall,
      };
    }
  }

  return findMatchingSpellRecallItem({
    spellLevel: input.spellLevel,
    preparedValue: input.preparedValue,
    preparedMax: input.preparedMax,
    preparationMode: input.preparationMode,
    ownedItems: input.ownedItems,
  });
}
