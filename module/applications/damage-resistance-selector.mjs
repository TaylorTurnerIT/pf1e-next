import { AbstractListSelector } from "@app/abstract-list-selector.mjs";

/**
 * Extend the FormApplication to handle creating, removing, and editing
 * and Actor's Damage Reduction and Energy Resistances.
 */
export class DamageResistanceSelector extends AbstractListSelector {
  /** @type {AbortController} */
  #controller;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["damage-resistance-selector"],
    window: {
      icon: "fa-solid fa-shield-halved",
    },
    actions: {
      deleteTag: this._deleteResistanceTag,
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1/templates/apps/damage-resistance-selector.hbs",
    },
  };

  /**
   * @type {Array<{formula:string,types:Set<string>,names:Array<{label:string,custom:boolean}>}>}
   */
  entries;

  /**
   * Damage or material ID to label mapping
   *
   * @type {Record<string,string>}
   */
  damages;

  /** @override */
  constructor(options) {
    super(options);

    /** Basic properties for handling operations */
    // Prepare data and convert it into format compatible with the editor
    this.isDR = options.isDR === true;

    const collator = pf1.utils.i18n.sortCollator;

    /** Processing Damage sources */
    const damageOBJ = [...pf1.registry.damageTypes]
      .filter((dType) => !dType.isModifier)
      .sort((a, b) => collator.compare(a.name, b.name));

    const damages = {};

    // Loop through the registry to filter not-applicable damage sources
    for (const dType of damageOBJ) {
      // If we are looking for DR, we want to exclude types that are energy or not untyped
      if (this.isDR) {
        if (dType.category === "energy" || dType.category === "misc") {
          continue;
        }
      } else {
        // If we are looking for ER, we want to exclude types that are physical or untyped
        if (dType.category === "physical" || (dType.category === "misc" && dType.id === "untyped")) {
          continue;
        }
      }

      damages[dType.id] = dType.name;
    }

    if (this.isDR) {
      for (const dType of Object.keys(pf1.config.damageResistances)) {
        damages[dType] = pf1.config.damageResistances[dType];
      }

      const materials = [...pf1.registry.materials].sort((a, b) => collator.compare(a.name, b.name));

      for (const material of materials) {
        if (
          material.dr &&
          !material.treatedAs &&
          (material.allowed.lightBlade ||
            material.allowed.oneHandBlade ||
            material.allowed.twoHandBlade ||
            material.allowed.rangedWeapon)
        ) {
          damages[material.id] = material.shortName || material.name;
        }
      }
    }

    /**
     * A list of key-value pairs for dropdown damage types
     *
     * @property
     * @type {Object<string, string>}
     */
    this.damages = damages;

    /** Working copy of our trait's data */
    const resistances = foundry.utils.getProperty(this.document.toObject(), this.attribute) ?? [];

    /**
     * @type {Array<{formula:string,types:Set<string>}>}
     */
    this.entries = resistances.map((e) => {
      e.types ??= [];
      e.names = [...e.types].map((t) => ({ label: damages[t] || t, custom: !damages[t] }));
      return e;
    });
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

    const type = options.isDR ? "DR" : "ER";
    options.id = `DamageResistanceSelector-${type}-${options.document.uuid.replaceAll(".", "-")}`;

    return options;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);

    // Preserve cursor position if valid input is focused
    if (partId !== "form") return;

    if (!state.focus) return;

    // Focused input selector
    const focus = document.activeElement;
    if (focus instanceof HTMLInputElement && focus.name) {
      state.cursorInput = `${focus.tagName}[name="${focus.name}"]`;

      // Caret position within the focused field
      state.cursorPos = focus.selectionStart;
    }
  }

  /**
   * @override
   * @hidden
   */
  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);

    if (partId !== "form") return;

    // Restore cursor position if we have it saved
    if (state.cursorInput) {
      const input = newElement.querySelector(state.cursorInput);
      input?.setSelectionRange(state.cursorPos, state.cursorPos);
    }
  }

  /**
   * @hidden
   * @override
   */
  async _preparePartContext(partId, context, options) {
    const rv = await super._preparePartContext(partId, context, options);
    if (partId === "form") {
      rv.damages = this.damages;
      rv.isDR = this.isDR;
      rv.uniquId = this.document.uuid.replaceAll(".", "-");

      if (!this.isDR) {
        rv.entries = this.entries.map((e) => {
          e.type = e.types[0];
          e.name = e.names?.[0];

          return e;
        });
      }
    }

    return rv;
  }

  /* -------------------------------------------- */

  /**
   * Get the list of fields
   *
   * @type {string[]}
   */
  get fields() {
    return this.options.fields
      .split(";")
      .map((f) => game.i18n.localize(`PF1.Application.DamageResistanceSelector.${f}`));
  }

  /* -------------------------------------------- */

  /**
   * Alias the document property to actor
   *
   * @type {ActorPF}
   */
  get actor() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the window to include the Actor name
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${game.i18n.localize("PF1.Application.DamageResistanceSelector." + (this.isDR ? "DR" : "ER") + "Title")}: ${
      this.actor.name
    }`;
  }

  get dtypes() {
    return []; // No dtypes are needed for this application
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
    return {
      formula: "",
      types: [],
    };
  }

  /* -------------------------------------------- */

  /**
   * Attach event listeners to the rendered application form.
   *
   * @hidden
   * @override
   * @param {ApplicationRenderContext} context      Prepared context data
   * @param {RenderOptions} options                 Provided render options
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    const html = this.element.querySelector(".window-content");

    const editable = this.isEditable;

    // Disable form if not editable
    if (!editable) {
      for (const input of html.querySelectorAll(".resistance-list")) {
        input.disabled = true;
      }
      return;
    }

    for (const input of html.querySelectorAll(".resistance-list")) {
      input.addEventListener("input", this._onCustomInput.bind(this), {
        passive: true,
        signal: this.#controller.signal,
      });

      input.addEventListener("keydown", this._onActiveResistanceInput.bind(this), { signal: this.#controller.signal });
    }
  }

  /**
   * @hidden
   * @override
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;
  }

  /**
   * The event handler for custom data.
   *
   * @internal
   * @param {Event} event         The originating input event
   * @returns {void}
   */
  _onCustomInput(event) {
    if (!this.isEditable) return;
    const target = event.target;
    const index = parseInt(target.closest("tr.resistance").dataset.index);
    let isUpdated = false;

    // Consume input if semicolon is inserted
    if (/;/.test(event.currentTarget.value)) {
      const value = target.value
        .trim()
        .split(pf1.const.re.traitSeparator)
        .map((c) => c.trim())
        .filter((c) => !!c);

      this.entries[index].types.push(...value);
      isUpdated = true;
    } else if (!this.isDR) {
      this.entries[index].types = [target.value.trim()];
      isUpdated = true;
    }

    // If we didn't change anything, don't do anything
    if (!isUpdated) return;
    this.entries[index].types = [...new Set(this.entries[index].types)];
    this.entries[index].names = this.entries[index].types.map((t) => ({
      label: this.damages[t] || t,
      custom: !this.damages[t],
    }));

    // ER has a different presentation, so we only re-render the DR entries.
    if (!this.isDR) return;
    this.render();
    target.value = ""; // Clear the input after adding
  }

  /**
   * Processes the input for damage resistance types.
   *
   * @param {Event} event
   * @returns {void}
   */
  _processTypeInput(event) {
    const target = event.target;
    const value = target.value.trim();
    if (!value) return;
    const index = parseInt(target.closest("tr.resistance").dataset.index);

    if (this.isDR) this.entries[index].types.push(value);
    else this.entries[index].types = [value];

    this.entries[index].types = [...new Set(this.entries[index].types.filter(Boolean))];
    this.entries[index].names = this.entries[index].types.map((t) => ({
      label: this.damages[t] || t,
      custom: !this.damages[t],
    }));

    this.render();
    if (this.isDR) target.value = ""; // Clear the input after adding
  }

  /**
   * The event handler for active keystrokes on the input field.
   *
   * @internal
   * @param {InputEvent} event         The originating keydown event
   * @returns {void}
   */
  _onActiveResistanceInput(event) {
    if (!this.isEditable) return;
    if (event.isComposing) return;

    /** @type {HTMLInputElement} */
    const target = event.target;

    switch (event.key) {
      case "Enter":
        event.preventDefault();
        this._processTypeInput(event);
        break;
      case "Backspace": {
        if (event.currentTarget.value !== "") return;
        if (event.repeat) return; // Ignore when backspace is held down
        if (!this.isDR) return; // Only process for DR

        const last = target.previousElementSibling.querySelector(".resistance-tag:last-of-type");
        if (!last) return;

        if (last.classList.contains("pre-delete")) {
          const tagIndex = parseInt(last.dataset.index);
          const entryIndex = parseInt(target.closest("tr.resistance").dataset.index);
          this.entries[entryIndex].types.splice(tagIndex, 1);
          this.entries[entryIndex].names.splice(tagIndex, 1);
          this.render();
        } else {
          last.classList.add("pre-delete");
        }
        break;
      }

      default:
        if (!this.isDR) return; // Only process for DR
        target.previousElementSibling.querySelector(".resistance-tag:last-of-type")?.classList.remove("pre-delete");
        break;
    }
  }

  /**
   * The event handler for deleting a resistance tag.
   *
   * @internal
   * @param {Event} event         The originating click event
   * @returns {void}
   */
  static _deleteResistanceTag(event) {
    if (!this.isEditable) return;
    const elem = event.target;
    const tagIndex = parseInt(elem.closest(".resistance-tag").dataset.index);
    const entryIndex = parseInt(elem.closest("tr.resistance").dataset.index);
    this.entries[entryIndex].types.splice(tagIndex, 1);
    this.entries[entryIndex].names.splice(tagIndex, 1);

    this.render();
  }

  /**
   * Update internal data snapshot on form change
   *
   * @override
   * @hidden
   * @this {DamageResistanceSelector}
   * @param formConfig
   * @param event
   */
  _onChangeForm(formConfig, event) {
    const target = event.target;
    const value = target.value.trim();

    if (!target.matches("input.resistance-list") || this.damages[value]) {
      this._onResistanceChange(event);
    } else if (value) {
      // Attempt to find the damage type id using the input as a value (like "Cold" vs "cold")
      const ivalue = value.toLowerCase().trim();
      for (const [id, label] of Object.entries(this.damages)) {
        if (ivalue === label.toLowerCase()) {
          target.value = id;
          break;
        }
      }
      this._onResistanceChange(event);
    }

    super._onChangeForm(formConfig, event);
  }

  /* -------------------------------------------- */

  /**
   * A triggered operation when any inputs or dropdowns are interacted
   * with to save the data from UI
   *
   * @param {Event} event
   */
  async _onResistanceChange(event) {
    const target = event.target;

    const tr = target.closest("tr.resistance");
    const index = parseInt(tr.dataset.index);
    const index2 = target.dataset.index;
    if (!index2) return;

    const value = target.value;
    if (index2 !== "formula" && (!value || this.entries[index].types.includes(value))) {
      // While the data was already set previously, no render was made to update the
      // display of the custom marker
      if (index2 === "er" && value !== this.entries[index].type) this.render();
      return;
    }

    // Process the value into the types array or assign to an entry property
    switch (index2) {
      case "er": // If this is the ER Selector
        this.entries[index].types = [value];
        break;
      case "dr": // If this is the DR Selector
        this.entries[index].types.add(value);
        break;
      default:
        this.entries[index][index2] = value;
        break;
    }

    this.entries[index].types = new Set(this.entries[index].types.filter(Boolean));
    this.entries[index].names = this.entries[index].types.map((t) => ({
      label: this.damages[t] || t,
      custom: !this.damages[t],
    }));

    this.render();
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

    const valueEntries = this.entries.map((value) => {
      return { formula: value.formula, types: [...value.types] };
    });

    updateData[this.attribute] = valueEntries;
    return updateData;
  }

  /**
   * @override
   * @hidden
   */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }
}
