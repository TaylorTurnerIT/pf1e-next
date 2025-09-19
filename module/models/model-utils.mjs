/**
 * Prune data shared by most items.
 *
 * @param {object} data
 */
export function prune(data) {
  if (!data) return;

  // Identifier
  if (!data.tag) delete data.tag;
  // Tags
  if (!data.tags?.length) delete data.tags;

  // Changes
  if (data.changes?.length) {
    for (const ch of data.changes) pf1.components.ItemChange.pruneData(ch);
  } else {
    delete data.changes;
  }
  // Context notes
  if (!data.contextNotes?.length) delete data.contextNotes;
  //else data.contextNotes.forEach((cn) => pf1.components.ContextNote.pruneData(cn));
  // Script calls
  if (data.scriptCalls?.length) {
    for (const sc of data.scriptCalls) pf1.components.ItemScriptCall.pruneData(sc);
  } else {
    delete data.scriptCalls;
  }
  // Sources
  if (data.sources?.length) {
    for (const s of data.sources) pf1.models.components.SourceModel.pruneData(s);
  } else {
    delete data.sources;
  }

  // Change flags
  if (data.changeFlags) {
    for (const [key, value] of Object.entries(data.changeFlags)) {
      if (!value) delete data.changeFlags[key];
    }

    if (foundry.utils.isEmpty(data.changeFlags)) delete data.changeFlags;
  }

  // Armor proficiency
  if (!data.armorProf?.length) delete data.armorProf;
  // Weapon proficiency
  if (!data.weaponProf?.length) delete data.weaponProf;
  // Languages
  if (!data.languages?.length) delete data.languages;
  // Class skills
  if (!data.classSkills?.length) delete data.classSkills;

  // Dictionary & boolean flags
  if (data.flags) {
    if (foundry.utils.isEmpty(data.flags.boolean)) delete data.flags.boolean;
    if (foundry.utils.isEmpty(data.flags.dictionary)) delete data.flags.dictionary;
    if (foundry.utils.isEmpty(data.flags)) delete data.flags;
  }

  // Child links
  if (data.links) {
    for (const links of Object.values(data.links)) {
      if (!links?.length) continue;
      for (const link of links) {
        pf1.models.components.LinkModel.pruneData(link);
      }
    }

    if (foundry.utils.isEmpty(data.links?.children)) delete data.links.children;
    if (foundry.utils.isEmpty(data.links?.supplements)) delete data.links.supplements;
    if (foundry.utils.isEmpty(data.links)) delete data.links;
  }

  if (!data.creatureTypes?.length) delete data.creatureTypes;
  if (!data.creatureSubtypes?.length) delete data.creatureSubtypes;
  if (!data.classSkills?.length) delete data.classSkills;

  // Links
  if (foundry.utils.isEmpty(data.links)) delete data.links;

  // ER, DR, CI, DV, DI
  if (!data.dr?.length) delete data.dr;
  if (!data.eres?.length) delete data.eres;
  if (!data.di?.length) delete data.di;
  if (!data.ci?.length) delete data.ci;
  if (!data.dv?.length) delete data.dv;
}

/**
 * Apply common migrations to source data.
 *
 * @param {object} source
 */
export function migrate(source) {
  if (!source) return;

  // Context notes
  // @since ???
  if (source.contextNotes && !Array.isArray(source.contextNotes) && typeof source.contextNotes === "object") {
    source.contextNotes = Object.values(source.contextNotes);
  }

  // Flags
  // @since ???
  if (source.flags) {
    const bFlags = source.flags.boolean;
    if (Array.isArray(bFlags)) {
      source.flags.boolean = {};
      for (const flag of bFlags) {
        source.flags.boolean[flag] = true;
      }
    }

    // Convert tuple into record
    const dFlags = source.flags.dictionary;
    if (Array.isArray(dFlags)) {
      source.flags.dictionary = {};
      for (const [key, value] of dFlags) {
        source.flags.dictionary[key] = value;
      }
    }
  }

  // @since PF1 v9
  // Flatten tuple tags
  if (source.tags?.length) {
    if (typeof source.tags[0] !== "string") {
      source.tags = source.tags.flat();
    }
  }

  // @since PF1 v11
  // Uniform traits
  const traitKeys = ["armorProf", "languages", "weaponProf", "creatureTypes", "creatureSubtypes"];
  for (const key of traitKeys) {
    const trait = source[key];
    if (!trait) continue;
    const update = pf1.migrations._migrateAnyTrait(trait);
    if (update) source[key] = update;
  }

  // @since ??
  // Dwarf-like encumbrance to distinct no medium/heavy encumbrance
  if (source.changeFlags) {
    if (source.changeFlags.noEncumbrance) {
      source.changeFlags.noMediumEncumbrance ??= true;
      source.changeFlags.noHeavyEncumbrance ??= true;
    }
  }

  // @since PF1 vNEXT
  if (typeof source.classSkills === "object" && !Array.isArray(source.classSkills)) {
    source.classSkills = Object.entries(source.classSkills)
      .filter(([_, v]) => v)
      .map(([k]) => k);
  }

  // @since PF1 vNEXT
  if (source.changeFlags && !Array.isArray(source.changeFlags)) {
    const flags = new Set();
    for (const [k, v] of Object.entries(source.changeFlags)) {
      if (!v) continue;
      flags.add(k);
    }
    source.changeFlags = [...flags];
  }
}
