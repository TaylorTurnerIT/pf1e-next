import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A specialized app used to select material types.
 *
 * @hideconstructor
 */
export class MaterialSelector extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "material-selector-{id}",
    form: {
      handler: this._onFormUpdate,
      submitOnChange: true,
      closeOnSubmit: false,
    },
    classes: ["pf1", "material-selector"],
    window: {
      icon: "fa-solid fa-list-check",
      minimizable: false,
      resizable: false,
      contentClasses: ["standard-form"],
    },
    position: {
      width: 380,
    },
    actions: {
      save: this._onSave,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/material-selector.hbs",
      scrollable: [".material-list"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * Copy of DocumentSheet isEditable
   *
   * @type {boolean}
   */
  get isEditable() {
    /** @type {pf1.documents.ItemPF} */
    let item = this.document;
    if (!(item instanceof Item)) item = item.item;
    let editable = item.isOwner;
    if (item.pack) {
      const pack = game.packs.get(item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /** @type {pf1.documents.ItemPF} */
  get item() {
    return this.document.item ?? this.document;
  }

  /** @type {pf1.models.components.Action | void} */
  get action() {
    if (this.document instanceof pf1.models.components.Action) return this.document;
  }

  /**
   * @override
   * @hidden
   * @param {object} options - The options for the application.
   * @returns {object} - The initialized options.
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = `material-selector-${options.document.uuid.replaceAll(".", "-")}`;

    return options;
  }

  /**
   * @override
   * @hidden
   */
  _canRender(options) {
    // Re-render only if item material or actions have changed
    if (options?.renderContext === "updateItem" && "renderData" in options) {
      if (options.renderData.system?.material === undefined && options.renderData.system?.actions === undefined)
        return false;
    }

    return true;
  }

  #material;

  /**
   * Get material data from document
   *
   * @returns {object}
   */
  get material() {
    if (!this.#material) {
      const material = foundry.utils.getProperty(this.document.toObject(), this.path);
      this.#material = {
        base: material?.base ?? { value: undefined, custom: false },
        normal: material?.normal ?? { value: undefined, custom: false },
        addons: new Set(material?.addon),
        countAs: new Set(material?.countAs),
      };
    }
    return this.#material;
  }

  /**
   * @override
   * @hidden
   */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    // Don't render footer if it's not available
    const editable = this.isEditable;
    if (!editable) options.parts.findSplice((p) => p === "footer");
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const material = this.material;

        // Populate choices and source info
        const choices = this._prepareChoices();

        // Mark selected addons
        for (const addon of choices.addon) {
          addon.selected = material.addons.has(addon.value);
        }

        // Mark selected counts as materials
        const baseMaterial = material.base?.value ?? this.item?.baseMaterial;
        const specialMaterial = material.normal?.value;
        for (const countAs of choices.countAs) {
          countAs.selected = material.countAs.has(countAs.value);
          countAs.disabled
            = material.addons.has(countAs.value) || countAs.value === baseMaterial || countAs.value === specialMaterial;
        }

        const hasBase = this.hasBase;

        const { fields } = foundry.data;

        Object.assign(context, {
          cssClass: editable ? "" : "locked",
          hasBase,
          choices,
          fields: {
            set: new fields.SetField(new fields.StringField({ required: true, blank: false })),
          },
          base: {
            label: "PF1.Materials.Base",
            choices: choices.base,
            disabled: !hasBase,
            normal: {
              name: "base.value",
              value: baseMaterial,
            },
            custom: {
              name: "base.custom",
              value: material.base?.custom,
            },
          },
          special: {
            label: "PF1.Materials.Normal",
            choices: choices.materials,
            normal: {
              name: "normal.value",
              value: specialMaterial,
            },
            custom: {
              name: "normal.custom",
              value: material.normal?.custom,
            },
          },
          addons: {
            name: "addon",
          },
          countAs: {
            name: "countAs",
          },
        });
        break;
      }
      case "footer":
        // No update button if not editable
        if (editable) {
          context.buttons = [
            {
              type: "button",
              action: "save",
              label: "PF1.Save",
              icon: "fa-regular fa-floppy-disk",
            },
          ];
        }
    }

    return context;
  }

  /**
   * Configure the title of the trait selector window
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return _loc(
      `PF1.Application.MaterialSelector.Title${this.document instanceof pf1.models.components.Action ? "Override" : ""}`,
      {
        item: this.document instanceof pf1.models.components.Action ? this.document.item.name : this.document.name,
        action: this.document.name,
      },
    );
  }

  /**
   * The Document instance associated with the application
   *
   * @type {foundry.abstract.Document}
   */
  get document() {
    return this.options.document;
  }

  /**
   * Return the target attribute
   *
   * @type {string}
   */
  get path() {
    return this.options.name;
  }

  /**
   * Return whether the document has a base material
   *
   * @type {boolean}
   */
  get hasBase() {
    return !(this.document instanceof pf1.models.components.Action);
  }

  /**
   * @override
   * @hidden
   */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);

    this.document.apps[this.id] = this;
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    delete this.document.apps[this.id];
  }

  /**
   * Attach event listeners to the rendered application form.
   *
   * @override
   * @hidden
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    // Disable form if not editable
    if (!this.isEditable) {
      const html = this.window.content;
      for (const el of html.querySelectorAll("input,button")) {
        el.disabled = true;
      }
    }
  }

  _prepareChoices() {
    const materials = [];
    const addon = [];
    const base = [];

    const collator = pf1.utils.i18n.sortCollator;

    const usedMaterial = this.material;

    const registry = [...pf1.registry.materials].sort((a, b) => collator.compare(a.name, b.name));

    for (const material of registry) {
      const entry = { value: material.id, label: material.name };

      // Base materials
      if (material.basic) {
        base.push(entry);
      }
      // Addons & normal materials
      else {
        const isAllowed = material.isAllowed(this.document, usedMaterial.base?.value, usedMaterial.normal?.value);
        if (!isAllowed) continue;

        if (material.addon) {
          addon.push(entry);
        }
        else {
          materials.push(entry);
        }
      }
    }

    const countAs = pf1.registry.materials
      .map((m) => ({ label: m.shortName || m.name, value: m.id }))
      .sort((a, b) => collator.compare(a.label, b.label));

    return { materials, addon, base, countAs };
  }

  /**
   * @this {MaterialSelector}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onFormUpdate(event, form, formData) {
    this.#mergeFormData(foundry.utils.expandObject(formData.object));
    this.render();
  }

  #mergeFormData(formData) {
    formData.addons = new Set(
      Object.entries(formData.addons ?? {})
        .filter(([_, enabled]) => enabled)
        .map(([id, enabled]) => id),
    );
    formData.countAs = new Set(formData.countAs);

    // Remove duplicate materials from countAs
    if (formData.countAs.size) {
      formData.countAs.delete(formData.base);
      formData.countAs.delete(formData.normal);
      formData.countAs = formData.countAs.difference(formData.addons);
    }

    foundry.utils.mergeObject(this.material, formData);
  }

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @private
   * @this {MaterialSelector}
   * @param {PointerEvent} event                   The originating form submission event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onSave(event, target) {
    this.close({ force: true });

    const isAction = this.document instanceof pf1.models.components.Action;

    const formData = new foundry.applications.ux.FormDataExtended(this.form);
    this.#mergeFormData(foundry.utils.expandObject(formData.object));

    const { base, normal, addons, countAs } = this.material;
    const updateData = {
      normal,
      addon: [...addons],
    };

    if (this.hasBase) updateData.base = base;
    else updateData.countAs = [...countAs];

    await this.document.update({ [this.path]: updateData });
  }
}
