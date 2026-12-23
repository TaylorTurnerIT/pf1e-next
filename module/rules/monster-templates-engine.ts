/**
 * Pure-TS PF1e Monster Templates Engine (`module/rules/monster-templates-engine.ts`).
 *
 * Canonical catalog and deterministic evaluation of PF1e monster templates
 * (CR adjustments, HD-scaled DR/ER/SR, size steps, creature type transitions,
 * ability score deltas, natural armor deltas, special-ability flags, and
 * compatibility/non-duplication guards).
 *
 * Zero Foundry VTT globals. Zero speculative prose scraping.
 * Provenance: `original_book_verified: false` across all entries.
 */

import {
  ABILITY_KEYS,
  SIZE_KEYS,
  type AbilityKey,
  type SizeKey,
} from "../engine/types";

export type TemplateCreatureType =
  | "aberration"
  | "animal"
  | "construct"
  | "dragon"
  | "fey"
  | "humanoid"
  | "magical-beast"
  | "monstrous-humanoid"
  | "ooze"
  | "outsider"
  | "plant"
  | "undead"
  | "vermin"
  | (string & {});

export interface TemplateAbilityScores {
  readonly str: number | null;
  readonly dex: number | null;
  readonly con: number | null;
  readonly int: number | null;
  readonly wis: number | null;
  readonly cha: number | null;
}

export interface TemplateDrEntry {
  readonly value: number;
  readonly bypassLogic: "none" | "or" | "and";
  readonly bypassTraits: readonly string[];
}

export interface TemplateFlags {
  readonly smiteEvil: boolean;
  readonly smiteGood: boolean;
  readonly smiteLaw: boolean;
  readonly smiteChaos: boolean;
  readonly smiteBias: boolean;
  readonly channelResistance: number;
  readonly incorporeal: boolean;
  readonly darkvisionFt: number;
  readonly lowLightVision: boolean;
  readonly flight: boolean;
  readonly breathWeapon: boolean;
  readonly fastHealing: number;
}

export interface MonsterTemplateSpec {
  readonly id: string;
  readonly name: string;
  /** Verified `_id` from `packs/monster-templates/` when present, else `null` (never fabricated). */
  readonly packId: string | null;
  readonly simple: boolean;
  readonly isUndeadTemplate: boolean;
  readonly resultingCreatureType: TemplateCreatureType | null;
  readonly usesChaForHpAndFort: boolean;
  readonly sizeStepDelta: number;
  readonly naturalArmorDelta: number;
  readonly setsNaturalArmorToZero: boolean;
  readonly abilityDeltas: Readonly<Partial<Record<AbilityKey, number>>>;
  /** Advanced template skips Int boost when Int <= 2. */
  readonly skipIntDeltaWhenAtMostTwo: boolean;
  /** Override non-null scores explicitly (e.g. Skeleton/Zombie Wis=10, Cha=10; mindless Int=null). */
  readonly forceNullAbilities: readonly AbilityKey[];
  readonly setAbilityScores: Readonly<Partial<Record<AbilityKey, number>>>;
  /** Raise null Int to this minimum when creature gains sentience (e.g. Fey Creature Int -> 3). */
  readonly minIntFromNull: number | null;
  readonly incompatibleWith: readonly string[];
  readonly blockedBaseCreatureTypes: readonly string[];
  readonly immunities: readonly string[];
  readonly computeCrDelta: (hd: number, currentCr: number) => number;
  readonly computeDr: (hd: number) => readonly TemplateDrEntry[];
  readonly computeEr: (hd: number) => Readonly<Record<string, number>>;
  readonly computeSr: (newCr: number, hd: number) => number | null;
  readonly flags: Readonly<Partial<TemplateFlags>>;
  readonly original_book_verified: false;
}

export const PF1_CR_FRACTION_LADDER: readonly number[] = Object.freeze([
  0.125, // 1/8
  1 / 6, // 1/6
  0.25, // 1/4
  1 / 3, // 1/3
  0.5, // 1/2
  1,
]);

function findFractionLadderIndex(cr: number): number {
  let bestIdx = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < PF1_CR_FRACTION_LADDER.length; i += 1) {
    const diff = Math.abs(cr - PF1_CR_FRACTION_LADDER[i]!);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestDiff <= 0.02 ? bestIdx : -1;
}

/**
 * Adjust a PF1e CR across the fractional ladder (`1/8 -> 1/6 -> 1/4 -> 1/3 -> 1/2 -> 1 -> 2 -> ...`),
 * clamped at minimum `1/8` (`0.125`).
 */
export function adjustChallengeRating(baseCr: number, delta: number): number {
  const safeBase = Number.isFinite(baseCr) && baseCr > 0 ? Math.max(0.125, baseCr) : 0.125;
  const steps = Math.trunc(Number.isFinite(delta) ? delta : 0);
  if (steps === 0) {
    const fracIdx = findFractionLadderIndex(safeBase);
    return fracIdx >= 0 ? PF1_CR_FRACTION_LADDER[fracIdx]! : safeBase;
  }

  // Convert CR to a unified integer index where 0=1/8, 1=1/6, 2=1/4, 3=1/3, 4=1/2, 5=1, 6=2, ...
  let unifiedIdx: number;
  if (safeBase >= 1) {
    unifiedIdx = 5 + Math.round(safeBase - 1);
  } else {
    const fracIdx = findFractionLadderIndex(safeBase);
    if (fracIdx >= 0) {
      unifiedIdx = fracIdx;
    } else {
      // Snap arbitrary positive fraction below 1 to nearest ladder slot
      unifiedIdx = 0;
      for (let i = 0; i < PF1_CR_FRACTION_LADDER.length; i += 1) {
        if (safeBase >= PF1_CR_FRACTION_LADDER[i]!) unifiedIdx = i;
      }
    }
  }

  const nextIdx = Math.max(0, unifiedIdx + steps);
  if (nextIdx < PF1_CR_FRACTION_LADDER.length) {
    return PF1_CR_FRACTION_LADDER[nextIdx]!;
  }
  return 1 + (nextIdx - 5);
}

/**
 * Step a PF1e `SizeKey` clamped strictly to `["fine" .. "col"]`.
 */
export function stepTemplateSize(baseSize: SizeKey, delta: number): SizeKey {
  const idx = SIZE_KEYS.indexOf(baseSize);
  const start = idx >= 0 ? idx : SIZE_KEYS.indexOf("med");
  const next = Math.min(SIZE_KEYS.length - 1, Math.max(0, start + Math.trunc(delta)));
  return SIZE_KEYS[next]!;
}

/** Simple planar template DR helper: 0 (1-4 HD), 5 (5-10 HD), 10 (11+ HD). */
function simplePlanarDr(hd: number, trait: string): readonly TemplateDrEntry[] {
  if (hd >= 11) {
    return [{ value: 10, bypassLogic: "or", bypassTraits: [trait] }];
  }
  if (hd >= 5) {
    return [{ value: 5, bypassLogic: "or", bypassTraits: [trait] }];
  }
  return [];
}

/** Simple planar template ER helper: 5 (1-4 HD), 10 (5-10 HD), 15 (11+ HD). */
function simplePlanarEr(hd: number, energyTypes: readonly string[]): Readonly<Record<string, number>> {
  const value = hd >= 11 ? 15 : hd >= 5 ? 10 : 5;
  const out: Record<string, number> = {};
  for (const e of energyTypes) out[e] = value;
  return out;
}

/** Half-Celestial / Half-Fiend CR scaling: +1 (<=4 HD), +2 (5-10 HD), +3 (11+ HD). */
function halfOutsiderCrDelta(hd: number): number {
  if (hd >= 11) return 3;
  if (hd >= 5) return 2;
  return 1;
}

/** Half-Celestial / Half-Fiend DR scaling: 5/magic (<=11 HD), 10/magic (12+ HD). */
function halfOutsiderDr(hd: number): readonly TemplateDrEntry[] {
  return [{ value: hd >= 12 ? 10 : 5, bypassLogic: "or", bypassTraits: ["magic"] }];
}

function makeTemplate(
  spec: Omit<
    MonsterTemplateSpec,
    | "simple"
    | "isUndeadTemplate"
    | "resultingCreatureType"
    | "usesChaForHpAndFort"
    | "sizeStepDelta"
    | "naturalArmorDelta"
    | "setsNaturalArmorToZero"
    | "abilityDeltas"
    | "skipIntDeltaWhenAtMostTwo"
    | "forceNullAbilities"
    | "setAbilityScores"
    | "minIntFromNull"
    | "incompatibleWith"
    | "blockedBaseCreatureTypes"
    | "immunities"
    | "computeDr"
    | "computeEr"
    | "computeSr"
    | "flags"
    | "original_book_verified"
  >
    & Partial<Omit<MonsterTemplateSpec, "id" | "name" | "packId" | "computeCrDelta" | "original_book_verified">>,
): MonsterTemplateSpec {
  return Object.freeze({
    simple: false,
    isUndeadTemplate: false,
    resultingCreatureType: null,
    usesChaForHpAndFort: false,
    sizeStepDelta: 0,
    naturalArmorDelta: 0,
    setsNaturalArmorToZero: false,
    abilityDeltas: {},
    skipIntDeltaWhenAtMostTwo: false,
    forceNullAbilities: [],
    setAbilityScores: {},
    minIntFromNull: null,
    incompatibleWith: [],
    blockedBaseCreatureTypes: [],
    immunities: [],
    computeDr: () => [],
    computeEr: () => ({}),
    computeSr: () => null,
    flags: {},
    ...spec,
    original_book_verified: false as const,
  });
}

const UNDEAD_TEMPLATE_IDS = ["skeleton", "zombie", "vampire", "lich", "ghost"] as const;

/**
 * Canonical catalog of 20 iconic PF1e monster templates.
 * Verified `packId` values map directly to `packs/monster-templates/*.yaml`.
 */
export const MONSTER_TEMPLATES: Readonly<Record<string, MonsterTemplateSpec>> = Object.freeze({
  advanced: makeTemplate({
    id: "advanced",
    name: "Advanced",
    packId: "68lE3FXyBY9P6I7o", // Advanced (Rebuild); Quick is 0EZPEkeiIiU2ZkBh
    simple: true,
    naturalArmorDelta: 2,
    abilityDeltas: { str: 4, dex: 4, con: 4, int: 4, wis: 4, cha: 4 },
    skipIntDeltaWhenAtMostTwo: true,
    computeCrDelta: () => 1,
  }),

  young: makeTemplate({
    id: "young",
    name: "Young",
    packId: "OSt0Qkjh4F8O4ymC", // Young (Rebuild); Quick is 44qA5JCwx2Cii3hx
    simple: true,
    sizeStepDelta: -1,
    naturalArmorDelta: -2,
    abilityDeltas: { str: -4, dex: 4, con: -4 },
    incompatibleWith: ["giant"],
    computeCrDelta: () => -1,
  }),

  giant: makeTemplate({
    id: "giant",
    name: "Giant",
    packId: "Q2RyiEsoCOuqwKO4", // Giant (Rebuild); Quick is bBZEesM8WLIGPhKw
    simple: true,
    sizeStepDelta: 1,
    naturalArmorDelta: 3,
    abilityDeltas: { str: 4, dex: -2, con: 4 },
    incompatibleWith: ["young"],
    computeCrDelta: () => 1,
  }),

  celestial: makeTemplate({
    id: "celestial",
    name: "Celestial",
    packId: "8kHcvgFNoGObDhQ8",
    simple: true,
    incompatibleWith: ["fiendish"],
    computeCrDelta: (hd) => (hd >= 5 ? 1 : 0),
    computeDr: (hd) => simplePlanarDr(hd, "evil"),
    computeEr: (hd) => simplePlanarEr(hd, ["acid", "cold", "electricity"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 5),
    flags: { smiteEvil: true, darkvisionFt: 60 },
  }),

  fiendish: makeTemplate({
    id: "fiendish",
    name: "Fiendish",
    packId: "kDaBd3zlTauG2f9n",
    simple: true,
    incompatibleWith: ["celestial"],
    computeCrDelta: (hd) => (hd >= 5 ? 1 : 0),
    computeDr: (hd) => simplePlanarDr(hd, "good"),
    computeEr: (hd) => simplePlanarEr(hd, ["cold", "fire"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 5),
    flags: { smiteGood: true, darkvisionFt: 60 },
  }),

  entropic: makeTemplate({
    id: "entropic",
    name: "Entropic",
    packId: "pF1B9lqYMsFF7mie",
    simple: true,
    incompatibleWith: ["resolute"],
    computeCrDelta: (hd) => (hd >= 5 ? 1 : 0),
    computeDr: (hd) => simplePlanarDr(hd, "lawful"),
    computeEr: (hd) => simplePlanarEr(hd, ["acid", "fire"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 5),
    flags: { smiteLaw: true, darkvisionFt: 60 },
  }),

  resolute: makeTemplate({
    id: "resolute",
    name: "Resolute",
    packId: "cNJjgY50ypSjk2zk",
    simple: true,
    incompatibleWith: ["entropic"],
    computeCrDelta: (hd) => (hd >= 5 ? 1 : 0),
    computeDr: (hd) => simplePlanarDr(hd, "chaotic"),
    computeEr: (hd) => simplePlanarEr(hd, ["acid", "cold", "fire"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 5),
    flags: { smiteChaos: true, darkvisionFt: 60 },
  }),

  counterpoised: makeTemplate({
    id: "counterpoised",
    name: "Counterpoised",
    packId: "M8xes1clRb7IzKfE",
    simple: true,
    computeCrDelta: (hd) => (hd >= 5 ? 1 : 0),
    computeDr: (hd) => simplePlanarDr(hd, "adamantine"),
    computeEr: (hd) => simplePlanarEr(hd, ["cold", "electricity", "fire"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 5),
    flags: { smiteBias: true, darkvisionFt: 60 },
  }),

  skeleton: makeTemplate({
    id: "skeleton",
    name: "Skeleton",
    packId: "pnAOF0zWjd0rrYzC",
    isUndeadTemplate: true,
    resultingCreatureType: "undead",
    usesChaForHpAndFort: true,
    abilityDeltas: { dex: 2 },
    forceNullAbilities: ["con", "int"],
    setAbilityScores: { wis: 10, cha: 10 },
    incompatibleWith: UNDEAD_TEMPLATE_IDS.filter((t) => t !== "skeleton"),
    blockedBaseCreatureTypes: ["undead", "construct"],
    immunities: ["cold", "undead-traits"],
    computeCrDelta: () => 0,
    computeDr: () => [{ value: 5, bypassLogic: "or", bypassTraits: ["bludgeoning"] }],
    flags: { darkvisionFt: 60 },
  }),

  zombie: makeTemplate({
    id: "zombie",
    name: "Zombie",
    packId: "nLoeB640GSsAUWYm",
    isUndeadTemplate: true,
    resultingCreatureType: "undead",
    usesChaForHpAndFort: true,
    abilityDeltas: { str: 2, dex: -2 },
    forceNullAbilities: ["con", "int"],
    setAbilityScores: { wis: 10, cha: 10 },
    incompatibleWith: UNDEAD_TEMPLATE_IDS.filter((t) => t !== "zombie"),
    blockedBaseCreatureTypes: ["undead", "construct"],
    immunities: ["undead-traits"],
    computeCrDelta: () => 0,
    computeDr: () => [{ value: 5, bypassLogic: "or", bypassTraits: ["slashing"] }],
    flags: { darkvisionFt: 60 },
  }),

  vampire: makeTemplate({
    id: "vampire",
    name: "Vampire",
    packId: "FFZV078TgqxA5GvX",
    isUndeadTemplate: true,
    resultingCreatureType: "undead",
    usesChaForHpAndFort: true,
    naturalArmorDelta: 6,
    abilityDeltas: { str: 6, dex: 4, int: 2, wis: 2, cha: 4 },
    forceNullAbilities: ["con"],
    incompatibleWith: UNDEAD_TEMPLATE_IDS.filter((t) => t !== "vampire"),
    blockedBaseCreatureTypes: ["undead", "construct"],
    immunities: ["undead-traits"],
    computeCrDelta: () => 2,
    computeDr: () => [{ value: 10, bypassLogic: "and", bypassTraits: ["alchemicalSilver", "magic"] }],
    computeEr: () => ({ cold: 10, electricity: 10 }),
    flags: { channelResistance: 4, fastHealing: 5, darkvisionFt: 60 },
  }),

  lich: makeTemplate({
    id: "lich",
    name: "Lich",
    packId: "honQfTrmEEvFQ3hp",
    isUndeadTemplate: true,
    resultingCreatureType: "undead",
    usesChaForHpAndFort: true,
    naturalArmorDelta: 5,
    abilityDeltas: { int: 2, wis: 2, cha: 2 },
    forceNullAbilities: ["con"],
    incompatibleWith: UNDEAD_TEMPLATE_IDS.filter((t) => t !== "lich"),
    blockedBaseCreatureTypes: ["undead", "construct"],
    immunities: ["cold", "electricity", "undead-traits"],
    computeCrDelta: () => 2,
    computeDr: () => [{ value: 15, bypassLogic: "and", bypassTraits: ["bludgeoning", "magic"] }],
    flags: { channelResistance: 4, darkvisionFt: 60 },
  }),

  ghost: makeTemplate({
    id: "ghost",
    name: "Ghost",
    packId: "718KMxAaTejfY2co",
    isUndeadTemplate: true,
    resultingCreatureType: "undead",
    usesChaForHpAndFort: true,
    setsNaturalArmorToZero: true,
    abilityDeltas: { cha: 4 },
    forceNullAbilities: ["con"],
    incompatibleWith: UNDEAD_TEMPLATE_IDS.filter((t) => t !== "ghost"),
    blockedBaseCreatureTypes: ["undead", "construct"],
    immunities: ["undead-traits"],
    computeCrDelta: () => 2,
    flags: { channelResistance: 4, incorporeal: true, flight: true, darkvisionFt: 60 },
  }),

  "half-dragon": makeTemplate({
    id: "half-dragon",
    name: "Half-Dragon",
    packId: "gaTNMYfwYbFcqtEA",
    resultingCreatureType: "dragon",
    blockedBaseCreatureTypes: ["undead", "construct"],
    naturalArmorDelta: 4,
    abilityDeltas: { str: 8, con: 6, int: 2, cha: 2 },
    immunities: ["sleep", "paralysis"],
    computeCrDelta: () => 2,
    flags: { breathWeapon: true, flight: true, darkvisionFt: 60, lowLightVision: true },
  }),

  "half-fiend": makeTemplate({
    id: "half-fiend",
    name: "Half-Fiend",
    packId: "34W9MgjhRXCWiKmO",
    resultingCreatureType: "outsider",
    blockedBaseCreatureTypes: ["undead", "construct"],
    naturalArmorDelta: 1,
    abilityDeltas: { str: 4, dex: 4, con: 4, int: 2, wis: 2, cha: 2 },
    incompatibleWith: ["half-celestial"],
    immunities: ["poison"],
    computeCrDelta: (hd) => halfOutsiderCrDelta(hd),
    computeDr: (hd) => halfOutsiderDr(hd),
    computeEr: () => ({ acid: 10, cold: 10, electricity: 10, fire: 10 }),
    computeSr: (newCr) => Math.min(35, Math.max(0, Math.floor(newCr) + 11)),
    flags: { smiteGood: true, flight: true, darkvisionFt: 60 },
  }),

  "half-celestial": makeTemplate({
    id: "half-celestial",
    name: "Half-Celestial",
    packId: "j7IZqYzTZKa8xmSb",
    resultingCreatureType: "outsider",
    blockedBaseCreatureTypes: ["undead", "construct"],
    naturalArmorDelta: 1,
    abilityDeltas: { str: 4, dex: 4, con: 4, int: 2, wis: 2, cha: 2 },
    incompatibleWith: ["half-fiend"],
    immunities: ["disease"],
    computeCrDelta: (hd) => halfOutsiderCrDelta(hd),
    computeDr: (hd) => halfOutsiderDr(hd),
    computeEr: () => ({ acid: 10, cold: 10, electricity: 10 }),
    computeSr: (newCr) => Math.min(35, Math.max(0, Math.floor(newCr) + 11)),
    flags: { smiteEvil: true, flight: true, darkvisionFt: 60 },
  }),

  "fey-creature": makeTemplate({
    id: "fey-creature",
    name: "Fey Creature",
    packId: "aTUEmCxUcbdAqgRO",
    resultingCreatureType: "fey",
    naturalArmorDelta: -1,
    abilityDeltas: { str: -2, dex: 4, int: 2, cha: 2 },
    minIntFromNull: 3,
    blockedBaseCreatureTypes: ["undead", "construct"],
    computeCrDelta: (hd) => (hd >= 10 ? 2 : 1),
    computeDr: (hd) => [{ value: hd >= 12 ? 10 : 5, bypassLogic: "or", bypassTraits: ["coldIron"] }],
    computeEr: () => ({ cold: 10, electricity: 10 }),
    flags: { flight: true, lowLightVision: true },
  }),

  "shadow-creature": makeTemplate({
    id: "shadow-creature",
    name: "Shadow Creature",
    packId: "yvYkW2QIxFIvStcu",
    computeCrDelta: () => 1,
    computeDr: (hd) => simplePlanarDr(hd, "magic"),
    computeEr: (hd) => simplePlanarEr(hd, ["cold", "electricity"]),
    computeSr: (newCr) => Math.max(0, Math.floor(newCr) + 6),
    flags: { darkvisionFt: 60, lowLightVision: true },
  }),

  clockwork: makeTemplate({
    id: "clockwork",
    name: "Clockwork",
    packId: null, // Not in packs/monster-templates/; pure-engine canonical entry
    resultingCreatureType: "construct",
    naturalArmorDelta: 2,
    abilityDeltas: { dex: 2 },
    forceNullAbilities: ["con"],
    incompatibleWith: [...UNDEAD_TEMPLATE_IDS],
    blockedBaseCreatureTypes: ["undead"],
    immunities: ["construct-traits"],
    computeCrDelta: () => 0,
    flags: { darkvisionFt: 60, lowLightVision: true },
  }),

  mighty: makeTemplate({
    id: "mighty",
    name: "Mighty",
    packId: null, // Not in packs/monster-templates/; pure-engine canonical entry
    simple: true,
    naturalArmorDelta: 4,
    abilityDeltas: { str: 6, dex: 6, con: 6 },
    computeCrDelta: () => 5,
    computeDr: () => [{ value: 10, bypassLogic: "or", bypassTraits: ["epic"] }],
    flags: { darkvisionFt: 60 },
  }),
});

export const MONSTER_TEMPLATE_IDS: readonly string[] = Object.freeze(Object.keys(MONSTER_TEMPLATES));

const TEMPLATE_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  advanced: "advanced",
  young: "young",
  giant: "giant",
  celestial: "celestial",
  fiendish: "fiendish",
  entropic: "entropic",
  resolute: "resolute",
  counterpoised: "counterpoised",
  skeleton: "skeleton",
  zombie: "zombie",
  vampire: "vampire",
  lich: "lich",
  ghost: "ghost",
  "half-dragon": "half-dragon",
  halfdragon: "half-dragon",
  "half-fiend": "half-fiend",
  halffiend: "half-fiend",
  "half-celestial": "half-celestial",
  halfcelestial: "half-celestial",
  "fey-creature": "fey-creature",
  feycreature: "fey-creature",
  fey: "fey-creature",
  "shadow-creature": "shadow-creature",
  shadowcreature: "shadow-creature",
  clockwork: "clockwork",
  mighty: "mighty",
});

/**
 * Normalize a raw template string to its canonical `MONSTER_TEMPLATES` ID.
 * Handles spaces, hyphens, underscores, camelCase, and `(Quick)` / `(Rebuild)` variants.
 * Fails closed to `null` on unknown or invalid input.
 */
export function normalizeTemplateId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip parenthetical or suffixed (Quick) / (Rebuild) markers
  cleaned = cleaned
    .replace(/\s*\(\s*(?:quick|rebuild)\s*\)\s*$/i, "")
    .replace(/[\s_-]+(?:quick|rebuild)\s*$/i, "")
    .trim();
  if (!cleaned) return null;

  // Split camelCase boundaries, then collapse whitespace/underscores/hyphens to "-"
  const kebab = cleaned
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return TEMPLATE_ALIAS_MAP[kebab] ?? null;
}

function normalizeCreatureType(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function drSignature(entry: TemplateDrEntry): string {
  return `${entry.bypassLogic}:${[...entry.bypassTraits].map((t) => t.toLowerCase()).sort().join(",")}`;
}

export interface EvaluateTemplateApplicationInput {
  readonly baseCr: number;
  readonly baseHd: number;
  readonly baseSize: SizeKey;
  readonly baseCreatureType: TemplateCreatureType;
  readonly baseAbilities: Readonly<Partial<TemplateAbilityScores>>;
  readonly templateIds: readonly string[];
}

export interface EvaluateTemplateApplicationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly appliedTemplateIds: readonly string[];
  readonly baseCr: number;
  readonly newCr: number;
  readonly crDeltaSteps: number;
  readonly baseSize: SizeKey;
  readonly newSize: SizeKey;
  readonly sizeStepDelta: number;
  readonly baseCreatureType: string;
  readonly newCreatureType: string;
  readonly usesChaForHpAndFort: boolean;
  readonly abilityScores: TemplateAbilityScores;
  readonly abilityDeltas: Readonly<Record<AbilityKey, number>>;
  readonly naturalArmorDelta: number;
  readonly setsNaturalArmorToZero: boolean;
  readonly dr: readonly TemplateDrEntry[];
  readonly energyResistance: Readonly<Record<string, number>>;
  readonly spellResistance: number | null;
  readonly immunities: readonly string[];
  readonly flags: TemplateFlags;
  readonly original_book_verified: false;
}

const DEFAULT_FLAGS: TemplateFlags = Object.freeze({
  smiteEvil: false,
  smiteGood: false,
  smiteLaw: false,
  smiteChaos: false,
  smiteBias: false,
  channelResistance: 0,
  incorporeal: false,
  darkvisionFt: 0,
  lowLightVision: false,
  flight: false,
  breathWeapon: false,
  fastHealing: 0,
});

function buildFailureResult(
  input: EvaluateTemplateApplicationInput,
  errors: readonly string[],
): EvaluateTemplateApplicationResult {
  const normalizedBaseType = normalizeCreatureType(input.baseCreatureType);
  const scores: TemplateAbilityScores = {
    str: input.baseAbilities.str ?? 10,
    dex: input.baseAbilities.dex ?? 10,
    con: input.baseAbilities.con === undefined ? 10 : input.baseAbilities.con,
    int: input.baseAbilities.int === undefined ? 10 : input.baseAbilities.int,
    wis: input.baseAbilities.wis ?? 10,
    cha: input.baseAbilities.cha ?? 10,
  };
  return Object.freeze({
    ok: false,
    errors: Object.freeze([...errors]),
    appliedTemplateIds: Object.freeze([]),
    baseCr: input.baseCr,
    newCr: input.baseCr,
    crDeltaSteps: 0,
    baseSize: input.baseSize,
    newSize: input.baseSize,
    sizeStepDelta: 0,
    baseCreatureType: normalizedBaseType,
    newCreatureType: normalizedBaseType,
    usesChaForHpAndFort: normalizedBaseType === "undead",
    abilityScores: Object.freeze(scores),
    abilityDeltas: Object.freeze({ str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }),
    naturalArmorDelta: 0,
    setsNaturalArmorToZero: false,
    dr: Object.freeze([]),
    energyResistance: Object.freeze({}),
    spellResistance: null,
    immunities: Object.freeze([]),
    flags: DEFAULT_FLAGS,
    original_book_verified: false as const,
  });
}

/**
 * Evaluate applying one or more PF1e monster templates deterministically.
 * Enforces unknown-template rejection, duplicate rejection, creature-type
 * compatibility, mutual-exclusivity pairs, and PF1e non-stacking for DR/ER/SR.
 */
export function evaluateTemplateApplication(
  input: EvaluateTemplateApplicationInput,
): EvaluateTemplateApplicationResult {
  const errors: string[] = [];
  const normalizedBaseType = normalizeCreatureType(input.baseCreatureType);
  const hd = Number.isFinite(input.baseHd) ? Math.max(1, Math.floor(input.baseHd)) : 1;

  const resolvedIds: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < input.templateIds.length; i += 1) {
    const rawId = input.templateIds[i];
    const norm = normalizeTemplateId(rawId);
    if (norm === null) {
      errors.push(`Unknown monster template "${String(rawId)}"`);
      continue;
    }
    if (seen.has(norm)) {
      errors.push(`Duplicate monster template "${norm}" cannot be applied more than once`);
      continue;
    }
    seen.add(norm);
    resolvedIds.push(norm);
  }

  // Compatibility checks across resolved templates
  for (let i = 0; i < resolvedIds.length; i += 1) {
    const tpl = MONSTER_TEMPLATES[resolvedIds[i]!]!;
    if (tpl.blockedBaseCreatureTypes.includes(normalizedBaseType)) {
      errors.push(`Template "${tpl.id}" cannot be applied to creature type "${normalizedBaseType}"`);
    }
    for (let j = i + 1; j < resolvedIds.length; j += 1) {
      const other = MONSTER_TEMPLATES[resolvedIds[j]!]!;
      if (tpl.incompatibleWith.includes(other.id) || other.incompatibleWith.includes(tpl.id)) {
        errors.push(`Templates "${tpl.id}" and "${other.id}" are mutually exclusive`);
      }
    }
  }

  if (errors.length > 0) {
    return buildFailureResult(input, errors);
  }

  const startScores: Record<AbilityKey, number | null> = {
    str: input.baseAbilities.str === undefined ? 10 : input.baseAbilities.str,
    dex: input.baseAbilities.dex === undefined ? 10 : input.baseAbilities.dex,
    con: input.baseAbilities.con === undefined ? 10 : input.baseAbilities.con,
    int: input.baseAbilities.int === undefined ? 10 : input.baseAbilities.int,
    wis: input.baseAbilities.wis === undefined ? 10 : input.baseAbilities.wis,
    cha: input.baseAbilities.cha === undefined ? 10 : input.baseAbilities.cha,
  };
  const currentScores: Record<AbilityKey, number | null> = { ...startScores };
  const netDeltas: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };

  let crDeltaSteps = 0;
  let runningCr = input.baseCr;
  let sizeStepDelta = 0;
  let naturalArmorDelta = 0;
  let setsNaturalArmorToZero = false;
  let newCreatureType = normalizedBaseType;
  let usesChaForHpAndFort = normalizedBaseType === "undead";

  const drBySig = new Map<string, TemplateDrEntry>();
  const erByType: Record<string, number> = {};
  const immunities = new Set<string>();
  const flags: { -readonly [K in keyof TemplateFlags]: TemplateFlags[K] } = { ...DEFAULT_FLAGS };

  // First pass: CR steps, size, type, abilities, NA, DR, ER, immunities, flags
  for (const id of resolvedIds) {
    const tpl = MONSTER_TEMPLATES[id]!;
    const step = tpl.computeCrDelta(hd, runningCr);
    crDeltaSteps += step;
    runningCr = adjustChallengeRating(input.baseCr, crDeltaSteps);
    sizeStepDelta += tpl.sizeStepDelta;
    if (tpl.setsNaturalArmorToZero) {
      setsNaturalArmorToZero = true;
    } else {
      naturalArmorDelta += tpl.naturalArmorDelta;
    }
    if (tpl.resultingCreatureType !== null) {
      newCreatureType = tpl.resultingCreatureType;
    }
    if (tpl.usesChaForHpAndFort) {
      usesChaForHpAndFort = true;
    }

    // Apply ability deltas first
    for (const abl of ABILITY_KEYS) {
      const delta = tpl.abilityDeltas[abl];
      if (delta === undefined || delta === 0) continue;
      if (abl === "int" && tpl.skipIntDeltaWhenAtMostTwo && currentScores.int !== null && currentScores.int <= 2) {
        continue;
      }
      if (currentScores[abl] === null) continue;
      currentScores[abl] = Math.max(1, currentScores[abl]! + delta);
    }

    // Apply minimum Int from null (e.g. Fey Creature raising mindless Int to 3)
    if (tpl.minIntFromNull !== null && currentScores.int === null) {
      currentScores.int = tpl.minIntFromNull;
    }

    // Apply explicit ability overrides (e.g. Skeleton/Zombie Wis=10, Cha=10)
    for (const [k, val] of Object.entries(tpl.setAbilityScores) as [AbilityKey, number][]) {
      currentScores[k] = val;
    }

    // Apply forced null abilities (e.g. Undead/Construct Con=null, Mindless Int=null)
    for (const abl of tpl.forceNullAbilities) {
      currentScores[abl] = null;
    }

    // Non-stacking DR: take max per (bypassLogic, sortedBypassTraits)
    for (const dr of tpl.computeDr(hd)) {
      if (dr.value <= 0) continue;
      const sig = drSignature(dr);
      const prev = drBySig.get(sig);
      if (!prev || dr.value > prev.value) {
        drBySig.set(sig, {
          value: dr.value,
          bypassLogic: dr.bypassLogic,
          bypassTraits: Object.freeze([...dr.bypassTraits].sort()),
        });
      }
    }

    // Non-stacking ER: take max per energy type
    for (const [energy, val] of Object.entries(tpl.computeEr(hd))) {
      const key = energy.toLowerCase();
      if (val > 0) {
        erByType[key] = Math.max(erByType[key] ?? 0, val);
      }
    }

    for (const imm of tpl.immunities) immunities.add(imm);

    if (tpl.flags.smiteEvil) flags.smiteEvil = true;
    if (tpl.flags.smiteGood) flags.smiteGood = true;
    if (tpl.flags.smiteLaw) flags.smiteLaw = true;
    if (tpl.flags.smiteChaos) flags.smiteChaos = true;
    if (tpl.flags.smiteBias) flags.smiteBias = true;
    if (tpl.flags.incorporeal) flags.incorporeal = true;
    if (tpl.flags.lowLightVision) flags.lowLightVision = true;
    if (tpl.flags.flight) flags.flight = true;
    if (tpl.flags.breathWeapon) flags.breathWeapon = true;
    if (typeof tpl.flags.channelResistance === "number") {
      flags.channelResistance = Math.max(flags.channelResistance, tpl.flags.channelResistance);
    }
    if (typeof tpl.flags.darkvisionFt === "number") {
      flags.darkvisionFt = Math.max(flags.darkvisionFt, tpl.flags.darkvisionFt);
    }
    if (typeof tpl.flags.fastHealing === "number") {
      flags.fastHealing = Math.max(flags.fastHealing, tpl.flags.fastHealing);
    }
  }

  // Finalize natural armor if incorporeal / Ghost clears it
  if (setsNaturalArmorToZero) {
    naturalArmorDelta = 0;
  }

  const newCr = adjustChallengeRating(input.baseCr, crDeltaSteps);
  const newSize = stepTemplateSize(input.baseSize, sizeStepDelta);

  // Second pass: compute SR from FINAL `newCr` (non-stacking max)
  let spellResistance: number | null = null;
  for (const id of resolvedIds) {
    const sr = MONSTER_TEMPLATES[id]!.computeSr(newCr, hd);
    if (sr !== null && sr > 0) {
      spellResistance = spellResistance === null ? sr : Math.max(spellResistance, sr);
    }
  }

  for (const abl of ABILITY_KEYS) {
    const start = startScores[abl];
    const end = currentScores[abl];
    netDeltas[abl] = start !== null && end !== null ? end - start : 0;
  }

  return Object.freeze({
    ok: true,
    errors: Object.freeze([]),
    appliedTemplateIds: Object.freeze(resolvedIds),
    baseCr: input.baseCr,
    newCr,
    crDeltaSteps,
    baseSize: input.baseSize,
    newSize,
    sizeStepDelta,
    baseCreatureType: normalizedBaseType,
    newCreatureType,
    usesChaForHpAndFort,
    abilityScores: Object.freeze(currentScores),
    abilityDeltas: Object.freeze(netDeltas),
    naturalArmorDelta,
    setsNaturalArmorToZero,
    dr: Object.freeze([...drBySig.values()]),
    energyResistance: Object.freeze(erByType),
    spellResistance,
    immunities: Object.freeze([...immunities].sort()),
    flags: Object.freeze(flags),
    original_book_verified: false as const,
  });
}
