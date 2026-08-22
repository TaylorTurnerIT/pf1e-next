import { AbstractListSelector } from "@app/abstract-list-selector.mjs";

/**
 * An application that allows the user to configure change flags on an item
 *
 * @deprecated - in favor of {@link pf1.applications.SetEditor} and {@link pf1.applications.MapEditor}. To be removed with PF1 vNEXT+1.
 * @category Deprecated
 */
export class EntrySelector extends AbstractListSelector {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["entry-selector"],
    position: {
      width: 300,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/entry-selector.hbs",
    },
  };

  /**
   * The options for the datalist element.
   *
   * @type {Array<string, string> | Record<string, string> | undefined}
   */
  choices;

  /**
   * @param {Partial<EntrySelectorOptions>} options
   */
  constructor(options) {
    super(options);

    foundry.utils.logCompatibilityWarning(
      "pf1.applications.EntrySelector is deprecated in favor of pf1.applications.SetEditor and pf1.applications.MapEditor",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    if (options.title) this.subtitle = _loc(options.title);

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
   * @hidden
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

  /**
   * Parses the data to populate the datalist options.
   *
   * @see https://developer.mozilla.org/docs/Web/HTML/Element/datalist
   *
   * @hidden
   * @internal
   * @returns {Promise<Array<string, string> | Record<string, string>>}
   */
  async _initializeSelectorOptions() {
    if (!this.options.choicesIdentifier || this.options.choices) {
      return this.options.choices ?? [];
    }

    /**
     * List of packs based on the Document type
     *
     * @type {foundry.documents.collections.CompendiumCollection[]}
     */
    const packs = game.packs.filter((p) => p.metadata.type === this.document.documentName);

    const indexEntries = [];

    // TODO: Add progress bar for slow fetches
    for (const pack of packs) {
      const packDocuments = await pack.getIndex({ fields: ["system.subType", this.options.choicesIdentifier] });

      /**
       * Some item types such as {@link pf1.models.item.FeatModel Feats} rely on the item.type to set the subType
       * so we need to check whether the subType exists on the document and match it.
       *
       * The function {@link pf1.utils.isItemSameSubGroup} does not support index entries so this function is
       * necessary.
       *
       * @param {Document} document - The document to check.
       * @returns {boolean} Whether the document has a matching subType
       */
      const documentSubTypeMatch = (document) => {
        const subType = document.system.subType || game.model[document.documentName]?.[document.type]?.system?.subType;
        if (!subType) return true;
        return this.document.system.subType === subType;
      };

      indexEntries.push(
        ...packDocuments.filter((document) => document.type === this.document.type && documentSubTypeMatch(document)),
      );
    }

    let choices = new Set();
    for (const document of indexEntries) {
      const options = foundry.utils.getProperty(document, this.options.choicesIdentifier);
      if (options === undefined) continue;

      // TODO: Support non-array data
      for (const opt of options) choices.add(opt);
    }

    const collator = pf1.utils.i18n.sortCollator;
    choices = [...choices].sort((a, b) => collator.compare(a, b));

    // TODO: Support non-array data
    const choiceMap = {};
    for (const choice of choices) {
      choiceMap[choice] = choice;
    }

    return choiceMap;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the dialog window.
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    const item = this.document;
    const actor = item.actor;
    const title = this.subtitle;
    if (item) {
      if (actor) {
        return _loc("PF1.Application.EntrySelector.TitleOwned", {
          item: item.name,
          actor: actor.name,
          title,
        });
      }
      else {
        return _loc("PF1.Application.EntrySelector.TitleIsolated", { item: item.name, title });
      }
    }
    else {
      return title;
    }
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _preRender(context, options) {
    await super._preRender(context, options);
    this.choices ??= await this._initializeSelectorOptions();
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
      }
      else {
        entries = this.entries.map((entry) => entry.map((o2, a) => makeEntry(o2, this.dtypes[a])));
      }

      rv.entries = entries;
      rv.isFlat = this.isFlat;
      rv.isBoolean = this.isBoolean;
      rv.choices = this.choices;
      rv.optionsIsArray = Array.isArray(this.choices);
      rv.id = this.id;
    }

    return rv;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _getNewEntry(event) {
    const a = event.currentTarget;

    if (this.isFlat) {
      const dataType = this.dtypes[a];
      if (dataType === "Number") return 0;
      return "";
    }
    else {
      const obj = [];
      for (let a = 0; a < this.fields.length; a++) {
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
   * @override
   * @hidden
   * @this {EntrySelector}
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    const a = event.target;

    const tr = a.closest("tr.entry");
    const index = parseInt(tr.dataset.index);
    const index2 = parseInt(a.dataset.index);
    const value = a.value;

    if (a.dataset.dtype === "Number") {
      let v = parseFloat(value);
      if (Number.isNaN(v)) v = 0;
      if (this.isFlat) this.entries[index] = pf1.utils.limitPrecision(v, 2, "floor");
      else this.entries[index][index2] = pf1.utils.limitPrecision(v, 2, "floor");
    }
    else {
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
      for (const [key, value] of this.entries) {
        newKeys.add(key);
        updateData[`${this.attribute}.${key}`] = this.isBoolean ? true : value;
      }

      // Handle deletions
      const oldKeys = Object.keys(this.originalEntries);
      for (const key of oldKeys) {
        if (!newKeys.has(key)) {
          updateData[`${this.attribute}.${key}`] = _del;
        }
      }
    }
    else {
      updateData[this.attribute] = this.entries;
    }

    return updateData;
  }
}
