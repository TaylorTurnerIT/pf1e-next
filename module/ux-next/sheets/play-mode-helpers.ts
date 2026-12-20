/**
 * Pure-TS Play-Mode Sheet Helpers, Stacking-Collision Whispers, Anchored Stat
 * Breakdowns, Familiar Master Selection & Legacy Weapon Row Filtering (Stage 2 #7).
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import { BonusLedger, canonicalizeSourceTag, type BonusLedgerEntry } from "../../engine/bonus-ledger";
import type { PF1BonusType, ShadowedModifierDiagnostic } from "../../engine/types";
import {
  buildModifierBreakdownView,
  formatBonusTypeLabel,
  formatTargetLabel,
  type BuildModifierBreakdownOptions,
  type ModifierBreakdownSource,
  type ModifierBreakdownView,
} from "../components/modifier-popover";

/* -------------------------------------------------------------------------- */
/*  1. Play-Mode Eligibility & Safe Mutation Planners                         */
/* -------------------------------------------------------------------------- */

export const PINNED_SKILLS_FLAG_KEY = "pinnedSkills" as const;
export const MASTER_ACTOR_ID_FLAG_KEY = "masterActorId" as const;
export const PF1_NEXT_FLAG_SCOPE = "pf1-next" as const;

export interface PlayModeActorPermission {
  readonly isOwner?: boolean;
  readonly isGM?: boolean;
}

export interface PlayModeMutationRejection {
  readonly allowed: false;
  readonly reason: "not-owner" | "missing-item" | "missing-skill" | "invalid-delta" | "invalid-master" | "cycle";
  readonly message: string;
}

export interface PlayModeItemLike {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly system?: {
    readonly equipped?: boolean;
    readonly carried?: boolean;
    readonly quantity?: number;
    readonly preparation?: {
      readonly value?: number;
      readonly max?: number;
      readonly preparedAmount?: number;
    };
    readonly identified?: boolean;
    readonly links?: Readonly<Record<string, unknown>>;
    readonly [key: string]: unknown;
  };
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
}

export interface PlayModeBooleanPlan {
  readonly allowed: true;
  readonly itemId: string;
  readonly action: "equip" | "carry";
  readonly previousValue: boolean;
  readonly nextValue: boolean;
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface PlayModeNumberPlan {
  readonly allowed: true;
  readonly itemId: string;
  readonly action: "quantity" | "prepare";
  readonly previousValue: number;
  readonly nextValue: number;
  readonly appliedDelta: number;
  readonly clamped: boolean;
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface PlayModeSkillPinPlan {
  readonly allowed: true;
  readonly skillId: string;
  readonly pinned: boolean;
  readonly previousPinnedSkills: readonly string[];
  readonly nextPinnedSkills: readonly string[];
  readonly patch: Readonly<Record<string, unknown>>;
}

/**
 * Strict fail-closed permission check for Play-mode actor mutations.
 * Observer/Limited viewers (`isOwner !== true && isGM !== true`) are never allowed.
 */
export function canMutateActorPlayMode(permission: PlayModeActorPermission | null | undefined): boolean {
  if (!permission) return false;
  return permission.isOwner === true || permission.isGM === true;
}

function rejectPermission(): PlayModeMutationRejection {
  return Object.freeze({
    allowed: false,
    reason: "not-owner",
    message: "Only the GM or owner can update this actor in Play mode.",
  });
}

function rejectMissingItem(): PlayModeMutationRejection {
  return Object.freeze({
    allowed: false,
    reason: "missing-item",
    message: "Item could not be found on this actor.",
  });
}

function normalizeNonNegativeInt(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.trunc(num));
}

/**
 * Plan a Play-mode `equipped` toggle for a weapon, armor, or equipment item.
 */
export function planPlayModeEquipToggle(
  permission: PlayModeActorPermission,
  item: PlayModeItemLike | null | undefined,
  explicitValue?: boolean,
): PlayModeBooleanPlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();
  if (!item?.id) return rejectMissingItem();

  const previousValue = Boolean(item.system?.equipped);
  const nextValue = typeof explicitValue === "boolean" ? explicitValue : !previousValue;
  return Object.freeze({
    allowed: true,
    itemId: String(item.id),
    action: "equip",
    previousValue,
    nextValue,
    patch: Object.freeze({
      _id: String(item.id),
      "system.equipped": nextValue,
    }),
  });
}

/**
 * Plan a Play-mode `carried` toggle for an inventory item.
 */
export function planPlayModeCarryToggle(
  permission: PlayModeActorPermission,
  item: PlayModeItemLike | null | undefined,
  explicitValue?: boolean,
): PlayModeBooleanPlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();
  if (!item?.id) return rejectMissingItem();

  const previousValue = item.system?.carried !== false;
  const nextValue = typeof explicitValue === "boolean" ? explicitValue : !previousValue;
  return Object.freeze({
    allowed: true,
    itemId: String(item.id),
    action: "carry",
    previousValue,
    nextValue,
    patch: Object.freeze({
      _id: String(item.id),
      "system.carried": nextValue,
    }),
  });
}

/**
 * Plan a Play-mode quantity adjustment (`+/- delta`) with a strict `>= 0` finite integer floor.
 */
export function planPlayModeQuantityAdjustment(
  permission: PlayModeActorPermission,
  item: PlayModeItemLike | null | undefined,
  delta: number,
): PlayModeNumberPlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();
  if (!item?.id) return rejectMissingItem();
  if (typeof delta !== "number" || !Number.isFinite(delta)) {
    return Object.freeze({
      allowed: false,
      reason: "invalid-delta",
      message: "Quantity adjustment must be a finite number.",
    });
  }

  const intDelta = Math.trunc(delta);
  const previousValue = normalizeNonNegativeInt(item.system?.quantity);
  const rawNext = previousValue + intDelta;
  const nextValue = Math.max(0, rawNext);
  return Object.freeze({
    allowed: true,
    itemId: String(item.id),
    action: "quantity",
    previousValue,
    nextValue,
    appliedDelta: nextValue - previousValue,
    clamped: nextValue !== rawNext,
    patch: Object.freeze({
      _id: String(item.id),
      "system.quantity": nextValue,
    }),
  });
}

/**
 * Plan a Play-mode prepared-spell count adjustment (`+/- delta`) with `[0, max]` integer bounds.
 */
export function planPlayModePrepareAdjustment(
  permission: PlayModeActorPermission,
  item: PlayModeItemLike | null | undefined,
  delta: number,
  options: { readonly maxOverride?: number } = {},
): PlayModeNumberPlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();
  if (!item?.id) return rejectMissingItem();
  if (typeof delta !== "number" || !Number.isFinite(delta)) {
    return Object.freeze({
      allowed: false,
      reason: "invalid-delta",
      message: "Preparation count adjustment must be a finite number.",
    });
  }

  const intDelta = Math.trunc(delta);
  const previousValue = normalizeNonNegativeInt(item.system?.preparation?.value);
  const rawMax = options.maxOverride
    ?? item.system?.preparation?.max
    ?? item.system?.preparation?.preparedAmount;
  const hasFiniteMax = typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax >= 0;
  const upperBound = hasFiniteMax ? Math.trunc(rawMax) : Number.POSITIVE_INFINITY;

  const rawNext = previousValue + intDelta;
  const nextValue = Math.min(upperBound, Math.max(0, rawNext));
  return Object.freeze({
    allowed: true,
    itemId: String(item.id),
    action: "prepare",
    previousValue,
    nextValue,
    appliedDelta: nextValue - previousValue,
    clamped: nextValue !== rawNext,
    patch: Object.freeze({
      _id: String(item.id),
      "system.preparation.value": nextValue,
    }),
  });
}

function normalizeSkillIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Plan a Play-mode pin toggle stored under `flags["pf1-next"].pinnedSkills`.
 */
export function planPlayModeSkillPinToggle(
  permission: PlayModeActorPermission,
  currentPinnedSkills: unknown,
  skillId: string,
  explicitPinned?: boolean,
): PlayModeSkillPinPlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();
  const normalizedId = typeof skillId === "string" ? skillId.trim() : "";
  if (!normalizedId) {
    return Object.freeze({
      allowed: false,
      reason: "missing-skill",
      message: "A valid skill identifier is required to pin or unpin a skill.",
    });
  }

  const previous = normalizeSkillIdList(currentPinnedSkills);
  const exists = previous.includes(normalizedId);
  const nextPinned = typeof explicitPinned === "boolean" ? explicitPinned : !exists;
  const nextList = nextPinned
    ? (exists ? [...previous] : [...previous, normalizedId].sort((a, b) => a.localeCompare(b)))
    : previous.filter((id) => id !== normalizedId);

  return Object.freeze({
    allowed: true,
    skillId: normalizedId,
    pinned: nextPinned,
    previousPinnedSkills: Object.freeze(previous),
    nextPinnedSkills: Object.freeze(nextList),
    patch: Object.freeze({
      [`flags.${PF1_NEXT_FLAG_SCOPE}.${PINNED_SKILLS_FLAG_KEY}`]: Object.freeze(nextList),
    }),
  });
}

/* -------------------------------------------------------------------------- */
/*  2. Stacking-Collision Whisper Detector                                    */
/* -------------------------------------------------------------------------- */

export interface ShadowedEntryLike extends ShadowedModifierDiagnostic {
  readonly hidden?: boolean;
  readonly unidentified?: boolean;
  readonly gmOnly?: boolean;
  readonly secret?: boolean;
  readonly shadowedByHidden?: boolean;
  readonly shadowedByUnidentified?: boolean;
}

export interface StackingCollisionWhisperItem {
  readonly id: string;
  readonly key: string;
  readonly target: string;
  readonly targetLabel: string;
  readonly bonusType: PF1BonusType;
  readonly bonusTypeLabel: string;
  readonly lostValue: number;
  readonly winningValue: number;
  readonly sourceLabel: string;
  readonly shadowedByLabel: string;
  readonly message: string;
  readonly redacted: boolean;
  readonly dismissible: true;
}

export interface StackingCollisionWhisperResult {
  readonly hasNewCollisions: boolean;
  readonly whispers: readonly StackingCollisionWhisperItem[];
  readonly headline: string | null;
  readonly dismissible: true;
}

export interface DetectStackingCollisionsOptions {
  readonly viewerIsGM?: boolean;
  readonly hiddenSourceTags?: ReadonlySet<string> | readonly string[];
  readonly hiddenSourceLabels?: ReadonlySet<string> | readonly string[];
  readonly maxItems?: number;
}

export interface PrivacyItemLike {
  readonly id?: string;
  readonly _id?: string;
  readonly name?: string;
  readonly _source?: { readonly name?: string };
  readonly system?: {
    readonly identified?: boolean;
    readonly tag?: string;
    readonly unidentified?: { readonly name?: string };
    readonly rules?: readonly unknown[];
    readonly [key: string]: unknown;
  };
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
  readonly getFlag?: (scope: string, key: string) => unknown;
}

export interface HiddenSourcePrivacySets {
  readonly hiddenSourceTags: ReadonlySet<string>;
  readonly hiddenSourceLabels: ReadonlySet<string>;
}

function slugifyPrivacyTag(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function readNextFlag(item: PrivacyItemLike, key: string): unknown {
  if (typeof item.getFlag === "function") {
    const val = item.getFlag(PF1_NEXT_FLAG_SCOPE, key);
    if (val !== undefined) return val;
  }
  return item.flags?.[PF1_NEXT_FLAG_SCOPE]?.[key];
}

function collectRulePrivacyEntries(
  rawRules: unknown,
  tags: Set<string>,
  labels: Set<string>,
): void {
  if (!Array.isArray(rawRules)) return;
  for (const rule of rawRules) {
    if (!rule || typeof rule !== "object") continue;
    const r = rule as { sourceTag?: unknown; id?: unknown; label?: unknown };
    if (typeof r.sourceTag === "string" && r.sourceTag.trim()) tags.add(r.sourceTag.trim());
    if (typeof r.id === "string" && r.id.trim()) tags.add(r.id.trim());
    if (typeof r.label === "string" && r.label.trim()) labels.add(r.label.trim());
  }
}

/**
 * Collect every tag and label alias that identifies an unidentified or GM-hidden item
 * (including `armor:*`, `armor-enh:*`, `shield:*`, `shield-enh:*`, `item.system.tag`,
 * slugged `name` / `_source.name`, and embedded Rule Element `sourceTag`/`id`/`label`).
 */
export function collectHiddenSourcePrivacy(
  items: Iterable<PrivacyItemLike | null | undefined> | null | undefined,
): HiddenSourcePrivacySets {
  const tags = new Set<string>();
  const labels = new Set<string>();
  if (!items) {
    return Object.freeze({ hiddenSourceTags: tags, hiddenSourceLabels: labels });
  }

  for (const item of items) {
    if (!item) continue;
    const isHidden = item.system?.identified === false
      || readNextFlag(item, "gmOnly") === true
      || readNextFlag(item, "hidden") === true
      || readNextFlag(item, "secret") === true;
    if (!isHidden) continue;

    const id = String(item.id ?? item._id ?? "").trim();
    if (id) {
      tags.add(`item:${id}`);
      tags.add(`armor:${id}`);
      tags.add(`armor-enh:${id}`);
      tags.add(`shield:${id}`);
      tags.add(`shield-enh:${id}`);
    }
    if (typeof item.system?.tag === "string" && item.system.tag.trim()) {
      tags.add(item.system.tag.trim());
    }
    for (const candidateName of [item.name, item._source?.name, item.system?.unidentified?.name]) {
      if (typeof candidateName === "string" && candidateName.trim()) {
        const trimmed = candidateName.trim();
        labels.add(trimmed);
        const slug = slugifyPrivacyTag(trimmed);
        if (slug) tags.add(slug);
      }
    }
    collectRulePrivacyEntries(item.system?.rules, tags, labels);
    collectRulePrivacyEntries(readNextFlag(item, "rules"), tags, labels);
  }

  return Object.freeze({ hiddenSourceTags: tags, hiddenSourceLabels: labels });
}

function formatSigned(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return value >= 0 ? `+${value}` : `${value}`;
}

function toStringSet(input: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  if (!input) return new Set();
  const out = new Set<string>();
  for (const val of input) {
    if (typeof val === "string" && val.trim().length > 0) out.add(val.trim());
  }
  return out;
}

function buildNormalizedTagSet(input: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const raw of toStringSet(input)) {
    out.add(raw.toLowerCase());
    const canon = canonicalizeSourceTag(raw).toLowerCase();
    if (canon) out.add(canon);
  }
  return out;
}

function matchesHiddenTag(rawTag: string, hiddenTagsNormalized: ReadonlySet<string>): boolean {
  const trimmed = rawTag.trim();
  if (!trimmed) return false;
  if (hiddenTagsNormalized.has(trimmed.toLowerCase())) return true;
  const canon = canonicalizeSourceTag(trimmed).toLowerCase();
  return canon.length > 0 && hiddenTagsNormalized.has(canon);
}

function matchesHiddenLabel(rawLabel: string, hiddenLabelsLower: readonly string[]): boolean {
  const norm = rawLabel.trim().toLowerCase();
  if (!norm) return false;
  for (const hidden of hiddenLabelsLower) {
    if (norm === hidden) return true;
    if (norm.startsWith(`${hidden} (`) || norm.startsWith(`${hidden}:`) || norm.startsWith(`${hidden} -`)) {
      return true;
    }
  }
  return false;
}

function buildCollisionKey(entry: ShadowedEntryLike): string {
  return [
    String(entry.target ?? ""),
    String(entry.bonusType ?? ""),
    String(entry.sourceTag ?? ""),
    String(entry.shadowedByTag ?? ""),
    String(entry.lostValue ?? 0),
    String(entry.winningValue ?? 0),
    String(entry.reason ?? ""),
  ].join("|");
}

/**
 * Compare previous vs post-toggle `bonusLedger.shadowed` entries and emit concise,
 * dismissible whisper descriptors ONLY for newly introduced stacking collisions.
 *
 * Strictly enforces GM privacy: hidden or unidentified source labels/tags are
 * redacted to `"hidden source"` for non-GM viewers.
 */
export function detectNewStackingCollisions(
  prevShadowed: readonly ShadowedEntryLike[] | null | undefined,
  nextShadowed: readonly ShadowedEntryLike[] | null | undefined,
  options: DetectStackingCollisionsOptions = {},
): StackingCollisionWhisperResult {
  const viewerIsGM = options.viewerIsGM === true;
  const hiddenTagsNormalized = buildNormalizedTagSet(options.hiddenSourceTags);
  const hiddenLabelsLower = Array.from(
    toStringSet(options.hiddenSourceLabels),
    (s) => s.toLowerCase(),
  );
  const maxItems = typeof options.maxItems === "number" && Number.isFinite(options.maxItems) && options.maxItems > 0
    ? Math.trunc(options.maxItems)
    : 4;

  const prevKeys = new Set<string>();
  for (const entry of prevShadowed ?? []) {
    if (!entry) continue;
    prevKeys.add(buildCollisionKey(entry));
  }

  const whispers: StackingCollisionWhisperItem[] = [];
  const emittedKeys = new Set<string>();

  for (const entry of nextShadowed ?? []) {
    if (!entry) continue;
    if (entry.reason === "same-ability-untyped") continue;
    const key = buildCollisionKey(entry);
    if (prevKeys.has(key) || emittedKeys.has(key)) continue;
    emittedKeys.add(key);

    const rawSourceTag = String(entry.sourceTag ?? "");
    const rawSourceLabel = String(entry.sourceLabel ?? "Modifier");
    const rawWinnerTag = String(entry.shadowedByTag ?? "");
    const rawWinnerLabel = String(entry.shadowedByLabel ?? "Modifier");

    const sourceIsHidden = !viewerIsGM && (
      entry.hidden === true
      || entry.unidentified === true
      || entry.gmOnly === true
      || entry.secret === true
      || matchesHiddenTag(rawSourceTag, hiddenTagsNormalized)
      || matchesHiddenLabel(rawSourceLabel, hiddenLabelsLower)
    );
    const winnerIsHidden = !viewerIsGM && (
      entry.shadowedByHidden === true
      || entry.shadowedByUnidentified === true
      || entry.gmOnly === true
      || entry.secret === true
      || matchesHiddenTag(rawWinnerTag, hiddenTagsNormalized)
      || matchesHiddenLabel(rawWinnerLabel, hiddenLabelsLower)
    );

    const redacted = sourceIsHidden || winnerIsHidden;
    const sourceLabel = sourceIsHidden ? "hidden source" : rawSourceLabel;
    const shadowedByLabel = winnerIsHidden ? "hidden source" : rawWinnerLabel;
    const targetLabel = formatTargetLabel(String(entry.target ?? ""));
    const bonusTypeLabel = formatBonusTypeLabel(entry.bonusType);

    const shortWinnerSuffix = winnerIsHidden
      ? " (hidden source)"
      : (rawWinnerLabel && rawWinnerLabel !== "Modifier" ? ` (${rawWinnerLabel})` : "");
    const message = `${formatSigned(entry.lostValue)} ${bonusTypeLabel} to ${targetLabel} shadowed by ${formatSigned(entry.winningValue)} ${bonusTypeLabel}${shortWinnerSuffix}`;

    whispers.push(Object.freeze({
      id: `stack-whisper:${whispers.length}:${entry.target}:${entry.bonusType}`,
      key: redacted ? `${entry.target}|${entry.bonusType}|${entry.lostValue}|${entry.winningValue}|redacted:${whispers.length}` : key,
      target: String(entry.target ?? ""),
      targetLabel,
      bonusType: entry.bonusType,
      bonusTypeLabel,
      lostValue: entry.lostValue,
      winningValue: entry.winningValue,
      sourceLabel,
      shadowedByLabel,
      message,
      redacted,
      dismissible: true as const,
    }));

    if (whispers.length >= maxItems) break;
  }

  return Object.freeze({
    hasNewCollisions: whispers.length > 0,
    whispers: Object.freeze(whispers),
    headline: whispers.length === 0
      ? null
      : whispers.length === 1
        ? whispers[0]!.message
        : `${whispers[0]!.message} (+${whispers.length - 1} more)`,
    dismissible: true as const,
  });
}

/* -------------------------------------------------------------------------- */
/*  3. Anchored `inspectStat` Breakdowns & Viewport-Clamped Popover Geometry  */
/* -------------------------------------------------------------------------- */

export interface InspectStatMapping {
  readonly statKey: string;
  readonly target: string;
  readonly label: string;
  readonly baseValue?: number;
  readonly signedTotal?: boolean;
}

const INSPECT_STAT_MAPPINGS: Readonly<Record<string, Omit<InspectStatMapping, "statKey">>> = Object.freeze({
  "ac.normal": { target: "ac", baseValue: 10, label: "Armor Class", signedTotal: false },
  "ac.touch": { target: "ac:touch", baseValue: 10, label: "Touch AC", signedTotal: false },
  "ac.flatFooted": { target: "ac:flat-footed", baseValue: 10, label: "Flat-Footed AC", signedTotal: false },
  "save.fort": { target: "fort", label: "Fortitude", signedTotal: true },
  "save.ref": { target: "ref", label: "Reflex", signedTotal: true },
  "save.will": { target: "will", label: "Will", signedTotal: true },
  init: { target: "init", label: "Initiative", signedTotal: true },
  bab: { target: "bab", label: "Base Attack Bonus", signedTotal: true },
  cmd: { target: "cmd", baseValue: 10, label: "CMD", signedTotal: false },
  "cmd.flatFooted": { target: "cmd:flat-footed", baseValue: 10, label: "Flat-Footed CMD", signedTotal: false },
  cmb: { target: "cmb", label: "CMB", signedTotal: true },
  melee: { target: "melee", label: "Melee Attack", signedTotal: true },
  ranged: { target: "ranged", label: "Ranged Attack", signedTotal: true },
});

/**
 * Resolve any sheet `data-stat-key` (including `cmd`, `cmb`, `melee`, `ranged`, AC, saves,
 * init, bab, and `ability.<ab>`) into canonical `BonusLedger` target metadata.
 */
export function resolveInspectStatMapping(statKey: string): InspectStatMapping {
  const key = String(statKey ?? "").trim();
  const known = INSPECT_STAT_MAPPINGS[key];
  if (known) {
    return Object.freeze({ statKey: key, ...known });
  }
  const stripped = key.replace(/^ability\./, "");
  return Object.freeze({
    statKey: key,
    target: stripped,
    label: formatTargetLabel(stripped),
  });
}

export interface AnchoredStatBreakdownOptions extends BuildModifierBreakdownOptions {
  readonly fallbackEntries?: readonly BonusLedgerEntry[];
}

function hasEntriesForTarget(source: ModifierBreakdownSource, target: string): boolean {
  if (source instanceof BonusLedger) {
    return source.entries.some((e) => e.target === target);
  }
  if (
    typeof source === "object"
    && source !== null
    && "resolve" in source
    && typeof (source as { resolve?: unknown }).resolve === "function"
  ) {
    const resolved = (source as unknown as Pick<BonusLedger, "resolve">).resolve(target);
    return (
      resolved.winningModifiers.length > 0
      || resolved.shadowedModifiers.length > 0
      || resolved.rejectedModifiers.length > 0
    );
  }
  if (source instanceof Map) {
    return source.has(target);
  }
  if (typeof source === "object" && source !== null && "winningModifiers" in source) {
    return source.winningModifiers.length > 0 || source.shadowedModifiers.length > 0;
  }
  return false;
}

/**
 * Build a `ModifierBreakdownView` for any supported stat key (`ac.*`, `save.*`, `init`,
 * `bab`, `ability.*`, `cmd`, `cmb`, `melee`, `ranged`). When `source` has no entries for
 * a derived target (e.g. `cmd`/`cmb`/`melee`/`ranged`), optional `fallbackEntries` supply
 * reconciled component rows without double-counting live ledger entries.
 */
export function buildAnchoredStatBreakdown(
  source: ModifierBreakdownSource,
  statKey: string,
  options: AnchoredStatBreakdownOptions = {},
): ModifierBreakdownView {
  const mapping = resolveInspectStatMapping(statKey);
  let effectiveSource = source;
  if (
    options.fallbackEntries
    && options.fallbackEntries.length > 0
    && !hasEntriesForTarget(source, mapping.target)
  ) {
    effectiveSource = new BonusLedger(
      options.fallbackEntries.filter((entry) => entry.target === mapping.target),
    );
  }

  return buildModifierBreakdownView(effectiveSource, mapping.target, {
    targetLabel: options.targetLabel ?? mapping.label,
    baseValue: options.baseValue ?? mapping.baseValue,
    signedTotal: options.signedTotal ?? mapping.signedTotal,
    baseLabel: options.baseLabel,
    includeInactive: options.includeInactive,
    resolveOptions: options.resolveOptions,
  });
}

export interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface BoxSize {
  readonly width: number;
  readonly height: number;
}

export type PopoverPlacement = "right" | "left" | "below" | "above";

export interface AnchoredPopoverPosition {
  readonly left: number;
  readonly top: number;
  readonly placement: PopoverPlacement;
  readonly maxWidth: number;
  readonly clamped: boolean;
}

export interface AnchoredPopoverOptions {
  readonly gap?: number;
  readonly margin?: number;
  readonly preferredPlacement?: PopoverPlacement;
}

function safeFinite(val: unknown, fallback: number): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Compute viewport-clamped popover coordinates anchored beside the clicked stat chip
 * so breakdown popovers never open at center-screen or clip past the viewport edge.
 */
export function computeAnchoredPopoverPosition(
  anchorRect: RectBox,
  popoverSize: BoxSize,
  viewport: BoxSize,
  options: AnchoredPopoverOptions = {},
): AnchoredPopoverPosition {
  const margin = Math.max(0, safeFinite(options.margin, 12));
  const gap = Math.max(0, safeFinite(options.gap, 8));

  const vpWidth = Math.max(1, safeFinite(viewport?.width, 1024));
  const vpHeight = Math.max(1, safeFinite(viewport?.height, 768));
  const maxWidth = Math.max(120, vpWidth - margin * 2);
  const popW = Math.min(maxWidth, Math.max(1, safeFinite(popoverSize?.width, 320)));
  const popH = Math.min(Math.max(1, vpHeight - margin * 2), Math.max(1, safeFinite(popoverSize?.height, 220)));

  const aLeft = safeFinite(anchorRect?.left, margin);
  const aTop = safeFinite(anchorRect?.top, margin);
  const aWidth = Math.max(0, safeFinite(anchorRect?.width, 0));
  const aHeight = Math.max(0, safeFinite(anchorRect?.height, 0));
  const aRight = aLeft + aWidth;
  const aBottom = aTop + aHeight;

  const minLeft = margin;
  const maxLeft = Math.max(margin, vpWidth - popW - margin);
  const minTop = margin;
  const maxTop = Math.max(margin, vpHeight - popH - margin);

  const defaultOrder: PopoverPlacement[] = ["right", "left", "below", "above"];
  const preferred = options.preferredPlacement;
  const order: PopoverPlacement[] = preferred
    ? [preferred, ...defaultOrder.filter((p) => p !== preferred)]
    : defaultOrder;

  const candidates: Record<PopoverPlacement, { left: number; top: number; fits: boolean }> = {
    right: {
      left: aRight + gap,
      top: aTop,
      fits: aRight + gap + popW <= vpWidth - margin,
    },
    left: {
      left: aLeft - gap - popW,
      top: aTop,
      fits: aLeft - gap - popW >= margin,
    },
    below: {
      left: aLeft,
      top: aBottom + gap,
      fits: aBottom + gap + popH <= vpHeight - margin,
    },
    above: {
      left: aLeft,
      top: aTop - gap - popH,
      fits: aTop - gap - popH >= margin,
    },
  };

  const chosenPlacement = order.find((p) => candidates[p].fits) ?? order[0]!;
  const rawPos = candidates[chosenPlacement];

  const clampedLeft = Math.min(maxLeft, Math.max(minLeft, rawPos.left));
  const clampedTop = Math.min(maxTop, Math.max(minTop, rawPos.top));
  const clamped = clampedLeft !== rawPos.left || clampedTop !== rawPos.top;

  return Object.freeze({
    left: Math.round(clampedLeft),
    top: Math.round(clampedTop),
    placement: chosenPlacement,
    maxWidth: Math.round(maxWidth),
    clamped,
  });
}

/* -------------------------------------------------------------------------- */
/*  4. Familiar Master Actor Filtering & Safe Link Update Planner             */
/* -------------------------------------------------------------------------- */

export interface FamiliarActorCandidate {
  readonly id?: string;
  readonly uuid?: string;
  readonly name?: string;
  readonly type?: string;
  readonly img?: string | null;
  readonly isOwner?: boolean;
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
}

export interface EligibleFamiliarMasterOption {
  readonly id: string;
  readonly uuid: string | null;
  readonly name: string;
  readonly img: string | null;
}

export interface FamiliarMasterUpdatePlan {
  readonly allowed: true;
  readonly masterActorId: string | null;
  readonly patch: Readonly<Record<string, unknown>>;
}

function getActorMasterLinkId(actor: FamiliarActorCandidate | null | undefined): string | null {
  const raw = actor?.flags?.[PF1_NEXT_FLAG_SCOPE]?.[MASTER_ACTOR_ID_FLAG_KEY];
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function wouldCreateMasterCycle(
  currentActorId: string,
  candidateId: string,
  actorById: ReadonlyMap<string, FamiliarActorCandidate>,
): boolean {
  if (!currentActorId || !candidateId) return false;
  if (candidateId === currentActorId) return true;

  const visited = new Set<string>([currentActorId]);
  let cursor: string | null = candidateId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const node = actorById.get(cursor);
    if (!node) break;
    cursor = getActorMasterLinkId(node);
  }
  return false;
}

/**
 * Filter eligible Familiar master actors owned by the current user (or any actor for GM),
 * strictly excluding self and any chain that would create a master-link cycle.
 */
export function filterEligibleFamiliarMasters(
  candidates: readonly FamiliarActorCandidate[] | null | undefined,
  currentActor: FamiliarActorCandidate | null | undefined,
  options: { readonly isGM?: boolean } = {},
): readonly EligibleFamiliarMasterOption[] {
  const isGM = options.isGM === true;
  const selfId = String(currentActor?.id ?? "").trim();
  const selfUuid = String(currentActor?.uuid ?? "").trim();
  const list = Array.isArray(candidates) ? candidates : [];

  const actorById = new Map<string, FamiliarActorCandidate>();
  for (const actor of list) {
    const id = String(actor?.id ?? "").trim();
    if (id) actorById.set(id, actor);
  }

  const eligible: EligibleFamiliarMasterOption[] = [];
  const seenIds = new Set<string>();

  for (const actor of list) {
    const id = String(actor?.id ?? "").trim();
    const uuid = typeof actor?.uuid === "string" && actor.uuid.trim().length > 0 ? actor.uuid.trim() : null;
    if (!id || seenIds.has(id)) continue;
    if (selfId && id === selfId) continue;
    if (selfUuid && uuid === selfUuid) continue;
    if (!isGM && actor.isOwner !== true) continue;
    if (selfId && wouldCreateMasterCycle(selfId, id, actorById)) continue;

    seenIds.add(id);
    eligible.push(Object.freeze({
      id,
      uuid,
      name: String(actor?.name ?? id),
      img: typeof actor?.img === "string" ? actor.img : null,
    }));
  }

  eligible.sort((a, b) => a.name.localeCompare(b.name));
  return Object.freeze(eligible);
}

/**
 * Plan a validated `flags["pf1-next"].masterActorId` update for Familiar master linking.
 * Pass `null` or `""` to clear the link. Rejects non-owners, self-links, unowned actors,
 * unknown actor IDs, and cycles.
 */
export function planFamiliarMasterUpdate(
  permission: PlayModeActorPermission,
  currentActor: FamiliarActorCandidate | null | undefined,
  masterActorId: string | null | undefined,
  candidates: readonly FamiliarActorCandidate[] | null | undefined,
): FamiliarMasterUpdatePlan | PlayModeMutationRejection {
  if (!canMutateActorPlayMode(permission)) return rejectPermission();

  const normalizedId = typeof masterActorId === "string" ? masterActorId.trim() : "";
  if (!normalizedId) {
    return Object.freeze({
      allowed: true,
      masterActorId: null,
      patch: Object.freeze({
        [`flags.${PF1_NEXT_FLAG_SCOPE}.${MASTER_ACTOR_ID_FLAG_KEY}`]: null,
      }),
    });
  }

  const selfId = String(currentActor?.id ?? "").trim();
  if (selfId && normalizedId === selfId) {
    return Object.freeze({
      allowed: false,
      reason: "cycle",
      message: "An actor cannot be its own Familiar master.",
    });
  }

  const list = Array.isArray(candidates) ? candidates : [];
  const actorById = new Map<string, FamiliarActorCandidate>();
  for (const actor of list) {
    const id = String(actor?.id ?? "").trim();
    if (id) actorById.set(id, actor);
  }
  if (selfId && wouldCreateMasterCycle(selfId, normalizedId, actorById)) {
    return Object.freeze({
      allowed: false,
      reason: "cycle",
      message: "Linking this actor as master would create a circular Familiar link.",
    });
  }

  const eligible = filterEligibleFamiliarMasters(list, currentActor, { isGM: permission.isGM === true });
  if (!eligible.some((opt) => opt.id === normalizedId)) {
    return Object.freeze({
      allowed: false,
      reason: "invalid-master",
      message: "Selected master actor is missing or not accessible.",
    });
  }

  return Object.freeze({
    allowed: true,
    masterActorId: normalizedId,
    patch: Object.freeze({
      [`flags.${PF1_NEXT_FLAG_SCOPE}.${MASTER_ACTOR_ID_FLAG_KEY}`]: normalizedId,
    }),
  });
}

/* -------------------------------------------------------------------------- */
/*  5. Redundant Legacy Weapon Row Filter                                     */
/* -------------------------------------------------------------------------- */

export interface LegacyWeaponRowLike {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly system?: {
    readonly equipped?: boolean;
    readonly links?: Readonly<Record<string, unknown>>;
    readonly [key: string]: unknown;
  };
  readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
  readonly document?: {
    readonly flags?: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>;
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

export interface UnifiedStrikeRefLike {
  readonly id?: string;
  readonly sourceItemId?: string;
  readonly label?: string;
  readonly name?: string;
  readonly category?: string;
}

export interface FilteredLegacyWeaponRowsResult<T extends LegacyWeaponRowLike> {
  readonly rows: readonly (T & { readonly isRedundantLegacy: boolean })[];
  readonly hiddenRows: readonly T[];
  readonly hiddenCount: number;
  readonly totalCount: number;
  readonly showingAllLegacy: boolean;
}

function normalizeWeaponName(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Filter legacy weapon/attack rows already represented by Unified Strikes while preserving
 * non-strike weapons (unequipped backups, special attacks, etc.) and an opt-in `showLegacy` flag.
 */
export function filterRedundantLegacyWeaponRows<T extends LegacyWeaponRowLike>(
  weapons: readonly T[] | null | undefined,
  unifiedStrikes: readonly UnifiedStrikeRefLike[] | null | undefined,
  options: { readonly showLegacy?: boolean } = {},
): FilteredLegacyWeaponRowsResult<T> {
  const inputRows = Array.isArray(weapons) ? weapons : [];
  const strikes = Array.isArray(unifiedStrikes) ? unifiedStrikes : [];
  const showingAllLegacy = options.showLegacy === true;

  if (strikes.length === 0) {
    return Object.freeze({
      rows: inputRows.map((row) => ({ ...row, isRedundantLegacy: false })),
      hiddenRows: [],
      hiddenCount: 0,
      totalCount: inputRows.length,
      showingAllLegacy,
    });
  }

  const strikeSourceIds = new Set<string>();
  const strikeLabels = new Set<string>();
  for (const strike of strikes) {
    if (!strike || strike.category === "maneuver") continue;
    const sid = String(strike.sourceItemId ?? "").trim();
    if (sid) strikeSourceIds.add(sid);
    const lbl = normalizeWeaponName(strike.label ?? strike.name);
    if (lbl) strikeLabels.add(lbl);
  }

  const visible: (T & { readonly isRedundantLegacy: boolean })[] = [];
  const hidden: T[] = [];

  for (const row of inputRows) {
    if (!row) continue;
    const rowId = String(row.id ?? "").trim();
    const rowType = String(row.type ?? "weapon").toLowerCase();
    const rowName = normalizeWeaponName(row.name);
    const rowFlags = row.flags ?? row.document?.flags;
    const linkedWeaponId = typeof rowFlags?.[PF1_NEXT_FLAG_SCOPE]?.linkedWeaponId === "string"
      ? String(rowFlags[PF1_NEXT_FLAG_SCOPE]!.linkedWeaponId).trim()
      : "";
    const isExplicitlyUnequipped = rowType === "weapon" && row.system?.equipped === false;

    const matchedById = Boolean(
      (rowId && strikeSourceIds.has(rowId))
      || (linkedWeaponId && strikeSourceIds.has(linkedWeaponId)),
    );
    const matchedByName = !isExplicitlyUnequipped
      && (rowType === "weapon" || rowType === "attack")
      && rowName.length > 0
      && strikeLabels.has(rowName);

    const isRedundant = matchedById || matchedByName;
    if (isRedundant && !showingAllLegacy) {
      hidden.push(row);
    }
    else {
      visible.push({ ...row, isRedundantLegacy: isRedundant });
    }
  }

  return Object.freeze({
    rows: visible,
    hiddenRows: hidden,
    hiddenCount: hidden.length,
    totalCount: inputRows.length,
    showingAllLegacy,
  });
}
