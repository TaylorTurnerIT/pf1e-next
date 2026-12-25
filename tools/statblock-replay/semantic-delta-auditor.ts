/**
 * Stage 2B — Delta-Driven Prose-vs-Live-Stat-Delta Semantic Auditor
 * (`tools/statblock-replay/semantic-delta-auditor.ts`).
 *
 * Pure TypeScript (zero Foundry globals). Scans real YAML descriptions across
 * `packs/{class-abilities,feats,buffs,items,monster-abilities,monster-templates}/**\/*.yaml`
 * side-by-side with compiled Rule Elements in `packs/next-overrides/` AND live
 * before/after `ActorPreparationPipeline` stat deltas at L1, L5, L10, and L20.
 *
 * Read-only audit tooling ONLY — never generates speculative Rule Elements.
 * Keeps `original_book_verified: false` on every emitted packet and report.
 */

import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import type { PF1RuleElementSource, RollContext, SaveKey } from "../../module/engine/types";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  type ActorItemInput,
  type ActorPipelineInput,
  type PreparedActorState,
} from "../../module/rules/pipeline";

export const AUDIT_LEVELS = [1, 5, 10, 20] as const;
export type AuditLevel = (typeof AUDIT_LEVELS)[number];

export type AnomalyKind =
  | "PROSE_NUMERIC_BONUS_MISSING_IN_DELTA"
  | "PROSE_LEVEL_GATE_MISMATCH"
  | "PROSE_DR_OR_RESIST_MISSING"
  | "PROSE_AMF_TAG_SUSPECT";

export interface LiveStatDeltaSnapshot {
  readonly ac: number;
  readonly touchAc: number;
  readonly ffAc: number;
  readonly fort: number;
  readonly ref: number;
  readonly will: number;
  readonly init: number;
  readonly cmb: number;
  readonly cmd: number;
  readonly attackMelee: number;
  readonly attackRanged: number;
  readonly damageMelee: number;
  readonly damageRanged: number;
  readonly drCount: number;
  readonly erCount: number;
  readonly sr: number;
  readonly nonZeroLedgerDeltas: Readonly<Record<string, number>>;
}

export interface SemanticDeltaPacket {
  readonly id: string;
  readonly pack: string;
  readonly name: string;
  readonly anomalyKind: AnomalyKind;
  readonly score: number;
  readonly tableFrequency: number;
  readonly rawProseExcerpt: string;
  readonly compiledRulesSummary: string;
  readonly liveStatDelta: {
    readonly L1: LiveStatDeltaSnapshot;
    readonly L5: LiveStatDeltaSnapshot;
    readonly L10: LiveStatDeltaSnapshot;
    readonly L20: LiveStatDeltaSnapshot;
  };
  readonly original_book_verified: false;
}

export interface AuditablePackEntry {
  readonly id: string;
  readonly pack: string;
  readonly name: string;
  readonly prose: string;
  readonly yamlAbilityType: string | null;
  readonly compiledAbilityType: string | null;
  readonly classes: readonly string[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly source: "curated" | "compiled" | "none";
}

export interface SemanticDeltaAuditOptions {
  readonly topN?: number;
  readonly corpusFrequency?: Readonly<Record<string, number>>;
  readonly maxEntriesToEvaluate?: number;
}

export interface SemanticDeltaAuditReport {
  readonly schemaVersion: "1.0.0";
  readonly generatedAtUtc: string;
  readonly original_book_verified: false;
  readonly totalDocsScanned: number;
  readonly totalDocsEvaluated: number;
  readonly totalAnomaliesDetected: number;
  readonly countsByKind: Readonly<Record<AnomalyKind, number>>;
  readonly packetsEmitted: number;
  readonly packets: readonly SemanticDeltaPacket[];
}

const TARGET_PACKS = [
  "class-abilities",
  "feats",
  "buffs",
  "items",
  "monster-abilities",
  "monster-templates",
] as const;

const PACK_PRIORITY_WEIGHT: Readonly<Record<string, number>> = {
  "class-abilities": 18,
  feats: 16,
  buffs: 15,
  items: 12,
  "monster-abilities": 14,
  "monster-templates": 10,
};

const CORE_CLASS_SLUGS = new Set([
  "fighter",
  "barbarian",
  "paladin",
  "ranger",
  "rogue",
  "monk",
  "cleric",
  "druid",
  "wizard",
  "sorcerer",
  "bard",
  "alchemist",
  "magus",
  "inquisitor",
  "oracle",
  "witch",
]);

const KNOWN_BONUS_TYPES = new Set([
  "alchemical",
  "armor",
  "circumstance",
  "competence",
  "deflection",
  "dodge",
  "enhancement",
  "inherent",
  "insight",
  "luck",
  "morale",
  "natural",
  "profane",
  "racial",
  "resistance",
  "sacred",
  "shield",
  "size",
  "trait",
]);

const SITUATIONAL_TAIL_RE = /\b(?:against|vs\.?|versus|when|while|whenever|if\s+the|during|on\s+checks?\s+to\s+(?:confirm|avoid|break|disbelieve)|save\s+against|attack\s+of\s+opportunity)\b/i;

function normalizeKey(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll(/[’']/g, "")
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

function classNameToSlug(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[()]/g, "")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
}

/**
 * Convert Foundry HTML description text to compact plain prose.
 */
export function stripHtml(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, ". ")
    .replace(/<[^>]+>/g, " ")
    .replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, "$1")
    .replace(/@UUID\[[^\]]+\]/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function makeRollContext(level: number): RollContext {
  return {
    options: new Set<string>(),
    values: new Map<string, number | string>([["level", level]]),
  };
}

function makeBaseInput(level: number, classes: Readonly<Record<string, number>>): ActorPipelineInput {
  const bab = Math.max(1, Math.floor(level * 0.75));
  const goodSave = 2 + Math.floor(level / 2);
  const baseSaves: Record<SaveKey, number> = {
    fort: goodSave,
    ref: goodSave,
    will: goodSave,
  };
  return {
    actorId: `audit-actor-l${level}`,
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: makeRollContext(level),
    baseAbilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 },
    baseSize: "med",
    level,
    bab,
    baseSaves,
    classes,
    items: [],
  };
}

function extractOwnToggleMap(rules: readonly PF1RuleElementSource[]): Record<string, boolean | string> {
  const toggles: Record<string, boolean | string> = {};
  for (const r of rules) {
    if (r.key === "RollOption") {
      const ro = r as { option?: unknown; suboptions?: ReadonlyArray<{ value?: unknown }> };
      if (typeof ro.option === "string" && ro.option.length > 0) {
        if (Array.isArray(ro.suboptions) && ro.suboptions.length > 0 && typeof ro.suboptions[0]?.value === "string" && ro.suboptions[0].value.length > 0) {
          toggles[ro.option] = ro.suboptions[0].value;
        }
        else {
          toggles[ro.option] = true;
        }
      }
    }
  }
  return toggles;
}

function extractChoiceSetDefaults(rules: readonly PF1RuleElementSource[]): Record<string, string> {
  const choices: Record<string, string> = {};
  for (const r of rules) {
    if (r.key !== "ChoiceSet") continue;
    const cs = r as {
      flag?: unknown;
      choices?: unknown;
    };
    if (typeof cs.flag !== "string" || !cs.flag) continue;
    if (Array.isArray(cs.choices) && cs.choices.length > 0) {
      const first = cs.choices[0] as { value?: unknown };
      if (typeof first?.value === "string" && first.value.length > 0) {
        choices[cs.flag] = first.value;
      }
    }
    else if (cs.choices && typeof cs.choices === "object") {
      const query = (cs.choices as { query?: unknown }).query;
      switch (query) {
        case "weapons":
          choices[cs.flag] = "longsword";
          break;
        case "weapon-groups":
          choices[cs.flag] = "blades_heavy";
          break;
        case "skills":
          choices[cs.flag] = "perception";
          break;
        case "spell-schools":
          choices[cs.flag] = "evocation";
          break;
        case "creature-types":
          choices[cs.flag] = "humanoid";
          break;
        case "energy-types":
          choices[cs.flag] = "fire";
          break;
        default:
          choices[cs.flag] = "default";
          break;
      }
    }
  }
  return choices;
}

function diffPreparedStates(
  before: PreparedActorState,
  after: PreparedActorState,
  stage5Deltas: {
    meleeAttack: number;
    rangedAttack: number;
    meleeDamage: number;
    rangedDamage: number;
    critConfirm: number;
  },
): LiveStatDeltaSnapshot {
  const b = before.stage4.derived;
  const a = after.stage4.derived;

  const nonZeroLedgerDeltas: Record<string, number> = {};
  const allKeys = new Set<string>([
    ...before.stage3.totals.keys(),
    ...after.stage3.totals.keys(),
  ]);
  for (const k of allKeys) {
    const bv = before.stage3.totals.get(k) ?? 0;
    const av = after.stage3.totals.get(k) ?? 0;
    const diff = Number((av - bv).toFixed(2));
    if (diff !== 0) {
      nonZeroLedgerDeltas[k] = diff;
    }
  }
  if (stage5Deltas.critConfirm !== 0) {
    nonZeroLedgerDeltas["critical:confirmBonus"] = stage5Deltas.critConfirm;
  }

  return {
    ac: a.ac.normal - b.ac.normal,
    touchAc: a.ac.touch - b.ac.touch,
    ffAc: a.ac.flatFooted - b.ac.flatFooted,
    fort: a.saves.fort - b.saves.fort,
    ref: a.saves.ref - b.saves.ref,
    will: a.saves.will - b.saves.will,
    init: a.init - b.init,
    cmb: a.cmb - b.cmb,
    cmd: a.cmd.total - b.cmd.total,
    attackMelee: Math.max(a.attack.melee - b.attack.melee, stage5Deltas.meleeAttack),
    attackRanged: Math.max(a.attack.ranged - b.attack.ranged, stage5Deltas.rangedAttack),
    damageMelee: Math.max(a.damage.melee - b.damage.melee, stage5Deltas.meleeDamage),
    damageRanged: Math.max(a.damage.ranged - b.damage.ranged, stage5Deltas.rangedDamage),
    drCount: a.defenses.dr.length - b.defenses.dr.length,
    erCount: a.defenses.energyResistance.size - b.defenses.energyResistance.size,
    sr: (after.stage3.totals.get("sr") ?? 0) - (before.stage3.totals.get("sr") ?? 0),
    nonZeroLedgerDeltas,
  };
}

function snapshotHasAnyStatChange(s: LiveStatDeltaSnapshot): boolean {
  return (
    s.ac !== 0
    || s.touchAc !== 0
    || s.ffAc !== 0
    || s.fort !== 0
    || s.ref !== 0
    || s.will !== 0
    || s.init !== 0
    || s.cmb !== 0
    || s.cmd !== 0
    || s.attackMelee !== 0
    || s.attackRanged !== 0
    || s.damageMelee !== 0
    || s.damageRanged !== 0
    || s.drCount !== 0
    || s.erCount !== 0
    || s.sr !== 0
    || Object.keys(s.nonZeroLedgerDeltas).length > 0
  );
}

/**
 * Run live before/after `ActorPreparationPipeline` stat deltas at L1, L5, L10, and L20
 * for one auditable pack entry (enabling the entry's own `RollOption` toggles, populating
 * `ChoiceSet` defaults, and evaluating Stage-5 armed melee/ranged + CriticalSpec checks).
 */
export function computeActorStatDelta(entry: AuditablePackEntry): {
  readonly L1: LiveStatDeltaSnapshot;
  readonly L5: LiveStatDeltaSnapshot;
  readonly L10: LiveStatDeltaSnapshot;
  readonly L20: LiveStatDeltaSnapshot;
} {
  const toggles = extractOwnToggleMap(entry.rules);
  const storedChoices = extractChoiceSetDefaults(entry.rules);
  const item: ActorItemInput = {
    id: `audit-item:${entry.id}`,
    name: entry.name,
    type: "feat",
    enabled: true,
    rules: entry.rules,
    choices: storedChoices,
    abilityType: entry.compiledAbilityType ?? entry.yamlAbilityType ?? undefined,
  };

  const results = {} as Record<"L1" | "L5" | "L10" | "L20", LiveStatDeltaSnapshot>;
  for (const level of AUDIT_LEVELS) {
    const classes: Record<string, number> = {};
    if (entry.classes.length > 0) {
      for (const c of entry.classes) {
        const slug = classNameToSlug(c);
        if (slug) classes[slug] = level;
      }
    }
    else {
      classes.fighter = level;
    }

    const baseInput = makeBaseInput(level, classes);
    const before = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare(baseInput);
    const after = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      ...baseInput,
      items: [item],
      rollOptionToggles: toggles,
      storedChoices,
    });

    const meleeCtx = ["self:unarmored", "self:no-shield", "self:load:light", "item:held:2h", "item:matches:weapon-focus", "item:matches:weapon-specialization", "item:type:weapon"];
    const rangedCtx = ["self:unarmored", "self:no-shield", "self:load:light", "range:within-30ft", "item:type:weapon", "item:ranged"];

    const s5MeleeAtkBefore = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(before, "melee-attack", meleeCtx);
    const s5MeleeAtkAfter = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(after, "melee-attack", meleeCtx);
    const s5RangedAtkBefore = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(before, "ranged-attack", rangedCtx);
    const s5RangedAtkAfter = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(after, "ranged-attack", rangedCtx);
    const s5MeleeDmgBefore = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(before, "melee-damage", meleeCtx);
    const s5MeleeDmgAfter = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(after, "melee-damage", meleeCtx);
    const s5RangedDmgBefore = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(before, "ranged-damage", rangedCtx);
    const s5RangedDmgAfter = DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(after, "ranged-damage", rangedCtx);

    const critConfirm =
      Math.max(
        after.stage4.derived.criticalSpec.confirmBonus,
        s5MeleeAtkAfter.criticalSpec.confirmBonus,
      ) - before.stage4.derived.criticalSpec.confirmBonus;

    const stage5Deltas = {
      meleeAttack: s5MeleeAtkAfter.domainTotal - s5MeleeAtkBefore.domainTotal,
      rangedAttack: s5RangedAtkAfter.domainTotal - s5RangedAtkBefore.domainTotal,
      meleeDamage: s5MeleeDmgAfter.domainTotal - s5MeleeDmgBefore.domainTotal,
      rangedDamage: s5RangedDmgAfter.domainTotal - s5RangedDmgBefore.domainTotal,
      critConfirm,
    };

    results[`L${level}` as "L1" | "L5" | "L10" | "L20"] = diffPreparedStates(before, after, stage5Deltas);
  }

  return results;
}

function summarizeRules(rules: readonly PF1RuleElementSource[]): string {
  if (rules.length === 0) return "none (0 compiled rules)";
  return rules
    .slice(0, 6)
    .map((r) => {
      const rec = r as unknown as Record<string, unknown>;
      if (r.key === "FlatModifier") {
        return `FlatModifier(${String(rec.selector ?? "?")} ${String(rec.value ?? "?")} ${String(rec.bonusType ?? "untyped")})`;
      }
      if (r.key === "ResistanceDR") {
        return `ResistanceDR(${String(rec.kind ?? "?")} ${String(rec.value ?? "")})`;
      }
      if (r.key === "RollOption") {
        return `RollOption(${String(rec.option ?? "?")})`;
      }
      return r.key;
    })
    .join("; ") + (rules.length > 6 ? ` (+${rules.length - 6} more)` : "");
}

function extractExcerpt(prose: string, matchIndex: number, matchLen: number): string {
  const start = Math.max(0, matchIndex - 50);
  const end = Math.min(prose.length, matchIndex + matchLen + 90);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < prose.length ? "..." : "";
  return `${prefix}${prose.slice(start, end).trim()}${suffix}`;
}

function getRelevantDeltaForTarget(snapshot: LiveStatDeltaSnapshot, targetPhrase: string): number | null {
  const t = targetPhrase.toLowerCase();
  if (/\bcritical\s+confirm|\bconfirm\s+critical|\bconfirm\s+roll/.test(t)) {
    return snapshot.nonZeroLedgerDeltas["critical:confirmBonus"] ?? 0;
  }
  if (/\b(?:armor class|ac)\b/.test(t)) return snapshot.ac;
  if (/\b(?:fortitude|fort)\b/.test(t)) return snapshot.fort;
  if (/\b(?:reflex|ref)\b/.test(t)) return snapshot.ref;
  if (/\bwill\b/.test(t)) return snapshot.will;
  if (/\bsaving throws?\b|\ball saves?\b|\bsaves?\b/.test(t)) {
    return Math.max(Math.abs(snapshot.fort), Math.abs(snapshot.ref), Math.abs(snapshot.will));
  }
  if (/\binitiative\b/.test(t)) return snapshot.init;
  if (/\bcmb\b|\bcombat maneuver bonus\b/.test(t)) return snapshot.cmb;
  if (/\bcmd\b|\bcombat maneuver defense\b/.test(t)) return snapshot.cmd;
  if (/\battack\s+rolls?\b|\bmelee\s+attacks?\b|\branged\s+attacks?\b|\battack\s+and\s+damage\b/.test(t)) {
    return Math.max(Math.abs(snapshot.attackMelee), Math.abs(snapshot.attackRanged));
  }
  if (/\bdamage\s+rolls?\b/.test(t)) {
    return Math.max(Math.abs(snapshot.damageMelee), Math.abs(snapshot.damageRanged));
  }
  const skillKeys = Object.entries(snapshot.nonZeroLedgerDeltas).filter(([k]) => k.startsWith("skill"));
  if (/\b(?:perception|stealth|acrobatics|climb|swim|diplomacy|intimidate|bluff|sense motive|spellcraft|survival|fly|ride|heal|escape artist|disable device|sleight of hand|disguise|use magic device)\b/.test(t)) {
    return skillKeys.length > 0 ? Math.max(...skillKeys.map(([, v]) => Math.abs(v))) : 0;
  }
  return null;
}

function classifyTargetCategory(targetPhrase: string): string | null {
  const t = targetPhrase.toLowerCase();
  if (/\bcritical\s+confirm|\bconfirm\s+critical|\bconfirm\s+roll/.test(t)) return "crit-confirm";
  if (/\b(?:armor class|ac)\b/.test(t)) return "ac";
  if (/\b(?:fortitude|fort)\b/.test(t)) return "fort";
  if (/\b(?:reflex|ref)\b/.test(t)) return "ref";
  if (/\bwill\b/.test(t)) return "will";
  if (/\bsaving throws?\b|\ball saves?\b|\bsaves?\b/.test(t)) return "saves";
  if (/\binitiative\b/.test(t)) return "init";
  if (/\bcmb\b|\bcombat maneuver bonus\b/.test(t)) return "cmb";
  if (/\bcmd\b|\bcombat maneuver defense\b/.test(t)) return "cmd";
  if (/\battack\s+rolls?\b|\bmelee\s+attacks?\b|\branged\s+attacks?\b|\battack\s+and\s+damage\b/.test(t)) return "attack";
  if (/\bdamage\s+rolls?\b/.test(t)) return "damage";
  if (/\b(?:perception|stealth|acrobatics|climb|swim|diplomacy|intimidate|bluff|sense motive|spellcraft|survival|fly|ride|heal|escape artist|disable device|sleight of hand|disguise|use magic device)\b/.test(t)) {
    return "skill";
  }
  return null;
}

function selectorMatchesCategory(selector: string, category: string): boolean {
  const s = selector.toLowerCase();
  switch (category) {
    case "ac": return /\bac\b|natural-armor/.test(s);
    case "fort": return /fort|all-saves/.test(s);
    case "ref": return /ref|all-saves/.test(s);
    case "will": return /will|all-saves/.test(s);
    case "saves": return /all-saves|fort|ref|will/.test(s);
    case "init": return /init/.test(s);
    case "cmb": return /\bcmb\b/.test(s);
    case "cmd": return /\bcmd\b/.test(s);
    case "attack": return /attack/.test(s);
    case "damage": return /damage/.test(s);
    case "skill": return /skill/.test(s);
    default: return false;
  }
}

/**
 * Return true when `rules` already implement a ChoiceSet-gated or roll-time/situationally
 * predicated rule targeting `category` (so baseline un-predicated runs do not emit false positives).
 */
function hasCompiledGatedRuleForTarget(
  rules: readonly PF1RuleElementSource[],
  targetPhrase: string,
  promised: number,
): boolean {
  const category = classifyTargetCategory(targetPhrase);
  if (!category) return false;
  const hasChoiceSet = rules.some((r) => r.key === "ChoiceSet");

  for (const r of rules) {
    const rec = r as unknown as Record<string, unknown>;
    if (category === "crit-confirm" && r.key === "CriticalSpec") {
      const cb = Number(rec.confirmBonus ?? 0);
      if (cb >= promised) return true;
    }
    if (r.key !== "FlatModifier") continue;
    const rawSel = rec.selector;
    const selectors = Array.isArray(rawSel) ? rawSel.map(String) : [String(rawSel ?? "")];
    if (!selectors.some((sel) => selectorMatchesCategory(sel, category))) continue;

    const val = rec.value;
    const numVal = typeof val === "number" ? val : null;
    const hasPredicate = Array.isArray(rec.predicate) && rec.predicate.length > 0;
    const isPredicatedOrChoice = hasChoiceSet || hasPredicate;
    // Do not suppress when an explicit smaller static numeric value disagrees with the prose (e.g. Iron Ward +1 vs +4).
    if (numVal !== null && numVal > 0 && numVal < promised && !hasChoiceSet && !hasPredicate) {
      continue;
    }
    if (isPredicatedOrChoice && (numVal === null || numVal >= promised || category === "damage")) {
      return true;
    }
    if (category === "attack" || category === "damage") {
      // Weapon-specific selectors (`weapon-attack`, `ranged-attack`, etc.) run in Stage 5 roll context.
      if (selectors.some((sel) => /weapon-|ranged-|melee-/.test(sel)) && (numVal === null || numVal >= promised)) {
        return true;
      }
    }
  }
  return false;
}

function normalizeAmfTag(raw: string | null): "ex" | "su" | "sp" | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (clean === "ex" || clean === "su" || clean === "sp") return clean;
  return null;
}

function computeBaseScore(
  entry: AuditablePackEntry,
  tableFreq: number,
  severityBonus: number,
): number {
  const packWeight = PACK_PRIORITY_WEIGHT[entry.pack] ?? 8;
  const coreClassBonus = entry.classes.some((c) => CORE_CLASS_SLUGS.has(classNameToSlug(c))) ? 12 : 0;
  const curatedBonus = entry.source === "curated" ? 10 : (entry.rules.length > 0 ? 5 : 0);
  const freqWeight = Math.min(40, tableFreq * 6);
  return Number((packWeight + coreClassBonus + curatedBonus + freqWeight + severityBonus).toFixed(2));
}

/**
 * Audit a single YAML + compiled-rule entry against live `ActorPreparationPipeline` deltas
 * at L1, L5, L10, and L20. Returns zero or more anomaly packets.
 */
export function auditSingleEntry(
  entry: AuditablePackEntry,
  corpusFrequency: Readonly<Record<string, number>> = {},
): SemanticDeltaPacket[] {
  const prose = entry.prose;
  if (!prose || prose.length < 12) return [];

  const freqKey = normalizeKey(entry.name);
  const tableFreq = corpusFrequency[freqKey] ?? 0;

  let liveStatDelta: SemanticDeltaPacket["liveStatDelta"];
  try {
    liveStatDelta = computeActorStatDelta(entry);
  }
  catch {
    return [];
  }

  const packets: SemanticDeltaPacket[] = [];
  const summary = summarizeRules(entry.rules);
  const emittedKinds = new Set<AnomalyKind>();

  const pushPacket = (
    anomalyKind: AnomalyKind,
    severityBonus: number,
    excerpt: string,
  ) => {
    if (emittedKinds.has(anomalyKind)) return;
    emittedKinds.add(anomalyKind);
    packets.push({
      id: `${entry.pack}:${entry.id}:${anomalyKind}`,
      pack: entry.pack,
      name: entry.name,
      anomalyKind,
      score: computeBaseScore(entry, tableFreq, severityBonus),
      tableFrequency: tableFreq,
      rawProseExcerpt: excerpt,
      compiledRulesSummary: summary,
      liveStatDelta,
      original_book_verified: false,
    });
  };

  // 1. PROSE_NUMERIC_BONUS_MISSING_IN_DELTA
  const bonusRe = /\+(\d+)\s+(?:([a-z]+)\s+)?bonus\s+(?:on|to)\s+([^.;]{3,60})/gi;
  let bm: RegExpExecArray | null;
  while ((bm = bonusRe.exec(prose)) !== null) {
    const promised = Number(bm[1]);
    const maybeType = bm[2]?.toLowerCase();
    const targetPhrase = bm[3] ?? "";
    if (!Number.isFinite(promised) || promised <= 0 || promised > 20) continue;
    if (maybeType && !KNOWN_BONUS_TYPES.has(maybeType) && maybeType !== "untyped") continue;
    if (SITUATIONAL_TAIL_RE.test(targetPhrase)) continue;

    const deltaAt20 = getRelevantDeltaForTarget(liveStatDelta.L20, targetPhrase);
    if (deltaAt20 === null) continue;

    const absDelta = Math.abs(deltaAt20);
    if (absDelta === 0 || absDelta < promised) {
      if (hasCompiledGatedRuleForTarget(entry.rules, targetPhrase, promised)) {
        continue;
      }
      const hasRules = entry.rules.length > 0;
      const severity = absDelta === 0 ? (hasRules ? 26 : 14) : 22;
      pushPacket(
        "PROSE_NUMERIC_BONUS_MISSING_IN_DELTA",
        severity,
        extractExcerpt(prose, bm.index, bm[0].length),
      );
      break;
    }
  }

  // 2. PROSE_LEVEL_GATE_MISMATCH
  const levelRe = /\bAt\s+(\d+)(?:st|nd|rd|th)\s+level\b([^.]{0,120})/gi;
  let lm: RegExpExecArray | null;
  while ((lm = levelRe.exec(prose)) !== null) {
    const gateLevel = Number(lm[1]);
    if (!Number.isFinite(gateLevel) || gateLevel <= 1 || gateLevel > 20) continue;

    const tail = lm[2] ?? "";
    const mentionsScaling = /\b(?:bonus|increases?|gains?|adds?|dr|resist|reduction|\+\d+)\b/i.test(tail);
    if (!mentionsScaling) continue;

    const l1Changed = snapshotHasAnyStatChange(liveStatDelta.L1);
    const l20Changed = snapshotHasAnyStatChange(liveStatDelta.L20);
    const l1Sig = JSON.stringify(liveStatDelta.L1);
    const l20Sig = JSON.stringify(liveStatDelta.L20);

    // Flag if rule fires at L1 despite an explicit Nth-level gate (when there is no separate L1 baseline mentioned),
    // OR if a rule exists with a stat delta that never changes from L1 to L20 despite level-gated scaling.
    const sameAcrossLevels = l1Changed && l1Sig === l20Sig && gateLevel <= 20;
    const firesEarlyOnly = l1Changed && !l20Changed;
    const hasFlatAtL1 = l1Changed && !/\b1st level\b/i.test(prose.slice(0, lm.index));
    if (sameAcrossLevels || firesEarlyOnly || (hasFlatAtL1 && entry.rules.some((r) => r.key === "FlatModifier"))) {
      pushPacket(
        "PROSE_LEVEL_GATE_MISMATCH",
        sameAcrossLevels ? 24 : 19,
        extractExcerpt(prose, lm.index, lm[0].length),
      );
      break;
    }
  }

  // 3. PROSE_DR_OR_RESIST_MISSING
  const drRe = /\bDR\s+(\d+)\s*\/\s*([a-zA-Z-]+)/g;
  let dm: RegExpExecArray | null;
  while ((dm = drRe.exec(prose)) !== null) {
    const ctxBefore = prose.slice(Math.max(0, dm.index - 28), dm.index);
    if (/\b(?:ignore|ignores|bypass|bypasses|overcome|overcomes|negate|negates|penetrate|penetrates)\b/i.test(ctxBefore)) {
      continue;
    }
    if (liveStatDelta.L20.drCount <= 0 && liveStatDelta.L10.drCount <= 0) {
      pushPacket(
        "PROSE_DR_OR_RESIST_MISSING",
        entry.rules.length > 0 ? 25 : 15,
        extractExcerpt(prose, dm.index, dm[0].length),
      );
      break;
    }
  }
  if (!emittedKinds.has("PROSE_DR_OR_RESIST_MISSING")) {
    const erRe = /\b(?:resist(?:ance)?\s+(?:to\s+)?(acid|cold|electricity|fire|sonic)\s+(\d+)|(acid|cold|electricity|fire|sonic)\s+resistance\s+(\d+))/gi;
    let em: RegExpExecArray | null;
    while ((em = erRe.exec(prose)) !== null) {
      const ctxBefore = prose.slice(Math.max(0, em.index - 28), em.index);
      if (/\b(?:ignore|ignores|bypass|bypasses|reduce|reduces|lose|loses)\b/i.test(ctxBefore)) {
        continue;
      }
      if (liveStatDelta.L20.erCount <= 0 && liveStatDelta.L10.erCount <= 0) {
        pushPacket(
          "PROSE_DR_OR_RESIST_MISSING",
          entry.rules.length > 0 ? 23 : 13,
          extractExcerpt(prose, em.index, em[0].length),
        );
        break;
      }
    }
  }

  // 4. PROSE_AMF_TAG_SUSPECT (strictly parenthetical `(Ex)`/`(Su)`/`(Sp)` per Guidebook Rule 5)
  const amfMatch = /\((Ex|Su|Sp)\)/.exec(prose);
  if (amfMatch) {
    const proseTag = normalizeAmfTag(amfMatch[1] ?? null);
    const compiledTag = normalizeAmfTag(entry.compiledAbilityType ?? entry.yamlAbilityType);
    if (proseTag && compiledTag && proseTag !== compiledTag) {
      pushPacket(
        "PROSE_AMF_TAG_SUSPECT",
        28,
        extractExcerpt(prose, amfMatch.index, amfMatch[0].length),
      );
    }
  }

  return packets;
}

/**
 * Audit a batch of entries and return the top N ranked Prose-vs-Live-Stat-Delta packets.
 */
export function auditSemanticEntries(
  entries: readonly AuditablePackEntry[],
  options: SemanticDeltaAuditOptions = {},
): SemanticDeltaAuditReport {
  const topN = options.topN ?? 60;
  const corpusFrequency = options.corpusFrequency ?? {};
  const limit = options.maxEntriesToEvaluate ?? entries.length;

  const prioritized = entries.slice().sort((a, b) => {
    const fa = corpusFrequency[normalizeKey(a.name)] ?? 0;
    const fb = corpusFrequency[normalizeKey(b.name)] ?? 0;
    if (fb !== fa) return fb - fa;
    const sa = a.source === "curated" ? 2 : (a.rules.length > 0 ? 1 : 0);
    const sb = b.source === "curated" ? 2 : (b.rules.length > 0 ? 1 : 0);
    if (sb !== sa) return sb - sa;
    return `${a.pack}:${a.name}`.localeCompare(`${b.pack}:${b.name}`);
  });

  const evaluated = prioritized.slice(0, limit);
  const allPackets: SemanticDeltaPacket[] = [];
  const countsByKind: Record<AnomalyKind, number> = {
    PROSE_NUMERIC_BONUS_MISSING_IN_DELTA: 0,
    PROSE_LEVEL_GATE_MISMATCH: 0,
    PROSE_DR_OR_RESIST_MISSING: 0,
    PROSE_AMF_TAG_SUSPECT: 0,
  };

  for (const entry of evaluated) {
    const found = auditSingleEntry(entry, corpusFrequency);
    for (const pkt of found) {
      countsByKind[pkt.anomalyKind] += 1;
      allPackets.push(pkt);
    }
  }

  allPackets.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.tableFrequency !== a.tableFrequency) return b.tableFrequency - a.tableFrequency;
    return a.id.localeCompare(b.id);
  });

  const topPackets = allPackets.slice(0, topN);
  return {
    schemaVersion: "1.0.0",
    generatedAtUtc: new Date().toISOString(),
    original_book_verified: false,
    totalDocsScanned: entries.length,
    totalDocsEvaluated: evaluated.length,
    totalAnomaliesDetected: allPackets.length,
    countsByKind,
    packetsEmitted: topPackets.length,
    packets: topPackets,
  };
}

function walkYamlFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkYamlFiles(full, out);
    else if (ent.name.endsWith(".yaml")) out.push(full);
  }
  return out;
}

interface CompiledLookupRecord {
  readonly abilityType: string | null;
  readonly classes: readonly string[];
  readonly rules: readonly PF1RuleElementSource[];
  readonly source: "curated" | "compiled";
}

function extractFoundryIdFromUuid(uuid: unknown): string | null {
  if (typeof uuid !== "string" || !uuid) return null;
  const parts = uuid.split(".");
  const tail = parts.at(-1)?.trim();
  if (tail && /^[A-Za-z0-9]{16}$/.test(tail)) return tail;
  return null;
}

function normalizePackSlug(rawPack: unknown, fallback: string): string {
  if (typeof rawPack !== "string" || !rawPack.trim()) return fallback;
  const lower = rawPack.toLowerCase();
  if (lower.includes("class-abilit")) return "class-abilities";
  if (lower.includes("feat")) return "feats";
  if (lower.includes("buff")) return "buffs";
  if (lower.includes("monster-template")) return "monster-templates";
  if (lower.includes("monster-abilit")) return "monster-abilities";
  if (lower.includes("item") || lower.includes("wondrous") || lower.includes("equipment") || lower.includes("consumable")) return "items";
  return fallback;
}

function buildCompiledRuleLookup(repoRoot: string): {
  byFoundryId: Map<string, CompiledLookupRecord>;
  byPackAndName: Map<string, CompiledLookupRecord>;
  bySemanticId: Map<string, CompiledLookupRecord>;
  byName: Map<string, CompiledLookupRecord>;
} {
  const overridesDir = path.join(repoRoot, "packs/next-overrides");
  const byFoundryId = new Map<string, CompiledLookupRecord>();
  const byPackAndName = new Map<string, CompiledLookupRecord>();
  const bySemanticId = new Map<string, CompiledLookupRecord>();
  const byName = new Map<string, CompiledLookupRecord>();

  const upsert = (map: Map<string, CompiledLookupRecord>, key: string, rec: CompiledLookupRecord) => {
    const existing = map.get(key);
    if (!existing || (rec.source === "curated" && existing.source !== "curated")) {
      map.set(key, rec);
    }
  };

  const register = (
    pack: string,
    id: string | undefined,
    uuid: unknown,
    name: string | undefined,
    rec: CompiledLookupRecord,
  ) => {
    const foundryId = extractFoundryIdFromUuid(uuid) ?? (id && /^[A-Za-z0-9]{16}$/.test(id) ? id : null);
    if (foundryId) upsert(byFoundryId, foundryId, rec);
    if (id) upsert(bySemanticId, id, rec);
    if (name) {
      const normName = normalizeKey(name);
      upsert(byPackAndName, `${pack}:${normName}`, rec);
      upsert(byName, normName, rec);
    }
  };

  const readJson = (file: string): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(path.join(overridesDir, file), "utf8")) as Record<string, unknown>;

  const ca = readJson("compiled_class_abilities.json");
  for (const row of (ca.classAbilities as Array<Record<string, unknown>>) ?? []) {
    register(
      "class-abilities",
      typeof row.id === "string" ? row.id : undefined,
      row.uuid,
      typeof row.name === "string" ? row.name : undefined,
      {
        abilityType: typeof row.abilityType === "string" ? row.abilityType : null,
        classes: Array.isArray(row.classes) ? row.classes.map(String) : [],
        rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
        source: row.source === "curated" ? "curated" : "compiled",
      },
    );
  }

  const ci = readJson("compiled_item_rules.json");
  for (const row of (ci.items as Array<Record<string, unknown>>) ?? []) {
    const pack = normalizePackSlug(row.pack ?? row.kind, "items");
    register(
      pack,
      typeof row.id === "string" ? row.id : undefined,
      row.uuid,
      typeof row.name === "string" ? row.name : undefined,
      {
        abilityType: null,
        classes: [],
        rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
        source: "compiled",
      },
    );
  }

  const curO = readJson("curated_overrides.json");
  for (const row of (curO.ruleOverrides as Array<Record<string, unknown>>) ?? []) {
    const pack = normalizePackSlug(row.pack ?? row.kind, "feats");
    register(
      pack,
      typeof row.id === "string" ? row.id : undefined,
      row.uuid,
      typeof row.name === "string" ? row.name : undefined,
      {
        abilityType: null,
        classes: [],
        rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
        source: "curated",
      },
    );
  }

  const csb = readJson("curated_spell_buffs.json");
  for (const row of (csb.spellBuffs as Array<Record<string, unknown>>) ?? []) {
    const pack = normalizePackSlug(row.sourcePack, "buffs");
    register(
      pack,
      typeof row.id === "string" ? row.id : undefined,
      row.uuid,
      typeof row.name === "string" ? row.name : undefined,
      {
        abilityType: null,
        classes: [],
        rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
        source: "curated",
      },
    );
  }

  const cc = readJson("curated_consumables.json");
  for (const row of (cc.consumables as Array<Record<string, unknown>>) ?? []) {
    register(
      "items",
      typeof row.id === "string" ? row.id : undefined,
      row.uuid,
      typeof row.name === "string" ? row.name : undefined,
      {
        abilityType: null,
        classes: [],
        rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
        source: "curated",
      },
    );
  }

  const cec = readJson("compiled_equipment_catalog.json");
  const equipOverlays = (cec.curatedOverlays as Record<string, Record<string, Record<string, unknown>>>) ?? {};
  for (const sectionMap of Object.values(equipOverlays)) {
    if (!sectionMap || typeof sectionMap !== "object" || Array.isArray(sectionMap)) continue;
    for (const [k, row] of Object.entries(sectionMap)) {
      if (!row || typeof row !== "object") continue;
      register(
        "items",
        typeof row.id === "string" ? row.id : k,
        row.uuid,
        typeof row.name === "string" ? row.name : undefined,
        {
          abilityType: null,
          classes: [],
          rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
          source: "curated",
        },
      );
    }
  }

  const cmo = readJson("curated_monster_overlays.json");
  for (const section of ["templates", "abilities"] as const) {
    const pack = section === "templates" ? "monster-templates" : "monster-abilities";
    const map = (cmo[section] as Record<string, Record<string, unknown>>) ?? {};
    for (const [k, row] of Object.entries(map)) {
      register(
        pack,
        typeof row.id === "string" ? row.id : k,
        row.uuid,
        typeof row.name === "string" ? row.name : undefined,
        {
          abilityType: typeof row.abilityType === "string" ? row.abilityType : null,
          classes: [],
          rules: Array.isArray(row.rules) ? (row.rules as PF1RuleElementSource[]) : [],
          source: "curated",
        },
      );
    }
  }

  return { byFoundryId, byPackAndName, bySemanticId, byName };
}

/**
 * Scan all 6 target packs under `packs/` and pair every YAML doc with its compiled rules.
 */
export function loadPackEntriesForAudit(repoRoot: string): AuditablePackEntry[] {
  const { byFoundryId, byPackAndName, bySemanticId, byName } = buildCompiledRuleLookup(repoRoot);
  const out: AuditablePackEntry[] = [];

  for (const pack of TARGET_PACKS) {
    const files = walkYamlFiles(path.join(repoRoot, "packs", pack));
    for (const file of files) {
      let doc: Record<string, unknown> | null = null;
      try {
        const parsed = yaml.load(fs.readFileSync(file, "utf8"));
        if (parsed && typeof parsed === "object") doc = parsed as Record<string, unknown>;
      }
      catch {
        continue;
      }
      if (!doc) continue;
      const key = String(doc._key ?? "");
      if (key.startsWith("!folders!")) continue;

      const id = String(doc._id ?? path.basename(file, ".yaml"));
      const name = String(doc.name ?? id);
      const sys = (doc.system as Record<string, unknown> | undefined) ?? {};
      const descObj = sys.description as Record<string, unknown> | undefined;
      const rawHtml = typeof descObj?.value === "string" ? descObj.value : "";
      if (!rawHtml) continue;

      const prose = stripHtml(rawHtml);
      if (prose.length < 16) continue;

      const normName = normalizeKey(name);
      const matched =
        byFoundryId.get(id)
        ?? byPackAndName.get(`${pack}:${normName}`)
        ?? bySemanticId.get(id)
        ?? byName.get(normName);
      const yamlAbilityType = typeof sys.abilityType === "string" ? sys.abilityType : null;
      const associations = sys.associations as Record<string, unknown> | undefined;
      const assocClasses = Array.isArray(associations?.classes)
        ? associations.classes.map(String)
        : [];

      out.push({
        id,
        pack,
        name,
        prose,
        yamlAbilityType,
        compiledAbilityType: matched?.abilityType ?? null,
        classes: matched?.classes.length ? matched.classes : assocClasses,
        rules: matched?.rules ?? [],
        source: matched?.source ?? "none",
      });
    }
  }

  return out;
}

/**
 * Run the full Stage 2B Prose-vs-Live-Stat-Delta semantic audit directly from a repo root,
 * optionally reading `corpusFrequency` from `out/statblock_replay_heatmap.json` and writing
 * the top 60 packets to `outPath`.
 */
export function runSemanticDeltaAuditFromRepo(
  repoRoot: string,
  options: {
    readonly heatmapPath?: string;
    readonly outPath?: string;
    readonly topN?: number;
  } = {},
): SemanticDeltaAuditReport {
  let corpusFrequency: Record<string, number> = {};
  const heatmapPath = options.heatmapPath ?? path.join(repoRoot, "out/statblock_replay_heatmap.json");
  if (fs.existsSync(heatmapPath)) {
    const parsed = JSON.parse(fs.readFileSync(heatmapPath, "utf8")) as { corpusFrequency?: Record<string, number> };
    if (parsed.corpusFrequency && typeof parsed.corpusFrequency === "object") {
      corpusFrequency = parsed.corpusFrequency;
    }
  }

  const entries = loadPackEntriesForAudit(repoRoot);
  const report = auditSemanticEntries(entries, {
    topN: options.topN ?? 60,
    corpusFrequency,
  });

  if (options.outPath) {
    fs.mkdirSync(path.dirname(options.outPath), { recursive: true });
    fs.writeFileSync(options.outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}
