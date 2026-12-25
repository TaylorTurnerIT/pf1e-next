import { LEGACY_SYSTEM_ID, SYSTEM_ID } from "../const.mjs";
import {
  contextMarker,
  copyLegacyDocumentFlags,
  hasCurrentMigrationMarker,
  rewriteLegacyPf1AssetPath,
  rewriteLegacyPf1Text,
  rewriteLegacyPf1Uuid,
  setMigratedVersion,
} from "./migration-utils.mjs";
import { ITEM_SHEET_RENAMES, materialChanges } from "./migration-data.mjs";
import * as _action from "./action-migration.mjs";
import * as commonMigration from "./common-migration.mjs";

const ABILITY_KEYS = new Set(["str", "dex", "con", "int", "wis", "cha"]);
const CURRENT_ITEM_SHEET_NAMES = new Set(Object.values(ITEM_SHEET_RENAMES));

/**
 * Migrate singular item document.
 *
 * @param {pf1.documents.ItemPF} item - Item document to update.
 * @param {pf1.migrations.MigrationOptions & pf1.migrations.MigrationDatabaseOptions & ItemMigrationOptions} [options] - Additional options
 * @returns {Promise<ReturnType<foundry.documents.modifyBatch> | Array<object> | null>} - Promise to updated documents, array of update operations, or null if no update was to be performed.
 */
export async function migrate(item, { commit = true, legacy, prune = false, marker = true, reservedIds, _dryRun = false } = {}) {
  const operations = [];

  const isRealDocument = item instanceof Item && !!item.id;

  if (!(item instanceof Item)) {
    item = new Item.implementation(item);
    commit = false;
  }

  const updateData = await _migrateData(item, { marker, legacy, prune });
  if (updateData === null) return;

  const { document: itemUpdate, effects: effectUpdates } = updateData;

  // Containers can be migrated only if they're real
  if (item.type === "container") {
    const containerUpdates = await _migrateContainer(item, { legacy, reservedIds });

    if (containerUpdates) {
      // Force system update on current item to clear container data
      // TODO: Make force replacement of system data more consistent
      if (!(itemUpdate.system instanceof foundry.data.operators.ForcedReplacement)) {
        const systemUpdate = foundry.utils.mergeObject(item.toObject().system, itemUpdate.system, { applyOperators: true });
        itemUpdate.system = _replace(systemUpdate);
      }

      delete itemUpdate.system._pending.items;

      // Empty update would indicate need for cleanup without actual items in the container
      if (containerUpdates.data.length > 0) {
        operations.push(containerUpdates);
      }
    }
  }

  if (marker && !hasCurrentMigrationMarker(item)) setMigratedVersion(itemUpdate);

  if (!foundry.utils.isEmpty(itemUpdate)) {
    itemUpdate._id = item.id;

    operations.unshift({
      action: "update",
      documentName: "Item",
      updates: [itemUpdate],
      parent: item.parent,
      pack: item.pack,
      ...contextMarker(),
    });
  }

  if (effectUpdates.length) {
    operations.push({
      action: "update",
      documentName: "ActiveEffect",
      parent: item,
      updates: effectUpdates,
      ...contextMarker(),
    });
  }

  if (operations.length === 0) return null;

  // Do dry run if commit is disabled
  if (commit === false && _dryRun) {
    for (const op of operations) op.dryRun = true;
  }

  let res;
  if (commit || _dryRun) {
    res = await foundry.documents.modifyBatch(operations);
  }

  if (commit) {
    return res;
  }
  else {
    for (const op of operations) delete op.dryRun;
    return operations;
  }
}

/**
 * Primary item data migration.
 *
 * Migrate a single Item document to incorporate latest data model changes
 *
 * @param {pf1.documents.ItemPF} item - The item data to derive an update from
 * @param {pf1.migrations.MigrationOptions & MutableMigrationOptions} [options] - Additional options
 * @returns {ItemMigrateDataResult | pf1.documents.ItemPF | null} - The update data to apply, the document itself if it was mutated directly, or null if nothing was changed.
 */
async function _migrateData(item, { marker = true, legacy = false, prune = false, mutate = false } = {}) {
  // Ignore module types
  if (!game.system.documentTypes.Item[item.type]) return null;

  const actor = item.actor;

  const origType = item.type;

  /** @type {UpdateData} */
  const updateData = { system: {} };
  /** @type {SystemData} */
  let systemUpdate = updateData.system;

  const isFragile = !foundry.utils.isEmpty(item.system?._pending);
  let fullReplace = prune || mutate || isFragile;

  const options = { fragile: isFragile, replace: fullReplace };

  const itemData = item.toObject();

  // Handle data models
  /** @type {foundry.abstract.TypeDataModel} */
  const model = CONFIG.Item.dataModels[item.type];
  if (fullReplace) {
    systemUpdate = itemData.system;
    model.pruneData(systemUpdate);
    updateData.system = systemUpdate;
  }

  await _migrateLinks(itemData, systemUpdate, { actor });
  _migrateLegacyPaths(itemData, systemUpdate, updateData);
  _migrateSheetSelection(itemData, updateData);
  _migrateLimitedUses(itemData, systemUpdate);
  _migrateMaterials(itemData, systemUpdate);
  _migrateDefaultAmmo(itemData, systemUpdate, updateData);
  _migrateChanges(itemData, systemUpdate, { legacy });
  _migrateContextNotes(itemData, systemUpdate, { legacy });
  _migrateNotes(itemData, systemUpdate, { legacy });
  _migrateProficiencies(itemData, systemUpdate);
  _migrateSkillJournals(itemData, systemUpdate);
  if (legacy) _migrateLegacyIds(itemData, systemUpdate);
  _migrateLanguages(itemData, systemUpdate);
  _migrateSpellPreparation(itemData, systemUpdate);

  if (item.type === "loot" && item.system.subType === "ammo") {
    _migrateLootToAmmo(itemData, updateData, systemUpdate, options);
  }

  if (item.type === "class") {
    _migrateClassAssociationsToSupplements(itemData, systemUpdate, options);
  }

  // Migrate actions
  if (!foundry.utils.isEmpty(itemData.system.actions)) {
    const actionOptions = { itemData, item, legacy };

    // TODO: Avoid migrating actions just because they exist
    const actionUpdates = {};
    for (const [actionId, actionData] of Object.entries(itemData.system.actions)) {
      let newData = _action.migrate(actionData, actionOptions);
      if (actionData._id !== actionId) {
        newData ??= {};
        newData._id = actionId; // Fix ID drift. Shouldn't be needed, but just in case.
      }
      if (fullReplace)
        actionUpdates[actionId] = foundry.utils.mergeObject(actionData, newData, { applyOperators: true, inplace: false });
      else if (!foundry.utils.isEmpty(newData)) {
        actionUpdates[actionId] = newData;
      }
    }

    if (!foundry.utils.isEmpty(actionUpdates))
      systemUpdate.actions = actionUpdates;
  }

  const effectUpdates = _migrateActiveEffects(itemData, { mutate });

  // Ensure type shift works
  if (updateData.type && origType !== updateData.type && !fullReplace) {
    updateData.system = foundry.utils.mergeObject(itemData.system, systemUpdate, { applyOperators: true, inplace: false });
    systemUpdate = updateData.system;
    fullReplace = true;
  }

  if (fullReplace) {
    // Remove markers for pending migrations that are completed with forced replacement
    delete systemUpdate._pending?.actions;
    delete systemUpdate._pending?.contextNotes;
    delete systemUpdate._pending?.changes;
    delete systemUpdate._pending?.scripts;
    delete systemUpdate._pending?.preparation;
    delete systemUpdate._pending?.price;
    delete systemUpdate._pending?.ammo;
    delete systemUpdate._pending?.recoverChance;
    delete systemUpdate._pending?.subType;
    delete systemUpdate._pending?.notes;

    if (foundry.utils.isEmpty(systemUpdate._pending)) {
      delete systemUpdate._pending;
    }

    // Actual replacement
    updateData.system = _replace(systemUpdate);
  }

  if (foundry.utils.isEmpty(updateData.system)) delete updateData.system;

  // Copy non-skipped legacy pf1 flags (e.g. container) to pf1-next without overwriting existing values
  copyLegacyDocumentFlags(itemData, updateData);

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
 * @param {Pick<pf1.migrations.MigrationOptions, "prune">} [options] - Additional options
 * @param {pf1.documents.ActorPF} [options.actor] - Parent actor
 * @param {string} [options.pack] - Pack ID
 * @param {Set<string>} [options.reservedIds] - Reserved IDs contained item creation can not use.
 * @returns {object | null} - Update data, or null if no update is needed
 * @since v10 & heavily revised with v12
 */
async function _migrateContainer(container, { legacy, actor, pack, reservedIds = new Set() } = {}) {
  if (container.type !== "container") throw new Error("Invalid item");

  const ids = reservedIds;
  let collection = container.collection;
  // Adjust collection to index for packs
  if (collection instanceof foundry.documents.collections.CompendiumCollection) {
    collection = collection.index;
  }

  const allOldEmbedded = _getOldContainerContents(container);
  if (allOldEmbedded === null) return null;

  console.debug('PF1 | Migration | Unfolding container "%s" [%s]', container.name, container.uuid);

  // Only items directly added by this container and not its children to avoid iterating too much
  const rootItems = [...allOldEmbedded];
  for (const item of rootItems) {
    _extractEmbeddedContainerContents(container, item, allOldEmbedded, ids, collection);
  }

  // Migrate the contents directly here to avoid needing it later.
  const newItems = [];
  for (const oldItemData of allOldEmbedded) {
    const context = { parent: container.parent, pack: container.pack };
    const embedded = new Item.implementation(oldItemData, context);

    await _migrateData(embedded, { prune: true, legacy, mutate: true });
    const newItemData = embedded.toObject();

    // Clear pending migration for items in newly created items
    delete newItemData.system._pending?.items;

    if (!foundry.utils.isEmpty(newItemData.system._pending))
      delete newItemData.system._pending;

    newItems.push(newItemData);
  }

  return {
    action: "create",
    documentName: "Item",
    keepId: true,
    data: newItems,
    parent: container.parent,
    pack: container.pack,
    ...contextMarker(),
  };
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
 * @since PF1 v12
 */
function _extractEmbeddedContainerContents(container, item, items, ids, collection, _depth = 0) {
  // Mark parent item
  foundry.utils.setProperty(item, `flags.${SYSTEM_ID}.container`, container._id);

  // Inherit folder if outside of actors, otherwise delete folder
  if (collection instanceof foundry.abstract.EmbeddedCollection) {
    delete item.folder;
  }
  else {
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
 * @since PF1 v12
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
          const newLink = linked ? foundry.utils.buildRelativeUuid(linked, actor) : null;
          // Successful recovery?
          if (linked && newLink !== link.uuid) {
            link.uuid = newLink;
            updated = true;
          }
        }
      }

      // Transform non-relative UUIDs to new format
      if (link.uuid?.[0] !== "." && link.uuid) {
        const uuid = pf1?.utils?.internal?.uniformUuid
          ? pf1.utils.internal.uniformUuid(link.uuid, actor)
          : link.uuid;
        if (link.uuid !== uuid) {
          link.uuid = uuid;
          updated = true;
        }
      }

      // Rewrite legacy pf1 compendium UUIDs (including renamed packs) and resolve moved compendium content
      if (link.uuid) {
        const rewrittenUuid = rewriteLegacyPf1Uuid(link.uuid);
        if (rewrittenUuid !== link.uuid) {
          link.uuid = rewrittenUuid;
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
        links.filter((i) => i._delete !== true),
      );
    }
  }
}

/**
 * Rewrite legacy `systems/pf1/` asset paths and `Compendium.pf1.*` references on item fields.
 *
 * @param {object} itemData
 * @param {object} systemUpdate
 * @param {object} updateData
 */
function _migrateLegacyPaths(itemData, systemUpdate, updateData) {
  if (typeof itemData.img === "string" && itemData.img) {
    const newImg = rewriteLegacyPf1AssetPath(itemData.img);
    if (newImg !== itemData.img) {
      updateData.img = newImg;
    }
  }

  const desc = itemData.system?.description;
  if (desc && typeof desc === "object") {
    for (const field of ["value", "unidentified", "instructions"]) {
      if (typeof desc[field] === "string" && desc[field]) {
        const rewritten = rewriteLegacyPf1Text(desc[field]);
        if (rewritten !== desc[field]) {
          foundry.utils.setProperty(systemUpdate, `description.${field}`, rewritten);
        }
      }
    }
  }

  if (typeof itemData.system?.reference === "string" && itemData.system.reference) {
    const rewrittenRef = rewriteLegacyPf1Uuid(itemData.system.reference);
    if (rewrittenRef !== itemData.system.reference) {
      systemUpdate.reference = rewrittenRef;
    }
  }
}

/**
 * Migrate per-item forced `flags.core.sheetClass` from `pf1.*` to `pf1-next.*`.
 *
 * @param {object} itemData
 * @param {object} updateData
 */
function _migrateSheetSelection(itemData, updateData) {
  const forcedSheet = itemData.flags?.core?.sheetClass;
  if (!forcedSheet || typeof forcedSheet !== "string") return;

  const [scope, sheetName] = forcedSheet.split(".", 2);
  if (scope !== LEGACY_SYSTEM_ID) return;

  const newName = ITEM_SHEET_RENAMES[sheetName]
    ?? (CURRENT_ITEM_SHEET_NAMES.has(sheetName) ? sheetName : undefined);
  if (!newName) return;

  foundry.utils.setProperty(updateData, "flags.core.sheetClass", `${SYSTEM_ID}.${newName}`);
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
        foundry.utils.setProperty(systemUpdate, `${materialPath}.addon`, addons);

        if (!material?.normal?.value) {
          foundry.utils.setProperty(systemUpdate, `${materialPath}.normal.value`, tg);
        }
      }
    }

    // Convert material IDs
    // Since PF1 v10.5
    if (addons?.some((ma) => materialChanges[ma] !== undefined)) {
      foundry.utils.setProperty(
        systemUpdate,
        `${materialPath}.addon`,
        addons.map((ma) => materialChanges[ma] ?? ma),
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
    foundry.utils.setProperty(systemUpdate, "ammo.default", ammoId);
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
 * @param {object} [options] - Additional options
 * @param {boolean} [options.legacy]
 * @since PF1 v12
 */
function _migrateChanges(itemData, systemUpdate, { legacy = false } = {}) {
  if (!itemData.system.changes) return;

  for (const [key, change] of Object.entries(itemData.system.changes)) {
    let target = change.target;

    // concn.ID -> concentration.profile.ID
    // @since PF1 v12
    if (change.target?.startsWith("concn.")) {
      const parts = change.target.split(".");
      const newTarget = ["concentration", "profile", parts.at(-1)].join(".");
      foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, newTarget);
      target = newTarget;
    }
    // Replace targets with .subSkills. for ones without
    // @since PF1 v10
    else if (change.target?.includes(".subSkills.")) {
      const newTarget = change.target.replace(".subSkills.", ".");
      foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, newTarget);
      target = newTarget;
    }
    // cl.book.* -> cl.profile.*
    // concentration.book.* -> concentration.profile.*
    // @since PF1 v12
    else if (change.target?.startsWith("cl.book.") || change.target?.startsWith("concentration.book.")) {
      const parts = change.target.split(".");
      parts[1] = "profile";
      const newTarget = parts.join(".");
      foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, newTarget);
      target = newTarget;
    }

    // Legacy skill ID conversion
    if (legacy) {
      // Target ID
      // e.g. skill.per => skill.perception
      if (target?.startsWith("skill.")) {
        const [prefix, ...parts] = target.split(".");
        const oldId = parts.join(".");
        const newId = pf1.utils.compat.getSkillId(oldId, { warn: false });
        if (oldId !== newId) {
          foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, [prefix, newId].join("."));
        }
      }

      // Formula usage of legacy IDs
      // e.g. @skill.kpl.mod => @skill.knowledge.subSkills.planes.mod
      if (change.formula?.includes("@skill.")) {
        const newFormula = pf1.utils.compat.replaceSkillPaths(change.formula);
        if (newFormula !== change.formula) {
          foundry.utils.setProperty(systemUpdate, `changes.${key}.formula`, newFormula);
        }
      }
    }

    // Remove use of penalty modifier type
    // @since PF1 v10
    if (change.type === "penalty") {
      // Convert ONLY ability score targets (str/dex/con/int/wis/cha) to `<ability>Pen`
      if (ABILITY_KEYS.has(target)) {
        foundry.utils.setProperty(systemUpdate, `changes.${key}.target`, `${target}Pen`);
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
    foundry.utils.setProperty(systemUpdate, "weaponProf", wprof.map((p) => wprofmap[p] || p));
  }
}

function _migrateSkillJournals(itemData, systemUpdate) {
  if (itemData.type !== "skill") return;

  const reOldJournalFormat = /^[a-zA-Z0-9]{16}$/; // Pure ID

  if (itemData.system.reference?.match(reOldJournalFormat)) {
    systemUpdate.reference = `JournalEntry.${itemData.system.reference}`;
  }
}

/**
 * Migrate class skills and other misc legacy ID holders.
 *
 * @param itemData
 * @param systemUpdate
 * @since PF1 v12
 */
function _migrateLegacyIds(itemData, systemUpdate) {
  if (!itemData.system.classSkills?.length) return;

  let updatedCS = false;
  const newClassSkills = [];
  for (const cs of itemData.system.classSkills) {
    const newCS = pf1.utils.compat.getSkillId(cs, { warn: false });
    if (newCS !== cs) updatedCS = true;
    newClassSkills.push(newCS);
  }

  if (updatedCS) {
    systemUpdate.classSkills = newClassSkills;
  }
}

/**
 * Migrate context notes.
 *
 * Swaps skill targets with .subSkills. to ones without
 *
 * @param {object & { system: { contextNotes: Record<string, pf1.models.components.ContextNoteData> } } } itemData
 * @param {object} systemUpdate
 * @param {object} [options] - Additional options
 * @param {boolean} [options.legacy]
 * @since PF1 v10
 */
function _migrateContextNotes(itemData, systemUpdate, { legacy = false } = {}) {
  if (!itemData.system?.contextNotes) return;

  for (const [key, note] of Object.entries(itemData.system.contextNotes)) {
    if (!note.target) continue;

    let target = note.target;

    if (target.startsWith("skill.")) {
      if (note.target.includes(".subSkills.")) {
        const newTarget = note.target.replace(".subSkills.", ".");
        foundry.utils.setProperty(systemUpdate, `contextNotes.${key}.target`, newTarget);
        target = newTarget;
      }

      // Legacy skill ID conversion
      if (legacy) {
        const [prefix, ...parts] = target.split(".");
        const oldId = parts.join(".");
        const newId = pf1.utils.compat.getSkillId(oldId, { warn: false });
        if (oldId !== newId) {
          foundry.utils.setProperty(systemUpdate, `contextNotes.${key}.target`, [prefix, newId].join("."));
        }
      }
    }

    // Legacy ID mentions in context note text
    if (legacy && note.text?.includes("@skill.")) {
      const newText = pf1.utils.compat.replaceSkillPaths(note.text);
      if (newText !== note.text) {
        foundry.utils.setProperty(systemUpdate, `contextNotes.${key}.text`, newText);
      }
    }
  }
}

/**
 * Migrate item notes (item.system.notes)
 *
 * @param {object  & { system: { notes: Record<string, pf1.models.item.abstract.NoteEntry> } }} itemData
 * @param {object} systemUpdate
 * @param {object} [options]
 * @param {boolean} [options.legacy]
 * @since PF1 v12
 */
function _migrateNotes(itemData, systemUpdate, { legacy = false } = {}) {
  if (!itemData.system.notes) return;

  for (const [key, note] of Object.entries(itemData.system.notes)) {
    // Legacy ID conversion
    // @since PF1 v12
    if (legacy && note.text?.includes("@skill.")) {
      const newText = pf1.utils.compat.replaceSkillPaths(note.text);
      if (newText !== note.text) {
        foundry.utils.setProperty(systemUpdate, `notes.${key}.text`, newText);
      }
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
 * @param options
 * @since PF1 v12
 */
function _migrateClassAssociationsToSupplements(itemData, systemUpdate, options) {
  const classAssociations = itemData.system?._pending?.classAssociations;
  if (!Array.isArray(classAssociations)) return;

  systemUpdate.links ??= {};
  const existingSupplements = systemUpdate.links?.supplements ?? itemData.system?.links?.supplements ?? [];
  const supplements = Array.isArray(existingSupplements) ? foundry.utils.deepClone(existingSupplements) : [];
  const migratedAssociations = foundry.utils.deepClone(classAssociations).map((entry) => {
    if (entry && typeof entry === "object" && typeof entry.uuid === "string") {
      entry.uuid = rewriteLegacyPf1Uuid(entry.uuid);
    }
    return entry;
  });
  systemUpdate.links.supplements = [...supplements, ...migratedAssociations];

  if (options.replace)
    delete systemUpdate._pending.classAssociations;
  else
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

    // Rewrite legacy systems/pf1/ asset paths on embedded ActiveEffect icons
    if (typeof effect.img === "string" && effect.img) {
      const newImg = rewriteLegacyPf1AssetPath(effect.img);
      if (newImg !== effect.img) {
        effectUpdate.img = newImg;
      }
    }
    if (typeof effect.icon === "string" && effect.icon) {
      const newIcon = rewriteLegacyPf1AssetPath(effect.icon);
      if (newIcon !== effect.icon) {
        effectUpdate.icon = newIcon;
      }
    }

    // Convert method of tracker identification
    if (itemType === "buff" && (effect.flags?.[SYSTEM_ID]?.tracker ?? effect.flags?.[LEGACY_SYSTEM_ID]?.tracker) && originalEffectType === "base") {
      effectUpdate.type = "buff";
      foundry.utils.setProperty(effectUpdate, `flags.${SYSTEM_ID}.tracker`, _del);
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
 * @param options
 * @since PF1 v12
 */
function _migrateLootToAmmo(itemData, updateData, systemUpdate, options) {
  updateData.type = "ammo";

  const pending = itemData.system._pending;
  if (pending) {
    if (pending.subType) {
      systemUpdate.subType = pending.subType;
      if (options.replace)
        delete systemUpdate._pending.subType;
      else
        foundry.utils.setProperty(systemUpdate, "_pending.subType", _del);
    }
    if (pending.abundant) {
      systemUpdate.abundant = pending.abundant;
      if (options.replace)
        delete systemUpdate._pending.abundant;
      else
        foundry.utils.setProperty(systemUpdate, "_pending.abundant", _del);
    }
    if (pending.recoverChance) {
      systemUpdate.recoverChance = pending.recoverChance;
      if (options.replace)
        delete systemUpdate._pending.recoverChance;
      else
        foundry.utils.setProperty(systemUpdate, "_pending.recoverChance", _del);
    }
  }

  const abundant = itemData.flags?.pf1?.abundant;
  if (abundant !== undefined) {
    systemUpdate.abundant ??= abundant;
    foundry.utils.setProperty(updateData, "flags.pf1.abundant", _del);
  }
}

/**
 * @param itemData
 * @param systemUpdate
 * @since PF1 v12
 */
function _migrateLanguages(itemData, systemUpdate) {
  const langs = itemData.system.languages;

  const newLangs = commonMigration._migrateLanguages(langs);

  if (newLangs?.length) {
    foundry.utils.setProperty(systemUpdate, "languages", [...new Set(newLangs)]);
  }
}

/**
 * @param itemData
 * @param systemUpdate
 * @since PF1 v12
 */
function _migrateSpellPreparation(itemData, systemUpdate) {
  if (itemData.type !== "spell") return;

  const prep = itemData.system.preparation;
  if (!prep) return;

  // This state should only have been possible with macros
  // But it is invalid state and should've been only temporary for whatever a macro was doing
  if (prep.max < prep.value) {
    foundry.utils.setProperty(systemUpdate, "preparation.max", prep.value);
  }
}
