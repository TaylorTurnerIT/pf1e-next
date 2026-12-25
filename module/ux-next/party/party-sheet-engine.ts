/**
 * PF1e-Next Party Folder & Party Sheet Pure-TypeScript Engine
 * (`module/ux-next/party/party-sheet-engine.ts`).
 *
 * Strictly pure TypeScript — zero Foundry VTT globals, zero DOM dependencies.
 *
 * Implements:
 * - Party member roster normalization, ordering (marching order), and exploration roles.
 * - Strict Paizo 1PP RAW Average Party Level (CRB p. 397).
 * - Strict Paizo 1PP RAW Overland Travel Pace & Terrain Multipliers (CRB pp. 170-172).
 * - Exact copper-conserving Party Currency Distribution (auto-change & per-denomination).
 * - PF1e Party Skills Matrix (Scouting/Social & Knowledge) with trained-only RAW handling
 *   and best-in-party highlighting.
 * - Shared Party Languages & Senses aggregation.
 * - Actors Sidebar Party Folder view model with duplicate-free directory filtering.
 * - Deterministic canvas drop token formation layout.
 */

import { formatSignedBonus } from "../../combat-next/strike-factory";

/* -------------------------------------------------------------------------- */
/*  Constants & PF1e RAW Tables                                               */
/* -------------------------------------------------------------------------- */

export interface PartyCurrencyPool {
  readonly pp: number;
  readonly gp: number;
  readonly sp: number;
  readonly cp: number;
}

export interface PartyMemberRef {
  readonly uuid: string;
  readonly role: string;
  readonly notes: string;
}

export interface PartyExplorationRoleOption {
  readonly id: string;
  readonly label: string;
}

export const PARTY_EXPLORATION_ROLES: readonly PartyExplorationRoleOption[] = Object.freeze([
  { id: "", label: "None" },
  { id: "point", label: "Point / Vanguard" },
  { id: "scout", label: "Scout" },
  { id: "lightbearer", label: "Lightbearer" },
  { id: "mapper", label: "Mapper" },
  { id: "forager", label: "Forager" },
  { id: "quartermaster", label: "Quartermaster" },
  { id: "face", label: "Face / Spokesperson" },
  { id: "rearguard", label: "Rearguard" },
]);

export type PartyTravelTerrainId =
  | "highway"
  | "road"
  | "trackless_plains"
  | "trackless_forest"
  | "trackless_hills"
  | "trackless_desert"
  | "trackless_swamp"
  | "trackless_mountains"
  | "trackless_jungle";

export interface PartyTravelTerrainSpec {
  readonly id: PartyTravelTerrainId;
  readonly label: string;
  readonly multiplier: number;
}

/**
 * Pathfinder 1e CRB p. 172 Table 7-7: Terrain and Overland Movement.
 */
export const PARTY_TRAVEL_TERRAINS: readonly PartyTravelTerrainSpec[] = Object.freeze([
  { id: "highway", label: "Highway (×1)", multiplier: 1.0 },
  { id: "road", label: "Road / Trail (×1)", multiplier: 1.0 },
  { id: "trackless_plains", label: "Trackless Plains / Tundra (×3/4)", multiplier: 0.75 },
  { id: "trackless_forest", label: "Trackless Forest / Moor (×1/2)", multiplier: 0.5 },
  { id: "trackless_hills", label: "Trackless Hills / Desert / Swamp (×1/2)", multiplier: 0.5 },
  { id: "trackless_desert", label: "Trackless Desert (×1/2)", multiplier: 0.5 },
  { id: "trackless_swamp", label: "Trackless Marsh / Swamp (×1/2)", multiplier: 0.5 },
  { id: "trackless_mountains", label: "Trackless Mountains (×1/2)", multiplier: 0.5 },
  { id: "trackless_jungle", label: "Trackless Jungle / Dense Forest (×1/4)", multiplier: 0.25 },
]);

export type PartyTravelPaceId = "walk" | "hustle" | "forced_march";

export interface PartyTravelPaceSpec {
  readonly id: PartyTravelPaceId;
  readonly label: string;
  readonly speedMultiplier: number;
  readonly hoursPerDay: number;
  readonly note: string | null;
}

/**
 * Pathfinder 1e CRB pp. 170-171: Walk (8h), Hustle (×2, nonlethal after 1h), Forced March (>8h).
 */
export const PARTY_TRAVEL_PACES: readonly PartyTravelPaceSpec[] = Object.freeze([
  { id: "walk", label: "Walk (8 hr/day)", speedMultiplier: 1.0, hoursPerDay: 8, note: null },
  {
    id: "hustle",
    label: "Hustle (×2 speed)",
    speedMultiplier: 2.0,
    hoursPerDay: 8,
    note: "Hustling beyond 1 hour deals nonlethal damage (CRB p. 171).",
  },
  {
    id: "forced_march",
    label: "Forced March (10 hr)",
    speedMultiplier: 1.0,
    hoursPerDay: 10,
    note: "Each hour past 8 requires a DC 10 + 2/hr Constitution check (CRB p. 171).",
  },
]);

export type PartySkillGroupId = "scouting" | "knowledge";

export interface PartySkillDefinition {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: PartySkillGroupId;
  readonly trainedOnly: boolean;
  readonly ability: "str" | "dex" | "con" | "int" | "wis" | "cha";
}

/**
 * Key PF1e exploration, social, and Knowledge skills displayed in the Party Skills Matrix.
 */
export const PARTY_EXPLORATION_SKILLS: readonly PartySkillDefinition[] = Object.freeze([
  // Scouting, Social & Adventuring
  { key: "per", label: "Perception", shortLabel: "Perc", group: "scouting", trainedOnly: false, ability: "wis" },
  { key: "sen", label: "Sense Motive", shortLabel: "SM", group: "scouting", trainedOnly: false, ability: "wis" },
  { key: "ste", label: "Stealth", shortLabel: "Stealth", group: "scouting", trainedOnly: false, ability: "dex" },
  { key: "dip", label: "Diplomacy", shortLabel: "Dipl", group: "scouting", trainedOnly: false, ability: "cha" },
  { key: "blf", label: "Bluff", shortLabel: "Bluff", group: "scouting", trainedOnly: false, ability: "cha" },
  { key: "int", label: "Intimidate", shortLabel: "Intim", group: "scouting", trainedOnly: false, ability: "cha" },
  { key: "sur", label: "Survival", shortLabel: "Surv", group: "scouting", trainedOnly: false, ability: "wis" },
  { key: "dev", label: "Disable Device", shortLabel: "DisDev", group: "scouting", trainedOnly: true, ability: "dex" },
  { key: "spl", label: "Spellcraft", shortLabel: "Spell", group: "scouting", trainedOnly: true, ability: "int" },
  { key: "hea", label: "Heal", shortLabel: "Heal", group: "scouting", trainedOnly: false, ability: "wis" },
  { key: "umd", label: "Use Magic Device", shortLabel: "UMD", group: "scouting", trainedOnly: true, ability: "cha" },
  { key: "lin", label: "Linguistics", shortLabel: "Ling", group: "scouting", trainedOnly: true, ability: "int" },
  // Knowledge (CRB p. 100: trained only for DC > 10)
  { key: "kar", label: "Knowledge (Arcana)", shortLabel: "K. Arcana", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kdu", label: "Knowledge (Dungeoneering)", shortLabel: "K. Dung", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "ken", label: "Knowledge (Engineering)", shortLabel: "K. Eng", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kge", label: "Knowledge (Geography)", shortLabel: "K. Geog", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "khi", label: "Knowledge (History)", shortLabel: "K. Hist", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "klo", label: "Knowledge (Local)", shortLabel: "K. Local", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kna", label: "Knowledge (Nature)", shortLabel: "K. Nature", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kno", label: "Knowledge (Nobility)", shortLabel: "K. Nobil", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kpl", label: "Knowledge (Planes)", shortLabel: "K. Planes", group: "knowledge", trainedOnly: true, ability: "int" },
  { key: "kre", label: "Knowledge (Religion)", shortLabel: "K. Relig", group: "knowledge", trainedOnly: true, ability: "int" },
]);

const COPPER_RATES = Object.freeze({
  pp: 1000,
  gp: 100,
  sp: 10,
  cp: 1,
});

/* -------------------------------------------------------------------------- */
/*  Member Reference Normalization & Manipulation                             */
/* -------------------------------------------------------------------------- */

function cleanNonEmptyString(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function toSafeInt(raw: unknown, min = 0): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.trunc(n));
}

/**
 * Deduplicate and normalize stored party member references while preserving order.
 */
export function normalizePartyMemberRefs(
  raw: readonly (string | Partial<PartyMemberRef> | null | undefined)[] | null | undefined,
): PartyMemberRef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PartyMemberRef[] = [];

  for (const entry of raw) {
    if (!entry) continue;
    const uuid = typeof entry === "string" ? cleanNonEmptyString(entry) : cleanNonEmptyString(entry.uuid);
    if (!uuid || seen.has(uuid)) continue;
    seen.add(uuid);
    out.push({
      uuid,
      role: typeof entry === "string" ? "" : cleanNonEmptyString(entry.role),
      notes: typeof entry === "string" ? "" : cleanNonEmptyString(entry.notes),
    });
  }

  return out;
}

/**
 * Add one or more actor UUIDs to a party member list without duplicating existing entries.
 */
export function addPartyMemberRefs(
  existing: readonly (string | Partial<PartyMemberRef>)[],
  uuidsToAdd: readonly string[],
): PartyMemberRef[] {
  const base = normalizePartyMemberRefs(existing);
  const seen = new Set(base.map((m) => m.uuid));
  const out = [...base];

  for (const rawUuid of uuidsToAdd) {
    const uuid = cleanNonEmptyString(rawUuid);
    if (!uuid || seen.has(uuid)) continue;
    seen.add(uuid);
    out.push({ uuid, role: "", notes: "" });
  }

  return out;
}

/**
 * Remove one or more actor UUIDs (or trailing actor IDs matching `Actor.<id>`) from a party list.
 */
export function removePartyMemberRefs(
  existing: readonly (string | Partial<PartyMemberRef>)[],
  identifiersToRemove: readonly string[],
): PartyMemberRef[] {
  const removeSet = new Set(
    identifiersToRemove.map((id) => cleanNonEmptyString(id)).filter((id) => id.length > 0),
  );
  if (removeSet.size === 0) return normalizePartyMemberRefs(existing);

  return normalizePartyMemberRefs(existing).filter((entry) => {
    if (removeSet.has(entry.uuid)) return false;
    const parts = entry.uuid.split(".");
    const tailId = parts.at(-1) ?? "";
    return !(tailId && removeSet.has(tailId));
  });
}

/**
 * Move a party member in marching order by a relative delta (`-1` / `+1`) or to an exact target index.
 */
export function reorderPartyMemberRefs(
  existing: readonly (string | Partial<PartyMemberRef>)[],
  uuid: string,
  move: { readonly delta?: number; readonly targetIndex?: number },
): PartyMemberRef[] {
  const list = normalizePartyMemberRefs(existing);
  const currentIndex = list.findIndex((m) => m.uuid === uuid);
  if (currentIndex === -1 || list.length <= 1) return list;

  let nextIndex = currentIndex;
  if (typeof move.targetIndex === "number" && Number.isFinite(move.targetIndex)) {
    nextIndex = Math.trunc(move.targetIndex);
  }
  else if (typeof move.delta === "number" && Number.isFinite(move.delta)) {
    nextIndex = currentIndex + Math.trunc(move.delta);
  }

  nextIndex = Math.max(0, Math.min(list.length - 1, nextIndex));
  if (nextIndex === currentIndex) return list;

  const updated = [...list];
  const [moved] = updated.splice(currentIndex, 1);
  if (moved) updated.splice(nextIndex, 0, moved);
  return updated;
}

/**
 * Update a single party member's exploration role.
 */
export function updatePartyMemberRole(
  existing: readonly (string | Partial<PartyMemberRef>)[],
  uuid: string,
  role: string,
): PartyMemberRef[] {
  const cleanRole = cleanNonEmptyString(role);
  return normalizePartyMemberRefs(existing).map((entry) =>
    entry.uuid === uuid ? { ...entry, role: cleanRole } : entry,
  );
}

/* -------------------------------------------------------------------------- */
/*  PF1e RAW Average Party Level (CRB p. 397)                                 */
/* -------------------------------------------------------------------------- */

export interface PartyAplResult {
  readonly memberCount: number;
  readonly rawAverage: number;
  readonly sizeAdjustment: -1 | 0 | 1;
  readonly apl: number;
}

/**
 * Exact PF1e Core Rulebook p. 397 APL calculation:
 * Average party level rounded to nearest integer, -1 for <= 3 PCs, +1 for >= 6 PCs.
 */
export function computePartyApl(levels: readonly number[]): PartyAplResult {
  const validLevels = levels
    .map((lv) => Number(lv))
    .filter((lv) => Number.isFinite(lv) && lv > 0);
  const memberCount = validLevels.length;
  if (memberCount === 0) {
    return { memberCount: 0, rawAverage: 0, sizeAdjustment: 0, apl: 0 };
  }

  const sum = validLevels.reduce((acc, lv) => acc + lv, 0);
  const rawAverage = Math.round((sum / memberCount) * 10) / 10;
  const sizeAdjustment: -1 | 0 | 1 = memberCount <= 3 ? -1 : memberCount >= 6 ? 1 : 0;
  const apl = Math.max(1, Math.round(sum / memberCount) + sizeAdjustment);

  return { memberCount, rawAverage, sizeAdjustment, apl };
}

/* -------------------------------------------------------------------------- */
/*  PF1e RAW Overland Travel Pace (CRB pp. 170-172)                           */
/* -------------------------------------------------------------------------- */

export interface PartyTravelPaceResult {
  readonly slowestSpeedFt: number;
  readonly terrainId: PartyTravelTerrainId;
  readonly terrainLabel: string;
  readonly terrainMultiplier: number;
  readonly paceId: PartyTravelPaceId;
  readonly paceLabel: string;
  readonly milesPerHour: number;
  readonly milesPerDay: number;
  readonly kmPerHour: number;
  readonly kmPerDay: number;
  readonly note: string | null;
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Compute party overland travel pace from member base land speeds (in feet) per CRB pp. 170-172.
 */
export function computeOverlandTravelPace(
  speedsFt: readonly number[],
  options: {
    readonly terrain?: PartyTravelTerrainId | string;
    readonly pace?: PartyTravelPaceId | string;
  } = {},
): PartyTravelPaceResult {
  const validSpeeds = speedsFt
    .map((s) => Number(s))
    .filter((s) => Number.isFinite(s) && s > 0);
  const slowestSpeedFt = validSpeeds.length > 0 ? Math.min(...validSpeeds) : 30;

  const terrainSpec = PARTY_TRAVEL_TERRAINS.find((t) => t.id === options.terrain) ?? PARTY_TRAVEL_TERRAINS[0]!;
  const paceSpec = PARTY_TRAVEL_PACES.find((p) => p.id === options.pace) ?? PARTY_TRAVEL_PACES[0]!;

  // PF1e CRB Table 7-6: 10 ft tactical speed = 1 mph walk; 8 hours per travel day.
  const baseMph = slowestSpeedFt / 10;
  const milesPerHour = roundTenth(baseMph * terrainSpec.multiplier * paceSpec.speedMultiplier);
  const milesPerDay = roundTenth(baseMph * terrainSpec.multiplier * paceSpec.speedMultiplier * paceSpec.hoursPerDay);
  const kmPerHour = roundTenth(milesPerHour * 1.60934);
  const kmPerDay = roundTenth(milesPerDay * 1.60934);

  return {
    slowestSpeedFt,
    terrainId: terrainSpec.id,
    terrainLabel: terrainSpec.label,
    terrainMultiplier: terrainSpec.multiplier,
    paceId: paceSpec.id,
    paceLabel: paceSpec.label,
    milesPerHour,
    milesPerDay,
    kmPerHour,
    kmPerDay,
    note: paceSpec.note,
  };
}

/* -------------------------------------------------------------------------- */
/*  Exact Copper-Conserving Currency Distribution                             */
/* -------------------------------------------------------------------------- */

export type CurrencyDistributionMode = "convert" | "exact";

export interface CurrencyDistributionShare {
  readonly recipientId: string;
  readonly coins: PartyCurrencyPool;
  readonly totalCopper: number;
  readonly totalGold: number;
}

export interface CurrencyDistributionPlan {
  readonly mode: CurrencyDistributionMode;
  readonly totalCopperBefore: number;
  readonly totalGoldBefore: number;
  readonly shares: readonly CurrencyDistributionShare[];
  readonly remainder: PartyCurrencyPool;
  readonly remainderCopper: number;
  readonly distributedCopper: number;
  readonly canDistribute: boolean;
}

export function normalizeCurrencyPool(raw: Partial<PartyCurrencyPool> | null | undefined): PartyCurrencyPool {
  return {
    pp: toSafeInt(raw?.pp, 0),
    gp: toSafeInt(raw?.gp, 0),
    sp: toSafeInt(raw?.sp, 0),
    cp: toSafeInt(raw?.cp, 0),
  };
}

export function currencyPoolToCopper(pool: Partial<PartyCurrencyPool> | null | undefined): number {
  const norm = normalizeCurrencyPool(pool);
  return norm.pp * COPPER_RATES.pp + norm.gp * COPPER_RATES.gp + norm.sp * COPPER_RATES.sp + norm.cp;
}

export function copperToStandardCoins(totalCopper: number): PartyCurrencyPool {
  let rem = Math.max(0, Math.trunc(totalCopper));
  const gp = Math.floor(rem / COPPER_RATES.gp);
  rem -= gp * COPPER_RATES.gp;
  const sp = Math.floor(rem / COPPER_RATES.sp);
  rem -= sp * COPPER_RATES.sp;
  return { pp: 0, gp, sp, cp: rem };
}

/**
 * Compute an exact, copper-conserving currency split across `recipientIds`.
 *
 * - `"convert"` (default): converts the pool to copper, divides evenly across recipients,
 *   formats each recipient's share into clean `gp / sp / cp` (leaving only `< N` copper
 *   remainder in the party stash).
 * - `"exact"`: splits each denomination (`pp`, `gp`, `sp`, `cp`) independently by integer
 *   floor division, keeping each denomination's remainder in the party stash.
 *
 * Invariant: `totalCopperBefore === distributedCopper + remainderCopper`.
 */
export function computeCurrencyDistribution(
  rawPool: Partial<PartyCurrencyPool> | null | undefined,
  recipientIds: readonly string[],
  options: { readonly mode?: CurrencyDistributionMode } = {},
): CurrencyDistributionPlan {
  const mode: CurrencyDistributionMode = options.mode === "exact" ? "exact" : "convert";
  const pool = normalizeCurrencyPool(rawPool);
  const totalCopperBefore = currencyPoolToCopper(pool);
  const totalGoldBefore = Math.round((totalCopperBefore / 100) * 100) / 100;

  const uniqueRecipients = Array.from(
    new Set(recipientIds.map((id) => cleanNonEmptyString(id)).filter((id) => id.length > 0)),
  );
  const count = uniqueRecipients.length;

  if (count === 0 || totalCopperBefore === 0) {
    return {
      mode,
      totalCopperBefore,
      totalGoldBefore,
      shares: [],
      remainder: pool,
      remainderCopper: totalCopperBefore,
      distributedCopper: 0,
      canDistribute: false,
    };
  }

  if (mode === "exact") {
    const shareCoins: PartyCurrencyPool = {
      pp: Math.floor(pool.pp / count),
      gp: Math.floor(pool.gp / count),
      sp: Math.floor(pool.sp / count),
      cp: Math.floor(pool.cp / count),
    };
    const remainder: PartyCurrencyPool = {
      pp: pool.pp - shareCoins.pp * count,
      gp: pool.gp - shareCoins.gp * count,
      sp: pool.sp - shareCoins.sp * count,
      cp: pool.cp - shareCoins.cp * count,
    };
    const shareCopper = currencyPoolToCopper(shareCoins);
    const distributedCopper = shareCopper * count;
    const remainderCopper = currencyPoolToCopper(remainder);

    return {
      mode,
      totalCopperBefore,
      totalGoldBefore,
      shares: uniqueRecipients.map((recipientId) => ({
        recipientId,
        coins: shareCoins,
        totalCopper: shareCopper,
        totalGold: Math.round((shareCopper / 100) * 100) / 100,
      })),
      remainder,
      remainderCopper,
      distributedCopper,
      canDistribute: distributedCopper > 0,
    };
  }

  // "convert" mode — exact copper split into gp/sp/cp
  const perMemberCopper = Math.floor(totalCopperBefore / count);
  const remainderCopper = totalCopperBefore - perMemberCopper * count;
  const shareCoins = copperToStandardCoins(perMemberCopper);
  const remainder = copperToStandardCoins(remainderCopper);
  const distributedCopper = perMemberCopper * count;

  return {
    mode,
    totalCopperBefore,
    totalGoldBefore,
    shares: uniqueRecipients.map((recipientId) => ({
      recipientId,
      coins: shareCoins,
      totalCopper: perMemberCopper,
      totalGold: Math.round((perMemberCopper / 100) * 100) / 100,
    })),
    remainder,
    remainderCopper,
    distributedCopper,
    canDistribute: distributedCopper > 0,
  };
}

/* -------------------------------------------------------------------------- */
/*  Member Snapshot & Party Sheet View Model                                  */
/* -------------------------------------------------------------------------- */

export interface PartyMemberSkillSnapshot {
  readonly mod: number;
  readonly rank: number;
  readonly rt?: boolean;
}

export interface PartyMemberSnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly img: string | null;
  readonly type: string;
  readonly level: number;
  readonly classSummary: string;
  readonly race: string | null;
  readonly alignment: string | null;
  readonly role: string;
  readonly marchingOrder: number;
  readonly hp: {
    readonly value: number;
    readonly max: number;
    readonly temp: number;
  };
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly cmd: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly initiative: number;
  readonly speedFt: number;
  readonly senses: readonly string[];
  readonly languages: readonly string[];
  readonly conditions: readonly { readonly id: string; readonly label: string }[];
  readonly skills: Readonly<Record<string, PartyMemberSkillSnapshot>>;
  readonly wealthGp: number;
  readonly canEdit: boolean;
}

export interface PartySkillMatrixCell {
  readonly memberId: string;
  readonly memberUuid: string;
  readonly memberName: string;
  readonly modifier: number;
  readonly formatted: string;
  readonly rank: number;
  readonly trained: boolean;
  readonly canRoll: boolean;
  readonly isBest: boolean;
}

export interface PartySkillMatrixRow {
  readonly key: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: PartySkillGroupId;
  readonly trainedOnly: boolean;
  readonly bestModifier: number | null;
  readonly bestFormatted: string;
  readonly hasTrainedMember: boolean;
  readonly cells: readonly PartySkillMatrixCell[];
}

/**
 * Build PF1e Party Skills Matrix with exact trained-only RAW indicators and best-in-party highlighting.
 */
export function buildPartySkillsMatrix(
  members: readonly PartyMemberSnapshot[],
  groupFilter?: PartySkillGroupId,
): PartySkillMatrixRow[] {
  const defs = groupFilter
    ? PARTY_EXPLORATION_SKILLS.filter((d) => d.group === groupFilter)
    : PARTY_EXPLORATION_SKILLS;

  return defs.map((def) => {
    const rawCells = members.map((member) => {
      const sk = member.skills[def.key];
      const mod = Number.isFinite(Number(sk?.mod)) ? Math.trunc(Number(sk?.mod)) : 0;
      const rank = Number.isFinite(Number(sk?.rank)) ? Math.max(0, Math.trunc(Number(sk?.rank))) : 0;
      const trained = rank > 0;
      const canRoll = !def.trainedOnly || trained;
      return {
        memberId: member.id,
        memberUuid: member.uuid,
        memberName: member.name,
        modifier: mod,
        formatted: formatSignedBonus(mod),
        rank,
        trained,
        canRoll,
      };
    });

    const eligibleCells = rawCells.filter((c) => c.canRoll);
    const hasTrainedMember = rawCells.some((c) => c.trained);
    const bestModifier =
      eligibleCells.length > 0 ? Math.max(...eligibleCells.map((c) => c.modifier)) : null;

    const cells: PartySkillMatrixCell[] = rawCells.map((c) => ({
      ...c,
      isBest: bestModifier !== null && c.canRoll && c.modifier === bestModifier,
    }));

    return {
      key: def.key,
      label: def.label,
      shortLabel: def.shortLabel,
      group: def.group,
      trainedOnly: def.trainedOnly,
      bestModifier,
      bestFormatted: bestModifier === null ? "—" : formatSignedBonus(bestModifier),
      hasTrainedMember,
      cells,
    };
  });
}

export interface PartySharedTraitEntry {
  readonly label: string;
  readonly speakers: readonly string[];
  readonly count: number;
}

/**
 * Aggregate languages spoken across all party members (sorted alphabetically).
 */
export function buildPartyLanguagesSummary(
  members: readonly PartyMemberSnapshot[],
): PartySharedTraitEntry[] {
  const map = new Map<string, { label: string; speakers: Set<string> }>();
  for (const member of members) {
    for (const rawLang of member.languages) {
      const label = cleanNonEmptyString(rawLang);
      if (!label) continue;
      const norm = label.toLowerCase();
      const entry = map.get(norm) ?? { label, speakers: new Set<string>() };
      entry.speakers.add(member.name);
      map.set(norm, entry);
    }
  }

  return Array.from(map.values())
    .map((entry) => {
      const speakers = Array.from(entry.speakers).sort((a, b) => a.localeCompare(b));
      return { label: entry.label, speakers, count: speakers.length };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Aggregate special senses (Darkvision, Low-Light Vision, Scent, etc.) across all party members.
 */
export function buildPartySensesSummary(
  members: readonly PartyMemberSnapshot[],
): PartySharedTraitEntry[] {
  const map = new Map<string, { label: string; speakers: Set<string> }>();
  for (const member of members) {
    for (const rawSense of member.senses) {
      const label = cleanNonEmptyString(rawSense);
      if (!label) continue;
      const norm = label.toLowerCase();
      const entry = map.get(norm) ?? { label, speakers: new Set<string>() };
      entry.speakers.add(member.name);
      map.set(norm, entry);
    }
  }

  return Array.from(map.values())
    .map((entry) => {
      const speakers = Array.from(entry.speakers).sort((a, b) => a.localeCompare(b));
      return { label: entry.label, speakers, count: speakers.length };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* -------------------------------------------------------------------------- */
/*  Deterministic Canvas Token Formation Layout                               */
/* -------------------------------------------------------------------------- */

export interface TokenPlacementPoint {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Compute neat grid-aligned formation points around `(centerX, centerY)` for deploying party tokens.
 */
export function computePartyTokenFormation(
  centerX: number,
  centerY: number,
  gridSize: number,
  count: number,
  maxColumns = 3,
): TokenPlacementPoint[] {
  const n = Math.max(0, Math.trunc(count));
  if (n === 0) return [];
  const step = Math.max(10, Math.round(Number.isFinite(gridSize) ? gridSize : 100));
  const cols = Math.max(1, Math.min(n, Math.trunc(maxColumns)));
  const rows = Math.ceil(n / cols);

  const originX = centerX - ((cols - 1) * step) / 2;
  const originY = centerY - ((rows - 1) * step) / 2;

  const points: TokenPlacementPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    points.push({
      index: i,
      x: Math.round(originX + col * step),
      y: Math.round(originY + row * step),
    });
  }
  return points;
}

/* -------------------------------------------------------------------------- */
/*  Actors Sidebar Party Folder View Model                                    */
/* -------------------------------------------------------------------------- */

export interface DirectoryActorStub {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly img: string | null;
  readonly type: string;
  readonly subtitle?: string | null;
  readonly visible?: boolean;
  readonly memberRefs?: readonly (string | Partial<PartyMemberRef>)[];
}

export interface PartyDirectoryMemberRow {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly img: string | null;
  readonly subtitle: string | null;
  readonly role: string;
  readonly roleLabel: string | null;
}

export interface PartyDirectoryOtherPartyRow {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly img: string | null;
  readonly memberCount: number;
}

export interface PartyDirectoryViewModel {
  readonly visible: boolean;
  readonly isGm: boolean;
  readonly canCreateParty: boolean;
  readonly collapsed: boolean;
  readonly hasActiveParty: boolean;
  readonly activeParty: {
    readonly id: string;
    readonly uuid: string;
    readonly name: string;
    readonly img: string | null;
    readonly memberCount: number;
  } | null;
  readonly members: readonly PartyDirectoryMemberRow[];
  readonly otherParties: readonly PartyDirectoryOtherPartyRow[];
  readonly hasOtherParties: boolean;
  /** Actor IDs that should be hidden from the normal folder/root tree to prevent duplicates. */
  readonly hiddenActorIds: ReadonlySet<string>;
}

const ROLE_LABEL_MAP = new Map(PARTY_EXPLORATION_ROLES.map((r) => [r.id, r.label]));

/**
 * Build the view model for the pinned Party Folder in the Actors sidebar.
 *
 * - All `party` actors are handled by the Party Folder header & switcher (hidden from normal folders).
 * - All members of the active party appear inside the Party Folder (hidden from normal folders).
 * - Non-GM users see the Party Folder only when an active visible party exists.
 */
export function buildPartyDirectoryViewModel(input: {
  readonly actors: readonly DirectoryActorStub[];
  readonly activePartyId: string | null | undefined;
  readonly isGm: boolean;
  readonly canCreateParty?: boolean;
  readonly collapsed?: boolean;
}): PartyDirectoryViewModel {
  const isGm = Boolean(input.isGm);
  const canCreateParty = Boolean(input.canCreateParty ?? isGm);
  const collapsed = Boolean(input.collapsed);

  const visibleActors = input.actors.filter((a) => a && a.visible !== false);
  const actorByUuid = new Map<string, DirectoryActorStub>();
  const actorById = new Map<string, DirectoryActorStub>();
  const partyActors: DirectoryActorStub[] = [];

  for (const actor of visibleActors) {
    actorByUuid.set(actor.uuid, actor);
    actorById.set(actor.id, actor);
    if (actor.type === "party") {
      partyActors.push(actor);
    }
  }

  partyActors.sort((a, b) => a.name.localeCompare(b.name));

  const requestedId = cleanNonEmptyString(input.activePartyId);
  const activePartyDoc = requestedId
    ? (partyActors.find((p) => p.id === requestedId || p.uuid === requestedId) ?? null)
    : null;

  const hiddenActorIds = new Set<string>(partyActors.map((p) => p.id));

  const members: PartyDirectoryMemberRow[] = [];
  if (activePartyDoc) {
    const refs = normalizePartyMemberRefs(activePartyDoc.memberRefs);
    for (const ref of refs) {
      const member =
        actorByUuid.get(ref.uuid)
        ?? actorById.get(ref.uuid.split(".").at(-1) ?? "");
      if (!member || member.type === "party") continue;
      hiddenActorIds.add(member.id);
      const roleLabel = ref.role ? (ROLE_LABEL_MAP.get(ref.role) ?? ref.role) : null;
      members.push({
        id: member.id,
        uuid: member.uuid,
        name: member.name,
        img: member.img,
        subtitle: cleanNonEmptyString(member.subtitle) || null,
        role: ref.role,
        roleLabel,
      });
    }
  }

  const otherParties: PartyDirectoryOtherPartyRow[] = partyActors
    .filter((p) => !activePartyDoc || p.id !== activePartyDoc.id)
    .map((p) => {
      const refs = normalizePartyMemberRefs(p.memberRefs);
      const validCount = refs.filter((r) => {
        const m = actorByUuid.get(r.uuid) ?? actorById.get(r.uuid.split(".").at(-1) ?? "");
        return Boolean(m && m.type !== "party");
      }).length;
      return {
        id: p.id,
        uuid: p.uuid,
        name: p.name,
        img: p.img,
        memberCount: validCount,
      };
    });

  const hasActiveParty = activePartyDoc !== null;
  const visible = hasActiveParty || otherParties.length > 0 || canCreateParty;

  return {
    visible,
    isGm,
    canCreateParty,
    collapsed,
    hasActiveParty,
    activeParty: activePartyDoc
      ? {
          id: activePartyDoc.id,
          uuid: activePartyDoc.uuid,
          name: activePartyDoc.name,
          img: activePartyDoc.img,
          memberCount: members.length,
        }
      : null,
    members,
    otherParties,
    hasOtherParties: otherParties.length > 0,
    hiddenActorIds,
  };
}

/* -------------------------------------------------------------------------- */
/*  Full Party Sheet View Model                                               */
/* -------------------------------------------------------------------------- */

export interface PartyMemberCardView {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly img: string | null;
  readonly level: number;
  readonly classSummary: string;
  readonly metaLine: string;
  readonly role: string;
  readonly roleLabel: string | null;
  readonly marchingOrder: number;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly hp: {
    readonly value: number;
    readonly max: number;
    readonly temp: number;
    readonly hasTemp: boolean;
    readonly pct: number;
    readonly state: "healthy" | "warn" | "danger";
  };
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly cmd: number;
  readonly fortFormatted: string;
  readonly refFormatted: string;
  readonly willFormatted: string;
  readonly perceptionFormatted: string;
  readonly senseMotiveFormatted: string;
  readonly initiativeFormatted: string;
  readonly speedFt: number;
  readonly senses: readonly string[];
  readonly hasSenses: boolean;
  readonly conditions: readonly { readonly id: string; readonly label: string }[];
  readonly hasConditions: boolean;
  readonly wealthGp: number;
  readonly canEdit: boolean;
}

export interface PartySheetViewModel {
  readonly memberCount: number;
  readonly hasMembers: boolean;
  readonly apl: PartyAplResult;
  readonly travel: PartyTravelPaceResult;
  readonly currency: PartyCurrencyPool;
  readonly stashCurrencyGp: number;
  readonly stashItemsGp: number;
  readonly stashTotalGp: number;
  readonly memberWealthTotalGp: number;
  readonly combinedPartyWealthGp: number;
  readonly members: readonly PartyMemberCardView[];
  readonly scoutingSkills: readonly PartySkillMatrixRow[];
  readonly knowledgeSkills: readonly PartySkillMatrixRow[];
  readonly languages: readonly PartySharedTraitEntry[];
  readonly hasLanguages: boolean;
  readonly senses: readonly PartySharedTraitEntry[];
  readonly hasSensesSummary: boolean;
  readonly roles: readonly PartyExplorationRoleOption[];
  readonly terrains: readonly PartyTravelTerrainSpec[];
  readonly paces: readonly PartyTravelPaceSpec[];
  readonly viewerIsGm: boolean;
  readonly gmNotesVisible: boolean;
  readonly canSplitCurrency: boolean;
}

function classifyHpState(value: number, max: number): "healthy" | "warn" | "danger" {
  const safeMax = Math.max(1, max);
  const ratio = value / safeMax;
  if (ratio <= 0.25) return "danger";
  if (ratio <= 0.6) return "warn";
  return "healthy";
}

/**
 * Compile the full PF1e-Next Party Sheet view model from live snapshots.
 * Enforces progressive disclosure (no empty clutter chips) and strict GM-note privacy.
 */
export function preparePartySheetViewModel(input: {
  readonly members: readonly PartyMemberSnapshot[];
  readonly currency: Partial<PartyCurrencyPool> | null | undefined;
  readonly stashItemsGp?: number;
  readonly travelTerrain?: PartyTravelTerrainId | string;
  readonly travelPace?: PartyTravelPaceId | string;
  readonly viewerIsGm: boolean;
  readonly showAlignment?: boolean;
}): PartySheetViewModel {
  const viewerIsGm = Boolean(input.viewerIsGm);
  const showAlignment = Boolean(input.showAlignment);
  const currency = normalizeCurrencyPool(input.currency);
  const stashCurrencyGp = Math.round((currencyPoolToCopper(currency) / 100) * 100) / 100;
  const stashItemsGp = Math.max(0, Math.round(Number(input.stashItemsGp ?? 0) * 100) / 100);
  const stashTotalGp = Math.round((stashCurrencyGp + stashItemsGp) * 100) / 100;

  const memberCount = input.members.length;
  const apl = computePartyApl(input.members.map((m) => m.level));
  const travel = computeOverlandTravelPace(
    input.members.map((m) => m.speedFt),
    { terrain: input.travelTerrain, pace: input.travelPace },
  );

  const memberCards: PartyMemberCardView[] = input.members.map((m, idx) => {
    const safeMax = Math.max(1, Math.trunc(m.hp.max));
    const safeVal = Math.trunc(m.hp.value);
    const safeTemp = Math.max(0, Math.trunc(m.hp.temp));
    const pct = Math.max(0, Math.min(100, Math.round((safeVal / safeMax) * 100)));

    const metaParts: string[] = [];
    if (m.race) metaParts.push(m.race);
    if (m.classSummary) metaParts.push(m.classSummary);
    else if (m.level > 0) metaParts.push(`Level ${m.level}`);
    if (showAlignment && m.alignment) metaParts.push(m.alignment);

    const perMod = Number.isFinite(Number(m.skills.per?.mod)) ? Math.trunc(Number(m.skills.per?.mod)) : 0;
    const senMod = Number.isFinite(Number(m.skills.sen?.mod)) ? Math.trunc(Number(m.skills.sen?.mod)) : 0;
    const roleLabel = m.role ? (ROLE_LABEL_MAP.get(m.role) ?? m.role) : null;

    return {
      id: m.id,
      uuid: m.uuid,
      name: m.name,
      img: m.img,
      level: m.level,
      classSummary: m.classSummary,
      metaLine: metaParts.join(" · "),
      role: m.role,
      roleLabel,
      marchingOrder: idx + 1,
      isFirst: idx === 0,
      isLast: idx === memberCount - 1,
      hp: {
        value: safeVal,
        max: safeMax,
        temp: safeTemp,
        hasTemp: safeTemp > 0,
        pct,
        state: classifyHpState(safeVal, safeMax),
      },
      ac: Math.trunc(m.ac),
      touchAc: Math.trunc(m.touchAc),
      flatFootedAc: Math.trunc(m.flatFootedAc),
      cmd: Math.trunc(m.cmd),
      fortFormatted: formatSignedBonus(Math.trunc(m.saves.fort)),
      refFormatted: formatSignedBonus(Math.trunc(m.saves.ref)),
      willFormatted: formatSignedBonus(Math.trunc(m.saves.will)),
      perceptionFormatted: formatSignedBonus(perMod),
      senseMotiveFormatted: formatSignedBonus(senMod),
      initiativeFormatted: formatSignedBonus(Math.trunc(m.initiative)),
      speedFt: Math.max(0, Math.trunc(m.speedFt)),
      senses: m.senses,
      hasSenses: m.senses.length > 0,
      conditions: m.conditions,
      hasConditions: m.conditions.length > 0,
      wealthGp: Math.max(0, Math.round(Number(m.wealthGp || 0) * 100) / 100),
      canEdit: m.canEdit,
    };
  });

  const memberWealthTotalGp =
    Math.round(memberCards.reduce((sum, m) => sum + m.wealthGp, 0) * 100) / 100;
  const combinedPartyWealthGp = Math.round((stashTotalGp + memberWealthTotalGp) * 100) / 100;

  const scoutingSkills = buildPartySkillsMatrix(input.members, "scouting");
  const knowledgeSkills = buildPartySkillsMatrix(input.members, "knowledge");
  const languages = buildPartyLanguagesSummary(input.members);
  const senses = buildPartySensesSummary(input.members);

  const canSplitCurrency = memberCount > 0 && currencyPoolToCopper(currency) >= memberCount;

  return {
    memberCount,
    hasMembers: memberCount > 0,
    apl,
    travel,
    currency,
    stashCurrencyGp,
    stashItemsGp,
    stashTotalGp,
    memberWealthTotalGp,
    combinedPartyWealthGp,
    members: memberCards,
    scoutingSkills,
    knowledgeSkills,
    languages,
    hasLanguages: languages.length > 0,
    senses,
    hasSensesSummary: senses.length > 0,
    roles: PARTY_EXPLORATION_ROLES,
    terrains: PARTY_TRAVEL_TERRAINS,
    paces: PARTY_TRAVEL_PACES,
    viewerIsGm,
    gmNotesVisible: viewerIsGm,
    canSplitCurrency,
  };
}
