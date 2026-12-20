/**
 * Pure-TS Optional GM-Routed Authenticated Auto-Apply Fast-Play Policy Engine (Stage 4 #13c).
 *
 * Security & privacy invariants (fail-closed):
 * - Default mode is strictly `"off"`; missing, null, or unknown modes always deny.
 * - Only the active primary GM client (`activeGmIsSelf === true`) may execute auto-apply mutations.
 * - Authorization relies strictly on server-authenticated `senderId` / `sender.isGM` and
 *   `sourceActor.isOwnedBySender` — never on client-supplied payload `userId`.
 * - Zero-Wire privacy: non-GM-triggered rolls NEVER auto-apply to hidden, invisible-to-attacker,
 *   or `SECRET (-2)` targets (and `SECRET (-2)` roll mode), preventing probing via feedback.
 * - Self-damage (`targetActorUuid === sourceActorUuid`) requires explicit confirmation.
 * - Ambiguous rolls (missed attacks, unconfirmed `"threat"` crits, non-finite or `<= 0` net
 *   damage, or unresolved save-for-half targets) are strictly rejected.
 * - Bounded FIFO `AutoApplyReceiptLedger` guarantees duplicate deliveries or reloads never
 *   double-apply damage.
 * - Every approved hit produces an audit record compatible with `apply-history.ts` and
 *   `resource-history-engine.ts`, flagging `gmOnlyHistory: true` for NPC, non-PC, hidden,
 *   secret, and unknown-type targets so records never enter broadcast `actor.flags`.
 */

import {
  type ActorHealthSnapshot,
  type AppliedUndoRecord,
} from "./apply-history";
import {
  isPcActorType,
  sanitizeHistoryText,
  MAX_ENTRY_LABEL_LENGTH,
  MAX_ID_LENGTH,
  MAX_USER_NAME_LENGTH,
  type ResourceChangePatch,
  type ResourceHistoryEntryInput,
} from "../history/resource-history-engine";

export const AUTO_APPLY_FAST_PLAY_SETTING = "autoApplyFastPlayMode" as const;
export const AUTO_APPLY_FAST_PLAY_MODES = Object.freeze([
  "off",
  "gm-only",
  "authenticated-owner",
] as const);

export type AutoApplyFastPlayMode = (typeof AUTO_APPLY_FAST_PLAY_MODES)[number];

export const DEFAULT_AUTO_APPLY_FAST_PLAY_MODE: AutoApplyFastPlayMode = "off";
export const DEFAULT_AUTO_APPLY_LEDGER_MAX_ENTRIES = 512;
export const SECRET_VISIBILITY_LEVEL = -2;
export const AUTO_APPLY_HISTORY_SOURCE = "auto-apply" as const;

const ALLOWED_MODE_SET = new Set<string>(AUTO_APPLY_FAST_PLAY_MODES);
const ALLOWED_CRITICAL_STATUSES = new Set<string>(["none", "confirmed", "failed"]);
const ALLOWED_SAVE_STATUSES = new Set<string>(["none", "pending", "failed", "saved", "negated"]);
const PRIVATE_ROLL_MODES = new Set<string>(["gmroll", "blindroll", "selfroll", "secret"]);
const FORBIDDEN_OBJECT_KEYS = new Set<string>(["__proto__", "constructor", "prototype"]);

export type AutoApplyCriticalStatus = "none" | "threat" | "confirmed" | "failed" | (string & {});
export type AutoApplySaveStatus = "none" | "pending" | "failed" | "saved" | "negated" | (string & {});
export type AutoApplyTargetType = "character" | "npc" | "hazard" | (string & {});

export type AutoApplyRejectionReason =
  | "mode-off"
  | "mode-invalid"
  | "not-active-primary-gm"
  | "missing-message-id"
  | "missing-receipt-key"
  | "missing-target-uuid"
  | "missing-sender"
  | "sender-not-gm"
  | "sender-not-owner"
  | "target-hidden-zero-wire"
  | "target-hidden-policy-disabled"
  | "self-damage-requires-confirmation"
  | "attack-missed"
  | "attack-hit-ambiguous"
  | "critical-unconfirmed"
  | "critical-status-ambiguous"
  | "save-unresolved"
  | "save-negated"
  | "save-status-ambiguous"
  | "damage-non-finite"
  | "damage-non-positive"
  | "duplicate-receipt";

export type AutoApplyConfirmationRequirement = "self-damage" | null;

export interface AutoApplyReceiptKeyInput {
  readonly messageId: string | null | undefined;
  readonly hitIndex: number | null | undefined;
  readonly targetActorUuid: string | null | undefined;
}

export interface AutoApplyReceiptEntry {
  readonly receiptKey: string;
  readonly recordedAt: number;
  readonly messageId?: string;
  readonly hitIndex?: number;
  readonly targetActorUuid?: string;
}

export interface AutoApplyReceiptLookup {
  has(receiptKey: string): boolean;
}

export interface AutoApplySenderIdentity {
  /** Server-authenticated Foundry sender User ID (never a client-supplied payload `userId`). */
  readonly senderId: string | null | undefined;
  /** Strict boolean GM privilege resolved from the server-authenticated User document. */
  readonly isGM: boolean;
}

export interface AutoApplySourceActorContext {
  readonly actorUuid: string | null | undefined;
  /** Ownership strictly verified against the server-authenticated `senderId`. */
  readonly isOwnedBySender: boolean;
}

export interface AutoApplyTargetContext {
  readonly actorUuid: string | null | undefined;
  readonly actorType?: AutoApplyTargetType | null;
  readonly hidden?: boolean;
  readonly invisibleToAttacker?: boolean;
  /** Token disposition (`-2` / `"secret"` = Foundry `CONST.TOKEN_DISPOSITIONS.SECRET`). */
  readonly disposition?: number | string | null;
  /** Optional ownership / visibility level (`-2` also treated as SECRET for compatibility). */
  readonly ownershipLevel?: number | null;
  readonly isSecret?: boolean;
  readonly isNpc?: boolean;
}

export interface AutoApplyRollContext {
  readonly hit?: boolean | null;
  readonly isAutoHit?: boolean;
  readonly criticalStatus?: AutoApplyCriticalStatus | null;
  readonly netDamage: number;
  readonly saveForHalf?: boolean;
  readonly saveStatus?: AutoApplySaveStatus | null;
  readonly hasUnresolvedSave?: boolean;
  readonly hitIndex?: number | null;
  /** Optional roll visibility mode (`-2` or `"gmroll"` / `"blindroll"` / `"selfroll"` / `"secret"`). */
  readonly rollMode?: string | number | null;
  readonly isBlind?: boolean;
  readonly isSecret?: boolean;
  readonly label?: string | null;
  readonly round?: number | null;
  readonly turn?: number | null;
}

export interface AutoApplyEligibilityRequest {
  readonly mode: AutoApplyFastPlayMode | string | null | undefined;
  /** Strictly `game.users.activeGM?.isSelf === true` on the executing client. */
  readonly activeGmIsSelf: boolean | null | undefined;
  readonly messageId: string | null | undefined;
  /** Optional explicit receipt key; when omitted, derived from `(messageId, hitIndex, targetActorUuid)`. */
  readonly receiptKey?: string | null;
  /** Optional server-verified sender identity. Never read from untrusted payload fields. */
  readonly sender: AutoApplySenderIdentity | null | undefined;
  readonly sourceActor?: AutoApplySourceActorContext | null;
  readonly target: AutoApplyTargetContext | null | undefined;
  readonly roll: AutoApplyRollContext | null | undefined;
  readonly receiptLedger?: AutoApplyReceiptLookup | null;
  /** Explicit second-step confirmation allowing self-damage (`targetActorUuid === sourceActorUuid`). */
  readonly selfDamageConfirmed?: boolean;
  /** Optional mirror of world setting `allowAutoHiddenTargetMutation`; defaults to `true` for GM rolls only. */
  readonly allowHiddenTargetMutation?: boolean;
}

export interface AutoApplyDecisionBase {
  readonly eligible: boolean;
  readonly reason: AutoApplyRejectionReason | null;
  readonly message: string;
  readonly mode: AutoApplyFastPlayMode;
  readonly requiresConfirmation: AutoApplyConfirmationRequirement;
  readonly zeroWireSuppressed: boolean;
  readonly gmOnlyHistory: boolean;
  readonly messageId: string | null;
  readonly hitIndex: number | null;
  readonly receiptKey: string | null;
  readonly sourceActorUuid: string | null;
  readonly targetActorUuid: string | null;
  readonly senderId: string | null;
  readonly senderIsGM: boolean;
  readonly netDamage: number | null;
  readonly label: string | null;
  readonly round: number | null;
  readonly turn: number | null;
}

export interface AutoApplyApprovedDecision extends AutoApplyDecisionBase {
  readonly eligible: true;
  readonly reason: null;
  readonly requiresConfirmation: null;
  readonly zeroWireSuppressed: false;
  readonly messageId: string;
  readonly hitIndex: number;
  readonly receiptKey: string;
  readonly targetActorUuid: string;
  readonly senderId: string;
  readonly netDamage: number;
}

export interface AutoApplyRejectedDecision extends AutoApplyDecisionBase {
  readonly eligible: false;
  readonly reason: AutoApplyRejectionReason;
}

export type AutoApplyEligibilityDecision =
  | AutoApplyApprovedDecision
  | AutoApplyRejectedDecision;

export interface AutoApplyAuditOptions {
  readonly userName?: string | null;
  readonly targetIsNpc?: boolean;
  readonly targetHidden?: boolean;
}

export interface AutoApplyAuditRecord {
  readonly receiptKey: string;
  readonly messageId: string;
  readonly hitIndex: number;
  readonly mode: AutoApplyFastPlayMode;
  readonly sourceActorUuid: string | null;
  readonly targetActorUuid: string;
  readonly senderId: string;
  readonly appliedAt: number;
  /** Always `true` for NPC, non-PC, hidden, secret, or unknown actor types. */
  readonly gmOnlyHistory: boolean;
  readonly storageTarget: "gm-local-store" | "pc-actor-flag";
  /** Compatible with `checkUndoDrift` in `module/ux-next/chat/apply-history.ts`. */
  readonly applyHistoryRecord: AppliedUndoRecord;
  /** Compatible with `recordResourceChange` in `module/ux-next/history/resource-history-engine.ts`. */
  readonly resourceHistoryEntry: ResourceHistoryEntryInput;
}

function cleanNonEmptyString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanHitIndex(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isSafeInteger(raw) || raw < 0) {
    return null;
  }
  return Object.is(raw, -0) ? 0 : raw;
}

function cleanOptionalInt(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.trunc(raw);
}

function isKnownMode(raw: unknown): raw is AutoApplyFastPlayMode {
  return typeof raw === "string" && ALLOWED_MODE_SET.has(raw);
}

/**
 * Normalizes any raw setting value to a valid `AutoApplyFastPlayMode`, failing closed to `"off"`.
 */
export function normalizeAutoApplyFastPlayMode(raw: unknown): AutoApplyFastPlayMode {
  return isKnownMode(raw) ? raw : DEFAULT_AUTO_APPLY_FAST_PLAY_MODE;
}

/**
 * Builds a collision-free canonical receipt key from `(messageId, hitIndex, targetActorUuid)`.
 * Returns `null` if any component is missing or invalid.
 */
export function buildAutoApplyReceiptKey(input: AutoApplyReceiptKeyInput): string | null {
  const messageId = cleanNonEmptyString(input.messageId);
  const hitIndex = cleanHitIndex(input.hitIndex);
  const targetActorUuid = cleanNonEmptyString(input.targetActorUuid);
  if (!messageId || hitIndex === null || !targetActorUuid) {
    return null;
  }
  return `${encodeURIComponent(messageId)}::${hitIndex}::${encodeURIComponent(targetActorUuid)}`;
}

/**
 * Bounded FIFO idempotency ledger tracking applied `(messageId, hitIndex, targetActorUuid)`
 * receipt keys so duplicate socket/hook deliveries or reloads never double-apply damage.
 */
export class AutoApplyReceiptLedger implements AutoApplyReceiptLookup {
  readonly #maxEntries: number;
  readonly #entries = new Map<string, AutoApplyReceiptEntry>();

  constructor(maxEntries: number = DEFAULT_AUTO_APPLY_LEDGER_MAX_ENTRIES) {
    this.#maxEntries =
      typeof maxEntries === "number" && Number.isFinite(maxEntries) && maxEntries >= 1
        ? Math.trunc(maxEntries)
        : DEFAULT_AUTO_APPLY_LEDGER_MAX_ENTRIES;
  }

  get maxEntries(): number {
    return this.#maxEntries;
  }

  get size(): number {
    return this.#entries.size;
  }

  has(receiptKey: string): boolean {
    const clean = cleanNonEmptyString(receiptKey);
    if (!clean) return false;
    return this.#entries.has(clean);
  }

  get(receiptKey: string): AutoApplyReceiptEntry | undefined {
    const clean = cleanNonEmptyString(receiptKey);
    if (!clean) return undefined;
    return this.#entries.get(clean);
  }

  /**
   * Inserts a new receipt key if not already present, evicting the oldest FIFO entry when full.
   * Returns `true` when newly recorded, `false` for invalid keys or duplicates.
   */
  record(
    receiptKey: string,
    metadata: {
      readonly messageId?: string | null;
      readonly hitIndex?: number | null;
      readonly targetActorUuid?: string | null;
      readonly recordedAt?: number;
    } = {},
  ): boolean {
    const cleanKey = cleanNonEmptyString(receiptKey);
    if (!cleanKey || this.#entries.has(cleanKey)) {
      return false;
    }
    while (this.#entries.size >= this.#maxEntries) {
      const oldestKey = this.#entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.#entries.delete(oldestKey);
    }
    const recordedAt =
      typeof metadata.recordedAt === "number" && Number.isFinite(metadata.recordedAt)
        ? Math.max(0, Math.trunc(metadata.recordedAt))
        : Date.now();
    const messageId = cleanNonEmptyString(metadata.messageId);
    const hitIndex = cleanHitIndex(metadata.hitIndex);
    const targetActorUuid = cleanNonEmptyString(metadata.targetActorUuid);
    this.#entries.set(cleanKey, {
      receiptKey: cleanKey,
      recordedAt,
      ...(messageId ? { messageId } : {}),
      ...(hitIndex !== null ? { hitIndex } : {}),
      ...(targetActorUuid ? { targetActorUuid } : {}),
    });
    return true;
  }

  /**
   * Atomically checks and claims a receipt key before mutation.
   * Returns `true` if claimed for the first time, `false` if already present or invalid.
   */
  tryClaim(
    receiptKey: string,
    metadata: {
      readonly messageId?: string | null;
      readonly hitIndex?: number | null;
      readonly targetActorUuid?: string | null;
      readonly recordedAt?: number;
    } = {},
  ): boolean {
    return this.record(receiptKey, metadata);
  }

  /**
   * Releases a previously claimed receipt key (e.g., if `Actor#applyDamage` threw before mutating).
   */
  release(receiptKey: string): boolean {
    const clean = cleanNonEmptyString(receiptKey);
    if (!clean) return false;
    return this.#entries.delete(clean);
  }

  clear(): void {
    this.#entries.clear();
  }

  /**
   * Exports a bounded FIFO snapshot suitable for persisting in a client-scoped GM setting.
   */
  toSnapshot(): readonly AutoApplyReceiptEntry[] {
    return Array.from(this.#entries.values());
  }

  /**
   * Restores a bounded FIFO ledger safely from a persisted snapshot (e.g., after reload).
   */
  static fromSnapshot(
    raw: unknown,
    maxEntries: number = DEFAULT_AUTO_APPLY_LEDGER_MAX_ENTRIES,
  ): AutoApplyReceiptLedger {
    const ledger = new AutoApplyReceiptLedger(maxEntries);
    if (!Array.isArray(raw)) return ledger;
    for (const item of raw) {
      if (typeof item === "string") {
        ledger.record(item);
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const receiptKey = cleanNonEmptyString(rec.receiptKey);
      if (!receiptKey) continue;
      ledger.record(receiptKey, {
        messageId: typeof rec.messageId === "string" ? rec.messageId : undefined,
        hitIndex: typeof rec.hitIndex === "number" ? rec.hitIndex : undefined,
        targetActorUuid: typeof rec.targetActorUuid === "string" ? rec.targetActorUuid : undefined,
        recordedAt: typeof rec.recordedAt === "number" ? rec.recordedAt : undefined,
      });
    }
    return ledger;
  }
}

function isTargetHiddenOrSecret(
  target: AutoApplyTargetContext | null | undefined,
  roll: AutoApplyRollContext | null | undefined,
): boolean {
  if (!target) return true;
  if (target.hidden === true) return true;
  if (target.invisibleToAttacker === true) return true;
  if (target.isSecret === true) return true;
  if (target.ownershipLevel === SECRET_VISIBILITY_LEVEL) return true;
  if (target.disposition === SECRET_VISIBILITY_LEVEL) return true;
  if (typeof target.disposition === "string" && target.disposition.trim().toLowerCase() === "secret") {
    return true;
  }
  if (roll?.isBlind === true) return true;
  if (roll?.isSecret === true) return true;
  if (roll?.rollMode === SECRET_VISIBILITY_LEVEL) return true;
  if (typeof roll?.rollMode === "string" && PRIVATE_ROLL_MODES.has(roll.rollMode.trim().toLowerCase())) {
    return true;
  }
  return false;
}

/**
 * Determines whether auto-apply audit/undo records must stay in GM-only storage.
 * Fails closed to `true` for NPCs, non-PCs, hidden/secret targets, and unknown actor types.
 */
export function requiresGmOnlyAutoApplyHistory(
  target: AutoApplyTargetContext | null | undefined,
  roll?: AutoApplyRollContext | null,
): boolean {
  if (!target) return true;
  if (target.isNpc === true) return true;
  if (isTargetHiddenOrSecret(target, roll)) return true;
  if (!isPcActorType(target.actorType)) return true;
  return false;
}

/**
 * Evaluates whether a single `(messageId, hitIndex, targetActorUuid)` hit is eligible for
 * GM-routed authenticated auto-apply under strict fail-closed policy.
 */
export function evaluateAutoApplyEligibility(
  request: AutoApplyEligibilityRequest,
): AutoApplyEligibilityDecision {
  const rawMode = request?.mode;
  const knownMode = isKnownMode(rawMode);
  const mode = knownMode ? rawMode : DEFAULT_AUTO_APPLY_FAST_PLAY_MODE;
  const messageId = cleanNonEmptyString(request?.messageId);
  const sourceActorUuid = cleanNonEmptyString(request?.sourceActor?.actorUuid);
  const targetActorUuid = cleanNonEmptyString(request?.target?.actorUuid);
  const senderId = cleanNonEmptyString(request?.sender?.senderId);
  const senderIsGM = request?.sender?.isGM === true;
  const rawHitIndex = cleanHitIndex(request?.roll?.hitIndex);
  const gmOnlyHistory = requiresGmOnlyAutoApplyHistory(request?.target, request?.roll);
  const label = cleanNonEmptyString(request?.roll?.label);
  const round = cleanOptionalInt(request?.roll?.round);
  const turn = cleanOptionalInt(request?.roll?.turn);
  const netDamage =
    typeof request?.roll?.netDamage === "number" && Number.isFinite(request.roll.netDamage)
      ? request.roll.netDamage
      : null;

  let hitIndex: number | null = rawHitIndex;
  let receiptKey: string | null = null;
  if (request?.receiptKey !== undefined) {
    receiptKey = cleanNonEmptyString(request.receiptKey);
    const hitIndexOmitted =
      request?.roll?.hitIndex === undefined || request?.roll?.hitIndex === null;
    if (hitIndex === null && hitIndexOmitted && receiptKey !== null) {
      hitIndex = 0;
    }
  } else {
    receiptKey = buildAutoApplyReceiptKey({
      messageId,
      hitIndex: rawHitIndex,
      targetActorUuid,
    });
  }

  const reject = (
    reason: AutoApplyRejectionReason,
    message: string,
    overrides: {
      readonly requiresConfirmation?: AutoApplyConfirmationRequirement;
      readonly zeroWireSuppressed?: boolean;
    } = {},
  ): AutoApplyRejectedDecision => ({
    eligible: false,
    reason,
    message,
    mode,
    requiresConfirmation: overrides.requiresConfirmation ?? null,
    zeroWireSuppressed: overrides.zeroWireSuppressed ?? false,
    gmOnlyHistory,
    messageId,
    hitIndex,
    receiptKey,
    sourceActorUuid,
    targetActorUuid,
    senderId,
    senderIsGM,
    netDamage,
    label,
    round,
    turn,
  });

  // 1. Mode gate (fail closed: default "off" and unknown/missing modes always deny).
  if (!knownMode) {
    return reject("mode-invalid", "Auto-apply denied: mode is missing or invalid.");
  }
  if (mode === "off") {
    return reject("mode-off", "Auto-apply is disabled (mode is off).");
  }

  // 2. Primary active GM client gate.
  if (request.activeGmIsSelf !== true) {
    return reject(
      "not-active-primary-gm",
      "Auto-apply denied: only the active primary GM client may execute mutations.",
    );
  }

  // 3. Required identifiers & receipt key gate.
  if (!messageId) {
    return reject("missing-message-id", "Auto-apply denied: missing chat messageId.");
  }
  if (!targetActorUuid) {
    return reject("missing-target-uuid", "Auto-apply denied: missing targetActorUuid.");
  }
  if (!receiptKey || hitIndex === null) {
    return reject("missing-receipt-key", "Auto-apply denied: missing or invalid receiptKey.");
  }

  // 4. Server-authenticated sender identity gate (never trusts payload userId).
  if (!senderId) {
    return reject("missing-sender", "Auto-apply denied: missing server-authenticated senderId.");
  }
  if (mode === "gm-only" && !senderIsGM) {
    return reject(
      "sender-not-gm",
      "Auto-apply denied: gm-only mode allows only GM-originated rolls.",
    );
  }
  if (mode === "authenticated-owner") {
    const ownedBySender = sourceActorUuid !== null && request.sourceActor?.isOwnedBySender === true;
    if (!senderIsGM && !ownedBySender) {
      return reject(
        "sender-not-owner",
        "Auto-apply denied: authenticated sender must own an identifiable source actor.",
      );
    }
  }

  // 5. Zero-Wire privacy gate (evaluated before ledger lookup to avoid probing leaks).
  const targetPrivate = isTargetHiddenOrSecret(request.target, request.roll);
  if (targetPrivate) {
    if (!senderIsGM) {
      return reject(
        "target-hidden-zero-wire",
        "Auto-apply suppressed for hidden, invisible, or SECRET target on non-GM roll.",
        { zeroWireSuppressed: true },
      );
    }
    if (request.allowHiddenTargetMutation === false) {
      return reject(
        "target-hidden-policy-disabled",
        "Auto-apply skipped: automatic hidden-target mutation is disabled by table policy.",
      );
    }
  }

  // 6. Self-damage confirmation guard.
  if (sourceActorUuid !== null && targetActorUuid === sourceActorUuid && request.selfDamageConfirmed !== true) {
    return reject(
      "self-damage-requires-confirmation",
      "Auto-apply paused: self-damage requires explicit confirmation.",
      { requiresConfirmation: "self-damage" },
    );
  }

  // 7. Strict idempotency gate.
  if (request.receiptLedger?.has(receiptKey) === true) {
    return reject(
      "duplicate-receipt",
      "Auto-apply skipped: receiptKey has already been applied.",
    );
  }

  // 8. Ambiguous roll & damage conservation gates.
  const roll = request.roll;
  if (!roll) {
    return reject("attack-hit-ambiguous", "Auto-apply denied: missing roll context.");
  }

  if (roll.criticalStatus !== undefined && roll.criticalStatus !== null) {
    if (roll.criticalStatus === "threat") {
      return reject(
        "critical-unconfirmed",
        "Auto-apply deferred: critical threat is unconfirmed/pending.",
      );
    }
    if (!ALLOWED_CRITICAL_STATUSES.has(roll.criticalStatus)) {
      return reject(
        "critical-status-ambiguous",
        "Auto-apply denied: unrecognized critical confirmation status.",
      );
    }
  }

  if (roll.saveStatus !== undefined && roll.saveStatus !== null && !ALLOWED_SAVE_STATUSES.has(roll.saveStatus)) {
    return reject(
      "save-status-ambiguous",
      "Auto-apply denied: unrecognized saving throw status.",
    );
  }
  if (roll.hasUnresolvedSave === true || roll.saveStatus === "pending") {
    return reject(
      "save-unresolved",
      "Auto-apply deferred: saving throw is unresolved.",
    );
  }
  if (roll.saveStatus === "negated") {
    return reject(
      "save-negated",
      "Auto-apply skipped: damage was negated by saving throw.",
    );
  }
  if (roll.saveForHalf === true && roll.saveStatus !== "failed" && roll.saveStatus !== "saved") {
    return reject(
      "save-unresolved",
      "Auto-apply deferred: save-for-half target has not resolved its save.",
    );
  }

  if (roll.hit === false) {
    return reject("attack-missed", "Auto-apply skipped: attack missed.");
  }
  const hasResolvedSaveSpell =
    roll.saveForHalf === true && (roll.saveStatus === "failed" || roll.saveStatus === "saved");
  if (roll.hit !== true && roll.isAutoHit !== true && !hasResolvedSaveSpell) {
    return reject(
      "attack-hit-ambiguous",
      "Auto-apply denied: attack hit outcome is ambiguous.",
    );
  }

  if (netDamage === null) {
    return reject("damage-non-finite", "Auto-apply denied: net damage must be a finite number.");
  }
  if (netDamage <= 0) {
    return reject("damage-non-positive", "Auto-apply skipped: net damage must be greater than 0.");
  }

  return {
    eligible: true,
    reason: null,
    message: "Auto-apply eligible.",
    mode,
    requiresConfirmation: null,
    zeroWireSuppressed: false,
    gmOnlyHistory,
    messageId,
    hitIndex,
    receiptKey,
    sourceActorUuid,
    targetActorUuid,
    senderId,
    senderIsGM,
    netDamage,
    label,
    round,
    turn,
  };
}

function pushHpPatch(
  changes: ResourceChangePatch[],
  key: "hp.value" | "hp.temp" | "hp.nonlethal" | "vigor.value" | "vigor.temp" | "wounds.value",
  label: string,
  before: number | undefined,
  after: number | undefined,
): void {
  if (typeof before !== "number" || !Number.isFinite(before)) return;
  if (typeof after !== "number" || !Number.isFinite(after)) return;
  if (before === after) return;
  changes.push({ category: "hp", key, label, before, after });
}

function pushPoolPatches(
  changes: ResourceChangePatch[],
  poolKind: "dr" | "er",
  beforeMap: Readonly<Record<string, number>> | undefined,
  afterMap: Readonly<Record<string, number>> | undefined,
): void {
  if (!beforeMap && !afterMap) return;
  const poolIds = new Set<string>([
    ...Object.keys(beforeMap ?? {}),
    ...Object.keys(afterMap ?? {}),
  ]);
  const keyPrefix = poolKind === "er" ? "erPool" : "drPool";
  const label = poolKind === "er" ? "ER Pool" : "DR Pool";
  for (const poolId of poolIds) {
    if (!poolId || FORBIDDEN_OBJECT_KEYS.has(poolId)) continue;
    if (poolId.split(".").some((seg) => FORBIDDEN_OBJECT_KEYS.has(seg))) continue;
    const hasBefore = Boolean(beforeMap && Object.prototype.hasOwnProperty.call(beforeMap, poolId));
    const hasAfter = Boolean(afterMap && Object.prototype.hasOwnProperty.call(afterMap, poolId));
    if (!hasBefore || !hasAfter) continue;
    const beforeVal = beforeMap![poolId];
    const afterVal = afterMap![poolId];
    if (typeof beforeVal !== "number" || !Number.isFinite(beforeVal)) continue;
    if (typeof afterVal !== "number" || !Number.isFinite(afterVal)) continue;
    if (beforeVal === afterVal) continue;
    changes.push({
      category: "defensePool",
      key: `${keyPrefix}.${poolId}`,
      label,
      poolKind,
      poolId,
      before: beforeVal,
      after: afterVal,
    });
  }
}

function buildResourceChangesFromSnapshots(
  before: ActorHealthSnapshot,
  after: ActorHealthSnapshot,
): readonly ResourceChangePatch[] {
  const changes: ResourceChangePatch[] = [];
  pushHpPatch(changes, "hp.value", "HP", before.hp, after.hp);
  pushHpPatch(changes, "hp.temp", "Temp HP", before.temp, after.temp);
  pushHpPatch(changes, "hp.nonlethal", "Nonlethal", before.nonlethal, after.nonlethal);
  pushHpPatch(changes, "vigor.value", "Vigor", before.vigor, after.vigor);
  pushHpPatch(changes, "vigor.temp", "Temp Vigor", before.tempVigor, after.tempVigor);
  pushHpPatch(changes, "wounds.value", "Wounds", before.wounds, after.wounds);
  pushPoolPatches(changes, "dr", before.defensePools, after.defensePools);
  pushPoolPatches(changes, "er", before.erDefensePools, after.erDefensePools);
  return changes;
}

/**
 * Generates an audit record compatible with both `apply-history.ts` (`AppliedUndoRecord`)
 * and `resource-history-engine.ts` (`ResourceHistoryEntryInput`) for an approved auto-apply hit.
 * Returns `null` if the decision is not eligible or if `undoReceipt` lacks an entry for the target.
 */
export function buildAutoApplyAuditRecord(
  decision: AutoApplyEligibilityDecision,
  undoReceipt: AppliedUndoRecord,
  options: AutoApplyAuditOptions = {},
): AutoApplyAuditRecord | null {
  if (!decision.eligible) return null;
  if (!undoReceipt || !Array.isArray(undoReceipt.entries)) return null;

  const targetEntry = undoReceipt.entries.find(
    (entry) =>
      entry !== null
      && typeof entry === "object"
      && entry.actorUuid === decision.targetActorUuid,
  );
  if (!targetEntry) return null;
  if (!targetEntry.before || typeof targetEntry.before !== "object") return null;
  if (!targetEntry.after || typeof targetEntry.after !== "object") return null;

  const gmOnlyHistory =
    decision.gmOnlyHistory === true
    || options.targetIsNpc === true
    || options.targetHidden === true;

  const appliedAt =
    typeof undoReceipt.appliedAt === "number" && Number.isFinite(undoReceipt.appliedAt)
      ? Math.max(0, Math.trunc(undoReceipt.appliedAt))
      : Date.now();

  const applyHistoryRecord: AppliedUndoRecord = {
    buttonKey: cleanNonEmptyString(undoReceipt.buttonKey) ?? decision.receiptKey,
    appliedAt,
    messageId: decision.messageId,
    ...(undoReceipt.appliedOpIds ? { appliedOpIds: [...undoReceipt.appliedOpIds] } : {}),
    entries: [{
      actorUuid: targetEntry.actorUuid,
      before: targetEntry.before,
      after: targetEntry.after,
    }],
  };

  const baseLabel = decision.label
    ? `Auto-Apply: ${decision.label}`
    : `Auto-Apply (${decision.netDamage})`;
  const label = sanitizeHistoryText(baseLabel, MAX_ENTRY_LABEL_LENGTH) || "Auto-Apply";
  const userName = options.userName
    ? sanitizeHistoryText(options.userName, MAX_USER_NAME_LENGTH) || null
    : null;
  const changes = buildResourceChangesFromSnapshots(targetEntry.before, targetEntry.after);
  if (changes.length === 0) return null;

  const resourceHistoryEntry: ResourceHistoryEntryInput = {
    id: sanitizeHistoryText(`aa-${decision.receiptKey}`, MAX_ID_LENGTH),
    timestamp: appliedAt,
    label,
    actorUuid: decision.targetActorUuid,
    userId: decision.senderId,
    userName,
    round: decision.round,
    turn: decision.turn,
    source: AUTO_APPLY_HISTORY_SOURCE,
    changes,
  };

  return {
    receiptKey: decision.receiptKey,
    messageId: decision.messageId,
    hitIndex: decision.hitIndex,
    mode: decision.mode,
    sourceActorUuid: decision.sourceActorUuid,
    targetActorUuid: decision.targetActorUuid,
    senderId: decision.senderId,
    appliedAt,
    gmOnlyHistory,
    storageTarget: gmOnlyHistory ? "gm-local-store" : "pc-actor-flag",
    applyHistoryRecord,
    resourceHistoryEntry,
  };
}
