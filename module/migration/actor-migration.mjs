import { LEGACY_SYSTEM_ID, SYSTEM_ID } from "../const.mjs";
import * as _items from "./item-migration.mjs";
import * as _aes from "./ae-migration.mjs";
import {
  contextMarker,
  copyLegacyDocumentFlags,
  hasCurrentMigrationMarker,
  rewriteLegacyPf1AssetPath,
  setMigratedVersion,
  clearEmptyValues,
} from "./migration-utils.mjs";
import * as migrationData from "./migration-data.mjs";
import * as commonMigration from "./common-migration.mjs";

/**
 * Migrate singular actor document.
 *
 * @param {pf1.documents.ActorPF} actor - Actor to migrate.
 * @param {pf1.migrations.MigrationOptions & pf1.migrations.MigrationDatabaseOptions} [options] - Additional options
 * @returns {Promise<Array<object> | null>} - Array of update data, array of updated documents, or null if no updates were needed
 */
export async function migrate(actor, { commit = true, legacy, prune = false, marker = true, _dryRun = false } = {}) {
  if (commit) console.debug("PF1 | Migration | Starting |", actor.name, actor.uuid);

  /** @type {Array<foundry.abstract.types.DatabaseUpdateOperation> | null} */
  const operations = await _migrateData(actor, { prune, legacy, marker });
  if (!operations) return null;

  // TODO: Move to _migrateData()
  // Cross item updates
  const resourceUpdates = await _migrateResourceLinkedItems(actor);

  // Merge resource updates into item updates
  if (resourceUpdates?.length) {
    let itemUpdateOp = operations.find(
      (op) => op.action === "update" && op.documentName === "Item" && op.parent === actor,
    );
    if (!itemUpdateOp) {
      itemUpdateOp = {
        action: "update",
        documentName: "Item",
        updates: [],
        parent: actor,
        pack: actor.pack,
        ...contextMarker(),
      };
      operations.push(itemUpdateOp);
    }
    itemUpdateOp.updates ??= [];

    for (const resUpdate of resourceUpdates) {
      const existing = itemUpdateOp.updates.find((e) => e._id === resUpdate._id);
      if (existing) {
        foundry.utils.mergeObject(existing, resUpdate);
      }
      else {
        itemUpdateOp.updates.push(resUpdate);
      }
    }
  }

  if (operations.length === 0) return null;

  if (commit) {
    const updateCount = operations.reduce((total, cur) => total + (cur.data?.length || cur.updates?.length), 0);
    console.log(`PF1 | Migration | Actor | ${actor.name} [${actor.uuid}] | Applying ${updateCount} update(s)...`);
  }
  else if (_dryRun) {
    // Do dry run if commit is disabled
    for (const op of operations) op.dryRun = true;
  }

  let res;
  if (commit || _dryRun) {
    res = await foundry.documents.modifyBatch(operations);
  }

  if (commit) {
    // console.debug("PF1 | Migration | Finished |", actor.name, actor.uuid);
    return res;
  }
  else {
    for (const op of operations) delete op.dryRun;
    return operations;
  }
}

/**
 * Migrate a single Actor document to incorporate latest data model changes
 * Return an Object of updateData to be applied
 *
 * @param {pf1.documents.ActorPF} actor - The actor
 * @param {object} [options] - Additional options
 * @param {boolean} [options.legacy]
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {boolean} [options.prune=false] - Should data be pruned
 * @returns {ActorMigrateDataResult | null} - The updateData to apply
 */
async function _migrateData(actor, { prune = false, legacy = false, marker = true } = {}) {
  // Ignore module types
  if (!game.system.documentTypes.Actor[actor.type]) return null;

  const actorData = actor.toObject();
  const updateData = {};

  const isFragile = !foundry.utils.isEmpty(actorData.system?._pending);
  const fullReplace = prune || isFragile;
  // HACK: fullReplace triggering delete operator instead of _del is to workaround bug in core
  // ... which causes unlinked actors to misbehave when base actor is updated, causing the unlinked actor needing second update.

  const options = { fragile: isFragile, replace: fullReplace };

  // Handle data models
  const model = CONFIG.Actor.dataModels[actorData.type];
  if (fullReplace) {
    const systemData = actorData.system;
    model.pruneData?.(systemData);
    updateData.system = _replace(systemData);
  }
  else {
    updateData.system = {};
  }

  // Do other less important migrations
  _migrateFlags(actorData, updateData);

  _migrateSheetSelection(actorData, updateData);
  _migrateSensesFromToken(actorData, updateData);
  _migrateActorAssetPaths(actorData, updateData);

  _migrateLanguages(actorData, updateData);

  // Migrate Owned Items
  const itemOps = [];

  const reservedIds = new Set(actorData.items?.map((i) => i._id));

  for (const item of actor.items) {
    // Migrate the Owned Item
    try {
      const _itemOps = await _items.migrate(item, { commit: false, legacy, prune, reservedIds, _dryRun: false });
      if (!_itemOps?.length) continue;

      // Merge updates into single op if possible
      for (const op of _itemOps) {
        const prev = itemOps
          .findLast((pop) => pop.action === op.action && pop.documentName === op.documentName && pop.parent === op.parent && pop.pack === op.pack);

        if (prev && ["update", "create"].includes(prev.action)) {
          const { action, documentName, pack, parent, updates, data, ...rest } = op;
          if (updates) prev.updates.push(...updates);
          if (data) prev.data.push(...data);
          foundry.utils.mergeObject(prev, rest);
        }
        else {
          itemOps.push(op);
        }
      }
    }
    catch (err) {
      console.error(
        `Error migrating Item "${item.name}" [${item.uuid}] on actor "${actorData.name}" [${
          actor?.uuid ?? actorData._id
        }]`,
      );
      throw new Error(`Item "${item.name}" [${item.uuid}] | Failed migration: ${err.message}`, { cause: err });
    }
  }

  await _migrateSkills(actor, actorData, itemOps);
  _migrateSpellcastingProfiles(actor, actorData, itemOps);
  _migrateMovement(actor, actorData, itemOps);
  _migrateSourceless(actor, actorData, itemOps);

  if (actorData.system._pending) {
    if (fullReplace)
      delete updateData.system._pending;
    else
      foundry.utils.setProperty(updateData, "system._pending", _del);
  }

  if (foundry.utils.isEmpty(updateData.system)) delete updateData.system;

  // Copy non-skipped legacy pf1 flags to pf1-next without overwriting existing values
  copyLegacyDocumentFlags(actorData, updateData);
  if (actorData.prototypeToken) {
    copyLegacyDocumentFlags(actorData.prototypeToken, updateData, { targetPrefix: "prototypeToken." });
  }

  // Record migrated version
  if (marker && !hasCurrentMigrationMarker(actor)) setMigratedVersion(updateData);

  const operations = [];

  // Actor itself
  if (!foundry.utils.isEmpty(updateData)) {
    updateData._id = actor.id;

    operations.push({
      action: "update",
      documentName: "Actor",
      updates: [updateData],
      parent: actor.parent,
      pack: actor.pack,
      ...contextMarker(),
    });
  }

  if (itemOps.length) {
    operations.push(...itemOps);
  }

  // Embedded Active Effects
  const aeOp = await _migrateActiveEffects(actor, actorData);
  if (aeOp) operations.push(aeOp);

  return operations;
}

/**
 * Migrate .system.skills to distinct item documents
 *
 * @param {pf1.documents.ActorPF} actor
 * @param {object} actorData
 * @param {object[]} itemOps
 * @since PF1 v12
 */
async function _migrateSkills(actor, actorData, itemOps) {
  const skills = actor.system._pending?.skills;
  if (foundry.utils.isEmpty(skills)) return;

  const newItems = [];
  const itemUpdates = [];

  const idents = new Set();
  const groups = new Set();

  const addSkillItem = (skillId, skill, parent) => {
    const itemData = _createItemFromSkill(actor, skillId, skill, parent);
    if (!itemData) return;

    const { identifier, grouping } = itemData.system;
    const fullIdent = grouping ? `${grouping}.${identifier}` : identifier;
    idents.add(fullIdent);
    if (grouping) groups.add(grouping);

    // Already exists, assume this is unlinked actor that inherited base actor migration
    // Update existing skill item with data
    if (actor.skills.has(fullIdent)) {
      const old = actor.skills.get(fullIdent);
      itemData._id = old._id;

      // Reduce overrides
      delete itemData.name;
      delete itemData.type;
      delete itemData.system.sets;
      delete itemData.system.custom;
      delete itemData.system.subskills;
      clearEmptyValues(itemData.system);

      itemUpdates.push(itemData);
    }
    else {
      newItems.push(itemData);
    }
  };

  for (const [skillId, skill] of Object.entries(skills)) {
    if (!skill) continue; // null was previously allowed

    addSkillItem(skillId, skill);

    for (const [subSkillId, subSkill] of Object.entries(skill.subSkills ?? {})) {
      if (!subSkill) continue;

      addSkillItem(`${skillId}.${subSkillId}`, subSkill, skill);
    }
  }

  // Add knowledge parent skill, the only grouped skill which doesn't have it inbuilt
  if (groups.has("knowledge") && !idents.has("knowledge")) {
    // But only if the actor doesn't already have it
    if (!actor.skills.has("knowledge")) {
      const knSkl = await fromUuid("Compendium.pf1-next.skills-core.Item.6JwgxxV2kK12ZN1j");
      const importOptions = { clearOwnership: true, clearSort: true, clearFolder: true };
      const knData = game.items.fromCompendium(knSkl, importOptions);
      newItems.push(knData);
    }
  }

  if (newItems.length) {
    itemOps.push({
      action: "create",
      documentName: "Item",
      data: newItems,
      parent: actor,
      pf1: { subject: "extractSkills" },
    });
  }

  if (itemUpdates.length) {
    itemOps.push({
      action: "update",
      documentName: "Item",
      updates: itemUpdates,
      parent: actor,
      pf1: { subject: "extractSkills" },
    });
  }
}

/**
 * Construct skill item from actor data
 *
 * @param {pf1.documents.ActorPF<pf1.models.actor.CharacterModel>} actor
 * @param {string} skillId
 * @param {object} skill - Skill data
 * @param {object} [parent] - Parent skill
 * @returns {object | void}
 */
function _createItemFromSkill(actor, skillId, skill, parent) {
  const info = _reconstructOldSkill(skillId, skill, parent);

  const skillIdParts = pf1.utils.compat.getSkillId(skillId, { warn: false }).split(".", 2);
  const identifier = skillIdParts.pop();
  const grouping = skillIdParts.pop();

  const itemData = {
    name: info.name || skillId,
    type: "skill",
    img: pf1.config.defaultIcons.items.skill,
    system: {
      rank: info.rank || 0,
      identifier,
      grouping,
      reference: info.journal,
      ability: info.ability,
      acp: info.acp,
      rt: info.rt,
      sets: [info.background ? "background" : "adventure"],
      custom: info.custom || !(skillId in migrationData.OLD_SKILL_DATA),
      subskills: info.subskills,
    },
  };

  return itemData;
}

function _reconstructOldSkill(id, skill, parent) {
  const info = migrationData.OLD_SKILL_DATA[id];

  return {
    id,
    name: skill.name || _loc(info?.label) || id,
    journal: skill.journal || parent?.journal || info?.journal,
    rank: skill.rank || 0,
    acp: skill.acp ?? parent?.acp ?? info?.acp ?? false,
    rt: skill.rt ?? parent?.rt ?? info?.rt ?? false,
    subskills: parent ? false : (skill.subskills ?? info?.subskills ?? false),
    background: skill.background ?? parent?.background ?? info?.background ?? false,
    ability: skill.ability ?? parent?.ability,
    custom: skill.custom || parent?.custom || false,
  };
}

/**
 * @param actor
 * @param actorData
 * @param itemOps
 * @since PF1 v12
 */
function _migrateSpellcastingProfiles(actor, actorData, itemOps) {
  const spellcasting = actorData.system._pending?.spells;
  if (!spellcasting) return;

  const newItems = [];
  const itemUpdates = [];

  const existing = actor.itemTypes.spellcasting;

  function getOldProfile(id, cls) {
    cls ||= "";
    return existing.find((sc) => sc.system.identifier === id && (sc.system.class || "") === cls);
  }

  for (const [profileId, profileData] of Object.entries(spellcasting)) {
    if (foundry.utils.isEmpty(profileData)) continue;

    const spells = actor.itemTypes.spell.filter((s) => s.system.profile === profileId);

    // No spells, consider skipping
    if (spells.length === 0) {
      if (profileData.inUse === false) continue;
      else if (!profileData.class) continue;
      else if (profileData.class === "_hd") continue;
    }

    const items = pf1.models.item.SpellcastingModel.fromActorData(profileId, profileData, actor);

    const old = getOldProfile(profileId, profileData.class);

    // Spellcasting entry exists already on unlinked actor
    if (actor.token && old) {
      // Merge unlinked actor data with the existing item
      for (const item of items) {
        switch (item.type) {
          case "spellcasting":
            item._id = old._id;
            itemUpdates.push(item);
            break;
          case "feat": {
            const oldf = actor.itemTypes.feat.find((feat) => {
              const f = feat.getFlag?.(SYSTEM_ID, "migratedFor") ?? feat.getFlag?.(LEGACY_SYSTEM_ID, "migratedFor");
              if (!f || typeof f !== "object") return false;
              if ((f.class || "") !== (profileData.class || "")) return false;
              return f.identifier === profileId;
            });
            if (oldf) {
              item._id = oldf._id;

              // Reduce overrides
              delete item.name;
              delete item.type;
              delete item.system.identifier;
              clearEmptyValues(item.system);

              itemUpdates.push(item);
            }
            else {
              newItems.push(item);
            }
            break;
          }
        }
      }
    }
    // Create new items otherwise
    else {
      newItems.push(...items);
    }
  }

  if (newItems.length) {
    itemOps.push({
      action: "create",
      documentName: "Item",
      data: newItems,
      parent: actor,
      pf1: { subject: "extractSpellcasting" },
    });
  }

  if (itemUpdates.length) {
    itemOps.push({
      action: "update",
      documentName: "Item",
      updates: itemUpdates,
      parent: actor,
      pf1: { subject: "extractSpellcasting" },
    });
  }
}

/**
 * Migrate linked resource items to invert their charge-sharing relationship.
 * This means that the child will now track the changes.
 *
 * @param {pf1.documents.ActorPF} actor
 * @returns {Array<object>} - Item updates
 * @since PF1 v12
 */
async function _migrateResourceLinkedItems(actor) {
  const itemUpdates = [];

  for (const item of actor.items) {
    // Skip if there's no charges
    const pending = item.system._pending?.charges;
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

/**
 * Flag Data
 *
 * @param {object} actorData
 * @param {object} updateData
 * @since PF1 v10
 */
function _migrateFlags(actorData, updateData) {
  const legacyFlags = actorData.flags?.[LEGACY_SYSTEM_ID];
  if (!legacyFlags) return;

  // Never clobber an already-set pf1-next visionSharing flag
  if (actorData.flags?.[SYSTEM_ID]?.visionSharing !== undefined) return;

  const getUniformValue = (v) => {
    if (v === "true" || v === "yes" || v === true) return true;
    if (v === "false" || v === "no" || v === false) return false;
    return null;
  };

  const hasUserLookup = typeof game.users?.get === "function";
  const nextVisionSharing = {};

  // Legacy visionPermission -> normalized pf1-next visionSharing
  if (legacyFlags.visionPermission) {
    if (getUniformValue(legacyFlags.visionPermission.default) === true) {
      nextVisionSharing.default = true;
    }

    const users = {};
    for (const [uid, data] of Object.entries(legacyFlags.visionPermission?.users ?? {})) {
      const shared = getUniformValue(data?.level);
      if (shared === null) continue;
      if (hasUserLookup && !game.users.get(uid)) continue;
      users[uid] = shared;
    }
    if (!foundry.utils.isEmpty(users)) {
      nextVisionSharing.users = users;
    }
  }

  // Legacy visionSharing cleanup -> normalized pf1-next visionSharing (takes precedence over visionPermission)
  // Added with PF1 v11.4
  if (legacyFlags.visionSharing) {
    if (legacyFlags.visionSharing.default !== undefined) {
      if (getUniformValue(legacyFlags.visionSharing.default) === true) {
        nextVisionSharing.default = true;
      }
      else {
        delete nextVisionSharing.default;
      }
    }

    const users = { ...nextVisionSharing.users };
    for (const [uid, rawEnabled] of Object.entries(legacyFlags.visionSharing.users ?? {})) {
      const enabled = getUniformValue(rawEnabled);
      if (enabled === null || (hasUserLookup && !game.users.get(uid))) {
        delete users[uid];
      }
      else {
        users[uid] = enabled;
      }
    }
    if (foundry.utils.isEmpty(users)) {
      delete nextVisionSharing.users;
    }
    else {
      nextVisionSharing.users = users;
    }
  }

  if (!foundry.utils.isEmpty(nextVisionSharing)) {
    foundry.utils.setProperty(updateData, `flags.${SYSTEM_ID}.visionSharing`, nextVisionSharing);
  }
}

const CURRENT_SHEET_NAMES = new Set(Object.values(migrationData.SHEET_RENAMES));

/**
 * Update non-default sheet choices to match new sheet names and pf1-next scope.
 *
 * @param {object} actorData
 * @param {object} updateData
 */
function _migrateSheetSelection(actorData, updateData) {
  const forcedSheet = actorData.flags?.core?.sheetClass;
  if (!forcedSheet) return;

  const [scope, sheetName] = forcedSheet.split(".", 2);
  if (scope !== LEGACY_SYSTEM_ID) return;

  const newName = migrationData.SHEET_RENAMES[sheetName]
    ?? (CURRENT_SHEET_NAMES.has(sheetName) ? sheetName : undefined);
  if (!newName) return;

  foundry.utils.setProperty(updateData, "flags.core.sheetClass", `${SYSTEM_ID}.${newName}`);
}

/**
 * Rewrite legacy `systems/pf1/` and `movedAssets` image paths on actors and prototype tokens.
 *
 * @param {object} actorData
 * @param {object} updateData
 */
function _migrateActorAssetPaths(actorData, updateData) {
  if (typeof actorData.img === "string" && actorData.img) {
    const newImg = rewriteLegacyPf1AssetPath(actorData.img);
    if (newImg !== actorData.img) {
      updateData.img = newImg;
    }
  }
  const tokenSrc = actorData.prototypeToken?.texture?.src;
  if (typeof tokenSrc === "string" && tokenSrc) {
    const newSrc = rewriteLegacyPf1AssetPath(tokenSrc);
    if (newSrc !== tokenSrc) {
      foundry.utils.setProperty(updateData, "prototypeToken.texture.src", newSrc);
    }
  }
}

/**
 * Migrate Active Effect data.
 * - Removes pf1_ status ID prefixes.
 *
 * Added with PF1 v10
 *
 * @param {pf1.documents.ActorPF} actor
 * @param {object} actorData - Actor data
 */
async function _migrateActiveEffects(actor, actorData) {
  const updates = [];

  for (const ae of actorData.effects ?? []) {
    const aeUpdate = await _aes.migrate(ae, { commit: false });
    if (!foundry.utils.isEmpty(aeUpdate)) {
      aeUpdate._id = ae._id;
      updates.push(aeUpdate);
    }
  }

  if (updates.length) {
    return {
      action: "update",
      documentName: "ActiveEffect",
      updates,
      parent: actor,
      ...contextMarker(),
    };
  }
}

/**
 * Migrate sense data in token into actor
 *
 * @param {object} actorData
 * @param {object} actorUpdate
 */
function _migrateSensesFromToken(actorData, actorUpdate) {
  const token = actorData.prototypeToken;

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
 * @param actorData
 * @param updateData
 * @since PF1 v12
 */
function _migrateLanguages(actorData, updateData) {
  if (!["character", "npc"].includes(actorData.type)) return;

  const langs = actorData.system.traits?.languages;

  const newLangs = commonMigration._migrateLanguages(langs);

  if (newLangs?.length) {
    foundry.utils.setProperty(updateData, "system.traits.languages", [...new Set(newLangs)]);
  }
}

/**
 * @param actor
 * @param actorData
 * @param itemOps
 * @since PF1 v12
 */
function _migrateMovement(actor, actorData, itemOps) {
  const movement = actorData.system._pending?.movement;
  if (foundry.utils.isEmpty(movement)) return;

  const arr = ["land", "climb", "swim", "fly", "burrow"];
  for (const key of arr) {
    let value = movement[key];
    if (typeof value === "string") value = Number(value);

    if (typeof value === "number") {
      movement[key] = { base: value };
    }
    else if (value === null) {
      movement[key] = { base: null };
    }
  }

  const race = actor.race;

  const changes = {};

  const raceMovementItem = {
    name: `${race?.name || _loc("TYPES.Item.race")} (${_loc("PF1.Migration.Extracted.Movement")})`,
    img: race?.img,
    type: "feat",
    system: {
      subType: "misc",
      description: {
        value: _loc("PF1.Migration.Extracted.Description"),
      },
      changes,
    },
    sort: actor.itemTypes.feat.reduce((highest, current) => Math.max(highest, current.sort), 0) + CONST.SORT_INTEGER_DENSITY,
  };

  const raceMove = race?.system.speeds;

  for (const [key, info] of Object.entries(movement)) {
    if (!info) continue;
    if (info.base !== raceMove?.[key] && info.base !== 0 && info.base !== null) {
      changes[key.padEnd(16, 0)] = {
        operator: "set",
        formula: info.base,
        target: `${key}Speed`,
        type: "base",
        priority: 1,
      };
    }
  }

  if (movement.fly?.maneuverability && movement.fly?.maneuverability !== "average") {
    const idx = Object.keys(pf1.config.flyManeuverabilities).indexOf(movement.fly.maneuverability);
    if (idx !== -1) {
      changes["flyManeuv".padEnd(16, 0)] = {
        operator: "set",
        formula: idx - 2,
        target: "flyManeuverability",
        type: "base",
        priority: 1,
      };
    }
  }

  if (foundry.utils.isEmpty(changes)) return;

  itemOps.push({
    action: "create",
    documentName: "Item",
    data: [raceMovementItem],
    parent: actor,
    pf1: { subject: "extractMovement" },
  });
}

function _migrateSourceless(actor, actorData, itemOps) {
  const pending = actorData.system._pending;
  const details = pending?.extranousDetails;
  const attribs = pending?.extranousAttributes;

  if (foundry.utils.isEmpty(details) && foundry.utils.isEmpty(attribs)) return;

  const changes = {};
  const contextNotes = {};

  const extraneousBonusesItem = {
    name: _loc("PF1.Migration.Extracted.Arbitrary"),
    type: "feat",
    system: {
      subType: "misc",
      description: {
        value: _loc("PF1.Migration.Extracted.Description"),
      },
      changes,
      contextNotes,
    },
    sort: actor.itemTypes.feat.reduce((highest, current) => Math.max(highest, current.sort), 0) + CONST.SORT_INTEGER_DENSITY,
  };

  if (details?.bonusFeats) {
    changes.bonusFeats000 = {
      target: "bonusFeats",
      type: "untyped",
      formula: details?.bonusFeats,
    };
  }
  if (details?.bonusSkills) {
    changes.bonusSkills000 = {
      target: "bonusSkillRanks",
      type: "untyped",
      formula: details?.bonusSkills,
    };
  }
  if (details?.carryBonus) {
    changes.carryBonus000 = {
      target: "carryStr",
      type: "untyped",
      formula: details?.carryBonus,
    };
  }
  if (details?.carryMultiplier) {
    changes.carryMult000 = {
      target: "carryMult",
      type: "untyped",
      formula: details?.carryMultiplier,
    };
  }

  if (attribs?.nac) {
    changes.nac000 = {
      target: "nac",
      type: "untyped",
      formula: attribs?.nac,
    };
  }
  if (attribs?.sr) {
    changes.sr000 = {
      target: "spellResist",
      type: "untyped",
      formula: attribs?.sr,
    };
  }

  if (attribs?.acNotes) {
    contextNotes.ac000 = {
      target: "ac",
      text: attribs?.acNotes,
    };
  }
  if (attribs?.srNotes) {
    contextNotes.sr000 = {
      target: "sr",
      text: attribs?.srNotes,
    };
  }
  if (attribs?.cmdNotes) {
    contextNotes.cmd000 = {
      target: "cmd",
      text: attribs?.cmdNotes,
    };
  }
  if (attribs?.saveNotes) {
    contextNotes.saves000 = {
      target: "allSavingThrows",
      text: attribs?.saveNotes,
    };
  }

  if (foundry.utils.isEmpty(changes) && foundry.utils.isEmpty(contextNotes)) return;

  itemOps.push({
    action: "create",
    documentName: "Item",
    data: [extraneousBonusesItem],
    parent: actor,
    pf1: { subject: "extractExtraneous" },
  });
}
