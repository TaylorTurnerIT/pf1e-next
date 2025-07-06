/**
 * Prune data shared by most items.
 *
 * @param {object} data
 */
export function pruneData(data) {
  if (!data) return;

  // Identifier
  if (!data.tag) delete data.tag;
  // Tags
  if (foundry.utils.isEmpty(data.tags)) delete data.tags;

  // Changes
  if (foundry.utils.isEmpty(data.changes)) delete data.changes;
  // Context notes
  if (foundry.utils.isEmpty(data.contextNotes)) delete data.contextNotes;
  // Script calls
  if (foundry.utils.isEmpty(data.scriptCalls)) delete data.scriptCalls;

  // Change flags
  if (data.changeFlags) {
    for (const [key, value] of Object.entries(data.changeFlags)) {
      if (!value) delete data.changeFlags[key];
    }

    if (foundry.utils.isEmpty(data.changeFlags)) delete data.changeFlags;
  }

  // Armor proficiency
  if (foundry.utils.isEmpty(data.armorProf)) delete data.armorProf;
  // Weapon proficiency
  if (foundry.utils.isEmpty(data.weaponProf)) delete data.weaponProf;
  // Languages
  if (foundry.utils.isEmpty(data.languages)) delete data.languages;
  // Class skills
  if (foundry.utils.isEmpty(data.classSkills)) delete data.classSkills;

  // Dictionary & boolean flags
  if (data.flags) {
    if (foundry.utils.isEmpty(data.flags.boolean)) delete data.flags.boolean;
    if (foundry.utils.isEmpty(data.flags.dictionary)) delete data.flags.dictionary;
    if (foundry.utils.isEmpty(data.flags)) delete data.flags;
  }

  // Child links
  if (data.links) {
    for (const links of Object.values(data.links)) {
      for (const link of links) {
        pf1.models.components.LinkModel.pruneData(link);
      }
    }

    if (foundry.utils.isEmpty(data.links?.children)) delete data.links.children;
    if (foundry.utils.isEmpty(data.links?.supplements)) delete data.links.supplements;
    if (foundry.utils.isEmpty(data.links)) delete data.links;
  }

  // Links
  if (foundry.utils.isEmpty(data.links)) delete data.links;
}
