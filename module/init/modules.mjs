/**
 * Initialize module compatibility/integration code.
 *
 * Currently integrated modules:
 * - DSN (scattered game.dice3d usage)
 */
export function initializeModuleIntegration() {
  /** @type {pf1.applications.settings.IntegrationConfigModel} */
  const integration = game.settings.get("pf1", "integration");
}
