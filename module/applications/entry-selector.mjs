import { AbstractListSelector } from "@app/abstract-list-selector.mjs";

/**
 * An application that allows the user to configure change flags on an item
 */
export class EntrySelector extends AbstractListSelector {
  static DEFAULT_OPTIONS = {
    classes: ["entry-selector"],
    position: {
      width: 300,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/entry-selector.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  constructor(options) {
    super(options);

    if (options.title) this.subtitle = game.i18n.localize(options.title);

    // Prepare data and convert it into format compatible with the editor
    this.isFlag = this.options.flag === true;
    this.isBoolean = this.options.boolean === true;
    this.isFlat = this.options.flat === true;

    const data = foundry.utils.getProperty(this.document.toObject(), this.attribute) ?? (this.isFlag ? {} : []);

    this.originalEntries = data;
    this.entries = this.isFlag ? (this.isBoolean ? Object.keys(data).map((d) => [d]) : Object.entries(data)) : data;
  }

  /* -------------------------------------------- */

  /**
   * Initialize the configuration for this application. Override the default ID to be unique to this
   * entry selector instance based on document and attribute that is being edited.
   *
   * @override
   * @param {ApplicationConfiguration} options    The provided configuration options for the Application
   * @returns {ApplicationConfiguration}           The final configuration values for the application
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.id = `EntrySelector-${options.name.replaceAll(".", "-")}-${options.document.uuid.replaceAll(".", "-")}`;

    const isBoolean = options.boolean === true;
    // Increase width for non-boolean selector
    // TODO: Needs better solution
    if (!isBoolean) {
      options.position ??= {};
      options.position.width = Math.max(options.position?.width ?? 0, 360);
    }

    return options;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the dialog window.
   *
   * @override
   * @type {string}
   */
  get title() {
    const item = this.document;
    const actor = item.actor;
    const title = this.subtitle ?? game.i18n.localize("PF1.Application.EntrySelector.Title");
    if (item) {
      if (actor) {
        return game.i18n.format("PF1.Application.EntrySelector.TitleOwned", {
          item: item.name,
          actor: actor.name,
          title,
        });
      } else {
        return game.i18n.format("PF1.Application.EntrySelector.TitleIsolated", { item: item.name, title });
      }
    } else {
      return title;
    }
  }

  /* -------------------------------------------- */

  /**
   * @inheritDoc
   * @protected
   */
  async _preparePartContext(partId, context, options) {
    let rv = await super._preparePartContext(partId, context, options);

    if (partId === "form") {
      rv ??= {};

      const makeEntry = (value, type) => {
        return {
          value,
          dtype: type,
          input: type === "Number" ? "number" : "text",
        };
      };

      let entries;
      if (this.isFlat) {
        entries = this.entries.map((entry) => makeEntry(entry, this.dtypes[entry]));
      } else {
        entries = this.entries.map((entry) => entry.map((o2, a) => makeEntry(o2, this.dtypes[a])));
      }

      rv.entries = entries;
      rv.isFlat = this.isFlat;
      rv.isBoolean = this.isBoolean;
    }

    return rv;
  }

  /* -------------------------------------------- */

  /**
   * Provides default data for a new list entry
   *
   * @override
   * @param event
   * @protected
   * @returns {object}
   */
  _getNewEntry(event) {
    const a = event.currentTarget;

    if (this.isFlat) {
      const dataType = this.dtypes[a];
      if (dataType === "Number") return 0;
      return "";
    } else {
      const obj = [];
      for (let a = 0; a < this.dataCount; a++) {
        const dataType = this.dtypes[a];
        if (dataType === "Number") obj.push(0);
        else obj.push("");
      }
      return obj;
    }
  }

  /* -------------------------------------------- */

  /**
   * Update internal data snapshot on form change
   *
   * @param formConfig
   * @param event
   * @override
   * @protected
   * @this {EntrySelector}
   * @returns {Promise<void>}
   */
  async _onChangeForm(formConfig, event) {
    const a = event.target;

    const tr = a.closest("tr.entry");
    const index = parseInt(tr.dataset.index);
    const index2 = parseInt(a.dataset.index);
    const value = a.value;

    if (a.dataset.dtype === "Number") {
      let v = parseFloat(value);
      if (isNaN(v)) v = 0;
      if (this.isFlat) this.entries[index] = pf1.utils.limitPrecision(v, 2, "floor");
      else this.entries[index][index2] = pf1.utils.limitPrecision(v, 2, "floor");
    } else {
      if (this.isFlat) this.entries[index] = value;
      else this.entries[index][index2] = value;
    }
  }

  /* -------------------------------------------- */

  /**
   * Provides update data for saves
   *
   * @override
   * @protected
   * @returns {object}
   */
  _getUpdateData() {
    const updateData = {};

    if (this.isFlag) {
      // Convert editor data for flags
      const newKeys = new Set(); // Needed for deletion detection
      this.entries.forEach(([key, value]) => {
        newKeys.add(key);
        updateData[`${this.attribute}.${key}`] = this.isBoolean ? true : value;
      });

      // Handle deletions
      const oldKeys = Object.keys(this.originalEntries);
      oldKeys.forEach((key) => {
        if (!newKeys.has(key)) updateData[`${this.attribute}.-=${key}`] = null;
      });
    } else {
      updateData[this.attribute] = this.entries;
    }

    return updateData;
  }
}
