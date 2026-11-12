import { isMigrated, SUPPORTED_DOCUMENT_TYPES } from "./migration-utils.mjs";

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
    pack = game.packs.get(pack);
    if (!pack) throw new Error(`Compendium "${pack}" not found.`);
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
    Hooks.callAll("pf.migration.start", { scope: "pack", collection: pack });
  }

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

    const t0 = performance.now();
    await pack.migrate({ notify: false });
    const t1 = performance.now();
    const td = Math.floor((t1 - t0) / 100) / 10;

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

    if (pack.locked) await pack.configure({ locked: false });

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

  if (wasLocked) await pack.configure({ locked: true });

  progressBar.update({ pct: 1 }); // Close progress bar

  if (!noHooks) {
    pf1.utils.internal.callOldHook("pf1MigrationFinished", "pf1.migration.finished", false, { scope: "pack", collection: pack });
    Hooks.callAll("pf.migration.finished", { scope: "pack", collection: pack });
  }

  const t1 = performance.now();
  const t = Math.round((t1 - t0) / 100) / 10;
  console.log(`PF1 | Migration | Pack: ${pack.collection} | Complete! (in ${t} s)`);
}
