import { materialChanges } from "./migration-data.mjs";

/**
 * Migrates a single action within an item.
 *
 * @param {object} actionData - The action's data, which also serves as the update data to pass on.
 * @param {object} [context] - Additional options
 * @param {pf1.documents.ItemPF} [context.item=null] - Parent item document this action is in.
 * @param {object} context.itemData - Parent item data
 * @param {boolean} [context.legacy]
 * @returns {object} The resulting action data.
 */
export function migrate(actionData, context = {}) {
  if (actionData instanceof pf1.models.components.Action) {
    actionData = actionData.toObject();
  }

  const updateData = {};

  const { item = null } = context;
  context.action ??= item?.actions.get(actionData._id);

  _migrateLimitedUses(actionData, updateData, context);
  _migrateExtraAttacks(actionData, updateData, context);
  _migrateDuration(actionData, updateData, context);
  _migrateMaterials(actionData, updateData, context);
  _migrateConditionals(actionData, updateData, context);
  _migrateNotes(actionData, updateData, context);

  // Misc migrations

  // Inconsistent held option (PF1 v11)
  if (actionData.held === "normal") updateData.held = "1h";

  // Migrate unlimited to empty selection, as the two are identical in meaning
  if (actionData.uses?.self?.per === "unlimited") {
    foundry.utils.setProperty(updateData, "uses.self.per", _del);
  }

  // @since v10
  if (actionData.duration.value === "null") {
    foundry.utils.setProperty(updateData, "duration.value", _del);
  }

  return updateData;
}

// Added with PF1 v10
function _migrateLimitedUses(action, updateData, options) {
  // Only physical items can be single use
  const model = CONFIG.Item.dataModels[options.itemData.type];
  const isPhysical = model?.metadata?.isPhysical ?? false;

  if (!isPhysical) {
    if (action.uses?.self?.per === "single") {
      foundry.utils.setProperty(updateData, "uses.self.per", "charges");
      foundry.utils.setProperty(updateData, "uses.self.maxFormula", "1");
    }
  }
}

/**
 * Added with PF1 v10
 *
 * @param {object} action
 * @param {object} itemData
 * @param updateData
 * @param {object} options
 */
function _migrateExtraAttacks(action, updateData, options) {
  if (!action.extraAttacks) return;

  if (!action.extraAttacks.type) {
    // Convert existing formulas to standard options
    if (
      action.extraAttacks.formula?.count === "min(3, ceil(@attributes.bab.total / 5) - 1)"
      && action.extraAttacks.formula?.bonus === "@formulaicAttack * -5"
    ) {
      foundry.utils.mergeObject(updateData, {
        extraAttacks: {
          type: "standard",
          formula: {
            count: _del,
            bonus: _del,
            label: _del,
          },
        },
      });

      if (action.extraAttacks.manual?.length) {
        foundry.utils.setProperty(updateData, "extraAttacks.type", "advanced");
      }
      else {
        foundry.utils.setProperty(updateData, "extraAttacks.manual", _del);
      }
    }
    else {
      if (action.extraAttacks.formula?.count?.length || action.extraAttacks.manual?.length) {
        foundry.utils.setProperty(updateData, "extraAttacks.type", "custom");
      }
    }
  }
}

// Action duration
// Added with PF1 v10
function _migrateDuration(action, updateData, options) {
  action.duration ??= {};

  // Convert easy special values to actual duration info
  if (action.duration.units === "spec") {
    const value = action.duration.value || "";

    let _value, _unit;

    switch (value) {
      case "1 round":
      case "1 full round":
        _value = "1";
        _unit = "round";
        break;
      case "1 min.":
      case "1 minute":
        _value = "1";
        _unit = "minute";
        break;
      case "1 hour":
        _value = "1";
        _unit = "hour";
        break;
      case "8 hours":
        _value = "8";
        _unit = "hour";
        break;
      case "24 hours":
        _value = "24";
        _unit = "hour";
        break;
      case "1 day":
        _value = "1";
        _unit = "day";
        break;
      case "permanent":
        _value = _del;
        _unit = "perm";
        break;
      case "see below":
      case "see text":
        _value = _del;
        _unit = "seeText";
        break;
    }

    if (_value) foundry.utils.setProperty(updateData, "duration.value", _value);
    if (_unit) foundry.utils.setProperty(updateData, "duration.units", _unit);
  }
}

function _migrateMaterials(action, updateData, options) {
  if (!action.material) return;

  let addons = action.material.addon;
  let material = action.material?.normal?.value;

  if (addons) {
    // Since PF1 v10.5
    if (addons.some((ma) => !!materialChanges[ma])) {
      addons = action.material.addon.map((ma) => materialChanges[ma] || ma);
      foundry.utils.setProperty(updateData, "material.addon", addons);
    }

    // Convert Throneglass into non-addon material
    // Since PF1 v10.3
    const tg = "throneglass";
    if (addons.includes(tg)) {
      addons = addons.filter((ma) => ma !== tg);
      foundry.utils.setProperty(updateData, "material.addon", addons);
      if (!action.material?.normal?.value) {
        foundry.utils.setProperty(updateData, "material.normal.value", tg);
        material = tg;
      }
    }
  }

  // Since PF1 v10.5
  const newMat = materialChanges[material];
  if (newMat) foundry.utils.setProperty(updateData, "material.normal.value", newMat);
}

/**
 *
 * @param {pf1.models.components.ActionData} action
 * @param {object} itemData
 * @param {object} updateData
 * @param {object} options
 */
function _migrateConditionals(action, updateData, options) {
  if (foundry.utils.isEmpty(action.conditionals)) return;

  for (const [condId, cond] of Object.entries(action.conditionals)) {
    if (cond._id !== condId) {
      foundry.utils.setProperty(updateData, `conditionals.${condId}._id`, condId);
    }

    if (!cond.modifiers) continue;

    for (const [modId, mod] of Object.entries(cond.modifiers)) {
      if (modId !== mod._id) {
        foundry.utils.setProperty(updateData, `conditionals.${condId}.modifiers.${modId}._id`, modId);
      }

      const modUpdate = _migrateConditionalModifier(mod);
      if (modUpdate) {
        foundry.utils.mergeObject(updateData, {
          [`conditionals.${condId}.modifiers.${modId}`]: modUpdate,
        });
      }
    }
  }
}

function _migrateConditionalModifier(mod) {
  const modUpdate = {};

  if (mod.subTarget?.length) {
    // Convert subtarget
    const reResult = /^attack\.(?<iter>\d+)/.exec(mod.subTarget);
    if (reResult) {
      modUpdate.subTarget = `attack_${reResult.groups.iter}`;
    }
  }

  if (mod.target) {
    // Move effect.dc and effect.cl to dc and cl
    if (mod.target === "effect") {
      if (["dc", "cl"].includes(mod.subTarget)) {
        modUpdate.target = mod.subTarget;
        modUpdate.subTarget = _del;
      }
    }

    // Remove redundant subtarget without mutating the source modifier object
    if (["cl", "dc"].includes(mod.target) && mod.subTarget !== undefined) {
      modUpdate.subTarget = _del;
    }
    // Move misc.charges to charges
    if (mod.target === "misc") {
      if (mod.subTarget === "charges") {
        modUpdate.target = mod.subTarget;
        modUpdate.subTarget = _del;
      }
    }
  }

  if (foundry.utils.isEmpty(modUpdate)) return null;
  return modUpdate;
}

/**
 * Migrate action notes
 *
 * @param {pf1.models.components.ActionData} action
 * @param {object} updateData
 * @param {object} [options]
 * @param {object} options.itemData
 * @param {boolean} [options.legacy]
 * @since PF1 v12
 */
function _migrateNotes(action, updateData, { legacy = false } = {}) {
  if (!action.notes) return;
  if (!legacy) return;

  for (const [key, notes] of Object.entries(action.notes)) {
    if (!notes?.length) continue;

    const newNotes = [];
    let updated = false;

    for (const [i, note] of notes.entries()) {
      if (note.includes("@skill.")) {
        const newText = pf1.utils.compat.replaceSkillPaths(note);
        if (newText !== note) {
          newNotes.push(newText);
          updated = true;
          continue;
        }
      }

      newNotes.push(note);
    }

    if (updated) {
      foundry.utils.setProperty(updateData, `notes.${key}`, newNotes);
    }
  }
}
