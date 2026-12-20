import { LEGACY_SYSTEM_ID, SYSTEM_ID } from "../const.mjs";
import {
  copyLegacyDocumentFlags,
  hasCurrentMigrationMarker,
  setMigratedVersion,
  contextMarker,
} from "./migration-utils.mjs";

/**
 * Migrate token.
 *
 * @param {pf1.documents.TokenDocumentPF} token - Token to migrate
 * @param {object} [options]
 * @param {boolean} [options.marker]
 * @returns {Promise<pf1.documents.TokenDocumentPF | null>} - Promise to updated document, or null if no update was done.
 */
export async function migrate(token, { marker = true } = {}) {
  const legacyFlags = token.flags?.[LEGACY_SYSTEM_ID] ?? {};
  const activeFlags = token.flags?.[SYSTEM_ID] ?? {};

  const updateData = {};

  // Copy non-skipped legacy pf1 flags to pf1-next without overwriting existing values
  const skipKeys = new Set();
  if (legacyFlags.disableLowLight === false) skipKeys.add("disableLowLight");
  if (legacyFlags.staticSize === false) skipKeys.add("staticSize");
  if (legacyFlags.customVisionRules === false) skipKeys.add("customVisionRules");
  copyLegacyDocumentFlags(token, updateData, { skipKeys });

  // Remove obsolete legacy flags
  if (legacyFlags.lowLightVision !== undefined) {
    foundry.utils.setProperty(updateData, `flags.${LEGACY_SYSTEM_ID}.lowLightVision`, _del);
  }
  if (legacyFlags.lowLightVisionMultiplier !== undefined) {
    foundry.utils.setProperty(updateData, `flags.${LEGACY_SYSTEM_ID}.lowLightVisionMultiplier`, _del);
  }
  if (legacyFlags.lowLightVisionMultiplierBright !== undefined) {
    foundry.utils.setProperty(updateData, `flags.${LEGACY_SYSTEM_ID}.lowLightVisionMultiplierBright`, _del);
  }

  // Remove disabled but still in use flags from active namespace
  if (activeFlags.disableLowLight === false) {
    foundry.utils.setProperty(updateData, `flags.${SYSTEM_ID}.disableLowLight`, _del);
  }
  if (activeFlags.staticSize === false) {
    foundry.utils.setProperty(updateData, `flags.${SYSTEM_ID}.staticSize`, _del);
  }
  if (activeFlags.customVisionRules === false) {
    foundry.utils.setProperty(updateData, `flags.${SYSTEM_ID}.customVisionRules`, _del);
  }

  const customVisionRules = activeFlags.customVisionRules ?? legacyFlags.customVisionRules;
  // Remove data from v9 vision handling
  // Added with PF1 v9.4
  if (!customVisionRules) {
    const tokenData = token.toObject();

    let visionMode, range;
    // Attempt to preserve vision range after migration
    if (tokenData.sight.visionMode !== "basic") {
      if (tokenData.sight.range !== 0) range = 0;
      visionMode = "basic";
    }

    // HACK: Foundry V13+ does not allow deleting these to reset them, so we reset them via temporary document
    const { saturation, brightness, attenuation, contrast } = TokenDocument.schema.getInitialValue().sight;
    updateData.sight = { saturation, brightness, attenuation, contrast, range, visionMode };

    if (tokenData.detectionModes?.length) updateData.detectionModes = [];
  }

  if (marker && !hasCurrentMigrationMarker(token)) setMigratedVersion(updateData);

  if (foundry.utils.isEmpty(updateData)) return null;

  return token.update(updateData, contextMarker());
}
