import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../const.mjs";
import { isMigrated, initializeStateAndDialog, SUPPORTED_DOCUMENT_TYPES } from "./migration-utils.mjs";
import { setIsMigrating } from "./migration.mjs";

/**
 * Perform a system migration for the entire World,
 * applying migrations for Actors, Items, Scenes, Tokens and Compendium packs
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendiums are ignored.
 * @param {boolean} [options.legacy=false] - Allow legacy conversions that may interfere with new content.
 * @param {boolean} [options.systemPacks=false] - Migrate system packs.
 * @param {string} [options.from] - Migrate as if coming from this version
 * @param {object} [options.dialog={}] - Progress dialog options. Set to falsy to disable the dialog.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.server=false] - Perform server-side migration of packs.
 * @param {MigrationState} [options._state] - Migration state tracker
 * @returns {Promise<void>} - A Promise which resolves once the migration is completed
 */
export async function migrate({
  unlock = false,
  fast = true,
  legacy,
  server = false,
  systemPacks = false,
  from,
  dialog = {},
  _state,
} = {}) {
  const activeGM = game.users.activeGM;
  const isActiveGM = activeGM?.isSelf ?? false;

  const { need: needMigration } = pf1.migrations.check();

  if (from && !foundry.utils.isNewerVersion(from, "11.11")) {
    legacy ??= true;
  }

  // Deny migration if migration is in progress and there's an active GM,
  // otherwise assume it's an error and allow migration to start anew.
  // Don't check for the setting to avoid migration state getting stuck, only trust the in-memory state
  if (needMigration && activeGM && !isActiveGM) {
    return void ui.notifications.error(_loc("PF1.Migration.InProgress"));
  }

  setIsMigrating(true);
  let sMsgId;
  try {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "world" });
    Hooks.callAll("pf1.migration.start", { scope: "world" });

    _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.World", dialog);
    _state.unlock = unlock;
    _state.fast = fast;

    _state.start();

    sMsgId = ui.notifications.info("PF1.Migration.Start", {
      format: { version: MIGRATION_SCHEMA_VERSION },
      permanent: true,
      console: false,
    });
    console.log("PF1 | Migration | Starting...");

    let subMigrationErrors = 0;

    // One-time idempotent copy of legacy "pf1" world settings into "pf1-next" (never clobbers existing values)
    if (isActiveGM) {
      try {
        await pf1.migrations.settings?.migrate?.();
      }
      catch (err) {
        subMigrationErrors += 1;
        console.error("PF1 | Migration | Settings migration failed:", err);
      }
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

    const t0 = performance.now();

    // Migrate World Actors
    const actorMigration = Promise.resolve().then(() => pf1.migrations.world.migrateActors({ _state, fast, legacy, noHooks: true }));

    // Migrate World Items
    const itemMigration = Promise.resolve().then(() => pf1.migrations.world.migrateItems({ _state, fast, legacy, noHooks: true }));

    let packMigration = Promise.resolve(),
      chatMigration = Promise.resolve();

    if (isActiveGM) {
      // Migrate chat messages
      chatMigration = Promise.resolve().then(() => pf1.migrations.chat.migrate({ _state, fast, legacy, noHooks: true }));

      // Migrate Compendium Packs
      const packs = game.packs.filter((p) => {
        const source = p.metadata.packageType;
        // Ignore modules, adventures, etc.
        if (!["world", "system"].includes(source)) return false;
        // Ignore system packs unless configured to include them
        if (source === "system" && !systemPacks) return false;
        // Ignore unsupported pack types
        return SUPPORTED_DOCUMENT_TYPES.has(p.metadata.type);
      });

      packMigration = Promise.resolve().then(() => pf1.migrations.migrateCompendiums(packs, { unlock, fast, legacy, server, _state, noHooks: true }));
    }

    // Migrate Unlinked Actors (base actors must finish before unlinked actors are migrated)
    try {
      await actorMigration;
    }
    catch (err) {
      subMigrationErrors += 1;
      console.error("PF1 | Migration | Actor migration failed:", err);
    }

    const sceneMigration = Promise.resolve().then(() => pf1.migrations.world.migrateScenes({ _state, fast, legacy, noHooks: true }));

    // Wait for migrations to finish
    const settled = await Promise.allSettled([itemMigration, packMigration, sceneMigration, chatMigration]);
    for (const outcome of settled) {
      if (outcome.status === "rejected") {
        subMigrationErrors += 1;
        console.error("PF1 | Migration | Sub-migration failed:", outcome.reason);
      }
    }

    const t1 = performance.now();
    const td = Math.floor((t1 - t0) / 100) / 10;

    // Remove start message
    if (sMsgId !== undefined) {
      ui.notifications.remove(sMsgId);
      sMsgId = undefined;
    }

    const totalErrors = subMigrationErrors + Number(_state?.errors ?? 0);
    if (totalErrors > 0) {
      ui.notifications.warn("PF1.Migration.EndWithErrors", {
        format: { version: MIGRATION_SCHEMA_VERSION, errors: totalErrors },
        console: false,
      });
      console.warn(`PF1 | Migration | Completed with ${totalErrors} error(s) (in ${td} s); skipping systemMigrationVersion stamp.`);
    }
    else {
      ui.notifications.success("PF1.Migration.End", { format: { version: MIGRATION_SCHEMA_VERSION }, console: false });
      console.log(`PF1 | Migration | Completed! (in ${td} s)`);

      if (isActiveGM) {
        // Set the migration schema version as complete (decoupled from game.system.version)
        await game.settings.set(SYSTEM_ID, "systemMigrationVersion", MIGRATION_SCHEMA_VERSION);
      }
    }
  }
  finally {
    if (sMsgId !== undefined) {
      ui.notifications.remove(sMsgId);
    }
    _state?.finish();
    setIsMigrating(false);

    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "world" });
    Hooks.callAll("pf1.migration.finished", { scope: "world" });
  }
}

/**
 * Migrate actors directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast] - If true, skip already migrated documents.
 * @param {boolean} [options.legacy]
 * @param {boolean} [options.marker] - Add migration markers.
 * @param {MigrationState} [options._state] - Internal use only. State tracker.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateActors({ fast, legacy, marker, _state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "actors" });
    Hooks.callAll("pf1.migration.start", { scope: "actors" });
  }

  // Locally generated state tracker
  const localState = !_state;
  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Actors", dialog);

  if (localState) _state?.start();

  const _tracker = _state?.createCategory("actors", "PF1.Migration.Category.Actors", true);

  console.log("PF1 | Migration | Actors directory starting...");
  _tracker?.start();

  _tracker?.setTotal(game.actors.size);
  _tracker?.setInvalid(game.actors.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const actor of game.actors) {
    if (!actor.isOwner || (fast && isMigrated(actor))) {
      _tracker?.ignoreEntry(actor);
      continue;
    }

    _tracker?.startEntry(actor);

    try {
      const updates = await pf1.migrations.actor.migrate(actor, { legacy, marker, commit: false });

      if (updates?.length) {
        const updateCount = updates.reduce((total, cur) => total + (cur.data?.length || cur.updates?.length), 0);
        console.debug(`PF1 | Migration | Actor | ${actor.name} [${actor.uuid}] | Applying ${updateCount} updates...`);
        await foundry.documents.modifyBatch(updates);
        await pf1.utils.yieldRender();
      }
    }
    catch (err) {
      _tracker?.recordError(actor, err);
      console.error(`PF1 | Migration | Actor: ${actor.name} [${actor.uuid}]\nError:\n`, err);
    }

    _tracker?.finishEntry(actor);
  }

  console.log("PF1 | Migration | Actors directory complete!");
  _tracker?.finish();
  if (localState) _state?.finish();

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "actors" });
    Hooks.callAll("pf1.migration.finished", { scope: "actors" });
  }
}

/**
 * Migrate items directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {boolean} [options.legacy]
 * @param {MigrationState} [options._state] - Internal use only.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateItems({ fast = true, legacy = false, _state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "items" });
    Hooks.callAll("pf1.migration.start", { scope: "items" });
  }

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
      const updates = await pf1.migrations.item.migrate(worldItem, { item: worldItem, legacy, reservedIds, commit: false });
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

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "items" });
    Hooks.callAll("pf1.migration.finished", { scope: "items" });
  }
}

/**
 * Migrate all world scenes.
 *
 * @see {@link pf1.migrations.scene.migrate}
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast=true] - Skip already migrated documents.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {MigrationState} [options._state] - Internal use only. State tracker.
 * @returns {Promise<void>}
 */
export async function migrateScenes({ fast, _state, noHooks = false, dialog = null } = {}) {
  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "scenes" });
    Hooks.callAll("pf1.migration.start", { scope: "scenes" });
  }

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
      const done = await pf1.migrations.scene.migrate(scene, { fast, _state, _tracker });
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

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "scenes" });
    Hooks.callAll("pf1.migration.finished", { scope: "scenes" });
  }
}
