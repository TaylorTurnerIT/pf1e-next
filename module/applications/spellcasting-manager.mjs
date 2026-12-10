const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Simple interface to manage actor spellcasting profiles.
 *
 * @hideconstructor
 */
export class SpellcastingManager extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @type {pf1.documents.ActorPF} */
  get actor() {
    return this.document;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "spellcasting-profile-manager"],
    window: {
      icon: "fa-solid fa-book",
      minimizable: false,
    },
    position: {
      width: 380,
    },
    actions: {
      createProfile: this._onCreateProfile,
      editProfile: this._onEditProfile,
      renameProfile: this._onRenameProfile,
      deleteProfile: this._onDeleteProfile,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    manager: {
      template: "systems/pf1-next/templates/apps/spellcasting-manager.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return _loc("PF1.Application.SpellcastingManager.Title") + ": " + this.actor.name;
  }

  /**
   * @override
   * @hidden
   */
  _getHeaderControls() {
    return [];
  }

  /**
   * @protected
   * @type {foundry.applications.ux.DragDrop}
   */
  get _dragDrop() {
    return this.#DRAGDROP ??= new foundry.applications.ux.DragDrop.implementation({
      dragSelector: ".draggable",
      callbacks: {
        dragstart: this._onDragStart.bind(this),
        drop: this._onDrop.bind(this),
      },
    });
  }

  /** @type {foundry.applications.ux.DragDrop | null} */
  #DRAGDROP = null;

  /**
   * @protected
   * @param {DragEvent} event
   */
  async _onDrop(event) {
    const dropData = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (dropData.type !== "Item") throw new Error(`Invalid document type received: ${dropData.type}`);

    const item = await Item.fromDropData(dropData);
    if (item.type !== "spellcasting") throw new Error(`Invalid item type received: ${item.type}`);

    if (item.actor !== this.actor) throw new Error("Received item from different actor");

    this._onSort(event, item);
  }

  _onSort(event, item) {
    const dropTargetId = event.target.closest("[data-item-id]")?.dataset.itemId;
    if (!dropTargetId) return;

    const target = this.actor.items.get(dropTargetId);

    const siblings = this.actor.itemTypes.spellcasting.filter((sb) => sb.id !== item.id);

    const sortUpdates = foundry.utils.performIntegerSort(item, { target, siblings });
    const updateData = sortUpdates.map((u) => {
      const update = u.update;
      update._id = u.target._id;
      return update;
    });

    return this.actor.updateEmbeddedDocuments("Item", updateData);
  }

  /**
   * @protected
   * @param {DragEvent} event
   */
  _onDragStart(event) {
    const { itemId } = event.target.closest("[data-item-id]").dataset;

    const item = this.actor.items.get(itemId);
    const dragData = item?.toDragData();

    if (dragData) event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
  }

  _onRender(context, options) {
    super._onRender(context, options);

    this._dragDrop.bind(this.window.content);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const profiles = this.actor.itemTypes.spellcasting;
    const spells = this.actor.itemTypes.spell;

    context.profiles = [];
    for (const profile of profiles) {
      const profileId = profile.system.identifier;

      /*
      let cls = profile.system.class;
      if (cls === "_hd") cls = _loc("PF1.HitDie.Abbr.one");
      else if (cls in this.actor.classes) cls = this.actor.classes[cls].name;
      else cls = "???";
      */

      context.profiles.push({
        label: profile.name,
        profileId: profileId,
        itemId: profile.id,
        item: profile,
        cl: profile.system.cl.total,
        spells: spells.filter((s) => s.system.profile === profileId).length,
        sort: profile.sort,
      });
    }

    context.profiles.sort((a, b) => a.sort - b.sort);

    // context.freeProfileId = this._getAvailableProfileId();

    return context;
  }

  /**
   * @internal
   * @param {string} [suggestion]
   * @returns {string}
   */
  _getAvailableProfileId(suggestion) {
    const profileIds = this.profileIds;

    if (suggestion === "_hd") suggestion = "sl";

    if (suggestion) {
      suggestion = this.#getUniformProfileId(suggestion);
      if (suggestion?.length >= 2 && !profileIds.has(suggestion)) return suggestion;
    }

    let index = 2;

    let baseName;
    if (suggestion?.length) baseName = suggestion;
    else baseName = "profile";

    let profileId = baseName;
    while (profileIds.has(profileId)) {
      profileId = `${baseName}${index++}`;
    }

    return profileId;
  }

  _getNameSuggestion(classId) {
    if (classId === "_hd") {
      return _loc("PF1.Spellbooks.spelllike");
    }
    else {
      const cls = this.actor.classes[classId];
      if (cls) return cls.name;
    }
    return "New Profile";
  }

  _getClassImage(classId) {
    const cls = this.actor.classes[classId];
    return this.actor.items.get(cls?._id)?.img;
  }

  /**
   * @override
   * @hidden
   */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);

    switch (event.target.name) {
      case "profileId":
        event.target.value = this.#getUniformProfileId(event.target.value);
        break;
    }
  }

  /**
   * @private
   * @this {SpellcastingManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {ReturnType<pf1.documents.ActorPF["update"]> | void}
   */
  static async _onCreateProfile(event, target) {
    const templateData = {
      id: "create-spellcasting-profile",
      fields: {
        string: new foundry.data.fields.StringField(),
      },
      profileId: this._getAvailableProfileId(),
      profileName: this._getNameSuggestion(),
      choices: {
        classes: [
          { value: "_hd", label: _loc("PF1.HitDie.Abbr.one") },
          ...Object.entries(this.actor.classes).map(([id, cls]) => ({ value: id, label: cls.name })),
        ],
      },
    };

    const content = document.createElement("div");
    content.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/dialogs/create-spellcasting-profile.hbs",
      templateData,
    );

    const result = await foundry.applications.api.DialogV2.input({
      id: "create-spellcasting-profile",
      classes: ["pf1", "create-spellcasting-profile"],
      window: {
        title: _loc("PF1.Create.spellcasting.Verb") + ": " + this.actor.name,
        icon: "fa-solid fa-book",
      },
      content,
      render: (event, app) => {
        const profileNameEl = app.element.querySelector("[name='name']");
        const profileIdEl = app.element.querySelector("[name='id']");
        profileIdEl.addEventListener("change", (event) => {
          /** @type {HTMLInputElement} */
          const input = event.target;
          input.value = this.#getUniformProfileId(input.value);
          const validatedId = this._getAvailableProfileId(input.value);
          if (validatedId === input.value) {
            input.setCustomValidity("");
          }
          else {
            if (this.profileIds.has(input.value)) {
              input.setCustomValidity(_loc("PF1.Error.IdentifierTaken", { id: input.value }));
            }
            else {
              input.setCustomValidity(_loc("PF1.Error.InvalidIdentifier", { id: input.value }));
            }
          }
          input.reportValidity();
          app.element.querySelector("form").reportValidity();
        });

        // Adjust suggestion based on class selection
        app.element.querySelector("[name='class']").addEventListener("change", (event) => {
          profileIdEl.placeholder = this._getAvailableProfileId(event.target.value);
          profileIdEl.reportValidity();
          profileNameEl.placeholder = this._getNameSuggestion(event.target.value);
          app.element.querySelector("form").reportValidity();
        });
      },
      modal: true,
    });

    if (!result) return; // Cancelled

    result.name ||= this._getNameSuggestion(result.class);
    result.id ||= this._getAvailableProfileId(result.class);
    const profileId = this.#getUniformProfileId(result.id);
    if (!profileId.length) {
      return void ui.notifications.warn("PF1.Error.InvalidIdentifier", { format: { id: profileId } });
    }
    if (this.profileIds.has(profileId)) {
      return void ui.notifications.warn("PF1.Error.IdentifierTaken", { format: { id: profileId } });
    }

    const itemData = {
      name: result.name,
      type: "spellcasting",
      img: this._getClassImage(result.class),
      sort: Math.max(0, ...this.actor.itemTypes.spellcasting.map((sc) => sc.sort)) + CONST.SORT_INTEGER_DENSITY,
      system: {
        identifier: profileId,
        cantrips: {
          enabled: true,
        },
        class: result.class,
      },
    };

    // Create spell-like profile
    if (result.class === "_hd") {
      itemData.flags = {
        "pf1-next": {
          isSpellLike: true,
        },
      };
      foundry.utils.mergeObject(itemData.system, {
        slots: {
          auto: false,
          ability: false,
          domain: 0,
        },
        cantrips: { limited: true },
        asf: { enabled: false },
        kind: "arcane",
        ability: "cha",
        casterType: "high",
        noAbilityLimit: true,
      });
    }
    else if (result.class?.length) {
      const clsId = this.actor.classes[result.class]?._id;
      const casting = this.actor.items.get(clsId)?.system.toObject().casting;
      if (clsId) {
        itemData.flags = {
          "pf1-next": {
            isSpellLike: false,
            sourceClassId: clsId,
          },
        };
      }
      if (casting) {
        foundry.utils.mergeObject(itemData.system, {
          type: casting.type || "prepared",
          class: result.class,
          scale: casting.progression || "high",
          kind: casting.spells || "arcane",
          ability: casting.ability || "int",
          cantrips: {
            enabled: casting.cantrips ?? true,
          },
          slots: {
            domain: casting.domain ?? 1,
          },
        });

        casting.offset ??= 0;
        if (casting.offset !== 0) casting.offset = String(casting.offset);

        foundry.utils.mergeObject(itemData.system, {
          cl: {
            formula: casting.offset?.length ? String(casting.offset) : "",
          },
        });
      }
    }

    return Item.create(itemData, { parent: this.actor, pf1: { action: "createSpellcastingProfile", profileId: profileId } });
  }

  #getUniformProfileId(id) {
    return pf1.utils.createTag(id, { allowUpperCase: true, allowUnderScore: false });
  }

  /**
   * @private
   * @this {SpellcastingManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditProfile(event, target) {
    event.preventDefault();
    event.stopPropagation();

    this.actor.items.get(target.dataset.itemId).sheet.render(true);
  }

  /**
   * Rename profile ID
   *
   * @private
   * @this {SpellcastingManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRenameProfile(event, target) {
    const disallowed = new Set(this.actor.itemTypes.spellcasting.map((sc) => sc.system.identifier));

    const { itemId } = target.dataset;
    const profile = this.actor.items.get(itemId);
    const oldId = profile.system.identifier;
    disallowed.delete(oldId);

    const idField = new pf1.models.fields.SlugField();

    const newId = await foundry.applications.api.DialogV2.prompt({
      id: "rename-spellcasting-profile-{id}",
      classes: ["pf1", "rename-spellcasting-profile"],
      window: {
        title: _loc("PF1.Application.SpellcastingManager.RenameID.Title", { name: profile.name }),
        icon: "fa-regular fa-id-card",
      },
      content: idField.toFormGroup({
        label: _loc("PF1.Application.SpellcastingManager.RenameID.Label"),
        hint: _loc("PF1.Application.SpellcastingManager.RenameID.Hint"),
      }, {
        name: "name",
        value: oldId,
        placeholder: oldId,
        required: true,
      }).outerHTML,
      render: (event, app) => {
        const form = app.window.content.querySelector("form");
        const btn = [...form.elements].find((e) => e.tagName === "BUTTON");
        form.addEventListener("change", () => {
          const valid = form.reportValidity();
          form.elements.name.value = idField.conform(form.elements.name.value);
          btn.disabled = !valid;
        });
        // Aggressively conform new ID
        form.elements.name.addEventListener("input", (event) => {
          event.target.value = idField.conform(event.target.value);
          btn.disabled = disallowed.has(event.target.value) || event.target.value.length === 0;
        });
      },
      ok: {
        callback: (event, button, app) => {
          const form = app.window.content.querySelector("form");
          const newId = idField.conform(form.elements.name.value);
          if (disallowed.has(newId)) throw new Error(`New ID "${newId}" conflicts with existing ID(s); aborting submit!`);
          return newId;
        },
      },
      modal: true,
    });

    // Cancelled
    if (!newId) return;
    if (newId === oldId) return;

    // Should be impossible due to earlier check, but sanity check just in case
    if (disallowed.has(newId)) throw new Error(`New profile ID "${newId}" conflicts with existing ID(s); aborting!`);

    const updates = this.actor.itemTypes.spell
      .filter((s) => s.system.profile === oldId)
      .map((s) => ({ _id: s.id, system: { profile: newId } }));

    updates.unshift({
      _id: profile.id,
      system: { identifier: newId },
    });

    return this.actor.updateEmbeddedDocuments("Item", updates);
  }

  /**
   * @private
   * @this {SpellcastingManager}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeleteProfile(event, target) {
    const { itemId } = target.dataset;
    /** @type {pf1.documents.ItemPF<pf1.models.item.SpellcastingModel>} */
    const profile = this.actor.items.get(itemId);
    const profileId = profile.system.identifier;

    const content = ["<div>", `<p>${_loc("PF1.Application.SpellcastingManager.DeleteConfirm")}</p>`];
    const associatedSpells = this.actor.itemTypes.spell.filter((s) => s.system.profile === profileId);
    if (associatedSpells.length) {
      content.push(
        `<p>${_loc("PF1.Application.SpellcastingManager.DeleteSideEffects", { count: associatedSpells.length })}</p>`,
      );
    }
    content.push("</div>");

    const confirm = await foundry.applications.api.DialogV2.confirm({
      id: "delete-spellcasting-profile",
      classes: ["pf1", "delete-prompt", "delete-spellcasting-profile"],
      window: {
        title: _loc("PF1.Application.SpellcastingManager.DeleteProfile", { name: `${profile.name} [${profileId}]` }),
        icon: "fa-solid fa-trash",
      },
      content: content.join("\n"),
      modal: true, // Prevent other interactions until this dialog is resolved,
    });

    if (confirm !== true) return;

    this.actor.deleteEmbeddedDocuments(
      "Item",
      [profile.id, ...associatedSpells.map((s) => s.id)],
    );
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    return buttons.filter((button) => !["importDocument", "copyUuid"].includes(button.action));
  }

  get profileIds() {
    return new Set(this.actor.itemTypes.spellcasting.map((s) => s.system.identifier));
  }
}
