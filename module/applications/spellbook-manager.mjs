const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Simple interface to manage actor spellbooks.
 *
 * @hideconstructor
 */
export class SpellbookManager extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "spellbook-manager"],
    window: {
      icon: "fa-solid fa-book",
      minimizable: false,
    },
    position: {
      width: 320,
    },
    actions: {
      createBook: this._onCreateBook,
      renameBook: this._onRenameBook,
      deleteBook: this._onDeleteBook,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    manager: {
      template: "systems/pf1/templates/apps/spellbook-manager.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return game.i18n.localize("PF1.Application.SpellbookManager.Title") + ": " + this.document.name;
  }

  /**
   * @override
   * @hidden
   */
  _getHeaderControls() {
    return [];
  }

  /**
   * @override
   * @hidden
   */
  _canRender(options) {
    if (options.renderContext === "updateActor") {
      // Deny re-rendering if actor is updated but not spells
      if (options.renderData?.system?.spells === undefined) return false;
    }
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const books = this.document.system.spells;
    const bookIds = new Set(Object.keys(this.document.system._source.spells ?? {}));

    const spells = this.document.itemTypes.spell;

    context.books = [];
    for (const bookId of bookIds) {
      const book = books[bookId];
      /*
      let cls = book.class;
      if (cls === "_hd") cls = game.i18n.localize("PF1.HitDie.Abbr.one");
      else if (cls in this.document.classes) cls = this.document.classes[cls].name;
      else cls = "???";
      */

      context.books.push({
        ...book,
        label: book.label,
        spells: spells.filter((s) => s.system._source.spellbook === bookId).length,
        id: bookId,
      });
    }

    const collator = pf1.utils.i18n.sortCollator;
    context.books.sort((a, b) => {
      let rv = collator.compare(a.label, b.label);
      if (rv === 0) rv = collator.compare(a.id, b.id);
      return rv;
    });

    context.freeBookId = this._getAvailableBookId();

    return context;
  }

  /**
   * @internal
   * @param {string} [suggestion]
   * @returns {string}
   */
  _getAvailableBookId(suggestion) {
    const bookIds = new Set(Object.keys(this.document.system._source.spells ?? {}));

    if (suggestion === "_hd") suggestion = "sl";

    if (suggestion) {
      suggestion = this.#getUniformBookId(suggestion);
      if (suggestion?.length >= 2 && !bookIds.has(suggestion)) return suggestion;
    }

    let index = 2;

    let baseName;
    if (suggestion?.length) baseName = suggestion;
    else baseName = "book";

    let bookId = baseName;
    while (bookIds.has(bookId)) {
      bookId = `${baseName}${index++}`;
    }

    return bookId;
  }

  /**
   * @override
   * @hidden
   */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);

    switch (event.target.name) {
      case "bookId":
        event.target.value = this.#getUniformBookId(event.target.value);
        break;
    }
  }

  /**
   * @private
   * @this {SpellbookManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {ReturnType<pf1.documents.ActorPF["update"]> | void}
   */
  static async _onCreateBook(event, target) {
    const templateData = {
      rootId: "create-spellbook",
      fields: {
        string: new foundry.data.fields.StringField(),
      },
      bookId: this._getAvailableBookId(),
      choices: {
        classes: {
          _hd: game.i18n.localize("PF1.HitDie.Abbr.one"),
          ...Object.fromEntries(Object.entries(this.document.classes).map(([id, cls]) => [id, cls.name])),
        },
      },
    };

    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1/templates/dialogs/create-spellbook.hbs",
      templateData,
    );

    const result = await foundry.applications.api.DialogV2.input({
      id: "create-spellbook",
      classes: ["pf1", "create-spellbook"],
      window: {
        title: game.i18n.localize("PF1.Create.Spellbook.Verb") + ": " + this.document.name,
        icon: "fa-solid fa-book",
      },
      content,
      render: (event, app) => {
        const bidEl = app.element.querySelector("[name='bookId']");
        bidEl.addEventListener("change", (event) => {
          /** @type {HTMLInputElement} */
          const input = event.target;
          input.value = this.#getUniformBookId(input.value);
          const validatedId = this._getAvailableBookId(input.value);
          if (validatedId === input.value) {
            input.setCustomValidity("");
          }
          else {
            if (input.value in this.document.system.spells) {
              input.setCustomValidity(game.i18n.format("PF1.Error.SpellbookExists", { book: input.value }));
            }
            else {
              input.setCustomValidity(game.i18n.format("PF1.Error.InvalidIdentifier", { id: input.value }));
            }
          }
          input.reportValidity();
          app.element.querySelector("form").reportValidity();
        });

        // Adjust suggestion based on class selection
        app.element.querySelector("[name='class']").addEventListener("change", (event) => {
          bidEl.placeholder = this._getAvailableBookId(event.target.value);
          bidEl.reportValidity();
          app.element.querySelector("form").reportValidity();
        });
      },
      modal: true,
    });

    if (!result) return; // Cancelled

    result.bookId ||= this._getAvailableBookId(result.class);
    const bookId = this.#getUniformBookId(result.bookId);
    if (!bookId.length) {
      return void ui.notifications.warn("PF1.Error.InvalidIdentifier", { format: { id: bookId } });
    }
    if (bookId in this.document.system.spells) {
      return void ui.notifications.warn("PF1.Error.SpellbookExists", { format: { book: bookId } });
    }

    const spellbookConfig = { hasCantrips: true, class: result.class };
    // Create spell-like spellbook
    if (result.class === "_hd") {
      spellbookConfig.autoSlots = false;
      spellbookConfig.abilityScoreBonusSlots = false;
      spellbookConfig.limitedCantrips = true;
      spellbookConfig.asf = false;
      spellbookConfig.kind = "arcane";
      spellbookConfig.ability = "cha";
      spellbookConfig.casterType = "high";
      spellbookConfig.domainSlotValue = 0;
    }
    else if (result.class?.length) {
      const clsId = this.document.classes[result.class]?._id;
      const casting = this.document.items.get(clsId)?.system.toObject().casting;
      if (casting) {
        spellbookConfig.mode = casting.type || "prepared";
        spellbookConfig.class = result.class;
        spellbookConfig.casterType = casting.progression || "high";
        spellbookConfig.kind = casting.spells || "arcane";
        spellbookConfig.ability = casting.ability || "int";
        spellbookConfig.hasCantrips = casting.cantrips ?? true;
        spellbookConfig.domainSlotValue = casting.domain ?? 1;

        casting.offset ??= 0;
        if (casting.offset !== 0) casting.offset = String(casting.offset);

        spellbookConfig.cl = {
          formula: casting.offset?.length ? String(casting.offset) : "",
        };
      }
    }

    // TODO: Maybe refactor createSpellbook() and use it instead?

    this.document.update(
      { [`system.spells.${bookId}`]: spellbookConfig },
      { pf1: { action: "createSpellbook", bookId } },
    );
  }

  #getUniformBookId(id) {
    return pf1.utils.createTag(id, { allowUpperCase: true, allowUnderScore: false });
  }

  /**
   * @private
   * @this {SpellbookManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onRenameBook(event, target) {
    const { bookId: originalId } = target.dataset;

    const content = document.createElement("div");
    content.append(
      new foundry.data.fields.StringField().toFormGroup(
        { label: "PF1.Identifier", localize: true },
        {
          name: "bookId",
          placeholder: originalId,
          rootId: "rename-spellbook",
          required: true,
        },
      ),
    );

    const result = await foundry.applications.api.DialogV2.input({
      id: "rename-spellbook",
      window: {
        title: game.i18n.format("PF1.RenameWhat", { name: originalId }) + ": " + this.document.name,
        icon: "fa-solid fa-signature",
      },
      classes: ["pf1", "rename-spellbook"],
      content,
      render: (event, app) => {
        app.element.querySelector("[name='bookId']").addEventListener("change", (event) => {
          const input = event.target;
          input.value = this.#getUniformBookId(input.value);
          if (input.value in this.document.system.spells) {
            input.setCustomValidity(game.i18n.format("PF1.Error.SpellbookExists", { book: input.value }));
          }
          else {
            input.setCustomValidity("");
          }
          input.reportValidity();
        });
      },
      modal: true,
    });

    let bookId = result?.bookId;
    if (!bookId?.length) return; // Cancelled

    bookId = this.#getUniformBookId(bookId);
    if (bookId === originalId) return; // Cancelled

    if (!bookId?.length || bookId in this.document.system.spells)
      return void ui.notifications.warn("PF1.Error.InvalidIdentifier", { format: { id: bookId } });

    const bookData = this.document.system.toObject().spells[originalId];
    if (!bookData) throw new Error(`Original book data for "${originalId}" not found!`);

    // Move book data to the new ID
    this.document.update({
      "system.spells": {
        [originalId]: _del,
        [bookId]: bookData,
      },
    });

    // TODO: Also update all linked spells? Query for it?
  }

  /**
   * @private
   * @this {SpellbookManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteBook(event, target) {
    const { bookId } = target.dataset;
    const book = this.document.system.spells[bookId];

    const content = ["<div>", `<p>${game.i18n.localize("PF1.Application.SpellbookManager.DeleteConfirm")}</p>`];
    const associatedSpells = this.document.itemTypes.spell.filter((s) => s.system._source.spellbook === bookId);
    if (associatedSpells.length) {
      content.push(
        `<p>${game.i18n.format("PF1.Application.SpellbookManager.DeleteSideEffects", { count: associatedSpells.length })}</p>`,
      );
    }
    content.push("</div>");

    const confirm = await foundry.applications.api.DialogV2.confirm({
      id: "delete-spellbook",
      window: {
        title: game.i18n.format("PF1.Application.SpellbookManager.DeleteBook", { name: book.label }),
        icon: "fa-solid fa-trash",
      },
      classes: ["pf1", "delete-prompt", "delete-spellbook"],
      content: content.join("\n"),
      modal: true, // Prevent other interactions until this dialog is resolved,
    });

    if (confirm !== true) return;

    this.document.update({ [`system.spells.${bookId}`]: _del });

    this.document.deleteEmbeddedDocuments(
      "Item",
      associatedSpells.map((s) => s.id),
    );
  }

  /**
   * @override
   * @hidden
   */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);

    // Remove unwanted header elements (all but close button)
    for (const el of frame.querySelectorAll("[data-action]")) {
      if (el !== this.window.close) el.remove();
    }

    return frame;
  }
}
