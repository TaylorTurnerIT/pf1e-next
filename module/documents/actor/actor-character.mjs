import { BaseCharacterPF } from "./abstract/base-character.mjs";
import { RollPF } from "@dice/roll.mjs";

export class ActorCharacterPF extends BaseCharacterPF {
  /**
   * @internal
   * @override
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const tokenUpdate = {};

    // Link token data by default
    if (data.prototypeToken?.actorLink === undefined) {
      tokenUpdate.actorLink = true;
    }

    // Enable vision by default
    if (game.settings.get("pf1", "characterVision") && data.prototypeToken?.sight?.enabled === undefined) {
      tokenUpdate.sight = { enabled: true };
    }

    if (data.prototypeToken?.disposition === undefined) {
      const disposition = game.settings.get("pf1", "pcDisposition");
      if (disposition !== "NONE") {
        tokenUpdate.disposition = CONST.TOKEN_DISPOSITIONS[disposition];
      }
    }

    if (!foundry.utils.isEmpty(tokenUpdate)) {
      this.prototypeToken.updateSource(tokenUpdate);
    }
  }

  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    // Update experience
    this._updateExp(changed);
  }

  /**
   * Handle relative XP change and constrain it to appropriate minimum value.
   *
   * @protected
   * @param {object} changed - Changed data
   */
  _updateExp(changed) {
    const xpData = changed.system.details?.xp;

    if (xpData?.value <= 0) {
      // Reset XP to minimum possible
      // BUG: This will have stale value if the update changed classes, too
      const level = this.system.details?.level?.value ?? 0;
      xpData.value = level > 0 ? this.getLevelExp(level - 1) : 0;
    }
  }

  /**
   * Amount of experience required to gain next level at specific character level.
   *
   * @example
   * ```js
   * getLevelExp(1); // -> 3000, the XP needed for level 2
   * ```
   *
   * @param {number} level - Desired level to level-up.
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {number} - The XP required for next level.
   * @throws {Error} - If invalid level is provided.
   */
  getLevelExp(level, { rollData = null } = {}) {
    if (!Number.isInteger(level) || !(level >= 0)) throw new Error(`Level "${level}" must be zero or greater integer.`);
    if (level === 0) return 0; // Explicit case for absolute minimum.

    const config = game.settings.get("pf1", "experienceConfig");
    const track = config.track;

    // Preset experience tracks
    if (["fast", "medium", "slow"].includes(track)) {
      const levels = pf1.config.CHARACTER_EXP_LEVELS[track];
      // Normal levels
      if (level < levels.length) return levels[level];
      // Otherwise return last possible
      else return levels.at(-1);
    }

    // Custom formula experience track
    let totalXP = 0;
    if (config.custom.formula.length > 0) {
      rollData ??= this.getRollData();
      for (let a = 0; a < level; a++) {
        rollData.level = a + 1;
        const roll = RollPF.safeRollSync(config.custom.formula, rollData);
        totalXP += roll.total;
      }
      delete rollData.level; // Cleanup
    }

    return totalXP;
  }

  /**
   * @protected
   * @override
   */
  prepareDerivedData() {
    super.prepareDerivedData();
    const actorData = this.system;

    actorData.details ??= {};

    // Prepare experience data
    const level = actorData.details.level?.value || 1;

    actorData.details.xp ??= {};

    const maxExp = this.getLevelExp(level);
    actorData.details.xp.max = maxExp;

    // Experience bar
    const curXp = actorData.details.xp.value;
    // Maxed out XP needs no math
    if (curXp >= maxExp) {
      actorData.details.xp.pct = 100;
    } else {
      const prior = this.getLevelExp(level - 1 || 0);
      actorData.details.xp.pct = ((Math.clamp(curXp, prior, maxExp) - prior) / (maxExp - prior)) * 100;
    }
  }

  /** @inheritDoc */
  getMovement(type) {
    // Map certain conditions to movements
    const typeMap = { prone: "crawl", land: "walk" };
    type = typeMap[type] ?? type;

    const moveInfo = {
      ...pf1.config.tokenRuler.movement.default,
      ...pf1.config.tokenRuler.movement[type],
    };

    let speed = 0;
    switch (type) {
      case "walk":
        speed = this.system.attributes?.speed?.land?.total ?? 0;
        break;
      case "fly":
        speed = this.system.attributes?.speed?.fly?.total ?? 0;
        break;
      case "jump":
        // Jump speed takes the better of land or fly speed
        speed = Math.max(
          this.system.attributes?.speed?.land?.total ?? 0,
          this.system.attributes?.speed?.fly?.total ?? 0
        );
        break;
      case "burrow":
        speed = this.system.attributes?.speed?.burrow?.total ?? 0;
        break;
      case "swim": {
        speed = this.system.attributes?.speed?.swim?.total ?? 0;
        if (speed <= 0) {
          // Special handling for swimming with skill instead of natural speed
          const base = this.system.attributes?.speed?.land?.total ?? 30;
          Object.assign(moveInfo, pf1.config.tokenRuler.movement.swimSkill);
          speed = Math.floor(base / 5 / 4) * 5;
        }
        break;
      }
      case "climb": {
        speed = this.system.attributes?.speed?.climb?.total ?? 0;
        if (speed <= 0) {
          // Special handling for climbing with skill instead of natural speed
          const base = this.system.attributes?.speed?.land?.total ?? 30;
          Object.assign(moveInfo, pf1.config.tokenRuler.movement.climbSkill);
          speed = Math.floor(base / 5 / 4) * 5;
        }
        break;
      }
      case "crawl":
        speed = 5;
        break;
    }

    moveInfo.speed ??= speed;

    return moveInfo;
  }
}
