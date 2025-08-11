export class ChatLogPF1 extends CONFIG.ui.chat {
  static DEFAULT_OPTIONS = {
    actions: {
      focusToken: this._onFocusToken,
      // Rolls
      save: this._onRollSave,
      concentration: this._onRollConcentration,
      "caster-level-check": this._onRollCasterLevel,
      // Attacks
      applyDamage: this._onApplyDamage,
      recoverAmmo: this._onRecoverAmmo,
      forceRecoverAmmo: this._onRecoverAmmo,
      // Info
      showDefenses: this._onDisplayDefenses,
      toggleDescription: this._onToggleDescription,
      journal: this._onOpenJournal,
      "open-compendium-entry": this._onOpenJournal, // @deprecated
    },
  };

  /**
   * @internal
   * @param {HTMLElement} elem
   * @returns {ChatMessage|undefined}
   */
  #getMessage(elem) {
    const cmId = elem.closest(".chat-message[data-message-id]")?.dataset.messageId;
    return game.messages.get(cmId);
  }

  /**
   * @internal
   * @param {ChatMessage} cm
   * @returns {Item}
   * @throws {Error}
   */
  #getLinkedItem(cm) {
    const item = cm.itemSource;
    if (!item) throw new Error("Associated item not found");
    return item;
  }

  /**
   * Get Actor from UUID
   *
   * @internal
   * @param {string} uuid
   * @returns {Actor|undefined}
   */
  #getActor(uuid) {
    let doc = fromUuidSync(uuid);
    if (doc instanceof TokenDocument) doc = doc.actor;
    return doc;
  }

  /**
   * Get Placeable from UUID
   *
   * @internal
   * @param {string} uuid
   * @returns {Token|undefined}
   */
  #getPlaceable(uuid) {
    return fromUuidSync(uuid)?.object;
  }

  /**
   * Focus Token
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onFocusToken(event, target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;

    const token = this.#getPlaceable(uuid);

    if (!token?.actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) return;

    const toggle = event.shiftKey;

    if (!toggle || (!token.controlled && toggle)) pf1.utils.chat.panToToken(token);

    // Control the token, too, if owned
    if (token.actor.isOwner) {
      if (token.controlled) {
        if (toggle) token.release();
      } else {
        token.control({ releaseOthers: !toggle });
      }
    }
  }

  /**
   * Display Defenses
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onDisplayDefenses(event, target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;

    const actor = this.#getActor(uuid);

    try {
      await actor.displayDefenseCard({ rollMode: "selfroll" });
    } catch (err) {
      ui.notifications.error("PF1.Error.NoDefenseCard", { localize: true, console: false });
      throw new Error("Could not display defense card", { cause: err });
    }
  }

  /**
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollSave(event, target) {
    const cm = this.#getMessage(target);

    const saveId = target.dataset.save || target.dataset.savingThrow;
    const dc = cm.system.save?.dc ?? (target.dataset.dc ? parseInt(target.dataset.dc) : undefined);

    // Targeted save
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    if (uuid) {
      const actor = this.#getActor(uuid);

      // Roll specific actor
      return actor.rollSavingThrow(saveId, { event, dc, reference: cm.uuid });
    }

    // Roll relevant actors
    const as = target.dataset.as;

    /** @type {ActorPF[]} */
    let actors;
    // Defense cards want only speaker
    if (as === "speaker") actors = [ChatMessage.getSpeakerActor(cm.speaker)];
    // Otherwise use controlled or configured actor
    else {
      actors = canvas.tokens.controlled.map((t) => t.actor);
      if (actors.length == 0 && game.user.character) actors = [game.user.character];
    }
    actors = actors.filter((a) => !!a);

    if (!actors.length) return void ui.notifications.warn("PF1.Warning.NoActorSelected", { localize: true });

    let noSound = false,
      errored = false;
    for (const actor of actors) {
      actor?.rollSavingThrow(saveId, { event, noSound, dc, reference: cm.uuid }).catch((err) => {
        if (!errored) {
          ui.notifications.error("PF1.Error.NoSave", { localize: true, console: false });
          errored = true;
        }
        throw new Error("Failed to roll saving throw", { cause: err });
      });
      // TODO: Update card targets if they exist
      noSound = true;
    }
  }

  /**
   * Toggle Item&Action Description
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onToggleDescription(event, target) {
    const cm = this.#getMessage(target);

    /** @type {HTMLElement} */
    const content = target.closest(".message-content");
    const desc = content.querySelector(".card-content");
    cm._collapsedDescription = desc.classList.toggle("hidden");

    // Update chat popout size
    const popout = content.closest(".chat-popout");
    ui.windows[popout?.dataset.appid]?.setPosition();
  }

  /**
   * Toggle Item&Action Description
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onApplyDamage(event, target) {
    const cm = this.#getMessage(target);

    let asNonlethal;
    if (cm.system.config?.nonlethal) asNonlethal = true;

    const value = parseInt(target.dataset.value);
    if (isNaN(value)) return void console.warn("Invalid damage value:", value, { button: target });

    const attackIndex = parseInt(target.closest("[data-index]")?.dataset.index);
    const attackType = target.dataset.type;

    const attack = cm.systemRolls?.attacks?.[attackIndex];
    const isCritical = attackType === "critical";

    const instances = [];
    const addInstances = (damageRolls) => {
      if (!damageRolls) return;
      for (const dmg of damageRolls) {
        const d = new pf1.models.action.DamagePartModel(dmg.damageType.toObject());
        d.value = dmg.total;
        instances.push(d);
      }
    };

    if (attack) {
      addInstances(attack.damage);
      if (isCritical) addInstances(attack.critDamage);
    }

    const item = cm.itemSource;
    const action = cm.actionSource;

    /** @type {ApplyDamageOptions} */
    const applyDamageOptions = {
      asNonlethal,
      event,
      element: target,
      message: cm,
      item,
      action,
      attackIndex,
      reference: cm.uuid,
      isCritical,
      critMult: isCritical ? (cm.system.config.critMult ?? 0) : 0,
      instances,
      interactive: true,
    };

    await pf1.documents.actor.ActorPF.applyDamage(value, applyDamageOptions);
    target.disabled = false;
  }

  /**
   * Open Journal
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onOpenJournal(event, target) {
    // .dataset.compendiumEntry is deprecated
    const uuid = target.dataset.uuid || target.dataset.compendiumEntry;
    // .dataset.type is defined sometimes, but we only use journals
    pf1.utils.openJournal(uuid);
  }

  /**
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */

  static async _onRollConcentration(event, target) {
    const cm = this.#getMessage(target);

    const item = this.#getLinkedItem(cm);

    // TODO: Apply bonuses on card if any
    return item.actor.rollConcentration(item.system.spellbook, {
      item,
      reference: cm.uuid,
      dc: item.getConcentrationDC("defensive"),
    });
  }

  /**
   * Roll Caster Level Check
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollCasterLevel(event, target) {
    const cm = this.#getMessage(target);

    const item = this.#getLinkedItem(cm);

    // TODO: Apply bonuses on card (e.g. CL increase in dialog, conditional modifiers, etc.)
    return item.actor.rollCL(item.system.spellbook, { item, reference: cm.uuid });
  }

  /**
   * Recover Ammo
   *
   * @this {ChatLogPF1}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRecoverAmmo(event, target) {
    const cm = this.#getMessage(target);

    const item = this.#getLinkedItem(cm);
    if (!item?.isOwner) return;

    // Check for recovery state
    const attackIndex = target.closest(".chat-attack").dataset.index;
    if (!attackIndex) throw new Error("Attack index not found");

    // Find ammo item
    const ammoId = target.dataset.ammoId || target.closest(".ammo")?.dataset.ammoId;
    const ammoItem = item.actor.items.get(ammoId);
    if (!ammoItem) return void ui.notifications.error("PF1.Error.ItemNotFound", { format: { id: ammoId } });
    if (ammoItem.system.abundant) return; // Abundant is unrecoverable

    const ammoQuantity = target.dataset.ammoQuantity || target.closest(".ammo")?.dataset.ammoQuantity || 1;
    if (ammoQuantity == 0) return; // Zero ammo used

    const recoveryData = cm.getFlag("pf1", "ammoRecovery");
    const ammoRecovery = recoveryData?.[attackIndex]?.[ammoId];
    // Backwards compatibility (PF1 v10) with old messages
    if (ammoRecovery?.failed === true) return;
    // Recovered is the number recovered, the rest failed
    if (ammoRecovery?.recovered !== undefined) return;

    let chance = 100; // Force recover
    if (target.dataset.action === "recoverAmmo") {
      chance = ammoItem.system.recoverChance ?? 50;
    }

    // (Try to) recover ammo
    let recovered = 0;
    if (chance > 0) {
      for (let i = 0; i < ammoQuantity; i++) {
        const rngResult = Math.random() * 100;
        if (rngResult <= chance) {
          recovered += 1; // BUG: Ignores ammo usage per attack
        }
      }
    }

    const promises = [];

    // Update ammo if any were recovered
    if (recovered > 0) promises.push(ammoItem.addCharges(recovered));

    // Update chat card
    promises.push(cm.setFlag("pf1", "ammoRecovery", { [attackIndex]: { [ammoId]: { recovered } } }));

    Promise.all(promises).then((_) => {
      ui.notifications.info("PF1.RecoveredAmmo", { format: { count: recovered } });
    });
  }
}
