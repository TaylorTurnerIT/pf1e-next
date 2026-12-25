/**
 * PF1e-Next Compact Single-Screen NPC Sheet (`module/ux-next/sheets/npc-compact-sheet.ts`).
 *
 * Progressive Disclosure & Zero Clutter invariants (PF2e NPC Sheet Standard):
 * - Fits comfortably on a calm ~620px-wide single screen.
 * - Sticky Defense Bar shows only HP, AC / Touch / FF, CMD, Fort / Ref / Will, and
 *   compact DR / ER / SR / Immunity / Vulnerability pills strictly when non-zero.
 * - 1-click Melee & Ranged Strikes synthesized directly via `buildUnifiedStrikes`.
 * - 1-click Spells & SLAs with remaining uses — omitted entirely for non-casters.
 * - Universal Monster Rules / Special Abilities, Tactics & Stats, and Bio live inside
 *   collapsed `<details>` disclosures and are omitted entirely when empty.
 * - Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import type { AbilityKey, SaveKey, SizeKey } from "../../engine/types";
import type { PipelineStage4State, PreparedActorState } from "../../rules/index";
import {
  buildUnifiedStrikes,
  formatSignedBonus,
  type StrikeActorState,
  type StrikeAttackChipKind,
  type StrikeItemInput,
  type StrikeRollOptions,
  type StrikeRollOptionsInput,
  type UnifiedStrikeViewModel,
} from "../../combat-next/strike-factory";
import { crToXp } from "../../combat-next/encounter-tuner";
import type { GmTacticalAdviceView } from "../apps/gm-tactical-advisor";

export const NPC_COMPACT_TEMPLATE =
  "systems/pf1-next/templates/actors/npc-compact-next.hbs" as const;

/**
 * Foundry v14 `ApplicationV2` sheet configuration contract for the Compact NPC Sheet.
 */
export const NPC_COMPACT_SHEET_CONFIG = Object.freeze({
  id: "pf1-next-npc-compact",
  template: NPC_COMPACT_TEMPLATE,
  width: 620,
  classes: Object.freeze(["pf1-next-npc-compact", "themed"]),
});

const SIZE_LABELS: Readonly<Record<SizeKey, string>> = Object.freeze({
  fine: "Fine",
  dim: "Diminutive",
  tiny: "Tiny",
  sm: "Small",
  med: "Medium",
  lg: "Large",
  huge: "Huge",
  grg: "Gargantuan",
  col: "Colossal",
});

const SAVE_SHORT_LABELS: Readonly<Record<SaveKey, string>> = Object.freeze({
  fort: "Fort",
  ref: "Ref",
  will: "Will",
});

const ABILITY_SHORT_LABELS: Readonly<Record<AbilityKey, string>> = Object.freeze({
  str: "Str",
  dex: "Dex",
  con: "Con",
  int: "Int",
  wis: "Wis",
  cha: "Cha",
});

const ORDINAL_LEVEL_LABELS: Readonly<Record<number, string>> = Object.freeze({
  0: "0-Level",
  1: "1st",
  2: "2nd",
  3: "3rd",
  4: "4th",
  5: "5th",
  6: "6th",
  7: "7th",
  8: "8th",
  9: "9th",
});

const NPC_DEFENSE_TOOLTIP_KEYS: ReadonlySet<string> = Object.freeze(new Set([
  "dr",
  "er",
  "sr",
  "immune",
  "weak",
  "regen",
  "fast-healing",
]));

const NPC_UMR_TOOLTIP_KEYS: ReadonlySet<string> = Object.freeze(new Set([
  "grab",
  "pounce",
  "rake",
  "trample",
  "incorporeal",
  "swarm",
  "rend",
  "constrict",
  "swallow-whole",
  "breath-weapon",
  "ferocity",
  "frightful-presence",
  "poison",
  "disease",
  "energy-drain",
  "gaze",
  "web",
  "see-in-darkness",
  "blindsight",
  "blindsense",
  "tremorsense",
  "scent",
  "telepathy",
  "change-shape",
  "amorphous",
  "flight",
]));

function normalizeNpcTooltipSlug(raw: string): string {
  const withoutParens = raw.replace(/\([^)]*\)/g, " ");
  const beforeDashDetail = withoutParens.replace(/\s+[—–-]\s+.*$/, " ");
  const withoutMeasures = beforeDashDetail
    .replace(
      /\b\d+(?:\.\d+)?\s*(?:ft\.?|feet|squares?|rounds?|min(?:utes?)?|hrs?|hours?|days?|levels?)\b/gi,
      " ",
    )
    .trim()
    .replace(/\s+\d+$/, "");
  return withoutMeasures
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolveNpcUmrTooltipRef(rawName: string): string | null {
  const slug = normalizeNpcTooltipSlug(rawName);
  if (!slug) return null;
  if (NPC_UMR_TOOLTIP_KEYS.has(slug)) return `umr:${slug}`;
  if (slug === "swarm-traits") return "umr:swarm";
  if (slug === "incorporeal-traits") return "umr:incorporeal";
  if (slug === "regeneration" || slug === "regen") return "npc:regen";
  if (slug === "fast-healing") return "npc:fast-healing";
  return null;
}

function resolveNpcDefensePillTooltipRef(pill: NpcDefensePillView): string | null {
  if (NPC_DEFENSE_TOOLTIP_KEYS.has(pill.kind)) {
    return `npc:${pill.kind}`;
  }
  if (pill.kind === "defensive") {
    const parts = pill.value.split(/[,;]/);
    for (const part of parts) {
      const ref = resolveNpcUmrTooltipRef(part);
      if (ref) return ref;
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Public Input Contracts                                                    */
/* -------------------------------------------------------------------------- */

export interface NpcCompactHpInput {
  readonly current: number;
  readonly max: number;
  readonly temp?: number;
}

export interface NpcCompactSpeedsInput {
  readonly land?: number;
  readonly fly?: number;
  readonly flyManeuverability?: string;
  readonly swim?: number;
  readonly climb?: number;
  readonly burrow?: number;
}

export interface NpcCompactDrInput {
  readonly value: number;
  readonly bypass?: string;
  readonly bypassLogic?: "none" | "or" | "and";
  readonly bypassTraits?: readonly string[];
}

export interface NpcSpellEntryInput {
  readonly id: string;
  readonly name: string;
  readonly kind: "spell" | "sla";
  readonly level?: number;
  readonly usesRemaining?: number | null;
  readonly usesMax?: number | null;
  /** Optional display frequency for SLAs/at-will entries (e.g., "At Will", "3/day", "Constant"). */
  readonly frequency?: string;
  readonly saveDc?: number | null;
  readonly saveType?: SaveKey | null;
  readonly school?: string;
  readonly castingTime?: string;
}

export interface NpcSpecialAbilityInput {
  readonly id: string;
  readonly name: string;
  readonly category?: "ex" | "su" | "sp" | "umr" | "aura";
  readonly summary: string;
  readonly saveType?: SaveKey | null;
  readonly saveDc?: number | null;
  readonly damageFormula?: string | null;
  readonly usesRemaining?: number | null;
  readonly usesMax?: number | null;
  readonly frequency?: string | null;
  readonly actionable?: boolean;
}

export interface NpcTacticsInput {
  readonly beforeCombat?: string;
  readonly duringCombat?: string;
  readonly morale?: string;
}

export interface NpcSkillInput {
  readonly name: string;
  readonly bonus: number;
}

export interface NpcCompactActorInput {
  readonly id: string;
  readonly name: string;
  readonly img?: string | null;
  readonly cr: number;
  readonly xp?: number;
  readonly alignment?: string;
  readonly size?: SizeKey;
  readonly creatureType?: string;
  readonly subtypes?: readonly string[];
  readonly hp: NpcCompactHpInput;
  readonly ac?: {
    readonly normal: number;
    readonly touch: number;
    readonly flatFooted: number;
  };
  readonly cmd?: number;
  readonly cmb?: number;
  readonly saves?: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
  };
  readonly init?: number;
  readonly perception?: number;
  readonly senses?: readonly string[];
  readonly speeds?: NpcCompactSpeedsInput;
  readonly spaceFt?: number;
  readonly reachFt?: number;
  readonly bab?: number;
  readonly abilities?: Partial<Record<AbilityKey, number>>;
  readonly sr?: number;
  readonly dr?: readonly NpcCompactDrInput[];
  readonly energyResistance?: Readonly<Record<string, number>>;
  readonly immunities?: readonly string[];
  readonly vulnerabilities?: readonly string[];
  readonly hardness?: number;
  readonly defensiveAbilities?: readonly string[];
  readonly preparedState?: PreparedActorState | PipelineStage4State;
  readonly actorState?: StrikeActorState;
  readonly items?: readonly StrikeItemInput[];
  readonly strikes?: readonly UnifiedStrikeViewModel[];
  readonly rollOptions?: StrikeRollOptionsInput;
  readonly casterLevel?: number;
  readonly concentration?: number;
  readonly spells?: readonly NpcSpellEntryInput[];
  readonly specialAbilities?: readonly NpcSpecialAbilityInput[];
  readonly tactics?: NpcTacticsInput;
  readonly skills?: readonly NpcSkillInput[];
  readonly feats?: readonly string[];
  readonly gear?: readonly string[];
  readonly languages?: readonly string[];
  readonly bio?: string;
}

export interface PrepareNpcCompactContextInput {
  readonly actor: NpcCompactActorInput;
  readonly editable?: boolean;
  /** Optional GM-only live tactical advice (omitted when null/not GM). */
  readonly tacticalAdvice?: GmTacticalAdviceView | null;
}

/* -------------------------------------------------------------------------- */
/*  View Model Contracts                                                      */
/* -------------------------------------------------------------------------- */

export type NpcDefensePillKind = "dr" | "sr" | "er" | "immune" | "weak" | "hardness" | "defensive";

export interface NpcDefensePillView {
  readonly kind: NpcDefensePillKind;
  readonly label: string;
  readonly value: string;
}

export interface NpcSaveButtonView {
  readonly key: SaveKey;
  readonly label: string;
  readonly value: number;
  readonly formatted: string;
  readonly ariaLabel: string;
}

export interface NpcStrikeChipView {
  readonly index: number;
  readonly bonus: number;
  readonly label: string;
  readonly kind: StrikeAttackChipKind;
  readonly ariaLabel: string;
}

export interface NpcStrikeRowView {
  readonly id: string;
  readonly sourceItemId: string;
  readonly label: string;
  readonly category: UnifiedStrikeViewModel["category"];
  readonly chips: readonly NpcStrikeChipView[];
  readonly showFullAttack: boolean;
  readonly damageSummary: string;
  readonly hasDamage: boolean;
  readonly critNote: string | null;
  readonly rangeOrReachNote: string | null;
}

export interface NpcSpellChipView {
  readonly id: string;
  readonly name: string;
  readonly kind: "spell" | "sla";
  readonly level: number | null;
  readonly dcLabel: string | null;
  readonly usesLabel: string | null;
  readonly depleted: boolean;
  readonly ariaLabel: string;
}

export interface NpcSpellGroupView {
  readonly key: string;
  readonly heading: string;
  readonly entries: readonly NpcSpellChipView[];
}

export interface NpcSpecialAbilityView {
  readonly id: string;
  readonly name: string;
  readonly tagLabel: string | null;
  readonly metaLabel: string | null;
  readonly summary: string;
  readonly actionable: boolean;
  readonly actionLabel: string | null;
  readonly tooltipRef: string | null;
}

export interface NpcSenseItemView {
  readonly label: string;
  readonly tooltipRef: string | null;
}

export interface NpcAbilityScoreView {
  readonly key: AbilityKey;
  readonly label: string;
  readonly score: number;
  readonly modFormatted: string;
}

export interface NpcCompactContext {
  readonly actorId: string;
  readonly name: string;
  readonly img: string | null;
  readonly editable: boolean;
  readonly sheetWidthPx: number;
  readonly crLabel: string;
  readonly xpLabel: string;
  readonly traitsSubtitle: string;
  readonly initFormatted: string;
  readonly perceptionFormatted: string | null;
  readonly sensesLine: string | null;
  readonly senseItems: readonly NpcSenseItemView[];
  readonly speedLine: string | null;
  readonly reachLine: string | null;
  readonly hp: {
    readonly current: number;
    readonly max: number;
    readonly temp: number;
    readonly hasTemp: boolean;
    readonly pct: number;
    readonly status: "healthy" | "bloodied" | "critical" | "down";
  };
  readonly defenses: {
    readonly ac: number;
    readonly touch: number;
    readonly flatFooted: number;
    readonly cmd: number;
    readonly saves: readonly NpcSaveButtonView[];
  };
  readonly defensePills: readonly NpcDefensePillView[];
  readonly defensePillTooltips: readonly (string | null)[];
  readonly hasDefensePills: boolean;
  readonly meleeStrikes: readonly NpcStrikeRowView[];
  readonly hasMeleeStrikes: boolean;
  readonly rangedStrikes: readonly NpcStrikeRowView[];
  readonly hasRangedStrikes: boolean;
  readonly hasStrikes: boolean;
  readonly spellsMetaLine: string | null;
  readonly slas: readonly NpcSpellChipView[];
  readonly hasSlas: boolean;
  readonly spellGroups: readonly NpcSpellGroupView[];
  readonly hasSpells: boolean;
  readonly hasSpellsSection: boolean;
  readonly specialAbilities: readonly NpcSpecialAbilityView[];
  readonly hasSpecialAbilities: boolean;
  readonly specialAbilitiesDefaultOpen: false;
  readonly tactics: {
    readonly beforeCombat: string | null;
    readonly duringCombat: string | null;
    readonly morale: string | null;
    readonly hasAny: boolean;
  };
  readonly abilityScores: readonly NpcAbilityScoreView[];
  readonly hasAbilityScores: boolean;
  readonly babFormatted: string | null;
  readonly cmbFormatted: string | null;
  readonly skillsLine: string | null;
  readonly featsLine: string | null;
  readonly gearLine: string | null;
  readonly languagesLine: string | null;
  readonly hasTacticsOrStats: boolean;
  readonly tacticsDefaultOpen: false;
  readonly tacticalAdvice: GmTacticalAdviceView | null;
  readonly hasTacticalAdvice: boolean;
  readonly bio: string | null;
  readonly hasBio: boolean;
  readonly bioDefaultOpen: false;
}

/* -------------------------------------------------------------------------- */
/*  Formatting & Extraction Helpers                                           */
/* -------------------------------------------------------------------------- */

function extractStage4(
  prepared: PreparedActorState | PipelineStage4State | undefined,
): PipelineStage4State | null {
  if (!prepared) return null;
  return "stage4" in prepared ? prepared.stage4 : prepared;
}

function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function formatCrLabel(cr: number): string {
  if (!Number.isFinite(cr) || cr <= 0) return "CR 0";
  if (Math.abs(cr - 0.5) < 0.01) return "CR 1/2";
  if (Math.abs(cr - 0.333) < 0.02) return "CR 1/3";
  if (Math.abs(cr - 0.25) < 0.01) return "CR 1/4";
  if (Math.abs(cr - 0.167) < 0.02) return "CR 1/6";
  if (Math.abs(cr - 0.125) < 0.01) return "CR 1/8";
  return `CR ${Math.round(cr)}`;
}

function capitalizeWord(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "";
  return clean
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatDrValue(dr: NpcCompactDrInput): string {
  if (dr.bypass && dr.bypass.trim().length > 0) {
    return `${dr.value}/${dr.bypass.trim()}`;
  }
  const traits = (dr.bypassTraits ?? []).map((t) => capitalizeWord(t).toLowerCase()).filter(Boolean);
  if (traits.length === 0 || dr.bypassLogic === "none") {
    return `${dr.value}/—`;
  }
  const joiner = dr.bypassLogic === "and" ? " and " : " or ";
  return `${dr.value}/${traits.join(joiner)}`;
}

function formatSpeedLine(speeds: NpcCompactSpeedsInput | undefined): string | null {
  if (!speeds) return null;
  const parts: string[] = [];
  if (speeds.land && speeds.land > 0) parts.push(`${speeds.land} ft.`);
  if (speeds.fly && speeds.fly > 0) {
    parts.push(
      speeds.flyManeuverability
        ? `fly ${speeds.fly} ft. (${speeds.flyManeuverability})`
        : `fly ${speeds.fly} ft.`,
    );
  }
  if (speeds.swim && speeds.swim > 0) parts.push(`swim ${speeds.swim} ft.`);
  if (speeds.climb && speeds.climb > 0) parts.push(`climb ${speeds.climb} ft.`);
  if (speeds.burrow && speeds.burrow > 0) parts.push(`burrow ${speeds.burrow} ft.`);
  return parts.length > 0 ? parts.join(", ") : null;
}

function buildDefensePills(
  actor: NpcCompactActorInput,
  stage4: PipelineStage4State | null,
): NpcDefensePillView[] {
  const pills: NpcDefensePillView[] = [];

  // 1. Damage Reduction (non-zero only)
  const drValues: string[] = [];
  if (actor.dr && actor.dr.length > 0) {
    for (const dr of actor.dr) {
      if (dr.value > 0) drValues.push(formatDrValue(dr));
    }
  } else if (stage4 && stage4.derived.defenses.dr.length > 0) {
    for (const dr of stage4.derived.defenses.dr) {
      if (dr.value > 0) {
        drValues.push(
          formatDrValue({
            value: dr.value,
            bypassLogic: dr.bypassLogic,
            bypassTraits: dr.bypassTraits,
          }),
        );
      }
    }
  }
  if (drValues.length > 0) {
    pills.push({ kind: "dr", label: "DR", value: drValues.join("; ") });
  }

  // 2. Spell Resistance (strictly > 0)
  if (actor.sr !== undefined && actor.sr > 0) {
    pills.push({ kind: "sr", label: "SR", value: String(Math.trunc(actor.sr)) });
  }

  // 3. Energy Resistance (non-zero entries only)
  const erParts: string[] = [];
  if (actor.energyResistance) {
    for (const [energy, val] of Object.entries(actor.energyResistance)) {
      if (Number.isFinite(val) && val > 0) {
        erParts.push(`${capitalizeWord(energy)} ${Math.trunc(val)}`);
      }
    }
  } else if (stage4 && stage4.derived.defenses.energyResistance.size > 0) {
    for (const [energy, val] of stage4.derived.defenses.energyResistance.entries()) {
      if (Number.isFinite(val) && val > 0) {
        erParts.push(`${capitalizeWord(energy)} ${Math.trunc(val)}`);
      }
    }
  }
  if (erParts.length > 0) {
    pills.push({ kind: "er", label: "Resist", value: erParts.join(", ") });
  }

  // 4. Hardness (strictly > 0)
  const hardness = actor.hardness ?? stage4?.derived.defenses.hardness ?? 0;
  if (hardness > 0) {
    pills.push({ kind: "hardness", label: "Hardness", value: String(Math.trunc(hardness)) });
  }

  // 5. Immunities (non-empty only)
  const immList: string[] = [];
  if (actor.immunities && actor.immunities.length > 0) {
    for (const imm of actor.immunities) {
      const clean = capitalizeWord(imm);
      if (clean && !immList.includes(clean)) immList.push(clean);
    }
  } else if (stage4) {
    for (const imm of stage4.derived.defenses.damageImmunities) {
      const clean = capitalizeWord(imm);
      if (clean && !immList.includes(clean)) immList.push(clean);
    }
    for (const imm of stage4.derived.defenses.conditionImmunities) {
      const clean = capitalizeWord(imm);
      if (clean && !immList.includes(clean)) immList.push(clean);
    }
  }
  if (immList.length > 0) {
    pills.push({ kind: "immune", label: "Immune", value: immList.join(", ") });
  }

  // 6. Vulnerabilities (non-empty only)
  const vulnList: string[] = [];
  if (actor.vulnerabilities && actor.vulnerabilities.length > 0) {
    for (const v of actor.vulnerabilities) {
      const clean = capitalizeWord(v);
      if (clean && !vulnList.includes(clean)) vulnList.push(clean);
    }
  } else if (stage4 && stage4.derived.defenses.vulnerabilities.size > 0) {
    for (const v of stage4.derived.defenses.vulnerabilities) {
      const clean = capitalizeWord(v);
      if (clean && !vulnList.includes(clean)) vulnList.push(clean);
    }
  }
  if (vulnList.length > 0) {
    pills.push({ kind: "weak", label: "Weak", value: vulnList.join(", ") });
  }

  // 7. Defensive Abilities (e.g., Regeneration, Uncanny Dodge)
  if (actor.defensiveAbilities && actor.defensiveAbilities.length > 0) {
    const cleanDefs = actor.defensiveAbilities.map((s) => s.trim()).filter(Boolean);
    if (cleanDefs.length > 0) {
      pills.push({ kind: "defensive", label: "Defenses", value: cleanDefs.join(", ") });
    }
  }

  return pills;
}

function buildStrikeActorState(
  actor: NpcCompactActorInput,
  stage4: PipelineStage4State | null,
): StrikeActorState {
  if (actor.actorState) return actor.actorState;

  const mods: Record<AbilityKey, number> = stage4
    ? { ...stage4._stage2.abilityMods }
    : {
      str: abilityMod(actor.abilities?.str ?? 10),
      dex: abilityMod(actor.abilities?.dex ?? 10),
      con: abilityMod(actor.abilities?.con ?? 10),
      int: abilityMod(actor.abilities?.int ?? 10),
      wis: abilityMod(actor.abilities?.wis ?? 10),
      cha: abilityMod(actor.abilities?.cha ?? 10),
    };

  const attackerDrTraits: string[] = [];
  for (const dr of actor.dr ?? []) {
    if (dr.bypassTraits) attackerDrTraits.push(...dr.bypassTraits);
    else if (dr.bypass) attackerDrTraits.push(dr.bypass);
  }

  return {
    actorId: actor.id,
    bab: actor.bab ?? stage4?._stage1._inputSnapshot.bab ?? Math.max(1, Math.round(actor.cr)),
    level: stage4?._stage1._inputSnapshot.level ?? Math.max(1, Math.round(actor.cr)),
    size: actor.size ?? stage4?._stage2.size ?? "med",
    abilityMods: mods,
    reachFt: actor.reachFt ?? stage4?.derived.reach.melee ?? 5,
    attackerDrTraits,
    ...(stage4 ? { preparedState: stage4 } : {}),
  };
}

function mergeNpcStrikeRollOptions(input: StrikeRollOptionsInput): StrikeRollOptions {
  if (!input) {
    return { includeUnarmed: false, includeManeuvers: false };
  }
  if (Array.isArray(input) || input instanceof Set) {
    return {
      options: input,
      includeUnarmed: false,
      includeManeuvers: false,
    };
  }
  if ("options" in input && "values" in input && input.options instanceof Set) {
    return {
      options: input.options,
      includeUnarmed: false,
      includeManeuvers: false,
    };
  }
  const opts = input as StrikeRollOptions;
  return {
    ...opts,
    includeUnarmed: opts.includeUnarmed ?? false,
    includeManeuvers: opts.includeManeuvers ?? false,
  };
}

function toNpcStrikeRow(strike: UnifiedStrikeViewModel): NpcStrikeRowView {
  const chips: NpcStrikeChipView[] = strike.attacks.map((chip) => ({
    index: chip.index,
    bonus: chip.bonus,
    label: chip.formattedBonus,
    kind: chip.kind,
    ariaLabel: `${strike.label} attack ${chip.index + 1} (${chip.formattedBonus})`,
  }));

  const isStandardCrit = strike.critSummary === "20/×2" || strike.critSummary === "20/x2";
  let rangeOrReachNote: string | null = null;
  if (strike.rangeIncrementFt !== null && strike.rangeIncrementFt > 0) {
    rangeOrReachNote = `${strike.rangeIncrementFt} ft.`;
  } else if (strike.reachFt !== null && strike.reachFt > 5) {
    rangeOrReachNote = `reach ${strike.reachFt} ft.`;
  }

  return {
    id: strike.id,
    sourceItemId: strike.sourceItemId,
    label: strike.label,
    category: strike.category,
    chips,
    showFullAttack: chips.length > 1,
    damageSummary: strike.damageSummary,
    hasDamage: strike.damageSummary.length > 0,
    critNote: isStandardCrit ? null : strike.critSummary,
    rangeOrReachNote,
  };
}

function toNpcSpellChip(entry: NpcSpellEntryInput): NpcSpellChipView {
  const hasCounts = entry.usesRemaining !== undefined && entry.usesRemaining !== null;
  let usesLabel: string | null = null;
  let depleted = false;

  if (hasCounts) {
    const rem = Math.max(0, Math.trunc(entry.usesRemaining!));
    depleted = rem <= 0;
    usesLabel = entry.usesMax !== undefined && entry.usesMax !== null
      ? `${rem}/${Math.max(rem, Math.trunc(entry.usesMax))}`
      : `${rem} left`;
  } else if (entry.frequency && entry.frequency.trim().length > 0) {
    usesLabel = entry.frequency.trim();
  }

  const dcLabel = entry.saveDc && entry.saveDc > 0
    ? `DC ${Math.trunc(entry.saveDc)}${entry.saveType ? ` ${SAVE_SHORT_LABELS[entry.saveType]}` : ""}`
    : null;

  const ariaParts = [entry.name];
  if (dcLabel) ariaParts.push(dcLabel);
  if (usesLabel) ariaParts.push(usesLabel);

  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    level: entry.level ?? null,
    dcLabel,
    usesLabel,
    depleted,
    ariaLabel: ariaParts.join(", "),
  };
}

function toNpcSpecialAbilityView(entry: NpcSpecialAbilityInput): NpcSpecialAbilityView {
  const tagMap: Readonly<Record<NonNullable<NpcSpecialAbilityInput["category"]>, string>> = {
    ex: "Ex",
    su: "Su",
    sp: "Sp",
    umr: "UMR",
    aura: "Aura",
  };
  const tagLabel = entry.category ? tagMap[entry.category] : null;

  const metaParts: string[] = [];
  if (entry.damageFormula) metaParts.push(entry.damageFormula);
  if (entry.saveDc && entry.saveDc > 0) {
    metaParts.push(
      `DC ${Math.trunc(entry.saveDc)}${entry.saveType ? ` ${SAVE_SHORT_LABELS[entry.saveType]}` : ""}`,
    );
  }
  if (entry.usesRemaining !== undefined && entry.usesRemaining !== null) {
    const rem = Math.max(0, Math.trunc(entry.usesRemaining));
    metaParts.push(
      entry.usesMax !== undefined && entry.usesMax !== null
        ? `${rem}/${Math.max(rem, Math.trunc(entry.usesMax))}`
        : `${rem} left`,
    );
  } else if (entry.frequency) {
    metaParts.push(entry.frequency);
  }

  const actionable = Boolean(
    entry.actionable
    ?? (Boolean(entry.damageFormula) || (entry.saveDc !== undefined && entry.saveDc !== null && entry.saveDc > 0)),
  );

  const tooltipRef = resolveNpcUmrTooltipRef(entry.name) ?? resolveNpcUmrTooltipRef(entry.id);

  return {
    id: entry.id,
    name: entry.name,
    tagLabel,
    metaLabel: metaParts.length > 0 ? metaParts.join(" · ") : null,
    summary: entry.summary.trim(),
    actionable,
    actionLabel: actionable ? (entry.damageFormula ? "Roll" : "Trigger") : null,
    tooltipRef,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Context Builder                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Prepares the clean, single-screen ApplicationV2 Handlebars context for
 * `public/templates/actors/npc-compact-next.hbs`.
 */
export function prepareNpcCompactContext(
  input: PrepareNpcCompactContextInput,
): NpcCompactContext {
  const { actor } = input;
  const stage4 = extractStage4(actor.preparedState);

  // Header identity line
  const sizeKey: SizeKey = actor.size ?? stage4?._stage2.size ?? "med";
  const subtitleParts: string[] = [];
  if (actor.alignment?.trim()) subtitleParts.push(actor.alignment.trim());
  subtitleParts.push(SIZE_LABELS[sizeKey]);
  if (actor.creatureType?.trim()) {
    const cleanSubs = (actor.subtypes ?? []).map((s) => s.trim()).filter(Boolean);
    subtitleParts.push(
      cleanSubs.length > 0
        ? `${actor.creatureType.trim()} (${cleanSubs.join(", ")})`
        : actor.creatureType.trim(),
    );
  }

  const xp = actor.xp ?? crToXp(actor.cr);
  const xpLabel = `XP ${xp.toLocaleString("en-US")}`;

  // HP bar state
  const hpMax = Math.max(1, Math.round(actor.hp.max));
  const hpCurrent = Math.round(actor.hp.current);
  const hpTemp = Math.max(0, Math.round(actor.hp.temp ?? 0));
  const hpPct = Math.max(0, Math.min(100, Math.round((Math.max(0, hpCurrent) / hpMax) * 100)));
  const hpStatus: NpcCompactContext["hp"]["status"] =
    hpCurrent <= 0
      ? "down"
      : hpPct <= 25
        ? "critical"
        : hpPct <= 50
          ? "bloodied"
          : "healthy";

  // Sticky Defense Bar numbers (explicit override -> Stage 4 derived -> sensible fallback)
  const ac = actor.ac?.normal ?? stage4?.derived.ac.normal ?? 10;
  const touch = actor.ac?.touch ?? stage4?.derived.ac.touch ?? 10;
  const flatFooted = actor.ac?.flatFooted ?? stage4?.derived.ac.flatFooted ?? ac;
  const cmd = actor.cmd ?? stage4?.derived.cmd.total ?? 10;
  const fort = actor.saves?.fort ?? stage4?.derived.saves.fort ?? 0;
  const ref = actor.saves?.ref ?? stage4?.derived.saves.ref ?? 0;
  const will = actor.saves?.will ?? stage4?.derived.saves.will ?? 0;
  const initVal = actor.init ?? stage4?.derived.init ?? abilityMod(actor.abilities?.dex ?? 10);

  const saves: NpcSaveButtonView[] = [
    { key: "fort", label: "Fort", value: fort, formatted: formatSignedBonus(fort), ariaLabel: `Roll Fortitude save (${formatSignedBonus(fort)})` },
    { key: "ref", label: "Ref", value: ref, formatted: formatSignedBonus(ref), ariaLabel: `Roll Reflex save (${formatSignedBonus(ref)})` },
    { key: "will", label: "Will", value: will, formatted: formatSignedBonus(will), ariaLabel: `Roll Will save (${formatSignedBonus(will)})` },
  ];

  const defensePills = buildDefensePills(actor, stage4);
  const defensePillTooltips = defensePills.map(resolveNpcDefensePillTooltipRef);

  // Unified Strikes synthesis via `buildUnifiedStrikes`
  const synthesizedStrikes = actor.strikes
    ?? (actor.items && actor.items.length > 0
      ? buildUnifiedStrikes(
        buildStrikeActorState(actor, stage4),
        actor.items,
        mergeNpcStrikeRollOptions(actor.rollOptions),
      )
      : []);

  const meleeStrikes: NpcStrikeRowView[] = [];
  const rangedStrikes: NpcStrikeRowView[] = [];
  for (let i = 0; i < synthesizedStrikes.length; i += 1) {
    const strike = synthesizedStrikes[i]!;
    if (strike.category === "maneuver") continue;
    const row = toNpcStrikeRow(strike);
    if (strike.category === "ranged") {
      rangedStrikes.push(row);
    } else {
      meleeStrikes.push(row);
    }
  }

  // Spells & SLAs (completely omitted when empty)
  const rawSpells = actor.spells ?? [];
  const slas: NpcSpellChipView[] = [];
  const spellsByLevel = new Map<number, NpcSpellChipView[]>();

  for (let i = 0; i < rawSpells.length; i += 1) {
    const entry = rawSpells[i]!;
    const chip = toNpcSpellChip(entry);
    if (entry.kind === "sla") {
      slas.push(chip);
    } else {
      const lvl = Math.max(0, Math.min(9, Math.trunc(entry.level ?? 1)));
      const bucket = spellsByLevel.get(lvl) ?? [];
      bucket.push(chip);
      spellsByLevel.set(lvl, bucket);
    }
  }

  const spellGroups: NpcSpellGroupView[] = [...spellsByLevel.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([level, entries]) => ({
      key: `level-${level}`,
      heading: ORDINAL_LEVEL_LABELS[level] ?? `Level ${level}`,
      entries,
    }));

  const hasSlas = slas.length > 0;
  const hasSpells = spellGroups.length > 0;
  const hasSpellsSection = hasSlas || hasSpells;

  const spellMetaParts: string[] = [];
  if (hasSpellsSection && actor.casterLevel && actor.casterLevel > 0) {
    spellMetaParts.push(`CL ${Math.trunc(actor.casterLevel)}`);
  }
  if (hasSpellsSection && actor.concentration !== undefined) {
    spellMetaParts.push(`Conc ${formatSignedBonus(actor.concentration)}`);
  }

  // Special Abilities / Universal Monster Rules (collapsed <details>)
  const specialAbilities = (actor.specialAbilities ?? []).map(toNpcSpecialAbilityView);

  // Tactics & Statistics (collapsed <details>)
  const beforeCombat = actor.tactics?.beforeCombat?.trim() || null;
  const duringCombat = actor.tactics?.duringCombat?.trim() || null;
  const morale = actor.tactics?.morale?.trim() || null;
  const hasTactics = Boolean(beforeCombat || duringCombat || morale);

  const abilityScores: NpcAbilityScoreView[] = [];
  if (actor.abilities) {
    for (const key of ["str", "dex", "con", "int", "wis", "cha"] as const) {
      const score = actor.abilities[key];
      if (score !== undefined && Number.isFinite(score)) {
        abilityScores.push({
          key,
          label: ABILITY_SHORT_LABELS[key],
          score: Math.trunc(score),
          modFormatted: formatSignedBonus(abilityMod(Math.trunc(score))),
        });
      }
    }
  } else if (stage4) {
    for (const key of ["str", "dex", "con", "int", "wis", "cha"] as const) {
      const score = stage4._stage2.abilityTotals[key];
      abilityScores.push({
        key,
        label: ABILITY_SHORT_LABELS[key],
        score,
        modFormatted: formatSignedBonus(stage4._stage2.abilityMods[key]),
      });
    }
  }

  const babVal = actor.bab ?? stage4?._stage1._inputSnapshot.bab ?? null;
  const cmbVal = actor.cmb ?? stage4?.derived.cmb ?? null;
  const skillsLine = actor.skills && actor.skills.length > 0
    ? actor.skills.map((s) => `${s.name} ${formatSignedBonus(s.bonus)}`).join(", ")
    : null;
  const featsLine = actor.feats && actor.feats.length > 0
    ? actor.feats.map((f) => f.trim()).filter(Boolean).join(", ") || null
    : null;
  const gearLine = actor.gear && actor.gear.length > 0
    ? actor.gear.map((g) => g.trim()).filter(Boolean).join(", ") || null
    : null;
  const languagesLine = actor.languages && actor.languages.length > 0
    ? actor.languages.map((l) => l.trim()).filter(Boolean).join(", ") || null
    : null;

  const tacticalAdvice = input.tacticalAdvice ?? null;
  const hasTacticalAdvice = tacticalAdvice !== null;

  const hasTacticsOrStats = Boolean(
    hasTactics
    || hasTacticalAdvice
    || abilityScores.length > 0
    || babVal !== null
    || cmbVal !== null
    || skillsLine
    || featsLine
    || gearLine
    || languagesLine,
  );

  // Biography (collapsed <details>, omitted when empty)
  const bio = actor.bio?.trim() || null;

  // Senses, Speed, Reach compact line
  const cleanedSenses = (actor.senses ?? []).map((s) => s.trim()).filter(Boolean);
  const senseItems: NpcSenseItemView[] = cleanedSenses.map((label) => ({
    label,
    tooltipRef: resolveNpcUmrTooltipRef(label),
  }));
  const sensesLine = cleanedSenses.length > 0 ? cleanedSenses.join(", ") : null;
  const speedLine = formatSpeedLine(actor.speeds);
  const reachParts: string[] = [];
  if (actor.spaceFt && actor.spaceFt > 5) reachParts.push(`Space ${actor.spaceFt} ft.`);
  const effectiveReach = actor.reachFt ?? stage4?.derived.reach.melee ?? null;
  if (effectiveReach && effectiveReach > 5) reachParts.push(`Reach ${effectiveReach} ft.`);

  return {
    actorId: actor.id,
    name: actor.name,
    img: actor.img ?? null,
    editable: input.editable ?? true,
    sheetWidthPx: NPC_COMPACT_SHEET_CONFIG.width,
    crLabel: formatCrLabel(actor.cr),
    xpLabel,
    traitsSubtitle: subtitleParts.join(" "),
    initFormatted: formatSignedBonus(initVal),
    perceptionFormatted: actor.perception !== undefined ? formatSignedBonus(actor.perception) : null,
    sensesLine,
    senseItems,
    speedLine,
    reachLine: reachParts.length > 0 ? reachParts.join(" · ") : null,
    hp: {
      current: hpCurrent,
      max: hpMax,
      temp: hpTemp,
      hasTemp: hpTemp > 0,
      pct: hpPct,
      status: hpStatus,
    },
    defenses: {
      ac,
      touch,
      flatFooted,
      cmd,
      saves,
    },
    defensePills,
    defensePillTooltips,
    hasDefensePills: defensePills.length > 0,
    meleeStrikes,
    hasMeleeStrikes: meleeStrikes.length > 0,
    rangedStrikes,
    hasRangedStrikes: rangedStrikes.length > 0,
    hasStrikes: meleeStrikes.length > 0 || rangedStrikes.length > 0,
    spellsMetaLine: spellMetaParts.length > 0 ? spellMetaParts.join(" · ") : null,
    slas,
    hasSlas,
    spellGroups,
    hasSpells,
    hasSpellsSection,
    specialAbilities,
    hasSpecialAbilities: specialAbilities.length > 0,
    specialAbilitiesDefaultOpen: false,
    tactics: {
      beforeCombat,
      duringCombat,
      morale,
      hasAny: hasTactics,
    },
    abilityScores,
    hasAbilityScores: abilityScores.length > 0,
    babFormatted: babVal !== null ? formatSignedBonus(babVal) : null,
    cmbFormatted: cmbVal !== null ? formatSignedBonus(cmbVal) : null,
    skillsLine,
    featsLine,
    gearLine,
    languagesLine,
    hasTacticsOrStats,
    tacticsDefaultOpen: false,
    tacticalAdvice,
    hasTacticalAdvice,
    bio,
    hasBio: bio !== null,
    bioDefaultOpen: false,
  };
}

/* -------------------------------------------------------------------------- */
/*  Foundry v14 ApplicationV2 Action Handlers                                 */
/* -------------------------------------------------------------------------- */

export interface NpcActionEventLike {
  readonly shiftKey?: boolean;
}

export interface NpcActionTargetLike {
  readonly dataset?: Readonly<Record<string, string | undefined>>;
}

export interface NpcCompactActionCallbacks {
  readonly onRollStrike?: (params: {
    readonly strikeId: string;
    readonly attackIndex: number;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollFullAttack?: (params: {
    readonly strikeId: string;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollDamage?: (params: {
    readonly strikeId: string;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollSave?: (params: {
    readonly save: SaveKey;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onRollInit?: (params: { readonly skipDialog: boolean }) => void | Promise<void>;
  readonly onRollPerception?: (params: { readonly skipDialog: boolean }) => void | Promise<void>;
  readonly onCastSpell?: (params: {
    readonly spellId: string;
    readonly kind: "spell" | "sla";
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onUseSpecialAbility?: (params: {
    readonly abilityId: string;
    readonly skipDialog: boolean;
  }) => void | Promise<void>;
  readonly onAdjustHp?: (params: { readonly delta: number }) => void | Promise<void>;
  readonly onOpenHpAdjust?: () => void | Promise<void>;
  readonly onInspectStat?: (params: { readonly target: string }) => void | Promise<void>;
  readonly onSetTacticalOverride?: (params: { readonly mode: string }) => void | Promise<void>;
  readonly onSetTacticalBeliefMode?: (params: { readonly mode: string }) => void | Promise<void>;
  readonly onRefreshTacticalAdvice?: () => void | Promise<void>;
}

export type NpcCompactActionHandler = (
  event: NpcActionEventLike,
  target: NpcActionTargetLike,
) => void | Promise<void>;

/**
 * Builds Foundry v14 `ApplicationV2` `DEFAULT_OPTIONS.actions` handlers for `npc-compact-next.hbs`.
 */
export function createNpcCompactActionHandlers(
  callbacks: NpcCompactActionCallbacks,
): Readonly<Record<string, NpcCompactActionHandler>> {
  return Object.freeze({
    "roll-npc-strike": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollStrike) return;
      const parsed = Number(target.dataset?.attackIndex ?? "0");
      const attackIndex = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
      return callbacks.onRollStrike({ strikeId, attackIndex, skipDialog: !event.shiftKey });
    },
    "roll-npc-full-attack": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollFullAttack) return;
      return callbacks.onRollFullAttack({ strikeId, skipDialog: !event.shiftKey });
    },
    "roll-npc-damage": (event, target) => {
      const strikeId = target.dataset?.strikeId;
      if (!strikeId || !callbacks.onRollDamage) return;
      return callbacks.onRollDamage({ strikeId, skipDialog: !event.shiftKey });
    },
    "roll-npc-save": (event, target) => {
      const save = target.dataset?.save as SaveKey | undefined;
      if (!save || !callbacks.onRollSave) return;
      return callbacks.onRollSave({ save, skipDialog: !event.shiftKey });
    },
    "roll-npc-init": (event) => {
      if (!callbacks.onRollInit) return;
      return callbacks.onRollInit({ skipDialog: !event.shiftKey });
    },
    "roll-npc-perception": (event) => {
      if (!callbacks.onRollPerception) return;
      return callbacks.onRollPerception({ skipDialog: !event.shiftKey });
    },
    "cast-npc-spell": (event, target) => {
      const spellId = target.dataset?.spellId;
      const kind = (target.dataset?.spellKind as "spell" | "sla" | undefined) ?? "spell";
      if (!spellId || !callbacks.onCastSpell) return;
      return callbacks.onCastSpell({ spellId, kind, skipDialog: !event.shiftKey });
    },
    "use-special-ability": (event, target) => {
      const abilityId = target.dataset?.abilityId;
      if (!abilityId || !callbacks.onUseSpecialAbility) return;
      return callbacks.onUseSpecialAbility({ abilityId, skipDialog: !event.shiftKey });
    },
    "adjust-npc-hp": (_event, target) => {
      const delta = Number(target.dataset?.delta ?? "0");
      if (!Number.isFinite(delta) || delta === 0 || !callbacks.onAdjustHp) return;
      return callbacks.onAdjustHp({ delta });
    },
    "open-npc-hp-adjust": () => {
      if (!callbacks.onOpenHpAdjust) return;
      return callbacks.onOpenHpAdjust();
    },
    "inspect-npc-stat": (_event, target) => {
      const statTarget = target.dataset?.target;
      if (!statTarget || !callbacks.onInspectStat) return;
      return callbacks.onInspectStat({ target: statTarget });
    },
    "set-npc-tactical-override": (_event, target) => {
      const mode = target.dataset?.mode;
      if (!mode || !callbacks.onSetTacticalOverride) return;
      return callbacks.onSetTacticalOverride({ mode });
    },
    "set-npc-tactical-belief": (_event, target) => {
      const mode = target.dataset?.mode;
      if (!mode || !callbacks.onSetTacticalBeliefMode) return;
      return callbacks.onSetTacticalBeliefMode({ mode });
    },
    "refresh-npc-tactical-advice": () => {
      if (!callbacks.onRefreshTacticalAdvice) return;
      return callbacks.onRefreshTacticalAdvice();
    },
  });
}
