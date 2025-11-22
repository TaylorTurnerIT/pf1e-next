/**
 * Initializes all registries.
 */
export function initializeRegistries() {
  const registries = /** @type {const} */ ([
    ["damageTypes", pf1.registry.DamageTypes],
    ["materials", pf1.registry.Materials],
    ["scriptCalls", pf1.registry.ScriptCalls],
    ["conditions", pf1.registry.Conditions],
    ["sources", pf1.registry.Sources],
  ]);

  for (const [registryName, registryClass] of registries) {
    pf1.registry[registryName] = new registryClass();
  }

  // Action registries
  const actionRegistries = /** @type {const} */ ([
    ["skill", pf1.registry.actions.Skill],
    ["maneuver", pf1.registry.actions.CombatManeuvers],
    ["concentration", pf1.registry.actions.Concentration],
    ["ability", pf1.registry.actions.AbilityChecks],
  ]);

  for (const [registryName, registryClass] of actionRegistries) {
    pf1.registry.actions[registryName] = new registryClass();
  }
}
