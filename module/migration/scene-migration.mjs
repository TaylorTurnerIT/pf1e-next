import { isMigrated } from "./migration-utils.mjs";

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
export async function migrate(scene, { fast = true, marker = true, _state, _tracker } = {}) {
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
        await pf1.migrations.token.migrate(token);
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
        const updates = await pf1.migrations.actor.migrate(actor, { marker, commit: false });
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
