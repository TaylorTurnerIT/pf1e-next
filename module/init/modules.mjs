/**
 * Initialize module compatibility/integration code.
 *
 * Currently integrated modules:
 * - DSN (scattered game.dice3d usage)
 */
import * as PF1CONST from "../const.mjs";

export function initializeModuleIntegration() {
  /** @type {pf1.applications.settings.IntegrationConfigModel} */
  const integration = game.settings.get(PF1CONST.SYSTEM_ID, "integration");
}
