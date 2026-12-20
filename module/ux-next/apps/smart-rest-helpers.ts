/**
 * Pure-TypeScript Smart Rest helpers for PF1e-Next.
 *
 * Zero Foundry VTT globals — safe for headless Node / Vitest execution.
 * Provides:
 * - Dirty daily resource detection (missing HP, ability damage excluding drain,
 *   expended spell slots/prepared spells/spell points, depleted daily items
 *   excluding consumable wands/scrolls/staffs/potions).
 * - Expiring buff detection over a configurable rest window (default 8h / 28800s).
 * - Non-clobbering `Keep Yesterday's Preparations` snapshot & slot-capped restore
 *   planner persisted under `flags["pf1-next"].lastPreparedSpells`.
 *
 * Provenance: original_book_verified: false.
 */

import {
  REST_8H_SECONDS,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  SECONDS_PER_ROUND,
  computeDurationSeconds,
  formatShortDurationLabel,
  type BuffDurationKind,
  type TimedBuff,
} from "../../combat-next/buff-clock-manager";

export const REST_8H_DURATION_SECONDS = REST_8H_SECONDS;
export const PF1_NEXT_FLAG_SCOPE = "pf1-next" as const;
export const LAST_PREPARED_SPELLS_FLAG = "lastPreparedSpells" as const;

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const NON_RECOVERABLE_CONSUMABLE_TYPES = new Set(["wand", "scroll", "staff", "potion"]);

export interface ActorItemLike {
  readonly id?: string;
  readonly _id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly active?: boolean;
  readonly system?: Record<string, unknown>;
}

export interface ActorSnapshotLike {
  readonly id?: string;
  readonly name?: string;
  readonly system?: Record<string, unknown>;
  readonly items?: Iterable<ActorItemLike> | null;
  readonly timedBuffs?: readonly Partial<TimedBuff>[] | null;
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
}

export interface ExpendedSpellSlotEntry {
  readonly spellbook: string;
  readonly level: number;
  readonly value: number;
  readonly max: number;
  readonly expended: number;
  readonly kind: "slot" | "prepared" | "spell-points";
  readonly spellId?: string;
  readonly name?: string;
}

export interface DepletedDailyItemEntry {
  readonly itemId: string;
  readonly name: string;
  readonly type: string;
  readonly value: number;
  readonly max: number;
  readonly missing: number;
}

export interface ExpiringRestBuffEntry {
  readonly id: string;
  readonly name: string;
  readonly remainingSeconds: number;
  readonly shortLabel: string;
  readonly source: "timed-buff" | "actor-buff-item";
}

export interface SmartRestSummary {
  readonly hours: number;
  readonly durationSeconds: number;
  readonly dirtyResources: {
    readonly missingHp: number;
    readonly currentHp: number;
    readonly maxHp: number;
    readonly nonlethalHp: number;
    readonly hasMissingHp: boolean;
    readonly abilityDamageKeys: readonly string[];
    readonly abilityDrainKeys: readonly string[];
    readonly hasAbilityDrain: boolean;
    readonly expendedSpellSlots: readonly ExpendedSpellSlotEntry[];
    readonly totalExpendedSpells: number;
    readonly depletedDailyItems: readonly DepletedDailyItemEntry[];
    readonly nonRecoverableConsumableCount: number;
    readonly hasDirtyHealth: boolean;
    readonly hasDirtyDailyUses: boolean;
  };
  readonly expiringBuffs: readonly ExpiringRestBuffEntry[];
  readonly nonRecoverableNotes: readonly string[];
  readonly recommendedOptions: {
    readonly restoreHealth: boolean;
    readonly restoreDailyUses: boolean;
    readonly hours: number;
  };
  readonly savedPreparationsCount: number;
  readonly hasSavedPreparations: boolean;
  readonly hasCurrentPreparations: boolean;
  readonly originalBookVerified: false;
}

export interface PreparedSpellEntry {
  readonly spellId: string;
  readonly spellbook: string;
  readonly level: number;
  readonly name: string;
  readonly preparedMax: number;
}

export interface LastPreparedSpellsSnapshot {
  readonly version: 1;
  readonly savedAtMs: number | null;
  readonly entries: readonly PreparedSpellEntry[];
  readonly slotCapsByBookAndLevel: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface PreparedSpellItemUpdate {
  readonly _id: string;
  readonly "system.preparation.value": number;
  readonly "system.preparation.max": number;
}

export interface CappedPreparationEntry {
  readonly spellId: string;
  readonly name: string;
  readonly spellbook: string;
  readonly level: number;
  readonly requested: number;
  readonly granted: number;
}

export interface KeepPreparationsPlan {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly itemUpdates: readonly PreparedSpellItemUpdate[];
  readonly cappedEntries: readonly CappedPreparationEntry[];
  readonly skippedMissingSpellIds: readonly string[];
  readonly totalRequested: number;
  readonly totalPreparedRestored: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && !UNSAFE_KEYS.has(key);
}

function itemIdOf(item: ActorItemLike): string {
  return String(item.id ?? item._id ?? "").trim();
}

function toItemsArray(actor: ActorSnapshotLike | null | undefined): ActorItemLike[] {
  if (!actor?.items) return [];
  const out: ActorItemLike[] = [];
  for (const item of actor.items) {
    if (item && typeof item === "object") out.push(item);
  }
  return out;
}

function getSpellProfileKey(sys: Record<string, unknown> | null | undefined): string {
  const raw = String(sys?.profile ?? sys?.spellbook ?? "primary").trim();
  return raw || "primary";
}

interface SpellcastingProfileMeta {
  readonly isSpontaneous: boolean;
  readonly cantripsLimited: boolean | null;
  readonly slotCaps: Map<number, number>;
}

function readSpellcastingProfiles(
  actor: ActorSnapshotLike | null | undefined,
): Map<string, SpellcastingProfileMeta> {
  const profiles = new Map<string, SpellcastingProfileMeta>();

  const ensureProfile = (bookKey: string): SpellcastingProfileMeta => {
    let meta = profiles.get(bookKey);
    if (!meta) {
      meta = { isSpontaneous: false, cantripsLimited: null, slotCaps: new Map<number, number>() };
      profiles.set(bookKey, meta);
    }
    return meta;
  };

  const readBookSpells = (meta: SpellcastingProfileMeta, spellsObj: Record<string, unknown> | null): void => {
    if (!spellsObj) return;
    for (let lvl = 0; lvl <= 9; lvl++) {
      const slot = asRecord(spellsObj[`spell${lvl}`]);
      if (!slot) continue;
      const max = asFiniteNumber(slot.max);
      if (max !== null) {
        meta.slotCaps.set(lvl, Math.max(0, Math.floor(max)));
      }
    }
  };

  // Legacy/normalized actor.system.attributes.spells.spellbooks
  const sysAttrs = asRecord(actor?.system?.attributes);
  const sysSpells = asRecord(sysAttrs?.spells);
  const spellbooks = asRecord(sysSpells?.spellbooks);
  if (spellbooks) {
    for (const [bookKey, rawBook] of Object.entries(spellbooks)) {
      if (!isSafeKey(bookKey)) continue;
      const book = asRecord(rawBook);
      if (!book) continue;
      const meta = ensureProfile(bookKey);
      const isSpont = book.spontaneous === true || book.spellPreparationMode === "spontaneous";
      const cantripsObj = asRecord(book.cantrips);
      profiles.set(bookKey, {
        isSpontaneous: meta.isSpontaneous || isSpont,
        cantripsLimited: typeof cantripsObj?.limited === "boolean" ? cantripsObj.limited : meta.cantripsLimited,
        slotCaps: meta.slotCaps,
      });
      readBookSpells(profiles.get(bookKey)!, asRecord(book.spells));
    }
  }

  // Live PF1e v14 spellcasting profile items
  for (const item of toItemsArray(actor)) {
    if (item.type !== "spellcasting") continue;
    const sys = asRecord(item.system);
    const bookKey = String(sys?.identifier ?? sys?.slug ?? sys?.spellbook ?? itemIdOf(item) ?? "primary").trim();
    if (!isSafeKey(bookKey)) continue;

    const existing = ensureProfile(bookKey);
    const isSpont = sys?.type === "spontaneous"
      || (sys?.spontaneous === true && sys?.prepared !== true);
    const cantripsObj = asRecord(sys?.cantrips);
    const cantripsLimited = typeof cantripsObj?.limited === "boolean"
      ? cantripsObj.limited
      : (isSpont ? false : existing.cantripsLimited);

    const meta: SpellcastingProfileMeta = {
      isSpontaneous: existing.isSpontaneous || isSpont,
      cantripsLimited,
      slotCaps: existing.slotCaps,
    };
    profiles.set(bookKey, meta);

    // Live PF1e v14 system.levels[lvl].{preparation, slots}.max
    const rawLevels = sys?.levels;
    if (rawLevels && typeof rawLevels === "object") {
      for (let lvl = 0; lvl <= 9; lvl++) {
        const levelData = asRecord(
          Array.isArray(rawLevels) ? rawLevels[lvl] : (rawLevels as Record<string, unknown>)[String(lvl)],
        );
        if (!levelData) continue;
        const prepMax = asFiniteNumber(asRecord(levelData.preparation)?.max);
        const slotMax = asFiniteNumber(asRecord(levelData.slots)?.max);
        const resolvedMax = prepMax !== null ? prepMax : slotMax;
        if (resolvedMax !== null) {
          meta.slotCaps.set(lvl, Math.max(0, Math.floor(resolvedMax)));
        }
      }
    }

    // Legacy fallbacks on spellcasting items
    readBookSpells(meta, asRecord(sys?.spells));
    readBookSpells(meta, asRecord(sys?.slots));
    const directMax = asRecord(sys?.slotMax);
    if (directMax) {
      for (let lvl = 0; lvl <= 9; lvl++) {
        const max = asFiniteNumber(directMax[String(lvl)] ?? directMax[`spell${lvl}`]);
        if (max !== null) {
          meta.slotCaps.set(lvl, Math.max(0, Math.floor(max)));
        }
      }
    }
  }

  return profiles;
}

function readSlotCapsFromActor(actor: ActorSnapshotLike | null | undefined): Map<string, Map<number, number>> {
  const caps = new Map<string, Map<number, number>>();
  for (const [book, meta] of readSpellcastingProfiles(actor).entries()) {
    if (meta.slotCaps.size > 0) caps.set(book, meta.slotCaps);
  }
  return caps;
}

function shouldSkipSpellFromPreparationSnapshot(
  profiles: Map<string, SpellcastingProfileMeta>,
  spellbook: string,
  level: number,
): boolean {
  const meta = profiles.get(spellbook);
  if (!meta) return false;
  if (meta.isSpontaneous) return true;
  if (level === 0 && meta.cantripsLimited !== true) return true;
  return false;
}

function serializeSlotCaps(
  caps: Map<string, Map<number, number>>,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const [book, levelMap] of caps.entries()) {
    if (!isSafeKey(book)) continue;
    const levels: Record<string, number> = {};
    for (const [lvl, max] of levelMap.entries()) {
      levels[String(lvl)] = max;
    }
    if (Object.keys(levels).length > 0) out[book] = levels;
  }
  return out;
}

function isNonRecoverableConsumable(item: ActorItemLike): boolean {
  if (item.type !== "consumable") return false;
  const sys = asRecord(item.system);
  const subType = String(sys?.subType ?? sys?.consumableType ?? sys?.subtype ?? "").trim().toLowerCase();
  if (NON_RECOVERABLE_CONSUMABLE_TYPES.has(subType)) return true;
  return false;
}

function parseBuffDurationSeconds(item: ActorItemLike, casterLevelFallback = 1): number | null {
  const sys = asRecord(item.system);
  const duration = asRecord(sys?.duration);
  if (!duration) return null;

  const unitsRaw = String(duration.units ?? duration.kind ?? "").trim().toLowerCase();
  if (!unitsRaw || unitsRaw === "perm" || unitsRaw === "permanent" || unitsRaw === "inst" || unitsRaw === "spec") {
    return null;
  }

  const explicitSeconds = asFiniteNumber(duration.remainingSeconds ?? duration.seconds);
  if (explicitSeconds !== null) return Math.max(0, explicitSeconds);

  const cl = Math.max(1, Math.floor(asFiniteNumber(duration.casterLevel ?? sys?.level) ?? casterLevelFallback));
  if (
    unitsRaw === "round/level"
    || unitsRaw === "minute/level"
    || unitsRaw === "10 min/level"
    || unitsRaw === "hour/level"
    || unitsRaw === "fixed-rounds"
  ) {
    return computeDurationSeconds({
      kind: unitsRaw as BuffDurationKind,
      casterLevel: cl,
      rounds: Math.max(1, Math.floor(asFiniteNumber(duration.value) ?? 1)),
      multiplier: Math.max(1, asFiniteNumber(duration.multiplier) ?? 1),
    });
  }

  const value = asFiniteNumber(duration.value);
  if (value === null || value < 0) return null;

  switch (unitsRaw) {
    case "turn":
    case "turns":
    case "round":
    case "rounds":
      return value * SECONDS_PER_ROUND;
    case "minute":
    case "minutes":
    case "min":
      return value * SECONDS_PER_MINUTE;
    case "hour":
    case "hours":
    case "hr":
      return value * SECONDS_PER_HOUR;
    case "day":
    case "days":
      return value * SECONDS_PER_DAY;
    default:
      return null;
  }
}

/**
 * Validates and normalizes a stored `flags["pf1-next"].lastPreparedSpells` value.
 */
export function normalizePreparedSpellsSnapshot(raw: unknown): LastPreparedSpellsSnapshot | null {
  const rec = asRecord(raw);
  if (!rec || !Array.isArray(rec.entries)) return null;

  const seenIds = new Set<string>();
  const entries: PreparedSpellEntry[] = [];
  for (const rawEntry of rec.entries) {
    const e = asRecord(rawEntry);
    if (!e) continue;
    const spellId = String(e.spellId ?? "").trim();
    const spellbook = String(e.spellbook ?? "primary").trim() || "primary";
    const level = Math.trunc(asFiniteNumber(e.level) ?? -1);
    const preparedMax = Math.floor(asFiniteNumber(e.preparedMax) ?? 0);
    if (!spellId || !isSafeKey(spellId) || !isSafeKey(spellbook)) continue;
    if (seenIds.has(spellId)) continue;
    if (level < 0 || level > 9 || preparedMax <= 0) continue;
    seenIds.add(spellId);
    entries.push({
      spellId,
      spellbook,
      level,
      name: String(e.name ?? spellId),
      preparedMax,
    });
  }

  const slotCapsByBookAndLevel: Record<string, Record<string, number>> = {};
  const rawCaps = asRecord(rec.slotCapsByBookAndLevel);
  if (rawCaps) {
    for (const [book, rawBookLevels] of Object.entries(rawCaps)) {
      if (!isSafeKey(book)) continue;
      const lvlObj = asRecord(rawBookLevels);
      if (!lvlObj) continue;
      const outLevels: Record<string, number> = {};
      for (const [lvlKey, rawMax] of Object.entries(lvlObj)) {
        const lvlNum = Math.trunc(asFiniteNumber(lvlKey) ?? -1);
        const maxNum = asFiniteNumber(rawMax);
        if (lvlNum < 0 || lvlNum > 9 || maxNum === null) continue;
        outLevels[String(lvlNum)] = Math.max(0, Math.floor(maxNum));
      }
      if (Object.keys(outLevels).length > 0) slotCapsByBookAndLevel[book] = outLevels;
    }
  }

  return {
    version: 1,
    savedAtMs: asFiniteNumber(rec.savedAtMs),
    entries,
    slotCapsByBookAndLevel,
  };
}

/**
 * Captures the actor's currently prepared spells into a minimal snapshot object.
 * Returns `null` if the actor has no prepared spells (`preparedMax > 0`), so callers
 * never overwrite an existing saved snapshot with an empty one.
 */
export function snapshotPreparedSpells(
  actorSnapshot: ActorSnapshotLike | null | undefined,
  options: { readonly nowMs?: number } = {},
): LastPreparedSpellsSnapshot | null {
  const items = toItemsArray(actorSnapshot);
  const profiles = readSpellcastingProfiles(actorSnapshot);
  const seenIds = new Set<string>();
  const entries: PreparedSpellEntry[] = [];

  for (const item of items) {
    if (item.type !== "spell") continue;
    const spellId = itemIdOf(item);
    if (!spellId || !isSafeKey(spellId) || seenIds.has(spellId)) continue;
    const sys = asRecord(item.system);
    const spellbook = getSpellProfileKey(sys);
    if (!isSafeKey(spellbook)) continue;
    const level = Math.max(0, Math.min(9, Math.trunc(asFiniteNumber(sys?.level) ?? 0)));
    if (shouldSkipSpellFromPreparationSnapshot(profiles, spellbook, level)) continue;

    const prep = asRecord(sys?.preparation);
    const maxVal = asFiniteNumber(prep?.max);
    const curVal = asFiniteNumber(prep?.value);
    const preparedMax = Math.max(0, Math.floor(maxVal !== null ? maxVal : (curVal ?? 0)));
    if (preparedMax <= 0) continue;

    seenIds.add(spellId);
    entries.push({
      spellId,
      spellbook,
      level,
      name: String(item.name ?? spellId),
      preparedMax,
    });
  }

  if (entries.length === 0) return null;

  return {
    version: 1,
    savedAtMs: options.nowMs ?? Date.now(),
    entries,
    slotCapsByBookAndLevel: serializeSlotCaps(readSlotCapsFromActor(actorSnapshot)),
  };
}

/**
 * Returns a non-clobbering flag update payload for `flags["pf1-next"].lastPreparedSpells`,
 * or `null` when writing would overwrite an existing valid snapshot or store an empty one.
 */
export function buildNonClobberingPreparedSpellsFlagUpdate(
  existingFlag: unknown,
  newSnapshot: LastPreparedSpellsSnapshot | null,
  options: { readonly preserveExisting?: boolean } = {},
): {
  readonly flagScope: typeof PF1_NEXT_FLAG_SCOPE;
  readonly flagKey: typeof LAST_PREPARED_SPELLS_FLAG;
  readonly value: LastPreparedSpellsSnapshot;
} | null {
  if (!newSnapshot || newSnapshot.entries.length === 0) return null;
  const preserveExisting = options.preserveExisting ?? true;
  if (preserveExisting) {
    const existing = normalizePreparedSpellsSnapshot(existingFlag);
    if (existing && existing.entries.length > 0) return null;
  }
  return {
    flagScope: PF1_NEXT_FLAG_SCOPE,
    flagKey: LAST_PREPARED_SPELLS_FLAG,
    value: newSnapshot,
  };
}

/**
 * Plans embedded Item updates to restore yesterday's prepared spells strictly within
 * the actor's current spell slot maxima.
 */
export function planKeepYesterdaysPreparations(
  rawSnapshot: unknown,
  currentActorSnapshot: ActorSnapshotLike | null | undefined,
): KeepPreparationsPlan {
  const snapshot = normalizePreparedSpellsSnapshot(rawSnapshot);
  if (!snapshot || snapshot.entries.length === 0) {
    return {
      ok: false,
      reason: "no-saved-preparations",
      itemUpdates: [],
      cappedEntries: [],
      skippedMissingSpellIds: [],
      totalRequested: 0,
      totalPreparedRestored: 0,
    };
  }

  const ownedSpells = toItemsArray(currentActorSnapshot).filter((item) => item.type === "spell");
  const ownedSpellIds = new Set<string>();
  for (const item of ownedSpells) {
    const id = itemIdOf(item);
    if (id) ownedSpellIds.add(id);
  }

  const snapshotSpellIds = new Set(snapshot.entries.map((entry) => entry.spellId));
  const touchedBookLevels = new Set<string>();

  const profiles = readSpellcastingProfiles(currentActorSnapshot);
  const liveSlotCaps = readSlotCapsFromActor(currentActorSnapshot);
  const usedByBookLevel = new Map<string, number>();
  const itemUpdates: PreparedSpellItemUpdate[] = [];
  const cappedEntries: CappedPreparationEntry[] = [];
  const skippedMissingSpellIds: string[] = [];

  let totalRequested = 0;
  let totalPreparedRestored = 0;

  for (const entry of snapshot.entries) {
    if (shouldSkipSpellFromPreparationSnapshot(profiles, entry.spellbook, entry.level)) continue;
    totalRequested += entry.preparedMax;
    if (!ownedSpellIds.has(entry.spellId)) {
      skippedMissingSpellIds.push(entry.spellId);
      continue;
    }

    const capKey = `${entry.spellbook}:${entry.level}`;
    touchedBookLevels.add(capKey);
    const liveCap = liveSlotCaps.get(entry.spellbook)?.get(entry.level);
    const snapshotCapRaw = snapshot.slotCapsByBookAndLevel[entry.spellbook]?.[String(entry.level)];
    const effectiveCap = liveCap !== undefined
      ? liveCap
      : (snapshotCapRaw !== undefined ? snapshotCapRaw : Infinity);

    const usedSoFar = usedByBookLevel.get(capKey) ?? 0;
    const remainingCap = effectiveCap === Infinity ? entry.preparedMax : Math.max(0, effectiveCap - usedSoFar);
    const granted = Math.min(entry.preparedMax, remainingCap);

    if (granted < entry.preparedMax) {
      cappedEntries.push({
        spellId: entry.spellId,
        name: entry.name,
        spellbook: entry.spellbook,
        level: entry.level,
        requested: entry.preparedMax,
        granted,
      });
    }

    usedByBookLevel.set(capKey, usedSoFar + granted);
    totalPreparedRestored += granted;
    itemUpdates.push({
      _id: entry.spellId,
      "system.preparation.value": granted,
      "system.preparation.max": granted,
    });
  }

  // Clear other prepared spells in restored (spellbook, level) buckets so total prepared never exceeds slot caps
  for (const item of ownedSpells) {
    const id = itemIdOf(item);
    if (!id || snapshotSpellIds.has(id)) continue;
    const sys = asRecord(item.system);
    const book = getSpellProfileKey(sys);
    const lvl = Math.max(0, Math.min(9, Math.trunc(asFiniteNumber(sys?.level) ?? 0)));
    if (shouldSkipSpellFromPreparationSnapshot(profiles, book, lvl)) continue;
    if (!touchedBookLevels.has(`${book}:${lvl}`)) continue;
    const prep = asRecord(sys?.preparation);
    const curMax = Math.max(0, Math.floor(asFiniteNumber(prep?.max) ?? 0));
    const curVal = Math.max(0, Math.floor(asFiniteNumber(prep?.value) ?? 0));
    if (curMax > 0 || curVal > 0) {
      itemUpdates.push({
        _id: id,
        "system.preparation.value": 0,
        "system.preparation.max": 0,
      });
    }
  }

  return {
    ok: true,
    reason: null,
    itemUpdates,
    cappedEntries,
    skippedMissingSpellIds,
    totalRequested,
    totalPreparedRestored,
  };
}

/**
 * Evaluates an actor snapshot for the Smart Rest dialog:
 * - Detects dirty daily resources (HP, ability damage, spell slots, daily items).
 * - Excludes ability drain and wand/scroll/staff/potion charges from auto-recovery.
 * - Lists buffs expiring during the rest window (default 8h / 28800s).
 * - Reports saved `Keep Yesterday's Preparations` availability.
 */
export function buildSmartRestSummary(
  actorSnapshot: ActorSnapshotLike | null | undefined,
  options: {
    readonly hours?: number;
    readonly currentWorldTimeSeconds?: number;
  } = {},
): SmartRestSummary {
  const hours = Math.max(0, Math.floor(asFiniteNumber(options.hours) ?? 8));
  const durationSeconds = hours * SECONDS_PER_HOUR;
  const currentWorldTimeSeconds = Math.max(0, asFiniteNumber(options.currentWorldTimeSeconds) ?? 0);

  const sys = asRecord(actorSnapshot?.system);
  const attrs = asRecord(sys?.attributes);
  const hp = asRecord(attrs?.hp);
  const maxHp = Math.max(0, asFiniteNumber(hp?.max) ?? 0);
  const currentHp = asFiniteNumber(hp?.value) ?? maxHp;
  const nonlethalHp = Math.max(0, asFiniteNumber(hp?.nonlethal) ?? 0);
  const missingHp = Math.max(0, maxHp - currentHp);

  // Ability damage recovers on rest; Ability drain does NOT auto-recover.
  const abilityDamageKeys: string[] = [];
  const abilityDrainKeys: string[] = [];
  const abilities = asRecord(sys?.abilities);
  if (abilities) {
    for (const [key, rawAbil] of Object.entries(abilities)) {
      if (!isSafeKey(key)) continue;
      const abil = asRecord(rawAbil);
      if (!abil) continue;
      const dmg = asFiniteNumber(abil.damage) ?? 0;
      const drain = asFiniteNumber(abil.drain) ?? 0;
      if (dmg > 0) abilityDamageKeys.push(key);
      if (drain > 0) abilityDrainKeys.push(key);
    }
  }

  const expendedSpellSlots: ExpendedSpellSlotEntry[] = [];
  const depletedDailyItems: DepletedDailyItemEntry[] = [];
  const expiringBuffs: ExpiringRestBuffEntry[] = [];
  const seenBuffIds = new Set<string>();
  let nonRecoverableConsumableCount = 0;

  // Legacy/normalized spellbooks on system.attributes.spells.spellbooks
  const sysSpells = asRecord(attrs?.spells);
  const spellbooks = asRecord(sysSpells?.spellbooks);
  if (spellbooks) {
    for (const [bookKey, rawBook] of Object.entries(spellbooks)) {
      if (!isSafeKey(bookKey)) continue;
      const book = asRecord(rawBook);
      const bookSpells = asRecord(book?.spells);
      if (bookSpells) {
        for (let lvl = 0; lvl <= 9; lvl++) {
          const slot = asRecord(bookSpells[`spell${lvl}`]);
          if (!slot) continue;
          const max = Math.max(0, Math.floor(asFiniteNumber(slot.max) ?? 0));
          const val = Math.max(0, Math.floor(asFiniteNumber(slot.value) ?? max));
          if (max > 0 && val < max) {
            expendedSpellSlots.push({
              spellbook: bookKey,
              level: lvl,
              value: val,
              max,
              expended: max - val,
              kind: "slot",
            });
          }
        }
      }
      const sp = asRecord(book?.spellPoints);
      if (sp) {
        const spMax = Math.max(0, Math.floor(asFiniteNumber(sp.max) ?? 0));
        const spVal = Math.max(0, Math.floor(asFiniteNumber(sp.value) ?? spMax));
        if (spMax > 0 && spVal < spMax) {
          expendedSpellSlots.push({
            spellbook: bookKey,
            level: 0,
            value: spVal,
            max: spMax,
            expended: spMax - spVal,
            kind: "spell-points",
          });
        }
      }
    }
  }

  for (const item of toItemsArray(actorSnapshot)) {
    const id = itemIdOf(item);
    const name = String(item.name ?? id ?? "Item");
    const type = String(item.type ?? "unknown");
    const itemSys = asRecord(item.system);

    if (type === "spellcasting") {
      const bookKey = String(itemSys?.identifier ?? itemSys?.slug ?? itemSys?.spellbook ?? id ?? "primary");
      const rawLevels = itemSys?.levels;
      if (rawLevels && typeof rawLevels === "object") {
        for (let lvl = 0; lvl <= 9; lvl++) {
          const levelData = asRecord(
            Array.isArray(rawLevels) ? rawLevels[lvl] : (rawLevels as Record<string, unknown>)[String(lvl)],
          );
          const slotsObj = asRecord(levelData?.slots);
          const slotMax = asFiniteNumber(slotsObj?.max);
          const slotUsed = asFiniteNumber(slotsObj?.used);
          if (slotMax !== null && slotMax > 0 && slotUsed !== null && slotUsed > 0) {
            const clampedUsed = Math.min(Math.floor(slotMax), Math.floor(slotUsed));
            expendedSpellSlots.push({
              spellbook: bookKey,
              level: lvl,
              value: Math.max(0, Math.floor(slotMax) - clampedUsed),
              max: Math.floor(slotMax),
              expended: clampedUsed,
              kind: "slot",
            });
          }
        }
      }
      const bookSpells = asRecord(itemSys?.spells ?? itemSys?.slots);
      if (bookSpells) {
        for (let lvl = 0; lvl <= 9; lvl++) {
          const slot = asRecord(bookSpells[`spell${lvl}`]);
          if (!slot) continue;
          const max = Math.max(0, Math.floor(asFiniteNumber(slot.max) ?? 0));
          const val = Math.max(0, Math.floor(asFiniteNumber(slot.value) ?? max));
          if (max > 0 && val < max) {
            expendedSpellSlots.push({
              spellbook: bookKey,
              level: lvl,
              value: val,
              max,
              expended: max - val,
              kind: "slot",
            });
          }
        }
      }
      const sp = asRecord(itemSys?.spellPoints);
      if (sp) {
        const spMax = Math.max(0, Math.floor(asFiniteNumber(sp.max) ?? 0));
        const spVal = Math.max(0, Math.floor(asFiniteNumber(sp.value) ?? spMax));
        if (spMax > 0 && spVal < spMax) {
          expendedSpellSlots.push({
            spellbook: bookKey,
            level: 0,
            value: spVal,
            max: spMax,
            expended: spMax - spVal,
            kind: "spell-points",
          });
        }
      }
      continue;
    }

    if (type === "spell") {
      const prep = asRecord(itemSys?.preparation);
      const max = Math.max(0, Math.floor(asFiniteNumber(prep?.max) ?? 0));
      const val = Math.max(0, Math.floor(asFiniteNumber(prep?.value) ?? max));
      if (max > 0 && val < max) {
        expendedSpellSlots.push({
          spellbook: getSpellProfileKey(itemSys),
          level: Math.max(0, Math.min(9, Math.trunc(asFiniteNumber(itemSys?.level) ?? 0))),
          value: val,
          max,
          expended: max - val,
          kind: "prepared",
          spellId: id,
          name,
        });
      }
      continue;
    }

    if (type === "buff") {
      const isActive = item.active === true || itemSys?.active === true;
      if (isActive && id && !seenBuffIds.has(id)) {
        const remainingSeconds = parseBuffDurationSeconds(item);
        if (remainingSeconds !== null && remainingSeconds <= durationSeconds) {
          seenBuffIds.add(id);
          expiringBuffs.push({
            id,
            name,
            remainingSeconds,
            shortLabel: formatShortDurationLabel(remainingSeconds),
            source: "actor-buff-item",
          });
        }
      }
      continue;
    }

    if (isNonRecoverableConsumable(item)) {
      const uses = asRecord(itemSys?.uses);
      const max = asFiniteNumber(uses?.max) ?? 0;
      const val = asFiniteNumber(uses?.value) ?? max;
      if (max > 0 && val < max) {
        nonRecoverableConsumableCount += 1;
      }
      continue;
    }

    const uses = asRecord(itemSys?.uses);
    const per = String(uses?.per ?? "").trim().toLowerCase();
    if (per === "day") {
      const max = Math.max(0, Math.floor(asFiniteNumber(uses?.max) ?? 0));
      const val = Math.max(0, Math.floor(asFiniteNumber(uses?.value) ?? max));
      if (max > 0 && val < max) {
        depletedDailyItems.push({
          itemId: id,
          name,
          type,
          value: val,
          max,
          missing: max - val,
        });
      }
    }
  }

  // Timed buffs from BuffClockManager
  for (const tb of actorSnapshot?.timedBuffs ?? []) {
    if (!tb || typeof tb !== "object") continue;
    const id = String(tb.id ?? "").trim();
    if (!id || seenBuffIds.has(id)) continue;
    if (tb.durationKind === "permanent") continue;

    let remainingSeconds: number | null = null;
    if (tb.durationKind === "concentration") {
      if (typeof tb.maxDurationSeconds === "number" && Number.isFinite(tb.maxDurationSeconds)) {
        const elapsed = typeof tb.startedAtSeconds === "number"
          ? Math.max(0, currentWorldTimeSeconds - tb.startedAtSeconds)
          : 0;
        remainingSeconds = Math.max(0, tb.maxDurationSeconds - elapsed);
      }
    }
    else if (typeof tb.expiresAtSeconds === "number" && Number.isFinite(tb.expiresAtSeconds)) {
      remainingSeconds = Math.max(0, tb.expiresAtSeconds - currentWorldTimeSeconds);
    }
    else if (typeof tb.totalDurationSeconds === "number" && Number.isFinite(tb.totalDurationSeconds)) {
      remainingSeconds = Math.max(0, tb.totalDurationSeconds);
    }

    if (remainingSeconds !== null && remainingSeconds <= durationSeconds) {
      seenBuffIds.add(id);
      expiringBuffs.push({
        id,
        name: String(tb.name ?? id),
        remainingSeconds,
        shortLabel: formatShortDurationLabel(remainingSeconds),
        source: "timed-buff",
      });
    }
  }

  expiringBuffs.sort((a, b) => a.remainingSeconds - b.remainingSeconds || a.name.localeCompare(b.name));

  const totalExpendedSpells = expendedSpellSlots.reduce((sum, entry) => sum + entry.expended, 0);
  const hasMissingHp = missingHp > 0 || nonlethalHp > 0;
  const hasDirtyHealth = hasMissingHp || abilityDamageKeys.length > 0;
  const hasDirtyDailyUses = totalExpendedSpells > 0 || depletedDailyItems.length > 0;

  const nonRecoverableNotes: string[] = [];
  if (abilityDrainKeys.length > 0) {
    nonRecoverableNotes.push(`Ability drain (${abilityDrainKeys.join(", ")}) does not recover on rest.`);
  }
  if (nonRecoverableConsumableCount > 0) {
    nonRecoverableNotes.push("Wand, scroll, staff, and potion charges do not recharge on rest.");
  }

  const savedSnapshot = normalizePreparedSpellsSnapshot(
    actorSnapshot?.flags?.[PF1_NEXT_FLAG_SCOPE]?.[LAST_PREPARED_SPELLS_FLAG],
  );
  const currentSnapshot = snapshotPreparedSpells(actorSnapshot);

  return {
    hours,
    durationSeconds,
    dirtyResources: {
      missingHp,
      currentHp,
      maxHp,
      nonlethalHp,
      hasMissingHp,
      abilityDamageKeys,
      abilityDrainKeys,
      hasAbilityDrain: abilityDrainKeys.length > 0,
      expendedSpellSlots,
      totalExpendedSpells,
      depletedDailyItems,
      nonRecoverableConsumableCount,
      hasDirtyHealth,
      hasDirtyDailyUses,
    },
    expiringBuffs,
    nonRecoverableNotes,
    recommendedOptions: {
      restoreHealth: hasDirtyHealth,
      restoreDailyUses: hasDirtyDailyUses,
      hours,
    },
    savedPreparationsCount: savedSnapshot?.entries.length ?? 0,
    hasSavedPreparations: Boolean(savedSnapshot && savedSnapshot.entries.length > 0),
    hasCurrentPreparations: Boolean(currentSnapshot && currentSnapshot.entries.length > 0),
    originalBookVerified: false,
  };
}
