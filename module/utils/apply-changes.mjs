import { reduceLegacyChanges } from "@root/engine/legacy-change-reducer.ts";

const CACHE = {
  /**
   * Bonus type prioritization map
   *
   * @type {Record<string,number>}
   */
  get TYPE_ORDER() {
    const value = Object.fromEntries(Object.keys(pf1.config.bonusTypes).map((v, i) => [v, i]));
    Object.defineProperty(this, "TYPE_ORDER", { value, writable: false, configurable: false });
    return value;
  },
};

/**
 * @param {pf1.documents.ActorPF} actor
 * @param {pf1.models.components.Change[]} changes
 */
export function sortChanges(actor, changes) {
  const targets = getSortChangePriority(actor);
  const targetOrder = Object.fromEntries(targets.map((t, i) => [t, i]));
  const typeOrder = CACHE.TYPE_ORDER;

  /**
   * @param {pf1.models.components.Change} a
   * @param {pf1.models.components.Change} b
   * @returns {number}
   */
  const _sortChanges = (a, b) => {
    const prio = b.priority - a.priority;
    if (prio !== 0) return prio;

    const targetA = targetOrder[a.target] ?? targetOrder[a.category];
    const targetB = targetOrder[b.target] ?? targetOrder[b.category];
    const tgt = targetA - targetB;
    if (tgt !== 0) return tgt;

    return typeOrder[a.type] - typeOrder[b.type];
  };

  changes ??= actor.changes.filter(
    (change) => !change.isEmpty && pf1.config.buffTargets[change.target]?.simple !== true,
  );

  changes.sort(_sortChanges);

  return changes;
}

/**
 * @param {pf1.documents.ActorPF} actor - Actor to apply changes to
 * @param {object} [options] - Additional options
 * @param {boolean} [options.simple] - Process only simple changes
 */
export const applyChanges = (actor, { simple = false } = {}) => {
  /** @type {pf1.models.components.Change[]} */
  const changes = actor.changes.filter(
    (change) => change.target?.length && !!pf1.config.buffTargets[change.target]?.simple === simple,
  );

  const targets = getSortChangePriority(actor);
  const targetOrder = Object.fromEntries(targets.map((t, i) => [t, i]));
  const typeOrder = CACHE.TYPE_ORDER;

  /**
   * TODO: Improve ordering logic
   * Currently priority overrides all other considerations, making priority become its own separate processing queue
   * Any alteration of this can however completely break how users use changes.
   *
   * @param {pf1.models.components.Change} a
   * @param {pf1.models.components.Change} b
   * @returns {boolean}
   */
  const _sortChanges = (a, b) => {
    const prio = b.priority - a.priority;
    if (prio !== 0) return prio;

    const targetA = targetOrder[a.target] ?? targetOrder[a.category];
    const targetB = targetOrder[b.target] ?? targetOrder[b.category];
    const tgt = targetA - targetB;
    if (tgt !== 0) return tgt;

    return typeOrder[a.type] - typeOrder[b.type];
  };

  // Organize changes by priority
  changes.sort((a, b) => _sortChanges(a, b));

  if (import.meta.env.DEV) {
    for (const c of changes) {
      const tgt = targetOrder[c.target] ?? targetOrder[c.category];
      if (typeof tgt !== "number") {
        console.warn("Unordered target!", c.target, c.category, c);
      }
    }
  }

  if (!simple) actor._refreshDerivedData();

  // Determine continuous changes
  const continuousChanges = changes.filter((o) => o.continuous === true);

  // Apply all changes
  for (const change of changes) {
    if (actor.changeFlags.has("immuneToMorale") && change.type === "morale") continue;

    const flats = change.getTargets(actor);

    change._safeApplyChange(actor, flats);

    // Apply continuous changes
    for (const cc of continuousChanges) {
      if (cc === change) continue;
      const flats = cc.getTargets(actor);

      cc._safeApplyChange(actor, flats);
    }

    if (!simple) actor._refreshDerivedData();
  }
};

const getSortChangePriority = (actor) => {
  const skillBasePrio = pf1.config.buffTargets.skills.sort + 100;
  /** @type {[string, {sort: number}][]} */
  const skillTargets = actor._skillTargets.map((target, index) => [target, { sort: skillBasePrio + index * 10 }]);
  const buffTargets = Object.entries(pf1.config.buffTargets);
  const targets = [...skillTargets, ...buffTargets]
    .sort(([, { sort: aSort }], [, { sort: bSort }]) => aSort - bSort)
    .map(([target]) => target);

  return targets;
};

/**
 * Get data paths a change target affects
 *
 * @deprecated
 * @param {pf1.documents.ActorPF} actor - Actor to get data from
 * @param {BuffTarget} target Target (e.g. "ac" or "skills")
 * @param {ModifierType} modifierType Type (e.g. "profane", "untyped", or "dodge"). If undefined, all valid targets will be returned.
 * @param {number} [value]  Value, if known
 * @returns {Array<string>} Array of target paths to modify
 */
export function getChangeFlat(actor, target, modifierType, value) {
  if (!target) throw new Error("Missing target ID");

  /** @type {string[]} */
  const result = [];

  switch (target) {
    case "size":
      result.push("system.traits.size.value");
      break;
    case "bab":
      result.push("system.attributes.bab.total");
      break;
    case "~attackCore":
      result.push("system.attributes.attack.shared");
      break;
    case "attack":
      result.push("system.attributes.attack.general");
      break;
    case "wattack":
      result.push("system.attributes.attack.weapon");
      break;
    case "sattack":
      result.push("system.attributes.attack.spell");
      break;
    case "mattack":
      result.push("system.attributes.attack.melee");
      break;
    case "nattack":
      result.push("system.attributes.attack.natural");
      break;
    case "rattack":
      result.push("system.attributes.attack.ranged");
      break;
    case "tattack":
      result.push("system.attributes.attack.thrown");
      break;
    case "critConfirm":
      result.push("system.attributes.attack.critConfirm");
      break;
    case "reach":
      // Natural reach
      result.push("system.traits.reach.total.melee", "system.traits.reach.total.reach");
      break;
    case "allSpeeds":
      for (const key of pf1.const.movementKeys) {
        result.push(`system.movement.${key}.total`);
        if (!modifierType || modifierType === "base")
          result.push(`system.movement.${key}.base`);
      }
      // TODO: Support vehicle speeds somewhere
      break;
    case "landSpeed":
      result.push("system.movement.land.total");
      if (!modifierType || modifierType === "base")
        result.push("system.movement.land.base");
      break;
    case "climbSpeed":
      result.push("system.movement.climb.total");
      if (!modifierType || modifierType === "base")
        result.push("system.movement.climb.base");
      break;
    case "swimSpeed":
      result.push("system.movement.swim.total");
      if (!modifierType || modifierType === "base")
        result.push("system.movement.swim.base");
      break;
    case "burrowSpeed":
      result.push("system.movement.burrow.total");
      if (!modifierType || modifierType === "base")
        result.push("system.movement.burrow.base");
      break;
    case "flySpeed":
      result.push("system.movement.fly.total");
      if (!modifierType || modifierType === "base")
        result.push("system.movement.fly.base");
      break;
    case "flyManeuverability":
      result.push("system.movement.fly.maneuverability");
      break;
    case "cmb":
      result.push("system.attributes.cmb.bonus");
      break;
    case "init":
      result.push("system.attributes.init.total");
      break;
    case "spellResist":
      result.push("system.attributes.sr.total");
      break;
    case "damage":
      result.push("system.attributes.damage.general");
      break;
    case "mdamage":
      result.push("system.attributes.damage.meleeAll");
      break;
    case "rdamage":
      result.push("system.attributes.damage.rangedAll");
      break;
    case "wdamage":
      result.push("system.attributes.damage.weapon");
      break;
    case "rwdamage":
      result.push("system.attributes.damage.ranged");
      break;
    case "twdamage":
      result.push("system.attributes.damage.thrown");
      break;
    case "mwdamage":
      result.push("system.attributes.damage.melee");
      break;
    case "ndamage":
      result.push("system.attributes.damage.natural");
      break;
    case "sdamage":
      result.push("system.attributes.damage.spell");
      break;
  }

  // Return results directly when deprecation is removed
  return result;
}

/**
 * Reduces changes to the highest active values per canonical Lean BonusAlgebra stacking rules,
 * returning both the winning original Change/MetaChange instances and their effective totals.
 *
 * Ignores and removes "set" operators.
 *
 * @param {pf1.models.components.Change[]} changes - An array containing all changes to check.
 * @param {object} [options] - Additional options
 * @param {boolean} [options.includeZeroValues=false] - Whether to include changes with falsy values
 * @param {string} [options.targetPath=""] - Optional target path for ability-only inherent +5 clamping
 * @returns {{ selected: pf1.models.components.Change[], total: number, effectiveValues: ReadonlyMap<pf1.models.components.Change, number>, byType: Readonly<Record<string, number>> }}
 */
export function getHighestChangesWithEffectiveTotals(changes, { includeZeroValues = false, targetPath = "" } = {}) {
  return reduceLegacyChanges(changes ?? [], { includeZeroValues, targetPath });
}

/**
 * Reduces changes to the highest active values per canonical Lean BonusAlgebra stacking rules.
 *
 * Ignores and removes "set" operators.
 *
 * @param {pf1.models.components.Change[]} changes - An array containing all changes to check. Must be called after they received a value (by {@link pf1.models.components.Change.applyChange()})
 * @param {object} [options] - Additional options
 * @param {boolean} [options.includeZeroValues=false] - Whether to include changes with falsy values
 * @param {string} [options.targetPath=""] - Optional target path for ability-only inherent +5 clamping
 * @returns {pf1.models.components.Change[]} - A list of processed changes, excluding the lower-valued ones inserted (if they don't stack)
 */
export function getHighestChanges(changes, { includeZeroValues = false, targetPath = "" } = {}) {
  return reduceLegacyChanges(changes ?? [], { includeZeroValues, targetPath }).selected;
}
