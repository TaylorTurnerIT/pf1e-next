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
import { resolveSimpleBuffFormulaValue } from "../../combat-next/foundry-clock-bridge.mjs";
import {
  normalizeAbpConfig,
  type AbpRulesConfig,
  type AbpTweaksConfig,
  type ActorAbpArmorAttunementSelection,
  type ActorAbpPendingAttunement,
  type ActorAbpWeaponAttunementSelection,
} from "../../rules/abp-engine";

export const REST_8H_DURATION_SECONDS = REST_8H_SECONDS;
export const PF1_NEXT_FLAG_SCOPE = "pf1-next" as const;
export const LAST_PREPARED_SPELLS_FLAG = "lastPreparedSpells" as const;
export const SUBSYSTEMS_HUB_REST_FLAG = "subsystemsHub" as const;
export const ABP_REST_FLAG = "abp" as const;
export const ABP_FINALIZE_ATTUNEMENT_LABEL = "Finalize pending ABP attunement" as const;

export type SmartRestAbpConfigInput = Partial<Omit<AbpRulesConfig, "tweaks">> & {
  readonly tweaks?: Partial<AbpTweaksConfig>;
};

export interface AbpAttunementResetPlan {
  readonly hasPendingAttunement: boolean;
  readonly appliesOnThisRest: boolean;
  readonly label: string | null;
  readonly reattunementTime: AbpTweaksConfig["reattunementTime"] | null;
  readonly pendingAttunement: ActorAbpPendingAttunement | null;
  readonly nextArmorAttunement: Partial<ActorAbpArmorAttunementSelection> | null;
  readonly nextWeaponAttunement: Partial<ActorAbpWeaponAttunementSelection> | null;
  readonly flagPatch: Readonly<Record<string, unknown>>;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const NON_RECOVERABLE_CONSUMABLE_TYPES = new Set(["wand", "scroll", "staff", "potion"]);

export interface ActorItemLike {
  readonly id?: string;
  readonly _id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly active?: boolean;
  readonly system?: Record<string, unknown>;
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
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
  readonly isFullRest: boolean;
  readonly isNonLiving: boolean;
  readonly kineticistBurn: {
    readonly burnPoints: number;
    readonly burnNonlethal: number;
    readonly ordinaryNonlethal: number;
    readonly clearsOnThisRest: boolean;
  };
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
  readonly abpAttunementReset: AbpAttunementResetPlan;
  readonly originalBookVerified: false;
}

export interface SubsystemsHubRestResetPlan {
  readonly hasAnyReset: boolean;
  readonly resetKineticist: boolean;
  readonly kineticistBurnCleared: number;
  readonly kineticistInternalBufferRestored: number;
  readonly resetMedium: boolean;
  readonly mediumInfluenceBefore: number;
  readonly resetPsychic: boolean;
  readonly psychicPhrenicRestored: number;
  readonly flagPatch: Readonly<Record<string, unknown>>;
}

export interface RawRestRecoveryPlan {
  readonly hours: number;
  readonly isFullRest: boolean;
  readonly isNonLiving: boolean;
  readonly completeBedRestDays: number;
  readonly hd: number;
  readonly effectiveRestoreHealth: boolean;
  readonly effectiveRestoreDailyUses: boolean;
  readonly effectiveLongTermCare: boolean;
  readonly effectiveKeepPreparations: boolean;
  readonly lethalHpHealed: number;
  readonly ordinaryNonlethalHealed: number;
  readonly burnPointsBefore: number;
  readonly burnNonlethalBefore: number;
  readonly burnNonlethalCleared: number;
  readonly nextNonlethalHp: number;
  readonly clearKineticistBurn: boolean;
  readonly abilityDamageHealed: number;
  readonly extraBedRestHp: number;
  readonly extraBedRestAbilityDamage: number;
  readonly subsystemsHubReset: SubsystemsHubRestResetPlan;
  readonly abpAttunementReset: AbpAttunementResetPlan;
}

export interface PreparedSpellEntry {
  readonly spellId: string;
  readonly spellbook: string;
  readonly level: number;
  readonly name: string;
  readonly preparedMax: number;
  readonly isDomainSlot?: boolean;
}

export interface LastPreparedSpellsSnapshot {
  readonly version: 1;
  readonly savedAtMs: number | null;
  readonly entries: readonly PreparedSpellEntry[];
  readonly slotCapsByBookAndLevel: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly domainSlotCapsByBookAndLevel?: Readonly<Record<string, Readonly<Record<string, number>>>>;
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
  readonly domainSlotCaps: Map<number, number>;
}

function isSpellDomainOrSchoolSlot(sys: Record<string, unknown> | null | undefined): boolean {
  if (!sys) return false;
  return sys.domain === true || sys.domainSlot === true || sys.schoolSlot === true;
}

function readSpellcastingProfiles(
  actor: ActorSnapshotLike | null | undefined,
): Map<string, SpellcastingProfileMeta> {
  const profiles = new Map<string, SpellcastingProfileMeta>();

  const ensureProfile = (bookKey: string): SpellcastingProfileMeta => {
    let meta = profiles.get(bookKey);
    if (!meta) {
      meta = {
        isSpontaneous: false,
        cantripsLimited: null,
        slotCaps: new Map<number, number>(),
        domainSlotCaps: new Map<number, number>(),
      };
      profiles.set(bookKey, meta);
    }
    return meta;
  };

  const readBookSpells = (
    meta: SpellcastingProfileMeta,
    spellsObj: Record<string, unknown> | null,
    bookDomainDefault: number | null = null,
  ): void => {
    if (!spellsObj) return;
    for (let lvl = 0; lvl <= 9; lvl++) {
      const slot = asRecord(spellsObj[`spell${lvl}`]);
      if (!slot) continue;
      const max = asFiniteNumber(slot.max);
      if (max !== null) {
        meta.slotCaps.set(lvl, Math.max(0, Math.floor(max)));
      }
      const domCap = asFiniteNumber(
        slot.domainMax
        ?? asRecord(slot.domain)?.max
        ?? slot.domainSlotValue
        ?? (lvl > 0 ? bookDomainDefault : null),
      );
      if (domCap !== null && domCap > 0) {
        meta.domainSlotCaps.set(lvl, Math.max(0, Math.floor(domCap)));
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
      const bookDomainDefault = asFiniteNumber(book.domainSlotValue);
      profiles.set(bookKey, {
        isSpontaneous: meta.isSpontaneous || isSpont,
        cantripsLimited: typeof cantripsObj?.limited === "boolean" ? cantripsObj.limited : meta.cantripsLimited,
        slotCaps: meta.slotCaps,
        domainSlotCaps: meta.domainSlotCaps,
      });
      readBookSpells(profiles.get(bookKey)!, asRecord(book.spells), bookDomainDefault);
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
      domainSlotCaps: existing.domainSlotCaps,
    };
    profiles.set(bookKey, meta);

    const bookDomainDefault = asFiniteNumber(sys?.domainSlotValue);

    // Live PF1e v14 system.levels[lvl].{preparation, slots, domain}.max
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
        const domMax = asFiniteNumber(
          asRecord(levelData.domain)?.max
          ?? levelData.domainSlotValue
          ?? (lvl > 0 ? bookDomainDefault : null),
        );
        if (domMax !== null && domMax > 0) {
          meta.domainSlotCaps.set(lvl, Math.max(0, Math.floor(domMax)));
        }
      }
    }

    // Legacy fallbacks on spellcasting items
    readBookSpells(meta, asRecord(sys?.spells), bookDomainDefault);
    readBookSpells(meta, asRecord(sys?.slots), bookDomainDefault);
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

function readDomainSlotCapsFromActor(actor: ActorSnapshotLike | null | undefined): Map<string, Map<number, number>> {
  const caps = new Map<string, Map<number, number>>();
  for (const [book, meta] of readSpellcastingProfiles(actor).entries()) {
    if (meta.domainSlotCaps.size > 0) caps.set(book, meta.domainSlotCaps);
  }
  return caps;
}

/**
 * Detects whether an actor is non-living (Undead or Construct — Bestiary 1 pp. 307, 309).
 * Non-living creatures do not naturally heal HP or ability damage on rest.
 */
export function isNonLivingActor(actorSnapshot: ActorSnapshotLike | null | undefined): boolean {
  const sys = asRecord(actorSnapshot?.system);
  const traits = asRecord(sys?.traits);
  if (traits?.living === false || traits?.undead === true || traits?.construct === true) {
    return true;
  }
  const creatureTypes = traits?.creatureTypes;
  if (Array.isArray(creatureTypes)) {
    for (const ct of creatureTypes) {
      const norm = String(ct ?? "").trim().toLowerCase();
      if (norm === "undead" || norm === "construct") return true;
    }
  }
  const details = asRecord(sys?.details);
  const typeVal = String(details?.type ?? "").trim().toLowerCase();
  if (typeVal === "undead" || typeVal === "construct") return true;
  const abilities = asRecord(sys?.abilities);
  const con = asRecord(abilities?.con);
  if (con && ("total" in con) && con.total === null) {
    return true;
  }
  return false;
}

function getActorHitDice(actorSnapshot: ActorSnapshotLike | null | undefined): number {
  const sys = asRecord(actorSnapshot?.system);
  const attrs = asRecord(sys?.attributes);
  const hdObj = asRecord(attrs?.hd);
  const details = asRecord(sys?.details);
  const levelObj = asRecord(details?.level);
  const hd = asFiniteNumber(hdObj?.total ?? attrs?.hd ?? levelObj?.value ?? details?.level);
  if (hd !== null && hd > 0) return Math.floor(hd);
  return 1;
}

/**
 * Detects active Kineticist Burn points and their locked nonlethal damage floor (OA p. 11:
 * each point of burn inflicts `1` nonlethal damage per character level that CANNOT be healed
 * by short rests or healing magic and clears completely only after a full 8-hour rest).
 */
export function detectKineticistBurn(actorSnapshot: ActorSnapshotLike | null | undefined): {
  readonly burnPoints: number;
  readonly burnNonlethal: number;
  readonly hd: number;
} {
  const hd = getActorHitDice(actorSnapshot);
  const sys = asRecord(actorSnapshot?.system);
  const nextFlags = asRecord(actorSnapshot?.flags?.[PF1_NEXT_FLAG_SCOPE]);
  const hubFlags = asRecord(nextFlags?.[SUBSYSTEMS_HUB_REST_FLAG]);
  const hubKinFlags = asRecord(hubFlags?.kineticist);
  const hubOccultFlags = asRecord(hubFlags?.occult);
  const kinFlags = asRecord(nextFlags?.kineticist);
  const resources = asRecord(sys?.resources);
  const burnRes = asRecord(resources?.burn);
  const attrs = asRecord(sys?.attributes);
  const burnAttr = asRecord(attrs?.burn);

  let burnPoints = Math.max(
    0,
    Math.floor(
      asFiniteNumber(
        hubKinFlags?.burn
        ?? hubOccultFlags?.kineticistCurrentBurn
        ?? kinFlags?.burn
        ?? nextFlags?.burn
        ?? burnRes?.value
        ?? burnAttr?.value,
      ) ?? 0,
    ),
  );

  if (burnPoints === 0) {
    for (const item of toItemsArray(actorSnapshot)) {
      const itemName = String(item.name ?? "").trim().toLowerCase();
      if (itemName !== "burn" && itemName !== "kineticist burn") continue;
      const itemSys = asRecord(item.system);
      const uses = asRecord(itemSys?.uses);
      const val = asFiniteNumber(itemSys?.burn ?? uses?.value);
      if (val !== null && val > 0) {
        burnPoints = Math.floor(val);
        break;
      }
    }
  }

  return {
    burnPoints,
    burnNonlethal: burnPoints * hd,
    hd,
  };
}

/**
 * Builds the exact dot-path actor update patch to reset Subsystems Hub daily
 * occult resources on a full (`>= 8h`) Smart Rest:
 * - Kineticist: clears Burn (`0`), clears nonlethal floor (`0`), restores daily internal buffer (`internalBufferSpent = 0`).
 * - Medium: resets Spirit Influence (`0`), NPC takeover lock (`false`), spirit penalty (`0`), and Spirit Surges (`0`).
 * - Psychic: restores Phrenic Pool (`phrenicPriorSpent = 0`, `phrenicPoolRemaining = phrenicPoolMax`).
 * Short rests (`< 8h`) NEVER reset any of these pools (returns an empty patch).
 */
export function buildSubsystemsHubRestPatch(
  actorSnapshot: ActorSnapshotLike | null | undefined,
  options: {
    readonly hours?: number;
    readonly restoreDailyUses?: boolean;
    readonly clearKineticistBurn?: boolean;
  } = {},
): SubsystemsHubRestResetPlan {
  const hours = Math.max(0, Math.floor(asFiniteNumber(options.hours) ?? 8));
  const isFullRest = hours >= 8;
  const empty: SubsystemsHubRestResetPlan = {
    hasAnyReset: false,
    resetKineticist: false,
    kineticistBurnCleared: 0,
    kineticistInternalBufferRestored: 0,
    resetMedium: false,
    mediumInfluenceBefore: 0,
    resetPsychic: false,
    psychicPhrenicRestored: 0,
    flagPatch: {},
  };
  if (!isFullRest) return empty;

  const nextFlags = asRecord(actorSnapshot?.flags?.[PF1_NEXT_FLAG_SCOPE]);
  const hubFlags = asRecord(nextFlags?.[SUBSYSTEMS_HUB_REST_FLAG]);
  if (!hubFlags) return empty;

  const hubKin = asRecord(hubFlags.kineticist);
  const hubMed = asRecord(hubFlags.medium);
  const hubPsy = asRecord(hubFlags.psychic);
  const hubOcc = asRecord(hubFlags.occult);
  const prefix = `flags.${PF1_NEXT_FLAG_SCOPE}.${SUBSYSTEMS_HUB_REST_FLAG}`;
  const flagPatch: Record<string, unknown> = {};

  const burnBefore = Math.max(
    0,
    Math.floor(asFiniteNumber(hubKin?.burn ?? hubOcc?.kineticistCurrentBurn) ?? 0),
  );
  const bufferSpentBefore = Math.max(
    0,
    Math.floor(asFiniteNumber(hubKin?.internalBufferSpent ?? hubOcc?.kineticistInternalBufferSpent) ?? 0),
  );
  const shouldResetKin =
    (options.clearKineticistBurn === true || options.restoreDailyUses !== false)
    && (burnBefore > 0 || bufferSpentBefore > 0);
  if (shouldResetKin) {
    if (hubKin) {
      flagPatch[`${prefix}.kineticist.burn`] = 0;
      flagPatch[`${prefix}.kineticist.internalBufferSpent`] = 0;
      flagPatch[`${prefix}.kineticist.nonlethalFloor`] = 0;
    }
    if (hubOcc) {
      flagPatch[`${prefix}.occult.kineticistCurrentBurn`] = 0;
      flagPatch[`${prefix}.occult.kineticistInternalBufferSpent`] = 0;
    }
  }

  const influenceBefore = Math.max(
    0,
    Math.floor(asFiniteNumber(hubMed?.influence ?? hubOcc?.mediumCurrentInfluence) ?? 0),
  );
  const surgesBefore = Math.max(
    0,
    Math.floor(asFiniteNumber(hubMed?.spiritSurgesUsed ?? hubOcc?.mediumSpiritSurgesUsed) ?? 0),
  );
  const shouldResetMed =
    options.restoreDailyUses !== false && (influenceBefore > 0 || surgesBefore > 0 || hubMed?.npcTakeoverLocked === true);
  if (shouldResetMed) {
    if (hubMed) {
      flagPatch[`${prefix}.medium.influence`] = 0;
      flagPatch[`${prefix}.medium.spiritPenalty`] = 0;
      flagPatch[`${prefix}.medium.npcTakeoverLocked`] = false;
      flagPatch[`${prefix}.medium.spiritSurgesUsed`] = 0;
    }
    if (hubOcc) {
      flagPatch[`${prefix}.occult.mediumCurrentInfluence`] = 0;
      flagPatch[`${prefix}.occult.mediumSpiritSurgesUsed`] = 0;
    }
  }

  const phrenicSpentBefore = Math.max(
    0,
    Math.floor(asFiniteNumber(hubPsy?.phrenicPriorSpent ?? hubOcc?.psychicPriorPhrenicSpent) ?? 0),
  );
  const shouldResetPsy = options.restoreDailyUses !== false && phrenicSpentBefore > 0;
  if (shouldResetPsy) {
    if (hubPsy) {
      flagPatch[`${prefix}.psychic.phrenicPriorSpent`] = 0;
      const poolMax = asFiniteNumber(hubPsy.phrenicPoolMax);
      if (poolMax !== null && poolMax >= 0) {
        flagPatch[`${prefix}.psychic.phrenicPoolRemaining`] = Math.floor(poolMax);
      }
    }
    if (hubOcc) {
      flagPatch[`${prefix}.occult.psychicPriorPhrenicSpent`] = 0;
    }
  }

  return {
    hasAnyReset: Object.keys(flagPatch).length > 0,
    resetKineticist: shouldResetKin,
    kineticistBurnCleared: shouldResetKin ? burnBefore : 0,
    kineticistInternalBufferRestored: shouldResetKin ? bufferSpentBefore : 0,
    resetMedium: shouldResetMed,
    mediumInfluenceBefore: influenceBefore,
    resetPsychic: shouldResetPsy,
    psychicPhrenicRestored: shouldResetPsy ? phrenicSpentBefore : 0,
    flagPatch,
  };
}

function sanitizePendingArmorPatch(
  raw: Record<string, unknown> | null,
): Partial<ActorAbpArmorAttunementSelection> | null {
  if (!raw) return null;
  const out: Record<string, unknown> = {};
  if (raw.mode === "single" || raw.mode === "split") out.mode = raw.mode;
  if (raw.primaryItemId === null || typeof raw.primaryItemId === "string") {
    out.primaryItemId = raw.primaryItemId;
  }
  if (raw.secondaryItemId === null || typeof raw.secondaryItemId === "string") {
    out.secondaryItemId = raw.secondaryItemId;
  }
  if (typeof raw.attuneClothing === "boolean") {
    out.attuneClothing = raw.attuneClothing;
  }
  return Object.keys(out).length > 0 ? (out as Partial<ActorAbpArmorAttunementSelection>) : null;
}

function sanitizePendingWeaponPatch(
  raw: Record<string, unknown> | null,
): Partial<ActorAbpWeaponAttunementSelection> | null {
  if (!raw) return null;
  const out: Record<string, unknown> = {};
  if (raw.mode === "single" || raw.mode === "split") out.mode = raw.mode;
  if (raw.primaryItemId === null || typeof raw.primaryItemId === "string") {
    out.primaryItemId = raw.primaryItemId;
  }
  if (raw.secondaryItemId === null || typeof raw.secondaryItemId === "string") {
    out.secondaryItemId = raw.secondaryItemId;
  }
  if (raw.weaponTypeGroup === null || typeof raw.weaponTypeGroup === "string") {
    out.weaponTypeGroup = raw.weaponTypeGroup;
  }
  if (Array.isArray(raw.naturalTypes)) {
    out.naturalTypes = raw.naturalTypes
      .map((entry) => String(entry ?? "").trim())
      .filter((entry) => entry.length > 0);
  }
  return Object.keys(out).length > 0 ? (out as Partial<ActorAbpWeaponAttunementSelection>) : null;
}

/**
 * Builds the Smart Rest re-attunement plan for Automatic Bonus Progression (ABP).
 *
 * Strictly zero UI noise when ABP is disabled, when `reattunementTime` is not
 * `"raw_24h"` or `"rest_8h"`, or when no `flags["pf1-next"].abp.pendingAttunement`
 * swap is queued (`hasPendingAttunement: false`, `label: null`, empty `flagPatch`).
 */
export function buildAbpAttunementRestPatch(
  actorSnapshot: ActorSnapshotLike | null | undefined,
  options: {
    readonly hours?: number;
    readonly abpConfig?: SmartRestAbpConfigInput | null;
    readonly finalizeAbpAttunement?: boolean;
  } = {},
): AbpAttunementResetPlan {
  const empty: AbpAttunementResetPlan = {
    hasPendingAttunement: false,
    appliesOnThisRest: false,
    label: null,
    reattunementTime: null,
    pendingAttunement: null,
    nextArmorAttunement: null,
    nextWeaponAttunement: null,
    flagPatch: {},
  };

  if (!options.abpConfig) return empty;
  const norm = normalizeAbpConfig(options.abpConfig);
  if (norm.mode === "disabled") return empty;

  const reattunementTime = norm.tweaks.reattunementTime;
  if (reattunementTime !== "raw_24h" && reattunementTime !== "rest_8h") {
    return empty;
  }

  const nextFlags = asRecord(actorSnapshot?.flags?.[PF1_NEXT_FLAG_SCOPE]);
  const abpFlag = asRecord(nextFlags?.[ABP_REST_FLAG]);
  const rawPending = asRecord(abpFlag?.pendingAttunement);
  if (!rawPending) return empty;

  const pendingArmor = sanitizePendingArmorPatch(asRecord(rawPending.armorAttunement));
  const pendingWeapon = sanitizePendingWeaponPatch(asRecord(rawPending.weaponAttunement));
  if (!pendingArmor && !pendingWeapon) return empty;

  const existingArmor = sanitizePendingArmorPatch(asRecord(abpFlag?.armorAttunement)) ?? {};
  const existingWeapon = sanitizePendingWeaponPatch(asRecord(abpFlag?.weaponAttunement)) ?? {};

  const nextArmorAttunement: Partial<ActorAbpArmorAttunementSelection> | null = pendingArmor
    ? {
        mode: pendingArmor.mode ?? existingArmor.mode ?? "single",
        primaryItemId: pendingArmor.primaryItemId !== undefined
          ? pendingArmor.primaryItemId
          : (existingArmor.primaryItemId ?? null),
        secondaryItemId: pendingArmor.secondaryItemId !== undefined
          ? pendingArmor.secondaryItemId
          : (existingArmor.secondaryItemId ?? null),
        attuneClothing: pendingArmor.attuneClothing !== undefined
          ? pendingArmor.attuneClothing
          : (existingArmor.attuneClothing ?? false),
      }
    : null;

  const nextWeaponAttunement: Partial<ActorAbpWeaponAttunementSelection> | null = pendingWeapon
    ? {
        mode: pendingWeapon.mode ?? existingWeapon.mode ?? "single",
        primaryItemId: pendingWeapon.primaryItemId !== undefined
          ? pendingWeapon.primaryItemId
          : (existingWeapon.primaryItemId ?? null),
        secondaryItemId: pendingWeapon.secondaryItemId !== undefined
          ? pendingWeapon.secondaryItemId
          : (existingWeapon.secondaryItemId ?? null),
        ...(pendingWeapon.weaponTypeGroup !== undefined || existingWeapon.weaponTypeGroup !== undefined
          ? {
              weaponTypeGroup: pendingWeapon.weaponTypeGroup !== undefined
                ? pendingWeapon.weaponTypeGroup
                : (existingWeapon.weaponTypeGroup ?? null),
            }
          : {}),
        naturalTypes: pendingWeapon.naturalTypes !== undefined
          ? pendingWeapon.naturalTypes
          : (existingWeapon.naturalTypes ?? []),
      }
    : null;

  const queuedAt = asFiniteNumber(rawPending.queuedAt);
  const pendingAttunement: ActorAbpPendingAttunement = {
    ...(pendingArmor ? { armorAttunement: pendingArmor } : {}),
    ...(pendingWeapon ? { weaponAttunement: pendingWeapon } : {}),
    ...(queuedAt !== null ? { queuedAt } : {}),
  };

  const hours = Math.max(0, Math.floor(asFiniteNumber(options.hours) ?? 8));
  const isFullRest = hours >= 8;
  const shouldApply = isFullRest && options.finalizeAbpAttunement !== false;
  const prefix = `flags.${PF1_NEXT_FLAG_SCOPE}.${ABP_REST_FLAG}`;
  const flagPatch: Record<string, unknown> = {};

  if (shouldApply) {
    if (nextArmorAttunement) {
      flagPatch[`${prefix}.armorAttunement`] = nextArmorAttunement;
    }
    if (nextWeaponAttunement) {
      flagPatch[`${prefix}.weaponAttunement`] = nextWeaponAttunement;
    }
    flagPatch[`${prefix}.pendingAttunement`] = null;
  }

  return {
    hasPendingAttunement: true,
    appliesOnThisRest: shouldApply,
    label: ABP_FINALIZE_ATTUNEMENT_LABEL,
    reattunementTime,
    pendingAttunement,
    nextArmorAttunement,
    nextWeaponAttunement,
    flagPatch,
  };
}

/**
 * Computes exact PF1e RAW rest recovery (CRB pp. 191, 218–220; OA p. 11):
 * - Strictly gates lethal HP, ability damage, Long-Term Care, daily spells/uses,
 *   and `Keep Yesterday's Preparations` on `hours >= 8` (and `restoreDailyUses === true` for Keep).
 * - Scales complete 24-hour bed rest by `Math.floor(hours / 24)` days.
 * - Isolates Kineticist Burn nonlethal damage so `< 8h` rests never heal burn, while `>= 8h`
 *   rests clear all burn nonlethal (even if `>= 9` burn) and reset burn count to `0`.
 */
export function computeRawRestRecoveryPlan(
  actorSnapshot: ActorSnapshotLike | null | undefined,
  options: {
    readonly hours?: number;
    readonly restoreHealth?: boolean;
    readonly restoreDailyUses?: boolean;
    readonly longTermCare?: boolean;
    readonly keepYesterdaysPreparations?: boolean;
    readonly abpConfig?: SmartRestAbpConfigInput | null;
    readonly finalizeAbpAttunement?: boolean;
  } = {},
): RawRestRecoveryPlan {
  const hours = Math.max(0, Math.floor(asFiniteNumber(options.hours) ?? 8));
  const isFullRest = hours >= 8;
  const completeBedRestDays = hours >= 24 ? Math.floor(hours / 24) : 0;
  const isNonLiving = isNonLivingActor(actorSnapshot);
  const { burnPoints, burnNonlethal, hd } = detectKineticistBurn(actorSnapshot);

  const sys = asRecord(actorSnapshot?.system);
  const attrs = asRecord(sys?.attributes);
  const hp = asRecord(attrs?.hp);
  const maxHp = Math.max(0, asFiniteNumber(hp?.max) ?? 0);
  const currentHp = asFiniteNumber(hp?.value) ?? maxHp;
  const nonlethalHp = Math.max(0, asFiniteNumber(hp?.nonlethal) ?? 0);
  const missingHp = Math.max(0, maxHp - currentHp);

  const effectiveBurnNonlethal = Math.min(nonlethalHp, burnNonlethal);
  const ordinaryNonlethal = Math.max(0, nonlethalHp - effectiveBurnNonlethal);

  const requestedHealth = Boolean(options.restoreHealth);
  const requestedDaily = Boolean(options.restoreDailyUses);
  const requestedCare = Boolean(options.longTermCare);
  const requestedKeep = Boolean(options.keepYesterdaysPreparations);

  const effectiveRestoreHealth = !isNonLiving && requestedHealth;
  const effectiveLongTermCare = isFullRest && effectiveRestoreHealth && requestedCare;
  const effectiveRestoreDailyUses = isFullRest && requestedDaily;
  const effectiveKeepPreparations = isFullRest && requestedDaily && requestedKeep;

  let lethalHpHealed = 0;
  let ordinaryNonlethalHealed = 0;
  let burnNonlethalCleared = 0;
  let abilityDamageHealed = 0;
  let clearKineticistBurn = false;
  let extraBedRestHp = 0;
  let extraBedRestAbilityDamage = 0;

  if (effectiveRestoreHealth) {
    if (!isFullRest) {
      // Short rest (< 8h): heals ONLY ordinary nonlethal at 1/HD per hour; NEVER lethal HP, ability damage, or burn!
      ordinaryNonlethalHealed = Math.min(ordinaryNonlethal, hours * hd);
    }
    else {
      const careMult = effectiveLongTermCare ? 2 : 1;
      if (completeBedRestDays >= 1) {
        const totalBedHp = completeBedRestDays * 2 * hd * careMult;
        const singleDayBedHp = 2 * hd * careMult;
        lethalHpHealed = Math.min(missingHp, totalBedHp);
        abilityDamageHealed = completeBedRestDays * 2 * careMult;
        extraBedRestHp = Math.max(0, totalBedHp - singleDayBedHp);
        extraBedRestAbilityDamage = Math.max(0, abilityDamageHealed - 2 * careMult);
      }
      else {
        lethalHpHealed = Math.min(missingHp, hd * careMult);
        abilityDamageHealed = 1 * careMult;
      }
      ordinaryNonlethalHealed = Math.min(ordinaryNonlethal, hours * hd);
      // OA p. 11: A full 8-hour night's rest clears ALL Kineticist Burn nonlethal and resets burn count
      burnNonlethalCleared = effectiveBurnNonlethal;
      clearKineticistBurn = burnPoints > 0;
    }
  }
  else if (isFullRest && !isNonLiving && burnPoints > 0 && requestedDaily) {
    // Even if restoreHealth was unchecked on a full 8h rest, burn clears on a full night's rest
    burnNonlethalCleared = effectiveBurnNonlethal;
    clearKineticistBurn = true;
  }

  const nextNonlethalHp = Math.max(0, nonlethalHp - ordinaryNonlethalHealed - burnNonlethalCleared);
  const subsystemsHubReset = buildSubsystemsHubRestPatch(actorSnapshot, {
    hours,
    restoreDailyUses: effectiveRestoreDailyUses,
    clearKineticistBurn,
  });
  const abpAttunementReset = buildAbpAttunementRestPatch(actorSnapshot, {
    hours,
    abpConfig: options.abpConfig,
    finalizeAbpAttunement: options.finalizeAbpAttunement,
  });

  return {
    hours,
    isFullRest,
    isNonLiving,
    completeBedRestDays,
    hd,
    effectiveRestoreHealth,
    effectiveRestoreDailyUses,
    effectiveLongTermCare,
    effectiveKeepPreparations,
    lethalHpHealed,
    ordinaryNonlethalHealed,
    burnPointsBefore: burnPoints,
    burnNonlethalBefore: effectiveBurnNonlethal,
    burnNonlethalCleared,
    nextNonlethalHp,
    clearKineticistBurn,
    abilityDamageHealed,
    extraBedRestHp,
    extraBedRestAbilityDamage,
    subsystemsHubReset,
    abpAttunementReset,
  };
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

function isConcentrationBuffItem(item: ActorItemLike): boolean {
  const sys = asRecord(item.system);
  const duration = asRecord(sys?.duration);
  const unitsRaw = String(duration?.units ?? duration?.kind ?? "").trim().toLowerCase();
  if (unitsRaw === "conc" || unitsRaw === "concentration") return true;
  const nextFlags = asRecord(item.flags?.[PF1_NEXT_FLAG_SCOPE]);
  return nextFlags?.requiresConcentration === true;
}

function parseBuffDurationSeconds(
  item: ActorItemLike,
  casterLevelFallback = 1,
  currentWorldTimeSeconds = 0,
): number | null {
  const sys = asRecord(item.system);
  const duration = asRecord(sys?.duration);
  const nextFlags = asRecord(item.flags?.[PF1_NEXT_FLAG_SCOPE]);

  // 1. Explicit world-time expiration timestamp (accounts for elapsed time)
  const expiresAtWorldTime = asFiniteNumber(nextFlags?.expiresAtWorldTime);
  if (expiresAtWorldTime !== null) {
    return Math.max(0, expiresAtWorldTime - currentWorldTimeSeconds);
  }

  if (!duration) return null;

  const unitsRaw = String(duration.units ?? duration.kind ?? "").trim().toLowerCase();
  if (!unitsRaw || unitsRaw === "perm" || unitsRaw === "permanent" || unitsRaw === "inst" || unitsRaw === "spec") {
    return null;
  }

  const explicitRemaining = asFiniteNumber(duration.remainingSeconds);
  if (explicitRemaining !== null) return Math.max(0, explicitRemaining);

  const cl = Math.max(1, Math.floor(asFiniteNumber(duration.casterLevel ?? sys?.level) ?? casterLevelFallback));
  let totalSeconds: number | null = null;

  const explicitSeconds = asFiniteNumber(duration.seconds);
  if (explicitSeconds !== null) {
    totalSeconds = Math.max(0, explicitSeconds);
  }
  else if (
    unitsRaw === "round/level"
    || unitsRaw === "minute/level"
    || unitsRaw === "10 min/level"
    || unitsRaw === "hour/level"
    || unitsRaw === "day/level"
    || unitsRaw === "fixed-rounds"
    || unitsRaw === "fixed-minutes"
    || unitsRaw === "fixed-hours"
    || unitsRaw === "fixed-days"
  ) {
    const rawNum = asFiniteNumber(duration.value) ?? resolveSimpleBuffFormulaValue(duration.value, item);
    const qty = Number.isFinite(rawNum) && rawNum > 0 ? Math.floor(rawNum) : 1;
    totalSeconds = computeDurationSeconds({
      kind: unitsRaw as BuffDurationKind,
      casterLevel: cl,
      rounds: qty,
      minutes: qty,
      hours: qty,
      days: qty,
      multiplier: Math.max(1, asFiniteNumber(duration.multiplier) ?? 1),
    });
  }
  else {
    const rawTotal = asFiniteNumber(duration.total);
    let value = rawTotal !== null && rawTotal > 0 ? rawTotal : asFiniteNumber(duration.value);
    if (value === null && duration.value !== undefined) {
      const evaluated = resolveSimpleBuffFormulaValue(duration.value, {
        ...item,
        system: { ...(sys ?? {}), level: asFiniteNumber(sys?.level) ?? cl },
      });
      if (Number.isFinite(evaluated) && evaluated >= 0) {
        value = evaluated;
      }
    }
    if (value === null || value < 0) return null;

    switch (unitsRaw) {
      case "turn":
      case "turns":
      case "round":
      case "rounds":
        totalSeconds = value * SECONDS_PER_ROUND;
        break;
      case "tenmin":
      case "10min":
      case "10 min":
      case "tenminutes":
        totalSeconds = value * 10 * SECONDS_PER_MINUTE;
        break;
      case "minute":
      case "minutes":
      case "min":
        totalSeconds = value * SECONDS_PER_MINUTE;
        break;
      case "hour":
      case "hours":
      case "hr":
        totalSeconds = value * SECONDS_PER_HOUR;
        break;
      case "day":
      case "days":
        totalSeconds = value * SECONDS_PER_DAY;
        break;
      default:
        return null;
    }
  }

  if (totalSeconds === null) return null;

  // Subtract elapsed time when duration.start / startTime is recorded
  const startTime = asFiniteNumber(duration.start ?? duration.startTime);
  if (startTime !== null && currentWorldTimeSeconds > startTime) {
    return Math.max(0, totalSeconds - (currentWorldTimeSeconds - startTime));
  }
  return Math.max(0, totalSeconds);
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
      ...(e.isDomainSlot === true ? { isDomainSlot: true } : {}),
    });
  }

  const normalizeCapTable = (rawTable: unknown): Record<string, Record<string, number>> => {
    const out: Record<string, Record<string, number>> = {};
    const recTable = asRecord(rawTable);
    if (!recTable) return out;
    for (const [book, rawBookLevels] of Object.entries(recTable)) {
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
      if (Object.keys(outLevels).length > 0) out[book] = outLevels;
    }
    return out;
  };

  const slotCapsByBookAndLevel = normalizeCapTable(rec.slotCapsByBookAndLevel);
  const domainSlotCapsByBookAndLevel = normalizeCapTable(rec.domainSlotCapsByBookAndLevel);

  return {
    version: 1,
    savedAtMs: asFiniteNumber(rec.savedAtMs),
    entries,
    slotCapsByBookAndLevel,
    ...(Object.keys(domainSlotCapsByBookAndLevel).length > 0 ? { domainSlotCapsByBookAndLevel } : {}),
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
    const isDomainSlot = isSpellDomainOrSchoolSlot(sys);
    entries.push({
      spellId,
      spellbook,
      level,
      name: String(item.name ?? spellId),
      preparedMax,
      ...(isDomainSlot ? { isDomainSlot: true } : {}),
    });
  }

  if (entries.length === 0) return null;

  const domainCaps = serializeSlotCaps(readDomainSlotCapsFromActor(actorSnapshot));

  return {
    version: 1,
    savedAtMs: options.nowMs ?? Date.now(),
    entries,
    slotCapsByBookAndLevel: serializeSlotCaps(readSlotCapsFromActor(actorSnapshot)),
    ...(Object.keys(domainCaps).length > 0 ? { domainSlotCapsByBookAndLevel: domainCaps } : {}),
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
  const ownedSpellById = new Map<string, ActorItemLike>();
  for (const item of ownedSpells) {
    const id = itemIdOf(item);
    if (id) ownedSpellById.set(id, item);
  }

  const snapshotSpellIds = new Set(snapshot.entries.map((entry) => entry.spellId));
  const touchedBuckets = new Set<string>();

  const profiles = readSpellcastingProfiles(currentActorSnapshot);
  const liveSlotCaps = readSlotCapsFromActor(currentActorSnapshot);
  const liveDomainCaps = readDomainSlotCapsFromActor(currentActorSnapshot);
  const usedByBucket = new Map<string, number>();
  const itemUpdates: PreparedSpellItemUpdate[] = [];
  const cappedEntries: CappedPreparationEntry[] = [];
  const skippedMissingSpellIds: string[] = [];

  let totalRequested = 0;
  let totalPreparedRestored = 0;

  for (const entry of snapshot.entries) {
    if (shouldSkipSpellFromPreparationSnapshot(profiles, entry.spellbook, entry.level)) continue;
    totalRequested += entry.preparedMax;
    const ownedItem = ownedSpellById.get(entry.spellId);
    if (!ownedItem) {
      skippedMissingSpellIds.push(entry.spellId);
      continue;
    }

    const isDomain = entry.isDomainSlot === true || isSpellDomainOrSchoolSlot(asRecord(ownedItem.system));
    const bucketKind = isDomain ? "domain" : "general";
    const bucketKey = `${entry.spellbook}:${entry.level}:${bucketKind}`;
    touchedBuckets.add(bucketKey);

    let effectiveCap: number;
    if (isDomain) {
      const liveDomCap = liveDomainCaps.get(entry.spellbook)?.get(entry.level);
      const snapDomCap = snapshot.domainSlotCapsByBookAndLevel?.[entry.spellbook]?.[String(entry.level)];
      effectiveCap = liveDomCap !== undefined
        ? liveDomCap
        : (snapDomCap !== undefined ? snapDomCap : 1);
    }
    else {
      const liveCap = liveSlotCaps.get(entry.spellbook)?.get(entry.level);
      const snapshotCapRaw = snapshot.slotCapsByBookAndLevel[entry.spellbook]?.[String(entry.level)];
      effectiveCap = liveCap !== undefined
        ? liveCap
        : (snapshotCapRaw !== undefined ? snapshotCapRaw : Infinity);
    }

    const usedSoFar = usedByBucket.get(bucketKey) ?? 0;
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

    usedByBucket.set(bucketKey, usedSoFar + granted);
    totalPreparedRestored += granted;
    itemUpdates.push({
      _id: entry.spellId,
      "system.preparation.value": granted,
      "system.preparation.max": granted,
    });
  }

  // Clear other prepared spells in restored (spellbook, level, general|domain) buckets so total prepared never exceeds slot caps
  for (const item of ownedSpells) {
    const id = itemIdOf(item);
    if (!id || snapshotSpellIds.has(id)) continue;
    const sys = asRecord(item.system);
    const book = getSpellProfileKey(sys);
    const lvl = Math.max(0, Math.min(9, Math.trunc(asFiniteNumber(sys?.level) ?? 0)));
    if (shouldSkipSpellFromPreparationSnapshot(profiles, book, lvl)) continue;
    const bucketKind = isSpellDomainOrSchoolSlot(sys) ? "domain" : "general";
    if (!touchedBuckets.has(`${book}:${lvl}:${bucketKind}`)) continue;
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
    readonly abpConfig?: SmartRestAbpConfigInput | null;
  } = {},
): SmartRestSummary {
  const hours = Math.max(0, Math.floor(asFiniteNumber(options.hours) ?? 8));
  const durationSeconds = hours * SECONDS_PER_HOUR;
  const isFullRest = hours >= 8;
  const currentWorldTimeSeconds = Math.max(0, asFiniteNumber(options.currentWorldTimeSeconds) ?? 0);
  const nonLiving = isNonLivingActor(actorSnapshot);
  const burnInfo = detectKineticistBurn(actorSnapshot);

  const sys = asRecord(actorSnapshot?.system);
  const attrs = asRecord(sys?.attributes);
  const hp = asRecord(attrs?.hp);
  const maxHp = Math.max(0, asFiniteNumber(hp?.max) ?? 0);
  const currentHp = asFiniteNumber(hp?.value) ?? maxHp;
  const nonlethalHp = Math.max(0, asFiniteNumber(hp?.nonlethal) ?? 0);
  const missingHp = Math.max(0, maxHp - currentHp);
  const effectiveBurnNonlethal = Math.min(nonlethalHp, burnInfo.burnNonlethal);
  const ordinaryNonlethal = Math.max(0, nonlethalHp - effectiveBurnNonlethal);
  const actorCasterLevelFallback = getActorHitDice(actorSnapshot);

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

  const profiles = readSpellcastingProfiles(actorSnapshot);
  const items = toItemsArray(actorSnapshot);

  // First pass: collect individual prepared spell deficits so we never double-count them against slot-level `used`!
  const preparedDeficitByBookLevel = new Map<string, number>();
  for (const item of items) {
    if (item.type !== "spell") continue;
    const id = itemIdOf(item);
    const name = String(item.name ?? id ?? "Item");
    const itemSys = asRecord(item.system);
    const prep = asRecord(itemSys?.preparation);
    const max = Math.max(0, Math.floor(asFiniteNumber(prep?.max) ?? 0));
    const val = Math.max(0, Math.floor(asFiniteNumber(prep?.value) ?? max));
    if (max > 0 && val < max) {
      const bookKey = getSpellProfileKey(itemSys);
      const lvl = Math.max(0, Math.min(9, Math.trunc(asFiniteNumber(itemSys?.level) ?? 0)));
      const deficit = max - val;
      const blKey = `${bookKey}:${lvl}`;
      preparedDeficitByBookLevel.set(blKey, (preparedDeficitByBookLevel.get(blKey) ?? 0) + deficit);
      expendedSpellSlots.push({
        spellbook: bookKey,
        level: lvl,
        value: val,
        max,
        expended: deficit,
        kind: "prepared",
        spellId: id,
        name,
      });
    }
  }

  const pushDeduplicatedSlotDeficit = (
    bookKey: string,
    lvl: number,
    val: number,
    max: number,
    expended: number,
  ): void => {
    const meta = profiles.get(bookKey);
    const isPreparedBook = !meta?.isSpontaneous;
    const accountedByPrepared = isPreparedBook ? (preparedDeficitByBookLevel.get(`${bookKey}:${lvl}`) ?? 0) : 0;
    const residual = Math.max(0, expended - accountedByPrepared);
    if (residual <= 0) return;
    expendedSpellSlots.push({
      spellbook: bookKey,
      level: lvl,
      value: Math.max(0, max - residual),
      max,
      expended: residual,
      kind: "slot",
    });
  };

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
            pushDeduplicatedSlotDeficit(bookKey, lvl, val, max, max - val);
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

  for (const item of items) {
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
            pushDeduplicatedSlotDeficit(
              bookKey,
              lvl,
              Math.max(0, Math.floor(slotMax) - clampedUsed),
              Math.floor(slotMax),
              clampedUsed,
            );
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
            pushDeduplicatedSlotDeficit(bookKey, lvl, val, max, max - val);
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
      // Handled in pass 1 above
      continue;
    }

    if (type === "buff") {
      const isActive = item.active === true || itemSys?.active === true;
      if (isActive && id && !seenBuffIds.has(id)) {
        if (isConcentrationBuffItem(item)) {
          // CRB p. 206: 8 hours of rest/sleep breaks active concentration
          if (isFullRest) {
            seenBuffIds.add(id);
            expiringBuffs.push({
              id,
              name,
              remainingSeconds: 0,
              shortLabel: "C",
              source: "actor-buff-item",
            });
          }
          continue;
        }
        const remainingSeconds = parseBuffDurationSeconds(item, actorCasterLevelFallback, currentWorldTimeSeconds);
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
    let isConcExpiring = false;
    if (tb.durationKind === "concentration") {
      if (typeof tb.maxDurationSeconds === "number" && Number.isFinite(tb.maxDurationSeconds)) {
        const elapsed = typeof tb.startedAtSeconds === "number"
          ? Math.max(0, currentWorldTimeSeconds - tb.startedAtSeconds)
          : 0;
        remainingSeconds = Math.max(0, tb.maxDurationSeconds - elapsed);
      }
      if (isFullRest) {
        // Sleep breaks concentration even for open-ended concentration buffs (CRB p. 206)
        isConcExpiring = true;
        if (remainingSeconds === null || remainingSeconds > durationSeconds) {
          remainingSeconds = 0;
        }
      }
    }
    else if (typeof tb.expiresAtSeconds === "number" && Number.isFinite(tb.expiresAtSeconds)) {
      remainingSeconds = Math.max(0, tb.expiresAtSeconds - currentWorldTimeSeconds);
    }
    else if (typeof tb.totalDurationSeconds === "number" && Number.isFinite(tb.totalDurationSeconds)) {
      remainingSeconds = Math.max(0, tb.totalDurationSeconds);
    }

    if ((remainingSeconds !== null && remainingSeconds <= durationSeconds) || isConcExpiring) {
      seenBuffIds.add(id);
      const rem = remainingSeconds ?? 0;
      expiringBuffs.push({
        id,
        name: String(tb.name ?? id),
        remainingSeconds: rem,
        shortLabel: isConcExpiring && rem === 0 ? "C" : formatShortDurationLabel(rem),
        source: "timed-buff",
      });
    }
  }

  expiringBuffs.sort((a, b) => a.remainingSeconds - b.remainingSeconds || a.name.localeCompare(b.name));

  const totalExpendedSpells = expendedSpellSlots.reduce((sum, entry) => sum + entry.expended, 0);
  const hubResetPreview = buildSubsystemsHubRestPatch(actorSnapshot, {
    hours: Math.max(8, hours),
    restoreDailyUses: true,
    clearKineticistBurn: true,
  });
  const hasMissingHp = missingHp > 0 || nonlethalHp > 0;
  const hasDirtyHealth = hasMissingHp || abilityDamageKeys.length > 0;
  const hasDirtyDailyUses =
    totalExpendedSpells > 0
    || depletedDailyItems.length > 0
    || hubResetPreview.hasAnyReset;

  const nonRecoverableNotes: string[] = [];
  if (nonLiving) {
    nonRecoverableNotes.push("Non-living creatures (Undead/Construct) do not naturally heal HP or ability damage on rest.");
  }
  if (!isFullRest) {
    nonRecoverableNotes.push("Rests under 8 hours heal only ordinary nonlethal damage (no lethal HP, ability damage, or daily uses).");
  }
  if (!isFullRest && burnInfo.burnPoints > 0) {
    nonRecoverableNotes.push(
      `Kineticist Burn (${burnInfo.burnPoints} burn / ${effectiveBurnNonlethal} nonlethal) only clears after a full 8-hour rest.`,
    );
  }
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
  const abpAttunementReset = buildAbpAttunementRestPatch(actorSnapshot, {
    hours,
    abpConfig: options.abpConfig,
  });

  const recommendedRestoreHealth = nonLiving
    ? false
    : (isFullRest
      ? (hasDirtyHealth || burnInfo.burnPoints > 0)
      : ordinaryNonlethal > 0);
  const recommendedRestoreDailyUses = isFullRest && hasDirtyDailyUses;

  return {
    hours,
    durationSeconds,
    isFullRest,
    isNonLiving: nonLiving,
    kineticistBurn: {
      burnPoints: burnInfo.burnPoints,
      burnNonlethal: effectiveBurnNonlethal,
      ordinaryNonlethal,
      clearsOnThisRest: isFullRest && burnInfo.burnPoints > 0,
    },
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
      restoreHealth: recommendedRestoreHealth,
      restoreDailyUses: recommendedRestoreDailyUses,
      hours,
    },
    savedPreparationsCount: savedSnapshot?.entries.length ?? 0,
    hasSavedPreparations: Boolean(savedSnapshot && savedSnapshot.entries.length > 0),
    hasCurrentPreparations: Boolean(currentSnapshot && currentSnapshot.entries.length > 0),
    abpAttunementReset,
    originalBookVerified: false,
  };
}
