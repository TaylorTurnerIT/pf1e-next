/**
 * PC/NPC Settings Application
 *
 * @hideconstructor
 */
export class CharacterSettingsPF extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.DocumentSheetV2) {
  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    id: "character-settings-{id}",
    classes: ["pf1", "character-settings"],
    window: {
      icon: "fa-solid fa-gears",
      minimizable: false,
      resizable: true,
    },
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    position: {
      width: 640,
      height: "auto",
    },
    actions: {
      pointBuy: this._onPointBuyCalculator,
      manageSpellcasting: this._onManageSpellcasting,
      initSkills: this.#onInitSkills,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get title() {
    return [this.document.name, _loc("PF1.Settings")].join(" – ");
  }

  /**
   * Override to remove copyUuid and import options
   *
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    return buttons.filter((b) => !["copyUuid", "importDocument"].includes(b.action));
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      template: "systems/pf1-next/templates/actors/character-settings.hbs",
    },
  };

  /**
   * @type {pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>}
   */
  get actor() {
    return this.document;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.system = this.actor.system;
    context.source = this.actor.system._source;
    context.fields = this.actor.system.schema.fields;

    context.config = pf1.config;

    return context;
  }

  /**
   * @this {CharacterSettingsPF}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static async _onPointBuyCalculator(event, target) {
    event.preventDefault();

    const app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.PointBuyCalculator)
      ?? new pf1.applications.PointBuyCalculator({ document: this.actor });

    app.render({ force: true, focus: true });
  }

  /**
   * @this {CharacterSettingsPF}
   * @param {Event} event
   * @param {HTMLElement} target
   */
  static _onManageSpellcasting(event, target) {
    event.preventDefault();

    const app = Object.values(this.actor.apps).find((app) => app instanceof pf1.applications.SpellcastingManager)
      ?? new pf1.applications.SpellcastingManager({ document: this.actor });

    app.render(true);
  }

  /**
   * Initialize default skill set
   *
   * @private
   * @this {BaseCharacterSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async #onInitSkills(event, target) {
    event.preventDefault();

    target.disabled = true;

    if (!this.isEditable) throw new Error("Actor is not editable!");

    const operations = [];

    if (this.actor.itemTypes.skill.length > 0) {
      // TODO: Recognize differences and offer a dialog to choose what to take?

      const content = document.createElement("div");
      content.innerHTML = _loc("PF1.Skill.Defaults.Reset.Confirm");

      const confirm = await foundry.applications.api.DialogV2.confirm({
        id: "reset-skills-{id}",
        classes: ["pf1", "reset-skills"],
        window: {
          title: "PF1.Skill.Defaults.Reset.Title",
          icon: "fa-solid fa-arrows-rotate",
        },
        content,
        modal: true,
      });

      // Cancelled
      if (confirm !== true) {
        target.disabled = false;
        return;
      }

      operations.push({
        action: "delete",
        ids: this.actor.itemTypes.skill.map((i) => i.id),
        documentName: "Item",
        parent: this.actor,
      });
    }

    const skills = await pf1.utils.internal.getSkillSet();

    const importOptions = { clearOwnership: true, clearSort: true, clearFolder: true };
    operations.push({
      action: "create",
      data: skills.map(
        (skl) => skl.inCompendium
          ? game.items.fromCompendium(skl, importOptions)
          : skl.clone({}, { addSource: true }).toObject(),
      ),
      documentName: "Item",
      parent: this.actor,
    });

    return foundry.documents.modifyBatch(operations);
  }

  /**
   * @internal
   */
  get isFragile() {
    return !foundry.utils.isEmpty(this.actor.system._pending);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  get isEditable() {
    return !this.isFragile && super.isEditable;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onPosition(position) {
    super._onPosition(position);

    // For automatic height always
    this.element.style.height = "auto";
  }
}
