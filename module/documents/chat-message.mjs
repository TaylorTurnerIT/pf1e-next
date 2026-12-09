/**
 * Chat Message document extension
 *
 * Extends `CONFIG.ChatMessage.documentClass`
 *
 * @hideconstructor
 */
export class ChatMessagePF extends foundry.documents.ChatMessage {
  /**
   * Additional templates to load for rendering.
   *
   * @internal
   */
  static TEMPLATES = [
    "systems/pf1-next/templates/chat/parts/message-footer.hbs",
    "systems/pf1-next/templates/chat/parts/gm-description.hbs",
  ];

  /**
   * Replaces all roll data object in a given object with {@link Roll} instances
   *
   * @hidden
   * @private
   * @param {object} maybeRollObject - The object to replace roll data objects with {@link Roll} instances
   * @returns {object} The object with all roll data objects replaced with {@link Roll} instances
   */
  static _initRollObject(maybeRollObject) {
    // If object is an array, map to roll objects
    if (Array.isArray(maybeRollObject)) {
      return maybeRollObject.map((o) => this._initRollObject(o));
    }

    // If this is a roll object, initialize it
    if (maybeRollObject != null && typeof maybeRollObject === "object" && "class" in maybeRollObject) {
      return Roll.fromData(maybeRollObject);
    }

    // If object is a regular object, recurse into it to find roll to initialize
    if (typeof maybeRollObject === "object" && maybeRollObject != null) {
      for (const [k, v] of Object.entries(maybeRollObject)) {
        maybeRollObject[k] = this._initRollObject(v);
      }
    }
    // Return object in which all roll data has been replaced by Roll instances
    return maybeRollObject;
  }

  /**
   * Linked action.
   *
   * @remarks
   * - Null is returned if no action is linked.
   * - Undefined is returned if the linked action is not found.
   *
   * @type {pf1.models.components.Action | null | void}
   */
  get actionSource() {
    const actionId = this.system.action?.id;
    return actionId ? this.itemSource?.actions.get(actionId) : null;
  }

  /**
   * Linked item.
   *
   * @remarks
   * - Null is returned if no item is linked
   * - Undefined if item is not found
   *
   * @type {pf1.documents.ItemPF | null | void}
   */
  get itemSource() {
    const itemId = this.system.item?.id;
    if (itemId) {
      // fromUuidSync(this.system.actor)
      const actor = this.constructor.getSpeakerActor(this.speaker);
      return actor?.items.get(itemId);
    }
    return null;
  }

  /**
   * Associated measured template
   *
   * @deprecated
   * @type {pf1.documents.RegionDocumentPF | pf1.canvas.MeasuredTemplatePF | null}
   */
  get measureTemplate() {
    foundry.utils.logCompatibilityWarning("ChatMessagePF#measureTemplate is deprecated in favor of ChatMessagePF#areaTemplate", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    const templateId = this.system.template;
    if (!templateId) return null;

    return fromUuidSync(templateId) ?? canvas.templates.get(templateId) ?? null;
  }

  /**
   * Associated area template
   *
   * @type {pf1.documents.RegionDocumentPF | null}
   */
  get areaTemplate() {
    const templateId = this.system.template;
    if (!templateId) return null;

    return fromUuidSync(templateId) || null;
  }

  /**
   * Targeted tokens.
   *
   * @type {Array<pf1.canvas.TokenPF>}
   */
  get targets() {
    const targetIds = this.system.targets ?? [];
    if (targetIds.length === 0) return targetIds;

    // Legacy IDs from old messages
    if (/^\w{16}$/.test(targetIds[0])) return canvas.tokens.placeables.filter((o) => targetIds.includes(o.id));

    return targetIds.map((uuid) => fromUuidSync(uuid)?.object).filter((t) => !!t);
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    super.prepareBaseData();

    this._setTitle();
  }

  /**
   * Soft assign chat card title if not present
   *
   * @hidden
   * @internal
   */
  _setTitle() {
    if (this.title) return;

    // Speaker alias or speaker actor name
    const user = this.speaker.alias || ChatMessage.getSpeakerActor(this.speaker)?.name;

    switch (this.type) {
      case "item": {
        const item = this.itemSource;
        if (user) this.title = `${item?.name} – ${user}`;
        else this.title = item?.name;
        break;
      }
      case "action": {
        const item = this.itemSource;
        const action = this.actionSource;

        const title = `${item?.name} (${action?.name})`;
        if (user) this.title = `${title} – ${user}`;
        else this.title = title;
        break;
      }
      case "damage":
      case "check":
        break;
    }
  }

  /**
   * @override
   * @hidden
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    /**
     * An object containing Pathfinder specific rolls for this chat message,
     * with a structure grouping them by their purpose.
     *
     * @type {object}
     */
    this.systemRolls = this.constructor._initRollObject(this.system.rolls ?? {});
  }

  /**
   * Render card content
   *
   * BUG: Happens too late for hooks
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   * @param {object} options - Render options
   * @returns {HTMLElement}
   */
  async renderHTML(options) {
    // Load additional templates needed for rendering
    await foundry.applications.handlebars.loadTemplates(this.constructor.TEMPLATES);
    await pf1.utils.packs.generateSkillCache();

    const html = await super.renderHTML(options);

    // BUG: The following happens too late (after renderChatMessage hook)
    switch (this.type) {
      case "check":
        html.classList.add("basic-check", "pf1");
        break;
      case "damage":
        html.classList.add("damage-card", "pf1");
        break;
      case "item":
        html.classList.add("item-card", "pf1");
        break;
      case "action":
        html.classList.add("action-card", "pf1");
        break;
      default:
        if (this.isRoll) html.classList.add("basic-roll", "pf1");
        break;
    }

    // TODO: Remove this hook when the above classes can be inserted in order
    pf1.utils.internal.callHook("pf1.message.render", this, html);

    return html;
  }

  /**
   * @override
   * @hidden
   * @param {boolean} source - Return source data
   * @param {boolean} clean - Clean the source data of excess data
   * @returns {object} - Raw data
   */
  toObject(source = true, clean = true) {
    const data = super.toObject(source);

    if (clean && data.system) this.system.constructor.pruneData?.(data.system);

    return data;
  }

  /**
   * @override
   * @hidden
   */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);

    const user = game.users.get(userId);

    switch (this.type) {
      case "check":
        this._onCreateCheck(user);
        break;
    }
  }

  /**
   * On Check Message creation
   *
   * @protected
   * @param {User} user - User who created the message
   */
  _onCreateCheck(user) {
    // Only active GM should proceed due to ownership of reference card
    if (!game.user.isActiveGM) return;

    const saveId = this.system.subject?.save;
    if (!saveId) return;

    const { scene: sceneId, token: tokenId } = this.speaker;
    const token = game.scenes.get(sceneId)?.tokens.get(tokenId);
    if (!token) return;

    const refMsg = fromUuidSync(this.system.reference);
    if (!refMsg) return;
    if (!refMsg.system.targets?.length) return; // No targets

    const check = this.rolls[0]?.total;
    if (!Number.isFinite(check)) return;

    // Record the rolled save in the card that prompted it
    // const defenses = refMsg.getFlag("pf1-next", "targetDefense") ?? {};
    // const oldSave = foundry.utils.getProperty(defenses, uuid)?.save?.[saveId];
    // This overwrites the save regardless who did it and why
    // Valid rerolls, GM rolling, etc. make it not viable for enforcement
    refMsg.setFlag("pf1-next", "targetDefense", { [token.uuid]: { save: { [saveId]: check } } });
  }

  /**
   * Provide more contextual roll data to chat message.
   *
   * @override
   * @category Foundry API
   */
  getRollData() {
    const rollData = this.actionSource?.getRollData() ?? this.itemSource?.getRollData() ?? super.getRollData();

    // Apply cached values
    const cfg = this.system?.config;
    if (cfg) {
      if (cfg.cl !== undefined) rollData.cl = cfg.cl;
      if (cfg.sl !== undefined) rollData.sl = cfg.sl;
      if (cfg.critMult !== undefined) rollData.critMult = cfg.critMult;
    }

    pf1.utils.internal.callHook("pf1.message.rollData", this, rollData);

    return rollData;
  }
}
