/**
 * Adjusts a string to a number, allowing relative adjustments.
 *
 * @internal
 * @param {number} initialValue - The initial number to use for relative operations.
 * @param {string} cmdStr - The exact string inputted by the user.
 * @param {number} [maxValue] - The maximum allowed value for this variable.
 * @param {number} [clearValue] - What to change the variable to if the user simply erased the value.
 * @returns {number} The resulting new value.
 */
import * as PF1CONST from "../const.mjs";

export const adjustNumberByStringCommand = (initialValue, cmdStr, maxValue, clearValue) => {
  let result;
  const re = cmdStr.match(/(?<abs>=)?(?<op>[+-]+)?(?<value>\d+)/);
  if (re) {
    const { op: operator, abs, value: rawValue } = re.groups;
    const isAbsolute = abs === "=" || ["--", "++"].includes(operator) || (!abs && !operator);
    const isNegative = ["-", "--"].includes(operator);
    let value = parseInt(rawValue);
    if (isNegative) value = -value;
    result = isAbsolute ? value : initialValue + value;
  }
  else if (cmdStr === "" && clearValue !== undefined) {
    result = clearValue;
  }
  else {
    result = parseFloat(cmdStr || "0");
  }

  if (Number.isFinite(maxValue)) result = Math.min(result, maxValue);

  if (Number.isNaN(result)) {
    console.warn("Input resulted in NaN", { initial: initialValue, command: cmdStr });
    result = initialValue;
  }

  return result;
};

/**
 * Determine if buff target or buff target category is valid for the defined actor and item.
 *
 * @internal
 * @param {IsValidChangeData} data - Buff target or category data.
 * @param {IsValidChangeOptions} [options] - Additional options.
 * @returns {ValidityStatement} Validity statement.
 */
export function isValidChangeTarget(data, { actor, item } = {}) {
  const { filters } = data;
  if (!filters) return { actor: true, item: true, valid: true };

  let ar = true;
  if (filters.actor && actor) {
    const { include, exclude, fn } = filters.actor;
    if (exclude?.includes(actor.type)) ar = false;
    else if (include && !include.includes(actor.type)) ar = false;
    else if (typeof fn === "function") ar = fn(data, { actor, item });
  }

  let ir = true;
  if (filters.item && item) {
    const { include, exclude, fn } = filters.item;
    if (exclude?.includes(item.type)) ir = false;
    else if (include && !include.includes(item.type)) ir = false;
    else if (typeof fn === "function") ir = fn(data, { actor, item });
  }

  return {
    actor: actor ? ar : undefined,
    item: item ? ir : undefined,
    valid: ar && ir,
  };
}

/**
 * Assembles an array of all possible change targets.
 *
 * @internal
 * @param {"buffs" | "contextNotes"} type - Type of targets to fetch
 * @param {object} context - Additional context
 * @param {pf1.documents.ActorPF} [context.actor] - Actor for which to specifically get buff targets.
 * @param {pf1.documents.ItemPF} [context.item] - Item on which this change is on.
 * @returns {Record<keyof typeof pf1.config.buffTargets, BuffTargetItem>} The resulting array of buff targets.
 */
export function getBuffTargets(type, { actor, item } = {}) {
  const filterFunction = (changeTarget) => {
    const filters = changeTarget.filters;
    // This change target has no filters, so it's always valid
    if (!filters) return true;

    // If we have an actor, and this change target has actor filters, validate
    if (filters.actor && actor) {
      const actorFilters = filters.actor;
      if (actorFilters.include?.length && !actorFilters.include.includes(actor.type)) return false;
      if (actorFilters.exclude?.length && actorFilters.exclude.includes(actor.type)) return false;
    }

    // If we have an item, and this change target has item filters, validate
    if (filters.item && item) {
      const itemFilters = filters.item;
      if (itemFilters.include?.length && !itemFilters.include.includes(item.type)) return false;
      if (itemFilters.exclude?.length && itemFilters.exclude.includes(item.type)) return false;
    }

    return true;
  };

  const buffTargets = foundry.utils.deepClone(
    Object.fromEntries(
      Object.entries(type === "buffs" ? pf1.config.buffTargets : pf1.config.contextNoteTargets).filter(([_, value]) =>
        filterFunction(value),
      ),
    ),
  );

  // Get actor specific targets
  if (actor) {
    actor?.system.constructor.getChangeTargetOptions?.(buffTargets, { type, item, actor });
  }
  else {
    // No explicit actor, fetch targets for all actor types
    for (const model of Object.values(CONFIG.Actor.dataModels)) {
      model.getChangeTargetOptions?.(buffTargets, { type, item, actor });
    }
  }

  // Append Combat Maneuver targets
  const allowCMB = isValidChangeTarget(pf1.config.buffTargetCategories.combatManeuver, { actor, item }).valid;
  for (const [key, label] of Object.entries(pf1.registry.actions.maneuver.getLabels())) {
    buffTargets[`cmb.${key}`] = { label, category: "combatManeuver", valid: allowCMB };
  }

  // Append Ability Action Targets
  const allowAbilityAction = isValidChangeTarget(pf1.config.buffTargetCategories.abilityAction, {
    actor,
    item,
  }).valid;
  for (const [key, label] of Object.entries(pf1.config.abilities)) {
    const actions = pf1.registry.actions.ability.getAbility(key);
    for (const actionId in actions) {
      buffTargets[`abilityAction.${key}.${actionId}`] = {
        label: `${label} — ${actions[actionId].name}`,
        category: "abilityAction",
        valid: allowAbilityAction,
      };
    }
  }

  return buffTargets;
}

/**
 * Assembles an array of buff targets and their categories, ready to be inserted into {@link pf1.applications.CategorizedItemPicker}.
 *
 * @internal
 * @param {"buffs" | "contextNotes"} type - Type of targets to retrieve
 * @param {object} context - Additional context
 * @param {pf1.documents.ActorPF} [context.actor] - Actor for which to specifically get buff targets.
 * @param {pf1.documents.ItemPF} [context.item] - Item on which this change is on.
 * @returns {CategorizedItemCategory[]}
 */
export function getBuffTargetDictionary(type = "buffs", { actor, item } = {}) {
  const buffTargets = getBuffTargets(type, { actor, item });

  // Assemble initial categories and items
  const targetCategories = foundry.utils.deepClone(
    {
      buffs: pf1.config.buffTargetCategories,
      contextNotes: pf1.config.contextNoteCategories,
    }[type],
  );

  const categoryMap = {};

  for (const [key, { label, category, icon, ...options }] of Object.entries(buffTargets)) {
    if (key.startsWith("~")) continue;
    if (options.internal === true) continue;

    if (!categoryMap[category]) {
      categoryMap[category] = {
        key: category,
        label: targetCategories[category].label,
        items: [],
        validity: isValidChangeTarget(targetCategories[category], { actor, item }),
      };
    }

    categoryMap[category].items.push({
      key,
      label,
      icon,
      validity: isValidChangeTarget({ key, label, category, icon, ...options }, { actor, item }),
    });
  }

  const categories = Object.values(categoryMap);

  const collator = pf1.utils.i18n.sortCollator;
  categories.sort((a, b) => collator.compare(a.label, b.label));

  // Return result
  return categories;
}

/**
 * Recursively transforms an ES module to a regular, writable object.
 *
 * @internal
 * @template T
 * @param {T} module - The ES module to transform.
 * @returns {T} The transformed module.
 */
export function moduleToObject(module) {
  const result = {};
  for (const key in module) {
    if (Object.prototype.toString.call(module[key]) === "[object Module]") {
      result[key] = moduleToObject(module[key]);
    }
    else {
      result[key] = module[key];
    }
  }
  return result;
}

/**
 * Set default scene scaling and default template scaling in scenes.
 *
 * `imperial` sets scaling to 5 ft, `metric` sets scaling to 1.5 m
 *
 * @internal
 * @param {UnitSystem | undefined} [system] System of units. Pull current setting if undefined.
 */
export function setDefaultSceneScaling(system) {
  system ??= pf1.settings.distance.system;

  let scaling, units;
  if (system === "metric") {
    units = "m";
    scaling = 1.5;
  }
  else {
    units = "ft";
    scaling = 5;
  }

  game.system.grid.units = units;
  game.system.grid.distance = scaling;
  CONFIG.MeasuredTemplate.defaults.width = scaling;
}

/**
 * Resolve UUID by fastest means possible
 *
 * This is partial implementation to sidestep fromUuidSync() not supporting items embedded in compendium actors that you have document for.
 *
 * @remarks
 * - Does not support retrieval of other than Item documents
 * - May or may not return an actual document.
 *
 * @internal
 * @param {string} uuid - UUID
 * @param {pf1.documents.ActorPF} [parent] - Parent actor
 * @returns {pf1.documents.ItemPF | object}
 */
export function fromUuid(uuid, parent) {
  if (!parent?.pack) return fromUuidSync(uuid, { relative: parent });
  const result = foundry.utils.parseUuid(uuid, { relative: parent });
  if (result.embedded.length > 0) {
    const [type, itemId] = result.embedded;
    if (type === "Item") return parent.items.get(itemId);
    throw new Error(`Unsupported embedded document type "${type}" for UUID: ${uuid}`);
  }
  return fromUuidSync(uuid, { relative: parent });
}

/**
 * Transform UUID into its long form
 *
 * Converts relative UUIDs to full and old format UUIDs to current format.
 *
 * @internal
 * @param {string} uuid - UUID
 * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} [parent] - Parent document
 * @returns {string | null} - Long form UUID or null if input was invalid
 */
export function uniformUuid(uuid, parent) {
  if (!uuid) return null;
  return foundry.utils.parseUuid(uuid, { relative: parent }).uuid;
}

/**
 * Return map of template ID to label.
 *
 * @deprecated - Temporary support for Foundry's template shim.
 * @internal
 * @returns {Record<string,string>}
 */
export function getTemplateTypes() {
  // Keys match template shim's types
  // TODO: Region shape types (rect -> rectangle)
  return {
    circle: "PF1.Area.Types.circle",
    cone: "PF1.Area.Types.cone",
    rectangle: "PF1.Area.Types.rectangle",
    line: "PF1.Area.Types.line",
  };
}

/**
 * Get type or label
 *
 * @internal
 * @param {string} typeId
 * @returns {string}
 */
const getResistanceType = (typeId) =>
  pf1.registry.damageTypes.get(typeId)
  ?? pf1.registry.materials.get(typeId)
  ?? pf1.config.damageResistances[typeId]
  ?? typeId;

/**
 * Helper function for actor and item energy resistance and damage reduction feedback.
 *
 * @todo
 * - Provide more data with the return value
 *
 * @remarks
 * - Calls {@link parseAndFormatResistanceEntry} internally.
 *
 * @internal
 * @param {Array<{amount:number,types:string[]}>} res - Resistance or reduction data
 * @param {"dr" | "eres"} resistanceType Value to check resistances for.
 * @returns {string[]} - Parsed entries
 */
export function parseResistances(res, resistanceType) {
  if (!res?.length) return []; // No resistance data

  return res.map((entry) => parseAndFormatResistanceEntry(entry, resistanceType));
}

/**
 * Parse DR/ER entry
 *
 * Wrapper around {@link formatResistanceEntry} that prepares the data for formatting.
 *
 * @todo
 * - Provide more data with the return value
 *
 * @internal
 * @param {{amount:number,types:string[]}} entry - Resistance or reduction data
 * @param {"dr" | "eres"} resistanceType Value to check resistances for.
 * @returns {string} - Parsed and formatted entry
 */
export function parseAndFormatResistanceEntry(entry, resistanceType) {
  return formatResistanceEntry(
    entry.amount,
    [...entry.types].map((t) => {
      const typeInfo = getResistanceType(t);
      return typeInfo?.shortName || typeInfo?.name || typeInfo;
    }),
    resistanceType,
    entry.operator,
  );
}

/**
 * Format a resistance entry for display.
 *
 * @internal
 * @param {number} amount   - The amount of resistance or reduction.
 * @param {string[]} types  - The types of damage or energy resistance.
 * @param {string} resistanceType - The type of resistance (e.g., "dr" or "er").
 * @param {"or" | "and"} [operator="or"] - Logical operator joining multiple DR bypass types.
 * @returns {string}              - Formatted resistance entry string.
 */
export function formatResistanceEntry(amount, types, resistanceType = "dr", operator = "or") {
  const dash = "–"; // en dash
  let label = dash;

  if (types?.length) {
    const joinType = operator === "and" ? "c" : "d";
    label = pf1.utils.i18n.join(types, joinType, false);
  }

  return resistanceType === "dr" ? `${amount}/${label}` : `${label} ${amount}`;
}

/**
 * Remove empty values from an object
 *
 * @internal
 * @param {object} obj - Object to cull
 * @param {string} [_path] - Internal path tracking
 */
export function cullEmpty(obj, _path = "") {
  if (obj === null) return;
  if (obj === undefined) return;

  if (_path) _path += ".";

  if (Array.isArray(obj)) {
    for (const [index, entry] of obj.entries()) {
      cullEmpty(entry, `${_path}${index}`);
    }
    return;
  }

  if (typeof obj !== "object") return;

  for (const [key, entry] of Object.entries(obj)) {
    if (entry === undefined) {
      delete obj[key];
      continue;
    }

    cullEmpty(entry, _path + key);
  }
}

/**
 * Turn an alignment change into a string object
 *
 * @internal
 * @param {{type: "absolute", absolute: {value: typeof keyof pf1.config.alignments}} | {type: "relative", relative: {step: number; value: "e" | "g" | "c" | "l"}}} alignmentChange - Alignment change object
 * @returns {string} - Formatted alignment change string
 */
export function formatAlignmentChange(alignmentChange) {
  switch (alignmentChange.type) {
    case "absolute":
      return _loc("PF1.SetTo", {
        value: pf1.config.alignments[alignmentChange.value] || alignmentChange.value,
      });

    case "relative":
      return _loc(`PF1.Application.AlignmentChangeEditor.ShiftedBy.${alignmentChange.step}`, {
        value: _loc(`PF1.Alignments.${alignmentChange.value}`),
      });
  }
}

/**
 * Calculate decimal places
 *
 * @internal
 * @param {number} n
 * @returns {number}
 */
export function decimalPlaces(n) {
  let d = 0;
  while ((n /= 10) >= 1) d++;
  return d;
}

/**
 * Given a setting we want to return whether to skip or not the dialog based on an operator
 * (usually an Event with the `shiftKey` property).
 *
 * @internal
 * @param {string} key - The setting from where to get the current expected behavior.
 * @param {boolean} [reverse=false] - The source of truth indicating whether to invert the setting behavior.
 * @returns {boolean} Whether to skip or not the dialog.
 */
export function getSkipDialog(key, reverse = false) {
  /** @type {boolean} */
  const setting = game.settings.get(PF1CONST.SYSTEM_ID, key);
  return reverse === true ? !setting : setting;
}

/**
 * Get Unique ID within collection
 *
 * For generating an ID viable for Keep ID.
 *
 * @internal
 * @param {foundry.documents.abstract.DocumentCollection | object} collection
 * @param {string} [id] - Starting ID
 * @param {Set<string>} [ids] - Disallowed IDs
 * @param length
 * @returns {string} - Unique ID
 */
export function getUniqueId(collection, id = foundry.utils.randomID(), ids = new Set(), length) {
  // Use index for compendium collections
  if (collection instanceof foundry.documents.collections.CompendiumCollection) {
    collection = collection.index;
  }
  else if (collection instanceof Map || collection instanceof Set) {
    // Map/Collection/Set has .has()
  }
  else {
    collection = new Set(Object.keys(collection));
  }

  while (collection.has(id) || ids.has(id)) id = foundry.utils.randomID();
  return id;
}

/**
 * Assigns data to parent object with unique ID
 *
 * @internal
 * @param {object} parent - Parent object
 * @param {object} data - Value to add
 * @param {number} [length] - Key length for randomID()
 * @param {Set} [ignore] - Set of keys to ignore
 * @returns {string} - Selected ID
 */
export function addWithUniqueId(parent, data, length, ignore) {
  const newId = getUniqueId(parent, undefined, ignore, length);
  parent[newId] = data;
  return newId;
}

/**
 * Converts NaN & Infinity into localized Infinite string, returns param as is otherwise
 *
 * @internal
 * @param {number} n
 * @returns {string | number}
 */
export function toInfinity(n) {
  if (!Number.isNaN(n) && !Number.isFinite(n)) return _loc("PF1.Infinite");
  return n;
}

/**
 * Minimize Apps Utility
 *
 * Closes apps when initialized and restores them when disposed.
 *
 * @example
 * ```js
 * function yourFunc() {
 *   using _ = new pf1.utils.internal.MinimizeApps();
 *   // Your stufff
 * }
 * ```
 * @internal
 */
export class MinimizeApps {
  /** @type {WeakRef<foundry.applications.api.ApplicationV2>[]} */
  #AppV2;
  /** @type {WeakRef<foundry.appv1.api.Application>[]} */
  #AppV1;
  #animations = [];
  #disposed = false;

  constructor() {
    this.#AppV1 = Object.values(ui.windows).filter((app) => app.popOut && !app._minimized).map((app) => new WeakRef(app));
    this.#AppV2 = [...foundry.applications.instances.values()].filter(
      (app) => app.hasFrame && app.rendered && !app.minimized,
    ).map((app) => new WeakRef(app));

    for (const app of this.#AppV1) this.#animations.push(app.deref()?.minimize());
    for (const app of this.#AppV2) this.#animations.push(app.deref()?.minimize());

    this.waitClose();
  }

  /**
   * Wait for closing animations to end.
   */
  async waitClose() {
    await Promise.all(this.#animations);
    this.#animations.length = 0;
  }

  /**
   * Helper to call dispose.
   */
  dispose() {
    this[Symbol.dispose]();
  }

  /**
   * Clear internal lists to prevent restoration
   */
  cancel() {
    this.#AppV1.length = 0;
    this.#AppV1 = null;
    this.#AppV2.length = 0;
    this.#AppV2 = null;
  }

  /**
   * Automatic dispose of the contents
   */
  [Symbol.dispose]() {
    this.#animations.length = 0;

    for (const app of this.#AppV1) app.deref()?.maximize();
    for (const app of this.#AppV2) app.deref()?.maximize();

    this.#AppV1.length = 0;
    this.#AppV1 = null;
    this.#AppV2.length = 0;
    this.#AppV2 = null;

    this.#disposed = true;
  }

  get isDisposed() {
    return this.#disposed;
  }
}

/**
 * @deprecated
 * @internal
 * @param {string} hookId - old hook ID
 * @param {keyof pf1Hooks} newHookId - new hook ID
 * @param {boolean} cancelable - If true, calls Hooks.call(), otherwise Hooks.callAll()
 * @param {...any} args - Hook args
 */
export function callOldHook(hookId, newHookId, cancelable, ...args) {
  if (!Hooks.events[hookId]?.length) return;

  foundry.utils.logCompatibilityWarning(`Hook "${hookId}" is deprecated in favor of "${newHookId}`, {
    since: "PF1 v12",
    until: "PF1 v13",
    once: true,
  });

  if (cancelable)
    return Hooks.call(hookId, ...args);
  else
    Hooks.callAll(hookId, ...args);
}

/**
 * Call hook but only if it has listeners
 *
 * @internal
 * @param {keyof import("../hooks").Events} hookId
 * @param {...any} args
 */
export function callHook(hookId, ...args) {
  if (!Hooks.events[hookId]?.length) return;

  Hooks.callAll(hookId, ...args);
}

/**
 * @typedef {pf1.documents.ItemPF<pf1.models.item.SkillModel>} SkillItem
 */

/**
 * Fetch skill documents for currently configured skillset
 *
 * This function also serves as effective pre-fetch.
 *
 * @internal
 * @returns {SkillItem[]}
 */
export async function getSkillSet() {
  const { packs } = game.settings.get(PF1CONST.SYSTEM_ID, "skills");
  const systemId = game.system?.id || pf1.const.SYSTEM_ID;

  const t0 = performance.now();

  const resolvedPacks = [...packs]
    .map((p) => game.packs.get(p) ?? game.packs.get(String(p).replace(/^pf1\./, `${systemId}.`)))
    .filter(Boolean);

  /** @type {Array<SkillItem[]>} */
  let skills = await Promise.all(resolvedPacks.map((pack) => pack.getDocuments()));
  skills = skills.flat();

  const t1 = performance.now();
  const tt = t1 - t0;
  if (tt > 250) console.debug("PF1 | Fetched", skills.length, "skills in", Math.floor(tt), "ms");

  return skills;
}

/**
 * Determine if the world is new, or close enough.
 *
 * @internal
 * @returns {boolean}
 */
export function isNewWorld() {
  return game.actors.size === 0
    && game.items.size === 0
    && game.journal.size === 0
    && game.scenes.size === 0;
}
