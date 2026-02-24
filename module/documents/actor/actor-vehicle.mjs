import { ActorPF } from "./actor-pf.mjs";
import { getSourceInfo, getHighestChanges, applyChanges } from "./utils/apply-changes.mjs";

export class ActorVehiclePF extends ActorPF {
  /** @inheritDoc */
  getSourceDetails(path) {
    const sources = super.getSourceDetails(path);

    const baseLabel = game.i18n.localize("PF1.Base");

    // Add base values to certain bonuses
    if (
      [
        "system.attributes.ac.normal.total",
        "system.attributes.ac.touch.total",
        "system.attributes.ac.stopped.total",
        "system.attributes.cmd.total",
        "system.attributes.cmd.stoppedTotal",
      ].includes(path)
    ) {
      sources.push({ name: baseLabel, value: 10 });
    }
  }

  /**
   * @hidden
   * @override
   */
  // eslint-disable-next-line unicorn/no-object-as-default-parameter
  getRollData(options = { refresh: false, cache: true }) {
    const cache = this._rollData?.deref();

    // Return cached data, if applicable
    const skipRefresh = !options.refresh && cache && options.cache;

    const result = { ...(skipRefresh ? cache : pf1.utils.deepClone(this.system)) };

    pf1.utils.rollData.addStatic(result);

    // Clear certain fields if not refreshing
    if (skipRefresh) {
      for (const key of pf1.config.temporaryRollDataFields.actor) {
        delete result[key];
      }
    }

    /* ----------------------------- */
    /* Always add the following data
    /* ----------------------------- */

    // Add combat round, if in combat
    if (game.combats?.viewed) {
      result.combat = {
        round: game.combat.round || 0,
      };
    }

    // Return cached data, if applicable
    if (skipRefresh) return result;

    /* ----------------------------- */
    /* Set the following data on a refresh
      /* ----------------------------- */

    // Set size index
    result.size = Math.clamp(result.traits.size.value, 0, pf1.utils.Size.max);

    // Add item dictionary flags
    result.dFlags = this.itemFlags?.dictionary ?? {};

    // Add range info
    result.range = { melee: 5, reach: 5 };

    // Wound Threshold isn't applicable
    result.attributes.woundThresholds = { level: 0 };

    // Traps don't have ACP
    result.attributes.acp = { attackPenalty: 0 };

    // Call hook
    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    if (options.cache) {
      this._rollData = new WeakRef(result);
    }

    return result;
  }

  /**
   * @remarks - Vehicles don't have weightless currency
   * @override
   * @inheritDoc
   */
  getTotalCurrency({ inLowestDenomination = true } = {}) {
    const total = this.getCurrency("currency", { inLowestDenomination: true });
    return inLowestDenomination ? total : total / pf1.config.currency.standardRate;
  }

  /**
   * Roll a specific saving throw
   *
   * @example
   * await actor.rollSavingThrow("ref", { skipDialog: true, dice: "2d20kh", bonus: "4" });
   *
   * @param {SaveId} savingThrowId Identifier for saving throw type.
   * @param {ActorRollOptions} [options={}] Roll options.
   * @returns {Promise<ChatMessage|object|void>} The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async rollSavingThrow(savingThrowId, options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    // Add contextual notes
    const rollData = this.getRollData();
    const notes = await this.getContextNotesParsed(`savingThrow.${savingThrowId}`, { rollData });

    const parts = [];

    // Get base
    const base = this.system.attributes.savingThrows.save.base;
    if (base) parts.push(`${base}[${game.i18n.localize("PF1.Base")}]`);

    // Add changes
    const changes = this.changes.filter((c) => ["vehicle", savingThrowId].includes(c.target));

    // Get damage bonus
    const changeBonus = getHighestChanges(changes.filter((c) => c.operator !== "set"))
      .filter((c) => c.value)
      .map((c) => ({
        value: c.value,
        source: c.flavor,
      }));

    for (const c of changeBonus) {
      const label = pf1.utils.formula.safeFlair(c.source);
      parts.push(`${c.value}[${label}]`);
    }

    // Roll saving throw
    const properties = [
      {
        header: game.i18n.localize("PF1.ConRes"),
        value: [
          { text: pf1.registry.conditions.get("bleed").name.toLowerCase() },
          { text: game.i18n.localize("PF1.AbilityDamage").toLowerCase() },
          { text: game.i18n.localize("PF1.AbilityDrain").toLowerCase() },
        ],
      },
    ];

    if (notes.length > 0) properties.push({ id: "generic", header: game.i18n.localize("PF1.Notes"), value: notes });
    const label = pf1.config.savingThrows[savingThrowId]?.label;

    const token = options.token ?? this.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: game.i18n.format("PF1.SavingThrowRoll", { save: label }),
      subject: { save: savingThrowId },
      chatTemplateData: { properties },
      properties,
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
    };

    if (Hooks.call("pf1PreActorRollSave", this, rollOptions, savingThrowId) === false) return;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    Hooks.callAll("pf1ActorRollSave", this, result, savingThrowId);

    return result;
  }

  /**
   * Show defenses in chat
   *
   * @param {object} [options={}] Additional options
   * @param {string | null} [options.rollMode=null]   The roll mode to use for the roll; defaults to the user's current preference when `null`.
   * @param {TokenDocument} [options.token] Relevant token if any.
   * @returns {Promise<ChatMessage|undefined>} - Created message
   */
  async displayDefenseCard({ rollMode = null, token } = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }
    const rollData = this.getRollData();

    // Add contextual AC notes
    const acNotes = await this.getContextNotesParsed("ac", { rollData });

    // Add contextual CMD notes
    const cmdNotes = await this.getContextNotesParsed("cmd", { rollData });

    // BUG: No specific saving throw notes are included
    const saveNotes = await this.getContextNotesParsed("allSavingThrows", { rollData });

    // Conditions
    const conditions = {
      bleed: pf1.registry.conditions.get("bleed").name,
      abilityDamage: game.i18n.localize("PF1.AbilityDamage"),
      abilityDrain: game.i18n.localize("PF1.AbilityDrain"),
    };

    // Get actor's token
    token ??= this.token;

    // Create message
    const actorData = this.system;
    const templateData = {
      actor: this,
      name: token?.name ?? this.name,
      tokenUuid: token?.uuid ?? null,
      type: this.system.traits.type,
      ac: {
        normal: actorData.attributes.ac.normal.total,
        touch: actorData.attributes.ac.touch.total,
        stopped: actorData.attributes.ac.stopped.total,
        notes: acNotes,
      },
      cmd: {
        normal: actorData.attributes.cmd.total,
        stopped: actorData.attributes.cmd.stoppedTotal,
        notes: cmdNotes,
      },
      misc: {
        hardness: actorData.traits.hardness,
        conditions,
      },
      saves: {
        save: rollData.attributes?.savingThrows?.save?.total,
        notes: saveNotes,
      },
    };

    rollMode ||= game.settings.get("core", "rollMode");

    const chatData = {
      content: await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/chat/defenses-vehicle.hbs",
        templateData
      ),
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
      rollMode,
      system: {
        subject: { info: "defenses" },
      },
      flags: {
        core: {
          canPopout: true,
        },
      },
    };

    // Apply roll mode
    ChatMessage.implementation.applyRollMode(chatData, rollMode);

    return ChatMessage.implementation.create(chatData);
  }
}
