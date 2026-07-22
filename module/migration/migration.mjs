/**
 * Primary migration handling
 */

import { MigrationDialog } from "@app/migration/migration-dialog.mjs";
import { MigrationState } from "./migration-state.mjs";

import * as mitigation from "./mitigation.mjs";
import * as _chat from "./chat-migration.mjs";
import * as _actors from "./actor-migration.mjs";
import * as _items from "./item-migration.mjs";
import { contextMarker, initializeStateAndDialog, isMigrated, setMigratedVersion } from "./migration-utils.mjs";

/** @import {SystemData,UpdateData,ItemData} from "./migration" */

const PRIMARY_ACTORS = ["character", "npc"];
const SECONDARY_ACTORS = ["vehicle", "haunt", "trap"];
const PHYSICAL_ITEMS = ["weapon", "equipment", "loot", "implant", "container", "consumable"];
const ACTION_ITEMS = ["attack", "feat", "spell", "weapon", "equipment", "loot", "implant", "consumable"];

/** @returns {string[]} - Known system item type IDs */
function getItemTypes() {
  return Object.keys(game.system.documentTypes.Item);
}
/** @returns {string[]} - Known system actor type IDs */
function getActorTypes() {
  return Object.keys(game.system.documentTypes.Actor);
}

/**
 * If coming from older versions than the key, client must commit soft migrations for defined documents.
 *
 * These are merged together if jumping versions.
 */
const MUST_COMMIT = /** @type {const} */ ({
  11.5: { Actor: [...SECONDARY_ACTORS] },
  "12.0": {
    // .attributes.spells.spellbooks -> .spells & other changes
    Actor: [...PRIMARY_ACTORS],
    // .links.classAssociations -> .links.supplements
    // .effectNotes & .attackNotes -> .notes
    // .items unfolding
    Item: ["class", "container", ...ACTION_ITEMS],
  },
});

/**
 * Migration from versions older than this not supported.
 */
const SUPPORTED_MINIMUM_VERSION = "0.82.5";

const SUPPORTED_DOCUMENT_TYPES = new Set(["Actor", "Item", "Scene", "RollTable", "Macro", "JournalEntry"]);

export const UPDATE_CHUNK_SIZE = 50;

/**
 * An indicator for whether the system is currently migrating the world.
 *
 * @type {boolean}
 */
export const isMigrating = false;

/**
 * Count how many documents are being updated
 *
 * @param {Array} updates
 * @returns {number}
 */
function getBatchDocumentCount(updates) {
  let count = 0;
  for (const op of updates) {
    switch (op.action) {
      case "update":
        count += op.updates.length;
        break;
      case "create":
        count += op.data.length;
        break;
      case "delete":
        count += op.ids.length;
        break;
    }
  }
  return count;
}

/**
 * Perform a system migration for the entire World,
 * applying migrations for Actors, Items, Scenes, Tokens and Compendium packs
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendiums are ignored.
 * @param {boolean} [options.systemPacks=false] - Migrate system packs.
 * @param {object} [options.dialog={}] - Progress dialog options. Set to falsy to disable the dialog.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.server=false] - Perform server-side migration of packs.
 * @param {MigrationState} [options._state] - Migration state tracker
 * @returns {Promise<void>} - A Promise which resolves once the migration is completed
 */
export async function migrateWorld({
  unlock = false,
  fast = true,
  server = false,
  systemPacks = false,
  dialog = {},
  _state,
} = {}) {
  const activeGM = game.users.activeGM;
  const isActiveGM = activeGM?.isSelf ?? false;

  const { need: needMigration } = check();

  // Deny migration if migration is in progress and there's an active GM,
  // otherwise assume it's an error and allow migration to start anew.
  // Don't check for the setting to avoid migration state getting stuck, only trust the in-memory state
  if (needMigration && activeGM && !isActiveGM) {
    return void ui.notifications.error(game.i18n.localize("PF1.Migration.InProgress"));
  }

  pf1.migrations.isMigrating = true;
  Hooks.callAll("pf1MigrationStarted", { scope: "world" });

  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.World", dialog);
  _state.unlock = unlock;
  _state.fast = fast;

  _state.start();

  const sMsgId = ui.notifications.info("PF1.Migration.Start", {
    format: { version: game.system.version },
    permanent: true,
    console: false,
  });
  console.log("PF1 | Migration | Starting...");

  if (isActiveGM) {
    await _migrateWorldSettings();
  }

  // Pre-register  migration categories so they all show on the dialog immediately
  if (dialog) {
    _state.createCategory("actors", "PF1.Migration.Category.Actors", true);
    _state.createCategory("items", "PF1.Migration.Category.Items", true);
    _state.createCategory("chat", "PF1.Migration.Category.Chat", true);
    _state.createCategory("packs", "PF1.Migration.Category.Packs", true);
    _state.createCategory("scenes", "PF1.Migration.Category.Scenes", true);

    // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
    await pf1.utils.yieldRender();
  }

  // Migrate World Actors
  const actorMigration = migrateActors({ _state, fast, noHooks: true });

  // Migrate World Items
  const itemMigration = migrateItems({ _state, fast, noHooks: true });

  let packMigration = Promise.resolve(),
    chatMigration = Promise.resolve();

  if (isActiveGM) {
    // Migrate chat messages
    chatMigration = _chat.migrate({ _state, fast, noHooks: true });

    // Migrate Compendium Packs
    const packs = game.packs.filter((p) => {
      const source = p.metadata.packageType;
      // Ignore modules, adventures, etc.
      if (!["world", "system"].includes(source)) return false;
      // Ignore system packs unless configured to include them
      if (source === "system" && !systemPacks) return false;
      // Ignore unsupported pack types
      return ["Actor", "Item", "Scene"].includes(p.metadata.type);
    });

    packMigration = migrateCompendiums(packs, { unlock, fast, server, _state, noHooks: true });
  }

  // TODO/HACK: Prevent scene migration if base actors received any updates.
  // Re-run automatic migration on refresh to allow synthetic actors to.

  // Migrate Unlinked Actors
  await actorMigration; // Base actors must be migrated before unlinked actors are migrated
  const sceneMigration = migrateScenes({ _state, fast, noHooks: true });

  // Wait for migrations to finish
  await Promise.allSettled([itemMigration, packMigration, sceneMigration, chatMigration]);

  // Remove start message
  ui.notifications.remove(sMsgId);

  ui.notifications.success("PF1.Migration.End", { format: { version: game.system.version }, console: false });
  console.log("PF1 | Migration | Completed!");

  if (isActiveGM) {
    // Set the migration as complete
    await game.settings.set("pf1", "systemMigrationVersion", game.system.version);
  }

  _state.finish();

  Hooks.callAll("pf1MigrationFinished", { scope: "world" });
}

/**
 * Migrate actors directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast] - If true, skip already migrated documents.
 * @param {boolean} [options.marker] - Add migration markers.
 * @param {MigrationState} [options._state] - Internal use only. State tracker.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateActors({ fast, marker, _state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "actors" });

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Actors", dialog);

  if (localState) _state.start();

  const _tracker = _state.createCategory("actors", "PF1.Migration.Category.Actors", true);

  console.log("PF1 | Migration | Actors directory starting...");
  _tracker.start();

  _tracker.setTotal(game.actors.size);
  _tracker.setInvalid(game.actors.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const actor of game.actors) {
    if (!actor.isOwner || (fast && isMigrated(actor))) {
      _tracker.ignoreEntry(actor);
      continue;
    }

    _tracker.startEntry(actor);

    try {
      const updates = await _actors.migrate(actor, { marker, commit: false });
      if (updates?.length) {
        console.debug(`PF1 | Migration | Actor: ${actor.name} [${actor.uuid}] | Applying updates...`);
        await foundry.documents.modifyBatch(updates);
      }
    }
    catch (err) {
      _tracker.recordError(actor, err);
      console.error(`PF1 | Migration | Actor: ${actor.name} [${actor.uuid}]\nError:\n`, err);
    }

    _tracker.finishEntry(actor);
  }

  console.log("PF1 | Migration | Actors directory complete!");
  _tracker.finish();
  if (localState) _state.finish();

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "actors" });
}

/**
 * Migrate items directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options._state] - Internal use only.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateItems({ fast = true, _state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "items" });

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Items", dialog);

  if (localState) _state.start();

  const _tracker = _state.createCategory("items", "PF1.Migration.Category.Items", true);

  console.log("PF1 | Migration | Items directory starting...");
  _tracker.start();

  _tracker.setTotal(game.items.size);
  _tracker.setInvalid(game.items.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  const reservedIds = new Set(game.items.map((i) => i.id));

  for (const worldItem of game.items) {
    if (!worldItem.isOwner || (fast && isMigrated(worldItem))) {
      _tracker.ignoreEntry(worldItem);
      continue;
    }

    _tracker.startEntry(worldItem);

    try {
      const updates = await _items.migrate(worldItem, { item: worldItem, reservedIds, commit: false });
      if (updates?.length) {
        console.debug(`PF1 | Migration | Item: ${worldItem.name} [${worldItem.uuid}] | Applying updates...`);
        await foundry.documents.modifyBatch(updates);
      }
    }
    catch (err) {
      _tracker.recordError(worldItem, err);
      console.error(`PF1 | Migration | Item: ${worldItem.name} [${worldItem.uuid}]\nError:\n`, err);
    }
    _tracker.finishEntry(worldItem);
  }

  _tracker.finish();
  if (localState) _state.finish();
  console.log("PF1 | Migration | Items directory complete!");

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "items" });
}

/**
 * Migrate all scenes.
 *
 * @see {@link migrateScene}
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast=true] - Skip already migrated documents.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {MigrationState} [options._state] - Internal use only. State tracker.
 * @returns {Promise<void>}
 */
export async function migrateScenes({ fast, _state, noHooks = false, dialog = null } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "scenes" });

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Scenes", dialog);

  if (localState) _state.start();

  const _tracker = _state.createCategory("scenes", "PF1.Migration.Category.Scenes", true);

  console.log("PF1 | Migration | Scene directory starting...");
  _tracker.start();

  _tracker.setTotal(game.scenes.size);
  _tracker.setInvalid(game.scenes.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const scene of game.scenes) {
    _tracker.startEntry(scene);
    try {
      const done = await migrateScene(scene, { fast, _state, _tracker });
      if (done) _tracker.finishEntry(scene);
      else _tracker.ignoreEntry(scene);
    }
    catch (err) {
      _tracker.recordError(scene, err);
    }
  }

  _tracker.finish();

  if (localState) _state.finish();
  console.log("PF1 | Migration | Scene directory complete!");

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "scenes" });
}

/**
 * Migrate compendiums.
 *
 * @see {@link migrateCompendium}
 *
 * @param {Array<string | WorldCollection> | null} [packs=null] - Array of pack IDs or packs to migrate. If null, all packs will be migrated.
 * @param {object} [options={}] - Additional options to pass along.
 * @param {boolean} [options.unlock=false] - If false, locked compendiums are ignored.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.server=false] - Perform server-side migration
 * @param {boolean} [options.prune] - Prune excess data
 * @param {object} [options.dialog=null] - Display migration dialog. Falsy disables.
 * @param {MigrationState} [options._state] - Internal use only. Migration state tracker
 * @throws {Error} - If defined pack is not found.
 * @returns {Promise<void>} - Promise that resolves once all migrations are complete.
 */
export async function migrateCompendiums(
  packs = null,
  { unlock = false, fast = true, _state, server = false, prune = false, noHooks = false, dialog = null } = {},
) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "packs", packs: foundry.utils.deepClone(packs) });

  if (packs === null) packs = [...game.packs];

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Packs", dialog);
  if (_state) {
    _state.unlock = unlock;
    _state.fast = fast;
  }

  if (localState) _state?.start();

  const _tracker = _state?.createCategory("packs", "PF1.Migration.Category.Packs", true);

  _tracker?.start();
  _tracker?.setTotal(packs.length);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const pack of packs) {
    if (!unlock && pack.locked) {
      console.debug("PF1 | Migration |", pack.name, "| Ignored!");
      _tracker?.ignoreEntry(pack);
      continue;
    }

    _tracker?.startEntry(pack);

    try {
      const done = await migrateCompendium(pack, { unlock, fast, server, prune, noHooks: true, _tracker });
      if (done === false) {
        _tracker?.ignoreEntry(pack);
        continue;
      }
    }
    catch (err) {
      console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
      _tracker?.recordError({ name: game.i18n.localize(pack.metadata.label), uuid: pack.metadata.id }, err);
    }

    _tracker?.finishEntry(pack);
  }

  _tracker?.finish();
  if (localState) _state?.finish();

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "packs", packs: foundry.utils.deepClone(packs) });
}

/**
 * Migrate system compendia.
 *
 * Convenience wrapper for migrateCompendiums.
 *
 * @see {@link migrateCompendiums}
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock] - Unlock compendiums
 * @param {boolean} [options.fast=false] - Skip unmigrated documents.
 * @param {boolean} [options.server] - Call server-side migration on data. Developers only.
 * @param {boolean} [options.prune] - Prune excess data
 * @param {object} [options.dialog={}] - Migration dialog options. Falsy disables the dialog.
 * @param {MigrationState} [options._state] - Internal only. State tracker.
 * @returns {Promise<void>}
 */
export async function migrateSystem({
  unlock = true,
  fast = false,
  server = true,
  prune = true,
  _state,
  dialog = {},
} = {}) {
  Hooks.callAll("pf1MigrationStarted", { scope: "system" });

  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.System", dialog);
  _state.unlock = unlock;
  _state.fast = fast;

  _state.start();
  console.debug("PF1 | Migration | System migration starting...");

  /** @type {CompendiumCollection[]} */
  const packs = [...game.packs.system];

  await migrateCompendiums(packs, { unlock, fast, server, prune, _state, dialog: false, noHooks: true });

  console.debug("PF1 | Migration | System migration complete!");
  _state.finish();

  Hooks.callAll("pf1MigrationFinished", { scope: "system" });
}

/**
 * Migrate module compendia.
 *
 * Convenience wrapper for migrateCompendiums.
 *
 * @see {@link migrateCompendiums}
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock] - Unlock compendiums
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.server=true] - Call server-side migration. Developers only.
 * @param {object} [options.dialog={}] - Dialog options. Falsy disables the dialog.
 * @param {MigrationState} [options._state] - Internal only. State tracker instance.
 * @returns {Promise<void>}
 */
export async function migrateModules({ unlock = true, server = true, fast = true, _state, dialog = {} } = {}) {
  Hooks.callAll("pf1MigrationStarted", { scope: "modules" });

  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Modules", dialog);
  _state.unlock = unlock;
  _state.fast = fast;

  _state.start();
  console.debug("PF1 | Migration | Module pack migration starting...");

  const packs = game.packs.filter((p) => p.metadata.packageType === "module");
  await migrateCompendiums(packs, { unlock, fast, server, _state, noHooks: true });

  console.debug("PF1 | Migration | Module pack migration complete!");
  _state.finish();

  Hooks.callAll("pf1MigrationFinished", { scope: "modules" });
}

/**
 * Apply migration rules to all Documents within a single Compendium pack
 *
 * @param {foundry.documents.collections.CompendiumCollection | string} pack - Compendium (or its ID) to migrate
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendium will be ignored.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {boolean} [options.marker=true] - Add migration marker to migrated documents.
 * @param {boolean} [options.server=false] - Call server-side migration. Developers only.
 * @param {boolean} [options.prune] - Prune excess data
 * @param {MigrationCategory} [options._tracker] - Internal only. Tracker instance.
 * @throws {Error} - If defined pack is not found.
 * @returns {Promise<void>} - Promise that resolves once migration is complete.
 */
export async function migrateCompendium(
  pack,
  { unlock = false, fast = true, server = false, prune = false, marker = true, noHooks = false, _tracker } = {},
) {
  const t0 = performance.now();
  if (typeof pack === "string") {
    pack = game.packs.get(pack);
    if (!pack) throw new Error(`Compendium "${pack}" not found.`);
  }

  if (pack.index.size === 0) {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Empty; Ignoring.`);
    return false;
  }

  if (pack.locked && !unlock) {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Locked; Ignoring.`);
    return false;
  }

  const docType = pack.metadata.type;
  if (!SUPPORTED_DOCUMENT_TYPES.has(docType)) {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Unsupported document type: ${docType}; Ignoring.`);
    return false;
  }

  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "pack", collection: pack });

  // Iterate over compendium entries - applying fine-tuned migration functions
  console.log(`PF1 | Migration | Pack: ${pack.collection} | Starting...`);

  const wasLocked = pack.locked;

  // Migration progress message
  let progress = 0;
  let totalWork = pack.index.size;
  const workPadding = Math.max(1, Math.floor(pack.index.size / 100)); // 1% of total
  if (server) totalWork += workPadding;
  totalWork += workPadding;

  const progressBar = ui.notifications.info("PF1.Migration.Compendium.Progress", {
    progress: true,
    console: false,
    format: {
      pack: pack.collection,
    },
  });

  const updateProgressBar = async (n, files) => {
    progress += n;
    progressBar.update({ pct: progress / totalWork });

    // Wait for progress bar to update; Small delay for UX
    // TODO: Throttle subsequent yields
    await pf1.utils.yieldRender();
  };

  // Server-side migration; only useful for development
  if (server) {
    if (pack.locked) await pack.configure({ locked: false });

    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Server-side migration starting...`);

    progressBar.update({
      message: "PF1.Migration.Compendium.Server",
      format: { pack: pack.collection, count: pack.index.size },
    });

    await pack.migrate({ notify: false });

    await updateProgressBar(workPadding);
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Server-side migration done!`);
  }
  else {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Skipped server-side migration`);
  }

  console.debug(`PF1 | Migration | Pack: ${pack.collection} | Fetching ${pack.index.size} document(s)`);
  progressBar.update({
    message: "PF1.Migration.Compendium.Fetching",
    format: { pack: pack.collection, count: pack.index.size },
  });

  /** @type {ActorPF[]|JournalEntry[]|ItemPF[]} */
  const documents = await pack.getDocuments();

  progressBar.update({
    message: "PF1.Migration.Compendium.Progress",
    format: { pack: pack.collection, count: pack.index.size },
  });

  const updateProgressBarLabel = (processed) => {
    progressBar.update({
      message: "PF1.Migration.Compendium.Progress",
      format: { pack: pack.collection, count: pack.index.size, processed },
    });
  };
  await updateProgressBar(workPadding);

  console.debug(`PF1 | Migration | Pack: ${pack.collection} | Building update data...`);

  // Collect updates
  const updates = [];

  async function applyUpdates() {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Applying update(s) to ${updates.length} document(s)`);

    if (pack.locked) await pack.configure({ locked: false });

    // Commit updates
    try {
      await foundry.documents.modifyBatch(updates);
    }
    catch (err) {
      console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
      _tracker?.recordError({ name: game.i18n.localize(pack.metadata.label), uuid: pack.metadata.id }, err);
    }

    await updateProgressBar(updates.length);

    updates.length = 0; // Clear update array
  }

  let processed = 0;
  let noUpdates = 0;
  while (documents.length > 0) {
    processed += 1;
    const document = documents.shift();
    if (fast && isMigrated(document)) continue;

    try {
      let updateData;
      switch (docType) {
        case "Item":
          updateData = await _items.migrate(document, { commit: false, prune, marker });
          break;
        case "Actor":
          updateData = await _actors.migrate(document, { commit: false, prune, marker });
          break;
        case "Scene":
          await migrateScene(document);
          break;
      }

      if (updateData && !foundry.utils.isEmpty(updateData)) {
        updates.push(...updateData);
      }
      else {
        noUpdates += 1;
      }
    }
    catch (err) {
      _tracker?.recordError(document, err);
      console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
    }

    if (getBatchDocumentCount(updates) >= pf1.migrations.UPDATE_CHUNK_SIZE) {
      updateProgressBarLabel(processed);
      await applyUpdates();
    }

    // Force progress bar to update even if no updates occur
    if (noUpdates > 10) {
      updateProgressBarLabel(processed);
      await updateProgressBar(noUpdates);
      noUpdates = 0;
    }
  }

  if (updates.length > 0) {
    await applyUpdates();
  }
  else {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | No updates needed`);
  }

  if (wasLocked) await pack.configure({ locked: true });

  progressBar.update({ pct: 1 }); // Close progress bar

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "pack", collection: pack });

  const t1 = performance.now();
  const t = Math.round((t1 - t0) / 100) / 10;
  console.log(`PF1 | Migration | Pack: ${pack.collection} | Complete! (in ${t} s)`);
}

/**
 * Migrates world settings.
 */
async function _migrateWorldSettings() {}

/* -------------------------------------------- */
/*  Document Type Migration Helpers               */
/* -------------------------------------------- */

/**
 * Migrate data in tokens that is no longer used.
 *
 * @param {object} tokenData Token data
 * @param {object} [options] - Additional options
 * @param {pf1.documents.TokenDocumentPF} [options.token] - Token document
 * @param {boolean} [options.marker=true] - Add migration marker
 * @returns {object} - Update data
 */
export async function migrateTokenData(tokenData, { token, marker = true }) {
  const flags = tokenData.flags?.pf1 ?? {};

  const updateData = {};

  // Remove obsolete flags
  if (flags.lowLightVision !== undefined) {
    updateData["flags.pf1.lowLightVision"] = _del;
  }
  if (flags.lowLightVisionMultiplier !== undefined) {
    updateData["flags.pf1.lowLightVisionMultiplier"] = _del;
  }
  if (flags.lowLightVisionMultiplierBright !== undefined) {
    updateData["flags.pf1.lowLightVisionMultiplierBright"] = _del;
  }

  // Remove disabled but still in use flags
  if (flags.disableLowLight === false) {
    updateData["flags.pf1.disableLowLight"] = _del;
  }
  if (flags.staticSize === false) {
    updateData["flags.pf1.staticSize"] = _del;
  }
  if (flags.customVisionRules === false) {
    updateData["flags.pf1.customVisionRules"] = _del;
  }

  // Remove data from v9 vision handling
  // Added with PF1 v9.4
  if (!flags.customVisionRules) {
    let visionMode, range;
    // Attempt to preserve vision range after migration
    if (tokenData.sight.visionMode !== "basic") {
      if (tokenData.sight.range !== 0) range = 0;
      visionMode = "basic";
    }

    // HACK: Foundry V13 does not allow deleting these to reset them, so we reset them via temporary document
    const { saturation, brightness, attenuation, contrast } = TokenDocument.schema.getInitialValue().sight;
    updateData.sight = { saturation, brightness, attenuation, contrast, range, visionMode };

    if (tokenData.detectionModes?.length) updateData.detectionModes = [];
  }

  // Record migrated version
  if (marker && !foundry.utils.isEmpty(updateData)) setMigratedVersion(updateData);

  return updateData;
}

/**
 * Migrate token.
 *
 * @param {pf1.documents.TokenDocumentPF} token - Token to migrate
 * @returns {Promise<pf1.documents.TokenDocumentPF | null>} - Promise to updated document,. or null if no update was done.
 */
export async function migrateToken(token) {
  const tokenData = token.toObject();
  const updateData = await migrateTokenData(tokenData, { token });

  if (!foundry.utils.isEmpty(updateData)) {
    return token.update(foundry.utils.expandObject(updateData), contextMarker());
  }
}

/**
 * Migrate singular scene document.
 *
 * @param {foundry.documents.Scene} scene - Scene document to update.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.marker] - Add migration marker
 * @param {boolean} [options.fast] - Skip already migrated
 * @param {MigrationCategory} [options._tracker=null]
 * @param {MigrationState} [options._state=null]
 * @returns {Promise<boolean>} - Promise that resolves to true or false, depending if migration was performed.
 */
export async function migrateScene(scene, { fast = true, marker = true, _state, _tracker } = {}) {
  console.log(`PF1 | Migration | Scene: ${scene.name} | Starting...`);

  /** @type {pf1.documents.TokenDocumentPF[]} */
  const tokens = scene.tokens.filter((t) => t.isOwner);
  console.debug(`PF1 | Migration | Scene: ${scene.name} | Tokens:`, tokens.length);

  const actors = tokens.filter((t) => !t.isLinked && t.actor).map((t) => t.actor);

  if (tokens.length === 0) {
    console.log(`PF1 | Migration | Scene: ${scene.name} | Skipped!`);
    return false;
  }

  let progress = 0;
  const progressTotal = tokens.length + actors.length + 1;

  const progressBar = ui.notifications.info("PF1.Migration.Scene.Tokens", {
    progress: true,
    console: false,
    format: {
      scene: scene.name,
      count: tokens.length,
    },
  });

  const t0 = performance.now();

  const addProgress = async () => {
    progressBar.update({ pct: progress++ / progressTotal });
    const t1 = performance.now();
    // Wait for progress bar to update; Small delay for UX; but do so only if we've spent at least 500ms on this task
    if (t1 - t0 > 500) {
      await pf1.utils.yieldRender();
      // TODO: Throttle follow-up yields to once every ~200ms
    }
  };

  try {
    // Tokens
    for (const token of tokens) {
      await addProgress();

      if (fast && isMigrated(token)) continue;

      try {
        await migrateToken(token);
      }
      catch (err) {
        _tracker?.recordError(token, err);
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${actors.token.uuid}\nError:\n`, err);
      }
    }

    progressBar.update({ pct: progress++ / progressTotal });

    // Unlinked actors
    for (const actor of actors) {
      await addProgress();

      if (fast && isMigrated(actor)) continue;

      try {
        const updates = await _actors.migrate(actor, { marker, commit: false });
        if (updates?.length) {
          console.debug(`PF1 | Migration | Actor: ${actor.name} [${actor.uuid}] | Applying updates...`);
          await foundry.documents.modifyBatch(updates);
        }
      }
      catch (err) {
        _tracker?.recordError(actor, err);
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${actor.uuid}\nError:\n`, err);
      }
    }

    progressBar.update({ pct: 1 });
    await pf1.utils.yieldRender();

    // Mark last migrated version
    if (game.user.isGM) await scene.setFlag("pf1", "migration", game.system.version);
  }
  catch (err) {
    _tracker?.recordError(scene, err);
    console.error(`PF1 | Migration | Scene: ${scene.name} | ${scene.uuid}\nError:\n`, err);
  }
  console.log(`PF1 | Migration | Scene: ${scene.name} | Complete!`);

  return true;
}

/**
 * Migrate tokens in a single scene.
 *
 * @deprecated - Use {@link pf1.migrations.migrateScene()} instead. To be removed with PF1 vNEXT+1.
 * @category Deprecated
 * @param {Scene} scene - The Scene to Update
 * @param {object} [options] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options._state=null] - Internal use only.
 * @param {MigrationCategory} [options._tracker=null] - Internal use only.
 */
export async function migrateSceneTokens(scene, { fast = true, _state = null, _tracker = null } = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.migrations.migrateSceneTokens() is deprecated in favor of pf1.migrations.migrateScene()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    },
  );

  for (const token of scene.tokens) {
    if (!token.isOwner) continue;

    if (fast && isMigrated(token)) continue;

    try {
      await migrateToken(token);
    }
    catch (err) {
      _tracker?.recordError(token, err);
      console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.uuid}\nError:\n`, err);
    }
  }
}

/**
 * Migrate unlinked actors on a single scene.
 *
 * @deprecated - Use {@link pf1.migrations.migrateScene()} instead. To be removed with PF1 vNEXT+1.
 * @category Deprecated
 * @param {Scene} scene - Scene to migrate actors in.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {MigrationState} [options._state=null] - Internal use only.
 * @param {MigrationCategory} [options._tracker=null] - Internal use only.
 * @returns {Promise<void>}
 */
export async function migrateSceneActors(scene, { fast = true, marker = true, _state = null, _tracker = null } = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.migrations.migrateSceneActors() is deprecated in favor of pf1.migrations.migrateScene()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    },
  );

  for (const token of scene.tokens) {
    if (token.isLinked) continue;
    const actor = token.actor;
    if (!actor?.isOwner) continue;

    if (fast && isMigrated(actor)) continue;

    try {
      const updates = await _actors.migrate(actor, { marker, commit: false });
      if (updates?.length) {
        console.debug(`PF1 | Migration | Actor: ${actor.name} [${actor.uuid}] | Applying updates...`);
        await foundry.documents.modifyBatch(updates);
      }
    }
    catch (err) {
      _tracker?.recordError(token, err);
      console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.uuid}\nError:\n`, err);
    }
  }
}

/**
 * Consolidate Datamodel
 *
 * Commits document data to ensure it is the truth. This removes hidden old data and prunes other excess data.
 *
 * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} doc - Document to consolidate data for.
 * @returns {Promise<pf1.documents.ItemPF | pf1.documents.ActorPF | void>} - Result of update() call.
 */
export async function consolidate(doc) {
  if (!(doc instanceof Item || doc instanceof Actor)) throw new Error("doc must be Item or Actor");

  const updateData = {
    system: _replace(doc.system.toObject()),
  };

  if (doc instanceof Actor) {
    updateData.items = doc.items.map((item) => ({
      _id: item.id,
      system: _replace(item.system.toObject()),
    }));
  }

  // TODO: Modify batch for actor updates
  return doc.update(updateData);
}

/**
 * Commit fragile datamodel migrations to prevent data corruption.
 *
 * @param {object} [options] - Options
 * @param {boolean} [options.force] - Force mitigation pass
 */
export async function mitigateDataCorruption({ force = false } = {}) {
  if (import.meta.env.DEV) {
    if (force !== true) {
      console.debug("PF1 | Data corruption mitigation must be forced for development builds; ignored.");
      return;
    }
  }

  if (force !== true) {
    const { need, from } = check();
    if (!need) {
      console.debug("PF1 | World already migrated to version %s", game.system.version);
      return;
    }

    // Block player interactions if active GM is present
    const { activeGM } = game.users;
    if (activeGM && !activeGM?.isSelf) {
      console.debug("PF1 | Migration needed with GM present. Waiting for GM to finish migrating...");
      const app = pf1.migrations.mitigation.UserInteractionBlocker.init({
        text: game.i18n.localize("PF1.Migration.InProgressGM"),
      });

      // Check version again just in case before blocking
      if (game.settings.get("pf1", "systemMigrationVersion") !== game.system.version) {
        // Unblocking is handled by the setting onChange
        app.block();
        await app.promise;
      }
      return;
    }
  }

  pf1.migrations.isMigrating = true;

  const previousVersion = game.settings.get("pf1", "systemMigrationVersion");

  // Collect types that must be forcibly re-committed
  const types = {};
  if (force !== true) {
    for (const [v, docs] of Object.entries(MUST_COMMIT)) {
      if (import.meta.env.DEV) {
        // DEV: Ignore future versions
        if (foundry.utils.isNewerVersion(v, game.system.version)) continue;
      }
      if (foundry.utils.isNewerVersion(v, previousVersion)) {
        for (const [docName, types] of Object.entries(docs)) {
          types[docName] ??= [];
          types[docName].push(...types);
        }
      }
    }
  }

  console.debug("PF1 | Mitigating fragile Foundry migrations.");

  await pf1.migrations.mitigation.consolidateAll({ force, types });

  pf1.migrations.isMigrating = false;

  console.debug("PF1 | Done preventing potential data corruption.");
}

/**
 * Check for Migration Need
 *
 * @returns {{need:boolean,from:string}} - Details
 */
export function check() {
  let previousMigration = game.settings.get("pf1", "systemMigrationVersion");

  // Ensure version has at least 2 parts in all cases
  const parts = previousMigration.split(".");
  if (parts.length < 2) parts.push("0");
  previousMigration = parts.join(".");

  return {
    need: Object.keys(MUST_COMMIT).some((v) => foundry.utils.isNewerVersion(v, previousMigration)),
    from: previousMigration,
  };
}

/**
 * Start/Wait for Migration
 *
 * Automatically called during world launch if there is need for it.
 *
 * @internal
 * @returns {Promise<void>}
 */
export async function autoMigrate() {
  const { from, need } = check();
  if (need !== true) {
    console.debug("PF1 | Auto-migration already completed for version %s", game.system.version);
    return;
  }

  if (import.meta.env.DEV) {
    console.debug("PF1 | Auto-migrate disabled for development builds.");
    return;
  }

  // Inform users who aren't running migration
  const activeGM = game.users.activeGM;
  if (activeGM && !activeGM.isSelf) {
    // TODO: Block user interactions until migration is complete
    ui.notifications.warn("PF1.Migration.InProgressGM", { localize: true, permanent: true });
    return;
  }

  const options = {};
  // Omit dialog for new worlds with presumably nothing to migrate
  if (from === "0.0.0") options.dialog = false;
  else {
    // Abort for unsupported legacy versions
    if (foundry.utils.isNewerVersion(SUPPORTED_MINIMUM_VERSION, from)) {
      return void ui.notifications.error("PF1.Migration.Unsupported", { format: { version: from }, permanent: true });
    }

    console.debug("PF1 | Migration |", from, "to", game.system.version);
  }

  await pf1.migrations.migrateWorld(options);

  // TODO: Reload clients
}
