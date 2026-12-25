/**
 * PF1e-Next GM-Only Party Monitor HUD & On-Demand Encounter Balance Analyzer
 * (`module/ux-next/apps/party-monitor.ts`).
 *
 * Progressive Disclosure & Zero Clutter invariants:
 * - Strictly GM-only (`viewerIsGm: false` returns an unauthorized empty context).
 * - Default Party Monitor view renders scannable tabular PC rows (`Name`, `HP bar`,
 *   `AC / T / FF`, `Fort / Ref / Will`, `Perc / SM`, and active short condition chips
 *   ONLY when present) plus 1-click Secret Group Roll triggers.
 * - Secret Group Rolls (`Perception`, `Sense Motive`, `Stealth`, `Will`) enforce
 *   GM-only blind privacy flags (`gmOnly: true`, `blind: true`, `whisperTo: "gm"`,
 *   `visibleToPlayers: false`) and deterministic injectable RNG for tests.
 * - Encounter Balance Check lives in an opt-in tab powered by `encounter-tuner.ts`
 *   so balance analysis never crowds live table play.
 * - Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import type { BenchpressingRole } from "../../engine/benchpressing-advisor";
import { DEFAULT_PROVENANCE, type SaveKey } from "../../engine/types";
import { formatSignedBonus } from "../../combat-next/strike-factory";
import {
  evaluateEncounterBalance,
  type EncounterBalanceReport,
  type EncounterDifficultyVerdict,
  type EncounterMonsterProfile,
  type EncounterTweakSuggestion,
  type EvaluateEncounterOptions,
  type MemberSpotlightMetric,
  type PartyMemberProfile,
  type WeakSaveVulnerability,
} from "../../combat-next/encounter-tuner";
import type { EncounterStrategyBrief } from "../../combat-next/tactical-ai/index";

export const PARTY_MONITOR_TEMPLATE =
  "systems/pf1-next/templates/ux-next/party-monitor.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` dockable GM app configuration contract.
 */
export const PARTY_MONITOR_APP_CONFIG = Object.freeze({
  id: "pf1-next-party-monitor",
  template: PARTY_MONITOR_TEMPLATE,
  gmOnly: true,
  dockable: true,
  classes: Object.freeze(["pf1-next-party-monitor", "themed"]),
});

export const SECRET_GROUP_ROLL_KEYS = [
  "perception",
  "sense-motive",
  "stealth",
  "will",
] as const;

export type PrimarySecretGroupRollKey = (typeof SECRET_GROUP_ROLL_KEYS)[number];
export type SecretGroupRollKey = PrimarySecretGroupRollKey | "fort" | "ref";

export type PartyMonitorTab = "party" | "tuner";

const ROLL_META: Readonly<
  Record<SecretGroupRollKey, { readonly label: string; readonly shortLabel: string; readonly isSave: boolean }>
> = Object.freeze({
  perception: { label: "Perception", shortLabel: "Perc", isSave: false },
  "sense-motive": { label: "Sense Motive", shortLabel: "SM", isSave: false },
  stealth: { label: "Stealth", shortLabel: "Stealth", isSave: false },
  will: { label: "Will Save", shortLabel: "Will", isSave: true },
  fort: { label: "Fortitude Save", shortLabel: "Fort", isSave: true },
  ref: { label: "Reflex Save", shortLabel: "Ref", isSave: true },
});

const VERDICT_DISPLAY: Readonly<
  Record<EncounterDifficultyVerdict, { readonly label: string; readonly tone: string }>
> = Object.freeze({
  CAKEWALK: { label: "Cakewalk", tone: "cakewalk" },
  EASY: { label: "Easy", tone: "easy" },
  BALANCED: { label: "Balanced", tone: "balanced" },
  HARD: { label: "Hard", tone: "hard" },
  LETHAL_TPK_RISK: { label: "Lethal (TPK Risk)", tone: "lethal" },
});

/* -------------------------------------------------------------------------- */
/*  Deterministic Injectable RNG                                              */
/* -------------------------------------------------------------------------- */

export interface PartyRollRng {
  /** Returns an integer in [1, sides]. */
  rollDie(sides: number): number;
}

export type PartyRollRngInput = PartyRollRng | (() => number);

/**
 * Deterministic sequence roller for unit tests and replay verification.
 */
export function createPartySequenceRng(rolls: readonly number[]): PartyRollRng {
  let index = 0;
  return {
    rollDie(sides: number): number {
      if (index >= rolls.length) {
        throw new Error(
          `Party Monitor RNG sequence exhausted after ${rolls.length} roll(s) (requested d${sides}).`,
        );
      }
      const value = Math.trunc(rolls[index]!);
      index += 1;
      if (value < 1 || value > sides) {
        throw new Error(`Rolled value ${value} is out of bounds for d${sides}.`);
      }
      return value;
    },
  };
}

/**
 * Deterministic Mulberry32 PRNG for reproducible group rolls.
 */
export function createPartySeededRng(seed: number): PartyRollRng {
  let state = seed >>> 0;
  return {
    rollDie(sides: number): number {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return Math.floor(u * sides) + 1;
    },
  };
}

function normalizeRng(rng?: PartyRollRngInput): PartyRollRng {
  if (!rng) {
    return {
      rollDie(sides: number): number {
        return Math.floor(Math.random() * sides) + 1;
      },
    };
  }
  if (typeof rng === "function") {
    return {
      rollDie(sides: number): number {
        const u = Math.max(0, Math.min(0.999999999999, rng()));
        return Math.floor(u * sides) + 1;
      },
    };
  }
  return rng;
}

/* -------------------------------------------------------------------------- */
/*  Public Input Contracts                                                    */
/* -------------------------------------------------------------------------- */

export interface PartyConditionInput {
  readonly id: string;
  readonly label?: string;
}

export interface PartyMonitorMemberInput {
  readonly id: string;
  readonly name: string;
  readonly img?: string | null;
  readonly level: number;
  readonly role?: BenchpressingRole;
  readonly hp: {
    readonly current: number;
    readonly max: number;
    readonly temp?: number;
  };
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly skills: {
    readonly perception: number;
    readonly senseMotive: number;
    readonly stealth?: number;
  };
  readonly conditions?: readonly (string | PartyConditionInput)[];
  readonly initiative?: number;
  readonly dpr?: number;
  readonly attackBonus?: number;
  readonly attacksPerRound?: number;
  readonly primarySpellDc?: number | null;
  readonly primarySpellSave?: SaveKey;
  readonly casterLevel?: number;
  readonly spellPenetrationBonus?: number;
  readonly bypassesSr?: boolean;
  readonly healingPerRound?: number;
  readonly controlImpactScore?: number;
  readonly damageTypes?: readonly string[];
  readonly attackBypassTraits?: readonly string[];
  readonly weaponEnhancement?: number;
  readonly immunities?: readonly string[];
  readonly missChancePct?: number;
  readonly evasion?: boolean;
}

export interface RunSecretGroupRollOptions {
  readonly dc?: number | null;
  readonly rng?: PartyRollRngInput;
}

export interface SecretGroupRollEntry {
  readonly pcId: string;
  readonly pcName: string;
  readonly natural: number;
  readonly modifier: number;
  readonly modifierFormatted: string;
  readonly total: number;
  readonly passed: boolean | null;
  readonly outcomeLabel: string | null;
  readonly autoResult: "nat1-fail" | "nat20-pass" | null;
}

export interface SecretGroupRollResult {
  readonly rollKey: SecretGroupRollKey;
  readonly label: string;
  readonly isSave: boolean;
  readonly dc: number | null;
  readonly hasDc: boolean;
  /** GM-only privacy invariants — secret group rolls never reveal to players. */
  readonly gmOnly: true;
  readonly blind: true;
  readonly whisperTo: "gm";
  readonly visibleToPlayers: false;
  readonly entries: readonly SecretGroupRollEntry[];
  readonly highestTotal: number | null;
  readonly lowestTotal: number | null;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  View Model Contracts                                                      */
/* -------------------------------------------------------------------------- */

export interface PartyConditionChipView {
  readonly id: string;
  readonly label: string;
}

export interface PartyMonitorPcRow {
  readonly id: string;
  readonly name: string;
  readonly img: string | null;
  readonly level: number;
  readonly levelLabel: string;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpTemp: number;
  readonly hasTempHp: boolean;
  readonly hpPct: number;
  readonly hpStatus: "healthy" | "bloodied" | "critical" | "down";
  readonly ac: number;
  readonly touchAc: number;
  readonly flatFootedAc: number;
  readonly fortFormatted: string;
  readonly refFormatted: string;
  readonly willFormatted: string;
  readonly perceptionFormatted: string;
  readonly senseMotiveFormatted: string;
  readonly stealthFormatted: string;
  readonly conditions: readonly PartyConditionChipView[];
  readonly hasConditions: boolean;
}

export interface SecretGroupRollButtonView {
  readonly key: PrimarySecretGroupRollKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly ariaLabel: string;
}

export interface EncounterTunerPanelView {
  readonly encounterName: string | null;
  readonly monsterSummary: string;
  readonly verdict: EncounterDifficultyVerdict;
  readonly verdictLabel: string;
  readonly verdictTone: string;
  readonly inTargetBand: boolean;
  readonly winProbabilityPct: number;
  readonly tpkRiskPct: number;
  readonly pcDownRiskPct: number;
  readonly expectedRounds: number;
  readonly meanHpAttritionPct: number;
  readonly encounterCr: number;
  readonly effectiveApl: number;
  readonly spotlightGini: number;
  readonly spotlightGiniFormatted: string;
  readonly spotlightImbalanced: boolean;
  readonly spotlightHogs: readonly string[];
  readonly memberSpotlight: readonly MemberSpotlightMetric[];
  readonly spotlightTips: readonly string[];
  readonly hasSpotlightTips: boolean;
  readonly weakSaveVulnerabilities: readonly WeakSaveVulnerability[];
  readonly hasWeakSaveVulnerabilities: boolean;
  readonly threatWarnings: readonly {
    readonly severity: "HIGH" | "MODERATE";
    readonly message: string;
  }[];
  readonly hasThreatWarnings: boolean;
  readonly recommendedTweak: EncounterTweakSuggestion | null;
  readonly tweakSuggestions: readonly EncounterTweakSuggestion[];
  readonly hasTweakSuggestions: boolean;
  readonly strategyBrief: EncounterStrategyBrief | null;
  readonly hasStrategyBrief: boolean;
  readonly report: EncounterBalanceReport;
  readonly original_book_verified: false;
}

export interface PreparePartyMonitorContextInput {
  readonly members: readonly PartyMonitorMemberInput[];
  readonly viewerIsGm?: boolean;
  readonly activeTab?: PartyMonitorTab;
  readonly lastGroupRoll?: SecretGroupRollResult | null;
  readonly encounterName?: string | null;
  readonly encounterMonsters?: readonly EncounterMonsterProfile[];
  readonly encounterOptions?: EvaluateEncounterOptions;
  /** Optional precomputed report to avoid re-running simulation during re-render. */
  readonly encounterReport?: EncounterBalanceReport | null;
  /** Optional GM-only pre-encounter tactical strategy brief. */
  readonly encounterStrategyBrief?: EncounterStrategyBrief | null;
}

export interface PartyMonitorContext {
  readonly authorized: boolean;
  readonly gmOnly: true;
  readonly activeTab: PartyMonitorTab;
  readonly isPartyTab: boolean;
  readonly isTunerTab: boolean;
  readonly partySize: number;
  readonly rows: readonly PartyMonitorPcRow[];
  readonly hasRows: boolean;
  readonly secretRollButtons: readonly SecretGroupRollButtonView[];
  readonly showKnowledgeButton: boolean;
  readonly lastGroupRoll: SecretGroupRollResult | null;
  readonly hasLastGroupRoll: boolean;
  readonly hasEncounterConfigured: boolean;
  readonly encounterTuner: EncounterTunerPanelView | null;
  readonly hasEncounterTuner: boolean;
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Helpers & Secret Group Roll Engine                                        */
/* -------------------------------------------------------------------------- */

function formatConditionLabel(raw: string | PartyConditionInput): PartyConditionChipView {
  if (typeof raw === "string") {
    const clean = raw.trim();
    const label = clean
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((part) => `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`)
      .join(" ");
    return { id: clean.toLowerCase(), label };
  }
  const label = raw.label?.trim()
    || raw.id
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((part) => `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`)
      .join(" ");
  return { id: raw.id.trim().toLowerCase(), label };
}

function getMemberRollModifier(
  member: PartyMonitorMemberInput,
  rollKey: SecretGroupRollKey,
): number {
  switch (rollKey) {
    case "perception":
      return member.skills.perception;
    case "sense-motive":
      return member.skills.senseMotive;
    case "stealth":
      return member.skills.stealth ?? 0;
    case "will":
      return member.saves.will;
    case "fort":
      return member.saves.fort;
    case "ref":
      return member.saves.ref;
  }
}

/**
 * Executes a 1-click GM-only blind Secret Group Roll across all party PCs.
 *
 * Enforces PF1e RAW:
 * - Saving throws (`will`, `fort`, `ref`) auto-fail on natural 1 and auto-succeed on natural 20.
 * - Skill checks (`perception`, `sense-motive`, `stealth`) do not auto-fail on 1 or auto-succeed on 20.
 * - Privacy contract is strictly GM-only (`gmOnly: true`, `blind: true`, `whisperTo: "gm"`, `visibleToPlayers: false`).
 */
export function runSecretGroupRoll(
  members: readonly PartyMonitorMemberInput[],
  rollKey: SecretGroupRollKey,
  options: RunSecretGroupRollOptions = {},
): SecretGroupRollResult {
  const rng = normalizeRng(options.rng);
  const meta = ROLL_META[rollKey];
  const dc = options.dc !== undefined && options.dc !== null && Number.isFinite(options.dc)
    ? Math.trunc(options.dc)
    : null;
  const hasDc = dc !== null;

  const entries: SecretGroupRollEntry[] = [];
  let passedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < members.length; i += 1) {
    const member = members[i]!;
    const natural = rng.rollDie(20);
    const modifier = Math.trunc(getMemberRollModifier(member, rollKey));
    const total = natural + modifier;

    let passed: boolean | null = null;
    let autoResult: SecretGroupRollEntry["autoResult"] = null;
    let outcomeLabel: string | null = null;

    if (dc !== null) {
      if (meta.isSave && natural === 1) {
        passed = false;
        autoResult = "nat1-fail";
        outcomeLabel = "Fail (Nat 1)";
      } else if (meta.isSave && natural === 20) {
        passed = true;
        autoResult = "nat20-pass";
        outcomeLabel = "Pass (Nat 20)";
      } else {
        passed = total >= dc;
        outcomeLabel = passed ? "Pass" : "Fail";
      }
      if (passed) passedCount += 1;
      else failedCount += 1;
    }

    entries.push({
      pcId: member.id,
      pcName: member.name,
      natural,
      modifier,
      modifierFormatted: formatSignedBonus(modifier),
      total,
      passed,
      outcomeLabel,
      autoResult,
    });
  }

  const totals = entries.map((e) => e.total);
  return {
    rollKey,
    label: meta.label,
    isSave: meta.isSave,
    dc,
    hasDc,
    gmOnly: true,
    blind: true,
    whisperTo: "gm",
    visibleToPlayers: false,
    entries,
    highestTotal: totals.length > 0 ? Math.max(...totals) : null,
    lowestTotal: totals.length > 0 ? Math.min(...totals) : null,
    passedCount,
    failedCount,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/**
 * Converts live Party Monitor PC snapshots into `PartyMemberProfile` entries
 * for `evaluateEncounterBalance`.
 */
export function toEncounterPartyProfiles(
  members: readonly PartyMonitorMemberInput[],
): PartyMemberProfile[] {
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    level: m.level,
    ...(m.role !== undefined ? { role: m.role } : {}),
    hp: Math.max(1, m.hp.current),
    maxHp: Math.max(1, m.hp.max),
    ac: m.ac,
    touchAc: m.touchAc,
    flatFootedAc: m.flatFootedAc,
    saves: { ...m.saves },
    dpr: m.dpr ?? Math.max(6, Math.round(m.level * 4)),
    ...(m.attackBonus !== undefined ? { attackBonus: m.attackBonus } : {}),
    ...(m.attacksPerRound !== undefined ? { attacksPerRound: m.attacksPerRound } : {}),
    ...(m.primarySpellDc !== undefined ? { primarySpellDc: m.primarySpellDc } : {}),
    ...(m.primarySpellSave !== undefined ? { primarySpellSave: m.primarySpellSave } : {}),
    ...(m.casterLevel !== undefined ? { casterLevel: m.casterLevel } : {}),
    ...(m.spellPenetrationBonus !== undefined ? { spellPenetrationBonus: m.spellPenetrationBonus } : {}),
    ...(m.bypassesSr !== undefined ? { bypassesSr: m.bypassesSr } : {}),
    ...(m.healingPerRound !== undefined ? { healingPerRound: m.healingPerRound } : {}),
    ...(m.controlImpactScore !== undefined ? { controlImpactScore: m.controlImpactScore } : {}),
    perception: m.skills.perception,
    senseMotive: m.skills.senseMotive,
    ...(m.skills.stealth !== undefined ? { stealth: m.skills.stealth } : {}),
    initiative: m.initiative ?? 0,
    ...(m.damageTypes ? { damageTypes: m.damageTypes } : {}),
    ...(m.attackBypassTraits ? { attackBypassTraits: m.attackBypassTraits } : {}),
    ...(m.weaponEnhancement !== undefined ? { weaponEnhancement: m.weaponEnhancement } : {}),
    ...(m.immunities ? { immunities: m.immunities } : {}),
    ...(m.missChancePct !== undefined ? { missChancePct: m.missChancePct } : {}),
    ...(m.evasion !== undefined ? { evasion: m.evasion } : {}),
  }));
}

function buildEncounterTunerPanelView(
  report: EncounterBalanceReport,
  encounterName: string | null,
  monsters: readonly EncounterMonsterProfile[],
  strategyBrief: EncounterStrategyBrief | null = null,
): EncounterTunerPanelView {
  const verdictMeta = VERDICT_DISPLAY[report.verdict];
  const monsterParts = monsters.map((m) => {
    const cnt = Math.max(1, Math.trunc(m.count ?? 1));
    return cnt > 1 ? `${cnt}× ${m.name} (CR ${m.cr})` : `${m.name} (CR ${m.cr})`;
  });

  return {
    encounterName,
    monsterSummary: monsterParts.join(", "),
    verdict: report.verdict,
    verdictLabel: verdictMeta.label,
    verdictTone: verdictMeta.tone,
    inTargetBand: report.inTargetBand,
    winProbabilityPct: report.winProbabilityPct,
    tpkRiskPct: report.tpkRiskPct,
    pcDownRiskPct: report.pcDownRiskPct,
    expectedRounds: report.expectedRounds,
    meanHpAttritionPct: report.meanHpAttritionPct,
    encounterCr: report.encounterCr,
    effectiveApl: report.effectiveApl,
    spotlightGini: report.spotlightGini,
    spotlightGiniFormatted: report.spotlightGini.toFixed(2),
    spotlightImbalanced: report.spotlightImbalanced,
    spotlightHogs: report.spotlightHogs,
    memberSpotlight: report.memberSpotlight,
    spotlightTips: report.spotlightTips,
    hasSpotlightTips: report.spotlightTips.length > 0,
    weakSaveVulnerabilities: report.weakSaveVulnerabilities,
    hasWeakSaveVulnerabilities: report.weakSaveVulnerabilities.length > 0,
    threatWarnings: report.threatWarnings.map((w) => ({
      severity: w.severity,
      message: w.message,
    })),
    hasThreatWarnings: report.threatWarnings.length > 0,
    recommendedTweak: report.recommendedTweak,
    tweakSuggestions: report.tweakSuggestions,
    hasTweakSuggestions: report.tweakSuggestions.length > 0,
    strategyBrief,
    hasStrategyBrief: strategyBrief !== null,
    report,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Context Builder                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Prepares the clean, scannable GM-only `ApplicationV2` Handlebars context
 * for `public/templates/ux-next/party-monitor.hbs`.
 */
export function preparePartyMonitorContext(
  input: PreparePartyMonitorContextInput,
): PartyMonitorContext {
  const viewerIsGm = input.viewerIsGm ?? true;
  const activeTab: PartyMonitorTab = input.activeTab ?? "party";

  const secretRollButtons: readonly SecretGroupRollButtonView[] = SECRET_GROUP_ROLL_KEYS.map((key) => ({
    key,
    label: ROLL_META[key].label,
    shortLabel: ROLL_META[key].shortLabel,
    ariaLabel: `Secret GM Group ${ROLL_META[key].label} Roll`,
  }));

  if (!viewerIsGm) {
    return {
      authorized: false,
      gmOnly: true,
      activeTab: "party",
      isPartyTab: true,
      isTunerTab: false,
      partySize: 0,
      rows: [],
      hasRows: false,
      secretRollButtons: [],
      showKnowledgeButton: false,
      lastGroupRoll: null,
      hasLastGroupRoll: false,
      hasEncounterConfigured: false,
      encounterTuner: null,
      hasEncounterTuner: false,
      original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
    };
  }

  const rows: PartyMonitorPcRow[] = input.members.map((m) => {
    const hpMax = Math.max(1, Math.round(m.hp.max));
    const hpCurrent = Math.round(m.hp.current);
    const hpTemp = Math.max(0, Math.round(m.hp.temp ?? 0));
    const hpPct = Math.max(0, Math.min(100, Math.round((Math.max(0, hpCurrent) / hpMax) * 100)));
    const hpStatus: PartyMonitorPcRow["hpStatus"] =
      hpCurrent <= 0
        ? "down"
        : hpPct <= 25
          ? "critical"
          : hpPct <= 50
            ? "bloodied"
            : "healthy";

    const conditions = (m.conditions ?? [])
      .map(formatConditionLabel)
      .filter((c) => c.label.length > 0);

    return {
      id: m.id,
      name: m.name,
      img: m.img ?? null,
      level: m.level,
      levelLabel: `Lv ${m.level}`,
      hpCurrent,
      hpMax,
      hpTemp,
      hasTempHp: hpTemp > 0,
      hpPct,
      hpStatus,
      ac: m.ac,
      touchAc: m.touchAc,
      flatFootedAc: m.flatFootedAc,
      fortFormatted: formatSignedBonus(m.saves.fort),
      refFormatted: formatSignedBonus(m.saves.ref),
      willFormatted: formatSignedBonus(m.saves.will),
      perceptionFormatted: formatSignedBonus(m.skills.perception),
      senseMotiveFormatted: formatSignedBonus(m.skills.senseMotive),
      stealthFormatted: formatSignedBonus(m.skills.stealth ?? 0),
      conditions,
      hasConditions: conditions.length > 0,
    };
  });

  const encounterMonsters = input.encounterMonsters ?? [];
  const hasEncounterConfigured = Boolean(input.encounterReport || encounterMonsters.length > 0);

  // Progressive Disclosure: run/attach Encounter Balance Analyzer strictly on demand in the Tuner tab
  let encounterTuner: EncounterTunerPanelView | null = null;
  if (activeTab === "tuner" && hasEncounterConfigured) {
    const report = input.encounterReport
      ?? evaluateEncounterBalance(
        toEncounterPartyProfiles(input.members),
        encounterMonsters,
        input.encounterOptions,
      );
    encounterTuner = buildEncounterTunerPanelView(
      report,
      input.encounterName ?? null,
      encounterMonsters,
      input.encounterStrategyBrief ?? null,
    );
  }

  return {
    authorized: true,
    gmOnly: true,
    activeTab,
    isPartyTab: activeTab === "party",
    isTunerTab: activeTab === "tuner",
    partySize: rows.length,
    rows,
    hasRows: rows.length > 0,
    secretRollButtons,
    showKnowledgeButton: true,
    lastGroupRoll: input.lastGroupRoll ?? null,
    hasLastGroupRoll: Boolean(input.lastGroupRoll && input.lastGroupRoll.entries.length > 0),
    hasEncounterConfigured,
    encounterTuner,
    hasEncounterTuner: encounterTuner !== null,
    original_book_verified: DEFAULT_PROVENANCE.original_book_verified,
  };
}

/* -------------------------------------------------------------------------- */
/*  Foundry v14 ApplicationV2 Action Handlers                                 */
/* -------------------------------------------------------------------------- */

export interface PartyMonitorActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

export interface PartyMonitorActionEventLike {
  readonly shiftKey?: boolean;
}

export interface PartyMonitorActionCallbacks {
  readonly onSwitchTab?: (params: { readonly tab: PartyMonitorTab }) => void | Promise<void>;
  readonly onSecretGroupRoll?: (params: {
    readonly rollKey: SecretGroupRollKey;
    readonly promptDc: boolean;
  }) => void | Promise<void>;
  readonly onClearGroupRoll?: () => void | Promise<void>;
  readonly onOpenKnowledgeCheck?: () => void | Promise<void>;
  readonly onRunEncounterCheck?: () => void | Promise<void>;
  readonly onApplyEncounterTweak?: (params: { readonly tweakId: string }) => void | Promise<void>;
  readonly onOpenActor?: (params: { readonly actorId: string }) => void | Promise<void>;
}

export type PartyMonitorActionHandler = (
  event: PartyMonitorActionEventLike,
  target: PartyMonitorActionTargetLike,
) => void | Promise<void>;

/**
 * Builds Foundry v14 `ApplicationV2` `DEFAULT_OPTIONS.actions` handlers for `party-monitor.hbs`.
 */
export function createPartyMonitorActionHandlers(
  callbacks: PartyMonitorActionCallbacks,
): Readonly<Record<string, PartyMonitorActionHandler>> {
  return Object.freeze({
    "switch-party-tab": (_event, target) => {
      const tab = target.dataset?.tab as PartyMonitorTab | undefined;
      if ((tab !== "party" && tab !== "tuner") || !callbacks.onSwitchTab) return;
      return callbacks.onSwitchTab({ tab });
    },
    "secret-group-roll": (event, target) => {
      const rollKey = target.dataset?.rollKey as SecretGroupRollKey | undefined;
      if (!rollKey || !(rollKey in ROLL_META) || !callbacks.onSecretGroupRoll) return;
      return callbacks.onSecretGroupRoll({ rollKey, promptDc: Boolean(event.shiftKey) });
    },
    "clear-group-roll": () => {
      if (!callbacks.onClearGroupRoll) return;
      return callbacks.onClearGroupRoll();
    },
    "open-knowledge-check": () => {
      if (!callbacks.onOpenKnowledgeCheck) return;
      return callbacks.onOpenKnowledgeCheck();
    },
    "run-encounter-check": () => {
      if (!callbacks.onRunEncounterCheck) return;
      return callbacks.onRunEncounterCheck();
    },
    "apply-encounter-tweak": (_event, target) => {
      const tweakId = target.dataset?.tweakId;
      if (!tweakId || !callbacks.onApplyEncounterTweak) return;
      return callbacks.onApplyEncounterTweak({ tweakId });
    },
    "open-party-actor": (_event, target) => {
      const actorId = target.dataset?.actorId;
      if (!actorId || !callbacks.onOpenActor) return;
      return callbacks.onOpenActor({ actorId });
    },
  });
}
