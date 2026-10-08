const LANGUAGE_RENAMES = {
  drowsign: "sakvroth",
};

/**
 * Mirgate languages
 *
 * @param {string[]} langs
 * @returns {string[] | void} - Updated language array, or nothing
 * @since PF1 vNEXT
 */
export function _migrateLanguages(langs) {
  if (!langs?.length) return;

  const newLangs = [];

  let updated = false;
  for (const oldId of langs) {
    if (oldId in pf1.config.languages) {
      newLangs.push(oldId);
    }
    else {
      const newId = LANGUAGE_RENAMES[oldId] || oldId;
      if (newId !== oldId) updated = true;
      newLangs.push(newId);
    }
  }

  if (updated) return newLangs;
}
