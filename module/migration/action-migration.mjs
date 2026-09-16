import { materialChanges } from "./migration-data.mjs";

/**
 * Migrates a single action within an item.
 *
 * @param {object} actionData - The action's data, which also serves as the update data to pass on.
 * @param {object} [options] - Additional options
 * @param {pf1.documents.ItemPF} [options.item=null] - Parent item document this action is in.
 * @param {object} options.itemData - Parent item data
 * @param {boolean} [options.legacy]
 * @returns {object} The resulting action data.
 */
export function migrate(actionData, options) {
  if (actionData instanceof pf1.models.components.Action) {
    actionData = actionData.toObject();
  }

  const { itemData, item = null } = options;
  options.action = item?.actions?.get(actionData._id);

  _migrateLimitedUses(actionData, itemData, options);
  _migrateExtraAttacks(actionData, itemData, options);
  _migrateDuration(actionData, itemData, options);
  _migrateMaterials(actionData, itemData, options);
  _migrateConditionals(actionData, itemData, options);
  _migrateNotes(actionData, itemData, options);

  // Misc migrations

  // Inconsistent held option (PF1 v11)
  if (actionData.held === "normal") actionData.held = "1h";

  // Migrate unlimited to empty selection, as the two are identical in meaning
  if (actionData.uses?.self?.per === "unlimited") {
    actionData.uses.self.per = "";
  }

  // @since v10
  if (actionData.duration.value === "null") {
    actionData.duration.value = "";
  }

  // Migrated update data
  return actionData;
}

// Added with PF1 v10
function _migrateLimitedUses(action, itemData, options) {
  // Only physical items can be single use
  const model = CONFIG.Item.dataModels[itemData.type];
  const isPhysical = model?.metadata?.isPhysical ?? false;

  if (!isPhysical) {
    if (action.uses?.self?.per === "single") {
      action.uses.self.per = "charges";
      action.uses.self.maxFormula = "1";
    }
  }
}

/**
 * Added with PF1 v10
 *
 * @param {object} action
 * @param {object} itemData
 * @param {object} options
 */
function _migrateExtraAttacks(action, itemData, options) {
  if (!action.extraAttacks) return;

  if (!action.extraAttacks.type) {
    // Convert existing formulas to standard options
    if (
      action.extraAttacks.formula?.count === "min(3, ceil(@attributes.bab.total / 5) - 1)"
      && action.extraAttacks.formula?.bonus === "@formulaicAttack * -5"
    ) {
      action.extraAttacks.type = "standard";
      delete action.extraAttacks.formula.count;
      delete action.extraAttacks.formula.bonus;
      delete action.extraAttacks.formula.label;

      if (action.extraAttacks.manual?.length) {
        action.extraAttacks.type = "advanced";
      }
      else {
        delete action.extraAttacks.manual;
      }
    }
    else {
      if (action.extraAttacks.formula?.count?.length || action.extraAttacks.manual?.length) {
        action.extraAttacks.type = "custom";
      }
    }
  }
}

// Action duration
// Added with PF1 v10
function _migrateDuration(action, itemData, options) {
  action.duration ??= {};

  // Convert easy special values to actual duration info
  if (action.duration.units === "spec") {
    const value = action.duration.value || "";

    switch (value) {
      case "1 round":
      case "1 full round":
        action.duration.value = "1";
        action.duration.units = "round";
        break;
      case "1 min.":
      case "1 minute":
        action.duration.value = "1";
        action.duration.units = "minute";
        break;
      case "1 hour":
        action.duration.value = "1";
        action.duration.units = "hour";
        break;
      case "8 hours":
        action.duration.value = "8";
        action.duration.units = "hour";
        break;
      case "24 hours":
        action.duration.value = "24";
        action.duration.units = "hour";
        break;
      case "1 day":
        action.duration.value = "1";
        action.duration.units = "day";
        break;
      case "permanent":
        delete action.duration.value;
        action.duration.units = "perm";
        break;
      case "see below":
      case "see text":
        delete action.duration.value;
        action.duration.units = "seeText";
        break;
    }
  }
}

function _migrateMaterials(action, itemData, options) {
  if (!action.material) return;

  let addons = action.material.addon;
  if (addons) {
    // Since PF1 v10.5
    if (addons.some((ma) => !!materialChanges[ma])) {
      action.material.addon = action.material.addon.map((ma) => materialChanges[ma] || ma);
      addons = action.material.addon; // Ensure following code gets updated addons
    }

    // Convert Throneglass into non-addon material
    // Since PF1 v10.3
    const tg = "throneglass";
    if (addons.includes(tg)) {
      action.material.addon = action.material.addon.filter((ma) => ma !== tg);
      action.material.normal ??= {};
      action.material.normal.value ||= tg;
    }
  }

  // Since PF1 v10.5
  const newMat = materialChanges[action.material.normal?.value];
  if (newMat) {
    action.material.normal ??= {};
    action.material.normal.value = newMat;
  }
}

/**
 *
 * @param {pf1.models.components.ActionData} action
 * @param {object} itemData
 * @param {object} options
 */
function _migrateConditionals(action, itemData, options) {
  if (foundry.utils.isEmpty(action.conditionals)) return;

  for (const [condId, cond] of Object.entries(action.conditionals)) {
    cond._id = condId;

    if (!cond.modifiers) continue;
    for (const [modId, mod] of Object.entries(cond.modifiers)) {
      mod._id = modId;
      _migrateConditionalModifier(mod);
    }
  }
}

function _migrateConditionalModifier(mod) {
  if (mod.subtTarget?.length) {
    // Convert subtarget
    const reResult = /^attack\.(?<iter>\d+)/.exec(mod.subTarget);
    if (reResult) mod.subTarget = `attack_${reResult.groups.iter}`;
  }

  if (mod.target) {
    // Move effect.dc and effect.cl to dc and cl
    if (mod.target === "effect") {
      if (["dc", "cl"].includes(mod.subTarget)) {
        mod.target = mod.subTarget;
        delete mod.subTarget;
      }
    }

    // Remove redundant subtarget
    if (["cl", "dc"].includes(mod.target)) delete mod.subTarget;
    // Move misc.charges to charges
    if (mod.target === "misc") {
      if (mod.subTarget === "charges") {
        mod.target = mod.subTarget;
        delete mod.subTarget;
      }
    }
  }
}

/**
 * Migrate action notes
 *
 * @param {pf1.models.components.ActionData} action
 * @param {object} itemData
 * @param {object} [options]
 * @param {boolean} [options.legacy]
 * @since PF1 vNEXT
 */
function _migrateNotes(action, itemData, { legacy = false } = {}) {
  if (!action.notes) return;
  if (!legacy) return;

  for (const notes of Object.values(action.notes)) {
    if (!notes?.length) continue;

    for (const [i, note] of notes.entries()) {
      if (note.includes("@skill.")) {
        const newText = pf1.utils.compat.replaceSkillPaths(note);
        if (newText !== note) {
          notes[i] = newText;
        }
      }
    }
  }
}
