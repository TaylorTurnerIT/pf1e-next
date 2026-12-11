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
      // Reject partial tied-initiative batches if any individual update was filtered/vetoed by a preUpdate hook!
      const expectedBatchIds = turnParkCheck.expectedBatchIds;
      if (Array.isArray(expectedBatchIds) && expectedBatchIds.length > 0) {
        const docIds = new Set(
          (Array.isArray(documents) ? documents : []).map((d) => d?.id ?? d?._id).filter(Boolean),
        );
        const updateIds = new Set(
          (Array.isArray(operation.updates) ? operation.updates : []).map((u) => u?._id).filter(Boolean),
        );
        if (docIds.size === 0 && updateIds.size === 0) return false;
        for (const reqId of expectedBatchIds) {
          if ((docIds.size > 0 && !docIds.has(reqId)) || (updateIds.size > 0 && !updateIds.has(reqId))) {
            return false;
          }
        }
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
