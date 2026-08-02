import { BaseCharacterModel } from "./abstract/base-character-model.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Character actor data model
 *
 * @hideconstructor
 */
export class CharacterModel extends BaseCharacterModel {
  /**
   * @override
   * @hidden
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
      this.parent.prototypeToken.updateSource(tokenUpdate);
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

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
      const level = this.details?.level?.value ?? 0;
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
   * @throws {Error} - If invalid level is provided.
   * @returns {number} - The XP required for next level.
   */
  getLevelExp(level, { rollData = null } = {}) {
    if (!Number.isInteger(level) || !(level >= 0)) throw new Error(`Level "${level}" must be zero or greater integer.`);
    if (level === 0) return 0; // Explicit case for absolute minimum.

    const config = game.settings.get("pf1", "experienceConfig");
    const track = config.track;

    // Preset experience tracks
    const levels = pf1.config.CHARACTER_EXP_LEVELS[track];
    if (levels?.length) {
      // Normal levels
      if (level < levels.length) return levels[level];
      // Otherwise return last possible
      else return levels.at(-1);
    }

    // Custom formula experience track
    let totalXP = 0;
    if (config.custom.formula.length > 0) {
      rollData ??= this.parent.getRollData();
      for (let a = 0; a < level; a++) {
        rollData.level = a + 1;
        const roll = RollPF.safeRollSync(config.custom.formula, rollData);
        totalXP += roll.total;
      }
      delete rollData.level; // Clean-up
    }

    return totalXP;
  }

  /** @inheritDoc */
  _prepareChangeFlags() {
    super._prepareChangeFlags();

    // PCs get EitR always if enabled to any degree
    if (pf1.settings.eitr !== "none") {
      for (const flag of pf1.config.elephantInTheRoom)
        this.parent.changeFlags.add(flag);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Prepare experience data
    const level = this.details.level.value || 1;

    this.details.xp ??= {};

    const maxExp = this.getLevelExp(level);
    this.details.xp.max = maxExp;

    // Experience bar
    const curXp = this.details.xp.value;
    // Maxed out XP needs no math
    if (curXp >= maxExp) {
      this.details.xp.pct = 100;
    }
    else {
      const prior = this.getLevelExp(level - 1 || 0);
      this.details.xp.pct = ((Math.clamp(curXp, prior, maxExp) - prior) / (maxExp - prior)) * 100;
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
        speed = this.attributes?.speed?.land?.total ?? 0;
        break;
      case "fly":
        speed = this.attributes?.speed?.fly?.total ?? 0;
        break;
      case "jump":
        // Jump speed takes the better of land or fly speed
        speed = Math.max(this.attributes?.speed?.land?.total ?? 0, this.attributes?.speed?.fly?.total ?? 0);
        break;
      case "burrow":
        speed = this.attributes?.speed?.burrow?.total ?? 0;
        break;
      case "swim":
        speed = this.attributes?.speed?.swim?.total ?? 0;
        if (speed <= 0) {
          // Special handling for swimming with skill instead of natural speed
          const base = this.attributes?.speed?.land?.total ?? 30;
          Object.assign(moveInfo, pf1.config.tokenRuler.movement.swimSkill);
          speed = Math.floor(base / 5 / 4) * 5;
        }
        break;
      case "climb":
        speed = this.attributes?.speed?.climb?.total ?? 0;
        if (speed <= 0) {
          // Special handling for climbing with skill instead of natural speed
          const base = this.attributes?.speed?.land?.total ?? 30;
          Object.assign(moveInfo, pf1.config.tokenRuler.movement.climbSkill);
          speed = Math.floor(base / 5 / 4) * 5;
        }
        break;
      case "crawl":
        speed = 5;
        break;
    }

    moveInfo.speed ??= speed;

    return moveInfo;
  }

  /** @inheritDoc */
  hasArmorProficiency(item) {
    // Check for item type
    if (item.type !== "equipment" || !item.system.isArmor) return true;

    /** @type {TraitData} */
    const aprof = this.traits?.armorProf;
    if (!aprof) return false;

    // Base proficiency
    if (aprof.total.has(item.baseArmorProficiency)) return true;

    // Base types with custom proficiencies
    if (aprof.custom.size === 0) return false;

    /** @type {string[]} */
    const baseTypes = item.system.baseTypes ?? [];
    return baseTypes.some((type) => aprof.custom.has(type));
  }

  /**
   * @inheritDoc
   *
   * @bug MUST move to base character model so NPCs can have working proficiencies, too.
   * @remarks
   * - Natural attacks incorrectly do not count as proficient.
   */
  hasWeaponProficiency(item, { override = true } = {}) {
    if (override && item.system.proficient) return true; // Explicitly marked as proficient

    /** @type {TraitData} */
    const wprof = this.traits?.weaponProf;
    if (!wprof) return false;

    // Match basic proficiencies, e.g. simple and martial (only present on weapons)
    // TODO: Make the item identify it's own weapon type
    let category;
    if (item.type === "weapon") {
      category = item.subType;
    }
    else if (item.type === "attack") {
      const subtype = item.subType;
      if (subtype === "natural") return true; // Natural weapons are always proficient
      category = subtype === "weapon" ? item.system.weapon?.category : null;
    }
    if (wprof.standard.has(category)) return true;

    // Match base types
    if (wprof.custom.size === 0) return false;
    const baseTypes = item.system.baseTypes ?? [];
    return baseTypes.some((type) => wprof.custom.has(type));
  }
}
