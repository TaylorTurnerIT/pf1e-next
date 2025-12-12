const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class AlignmentChangeEditor extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1-v2", "alignment-change-editor", "standard-form"],
    form: {
      handler: this._onSubmit,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    actions: {
      switchType: this._onSwitchType,
    },
    window: {
      minimizable: true,
      resizable: true,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/alignment-change-editor.hbs",
    },
  };

  constructor(options) {
    super(options);
    this.alignmentChange = this.item.system.toObject().alignmentChange || { type: "none" };
  }

  /* -------------------------------------------- */

  /**
   * @type {ActorPF}
   */
  get actor() {
    return this.item.actor;
  }

  /* -------------------------------------------- */

  /**
   * @type {ItemPF}
   */
  get item() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @type {string}
   */
  get title() {
    let title = game.i18n.localize("PF1.Application.AlignmentChangeEditor.Title");
    title += ": " + this.item.name;
    if (this.actor) title += " – " + this.actor.name;
    return title;
  }

  /* -------------------------------------------- */

  /** @override */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }

  /* -------------------------------------------- */

  /**
   * Handle type switching
   *
   * @param {Event} event - The triggering event
   * @private
   */
  static _onSwitchType(event) {
    const { value: type } = event.target;

    switch (type) {
      case "absolute":
        this.alignmentChange = {
          type,
          value: "tn",
        };
        break;

      case "relative":
        this.alignmentChange = {
          type,
          value: "e",
          step: 1,
        };
        break;

      default:
        this.alignmentChange = {
          type,
        };
        break;
    }

    this.render({ parts: ["form"] });
  }

  /* -------------------------------------------- */

  /**
   * @param {Event} _event - Triggering event
   * @param {Element} _form - Form element
   * @param {FormDataExtended} _formData - Form data
   */
  static _onSubmit(_event, _form, _formData) {
    this.item.update({
      "system.alignmentChange": this.alignmentChange.type === "none" ? null : this.alignmentChange,
    });
  }

  /* -------------------------------------------- */

  /**
   * Update internal data snapshot on form change
   *
   * @param {ApplicationFormConfiguration} _formConfig - The configuration of the form being changed
   * @param {Event} event - The triggering event
   * @override
   * @protected
   * @this {AlignmentChangeEditor}
   * @returns {Promise<void>}
   */
  async _onChangeForm(_formConfig, event) {
    const { name, type, value, checked } = event.target;
    foundry.utils.setProperty(this.alignmentChange, name, type === "checkbox" ? checked : value);
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @protected
   * @param {string} partId - The key of the form part
   * @returns {object} - The context data
   */
  async _preparePartContext(partId) {
    const actor = this.actor,
      item = this.item;

    const editable = this.isEditable;
    const alignmentChange = this.alignmentChange;

    switch (partId) {
      case "form":
        return {
          editable,
          cssClass: editable ? "" : "locked",
          actor,
          item,
          alignmentChange,

          // States
          isDisabled: alignmentChange.type !== "absolute" && alignmentChange.type !== "relative",
          isAbsolute: alignmentChange.type === "absolute",
          isRelative: alignmentChange.type === "relative",

          // Select menu options
          absoluteValues: pf1.config.alignments,
          relativeValues: {
            g: { label: "PF1.Alignments.g" },
            e: { label: "PF1.Alignments.e" },
            l: { label: "PF1.Alignments.l" },
            c: { label: "PF1.Alignments.c" },
          },
          relativeSteps: {
            1: { label: "PF1.Application.AlignmentChangeEditor.StepSize.Options.1" },
            2: { label: "PF1.Application.AlignmentChangeEditor.StepSize.Options.2" },
          },
        };
    }
  }
}
