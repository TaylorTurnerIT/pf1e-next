import * as ae from "./ae-migration.mjs";
import { contextMarker, setMigratedVersion } from "./migration-utils.mjs";
import { materialChanges } from "./migration-data.mjs";
import * as actionMigration from "./action-migration.mjs";

/**
 * Migrate singular item document.
 *
 * @param {pf1.documents.ItemPF} item - Item document to update.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.commit=true] - Commit migrations to the backend database.
 * @param {boolean} [options.prune=false] - Should update prune data. This causes a larger update.
 * @param {boolean} [options.marker=true] - Should migration marker be added.
 * @param {Set<string>} [options.reservedIds] - Reserved IDs that item creation can not occupy
 * @param {boolean} [options._dryRun=true] - Internal use. Perform dry run even when not committing.
 * @returns {Promise<ReturnType<foundry.documents.modifyBatch> | Array<object> | null>} - Promise to updated documents, array of update operations, or null if no update was to be performed.
 */
export async function migrate(item, { commit = true, prune = false, marker = true, reservedIds, _dryRun = true } = {}) {
  const updates = [];

  const isRealDocument = item instanceof Item && !!item.id;

  if (!(item instanceof Item)) {
    item = new Item.implementation(item);
    commit = false;
  }

  const updateData = await _migrateData(item, { marker, prune });
  if (updateData === null) return;

  const { document: itemUpdate, effects: effectUpdates } = updateData;

  // Containers can be migrated only if they're real
  if (item.type === "container") {
    const containerUpdates = await _migrateContainer(item, { reservedIds });

    if (containerUpdates) {
      // Force system update on current item to clear container data
      // TODO: Make force replacement of system data more consistent
      if (!(itemUpdate.system instanceof foundry.data.operators.ForcedReplacement)) {
        const systemUpdate = foundry.utils.mergeObject(item.toObject(), itemUpdate.system, { applyOperators: true });
        itemUpdate.system = _replace(systemUpdate);
      }

      delete itemUpdate.system._pending.items;

      // Empty update would indicate need for cleanup without actual items in the container
      if (containerUpdates.data.length > 0) {
        updates.push(containerUpdates);
      }
    }
  }

  if (!foundry.utils.isEmpty(itemUpdate)) {
    if (!foundry.utils.isEmpty(itemUpdate.system?._pending)) {
      console.log("DEV!_pending:", itemUpdate.system?._pending);
    }

    itemUpdate._id = item.id;
    if (marker) setMigratedVersion(itemUpdate);

    updates.unshift({
      action: "update",
      documentName: "Item",
      updates: [itemUpdate],
      parent: item.parent,
      pack: item.pack,
      ...contextMarker(),
    });
  }

  if (effectUpdates.length) {
    updates.push({
      action: "update",
      documentName: "ActiveEffect",
      parent: item,
      updates: effectUpdates,
      ...contextMarker(),
    });
  }

  if (updates.length === 0) return null;

  // Do dry run if commit is disabled
  if (commit === false && _dryRun) {
    for (const op of updates) op.dryRun = true;
  }

  let res;
  if (commit || _dryRun) {
    res = await foundry.documents.modifyBatch(updates);
  }

  if (commit) {
    return res;
  } else {
    for (const op of updates) delete op.dryRun;
    return updates;
  }
}

/**
 * Primary item data migration.
 *
 * Migrate a single Item document to incorporate latest data model changes
 *
 * @param {pf1.documents.ItemPF} item - The item data to derive an update from
 * @param {object} [options] - Additional options
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {boolean} [options.prune=false] - Should data be pruned
 * @param {boolean} [options.mutate=false] - Should the data be mutated directly. Best for temporary documents. Can not handle container unfolding.
 * @returns {ItemMigrateDataResult | pf1.documents.ItemPF | null} - The update data to apply, the document itself if it was mutated directly, or null if nothing was changed.
 */
async function _migrateData(item, { marker = true, prune = false, mutate = false } = {}) {
  const actor = item.actor;

  // Ignore module types
  if (!game.system.documentTypes.Item[item.type]) return null;

  const origType = item.type;

  /** @type {UpdateData} */
  const updateData = { system: {} };
  /** @type {SystemData} */
  let systemUpdate = updateData.system;

  const isFragile = !foundry.utils.isEmpty(item.system?._pending);
  let mustReplace = prune || isFragile;

  const itemData = item.toObject();

  // Handle data models
  /** @type {foundry.abstract.TypeDataModel} */
  const model = CONFIG.Item.dataModels[item.type];
  if (prune || isFragile) {
    systemUpdate = itemData.system;
    model.pruneData(systemUpdate);
    updateData.system = systemUpdate;
  }

  await _migrateLinks(itemData, systemUpdate, { actor });
  _migrateLimitedUses(itemData, systemUpdate);
  _migrateMaterials(itemData, systemUpdate);
  _migrateDefaultAmmo(itemData, systemUpdate, updateData);
  _migrateChanges(itemData, systemUpdate);
  _migrateContextNotes(itemData, systemUpdate);
  _migrateProficiencies(itemData, systemUpdate);

  if (item.type === "loot" && item.system.subType === "ammo") {
    _migrateLootToAmmo(itemData, updateData, systemUpdate);
  }

  if (item.type === "class") {
    _migrateClassAssociationsToSupplements(itemData, systemUpdate, updateData);
  }

  // Migrate actions
  if (!foundry.utils.isEmpty(itemData.system.actions)) {
    const state = { itemData, item };

    // TODO: Avoid migrating actions just because they exist
    const actionUpdates = {};
    for (const [actionId, actionData] of Object.entries(itemData.system.actions)) {
      const newData = actionMigration.migrate(actionData, state);
      if (actionData._id !== actionId) newData._id = actionId; // Fix ID drift. Shouldn't be needed, but just in case.
      actionUpdates[actionId] = newData;
    }

    systemUpdate.actions = actionUpdates;
  }

  const effectUpdates = _migrateActiveEffects(itemData, { mutate });

  // Ensure type shift works
  if (origType !== updateData.type && !mustReplace) {
    updateData.system = foundry.utils.mergeObject(itemData.system, systemUpdate, { applyOperators: true });
    mustReplace = true;
  }

  if (mustReplace) {
    // Remove markers for pending migrations that are completed with forced replacement
    delete systemUpdate._pending?.actions;
    delete systemUpdate._pending?.contextNotes;
    delete systemUpdate._pending?.changes;
    delete systemUpdate._pending?.scripts;
    delete systemUpdate._pending?.preparation;
    if (foundry.utils.isEmpty(systemUpdate._pending)) {
      delete systemUpdate._pending;
    }

    // Actual replacement
    updateData.system = _replace(systemUpdate);
  }

  if (!foundry.utils.isEmpty(updateData.system?._pending)) {
    console.log("DEV!_pending:", updateData.system?._pending);
  }

  if (mutate) {
    item.updateSource(updateData);

    for (const effect of effectUpdates) {
      item.effects.get(effect._id).updateSource(effect);
    }

    return item;
  }

  // Return the migrated update data
  return {
    document: updateData,
    effects: effectUpdates,
  };
}

/**
 * Flatten Container tree to be part of the parent collection
 *
 * Exposed only for unit testing reasons.
 *
 * @internal
 * @param {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} container - Container document
 * @param {object} [options] - Additional options
 * @param {pf1.documents.ActorPF} [options.actor] - Parent actor
 * @param {string} [options.pack] - Pack ID
 * @param {Set<string>} [options.reservedIds] - Reserved IDs contained item creation can not use.
 * @returns {object | null} - Update data, or null if no update is needed
 * @since v10 & heavily revised with v12
 */
export async function _migrateContainer(container, { actor, pack, reservedIds = new Set() } = {}) {
  if (container.type !== "container") throw new Error("Invalid item");

  const ids = reservedIds;
  let collection = container.collection;
  // Adjust collection to index for packs
  if (collection instanceof foundry.documents.collections.CompendiumCollection) {
    collection = collection.index;
  }

  let embeddedItems = _getOldContainerContents(container);
  console.log("DEV!", { items: embeddedItems });
  if (embeddedItems === null) return null;

  console.debug('PF1 | Migration | Unfolding container "%s" [%s]', container.name, container.uuid);

  // Only items directly added by this container and not its children to avoid iterating too much
  const rootItems = [...embeddedItems];
  for (const item of rootItems) {
    _extractEmbeddedContainerContents(container, item, embeddedItems, ids, collection);
  }

  // Migrate the contents directly here to avoid needing it later.
  embeddedItems = embeddedItems.map((embeddedItemData) => {
    // Clear pending migration for items in newly created items
    delete embeddedItemData.system._pending?.items;

    const context = { parent: container.parent, pack: container.pack };

    const eItem = new Item.implementation(embeddedItemData, context);

    _migrateData(eItem, { prune: true, mutate: true });

    return eItem.toObject();
  });

  const updates = {
    action: "create",
    documentName: "Item",
    keepId: true,
    data: embeddedItems,
    parent: container.parent,
    pack: container.pack,
    ...contextMarker(),
  };

  return updates;
}

/**
 * Pull old container contents from item and add them to the provided items array.
 *
 * @param {pf1.documents.ItemPF | object} container
 * @param {object} item - Item data
 * @param {object[]} items - Array of items to create
 * @param {Set<string>} ids
 * @param {foundry.utils.Collection} collection
 * @param {number} [_depth] - Internal use only
 * @since PF1 vNEXT
 */
function _extractEmbeddedContainerContents(container, item, items, ids, collection, _depth = 0) {
  // Mark parent item
  foundry.utils.setProperty(item, "flags.pf1.container", container._id);

  // Inherit folder if outside of actors, otherwise delete folder
  if (collection instanceof foundry.abstract.EmbeddedCollection) {
    delete item.folder;
  } else {
    item.folder = container.folder?.id ?? container.folder;
  }

  // Ensure unique ID
  item._id = pf1.utils.internal.getUniqueId(collection, item._id, ids);
  ids.add(item._id);

  if (item.type !== "container") return;

  const embeddedContainedItems = _getOldContainerContents(item);
  if (embeddedContainedItems === null) return;

  for (const embeddedItem of embeddedContainedItems) {
    _extractEmbeddedContainerContents(item, embeddedItem, items, ids, collection, _depth + 1);
    items.push(embeddedItem);
  }
}

/**
 * Get Container contents needing migration
 *
 * Retrieves items previously stored in `system.items` or `system.inventoryItems`
 *
 * @param {object} container - Container item data
 * @returns {pf1.documents.ItemData[] | null} - Data for contained items, null if no data was found
 * @since PF1 vNEXT
 */
function _getOldContainerContents(container) {
  // Convert to temporary document to invoke migrateData()
  if (!(container instanceof Item)) {
    container = new Item.implementation(foundry.utils.deepClone(container));
  }

  return container.system.toObject()._pending?.items ?? null;
}

/* ----- Migration of Item parts ----- */

/**
 * Migrate `links`
 *
 * @remarks
 * - Directly modifies `systemUpdate` for updates.
 *
 * @param {pf1.documents.ItemData} itemData - Item data
 * @param {object} systemUpdate - System update data
 * @param {object} options - Additional options
 * @param {pf1.documents.ActorPF} [options.actor] - Actor document, needed for some conversions
 * @returns {Promise<void>}
 */
async function _migrateLinks(itemData, systemUpdate, { actor }) {
  const linkData = itemData.system.links;
  if (!linkData) return;

  for (const [linkType, oldLinks] of Object.entries(linkData)) {
    if (!oldLinks) continue; // v14 can cause values to be undefined

    let updated = false;
    const links = foundry.utils.deepClone(oldLinks);

    for (const link of links) {
      if (actor && link.uuid?.includes("Actor.")) {
        let linked = await fromUuid(link.uuid, { relative: actor });
        // Attempt to recover bad links to other actors
        if (linked?.actor) {
          // Attempt to adjust owned item
          if (linked.actor !== actor) linked = actor.items.get(linked.id);
          const newLink = linked?.getRelativeUUID(actor);
          // Successful recovery?
          if (linked && newLink !== link.uuid) {
            link.uuid = newLink;
            updated = true;
          }
        }
      }

      // Transform non-relative UUIDs to new format
      if (link.uuid?.[0] !== "." && link.uuid) {
        const uuid = pf1.utils.internal.uniformUuid(link.uuid, actor);
        if (link.uuid !== uuid) {
          link.uuid = uuid;
          updated = true;
        }
      }

      // Handle moved compendium content
      if (link.uuid) {
        const movedUuid = pf1.migrations.moved[link.uuid];
        if (movedUuid) {
          link.uuid = movedUuid;
          updated = true;
        }
      }

      // Clear out invalid links with no uuid or no info at all
      if (Object.keys(link).length === 0 || !link.uuid) {
        link._delete = true;
        updated = true;
      }
    }

    if (updated) {
      foundry.utils.setProperty(
        systemUpdate,
        `links.${linkType}`,
        links.filter((i) => i._delete !== true)
      );
    }
  }
}

/**
 * Migrate single use in non-physical items to singular charge
 *
 * This was previously incorrectly allowed.
 *
 * @remarks
 * - Directly modifies `systemUpdate` for updates.
 *
 * @param {object} itemData
 * @param {object} systemUpdate
 * @since PF1 v10
 */
function _migrateLimitedUses(itemData, systemUpdate) {
  // Only physical items have single use, convert use cases to 1 charge
  const model = CONFIG.Item.dataModels[itemData.type];
  const isPhysical = model?.metadata?.isPhysical ?? false;

  if (isPhysical) return;

  if (itemData.system.uses?.per === "single") {
    foundry.utils.setProperty(systemUpdate, "uses.per", "charges");
    foundry.utils.setProperty(systemUpdate, "uses.maxFormula", "1");
  }
}

/**
 * Migrate material IDs and incorrect use of materials.
 *
 * @remarks
 * - Directly modifies `systemUpdate` for updates.
 *
 * @param {pf1.documents.ItemData} itemData
 * @param {object} systemUpdate
 */
function _migrateMaterials(itemData, systemUpdate) {
  for (const materialPath of ["material", "armor.material"]) {
    /** @type {MaterialData} */
    const material = foundry.utils.getProperty(itemData.system, materialPath);
    if (!material) continue;

    // Convert incorrect material addon data
    const tg = "throneglass";
    // Weapon
    let addons = material.addon ?? [];
    if (addons?.length) {
      // Throneglass addon to main material
      // Since PF1 v10.3
      if (addons.includes(tg)) {
        addons = addons.filter((ma) => ma !== tg);
        foundry.utils.setProperty(systemUpdate, `system.${materialPath}.addon`, addons);

        if (!itemData.system.material?.normal?.value) {
          foundry.utils.setProperty(systemUpdate, `system.${materialPath}.normal.value`, tg);
        }
      }
    }

    // Convert material IDs
    // Since PF1 v10.5
    if (addons?.some((ma) => materialChanges[ma] !== undefined)) {
      foundry.utils.setProperty(
        systemUpdate,
        `${materialPath}.addon`,
        addons.map((ma) => materialChanges[ma] ?? ma)
      );
    }

    const newMat = materialChanges[material?.normal?.value];
    if (newMat) {
      foundry.utils.setProperty(systemUpdate, `${materialPath}.normal.value`, newMat);
    }
  }
}

/**
 * Migrate default ammo from flags to system data
 *
 * @remarks
 * - Directly modifies both `systemUpdate` and `itemUpdate`
 *
 * @param {pf1.documents.ItemData} itemData
 * @param {object} systemUpdate
 * @param {object} itemUpdate
 */
function _migrateDefaultAmmo(itemData, systemUpdate, itemUpdate) {
  const ammoId = itemData.flags?.pf1?.defaultAmmo;
  if (ammoId === undefined) return;

  if (!itemData.system?.ammo?.default) {
    foundry.utils.setProperty(systemUpdate, "system.ammo.default", ammoId);
  }
  foundry.utils.setProperty(itemUpdate, "flags.pf1.defaultAmmo", _del);
}

/**
 * Migrate Change operators and targets
 *
 * @remarks
 * - Directly modifies `systemUpdate`
 *
 * @param {object} itemData
 * @param {object} systemUpdate
 * @since PF1 vNEXT
 */
function _migrateChanges(itemData, systemUpdate) {
  if (!itemData.system.changes) return;

  const operatorMap = { "+": "add", "=": "set", script: "add" };

  for (const [key, change] of Object.entries(itemData.system.changes)) {
    if (change.operator in operatorMap) {
      foundry.utils.setProperty(systemUpdate, `changes.${key}.operator`, operatorMap[change.operator]);
    }

    // concn.bookId -> concentration.book.bookId
    if (change.target?.startsWith("concn.")) {
      const target = change.target.split(".");
      const newTarget = ["concentration", "book", target.at(-1)].join(".");
      foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, newTarget);
    }
    // Replace targets with .subSkills. for ones without
    // @since PF1 v10
    else if (change.target?.includes(".subSkills.")) {
      const newTarget = change.target.replace(".subSkills.", ".");
      foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, newTarget);
    }

    // Remove use of penalty modifier type
    // @since PF1 v10
    if (change.type === "penalty") {
      // Convert the special ability score case to specific target
      if (change.target?.length) {
        foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, `${change.target}Pen`);
      }
      foundry.utils.setProperty(systemUpdate, `changes.${key}.type`, "untyped");
    }
  }
}

/**
 * Migrate sim/mar to simple/martial
 *
 * @remarks
 * - Directly modifies `systemUpdate`
 *
 * @param {object & { system: { weaponProf: Array<WeaponProficiency>} }} itemData
 * @param {object} systemUpdate
 * @since PF1 v10
 */
function _migrateProficiencies(itemData, systemUpdate) {
  const wprof = itemData.system.weaponProf;

  if (!wprof?.length) return;

  const wprofmap = {
    sim: "simple",
    mar: "martial",
  };

  const oldKeys = new Set(Object.keys(wprofmap));
  if (wprof.some((p) => oldKeys.has(p))) {
    foundry.utils.setProperty(
      systemUpdate,
      "system.weaponProf",
      wprof.map((p) => wprofmap[p] || p)
    );
  }
}

/**
 * Migrate context notes.
 *
 * Swaps skill targets with .subSkills. to ones without
 *
 * @param {object & { system: { contextNotes: Record<string, pf1.models.components.ContextNoteData> } } } itemData
 * @param {object} systemUpdate
 * @since PF1 v10
 */
function _migrateContextNotes(itemData, systemUpdate) {
  if (!itemData.system?.contextNotes) return;

  for (const [key, note] of Object.entries(itemData.system.contextNotes)) {
    if (!note.target) continue;

    if (/^skill\..+\.subSkills\..+$/.test(note.target)) {
      const newTarget = note.target.replace(".subSkills.", ".");
      foundry.utils.setProperty(systemUpdate, `system.contextNotes.${key}.target`, newTarget);
    }
  }
}

/**
 * Merge class associations to supplements
 *
 * With the removal on `classAssociations` is up to supplements and their level to
 * handle this data now.
 *
 * @param {ItemData} itemData - Item data
 * @param {SystemData} systemUpdate - System update data
 *
 * @since PF1 vNEXT
 */
function _migrateClassAssociationsToSupplements(itemData, systemUpdate) {
  const classAssociations = itemData.system?._pending?.classAssociations;
  if (!Array.isArray(classAssociations)) return;

  systemUpdate.links ??= {};
  const supplements = systemUpdate.links?.supplements ?? [];
  systemUpdate.links.supplements = [...supplements, ...classAssociations];
  foundry.utils.setProperty(systemUpdate, "_pending.classAssociations", _del);
}

/**
 * Migrate active effects in item data
 *
 * @internal
 * @param {pf1.documents.ItemData} itemData - Item data
 * @param {object} [options] - Additional options
 * @param {boolean} [options.mutate] - Should the data be mutated directly.
 * @returns {object[]} - Effect updates
 */
function _migrateActiveEffects(itemData, { mutate = false } = {}) {
  const effects = itemData.effects ?? [];

  const itemType = itemData.type;

  const updates = mutate ? effects : [];

  for (const effect of effects) {
    const originalEffectType = effect.type || "base";

    const updated = false;
    const effectUpdate = mutate ? effect : {};

    // Convert method of tracker identification
    if (itemType === "buff" && effect.flags?.pf1?.tracker && originalEffectType === "base") {
      effectUpdate.type = "buff";
      foundry.utils.setProperty(effectUpdate, "flags.pf1.tracker", _del);
    }

    // Flags initiative duration to system data
    const duration = effect.flags?.pf1?.duration;
    if (duration) {
      // Transfer initiative value to system data
      const init = effect.flags?.pf1?.duration?.initiative;
      if (init !== undefined && effect.system?.initiative === undefined) {
        foundry.utils.setProperty(effectUpdate, "system.initiative", init);
      }

      // End timing
      const endTiming = effect.flags?.pf1?.duration?.end;
      if (endTiming !== undefined && !effect.system?.end) {
        foundry.utils.setProperty(effectUpdate, "system.end", endTiming);
      }

      foundry.utils.setProperty(effectUpdate, "flags.pf1.duration", _del);
    }

    if (!foundry.utils.isEmpty(effectUpdate) && mutate === false) {
      if (effectUpdate.type && originalEffectType !== effectUpdate.type) {
        effectUpdate.system = _replace(effect.system);
      }

      effectUpdate._id = effect._id;
      updates.push(effectUpdate);
    }
  }

  return updates;
}

/* ----- Type Conversions ----- */

/**
 * Migate `loot` item with subtype of `ammo` to dedicated `ammo` item type.
 *
 * Move move other relevant data from _pending structure to actual data.
 *
 * @param {ItemData} itemData
 * @param {UpdateData} updateData
 * @param {SystemData} systemUpdate
 *
 * @since PF1 vNEXT
 */
function _migrateLootToAmmo(itemData, updateData, systemUpdate) {
  updateData.type = "ammo";

  const pending = itemData.system._pending;
  if (pending) {
    if (pending.subType) {
      systemUpdate.subType = pending.subType;
      foundry.utils.setProperty(systemUpdate, "_pending.subType", _del);
    }
    if (pending.abundant) {
      systemUpdate.abundant = pending.abundant;
      foundry.utils.setProperty(systemUpdate, "_pending.abundant", _del);
    }
    if (pending.recoverChance) {
      systemUpdate.recoverChance = pending.recoverChance;
      foundry.utils.setProperty(systemUpdate, "_pending.recoverChance", _del);
    }
  }

  const abundant = itemData.flags?.pf1?.abundant;
  if (abundant !== undefined) {
    systemUpdate.abundant ??= abundant;
    foundry.utils.setProperty(updateData, "flags.pf1.abundant", _del);
  }
}
