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
 * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} doc - Document to test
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

  const result = {};

  if (force === true || checkNeed(doc, false)) {
    result.document = { _id: doc.id };

    result.document["system"] = _replace(doc.system.toObject());

    setVersion(result.document);
  }

  if (doc instanceof Actor) {
    const itemUpdates = [];

    for (const item of doc.items) {
      if (force !== true && !checkNeed(item, false)) continue;

      const itemUpdate = { _id: item.id, system: _replace(item.system.toObject()) };
      setVersion(itemUpdate);

      itemUpdates.push(itemUpdate);
    }

    if (itemUpdates.length) result.items = itemUpdates;
  }

  if (foundry.utils.isEmpty(result)) return null;

  return result;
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

  const primaryUpdates = [];
  const updates = [{ action: "update", documentName: collection.documentName, updates: primaryUpdates }];

  for (const doc of collection) {
    if (!doc.isOwner) continue;
    if (options.force !== true && !checkNeed(doc)) continue;

    const result = gatherUpdates(doc, options);
    if (!result) continue;

    const { document: updateData, items } = result;

    if (updateData) primaryUpdates.push(updateData);

    if (items) updates.push({ action: "update", documentName: "Item", updates: items, parent: doc });
  }

  options.state?.report?.({ category, count: updates.length });

  if (updates.length) {
    console.debug(
      "PF1 | Committing %s soft migration(s) in %s collection to backend database.",
      updates.length,
      collection.name
    );

    console.log(foundry.utils.deepClone(updates));

    const updateCount = 0;

    const commits = await foundry.documents.modifyBatch(updates);
    console.log(commits);

    options.state?.report?.({ category, commits: updateCount });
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
    const updates = await consolidatePack({ ...options, pack });

    options.state?.report?.({
      category: "packs",
      pack: pack.collection,
      count: updates,
      collection: { value: ++packNumber, max: packCount },
    });
  }

  // Apply final report in case all were skipped
  options.state?.report?.({
    category: "packs",
    collection: { value: packCount, max: packCount },
  });
}

export async function consolidatePack(options = {}) {
  const { pack } = options;
  if (!(pack instanceof foundry.documents.collections.CompendiumCollection))
    throw new Error("Pack must be a compendium collection");

  const wasLocked = pack.locked;
  // Ignore locked compendiums if not GM
  if (wasLocked && !game.user.isGM) return 0;

  const candidates = await pack.getDocuments();

  const updateOptions = { pack: pack.collection };

  const primaryUpdates = [];
  const updates = [{ action: "update", documentName: pack.documentName, updates: primaryUpdates, ...updateOptions }];

  for (const doc of candidates) {
    try {
      if (options.force !== true && !checkNeed(doc)) continue;

      const result = gatherUpdates(doc, options);
      if (!result) continue;

      const { document: updateData, items } = result;

      if (updateData) primaryUpdates.push(updateData);
      if (items)
        updates.push({ action: "update", documentName: "Item", updates: items, parent: doc, ...updateOptions });
    } catch (err) {
      console.error("Error reading %s from %s\n", doc.name, pack.collection, doc);
      throw err;
    }
  }

  // Commit updates

  if (updates.length === 0) return 0;

  if (wasLocked) await pack.configure({ locked: false });

  console.debug(
    "PF1 | Committing %s soft migration(s) in %s compendium to backend database.",
    updates.length,
    pack.collection
  );

  console.log(foundry.utils.deepClone(updates));

  const commits = await foundry.documents.modifyBatch(updates);
  console.log({ commits });

  options.state?.report?.({ category: "packs", pack: pack.collection, commits: commits?.length });

  if (wasLocked) await pack.configure({ locked: true });

  return updates.length;
}

/**
 * Consolidate All Documents
 *
 * @param {object} options
 * @param {Record<string,Array<string>>} [options.types] - Documents and their types to limit updates to
 */
export async function consolidateAll(options = {}) {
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

/**
 * Consolidate given document
 *
 * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} doc
 * @param {object} options
 * @param {boolean} [options.force=false] - Force consolidation even if need is not detected.
 * @returns {false | null} - False if update was not deemed necessary. Null if no update was attempted.
 */
export async function consolidate(doc, options) {
  if (!doc.isOwner) throw new Error("Can not consolidate unowned documents");

  if (options.force !== true && !checkNeed(doc)) return false;

  const result = gatherUpdates(doc, options);
  if (!result) return null;

  const { document: updateData, items } = result;

  const updateOptions = {};
  if (doc.actor) updateOptions.parent = doc.actor;
  else if (doc.pack) updateOptions.pack = doc.pack;

  const updates = [];
  if (updateData) updates.push({ action: "update", documentName: doc.documentName, updates: [updateData] });
  if (items) updates.push({ action: "update", documentName: "Item", updates: items, parent: doc });

  return foundry.documents.modifyBatch(updates);
}
