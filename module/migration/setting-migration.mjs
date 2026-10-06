import { SHEET_RENAMES } from "./migration-data.mjs";

export async function migrate() {
  await Promise.all([
    migrateBackgroundSkills(),
    migrateCoreSheetClasses(),
  ]);
}

/**
 * Merge background skills into skills setting
 *
 * @returns {Promise<void>}
 * @since PF1 vNEXT
 */
async function migrateBackgroundSkills() {
  // Migrate pf1.allowBackgroundSkills to pf1.skills.background
  // Since PF1 vNEXT
  const bgsk = game.settings.storage.get("world").find((i) => i.key === "pf1.allowBackgroundSkills");
  if (bgsk) {
    if (bgsk.value) {
      const cfg = game.settings.get("pf1", "skills").toObject();
      cfg.background = true;
      await game.settings.set("pf1", "skills", cfg);
    }
    bgsk.delete();
  }
}

/**
 * Correct default sheets
 *
 * @returns {Promise<void>}
 * @since PF1 vNEXT
 */
async function migrateCoreSheetClasses() {
  const sheetClasses = foundry.utils.deepClone(game.settings.get("core", "sheetClasses") ?? {});

  const documentNames = ["Actor"];

  let updated = false;

  for (const documentName of documentNames) {
    for (const [type, override] of Object.entries(sheetClasses[documentName])) {
      if (!override) continue;
      const [scope, sheetName] = override.split(".", 2);
      if (scope !== "pf1") continue;

      const newName = SHEET_RENAMES[sheetName];
      if (newName) {
        sheetClasses[documentName][type] = `pf1.${newName}`;
        updated = true;
      }
    }
  }

  if (updated)
    return game.settings.set("core", "sheetClasses", sheetClasses);
}
