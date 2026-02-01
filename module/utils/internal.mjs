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
export const adjustNumberByStringCommand = (initialValue, cmdStr, maxValue, clearValue) => {
  let result = initialValue;
  const re = cmdStr.match(/(?<abs>=)?(?<op>[+-]+)?(?<value>\d+)/);
  if (re) {
    const { op: operator, abs, value: rawValue } = re.groups;
    const isAbsolute = abs === "=" || ["--", "++"].includes(operator) || (!abs && !operator);
    const isNegative = ["-", "--"].includes(operator);
    let value = parseInt(rawValue);
    if (isNegative) value = -value;
    result = isAbsolute ? value : initialValue + value;
  } else if (cmdStr === "" && clearValue !== undefined) {
    result = clearValue;
  } else {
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
 * @param {object} data - Buff target or category data
 * @param {object} options - Additional options
 * @param {Actor} [options.actor] - Actor to test
 * @param {Item} [options.item] - Item to test
 * @returns {{actor:boolean,item:boolean,valid:boolean}} - Validity statement
 */
export function isValidChangeTarget(data, { actor, item } = {}) {
  const { filters } = data;
  if (!filters) return { actor: true, item: true, valid: true };

  let ar = true;
  if (filters.actor && actor) {
    const { include, exclude, fn } = filters.actor;
    if (exclude && exclude.includes(actor.type)) ar = false;
    else if (include && !include.includes(actor.type)) ar = false;
    else if (typeof fn === "function") ar = fn(data, { actor, item });
  }

  let ir = true;
  if (filters.item && item) {
    const { include, exclude, fn } = filters.item;
    if (exclude && exclude.includes(item.type)) ir = false;
    else if (include && !include.includes(item.type)) ir = false;
    else if (typeof fn === "function") ir = fn(data, { actor, item });
  }

  return {
    actor: actor ? ar : undefined,
    item: item ? ir : undefined,
    valid: ar && ir,
  };
}

/** @import { BuffTargetItem } from "./internal"; */
/**
 * Assembles an array of all possible buff targets.
 *
 * @internal
 * @param {"buffs"|"contextNotes"} type - Type of targets to fetch
 * @param {object} context - Additional context
 * @param {Actor} [context.actor] - Actor for which to specifically get buff targets.
 * @param {Item} [context.item] - Item on which this change is on.
 * @returns {Record<string, BuffTargetItem>} The resulting array of buff targets.
 */
export function getBuffTargets(type, { actor, item } = {}) {
  const buffTargets = foundry.utils.deepClone(
    {
      buffs: pf1.config.buffTargets,
      contextNotes: pf1.config.contextNoteTargets,
    }[type]
  );

  // Append individual skills to buff targets
  const allowSkills = isValidChangeTarget(pf1.config.buffTargetCategories.skills, { actor, item }).valid;

  if (actor) {
    const skillTargets = actor._skillTargets;
    for (const s of skillTargets) {
      const skillId = s.split(".").slice(1).join(".");
      if (skillId.startsWith("~")) continue; // Skip secondary targets that affect only the parent skill
      const skill = actor.getSkillInfo(skillId);
      buffTargets[s] = { label: skill.fullName, category: "skill", valid: allowSkills };
    }
  } else {
    for (const [key, { label }] of Object.entries(pf1.config.skills)) {
      buffTargets[`skill.${key}`] = { label, category: "skill", valid: allowSkills };
    }
  }

  // Append spell targets
  const allowSpells = isValidChangeTarget(pf1.config.buffTargetCategories.spell, { actor, item }).valid;

  // BUG: This is no longer valid
  const books = actor?.system.spells ?? {
    primary: { label: game.i18n.localize("PF1.SpellBookPrimary") },
    secondary: { label: game.i18n.localize("PF1.SpellBookSecondary") },
    tertiary: { label: game.i18n.localize("PF1.SpellBookTertiary") },
    spelllike: { label: game.i18n.localize("PF1.SpellBookSpelllike") },
  };

  // Get actor specific spell targets
  const spellTargets = actor?._spellbookTargets ?? [];

  // Add spell school DCs and CLs
  for (const schoolId of Object.keys(pf1.config.spellSchools)) {
    spellTargets.push(`dc.school.${schoolId}`, `cl.school.${schoolId}`);
  }

  for (const s of spellTargets) {
    const re = /^(?<key>\w+)(?:\.(?<category>\w+))?\.(?<subKey>\w+)$/.exec(s);
    if (!re) continue;
    const { key, category, subKey } = re.groups;

    let subLabel;
    if (category === "school") subLabel = pf1.config.spellSchools[subKey];
    else subLabel = books[subKey]?.label || subKey;

    const fullKey = category ? `${key}.${category}` : key;
    const mainLabel = game.i18n.localize(
      {
        "dc.school": "PF1.DC",
        concn: "PF1.Concentration.Label",
        "cl.book": "PF1.CasterLevel",
        "cl.school": "PF1.CasterLevelAbbr",
      }[fullKey]
    );

    buffTargets[s] = {
      label: `${mainLabel} (${subLabel})`,
      category: "spell",
      valid: allowSpells,
      untyped: key !== "concn",
    };
  }

  // Append Combat Maneuver targets
  const allowCMB = isValidChangeTarget(pf1.config.buffTargetCategories.combatManeuver, { actor, item }).valid;
  for (const [key, label] of Object.entries(pf1.registry.actions.maneuver.getLabels())) {
    buffTargets[`cmb.${key}`] = { label, category: "combatManeuver", valid: allowCMB };
  }

  return buffTargets;
}

/**
 * Assembles an array of buff targets and their categories, ready to be inserted into {@link pf1.applications.CategorizedItemPicker}.
 *
 * @internal
 * @param {"buffs"|"contextNotes"} type - Type of targets to retrieve
 * @param {object} context - Additional context
 * @param {Actor} [context.actor] - Actor for which to specifically get buff targets.
 * @param {Item} [context.item] - Item on which this change is on.
 * @returns {CategorizedItemCategory[]}
 */
export function getBuffTargetDictionary(type = "buffs", { actor, item } = {}) {
  const buffTargets = getBuffTargets(type, { actor, item });

  // Assemble initial categories and items
  const targetCategories = foundry.utils.deepClone(
    {
      buffs: pf1.config.buffTargetCategories,
      contextNotes: pf1.config.contextNoteCategories,
    }[type]
  );

  const categoryMap = {};

  for (const [key, { label, category, icon, ...options }] of Object.entries(buffTargets)) {
    if (key.startsWith("~")) continue;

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
    } else {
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
  } else {
    units = "ft";
    scaling = 5;
  }

  game.system.grid.units = units;
  game.system.grid.distance = scaling;
  CONFIG.MeasuredTemplate.defaults.width = scaling;
}

/**
 * Turns dictionaries with numbered keys into arrays and merges old data in.
 *
 * @internal
 * @param {object} sourceObj The source object which contains the full array in the same path as targetObj.
 * @param {object} targetObj The target object to alter. The array doesn't have to be immediately in this object.
 * @param {string} keepPath A path to the array to keep, separated with dots. e.g. "system.damageParts".
 */
export function keepUpdateArray(sourceObj, targetObj, keepPath) {
  const newValue = foundry.utils.getProperty(targetObj, keepPath);
  if (newValue === undefined) return;
  if (Array.isArray(newValue)) return;

  const newArray = foundry.utils.getProperty(sourceObj, keepPath) || [];

  for (const [key, value] of Object.entries(newValue)) {
    if (foundry.utils.getType(value) === "Object") {
      newArray[key] = foundry.utils.mergeObject(newArray[key], value);
    } else {
      newArray[key] = value;
    }
  }

  foundry.utils.setProperty(targetObj, keepPath, newArray);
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
 * @param {Actor} [parent] - Parent actor
 * @returns {object|Item}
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
 * @param {string} uuid - UUID
 * @param {Actor|Item} [parent] - Parent document
 * @returns {string} - Long for UUID
 */
export function uniformUuid(uuid, parent) {
  return foundry.utils.parseUuid(uuid, { relative: parent }).uuid;
}

/**
 * Returns whether the user's settings and key presses signal that dialogs should be skipped.
 *
 * @deprecated
 * @returns {boolean} - True if prompt should be skipped
 */
export const getSkipActionPrompt = () => {
  return (
    (game.settings.get("pf1", "skipActionDialogs") && !pf1.skipConfirmPrompt) ||
    (!game.settings.get("pf1", "skipActionDialogs") && pf1.skipConfirmPrompt)
  );
};

/**
 * Return map of template ID to label.
 *
 * @internal
 * @returns {Record<string,string>}
 */
export function getTemplateTypes() {
  return Object.fromEntries(
    Object.values(CONST.MEASURED_TEMPLATE_TYPES).map((id) => [id, game.i18n.localize(`TEMPLATE.TYPES.${id}`)])
  );
}

// Get type or label
const getResistanceType = (typeId) =>
  pf1.registry.damageTypes.get(typeId) ??
  pf1.registry.materials.get(typeId) ??
  pf1.config.damageResistances[typeId] ??
  typeId;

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
 * @param {"dr"|"eres"} resistanceType Value to check resistances for.
 * @returns {string[]} - Parsed entries
 */
export function parseResistances(res, resistanceType) {
  if (!res?.length) return []; // No resistance data

  return res.map((entry) => parseAndFormatResistanceEntry(entry, resistanceType));
}

/**
 * Parse DR/ER entry
 *
 * Wrapper around {@link formatResistanceEntry} that prepares te data for formatting.
 *
 * @todo
 * - Provide more data with the return value
 *
 * @internal
 * @param {{amount:number,types:string[]}} entry - Resistance or reduction data
 * @param {"dr"|"eres"} resistanceType Value to check resistances for.
 * @returns {string} - Parsed and formatted entry
 */
export function parseAndFormatResistanceEntry(entry, resistanceType) {
  return formatResistanceEntry(
    {
      amount: entry.amount,
      types: entry.types?.map((t) => {
        const typeInfo = getResistanceType(t);
        return typeInfo.shortName || typeInfo.name || typeInfo;
      }),
    },
    resistanceType
  );
}

/**
 * Format a resistance entry for display.
 *
 * @param {object} entry          - The amount of resistance or reduction.
 * @param {number} entry.amount   - The amount of resistance or reduction.
 * @param {string[]} entry.types  - The types of damage or energy resistance.
 * @param {string} resistanceType - The type of resistance (e.g., "dr" or "er").
 * @returns {string}              - Formatted resistance entry string.
 */
export function formatResistanceEntry(entry, resistanceType = "dr") {
  const dash = "–"; // en dash
  let label = dash;

  if (entry.types?.length) {
    label = pf1.utils.i18n.join(entry.types, "d", false);
  }

  return resistanceType === "dr" ? `${entry.amount}/${label}` : `${label} ${entry.amount}`;
}

/**
 * Remove empty values from an object
 *
 * @internal
 * @param {object} obj - Object to cull
 * @param {object} [options] - Additional options
 * @param {string} [_path] - Internal path tracking
 */
export function cullEmpty(obj, _path = "") {
  if (obj === null) return;
  if (obj === undefined) return;

  if (_path) _path += ".";

  if (Array.isArray(obj)) {
    for (const [index, entry] of obj.entries()) {
      cullEmpty(entry, _path + `${index}`);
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
 * @param {{type: "absolute", absolute: {value: typeof keyof pf1.config.alignments}} | {type: "relative", relative: {step: number; value: "e" | "g" | "c" | "l"}}} alignmentChange - Alignment change object
 * @returns {string} - Formatted alignment change string
 */
export function formatAlignmentChange(alignmentChange) {
  switch (alignmentChange.type) {
    case "absolute":
      return game.i18n.format("PF1.SetTo", {
        value: pf1.config.alignments[alignmentChange.value] || alignmentChange.value,
      });

    case "relative":
      return game.i18n.format(`PF1.Application.AlignmentChangeEditor.ShiftedBy.${alignmentChange.step}`, {
        value: game.i18n.localize(`PF1.Alignments.${alignmentChange.value}`),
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
  // biome-ignore lint/suspicious/noAssignInExpressions: much more complex without
  while ((n /= 10) >= 1) d++;
  return d;
}
