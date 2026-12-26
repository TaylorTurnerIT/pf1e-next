/**
 * PF1e-Next Foundry VTT v14 Runtime Bindings Façade (`module/ux-next/foundry-bindings.ts`, Layer 3).
 *
 * Thin runtime registration façade sitting atop the strict 4-layer acyclic DAG:
 * - L0a: `module/combat-next/aoe-geometry.ts`
 * - L0b: `module/ux-next/actor-lock.ts`
 * - L1:  `module/ux-next/public-privacy-serializer.ts`
 * - L2:  `module/ux-next/spell-card-controller.ts`
 * - L3:  `module/ux-next/foundry-bindings.ts` (re-exports all 26 public symbols unchanged)
 */

import {
  parseEnricher,
  renderEnricherHtml,
} from "../chat/next-enrichers";
import type { FullAttackResolutionResult } from "../combat-next/action-resolver";
import {
  computeStabilizeCheckParams,
  extractActorLifeState,
} from "../combat-next/hp-state-machine";
import type { SpellCastResolution } from "../combat-next/spell-resolver";
import { extractActorDefenses } from "../combat-next/target-defense-adapter";
import {
  adviseLiveEncounterStrategy,
  adviseLiveNpcAoo,
  adviseLiveNpcTurn,
  clearCachedBeliefBoards,
  observeChatMessageForBeliefs,
  type GmTacticalAdviceView,
  type TacticalRuntimeLike,
} from "./apps/gm-tactical-advisor";
import {
  getSharedGmTacticalPreviewController,
  type GmTacticalPreviewController,
  type GmTacticalPreviewRuntimeLike,
} from "./canvas/gm-tactical-preview-controller";
import type { BeliefBoardMode, TacticalCanvasPreview, TacticalOverrideMode } from "../combat-next/tactical-ai/index";
import {
  NPC_COMPACT_TEMPLATE,
  createNpcCompactActionHandlers,
  prepareNpcCompactContext,
  type NpcCompactActionCallbacks,
  type NpcSpecialAbilityInput,
  type NpcSpellEntryInput,
  type PrepareNpcCompactContextInput,
} from "./sheets/npc-compact-sheet";
import type { StrikeItemInput } from "../combat-next/strike-factory";
import type { ActorAbpSelections } from "../rules/abp-engine";
import {
  CHARACTER_SHEET_APP_CONFIG,
  CHARACTER_SHEET_TEMPLATE,
  createCharacterSheetUiState,
  prepareCharacterSheetContext,
  setCharacterSheetTab,
  toggleConcentrationPanel,
  toggleConditionsExpanded,
  toggleHeaderSidebar,
  toggleInspectedStat,
  type CharacterSheetTabId,
  type CharacterSheetUiState,
  type PrepareCharacterSheetInput,
  type SheetAbilityInput,
  type SheetBuffInput,
  type SheetConditionInput,
  type SheetSkillInput,
} from "./sheets/character-sheet";
import { migrateLegacyAuraManagedEffects } from "./canvas/foundry-aura-bridge.mjs";
import {
  createTacticalOverlayController,
  type TacticalOverlayController,
} from "./canvas/tactical-overlay-controller";
import { findDefeatedTargetsToClear } from "./apps/combat-tracker-state";
import { buildTurnStartStripContext, type TurnStartActorInput } from "./apps/turn-start-strip";
import {
  applyArchetypesToLiveActor,
  computeActorArchetypePlan,
  rollbackLastArchetypeApplication,
  syncActorArchetypesOnLevelChange,
  validateActorArchetypeSelection,
  type LiveActorLike,
} from "./apps/actor-archetype-service";
import {
  buildSequentialMultiHitPlan,
  checkUndoDrift,
  evaluateSelfDamageGuard,
  resolveApplyModeAdjustment,
  type ActorHealthSnapshot,
  type AppliedUndoRecord,
} from "./chat/apply-history";
import { evaluateShieldGripStep } from "./sheets/friction-helpers";
import {
  clearLockStateForTests,
  deferAfterLocks,
  getActorLockKey,
  getCardLockKey,
  isAnyLockHeld,
  serializeSpellCardMutation,
  withActorLock,
  withCardLock,
  withOrderedLocks,
  type LockContext,
} from "./actor-lock";
import {
  handleCombatTurnParkReplySocketMessage,
  handleCombatTurnParkSocketMessage,
  type CombatTurnParkSocketRuntime,
} from "./combat-turn-park-socket";
import {
  acquireGmWriterLease,
  clearGmWriterStateForTests,
  evaluateCardAutomationEligibility,
  getLocalGmSessionId,
  hasActiveGM,
  isActiveGmRuntime,
  isGmWriterLeaseActive,
  releaseGmWriterLease,
  setLocalGmSessionIdForTests,
  withExclusiveGmWriter,
  type CardAutomationEligibility,
  type GmWriterLeaseResult,
} from "./gm-writer";
import {
  ATTACK_NEXT_CARD_TEMPLATE,
  DAMAGE_NEXT_CARD_TEMPLATE,
  MAX_APPLIED_OPS,
  MAX_PRIVATE_GM_SNAPSHOTS,
  MAX_PRIVATE_GM_STORE_BYTES,
  PF1_NEXT_TEMPLATE_PATHS,
  SPELL_NEXT_CARD_TEMPLATE,
  buildCanonicalOpId,
  buildChatButtonKey,
  buildFoundryFlagMapReplacePatch,
  buildNextAppliedOpsLedger,
  buildPrivateSnapshotKey,
  buildRemovedAppliedOpsLedger,
  buildRemovedAppliedOpsPatch,
  cacheGmAttackSnapshot,
  cacheGmSpellSnapshot,
  captureGmAttackSnapshotOnCreate,
  checkAppliedOpsEligibility,
  checkHiddenOpReceiptEligibility,
  clearGmSnapshotCache,
  discardGmAttackSnapshot,
  encodeFoundryFlagKey,
  extractChatActionPayload,
  findPersistedGmSnapshot,
  findPersistedGmSpellSnapshot,
  handleDeletedChatMessageSnapshot,
  handlePF1NextChatAction,
  hasPrivateClientSnapshotStore,
  hydrateAttackCardForViewer,
  isAutoHiddenTargetMutationAllowed,
  isGmPrivacyEnforced,
  markChatButtonApplied,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  readActorAppliedOps,
  readHiddenOpReceipts,
  readPrivateAppliedButtons,
  recomputeLiveDrPoolDamageForActor,
  reconcileHiddenOpReceipt,
  recordHiddenOpReceipt,
  recordPrivateAppliedButtons,
  removeHiddenOpReceipts,
  removePrivateAppliedButtons,
  renderPendingHiddenReconciliationStrip,
  resolveTargetActors,
  restoreAppliedChatButtons,
  unmarkChatButtonApplied,
  type AppliedOpsLedger,
  type ChatActionOutcome,
  type ChatActionPayload,
  type FoundryEnricherEntry,
  type FoundryRuntimeAdapter,
  type HiddenOpReceiptRecord,
  type MessageLikeRecord,
  type PF1NextRuntimeRegistrationResult,
} from "./public-privacy-serializer";
import {
  bindPrePublicationSpellCapture,
  captureGmSpellSnapshotOnCreate,
  clearPrePublicationCapturesForTests,
  handlePF1NextSpellOrEnricherAction,
  handleSpellActionReplySocketMessage,
  handleSpellAoECaptureReplySocketMessage,
  handleSpellAoECaptureSocketMessage,
  handleSpellSaveSocketMessage,
  handleSpellSrSocketMessage,
  hydrateNextCardForViewer,
  requestPrePublicationSpellCapture,
  type SpellCreatedEffectRef,
} from "./spell-card-controller";
import {
  MOVEMENT_AOO_CARD_TEMPLATE,
  buildMovementAooCardViewModel,
  cloneMutableMovementAooFlagPayload,
  computeMovementAcrobaticsDc,
  debitMovementAooReaction,
  dismissMovementAooCard,
  renderMovementAooCardFallbackHtml,
  resolveMovementAcrobaticsRoll,
  sanitizeMovementCardStateForPublic,
  type MovementAooCardState,
} from "./chat/movement-aoo-card";
import { installLazyPortalTooltips } from "./components/portal-tooltip";
import { registerDefaultTooltipDefinitions } from "./components/tooltip-catalog";

export {
  ATTACK_NEXT_CARD_TEMPLATE,
  DAMAGE_NEXT_CARD_TEMPLATE,
  MAX_APPLIED_OPS,
  MAX_PRIVATE_GM_SNAPSHOTS,
  MAX_PRIVATE_GM_STORE_BYTES,
  MOVEMENT_AOO_CARD_TEMPLATE,
  PF1_NEXT_TEMPLATE_PATHS,
  SPELL_NEXT_CARD_TEMPLATE,
  acquireGmWriterLease,
  applyArchetypesToLiveActor,
  bindPrePublicationSpellCapture,
  buildCanonicalOpId,
  buildFoundryFlagMapReplacePatch,
  buildNextAppliedOpsLedger,
  buildPrivateSnapshotKey,
  buildSequentialMultiHitPlan,
  cacheGmAttackSnapshot,
  cacheGmSpellSnapshot,
  captureGmAttackSnapshotOnCreate,
  captureGmSpellSnapshotOnCreate,
  checkAppliedOpsEligibility,
  checkHiddenOpReceiptEligibility,
  checkUndoDrift,
  clearGmSnapshotCache,
  clearGmWriterStateForTests,
  clearLockStateForTests,
  clearPrePublicationCapturesForTests,
  computeActorArchetypePlan,
  deferAfterLocks,
  discardGmAttackSnapshot,
  encodeFoundryFlagKey,
  evaluateCardAutomationEligibility,
  evaluateSelfDamageGuard,
  extractChatActionPayload,
  findPersistedGmSnapshot,
  findPersistedGmSpellSnapshot,
  getActorLockKey,
  getCardLockKey,
  getLocalGmSessionId,
  handlePF1NextChatAction,
  handlePF1NextSpellOrEnricherAction,
  handleSpellActionReplySocketMessage,
  handleSpellAoECaptureReplySocketMessage,
  handleSpellAoECaptureSocketMessage,
  handleSpellSaveSocketMessage,
  handleSpellSrSocketMessage,
  hasActiveGM,
  hasPrivateClientSnapshotStore,
  hydrateAttackCardForViewer,
  hydrateNextCardForViewer,
  isActiveGmRuntime,
  isAnyLockHeld,
  isAutoHiddenTargetMutationAllowed,
  isGmPrivacyEnforced,
  isGmWriterLeaseActive,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  readActorAppliedOps,
  readHiddenOpReceipts,
  recomputeLiveDrPoolDamageForActor,
  reconcileHiddenOpReceipt,
  recordHiddenOpReceipt,
  releaseGmWriterLease,
  renderPendingHiddenReconciliationStrip,
  requestPrePublicationSpellCapture,
  resolveApplyModeAdjustment,
  rollbackLastArchetypeApplication,
  setLocalGmSessionIdForTests,
  syncActorArchetypesOnLevelChange,
  validateActorArchetypeSelection,
  withActorLock,
  withCardLock,
  withExclusiveGmWriter,
  withOrderedLocks,
  type AppliedOpsLedger,
  type CardAutomationEligibility,
  type ChatActionOutcome,
  type ChatActionPayload,
  type FoundryEnricherEntry,
  type FoundryRuntimeAdapter,
  type GmWriterLeaseResult,
  type HiddenOpReceiptRecord,
  type PF1NextRuntimeRegistrationResult,
};

const BOUND_SOCKETS = new WeakSet<object>();

function escapeHtml(raw: unknown): string {
  return String(raw ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch
  ));
}

interface SnapshotCapableActor {
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly isOwner?: boolean;
  readonly system?: {
    readonly attributes?: {
      readonly hp?: { readonly value?: number; readonly temp?: number; readonly nonlethal?: number };
      readonly vigor?: { readonly value?: number; readonly temp?: number };
      readonly wounds?: { readonly value?: number };
    };
  };
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  update?(data: Record<string, unknown>): Promise<unknown>;
}

/**
 * Shared typed-part mapper for live finite DR/ER pool recomputation across BOTH `Apply All` and single-row `Apply`,
 * preserving `hitGroup` (e.g., Manyshot per-arrow Stoneskin math), materials, magic, precision, and crit metadata.
 */
function mapRawHitPartsForLivePools(
  rawInstances: readonly Record<string, unknown>[] | undefined,
): ChatActionPayload["rawHitParts"] {
  if (!Array.isArray(rawInstances) || rawInstances.length === 0) return undefined;
  const parts = rawInstances
    .map((inst) => {
      const traitsList = Array.isArray(inst?.traits) ? (inst.traits as readonly string[]) : undefined;
      const partTraitsList = Array.isArray(inst?.partTraits) ? (inst.partTraits as readonly string[]) : undefined;
      return {
        ...inst,
        amount: Math.max(0, Math.floor(Number(inst?.amount ?? inst?.value ?? 0))),
        damageType: String(inst?.damageType ?? inst?.type ?? "untyped"),
        ...(Array.isArray(inst?.secondaryDamageTypes) && inst.secondaryDamageTypes.length > 0
          ? { secondaryDamageTypes: inst.secondaryDamageTypes as readonly string[] }
          : {}),
        ...(typeof inst?.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? { hitGroup: inst.hitGroup } : {}),
        ...(traitsList && traitsList.length > 0 ? { traits: traitsList } : {}),
        ...(partTraitsList && partTraitsList.length > 0 ? { partTraits: partTraitsList } : {}),
        ...(typeof inst?.enhancementBonus === "number" && Number.isFinite(inst.enhancementBonus)
          ? { enhancementBonus: inst.enhancementBonus }
          : {}),
        ...(typeof inst?.isActualAdamantine === "boolean" ? { isActualAdamantine: inst.isActualAdamantine } : {}),
        ...(typeof inst?.isMagical === "boolean" ? { isMagical: inst.isMagical } : {}),
        ...(typeof inst?.isRanged === "boolean" ? { isRanged: inst.isRanged } : {}),
        ...(typeof inst?.isAreaEffect === "boolean" ? { isAreaEffect: inst.isAreaEffect } : {}),
        ...(typeof inst?.isWeaponAttack === "boolean" ? { isWeaponAttack: inst.isWeaponAttack } : {}),
        ...(typeof inst?.ignoresDR === "boolean" ? { ignoresDR: inst.ignoresDR } : {}),
        ...(typeof inst?.ignoresHardness === "boolean" ? { ignoresHardness: inst.ignoresHardness } : {}),
        ...(typeof inst?.isNaturalAttack === "boolean" ? { isNaturalAttack: inst.isNaturalAttack } : {}),
        ...(typeof inst?.isChannelEnergy === "boolean" ? { isChannelEnergy: inst.isChannelEnergy } : {}),
        ...(Array.isArray(inst?.attackerDrTraits) && inst.attackerDrTraits.length > 0
          ? { attackerDrTraits: inst.attackerDrTraits as readonly string[] }
          : {}),
        ...(Array.isArray(inst?.attackerAlignmentSubtypes) && inst.attackerAlignmentSubtypes.length > 0
          ? { attackerAlignmentSubtypes: inst.attackerAlignmentSubtypes as readonly string[] }
          : {}),
        ...(inst?.nonlethal === true ? { nonlethal: true } : {}),
      };
    })
    .filter((p) => p.amount > 0);
  return parts.length > 0 ? parts : undefined;
}

/**
 * Shared per-recipient hidden/secret visibility resolver across BOTH `Apply All` and single-row `Apply`.
 * Returns the exact set of actor storage keys whose resolved token is hidden or secret (`disposition === -2`)
 * or whose card outcome was flagged hidden/secret.
 */
function resolveHiddenActorUuidsForTargets(
  actors: readonly SnapshotCapableActor[],
  tokenRefsByActor: { readonly get: (key: object) => unknown },
  runtime: FoundryRuntimeAdapter,
  fallbackAllHidden = false,
  hiddenActors?: ReadonlySet<object>,
): Set<string> {
  const hidden = new Set<string>();
  for (const a of actors) {
    const storageKey = String(a.uuid ?? a.id ?? "unknown");
    if (fallbackAllHidden || hiddenActors?.has(a as object)) {
      hidden.add(storageKey);
      continue;
    }
    const ref = tokenRefsByActor.get(a as object) as { tokenId?: string; id?: string; document?: { hidden?: boolean; disposition?: number }; hidden?: boolean; disposition?: number } | undefined;
    const tid = ref?.tokenId ?? ref?.id;
    const tok = tid ? runtime.canvas?.tokens?.get?.(tid) as { document?: { hidden?: boolean; disposition?: number } } | undefined : undefined;
    if (
      tok?.document?.hidden
      || tok?.document?.disposition === -2
      || ref?.document?.hidden
      || ref?.document?.disposition === -2
      || ref?.hidden
      || ref?.disposition === -2
    ) {
      hidden.add(storageKey);
    }
  }
  return hidden;
}

/**
 * Shared ammunition-commit gate + 30-second GM stale-pending confirmation & durable flag clearing,
 * used by BOTH `Apply All` and single-row `Apply`.
 */
async function checkAndConfirmAmmoCommitGate(
  msgObj: {
    flags?: Record<string, Record<string, unknown> | undefined>;
    update?: (data: Record<string, unknown>) => Promise<unknown>;
    setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
  } | null,
  runtime: FoundryRuntimeAdapter,
): Promise<{ readonly allowed: boolean; readonly clearedPending: boolean }> {
  const msgFlags = msgObj?.flags?.["pf1-next"];
  if (msgFlags?.ammoCommitFailed === true) {
    runtime.ui?.notifications?.warn?.("Cancelled: ammunition debit failed for this attack card.");
    return { allowed: false, clearedPending: false };
  }
  if (msgFlags?.ammoCommitPending !== true) {
    return { allowed: true, clearedPending: false };
  }
  const pendingAt = Number(msgFlags.ammoCommitPendingAt ?? 0);
  const canGmOverrideStalePending = Boolean(runtime.game?.user?.isGM)
    && Number.isFinite(pendingAt)
    && pendingAt > 0
    && (Date.now() - pendingAt) >= 30_000;
  if (!canGmOverrideStalePending) {
    runtime.ui?.notifications?.warn?.("Ammunition debit is still pending for this attack card.");
    return { allowed: false, clearedPending: false };
  }
  const confirmFn =
    runtime.foundry?.applications?.api?.DialogV2?.confirm
    ?? (globalThis as { foundry?: { applications?: { api?: { DialogV2?: { confirm?: (o: Record<string, unknown>) => Promise<boolean> } } } } }).foundry?.applications?.api?.DialogV2?.confirm;
  if (typeof confirmFn === "function") {
    const overrideOk = await confirmFn({
      window: { title: "Override Pending Ammunition?" },
      content: "<p>Ammunition debit has been pending for over 30 seconds. Override and apply this card anyway?</p>",
    });
    if (!overrideOk) return { allowed: false, clearedPending: false };
  }
  if (msgObj && typeof msgObj.update === "function") {
    let updateRes: unknown;
    try {
      updateRes = await msgObj.update({ "flags.pf1-next.ammoCommitPending": false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      runtime.ui?.notifications?.warn?.(`Could not clear pending ammunition flag: ${msg}`);
      return { allowed: false, clearedPending: false };
    }
    const committed = (updateRes !== undefined && updateRes !== null && updateRes !== false)
      || msgObj.flags?.["pf1-next"]?.ammoCommitPending === false;
    if (!committed) {
      runtime.ui?.notifications?.warn?.("Pending ammunition override was cancelled.");
      return { allowed: false, clearedPending: false };
    }
    if (msgFlags) msgFlags.ammoCommitPending = false;
  } else if (msgObj && typeof msgObj.setFlag === "function") {
    let flagRes: unknown;
    try {
      flagRes = await msgObj.setFlag("pf1-next", "ammoCommitPending", false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      runtime.ui?.notifications?.warn?.(`Could not clear pending ammunition flag: ${msg}`);
      return { allowed: false, clearedPending: false };
    }
    const committed = (flagRes !== undefined && flagRes !== null && flagRes !== false)
      || msgObj.flags?.["pf1-next"]?.ammoCommitPending === false;
    if (!committed) {
      runtime.ui?.notifications?.warn?.("Pending ammunition override was cancelled.");
      return { allowed: false, clearedPending: false };
    }
    if (msgFlags) msgFlags.ammoCommitPending = false;
  } else {
    runtime.ui?.notifications?.warn?.("Cannot override pending ammunition: message document cannot be updated.");
    return { allowed: false, clearedPending: false };
  }
  return { allowed: true, clearedPending: true };
}

function readActorHealthSnapshot(actor: SnapshotCapableActor): ActorHealthSnapshot {
  const attrs = actor.system?.attributes ?? {};
  const hp = attrs.hp ?? {};
  const defensePools: Record<string, number> = {};
  const erDefensePools: Record<string, number> = {};
  // Use active actor defenses (`extractActorDefenses`) as the authoritative source of pool existence so
  // stale/orphaned pool balance flags from an expired or removed buff are NEVER treated as live pools on Undo!
  // Normalize all pool keys once via `encodeFoundryFlagKey` so dotted IDs never duplicate or double-encode.
  let hasStructuredDefenses = false;
  try {
    const hasPf1eNext = Boolean((actor as { pf1eNext?: unknown }).pf1eNext);
    if (hasPf1eNext) hasStructuredDefenses = true;
    const defs = extractActorDefenses(actor);
    for (const d of defs.dr) {
      if (d.id && typeof d.poolRemaining === "number" && Number.isFinite(d.poolRemaining)) {
        defensePools[encodeFoundryFlagKey(d.id)] = d.poolRemaining;
      }
    }
    for (const e of defs.energyResistance) {
      if (e.id && typeof e.poolRemaining === "number" && Number.isFinite(e.poolRemaining)) {
        erDefensePools[encodeFoundryFlagKey(e.id)] = e.poolRemaining;
      }
    }
  } catch {
    // Minimal actor mock without full defense schema
  }
  // Only fall back to raw flag balances for minimal mock actors that do not carry `pf1eNext` derived defenses
  if (!hasStructuredDefenses) {
    const rawDrPools = actor.flags?.["pf1-next"]?.drPoolRemaining;
    if (rawDrPools && typeof rawDrPools === "object") {
      for (const [k, v] of Object.entries(rawDrPools as Record<string, unknown>)) {
        const n = Number(v);
        const key = k.includes(".") ? encodeFoundryFlagKey(k) : k;
        if (Number.isFinite(n) && !(key in defensePools)) defensePools[key] = n;
      }
    }
    const rawErPools = actor.flags?.["pf1-next"]?.erPoolRemaining;
    if (rawErPools && typeof rawErPools === "object") {
      for (const [k, v] of Object.entries(rawErPools as Record<string, unknown>)) {
        const n = Number(v);
        const key = k.includes(".") ? encodeFoundryFlagKey(k) : k;
        if (Number.isFinite(n) && !(key in erDefensePools)) erDefensePools[key] = n;
      }
    }
  }
  return {
    actorUuid: String(actor.uuid ?? actor.id ?? "unknown"),
    hp: Number(hp.value ?? 0),
    temp: Number(hp.temp ?? 0),
    nonlethal: Number(hp.nonlethal ?? 0),
    ...(typeof attrs.vigor?.value === "number" ? { vigor: attrs.vigor.value } : {}),
    ...(typeof attrs.vigor?.temp === "number" ? { tempVigor: attrs.vigor.temp } : {}),
    ...(typeof attrs.wounds?.value === "number" ? { wounds: attrs.wounds.value } : {}),
    ...(Object.keys(defensePools).length > 0 ? { defensePools } : {}),
    ...(Object.keys(erDefensePools).length > 0 ? { erDefensePools } : {}),
  };
}

interface UndoDomButtonLike {
  type: string;
  className: string;
  textContent: string;
  innerHTML?: string;
  disabled: boolean;
  setAttribute?(name: string, value: string): void;
  addEventListener: (ev: string, fn: (e: { preventDefault?: () => void }) => void) => void;
  remove?: () => void;
}

function createCompactIconUndoButton(
  doc: { createElement?: (tag: string) => UndoDomButtonLike },
  tooltipLabel: string,
): UndoDomButtonLike | null {
  if (typeof doc?.createElement !== "function") return null;
  const undoBtn = doc.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "pf1-next-card__btn pf1-next-card__undo-btn";
  undoBtn.setAttribute?.("aria-label", tooltipLabel);
  undoBtn.setAttribute?.("data-tooltip", tooltipLabel);
  undoBtn.innerHTML = '<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>';
  return undoBtn;
}

function mountInlineUndoButton(
  root: unknown,
  slotKey: string,
  record: AppliedUndoRecord,
  actorsByUuid: ReadonlyMap<string, SnapshotCapableActor>,
  runtime: FoundryRuntimeAdapter,
  options: {
    readonly tooltipLabel?: string;
    readonly isHiddenTarget?: boolean;
    readonly hiddenActorUuids?: ReadonlySet<string>;
    readonly buttonsToReset?: readonly unknown[];
    readonly publicButtonKeysToClear?: readonly string[];
    readonly privateButtonKeysToClear?: readonly string[];
    readonly message?: {
      readonly id?: string;
      readonly flags?: Record<string, Record<string, unknown> | undefined>;
      update?(data: Record<string, unknown>): Promise<unknown>;
      setFlag?(scope: string, key: string, value: unknown): Promise<unknown>;
    } | null;
  } = {},
): void {
  const rootEl = root as { querySelector?: (sel: string) => unknown } | null;
  const slot = rootEl?.querySelector?.(`[data-undo-slot="${slotKey}"]`) as {
    innerHTML?: string;
    appendChild?: (node: unknown) => void;
  } | null;
  const doc = (globalThis as {
    document?: { createElement?: (tag: string) => UndoDomButtonLike };
  }).document;
  if (!slot || !doc?.createElement || record.entries.length === 0) return;

  slot.innerHTML = "";
  const undoBtn = createCompactIconUndoButton(doc, options.tooltipLabel ?? "Undo applied damage");
  if (!undoBtn) return;
  undoBtn.addEventListener("click", (ev) => {
    ev.preventDefault?.();
    undoBtn.disabled = true;
    void (async () => {
      try {
        const previewByUuid = new Map<string, ActorHealthSnapshot>();
        for (const [uuid, actor] of actorsByUuid) {
          previewByUuid.set(uuid, readActorHealthSnapshot(actor));
        }
        const preDrift = checkUndoDrift(record, previewByUuid);
        if (preDrift.hasDrift) {
          const confirmFn =
            runtime.foundry?.applications?.api?.DialogV2?.confirm
            ?? (globalThis as { foundry?: { applications?: { api?: { DialogV2?: { confirm?: (o: Record<string, unknown>) => Promise<boolean> } } } } }).foundry?.applications?.api?.DialogV2?.confirm;
          if (typeof confirmFn === "function") {
            const ok = await confirmFn({
              window: { title: "Undo with HP Drift?" },
              content: "<p>Target HP changed since this card was applied. Apply the relative Undo delta anyway?</p>",
            });
            if (!ok) {
              undoBtn.disabled = false;
              return;
            }
          }
        }
        const targets = Array.from(actorsByUuid.values());
        const isActorHidden = (uuid: string): boolean =>
          options.hiddenActorUuids ? options.hiddenActorUuids.has(uuid) : Boolean(options.isHiddenTarget);
        const executeUndo = async (cardLockCtx?: LockContext): Promise<void> => {
          await withOrderedLocks({ actorKeys: targets.map((a) => getActorLockKey(a)), parent: cardLockCtx ?? null }, async () => {
            // Re-read live actor snapshots INSIDE the write locks so intervening HP changes are never clobbered!
            const liveByUuid = new Map<string, ActorHealthSnapshot>();
            for (const [uuid, actor] of actorsByUuid) {
              liveByUuid.set(uuid, readActorHealthSnapshot(actor));
            }
            const lockedDrift = checkUndoDrift(record, liveByUuid);
            const opIds = record.appliedOpIds ?? [];
            let anyHiddenActor = Boolean(options.isHiddenTarget);
            for (const plan of lockedDrift.revertPlans) {
              const actor = actorsByUuid.get(plan.actorUuid);
              if (!actor || typeof actor.update !== "function") continue;
              const actorHidden = isActorHidden(plan.actorUuid);
              if (actorHidden) anyHiddenActor = true;
              const patch: Record<string, unknown> = {
                "system.attributes.hp.value": plan.exactTarget.hp,
                "system.attributes.hp.temp": plan.exactTarget.temp,
                "system.attributes.hp.nonlethal": plan.exactTarget.nonlethal,
              };
              if (plan.exactTarget.vigor !== undefined) {
                patch["system.attributes.vigor.value"] = plan.exactTarget.vigor;
              }
              if (plan.exactTarget.tempVigor !== undefined) {
                patch["system.attributes.vigor.temp"] = plan.exactTarget.tempVigor;
              }
              if (plan.exactTarget.wounds !== undefined) {
                patch["system.attributes.wounds.value"] = plan.exactTarget.wounds;
              }
              if (plan.exactTarget.defensePools) {
                for (const [poolId, rem] of Object.entries(plan.exactTarget.defensePools)) {
                  const safeKey = poolId.includes(".") ? encodeFoundryFlagKey(poolId) : poolId;
                  patch[`flags.pf1-next.drPoolRemaining.${safeKey}`] = rem;
                }
              }
              if (plan.exactTarget.erDefensePools) {
                for (const [poolId, rem] of Object.entries(plan.exactTarget.erDefensePools)) {
                  const safeKey = poolId.includes(".") ? encodeFoundryFlagKey(poolId) : poolId;
                  patch[`flags.pf1-next.erPoolRemaining.${safeKey}`] = rem;
                }
              }
              // Foundry v14-safe dot-free receipt deletion (ForcedReplacement in v14; dot-free -= fallback in mocks)
              if (opIds.length > 0 && !actorHidden) {
                const delPatch = buildRemovedAppliedOpsPatch(readActorAppliedOps(actor), opIds);
                for (const [k, v] of Object.entries(delPatch)) {
                  patch[k] = v;
                }
              }
              await actor.update(patch);
            }
            if (opIds.length > 0 && anyHiddenActor && record.messageId) {
              await removeHiddenOpReceipts(record.messageId, opIds, runtime);
            }
            // Clear durable public & private `appliedButtons` keys using v14-safe dot-free replacement so re-render never shows stale Applied ✓!
            const publicKeys = Array.from(new Set(options.publicButtonKeysToClear ?? []));
            if (publicKeys.length > 0 && options.message) {
              try {
                const prevMap = { ...((options.message.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>) };
                const removedBtnKeys: string[] = [];
                for (const rawKey of publicKeys) {
                  const safeKey = Object.prototype.hasOwnProperty.call(prevMap, rawKey)
                    ? rawKey
                    : (rawKey.includes(".") ? encodeFoundryFlagKey(rawKey) : rawKey);
                  if (Object.prototype.hasOwnProperty.call(prevMap, safeKey)) {
                    delete prevMap[safeKey];
                    removedBtnKeys.push(safeKey);
                  } else {
                    removedBtnKeys.push(safeKey);
                  }
                }
                if (typeof options.message.update === "function") {
                  const msgPatch = buildFoundryFlagMapReplacePatch(
                    "flags.pf1-next.appliedButtons",
                    prevMap,
                    removedBtnKeys,
                  );
                  if (Object.keys(msgPatch).length > 0) {
                    await options.message.update(msgPatch);
                  }
                } else if (typeof options.message.setFlag === "function") {
                  await options.message.setFlag("pf1-next", "appliedButtons", prevMap);
                }
              } catch {
                // Non-author players without message-update rights still retain DOM reset
              }
            }
            const privateKeys = Array.from(new Set(options.privateButtonKeysToClear ?? []));
            if (privateKeys.length > 0 && record.messageId) {
              await removePrivateAppliedButtons(record.messageId, privateKeys, runtime);
            }
          });
        };
        if (record.messageId) {
          await withCardLock(record.messageId, executeUndo);
        } else {
          await executeUndo();
        }
        // Reset applied button markers AND original button text cleanly so the user can re-apply after Undo
        for (const rawB of options.buttonsToReset ?? []) {
          if (rawB && typeof rawB === "object") {
            unmarkChatButtonApplied(rawB as Parameters<typeof unmarkChatButtonApplied>[0]);
          }
        }
        undoBtn.remove?.();
        runtime.ui?.notifications?.info?.("Reverted applied HP adjustment.");
      } catch (err) {
        undoBtn.disabled = false;
        const msg = err instanceof Error ? err.message : "unexpected error";
        runtime.ui?.notifications?.warn?.(`Could not undo HP adjustment: ${msg}`);
      }
    })();
  });
  slot.appendChild?.(undoBtn);
}

interface ConditionCapableActor {
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly isOwner?: boolean;
  readonly statuses?: ReadonlySet<string> | readonly string[];
  setCondition?(id: string, active: boolean): Promise<unknown>;
  setConditions?(map: Record<string, boolean>): Promise<unknown>;
  toggleStatusEffect?(id: string, opts?: Record<string, unknown>): Promise<unknown>;
}

function actorHasConditionStatus(actor: ConditionCapableActor, conditionId: string): boolean {
  const norm = conditionId.trim().toLowerCase();
  if (actor.statuses instanceof Set) {
    for (const s of actor.statuses) {
      if (String(s).trim().toLowerCase() === norm) return true;
    }
  } else if (Array.isArray(actor.statuses)) {
    return actor.statuses.some((s) => String(s).trim().toLowerCase() === norm);
  }
  return false;
}

async function applyActorConditionState(
  actor: ConditionCapableActor,
  conditionId: string,
  active: boolean,
): Promise<void> {
  if (typeof actor.setConditions === "function") {
    await actor.setConditions({ [conditionId]: active });
  } else if (typeof actor.setCondition === "function") {
    await actor.setCondition(conditionId, active);
  } else if (typeof actor.toggleStatusEffect === "function") {
    await actor.toggleStatusEffect(conditionId, { active });
  }
}

function mountInlineConditionUndoButton(
  root: unknown,
  slotKeys: readonly string[],
  conditionId: string,
  newlyAffectedActors: readonly ConditionCapableActor[],
  runtime: FoundryRuntimeAdapter,
  options: {
    readonly buttonsToReset?: readonly unknown[];
    readonly publicButtonKeysToClear?: readonly string[];
    readonly privateButtonKeysToClear?: readonly string[];
    readonly messageId?: string | null;
    readonly message?: {
      readonly id?: string;
      readonly flags?: Record<string, Record<string, unknown> | undefined>;
      update?(data: Record<string, unknown>): Promise<unknown>;
      setFlag?(scope: string, key: string, value: unknown): Promise<unknown>;
    } | null;
  } = {},
): void {
  const rootEl = root as { querySelector?: (sel: string) => unknown } | null;
  let slot: { innerHTML?: string; appendChild?: (node: unknown) => void } | null = null;
  for (const key of slotKeys) {
    const found = rootEl?.querySelector?.(`[data-undo-slot="${key}"]`) as {
      innerHTML?: string;
      appendChild?: (node: unknown) => void;
    } | null;
    if (found) {
      slot = found;
      break;
    }
  }
  const doc = (globalThis as {
    document?: { createElement?: (tag: string) => UndoDomButtonLike };
  }).document;
  if (!slot || !doc?.createElement || newlyAffectedActors.length === 0) return;

  slot.innerHTML = "";
  const undoBtn = createCompactIconUndoButton(doc, `Undo ${conditionId}`);
  if (!undoBtn) return;
  undoBtn.addEventListener("click", (ev) => {
    ev.preventDefault?.();
    undoBtn.disabled = true;
    void (async () => {
      try {
        await withOrderedLocks({ actorKeys: newlyAffectedActors.map((a) => getActorLockKey(a)) }, async () => {
          for (const actor of newlyAffectedActors) {
            await applyActorConditionState(actor, conditionId, false);
          }
        });
        const publicKeys = Array.from(new Set(options.publicButtonKeysToClear ?? []));
        if (publicKeys.length > 0 && options.message) {
          try {
            const prevMap = { ...((options.message.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>) };
            for (const rawKey of publicKeys) {
              delete prevMap[rawKey];
              if (rawKey.includes(".")) delete prevMap[encodeFoundryFlagKey(rawKey)];
            }
            if (typeof options.message.update === "function") {
              const patch = buildFoundryFlagMapReplacePatch("flags.pf1-next.appliedButtons", prevMap, publicKeys);
              if (Object.keys(patch).length > 0) await options.message.update(patch);
            } else if (typeof options.message.setFlag === "function") {
              await options.message.setFlag("pf1-next", "appliedButtons", prevMap);
            }
          } catch {
            // Non-fatal
          }
        }
        const privateKeys = Array.from(new Set(options.privateButtonKeysToClear ?? []));
        if (privateKeys.length > 0 && options.messageId) {
          await removePrivateAppliedButtons(options.messageId, privateKeys, runtime);
        }
        for (const rawB of options.buttonsToReset ?? []) {
          if (rawB && typeof rawB === "object") {
            unmarkChatButtonApplied(rawB as Parameters<typeof unmarkChatButtonApplied>[0]);
          }
        }
        undoBtn.remove?.();
        runtime.ui?.notifications?.info?.(`Reverted ${conditionId} condition.`);
      } catch (err) {
        undoBtn.disabled = false;
        const msg = err instanceof Error ? err.message : "unexpected error";
        runtime.ui?.notifications?.warn?.(`Could not undo ${conditionId}: ${msg}`);
      }
    })();
  });
  slot.appendChild?.(undoBtn);
}

function mountInlineEffectUndoButton(
  root: unknown,
  slotKey: string,
  createdEffectRefs: readonly SpellCreatedEffectRef[],
  runtime: FoundryRuntimeAdapter,
  options: { readonly buttonsToReset?: readonly unknown[] } = {},
): void {
  const rootEl = root as { querySelector?: (sel: string) => unknown } | null;
  const slot = rootEl?.querySelector?.(`[data-undo-slot="${slotKey}"]`) as {
    innerHTML?: string;
    appendChild?: (node: unknown) => void;
  } | null;
  const doc = (globalThis as {
    document?: { createElement?: (tag: string) => UndoDomButtonLike };
  }).document;
  const validRefs = createdEffectRefs.filter((r) => r.itemIds.length > 0);
  if (!slot || !doc?.createElement || validRefs.length === 0) return;

  const effectName = validRefs[0]?.effectName ?? "effect";
  slot.innerHTML = "";
  const undoBtn = createCompactIconUndoButton(doc, `Undo ${effectName}`);
  if (!undoBtn) return;
  undoBtn.addEventListener("click", (ev) => {
    ev.preventDefault?.();
    undoBtn.disabled = true;
    void (async () => {
      try {
        await withOrderedLocks({ actorKeys: validRefs.map((r) => getActorLockKey(r.actor)) }, async () => {
          for (const ref of validRefs) {
            const actorRec = ref.actor as {
              deleteEmbeddedDocuments?: (type: string, ids: readonly string[]) => Promise<unknown>;
            } | null;
            if (typeof actorRec?.deleteEmbeddedDocuments === "function") {
              await actorRec.deleteEmbeddedDocuments("Item", [...ref.itemIds]);
            }
          }
        });
        for (const rawB of options.buttonsToReset ?? []) {
          if (rawB && typeof rawB === "object") {
            unmarkChatButtonApplied(rawB as Parameters<typeof unmarkChatButtonApplied>[0]);
          }
        }
        undoBtn.remove?.();
        runtime.ui?.notifications?.info?.(`Reverted applied ${effectName}.`);
      } catch (err) {
        undoBtn.disabled = false;
        const msg = err instanceof Error ? err.message : "unexpected error";
        runtime.ui?.notifications?.warn?.(`Could not undo ${effectName}: ${msg}`);
      }
    })();
  });
  slot.appendChild?.(undoBtn);
}

/* -------------------------------------------------------------------------- */
/*  Standardized Chat-Card Undo Handlers (Smart Rest & Turn Tick, Wave B)     */
/* -------------------------------------------------------------------------- */

export interface SmartRestUndoSnapshot {
  readonly actorUuid: string;
  readonly appliedAt?: number;
  undone?: boolean;
  readonly hp: {
    readonly value: number;
    readonly temp: number;
    readonly nonlethal: number;
  };
  readonly abilities?: Readonly<Record<string, { readonly damage?: number; readonly drain?: number }>>;
  readonly spellbooks?: Readonly<
    Record<
      string,
      Readonly<Record<string, { readonly value?: number; readonly prepared?: Readonly<Record<string, number>> }>>
    >
  >;
  readonly itemUses?: Readonly<Record<string, number>>;
  readonly subsystemsHub?: Record<string, unknown> | null;
  readonly abp?: ActorAbpSelections | Record<string, unknown> | null;
}

const UNSAFE_ABP_FLAG_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeAbpJsonValue(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAbpJsonValue(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (UNSAFE_ABP_FLAG_KEYS.has(k) || v === undefined) continue;
      out[k] = sanitizeAbpJsonValue(v);
    }
    return out;
  }
  return null;
}

function cloneSafeAbpFlagValue(value: unknown): ActorAbpSelections | Record<string, unknown> | null {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  try {
    const parsed = JSON.parse(JSON.stringify(value)) as unknown;
    const sanitized = sanitizeAbpJsonValue(parsed);
    return sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)
      ? (sanitized as ActorAbpSelections | Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Snapshot `flags["pf1-next"].abp` cleanly from an actor document (respecting Option A
 * namespace freeze: reads strictly from `"pf1-next"`, never legacy `"pf1"`).
 */
export function snapshotActorAbpFlag(
  actor: {
    readonly flags?: Record<string, Record<string, unknown> | undefined>;
    readonly getFlag?: (scope: string, key: string) => unknown;
  } | null | undefined,
): ActorAbpSelections | Record<string, unknown> | null {
  if (!actor || typeof actor !== "object") return null;
  let raw: unknown = actor.flags?.["pf1-next"]?.abp;
  if (raw === undefined && typeof actor.getFlag === "function") {
    try {
      raw = actor.getFlag("pf1-next", "abp");
    } catch {
      raw = undefined;
    }
  }
  return cloneSafeAbpFlagValue(raw);
}

/**
 * Build a dot-path update patch to restore `flags["pf1-next"].abp` from a snapshot
 * without touching any other flag keys or legacy `"pf1"` flags.
 */
export function buildActorAbpRestorePatch(
  abpSnapshot: ActorAbpSelections | Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (abpSnapshot === undefined) return {};
  return {
    "flags.pf1-next.abp": abpSnapshot === null ? null : cloneSafeAbpFlagValue(abpSnapshot),
  };
}

export interface TurnTickUndoSnapshot {
  readonly actorUuid: string;
  readonly round?: number;
  readonly turn?: number;
  undone?: boolean;
  readonly hpBefore: {
    readonly value: number;
    readonly temp: number;
    readonly nonlethal: number;
  };
  readonly itemUsesBefore?: Readonly<Record<string, number>>;
  readonly removedConditionIds?: readonly string[];
  readonly addedConditionIds?: readonly string[];
}

async function resolveActorFromUuidOrId(
  actorUuid: string | null | undefined,
  runtime: FoundryRuntimeAdapter,
): Promise<Record<string, unknown> | null> {
  if (!actorUuid) return null;
  const trimmed = actorUuid.trim();
  if (!trimmed) return null;

  const lookupAsync = runtime.fromUuid ?? (globalThis as { fromUuid?: (u: string) => Promise<unknown> }).fromUuid;
  if (typeof lookupAsync === "function") {
    try {
      const resolved = await lookupAsync(trimmed);
      if (resolved && typeof resolved === "object") {
        const rec = resolved as { actor?: Record<string, unknown> } & Record<string, unknown>;
        return rec.actor ?? rec;
      }
    } catch {
      // Fall through to sync lookups
    }
  }
  const lookupSync = runtime.fromUuidSync ?? (globalThis as { fromUuidSync?: (u: string) => unknown }).fromUuidSync;
  if (typeof lookupSync === "function") {
    const resolved = lookupSync(trimmed);
    if (resolved && typeof resolved === "object") {
      const rec = resolved as { actor?: Record<string, unknown> } & Record<string, unknown>;
      return rec.actor ?? rec;
    }
  }
  const cleanId = trimmed.startsWith("Actor.") ? trimmed.slice(6) : trimmed;
  const gameActors = (runtime.game as { actors?: { get?: (id: string) => unknown } } | undefined)?.actors;
  const fromActors = gameActors?.get?.(cleanId);
  if (fromActors && typeof fromActors === "object") {
    return fromActors as Record<string, unknown>;
  }
  for (const tok of runtime.canvas?.tokens?.placeables ?? []) {
    const a = tok?.actor as { id?: string; uuid?: string } | undefined;
    if (a && (a.uuid === trimmed || a.id === cleanId)) {
      return a as unknown as Record<string, unknown>;
    }
  }
  return null;
}

export async function handleUndoSmartRestAction(
  message: MessageLikeRecord | null,
  runtime: FoundryRuntimeAdapter,
  btn?: { disabled?: boolean } | null,
): Promise<{ readonly undone: boolean; readonly reason?: string }> {
  const notify = runtime.ui?.notifications;
  const pf1Flags = message?.flags?.["pf1-next"];
  const snapshot = pf1Flags?.smartRestUndoSnapshot as SmartRestUndoSnapshot | undefined;
  if (!snapshot || typeof snapshot !== "object" || !snapshot.actorUuid) {
    notify?.warn?.("Rest undo snapshot is unavailable on this message.");
    return { undone: false, reason: "missing-snapshot" };
  }
  if (snapshot.undone === true) {
    if (btn) btn.disabled = true;
    notify?.info?.("This rest has already been undone.");
    return { undone: false, reason: "already-undone" };
  }
  const actor = await resolveActorFromUuidOrId(snapshot.actorUuid, runtime);
  if (!actor) {
    notify?.warn?.("Could not find the rested actor to undo rest.");
    return { undone: false, reason: "actor-not-found" };
  }
  const isGM = Boolean(runtime.game?.user?.isGM);
  if (!isGM && actor.isOwner !== true) {
    notify?.warn?.("Only the GM or owner can undo a rest for this actor.");
    return { undone: false, reason: "unauthorized" };
  }

  const actorTyped = actor as {
    id?: string;
    name?: string;
    items?: Iterable<{ id?: string; _id?: string; type?: string; system?: Record<string, unknown> }> & {
      get?: (id: string) => { id?: string; update?: (d: Record<string, unknown>) => Promise<unknown> } | undefined;
    };
    update?: (data: Record<string, unknown>) => Promise<unknown>;
    updateEmbeddedDocuments?: (type: string, updates: Record<string, unknown>[]) => Promise<unknown>;
  };

  await withActorLock(getActorLockKey(actor), async () => {
    const patch: Record<string, unknown> = {
      "system.attributes.hp.value": Number(snapshot.hp.value ?? 0),
      "system.attributes.hp.temp": Number(snapshot.hp.temp ?? 0),
      "system.attributes.hp.nonlethal": Number(snapshot.hp.nonlethal ?? 0),
    };
    if (snapshot.abilities && typeof snapshot.abilities === "object") {
      for (const [abl, vals] of Object.entries(snapshot.abilities)) {
        if (!vals || typeof vals !== "object") continue;
        if (typeof vals.damage === "number" && Number.isFinite(vals.damage)) {
          patch[`system.abilities.${abl}.damage`] = vals.damage;
        }
        if (typeof vals.drain === "number" && Number.isFinite(vals.drain)) {
          patch[`system.abilities.${abl}.drain`] = vals.drain;
        }
      }
    }
    if (snapshot.subsystemsHub !== undefined) {
      patch["flags.pf1-next.subsystemsHub"] = snapshot.subsystemsHub;
    }
    if (snapshot.abp !== undefined) {
      Object.assign(patch, buildActorAbpRestorePatch(snapshot.abp));
    }

    const itemUpdateMap = new Map<string, Record<string, unknown>>();
    const queueItemPatch = (itemId: string, field: string, value: unknown): void => {
      const existing = itemUpdateMap.get(itemId) ?? { _id: itemId };
      existing[field] = value;
      itemUpdateMap.set(itemId, existing);
    };

    if (snapshot.itemUses && typeof snapshot.itemUses === "object") {
      for (const [itemId, usesVal] of Object.entries(snapshot.itemUses)) {
        if (typeof usesVal === "number" && Number.isFinite(usesVal)) {
          queueItemPatch(itemId, "system.uses.value", usesVal);
        }
      }
    }

    const actorItems = actorTyped.items ? Array.from(actorTyped.items) : [];
    if (snapshot.spellbooks && typeof snapshot.spellbooks === "object") {
      for (const [bookKey, levelsObj] of Object.entries(snapshot.spellbooks)) {
        if (!levelsObj || typeof levelsObj !== "object") continue;
        const matchingProfile = actorItems.find((it) =>
          (it.type === "spellcasting" || it.type === "spellbook")
          && (it.id === bookKey || it._id === bookKey || it.system?.identifier === bookKey || it.system?.tag === bookKey),
        );
        for (const [lvlKey, lvlRec] of Object.entries(levelsObj)) {
          if (!lvlRec || typeof lvlRec !== "object") continue;
          const cleanLvl = lvlKey.replace(/^spell/i, "");
          if (typeof lvlRec.value === "number" && Number.isFinite(lvlRec.value)) {
            if (matchingProfile?.id || matchingProfile?._id) {
              queueItemPatch(String(matchingProfile.id ?? matchingProfile._id), `system.levels.${cleanLvl}.value`, lvlRec.value);
            } else {
              const legacyKey = /^spell\d$/.test(lvlKey) ? lvlKey : `spell${cleanLvl}`;
              patch[`system.attributes.spells.spellbooks.${bookKey}.spells.${legacyKey}.value`] = lvlRec.value;
            }
          }
          if (lvlRec.prepared && typeof lvlRec.prepared === "object") {
            for (const [spellId, prepVal] of Object.entries(lvlRec.prepared)) {
              if (typeof prepVal === "number" && Number.isFinite(prepVal)) {
                queueItemPatch(spellId, "system.preparation.value", prepVal);
              }
            }
          }
        }
      }
    }

    if (typeof actorTyped.update === "function") {
      await actorTyped.update(patch);
    }
    const itemUpdates = Array.from(itemUpdateMap.values());
    if (itemUpdates.length > 0) {
      if (typeof actorTyped.updateEmbeddedDocuments === "function") {
        await actorTyped.updateEmbeddedDocuments("Item", itemUpdates);
      } else {
        for (const upd of itemUpdates) {
          const itemId = String(upd._id ?? "");
          const it = actorTyped.items?.get?.(itemId);
          if (typeof it?.update === "function") {
            const restPatch = { ...upd };
            delete restPatch._id;
            await it.update(restPatch);
          }
        }
      }
    }
  });

  snapshot.undone = true;
  if (message) {
    try {
      if (typeof message.update === "function") {
        await message.update({ "flags.pf1-next.smartRestUndoSnapshot.undone": true });
      } else if (typeof message.setFlag === "function") {
        await message.setFlag("pf1-next", "smartRestUndoSnapshot", { ...snapshot, undone: true });
      }
    } catch {
      // Non-fatal
    }
  }
  if (btn) btn.disabled = true;
  notify?.info?.(`Reverted rest for ${actorTyped.name ?? "actor"}.`);
  return { undone: true };
}

export async function handleUndoTurnTickAction(
  message: MessageLikeRecord | null,
  dataset: Record<string, string | undefined> | undefined,
  runtime: FoundryRuntimeAdapter,
  btn?: { disabled?: boolean } | null,
): Promise<{ readonly undone: boolean; readonly reason?: string }> {
  const notify = runtime.ui?.notifications;
  const pf1Flags = message?.flags?.["pf1-next"];
  let snapshot = pf1Flags?.turnTickUndoSnapshot as TurnTickUndoSnapshot | undefined;
  let sourceActorForFlag: Record<string, unknown> | null = null;

  if (!snapshot && dataset?.actorUuid) {
    sourceActorForFlag = await resolveActorFromUuidOrId(dataset.actorUuid, runtime);
    const aFlags = (sourceActorForFlag as { flags?: Record<string, Record<string, unknown> | undefined>; _pf1NextLastTurnTickUndo?: TurnTickUndoSnapshot } | null);
    snapshot = (aFlags?.flags?.["pf1-next"]?.lastTurnTickUndo as TurnTickUndoSnapshot | undefined)
      ?? aFlags?._pf1NextLastTurnTickUndo;
  }

  if (!snapshot || typeof snapshot !== "object" || !snapshot.actorUuid) {
    notify?.warn?.("Turn tick undo snapshot is unavailable.");
    return { undone: false, reason: "missing-snapshot" };
  }
  if (snapshot.undone === true) {
    if (btn) btn.disabled = true;
    notify?.info?.("This turn tick has already been undone.");
    return { undone: false, reason: "already-undone" };
  }

  const actor = sourceActorForFlag ?? await resolveActorFromUuidOrId(snapshot.actorUuid, runtime);
  if (!actor) {
    notify?.warn?.("Could not find the actor to undo this turn tick.");
    return { undone: false, reason: "actor-not-found" };
  }
  const isGM = Boolean(runtime.game?.user?.isGM);
  if (!isGM && actor.isOwner !== true) {
    notify?.warn?.("Only the GM or owner can undo a turn tick for this actor.");
    return { undone: false, reason: "unauthorized" };
  }

  const actorTyped = actor as ConditionCapableActor & {
    items?: { get?: (id: string) => { update?: (d: Record<string, unknown>) => Promise<unknown> } | undefined };
    update?: (data: Record<string, unknown>) => Promise<unknown>;
    updateEmbeddedDocuments?: (type: string, updates: Record<string, unknown>[]) => Promise<unknown>;
  };

  await withActorLock(getActorLockKey(actor), async () => {
    const patch: Record<string, unknown> = {
      "system.attributes.hp.value": Number(snapshot.hpBefore.value ?? 0),
      "system.attributes.hp.temp": Number(snapshot.hpBefore.temp ?? 0),
      "system.attributes.hp.nonlethal": Number(snapshot.hpBefore.nonlethal ?? 0),
    };
    if (typeof actorTyped.update === "function") {
      await actorTyped.update(patch);
    }
    if (snapshot.itemUsesBefore && typeof snapshot.itemUsesBefore === "object") {
      const updates = Object.entries(snapshot.itemUsesBefore)
        .filter(([, v]) => typeof v === "number" && Number.isFinite(v))
        .map(([itemId, val]) => ({ _id: itemId, "system.uses.value": val }));
      if (updates.length > 0) {
        if (typeof actorTyped.updateEmbeddedDocuments === "function") {
          await actorTyped.updateEmbeddedDocuments("Item", updates);
        } else {
          for (const upd of updates) {
            const it = actorTyped.items?.get?.(String(upd._id));
            if (typeof it?.update === "function") {
              await it.update({ "system.uses.value": upd["system.uses.value"] });
            }
          }
        }
      }
    }
    for (const condId of snapshot.addedConditionIds ?? []) {
      if (condId) await applyActorConditionState(actorTyped, condId, false);
    }
    for (const condId of snapshot.removedConditionIds ?? []) {
      if (condId) await applyActorConditionState(actorTyped, condId, true);
    }
  });

  snapshot.undone = true;
  if (message) {
    try {
      if (typeof message.update === "function") {
        await message.update({ "flags.pf1-next.turnTickUndoSnapshot.undone": true });
      } else if (typeof message.setFlag === "function") {
        await message.setFlag("pf1-next", "turnTickUndoSnapshot", { ...snapshot, undone: true });
      }
    } catch {
      // Non-fatal
    }
  }
  const actorWithTickFlag = actor as {
    flags?: Record<string, Record<string, unknown> | undefined>;
    _pf1NextLastTurnTickUndo?: TurnTickUndoSnapshot;
    setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
  };
  if (actorWithTickFlag._pf1NextLastTurnTickUndo) {
    actorWithTickFlag._pf1NextLastTurnTickUndo = { ...actorWithTickFlag._pf1NextLastTurnTickUndo, undone: true };
  }
  if (actorWithTickFlag.flags?.["pf1-next"]?.lastTurnTickUndo && typeof actorWithTickFlag.setFlag === "function") {
    try {
      await actorWithTickFlag.setFlag("pf1-next", "lastTurnTickUndo", { ...snapshot, undone: true });
    } catch {
      // Non-fatal
    }
  }
  if (btn) btn.disabled = true;
  notify?.info?.(`Reverted turn tick for ${actorTyped.name ?? "actor"}.`);
  return { undone: true };
}

/* -------------------------------------------------------------------------- */
/*  Movement AoO & Acrobatics Tumble Chat Card Interactive Actions (Wave B)   */
/* -------------------------------------------------------------------------- */

async function renderMovementCardHtml(
  state: MovementAooCardState,
  viewer: "player" | "gm",
  gmPrivacyMode: boolean,
  runtime: FoundryRuntimeAdapter,
): Promise<string> {
  const vm = buildMovementAooCardViewModel(state, { viewer, gmPrivacyMode });
  const renderTpl =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (p: string, d: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTpl === "function") {
    try {
      return await renderTpl(MOVEMENT_AOO_CARD_TEMPLATE, vm as unknown as Record<string, unknown>);
    } catch {
      // Fall back below
    }
  }
  return renderMovementAooCardFallbackHtml(vm);
}

function resolveMovementLiveDcOverrides(
  state: MovementAooCardState,
  runtime: FoundryRuntimeAdapter,
): Record<string, number> {
  const overrides: Record<string, number> = {};
  const placeables = runtime.canvas?.tokens?.placeables ?? [];
  const tokenById = new Map<string, { actor?: { system?: { attributes?: { cmd?: { total?: number } } } } }>();
  for (const tok of placeables) {
    const tid = String((tok as { id?: string; document?: { id?: string } }).id ?? (tok as { document?: { id?: string } }).document?.id ?? "");
    if (tid) tokenById.set(tid, tok as { actor?: { system?: { attributes?: { cmd?: { total?: number } } } } });
  }
  state.threats.forEach((threat, idx) => {
    const liveTok = tokenById.get(threat.enemyId);
    const liveCmd = Number(liveTok?.actor?.system?.attributes?.cmd?.total);
    if (Number.isFinite(liveCmd)) {
      overrides[threat.enemyId] = computeMovementAcrobaticsDc({
        cmd: liveCmd,
        throughEnemySpace: threat.throughEnemySpace,
        additionalOpponents: idx,
        fullSpeed: state.acrobaticsFullSpeed,
        difficultTerrain: state.difficultTerrain,
      });
    } else if (typeof threat.authoritativeDc === "number") {
      overrides[threat.enemyId] = threat.authoritativeDc;
    }
  });
  return overrides;
}

export async function handleMovementAooCardAction(
  action: "rollMovementAcrobatics" | "rollMovementAoo" | "dismissMovementAoo",
  dataset: Record<string, string | undefined>,
  message: MessageLikeRecord | null,
  runtime: FoundryRuntimeAdapter & {
    readonly executeMovementAooStrike?: (params: {
      readonly attackerToken: unknown;
      readonly attackerActor: unknown;
      readonly moverToken: unknown;
      readonly moverActor: unknown;
    }) => Promise<unknown>;
  },
): Promise<{ readonly handled: boolean; readonly state?: MovementAooCardState; readonly reason?: string }> {
  const notify = runtime.ui?.notifications;
  const pf1Flags = message?.flags?.["pf1-next"];
  const rawState = pf1Flags?.movementAoo as MovementAooCardState | undefined;
  if (!rawState || typeof rawState !== "object" || !Array.isArray(rawState.threats)) {
    notify?.warn?.("Movement AoO state is unavailable on this message.");
    return { handled: false, reason: "missing-state" };
  }
  const isGM = Boolean(runtime.game?.user?.isGM);
  const gmPrivacyMode = pf1Flags?.gmPrivacyMode !== false;

  const persistCardUpdate = async (nextState: MovementAooCardState): Promise<void> => {
    const flagState = cloneMutableMovementAooFlagPayload(
      sanitizeMovementCardStateForPublic(nextState, gmPrivacyMode),
    );
    const viewer: "player" | "gm" = nextState.isAmbushWhisper ? "gm" : "player";
    const nextHtml = await renderMovementCardHtml(nextState, viewer, gmPrivacyMode, runtime);
    if (message) {
      if (message.flags?.["pf1-next"]) {
        message.flags["pf1-next"].movementAoo = cloneMutableMovementAooFlagPayload(flagState);
      }
      if (typeof message.update === "function") {
        await message.update({
          content: nextHtml,
          "flags.pf1-next.movementAoo": cloneMutableMovementAooFlagPayload(flagState),
        });
      } else if (typeof message.setFlag === "function") {
        await message.setFlag("pf1-next", "movementAoo", cloneMutableMovementAooFlagPayload(flagState));
      }
    }
  };

  if (action === "dismissMovementAoo") {
    const moverActor = await resolveActorFromUuidOrId(rawState.moverActorUuid ?? rawState.moverTokenUuid, runtime);
    if (!isGM && moverActor && moverActor.isOwner !== true) {
      notify?.warn?.("Only the GM or mover's owner can dismiss this movement prompt.");
      return { handled: false, reason: "unauthorized" };
    }
    const nextState = dismissMovementAooCard(rawState);
    await persistCardUpdate(nextState);
    notify?.info?.(`Dismissed movement AoO prompt for ${rawState.moverName}.`);
    return { handled: true, state: nextState };
  }

  if (action === "rollMovementAcrobatics") {
    const moverToken = runtime.canvas?.tokens?.get?.(dataset.moverId ?? rawState.moverTokenId)
      ?? (runtime.canvas?.tokens?.placeables ?? []).find(
        (t) => String((t as { id?: string }).id ?? "") === (dataset.moverId ?? rawState.moverTokenId),
      )
      ?? null;
    const moverActor = ((moverToken as { actor?: Record<string, unknown> } | null)?.actor
      ?? await resolveActorFromUuidOrId(rawState.moverActorUuid ?? dataset.moverUuid ?? rawState.moverTokenUuid, runtime)) as {
      name?: string;
      isOwner?: boolean;
      rollSkill?: (skillId: string, opts?: Record<string, unknown>) => Promise<unknown>;
      system?: {
        skills?: { acr?: { mod?: number }; acrobatics?: { mod?: number } };
        abilities?: { dex?: { mod?: number } };
      };
    } | null;

    if (!moverActor) {
      notify?.warn?.("Could not find the moving actor to roll Acrobatics.");
      return { handled: false, reason: "mover-not-found" };
    }
    if (!isGM && moverActor.isOwner !== true) {
      notify?.warn?.(`Only the GM or owner can roll Acrobatics for ${rawState.moverName}.`);
      return { handled: false, reason: "unauthorized" };
    }

    let rollTotal: number | null = null;
    if (typeof moverActor.rollSkill === "function") {
      const skillRes = await moverActor.rollSkill("acr", { skipDialog: true });
      if (skillRes === null || skillRes === undefined) {
        return { handled: false, reason: "roll-cancelled" };
      }
      if (typeof skillRes === "number" && Number.isFinite(skillRes)) {
        rollTotal = Math.trunc(skillRes);
      } else if (typeof skillRes === "object") {
        const rec = skillRes as { total?: number; roll?: { total?: number }; rolls?: Array<{ total?: number }> };
        const extracted = Number(rec.roll?.total ?? rec.total ?? rec.rolls?.[0]?.total);
        if (Number.isFinite(extracted)) rollTotal = Math.trunc(extracted);
      }
    }
    if (rollTotal === null) {
      const acrMod = Math.trunc(
        Number(
          moverActor.system?.skills?.acr?.mod
          ?? moverActor.system?.skills?.acrobatics?.mod
          ?? moverActor.system?.abilities?.dex?.mod
          ?? 0,
        ) || 0,
      );
      const RollCtor = runtime.Roll ?? (globalThis as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
      if (typeof RollCtor === "function") {
        const r = new RollCtor(`1d20 + ${acrMod}`);
        await r.evaluate();
        rollTotal = Math.trunc(Number(r.total ?? 10 + acrMod));
      } else {
        rollTotal = Math.floor(Math.random() * 20) + 1 + acrMod;
      }
    }

    const liveDcOverrides = resolveMovementLiveDcOverrides(rawState, runtime);
    const resolved = resolveMovementAcrobaticsRoll(rawState, rollTotal, liveDcOverrides);
    await persistCardUpdate(resolved.nextState);
    const avoidedCount = resolved.avoidedEnemyIds.length;
    const provokedCount = resolved.provokedEnemyIds.length;
    notify?.info?.(
      `${rawState.moverName} Acrobatics (${rollTotal}): avoided ${avoidedCount} foe(s), provoked ${provokedCount} foe(s).`,
    );
    return { handled: true, state: resolved.nextState };
  }

  // action === "rollMovementAoo"
  const enemyId = dataset.enemyId ?? "";
  if (!enemyId) {
    return { handled: false, reason: "missing-enemy-id" };
  }
  const enemyToken = runtime.canvas?.tokens?.get?.(enemyId)
    ?? (runtime.canvas?.tokens?.placeables ?? []).find((t) => String((t as { id?: string }).id ?? "") === enemyId)
    ?? null;
  const threatEntry = rawState.threats.find((t) => t.enemyId === enemyId);
  const enemyActor = ((enemyToken as { actor?: Record<string, unknown> } | null)?.actor
    ?? await resolveActorFromUuidOrId(threatEntry?.enemyActorUuid ?? dataset.enemyUuid ?? threatEntry?.enemyUuid, runtime)) as {
    id?: string;
    name?: string;
    isOwner?: boolean;
    flags?: Record<string, Record<string, unknown> | undefined>;
    setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
  } | null;

  if (!isGM && enemyActor && enemyActor.isOwner !== true) {
    notify?.warn?.("Only the GM or enemy owner can roll this Attack of Opportunity.");
    return { handled: false, reason: "unauthorized" };
  }

  const debit = debitMovementAooReaction(rawState, enemyId);
  if (!debit.allowed) {
    notify?.warn?.(debit.warning ?? "Cannot roll Attack of Opportunity.");
    return { handled: false, reason: "aoo-blocked", state: rawState };
  }

  // Persist debited round reaction counter on enemy token/actor
  const curRound = Number((runtime.game as { combat?: { round?: number } } | undefined)?.combat?.round ?? 0);
  const usedAfter = Math.max(0, (threatEntry?.aoosMax ?? 1) - debit.remainingAfter);
  const tokDoc = (enemyToken as { document?: { setFlag?: (s: string, k: string, v: unknown) => Promise<unknown> } } | null)?.document;
  try {
    if (typeof tokDoc?.setFlag === "function") {
      await tokDoc.setFlag("pf1-next", "aooReactionState", { round: curRound, used: usedAfter });
    } else if (typeof enemyActor?.setFlag === "function") {
      await enemyActor.setFlag("pf1-next", "aooReactionState", { round: curRound, used: usedAfter });
    }
  } catch {
    // Non-fatal in minimal mocks
  }

  const moverToken = runtime.canvas?.tokens?.get?.(dataset.moverId ?? rawState.moverTokenId)
    ?? (runtime.canvas?.tokens?.placeables ?? []).find(
      (t) => String((t as { id?: string }).id ?? "") === (dataset.moverId ?? rawState.moverTokenId),
    )
    ?? null;
  const moverActor = (moverToken as { actor?: unknown } | null)?.actor
    ?? await resolveActorFromUuidOrId(rawState.moverActorUuid ?? rawState.moverTokenUuid, runtime);

  if (typeof runtime.executeMovementAooStrike === "function") {
    await runtime.executeMovementAooStrike({
      attackerToken: enemyToken,
      attackerActor: enemyActor,
      moverToken,
      moverActor,
    });
  } else if (enemyActor) {
    try {
      const bridge = await import("../applications/actor/alt-tactical-bridge.mjs");
      const bundle = bridge.buildPipelineBundleFromActor(enemyActor);
      const meleeStrike =
        bundle.unifiedStrikes.find((s: { category?: string }) => s.category === "melee")
        ?? bundle.unifiedStrikes.find((s: { category?: string }) => s.category === "natural")
        ?? bundle.unifiedStrikes[0]
        ?? null;
      if (meleeStrike) {
        const evaluatedTactical = bridge.evaluateLiveTacticalSituation({
          actor: enemyActor,
          strike: meleeStrike,
          canvasObj: runtime.canvas ?? undefined,
          userObj: moverToken
            ? { targets: new Set([moverToken]) }
            : (runtime.game?.user as { targets?: Iterable<unknown> } | undefined),
        });
        await bridge.executeStrikeAttackRoll({
          actor: enemyActor,
          strike: meleeStrike,
          mode: "single",
          attackIndex: 0,
          tactical: evaluatedTactical,
          isGM,
        });
      }
    } catch {
      // Headless fallback if bridge dependencies are mocked
    }
  }

  await persistCardUpdate(debit.nextState);
  notify?.info?.(
    `${threatEntry?.enemyName ?? "Enemy"} rolled an Attack of Opportunity against ${rawState.moverName} (${debit.remainingAfter} AoO remaining).`,
  );
  return { handled: true, state: debit.nextState };
}

const NEXT_ENRICHER_PATTERN = /@(Check|Damage|Effect|Template)\[((?:[^[\]]|\[[^[\]]*\])+)\](?:\{([^}]*)\})?/g;

function createLiveGlobalRuntimeAdapter(systemId = "pf1-next"): FoundryRuntimeAdapter {
  const g = globalThis as Record<string, unknown>;
  return {
    systemId,
    get CONFIG() {
      return g.CONFIG as FoundryRuntimeAdapter["CONFIG"];
    },
    get Hooks() {
      return g.Hooks as FoundryRuntimeAdapter["Hooks"];
    },
    get foundry() {
      return g.foundry as FoundryRuntimeAdapter["foundry"];
    },
    get Actor() {
      return g.Actor;
    },
    get ChatMessage() {
      return g.ChatMessage as FoundryRuntimeAdapter["ChatMessage"];
    },
    get Roll() {
      return g.Roll as FoundryRuntimeAdapter["Roll"];
    },
    get fromUuid() {
      return g.fromUuid as FoundryRuntimeAdapter["fromUuid"];
    },
    get fromUuidSync() {
      return g.fromUuidSync as FoundryRuntimeAdapter["fromUuidSync"];
    },
    get game() {
      return g.game as FoundryRuntimeAdapter["game"];
    },
    get ui() {
      return g.ui as FoundryRuntimeAdapter["ui"];
    },
    get canvas() {
      return g.canvas as FoundryRuntimeAdapter["canvas"];
    },
  };
}

function attachTemplateWidth<T extends ChatActionPayload>(
  payload: T,
  dataset: Record<string, string | undefined> | undefined,
): T & { readonly width?: number | null } {
  const rawW = dataset?.width;
  if (rawW === undefined || rawW === "") return payload;
  const parsedW = Number(rawW);
  if (!Number.isFinite(parsedW) || parsedW <= 0) return payload;
  return { ...payload, width: parsedW };
}

function createTextEnricherElement(html: string): unknown {
  const doc = (globalThis as {
    document?: { createElement?: (tag: string) => { innerHTML: string; firstElementChild?: unknown } };
  }).document;
  if (doc && typeof doc.createElement === "function") {
    const wrapper = doc.createElement("span");
    wrapper.innerHTML = html;
    return wrapper.firstElementChild ?? wrapper;
  }
  return html;
}

/**
 * Build the Foundry `CONFIG.TextEditor.enrichers` descriptor for `@Check`,
 * `@Damage`, `@Effect`, and `@Template` enrichers while respecting GM Privacy Mode.
 * Includes `onRender` click delegation so enrichers work inside Journals, Actor/Item
 * sheets, and Chat cards alike without double-firing.
 */
export function createPF1NextTextEnricher(
  getGmPrivacyMode: () => boolean,
  runtime?: FoundryRuntimeAdapter,
): FoundryEnricherEntry & { onRender: (element: unknown) => void } {
  const activeRuntime = runtime ?? createLiveGlobalRuntimeAdapter();
  return {
    id: "pf1-next-inline-enrichers",
    pattern: NEXT_ENRICHER_PATTERN,
    async enricher(match: RegExpMatchArray): Promise<unknown> {
      const token = match[0];
      if (!token) return null;
      // Preserve legacy PF1 core `@Damage[10;nonlethal]` enricher syntax when no typed bracket `[fire]` or pipe `|` is used
      if (match[1] === "Damage") {
        const inner = match[2] ?? "";
        if (!inner.includes("[") && !inner.includes("|")) {
          return null;
        }
      }
      const parsed = parseEnricher(token);
      if (!parsed) return null;
      const html = renderEnricherHtml(parsed, {
        hideDc: getGmPrivacyMode(),
      });
      return createTextEnricherElement(html);
    },
    onRender(element: unknown): void {
      const container = element as {
        addEventListener?: (ev: string, cb: (e: Event) => void) => void;
        dataset?: Record<string, string | undefined>;
        firstElementChild?: {
          dataset?: Record<string, string | undefined>;
          closest?: (sel: string) => { dataset?: Record<string, string | undefined> } | null;
        } | null;
        querySelector?: (sel: string) => {
          dataset?: Record<string, string | undefined>;
          closest?: (sel: string) => { dataset?: Record<string, string | undefined> } | null;
        } | null;
        closest?: (sel: string) => { dataset?: Record<string, string | undefined> } | null;
      } | null;
      if (!container || typeof container.addEventListener !== "function") return;
      if (container.dataset?.pf1NextEnricherBound === "true") return;
      if (container.dataset) container.dataset.pf1NextEnricherBound = "true";

      container.addEventListener("click", (event: Event) => {
        const eventTarget = event.target as {
          closest?: (sel: string) => {
            dataset?: Record<string, string | undefined>;
            closest?: (sel: string) => { dataset?: Record<string, string | undefined> } | null;
          } | null;
        } | null;
        const link = eventTarget?.closest?.("[data-action]")
          ?? container.querySelector?.("[data-action]")
          ?? (container.firstElementChild?.dataset?.action ? container.firstElementChild : null)
          ?? (container.dataset?.action ? container : null);
        if (!link?.dataset?.action) return;
        const rawPayload = extractChatActionPayload(link.dataset);
        if (!rawPayload) return;
        const payload = attachTemplateWidth(rawPayload, link.dataset);
        event.preventDefault?.();
        event.stopPropagation?.();
        const msgEl = link.closest?.(".chat-message[data-message-id]")
          ?? container.closest?.(".chat-message[data-message-id]");
        const msgId = msgEl?.dataset?.messageId;
        const msgObj = msgId
          ? ((activeRuntime.game?.messages?.get?.(msgId) ?? null) as MessageLikeRecord | null)
          : null;
        void handlePF1NextSpellOrEnricherAction(payload, msgObj, activeRuntime).catch((err) => {
          const msg = err instanceof Error ? err.message : "unexpected error";
          activeRuntime.ui?.notifications?.error?.(`Inline enricher action failed: ${msg}`);
        });
      });
    },
  };
}

function hydrateDataBarPcts(element: unknown): void {
  const root = element as {
    querySelectorAll?: (sel: string) => Iterable<{
      dataset?: Record<string, string | undefined>;
      style?: { width?: string };
    }>;
  } | null;
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of root.querySelectorAll("[data-bar-pct]")) {
    const pct = Number(el?.dataset?.barPct);
    if (Number.isFinite(pct) && el.style) {
      el.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }
  }
}

function adaptFoundryActorToCharacterSheetInput(
  actor: Record<string, unknown>,
  uiState?: CharacterSheetUiState,
): PrepareCharacterSheetInput {
  const sys = (actor.system ?? {}) as Record<string, unknown>;
  const attrs = (sys.attributes ?? {}) as Record<string, unknown>;
  const details = (sys.details ?? {}) as Record<string, unknown>;
  const movement = (sys.movement ?? {}) as { land?: { total?: number } };
  const abilitiesRaw = (sys.abilities ?? {}) as Record<string, { total?: number; mod?: number; damage?: number }>;
  const ac = (attrs.ac ?? {}) as Record<string, { total?: number }>;
  const saves = (attrs.savingThrows ?? {}) as Record<string, { total?: number }>;
  const hp = (attrs.hp ?? {}) as { value?: number; max?: number; temp?: number; nonlethal?: number };
  const xp = (details.xp ?? {}) as { value?: number; max?: number };
  const legacySpeed = (attrs.speed ?? {}) as { land?: { total?: number } };
  const abilityKeys = ["str", "dex", "con", "int", "wis", "cha"] as const;

  const abilities: SheetAbilityInput[] = abilityKeys.map((key) => {
    const entry = abilitiesRaw[key];
    return {
      key,
      labelShort: key.toUpperCase(),
      total: Number(entry?.total ?? 10),
      mod: Number(entry?.mod ?? 0),
      damaged: Number(entry?.damage ?? 0) > 0,
    };
  });

  const actorItems = Array.from((actor.items as Iterable<Record<string, unknown>> | undefined) ?? []);
  const pinnedRaw = (actor.flags as Record<string, Record<string, unknown> | undefined> | undefined)?.["pf1-next"]?.pinnedSkills;
  const pinnedSet = new Set(Array.isArray(pinnedRaw) ? pinnedRaw.map(String) : []);
  const skills: SheetSkillInput[] = [];
  const buffs: SheetBuffInput[] = [];
  for (const it of actorItems) {
    const itType = String(it?.type ?? "").toLowerCase();
    const itSys = (it?.system ?? {}) as Record<string, unknown>;
    if (itType === "skill") {
      const key = String(itSys.fullIdentifier ?? itSys.identifier ?? it.id ?? "");
      if (!key) continue;
      skills.push({
        key,
        name: String(it.name ?? key),
        total: Number(itSys.mod ?? 0) || 0,
        ranks: Number(itSys.rank ?? 0) || 0,
        classSkill: Boolean(itSys.cs),
        trainedOnly: Boolean(itSys.rt),
        pinned: pinnedSet.has(key),
      });
    } else if (itType === "buff") {
      const rawSub = String(itSys.subType ?? "temp").toLowerCase();
      const category: SheetBuffInput["category"] =
        rawSub === "spell" || rawSub === "item" || rawSub === "permanent" ? rawSub : "temporary";
      const dur = (itSys.duration ?? {}) as { value?: unknown; units?: unknown };
      const durationLabel = dur.value && dur.units ? `${String(dur.value)} ${String(dur.units)}` : "Permanent";
      buffs.push({
        id: String(it.id ?? it._id ?? ""),
        name: String(it.name ?? "Buff"),
        category,
        durationLabel,
        casterLevel: Number.isFinite(Number(itSys.level)) ? Number(itSys.level) : null,
        active: Boolean(itSys.active),
      });
    }
  }

  const statusesRaw = actor.statuses;
  const activeStatusSet = statusesRaw instanceof Set
    ? new Set(Array.from(statusesRaw, String))
    : new Set(Array.isArray(statusesRaw) ? statusesRaw.map(String) : []);
  const conditions: SheetConditionInput[] = Array.from(activeStatusSet).map((id) => ({
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    active: true,
  }));

  const levelObj = (details.level ?? {}) as { value?: number };
  const bab = Number((attrs.bab as { total?: number } | undefined)?.total ?? 0);
  const strMod = abilities[0]?.mod ?? 0;
  const dexMod = abilities[1]?.mod ?? 0;
  const landSpeed = Number(movement.land?.total ?? legacySpeed.land?.total ?? 30);

  return {
    name: String(actor.name ?? "Unnamed Character"),
    portraitImg: typeof actor.img === "string" ? actor.img : null,
    raceName: String((details.race as { name?: string } | undefined)?.name ?? "Unknown"),
    classSummary: String(details.classSummary ?? "Adventurer"),
    level: Number(levelObj.value ?? 1),
    alignment: String(details.alignment ?? "Neutral"),
    deity: typeof details.deity === "string" ? details.deity : null,
    speedLandFt: Number.isFinite(landSpeed) ? landSpeed : 30,
    xpCurrent: typeof xp.value === "number" ? xp.value : null,
    xpMax: typeof xp.max === "number" ? xp.max : null,
    hpCurrent: Number(hp.value ?? 0),
    hpMax: Number(hp.max ?? 1),
    hpTemp: Number(hp.temp ?? 0),
    hpNonlethal: Number(hp.nonlethal ?? 0),
    ac: Number(ac.normal?.total ?? 10),
    acTouch: Number(ac.touch?.total ?? 10),
    acFlatFooted: Number(ac.flatFooted?.total ?? 10),
    fort: Number(saves.fort?.total ?? 0),
    ref: Number(saves.ref?.total ?? 0),
    will: Number(saves.will?.total ?? 0),
    initiative: Number((attrs.init as { total?: number } | undefined)?.total ?? dexMod),
    bab,
    cmb: Number((attrs.cmb as { total?: number } | undefined)?.total ?? bab + strMod),
    cmd: Number((attrs.cmd as { total?: number } | undefined)?.total ?? 10 + bab + strMod + dexMod),
    cmdFlatFooted: Number(
      (attrs.cmd as { flatFootedTotal?: number } | undefined)?.flatFootedTotal ?? 10 + bab + strMod,
    ),
    meleeAttackBonus: bab + strMod,
    rangedAttackBonus: bab + dexMod,
    abilities,
    skills,
    buffs,
    conditions,
    ...(uiState ? { uiState } : {}),
  };
}

function createNextCharacterSheetClass(runtime: FoundryRuntimeAdapter): unknown | null {
  const mixin = runtime.foundry?.applications?.api?.HandlebarsApplicationMixin;
  const baseSheet = runtime.foundry?.applications?.sheets?.ActorSheet;
  if (typeof mixin !== "function" || typeof baseSheet !== "function") {
    return null;
  }

  const MixedBase = mixin(baseSheet) as new (...args: unknown[]) => {
    document?: Record<string, unknown>;
    element?: unknown;
    render?: (opts?: Record<string, unknown>) => unknown;
  };

  type LiveSheetActor = Record<string, unknown> & {
    items?: { get?: (id: string) => { use?: (opts?: Record<string, unknown>) => Promise<unknown>; setActive?: (active: boolean) => Promise<unknown>; system?: { active?: boolean }; update?: (data: Record<string, unknown>) => Promise<unknown> } | undefined };
    rollAbilityTest?: (abl: string, opts?: Record<string, unknown>) => Promise<unknown>;
    rollSavingThrow?: (save: string, opts?: Record<string, unknown>) => Promise<unknown>;
    rollSkill?: (skill: string, opts?: Record<string, unknown>) => Promise<unknown>;
    rollInitiative?: (opts?: Record<string, unknown>) => Promise<unknown>;
    rest?: (opts?: Record<string, unknown>) => Promise<unknown>;
    toggleCondition?: (id: string) => Promise<unknown>;
    toggleStatusEffect?: (id: string) => Promise<unknown>;
    system?: {
      rollAbility?: (abl: string, opts?: Record<string, unknown>) => Promise<unknown>;
      rollSave?: (save: string, opts?: Record<string, unknown>) => Promise<unknown>;
    };
  };

  return class PF1NextCharacterSheet extends MixedBase {
    #uiState: CharacterSheetUiState = createCharacterSheetUiState();

    static DEFAULT_OPTIONS = {
      id: `${CHARACTER_SHEET_APP_CONFIG.id}-{id}`,
      classes: ["pf1", "pf1-next", ...CHARACTER_SHEET_APP_CONFIG.classes, "sheet"],
      position: {
        width: CHARACTER_SHEET_APP_CONFIG.defaultWidth,
        height: CHARACTER_SHEET_APP_CONFIG.defaultHeight,
      },
      window: { resizable: true },
      actions: {
        openCharacterBuilder: function (this: PF1NextCharacterSheet) {
          const hooks = (globalThis as { Hooks?: { callAll?: (h: string, ...a: unknown[]) => void } }).Hooks;
          hooks?.callAll?.("pf1NextOpenBuilder", this.document);
        },
        openBuildInspector: function (this: PF1NextCharacterSheet) {
          const hooks = (globalThis as { Hooks?: { callAll?: (h: string, ...a: unknown[]) => void } }).Hooks;
          hooks?.callAll?.("pf1NextOpenInspector", this.document);
        },
        toggleHeaderSidebar: function (this: PF1NextCharacterSheet) {
          this.#uiState = toggleHeaderSidebar(this.#uiState);
          this.render?.();
        },
        selectSheetTab: function (this: PF1NextCharacterSheet, _event: unknown, target: { dataset?: Record<string, string | undefined> }) {
          const tab = target?.dataset?.tab as CharacterSheetTabId | undefined;
          if (!tab) return;
          this.#uiState = setCharacterSheetTab(this.#uiState, tab);
          this.render?.();
        },
        rollAbility: async function (this: PF1NextCharacterSheet, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const abl = target?.dataset?.ability;
          if (!actor || !abl) return;
          const opts = { skipDialog: !event?.shiftKey };
          if (typeof actor.rollAbilityTest === "function") return actor.rollAbilityTest(abl, opts);
          if (typeof actor.system?.rollAbility === "function") return actor.system.rollAbility(abl, opts);
        },
        inspectStat: function (this: PF1NextCharacterSheet, _event: unknown, target: { dataset?: Record<string, string | undefined> }) {
          const stat = target?.dataset?.stat ?? null;
          this.#uiState = toggleInspectedStat(this.#uiState, stat);
          this.render?.();
        },
        restActor: async function (this: PF1NextCharacterSheet) {
          const actor = this.document as LiveSheetActor | undefined;
          if (typeof actor?.rest === "function") return actor.rest();
        },
        rollInitiative: async function (this: PF1NextCharacterSheet) {
          const actor = this.document as LiveSheetActor | undefined;
          if (typeof actor?.rollInitiative === "function") return actor.rollInitiative({ createCombatants: true });
        },
        rollSave: async function (this: PF1NextCharacterSheet, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const save = target?.dataset?.save;
          if (!actor || !save) return;
          const opts = { skipDialog: !event?.shiftKey };
          if (typeof actor.rollSavingThrow === "function") return actor.rollSavingThrow(save, opts);
          if (typeof actor.system?.rollSave === "function") return actor.system.rollSave(save, opts);
        },
        rollSkill: async function (this: PF1NextCharacterSheet, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const skill = target?.dataset?.skill;
          if (!actor || !skill || typeof actor.rollSkill !== "function") return;
          return actor.rollSkill(skill, { skipDialog: !event?.shiftKey });
        },
        toggleConditions: function (this: PF1NextCharacterSheet) {
          this.#uiState = toggleConditionsExpanded(this.#uiState);
          this.render?.();
        },
        toggleCondition: async function (this: PF1NextCharacterSheet, _event: unknown, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const conditionId = target?.dataset?.conditionId;
          if (!actor || !conditionId) return;
          if (typeof actor.toggleCondition === "function") return actor.toggleCondition(conditionId);
          if (typeof actor.toggleStatusEffect === "function") return actor.toggleStatusEffect(conditionId);
        },
        advanceBuffRound: async function (this: PF1NextCharacterSheet) {
          if (!runtime.game?.user?.isGM) {
            runtime.ui?.notifications?.warn?.("Only the GM can advance round time.");
            return;
          }
          const gameTime = (runtime.game as { time?: { advance?: (s: number) => Promise<unknown> } } | undefined)?.time;
          if (typeof gameTime?.advance === "function") {
            await gameTime.advance(6);
          }
        },
        toggleBuff: async function (this: PF1NextCharacterSheet, _event: unknown, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const buffId = target?.dataset?.buffId;
          const buff = buffId ? actor?.items?.get?.(buffId) : undefined;
          if (!buff) return;
          const nextActive = !Boolean(buff.system?.active);
          if (typeof buff.setActive === "function") return buff.setActive(nextActive);
          if (typeof buff.update === "function") return buff.update({ "system.active": nextActive });
        },
        toggleConcentrationPanel: function (this: PF1NextCharacterSheet) {
          this.#uiState = toggleConcentrationPanel(this.#uiState);
          this.render?.();
        },
        openMetamagic: function (this: PF1NextCharacterSheet, _event: unknown, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const spellId = target?.dataset?.spellId;
          const spell = spellId ? actor?.items?.get?.(spellId) ?? null : null;
          const hooks = (globalThis as { Hooks?: { callAll?: (h: string, ...a: unknown[]) => void } }).Hooks;
          hooks?.callAll?.("pf1NextOpenMetamagic", actor, spell);
        },
        castSpell: async function (this: PF1NextCharacterSheet, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          const actor = this.document as LiveSheetActor | undefined;
          const spellId = target?.dataset?.spellId;
          const spell = spellId ? actor?.items?.get?.(spellId) : undefined;
          if (typeof spell?.use === "function") {
            return spell.use({ skipDialog: !event?.shiftKey });
          }
        },
      },
    };

    static PARTS = {
      body: {
        template: CHARACTER_SHEET_TEMPLATE,
      },
    };

    async _prepareContext(): Promise<Record<string, unknown>> {
      const actor = this.document;
      if (!actor) return {};
      return prepareCharacterSheetContext(
        adaptFoundryActorToCharacterSheetInput(actor, this.#uiState),
      ) as unknown as Record<string, unknown>;
    }

    _onRender(): void {
      hydrateDataBarPcts(this.element);
    }
  };
}

function stripSimpleHtml(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function extractNpcSensesList(traits: Record<string, unknown>): string[] {
  const senses = traits.senses;
  if (!senses || typeof senses !== "object") return [];
  const rec = senses as Record<string, unknown>;
  const out: string[] = [];
  const distFields: Array<[string, string]> = [
    ["dv", "darkvision"],
    ["bs", "blindsense"],
    ["bse", "blindsight"],
    ["ts", "tremorsense"],
    ["ls", "lifesense"],
    ["si", "see invisibility"],
    ["tr", "true seeing"],
  ];
  for (const [k, label] of distFields) {
    const raw = rec[k];
    const val = typeof raw === "object" && raw !== null ? Number((raw as { value?: unknown }).value) : Number(raw);
    if (Number.isFinite(val) && val > 0) out.push(`${label} ${val} ft.`);
  }
  if (rec.ll === true || (typeof rec.ll === "object" && rec.ll !== null && (rec.ll as { enabled?: unknown }).enabled)) {
    out.push("low-light vision");
  }
  if (rec.sc === true || (typeof rec.sc === "object" && rec.sc !== null && (rec.sc as { enabled?: unknown }).enabled)) {
    out.push("scent");
  }
  if (typeof rec.custom === "string" && rec.custom.trim()) {
    out.push(rec.custom.trim());
  }
  return out;
}

function extractNpcLanguagesList(traits: Record<string, unknown>): string[] {
  const lang = traits.languages;
  if (!lang || typeof lang !== "object") return [];
  const rec = lang as { total?: unknown; value?: unknown; custom?: unknown };
  const out = new Set<string>();
  const addList = (src: unknown) => {
    if (src instanceof Set) {
      for (const v of src) if (typeof v === "string" && v.trim()) out.add(v.trim());
    } else if (Array.isArray(src)) {
      for (const v of src) if (typeof v === "string" && v.trim()) out.add(v.trim());
    }
  };
  addList(rec.total);
  if (out.size === 0) addList(rec.value);
  if (typeof rec.custom === "string" && rec.custom.trim()) {
    for (const part of rec.custom.split(/[;,]/)) {
      const clean = part.trim();
      if (clean) out.add(clean);
    }
  }
  return [...out];
}

function createCompactNpcSheetClass(runtime: FoundryRuntimeAdapter): unknown | null {
  const mixin = runtime.foundry?.applications?.api?.HandlebarsApplicationMixin;
  const baseSheet = runtime.foundry?.applications?.sheets?.ActorSheet;
  if (typeof mixin !== "function" || typeof baseSheet !== "function") {
    return null;
  }

  const MixedBase = mixin(baseSheet) as new (...args: unknown[]) => {
    document?: PrepareNpcCompactContextInput["actor"];
    element?: unknown;
  };

  type LiveNpcActor = Record<string, unknown> & {
    id?: string;
    name?: string;
    items?: Iterable<Record<string, unknown>> & {
      get?: (id: string) => (Record<string, unknown> & { use?: (opts?: Record<string, unknown>) => Promise<unknown> }) | undefined;
    };
    _getSkill?: (id: string) => { system?: { mod?: number }; mod?: number } | null | undefined;
    skills?: { get?: (id: string) => { system?: { mod?: number }; mod?: number } | null | undefined };
    rollInitiative?: (opts?: Record<string, unknown>) => Promise<unknown>;
    rollSkill?: (id: string, opts?: Record<string, unknown>) => Promise<unknown>;
    rollSavingThrow?: (save: string, opts?: Record<string, unknown>) => Promise<unknown>;
    applyDamage?: (amount: number, opts?: Record<string, unknown>) => Promise<unknown>;
    update?: (data: Record<string, unknown>) => Promise<unknown>;
    system?: Record<string, unknown> & {
      rollSave?: (save: string, opts?: Record<string, unknown>) => Promise<unknown>;
    };
  };

  const buildNpcActionCallbacks = (sheet: { document?: unknown }): NpcCompactActionCallbacks => {
    const getActor = (): LiveNpcActor | null => (sheet.document as LiveNpcActor | undefined) ?? null;
    const findItem = (actor: LiveNpcActor, itemId: string) => {
      const direct = actor.items?.get?.(itemId);
      if (direct) return direct;
      const stripped = itemId.replace(/^strike:/, "").split(":")[0] ?? itemId;
      return actor.items?.get?.(stripped)
        ?? Array.from((actor.items as Iterable<Record<string, unknown>> | undefined) ?? []).find(
          (i) => String(i.id ?? i._id ?? "") === itemId || String(i.id ?? i._id ?? "") === stripped,
        ) as (Record<string, unknown> & { use?: (opts?: Record<string, unknown>) => Promise<unknown> }) | undefined;
    };
    return {
      onRollInit: async ({ skipDialog }) => {
        const actor = getActor();
        if (typeof actor?.rollInitiative === "function") {
          await actor.rollInitiative({ createCombatants: true, skipDialog });
        }
      },
      onRollPerception: async ({ skipDialog }) => {
        const actor = getActor();
        if (typeof actor?.rollSkill === "function") {
          await actor.rollSkill("per", { skipDialog });
        }
      },
      onRollSave: async ({ save, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        if (typeof actor.rollSavingThrow === "function") {
          await actor.rollSavingThrow(save, { skipDialog });
        } else if (typeof actor.system?.rollSave === "function") {
          await actor.system.rollSave(save, { skipDialog });
        }
      },
      onRollStrike: async ({ strikeId, attackIndex, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        const item = findItem(actor, strikeId);
        if (typeof item?.use === "function") {
          await item.use({ skipDialog, fullAttack: false, attackIndex });
        }
      },
      onRollFullAttack: async ({ strikeId, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        const item = findItem(actor, strikeId);
        if (typeof item?.use === "function") {
          await item.use({ skipDialog, fullAttack: true });
        }
      },
      onRollDamage: async ({ strikeId, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        const item = findItem(actor, strikeId);
        if (typeof item?.use === "function") {
          await item.use({ skipDialog, damageOnly: true });
        }
      },
      onCastSpell: async ({ spellId, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        const spell = findItem(actor, spellId);
        if (typeof spell?.use === "function") {
          await spell.use({ skipDialog });
        }
      },
      onUseSpecialAbility: async ({ abilityId, skipDialog }) => {
        const actor = getActor();
        if (!actor) return;
        const ability = findItem(actor, abilityId);
        if (typeof ability?.use === "function") {
          await ability.use({ skipDialog });
        }
      },
      onAdjustHp: async ({ delta }) => {
        const actor = getActor();
        if (!actor) return;
        if (typeof actor.applyDamage === "function") {
          await actor.applyDamage(-delta, { resolveDefenses: false });
        } else if (typeof actor.update === "function") {
          const hpVal = Number((actor.system?.attributes as { hp?: { value?: number } } | undefined)?.hp?.value ?? 0);
          await actor.update({ "system.attributes.hp.value": hpVal + delta });
        }
      },
      onOpenHpAdjust: async () => {
        const actor = getActor();
        if (!actor) return;
        const hooks = (globalThis as { Hooks?: { callAll?: (h: string, ...a: unknown[]) => void } }).Hooks;
        hooks?.callAll?.("pf1NextOpenHpAdjust", actor);
      },
      onInspectStat: async ({ target }) => {
        const actor = getActor();
        if (!actor) return;
        const hooks = (globalThis as { Hooks?: { callAll?: (h: string, ...a: unknown[]) => void } }).Hooks;
        hooks?.callAll?.("pf1NextInspectStat", actor, target);
      },
      onSetTacticalOverride: async ({ mode }) => {
        const s = sheet as {
          _tacticalOverrideMode?: TacticalOverrideMode;
          render?: (opts?: { force?: boolean }) => Promise<unknown>;
        };
        if (mode === "normal" || mode === "reckless" || mode === "cautious" || mode === "retreat" || mode.startsWith("focus:")) {
          s._tacticalOverrideMode = mode as TacticalOverrideMode;
          await s.render?.({ force: true });
        }
      },
      onSetTacticalBeliefMode: async ({ mode }) => {
        const s = sheet as {
          _tacticalBeliefMode?: BeliefBoardMode;
          render?: (opts?: { force?: boolean }) => Promise<unknown>;
        };
        if (mode === "realistic" || mode === "blind" || mode === "omniscient") {
          s._tacticalBeliefMode = mode;
          await s.render?.({ force: true });
        }
      },
      onRefreshTacticalAdvice: async () => {
        const s = sheet as { render?: (opts?: { force?: boolean }) => Promise<unknown> };
        await s.render?.({ force: true });
      },
    };
  };

  const dispatchNpcAction = (
    sheet: { document?: unknown },
    actionName: string,
    event: { shiftKey?: boolean },
    target: { dataset?: Record<string, string | undefined> },
  ) => {
    const handlers = createNpcCompactActionHandlers(buildNpcActionCallbacks(sheet));
    return handlers[actionName]?.(event ?? {}, target ?? {});
  };

  return class NPCCompactSheetPF extends MixedBase {
    static DEFAULT_OPTIONS = {
      id: "pf1-next-npc-compact-{id}",
      classes: ["pf1", "pf1-next", "npc-compact", "sheet"],
      position: { width: 620, height: 700 },
      window: { resizable: true },
      actions: {
        "roll-npc-init": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-init", event, target);
        },
        "roll-npc-perception": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-perception", event, target);
        },
        "open-npc-hp-adjust": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "open-npc-hp-adjust", event, target);
        },
        "adjust-npc-hp": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "adjust-npc-hp", event, target);
        },
        "inspect-npc-stat": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "inspect-npc-stat", event, target);
        },
        "roll-npc-save": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-save", event, target);
        },
        "roll-npc-strike": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-strike", event, target);
        },
        "roll-npc-full-attack": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-full-attack", event, target);
        },
        "roll-npc-damage": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "roll-npc-damage", event, target);
        },
        "cast-npc-spell": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "cast-npc-spell", event, target);
        },
        "use-special-ability": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "use-special-ability", event, target);
        },
        "set-npc-tactical-override": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "set-npc-tactical-override", event, target);
        },
        "set-npc-tactical-belief": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "set-npc-tactical-belief", event, target);
        },
        "refresh-npc-tactical-advice": function (this: NPCCompactSheetPF, event: { shiftKey?: boolean }, target: { dataset?: Record<string, string | undefined> }) {
          return dispatchNpcAction(this, "refresh-npc-tactical-advice", event, target);
        },
      },
    };

    _tacticalOverrideMode: TacticalOverrideMode = "normal";
    _tacticalBeliefMode: BeliefBoardMode = "realistic";
    _lastTacticalAdvice: GmTacticalAdviceView | null = null;
    _previewController: GmTacticalPreviewController | null = null;

    static PARTS = {
      body: {
        template: NPC_COMPACT_TEMPLATE,
      },
    };

    #getPreviewController(): GmTacticalPreviewController {
      if (!this._previewController) {
        this._previewController = getSharedGmTacticalPreviewController(
          globalThis as unknown as GmTacticalPreviewRuntimeLike,
        );
      }
      return this._previewController;
    }

    _onRender(): void {
      hydrateDataBarPcts(this.element);
      const root = this.element as unknown as {
        querySelector?: (sel: string) => { addEventListener?: (ev: string, cb: () => void) => void } | null;
        querySelectorAll?: (sel: string) => Iterable<{
          dataset?: Record<string, string | undefined>;
          addEventListener?: (ev: string, cb: () => void) => void;
        }>;
      } | null;
      const advice = this._lastTacticalAdvice;
      if (!root || !advice || !advice.hasCandidates) return;

      const controller = this.#getPreviewController();
      const bindPreviewTrigger = (
        el: { addEventListener?: (ev: string, cb: () => void) => void } | null,
        idx: number,
      ): void => {
        if (!el || typeof el.addEventListener !== "function") return;
        const cand = advice.candidates[idx];
        if (!cand?.preview) return;
        const show = () => {
          controller.showPreview(cand.preview, { label: cand.actionKind.replaceAll("_", " ") });
        };
        const hide = () => {
          controller.clearPreview();
        };
        el.addEventListener("mouseenter", show);
        el.addEventListener("focusin", show);
        el.addEventListener("mouseleave", hide);
        el.addEventListener("focusout", hide);
      };

      bindPreviewTrigger(root.querySelector?.(".pf1-npc-advisor-rec") ?? null, 0);
      for (const item of Array.from(root.querySelectorAll?.(".pf1-npc-advisor-cand[data-candidate-index]") ?? [])) {
        const idx = Number(item.dataset?.candidateIndex ?? "0");
        if (Number.isInteger(idx) && idx >= 0) bindPreviewTrigger(item, idx);
      }
      const advisorBox = root.querySelector?.(".pf1-npc-advisor");
      advisorBox?.addEventListener?.("mouseleave", () => controller.clearPreview());
    }

    async close(options?: Record<string, unknown>): Promise<unknown> {
      this._previewController?.clearPreview();
      const baseProto = Object.getPrototypeOf(NPCCompactSheetPF.prototype) as {
        close?: (opts?: Record<string, unknown>) => Promise<unknown>;
      } | null;
      return baseProto?.close?.call(this, options);
    }

    async _prepareContext(): Promise<Record<string, unknown>> {
      const rawActor = this.document as unknown as LiveNpcActor | undefined;
      if (!rawActor) return {};
      // Already a normalized `NpcCompactActorInput` (e.g., pure-TS unit tests)? Pass straight through!
      if (rawActor.hp && typeof rawActor.hp === "object" && "current" in rawActor.hp && typeof rawActor.cr === "number") {
        return prepareNpcCompactContext({ actor: rawActor as unknown as PrepareNpcCompactContextInput["actor"] }) as unknown as Record<string, unknown>;
      }

      // Live Foundry `ActorPF` -> `NpcCompactActorInput` adapter
      const sys = (rawActor.system ?? {}) as Record<string, unknown>;
      const attrs = (sys.attributes ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const details = (sys.details ?? {}) as Record<string, unknown>;
      const traits = (sys.traits ?? {}) as Record<string, unknown>;
      const movement = (sys.movement ?? {}) as Record<string, { total?: unknown; maneuverability?: unknown } | undefined>;
      const abilitiesRaw = (sys.abilities ?? {}) as Record<string, { total?: unknown; value?: unknown } | undefined>;
      const hpRaw = (attrs.hp ?? {}) as { value?: unknown; max?: unknown; temp?: unknown };
      const acRaw = (attrs.ac ?? {}) as {
        normal?: { total?: unknown };
        touch?: { total?: unknown };
        flatFooted?: { total?: unknown };
      };
      const savesRaw = (attrs.savingThrows ?? {}) as {
        fort?: { total?: unknown };
        ref?: { total?: unknown };
        will?: { total?: unknown };
      };
      const sizeRaw = traits.size;
      const sizeKey = (
        typeof sizeRaw === "object" && sizeRaw !== null
          ? String((sizeRaw as { base?: unknown; value?: unknown }).base ?? (sizeRaw as { value?: unknown }).value ?? "med")
          : String(sizeRaw ?? "med")
      ).toLowerCase() as "fine" | "dim" | "tiny" | "sm" | "med" | "lg" | "huge" | "grg" | "col";
      const crTotal = Number((details.cr as { total?: unknown; base?: unknown } | undefined)?.total
        ?? (details.cr as { base?: unknown } | undefined)?.base
        ?? 1);
      const extractedDef = extractActorDefenses(rawActor);
      const erObj: Record<string, number> = {};
      for (const er of extractedDef.energyResistance) {
        if (er.value > 0) erObj[er.energyType] = Math.max(erObj[er.energyType] ?? 0, er.value);
      }
      const abilities: Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>> = {};
      for (const key of ["str", "dex", "con", "int", "wis", "cha"] as const) {
        const score = Number(abilitiesRaw[key]?.total ?? abilitiesRaw[key]?.value);
        if (Number.isFinite(score)) abilities[key] = score;
      }
      const actorItems = Array.from((rawActor.items as Iterable<Record<string, unknown>> | undefined) ?? []);
      const skills: Array<{ name: string; bonus: number }> = [];
      const feats: string[] = [];
      const gear: string[] = [];
      const strikeItems: StrikeItemInput[] = [];
      const spells: NpcSpellEntryInput[] = [];
      const specialAbilities: NpcSpecialAbilityInput[] = [];
      let perceptionVal: number | undefined;
      let casterLevel: number | undefined;
      let concentration: number | undefined;

      // Resolve Perception via v14 `_getSkill("per")` / `skills.get("per")` first
      const perObj = typeof rawActor._getSkill === "function"
        ? rawActor._getSkill("per")
        : rawActor.skills?.get?.("per");
      const perObjMod = perObj?.system?.mod ?? perObj?.mod;
      if (typeof perObjMod === "number" && Number.isFinite(perObjMod)) {
        perceptionVal = Math.trunc(perObjMod);
      }

      for (const it of actorItems) {
        const itId = String(it?.id ?? it?._id ?? "");
        const itType = String(it?.type ?? "").toLowerCase();
        const itSys = (it?.system ?? {}) as Record<string, unknown>;
        if (itType === "skill") {
          const mod = Number(itSys.mod);
          const rank = Number(itSys.rank ?? 0);
          const ident = String(itSys.fullIdentifier ?? itSys.identifier ?? "").toLowerCase();
          if (ident === "per" && Number.isFinite(mod) && perceptionVal === undefined) {
            perceptionVal = Math.trunc(mod);
          }
          if (Number.isFinite(mod) && (rank > 0 || mod >= 6)) {
            skills.push({ name: String(it.name ?? "Skill"), bonus: Math.trunc(mod) });
          }
        } else if (itType === "spellcasting" || itType === "spellbook") {
          const clNum = Number((itSys.cl as { total?: unknown } | undefined)?.total);
          if (Number.isFinite(clNum) && clNum > 0 && casterLevel === undefined) casterLevel = Math.trunc(clNum);
          const concNum = Number((itSys.concentration as { total?: unknown } | undefined)?.total);
          if (Number.isFinite(concNum) && concentration === undefined) concentration = Math.trunc(concNum);
        } else if (itType === "spell") {
          const profileId = String(itSys.profile ?? itSys.spellbook ?? "").toLowerCase();
          const isSla = profileId === "spelllike" || profileId === "sla" || Boolean(itSys.atWill);
          const prep = (itSys.preparation ?? {}) as { value?: unknown; max?: unknown };
          const uses = (itSys.uses ?? {}) as { value?: unknown; max?: unknown };
          const remRaw = isSla ? uses.value : prep.value;
          const maxRaw = isSla ? uses.max : prep.max;
          const actionsArr = Array.isArray(itSys.actions) ? (itSys.actions as Array<Record<string, unknown>>) : [];
          const firstAct = actionsArr[0];
          const saveObj = (firstAct?.save ?? {}) as { type?: unknown; dc?: unknown };
          const saveTypeRaw = String(saveObj.type ?? "").toLowerCase();
          const saveType = saveTypeRaw === "fort" || saveTypeRaw === "ref" || saveTypeRaw === "will" ? saveTypeRaw : null;
          const saveDc = Number(saveObj.dc);
          spells.push({
            id: itId || String(it.name ?? "spell"),
            name: String(it.name ?? "Spell"),
            kind: isSla ? "sla" : "spell",
            level: Number.isFinite(Number(itSys.level)) ? Math.trunc(Number(itSys.level)) : 0,
            ...(Number.isFinite(Number(remRaw)) ? { usesRemaining: Math.trunc(Number(remRaw)) } : {}),
            ...(Number.isFinite(Number(maxRaw)) ? { usesMax: Math.trunc(Number(maxRaw)) } : {}),
            ...(itSys.atWill ? { frequency: "At Will" } : {}),
            ...(Number.isFinite(saveDc) && saveDc > 0 ? { saveDc: Math.trunc(saveDc) } : {}),
            ...(saveType ? { saveType } : {}),
            ...(typeof itSys.school === "string" ? { school: itSys.school } : {}),
          });
        } else if (itType === "weapon" || itType === "attack") {
          const subType = String(itSys.subType ?? "").toLowerCase();
          const isEquipped = itType === "attack" ? true : (itSys.equipped !== false);
          if (itType === "weapon") gear.push(String(it.name ?? "Item"));
          if (isEquipped) {
            const actionsArr = Array.isArray(itSys.actions) ? (itSys.actions as Array<Record<string, unknown>>) : [];
            const act = actionsArr[0];
            const actionType = String(act?.actionType ?? "").toLowerCase();
            const rangeVal = Number((act?.range as { value?: unknown } | undefined)?.value ?? 0);
            const isRanged = subType === "ranged" || actionType === "rwak" || actionType === "rsak" || rangeVal > 15;
            const dmgParts = ((act?.damage as { parts?: Array<{ formula?: string; types?: string[] }> } | undefined)?.parts ?? []);
            const firstDmg = dmgParts[0];
            const enh = Number(itSys.enh ?? (act?.enh as { value?: unknown } | undefined)?.value ?? 0) || 0;
            const natPrimary = subType === "natural"
              ? ((act?.naturalAttack as { primary?: unknown } | undefined)?.primary !== false)
              : undefined;
            strikeItems.push({
              id: itId || String(it.name ?? "strike"),
              name: String(it.name ?? "Attack"),
              type: itType === "attack" ? "attack" : "weapon",
              equipped: true,
              ...(subType ? { subType } : {}),
              weaponSubtype: isRanged ? "ranged" : String(itSys.weaponSubtype ?? "1h"),
              ...(natPrimary !== undefined ? { naturalPrimary: natPrimary } : {}),
              ...(enh !== 0 ? { enh } : {}),
              ...(rangeVal > 15 ? { rangeIncrementFt: rangeVal } : {}),
              damageDice: String(firstDmg?.formula ?? "1d6"),
              damageTypes: Array.isArray(firstDmg?.types) && firstDmg.types.length > 0
                ? firstDmg.types.map(String)
                : ["untyped"],
            });
          }
        } else if (itType === "feat") {
          const subType = String(itSys.subType ?? "").toLowerCase();
          if (subType === "feat") {
            feats.push(String(it.name ?? "Feat"));
          } else {
            const rawCat = String(itSys.abilityType ?? "").toLowerCase();
            const category: NpcSpecialAbilityInput["category"] =
              rawCat === "ex" || rawCat === "su" || rawCat === "sp" ? rawCat : "umr";
            const summary = stripSimpleHtml((itSys.description as { value?: unknown } | undefined)?.value) || String(it.name ?? "Ability");
            const actionsArr = Array.isArray(itSys.actions) ? (itSys.actions as Array<Record<string, unknown>>) : [];
            const act = actionsArr[0];
            const saveObj = (act?.save ?? {}) as { type?: unknown; dc?: unknown };
            const saveTypeRaw = String(saveObj.type ?? "").toLowerCase();
            const saveType = saveTypeRaw === "fort" || saveTypeRaw === "ref" || saveTypeRaw === "will" ? saveTypeRaw : null;
            const saveDc = Number(saveObj.dc);
            const firstDmgFormula = ((act?.damage as { parts?: Array<{ formula?: string }> } | undefined)?.parts?.[0]?.formula) ?? null;
            specialAbilities.push({
              id: itId || String(it.name ?? "ability"),
              name: String(it.name ?? "Ability"),
              category,
              summary,
              ...(saveType ? { saveType } : {}),
              ...(Number.isFinite(saveDc) && saveDc > 0 ? { saveDc: Math.trunc(saveDc) } : {}),
              ...(firstDmgFormula ? { damageFormula: firstDmgFormula } : {}),
              ...(actionsArr.length > 0 ? { actionable: true } : {}),
            });
          }
        } else if (itType === "equipment" || itType === "consumable") {
          gear.push(String(it.name ?? "Item"));
        }
      }

      // Fallback legacy spellbook CL / concentration if no spellcasting item provided them
      const legacySpellbooks = (attrs.spells as { spellbooks?: Record<string, { cl?: { total?: unknown }; concentration?: { total?: unknown } }> } | undefined)?.spellbooks;
      const primaryBook = legacySpellbooks?.primary ?? (legacySpellbooks ? Object.values(legacySpellbooks)[0] : undefined);
      if (casterLevel === undefined && Number.isFinite(Number(primaryBook?.cl?.total))) {
        casterLevel = Math.trunc(Number(primaryBook?.cl?.total));
      }
      if (concentration === undefined && Number.isFinite(Number(primaryBook?.concentration?.total))) {
        concentration = Math.trunc(Number(primaryBook?.concentration?.total));
      }

      const tacticsRaw = (details.tactics ?? {}) as { beforeCombat?: unknown; duringCombat?: unknown; morale?: unknown };
      const tactics = {
        ...(typeof tacticsRaw.beforeCombat === "string" && tacticsRaw.beforeCombat.trim() ? { beforeCombat: tacticsRaw.beforeCombat.trim() } : {}),
        ...(typeof tacticsRaw.duringCombat === "string" && tacticsRaw.duringCombat.trim() ? { duringCombat: tacticsRaw.duringCombat.trim() } : {}),
        ...(typeof tacticsRaw.morale === "string" && tacticsRaw.morale.trim() ? { morale: tacticsRaw.morale.trim() } : {}),
      };
      const senses = extractNpcSensesList(traits);
      const languages = extractNpcLanguagesList(traits);
      const bio = stripSimpleHtml((details.biography as { value?: unknown } | undefined)?.value)
        || stripSimpleHtml((details.notes as { value?: unknown } | undefined)?.value);

      const adapted: PrepareNpcCompactContextInput["actor"] = {
        id: String(rawActor.id ?? "npc"),
        name: String(rawActor.name ?? "NPC"),
        img: typeof rawActor.img === "string" ? rawActor.img : null,
        cr: Number.isFinite(crTotal) ? crTotal : 1,
        alignment: typeof details.alignment === "string" ? details.alignment.toUpperCase() : undefined,
        size: sizeKey,
        creatureType: extractedDef.creatureTypes[0],
        subtypes: extractedDef.creatureSubtypes,
        hp: {
          current: Number(hpRaw.value ?? 0) || 0,
          max: Number(hpRaw.max ?? 1) || 1,
          ...(Number(hpRaw.temp ?? 0) > 0 ? { temp: Number(hpRaw.temp) } : {}),
        },
        ac: {
          normal: Number(acRaw.normal?.total ?? 10) || 10,
          touch: Number(acRaw.touch?.total ?? 10) || 10,
          flatFooted: Number(acRaw.flatFooted?.total ?? 10) || 10,
        },
        cmd: Number((attrs.cmd as { total?: unknown } | undefined)?.total ?? 10) || 10,
        cmb: Number((attrs.cmb as { total?: unknown } | undefined)?.total ?? 0) || 0,
        saves: {
          fort: Number(savesRaw.fort?.total ?? 0) || 0,
          ref: Number(savesRaw.ref?.total ?? 0) || 0,
          will: Number(savesRaw.will?.total ?? 0) || 0,
        },
        init: Number((attrs.init as { total?: unknown } | undefined)?.total ?? 0) || 0,
        ...(perceptionVal !== undefined ? { perception: perceptionVal } : {}),
        ...(senses.length > 0 ? { senses } : {}),
        bab: Number((attrs.bab as { total?: unknown } | undefined)?.total ?? 0) || 0,
        abilities,
        speeds: {
          ...(Number(movement.land?.total ?? 0) > 0 ? { land: Number(movement.land?.total) } : {}),
          ...(Number(movement.fly?.total ?? 0) > 0 ? { fly: Number(movement.fly?.total), flyManeuverability: String(movement.fly?.maneuverability ?? "average") } : {}),
          ...(Number(movement.swim?.total ?? 0) > 0 ? { swim: Number(movement.swim?.total) } : {}),
          ...(Number(movement.climb?.total ?? 0) > 0 ? { climb: Number(movement.climb?.total) } : {}),
          ...(Number(movement.burrow?.total ?? 0) > 0 ? { burrow: Number(movement.burrow?.total) } : {}),
        },
        reachFt: Number((traits.reach as { total?: { melee?: unknown } } | undefined)?.total?.melee ?? 5),
        sr: extractedDef.sr,
        dr: extractedDef.dr.map((d) => ({
          value: d.value,
          bypassLogic: d.bypassLogic,
          bypassTraits: d.bypassTraits,
        })),
        energyResistance: erObj,
        immunities: [...extractedDef.energyImmunity, ...extractedDef.conditionImmunity],
        vulnerabilities: extractedDef.energyVulnerability,
        hardness: extractedDef.hardness,
        ...(strikeItems.length > 0 ? { items: strikeItems } : {}),
        ...(casterLevel !== undefined ? { casterLevel } : {}),
        ...(concentration !== undefined ? { concentration } : {}),
        ...(spells.length > 0 ? { spells } : {}),
        ...(specialAbilities.length > 0 ? { specialAbilities } : {}),
        ...(Object.keys(tactics).length > 0 ? { tactics } : {}),
        skills,
        feats,
        gear,
        ...(languages.length > 0 ? { languages } : {}),
        ...(bio ? { bio } : {}),
      };
      const liveRuntime = globalThis as unknown as TacticalRuntimeLike;
      const tacticalAdvice = adviseLiveNpcTurn(liveRuntime, {
        actorId: adapted.id,
        overrideMode: this._tacticalOverrideMode,
        beliefMode: this._tacticalBeliefMode,
      });
      this._lastTacticalAdvice = tacticalAdvice;
      return prepareNpcCompactContext({ actor: adapted, tacticalAdvice }) as unknown as Record<string, unknown>;
    }
  };
}


/**
 * Register PF1e-Next Foundry v14 runtime hooks, enrichers, templates, and optional
 * sheets without breaking upstream `pf1` compatibility.
 */
export function registerPF1NextRuntime(
  adapter?: Partial<FoundryRuntimeAdapter>,
): PF1NextRuntimeRegistrationResult {
  const g = globalThis as Record<string, unknown>;
  // Dynamic getters so hooks registered during `Hooks.once("init")` always read live post-`ready`
  // Foundry globals (`canvas`, `game`, `ui`, `ChatMessage`, `fromUuidSync`) instead of `undefined`!
  const runtime: FoundryRuntimeAdapter = {
    systemId: adapter?.systemId ?? "pf1-next",
    get CONFIG() {
      return adapter?.CONFIG ?? (g.CONFIG as FoundryRuntimeAdapter["CONFIG"]);
    },
    get Hooks() {
      return adapter?.Hooks ?? (g.Hooks as FoundryRuntimeAdapter["Hooks"]);
    },
    get foundry() {
      return adapter?.foundry ?? (g.foundry as FoundryRuntimeAdapter["foundry"]);
    },
    get Actor() {
      return adapter?.Actor ?? g.Actor;
    },
    get ChatMessage() {
      return adapter?.ChatMessage ?? (g.ChatMessage as FoundryRuntimeAdapter["ChatMessage"]);
    },
    get Roll() {
      return adapter?.Roll ?? (g.Roll as FoundryRuntimeAdapter["Roll"]);
    },
    get fromUuid() {
      return adapter?.fromUuid ?? (g.fromUuid as FoundryRuntimeAdapter["fromUuid"]);
    },
    get fromUuidSync() {
      return adapter?.fromUuidSync ?? (g.fromUuidSync as FoundryRuntimeAdapter["fromUuidSync"]);
    },
    get game() {
      return adapter?.game ?? (g.game as FoundryRuntimeAdapter["game"]);
    },
    get ui() {
      return adapter?.ui ?? (g.ui as FoundryRuntimeAdapter["ui"]);
    },
    get canvas() {
      return adapter?.canvas ?? (g.canvas as FoundryRuntimeAdapter["canvas"]);
    },
  };

  // 1. Preload Handlebars templates when available
  const loadTemplates = runtime.foundry?.applications?.handlebars?.loadTemplates;
  if (typeof loadTemplates === "function") {
    void loadTemplates(PF1_NEXT_TEMPLATE_PATHS);
    void loadTemplates([MOVEMENT_AOO_CARD_TEMPLATE]);
  }

  // 2. Register PF1e-Next inline enrichers alongside upstream enrichers
  const enricherIds: string[] = [];
  if (Array.isArray(runtime.CONFIG?.TextEditor?.enrichers)) {
    const getGmPrivacyMode = (): boolean => isGmPrivacyEnforced(runtime);
    const entry = createPF1NextTextEnricher(getGmPrivacyMode, runtime);
    if (!runtime.CONFIG.TextEditor.enrichers.some((e) => e.id === entry.id)) {
      runtime.CONFIG.TextEditor.enrichers.unshift(entry);
    }
    enricherIds.push(entry.id);
  }

  // 3. Register optional PF1e-Next Summary Preview & Compact NPC Sheets (distinct from default Alt Character Sheet)
  let registeredCharacterSheet = false;
  let registeredNpcSheet = false;
  const sheetConfig = runtime.foundry?.applications?.apps?.DocumentSheetConfig;
  const characterSheetClass = createNextCharacterSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && characterSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, characterSheetClass, {
      types: ["character"],
      makeDefault: false,
      label: "PF1e-Next Read-Only Summary Card",
    });
    registeredCharacterSheet = true;
  }
  const npcSheetClass = createCompactNpcSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && npcSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, npcSheetClass, {
      types: ["npc"],
      makeDefault: false,
      label: "PF1e-Next Compact NPC Statblock",
    });
    registeredNpcSheet = true;
  }

  const bindSystemSocket = (): void => {
    const sock = runtime.game?.socket;
    if (!sock || typeof sock.on !== "function" || BOUND_SOCKETS.has(sock)) return;
    BOUND_SOCKETS.add(sock);
    const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
    sock.on(channel, (payload: unknown, senderId?: string) => {
      void handleSpellSaveSocketMessage(payload, senderId, runtime);
      void handleSpellSrSocketMessage(payload, senderId, runtime);
      void handleSpellAoECaptureSocketMessage(payload, senderId, runtime);
      handleSpellAoECaptureReplySocketMessage(payload, senderId);
      handleSpellActionReplySocketMessage(payload, senderId);
      void handleCombatTurnParkSocketMessage(payload, senderId, runtime as unknown as CombatTurnParkSocketRuntime);
      handleCombatTurnParkReplySocketMessage(payload, senderId);
    });
  };
  bindSystemSocket();

  // Register static tooltip definitions immediately (pure in-memory) so early sheets resolve `data-tt-ref`.
  registerDefaultTooltipDefinitions();

  const installFoundryTooltips = (): void => {
    installLazyPortalTooltips({
      includeAllDataTooltip: false,
      onFoundryTooltipDeactivate: () => {
        const tooltipMgr = (runtime.game as { tooltip?: { deactivate?: () => void } } | undefined)?.tooltip;
        try {
          tooltipMgr?.deactivate?.();
        } catch {
          // Ignore host tooltip errors during teardown or headless mocks
        }
      },
      localize: (text: string) => {
        const i18n = (
          runtime.game as {
            i18n?: { has?: (key: string) => boolean; localize?: (key: string) => string };
          } | undefined
        )?.i18n;
        if (!i18n || typeof i18n.localize !== "function") return text;
        try {
          if (typeof i18n.has === "function") {
            return i18n.has(text) ? i18n.localize(text) : text;
          }
          return i18n.localize(text);
        } catch {
          return text;
        }
      },
    });
  };
  if ((runtime.game as { ready?: boolean } | undefined)?.ready) {
    installFoundryTooltips();
  }

  // 4. Attach PF1e-Next cast/attack-time GM snapshot capture, per-viewer privacy hydration, & interactive chat-card delegation
  let registeredChatHook = false;
  if (typeof runtime.Hooks?.on === "function") {
    runtime.Hooks.on("ready", () => {
      bindSystemSocket();
      registerDefaultTooltipDefinitions();
      installFoundryTooltips();
      if (isActiveGmRuntime(runtime)) {
        void acquireGmWriterLease(runtime).then((lease) => {
          if (lease.acquired) {
            void migrateLegacyGmSnapshots(runtime);
            // Collect world + active-scene actors for idempotent legacy `auraManaged` cleanup (Master Spec v2.5 L2.6)
            const actorsToMigrate = new Set<unknown>();
            const worldActors = runtime.game?.actors as { contents?: unknown[]; [Symbol.iterator]?: () => Iterator<unknown> } | undefined;
            if (Array.isArray(worldActors?.contents)) {
              for (const a of worldActors.contents) if (a) actorsToMigrate.add(a);
            } else if (typeof worldActors?.[Symbol.iterator] === "function") {
              for (const a of worldActors as Iterable<unknown>) if (a) actorsToMigrate.add(a);
            }
            for (const tok of runtime.canvas?.tokens?.placeables ?? []) {
              if (tok?.actor) actorsToMigrate.add(tok.actor);
            }
            if (actorsToMigrate.size > 0) {
              void migrateLegacyAuraManagedEffects(actorsToMigrate, runtime);
            }
          } else if (lease.message) {
            runtime.ui?.notifications?.warn?.(lease.message);
          }
        });
      }
    });

    // Capture authoritative attack/spell-time GM snapshot immediately when ANY client creates a PF1e-Next card
    // (deferred cleanly if invoked re-entrantly while a lock is held per Master Spec v2.5 L8).
    runtime.Hooks.on("createChatMessage", (message: unknown) => {
      deferAfterLocks(() => {
        void captureGmAttackSnapshotOnCreate(message, runtime);
        void captureGmSpellSnapshotOnCreate(message, runtime);
        observeChatMessageForBeliefs(message, runtime as unknown as TacticalRuntimeLike);
      });
    });

    runtime.Hooks.on("renderChatMessageHTML", (message: unknown, html: unknown) => {
      const root = html as {
        addEventListener?: (ev: string, cb: (e: Event) => void) => void;
        dataset?: Record<string, string | undefined>;
        hidden?: boolean;
        style?: { display?: string };
      } | null;
      if (!root) return;

      // Hide GM-only whispered companion snapshot messages cleanly so they add zero visual chat clutter
      const rawFlags = (message as { flags?: Record<string, Record<string, unknown> | undefined> } | null)?.flags?.["pf1-next"];
      if (rawFlags?.type === "gm-snapshot") {
        root.hidden = true;
        if (root.style) root.style.display = "none";
        return;
      }

      if (typeof root.addEventListener !== "function") return;

      // Hydrate strike, spell & movement AoO cards dynamically for GM clients, prune unauthorized buttons, restore durable Applied ✓ state, & show pending hidden-write reconciliation strip if stranded
      if (rawFlags?.type === "movement-aoo" && runtime.game?.user?.isGM && rawFlags.movementAoo) {
        const moveState = rawFlags.movementAoo as MovementAooCardState;
        const liveDcs = resolveMovementLiveDcOverrides(moveState, runtime);
        const enrichedState: MovementAooCardState = {
          ...moveState,
          threats: moveState.threats.map((t) => ({
            ...t,
            authoritativeDc: liveDcs[t.enemyId] ?? t.authoritativeDc,
          })),
        };
        void renderMovementCardHtml(enrichedState, "gm", rawFlags.gmPrivacyMode !== false, runtime).then((gmHtml) => {
          const cardEl = (root as { querySelector?: (sel: string) => { outerHTML: string } | null })?.querySelector?.(".pf1-next-movement-card");
          if (cardEl) cardEl.outerHTML = gmHtml;
        });
      }
      void hydrateNextCardForViewer(message, root, runtime).then(() => {
        restoreAppliedChatButtons(root, message, runtime);
        renderPendingHiddenReconciliationStrip(root, message, runtime);
      });
      pruneUnauthorizedChatButtons(root, message, runtime);
      restoreAppliedChatButtons(root, message, runtime);
      renderPendingHiddenReconciliationStrip(root, message, runtime);

      if (root.dataset?.pf1NextBound === "true") return;
      if (root.dataset) root.dataset.pf1NextBound = "true";

      const SPELL_OR_ENRICHER_ACTIONS = new Set([
        "pf1-next-save",
        "pf1-next-roll-npc-saves",
        "pf1-next-apply-all-damage",
        "pf1-next-sr",
        "pf1-next-apply-effect",
        "pf1-next-effect",
        "pf1-next-template",
        "pf1-next-concentration",
        "pf1-next-check",
        "pf1-next-confused",
        "pf1-next-damage",
        "pf1-next-stop-bleed",
      ]);

      root.addEventListener("click", (event: Event) => {
        const target = event.target as {
          closest?: (sel: string) => {
            dataset?: Record<string, string | undefined>;
            disabled?: boolean;
            textContent?: string | null;
            classList?: { add?: (cls: string) => void };
            querySelector?: (sel: string) => { textContent?: string | null } | null;
          } | null;
        } | null;
        const btn = target?.closest?.("[data-action]");
        if (!btn?.dataset || btn.dataset.pf1Busy === "true" || btn.disabled) return;

        // Movement AoO & Acrobatics Tumble card buttons (Wave B)
        if (
          btn.dataset.action === "rollMovementAcrobatics"
          || btn.dataset.action === "rollMovementAoo"
          || btn.dataset.action === "dismissMovementAoo"
        ) {
          event.preventDefault();
          const moveAction = btn.dataset.action;
          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void handleMovementAooCardAction(
            moveAction,
            btn.dataset,
            message as MessageLikeRecord | null,
            runtime,
          ).catch((err) => {
            const msg = err instanceof Error ? err.message : "unexpected error";
            runtime.ui?.notifications?.error?.(`Movement AoO action failed: ${msg}`);
          }).finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
          return;
        }

        // Standardized Smart Rest & Turn-Tick Chat Card Undo buttons (Wave B)
        if (btn.dataset.action === "undoSmartRest" || btn.dataset.action === "undoTurnTick") {
          event.preventDefault();
          const undoKind = btn.dataset.action;
          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          const runUndo = undoKind === "undoSmartRest"
            ? handleUndoSmartRestAction(message as MessageLikeRecord | null, runtime, btn)
            : handleUndoTurnTickAction(message as MessageLikeRecord | null, btn.dataset, runtime, btn);
          void runUndo.then((res) => {
            if (!res.undone) btn.disabled = false;
          }).catch((err) => {
            btn.disabled = false;
            const msg = err instanceof Error ? err.message : "unexpected error";
            runtime.ui?.notifications?.error?.(`Undo failed: ${msg}`);
          }).finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
          });
          return;
        }

        // GM-only reconciliation buttons for stranded `"pending"` hidden-target receipts (Wave 5 follow-up)
        if (btn.dataset.action === "pf1-next-reconcile-hidden") {
          event.preventDefault();
          if (!runtime.game?.user?.isGM) {
            runtime.ui?.notifications?.warn?.("Only the active GM can reconcile pending hidden-target writes.");
            return;
          }
          const msgObj = message as { id?: string } | null;
          const clickedMsgId = typeof msgObj?.id === "string" && msgObj.id.length > 0 ? msgObj.id : null;
          const opId = typeof btn.dataset.opId === "string" ? btn.dataset.opId : "";
          const decision = btn.dataset.decision === "confirm-committed" ? "confirm-committed" : "authorize-retry";
          if (!clickedMsgId || !opId) return;

          const runReconcile = async (): Promise<void> => {
            const exec = await withExclusiveGmWriter(runtime, () =>
              withCardLock(clickedMsgId, async () => {
                const recOutcome = await reconcileHiddenOpReceipt(clickedMsgId, opId, decision, runtime);
                if (recOutcome.reconciled) {
                  runtime.ui?.notifications?.info?.(
                    decision === "confirm-committed"
                      ? "Confirmed hidden-target write as committed."
                      : "Cleared pending receipt — retry is now authorized.",
                  );
                } else {
                  runtime.ui?.notifications?.warn?.("Pending receipt was already resolved.");
                }
                renderPendingHiddenReconciliationStrip(root, message, runtime);
                restoreAppliedChatButtons(root, message, runtime);
              }),
            );
            if (!exec.executed) {
              runtime.ui?.notifications?.warn?.(exec.reason);
            }
          };

          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runReconcile().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
          return;
        }

        const basePayload = extractChatActionPayload(btn.dataset);
        if (!basePayload) return;

        if (SPELL_OR_ENRICHER_ACTIONS.has(basePayload.action)) {
          event.preventDefault();
          const msgObj = message as (MessageLikeRecord & {
            setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
          }) | null;
          const btnKey = buildChatButtonKey(btn.dataset);
          const spellPayload = attachTemplateWidth(basePayload, btn.dataset);
          const runSpellAction = async (): Promise<void> => {
            try {
              const res = await handlePF1NextSpellOrEnricherAction(spellPayload, msgObj, runtime);
              if (basePayload.action === "pf1-next-apply-all-damage" && res.applied) {
                if (res.fullyApplied !== false) {
                  markChatButtonApplied(btn);
                  if (msgObj && typeof msgObj.setFlag === "function") {
                    try {
                      const existingMap = (msgObj.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>;
                      await msgObj.setFlag("pf1-next", "appliedButtons", { ...existingMap, [btnKey]: true });
                    } catch {
                      // Non-fatal
                    }
                  }
                }
                if (res.undoEntries && res.undoEntries.length > 0 && res.undoActorsByUuid) {
                  mountInlineUndoButton(
                    root,
                    "spell-all",
                    {
                      buttonKey: btnKey,
                      appliedAt: Date.now(),
                      messageId: typeof msgObj?.id === "string" ? msgObj.id : null,
                      appliedOpIds: res.appliedOpIds ?? [],
                      entries: res.undoEntries,
                    },
                    res.undoActorsByUuid as ReadonlyMap<string, SnapshotCapableActor>,
                    runtime,
                    {
                      tooltipLabel: "Undo applied spell damage",
                      hiddenActorUuids: res.hiddenActorUuids,
                      buttonsToReset: [btn],
                      publicButtonKeysToClear: [btnKey, ...(res.appliedPublicButtonKeys ?? [])],
                      privateButtonKeysToClear: res.appliedPrivateButtonKeys ?? [],
                      message: msgObj as never,
                    },
                  );
                }
              }
              if (
                (basePayload.action === "pf1-next-apply-effect" || basePayload.action === "pf1-next-effect")
                && res.applied
                && res.createdEffectRefs
                && res.createdEffectRefs.length > 0
              ) {
                mountInlineEffectUndoButton(root, "effect", res.createdEffectRefs, runtime, {
                  buttonsToReset: [btn],
                });
              }
            } catch (err) {
              const notifyObj = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
              const msg = err instanceof Error ? err.message : "unexpected error";
              notifyObj?.error?.(`Spell card action failed: ${msg}`);
            }
          };
          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runSpellAction().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
          return;
        }

        if (
          basePayload.action === "applyAllHitsNext"
          && Array.isArray(basePayload.attackIndices)
          && basePayload.attackIndices.length > 0
        ) {
          event.preventDefault();
          const msgObj = message as {
            id?: string;
            timestamp?: number;
            speaker?: { actor?: string };
            flags?: Record<string, Record<string, unknown> | undefined>;
            update?: (data: Record<string, unknown>) => Promise<unknown>;
            setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
          } | null;
          const msgFlags = msgObj?.flags?.["pf1-next"];
          const clickedMsgId = typeof msgObj?.id === "string" && msgObj.id.length > 0 ? msgObj.id : null;
          const indices = basePayload.attackIndices;
          const rawInstancesByAttack = msgFlags?.rawDamageInstancesByAttack as
            | Record<string, readonly Record<string, unknown>[]>
            | undefined;

          // Synchronous preflight gate before locking/prompting (stale >=30s pending confirmed inside async runSequentialAll!)
          const pendingAtAll = Number(msgFlags?.ammoCommitPendingAt ?? 0);
          const canGmOverrideStalePendingAll = Boolean(runtime.game?.user?.isGM)
            && msgFlags?.ammoCommitPending === true
            && Number.isFinite(pendingAtAll)
            && pendingAtAll > 0
            && (Date.now() - pendingAtAll) >= 30_000;
          if (msgFlags?.ammoCommitFailed === true) {
            runtime.ui?.notifications?.warn?.("Cancelled: ammunition debit failed for this attack card.");
            return;
          }
          if (msgFlags?.ammoCommitPending === true && !canGmOverrideStalePendingAll) {
            runtime.ui?.notifications?.warn?.("Ammunition debit is still pending for this attack card.");
            return;
          }
          if (msgFlags?.type === "strike-attack" || msgFlags?.type === "spell-cast") {
            if (!runtime.game?.user?.isGM) {
              runtime.ui?.notifications?.warn?.("Ask the active GM to apply this card action.");
              return;
            }
            const hasLocalSnapshot = msgFlags.type === "strike-attack"
              ? findPersistedGmSnapshot(clickedMsgId, runtime)?.authoritative === true
              : Boolean(findPersistedGmSpellSnapshot(clickedMsgId, runtime));
            const eligibility = evaluateCardAutomationEligibility({
              messageFlags: msgFlags,
              hasLocalSnapshot,
              runtime,
            });
            if (!eligibility.allowed) {
              runtime.ui?.notifications?.warn?.(eligibility.reason ?? "Auto-apply is paused.");
              return;
            }
          }

          // Pin recipients ONCE before self-damage confirmation and partition visible vs hidden PER RECIPIENT!
          const preResolved = resolveTargetActors(basePayload.targetId, basePayload.targetUuid, runtime);
          if (preResolved.staleTarget) {
            runtime.ui?.notifications?.warn?.("Target token is no longer on the active scene. Target or select a token to apply manually.");
            return;
          }
          const resolvedSnapshots = preResolved.actors as SnapshotCapableActor[];
          if (resolvedSnapshots.length === 0) {
            runtime.ui?.notifications?.warn?.("Target or select a token before applying damage.");
            return;
          }
          const hiddenActorUuidsAll = resolveHiddenActorUuidsForTargets(
            resolvedSnapshots,
            preResolved.tokenRefsByActor,
            runtime,
            false,
            preResolved.hiddenActors,
          );
          const hasAnyHiddenAll = hiddenActorUuidsAll.size > 0;
          const allRecipientsHidden = hiddenActorUuidsAll.size === resolvedSnapshots.length;
          if (hasAnyHiddenAll && !isAutoHiddenTargetMutationAllowed(runtime)) {
            runtime.ui?.notifications?.warn?.("Automatic hidden-target mutation is disabled.");
            return;
          }

          const attackerUuid = typeof msgFlags?.attackerActorUuid === "string"
            ? msgFlags.attackerActorUuid
            : (msgObj?.speaker?.actor ? `Actor.${msgObj.speaker.actor}` : null);
          const resolvedRecipientUuidsAll = resolvedSnapshots.map((a) => String(a.uuid ?? (a.id ? `Actor.${a.id}` : "")));
          const recipientConfirmKeyAll = [...resolvedRecipientUuidsAll].sort().join(",");
          const selfGuard = evaluateSelfDamageGuard({
            cardHadExplicitTarget: Boolean(basePayload.targetId || basePayload.targetUuid || msgFlags?.targetTokenId),
            attackerActorUuid: attackerUuid,
            resolvedRecipientUuids: resolvedRecipientUuidsAll,
            mode: basePayload.applyMode ?? "damage",
            alreadyArmedSelfConfirm:
              btn.dataset.pf1SelfConfirm === "true"
              && btn.dataset.pf1SelfConfirmRecipients === recipientConfirmKeyAll,
          });
          if (selfGuard.requireConfirm) {
            btn.dataset.pf1SelfConfirm = "true";
            btn.dataset.pf1SelfConfirmRecipients = recipientConfirmKeyAll;
            (btn as unknown as { textContent?: string }).textContent = selfGuard.promptLabel ?? "Apply to self?";
            return;
          }
          delete btn.dataset.pf1SelfConfirm;
          delete btn.dataset.pf1SelfConfirmRecipients;

          const runSequentialAll = async (): Promise<void> => {
            // Confirm & clear durable stale pending ammo flag BEFORE acquiring locks (parity with single-row Apply!)
            const ammoGate = await checkAndConfirmAmmoCommitGate(msgObj, runtime);
            if (!ammoGate.allowed) return;

            const beforeByUuid = new Map<string, ActorHealthSnapshot>();
            const afterByUuid = new Map<string, ActorHealthSnapshot>();
            const actorsByUuid = new Map<string, SnapshotCapableActor>();
            const cardTimestamp = Number(msgObj?.timestamp ?? Date.now()) || Date.now();
            const collectedOpIds: string[] = [];
            const touchedButtons: unknown[] = [btn];
            const touchedButtonKeys: string[] = [buildChatButtonKey(btn.dataset ?? {})];
            let anyApplied = false;

            const publicBtnKeys: string[] = [];
            const privateBtnKeys: string[] = [];
            const executeAll = async (cardLockCtx?: LockContext): Promise<void> => {
              // Recheck live ammunition debit state INSIDE card lock before applying!
              const liveFlagsAll = msgObj?.flags?.["pf1-next"];
              if (liveFlagsAll?.ammoCommitFailed === true) {
                runtime.ui?.notifications?.warn?.("Cancelled: ammunition debit failed for this attack card.");
                return;
              }
              if (liveFlagsAll?.ammoCommitPending === true) {
                runtime.ui?.notifications?.warn?.("Ammunition debit is still pending for this attack card.");
                return;
              }
              // Acquire sorted actor locks INSIDE card lock (threading `parent: cardLockCtx` for browser lock safety!)
              await withOrderedLocks({ actorKeys: resolvedSnapshots.map((a) => getActorLockKey(a)), parent: cardLockCtx ?? null }, async () => {
                for (const a of resolvedSnapshots) {
                  const snap = readActorHealthSnapshot(a);
                  beforeByUuid.set(snap.actorUuid, snap);
                  actorsByUuid.set(snap.actorUuid, a);
                }
                const resSourceAll =
                  (msgFlags?.resolution && typeof msgFlags.resolution === "object"
                    ? (msgFlags.resolution as FullAttackResolutionResult)
                    : null)
                  ?? (runtime.game?.user?.isGM ? findPersistedGmSnapshot(clickedMsgId, runtime)?.resolution ?? null : null);
                for (const idx of indices) {
                  const rowBtn = (root as { querySelector?: (sel: string) => { dataset?: Record<string, string | undefined> } | null })
                    ?.querySelector?.(`[data-action="applyDamageNext"][data-attack-index="${idx}"][data-ratio="1"]`);
                  const rowVal = rowBtn?.dataset?.value !== undefined ? Number(rowBtn.dataset.value) : null;
                  const rowRawInst = rawInstancesByAttack?.[String(idx)];
                  const rowRawTotal = Array.isArray(rowRawInst)
                    ? rowRawInst.reduce((sum, inst) => sum + Math.max(0, Number(inst?.amount ?? inst?.value ?? 0)), 0)
                    : null;
                  const rowPreMit = rowBtn?.dataset?.preMitigated === "true";
                  const rawHitParts = mapRawHitPartsForLivePools(rowRawInst);
                  const atkAll = Array.isArray(resSourceAll?.attacks)
                    ? (resSourceAll.attacks.find((a) => a.index === idx) ?? resSourceAll.attacks[idx])
                    : undefined;
                  const rowNonlethalDamage = rowPreMit && atkAll
                    ? Math.max(0, Math.floor(Number(atkAll.damage?.nonlethalDamage ?? 0) + Number(atkAll.manyshotSecondaryDamage?.nonlethalDamage ?? 0)))
                    : 0;
                  const rowPreMitParts = rowPreMit && atkAll
                    ? [
                        ...(atkAll.damage?.auditLines ?? []),
                        ...(atkAll.manyshotSecondaryDamage?.auditLines ?? []),
                      ]
                        .filter((l) => l.finalAmount > 0)
                        .map((l) => ({
                          damageType: l.damageType,
                          finalAmount: l.finalAmount,
                          ...(l.nonlethal ? { nonlethal: true } : {}),
                        }))
                    : [];
                  const rowRegenSup = rowPreMit && atkAll
                    ? Boolean(
                        atkAll.damage?.defenseAudit?.regenerationSuppressed
                        || atkAll.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressed,
                      )
                    : undefined;
                  const rowRegenSupBy = rowPreMit && atkAll
                    ? [...new Set([
                        ...(atkAll.damage?.defenseAudit?.regenerationSuppressedBy ?? []),
                        ...(atkAll.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressedBy ?? []),
                      ])]
                    : [];
                  const hitPayload: ChatActionPayload = {
                    ...basePayload,
                    action: "applyDamageNext",
                    attackIndex: idx,
                    value: !rowPreMit && rowRawTotal !== null && rowRawTotal > 0 ? rowRawTotal : (rowVal ?? 0),
                    pinnedActors: resolvedSnapshots,
                    _locksHeld: true,
                    hiddenActorUuids: hiddenActorUuidsAll,
                    ...(allRecipientsHidden ? { isHiddenOrSecret: true } : {}),
                    ...(clickedMsgId ? { messageId: clickedMsgId, cardTimestamp } : {}),
                    ...(rawHitParts && rawHitParts.length > 0 ? { rawHitParts } : {}),
                    ...(rowNonlethalDamage > 0 ? { nonlethalDamage: rowNonlethalDamage } : {}),
                    ...(!rowPreMit && Array.isArray(rowRawInst) && rowRawInst.length > 0
                      ? { damageInstances: rowRawInst, resolveDefenses: true }
                      : {
                          ...(rowPreMitParts.length > 0 ? { preMitigatedParts: rowPreMitParts } : {}),
                          ...(typeof rowRegenSup === "boolean" ? { regenerationSuppressed: rowRegenSup } : {}),
                          ...(rowRegenSupBy.length > 0 ? { regenerationSuppressedBy: rowRegenSupBy } : {}),
                        }),
                  };
                  const outcome = await handlePF1NextChatAction(hitPayload, runtime);
                  if (outcome.applied || (outcome.mitigatedZeroCount ?? 0) > 0) {
                    anyApplied = true;
                    if (Array.isArray(outcome.appliedOpIds)) {
                      collectedOpIds.push(...outcome.appliedOpIds);
                    }
                    if (rowBtn) {
                      markChatButtonApplied(rowBtn as never);
                      touchedButtons.push(rowBtn);
                      touchedButtonKeys.push(buildChatButtonKey(rowBtn.dataset ?? {}));
                    }
                  }
                }
                // Capture AFTER snapshots strictly INSIDE the exact same actor locks!
                for (const [uuid, a] of actorsByUuid) {
                  afterByUuid.set(uuid, readActorHealthSnapshot(a));
                }
              });
              // Persist appliedButtons INSIDE card lock (re-reading live flags to prevent lost-update races!)
              if (anyApplied) {
                if (hasAnyHiddenAll) {
                  privateBtnKeys.push(...touchedButtonKeys);
                  const privMap: Record<string, boolean> = {};
                  for (const k of touchedButtonKeys) privMap[k] = true;
                  await recordPrivateAppliedButtons(clickedMsgId, privMap, runtime);
                } else if (msgObj && typeof msgObj.setFlag === "function") {
                  publicBtnKeys.push(...touchedButtonKeys);
                  try {
                    const prevMap = (msgObj.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>;
                    const nextMap: Record<string, boolean> = { ...prevMap };
                    for (const k of touchedButtonKeys) nextMap[k] = true;
                    await msgObj.setFlag("pf1-next", "appliedButtons", nextMap);
                  } catch {
                    // Non-author players still retain DOM applied markers
                  }
                }
              }
            };
            const invokeAll = (): Promise<void> =>
              clickedMsgId ? withCardLock(clickedMsgId, executeAll) : executeAll();
            if (runtime.game?.user?.isGM && msgFlags?.type === "strike-attack") {
              const exec = await withExclusiveGmWriter(runtime, invokeAll);
              if (!exec.executed) {
                runtime.ui?.notifications?.warn?.(exec.reason);
                return;
              }
            } else {
              await invokeAll();
            }
            if (anyApplied) {
              markChatButtonApplied(btn);
              const entries = Array.from(actorsByUuid.entries()).map(([uuid, a]) => ({
                actorUuid: uuid,
                before: beforeByUuid.get(uuid)!,
                after: afterByUuid.get(uuid) ?? readActorHealthSnapshot(a),
              }));
              mountInlineUndoButton(
                root,
                "all",
                {
                  buttonKey: buildChatButtonKey(btn.dataset ?? {}),
                  appliedAt: Date.now(),
                  messageId: clickedMsgId,
                  appliedOpIds: collectedOpIds,
                  entries,
                },
                actorsByUuid,
                runtime,
                {
                  isHiddenTarget: allRecipientsHidden,
                  hiddenActorUuids: hiddenActorUuidsAll,
                  buttonsToReset: touchedButtons,
                  publicButtonKeysToClear: publicBtnKeys,
                  privateButtonKeysToClear: privateBtnKeys,
                  message: msgObj as never,
                },
              );
            }
          };

          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runSequentialAll().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
          return;
        }

        if (
          basePayload.action === "applyDamageNext" ||
          basePayload.action === "applyConditionNext" ||
          basePayload.action === "pf1-next-apply-damage" ||
          basePayload.action === "pf1-next-apply-target-damage"
        ) {
          event.preventDefault();
          const msgObj = message as {
            id?: string;
            flags?: Record<string, Record<string, unknown> | undefined>;
            update?: (data: Record<string, unknown>) => Promise<unknown>;
            setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
          } | null;
          const msgFlags = msgObj?.flags?.["pf1-next"];
          const pendingAt = Number(msgFlags?.ammoCommitPendingAt ?? 0);
          const canGmOverrideStalePending = Boolean(runtime.game?.user?.isGM)
            && msgFlags?.ammoCommitPending === true
            && Number.isFinite(pendingAt)
            && pendingAt > 0
            && (Date.now() - pendingAt) >= 30_000;
          if (msgFlags?.ammoCommitPending === true && !canGmOverrideStalePending) {
            runtime.ui?.notifications?.warn?.("Ammunition debit is still completing — wait a moment and try again.");
            return;
          }
          if (msgFlags?.ammoCommitFailed === true) {
            runtime.ui?.notifications?.warn?.("Attack was cancelled because ammunition debit failed.");
            return;
          }
          const clickedMsgIdForGate = typeof msgObj?.id === "string" && msgObj.id.length > 0 ? msgObj.id : null;
          if (
            runtime.game?.user?.isGM
            && (msgFlags?.type === "strike-attack" || msgFlags?.type === "spell-cast")
          ) {
            const hasLocalSnap = msgFlags.type === "strike-attack"
              ? findPersistedGmSnapshot(clickedMsgIdForGate, runtime)?.authoritative === true
              : Boolean(findPersistedGmSpellSnapshot(clickedMsgIdForGate, runtime));
            const eligibility = evaluateCardAutomationEligibility({
              messageFlags: msgFlags,
              hasLocalSnapshot: hasLocalSnap,
              runtime,
            });
            if (!eligibility.allowed) {
              runtime.ui?.notifications?.warn?.(eligibility.reason ?? "Auto-apply is paused for this card.");
              return;
            }
          }
          const rawInstancesByAttack = msgFlags?.rawDamageInstancesByAttack as
            | Record<string, readonly Record<string, unknown>[]>
            | undefined;
          const damageOnlyInstances = Array.isArray(msgFlags?.damageInstances)
            ? (msgFlags.damageInstances as readonly Record<string, unknown>[])
            : undefined;
          const spellRawInstances = Array.isArray(msgFlags?.rawDamageParts)
            ? (msgFlags.rawDamageParts as readonly Record<string, unknown>[])
            : undefined;
          let typedInstances =
            damageOnlyInstances
            ?? (basePayload.attackIndex !== null ? rawInstancesByAttack?.[String(basePayload.attackIndex)] : undefined)
            ?? spellRawInstances;

          // Aggregate all hit instances for Clustered Shots buttons (preferring explicit `clustered` key)
          if (!typedInstances && btn.dataset.clustered === "true" && rawInstancesByAttack) {
            if (Array.isArray(rawInstancesByAttack.clustered) && rawInstancesByAttack.clustered.length > 0) {
              typedInstances = rawInstancesByAttack.clustered;
            } else {
              const aggregated: Record<string, unknown>[] = [];
              for (const list of Object.values(rawInstancesByAttack)) {
                if (Array.isArray(list)) aggregated.push(...list);
              }
              if (aggregated.length > 0) typedInstances = aggregated;
            }
          }

          // CRITICAL DEFENSE INTEGRITY: Only skip re-running target DR/ER on a same-target ratio-1 button
          // when the rendered button actually holds PRE-MITIGATED damage (`data-pre-mitigated="true"`, or
          // viewer is GM / gmPrivacyMode === false). Under gmPrivacyMode: true, a player's own PC card holds
          // RAW damage (`data-pre-mitigated="false"`), so Apply MUST run raw typedInstances through ActorPF#applyDamage!
          const buttonHoldsPreMitigatedDamage =
            btn.dataset.preMitigated === "true"
            || (
              btn.dataset.preMitigated === undefined
              && (Boolean(runtime.game?.user?.isGM) || msgFlags?.gmPrivacyMode === false)
            );
          const sameTargetAlreadyMitigated =
            (
              msgFlags?.type === "strike-attack"
              && buttonHoldsPreMitigatedDamage
              && Boolean(msgFlags?.targetTokenId)
              && !msgFlags?.outOfReach
              && basePayload.ratio === 1
              && (!basePayload.targetId || basePayload.targetId === String(msgFlags.targetTokenId))
            )
            || (
              msgFlags?.type === "spell-cast"
              && basePayload.action === "pf1-next-apply-target-damage"
              && btn.dataset.preMitigated === "true"
              && basePayload.ratio === 1
            );

          const useTypedDefenses = Boolean(typedInstances && typedInstances.length > 0 && !sameTargetAlreadyMitigated);
          const rawInstancesTotal = useTypedDefenses && typedInstances
            ? typedInstances.reduce((sum, inst) => sum + Math.max(0, Number(inst?.amount ?? inst?.value ?? 0)), 0)
            : null;

          // When the GM clicks Apply on a pre-mitigated strike OR spell card, forward finite DR/ER pool updates,
          // positive resolved damage parts (with nonlethal & traits), AND canonical regeneration suppression!
          let preMitigatedDrPoolUpdates: readonly Record<string, unknown>[] | undefined;
          let preMitigatedParts: ChatActionPayload["preMitigatedParts"];
          let preMitigatedRegenSuppressed: boolean | undefined;
          let preMitigatedRegenSuppressedBy: readonly string[] | undefined;
          let preMitigatedNonlethalDamage = 0;
          let targetOutcomeIsHiddenOrSecret = false;
          const clickedMsgId = typeof msgObj?.id === "string" && msgObj.id.length > 0 ? msgObj.id : null;
          if (sameTargetAlreadyMitigated && msgFlags?.type === "strike-attack" && basePayload.action !== "applyConditionNext") {
            const resSource =
              (msgFlags?.resolution && typeof msgFlags.resolution === "object"
                ? (msgFlags.resolution as FullAttackResolutionResult)
                : null)
              ?? (runtime.game?.user?.isGM ? findPersistedGmSnapshot(clickedMsgId, runtime)?.resolution ?? null : null);
            if (resSource) {
              let updates: readonly { readonly kind?: string; readonly absorbed?: number }[] = [];
              const collectedParts: Array<{ damageType: string; finalAmount: number; nonlethal?: boolean }> = [];
              const regenBySet = new Set<string>();
              let anyRegenSup: boolean | undefined;
              if (btn.dataset.clustered === "true" && resSource.clusteredDamage) {
                updates = resSource.clusteredDamage.poolUpdates ?? [];
                preMitigatedNonlethalDamage = Math.max(0, Math.floor(Number(resSource.clusteredDamage.nonlethalDamage ?? 0)));
                anyRegenSup = Boolean(resSource.clusteredDamage.defenseAudit?.regenerationSuppressed);
                for (const b of resSource.clusteredDamage.defenseAudit?.regenerationSuppressedBy ?? []) regenBySet.add(b);
                for (const l of resSource.clusteredDamage.auditLines ?? []) {
                  if (l.finalAmount > 0) {
                    collectedParts.push({
                      damageType: l.damageType,
                      finalAmount: l.finalAmount,
                      ...(l.nonlethal ? { nonlethal: true } : {}),
                    });
                  }
                }
              } else if (basePayload.attackIndex !== null) {
                const atk = resSource.attacks.find((a) => a.index === basePayload.attackIndex)
                  ?? resSource.attacks[basePayload.attackIndex];
                if (atk) {
                  updates = [
                    ...(atk.damage?.poolUpdates ?? []),
                    ...(atk.manyshotSecondaryDamage?.poolUpdates ?? []),
                  ];
                  preMitigatedNonlethalDamage = Math.max(
                    0,
                    Math.floor(Number(atk.damage?.nonlethalDamage ?? 0) + Number(atk.manyshotSecondaryDamage?.nonlethalDamage ?? 0)),
                  );
                  if (atk.damage?.defenseAudit || atk.manyshotSecondaryDamage?.defenseAudit) {
                    anyRegenSup = Boolean(
                      atk.damage?.defenseAudit?.regenerationSuppressed
                      || atk.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressed,
                    );
                    for (const b of atk.damage?.defenseAudit?.regenerationSuppressedBy ?? []) regenBySet.add(b);
                    for (const b of atk.manyshotSecondaryDamage?.defenseAudit?.regenerationSuppressedBy ?? []) regenBySet.add(b);
                  }
                  for (const l of [...(atk.damage?.auditLines ?? []), ...(atk.manyshotSecondaryDamage?.auditLines ?? [])]) {
                    if (l.finalAmount > 0) {
                      collectedParts.push({
                        damageType: l.damageType,
                        finalAmount: l.finalAmount,
                        ...(l.nonlethal ? { nonlethal: true } : {}),
                      });
                    }
                  }
                }
              }
              const finitePoolUpdates = updates.filter(
                (u) => (u?.kind === "dr" || u?.kind === "energy-resistance") && Number(u.absorbed ?? 0) > 0,
              );
              if (finitePoolUpdates.length > 0) {
                preMitigatedDrPoolUpdates = finitePoolUpdates as unknown as readonly Record<string, unknown>[];
              }
              if (collectedParts.length > 0) {
                preMitigatedParts = collectedParts;
              }
              if (typeof anyRegenSup === "boolean") {
                preMitigatedRegenSuppressed = anyRegenSup;
                if (regenBySet.size > 0) preMitigatedRegenSuppressedBy = [...regenBySet];
              }
            }
          } else if (
            msgFlags?.type === "spell-cast"
            && (basePayload.action === "pf1-next-apply-target-damage" || basePayload.action === "applyConditionNext")
          ) {
            const spellRes =
              (runtime.game?.user?.isGM ? findPersistedGmSpellSnapshot(clickedMsgId, runtime) : null)
              ?? (msgFlags?.resolution && typeof msgFlags.resolution === "object"
                ? (msgFlags.resolution as SpellCastResolution)
                : null);
            const matchedOutcome = spellRes?.outcomes.find(
              (o) =>
                (basePayload.targetId && o.targetId === basePayload.targetId)
                || (basePayload.targetUuid && o.targetUuid === basePayload.targetUuid),
            );
            if (matchedOutcome) {
              targetOutcomeIsHiddenOrSecret = Boolean(matchedOutcome.hidden || matchedOutcome.disposition === "secret");
              if (basePayload.action === "pf1-next-apply-target-damage" && sameTargetAlreadyMitigated) {
                const finitePoolUpdates = (matchedOutcome.damage?.poolUpdates ?? [])
                  .filter((u) => (u.kind === "dr" || u.kind === "energy-resistance") && Number(u.absorbed ?? 0) > 0);
                if (finitePoolUpdates.length > 0) {
                  preMitigatedDrPoolUpdates = finitePoolUpdates as unknown as readonly Record<string, unknown>[];
                }
                const spellDescriptors = (spellRes?.spellContext?.descriptors ?? []).filter(Boolean);
                const parts = (matchedOutcome.damage?.partBreakdowns ?? [])
                  .filter((p) => p.finalDamage > 0)
                  .map((p) => ({
                    damageType: p.damageType,
                    finalAmount: p.finalDamage,
                    ...(spellDescriptors.length > 0 ? { traits: spellDescriptors } : {}),
                  }));
                if (parts.length > 0) {
                  preMitigatedParts = parts;
                }
                if (typeof matchedOutcome.damage?.regenerationSuppressed === "boolean") {
                  preMitigatedRegenSuppressed = matchedOutcome.damage.regenerationSuppressed;
                  if (matchedOutcome.damage.regenerationSuppressedBy?.length) {
                    preMitigatedRegenSuppressedBy = matchedOutcome.damage.regenerationSuppressedBy;
                  }
                }
              }
            }
          }

          // Resolve per-recipient hidden visibility up-front for BOTH strike and spell single-row actions!
          const initialResolvedRow = resolveTargetActors(basePayload.targetId, basePayload.targetUuid, runtime);
          const initialHiddenUuidsRow = resolveHiddenActorUuidsForTargets(
            initialResolvedRow.actors as SnapshotCapableActor[],
            initialResolvedRow.tokenRefsByActor,
            runtime,
            targetOutcomeIsHiddenOrSecret,
            initialResolvedRow.hiddenActors,
          );
          const initialHasHiddenRow = targetOutcomeIsHiddenOrSecret || initialHiddenUuidsRow.size > 0;
          const initialAllHiddenRow = initialResolvedRow.actors.length > 0
            ? initialHiddenUuidsRow.size === initialResolvedRow.actors.length
            : targetOutcomeIsHiddenOrSecret;

          const cardTimestamp = Number((msgObj as { timestamp?: number } | null)?.timestamp ?? Date.now()) || Date.now();
          const rawHitPartsForLiveDr = mapRawHitPartsForLivePools(typedInstances);
          const payload: ChatActionPayload = {
            ...basePayload,
            ...(msgFlags?.type === "spell-cast" ? { isSpellOrSupernatural: true } : {}),
            ...(initialHiddenUuidsRow.size > 0 ? { hiddenActorUuids: initialHiddenUuidsRow } : {}),
            ...(clickedMsgId ? { messageId: clickedMsgId, cardTimestamp, isHiddenOrSecret: initialAllHiddenRow } : {}),
            ...(rawHitPartsForLiveDr && rawHitPartsForLiveDr.length > 0 ? { rawHitParts: rawHitPartsForLiveDr } : {}),
            ...(preMitigatedNonlethalDamage > 0 ? { nonlethalDamage: preMitigatedNonlethalDamage } : {}),
            ...(useTypedDefenses && typedInstances
              ? {
                  value: rawInstancesTotal !== null && rawInstancesTotal > 0 ? rawInstancesTotal : basePayload.value,
                  damageInstances: typedInstances,
                  resolveDefenses: true,
                }
              : {
                  ...(preMitigatedDrPoolUpdates ? { drPoolUpdates: preMitigatedDrPoolUpdates } : {}),
                  ...(preMitigatedParts ? { preMitigatedParts } : {}),
                  ...(typeof preMitigatedRegenSuppressed === "boolean"
                    ? { regenerationSuppressed: preMitigatedRegenSuppressed }
                    : {}),
                  ...(preMitigatedRegenSuppressedBy ? { regenerationSuppressedBy: preMitigatedRegenSuppressedBy } : {}),
                }),
          };

          const btnKey = buildChatButtonKey(btn.dataset);
          let rowHadHiddenTarget = initialHasHiddenRow;
          const runAction = async (): Promise<void> => {
            // Release/avoid holding ANY locks during UI confirmation prompts (Master Spec v2.5 L8)!
            const ammoGate = await checkAndConfirmAmmoCommitGate(msgObj, runtime);
            if (!ammoGate.allowed) return;
            const confirmFn =
              runtime.foundry?.applications?.api?.DialogV2?.confirm
              ?? (globalThis as { foundry?: { applications?: { api?: { DialogV2?: { confirm?: (o: Record<string, unknown>) => Promise<boolean> } } } } }).foundry?.applications?.api?.DialogV2?.confirm;
            const existingPublicApplied = (msgFlags?.appliedButtons ?? {}) as Record<string, boolean>;
            const existingPrivateApplied = runtime.game?.user?.isGM ? readPrivateAppliedButtons(clickedMsgId, runtime) : {};
            // Block blind reapplication if ANY hidden-target receipt for this card + semantic action + target is still `"pending"` reconciliation!
            if (initialHasHiddenRow && clickedMsgId && runtime.game?.user?.isGM) {
              const hiddenReceipts = readHiddenOpReceipts(clickedMsgId, runtime);
              const semanticKind = basePayload.action === "applyConditionNext" ? "apply-condition" : "apply-damage";
              const targetHint = basePayload.targetUuid || basePayload.targetId || "";
              const hasPending = Object.entries(hiddenReceipts).some(([opKey, rec]) => {
                if (rec?.state !== "pending") return false;
                if (!opKey.includes(`|${semanticKind}|`)) return false;
                if (basePayload.action === "applyConditionNext" && basePayload.conditionId && !opKey.includes(`|${basePayload.conditionId}`)) {
                  return false;
                }
                if (targetHint && opKey.includes(targetHint)) return true;
                return !targetHint || opKey.startsWith(`${clickedMsgId}|${semanticKind}|`);
              });
              if (hasPending) {
                runtime.ui?.notifications?.warn?.(
                  "A hidden-target write on this card is pending reconciliation. Use Confirm Committed or Authorize Retry on the card first.",
                );
                renderPendingHiddenReconciliationStrip(root, message, runtime);
                return;
              }
            }
            const alreadyApplied =
              btn.dataset?.pf1Applied === "true"
              || Boolean(existingPublicApplied[btnKey])
              || Boolean(existingPrivateApplied[btnKey]);
            let userConfirmedReapply = false;
            if (alreadyApplied) {
              if (typeof confirmFn === "function") {
                const again = await confirmFn({
                  window: { title: "Apply Again?" },
                  content: "<p>This chat card action was already applied. Apply it again?</p>",
                });
                if (!again) return;
                userConfirmedReapply = true;
              }
            }

            // Preserve `messageId` and canonical opId family on confirmed reapplication via unique `reapplyNonce`
            // so hidden-target reapplications STILL create durable `"pending"` -> `"committed"` receipts!
            const reapplyNonce = userConfirmedReapply
              ? (runtime.foundry?.utils?.randomID?.(8) ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
              : null;
            const effectivePayload: ChatActionPayload = userConfirmedReapply
              ? { ...payload, reapplyNonce }
              : payload;

            const executeRowAction = async (cardLockCtx?: LockContext): Promise<void> => {
              // Recheck live ammunition debit state INSIDE card lock before applying!
              const liveFlagsRow = msgObj?.flags?.["pf1-next"];
              if (liveFlagsRow?.ammoCommitFailed === true) {
                runtime.ui?.notifications?.warn?.("Attack was cancelled because ammunition debit failed.");
                return;
              }
              if (liveFlagsRow?.ammoCommitPending === true) {
                runtime.ui?.notifications?.warn?.("Ammunition debit is still completing — wait a moment and try again.");
                return;
              }
              if (msgFlags?.type === "strike-attack" || msgFlags?.type === "spell-cast") {
                if (!runtime.game?.user?.isGM) {
                  runtime.ui?.notifications?.warn?.("Ask the active GM to apply this card action.");
                  return;
                }

                const hasLocalSnapshot = msgFlags.type === "strike-attack"
                  ? findPersistedGmSnapshot(clickedMsgId, runtime)?.authoritative === true
                  : Boolean(findPersistedGmSpellSnapshot(clickedMsgId, runtime));
                const eligibility = evaluateCardAutomationEligibility({
                  messageFlags: msgObj?.flags?.["pf1-next"],
                  hasLocalSnapshot,
                  runtime,
                });
                if (!eligibility.allowed) {
                  runtime.ui?.notifications?.warn?.(eligibility.reason ?? "Auto-apply is paused.");
                  return;
                }
              }

              const isDamageAction =
                effectivePayload.action === "applyDamageNext"
                || effectivePayload.action === "pf1-next-apply-damage"
                || effectivePayload.action === "pf1-next-apply-target-damage";
              const resolvedRow = resolveTargetActors(effectivePayload.targetId, effectivePayload.targetUuid, runtime);
              const preTargets = resolvedRow.actors as SnapshotCapableActor[];
              const hiddenActorUuidsRow = resolveHiddenActorUuidsForTargets(
                preTargets,
                resolvedRow.tokenRefsByActor,
                runtime,
                targetOutcomeIsHiddenOrSecret,
                resolvedRow.hiddenActors,
              );
              const hasAnyHiddenRow = targetOutcomeIsHiddenOrSecret || hiddenActorUuidsRow.size > 0;
              const allHiddenRow = preTargets.length > 0
                ? hiddenActorUuidsRow.size === preTargets.length
                : targetOutcomeIsHiddenOrSecret;
              if (hasAnyHiddenRow) rowHadHiddenTarget = true;

              if (hasAnyHiddenRow && !isAutoHiddenTargetMutationAllowed(runtime)) {
                runtime.ui?.notifications?.warn?.("Automatic hidden-target mutation is disabled.");
                return;
              }

              const rowActionPayload: ChatActionPayload = {
                ...effectivePayload,
                ...(hiddenActorUuidsRow.size > 0 ? { hiddenActorUuids: hiddenActorUuidsRow } : {}),
                ...(clickedMsgId ? { isHiddenOrSecret: allHiddenRow } : {}),
              };

              if (isDamageAction) {
                const speakerActorId = (msgObj as { speaker?: { actor?: string } } | null)?.speaker?.actor;
                const attackerUuid = typeof msgFlags?.attackerActorUuid === "string"
                  ? msgFlags.attackerActorUuid
                  : (speakerActorId ? `Actor.${speakerActorId}` : null);
                const recipientUuidsRow = preTargets.map((a) => String(a.uuid ?? (a.id ? `Actor.${a.id}` : "")));
                const recipientConfirmKeyRow = [...recipientUuidsRow].sort().join(",");
                const selfGuard = evaluateSelfDamageGuard({
                  cardHadExplicitTarget: Boolean(effectivePayload.targetId || effectivePayload.targetUuid || msgFlags?.targetTokenId),
                  attackerActorUuid: attackerUuid,
                  resolvedRecipientUuids: recipientUuidsRow,
                  mode: effectivePayload.applyMode ?? "damage",
                  alreadyArmedSelfConfirm:
                    btn.dataset?.pf1SelfConfirm === "true"
                    && btn.dataset?.pf1SelfConfirmRecipients === recipientConfirmKeyRow,
                });
                if (selfGuard.requireConfirm) {
                  if (btn.dataset) {
                    btn.dataset.pf1SelfConfirm = "true";
                    btn.dataset.pf1SelfConfirmRecipients = recipientConfirmKeyRow;
                  }
                  (btn as unknown as { textContent?: string }).textContent = selfGuard.promptLabel ?? "Apply to self?";
                  return;
                }
                if (btn.dataset) {
                  delete btn.dataset.pf1SelfConfirm;
                  delete btn.dataset.pf1SelfConfirmRecipients;
                }
              }
              const beforeSnaps = new Map<string, ActorHealthSnapshot>();
              const afterSnaps = new Map<string, ActorHealthSnapshot>();
              const actorsByUuid = new Map<string, SnapshotCapableActor>();
              const preConditionAbsentActors: ConditionCapableActor[] = [];
              if (effectivePayload.action === "applyConditionNext" && effectivePayload.conditionId) {
                for (const a of preTargets) {
                  const condActor = a as unknown as ConditionCapableActor;
                  if (!actorHasConditionStatus(condActor, effectivePayload.conditionId)) {
                    preConditionAbsentActors.push(condActor);
                  }
                }
              }
              let res: ChatActionOutcome;
              if (isDamageAction && preTargets.length > 0) {
                // Capture BEFORE + execute write + capture AFTER strictly INSIDE the exact same actor locks (threading `parent: cardLockCtx`)!
                res = await withOrderedLocks(
                  { actorKeys: preTargets.map((a) => getActorLockKey(a)), parent: cardLockCtx ?? null },
                  async () => {
                    for (const a of preTargets) {
                      const snap = readActorHealthSnapshot(a);
                      beforeSnaps.set(snap.actorUuid, snap);
                      actorsByUuid.set(snap.actorUuid, a);
                    }
                    const out = await handlePF1NextChatAction(
                      { ...rowActionPayload, pinnedActors: preTargets, _locksHeld: true },
                      runtime,
                    );
                    for (const [uuid, a] of actorsByUuid) {
                      afterSnaps.set(uuid, readActorHealthSnapshot(a));
                    }
                    return out;
                  },
                );
              } else {
                res = await handlePF1NextChatAction(rowActionPayload, runtime);
              }
              if (res.applied || (res.mitigatedZeroCount ?? 0) > 0) {
                markChatButtonApplied(btn);
                // Persist applied state durably; re-read live `appliedButtons` INSIDE `withCardLock` to prevent lost-update races!
                const storePrivately = hasAnyHiddenRow;
                if (storePrivately) {
                  await recordPrivateAppliedButtons(clickedMsgId, { [btnKey]: true }, runtime);
                } else if (msgObj && typeof msgObj.setFlag === "function") {
                  try {
                    const livePublicApplied = (msgObj.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>;
                    const nextMap = { ...livePublicApplied, [btnKey]: true };
                    await msgObj.setFlag("pf1-next", "appliedButtons", nextMap);
                  } catch {
                    // Non-author players without message-update rights still retain DOM session protection
                  }
                }
                if (isDamageAction && (res.applied || (res.mitigatedZeroCount ?? 0) > 0) && actorsByUuid.size > 0) {
                  const undoSlotKey = btn.dataset?.clustered === "true"
                    ? "clustered"
                    : (effectivePayload.attackIndex !== null
                        ? String(effectivePayload.attackIndex)
                        : (effectivePayload.action === "pf1-next-apply-target-damage" && effectivePayload.targetId
                            ? `target-${effectivePayload.targetId}`
                            : "damage"));
                  const entries = Array.from(actorsByUuid.entries()).map(([uuid, a]) => ({
                    actorUuid: uuid,
                    before: beforeSnaps.get(uuid)!,
                    after: afterSnaps.get(uuid) ?? readActorHealthSnapshot(a),
                  }));
                  mountInlineUndoButton(
                    root,
                    undoSlotKey,
                    {
                      buttonKey: btnKey,
                      appliedAt: Date.now(),
                      messageId: clickedMsgId,
                      appliedOpIds: res.appliedOpIds ?? [],
                      entries,
                    },
                    actorsByUuid,
                    runtime,
                    {
                      tooltipLabel: "Undo applied damage",
                      isHiddenTarget: allHiddenRow,
                      hiddenActorUuids: hiddenActorUuidsRow,
                      buttonsToReset: [btn],
                      publicButtonKeysToClear: storePrivately ? [] : [btnKey],
                      privateButtonKeysToClear: storePrivately ? [btnKey] : [],
                      message: msgObj as never,
                    },
                  );
                } else if (
                  effectivePayload.action === "applyConditionNext"
                  && effectivePayload.conditionId
                  && res.applied
                  && preConditionAbsentActors.length > 0
                ) {
                  const condSlots = [
                    ...(effectivePayload.targetId
                      ? [`condition-${effectivePayload.targetId}-${effectivePayload.conditionId}`]
                      : []),
                    `condition-${effectivePayload.conditionId}`,
                  ];
                  mountInlineConditionUndoButton(
                    root,
                    condSlots,
                    effectivePayload.conditionId,
                    preConditionAbsentActors,
                    runtime,
                    {
                      buttonsToReset: [btn],
                      publicButtonKeysToClear: storePrivately ? [] : [btnKey],
                      privateButtonKeysToClear: storePrivately ? [btnKey] : [],
                      messageId: clickedMsgId,
                      message: msgObj as never,
                    },
                  );
                }
              }
            };

            const invoke = (): Promise<void> =>
              clickedMsgId && (msgFlags?.type === "spell-cast" || msgFlags?.type === "strike-attack")
                ? withCardLock(clickedMsgId, executeRowAction)
                : executeRowAction();
            if (runtime.game?.user?.isGM && (msgFlags?.type === "strike-attack" || msgFlags?.type === "spell-cast")) {
              const exec = await withExclusiveGmWriter(runtime, invoke);
              if (!exec.executed) {
                runtime.ui?.notifications?.warn?.(exec.reason);
              }
              return;
            }
            await invoke();
          };

          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runAction().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
            if (rowHadHiddenTarget && runtime.game?.user?.isGM) {
              renderPendingHiddenReconciliationStrip(root, message, runtime);
            }
          });
        }
      });
    });

    // Automatically remove hidden `gm-snapshot` companion messages when their parent attack card is deleted,
    // and clear reverse index mappings cleanly if a companion message itself is deleted.
    runtime.Hooks.on("deleteChatMessage", (deletedMsg: unknown) => {
      deferAfterLocks(() => {
        handleDeletedChatMessageSnapshot(deletedMsg, runtime);
      });
    });
    registeredChatHook = true;
  }

  // 5. Register opt-in PIXI TacticalOverlayController (Phase B1 + C1) on globalThis.pf1.uxNext
  let tacticalOverlayController: TacticalOverlayController | null = null;
  if (typeof runtime.Hooks?.on === "function") {
    tacticalOverlayController = createTacticalOverlayController(runtime as never);
    tacticalOverlayController.registerHooks();
    const pf1Root = (g.pf1 as Record<string, unknown> | undefined) ?? {};
    const uxNextRoot = (pf1Root.uxNext as Record<string, unknown> | undefined) ?? {};
    uxNextRoot.tacticalOverlayController = tacticalOverlayController;
    pf1Root.uxNext = uxNextRoot;
    g.pf1 = pf1Root;

    // 6. Phase A3 Turn-Handoff Hygiene (opt-in autoPanOnTurn, dead-target cleanup, ephemeral Turn-Start Action Strip)
    runtime.Hooks.on("updateCombat", (combat: unknown, changed: unknown, options?: unknown) => {
      const comb = combat as {
        id?: string;
        started?: boolean;
        round?: number;
        turn?: number;
        combatant?: {
          id?: string;
          hidden?: boolean;
          token?: { id?: string; object?: { x?: number; y?: number; control?: (opts?: unknown) => void } } | null;
          actor?: {
            id?: string;
            name?: string;
            isOwner?: boolean;
            hasPlayerOwner?: boolean;
            statuses?: ReadonlySet<string>;
            system?: {
              attributes?: { hp?: { value?: number; max?: number } };
              traits?: { fastHealing?: string; regen?: string };
              abilities?: { con?: { mod?: number; total?: number; value?: number } };
              rollAbility?: (ab: string, opts?: Record<string, unknown>) => Promise<unknown>;
            };
            flags?: Record<string, Record<string, unknown> | undefined>;
            rollAbilityTest?: (ab: string, opts?: Record<string, unknown>) => Promise<unknown>;
            toggleStatusEffect?: (id: string, opts?: Record<string, unknown>) => Promise<unknown>;
            applyDamage?: (amt: number, opts?: unknown) => Promise<unknown>;
            update?: (data: Record<string, unknown>) => Promise<unknown>;
          } | null;
        } | null;
      } | null;
      const ch = changed as { turn?: number; round?: number } | null;
      const opts = options as { pf1?: { readyReindex?: boolean; delayActNow?: boolean } } | null | undefined;
      if (opts?.pf1?.readyReindex) return;
      if (!comb?.started || (ch?.turn === undefined && ch?.round === undefined && !opts?.pf1?.delayActNow)) return;

      const isGM = Boolean(runtime.game?.user?.isGM);
      const activeComb = comb.combatant ?? null;
      const activeActor = activeComb?.actor ?? null;

      // 6a. Dead-target hygiene: clear ONLY defeated/dead targets, NEVER living unconscious targets!
      const rawTargets = Array.from((runtime.game?.user as { targets?: Iterable<unknown> } | undefined)?.targets ?? []);
      const targetCandidates = rawTargets.map((t) => {
        const tok = t as {
          id?: string;
          name?: string;
          combatant?: { isDefeated?: boolean; defeated?: boolean };
          actor?: { statuses?: ReadonlySet<string> };
          setTarget?: (targeted: boolean, opts?: unknown) => void;
        };
        return {
          id: String(tok.id ?? ""),
          name: String(tok.name ?? "Target"),
          defeated: Boolean(tok.combatant?.isDefeated || tok.combatant?.defeated),
          statuses: tok.actor?.statuses,
          _tok: tok,
        };
      });
      const toClear = findDefeatedTargetsToClear(targetCandidates);
      for (const item of toClear) {
        const matched = targetCandidates.find((c) => c.id === item.id);
        matched?._tok?.setTarget?.(false, { releaseOthers: false });
      }
      if (toClear.length > 0) {
        runtime.ui?.notifications?.info?.(
          `Cleared defeated target${toClear.length === 1 ? "" : "s"}: ${toClear.map((t) => t.name).join(", ")}`,
        );
      }

      // 6b. Opt-in gentle auto-pan & control on owned, non-hidden active token (default false; skips NPC turns for GM)
      let autoPan = false;
      try {
        const settings = runtime.game?.settings as { get?: (s: string, k: string) => unknown; settings?: { has?: (k: string) => boolean } } | undefined;
        if (settings?.settings?.has?.("pf1-next.autoPanOnTurn")) {
          autoPan = Boolean(settings.get?.("pf1-next", "autoPanOnTurn"));
        }
      } catch {
        autoPan = false;
      }
      const tokObj = activeComb?.token?.object;
      const shouldPanThisActor = Boolean(activeActor?.isOwner && (!isGM || activeActor?.hasPlayerOwner));
      if (autoPan && shouldPanThisActor && !activeComb?.hidden && tokObj) {
        tokObj.control?.({ releaseOthers: true });
        const canvasPan = (runtime.canvas as { animatePan?: (opts: { x: number; y: number; duration: number }) => void } | undefined)?.animatePan;
        if (typeof canvasPan === "function" && typeof tokObj.x === "number" && typeof tokObj.y === "number") {
          canvasPan({ x: tokObj.x, y: tokObj.y, duration: 250 });
        }
      }

      // 6c. Ephemeral Turn-Start Action Strip (zero idle clutter, escaped HTML, hidden-combatant gate, live wired buttons)
      const doc = (g as {
        document?: {
          querySelector?: (sel: string) => {
            remove?: () => void;
            addEventListener?: (ev: string, fn: (e: { target?: unknown; preventDefault?: () => void }) => void) => void;
            querySelectorAll?: (sel: string) => Iterable<unknown>;
          } | null;
          body?: { insertAdjacentHTML?: (pos: string, html: string) => void };
        };
      }).document;
      doc?.querySelector?.(".pf1-next-turn-strip")?.remove?.();
      if (!activeActor || (!isGM && activeComb?.hidden)) return;
      const combatIdForStrip = comb.id ?? null;
      const roundForStrip = Number(comb.round ?? 0);
      const turnTokenForStrip = `${combatIdForStrip ?? ""}:${roundForStrip}:${activeComb?.id ?? activeActor.id ?? ""}`;
      const readResolvedTurnStartKinds = (actorRec: typeof activeActor): Set<string> => {
        const rec = actorRec?.flags?.["pf1-next"]?.turnStartResolved as
          | { combatId?: string | null; round?: number; turnToken?: string; kinds?: Record<string, unknown> }
          | undefined;
        const out = new Set<string>();
        if (rec?.kinds && typeof rec.kinds === "object") {
          for (const [k, v] of Object.entries(rec.kinds)) {
            if (typeof v === "string") {
              if (v === turnTokenForStrip) out.add(k);
            } else if (
              v === true
              && rec.turnToken === undefined
              && rec.combatId === combatIdForStrip
              && Number(rec.round) === roundForStrip
            ) {
              out.add(k);
            }
          }
        }
        return out;
      };
      const persistResolvedTurnStartKind = async (
        actorRec: typeof activeActor,
        kind: string,
        isStillLive?: () => boolean,
      ): Promise<boolean> => {
        if (!actorRec) return false;
        if (isStillLive && !isStillLive()) return false;
        if (typeof actorRec.update !== "function") return true;
        const prev = readResolvedTurnStartKinds(actorRec);
        const kindsObj: Record<string, string> = {};
        for (const k of prev) kindsObj[k] = turnTokenForStrip;
        kindsObj[kind] = turnTokenForStrip;
        const nextRecord = {
          combatId: combatIdForStrip,
          round: roundForStrip,
          turnToken: turnTokenForStrip,
          kinds: kindsObj,
        };
        const forcedReplacement = (globalThis as {
          foundry?: { data?: { operators?: { ForcedReplacement?: { create?: (val: unknown) => unknown } } } };
        }).foundry?.data?.operators?.ForcedReplacement;
        const updateRes = await actorRec.update({
          "flags.pf1-next.turnStartResolved": typeof forcedReplacement?.create === "function"
            ? forcedReplacement.create(nextRecord)
            : nextRecord,
        });
        const liveFlag = actorRec.flags?.["pf1-next"]?.turnStartResolved as
          | { combatId?: string | null; round?: number; turnToken?: string; kinds?: Record<string, unknown> }
          | undefined;
        const committed = (updateRes !== undefined && updateRes !== null && updateRes !== false)
          || liveFlag?.kinds?.[kind] === turnTokenForStrip;
        if (!committed) return false;
        // Never overwrite a newer round's claim in memory if combat advanced during the awaited update!
        if (isStillLive && !isStillLive()) return false;
        const newerRoundInMemory = Boolean(
          liveFlag
          && liveFlag.combatId === combatIdForStrip
          && Number.isFinite(Number(liveFlag.round))
          && Number(liveFlag.round) > roundForStrip,
        );
        if (newerRoundInMemory) return false;
        if (actorRec.flags && typeof actorRec.flags === "object" && liveFlag?.kinds?.[kind] !== turnTokenForStrip) {
          actorRec.flags["pf1-next"] ??= {};
          actorRec.flags["pf1-next"].turnStartResolved = nextRecord;
        }
        return true;
      };

      const fhMatch = String(activeActor.flags?.["pf1-next"]?.fastHealing ?? activeActor.system?.traits?.fastHealing ?? "").match(/\d+/);
      const rgMatch = String(
        (activeActor.flags?.["pf1-next"]?.regeneration as { amount?: unknown } | undefined)?.amount
          ?? activeActor.system?.traits?.regen
          ?? "",
      ).match(/\d+/);
      const bleedAmtFlag = Number(activeActor.flags?.["pf1-next"]?.bleedAmount ?? 0);
      const bleedFormulaResolved = typeof activeActor.flags?.["pf1-next"]?.bleedFormula === "string"
        && String(activeActor.flags["pf1-next"].bleedFormula).trim().length > 0
        ? String(activeActor.flags["pf1-next"].bleedFormula).trim()
        : (Number.isFinite(bleedAmtFlag) && bleedAmtFlag > 0 ? String(Math.floor(bleedAmtFlag)) : null);
      const concentrationList: Array<{ readonly id: string; readonly name: string }> = [];
      const concFlag = activeActor.flags?.["pf1-next"]?.concentration as { active?: boolean; spellName?: string; id?: string } | undefined;
      if (concFlag?.active) {
        concentrationList.push({
          id: String(concFlag.id ?? "active-conc"),
          name: String(concFlag.spellName ?? "Concentration Spell"),
        });
      }
      const actorItemsIter = (activeActor as { items?: Iterable<{ id?: string; name?: string; system?: { active?: boolean; duration?: { units?: string } }; flags?: Record<string, Record<string, unknown> | undefined> }> }).items;
      if (actorItemsIter) {
        for (const it of actorItemsIter) {
          if (it?.system?.active === true && (it.flags?.["pf1-next"]?.requiresConcentration || it.system?.duration?.units === "conc")) {
            const cid = String(it.id ?? it.name ?? "conc");
            if (!concentrationList.some((x) => x.id === cid)) {
              concentrationList.push({ id: cid, name: String(it.name ?? "Concentration") });
            }
          }
        }
      }
      const supObj = activeActor.flags?.["pf1-next"]?.regenSuppressed as { turnsRemaining?: number; suppressedBy?: string } | undefined;
      const regenSuppressed = Boolean(activeActor.flags?.["pf1-next"]?.regenerationSuppressed || Number(supObj?.turnsRemaining ?? 0) > 0);
      const actorLife = extractActorLifeState(activeActor);
      const initialResolvedForStrip = readResolvedTurnStartKinds(activeActor);
      // Single-writer authority: when an active GM clock client is running in the live world,
      // the GM combat clock owns automatic Fast Healing, non-suppressed Regeneration, and auto-Bleed
      // so neither the GM nor players can double-apply via the ephemeral strip.
      const gmClockActive = Boolean(
        runtime.game?.users?.activeGM
        || runtime.game?.user?.isActiveGM === true,
      );
      if (gmClockActive) {
        initialResolvedForStrip.add("fast-healing");
        if (!regenSuppressed) {
          initialResolvedForStrip.add("regeneration");
        }
        let autoApplyBleed = false;
        try {
          autoApplyBleed = Boolean(runtime.game?.settings?.get?.("pf1-next", "autoApplyDamage"));
        } catch {
          autoApplyBleed = false;
        }
        if (autoApplyBleed) {
          initialResolvedForStrip.add("bleed");
        }
      }
      const stripInput: TurnStartActorInput = {
        id: String(activeActor.id ?? ""),
        name: String(activeActor.name ?? "Actor"),
        isOwner: Boolean(activeActor.isOwner),
        hasPlayerOwner: Boolean(activeActor.hasPlayerOwner),
        hp: Number(activeActor.system?.attributes?.hp?.value ?? 1),
        maxHp: Number(activeActor.system?.attributes?.hp?.max ?? 1),
        nonlethal: Math.max(0, Number((activeActor.system?.attributes?.hp as { nonlethal?: number } | undefined)?.nonlethal ?? 0) || 0),
        conScore: actorLife.conScore,
        hasNoConScore: actorLife.hasNoConScore,
        isUndead: actorLife.isUndead,
        isConstruct: actorLife.isConstruct,
        creatureTypes: actorLife.creatureTypes,
        hitDice: actorLife.hitDice,
        energyDrain: actorLife.energyDrain,
        conDamage: actorLife.conDamage,
        statuses: activeActor.statuses,
        bleedFormula: bleedFormulaResolved,
        fastHealing: fhMatch ? Number(fhMatch[0]) : 0,
        regeneration: rgMatch ? Number(rgMatch[0]) : 0,
        regenerationSuppressed: regenSuppressed,
        regenerationSuppressedReason: supObj?.suppressedBy ? `Suppressed (${supObj.suppressedBy})` : null,
        concentrationEffects: concentrationList,
        resolvedKinds: initialResolvedForStrip,
        flags: activeActor.flags,
        _pf1NextLastTurnTickUndo: (activeActor as { _pf1NextLastTurnTickUndo?: TurnStartActorInput["_pf1NextLastTurnTickUndo"] })._pf1NextLastTurnTickUndo ?? null,
        currentRound: roundForStrip,
        currentTurn: Number(comb?.turn ?? 0),
      };
      const ctx = buildTurnStartStripContext(stripInput, { isGM });
      if (ctx.shouldDisplay && doc?.body?.insertAdjacentHTML) {
        const promptById = new Map(ctx.prompts.map((p) => [p.id, p]));
        const undoTickHtml = ctx.hasTurnTickUndo && ctx.turnTickUndo
          ? `<button type="button" class="pf1-next-turn-strip__btn pf1-next-card__undo-btn" data-action="undoTurnTick" data-actor-uuid="${escapeHtml(ctx.turnTickUndo.actorUuid)}" aria-label="Undo turn tick" data-tooltip="Undo last turn tick"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button>`
          : "";
        const btns = ctx.prompts
          .map((p) => {
            const resolvedKey = p.kind === "concentration" ? `concentration:${p.effectId ?? p.id}` : p.kind;
            const detailHtml = p.detail
              ? ` <small class="pf1-next-turn-strip__detail">${escapeHtml(p.detail)}</small>`
              : "";
            return p.actionable
              ? `<button type="button" class="pf1-next-turn-strip__btn is-${escapeHtml(p.tone)}" data-prompt-id="${escapeHtml(p.id)}" data-prompt-kind="${escapeHtml(p.kind)}" data-resolved-key="${escapeHtml(resolvedKey)}">${escapeHtml(p.label)}${detailHtml}</button>`
              : `<span class="pf1-next-turn-strip__note is-${escapeHtml(p.tone)}">${escapeHtml(p.label)}${detailHtml}</span>`;
          })
          .join("") + undoTickHtml;
        doc.body.insertAdjacentHTML(
          "beforeend",
          `<aside class="pf1-next-turn-strip" data-actor-id="${escapeHtml(ctx.actorId)}" data-combat-id="${escapeHtml(combatIdForStrip ?? "")}" data-round="${escapeHtml(String(roundForStrip))}" data-turn-token="${escapeHtml(turnTokenForStrip)}"><span class="pf1-next-turn-strip__actor">${escapeHtml(ctx.actorName)}</span><div class="pf1-next-turn-strip__actions">${btns}</div><button type="button" class="pf1-next-turn-strip__dismiss" aria-label="Dismiss">&times;</button></aside>`,
        );
        const stripEl = doc.querySelector?.(".pf1-next-turn-strip");
        stripEl?.addEventListener?.("click", (ev) => {
          const targetEl = ev.target as { closest?: (sel: string) => { dataset?: Record<string, string | undefined>; disabled?: boolean; remove?: () => void } | null } | null;
          if (!targetEl?.closest) return;
          if (targetEl.closest(".pf1-next-turn-strip__dismiss")) {
            ev.preventDefault?.();
            stripEl.remove?.();
            return;
          }
          const turnTickUndoBtn = targetEl.closest('[data-action="undoTurnTick"]');
          if (turnTickUndoBtn && !turnTickUndoBtn.disabled) {
            ev.preventDefault?.();
            turnTickUndoBtn.disabled = true;
            void handleUndoTurnTickAction(
              null,
              {
                actorUuid: turnTickUndoBtn.dataset?.actorUuid
                  ?? (activeActor as { uuid?: string }).uuid
                  ?? (activeActor.id ? `Actor.${activeActor.id}` : undefined),
              },
              runtime,
              turnTickUndoBtn,
            ).then((res) => {
              if (res.undone) {
                turnTickUndoBtn.remove?.();
              } else {
                turnTickUndoBtn.disabled = false;
              }
            }).catch(() => {
              turnTickUndoBtn.disabled = false;
            });
            return;
          }
          const actionBtn = targetEl.closest(".pf1-next-turn-strip__btn");
          if (!actionBtn || actionBtn.disabled) return;
          ev.preventDefault?.();
          const promptId = actionBtn.dataset?.promptId ?? "";
          const prompt = promptById.get(promptId);
          if (!prompt) return;
          actionBtn.disabled = true;
          void (async () => {
            try {
              const isStaleStripTurn = (): boolean => {
                const gameCombatLookup = runtime.game as {
                  combats?: { get?: (id: string) => { id?: string; started?: boolean; round?: number; combatant?: { id?: string } | null } | undefined };
                  combat?: { id?: string; started?: boolean; round?: number; combatant?: { id?: string } | null } | null;
                } | undefined;
                let liveCombat: { id?: string; started?: boolean; round?: number; combatant?: { id?: string } | null } | undefined;
                if (combatIdForStrip) {
                  if (gameCombatLookup?.combats && typeof gameCombatLookup.combats.get === "function") {
                    liveCombat = gameCombatLookup.combats.get(combatIdForStrip);
                  } else if (gameCombatLookup && "combat" in gameCombatLookup) {
                    liveCombat = gameCombatLookup.combat && gameCombatLookup.combat.id === combatIdForStrip
                      ? gameCombatLookup.combat
                      : undefined;
                  } else {
                    liveCombat = comb;
                  }
                  if (!liveCombat) return true;
                } else {
                  liveCombat = gameCombatLookup?.combat ?? comb;
                }
                const liveTurnMovedOn = Boolean(
                  liveCombat
                  && (
                    liveCombat.started === false
                    || (liveCombat.round !== undefined && Number(liveCombat.round) !== roundForStrip)
                    || (activeComb?.id && liveCombat.combatant !== undefined && liveCombat.combatant?.id !== activeComb.id)
                  ),
                );
                if (liveTurnMovedOn) return true;
                const liveRec = activeActor.flags?.["pf1-next"]?.turnStartResolved as
                  | { combatId?: string | null; round?: number; turnToken?: string }
                  | undefined;
                return Boolean(
                  liveRec
                  && liveRec.combatId === combatIdForStrip
                  && Number.isFinite(Number(liveRec.round))
                  && Number(liveRec.round) > roundForStrip,
                );
              };

              const kindKey = prompt.kind === "concentration" ? `concentration:${prompt.effectId ?? prompt.id}` : prompt.kind;
              let resolvedThisClick = false;
              // Quick unlocked pre-check before any UI dialog prompt
              if (isStaleStripTurn()) {
                runtime.ui?.notifications?.info?.(`${prompt.label} discarded because the combat turn has moved on.`);
                resolvedThisClick = true;
              } else if (readResolvedTurnStartKinds(activeActor).has(kindKey)) {
                runtime.ui?.notifications?.info?.(`${prompt.label} was already resolved this turn.`);
                resolvedThisClick = true;
              } else if (prompt.kind === "stabilize") {
                // Master Spec v2.5 L8: NEVER hold `withActorLock` while the interactive roll dialog is open!
                // CRB pp. 190, 562: DC 10 Constitution check with negative HP + negative level penalties.
                const preStabParams = computeStabilizeCheckParams(activeActor);
                if (!preStabParams.eligible) {
                  runtime.ui?.notifications?.info?.(`${activeActor.name ?? "Actor"} no longer needs a stabilize check.`);
                  resolvedThisClick = true;
                } else {
                  const negPenalty = preStabParams.negHpPenalty;
                  const conMod = preStabParams.conMod;
                  const energyDrainPenalty = preStabParams.energyDrainPenalty;
                  const rollOpts: Record<string, unknown> = {
                    parts: negPenalty > 0 ? [`-${negPenalty}[Dying]`] : [],
                    dc: 10,
                    flavor: `Stabilize Check (DC 10${negPenalty > 0 ? `, -${negPenalty} negative HP` : ""}${energyDrainPenalty > 0 ? `, -${energyDrainPenalty} negative level(s)` : ""})`,
                  };
                  let checkTotal: number | null = null;
                  let cancelled = false;
                  if (typeof activeActor.system?.rollAbility === "function") {
                    const rollRes = await activeActor.system.rollAbility("con", rollOpts);
                    if (rollRes == null) {
                      cancelled = true;
                    } else {
                      const typedRes = rollRes as { roll?: { total?: number }; total?: number; rolls?: Array<{ total?: number }> };
                      const totalVal = Number(typedRes.roll?.total ?? typedRes.total ?? typedRes.rolls?.[0]?.total);
                      if (Number.isFinite(totalVal)) checkTotal = totalVal;
                    }
                  } else if (typeof activeActor.rollAbilityTest === "function") {
                    const rollRes = await activeActor.rollAbilityTest("con", rollOpts);
                    if (rollRes == null) {
                      cancelled = true;
                    } else {
                      const typedRes = rollRes as { roll?: { total?: number }; total?: number; rolls?: Array<{ total?: number }> };
                      const totalVal = Number(typedRes.roll?.total ?? typedRes.total ?? typedRes.rolls?.[0]?.total);
                      if (Number.isFinite(totalVal)) checkTotal = totalVal;
                    }
                  } else {
                    const RollCtor = runtime.Roll ?? (g as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
                    if (typeof RollCtor === "function") {
                      const drainTerm = energyDrainPenalty > 0 ? ` - ${energyDrainPenalty}` : "";
                      const roll = new RollCtor(`1d20 + ${conMod} - ${negPenalty}${drainTerm}`);
                      await roll.evaluate();
                      checkTotal = Number(roll.total ?? 0);
                    }
                  }
                  if (!cancelled) {
                    await withActorLock(getActorLockKey(activeActor), async () => {
                      if (isStaleStripTurn()) {
                        runtime.ui?.notifications?.info?.("Stabilize roll discarded because the combat turn has moved on.");
                        resolvedThisClick = true;
                        return;
                      }
                      // Re-check persisted per-turn record inside actor lock in case another client resolved it while dialog was open
                      if (readResolvedTurnStartKinds(activeActor).has(kindKey)) {
                        runtime.ui?.notifications?.info?.(`${prompt.label} was already resolved this turn.`);
                        resolvedThisClick = true;
                        return;
                      }
                      if (checkTotal !== null) {
                        const postStabParams = computeStabilizeCheckParams(activeActor);
                        const stabilized = checkTotal >= 10;
                        if (postStabParams.eligible) {
                          const actorWithConds = activeActor as typeof activeActor & {
                            setConditions?: (map: Record<string, boolean>) => Promise<unknown>;
                            setCondition?: (id: string, active: boolean) => Promise<unknown>;
                          };
                          if (stabilized) {
                            if (typeof actorWithConds.setConditions === "function") {
                              await actorWithConds.setConditions({ dying: false, stable: true });
                            } else if (typeof actorWithConds.setCondition === "function") {
                              await actorWithConds.setCondition("dying", false);
                              await actorWithConds.setCondition("stable", true);
                            } else if (typeof activeActor.toggleStatusEffect === "function") {
                              await activeActor.toggleStatusEffect("stable", { active: true });
                              if (activeActor.statuses?.has?.("dying") && !isStaleStripTurn()) {
                                await activeActor.toggleStatusEffect("dying", { active: false });
                              }
                            }
                          } else {
                            // CRB p. 190: Failed stabilize check loses 1 HP (and evaluates death at -Con)
                            if (typeof activeActor.applyDamage === "function") {
                              await activeActor.applyDamage(1, { resolveDefenses: false });
                            } else if (typeof activeActor.update === "function" && postStabParams.liveHp !== null) {
                              await activeActor.update({ "system.attributes.hp.value": postStabParams.liveHp - 1 });
                            }
                          }
                        }
                        runtime.ui?.notifications?.info?.(
                          stabilized
                            ? `${activeActor.name ?? "Actor"} stabilized (${checkTotal} vs DC 10, -${negPenalty} penalty).`
                            : `${activeActor.name ?? "Actor"} failed to stabilize (${checkTotal} vs DC 10, -${negPenalty} penalty) and lost 1 HP.`,
                        );
                      }
                      // Re-check liveness after awaited status/HP write so a mid-await round advance or deletion
                      // never allows this stale handler to overwrite a newer round's turnStartResolved claim!
                      if (!isStaleStripTurn()) {
                        const persisted = await persistResolvedTurnStartKind(activeActor, kindKey, () => !isStaleStripTurn());
                        resolvedThisClick = persisted || isStaleStripTurn();
                      } else {
                        resolvedThisClick = true;
                      }
                    });
                  }
                }
              } else {
                await withActorLock(getActorLockKey(activeActor), async () => {
                  if (isStaleStripTurn()) {
                    runtime.ui?.notifications?.info?.(`${prompt.label} discarded because the combat turn has moved on.`);
                    resolvedThisClick = true;
                    return;
                  }
                  // Re-check persisted per-turn resolution record inside actor lock so combat clock & GM+player clicks NEVER double-apply!
                  if (readResolvedTurnStartKinds(activeActor).has(kindKey)) {
                    runtime.ui?.notifications?.info?.(`${prompt.label} was already resolved this turn.`);
                    resolvedThisClick = true;
                    return;
                  }
                  if (prompt.kind === "fast-healing" || prompt.kind === "regeneration") {
                    const healAmt = Math.max(1, Math.floor(Number(prompt.amount ?? 1)));
                    if (!(await persistResolvedTurnStartKind(activeActor, kindKey, () => !isStaleStripTurn()))) {
                      if (isStaleStripTurn()) resolvedThisClick = true;
                      return;
                    }
                    if (typeof activeActor.applyDamage === "function") {
                      const activeNl = Math.max(
                        0,
                        Number((activeActor.system?.attributes?.hp as { nonlethal?: number } | undefined)?.nonlethal ?? 0) || 0,
                      );
                      if (activeNl > 0 || prompt.kind === "regeneration") {
                        await activeActor.applyDamage(-healAmt, { dualHeal: true });
                      } else {
                        await activeActor.applyDamage(-healAmt);
                      }
                    }
                    resolvedThisClick = true;
                  } else if (prompt.kind === "bleed") {
                    const formula = (prompt.formula || "1d6").trim();
                    const RollCtor = runtime.Roll ?? (g as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
                    let total = 0;
                    if (typeof RollCtor === "function") {
                      const roll = new RollCtor(formula);
                      await roll.evaluate();
                      total = Math.max(0, Math.floor(Number(roll.total ?? 0)));
                    } else {
                      const parsed = Number.parseInt(formula, 10);
                      total = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
                    }
                    if (isStaleStripTurn()) {
                      resolvedThisClick = true;
                      return;
                    }
                    if (!(await persistResolvedTurnStartKind(activeActor, kindKey, () => !isStaleStripTurn()))) {
                      if (isStaleStripTurn()) resolvedThisClick = true;
                      return;
                    }
                    if (total > 0 && typeof activeActor.applyDamage === "function") {
                      await activeActor.applyDamage(total, { resolveDefenses: false });
                    }
                    resolvedThisClick = true;
                  } else if (prompt.kind === "concentration") {
                    if (!(await persistResolvedTurnStartKind(activeActor, kindKey, () => !isStaleStripTurn()))) {
                      if (isStaleStripTurn()) resolvedThisClick = true;
                      return;
                    }
                    runtime.ui?.notifications?.info?.(`Maintained concentration on ${prompt.label.replace(/^Maintain:\s*/, "")}.`);
                    resolvedThisClick = true;
                  }
                });
              }
              if (!resolvedThisClick) {
                actionBtn.disabled = false;
                return;
              }
              actionBtn.remove?.();
              const remaining = Array.from(stripEl.querySelectorAll?.(".pf1-next-turn-strip__btn") ?? []);
              if (remaining.length === 0) {
                stripEl.remove?.();
              }
            } catch (err) {
              actionBtn.disabled = false;
              const msg = err instanceof Error ? err.message : "unexpected error";
              runtime.ui?.notifications?.warn?.(`Could not resolve turn-start prompt: ${msg}`);
            }
          })();
        });
      }
    });

    // Clear ephemeral Turn-Start Action Strip and cached combat beliefs whenever combat ends/is deleted
    runtime.Hooks.on("deleteCombat", () => {
      clearCachedBeliefBoards();
      const doc = (g as { document?: { querySelector?: (sel: string) => { remove?: () => void } | null } }).document;
      doc?.querySelector?.(".pf1-next-turn-strip")?.remove?.();
    });

    // Live-prune Turn-Start Strip buttons when the combat clock or another client persists `turnStartResolved`
    runtime.Hooks.on("updateActor", (actor: unknown, changed: unknown) => {
      const act = actor as {
        id?: string;
        flags?: Record<string, Record<string, unknown> | undefined>;
      } | null;
      const ch = changed as { flags?: Record<string, Record<string, unknown> | undefined> } | null;
      if (!act?.id) return;
      const resolvedRec = act.flags?.["pf1-next"]?.turnStartResolved as
        | { combatId?: string | null; round?: number; turnToken?: string; kinds?: Record<string, unknown> }
        | undefined;
      if (!resolvedRec?.kinds || typeof resolvedRec.kinds !== "object") return;
      if (ch?.flags && !("pf1-next" in ch.flags) && ch.flags["pf1-next"] === undefined) return;
      const doc = (g as {
        document?: {
          querySelector?: (sel: string) => {
            dataset?: Record<string, string | undefined>;
            querySelectorAll?: (sel: string) => Iterable<{
              dataset?: Record<string, string | undefined>;
              remove?: () => void;
            }>;
            remove?: () => void;
          } | null;
        };
      }).document;
      const stripEl = doc?.querySelector?.(".pf1-next-turn-strip");
      if (!stripEl || stripEl.dataset?.actorId !== act.id) return;
      const stripCombatId = stripEl.dataset?.combatId ?? "";
      const stripRound = Number(stripEl.dataset?.round ?? NaN);
      const stripToken = stripEl.dataset?.turnToken ?? "";
      const matchesTurnValue = (val: unknown): boolean => {
        if (typeof val === "string") {
          if (stripToken) return val === stripToken;
          return val.startsWith(`${stripCombatId}:${stripRound}:`);
        }
        return (
          val === true
          && resolvedRec.turnToken === undefined
          && (resolvedRec.combatId ?? "") === stripCombatId
          && Number(resolvedRec.round) === stripRound
        );
      };
      for (const btn of Array.from(stripEl.querySelectorAll?.(".pf1-next-turn-strip__btn") ?? [])) {
        const key = btn.dataset?.resolvedKey ?? btn.dataset?.promptKind ?? "";
        const kind = btn.dataset?.promptKind ?? "";
        if ((key && matchesTurnValue(resolvedRec.kinds[key])) || (kind && matchesTurnValue(resolvedRec.kinds[kind]))) {
          btn.remove?.();
        }
      }
      const remainingBtns = Array.from(stripEl.querySelectorAll?.(".pf1-next-turn-strip__btn") ?? []);
      const remainingNotes = Array.from(stripEl.querySelectorAll?.(".pf1-next-turn-strip__note") ?? []);
      if (remainingBtns.length === 0 && remainingNotes.length === 0) {
        stripEl.remove?.();
      }
    });

    // 7. Phase 3 Live Actor Archetype Level-Up Sync & Non-Buckler Shield 2H->1H Grip Stepping
    // Guard by initiating `userId` so multi-client GM+player updates NEVER race or duplicate items!
    runtime.Hooks.on("updateItem", (item: unknown, changed: unknown, _opts?: unknown, userId?: unknown) => {
      const currentUserId = runtime.game?.user?.id;
      if (typeof userId === "string" && userId.length > 0 && currentUserId && userId !== currentUserId) {
        return;
      }
      const it = item as {
        id?: string;
        name?: string;
        type?: string;
        system?: { subType?: string; equipmentSubtype?: string; equipped?: boolean; level?: number };
        parent?: LiveActorLike & {
          items?: Iterable<{
            id: string;
            name: string;
            type: string;
            system?: { held?: string; subType?: string; weaponSubtype?: string; equipped?: boolean; properties?: Record<string, boolean> };
          }>;
          updateEmbeddedDocuments?: (type: string, data: Record<string, unknown>[]) => Promise<unknown>;
        };
      } | null;
      const ch = changed as { system?: { level?: number; equipped?: boolean } } | null;
      const parent = it?.parent;
      if (!parent || parent.isOwner === false) return;

      // 7a. Class level change -> automatically unlock/reconcile delayed archetype features (e.g. Cave Druid Wild Shape L6)
      if (it?.type === "class" && ch?.system?.level !== undefined) {
        void syncActorArchetypesOnLevelChange(parent).catch((err) => {
          console.error("pf1-next | Failed to sync live actor archetypes on level change:", err);
        });
      }

      // 7b. Equipping a non-buckler shield while holding an equipped versatile 1H weapon in 2H grip steps grip to 1H
      if (it?.type === "equipment" && it.system?.subType === "shield" && ch?.system?.equipped === true) {
        const isBuckler = it.system?.equipmentSubtype === "buckler" || /buckler/i.test(String(it.name ?? ""));
        const heldWeapons = Array.from(parent.items ?? [])
          .filter((w) => w.type === "weapon" && w.system?.equipped !== false && w.system?.held === "2h")
          .map((w) => ({
            id: w.id,
            name: w.name,
            held: String(w.system?.held ?? "1h"),
            versatile1hCapable: w.system?.weaponSubtype === "1h",
          }));
        const steps = evaluateShieldGripStep({
          equippedShieldName: String(it.name ?? "Shield"),
          isBuckler,
          heldWeapons,
        });
        if (steps.length > 0 && typeof parent.updateEmbeddedDocuments === "function") {
          void parent
            .updateEmbeddedDocuments(
              "Item",
              steps.map((s) => ({ _id: s.itemId, "system.held": s.nextHeld })),
            )
            .then(() => {
              runtime.ui?.notifications?.info?.(
                `Equipped ${it.name}: stepped ${steps.map((s) => s.weaponName).join(", ")} to 1-handed grip.`,
              );
            })
            .catch(() => undefined);
        }
      }
    });
  }

  const sharedPreviewController = getSharedGmTacticalPreviewController(
    runtime as unknown as GmTacticalPreviewRuntimeLike,
  );
  if (typeof runtime.Hooks?.on === "function") {
    runtime.Hooks.on("canvasTearDown", () => {
      sharedPreviewController.teardown();
    });
  }

  const gameRecord = runtime.game as Record<string, unknown> | undefined;
  if (gameRecord && typeof gameRecord === "object") {
    const existingApi = (gameRecord.pf1Next && typeof gameRecord.pf1Next === "object"
      ? (gameRecord.pf1Next as Record<string, unknown>)
      : {});
    gameRecord.pf1Next = {
      ...existingApi,
      tacticalAi: {
        adviseTurn: (opts?: { actorId?: string; tokenId?: string; overrideMode?: TacticalOverrideMode; beliefMode?: BeliefBoardMode }) =>
          adviseLiveNpcTurn(runtime as unknown as TacticalRuntimeLike, opts),
        adviseEncounterStrategy: (opts?: { beliefMode?: BeliefBoardMode }) =>
          adviseLiveEncounterStrategy(runtime as unknown as TacticalRuntimeLike, opts),
        adviseAoo: (reactorTokenId: string, provokerTokenId: string, beliefMode?: BeliefBoardMode) =>
          adviseLiveNpcAoo(runtime as unknown as TacticalRuntimeLike, reactorTokenId, provokerTokenId, beliefMode),
        previewCandidate: (preview: TacticalCanvasPreview | null, opts?: { label?: string; footprintSq?: number }) =>
          sharedPreviewController.showPreview(preview, opts),
        clearPreview: () => sharedPreviewController.clearPreview(),
        clearBeliefs: () => clearCachedBeliefBoards(),
      },
    };
  }

  return {
    registered: true,
    templateCount: PF1_NEXT_TEMPLATE_PATHS.length,
    enricherIds,
    registeredCharacterSheet,
    registeredNpcSheet,
    registeredChatHook,
  };
}
