import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ScriptEditor extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._updateObject,
      closeOnSubmit: true,
    },
    actions: {
      helpBrowser: this._openHelpBrowser,
    },
    classes: ["pf1-v2", "script-editor", "standard-form"],
    window: {
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 640,
      height: 560,
    },
    sheetConfig: false,
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/script-editor.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  constructor({ scriptCall, ...options }) {
    super(options);

    this.scriptCall = scriptCall;

    this._promises = {
      submit: [],
    };
  }

  /* -------------------------------------------- */

  /**
   * @returns {ItemPF} - The item the scriptCall belongs to
   */
  get parent() {
    return this.scriptCall.parent;
  }

  /* -------------------------------------------- */

  /**
   * @returns {ScriptCallCategory[]} - A list of valid categories for this script
   */
  get validCategories() {
    return pf1.registry.scriptCalls.filter((cat) => cat.itemTypes.includes(this.parent.type));
  }

  /* -------------------------------------------- */

  /**
   * @returns {ScriptCallCategory} - The category of this script
   */
  get category() {
    return this.validCategories.find((o) => o.id === this.scriptCall.category);
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   */
  get title() {
    return this.scriptCall.name
      ? this.parent
        ? `${this.parent.name}: ${this.scriptCall.name}`
        : this.scriptCall.name
      : (this.parent?.name ?? game.i18n.localize("PF1.Unknown"));
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   */
  get id() {
    return `script-call-${this.parent.uuid.replaceAll(".", "-")}-id-${this.scriptCall.id}`;
  }

  /* -------------------------------------------- */

  /**
   * Is this script editable by the current User?
   * This is governed by the editPermission threshold configured for the class.
   *
   * @type {boolean} - Whether this script is editable or not
   */
  get isEditable() {
    let editable = this.parent.isOwner;
    if (this.parent.pack) {
      const pack = game.packs.get(this.parent.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!this.isEditable) this._toggleDisabled(true);
  }

  /* -------------------------------------------- */

  /**
   * Disable or reenable all form fields in this application.
   *
   * @param {boolean} disabled Should the fields be disabled?
   * @protected
   */
  _toggleDisabled(disabled) {
    const form = this.form;
    if (!this.form) return;
    const framed = this.options.window.frame;
    for (const element of form.elements) {
      if (!framed || element.closest(".window-content")) element.disabled = disabled;
    }
    const contentEl = framed ? form.querySelector(".window-content") : form;
    for (const input of contentEl.querySelectorAll("input[type=image]")) {
      input.disabled = disabled; // By specification, these are not included in a HTMLFormControlsCollection
    }
    for (const img of contentEl.querySelectorAll("img[data-edit]")) {
      img.classList.toggle("disabled", disabled);
    }
  }

  /* -------------------------------------------- */

  /**
   * Update the object with the new change data from the form.
   *
   * @this {ScriptEditor}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @private
   */
  static _updateObject(event, form, formData) {
    formData = formData.object;

    this.scriptCall.value = formData["command"];
    this.scriptCall.name = formData["name"] || null;
    this.scriptCall.priority = formData["priority"] || 0;

    // If element doesn't exist in template, this is a public script anyway, so default to false
    this.scriptCall.hidden = formData["hidden"] || false;

    const category = formData["category"];
    if (this.validCategories.some((cat) => cat.id === category)) {
      this.scriptCall.category = category;
    } else this.scriptCall.category = this.validCategories[0].id;

    const result = {
      command: this.scriptCall.value,
      name: this.scriptCall.name,
      category: this.scriptCall.category,
      priority: this.scriptCall.priority,
      hidden: this.scriptCall.hidden,
    };

    this.resolvePromises("submit", result);
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @protected
   */
  async _prepareContext() {
    return {
      id: this.id,
      isGM: game.user.isGM,
      editable: this.isEditable,
      scriptCall: this.scriptCall,
      selectedCategory: this.category,
      categories: this.validCategories,
      buttons: [
        {
          category: "submit",
          label: "PF1.Save",
          icon: "fa-regular fa-floppy-disk",
          disabled: !this.isEditable,
        },
      ],
    };
  }

  /* -------------------------------------------- */

  /**
   *
   * @returns {Promise<unknown>}
   */
  awaitResult() {
    let callback;
    const promise = new Promise((resolve) => {
      callback = resolve;
    });
    this._promises.submit.push({ callback, promise, resolved: false });
    return promise;
  }

  /* -------------------------------------------- */

  /**
   * The event handler for changes to form input elements
   *
   * @internal
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    /** @type {HTMLElement} */
    const target = event.target;

    if (target.matches('select[name="category"]')) {
      const { value } = target;
      const category = this.validCategories.find((o) => o.id === value);
      this.element.querySelector(".hint > .hint-text").innerHTML = game.i18n.localize(category.info);
    }
  }

  /* -------------------------------------------- */

  /**
   * Open the help browser to the specified URL.
   *
   * @param {Event} event - The triggering event
   * @private
   */
  static _openHelpBrowser(event) {
    event.preventDefault();
    /** @type {HTMLElement} */
    const a = event.target;
    pf1.applications.helpBrowser.openUrl(a.dataset.url);
  }

  /* -------------------------------------------- */

  /**
   * Resolve all promises of the given category with the given result.
   *
   * @param category
   * @param result
   */
  resolvePromises(category, result) {
    for (const p of this._promises[category]) {
      if (!p.resolved) {
        p.callback(result);
        p.resolved = true;
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Close the application and resolve any pending submit promises.
   *
   * @param args
   * @returns {Promise<void>}
   */
  async close(...args) {
    super.close(...args);

    this.resolvePromises("submit", null);
  }
}
