export class ChatMessagePF extends ChatMessage {
  /**
   * Replaces all roll data object in a given object with {@link Roll} instances
   *
   * @param {object} maybeRollObject - The object to replace roll data objects with {@link Roll} instances
   * @returns {object} The object with all roll data objects replaced with {@link Roll} instances
   * @private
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

    // If object is a regular object, recurse into it to find roll to initialise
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
   * @type {ItemAction|undefined|null}
   */
  get actionSource() {
    const id = this.flags?.pf1?.metadata?.action;
    return id ? this.itemSource?.actions.get(id) : null;
  }

  /**
   * Linked item.
   *
   * @remarks
   * - Null is returned if no item is linked
   * - Undefined if item is not found
   *
   * @type {ItemPF|undefined|null}
   */
  get itemSource() {
    const itemId = this.flags?.pf1?.metadata?.item;
    if (itemId) {
      const actor = this.constructor.getSpeakerActor(this.speaker);
      return actor?.items.get(itemId);
    }
    return null;
  }

  /**
   * Has linked item.
   *
   * @deprecated
   * @type {boolean}
   */
  get hasItemSource() {
    foundry.utils.logCompatibilityWarning(
      "ChatMessagePF.hasItemSource has been deprecated in favor of ChatMessagePF.itemSource",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.flags?.pf1?.metadata?.item !== undefined;
  }

  /**
   * Associated measured template
   *
   * @type {MeasuredTemplatePF|null}
   */
  get measureTemplate() {
    const templateId = this.flags?.pf1?.metadata?.template;
    if (!templateId) return null;

    return fromUuidSync(templateId) ?? canvas.templates.get(templateId) ?? null;
  }

  /**
   * Targeted tokens.
   *
   * @type {Array<TokenPF>}
   */
  get targets() {
    const targetIds = this.flags?.pf1?.metadata?.targets ?? [];
    if (targetIds.length === 0) return targetIds;

    // Legacy IDs from old messages
    if (/^\w{16}$/.test(targetIds[0])) return canvas.tokens.placeables.filter((o) => targetIds.includes(o.id));

    return targetIds.map((uuid) => fromUuidSync(uuid)?.object).filter((t) => !!t);
  }

  /** @inheritDoc */
  prepareDerivedData() {
    super.prepareDerivedData();

    /**
     * An object containing Pathfinder specific rolls for this chat message,
     * with a structure grouping them by their purpose.
     *
     * @type {object}
     */
    this.systemRolls = this.constructor._initRollObject(this.flags?.pf1?.metadata?.rolls ?? {});
  }
}
