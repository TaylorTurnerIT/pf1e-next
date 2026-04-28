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
      handler: this._updateDocument,
      submitOnChange: false,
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
    /** @type {pf1.documents.item.ItemPF} */
    let item = this.document;
    if (!(item instanceof Item)) item = item.item;
    let editable = item.isOwner;
    if (item.pack) {
      const pack = game.packs.get(item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /** @type {pf1.documents.item.ItemPF} */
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
    if (this.hasBase) return;

    // Re-render only if item material or actions have changed
    if (options?.renderContext === "updateItem" && "renderData" in options) {
      if (options.renderData.system?.material === undefined && options.renderData.system?.actions === undefined)
        return false;
    }
  }

  /* -------------------------------------------- */

  #material;

  /**
   * Get material data from document
   *
   * @returns {object}
   */
  get material() {
    if (!this.#material) {
      const material = foundry.utils.getProperty(this.document.toObject(), this.options.name);
      this.#material = {
        base: material?.base ?? {},
        normal: material?.normal ?? {},
        addons: new Set(material?.addon),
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
   * @param {string} partId
   * @param {ReturnType<typeof this._prepareContext>} context
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const material = this.material;

        // Populate choices and source info
        const materialCategories = this._prepareMaterialsAndAddons();
        const addons = {};
        if (material.addons.size > 0) {
          for (const v of material.addons) {
            addons[v] = true;
          }
        }

        return {
          cssClass: editable ? "" : "locked",
          hasBase: this.hasBase,
          choices: materialCategories,
          materialAddons: addons,
          materials: this.getStructure(),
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
   * @hidden
   * @type {string}
   */
  get title() {
    return game.i18n.format(
      `PF1.Application.MaterialSelector.Title${this.document instanceof pf1.models.components.Action ? "Override" : ""}`,
      {
        item: this.document instanceof pf1.models.components.Action ? this.document.item.name : this.document.name,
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
   * Return the source information for the material selector
   *
   * @returns {object}
   */
  getStructure() {
    const material = this.material;

    const info = {
      basic: {
        normal: {
          ref: `${this.path}.base.value`,
          value: material.base?.value ?? this.item?.baseMaterial,
        },
        custom: {
          ref: `${this.path}.base.custom`,
          value: material.base?.custom,
        },
      },
      normal: {
        normal: {
          ref: `${this.path}.normal.value`,
          value: material.normal?.value,
        },
        custom: {
          ref: `${this.path}.normal.custom`,
          value: material.normal?.custom,
        },
      },
      addons: {
        ref: `${this.path}.addon`,
      },
    };

    return info;
  }

  /**
   * @override
   * @hidden
   */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);

    this.document.apps[this.id] = this;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    delete this.document.apps[this.id];
  }

  /* -------------------------------------------- */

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
   * @override
   * @hidden
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    const element = event.target;
    const property = element.name;

    const material = this.material;

    // Update the material value
    switch (property) {
      case `${this.path}.base.value`:
        material.base.value = element.value;
        break;
      case `${this.path}.normal.value`:
        material.normal.value = element.value;
        break;
      case `${this.path}.base.custom`:
        material.base.custom = element.checked;
        break;
      case `${this.path}.normal.custom`:
        material.normal.custom = element.checked;
        break;
      default:
        // Handle other cases, such as addons
        if (element.name.startsWith(`${this.path}.addon`)) {
          const addonId = element.name.replace(`${this.path}.addon.`, "");
          if (element.checked) {
            material.addons.add(addonId);
          } else {
            material.addons.delete(addonId);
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

    const usedMaterial = this.material;

    for (const material of materials) {
      if (material.basic) {
        // Filter basic materials
        basicList[material.id] = material.name;
      } else {
        const isAllowed = material.isAllowed(this.document, usedMaterial.base?.value, usedMaterial.normal?.value);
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

    const materials = foundry.utils.getProperty(foundry.utils.expandObject(formData.object), this.path);
    materials.addon ??= {};

    materials.addon = Object.values(materials.addon).filter((v) => !!v);

    const material = this.material;

    foundry.utils.mergeObject(material, {
      base: materials.base ?? {},
      normal: materials.normal,
      addons: new Set(materials.addon),
    });

    const { base, normal, addons } = material;
    const updateData = {
      [this.path]: {
        normal,
        addon: this.document instanceof pf1.models.components.Action ? addons : [...addons],
      },
    };

    if (this.hasBase) updateData[this.path].base = base;

    await this.document.update(updateData);
  }
}
