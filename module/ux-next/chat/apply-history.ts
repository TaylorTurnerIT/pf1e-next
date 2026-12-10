/**
 * Pure-TS Smart Apply Cluster, Multi-Hit DR Sequencing, Self-Damage Safety & 1-Click Undo (Phase A1).
 *
 * Guarantees:
 * - Multi-hit `Apply All` applies each hitting attack sequentially so Damage Reduction applies
 *   per hit (NEVER pooled unless `clusteredShotsApplied === true`).
 * - Exact delta snapshots `{ hp, temp, nonlethal, vigor, wounds }` detect unrelated HP drift
 *   before reverting so `Undo` never clobbers later manual edits silently.
 * - Untargeted cards resolving solely to the attacker's own PC require an explicit 2-click
 *   `Apply to self?` confirmation.
 * - Supports `damage`, `heal` (negative), `nonlethal`, and `×2` (`ratio: 2`) modes cleanly.
 */

export interface ActorHealthSnapshot {
  readonly actorUuid: string;
  readonly hp: number;
  readonly temp: number;
  readonly nonlethal: number;
  readonly vigor?: number;
  readonly tempVigor?: number;
  readonly wounds?: number;
  readonly defensePools?: Readonly<Record<string, number>>;
  readonly erDefensePools?: Readonly<Record<string, number>>;
}

export interface AppliedUndoRecord {
  readonly buttonKey: string;
  readonly appliedAt: number;
  readonly messageId?: string | null;
  readonly appliedOpIds?: readonly string[];
  readonly entries: readonly {
    readonly actorUuid: string;
    readonly before: ActorHealthSnapshot;
    readonly after: ActorHealthSnapshot;
  }[];
}

export interface UndoDriftCheck {
  readonly hasDrift: boolean;
  readonly driftedActorUuids: readonly string[];
  readonly revertPlans: readonly {
    readonly actorUuid: string;
    readonly deltaHp: number;
    readonly deltaTemp: number;
    readonly deltaNonlethal: number;
    readonly exactTarget: ActorHealthSnapshot;
  }[];
}

export interface AttackHitEntry {
  readonly attackIndex: number;
  readonly hit: boolean;
  readonly rawTotal: number;
  readonly postDrTotal?: number;
}

export interface ApplyAllHitsPlan {
  readonly eligible: boolean;
  readonly hitCount: number;
  readonly orderedAttackIndices: readonly number[];
  readonly sequentialPerHit: boolean;
  readonly displayTotal: number;
  readonly buttonLabel: string;
}

export type SmartApplyMode = "damage" | "heal" | "nonlethal";

export interface SmartApplyAdjustedPayload {
  readonly amount: number;
  readonly asNonlethal: boolean;
  readonly ratio: number;
  readonly mode: SmartApplyMode;
}

/**
 * Build the `Apply All (N hits · Total)` cluster plan.
 * Always runs sequentially per hit unless `clusteredShotsApplied === true`.
 */
export function buildSequentialMultiHitPlan(
  attacks: readonly AttackHitEntry[],
  options: {
    readonly clusteredShotsApplied?: boolean;
    readonly gmPrivacyMode?: boolean;
    readonly viewerIsGM?: boolean;
  } = {},
): ApplyAllHitsPlan {
  const hits = attacks.filter((a) => a.hit && a.rawTotal > 0);
  const clustered = Boolean(options.clusteredShotsApplied);
  if (hits.length < 2 || clustered) {
    return {
      eligible: false,
      hitCount: hits.length,
      orderedAttackIndices: hits.map((h) => h.attackIndex),
      sequentialPerHit: !clustered,
      displayTotal: 0,
      buttonLabel: "",
    };
  }
  const showPostDr = Boolean(options.viewerIsGM) || options.gmPrivacyMode === false;
  const displayTotal = hits.reduce(
    (sum, h) => sum + (showPostDr && h.postDrTotal !== undefined ? h.postDrTotal : h.rawTotal),
    0,
  );
  return {
    eligible: true,
    hitCount: hits.length,
    orderedAttackIndices: hits.map((h) => h.attackIndex),
    sequentialPerHit: true,
    displayTotal,
    buttonLabel: `Apply All (${hits.length} hits · ${displayTotal})`,
  };
}

/**
 * Resolve `Apply` / `½` / `×2` / `Heal` / `Nonlethal` adjustments cleanly for `ActorPF#applyDamage`.
 */
export function resolveApplyModeAdjustment(
  baseAmount: number,
  mode: SmartApplyMode,
  ratio = 1,
): SmartApplyAdjustedPayload {
  const cleanRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const scaled = Math.floor(Math.abs(baseAmount) * cleanRatio);
  if (mode === "heal") {
    return { amount: -scaled, asNonlethal: false, ratio: cleanRatio, mode };
  }
  if (mode === "nonlethal") {
    return { amount: scaled, asNonlethal: true, ratio: cleanRatio, mode };
  }
  return { amount: scaled, asNonlethal: false, ratio: cleanRatio, mode: "damage" };
}

/**
 * Self-Damage Safety Guard: on untargeted cards whose recipients resolve solely to the attacker's
 * own PC, require an explicit second click (`Apply to self?`).
 */
export function evaluateSelfDamageGuard(input: {
  readonly cardHadExplicitTarget: boolean;
  readonly attackerActorUuid: string | null | undefined;
  readonly resolvedRecipientUuids: readonly string[];
  readonly mode: SmartApplyMode;
  readonly alreadyArmedSelfConfirm?: boolean;
}): { readonly requireConfirm: boolean; readonly promptLabel: string | null } {
  if (input.mode === "heal" || input.cardHadExplicitTarget || !input.attackerActorUuid) {
    return { requireConfirm: false, promptLabel: null };
  }
  const soleSelf =
    input.resolvedRecipientUuids.length === 1
    && input.resolvedRecipientUuids[0] === input.attackerActorUuid;
  if (!soleSelf || input.alreadyArmedSelfConfirm) {
    return { requireConfirm: false, promptLabel: null };
  }
  return { requireConfirm: true, promptLabel: "Apply to self?" };
}

/**
 * Compare current actor health against recorded `after` snapshot to detect unrelated manual HP edits
 * before executing 1-click Undo.
 */
export function checkUndoDrift(
  record: AppliedUndoRecord,
  currentByUuid: ReadonlyMap<string, ActorHealthSnapshot>,
): UndoDriftCheck {
  const driftedActorUuids: string[] = [];
  const revertPlans: UndoDriftCheck["revertPlans"][number][] = [];

  for (const entry of record.entries) {
    const cur = currentByUuid.get(entry.actorUuid);
    if (!cur) continue;
    const drifted =
      cur.hp !== entry.after.hp
      || cur.temp !== entry.after.temp
      || cur.nonlethal !== entry.after.nonlethal
      || (entry.after.vigor !== undefined && cur.vigor !== entry.after.vigor)
      || (entry.after.tempVigor !== undefined && cur.tempVigor !== entry.after.tempVigor)
      || (entry.after.wounds !== undefined && cur.wounds !== entry.after.wounds);
    if (drifted) driftedActorUuids.push(entry.actorUuid);

    const deltaHp = entry.before.hp - entry.after.hp;
    const deltaTemp = entry.before.temp - entry.after.temp;
    const deltaNonlethal = entry.before.nonlethal - entry.after.nonlethal;
    const evaluatePoolMapDrift = (
      beforeMap: Readonly<Record<string, number>> | undefined,
      afterMap: Readonly<Record<string, number>> | undefined,
      curMap: Readonly<Record<string, number>> | undefined,
    ): { readonly drifted: boolean; readonly restore: Record<string, number> } => {
      const poolIds = new Set<string>([
        ...Object.keys(beforeMap ?? {}),
        ...Object.keys(afterMap ?? {}),
      ]);
      let mapDrifted = false;
      const restore: Record<string, number> = {};
      for (const poolId of poolIds) {
        const hasBefore = Boolean(beforeMap && Object.prototype.hasOwnProperty.call(beforeMap, poolId));
        const hasAfter = Boolean(afterMap && Object.prototype.hasOwnProperty.call(afterMap, poolId));
        const beforeRem = hasBefore ? beforeMap![poolId]! : afterMap![poolId]!;
        const afterRem = hasAfter ? afterMap![poolId]! : beforeRem;
        const hasCur = Boolean(curMap && Object.prototype.hasOwnProperty.call(curMap, poolId));
        const curRem = hasCur ? curMap![poolId] : undefined;
        // Detect BOTH balance drift AND vanished/removed pools (never resurrect a vanished pool on Undo!).
        if (hasAfter && (!hasCur || curRem === undefined || curRem !== afterRem)) {
          mapDrifted = true;
        }
        const deltaPool = beforeRem - afterRem;
        if (hasCur && curRem !== undefined && deltaPool !== 0) {
          restore[poolId] = Math.max(0, curRem + deltaPool);
        }
      }
      return { drifted: mapDrifted, restore };
    };
    const drPoolCheck = evaluatePoolMapDrift(entry.before.defensePools, entry.after.defensePools, cur.defensePools);
    const erPoolCheck = evaluatePoolMapDrift(entry.before.erDefensePools, entry.after.erDefensePools, cur.erDefensePools);
    const poolDrifted = drPoolCheck.drifted || erPoolCheck.drifted;
    const defensePools = drPoolCheck.restore;
    const erDefensePools = erPoolCheck.restore;
    if (poolDrifted && !drifted) {
      driftedActorUuids.push(entry.actorUuid);
    }
    revertPlans.push({
      actorUuid: entry.actorUuid,
      deltaHp,
      deltaTemp,
      deltaNonlethal,
      exactTarget: {
        actorUuid: entry.actorUuid,
        hp: cur.hp + deltaHp,
        temp: Math.max(0, cur.temp + deltaTemp),
        nonlethal: Math.max(0, cur.nonlethal + deltaNonlethal),
        ...(entry.before.vigor !== undefined && cur.vigor !== undefined
          ? { vigor: cur.vigor + (entry.before.vigor - (entry.after.vigor ?? entry.before.vigor)) }
          : {}),
        ...(entry.before.tempVigor !== undefined && cur.tempVigor !== undefined
          ? { tempVigor: Math.max(0, cur.tempVigor + (entry.before.tempVigor - (entry.after.tempVigor ?? entry.before.tempVigor))) }
          : {}),
        ...(entry.before.wounds !== undefined && cur.wounds !== undefined
          ? { wounds: cur.wounds + (entry.before.wounds - (entry.after.wounds ?? entry.before.wounds)) }
          : {}),
        ...(Object.keys(defensePools).length > 0 ? { defensePools } : {}),
        ...(Object.keys(erDefensePools).length > 0 ? { erDefensePools } : {}),
      },
    });
  }

  return {
    hasDrift: driftedActorUuids.length > 0,
    driftedActorUuids,
    revertPlans,
  };
}
