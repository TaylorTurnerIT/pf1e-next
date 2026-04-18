/**
 * Initialize `CONFIG.statusEffects`
 *
 * @returns {Array<object>} - Status effects array
 */
export function getConditions() {
  const core = CONFIG.statusEffects.filter((c) => c.id !== "dead");
  let sys = pf1.registry.conditions.map((condition) => {
    const status = condition.toStatusEffect();

    if (game.release.generation <= 13) {
      // Copy of Foundry's deprecation code
      // See: https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/work_items/4532
      for (const [oldKey, newKey] of Object.entries({ label: "name", icon: "img" })) {
        const msg = `StatusEffectConfig#${oldKey} has been deprecated in favor of StatusEffectConfig#${newKey}`;
        Object.defineProperty(status, oldKey, {
          get() {
            foundry.utils.logCompatibilityWarning(msg, { since: 12, until: 14, once: true });
            return this[newKey];
          },
          set(value) {
            foundry.utils.logCompatibilityWarning(msg, { since: 12, until: 14, once: true });
            this[newKey] = value;
          },
          enumerable: false,
          configurable: true,
        });
      }
    }

    return status;
  });

  if (game.settings.get("pf1", "coreEffects")) sys.push(...core);

  // Can't sort localizations here.
  // TODO: Move this sorting to token HUD
  const collator = new Intl.Collator("en", { numeric: true, ignorePunctuation: false });
  sys.sort((a, b) => collator.compare(a.id, b.id));

  const deadCond = sys.findSplice((c) => c.id === "dead");
  sys = [deadCond, ...sys];

  return sys;
}
