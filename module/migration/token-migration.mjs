import { setMigratedVersion, contextMarker } from "./migration-utils.mjs";

/**
 * Migrate token.
 *
 * @param {pf1.documents.TokenDocumentPF} token - Token to migrate
 * @param {object} [options]
 * @param {boolean} [options.marker]
 * @returns {Promise<pf1.documents.TokenDocumentPF | null>} - Promise to updated document,. or null if no update was done.
 */
export async function migrate(token, { marker = true } = {}) {
  const flags = token.flags.pf1 ?? {};

  const updateData = {};

  // Remove obsolete flags
  if (flags.lowLightVision !== undefined) {
    foundry.utils.setProperty(updateData, "flags.pf1.lowLightVision", _del);
  }
  if (flags.lowLightVisionMultiplier !== undefined) {
    foundry.utils.setProperty(updateData, "flags.pf1.lowLightVisionMultiplier", _del);
  }
  if (flags.lowLightVisionMultiplierBright !== undefined) {
    foundry.utils.setProperty(updateData, "flags.pf1.lowLightVisionMultiplierBright", _del);
  }

  // Remove disabled but still in use flags
  if (flags.disableLowLight === false) {
    foundry.utils.setProperty(updateData, "flags.pf1-next.disableLowLight", _del);
  }
  if (flags.staticSize === false) {
    foundry.utils.setProperty(updateData, "flags.pf1-next.staticSize", _del);
  }
  if (flags.customVisionRules === false) {
    foundry.utils.setProperty(updateData, "flags.pf1-next.customVisionRules", _del);
  }

  // Remove data from v9 vision handling
  // Added with PF1 v9.4
  if (!flags.customVisionRules) {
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

  if (foundry.utils.isEmpty(updateData)) return null;

  if (marker && token.flags?.pf1?.migration !== game.system.version) setMigratedVersion(updateData);

  return token.update(updateData, contextMarker());
}
