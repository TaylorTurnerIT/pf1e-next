/**
 * Class ID to label mapping.
 *
 * This is generated on world load by {@link pf1.utils.packs.generateClassIdMap()}
 *
 * If early access is desired, call the generator function instead.
 *
 * @type {Record<string,string>}
 */
export let classIdMap;

/**
 * @deprecated
 */
export async function getClassIDMap() {
  foundry.utils.logCompatibilityWarning(
    "pf1.utils.packs.getClassIDMap() is deprecated in favor of pf1.utils.packs.classIdMap and pf1.utils.packs.generateClassIdMap()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
  );

  return pf1.utils.packs.generateClassIdMap();
}

/**
 * Fetch mapping of class identifier to class name.
 *
 * Pre-loads and caches class ID map for better UX
 *
 * The result is cached in {@link pf1.utils.packs.classIdMap}
 *
 * @returns {Promise<Record<string,string>>}
 */
export async function generateClassIdMap() {
  if (classIdMap) return pf1.utils.packs.classIdMap;
  if (this.promise) return this.promise;

  const { promise, resolve } = Promise.withResolvers();
  this.promise = promise;

  console.debug("PF1 | Pre-caching class ID map");

  const packTypePriority = {
    world: 4_000,
    module: 3_000,
    system: 2_000,
  };

  // Sort packs by above criteria, higher priority last so they override earlier entries
  let packs = [...game.packs]
    .map((p) => ({
      pack: p,
      visible: p.visible ?? true,
      disabled: p.config.pf1?.disabled ?? false,
      sort: packTypePriority[p.metadata.packageType],
    }))
    .filter((p) => !p.disabled && p.visible && p.pack.metadata.type === "Item")
    .sort((a, b) => a.sort - b.sort);

  await Promise.all(packs.map((p) => p.pack.getIndex({ fields: ["system.tag", "system.subType"] })));

  // Only take packs with Just classes, assume first item being class is good enough for this
  packs = packs.filter((p) => p.pack.index.size > 0 && [...p.pack.index][0]?.type === "class");

  const classes = {};

  for (const { pack } of packs) {
    for (const entry of pack.index) {
      if (entry.system?.subType && !["base", "npc"].includes(entry.system?.subType || "base")) continue;

      const tag = entry.system?.tag;
      if (!tag) continue;

      classes[tag] = entry.name;
    }
  }

  pf1.utils.packs.classIdMap = classes;
  resolve(classes);
  return classes;
}
