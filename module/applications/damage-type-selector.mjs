import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class DamageTypeSelector extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._updateObject,
      closeOnSubmit: true,
    },
    classes: ["pf1", "damage-type-selector", "standard-form"],
    window: {
      title: "PF1.Damage.Type",
      minimizable: true,
      resizable: false,
    },
    position: {
      width: 720,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/damage-type-selector.hbs",
      scrollable: [".damage-type-categories", ".damage-modifiers"],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @param {object} object - Parent object
   * @param {string} path - Path to damage data in object
   * @param {Set<string>} data - Damage types
   * @param {object} options - Options
   * @param {Function} options.updateCallback - Update callback
   */
  constructor(object, path, data = new Set(), options = {}) {
    options.object = object;
    options.path = path;
    super(options);

    // Prepare types
    const customTypes = new Set();
    const allTypes = data ? [...data] : [];
    const standardTypes = new Set();

    for (const type of allTypes) {
      if (!type) continue;

      const d = pf1.registry.damageTypes.get(type);
      if (d) standardTypes.add(type);
      else customTypes.add(type);
    }

    this.types = standardTypes;
    this.customTypes = customTypes;
  }

  /* -------------------------------------------- */

  /**
   * Initialize the configuration for this application. Override the default ID to be unique to this
   * entry selector instance based on document and attribute that is being edited.
   *
   * @override
   * @hidden
   * @param {ApplicationConfiguration} options    The provided configuration options for the Application
   * @returns {ApplicationConfiguration}           The final configuration values for the application
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.id = `DamageTypeSelector-${options.object.uuid.replaceAll(".", "-")}-${options.path.replaceAll(".", "_")}`;
    return options;
  }

  /* -------------------------------------------- */

  get categoryOrder() {
    return ["physical", "energy", "misc"];
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const types = pf1.registry.damageTypes
      .filter((damageType) => !damageType.isModifier)
      .map((dt) => ({ ...dt, id: dt.id, enabled: this.types.has(dt.id) }));

    const sortOrder = this.categoryOrder;

    const categories = [];

    for (const o of types) {
      let categoryObj = categories.find((o2) => o2.key === o.category);
      if (!categoryObj) {
        categoryObj = { key: o.category, label: `PF1.DamageTypeCategory.${o.category}`, types: [] };
        categories.push(categoryObj);
      }
      categoryObj.types.push(o);
    }

    categories.sort((a, b) => {
      const idxA = sortOrder.indexOf(a.key);
      const idxB = sortOrder.indexOf(b.key);
      if (idxA === -1 && idxB !== -1) return 1;
      if (idxB === -1 && idxA !== -1) return -1;
      if (idxA > idxB) return 1;
      if (idxA < idxB) return -1;
      return 0;
    });

    return {
      types: this.types,
      customTypes: [...this.customTypes].join(";"), // HACK
      modifiers: pf1.registry.damageTypes
        .filter((o) => o.isModifier)
        .map((dm) => ({ ...dm, id: dm.id, enabled: this.types.has(dm.id) })),
      // Damage type categories
      categories,
      buttons: [{ type: "submit", label: "PF1.Save", icon: "fa-regular fa-floppy-disk" }],
    };
  }

  /* -------------------------------------------- */

  /**
   * Update internal data snapshot on form change
   *
   * @override
   * @hidden
   * @this {DamageTypeSelector}
   * @param {ApplicationFormConfiguration} formConfig - The configuration of the form being changed
   * @param {Event} event - The triggering event
   */
  _onChangeForm(formConfig, event) {
    event.preventDefault();

    /** @type {HTMLInputElement} */
    const elem = event.target;
    const { value, name } = elem;

    if (name === "custom") {
      // Custom types
      const types = value
        .split(";")
        .map((t) => t.trim())
        .filter((t) => !!t);
      this.customTypes = new Set(types);
    }
    else {
      // Predefined types
      if (this.types.has(value)) this.types.delete(value);
      else this.types.add(value);
    }
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @param {Event} event
   * @param {object} formData
   */
  static async _updateObject(event, formData) {
    const allTypes = [...this.types.union(this.customTypes)];
    return this.options.updateCallback(allTypes);
  }
}
