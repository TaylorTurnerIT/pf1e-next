import { LEGACY_SYSTEM_ID, SYSTEM_ID } from "../const.mjs";
import { compendiumRenames } from "./migration-data.mjs";
import {
  contextMarker,
  copyLegacyDocumentFlags,
  hasCurrentMigrationMarker,
  isMigrated,
  rewriteLegacyPf1AssetPath,
  rewriteLegacyPf1Text,
  rewriteLegacyPf1Uuid,
  setMigratedVersion,
  SUPPORTED_DOCUMENT_TYPES,
} from "./migration-utils.mjs";

/**
 * Rewrite a legacy `pf1.<pack>` collection identifier (used on `TableResult.documentCollection`).
 *
 * @param {string} collection
 * @returns {string}
 */
function rewriteLegacyCollection(collection) {
  if (typeof collection !== "string" || !collection) return collection;
  const legacyPrefix = `${LEGACY_SYSTEM_ID}.`;
  if (collection.startsWith(legacyPrefix)) {
    const rawPack = collection.slice(legacyPrefix.length);
    const mappedPack = compendiumRenames[rawPack] ?? rawPack;
    return `${SYSTEM_ID}.${mappedPack}`;
  }
  const nextPrefix = `${SYSTEM_ID}.`;
  if (collection.startsWith(nextPrefix)) {
    const rawPack = collection.slice(nextPrefix.length);
    const mappedPack = compendiumRenames[rawPack];
    if (mappedPack) return `${SYSTEM_ID}.${mappedPack}`;
  }
  return collection;
}

/**
 * Build update operations for a `RollTable` compendium document.
 *
 * @param {object} doc
 * @param {object} [options]
 * @param {boolean} [options.marker=true]
 * @returns {Array<object>}
 */
function _migrateRollTableDocument(doc, { marker = true } = {}) {
  const data = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const updateData = {};

  if (typeof data.img === "string" && data.img) {
    const newImg = rewriteLegacyPf1AssetPath(data.img);
    if (newImg !== data.img) updateData.img = newImg;
  }
  if (typeof data.description === "string" && data.description) {
    const newDesc = rewriteLegacyPf1Text(data.description);
    if (newDesc !== data.description) updateData.description = newDesc;
  }

  copyLegacyDocumentFlags(data, updateData);

  const resultUpdates = [];
  for (const rawResult of data.results ?? []) {
    if (!rawResult || typeof rawResult !== "object") continue;
    const rUpdate = {};
    if (typeof rawResult.img === "string" && rawResult.img) {
      const newImg = rewriteLegacyPf1AssetPath(rawResult.img);
      if (newImg !== rawResult.img) rUpdate.img = newImg;
    }
    if (typeof rawResult.text === "string" && rawResult.text) {
      const newText = rewriteLegacyPf1Text(rawResult.text);
      if (newText !== rawResult.text) rUpdate.text = newText;
    }
    if (typeof rawResult.description === "string" && rawResult.description) {
      const newDesc = rewriteLegacyPf1Text(rawResult.description);
      if (newDesc !== rawResult.description) rUpdate.description = newDesc;
    }
    if (typeof rawResult.documentCollection === "string" && rawResult.documentCollection) {
      const newCol = rewriteLegacyCollection(rawResult.documentCollection);
      if (newCol !== rawResult.documentCollection) rUpdate.documentCollection = newCol;
    }
    if (typeof rawResult.documentUuid === "string" && rawResult.documentUuid) {
      const newUuid = rewriteLegacyPf1Uuid(rawResult.documentUuid);
      if (newUuid !== rawResult.documentUuid) rUpdate.documentUuid = newUuid;
    }
    copyLegacyDocumentFlags(rawResult, rUpdate);
    if (!foundry.utils.isEmpty(rUpdate) && rawResult._id) {
      rUpdate._id = rawResult._id;
      resultUpdates.push(rUpdate);
    }
  }

  if (marker && !hasCurrentMigrationMarker(doc)) {
    setMigratedVersion(updateData);
  }

  const ops = [];
  if (!foundry.utils.isEmpty(updateData)) {
    updateData._id = doc.id ?? data._id;
    ops.push({
      action: "update",
      documentName: "RollTable",
      updates: [updateData],
      pack: doc.pack,
      ...contextMarker(),
    });
  }
  if (resultUpdates.length > 0) {
    ops.push({
      action: "update",
      documentName: "TableResult",
      updates: resultUpdates,
      parent: doc,
      pack: doc.pack,
      ...contextMarker(),
    });
  }
  return ops;
}

/**
 * Build update operations for a `Macro` compendium document.
 *
 * @param {object} doc
 * @param {object} [options]
 * @param {boolean} [options.marker=true]
 * @returns {Array<object>}
 */
function _migrateMacroDocument(doc, { marker = true } = {}) {
  const data = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const updateData = {};

  if (typeof data.img === "string" && data.img) {
    const newImg = rewriteLegacyPf1AssetPath(data.img);
    if (newImg !== data.img) updateData.img = newImg;
  }
  if (typeof data.command === "string" && data.command) {
    const newCmd = rewriteLegacyPf1Text(data.command);
    if (newCmd !== data.command) updateData.command = newCmd;
  }

  copyLegacyDocumentFlags(data, updateData);
  if (marker && !hasCurrentMigrationMarker(doc)) {
    setMigratedVersion(updateData);
  }

  if (foundry.utils.isEmpty(updateData)) return [];
  updateData._id = doc.id ?? data._id;
  return [
    {
      action: "update",
      documentName: "Macro",
      updates: [updateData],
      pack: doc.pack,
      ...contextMarker(),
    },
  ];
}

/**
 * Build update operations for a `JournalEntry` compendium document.
 *
 * @param {object} doc
 * @param {object} [options]
 * @param {boolean} [options.marker=true]
 * @returns {Array<object>}
 */
function _migrateJournalEntryDocument(doc, { marker = true } = {}) {
  const data = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const updateData = {};

  copyLegacyDocumentFlags(data, updateData);

  const pageUpdates = [];
  for (const rawPage of data.pages ?? []) {
    if (!rawPage || typeof rawPage !== "object") continue;
    const pUpdate = {};
    if (typeof rawPage.src === "string" && rawPage.src) {
      const newSrc = rewriteLegacyPf1AssetPath(rawPage.src);
      if (newSrc !== rawPage.src) pUpdate.src = newSrc;
    }
    if (typeof rawPage.text?.content === "string" && rawPage.text.content) {
      const newContent = rewriteLegacyPf1Text(rawPage.text.content);
      if (newContent !== rawPage.text.content) {
        foundry.utils.setProperty(pUpdate, "text.content", newContent);
      }
    }
    copyLegacyDocumentFlags(rawPage, pUpdate);
    if (!foundry.utils.isEmpty(pUpdate) && rawPage._id) {
      pUpdate._id = rawPage._id;
      pageUpdates.push(pUpdate);
    }
  }

  if (marker && !hasCurrentMigrationMarker(doc)) {
    setMigratedVersion(updateData);
  }

  const ops = [];
  if (!foundry.utils.isEmpty(updateData)) {
    updateData._id = doc.id ?? data._id;
    ops.push({
      action: "update",
      documentName: "JournalEntry",
      updates: [updateData],
      pack: doc.pack,
      ...contextMarker(),
    });
  }
  if (pageUpdates.length > 0) {
    ops.push({
      action: "update",
      documentName: "JournalEntryPage",
      updates: pageUpdates,
      parent: doc,
      pack: doc.pack,
      ...contextMarker(),
    });
  }
  return ops;
}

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
 * Apply migration rules to all Documents within a single Compendium pack
 *
 * @param {foundry.documents.collections.CompendiumCollection | string} pack - Compendium (or its ID) to migrate
 * @param {object} [options={}] - Additional options
 * @param {boolean} [options.unlock=false] - If false, locked compendium will be ignored.
 * @param {boolean} [options.fast=true] - Skip documents marked as migrated for current version.
 * @param {boolean} [options.legacy]
 * @param {boolean} [options.noHooks=false] - If true, no migration hooks will be fired.
 * @param {boolean} [options.marker=true] - Add migration marker to migrated documents.
 * @param {boolean} [options.server=false] - Call server-side migration. Developers only.
 * @param {boolean} [options.prune] - Prune excess data
 * @param {MigrationCategory} [options._tracker] - Internal only. Tracker instance.
 * @throws {Error} - If defined pack is not found.
 * @returns {Promise<void>} - Promise that resolves once migration is complete.
 */
export async function migrate(
  pack,
  { unlock = false, fast = true, legacy = false, server = false, prune = false, marker = true, noHooks = false, _tracker } = {},
) {
  const t0 = performance.now();
  if (typeof pack === "string") {
    const packId = pack;
    pack = game.packs.get(packId);
    if (!pack) throw new Error(`Compendium "${packId}" not found.`);
  }

  if (!import.meta.env.DEV && pack.metadata.packageType === "system")
    throw new Error("System packs need no migration outside of development.");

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

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationStarted", "pf1.migration.start", false, { scope: "pack", collection: pack });
    Hooks.callAll("pf1.migration.start", { scope: "pack", collection: pack });
  }

  // Iterate over compendium entries - applying fine-tuned migration functions
  console.log(`PF1 | Migration | Pack: ${pack.collection} | Starting...`);

  const wasLocked = pack.locked;
  let unlockedByMigration = false;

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

  try {
    // Server-side migration; only useful for development
    if (server) {
      if (pack.locked) {
        await pack.configure({ locked: false });
        unlockedByMigration = true;
      }

      console.debug(`PF1 | Migration | Pack: ${pack.collection} | Server-side migration starting...`);

      progressBar.update({
        message: "PF1.Migration.Compendium.Server",
        format: { pack: pack.collection, count: pack.index.size },
      });

      const tServer0 = performance.now();
      await pack.migrate({ notify: false });
      const tServer1 = performance.now();
      const td = Math.floor((tServer1 - tServer0) / 100) / 10;

      await updateProgressBar(workPadding);
      console.debug(`PF1 | Migration | Pack: ${pack.collection} | Server-side migration done! (in ${td} s)`);
    }
    else {
      console.debug(`PF1 | Migration | Pack: ${pack.collection} | Skipped server-side migration`);
    }

    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Fetching ${pack.index.size} document(s)`);
    progressBar.update({
      message: "PF1.Migration.Compendium.Fetching",
      format: { pack: pack.collection, count: pack.index.size },
    });

    /** @type {pf1.documents.ActorPF[] | foundry.documents.JournalEntry[] | pf1.documents.ItemPF[]} */
    const documents = await pack.getDocuments();

    progressBar.update({
      message: "PF1.Migration.Compendium.Progress",
      format: { pack: pack.collection, count: pack.index.size, processed: 0 },
    });

    const updateProgressBarLabel = (processed) => {
      progressBar.update({
        message: "PF1.Migration.Compendium.Progress",
        format: { pack: pack.collection, count: pack.index.size, processed },
      });
    };
    await updateProgressBar(workPadding);

    console.debug(`PF1 | Migration | Pack: ${pack.collection} | Building update data...`);

    // Collect update operations
    const operations = [];
    let pendingUpdates = 0;

    async function applyUpdates() {
      console.debug(`PF1 | Migration | Pack: ${pack.collection} | Applying update(s) to ${operations.length} document(s)`);

      if (pack.locked || (wasLocked && !unlockedByMigration)) {
        await pack.configure({ locked: false });
        unlockedByMigration = true;
      }

      // Commit updates
      try {
        await foundry.documents.modifyBatch(operations);
      }
      catch (err) {
        console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
        _tracker?.recordError({ name: _loc(pack.metadata.label), uuid: pack.metadata.id }, err);
      }

      await updateProgressBar(pendingUpdates);
      pendingUpdates = 0;

      operations.length = 0; // Clear update array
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
            updateData = await pf1.migrations.item.migrate(document, { fast, legacy, commit: false, prune, marker });
            break;
          case "Actor":
            updateData = await pf1.migrations.actor.migrate(document, { fast, legacy, commit: false, prune, marker });
            break;
          case "Scene":
            await pf1.migrations.scene.migrate(document, { fast, legacy });
            break;
          case "RollTable":
            updateData = _migrateRollTableDocument(document, { marker });
            break;
          case "Macro":
            updateData = _migrateMacroDocument(document, { marker });
            break;
          case "JournalEntry":
            updateData = _migrateJournalEntryDocument(document, { marker });
            break;
        }

        if (updateData && !foundry.utils.isEmpty(updateData)) {
          operations.push(...updateData);
          pendingUpdates += 1;
        }
        else {
          noUpdates += 1;
        }
      }
      catch (err) {
        _tracker?.recordError(document, err);
        console.error(`PF1 | Migration | Pack: ${pack.collection}\nError:\n`, err);
      }

      if (getBatchDocumentCount(operations) >= pf1.migrations.UPDATE_CHUNK_SIZE) {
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

    if (operations.length > 0) {
      await applyUpdates();
    }
    else {
      console.debug(`PF1 | Migration | Pack: ${pack.collection} | No updates needed`);
    }
  }
  finally {
    if (wasLocked && (unlockedByMigration || !pack.locked)) {
      try {
        await pack.configure({ locked: true });
      }
      catch (lockErr) {
        console.error(`PF1 | Migration | Pack: ${pack.collection} | Failed to re-lock compendium:\n`, lockErr);
      }
    }

    progressBar.update({ pct: 1 }); // Close progress bar

    if (!noHooks) {
      pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "pack", collection: pack });
      Hooks.callAll("pf1.migration.finished", { scope: "pack", collection: pack });
    }
  }

  const t1 = performance.now();
  const t = Math.round((t1 - t0) / 100) / 10;
  console.log(`PF1 | Migration | Pack: ${pack.collection} | Complete! (in ${t} s)`);
}
