import { ItemSheetPF } from "./item-sheet.mjs";

/**
 * Abstract class for items with actions and related functionality.
 *
 * @hideconstructor
 */
export class ActionItemSheetPF extends ItemSheetPF {
  static DEFAULT_OPTIONS = {
    actions: {
      use: this._onUse,

      // Actions
      createAction: this._onCreateAction,
      editAction: this._onEditAction,
      duplicateAction: this._onDuplicateAction,
      deleteAction: this._onDeleteAction,
      actionClick: { handler: this._onActionClick, buttons: [0, 2] },

      // Effect & Footnotes
      addCardNote: this._onCreateCardNote,
      deleteCardNote: this._onDeleteCardNote,
    },
  };

  /**
   * @override
   * @hidden
   */
  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);

    switch (group) {
      case "links":
        // Add charges tab if allowed
        if ("uses" in this.item.system.schema.fields && "per" in this.item.system.schema.fields.uses.fields) {
          // Not inheriting charges and is valid item type for sharing
          if (!this.item.links.charges && pf1.const.chargeSharingItems.has(this.item.type)) {
            config.initial = "charges";
            // As second tab
            config.tabs.splice(1, 0, { id: "charges", label: "PF1.Links.charges.Label" });
          }
        }
        break;
    }

    return config;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const item = this.item;

    /** @type {pf1.models.item.abstract.ActionItemModel} */
    const system = item.system;

    const isWeapon = item.type === "weapon";
    const isAttack = item.type === "attack";
    const isWeaponLike = isAttack && item.subType === "weapon";

    // Prepare weapon specific stuff
    if (isWeapon || isWeaponLike) {
      const category = isWeapon ? system.subType : system.weapon.category;
      const wsubtype = isWeapon ? system.weaponSubtype : system.weapon.type;

      switch (category) {
        case "siege":
          context.isRanged = ["direct", "indirect"].includes(wsubtype);
          break;
        case "heavy":
        case "firearm":
          context.isRanged = true;
          break;
        default:
          context.isRanged = wsubtype === "ranged" || system.properties?.thr === true;
          break;
      }
    }

    if (isWeapon || isWeaponLike) {
      context.weaponCategories = { types: {}, subTypes: {} };
      for (const [k, v] of Object.entries(pf1.config.weaponTypes)) {
        context.weaponCategories.types[k] = v._label;
      }
      let type;
      if (isWeapon) type = system.subType;
      else if (isWeaponLike) type = system.weapon?.category;

      if (type in pf1.config.weaponTypes) {
        for (const [k, v] of Object.entries(pf1.config.weaponTypes[type])) {
          // Add static targets
          if (!k.startsWith("_")) context.weaponCategories.subTypes[k] = v;
        }
      }
    }

    if (isAttack) context.isNaturalAttack = item.subType === "natural";

    // Prepare ammunition
    context.canUseAmmo = !context.isNaturalAttack && item.type !== "spell";
    if (context.canUseAmmo && item.system.ammo?.type) {
      context.defaultAmmo = item.defaultAmmo;
      if (context.defaultAmmo) {
        context.invalidDefaultAmmo = context.defaultAmmo.system.subType !== item.system.ammo.type;
      }
    }

    context.choices.notes = {
      footer: game.i18n.localize("PF1.CardNotes.footer.one"),
      effect: game.i18n.localize("PF1.CardNotes.effect.one"),
    };

    return context;
  }

  /** @inheritDoc */
  _addSidebarFields(context) {
    super._addSidebarFields(context);

    const item = this.item;
    /** @type {pf1.models.item.abstract.PhysicalItemModel | pf1.models.item.AttackModel} */
    const system = item.system;
    const isPhysical = item.isPhysical;

    if (isPhysical || item.system.isQuasiPhysical) {
      // Add broken flag
      if ("broken" in item.system.schema.fields) {
        context.sidebarFields.push({
          sort: 12_000,
          isBoolean: true,
          name: "system.broken",
          label: game.i18n.localize("PF1.Broken"),
          value: system.broken,
          disabled: context.isNaturalAttack,
        });
      }

      // Add masterwork flag
      if ("masterwork" in item.system.schema.fields) {
        context.sidebarFields.push({
          sort: 15_000,
          isBoolean: true,
          name: "system.masterwork",
          label: game.i18n.localize("PF1.Masterwork"),
          value: system.masterwork,
          disabled: context.isNaturalAttack === true,
        });
      }
    }
  }

  /**
   * Prepare alignment data
   *
   * @returns {Record<string, object>}
   */
  _prepareAlignments() {
    const alignments = this.item.system.alignments ?? {};

    const choices = {};

    for (const type of Object.keys(pf1.config.damageResistances)) {
      choices[type] = {
        id: type,
        label: pf1.config.damageResistances[type],
        value: alignments[type] ?? false,
      };
    }

    return choices;
  }

  /**
   * Use Item
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onUse(event, target) {
    const options = { event };
    if (event.shiftKey) options.skipDialog = true;
    return this.item.use(options);
  }

  /**
   * Get Unique Action Name
   *
   * @internal
   * @param {string} base
   * @returns {string}
   */
  _getUniqueActionName(base) {
    base = base.replace(/\s*\(\d+\)$/, ""); // Strip existing number

    let name = base;
    const names = new Set(this.item.actions?.map((act) => act.name) ?? []);
    if (names.size === 0) return base;

    let iter = 1;
    // Find unique name
    while (names.has(name)) name = `${base} (${iter++})`;

    return name;
  }

  /**
   * Create Action
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onCreateAction(event, target) {
    event.preventDefault();

    const baseName = ["weapon", "attack"].includes(this.item.type)
      ? game.i18n.localize("PF1.Attack.one")
      : game.i18n.localize("PF1.Use.Verb");

    const newActionData = {
      name: this._getUniqueActionName(baseName),
    };

    const newActions = await pf1.models.components.Action.create(newActionData, { parent: this.item });
    for (const action of newActions) action.sheet.render(true);
  }

  /**
   * Edit Action
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditAction(event, target) {
    event.preventDefault();

    const li = target.closest(".item[data-action-id]");
    if (!this.element.contains(li)) return;

    this.item.actions.get(li.dataset.actionId).sheet.render(true);
  }

  /**
   * Duplicate Action
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDuplicateAction(event, target) {
    const actionId = target.closest(".item[data-action-id]")?.dataset.actionId;

    const action = this.item.actions.get(actionId).toObject();
    action.name = this._getUniqueActionName(action.name);
    delete action._id;

    const [change] = await pf1.models.components.Action.create(action, { parent: this.item });

    change.sheet.render(true);
  }

  /**
   * Delete Action
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteAction(event, target) {
    const actionId = target.closest(".item[data-action-id]").dataset.actionId;
    const action = this.item.actions.get(actionId);

    const effectiveSkipDialog = pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: {
            title: game.i18n.format("PF1.Delete.Action.Title", { name: action.name }),
            icon: "fa-solid fa-trash",
          },
          classes: ["pf1", "delete-prompt", "delete-action"],
          content: `<p>${game.i18n.format("PF1.Delete.Action.Confirm", { name: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (!confirmed) return;

    action.delete();
  }

  /**
   * Handle ambiguous clicks on actions
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event - The click event on the item
   * @param {HTMLElementEventMap} target
   */
  static async _onActionClick(event, target) {
    // Right click, edit
    if (event.button === 2) {
      this.constructor._onEditAction.call(this, event, target);
    }
    // Left click, expand
    else {
      this.constructor._onActionSummary.call(this, event, target);
    }
  }

  /**
   * Toggle inline display of an item's summary/description by expanding or hiding info div
   *
   * @private
   * @this {ActionItemSheetPF}
   * @param {PointerEvent} event - The click event on the item
   * @param {HTMLElementEventMap} target
   */
  static async _onActionSummary(event, target) {
    event.preventDefault();

    const li = event.target.closest(".item[data-action-id]");
    // Check whether pseudo-item belongs to another collection
    const action = this.item.actions.get(li.dataset.actionId);

    const rollData = action.getRollData();

    // For actions (embedded into a parent item), show only the action's summary instead of a complete one
    const { actionDescription, properties } = await action.item.system.getChatData({
      chatcard: false,
      rollData,
      actionId: action.id,
    });

    // Toggle summary
    if (li.classList.contains("expanded")) {
      const summary = li.querySelector(".action-summary");
      pf1.utils.dom.slideUp(summary, { remove: true });
    } else {
      const templateData = {
        description: actionDescription,
        properties,
      };
      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/items/parts/item-action-summary.hbs",
        templateData
      );

      const div = document.createElement("div");
      div.innerHTML = await CONFIG.ux.TextEditor.enrichHTML(content, {
        rollData,
        secrets: this.item.isOwner,
        evaluate: false,
      });

      const summary = div.firstElementChild;
      pf1.utils.dom.slideDown(summary, { parent: li });
    }
    li.classList.toggle("expanded");
  }

  /** @inheritDoc */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    // Validate max uses formula and set current uses to maximum if null
    if (
      formData.system.uses?.maxFormula &&
      formData.system.uses?.maxFormula !== (this.item.system.uses?.maxFormula || "")
    ) {
      try {
        const roll = new pf1.dice.RollPF(formData.system.uses.maxFormula, this.item.getRollData()).evaluateSync();
        formData.system.uses.value ??= roll.total;
      } catch (err) {
        console.error("Max charges formula is invalid:", formData.system.uses?.maxFormula, "\n", err);
      }
    }

    return formData;
  }
}
