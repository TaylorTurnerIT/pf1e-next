/**
 * Combatant extension.
 *
 * @hideconstructor
 */
export class CombatantPF extends Combatant {
  /**
   * Enforce turn-park liveness at the authoritative embedded write boundary so a Delay or Ready
   * initiative update carrying `combatTurn` aborts before reaching the server if combat already
   * advanced to another round or active combatant.
   *
   * @override
   */
  static async _preUpdateOperation(documents, operation, user) {
    const turnParkCheck = operation?.pf1?.turnParkCheck;
    if (turnParkCheck) {
      const parent = operation.parent;
      const expectedRound = turnParkCheck.expectedRound;
      const expectedActiveCombatantId = turnParkCheck.expectedActiveCombatantId;
      if (
        !parent
        || parent.started === false
        || (expectedRound !== undefined && Number(parent.round ?? 0) !== expectedRound)
        || (expectedActiveCombatantId !== undefined && (parent.combatant?.id ?? null) !== expectedActiveCombatantId)
      ) {
        return false;
      }
    }
    return super._preUpdateOperation(documents, operation, user);
  }

  /**
   * Duplicate combatant with added data.
   *
   * @internal
   * @param {object} data - Override data
   * @param {object} context - Creation context
   * @returns {Promise<Combatant>} - Created combatant
   */
  duplicateWithData(data = {}, context = {}) {
    console.debug("PF1 | Duplicating combatant:", this);
    context.parent ??= this.combat;
    return this.constructor.create(foundry.utils.mergeObject(this.toObject(), data), context);
  }
}
