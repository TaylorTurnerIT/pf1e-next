/**
 * Pure-TS Per-Character Combat & Resource Undo/Redo History Engine.
 *
 * Covers combat & consumable resources ONLY:
 * - Health pools: `hp.value`, `hp.temp`, `hp.nonlethal`, `vigor.value`, `vigor.temp`, `wounds.value`
 * - Finite defense pools: DR (`drPoolRemaining`) and ER (`erPoolRemaining`)
 * - Spell slots & prepared counts
 * - Item / ability charges (`system.uses.value`)
 * - Ammunition & consumable quantities (`system.quantity`)
 * - Conditions / statuses, active buff toggles, and combat stances
 *
 * Excluded by design: biography/notes edits, freeform inventory organization, feat/class/archetype
 * swaps, giant HTML descriptions, and derived-only recalculations.
 *
 * Privacy contract (Review Addendum 2026-12-13 & Zero-Wire L7.1):
 * - PC actors (`type === "character"`) persist minimized history under `flags["pf1-next"].resourceHistory`.
 * - NPC actors (`type !== "character"`) MUST NEVER write history into `actor.flags` or any
 *   world/user DB-replicated setting; live callers store NPC history exclusively in a
 *   `scope: "client"` GM-only store (`pf1-next.gmNpcResourceHistory`, `window.localStorage`).
 */

import {
  buildFoundryFlagMapReplacePatch,
  encodeFoundryFlagKey,
} from "../../combat-next/target-defense-adapter";
import {
  checkUndoDrift,
  type ActorHealthSnapshot,
} from "../chat/apply-history";
import { formatLocalTime } from "../formatters";

export const RESOURCE_HISTORY_LIMIT = 40;
export const RESOURCE_HISTORY_VERSION = 1;
export const RESOURCE_HISTORY_FLAG_SCOPE = "pf1-next";
export const RESOURCE_HISTORY_FLAG_KEY = "resourceHistory";
export const RESOURCE_HISTORY_FLAG_PATH = `flags.${RESOURCE_HISTORY_FLAG_SCOPE}.${RESOURCE_HISTORY_FLAG_KEY}`;
export const GM_NPC_RESOURCE_HISTORY_SETTING = "gmNpcResourceHistory";
export const HISTORY_REPLAY_UPDATE_OPTION = "pf1NextHistoryReplay";
export const RESOURCE_HISTORY_APP_ID = "pf1-next-resource-history";
export const RESOURCE_HISTORY_TEMPLATE = "systems/pf1-next/templates/ux-next/resource-history.hbs";

/**
 * Clean outer window configuration without the Foundry `"themed"` class so light/dark CSS
 * follows PF1e-Next design tokens cleanly.
 */
export const RESOURCE_HISTORY_APP_CONFIG = Object.freeze({
  id: RESOURCE_HISTORY_APP_ID,
  template: RESOURCE_HISTORY_TEMPLATE,
  classes: Object.freeze(["pf1n-app", "is-shell-managed", "pf1-next-resource-history-window"]),
});

export const MAX_ENTRY_LABEL_LENGTH = 96;
export const MAX_FIELD_LABEL_LENGTH = 64;
export const MAX_USER_NAME_LENGTH = 40;
export const MAX_SOURCE_LENGTH = 24;
export const MAX_CHANGES_PER_ENTRY = 32;
export const MAX_ID_LENGTH = 128;

export const ALLOWED_RESOURCE_CATEGORIES = Object.freeze([
  "hp",
  "spellSlot",
  "itemUses",
  "ammo",
  "condition",
  "buff",
  "stance",
  "defensePool",
] as const);

export type ResourceCategory = (typeof ALLOWED_RESOURCE_CATEGORIES)[number];
export type ResourcePrimitiveValue = number | boolean | null;
export type ResourceDirection = "undo" | "redo";
export type SpellSlotField = "value" | "max" | "prepared";
export type ResourceUndoKind = "hp" | "item-use" | "spell-slot" | "pool";

const ALLOWED_UNDO_KINDS = new Set<string>(["hp", "item-use", "spell-slot", "pool"]);

const ALLOWED_CATEGORY_SET = new Set<string>(ALLOWED_RESOURCE_CATEGORIES);

const ALLOWED_HP_KEYS = new Set<string>([
  "hp.value",
  "hp.temp",
  "hp.nonlethal",
  "vigor.value",
  "vigor.temp",
  "wounds.value",
]);

const NON_NEGATIVE_HP_KEYS = new Set<string>([
  "hp.temp",
  "hp.nonlethal",
  "vigor.temp",
]);

const FORBIDDEN_OBJECT_KEYS = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Checks that a single dynamic path segment is non-empty, dot-free, whitespace-free,
 * and not a prototype-pollution key (`__proto__`, `constructor`, `prototype`).
 */
export function isSafeHistoryPathSegment(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ID_LENGTH) return false;
  if (trimmed.includes(".") || /\s/.test(trimmed)) return false;
  return !FORBIDDEN_OBJECT_KEYS.has(trimmed);
}

function sanitizeSafeSegment(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, MAX_ID_LENGTH);
  if (!isSafeHistoryPathSegment(trimmed)) return undefined;
  return trimmed;
}

function sanitizePoolId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, MAX_ID_LENGTH);
  if (!trimmed || FORBIDDEN_OBJECT_KEYS.has(trimmed)) return undefined;
  if (trimmed.split(".").some((seg) => FORBIDDEN_OBJECT_KEYS.has(seg))) return undefined;
  return trimmed;
}

export interface ResourceChangePatch {
  readonly category: ResourceCategory;
  /** Canonical dot-safe key referencing the mutated resource field. */
  readonly key: string;
  /** Optional short display label (HTML stripped, truncated). */
  readonly label?: string;
  /** Target embedded item ID for `itemUses`, `ammo`, or `buff` mutations. */
  readonly itemId?: string;
  /** Spellbook key for `spellSlot` mutations. */
  readonly spellbook?: string;
  /** Spell level (0–9) for `spellSlot` mutations. */
  readonly spellLevel?: number;
  /** Spell slot subfield (`value`, `max`, or `prepared`). */
  readonly slotField?: SpellSlotField;
  /** Condition or stance identifier. */
  readonly stateId?: string;
  /** Defense pool type (`dr` or `er`) for `defensePool` mutations. */
  readonly poolKind?: "dr" | "er";
  /** Encoded or raw defense pool identifier. */
  readonly poolId?: string;
  /** Primitive value before mutation. */
  readonly before: ResourcePrimitiveValue;
  /** Primitive value after mutation. */
  readonly after: ResourcePrimitiveValue;
}

export interface ResourceHistoryEntry {
  readonly id: string;
  readonly timestamp: number;
  readonly label: string;
  readonly actorUuid: string;
  readonly userId: string | null;
  readonly userName: string | null;
  readonly round: number | null;
  readonly turn: number | null;
  readonly source: string;
  readonly changes: readonly ResourceChangePatch[];
  /** Optional per-row reversible metadata (backwards-compatible). */
  readonly undoable?: boolean;
  readonly undone?: boolean;
  readonly undoKind?: ResourceUndoKind;
  readonly itemId?: string;
  readonly spellbookKey?: string;
  readonly spellLevel?: string;
  readonly delta?: number;
  readonly previousValue?: number;
}

export interface ResourceHistoryEntryInput {
  readonly id?: string;
  readonly timestamp?: number;
  readonly label: string;
  readonly actorUuid: string;
  readonly userId?: string | null;
  readonly userName?: string | null;
  readonly round?: number | null;
  readonly turn?: number | null;
  readonly source?: string;
  readonly changes?: readonly ResourceChangePatch[];
  /** Optional per-row reversible metadata (backwards-compatible). */
  readonly undoable?: boolean;
  readonly undone?: boolean;
  readonly undoKind?: ResourceUndoKind;
  readonly itemId?: string;
  readonly spellbookKey?: string;
  readonly spellLevel?: string;
  readonly delta?: number;
  readonly previousValue?: number;
}

export interface ResourceHistoryState {
  readonly version: typeof RESOURCE_HISTORY_VERSION;
  readonly actorUuid: string;
  readonly undoStack: readonly ResourceHistoryEntry[];
  readonly redoStack: readonly ResourceHistoryEntry[];
}

export type ResourceSnapshotMap = Readonly<Record<string, ResourcePrimitiveValue | undefined>>;

export interface ResourceDriftWarning {
  readonly key: string;
  readonly category: ResourceCategory;
  readonly label: string;
  readonly expected: ResourcePrimitiveValue;
  readonly actual: ResourcePrimitiveValue | undefined;
  readonly vanishedPool: boolean;
  readonly message: string;
}

export interface ResourceDriftReport {
  readonly hasDrift: boolean;
  readonly driftedKeys: readonly string[];
  readonly warnings: readonly ResourceDriftWarning[];
}

export interface PlannedResourcePatch {
  readonly change: ResourceChangePatch;
  readonly previousCurrent: ResourcePrimitiveValue | undefined;
  readonly targetValue: ResourcePrimitiveValue;
  readonly delta: number | null;
  readonly skippedVanishedPool: boolean;
}

export interface ResourceHistoryStepPlan {
  readonly ok: boolean;
  readonly direction: ResourceDirection;
  readonly entry: ResourceHistoryEntry | null;
  readonly nextState: ResourceHistoryState;
  readonly drift: ResourceDriftReport;
  readonly patches: readonly PlannedResourcePatch[];
  readonly summary: string;
  readonly warningMessage: string | null;
}

export interface ResourceHistoryJumpPlan {
  readonly ok: boolean;
  readonly direction: ResourceDirection | null;
  readonly stepCount: number;
  readonly targetEntryId: string;
  readonly nextState: ResourceHistoryState;
  readonly drift: ResourceDriftReport;
  readonly patches: readonly PlannedResourcePatch[];
  readonly warningMessage: string | null;
}

export interface ResourceHistoryEntryUndoPlan {
  readonly ok: boolean;
  readonly reason: "not-found" | "already-undone" | "not-undoable" | null;
  readonly entry: ResourceHistoryEntry | null;
  readonly refundEntry: ResourceHistoryEntry | null;
  readonly nextState: ResourceHistoryState;
  readonly drift: ResourceDriftReport;
  readonly patches: readonly PlannedResourcePatch[];
  readonly summary: string;
  readonly warningMessage: string | null;
}

export interface ResourceHistoryRowView {
  readonly id: string;
  readonly stack: "undo" | "redo";
  readonly isUndo: boolean;
  readonly isRedo: boolean;
  readonly isTop: boolean;
  readonly showJumpButton: boolean;
  readonly canUndo: boolean;
  readonly undone: boolean;
  readonly undoKind?: ResourceUndoKind;
  readonly label: string;
  readonly deltaSummary: string;
  readonly deltaTone: "danger" | "ok" | "neutral";
  readonly isNegativeDelta: boolean;
  readonly isPositiveDelta: boolean;
  readonly source: string;
  readonly userLabel: string;
  readonly timeLabel: string;
  readonly combatLabel: string;
  readonly hasCombatInfo: boolean;
  readonly changeCount: number;
}

export interface ResourceHistoryViewModel {
  readonly authorized: boolean;
  readonly deniedReason: string | null;
  readonly actorUuid: string;
  readonly actorName: string;
  readonly isNpc: boolean;
  readonly storageLabel: string;
  readonly storageTooltip: string;
  readonly maxEntries: number;
  readonly undoCount: number;
  readonly redoCount: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly nextUndoLabel: string;
  readonly nextRedoLabel: string;
  readonly hasEntries: boolean;
  readonly hasUndoEntries: boolean;
  readonly hasRedoEntries: boolean;
  readonly undoEntries: readonly ResourceHistoryRowView[];
  readonly redoEntries: readonly ResourceHistoryRowView[];
  readonly lastWarning: string | null;
  readonly hasWarning: boolean;
}

export interface KeyEventLike {
  readonly key?: string;
  readonly code?: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly defaultPrevented?: boolean;
  readonly target?: EventTargetLike | null;
}

export interface EventTargetLike {
  readonly tagName?: string | null;
  readonly isContentEditable?: boolean;
  readonly getAttribute?: (name: string) => string | null;
  readonly closest?: (selector: string) => EventTargetLike | null;
}

let entrySeqCounter = 0;

function nextEntryId(timestamp: number): string {
  entrySeqCounter = (entrySeqCounter + 1) % 1_000_000;
  return `rh-${timestamp.toString(36)}-${entrySeqCounter.toString(36)}`;
}

/**
 * Strips HTML markup, collapses whitespace, and caps length for strict field minimization.
 */
export function sanitizeHistoryText(raw: unknown, maxLength: number): string {
  if (typeof raw !== "string") {
    if (raw === null || raw === undefined) return "";
    if (typeof raw === "number" || typeof raw === "boolean") {
      return String(raw).slice(0, Math.max(0, maxLength));
    }
    return "";
  }
  const stripped = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length <= maxLength) return stripped;
  if (maxLength <= 1) return stripped.slice(0, Math.max(0, maxLength));
  return `${stripped.slice(0, maxLength - 1).trimEnd()}…`;
}

function sanitizeOptionalId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.trim().slice(0, MAX_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : undefined;
}

function toPrimitiveValue(raw: unknown): ResourcePrimitiveValue | undefined {
  if (raw === null) return null;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Object.is(raw, -0) ? 0 : raw;
  }
  return undefined;
}

function toOptionalFiniteInt(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.trunc(raw);
}

/**
 * Checks whether an actor type represents a player character (`"character"`).
 * All other actor types (e.g., `"npc"`, `"hazard"`) are routed to GM-only storage.
 */
export function isPcActorType(actorType: unknown): boolean {
  return actorType === "character";
}

/**
 * Strictly checks GM privilege on a user-like object.
 */
export function isGmUser(user: { readonly isGM?: unknown } | null | undefined): boolean {
  return user?.isGM === true;
}

/**
 * Enforces privacy-split access control:
 * - PC actors: GM or actor owner.
 * - NPC actors: GM ONLY (even if `isOwner` is true, non-GM clients are denied).
 */
export function canAccessActorHistory(input: {
  readonly actorType: unknown;
  readonly isOwner: boolean;
  readonly isGm: boolean;
}): boolean {
  if (isPcActorType(input.actorType)) {
    return input.isGm === true || input.isOwner === true;
  }
  return input.isGm === true;
}

/**
 * Dot-free key encoding for storing per-actor NPC history in client-scoped GM-only maps.
 * Prefixes with the encoded `worldId` when provided so multiple worlds on the same origin
 * never collide in `window.localStorage`.
 */
export function encodeHistoryStorageKey(actorUuid: string, worldId?: string | null): string {
  const encodedActor = encodeFoundryFlagKey(actorUuid);
  const cleanWorld = typeof worldId === "string" ? worldId.trim() : "";
  if (!cleanWorld) return encodedActor;
  return `${encodeFoundryFlagKey(cleanWorld)}:${encodedActor}`;
}

/**
 * Creates a clean empty history state for an actor.
 */
export function createEmptyHistoryState(actorUuid: string): ResourceHistoryState {
  return {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: sanitizeHistoryText(actorUuid, MAX_ID_LENGTH) || "unknown",
    undoStack: [],
    redoStack: [],
  };
}

function sanitizeChangePatch(raw: unknown): ResourceChangePatch | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const category = typeof rec.category === "string" ? rec.category : "";
  if (!ALLOWED_CATEGORY_SET.has(category)) return null;

  const key = sanitizeHistoryText(rec.key, MAX_ID_LENGTH);
  if (!key) return null;
  if (key.split(".").some((seg) => FORBIDDEN_OBJECT_KEYS.has(seg))) return null;

  if (category === "hp" && !ALLOWED_HP_KEYS.has(key)) return null;

  const before = toPrimitiveValue(rec.before);
  const after = toPrimitiveValue(rec.after);
  if (before === undefined || after === undefined) return null;
  if (before === after) return null;

  const label = sanitizeHistoryText(rec.label, MAX_FIELD_LABEL_LENGTH);
  const itemId = sanitizeSafeSegment(rec.itemId);
  const spellbook = sanitizeSafeSegment(rec.spellbook);
  const stateId = sanitizeSafeSegment(rec.stateId);
  const poolId = sanitizePoolId(rec.poolId);
  const spellLevel = typeof rec.spellLevel === "number" && Number.isFinite(rec.spellLevel)
    ? Math.max(0, Math.min(9, Math.trunc(rec.spellLevel)))
    : undefined;
  const slotField: SpellSlotField | undefined =
    rec.slotField === "value" || rec.slotField === "max" || rec.slotField === "prepared"
      ? rec.slotField
      : undefined;
  const poolKind: "dr" | "er" | undefined =
    rec.poolKind === "dr" || rec.poolKind === "er" ? rec.poolKind : undefined;

  if (category === "spellSlot" && (!spellbook || spellLevel === undefined)) return null;
  if ((category === "condition" || category === "stance") && !stateId) return null;
  if ((category === "itemUses" || category === "ammo" || category === "buff") && !itemId) return null;

  return {
    category: category as ResourceCategory,
    key,
    ...(label ? { label } : {}),
    ...(itemId ? { itemId } : {}),
    ...(spellbook ? { spellbook } : {}),
    ...(spellLevel !== undefined ? { spellLevel } : {}),
    ...(slotField ? { slotField } : {}),
    ...(stateId ? { stateId } : {}),
    ...(poolKind ? { poolKind } : {}),
    ...(poolId ? { poolId } : {}),
    before,
    after,
  };
}

function parseSpellLevelIndex(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.trunc(raw);
    return n >= 0 && n <= 9 ? n : undefined;
  }
  if (typeof raw === "string") {
    const match = raw.trim().match(/^(?:spell)?([0-9])$/i);
    if (match) return Number(match[1]);
  }
  return undefined;
}

function synthesizeChangeFromUndoMetadata(rec: Record<string, unknown>): ResourceChangePatch | null {
  const undoKind = typeof rec.undoKind === "string" && ALLOWED_UNDO_KINDS.has(rec.undoKind)
    ? (rec.undoKind as ResourceUndoKind)
    : undefined;
  if (!undoKind) return null;

  const delta = typeof rec.delta === "number" && Number.isFinite(rec.delta) ? rec.delta : undefined;
  const previousValue = typeof rec.previousValue === "number" && Number.isFinite(rec.previousValue)
    ? rec.previousValue
    : undefined;
  if (delta === undefined || delta === 0 || previousValue === undefined) return null;

  const afterValue = previousValue + delta;
  const label = sanitizeHistoryText(rec.label, MAX_FIELD_LABEL_LENGTH) || undefined;

  switch (undoKind) {
    case "hp":
      return sanitizeChangePatch({
        category: "hp",
        key: "hp.value",
        label: label ?? "HP",
        before: previousValue,
        after: afterValue,
      });
    case "item-use": {
      const itemId = sanitizeSafeSegment(rec.itemId);
      if (!itemId) return null;
      return sanitizeChangePatch({
        category: "itemUses",
        key: `item:${itemId}:uses`,
        label,
        itemId,
        before: previousValue,
        after: afterValue,
      });
    }
    case "spell-slot": {
      const spellbook = sanitizeSafeSegment(rec.spellbookKey);
      const spellLevel = parseSpellLevelIndex(rec.spellLevel);
      if (!spellbook || spellLevel === undefined) return null;
      return sanitizeChangePatch({
        category: "spellSlot",
        key: `spell:${spellbook}:spell${spellLevel}`,
        label,
        spellbook,
        spellLevel,
        slotField: "value",
        before: previousValue,
        after: afterValue,
      });
    }
    case "pool": {
      const itemId = sanitizeSafeSegment(rec.itemId);
      if (itemId) {
        return sanitizeChangePatch({
          category: "itemUses",
          key: `item:${itemId}:uses`,
          label,
          itemId,
          before: previousValue,
          after: afterValue,
        });
      }
      return null;
    }
  }
}

/**
 * Validates and minimizes a single history entry, discarding invalid categories,
 * no-op changes, and any non-primitive bloat (descriptions, embedded HTML, extra fields).
 */
export function minimizeHistoryEntry(
  input: ResourceHistoryEntryInput | Record<string, unknown>,
): ResourceHistoryEntry | null {
  if (!input || typeof input !== "object") return null;
  const rec = input as Record<string, unknown>;
  const rawChanges = Array.isArray(rec.changes) ? rec.changes : [];
  const changes: ResourceChangePatch[] = [];
  for (const rawChange of rawChanges) {
    if (changes.length >= MAX_CHANGES_PER_ENTRY) break;
    const cleaned = sanitizeChangePatch(rawChange);
    if (cleaned) changes.push(cleaned);
  }
  if (changes.length === 0) {
    const synthesized = synthesizeChangeFromUndoMetadata(rec);
    if (synthesized) changes.push(synthesized);
  }
  if (changes.length === 0) return null;

  const actorUuid = sanitizeHistoryText(rec.actorUuid, MAX_ID_LENGTH) || "unknown";
  const timestamp = typeof rec.timestamp === "number" && Number.isFinite(rec.timestamp)
    ? Math.max(0, Math.trunc(rec.timestamp))
    : Date.now();
  const id = sanitizeOptionalId(rec.id) ?? nextEntryId(timestamp);
  const label = sanitizeHistoryText(rec.label, MAX_ENTRY_LABEL_LENGTH)
    || summarizeChanges(changes);
  const userId = sanitizeOptionalId(rec.userId) ?? null;
  const userName = sanitizeHistoryText(rec.userName, MAX_USER_NAME_LENGTH) || null;
  const round = toOptionalFiniteInt(rec.round);
  const turn = toOptionalFiniteInt(rec.turn);
  const source = sanitizeHistoryText(rec.source, MAX_SOURCE_LENGTH) || "sheet";

  const undoable = typeof rec.undoable === "boolean" ? rec.undoable : undefined;
  const undone = typeof rec.undone === "boolean" ? rec.undone : undefined;
  const undoKind = typeof rec.undoKind === "string" && ALLOWED_UNDO_KINDS.has(rec.undoKind)
    ? (rec.undoKind as ResourceUndoKind)
    : undefined;
  const itemId = sanitizeSafeSegment(rec.itemId);
  const spellbookKey = sanitizeSafeSegment(rec.spellbookKey);
  const spellLevelStr = sanitizeSafeSegment(
    typeof rec.spellLevel === "number" && Number.isFinite(rec.spellLevel)
      ? String(Math.trunc(rec.spellLevel))
      : rec.spellLevel,
  );
  const delta = typeof rec.delta === "number" && Number.isFinite(rec.delta)
    ? (Object.is(rec.delta, -0) ? 0 : rec.delta)
    : undefined;
  const previousValue = typeof rec.previousValue === "number" && Number.isFinite(rec.previousValue)
    ? (Object.is(rec.previousValue, -0) ? 0 : rec.previousValue)
    : undefined;

  return {
    id,
    timestamp,
    label,
    actorUuid,
    userId,
    userName,
    round,
    turn,
    source,
    changes,
    ...(undoable !== undefined ? { undoable } : {}),
    ...(undone !== undefined ? { undone } : {}),
    ...(undoKind !== undefined ? { undoKind } : {}),
    ...(itemId !== undefined ? { itemId } : {}),
    ...(spellbookKey !== undefined ? { spellbookKey } : {}),
    ...(spellLevelStr !== undefined ? { spellLevel: spellLevelStr } : {}),
    ...(delta !== undefined ? { delta } : {}),
    ...(previousValue !== undefined ? { previousValue } : {}),
  };
}

/**
 * Normalizes persisted history state from a flag or GM setting into a bounded, validated buffer.
 */
export function normalizeHistoryState(
  raw: unknown,
  actorUuid: string,
  maxEntries: number = RESOURCE_HISTORY_LIMIT,
): ResourceHistoryState {
  const limit = Math.max(1, Math.trunc(maxEntries));
  const cleanActorUuid = sanitizeHistoryText(actorUuid, MAX_ID_LENGTH) || "unknown";
  if (!raw || typeof raw !== "object") {
    return createEmptyHistoryState(cleanActorUuid);
  }
  const rec = raw as Record<string, unknown>;
  const rawUndo = Array.isArray(rec.undoStack) ? rec.undoStack : [];
  const rawRedo = Array.isArray(rec.redoStack) ? rec.redoStack : [];

  const undoStack: ResourceHistoryEntry[] = [];
  for (const item of rawUndo) {
    const clean = minimizeHistoryEntry(item as Record<string, unknown>);
    if (clean) undoStack.push(clean);
  }
  const redoStack: ResourceHistoryEntry[] = [];
  for (const item of rawRedo) {
    const clean = minimizeHistoryEntry(item as Record<string, unknown>);
    if (clean) redoStack.push(clean);
  }

  const trimmedUndo = undoStack.length > limit
    ? undoStack.slice(undoStack.length - limit)
    : undoStack;
  const redoBudget = Math.max(0, limit - trimmedUndo.length);
  const trimmedRedo = redoStack.length > redoBudget
    ? redoStack.slice(redoStack.length - redoBudget)
    : redoStack;

  return {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: cleanActorUuid,
    undoStack: trimmedUndo,
    redoStack: trimmedRedo,
  };
}

/**
 * Records a new forward resource mutation into the bounded 40-step ring buffer.
 * Always truncates `redoStack` on a new forward change (branch semantics) and evicts
 * the oldest entry when `undoStack` exceeds `maxEntries`.
 */
export function recordResourceChange(
  state: ResourceHistoryState,
  entryInput: ResourceHistoryEntryInput,
  options: { readonly maxEntries?: number } = {},
): ResourceHistoryState {
  const limit = Math.max(1, Math.trunc(options.maxEntries ?? RESOURCE_HISTORY_LIMIT));
  const normalized = normalizeHistoryState(state, state.actorUuid || entryInput.actorUuid, limit);
  const minimized = minimizeHistoryEntry({
    ...entryInput,
    actorUuid: entryInput.actorUuid || normalized.actorUuid,
  });
  if (!minimized) return normalized;

  const nextUndo = [...normalized.undoStack, minimized];
  const boundedUndo = nextUndo.length > limit
    ? nextUndo.slice(nextUndo.length - limit)
    : nextUndo;

  return {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: normalized.actorUuid,
    undoStack: boundedUndo,
    redoStack: [],
  };
}

function getDefaultFieldLabel(change: ResourceChangePatch): string {
  if (change.label) return change.label;
  switch (change.category) {
    case "hp": {
      if (change.key === "hp.value") return "HP";
      if (change.key === "hp.temp") return "Temp HP";
      if (change.key === "hp.nonlethal") return "Nonlethal";
      if (change.key === "vigor.value") return "Vigor";
      if (change.key === "vigor.temp") return "Temp Vigor";
      if (change.key === "wounds.value") return "Wounds";
      return change.key;
    }
    case "spellSlot":
      return change.spellLevel !== undefined
        ? `Lv${change.spellLevel} Slot`
        : "Spell Slot";
    case "itemUses":
      return "Uses";
    case "ammo":
      return "Ammo";
    case "condition":
      return change.stateId ?? "Condition";
    case "buff":
      return "Buff";
    case "stance":
      return change.stateId ?? "Stance";
    case "defensePool":
      return change.poolKind === "er" ? "ER Pool" : "DR Pool";
  }
}

/**
 * Formats one resource patch delta compactly (e.g. `"HP -14"`, `"Arrows -1"`, `"Haste On"`).
 */
export function formatResourceChangeDelta(change: ResourceChangePatch): string {
  const label = getDefaultFieldLabel(change);
  if (typeof change.before === "number" && typeof change.after === "number") {
    const delta = change.after - change.before;
    const sign = delta > 0 ? "+" : "";
    return `${label} ${sign}${delta}`;
  }
  if (typeof change.after === "boolean") {
    return `${label} ${change.after ? "On" : "Off"}`;
  }
  return `${label} ${String(change.before)} -> ${String(change.after)}`;
}

function summarizeChanges(changes: readonly ResourceChangePatch[]): string {
  if (changes.length === 0) return "No change";
  const parts = changes.slice(0, 3).map(formatResourceChangeDelta);
  if (changes.length > 3) {
    parts.push(`+${changes.length - 3} more`);
  }
  return parts.join(" · ");
}

/**
 * Returns a concise one-line delta summary for tooltips and drawer rows.
 */
export function summarizeEntryDeltas(entry: ResourceHistoryEntry): string {
  return summarizeChanges(entry.changes);
}

function buildHealthSnapshotFromChanges(
  actorUuid: string,
  changes: readonly ResourceChangePatch[],
  currentValues: ResourceSnapshotMap,
): {
  readonly before: ActorHealthSnapshot;
  readonly after: ActorHealthSnapshot;
  readonly current: ActorHealthSnapshot;
  readonly hasAnyPool: boolean;
} {
  const beforeDr: Record<string, number> = {};
  const afterDr: Record<string, number> = {};
  const currentDr: Record<string, number> = {};
  const beforeEr: Record<string, number> = {};
  const afterEr: Record<string, number> = {};
  const currentEr: Record<string, number> = {};
  let hasAnyPool = false;

  for (const ch of changes) {
    if (ch.category !== "defensePool") continue;
    const poolKey = encodeFoundryFlagKey(ch.poolId ?? ch.key);
    const curVal = currentValues[ch.key];
    hasAnyPool = true;
    if (ch.poolKind === "er") {
      if (typeof ch.before === "number") beforeEr[poolKey] = ch.before;
      if (typeof ch.after === "number") afterEr[poolKey] = ch.after;
      if (typeof curVal === "number") currentEr[poolKey] = curVal;
    } else {
      if (typeof ch.before === "number") beforeDr[poolKey] = ch.before;
      if (typeof ch.after === "number") afterDr[poolKey] = ch.after;
      if (typeof curVal === "number") currentDr[poolKey] = curVal;
    }
  }

  return {
    before: {
      actorUuid,
      hp: 0,
      temp: 0,
      nonlethal: 0,
      ...(Object.keys(beforeDr).length > 0 ? { defensePools: beforeDr } : {}),
      ...(Object.keys(beforeEr).length > 0 ? { erDefensePools: beforeEr } : {}),
    },
    after: {
      actorUuid,
      hp: 0,
      temp: 0,
      nonlethal: 0,
      ...(Object.keys(afterDr).length > 0 ? { defensePools: afterDr } : {}),
      ...(Object.keys(afterEr).length > 0 ? { erDefensePools: afterEr } : {}),
    },
    current: {
      actorUuid,
      hp: 0,
      temp: 0,
      nonlethal: 0,
      ...(Object.keys(currentDr).length > 0 ? { defensePools: currentDr } : {}),
      ...(Object.keys(currentEr).length > 0 ? { erDefensePools: currentEr } : {}),
    },
    hasAnyPool,
  };
}

/**
 * Compares live actor/item resource values against the expected state of an entry before
 * executing Undo (`expected = after`) or Redo (`expected = before`).
 * Reuses `checkUndoDrift` from `apply-history.ts` for defense pool disappearance protection.
 */
export function detectResourceDrift(
  entry: ResourceHistoryEntry,
  currentValues: ResourceSnapshotMap,
  direction: ResourceDirection,
): ResourceDriftReport {
  const warnings: ResourceDriftWarning[] = [];
  const driftedKeys: string[] = [];

  const poolSnapshot = buildHealthSnapshotFromChanges(entry.actorUuid, entry.changes, currentValues);
  let poolMapDrifted = false;
  if (poolSnapshot.hasAnyPool) {
    const check = checkUndoDrift(
      {
        buttonKey: entry.id,
        appliedAt: entry.timestamp,
        entries: [{
          actorUuid: entry.actorUuid,
          before: direction === "undo" ? poolSnapshot.before : poolSnapshot.after,
          after: direction === "undo" ? poolSnapshot.after : poolSnapshot.before,
        }],
      },
      new Map([[entry.actorUuid, poolSnapshot.current]]),
    );
    poolMapDrifted = check.hasDrift;
  }

  for (const change of entry.changes) {
    const expected = direction === "undo" ? change.after : change.before;
    const actual = currentValues[change.key];
    const label = getDefaultFieldLabel(change);

    if (change.category === "defensePool") {
      const vanished = actual === undefined || actual === null;
      if (vanished || actual !== expected) {
        driftedKeys.push(change.key);
        warnings.push({
          key: change.key,
          category: change.category,
          label,
          expected,
          actual,
          vanishedPool: vanished,
          message: vanished
            ? `${label} is no longer active and will not be resurrected.`
            : `${label} changed from ${String(expected)} to ${String(actual)} outside history.`,
        });
      }
      continue;
    }

    if (actual === undefined) {
      driftedKeys.push(change.key);
      warnings.push({
        key: change.key,
        category: change.category,
        label,
        expected,
        actual: undefined,
        vanishedPool: false,
        message: `${label} is missing or unreadable on the current actor.`,
      });
      continue;
    }

    if (actual !== expected) {
      driftedKeys.push(change.key);
      warnings.push({
        key: change.key,
        category: change.category,
        label,
        expected,
        actual,
        vanishedPool: false,
        message: `${label} changed from ${String(expected)} to ${String(actual)} outside history.`,
      });
    }
  }

  return {
    hasDrift: warnings.length > 0 || poolMapDrifted,
    driftedKeys,
    warnings,
  };
}

function shouldClampNonNegative(change: ResourceChangePatch): boolean {
  if (change.category === "hp") {
    return NON_NEGATIVE_HP_KEYS.has(change.key);
  }
  return (
    change.category === "spellSlot"
    || change.category === "itemUses"
    || change.category === "ammo"
    || change.category === "defensePool"
  );
}

function buildPatchesForEntry(
  entry: ResourceHistoryEntry,
  currentValues: ResourceSnapshotMap,
  direction: ResourceDirection,
  strategy: "delta" | "exact",
): readonly PlannedResourcePatch[] {
  const patches: PlannedResourcePatch[] = [];

  for (const change of entry.changes) {
    const previousCurrent = currentValues[change.key];
    const desired = direction === "undo" ? change.before : change.after;
    const fromVal = direction === "undo" ? change.after : change.before;

    if (change.category === "defensePool" && (previousCurrent === undefined || previousCurrent === null)) {
      patches.push({
        change,
        previousCurrent,
        targetValue: null,
        delta: null,
        skippedVanishedPool: true,
      });
      continue;
    }

    if (typeof desired === "number" && typeof fromVal === "number") {
      const delta = desired - fromVal;
      if (strategy === "delta" && typeof previousCurrent === "number") {
        const rawTarget = previousCurrent + delta;
        const targetValue = shouldClampNonNegative(change) ? Math.max(0, rawTarget) : rawTarget;
        patches.push({
          change,
          previousCurrent,
          targetValue,
          delta,
          skippedVanishedPool: false,
        });
      } else {
        const targetValue = shouldClampNonNegative(change) ? Math.max(0, desired) : desired;
        patches.push({
          change,
          previousCurrent,
          targetValue,
          delta,
          skippedVanishedPool: false,
        });
      }
      continue;
    }

    patches.push({
      change,
      previousCurrent,
      targetValue: desired,
      delta: null,
      skippedVanishedPool: false,
    });
  }

  return patches;
}

function formatDriftWarning(drift: ResourceDriftReport, direction: ResourceDirection): string | null {
  if (!drift.hasDrift) return null;
  const action = direction === "undo" ? "Undo" : "Redo";
  if (drift.warnings.length === 1) {
    return `${action} drift detected: ${drift.warnings[0]!.message}`;
  }
  const labels = drift.warnings.slice(0, 3).map((w) => w.label).join(", ");
  const extra = drift.warnings.length > 3 ? ` (+${drift.warnings.length - 3} more)` : "";
  return `${action} drift detected on ${labels}${extra}. External edits preserved via delta revert.`;
}

function buildEmptyStepPlan(
  state: ResourceHistoryState,
  direction: ResourceDirection,
): ResourceHistoryStepPlan {
  return {
    ok: false,
    direction,
    entry: null,
    nextState: state,
    drift: { hasDrift: false, driftedKeys: [], warnings: [] },
    patches: [],
    summary: direction === "undo" ? "Nothing to undo." : "Nothing to redo.",
    warningMessage: null,
  };
}

/**
 * Plans the next Undo transition without mutating input state or actor documents.
 * Uses relative delta math by default so out-of-band edits are not silently clobbered.
 */
export function planUndoStep(
  state: ResourceHistoryState,
  currentValues: ResourceSnapshotMap,
  options: { readonly strategy?: "delta" | "exact" } = {},
): ResourceHistoryStepPlan {
  const normalized = normalizeHistoryState(state, state.actorUuid);
  const top = normalized.undoStack[normalized.undoStack.length - 1];
  if (!top) {
    return buildEmptyStepPlan(normalized, "undo");
  }

  const drift = detectResourceDrift(top, currentValues, "undo");
  const strategy = options.strategy ?? "delta";
  const patches = buildPatchesForEntry(top, currentValues, "undo", strategy);
  const nextState: ResourceHistoryState = {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: normalized.actorUuid,
    undoStack: normalized.undoStack.slice(0, -1),
    redoStack: [...normalized.redoStack, top],
  };

  return {
    ok: true,
    direction: "undo",
    entry: top,
    nextState,
    drift,
    patches,
    summary: `Undid: ${top.label}`,
    warningMessage: formatDriftWarning(drift, "undo"),
  };
}

/**
 * Plans the next Redo transition without mutating input state or actor documents.
 */
export function planRedoStep(
  state: ResourceHistoryState,
  currentValues: ResourceSnapshotMap,
  options: { readonly strategy?: "delta" | "exact" } = {},
): ResourceHistoryStepPlan {
  const normalized = normalizeHistoryState(state, state.actorUuid);
  const top = normalized.redoStack[normalized.redoStack.length - 1];
  if (!top) {
    return buildEmptyStepPlan(normalized, "redo");
  }

  const drift = detectResourceDrift(top, currentValues, "redo");
  const strategy = options.strategy ?? "delta";
  const patches = buildPatchesForEntry(top, currentValues, "redo", strategy);
  const nextState: ResourceHistoryState = {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: normalized.actorUuid,
    undoStack: [...normalized.undoStack, top],
    redoStack: normalized.redoStack.slice(0, -1),
  };

  return {
    ok: true,
    direction: "redo",
    entry: top,
    nextState,
    drift,
    patches,
    summary: `Redid: ${top.label}`,
    warningMessage: formatDriftWarning(drift, "redo"),
  };
}

/**
 * Plans jumping directly to a specific entry ID in either stack by folding intermediate
 * step patches sequentially in memory.
 */
export function planJumpToEntry(
  state: ResourceHistoryState,
  targetEntryId: string,
  currentValues: ResourceSnapshotMap,
): ResourceHistoryJumpPlan {
  const normalized = normalizeHistoryState(state, state.actorUuid);
  const undoIdx = normalized.undoStack.findIndex((e) => e.id === targetEntryId);
  const redoIdx = normalized.redoStack.findIndex((e) => e.id === targetEntryId);

  if (undoIdx === -1 && redoIdx === -1) {
    return {
      ok: false,
      direction: null,
      stepCount: 0,
      targetEntryId,
      nextState: normalized,
      drift: { hasDrift: false, driftedKeys: [], warnings: [] },
      patches: [],
      warningMessage: "History entry not found.",
    };
  }

  const direction: ResourceDirection = undoIdx >= 0 ? "undo" : "redo";
  const stepCount = undoIdx >= 0
    ? normalized.undoStack.length - undoIdx
    : normalized.redoStack.length - redoIdx;

  let cursorState = normalized;
  const workingValues: Record<string, ResourcePrimitiveValue | undefined> = { ...currentValues };
  const allWarnings: ResourceDriftWarning[] = [];
  const driftedKeySet = new Set<string>();
  const aggregatedPatches: PlannedResourcePatch[] = [];

  for (let i = 0; i < stepCount; i += 1) {
    const plan = direction === "undo"
      ? planUndoStep(cursorState, workingValues)
      : planRedoStep(cursorState, workingValues);
    if (!plan.ok) break;
    cursorState = plan.nextState;
    for (const w of plan.drift.warnings) {
      allWarnings.push(w);
      driftedKeySet.add(w.key);
    }
    for (const p of plan.patches) {
      aggregatedPatches.push(p);
      if (!p.skippedVanishedPool) {
        workingValues[p.change.key] = p.targetValue;
      }
    }
  }

  const drift: ResourceDriftReport = {
    hasDrift: allWarnings.length > 0,
    driftedKeys: Array.from(driftedKeySet),
    warnings: allWarnings,
  };

  return {
    ok: stepCount > 0,
    direction,
    stepCount,
    targetEntryId,
    nextState: cursorState,
    drift,
    patches: aggregatedPatches,
    warningMessage: formatDriftWarning(drift, direction),
  };
}

/**
 * Pure helper for per-row Resource History Undo:
 * - Finds `entryId` inside `state.undoStack`.
 * - Blocks double-undo when `entry.undone === true` or `entry.undoable === false`.
 * - Computes refund patches (delta strategy by default so intervening edits stay intact).
 * - Marks the original entry `undone: true` and appends a concise non-undoable refund audit entry.
 */
export function planUndoHistoryEntry(
  state: ResourceHistoryState,
  entryId: string,
  currentValues: ResourceSnapshotMap,
  options: {
    readonly strategy?: "delta" | "exact";
    readonly maxEntries?: number;
    readonly timestamp?: number;
    readonly userId?: string | null;
    readonly userName?: string | null;
  } = {},
): ResourceHistoryEntryUndoPlan {
  const limit = Math.max(1, Math.trunc(options.maxEntries ?? RESOURCE_HISTORY_LIMIT));
  const normalized = normalizeHistoryState(state, state.actorUuid, limit);
  const targetIdx = normalized.undoStack.findIndex((e) => e.id === entryId);

  if (targetIdx === -1) {
    return {
      ok: false,
      reason: "not-found",
      entry: null,
      refundEntry: null,
      nextState: normalized,
      drift: { hasDrift: false, driftedKeys: [], warnings: [] },
      patches: [],
      summary: "History entry not found.",
      warningMessage: "History entry not found.",
    };
  }

  const target = normalized.undoStack[targetIdx]!;
  if (target.undone === true) {
    return {
      ok: false,
      reason: "already-undone",
      entry: target,
      refundEntry: null,
      nextState: normalized,
      drift: { hasDrift: false, driftedKeys: [], warnings: [] },
      patches: [],
      summary: `Already undone: ${target.label}`,
      warningMessage: null,
    };
  }

  if (target.undoable === false) {
    return {
      ok: false,
      reason: "not-undoable",
      entry: target,
      refundEntry: null,
      nextState: normalized,
      drift: { hasDrift: false, driftedKeys: [], warnings: [] },
      patches: [],
      summary: `Cannot undo: ${target.label}`,
      warningMessage: null,
    };
  }

  const drift = detectResourceDrift(target, currentValues, "undo");
  const strategy = options.strategy ?? "delta";
  const patches = buildPatchesForEntry(target, currentValues, "undo", strategy);

  const markedTarget: ResourceHistoryEntry = {
    ...target,
    undone: true,
  };

  const refundChanges: ResourceChangePatch[] = [];
  for (const patch of patches) {
    if (patch.skippedVanishedPool) continue;
    const fromVal = patch.previousCurrent !== undefined ? patch.previousCurrent : patch.change.after;
    const toVal = patch.targetValue;
    if (fromVal === toVal) continue;
    refundChanges.push({
      ...patch.change,
      before: fromVal,
      after: toVal,
    });
  }

  const refundEntry = refundChanges.length > 0
    ? minimizeHistoryEntry({
        timestamp: options.timestamp ?? Date.now(),
        label: `Refunded: ${target.label}`,
        actorUuid: normalized.actorUuid,
        userId: options.userId ?? target.userId,
        userName: options.userName ?? target.userName,
        round: target.round,
        turn: target.turn,
        source: "undo-refund",
        undoable: false,
        changes: refundChanges,
      })
    : null;

  const updatedUndoStack = normalized.undoStack.map((item, idx) =>
    idx === targetIdx ? markedTarget : item,
  );
  if (refundEntry) {
    updatedUndoStack.push(refundEntry);
  }
  const boundedUndo = updatedUndoStack.length > limit
    ? updatedUndoStack.slice(updatedUndoStack.length - limit)
    : updatedUndoStack;

  const nextState: ResourceHistoryState = {
    version: RESOURCE_HISTORY_VERSION,
    actorUuid: normalized.actorUuid,
    undoStack: boundedUndo,
    redoStack: [],
  };

  return {
    ok: true,
    reason: null,
    entry: markedTarget,
    refundEntry,
    nextState,
    drift,
    patches,
    summary: `Refunded: ${target.label}`,
    warningMessage: formatDriftWarning(drift, "undo"),
  };
}

/**
 * Checks whether a DOM-like event target is an editable field where native text undo must win.
 */
export function shouldIgnoreHistoryShortcutTarget(target: EventTargetLike | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  if (typeof target.getAttribute === "function") {
    const ce = target.getAttribute("contenteditable");
    if (ce !== null && ce !== undefined && ce.toLowerCase() !== "false") {
      return true;
    }
  }
  if (typeof target.closest === "function") {
    const editableAncestor = target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])");
    if (editableAncestor) return true;
  }
  return false;
}

/**
 * Classifies a keyboard event into `"undo"`, `"redo"`, or `null`.
 * Strictly ignores focused text inputs, textareas, selects, and `contenteditable` elements.
 */
export function classifyHistoryKeyEvent(event: KeyEventLike | null | undefined): ResourceDirection | null {
  if (!event || event.defaultPrevented || event.altKey) return null;
  const mod = Boolean(event.ctrlKey || event.metaKey);
  if (!mod) return null;
  if (shouldIgnoreHistoryShortcutTarget(event.target)) return null;

  const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
  const code = typeof event.code === "string" ? event.code.toLowerCase() : "";
  if (key === "z" || code === "keyz") {
    return event.shiftKey ? "redo" : "undo";
  }
  if (key === "y" || code === "keyy") {
    return event.shiftKey ? null : "redo";
  }
  return null;
}

/**
 * Builds a Foundry v14-safe flag update patch for persisting PC history on an actor.
 * Uses `ForcedReplacement.create` when available (zero `-=` deprecation warnings or partial merges).
 * Never call this for NPC actors!
 */
export function buildPcHistoryFlagPatch(state: ResourceHistoryState): Record<string, unknown> {
  const forcedReplacement = (globalThis as {
    foundry?: {
      data?: {
        operators?: {
          ForcedReplacement?: { create?: (val: unknown) => unknown };
        };
      };
    };
  }).foundry?.data?.operators?.ForcedReplacement;

  if (typeof forcedReplacement?.create === "function") {
    return { [RESOURCE_HISTORY_FLAG_PATH]: forcedReplacement.create(state) };
  }
  return { [RESOURCE_HISTORY_FLAG_PATH]: state };
}

/**
 * Builds a Foundry v14-safe flag map update patch when pruning or replacing a GM-only NPC map.
 */
export function buildGmNpcHistoryMapPatch(
  flagPath: string,
  nextMap: Record<string, unknown>,
  removedKeys: readonly string[],
): Record<string, unknown> {
  if (removedKeys.length === 0) return { [flagPath]: nextMap };
  return buildFoundryFlagMapReplacePatch(flagPath, nextMap, removedKeys);
}

/**
 * Validates that a health key belongs to the tracked HP/vigor/wounds whitelist.
 */
export function isTrackedHpKey(key: string): boolean {
  return ALLOWED_HP_KEYS.has(key);
}

function formatEntryTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return formatLocalTime(timestamp);
}

function classifyEntryDeltaTone(entry: ResourceHistoryEntry): "danger" | "ok" | "neutral" {
  let hasLoss = false;
  let hasGain = false;
  for (const ch of entry.changes) {
    if (typeof ch.before === "number" && typeof ch.after === "number") {
      const delta = ch.after - ch.before;
      const isInverseHp = ch.category === "hp" && (ch.key === "hp.nonlethal" || ch.key === "wounds.value");
      const effectiveDelta = isInverseHp ? -delta : delta;
      if (effectiveDelta < 0) hasLoss = true;
      else if (effectiveDelta > 0) hasGain = true;
    }
  }
  if (hasLoss && !hasGain) return "danger";
  if (hasGain && !hasLoss) return "ok";
  return "neutral";
}

function isEntryRowUndoable(entry: ResourceHistoryEntry, stack: "undo" | "redo"): boolean {
  if (stack !== "undo") return false;
  if (entry.undone === true) return false;
  if (entry.undoable === false) return false;
  return entry.changes.length > 0 || entry.undoKind !== undefined;
}

function toRowView(
  entry: ResourceHistoryEntry,
  stack: "undo" | "redo",
  isTop: boolean,
): ResourceHistoryRowView {
  const hasCombat = entry.round !== null;
  const combatLabel = hasCombat
    ? (entry.turn !== null ? `R${entry.round} · T${entry.turn}` : `R${entry.round}`)
    : "";
  const deltaTone = classifyEntryDeltaTone(entry);
  const canUndo = isEntryRowUndoable(entry, stack);
  return {
    id: entry.id,
    stack,
    isUndo: stack === "undo",
    isRedo: stack === "redo",
    isTop,
    showJumpButton: !isTop,
    canUndo,
    undone: entry.undone === true,
    ...(entry.undoKind ? { undoKind: entry.undoKind } : {}),
    label: entry.label,
    deltaSummary: summarizeEntryDeltas(entry),
    deltaTone,
    isNegativeDelta: deltaTone === "danger",
    isPositiveDelta: deltaTone === "ok",
    source: entry.source,
    userLabel: entry.userName ?? (entry.userId ? "User" : "System"),
    timeLabel: formatEntryTimestamp(entry.timestamp),
    combatLabel,
    hasCombatInfo: hasCombat,
    changeCount: entry.changes.length,
  };
}

/**
 * Builds the Handlebars view model for `AltResourceHistoryAppPF`.
 * When `authorized` is false, returns a strictly empty redacted payload.
 */
export function buildHistoryViewModel(
  state: ResourceHistoryState | null,
  options: {
    readonly authorized: boolean;
    readonly deniedReason?: string | null;
    readonly actorUuid?: string;
    readonly actorName?: string;
    readonly isNpc?: boolean;
    readonly lastWarning?: string | null;
    readonly maxEntries?: number;
  },
): ResourceHistoryViewModel {
  const maxEntries = options.maxEntries ?? RESOURCE_HISTORY_LIMIT;
  if (!options.authorized || !state) {
    return {
      authorized: false,
      deniedReason: options.deniedReason ?? "Access denied.",
      actorUuid: "",
      actorName: "",
      isNpc: Boolean(options.isNpc),
      storageLabel: "",
      storageTooltip: "",
      maxEntries,
      undoCount: 0,
      redoCount: 0,
      canUndo: false,
      canRedo: false,
      nextUndoLabel: "Nothing to undo",
      nextRedoLabel: "Nothing to redo",
      hasEntries: false,
      hasUndoEntries: false,
      hasRedoEntries: false,
      undoEntries: [],
      redoEntries: [],
      lastWarning: null,
      hasWarning: false,
    };
  }

  // Newest undo entry appears at the top of the timeline drawer
  const undoEntries = [...state.undoStack]
    .reverse()
    .map((entry, idx) => toRowView(entry, "undo", idx === 0));
  // Next redo entry appears first in the redo section
  const redoEntries = [...state.redoStack]
    .reverse()
    .map((entry, idx) => toRowView(entry, "redo", idx === 0));

  const topUndo = state.undoStack[state.undoStack.length - 1];
  const topRedo = state.redoStack[state.redoStack.length - 1];
  const warning = options.lastWarning ? sanitizeHistoryText(options.lastWarning, 240) : null;

  return {
    authorized: true,
    deniedReason: null,
    actorUuid: state.actorUuid,
    actorName: sanitizeHistoryText(options.actorName, 64) || "Actor",
    isNpc: Boolean(options.isNpc),
    storageLabel: options.isNpc ? "GM-Only Store" : "Saved on character",
    storageTooltip: options.isNpc
      ? "Stored only in the GM's local browser (never replicated to players)."
      : "Stored on this character sheet and synced for the owner and GM.",
    maxEntries,
    undoCount: undoEntries.length,
    redoCount: redoEntries.length,
    canUndo: undoEntries.length > 0,
    canRedo: redoEntries.length > 0,
    nextUndoLabel: topUndo ? `Undo: ${topUndo.label}` : "Nothing to undo",
    nextRedoLabel: topRedo ? `Redo: ${topRedo.label}` : "Nothing to redo",
    hasEntries: undoEntries.length > 0 || redoEntries.length > 0,
    hasUndoEntries: undoEntries.length > 0,
    hasRedoEntries: redoEntries.length > 0,
    undoEntries,
    redoEntries,
    lastWarning: warning,
    hasWarning: Boolean(warning),
  };
}
