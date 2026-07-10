/**
 * Combat Tracker Extension
 *
 * Support system's skip dialog functionality with initiative rolls.
 *
 * @override
 * @hideconstructor
 */
export class CombatTrackerPF extends foundry.applications.sidebar.tabs.CombatTracker {
  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    actions: {
      rollAll: this._onRollAll,
      rollNPC: this._onRollNPC,
      rollInitiative: this._onRollInitiative,
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getEntryContextOptions() {
    const options = super._getEntryContextOptions();

    // HACK: Foundry provides no identifiers for the context menu options
    const reroll = options.find((e) => e.label === "COMBATANT.ACTIONS.Reroll");
    if (!reroll) throw new Error("Could not locate reroll initiative context option");

    // Provide extra data to roll initiative so it behaves like other system rolls.
    reroll.onClick = (event, li) => {
      const combatant = this.viewed.combatants.get(li.dataset.combatantId);
      if (combatant) return this.viewed.rollInitiative([combatant.id], { event, reroll: true });
    };

    return options;
  }

  /**
   * Roll Initiative for All
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollAll(event, target) {
    target.disabled = true;
    try {
      this.viewed.rollAll({ event });
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Roll Initiative for NPCs
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollNPC(event, target) {
    target.disabled = true;
    try {
      this.viewed.rollNPC({ event });
    }
    finally {
      target.disabled = false;
    }
  }

  /**
   * Per-Combatant Roll Initiative
   *
   * @override
   * @hidden
   * @this {CombatTrackerPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollInitiative(event, target) {
    target.disabled = true;
    try {
      const { combatantId } = target.closest("[data-combatant-id]")?.dataset ?? {};
      const combatant = this.viewed?.combatants.get(combatantId);
      if (!combatant) return;

      return this.viewed.rollInitiative([combatant.id], { event });
    }
    finally {
      target.disabled = false;
    }
  }
}
