import { OLD_SKILL_DATA } from "../migration/migration-data.mjs";

/**
 * Get new skill ID from legacy ID
 *
 * @example
 * ```js
 * getSkillId("umd")                      // => "useMagicDevice"
 * getSkillId("prf.dance")                // => "perform.dance"
 * getSkillId("crf.alchemy", {path:true}) // => "craft.subSkills.alchemy"
 * getSkillId("kpl")                      // => "knowledge.planes"
 * getSkillId("ekki")                     // => "ekki"
 * ```
 *
 * @param {string} identifier
 * @param {object} [options] - Additional options
 * @param {boolean} [options.warn]
 * @param {boolean} [options.path] - Get data path instead of skill ID
 * @returns {string}
 */
export function getSkillId(identifier, { warn = true, path = false } = {}) {
  if (!identifier) throw new Error("No skill identifier given!");
  const parts = identifier.split(".");

  if (parts.includes("subSkills")) {
    parts.findSplice((e) => e === "subSkills");
  }

  if (parts.length > 2) throw new Error(`Invalid skill ID "${identifier}"`);

  let skillId = parts.pop();
  let grouping = parts.pop();

  if (grouping) {
    // If there's grouping, we know only about the parent skill
    grouping = OLD_SKILL_DATA[grouping]?.id || grouping;
  }
  else {
    grouping = OLD_SKILL_DATA[skillId]?.grouping; // knowledge skills didn't have grouping yet
    skillId = OLD_SKILL_DATA[skillId]?.id || skillId;
  }

  let nid;
  if (path && grouping)
    nid = [grouping, "subSkills", skillId].join(".");
  else
    nid = [grouping, skillId].filterJoin(".");

  if (nid !== identifier && warn) {
    foundry.utils.logCompatibilityWarning(
      `Skill ID "${identifier}" is deprecated in favor of "${nid}"`,
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+2",
      },
    );
  }

  return nid;
}

/**
 * Replace legacy skill ID paths in formulas
 *
 * @param {string} formula
 */
export function replaceSkillPaths(formula) {
  return formula.replaceAll(/@skill\.(?<skillId>[a-z]+)\./g, (match, p1, offset, string, groups) => {
    const newSkillId = pf1.utils.compat.getSkillId(groups.skillId, { warn: false, path: true });
    if (newSkillId === groups.skillId) return match;
    return `@skill.${newSkillId}.`;
  });
}
