/**
 * Combat Tracker Extension
 *
 * Support system's skip dialog functionality with initiative rolls.
 *
 * @override
 * @hideconstructor
 */
export class CombatTrackerPF extends foundry.applications.sidebar.tabs.CombatTracker {
  static DEFAULT_OPTIONS = {
    actions: {
      rollAll: this._onRollAll,
      rollNPC: this._onRollNPC,
      rollInitiative: this._onRollInitiative,
    },
  };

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
    } finally {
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
    } finally {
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
    } finally {
      target.disabled = false;
    }
  }
}
