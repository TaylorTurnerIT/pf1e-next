/**
 * @internal
 * @param {object} trait - Old trait form
 * @returns {Array<string>} - Migrated trait
 * @since PF1 v11
 */
export function _migrateAnyTrait(trait) {
  if (!trait) return null; // Missing
  if (Array.isArray(trait)) return null; // Already in final format

  const all = new Set();

  // Pull standard choices
  if (Array.isArray(trait.value) && trait.value.length > 0) {
    for (const v of trait.value) all.add(v);
  }

  // Convert older plain string custom traits to array
  if (typeof trait.custom === "string") {
    trait.custom
      = trait.custom
        ?.split(pf1.const.re.traitSeparator)
        .map((x) => x.trim())
        .filter(Boolean) ?? [];
  }

  // Pull custom choices
  if (Array.isArray(trait.custom) && trait.custom.length > 0) {
    for (const v of trait.custom) all.add(v);
  }

  return [...all].filter((e) => e?.length > 0);
}
