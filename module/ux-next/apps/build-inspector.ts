/**
 * PF1e-Next Opt-In Role-Aware Build Inspector (Phase 3-2).
 *
 * Pure-TypeScript `ApplicationV2`-compatible view-model and controller wired
 * directly to `module/engine/benchpressing-advisor.ts`, `module/engine/bonus-ledger.ts`,
 * and `module/rules/pipeline.ts`.
 *
 * Progressive Disclosure & Zero Clutter Invariants:
 * - Strictly opt-in drawer/window opened when the player clicks "Build Inspector"
 *   in the sheet header or character builder — NEVER rendered on the active combat
 *   play sheet and NEVER opened on hover.
 * - Role-aware Bestiary (n = 3,658) Bench-Pressing calibration exempting irrelevant
 *   metrics (e.g., Wizard exempt from weapon To-Hit/EDV; Fighter exempt from Spell DC).
 * - Concise, unmistakable `NOT RECOMMENDED (Defense Imbalance)` notice whenever
 *   an over-invested BLUE defense coexists with a RED or lethal low-ORANGE defense,
 *   naming exact CR failure probability and concrete WBL/feat fixes.
 * - BonusLedger Stacking & Errata Audit surfacing ONLY active shadowed bonuses,
 *   Paizo June 2013 FAQ double-ability conflicts (`Trap_118`), and same-source
 *   duplicates (`Trap_135`), collapsing cleanly when zero issues exist.
 * - Transparent Standard-30 Table Band comparison (`Low-Op`, `Standard Table`,
 *   `High-Op`) with `"original_book_verified": false` provenance.
 * - Zero Foundry VTT globals, zero DOM dependencies.
 */

import {
  EMPIRICAL_BENCHPRESSING_BY_CR,
  TABLE_1_1_BY_CR,
  evaluateBuilderUpgrade,
  evaluateCharacterBenchpressing,
  getBenchpressingSuggestedFixes,
  type AbpBenchpressingOptions,
  type BenchpressingColor,
  type BenchpressingMetric,
  type BenchpressingRole,
  type BuilderUpgradeAdvice,
  type BuilderUpgradeCandidate,
  type CharacterBenchpressingEvaluation,
  type DefenseImbalanceWarning,
  type GradedMetricResult,
  type MetricRelevance,
  type TargetBand,
} from "../../engine/benchpressing-advisor";
import { BonusLedger, type BonusResolution } from "../../engine/bonus-ledger";
import type { PF1BonusType, PF1RuleElementSource, ShadowedModifierDiagnostic } from "../../engine/types";
import {
  isBigSixBonusItem,
  normalizeAbpConfig,
  type AbpBigSixCategory,
  type AbpBigSixCheckInput,
  type AbpRulesConfig,
} from "../../rules/abp-engine";
import type {
  PipelineStage4State,
  PreparedActorState,
} from "../../rules/pipeline";
import {
  getRoleDisplayLabel,
  normalizeBenchmarkRole,
  paginateItems,
  type PaginationSlice,
} from "../formatters";

export const BUILD_INSPECTOR_TEMPLATE =
  "systems/pf1-next/templates/ux-next/build-inspector.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` options contract for the opt-in Build Inspector.
 */
export const BUILD_INSPECTOR_APP_OPTIONS = Object.freeze({
  id: "pf1-next-build-inspector",
  tag: "section",
  classes: Object.freeze(["pf1-next-drawer", "pf1-next-build-inspector"]),
  window: Object.freeze({
    title: "Build Inspector",
    resizable: true,
  }),
  position: Object.freeze({
    width: 880,
    height: "auto" as const,
  }),
  template: BUILD_INSPECTOR_TEMPLATE,
  optInOnly: true as const,
  renderOnCombatSheet: false as const,
});

export const INSPECTOR_PRIMARY_ROLES = [
  "primary-caster",
  "melee-martial",
  "ranged-martial",
  "gish",
  "skill-support",
] as const;

export type InspectorRoleId = (typeof INSPECTOR_PRIMARY_ROLES)[number];

/**
 * Accepts both the 5 Inspector role archetypes and all 7 canonical engine roles.
 */
export type BuildInspectorRoleInput = InspectorRoleId | BenchpressingRole;

export type InspectorOpenInteraction = "click" | "keyboard" | "hover";

export type TableBandId = "low-op" | "standard-table" | "high-op";

export type OverallTableBand =
  | "Low-Op"
  | "Standard Table"
  | "High-Op"
  | "Mixed (Skewed)";

export type StackingAuditCategory =
  | "shadowed-bonus"
  | "faq-double-ability"
  | "same-source-stack"
  | "inherent-cap"
  | "abp-big-six";

export interface BuildInspectorProvenance {
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
  readonly bestiarySampleSize: 3658;
  readonly crSampleSize: number;
  readonly standardCohortSize: 30;
  readonly calibrationSummary: string;
}

export type BuildInspectorTabId = "benchmarks" | "stacking" | "bands";

export interface BuildInspectorState {
  readonly open: boolean;
  readonly selectedRole: BuildInspectorRoleInput | null;
  readonly activeTab?: BuildInspectorTabId;
  readonly stackingPage?: number;
  readonly stackingAuditExpanded: boolean | null;
  readonly tableBandsExpanded: boolean;
}

export interface PrepareBuildInspectorContextInput {
  readonly name: string;
  readonly level?: number;
  readonly role?: BuildInspectorRoleInput;
  readonly preparedActor?: PreparedActorState | PipelineStage4State;
  readonly stats?: Readonly<Partial<Record<BenchpressingMetric, number | null>>>;
  /** Active concealment / Mirror Image / Displacement miss chance percentage (0..100). */
  readonly missChancePct?: number;
  /** True for touch-attack chassis (Alchemist Bombers, Kineticists, Ray Casters). */
  readonly isTouchAttacker?: boolean;
  /** Optional sustainable peak rounds/day for 3-regime attrition overlay. */
  readonly sustainablePeakRoundsPerDay?: number;
  /** Optional standalone BonusLedger or resolved bonus slices for stacking & errata audit. */
  readonly bonusLedger?: BonusLedger;
  readonly bonusResolutions?: readonly BonusResolution[];
  readonly shadowedDiagnostics?: readonly ShadowedModifierDiagnostic[];
  /** Optional candidate feats/items evaluated against the Defense-Imbalance Linter. */
  readonly upgradeCandidates?: readonly BuilderUpgradeCandidate[];
  /** Optional Automatic Bonus Progression flag (auto-detected from `preparedActor.stage4.abpSummary` if omitted). */
  readonly abpEnabled?: boolean;
  /** Optional Automatic Bonus Progression rules config. */
  readonly abpConfig?: AbpRulesConfig | null;
  /** Optional equipped item descriptors to audit for ABP-shadowed Big Six items. */
  readonly equippedItems?: readonly AbpBigSixCheckInput[];
  /** Optional controller UI state (defaults to closed/opt-in). */
  readonly uiState?: BuildInspectorState;
}

export interface InspectorRoleChoiceView {
  readonly id: InspectorRoleId;
  readonly label: string;
  readonly engineRole: BenchpressingRole;
  readonly active: boolean;
}

export interface InspectorMetricRowView {
  readonly metric: BenchpressingMetric;
  readonly label: string;
  readonly relevance: MetricRelevance;
  readonly relevanceLabel: string;
  readonly rawValue: number;
  readonly effectiveValue: number;
  readonly formattedValue: string;
  readonly grade: BenchpressingColor;
  readonly gradeClass: string;
  readonly gradeLabel: string;
  readonly targetOrangeLabel: string;
  readonly targetGreenLabel: string;
  readonly targetBlueLabel: string;
  readonly bestiaryMedianLabel: string | null;
  readonly probabilitySummary: string | null;
  readonly note: string | null;
  readonly isOverInvested: boolean;
}

export interface DefenseImbalanceNoticeView {
  readonly badge: "NOT RECOMMENDED (Defense Imbalance)";
  readonly severity: DefenseImbalanceWarning["severity"];
  readonly vulnerableDefense: BenchpressingMetric;
  readonly vulnerableDefenseLabel: string;
  readonly vulnerableValueLabel: string;
  readonly vulnerableGrade: BenchpressingColor;
  readonly overInvestedDefenses: readonly BenchpressingMetric[];
  readonly overInvestedSummary: string;
  readonly failureProbability: number | null;
  readonly failureProbabilityPct: number | null;
  readonly crTargetSummary: string;
  readonly summary: string;
  readonly suggestedFixes: readonly string[];
  readonly fixSummary: string;
}

export interface StackingAuditIssueView {
  readonly id: string;
  readonly category: StackingAuditCategory;
  readonly tag: string;
  readonly targetLabel: string;
  readonly targets: readonly string[];
  readonly bonusType: PF1BonusType;
  readonly bonusTypeLabel: string;
  readonly shadowedLabel: string;
  readonly shadowedValueLabel: string;
  readonly winnerLabel: string;
  readonly winnerValueLabel: string;
  readonly summary: string;
  readonly errataCode: "Trap_118" | "Trap_135" | null;
}

export interface Standard30BandRowView {
  readonly metric: BenchpressingMetric;
  readonly label: string;
  readonly formattedValue: string;
  readonly bandId: TableBandId;
  readonly bandLabel: "Low-Op" | "Standard Table" | "High-Op";
  readonly lowOpRange: string;
  readonly standardTableRange: string;
  readonly highOpRange: string;
  readonly bestiaryMedianLabel: string | null;
}

export interface PipelineLegalityDiagnosticView {
  readonly id: string;
  readonly kind: "archetype-conflict" | "stat-replacement-ambiguity" | "ability-cycle";
  readonly tag: string;
  readonly summary: string;
}

export interface BuildInspectorContext {
  readonly open: boolean;
  readonly optInOnly: true;
  readonly template: typeof BUILD_INSPECTOR_TEMPLATE;
  readonly name: string;
  readonly level: number;
  readonly inspectorRole: InspectorRoleId;
  readonly inspectorRoleLabel: string;
  readonly engineRole: BenchpressingRole;
  readonly roleChoices: readonly InspectorRoleChoiceView[];
  readonly exemptMetrics: readonly BenchpressingMetric[];
  readonly exemptMetricLabels: readonly string[];
  readonly hasExemptMetrics: boolean;
  readonly metricRows: readonly InspectorMetricRowView[];
  readonly hasMetrics: boolean;
  readonly defenseBalanceScore: number;
  readonly hasDefenseImbalance: boolean;
  readonly defenseImbalanceHeadline: "NOT RECOMMENDED (Defense Imbalance)" | null;
  readonly defenseImbalanceNotices: readonly DefenseImbalanceNoticeView[];
  readonly upgradeAdvice: readonly BuilderUpgradeAdvice[];
  readonly hasUpgradeAdvice: boolean;
  readonly attritionWarning: string | null;
  readonly stackingIssues: readonly StackingAuditIssueView[];
  readonly pagedStackingIssues: PaginationSlice<StackingAuditIssueView>;
  readonly stackingIssueCount: number;
  readonly hasStackingIssues: boolean;
  readonly stackingAuditExpanded: boolean;
  readonly abpEnabled: boolean;
  readonly abpBigSixIssues: readonly StackingAuditIssueView[];
  readonly pipelineLegalityDiagnostics: readonly PipelineLegalityDiagnosticView[];
  readonly hasPipelineLegalityDiagnostics: boolean;
  readonly activeTab: BuildInspectorTabId;
  readonly isTabBenchmarks: boolean;
  readonly isTabStacking: boolean;
  readonly isTabBands: boolean;
  readonly tableBandSummary: OverallTableBand;
  readonly tableBandRows: readonly Standard30BandRowView[];
  readonly hasTableBandRows: boolean;
  readonly tableBandsExpanded: boolean;
  readonly evaluation: CharacterBenchpressingEvaluation;
  readonly provenance: BuildInspectorProvenance;
  readonly original_book_verified: false;
  readonly originalBookVerified: false;
}

/* -------------------------------------------------------------------------- */
/*  Static Lookup Tables                                                      */
/* -------------------------------------------------------------------------- */

const INSPECTOR_ROLE_META: Readonly<
  Record<InspectorRoleId, { readonly label: string; readonly engineRole: BenchpressingRole }>
> = Object.freeze({
  "primary-caster": Object.freeze({ label: "Primary Caster", engineRole: "controller" }),
  "melee-martial": Object.freeze({ label: "Melee Martial", engineRole: "frontliner" }),
  "ranged-martial": Object.freeze({ label: "Ranged Martial", engineRole: "ranged" }),
  gish: Object.freeze({ label: "Gish", engineRole: "gish" }),
  "skill-support": Object.freeze({ label: "Skill / Support", engineRole: "support" }),
});

const ENGINE_TO_INSPECTOR_ROLE: Readonly<Record<BenchpressingRole, InspectorRoleId>> = Object.freeze({
  controller: "primary-caster",
  frontliner: "melee-martial",
  tank: "melee-martial",
  flanker: "melee-martial",
  ranged: "ranged-martial",
  gish: "gish",
  support: "skill-support",
});

const METRIC_LABELS: Readonly<Record<BenchpressingMetric, string>> = Object.freeze({
  attack_bonus: "Attack Bonus",
  edv: "Weapon EDV",
  spell_dc: "Spell Save DC",
  ac: "Armor Class",
  touch_ac: "Touch AC",
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
  hp: "Hit Points",
  initiative: "Initiative",
});

const SIGNED_METRICS: ReadonlySet<BenchpressingMetric> = new Set<BenchpressingMetric>([
  "attack_bonus",
  "fort",
  "ref",
  "will",
  "initiative",
]);

const RELEVANCE_LABELS: Readonly<Record<MetricRelevance, string>> = Object.freeze({
  PRIMARY: "Primary",
  SECONDARY: "Secondary",
  DEFENSE_CORE: "Core Defense",
  DEFENSE_FLEX: "Flex Defense",
  EXEMPT: "Exempt",
});

const GRADE_LABELS: Readonly<Record<BenchpressingColor, string>> = Object.freeze({
  RED: "Red",
  ORANGE: "Orange",
  GREEN: "Green",
  BLUE: "Blue",
});

const BONUS_TYPE_LABELS: Readonly<Record<PF1BonusType, string>> = Object.freeze({
  dodge: "Dodge",
  untyped: "Untyped",
  circumstance: "Circumstance",
  racial: "Racial",
  enhancement: "Enhancement",
  armorEnhancement: "Armor Enh.",
  shieldEnhancement: "Shield Enh.",
  naturalArmorEnhancement: "Natural Armor Enh.",
  deflection: "Deflection",
  naturalArmor: "Natural Armor",
  armor: "Armor",
  shield: "Shield",
  resistance: "Resistance",
  morale: "Morale",
  luck: "Luck",
  sacred: "Sacred",
  profane: "Profane",
  insight: "Insight",
  competence: "Competence",
  alchemical: "Alchemical",
  size: "Size",
  trait: "Trait",
  inherent: "Inherent",
  penalty: "Penalty",
});

const TARGET_DISPLAY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  ac: "Armor Class",
  "ac-normal": "Armor Class",
  "ac-touch": "Touch AC",
  touch: "Touch AC",
  "ac-ff": "Flat-Footed AC",
  flatFooted: "Flat-Footed AC",
  fort: "Fortitude",
  ref: "Reflex",
  will: "Will",
  allsaves: "All Saves",
  "all-saves": "All Saves",
  attack: "Attack",
  melee: "Melee Attack",
  "melee-attack": "Melee Attack",
  ranged: "Ranged Attack",
  "ranged-attack": "Ranged Attack",
  damage: "Damage",
  "melee-damage": "Melee Damage",
  "ranged-damage": "Ranged Damage",
  cmd: "CMD",
  "cmd-ff": "Flat-Footed CMD",
  cmb: "CMB",
  init: "Initiative",
  cl: "Caster Level",
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
});

const ABP_BIG_SIX_CATEGORY_META: Readonly<
  Record<AbpBigSixCategory, { readonly targetLabel: string; readonly bonusType: PF1BonusType; readonly shortLabel: string }>
> = Object.freeze({
  cloak_of_resistance: Object.freeze({
    targetLabel: "All Saves",
    bonusType: "resistance",
    shortLabel: "resistance bonus",
  }),
  ring_of_protection: Object.freeze({
    targetLabel: "Armor Class",
    bonusType: "deflection",
    shortLabel: "deflection bonus",
  }),
  amulet_of_natural_armor: Object.freeze({
    targetLabel: "Armor Class",
    bonusType: "naturalArmorEnhancement",
    shortLabel: "natural armor enhancement",
  }),
  ability_belt: Object.freeze({
    targetLabel: "Physical Ability",
    bonusType: "enhancement",
    shortLabel: "physical ability enhancement",
  }),
  ability_headband: Object.freeze({
    targetLabel: "Mental Ability",
    bonusType: "enhancement",
    shortLabel: "mental ability enhancement",
  }),
  magic_weapon_enhancement: Object.freeze({
    targetLabel: "Weapon Attack & Damage",
    bonusType: "enhancement",
    shortLabel: "weapon enhancement",
  }),
  magic_armor_enhancement: Object.freeze({
    targetLabel: "Armor Class",
    bonusType: "armorEnhancement",
    shortLabel: "armor enhancement",
  }),
  magic_shield_enhancement: Object.freeze({
    targetLabel: "Armor Class",
    bonusType: "shieldEnhancement",
    shortLabel: "shield enhancement",
  }),
});

const CLASS_ROLE_HINTS: Readonly<Record<string, InspectorRoleId>> = Object.freeze({
  wizard: "primary-caster",
  sorcerer: "primary-caster",
  witch: "primary-caster",
  arcanist: "primary-caster",
  psychic: "primary-caster",
  fighter: "melee-martial",
  barbarian: "melee-martial",
  paladin: "melee-martial",
  cavalier: "melee-martial",
  monk: "melee-martial",
  unchained_monk: "melee-martial",
  bloodrager: "melee-martial",
  warpriest: "melee-martial",
  swashbuckler: "melee-martial",
  brawler: "melee-martial",
  slayer: "melee-martial",
  ranger: "ranged-martial",
  gunslinger: "ranged-martial",
  alchemist: "ranged-martial",
  kineticist: "ranged-martial",
  magus: "gish",
  inquisitor: "gish",
  druid: "gish",
  hunter: "gish",
  bard: "skill-support",
  cleric: "skill-support",
  oracle: "skill-support",
  shaman: "skill-support",
  summoner: "skill-support",
  unchained_summoner: "skill-support",
  rogue: "melee-martial",
  unchained_rogue: "melee-martial",
  investigator: "skill-support",
  mesmerist: "skill-support",
  skald: "skill-support",
});

/* -------------------------------------------------------------------------- */
/*  Formatting & Normalization Helpers                                        */
/* -------------------------------------------------------------------------- */

function formatSigned(value: number): string {
  const rounded = Number.isInteger(value) ? value : Math.round(value * 10) / 10;
  return rounded >= 0 ? `+${rounded}` : `${rounded}`;
}

function formatMetricValue(metric: BenchpressingMetric, value: number): string {
  const rounded = Number.isInteger(value) ? value : Math.round(value * 10) / 10;
  return SIGNED_METRICS.has(metric) ? formatSigned(rounded) : `${rounded}`;
}

function formatTargetDisplay(target: string): string {
  const exact = TARGET_DISPLAY_LABELS[target];
  if (exact) return exact;
  return target
    .split(/[-_:]+/)
    .filter((s) => s.length > 0)
    .map((s) => `${s[0]!.toUpperCase()}${s.slice(1)}`)
    .join(" ");
}

/**
 * Resolves any Inspector role alias or canonical engine role into both forms.
 */
export function resolveInspectorRole(
  role: BuildInspectorRoleInput,
): { readonly inspectorRole: InspectorRoleId; readonly engineRole: BenchpressingRole } {
  if (role in INSPECTOR_ROLE_META) {
    const id = role as InspectorRoleId;
    return { inspectorRole: id, engineRole: INSPECTOR_ROLE_META[id].engineRole };
  }
  const normalized = normalizeBenchmarkRole(role);
  const engineRole = normalized ?? (role as BenchpressingRole);
  return {
    inspectorRole: ENGINE_TO_INSPECTOR_ROLE[engineRole] ?? "melee-martial",
    engineRole,
  };
}

function canonicalInspectorClassTag(raw: string): string {
  const norm = raw
    .replace(/^class:/i, "")
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/g, "_");
  if (norm === "monk_unchained") return "unchained_monk";
  if (norm === "rogue_unchained") return "unchained_rogue";
  if (norm === "barbarian_unchained") return "unchained_barbarian";
  if (norm === "summoner_unchained") return "unchained_summoner";
  return norm;
}

/**
 * Infers the most likely Inspector role from prepared actor class levels.
 */
export function inferBuildInspectorRole(
  preparedActor?: PreparedActorState | PipelineStage4State,
): InspectorRoleId {
  if (!preparedActor) return "melee-martial";
  const stage1 = "stage1" in preparedActor ? preparedActor.stage1 : preparedActor._stage1;
  const classes = stage1._inputSnapshot.classes;

  let bestClass: string | null = null;
  let bestLevel = -1;
  for (const [cls, lvl] of Object.entries(classes)) {
    if (lvl > bestLevel) {
      bestLevel = lvl;
      bestClass = canonicalInspectorClassTag(cls);
    }
  }
  if (bestClass && bestClass in CLASS_ROLE_HINTS) {
    return CLASS_ROLE_HINTS[bestClass]!;
  }
  return "melee-martial";
}

function extractStatsFromPreparedActor(
  preparedActor: PreparedActorState | PipelineStage4State,
  engineRole: BenchpressingRole,
): Partial<Record<BenchpressingMetric, number>> {
  const stage4 = "stage4" in preparedActor ? preparedActor.stage4 : preparedActor;
  const d = stage4.derived;
  const primaryAttack = engineRole === "ranged" ? d.attack.ranged : d.attack.melee;

  return {
    ac: d.ac.normal,
    touch_ac: d.ac.touch,
    fort: d.saves.fort,
    ref: d.saves.ref,
    will: d.saves.will,
    initiative: d.init,
    attack_bonus: primaryAttack,
  };
}

function collectShadowedDiagnostics(
  input: PrepareBuildInspectorContextInput,
): readonly ShadowedModifierDiagnostic[] {
  const raw: ShadowedModifierDiagnostic[] = [];

  if (input.preparedActor) {
    const stage4 = "stage4" in input.preparedActor ? input.preparedActor.stage4 : input.preparedActor;
    for (const diag of stage4.derived.diagnostics.shadowed) {
      raw.push(diag);
    }
  }

  if (input.bonusLedger) {
    for (const diag of input.bonusLedger.getShadowedDiagnostics()) {
      raw.push(diag);
    }
  }

  if (input.bonusResolutions) {
    for (const res of input.bonusResolutions) {
      for (const diag of res.shadowedModifiers) {
        raw.push(diag);
      }
    }
  }

  if (input.shadowedDiagnostics) {
    for (const diag of input.shadowedDiagnostics) {
      raw.push(diag);
    }
  }

  return raw;
}

function canonicalAuditTargetGroup(target: string): string {
  if (target === "ac" || target === "ac-normal" || target === "ac-ff" || target === "flatFooted" || target === "ac-touch" || target === "touch") {
    return "ac";
  }
  if (target === "cmd" || target === "cmd-ff") {
    return "cmd";
  }
  return target;
}

function buildStackingAuditIssues(
  diagnostics: readonly ShadowedModifierDiagnostic[],
): readonly StackingAuditIssueView[] {
  // Collapse identical conflicts projected across AC sub-targets (ac-normal / ac-ff) or duplicate sources.
  interface GroupedDiag {
    readonly sample: ShadowedModifierDiagnostic;
    readonly targets: Set<string>;
  }

  const groups = new Map<string, GroupedDiag>();
  for (const diag of diagnostics) {
    const targetGroup = canonicalAuditTargetGroup(diag.target);
    const key = [
      targetGroup,
      diag.reason,
      diag.bonusType,
      diag.sourceTag.trim().toLowerCase(),
      diag.shadowedByTag.trim().toLowerCase(),
      diag.lostValue,
      diag.winningValue,
    ].join("|");

    const existing = groups.get(key);
    if (existing) {
      existing.targets.add(diag.target);
    } else {
      groups.set(key, { sample: diag, targets: new Set([diag.target]) });
    }
  }

  const issues: StackingAuditIssueView[] = [];
  let idx = 0;

  for (const { sample, targets } of groups.values()) {
    const targetList = [...targets].sort();
    const displayTargetKey =
      targetList.includes("ac") || targetList.includes("ac-normal")
        ? "ac"
        : (targetList[0] ?? sample.target);
    const targetLabel = formatTargetDisplay(displayTargetKey);
    const bonusTypeLabel = BONUS_TYPE_LABELS[sample.bonusType] ?? sample.bonusType;
    const shadowedValueLabel = formatSigned(sample.lostValue);
    const winnerValueLabel = formatSigned(sample.winningValue);

    let category: StackingAuditCategory;
    let tag: string;
    let summary: string;
    let errataCode: "Trap_118" | "Trap_135" | null = null;

    switch (sample.reason) {
      case "non-stacking-type":
        category = "shadowed-bonus";
        tag = "Shadowed Bonus";
        summary = `${sample.shadowedByLabel} (${winnerValueLabel}) shadows ${sample.sourceLabel} (${shadowedValueLabel}) — non-stacking ${bonusTypeLabel.toLowerCase()} bonus.`;
        break;
      case "same-ability-untyped":
        category = "faq-double-ability";
        tag = "Double Ability Mod";
        errataCode = "Trap_118";
        summary = `${sample.sourceLabel} (${shadowedValueLabel}) blocked by ${sample.shadowedByLabel} (${winnerValueLabel}) — the same ability modifier cannot be added twice as an untyped bonus.`;
        break;
      case "same-source":
        category = "same-source-stack";
        tag = "Same Source";
        errataCode = "Trap_135";
        summary = `${sample.sourceLabel} (${shadowedValueLabel}) does not stack with ${sample.shadowedByLabel} (${winnerValueLabel}) — bonuses from the same source do not stack.`;
        break;
      case "inherent-cap":
        category = "inherent-cap";
        tag = "Inherent +5 Cap";
        summary = `${sample.sourceLabel} loses ${shadowedValueLabel} — inherent bonuses to an ability score cap at +5.`;
        break;
    }

    issues.push(
      Object.freeze({
        id: `audit-${idx}`,
        category,
        tag,
        targetLabel,
        targets: Object.freeze(targetList),
        bonusType: sample.bonusType,
        bonusTypeLabel,
        shadowedLabel: sample.sourceLabel,
        shadowedValueLabel,
        winnerLabel: sample.shadowedByLabel,
        winnerValueLabel,
        summary,
        errataCode,
      }),
    );
    idx += 1;
  }

  return Object.freeze(issues);
}

function buildAbpBigSixAuditIssues(
  input: PrepareBuildInspectorContextInput,
  abpConfig: AbpRulesConfig | null,
  shadowedDiagnostics: readonly ShadowedModifierDiagnostic[],
): {
  readonly issues: readonly StackingAuditIssueView[];
  readonly coveredSourceKeys: ReadonlySet<string>;
} {
  const includeWeaponArmor =
    abpConfig?.tweaks.specialAbilityTaxMode !== "no_weapon_armor_abp";
  const suppressedPolicy =
    abpConfig?.tweaks.bigSixItemPolicy === "suppress_big_six_bonuses";

  interface FlaggedBigSixRecord {
    readonly key: string;
    readonly itemName: string;
    readonly categories: Set<AbpBigSixCategory>;
    readonly isPureBigSix: boolean;
    readonly suppressed: boolean;
  }

  const flagged = new Map<string, FlaggedBigSixRecord>();
  const coveredSourceKeys = new Set<string>();

  const registerBigSix = (
    itemId: string | null | undefined,
    itemName: string,
    categories: readonly AbpBigSixCategory[],
    isPureBigSix: boolean,
    suppressed: boolean,
  ): void => {
    const cleanName = itemName.trim();
    if (!cleanName || categories.length === 0) return;
    const normName = cleanName.toLowerCase();
    const key = itemId && itemId.trim().length > 0 ? `id:${itemId.trim().toLowerCase()}` : `name:${normName}`;
    coveredSourceKeys.add(normName);
    if (itemId && itemId.trim().length > 0) {
      coveredSourceKeys.add(itemId.trim().toLowerCase());
    }
    const existing = flagged.get(key) ?? [...flagged.values()].find((r) => r.itemName.toLowerCase() === normName);
    if (existing) {
      for (const cat of categories) existing.categories.add(cat);
      return;
    }
    flagged.set(key, {
      key,
      itemName: cleanName,
      categories: new Set(categories),
      isPureBigSix,
      suppressed,
    });
  };

  if (input.preparedActor) {
    const stage4 = "stage4" in input.preparedActor ? input.preparedActor.stage4 : input.preparedActor;
    const stage1 = "stage1" in input.preparedActor ? input.preparedActor.stage1 : input.preparedActor._stage1;

    // 1. Items explicitly suppressed by pipeline Stage 1/3 under `suppress_big_six_bonuses`
    for (const sup of stage4.abpSummary?.suppressedBigSixItems ?? []) {
      registerBigSix(sup.itemId, sup.itemName, sup.categories, true, true);
    }

    // 2. Equipped armor/shield items with flat enhancement bonuses (unless `no_weapon_armor_abp`)
    if (includeWeaponArmor) {
      for (const armor of stage1._inputSnapshot.equippedArmors) {
        if (armor.equipped === false) continue;
        const check = isBigSixBonusItem({
          id: armor.id,
          name: armor.name,
          kind: armor.kind,
          enhAC: armor.enhAC,
          includeWeaponArmorEnhancements: includeWeaponArmor,
        });
        if (check.isBigSix) {
          registerBigSix(armor.id, armor.name, check.categories, check.isPureBigSix, suppressedPolicy);
        }
      }
    }

    // 3. Stage 1 non-spell/non-feat item envelopes (catches equipped Big Six items in `stacking_only` mode)
    const envelopesByItem = new Map<
      string,
      { id: string | null; name: string; tag: string | null; rules: PF1RuleElementSource[] }
    >();
    for (const env of stage1._envelopes) {
      if (env.powerType === "spell") continue;
      const tagLower = (env.itemTag ?? "").toLowerCase();
      if (
        tagLower.startsWith("abp:")
        || tagLower.startsWith("spell:")
        || tagLower.startsWith("buff:")
        || tagLower.startsWith("feat:")
        || tagLower.startsWith("race:")
        || tagLower.startsWith("class:")
        || tagLower.startsWith("trait:")
      ) {
        continue;
      }
      if (!env.itemId && !env.itemName) continue;
      const groupKey = env.itemId ?? env.itemName ?? "";
      const bucket = envelopesByItem.get(groupKey);
      if (bucket) {
        bucket.rules.push(env.rule);
      } else {
        envelopesByItem.set(groupKey, {
          id: env.itemId,
          name: env.itemName ?? env.itemId ?? "Equipped Item",
          tag: env.itemTag,
          rules: [env.rule],
        });
      }
    }
    for (const bucket of envelopesByItem.values()) {
      const check = isBigSixBonusItem({
        ...(bucket.id ? { id: bucket.id } : {}),
        name: bucket.name,
        ...(bucket.tag ? { tag: bucket.tag } : {}),
        rules: bucket.rules,
        includeWeaponArmorEnhancements: includeWeaponArmor,
      });
      if (check.isBigSix) {
        registerBigSix(bucket.id, bucket.name, check.categories, check.isPureBigSix, suppressedPolicy);
      }
    }
  }

  // 4. Caller-supplied equipped item descriptors (for standalone Inspector invocations)
  for (const item of input.equippedItems ?? []) {
    const check = isBigSixBonusItem({
      ...item,
      includeWeaponArmorEnhancements: item.includeWeaponArmorEnhancements ?? includeWeaponArmor,
    });
    if (check.isBigSix) {
      registerBigSix(
        item.id,
        item.name ?? item.tag ?? item.id ?? "Big Six Item",
        check.categories,
        check.isPureBigSix,
        suppressedPolicy,
      );
    }
  }

  // 5. Shadowed diagnostics explicitly beaten by an `abp:*` bonus source
  for (const diag of shadowedDiagnostics) {
    if (!diag.shadowedByTag.toLowerCase().startsWith("abp:")) continue;
    const tagLower = diag.sourceTag.toLowerCase();
    if (tagLower.startsWith("spell:") || tagLower.startsWith("buff:") || tagLower.startsWith("feat:")) {
      continue;
    }
    const check = isBigSixBonusItem({
      name: diag.sourceLabel,
      tag: diag.sourceTag,
      includeWeaponArmorEnhancements: includeWeaponArmor,
    });
    if (check.isBigSix) {
      registerBigSix(diag.sourceTag, diag.sourceLabel, check.categories, check.isPureBigSix, false);
      coveredSourceKeys.add(diag.sourceTag.toLowerCase());
    }
  }

  const issues: StackingAuditIssueView[] = [];
  let idx = 0;
  for (const rec of flagged.values()) {
    const cats = [...rec.categories];
    const primaryCat = cats[0]!;
    const meta = ABP_BIG_SIX_CATEGORY_META[primaryCat];
    const detailList = cats.map((c) => ABP_BIG_SIX_CATEGORY_META[c].shortLabel).join(", ");
    const verb = rec.suppressed ? "suppressed" : "shadowed";
    const hybridHint = rec.isPureBigSix
      ? "Consider replacing this item with non-Big-Six utility gear."
      : "Its flat Big Six bonus overlaps ABP while its unique non-Big-Six effects remain active.";
    issues.push(
      Object.freeze({
        id: `audit-abp-big-six-${idx}`,
        category: "abp-big-six" as const,
        tag: rec.suppressed ? "ABP Suppressed Big Six" : "ABP Shadowed Big Six",
        targetLabel: meta.targetLabel,
        targets: Object.freeze([meta.targetLabel.toLowerCase().replaceAll(/\s+/g, "-")]),
        bonusType: meta.bonusType,
        bonusTypeLabel: BONUS_TYPE_LABELS[meta.bonusType] ?? meta.bonusType,
        shadowedLabel: rec.itemName,
        shadowedValueLabel: "Big Six",
        winnerLabel: "Automatic Bonus Progression",
        winnerValueLabel: "ABP",
        summary: `${rec.itemName} (${detailList}) is ${verb} by Automatic Bonus Progression. ${hybridHint}`,
        errataCode: null,
      }),
    );
    idx += 1;
  }

  return {
    issues: Object.freeze(issues),
    coveredSourceKeys,
  };
}

function buildDefenseImbalanceNotices(
  evaluation: CharacterBenchpressingEvaluation,
  abpOptions?: AbpBenchpressingOptions,
): readonly DefenseImbalanceNoticeView[] {
  if (evaluation.defenseImbalanceWarnings.length === 0) {
    return Object.freeze([]);
  }

  const t11 = TABLE_1_1_BY_CR[evaluation.level]!;

  return Object.freeze(
    evaluation.defenseImbalanceWarnings.map((warning) => {
      const vulnMetric = warning.abandonedDefense;
      const vulnGradeObj = evaluation.grades[vulnMetric];
      const vulnLabel = METRIC_LABELS[vulnMetric];
      const vulnValueLabel = vulnGradeObj
        ? formatMetricValue(vulnMetric, vulnGradeObj.rawValue)
        : "—";

      const overSummary = warning.overInvestedDefenses
        .map((m) => {
          const g = evaluation.grades[m];
          return g ? `${METRIC_LABELS[m]} ${formatMetricValue(m, g.effectiveValue)} (BLUE)` : METRIC_LABELS[m];
        })
        .join(", ");

      const failPct =
        warning.failureProbability !== null
          ? Math.round(warning.failureProbability * 100)
          : null;

      let crTargetSummary: string;
      if (vulnMetric === "fort" || vulnMetric === "ref" || vulnMetric === "will") {
        crTargetSummary = `${failPct ?? 0}% failure vs CR ${evaluation.level} primary DC ${t11.primaryDc}`;
      } else if (vulnMetric === "ac") {
        crTargetSummary = `${failPct ?? 0}% hit rate vs CR ${evaluation.level} high attack +${t11.highAtk}`;
      } else {
        crTargetSummary = `Below CR ${evaluation.level} floor (Orange ${vulnGradeObj?.targets.orange ?? "—"})`;
      }

      const suggestedFixes =
        warning.suggestedFixes && warning.suggestedFixes.length > 0
          ? warning.suggestedFixes
          : getBenchpressingSuggestedFixes(vulnMetric, abpOptions);
      const orangeTarget = vulnGradeObj ? formatMetricValue(vulnMetric, vulnGradeObj.targets.orange) : "";
      const greenTarget = vulnGradeObj ? formatMetricValue(vulnMetric, vulnGradeObj.targets.green) : "";

      const summary = `${vulnLabel} ${vulnValueLabel} (${warning.abandonedGrade}) faces ${crTargetSummary} while ${overSummary} is over-invested.`;
      const fixSummary = `Shift resources from ${warning.overInvestedDefenses.map((m) => METRIC_LABELS[m]).join(" / ")} into ${suggestedFixes.slice(0, 3).join(", ")} until ${vulnLabel} reaches ${orangeTarget} (Orange) or ${greenTarget} (Green).`;

      return Object.freeze({
        badge: "NOT RECOMMENDED (Defense Imbalance)" as const,
        severity: warning.severity,
        vulnerableDefense: vulnMetric,
        vulnerableDefenseLabel: vulnLabel,
        vulnerableValueLabel: vulnValueLabel,
        vulnerableGrade: warning.abandonedGrade,
        overInvestedDefenses: warning.overInvestedDefenses,
        overInvestedSummary: overSummary,
        failureProbability: warning.failureProbability,
        failureProbabilityPct: failPct,
        crTargetSummary,
        summary,
        suggestedFixes,
        fixSummary,
      });
    }),
  );
}

function classifyTableBand(
  value: number,
  band: TargetBand,
): { readonly id: TableBandId; readonly label: "Low-Op" | "Standard Table" | "High-Op" } {
  if (value >= band.blue) {
    return { id: "high-op", label: "High-Op" };
  }
  if (value >= band.orange) {
    return { id: "standard-table", label: "Standard Table" };
  }
  return { id: "low-op", label: "Low-Op" };
}

function formatTableBandRange(
  metric: BenchpressingMetric,
  band: TargetBand,
): {
  readonly lowOpRange: string;
  readonly standardTableRange: string;
  readonly highOpRange: string;
} {
  const fmt = (v: number): string => formatMetricValue(metric, v);
  const stdUpper = Number.isInteger(band.blue) ? band.blue - 1 : Math.round((band.blue - 0.1) * 10) / 10;
  return {
    lowOpRange: `< ${fmt(band.orange)}`,
    standardTableRange: `${fmt(band.orange)}–${fmt(stdUpper)}`,
    highOpRange: `${fmt(band.blue)}+`,
  };
}

function buildMetricRowView(
  grade: GradedMetricResult,
  level: number,
): InspectorMetricRowView {
  const t11 = TABLE_1_1_BY_CR[level]!;
  let probabilitySummary: string | null = null;
  if (grade.metric === "fort" || grade.metric === "ref" || grade.metric === "will") {
    if (grade.tooltip.primaryFailureOrHitPct !== null) {
      probabilitySummary = `${Math.round(grade.tooltip.primaryFailureOrHitPct)}% fail vs DC ${t11.primaryDc}`;
    }
  } else if (grade.metric === "ac" && grade.tooltip.primaryFailureOrHitPct !== null) {
    probabilitySummary = `${Math.round(grade.tooltip.primaryFailureOrHitPct)}% hit (avg)`;
  }

  return Object.freeze({
    metric: grade.metric,
    label: METRIC_LABELS[grade.metric],
    relevance: grade.relevance,
    relevanceLabel: RELEVANCE_LABELS[grade.relevance],
    rawValue: grade.rawValue,
    effectiveValue: grade.effectiveValue,
    formattedValue: formatMetricValue(grade.metric, grade.effectiveValue),
    grade: grade.grade,
    gradeClass: `is-${grade.grade.toLowerCase()}`,
    gradeLabel: GRADE_LABELS[grade.grade],
    targetOrangeLabel: formatMetricValue(grade.metric, grade.targets.orange),
    targetGreenLabel: formatMetricValue(grade.metric, grade.targets.green),
    targetBlueLabel: formatMetricValue(grade.metric, grade.targets.blue),
    bestiaryMedianLabel:
      grade.tooltip.bestiaryMedian !== null
        ? formatMetricValue(grade.metric, grade.tooltip.bestiaryMedian)
        : null,
    probabilitySummary,
    note: grade.note.length > 0 ? grade.note : null,
    isOverInvested: grade.tooltip.diminishingReturnsAdvisory !== null,
  });
}

/* -------------------------------------------------------------------------- */
/*  State Lifecycle Helpers                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Creates the default closed state for the opt-in Build Inspector.
 * Never opens automatically on the active play sheet.
 */
export function createBuildInspectorState(
  initialRole: BuildInspectorRoleInput | null = null,
): BuildInspectorState {
  return Object.freeze({
    open: false,
    selectedRole: initialRole,
    activeTab: "benchmarks" as const,
    stackingPage: 1,
    stackingAuditExpanded: null,
    tableBandsExpanded: false,
  });
}

/**
 * Switches the active zero-scroll tab inside the Build Inspector.
 */
export function setBuildInspectorTab(
  state: BuildInspectorState,
  tab: BuildInspectorTabId,
): BuildInspectorState {
  return Object.freeze({
    ...state,
    activeTab: tab,
    stackingAuditExpanded: tab === "stacking" ? true : state.stackingAuditExpanded,
    tableBandsExpanded: tab === "bands" ? true : state.tableBandsExpanded,
  });
}

/**
 * Sets the active page for the Stacking & Errata Audit list.
 */
export function setBuildInspectorStackingPage(
  state: BuildInspectorState,
  page: number,
): BuildInspectorState {
  return Object.freeze({
    ...state,
    stackingPage: Math.max(1, Math.trunc(Number.isFinite(page) ? page : 1)),
  });
}

/**
 * Opens the Build Inspector strictly on explicit click or keyboard interaction.
 * Hover events are ignored to prevent unsolicited UI popups.
 */
export function openBuildInspector(
  state: BuildInspectorState,
  interaction: InspectorOpenInteraction = "click",
): BuildInspectorState {
  if (interaction === "hover") {
    return state;
  }
  return Object.freeze({
    ...state,
    open: true,
  });
}

/**
 * Closes the Build Inspector cleanly.
 */
export function closeBuildInspector(state: BuildInspectorState): BuildInspectorState {
  return Object.freeze({
    ...state,
    open: false,
  });
}

/**
 * Switches the evaluated role inside the Build Inspector.
 */
export function setBuildInspectorRole(
  state: BuildInspectorState,
  role: BuildInspectorRoleInput,
): BuildInspectorState {
  return Object.freeze({
    ...state,
    selectedRole: role,
  });
}

/**
 * Toggles progressive-disclosure sections inside the Build Inspector.
 */
export function toggleBuildInspectorSection(
  state: BuildInspectorState,
  section: "stackingAudit" | "tableBands",
  expanded?: boolean,
): BuildInspectorState {
  if (section === "stackingAudit") {
    const next = expanded ?? !(state.stackingAuditExpanded ?? false);
    return Object.freeze({ ...state, stackingAuditExpanded: next });
  }
  const next = expanded ?? !state.tableBandsExpanded;
  return Object.freeze({ ...state, tableBandsExpanded: next });
}

/* -------------------------------------------------------------------------- */
/*  Primary View-Model Context Builder                                        */
/* -------------------------------------------------------------------------- */

/**
 * Prepares the complete `ApplicationV2` Handlebars context for `build-inspector.hbs`,
 * wired directly to `evaluateCharacterBenchpressing` and `PreparedActorState` / `BonusLedger`.
 */
export function prepareBuildInspectorContext(
  input: PrepareBuildInspectorContextInput,
): BuildInspectorContext {
  const uiState = input.uiState ?? createBuildInspectorState();

  const effectiveRoleInput: BuildInspectorRoleInput =
    uiState.selectedRole
    ?? input.role
    ?? inferBuildInspectorRole(input.preparedActor);

  const { inspectorRole, engineRole } = resolveInspectorRole(effectiveRoleInput);

  let derivedLevel = input.level;
  let mergedStats: Partial<Record<BenchpressingMetric, number | null>> = {};

  if (input.preparedActor) {
    const stage1 =
      "stage1" in input.preparedActor
        ? input.preparedActor.stage1
        : input.preparedActor._stage1;
    if (derivedLevel === undefined) {
      derivedLevel = stage1._inputSnapshot.level;
    }
    mergedStats = extractStatsFromPreparedActor(input.preparedActor, engineRole);
  }

  if (input.stats) {
    for (const [metricKey, rawVal] of Object.entries(input.stats)) {
      const mKey = metricKey as BenchpressingMetric;
      if (rawVal === null || rawVal === undefined) {
        delete mergedStats[mKey];
      } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
        mergedStats[mKey] = rawVal;
      }
    }
  }

  const numericLevel = Number(derivedLevel);
  const safeLevel = Number.isFinite(numericLevel) ? numericLevel : 1;
  const level = Math.max(1, Math.min(20, Math.trunc(safeLevel)));
  const crBench = EMPIRICAL_BENCHPRESSING_BY_CR[level]!;

  // Resolve ABP context strictly (defaults to disabled -> zero ABP behavior or audit noise).
  const preparedAbpSummary = input.preparedActor
    ? ("stage4" in input.preparedActor
        ? input.preparedActor.stage4.abpSummary
        : input.preparedActor.abpSummary) ?? null
    : null;
  const effectiveAbpConfig: AbpRulesConfig | null = input.abpConfig
    ? normalizeAbpConfig(input.abpConfig)
    : preparedAbpSummary?.enabled
      ? normalizeAbpConfig({
          mode: preparedAbpSummary.mode,
          scope: preparedAbpSummary.scope,
          preset: preparedAbpSummary.preset,
          tweaks: preparedAbpSummary.profile.tweaks,
        })
      : null;
  const abpEnabled =
    input.abpEnabled === false
      ? false
      : input.abpEnabled === true
        || (effectiveAbpConfig !== null && effectiveAbpConfig.mode !== "disabled")
        || preparedAbpSummary?.enabled === true;
  const abpOptions: AbpBenchpressingOptions = abpEnabled
    ? { abpEnabled: true, ...(effectiveAbpConfig ? { abpConfig: effectiveAbpConfig } : {}) }
    : { abpEnabled: false };

  const evaluation = evaluateCharacterBenchpressing({
    name: input.name,
    level,
    role: engineRole,
    stats: mergedStats,
    ...(abpEnabled ? abpOptions : {}),
    ...(input.missChancePct !== undefined ? { missChancePct: input.missChancePct } : {}),
    ...(input.isTouchAttacker !== undefined ? { isTouchAttacker: input.isTouchAttacker } : {}),
    ...(input.sustainablePeakRoundsPerDay !== undefined
      ? { sustainablePeakRoundsPerDay: input.sustainablePeakRoundsPerDay }
      : {}),
  });

  const metricRows: InspectorMetricRowView[] = [];
  const tableBandRows: Standard30BandRowView[] = [];
  let lowOpCount = 0;
  let standardCount = 0;
  let highOpCount = 0;

  for (const grade of Object.values(evaluation.grades)) {
    if (!grade) continue;
    metricRows.push(buildMetricRowView(grade, level));

    const bandClass = classifyTableBand(grade.effectiveValue, grade.targets);
    if (bandClass.id === "low-op") lowOpCount += 1;
    else if (bandClass.id === "standard-table") standardCount += 1;
    else highOpCount += 1;

    const ranges = formatTableBandRange(grade.metric, grade.targets);
    tableBandRows.push(
      Object.freeze({
        metric: grade.metric,
        label: METRIC_LABELS[grade.metric],
        formattedValue: formatMetricValue(grade.metric, grade.effectiveValue),
        bandId: bandClass.id,
        bandLabel: bandClass.label,
        lowOpRange: ranges.lowOpRange,
        standardTableRange: ranges.standardTableRange,
        highOpRange: ranges.highOpRange,
        bestiaryMedianLabel:
          grade.tooltip.bestiaryMedian !== null
            ? formatMetricValue(grade.metric, grade.tooltip.bestiaryMedian)
            : null,
      }),
    );
  }

  let tableBandSummary: OverallTableBand = "Standard Table";
  if (evaluation.defenseImbalanceWarnings.length > 0 || (highOpCount > 0 && lowOpCount > 0)) {
    tableBandSummary = "Mixed (Skewed)";
  } else if (highOpCount > 0 && highOpCount >= standardCount) {
    tableBandSummary = "High-Op";
  } else if (lowOpCount > 0 && lowOpCount > standardCount) {
    tableBandSummary = "Low-Op";
  }

  const defenseImbalanceNotices = buildDefenseImbalanceNotices(evaluation, abpOptions);
  const hasDefenseImbalance = defenseImbalanceNotices.length > 0;

  const upgradeAdvice: readonly BuilderUpgradeAdvice[] = Object.freeze(
    (input.upgradeCandidates ?? []).map((candidate) =>
      evaluateBuilderUpgrade(evaluation, candidate, abpEnabled ? abpOptions : undefined),
    ),
  );

  const rawShadowedDiagnostics = collectShadowedDiagnostics(input);
  let abpBigSixIssues: readonly StackingAuditIssueView[] = Object.freeze([]);
  let filteredShadowedDiagnostics = rawShadowedDiagnostics;

  if (abpEnabled) {
    const abpAudit = buildAbpBigSixAuditIssues(input, effectiveAbpConfig, rawShadowedDiagnostics);
    abpBigSixIssues = abpAudit.issues;
    if (abpAudit.coveredSourceKeys.size > 0) {
      filteredShadowedDiagnostics = rawShadowedDiagnostics.filter((diag) => {
        if (!diag.shadowedByTag.toLowerCase().startsWith("abp:")) return true;
        return (
          !abpAudit.coveredSourceKeys.has(diag.sourceLabel.trim().toLowerCase())
          && !abpAudit.coveredSourceKeys.has(diag.sourceTag.trim().toLowerCase())
        );
      });
    }
  }

  const baseStackingIssues = buildStackingAuditIssues(filteredShadowedDiagnostics);
  const stackingIssues: readonly StackingAuditIssueView[] =
    abpBigSixIssues.length > 0
      ? Object.freeze([...abpBigSixIssues, ...baseStackingIssues])
      : baseStackingIssues;
  const hasStackingIssues = stackingIssues.length > 0;
  const pagedStackingIssues = paginateItems(stackingIssues, uiState.stackingPage ?? 1, 6, "issues");
  const activeTab: BuildInspectorTabId = uiState.activeTab ?? "benchmarks";
  // Collapses cleanly when there are zero issues!
  const stackingAuditExpanded = hasStackingIssues
    ? (uiState.stackingAuditExpanded ?? true)
    : false;

  const pipelineLegalityDiagnostics: PipelineLegalityDiagnosticView[] = [];
  if (input.preparedActor) {
    const stage4 = "stage4" in input.preparedActor ? input.preparedActor.stage4 : input.preparedActor;
    const diag = stage4.derived.diagnostics;
    for (let i = 0; i < (diag.archetypeConflicts?.length ?? 0); i += 1) {
      const c = diag.archetypeConflicts[i]!;
      pipelineLegalityDiagnostics.push(
        Object.freeze({
          id: `pipe-arch-${i}`,
          kind: "archetype-conflict" as const,
          tag: "Archetype Conflict",
          summary: `${c.archetypeA} and ${c.archetypeB} conflict on '${c.featureTag}' (${c.reason}).`,
        }),
      );
    }
    for (let i = 0; i < (diag.statReplacementAmbiguities?.length ?? 0); i += 1) {
      const amb = diag.statReplacementAmbiguities[i]!;
      pipelineLegalityDiagnostics.push(
        Object.freeze({
          id: `pipe-stat-${i}`,
          kind: "stat-replacement-ambiguity" as const,
          tag: "Stat Replacement Ambiguity",
          summary: `Multiple stat replacements tie on '${amb.target}' at tier ${amb.tier}: ${amb.tiedSources.join(", ")}.`,
        }),
      );
    }
    if ((diag.blockedAbilityCycleCount ?? 0) > 0) {
      pipelineLegalityDiagnostics.push(
        Object.freeze({
          id: "pipe-cycle-0",
          kind: "ability-cycle" as const,
          tag: "Blocked Ability Cycle",
          summary: `Blocked ${diag.blockedAbilityCycleCount} circular ability-dependency rule(s) during Stage 2 preparation.`,
        }),
      );
    }
  }

  const roleChoices: readonly InspectorRoleChoiceView[] = Object.freeze(
    INSPECTOR_PRIMARY_ROLES.map((id) =>
      Object.freeze({
        id,
        label: getRoleDisplayLabel(id, "inspector"),
        engineRole: INSPECTOR_ROLE_META[id].engineRole,
        active: id === inspectorRole,
      }),
    ),
  );

  const exemptMetricLabels = Object.freeze(
    evaluation.exemptMetrics.map((m) => METRIC_LABELS[m]),
  );

  const provenance: BuildInspectorProvenance = Object.freeze({
    original_book_verified: false as const,
    originalBookVerified: false as const,
    bestiarySampleSize: 3658 as const,
    crSampleSize: crBench.sampleSize,
    standardCohortSize: 30 as const,
    calibrationSummary: `Empirical 3,658-creature Bestiary audit (CR ${level}, n=${crBench.sampleSize}) & Standard-30 table bands (original_book_verified: false).`,
  });

  return Object.freeze({
    open: uiState.open,
    optInOnly: true as const,
    template: BUILD_INSPECTOR_TEMPLATE,
    name: evaluation.name,
    level: evaluation.level,
    inspectorRole,
    inspectorRoleLabel: getRoleDisplayLabel(inspectorRole, "inspector"),
    engineRole: evaluation.role,
    roleChoices,
    exemptMetrics: evaluation.exemptMetrics,
    exemptMetricLabels,
    hasExemptMetrics: evaluation.exemptMetrics.length > 0,
    metricRows: Object.freeze(metricRows),
    hasMetrics: metricRows.length > 0,
    defenseBalanceScore: evaluation.defenseBalanceScore,
    hasDefenseImbalance,
    defenseImbalanceHeadline: hasDefenseImbalance
      ? ("NOT RECOMMENDED (Defense Imbalance)" as const)
      : null,
    defenseImbalanceNotices,
    upgradeAdvice,
    hasUpgradeAdvice: upgradeAdvice.length > 0,
    attritionWarning: evaluation.attritionOverlay?.warning ?? null,
    stackingIssues,
    pagedStackingIssues,
    stackingIssueCount: stackingIssues.length,
    hasStackingIssues,
    stackingAuditExpanded,
    abpEnabled,
    abpBigSixIssues,
    pipelineLegalityDiagnostics: Object.freeze(pipelineLegalityDiagnostics),
    hasPipelineLegalityDiagnostics: pipelineLegalityDiagnostics.length > 0,
    activeTab,
    isTabBenchmarks: activeTab === "benchmarks",
    isTabStacking: activeTab === "stacking",
    isTabBands: activeTab === "bands",
    tableBandSummary,
    tableBandRows: Object.freeze(tableBandRows),
    hasTableBandRows: tableBandRows.length > 0,
    tableBandsExpanded: uiState.tableBandsExpanded,
    evaluation,
    provenance,
    original_book_verified: false as const,
    originalBookVerified: false as const,
  });
}

/* -------------------------------------------------------------------------- */
/*  ApplicationV2 Action Handlers                                             */
/* -------------------------------------------------------------------------- */

export interface BuildInspectorActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

export interface BuildInspectorActionCallbacks {
  readonly onSelectRole?: (role: InspectorRoleId) => void | Promise<void>;
  readonly onSwitchTab?: (tab: BuildInspectorTabId) => void | Promise<void>;
  readonly onSetStackingPage?: (delta: number) => void | Promise<void>;
  readonly onToggleSection?: (section: "stackingAudit" | "tableBands") => void | Promise<void>;
  readonly onClose?: () => void | Promise<void>;
}

export type BuildInspectorActionHandler = (
  event: unknown,
  target: BuildInspectorActionTargetLike,
) => void | Promise<void>;

/**
 * Builds Foundry v14 `ApplicationV2` `DEFAULT_OPTIONS.actions` handlers for `build-inspector.hbs`.
 */
export function createBuildInspectorActionHandlers(
  callbacks: BuildInspectorActionCallbacks,
): Readonly<Record<string, BuildInspectorActionHandler>> {
  return Object.freeze({
    selectInspectorRole: (_event, target) => {
      const role = target.dataset?.role as InspectorRoleId | undefined;
      if (!role || !(role in INSPECTOR_ROLE_META) || !callbacks.onSelectRole) return;
      return callbacks.onSelectRole(role);
    },
    switchInspectorTab: (_event, target) => {
      const tab = target.dataset?.tab as BuildInspectorTabId | undefined;
      if ((tab !== "benchmarks" && tab !== "stacking" && tab !== "bands") || !callbacks.onSwitchTab) {
        return;
      }
      return callbacks.onSwitchTab(tab);
    },
    setInspectorStackingPage: (_event, target) => {
      const delta = Number(target.dataset?.delta ?? "0");
      if (!Number.isFinite(delta) || delta === 0 || !callbacks.onSetStackingPage) return;
      return callbacks.onSetStackingPage(Math.trunc(delta));
    },
    toggleInspectorSection: (_event, target) => {
      const section = target.dataset?.section;
      if (
        (section !== "stackingAudit" && section !== "tableBands")
        || !callbacks.onToggleSection
      ) {
        return;
      }
      return callbacks.onToggleSection(section);
    },
    closeBuildInspector: () => callbacks.onClose?.(),
  });
}
