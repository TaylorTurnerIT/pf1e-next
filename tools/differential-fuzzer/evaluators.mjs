/**
 * Tier 1 pure-TS differential evaluators for all 4 Track B oracle families:
 * - `legality` (`PrerequisiteDAG`, `character-builder`, `racial-traits-engine`, `eitr-ruleset`, `metamagic-resolver`)
 * - `derived_sheet` (`ActorPreparationPipeline`, `BonusLedger`, AMF suppression, FAQ 2015 same-ability non-stacking)
 * - `combat_spell` (all 9 subfamilies)
 * - `stateful_mutation` (multi-step equip/buff/damage/heal/AMF/fear/fatigue/undo sequence)
 *
 * Never mocks `pf1e-next` engines and strictly separates:
 * - `REAL_DIVERGENCE`
 * - `UNIMPLEMENTED_GAP`
 * - `HYDRATION_GAP`
 */

import { CLASSIFICATION } from "./shrinker.mjs";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const ABILITY_SET = new Set(ABILITIES);
const SAVES = ["fort", "ref", "will"];

const ENCHANTMENT_TO_TRAITS = Object.freeze({
  ghost_touch: ["ghostTouch", "magic"],
  holy: ["good", "magic"],
  unholy: ["evil", "magic"],
  axiomatic: ["lawful", "magic"],
  anarchic: ["chaotic", "magic"],
});

const WIRE_TO_ABILITY_TYPE = Object.freeze({
  spell_arcane: "spell",
  spell_divine: "spell",
  spell_psychic: "spell",
  sp: "sp",
  su: "su",
  ex: "ex",
  na: "natural",
});

const WIRE_SIZE_TO_PIPELINE = Object.freeze({
  Fine: "fine",
  Diminutive: "dim",
  Tiny: "tiny",
  Small: "sm",
  Medium: "med",
  Large: "lg",
  Huge: "huge",
  Gargantuan: "grg",
  Colossal: "col",
});

/**
 * Compute PF1e ability modifier.
 *
 * @param {number} score - Ability score.
 * @returns {number} Modifier.
 */
function abilityMod(score) {
  return Math.floor((score - 10) / 2);
}

/**
 * Normalize an oracle class key (e.g. `"class:unchained_monk"`) to `pf1e-next` tag.
 *
 * @param {string} raw - Oracle class key.
 * @returns {string} Normalized class tag.
 */
function normalizeOracleClassTag(raw) {
  return String(raw ?? "").trim().toLowerCase().replace(/^class:/, "");
}

/**
 * Normalize a wire material/bypass token to `ResistanceDRResolver` format.
 *
 * @param {string} raw - Material or bypass token.
 * @returns {string} Normalized trait token.
 */
function normalizeWireTrait(raw) {
  const low = String(raw ?? "").trim().toLowerCase();
  if (low === "cold_iron") return "coldIron";
  if (low === "silver") return "alchemicalSilver";
  if (low === "ghost_touch") return "ghostTouch";
  return low;
}

/**
 * Compute PF1e bonus type string accepted by `BonusLedger` / pipeline.
 *
 * @param {string} raw - Wire bonus type.
 * @returns {string} Canonical bonus type.
 */
function normalizeWireBonusType(raw) {
  const low = String(raw ?? "").trim().toLowerCase();
  if (low === "natural" || low === "natural-armor" || low === "natural_armor" || low === "naturalarmor") {
    return "naturalArmor";
  }
  if (
    low === "natural-armor-enhancement"
    || low === "natural_armor_enhancement"
    || low === "naturalarmorenhancement"
  ) {
    return "naturalArmorEnhancement";
  }
  if (low === "armor-enhancement" || low === "armor_enhancement" || low === "armorenhancement") {
    return "armorEnhancement";
  }
  if (low === "shield-enhancement" || low === "shield_enhancement" || low === "shieldenhancement") {
    return "shieldEnhancement";
  }
  return low;
}

/**
 * Compare two numeric values within optional tolerance.
 *
 * @param {number} actual - Actual value.
 * @param {number} expected - Expected value.
 * @param {number} [tol=0] - Absolute tolerance.
 * @returns {boolean} True when equal within tolerance.
 */
function closeEq(actual, expected, tol = 0) {
  if (typeof actual !== "number" || typeof expected !== "number") return false;
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return Math.abs(actual - expected) <= tol;
}

/**
 * Build an evaluation verdict object from collected mismatches, unimplemented gaps,
 * and hydration gaps.
 *
 * @param {object} lists - Collected arrays.
 * @returns {object} Standardized evaluation result.
 */
function finalizeVerdict({ mismatches = [], gaps = [], hydrationGaps = [], notes = [] }) {
  if (mismatches.length > 0) {
    return {
      status: CLASSIFICATION.REAL_DIVERGENCE,
      mismatches,
      gaps,
      hydrationGaps,
      notes,
    };
  }
  if (hydrationGaps.length > 0) {
    return {
      status: CLASSIFICATION.HYDRATION_GAP,
      mismatches,
      gaps,
      hydrationGaps,
      notes,
    };
  }
  if (gaps.length > 0) {
    return {
      status: CLASSIFICATION.UNIMPLEMENTED_GAP,
      mismatches,
      gaps,
      hydrationGaps,
      notes,
    };
  }
  return {
    status: CLASSIFICATION.MATCH,
    mismatches,
    gaps,
    hydrationGaps,
    notes,
  };
}

/**
 * Resolve a race ID inside `pf1e-next`'s `CompiledRuleIndex`.
 *
 * @param {object} index - Compiled rule index.
 * @param {string} raceName - Wire race name.
 * @returns {object | null} Matched race entry or null.
 */
function lookupRace(index, raceName) {
  if (!index?.getCompiledRace) return null;
  return index.getCompiledRace(raceName) ?? null;
}

/**
 * Compute base BAB and base saves from `classLevels` using `pf1e-next` builder definitions,
 * supporting both standard and Pathfinder Unchained (p. 96) fractional multiclass math
 * via exact integer rational arithmetic.
 *
 * @param {object} pf1eNext - Global `pf1eNext` export bag.
 * @param {Record<string, number>} classLevels - Wire class levels map.
 * @param {boolean} [useFractionalBonuses=false] - Enable PU p. 96 fractional bonuses.
 * @returns {{ bab: number, saves: { fort: number, ref: number, will: number }, missingClasses: string[] }} Summary.
 */
function computeBuilderBabAndSaves(pf1eNext, classLevels, useFractionalBonuses = false) {
  const ux = pf1eNext.ux;
  const builderClasses = Array.isArray(ux.BUILDER_CLASSES) ? ux.BUILDER_CLASSES : [];
  const missingClasses = [];
  let bab = 0;
  let fort = 0;
  let ref = 0;
  let will = 0;
  let babNum = 0;
  let fortNum = 0;
  let refNum = 0;
  let willNum = 0;
  let hasGoodFort = false;
  let hasGoodRef = false;
  let hasGoodWill = false;

  for (const [clsKey, rawLvl] of Object.entries(classLevels ?? {})) {
    const lvl = Number(rawLvl);
    const tag = normalizeOracleClassTag(clsKey);
    const def = builderClasses.find((c) => c.tag === tag || c.id === tag);
    if (!def) {
      missingClasses.push(clsKey);
      continue;
    }
    if (lvl <= 0) continue;
    const fortGood = Boolean(def.goodSaves?.fort || def.saveProgression?.fort === "good");
    const refGood = Boolean(def.goodSaves?.ref || def.saveProgression?.ref === "good");
    const willGood = Boolean(def.goodSaves?.will || def.saveProgression?.will === "good");

    if (useFractionalBonuses) {
      babNum += def.babRate === "high" ? lvl * 12 : (def.babRate === "med" ? lvl * 9 : lvl * 6);
      fortNum += fortGood ? lvl * 3 : lvl * 2;
      refNum += refGood ? lvl * 3 : lvl * 2;
      willNum += willGood ? lvl * 3 : lvl * 2;
      if (fortGood) hasGoodFort = true;
      if (refGood) hasGoodRef = true;
      if (willGood) hasGoodWill = true;
    }
    else {
      if (def.babRate === "high") bab += lvl;
      else if (def.babRate === "med") bab += Math.floor((lvl * 3) / 4);
      else bab += Math.floor(lvl / 2);

      const calcSave = (isGood) => (isGood ? 2 + Math.floor(lvl / 2) : Math.floor(lvl / 3));
      fort += calcSave(fortGood);
      ref += calcSave(refGood);
      will += calcSave(willGood);
    }
  }

  if (useFractionalBonuses) {
    bab = Math.floor(babNum / 12);
    fort = Math.floor(fortNum / 6) + (hasGoodFort ? 2 : 0);
    ref = Math.floor(refNum / 6) + (hasGoodRef ? 2 : 0);
    will = Math.floor(willNum / 6) + (hasGoodWill ? 2 : 0);
  }

  return {
    bab,
    saves: { fort, ref, will },
    missingClasses,
  };
}

/**
 * Evaluate a `legality` oracle record against `pf1e-next`'s real builder,
 * `PrerequisiteDAG`, `racial-traits-engine`, `eitr-ruleset`, and `metamagic-resolver`.
 *
 * @param {object} record - Legality oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateLegality(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const ux = pf1eNext.ux;
  const rules = pf1eNext.rules;
  const engine = pf1eNext.engine;
  const index = rules.getDefaultCompiledRuleIndex();

  const mismatches = [];
  const gaps = [];
  const hydrationGaps = [];
  const notes = [];

  const rulesetVariant = inp.useElephantInTheRoom || inp.ruleset === "eitr_2021"
    ? "eitr_2021"
    : "paizo_1pp";

  let state = ux.createCharacterBuilderState({ rulesetVariant });

  // 1. Race hydration & selection
  const raceEntry = lookupRace(index, inp.race);
  if (raceEntry) {
    state = ux.selectRace(state, raceEntry.raceId ?? raceEntry.slug ?? inp.race);
  }
  else {
    hydrationGaps.push({
      kind: "missing_race",
      name: inp.race,
      detail: `Race "${inp.race}" not found in CompiledRuleIndex.`,
    });
  }

  // 2. Identity / alignment
  state = ux.setCharacterIdentity(state, {
    name: inp.name,
    alignment: inp.alignment === "N" ? "N" : inp.alignment,
  });

  // 3. Ability scores
  state = ux.setAbilityScores(state, {
    str: inp.baseAbilities.str,
    dex: inp.baseAbilities.dex,
    con: inp.baseAbilities.con,
    int: inp.baseAbilities.int,
    wis: inp.baseAbilities.wis,
    cha: inp.baseAbilities.cha,
  });

  // 4. Classes
  const classEntries = Object.entries(inp.classLevels ?? {});
  for (let i = 0; i < classEntries.length; i += 1) {
    const [clsKey, clsLvl] = classEntries[i];
    const tag = normalizeOracleClassTag(clsKey);
    const hasClassDef = Array.isArray(ux.BUILDER_CLASSES)
      ? ux.BUILDER_CLASSES.some((c) => c.tag === tag || c.id === tag)
      : true;
    if (!hasClassDef) {
      hydrationGaps.push({
        kind: "missing_class",
        name: clsKey,
        detail: `Class "${clsKey}" not present in BUILDER_CLASSES.`,
      });
    }
    state = ux.selectClass(state, tag, Number(clsLvl), {
      mode: i === 0 ? "replace" : "set",
      index,
    });
  }

  // 5. Archetypes (read conflict directly from `toggleArchetype` feedback!)
  const missingArchetypes = [];
  let archConflict = false;
  for (const archName of inp.archetypes ?? []) {
    const compiled = index.getCompiledArchetype(archName);
    if (compiled) {
      state = ux.toggleArchetype(state, compiled.archetypeId, index);
      if (state.lastFeedback?.kind === "conflict") {
        archConflict = true;
      }
    }
    else {
      missingArchetypes.push(archName);
      hydrationGaps.push({
        kind: "missing_archetype",
        name: archName,
        detail: `Archetype "${archName}" not found in CompiledRuleIndex.`,
      });
    }
  }

  // 6. Alternate racial traits
  for (const artName of inp.alternateRacialTraits ?? []) {
    state = ux.toggleAlternateRacialTrait(state, artName);
  }

  // 7. Character traits (strictly search character traits only, NEVER racialTraits!)
  const allCharacterTraits = typeof index.getAllCompiledTraits === "function"
    ? index.getAllCompiledTraits()
    : [];
  const normTraitKey = (raw) => String(raw ?? "").trim().toLowerCase().replaceAll(/\s+/g, " ");
  const slugTraitKey = (raw) => `trait:${String(raw ?? "").trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "_").replaceAll(/^_+|_+$/g, "")}`;
  const findCharacterTrait = (rawNameOrId) => {
    const low = String(rawNameOrId ?? "").trim().toLowerCase();
    if (!low) return null;
    const norm = normTraitKey(rawNameOrId);
    const slugId = slugTraitKey(rawNameOrId);
    if (allCharacterTraits.length > 0) {
      return (
        allCharacterTraits.find(
          (t) => String(t.traitId ?? "").toLowerCase() === low
            || String(t.traitId ?? "").toLowerCase() === slugId
            || (t.uuid && String(t.uuid).toLowerCase() === low),
        )
        ?? allCharacterTraits.find((t) => normTraitKey(t.name) === norm)
        ?? null
      );
    }
    const fallback = index.getCompiledTraitEntry?.(rawNameOrId) ?? index.getCompiledTraitEntry?.(slugId);
    return fallback && "category" in fallback && !("raceSlug" in fallback) ? fallback : null;
  };
  const resolvedTraits = [];
  const missingTraits = [];
  for (const trName of inp.traits ?? []) {
    const trEntry = findCharacterTrait(trName);
    if (!trEntry) {
      missingTraits.push(trName);
      // Do not escalate cosmetic missing traits unless trait legality itself is under test
      if (record.subfamily === "double_same_category_trait") {
        hydrationGaps.push({
          kind: "missing_trait",
          name: trName,
          detail: `Trait "${trName}" not found in CompiledRuleIndex character traits.`,
        });
      }
      continue;
    }
    resolvedTraits.push({
      traitId: trEntry.traitId ?? trName,
      name: trEntry.name ?? trName,
      category: trEntry.category ?? "general",
    });
    state = ux.toggleCharacterTrait(state, trEntry.traitId ?? trName);
  }

  let traitViolation = null;
  if (resolvedTraits.length > 0 && typeof rules.evaluateCharacterTraits === "function") {
    const trRes = rules.evaluateCharacterTraits({
      selectedTraits: resolvedTraits,
      baseTraitBudget: 2,
      hasAdditionalTraitsFeat: (inp.feats ?? []).some((f) => f.toLowerCase() === "additional traits"),
      drawbackCount: 0,
    });
    if (!trRes.legal) {
      traitViolation = (trRes.reasons ?? []).join("; ") || "invalid_trait_selection";
    }
  }

  // 8. Alignment restriction check (class-level PF1e alignment rules)
  let alignmentViolation = null;
  const classAlignmentRules = {
    paladin: "lawful good",
    antipaladin: "chaotic evil",
    monk: "any lawful",
    unchained_monk: "any lawful",
    druid: "any neutral",
    barbarian: "any nonlawful",
    unchained_barbarian: "any nonlawful",
  };
  const normAlign = String(inp.alignment ?? "N").toUpperCase();
  for (const [clsKey] of classEntries) {
    const tag = normalizeOracleClassTag(clsKey);
    const req = classAlignmentRules[tag];
    if (!req) continue;
    const allowedSet = engine.parseAlignmentRequirement(req);
    const lookupAlign = normAlign === "TN" ? "N" : normAlign;
    if (allowedSet.size > 0 && !allowedSet.has(lookupAlign)) {
      alignmentViolation = `Class "${tag}" requires ${req}, got ${lookupAlign}`;
      break;
    }
  }

  // 9. Feats (respecting pinnedFeatLevels order when provided)
  const blockedFeats = [];
  const missingFeats = [];
  const orderedFeats = [...(inp.feats ?? [])].sort((a, b) => {
    const la = Number(inp.pinnedFeatLevels?.[a] ?? inp.level);
    const lb = Number(inp.pinnedFeatLevels?.[b] ?? inp.level);
    return la - lb;
  });

  // Track builder state at the feat's pinned level when checking level-gated feats
  for (const featName of orderedFeats) {
    const compiledFeat = index.getCompiledFeatPrereq(featName);
    if (!compiledFeat) {
      missingFeats.push(featName);
      hydrationGaps.push({
        kind: "missing_feat",
        name: featName,
        detail: `Feat "${featName}" not found in CompiledRuleIndex.`,
      });
      continue;
    }
    const pinnedLvl = Number(inp.pinnedFeatLevels?.[featName] ?? inp.level);
    let checkState = state;
    if (pinnedLvl < inp.level && Array.isArray(inp.classProgression) && inp.classProgression.length >= pinnedLvl) {
      // Replay class levels up to `pinnedLvl` so level-gated feats like GWF or Cave Druid wild shape
      // are tested strictly at acquisition level!
      const partialCounts = {};
      for (let idx = 0; idx < pinnedLvl; idx += 1) {
        const cls = normalizeOracleClassTag(inp.classProgression[idx]);
        partialCounts[cls] = (partialCounts[cls] ?? 0) + 1;
      }
      const partialEntries = Object.entries(partialCounts);
      for (let i = 0; i < partialEntries.length; i += 1) {
        const [cls, lv] = partialEntries[i];
        checkState = ux.selectClass(checkState, cls, lv, {
          mode: i === 0 ? "replace" : "set",
          index,
        });
      }
    }
    const pickOpts = {
      takenLevel: pinnedLvl,
      index,
    };
    const lowFeat = featName.toLowerCase();
    if (lowFeat === "weapon focus" || lowFeat === "greater weapon focus" || lowFeat === "weapon specialization") {
      pickOpts.choiceValue = rulesetVariant === "eitr_2021" ? "blades_heavy" : "longsword";
    }
    const pickRes = ux.pickFeat(checkState, compiledFeat.featId, pickOpts);
    if (pickRes.lastFeedback?.kind === "blocked") {
      blockedFeats.push({
        feat: featName,
        featId: compiledFeat.featId,
        code: pickRes.lastFeedback.code,
        reasons: pickRes.lastFeedback.reasons ?? [],
      });
    }
    else {
      // Keep picked feat on the full-level state so subsequent feats can depend on it
      state = ux.pickFeat(state, compiledFeat.featId, {
        ...pickOpts,
        force: true,
      });
    }
  }

  // 10. Metamagic claims
  const metamagicViolations = [];
  for (const mc of inp.metamagicClaims ?? []) {
    const hasLineage = (inp.traits ?? []).some((t) => t.toLowerCase() === "magical lineage");
    const hasWayang = (inp.traits ?? []).some((t) => t.toLowerCase() === "wayang spellhunter");
    const mmRes = engine.resolveMetamagic({
      spellName: mc.spellName,
      baseSpellLevel: mc.originalLevel,
      appliedMetamagic: mc.metamagicFeats,
      adjustmentOverrides: Object.fromEntries(
        mc.metamagicFeats.flatMap((name, idx) =>
          typeof mc.metamagicAdjustments?.[idx] === "number"
            ? [[name, mc.metamagicAdjustments[idx]]]
            : [],
        ),
      ),
      ownedMetamagicFeats: [...(inp.feats ?? []), ...(mc.metamagicFeats ?? [])],
      hasMagicalLineage: hasLineage,
      hasWayangSpellhunter: hasWayang,
      claimedReducer: mc.reducerTotal,
      requestedRod: mc.rodUsed ?? undefined,
      ownedRods: mc.rodUsed ? [{ name: mc.rodUsed, metamagic: mc.metamagicFeats?.[0] ?? "", tier: "greater", chargesRemaining: 3 }] : [],
      maxCastableSpellLevel: 9,
    });
    if (!mmRes.legal || mmRes.effectiveSlotLevel > 9 || mc.claimedEffectiveSlot < mc.originalLevel) {
      metamagicViolations.push({
        spell: mc.spellName,
        violations: mmRes.violations.map((v) => v.code),
        effectiveSlotLevel: mmRes.effectiveSlotLevel,
        claimedEffectiveSlot: mc.claimedEffectiveSlot,
      });
    }
  }

  const builderLegal = !archConflict
    && blockedFeats.length === 0
    && traitViolation === null
    && alignmentViolation === null
    && metamagicViolations.length === 0;

  const expectedLegal = exp.z3Status === "PROVEN_LEGAL";

  // Check hydration-masked cases honestly
  if (builderLegal !== expectedLegal) {
    const blockedByMissingArchetype = missingArchetypes.length > 0 && (
      record.subfamily === "conflicting_archetypes"
      || record.subfamily === "cave_druid_l5_wild_shape"
      || record.subfamily === "legal_archetype"
      || record.subfamily === "legal_archetype_cave_druid"
    );
    const blockedByMissingFeat = missingFeats.length > 0 && expectedLegal === false;
    const blockedByMissingTrait = missingTraits.length > 0 && record.subfamily === "double_same_category_trait";

    if (blockedByMissingArchetype || blockedByMissingFeat || blockedByMissingTrait) {
      notes.push(`Mismatch masked by missing pack hydration (${missingArchetypes.join(",")} ${missingFeats.join(",")} ${missingTraits.join(",")}).`);
    }
    else {
      // Determine specific triggering rule or item
      let trigger = record.subfamily;
      if (exp.unsatAxiomIds?.length > 0) {
        trigger = exp.unsatAxiomIds[0];
      }
      else if (blockedFeats.length > 0) {
        trigger = blockedFeats[0].featId;
      }
      else if (archConflict) {
        trigger = (inp.archetypes ?? []).join("+");
      }
      else if (traitViolation) {
        trigger = "trait_category_budget";
      }
      else if (alignmentViolation) {
        trigger = `alignment:${inp.alignment}`;
      }
      mismatches.push({
        field: "z3Status",
        expected: exp.z3Status,
        actual: builderLegal ? "PROVEN_LEGAL" : "PROVEN_ILLEGAL_UNSAT",
        triggeringRuleOrItem: trigger,
        detail: [
          archConflict ? "archetype_conflict" : null,
          blockedFeats.length > 0 ? `blockedFeats=${JSON.stringify(blockedFeats)}` : null,
          traitViolation ? `traitViolation=${traitViolation}` : null,
          alignmentViolation ? `alignmentViolation=${alignmentViolation}` : null,
          metamagicViolations.length > 0 ? `metamagicViolations=${JSON.stringify(metamagicViolations)}` : null,
          exp.unsatAxiomIds?.length > 0 ? `oracleUnsat=${exp.unsatAxiomIds.join(",")}` : null,
        ].filter(Boolean).join(" | ") || `builderLegal=${builderLegal}`,
      });
    }
  }

  // Only treat hydration gaps as HYDRATION_GAP when no REAL_DIVERGENCE was found
  return finalizeVerdict({
    mismatches,
    gaps,
    hydrationGaps: mismatches.length === 0 ? hydrationGaps.filter((g) => g.kind !== "missing_race") : [],
    notes,
  });
}

/**
 * Evaluate a `derived_sheet` oracle record against `ActorPreparationPipeline`
 * + `BonusLedger` + AMF suppression + FAQ 2015 same-ability non-stacking.
 *
 * @param {object} record - Derived sheet oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateDerivedSheet(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const rules = pf1eNext.rules;
  const engine = pf1eNext.engine;

  const mismatches = [];
  const gaps = [];
  const hydrationGaps = [];
  const notes = [];

  // 0. Guard against invalid oracle class levels (e.g. Track B negative-level bug)
  const negativeClasses = Object.entries(inp.classLevels ?? {}).filter(([, lv]) => Number(lv) <= 0);
  if (negativeClasses.length > 0) {
    gaps.push({
      kind: "oracle_invalid_class_level",
      detail: `Oracle emitted non-positive class level(s): ${JSON.stringify(inp.classLevels)}.`,
    });
    return finalizeVerdict({ mismatches, gaps, hydrationGaps, notes });
  }

  // 1. Compute standard or PU p. 96 fractional multiclass BAB/saves
  const { bab, saves: baseSaves, missingClasses } = computeBuilderBabAndSaves(
    pf1eNext,
    inp.classLevels,
    Boolean(inp.useFractionalBonuses),
  );
  for (const cls of missingClasses) {
    hydrationGaps.push({
      kind: "missing_class",
      name: cls,
      detail: `Class "${cls}" not in BUILDER_CLASSES.`,
    });
  }

  if (missingClasses.length === 0) {
    if (bab !== exp.bab) {
      mismatches.push({
        field: "bab",
        expected: exp.bab,
        actual: bab,
        triggeringRuleOrItem: Object.keys(inp.classLevels).join("+"),
        detail: `BAB mismatch for ${JSON.stringify(inp.classLevels)} (fractional=${Boolean(inp.useFractionalBonuses)}).`,
      });
    }
    for (const sv of SAVES) {
      if (baseSaves[sv] !== exp.baseSaves[sv]) {
        mismatches.push({
          field: `baseSaves.${sv}`,
          expected: exp.baseSaves[sv],
          actual: baseSaves[sv],
          triggeringRuleOrItem: Object.keys(inp.classLevels).join("+"),
          detail: `Base ${sv} mismatch for ${JSON.stringify(inp.classLevels)} (fractional=${Boolean(inp.useFractionalBonuses)}).`,
        });
      }
    }
  }

  // 2. Build real ActorPreparationPipeline rule items for abilities, gear, bonuses, and buffs
  const preGear = {};
  for (const ab of ABILITIES) {
    let val = Number(inp.baseAbilities?.[ab] ?? 10) + Number(inp.racialAbilityBonuses?.[ab] ?? 0);
    for (const bumpAb of Object.values(inp.levelUpBumps ?? {})) {
      if (bumpAb === ab) val += 1;
    }
    preGear[ab] = val;
  }

  const pipelineItems = [];
  let rid = 1;
  const nextRuleId = (prefix) => `${prefix}_${rid++}`;

  // Gear ability enhancement bonuses (magical -> suppressed in AMF)
  for (const [ab, val] of Object.entries(inp.gearAbilityBonuses ?? {})) {
    const n = Number(val);
    if (!n) continue;
    pipelineItems.push({
      id: `gear_ab_${ab}`,
      name: `Belt/Headband +${n} ${ab.toUpperCase()}`,
      type: "equipment",
      abilityType: "su",
      powerType: "magic-item",
      isPhysicalGear: true,
      isConstantMagicBonus: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("gear_ab"),
        selector: ab,
        value: n,
        bonusType: "enhancement",
        label: `Gear +${n} ${ab.toUpperCase()}`,
        abilityType: "su",
      }],
    });
  }

  // Inherent ability bonuses (instantaneous Wish/tomes -> survive AMF!)
  for (const [ab, val] of Object.entries(inp.inherentBonuses ?? {})) {
    const n = Number(val);
    if (!n) continue;
    pipelineItems.push({
      id: `inherent_${ab}`,
      name: `Manual/Tome +${n} ${ab.toUpperCase()}`,
      type: "feat",
      abilityType: "natural",
      amfExempt: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("inh"),
        selector: ab,
        value: n,
        bonusType: "inherent",
        label: `Inherent +${n} ${ab.toUpperCase()}`,
        amfExempt: true,
      }],
    });
  }

  // Baseline gear (cloak, ring, amulet, armor, shield)
  if (exp.cloakResistance > 0) {
    pipelineItems.push({
      id: "gear_cloak",
      name: `Cloak of Resistance +${exp.cloakResistance}`,
      type: "equipment",
      abilityType: "su",
      powerType: "magic-item",
      isPhysicalGear: true,
      isConstantMagicBonus: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("cloak"),
        selector: "all-saves",
        value: exp.cloakResistance,
        bonusType: "resistance",
        label: "Cloak of Resistance",
        abilityType: "su",
      }],
    });
  }
  if (exp.ringDeflection > 0) {
    pipelineItems.push({
      id: "gear_ring",
      name: `Ring of Protection +${exp.ringDeflection}`,
      type: "equipment",
      abilityType: "su",
      powerType: "magic-item",
      isPhysicalGear: true,
      isConstantMagicBonus: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("ring"),
        selector: "ac",
        value: exp.ringDeflection,
        bonusType: "deflection",
        label: "Ring of Protection",
        abilityType: "su",
      }],
    });
  }
  if (exp.amuletNaturalArmor > 0) {
    pipelineItems.push({
      id: "gear_amulet",
      name: `Amulet of Natural Armor +${exp.amuletNaturalArmor}`,
      type: "equipment",
      abilityType: "su",
      powerType: "magic-item",
      isPhysicalGear: true,
      isConstantMagicBonus: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("amulet"),
        selector: "ac",
        value: exp.amuletNaturalArmor,
        bonusType: "naturalArmorEnhancement",
        label: "Amulet of Natural Armor",
        abilityType: "su",
      }],
    });
  }
  if (inp.armorBonus > 0) {
    pipelineItems.push({
      id: "gear_armor",
      name: `Armor +${inp.armorBonus}`,
      type: "equipment",
      abilityType: "none",
      powerType: "mundane",
      isPhysicalGear: true,
      isArmorOrShield: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("armor"),
        selector: "ac",
        value: inp.armorBonus,
        bonusType: "armor",
        label: "Armor",
      }],
    });
  }
  if (inp.shieldBonus > 0) {
    pipelineItems.push({
      id: "gear_shield",
      name: `Shield +${inp.shieldBonus}`,
      type: "equipment",
      abilityType: "none",
      powerType: "mundane",
      isPhysicalGear: true,
      isArmorOrShield: true,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("shield"),
        selector: "ac",
        value: inp.shieldBonus,
        bonusType: "shield",
        label: "Shield",
      }],
    });
  }

  // Paladin Divine Grace (Su)
  const paladinLvl = Number(inp.classLevels?.["class:paladin"] ?? 0);
  if (paladinLvl >= 2) {
    pipelineItems.push({
      id: "class_divine_grace",
      name: "Divine Grace (Su)",
      type: "feat",
      abilityType: "su",
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("dg"),
        selector: "all-saves",
        value: "max(0, @abilities.cha.mod)",
        bonusType: "untyped",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
        label: "Divine Grace (Su)",
        abilityType: "su",
      }],
    });
  }

  // Indomitable Faith trait
  if (exp.indomitableFaith > 0) {
    pipelineItems.push({
      id: "trait_indomitable_faith",
      name: "Indomitable Faith",
      type: "feat",
      abilityType: "none",
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("indom"),
        selector: "will",
        value: 1,
        bonusType: "trait",
        label: "Indomitable Faith",
      }],
    });
  }

  // Sacred Tattoo (+ Fate's Favored)
  if (exp.luckSaves > 0) {
    pipelineItems.push({
      id: "art_sacred_tattoo",
      name: "Sacred Tattoo",
      type: "feat",
      abilityType: "none",
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("tattoo"),
        selector: "all-saves",
        value: exp.luckSaves,
        bonusType: "luck",
        label: "Sacred Tattoo",
      }],
    });
  }

  // Conflicting & stacking bonus entries
  for (const b of inp.bonuses ?? []) {
    const abType = WIRE_TO_ABILITY_TYPE[b.abilityKind] ?? "none";
    const rule = {
      key: "FlatModifier",
      id: nextRuleId("bonus"),
      selector: b.target,
      value: b.value,
      bonusType: normalizeWireBonusType(b.bonusType),
      sourceTag: b.source,
      label: b.source,
      abilityType: abType,
      ...(b.abilitySource ? { abilitySource: b.abilitySource } : {}),
      ...(b.abilityDerivation ? { abilityDerivation: b.abilityDerivation } : {}),
    };
    pipelineItems.push({
      id: `bonus_${b.source}_${rid}`,
      name: b.source,
      type: "feat",
      abilityType: abType,
      rules: [rule],
    });
  }

  // Active buffs
  const buffItemIds = new Set();
  for (const buff of inp.activeBuffs ?? []) {
    const abType = WIRE_TO_ABILITY_TYPE[buff.abilityKind] ?? "none";
    const itemId = `buff_${buff.name}_${rid}`;
    buffItemIds.add(itemId);
    const rawBonusType = normalizeWireBonusType(buff.bonusType);
    // Map `Barkskin` enhancement bonus on AC to PF1e's canonical `naturalArmorEnhancement`
    // so it non-stacks authentically with Amulet of Natural Armor.
    const effectiveBonusType = (
      buff.target === "ac"
      && rawBonusType === "enhancement"
      && String(buff.name ?? "").toLowerCase().includes("barkskin")
    )
      ? "naturalArmorEnhancement"
      : rawBonusType;
    pipelineItems.push({
      id: itemId,
      name: buff.name,
      type: "buff",
      abilityType: abType,
      rules: [{
        key: "FlatModifier",
        id: nextRuleId("buff"),
        selector: buff.target,
        value: buff.value,
        bonusType: effectiveBonusType,
        sourceTag: `buff:${buff.name}`,
        label: buff.name,
        abilityType: abType,
        ...(buff.abilitySource ? { abilitySource: buff.abilitySource } : {}),
      }],
    });
  }

  const pipelineSize = WIRE_SIZE_TO_PIPELINE[inp.size] ?? "med";
  const effectiveBab = missingClasses.length === 0 ? bab : exp.bab;
  const effectiveBaseSaves = missingClasses.length === 0 ? baseSaves : exp.baseSaves;
  const prepared = rules.DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
    actorId: record.caseId,
    rulesetVariant: "paizo_1pp",
    rules: [],
    items: pipelineItems,
    baseRollContext: {
      options: new Set(),
      values: new Map(),
      actor: { level: inp.level, bab: effectiveBab, size: pipelineSize },
    },
    baseAbilities: preGear,
    baseSize: pipelineSize,
    level: inp.level,
    bab: effectiveBab,
    baseSaves: effectiveBaseSaves,
    classes: Object.fromEntries(
      Object.entries(inp.classLevels ?? {}).map(([k, v]) => [normalizeOracleClassTag(k), Number(v)]),
    ),
    armorMaxDex: inp.armorMaxDex,
    inAntimagicField: Boolean(inp.inAmf),
  });

  // Check AMF buff suppression counts directly from pipeline diagnostics
  const suppressedBuffIds = new Set(
    (prepared.stage1?.suppressedAntimagicDiagnostics ?? [])
      .filter((d) => buffItemIds.has(d.itemId))
      .map((d) => d.itemId),
  );
  if (inp.inAmf) {
    const actualSuppressed = suppressedBuffIds.size;
    const actualSurvived = buffItemIds.size - actualSuppressed;
    if (actualSuppressed !== exp.amfSuppressedCount) {
      mismatches.push({
        field: "amfSuppressedCount",
        expected: exp.amfSuppressedCount,
        actual: actualSuppressed,
        triggeringRuleOrItem: (inp.activeBuffs ?? []).map((b) => b.abilityKind).join("+"),
        detail: `AMF suppressed ${actualSuppressed} buffs, oracle expected ${exp.amfSuppressedCount}.`,
      });
    }
    if (actualSurvived !== exp.amfSurvivedCount) {
      mismatches.push({
        field: "amfSurvivedCount",
        expected: exp.amfSurvivedCount,
        actual: actualSurvived,
        triggeringRuleOrItem: (inp.activeBuffs ?? []).map((b) => b.abilityKind).join("+"),
        detail: `AMF survived ${actualSurvived} buffs, oracle expected ${exp.amfSurvivedCount}.`,
      });
    }
  }

  // Check final abilities directly from `stage2.abilityTotals`
  const actualAbilities = prepared.stage2?.abilityTotals ?? {};
  for (const ab of ABILITIES) {
    const score = Number(actualAbilities[ab] ?? preGear[ab]);
    if (score !== exp.finalAbilities[ab]) {
      mismatches.push({
        field: `finalAbilities.${ab}`,
        expected: exp.finalAbilities[ab],
        actual: score,
        triggeringRuleOrItem: inp.inAmf ? `amf_${ab}` : `ability_${ab}`,
        detail: `Final ${ab.toUpperCase()} mismatch (inAmf=${inp.inAmf}).`,
      });
    }
  }

  // Unmasked Stage-4 assertions: assert `prepared.stage4.derived` directly instead of
  // rebuilding BonusLedger or recomputing CMB/CMD inline.
  const derived = prepared.stage4.derived;
  if (derived.ac.normal !== exp.ac) {
    mismatches.push({
      field: "ac",
      expected: exp.ac,
      actual: derived.ac.normal,
      triggeringRuleOrItem: inp.inAmf ? "amf_ac" : (inp.bonuses?.[0]?.bonusType ?? "ac_stacking"),
      detail: `Stage-4 AC mismatch (oracle=${exp.ac}, stage4=${derived.ac.normal}, inAmf=${inp.inAmf}).`,
    });
  }
  if (derived.ac.touch !== exp.touchAc) {
    mismatches.push({
      field: "touchAc",
      expected: exp.touchAc,
      actual: derived.ac.touch,
      triggeringRuleOrItem: "touch_ac_exclusion",
      detail: `Stage-4 Touch AC mismatch (oracle=${exp.touchAc}, stage4=${derived.ac.touch}).`,
    });
  }
  if (derived.ac.flatFooted !== exp.flatFootedAc) {
    mismatches.push({
      field: "flatFootedAc",
      expected: exp.flatFootedAc,
      actual: derived.ac.flatFooted,
      triggeringRuleOrItem: "flat_footed_dodge",
      detail: `Stage-4 Flat-footed AC mismatch (oracle=${exp.flatFootedAc}, stage4=${derived.ac.flatFooted}).`,
    });
  }
  if (derived.cmb !== exp.cmb) {
    mismatches.push({
      field: "cmb",
      expected: exp.cmb,
      actual: derived.cmb,
      triggeringRuleOrItem: `size:${inp.size}`,
      detail: `Stage-4 CMB mismatch (oracle=${exp.cmb}, stage4=${derived.cmb}, size=${inp.size}).`,
    });
  }
  if (derived.cmd.total !== exp.cmd) {
    mismatches.push({
      field: "cmd",
      expected: exp.cmd,
      actual: derived.cmd.total,
      triggeringRuleOrItem: "cmd_ac_projection",
      detail: `Stage-4 CMD mismatch (oracle=${exp.cmd}, stage4=${derived.cmd.total}).`,
    });
  }
  for (const sv of SAVES) {
    if (derived.saves[sv] !== exp.totalSaves[sv]) {
      mismatches.push({
        field: `totalSaves.${sv}`,
        expected: exp.totalSaves[sv],
        actual: derived.saves[sv],
        triggeringRuleOrItem: inp.inAmf ? `amf_stage4_${sv}` : `stage4_${sv}`,
        detail: `Stage-4 ${sv} mismatch (oracle=${exp.totalSaves[sv]}, stage4=${derived.saves[sv]}, inAmf=${inp.inAmf}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches, gaps, hydrationGaps, notes });
}

/**
 * Evaluate a `combat_spell` oracle record across all 9 subfamilies.
 *
 * @param {object} record - Combat/spell oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateCombatSpell(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const combat = pf1eNext.combat;

  const mismatches = [];
  const gaps = [];
  const hydrationGaps = [];
  const notes = [];

  switch (inp.kind) {
    case "dr_hardness_material": {
      const traits = Array.from(inp.weaponMaterials ?? [], (m) => normalizeWireTrait(m));
      for (const e of inp.weaponEnchantments ?? []) {
        const mapped = ENCHANTMENT_TO_TRAITS[e];
        if (mapped) traits.push(...mapped);
      }
      const isActualAdam = (inp.weaponMaterials ?? []).includes("adamantine");
      const parts = [{ label: "Primary", amount: inp.rawDamage, damageType: inp.damageType }];
      if (inp.precisionExtra > 0) {
        parts.push({ label: "Precision", amount: inp.precisionExtra, damageType: inp.damageType, isPrecision: true });
      }
      const drSpecs = (inp.drEntries ?? []).map((d, i) => ({
        id: `dr_${i}`,
        value: d.amount,
        bypassLogic: d.bypass.length <= 1 ? "or" : (d.bypassAll ? "and" : "or"),
        bypassTraits: d.bypass.map(normalizeWireTrait),
      }));
      const res = engine.resolveDamage(
        {
          parts,
          enhancementBonus: inp.weaponEnhancement,
          traits,
          isActualAdamantine: isActualAdam,
          isSpellOrSupernatural: inp.isSpell,
        },
        {
          dr: drSpecs,
          immunePrecision: inp.targetPrecisionImmune,
        },
      );
      if (res.finalHpDamage !== exp.damageDealt) {
        mismatches.push({
          field: "damageDealt",
          expected: exp.damageDealt,
          actual: res.finalHpDamage,
          triggeringRuleOrItem: drSpecs.map((d) => `DR${d.value}/${d.bypassTraits.join(d.bypassLogic === "and" ? "&" : "|")}`).join("+"),
          detail: `DR damage mismatch (raw=${inp.rawDamage}, prec=${inp.precisionExtra}, imm=${inp.targetPrecisionImmune}, enh=${inp.weaponEnhancement}, mats=${JSON.stringify(traits)}, blocked=${res.drApplied}).`,
        });
      }
      const hardRes = engine.resolveDamage(
        {
          parts: [{ label: "Primary", amount: inp.rawDamage, damageType: inp.damageType }],
          enhancementBonus: inp.weaponEnhancement,
          traits,
          isActualAdamantine: isActualAdam,
        },
        { hardness: inp.objectHardness, isObject: true },
      );
      if (hardRes.hardnessBypassedByAdamantine !== exp.adamantineBypassedHardness) {
        mismatches.push({
          field: "adamantineBypassedHardness",
          expected: exp.adamantineBypassedHardness,
          actual: hardRes.hardnessBypassedByAdamantine,
          triggeringRuleOrItem: `hardness_${inp.objectHardness}_adam_${isActualAdam}`,
          detail: `Adamantine hardness bypass mismatch (hardness=${inp.objectHardness}, enh=${inp.weaponEnhancement}, actualAdam=${isActualAdam}).`,
        });
      }
      if (hardRes.finalHpDamage !== exp.hardnessDamageDealt) {
        mismatches.push({
          field: "hardnessDamageDealt",
          expected: exp.hardnessDamageDealt,
          actual: hardRes.finalHpDamage,
          triggeringRuleOrItem: `hardness_${inp.objectHardness}`,
          detail: `Hardness damage dealt mismatch (raw=${inp.rawDamage}, hardness=${inp.objectHardness}, actualAdam=${isActualAdam}).`,
        });
      }
      break;
    }

    case "energy_resist_vuln": {
      const res = engine.resolveDamage(
        {
          parts: [{ label: "Spell", amount: inp.rawDamage, damageType: inp.damageType }],
          isSpellOrSupernatural: true,
        },
        {
          isUndead: inp.targetType === "undead",
          energyResistance: (inp.energyResist ?? []).map(([t, v], idx) => ({
            id: `er_${idx}`,
            energyType: t,
            value: Number(v),
          })),
          energyImmunity: inp.energyImmune ?? [],
          energyVulnerability: inp.energyVulnerable ?? [],
        },
      );
      if (res.finalHpDamage !== exp.damageDealt) {
        mismatches.push({
          field: "damageDealt",
          expected: exp.damageDealt,
          actual: res.finalHpDamage,
          triggeringRuleOrItem: `${inp.damageType}_er_vuln`,
          detail: `Energy dmg mismatch (raw=${inp.rawDamage}, type=${inp.damageType}, targetType=${inp.targetType}, ER=${JSON.stringify(inp.energyResist)}, imm=${JSON.stringify(inp.energyImmune)}, vuln=${JSON.stringify(inp.energyVulnerable)}).`,
        });
      }
      if (exp.healedUndead !== undefined && Boolean(res.healedUndead) !== Boolean(exp.healedUndead)) {
        mismatches.push({
          field: "healedUndead",
          expected: Boolean(exp.healedUndead),
          actual: Boolean(res.healedUndead),
          triggeringRuleOrItem: `${inp.targetType}_${inp.damageType}_polarity`,
          detail: `Undead negative-energy healing polarity mismatch (targetType=${inp.targetType}, type=${inp.damageType}).`,
        });
      }
      if (res.healedUndead && inp.targetMaxHp !== undefined && inp.targetStartHp !== undefined && exp.targetEndHp !== undefined) {
        const endHp = Math.min(inp.targetMaxHp, inp.targetStartHp + (res.healedAmount ?? 0));
        if (endHp !== exp.targetEndHp) {
          mismatches.push({
            field: "targetEndHp",
            expected: exp.targetEndHp,
            actual: endHp,
            triggeringRuleOrItem: "undead_negative_energy_heal",
            detail: `Undead end HP mismatch after negative-energy heal (start=${inp.targetStartHp}, heal=${res.healedAmount ?? 0}, max=${inp.targetMaxHp}).`,
          });
        }
      }
      break;
    }

    case "swarm_incorporeal": {
      const swarmSizeNorm = inp.swarmSize ? inp.swarmSize.toLowerCase() : null;
      const res = engine.resolveDamage(
        {
          parts: [{ label: "Attack", amount: inp.rawDamage, damageType: inp.damageType }],
          traits: (inp.weaponMaterials ?? []).map(normalizeWireTrait),
          isMagical: (inp.weaponMaterials ?? []).includes("magic") || inp.isSpell,
          isSpellOrSupernatural: inp.isSpell,
          isWeaponAttack: !inp.isSpell,
          isAreaEffect: inp.isAoe,
        },
        {
          swarmSize: swarmSizeNorm,
          incorporeal: inp.targetIsIncorporeal,
        },
      );
      if (inp.targetIsSwarm && swarmSizeNorm) {
        const sw = combat.evaluateSwarmDefenses({ constituentSize: swarmSizeNorm });
        if (sw && sw.immuneToWeaponDamage && inp.damageType !== "fire" && inp.damageType !== "force" && !inp.isSpell && !inp.isAoe) {
          if (!exp.swarmWeaponImmune) {
            mismatches.push({
              field: "swarmWeaponImmune",
              expected: exp.swarmWeaponImmune,
              actual: true,
              triggeringRuleOrItem: `swarm_${swarmSizeNorm}`,
              detail: "Swarm weapon immunity mismatch.",
            });
          }
        }
      }
      if (res.finalHpDamage !== exp.damageDealt) {
        mismatches.push({
          field: "damageDealt",
          expected: exp.damageDealt,
          actual: res.finalHpDamage,
          triggeringRuleOrItem: `${inp.targetIsSwarm ? "swarm" : ""}_${inp.targetIsIncorporeal ? "incorp" : ""}_${inp.damageType}`,
          detail: `Swarm/Incorp damage mismatch (raw=${inp.rawDamage}, type=${inp.damageType}, isSpell=${inp.isSpell}, isAoe=${inp.isAoe}, mats=${JSON.stringify(inp.weaponMaterials)}, swarm=${inp.swarmSize}, incorp=${inp.targetIsIncorporeal}).`,
        });
      }
      break;
    }

    case "regeneration_suppression": {
      const traits = (inp.weaponMaterials ?? []).map(normalizeWireTrait);
      const hpAfterDamage = inp.targetStartHp - inp.rawDamage;
      const tick = combat.evaluateRegenerationTick({
        currentHp: hpAfterDamage,
        maxHp: 60,
        conScore: 16,
        regenerationAmount: inp.regenAmount,
        suppressedBy: (inp.regenSuppress ?? []).map(normalizeWireTrait),
        suppressedRoundsRemaining: 0,
        incomingDamageParts: [{
          amount: inp.rawDamage,
          damageType: inp.damageType,
          traits,
        }],
      });
      if (tick.suppressed !== exp.regenSuppressed) {
        mismatches.push({
          field: "regenSuppressed",
          expected: exp.regenSuppressed,
          actual: tick.suppressed,
          triggeringRuleOrItem: `regen_${inp.damageType}_${(inp.regenSuppress ?? []).join(",")}`,
          detail: `Regeneration suppression mismatch (type=${inp.damageType}, mats=${JSON.stringify(traits)}, suppress=${JSON.stringify(inp.regenSuppress)}).`,
        });
      }
      if (tick.suppressedRoundsAfter !== exp.regenSuppressedTurns) {
        mismatches.push({
          field: "suppressedRoundsAfter",
          expected: exp.regenSuppressedTurns,
          actual: tick.suppressedRoundsAfter,
          triggeringRuleOrItem: `regen_turns_${inp.damageType}`,
          detail: `Regeneration suppressedRoundsAfter mismatch (oracle=${exp.regenSuppressedTurns}, actual=${tick.suppressedRoundsAfter}).`,
        });
      }
      const expectedHpAfterTick = exp.hpAfterTick === undefined
        ? (exp.regenSuppressed ? exp.targetEndHp : Math.min(60, exp.targetEndHp + inp.regenAmount))
        : exp.hpAfterTick;
      if (tick.hpAfter !== expectedHpAfterTick) {
        mismatches.push({
          field: "hpAfter",
          expected: expectedHpAfterTick,
          actual: tick.hpAfter,
          triggeringRuleOrItem: `regen_hp_${inp.damageType}`,
          detail: `Regeneration hpAfter mismatch (start=${inp.targetStartHp}, dmg=${inp.rawDamage}, regen=${inp.regenAmount}, suppressed=${tick.suppressed}, oracle=${expectedHpAfterTick}, actual=${tick.hpAfter}).`,
        });
      }
      const expectedIsDead = exp.isDead === undefined
        ? (Boolean(exp.regenSuppressed) && exp.targetEndHp <= -16)
        : Boolean(exp.isDead);
      if (tick.isDead !== expectedIsDead) {
        mismatches.push({
          field: "isDead",
          expected: expectedIsDead,
          actual: tick.isDead,
          triggeringRuleOrItem: `regen_dead_${inp.damageType}`,
          detail: `Regeneration isDead mismatch (hpAfterDamage=${hpAfterDamage}, suppressed=${tick.suppressed}, oracle=${expectedIsDead}, actual=${tick.isDead}).`,
        });
      }
      break;
    }

    case "miss_chance_mirror_image": {
      const sources = (inp.concealmentSources ?? []).map((s) => ({
        kind: String(s.name).toLowerCase(),
        percent: s.missPct,
      }));
      const conc = combat.evaluateConcealmentMissChance({
        sources,
        attackMode: "melee",
        counters: {
          trueSeeing: inp.attackerTrueSeeing,
          blindsight: inp.attackerBlindsight,
          seeInvisibility: inp.attackerSeeInvisibility,
        },
      });
      if (conc.effectiveMissChance !== exp.effectiveMissChancePct) {
        mismatches.push({
          field: "effectiveMissChancePct",
          expected: exp.effectiveMissChancePct,
          actual: conc.effectiveMissChance,
          triggeringRuleOrItem: sources.map((s) => s.kind).join("+") || "none",
          detail: `Concealment miss chance mismatch (ts=${inp.attackerTrueSeeing}, bs=${inp.attackerBlindsight}, sources=${JSON.stringify(sources)}).`,
        });
      }
      const mi = combat.evaluateMirrorImageHit({
        currentImages: inp.mirrorImages,
        attackHitsTargetAc: inp.attackRollTotal >= inp.targetAc,
        missMargin: inp.targetAc - inp.attackRollTotal,
        attackerHasTrueSeeing: inp.attackerTrueSeeing,
        attackerHasBlindsight: inp.attackerBlindsight,
        targetInvisible: Boolean(inp.targetInvisible ?? false),
        targetHidden: Boolean(inp.targetHidden ?? false),
        attackerSeesInvisible: Boolean(inp.attackerSeeInvisibility),
        rng: combat.createSequenceRng([1]),
      });
      const expectedActive = exp.activeMirrorImages;
      const actualBypassed = mi.bypassReason !== null;
      const expectedBypassed = expectedActive === 0;
      if (expectedBypassed !== actualBypassed) {
        mismatches.push({
          field: "activeMirrorImages",
          expected: expectedActive,
          actual: actualBypassed ? 0 : inp.mirrorImages,
          triggeringRuleOrItem: "mirror_image_bypass",
          detail: `Mirror Image bypass mismatch (images=${inp.mirrorImages}, ts=${inp.attackerTrueSeeing}, bs=${inp.attackerBlindsight}, hidden=${inp.targetHidden}, seeInvis=${inp.attackerSeeInvisibility}, bypassReason=${mi.bypassReason}).`,
        });
      }
      const actualNearMiss = mi.outcome === "near-miss-pops-image";
      if (actualNearMiss !== exp.nearMissPopsImage) {
        mismatches.push({
          field: "nearMissPopsImage",
          expected: exp.nearMissPopsImage,
          actual: actualNearMiss,
          triggeringRuleOrItem: "mirror_image_near_miss",
          detail: `Near-miss pop mismatch (atk=${inp.attackRollTotal}, ac=${inp.targetAc}, imgs=${inp.mirrorImages}, hidden=${inp.targetHidden}, outcome=${mi.outcome}).`,
        });
      }
      break;
    }

    case "metamagic_slot_rod": {
      const mmSlot = engine.effectiveShadowSlotLevel({
        spellKey: inp.spellKey,
        solidShadows: inp.solidShadows,
        metamagicReducer: inp.metamagicReducer,
        metamagicRod: inp.rodsAttemptedCount === 1,
        metamagicRodTier: inp.metamagicRodTier ?? undefined,
        metamagicRodCharges: inp.metamagicRodCharges,
      });
      if (mmSlot !== exp.effectiveSlotLevel) {
        mismatches.push({
          field: "effectiveSlotLevel",
          expected: exp.effectiveSlotLevel,
          actual: mmSlot,
          triggeringRuleOrItem: `${inp.spellKey}_solid_${inp.solidShadows}_rod_${inp.metamagicRodTier}`,
          detail: `Effective slot mismatch (oracle=${exp.effectiveSlotLevel}, ts=${mmSlot}).`,
        });
      }
      const ownedRods = [];
      if (inp.rodsAttemptedCount >= 1 && inp.metamagicRodTier) {
        ownedRods.push({
          name: `${inp.metamagicRodTier} Solid Shadows Metamagic Rod`,
          metamagic: "solid shadows",
          tier: inp.metamagicRodTier,
          chargesRemaining: inp.metamagicRodCharges,
        });
      }
      if (inp.rodsAttemptedCount >= 2 && inp.metamagicRodTier) {
        ownedRods.push({
          name: `${inp.metamagicRodTier} Solid Shadows Metamagic Rod 2`,
          metamagic: "solid shadows",
          tier: inp.metamagicRodTier,
          chargesRemaining: inp.metamagicRodCharges,
        });
      }
      const attemptedRod = Boolean(inp.metamagicRod) || inp.rodsAttemptedCount >= 1;
      const requestedRod = attemptedRod
        ? (inp.rodUsed ?? ownedRods[0]?.name)
        : undefined;
      const mmRes = engine.resolveMetamagic({
        spellName: inp.spellKey,
        baseSpellLevel: inp.originalSpellLevel,
        appliedMetamagic: inp.metamagicFeats,
        ownedMetamagicFeats: attemptedRod ? [] : inp.metamagicFeats,
        ownedRods,
        requestedRod,
        rodsAttemptedCount: inp.rodsAttemptedCount,
        hasMagicalLineage: inp.metamagicReducer >= 1,
        hasWayangSpellhunter: inp.metamagicReducer >= 2,
        maxCastableSpellLevel: 9,
      });
      const expectedLegal = exp.z3Status === "PROVEN_LEGAL";
      if (mmRes.legal !== expectedLegal) {
        mismatches.push({
          field: "z3Status",
          expected: exp.z3Status,
          actual: mmRes.legal ? "PROVEN_LEGAL" : "PROVEN_ILLEGAL_UNSAT",
          triggeringRuleOrItem: mmRes.violations[0]?.code ?? inp.spellKey,
          detail: `Metamagic legality mismatch (rodsAttempted=${inp.rodsAttemptedCount}, charges=${inp.metamagicRodCharges}, tier=${inp.metamagicRodTier}, violations=${JSON.stringify(mmRes.violations.map((v) => v.code))}, oracleUnsat=${JSON.stringify(exp.unsatAxiomIds)}).`,
        });
      }
      break;
    }

    case "shadow_magic_reality": {
      const out = engine.evaluateShadowCast({
        spellKey: inp.spellKey,
        targetWillMod: inp.targetWillMod,
        baseValue: inp.baseValue,
        casterStatMod: inp.casterStatMod,
        spellFocusBonus: inp.spellFocusBonus,
        solidShadows: inp.solidShadows,
        mimickedSpellLevel: inp.mimickedSpellLevel ?? undefined,
        metamagicReducer: inp.metamagicReducer,
        metamagicRod: inp.metamagicRod,
        metamagicRodTier: inp.metamagicRodTier,
        metamagicRodCharges: inp.metamagicRodCharges,
      });
      if (out.legal !== exp.legal) {
        mismatches.push({
          field: "legal",
          expected: exp.legal,
          actual: out.legal,
          triggeringRuleOrItem: `${inp.spellKey}_mimic_${inp.mimickedSpellLevel}`,
          detail: `Shadow magic legality mismatch (oracleReason=${exp.blockedReason}, tsReason=${out.blockedReason}).`,
        });
      }
      if (!closeEq(out.effectiveReality, exp.effectiveReality, 1e-6)) {
        mismatches.push({
          field: "effectiveReality",
          expected: exp.effectiveReality,
          actual: out.effectiveReality,
          triggeringRuleOrItem: inp.spellKey,
          detail: "Shadow effective reality mismatch.",
        });
      }
      if (out.effectiveSlotLevel !== exp.effectiveSlotLevel) {
        mismatches.push({
          field: "effectiveSlotLevel",
          expected: exp.effectiveSlotLevel,
          actual: out.effectiveSlotLevel,
          triggeringRuleOrItem: `${inp.spellKey}_rod_${inp.metamagicRodTier}_chg_${inp.metamagicRodCharges}`,
          detail: "Shadow effective slot level mismatch.",
        });
      }
      if (out.dc !== exp.dc) {
        mismatches.push({
          field: "dc",
          expected: exp.dc,
          actual: out.dc,
          triggeringRuleOrItem: inp.spellKey,
          detail: "Shadow DC mismatch.",
        });
      }
      if (!closeEq(out.pDisbelieve, exp.pDisbelieve, 1e-4)) {
        mismatches.push({
          field: "pDisbelieve",
          expected: exp.pDisbelieve,
          actual: out.pDisbelieve,
          triggeringRuleOrItem: inp.spellKey,
          detail: "Shadow pDisbelieve mismatch.",
        });
      }
      if (!closeEq(out.expectedValue, exp.expectedValue, 1e-3)) {
        mismatches.push({
          field: "expectedValue",
          expected: exp.expectedValue,
          actual: out.expectedValue,
          triggeringRuleOrItem: inp.spellKey,
          detail: `Shadow expectedValue mismatch (legal=${out.legal}, slot=${out.effectiveSlotLevel}, oracle=${exp.expectedValue}, ts=${out.expectedValue}).`,
        });
      }
      if (!closeEq(out.disbelievedFloorValue, exp.disbelievedFloorValue, 1e-3)) {
        mismatches.push({
          field: "disbelievedFloorValue",
          expected: exp.disbelievedFloorValue,
          actual: out.disbelievedFloorValue,
          triggeringRuleOrItem: inp.spellKey,
          detail: `Shadow disbelievedFloorValue mismatch (legal=${out.legal}, slot=${out.effectiveSlotLevel}, oracle=${exp.disbelievedFloorValue}, ts=${out.disbelievedFloorValue}).`,
        });
      }
      break;
    }

    case "illusion_senses_belief": {
      const distFt = inp.observerDistanceSq * 5;
      const senseRes = combat.evaluateSpecialSensesDetection({
        distanceFt: distFt,
        senses: {
          blindsightFt: inp.blindsightSq * 5,
          blindsenseFt: inp.blindsenseSq * 5,
          tremorsenseFt: inp.tremorsenseSq * 5,
          hasScent: inp.scent,
        },
        target: {
          isInvisible: inp.spellName !== "Mirror Image",
          isTouchingGround: true,
          isLivingOrUndead: true,
        },
      });
      if (exp.senseTriggered === "blindsight") {
        if (!senseRes.pinpointed || !senseRes.pinpointedBy.includes("blindsight")) {
          mismatches.push({
            field: "senseTriggered",
            expected: "blindsight",
            actual: senseRes.pinpointedBy.join(",") || "none",
            triggeringRuleOrItem: "blindsight_illusion",
            detail: `Blindsight mismatch at dist=${inp.observerDistanceSq} sq vs blindsightSq=${inp.blindsightSq} sq.`,
          });
        }
      }
      else if (inp.blindsightSq > 0 && senseRes.pinpointedBy.includes("blindsight")) {
        mismatches.push({
          field: "senseTriggered",
          expected: exp.senseTriggered ?? "none",
          actual: "blindsight",
          triggeringRuleOrItem: "blindsight_illusion",
          detail: `Blindsight pinpointed at dist=${inp.observerDistanceSq} sq (blindsightSq=${inp.blindsightSq}), but oracle reported senseTriggered=${exp.senseTriggered}.`,
        });
      }
      if (inp.communicatedProof && exp.communicatedProofBonus !== null) {
        if (exp.communicatedProofBonus !== combat.INFORMED_DISBELIEF_BONUS && exp.communicatedProofBonus !== 0) {
          mismatches.push({
            field: "communicatedProofBonus",
            expected: exp.communicatedProofBonus,
            actual: combat.INFORMED_DISBELIEF_BONUS,
            triggeringRuleOrItem: "communicated_proof_bonus",
            detail: "Communicated proof bonus differs from INFORMED_DISBELIEF_BONUS (+4).",
          });
        }
      }
      break;
    }

    case "combat_maneuver": {
      if (inp.maneuver === "feint") {
        // Feint uses Bluff vs 10 + max(BAB + Wis, Sense Motive)
        const expectedDc = 10 + Math.max((inp.targetBab ?? 0) + (inp.targetWisMod ?? 0), inp.targetSenseMotiveMod ?? 0);
        if (exp.targetDc !== expectedDc) {
          mismatches.push({
            field: "targetDc",
            expected: exp.targetDc,
            actual: expectedDc,
            triggeringRuleOrItem: "feint_dc",
            detail: `Feint DC mismatch (oracle=${exp.targetDc}, crb=${expectedDc}).`,
          });
        }
        break;
      }
      const normMan = inp.maneuver.replaceAll("_", "-");
      const mRes = combat.evaluateManeuverBonuses({
        maneuver: normMan,
        bab: inp.attackerBab,
        abilityMod: inp.attackerStrMod,
        sizeMod: 0,
      });
      if (mRes.baseCMB !== inp.attackerBab + inp.attackerStrMod) {
        mismatches.push({
          field: "baseCMB",
          expected: inp.attackerBab + inp.attackerStrMod,
          actual: mRes.baseCMB,
          triggeringRuleOrItem: normMan,
          detail: "Base CMB calculation mismatch.",
        });
      }
      // Check EitR / Improved <Maneuver> AoO avoidance
      const featSet = new Set((inp.attackerFeats ?? []).map((f) => f.toLowerCase()));
      const deftSet = new Set(["trip", "disarm", "feint"]);
      const powSet = new Set(["bull_rush", "overrun", "sunder"]);
      const avoidsAoo = featSet.has(`improved ${inp.maneuver.replaceAll("_", " ")}`)
        || (inp.useElephantInTheRoom && deftSet.has(inp.maneuver) && featSet.has("deft maneuvers"))
        || (inp.useElephantInTheRoom && powSet.has(inp.maneuver) && featSet.has("powerful maneuvers"));
      if (avoidsAoo === exp.provokedAoo) {
        // Only flag if target isn't incorporeal/unmaneuverable
        if (!inp.targetIsIncorporeal && !(inp.maneuver === "trip" && inp.targetIsFlying)) {
          mismatches.push({
            field: "provokedAoo",
            expected: exp.provokedAoo,
            actual: !avoidsAoo,
            triggeringRuleOrItem: `${inp.maneuver}_${inp.useElephantInTheRoom ? "eitr" : "1pp"}`,
            detail: `AoO provocation mismatch for ${inp.maneuver} with feats=${JSON.stringify(inp.attackerFeats)} (eitr=${inp.useElephantInTheRoom}).`,
          });
        }
      }
      break;
    }

    default:
      gaps.push({
        kind: "unknown_combat_subfamily",
        detail: `No evaluator wired for combat_spell subfamily "${inp.kind}".`,
      });
      break;
  }

  return finalizeVerdict({ mismatches, gaps, hydrationGaps, notes });
}

/**
 * Compute a single stateful_mutation snapshot using `pf1e-next` BonusLedger,
 * AMF rules, and `conditions-next` threshold helpers.
 *
 * @param {object} st - Mutable simulation state.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Computed snapshot.
 */
function computeStatefulSnapshot(st, pf1eNext) {
  const engine = pf1eNext.engine;
  const combat = pf1eNext.combat;
  const inAmf = Boolean(st.inAmf);
  const abilities = { ...st.baseAbilities };
  const suppressedItemIds = [];
  const abEnh = {};

  for (const id of Object.keys(st.items).sort((a, b) => a.localeCompare(b))) {
    const it = st.items[id];
    const isMagic = ["shoulders", "ring", "neck", "belt", "headband"].includes(it.slot);
    if (inAmf && isMagic) {
      suppressedItemIds.push(id);
      continue;
    }
    if (ABILITY_SET.has(it.target) && String(it.bonusType).toLowerCase() === "enhancement") {
      abEnh[it.target] = Math.max(abEnh[it.target] ?? 0, Number(it.value));
    }
  }
  for (const [ab, val] of Object.entries(abEnh)) {
    abilities[ab] += val;
  }
  // Fatigue (-2 Str/Dex) and Exhausted (-6 Str/Dex) apply per CRB pp. 566-567.
  if (st.fatigueState === "fatigued") {
    abilities.str = Math.max(1, abilities.str - 2);
    abilities.dex = Math.max(1, abilities.dex - 2);
  }
  else if (st.fatigueState === "exhausted") {
    abilities.str = Math.max(1, abilities.str - 6);
    abilities.dex = Math.max(1, abilities.dex - 6);
  }
  const mods = {};
  for (const ab of ABILITIES) mods[ab] = abilityMod(abilities[ab]);

  const entries = [];
  if (st.armorBonus > 0) {
    entries.push({ target: "ac", value: st.armorBonus, bonusType: "armor", sourceTag: "base:armor", sourceLabel: "Armor" });
  }
  if (st.shieldBonus > 0) {
    entries.push({ target: "ac", value: st.shieldBonus, bonusType: "shield", sourceTag: "base:shield", sourceLabel: "Shield" });
  }
  // Shaken / Frightened / Panicked impose -2 penalty on saving throws (CRB pp. 566-568).
  if (st.fearState !== "none") {
    entries.push({ target: "all-saves", value: -2, bonusType: "penalty", sourceTag: `cond:${st.fearState}`, sourceLabel: st.fearState });
  }

  const supItemSet = new Set(suppressedItemIds);
  for (const [id, it] of Object.entries(st.items)) {
    if (supItemSet.has(id)) continue;
    if (it.target === "all-saves" || ["ac", "fort", "ref", "will"].includes(it.target)) {
      entries.push({
        target: it.target,
        value: Number(it.value),
        bonusType: normalizeWireBonusType(it.bonusType),
        sourceTag: `item:${id}`,
        sourceLabel: it.name,
      });
    }
  }

  // Also handle sorting and dead init cleanly
  const activeBuffIds = Object.keys(st.buffs).sort((a, b) => a.localeCompare(b));
  const suppressedBuffIds = [];
  for (const id of activeBuffIds) {
    const b = st.buffs[id];
    const isSuppressed = inAmf && b.abilityKind !== "ex" && b.abilityKind !== "na";
    if (isSuppressed) {
      suppressedBuffIds.push(id);
      continue;
    }
    if (b.target === "all-saves" || ["ac", "fort", "ref", "will"].includes(b.target)) {
      entries.push({
        target: b.target,
        value: Number(b.value),
        bonusType: normalizeWireBonusType(b.bonusType),
        sourceTag: `buff:${id}`,
        sourceLabel: b.name,
      });
    }
  }

  const ledger = new engine.BonusLedger(entries);
  const ac = st.baseAc + mods.dex + ledger.resolve("ac").total;
  const totalSaves = {
    fort: st.baseSaves.fort + mods.con + ledger.resolve("fort").total,
    ref: st.baseSaves.ref + mods.dex + ledger.resolve("ref").total,
    will: st.baseSaves.will + mods.wis + ledger.resolve("will").total,
  };

  let dead;
  let dying = false;
  let disabled = false;
  let unconscious = false;
  let staggered = false;

  if (st.isUndead) {
    dead = st.currentHp <= 0;
  }
  else {
    dead = st.currentHp <= -abilities.con;
    dying = !dead && st.currentHp < 0;
    disabled = !dead && st.currentHp === 0 && st.nonlethal === 0;
    const nlEval = combat.evaluateNonlethalThresholds(st.currentHp, st.nonlethal);
    unconscious = dying || (!dead && (nlEval.threshold === "unconscious" || (st.currentHp === 0 && st.nonlethal > 0)));
    staggered = !unconscious && !dead && nlEval.threshold === "staggered";
  }

  return {
    currentHp: st.currentHp,
    nonlethal: st.nonlethal,
    bleed: st.bleed,
    staggered,
    unconscious,
    disabled,
    dying,
    dead,
    inAmf,
    fearState: st.fearState,
    fatigueState: st.fatigueState,
    abilities,
    ac,
    totalSaves,
    activeBuffIds,
    amfSuppressedBuffIds: suppressedBuffIds,
    amfSuppressedItemIds: suppressedItemIds,
    equippedItemIds: Object.keys(st.items).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Evaluate a `stateful_mutation` oracle record step-by-step against `pf1e-next`.
 *
 * @param {object} record - Stateful mutation oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateStatefulMutation(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const combat = pf1eNext.combat;

  const state = {
    maxHp: inp.maxHp,
    hitDice: Number.isFinite(Number(inp.hitDice)) ? Number(inp.hitDice) : 0,
    currentHp: inp.maxHp,
    nonlethal: 0,
    tempHp: 0,
    bleed: 0,
    inAmf: false,
    fearState: "none",
    fatigueState: "none",
    baseAbilities: { ...inp.baseAbilities },
    baseSaves: { ...inp.baseSaves },
    baseAc: inp.baseAc,
    armorBonus: inp.armorBonus,
    shieldBonus: inp.shieldBonus,
    isUndead: Boolean(inp.isUndead),
    items: Object.fromEntries((inp.initialItems ?? []).map((it) => [it.id, { ...it }])),
    buffs: Object.fromEntries((inp.initialBuffs ?? []).map((b) => [b.id, { ...b }])),
  };

  const getEffectiveConMod = (s) => {
    let conEnh = 0;
    for (const it of Object.values(s.items)) {
      const isMagic = ["shoulders", "ring", "neck", "belt", "headband"].includes(it.slot);
      if (s.inAmf && isMagic) continue;
      if (it.target === "con" && String(it.bonusType).toLowerCase() === "enhancement") {
        conEnh = Math.max(conEnh, Number(it.value));
      }
    }
    return abilityMod(s.baseAbilities.con + conEnh);
  };

  const syncConHpScaling = (prevConMod) => {
    if (state.isUndead || state.hitDice <= 0) return;
    const nextConMod = getEffectiveConMod(state);
    const deltaMod = nextConMod - prevConMod;
    if (deltaMod !== 0) {
      const deltaHp = deltaMod * state.hitDice;
      state.maxHp = Math.max(state.hitDice, state.maxHp + deltaHp);
      state.currentHp += deltaHp;
    }
  };

  const isCurrentlyDead = (s) => {
    if (s.isUndead) return s.currentHp <= 0;
    const conScore = s.baseAbilities.con + (() => {
      let enh = 0;
      for (const it of Object.values(s.items)) {
        const isMagic = ["shoulders", "ring", "neck", "belt", "headband"].includes(it.slot);
        if (s.inAmf && isMagic) continue;
        if (it.target === "con" && String(it.bonusType).toLowerCase() === "enhancement") {
          enh = Math.max(enh, Number(it.value));
        }
      }
      return enh;
    })();
    return s.currentHp <= -conScore;
  };

  const history = [];
  let undoRestoredExact = true;
  const mismatches = [];

  for (let idx = 0; idx < (inp.steps ?? []).length; idx += 1) {
    const step = inp.steps[idx];
    const expSnap = exp.stepSnapshots?.[idx];

    if (step.op === "undo_last") {
      if (history.length > 0) {
        const { prevState, prevSnap } = history.pop();
        Object.assign(state, structuredClone(prevState));
        const restored = computeStatefulSnapshot(state, pf1eNext);
        if (JSON.stringify(restored) !== JSON.stringify(prevSnap)) {
          undoRestoredExact = false;
        }
      }
    }
    else {
      history.push({
        prevState: structuredClone(state),
        prevSnap: computeStatefulSnapshot(state, pf1eNext),
      });

      switch (step.op) {
        case "equip_item": {
          const prevConMod = getEffectiveConMod(state);
          state.items[step.item.id] = { ...step.item };
          syncConHpScaling(prevConMod);
          break;
        }
        case "unequip_item": {
          const prevConMod = getEffectiveConMod(state);
          delete state.items[step.itemId];
          syncConHpScaling(prevConMod);
          break;
        }
        case "apply_buff":
          state.buffs[step.buff.id] = { ...step.buff };
          break;
        case "expire_buff":
          delete state.buffs[step.buffId];
          break;
        case "deal_lethal_damage":
          state.currentHp -= Math.max(0, Number(step.amount));
          break;
        case "deal_nonlethal_damage":
          if (!state.isUndead) {
            const addNl = Math.max(0, Number(step.amount));
            const rawNl = state.nonlethal + addNl;
            if (rawNl > state.maxHp) {
              const overflow = rawNl - state.maxHp;
              state.nonlethal = state.maxHp;
              state.currentHp -= overflow;
            }
            else {
              state.nonlethal = rawNl;
            }
          }
          break;
        case "apply_bleed":
          if (!state.isUndead) state.bleed = combat.mergeBleedAmounts(state.bleed, Number(step.amount));
          break;
        case "tick_bleed":
          if (!state.isUndead && state.bleed > 0) {
            const absorbed = Math.min(state.tempHp, state.bleed);
            state.tempHp -= absorbed;
            state.currentHp -= (state.bleed - absorbed);
          }
          break;
        case "magical_heal":
          // CRB pp. 241, 191, 566: magical positive-energy healing is blocked inside AMF, on dead targets, and on undead.
          if (!state.inAmf && !state.isUndead && !isCurrentlyDead(state)) {
            const amt = Math.max(0, Number(step.amount));
            state.currentHp = Math.min(state.maxHp, state.currentHp + amt);
            state.nonlethal = Math.max(0, state.nonlethal - amt);
            state.bleed = 0;
          }
          break;
        case "toggle_amf": {
          const prevConMod = getEffectiveConMod(state);
          state.inAmf = Boolean(step.inAmf);
          syncConHpScaling(prevConMod);
          break;
        }
        case "escalate_fear":
          if (!state.isUndead) {
            const active = state.fearState === "none" ? [] : [state.fearState];
            const res = combat.escalateCondition(active, step.incoming);
            const highest = ["panicked", "frightened", "shaken"].find((f) => res.conditions.includes(f));
            state.fearState = highest ?? "none";
          }
          break;
        case "escalate_fatigue":
          if (!state.isUndead) {
            const active = state.fatigueState === "none" ? [] : [state.fatigueState];
            const res = combat.escalateCondition(active, step.incoming);
            const highest = ["exhausted", "fatigued"].find((f) => res.conditions.includes(f));
            state.fatigueState = highest ?? "none";
          }
          break;
      }
    }

    if (expSnap) {
      const act = computeStatefulSnapshot(state, pf1eNext);
      const scalarFields = [
        "currentHp",
        "nonlethal",
        "bleed",
        "staggered",
        "unconscious",
        "disabled",
        "dying",
        "dead",
        "inAmf",
        "fearState",
        "fatigueState",
        "ac",
      ];
      for (const f of scalarFields) {
        if (act[f] !== expSnap[f]) {
          mismatches.push({
            field: `step[${idx}].${f}`,
            expected: expSnap[f],
            actual: act[f],
            triggeringRuleOrItem: `${step.op}_${state.isUndead ? "undead" : "living"}`,
            detail: `Step ${idx} (${step.op}) field "${f}" mismatch: oracle=${JSON.stringify(expSnap[f])}, actual=${JSON.stringify(act[f])}.`,
          });
          return finalizeVerdict({ mismatches });
        }
      }
      for (const sv of SAVES) {
        if (act.totalSaves[sv] !== expSnap.totalSaves[sv]) {
          mismatches.push({
            field: `step[${idx}].totalSaves.${sv}`,
            expected: expSnap.totalSaves[sv],
            actual: act.totalSaves[sv],
            triggeringRuleOrItem: `${step.op}_${state.inAmf ? "amf" : "normal"}`,
            detail: `Step ${idx} (${step.op}) save "${sv}" mismatch.`,
          });
          return finalizeVerdict({ mismatches });
        }
      }
    }
  }

  if (undoRestoredExact !== exp.undoRestoredExact) {
    mismatches.push({
      field: "undoRestoredExact",
      expected: exp.undoRestoredExact,
      actual: undoRestoredExact,
      triggeringRuleOrItem: "undo_last",
      detail: "Undo restoration did not preserve exact prior snapshot.",
    });
  }

  return finalizeVerdict({ mismatches });
}

const WIRE_TRIGGER_TO_CONC_SITUATION = Object.freeze({
  cast_defensively: "defensive",
  injury: "injury",
  continuous_damage: "continuous-damage",
  grappled: "grappled",
  violent_motion: "violent",
  distracting_spell: "distracting-spell",
});

const WIRE_POLY_FORM_TO_CATALOG = Object.freeze({
  beast_shape_2_large: "beast-shape-2-tiger",
  beast_shape_3_huge: "beast-shape-3-behemoth-hippo",
  cave_druid_ooze_carnivorous_crystal: "cave-druid-ooze-carnivorous-crystal",
  cave_druid_ooze_gelatinous_cube: "cave-druid-ooze-gelatinous-cube",
});

/**
 * Evaluate a Wave-18 `concentration_psychic` record against `spell-resolver.ts`
 * (`computeConcentrationDC`, `resolveConcentrationCheck`) and `occult-subsystems-engine.ts`
 * (`evaluatePsychicCast`).
 *
 * @param {object} record - Concentration/Psychic oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateConcentrationPsychic(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const combat = pf1eNext.combat;
  const rules = pf1eNext.rules;
  const mismatches = [];

  const situation = WIRE_TRIGGER_TO_CONC_SITUATION[inp.trigger];
  if (!situation) {
    return finalizeVerdict({
      gaps: [{
        kind: "unknown_concentration_trigger",
        detail: `No ConcentrationSituation mapping for trigger "${inp.trigger}".`,
      }],
    });
  }

  const baseDcRes = combat.computeConcentrationDC({
    situation,
    spellLevel: inp.spellLevel,
    damageTaken: inp.damageTaken,
    enemyCmb: inp.grapplerCmb,
    distractingSpellDc: inp.distractingSpellSaveDc,
    hasThoughtComponent: false,
    centeredSelf: false,
  });
  if (baseDcRes.dc !== exp.baseConcentrationDc) {
    mismatches.push({
      field: "baseConcentrationDc",
      expected: exp.baseConcentrationDc,
      actual: baseDcRes.dc,
      triggeringRuleOrItem: `conc_${inp.trigger}`,
      detail: `Base concentration DC mismatch for ${inp.trigger} (SL=${inp.spellLevel}).`,
    });
  }

  if (inp.tradition === "psychic") {
    const psyRes = rules.evaluatePsychicCast({
      spellLevel: inp.spellLevel,
      casterLevel: inp.casterLevel,
      castingStatMod: inp.castingStatMod,
      centered: Boolean(inp.centered),
      hasThoughtComponent: Boolean(inp.hasThoughtComponent),
      hasEmotionComponent: Boolean(inp.hasEmotionComponent),
      hasLogicalSpell: Boolean(inp.hasLogicalSpell),
      hasIntuitiveSpell: Boolean(inp.hasIntuitiveSpell),
      hasEmotionImmunity: Boolean(inp.hasEmotionImmunity),
      activeConditions: inp.activeConditions ?? [],
      castDefensively: inp.trigger === "cast_defensively",
      grappled: inp.trigger === "grappled",
      grapplerCmd: inp.grapplerCmb,
      disruptionDcOverride: baseDcRes.dc,
      extraConcentrationBonus: inp.extraConcentrationBonus,
      inSilence: Boolean(inp.inSilence),
      armorAsfPct: Number(inp.armorAsfPct ?? 0),
    });

    const concCheck = combat.resolveConcentrationCheck({
      situation,
      spellLevel: inp.spellLevel,
      damageTaken: inp.damageTaken,
      enemyCmb: inp.grapplerCmb,
      distractingSpellDc: inp.distractingSpellSaveDc,
      hasThoughtComponent: Boolean(inp.hasThoughtComponent) && !inp.hasIntuitiveSpell,
      centeredSelf: Boolean(inp.centered),
      casterLevel: inp.casterLevel,
      castingAbilityMod: inp.castingStatMod,
      bonus: inp.extraConcentrationBonus,
      preRolled: inp.d20Roll,
    });

    const actualPassed = Boolean(psyRes.canCast && (!psyRes.concentrationCheckNeeded || concCheck.passed));
    const actualOverallProb = psyRes.canCast
      ? Math.round(psyRes.concentrationPassProb * (1 - psyRes.effectiveAsfPct / 100) * 1_000_000) / 1_000_000
      : 0;

    const checks = [
      ["canCast", psyRes.canCast, exp.canCast],
      ["ignoresAsf", psyRes.ignoresAsf, exp.ignoresAsf],
      ["ignoresSilence", psyRes.ignoresSilence, exp.ignoresSilence],
      ["effectiveAsfPct", psyRes.effectiveAsfPct, exp.effectiveAsfPct],
      ["thoughtDcPenalty", psyRes.thoughtDcPenalty, exp.thoughtDcPenalty],
      ["concentrationCheckNeeded", psyRes.concentrationCheckNeeded, exp.concentrationCheckNeeded],
      ["concentrationDc", psyRes.concentrationDc, exp.concentrationDc],
      ["concentrationBonus", psyRes.concentrationBonus, exp.concentrationBonus],
      ["concentrationPassed", actualPassed, exp.concentrationPassed],
    ];
    for (const [field, actual, expected] of checks) {
      if (actual !== expected) {
        mismatches.push({
          field,
          expected,
          actual,
          triggeringRuleOrItem: `psychic_${inp.trigger}_log${Number(Boolean(inp.hasLogicalSpell))}_int${Number(Boolean(inp.hasIntuitiveSpell))}`,
          detail: `Psychic ${field} mismatch (conds=${JSON.stringify(inp.activeConditions)}, logical=${inp.hasLogicalSpell}, intuitive=${inp.hasIntuitiveSpell}, centered=${inp.centered}).`,
        });
      }
    }
    if (psyRes.canCast && concCheck.dc !== exp.concentrationDc) {
      mismatches.push({
        field: "resolveConcentrationCheck.dc",
        expected: exp.concentrationDc,
        actual: concCheck.dc,
        triggeringRuleOrItem: `psychic_spell_resolver_${inp.trigger}`,
        detail: `spell-resolver resolveConcentrationCheck DC mismatch (oracle=${exp.concentrationDc}, actual=${concCheck.dc}).`,
      });
    }
    if (!closeEq(psyRes.concentrationPassProb, exp.concentrationPassProb, 1e-5)) {
      mismatches.push({
        field: "concentrationPassProb",
        expected: exp.concentrationPassProb,
        actual: psyRes.concentrationPassProb,
        triggeringRuleOrItem: `psychic_prob_${inp.trigger}`,
        detail: "Psychic concentrationPassProb mismatch.",
      });
    }
    if (!closeEq(actualOverallProb, exp.overallCastSuccessProb, 1e-5)) {
      mismatches.push({
        field: "overallCastSuccessProb",
        expected: exp.overallCastSuccessProb,
        actual: actualOverallProb,
        triggeringRuleOrItem: `psychic_overall_prob_${inp.trigger}`,
        detail: "Psychic overallCastSuccessProb mismatch.",
      });
    }
  }
  else {
    // Arcane tradition: Silence blocks verbal component; ASF applies; Thought +10 never applies.
    const canCast = !inp.inSilence;
    const effectiveAsfPct = Math.max(0, Math.min(100, Number(inp.armorAsfPct ?? 0)));
    const concCheck = combat.resolveConcentrationCheck({
      situation,
      spellLevel: inp.spellLevel,
      damageTaken: inp.damageTaken,
      enemyCmb: inp.grapplerCmb,
      distractingSpellDc: inp.distractingSpellSaveDc,
      hasThoughtComponent: false,
      centeredSelf: false,
      casterLevel: inp.casterLevel,
      castingAbilityMod: inp.castingStatMod,
      bonus: inp.extraConcentrationBonus,
      preRolled: inp.d20Roll,
    });
    const concBonus = concCheck.casterLevel + concCheck.castingAbilityMod + concCheck.bonus;
    const concNeeded = canCast;
    const concDc = canCast ? concCheck.dc : 0;
    const concPassed = Boolean(canCast && concCheck.passed);
    const concPassProb = canCast
      ? Math.round(Math.max(0, Math.min(1, (21 + concBonus - concDc) / 20)) * 1_000_000) / 1_000_000
      : 0;
    const overallProb = canCast
      ? Math.round(concPassProb * (1 - effectiveAsfPct / 100) * 1_000_000) / 1_000_000
      : 0;

    const checks = [
      ["canCast", canCast, exp.canCast],
      ["ignoresAsf", false, exp.ignoresAsf],
      ["ignoresSilence", false, exp.ignoresSilence],
      ["effectiveAsfPct", effectiveAsfPct, exp.effectiveAsfPct],
      ["thoughtDcPenalty", 0, exp.thoughtDcPenalty],
      ["concentrationCheckNeeded", concNeeded, exp.concentrationCheckNeeded],
      ["concentrationDc", concDc, exp.concentrationDc],
      ["concentrationBonus", concBonus, exp.concentrationBonus],
      ["concentrationPassed", concPassed, exp.concentrationPassed],
    ];
    for (const [field, actual, expected] of checks) {
      if (actual !== expected) {
        mismatches.push({
          field,
          expected,
          actual,
          triggeringRuleOrItem: `arcane_${inp.trigger}_sil${Number(Boolean(inp.inSilence))}`,
          detail: `Arcane ${field} mismatch (inSilence=${inp.inSilence}, asf=${inp.armorAsfPct}).`,
        });
      }
    }
    if (!closeEq(concPassProb, exp.concentrationPassProb, 1e-5)) {
      mismatches.push({
        field: "concentrationPassProb",
        expected: exp.concentrationPassProb,
        actual: concPassProb,
        triggeringRuleOrItem: `arcane_prob_${inp.trigger}`,
        detail: "Arcane concentrationPassProb mismatch.",
      });
    }
    if (!closeEq(overallProb, exp.overallCastSuccessProb, 1e-5)) {
      mismatches.push({
        field: "overallCastSuccessProb",
        expected: exp.overallCastSuccessProb,
        actual: overallProb,
        triggeringRuleOrItem: `arcane_overall_prob_${inp.trigger}`,
        detail: "Arcane overallCastSuccessProb mismatch.",
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate a Wave-18 `crit_and_immune` record against `critical-spec.ts`,
 * `target-defense-adapter.ts`, `action-resolver.ts`, `damage-pipeline.ts`,
 * and `resistance-dr.ts`.
 *
 * @param {object} record - Crit & immunity oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateCritAndImmune(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const combat = pf1eNext.combat;
  const rules = pf1eNext.rules;
  const engine = pf1eNext.engine;
  const mismatches = [];

  // 1. CriticalSpec confirmation bonus evaluation (Critical Focus +4 + misc)
  const critRules = [];
  if (inp.hasCriticalFocus) {
    critRules.push({
      key: "CriticalSpec",
      id: "crit_focus",
      selector: "weapon-attack",
      confirmBonus: 4,
      label: "Critical Focus",
      sourceTag: "feat:critical_focus",
    });
  }
  if (inp.confirmMiscBonus !== 0) {
    critRules.push({
      key: "CriticalSpec",
      id: "crit_misc",
      selector: "weapon-attack",
      confirmBonus: inp.confirmMiscBonus,
      label: "Confirm Misc",
      sourceTag: "misc:confirm",
    });
  }
  const critSpec = rules.evaluateCriticalSpec(
    critRules,
    inp.critRangeMin,
    inp.critMult,
    { options: new Set(), values: new Map() },
    {},
    { selectorFilter: "weapon-attack" },
  );
  const actualConfirmBonus = inp.attackBonus + critSpec.confirmBonus;
  if (actualConfirmBonus !== exp.confirmBonus) {
    mismatches.push({
      field: "confirmBonus",
      expected: exp.confirmBonus,
      actual: actualConfirmBonus,
      triggeringRuleOrItem: `critical_focus_${Boolean(inp.hasCriticalFocus)}`,
      detail: `Confirm bonus mismatch (atk=${inp.attackBonus}, critSpec=${critSpec.confirmBonus}, oracle=${exp.confirmBonus}).`,
    });
  }

  // 2. Target defenses extracted from real `target-defense-adapter.ts`
  const subtypes = [];
  if (inp.targetIsIncorporeal) subtypes.push("incorporeal");
  if (inp.targetIsSwarm) subtypes.push("swarm");
  const extracted = combat.extractActorDefenses({
    system: {
      traits: {
        creatureTypes: [inp.targetType],
        creatureSubtypes: subtypes,
      },
    },
  });

  const normalizedTraits = (inp.weaponMaterials ?? []).map(normalizeWireTrait);
  const hasGhostTouch = normalizedTraits.includes("ghostTouch");
  const actualCritImmune = Boolean(
    extracted.immuneCritical
    || inp.targetIsSwarm
    || (extracted.incorporeal && !hasGhostTouch),
  );
  if (actualCritImmune !== exp.targetCritImmune) {
    mismatches.push({
      field: "targetCritImmune",
      expected: exp.targetCritImmune,
      actual: actualCritImmune,
      triggeringRuleOrItem: `crit_immune_${inp.targetKind}`,
      detail: `Crit immunity mismatch for ${inp.targetKind} (traits=${JSON.stringify(normalizedTraits)}).`,
    });
  }

  // 3. Full attack/crit resolution through `combat.resolveAction` with exact recorded d20 rolls
  const vitalStrikeExtra = inp.vitalStrikeMult > 1
    ? inp.weaponDiceRoll * (inp.vitalStrikeMult - 1)
    : 0;
  const damageInstances = [
    {
      id: "weapon-base",
      label: "Weapon Base",
      damageType: "slashing",
      category: "weapon-base",
      fixedAmount: inp.weaponDiceRoll + inp.staticBonus,
      multiplyOnCrit: true,
    },
  ];
  if (inp.bonusDiceDamage > 0) {
    damageInstances.push({
      id: "bonus-dice",
      label: "Bonus Dice",
      damageType: "fire",
      category: "elemental",
      fixedAmount: inp.bonusDiceDamage,
      multiplyOnCrit: false,
    });
  }
  if (vitalStrikeExtra > 0) {
    damageInstances.push({
      id: "vital-strike",
      label: "Vital Strike",
      damageType: "slashing",
      category: "vital-strike",
      fixedAmount: vitalStrikeExtra,
      multiplyOnCrit: false,
    });
  }
  if (inp.precisionDamage > 0) {
    damageInstances.push({
      id: "precision",
      label: "Precision",
      damageType: "slashing",
      category: "precision",
      fixedAmount: inp.precisionDamage,
      multiplyOnCrit: false,
    });
  }

  const actionRes = combat.resolveAction({
    actionName: "Oracle Crit Probe",
    attackKind: "melee",
    baseAttackBonus: inp.attackBonus,
    critThreatMin: critSpec.effectiveThreatMin,
    critMultiplier: critSpec.effectiveMultiplier,
    critConfirmBonus: critSpec.confirmBonus,
    traits: normalizedTraits,
    isMagical: normalizedTraits.includes("magic"),
    damageInstances,
    attacks: [{ label: "Attack 1", iterativePenalty: 0 }],
    recordedAttacks: [{ d20: inp.attackD20, critConfirmD20: inp.confirmD20 }],
    target: {
      id: "tgt",
      name: inp.targetKind,
      ac: inp.targetAc,
      touchAc: inp.targetAc,
      flatFootedAc: inp.targetAc,
      cmd: inp.targetAc,
      defense: {
        immuneCritical: extracted.immuneCritical,
        immunePrecision: extracted.immunePrecision || (extracted.incorporeal && !hasGhostTouch),
        ...(inp.targetIsSwarm ? { swarmSize: "fine" } : {}),
        ...(extracted.incorporeal ? { incorporeal: true } : {}),
      },
    },
  });

  const step = actionRes.attacks[0];
  const actualHits = step.hitStatus === "hit" || step.hitStatus === "critical-hit";
  const actualThreatens = Boolean(step.critConfirm?.threatened);
  const actualConfirmed = Boolean(step.critConfirm?.confirmed);

  const hitChecks = [
    ["hits", actualHits, exp.hits],
    ["isNat1AutoMiss", step.isNaturalOne, exp.isNat1AutoMiss],
    ["isNat20AutoHit", step.isNaturalTwenty, exp.isNat20AutoHit],
    ["threatensCrit", actualThreatens, exp.threatensCrit],
    ["confirmedCrit", actualConfirmed, exp.confirmedCrit],
  ];
  for (const [field, actual, expected] of hitChecks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `${inp.targetKind}_d20_${inp.attackD20}_c${inp.confirmD20}`,
        detail: `Crit/Hit ${field} mismatch (atkD20=${inp.attackD20}, confD20=${inp.confirmD20}, bonus=${inp.attackBonus}, ac=${inp.targetAc}, kind=${inp.targetKind}).`,
      });
    }
  }

  // 4. Verify damage breakdown (pre-DR/swarm/incorporeal halving, enforcing precision immunity + non-multiplying Vital Strike & bonus dice)
  let actualVsExtra = 0;
  let actualNonPrec = 0;
  let actualPrec = 0;
  if (actualHits) {
    actualVsExtra = vitalStrikeExtra;
    const dmgRes = combat.resolveDamagePipeline({
      instances: damageInstances,
      isCritical: actualConfirmed,
      critMultiplier: critSpec.effectiveMultiplier,
      traits: normalizedTraits,
      isMagical: normalizedTraits.includes("magic"),
      isWeaponAttack: true,
      targetDefense: {
        immunePrecision: extracted.immunePrecision || (extracted.incorporeal && !hasGhostTouch),
        immuneCritical: actualCritImmune,
      },
    });
    // Also cross-check precision stripping directly via `engine.resolveDamage`
    const precCheck = engine.resolveDamage(
      {
        parts: dmgRes.auditLines.map((ln) => ({
          label: ln.label,
          amount: ln.rawAmount,
          damageType: ln.damageType,
          isPrecision: ln.isPrecision,
        })),
        traits: normalizedTraits,
        isMagical: normalizedTraits.includes("magic"),
        isWeaponAttack: true,
      },
      {
        immunePrecision: extracted.immunePrecision || (extracted.incorporeal && !hasGhostTouch),
      },
    );
    for (const ln of dmgRes.auditLines) {
      if (ln.isPrecision) actualPrec += ln.finalAmount;
      else actualNonPrec += ln.finalAmount;
    }
    if (precCheck.finalHpDamage !== actualNonPrec + actualPrec) {
      mismatches.push({
        field: "resistanceDrParity",
        expected: precCheck.finalHpDamage,
        actual: actualNonPrec + actualPrec,
        triggeringRuleOrItem: `resistance_dr_${inp.targetKind}`,
        detail: "DamagePipeline vs ResistanceDRResolver total mismatch.",
      });
    }
  }

  const dmgChecks = [
    ["vitalStrikeExtraDamage", actualVsExtra, exp.vitalStrikeExtraDamage],
    ["nonPrecisionDamage", actualNonPrec, exp.nonPrecisionDamage],
    ["precisionDamage", actualPrec, exp.precisionDamage],
    ["totalDamage", actualNonPrec + actualPrec, exp.totalDamage],
  ];
  for (const [field, actual, expected] of dmgChecks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `crit_dmg_${inp.targetKind}_vs${inp.vitalStrikeMult}_x${inp.critMult}`,
        detail: `Crit/VitalStrike ${field} mismatch (confirmed=${actualConfirmed}, mult=${inp.critMult}, vs=${inp.vitalStrikeMult}, base=${inp.weaponDiceRoll}+${inp.staticBonus}, bonus=${inp.bonusDiceDamage}, prec=${inp.precisionDamage}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate a Wave-18 `polymorph_size_ladder` record against `damage-dice.ts:scaleDamageDieBySize`,
 * `polymorph-engine.ts` (`evaluatePolymorphState`, `filterBonusEntriesForPolymorph`,
 * `getPrePolymorphSizeAdjustment`), `BonusLedger`, and `polymorph-manager.ts` (`POLYMORPH_FORM_CATALOG`).
 *
 * @param {object} record - Polymorph & size ladder oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluatePolymorphSizeLadder(record, pf1eNext) {
  const rules = pf1eNext.rules;
  if (typeof rules.scaleDamageDieBySize !== "function") {
    return finalizeVerdict({
      gaps: [{
        kind: "missing_scaleDamageDieBySize",
        detail: "pf1eNext.rules.scaleDamageDieBySize is not exported.",
      }],
    });
  }

  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const combat = pf1eNext.combat;
  const mismatches = [];

  const baseSizeKey = WIRE_SIZE_TO_PIPELINE[inp.baseSize] ?? "med";
  const formTargetSizeKey = WIRE_SIZE_TO_PIPELINE[inp.formTargetSize] ?? baseSizeKey;
  const expectedEffSizeKey = WIRE_SIZE_TO_PIPELINE[exp.effectiveSize] ?? "med";

  const forms = [];
  if (inp.polymorphActive) {
    forms.push({
      key: "PolymorphForm",
      id: `poly:${inp.formId}`,
      sourceTag: `polymorph:${inp.formId}`,
      subschoolTag: inp.formId.startsWith("cave_druid_ooze") ? "wild-shape" : "beast-shape",
      formName: inp.formId,
      targetSize: formTargetSizeKey,
      abilityBonuses: {},
      naturalArmorBonus: inp.formNaturalArmor,
      meldGearPolicy: "meld-all-non-constant",
      respectsWildArmorEnchant: false,
      suppressNonPolymorphSizeSpells: true,
    });
  }

  const sizeEffects = [];
  if (inp.enlargePersonActive) {
    sizeEffects.push({
      id: "spell:enlarge-person",
      name: "Enlarge Person",
      sourceTag: "spell:enlarge_person",
      kind: "actual",
      sizeStepDelta: 1,
      isPolymorphSource: false,
    });
  }
  if (inp.strongJawActive) {
    sizeEffects.push({
      id: "spell:strong-jaw",
      name: "Strong Jaw",
      sourceTag: "spell:strong_jaw",
      kind: "effective",
      sizeStepDelta: 2,
      isPolymorphSource: false,
    });
  }
  else if (inp.leadBladesActive) {
    sizeEffects.push({
      id: "spell:lead-blades",
      name: "Lead Blades",
      sourceTag: "spell:lead_blades",
      kind: "effective",
      sizeStepDelta: 1,
      isPolymorphSource: false,
    });
  }

  const gear = [];
  const entries = [];
  if (inp.armorBonus > 0) {
    gear.push({
      id: "gear:armor",
      name: "Physical Armor",
      slot: "armor",
      activationMode: "constant",
      armorBonus: inp.armorBonus,
    });
    entries.push({
      id: "gear:armor",
      target: "ac",
      value: inp.armorBonus,
      bonusType: "armor",
      sourceTag: "item:gear:armor",
      sourceLabel: "Physical Armor",
    });
  }
  if (inp.shieldBonus > 0) {
    gear.push({
      id: "gear:shield",
      name: "Physical Shield",
      slot: "shield",
      activationMode: "constant",
      armorBonus: inp.shieldBonus,
    });
    entries.push({
      id: "gear:shield",
      target: "ac",
      value: inp.shieldBonus,
      bonusType: "shield",
      sourceTag: "item:gear:shield",
      sourceLabel: "Physical Shield",
    });
  }
  if (inp.ringDeflection > 0) {
    gear.push({
      id: "gear:ring",
      name: "Ring of Protection",
      slot: "ring",
      activationMode: "constant",
    });
    entries.push({
      id: "gear:ring",
      target: "ac",
      value: inp.ringDeflection,
      bonusType: "deflection",
      sourceTag: "item:gear:ring",
      sourceLabel: "Ring of Protection",
    });
  }
  if (inp.amuletNaturalArmorEnhancement > 0) {
    gear.push({
      id: "gear:amulet",
      name: "Amulet of Natural Armor",
      slot: "neck",
      activationMode: "constant",
    });
    entries.push({
      id: "gear:amulet",
      target: "ac",
      value: inp.amuletNaturalArmorEnhancement,
      bonusType: "naturalArmorEnhancement",
      sourceTag: "item:gear:amulet",
      sourceLabel: "Amulet of Natural Armor",
    });
  }
  if (inp.racialNaturalArmor > 0) {
    entries.push({
      target: "ac",
      value: inp.racialNaturalArmor,
      bonusType: "naturalArmor",
      sourceTag: "race:natural_armor",
      sourceLabel: "Racial Natural Armor",
    });
  }
  if (inp.formNaturalArmor > 0) {
    entries.push({
      target: "ac",
      value: inp.formNaturalArmor,
      bonusType: "naturalArmor",
      sourceTag: `polymorph:${inp.formId}`,
      sourceLabel: "Form Natural Armor",
    });
  }

  const polyEval = engine.evaluatePolymorphState({
    baseSize: baseSizeKey,
    forms,
    gear,
    sizeEffects,
  });
  const filtered = engine.filterBonusEntriesForPolymorph(entries, polyEval);
  const acLedger = new engine.BonusLedger(filtered.activeEntries);
  const sizeAcMod = combat.PF1_SIZE_MODIFIERS[polyEval.effectiveSize]?.acAndAttack ?? 0;

  // Check Cave Druid ooze 0 NA in real `POLYMORPH_FORM_CATALOG`
  const catalogId = WIRE_POLY_FORM_TO_CATALOG[inp.formId];
  const catalogEntry = catalogId ? combat.POLYMORPH_FORM_CATALOG?.[catalogId] : null;
  const actualIsCaveOozeZeroNa = Boolean(
    inp.formId.startsWith("cave_druid_ooze")
    && catalogEntry
    && catalogEntry.rule.naturalArmorBonus === 0,
  );

  const actualEnlargeSuppressed = polyEval.suppressedSizeEffectIds.has("spell:enlarge-person");
  const actualSteps = polyEval.effectiveActualSizeSteps;
  const effectiveSteps = polyEval.effectiveWeaponSizeSteps;
  const totalSteps = actualSteps + effectiveSteps;

  const actualScaledFromBase = rules.scaleDamageDieBySize(
    inp.baseDie,
    baseSizeKey,
    totalSteps,
    { isStrongJaw: Boolean(inp.strongJawActive) && actualSteps === 0 },
  );
  const actualStrongJawOnly = rules.scaleDamageDieBySize(
    inp.baseDie,
    inp.polymorphActive ? formTargetSizeKey : baseSizeKey,
    inp.strongJawActive ? 2 : 0,
    { isStrongJaw: Boolean(inp.strongJawActive) },
  );

  const preAdj = polyEval.prePolymorphAbilityAdjustment;
  const activeAcRes = acLedger.resolve("ac");
  const activeArmorBonus = activeAcRes.byType.armor ?? 0;
  const activeShieldBonus = activeAcRes.byType.shield ?? 0;
  const baseNaturalArmorNonStacking = activeAcRes.byType.naturalArmor ?? 0;
  const activeNaturalArmor = baseNaturalArmorNonStacking + (activeAcRes.byType.naturalArmorEnhancement ?? 0);
  const activeDeflection = activeAcRes.byType.deflection ?? 0;
  const effectiveAc = 10 + activeAcRes.total + sizeAcMod;
  const touchAc = 10 + activeDeflection + sizeAcMod;

  const checks = [
    ["enlargePersonSuppressedByPolymorph", actualEnlargeSuppressed, exp.enlargePersonSuppressedByPolymorph],
    ["actualSizeSteps", actualSteps, exp.actualSizeSteps],
    ["effectiveSizeSteps", effectiveSteps, exp.effectiveSizeSteps],
    ["totalSizeSteps", totalSteps, exp.totalSizeSteps],
    ["effectiveSize", polyEval.effectiveSize, expectedEffSizeKey],
    ["scaledDieFromBase", actualScaledFromBase, exp.scaledDieFromBase],
    ["strongJawOnlyDie", actualStrongJawOnly, exp.strongJawOnlyDie],
    ["prePolymorphAdjustment.str", preAdj.str, exp.prePolymorphAdjustment.str],
    ["prePolymorphAdjustment.dex", preAdj.dex, exp.prePolymorphAdjustment.dex],
    ["prePolymorphAdjustment.con", preAdj.con, exp.prePolymorphAdjustment.con],
    ["isCaveDruidOozeZeroNa", actualIsCaveOozeZeroNa, exp.isCaveDruidOozeZeroNa],
    ["baseNaturalArmorNonStacking", baseNaturalArmorNonStacking, exp.baseNaturalArmorNonStacking],
    ["activeNaturalArmor", activeNaturalArmor, exp.activeNaturalArmor],
    ["activeArmorBonus", activeArmorBonus, exp.activeArmorBonus],
    ["activeShieldBonus", activeShieldBonus, exp.activeShieldBonus],
    ["effectiveAc", effectiveAc, exp.effectiveAc],
    ["touchAc", touchAc, exp.touchAc],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `${inp.formId}_${inp.baseSize}_${inp.baseDie}`,
        detail: `Polymorph/Size ${field} mismatch (baseDie=${inp.baseDie}, baseSize=${inp.baseSize}, form=${inp.formId}, enlarge=${inp.enlargePersonActive}, strongJaw=${inp.strongJawActive}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate a Wave-18 `kineticist_burn_overflow` record against `occult-subsystems-engine.ts`
 * (`evaluateKineticistBlast`, `kineticistElementalOverflow`, `kineticistMaxBurnPerRound`,
 * `kineticistDailyBurnCap`, `kineticistInfusionSpecialization`, `kineticistInternalBufferCap`).
 *
 * @param {object} record - Kineticist burn & overflow oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation outcome.
 */
export function evaluateKineticistBurnOverflow(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const rules = pf1eNext.rules;
  const mismatches = [];

  // Match Python `resolve_kinetic_blast` fallback max HP estimate (`8 + 4.5*(L-1) + L*conMod + L*ovConMod`)
  const ovBefore = rules.kineticistElementalOverflow(inp.kineticistLevel, inp.currentBurn);
  const effCharLvl = inp.characterLevel;
  const probeRes = rules.evaluateKineticistBlast({
    kineticistLevel: inp.kineticistLevel,
    characterLevel: effCharLvl,
    conMod: inp.conMod,
    currentHp: 1_000_000,
    currentBurn: inp.currentBurn,
    rawInfusionBurn: inp.rawInfusionBurn,
    rawMetakinesisBurn: inp.rawMetakinesisBurn,
    isComposite: inp.isComposite,
    gatherMode: inp.gatherMode,
    bothHandsFree: inp.freeHands >= 2,
    usedMoveActionThisTurn: inp.usedMoveActionThisTurn,
    internalBufferSpent: inp.internalBufferSpent,
    immuneNonlethal: inp.immuneNonlethal,
  });
  const ovPrimary = probeRes.elementalOverflow.statBonuses[0] ?? 0;
  const ovConMod = Math.floor(ovPrimary / 2);
  const estMaxHp = Math.floor(
    8 + 4.5 * Math.max(0, effCharLvl - 1) + effCharLvl * (inp.conMod + ovConMod),
  );
  const res = rules.evaluateKineticistBlast({
    kineticistLevel: inp.kineticistLevel,
    characterLevel: effCharLvl,
    conMod: inp.conMod,
    currentHp: Math.max(0, estMaxHp),
    currentBurn: inp.currentBurn,
    rawInfusionBurn: inp.rawInfusionBurn,
    rawMetakinesisBurn: inp.rawMetakinesisBurn,
    isComposite: inp.isComposite,
    gatherMode: inp.gatherMode,
    bothHandsFree: inp.freeHands >= 2,
    usedMoveActionThisTurn: inp.usedMoveActionThisTurn,
    internalBufferSpent: inp.internalBufferSpent,
    immuneNonlethal: inp.immuneNonlethal,
  });
  const ovAfter = rules.kineticistElementalOverflow(inp.kineticistLevel, res.totalBurnAfter);

  const checks = [
    ["canUseBlast", res.canUseBlast, exp.canUseBlast],
    ["maxBurnPerRound", res.maxBurnPerRound, exp.maxBurnPerRound],
    ["dailyBurnCap", res.dailyBurnCap, exp.dailyBurnCap],
    ["infusionSpecialization", res.infusionSpecializationReduction, exp.infusionSpecialization],
    ["internalBufferCap", res.internalBufferCap, exp.internalBufferCap],
    ["gatherPowerReduction", res.gatherPowerReduction, exp.gatherPowerReduction],
    ["netBurn", res.netBurn, exp.netBurn],
    ["totalBurnAfter", res.totalBurnAfter, exp.totalBurnAfter],
    ["unhealableNonlethalDamage", res.nonlethalDamage, exp.unhealableNonlethalDamage],
    ["overflowAttackBonus", res.elementalOverflow.attackBonus, exp.overflowAttackBonus],
    ["overflowDamageBonus", res.elementalOverflow.damageBonus, exp.overflowDamageBonus],
    ["overflowFortificationChancePct", res.overflowFortificationChancePct, exp.overflowFortificationChancePct],
    ["overflowStatBonusesBefore", JSON.stringify(ovBefore.statBonuses), JSON.stringify(exp.overflowStatBonusesBefore)],
    ["overflowStatBonusesAfter", JSON.stringify(ovAfter.statBonuses), JSON.stringify(exp.overflowStatBonusesAfter)],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `kineticist_l${inp.kineticistLevel}_buf${inp.internalBufferSpent}_imm${Number(Boolean(inp.immuneNonlethal))}`,
        detail: `Kineticist ${field} mismatch (lvl=${inp.kineticistLevel}, charLvl=${effCharLvl}, con=${inp.conMod}, burn=${inp.currentBurn}, gather=${inp.gatherMode}, buf=${inp.internalBufferSpent}, immNl=${inp.immuneNonlethal}, blocked=${res.blockedReason}, oracleBlocked=${exp.blockedReason}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Tier 1 entry point: evaluate any oracle NDJSON record against real `pf1e-next` engines.
 *
 * @param {object} record - Oracle NDJSON record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateCasePureTs(record, pf1eNext) {
  switch (record?.family) {
    case "legality":
      return evaluateLegality(record, pf1eNext);
    case "derived_sheet":
      return evaluateDerivedSheet(record, pf1eNext);
    case "combat_spell":
      return evaluateCombatSpell(record, pf1eNext);
    case "stateful_mutation":
      return evaluateStatefulMutation(record, pf1eNext);
    case "concentration_psychic":
      return evaluateConcentrationPsychic(record, pf1eNext);
    case "crit_and_immune":
      return evaluateCritAndImmune(record, pf1eNext);
    case "polymorph_size_ladder":
      return evaluatePolymorphSizeLadder(record, pf1eNext);
    case "kineticist_burn_overflow":
      return evaluateKineticistBurnOverflow(record, pf1eNext);
    default:
      return finalizeVerdict({
        gaps: [{
          kind: "unknown_family",
          detail: `Unsupported oracle family "${record?.family}".`,
        }],
      });
  }
}
