import * as _items from "./item-migration.mjs";
import * as _aes from "./ae-migration.mjs";
import { contextMarker, setMigratedVersion } from "./migration-utils.mjs";
import { SHEET_RENAMES } from "./migration-data.mjs";

/**
 * Migrate singular actor document.
 *
 * @param {Actor} actor - Actor to migrate.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.commit=true] - Commit changes to database
 * @param {boolean} [options.prune] - Prune data
 * @param {boolean} [options.marker] - Add migration marker
 * @returns {Promise<Array<object> | null>} - Array of update data, array of updated documents, or null if no updates were needed
 */
export async function migrate(actor, { commit = true, prune = false, marker = true } = {}) {
  if (commit) console.debug("PF1 | Migration | Starting |", actor.name, actor.uuid);

  let actorUpdate, itemUpdates, aeUpdates;
  const updateData = await _migrateData(actor, { prune, marker });
  if (!foundry.utils.isEmpty(updateData)) {
    actorUpdate = updateData.document;
    itemUpdates = updateData.items;
    aeUpdates = updateData.effects;
  }

  // Cross item updates
  const resourceUpdates = await _migrateResourceLinkedItems(actor);

  // Merge resource updates into item updates
  if (resourceUpdates?.length) {
    const _itemUpdates = itemUpdates.find((op) => op.operator === "update");
    console.log("DEV!ResUpdates!", _itemUpdates, resourceUpdates);
    for (const resUpdate of resourceUpdates) {
      const ruData = resUpdate.updates[0];
      const op = _itemUpdates.find((e) => e._id === resUpdate._id);
      if (op) {
        foundry.utils.mergeObject(op, resUpdate);
        console.log("DEV!MergeResUpdate:", op._id, op, resUpdate);
      } else {
        itemUpdates.push(resUpdate);
      }
    }
    // Merge to item updates
    // await actor.updateEmbeddedDocuments("Item", resourceUpdateData, contextMarker());
  }

  console.log("DEV!actor:", actorUpdate);
  console.log("DEV!items:", itemUpdates);
  console.log("DEV!ae:   ", aeUpdates);
  console.log("DEV!res:  ", resourceUpdates);

  const updates = [];
  // Actor itself
  if (actorUpdate) {
    actorUpdate._id = actor.id;

    updates.push({
      action: "update",
      documentName: "Actor",
      updates: [actorUpdate],
      parent: actor.parent,
      pack: actor.pack,
      ...contextMarker(),
    });
  }

  // Embedded Active Effects
  if (aeUpdates?.length) {
    updates.push({
      action: "update",
      documentName: "ActiveEffect",
      updates: aeUpdates,
      parent: actor,
      ...contextMarker(),
    });
  }

  if (itemUpdates.length) updates.push(...itemUpdates);

  console.log(actor.uuid, "\nFINAL!\n", foundry.utils.deepClone(updates));

  if (updates.length === 0) return null;

  if (commit) {
    console.log(`PF1 | Migration | Actor | ${actor.uuid} | Applying updates...`);
  } else {
    // Do dry run if commit is disabled
    for (const op of updates) op.dryRun = true;
  }

  const res = await foundry.documents.modifyBatch(updates);

  if (commit) {
    // console.debug("PF1 | Migration | Finished |", actor.name, actor.uuid);
    return res;
  } else {
    for (const op of updates) delete op.dryRun;
    return updates;
  }
}

/**
 * Migrate a single Actor document to incorporate latest data model changes
 * Return an Object of updateData to be applied
 *
 * @param {pf1.documents.ActorPF} actor - The actor
 * @param {object} [options] - Additional options
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {boolean} [options.prune=false] - Should data be pruned
 * @returns {ActorMigrateDataResult | null} - The updateData to apply
 */
async function _migrateData(actor, { prune = false, marker = true } = {}) {
  // Ignore module types
  if (!game.system.documentTypes.Actor[actor.type]) return null;

  const actorData = actor.toObject();
  const token = actor.token;

  const updateData = {};

  const isFragile = !foundry.utils.isEmpty(actorData.system?._pending);

  // Handle data models
  const model = CONFIG.Actor.dataModels[actorData.type];
  if (prune || isFragile) {
    const systemData = actorData.system;
    model.pruneData?.(systemData);
    updateData.system = _replace(systemData);
  } else {
    updateData.system = {};
  }

  // Do other less important migrations
  _migrateSkillJournals(actorData, updateData);
  _migrateFlags(actorData, updateData);

  _migrateSheetSelection(actorData, updateData);
  _migrateSensesFromToken(actor, updateData);

  // Migrate Owned Items
  let itemUpdates = [];

  const reservedIds = new Set(actorData.items?.map((i) => i._id));

  for (const item of actor.items) {
    // Migrate the Owned Item
    const itemData = item.toObject();
    try {
      const oItemUpdates = await _items.migrate(item, { commit: false, prune, reservedIds, _dryRun: false });

      if (oItemUpdates?.length) {
        itemUpdates.push(...oItemUpdates);
      }
    } catch (err) {
      console.error(
        `Error migrating Item "${item.name}" [${item.uuid}] on actor "${actorData.name}" [${
          actor?.uuid ?? actorData._id
        }]`
      );
      throw new Error(`Item "${item.name}" [${item.uuid}] | Failed migration: ${err.message}`, { cause: err });
    }
  }

  // Active Effects
  const aeUpdates = await _migrateActiveEffects(actorData, updateData, actor);

  if (foundry.utils.isEmpty(updateData.system)) delete updateData.system;

  // Record migrated version
  if (marker) setMigratedVersion(updateData);

  // Merge item updates (only "update" operations, others will be left alone)
  // Should not actually be necessary!
  if (itemUpdates.length) {
    // Actual item updates
    const _itemUpdates = itemUpdates.filter((e) => e.action === "update");
    const firstUpdate = _itemUpdates.shift();
    if (firstUpdate) {
      for (const e of _itemUpdates) {
        firstUpdate.updates.push(...e.updates);
      }
      // Remove merged updates but preserve the first upon which all others were merged to
      itemUpdates = itemUpdates.filter((e) => e.action !== "update" || e === firstUpdate);
    }
  }

  return {
    document: updateData,
    items: itemUpdates,
    effects: aeUpdates,
  };
}

/**
 * Migrate linked resource items to invert their charge-sharing relationship.
 * This means that the child will now track the changes.
 *
 * @param {pf1.documents.ActorPF} actor
 * @returns {Array<object>} - Item updates
 * @since PF1 vNEXT
 */
async function _migrateResourceLinkedItems(actor) {
  const itemUpdates = [];

  for (const item of actor.items) {
    // Skip if there's no charges linked
    const pending = item.system._pending.charges;
    if (!pending) continue;

    for (const link of pending) {
      const child = await fromUuid(link.uuid, { relative: actor });
      if (!child) continue;

      if (itemUpdates.some((u) => u._id === child.id)) continue;
      if (!item.system.tag) continue; // Invalid link
      if (child.system.uses?.source) continue; // Already linked

      itemUpdates.push({ _id: child.id, "system.uses.source": item.system.tag });
    }

    itemUpdates.push({ _id: item.id, "system._pending.charges": _del });
  }

  return itemUpdates;
}

function _migrateSkillJournals(actorData, updateData) {
  // Adapt updates to existing update data
  const systemUpdate = updateData.system;

  const reOldJournalFormat = /^[a-zA-Z0-9]+$/;
  for (const [skillKey, sklData] of Object.entries(actorData.system.skills ?? {})) {
    if (!sklData) continue;
    for (const [subSkillKey, subSklData] of Object.entries(sklData.subSkills ?? {})) {
      if (!subSklData) continue;
      if (subSklData.journal?.match(reOldJournalFormat)) {
        foundry.utils.setProperty(
          systemUpdate,
          `skills.${skillKey}.subSkills.${subSkillKey}.journal`,
          `JournalEntry.${subSklData.journal}`
        );
      }
    }

    if (sklData.journal?.match(reOldJournalFormat)) {
      foundry.utils.setProperty(systemUpdate, `skills.${skillKey}.journal`, `JournalEntry.${sklData.journal}`);
    }
  }
}

/**
 * Flag Data
 *
 * @param {object} actorData
 * @param {object} updateData
 * @since PF1 v10
 */
function _migrateFlags(actorData, updateData) {
  const flags = actorData.flags?.pf1;
  if (!flags) return;

  const getUniformValue = (v) => {
    if (v === "true" || v === "yes" || v === true) return true;
    if (v === "false" || v === "no" || v === false) return false;
    return null;
  };

  const flagUpdates = {};

  // visionPermission to visionSharing
  if (flags.visionPermission) {
    flagUpdates.visionSharing.default = getUniformValue(flags.visionPermission.default);
    flagUpdates.visionSharing.users = Object.fromEntries(
      Object.entries(flags.visionPermission?.users ?? {}).map(([uid, data]) => [uid, getUniformValue(data.level)])
    );

    // Cleanup pointless users
    for (const [uid, shared] of Object.entries(flagUpdates.visionSharing.users ?? {})) {
      if (shared === null) {
        delete flagUpdates.visionSharing.users[uid];
      }
    }
    if (foundry.utils.isEmpty(flagUpdates.visionSharing.users)) {
      delete flagUpdates.visionSharing.users;
    }

    // Cleanup pointless default
    if (flagUpdates.visionSharing.default !== true) {
      delete flagUpdates.visionSharing.default;
    }

    flagUpdates.visionPermission = _del;
  }

  // Cleanup vision sharing
  // Added with PF1 v11.4
  if (flags.visionSharing) {
    let noDefault = false,
      noUsers = false;

    if (flags.visionSharing.default !== undefined) {
      const _default = getUniformValue(flags.visionSharing.default);
      // Remove redundant value
      if (_default !== true) {
        flagUpdates.visionSharing ??= {};
        flagUpdates.visionSharing.default = _del;
        noDefault = true;
      }
      // Fix value
      else if (_default !== flags.visionSharing.default) {
        flagUpdates.visionSharing ??= {};
        flagUpdates.visionSharing.default = _default;
      }
    }

    let users = 0; // Count retained users
    for (const [uid, _enabled] of Object.entries(flags.visionSharing.users ?? {})) {
      users++;
      const enabled = getUniformValue(_enabled);
      // Remove redundant value
      if (enabled === null || !game.users.get(uid)) {
        flagUpdates.visionSharing ??= {};
        flagUpdates.visionSharing.users ??= {};
        flagUpdates.visionSharing.users[uid] = _del;
        users--;
      }
      // Fix value
      else if (_enabled !== enabled) {
        flagUpdates.visionSharing ??= {};
        flagUpdates.visionSharing.users ??= {};
        flagUpdates.visionSharing.users[uid] = enabled;
      }
    }

    // Delete users if no user configs remain
    if (!users) {
      delete flagUpdates.visionSharing?.users;
      flagUpdates.visionSharing ??= {};
      flagUpdates.visionSharing.users = _del;
      noUsers = true;
    }

    // Delete flags if nothing is left
    if (noDefault && noUsers) {
      delete flagUpdates.visionSharing;
      flagUpdates.visionSharing = _del;
    }
  }

  if (!foundry.utils.isEmpty(flagUpdates)) {
    updateData.flags ??= {};
    updateData.flags.pf1 = flagUpdates;
  }
}

/**
 * Update non-default sheet choices to match new sheet names.
 *
 * @param {object} actorData
 * @param {object} updateData
 */
function _migrateSheetSelection(actorData, updateData) {
  const forcedSheet = actorData.flags?.core?.sheetClass;
  if (!forcedSheet?.startsWith("pf1.")) return;

  const sheetName = forcedSheet.split(".").pop();

  const newName = SHEET_RENAMES[sheetName];
  if (!newName) return;

  foundry.utils.setProperty(updateData, "flags.core.sheetClass", `pf1.${newName}`);
}

/**
 * Migrate Active Effect data.
 * - Removes pf1_ status ID prefixes.
 *
 * Added with PF1 v10
 *
 * @param {object} actorData - Actor data
 * @returns {Array<object>} - Array of update data
 */
async function _migrateActiveEffects(actorData) {
  const updates = [];

  for (const ae of actorData.effects ?? []) {
    const aeUpdate = await _aes.migrate(ae, { commit: false });
    if (!foundry.utils.isEmpty(aeUpdate)) {
      aeUpdate._id = ae._id;
      updates.push(aeUpdate);
    }
  }

  return updates;
}

/**
 * Migrate sense data in token into actor
 *
 * @param {pf1.documents.ActorPF} actor
 * @param {object} actorUpdate
 */
function _migrateSensesFromToken(actor, actorUpdate) {
  const token = actor.prototypeToken;

  const flags = token.flags?.pf1;
  if (!flags) return;

  if (flags.lowLightVision) {
    foundry.utils.setProperty(actorUpdate, "system.traits.senses.ll.enabled", true);
    foundry.utils.setProperty(actorUpdate, "prototypeToken.flags.pf1.lowLightVision", _del);
  }

  const llvDim = flags.lowLightVisionMultiplier;
  if (llvDim !== undefined) {
    foundry.utils.setProperty(actorUpdate, "system.traits.senses.ll.multiplier.dim", llvDim);
    foundry.utils.setProperty(actorUpdate, "prototypeToken.flags.pf1.lowLightVisionMultiplier", _del);
  }

  const llvBright = flags.lowLightVisionMultiplierBright;
  if (llvBright !== undefined) {
    foundry.utils.setProperty(actorUpdate, "system.traits.senses.ll.multiplier.bright", llvBright);
    foundry.utils.setProperty(actorUpdate, "prototypeToken.flags.pf1.lowLightVisionMultiplierBright", _del);
  }
}

/**
 * Called from Actor.migrateData()
 *
 * @internal
 * @param {object} source
 * @since PF1 vNEXT
 */
export function _softMigrate(source) {
  _migrateSpellItems(source);
}

/**
 * Migrate actor spells
 *
 * Requires data from actor for successful migration.
 *
 * Called by {@link _softMigrate}
 *
 * @param {object} source
 */
function _migrateSpellItems(source) {
  if (!source._id) return;
  if (foundry.utils.isNewerVersion(source.flags?.pf1?.migration || "0", "11.8")) return;

  const spells = source.items?.filter((i) => i.type === "spell") ?? [];

  for (const spell of spells) {
    _migrateSpellPreparation(spell, source);
  }
}

/**
 * Migrate spell preparation
 *
 * Added with PF1 v10
 *
 * @param {object} itemData
 * @param {object} actorData
 */
function _migrateSpellPreparation(itemData, actorData) {
  if (itemData.type !== "spell") return;
  if (!itemData.system?.preparation) return;

  /** @type {pf1.models.actor.components.SpellbookData} */
  const spellbook = actorData.system.spells?.[itemData.spellbook];
  if (!spellbook) return;

  const prepMode = spellbook?.mode || "prepared";
  const usesSpellPoints = spellbook?.spellPoints?.useSystem ?? false;
  const isPrepared = usesSpellPoints ? false : prepMode === "prepared";

  const prep = itemData.system.preparation;
  if (prep.maxAmount !== undefined) {
    if (!(prep.max > 0)) {
      // Migrate even older non number max amount
      if (typeof prep.maxAmount !== "number") prep.maxAmount = 0;
      prep.max = prep.maxAmount ?? 0;
      foundry.utils.setProperty(itemData, "system._pending.preparation", true);
    }
  }

  if (prep.spontaneousPrepared !== undefined) {
    if (!(prep.value > 0) && !isPrepared) {
      prep.value = prep.spontaneousPrepared ? 1 : 0;
      foundry.utils.setProperty(itemData, "system._pending.preparation", true);
    }
  }

  if (prep.preparedAmount !== undefined) {
    if (!(prep.value > 0) && isPrepared) {
      prep.value = Math.max(prep.preparedAmount, prep.value || 0);
      foundry.utils.setProperty(itemData, "system._pending.preparation", true);
    }
  }
}
