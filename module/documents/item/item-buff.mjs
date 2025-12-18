import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Buff item
 *
 * More or less ephemeral effects, such as spell buffs.
 *
 * @deprecated
 */
export class ItemBuffPF extends ItemPF {
  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    const itemData = this.system;
    labels.subType = pf1.config.buffTypes[itemData.subType];

    if (this.system.duration) {
      const duration = this.system.duration;
      const unit = pf1.config.effectDurations[duration.units];
      if (duration.units === "turn") {
        labels.duration = game.i18n.format("PF1.Time.Format", { value: 1, unit });
      } else if (duration.units === "combat") {
        labels.duration = pf1.config.effectDurations.combat;
      } else if (unit && duration.value) {
        try {
          // TODO: Durations can be variable, variable durations need to be supported.
          rollData ??= this.getRollData();
          const roll = RollPF.safeRollSync(
            duration.value,
            rollData,
            { formula: duration.value, item: this },
            {},
            { maximize: true }
          );
          let value;
          if (roll.isDeterministic) {
            value = roll.total ?? 0;
          } else {
            value = pf1.utils.formula.simplify(duration.value, rollData);
          }
          labels.duration = game.i18n.format("PF1.Time.Format", { value, unit });
        } catch (e) {
          console.warn(`Error with buff duration formula "${duration.value}"`, this, e);
        }
      }
    }

    return labels;
  }

  /**
   * Duration of the buff in seconds.
   *
   * @internal
   * @deprecated
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive=false] - Directly triggered from user interaction
   * @param {object} [options.rollData] - Roll data
   * @returns {Promise<number|null>} Duration in seconds or null if if it has no duration.
   */
  async getDuration(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemBuffPF#getDuration() is deprecated in favor of BuffModel#getDuration()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.system.getDuration(options);
  }

  /** @inheritDoc */
  async getRawEffectData({ rollData } = {}) {
    const createData = await super.getRawEffectData();

    createData.type = "buff";

    if (this.system.conditions?.length) createData.statuses = [...this.system.conditions];

    // Add buff durations
    const duration = this.system.duration;

    /** @type {pf1.models.ae.AEBaseModel["end"]} */
    let endTiming = this.system.duration.end || "turnStart";

    let seconds;
    if (duration.units === "turn") {
      endTiming = "turnEnd";
      seconds = 0;
    } else if (duration.units === "combat") {
      seconds = undefined;
      endTiming = "combat";
    } else if (duration.value) {
      seconds = await this.getDuration({ rollData });
    }

    if (Number.isFinite(seconds)) {
      createData.duration.seconds = seconds;
    }

    // Record timing
    createData.system ??= {};
    createData.system.end = endTiming;
    createData.system.initiative = game.combat?.initiative;

    return createData;
  }

  /**
   * @override
   * @hidden
   */
  getRollData(options) {
    const result = super.getRollData(options);

    result.item.level = this.system.level;

    return result;
  }

  /**
   * @inheritDoc
   */
  get alignmentChangePriority() {
    switch (this.system.subType) {
      case "perm":
        return 2_100;

      default:
        return 2_200;

      case "temporary":
        return 2_300;
    }
  }
}
