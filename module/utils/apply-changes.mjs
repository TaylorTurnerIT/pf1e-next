const CACHE = {
  /**
   * Bonus type prioritization map
   *
   * @type {Record<string,number>}
   */
  get TYPE_ORDER() {
    const value = Object.fromEntries(Object.keys(pf1.config.bonusTypes).map((v, i) => [v, i]));
    Object.defineProperty(this, "TYPE_ORDER", { value, writable: false, configurable: false });
    return value;
  },
};

/**
 * @param {pf1.documents.ActorPF} actor - Actor to apply changes to
 * @param {object} [options] - Additional options
 * @param {boolean} [options.simple] - Process only simple changes
 */
export const applyChanges = (actor, { simple = false } = {}) => {
  /** @type {pf1.models.components.Change[]} */
  const changes = actor.changes.filter(
    (change) => change.target?.length && !!pf1.config.buffTargets[change.target]?.simple === simple,
  );

  const targets = getSortChangePriority(actor);
  const targetOrder = Object.fromEntries(targets.map((t, i) => [t, i]));
  const typeOrder = CACHE.TYPE_ORDER;

  /**
   * TODO: Improve ordering logic
   * Currently priority overrides all other considerations, making priority become its own separate processing queue
   * Any alteration of this can however completely break how users use changes.
   *
   * @param {pf1.models.components.Change} a
   * @param {pf1.models.components.Change} b
   * @returns {boolean}
   */
  const _sortChanges = (a, b) => {
    const prio = b.priority - a.priority;
    if (prio !== 0) return prio;

    const targetA = targetOrder[a.target] ?? targetOrder[a.category];
    const targetB = targetOrder[b.target] ?? targetOrder[b.category];
    const tgt = targetA - targetB;
    if (tgt !== 0) return tgt;

    return typeOrder[a.type] - typeOrder[b.type];
  };

  // Organize changes by priority
  changes.sort((a, b) => _sortChanges(a, b));

  if (import.meta.env.DEV) {
    for (const c of changes) {
      const tgt = targetOrder[c.target] ?? targetOrder[c.category];
      if (typeof tgt !== "number") {
        console.warn("Unordered target!", c.target, c.category, c);
      }
    }
  }

  if (!simple) actor._refreshDerivedData();

  // Determine continuous changes
  const continuousChanges = changes.filter((o) => o.continuous === true);

  // Apply all changes
  for (const change of changes) {
    if (actor.changeFlags.has("immuneToMorale") && change.type === "morale") continue;

    const flats = change.getTargets(actor);

    change._safeApplyChange(actor, flats);

    // Apply continuous changes
    for (const cc of continuousChanges) {
      if (cc === change) continue;
      const flats = cc.getTargets(actor);

      cc._safeApplyChange(actor, flats);
    }

    if (!simple) actor._refreshDerivedData();
  }
};

const getSortChangePriority = (actor) => {
  const skillBasePrio = pf1.config.buffTargets.skills.sort + 100;
  /** @type {[string, {sort: number}][]} */
  const skillTargets = actor._skillTargets.map((target, index) => [target, { sort: skillBasePrio + index * 10 }]);
  const buffTargets = Object.entries(pf1.config.buffTargets);
  const targets = [...skillTargets, ...buffTargets]
    .sort(([, { sort: aSort }], [, { sort: bSort }]) => aSort - bSort)
    .map(([target]) => target);

  return targets;
};

/**
 * Get data paths a change target affects
 *
 * @param {pf1.documents.ActorPF} actor - Actor to get data from
 * @param {BuffTarget} target Target (e.g. "ac" or "skills")
 * @param {ModifierType} modifierType Type (e.g. "profane", "untyped", or "dodge"). If undefined, all valid targets will be returned.
 * @param {number} [value]  Value, if known
 * @returns {Array<string>} Array of target paths to modify
 */
export function getChangeFlat(actor, target, modifierType, value) {
  if (target == null) return [];

  const system = actor.system;
  /** @type {string[]} */
  const result = [];

  switch (target) {
    case "mhp":
      result.push("system.attributes.hp.max");
      break;
    case "wounds":
      result.push("system.attributes.wounds.max");
      break;
    case "woundThreshold":
      result.push("system.attributes.wounds.threshold");
      break;
    case "vigor":
      result.push("system.attributes.vigor.max");
      break;
    case "str":
    case "dex":
    case "con":
    case "int":
    case "wis":
    case "cha":
      if (["base", "untypedPerm"].includes(modifierType)) {
        result.push(`system.abilities.${target}.base`);
      }
      result.push(`system.abilities.${target}.total`, `system.abilities.${target}.undrained`);
      break;
    case "~strDrain":
    case "~dexDrain":
    case "~conDrain":
    case "~intDrain":
    case "~wisDrain":
    case "~chaDrain": {
      // Ability drain
      const ablKey = target.slice(1, -5);
      result.push(`system.abilities.${ablKey}.base`, `system.abilities.${ablKey}.total`);
      break;
    }
    case "strPen":
    case "dexPen":
    case "conPen":
    case "intPen":
    case "wisPen":
    case "chaPen": {
      const ablKey = target.slice(0, -3);
      result.push(`system.abilities.${ablKey}.penalty`);
      break;
    }
    case "strMod":
    case "dexMod":
    case "conMod":
    case "intMod":
    case "wisMod":
    case "chaMod":
      result.push(`system.abilities.${target.slice(0, 3)}.mod`);
      break;
    case "carryStr":
      result.push("system.details.carryCapacity.bonus.total");
      break;
    case "carryMult":
      result.push("system.details.carryCapacity.multiplier.total");
      break;
    case "size":
      result.push("system.traits.size.value");
      break;
    case "ageCategory":
      result.push(
        "system.traits.ageCategory.value",
        "system.traits.ageCategory.mental",
        "system.traits.ageCategory.physical",
      );
      break;
    case "ageCategoryMental":
      result.push("system.traits.ageCategory.mental");
      break;
    case "ageCategoryPhysical":
      result.push("system.traits.ageCategory.physical");
      break;
    case "ac":
      result.push("system.attributes.ac.normal.total", "system.attributes.ac.touch.total");

      switch (modifierType) {
        case "dodge":
        case "haste":
          result.push("system.attributes.cmd.total");
          break;
        case "deflection":
        case "circumstance":
        case "insight":
        case "luck":
        case "morale":
        case "profane":
        case "sacred":
          result.push(
            "system.attributes.ac.flatFooted.total",
            "system.attributes.cmd.total",
            "system.attributes.cmd.flatFootedTotal",
          );
          break;
        case undefined:
          result.push(
            "system.attributes.ac.flatFooted.total",
            "system.attributes.cmd.total",
            "system.attributes.cmd.flatFootedTotal",
          );
          break;
        default:
          result.push("system.attributes.ac.flatFooted.total");
          // Other penalties also apply to CMD, but not bonuses
          if (value < 0) {
            result.push("system.attributes.cmd.total", "system.attributes.cmd.flatFootedTotal");
          }
          break;
      }
      break;
    case "aac": {
      const targets = ["system.ac.normal.total"];
      switch (modifierType) {
        case "base":
          targets.push("system.ac.normal.base");
          break;
        case "enh":
          targets.push("system.ac.normal.enh");
          break;
        case undefined:
          targets.push("system.ac.normal.base", "system.ac.normal.enh", "system.ac.normal.misc");
          break;
        default:
          targets.push("system.ac.normal.misc");
          break;
      }
      result.push(...targets);
      break;
    }
    case "sac": {
      const targets = ["system.ac.shield.total"];
      switch (modifierType) {
        case "base":
          targets.push("system.ac.shield.base");
          break;
        case "enh":
          targets.push("system.ac.shield.enh");
          break;
        case undefined:
          targets.push("system.ac.shield.base", "system.ac.shield.enh", "system.ac.shield.misc");
          break;
        default:
          targets.push("system.ac.shield.misc");
          break;
      }
      result.push(...targets);
      break;
    }
    case "nac": {
      const targets = ["system.ac.natural.total"];
      switch (modifierType) {
        case "base":
          targets.push("system.ac.natural.base");
          break;
        case "enh":
          targets.push("system.ac.natural.enh");
          break;
        case undefined:
          targets.push("system.ac.natural.base", "system.ac.natural.enh", "system.ac.natural.misc");
          break;
        default:
          targets.push("system.ac.natural.misc");
          break;
      }
      result.push(...targets);
      break;
    }
    case "tac":
      result.push("system.attributes.ac.touch.total");
      break;
    case "ffac":
      result.push("system.attributes.ac.flatFooted.total");
      break;
    case "ffcmd":
      result.push("system.attributes.cmd.flatFootedTotal");
      break;
    case "bab":
      result.push("system.attributes.bab.total");
      break;
    case "~attackCore":
      result.push("system.attributes.attack.shared");
      break;
    case "attack":
      result.push("system.attributes.attack.general");
      break;
    case "wattack":
      result.push("system.attributes.attack.weapon");
      break;
    case "sattack":
      result.push("system.attributes.attack.spell");
      break;
    case "mattack":
      result.push("system.attributes.attack.melee");
      break;
    case "nattack":
      result.push("system.attributes.attack.natural");
      break;
    case "rattack":
      result.push("system.attributes.attack.ranged");
      break;
    case "tattack":
      result.push("system.attributes.attack.thrown");
      break;
    case "critConfirm":
      result.push("system.attributes.attack.critConfirm");
      break;
    case "allSavingThrows":
      result.push(
        "system.attributes.savingThrows.fort.total",
        "system.attributes.savingThrows.ref.total",
        "system.attributes.savingThrows.will.total",
      );
      break;
    case "fort":
      result.push("system.attributes.savingThrows.fort.total");
      break;
    case "ref":
      result.push("system.attributes.savingThrows.ref.total");
      break;
    case "will":
      result.push("system.attributes.savingThrows.will.total");
      break;
    case "vehicleSave":
      result.push("system.attributes.savingThrows.save.total");
      break;
    case "skills":
      if (!("skills" in system)) return [];

      for (const [skillId, skl] of Object.entries(system.skills)) {
        result.push(`system.skills.${skillId}.mod`);
        if (!skl.subSkills) continue;

        for (const subSkillId of Object.keys(skl.subSkills)) {
          result.push(`system.skills.${skillId}.subSkills.${subSkillId}.mod`);
        }
      }
      break;
    case "unskills":
      if (!("skills" in system)) return [];
      // Untrained skills
      for (const [skillId, skill] of Object.entries(system.skills)) {
        if (skill == null) continue;
        for (const [subSkillId, subskill] of Object.entries(skill.subSkills ?? {})) {
          if (subskill.rank > 0) continue;
          result.push(`system.skills.${skillId}.subSkills.${subSkillId}.mod`);
        }
        if (skill.rank > 0) continue;
        result.push(`system.skills.${skillId}.mod`);
      }
      break;
    case "skill.knowledge":
      if (!("skills" in system)) return [];
      result.push(
        "system.skills.kar.mod",
        "system.skills.kdu.mod",
        "system.skills.ken.mod",
        "system.skills.kge.mod",
        "system.skills.khi.mod",
        "system.skills.klo.mod",
        "system.skills.kna.mod",
        "system.skills.kno.mod",
        "system.skills.kpl.mod",
        "system.skills.kre.mod",
      );
      break;
    case "reach":
      // Natural reach
      result.push("system.traits.reach.total.melee", "system.traits.reach.total.reach");
      break;
    case "strSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "str") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "str") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "dexSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "dex") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "dex") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "conSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "con") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "con") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "intSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "int") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "int") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "wisSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "wis") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "wis") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "chaSkills":
      if (!("skills" in system)) return [];
      for (const [a, skl] of Object.entries(system.skills)) {
        if (skl == null) continue;
        if (skl.ability === "cha") result.push(`system.skills.${a}.mod`);

        if (skl.subSkills != null) {
          for (const [b, subSkl] of Object.entries(skl.subSkills)) {
            if (subSkl != null && subSkl.ability === "cha") result.push(`system.skills.${a}.subSkills.${b}.mod`);
          }
        }
      }
      break;
    case "allChecks":
      result.push(
        "system.abilities.str.checkMod",
        "system.abilities.dex.checkMod",
        "system.abilities.con.checkMod",
        "system.abilities.int.checkMod",
        "system.abilities.wis.checkMod",
        "system.abilities.cha.checkMod",
        ...(system.attributes?.init?.ability ? ["system.attributes.init.total"] : []),
      );
      break;
    case "strChecks":
      result.push(
        "system.abilities.str.checkMod",
        ...(system.attributes?.init?.ability === "str" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "dexChecks":
      result.push(
        "system.abilities.dex.checkMod",
        ...(system.attributes?.init?.ability === "dex" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "conChecks":
      result.push(
        "system.abilities.con.checkMod",
        ...(system.attributes?.init?.ability === "con" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "intChecks":
      result.push(
        "system.abilities.int.checkMod",
        ...(system.attributes?.init?.ability === "int" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "wisChecks":
      result.push(
        "system.abilities.wis.checkMod",
        ...(system.attributes?.init?.ability === "wis" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "chaChecks":
      result.push(
        "system.abilities.cha.checkMod",
        ...(system.attributes?.init?.ability === "cha" ? ["system.attributes.init.total"] : []),
      );
      break;
    case "allSpeeds":
      for (const speedKey of Object.keys(system.attributes?.speed ?? {})) {
        result.push(`system.attributes.speed.${speedKey}.total`);
      }
      // TODO: Support vehicle speeds somewhere
      break;
    case "landSpeed":
      result.push("system.attributes.speed.land.total");
      break;
    case "climbSpeed":
      result.push("system.attributes.speed.climb.total");
      break;
    case "swimSpeed":
      result.push("system.attributes.speed.swim.total");
      break;
    case "burrowSpeed":
      result.push("system.attributes.speed.burrow.total");
      break;
    case "flySpeed":
      result.push("system.attributes.speed.fly.total");
      break;
    case "cmb":
      result.push("system.attributes.cmb.bonus");
      break;
    case "cmd":
      if (["dodge", "haste"].includes(modifierType)) {
        result.push("system.attributes.cmd.total");
        break;
      }
      result.push("system.attributes.cmd.total", "system.attributes.cmd.flatFootedTotal");
      break;
    case "init":
      result.push("system.attributes.init.total");
      break;
    case "acpA":
      result.push("system.attributes.acp.armorBonus");
      break;
    case "acpS":
      result.push("system.attributes.acp.shieldBonus");
      break;
    case "mDexA":
      result.push("system.attributes.mDex.armorBonus");
      break;
    case "mDexS":
      result.push("system.attributes.mDex.shieldBonus");
      break;
    case "spellResist":
      result.push("system.attributes.sr.total");
      break;
    case "damage":
      result.push("system.attributes.damage.general");
      break;
    case "mdamage":
      result.push("system.attributes.damage.meleeAll");
      break;
    case "rdamage":
      result.push("system.attributes.damage.rangedAll");
      break;
    case "wdamage":
      result.push("system.attributes.damage.weapon");
      break;
    case "rwdamage":
      result.push("system.attributes.damage.ranged");
      break;
    case "twdamage":
      result.push("system.attributes.damage.thrown");
      break;
    case "mwdamage":
      result.push("system.attributes.damage.melee");
      break;
    case "ndamage":
      result.push("system.attributes.damage.natural");
      break;
    case "sdamage":
      result.push("system.attributes.damage.spell");
      break;
    case "bonusFeats":
      result.push("system.details.feats.bonus");
      break;
    case "bonusSkillRanks":
      result.push("system.details.skills.bonus");
      break;
    case "concentration": {
      const books = actor.system.spells;
      const bookIds = Object.keys(actor.system._source.spells ?? {});
      for (const bookId of bookIds) {
        const book = books[bookId];
        if (!book) continue;
        result.push(`system.spells.${bookId}.concentration.total`);
      }
      break;
    }
    case "asf":
      result.push("system.asf.base");
      for (const book in actor.system.spells) {
        result.push(`system.spells.${book}.asf.total`);
      }
      break;
    case "cl": {
      const books = actor.system.spells;
      const bookIds = Object.keys(actor.system._source.spells ?? {});
      for (const bookId of bookIds) {
        const book = books[bookId];
        if (!book) continue;
        result.push(`system.spells.${bookId}.cl.total`);
      }
      break;
    }
    case "dc":
      result.push("system.magic.school.all.dc");
      break;
    case "senselv":
      result.push("system.traits.senses.lv.total");
      break;
    case "sensedv":
      result.push("system.traits.senses.dv.total");
      break;
    case "sensets":
      result.push("system.traits.senses.ts.total");
      break;
    case "sensebse":
      result.push("system.traits.senses.bse.total");
      break;
    case "sensebs":
      result.push("system.traits.senses.bs.total");
      break;
    case "sensels":
      result.push("system.traits.senses.ls.total");
      break;
    case "sensetr":
      result.push("system.traits.senses.tr.total");
      break;
    case "sensesc":
      result.push("system.traits.senses.sc.total");
      break;
    case "senseths":
      result.push("system.traits.senses.ths.total");
      break;
  }

  // Complex targets
  const [category, ...parts] = target.split(".");

  switch (category) {
    case "dc":
      // Per school DC target
      // Format: dc.school.ID
      if (parts[0] === "school") {
        const schoolId = parts[1];
        if (schoolId) result.push(`system.magic.school.${schoolId}.dc`);
      }
      break;
    case "cl":
      // Per school CL target
      // Format: cl.school.ID
      if (parts[0] === "school") {
        const schoolId = parts[1];
        if (schoolId) result.push(`system.magic.school.${schoolId}.cl`);
      }
      // Per book caster level target
      // Format: cl.book.ID
      else if (parts[0] === "book") {
        const bookId = parts[1];
        if (bookId) result.push(`system.spells.${bookId}.cl.total`);
      }
      break;
    case "concentration":
      switch (parts[0]) {
        case "action": {
          // Concentration action for all spells
          const actionId = parts[1];
          if (actionId) result.push(`system.magic.concentration.${actionId}`);
          break;
        }
        case "book": {
          // Per book concentration target
          // Format: concentration.book.ID
          const bookId = parts[1];
          if (bookId && bookId in actor.system.spells) result.push(`system.spells.${bookId}.concentration.total`);
          break;
        }
      }
      break;
    case "asf": {
      // Per book arcane spell failure target
      // Format: asf.ID
      const bookId = parts[0];
      if (bookId && "spells" in actor.system) {
        if (bookId in actor.system.spells) {
          result.push(`system.spells.${bookId}.asf.total`);
        }
      }
      break;
    }
    case "skill": {
      if (!("skills" in system)) return [];

      // Format: skill.mainID[.subskillID]
      let sklKey = parts.shift();
      let spread = true; // Affects subskills also?
      if (sklKey[0] === "~") {
        spread = false;
        sklKey = sklKey.slice(1); // Remove prefix
      }

      const skillData = system.skills[sklKey];
      if (!skillData) break;

      const subSklKey = parts.pop();

      if (subSklKey) {
        // Apply to all skills in this tree, including parent
        if (skillData.subSkills?.[subSklKey]) {
          result.push(`system.skills.${sklKey}.subSkills.${subSklKey}.mod`);
        }
      }
      else {
        result.push(`system.skills.${sklKey}.mod`);
        if (spread) {
          for (const subSklKey of Object.keys(skillData.subSkills ?? {})) {
            result.push(`system.skills.${sklKey}.subSkills.${subSklKey}.mod`);
          }
        }
      }
      break;
    }
    case "cmb": {
      const maneuverId = parts[0];
      if (maneuverId) result.push(`system.attributes.cmb.${maneuverId}`);
      break;
    }
    case "skillAction": {
      const [skillId, actionId] = parts;
      result.push(`system.skills.${skillId}.actions.${actionId}`);
      break;
    }
    case "abilityAction": {
      const [abilityId, actionId] = parts;
      result.push(`system.abilities.${abilityId}.${actionId}`);
      break;
    }
  }

  // Call hooks to enable modules to add or adjust the result array
  const hookId = "pf1.change.targets";
  pf1.utils.internal.callOldHook("pf1GetChangeFlat", hookId, false, result, target, modifierType, value, actor);
  pf1.utils.internal.callHook(hookId, target, result, {
    type: modifierType,
    value,
    actor,
  });

  // Return results directly when deprecation is removed
  return result;
}

/**
 * Filter out changes from a set that would be disabled as per stacking rules
 *
 * @param {pf1.models.components.Change[]} changes - An array containing all changes to check. Must be called after they received a value (by {@link pf1.models.components.Change.applyChange()})
 * @returns {pf1.models.components.Change[]} - A list of processed changes, excluding the lower-valued ones inserted (if they don't stack)
 */
export function getHighestChanges(changes) {
  const highest = Object.create(null);

  const bonusTypes = Object.keys(pf1.config.bonusTypes);

  for (const k of bonusTypes) {
    highest[k] = {
      __proto__: null,
      value: 0,
      ids: new Set(),
      highestID: null,
    };
  }

  for (const c of changes) {
    if (typeof c.value !== "number") continue;

    const h = highest[c.type];

    h.ids.add(c._id);
    if (h.value < c.value || !h.highestID) {
      h.value = c.value;
      h.highestID = c._id;
    }
  }

  let type, h;
  for (type of bonusTypes) {
    h = highest[type];

    const isStacking = pf1.config.stackingBonusTypes.has(type);

    changes = changes.filter((c) => {
      if (h.highestID === c._id) return true;
      return !(!isStacking && h.ids.has(c._id));
    });
  }

  return changes;
}
