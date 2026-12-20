/**
 * Class ID to label mapping.
 *
 * This is generated on world load by {@link pf1.utils.packs.generateClassCache()}
 *
 * If early access is desired, call the generator function instead.
 *
 * @type {Record<string,string>}
 */
import * as PF1CONST from "../const.mjs";

export let classes;

/**
 * Skill ID to label mapping
 *
 * This is generated on world load by {@link pf1.utils.packs.generateSkillCache()}
 *
 * If early access is desired, call the generator function instead.
 *
 * @type {Record<string,{label:string,reference:string}>}
 */
export let skills;

let classPromise, skillPromise;

/**
 * Generate class ID map
 *
 * @deprecated - Use {@link pf1.utils.packs.classes} and {@link pf1.utils.packs.generateClassCache()}. To be removed with PF1 v13.
 * @internal
 * @category Deprecated
 * @returns {ReturnType<typeof pf1.utils.packs.generateClassCache>}
 */
export async function getClassIDMap() {
  foundry.utils.logCompatibilityWarning(
    "pf1.utils.packs.getClassIDMap() is deprecated in favor of pf1.utils.packs.classes and pf1.utils.packs.generateClassCache()",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );

  return pf1.utils.packs.generateClassCache();
}

/**
 * Fetch mapping of class identifier to class name.
 *
 * Pre-loads and caches class ID map for better UX
 *
 * The result is cached in {@link pf1.utils.packs.classes}
 *
 * @internal
 * @returns {Promise<Record<string,string>>}
 */
export async function generateClassCache() {
  if (pf1.utils.packs.classes) return pf1.utils.packs.classes;
  if (classPromise) return classPromise;

  const { promise, resolve } = Promise.withResolvers();
  classPromise = promise;

  const packTypePriority = {
    world: 4_000,
    module: 3_000,
    system: 2_000,
  };

  const hiddenPacks = game.settings.get(PF1CONST.SYSTEM_ID, "hiddenCompendiums");

  // Sort packs by above criteria, higher priority last so they override earlier entries
  let packs = [...game.packs]
    .map((p) => ({
      pack: p,
      visible: p.visible ?? true,
      disabled: hiddenPacks.has(p.collection),
      sort: packTypePriority[p.metadata.packageType],
    }))
    .filter((p) => !p.disabled && p.visible && p.pack.metadata.type === "Item")
    .sort((a, b) => a.sort - b.sort);

  await Promise.all(packs.map((p) => p.pack.getIndex({ fields: ["system.tag", "system.subType"] })));

  // Only take packs with Just classes, assume first item being class is good enough for this
  packs = packs.filter((p) => {
    if (p.pack.index.size === 0) return false;
    const first = p.pack.index.values().next().value;
    return first.type === "class";
  });

  const classes = {};

  const conflicts = {};

  for (const { pack } of packs) {
    for (const entry of pack.index) {
      if (entry.system?.subType && !["base", "npc"].includes(entry.system?.subType || "base")) continue;
      if (entry.type !== "class") continue; // Ignore non-classes if they got here by accident

      const tag = entry.system?.tag;
      if (!tag) {
        console.warn('PF1 | Class "%s" lacks an identifier.\nUUID: %s', entry.name, entry.uuid);
        continue;
      }

      const exists = tag in classes;

      // Report conflicts only if they actually conflict
      if (!exists || entry.name !== classes[tag]) {
        conflicts[tag] ??= [];
        conflicts[tag].push(entry);
      }

      if (exists) continue;
      classes[tag] = entry.name;
    }
  }

  // Report conflicts
  for (const [tag, entries] of Object.entries(conflicts)) {
    if (entries.length > 1) {
      console.warn(
        'PF1 | Class identifier "%s" shared by multiple classes:\n -',
        tag,
        entries.map((e) => `${e.name} [${e.uuid}]`).join("\n - "),
      );
    }
    entries.length = 0;
  }

  pf1.utils.packs.classes = classes;
  resolve(classes);

  return classes;
}

/**
 * Fetch mapping for skill identifier to name.
 *
 * Pre-loads and caches skill ID map for better UX
 *
 * The result is cached in {@link pf1.utils.packs.skills}
 *
 * @internal
 * @returns {Promise<Record<string,string>>}
 */
export async function generateSkillCache() {
  if (pf1.utils.packs.skills) return pf1.utils.packs.skills;
  if (skillPromise) return skillPromise;

  const { promise, resolve } = Promise.withResolvers();
  skillPromise = promise;

  const skills = {};
  const systemId = game.system?.id || pf1.const.SYSTEM_ID;
  const normalizePackId = (pid) => (game.packs.has(pid) ? pid : String(pid).replace(/^pf1\./, `${systemId}.`));
  let { packs } = game.settings.get(PF1CONST.SYSTEM_ID, "skills");
  const configPacks = new Set([...packs].map(normalizePackId));
  packs = new Set(configPacks);

  // Ensure all standard skill names can be found
  packs.add(`${systemId}.skills-core`);
  packs.add(`${systemId}.skills-background`);
  packs.add(`${systemId}.skills-consolidated`);

  const extraPacks = configPacks.symmetricDifference(packs);

  packs = [...packs].map((pid) => game.packs.get(pid)).filter(Boolean);

  await Promise.all(packs.map((pack) => pack.getIndex({ fields: ["system.identifier", "system.grouping", "system.reference", "system.subskills"] })));

  for (const pack of packs) {
    for (const entry of pack.index) {
      const { identifier, grouping, reference = null, subskills = false } = entry.system ?? {};
      const id = grouping ? `${grouping}.${identifier}` : identifier;
      skills[id] ??= {
        label: entry.name,
        reference,
        grouping,
        identifier,
        subskills,
        pack: pack.metadata.id,
        extra: extraPacks.has(pack.metadata.id),
      };
    }
  }

  for (const skill of Object.values(skills)) {
    if (skill.grouping) {
      const grouping = skills[skill.grouping]?.label ?? skill.grouping;
      skill.fullName = _loc("PF1.Skill.SubskillLabel", { grouping, skill: skill.label });
    }
    else if (skill.subskills) {
      skill.fullName = _loc("PF1.Skill.AllSubskills", { grouping: skill.label });
    }
    else {
      skill.fullName = skill.label;
    }

    if (skill.extra) {
      skill.fullName += ` [${game.packs.get(skill.pack).metadata.label}]`;
    }
  }

  pf1.utils.packs.skills = skills;
  resolve(skills);
  return skills;
}

/**
 * Regenerate cache used by compendium browser for given document.
 *
 * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} doc
 * @returns {Promise<void>}
 */
export async function regenerateCache(doc) {
  let cache;
  if (this.pack) {
    cache = this.system._getCompendiumCache?.();
    if (cache) {
      return this.update({ flags: { [PF1CONST.SYSTEM_ID]: { cache } } }, { render: false });
    }
  }

  // Remove compendium cache when not in compendium or if pack cache would be empty
  if (this.flags?.["pf1-next"]?.cache || this.flags?.pf1?.cache) {
    const clearFlags = {};
    if (this.flags?.["pf1-next"]?.cache) clearFlags[PF1CONST.SYSTEM_ID] = { cache: _del };
    if (this.flags?.pf1?.cache) clearFlags.pf1 = { cache: _del };
    return this.update({ flags: clearFlags }, { render: false });
  }
}
