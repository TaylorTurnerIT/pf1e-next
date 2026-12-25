/**
 * Chat Message actions for chat log and chat popouts
 */
import * as PF1CONST from "../const.mjs";

export class Actions {
  /**
   * `data-action` ID mapping to actual functions
   */
  static map = {
    focusToken: this.onFocusToken,
    // Rolls
    save: this.onRollSave,
    concentration: this.onRollConcentration,
    casterLevel: this.onRollCasterLevel,
    "caster-level-check": this.onRollCasterLevel,
    // Attacks
    applyDamage: this.onApplyDamage,
    recoverAmmo: this.onRecoverAmmo,
    forceRecoverAmmo: this.onRecoverAmmo,
    // Info
    showDefenses: this.onDisplayDefenses,
    toggleDescription: this.onToggleDescription,
    journal: this.onOpenJournal,
    "open-compendium-entry": this.onOpenJournal, // @deprecated - Remove with PF1 v14 at latest.
  };

  /**
   * @internal
   * @param {HTMLElement} elem
   * @returns {pf1.documents.ChatMessagePF | void}
   */
  static _getMessage(elem) {
    const cmId = elem.closest(".chat-message[data-message-id]")?.dataset.messageId;
    return game.messages.get(cmId);
  }

  /**
   * @internal
   * @param {ChatMessage} cm
   * @throws {Error}
   * @returns {pf1.documents.ItemPF}
   */
  static _getLinkedItem(cm) {
    const item = cm.itemSource;
    if (!item) throw new Error("Associated item not found");
    return item;
  }

  /**
   * Get Actor from UUID
   *
   * @internal
   * @param {string} uuid
   * @returns {pf1.documents.ActorPF | void}
   */
  static _getActor(uuid) {
    /** @type {pf1.documents.TokenDocumentPF | pf1.documents.ActorPF} */
    let doc = fromUuidSync(uuid);
    if (doc instanceof TokenDocument) doc = doc.actor;
    return doc;
  }

  /**
   * Get Placeable from UUID
   *
   * @internal
   * @param {string} uuid
   * @returns {pf1.canvas.TokenPF | undefined}
   */
  static _getPlaceable(uuid) {
    return fromUuidSync(uuid)?.object;
  }

  /**
   * Focus Token
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static onFocusToken(event, target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;

    const token = Actions._getPlaceable(uuid);

    if (!token?.actor?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) return;

    const toggle = event.shiftKey;

    if (!toggle || (!token.controlled && toggle)) pf1.utils.chat.panToToken(token);

    // Control the token, too, if owned
    if (token.actor.isOwner) {
      if (token.controlled) {
        if (toggle) token.release();
      }
      else {
        token.control({ releaseOthers: !toggle });
      }
    }
  }

  /**
   * Display Defenses
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async onDisplayDefenses(event, target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;

    const actor = Actions._getActor(uuid);

    try {
      await actor.displayDefenseCard({ messageMode: pf1.const.messageMode.self });
    }
    catch (err) {
      ui.notifications.error("PF1.Error.NoDefenseCard", { localize: true, console: false });
      throw new Error("Could not display defense card", { cause: err });
    }
  }

  /**
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async onRollSave(event, target) {
    const cm = Actions._getMessage(target);

    const saveId = target.dataset.save || target.dataset.savingThrow;
    const dc = cm.system.save?.dc ?? (target.dataset.dc ? parseInt(target.dataset.dc) : undefined);

    // Targeted save
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    if (uuid) {
      const actor = Actions._getActor(uuid);

      // Roll specific actor
      return actor.system.rollSave(saveId, { event, dc, reference: cm.uuid });
    }

    // Roll relevant actors
    const as = target.dataset.as;

    /** @type {pf1.documents.ActorPF[]} */
    let actors;
    // Defense cards want only speaker
    if (as === "speaker") actors = [ChatMessage.getSpeakerActor(cm.speaker)];
    // Otherwise use controlled or configured actor
    else {
      actors = canvas.tokens.controlled.map((t) => t.actor);
      if (actors.length === 0 && game.user.character) actors = [game.user.character];
    }
    actors = actors.filter((a) => !!a);

    if (!actors.length) return void ui.notifications.warn("PF1.Warning.NoActorSelected", { localize: true });

    let noSound = false,
      errored = false;
    for (const actor of actors) {
      actor.system.rollSave(saveId, { event, noSound, dc, reference: cm.uuid }).catch((err) => {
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
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async onToggleDescription(event, target) {
    /** @type {HTMLElement} */
    const msgContent = target.closest(".message-content");
    const content = msgContent.querySelector(".card-content");
    const desc = content.querySelector(".description-body");
    if (desc?.classList.contains("hidden")) {
      desc.classList.toggle("hidden");
    }
    else if (content.classList.contains("hidden")) {
      content.classList.toggle("hidden");
    }
    else {
      // Collapse
      const keepHeader = game.settings.get(PF1CONST.SYSTEM_ID, "keepCardHeader");
      if (keepHeader && desc) desc.classList.toggle("hidden");
      else content.classList.toggle("hidden");
    }

    // Update chat popout size
    const popout = msgContent.closest(".chat-popout");
    foundry.applications.instances.get(popout?.dataset.id)?.setPosition();
  }

  /**
   * Toggle Item&Action Description
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async onApplyDamage(event, target) {
    if (target.disabled) return;
    target.disabled = true;
    try {
      const cm = Actions._getMessage(target);
      if (!cm) return;

      let asNonlethal;
      // Entire attack is nonlethal
      if (cm.system?.config?.nonlethal) asNonlethal = true;

      // Damage instance is nonlethal (e.g. minimum damage rule)
      const tags = new Set(target.dataset.tags?.split(";"));
      if (tags.has("nonlethal")) asNonlethal = true;

      const value = parseInt(target.dataset.value);
      if (Number.isNaN(value)) return void console.warn("Invalid damage value:", value, { button: target });

      const rawRatio = Number(target.dataset.ratio);
      const ratio = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1;

      const attackIndex = parseInt(target.closest("[data-index]")?.dataset.index);
      const attackType = target.dataset.type;

      const attack = cm.systemRolls?.attacks?.[attackIndex];
      const isCritical = attackType === "critical";

      const instances = [];
      const addInstances = (damageRolls) => {
        if (!damageRolls) return;
        for (const dmg of damageRolls) {
          if (!dmg) continue;
          const baseObj = typeof dmg.damageType?.toObject === "function"
            ? dmg.damageType.toObject()
            : (dmg.options?.damageType ? { types: dmg.options.damageType } : { types: ["untyped"] });
          const d = new pf1.models.action.DamagePartModel(baseObj);
          d.value = Number(dmg.total ?? dmg.value ?? 0);
          instances.push(d);
        }
      };

      if (attack) {
        addInstances(attack.damage);
        if (isCritical) addInstances(attack.critDamage);
      }
      else if (cm.type === "damage" && Array.isArray(cm.rolls) && cm.rolls.length > 0) {
        addInstances(cm.rolls);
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
        material: cm.system?.config?.material,
        reference: cm.uuid,
        isCritical,
        critMult: isCritical ? (cm.system?.config?.critMult ?? 0) : 0,
        instances,
        ratio,
        interactive: true,
      };

      await pf1.documents.ActorPF.applyDamage(value, applyDamageOptions);
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Open Journal
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static onOpenJournal(event, target) {
    // .dataset.compendiumEntry is deprecated
    const uuid = target.dataset.uuid || target.dataset.compendiumEntry;
    // .dataset.type is defined sometimes, but we only use journals
    pf1.utils.openJournal(uuid);
  }

  /**
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */

  static async onRollConcentration(event, target) {
    const cm = Actions._getMessage(target);

    const item = Actions._getLinkedItem(cm);
    const profile = item.system.getProfile();

    // TODO: Apply bonuses on card if any
    return profile.system.rollConcentration({
      event,
      item,
      reference: cm.uuid,
      action: "defensive",
    });
  }

  /**
   * Roll Caster Level Check
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async onRollCasterLevel(event, target) {
    const cm = Actions._getMessage(target);

    const item = Actions._getLinkedItem(cm);
    const profile = item.system.getProfile();

    // TODO: Apply bonuses on card (e.g. CL increase in dialog, conditional modifiers, etc.)
    return profile.system.rollCasterLevel({ event, item, reference: cm.uuid });
  }

  /**
   * Recover Ammo
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static onRecoverAmmo(event, target) {
    if (target.disabled || target.dataset.pf1RecoverBusy === "true") return;

    const cm = Actions._getMessage(target);

    const item = Actions._getLinkedItem(cm);
    if (!item?.isOwner) return;

    // Check for recovery state
    const attackIndex = target.closest(".chat-attack")?.dataset.index;
    if (!attackIndex) throw new Error("Attack index not found");

    // Find ammo item
    const ammoId = target.dataset.ammoId || target.closest(".ammo")?.dataset.ammoId;
    const ammoItem = item.actor.items.get(ammoId);
    if (!ammoItem) return void ui.notifications.error("PF1.Error.ItemNotFound", { format: { id: ammoId } });
    if (ammoItem.system.abundant) return; // Abundant is unrecoverable

    const rawQty = target.dataset.ammoQuantity ?? target.closest(".ammo")?.dataset.ammoQuantity ?? 1;
    const ammoQuantity = Number(rawQty);
    if (!Number.isFinite(ammoQuantity) || ammoQuantity <= 0) return; // Zero ammo used

    const recoveryData = cm.getFlag("pf1-next", "ammoRecovery");
    const ammoRecovery = recoveryData?.[attackIndex]?.[ammoId];
    // Backwards compatibility (PF1 v10) with old messages
    if (ammoRecovery?.failed === true) return;
    // Recovered is the number recovered, the rest failed
    if (ammoRecovery?.recovered !== undefined) return;

    target.disabled = true;
    target.dataset.pf1RecoverBusy = "true";

    let chance = 100; // Force recover
    if (target.dataset.action === "recoverAmmo") {
      chance = ammoItem.system.recoverChance ?? 50;
    }

    // (Try to) recover ammo
    let recovered = 0;
    if (chance > 0) {
      for (let i = 0; i < ammoQuantity; i++) {
        const rngResult = foundry.dice.MersenneTwister.random() * 100;
        if (rngResult <= chance) {
          recovered += 1; // BUG: Ignores ammo usage per attack
        }
      }
    }

    const promises = [];

    // Update ammo if any were recovered
    if (recovered > 0) promises.push(ammoItem.addCharges(recovered));

    // Update chat card
    promises.push(cm.setFlag("pf1-next", "ammoRecovery", { [attackIndex]: { [ammoId]: { recovered } } }));

    return Promise.all(promises)
      .then((_) => {
        ui.notifications.info("PF1.AmmoUsage.Recover.Result", { format: { count: recovered } });
      })
      .finally(() => {
        delete target.dataset.pf1RecoverBusy;
        target.disabled = false;
      });
  }
}
