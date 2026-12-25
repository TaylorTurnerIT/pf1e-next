/**
 * Pure-TypeScript Party-Aware GM Encounter Balance Tuner (`module/combat-next/encounter-tuner.ts`).
 *
 * Ports and refines `pf1_sys/gm_encounter_tuner.py` for live Foundry VTT parties and encounters.
 * Zero Foundry VTT globals — executes headlessly in Vitest with deterministic seeded simulation.
 *
 * Capabilities:
 * - Evaluates any live Party (PCs with HP, AC/Touch/FF, Saves, DPR, Spell DC, Perception, Init)
 *   against any Encounter (NPCs with CR, HP, AC, Saves, attack/damage, special save DCs, DR/SR/Immunities).
 * - Computes Win Probability, TPK Risk %, PC Down Risk %, Expected Rounds, HP Attrition %,
 *   Party Weak-Save Vulnerabilities (exact PF1e d20 nat 1/nat 20 math), 5-tier Difficulty Verdict
 *   (`CAKEWALK | EASY | BALANCED | HARD | LETHAL_TPK_RISK`), Spotlight Gini (flagging when 1
 *   carry drives >50% of party output), and Minimal Monster Tweak Suggestions verified by
 *   live re-simulation.
 * - Preserves honest provenance (`original_book_verified: false`) on every output.
 */

import {
  TABLE_1_1_BY_CR,
  d20FailProbSave,
  d20HitProbEnemy,
  getEmpiricalCRBenchmark,
  type BenchpressingRole,
} from "../engine/benchpressing-advisor";
import { computeEffectiveBypassTraits, normalizeDamageTrait } from "../engine/resistance-dr";
import { DEFAULT_PROVENANCE, type AbilityKey, type SaveKey, type SizeKey } from "../engine/types";
import {
  evaluateTemplateApplication,
  normalizeTemplateId,
  type TemplateAbilityScores,
  type TemplateCreatureType,
} from "../rules/monster-templates-engine";

/* -------------------------------------------------------------------------- */
/*  Canonical Constants & PF1e CRB Tables                                     */
/* -------------------------------------------------------------------------- */

export const ENCOUNTER_DIFFICULTY_VERDICTS = [
  "CAKEWALK",
  "EASY",
  "BALANCED",
  "HARD",
  "LETHAL_TPK_RISK",
] as const;

export type EncounterDifficultyVerdict = (typeof ENCOUNTER_DIFFICULTY_VERDICTS)[number];

export type TargetDifficultyBand = "EASY" | "BALANCED" | "HARD";

export interface EncounterTargetZone {
  readonly winProbMin: number;
  readonly winProbMax: number;
  readonly tpkRiskMaxPct: number;
  readonly pcDownRiskMaxPct: number;
  readonly meanHpAttritionMinPct: number;
  readonly meanHpAttritionMaxPct: number;
  readonly expectedRoundsMin: number;
  readonly expectedRoundsMax: number;
  readonly spotlightGiniMax: number;
}

/**
 * Default "Tense & Fair" GM balance envelope matching `GMTargetZone` in `gm_encounter_tuner.py`.
 */
export const DEFAULT_TARGET_ZONE: Readonly<EncounterTargetZone> = Object.freeze({
  winProbMin: 0.75,
  winProbMax: 0.96,
  tpkRiskMaxPct: 15,
  pcDownRiskMaxPct: 55,
  meanHpAttritionMinPct: 20,
  meanHpAttritionMaxPct: 65,
  expectedRoundsMin: 2.0,
  expectedRoundsMax: 6.5,
  spotlightGiniMax: 0.35,
});

export const TARGET_ZONES_BY_BAND: Readonly<Record<TargetDifficultyBand, EncounterTargetZone>> =
  Object.freeze({
    EASY: Object.freeze({
      winProbMin: 0.92,
      winProbMax: 0.99,
      tpkRiskMaxPct: 3,
      pcDownRiskMaxPct: 20,
      meanHpAttritionMinPct: 12,
      meanHpAttritionMaxPct: 32,
      expectedRoundsMin: 1.5,
      expectedRoundsMax: 4.5,
      spotlightGiniMax: 0.35,
    }),
    BALANCED: DEFAULT_TARGET_ZONE,
    HARD: Object.freeze({
      winProbMin: 0.65,
      winProbMax: 0.88,
      tpkRiskMaxPct: 22,
      pcDownRiskMaxPct: 75,
      meanHpAttritionMinPct: 40,
      meanHpAttritionMaxPct: 78,
      expectedRoundsMin: 2.5,
      expectedRoundsMax: 8.0,
      spotlightGiniMax: 0.35,
    }),
  });

/** Standard PF1e CR -> XP table (CRB p. 397; original_book_verified: false). */
const PF1_XP_BY_CR: readonly (readonly [number, number])[] = Object.freeze([
  [0.125, 50],
  [0.167, 65],
  [0.25, 100],
  [0.333, 135],
  [0.5, 200],
  [1, 400],
  [2, 600],
  [3, 800],
  [4, 1200],
  [5, 1600],
  [6, 2400],
  [7, 3200],
  [8, 4800],
  [9, 6400],
  [10, 9600],
  [11, 12800],
  [12, 19200],
  [13, 25600],
  [14, 38400],
  [15, 51200],
  [16, 76800],
  [17, 102400],
  [18, 153600],
  [19, 204800],
  [20, 307200],
  [21, 409600],
  [22, 614400],
  [23, 819200],
  [24, 1228800],
  [25, 1638400],
]);

const SAVE_LABELS: Readonly<Record<SaveKey, string>> = Object.freeze({
  fort: "Fort",
  ref: "Ref",
  will: "Will",
});

/* -------------------------------------------------------------------------- */
/*  Public Input & Output Types                                               */
/* -------------------------------------------------------------------------- */

export interface PartyMemberSaves {
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
}

export interface PartyMemberProfile {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly role?: BenchpressingRole;
  /** Current effective HP entering the encounter. */
  readonly hp: number;
  /** Maximum HP (defaults to `hp`). */
  readonly maxHp?: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly saves: PartyMemberSaves;
  /** Expected damage per round vs level-appropriate Bestiary AC. */
  readonly dpr: number;
  /** Optional primary attack bonus used to adjust hit rate vs actual encounter AC. */
  readonly attackBonus?: number;
  /** Optional attacks per round used for DR mitigation math. */
  readonly attacksPerRound?: number;
  /** Optional primary offensive spell DC (e.g., 21 for a level 10 caster). */
  readonly primarySpellDc?: number | null;
  /** Save targeted by primary control/offensive spells (defaults to "will"). */
  readonly primarySpellSave?: SaveKey;
  /** Caster level for SR penetration checks (defaults to `level` when `primarySpellDc` is set). */
  readonly casterLevel?: number;
  /** Spell Penetration / Greater Spell Penetration bonus vs SR. */
  readonly spellPenetrationBonus?: number;
  /** True when the PC primarily relies on SR: No spells or bypasses SR. */
  readonly bypassesSr?: boolean;
  /** Expected per-round healing output for healers/supports. */
  readonly healingPerRound?: number;
  /** Optional explicit battlefield-control / buff HP-equivalent score per round. */
  readonly controlImpactScore?: number;
  readonly perception: number;
  readonly senseMotive?: number;
  readonly stealth?: number;
  readonly initiative: number;
  /** Primary weapon/spell damage types (e.g., ["slashing"], ["fire"]). */
  readonly damageTypes?: readonly string[];
  /** Explicit DR bypass traits (e.g., ["magic", "coldIron", "good"]). */
  readonly attackBypassTraits?: readonly string[];
  /** Highest weapon enhancement bonus (+1..+5) for PF1e RAW DR bypass thresholds. */
  readonly weaponEnhancement?: number;
  /** Condition or energy immunities (e.g., ["fear", "fire", "mind-affecting"]). */
  readonly immunities?: readonly string[];
  /** Active miss chance percentage (e.g., 20 for Blur, 50 for Displacement). */
  readonly missChancePct?: number;
  /** True if the PC has Evasion against Reflex AoE damage. */
  readonly evasion?: boolean;
}

export type SpecialAbilityKind =
  | "aoe-damage"
  | "fear"
  | "paralysis"
  | "death"
  | "save-or-suck"
  | "debuff";

export interface EncounterSpecialAbility {
  readonly name: string;
  readonly save: SaveKey;
  readonly dc: number;
  readonly kind?: SpecialAbilityKind;
  /** Optional ability key driving this DC (used by Giant/Young templates, which only shift Str/Con DCs). */
  readonly abilityKey?: AbilityKey;
  readonly avgDamage?: number;
  readonly damageType?: string;
  /** Number of PCs targeted per use, or "all" for auras/wide AoEs. */
  readonly targetsCount?: number | "all";
  /** Expected uses per encounter (defaults to 1). */
  readonly usesPerEncounter?: number;
}

export interface EncounterMonsterDR {
  readonly value: number;
  /** Optional shorthand bypass text (e.g., "magic", "cold iron and good", "-"). */
  readonly bypass?: string;
  readonly bypassLogic?: "none" | "or" | "and";
  readonly bypassTraits?: readonly string[];
}

export interface EncounterMonsterProfile {
  readonly id: string;
  readonly name: string;
  readonly cr: number;
  /** Optional Hit Dice (Bestiary templates like Celestial/Fiendish key CR/DR/ER off HD, not CR). */
  readonly hd?: number;
  /** Optional PF1e creature size (used when applying size-changing templates like Young/Giant). */
  readonly size?: SizeKey;
  /** Optional creature type (used by `monster-templates-engine.ts` compatibility guards). */
  readonly creatureType?: TemplateCreatureType;
  /** Optional base ability scores for template rebuild delegation. */
  readonly abilities?: Readonly<Partial<TemplateAbilityScores>>;
  /** Multiplicity for identical foes (defaults to 1). */
  readonly count?: number;
  readonly hp: number;
  readonly ac: number;
  readonly touchAc?: number;
  readonly flatFootedAc?: number;
  readonly saves: PartyMemberSaves;
  readonly attackBonus: number;
  /** Optional explicit iterative/natural attack bonus array. */
  readonly iteratives?: readonly number[];
  readonly damagePerHit?: number;
  readonly attacksPerRound?: number;
  /** Optional explicit full-attack DPR vs average PC AC. */
  readonly dpr?: number;
  readonly isTouchAttack?: boolean;
  /** True when the monster's primary attack is ranged (Giant -2 ranged, Young +3 ranged). */
  readonly isRanged?: boolean;
  readonly initiative?: number;
  readonly specialAbilities?: readonly EncounterSpecialAbility[];
  readonly dr?: readonly EncounterMonsterDR[];
  readonly sr?: number;
  readonly energyResistances?: Readonly<Record<string, number>>;
  readonly immunities?: readonly string[];
  readonly vulnerabilities?: readonly string[];
  readonly isMinion?: boolean;
  readonly isBoss?: boolean;
  /** Optional PF1e Universal Monster Rules (UMR) threat flags. */
  readonly hasRegeneration?: { readonly amount: number; readonly suppressedBy: readonly string[] };
  readonly swarmSize?: "fine" | "diminutive" | "tiny";
  readonly isIncorporeal?: boolean;
  readonly hasEnergyDrain?: boolean;
  readonly hasFrightfulPresence?: boolean;
}

export interface WeakSaveVulnerability {
  readonly severity: "CRITICAL" | "HIGH" | "MODERATE";
  readonly pcId: string;
  readonly pcName: string;
  readonly save: SaveKey;
  readonly saveBonus: number;
  readonly monsterName: string;
  readonly abilityName: string;
  readonly abilityKind: SpecialAbilityKind;
  readonly dc: number;
  readonly failProbability: number;
  readonly failPct: number;
  readonly message: string;
}

export interface EncounterThreatWarning {
  readonly severity: "HIGH" | "MODERATE";
  readonly vector:
    | "ac"
    | "touch-ac"
    | "sr"
    | "dr-immunity"
    | "regeneration"
    | "swarm"
    | "incorporeal"
    | "energy-drain"
    | "frightful-presence";
  readonly pcId: string;
  readonly pcName: string;
  readonly ratePct: number;
  readonly message: string;
}

export interface MemberSpotlightMetric {
  readonly pcId: string;
  readonly pcName: string;
  readonly role: BenchpressingRole;
  readonly adjustedDpr: number;
  readonly controlOutput: number;
  readonly supportOutput: number;
  readonly effectiveOutput: number;
  readonly outputShare: number;
  readonly outputSharePct: number;
  readonly status: "SPOTLIGHT_HOG" | "BALANCED" | "SIDELINED";
}

export type EncounterTweakKind =
  | "boost-ac-hp"
  | "apply-advanced-template"
  | "add-2-minions"
  | "advanced-and-minions"
  | "major-escalation"
  | "lower-special-dc"
  | "trim-ac-hp-atk"
  | "remove-minion"
  | "apply-young-template"
  | "lower-dc-and-young"
  | "major-dial-back";

export interface EncounterTweakSpec {
  readonly id: string;
  readonly kind: EncounterTweakKind;
  readonly label: string;
  readonly direction: "escalate" | "dial_back";
  readonly complexityCost: number;
  readonly description: string;
  readonly targetAbilityName?: string;
  readonly dcDelta?: number;
  readonly minionCountDelta?: number;
  readonly acDelta?: number;
  readonly hpMultiplier?: number;
  readonly attackDelta?: number;
  readonly damageDelta?: number;
  readonly saveDelta?: number;
  readonly crDelta?: number;
  readonly templateName?: "Advanced" | "Young" | "Giant" | "Celestial" | "Fiendish" | "Skeleton" | "Zombie";
}

export interface EncounterTweakSuggestion extends EncounterTweakSpec {
  readonly projectedVerdict: EncounterDifficultyVerdict;
  readonly projectedWinProbability: number;
  readonly projectedWinProbabilityPct: number;
  readonly projectedTpkRiskPct: number;
  readonly projectedPcDownRiskPct: number;
  readonly projectedExpectedRounds: number;
  readonly projectedMeanHpAttritionPct: number;
  readonly inTargetBand: boolean;
  readonly zoneDistance: number;
  readonly tpkRiskDeltaPct: number;
  readonly winProbabilityDeltaPct: number;
}

export interface EvaluateEncounterOptions {
  readonly targetBand?: TargetDifficultyBand;
  readonly targetZone?: Partial<EncounterTargetZone>;
  /** Number of deterministic seeded Monte Carlo combat trials (default 240). */
  readonly trials?: number;
  /** Deterministic PRNG seed (default 202605). */
  readonly seed?: number;
  /** Maximum simulated rounds per trial (default 20). */
  readonly maxRounds?: number;
  /** Set false to skip tweak candidate search when re-evaluating a tweaked encounter. */
  readonly includeTweakSuggestions?: boolean;
}

export interface EncounterBalanceReport {
  readonly partySize: number;
  readonly averagePartyLevel: number;
  readonly effectiveApl: number;
  readonly totalMonsterCount: number;
  readonly encounterCr: number;
  readonly encounterXp: number;
  readonly targetBand: TargetDifficultyBand;
  readonly targetZone: EncounterTargetZone;
  readonly verdict: EncounterDifficultyVerdict;
  readonly inTargetBand: boolean;
  readonly zoneDistance: number;
  readonly winProbability: number;
  readonly winProbabilityPct: number;
  readonly tpkRiskPct: number;
  readonly pcDownRiskPct: number;
  readonly expectedRounds: number;
  readonly meanHpAttritionPct: number;
  readonly cakewalkRatePct: number;
  readonly weakSaveVulnerabilities: readonly WeakSaveVulnerability[];
  readonly threatWarnings: readonly EncounterThreatWarning[];
  readonly spotlightGini: number;
  readonly spotlightImbalanced: boolean;
  readonly maxMemberOutputSharePct: number;
  readonly spotlightHogs: readonly string[];
  readonly sidelinedPcs: readonly string[];
  readonly memberSpotlight: readonly MemberSpotlightMetric[];
  readonly spotlightTips: readonly string[];
  readonly recommendedTweak: EncounterTweakSuggestion | null;
  readonly tweakSuggestions: readonly EncounterTweakSuggestion[];
  readonly trialsSimulated: number;
  readonly seed: number;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  Math, PRNG, and PF1e Utility Helpers                                      */
/* -------------------------------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function formatSigned(value: number): string {
  const n = Math.trunc(value);
  return n >= 0 ? `+${n}` : `${n}`;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rollD20(nextFloat: () => number): number {
  return Math.floor(nextFloat() * 20) + 1;
}

/**
 * Exact PF1e Spell Resistance check probability (CRB p. 214: CL checks do not
 * auto-fail on natural 1 or auto-succeed on natural 20).
 */
export function d20SrBypassProb(clPlusPen: number, srValue: number): number {
  if (srValue <= 0) return 1;
  const need = Math.ceil(srValue) - Math.trunc(clPlusPen);
  if (need <= 1) return 1;
  if (need > 20) return 0;
  return round4((21 - need) / 20);
}

/**
 * Computes the standard Gini inequality coefficient in [0, 1] for non-negative values.
 */
export function computeGini(values: readonly number[]): number {
  const n = values.length;
  if (n <= 1) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += Math.max(0, values[i]!);
  }
  if (sum <= 0) return 0;
  let absDiffSum = 0;
  for (let i = 0; i < n; i += 1) {
    const xi = Math.max(0, values[i]!);
    for (let j = 0; j < n; j += 1) {
      absDiffSum += Math.abs(xi - Math.max(0, values[j]!));
    }
  }
  return round4(clamp(absDiffSum / (2 * n * sum), 0, 1));
}

/**
 * Converts a creature CR to its PF1e XP award (CRB p. 397).
 */
export function crToXp(cr: number): number {
  if (!Number.isFinite(cr) || cr <= 0) return 50;
  let best = PF1_XP_BY_CR[0]!;
  let bestDiff = Math.abs(cr - best[0]);
  for (let i = 1; i < PF1_XP_BY_CR.length; i += 1) {
    const entry = PF1_XP_BY_CR[i]!;
    const diff = Math.abs(cr - entry[0]);
    if (diff < bestDiff) {
      best = entry;
      bestDiff = diff;
    }
  }
  return best[1];
}

/**
 * Estimates official PF1e Encounter CR from total encounter XP (CRB p. 397).
 */
export function xpToEncounterCr(totalXp: number): number {
  if (!Number.isFinite(totalXp) || totalXp <= 0) return 0;
  let closestCr = PF1_XP_BY_CR[0]![0];
  let bestRatio = Number.POSITIVE_INFINITY;
  for (let i = 0; i < PF1_XP_BY_CR.length; i += 1) {
    const [cr, xp] = PF1_XP_BY_CR[i]!;
    const ratio = Math.abs(Math.log(totalXp / xp));
    if (ratio < bestRatio) {
      bestRatio = ratio;
      closestCr = cr;
    }
  }
  return closestCr;
}

/**
 * Computes PF1e Effective APL (CRB p. 397: average level rounded to the nearest whole
 * number, then -1 for <=3 PCs or +1 for >=6 PCs). Preserves `averageLevel` as a 1-decimal float.
 */
export function computeEffectiveApl(party: readonly PartyMemberProfile[]): {
  readonly averageLevel: number;
  readonly effectiveApl: number;
} {
  if (party.length === 0) {
    return { averageLevel: 1, effectiveApl: 1 };
  }
  const avg = party.reduce((acc, pc) => acc + Math.max(1, pc.level), 0) / party.length;
  const sizeAdj = party.length <= 3 ? -1 : party.length >= 6 ? 1 : 0;
  return {
    averageLevel: round1(avg),
    effectiveApl: Math.max(1, Math.round(avg) + sizeAdj),
  };
}

function inferSpecialAbilityKind(ability: EncounterSpecialAbility): SpecialAbilityKind {
  if (ability.kind) return ability.kind;
  const name = ability.name.toLowerCase();
  if (/\b(?:fear|fright|panic|scare|shaken|terror)\b/.test(name)) return "fear";
  if (/\b(?:death|slay|finger of death|wail|phantasmal killer|bodak|energy drain)\b/.test(name)) {
    return "death";
  }
  if (/\b(?:paraly|hold|petrif|ghoul|freeze|stone)\b/.test(name)) return "paralysis";
  if (/\b(?:dominat|confus|stun|sleep|charm|feeblemind|charm|suggestion|blind|maze|web)\b/.test(name)) {
    return "save-or-suck";
  }
  if (
    (ability.avgDamage ?? 0) > 0
    || /\b(?:breath|fireball|cone|blast|flame|lightning|storm|burst|acid|poison|venom)\b/.test(name)
  ) {
    return "aoe-damage";
  }
  return "save-or-suck";
}

function isPcImmuneToAbility(
  pc: PartyMemberProfile,
  ability: EncounterSpecialAbility,
  kind: SpecialAbilityKind,
): boolean {
  const imms = (pc.immunities ?? []).map((s) => s.trim().toLowerCase());
  if (imms.length === 0) return false;
  if (kind === "fear" && imms.some((i) => i.includes("fear") || i.includes("mind-affecting"))) {
    return true;
  }
  if (kind === "paralysis" && imms.some((i) => i.includes("paraly"))) {
    return true;
  }
  if (kind === "death" && imms.some((i) => i.includes("death"))) {
    return true;
  }
  if (
    ability.damageType
    && imms.some((i) => normalizeDamageTrait(i) === normalizeDamageTrait(ability.damageType!))
  ) {
    return true;
  }
  const abLower = ability.name.toLowerCase();
  return imms.some((i) => i.length >= 3 && abLower.includes(i));
}

function parseDrBypass(dr: EncounterMonsterDR): {
  readonly logic: "none" | "or" | "and";
  readonly traits: readonly string[];
} {
  if (dr.bypassLogic && dr.bypassTraits) {
    return {
      logic: dr.bypassLogic,
      traits: dr.bypassTraits.map(normalizeDamageTrait),
    };
  }
  const raw = (dr.bypass ?? "").trim().toLowerCase();
  if (!raw || raw === "-" || raw === "—" || raw === "none") {
    return { logic: "none", traits: [] };
  }
  const isAnd = /\band\b/.test(raw);
  const parts = raw
    .split(/\b(?:and|or)\b|,/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(normalizeDamageTrait);
  if (parts.length === 0) return { logic: "none", traits: [] };
  return { logic: isAnd ? "and" : "or", traits: parts };
}

function doesAttackBypassDr(
  dr: EncounterMonsterDR,
  effectiveTraits: ReadonlySet<string>,
): boolean {
  const { logic, traits } = parseDrBypass(dr);
  if (logic === "none" || traits.length === 0) return false;
  if (logic === "and") {
    return traits.every((t) => effectiveTraits.has(t));
  }
  return traits.some((t) => effectiveTraits.has(t));
}

function inferPcRole(pc: PartyMemberProfile): BenchpressingRole {
  if (pc.role) return pc.role;
  if ((pc.healingPerRound ?? 0) >= 12) return "support";
  if ((pc.primarySpellDc ?? 0) >= 14 && pc.dpr < pc.level * 2.2) return "controller";
  if (pc.ac >= 15 + pc.level && pc.hp >= pc.level * 9) return "tank";
  return "frontliner";
}

interface ExpandedMonster {
  readonly sourceId: string;
  readonly instanceId: string;
  readonly name: string;
  readonly cr: number;
  readonly hp: number;
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly saves: PartyMemberSaves;
  readonly attackBonus: number;
  readonly attackBonuses: readonly number[];
  readonly damagePerHit: number;
  readonly isTouchAttack: boolean;
  readonly initiative: number;
  readonly specialAbilities: readonly EncounterSpecialAbility[];
  readonly dr: readonly EncounterMonsterDR[];
  readonly sr: number;
  readonly energyResistances: Readonly<Record<string, number>>;
  readonly immunities: readonly string[];
  readonly vulnerabilities: readonly string[];
  readonly isMinion: boolean;
  readonly isBoss: boolean;
}

function expandEncounterMonsters(
  monsters: readonly EncounterMonsterProfile[],
): ExpandedMonster[] {
  const expanded: ExpandedMonster[] = [];
  for (let i = 0; i < monsters.length; i += 1) {
    const m = monsters[i]!;
    const count = Math.max(1, Math.min(24, Math.trunc(m.count ?? 1)));
    const clampedCr = Math.max(1, Math.min(20, Math.round(m.cr)));
    const t11 = TABLE_1_1_BY_CR[clampedCr]!;
    const attacksPerRound = Math.max(
      1,
      Math.trunc(m.attacksPerRound ?? (m.iteratives ? m.iteratives.length : Math.min(4, 1 + Math.floor(m.cr / 5)))),
    );
    const attackBonuses: readonly number[] = m.iteratives && m.iteratives.length > 0
      ? m.iteratives
      : Array.from({ length: attacksPerRound }, (_, idx) => (idx === 0 ? m.attackBonus : m.attackBonus - Math.min(5, idx * 2)));

    let damagePerHit: number;
    if (m.damagePerHit !== undefined && Number.isFinite(m.damagePerHit) && m.damagePerHit > 0) {
      damagePerHit = m.damagePerHit;
    } else if (m.dpr !== undefined && Number.isFinite(m.dpr) && m.dpr > 0) {
      const benchAc = getEmpiricalCRBenchmark(clampedCr).calibratedTargets.ac.green;
      const expectedHits = attackBonuses.reduce(
        (sum, bonus) => sum + d20HitProbEnemy(bonus, benchAc),
        0,
      );
      damagePerHit = m.dpr / Math.max(0.35, expectedHits);
    } else {
      damagePerHit = Math.max(4, t11.highDmg / Math.max(1, attacksPerRound * 0.72));
    }

    for (let c = 0; c < count; c += 1) {
      expanded.push({
        sourceId: m.id,
        instanceId: count > 1 ? `${m.id}#${c + 1}` : m.id,
        name: m.name,
        cr: Math.max(0.125, m.cr),
        hp: Math.max(1, Math.round(m.hp)),
        ac: Math.max(5, Math.round(m.ac)),
        touchAc: Math.max(5, Math.round(m.touchAc ?? Math.min(m.ac, 10 + Math.floor(m.cr / 4)))),
        flatFootedAc: Math.max(5, Math.round(m.flatFootedAc ?? Math.max(10, m.ac - 2))),
        saves: m.saves,
        attackBonus: Math.round(m.attackBonus),
        attackBonuses,
        damagePerHit: round1(damagePerHit),
        isTouchAttack: Boolean(m.isTouchAttack),
        initiative: Math.round(m.initiative ?? Math.floor(m.cr / 2)),
        specialAbilities: m.specialAbilities ?? [],
        dr: m.dr ?? [],
        sr: Math.max(0, Math.round(m.sr ?? 0)),
        energyResistances: m.energyResistances ?? {},
        immunities: m.immunities ?? [],
        vulnerabilities: m.vulnerabilities ?? [],
        isMinion: Boolean(m.isMinion),
        isBoss: Boolean(m.isBoss),
      });
    }
  }
  return expanded;
}

/* -------------------------------------------------------------------------- */
/*  Threat Audit & Spotlight Output Model                                     */
/* -------------------------------------------------------------------------- */

function auditPartyVulnerabilities(
  party: readonly PartyMemberProfile[],
  monsters: readonly EncounterMonsterProfile[],
  expanded: readonly ExpandedMonster[],
): {
  readonly weakSaveVulnerabilities: readonly WeakSaveVulnerability[];
  readonly threatWarnings: readonly EncounterThreatWarning[];
} {
  const weakSaves: WeakSaveVulnerability[] = [];
  const threats: EncounterThreatWarning[] = [];

  // Deduplicate monster ability entries by monster id + ability name
  for (let mIdx = 0; mIdx < monsters.length; mIdx += 1) {
    const monster = monsters[mIdx]!;
    const abilities = monster.specialAbilities ?? [];
    for (let aIdx = 0; aIdx < abilities.length; aIdx += 1) {
      const ability = abilities[aIdx]!;
      if (!Number.isFinite(ability.dc) || ability.dc <= 0) continue;
      const kind = inferSpecialAbilityKind(ability);
      const isIncapacitating =
        kind === "fear" || kind === "paralysis" || kind === "death" || kind === "save-or-suck";

      for (let pIdx = 0; pIdx < party.length; pIdx += 1) {
        const pc = party[pIdx]!;
        if (isPcImmuneToAbility(pc, ability, kind)) continue;
        const saveBonus = pc.saves[ability.save];
        const failProb = d20FailProbSave(saveBonus, ability.dc);
        if (failProb < 0.45) continue;

        const failPct = Math.round(failProb * 100);
        const severity: WeakSaveVulnerability["severity"] =
          (failProb >= 0.70 && isIncapacitating) || failProb >= 0.80
            ? "CRITICAL"
            : failProb >= 0.55
              ? "HIGH"
              : "MODERATE";

        weakSaves.push({
          severity,
          pcId: pc.id,
          pcName: pc.name,
          save: ability.save,
          saveBonus,
          monsterName: monster.name,
          abilityName: ability.name,
          abilityKind: kind,
          dc: ability.dc,
          failProbability: failProb,
          failPct,
          message: `${pc.name}: ${SAVE_LABELS[ability.save]} save ${formatSigned(saveBonus)} faces DC ${ability.dc} ${ability.name} — ${failPct}% fail`,
        });
      }
    }
  }

  const severityRank: Readonly<Record<WeakSaveVulnerability["severity"], number>> = {
    CRITICAL: 3,
    HIGH: 2,
    MODERATE: 1,
  };
  const kindLethalityWeight: Readonly<Record<SpecialAbilityKind, number>> = {
    death: 1.45,
    paralysis: 1.4,
    fear: 1.35,
    "save-or-suck": 1.3,
    debuff: 1.0,
    "aoe-damage": 0.9,
  };
  weakSaves.sort((a, b) => {
    const scoreA = a.failProbability * kindLethalityWeight[a.abilityKind];
    const scoreB = b.failProbability * kindLethalityWeight[b.abilityKind];
    if (severityRank[b.severity] !== severityRank[a.severity]) {
      return severityRank[b.severity] - severityRank[a.severity];
    }
    if (Math.abs(scoreB - scoreA) > 1e-6) return scoreB - scoreA;
    return b.dc - a.dc;
  });

  if (expanded.length > 0) {
    const peakAtk = Math.max(...expanded.map((m) => m.attackBonus));
    const maxSrMonster = expanded.reduce<ExpandedMonster | null>(
      (best, m) => (m.sr > (best?.sr ?? 0) ? m : best),
      null,
    );

    for (let pIdx = 0; pIdx < party.length; pIdx += 1) {
      const pc = party[pIdx]!;
      const role = inferPcRole(pc);
      const hitProb = d20HitProbEnemy(peakAtk, pc.ac);
      const acThreshold = role === "tank" || role === "frontliner" || role === "flanker" ? 0.70 : 0.82;
      if (hitProb >= acThreshold) {
        const hitPct = Math.round(hitProb * 100);
        threats.push({
          severity: hitProb >= acThreshold + 0.12 ? "HIGH" : "MODERATE",
          vector: "ac",
          pcId: pc.id,
          pcName: pc.name,
          ratePct: hitPct,
          message: `${pc.name}: AC ${pc.ac} is hit ${hitPct}% by primary attacks (${formatSigned(peakAtk)})`,
        });
      }

      if (maxSrMonster && maxSrMonster.sr > 0 && pc.primarySpellDc && !pc.bypassesSr) {
        const clTotal = (pc.casterLevel ?? pc.level) + (pc.spellPenetrationBonus ?? 0);
        const bypassProb = d20SrBypassProb(clTotal, maxSrMonster.sr);
        if (bypassProb < 0.55) {
          const bypassPct = Math.round(bypassProb * 100);
          threats.push({
            severity: bypassProb < 0.40 ? "HIGH" : "MODERATE",
            vector: "sr",
            pcId: pc.id,
            pcName: pc.name,
            ratePct: bypassPct,
            message: `${pc.name}: penetrates only ${bypassPct}% against ${maxSrMonster.name} SR ${maxSrMonster.sr}`,
          });
        }
      }
    }
  }

  // PF1e Universal Monster Rules (UMR) high-lethality threat diagnostics
  for (let mIdx = 0; mIdx < monsters.length; mIdx += 1) {
    const monster = monsters[mIdx]!;

    if (monster.hasRegeneration && monster.hasRegeneration.amount > 0) {
      const suppressedBy = monster.hasRegeneration.suppressedBy.map(normalizeDamageTrait).filter(Boolean);
      const triggerSet = new Set(suppressedBy);
      const partyCanSuppress = party.some((pc) => {
        const traits = [
          ...(pc.damageTypes ?? []),
          ...(pc.attackBypassTraits ?? []),
        ].map(normalizeDamageTrait);
        return traits.some((t) => triggerSet.has(t));
      });
      const triggerList = monster.hasRegeneration.suppressedBy.join(" or ") || "specific damage";
      threats.push({
        severity: partyCanSuppress ? "MODERATE" : "HIGH",
        vector: "regeneration",
        pcId: "party",
        pcName: "Party",
        ratePct: partyCanSuppress ? 50 : 100,
        message: partyCanSuppress
          ? `${monster.name}: Regeneration ${monster.hasRegeneration.amount} requires ${triggerList} to suppress; verify party keeps it suppressed to finish the foe.`
          : `${monster.name}: Regeneration ${monster.hasRegeneration.amount} requires ${triggerList} to suppress, and no PC profile lists a matching damage type or trait.`,
      });
    }

    if (monster.swarmSize) {
      const isImmuneWeapons = monster.swarmSize === "fine" || monster.swarmSize === "diminutive";
      threats.push({
        severity: isImmuneWeapons ? "HIGH" : "MODERATE",
        vector: "swarm",
        pcId: "party",
        pcName: "Party",
        ratePct: isImmuneWeapons ? 100 : 50,
        message: isImmuneWeapons
          ? `${monster.name}: ${monster.swarmSize} swarm is immune to weapon damage, crits, and precision (takes +50% damage from area effects).`
          : `${monster.name}: tiny swarm halves weapon damage and is immune to crits and precision (takes +50% damage from area effects).`,
      });
    }

    if (monster.isIncorporeal) {
      threats.push({
        severity: "HIGH",
        vector: "incorporeal",
        pcId: "party",
        pcName: "Party",
        ratePct: 50,
        message: `${monster.name}: Incorporeal ignores non-magical weapon attacks and halves magical/energy damage (50%); use force, ghost touch, or channel energy for full damage.`,
      });
    }

    if (monster.hasEnergyDrain) {
      threats.push({
        severity: "HIGH",
        vector: "energy-drain",
        pcId: "party",
        pcName: "Party",
        ratePct: 100,
        message: `${monster.name}: Energy Drain inflicts negative levels (-1 attacks/saves/checks/CL and -5 max HP each; risk of permanent level loss).`,
      });
    }

    if (monster.hasFrightfulPresence) {
      threats.push({
        severity: "MODERATE",
        vector: "frightful-presence",
        pcId: "party",
        pcName: "Party",
        ratePct: 50,
        message: `${monster.name}: Frightful Presence threatens area Will saves vs fear (shaken/panicked); consider fear immunity or Will save buffs.`,
      });
    }
  }

  return {
    weakSaveVulnerabilities: weakSaves,
    threatWarnings: threats,
  };
}

interface ComputedPcCombatProfile {
  readonly pc: PartyMemberProfile;
  readonly role: BenchpressingRole;
  readonly adjustedDpr: number;
  readonly controlOutput: number;
  readonly supportOutput: number;
  readonly effectiveOutput: number;
  readonly controlSuccessProb: number;
}

function computePcCombatProfiles(
  party: readonly PartyMemberProfile[],
  expanded: readonly ExpandedMonster[],
): ComputedPcCombatProfile[] {
  if (expanded.length === 0) {
    return party.map((pc) => {
      const role = inferPcRole(pc);
      const adjustedDpr = Math.max(0, pc.dpr);
      const controlOutput = Math.max(0, pc.controlImpactScore ?? 0);
      const supportOutput = Math.max(0, (pc.healingPerRound ?? 0) * 1.15);
      return {
        pc,
        role,
        adjustedDpr: round1(adjustedDpr),
        controlOutput: round1(controlOutput),
        supportOutput: round1(supportOutput),
        effectiveOutput: round1(adjustedDpr + controlOutput + supportOutput),
        controlSuccessProb: 0,
      };
    });
  }

  const avgEnemyAc = expanded.reduce((s, m) => s + m.ac, 0) / expanded.length;
  const avgEnemyHp = expanded.reduce((s, m) => s + m.hp, 0) / expanded.length;

  return party.map((pc) => {
    const role = inferPcRole(pc);
    const bench = getEmpiricalCRBenchmark(pc.level);
    const estAtk = pc.attackBonus ?? bench.calibratedTargets.attack_bonus.green;
    const baseHit = d20HitProbEnemy(estAtk, bench.bestiaryMedians.ac);
    const actualHit = d20HitProbEnemy(estAtk, avgEnemyAc);
    const acFactor = clamp(actualHit / Math.max(0.05, baseHit), 0.30, 1.45);

    const primaryDamageTypes = (pc.damageTypes ?? []).map(normalizeDamageTrait);
    const bypassTraits = computeEffectiveBypassTraits({
      parts: (primaryDamageTypes.length > 0 ? primaryDamageTypes : ["slashing"]).map((damageType) => ({
        amount: 1,
        damageType,
      })),
      enhancementBonus: pc.weaponEnhancement ?? Math.min(5, Math.floor(pc.level / 4)),
      traits: pc.attackBypassTraits ?? [],
    });

    // Evaluate average DR/resistance multiplier across encounter monsters
    let mitigationMultSum = 0;
    const estHitsPerRound = Math.max(
      1,
      (pc.attacksPerRound ?? Math.min(4, 1 + Math.floor((pc.level - 1) / 5))) * actualHit,
    );
    const rawScaledDpr = Math.max(0, pc.dpr) * acFactor;

    for (let i = 0; i < expanded.length; i += 1) {
      const m = expanded[i]!;
      let mult = 1.0;

      // Energy immunity / resistance check if PC deals pure elemental damage
      if (primaryDamageTypes.length > 0) {
        const immSet = new Set(m.immunities.map(normalizeDamageTrait));
        const vulnSet = new Set(m.vulnerabilities.map(normalizeDamageTrait));
        const allImmune = primaryDamageTypes.every((t) => immSet.has(t));
        if (allImmune) {
          mult *= 0.15;
        } else {
          const anyVuln = primaryDamageTypes.some((t) => vulnSet.has(t));
          if (anyVuln) mult *= 1.35;
          for (const dt of primaryDamageTypes) {
            const er = m.energyResistances[dt] ?? 0;
            if (er > 0 && rawScaledDpr > 0) {
              const reduced = Math.max(0.20, (rawScaledDpr - er * estHitsPerRound * 0.6) / rawScaledDpr);
              mult *= reduced;
            }
          }
        }
      }

      // Physical DR check
      if (m.dr.length > 0 && rawScaledDpr > 0) {
        let maxBlockedDr = 0;
        for (const drEntry of m.dr) {
          if (drEntry.value > 0 && !doesAttackBypassDr(drEntry, bypassTraits)) {
            maxBlockedDr = Math.max(maxBlockedDr, drEntry.value);
          }
        }
        if (maxBlockedDr > 0) {
          const reduced = Math.max(0.25, (rawScaledDpr - maxBlockedDr * estHitsPerRound * 0.7) / rawScaledDpr);
          mult *= reduced;
        }
      }

      mitigationMultSum += mult;
    }

    const avgMitigationMult = mitigationMultSum / expanded.length;
    const adjustedDpr = Math.max(0, rawScaledDpr * avgMitigationMult);

    // Spell / Control impact
    let controlOutput = 0;
    let controlSuccessProb = 0;
    if (pc.controlImpactScore !== undefined && Number.isFinite(pc.controlImpactScore)) {
      controlOutput = Math.max(0, pc.controlImpactScore);
      controlSuccessProb = clamp(controlOutput / Math.max(20, avgEnemyHp * 0.6), 0, 0.75);
    } else if (pc.primarySpellDc && pc.primarySpellDc > 0) {
      const saveKey: SaveKey = pc.primarySpellSave ?? "will";
      const clTotal = (pc.casterLevel ?? pc.level) + (pc.spellPenetrationBonus ?? 0);
      let successSum = 0;
      for (let i = 0; i < expanded.length; i += 1) {
        const m = expanded[i]!;
        const failProb = d20FailProbSave(m.saves[saveKey], pc.primarySpellDc);
        const srProb = pc.bypassesSr ? 1.0 : d20SrBypassProb(clTotal, m.sr);
        successSum += failProb * srProb;
      }
      controlSuccessProb = successSum / expanded.length;
      const isPrimaryCaster =
        role === "controller" || role === "support" || pc.dpr < pc.level * 1.8;
      const weight = isPrimaryCaster ? 0.30 : 0.10;
      controlOutput = Math.max(0, avgEnemyHp * weight * controlSuccessProb);
    }

    const supportOutput = Math.max(0, (pc.healingPerRound ?? 0) * 1.15);
    const effectiveOutput = adjustedDpr + controlOutput + supportOutput;

    return {
      pc,
      role,
      adjustedDpr: round1(adjustedDpr),
      controlOutput: round1(controlOutput),
      supportOutput: round1(supportOutput),
      effectiveOutput: round1(effectiveOutput),
      controlSuccessProb: round4(controlSuccessProb),
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  Fast Deterministic Monte Carlo Combat Simulator                           */
/* -------------------------------------------------------------------------- */

interface SimulationMetrics {
  readonly winProbability: number;
  readonly winProbabilityPct: number;
  readonly tpkRiskPct: number;
  readonly pcDownRiskPct: number;
  readonly expectedRounds: number;
  readonly meanHpAttritionPct: number;
  readonly cakewalkRatePct: number;
}

interface SimPcState {
  readonly idx: number;
  readonly profile: ComputedPcCombatProfile;
  hp: number;
  readonly maxHp: number;
  acted: boolean;
  incapacitatedRounds: number;
  debuffedRounds: number;
  everDowned: boolean;
  permanentlyOut: boolean;
  readonly aggroWeight: number;
}

interface SimMonsterState {
  readonly idx: number;
  readonly monster: ExpandedMonster;
  hp: number;
  staggeredRounds: number;
  readonly abilityUsesLeft: number[];
}

function pickWeightedPc(
  livingPcs: readonly SimPcState[],
  nextFloat: () => number,
): SimPcState {
  let totalWeight = 0;
  for (let i = 0; i < livingPcs.length; i += 1) {
    totalWeight += livingPcs[i]!.aggroWeight;
  }
  let roll = nextFloat() * totalWeight;
  for (let i = 0; i < livingPcs.length; i += 1) {
    roll -= livingPcs[i]!.aggroWeight;
    if (roll <= 0) return livingPcs[i]!;
  }
  return livingPcs[livingPcs.length - 1]!;
}

function roleAggroWeight(role: BenchpressingRole): number {
  switch (role) {
    case "tank":
      return 3.4;
    case "frontliner":
      return 2.8;
    case "flanker":
    case "gish":
      return 2.0;
    case "ranged":
    case "support":
    case "controller":
      return 1.0;
  }
}

function simulateEncounterTrials(
  party: readonly PartyMemberProfile[],
  expanded: readonly ExpandedMonster[],
  pcProfiles: readonly ComputedPcCombatProfile[],
  trials: number,
  seed: number,
  maxRounds: number,
): SimulationMetrics {
  if (party.length === 0) {
    return {
      winProbability: 0,
      winProbabilityPct: 0,
      tpkRiskPct: 100,
      pcDownRiskPct: 100,
      expectedRounds: 0,
      meanHpAttritionPct: 100,
      cakewalkRatePct: 0,
    };
  }
  if (expanded.length === 0) {
    return {
      winProbability: 1,
      winProbabilityPct: 100,
      tpkRiskPct: 0,
      pcDownRiskPct: 0,
      expectedRounds: 0,
      meanHpAttritionPct: 0,
      cakewalkRatePct: 100,
    };
  }

  const nextFloat = createMulberry32(seed);
  const partyMaxHpTotal = Math.max(
    1,
    party.reduce((sum, pc) => sum + Math.max(1, pc.maxHp ?? pc.hp), 0),
  );

  let wins = 0;
  let tpks = 0;
  let trialsWithPcDown = 0;
  let cakewalks = 0;
  let totalRounds = 0;
  let totalAttritionFrac = 0;

  for (let t = 0; t < trials; t += 1) {
    const pcs: SimPcState[] = pcProfiles.map((profile, idx) => ({
      idx,
      profile,
      hp: Math.max(1, Math.round(profile.pc.hp)),
      maxHp: Math.max(1, Math.round(profile.pc.maxHp ?? profile.pc.hp)),
      acted: false,
      incapacitatedRounds: 0,
      debuffedRounds: 0,
      everDowned: false,
      permanentlyOut: false,
      aggroWeight: roleAggroWeight(profile.role),
    }));

    const foes: SimMonsterState[] = expanded.map((monster, idx) => ({
      idx,
      monster,
      hp: monster.hp,
      staggeredRounds: 0,
      abilityUsesLeft: monster.specialAbilities.map((ab) => Math.max(1, Math.trunc(ab.usesPerEncounter ?? 1))),
    }));

    // Roll initiative
    interface TurnEntry {
      readonly side: "pc" | "foe";
      readonly idx: number;
      readonly init: number;
      readonly tie: number;
    }
    const order: TurnEntry[] = [];
    for (let i = 0; i < pcs.length; i += 1) {
      const pc = pcs[i]!.profile.pc;
      order.push({
        side: "pc",
        idx: i,
        init: rollD20(nextFloat) + pc.initiative,
        tie: pc.initiative,
      });
    }
    for (let i = 0; i < foes.length; i += 1) {
      const foe = foes[i]!.monster;
      order.push({
        side: "foe",
        idx: i,
        init: rollD20(nextFloat) + foe.initiative,
        tie: foe.initiative,
      });
    }
    order.sort((a, b) => (b.init !== a.init ? b.init - a.init : b.tie - a.tie));

    let grossPcDamageTaken = 0;
    let roundsPlayed = 0;
    let partyWon = false;

    for (let round = 1; round <= maxRounds; round += 1) {
      roundsPlayed = round;

      for (let oIdx = 0; oIdx < order.length; oIdx += 1) {
        const turn = order[oIdx]!;

        const activeFoes = foes.filter((f) => f.hp > 0);
        const standingPcs = pcs.filter((p) => p.hp > 0 && !p.permanentlyOut);
        const fightingPcs = standingPcs.filter((p) => p.incapacitatedRounds <= 0);

        if (activeFoes.length === 0) {
          partyWon = true;
          break;
        }
        if (standingPcs.length === 0 || fightingPcs.length === 0) {
          partyWon = false;
          break;
        }

        if (turn.side === "pc") {
          const pcState = pcs[turn.idx]!;
          if (pcState.hp <= 0 || pcState.permanentlyOut) continue;
          pcState.acted = true;

          if (pcState.incapacitatedRounds > 0) {
            pcState.incapacitatedRounds -= 1;
            continue;
          }

          const outputPenalty = pcState.debuffedRounds > 0 ? 0.78 : 1.0;
          if (pcState.debuffedRounds > 0) {
            pcState.debuffedRounds -= 1;
          }

          // Healing action if PC has healing capacity and an ally is bloodied or down
          const healAmt = pcState.profile.pc.healingPerRound ?? 0;
          let didHealAction = false;
          if (healAmt > 0) {
            const injuredAlly = pcs
              .filter((p) => !p.permanentlyOut && p.hp < p.maxHp * 0.55)
              .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
            if (injuredAlly) {
              const healed = Math.round(healAmt * (0.85 + 0.30 * nextFloat()));
              injuredAlly.hp = Math.min(injuredAlly.maxHp, Math.max(0, injuredAlly.hp) + healed);
              didHealAction = true;
            }
          }

          // Focus-fire living enemy with lowest remaining HP (realistic party focus fire)
          const targetFoe = activeFoes.sort((a, b) => a.hp - b.hp)[0]!;
          const dprBase = pcState.profile.adjustedDpr * outputPenalty * (didHealAction ? 0.35 : 1.0);
          if (dprBase > 0) {
            const variance = 0.72 + 0.56 * nextFloat();
            targetFoe.hp -= dprBase * variance;
          }

          // Battlefield control / spell suppression
          if (!didHealAction && pcState.profile.controlSuccessProb > 0 && targetFoe.hp > 0) {
            const controlTarget = activeFoes.find((f) => f.hp > 0 && f.staggeredRounds === 0) ?? targetFoe;
            if (nextFloat() < pcState.profile.controlSuccessProb * 0.65) {
              controlTarget.staggeredRounds = Math.max(controlTarget.staggeredRounds, 1);
            }
          }
        } else {
          const foeState = foes[turn.idx]!;
          if (foeState.hp <= 0) continue;

          const isStaggered = foeState.staggeredRounds > 0;
          if (isStaggered) {
            foeState.staggeredRounds -= 1;
          }

          // Check whether to use a signature special ability (Breath Weapon, Fear, etc.)
          let usedSpecial = false;
          if (!isStaggered && foeState.monster.specialAbilities.length > 0) {
            for (let aIdx = 0; aIdx < foeState.monster.specialAbilities.length; aIdx += 1) {
              if ((foeState.abilityUsesLeft[aIdx] ?? 0) <= 0) continue;
              const triggerChance = round === 1 ? 0.90 : 0.55;
              if (nextFloat() > triggerChance) continue;

              const ab = foeState.monster.specialAbilities[aIdx]!;
              foeState.abilityUsesLeft[aIdx] = (foeState.abilityUsesLeft[aIdx] ?? 1) - 1;
              usedSpecial = true;

              const kind = inferSpecialAbilityKind(ab);
              const candidatePcs = standingPcs.slice();
              let targetCount: number;
              if (ab.targetsCount === "all") {
                targetCount = candidatePcs.length;
              } else if (typeof ab.targetsCount === "number") {
                targetCount = Math.min(candidatePcs.length, Math.max(1, Math.trunc(ab.targetsCount)));
              } else if (kind === "fear") {
                targetCount = candidatePcs.length;
              } else if (kind === "aoe-damage") {
                targetCount = Math.min(candidatePcs.length, Math.max(2, Math.ceil(candidatePcs.length * 0.75)));
              } else {
                targetCount = 1;
              }

              // Sample distinct targets
              const chosenTargets: SimPcState[] = [];
              const pool = candidatePcs.slice();
              for (let k = 0; k < targetCount && pool.length > 0; k += 1) {
                const pickIdx = Math.floor(nextFloat() * pool.length);
                chosenTargets.push(pool.splice(pickIdx, 1)[0]!);
              }

              for (let cIdx = 0; cIdx < chosenTargets.length; cIdx += 1) {
                const targetPc = chosenTargets[cIdx]!;
                if (isPcImmuneToAbility(targetPc.profile.pc, ab, kind)) continue;

                const nat = rollD20(nextFloat);
                const saveMod = targetPc.profile.pc.saves[ab.save];
                const passed = nat === 20 ? true : nat === 1 ? false : nat + saveMod >= ab.dc;

                const avgDmg = ab.avgDamage ?? 0;
                if (avgDmg > 0) {
                  let dmg = avgDmg * (0.75 + 0.50 * nextFloat());
                  if (passed) {
                    dmg = ab.save === "ref" && targetPc.profile.pc.evasion ? 0 : dmg * 0.5;
                  }
                  const appliedDmg = Math.max(0, Math.round(dmg));
                  targetPc.hp -= appliedDmg;
                  grossPcDamageTaken += appliedDmg;
                  if (targetPc.hp <= 0) {
                    targetPc.everDowned = true;
                  }
                }

                if (!passed) {
                  if (kind === "death") {
                    targetPc.hp = Math.min(targetPc.hp, 0);
                    targetPc.permanentlyOut = true;
                    targetPc.everDowned = true;
                  } else if (kind === "fear" || kind === "paralysis" || kind === "save-or-suck") {
                    const dur = kind === "fear" ? 3 : 2;
                    targetPc.incapacitatedRounds = Math.max(targetPc.incapacitatedRounds, dur);
                    if (kind === "fear" || kind === "paralysis") {
                      targetPc.everDowned = true;
                    }
                  } else if (kind === "debuff") {
                    targetPc.debuffedRounds = Math.max(targetPc.debuffedRounds, 3);
                  }
                }
              }

              break;
            }
          }

          if (!usedSpecial) {
            // Physical / touch attack routine
            const attacks = isStaggered
              ? foeState.monster.attackBonuses.slice(0, 1)
              : foeState.monster.attackBonuses;

            for (let atkIdx = 0; atkIdx < attacks.length; atkIdx += 1) {
              const currentStanding = pcs.filter((p) => p.hp > 0 && !p.permanentlyOut);
              if (currentStanding.length === 0) break;

              const targetPc = pickWeightedPc(currentStanding, nextFloat);
              const atkBonus = attacks[atkIdx]!;
              const targetAc = foeState.monster.isTouchAttack
                ? targetPc.profile.pc.touchAc
                : targetPc.acted
                  ? targetPc.profile.pc.ac
                  : targetPc.profile.pc.flatFootedAc;

              const nat = rollD20(nextFloat);
              const hit = nat === 20 ? true : nat === 1 ? false : nat + atkBonus >= targetAc;
              if (!hit) continue;

              const missPct = clamp(targetPc.profile.pc.missChancePct ?? 0, 0, 90);
              if (missPct > 0 && nextFloat() * 100 < missPct) continue;

              const critMult = nat === 20 && rollD20(nextFloat) + atkBonus >= targetAc ? 1.8 : 1.0;
              const dmg = Math.max(
                1,
                Math.round(foeState.monster.damagePerHit * (0.80 + 0.40 * nextFloat()) * critMult),
              );
              targetPc.hp -= dmg;
              grossPcDamageTaken += dmg;
              if (targetPc.hp <= 0) {
                targetPc.everDowned = true;
              }
            }
          }
        }
      }

      const activeFoesEnd = foes.some((f) => f.hp > 0);
      const activePcsEnd = pcs.some((p) => p.hp > 0 && !p.permanentlyOut && p.incapacitatedRounds <= 0);
      if (!activeFoesEnd) {
        partyWon = true;
        break;
      }
      if (!activePcsEnd) {
        partyWon = false;
        break;
      }
    }

    const anyDowned = pcs.some((p) => p.everDowned);
    const attritionFrac = partyWon
      ? clamp(grossPcDamageTaken / partyMaxHpTotal, 0, 1)
      : 1.0;

    if (partyWon) {
      wins += 1;
      if (attritionFrac < 0.15 && !anyDowned) {
        cakewalks += 1;
      }
    } else {
      tpks += 1;
    }
    if (anyDowned || !partyWon) {
      trialsWithPcDown += 1;
    }
    totalRounds += roundsPlayed;
    totalAttritionFrac += attritionFrac;
  }

  const winProbability = round4(wins / trials);
  return {
    winProbability,
    winProbabilityPct: round1(winProbability * 100),
    tpkRiskPct: round1((tpks / trials) * 100),
    pcDownRiskPct: round1((trialsWithPcDown / trials) * 100),
    expectedRounds: round1(totalRounds / trials),
    meanHpAttritionPct: round1((totalAttritionFrac / trials) * 100),
    cakewalkRatePct: round1((cakewalks / trials) * 100),
  };
}

/* -------------------------------------------------------------------------- */
/*  Verdict Classification, Zone Distance, and Minimal Monster Tweaks         */
/* -------------------------------------------------------------------------- */

function computeZoneDistance(
  sim: SimulationMetrics,
  zone: EncounterTargetZone,
): number {
  let dist = 0;

  if (sim.winProbability < zone.winProbMin) {
    dist += 3.0 * (zone.winProbMin - sim.winProbability);
  } else if (sim.winProbability > zone.winProbMax) {
    dist += 1.4 * (sim.winProbability - zone.winProbMax);
  }

  if (sim.tpkRiskPct > zone.tpkRiskMaxPct) {
    dist += 3.5 * ((sim.tpkRiskPct - zone.tpkRiskMaxPct) / 100);
  }

  if (sim.pcDownRiskPct > zone.pcDownRiskMaxPct) {
    dist += 1.5 * ((sim.pcDownRiskPct - zone.pcDownRiskMaxPct) / 100);
  }

  if (sim.meanHpAttritionPct < zone.meanHpAttritionMinPct) {
    dist += 2.2 * ((zone.meanHpAttritionMinPct - sim.meanHpAttritionPct) / 100);
  } else if (sim.meanHpAttritionPct > zone.meanHpAttritionMaxPct) {
    dist += 2.2 * ((sim.meanHpAttritionPct - zone.meanHpAttritionMaxPct) / 100);
  }

  if (sim.expectedRounds < zone.expectedRoundsMin) {
    dist += 0.25 * (zone.expectedRoundsMin - sim.expectedRounds);
  } else if (sim.expectedRounds > zone.expectedRoundsMax) {
    dist += 0.15 * (sim.expectedRounds - zone.expectedRoundsMax);
  }

  return round4(dist);
}

export function classifyEncounterVerdict(sim: SimulationMetrics): EncounterDifficultyVerdict {
  if (
    sim.tpkRiskPct >= 25
    || sim.winProbability < 0.70
    || (sim.pcDownRiskPct >= 85 && sim.meanHpAttritionPct >= 75)
  ) {
    return "LETHAL_TPK_RISK";
  }

  if (
    sim.tpkRiskPct >= 10
    || sim.winProbability < 0.85
    || sim.pcDownRiskPct >= 55
    || sim.meanHpAttritionPct >= 62
  ) {
    return "HARD";
  }

  if (
    sim.winProbability >= 0.98
    && sim.tpkRiskPct <= 1
    && sim.pcDownRiskPct <= 8
    && (sim.meanHpAttritionPct < 15 || sim.expectedRounds < 1.8)
  ) {
    return "CAKEWALK";
  }

  if (
    sim.winProbability >= 0.95
    && sim.tpkRiskPct <= 2
    && sim.pcDownRiskPct <= 18
    && sim.meanHpAttritionPct < 24
  ) {
    return "EASY";
  }

  return "BALANCED";
}

function buildScaledMinion(
  referenceMonsters: readonly EncounterMonsterProfile[],
  effectiveApl: number,
  index: number,
): EncounterMonsterProfile {
  const minionCr = clamp(Math.round(effectiveApl - 2), 1, 18);
  const t11 = TABLE_1_1_BY_CR[minionCr]!;
  const ref = referenceMonsters[0];
  const baseName = ref ? `${ref.name} Skirmisher` : `CR ${minionCr} Minion`;
  return {
    id: `tweak-minion-${index}`,
    name: baseName,
    cr: minionCr,
    count: 1,
    hp: t11.hp,
    ac: t11.ac,
    touchAc: Math.min(t11.ac, 11 + Math.floor(minionCr / 4)),
    flatFootedAc: Math.max(10, t11.ac - 2),
    saves: {
      fort: t11.goodSave,
      ref: t11.poorSave + 1,
      will: t11.poorSave,
    },
    attackBonus: t11.highAtk,
    damagePerHit: Math.max(5, Math.round(t11.highDmg * 0.8)),
    attacksPerRound: minionCr >= 8 ? 2 : 1,
    initiative: Math.floor(minionCr / 2),
    isMinion: true,
  };
}

function mergeTemplateDr(
  existing: readonly EncounterMonsterDR[] | undefined,
  addition: EncounterMonsterDR,
): EncounterMonsterDR[] {
  const out = existing ? existing.map((d) => ({ ...d })) : [];
  const addBypass = parseDrBypass(addition);
  const addKey = `${addBypass.logic}:${[...addBypass.traits].sort().join(",")}`;
  const matchIdx = out.findIndex((d) => {
    const cur = parseDrBypass(d);
    return `${cur.logic}:${[...cur.traits].sort().join(",")}` === addKey;
  });
  if (matchIdx >= 0) {
    out[matchIdx] = {
      ...out[matchIdx]!,
      value: Math.max(out[matchIdx]!.value, addition.value),
    };
  } else {
    out.push({ ...addition });
  }
  return out;
}

function mergeTemplateEnergyResistances(
  existing: Readonly<Record<string, number>> | undefined,
  additions: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(existing ?? {})) {
    const key = normalizeDamageTrait(k);
    out[key] = Math.max(out[key] ?? 0, v);
  }
  for (const [k, v] of Object.entries(additions)) {
    const key = normalizeDamageTrait(k);
    out[key] = Math.max(out[key] ?? 0, v);
  }
  return out;
}

function mergeTemplateImmunities(
  existing: readonly string[] | undefined,
  additions: readonly string[],
): string[] {
  const out: string[] = existing ? [...existing] : [];
  const seen = new Set(out.map((s) => s.trim().toLowerCase()));
  for (const item of additions) {
    const norm = item.trim().toLowerCase();
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(item);
    }
  }
  return out;
}

function isStrOrConBasedSpecialAbility(ab: EncounterSpecialAbility): boolean {
  if (ab.abilityKey === "str" || ab.abilityKey === "con") return true;
  if (ab.abilityKey === "dex" || ab.abilityKey === "int" || ab.abilityKey === "wis" || ab.abilityKey === "cha") {
    return false;
  }
  const kind = inferSpecialAbilityKind(ab);
  if (kind === "fear") return false;
  if (ab.save === "will") return false;
  if (ab.save === "fort") return true;
  // Reflex breath weapons / trample / physical AoEs are typically Con/Str-based; exclude obvious spells.
  return /\b(?:breath|trample|stomp|crush|poison|venom|acid|spit|gore|constrict|swallow|disease|stench)\b/i.test(
    ab.name,
  );
}

function expandUndeadImmunities(immunities: readonly string[]): string[] {
  const out = [...immunities];
  if (out.some((i) => i.toLowerCase() === "undead-traits")) {
    for (const trait of ["mind-affecting", "bleed", "poison", "paralysis", "death"]) {
      if (!out.includes(trait)) out.push(trait);
    }
  }
  return out;
}

/**
 * Applies a concrete `EncounterTweakSpec` non-destructively to an encounter's monster roster.
 * Creature template math delegates directly to `monster-templates-engine.ts` (`evaluateTemplateApplication`)
 * so CR/HD/DR/ER/SR, size, AC, attack, save, and Str/Con DC deltas match Bestiary RAW.
 */
export function applyEncounterTweak(
  monsters: readonly EncounterMonsterProfile[],
  tweak: EncounterTweakSpec,
  effectiveApl = 6,
): EncounterMonsterProfile[] {
  let result: EncounterMonsterProfile[] = monsters.map((m) => ({
    ...m,
    saves: { ...m.saves },
    ...(m.iteratives ? { iteratives: [...m.iteratives] } : {}),
    ...(m.specialAbilities
      ? { specialAbilities: m.specialAbilities.map((ab) => ({ ...ab })) }
      : {}),
    ...(m.dr ? { dr: m.dr.map((d) => ({ ...d })) } : {}),
    ...(m.energyResistances ? { energyResistances: { ...m.energyResistances } } : {}),
    ...(m.immunities ? { immunities: [...m.immunities] } : {}),
  }));

  // 1. Remove minions if requested
  if (tweak.minionCountDelta !== undefined && tweak.minionCountDelta < 0) {
    let toRemove = Math.abs(Math.trunc(tweak.minionCountDelta));
    // Prefer removing explicit minions or lowest-CR monsters while keeping at least 1 foe
    const sortedIndices = result
      .map((m, idx) => ({ idx, priority: m.isMinion ? 0 : 1, cr: m.cr }))
      .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.cr - b.cr));

    for (const entry of sortedIndices) {
      if (toRemove <= 0) break;
      const totalRemaining = result.reduce((s, m) => s + Math.max(1, m.count ?? 1), 0);
      if (totalRemaining <= 1) break;
      const target = result[entry.idx]!;
      const currentCount = Math.max(1, target.count ?? 1);
      if (currentCount > 1) {
        const drop = Math.min(toRemove, currentCount - 1, totalRemaining - 1);
        result[entry.idx] = { ...target, count: currentCount - drop };
        toRemove -= drop;
      } else if (result.length > 1) {
        result[entry.idx] = { ...target, count: 0 };
        toRemove -= 1;
      }
    }
    result = result.filter((m) => (m.count ?? 1) > 0);
  }

  // 2. Apply stat/template/DC adjustments (delegating templates to monster-templates-engine.ts)
  result = result.map((m) => {
    const tpl = tweak.templateName;
    const canonicalTplId = tpl ? normalizeTemplateId(tpl) : null;
    const baseHd = m.hd !== undefined && Number.isFinite(m.hd) && m.hd > 0
      ? Math.max(1, Math.trunc(m.hd))
      : Math.max(1, Math.round(m.cr));
    const tplEval = canonicalTplId
      ? evaluateTemplateApplication({
          baseCr: m.cr,
          baseHd,
          baseSize: m.size ?? "med",
          baseCreatureType: m.creatureType ?? "humanoid",
          baseAbilities: m.abilities ?? {},
          templateIds: [canonicalTplId],
        })
      : null;
    const validTpl = tplEval && tplEval.ok ? tplEval : null;

    // Derive exact Bestiary Quick/Rebuild deltas from monster-templates-engine.ts output
    const sizeAcAtkDelta = validTpl ? -validTpl.sizeStepDelta : 0;
    const strModDelta = validTpl ? Math.trunc(validTpl.abilityDeltas.str / 2) : 0;
    const dexModDelta = validTpl ? Math.trunc(validTpl.abilityDeltas.dex / 2) : 0;
    const conModDelta = validTpl && validTpl.abilityScores.con !== null
      ? Math.trunc(validTpl.abilityDeltas.con / 2)
      : 0;
    const wisModDelta = validTpl ? Math.trunc(validTpl.abilityDeltas.wis / 2) : 0;
    const naDelta = validTpl ? validTpl.naturalArmorDelta : 0;

    // Bestiary Quick Rules AC deltas:
    // - Advanced: +2 NA + +2 Dex = +4 AC (Touch +2, FF +2)
    // - Young: -2 NA + +2 Dex + +1 size = +1 AC (Touch +3, FF -1)
    // - Giant: +3 NA - 1 Dex - 1 size = +1 AC (Touch -2, FF +2)
    // - Skeleton: +1 Dex + +1 undead NA = +2 AC
    const computedAcDelta = validTpl
      ? (canonicalTplId === "skeleton"
        ? 2
        : naDelta + dexModDelta + sizeAcAtkDelta)
      : 0;
    const computedTouchAcDelta = validTpl
      ? dexModDelta + sizeAcAtkDelta
      : 0;
    const computedFfAcDelta = validTpl
      ? (canonicalTplId === "skeleton"
        ? 1
        : naDelta + sizeAcAtkDelta)
      : 0;

    const acDelta = tweak.acDelta ?? computedAcDelta;
    const touchAcDelta = tweak.acDelta !== undefined
      ? Math.trunc(tweak.acDelta / 2)
      : computedTouchAcDelta;
    const flatFootedAcDelta = tweak.acDelta !== undefined
      ? tweak.acDelta
      : computedFfAcDelta;

    const hpMult = tweak.hpMultiplier ?? (
      canonicalTplId === "advanced" || canonicalTplId === "giant" ? 1.25
        : canonicalTplId === "young" || canonicalTplId === "skeleton" ? 0.75
          : 1
    );

    const computedAtkDelta = validTpl
      ? (m.isRanged ? dexModDelta + sizeAcAtkDelta : strModDelta + sizeAcAtkDelta)
      : 0;
    const atkDelta = tweak.attackDelta ?? computedAtkDelta;

    const computedDmgDelta = validTpl
      ? (m.isRanged ? 0 : strModDelta)
      : 0;
    const dmgDelta = tweak.damageDelta ?? computedDmgDelta;

    const computedFortDelta = validTpl
      ? (canonicalTplId === "skeleton" ? -2 : canonicalTplId === "zombie" ? -1 : conModDelta)
      : 0;
    const computedRefDelta = validTpl
      ? (canonicalTplId === "skeleton" ? 1 : canonicalTplId === "zombie" ? -1 : dexModDelta)
      : 0;
    const computedWillDelta = validTpl
      ? (canonicalTplId === "skeleton" || canonicalTplId === "zombie" ? 2 : wisModDelta)
      : 0;

    const fortDelta = tweak.saveDelta ?? computedFortDelta;
    const refDelta = tweak.saveDelta ?? computedRefDelta;
    const willDelta = tweak.saveDelta ?? computedWillDelta;

    const updatedCr = tweak.crDelta !== undefined
      ? Math.max(0.25, round1(m.cr + tweak.crDelta))
      : validTpl
        ? (canonicalTplId === "skeleton" || canonicalTplId === "zombie"
          ? Math.max(0.25, round1(m.cr + (m.cr > 1 ? -1 : 0)))
          : Math.max(0.25, round1(validTpl.newCr)))
        : m.cr;

    let updatedDr = m.dr;
    let updatedEr = m.energyResistances;
    let updatedSr = m.sr;
    let updatedImmunities = m.immunities;
    let updatedAttacksPerRound = m.attacksPerRound;
    let updatedInitiative = m.initiative;

    if (validTpl) {
      for (const drEntry of validTpl.dr) {
        if (drEntry.value > 0) {
          const bypassStr = drEntry.bypassTraits.length > 0
            ? drEntry.bypassTraits.join(drEntry.bypassLogic === "and" ? " and " : " or ")
            : "-";
          updatedDr = mergeTemplateDr(updatedDr, {
            value: drEntry.value,
            bypass: bypassStr,
          });
        }
      }
      if (Object.keys(validTpl.energyResistance).length > 0) {
        updatedEr = mergeTemplateEnergyResistances(updatedEr, validTpl.energyResistance);
      }
      if (validTpl.spellResistance !== null && validTpl.spellResistance > 0) {
        updatedSr = Math.max(m.sr ?? 0, validTpl.spellResistance);
      }
      if (validTpl.immunities.length > 0) {
        updatedImmunities = mergeTemplateImmunities(
          updatedImmunities,
          expandUndeadImmunities(validTpl.immunities),
        );
      }
      if (canonicalTplId === "zombie") {
        updatedAttacksPerRound = 1;
        updatedInitiative = (m.initiative ?? 0) - 1;
      } else if (dexModDelta !== 0 && updatedInitiative !== undefined) {
        updatedInitiative = updatedInitiative + dexModDelta;
      }
    }

    const updatedSpecials = m.specialAbilities?.map((ab) => {
      if (tweak.targetAbilityName && ab.name !== tweak.targetAbilityName && tpl === undefined) {
        return ab;
      }
      const isTargeted = !tweak.targetAbilityName || ab.name === tweak.targetAbilityName;
      let templateDcShift = 0;
      if (validTpl) {
        if (canonicalTplId === "advanced") {
          templateDcShift = 2; // +4 to all 6 abilities -> +2 to all special DCs
        } else if (canonicalTplId === "giant") {
          // Bestiary p. 295: Giant (+4 Str, +4 Con) only raises Str/Con-based DCs, not Cha/Wis/Int.
          templateDcShift = isStrOrConBasedSpecialAbility(ab) ? 2 : 0;
        } else if (canonicalTplId === "young") {
          // Bestiary p. 295: Young (-4 Str, -4 Con) only lowers Str/Con-based DCs.
          templateDcShift = isStrOrConBasedSpecialAbility(ab) ? -2 : 0;
        }
      }
      const dcShift = isTargeted
        ? (tweak.dcDelta ?? templateDcShift)
        : templateDcShift;
      const avgDmgMult = canonicalTplId === "young"
        ? 0.85
        : canonicalTplId === "advanced" || canonicalTplId === "giant"
          ? 1.15
          : 1.0;
      return {
        ...ab,
        dc: Math.max(10, Math.round(ab.dc + dcShift)),
        ...(ab.avgDamage !== undefined
          ? { avgDamage: Math.max(3, Math.round(ab.avgDamage * avgDmgMult)) }
          : {}),
      };
    });

    const updatedName = tpl
      ? `${tpl} ${m.name}`
      : m.name;

    return {
      ...m,
      name: updatedName,
      cr: updatedCr,
      ...(validTpl && m.size !== undefined ? { size: validTpl.newSize } : {}),
      hp: Math.max(4, Math.round(m.hp * hpMult)),
      ac: Math.max(8, Math.round(m.ac + acDelta)),
      ...(m.touchAc !== undefined ? { touchAc: Math.max(6, Math.round(m.touchAc + touchAcDelta)) } : {}),
      ...(m.flatFootedAc !== undefined ? { flatFootedAc: Math.max(8, Math.round(m.flatFootedAc + flatFootedAcDelta)) } : {}),
      saves: {
        fort: m.saves.fort + fortDelta,
        ref: m.saves.ref + refDelta,
        will: m.saves.will + willDelta,
      },
      attackBonus: m.attackBonus + atkDelta,
      ...(m.iteratives ? { iteratives: m.iteratives.map((b) => b + atkDelta) } : {}),
      ...(updatedAttacksPerRound !== undefined ? { attacksPerRound: updatedAttacksPerRound } : {}),
      ...(updatedInitiative !== undefined ? { initiative: updatedInitiative } : {}),
      ...(m.damagePerHit !== undefined
        ? { damagePerHit: Math.max(2, round1(m.damagePerHit + dmgDelta)) }
        : {}),
      ...(m.dpr !== undefined
        ? { dpr: Math.max(2, round1(m.dpr * (dmgDelta >= 0 ? 1 + dmgDelta * 0.08 : Math.max(0.5, 1 + dmgDelta * 0.08)))) }
        : {}),
      ...(updatedDr !== undefined ? { dr: updatedDr } : {}),
      ...(updatedEr !== undefined ? { energyResistances: updatedEr } : {}),
      ...(updatedSr !== undefined ? { sr: updatedSr } : {}),
      ...(updatedImmunities !== undefined ? { immunities: updatedImmunities } : {}),
      ...(updatedSpecials ? { specialAbilities: updatedSpecials } : {}),
    };
  });

  // 3. Add minions if requested
  if (tweak.minionCountDelta !== undefined && tweak.minionCountDelta > 0) {
    const toAdd = Math.trunc(tweak.minionCountDelta);
    const minion = buildScaledMinion(monsters, effectiveApl, 1);
    result.push({ ...minion, count: toAdd });
  }

  return result;
}

function buildCandidateTweaks(
  direction: "escalate" | "dial_back",
  monsters: readonly EncounterMonsterProfile[],
  weakSaves: readonly WeakSaveVulnerability[],
): EncounterTweakSpec[] {
  const totalMonsters = monsters.reduce((s, m) => s + Math.max(1, m.count ?? 1), 0);

  if (direction === "escalate") {
    return [
      {
        id: "boost-ac-hp",
        kind: "boost-ac-hp",
        label: "+2 AC / +15% HP",
        direction: "escalate",
        complexityCost: 1.0,
        description: "Add +2 AC and +15% HP to existing foes to extend combat without adding tokens.",
        acDelta: 2,
        hpMultiplier: 1.15,
      },
      {
        id: "apply-advanced-template",
        kind: "apply-advanced-template",
        label: "Apply Advanced template",
        direction: "escalate",
        complexityCost: 1.3,
        description: "Apply the PF1e Advanced simple template (+4 AC, +2 attack/damage/saves/DCs, +25% HP, +1 CR).",
        templateName: "Advanced",
      },
      {
        id: "add-2-minions",
        kind: "add-2-minions",
        label: "Add 2 minions",
        direction: "escalate",
        complexityCost: 1.5,
        description: "Add 2 APL-2 skirmisher minions to balance action economy without spiking boss DCs.",
        minionCountDelta: 2,
      },
      {
        id: "advanced-and-minions",
        kind: "advanced-and-minions",
        label: "Apply Advanced template + add 2 minions",
        direction: "escalate",
        complexityCost: 2.2,
        description: "Apply the Advanced template to lead foes and add 2 skirmisher minions.",
        templateName: "Advanced",
        minionCountDelta: 2,
      },
      {
        id: "major-escalation",
        kind: "major-escalation",
        label: "+3 AC / +50% HP / +3 Attack + add 2 minions",
        direction: "escalate",
        complexityCost: 3.0,
        description: "Reinforce severely outmatched encounters with +3 AC, +50% HP, +3 attack, and 2 minions.",
        acDelta: 3,
        hpMultiplier: 1.5,
        attackDelta: 3,
        damageDelta: 4,
        saveDelta: 2,
        dcDelta: 2,
        minionCountDelta: 2,
      },
    ];
  }

  // Dial-back candidates
  const candidates: EncounterTweakSpec[] = [];
  const topWeakSave = weakSaves.find((v) => v.failPct >= 55);

  if (topWeakSave) {
    const newDc = Math.max(10, topWeakSave.dc - 3);
    candidates.push({
      id: "lower-special-dc",
      kind: "lower-special-dc",
      label: `Swap ${topWeakSave.abilityName} DC ${topWeakSave.dc} -> ${newDc}`,
      direction: "dial_back",
      complexityCost: 0.9,
      description: `Lower ${topWeakSave.monsterName}'s ${topWeakSave.abilityName} DC from ${topWeakSave.dc} to ${newDc} to cut weak-save wipe spikes.`,
      targetAbilityName: topWeakSave.abilityName,
      dcDelta: newDc - topWeakSave.dc,
    });
  }

  candidates.push({
    id: "trim-ac-hp-atk",
    kind: "trim-ac-hp-atk",
    label: "-2 AC / -15% HP / -2 Attack",
    direction: "dial_back",
    complexityCost: 1.1,
    description: "Trim monster AC by 2, HP by 15%, and attack bonus by 2 while keeping the monster identity intact.",
    acDelta: -2,
    hpMultiplier: 0.85,
    attackDelta: -2,
    damageDelta: -2,
  });

  if (totalMonsters > 1) {
    const removeCount = totalMonsters >= 4 ? 2 : 1;
    candidates.push({
      id: "remove-minion",
      kind: "remove-minion",
      label: removeCount === 1 ? "Remove 1 minion" : `Remove ${removeCount} minions`,
      direction: "dial_back",
      complexityCost: 1.2,
      description: `Remove ${removeCount} supporting ${removeCount === 1 ? "foe" : "foes"} to ease incoming action economy and flanking pressure.`,
      minionCountDelta: -removeCount,
    });
  }

  candidates.push({
    id: "apply-young-template",
    kind: "apply-young-template",
    label: "Apply Young template",
    direction: "dial_back",
    complexityCost: 1.4,
    description: "Apply the PF1e Young simple template (+1 AC, +2 Ref, -2 Fort, -1 melee attack, -2 melee dmg, -25% HP, -1 CR).",
    templateName: "Young",
  });

  if (topWeakSave) {
    const newDc = Math.max(10, topWeakSave.dc - 3);
    candidates.push({
      id: "lower-dc-and-young",
      kind: "lower-dc-and-young",
      label: `Swap ${topWeakSave.abilityName} DC ${topWeakSave.dc} -> ${newDc} + apply Young template`,
      direction: "dial_back",
      complexityCost: 1.9,
      description: `Lower ${topWeakSave.abilityName} DC to ${newDc} and apply the Young template (-25% HP, -1 CR).`,
      templateName: "Young",
      targetAbilityName: topWeakSave.abilityName,
      dcDelta: newDc - topWeakSave.dc,
    });
  }

  candidates.push({
    id: "major-dial-back",
    kind: "major-dial-back",
    label: "Apply Young template + -35% HP / -3 Attack / -4 DCs",
    direction: "dial_back",
    complexityCost: 2.8,
    description: "Substantially tone down an extreme encounter with Young template, -35% HP, -3 attack, and -4 save DCs.",
    templateName: "Young",
    acDelta: -3,
    hpMultiplier: 0.65,
    attackDelta: -3,
    damageDelta: -5,
    saveDelta: -2,
    dcDelta: -4,
    crDelta: -2,
    ...(totalMonsters > 1 ? { minionCountDelta: -1 } : {}),
  });

  return candidates;
}

function buildSpotlightTips(
  spotlightGini: number,
  spotlightHogs: readonly string[],
  sidelinedPcs: readonly string[],
  members: readonly MemberSpotlightMetric[],
  targetGiniMax: number,
): string[] {
  const tips: string[] = [];

  if (spotlightHogs.length === 0 && spotlightGini <= targetGiniMax && sidelinedPcs.length === 0) {
    return tips;
  }

  if (spotlightHogs.length > 0 || spotlightGini > targetGiniMax) {
    const topName = spotlightHogs[0]
      ?? [...members].sort((a, b) => b.outputShare - a.outputShare)[0]?.pcName
      ?? "Top PC";
    const topMember = members.find((m) => m.pcName === topName);
    const shareText = topMember ? `${topMember.outputSharePct.toFixed(0)}%` : "a disproportionate share";
    tips.push(
      `Spotlight concentration (Gini ${spotlightGini.toFixed(2)}): ${topName} carries ${shareText} of party output. Add split-arena objectives or secondary threats instead of raising global AC/DCs.`,
    );
  }

  for (let i = 0; i < sidelinedPcs.length; i += 1) {
    const name = sidelinedPcs[i]!;
    const member = members.find((m) => m.pcName === name);
    if (!member) continue;
    if (member.role === "controller") {
      tips.push(`Elevate ${name}: include clustered low-Will minions or non-SR foes for control spells.`);
    } else if (member.role === "support") {
      tips.push(`Elevate ${name}: use status conditions or spread damage that reward buffs and healing.`);
    } else if (member.role === "flanker") {
      tips.push(`Elevate ${name}: include rear-line casters and non-precision-immune targets to flank.`);
    } else {
      tips.push(`Elevate ${name}: place a dedicated frontline target or tactical lane suited to a ${member.role}.`);
    }
  }

  return tips;
}

/* -------------------------------------------------------------------------- */
/*  Public Entrypoint: evaluateEncounterBalance                               */
/* -------------------------------------------------------------------------- */

/**
 * Evaluates a live Foundry party against an encounter, diagnosing difficulty,
 * weak-save lethality, spotlight Gini imbalance, and minimal verified monster tweaks.
 */
export function evaluateEncounterBalance(
  party: readonly PartyMemberProfile[],
  monsters: readonly EncounterMonsterProfile[],
  options: EvaluateEncounterOptions = {},
): EncounterBalanceReport {
  const targetBand: TargetDifficultyBand = options.targetBand ?? "BALANCED";
  const targetZone: EncounterTargetZone = Object.freeze({
    ...TARGET_ZONES_BY_BAND[targetBand],
    ...(options.targetZone ?? {}),
  });
  const trials = Math.max(40, Math.min(2000, Math.trunc(options.trials ?? 240)));
  const seed = options.seed ?? 202605;
  const maxRounds = Math.max(6, Math.min(40, Math.trunc(options.maxRounds ?? 20)));
  const includeTweakSuggestions = options.includeTweakSuggestions ?? true;

  const { averageLevel, effectiveApl } = computeEffectiveApl(party);
  const expanded = expandEncounterMonsters(monsters);
  const totalXp = expanded.reduce((sum, m) => sum + crToXp(m.cr), 0);
  const encounterCr = xpToEncounterCr(totalXp);

  const { weakSaveVulnerabilities, threatWarnings } = auditPartyVulnerabilities(
    party,
    monsters,
    expanded,
  );
  const pcProfiles = computePcCombatProfiles(party, expanded);

  // Spotlight Gini & per-PC share analysis
  const totalOutput = pcProfiles.reduce((s, p) => s + p.effectiveOutput, 0);
  const equalShare = party.length > 0 ? 1 / party.length : 1;
  const spotlightGini = computeGini(pcProfiles.map((p) => p.effectiveOutput));
  const spotlightHogs: string[] = [];
  const sidelinedPcs: string[] = [];

  const memberSpotlight: MemberSpotlightMetric[] = pcProfiles.map((p) => {
    const share = totalOutput > 0 ? p.effectiveOutput / totalOutput : equalShare;
    const isHog = party.length >= 2 && (
      share > 0.50 || (party.length >= 4 && share > 0.42 && spotlightGini > targetZone.spotlightGiniMax)
    );
    const isSidelined = party.length >= 2 && share < 0.50 * equalShare;
    if (isHog) spotlightHogs.push(p.pc.name);
    if (isSidelined) sidelinedPcs.push(p.pc.name);

    return {
      pcId: p.pc.id,
      pcName: p.pc.name,
      role: p.role,
      adjustedDpr: p.adjustedDpr,
      controlOutput: p.controlOutput,
      supportOutput: p.supportOutput,
      effectiveOutput: p.effectiveOutput,
      outputShare: round4(share),
      outputSharePct: round1(share * 100),
      status: isHog ? "SPOTLIGHT_HOG" : isSidelined ? "SIDELINED" : "BALANCED",
    };
  });

  const maxMemberOutputSharePct = memberSpotlight.length > 0
    ? Math.max(...memberSpotlight.map((m) => m.outputSharePct))
    : 0;
  const spotlightImbalanced =
    party.length >= 2 && (spotlightGini > targetZone.spotlightGiniMax || spotlightHogs.length > 0);
  const spotlightTips = buildSpotlightTips(
    spotlightGini,
    spotlightHogs,
    sidelinedPcs,
    memberSpotlight,
    targetZone.spotlightGiniMax,
  );

  // Baseline deterministic combat simulation
  const baselineSim = simulateEncounterTrials(
    party,
    expanded,
    pcProfiles,
    trials,
    seed,
    maxRounds,
  );
  const verdict = classifyEncounterVerdict(baselineSim);
  const zoneDistance = computeZoneDistance(baselineSim, targetZone);
  const inTargetBand = verdict === targetBand || zoneDistance <= 0.08;

  // Minimal Monster Tweak search when outside target difficulty band
  const tweakSuggestions: EncounterTweakSuggestion[] = [];
  if (includeTweakSuggestions && !inTargetBand && party.length > 0 && monsters.length > 0) {
    const isTooLethal =
      verdict === "LETHAL_TPK_RISK"
      || (verdict === "HARD" && targetBand !== "HARD")
      || baselineSim.tpkRiskPct > targetZone.tpkRiskMaxPct
      || baselineSim.winProbability < targetZone.winProbMin;
    const direction: "escalate" | "dial_back" = isTooLethal ? "dial_back" : "escalate";

    const candidates = buildCandidateTweaks(direction, monsters, weakSaveVulnerabilities);
    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i]!;
      const tweakedMonsters = applyEncounterTweak(monsters, cand, effectiveApl);
      const tweakedExpanded = expandEncounterMonsters(tweakedMonsters);
      const tweakedProfiles = computePcCombatProfiles(party, tweakedExpanded);
      const tweakedSim = simulateEncounterTrials(
        party,
        tweakedExpanded,
        tweakedProfiles,
        trials,
        seed,
        maxRounds,
      );
      const projVerdict = classifyEncounterVerdict(tweakedSim);
      const projDist = computeZoneDistance(tweakedSim, targetZone);
      const projInBand = projVerdict === targetBand || projDist <= 0.08;

      tweakSuggestions.push({
        ...cand,
        projectedVerdict: projVerdict,
        projectedWinProbability: tweakedSim.winProbability,
        projectedWinProbabilityPct: tweakedSim.winProbabilityPct,
        projectedTpkRiskPct: tweakedSim.tpkRiskPct,
        projectedPcDownRiskPct: tweakedSim.pcDownRiskPct,
        projectedExpectedRounds: tweakedSim.expectedRounds,
        projectedMeanHpAttritionPct: tweakedSim.meanHpAttritionPct,
        inTargetBand: projInBand,
        zoneDistance: projDist,
        tpkRiskDeltaPct: round1(tweakedSim.tpkRiskPct - baselineSim.tpkRiskPct),
        winProbabilityDeltaPct: round1(tweakedSim.winProbabilityPct - baselineSim.winProbabilityPct),
      });
    }

    // Prioritize tweaks that land in the target band with lowest complexity, else smallest zone distance
    tweakSuggestions.sort((a, b) => {
      if (a.inTargetBand !== b.inTargetBand) return a.inTargetBand ? -1 : 1;
      if (a.inTargetBand && b.inTargetBand) {
        return a.complexityCost - b.complexityCost;
      }
      if (Math.abs(a.zoneDistance - b.zoneDistance) > 0.03) {
        return a.zoneDistance - b.zoneDistance;
      }
      return a.complexityCost - b.complexityCost;
    });
  }

  const recommendedTweak = tweakSuggestions[0] ?? null;

  return {
    partySize: party.length,
    averagePartyLevel: averageLevel,
    effectiveApl,
    totalMonsterCount: expanded.length,
    encounterCr,
    encounterXp: totalXp,
    targetBand,
    targetZone,
    verdict,
    inTargetBand,
    zoneDistance,
    winProbability: baselineSim.winProbability,
    winProbabilityPct: baselineSim.winProbabilityPct,
    tpkRiskPct: baselineSim.tpkRiskPct,
    pcDownRiskPct: baselineSim.pcDownRiskPct,
    expectedRounds: baselineSim.expectedRounds,
    meanHpAttritionPct: baselineSim.meanHpAttritionPct,
    cakewalkRatePct: baselineSim.cakewalkRatePct,
    weakSaveVulnerabilities,
    threatWarnings,
    spotlightGini,
    spotlightImbalanced,
    maxMemberOutputSharePct: round1(maxMemberOutputSharePct),
    spotlightHogs,
    sidelinedPcs,
    memberSpotlight,
    spotlightTips,
    recommendedTweak,
    tweakSuggestions,
    trialsSimulated: trials,
    seed,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    originalBookVerified: DEFAULT_PROVENANCE.originalBookVerified,
  };
}
