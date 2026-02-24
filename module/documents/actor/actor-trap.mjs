import { ActorPF } from "./actor-pf.mjs";
import { applyChanges } from "./utils/apply-changes.mjs";

export class ActorTrapPF extends ActorPF {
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

    // Spoof size as Medium instead of letting it fail to Fine
    result.size = 4;

    // Spoof range as medium tall creature
    result.range = pf1.documents.actor.ActorPF.getReach();

    // Add item dictionary flags
    result.dFlags = this.itemFlags?.dictionary ?? {};

    // Call hook
    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    if (options.cache) {
      this._rollData = new WeakRef(result);
    }

    return result;
  }

  /**
   * Get the perception modifier for the trap to detect triggers
   *
   * @returns {number} The perception modifier for the trap
   */
  getPerceptionModifier() {
    const triggerType = this.system.trigger.type;
    const visionType = this.system.trigger.vision;

    if (triggerType === "visual") {
      return pf1.config.trapPerceptionModifiers.vision[visionType] ?? 0;
    } else {
      return pf1.config.trapPerceptionModifiers[triggerType] ?? 0;
    }
  }

  /**
   * Roll a perception check for the trap
   *
   * @param {ActorRollOptions} options Options for the roll
   * @returns {Promise<ChatMessage|object|void>} - The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async rollPerception(options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    const rollData = this.getRollData();
    const token = options.token ?? this.token;

    // Add metadata about the skill
    const metadata = { rank: 0 };

    const rollOptions = {
      ...options,
      parts: [`(${this.getPerceptionModifier()})[${game.i18n.localize("PF1.SkillPer")}]`],
      rollData,
      flavor: game.i18n.format("PF1.Check", { type: pf1.config.skills.per.label }),
      // chatTemplateData: { properties: props },
      compendium: { entry: pf1.config.skills.per.journal, type: "JournalEntry" },
      subject: { skill: "per" },
      speaker: ChatMessage.implementation.getSpeaker({ actor: this, token }),
      messageData: {
        system: {
          subject: { skill: "per" },
          config: metadata,
        },
      },
    };

    if (Hooks.call("pf1PreActorRollPerception", this, rollOptions) === false) return;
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
    if (result) Hooks.call("pf1PostActorRollPerception", this, rollOptions, result);

    return result;
  }

  /**
   * Traps do not adjust size automatically
   *
   * @override
   */
  async _updateTokenSize() {}
}
