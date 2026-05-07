import { MigrationDialog } from "@app/migration/migration-dialog.mjs";
import { MigrationState } from "./migration/migration-state.mjs";

export { movedAssets as assets } from "./migration/asset-moves.mjs";

export * as mitigation from "./migration/mitigation.mjs";
import * as chat from "./migration/chat-migration.mjs";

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
 * Moved compendium content.
 */
export const moved = /** @type {const} */ ({
  // Trapfinding (v10)
  "Compendium.pf1.class-abilities.Item.OhHKCLQXoMlYNodk": "Compendium.pf1.class-abilities.Item.pEODJDoTk7uhCZY7",
  // Trap Sense (v10)
  "Compendium.pf1.class-abilities.Item.fb00TzBa32sSisGb": "Compendium.pf1.class-abilities.Item.BoEkMviJrW0PKmhj",
  // Danger Sense (v10)
  "Compendium.pf1.class-abilities.Item.4bcGnKYf9beV0nfa": "Compendium.pf1.class-abilities.Item.sTlu3zgAEDdJnER5",
  // Fast Movement (v10)
  "Compendium.pf1.class-abilities.Item.dvQdP8QfrDA9Lxzk": "Compendium.pf1.class-abilities.Item.9EX00obqhGHcrOdp",
  // A Thousand Faces (v11)
  "Compendium.pf1.class-abilities.Item.cBwQdqQ4KmVBck3t": "Compendium.pf1.class-abilities.Item.MXj2WoyW7vLxiVYw",
  // Poison Use (v11)
  "Compendium.pf1.class-abilities.Item.kKaz5A6XbuxgVvhO": "Compendium.pf1.class-abilities.Item.A54sLfcyoR5HGNbP",
  "Compendium.pf1.class-abilities.Item.AmsnoKelAxLttUbj": "Compendium.pf1.class-abilities.Item.A54sLfcyoR5HGNbP",
  // Trap Sense (V11)
  "Compendium.pf1.class-abilities.Item.KbhRBQE5ZyYedJo6": "Compendium.pf1.class-abilities.Item.BoEkMviJrW0PKmhj",
  // Still Mind (V12)
  "Compendium.pf1.class-abilities.Item.TTn7hey3SfqaTsLr": "Compendium.pf1.class-abilities.Item.8VUae7CIgCidvSfg",
});

export const SHEET_RENAMES = /** @type {const} */ ({
  ActorSheetPFCharacter: "CharacterSheetPF ",
  ActorSheetPFNPC: "NPCSheetPF",
  ActorSheetPFNPCLoot: "LootSheetPF",
  ActorSheetPFNPCLite: "NPCLiteSheetPF",
  ActorSheetPFVehicle: "VehicleSheetPF",
  ActorSheetPFTrap: "TrapSheetPF",
  ActorSheetPFHaunt: "HauntSheetPF",
});

export const compendiumRenames = /** @type {const} */ ({
  racialhd: "racial-hd",
  commonbuffs: "buffs",
  mythicpaths: "mythic-paths",
  "pf1e-rules": "rules",
  "sample-macros": "macros",
});

export function registerRedirects() {
  for (const [oldUuid, newUuid] of Object.entries(moved)) {
    CONFIG.compendium.uuidRedirects[oldUuid] = newUuid;
  }

  const prefix = `Compendium.${game.system.id}`;
  for (const [oldName, newName] of Object.entries(compendiumRenames)) {
    CONFIG.compendium.uuidRedirects[`${prefix}.${oldName}`] = `${prefix}.${newName}`;
  }
}

/**
 * Material ID changes done with v10.5
 */
const materialChanges = {
  nexavarianSteel: "nexavaranSteel",
  alchemicalsilver: "alchemicalSilver",
  angelskin: "angelSkin",
  bloodcrystal: "bloodCrystal",
  coldiron: "coldIron",
  darkleafcloth: "darkleafCloth",
  eelhide: "eelHide",
  elysianbronze: "elysianBronze",
  fireforgedsteel: "fireForgedSteel",
  frostforgedsteel: "frostForgedSteel",
  griffonmane: "griffonMane",
  liquidglass: "liquidGlass",
  livingsteel: "livingSteel",
  pyresteel: "pyreSteel",
  singingsteel: "singingSteel",
  spiresteel: "spireSteel",
};

const contextMarker = () => ({ pf1: { action: "migration" } });

/**
 * An indicator for whether the system is currently migrating the world.
 *
 * @type {boolean}
 */
// biome-ignore lint/style/useConst: changed at runtime
export let isMigrating = false;

/**
 * Test if provided document has been migrated to current version.
 *
 * @remarks
 * - This only tests migration flag.
 *
 * @param {foundry.abstract.Document} doc - Any document to test
 * @returns {boolean} - Migration matches current version
 */
export function isMigrated(doc) {
  const migration = doc.flags?.pf1?.migration; // No getFlag() to support pack index entries
  if (migration) {
    return !foundry.utils.isNewerVersion(game.system.version, migration);
  }
  return false;
}

/**
 * Initialize {@link MigrationState} and {@link MigrationDialog}
 *
 * @param {MigrationState} [state] - State tracker
 * @param {string} [label] - Label
 * @param {object} [dialog=null] - If falsy, disable dialog. Otherwise options for the dialog.
 * @returns {MigrationState} - Original state or newly initialized one.
 */
async function initializeStateAndDialog(state, label, dialog = null) {
  state ??= new MigrationState(label);
  if (dialog) await MigrationDialog.initialize(state, label, dialog);

  return state;
}

/**
 * Conform type update to Foundry requirements.
 *
 * @remarks
 * - Update data MUST be expanded
 *
 * @param {object} updateData - Update data
 * @param {object} original - Original data
 */
function conformTypeUpdate(updateData, original) {
  if (!updateData.type) return;
  if (updateData.type === (original.type || "base")) return;

  updateData["==system"] = foundry.utils.mergeObject(original.system, updateData.system, {
    performDeletions: true,
    inplace: false,
  });

  delete updateData.system;
}

/**
 * Perform a system migration for the entire World,
 * applying migrations for Actors, Items, Scenes, Tokens and Compendium packs
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendiums are ignored.
 * @param {boolean} [options.systemPacks=false] - Migrate system packs.
 * @param {MigrationState} [options.state] - Migration state tracker
 * @param {object} [options.dialog={}] - Progress dialog options. Set to falsy to disable the dialog.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.server=false] - Perform server-side migration of packs.
 * @returns {Promise<void>} - A Promise which resolves once the migration is completed
 */
export async function migrateWorld({
  unlock = false,
  fast = true,
  server = false,
  systemPacks = false,
  state,
  dialog = {},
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

  state = await initializeStateAndDialog(state, "PF1.Migration.Category.World", dialog);
  state.unlock = unlock;
  state.fast = fast;

  state.start();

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
    state.createCategory("actors", "PF1.Migration.Category.Actors", true);
    state.createCategory("items", "PF1.Migration.Category.Items", true);
    state.createCategory("chat", "PF1.Migration.Category.Chat", true);
    state.createCategory("packs", "PF1.Migration.Category.Packs", true);
    state.createCategory("scenes", "PF1.Migration.Category.Scenes", true);

    // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
    await pf1.utils.yieldRender();
  }

  // Migrate World Actors
  const actorMigration = migrateActors({ state, fast, noHooks: true });

  // Migrate World Items
  const itemMigration = migrateItems({ state, fast, noHooks: true });

  let packMigration = Promise.resolve(),
    chatMigration = Promise.resolve();

  if (isActiveGM) {
    // Migrate chat messages
    chatMigration = migrateMessages({ state, fast, noHooks: true });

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

    packMigration = migrateCompendiums(packs, { unlock, fast, server, state, noHooks: true });
  }

  // Migrate Unlinked Actors
  await actorMigration; // Base actors must be migrated before unlinked actors are migrated
  const sceneMigration = migrateScenes({ state, fast, noHooks: true });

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

  state.finish();

  Hooks.callAll("pf1MigrationFinished", { scope: "world" });
}

/**
 * Migrate actors directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast] - If true, skip already migrated documents.
 * @param {MigrationState} [options.state] - Internal only. State tracker.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateActors({ fast, state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "actors" });

  // Locally generated state tracker
  const localState = !state;
  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Actors", dialog);

  if (localState) state.start();

  const tracker = state.createCategory("actors", "PF1.Migration.Category.Actors", true);

  console.log("PF1 | Migration | Actors directory starting...");
  tracker.start();

  tracker.setTotal(game.actors.size);
  tracker.setInvalid(game.actors.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const actor of game.actors) {
    if (!actor.isOwner || (fast && isMigrated(actor))) {
      tracker.ignoreEntry(actor);
      continue;
    }

    tracker.startEntry(actor);

    try {
      const updateData = await migrateActorData(actor.toObject(), undefined, { actor });
      if (!foundry.utils.isEmpty(updateData)) {
        console.log(`PF1 | Migration | Actor: ${actor.name} | Applying updates`);
        await actor.update(updateData, contextMarker());
      }
    } catch (err) {
      tracker.recordError(actor, err);
      console.error(`PF1 | Migration | Actor: ${actor.name} | Error\n`, err);
    }

    try {
      await migrateTokenDataIntoActor(actor);
    } catch (err) {
      tracker?.recordError(actor, err);
      console.error(`PF1 | Migration | Actor: ${actor.name} | Error\n`, err);
    }

    tracker.finishEntry(actor);
  }

  console.log("PF1 | Migration | Actors directory complete!");
  tracker.finish();
  if (localState) state.finish();

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "actors" });
}

/**
 * Migrate items directory.
 *
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options.state] - Internal only.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @returns {Promise<void>}
 */
export async function migrateItems({ fast = true, state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "items" });

  // Locally generated state tracker
  const localState = !state;
  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Items", dialog);

  if (localState) state.start();

  const tracker = state.createCategory("items", "PF1.Migration.Category.Items", true);

  console.log("PF1 | Migration | Items directory starting...");
  tracker.start();

  tracker.setTotal(game.items.size);
  tracker.setInvalid(game.items.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const item of game.items) {
    if (!item.isOwner || (fast && isMigrated(item))) {
      tracker.ignoreEntry(item);
      continue;
    }

    tracker.startEntry(item);

    try {
      const updateData = await migrateItemData(item.toObject(), null, { item });
      if (!foundry.utils.isEmpty(updateData)) {
        console.log(`PF1 | Migration | Item: ${item.name} | Applying updates`);
        await item.update(updateData, contextMarker());
      }
    } catch (err) {
      tracker.recordError(item, err);
      console.error(`PF1 | Migration | Item: ${item.name} | Error`, err);
    }
    tracker.finishEntry(item);
  }

  tracker.finish();
  if (localState) state.finish();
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
 * @param {MigrationState} [options.state] - Internal only. State tracker.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {object} [options.dialog=null] - Dialog configuration.
 * @returns {Promise<void>}
 */
export async function migrateScenes({ fast, state, noHooks = false, dialog = null } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "scenes" });

  // Locally generated state tracker
  const localState = !state;
  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Scenes", dialog);

  if (localState) state.start();

  const tracker = state.createCategory("scenes", "PF1.Migration.Category.Scenes", true);

  console.log("PF1 | Migration | Scene directory starting...");
  tracker.start();

  tracker.setTotal(game.scenes.size);
  tracker.setInvalid(game.scenes.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const scene of game.scenes) {
    tracker.startEntry(scene);
    try {
      const done = await migrateScene(scene, { fast, state, tracker });
      if (done) tracker.finishEntry(scene);
      else tracker.ignoreEntry(scene);
    } catch (err) {
      tracker.recordError(scene, err);
    }
  }

  tracker.finish();

  if (localState) state.finish();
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
 * @param {MigrationState} [options.state] - Migration state tracker
 * @param {object} [options.dialog=null] - Display migration dialog. Falsy disables.
 * @throws {Error} - If defined pack is not found.
 * @returns {Promise<void>} - Promise that resolves once all migrations are complete.
 */
export async function migrateCompendiums(
  packs = null,
  { unlock = false, fast = true, state, server = false, prune = false, noHooks = false, dialog = null } = {}
) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "packs", packs: foundry.utils.deepClone(packs) });

  if (packs === null) packs = [...game.packs];

  // Locally generated state tracker
  const localState = !state;
  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Packs", dialog);
  if (state) {
    state.unlock = unlock;
    state.fast = fast;
  }

  if (localState) state?.start();

  const tracker = state?.createCategory("packs", "PF1.Migration.Category.Packs", true);

  tracker?.start();
  tracker?.setTotal(packs.length);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  for (const pack of packs) {
    if (!unlock && pack.locked) {
      console.debug("PF1 | Migration |", pack.name, "| Ignored!");
      tracker?.ignoreEntry(pack);
      continue;
    }

    tracker?.startEntry(pack);

    try {
      const done = await migrateCompendium(pack, { unlock, fast, server, prune, noHooks: true, tracker });
      if (done === false) {
        tracker?.ignoreEntry(pack);
        continue;
      }
    } catch (err) {
      console.error(`PF1 | Migration | Pack: ${pack.collection} | Error\n`, err);
      tracker?.recordError({ name: game.i18n.localize(pack.metadata.label), uuid: pack.metadata.id }, err);
    }

    tracker?.finishEntry(pack);
  }

  tracker?.finish();
  if (localState) state?.finish();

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
 * @param {MigrationState} [options.state] - Internal only. State tracker.
 * @param {object} [options.dialog={}] - Migration dialog options. Falsy disables the dialog.
 * @returns {Promise<void>}
 */
export async function migrateSystem({
  unlock = true,
  fast = false,
  server = true,
  prune = true,
  state,
  dialog = {},
} = {}) {
  Hooks.callAll("pf1MigrationStarted", { scope: "system" });

  state = await initializeStateAndDialog(state, "PF1.Migration.Category.System", dialog);
  state.unlock = unlock;
  state.fast = fast;

  state.start();
  console.debug("PF1 | Migration | System migration starting...");

  /** @type {CompendiumCollection[]} */
  const packs = [...game.packs.system];

  await migrateCompendiums(packs, { unlock, fast, server, prune, state, dialog: false, noHooks: true });

  console.debug("PF1 | Migration | System migration complete!");
  state.finish();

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
 * @param {MigrationState} [options.state] - Internal only. State tracker instance.
 * @returns {Promise<void>}
 */
export async function migrateModules({ unlock = true, server = true, fast = true, state, dialog = {} } = {}) {
  Hooks.callAll("pf1MigrationStarted", { scope: "modules" });

  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Modules", dialog);
  state.unlock = unlock;
  state.fast = fast;

  state.start();
  console.debug("PF1 | Migration | Module pack migration starting...");

  const packs = game.packs.filter((p) => p.metadata.packageType === "module");
  await migrateCompendiums(packs, { unlock, fast, server, state, noHooks: true });

  console.debug("PF1 | Migration | Module pack migration complete!");
  state.finish();

  Hooks.callAll("pf1MigrationFinished", { scope: "modules" });
}

/* -------------------------------------------- */

/**
 * Apply migration rules to all Documents within a single Compendium pack
 *
 * @param {foundry.documents.collections.CompendiumCollection | string} pack - Compendium (or its ID) to migrate
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendium will be ignored.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {MigrationCategory} [options.tracker] - Internal only. Tracker instance.
 * @param {boolean} [options.marker=true] - Add migration marker to migrated documents.
 * @param {boolean} [options.server=false] - Call server-side migration. Developers only.
 * @param {boolean} [options.prune] - Prune excess data
 * @throws {Error} - If defined pack is not found.
 * @returns {Promise<void>} - Promise that resolves once migration is complete.
 */
export async function migrateCompendium(
  pack,
  { unlock = false, fast = true, server = false, prune = false, marker = true, noHooks = false, tracker } = {}
) {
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

  const updateProgressBar = async (n) => {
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
  } else {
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
  await updateProgressBar(workPadding);

  console.debug(`PF1 | Migration | Pack: ${pack.collection} | Building update data...`);

  // Collect updates
  const updates = [];

  async function applyUpdates() {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Applying update(s) to ${updates.length} document(s)`);

    if (pack.locked) await pack.configure({ locked: false });

    // Commit updates
    try {
      await getDocumentClass(docType).updateDocuments(updates, { pack: pack.collection, ...contextMarker() });
    } catch (err) {
      console.error(`PF1 | Migration | Pack: ${pack.collection} | Error:`, err);
      tracker?.recordError({ name: game.i18n.localize(pack.metadata.label), uuid: pack.metadata.id }, err);
    }

    await updateProgressBar(updates.length);

    updates.length = 0; // Clear update array
  }

  let noUpdates = 0;
  while (documents.length > 0) {
    const document = documents.shift();
    if (fast && isMigrated(document)) continue;

    try {
      let updateData;
      switch (docType) {
        case "Item":
          updateData = await migrateItemData(document.toObject(), undefined, { item: document, prune, marker });
          break;
        case "Actor":
          updateData = await migrateActorData(document.toObject(), undefined, { actor: document, prune, marker });
          break;
        case "Scene":
          await migrateScene(document);
          break;
      }

      if (updateData && !foundry.utils.isEmpty(updateData)) {
        updateData._id = document.id;
        updates.push(updateData);
      } else {
        noUpdates += 1;
      }
    } catch (err) {
      tracker?.recordError(document, err);
      console.error(`PF1 | Migration | Pack: ${pack.collection} | Error!`, err);
    }

    if (updates.length >= pf1.migrations.UPDATE_CHUNK_SIZE) {
      await applyUpdates();
    }

    // Force progress bar to update even if no updates occur
    if (noUpdates > 10) {
      await updateProgressBar(noUpdates);
      noUpdates = 0;
    }
  }

  if (updates.length > 0) {
    await applyUpdates();
  } else {
    console.debug(`PF1 | Migration | Pack: ${pack.collection} | No updates needed`);
  }

  if (wasLocked) await pack.configure({ locked: true });

  progressBar.update({ pct: 1 }); // Close progress bar

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "pack", collection: pack });

  console.log(`PF1 | Migration | Pack: ${pack.collection} | Complete!`);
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
    updateData["flags.pf1.-=lowLightVision"] = null;
  }
  if (flags.lowLightVisionMultiplier !== undefined) {
    updateData["flags.pf1.-=lowLightVisionMultiplier"] = null;
  }
  if (flags.lowLightVisionMultiplierBright !== undefined) {
    updateData["flags.pf1.-=lowLightVisionMultiplierBright"] = null;
  }

  // Remove disabled but still in use flags
  if (flags.disableLowLight === false) {
    updateData["flags.pf1.-=disableLowLight"] = null;
  }
  if (flags.staticSize === false) {
    updateData["flags.pf1.-=staticSize"] = null;
  }
  if (flags.customVisionRules === false) {
    updateData["flags.pf1.-=customVisionRules"] = null;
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
  if (marker && !foundry.utils.isEmpty(updateData)) {
    updateData["flags.pf1.migration"] = game.system.version;
  }

  return updateData;
}

/**
 * Migrate data in token or prototype token into actor
 *
 * @param {pf1.documents.ActorPF} actor
 */
async function migrateTokenDataIntoActor(actor) {
  const actorUpdate = {};
  let tokenUpdate = {};

  _migrateActorSensesFromToken(actor, tokenUpdate, actorUpdate);

  const isPrototypeToken = !actor.token;

  if (!foundry.utils.isEmpty(tokenUpdate) && isPrototypeToken) {
    actorUpdate.prototypeToken = tokenUpdate;
    tokenUpdate = {};
  }

  if (!foundry.utils.isEmpty(actorUpdate)) {
    await actor.update(actorUpdate);
  }
  if (!foundry.utils.isEmpty(tokenUpdate)) {
    await actor.token.update(tokenUpdate, { render: false });
  }
}

/**
 * Migrate sense data in token into actor
 *
 * @param {pf1.documents.ActorPF} actor
 * @param {object} tokenUpdate
 * @param {object} actorUpdate
 */
function _migrateActorSensesFromToken(actor, tokenUpdate, actorUpdate) {
  const token = actor.token ?? actor.prototypeToken;

  const flags = token.flags?.pf1;
  if (!flags) return;

  if (flags.lowLightVision) {
    foundry.utils.setProperty(actorUpdate, "system.traits.senses.ll.enabled", true);
    foundry.utils.setProperty(tokenUpdate, "flags.pf1.-=lowLightVision", null);
  }
  if (flags.lowLightVisionMultiplier > 0) {
    foundry.utils.setProperty(actorUpdate, "system.traits.senses.ll.multiplier.dim", flags.lowLightVisionMultiplier);
    foundry.utils.setProperty(tokenUpdate, "flags.pf1.-=lowLightVisionMultiplier", null);
  }
  if (flags.lowLightVisionMultiplierBright > 0) {
    foundry.utils.setProperty(
      actorUpdate,
      "system.traits.senses.ll.multiplier.bright",
      flags.lowLightVisionMultiplierBright
    );
    foundry.utils.setProperty(tokenUpdate, "flags.pf1.-=lowLightVisionMultiplierBright", null);
  }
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
 * Migrate singular actor document.
 *
 * @param {Actor} actor - Actor to migrate.
 * @returns {Promise<void>}
 */
export async function migrateActor(actor) {
  console.debug("PF1 | Migration | Starting |", actor.name, actor.uuid);

  const updateData = await migrateActorData(actor.toObject(), actor.token, { actor });
  if (!foundry.utils.isEmpty(updateData)) {
    await actor.update(updateData, contextMarker());
  }

  await migrateActiveEffectsToItems(actor);

  const resourceUpdateData = await migrateResourceLinkedItems(actor);
  if (!foundry.utils.isEmpty(resourceUpdateData)) {
    await actor.updateEmbeddedDocuments("Item", resourceUpdateData, contextMarker());
  }
  console.debug("PF1 | Migration | Finished |", actor.name, actor.uuid);
}

/**
 * Migrate linked resource items to invert their charge-sharing relationship.
 * This means that the child will now track the changes.
 *
 * Added with PF1 v12
 *
 * @param {ActorPF} actor
 */

export async function migrateResourceLinkedItems(actor) {
  const itemUpdates = [];

  for (const item of actor.items) {
    // Skip if there's no charges linked
    if (!item.system.links?.charges) continue;

    for (const link of item.system.links.charges) {
      const child = await fromUuid(link.uuid, { relative: actor });
      if (!child) continue;

      if (itemUpdates.some((u) => u._id === child.id)) continue;
      if (!item.system.tag) continue; // Invalid link
      if (child.system.uses?.source) continue; // Already linked

      itemUpdates.push({ _id: child.id, "system.uses.source": item.system.tag });
    }

    itemUpdates.push({ _id: item.id, "system.links.-=charges": null });
  }

  return itemUpdates;
}

/**
 * Migrate active effects from actor to items that should own them instead.
 *
 * Added with PF1 v10
 *
 * @param {ActorPF} actor
 */
export async function migrateActiveEffectsToItems(actor) {
  const p = [];

  for (const ae of actor.effects) {
    // Ignore all cases that would indicate this is not the old tracker AE
    // Essentially verify the AE does absolutely nothing on its own, as the old AEs had no good markers.
    if (ae.statuses.size > 0) continue;
    if (ae.transfer) continue;
    if (ae.disabled) continue;
    if (ae.type !== "base") continue;
    if (!ae.origin) continue;
    if (ae.changes.length > 0) continue;
    if (ae.description.length > 0) continue;
    if (Object.keys(ae.flags).some((k) => !["pf1"].includes(k))) continue; // Non-PF1 flags

    const item = await fromUuid(ae.origin, { relative: actor });
    if (!item) continue;
    if (item.name !== ae.name) continue;

    // Transfer tracker AE to item
    if (item.effect?.type !== "buff") {
      const aeData = ae.toObject();
      aeData.transfer = true;
      aeData.type = "buff";

      const p0 = ActiveEffect.implementation.create(aeData, { parent: item });
      p.push(p0);
    }

    // Delete old in all cases.
    // CAUTION: This is technically destructive as the above criteria is NOT foolproof.
    p.push(ae.delete());
  }

  await Promise.all(p);
}

/**
 * Migrate a single Actor document to incorporate latest data model changes
 * Return an Object of updateData to be applied
 *
 * @param {ActorData} actorData   The actor data to derive an update from
 * @param {pf1.documents.TokenDocumentPF} token
 * @param {object} [options] - Additional options
 * @param {Actor} [options.actor] - Associated actor document
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {boolean} [options.prune=false] - Should data be pruned
 * @returns {object} - The updateData to apply
 */
export async function migrateActorData(actorData, token, { actor, prune = false, marker = true } = {}) {
  // Ignore module types
  if (!game.system.documentTypes.Actor[actorData.type]) return {};

  const updateData = {};

  // Handle data models
  const model = CONFIG.Actor.dataModels[actorData.type];
  const isModel = !!model;
  if (isModel && prune) {
    if (actor) updateData["==system"] = actor.toObject().system;
    else updateData["==system"] = new model(actorData.system).toObject();
    model.pruneData?.(updateData["==system"]);
  }

  // Do other less important migrations
  migrateActorSystemData(actorData, updateData, token, actor);
  _migrateActorSheetSelection(actorData, updateData);

  // Migrate Owned Items
  const items = [];
  for (const item of actorData.items ?? []) {
    // Migrate the Owned Item
    const itemData = item instanceof Item ? item.toObject() : item;
    const itemDoc = actor?.items.get(itemData._id);
    try {
      const itemUpdate = await migrateItemData(itemData, actor, { item: itemDoc, prune });

      // Update the Owned Item
      if (!foundry.utils.isEmpty(itemUpdate)) {
        itemUpdate._id = itemData._id;
        items.push(foundry.utils.expandObject(itemUpdate));
      }
    } catch (err) {
      console.error(
        `Error migrating Item "${item.name}" [${itemDoc?.uuid ?? itemData._id}] on actor "${actorData.name}" [${
          actor?.uuid ?? actorData._id
        }]`
      );
      throw new Error(`Item "${item.name}" [${itemData._id}] failed migration: ${err.message}`, { cause: err });
    }
  }
  if (items.length > 0) updateData.items = items;

  // Active Effects
  await _migrateActorActiveEffects(actorData, updateData, actor);

  // Record migrated version
  if (marker && !foundry.utils.isEmpty(updateData)) {
    foundry.utils.setProperty(updateData, "flags.pf1.migration", game.system.version);
  }

  return updateData;
}

function migrateActorSystemData(actorData, updateData, token, actor) {
  _migrateActorSkillJournals(actorData, updateData);
  _migrateActorFlags(actorData, updateData);
}

/* -------------------------------------------- */

/**
 *  Migrate singular item document.
 *
 * @param {pf1.documents.ItemPF} item - Item document to update.
 * @returns {Promise<pf1.documents.ItemPF | null>} - Promise to updated item document, or null if no update was performed.
 */
export async function migrateItem(item) {
  let updated = false;
  const updateData = await migrateItemData(item.toObject(), item.actor, { item });
  if (!foundry.utils.isEmpty(updateData)) {
    updated = true;
    await item.update(updateData, contextMarker());
  }

  const updates = await migrateItemActiveEffects(item);
  updated ||= updates?.length > 0;

  if (item.type === "container") {
    await migrateContainer(item);
  }

  return updated ? item : null;
}

/**
 * Migrate active effects on an item.
 *
 * @param {pf1.documents.ItemPF} item
 * @returns {Promise<pf1.documents.ActiveEffectPF[] | null>} - Updated active effects, or null if no updates were needed.
 */
export async function migrateItemActiveEffects(item) {
  const itemData = item.toObject();

  const updateData = {};
  await _migrateItemDataActiveEffects(itemData, updateData);

  if (updateData.effects?.length) {
    return item.updateEmbeddedDocuments("ActiveEffect", updateData.effects);
  }

  return null;
}

/**
 * Migrate active effects in item data
 *
 * @remarks
 *  - Exposed to allow system tests to run on it.
 *
 * @internal
 * @param {object} itemData - Item data
 * @param {object} updateData - Object to hold update data
 */
export async function _migrateItemDataActiveEffects(itemData, updateData) {
  const { effects = [] } = itemData;

  const updates = [];
  for (const effect of effects) {
    let updateData = {};

    // Convert method of tracker identification
    if (itemData.type === "buff") {
      if (effect.flags?.pf1?.tracker && effect.type === "base") {
        updateData.type = "buff";
        updateData["flags.pf1.-=tracker"] = null;
      }
    }

    const duration = effect.flags?.pf1?.duration;
    if (duration) {
      // Transfer initiative value to system data
      const init = effect.flags?.pf1?.duration?.initiative;
      if (init !== undefined) {
        if (effect.system?.initiative === undefined) {
          foundry.utils.setProperty(updateData, "system.initiative", init);
        }
      }

      // End timing
      const endTiming = effect.flags?.pf1?.duration?.end;
      if (endTiming !== undefined) {
        if (!effect.system?.end) {
          foundry.utils.setProperty(updateData, "system.end", endTiming);
        }
      }

      updateData["flags.pf1.-=duration"] = null;
    }

    if (!foundry.utils.isEmpty(updateData)) {
      updateData._id = effect._id;

      updateData = foundry.utils.expandObject(updateData);
      conformTypeUpdate(updateData, effect);

      updates.push(updateData);
    }
  }

  if (updates.length > 0) {
    updateData.effects = updates;
  }
}

/**
 * Migrate a single Item document to incorporate latest data model changes
 *
 * @param {ItemData} itemData    The item data to derive an update from
 * @param {Actor} actor - Parent actor document
 * @param {object} [options] - Additional options
 * @param {number} [options._depth=0] - Internal only. Recursion depth tracking.
 * @param {pf1.documents.ItemPF} [options.item] - Item document
 * @param {boolean} [options.marker=true] - Add migration marker
 * @param {boolean} [options.prune=false] - Should data be pruned
 * @returns {object} - The updateData to apply
 */
export async function migrateItemData(itemData, actor = null, { item, _depth = 0, prune = false, marker = true } = {}) {
  // Ignore module types
  if (!game.system.documentTypes.Item[itemData.type]) return {};

  actor ??= item?.actor;

  /** @type {UpdateData} */
  const updateData = {};

  itemData = foundry.utils.deepClone(itemData); // Clone data to allow mutating it for easier migration

  /** @type {SystemData} */
  let systemUpdate = {};

  // Handle data models
  /** @type {foundry.abstract.TypeDataModel} */
  const model = CONFIG.Item.dataModels[itemData.type];
  const isModel = !!model;
  if (isModel) {
    if (prune) {
      if (item) updateData["==system"] = item.toObject().system;
      else updateData["==system"] = new model(itemData.system).toObject();
      model.pruneData(updateData["==system"]);
      // Re-assign reference
      itemData.system = updateData["==system"];
      systemUpdate = updateData["==system"];
    } else {
      updateData.system = {};
      systemUpdate = updateData.system;
    }
  }

  _migrateSavingThrowTypes(itemData, systemUpdate);
  await _migrateItemLinks(itemData, systemUpdate, { item, actor });
  _migrateItemLimitedUses(itemData, systemUpdate);
  _migrateItemMaterials(itemData, systemUpdate);
  _migrateItemDefaultAmmo(itemData, systemUpdate);
  _migrateItemChanges(itemData, systemUpdate);
  _migrateItemProficiencies(itemData, systemUpdate);
  _migrateItemLinkUUIDs(itemData, systemUpdate);
  _migrateItemContextNoteTargets(itemData, systemUpdate);

  if (itemData.type === "loot" && itemData.system?.subType === "ammo") {
    _migrateLootToAmmo(itemData, updateData, systemUpdate);
  }

  if (itemData.type === "class") {
    _migrateClassAssociationsToSupplements(itemData, updateData, systemUpdate);
  }

  await _migrateItemDataActiveEffects(itemData, updateData);

  // Migrate actions
  if (!foundry.utils.isEmpty(itemData.system.actions)) {
    const state = { itemData, item };

    const actionUpdates = {};
    for (const [actionId, actionData] of Object.entries(itemData.system.actions)) {
      const newData = migrateActionData(actionData, state);
      if (actionData._id !== actionId) newData._id = actionId; // Fix ID drift. Shouldn't be needed, but just in case.
      actionUpdates[actionId] = newData;
    }

    systemUpdate.actions = actionUpdates;
  }

  // Record migrated version
  if (marker && !foundry.utils.isEmpty(updateData)) {
    updateData["flags.pf1.migration"] = game.system.version;
  }

  // Conform to Foundry expected format
  conformTypeUpdate(updateData, itemData);

  // Return the migrated update data
  return updateData;
}

/**
 * Called from Actor.migrateData()
 *
 * @internal
 * @param {object} source
 * @since PF1 vNEXT
 */
export function _preMigrateActorData(source) {
  _migrateActorSpells(source);
}

/**
 * Migrate actor spells
 *
 * Called by {@link _preMigrateActorData}
 *
 * @param {object} source
 */
function _migrateActorSpells(source) {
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
    }
  }

  if (prep.spontaneousPrepared !== undefined) {
    if (!(prep.value > 0) && !isPrepared) {
      prep.value = prep.spontaneousPrepared ? 1 : 0;
    }
  }

  if (prep.preparedAmount !== undefined) {
    if (!(prep.value > 0) && isPrepared) {
      prep.value = Math.max(prep.preparedAmount, prep.value || 0);
    }
  }
}

/**
 * Migrate Container Item
 *
 * @param {pf1.documents.ItemPF} container - Container document
 * @returns {object | void} - Update data
 * @since v10
 */
export async function migrateContainer(container) {
  const ids = new Set();

  const items = getOldContainerContents(container);
  if (!items?.length) return;

  console.debug('PF1 | Migration | Unfolding container "%s" [%s]', container.name, container.uuid);

  const rootItems = [...items];
  for (const item of rootItems) {
    migrateContainerContents(container, item, items, ids, container.collection);
  }

  const context = { keepId: true };

  // Actor
  if (container.actor) context.parent = container.actor;
  // Compendium
  else if (container.pack) context.pack = container.pack;
  // Items directory works as is

  // Clear data
  const itemUpdate = {
    flags: { pf1: { pendingMigration: { "-=items": null, "-=inventoryItems": null } } },
    "==system": container.system.toObject(),
  };

  const created = await Item.create(items, context);
  if (created?.length === items.length) {
    await container.update(itemUpdate);
  } else {
    console.error(
      "PF1 | Migration | Failed to unfold all contained items from %s [%s]",
      container.name,
      container.uuid
    );
  }

  return [container, ...created];
}

/**
 * @param {pf1.documents.ItemPF | object} container
 * @param {object} item
 * @param {object[]} items
 * @param {Set<string>} ids
 * @param {foundry.utils.Collection} collection
 * @param {number} [_depth] - Internal use only
 * @since PF1 vNEXT
 */
function migrateContainerContents(container, item, items, ids, collection, _depth = 0) {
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

  const oldItems = getOldContainerContents(item);

  if (!(item instanceof Item)) {
    delete item.system?.inventoryItems;
    delete item.system?.items;
  }

  delete item.flags.pf1.pendingMigration?.inventoryItems;
  delete item.flags.pf1.pendingMigration?.items;

  for (const cItem of oldItems) {
    migrateContainerContents(item, cItem, items, ids, collection, _depth + 1);
    items.push(cItem);
  }
}

/**
 * Get Container contents needing migration
 *
 * @param {object} container - Container item data
 * @returns {object[]} - Data for contained items
 * @since PF1 vNEXT
 */
function getOldContainerContents(container) {
  // Convert to temporary document to invoke migrateData()
  if (!(container instanceof Item)) container = new Item.implementation(foundry.utils.deepClone(container));

  if (!container.flags.pf1?.pendingMigration) return [];

  // v10 and prior array inventory
  const oldItems = container.flags.pf1.pendingMigration.inventoryItems ?? [];
  // v11 record inventory
  const oldItemsV11 = container.flags.pf1.pendingMigration.items;
  if (oldItemsV11 && Object.keys(oldItemsV11).length) {
    for (const [key, cItemData] of Object.entries(oldItemsV11)) {
      cItemData._id = key;
      oldItems.push(cItemData);
    }
  }

  return oldItems;
}

// Added with PF1 v10
function _migrateActionLimitedUses(action, itemData, options) {
  // Only physical items can be single use
  const model = CONFIG.Item.dataModels[itemData.type];
  const isPhysical = model?.metadata?.isPhysical ?? false;

  if (!isPhysical) {
    if (action.uses?.self?.per === "single") {
      action.uses.self.per = "charges";
      action.uses.self.maxFormula = "1";
    }
  }
}

/**
 * Migrates a single action within an item.
 *
 * @param {object} actionData - The action's data, which also serves as the update data to pass on.
 * @param {object} [options] - Additional options
 * @param {pf1.documents.ItemPF} [options.item=null] - Parent item document this action is in.
 * @param {object} options.itemData - Parent item data
 * @returns {object} The resulting action data.
 */
export function migrateActionData(actionData, options) {
  const { itemData, item = null } = options;
  options.action = item?.actions?.get(actionData._id);

  _migrateActionLimitedUses(actionData, itemData, options);
  _migrateActionExtraAttacks(actionData, itemData, options);
  _migrateActionDuration(actionData, itemData, options);
  _migrateActionMaterials(actionData, itemData, options);
  _migrateActionConditionals(actionData, itemData, options);

  // Misc migrations

  // Inconsistent held option (PF1 v11)
  if (actionData.held === "normal") actionData.held = "1h";

  // Migrate unlimited to empty selection, as the two are identical in meaning
  if (actionData.uses?.self?.per === "unlimited") {
    actionData.uses.self.per = "";
  }

  // @since v10
  if (actionData.duration.value === "null") {
    actionData.duration.value = "";
  }

  // Migrated update data
  return actionData;
}

/* -------------------------------------------- */

/**
 * Migrate singular scene document.
 *
 * @param {foundry.documents.Scene} scene - Scene document to update.
 * @param {object} [options] - Additional options
 * @param {MigrationState} [options.state=null]
 * @param {MigrationCategory} [options.tracker=null]
 * @param {boolean} [options.fast] - Skip already migrated
 * @returns {Promise<boolean>} - Promise that resolves to true or false, depending if migration was performed.
 */
export async function migrateScene(scene, { fast = true, state, tracker } = {}) {
  console.log(`PF1 | Migration | Scene: ${scene.name} | Starting...`);

  /** @type {pf1.documents.TokenDocumentPF[]} */
  const tokens = scene.tokens.filter((t) => t.isOwner);
  console.debug(`PF1 | Migration | Scene: ${scene.name} | Tokens:`, tokens.length);

  const actors = tokens.filter((t) => !t.isLinked && t.actor).map((t) => t.actor);

  let progress = 0;
  const progressTotal = tokens.length + actors.length + 1;

  if (tokens.length === 0) {
    console.log(`PF1 | Migration | Scene: ${scene.name} | Skipped!`);
    return false;
  }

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
      } catch (err) {
        tracker?.recordError(token, err);
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.id} | Error`, token, err);
      }
    }

    progressBar.update({ pct: progress++ / progressTotal });

    // Unlinked actors
    for (const actor of actors) {
      await addProgress();

      if (fast && isMigrated(actor)) continue;

      try {
        const updateData = await migrateActorData(actor.toObject(), actor, { actor });
        if (!foundry.utils.isEmpty(updateData)) {
          if (!(updateData.items?.length > 0)) delete updateData.items;
          if (!(updateData.effects?.length > 0)) delete updateData.effects;
          if (!foundry.utils.isEmpty(updateData)) await actor.update(updateData, contextMarker());
        }
      } catch (err) {
        tracker?.recordError(actor, err);
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${actor.id} | Error`, actor, err);
      }

      try {
        await migrateTokenDataIntoActor(actor);
      } catch (err) {
        tracker?.recordError(actor, err);
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${actor.id} | Error`, actor, err);
      }
    }

    progressBar.update({ pct: 1 });
    await pf1.utils.yieldRender();

    // Mark last migrated version
    if (game.user.isGM) await scene.setFlag("pf1", "migration", game.system.version);
  } catch (err) {
    tracker?.recordError(scene, err);
    console.error(`PF1 | Migration | Scene: ${scene.name} | Error`, err);
  }
  console.log(`PF1 | Migration | Scene: ${scene.name} | Complete!`);

  return true;
}

/**
 * Migrate tokens in a single scene.
 *
 * @deprecated
 * @category Deprecated
 * @param {Scene} scene - The Scene to Update
 * @param {object} [options] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options.state=null]
 * @param {MigrationCategory} [options.tracker=null]
 */
export async function migrateSceneTokens(scene, { fast = true, state = null, tracker = null } = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.migrations.migrateSceneTokens() is deprecated in favor of pf1.migrations.migrateScene()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
  );

  for (const token of scene.tokens) {
    if (!token.isOwner) continue;

    if (fast && isMigrated(token)) continue;

    try {
      await migrateToken(token);
    } catch (err) {
      tracker?.recordError(token, err);
      console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.id} | Error`, token, err);
    }
  }
}

/**
 * Migrate unlinked actors on a single scene.
 *
 * @deprecated
 * @category Deprecated
 * @param {Scene} scene - Scene to migrate actors in.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.fast=true] - Ignore already migrated documents.
 * @param {MigrationState} [options.state=null]
 * @param {MigrationCategory} [options.tracker=null]
 * @returns {Promise<void>}
 */
export async function migrateSceneActors(scene, { fast = true, state = null, tracker = null } = {}) {
  foundry.utils.logCompatibilityWarning(
    "pf1.migrations.migrateSceneActors() is deprecated in favor of pf1.migrations.migrateScene()",
    {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    }
  );

  for (const token of scene.tokens) {
    if (token.isLinked) continue;
    const actor = token.actor;
    if (!actor?.isOwner) continue;

    if (fast && isMigrated(actor)) continue;

    try {
      const updateData = await migrateActorData(actor.toObject(), token, { actor });
      if (!foundry.utils.isEmpty(updateData)) {
        if (!(updateData.items?.length > 0)) delete updateData.items;
        if (!(updateData.effects?.length > 0)) delete updateData.effects;
        if (!foundry.utils.isEmpty(updateData)) await actor.update(updateData, contextMarker());
      }
    } catch (err) {
      tracker?.recordError(token, err);
      console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.id} | Error`, token, err);
    }
  }
}

/* --- ITEM MIGRATIONS --- */

/**
 * With the integration of a new Document Type "ammo", migrate all items of type "loot"
 * with subType "ammo" to type "ammo". Move the `extraType` field to `subType`.
 *
 * @param {ItemData} itemData
 * @param {UpdateData} updateData
 * @param {SystemData} systemData
 *
 * @since PF1 vNEXT
 */
function _migrateLootToAmmo(itemData, updateData, systemData) {
  updateData.type = "ammo";

  const pending = itemData.flags?.pf1?.pendingMigration;
  if (pending) {
    systemData.subType = pending.subType;
    systemData.abundant = pending.abundant;
    systemData.recoverChance = pending.recoverChance;
    foundry.utils.setProperty(updateData, "flags.pf1.-=pendingMigration", null); // Does nothing, this exists as soft migration
  }

  const abundant = itemData.flags?.pf1?.abundant;
  if (abundant !== undefined) {
    systemData.abundant ??= abundant;
    foundry.utils.setProperty(updateData, "flags.pf1.-=abundant", null);
  }
}

/**
 * With the removal on `classAssociations` is up to supplements and their level to
 * handle this data now.
 *
 * @param {ItemData} itemData
 * @param {UpdateData} updateData
 * @param {SystemData} systemData
 *
 * @since PF1 vNEXT
 */
function _migrateClassAssociationsToSupplements(itemData, updateData, systemData) {
  const oldClassAssociations = itemData.flags?.pf1?.pendingMigration?.classAssociations;
  if (!oldClassAssociations) return;

  systemData.links ??= {};
  systemData.links.supplements = [...(systemData.links?.supplements ?? []), ...oldClassAssociations];

  foundry.utils.setProperty(updateData, "flags.pf1.-=pendingMigration", null);
}

function _migrateItemDefaultAmmo(itemData, updateData) {
  const ammoId = itemData.flags?.pf1?.defaultAmmo;
  if (ammoId === undefined) return;

  if (!itemData.system?.ammo?.default) {
    foundry.utils.setProperty(updateData, "system.ammo.default", ammoId);
  }
  foundry.utils.setProperty(updateData, "flags.pf1.-=defaultAmmo", null);
}

/**
 * Migrate sim/mar to simple/martial
 *
 * @param {object & { system: { weaponProf: Array<WeaponProficiency>} }} itemData
 * @param {*} updateData
 * @since PF1 v10
 */
function _migrateItemProficiencies(itemData, updateData) {
  const wprof = itemData.system.weaponProf;

  if (wprof?.length) {
    const wprofmap = {
      sim: "simple",
      mar: "martial",
    };

    const oldKeys = new Set(Object.keys(wprofmap));
    if (wprof.some((p) => oldKeys.has(p))) {
      foundry.utils.setProperty(
        updateData,
        "system.weaponProf",
        wprof.map((p) => wprofmap[p] || p)
      );
    }
  }
}

/**
 * Migrate old UUIDs according to moved records.
 *
 * @param {object & { system: { links: Record<string, Array<pf1.models.components.LinkData>> } } } itemData
 * @param {object} updateData
 */
function _migrateItemLinkUUIDs(itemData, updateData) {
  for (const [category, links] of Object.entries(itemData.system.links ?? {})) {
    if (!links) continue; // v14 can cause values to be undefined

    let modified = false;
    const newLinks = foundry.utils.deepClone(links);
    for (const link of newLinks) {
      if (link.uuid in pf1.migrations.moved) {
        link.uuid = pf1.migrations.moved[link.uuid];
        modified = true;
      }
    }

    if (modified) {
      foundry.utils.setProperty(updateData, `system.links.${category}`, newLinks);
    }
  }
}

/**
 * Migrate skill targets with .subSkills. to ones without
 *
 * @param {object & { system: { contextNotes: Record<string, pf1.models.components.ContextNoteData> } } } itemData
 * @param {object} updateData
 * @since PF1 v10
 */
function _migrateItemContextNoteTargets(itemData, updateData) {
  if (!itemData.system?.contextNotes) return;

  for (const [key, note] of Object.entries(itemData.system.contextNotes)) {
    if (!note.target) continue;

    if (/^skill\..+\.subSkills\..+$/.test(note.target)) {
      const newTarget = note.target.replace(".subSkills.", ".");
      foundry.utils.setProperty(updateData, `system.contextNotes.${key}.target`, newTarget);
    }
  }
}

/**
 * @param {object} itemData
 * @param {object} updateData
 * @since PF1 vNEXT
 */
function _migrateItemChanges(itemData, updateData) {
  if (!itemData.system.changes) return;

  const operatorMap = { "+": "add", "=": "set", script: "add" };

  for (const [key, change] of Object.entries(itemData.system.changes)) {
    if (change.operator in operatorMap) {
      foundry.utils.setProperty(updateData, `changes.${key}.operator`, operatorMap[change.operator]);
    }

    // concn.bookId -> concentration.book.bookId
    if (change.target?.startsWith("concn.")) {
      const target = change.target.split(".");
      const newTarget = ["concentration", "book", target.at(-1)].join(".");
      foundry.utils.setProperty(updateData, `changes.${key}.target`, newTarget);
    }
    // Replace targets with .subSkills. for ones without
    // @since PF1 v10
    else if (change.target?.includes(".subSkills.")) {
      const newTarget = change.target.replace(".subSkills.", ".");
      foundry.utils.setProperty(updateData, `changes.${key}.target`, newTarget);
    }

    // Remove use of penalty modifier type
    // @since PF1 v10
    if (change.type === "penalty") {
      // Convert the special ability score case to specific target
      if (change.target?.length) {
        change.target = `${change.target}Pen`;
      }
      change.type = "untyped";
    }
  }
}

function _migrateSavingThrowTypes(ent, updateData) {
  if (!ent.system?.save) return;

  if (!ent.system.save.type && ent.system.save.description?.length) {
    const desc = ent.system.save.description;
    if (/REF/i.test(desc)) foundry.utils.setProperty(updateData, "save.type", "ref");
    else if (/FORT/i.test(desc)) foundry.utils.setProperty(updateData, "save.type", "fort");
    else if (/WILL/i.test(desc)) foundry.utils.setProperty(updateData, "save.type", "will");
  }
}

async function _migrateItemLinks(itemData, updateData, { item, actor }) {
  const linkData = itemData.system.links;
  if (!linkData) return;

  for (const [linkType, oldLinks] of Object.entries(linkData)) {
    if (!oldLinks) continue; // v14 can cause values to be undefined

    let updated = false;

    const links = foundry.utils.deepClone(oldLinks);
    for (const link of links) {
      const type = link.dataType;
      if (type !== undefined) {
        switch (type) {
          case "data":
            delete link.dataType;
            break;
          case "world":
            // Reconstruct world item UUID
            link.uuid = link.id.replace(/^world\./, "Item.");
            delete link.id;
            delete link.dataType;
            break;
          case "compendium":
            // Reconstruct compendium UUID
            link.uuid = `Compendium.${link.id}`;
            delete link.id;
            delete link.dataType;
            break;
          // No default
        }
        delete link.img;
        updated = true;
      }

      // Convert ID to relative UUID
      if (link.id !== undefined && actor) {
        link.uuid = actor.items?.get(link.id)?.getRelativeUUID(actor);
        if (link.uuid) {
          delete link.id;
          updated = true;
        }
      }

      if (actor && link.uuid) {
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
        const movedUuid = moved[link.uuid];
        if (movedUuid) {
          link.uuid = movedUuid;
          updated = true;
        }
      }

      // Remove unused data
      if (link._index !== undefined || link.hiddenLinks !== undefined) {
        delete link._index;
        delete link.hiddenLinks;
        updated = true;
      }

      // Clear out invalid links with just a name or no info at all
      const keys = Object.keys(link);
      if (keys.length === 0 || (keys.length === 1 && keys.includes("name"))) {
        link._delete = true;
        updated = true;
      }
    }

    if (updated) {
      foundry.utils.setProperty(
        updateData,
        `links.${linkType}`,
        links.filter((i) => i._delete !== true)
      );
    }
  }
}

// Action duration
// Added with PF1 v10
function _migrateActionDuration(action, itemData, options) {
  action.duration ??= {};

  // Convert easy special values to actual duration info
  if (action.duration.units === "spec") {
    const value = action.duration.value || "";

    switch (value) {
      case "1 round":
      case "1 full round":
        action.duration.value = "1";
        action.duration.units = "round";
        break;
      case "1 min.":
      case "1 minute":
        action.duration.value = "1";
        action.duration.units = "minute";
        break;
      case "1 hour":
        action.duration.value = "1";
        action.duration.units = "hour";
        break;
      case "8 hours":
        action.duration.value = "8";
        action.duration.units = "hour";
        break;
      case "24 hours":
        action.duration.value = "24";
        action.duration.units = "hour";
        break;
      case "1 day":
        action.duration.value = "1";
        action.duration.units = "day";
        break;
      case "permanent":
        delete action.duration.value;
        action.duration.units = "perm";
        break;
      case "see below":
      case "see text":
        delete action.duration.value;
        action.duration.units = "seeText";
        break;
    }
  }
}

function _migrateActionMaterials(action, itemData, options) {
  if (!action.material) return;

  let addons = action.material.addon;
  if (addons) {
    // Since PF1 v10.5
    if (addons.some((ma) => !!materialChanges[ma])) {
      action.material.addon = action.material.addon.map((ma) => materialChanges[ma] || ma);
      addons = action.material.addon; // Ensure following code gets updated addons
    }

    // Convert Throneglass into non-addon material
    // Since PF1 v10.3
    const tg = "throneglass";
    if (addons.includes(tg)) {
      action.material.addon = action.material.addon.filter((ma) => ma !== tg);
      action.material.normal ??= {};
      action.material.normal.value ||= tg;
    }
  }

  // Since PF1 v10.5
  const newMat = materialChanges[action.material.normal?.value];
  if (newMat) {
    action.material.normal ??= {};
    action.material.normal.value = newMat;
  }
}

/**
 *
 * @param {pf1.models.components.ActionData} action
 * @param {object} itemData
 * @param {object} options
 */
function _migrateActionConditionals(action, itemData, options) {
  if (!Array.isArray(action.conditionals)) return;

  for (const cond of action.conditionals) {
    if (!Array.isArray(cond.modifiers)) continue;

    for (const mod of cond.modifiers) {
      _migrateConditionalModifier(mod);
    }
  }
}

function _migrateConditionalModifier(mod) {
  if (mod.subtTarget?.length) {
    // Convert subtarget
    const reResult = /^attack\.(?<iter>\d+)/.exec(mod.subTarget);
    if (reResult) mod.subTarget = `attack_${reResult.groups.iter}`;
  }

  if (mod.target) {
    // Move effect.dc and effect.cl to dc and cl
    if (mod.target === "effect") {
      if (["dc", "cl"].includes(mod.subTarget)) {
        mod.target = mod.subTarget;
        delete mod.subTarget;
      }
    }

    // Remove redundant subtarget
    if (["cl", "dc"].includes(mod.target)) delete mod.subTarget;
    // Move misc.charges to charges
    if (mod.target === "misc") {
      if (mod.subTarget === "charges") {
        mod.target = mod.subTarget;
        delete mod.subTarget;
      }
    }
  }
}

/**
 * Added with PF1 v10
 *
 * @param {object} action
 * @param {object} itemData
 * @param {object} options
 */
function _migrateActionExtraAttacks(action, itemData, options) {
  if (!action.extraAttacks) return;

  if (!action.extraAttacks.type) {
    // Convert existing formulas to standard options
    if (
      action.extraAttacks.formula?.count === "min(3, ceil(@attributes.bab.total / 5) - 1)" &&
      action.extraAttacks.formula?.bonus === "@formulaicAttack * -5"
    ) {
      action.extraAttacks.type = "standard";
      delete action.extraAttacks.formula.count;
      delete action.extraAttacks.formula.bonus;
      delete action.extraAttacks.formula.label;

      if (action.extraAttacks.manual?.length) {
        action.extraAttacks.type = "advanced";
      } else {
        delete action.extraAttacks.manual;
      }
    } else {
      if (action.extraAttacks.formula?.count?.length || action.extraAttacks.manual?.length) {
        action.extraAttacks.type = "custom";
      }
    }
  }
}

/**
 * @param {object} itemData
 * @param {object} updateData
 * @since PF1 v10
 */
function _migrateItemLimitedUses(itemData, updateData) {
  // Only physical items have single use, convert use cases to 1 charge
  const model = CONFIG.Item.dataModels[itemData.type];
  const isPhysical = model?.metadata?.isPhysical ?? false;

  if (!isPhysical) {
    if (itemData.system.uses?.per === "single") {
      foundry.utils.setProperty(updateData, "uses.per", "charges");
      foundry.utils.setProperty(updateData, "uses.maxFormula", "1");
    }
  }
}

function _migrateActorSkillJournals(ent, updateData) {
  // Adapt updates to existing update data
  let systemUpdate = updateData["==system"] ?? updateData.system;
  if (!systemUpdate) {
    updateData.system = {};
    systemUpdate = updateData.system;
  }

  const reOldJournalFormat = /^[a-zA-Z0-9]+$/;
  for (const [skillKey, sklData] of Object.entries(ent.system.skills ?? {})) {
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
 * @param {object} trait - Old trait form
 * @returns {Array<string>} - Migrated trait
 * @since PF1 v11
 */
export function _migrateAnyTrait(trait) {
  if (!trait) return null; // Missing
  if (Array.isArray(trait)) return null; // Already in final format

  const all = new Set();

  // Pull standard choices
  if (Array.isArray(trait.value) && trait.value.length > 0) {
    for (const v of trait.value) all.add(v);
  }
  // Convert older plain string custom traits to array
  if (typeof trait.custom === "string") {
    trait.custom =
      trait.custom
        ?.split(pf1.const.re.traitSeparator)
        .map((x) => x.trim())
        .filter(Boolean) ?? [];
  }
  // Pull custom choices
  if (Array.isArray(trait.custom) && trait.custom.length > 0) {
    for (const v of trait.custom) all.add(v);
  }

  return [...all];
}

/**
 * @param {object} actorData
 * @param {object} updateData
 * @since PF1 v10
 */
function _migrateActorFlags(actorData, updateData) {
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

    flagUpdates["-=visionPermission"] = null;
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
        flagUpdates.visionSharing["-=default"] = null;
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
        flagUpdates.visionSharing.users[`-=${uid}`] = null;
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
      flagUpdates.visionSharing["-=users"] = null;
      noUsers = true;
    }

    // Delete flags if nothing is left
    if (noDefault && noUsers) {
      delete flagUpdates.visionSharing;
      flagUpdates["-=visionSharing"] = null;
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
function _migrateActorSheetSelection(actorData, updateData) {
  const forcedSheet = actorData.flags?.core?.sheetClass;
  if (!forcedSheet?.startsWith("pf1.")) return;

  const sheetName = forcedSheet.split(".").pop();

  const newName = SHEET_RENAMES[sheetName];
  if (!newName) return;

  foundry.utils.setProperty(updateData, "flags.core.sheetClass", `pf1.${newName}`);
}

function _migrateItemMaterials(itemData, updateData) {
  for (const materialPath of ["material", "armor.material"]) {
    const material = foundry.utils.getProperty(itemData.system, materialPath);
    if (!material) continue;

    // Convert incorrect material addon data
    const tg = "throneglass";
    // Weapon
    let addons = material.addon ?? [];
    if (addons?.length) {
      // Convert Throneglass into main material
      // Since PF1 v10.3
      if (addons.includes(tg)) {
        addons = addons.filter((ma) => ma !== tg);
        foundry.utils.setProperty(updateData, `system.${materialPath}.addon`, addons);
        if (!itemData.system.material?.normal?.value) {
          foundry.utils.setProperty(updateData, `system.${materialPath}.normal.value`, tg);
        }
      }
    }

    // Convert material IDs
    // Since PF1 v10.5
    if (addons?.some((ma) => !!materialChanges[ma])) {
      foundry.utils.setProperty(
        updateData,
        `${materialPath}.addon`,
        addons.map((ma) => materialChanges[ma] ?? ma)
      );
    }

    const newMat = materialChanges[material?.normal?.value];
    if (newMat) {
      foundry.utils.setProperty(updateData, `${materialPath}.normal.value`, newMat);
    }
  }
}

/**
 * Migrate Active Effect data.
 * - Removes pf1_ status ID prefixes.
 *
 * Added with PF1 v10
 *
 * @param {object} actorData - Actor data
 * @param {object} updateData - Update data
 * @param {Actor} [actor] - Actor document
 */
const _migrateActorActiveEffects = async (actorData, updateData, actor) => {
  // Migrate Active Effects
  const effects = [];
  for (const ae of actorData.effects ?? []) {
    const aeUpdate = await migrateActiveEffectData(ae, actor);
    if (!foundry.utils.isEmpty(aeUpdate)) {
      aeUpdate._id = ae._id;
      effects.push(aeUpdate);
    }
  }

  if (effects.length > 0) updateData.effects = effects;
};

/**
 * Migrate Active Effect data
 *
 * @param {object} ae Active Effect data
 * @param {Actor} actor Actor
 * @returns {object} - Update data
 */
const migrateActiveEffectData = async (ae, actor) => {
  if (!actor) return;

  const updateData = {};

  // Fix broken AE
  if (!ae.name) updateData.name = "No Name";

  /**
   * @param {string} origin Origin string
   * @returns {string | void} Relative UUID, if origin was found
   */
  const getNewRelativeOrigin = async (origin) => {
    if (typeof origin !== "string") return; // Invalid origin type, recorded by SBC?
    const newOrigin = await fromUuid(origin, { relative: actor });
    if (newOrigin instanceof Item && actor && newOrigin.actor === actor) {
      return newOrigin.getRelativeUUID(actor);
    }
  };

  // Convert no longer used flags.pf1.origin to origin, if no origin is present
  const originFlag = ae.flags?.pf1?.origin;
  if (originFlag) {
    if (!ae.origin) {
      const newOrigin = await getNewRelativeOrigin(originFlag);
      if (newOrigin) updateData.origin = newOrigin;
    }
    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1["-=origin"] = null;
  }

  // Convert origin to relative origin
  if (ae.origin) {
    const newOrigin = await getNewRelativeOrigin(ae.origin);
    // Avoid empty updates
    if (newOrigin && ae.origin !== newOrigin) {
      updateData.origin = newOrigin;
    }
  }

  // Remove pf1_ prefix from status effects
  if (ae.statuses.some((s) => s.startsWith("pf1_"))) {
    updateData.statuses = [...new Set(ae.statuses.map((s) => s.replace(/^pf1_/, "")))];
  }

  return updateData;
};

/**
 * Migrate Roll JSON
 *
 * Creates clone of the roll object.
 *
 * @param {object} roll JSON
 * @param {boolean} inplace - Update in-place, modifying the original object
 * @returns {object | void} - Updated roll object or undefined if nothing was changed
 */
export function migrateRollData(roll, inplace = false) {
  roll = inplace ? roll : foundry.utils.deepClone(roll);
  let updated = false;

  // Fix corrupt roll class
  if (["RollPF2", "RollPF$1"].includes(roll.class)) {
    roll.class = "RollPF";
    updated = true;
  }

  // Delve deeper into the roll object
  for (const term of roll.terms ?? []) {
    // _number used in Die terms
    if (
      term._number !== null &&
      typeof term._number === "object" &&
      "class" in term._number &&
      "terms" in term._number
    ) {
      const updatedRoll = migrateRollData(term._number, true);
      if (updatedRoll) updated = true;
    }
    // roll used in parenthetical terms
    if (term.roll !== null && typeof term.roll === "object" && "class" in term.roll && "terms" in term.roll) {
      const updatedRoll = migrateRollData(term.roll, true);
      if (updatedRoll) updated = true;
    }
  }

  return updated ? roll : undefined;
}

/**
 * Migrate Chat Message data
 *
 * @param {object} cmData - Chat message data (such as result of message.toObject())
 * @returns {object} - Update data
 */
export function migrateMessageData(cmData) {
  const updateData = {};

  const flags = cmData.flags?.pf1;

  const metadata = flags?.metadata;
  if (metadata) {
    updateData.type = "action";

    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1["-=metadata"] = null;
    updateData.system = metadata;

    if (typeof updateData.system.item !== "object") updateData.system.item = { id: updateData.system.item };
    if (typeof updateData.system.action !== "object") updateData.system.action = { id: updateData.system.action };
  }

  const ident = flags?.identifiedInfo;
  if (ident) {
    updateData.system ??= {};
    updateData.system.item ??= {};
    updateData.system.item.identified = ident.identified ?? true;
    updateData.system.item.name = ident.name;
    updateData.system.item.description = ident.description;
    updateData.system.action ??= {};
    updateData.system.action.name = ident.actionName;
    updateData.system.action.description = ident.actionDescription;

    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1["-=identifiedInfo"] = null;
  }

  // Speed is moved to config
  if (metadata?.speed) {
    updateData.system ??= {};
    updateData.system.config ??= {};
    updateData.system.config.speed = metadata.speed;
  }

  // Skill rank reference is moved to config
  if (metadata?.skill) {
    updateData.system ??= {};
    updateData.system.config ??= {};
    updateData.system.config.rank = metadata.skill.rank;
  }

  if (flags?.subject) {
    updateData.system ??= {};
    updateData.system.subject = flags.subject;
    updateData.flags ??= {};
    updateData.flags.pf1 ??= {};
    updateData.flags.pf1["-=subject"] = null;
  }

  if (typeof updateData.system?.subject === "string") {
    updateData.system.subject = { info: updateData.system.subject };
  }

  // Migrate rolls
  if (cmData.rolls?.length) {
    let updated = false;
    const newRolls = [];
    for (let roll of cmData.rolls) {
      if (typeof roll !== "string") break; // Fail if the data is not in expected format
      roll = JSON.parse(roll);
      const newRoll = migrateRollData(roll);
      if (newRoll) {
        roll = newRoll;
        updated = true;
      }
      newRolls.push(JSON.stringify(roll));
    }
    if (updated) {
      updateData.rolls = newRolls;
    }
  }

  // TODO: Move .system?.rolls?.attacks to .rolls
  if (cmData.system?.rolls?.attacks?.length) {
    let updated = false;
    const attacks = foundry.utils.deepClone(cmData.system.rolls.attacks);

    for (const atk of attacks) {
      if (atk.attack) {
        const updateData = migrateRollData(atk.attack); // D20RollPF
        if (updateData) {
          atk.attack = updateData;
          updated = true;
        }
      }

      const damages = atk.damage ?? [];
      for (const [i, dmg] of damages.entries()) {
        const updateData = migrateRollData(dmg); // DamageRoll
        if (updateData) {
          damages[i] = updateData;
          updated = true;
        }
      }
    }

    if (updated) {
      foundry.utils.setProperty(updateData, "system.rolls.attacks", attacks);
    }
  }

  // Migrate inline rolls
  if (cmData.content?.length && cmData.content.includes("inline-roll inline-result")) {
    const html = document.createElement("div");
    html.innerHTML = cmData.content;
    let updated = false;
    for (const inlineRoll of html.querySelectorAll(".inline-roll.inline-result")) {
      if (inlineRoll.dataset.roll?.length) continue;

      const json = JSON.parse(decodeURIComponent(inlineRoll.dataset.roll));
      const newRoll = migrateRollData(json);
      if (newRoll) {
        inlineRoll.dataset.roll = encodeURIComponent(JSON.stringify(newRoll));
        updated = true;
      }
    }
    if (updated) {
      updateData.content = html.innerHTML;
    }
  }

  // Migrate icons
  if (cmData.content?.length && (cmData.content.includes("ra-") || cmData.content.includes("icon-pf-"))) {
    const content = updateData.content ?? cmData.content;
    const html = document.createElement("div");
    html.innerHTML = content;
    let updated = false;

    const raIconMap = {
      "archery-target": "archery-target",
      hand: "hand",
      uncertainty: "uncertainty",
      "bomb-explosion": "gooey-impact",
      sword: "gladius",
      "spear-head": "spear-head",
      "large-hammer": "gavel",
      fire: "small-fire",
      "frost-emblem": "frozen-orb",
      "lightning-bolt": "electric",
      acid: "acid",
      "horn-call": "bugle-call",
      doubled: "doubled",
      skull: "death-skull",
      sunbeams: "sunbeams",
    };
    for (const [oldIcon, newIcon] of Object.entries(raIconMap)) {
      for (const iconElement of html.querySelectorAll(`.ra.ra-${oldIcon}`)) {
        iconElement.classList.remove("icon-pf", `ra-${oldIcon}`, "ra");
        iconElement.classList.add(`pf-${newIcon}`, "pf-icon");
        updated = true;
      }
    }

    const pfIconMap = {
      gladius: "gladius",
      "all-for-one": "all-for-one",
      "punch-blast": "punch-blast",
      "icon-range": "arrow-drunk",
      "icon-gears": "gears",
      "icon-inventory-slot": "inventory-slot",
      "icon-coins": "coins",
      "icon-weight": "weight",
      "icon-magnifying-glass": "magnifying-glass",
      "icon-wheelbarrow": "wheelbarrow",
      "icon-battle-gear": "battle-gear",
      "icon-battery-pack": "battery-pack",
      "icon-magic-palm": "magic-palm",
      "icon-hand": "hand",
      "icon-hourglass": "hourglass",
      "icon-upgrade": "upgrade",
      "icon-expense": "expense",
      "icon-spell-book": "spell-book",
      "icon-brain": "brain",
      "icon-heart-plus": "heart-plus",
      "icon-divert": "divert",
    };
    for (const [oldIcon, newIcon] of Object.entries(pfIconMap)) {
      for (const iconElement of html.querySelectorAll(`.icon-pf.${oldIcon}`)) {
        iconElement.classList.remove("icon-pf", `${oldIcon}`);
        iconElement.classList.add(`pf-${newIcon}`, "pf-icon");
        updated = true;
      }
    }

    if (updated) {
      updateData.content = html.innerHTML;
    }
  }

  return updateData;
}

/**
 * @internal
 * @param {pf1.documents.ChatMessagePF} cm - Chat Message document
 * @param {object} [options] - Additional options
 * @param {boolean} [options.commit=true] - If false, no update is performed. Returns update data instead.
 * @param {MigrationState} [options.state] - State tracker. Internal use only.
 * @returns {Promise<pf1.documents.ChatMessagePF | object | null>} - Returns null if no update is needed, promise if commit is true, object otherwise.
 */
export async function migrateMessage(cm, { commit = true, state } = {}) {
  const updateData = foundry.utils.expandObject(migrateMessageData(cm.toObject()));

  if (!!updateData.type && updateData.type !== cm.type) {
    if (state) {
      state.typeChanges = true;
    } else console.warn("Document type changed! Refresh required!");

    conformTypeUpdate(updateData, cm.toObject());
  }

  const msgActionUpdate = chat.handleChatActions(cm);
  if (msgActionUpdate) foundry.utils.mergeObject(updateData, msgActionUpdate);

  if (foundry.utils.isEmpty(updateData)) return null;

  if (commit) return cm.update(updateData);
  return updateData;
}

/**
 * Migrate chat messages.
 *
 * @param {object} options - Additional options
 * @param {boolean} [options.fast=true] - Skip already migrated documents.
 * @param {MigrationState} [options.state] - Internal only. State tracker.
 * @param {object | null} [options.dialog=null] - Dialog configuration.
 * @param {boolean} [options.noHooks=false] - Emit hooks
 */
export async function migrateMessages({ fast, state, dialog = null, noHooks = false } = {}) {
  if (!noHooks) Hooks.callAll("pf1MigrationStarted", { scope: "chat" });

  // Locally generated state tracker
  const localState = !state;
  state = await initializeStateAndDialog(state, "PF1.Migration.Category.Chat", dialog);

  if (localState) state.start();

  const tracker = state.createCategory("chat", "PF1.Migration.Category.Chat", true);

  console.log("PF1 | Migration | Chat log starting...");
  tracker.start();

  tracker.setTotal(game.messages.size);
  tracker.setInvalid(game.messages.invalidDocumentIds.size);

  // HACK: Yield thread for smooth dialog experience. Without this the dialog seems to hitch.
  if (dialog) await pf1.utils.yieldRender();

  const updates = [];

  const applyUpdates = async () => {
    try {
      console.debug("PF1 | Migration | Chat Log | Applying updates to", updates.length, "chat message(s)");
      await ChatMessage.updateDocuments(updates);
    } catch (err) {
      console.error("Error migrating chat messages\n", err, "\n", { updates });
    }
    updates.length = 0;

    // HACK: Yield to keep UI somewhat responsive, without this it can become completely unresponsive for a long period of time
    // This issue probably can happen with the other document types, but is especially prone to happening with messages
    await pf1.utils.yieldRender();
  };

  // Do actual migration
  // One by one migration, this is slow but works
  for (const msg of game.messages) {
    if (fast && isMigrated(msg)) {
      tracker.ignoreEntry(msg);
      continue;
    }

    tracker.startEntry(msg);
    try {
      const updateData = migrateMessageData(msg.toObject());
      if (!foundry.utils.isEmpty(updateData)) {
        updateData._id = msg.id;
        updates.push(updateData);

        if (state && updateData.type && updateData.type !== msg.type) {
          state.typeChanges = true;
        }
      }
    } catch (err) {
      console.error(err, msg);
      tracker.recordError(msg, err);
    }
    tracker.finishEntry(msg);

    if (updates.length >= pf1.migrations.UPDATE_CHUNK_SIZE) await applyUpdates();
  }

  if (updates.length > 0) await applyUpdates();

  // Migration complete
  console.log("PF1 | Migration | Chat log complete!");
  tracker.finish();
  if (localState) state.finish();

  if (!noHooks) Hooks.callAll("pf1MigrationFinished", { scope: "chat" });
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
    "==system": doc.system.toObject(),
  };

  if (doc instanceof Actor) {
    updateData.items = doc.items.map((item) => ({
      _id: item.id,
      "==system": item.system.toObject(),
    }));
  }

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
