const ageFormulaCache = new Map();

/**
 * Generate formula for applying age category modifier to given ability score
 *
 * @experimental
 * @param {string} key - Ability key
 * @returns {string} - Formula
 */
export function getAgeFormula(key) {
  if (!pf1.config.abilities[key]) return "0";
  if (ageFormulaCache.has(key)) return ageFormulaCache.get(key);

  const ageCategories = Object.values(pf1.config.ageCategories);
  const ageCategoryIdentifier = pf1.config.physicalAbilityScores.has(key) ? "physical" : "mental";
  const ageLookup = ageCategories.map((c) => c.modifiers[key] || 0).join(", ");

  const formula = `lookup(@ageCategory.${ageCategoryIdentifier} + 1, 0, ${ageLookup})`;
  ageFormulaCache.set(key, formula);

  return formula;
}
