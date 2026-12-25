/**
 * Primary migration handling
 */

import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../const.mjs";
import { isMigrated, initializeStateAndDialog } from "./migration-utils.mjs";
import { getLegacyWorldSettingValue } from "./setting-migration.mjs";

/** @import {SystemData,UpdateData,ItemData} from "./migration" */

const PRIMARY_ACTORS = /** @type {const} */ (["character", "npc"]);
const SECONDARY_ACTORS = /** @type {const} */ (["vehicle", "haunt", "trap"]);
const PHYSICAL_ITEMS = /** @type {const} */ (["weapon", "equipment", "loot", "implant", "container", "consumable"]);
const ACTION_ITEMS = /** @type {const} */ (["attack", "feat", "spell", "weapon", "equipment", "loot", "implant", "consumable"]);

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
    // .attributes.spells.spellbooks to items & other changes
    Actor: [...PRIMARY_ACTORS],
    // .links.classAssociations -> .links.supplements
    // .effectNotes & .attackNotes -> .notes
    // .items unfolding
    // actiondata changes
    Item: ["class", "container", ...ACTION_ITEMS],
  },
});

/**
 * Migration from versions older than this not supported.
 */
const SUPPORTED_MINIMUM_VERSION = "0.82.5";

export const UPDATE_CHUNK_SIZE = 50;

/**
 * Mutable migration lifecycle state holder.
 * Always update through {@link setIsMigrating} (never assign directly to an ES module namespace export).
 */
export const migrationState = {
  isMigrating: false,
};

/**
 * Live read-only ESM binding reflecting whether the system is currently migrating the world.
 * Mutate strictly via {@link setIsMigrating}.
 *
 * @type {boolean}
 */
export let isMigrating = false;

/**
 * Read whether the system is currently migrating the world.
 *
 * @returns {boolean}
 */
export function getIsMigrating() {
  return migrationState.isMigrating;
}

/**
 * Update whether the system is currently migrating the world.
 *
 * @param {boolean} value
 * @returns {boolean}
 */
export function setIsMigrating(value) {
  const normalized = Boolean(value);
  migrationState.isMigrating = normalized;
  isMigrating = normalized;
  return normalized;
}

/**
 * Migrate compendiums.
 *
 * @see {@link migrateCompendium}
 *
 * @param {Array<string | WorldCollection> | null} [packs=null] - Array of pack IDs or packs to migrate. If null, all packs will be migrated.
 * @param {object} [options={}] - Additional options to pass along.
 * @param {boolean} [options.unlock=false] - If false, locked compendiums are ignored.
 * @param {boolean} [options.legacy]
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
  { unlock = false, fast = true, legacy = false, _state, server = false, prune = false, noHooks = false, dialog = null } = {},
) {
  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "packs", packs: foundry.utils.deepClone(packs) });
    Hooks.callAll("pf1.migration.start", { scope: "packs", packs: foundry.utils.deepClone(packs) });
  }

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
      const done = await pf1.migrations.pack.migrate(pack, { unlock, fast, legacy, server, prune, noHooks: true, _tracker });
      if (done === false) {
        _tracker?.ignoreEntry(pack);
        continue;
      }
    }
    catch (err) {
      console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
      _tracker?.recordError({ name: _loc(pack.metadata.label), uuid: pack.metadata.id }, err);
    }

    _tracker?.finishEntry(pack);
  }

  _tracker?.finish();
  if (localState) _state?.finish();

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "packs", packs: foundry.utils.deepClone(packs) });
    Hooks.callAll("pf1.migration.finished", { scope: "packs", packs: foundry.utils.deepClone(packs) });
  }
}

let migrateSystem;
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
async function _migrateSystem({
  unlock = true,
  fast = false,
  server = true,
  prune = true,
  _state,
  dialog = {},
} = {}) {
  Hooks.callAll("pf1.migration.start", { scope: "system" });

  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.System", dialog);
  _state.unlock = unlock;
  _state.fast = fast;

  _state.start();
  console.debug("PF1 | Migration | System migration starting...");

  /** @type {foundry.documents.collections.CompendiumCollection[]} */
  const packs = [...game.packs.system];

  await migrateCompendiums(packs, { unlock, fast, legacy: true, server, prune, _state, dialog: false, noHooks: true });

  console.debug("PF1 | Migration | System migration complete!");
  _state.finish();

  Hooks.callAll("pf1.migration.finished", { scope: "system" });
}

if (import.meta.env.DEV)
  migrateSystem = _migrateSystem;
else {
  migrateSystem = function migrateSystem() {
    throw new Error("Development use only");
  };
}

export { migrateSystem };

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
 * @param {boolean} [options.legacy] - Apply legacy ID conversions.
 * @param {object} [options.dialog={}] - Dialog options. Falsy disables the dialog.
 * @param {MigrationState} [options._state] - Internal only. State tracker instance.
 * @returns {Promise<void>}
 */
export async function migrateModules({ unlock = true, server = true, fast = true, legacy = false, _state, dialog = {} } = {}) {
  pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "modules" });
  Hooks.callAll("pf1.migration.start", { scope: "modules" });

  _state = await initializeStateAndDialog(_state, "PF1.Migration.Category.Modules", dialog);
  _state.unlock = unlock;
  _state.fast = fast;

  _state.start();
  console.debug("PF1 | Migration | Module pack migration starting...");

  const packs = game.packs.filter((p) => p.metadata.packageType === "module");
  await migrateCompendiums(packs, { unlock, fast, legacy, server, _state, noHooks: true });

  console.debug("PF1 | Migration | Module pack migration complete!");
  _state.finish();

  pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "modules" });
  Hooks.callAll("pf1.migration.finished", { scope: "modules" });
}

/**
 * Check for Migration Need
 *
 * @returns {{need:boolean,from:string}} - Details
 */
export function check() {
  const activeMigration = game.settings.get(SYSTEM_ID, "systemMigrationVersion");
  const hasActiveMigration = typeof activeMigration === "string" && activeMigration.length > 0 && activeMigration !== "0.0.0";

  let previousMigration = hasActiveMigration ? activeMigration : "0.0.0";
  // Fallback to legacy PF1 world setting only when pf1-next has not recorded a schema version yet
  if (!hasActiveMigration) {
    const legacyMigration = getLegacyWorldSettingValue("systemMigrationVersion");
    if (typeof legacyMigration === "string" && legacyMigration.length > 0 && legacyMigration !== "0.0.0") {
      previousMigration = legacyMigration;
    }
  }

  // Ensure version has at least 2 parts in all cases
  const parts = previousMigration.split(".");
  if (parts.length < 2) parts.push("0");
  previousMigration = parts.join(".");

  return {
    // Always migrate imported legacy worlds until pf1-next.systemMigrationVersion is stamped,
    // even if legacy pf1.systemMigrationVersion is already >= 12.0.
    need: !hasActiveMigration || Object.keys(MUST_COMMIT).some((v) => foundry.utils.isNewerVersion(v, previousMigration)),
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
    console.debug("PF1 | Auto-migration already completed for schema version %s (system version %s)", MIGRATION_SCHEMA_VERSION, game.system.version);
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

  const options = { from };
  // Omit dialog for new worlds with presumably nothing to migrate
  if (from === "0.0.0") options.dialog = false;
  else {
    // Abort for unsupported legacy versions
    if (foundry.utils.isNewerVersion(SUPPORTED_MINIMUM_VERSION, from)) {
      return void ui.notifications.error("PF1.Migration.Unsupported", { format: { version: from }, permanent: true });
    }

    console.debug("PF1 | Migration |", from, "to schema", MIGRATION_SCHEMA_VERSION, `(system ${game.system.version})`);
  }

  await pf1.migrations.world.migrate(options);

  // TODO: Reload clients
}

/**
 * @deprecated - Use `pf1.migrations.actor.migrate()` instead.
 * @param {Actor} actor
 * @param {object} [options]
 */
export async function migrateActor(actor, options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateActor() is deprecated in favor of pf1.migrations.actor.migrate()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.actor.migrate(actor, options); ;
}

/**
 * @deprecated - Use `pf1.migrations.world.migrateActors()` instead.
 * @param {object} [options]
 */
export async function migrateActors(options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateActors() is deprecated in favor of pf1.migrations.world.migrateActors()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.world.migrateActors(options); ;
}

/**
 * @deprecated - Use `pf1.migrations.item.migrate()` instead.
 * @param {Item} item
 * @param {object} [options]
 */
export async function migrateItem(item, options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateItem() is deprecated in favor of pf1.migrations.item.migrate()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.item.migrate(item, options);
}

/**
 * @deprecated - Use `pf1.migrations.world.migrateItems()` instead.
 * @param {object} [options]
 */
export async function migrateItems(options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateItems() is deprecated in favor of pf1.migrations.world.migrateItems()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.world.migrateItems(options);
}

/**
 * @deprecated - Use `pf1.migrations.scene.migrate()` instead.
 * @param {Scene} scene
 * @param {object} [options]
 */
export async function migrateScene(scene, options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateScene() is deprecated in favor of pf1.migrations.scene.migrate()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.scene.migrate(scene, options);
}

/**
 * @deprecated - Use `pf1.migrations.world.migrateScenes()` instead.
 * @param {object} [options]
 */
export async function migrateScenes(options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateScenes() is deprecated in favor of pf1.migrations.world.migrateScenes()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.world.migrateScenes(options);
}

/**
 * @deprecated - Use `pf1.migrations.token.migrate()` instead.
 * @param {TokenDocument} token
 * @param {object} [options]
 */
export async function migrateToken(token, options) {
  foundry.utils.logCompatibilityWarning("pf1.migrations.migrateToken() is deprecated in favor of pf1.migrations.token.migrate()", {
    since: "PF1 v12",
    until: "PF1 v13",
  });
  return pf1.migrations.token.migrate(token, options);
}

/**
 * Migrate tokens in a single scene.
 *
 * @deprecated - Use {@link pf1.migrations.scene.migrate()} instead. To be removed with PF1 v13.
 * @category Deprecated
 * @param {Scene} scene - The Scene to Update
 * @param {object} [options] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options._state=null] - Internal use only.
 * @param {MigrationCategory} [options._tracker=null] - Internal use only.
 */
export async function migrateSceneTokens(scene, { fast = true, _state = null, _tracker = null } = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.migrations.migrateSceneTokens() is deprecated in favor of pf1.migrations.scene.migrate()",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );

  for (const token of scene.tokens) {
    if (!token.isOwner) continue;

    if (fast && isMigrated(token)) continue;

    try {
      await pf1.migrations.token.migrate(token);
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
 * @deprecated - Use {@link pf1.migrations.scene.migrate()} instead. To be removed with PF1 v13.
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
    "pf1.migrations.migrateSceneActors() is deprecated in favor of pf1.migrations.scene.migrate()",
    {
      since: "PF1 v12",
      until: "PF1 v13",
    },
  );

  for (const token of scene.tokens) {
    if (token.isLinked) continue;
    const actor = token.actor;
    if (!actor?.isOwner) continue;

    if (fast && isMigrated(actor)) continue;

    try {
      const updates = await pf1.migrations.actor.migrate(actor, { marker, commit: false });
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
