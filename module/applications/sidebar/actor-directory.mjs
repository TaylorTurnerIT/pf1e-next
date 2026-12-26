import { buildPartyDirectoryViewModel } from "../../ux-next/party/party-sheet-engine.ts";

/**
 * Recursively shallow-clone a Foundry directory folder tree node while hiding specified entry IDs.
 * Never mutates `game.actors.tree` in place.
 *
 * @param {object} node
 * @param {ReadonlySet<string>} hiddenIds
 * @returns {object}
 */
function filterDirectoryTree(node, hiddenIds) {
  if (!node || hiddenIds.size === 0) return node;
  return {
    ...node,
    entries: Array.isArray(node.entries)
      ? node.entries.filter((entry) => entry && !hiddenIds.has(entry.id))
      : [],
    children: Array.isArray(node.children)
      ? node.children.map((child) => filterDirectoryTree(child, hiddenIds))
      : [],
  };
}

/**
 * Build a compact single-line subtitle for a party member row in the Actors sidebar.
 *
 * @param {pf1.documents.ActorPF} actor
 * @returns {string}
 */
function formatMemberSubtitle(actor) {
  const classes = actor.itemTypes?.class ?? [];
  if (classes.length > 0) {
    return classes
      .filter((c) => Number(c.system?.level ?? 0) > 0)
      .map((c) => `${c.name} ${c.system.level}`)
      .join(" / ");
  }
  const lvl = Number(actor.system?.details?.level?.value ?? 0);
  if (Number.isFinite(lvl) && lvl > 0) {
    return _loc("PF1.Party.LevelShort", { level: Math.trunc(lvl) });
  }
  return "";
}

/**
 * Extension of core Actor Directory.
 *
 * Adds:
 * - PF2e-style pinned Party Folder at the top of the Actors sidebar.
 * - Drag-and-drop actors onto the Party Folder to add members (and drag out to remove).
 * - Drag-and-drop items and currency directly onto the Party Folder into the Party Stash.
 * - Dragging the Party Folder header onto a Scene canvas to deploy member tokens.
 * - Right-click context menu options to Add/Remove actors from the active party.
 *
 * Extends `CONFIG.ui.actors`.
 */
export class ActorDirectoryPF extends CONFIG.ui.actors {
  /** @type {boolean} */
  _partyCollapsed = false;

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    renderUpdateKeys: ["name", "img", "ownership", "sort", "folder", "system.members"],
    actions: {
      togglePartyFolder: this._onTogglePartyFolder,
      openPartySheet: this._onOpenPartySheet,
      createParty: this._onCreateParty,
      activateParty: this._onActivateParty,
      restParty: this._onRestParty,
      deployParty: this._onDeployParty,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    directory: {
      ...super.PARTS.directory,
      template: "systems/pf1-next/templates/sidebar/actor-directory.hbs",
    },
  };

  /* -------------------------------------------- */
  /*  Rendering & Context                         */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareDirectoryContext(context, options) {
    await super._prepareDirectoryContext(context, options);

    const activeParty = pf1.utils.party.getActiveParty();
    const stubs = Array.from(this.collection ?? [], (actor) => ({
      id: actor.id,
      uuid: actor.uuid,
      name: actor.name,
      img: actor.img || null,
      type: actor.type,
      subtitle: actor.type === "party" ? "" : formatMemberSubtitle(actor),
      visible: actor.visible,
      memberRefs: actor.type === "party" ? (actor.system?.members ?? []) : undefined,
    }));

    const partyFolder = buildPartyDirectoryViewModel({
      actors: stubs,
      activePartyId: activeParty?.id ?? null,
      isGm: Boolean(game.user?.isGM),
      canCreateParty: Boolean(game.user?.isGM && this._canCreateEntry()),
      collapsed: this._partyCollapsed,
    });

    context.partyFolder = partyFolder;
    if (partyFolder.hiddenActorIds.size > 0 && context.tree) {
      context.tree = filterDirectoryTree(context.tree, partyFolder.hiddenActorIds);
    }
  }

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);

    const partyFolderEl = this.element?.querySelector(".pf1n-party-folder");
    if (!partyFolderEl) return;

    // Bind canvas-deploy drag on the Party Folder header
    const partyHeader = partyFolderEl.querySelector("[data-party-drag-header]");
    if (partyHeader && game.user?.isGM) {
      partyHeader.addEventListener("dragstart", (event) => this._onPartyHeaderDragStart(event));
    }

    // Visual drop-zone highlight on the Party Folder
    partyFolderEl.addEventListener("dragenter", () => partyFolderEl.classList.add("pf1n-drop-target"));
    partyFolderEl.addEventListener("dragleave", (event) => {
      if (!partyFolderEl.contains(event.relatedTarget)) {
        partyFolderEl.classList.remove("pf1n-drop-target");
      }
    });
    partyFolderEl.addEventListener("drop", () => partyFolderEl.classList.remove("pf1n-drop-target"));
  }

  /* -------------------------------------------- */
  /*  Context Menus                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _getEntryContextOptions() {
    const options = super._getEntryContextOptions();

    options.push(
      {
        label: "PF1.Party.AddToParty",
        icon: "fa-solid fa-user-plus",
        visible: (li) => {
          if (!game.user?.isGM) return false;
          const actor = this.collection.get(li.dataset.entryId);
          if (!actor || actor.type === "party") return false;
          const activeParty = pf1.utils.party.getActiveParty();
          return !activeParty || !activeParty.system?.hasMember?.(actor);
        },
        onClick: async (_event, li) => {
          const actor = this.collection.get(li.dataset.entryId);
          if (!actor) return;
          await pf1.utils.party.addActorToActiveParty(actor);
        },
      },
      {
        label: "PF1.Party.RemoveFromParty",
        icon: "fa-solid fa-user-minus",
        visible: (li) => {
          if (!game.user?.isGM) return false;
          const actor = this.collection.get(li.dataset.entryId);
          if (!actor || actor.type === "party") return false;
          const activeParty = pf1.utils.party.getActiveParty();
          return Boolean(activeParty?.system?.hasMember?.(actor));
        },
        onClick: async (_event, li) => {
          const actor = this.collection.get(li.dataset.entryId);
          if (!actor) return;
          await pf1.utils.party.removeActorFromActiveParty(actor);
        },
      },
    );

    return options;
  }

  /* -------------------------------------------- */
  /*  Search Filter                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _onSearchFilter(event, query, rgx, html) {
    super._onSearchFilter(event, query, rgx, html);

    const partyFolderEl = html.querySelector(".pf1n-party-folder");
    if (!partyFolderEl) return;

    if (!query) {
      partyFolderEl.style.display = "";
      partyFolderEl.classList.toggle("expanded", !this._partyCollapsed);
      return;
    }

    const memberEls = Array.from(partyFolderEl.querySelectorAll(".pf1n-party-member"));
    const anyMatch = memberEls.some((el) => el.style.display !== "none");
    partyFolderEl.style.display = anyMatch ? "" : "none";
    if (anyMatch) partyFolderEl.classList.add("expanded");
  }

  /* -------------------------------------------- */
  /*  Drag & Drop                                 */
  /* -------------------------------------------- */

  /**
   * Drag the Party Folder header onto a Scene canvas to deploy member tokens in formation.
   *
   * @param {DragEvent} event
   */
  _onPartyHeaderDragStart(event) {
    const header = event.currentTarget;
    const partyId = header?.dataset?.partyId;
    const partyUuid = header?.dataset?.partyUuid;
    if (!partyId || !partyUuid) return;

    const dragData = {
      type: "Actor",
      id: partyId,
      uuid: partyUuid,
    };
    event.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _onDrop(event) {
    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    if (!dropData?.type) return;

    // HACK: Do not call super
    // problems occur with event.dataTransfer.getData("text/plain") being called multiple times on Chrome
    // Synced with Foundry v14.368

    const partyFolderEl = event.target.closest(".pf1n-party-folder");
    if (partyFolderEl) {
      return this._onDropOnPartyFolder(event, dropData, partyFolderEl);
    }

    const target = event.target.closest(".directory-item") ?? null;
    switch (dropData.type) {
      case pf1.const.dragTypes.currency:
        return this._onCurrencyDrop(event, dropData);
      case "Folder":
        return this._handleDroppedFolder(target, dropData);
      case this.documentName: {
        // Dragging a party member OUT of the Party Folder removes them from the active party
        const actor = await this.documentClass.fromDropData(dropData);
        const activeParty = pf1.utils.party.getActiveParty();
        if (actor && activeParty?.system?.hasMember?.(actor) && game.user?.isGM) {
          await activeParty.system.removeMembers([actor]);
        }
        return this._handleDroppedEntry(target, dropData);
      }
    }
  }

  /**
   * Handle drops directly onto the pinned Party Folder (Actors, Items, Currency).
   *
   * @param {DragEvent} event
   * @param {object} dropData
   * @param {HTMLElement} partyFolderEl
   */
  async _onDropOnPartyFolder(event, dropData, partyFolderEl) {
    const partyId = partyFolderEl.dataset.partyId;
    let party = partyId ? this.collection.get(partyId) : pf1.utils.party.getActiveParty();

    if (dropData.type === pf1.const.dragTypes.currency) {
      if (!party) return;
      return pf1.applications.CurrencyTransfer._onDirectoryDrop(event, dropData, party);
    }

    if (dropData.type === "Actor") {
      if (!game.user?.isGM) return;
      const actor = await this.documentClass.fromDropData(dropData);
      if (!actor) return;

      if (actor.type === "party") {
        await pf1.utils.party.setActiveParty(actor);
        return;
      }

      if (!party) {
        party = await pf1.utils.party.createParty({ activate: true, renderSheet: false });
      }
      if (!party) return;

      await party.system.addMembers([actor]);
      return;
    }

    if (dropData.type === "Item") {
      if (!party || !party.isOwner) return;
      const item = await Item.fromDropData(dropData);
      if (!item || !item.isPhysical) return;
      if (item.actor?.id === party.id) return;

      const itemData = item.toObject();
      delete itemData._id;
      const [created] = await party.createEmbeddedDocuments("Item", [itemData]);
      if (created && item.actor?.isOwner) {
        await item.delete();
      }
    }
  }

  /**
   * @hidden
   * @internal
   * @param {Event} event
   * @param {object} dropData
   * @returns {void}
   */
  _onCurrencyDrop(event, dropData) {
    const target = event.target.closest(".actor[data-entry-id]");
    const actorId = target?.dataset?.entryId;
    const actor = game.actors.get(actorId);
    if (!actor) return;

    return pf1.applications.CurrencyTransfer._onDirectoryDrop(event, dropData, actor);
  }

  /* -------------------------------------------- */
  /*  Party Folder Actions                        */
  /* -------------------------------------------- */

  /**
   * @this {ActorDirectoryPF}
   */
  static _onTogglePartyFolder() {
    this._partyCollapsed = !this._partyCollapsed;
    const el = this.element?.querySelector(".pf1n-party-folder");
    if (el) {
      el.classList.toggle("expanded", !this._partyCollapsed);
      const toggleBtn = el.querySelector("[data-action='togglePartyFolder']");
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-expanded", String(!this._partyCollapsed));
        const icon = toggleBtn.querySelector("i");
        if (icon) {
          icon.classList.toggle("fa-caret-right", this._partyCollapsed);
          icon.classList.toggle("fa-caret-down", !this._partyCollapsed);
        }
      }
    }
  }

  /**
   * @this {ActorDirectoryPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onOpenPartySheet(event, target) {
    event.preventDefault();
    const partyId = target.dataset.partyId ?? target.closest("[data-party-id]")?.dataset.partyId;
    const party = partyId ? this.collection.get(partyId) : pf1.utils.party.getActiveParty();
    party?.sheet?.render(true);
  }

  /**
   * @this {ActorDirectoryPF}
   */
  static async _onCreateParty() {
    if (!game.user?.isGM) return;
    const defaultName = _loc("PF1.Party.DefaultName");
    const name = await foundry.applications.api.DialogV2.prompt({
      window: {
        title: _loc("PF1.Party.CreateNew"),
        icon: "fa-solid fa-users",
      },
      content: `<div class="form-group">
        <label for="pf1n-new-party-name">${_loc("Name")}</label>
        <input id="pf1n-new-party-name" type="text" name="name" value="${foundry.utils.escapeHTML(defaultName)}" autofocus>
      </div>`,
      ok: {
        label: _loc("PF1.Party.CreateNew"),
        icon: "fa-solid fa-plus",
        callback: (_event, button) => button.form?.elements?.name?.value?.trim() || defaultName,
      },
      rejectClose: false,
    });
    if (!name) return;
    await pf1.utils.party.createParty({ name, activate: true, renderSheet: true });
  }

  /**
   * @this {ActorDirectoryPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onActivateParty(event, target) {
    event.preventDefault();
    if (!game.user?.isGM) return;
    const partyId = target.dataset.partyId ?? target.closest("[data-party-id]")?.dataset.partyId;
    if (!partyId) return;
    await pf1.utils.party.setActiveParty(partyId);
  }

  /**
   * @this {ActorDirectoryPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRestParty(event, target) {
    event.preventDefault();
    const partyId = target.dataset.partyId ?? target.closest("[data-party-id]")?.dataset.partyId;
    const party = partyId ? this.collection.get(partyId) : pf1.utils.party.getActiveParty();
    const members = party?.system?.resolvedMembers ?? [];
    if (members.length === 0) {
      ui.notifications?.warn(_loc("PF1.Party.NoMembersToRest"));
      return;
    }
    await pf1.utils.party.rest({ actors: members });
  }

  /**
   * @this {ActorDirectoryPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDeployParty(event, target) {
    event.preventDefault();
    if (!game.user?.isGM) return;
    const scene = canvas?.scene;
    if (!scene) {
      ui.notifications?.warn(_loc("PF1.Party.NoActiveScene"));
      return;
    }
    const partyId = target.dataset.partyId ?? target.closest("[data-party-id]")?.dataset.partyId;
    const party = partyId ? this.collection.get(partyId) : pf1.utils.party.getActiveParty();
    if (!party) return;

    const created = await party.system.deployTokensToScene(scene, { skipExisting: true });
    if (created.length > 0) {
      ui.notifications?.info(_loc("PF1.Party.DeployedTokens", { count: created.length, name: party.name }));
    }
    else {
      ui.notifications?.info(_loc("PF1.Party.AllMembersAlreadyOnScene", { name: party.name }));
    }
  }
}
