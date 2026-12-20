import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../const.mjs";
import { isMigrated } from "./migration-utils.mjs";

/**
 * Migrate singular scene document.
 *
 * @param {foundry.documents.Scene} scene - Scene document to update.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.legacy]
 * @param {boolean} [options.marker] - Add migration marker
 * @param {boolean} [options.fast] - Skip already migrated
 * @param {MigrationCategory} [options._tracker=null]
 * @param {MigrationState} [options._state=null]
 * @returns {Promise<boolean>} - Promise that resolves to true or false, depending if migration was performed.
 */
export async function migrate(scene, { fast = true, legacy = false, marker = true, _state, _tracker } = {}) {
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
        console.error(`PF1 | Migration | Scene: ${scene.name} | Token: ${token.uuid}\nError:\n`, err);
      }
    }

    progressBar.update({ pct: progress++ / progressTotal });

    // Unlinked actors
    for (const actor of actors) {
      await addProgress();

      if (fast && isMigrated(actor)) continue;

      try {
        const updates = await pf1.migrations.actor.migrate(actor, { marker, legacy, commit: false });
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

    // Mark last migrated schema version
    if (game.user.isGM) await scene.setFlag(SYSTEM_ID, "migration", MIGRATION_SCHEMA_VERSION);
  }
  catch (err) {
    _tracker?.recordError(scene, err);
    console.error(`PF1 | Migration | Scene: ${scene.name} | ${scene.uuid}\nError:\n`, err);
  }
  console.log(`PF1 | Migration | Scene: ${scene.name} | Complete!`);

  return true;
}
