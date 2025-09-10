import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A specialized form used to select material types.
 *
 * @property {object} attributes - The attributes of the material selector.
 * @property {object} attributes.base - The base material, if any.
 * @property {object} attributes.normal - The normal material.
 * @property {object} attributes.addons - The addon materials.
 * @property {string} sourceInfo - The source information for the material selector.
 * @property {boolean} hasBase - Whether the material selector has a base material.
 */
export class MaterialSelector extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._updateDocument,
      submitOnClose: false,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1-v2", "material-selector", "standard-form"],
    window: {
      icon: "fa-solid fa-list-check",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 380,
    },
    sheetConfig: false,
  };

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
    /** @type {ItemPF} */
    let item = this.document;
    if (!(item instanceof Item)) item = item.item;
    let editable = item.isOwner;
    if (item.pack) {
      const pack = game.packs.get(item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /** @type {ItemPF} */
  get item() {
    return this.document.item ?? this.document;
  }

  /** @type {pf1.components.ItemAction} */
  get action() {
    if (this.document instanceof pf1.components.ItemAction) return this.document;
  }

  /**
   * @override
   * @param {object} options - The options for the application.
   * @returns {object} - The initialized options.
   */
  _initializeApplicationOptions(options) {
    // Ensure uniqueness to target for material selector
    options.uniqueId ??= `material-selector-${options.document.uuid.replaceAll(".", "-")}`;
    options = super._initializeApplicationOptions(options);

    this.attributes = {
      base: options.baseMaterial,
      normal: options.normalMaterial ?? { value: "", custom: false },
      addons: options.addonMaterials,
    };

    return options;
  }

  /* -------------------------------------------- */

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);

    // Don't render footer if it's not available
    const editable = this.isEditable;
    if (!editable) options.parts.findSplice((p) => p === "footer");
  }

  /**
   * @inheritDoc
   * @protected
   */
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        // Populate choices and source info
        const materialCategories = this._prepareMaterialsAndAddons();
        const addons = {};
        if (this.attributes.addons.size > 0) {
          for (const v of this.attributes.addons) {
            addons[v] = true;
          }
        }

        return {
          cssClass: editable ? "" : "locked",
          hasBase: this.hasBase,
          choices: materialCategories,
          materialAddons: addons,
          materials: this.materialInfo,
        };
      }
      case "footer":
        if (!editable) return {}; // No update button if not editable

        return {
          buttons: [
            {
              type: "submit",
              label: "PF1.Save",
              icon: "fa-regular fa-floppy-disk",
            },
          ],
        };
    }
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the trait selector window
   *
   * @override
   * @type {string}
   */
  get title() {
    return game.i18n.format(
      `PF1.Application.MaterialSelector.Title${this.document instanceof pf1.components.ItemAction ? "Override" : ""}`,
      {
        item: this.document instanceof pf1.components.ItemAction ? this.document.item.name : this.document.name,
        action: this.document.name,
      }
    );
  }

  /* -------------------------------------------- */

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
  get attribute() {
    return this.options.name;
  }

  /**
   * Return whether the document has a base material
   *
   * @type {boolean}
   */
  get hasBase() {
    return !(this.document instanceof pf1.components.ItemAction);
  }

  /**
   * Return the source information for the material selector
   *
   * @type {object}
   */
  get materialInfo() {
    const info = {
      basic: {
        normal: {
          ref: `${this.attribute}.base.value`,
          value: this.attributes.base?.value || this.item?.baseMaterial,
        },
        custom: {
          ref: `${this.attribute}.base.custom`,
          value: this.attributes.base?.custom,
        },
      },
      normal: {
        normal: {
          ref: `${this.attribute}.normal.value`,
          value: this.attributes.normal.value,
        },
        custom: {
          ref: `${this.attribute}.normal.custom`,
          value: this.attributes.normal.custom,
        },
      },
      addons: {
        ref: `${this.attribute}.addon`,
      },
    };

    return info;
  }

  /** @inheritDoc */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);

    // TODO: Register to this.document once document updates propagate to action sheet re-rendering
    this.item.apps[this.id] = this;
  }

  /* -------------------------------------------- */

  /** @override */
  _onClose(options) {
    super._onClose(options);

    delete this.item.apps[this.id];
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   * @protected
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const html = this.element.querySelector(".window-content");

    const editable = this.isEditable;

    // Disable form if not editable
    if (!editable) {
      for (const el of html.querySelectorAll("input,button")) {
        el.disabled = true;
      }
    }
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
    const element = event.target;
    const property = element.name;

    // Update the material value
    switch (property) {
      case `${this.attribute}.base.value`:
        this.attributes.base.value = element.value;
        break;
      case `${this.attribute}.normal.value`:
        this.attributes.normal.value = element.value;
        break;
      case `${this.attribute}.base.custom`:
        this.attributes.base.custom = element.checked;
        break;
      case `${this.attribute}.normal.custom`:
        this.attributes.normal.custom = element.checked;
        break;
      default:
        // Handle other cases, such as addons
        if (element.name.startsWith(`${this.attribute}.addon`)) {
          const addonId = element.name.replace(`${this.attribute}.addon.`, "");
          if (element.checked) {
            this.attributes.addons.add(addonId);
          } else {
            this.attributes.addons.delete(addonId);
          }
        }
        break;
    }

    // Re-render the application to reflect changes
    this.render();
  }

  /* -------------------------------------------- */

  _prepareMaterialsAndAddons() {
    const materialList = {};
    const addonList = [];
    const basicList = {};

    const collator = pf1.utils.i18n.sortCollator;
    const materials = [...pf1.registry.materials].sort((a, b) => collator.compare(a.name, b.name));

    for (const material of materials) {
      if (material.basic) {
        // Filter basic materials
        basicList[material.id] = material.name;
      } else {
        const isAllowed = material.isAllowed(this.document, this.attributes.base?.value, this.attributes.normal?.value);
        if (!isAllowed) continue;

        if (material.addon) {
          addonList.push({ key: material.id, name: material.name });
        } else {
          materialList[material.id] = material.name;
        }
      }
    }

    return {
      materials: materialList,
      addons: addonList,
      basics: basicList,
    };
  }

  /* -------------------------------------------- */

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @private
   * @this {MaterialSelector}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @returns {Promise<void>}
   */
  static async _updateDocument(event, form, formData) {
    this.close({ force: true });

    const materials = foundry.utils.getProperty(foundry.utils.expandObject(formData.object), this.attribute);
    materials.addon ??= {};

    materials.addon = Object.values(materials.addon).filter((v) => !!v);

    foundry.utils.mergeObject(this.attributes, {
      base: materials.base ?? {},
      normal: materials.normal,
      addons: new Set(materials.addon),
    });

    const { base, normal, addons } = this.attributes;
    const updateData = {
      [this.attribute]: {
        normal,
        addon: this.document instanceof pf1.components.ItemAction ? addons : [...addons],
      },
    };

    if (this.hasBase) {
      updateData[this.attribute].base = base;
    }

    await this.document.update(updateData);
  }
}
