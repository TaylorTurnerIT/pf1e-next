import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * @hideconstructor
 */
export class ScriptEditor extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  static PRELOAD = false;

  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {pf1.models.components.ScriptCall} */
  get scriptCall() {
    return this.options.scriptCall;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "script-editor-{id}",
    form: {
      handler: this._onSubmit,
      closeOnSubmit: true,
    },
    actions: {
      help: this._openHelpBrowser,
      openMacro: this._onOpenMacro,
      copyUuid: { handler: this.#onCopyUuid, buttons: [0, 2] },
    },
    classes: ["pf1", "script-editor", "standard-form"],
    window: {
      icon: "fa-solid fa-code",
      minimizable: false,
      resizable: true,
    },
    position: {
      width: 640,
      height: 760,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/script-editor.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.scriptCall.document.uuid.replaceAll(".", "-") + "-" + options.scriptCall.id;

    return options;
  }

  /* -------------------------------------------- */

  /**
   * @returns {pf1.documents.item.ItemPF} - The item the scriptCall belongs to
   */
  get item() {
    return this.scriptCall.document;
  }

  /* -------------------------------------------- */

  /**
   * @returns {ScriptCallCategory[]} - A list of valid categories for this script
   */
  get validCategories() {
    return pf1.registry.scriptCalls.filter((cat) => cat.itemTypes.has(this.item.type));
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
   * @override
   * @hidden
   */
  get title() {
    const parts = [this.scriptCall.name];
    if (this.item) parts.push(this.item.name);
    parts.push(game.i18n.localize("PF1.ScriptCalls.Label"));
    return parts.join(" – ");
  }

  /* -------------------------------------------- */

  /**
   * Is this script editable by the current User?
   * This is governed by the editPermission threshold configured for the class.
   *
   * @type {boolean} - Whether this script is editable or not
   */
  get isEditable() {
    let editable = this.item.isOwner;
    if (this.item.pack) {
      const pack = game.packs.get(this.item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!this.isEditable) this._toggleDisabled(true);
  }

  /* -------------------------------------------- */

  /**
   * Disable or reenable all form fields in this application.
   *
   * @protected
   * @param {boolean} disabled Should the fields be disabled?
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
   * @private
   * @this {ScriptEditor}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   */
  static async _onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    const categories = this.validCategories;

    let category = formData.category;
    if (!categories.some((cat) => cat.id === category)) {
      category = categories[0].id;
    }

    const result = {
      command: formData.command,
      name: formData.name || null,
      category: formData.category,
      priority: formData.priority || 0,
      hidden: formData.hidden ?? false,
    };

    const jsfield = new foundry.data.fields.JavaScriptField({ async: true });
    const invalid = jsfield.validate(result.command);
    if (invalid) {
      console.error(
        "Invalid javascript\nScript call:",
        this.scriptCall,
        "\nValidation errors:\n",
        invalid.message,
        "\n",
        invalid
      );
      const msg = game.i18n.localize("PF1.ScriptCalls.Errors.InvalidJS");
      throw new Error(msg); // Prevent app close; Foundry causes this to be a notification
      // This will prevent the save close even if user has no permission to update the linked macro.
      // This is however FINE, as the error must be solved by someone and this dialog doesn't need to be that smart.
    }

    // Script call is linked to a macro
    // Need to update both
    if (this.scriptCall.isMacro) {
      /** @type {Macro} */
      const macro = await fromUuidSync(this.scriptCall.value);
      const macroUpdate = {
        command: result.command,
      };
      macro.update(macroUpdate);

      const scriptUpdate = {
        name: result.name,
        hidden: result.hidden,
        category: result.category,
        priority: result.priority,
      };

      // Delete name if it's the same as linked macro's
      // No need to cache it in the script call
      if (result.name === macro.name) {
        delete scriptUpdate.name;
        scriptUpdate["-=name"] = null;
      }

      this.scriptCall.update(scriptUpdate);
    }
    // Pure script call
    else {
      const updateData = {
        value: result.command,
        name: result.name,
        hidden: result.hidden,
        category: result.category,
        priority: result.priority,
      };

      if (!updateData.name) delete updateData.name; // Prevent blank name
      this.scriptCall.update(updateData);
    }

    this.#resolvers.resolve(result);
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    return {
      id: this.id,
      isGM: game.user.isGM,
      editable: this.isEditable,
    };
  }

  /**
   * @override
   * @hidden
   * @param {string} partId
   * @param {ReturnType<typeof this._prepareContext>} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId, context, options) {
    switch (partId) {
      case "form":
        await this._prepareMainContext(context);
        break;
      case "footer":
        context.buttons = [
          {
            category: "submit",
            label: "PF1.Save",
            icon: "fa-regular fa-floppy-disk",
            disabled: !this.isEditable,
          },
        ];
        break;
    }

    return context;
  }

  /**
   * @hidden
   * @internal
   * @param {ReturnType<typeof this._prepareContext>} context
   */
  async _prepareMainContext(context) {
    context.script = this.scriptCall;
    if (this.scriptCall.isMacro) {
      const macro = await this.scriptCall.getDelegate();
      context.macro = macro;
      context.command = macro.command;
      context.macroNotEditable = !macro.testUserPermission(game.user, "OWNER");
      if (!context.macroNotEditable && macro.pack) {
        const pack = game.packs.get(macro.pack);
        if (pack.locked) context.macroNotEditable = true;
      }
      context.macroLink = macro.toAnchor().outerHTML;
      context.placeholderName = macro.name;
    } else {
      context.command = context.script.value;
      context.placeholderName = this.scriptCall.name;
    }

    context.selectedCategory = this.category;
    context.categories = this.validCategories;
    context.source = this.scriptCall.toObject();

    // CodeMirror
    context.fields = {
      command: new foundry.data.fields.JavaScriptField(),
    };
  }

  /* -------------------------------------------- */

  /**
   * @deprecated
   * @category Deprecated
   * @returns {Promise<unknown>}
   */
  awaitResult() {
    foundry.utils.logCompatibilityWarning("ScriptEditor#awaitResult() is deprecated in favor of ScriptEditor#promise", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.promise;
  }

  /**
   * The event handler for changes to form input elements
   *
   * @override
   * @hidden
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    /** @type {HTMLElement} */
    const target = event.target;

    if (target.name === "category") {
      const category = this.validCategories.find((o) => o.id === target.value);
      this.element.querySelector(".hint > .hint-text").innerHTML = game.i18n.localize(category.info);
    }
  }

  /**
   * Open the help browser to the specified URL.
   *
   * @private
   * @param {Event} event - The triggering event
   * @param {HTMLElement} button
   */
  static _openHelpBrowser(event, button) {
    event.preventDefault();
    pf1.applications.helpBrowser.openUrl(button.dataset.url);
  }

  static async _onOpenMacro(event, button) {
    event.preventDefault();

    const macro = await this.scriptCall.getDelegate();
    macro.sheet.render(true);
  }

  /**
   * Copy UUID
   *
   * Copy of DocumentSheetV2#onCopyUuid
   *
   * @internal
   * @this {ScriptEditor}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   *
   * Synced with Foundry v13.348
   */
  static #onCopyUuid(event, target) {
    event.preventDefault();
    event.stopPropagation();
    if (event.detail > 1) return;
    const id = event.button === 2 ? this.scriptCall.id : this.scriptCall.uuid;
    const type = event.button === 2 ? "id" : "uuid";
    const label = game.i18n.localize(this.scriptCall.constructor.metadata.label);
    game.clipboard.copyPlainText(id);
    ui.notifications.info("DOCUMENT.IdCopiedClipboard", { format: { label, type, id } });
  }

  /**
   * @override
   * @hidden
   */
  _onClose(...args) {
    super._onClose(...args);

    this.#resolvers.resolve(null);
  }

  /**
   * Open and wait for editor to finish
   *
   * @param {object} options
   * @returns {Promise<object | null>} - Update data or null
   */
  static wait(options) {
    const app = new this(options);
    app.render(true);
    return app.promise;
  }

  /**
   * Partial copy of DocumentSheetV2#_renderFrame contents
   *
   * @override
   * @hidden
   * Synced with Foundry v13.348
   */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);

    // Add document ID copy
    const copyLabel = game.i18n.localize("SHEETS.CopyUuid");
    const copyId = `
      <button type="button" class="header-control fa-solid fa-passport icon" data-action="copyUuid"
        data-tooltip="${copyLabel}" aria-label="${copyLabel}"></button>
      `;
    this.window.close.insertAdjacentHTML("beforebegin", copyId);

    return frame;
  }
}
