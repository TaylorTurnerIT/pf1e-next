/**
 * Rule Element 2: StatReplacement
 *
 * Replaces a default ability modifier on a combat statistic (e.g. Sidestep Secret,
 * Nature's Whispers, Noble Scion, Weapon Finesse, Fencing Grace) without illegal
 * double-ability stacking.
 */

import {
  SpecificityTier,
  type AbilityKey,
  type RollContext,
  type RulesetVariant,
  type StatReplacementRule,
} from "../../engine/types";
import { evaluatePredicates, matchesRulesetScope } from "../formula";
import {
  isAbilityKey,
  normalizeBaseFields,
  validateBaseRuleFields,
  type RuleElementProcessor,
  type RuleElementSchemaMetadata,
  type RuleValidationResult,
} from "./base";

const STATIC_STAT_REPLACEMENT_TARGETS = new Set<string>([
  "attack:melee",
  "attack:ranged",
  "damage:melee",
  "damage:ranged",
  "ac:dex",
  "cmd:dex",
  "init",
  "cmb",
  "save:fort",
  "save:ref",
  "save:will",
  "hp:con",
]);

const STAT_REPLACEMENT_MODES = new Set<string>(["replace", "replace-if-higher"]);

export const SCHEMA_METADATA: RuleElementSchemaMetadata<"StatReplacement"> = Object.freeze({
  key: "StatReplacement",
  stage: 3,
  specificityTier: SpecificityTier.CLASS_FEATURE,
  summary: "Ability modifier substitution preventing illegal double-ability stacking.",
});

export const STAT_REPLACEMENT_SCHEMA = SCHEMA_METADATA;

function isValidStatReplacementTarget(value: unknown): value is StatReplacementRule["target"] {
  if (typeof value !== "string") return false;
  if (STATIC_STAT_REPLACEMENT_TARGETS.has(value)) return true;
  if (value.startsWith("skill:") && value.length > "skill:".length) return true;
  return false;
}

export function validateRuleElement(source: unknown): RuleValidationResult<StatReplacementRule> {
  const errors: string[] = [];
  if (!validateBaseRuleFields(source, "StatReplacement", errors)) {
    return { valid: false, errors };
  }

  if (!isValidStatReplacementTarget(source.target)) {
    errors.push("target must be a canonical StatReplacement target or skill:<id>");
  }
  if (!isAbilityKey(source.replacesAbility)) {
    errors.push("replacesAbility must be a valid AbilityKey");
  }
  if (!isAbilityKey(source.withAbility)) {
    errors.push("withAbility must be a valid AbilityKey");
  }
  if (typeof source.mode !== "string" || !STAT_REPLACEMENT_MODES.has(source.mode)) {
    errors.push('mode must be "replace" or "replace-if-higher"');
  }
  if (source.respectsArmorMaxDex !== undefined && typeof source.respectsArmorMaxDex !== "boolean") {
    errors.push("respectsArmorMaxDex must be a boolean when provided");
  }
  if (source.denyWhenFlatFooted !== undefined && typeof source.denyWhenFlatFooted !== "boolean") {
    errors.push("denyWhenFlatFooted must be a boolean when provided");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const raw = source as unknown as StatReplacementRule;
  const normalized: StatReplacementRule = normalizeBaseFields(
    {
      ...raw,
      respectsArmorMaxDex: raw.respectsArmorMaxDex ?? (raw.target === "ac:dex"),
      denyWhenFlatFooted: raw.denyWhenFlatFooted ?? (raw.target === "ac:dex" || raw.target === "cmd:dex"),
    },
    SCHEMA_METADATA.specificityTier,
  );

  return { valid: true, errors: [], rule: normalized };
}

export const validateStatReplacement = validateRuleElement;

export function isStatReplacementRule(source: unknown): source is StatReplacementRule {
  return validateRuleElement(source).valid;
}

export interface ResolvedStatReplacement {
  readonly target: StatReplacementRule["target"];
  readonly replacesAbility: AbilityKey;
  readonly effectiveAbility: AbilityKey;
  readonly effectiveMod: number;
  readonly respectsArmorMaxDex: boolean;
  readonly denyWhenFlatFooted: boolean;
  /** True when the replacement ability won; false when `"replace-if-higher"` fell back to `replacesAbility`. */
  readonly usedReplacement?: boolean;
  readonly sourceTag: string;
  readonly sourceLabel: string;
  readonly specificityTier: SpecificityTier;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export interface StatReplacementResolution {
  readonly byTarget: ReadonlyMap<string, ResolvedStatReplacement>;
  readonly ambiguities: readonly { target: string; tiedSources: string[]; tier: SpecificityTier }[];
  readonly outcome: "resolved" | "ambiguous-gm-ruling";
}

export function evaluateStatReplacements(
  rules: readonly StatReplacementRule[],
  abilityMods: Readonly<Record<AbilityKey, number>>,
  context: RollContext,
  rulesetVariant: RulesetVariant = "paizo_1pp",
): StatReplacementResolution {
  const candidatesByTarget = new Map<string, StatReplacementRule[]>();

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]!;
    if (rule.ignored) continue;
    if (!matchesRulesetScope(rule.rulesetScope, rulesetVariant)) continue;
    if (!evaluatePredicates(rule.predicate, context)) continue;

    let list = candidatesByTarget.get(rule.target);
    if (!list) {
      list = [];
      candidatesByTarget.set(rule.target, list);
    }
    list.push(rule);
  }

  const byTarget = new Map<string, ResolvedStatReplacement>();
  const ambiguities: { target: string; tiedSources: string[]; tier: SpecificityTier }[] = [];

  for (const [target, candidates] of candidatesByTarget) {
    // Highest specificityTier wins; intra-tier tie-breaker uses priority, then higher mod
    let bestTier = -1;
    for (let i = 0; i < candidates.length; i += 1) {
      const tier = candidates[i]!.specificityTier ?? SCHEMA_METADATA.specificityTier;
      if (tier > bestTier) bestTier = tier;
    }

    const topTier = candidates.filter(
      (c) => (c.specificityTier ?? SCHEMA_METADATA.specificityTier) === bestTier,
    );

    // Check for conflicting equal-tier, equal-priority replacements pointing to different abilities
    let bestPriority = -Infinity;
    for (let i = 0; i < topTier.length; i += 1) {
      const prio = topTier[i]!.priority ?? 0;
      if (prio > bestPriority) bestPriority = prio;
    }
    const topPriority = topTier.filter((c) => (c.priority ?? 0) === bestPriority);
    const distinctAbilities = new Set(topPriority.map((c) => c.withAbility));

    if (distinctAbilities.size > 1) {
      ambiguities.push({
        target,
        tier: bestTier as SpecificityTier,
        tiedSources: topPriority.map((c) => c.sourceTag ?? c.label ?? c.id ?? "stat-replacement"),
      });
    }

    // Deterministic winner selection: highest resulting mod, then code-unit sourceTag / id
    const winner = [...topPriority].sort((a, b) => {
      const modA = resolveEffectiveMod(a, abilityMods);
      const modB = resolveEffectiveMod(b, abilityMods);
      if (modB !== modA) return modB - modA;
      const tagDiff = compareCodeUnits(a.sourceTag ?? a.label ?? "", b.sourceTag ?? b.label ?? "");
      if (tagDiff !== 0) return tagDiff;
      return compareCodeUnits(a.id ?? "", b.id ?? "");
    })[0]!;

    const baseMod = abilityMods[winner.replacesAbility] ?? 0;
    const withMod = abilityMods[winner.withAbility] ?? 0;
    const useReplacement = winner.mode === "replace" || withMod > baseMod;
    const effectiveAbility = useReplacement ? winner.withAbility : winner.replacesAbility;
    const effectiveMod = useReplacement ? withMod : baseMod;

    // When "replace-if-higher" falls back to the base ability (!useReplacement),
    // revert respectsArmorMaxDex and denyWhenFlatFooted to standard base defaults (CRB pp. 151, 179).
    const defaultRespectsMaxDex = winner.target === "ac:dex";
    const defaultDenyWhenFF = winner.target === "ac:dex" || winner.target === "cmd:dex";

    byTarget.set(target, {
      target: winner.target,
      replacesAbility: winner.replacesAbility,
      effectiveAbility,
      effectiveMod,
      respectsArmorMaxDex: useReplacement
        ? (winner.respectsArmorMaxDex ?? defaultRespectsMaxDex)
        : defaultRespectsMaxDex,
      denyWhenFlatFooted: useReplacement
        ? (winner.denyWhenFlatFooted ?? defaultDenyWhenFF)
        : defaultDenyWhenFF,
      usedReplacement: useReplacement,
      sourceTag: winner.sourceTag ?? winner.id ?? winner.label ?? "stat-replacement",
      sourceLabel: winner.label ?? winner.sourceTag ?? "StatReplacement",
      specificityTier: (winner.specificityTier ?? SCHEMA_METADATA.specificityTier) as SpecificityTier,
    });
  }

  return {
    byTarget,
    ambiguities,
    outcome: ambiguities.length > 0 ? "ambiguous-gm-ruling" : "resolved",
  };
}

function resolveEffectiveMod(
  rule: StatReplacementRule,
  abilityMods: Readonly<Record<AbilityKey, number>>,
): number {
  const baseMod = abilityMods[rule.replacesAbility] ?? 0;
  const withMod = abilityMods[rule.withAbility] ?? 0;
  return rule.mode === "replace" ? withMod : Math.max(baseMod, withMod);
}

export const StatReplacementProcessor: RuleElementProcessor<StatReplacementRule> = Object.freeze({
  key: SCHEMA_METADATA.key,
  stage: SCHEMA_METADATA.stage,
  primaryStage: SCHEMA_METADATA.stage,
  specificityTier: SCHEMA_METADATA.specificityTier,
  schema: SCHEMA_METADATA,
  validate: isStatReplacementRule,
  validateRuleElement,
});
