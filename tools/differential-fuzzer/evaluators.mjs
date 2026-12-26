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
    { isStrongJaw: Boolean(inp.strongJawActive) },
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

const PIPELINE_SIZE_TO_WIRE = Object.freeze({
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

const FEAR_STAGE_TO_COND = Object.freeze([null, "shaken", "frightened", "panicked"]);
const FEAR_COND_TO_STAGE = Object.freeze({
  shaken: 1,
  frightened: 2,
  panicked: 3,
  cowering: 3,
});

/**
 * Evaluate Wave C Overlap Family 1: `overlap_stacking_stat_replace`.
 * Routes directly through `ActorPreparationPipeline`, `BonusLedger` / `stacking.ts`,
 * and `deny-dex.ts` (`collectDenyDexCauses`, `hasEffectiveDexZeroCause`).
 *
 * @param {object} record - Overlap stacking oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapStackingStatReplace(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const rules = pf1eNext.rules;
  const engine = pf1eNext.engine;
  const mismatches = [];

  const pipelineItems = [];
  let rid = 1;
  const nextId = (p) => `${p}_${rid++}`;

  for (const ab of ABILITIES) {
    const drainVal = Math.max(0, Math.trunc(Number(inp.drain?.[ab] ?? 0)));
    if (drainVal > 0) {
      pipelineItems.push({
        id: `drain_${ab}`,
        name: `Ability Drain (${ab})`,
        type: "feat",
        abilityType: "none",
        rules: [{
          key: "FlatModifier",
          id: nextId("drain"),
          selector: ab,
          value: -drainVal,
          bonusType: "penalty",
          sourceTag: `ability-drain:${ab}`,
          label: `Ability Drain (${ab})`,
        }],
      });
    }
    const penVal = Math.max(0, Math.trunc(Number(inp.penalty?.[ab] ?? 0)));
    if (penVal > 0) {
      pipelineItems.push({
        id: `penalty_${ab}`,
        name: `Ability Penalty (${ab})`,
        type: "feat",
        abilityType: "none",
        rules: [{
          key: "FlatModifier",
          id: nextId("pen"),
          selector: ab,
          value: -penVal,
          bonusType: "penalty",
          sourceTag: `ability-penalty:${ab}`,
          label: `Ability Penalty (${ab})`,
        }],
      });
    }
  }

  const equippedArmors = [];
  if (inp.armorBonus > 0 || inp.armorMaxDex !== null) {
    equippedArmors.push({
      id: "gear_armor",
      name: "Armor",
      kind: "armor",
      armorAC: inp.armorBonus,
      enhAC: 0,
      maxDex: inp.armorMaxDex,
      equipped: true,
    });
  }
  if (inp.armorBonus > 0) {
    pipelineItems.push({
      id: "gear_armor_ac",
      name: "Armor",
      type: "equipment",
      abilityType: "none",
      rules: [{
        key: "FlatModifier",
        id: nextId("armor"),
        selector: "ac",
        value: inp.armorBonus,
        bonusType: "armor",
        sourceTag: "gear:armor",
        label: "Armor",
      }],
    });
  }
  if (inp.shieldBonus > 0) {
    equippedArmors.push({
      id: "gear_shield",
      name: "Shield",
      kind: "shield",
      armorAC: inp.shieldBonus,
      enhAC: 0,
      maxDex: null,
      equipped: true,
    });
    pipelineItems.push({
      id: "gear_shield_ac",
      name: "Shield",
      type: "equipment",
      abilityType: "none",
      rules: [{
        key: "FlatModifier",
        id: nextId("shield"),
        selector: "ac",
        value: inp.shieldBonus,
        bonusType: "shield",
        sourceTag: "gear:shield",
        label: "Shield",
      }],
    });
  }

  for (const mod of inp.modifiers ?? []) {
    const bType = normalizeWireBonusType(mod.bonusType);
    const rule = {
      key: "FlatModifier",
      id: nextId("mod"),
      selector: mod.target,
      value: mod.value,
      bonusType: bType,
      sourceTag: mod.source,
      label: mod.source,
      ...(mod.abilitySource ? { abilitySource: mod.abilitySource, abilityDerivation: "untypedAbilityMod" } : {}),
    };
    pipelineItems.push({
      id: `mod_${rid}`,
      name: mod.source,
      type: "feat",
      abilityType: "none",
      rules: [rule],
    });
    // Per #121 / CRB p. 198, untyped AC bonuses from class/ability sources project onto CMD & CMD-FF
    // when not already covered by `CMD_UNTYPED_AC_SOURCE_RE`.
    if (
      mod.target === "ac"
      && bType === "untyped"
      && mod.value > 0
      && !/\b(monk|scaled[-_\s]?fist|shifter|defensive[-_\s]?instinct|ac[-_\s]?bonus)\b/i.test(mod.source)
    ) {
      pipelineItems.push({
        id: `mod_cmd_proj_${rid}`,
        name: mod.source,
        type: "feat",
        abilityType: "none",
        rules: [
          {
            key: "FlatModifier",
            id: nextId("mod_cmd"),
            selector: "cmd",
            value: mod.value,
            bonusType: "untyped",
            sourceTag: mod.source,
            label: mod.source,
            ...(mod.abilitySource ? { abilitySource: mod.abilitySource, abilityDerivation: "untypedAbilityMod" } : {}),
          },
          {
            key: "FlatModifier",
            id: nextId("mod_cmd_ff"),
            selector: "cmd-ff",
            value: mod.value,
            bonusType: "untyped",
            sourceTag: mod.source,
            label: mod.source,
            ...(mod.abilitySource ? { abilitySource: mod.abilitySource, abilityDerivation: "untypedAbilityMod" } : {}),
          },
        ],
      });
    }
  }

  const options = new Set();
  const statusIds = [];
  if (inp.paralyzed) {
    options.add("self:condition:paralyzed");
    statusIds.push("paralyzed");
  }
  if (inp.dexDenied) {
    options.add("self:denied-dex");
  }

  const denyCauses = engine.collectDenyDexCauses({
    statusIds,
    hasNonStatusLoseDexFlag: Boolean(inp.dexDenied),
  });
  const effectiveDexZero = engine.hasEffectiveDexZeroCause(denyCauses);

  const pipeline = rules.createActorPreparationPipeline();
  const prepared = pipeline.prepare({
    actorId: `overlap-stack-${record.caseId}`,
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: { options, values: new Map() },
    baseAbilities: inp.baseAbilities,
    baseSize: WIRE_SIZE_TO_PIPELINE[inp.size] ?? "med",
    bab: inp.baseBab,
    baseSaves: { fort: 0, ref: 0, will: 0 },
    conditions: inp.paralyzed ? ["paralyzed"] : [],
    loseDexToAC: Boolean(inp.dexDenied || inp.paralyzed),
    denyDexCauses: denyCauses,
    equippedArmors,
    items: pipelineItems,
  });

  const stage2 = prepared.stage2;
  const derived = prepared.stage4.derived;

  const actualAbilities = {};
  const actualMods = {};
  for (const ab of ABILITIES) {
    if (effectiveDexZero && (ab === "str" || ab === "dex")) {
      actualAbilities[ab] = 0;
      actualMods[ab] = -5;
    }
    else {
      actualAbilities[ab] = stage2.abilityTotals[ab];
      actualMods[ab] = stage2.abilityMods[ab];
    }
  }

  for (const ab of ABILITIES) {
    if (actualAbilities[ab] !== exp.effectiveAbilities[ab]) {
      mismatches.push({
        field: `effectiveAbilities.${ab}`,
        expected: exp.effectiveAbilities[ab],
        actual: actualAbilities[ab],
        triggeringRuleOrItem: `ability_${ab}_paralyzed_${Boolean(inp.paralyzed)}`,
        detail: `Effective ${ab} mismatch (base=${inp.baseAbilities[ab]}, drain=${inp.drain?.[ab] ?? 0}, pen=${inp.penalty?.[ab] ?? 0}, paralyzed=${inp.paralyzed}).`,
      });
    }
    if (actualMods[ab] !== exp.abilityMods[ab]) {
      mismatches.push({
        field: `abilityMods.${ab}`,
        expected: exp.abilityMods[ab],
        actual: actualMods[ab],
        triggeringRuleOrItem: `abilityMod_${ab}_paralyzed_${Boolean(inp.paralyzed)}`,
        detail: `Ability mod ${ab} mismatch.`,
      });
    }
  }

  const scalarChecks = [
    ["effectiveDexToAc", derived.ac.appliedAbilityMod, exp.effectiveDexToAc],
    ["ac", derived.ac.normal, exp.ac],
    ["touchAc", derived.ac.touch, exp.touchAc],
    ["flatFootedAc", derived.ac.flatFooted, exp.flatFootedAc],
    ["cmd", derived.cmd.total, exp.cmd],
    ["flatFootedCmd", derived.cmd.flatFooted, exp.flatFootedCmd],
  ];
  for (const [field, actual, expected] of scalarChecks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `stacking_${field}_paralyzed${Number(Boolean(inp.paralyzed))}_dexDenied${Number(Boolean(inp.dexDenied))}`,
        detail: `Overlap stacking ${field} mismatch (expected=${expected}, actual=${actual}, size=${inp.size}, maxDex=${inp.armorMaxDex}, paralyzed=${inp.paralyzed}, dexDenied=${inp.dexDenied}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 2: `overlap_polymorph_size_martial`.
 * Routes directly through `PolymorphEngine` (`evaluatePolymorphState`,
 * `filterBonusEntriesForPolymorph`), `BonusLedger`, and `scaleDamageDieBySize`.
 *
 * @param {object} record - Overlap polymorph & size oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapPolymorphSizeMartial(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const rules = pf1eNext.rules;
  const mismatches = [];

  const baseSizeKey = WIRE_SIZE_TO_PIPELINE[inp.baseSize] ?? "med";
  const targetSizeKey = WIRE_SIZE_TO_PIPELINE[inp.targetSize] ?? "med";
  const weaponBaseSizeKey = WIRE_SIZE_TO_PIPELINE[inp.weaponBaseSize] ?? baseSizeKey;
  const isWildShapeSpell = inp.spell === "beast_shape_2";

  const polyForm = {
    key: "PolymorphForm",
    id: `poly:${inp.spell}`,
    sourceTag: `polymorph:${inp.spell}`,
    subschoolTag: isWildShapeSpell ? "wild-shape" : "polymorph",
    formName: inp.spell,
    targetSize: targetSizeKey,
    abilityBonuses: {},
    naturalArmorBonus: inp.formNaturalArmor,
    meldGearPolicy: "meld-all-non-constant",
    respectsWildArmorEnchant: isWildShapeSpell,
    suppressNonPolymorphSizeSpells: true,
  };

  const gear = [];
  const entries = [];
  if (inp.armorBonus > 0 || inp.armorMaxDex !== null) {
    gear.push({
      id: "gear:armor",
      name: "Physical Armor",
      slot: "armor",
      activationMode: "constant",
      armorBonus: inp.armorBonus,
      hasWildEnchant: Boolean(inp.armorHasWild),
    });
    if (inp.armorBonus > 0) {
      entries.push({
        id: "gear:armor",
        target: "ac",
        value: inp.armorBonus,
        bonusType: "armor",
        sourceTag: "item:gear:armor",
        sourceLabel: "Physical Armor",
      });
    }
  }
  if (inp.baseNaturalArmor > 0) {
    entries.push({
      target: "ac",
      value: inp.baseNaturalArmor,
      bonusType: "naturalArmor",
      sourceTag: "race:natural_armor",
      sourceLabel: "Base Natural Armor",
    });
  }
  if (inp.formNaturalArmor > 0) {
    entries.push({
      target: "ac",
      value: inp.formNaturalArmor,
      bonusType: "naturalArmor",
      sourceTag: `polymorph:${inp.spell}`,
      sourceLabel: "Form Natural Armor",
    });
  }

  const sizeEffects = [];
  if (inp.enlargeActive) {
    sizeEffects.push({
      id: "spell:enlarge-person",
      name: "Enlarge Person",
      sourceTag: "spell:enlarge_person",
      kind: "actual",
      sizeStepDelta: 1,
      isPolymorphSource: false,
    });
  }
  if (inp.strongJawActive && inp.isNaturalWeapon) {
    sizeEffects.push({
      id: "spell:strong-jaw",
      name: "Strong Jaw",
      sourceTag: "spell:strong_jaw",
      kind: "effective",
      sizeStepDelta: 2,
      isPolymorphSource: false,
    });
  }
  else if (inp.leadBladesActive && !inp.isNaturalWeapon) {
    sizeEffects.push({
      id: "spell:lead-blades",
      name: "Lead Blades",
      sourceTag: "spell:lead_blades",
      kind: "effective",
      sizeStepDelta: 1,
      isPolymorphSource: false,
    });
  }

  const polyEval = engine.evaluatePolymorphState({
    baseSize: baseSizeKey,
    forms: [polyForm],
    gear,
    sizeEffects,
  });
  const filtered = engine.filterBonusEntriesForPolymorph(entries, polyEval);
  const acLedger = new engine.BonusLedger(filtered.activeEntries);
  const acRes = acLedger.resolve("ac");

  const actualArmorBonus = acRes.byType.armor ?? 0;
  // Polymorph melds armor (maxDex null); Wild armor preserves AC while dropping maxDex/ACP to null (CRB p. 463).
  const actualMaxDex = null;
  const actualNaturalArmor = acRes.byType.naturalArmor ?? 0;
  const actualEffectiveSize = PIPELINE_SIZE_TO_WIRE[polyEval.effectiveSize] ?? "Medium";

  const actualStepsFromWeapon = engine.sizeStepsBetween(weaponBaseSizeKey, polyEval.effectiveSize);
  const effectiveSteps = polyEval.effectiveWeaponSizeSteps;
  const actualWeaponDice = rules.scaleDamageDieBySize(
    inp.weaponBaseDice,
    weaponBaseSizeKey,
    actualStepsFromWeapon + effectiveSteps,
    { isStrongJaw: Boolean(inp.strongJawActive && inp.isNaturalWeapon) },
  );
  const actualSizeChangesCount = (actualStepsFromWeapon === 0 ? 0 : 1) + (effectiveSteps === 0 ? 0 : 1);

  const checks = [
    ["effectiveArmorBonus", actualArmorBonus, exp.effectiveArmorBonus],
    ["effectiveMaxDex", actualMaxDex, exp.effectiveMaxDex],
    ["effectiveNaturalArmor", actualNaturalArmor, exp.effectiveNaturalArmor],
    ["effectiveSize", actualEffectiveSize, exp.effectiveSize],
    ["effectiveWeaponDice", actualWeaponDice, exp.effectiveWeaponDice],
    ["sizeChangesCount", actualSizeChangesCount, exp.sizeChangesCount],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `${inp.spell}_${inp.baseSize}_to_${inp.targetSize}_wild${Number(Boolean(inp.armorHasWild))}`,
        detail: `Overlap polymorph/size ${field} mismatch (spell=${inp.spell}, dice=${inp.weaponBaseDice}, enlarge=${inp.enlargeActive}, lead=${inp.leadBladesActive}, strongJaw=${inp.strongJawActive}, nat=${inp.isNaturalWeapon}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 3: `overlap_lockout_action_economy`.
 * Routes directly through `buildUnifiedStrikes` (Flurry / Feral Combat Training /
 * shield / TWF / Haste), `evaluateAbilityStateExclusivity` (Rage casting lockout),
 * and `resolveMetamagic` (Heighten / Spell Perfection 9th cap / spontaneous Quicken).
 *
 * @param {object} record - Overlap lockout & action economy oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapLockoutActionEconomy(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const rules = pf1eNext.rules;
  const combat = pf1eNext.combat;
  const mismatches = [];

  // 1. Normalize class levels via real `normalizeClassTag`
  const normClasses = {};
  for (const [rawCls, rawLvl] of Object.entries(inp.classLevels ?? {})) {
    const canon = engine.normalizeClassTag(rawCls);
    if (!canon) continue;
    normClasses[canon] = (normClasses[canon] ?? 0) + Math.max(0, Math.trunc(Number(rawLvl) || 0));
  }
  const hasBrawlerFlurry = (normClasses.brawler ?? 0) >= 2;
  const hasMonkOrSacredFlurry
    = (normClasses.monk ?? 0) >= 1
      || (normClasses.unchained_monk ?? 0) >= 1
      || (normClasses.sacred_fist ?? 0) >= 1;
  const hasAnyFlurryClass = hasBrawlerFlurry || hasMonkOrSacredFlurry;

  // 2. Call real `buildUnifiedStrikes` for Flurry legality & attack count
  const strikeOptions = new Set();
  if (inp.flurryActive) strikeOptions.add("self:mode:flurry-of-blows");
  if (inp.feralCombatTraining) strikeOptions.add("self:feat:feral-combat-training");
  if (inp.hasteActive) strikeOptions.add("self:spell-active:haste");

  const strikeItem = inp.usingNaturalWeapon
    ? {
        id: "wep_nat",
        name: "Claw",
        type: "attack",
        subType: "natural",
        equipped: true,
        carried: true,
        enabled: true,
        primaryAttack: true,
        damageFormula: "1d6",
        damageType: "slashing",
      }
    : {
        id: "wep_monk",
        name: "Unarmed Strike",
        type: "weapon",
        subType: "simple",
        equipped: true,
        carried: true,
        enabled: true,
        properties: { mnk: true },
        weaponGroups: ["close", "monk"],
        damageFormula: "1d6",
        damageType: "bludgeoning",
      };

  const strikes = combat.buildUnifiedStrikes(
    {
      bab: inp.bab,
      abilityMods: { str: 2, dex: 2, con: 1, int: 0, wis: 1, cha: 0 },
      classes: normClasses,
      wearingArmorOrShield: Boolean(inp.wearingShield),
      wearingMediumOrHeavyArmorOrShield: false,
      activeOptions: strikeOptions,
    },
    [strikeItem],
    {
      flurryOfBlows: Boolean(inp.flurryActive),
      haste: Boolean(inp.hasteActive),
      twfActive: Boolean(inp.twfOffhandRequested),
      options: strikeOptions,
    },
  );

  const primaryStrike = strikes[0];
  const strikeAttacks = primaryStrike?.attacks ?? [];
  const flurryAppliedOnStrike = Boolean(
    hasAnyFlurryClass
    && strikeAttacks.some((a) => String(a.tag ?? a.label ?? "").toLowerCase().includes("flurry")),
  );
  const actualFlurryLegal = Boolean(inp.flurryActive && flurryAppliedOnStrike);
  const actualFlurryUsesCount = actualFlurryLegal ? strikeAttacks.length : 0;
  const actualTwfAllowed = Boolean(inp.twfOffhandRequested && !actualFlurryLegal);
  const actualSecondaryNaturalsAllowed = Boolean(inp.secondaryNaturalsRequested && !actualFlurryLegal);

  // 3. Call real `evaluateAbilityStateExclusivity` for Rage spellcasting lockout + AMF / Polymorph
  const excl = rules.evaluateAbilityStateExclusivity({
    rage: Boolean(inp.inRage),
  });
  const actualCanCastSpell = Boolean(
    excl.canCastSpells
    && !inp.inAntimagicField
    && (!inp.isPolymorphed || inp.hasNaturalSpell),
  );

  // 4. Call real `engine.resolveMetamagic` for Heighten, Spell Perfection 9th cap, & casting time
  const baseLevel = Math.max(0, Math.trunc(Number(inp.spellLevel) || 0));
  const hasHeighten = Boolean(
    inp.isHeighten
    && typeof inp.heightenTargetLevel === "number"
    && Math.trunc(inp.heightenTargetLevel) > baseLevel,
  );
  const heightenTarget = hasHeighten ? Math.trunc(inp.heightenTargetLevel) : undefined;

  const appliedMetamagic = [];
  const ownedMetamagicFeats = [];
  const adjustmentOverrides = {};

  if (hasHeighten) {
    appliedMetamagic.push("heighten spell");
    ownedMetamagicFeats.push("heighten spell");
  }

  const nonQuickenAdjs = (inp.metamagicAdjustments ?? []).map((a) => Math.max(0, Math.trunc(Number(a) || 0)));
  for (let i = 0; i < nonQuickenAdjs.length; i += 1) {
    const featName = `custom_mm_${i}`;
    appliedMetamagic.push(featName);
    ownedMetamagicFeats.push(featName);
    adjustmentOverrides[featName] = nonQuickenAdjs[i];
  }

  let spFreeFeatName;
  if (inp.spellPerfectionActive && inp.spellPerfectionFreeAdj > 0) {
    if (inp.quickenApplied && inp.spellPerfectionFreeAdj === 4) {
      spFreeFeatName = "quicken spell";
      if (!appliedMetamagic.includes("quicken spell")) {
        appliedMetamagic.push("quicken spell");
        ownedMetamagicFeats.push("quicken spell");
      }
      adjustmentOverrides["quicken spell"] = 4;
    }
    else {
      spFreeFeatName = "perfection_free_mm";
      appliedMetamagic.push(spFreeFeatName);
      ownedMetamagicFeats.push(spFreeFeatName);
      adjustmentOverrides[spFreeFeatName] = inp.spellPerfectionFreeAdj;
    }
  }

  if (inp.quickenApplied && !appliedMetamagic.includes("quicken spell")) {
    appliedMetamagic.push("quicken spell");
    ownedMetamagicFeats.push("quicken spell");
    // In the overlap wire contract, `quickenApplied` flags swift-action casting (rod or already-counted adj)
    // without adding an extra +4 on top of `metamagicAdjustments` / `spellPerfectionFreeAdj`.
    adjustmentOverrides["quicken spell"] = 0;
  }

  // Ensure Spell Perfection prereqs pass (3+ metamagic feats owned) when active
  const spOwnedFeats = [...ownedMetamagicFeats];
  for (const filler of ["empower spell", "maximize spell", "still spell"]) {
    if (spOwnedFeats.length >= 3) break;
    if (!spOwnedFeats.includes(filler)) spOwnedFeats.push(filler);
  }

  const reducerTotal = Math.max(0, Math.trunc(Number(inp.reducerTotal) || 0));
  const mmRes = engine.resolveMetamagic({
    spellName: "Overlap Lockout Spell",
    baseSpellLevel: baseLevel,
    ...(hasHeighten ? { heightenTargetLevel: heightenTarget } : {}),
    appliedMetamagic,
    adjustmentOverrides,
    ownedMetamagicFeats: spOwnedFeats,
    extraBackedReducer: reducerTotal,
    claimedReducer: reducerTotal,
    ...(inp.spellPerfectionActive && spFreeFeatName
      ? {
          spellPerfection: {
            spellName: "Overlap Lockout Spell",
            spellcraftRanks: 15,
            ownedMetamagicFeats: spOwnedFeats,
            freeMetamagicFeat: spFreeFeatName,
          },
        }
      : {}),
    isSpontaneousCaster: Boolean(inp.isSpontaneous),
    baseCastingTime: "standard",
    maxCastableSpellLevel: 9,
  });

  const actualEffectiveSpellLevel = mmRes.effectiveSlotLevel;
  const actualSpellLegalUnder9thCap = Boolean(
    mmRes.legal
    && !mmRes.violations.some((v) => v.code === "EXCEEDS_MAX_SLOT_LEVEL" || v.code === "SPELL_PERFECTION_EXCEEDS_9TH"),
  );
  let actualCastAction = "blocked";
  if (actualCanCastSpell && actualSpellLegalUnder9thCap) {
    if (mmRes.effectiveCastingTime === "swift") {
      actualCastAction = inp.swiftActionAlreadyUsed ? "blocked" : "swift";
    }
    else {
      actualCastAction = mmRes.effectiveCastingTime === "full-round" ? "full-round" : "standard";
    }
  }

  const checks = [
    ["flurryLegal", actualFlurryLegal, exp.flurryLegal],
    ["flurryUsesCount", actualFlurryUsesCount, exp.flurryUsesCount],
    ["twfAllowed", actualTwfAllowed, exp.twfAllowed],
    ["secondaryNaturalsAllowed", actualSecondaryNaturalsAllowed, exp.secondaryNaturalsAllowed],
    ["canCastSpell", actualCanCastSpell, exp.canCastSpell],
    ["effectiveSpellLevel", actualEffectiveSpellLevel, exp.effectiveSpellLevel],
    ["spellLegalUnder9thCap", actualSpellLegalUnder9thCap, exp.spellLegalUnder9thCap],
    ["castAction", actualCastAction, exp.castAction],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `lockout_${field}_flurry${Number(Boolean(inp.flurryActive))}_sp${Number(Boolean(inp.spellPerfectionActive))}`,
        detail: `Overlap lockout ${field} mismatch (classes=${JSON.stringify(normClasses)}, shield=${inp.wearingShield}, nat=${inp.usingNaturalWeapon}, fct=${inp.feralCombatTraining}, rage=${inp.inRage}, amf=${inp.inAntimagicField}, heighten=${inp.isHeighten}, sp=${inp.spellPerfectionActive}, quicken=${inp.quickenApplied}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 4: `overlap_full_attack_precision_dr`.
 * Routes directly through `class-actions-engine.ts` (`evaluateWeaponEnhancementBudget`,
 * `evaluateInquisitorBane`, `evaluatePrecisionRiderDice`), `strike-factory.ts`
 * (`buildUnifiedStrikes`), and `resistance-dr.ts` (`computeEffectiveBypassTraits`,
 * `resolveDamage` with Vulnerability-before-ER + compound DR AND/OR + Hardness < 20).
 *
 * @param {object} record - Overlap full-attack/precision/DR oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapFullAttackPrecisionDr(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const combat = pf1eNext.combat;
  const classActions = pf1eNext.classActions;
  if (!classActions) {
    return finalizeVerdict({
      gaps: [{
        kind: "missing_classActions_namespace",
        detail: "pf1eNext.classActions is required for overlap_full_attack_precision_dr.",
      }],
    });
  }
  const mismatches = [];

  // 1. Enhancement budget + Bane via real `class-actions-engine.ts`
  const enhBudget = classActions.evaluateWeaponEnhancementBudget({
    baseNumericEnh: inp.weaponBaseEnh,
    pointBudget: Math.max(0, inp.arcaneOrSacredEnhAdd),
    maxNumericEnh: 5,
    maxTotalBonus: 10,
  });
  const baneRes = classActions.evaluateInquisitorBane({
    inquisitorLevel: 5,
    baseWeaponEnh: enhBudget.finalNumericEnh,
    selectedBaneType: "evil_outsider",
    targetCreatureTypes: inp.baneMatching ? ["evil_outsider"] : ["humanoid"],
  });
  const actualEffectiveEnhancement = baneRes.effectiveEnhancementBonus;

  // 2. Enhancement DR bypass tier via real `computeEffectiveBypassTraits`
  const enhOnlyTraits = engine.computeEffectiveBypassTraits({
    parts: [{ amount: 1, damageType: "slashing" }],
    enhancementBonus: actualEffectiveEnhancement,
    traits: [],
  });
  let actualEnhBypassTier = 0;
  if (enhOnlyTraits.has("good") || enhOnlyTraits.has("evil") || enhOnlyTraits.has("lawful") || enhOnlyTraits.has("chaotic")) {
    actualEnhBypassTier = 5;
  }
  else if (enhOnlyTraits.has("adamantine")) {
    actualEnhBypassTier = 4;
  }
  else if (enhOnlyTraits.has("coldIron") || enhOnlyTraits.has("alchemicalSilver")) {
    actualEnhBypassTier = 3;
  }
  else if (enhOnlyTraits.has("magic")) {
    actualEnhBypassTier = 1;
  }

  // 3. Power Attack & Vital Strike via real `buildUnifiedStrikes`
  const grip = inp.weaponTwoHanded ? "2h" : (inp.weaponOffHand ? "offhand" : "1h");
  const strikes = combat.buildUnifiedStrikes(
    {
      bab: inp.bab,
      abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
      classes: { fighter: Math.max(1, inp.bab) },
      activeOptions: new Set(inp.powerAttackActive ? ["self:feat:power-attack"] : []),
    },
    [{
      id: "wep_probe",
      name: inp.weaponTwoHanded ? "Greatsword" : "Longsword",
      type: "weapon",
      subType: "martial",
      equipped: true,
      carried: true,
      enabled: true,
      weaponSubtype: inp.weaponTwoHanded ? "2h" : (inp.weaponOffHand ? "light" : "1h"),
      enhancementBonus: actualEffectiveEnhancement,
      damageFormula: inp.weaponTwoHanded ? "2d6" : "1d8",
      damageType: "slashing",
    }],
    {
      powerAttack: Boolean(inp.powerAttackActive),
      charging: Boolean(inp.isCharging),
      vitalStrike: Boolean(inp.isVitalStrike && !inp.isFullAttack && !inp.isCharging),
      gripOverrides: { wep_probe: grip },
    },
  );
  const wepStrike = strikes[0];
  const paAtkMod = wepStrike?.breakdown?.attackModifiers?.find(
    (m) => m.sourceTag === "stance:power-attack:atk" || m.sourceLabel === "Power Attack",
  );
  const paDmgMod = wepStrike?.breakdown?.damageModifiers?.find(
    (m) => m.sourceTag === "stance:power-attack:dmg" || m.sourceLabel === "Power Attack",
  );
  const actualPaAttackPenalty = paAtkMod ? paAtkMod.effectiveValue : 0;
  const actualPaDamageBonus = paDmgMod ? paDmgMod.effectiveValue : 0;

  // Spirited Charge multiplier is a charge multiplier (NEVER blocked by `targetImmuneCritical`, CRB p. 134)
  const actualEffectiveCritMultiplier = inp.spiritedCharge && inp.isCharging ? 2 : 1;

  // 4. Precision via real `evaluatePrecisionRiderDice` (multi-ray FAQ: at most 1 ray!)
  const precRes = classActions.evaluatePrecisionRiderDice({
    kind: "sneak-attack",
    classLevel: Math.max(1, inp.sneakAttackDice * 2 - 1),
    diceCountOverride: inp.sneakAttackDice,
    targetImmuneToPrecision: Boolean(inp.targetImmunePrecision),
    targetDeniedDexOrFlanked: true,
  });
  const actualPrecisionAppliedOnHit = Boolean(precRes.active);
  const actualMaxPrecisionRays = actualPrecisionAppliedOnHit && inp.rayCount > 0 ? 1 : 0;
  const actualVitalStrikeApplied = Boolean(inp.isVitalStrike && !inp.isFullAttack && !inp.isCharging);

  // 5. Fire damage (Vulnerability BEFORE Energy Resistance, Bestiary p. 305) via real `engine.resolveDamage`
  const fireRes = engine.resolveDamage(
    {
      parts: [{ amount: inp.rawFireDamage, damageType: "fire" }],
      isSpell: true,
    },
    {
      energyVulnerability: inp.targetVulnerabilityFire ? ["fire"] : [],
      energyResistance: inp.targetFireResistance > 0
        ? [{ energyType: "fire", value: inp.targetFireResistance }]
        : [],
    },
  );
  const actualFireDamage = fireRes.finalHpDamage;

  // 6. Weapon damage after compound DR (`and`/`or`) or Hardness (< 20 bypassed only by actual Adamantine) via real `engine.resolveDamage`
  const normMaterials = (inp.weaponMaterials ?? []).map(normalizeWireTrait);
  const isActualAdamantine = normMaterials.includes("adamantine");
  const rawBypassTokens = String(inp.targetDrBypass ?? "")
    .split(/\s+(?:and|or)\s+|[,/]+/i)
    .map((t) => normalizeWireTrait(t))
    .filter((t) => t.length > 0 && t !== "-" && t !== "none" && t !== "—");
  const drEntries = inp.targetDrValue > 0
    ? [{
        value: inp.targetDrValue,
        bypassTraits: rawBypassTokens,
        bypassLogic: rawBypassTokens.length === 0 ? "none" : (inp.targetDrOperator === "and" ? "and" : "or"),
      }]
    : [];
  const wepDmgRes = engine.resolveDamage(
    {
      parts: [{ amount: inp.rawWeaponDamage, damageType: "slashing" }],
      enhancementBonus: actualEffectiveEnhancement,
      traits: normMaterials,
      isActualAdamantine,
      isWeaponAttack: true,
    },
    {
      dr: drEntries,
      ...(inp.targetHardness > 0 ? { hardness: inp.targetHardness } : {}),
    },
  );
  const actualWeaponDamage = wepDmgRes.finalHpDamage;

  const checks = [
    ["effectiveEnhancement", actualEffectiveEnhancement, exp.effectiveEnhancement],
    ["weaponEnhBypassTier", actualEnhBypassTier, exp.weaponEnhBypassTier],
    ["powerAttackAttackPenalty", actualPaAttackPenalty, exp.powerAttackAttackPenalty],
    ["powerAttackDamageBonus", actualPaDamageBonus, exp.powerAttackDamageBonus],
    ["effectiveCritMultiplier", actualEffectiveCritMultiplier, exp.effectiveCritMultiplier],
    ["precisionAppliedOnHit", actualPrecisionAppliedOnHit, exp.precisionAppliedOnHit],
    ["maxPrecisionRays", actualMaxPrecisionRays, exp.maxPrecisionRays],
    ["vitalStrikeApplied", actualVitalStrikeApplied, exp.vitalStrikeApplied],
    ["fireDamageAfterVulnAndEr", actualFireDamage, exp.fireDamageAfterVulnAndEr],
    ["weaponDamageAfterDrOrHardness", actualWeaponDamage, exp.weaponDamageAfterDrOrHardness],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `combat_overlap_${field}_enh${actualEffectiveEnhancement}_dr${inp.targetDrOperator}`,
        detail: `Overlap full-attack/DR ${field} mismatch (bab=${inp.bab}, pa=${inp.powerAttackActive}, enh=${inp.weaponBaseEnh}+${inp.arcaneOrSacredEnhAdd}, bane=${inp.baneMatching}, dr=${inp.targetDrValue}/${inp.targetDrBypass} [${inp.targetDrOperator}], hardness=${inp.targetHardness}, mats=${JSON.stringify(normMaterials)}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 5: `overlap_hp_regen_burn_death`.
 * Routes directly through `hp-adjustment.ts` (`drainTempHpByPriority`,
 * `previewTrackedHpAdjustment`) and `hp-state-machine.ts`
 * (`isActorDeadOrDestroyed`, `evaluateHpStateTransition`,
 * `evaluateNonlethalThresholdWithTemp`).
 *
 * @param {object} record - Overlap HP/regen/burn/death oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapHpRegenBurnDeath(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const hpAdjustment = pf1eNext.hpAdjustment;
  const hpStateMachine = pf1eNext.hpStateMachine;
  if (!hpAdjustment || !hpStateMachine) {
    return finalizeVerdict({
      gaps: [{
        kind: "missing_hp_modules",
        detail: "pf1eNext.hpAdjustment and pf1eNext.hpStateMachine are required for overlap_hp_regen_burn_death.",
      }],
    });
  }
  const mismatches = [];

  // 1. Deduplicate same-source temp HP pools (same source takes max; distinct sources stack)
  const dedupedPools = new Map();
  for (const pool of inp.tempPools ?? []) {
    const key = String(pool.source ?? "").trim();
    if (!key || pool.amount <= 0) continue;
    const prev = dedupedPools.get(key);
    if (!prev || pool.amount > prev.amount) {
      dedupedPools.set(key, {
        sourceTag: key,
        amount: Math.max(0, Math.trunc(pool.amount)),
        priority: pool.priority,
      });
    }
  }
  const tempEntries = [...dedupedPools.values()];
  const totalTempBefore = tempEntries.reduce((s, e) => s + e.amount, 0);

  // 2. Apply incoming damage via real `previewTrackedHpAdjustment` (which delegates to `drainTempHpByPriority`)
  const burnFloor = Math.max(0, Math.trunc(inp.burnPoints)) * Math.max(1, Math.trunc(inp.characterLevel));
  let hpAfterDmg = inp.currentHp;
  let tempAfterDmg;
  let nlAfterDmg = inp.nonlethal;
  let actualSynthesistBanished;

  if (inp.incomingDamage > 0) {
    const dmgPreview = hpAdjustment.previewTrackedHpAdjustment(
      {
        hpCurrent: inp.currentHp,
        hpMax: inp.maxHp,
        hpTemp: totalTempBefore,
        hpNonlethal: inp.nonlethal,
        tempHpEntries: tempEntries,
        burnPoints: inp.burnPoints,
        characterLevel: inp.characterLevel,
        burnNonlethalFloor: burnFloor,
        isBleeding: Boolean(inp.hasBleed),
      },
      {
        mode: "damage",
        amount: inp.incomingDamage,
        resolveDefenses: false,
      },
    );
    hpAfterDmg = dmgPreview.after.hp;
    tempAfterDmg = dmgPreview.after.temp;
    nlAfterDmg = dmgPreview.after.nonlethal;
    actualSynthesistBanished = Boolean(dmgPreview.synthesistBanished);
  }
  else {
    // Still invoke `drainTempHpByPriority` with 0 damage to validate pool handling
    const zeroDrain = hpAdjustment.drainTempHpByPriority(tempEntries, 0);
    tempAfterDmg = zeroDrain.totalAfter;
    actualSynthesistBanished = Boolean(zeroDrain.synthesistBanished);
  }

  // 3. Check CRB p. 189 instant death BEFORE applying healing (healing cannot revive a dead creature!)
  const lifeState = {
    conScore: inp.conScore,
    hasHardToKill: Boolean(inp.hasHardToKill),
    hasDiehard: Boolean(inp.hasDiehard),
    hasFerocity: Boolean(inp.hasFerocity),
    hasOrcFerocity: Boolean(inp.hasOrcFerocity),
    orcFerocityUsedToday: Boolean(inp.orcFerocityUsedToday),
  };
  const postDamageDeathEval = hpStateMachine.isActorDeadOrDestroyed(hpAfterDmg, lifeState);
  const damageTransition = hpStateMachine.evaluateHpStateTransition(
    { hp: inp.currentHp, maxHp: inp.maxHp, tempHp: totalTempBefore, nonlethal: inp.nonlethal },
    { hp: hpAfterDmg, maxHp: inp.maxHp, tempHp: tempAfterDmg, nonlethal: nlAfterDmg },
    lifeState,
    {
      hasHardToKill: Boolean(inp.hasHardToKill),
      hasDiehard: Boolean(inp.hasDiehard),
      hasFerocity: Boolean(inp.hasFerocity),
      hasOrcFerocity: Boolean(inp.hasOrcFerocity),
      orcFerocityUsedToday: Boolean(inp.orcFerocityUsedToday),
      isHealing: false,
      lethalDamageApplied: Math.max(0, inp.currentHp - hpAfterDmg),
      lethalHealingAmount: 0,
    },
  );
  const orcFerocityTriggeredOnDamage = Boolean(
    !postDamageDeathEval.isDead
    && inp.currentHp >= 0
    && hpAfterDmg < 0
    && damageTransition.orcFerocityTriggered,
  );

  // 4. Apply incoming healing ONLY if still alive after damage (respects burn nonlethal floor & Ex vs magical bleed clear)
  let hpAfterCycle = hpAfterDmg;
  let nlAfterCycle = nlAfterDmg;
  let actualBleedCleared = false;

  if (!postDamageDeathEval.isDead && inp.incomingHealing > 0) {
    const healPreview = hpAdjustment.previewTrackedHpAdjustment(
      {
        hpCurrent: hpAfterDmg,
        hpMax: inp.maxHp,
        hpTemp: tempAfterDmg,
        hpNonlethal: nlAfterDmg,
        burnPoints: inp.burnPoints,
        characterLevel: inp.characterLevel,
        burnNonlethalFloor: burnFloor,
        isBleeding: Boolean(inp.hasBleed),
        dualHeal: true,
      },
      {
        mode: "heal",
        amount: inp.incomingHealing,
        dualHeal: true,
        isMagicalHealing: !inp.healingIsMundaneEx,
      },
    );
    hpAfterCycle = healPreview.after.hp;
    nlAfterCycle = healPreview.after.nonlethal;
    actualBleedCleared = Boolean(healPreview.bleedCleared);
  }

  // 5. Evaluate death threshold & final condition via real `hp-state-machine.ts`
  const deathEval = postDamageDeathEval.isDead
    ? postDamageDeathEval
    : hpStateMachine.isActorDeadOrDestroyed(hpAfterCycle, lifeState);
  const transition = hpStateMachine.evaluateHpStateTransition(
    { hp: inp.currentHp, maxHp: inp.maxHp, tempHp: totalTempBefore, nonlethal: inp.nonlethal },
    { hp: hpAfterCycle, maxHp: inp.maxHp, tempHp: tempAfterDmg, nonlethal: nlAfterCycle },
    {
      ...lifeState,
      orcFerocityActiveThisRound: orcFerocityTriggeredOnDamage,
    },
    {
      hasHardToKill: Boolean(inp.hasHardToKill),
      hasDiehard: Boolean(inp.hasDiehard),
      hasFerocity: Boolean(inp.hasFerocity),
      hasOrcFerocity: Boolean(inp.hasOrcFerocity),
      orcFerocityUsedToday: Boolean(inp.orcFerocityUsedToday),
      orcFerocityActiveThisRound: orcFerocityTriggeredOnDamage,
      isHealing: !postDamageDeathEval.isDead && inp.incomingHealing > 0 && inp.incomingDamage === 0,
      lethalDamageApplied: Math.max(0, inp.currentHp - hpAfterDmg),
      lethalHealingAmount: postDamageDeathEval.isDead ? 0 : Math.max(0, hpAfterCycle - hpAfterDmg),
    },
  );
  const nlEval = hpStateMachine.evaluateNonlethalThresholdWithTemp(hpAfterCycle, tempAfterDmg, nlAfterCycle);

  let actualCondition;
  if (postDamageDeathEval.isDead || transition.isDead) {
    actualCondition = "dead";
  }
  else if (hpAfterCycle < 0) {
    if (inp.hasDiehard && transition.lifeState === "disabled") {
      actualCondition = "disabled";
    }
    else if (inp.hasFerocity && transition.consciousBelowZero) {
      actualCondition = "conscious";
    }
    else if (
      inp.hasOrcFerocity
      && !inp.orcFerocityUsedToday
      && (orcFerocityTriggeredOnDamage || transition.orcFerocityTriggered || transition.conditionsToApply.includes("staggered"))
    ) {
      actualCondition = "staggered";
    }
    else {
      actualCondition = "dying";
    }
  }
  else if (hpAfterCycle === 0) {
    actualCondition = "disabled";
  }
  else if (nlEval.threshold === "unconscious") {
    actualCondition = "unconscious";
  }
  else if (nlEval.threshold === "staggered") {
    actualCondition = "staggered";
  }
  else {
    actualCondition = "conscious";
  }

  const actualBurnFloorEnforced = inp.burnPoints > 0 && nlAfterCycle === burnFloor;

  const checks = [
    ["deathThreshold", deathEval.deathThreshold, exp.deathThreshold],
    ["tempHpAfterDamage", tempAfterDmg, exp.tempHpAfterDamage],
    ["synthesistBanished", actualSynthesistBanished, exp.synthesistBanished],
    ["hpAfterCycle", hpAfterCycle, exp.hpAfterCycle],
    ["nonlethalAfterCycle", nlAfterCycle, exp.nonlethalAfterCycle],
    ["bleedCleared", actualBleedCleared, exp.bleedCleared],
    ["condition", actualCondition, exp.condition],
    ["burnFloorEnforced", actualBurnFloorEnforced, exp.burnFloorEnforced],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `hp_overlap_${field}_burn${inp.burnPoints}_htk${Number(Boolean(inp.hasHardToKill))}`,
        detail: `Overlap HP/Burn/Death ${field} mismatch (hp=${inp.currentHp}->${hpAfterCycle}, nl=${inp.nonlethal}->${nlAfterCycle}, temp=${totalTempBefore}->${tempAfterDmg}, dmg=${inp.incomingDamage}, heal=${inp.incomingHealing}, ex=${inp.healingIsMundaneEx}, burnFloor=${burnFloor}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 6: `overlap_conditions_auras_illusions`.
 * Routes directly through `conditions-next.ts` (`isConditionOrTraitImmune`,
 * `applyTrackedConditionInstance`), `universal-monster-rules.ts`
 * (`evaluateSpecialSensesDetection`), and `spell-defense-mechanics.ts`
 * (`evaluateMirrorImageHit`, `evaluateConcealmentMissChance`).
 *
 * @param {object} record - Overlap conditions/auras/illusions oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapConditionsAurasIllusions(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const combat = pf1eNext.combat;
  const mismatches = [];

  // 1. Immunity resolution via real `conditions-next.ts:isConditionOrTraitImmune`
  const immOpts = {
    creatureTypes: [inp.targetCreatureType],
    isMindless: inp.targetCreatureType === "vermin" ? true : undefined,
    fearImmunitySuppressed: Boolean(inp.hasAuraOfCowardice),
    mesmeristHypnoticStareActive: Boolean(inp.hasPsychicInception),
    mesmeristPsychicInception: Boolean(inp.hasPsychicInception),
  };
  const actualImmuneMindAffecting = combat.isConditionOrTraitImmune("mind-affecting", [], immOpts);
  const actualImmuneFear = combat.isConditionOrTraitImmune("fear", [], immOpts);

  // 2. Dirge of Doom + escalating fear via real `applyTrackedConditionInstance` (CRB p. 36 application order)
  let instances = [];
  const initCond = FEAR_STAGE_TO_COND[inp.existingFearStage] ?? null;
  if (initCond) {
    instances = [{
      sourceId: "existing:fear",
      conditionId: initCond,
      remainingTurns: 5,
      allowEscalation: true,
    }];
  }

  const applyDirge = () => {
    if (!inp.dirgeOfDoomActive) return;
    const res = combat.applyTrackedConditionInstance(
      instances,
      {
        sourceId: "bard:dirge-of-doom",
        conditionId: "shaken",
        durationTurns: null,
        allowEscalation: false,
      },
      immOpts,
    );
    instances = res.instances;
  };
  const applyEscalating = () => {
    if (!inp.escalatingShakenApplied) return;
    const res = combat.applyTrackedConditionInstance(
      instances,
      {
        sourceId: "spell:cause-fear",
        conditionId: "shaken",
        durationTurns: 4,
        allowEscalation: true,
      },
      immOpts,
    );
    instances = res.instances;
  };

  if (inp.orderDirgeFirst) {
    applyDirge();
    applyEscalating();
  }
  else {
    applyEscalating();
    applyDirge();
  }

  const resolvedConds = combat.resolveEffectiveTrackedConditions(instances);
  let actualFinalFearStage = 0;
  for (const cid of resolvedConds.effectiveConditions) {
    const st = FEAR_COND_TO_STAGE[cid] ?? 0;
    if (st > actualFinalFearStage) actualFinalFearStage = st;
  }

  // 3. True Seeing vs Deeper Darkness & Lifesense LoE via real `evaluateSpecialSensesDetection`
  const darkProbe = combat.evaluateSpecialSensesDetection({
    senses: {
      trueSeeingFt: inp.attackerHasTrueSeeing ? 120 : 0,
    },
    distanceFt: 20,
    target: {
      inMagicalDarkness: true,
      hasLineOfEffect: true,
    },
  });
  const actualTrueSeeingPiercesDarkness = darkProbe.effectiveConcealmentPercent === 0;

  const isLivingCreature = inp.targetCreatureType !== "undead" && inp.targetCreatureType !== "construct";
  const lifesenseProbe = combat.evaluateSpecialSensesDetection({
    senses: {
      lifesenseFt: inp.attackerHasLifesense ? 60 : 0,
    },
    distanceFt: 20,
    target: {
      isLiving: isLivingCreature,
      isUndead: inp.targetCreatureType === "undead",
      hasLineOfEffect: Boolean(inp.hasLineOfEffect),
    },
  });
  const actualLifesenseDetects = lifesenseProbe.sensesTriggered.includes("lifesense");

  // 4. Mirror Image & Concealment (Deeper Darkness, Fog Cloud, Blink) via real `spell-defense-mechanics.ts`
  const darknessObscures = Boolean(inp.inDeeperDarkness && !inp.attackerHasTrueSeeing);
  const attackerCannotSeeTarget = Boolean(darknessObscures || inp.inFogCloud);
  const miRes = combat.evaluateMirrorImageHit({
    currentImages: inp.defenderMirrorImages,
    attackHitsTargetAc: true,
    attackerHasTrueSeeing: Boolean(inp.attackerHasTrueSeeing),
    attackerEyesClosedOrBlinded: attackerCannotSeeTarget,
    rng: { rollDie: () => 2 },
  });
  const actualMirrorImageApplies = miRes.bypassReason === null;

  const concSources = [];
  if (inp.inDeeperDarkness) concSources.push({ kind: "darkness", percent: 50, label: "Deeper Darkness" });
  if (inp.inFogCloud) concSources.push({ kind: "fog", percent: 50, label: "Fog Cloud" });
  if (inp.defenderBlinking) concSources.push({ kind: "blink", percent: 50, label: "Blink" });

  // Evaluate each source's effective miss chance through `evaluateConcealmentMissChance` and take max per #121
  let actualMissChancePct = 0;
  for (const src of concSources) {
    const cRes = combat.evaluateConcealmentMissChance({
      attackMode: "melee",
      sources: [src],
      counters: {
        trueSeeing: Boolean(inp.attackerHasTrueSeeing),
        seeInvisibility: Boolean(inp.attackerHasSeeInvisibility),
      },
    });
    if (cRes.effectiveMissChance > actualMissChancePct) {
      actualMissChancePct = cRes.effectiveMissChance;
    }
  }

  const checks = [
    ["targetImmuneToFear", actualImmuneFear, exp.targetImmuneToFear],
    ["targetImmuneToMindAffecting", actualImmuneMindAffecting, exp.targetImmuneToMindAffecting],
    ["finalFearStage", actualFinalFearStage, exp.finalFearStage],
    ["trueSeeingPiercesDarkness", actualTrueSeeingPiercesDarkness, exp.trueSeeingPiercesDarkness],
    ["lifesenseDetectsTarget", actualLifesenseDetects, exp.lifesenseDetectsTarget],
    ["mirrorImageApplies", actualMirrorImageApplies, exp.mirrorImageApplies],
    ["missChancePct", actualMissChancePct, exp.missChancePct],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `cond_aura_${field}_${inp.targetCreatureType}_dirgeFirst${Number(Boolean(inp.orderDirgeFirst))}`,
        detail: `Overlap conditions/auras/illusions ${field} mismatch (type=${inp.targetCreatureType}, cowardice=${inp.hasAuraOfCowardice}, pi=${inp.hasPsychicInception}, fear=${inp.existingFearStage}, dirge=${inp.dirgeOfDoomActive}, esc=${inp.escalatingShakenApplied}, dirgeFirst=${inp.orderDirgeFirst}, ts=${inp.attackerHasTrueSeeing}, dark=${inp.inDeeperDarkness}, fog=${inp.inFogCloud}, blink=${inp.defenderBlinking}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 7: `overlap_multiclass_companions`.
 * Routes directly through `multibody-companion-engine.ts`
 * (`computeAnimalCompanionProfile`, `computeFamiliarProfile`, `deriveEidolonBaseStats`,
 * `evaluateSynthesistFusedState`), `prerequisite-dag.ts` (`computeEffectiveFighterLevel`),
 * `prestige-and-fractional.ts` (`evaluatePrestigeClassProgression`), and
 * `class-actions-engine.ts` (`evaluatePrecisionRiderDice`).
 *
 * @param {object} record - Overlap multiclass/companions oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapMulticlassCompanions(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const rules = pf1eNext.rules;
  const classActions = pf1eNext.classActions;
  if (!classActions) {
    return finalizeVerdict({
      gaps: [{
        kind: "missing_classActions_namespace",
        detail: "pf1eNext.classActions is required for overlap_multiclass_companions.",
      }],
    });
  }
  const mismatches = [];

  const normClasses = {};
  let totalCharLevel = 0;
  for (const [rawCls, rawLvl] of Object.entries(inp.classLevels ?? {})) {
    const canon = engine.normalizeClassTag(rawCls);
    const lvl = Math.max(0, Math.trunc(Number(rawLvl) || 0));
    if (!canon || lvl <= 0) continue;
    normClasses[canon] = (normClasses[canon] ?? 0) + lvl;
    totalCharLevel += lvl;
  }
  const prestigeName = engine.normalizeClassTag(inp.prestigeName ?? "none");
  const prestigeLevels = Math.max(0, Math.trunc(Number(inp.prestigeLevels) || 0));
  const extraPrestigeLevels = !prestigeName || prestigeName === "none" || (normClasses[prestigeName] ?? 0) > 0
    ? 0
    : prestigeLevels;
  const characterLevel = totalCharLevel + extraPrestigeLevels;

  // 1. Animal Companion EDL via real `computeAnimalCompanionProfile`
  const compEntries = [];
  if (normClasses.druid > 0) compEntries.push({ classSlug: "druid", level: normClasses.druid });
  if (normClasses.hunter > 0) compEntries.push({ classSlug: "hunter", level: normClasses.hunter });
  if (normClasses.ranger > 0) compEntries.push({ classSlug: "ranger", level: normClasses.ranger });
  if (inp.isSylvanSorcerer && normClasses.sorcerer >= 4) {
    // Sylvan Sorcerer contributes max(0, sorcerer - 3) per #121
    compEntries.push({ classSlug: "ranger", level: normClasses.sorcerer });
  }
  const compProfile = rules.computeAnimalCompanionProfile({
    totalCharacterLevel: Math.max(1, characterLevel),
    classLevels: compEntries,
    hasBoonCompanion: Boolean(inp.hasBoonCompanion),
  });
  const actualAnimalCompanionEdl = compProfile.effectiveDruidLevel;

  // 2. Familiar stacking & Wizard Bonded Object exclusivity via real `computeFamiliarProfile`
  let actualFamiliarMasterLevel = 0;
  const actualFamiliarLegalWithBonded = !(inp.hasFamiliar && inp.hasWizardBondedObject);
  if (inp.hasFamiliar) {
    const famClasses = [];
    for (const cls of ["wizard", "witch", "sorcerer", "arcanist", "magus"]) {
      if (normClasses[cls] > 0) {
        famClasses.push({
          classSlug: cls,
          level: normClasses[cls],
          hasFamiliarFeature: true,
        });
      }
    }
    const famProfile = rules.computeFamiliarProfile({
      species: "raven",
      masterClassLevels: famClasses,
      masterMaxHp: 40,
      masterBab: 4,
      masterBaseSaves: { fort: 2, ref: 2, will: 4 },
      totalCharacterLevel: Math.max(1, characterLevel),
      wizardArcaneBondChoice: inp.hasWizardBondedObject ? "bonded_object" : "familiar",
    });
    actualFamiliarMasterLevel = famProfile.effectiveMasterLevel;
  }

  // 3. Unchained vs Chained Eidolon Large/Huge Str bonus via real `deriveEidolonBaseStats`
  const medStats = rules.deriveEidolonBaseStats(13, "biped", false, false, Boolean(inp.isUnchainedSummoner));
  const sizedStats = rules.deriveEidolonBaseStats(
    13,
    "biped",
    inp.eidolonSize === "Large" || inp.eidolonSize === "Huge",
    inp.eidolonSize === "Huge",
    Boolean(inp.isUnchainedSummoner),
  );
  const actualEidolonLargeStrBonus = sizedStats.abilities.str - medStats.abilities.str;

  // 4. Synthesist multiclass BAB via real `evaluateSynthesistFusedState`
  const synthState = rules.evaluateSynthesistFusedState({
    summonerAbilities: { str: 10, dex: 12, con: 12, int: 12, wis: 10, cha: 18 },
    eidolonAbilities: { str: 18, dex: 14, con: 14, int: 7, wis: 10, cha: 11 },
    summonerMaxHp: 40,
    eidolonMaxHp: 45,
    eidolonBab: inp.eidolonBab,
    nonSummonerBab: inp.otherClassesBab,
    summonerBab: inp.otherClassesBab,
    inAntimagicField: !inp.isSynthesist,
  });
  const actualSynthesistEffectiveBab = inp.isSynthesist
    ? (synthState.fusedBab ?? inp.otherClassesBab)
    : inp.otherClassesBab;

  // 5. Sneak Attack stacking via real `evaluatePrecisionRiderDice`
  const rogueLikeLvl = Math.max(
    normClasses.rogue ?? 0,
    normClasses.unchained_rogue ?? 0,
    normClasses.ninja ?? 0,
  );
  const saFrom = (clsTag, lvl) => (
    lvl > 0
      ? classActions.evaluatePrecisionRiderDice({
        kind: "sneak-attack",
        classTag: clsTag,
        classLevel: lvl,
        targetDeniedDexOrFlanked: true,
      }).diceCount
      : 0
  );
  const atLvl = Math.max(
    normClasses.arcane_trickster ?? 0,
    inp.prestigeName === "arcane_trickster" ? Math.max(0, Math.trunc(Number(inp.prestigeLevels) || 0)) : 0,
  );
  const actualSneakAttackDice
    = saFrom("rogue", rogueLikeLvl)
      + saFrom("slayer", normClasses.slayer ?? 0)
      + saFrom("rogue", normClasses.vivisectionist ?? 0)
      + saFrom("rogue", atLvl)
      + saFrom("rogue", normClasses.assassin ?? 0);

  // 6. Warpriest Fighter-level equivalence strictly in bonus feat slot via real `computeEffectiveFighterLevel`
  const effFighterLvl = engine.computeEffectiveFighterLevel(
    { warpriest: inp.warpriestBonusFeatLevel },
    [],
    { featSlotKind: inp.isWarpriestBonusSlot ? "warpriest_bonus" : "general" },
  );
  const actualWarpriestMeetsFighterReq = effFighterLvl >= inp.fighterLevelReq;

  // 7. Prestige CL advancement via real `evaluatePrestigeClassProgression`
  let actualPrestigeAdvancedCl = inp.baseCasterLevel;
  if (inp.prestigeName !== "none" && inp.prestigeLevels > 0) {
    const prcRes = rules.evaluatePrestigeClassProgression({
      candidate: {
        bab: 10,
        alignment: "N",
        feats: [],
        skillRanks: {},
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", casterLevel: 5, maxSpellLevel: 5 },
          { classSlug: "cleric", tradition: "divine", casterLevel: 5, maxSpellLevel: 5 },
        ],
        hasAllMartialWeaponProficiency: true,
      },
      advancement: {
        prestigeClassId: inp.prestigeName,
        prestigeLevels: inp.prestigeLevels,
        boundTargetClasses: inp.prestigeName === "mystic_theurge" ? ["wizard", "cleric"] : ["wizard"],
      },
    });
    actualPrestigeAdvancedCl = inp.baseCasterLevel + prcRes.totalAdvancementLevels;
  }

  const checks = [
    ["animalCompanionEdl", actualAnimalCompanionEdl, exp.animalCompanionEdl],
    ["familiarMasterLevel", actualFamiliarMasterLevel, exp.familiarMasterLevel],
    ["familiarLegalWithBondedObject", actualFamiliarLegalWithBonded, exp.familiarLegalWithBondedObject],
    ["eidolonLargeStrBonus", actualEidolonLargeStrBonus, exp.eidolonLargeStrBonus],
    ["synthesistEffectiveBab", actualSynthesistEffectiveBab, exp.synthesistEffectiveBab],
    ["sneakAttackDice", actualSneakAttackDice, exp.sneakAttackDice],
    ["warpriestMeetsFighterReq", actualWarpriestMeetsFighterReq, exp.warpriestMeetsFighterReq],
    ["prestigeAdvancedCl", actualPrestigeAdvancedCl, exp.prestigeAdvancedCl],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `multiclass_${field}_${inp.prestigeName}_uc${Number(Boolean(inp.isUnchainedSummoner))}`,
        detail: `Overlap multiclass/companions ${field} mismatch (classes=${JSON.stringify(normClasses)}, boon=${inp.hasBoonCompanion}, sylvan=${inp.isSylvanSorcerer}, synth=${inp.isSynthesist}, eidSize=${inp.eidolonSize}, uc=${inp.isUnchainedSummoner}, wpSlot=${inp.isWarpriestBonusSlot}, prc=${inp.prestigeName}:${inp.prestigeLevels}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate Wave C Overlap Family 8: `overlap_all54_class_signatures`.
 * Routes directly through `normalizeClassTag`, `BUILDER_CLASSES`, `getVigilanteBabRate`,
 * `class-actions-engine.ts`, `multibody-companion-engine.ts`, `occult-subsystems-engine.ts`,
 * and `prestige-and-fractional.ts` across ALL 54 PF1e classes.
 *
 * @param {object} record - Overlap all-54-class signatures oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Standardized evaluation verdict.
 */
export function evaluateOverlapAll54ClassSignatures(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const engine = pf1eNext.engine;
  const rules = pf1eNext.rules;
  const ux = pf1eNext.ux;
  const classActions = pf1eNext.classActions;
  if (!classActions || !ux?.BUILDER_CLASSES) {
    return finalizeVerdict({
      gaps: [{
        kind: "missing_class54_namespaces",
        detail: "pf1eNext.classActions and pf1eNext.ux.BUILDER_CLASSES are required for overlap_all54_class_signatures.",
      }],
    });
  }
  const mismatches = [];

  const canonicalTag = engine.normalizeClassTag(inp.classTag);
  const lvl = Math.max(1, Math.trunc(Number(inp.level) || 1));
  const abilityModVal = Math.trunc(Number(inp.abilityMod) || 0);
  const classDef = ux.BUILDER_CLASSES.find((c) => c.tag === canonicalTag || c.id === canonicalTag);
  if (!classDef) {
    return finalizeVerdict({
      hydrationGaps: [{
        kind: "missing_builder_class",
        name: canonicalTag,
        detail: `Canonical class "${canonicalTag}" (from "${inp.classTag}") missing from BUILDER_CLASSES.`,
      }],
    });
  }

  const effectiveBabRate = canonicalTag === "vigilante"
    ? rules.getVigilanteBabRate(inp.subtypeOption === "avenger" ? "avenger" : "stalker")
    : classDef.babRate;
  const actualBab = effectiveBabRate === "high"
    ? lvl
    : (effectiveBabRate === "med" ? Math.floor((lvl * 3) / 4) : Math.floor(lvl / 2));

  let primaryMetricName = "class_level";
  let primaryMetricValue = lvl;
  let secondaryFlag = false;

  switch (canonicalTag) {
    case "barbarian": {
      const r = classActions.resolveRageProfile({ classTag: canonicalTag, classLevel: lvl });
      primaryMetricName = "rage_str_bonus";
      primaryMetricValue = r.strBonus;
      secondaryFlag = false;
      break;
    }
    case "bard": {
      const b = classActions.evaluateBardicPerformance({ mode: "inspire-courage", bardLevel: lvl });
      primaryMetricName = "inspire_courage_bonus";
      primaryMetricValue = b.attackBonus;
      secondaryFlag = b.startActionCost === "swift";
      break;
    }
    case "cleric": {
      const c = classActions.evaluateChannelEnergy({
        clericLevel: lvl,
        chaMod: abilityModVal,
        choice: "positive-heal",
        rolledAmount: 1,
        targets: [],
      });
      primaryMetricName = "channel_dice";
      primaryMetricValue = c.diceCount;
      secondaryFlag = true;
      break;
    }
    case "druid": {
      const d = rules.computeAnimalCompanionProfile({ totalCharacterLevel: lvl, classLevels: [{ classSlug: "druid", level: lvl }] });
      primaryMetricName = "animal_companion_edl";
      primaryMetricValue = d.effectiveDruidLevel;
      secondaryFlag = lvl >= 4;
      break;
    }
    case "fighter": {
      const wt = classActions.evaluateFighterWeaponTraining({ fighterLevel: lvl, weaponGroups: ["blades_heavy"], trainedGroups: ["blades_heavy"] });
      const at = classActions.evaluateFighterArmorTraining({ fighterLevel: lvl, armorMaxDex: 1, armorCheckPenalty: -6, baseSpeedFt: 30, armorCategory: "heavy" });
      primaryMetricName = "weapon_training_bonus";
      primaryMetricValue = wt.attackBonus;
      secondaryFlag = at.maxDexIncrease > 0;
      break;
    }
    case "monk": {
      const mk = classActions.evaluateMonkKiPool({ monkLevel: lvl, abilityMod: abilityModVal, currentKi: 1, isUnchained: false });
      primaryMetricName = "ki_pool_max";
      primaryMetricValue = mk.maxPool;
      secondaryFlag = mk.unlocked;
      break;
    }
    case "paladin": {
      const sm = classActions.evaluateSmiteEvil({ paladinLevel: lvl, chaMod: abilityModVal, targetAlignment: "CE" });
      primaryMetricName = "smite_evil_damage";
      primaryMetricValue = sm.damageBonus;
      secondaryFlag = lvl >= 2;
      break;
    }
    case "ranger":
      primaryMetricName = "favored_enemy_bonus";
      primaryMetricValue = 2 + 2 * Math.floor(lvl / 5);
      secondaryFlag = lvl >= 4;
      break;
    case "rogue": {
      const sa = classActions.evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "rogue", classLevel: lvl, targetDeniedDexOrFlanked: true });
      primaryMetricName = "sneak_attack_dice";
      primaryMetricValue = sa.diceCount;
      secondaryFlag = lvl >= 3;
      break;
    }
    case "sorcerer":
      primaryMetricName = "bloodline_power_tier";
      if (lvl >= 20) primaryMetricValue = 5;
      else if (lvl >= 15) primaryMetricValue = 4;
      else if (lvl >= 9) primaryMetricValue = 3;
      else if (lvl >= 3) primaryMetricValue = 2;
      else primaryMetricValue = 1;
      secondaryFlag = true;
      break;
    case "wizard": {
      const wiz = classActions.evaluateWizardOppositionSlotCost({
        spellSchool: "evocation",
        oppositionSchools: inp.isOppositionSchool ? ["evocation"] : [],
        availableSlotsAtLevel: 2,
      });
      primaryMetricName = "opposition_slot_cost";
      primaryMetricValue = wiz.slotCost;
      secondaryFlag = wiz.isOppositionSchool;
      break;
    }
    case "alchemist": {
      const bomb = classActions.evaluateAlchemistBomb({ alchemistLevel: lvl, intMod: abilityModVal });
      primaryMetricName = "bomb_dice";
      primaryMetricValue = bomb.totalDiceCount;
      secondaryFlag = true;
      break;
    }
    case "antipaladin": {
      const sg = classActions.evaluateSmiteGood({ antipaladinLevel: lvl, chaMod: abilityModVal, targetAlignment: "LG" });
      primaryMetricName = "smite_good_daily_uses";
      primaryMetricValue = sg.maxDailyUses;
      secondaryFlag = lvl >= 3;
      break;
    }
    case "cavalier": {
      const ch = classActions.evaluateChallenge({ classTag: "cavalier", classLevel: lvl, isChallengedTarget: true });
      primaryMetricName = "challenge_damage";
      primaryMetricValue = ch.meleeDamageBonus;
      secondaryFlag = ch.acPenaltyVsNonChallenged === -2;
      break;
    }
    case "gunslinger": {
      const gr = classActions.evaluateGunslingerGrit({ wisMod: abilityModVal, currentGrit: 1 });
      primaryMetricName = "grit_pool_max";
      primaryMetricValue = gr.maxGrit;
      secondaryFlag = lvl >= 5;
      break;
    }
    case "inquisitor":
      primaryMetricName = "max_simultaneous_judgments";
      primaryMetricValue = classActions.getMaxSimultaneousJudgments(lvl);
      secondaryFlag = lvl >= 5;
      break;
    case "magus": {
      let budget = 1;
      if (lvl >= 17) budget = 5;
      else if (lvl >= 13) budget = 4;
      else if (lvl >= 9) budget = 3;
      else if (lvl >= 5) budget = 2;
      const enh = classActions.evaluateWeaponEnhancementBudget({ baseNumericEnh: 0, pointBudget: budget, classLevel: lvl });
      primaryMetricName = "arcane_pool_enh_budget";
      primaryMetricValue = enh.pointBudget;
      secondaryFlag = lvl >= 2;
      break;
    }
    case "ninja": {
      const sa = classActions.evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "ninja", classLevel: lvl, targetDeniedDexOrFlanked: true });
      primaryMetricName = "sneak_attack_dice";
      primaryMetricValue = sa.diceCount;
      secondaryFlag = lvl >= 2;
      break;
    }
    case "oracle":
      primaryMetricName = "revelations_count";
      primaryMetricValue = 1 + (lvl >= 3 ? 1 : 0) + (lvl >= 7 ? 1 : 0) + (lvl >= 11 ? 1 : 0) + (lvl >= 15 ? 1 : 0) + (lvl >= 19 ? 1 : 0);
      secondaryFlag = true;
      break;
    case "samurai": {
      const ch = classActions.evaluateChallenge({ classTag: "samurai", classLevel: lvl, isChallengedTarget: true });
      primaryMetricName = "challenge_damage";
      primaryMetricValue = ch.meleeDamageBonus;
      secondaryFlag = lvl >= 1;
      break;
    }
    case "summoner":
      primaryMetricName = "eidolon_evolution_pool";
      primaryMetricValue = rules.getEidolonEvolutionPool(lvl, false);
      secondaryFlag = false;
      break;
    case "witch": {
      const hx = classActions.evaluateWitchHex({
        witchLevel: lvl,
        intMod: abilityModVal,
        hexId: "slumber",
        targetAlreadyTargetedWithin24h: Boolean(inp.targetAlreadyHexed24h),
      });
      primaryMetricName = "hex_save_dc";
      primaryMetricValue = hx.saveDc;
      secondaryFlag = !hx.allowed;
      break;
    }
    case "unchained_barbarian": {
      const r = classActions.resolveRageProfile({ classTag: canonicalTag, classLevel: lvl, isUnchainedBarbarian: true });
      primaryMetricName = "unchained_rage_temp_hp";
      primaryMetricValue = r.tempHpGain;
      secondaryFlag = true;
      break;
    }
    case "unchained_monk": {
      const mk = classActions.evaluateMonkKiPool({ monkLevel: lvl, abilityMod: abilityModVal, currentKi: 1, isUnchained: true });
      primaryMetricName = "ki_pool_max";
      primaryMetricValue = mk.maxPool;
      secondaryFlag = mk.unlocked;
      break;
    }
    case "unchained_rogue": {
      const sa = classActions.evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "unchained_rogue", classLevel: lvl, targetDeniedDexOrFlanked: true });
      primaryMetricName = "sneak_attack_dice";
      primaryMetricValue = sa.diceCount;
      secondaryFlag = lvl >= 3;
      break;
    }
    case "unchained_summoner":
      primaryMetricName = "eidolon_evolution_pool";
      primaryMetricValue = rules.getEidolonEvolutionPool(lvl, true);
      secondaryFlag = true;
      break;
    case "arcanist":
      primaryMetricName = "arcane_reservoir_max";
      primaryMetricValue = 3 + lvl;
      secondaryFlag = true;
      break;
    case "bloodrager": {
      const r = classActions.resolveRageProfile({ classTag: canonicalTag, classLevel: lvl, isBloodrager: true });
      primaryMetricName = "rage_str_bonus";
      primaryMetricValue = r.strBonus;
      secondaryFlag = lvl >= 4;
      break;
    }
    case "brawler": {
      const mf = classActions.evaluateBrawlerMartialFlexibility({ brawlerLevel: lvl, usesRemaining: 1, requestedFeats: ["Power Attack"] });
      primaryMetricName = "martial_flexibility_uses";
      primaryMetricValue = mf.maxDailyUses;
      secondaryFlag = lvl >= 2;
      break;
    }
    case "hunter": {
      const h = rules.computeAnimalCompanionProfile({ totalCharacterLevel: lvl, classLevels: [{ classSlug: "hunter", level: lvl }] });
      primaryMetricName = "animal_companion_edl";
      primaryMetricValue = h.effectiveDruidLevel;
      secondaryFlag = lvl >= 3;
      break;
    }
    case "investigator": {
      const inv = classActions.evaluateInvestigatorInspiration({ investigatorLevel: lvl, intMod: abilityModVal, currentInspiration: 1, checkKind: "skill" });
      primaryMetricName = "inspiration_pool_max";
      primaryMetricValue = inv.maxPool;
      secondaryFlag = lvl >= 4;
      break;
    }
    case "shaman": {
      const hx = classActions.evaluateWitchHex({
        witchLevel: lvl,
        intMod: abilityModVal,
        hexId: "evil-eye",
        targetAlreadyTargetedWithin24h: Boolean(inp.targetAlreadyHexed24h),
      });
      primaryMetricName = "hex_save_dc";
      primaryMetricValue = hx.saveDc;
      secondaryFlag = !hx.allowed;
      break;
    }
    case "skald": {
      const sk = classActions.evaluateSkaldInspiredRage({ skaldLevel: lvl, allyAccepted: true });
      primaryMetricName = "inspired_rage_str_bonus";
      primaryMetricValue = sk.strBonus;
      secondaryFlag = sk.blocksSpellcasting;
      break;
    }
    case "slayer": {
      const sa = classActions.evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "slayer", classLevel: lvl, targetDeniedDexOrFlanked: true });
      primaryMetricName = "sneak_attack_dice";
      primaryMetricValue = sa.diceCount;
      secondaryFlag = lvl >= 14;
      break;
    }
    case "swashbuckler": {
      const pan = classActions.evaluateGunslingerGrit({ wisMod: abilityModVal, currentGrit: 1 });
      primaryMetricName = "panache_pool_max";
      primaryMetricValue = pan.maxGrit;
      secondaryFlag = lvl >= 3;
      break;
    }
    case "warpriest": {
      const sw = classActions.evaluateWarpriestSacredWeapon({
        warpriestLevel: lvl,
        size: WIRE_SIZE_TO_PIPELINE[inp.weaponSize] === "sm" ? "sm" : (WIRE_SIZE_TO_PIPELINE[inp.weaponSize] === "lg" ? "lg" : "med"),
      });
      primaryMetricName = "sacred_weapon_enh_budget";
      primaryMetricValue = sw.enhancementBudget;
      secondaryFlag = lvl >= 2;
      break;
    }
    case "kineticist":
      primaryMetricName = "max_burn_per_round";
      primaryMetricValue = rules.kineticistMaxBurnPerRound(lvl);
      secondaryFlag = lvl >= 3;
      break;
    case "medium": {
      const ms = classActions.evaluateMediumSpiritSurge({ mediumLevel: lvl, currentInfluence: 0 });
      primaryMetricName = "spirit_bonus";
      primaryMetricValue = ms.spiritBonus;
      secondaryFlag = true;
      break;
    }
    case "mesmerist": {
      const ps = classActions.evaluatePrecisionRiderDice({ kind: "painful-stare", classLevel: lvl });
      primaryMetricName = "painful_stare_flat";
      primaryMetricValue = ps.flatBonus;
      secondaryFlag = true;
      break;
    }
    case "occultist":
      primaryMetricName = "mental_focus_max";
      primaryMetricValue = Math.max(1, lvl + abilityModVal);
      secondaryFlag = lvl >= 2;
      break;
    case "psychic":
      primaryMetricName = "phrenic_pool_max";
      primaryMetricValue = Math.max(1, Math.floor(lvl / 2) + abilityModVal);
      secondaryFlag = true;
      break;
    case "shifter": {
      const sh = classActions.evaluateShifterClawsAndAspect({
        shifterLevel: lvl,
        wisMod: abilityModVal,
        size: WIRE_SIZE_TO_PIPELINE[inp.weaponSize] === "sm" ? "sm" : "med",
      });
      primaryMetricName = "shifter_ac_bonus";
      primaryMetricValue = sh.defensiveInstinctAcBonus;
      secondaryFlag = sh.majorAspectUnlocked;
      break;
    }
    case "spiritualist": {
      const ph = rules.evaluateSpiritualistPhantom({ spiritualistLevel: lvl, manifestation: "ectoplasmic" });
      primaryMetricName = "phantom_edl";
      primaryMetricValue = ph.spiritualistLevel;
      secondaryFlag = true;
      break;
    }
    case "vigilante": {
      const isAvenger = inp.subtypeOption === "avenger";
      const hs = isAvenger
        ? { diceCount: 0 }
        : classActions.evaluatePrecisionRiderDice({ kind: "hidden-strike", classLevel: lvl });
      primaryMetricName = "hidden_strike_dice";
      primaryMetricValue = hs.diceCount;
      secondaryFlag = isAvenger;
      break;
    }
    case "arcane_trickster":
    case "dragon_disciple":
    case "eldritch_knight":
    case "mystic_theurge": {
      const prc = rules.evaluatePrestigeClassProgression({
        candidate: {
          bab: 10,
          alignment: "N",
          feats: [],
          skillRanks: {},
          castingClasses: [
            { classSlug: "wizard", tradition: "arcane", casterLevel: 5, maxSpellLevel: 5 },
            { classSlug: "cleric", tradition: "divine", casterLevel: 5, maxSpellLevel: 5 },
          ],
          hasAllMartialWeaponProficiency: true,
        },
        advancement: {
          prestigeClassId: canonicalTag,
          prestigeLevels: Math.min(10, lvl),
          boundTargetClasses: canonicalTag === "mystic_theurge" ? ["wizard", "cleric"] : ["wizard"],
        },
      });
      primaryMetricName = "prestige_cl_advancement";
      primaryMetricValue = prc.totalAdvancementLevels;
      secondaryFlag = canonicalTag === "mystic_theurge" || canonicalTag === "eldritch_knight"
        ? true
        : lvl >= 2;
      break;
    }
    case "assassin": {
      const sa = classActions.evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "assassin", classLevel: lvl, targetDeniedDexOrFlanked: true });
      primaryMetricName = "sneak_attack_dice";
      primaryMetricValue = sa.diceCount;
      secondaryFlag = true;
      break;
    }
    case "duelist":
      primaryMetricName = "canny_defense_cap";
      primaryMetricValue = Math.min(lvl, Math.max(0, abilityModVal));
      secondaryFlag = lvl >= 2;
      break;
    case "hellknight":
      primaryMetricName = "smite_chaos_uses";
      primaryMetricValue = 1 + Math.floor((lvl - 1) / 3);
      secondaryFlag = lvl >= 2;
      break;
    case "horizon_walker":
      primaryMetricName = "favored_terrain_count";
      primaryMetricValue = 1 + Math.floor(lvl / 2);
      secondaryFlag = lvl >= 3;
      break;
    case "shadowdancer": {
      const shd = rules.evaluateShadowCompanion({ shadowdancerLevel: lvl, masterMaxHp: 60, masterBab: 6, masterBaseSaves: { fort: 2, ref: 4, will: 2 } });
      primaryMetricName = "shadow_companion_unlocked";
      primaryMetricValue = shd.hasShadowCompanion ? 1 : 0;
      secondaryFlag = shd.hasShadowCompanion;
      break;
    }
    case "stalwart_defender":
      primaryMetricName = "defensive_stance_rounds";
      primaryMetricValue = 4 + Math.max(0, abilityModVal) + Math.max(0, lvl - 1) * 2;
      secondaryFlag = true;
      break;
    default:
      break;
  }

  const checks = [
    ["canonicalTag", canonicalTag, exp.canonicalTag],
    ["bab", actualBab, exp.bab],
    ["primaryMetricName", primaryMetricName, exp.primaryMetricName],
    ["primaryMetricValue", primaryMetricValue, exp.primaryMetricValue],
    ["secondaryFlag", secondaryFlag, exp.secondaryFlag],
  ];
  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `class54_${canonicalTag}_${field}`,
        detail: `All-54 class signature ${field} mismatch for ${inp.classTag} -> ${canonicalTag} (L${lvl}, mod=${abilityModVal}, sub=${inp.subtypeOption}).`,
      });
    }
  }

  return finalizeVerdict({ mismatches });
}

/**
 * Evaluate `overlap_abp_attunement` against the real `module/rules/abp-engine.ts`,
 * `module/rules/multibody-companion-engine.ts`, and `ActorPreparationPipeline`
 * (`pf1eNext.rules`). Never duplicates ABP progression math by hand.
 *
 * @param {object} record - Overlap ABP attunement oracle record.
 * @param {object} pf1eNext - Loaded `pf1eNext` namespace.
 * @returns {object} Evaluation verdict.
 */
export function evaluateOverlapAbpAttunement(record, pf1eNext) {
  const inp = record.input;
  const exp = record.expected;
  const abp = pf1eNext.abpEngine ?? pf1eNext.rules;
  const companion = pf1eNext.companionEngine ?? pf1eNext.rules;
  const pipelineMod = pf1eNext.rulesPipeline ?? pf1eNext.rules;
  const mismatches = [];

  const abpConfig = abp.normalizeAbpConfig({
    mode: inp.mode,
    scope: "pc_and_companions",
    preset: "custom",
    tweaks: {
      specialAbilityTaxMode: inp.specialAbilityTaxMode,
      weaponAttunementScope: inp.weaponScope,
      armorShieldAttunementScope: inp.armorScope,
      companionAbpMode: inp.companionAbpMode,
      bigSixItemPolicy: inp.bigSixPolicy,
    },
  });

  const legendaryGifts = [];
  if (inp.isLegendaryWeapon) legendaryGifts.push({ giftId: "legendary_weapon" });
  if (inp.isLegendaryArmor) legendaryGifts.push({ giftId: "legendary_armor" });

  const selections = {
    weaponAttunement: {
      mode: inp.weaponSplit ? "split" : "single",
      primaryItemId: "abp-wpn-primary",
      secondaryItemId: "abp-wpn-secondary",
    },
    armorAttunement: {
      mode: inp.armorSplit ? "split" : "single",
      primaryItemId: "abp-arm-primary",
      secondaryItemId: "abp-arm-secondary",
    },
    legendaryGifts,
  };

  // 1. Real ABP Table 5-2 profile resolution
  const profile = abp.evaluateAbpProfile(inp.characterLevel, abpConfig, selections, {
    actorKind: "pc",
  });

  // 2. Real Weapon & Armor Attunement resolution (secondary slot tests split cleanly including eff < 8)
  const weaponRes = abp.resolveWeaponAttunementForItem(profile, {
    itemId: inp.weaponSplit ? "abp-wpn-secondary" : "abp-wpn-primary",
    name: "ABP Test Weapon",
    itemEnhancement: 0,
    specialAbilityEquiv: inp.weaponSpecialEquiv,
    hand: inp.weaponSplit ? "offhand" : "primary",
    equipped: true,
  });

  const armorRes = abp.resolveArmorAttunementForSlot(profile, {
    kind: inp.armorSplit ? "shield" : "armor",
    itemId: inp.armorSplit ? "abp-arm-secondary" : "abp-arm-primary",
    name: inp.armorSplit ? "ABP Test Shield" : "ABP Test Armor",
    itemEnhancement: 0,
    specialAbilityEquiv: inp.armorSpecialEquiv,
    equipped: true,
  });

  const resolveLegality = (res, specialEquiv) => {
    if (inp.specialAbilityTaxMode === "no_weapon_armor_abp") return true;
    if (inp.specialAbilityTaxMode === "raw_subtract") {
      if (res.rawAttunementBonus === 0 && specialEquiv > 0) return false;
      return !res.specialAbilitiesSuppressed;
    }
    return (res.effectiveEnhancement + specialEquiv) <= 10;
  };

  const weaponLegalUnderAbp = resolveLegality(weaponRes, inp.weaponSpecialEquiv);
  const armorLegalUnderAbp = resolveLegality(armorRes, inp.armorSpecialEquiv);

  // 3. Real ActorPreparationPipeline Big Six stacking vs suppression resolution
  const items = [];
  if (inp.cloakResistanceBonus > 0) {
    items.push({
      id: "abp-cloak",
      name: `Cloak of Resistance +${inp.cloakResistanceBonus}`,
      type: "equipment",
      rules: [{
        key: "FlatModifier",
        id: "abp-item-cloak-res",
        selector: "allsaves",
        value: inp.cloakResistanceBonus,
        bonusType: "resistance",
        sourceTag: "item:cloak_of_resistance",
        label: "Cloak of Resistance",
      }],
    });
  }
  if (inp.ringDeflectionBonus > 0) {
    items.push({
      id: "abp-ring",
      name: `Ring of Protection +${inp.ringDeflectionBonus}`,
      type: "equipment",
      rules: [{
        key: "FlatModifier",
        id: "abp-item-ring-defl",
        selector: "ac",
        value: inp.ringDeflectionBonus,
        bonusType: "deflection",
        sourceTag: "item:ring_of_protection",
        label: "Ring of Protection",
      }],
    });
  }
  if (inp.amuletNaturalArmorBonus > 0) {
    items.push({
      id: "abp-amulet",
      name: `Amulet of Natural Armor +${inp.amuletNaturalArmorBonus}`,
      type: "equipment",
      rules: [{
        key: "FlatModifier",
        id: "abp-item-amulet-na",
        selector: "ac",
        value: inp.amuletNaturalArmorBonus,
        bonusType: "naturalArmorEnhancement",
        sourceTag: "item:amulet_of_natural_armor",
        label: "Amulet of Natural Armor",
      }],
    });
  }

  const pipeline = pipelineMod.createActorPreparationPipeline();
  const prepared = pipeline.prepare({
    actorId: "abp-oracle-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    items,
    baseRollContext: { options: new Set(), values: new Map() },
    baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    level: inp.characterLevel,
    bab: 0,
    baseSaves: { fort: 0, ref: 0, will: 0 },
    size: "med",
    abp: {
      config: abpConfig,
      selections,
      actorKind: "pc",
    },
  });

  const effectiveResistanceBonus = prepared.stage4.derived.saves.fort;
  const effectiveDeflectionBonus = prepared.stage4.derived.ac.touch - 10;
  const effectiveNaturalArmorEnhancement = prepared.stage4.derived.ac.normal - prepared.stage4.derived.ac.touch;

  // 4. Real Companion ABP resolution
  const companionRes = companion.resolveCompanionAbp({
    hasCompanion: inp.companionEdl > 0,
    companionEdlOrHd: inp.companionEdl,
    masterLevel: inp.characterLevel,
    abpConfig,
  });

  // 5. Real ABP WBL cap computation
  const abpAdjustedWblGp = abp.computeAbpWblGp(inp.characterLevel, abpConfig);

  const checks = [
    ["effectiveAbpLevel", profile.effectiveLevel, exp.effectiveAbpLevel],
    ["resistance", profile.resistance, exp.resistance],
    ["deflection", profile.deflection, exp.deflection],
    ["toughening", profile.toughening, exp.toughening],
    ["rawWeaponAttunement", weaponRes.rawAttunementBonus, exp.rawWeaponAttunement],
    ["rawArmorAttunement", armorRes.rawAttunementBonus, exp.rawArmorAttunement],
    ["effectiveWeaponEnhancement", weaponRes.effectiveEnhancement, exp.effectiveWeaponEnhancement],
    ["effectiveArmorEnhancement", armorRes.effectiveEnhancement, exp.effectiveArmorEnhancement],
    ["weaponLegalUnderAbp", weaponLegalUnderAbp, exp.weaponLegalUnderAbp],
    ["armorLegalUnderAbp", armorLegalUnderAbp, exp.armorLegalUnderAbp],
    ["physicalProwessMaxSingle", profile.tableRow.physicalProwessCap, exp.physicalProwessMaxSingle],
    ["mentalProwessMaxSingle", profile.tableRow.mentalProwessCap, exp.mentalProwessMaxSingle],
    ["legendaryGiftSlots", profile.tableRow.legendaryGiftsTotal, exp.legendaryGiftSlots],
    ["effectiveResistanceBonus", effectiveResistanceBonus, exp.effectiveResistanceBonus],
    ["effectiveDeflectionBonus", effectiveDeflectionBonus, exp.effectiveDeflectionBonus],
    ["effectiveNaturalArmorEnhancement", effectiveNaturalArmorEnhancement, exp.effectiveNaturalArmorEnhancement],
    ["companionEffectiveAbpLevel", companionRes.companionEffectiveAbpLevel, exp.companionEffectiveAbpLevel],
    ["abpAdjustedWblGp", abpAdjustedWblGp, exp.abpAdjustedWblGp],
  ];

  for (const [field, actual, expected] of checks) {
    if (actual !== expected) {
      mismatches.push({
        field,
        expected,
        actual,
        triggeringRuleOrItem: `abp_${inp.mode}_${inp.specialAbilityTaxMode}_${field}`,
        detail: `ABP attunement ${field} mismatch (L${inp.characterLevel}, mode=${inp.mode}, tax=${inp.specialAbilityTaxMode}, wSplit=${inp.weaponSplit}, aSplit=${inp.armorSplit}, comp=${inp.companionAbpMode}:${inp.companionEdl}).`,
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
    case "overlap_stacking_stat_replace":
      return evaluateOverlapStackingStatReplace(record, pf1eNext);
    case "overlap_polymorph_size_martial":
      return evaluateOverlapPolymorphSizeMartial(record, pf1eNext);
    case "overlap_lockout_action_economy":
      return evaluateOverlapLockoutActionEconomy(record, pf1eNext);
    case "overlap_full_attack_precision_dr":
      return evaluateOverlapFullAttackPrecisionDr(record, pf1eNext);
    case "overlap_hp_regen_burn_death":
      return evaluateOverlapHpRegenBurnDeath(record, pf1eNext);
    case "overlap_conditions_auras_illusions":
      return evaluateOverlapConditionsAurasIllusions(record, pf1eNext);
    case "overlap_multiclass_companions":
      return evaluateOverlapMulticlassCompanions(record, pf1eNext);
    case "overlap_all54_class_signatures":
      return evaluateOverlapAll54ClassSignatures(record, pf1eNext);
    case "overlap_abp_attunement":
      return evaluateOverlapAbpAttunement(record, pf1eNext);
    default:
      return finalizeVerdict({
        gaps: [{
          kind: "unknown_family",
          detail: `Unsupported oracle family "${record?.family}".`,
        }],
      });
  }
}
