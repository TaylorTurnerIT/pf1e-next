/**
 * Data Corruption Mitigation
 *
 * Avoids:
 * - Deletions not having effect from granular migrations.
 * - Partial updates causing other migrated data to vanish.
 *
 * Underlying cause is that the server doesn't know about the datamodel migrations
 * ... and client and server going out of sync with migrateData().
 *
 * Revisit after the following is implemented:
 * - https://github.com/foundryvtt/foundryvtt/issues/8476
 */

const SUPPORTED_DOCUMENT_TYPES = new Set(["Actor", "Item"]);

export * from "./interaction-blocker.mjs";

export const inProgress = false;

/**
 * Check for potential need for data consolidation.
 *
 * @param {pf1.documents.item.ItemPF | pf1.documents.actor.ActorPF} doc - Document to test
 * @param {boolean} deep - Check child documents
 * @returns {boolean} - Whether migration is needed or not
 */
export function checkNeed(doc, deep = true) {
  const version = doc.getFlag("pf1", "migration") || "0.0";
  if (foundry.utils.isNewerVersion(game.system.version, version)) return true;

  if (deep && doc instanceof Actor) {
    for (const item of doc.items) {
      if (checkNeed(item, false)) return true;
    }
  }

  return false;
}

/**
 * Set migration version on update data
 *
 * @param {object} updateData
 */
function setVersion(updateData) {
  foundry.utils.setProperty(updateData, "flags.pf1.migration", game.system.version);
}

export function gatherUpdates(doc, { types, force } = {}) {
  if (!SUPPORTED_DOCUMENT_TYPES.has(doc.documentName)) return null;

  // Ignore non-system documents
  if (doc.type.includes(".")) return null;

  // Ignore types not being limited to
  if (types[doc.documentName]?.length && !types[doc.documentName].includes(doc.type)) return null;

  const updates = {};

  if (force !== true && checkNeed(doc, false)) {
    updates["==system"] = doc.system.toObject();
    setVersion(updates);
  }

  if (doc instanceof Actor) {
    const itemUpdates = [];
    for (const item of doc.items) {
      if (force !== true && !checkNeed(item, false)) continue;

      const itemUpdate = { _id: item.id, "==system": item.system.toObject() };
      setVersion(itemUpdate);
      itemUpdates.push(itemUpdate);
    }
    updates.items = itemUpdates;
  }

  if (foundry.utils.isEmpty(updates)) {
    return null;
  } else {
    updates._id = doc.id;
    return updates;
  }
}

async function commitUpdate(doc, updateData) {
  try {
    await doc.update(updateData);
  } catch (err) {
    console.error("Failed to commit soft migrations for %s\nUUID: %s\n", doc.name, doc.uuid, err);
  }
}

async function processCollection(collection, options = {}) {
  console.debug("PF1 | Scanning %s collection for documents needing to be committed.", collection.name);

  const category = collection.documentName.toLowerCase();

  options.state?.report?.({
    category,
    count: collection.size,
    collection: { max: collection.size },
  });

  const updates = [];
  for (const doc of collection) {
    if (!doc.isOwner) continue;
    if (options.force !== true && !checkNeed(doc)) continue;

    const updateData = gatherUpdates(doc, options);
    if (updateData) updates.push(updateData);
  }

  options.state?.report?.({ category, count: updates.length });

  if (updates.length) {
    console.debug(
      "PF1 | Committing %s soft migration(s) in %s collection to backend database.",
      updates.length,
      collection.name
    );

    const commits = await collection.documentClass.updateDocuments(updates, { _pf1Migration: true });

    options.state?.report?.({ category, commits: commits?.length ?? 0 });
  }
}

export async function consolidateActors(options = {}) {
  return processCollection(game.actors, options);
}

export async function consolidateItems(options = {}) {
  return processCollection(game.items, options);
}

export async function consolidateScenes(options = {}) {
  console.debug("PF1 | Scanning scenes for documents needing to be committed.");

  options.state?.report?.({
    category: "scenes",
    collection: { max: game.scenes.size },
  });

  for (const scene of game.scenes) {
    const updates = new Map();
    for (const token of scene.tokens) {
      if (token.isLinked) continue;

      const actor = token.actor;
      if (actor) {
        if (!actor.isOwner) continue;
        if (options.force !== true && !checkNeed(actor)) continue;

        const updateData = gatherUpdates(actor, options);
        if (!updateData) continue;

        updates.set(token.id, updateData);
      }
    }

    options.state?.report?.({ category: "scenes", count: updates.size });

    const pending = [];
    for (const [tokenId, updateData] of updates.entries()) {
      const p = scene.tokens.get(tokenId).actor.update(updateData, { _pf1Migration: true });
      pending.push(p);
    }
    await Promise.all(pending);

    options.state?.report?.({ category: "scenes", commits: pending.length }); // Lies about actual commits
  }
}

export async function consolidatePacks(options = {}) {
  console.debug("PF1 | Scanning packs for documents needing to be committed.");

  const validPacks = game.packs.filter((pack) => {
    // Ignore system packs
    if (pack.metadata.packageType === "system") return false;
    // Ignore uneditable packs
    if (!pack.testUserPermission(game.user, "OWNER")) return false;

    return true;
  });

  let packNumber = 0;
  const packCount = validPacks.length;

  for (const pack of validPacks) {
    const wasLocked = pack.locked;
    // Ignore locked compendiums if not GM
    if (wasLocked && !game.user.isGM) continue;

    const candidates = await pack.getDocuments();

    const updates = [];
    for (const doc of candidates) {
      try {
        if (options.force !== true && !checkNeed(doc)) continue;

        const updateData = gatherUpdates(doc, options);
        if (!updateData) continue;
        updates.push(updateData);
      } catch (err) {
        console.error("Error reading %s from %s\n", doc.name, pack.collection, doc);
        throw err;
      }
    }

    options.state?.report?.({
      category: "packs",
      pack: pack.collection,
      count: updates.length,
      collection: { value: ++packNumber, max: packCount },
    });

    if (updates.length === 0) continue;

    if (wasLocked) await pack.configure({ locked: false });

    console.debug(
      "PF1 | Committing %s soft migration(s) in %s compendium to backend database.",
      updates.length,
      pack.collection
    );

    const commits = await pack.documentClass.updateDocuments(updates, { pack: pack.collection, _pf1Migration: true });

    options.state?.report?.({ category: "packs", pack: pack.collection, commits: commits?.length ?? 0 });

    if (wasLocked) await pack.configure({ locked: true });
  }

  // Apply final report in case all were skipped
  options.state?.report?.({
    category: "packs",
    collection: { value: packCount, max: packCount },
  });
}

/**
 * Consolidate All Documents
 *
 * @param {object} options
 * @param {Record<string,Array<string>>} [options.types] - Documents and their types to limit updates to
 */
export async function consolidateAll(options) {
  const state = {
    done: false,
    actors: { done: false, count: 0 },
    items: { done: false, count: 0 },
    scenes: { done: false, count: 0 },
    packs: { done: false, count: 0 },
    app: null,
  };

  state.app = pf1.migrations.mitigation.UserInteractionBlocker.init({
    text: game.i18n.localize("PF1.Migration.Mitigation.InProgress"),
    state,
  });

  // Block user interactions if migration is still going after a short duration.
  const timerId = setTimeout((state) => state.app?.block(), 250, state);

  options.state = state;
  options.types ??= {};

  // Process mitigations
  await consolidateActors(options);
  state.actors.done = true;
  state.app.refresh();

  await consolidateItems(options);
  state.items.done = true;
  state.app.refresh();

  await consolidateScenes(options);
  state.scenes.done = true;
  state.app.refresh();

  await consolidatePacks(options);
  state.packs.done = true;
  state.app.refresh();

  // Cleanup
  clearTimeout(timerId);
  state.done = true;
  state.app.close({ force: true });
  state.app = null;
}
