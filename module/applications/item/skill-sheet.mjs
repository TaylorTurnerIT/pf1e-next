/**
 * Skill Sheet
 *
 * @hideconstructor
 */
export class SkillSheetPF extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.sheets.ItemSheetV2) {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["skill"],
    makeDefault: true,
  };

  get title() {
    const parts = [this.document.system.fullName];
    const actor = this.document.actor;
    if (actor) parts.push(actor.name);
    return parts.join(" – ");
  }

  /**
   * @hidden
   * @category Foundry API
   */
  static DEFAULT_OPTIONS = {
    id: "item-sheet-pf1-{id}",
    classes: ["pf1", "item", "skill"],
    window: {
      icon: "fa-regular fa-lightbulb",
    },
    position: {
      height: "auto",
    },
    form: {
      submitOnChange: true,
    },
    actions: {
      journal: this.#openJournal,
      deleteReference: this.#deleteReference,
    },
  };

  /**
   * @hidden
   * @category Foundry API
   */
  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/items/skill-sheet.hbs",
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    /** @type {pf1.documents.item.ItemSkillPF} */
    const skl = this.document;
    const system = skl.system;

    const reference = skl.system.reference ? await fromUuid(skl.system.reference) : null;

    const actor = skl.actor;

    Object.assign(context, {
      id: this.id,
      isOwner: this.item.isOwner,
      embedded: !!actor,
      actor,
      item: skl,
      system,
      fields: system.schema.fields,
      reference,
      config: pf1.config,
      source: this.document.system._source,
      grouping: (actor && system.grouping)
        ? actor.itemTypes.skill.find((i) => i.system.identifier === system.grouping && !i.system.grouping)
        : null,
      disable: {
        subskills: !!skl.system.grouping,
      },
      labels: {
        itemType: _loc(CONFIG.Item.typeLabels[this.document.type]),
      },
      choices: {
        sets: Object.entries(pf1.config.skillSets).map(([key, { label }]) => ({ value: key, label })),
      },
    });

    // Preserve invalid data
    for (const set of system.sets) {
      if (context.choices.sets.every((e) => e.value !== set)) {
        context.choices.sets.push({ value: set, label: set });
      }
    }

    return context;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.form.reportValidity();
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onChangeForm(config, event) {
    if (event.target.name === "system.identifier") {
      const system = this.document.system;
      event.target.value = system.getFieldForProperty("identifier").conform(event.target.value);
    }

    return super._onChangeForm(config, event);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    if (formData.system?.identifier?.length) {
      const system = this.document.system;
      formData.system.identifier = system.getFieldForProperty("identifier").conform(formData.system.identifier);
    }

    return formData;
  }

  /**
   * By default, returns true only for GM
   *
   * @override
   */
  _canDragStart(selector) {
    return true;
  }

  /**
   * By default item sheets disallow all drops.
   *
   * @override
   */
  _canDragDrop(selector) {
    return this.isEditable;
  }

  async _onDrop(event) {
    event.preventDefault();
    event.stopPropagation();

    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (!data) return false;

    const documentClass = foundry.utils.getDocumentClass(data.type);
    if (documentClass) {
      const document = await documentClass.fromDropData(data);
      await this._onDropDocument(event, document);
    }
  }

  async _onDropDocument(event, doc) {
    switch (doc.documentName) {
      case "Item":
        // Link parent skill
        if (doc.type !== "skill") throw new Error("Invalid drop received");
        if (doc === this.document) throw new Error("Self-references not allowed");
        if (this.document.actor && doc.actor !== this.document.actor) throw new Error("Can not parent skill not on same actor");
        this.document.update({ "system.grouping": doc.system.identifier });
        break;
      case "JournalEntry":
      case "JournalEntryPage":
        // Link journal reference
        this.document.update({ "system.reference": doc.uuid });
        break;
      default:
        console.error("Invalid drop data received\n", doc);
        throw new Error("Invalid drop received");
    }
  }

  /**
   * @this {SkillSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #openJournal(event, target) {
    event.preventDefault();

    pf1.utils.openJournal(target.dataset.uuid);
  }

  /**
   * @this {SkillSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #deleteReference(event, target) {
    event.preventDefault();

    this.document.update({ "system.reference": _del });
  }
}
