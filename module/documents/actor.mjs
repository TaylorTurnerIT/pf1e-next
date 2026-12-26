import * as PF1CONST from "../const.mjs";
import { RollPF } from "@dice/roll.mjs";
import { DEFAULT_TOKEN_SPATIAL_REGISTRY } from "@root/combat-next/aura-manager.ts";
import {
  escalateCondition,
  getCreatureTypeImmunities,
  resolveConditionId,
} from "@root/combat-next/conditions-next.ts";
import {
  drainTempHpByPriority,
} from "@root/combat-next/hp-adjustment.ts";
import {
  evaluateHpStateTransition,
  evaluateNonlethalThresholdWithTemp,
  extractActorLifeState,
} from "@root/combat-next/hp-state-machine.ts";
import {
  buildFoundryFlagMapReplacePatch,
  encodeFoundryFlagKey,
  extractActorDefenses,
} from "@root/combat-next/target-defense-adapter.ts";
import {
  collectDenyDexCauses,
  effectiveDenyDex,
  flatFootedDeniesDex,
  hasEffectiveDexZeroCause,
  hasUncannyDodge,
} from "@root/engine/deny-dex.ts";
import {
  BonusLedger,
} from "@root/engine/bonus-ledger.ts";
import {
  DEFAULT_ACTOR_PREPARATION_PIPELINE,
  abilityTypeToAuraPowerType,
  extractPipelineItemMetadata,
  isSuppressedByAntimagicField,
  normalizeAbilityType,
  resolveIncomingDamage,
} from "@root/rules/index.ts";

/* Modified by PF1e-Next (2026-12-25): wired non-breaking actor.pf1eNext 5-stage preparation hook,
 * live Stage-3/Stage-4 `system.rules` delta projection onto `actor.system.*` with legacy-change
 * deduplication and idempotent re-prepare rollback, RE-006 pre-evaluated negative AC tracking,
 * server-side resolveDamageDefenses seam, and token-scoped Antimagic Field suppression. */

const PF1_NEXT_SKILL_CODE_TO_CANON = Object.freeze({
  acr: "acrobatics",
  apr: "appraise",
  art: "artistry",
  blf: "bluff",
  clm: "climb",
  crf: "craft",
  dip: "diplomacy",
  dev: "disable_device",
  dis: "disguise",
  esc: "escape_artist",
  fly: "fly",
  han: "handle_animal",
  hea: "heal",
  int: "intimidate",
  kar: "knowledge_arcana",
  kdu: "knowledge_dungeoneering",
  ken: "knowledge_engineering",
  kge: "knowledge_geography",
  khi: "knowledge_history",
  klo: "knowledge_local",
  kna: "knowledge_nature",
  kno: "knowledge",
  kpl: "knowledge_planes",
  kre: "knowledge_religion",
  lin: "linguistics",
  lor: "lore",
  per: "perception",
  prf: "perform",
  pro: "profession",
  rid: "ride",
  sen: "sense_motive",
  slt: "sleight_of_hand",
  spl: "spellcraft",
  ste: "stealth",
  sur: "survival",
  swm: "swim",
  umd: "use_magic_device",
});

const PF1_NEXT_LEGACY_CHANGE_TYPE_MAP = Object.freeze({
  untyped: "untyped",
  untypedPerm: "untyped",
  base: "untyped",
  enh: "enhancement",
  enhancement: "enhancement",
  inherent: "inherent",
  resist: "resistance",
  resistance: "resistance",
  deflection: "deflection",
  dodge: "dodge",
  armor: "armor",
  shield: "shield",
  natural: "naturalArmor",
  naturalArmor: "naturalArmor",
  morale: "morale",
  luck: "luck",
  sacred: "sacred",
  profane: "profane",
  insight: "insight",
  competence: "competence",
  alchemical: "alchemical",
  circumstance: "circumstance",
  racial: "racial",
  size: "size",
  trait: "trait",
  penalty: "penalty",
});

const PF1_NEXT_ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const PF1_NEXT_ABILITY_KEY_SET = new Set(PF1_NEXT_ABILITY_KEYS);

function canonicalizeProjectionSelector(rawSelector) {
  const s = String(rawSelector ?? "").trim().toLowerCase();
  if (!s) return "";
  if (s === "allsavingthrows" || s === "allsaves" || s === "all_saves" || s === "saves") return "all-saves";
  if (s === "save:fort" || s === "fortitude") return "fort";
  if (s === "save:ref" || s === "reflex") return "ref";
  if (s === "save:will") return "will";
  if (s === "initiative") return "init";
  if (s === "allattacks" || s === "all-attacks" || s === "all_attacks") return "attack";
  if (s === "mattack" || s === "melee_attack" || s === "attack:melee") return "melee-attack";
  if (s === "rattack" || s === "ranged_attack" || s === "attack:ranged") return "ranged-attack";
  if (s === "wdamage") return "damage";
  if (s === "mdamage" || s === "melee_damage" || s === "damage:melee") return "melee-damage";
  if (s === "rdamage" || s === "ranged_damage" || s === "damage:ranged") return "ranged-damage";
  if (s === "ac:normal" || s === "ac_normal") return "ac-normal";
  if (s === "ac:touch" || s === "touch" || s === "touchac" || s === "touch_ac") return "ac-touch";
  if (s === "ac:ff" || s === "ac:flat-footed" || s === "flat-footed" || s === "flatfooted") return "ac-ff";
  if (s === "cmd:ff" || s === "cmd:flat-footed" || s === "cmd_ff") return "cmd-ff";
  if (s === "all_skills" || s === "allskills" || s === "skills") return "all-skills";
  if (s.startsWith("skill:")) {
    const rest = s.slice("skill:".length);
    return `skill:${PF1_NEXT_SKILL_CODE_TO_CANON[rest] ?? rest}`;
  }
  if (s.startsWith("skill.")) {
    const rest = s.slice("skill.".length);
    return `skill:${PF1_NEXT_SKILL_CODE_TO_CANON[rest] ?? rest}`;
  }
  return s;
}

function getExplicitAuthoringRules(item) {
  const flagRules = Array.isArray(item?.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
  const sysRules = Array.isArray(item?.system?.rules) ? item.system.rules : [];
  if (flagRules.length === 0 && sysRules.length === 0) return [];
  if (flagRules.length === 0) return sysRules;
  if (sysRules.length === 0) return flagRules;

  const merged = [];
  const seenIds = new Set();
  for (const r of flagRules) {
    if (!r) continue;
    const id = typeof r.id === "string" && r.id.length > 0 ? r.id : null;
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(r);
  }
  for (const r of sysRules) {
    if (!r) continue;
    const id = typeof r.id === "string" && r.id.length > 0 ? r.id : null;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    merged.push(r);
  }
  return merged;
}

function getItemLegacyChangeList(item) {
  const raw = item?.system?.changes;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    if (typeof raw[Symbol.iterator] === "function") return Array.from(raw);
    return Object.values(raw);
  }
  const docChanges = item?.changes;
  if (Array.isArray(docChanges)) return docChanges;
  if (docChanges && typeof docChanges[Symbol.iterator] === "function") return Array.from(docChanges);
  return [];
}

function legacyChangeTargetToSelectors(rawTarget) {
  const t = String(rawTarget ?? "").trim();
  if (!t) return [];
  switch (t) {
    case "str":
    case "dex":
    case "con":
    case "int":
    case "wis":
    case "cha":
      return [t];
    case "ac":
    case "aac":
    case "sac":
    case "nac":
      return ["ac", "ac-normal", "ac-touch", "ac-ff"];
    case "allSavingThrows":
      return ["all-saves", "fort", "ref", "will"];
    case "fort":
    case "ref":
    case "will":
      return [t];
    case "init":
      return ["init"];
    case "cmb":
      return ["cmb"];
    case "cmd":
      return ["cmd", "cmd-ff"];
    case "attack":
      return ["attack", "melee-attack", "ranged-attack"];
    case "mattack":
    case "melee-attack":
      return ["melee-attack"];
    case "rattack":
    case "ranged-attack":
      return ["ranged-attack"];
    case "damage":
    case "wdamage":
      return ["damage", "melee-damage", "ranged-damage"];
    case "mdamage":
    case "melee-damage":
      return ["melee-damage"];
    case "rdamage":
    case "ranged-damage":
      return ["ranged-damage"];
    case "skills":
      return ["all-skills"];
    default:
      if (t.startsWith("skill.")) {
        const sub = t.slice("skill.".length).trim().toLowerCase();
        const canon = PF1_NEXT_SKILL_CODE_TO_CANON[sub] ?? sub;
        return canon === sub ? [`skill:${sub}`] : [`skill:${sub}`, `skill:${canon}`];
      }
      return [canonicalizeProjectionSelector(t)].filter(Boolean);
  }
}

function legacyChangeToBaselineRule(item, ch, index) {
  if (!ch || typeof ch !== "object") return null;
  let val = Number(ch.value);
  if (!Number.isFinite(val) && ch.formula !== undefined && ch.formula !== "") {
    const parsed = Number(String(ch.formula).trim());
    if (Number.isFinite(parsed)) val = parsed;
  }
  if (!Number.isFinite(val) || val === 0) return null;
  val = Math.trunc(val);
  const target = String(ch.target ?? "").trim();
  if (!target) return null;
  const rawType = String(ch.type ?? "untyped").trim();
  let bonusType = PF1_NEXT_LEGACY_CHANGE_TYPE_MAP[rawType] ?? "untyped";
  if (val < 0 && bonusType === "untyped") bonusType = "penalty";

  let selector;
  switch (target) {
    case "str":
    case "dex":
    case "con":
    case "int":
    case "wis":
    case "cha":
    case "fort":
    case "ref":
    case "will":
    case "init":
    case "cmb":
    case "cmd":
    case "attack":
    case "damage":
      selector = target;
      break;
    case "ac":
      selector = "ac";
      break;
    case "aac":
      selector = "ac";
      if (rawType === "base" || rawType === "untyped") bonusType = "armor";
      else if (rawType === "enh" || rawType === "enhancement") bonusType = "armorEnhancement";
      break;
    case "sac":
      selector = "ac";
      if (rawType === "base" || rawType === "untyped") bonusType = "shield";
      else if (rawType === "enh" || rawType === "enhancement") bonusType = "shieldEnhancement";
      break;
    case "nac":
      selector = "ac";
      bonusType = (rawType === "enh" || rawType === "enhancement") ? "naturalArmorEnhancement" : "naturalArmor";
      break;
    case "allSavingThrows":
      selector = "all-saves";
      break;
    case "mattack":
    case "melee-attack":
      selector = "melee-attack";
      break;
    case "rattack":
    case "ranged-attack":
      selector = "ranged-attack";
      break;
    case "wdamage":
      selector = "damage";
      break;
    case "mdamage":
    case "melee-damage":
      selector = "melee-damage";
      break;
    case "rdamage":
    case "ranged-damage":
      selector = "ranged-damage";
      break;
    case "skills":
      selector = "all-skills";
      break;
    default:
      if (target.startsWith("skill.")) {
        const sub = target.slice("skill.".length).trim().toLowerCase();
        selector = `skill:${PF1_NEXT_SKILL_CODE_TO_CANON[sub] ?? sub}`;
      }
      else {
        return null;
      }
      break;
  }

  return {
    key: "FlatModifier",
    selector,
    value: val,
    bonusType,
    sourceTag: `legacy-change:${item.id ?? item.name ?? "item"}:${target}:${index}`,
    label: String(item.name ?? "Item"),
  };
}

function revertPf1eNextSystemProjection(actor) {
  const snapshot = actor?._pf1eNextProjectionSnapshot;
  if (Array.isArray(snapshot)) {
    for (let i = snapshot.length - 1; i >= 0; i -= 1) {
      const rec = snapshot[i];
      if (!rec?.obj) continue;
      if (rec.hadOwn) {
        rec.obj[rec.key] = rec.prev;
      }
      else {
        delete rec.obj[rec.key];
      }
    }
  }
  actor._pf1eNextProjectionSnapshot = null;
  actor._pf1eNextProjectedDeltas = null;
}

function projectPf1eNextRulesOntoActorSystem(actor, context) {
  const {
    nonSkillView,
    rulesetVariant,
    baseAbilities,
    abilityDamage,
    abilityPenalty,
    sizeKey,
    stature,
    level,
    bab,
    baseSaves,
    classes,
    knownSkills,
    energyDrain,
    armorMaxDex,
    equippedArmors,
    loseDexToAC,
    denyDexCauses,
    hasUncannyDodgeFlag,
    pipelineConditions,
    inAntimagicField,
    rollOptionToggles,
    storedChoices,
    baseRollContextValues,
    legacySuppressedItemIds,
  } = context;

  const sys = actor?.system;
  if (!sys || typeof sys !== "object") return null;

  const unmirroredRuleItems = [];
  const legacyBaselineRules = [];
  let hasAnyProjectableRule = false;

  if (actor.items) {
    for (const item of nonSkillView.items) {
      const extracted = extractPipelineItemMetadata(item, nonSkillView);
      const legacyChanges = getItemLegacyChangeList(item);
      const itemId = String(item?.id ?? item?._id ?? "");
      const isLegacySuppressedByAmf = inAntimagicField && legacySuppressedItemIds.has(itemId);

      if (extracted.enabled && !isLegacySuppressedByAmf && legacyChanges.length > 0) {
        for (let cIdx = 0; cIdx < legacyChanges.length; cIdx += 1) {
          const rule = legacyChangeToBaselineRule(item, legacyChanges[cIdx], cIdx);
          if (rule) legacyBaselineRules.push(rule);
        }
      }

      const explicitRules = getExplicitAuthoringRules(item);
      if (explicitRules.length === 0 || !extracted.enabled) continue;

      const mirroredSelectors = new Set();
      for (const ch of legacyChanges) {
        for (const sel of legacyChangeTargetToSelectors(ch?.target)) {
          mirroredSelectors.add(sel);
        }
      }

      const unmirroredRules = [];
      for (const rule of explicitRules) {
        if (!rule || rule.ignored) continue;
        switch (rule.key) {
          case "FlatModifier": {
            const rawSels = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
            const keptSels = rawSels.filter((sel) => {
              const canon = canonicalizeProjectionSelector(sel);
              if (!canon) return false;
              return !mirroredSelectors.has(canon);
            });
            if (keptSels.length === 0) break;
            hasAnyProjectableRule = true;
            unmirroredRules.push(
              keptSels.length === rawSels.length
                ? rule
                : { ...rule, selector: keptSels.length === 1 ? keptSels[0] : keptSels },
            );
            break;
          }
          case "StatReplacement":
            hasAnyProjectableRule = true;
            unmirroredRules.push(rule);
            break;
          case "RollOption":
          case "ChoiceSet":
            unmirroredRules.push(rule);
            break;
          default:
            break;
        }
      }

      if (unmirroredRules.length > 0) {
        unmirroredRuleItems.push({
          ...extracted.pipelineItem,
          rules: unmirroredRules,
        });
      }
    }
  }

  if (!hasAnyProjectableRule || unmirroredRuleItems.length === 0) {
    return null;
  }

  // Adjust baseAbilities by any active legacy ability changes so stacking between legacy
  // `system.changes` and authored `system.rules` resolves cleanly without double-counting.
  const legacyAbilityEntries = legacyBaselineRules
    .filter((r) => PF1_NEXT_ABILITY_KEY_SET.has(r.selector))
    .map((r) => ({
      target: r.selector,
      value: r.value,
      bonusType: r.bonusType,
      sourceTag: r.sourceTag,
      sourceLabel: r.label,
    }));
  const legacyAblLedger = legacyAbilityEntries.length > 0 ? new BonusLedger(legacyAbilityEntries) : null;
  const adjustedBaseAbilities = { ...baseAbilities };
  if (legacyAblLedger) {
    for (const abl of PF1_NEXT_ABILITY_KEYS) {
      if (adjustedBaseAbilities[abl] === null || adjustedBaseAbilities[abl] === undefined) continue;
      const legacyDelta = legacyAblLedger.resolve(abl).total;
      if (legacyDelta !== 0) {
        adjustedBaseAbilities[abl] -= legacyDelta;
      }
    }
  }

  const sharedInput = {
    actorId: actor.id ?? "actor",
    rulesetVariant,
    rules: legacyBaselineRules,
    baseRollContext: { options: new Set(), values: new Map(baseRollContextValues) },
    baseAbilities: adjustedBaseAbilities,
    abilityDamage,
    abilityPenalty,
    baseSize: sizeKey,
    stature,
    level,
    bab,
    baseSaves,
    classes,
    knownSkills,
    energyDrain,
    armorMaxDex,
    equippedArmors,
    loseDexToAC,
    denyDexCauses,
    hasUncannyDodge: hasUncannyDodgeFlag,
    conditions: pipelineConditions,
    inAntimagicField,
    rollOptionToggles,
    storedChoices,
  };

  const baselinePrep = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
    ...sharedInput,
    items: [],
  });
  const projectedPrep = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
    ...sharedInput,
    items: unmirroredRuleItems,
  });

  const snapshot = [];
  const mutateField = (obj, key, nextValue) => {
    if (!obj || typeof obj !== "object") return;
    if (obj[key] === nextValue) return;
    snapshot.push({
      obj,
      key,
      hadOwn: Object.prototype.hasOwnProperty.call(obj, key),
      prev: obj[key],
    });
    obj[key] = nextValue;
  };
  const addDelta = (obj, key, delta) => {
    if (!delta || !obj || typeof obj !== "object") return false;
    if (typeof obj[key] !== "number" || !Number.isFinite(obj[key])) return false;
    mutateField(obj, key, obj[key] + delta);
    return true;
  };

  const deltas = {
    abilities: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
    abilityMods: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
    ac: { normal: 0, touch: 0, flatFooted: 0 },
    saves: { fort: 0, ref: 0, will: 0 },
    init: 0,
    cmb: 0,
    cmd: { total: 0, flatFooted: 0 },
    attack: { general: 0, melee: 0, ranged: 0 },
    skills: {},
  };

  // 1. Abilities
  if (sys.abilities && typeof sys.abilities === "object") {
    for (const abl of PF1_NEXT_ABILITY_KEYS) {
      const entry = sys.abilities[abl];
      if (!entry || entry.total === null || entry.value === null) continue;
      const totalDelta = (projectedPrep.stage2.abilityTotals[abl] ?? 0) - (baselinePrep.stage2.abilityTotals[abl] ?? 0);
      const modDelta = (projectedPrep.stage2.abilityMods[abl] ?? 0) - (baselinePrep.stage2.abilityMods[abl] ?? 0);
      if (totalDelta !== 0 && addDelta(entry, "total", totalDelta)) {
        deltas.abilities[abl] = totalDelta;
      }
      if (modDelta !== 0 && addDelta(entry, "mod", modDelta)) {
        deltas.abilityMods[abl] = modDelta;
      }
    }
  }

  const attrs = sys.attributes;
  if (attrs && typeof attrs === "object") {
    // 2. AC (normal, touch, flatFooted + StatReplacement ability)
    if (attrs.ac && typeof attrs.ac === "object") {
      const acNormalDelta = projectedPrep.stage4.derived.ac.normal - baselinePrep.stage4.derived.ac.normal;
      const acTouchDelta = projectedPrep.stage4.derived.ac.touch - baselinePrep.stage4.derived.ac.touch;
      const acFfDelta = projectedPrep.stage4.derived.ac.flatFooted - baselinePrep.stage4.derived.ac.flatFooted;
      if (addDelta(attrs.ac.normal, "total", acNormalDelta)) deltas.ac.normal = acNormalDelta;
      if (addDelta(attrs.ac.touch, "total", acTouchDelta)) deltas.ac.touch = acTouchDelta;
      if (addDelta(attrs.ac.flatFooted, "total", acFfDelta)) deltas.ac.flatFooted = acFfDelta;

      const acRep = projectedPrep.stage3.statReplacements.get("ac:dex");
      if (acRep && acRep.usedReplacement) {
        if (attrs.ac.normal && typeof attrs.ac.normal.ability === "string") {
          mutateField(attrs.ac.normal, "ability", acRep.effectiveAbility);
        }
        if (attrs.ac.touch && typeof attrs.ac.touch.ability === "string") {
          mutateField(attrs.ac.touch, "ability", acRep.effectiveAbility);
        }
      }
    }

    // 3. Saving Throws
    if (attrs.savingThrows && typeof attrs.savingThrows === "object") {
      for (const sk of ["fort", "ref", "will"]) {
        const saveObj = attrs.savingThrows[sk];
        if (!saveObj) continue;
        const saveDelta = projectedPrep.stage4.derived.saves[sk] - baselinePrep.stage4.derived.saves[sk];
        if (addDelta(saveObj, "total", saveDelta)) {
          deltas.saves[sk] = saveDelta;
        }
        const saveRep = projectedPrep.stage3.statReplacements.get(`save:${sk}`);
        if (saveRep && saveRep.usedReplacement && typeof saveObj.ability === "string") {
          mutateField(saveObj, "ability", saveRep.effectiveAbility);
        }
      }
    }

    // 4. Initiative
    if (attrs.init && typeof attrs.init === "object") {
      const initDelta = projectedPrep.stage4.derived.init - baselinePrep.stage4.derived.init;
      if (addDelta(attrs.init, "total", initDelta)) {
        deltas.init = initDelta;
      }
      const initRep = projectedPrep.stage3.statReplacements.get("init");
      if (initRep && initRep.usedReplacement && typeof attrs.init.ability === "string") {
        mutateField(attrs.init, "ability", initRep.effectiveAbility);
      }
    }

    // 5. CMB & CMD
    if (attrs.cmb && typeof attrs.cmb === "object") {
      const cmbDelta = projectedPrep.stage4.derived.cmb - baselinePrep.stage4.derived.cmb;
      if (addDelta(attrs.cmb, "total", cmbDelta)) {
        deltas.cmb = cmbDelta;
      }
      const cmbRep = projectedPrep.stage3.statReplacements.get("cmb");
      if (cmbRep && cmbRep.usedReplacement && typeof attrs.cmbAbility === "string") {
        mutateField(attrs, "cmbAbility", cmbRep.effectiveAbility);
      }
    }
    if (attrs.cmd && typeof attrs.cmd === "object") {
      const cmdDelta = projectedPrep.stage4.derived.cmd.total - baselinePrep.stage4.derived.cmd.total;
      const cmdFfDelta = projectedPrep.stage4.derived.cmd.flatFooted - baselinePrep.stage4.derived.cmd.flatFooted;
      if (addDelta(attrs.cmd, "total", cmdDelta)) deltas.cmd.total = cmdDelta;
      if (addDelta(attrs.cmd, "flatFootedTotal", cmdFfDelta)) deltas.cmd.flatFooted = cmdFfDelta;
      const cmdRep = projectedPrep.stage3.statReplacements.get("cmd:dex");
      if (cmdRep && cmdRep.usedReplacement && typeof attrs.cmd.dexAbility === "string") {
        mutateField(attrs.cmd, "dexAbility", cmdRep.effectiveAbility);
      }
    }

    // 6. Attacks (general, melee-only, ranged-only)
    if (attrs.attack && typeof attrs.attack === "object") {
      const baseGen = baselinePrep.stage3.totals.get("attack") ?? 0;
      const projGen = projectedPrep.stage3.totals.get("attack") ?? 0;
      const baseMelee = baselinePrep.stage3.totals.get("melee-attack") ?? 0;
      const projMelee = projectedPrep.stage3.totals.get("melee-attack") ?? 0;
      const baseRanged = baselinePrep.stage3.totals.get("ranged-attack") ?? 0;
      const projRanged = projectedPrep.stage3.totals.get("ranged-attack") ?? 0;

      const genDelta = projGen - baseGen;
      const meleeOnlyDelta = (projMelee - projGen) - (baseMelee - baseGen);
      const rangedOnlyDelta = (projRanged - projGen) - (baseRanged - baseGen);

      if (addDelta(attrs.attack, "general", genDelta)) deltas.attack.general = genDelta;
      if (addDelta(attrs.attack, "melee", meleeOnlyDelta)) deltas.attack.melee = meleeOnlyDelta;
      if (addDelta(attrs.attack, "ranged", rangedOnlyDelta)) deltas.attack.ranged = rangedOnlyDelta;
    }
  }

  // 7. Skills (deduplicated across actor.system.skills and actor.skills)
  const patchedSkillObjects = new WeakSet();
  const applySkillProjection = (rawKey, skillObj) => {
    if (!skillObj || typeof skillObj !== "object" || patchedSkillObjects.has(skillObj)) return;
    patchedSkillObjects.add(skillObj);

    const lowerKey = String(rawKey ?? "").trim().toLowerCase();
    const canonKey = PF1_NEXT_SKILL_CODE_TO_CANON[lowerKey] ?? lowerKey;
    const baseSkill = baselinePrep.stage4.derived.skills?.[canonKey] ?? baselinePrep.stage4.derived.skills?.[lowerKey];
    const projSkill = projectedPrep.stage4.derived.skills?.[canonKey] ?? projectedPrep.stage4.derived.skills?.[lowerKey];

    const modifierDelta = (projSkill?.modifier ?? 0) - (baseSkill?.modifier ?? 0);
    const skillRep = projectedPrep.stage3.statReplacements.get(`skill:${canonKey}`)
      ?? projectedPrep.stage3.statReplacements.get(`skill:${lowerKey}`);
    const currentAbl = typeof skillObj.ability === "string" && PF1_NEXT_ABILITY_KEY_SET.has(skillObj.ability)
      ? skillObj.ability
      : null;

    let ablDelta = 0;
    if (skillRep && skillRep.usedReplacement && currentAbl) {
      ablDelta = (projectedPrep.stage2.abilityMods[skillRep.effectiveAbility] ?? 0)
        - (baselinePrep.stage2.abilityMods[currentAbl] ?? 0);
      mutateField(skillObj, "ability", skillRep.effectiveAbility);
    }
    else if (currentAbl) {
      ablDelta = (projectedPrep.stage2.abilityMods[currentAbl] ?? 0)
        - (baselinePrep.stage2.abilityMods[currentAbl] ?? 0);
    }
    else if (projSkill && baseSkill) {
      ablDelta = (projSkill.abilityMod ?? 0) - (baseSkill.abilityMod ?? 0);
    }

    const totalSkillDelta = modifierDelta + ablDelta;
    if (totalSkillDelta !== 0 && addDelta(skillObj, "mod", totalSkillDelta)) {
      deltas.skills[rawKey] = totalSkillDelta;
    }
  };

  if (sys.skills && typeof sys.skills === "object") {
    for (const [skillKey, skillObj] of Object.entries(sys.skills)) {
      applySkillProjection(skillKey, skillObj);
      if (skillObj?.subSkills && typeof skillObj.subSkills === "object") {
        for (const [subKey, subObj] of Object.entries(skillObj.subSkills)) {
          applySkillProjection(`${skillKey}.${subKey}`, subObj);
        }
      }
    }
  }
  if (actor.skills && typeof actor.skills.entries === "function") {
    for (const [skillKey, skillObj] of actor.skills.entries()) {
      applySkillProjection(skillKey, skillObj);
    }
  }

  if (snapshot.length > 0) {
    actor._pf1eNextProjectionSnapshot = snapshot;
    actor._pf1eNextProjectedDeltas = Object.freeze(deltas);
    actor._rollData = null;
    return actor._pf1eNextProjectedDeltas;
  }
  return null;
}

const STANDARD_FRACTIONAL_CLASS_TYPES = new Set(["base", "prestige", "npc", "racial"]);

/**
 * Resolve effective Mythic Tier across `details.mythicTier`, `flags["pf1-next"]`,
 * `subsystemsHub.mythicTech.mythicTier`, and embedded Mythic Path classes.
 *
 * @param {object} actor
 * @param {object} baseLifeState
 * @returns {number}
 */
function resolveActorMythicTier(actor, baseLifeState) {
  let tier = Math.max(0, Math.floor(Number(baseLifeState?.mythicTier ?? 0) || 0));
  const hubTier = Number(actor?.flags?.["pf1-next"]?.subsystemsHub?.mythicTech?.mythicTier ?? 0);
  if (Number.isFinite(hubTier) && hubTier > tier) tier = Math.floor(hubTier);
  const classes = actor?.classes;
  if (classes && typeof classes === "object") {
    let classMythicSum = 0;
    for (const cls of Object.values(classes)) {
      if (cls?.isMythic && Number.isFinite(Number(cls.mythicTier ?? cls.level))) {
        classMythicSum += Math.max(0, Math.floor(Number(cls.mythicTier ?? cls.level)));
      }
    }
    if (classMythicSum > tier) tier = classMythicSum;
  }
  return tier;
}

/**
 * Resolve Kineticist Burn unhealable nonlethal floor (`burnPoints * characterLevel`, OA p. 10)
 * from options, actor flags, or `flags["pf1-next"].subsystemsHub`.
 *
 * @param {object} actor
 * @param {object} [options]
 * @returns {{ burnPoints: number, characterLevel: number, burnNonlethalFloor: number }}
 */
function resolveActorBurnState(actor, options = {}) {
  const nextFlags = actor?.flags?.["pf1-next"] ?? {};
  const hub = nextFlags.subsystemsHub ?? {};
  const explicitFloorRaw = options.burnNonlethalFloor ?? nextFlags.burnNonlethalFloor;
  const explicitFloor = Number.isFinite(Number(explicitFloorRaw))
    ? Math.max(0, Math.floor(Number(explicitFloorRaw)))
    : 0;

  const rawBurnPoints = options.burnPoints
    ?? nextFlags.burnPoints
    ?? hub.kineticist?.burn
    ?? hub.kineticist?.currentBurn
    ?? hub.occult?.kineticistCurrentBurn
    ?? nextFlags.kineticist?.burn
    ?? 0;
  const burnPoints = Number.isFinite(Number(rawBurnPoints))
    ? Math.max(0, Math.floor(Number(rawBurnPoints)))
    : 0;

  let charLevel = Number(
    options.characterLevel
    ?? actor?.system?.details?.level?.value
    ?? actor?.system?.attributes?.hd?.total
    ?? 0,
  );
  if (!Number.isFinite(charLevel) || charLevel <= 0) {
    const classes = actor?.classes;
    if (classes && typeof classes === "object") {
      charLevel = Object.values(classes).reduce((sum, cls) => {
        if (!cls || cls.isMythic) return sum;
        const lv = Number(cls.level ?? cls.hitDice ?? 0);
        return sum + (Number.isFinite(lv) && lv > 0 ? Math.floor(lv) : 0);
      }, 0);
    }
  }
  const characterLevel = Math.max(1, Number.isFinite(charLevel) && charLevel > 0 ? Math.floor(charLevel) : 1);
  const burnNonlethalFloor = Math.max(explicitFloor, burnPoints > 0 ? burnPoints * characterLevel : 0);
  return { burnPoints, characterLevel, burnNonlethalFloor };
}

/**
 * Compute exact integer-sixth fractional base save total (Pathfinder Unchained p. 96),
 * avoiding IEEE-754 truncation (e.g., `1/3 + 4/3 + 1/3 -> 2` exact) and requiring `hitDice > 0`.
 *
 * @param {Iterable<object>} classes
 * @param {string} saveId
 * @returns {{ baseTotal: number, hasGoodSave: boolean }}
 */
function computeExactFractionalSaveTotal(classes, saveId) {
  let sixths = 0;
  let extraFloat = 0;
  let hasGoodSave = false;

  for (const cls of classes) {
    const sys = cls?.system ?? {};
    const saveEntry = sys.savingThrows?.[saveId];
    if (!saveEntry) continue;

    const hasExplicitHd = sys.hitDice !== undefined || sys.level !== undefined;
    const rawHd = sys.hitDice ?? sys.level ?? 0;
    const hitDice = hasExplicitHd
      ? (Number.isFinite(Number(rawHd)) ? Math.max(0, Math.trunc(Number(rawHd))) : 0)
      : null;

    const saveType = saveEntry.value;
    if (hitDice !== null && hitDice <= 0 && saveType !== "custom") continue;

    const classType = cls.subType || sys.subType || "base";
    const isStandardProgression = hitDice !== null
      && hitDice > 0
      && (saveType === "high" || saveType === "low")
      && STANDARD_FRACTIONAL_CLASS_TYPES.has(classType);

    if (isStandardProgression) {
      sixths += (saveType === "high" ? 3 : 2) * hitDice;
      const goodAllowed = globalThis.pf1?.config?.classFractionalSavingThrowFormulas?.[classType]?.goodSave ?? true;
      if (saveEntry.good === true || (saveEntry.good === undefined && saveType === "high" && goodAllowed === true)) {
        hasGoodSave = true;
      }
    }
    else {
      const clsBase = Number(saveEntry.base ?? 0);
      if (Number.isFinite(clsBase) && clsBase !== 0) {
        const asSixths = Math.round(clsBase * 6);
        if (Math.abs(clsBase * 6 - asSixths) < 1e-6) {
          sixths += asSixths;
        }
        else {
          extraFloat += clsBase;
        }
      }
      if (saveEntry.good === true && (hitDice === null || hitDice > 0)) {
        hasGoodSave = true;
      }
    }
  }

  const baseTotal = extraFloat === 0
    ? Math.floor(sixths / 6)
    : Math.floor((sixths / 6) + extraFloat);

  return { baseTotal, hasGoodSave };
}

const LEGACY_AMF_CONSTANT_WORN_SLOTS = new Set([
  "ring",
  "neck",
  "shoulders",
  "belt",
  "headband",
  "head",
  "eyes",
  "wrists",
  "hands",
  "feet",
  "chest",
  "body",
  "slotless",
]);

/**
 * Classify a Foundry legacy ItemPF document for PF1e RAW Antimagic Field suppression
 * (CRB pp. 221-222, 241-242): suppresses `(Su)`, `(Sp)`, spell buffs, and magical worn gear
 * while keeping `(Ex)`, `(Na)`/natural abilities, mundane armor/shields, traits, and
 * instantaneous `inherent` bonuses intact.
 *
 * @param {object} item - Foundry ItemPF-like document.
 * @returns {{ suppressed: boolean, abilityType: string, powerType: string, reason: string | null }}
 */
function classifyLegacyItemForAmf(item) {
  const notSuppressed = { suppressed: false, abilityType: "none", powerType: "mundane", reason: null };
  if (!item) return notSuppressed;

  const sys = item.system ?? {};
  const flagsNext = item.flags?.["pf1-next"] ?? {};
  if (
    flagsNext.amfExempt === true
    || flagsNext.artifactOrDeity === true
    || flagsNext.instantaneousConjurationCreation === true
  ) {
    return notSuppressed;
  }

  // Instantaneous Wish/Manual/Tome inherent ability bonuses survive AMF (CRB p. 242).
  if (item.type === "feat" && item.changes?.size > 0) {
    const allInherent = Array.from(item.changes).every((ch) => ch?.type === "inherent");
    if (allInherent) return notSuppressed;
  }

  const rawAbilityType
    = sys.abilityType
      ?? flagsNext.abilityType
      ?? item.flags?.pf1Fuzz?.abilityKind
      ?? null;
  if (typeof rawAbilityType === "string" && rawAbilityType.trim().length > 0) {
    const cleaned = rawAbilityType.trim().replaceAll("_", "");
    const normalized = normalizeAbilityType(cleaned);
    if (normalized === "ex" || normalized === "natural") {
      return {
        suppressed: false,
        abilityType: normalized,
        powerType: abilityTypeToAuraPowerType(normalized) ?? "mundane",
        reason: null,
      };
    }
    if (isSuppressedByAntimagicField(normalized, { inAntimagicField: true })) {
      return {
        suppressed: true,
        abilityType: normalized,
        powerType: abilityTypeToAuraPowerType(normalized) ?? "spell",
        reason: `suppressed-by-amf:${normalized}`,
      };
    }
  }

  const lowerName = String(item.name ?? "").trim().toLowerCase();
  const lowerTag = String(sys.tag ?? "").trim().toLowerCase();
  if (/\(ex\)/.test(lowerName) || lowerTag.startsWith("ex:") || /\(na\)/.test(lowerName) || lowerTag.startsWith("na:")) {
    const abType = /\(na\)/.test(lowerName) || lowerTag.startsWith("na:") ? "natural" : "ex";
    return {
      suppressed: false,
      abilityType: abType,
      powerType: abType === "ex" ? "Ex" : "mundane",
      reason: null,
    };
  }
  if (/\(su\)/.test(lowerName) || lowerTag.startsWith("su:")) {
    return { suppressed: true, abilityType: "su", powerType: "Su", reason: "suppressed-by-amf:su" };
  }
  if (/\(sp\)/.test(lowerName) || lowerTag.startsWith("sp:")) {
    return { suppressed: true, abilityType: "sp", powerType: "Sp", reason: "suppressed-by-amf:sp" };
  }

  if (item.type === "buff" || item.type === "spell") {
    return { suppressed: true, abilityType: "spell", powerType: "spell", reason: "suppressed-by-amf:spell" };
  }

  if (item.type === "equipment") {
    const sub = String(sys.subType ?? "").trim().toLowerCase();
    const eqSub = String(sys.equipmentSubtype ?? "").trim().toLowerCase();
    // EquipmentModel defaults `equipmentSubtype` to "lightArmor" on all equipment (including "wondrous"),
    // so only consult `equipmentSubtype` when `subType` is omitted (matching `EquipmentModel#isArmor`).
    const isArmorOrShield = sub === "armor"
      || sub === "shield"
      || (sub === "" && (eqSub.includes("armor") || eqSub.includes("shield")));
    if (isArmorOrShield) {
      // Base mundane armor/shield stays active; enhancement bonus is suppressed separately in BaseCharacterModel.
      return notSuppressed;
    }
    const slot = String(sys.slot ?? item.flags?.pf1Fuzz?.slot ?? "").trim().toLowerCase();
    if (
      flagsNext.isConstantMagicBonus === true
      || sub === "wondrous"
      || sub === "other"
      || LEGACY_AMF_CONSTANT_WORN_SLOTS.has(slot)
      || (Number(sys.cl ?? 0) > 0)
    ) {
      return {
        suppressed: true,
        abilityType: "none",
        powerType: "magic-item",
        reason: "suppressed-by-amf:magic-item",
      };
    }
  }

  return notSuppressed;
}

/**
 * Actor Document
 *
 * Provides baseline support for system datamodels and module added subtypes.
 *
 * @hideconstructor
 */

export class ActorPF extends foundry.documents.Actor {
  /**
   * Add default artwork.
   *
   * @see {@link pf1.config.defaultIcons.actors}
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} [actorData] - Actor data to guide creation if any
   * @returns {object} - Resulting data alterations
   */
  static getDefaultArtwork(actorData) {
    const result = super.getDefaultArtwork(actorData);
    const image = pf1.config.defaultIcons.actors[actorData?.type];
    if (image) {
      result.img = image;
      result.texture.src = image;
    }
    return result;
  }

  /**
   * Create a new Token document, not yet saved to the database, which represents the Actor, and apply actor size to it.
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} [data={}]            Additional data, such as x, y, rotation, etc. for the created token data
   * @param {object} [options={}]         The options passed to the TokenDocument constructor
   * @returns {Promise<pf1.documents.TokenDocumentPF>}  The created TokenDocument instance
   */
  async getTokenDocument(data = {}, options = {}) {
    // Apply actor size
    const staticSize = this.prototypeToken.flags?.["pf1-next"]?.staticSize ?? this.prototypeToken.flags?.pf1?.staticSize ?? false;
    if (!staticSize) {
      const size = this.system.getTokenSize?.();
      if (size) {
        foundry.utils.mergeObject(data, {
          width: size.w,
          height: size.h,
          texture: {
            scaleX: size.scale * (this.prototypeToken.texture.scaleX || 1),
            scaleY: size.scale * (this.prototypeToken.texture.scaleY || 1),
          },
        });
      }
    }

    return super.getTokenDocument(data, options);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    let doc = this;
    const current = foundry.utils.getProperty(this.system, attribute),
      updates = {};

    const isResource = current instanceof pf1.components.Resource;
    if (isResource) doc = current.item;

    if (!doc) return;

    // Hit points
    if (attribute === "attributes.hp") {
      if (!isDelta) value = -(current.temp + current.value - value);
      let dt = value;
      if (current.temp > 0 && value < 0) {
        dt = Math.min(0, current.temp + value);
        updates["system.attributes.hp.temp"] = Math.max(0, current.temp + value);
      }
      updates["system.attributes.hp.value"] = Math.min(current.value + dt, current.max);
    }
    // Wounds & Vigor
    else if (attribute === "attributes.vigor") {
      if (!isDelta) value = -(current.temp + current.value - value);
      let dt = value;
      if (current.temp > 0 && value < 0) {
        dt = Math.min(0, current.temp + value);
        updates["system.attributes.vigor.temp"] = Math.max(0, current.temp + value);
      }
      updates["system.attributes.vigor.value"] = Math.min(current.value + dt, current.max);
    }
    // Relative
    else if (isDelta) {
      if (isResource) {
        updates["system.uses.value"] = Math.min(current.value + value, current.max);
      }
      else {
        if (isBar)
          updates[`system.${attribute}.value`] = Math.clamp(current.value + value, current.min || 0, current.max);
        else updates[`system.${attribute}`] = current + value;
      }
    }
    // Absolute
    else {
      if (isResource) {
        updates["system.uses.value"] = Math.clamp(value, 0, current.max);
      }
      else {
        if (isBar) updates[`system.${attribute}.value`] = Math.min(value, current.max);
        else updates[`system.${attribute}`] = value;
      }
    }

    // Mimic core hook
    if (Hooks.call("modifyTokenAttribute", { attribute, value, isDelta, isBar }, updates, this) === false) return this;

    return doc.update(updates);
  }

  /**
   * @override
   * @hidden
   */
  _initialize(options) {
    Object.defineProperties(this, {
      // For preventing items initializing certain data too early
      _initialized: {
        value: false,
        enumerable: false,
        writable: false,
        configurable: true,
      },
    });

    super._initialize(options);

    Object.defineProperty(this, "_initialized", {
      value: true,
      writable: false,
    });
  }

  /**
   * Configure actor before data preparation.
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} options - Document options
   */
  _configure(options = {}) {
    super._configure(options);

    Object.defineProperties(this, {
      // Changes
      changes: {
        value: new foundry.utils.Collection(),
        writable: false,
        enumerable: false,
      },
      // Item Flags
      itemFlags: {
        value: { boolean: {}, dictionary: {} },
        writable: false,
        enumerable: false,
      },
      // Change Flags
      changeFlags: {
        value: new Set(),
        writable: false,
        enumerable: false,
        configurable: true, // Needed to reset
      },
      changeOverrides: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
        configurable: true, // Needed to reset
      },
      // PF1e-Next 5-stage pipeline snapshot & roll/defense seam
      pf1eNext: {
        value: null,
        writable: true,
        enumerable: false,
        configurable: true,
      },
      // Tracks AC changes that were already negative prior to applyChanges() (RE-006 guard)
      _preEvaluatedNegativeAc: {
        value: null,
        writable: true,
        enumerable: false,
        configurable: true,
      },
    });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  async _preCreate(data, options, user) {
    await super._preCreate(data, options, user);

    // Add cache
    if (this.pack) {
      const cache = this.system._getCompendiumCache?.();
      if (cache) {
        this.updateSource({ flags: { [PF1CONST.SYSTEM_ID]: { cache } } });
      }
    }
    // Remove compendium cache when not in compendium
    else if (this.flags?.["pf1-next"]?.cache || this.flags?.pf1?.cache) {
      const clearFlags = {};
      if (this.flags?.["pf1-next"]?.cache) clearFlags[PF1CONST.SYSTEM_ID] = { cache: _del };
      if (this.flags?.pf1?.cache) clearFlags.pf1 = { cache: _del };
      this.updateSource({ flags: clearFlags });
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if (game.user.id !== userId) return;

    pf1.utils.packs.regenerateCache(this);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} parent - Parent document
   * @param {"items" | "effects"} collection - Collection name
   * @param {pf1.documents.ItemPF[] | pf1.documents.ActiveEffectPF[]} documents - Created documents
   * @param {object[]} result - Creation data for the documents
   * @param {object} context - Create context options
   * @param {string} userId - Triggering user's ID
   */
  _onCreateDescendantDocuments(parent, collection, documents, result, context, userId) {
    super._onCreateDescendantDocuments(...arguments);

    if (userId !== game.user.id) return;

    if (collection === "effects") {
      if (context.pf1?.updateConditionTracks !== false) {
        this._handleConditionTracks(documents, context);
      }
    }

    if (collection === "items") {
      this.system._onCreateDescendantItems?.(documents);
    }
  }

  /**
   * Handle condition track toggling post active effect creation if there's still some issues.
   *
   * @internal
   * @category Internal
   * @param {pf1.documents.ActiveEffectPF[]} documents - Updated active effect documents
   * @returns {Promise<object>} - Result from {@link ActorPF.setConditions}
   */
  async _handleConditionTracks(documents) {
    // Record of previously update conditions that didn't get notified about
    const previousConditions = Object.create(null);

    const conditions = Object.create(null);
    const tracks = pf1.registry.conditions.trackedConditions();
    for (const ae of documents) {
      for (const statusId of ae.statuses ?? []) {
        // Skip non-conditions
        if (!pf1.registry.conditions.has(statusId)) continue;

        // Mark this condition for notification
        previousConditions[statusId] = true;

        // Process condition tracks
        for (const conditionGroup of tracks) {
          if (!conditionGroup.includes(statusId)) continue;
          // Disable other conditions in the track
          for (const disableConditionId of conditionGroup) {
            if (disableConditionId === statusId) continue;
            conditions[disableConditionId] = false;
          }
        }
      }
    }

    this._conditionToggleNotify(previousConditions);

    if (!foundry.utils.isEmpty(conditions)) {
      return this.setConditions(conditions);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {pf1.documents.ActorPF} parent - Parent document
   * @param {"items" | "effects"} collection - Collection name
   * @param {pf1.documents.ItemPF[] | pf1.documents.ActiveEffectPF[]} documents - Document array
   * @param {string[]} ids - Document ID array
   * @param {object} context - Delete context
   * @param {string} userId - User ID
   */
  _onDeleteDescendantDocuments(parent, collection, documents, ids, context, userId) {
    super._onDeleteDescendantDocuments(parent, collection, documents, ids, context, userId);

    if (collection === "effects") {
      const updatedConditions = Object.create(null);
      for (const ae of documents) {
        for (const statusId of ae.statuses ?? []) {
          // Toggle off only if it's valid ID and there isn't any other AEs that have same condition still
          if (pf1.registry.conditions.has(statusId) && !this.statuses.has(statusId)) {
            updatedConditions[statusId] = false;
          }
        }
      }

      if (context?.pf1?.updateConditionTracks !== false) {
        this._conditionToggleNotify(updatedConditions);
      }
    }

    // Following process is done only on triggering user
    if (game.user.id !== userId) return;

    if (collection === "items") {
      this._cleanItemLinksTo(documents);

      // Delete child linked items
      const toRemove = new Set();

      // Remove linked children with item
      const _enumChildren = (item) => {
        toRemove.add(item.id);

        const links = item.getLinkedItemsSync("children");
        for (const link of links) {
          if (toRemove.has(link.id)) continue;
          const child = item.actor.items.get(link.id);
          if (child) _enumChildren(child);
        }
      };

      // Find children
      for (const item of documents) _enumChildren(item);
      // Remove already deleted items
      for (const id of ids) toRemove.delete(id);

      if (toRemove.size > 0) {
        this.deleteEmbeddedDocuments("Item", [...toRemove]);
      }
    }
  }

  /**
   * @todo - The condition notification needs to be smarter.
   *
   * @internal
   * @category Internal
   * @param {Record<string,boolean>} conditions - Condition toggle state
   */
  _conditionToggleNotify(conditions = {}) {
    const hookId = "pf1.condition";
    for (const [conditionId, state] of Object.entries(conditions)) {
      pf1.utils.internal.callOldHook("pf1ToggleActorCondition", hookId, false, this, conditionId, state);
      pf1.utils.internal.callHook(hookId, this, conditionId, state);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareEmbeddedDocuments() {
    super.prepareEmbeddedDocuments();

    this.skills.clear();
    for (const skl of this.itemTypes.skill) {
      this.skills.set(skl.system.fullIdentifier, skl);
    }

    this.system._prepareDependentData?.();

    // Update data dependant on other items
    for (const item of this.items) {
      item._prepareDependentData();
    }

    // Reset roll data cache
    // Some changes act wonky without this
    // Example: `@skills.hea.rank >= 10 ? 6 : 3` doesn't work well without this
    this._rollData = null;

    this.system._prepareIntermediateData?.();

    this._prepareChanges();
    this._setAlignment();

    // Partial change application
    // Why does the simple set exist?
    pf1.utils.changes.applyChanges(this, { simple: true });

    this._prepareLinks();
  }

  /**
   * @internal
   */
  _setAlignment() {
    this.alignment = pf1.utils.Alignment.parse(this.system.alignment);

    this.alignment.sources = [];
    for (const item of this.items) {
      if (!item.isActive) continue;

      if (item.system.alignmentChange) {
        this.alignment.sources.push({
          ...item.system.alignmentChange,
          item,
        });
      }
    }

    this.alignment.sources.sort((a, b) => a.priority - b.priority);
    for (const alignmentChange of this.alignment.sources) {
      this.alignment.change(alignmentChange);
    }
  }

  /**
   * Master Spec v2.5 L2.6: exclude legacy `flags["pf1-next"].auraManaged` ActiveEffects
   * from actor-wide preparation and condition inputs while preserving ordinary effects.
   *
   * @override
   */
  * allApplicableEffects() {
    for (const effect of super.allApplicableEffects()) {
      if (effect?.flags?.["pf1-next"]?.auraManaged === true) continue;
      yield effect;
    }
  }

  /**
   * Returns actor statuses excluding any status backed solely by a legacy `auraManaged`
   * ActiveEffect (safe in both live Foundry and plain-object unit test harnesses).
   *
   * @returns {Set<string>}
   */
  getNonAuraManagedStatuses() {
    const rawStatuses = this.statuses instanceof Set
      ? new Set(this.statuses)
      : new Set(Array.isArray(this.statuses) ? this.statuses : []);
    const directEffects = Array.from(this.effects ?? []);
    if (directEffects.length === 0) return rawStatuses;

    const legacyManagedStatuses = new Set();
    const ordinaryStatuses = new Set();
    for (const ae of directEffects) {
      if (!ae || ae.disabled === true) continue;
      const aeStatuses = ae.statuses ? Array.from(ae.statuses) : [];
      if (ae.flags?.["pf1-next"]?.auraManaged === true) {
        for (const s of aeStatuses) legacyManagedStatuses.add(s);
      }
      else {
        for (const s of aeStatuses) ordinaryStatuses.add(s);
      }
    }
    if (legacyManagedStatuses.size === 0) return rawStatuses;

    // Also include ordinary item-transferred effects so we never strip a status backed by an item
    for (const item of Array.from(this.items ?? [])) {
      for (const ae of Array.from(item?.effects ?? [])) {
        if (!ae || ae.disabled === true || ae.flags?.["pf1-next"]?.auraManaged === true) continue;
        for (const s of ae.statuses ? Array.from(ae.statuses) : []) {
          ordinaryStatuses.add(s);
        }
      }
    }

    for (const st of legacyManagedStatuses) {
      if (!ordinaryStatuses.has(st)) {
        rawStatuses.delete(st);
      }
    }
    return rawStatuses;
  }

  /**
   * Resolve token-scoped spatial state & Antimagic Field flag cleanly without reading legacy actor-wide flags.
   *
   * @internal
   * @param {{ spatialState?: any, spatialTokenRef?: { sceneId: string, tokenId: string } | null, spatialRegistry?: any, isPlayerAction?: boolean }} [spatialOptions]
   * @returns {{ resolvedSpatialState: any, inAntimagicField: boolean, spatialRefusalReason: string | null }}
   */
  _resolveSpatialAmfState(spatialOptions = {}) {
    const opts = (spatialOptions && Object.keys(spatialOptions).length > 0)
      ? spatialOptions
      : (this._pf1eNextSpatialOptions ?? {});
    const spatialRegistry = opts?.spatialRegistry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
    let resolvedSpatialState = opts?.spatialState ?? null;
    let spatialRefusalReason = null;
    if (!resolvedSpatialState) {
      const explicitTokenRef = opts?.spatialTokenRef
        ?? (this.isToken && this.token?.id
          ? { sceneId: String(this.token.parent?.id ?? "default-scene"), tokenId: String(this.token.id) }
          : null);
      if (explicitTokenRef) {
        const lookup = spatialRegistry.resolveSpatialStateForActor({
          actorKey: String(this.uuid ?? this.id ?? ""),
          tokenRef: explicitTokenRef,
          isPlayerAction: opts?.isPlayerAction === true,
        });
        if (lookup.ok) {
          resolvedSpatialState = lookup.state;
        }
        else if (lookup.reason !== "token-not-found") {
          spatialRefusalReason = lookup.reason;
        }
      }
    }
    return {
      resolvedSpatialState,
      inAntimagicField: Boolean(resolvedSpatialState?.inAntimagicField),
      spatialRefusalReason,
    };
  }

  /**
   * Prepare {@link changes} and {@link changeOverrides}
   *
   * @internal
   * @category Internal
   */
  _prepareChanges() {
    this._prepareChangeFlags();
    // Master Spec v2.5 L1.2: capture independent non-status `loseDexToAC` provenance BEFORE status flags merge
    const hasNonStatusLoseDexFlag = this.changeFlags.has("loseDexToAC");
    this._prepareItemFlags();

    const { inAntimagicField } = this._resolveSpatialAmfState();
    this._pf1eNextInAntimagicField = inAntimagicField;
    /** @type {Array<{ itemId: string | null, itemName: string | null, ruleId: string | null, powerType: string, abilityType: string, reason: string }>} */
    const legacySuppressedAntimagic = [];

    /** @type {pf1.models.components.Change[]} */
    const changes = [];

    // From Actor model
    this.system._prepareChanges?.(changes);

    // From embedded items
    for (const item of this.items) {
      if (item.isActive) {
        if (inAntimagicField) {
          const amfCheck = classifyLegacyItemForAmf(item);
          if (amfCheck.suppressed) {
            legacySuppressedAntimagic.push({
              itemId: item.id ?? null,
              itemName: item.name ?? null,
              ruleId: null,
              powerType: amfCheck.powerType,
              abilityType: amfCheck.abilityType,
              reason: amfCheck.reason ?? "suppressed-by-amf:magic-item",
            });
            continue;
          }
          // Record magic armor/shield enhancement suppression (base mundane AC remains active).
          if (
            item.type === "equipment"
            && (item.system?.subType === "armor" || item.system?.subType === "shield")
            && Number(item.system?.armor?.enh ?? 0) > 0
          ) {
            legacySuppressedAntimagic.push({
              itemId: item.id ?? null,
              itemName: item.name ?? null,
              ruleId: null,
              powerType: "magic-item",
              abilityType: "none",
              reason: "suppressed-by-amf:magic-item",
            });
          }
        }
        item.system._prepareChanges?.(changes);
        if (item.changes?.size) {
          changes.push(...item.changes);
        }
      }
    }

    this._pf1eNextLegacySuppressedAntimagic = legacySuppressedAntimagic;

    const effectiveStatuses = typeof this.getNonAuraManagedStatuses === "function"
      ? this.getNonAuraManagedStatuses()
      : this.statuses;

    // Add conditions (excluding legacy auraManaged effects)
    for (const condId of effectiveStatuses) {
      const condition = pf1.registry.conditions.get(condId);
      const mechanics = condition?.mechanics;
      if (!mechanics) continue;

      // Add changes
      for (const change of mechanics.changes) {
        changes.push(new pf1.models.components.MetaChange({ ...change, flavor: condition.name }));
      }

      // Set flags
      for (const flag of mechanics.flags) {
        this.changeFlags.add(flag);
      }
    }

    // Master Spec v2.5 L1.2 & L1.3: compute shared canonical DenyDexCauses & reset save replay segments
    this._nonStatusLoseDexToAC = hasNonStatusLoseDexFlag;
    this._denyDexCauses = collectDenyDexCauses({
      statusIds: effectiveStatuses,
      hasNonStatusLoseDexFlag,
    });
    this._hasUncannyDodge = hasUncannyDodge(this._getNonSkillItemsView?.() ?? this);
    this._effectiveLoseDexToAC = effectiveDenyDex(this._denyDexCauses, this._hasUncannyDodge);
    this._flatFootedDeniesDex = flatFootedDeniesDex(this._denyDexCauses, this._hasUncannyDodge);
    this._effectiveDexZero = hasEffectiveDexZeroCause(this._denyDexCauses);
    this._pf1NextSaveReplaySegments = Object.create(null);

    // Call hook
    const tempChanges = [];
    const hookId = "pf1.change.defaults";
    pf1.utils.internal.callOldHook("pf1AddDefaultChanges", hookId, false, this, tempChanges);
    pf1.utils.internal.callHook(hookId, this, tempChanges);
    changes.push(...tempChanges);

    for (const change of changes) {
      this.changes.set(change.uniqueId, change);
    }

    // Initialize the change overrides structure
    const bonusTypes = Object.keys(pf1.config.bonusTypes);

    // Create override structure
    const createOverride = () => {
      const result = {
        add: Object.create(null),
        set: Object.create(null),
      };

      for (const k of bonusTypes) {
        result.add[k] = { value: null, sources: [] };
        result.set[k] = { value: null, sources: [] };
      }

      return result;
    };

    const allOverrides = Object.create(null);

    const validTargets = pf1.utils.internal.getBuffTargets("buffs", { actor: this });
    for (const [buffTarget, targetInfo] of Object.entries(validTargets)) {
      if (targetInfo.internal) continue;
      const flats = this.system.getChangeTargets?.(buffTarget) ?? [];
      for (const f of flats) {
        allOverrides[f] = createOverride();
      }
    }

    Object.defineProperty(this, "changeOverrides", {
      value: allOverrides,
      enumerable: false,
      writable: false,
      configurable: true,
    });
  }

  /**
   * Get change target paths for given target ID
   *
   * @see {@link pf1.models.actor.abstract.BaseActorModel.getChangeTargets()}
   * @category Changes
   * @param {string} target
   * @param type
   * @param value
   * @returns {string[]}
   */
  getChangeTargets(target, type, value) {
    const results = this.system.getChangeTargets?.(target, type, value) ?? [];

    // Call hooks to enable modules to add or adjust the result array
    const hookId = "pf1.change.targets";
    pf1.utils.internal.callOldHook("pf1GetChangeFlat", hookId, false, results, target, type, value, this);
    pf1.utils.internal.callHook(hookId, target, results, {
      type,
      value,
      actor: this,
    });

    return results;
  }

  /**
   * Get changes that affect any of the specified target paths.
   *
   * @param {...string} paths - Resolved data paths to match.
   * @returns {pf1.models.components.Change[]} Matching changes.
   */
  getPathChanges(...paths) {
    return this.changes.filter((c) => {
      const changePaths = c.getTargets(this);
      return paths.some((path) => changePaths.includes(path));
    });
  }

  /**
   * @internal
   * @category Internal
   */
  _prepareChangeFlags() {
    // Parse change flags
    for (const i of this.items) {
      if (!i.isActive) continue;
      if (!i.system.changeFlags?.size) continue;

      for (const k of i.system.changeFlags) {
        this.changeFlags.add(k);
      }
    }

    this.system._prepareChangeFlags?.();
  }

  /**
   * Called just before the first change is applied, and after every change is applied.
   * Sets additional variables (such as spell range)
   *
   * @internal
   * @category Internal
   */
  _refreshDerivedData() {
    this.system._refreshDerivedData?.();

    for (const item of this.items) {
      item.system._refreshDerivedData?.();
    }
  }

  /**
   * Retrieve valid skill change targets for this actor.
   *
   * @abstract
   * @category Internal
   * @returns {Array<string>} - Skill target array
   */
  get _skillTargets() {
    const skills = [];

    for (const skl of this.itemTypes.skill) {
      const fid = skl.system.fullIdentifier;
      // Affects this and sub-skills
      skills.push(`skill.${fid}`);
      // Special extra target that does not affect sub-skills
      if (!skl.system.grouping) skills.push(`skill.~${fid}`);
    }

    return skills;
  }

  /**
   * Get skill tree
   *
   * @param {object} [options]
   * @param {boolean} [options.sort]
   * @param {boolean} [options.sets]
   * @returns {Record<string, SkillSetInfo>}
   */
  getSkillTree({ sort = false, sets = true } = {}) {
    const skills = [], subSkills = [];

    const collator = pf1.utils.i18n.sortCollator;
    const items = this.itemTypes.skill;
    if (sort) items.sort((a, b) => collator.compare(a.name, b.name));

    for (const skl of items) {
      const fid = skl.system.fullIdentifier;
      const grp = skl.system.grouping;
      if (grp && this.skills.has(grp)) subSkills.push(skl);
      else skills.push({
        id: fid,
        identifier: skl.system.identifier,
        item: skl,
        children: [],
      });
    }

    for (const skl of subSkills) {
      const parent = skills.find((i) => i.id === skl.system.grouping);
      if (parent) {
        parent.children.push({
          id: skl.system.fullIdentifier,
          identifier: skl.system.identifier,
          grouping: skl.system.grouping,
          item: skl,
        });
      }
      else {
        console.warn(`PF1 | Parent skill "${skl.system.grouping}" not found for ${skl.system.fullIdentifier}`);
      }
    }

    if (sets === false) return skills;

    const skillSets = {
      [pf1.config.defaultSkillSet]: { skills: [], background: false, id: pf1.config.defaultSkillSet },
    };

    const settings = game.settings.get(PF1CONST.SYSTEM_ID, "skills");

    // Create non-default sets
    if (settings.sets) {
      for (const [sid, setInfo] of Object.entries(pf1.config.skillSets)) {
        skillSets[sid] ??= { skills: [], background: setInfo.background, id: sid };
      }
    }

    const setIds = new Set(Object.keys(skillSets));

    // Put primary skills to each set they're in
    for (const skl of skills) {
      const currentSets = skl.item.system.sets;
      const targetSets = new Set(currentSets);

      for (const sskl of skl.children) {
        for (const setId of sskl.item.system.sets) {
          targetSets.add(setId);
        }
      }

      // Exists at least in one valid set, add to that
      if (currentSets.intersects(setIds)) {
        for (const setId of targetSets) {
          const set = skillSets[setId];
          if (set) {
            const children = settings.sets ? skl.children.filter((s) => s.item.system.sets.has(setId)) : skl.children;
            set.skills.push({ ...skl, children: children.map((s) => ({ ...s })) });
          }
        }
      }
      // Otherwise push to default set
      else {
        skillSets[pf1.config.defaultSkillSet].skills.push({ ...skl });
      }
    }

    return skillSets;
  }

  /**
   * Prepare boolean and dictionary flags.
   *
   * @protected
   * @category Internal
   */
  _prepareItemFlags() {
    const bFlags = this.itemFlags.boolean;
    const dFlags = this.itemFlags.dictionary;

    for (const item of this.items) {
      if (!item.system.flags) continue;

      const isActive = item.isActive;

      // Process boolean flags
      if (isActive) {
        const flags = item.system.flags?.boolean ?? [];
        for (const flag of flags) {
          if (!flag) continue;
          bFlags[flag] ??= { sources: [] };
          bFlags[flag].sources.push(item);
        }
      }

      // Process dictionary flags
      const tag = item.system.tag;
      if (!tag) continue;

      const dEntries = Object.entries(item.system.flags.dictionary || {});
      if (dEntries.length) {
        dFlags[tag] ||= Object.create(null);

        for (const [key, value] of dEntries) {
          if (dFlags[tag][key] !== undefined && this.isOwner) {
            const msg = _loc("PF1.Warning.DuplicateDFlag", {
              actor: this.uuid,
              item: item.name,
              key,
              tag,
            });
            console.warn(msg, item);
            ui.notifications?.warn(msg, { console: false });
          }

          dFlags[tag][key] = isActive ? value : 0;
        }
      }
    }
  }

  /**
   * Check if actor has item with specified boolean flag.
   *
   * @param {string} flagName - The name/key of the flag to search for.
   * @returns {boolean} Whether this actor has any owned item with the given flag.
   */
  hasItemBooleanFlag(flagName) {
    return this.itemFlags.boolean[flagName] != null;
  }

  /**
   * Retrieve source details regarding a change target.
   *
   * @example
   * ```js
   * actor.getSourceDetails("system.attributes.hp.max");
   * ```
   * @todo - Merge `sourceInfo` into the change system to reduce underlying system complexity
   *
   * @category Advanced
   * @param {string | string[]} paths - Change target path(s)
   * @param {object} [options]
   * @param {object} [options.rollData] - Roll data to use when evaluating change formulas
   * @returns {pf1.components.SourceInfo[]}
   */
  /**
   * Canonical Dex-denial cause set for this actor (Master Spec v2.5 L1.2).
   *
   * @returns {ReadonlySet<string>}
   */
  getDenyDexCauses() {
    if (this._denyDexCauses instanceof Set) return this._denyDexCauses;
    const overloadedLevel = globalThis.pf1?.config?.encumbranceLevels?.overloaded ?? 3;
    const isOverloaded = (this.system?.attributes?.encumbrance?.level ?? 0) >= overloadedLevel;
    return collectDenyDexCauses({
      statusIds: this.statuses,
      hasNonStatusLoseDexFlag: this._nonStatusLoseDexToAC ?? Boolean(this.changeFlags?.has?.("loseDexToAC")),
      ...(isOverloaded ? { extraCauses: ["other"] } : {}),
    });
  }

  /**
   * Return a lightweight actor view with `skill` items excluded so internal rule/defense helpers
   * never trigger deprecated `SkillModel#tag` warnings while scanning owned items.
   *
   * @internal
   * @returns {object}
   */
  _getNonSkillItemsView() {
    if (!this.items) return this;
    const filtered = [];
    for (const item of this.items) {
      if (item?.type === "skill") continue;
      filtered.push(item);
    }
    return {
      items: filtered,
      rollOptions: this.rollOptions,
      pf1eNext: this.pf1eNext,
      hasUncannyDodge: this.hasUncannyDodge,
      system: this.system,
    };
  }

  /**
   * True iff this actor effectively loses positive Dex and Dodge bonuses to AC/CMD (Master Spec v2.5 L1.2).
   *
   * @returns {boolean}
   */
  getEffectiveLoseDexToAC() {
    if (typeof this._effectiveLoseDexToAC === "boolean") return this._effectiveLoseDexToAC;
    const view = typeof this._getNonSkillItemsView === "function" ? this._getNonSkillItemsView() : this;
    return effectiveDenyDex(this.getDenyDexCauses(), hasUncannyDodge(view));
  }

  /**
   * True iff flat-footed AC / flat-footed CMD denies positive Dex and Dodge bonuses (Master Spec v2.5 L1.2).
   *
   * @returns {boolean}
   */
  getFlatFootedDeniesDex() {
    if (typeof this._flatFootedDeniesDex === "boolean") return this._flatFootedDeniesDex;
    const view = typeof this._getNonSkillItemsView === "function" ? this._getNonSkillItemsView() : this;
    return flatFootedDeniesDex(this.getDenyDexCauses(), hasUncannyDodge(view));
  }

  /**
   * True iff a condition such as `helpless`, `paralyzed`, `petrified`, `sleep`, or `unconscious`
   * forces effective Dexterity to 0 (-5 modifier).
   *
   * @returns {boolean}
   */
  hasEffectiveDexZero() {
    if (typeof this._effectiveDexZero === "boolean") return this._effectiveDexZero;
    return hasEffectiveDexZeroCause(this.getDenyDexCauses());
  }

  getSourceDetails(paths, { rollData } = {}) {
    paths = Array.isArray(paths) ? paths : [paths];
    /** @type {pf1.components.SourceInfo[]} */
    const sources = [];

    const dexDenied = this.getEffectiveLoseDexToAC();

    /** @type {Array<pf1.components.SourceInfo>} */
    const positive = [],
      /** @type {Array<pf1.components.SourceInfo>} */
      negative = [];

    const addSource = (/** @type {pf1.models.components.Change} */ ch) => {
      const isPositive = ch.value >= 0;
      const group = isPositive ? positive : negative;

      // This Change's info entry data
      const newEntry = new pf1.components.SourceInfo(ch.value, ch);

      switch (ch.operator) {
        case "add":
          // Stacking entries
          if (pf1.config.stackingBonusTypes.has(ch.type)) {
            group.push(newEntry);
          }
          // Non-stacking entries
          else {
            // Assume this Change's info entry should be added
            let doAdd = true;

            // The value of the this Change's source info entry for this specific target
            let sumValue = ch.value;

            // Check if there already is an info entry with which this Change should be combined
            // This is the case for `enhancement` and `base` entries otherwise sharing parent and target
            const oldEntry = group.find((infoEntry) => {
              const hasSameParent = ch.parent && infoEntry.change?.document === ch.document;
              const isEnh
                = (infoEntry.change?.type === "base" && ch.type === "enh")
                  || (infoEntry.change?.type === "enh" && ch.type === "base");
              const hasSameTarget = infoEntry.change?.target === ch.target;
              return hasSameParent && isEnh && hasSameTarget;
            });

            if (oldEntry) {
              doAdd = false;
              if (oldEntry.change?.type === "base") {
                // This Change enhances an existing base
                oldEntry.value += ch.value;
                return;
              }
              else {
                // This Change replaces an existing `enhancement` entry with its own `base` entry, using the sum of both values
                sumValue += oldEntry.value;
                // Check whether the combined entry should exist, or if another entry is already better than it
                const hasHighestValue = !group.some((entry) => {
                  const isSameModifier = entry.type === newEntry.type;
                  const target = entry.change?.target;
                  const isSameTarget = target ? target === ch.target : true;
                  const hasHigherValue = entry.value > sumValue;
                  return isSameModifier && isSameTarget && hasHigherValue;
                });
                // If the merged entry is the best, replace the existing entry with it
                group.findSplice((entry) => entry === oldEntry, hasHighestValue ? newEntry.clone(sumValue) : undefined);
              }
            }

            // Determine whether there is an entry with a higher value; remove entries with lower values
            if (ch.type) {
              for (const oldEntry of group) {
                if (!oldEntry.change?.type) continue;
                const isSameType = oldEntry.change?.type === ch.type;
                if (!isSameType) continue;
                if (oldEntry.value < sumValue) {
                  group.findSplice((v) => v === oldEntry);
                }
                else {
                  doAdd = false;
                }
              }
            }

            if (doAdd) group.push(newEntry.clone());
          }
          break;
        case "set":
          positive.push(newEntry.clone());
          break;
      }
    };

    const changes = [...this.changes].filter((ch) => {
      if (ch.isEmpty) return false;

      const targets = ch.getSourceInfoTargets(this);
      return targets?.some((t) => paths.includes(t));
    });

    pf1.utils.changes.sortChanges(this, changes);

    for (const ch of changes) {
      addSource(ch);
    }

    // Add extra data
    rollData ??= this.getRollData();

    for (const grp of [positive, negative]) {
      for (const src of grp) {
        let srcValue
          = src.value === undefined
            ? RollPF.safeRollSync(src.change?.formula || "0", rollData, [src.change?.target, src, this].filter((x) => !!x), {
              suppressError: !this.isOwner,
            }).total
            : src.value;

        if (src.operator === "set") {
          let displayValue = srcValue;
          if (src.change?.isDistance) displayValue = pf1.utils.convertDistance(displayValue)[0];
          srcValue = _loc("PF1.SetTo", { value: displayValue });
        }

        if (src.operator === "add") {
          // Add sources only if they actually add something else than zero
          if (srcValue === 0 && src.ignoreNull !== true) continue;

          // Account for dex denied denying dodge bonuses
          if (dexDenied && srcValue > 0 && src.type === "dodge" && src.change?.isAC) continue;
        }

        // Join array values
        if (Array.isArray(srcValue)) {
          srcValue = pf1.utils.i18n.join(srcValue, "u");
        }

        src.value = srcValue;

        sources.push(src);
      }
    }

    if (typeof this.system.getSourceDetails === "function") {
      for (const path of paths) {
        this.system.getSourceDetails(path, sources);
      }
    }

    const stacking = pf1.config.stackingBonusTypes;
    const targetSources = Object.create(null);
    for (const source of sources) {
      const target = source.target || "_untargeted";
      targetSources[target] ??= [];
      targetSources[target].push(source);
    }

    for (const targetedEntries of Object.values(targetSources)) {
      const lastByType = Object.create(null);
      for (const entry of targetedEntries) {
        if (!stacking.has(entry.type) && (typeof entry.value !== "number" || entry.value >= 0)) {
          lastByType[entry.type] = entry;
        }
      }

      // Sets are all in positive group before sources are re-merged, preserving priority order. Thus the last set wins.
      const setIndex = targetedEntries.findLastIndex((entry) => entry.change?.operator === "set");

      for (let i = 0; i < targetedEntries.length; i++) {
        const entry = targetedEntries[i];
        const { type } = entry;

        if (!stacking.has(type)) {
          entry.disabled = entry.value >= 0 || typeof entry.value === "string";
          if (lastByType[type] === entry) entry.disabled = false;
        }

        if (i <= setIndex) entry.disabled = i !== setIndex;
      }
    }

    return sources;
  }

  /**
   * Cached override
   *
   * @override
   * @hidden
   * @category Foundry API
   * @type {ItemTypesMap}
   */
  get itemTypes() {
    // Let Foundry generate or retrieve its own cache
    const typeMap = super.itemTypes;

    // Do not redefine functions if already there
    if ("getName" in typeMap.base) return typeMap;

    // Enrich the arrays with getName() and getId()
    for (const items of Object.values(typeMap)) {
      Object.defineProperties(items, {
        getName: {
          value: function (name) {
            return this.find((i) => i.name === name);
          },
        },
        getId: {
          value: function (identifier) {
            return this.find((i) => i.system.tag === identifier);
          },
        },
      });
    }

    return typeMap;
  }

  /**
   * Returns first active owner, favoring players and uses active GM as fallback.
   *
   * @category Advanced
   * @type {foundry.documents.User | null}
   */
  get activeOwner() {
    const firstOwner
      = game.users
        .filter((u) => u.active && !u.isGM)
        .filter((u) => this.testUserPermission(u, "OWNER"))
        .sort((a, b) => pf1.utils.i18n.sortCollator(a.id, b.id))[0] ?? null;

    return firstOwner ?? game.users.activeGM;
  }

  /**
   * Get related combatants.
   *
   * @category Advanced
   * @param {pf1.documents.CombatPF} [combat=game.combat] Combat instance
   * @returns {pf1.documents.CombatantPF[]} Related combatants.
   */
  getCombatants(combat = game.combat) {
    return combat?.combatants.filter((c) => c.actor === this) ?? [];
  }

  /**
   * Whether current user can see through this actor.
   *
   * @category Advanced
   * @type {boolean}
   */
  get sharesVision() {
    /** @type {{default: boolean, users: Record<string,boolean>}} */
    const visionFlag = this.getFlag("pf1-next", "visionSharing");
    if (!visionFlag) return false;

    return visionFlag.users?.[game.user.id] ?? visionFlag.default ?? false;
  }

  /**
   * Deletes expired temporary active effects and disables linked expired buffs.
   *
   * @category Advanced
   * @param {object} [options] Additional options
   * @param {Combat} [options.combat] Combat to expire data in, if relevant
   * @param {number} [options.worldTime] - World time
   * @param {number} [options.timeOffset=0] Time offset from world time
   * @param {"turnStart" | "turnEnd" | "combat" | "time"} [options.event] - Expiration event
   * @param {number} [options.initiative] - Initiative based expiration marker
   * @param {DocumentModificationContext} [context] Document update context
   * @throws {Error} - With insufficient permissions to control the actor.
   * @returns {void}
   */
  async expireActiveEffects(
    {
      combat,
      timeOffset = 0,
      worldTime = null,
      event = null,
      initiative = null,
      departingRound = null,
      round = null,
      activeCombatantId = null,
      activeTokenId = null,
      activeActorUuid = null,
    } = {},
    context = {},
  ) {
    if (!this.isOwner) throw new Error("Must be owner");

    // Canonical world time.
    // Due to async code in numerous places and no awaiting of time updates, this can go out of sync of actual time.
    worldTime ??= game.time.worldTime;
    worldTime += timeOffset;

    // Effects that have timed out
    const expiredEffects = [];
    for (const ae of this.allApplicableEffects()) {
      if (
        ae.isExpired(event, {
          combat,
          initiative,
          worldTime,
          departingRound,
          round,
          activeCombatantId,
          activeTokenId,
          activeActorUuid,
        })
      ) {
        expiredEffects.push(ae);
      }
    }

    const updateAEs = [],
      deleteAEs = [],
      updateBuffs = [];

    // Determine
    for (const ae of expiredEffects) {
      let item = null;
      // Use AE parent when available
      if (ae.parent instanceof Item) item = ae.parent;
      // Otherwise support older origin cases
      else if (ae.origin) item = fromUuidSync(ae.origin, { relative: this });

      if (item) {
        if (item.type === "buff") {
          updateBuffs.push({ _id: item.id, "system.active": false });
        }
        else {
          // Ignore
          // TODO: Make this handling smarter?
          // System has no established concept for what non-buff AEs with duration mean however.
        }
      }
      else {
        if (ae.getFlag("pf1-next", "autoDelete")) {
          deleteAEs.push(ae.id);
        }
        else {
          // TODO: Leave for Foundry's expiry handling
          updateAEs.push({ _id: ae.id, disabled: true });
        }
      }
    }

    // Add context info for why this update happens to allow modules to understand the cause.
    foundry.utils.setProperty(context, "pf1.reason", "duration");

    const operations = [];

    if (deleteAEs.length) {
      operations.push({
        ...foundry.utils.deepClone(context),
        action: "delete",
        documentName: "ActiveEffect",
        ids: deleteAEs,
        parent: this,
      });
    }

    if (updateAEs.length) {
      operations.push({
        ...foundry.utils.deepClone(context),
        action: "update",
        documentName: "ActiveEffect",
        updates: updateAEs,
        parent: this,
      });
    }

    if (updateBuffs.length) {
      operations.push({
        ...foundry.utils.deepClone(context),
        action: "update",
        documentName: "Item",
        updates: updateBuffs,
        parent: this,
      });
    }

    await foundry.documents.modifyBatch(operations);
  }

  /**
   * Override to support toggling buffs and operating the system's condition tracks
   *
   * Called by {@link pf1.canvas.TokenHUDPF TokenHUD}
   *
   * Synced with Foundry v14.365
   *
   * @todo Add separate listener for buffs
   *
   * @override
   * @hidden
   * @category Foundry API
   * @param {string} statusId - Status/condition ID
   * @param {object} [options] - Additional options
   * @param {boolean} [options.active] - Force active state
   * @param {boolean} [options.overlay=false] - Overlay effect
   * @returns {Promise<pf1.documents.ActiveEffectPF | boolean | void>}
   */
  async toggleStatusEffect(statusId, { active, overlay = false } = {}) {
    const status = CONFIG.statusEffects[statusId];
    if (status?._id) return super.toggleStatusEffect(statusId, { active, overlay });

    // Support toggling buffs via token HUD
    const [, buffId] = statusId?.split("buff-") ?? [];
    if (buffId) {
      /** @type {pf1.documents.ItemPF<pf1.models.item.BuffModel>} */
      const buff = this.items.get(buffId);
      if (!buff) throw new Error(`Buff not found to toggle: ${buffId}`);
      const isActive = buff.activeState;
      const state = active ?? !isActive;
      if (state === isActive) return;

      await buff.setActive(state);
      // Slight deviation from API, we do not return created AE here (we don't know if one was created or re-used).
      return state;
    }

    // TODO: Check if this is primary condition, deny modification if not

    // TODO: When disabling, consider if the condition is granted by something else and thus don't touch it here?
    const condition = pf1.registry.conditions.get(statusId);
    if (condition) {
      let aeData = active;
      const isActive = this.statuses.has(statusId); // Get current state
      if (overlay && !isActive) aeData = { flags: { core: { overlay: true } } };
      if (aeData !== undefined) return this.setCondition(statusId, aeData);
      return this.toggleCondition(statusId);
    }

    return super.toggleStatusEffect(statusId, { active, overlay });
  }

  /**
   * Condition immunities
   *
   * @experimental
   * @category Advanced
   * @returns {Set<string>} - Set of immunity IDs.
   */
  getConditionImmunities() {
    const defs = this.system.getDefenses?.() ?? {};

    const ci = new Set(defs.ci);
    // Include PF1e-Next Rule Element condition immunities (e.g., Aura of Courage fear immunity)
    // BEFORE expanding immunity categories into tracked condition IDs!
    const extracted = extractActorDefenses(this);
    for (const entry of extracted.conditionImmunity) {
      ci.add(entry);
    }

    // Bestiary pp. 307-309: Auto-derive mandatory creature-type immunities (undead, construct, plant, elemental, vermin, ooze)
    const rawTypes = this.system?.traits?.creatureTypes;
    const creatureTypesList = [];
    if (rawTypes instanceof Set || Array.isArray(rawTypes)) {
      for (const t of rawTypes) creatureTypesList.push(String(t));
    }
    else if (rawTypes && typeof rawTypes === "object") {
      const iterable = rawTypes.total ?? rawTypes.standard ?? rawTypes.value;
      if (iterable instanceof Set || Array.isArray(iterable)) {
        for (const t of iterable) creatureTypesList.push(String(t));
      }
      if (rawTypes.custom instanceof Set || Array.isArray(rawTypes.custom)) {
        for (const t of rawTypes.custom) creatureTypesList.push(String(t));
      }
    }
    if (creatureTypesList.length > 0) {
      const isMindless = this.system?.mindless === false ? false : undefined;
      for (const imm of getCreatureTypeImmunities(creatureTypesList, { isMindless })) {
        ci.add(imm);
      }
    }

    // Map immunities to actual conditions
    // TODO: Unify the IDs where possible
    const mindAffectingConditions = [
      "confused",
      "shaken",
      "frightened",
      "panicked",
      "cowering",
      "fascinated",
      "dazed",
      "sleep",
    ];
    const condToImmMap = {
      confuse: ["confused"],
      daze: ["dazed"],
      dazzle: ["dazzled"],
      fatigue: ["fatigued"],
      fear: pf1.registry.conditions.conditionsInTrack("fear"),
      mindAffecting: mindAffectingConditions,
      mindaffecting: mindAffectingConditions,
      "mind-affecting": mindAffectingConditions,
      sicken: ["sickened"],
      paralyze: ["paralyzed"],
      petrify: ["petrified"],
      stun: ["stunned"],
    };

    if (this.system?.mindless) {
      ci.add("mindAffecting");
    }

    for (const [key, conditions] of Object.entries(condToImmMap)) {
      if (ci.has(key)) {
        for (const cond of conditions) ci.add(cond);
      }
    }

    return ci;
  }

  /**
   * Per-actor type initiative options
   *
   * @experimental
   * @abstract
   * @category Internal
   * @returns {object} - Options object
   */
  getInitiativeOptions() {
    return this.system.getInitiativeOptions?.() ?? {};
  }

  /**
   * Initialization before system or document prepareBaseData()
   *
   * @hidden
   * @internal
   * @category Internal
   */
  _initData() {
    // Reset previous information
    this.changes.clear();

    Object.defineProperties(this, {
      changeFlags: {
        value: new Set(),
        writable: false,
        enumerable: false,
        configurable: true,
      },
    });

    this.itemFlags.boolean = Object.create(null);
    this.itemFlags.dictionary = Object.create(null);
    this.pf1eNext = null;
    this._preEvaluatedNegativeAc = null;
    this._pf1eNextProjectionSnapshot = null;
    this._pf1eNextProjectedDeltas = null;
  }

  /**
   * @remarks
   * - Only because system.prepareBaseData() runs before this.prepareBaseData()
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareData() {
    this._initData();

    super.prepareData();

    // Call finalize data here to make it happen reliably at the end
    this.system._finalizeData?.();

    // Final roll data invalidation
    this._rollData = null;
  }

  /**
   * Prepare actor data before items are prepared.
   *
   * @remarks - Called after system.prepareBaseData() by Foundry
   *
   * @override
   * @category Foundry API
   */
  prepareBaseData() {
    super.prepareBaseData();

    Object.defineProperties(this, {
      _rollData: {
        value: null,
        enumerable: false,
        writable: true,
        configurable: false,
      },
    });

    // Reset equipment info
    const equipment = Object.create(null);
    equipment.armor = Object.create(null);
    equipment.armor.type = pf1.config.armorTypes.none;
    equipment.armor.id = undefined;
    equipment.shield = Object.create(null);
    equipment.shield.type = pf1.config.shieldTypes.none;
    equipment.shield.id = undefined;

    Object.defineProperties(this, {
      equipment: {
        value: equipment,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      classes: {
        value: Object.create(null),
        enumerable: false,
        writable: true,
        configurable: true,
      },
      skills: {
        value: new foundry.utils.Collection(),
        enumerable: false,
        writable: true,
        configurable: true,
      },
    });

    const hookId = "pf1.actor.prepareBaseData";
    pf1.utils.internal.callOldHook("pf1PrepareBaseActorData", hookId, false, this);
    pf1.utils.internal.callHook(hookId, this);
  }

  /**
   * Augment the basic actor data with additional dynamic data.
   *
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Snapshot any AC changes already evaluated negative prior to applyChanges() (RE-006 dedupe guard)
    const preEvaluatedNegativeAc = new Set();
    for (const ch of this.changes) {
      if (ch.target === "ac" && ch.operator === "add" && typeof ch.value === "number" && ch.value < 0) {
        preEvaluatedNegativeAc.add(ch.uniqueId);
      }
    }
    this._preEvaluatedNegativeAc = preEvaluatedNegativeAc;

    pf1.utils.changes.applyChanges(this);

    const hookId = "pf1.actor.prepareDerivedData";
    pf1.utils.internal.callOldHook("pf1PrepareDerivedActorData", hookId, false, this);
    pf1.utils.internal.callHook(hookId, this);

    for (const item of this.items) {
      item.system._preparePostChanges?.();
    }

    this._rollData = null; // Reset again
    this.system._preparePostChanges?.();

    this._finalizeItems();
    this._preparePf1eNext();
  }

  /**
   * Prepare non-breaking PF1e-Next 5-stage acyclic rule-element pipeline state on `actor.pf1eNext`.
   * Master Spec v2.5 L2.6: strictly token-scoped spatial state (never reads legacy actor-wide `auraRules`).
   *
   * @internal
   * @category PF1e-Next
   * @param {{ spatialState?: any, spatialTokenRef?: { sceneId: string, tokenId: string } | null, spatialRegistry?: any, isPlayerAction?: boolean }} [spatialOptions]
   */
  _preparePf1eNext(spatialOptions = {}) {
    // Ensure idempotency if `_preparePf1eNext()` is re-invoked without a full `reset()` / `_initData()`.
    if (this._pf1eNextProjectionSnapshot) {
      revertPf1eNextSystemProjection(this);
    }

    let rulesetVariant = "paizo_1pp";
    try {
      const configured = globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "rulesetVariant");
      if (configured === "eitr_2021" || configured === "paizo_1pp") {
        rulesetVariant = configured;
      }
    }
    catch {
      // Setting may not yet be registered during Phase 0 ramp
    }

    const baseAbilities = {};
    const abilityDamage = {};
    const abilityPenalty = {};
    if (this.system?.abilities) {
      for (const abl of ["str", "dex", "con", "int", "wis", "cha"]) {
        const entry = this.system.abilities[abl];
        if (!entry) continue;
        // Preserve nullable non-abilities (e.g., Undead/Construct Con —, Incorporeal Str —, Mindless Int —)
        const hasNoScore = Boolean(this.changeFlags?.has?.(`noAblScore.${abl}`))
          || entry.value === null
          || entry.total === null;
        baseAbilities[abl] = hasNoScore ? null : (entry.total ?? entry.value ?? 10);
        abilityDamage[abl] = entry.damage ?? 0;
        abilityPenalty[abl] = entry.penalty ?? 0;
      }
    }

    const classes = {};
    if (this.classes && typeof this.classes === "object") {
      for (const [tag, clsData] of Object.entries(this.classes)) {
        const lvl = Number(clsData?.level ?? clsData?.system?.level ?? 0);
        if (lvl > 0) classes[tag] = lvl;
      }
    }
    const classItems = this.itemTypes?.class
      ?? (this.items ? Array.from(this.items).filter((i) => i?.type === "class") : []);
    if (Object.keys(classes).length === 0 && classItems.length > 0) {
      for (const clsItem of classItems) {
        const lvl = Number(clsItem?.system?.level ?? 0);
        if (lvl <= 0) continue;
        const rawTag = String(clsItem?.system?.tag || clsItem?.name || "")
          .trim()
          .toLowerCase()
          .replaceAll(/[^a-z0-9_]+/g, "_")
          .replaceAll(/^_+|_+$/g, "");
        if (rawTag) classes[rawTag] = (classes[rawTag] ?? 0) + lvl;
      }
    }

    const nonSkillView = typeof this._getNonSkillItemsView === "function" ? this._getNonSkillItemsView() : this;
    const items = [];
    const equippedArmors = [];
    if (this.items) {
      for (const item of nonSkillView.items) {
        const extracted = extractPipelineItemMetadata(item, nonSkillView);
        if (extracted.equippedArmor) {
          equippedArmors.push(extracted.equippedArmor);
        }

        if (extracted.rules.length > 0 || extracted.isPhysicalGear || extracted.isSizeSpell) {
          items.push(extracted.pipelineItem);
        }
      }
    }

    const rawSize = this.system?.traits?.size;
    const sizeKey
      = typeof rawSize?.value === "number"
        ? (pf1.utils.Size?.getKey?.(rawSize.value) ?? rawSize.base ?? "med")
        : (typeof rawSize === "string"
            ? rawSize
            : (rawSize?.base ?? "med"));
    const stature = this.system?.traits?.stature === "long" ? "long" : "tall";
    const saves = this.system?.attributes?.savingThrows;
    const useFractionalSaves = Boolean(globalThis.pf1?.settings?.fractional);
    const computeBaseSave = (saveId) => {
      const explicitBase = saves?.[saveId]?.base;
      let total = Number.isFinite(Number(explicitBase)) ? Number(explicitBase) : 0;
      if (classItems.length > 0) {
        if (useFractionalSaves) {
          const { baseTotal, hasGoodSave } = computeExactFractionalSaveTotal(classItems, saveId);
          total += baseTotal + (hasGoodSave ? 2 : 0);
        }
        else {
          for (const clsItem of classItems) {
            const saveEntry = clsItem?.system?.savingThrows?.[saveId];
            if (!saveEntry) continue;
            const hasExplicitHd = clsItem?.system?.hitDice !== undefined || clsItem?.system?.level !== undefined;
            const clsHd = clsItem?.system?.hitDice ?? clsItem?.system?.level ?? 0;
            if (hasExplicitHd && !(clsHd > 0) && saveEntry.value !== "custom") continue;
            const clsBase = Number(saveEntry.base ?? 0);
            if (Number.isFinite(clsBase)) total += clsBase;
          }
        }
      }
      return total;
    };
    const baseSaves = {
      fort: computeBaseSave("fort"),
      ref: computeBaseSave("ref"),
      will: computeBaseSave("will"),
    };

    // Master Spec v2.5 L2.6: resolve spatial aura rules & AMF strictly per token (NEVER actor-wide flags!)
    const hasExplicitSpatialArgs = spatialOptions && Object.keys(spatialOptions).length > 0;
    const effectiveSpatialOptions = hasExplicitSpatialArgs
      ? spatialOptions
      : (this._pf1eNextSpatialOptions ?? {});
    const {
      resolvedSpatialState,
      inAntimagicField,
      spatialRefusalReason,
    } = typeof this._resolveSpatialAmfState === "function"
      ? this._resolveSpatialAmfState(effectiveSpatialOptions)
      : (() => {
          const spatialRegistry = effectiveSpatialOptions?.spatialRegistry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
          let state = effectiveSpatialOptions?.spatialState ?? null;
          let refusal = null;
          if (!state) {
            const explicitTokenRef = effectiveSpatialOptions?.spatialTokenRef
              ?? (this.isToken && this.token?.id
                ? { sceneId: String(this.token.parent?.id ?? "default-scene"), tokenId: String(this.token.id) }
                : null);
            if (explicitTokenRef) {
              const lookup = spatialRegistry.resolveSpatialStateForActor({
                actorKey: String(this.uuid ?? this.id ?? ""),
                tokenRef: explicitTokenRef,
                isPlayerAction: effectiveSpatialOptions?.isPlayerAction === true,
              });
              if (lookup.ok) state = lookup.state;
              else if (lookup.reason !== "token-not-found") refusal = lookup.reason;
            }
          }
          return {
            resolvedSpatialState: state,
            inAntimagicField: Boolean(state?.inAntimagicField),
            spatialRefusalReason: refusal,
          };
        })();

    if (hasExplicitSpatialArgs) {
      this._pf1eNextSpatialOptions = spatialOptions;
    }

    // When token-scoped AMF state changes on a live Foundry ActorPF (e.g. entering/leaving an
    // Antimagic Field via `_preparePf1eNext({ spatialState })`), reset & re-prepare the actor once
    // (`reset()` restores DataModel fields from `_source` before calling `prepareData()`) so
    // `_prepareChanges()` and `applyChanges()` suppress or restore legacy magical `system.changes`.
    const appliedAmf = Boolean(this._pf1eNextAppliedAmf);
    if (
      (typeof this.reset === "function" || typeof this.prepareData === "function")
      && !this._pf1eNextRepreparing
      && inAntimagicField !== appliedAmf
    ) {
      this._pf1eNextRepreparing = true;
      try {
        if (typeof this.reset === "function") this.reset();
        else this.prepareData();
      }
      finally {
        this._pf1eNextRepreparing = false;
      }
      return;
    }
    this._pf1eNextAppliedAmf = inAntimagicField;

    const activeAuraRules = Array.isArray(resolvedSpatialState?.activeRules)
      ? resolvedSpatialState.activeRules
      : [];
    const effectiveStatuses = typeof this.getNonAuraManagedStatuses === "function"
      ? this.getNonAuraManagedStatuses()
      : (this.statuses ?? new Set());

    // Collect known skill identifiers so `all-skills` selectors project cleanly to `skill:*`
    const knownSkillsSet = new Set();
    if (this.skills && typeof this.skills.keys === "function") {
      for (const key of this.skills.keys()) {
        if (key) knownSkillsSet.add(String(key));
      }
    }
    if (this.system?.skills && typeof this.system.skills === "object") {
      for (const [key, skl] of Object.entries(this.system.skills)) {
        if (key) knownSkillsSet.add(String(key));
        if (skl?.subSkills && typeof skl.subSkills === "object") {
          for (const subKey of Object.keys(skl.subSkills)) {
            if (subKey) knownSkillsSet.add(`${key}.${subKey}`);
          }
        }
      }
    }
    if (Array.isArray(this.itemTypes?.skill)) {
      for (const sklItem of this.itemTypes.skill) {
        const fid = sklItem?.system?.fullIdentifier ?? sklItem?.system?.identifier;
        if (fid) knownSkillsSet.add(String(fid));
      }
    }
    const knownSkills = [...knownSkillsSet];

    // Forward negative levels (`energyDrain`) into pipeline conditions and roll context stacks
    const energyDrain = Math.max(0, Math.trunc(Number(this.system?.attributes?.energyDrain ?? 0) || 0));
    const baseRollContextValues = new Map();
    const pipelineConditions = [...effectiveStatuses];
    if (energyDrain > 0) {
      baseRollContextValues.set("condition:energy-drained:stacks", energyDrain);
      baseRollContextValues.set("actor:energyDrain", energyDrain);
      const hasEnergyDrained = pipelineConditions.some((cond) => {
        const norm = String(cond).trim().toLowerCase();
        return norm === "energy-drained" || norm === "energydrain" || norm === "energy_drained";
      });
      if (!hasEnergyDrained) {
        pipelineConditions.push("energy-drained");
      }
    }

    const effectiveRollOptionToggles = (() => {
      const merged = {};
      const activeStances = this.flags?.["pf1-next"]?.activeStances;
      if (Array.isArray(activeStances)) {
        for (const opt of activeStances) {
          const key = String(opt ?? "").trim();
          if (key) merged[key] = true;
        }
      }
      const explicitRollOptions = this.flags?.["pf1-next"]?.rollOptions ?? this.flags?.pf1?.rollOptions;
      if (explicitRollOptions && typeof explicitRollOptions === "object") {
        for (const [rawKey, val] of Object.entries(explicitRollOptions)) {
          const key = String(rawKey ?? "").trim();
          if (!key || val === undefined || val === null) continue;
          merged[key] = val;
        }
      }
      return merged;
    })();
    const primaryStoredChoices = this.flags?.["pf1-next"]?.choices ?? this.flags?.pf1?.choices ?? {};
    const effectiveStoredChoices = this.flags?.pf1?.choices && this.flags?.["pf1-next"]?.choices
      ? { ...this.flags.pf1.choices, ...primaryStoredChoices }
      : primaryStoredChoices;
    const effectiveLoseDexToAC = typeof this.getEffectiveLoseDexToAC === "function"
      ? this.getEffectiveLoseDexToAC()
      : Boolean(this.changeFlags?.has?.("loseDexToAC"));
    const effectiveDenyDexCauses = typeof this.getDenyDexCauses === "function"
      ? this.getDenyDexCauses()
      : collectDenyDexCauses({
          statusIds: effectiveStatuses,
          hasNonStatusLoseDexFlag: this._nonStatusLoseDexToAC ?? Boolean(this.changeFlags?.has?.("loseDexToAC")),
        });
    const effectiveHasUncannyDodge = typeof this._hasUncannyDodge === "boolean"
      ? this._hasUncannyDodge
      : hasUncannyDodge(nonSkillView);
    const effectiveLevel = this.system?.details?.level?.value ?? 1;
    const effectiveBab = this.system?.attributes?.bab?.total ?? 0;
    const effectiveArmorMaxDex = this.system?.attributes?.maxDexBonus ?? null;

    const prepared = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: this.id ?? "actor",
      rulesetVariant,
      rules: activeAuraRules,
      baseRollContext: { options: new Set(), values: baseRollContextValues },
      items,
      baseAbilities,
      abilityDamage,
      abilityPenalty,
      baseSize: sizeKey,
      stature,
      level: effectiveLevel,
      bab: effectiveBab,
      baseSaves,
      classes,
      knownSkills,
      energyDrain,
      armorMaxDex: effectiveArmorMaxDex,
      equippedArmors,
      loseDexToAC: effectiveLoseDexToAC,
      denyDexCauses: effectiveDenyDexCauses,
      hasUncannyDodge: effectiveHasUncannyDodge,
      conditions: pipelineConditions,
      inAntimagicField,
      rollOptionToggles: effectiveRollOptionToggles,
      storedChoices: effectiveStoredChoices,
    });

    // Merge legacy `system.changes` AMF suppression diagnostics with pipeline rule-element diagnostics
    // (deduplicating by itemId so items carrying both legacy changes and rules are counted once).
    const pipelineSuppressed = prepared.stage4.derived.diagnostics.suppressedAntimagic ?? [];
    const legacySuppressed = inAntimagicField && Array.isArray(this._pf1eNextLegacySuppressedAntimagic)
      ? this._pf1eNextLegacySuppressedAntimagic
      : [];
    const legacySuppressedItemIds = new Set(legacySuppressed.map((d) => String(d?.itemId ?? "")).filter(Boolean));
    let mergedSuppressed = pipelineSuppressed;
    if (legacySuppressed.length > 0) {
      const seenItemIds = new Set(pipelineSuppressed.map((d) => d.itemId).filter(Boolean));
      const additions = legacySuppressed.filter((d) => !d.itemId || !seenItemIds.has(d.itemId));
      if (additions.length > 0) {
        mergedSuppressed = Object.freeze([...pipelineSuppressed, ...additions]);
      }
    }

    const mergedDiagnostics = mergedSuppressed === pipelineSuppressed
      ? prepared.stage4.derived.diagnostics
      : Object.freeze({
          ...prepared.stage4.derived.diagnostics,
          suppressedAntimagic: mergedSuppressed,
        });
    const mergedDerived = mergedDiagnostics === prepared.stage4.derived.diagnostics
      ? prepared.stage4.derived
      : Object.freeze({
          ...prepared.stage4.derived,
          diagnostics: mergedDiagnostics,
        });
    const mergedStage1 = mergedSuppressed === pipelineSuppressed
      ? prepared.stage1
      : Object.freeze({
          ...prepared.stage1,
          suppressedAntimagicCount: mergedSuppressed.length,
          suppressedAntimagicDiagnostics: mergedSuppressed,
        });

    // Project non-mirrored authored `system.rules` / `flags["pf1-next"].rules` deltas onto live `actor.system.*`
    const projectedDeltas = projectPf1eNextRulesOntoActorSystem(this, {
      nonSkillView,
      rulesetVariant,
      baseAbilities,
      abilityDamage,
      abilityPenalty,
      sizeKey,
      stature,
      level: effectiveLevel,
      bab: effectiveBab,
      baseSaves,
      classes,
      knownSkills,
      energyDrain,
      armorMaxDex: effectiveArmorMaxDex,
      equippedArmors,
      loseDexToAC: effectiveLoseDexToAC,
      denyDexCauses: effectiveDenyDexCauses,
      hasUncannyDodgeFlag: effectiveHasUncannyDodge,
      pipelineConditions,
      inAntimagicField,
      rollOptionToggles: effectiveRollOptionToggles,
      storedChoices: effectiveStoredChoices,
      baseRollContextValues,
      legacySuppressedItemIds,
    });

    this.pf1eNext = Object.freeze({
      pipeline: DEFAULT_ACTOR_PREPARATION_PIPELINE,
      stage1: mergedStage1,
      stage2: prepared.stage2,
      stage3: prepared.stage3,
      stage4: prepared.stage4,
      spatialState: resolvedSpatialState,
      inAntimagicField,
      spatialRefusalReason,
      derived: mergedDerived,
      diagnostics: mergedDiagnostics,
      projectedDeltas,
      evaluateRollContext: (domain, extraPredicates) =>
        DEFAULT_ACTOR_PREPARATION_PIPELINE.evaluateRollContext(prepared.stage4, domain, extraPredicates),
      resolveDamageDefenses: (instances, options) => this.resolveDamageDefenses(instances, options),
    });

    globalThis.Hooks?.callAll?.("pf1.actor.preparePf1eNext", this, this.pf1eNext);
  }

  /**
   * Domain-layer PF1e RAW damage defense resolution seam (DR, ER, Hardness, Immunity, Vulnerability,
   * Evasion, Improved Evasion, Stalwart, Mettle, Improved Mettle).
   *
   * Evaluates incoming typed damage instances against both PF1e-Next `ResistanceDR` rule elements
   * and legacy `actor.system.traits` defenses without UI dialog coupling (RE-001, RE-002, RE-008, RE-010).
   *
   * @category PF1e-Next
   * @param {Array<object>} instances - Typed incoming damage instances.
   * @param {object} [options] - Optional save/spell context (`save`, `isSpellOrSupernatural`).
   * @returns {import("@root/rules/index.ts").ResolvedIncomingDamage}
   */
  resolveDamageDefenses(instances = [], options = {}) {
    // Single canonical source of truth: merges BOTH PF1e-Next `stage4.derived.defenses` Rule Elements
    // AND live Foundry v12/v14 `actor.system.traits` defenses (100% parity with Attack & Spell target profiles).
    const extracted = extractActorDefenses(this);
    const dr = extracted.dr.map((entry) => ({
      ...(entry.id ? { id: entry.id } : {}),
      value: entry.value,
      bypassLogic: entry.bypassLogic,
      bypassTraits: [...entry.bypassTraits],
      poolMax: entry.poolMax ?? null,
      ...(entry.poolRemaining === undefined ? {} : { poolRemaining: entry.poolRemaining }),
      sourceLabel: entry.sourceLabel ?? "Actor DR",
    }));
    const energyResistance = new Map();
    const energyResistancePools = [];
    for (const er of extracted.energyResistance) {
      if (er.poolRemaining !== undefined || er.poolMax !== undefined) {
        energyResistancePools.push({
          ...(er.id ? { id: er.id } : {}),
          energyType: er.energyType,
          value: er.value,
          poolMax: er.poolMax ?? null,
          ...(er.poolRemaining === undefined ? {} : { poolRemaining: er.poolRemaining }),
          sourceLabel: er.sourceLabel ?? `ER ${er.value} (${er.energyType})`,
        });
      }
      else {
        energyResistance.set(er.energyType, Math.max(energyResistance.get(er.energyType) ?? 0, er.value));
      }
    }
    const hardness = extracted.hardness;
    const damageImmunities = new Set(extracted.energyImmunity);
    const conditionImmunities = new Set(extracted.conditionImmunity);
    const vulnerabilities = new Set(extracted.energyVulnerability);

    const normalized = instances.map((inst) => {
      const amount = Number(inst?.amount ?? inst?.value ?? 0);
      const allTypes = inst?.types ? [...inst.types] : [];
      const damageType = String(
        inst?.damageType
        ?? allTypes[0]
        ?? "untyped",
      );
      const secondaryDamageTypes = Array.isArray(inst?.secondaryDamageTypes)
        ? inst.secondaryDamageTypes.map(String).filter(Boolean)
        : allTypes.slice(1).map(String).filter(Boolean);
      const traitsList = Array.isArray(inst?.traits)
        ? inst.traits
        : (inst?.materials ? [...inst.materials] : []);
      const partTraitsList = Array.isArray(inst?.partTraits) ? inst.partTraits : null;
      return {
        amount,
        damageType,
        ...(secondaryDamageTypes.length > 0 ? { secondaryDamageTypes } : {}),
        traits: traitsList,
        ...(partTraitsList && partTraitsList.length > 0 ? { partTraits: partTraitsList } : {}),
        enhancementBonus: Number(inst?.enhancementBonus ?? 0),
        ...(typeof inst?.isActualAdamantine === "boolean" ? { isActualAdamantine: inst.isActualAdamantine } : {}),
        ...(typeof inst?.isMagical === "boolean" ? { isMagical: inst.isMagical } : {}),
        ...(typeof inst?.isRanged === "boolean" ? { isRanged: inst.isRanged } : {}),
        ...(typeof inst?.isCritBonus === "boolean" ? { isCritBonus: inst.isCritBonus } : {}),
        ...(typeof inst?.hitGroup === "number" && Number.isFinite(inst.hitGroup) ? { hitGroup: inst.hitGroup } : {}),
        ...(typeof inst?.isPhysical === "boolean" ? { isPhysical: inst.isPhysical } : {}),
        ...(typeof inst?.isPrecision === "boolean" ? { isPrecision: inst.isPrecision } : {}),
        ...(typeof inst?.partGhostTouch === "boolean" ? { partGhostTouch: inst.partGhostTouch } : {}),
        ...(typeof inst?.partMagical === "boolean" ? { partMagical: inst.partMagical } : {}),
        ...(typeof inst?.ignoresDR === "boolean" ? { ignoresDR: inst.ignoresDR } : {}),
        ...(typeof inst?.ignoresHardness === "boolean" ? { ignoresHardness: inst.ignoresHardness } : {}),
        ...(typeof inst?.isNaturalAttack === "boolean" ? { isNaturalAttack: inst.isNaturalAttack } : {}),
        ...(typeof inst?.isChannelEnergy === "boolean" ? { isChannelEnergy: inst.isChannelEnergy } : {}),
        ...(typeof inst?.fullDamageToObjects === "boolean" ? { fullDamageToObjects: inst.fullDamageToObjects } : {}),
        ...(Array.isArray(inst?.attackerDrTraits) && inst.attackerDrTraits.length > 0 ? { attackerDrTraits: inst.attackerDrTraits } : {}),
        ...(Array.isArray(inst?.attackerAlignmentSubtypes) && inst.attackerAlignmentSubtypes.length > 0
          ? { attackerAlignmentSubtypes: inst.attackerAlignmentSubtypes }
          : {}),
        ...(inst?.nonlethal === true ? { nonlethal: true } : {}),
      };
    });

    return resolveIncomingDamage(
      {
        dr,
        energyResistance,
        ...(energyResistancePools.length > 0 ? { energyResistancePools } : {}),
        hardness,
        damageImmunities,
        conditionImmunities,
        vulnerabilities,
        ...(extracted.immunePrecision ? { immunePrecision: true } : {}),
        ...(extracted.immuneCritical ? { immuneCritical: true } : {}),
        ...(extracted.incorporeal ? { incorporeal: true } : {}),
        ...(extracted.isObject ? { isObject: true } : {}),
        ...(extracted.creatureTypes?.includes("undead") ? { isUndead: true } : {}),
        ...(extracted.creatureTypes?.length > 0 ? { creatureTypes: extracted.creatureTypes } : {}),
        ...(extracted.swarmSize ? { swarmSize: extracted.swarmSize } : {}),
        ...(extracted.regeneration
          ? { regeneration: extracted.regeneration }
          : (() => {
              const flagRegen = this.flags?.["pf1-next"]?.regeneration;
              const flagList = [
                ...(Array.isArray(flagRegen?.suppressedByDamageTypes) ? flagRegen.suppressedByDamageTypes : []),
                ...(Array.isArray(flagRegen?.suppressedBy) ? flagRegen.suppressedBy : []),
              ].map((t) => String(t ?? "").trim()).filter(Boolean);
              if (flagList.length === 0) return {};
              return {
                regeneration: {
                  amount: Math.max(1, Math.floor(Number(flagRegen?.amount ?? 1) || 1)),
                  suppressedBy: flagList,
                },
              };
            })()),
        ...(extracted.saveFeatures ? { saveFeatures: extracted.saveFeatures } : {}),
      },
      normalized,
      {
        ...(options?.save ? { save: options.save } : {}),
        ...(options?.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
        ...(typeof options?.isWeaponAttack === "boolean" ? { isWeaponAttack: options.isWeaponAttack } : {}),
        ...(typeof options?.isAreaEffect === "boolean" ? { isAreaEffect: options.isAreaEffect } : {}),
        ...(typeof options?.ignoresDR === "boolean" ? { ignoresDR: options.ignoresDR } : {}),
        ...(typeof options?.isChannelEnergy === "boolean" ? { isChannelEnergy: options.isChannelEnergy } : {}),
        ...(Array.isArray(options?.attackerAlignmentSubtypes) && options.attackerAlignmentSubtypes.length > 0
          ? { attackerAlignmentSubtypes: options.attackerAlignmentSubtypes }
          : {}),
      },
    );
  }

  /**
   * @internal
   * @category Internal
   */
  _prepareLinks() {
    for (const item of this.items) {
      const links = item.system.links;
      if (!links) continue;

      for (const [type, group] of Object.entries(links)) {
        for (const link of group) {
          // HACK: fromUuid[Sync]() causes recursive synth actor initialization at world launch, so we do this instead
          if (!link.uuid) {
            // console.warn(`"${item.name}" on "${this.name}" has invalid link in "${type}"`, { link, item });
            continue;
          }

          // Ignore non-relative links
          if (!link.uuid.startsWith(".")) continue;

          const linkData = foundry.utils.parseUuid(link.uuid, { relative: this });
          const linkedItem = this.items.get(linkData?.id);
          if (!linkedItem) continue; // Ignore items not on current actor

          if (type === "children") linkedItem.links.parent = item;
        }
      }
    }
  }

  /**
   * @internal
   * @category Document
   */
  _finalizeItems() {
    for (const item of this.items) {
      item._finalizeData();
      this.system._onItemReady?.(item);
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @returns {object}
   */
  getRollData(options = {}) {
    options.cache ??= true;
    options.refresh ??= false;

    let result;
    if (options.refresh === false) {
      result = this._rollData;
      if (result) options.cache = false; // Do not re-cache
      else options.refresh = true; // Must refresh
    }

    result ??= this.system.getRollData?.(options) ?? this.system;

    // Call hook
    const hookId = "pf1.rollData";
    pf1.utils.internal.callOldHook("pf1GetRollData", hookId, this, result);
    pf1.utils.internal.callHook(hookId, this, result);

    if (options.cache) {
      // Plain strong reference instead of WeakRef: V8 keeps WeakRef targets strongly alive
      // in weak_refs_keep_during_job until the end of the microtask/job (~10 MB/actor across
      // applyChanges refreshes). The cache is explicitly cleared on prepareData/prepareBaseData/
      // prepareDerivedData so overwriting it frees the previous rollData immediately.
      this._rollData = result;
    }

    return result;
  }

  /**
   * Movement details for current movement
   *
   * @abstract
   * @category Advanced
   * @param {MovementType} type
   * @returns {MovementInfo | void}
   */
  getMovement(type) {
    return this.system.getMovement?.(type);
  }

  /**
   * @deprecated - In favor for {@link items}. Will be removed with PF1 v13.
   * @category Deprecated
   * @returns {pf1.documents.ItemPF[]} All items on this actor, including those in containers.
   */
  get allItems() {
    foundry.utils.logCompatibilityWarning(
      "Actor#allItems is deprecated in favor of Actor#items",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    return [...this.items];
  }

  /**
   * Get Defenses
   *
   * Calls `this.system.getDefenses()`.
   *
   * @category User
   * @returns {Defenses | void} - Collected defense data
   */
  getDefenses() {
    return this.system.getDefenses?.();
  }

  /**
   * Get challenge rating.
   * Applies CR offset modifications from templates.
   *
   * @deprecated - In favor of `actor.system.getCR()`.
   * @internal
   * @category Deprecated
   * @param {object} [options]
   * @returns {number} - CR
   */
  getCR(options) {
    return this.system.getCR?.(options) ?? NaN;
  }

  /**
   * Categorize classes
   *
   * @internal
   * @category Internal
   * @param {pf1.documents.ItemPF} classes - Class items. Must be already sorted as needed.
   * @returns {Array<pf1.documents.ItemPF[]>} - Array of class groups in order of priority
   */
  static _getCategorizedClasses(classes) {
    const pc = [],
      npc = [],
      racial = [];

    for (const cls of classes) {
      if (cls.subType === "racial") racial.push(cls);
      else if (cls.subType === "npc") npc.push(cls);
      else pc.push(cls);
    }

    return [racial, pc, npc];
  }

  /* ----- Utility ----- */

  /**
   * Actor's current race item.
   *
   * @category User
   * @type {pf1.documents.ItemPF<pf1.models.item.RaceModel> | null}
   */
  get race() {
    return this.itemTypes.race[0] ?? null;
  }

  /**
   * All skill IDs relevant to this actor
   *
   * @deprecated - Use .skills.keys() instead.
   * @category User
   * @type {Array<string>}
   */
  get allSkills() {
    foundry.utils.logCompatibilityWarning("ActorPF#allSkills is deprecated in favor of ActorPF#skills.keys()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return [...this.skills.keys()];
  }

  #VISION_SHEET;

  /**
   * The VisionSharingSheet instance for this actor
   *
   * @type {VisionSharingSheet}
   */
  get visionSharingSheet() {
    this.#VISION_SHEET ??= new pf1.applications.VisionSharingSheet({ document: this });
    return this.#VISION_SHEET;
  }

  /**
   * Spell Failure Percentage as number from 0 to 100.
   *
   * @deprecated - In favor of `actor.system.asf`
   * @category Deprecated
   * @type {number}
   */
  get spellFailure() {
    foundry.utils.logCompatibilityWarning("ActorPF#spellFailure is deprecated in favor of actor.system.asf", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.asf.base;
  }

  /**
   * Show defenses in chat
   *
   * @deprecated - In favor of system functions
   * @category User
   * @param {object} [options={}] Additional options
   * @param {string | null} [options.messageMode]   The mode to use for the chat message; defaults to the user's current preference.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @throws {Error}
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} - Created message
   */
  async displayDefenseCard(options) {
    if (typeof this.system.displayDefenseCard !== "function") {
      throw new Error(`Actor type "${this.type}" does not implement defense cards.`);
    }

    return this.system.displayDefenseCard?.(options);
  }

  /**
   * Checks if there's any matching proficiency
   *
   * @param {pf1.document.item.ItemPF<pf1.models.item.EquipmentModel>} item - The item to check for.
   * @returns {boolean} Whether the actor is proficient with that item.
   */
  hasArmorProficiency(item) {
    return this.system.hasArmorProficiency?.(item) ?? true;
  }

  /**
   * Test if actor is proficient with specified weapon.
   *
   * @remarks
   * - Calls system.hasWeaponProficiency()
   *
   * @param {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} item - Item to test
   * @param {object} [options] - Additional options
   * @param {boolean} [options.override=true] - Allow item's proficiency override to influence the result.
   * @returns {boolean} - Proficiency state
   */
  hasWeaponProficiency(item, options) {
    return this.system.hasWeaponProficiency?.(item, options) ?? true;
  }

  /**
   * Return feat counts.
   *
   * @returns {FeatCounts} An object with a property `value` which refers to the current used feats, and `max` which refers to the maximum available feats.
   */
  getFeatCount() {
    const feats = this.itemTypes.feat.filter((o) => o.subType === "feat");

    const active = feats.filter((o) => o.isActive).length;
    const owned = feats.length;

    const result = {
      max: 0,
      active,
      owned,
      disabled: owned - active,
      levels: 0,
      mythic: 0,
      formula: 0,
      changes: 0,
      // Count totals
      get discrepancy() {
        return this.max - this.active;
      },
      get missing() {
        return Math.max(0, this.discrepancy);
      },
      get excess() {
        return Math.max(0, -this.discrepancy);
      },
    };

    const isMindless = this.system.mindless ?? false;

    // Ignore classes for feats with mindless
    // Mindless gets other bonuses to feats beyond these...
    // ... since they can be explicit "gains X feat", homebrew, or other impossible to account for.
    if (!isMindless) {
      // Add feat count by level
      result.levels = Math.ceil(this.system.attributes.hd.total / 2);
      result.max += result.levels;

      // Mythic feats
      // https://aonprd.com/Rules.aspx?Name=Mythic%20Heroes&Category=Mythic%20Rules
      // Gained at 1, 3, 5, etc.
      result.mythic = Math.ceil(this.system.details.mythicTier / 2);
      result.max += result.mythic;
    }

    // Bonuses from changes
    const bonusFeatChanges = this.changes.filter((c) => c.target === "bonusFeats");
    result.changes = typeof pf1.utils.changes.getHighestChangesWithEffectiveTotals === "function"
      ? pf1.utils.changes.getHighestChangesWithEffectiveTotals(bonusFeatChanges).total
      : pf1.utils.changes.getHighestChanges(bonusFeatChanges).reduce((cur, c) => cur + c.value, 0);
    result.max += result.changes;

    return result;
  }

  /**
   * Easy way to toggle a condition.
   *
   * @example
   * Toggle Dazzled
   * ```js
   * await actor.toggleCondition("dazzled");
   * ```
   * Toggle Blinded, set duration for 3 rounds if it's being enabled.
   * ```js
   * await actor.toggleCondition("blinded", { duration: { value: 18 } });
   * ```
   *
   * @category User
   * @param {boolean} conditionId - A direct condition key, as per {@link pf1.registry.conditions}, such as `shaken` or `dazed`.
   * @param {object} [aeData] - Extra data to add to the AE if it's being enabled
   * @param {object} [context] - Additional context options to pass to {@link setCondition()}
   * @returns {Promise<object>} Condition ID to boolean mapping of actual updates.
   */
  async toggleCondition(conditionId, aeData, context) {
    let active = !this.statuses.has(conditionId);
    if (active && aeData) active = aeData;
    return this.setCondition(conditionId, active, context);
  }

  /**
   * Easy way to set a condition.
   *
   * @example
   * Enable Dazzled
   * ```js
   * await actor.setCondition("dazzled", true);
   * ```
   * Enable Sleep for 10 rounds
   * ```js
   * await actor.setCondition("sleep", { duration: { value: 60 } });
   * ```
   *
   * @category User
   * @param {string} conditionId - A direct condition key, as per {@link pf1.registry.conditions}, such as `shaken` or `dazed`.
   * @param {object | boolean} enabled - Whether to enable (true) the condition, or disable (false) it. Or object for merging into the active effect as part of enabling.
   * @param {object} [context] Update context
   * @returns {Promise<object>} Condition ID to boolean mapping of actual updates.
   */
  async setCondition(conditionId, enabled, context) {
    if (typeof enabled !== "boolean" && foundry.utils.getType(enabled) !== "Object")
      throw new TypeError("Actor#setCondition() enabled state must be a boolean or plain object");
    return this.setConditions({ [conditionId]: enabled }, context);
  }

  /**
   * Set state of multiple conditions.
   * Also handles condition tracks to minimize number of updates.
   *
   * @example
   * Enable Blinded and Shaken conditions but disable Sleeping
   * ```js
   * await actor.setConditions({ blind: true, sleep: false, shaken:true });
   * ```
   * Enable Deafened with UI notification if immune
   * ```js
   * await actor.setConditions({ deaf: true }, { pf1: { interactive: true } });
   * ```
   * @remarks
   * - If the interactive flag is not set, UI noise is reduced to avoid out of context notifications.
   *
   * @category User
   * @param {object} conditions Condition ID to boolean (or update data) mapping of new condition states. See {@link setCondition()}
   * @param {object} [context] Update context
   * @returns {Record<string,boolean>} Condition ID to boolean mapping of actual updates.
   */
  async setConditions(conditions = {}, context = {}) {
    const rawConditions = foundry.utils.deepClone(conditions);

    const isInteractive = context.pf1?.interactive === true;
    const explicitEscalate = context.pf1?.escalate;
    const allowFearEscalation = context.pf1?.allowFearEscalation !== false;
    const appliedOpId = typeof context.pf1?.appliedOpId === "string" && context.pf1.appliedOpId.length > 0
      ? context.pf1.appliedOpId
      : null;
    const appliedOpsUpdate = context.pf1?.appliedOpsUpdate && typeof context.pf1.appliedOpsUpdate === "object"
      ? context.pf1.appliedOpsUpdate
      : null;

    // Master Spec v2.5 L8: Crash-Safe Condition Escalation Retry Resume!
    // If a prior attempt crashed AFTER creating the marked replacement ActiveEffect with `appliedOpId`
    // and BEFORE deleting recorded predecessors or committing the Actor `appliedOps` receipt,
    // resume cleanup of ONLY the recorded predecessor IDs and commit the receipt without re-escalating!
    if (appliedOpId) {
      const existingMarked = Array.from(this.effects ?? []).filter(
        (ae) => ae?.flags?.["pf1-next"]?.appliedOpId === appliedOpId,
      );
      if (existingMarked.length > 0) {
        const predecessorIds = new Set();
        const resumedResult = {};
        for (const eff of existingMarked) {
          const recorded = eff?.flags?.["pf1-next"]?.escalationPredecessorIds;
          if (Array.isArray(recorded)) {
            for (const pid of recorded) {
              if (typeof pid === "string" && pid.length > 0 && pid !== eff.id) {
                predecessorIds.add(pid);
              }
            }
          }
          for (const st of eff.statuses ?? []) {
            resumedResult[st] = true;
          }
        }
        const liveEffectIds = new Set(Array.from(this.effects ?? [], (e) => e?.id).filter(Boolean));
        const stillExistingPredecessors = Array.from(predecessorIds).filter((id) => liveEffectIds.has(id));
        if (stillExistingPredecessors.length > 0 && typeof this.deleteEmbeddedDocuments === "function") {
          const deleteContext = foundry.utils.deepClone(context);
          deleteContext.pf1 ??= Object.create(null);
          deleteContext.pf1.updateConditionTracks = false;
          await this.deleteEmbeddedDocuments("ActiveEffect", stillExistingPredecessors, deleteContext);
        }
        if (appliedOpsUpdate && typeof this.update === "function") {
          await this.update({ "flags.pf1-next.appliedOps": appliedOpsUpdate });
        }
        return resumedResult;
      }
    }

    const immunities = this.getConditionImmunities();

    // Master Spec v2.5 L2.6: resolve token-scoped spatial immunities & immunity stripping
    // strictly from explicit `context.pf1.spatialState` or `TokenSpatialRegistry` by `{sceneId, tokenId}`.
    // NEVER read legacy actor-wide `flags["pf1-next"].auraState`!
    let auraState = context.pf1?.spatialState ?? null;
    if (!auraState) {
      const spatialRegistry = context.pf1?.spatialRegistry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
      const explicitTokenRef = context.pf1?.spatialTokenRef
        ?? (this.isToken && this.token?.id
          ? { sceneId: String(this.token.parent?.id ?? "default-scene"), tokenId: String(this.token.id) }
          : null);
      const actorKey = String(this.uuid ?? this.id ?? "");
      const hasRegistryRecords = actorKey ? spatialRegistry.getActorTokenRecords(actorKey).length > 0 : false;
      if (explicitTokenRef || hasRegistryRecords || context.pf1?.isPlayerAction === true) {
        const lookup = spatialRegistry.resolveSpatialStateForActor({
          actorKey,
          tokenRef: explicitTokenRef,
          isPlayerAction: context.pf1?.isPlayerAction === true,
        });
        if (lookup.ok) {
          auraState = lookup.state;
        }
        else if (lookup.reason === "ambiguous-linked-tokens" || lookup.reason === "authoritative-writer-unavailable") {
          context.pf1 ??= {};
          context.pf1.spatialRefusalReason = lookup.reason;
          if (isInteractive && typeof ui !== "undefined") {
            ui.notifications?.warn?.(
              lookup.reason === "ambiguous-linked-tokens"
                ? "Select a specific token before applying conditions to a linked actor with different spatial auras."
                : "Authoritative GM spatial aura writer is unavailable; condition application paused.",
            );
          }
          return {};
        }
      }
    }
    const auraGrantedImmunities = Array.isArray(auraState?.grantedImmunities) ? auraState.grantedImmunities : [];
    const auraStrippedImmunities = Array.isArray(auraState?.strippedImmunities) ? auraState.strippedImmunities : [];
    const strippedSet = new Set(auraStrippedImmunities.map((s) => String(s).trim().toLowerCase()));
    const combinedImmunities = new Set(Array.from(immunities, (s) => String(s).trim().toLowerCase()));
    for (const g of auraGrantedImmunities) {
      combinedImmunities.add(String(g).trim().toLowerCase());
    }
    const FEAR_TRACK_TOKENS = ["fear", "shaken", "frightened", "panicked", "cowering"];
    const FATIGUE_TRACK_TOKENS = ["fatigue", "fatigued", "exhausted"];
    for (const st of strippedSet) {
      combinedImmunities.delete(st);
      if (st === "fear") {
        for (const t of FEAR_TRACK_TOKENS) combinedImmunities.delete(t);
      }
      else if (st === "fatigue") {
        for (const t of FATIGUE_TRACK_TOKENS) combinedImmunities.delete(t);
      }
    }

    const CANONICAL_TO_REGISTRY = {
      blinded: "blind",
      deafened: "deaf",
      "flat-footed": "flatFooted",
      unconscious: "unconscious",
    };

    const resolveRegistryCondition = (rawId) => {
      const direct = pf1.registry.conditions.get(rawId);
      if (direct) return direct;
      if (typeof pf1.registry.conditions.getAliased === "function") {
        const aliased = pf1.registry.conditions.getAliased(rawId);
        if (aliased) return aliased;
      }
      const canonical = resolveConditionId(rawId);
      if (canonical) {
        const mappedKey = CANONICAL_TO_REGISTRY[canonical] ?? canonical;
        const mapped = pf1.registry.conditions.get(mappedKey)
          ?? (typeof pf1.registry.conditions.getAliased === "function"
            ? pf1.registry.conditions.getAliased(canonical)
            : null);
        if (mapped) return mapped;
      }
      return null;
    };

    // Normalize aliases (e.g. `blinded` -> `blind`, `flat-footed` -> `flatFooted`, `unconscious` -> `unconscious`)
    // and evaluate Fear (`shaken` -> `frightened` -> `panicked`) & Fatigue (`fatigued` -> `exhausted`) escalation!
    conditions = {};
    const currentStatuses = typeof this.getNonAuraManagedStatuses === "function"
      ? this.getNonAuraManagedStatuses()
      : new Set(this.statuses);
    const escalatedFromMap = new Map();

    for (const [rawId, value] of Object.entries(rawConditions)) {
      const condition = resolveRegistryCondition(rawId);
      if (!condition) {
        console.error("PF1 | Unrecognized condition:", rawId);
        continue;
      }

      let targetId = condition.id;

      if (value) {
        const canonicalId = resolveConditionId(targetId) ?? resolveConditionId(rawId);
        const incomingSourceId = context.pf1?.sourceId
          ?? (typeof value === "object" ? value?.flags?.["pf1-next"]?.sourceId : null)
          ?? null;
        const existingTrackSourceIds = [];
        for (const eff of Array.from(this.effects ?? [])) {
          const effSourceId = eff?.flags?.["pf1-next"]?.sourceId;
          if (typeof effSourceId === "string" && effSourceId.trim().length > 0) {
            existingTrackSourceIds.push(effSourceId);
          }
        }
        const escalated = canonicalId
          ? escalateCondition(currentStatuses, canonicalId, {
              immunities: combinedImmunities,
              fearImmunitySuppressed: strippedSet.has("fear"),
              strippedImmunities: strippedSet,
              allowFearEscalation,
              sourceId: incomingSourceId,
              existingSourceIds: existingTrackSourceIds,
            })
          : null;

        const normTarget = String(targetId).trim().toLowerCase();
        const normTrack = condition.track ? String(condition.track).trim().toLowerCase() : null;
        const isImmuneLegacy = combinedImmunities.has(normTarget) || Boolean(normTrack && combinedImmunities.has(normTrack));
        if (escalated?.blockedByImmunity || isImmuneLegacy) {
          console.warn(`PF1 | Actor "${this.name}" is immune to condition: ${condition.name}`);
          if (isInteractive) {
            ui.notifications.warn("PF1.Warning.ImmuneToCondition", {
              format: {
                name: this.name,
                condition: condition.name,
              },
              console: false,
            });
          }
          continue;
        }

        if (
          explicitEscalate !== false
          && !isInteractive
          && (
            escalated?.reason === "already-at-higher-tier"
            || escalated?.reason === "already-active"
            || escalated?.reason === "same-source-no-escalation"
          )
        ) {
          continue;
        }

        const shouldEscalate
          = explicitEscalate === true
            || (explicitEscalate !== false && currentStatuses.has(targetId));
        if (shouldEscalate && escalated?.reason === "escalated" && escalated.escalatedTo) {
          const escCond = resolveRegistryCondition(escalated.escalatedTo);
          if (escCond) {
            escalatedFromMap.set(escCond.id, escalated.escalatedFrom ?? condition.id);
            targetId = escCond.id;
          }
        }
        else if (escalated?.reason === "superseded-lower-tier" && escalated.escalatedFrom) {
          const supersededCond = resolveRegistryCondition(escalated.escalatedFrom);
          if (supersededCond && supersededCond.id !== targetId) {
            escalatedFromMap.set(targetId, supersededCond.id);
            conditions[supersededCond.id] = false;
            currentStatuses.delete(supersededCond.id);
          }
        }
        else if (
          explicitEscalate !== false
          && !isInteractive
          && escalated?.reason === "escalated"
          && escalated.escalatedFrom
        ) {
          const TRACK_SEVERITY = {
            shaken: 1,
            frightened: 2,
            panicked: 3,
            cowering: 4,
            fatigued: 1,
            exhausted: 2,
          };
          const existingRank = TRACK_SEVERITY[escalated.escalatedFrom] ?? 0;
          const incomingRank = TRACK_SEVERITY[targetId] ?? 0;
          if (existingRank > incomingRank && incomingRank > 0) {
            continue;
          }
        }
      }

      conditions[targetId] = value;
      if (value) currentStatuses.add(targetId);
      else currentStatuses.delete(targetId);
    }

    // Handle Condition tracks only for valid, non-immune enabled conditions
    const tracks = pf1.registry.conditions.trackedConditions();
    for (const conditionGroup of tracks) {
      const newTrackState = conditionGroup.find((c) => conditions[c]);
      if (!newTrackState) continue;
      const disableTrackEntries = conditionGroup.filter((c) => c !== newTrackState);
      for (const key of disableTrackEntries) {
        conditions[key] = false;
      }
    }

    // Create update data
    const toDelete = [],
      toCreate = [];

    for (const [conditionId, value] of Object.entries(conditions)) {
      const condition = pf1.registry.conditions.get(conditionId);
      if (!condition) {
        delete conditions[conditionId];
        continue;
      }

      // BUG: Only finds conditions directly on actor, not on items
      const oldAe = this.statuses.has(conditionId) ? this.effects.find((ae) => ae.statuses.has(conditionId)) : null;

      // Create
      if (value) {
        if (oldAe) {
          delete conditions[conditionId];
        }
        else {
          const options = { overlay: value.overlay };
          const ae = await pf1.documents.ActiveEffectPF.fromStatusEffect(conditionId, options);

          ae.updateSource({
            "duration.expiry": null,
            "flags.pf1-next.autoDelete": true,
          });

          // Carry over prior track duration & expiry metadata when escalating (e.g. shaken 10r + shaken 1r -> frightened 10r).
          // Applies to BOTH boolean and object-valued condition updates, keeping whichever duration is longer!
          const priorConditionId = escalatedFromMap.get(conditionId);
          let inheritedDurationToPreserve = null;
          if (priorConditionId) {
            const priorAe = this.effects.find((eff) => eff.statuses?.has?.(priorConditionId));
            if (priorAe) {
              const inherited = {};
              if (priorAe.duration && typeof priorAe.duration === "object") {
                const clonedDuration = foundry.utils.deepClone(priorAe.duration);
                if (
                  clonedDuration.seconds != null
                  || clonedDuration.rounds != null
                  || clonedDuration.turns != null
                  || clonedDuration.startTime != null
                  || clonedDuration.startRound != null
                ) {
                  inherited.duration = clonedDuration;
                  inheritedDurationToPreserve = clonedDuration;
                }
              }
              const priorNextFlags = priorAe.flags?.["pf1-next"];
              if (priorNextFlags && typeof priorNextFlags === "object") {
                const clonedFlags = foundry.utils.deepClone(priorNextFlags);
                delete clonedFlags.appliedOpId;
                delete clonedFlags.escalationPredecessorIds;
                inherited["flags.pf1-next"] = {
                  ...clonedFlags,
                  autoDelete: true,
                };
              }
              if (Object.keys(inherited).length > 0) {
                ae.updateSource(inherited);
              }
            }
          }

          if (condition.statuses?.size) {
            const statuses = [...new Set([...ae.statuses, ...condition.statuses])];
            ae.updateSource({ statuses });
          }

          // Special object creation data (preserving longer inherited duration on escalation!)
          if (typeof value === "object") {
            const mergedValue = foundry.utils.deepClone(value);
            if (inheritedDurationToPreserve && mergedValue.duration && typeof mergedValue.duration === "object") {
              const priorSec = Number.isFinite(Number(inheritedDurationToPreserve.seconds))
                ? Number(inheritedDurationToPreserve.seconds)
                : (Number.isFinite(Number(inheritedDurationToPreserve.rounds)) ? Number(inheritedDurationToPreserve.rounds) * 6 : -1);
              const nextSec = Number.isFinite(Number(mergedValue.duration.seconds))
                ? Number(mergedValue.duration.seconds)
                : (Number.isFinite(Number(mergedValue.duration.rounds)) ? Number(mergedValue.duration.rounds) * 6 : -1);
              if (priorSec > nextSec) {
                mergedValue.duration = {
                  ...mergedValue.duration,
                  ...inheritedDurationToPreserve,
                };
              }
            }
            else if (inheritedDurationToPreserve && !mergedValue.duration) {
              mergedValue.duration = inheritedDurationToPreserve;
            }
            ae.updateSource(mergedValue);
          }

          if (context.pf1?.sourceId && !ae.flags?.["pf1-next"]?.sourceId) {
            ae.updateSource({ "flags.pf1-next.sourceId": String(context.pf1.sourceId) });
          }

          toCreate.push(ae.toObject());
        }
      }
      // Delete
      else {
        if (oldAe) {
          toDelete.push(oldAe.id);
        }
        else {
          delete conditions[conditionId];
        }
      }
    }

    // Perform updates — Master Spec v2.5 L8 Crash-Safe Condition Escalation:
    // 1. Stamp `appliedOpId` + recorded predecessor IDs onto replacement ActiveEffects.
    // 2. Create replacement ActiveEffects FIRST (so crash mid-operation never drops condition or re-escalates).
    // 3. Delete ONLY the recorded predecessor IDs.
    // 4. Commit Actor `appliedOps` receipt.
    context.pf1 ??= Object.create(null);
    context.pf1.updateConditionTracks = false;

    if (appliedOpId && toCreate.length > 0) {
      for (const aeData of toCreate) {
        aeData.flags ??= {};
        aeData.flags["pf1-next"] ??= {};
        aeData.flags["pf1-next"].appliedOpId = appliedOpId;
        aeData.flags["pf1-next"].escalationPredecessorIds = [...toDelete];
      }
    }

    if (toCreate.length) {
      const createContext = foundry.utils.deepClone(context);
      if (context.trender && toDelete.length) createContext.render = false;
      await this.createEmbeddedDocuments("ActiveEffect", toCreate, createContext);
    }
    if (toDelete.length) {
      const deleteContext = foundry.utils.deepClone(context);
      await this.deleteEmbeddedDocuments("ActiveEffect", toDelete, deleteContext);
    }
    if (appliedOpsUpdate && typeof this.update === "function") {
      await this.update({ "flags.pf1-next.appliedOps": appliedOpsUpdate });
    }

    this._conditionToggleNotify(conditions);

    return conditions;
  }

  /**
   * Easy way to determine whether this actor has a condition.
   *
   * @example
   * Test if user is grappled
   * ```js
   * actor.hasCondition("grappled");
   * ```
   *
   * @deprecated In favor of `actor.statuses.has("conditionId")`. To be removed with PF1 v13.
   * @category Deprecated
   * @param {string} conditionId - A direct condition key, as per pf1.registry.conditions, such as `shaken` or `dazed`.
   * @returns {boolean} Condition state
   */
  hasCondition(conditionId) {
    foundry.utils.logCompatibilityWarning(
      "Actor#hasCondition() is deprecated in favor of actor.statuses.has(conditionId)",
      {
        since: "PF1 v11",
        until: "PF1 v13",
      },
    );
    return this.statuses.has(conditionId);
  }

  /**
   * Apply damage or healing to actor.
   *
   * Does not handle ER/DR or anything else special.
   *
   * @see {@link ActorPF.applyDamage} - For more general use.
   *
   * @example
   * Cause 10 damage
   * ```js
   * await actor.applyDamage(10);
   * ```
   * Heal 10 damage
   * ```js
   * await actor.applyDamage(-10);
   * ```
   * Apply 3 damage directly to Wounds instead of Vigor
   * ```js
   * await actor.applyDamage(3, { asWounds: true });
   * ```
   *
   * @hooks
   * - `pf1ApplyDamage`
   *
   * @category User
   * @param {number} value - Value to adjust health by. Positive values deal damage, negative values heal.
   * @param {ApplyDamageOptions} [options] Additional options. This object will be transformed in-place as the damage application is processed.
   * @returns {Promise<pf1.documents.ActorPF | false>} - Updated actor or false.
   */
  async applyDamage(value = 0, options = {}) {
    const callerOptions = options && typeof options === "object" ? options : null;
    options = { ...options, value };

    // Apply defaults
    options.asWounds ??= false;
    options.asNonlethal ??= false;
    options.dualHeal ??= game.settings.get(PF1CONST.SYSTEM_ID, "dualHeal");
    options.reduction ??= 0;
    options.ratio ??= 1;

    // Config
    pf1.utils.internal.callOldHook("pf1ApplyDamage", "pf1.damage.configure", false, this, options);
    Hooks.callAll("pf1.damage.configure", this, options);

    // Re-establish value in case the hooks modified it
    value = options.value;

    // PF1e-Next server-side damage defense seam (RE-001, RE-002, RE-008, RE-010)
    // Normalize legacy `options.instances` into typed instances so quick-apply / Shift-click can NEVER bypass DR/ER/Immunity/Vulnerability.
    // Per PF1e RAW (CRB p. 178), apply half-damage save ratio BEFORE DR/ER/Immunity/Vulnerability (without double-halving when `options.save` is passed).
    let ratioAppliedBeforeDefenses = false;
    const preRatio = typeof options.ratio === "number" && Number.isFinite(options.ratio) ? options.ratio : 1;
    const rawTypedInstances
      = Array.isArray(options.damageInstances) && options.damageInstances.length > 0
        ? options.damageInstances
        : (Array.isArray(options.instances) && options.instances.length > 0 ? options.instances : null);
    if (
      value > 0
      && options.resolveDefenses !== false
      && !options._defensesResolved
      && rawTypedInstances
    ) {
      const hasSaveContext = Boolean(options.save && typeof options.save === "object");
      const scaledInstances = (hasSaveContext || preRatio === 1)
        ? rawTypedInstances
        : rawTypedInstances.map((inst) => ({
            ...inst,
            amount: Math.floor(Number(inst?.amount ?? inst?.value ?? 0) * preRatio),
          }));
      const inferredAreaEffect = typeof options.isAreaEffect === "boolean"
        ? options.isAreaEffect
        : (scaledInstances.some((inst) => inst?.isAreaEffect === true) ? true : undefined);
      const inferredWeaponAttack = typeof options.isWeaponAttack === "boolean"
        ? options.isWeaponAttack
        : (scaledInstances.some((inst) => inst?.isWeaponAttack === true) ? true : undefined);
      const inferredIgnoresDr = typeof options.ignoresDR === "boolean"
        ? options.ignoresDR
        : (scaledInstances.some((inst) => inst?.ignoresDR === true) ? true : undefined);
      const inferredChannelEnergy = typeof options.isChannelEnergy === "boolean"
        ? options.isChannelEnergy
        : (scaledInstances.some((inst) => inst?.isChannelEnergy === true) ? true : undefined);
      const breakdown = this.resolveDamageDefenses(scaledInstances, {
        ...(hasSaveContext ? { save: options.save } : {}),
        ...(options.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
        ...(typeof inferredAreaEffect === "boolean" ? { isAreaEffect: inferredAreaEffect } : {}),
        ...(typeof inferredWeaponAttack === "boolean" ? { isWeaponAttack: inferredWeaponAttack } : {}),
        ...(typeof inferredIgnoresDr === "boolean" ? { ignoresDR: inferredIgnoresDr } : {}),
        ...(typeof inferredChannelEnergy === "boolean" ? { isChannelEnergy: inferredChannelEnergy } : {}),
        ...(Array.isArray(options.attackerAlignmentSubtypes) && options.attackerAlignmentSubtypes.length > 0
          ? { attackerAlignmentSubtypes: options.attackerAlignmentSubtypes }
          : {}),
      });
      options.defenseBreakdown = breakdown;
      options._defensesResolved = true;
      if (callerOptions) {
        callerOptions.defenseBreakdown = breakdown;
        callerOptions._defensesResolved = true;
      }
      options.value = breakdown.totalDamage;
      value = breakdown.totalDamage;
      ratioAppliedBeforeDefenses = true;
    }
    else if (value > 0 && typeof options.amplification === "number" && options.amplification > 0) {
      // Preserve vulnerability amplification passed from callers (RE-001)
      value += Math.floor(options.amplification);
    }

    const { asWounds, asNonlethal, critMult, dualHeal, reduction, ratio } = options;
    const isHealing = value < 0;

    // Apply ratio (unless already applied before DR/ER) and reduction
    if (!ratioAppliedBeforeDefenses) {
      value = Math.floor(value * ratio);
    }
    if (value < 0) value += Math.min(-value, reduction);
    else value -= Math.min(value, reduction);
    value = Math.floor(value); // Round again just for sake of sanity

    console.debug("PF1 | Apply Damage |", value, "to", this.name, `[${this.uuid}]`);

    // Build updated finite DR and Energy Resistance pool balance patches (e.g., Stoneskin, Protection from Energy)
    const drPoolUpdates = options.defenseBreakdown?.drPoolUpdates;
    let nextDrPoolFlag = null;
    const staleDrPoolKeys = [];
    let nextErPoolFlag = null;
    const staleErPoolKeys = [];
    if (Array.isArray(drPoolUpdates) && drPoolUpdates.length > 0) {
      const extractedDefenses = extractActorDefenses(this);
      const buildNextPoolFlag = (existingPools, specs, kind, staleKeysOut) => {
        const relevant = drPoolUpdates.filter((u) => u?.kind === kind && typeof u.id === "string");
        if (relevant.length === 0) return null;
        const activePoolByEncoded = new Map();
        for (const spec of specs) {
          if (typeof spec.id === "string" && spec.id.length > 0) {
            activePoolByEncoded.set(encodeFoundryFlagKey(spec.id), spec);
          }
        }
        const nextFlag = {};
        for (const [key, val] of Object.entries(existingPools ?? {})) {
          const encKey = key.includes(".") ? encodeFoundryFlagKey(key) : key;
          if (activePoolByEncoded.size === 0 || activePoolByEncoded.has(encKey)) {
            nextFlag[encKey] = val;
          }
          else {
            staleKeysOut.push(encKey);
          }
        }
        for (const upd of relevant) {
          const encId = encodeFoundryFlagKey(upd.id);
          const absorbed = Number(upd.absorbed);
          if (Number.isFinite(absorbed) && absorbed > 0) {
            const spec = activePoolByEncoded.get(encId);
            let curRem;
            if (typeof nextFlag[encId] === "number" && Number.isFinite(nextFlag[encId])) {
              curRem = nextFlag[encId];
            }
            else if (typeof spec?.poolRemaining === "number") {
              curRem = spec.poolRemaining;
            }
            else if (typeof upd.remainingBefore === "number" && Number.isFinite(upd.remainingBefore)) {
              curRem = upd.remainingBefore;
            }
            else {
              curRem = Number(upd.remainingAfter ?? 0) + absorbed;
            }
            nextFlag[encId] = Math.max(0, Math.floor(curRem - absorbed));
          }
          else if (typeof upd.remainingAfter === "number" && Number.isFinite(upd.remainingAfter)) {
            nextFlag[encId] = Math.max(0, Math.floor(upd.remainingAfter));
          }
        }
        return nextFlag;
      };

      const existingDrPools = this.flags?.["pf1-next"]?.drPoolRemaining ?? this.getFlag?.("pf1-next", "drPoolRemaining") ?? {};
      nextDrPoolFlag = buildNextPoolFlag(existingDrPools, extractedDefenses.dr, "dr", staleDrPoolKeys);

      const existingErPools = this.flags?.["pf1-next"]?.erPoolRemaining ?? this.getFlag?.("pf1-next", "erPoolRemaining") ?? {};
      const finiteErSpecs = extractedDefenses.energyResistance.filter(
        (s) => typeof s.id === "string" && (typeof s.poolRemaining === "number" || typeof s.poolMax === "number"),
      );
      nextErPoolFlag = buildNextPoolFlag(existingErPools, finiteErSpecs, "energy-resistance", staleErPoolKeys);
    }

    const applyPoolMapToPatch = (targetPatch, flagPath, nextMap, staleKeys) => {
      if (!nextMap) return;
      if (staleKeys.length > 0 && typeof foundry?.data?.operators?.ForcedReplacement?.create === "function") {
        targetPatch[flagPath] = foundry.data.operators.ForcedReplacement.create(nextMap);
      }
      else {
        targetPatch[flagPath] = nextMap;
        if (staleKeys.length > 0) {
          Object.assign(targetPatch, buildFoundryFlagMapReplacePatch(flagPath, nextMap, staleKeys));
        }
      }
    };

    const appliedOpsUpdate = options.appliedOpsUpdate && typeof options.appliedOpsUpdate === "object"
      ? options.appliedOpsUpdate
      : null;

    if (value === 0) {
      if ((nextDrPoolFlag || nextErPoolFlag) && this.isOwner && typeof this.update === "function") {
        const zeroPatch = {};
        applyPoolMapToPatch(zeroPatch, "flags.pf1-next.drPoolRemaining", nextDrPoolFlag, staleDrPoolKeys);
        applyPoolMapToPatch(zeroPatch, "flags.pf1-next.erPoolRemaining", nextErPoolFlag, staleErPoolKeys);
        if (appliedOpsUpdate) zeroPatch["flags.pf1-next.appliedOps"] = appliedOpsUpdate;
        await this.update(zeroPatch);
      }
      console.warn("Attempting to apply 0 damage.");
      return false;
    }

    if (!this.isOwner) {
      ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
      return false;
    }

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");

    const useWoundsAndVigor = healthConfig.getActorConfig(this).rules?.useWoundsAndVigor ?? false,
      hp = useWoundsAndVigor ? this.system.attributes.vigor : this.system.attributes.hp;
    // Cancel if no health data is found
    if (!hp) throw new Error("No health data found!");

    const tmp = hp.temp || 0;
    const beforeHpSnapshot = {
      hp: Number(hp.value ?? 0) || 0,
      maxHp: Math.max(0, Number(hp.max ?? hp.value ?? 0) || 0),
      tempHp: Math.max(0, tmp),
      nonlethal: Math.max(0, Number(hp.nonlethal ?? 0) || 0),
    };
    const actorLifeState = extractActorLifeState(this);
    const extractedDefensesForImmunity = extractActorDefenses(this);
    const isImmuneToNonlethal
      = actorLifeState.isUndead
        || actorLifeState.isConstruct
        || extractedDefensesForImmunity.energyImmunity.some((e) => String(e).trim().toLowerCase() === "nonlethal");

    // Partition incoming positive damage into lethal vs nonlethal components (supports Sap/Merciful pure-nonlethal
    // AND hybrid lethal+nonlethal attacks, while enforcing Undead/Construct nonlethal immunity even without damageInstances).
    let effectiveAsNonlethal = asNonlethal;
    let splitNonlethalDamage = 0;
    let splitLethalDamage = value;
    if (!useWoundsAndVigor && value > 0) {
      if (effectiveAsNonlethal) {
        splitNonlethalDamage = value;
        splitLethalDamage = 0;
      }
      else if (typeof options.splitNonlethalAmount === "number" && Number.isFinite(options.splitNonlethalAmount) && options.splitNonlethalAmount > 0) {
        splitNonlethalDamage = Math.min(value, Math.floor(options.splitNonlethalAmount));
        splitLethalDamage = Math.max(0, value - splitNonlethalDamage);
        if (splitLethalDamage === 0 && splitNonlethalDamage > 0) effectiveAsNonlethal = true;
      }
      else {
        const partEntries = Array.isArray(options.defenseBreakdown?.instances) && options.defenseBreakdown.instances.length > 0
          ? options.defenseBreakdown.instances.map((entry, idx) => ({
              amount: Math.max(0, Math.floor(Number(entry?.finalAmount ?? entry?.finalDamage ?? entry?.amount ?? 0) || 0)),
              nonlethal: entry?.nonlethal === true
                || String(entry?.damageType ?? "").trim().toLowerCase() === "nonlethal"
                || (Array.isArray(rawTypedInstances) && rawTypedInstances[idx]?.nonlethal === true),
            }))
          : (Array.isArray(rawTypedInstances) && rawTypedInstances.length > 0
              ? rawTypedInstances.map((inst) => ({
                  amount: Math.max(0, Math.floor(Number(inst?.amount ?? inst?.value ?? 0) || 0)),
                  nonlethal: Boolean(
                    inst?.nonlethal === true
                    || String(inst?.damageType ?? "").trim().toLowerCase() === "nonlethal"
                    || (inst?.types && typeof inst.types.has === "function" && inst.types.has("nonlethal")),
                  ),
                }))
              : []);
        const nlSum = partEntries.reduce((s, p) => s + (p.nonlethal ? p.amount : 0), 0);
        const lSum = partEntries.reduce((s, p) => s + (p.nonlethal ? 0 : p.amount), 0);
        if (nlSum > 0) {
          if (lSum === 0) {
            effectiveAsNonlethal = true;
            splitNonlethalDamage = value;
            splitLethalDamage = 0;
          }
          else {
            const totalParts = nlSum + lSum;
            splitNonlethalDamage = totalParts === value
              ? nlSum
              : Math.min(value, Math.round((value * nlSum) / totalParts));
            splitLethalDamage = Math.max(0, value - splitNonlethalDamage);
          }
        }
      }
      if (isImmuneToNonlethal && splitNonlethalDamage > 0) {
        splitNonlethalDamage = 0;
        if (splitLethalDamage <= 0) {
          if ((nextDrPoolFlag || nextErPoolFlag || appliedOpsUpdate) && typeof this.update === "function") {
            const immPatch = {};
            applyPoolMapToPatch(immPatch, "flags.pf1-next.drPoolRemaining", nextDrPoolFlag, staleDrPoolKeys);
            applyPoolMapToPatch(immPatch, "flags.pf1-next.erPoolRemaining", nextErPoolFlag, staleErPoolKeys);
            if (appliedOpsUpdate) immPatch["flags.pf1-next.appliedOps"] = appliedOpsUpdate;
            await this.update(immPatch);
          }
          return false;
        }
        effectiveAsNonlethal = false;
        value = splitLethalDamage;
      }
    }

    const postDefenseLethalDamage = (!isHealing && !effectiveAsNonlethal)
      ? Math.max(0, useWoundsAndVigor ? value : splitLethalDamage)
      : 0;

    const updateData = {};

    // Wounds & Vigor vs Normal Hit Points
    let nonlethalTransition = null;
    let hpTransition = null;
    let shouldClearBleedCondition = false;
    let finalHpAfter = beforeHpSnapshot.hp;
    let finalTempAfter;
    let finalNonlethalAfter = beforeHpSnapshot.nonlethal;
    let totalTempConsumed;

    if (useWoundsAndVigor) {
      const currentHealth = hp.value;
      let woundAdjust = 0;

      if (asWounds) {
        woundAdjust -= value;
        value = 0;
      }

      // Temp HP adjustment
      const dt = value > 0 ? Math.min(tmp, value) : 0;
      totalTempConsumed = dt;
      value -= dt;

      // Nonlethal damage
      if (asNonlethal && value > 0) {
        if (isImmuneToNonlethal) {
          value = 0;
        }
        else if (currentHealth > 0) {
          value = Math.min(currentHealth, value);
        }
        else {
          woundAdjust -= Math.max(critMult, 1);
          value = 0; // No other bleedover to wounds
        }
      }

      // Create update data
      if (dt !== 0) updateData["system.attributes.vigor.temp"] = tmp - dt;
      if (value !== 0) {
        let newHP = Math.min(currentHealth - value, hp.max);
        if (value > 0) {
          if (newHP < 0) {
            woundAdjust -= -newHP;
            if (critMult > 0) woundAdjust -= critMult;
            newHP = 0;
          }
        }

        if (newHP !== hp.value) updateData["system.attributes.vigor.value"] = newHP;
        finalHpAfter = newHP;
      }
      finalTempAfter = Math.max(0, tmp - dt);

      if (woundAdjust !== 0) {
        const wounds = this.system.attributes.wounds;
        updateData["system.attributes.wounds.value"] = Math.clamp(wounds.value + woundAdjust, 0, wounds.max);
      }
    }
    // Normal Hit Points
    else {
      let nld = 0;
      let lethalIncoming = 0;
      let dt = 0;
      let remainingTemp = Math.max(0, tmp);

      if (isHealing) {
        if (asNonlethal) {
          nld = value;
          lethalIncoming = 0;
        }
        else {
          lethalIncoming = value;
          if (dualHeal) {
            nld = value;
          }
        }
      }
      else {
        // PF1e CRB p. 190: Temporary HP absorbs ANY incoming damage (lethal and nonlethal) first!
        if (splitLethalDamage > 0) {
          const dtLethal = Math.min(remainingTemp, splitLethalDamage);
          remainingTemp -= dtLethal;
          dt += dtLethal;
          lethalIncoming += splitLethalDamage - dtLethal;
        }
        if (splitNonlethalDamage > 0) {
          const dtNonlethal = Math.min(remainingTemp, splitNonlethalDamage);
          dt += dtNonlethal;
          const remainingNl = splitNonlethalDamage - dtNonlethal;
          // Clamp nonlethal room >= 0 so `nonlethal > hp.max` (e.g., Rage ending) NEVER amplifies lethal damage!
          const nonlethalRoom = Math.max(0, (hp.max || 0) - (hp.nonlethal || 0));
          nld = Math.min(nonlethalRoom, remainingNl);
          const overflowLethal = Math.max(0, remainingNl - nld);
          lethalIncoming += overflowLethal;
        }
      }

      totalTempConsumed = dt;
      const prevNonlethal = Math.max(0, Number(hp.nonlethal ?? 0) || 0);
      const burnState = resolveActorBurnState(this, options);
      options.burnNonlethalFloor = burnState.burnNonlethalFloor;
      if (callerOptions) callerOptions.burnNonlethalFloor = burnState.burnNonlethalFloor;
      // OA p. 10: Kineticist Burn nonlethal (`burnPoints * characterLevel`) cannot be healed until 8h rest.
      const nonlethalFloor = (isHealing && nld < 0 && options.ignoreBurnFloor !== true)
        ? Math.min(prevNonlethal, burnState.burnNonlethalFloor)
        : 0;
      const nextNonlethal = nld === 0
        ? prevNonlethal
        : Math.max(nonlethalFloor, prevNonlethal + nld);
      const nextTemp = Math.max(0, tmp - dt);
      if (nld !== 0 && nextNonlethal !== prevNonlethal) updateData["system.attributes.hp.nonlethal"] = nextNonlethal;
      if (dt !== 0) updateData["system.attributes.hp.temp"] = nextTemp;
      const newHp = Math.min(hp.value - lethalIncoming, hp.max);
      if (newHp !== hp.value) updateData["system.attributes.hp.value"] = newHp;

      finalHpAfter = newHp;
      finalTempAfter = nextTemp;
      finalNonlethalAfter = nextNonlethal;

      // PF1e CRB pp. 190–191 nonlethal thresholds (including Temp HP in effective HP total)
      const nlEval = evaluateNonlethalThresholdWithTemp(newHp, nextTemp, nextNonlethal);
      nonlethalTransition = {
        threshold: nlEval.threshold,
        conditionToApply: nlEval.conditionToApply,
      };
      options.nonlethalTransition = nonlethalTransition;
      if (callerOptions) callerOptions.nonlethalTransition = nonlethalTransition;

      // PF1e CRB p. 566: any magical HP healing stops HP Bleed (pass `mundaneHealing: true` to skip)
      const wasBleeding = Boolean(
        this.statuses?.has?.("bleed")
        || Number(this.flags?.["pf1-next"]?.bleedAmount ?? 0) > 0,
      );
      if (isHealing && !asNonlethal && options.mundaneHealing !== true && wasBleeding) {
        // Only emit a flag deletion when `bleedAmount` is actually set; otherwise full-HP magical healing
        // with only `statuses.has("bleed")` keeps `updateData` empty so Foundry does not return a no-op `undefined`
        // that could be mistaken for a cancelled HP update (CRB p. 566: any magical healing stops bleed).
        if (this.flags?.["pf1-next"]?.bleedAmount !== undefined) {
          updateData["flags.pf1-next.-=bleedAmount"] = null;
        }
        shouldClearBleedCondition = true;
        options.bleedStopped = true;
        if (callerOptions) callerOptions.bleedStopped = true;
      }
    }

    // Reconcile per-source Temp HP tracker in PF1e RAW priority order (`rage_first` -> `eidolon` -> `standard`, PU p. 10 / UM p. 80)
    // and flag Synthesist Eidolon banishment when an eidolon Temp HP shell drops from > 0 to 0.
    let tempHpDrainResult = null;
    const rawTempSources = this.flags?.["pf1-next"]?.tempHpSources;
    const explicitTempPriorities = options.tempHpSourcePriorities ?? this.flags?.["pf1-next"]?.tempHpSourcePriorities;
    if (totalTempConsumed > 0 && rawTempSources && typeof rawTempSources === "object") {
      tempHpDrainResult = drainTempHpByPriority(rawTempSources, totalTempConsumed, explicitTempPriorities);
      options.tempConsumedBySource = tempHpDrainResult.consumedBySource;
      options.tempHpSourcesAfter = tempHpDrainResult.remainingSources;
      options.synthesistBanished = tempHpDrainResult.synthesistBanished;
      if (callerOptions) {
        callerOptions.tempConsumedBySource = tempHpDrainResult.consumedBySource;
        callerOptions.tempHpSourcesAfter = tempHpDrainResult.remainingSources;
        callerOptions.synthesistBanished = tempHpDrainResult.synthesistBanished;
      }

      const remainingKeys = Object.keys(tempHpDrainResult.remainingSources);
      if (finalTempAfter <= 0 || remainingKeys.length === 0) {
        updateData["flags.pf1-next.-=tempHpSources"] = null;
      }
      else {
        const staleTempKeys = Object.keys(rawTempSources).filter((k) => !(k in tempHpDrainResult.remainingSources));
        applyPoolMapToPatch(
          updateData,
          "flags.pf1-next.tempHpSources",
          { ...tempHpDrainResult.remainingSources },
          staleTempKeys,
        );
      }

      if (tempHpDrainResult.synthesistBanished) {
        updateData["flags.pf1-next.synthesistBanished"] = true;
        if (this.flags?.["pf1-next"]?.synthesistFused === true) {
          updateData["flags.pf1-next.synthesistFused"] = false;
        }
      }
    }

    applyPoolMapToPatch(updateData, "flags.pf1-next.drPoolRemaining", nextDrPoolFlag, staleDrPoolKeys);
    applyPoolMapToPatch(updateData, "flags.pf1-next.erPoolRemaining", nextErPoolFlag, staleErPoolKeys);
    if (appliedOpsUpdate) {
      updateData["flags.pf1-next.appliedOps"] = appliedOpsUpdate;
    }

    // Track Regeneration suppression when lethal damage of a suppressing type (e.g. fire/acid for a Troll) lands.
    // Checked against `postDefenseLethalDamage > 0` so Temp HP absorption / Wounds & Vigor do NOT mask valid suppression!
    let regenSuppressedThisHit = false;
    if (postDefenseLethalDamage > 0 && !effectiveAsNonlethal) {
      const normalizeBypassToken = (raw) => {
        const kebab = String(raw ?? "")
          .trim()
          .replaceAll(/([a-z])([A-Z])/g, "$1-$2")
          .toLowerCase()
          .replaceAll(/[\s_]+/g, "-");
        if (kebab === "alchemical-silver" || kebab === "silvered") return "silver";
        if (kebab === "electric") return "electricity";
        if (kebab === "coldiron") return "cold-iron";
        return kebab;
      };
      const existingSupTurns = Math.max(
        0,
        Math.floor(Number(this.flags?.["pf1-next"]?.regenSuppressed?.turnsRemaining ?? 0) || 0),
      );
      if (options.defenseBreakdown?.regenerationSuppressed === true) {
        const byList = Array.isArray(options.defenseBreakdown.regenerationSuppressedBy)
          ? options.defenseBreakdown.regenerationSuppressedBy.filter(Boolean)
          : [];
        const matchedType = normalizeBypassToken(byList[0] ?? "damage") || "damage";
        updateData["flags.pf1-next.regenSuppressed"] = {
          suppressedBy: matchedType,
          turnsRemaining: Math.max(existingSupTurns, 1),
          round: globalThis.game?.combat?.round ?? null,
          worldTime: globalThis.game?.time?.worldTime ?? 0,
        };
        regenSuppressedThisHit = true;
      }
      else if (options.defenseBreakdown?.regenerationSuppressed !== false) {
        const ENERGY_DAMAGE_TYPES = new Set([
          "fire", "cold", "electricity", "acid", "sonic", "force", "positive", "negative",
        ]);
        const WEAPON_TRAIT_TOKENS = new Set([
          "silver", "cold-iron", "adamantine", "magic", "epic",
          "good", "evil", "lawful", "chaotic",
          "bludgeoning", "piercing", "slashing", "ghost-touch",
        ]);
        const rawRegen = String(this.system?.traits?.regen ?? "").trim();
        const explicitRegen = this.flags?.["pf1-next"]?.regeneration;
        // Each alternative in `suppressClauses` is an array of required tokens (AND within clause, OR across clauses).
        const suppressClauses = [];
        for (const list of [explicitRegen?.suppressedByDamageTypes, explicitRegen?.suppressedBy]) {
          if (Array.isArray(list)) {
            for (const t of list) {
              const norm = normalizeBypassToken(t);
              if (norm) suppressClauses.push([norm]);
            }
          }
        }
        if (rawRegen) {
          const regenTokenRe = /\b(alchemical\s+silver|cold[\s_-]+iron|ghost[\s_-]+touch|adamantine|bludgeoning|piercing|slashing|silver(?:ed)?|electric(?:ity)?|epic|acid|fire|cold|sonic|force|positive|negative|good|evil|lawful|chaotic)\b/gi;
          const paren = /\(([^)]+)\)/.exec(rawRegen)?.[1] ?? rawRegen.replace(/^\d+\s*\/?\s*/, "");
          for (const orSegment of paren.split(/\bor\b|[,;/]+/i)) {
            const andParts = orSegment.split(/\band\b/i);
            const clauseTokens = [];
            for (const andSeg of andParts) {
              regenTokenRe.lastIndex = 0;
              for (let m = regenTokenRe.exec(andSeg); m !== null; m = regenTokenRe.exec(andSeg)) {
                const clean = normalizeBypassToken(m[1]);
                if (clean && !clauseTokens.includes(clean)) clauseTokens.push(clean);
              }
            }
            if (clauseTokens.length > 0) suppressClauses.push(clauseTokens);
          }
        }
        if (suppressClauses.length > 0) {
          const positiveAmount = (entry) => Number(
            entry?.finalAmount ?? entry?.finalDamage ?? entry?.amount ?? entry?.value ?? 0,
          ) > 0;
          let rawSources = [];
          if (Array.isArray(options.defenseBreakdown?.instances)) {
            rawSources = options.defenseBreakdown.instances.map((entry, idx) => ({
              entry,
              input: Array.isArray(rawTypedInstances) ? rawTypedInstances[idx] : null,
            }));
          }
          else if (Array.isArray(options.defenseBreakdown?.partBreakdowns)) {
            rawSources = options.defenseBreakdown.partBreakdowns.map((entry, idx) => ({
              entry,
              input: Array.isArray(rawTypedInstances) ? rawTypedInstances[idx] : null,
            }));
          }
          else if (Array.isArray(rawTypedInstances)) {
            rawSources = rawTypedInstances.map((entry) => ({ entry, input: entry }));
          }
          let matchedType = null;
          for (const { entry, input } of rawSources) {
            if (!positiveAmount(entry)) continue;
            const partTypeNorm = normalizeBypassToken(entry?.damageType ?? input?.damageType ?? "");
            const isEnergyRider = ENERGY_DAMAGE_TYPES.has(partTypeNorm)
              && options.isSpellOrSupernatural !== true
              && entry?.isSpellOrSupernatural !== true
              && input?.isSpellOrSupernatural !== true;
            const tokenSet = new Set();
            const addToken = (tok) => {
              const norm = normalizeBypassToken(tok);
              if (norm) tokenSet.add(norm);
            };
            if (partTypeNorm) tokenSet.add(partTypeNorm);
            for (const src of [entry, input]) {
              if (!src) continue;
              if (src.types) {
                for (const t of src.types) addToken(t);
              }
              if (Array.isArray(src.secondaryDamageTypes)) {
                for (const s of src.secondaryDamageTypes) addToken(s);
              }
              if (Array.isArray(src.partTraits)) {
                for (const pt of src.partTraits) addToken(pt);
              }
              // Guard energy riders on weapons from inheriting weapon material/alignment traits (e.g., Silver Flaming sword)
              if (Array.isArray(src.traits)) {
                for (const tr of src.traits) {
                  const normTr = normalizeBypassToken(tr);
                  if (!normTr) continue;
                  if (isEnergyRider && WEAPON_TRAIT_TOKENS.has(normTr)) continue;
                  tokenSet.add(normTr);
                }
              }
              if (!isEnergyRider && src.materials) {
                for (const mat of src.materials) addToken(mat);
              }
              if (!isEnergyRider && src.isActualAdamantine === true) {
                tokenSet.add("adamantine");
              }
            }
            for (const clause of suppressClauses) {
              if (clause.every((req) => tokenSet.has(req))) {
                matchedType = clause.join(" and ");
                break;
              }
            }
            if (matchedType) break;
          }
          if (matchedType) {
            updateData["flags.pf1-next.regenSuppressed"] = {
              suppressedBy: matchedType,
              turnsRemaining: Math.max(existingSupTurns, 1),
              round: globalThis.game?.combat?.round ?? null,
              worldTime: globalThis.game?.time?.worldTime ?? 0,
            };
            regenSuppressedThisHit = true;
          }
        }
      }
    }

    // Evaluate canonical PF1e RAW HP / Death / Disabled / Dying / Healing / Massive Damage state machine
    if (!useWoundsAndVigor) {
      let massiveDamageEnabled = options.massiveDamage === true;
      if (!massiveDamageEnabled) {
        try {
          massiveDamageEnabled = Boolean(globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "massiveDamage"));
        }
        catch {
          massiveDamageEnabled = false;
        }
      }
      const resolvedMythicTier = options.mythicTier === undefined
        ? resolveActorMythicTier(this, actorLifeState)
        : Math.max(0, Math.floor(Number(options.mythicTier) || 0));
      const resolvedHasHardToKill = options.hasHardToKill === undefined
        ? Boolean(actorLifeState.hasHardToKill || resolvedMythicTier >= 1)
        : Boolean(options.hasHardToKill);
      const effectiveLifeState = {
        ...actorLifeState,
        mythicTier: resolvedMythicTier,
        hasHardToKill: resolvedHasHardToKill,
        ...(regenSuppressedThisHit ? { regenerationSuppressed: true } : {}),
      };
      const lethalHealed = isHealing && !asNonlethal ? Math.max(0, finalHpAfter - beforeHpSnapshot.hp) : 0;
      const lethalDamaged = isHealing ? 0 : Math.max(0, beforeHpSnapshot.hp - finalHpAfter);
      hpTransition = evaluateHpStateTransition(
        beforeHpSnapshot,
        {
          hp: finalHpAfter,
          maxHp: beforeHpSnapshot.maxHp,
          tempHp: finalTempAfter,
          nonlethal: finalNonlethalAfter,
        },
        effectiveLifeState,
        {
          singleAttackDamage: postDefenseLethalDamage,
          massiveDamageEnabled,
          isHealing,
          lethalHealingAmount: lethalHealed,
          lethalDamageApplied: lethalDamaged,
          mythicTier: resolvedMythicTier,
          hasHardToKill: resolvedHasHardToKill,
          ...(options.hasDiehard === undefined ? {} : { hasDiehard: Boolean(options.hasDiehard) }),
          ...(options.hasFerocity === undefined ? {} : { hasFerocity: Boolean(options.hasFerocity) }),
          ...(options.hasOrcFerocity === undefined ? {} : { hasOrcFerocity: Boolean(options.hasOrcFerocity) }),
          ...(options.orcFerocityUsedToday === undefined ? {} : { orcFerocityUsedToday: Boolean(options.orcFerocityUsedToday) }),
          ...(options.orcFerocityActiveThisRound === undefined ? {} : { orcFerocityActiveThisRound: Boolean(options.orcFerocityActiveThisRound) }),
        },
      );
      if (hpTransition.orcFerocityTriggered) {
        updateData["flags.pf1-next.orcFerocityUsedToday"] = true;
        updateData["flags.pf1-next.orcFerocityActiveThisRound"] = true;
      }
      else if (
        (hpTransition.isDead || finalHpAfter >= 0)
        && this.flags?.["pf1-next"]?.orcFerocityActiveThisRound === true
      ) {
        updateData["flags.pf1-next.orcFerocityActiveThisRound"] = false;
      }
      options.hpTransition = hpTransition;
      if (callerOptions) callerOptions.hpTransition = hpTransition;
      if (hpTransition.massiveDamageTriggered) {
        options.massiveDamageTriggered = true;
        options.massiveDamageSaveDc = hpTransition.massiveDamageSaveDc;
        if (callerOptions) {
          callerOptions.massiveDamageTriggered = true;
          callerOptions.massiveDamageSaveDc = hpTransition.massiveDamageSaveDc;
        }
      }
    }

    const updated = await this.update(updateData);
    // If a preUpdateActor hook cancelled a non-empty HP update, do not run follow-up condition transitions.
    if (Object.keys(updateData).length > 0 && (updated === undefined || updated === null || updated === false)) {
      return updated;
    }

    if (tempHpDrainResult?.synthesistBanished) {
      if (typeof options.onSynthesistBanish === "function") {
        await options.onSynthesistBanish(this, tempHpDrainResult);
      }
      if (typeof Hooks !== "undefined" && typeof Hooks.callAll === "function") {
        Hooks.callAll("pf1Next.synthesistBanished", this, tempHpDrainResult);
      }
    }

    // Master Spec v2.5 L2.5 + Wave 3B: stop Bleed on magical HP healing & commit HP/Death/Nonlethal transitions
    if (shouldClearBleedCondition && this.statuses?.has?.("bleed") && typeof this.setConditions === "function") {
      await this.setConditions({ bleed: false });
    }
    if (hpTransition && options.applyHpConditions !== false && typeof this.setConditions === "function") {
      const condPatch = { ...hpTransition.conditionPatch };
      if (options.applyNonlethalConditions === false) {
        if (hpTransition.lifeState === "alive") {
          delete condPatch.staggered;
          delete condPatch.unconscious;
        }
      }
      if (Object.keys(condPatch).length > 0) {
        await this.setConditions(condPatch);
      }
    }
    else if (
      nonlethalTransition?.conditionToApply
      && options.applyNonlethalConditions !== false
      && typeof this.setConditions === "function"
      && !this.statuses?.has?.(nonlethalTransition.conditionToApply)
    ) {
      await this.setConditions({ [nonlethalTransition.conditionToApply]: true });
    }

    return updated;
  }

  /**
   * Apply damage to the token or tokens which are currently controlled.
   *
   * If Shift is held, will prompt for adjustments based on damage reduction and energy resistances.
   *
   * @category User
   * @param {number} value - The amount of damage to deal. Negative values heal instead.
   * @param {TargetedApplyDamageOptions} [options] - Object containing default settings for overriding
   * @throws {Error} - If no valid targets are provided.
   * @returns {Promise<pf1.documents.ActorPF[] | false>} - False if cancelled or array of updated actors.
   */
  static async applyDamage(value = 0, options = {}) {
    // Get targets if none are provided
    if (!options.targets?.length) options.targets = canvas.tokens.controlled;
    if (!options.targets?.length && game.user.character) options.targets = [game.user.character];

    // Make sure targets are all actors
    options.targets = options.targets.map((t) => t.actor || t).filter((t) => t instanceof Actor);

    console.debug("PF1 | Apply Damage |", value, "to", options.targets.length, "target(s)");

    if (options.targets.length === 0) {
      if (options.interactive) ui.notifications.warn("PF1.Warning.NoActorSelected", { localize: true, console: false });
      throw new Error("No valid targets");
    }

    if (value === 0 || !Number.isFinite(value)) {
      // TODO: Display notification if interactive
      console.warn("Attempting to apply 0 damage.");
      return false;
    }

    // HACK: Infer nonlethal
    if (options.instances?.length && options.asNonlethal === undefined) {
      options.asNonlethal = options.instances.every((t) => t.types.has("nonlethal"));
      if (options.asNonlethal) console.debug("PF1 | Damage inferred as nonlethal");
    }

    // Apply defaults
    options.asNonlethal ??= false;
    options.critMult ??= 0;
    options.asWounds ??= false;

    // @deprecated
    if (typeof options.forceDialog === "boolean") {
      foundry.utils.logCompatibilityWarning(
        "forceDialog option for ActorPF#applyDamage() is deprecated in favor of dialog option.",
        {
          since: "PF1 v12",
          until: "PF1 v13",
        },
      );
      options.dialog ??= options.forceDialog;
    }

    let skipDialog;
    // Explicit dialog denial or request overrides shift and default skip handling
    if (typeof options.dialog === "boolean") skipDialog = options.dialog !== true;
    skipDialog ??= pf1.utils.internal.getSkipDialog("skipApplyDamageDialogs", options.event?.shiftKey);

    if (skipDialog) {
      const promises = options.targets.map((t) => {
        const tOptions = foundry.utils.deepClone(options);
        // Copy instances so modifying them doesn't alter instances on other targets
        tOptions.instances = tOptions.instances?.map((i) => new pf1.models.action.DamagePartModel(i.toObject()));
        return t.applyDamage(value, tOptions);
      });
      return Promise.all(promises);
    }

    // Open dialog
    options.value = value;

    // FIXME: This does not return updated documents
    const rv = await pf1.applications.ApplyDamage.wait(options);
    if (!rv) return false;
    return rv.updated;
  }

  /**
   * Adjust temporary hit points.
   *
   * @example
   * Gain 50 THP
   * ```js
   * actor.addTempHP(50);
   * ```
   * Lose 10 THP
   * ```js
   * actor.addTempHP(-10);
   * ```
   * Set THP to zero
   * ```js
   * actor.addTempHP(0, { set: true });
   * ```
   *
   * @category User
   * @param {number} value - Value to add to temp HP
   * @param {object} [options] - Additional options
   * @param {boolean} [options.set] - If true, the temporary hit points are set to the provide value instead of added to existing.
   * @returns {ReturnType<typeof this.update>} - Updated document or undefined if no update occurred
   */
  async addTempHP(value, { set = false, sourceTag = null } = {}) {
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    const hpActorConfig = healthConfig.getActorConfig(this);
    const vigor = hpActorConfig.rules.useWoundsAndVigor;
    const poolKey = vigor ? "vigor" : "hp";

    const curTHP = Math.max(0, Number(vigor ? this.system.attributes.vigor.temp : this.system.attributes.hp.temp) || 0);
    const normTag = typeof sourceTag === "string" && sourceTag.trim().length > 0
      ? encodeFoundryFlagKey(sourceTag.trim().toLowerCase())
      : null;

    if (!normTag) {
      const newTHP = Math.max(0, set ? value : curTHP + value);
      const patch = { system: { attributes: { [poolKey]: { temp: newTHP } } } };
      if (set && newTHP <= 0 && this.flags?.["pf1-next"]?.tempHpSources) {
        patch["flags.pf1-next.-=tempHpSources"] = null;
      }
      return this.update(patch);
    }

    // PF1e CRB p. 208: Temporary HP from the same source does NOT stack (keep higher); distinct sources stack!
    const incoming = Math.max(0, Math.floor(Number(value) || 0));
    const rawSources = this.flags?.["pf1-next"]?.tempHpSources;
    const nextSources = {};
    let trackedSum = 0;
    if (curTHP > 0 && rawSources && typeof rawSources === "object") {
      for (const [k, v] of Object.entries(rawSources)) {
        const amt = Math.max(0, Math.floor(Number(v) || 0));
        if (amt > 0) {
          nextSources[k] = amt;
          trackedSum += amt;
        }
      }
      // Reconcile tracked entries if damage reduced curTHP outside addTempHP
      if (trackedSum > curTHP) {
        let excess = trackedSum - curTHP;
        for (const k of Object.keys(nextSources)) {
          if (excess <= 0) break;
          const take = Math.min(nextSources[k], excess);
          nextSources[k] -= take;
          excess -= take;
          if (nextSources[k] <= 0) delete nextSources[k];
        }
        trackedSum = curTHP;
      }
    }
    const untaggedRemainder = Math.max(0, curTHP - trackedSum);
    const prevForTag = nextSources[normTag] ?? 0;
    const resolvedForTag = set ? incoming : Math.max(prevForTag, incoming);
    if (resolvedForTag > 0) {
      nextSources[normTag] = resolvedForTag;
    }
    else {
      delete nextSources[normTag];
    }
    const newTrackedSum = Object.values(nextSources).reduce((s, n) => s + n, 0);
    const newTHP = Math.max(0, untaggedRemainder + newTrackedSum);

    return this.update({
      [`system.attributes.${poolKey}.temp`]: newTHP,
      "flags.pf1-next.tempHpSources": nextSources,
    });
  }

  /**
   * Get item by its identifier tag.
   *
   * @category User
   * @param {string} tag - Desired tag.
   * @returns {pf1.documents.ItemPF | void} - Matching item or undefined if no item is found.
   */
  getItemByTag(tag) {
    return this.items.find((o) => o.system.tag === tag);
  }

  /**
   * Recharge all owned items.
   *
   * @see {@link pf1.documents.ItemPF.recharge}
   *
   * @example
   * Recharge items with default settings.
   * ```js
   * await actor.rechargeItems();
   * ```
   * Recharge items as if week had passed.
   * ```js
   * await actor.rechargeItems({ period: "week" });
   * ```
   *
   * @category User
   * @param {RechargeActorItemsOptions} [options] - Additional options
   * @returns {Promise<pf1.documents.ItemPF[] | object> | void} - Result of an update or the update operation data, or void if no updates were to be done.
   */
  async rechargeItems({ commit = true, ...rechargeOptions } = {}) {
    const updates = [];

    const operation = {
      action: "update",
      documentName: "Item",
      parent: this,
      updates,
    };

    for (const item of this.items) {
      const itemUpdate = await item.recharge({ ...rechargeOptions, commit: false });

      if (itemUpdate?.system && !foundry.utils.isEmpty(itemUpdate.system)) {
        itemUpdate._id = item.id;
        updates.push(itemUpdate);
      }
    }

    if (updates.length) {
      if (commit) {
        return foundry.documents.modifyBatch([operation]);
      }
      else return operation;
    }
  }

  /**
   * Perform all changes related to an actor resting, including restoring HP, ability scores, item uses, etc.
   *
   * @see {@link hookEvents!pf1PreActorRest pf1PreActorRest hook}
   * @see {@link hookEvents!pf1ActorRest pf1ActorRest hook}
   *
   * @example
   * Rest with default settings
   * ```js
   * await actor.performRest();
   * ```
   *
   * @remarks
   * - Calls {@link system.onRestUpdate}, {@link resetSpellcasting} and {@link rechargeItems} to perform actual modifications functions.
   *
   * @hooks
   * - `pf1PreActorRest` - Called just before committing changes.
   * - `pf1ActorRest` - Called after the changes have been committed.
   *
   * @category User
   * @param {Partial<ActorRestOptions>} options - Options affecting an actor's resting
   * @returns {Promise<object | void>} Updates applied to the actor, if resting was completed
   */
  async performRest(options = {}) {
    const { restoreHealth = true, longTermCare = false, restoreDailyUses = true, hours = 8, verbose = false } = options;
    // Ensure options exist
    options = { ...options, restoreHealth, longTermCare, restoreDailyUses, hours, verbose };

    const operations = [];

    // Restore health and ability damage
    if (restoreHealth === true) {
      const healUpdate = this.system.onRestUpdate?.(options);
      if (healUpdate && !foundry.utils.isEmpty(healUpdate)) {
        healUpdate._id = this.id;
        operations.push({
          action: "update",
          documentName: "Actor",
          updates: [healUpdate],
          pack: this.pack,
        });
      }
    }

    // Restore daily uses of spells, feats, etc.
    if (restoreDailyUses === true) {
      const profileUpdates = await this.resetSpellcasting({ commit: false });
      if (profileUpdates) operations.push(profileUpdates);

      // Recharge all items (including spells for prepared spellcasting profiles)
      const rechargeOp = await this.rechargeItems({ commit: false, period: "day" });
      if (rechargeOp) operations.push(rechargeOp);
    }

    options = { restoreHealth, restoreDailyUses, longTermCare, hours };
    if (Hooks.call("pf1.rest.configure", this, options, operations) === false) return;

    if (operations.length === 0) return;

    const context = { pf1: { action: "rest", restOptions: options } };
    for (const op of operations) {
      foundry.utils.mergeObject(op, context);
      op.dryRun = true;
    }

    // Dry-run
    await foundry.documents.modifyBatch(operations);
    for (const op of operations) delete op.dryRun;

    await foundry.documents.modifyBatch(operations);

    Hooks.callAll("pf1.rest", this, options, operations);

    if (verbose) {
      const message = restoreDailyUses ? "PF1.Rest.Message.FullRestore" : "PF1.Rest.Message.Basic";
      ui.notifications.info(message, { format: { name: this.token?.name ?? this.name, hours } });
    }

    return { options, operations };
  }

  /**
   * Get melee and reach maximum ranges.
   *
   * @todo Move to utility functions
   *
   * @deprecated - Should be moved elsewhere.
   * @category Deprecated
   * @param {ActorSize | number} size - Actor size as size key or number
   * @param {ActorStature} stature - Actor stature
   * @returns {{melee:number, reach:number}} - Ranges
   */
  static getReach(size = "med", stature = "tall") {
    let effectiveSize = typeof size === "number" ? size : pf1.utils.Size.getIndex(size);
    // Long creatures larger than medium count as one size smaller
    // https://www.aonprd.com/Rules.aspx?ID=179
    if (stature !== "tall" && effectiveSize > 4) effectiveSize -= 1;

    const reachStruct = (melee, reach) => ({ melee, reach });

    switch (effectiveSize) {
      case 0: // Fine
      case 1: // Diminutive
        return reachStruct(0, 0);
      case 2: // Tiny
        return reachStruct(0, 5);
      default:
      case 3: // Small
      case 4: // Medium
        return reachStruct(5, 10);
      case 5: // Large
        return reachStruct(10, 20);
      case 6: // Huge
        return reachStruct(15, 30);
      case 7: // Gargantuan
        return reachStruct(20, 40);
      case 8: // Colossal
        return reachStruct(30, 60);
    }
  }

  /**
   * Reduced Movement Speed
   *
   * @example
   * ```js
   * pf1.documents.ActorPF.getReducedMovementSpeed(30); // => 20
   * ```
   *
   * @todo Move to utility function
   *
   * @deprecated - Should be moved elsewhere.
   * @category Deprecated
   * @param {number} value - The non-reduced movement speed.
   * @returns {number} The reduced movement speed.
   */
  static getReducedMovementSpeed(value) {
    return value - Math.floor(value / 5 / 3) * 5;
  }

  /**
   * Quick Actions
   *
   * @protected
   * @returns {Array<QuickAction>} - Array of item defining objects
   */
  getQuickActions() {
    return this.items
      .filter((o) => o.isActive && o.system.showInQuickbar === true && o.system.showIdentified !== false)
      .sort((a, b) => a.sort - b.sort)
      .map((item) => {
        const qi = {
          item,
          name: item.name,
          id: item.id,
          type: item.type,
          img: item.img,
          get isSingleUse() {
            return item.isSingleUse;
          },
          get haveAnyCharges() {
            return this.item.isCharged && this.maxCharge > 0;
          },
          get maxCharge() {
            return item.maxCharges;
          },
          get charges() {
            return this.item.charges;
          },
        };

        // Fill in charge details
        qi.isCharged = qi.haveAnyCharges;
        if (qi.isCharged) {
          let chargeCost
            = item.defaultAction?.getChargeCostSync({ maximize: true })?.total ?? item.getDefaultChargeCost();
          // if (chargeCost == 0) qi.isCharged = false;

          qi.recharging = chargeCost < 0;
          chargeCost = Math.abs(chargeCost);

          qi.uses = qi.charges;
          qi.max = qi.maxCharge;

          if (!Number.isFinite(qi.max)) {
            delete qi.max; // Infinite
          }
          else if (chargeCost !== 0) {
            // Maximum charging
            if (qi.recharging) {
              qi.uses = Math.ceil((qi.max - qi.uses) / chargeCost);
              qi.max = Math.ceil(qi.max / chargeCost);
            }
            // Actual uses
            else {
              qi.uses = Math.floor(qi.uses / chargeCost);
              qi.max = Math.floor(qi.max / chargeCost);
            }
          }
        }
        else {
          const action = item.defaultAction;
          // Add fake charges for ammo using items
          if (action?.ammo.type) {
            const ammo = item.defaultAmmo;
            if (ammo) {
              qi.isCharged = true;
              // BUG: Does not account for attacks consuming more than 1 ammo
              qi.uses = ammo.system.quantity || 0;
            }
          }
        }

        return qi;
      });
  }

  /**
   * Returns this actor's labels for use with sheets.
   *
   * @protected
   * @returns {Record<string, string>} - Label object
   */
  getLabels() {
    const labels = this.system.getLabels?.() ?? {};

    labels.alignment = this.alignment.label;

    return labels;
  }

  /* ----- Weight & Capacity ----- */

  /**
   * Total Carried Weight
   *
   * @category Inventory Management
   * @returns {number} - lbs of all carried things, including currency
   */
  getCarriedWeight() {
    let weight = this.system.getCoinWeight?.() ?? 0;

    for (const item of /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>[]} */ (this.items)) {
      if (item.isPhysical !== true) continue;
      if (item.system.carried === false) continue;
      // The item's container handles weight for this
      // BUG?: Nesting containers may work weirdly here
      if (item.container?.system.constructor.metadata?.container === true) continue;

      weight += item.system.getWeight().total;
    }

    return weight;
  }

  /* ----- Currency ----- */

  /**
   * Get total currency in category.
   *
   * @deprecated - Use `actor.system.getCurrency()` instead.
   * @category Inventory Management
   * @param {"currency" | "altCurrency"} [category="currency"] - Currency category.
   * @param {object} [options] - Additional options
   * @param {boolean} [options.inLowestDenomination=true] - Return result in lowest denomination (default copper). If false, returns standard currency (default gold) instead.
   * @returns {number} - Total currency in category.
   */
  getCurrency(category = "currency", { inLowestDenomination = true } = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#getCurrency() is deprecated in favor of actor.system.getCurrency()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    let pool = category;
    if (category === "currency")
      pool = "normal";
    else if (category === "altCurrency")
      pool = "weightless";

    return this.system.getCurrency({ pool, inLowestDenomination });
  }

  /**
   * Total coinage in both weighted and weightless.
   *
   * @deprecated - In favor of `actor.system.getCurrency({pool:"all"})` – Since PF1 v12
   * @category Deprecated
   * @param {object} [options] - Additional options
   * @param {boolean} [options.inLowestDenomination=true] - Use copper for calculations, otherwise {@link pf1.config.currency.standard standard denomination} is used.
   * @returns {number} - The total amount of currency, in copper pieces.
   */
  getTotalCurrency(options = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#getTotalCurrency() is deprecated in favor of actor.system.getCurrency({pool:\"all\"})", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    options.pool = "all";
    return this.system.getCurrency(options);
  }

  /**
   * Converts currencies of the given category to the given currency type
   *
   * @see {@link pf1.utils.currency.convert}
   *
   * @deprecated - With no replacement. Will be removed with PF1 v13.
   * @category Deprecated
   * @param {"currency" | "altCurrency"} [category="currency"] - Currency category, altCurrency is for weightless
   * @param {CoinType} [type="pp"] - Target currency.
   * @returns {Promise<this>|undefined} Updated document or undefined if no update occurred.
   */
  convertCurrency(category = "currency", type = "pp") {
    foundry.utils.logCompatibilityWarning("ActorPF#convertCurrency() is deprecated without replacement.", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    if (!["currency", "altCurrency"].includes(category)) throw new Error(`Invalid currency category: ${category}`);

    const pool = category === "currency" ? "normal" : "weightless";
    const cp = this.system.getCurrency({ pool, inLowestDenomination: true });
    if (!Number.isFinite(cp)) {
      console.error(`Invalid total currency "${cp}" in "${category}" category`);
      return;
    }

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.update({ system: { [category]: currency } });
  }

  /* ----- Context Notes ----- */

  /**
   * An array of all context note data for this actor.
   *
   * @type {AllNotesEntry[]}
   */
  get allNotes() {
    return this.items
      .filter((item) => item.isActive && !foundry.utils.isEmpty(item.system.contextNotes))
      .map((item) => ({ notes: Object.values(item.system.contextNotes), item }));
  }

  /**
   * Get active conditions marked for context
   *
   * @internal
   * @param {string} context - Context ID
   * @returns {Array<pf1.registry.conditions.model>} - Array of conditions
   */
  _getContextConditions(context) {
    const conditions = [];
    for (const conditionId of this.statuses) {
      const condition = pf1.registry.conditions.get(conditionId);
      if (!condition) continue;
      if (condition.mechanics.contexts.has(context)) conditions.push(condition);
    }
    return conditions;
  }

  /**
   * Generates an array with all the active context-sensitive notes for the given context on this actor.
   *
   * @param {string} context - The context to draw from.
   * @param {boolean} [all=true] - Retrieve notes meant for all, such as notes targeting all skills.
   * @returns {Array<ItemContextNotes>} - Context notes
   */
  getContextNotes(context, all = true) {
    const formatTextNotes = (notes) => notes?.split(/[\n\r]+/) ?? [];

    const result = this.allNotes;

    const parts = context.split(".");
    const mainId = parts.shift();

    // Special contexts that retrieve additional targets.
    switch (mainId) {
      // skill.*
      case "skill": {
        const skillKey = parts.shift();
        const skill = this.getSkillInfo(skillKey);

        const targets = [context];
        if (all) {
          if (skill?.ability) targets.push(`${skill.ability}Skills`);
          targets.push("skills");
        }

        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => targets.includes(n.target))
            .map((n) => n.text);
        }
        return result;
      }
      // skillAction.*
      case "skillAction": {
        const action = parts.pop();
        const skillKey = parts.join(".");
        const skill = this.skills.get(skillKey)?.system;

        const targets = [context];
        if (skill?.grouping) targets.push(`skillAction.${skill.grouping}.${action}`);

        for (const note of result) {
          note.notes = note.notes
            .filter((o) => targets.includes(o.target))
            .map((o) => o.text);
        }

        return result;
      }
      // savingThrow.*
      case "savingThrow": {
        const saveKey = parts.shift();
        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => [saveKey, "allSavingThrows"].includes(n.target))
            .map((n) => n.text);
        }

        if (this.system.attributes?.saveNotes) {
          result.push({ notes: [this.system.attributes.saveNotes], item: null });
        }

        return result;
      }
      // abilityChecks.*
      case "abilityChecks": {
        const ablKey = parts.shift();
        for (const noteSource of result) {
          noteSource.notes = noteSource.notes
            .filter((n) => [`${ablKey}Checks`, "allChecks"].includes(n.target))
            .map((n) => n.text);
        }

        return result;
      }
      case "spell": {
        const subId = parts.shift();
        switch (subId) {
          // spell.concentration.*
          case "concentration": {
            const profileId = parts.shift();
            const targets = ["concentration"];
            if (profileId) targets.push(`concentration.profile.${profileId}`);

            for (const noteSource of result) {
              noteSource.notes = noteSource.notes.filter((n) => targets.includes(n.target)).map((n) => n.text);
            }

            return result;
          }
          // spell.cl.*
          case "cl": {
            const targets = ["cl"];
            const profileId = parts.pop();
            if (profileId) targets.push(`cl.profile.${profileId}`);

            for (const noteSource of result) {
              noteSource.notes = noteSource.notes.filter((n) => targets.includes(n.target)).map((n) => n.text);
            }

            return result;
          }
        }
      }
    }

    // Otherwise return notes if they directly match context
    for (const note of result) {
      note.notes = note.notes.filter((o) => o.target === context).map((o) => o.text);
    }

    return result.filter((n) => n.notes.length);
  }

  /**
   * Returns a list of already parsed context notes.
   *
   * @param {string} context - The context to draw notes from.
   * @param {object} [options] Additional options
   * @param {boolean} [options.roll=true] Whether to roll inline rolls or not.
   * @param {boolean} [options.all=true] - Option to pass to {@link getContextNotes}
   * @returns {Promise<Array<ParsedContextNoteEntry>>} The resulting notes, already parsed.
   */
  async getContextNotesParsed(context, { all = true, roll = true, rollData } = {}) {
    rollData ??= this.getRollData();

    const noteObjects = this.getContextNotes(context, all);
    await this.enrichContextNotes(noteObjects, rollData, { roll });

    const notes = [];
    for (const noteObj of noteObjects) {
      notes.push(...noteObj.enriched.map((text) => ({ text, source: noteObj.item?.name })));
    }

    return notes;
  }

  /**
   * Enrich context notes with item specific roll data.
   *
   * Adds `enriched` array to each note object.
   *
   * @param {ItemContextNotes} notes - Context notes
   * @param {object} [rollData] - Roll data instance
   * @param {object} [options] - Additional options
   * @param {boolean} [options.roll=true] - Handle rolls
   */
  async enrichContextNotes(notes, rollData, { roll = true } = {}) {
    const lazy = {
      actor: this,
      _rolldata: rollData,
      get rollData() {
        this._rolldata ??= this.actor.getRollData();
        return this._rolldata;
      },
    };

    for (const noteObj of notes) {
      // TODO: Cache per item roll data
      const _rollData = noteObj.item?.getRollData() ?? { ...lazy.rollData };

      const enriched = noteObj.notes
        .map((note) => CONFIG.ux.TextEditor.enrichHTML(note, { rollData: _rollData, rolls: true, relativeTo: this, evaluate: !roll }));

      noteObj.enriched = await Promise.all(enriched);
    }
  }

  /* ----- Wound Thresholds ----- */

  /**
   * Returns effective Wound Threshold multiplier with rules and overrides applied.
   *
   * @todo Move to base character model
   *
   * @protected
   * @param {object} [options] - Additional options
   * @param {object} [options.healthConfig] - PC/NPC health config variant data
   * @returns {number} Multiplier
   */
  getWoundThresholdMultiplier({ healthConfig } = {}) {
    healthConfig ??= game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").getActorConfig(this);

    return healthConfig.rules.useWoundThresholds;
  }

  /**
   * Returns Wound Threshold relevant data.
   *
   * @todo Move to base character model
   *
   * @protected
   * @param {object} [options] - Additional options
   * @param {object} [options.healthConfig] - PC/NPC health config variant data
   * @returns {{level:number,penalty:number,multiplier:number,valid:boolean}} - Wound threshold info
   */
  getWoundThresholdData({ healthConfig } = {}) {
    healthConfig ??= game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").getActorConfig(this);

    /** @type {{level:number,mod:number}} */
    const wt = this.system.attributes?.woundThresholds ?? {};

    const woundMult = this.getWoundThresholdMultiplier({ healthConfig }),
      woundLevel = wt.level || 0,
      woundPenalty = woundLevel * woundMult + (wt.mod || 0);

    return {
      level: woundLevel,
      penalty: woundPenalty,
      multiplier: woundMult,
      valid: woundLevel > 0 && woundMult > 0,
    };
  }

  /**
   * Updates attributes.woundThresholds.level variable.
   *
   * @todo Move to base character model
   *
   * @protected
   * @param {object} [options]
   * @param {boolean} [options.applyTargets=true] - When false, only recomputes `level`/`penaltyBase`/`penalty` without mutating derived targets.
   */
  updateWoundThreshold({ applyTargets = true } = {}) {
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = globalThis.game?.settings?.get?.(PF1CONST.SYSTEM_ID, "healthConfig");
    if (!hpConfig) return;
    const hpActorConfig = hpConfig.getActorConfig(this);
    const usage = hpActorConfig.rules.useWoundThresholds;
    const vigor = hpActorConfig.rules.useWoundsAndVigor;

    /** @type {{mod:number,penalty:number}} */
    const wt = this.system.attributes.woundThresholds;

    // Null if WT is not in use, or it is combined with Wounds & Vigor
    if (!usage || vigor) {
      wt.level = 0;
      wt.penaltyBase = 0;
      wt.penalty = 0;
      wt.mod = 0;
      return;
    }
    /** @type {{value:number,temp:number,max:number}} */
    const hp = this.system.attributes.hp,
      curHP = hp.value,
      tempHP = hp.temp ?? 0,
      maxHP = hp.max;

    let level = usage > 0 ? Math.clamp(4 - Math.ceil(((curHP + tempHP) / maxHP) * 4), 0, 3) : 0;
    if (Number.isNaN(level)) level = 0; // Division by 0 due to max HP on new actors.

    const wtMult = this.getWoundThresholdMultiplier({ healthConfig: hpActorConfig });
    const wtMod = wt.mod ?? 0;

    wt.level = level;
    wt.penaltyBase = level * wtMult; // To aid relevant formulas
    wt.penalty = level * wtMult + wtMod;

    if (!applyTargets) return;

    const penalty = wt.penalty;
    // Detect any wound-threshold skill penalty already applied via the built-in `_woundThresholdSkills` MetaChange
    let appliedSkillPenalty = 0;
    if (this.changes) {
      const changeIter = typeof this.changes.values === "function" ? this.changes.values() : this.changes;
      for (const ch of changeIter) {
        if (
          ch?.target === "skills"
          && ch.builtIn === true
          && ch.formula === "-@attributes.woundThresholds.penalty"
          && typeof ch.value === "number"
          && Number.isFinite(ch.value)
          && ch.value < 0
        ) {
          appliedSkillPenalty = Math.max(appliedSkillPenalty, -ch.value);
        }
      }
    }

    // TODO: Convert to changes
    if (penalty === 0) {
      this.changes.delete("woundThreshold");
    }
    else {
      const changeFlatKeys = pf1.config.woundThresholdChangeTargets;
      for (const fk of changeFlatKeys) {
        if (fk === "cl") continue; // HACK: Handle CL change in spellcasting
        const deltaPenalty = fk === "skills" ? penalty - appliedSkillPenalty : penalty;
        if (deltaPenalty === 0) continue;
        const flats = this.getChangeTargets(fk, "untyped", -deltaPenalty);
        for (const k of flats) {
          if (!k) continue;
          const curValue = foundry.utils.getProperty(this, k) ?? 0;
          foundry.utils.setProperty(this, k, curValue - deltaPenalty);
        }
      }

      // Soft add change for attacks
      const ch = new pf1.models.components.MetaChange({
        _id: "woundThreshold",
        formula: `-${penalty}`,
        flavor: pf1.config.woundThresholdConditions[wt.level],
        target: "attack",
        type: "untyped",
        value: -penalty,
      });
      this.changes.set(ch.id, ch);
    }
  }

  /* ----- Roll Handling ----- */

  /**
   * Roll a Skill Check
   *
   * @example
   * ```js
   * await actor.rollSkill("per", { skipDialog: true, bonus: "1d6", dice: "2d20kh" });
   * ```
   *
   * @param {string} skillId - The skill id (e.g. "per", "prf.prf1", or "crf.alchemy")
   * @param {pf1.documents.ActorRollOptions} [options={}] - Options which configure how the skill check is rolled
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollSkill(skillId, options = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    const skl = this._getSkill(skillId);
    if (!skl) throw new Error(`Skill "${skillId}" not found!`);

    return skl.system.use(options);
  }

  /**
   * Roll basic BAB check
   *
   * @deprecated - Use `actor.system.rollBAB()` instead.
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollBAB(options = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#rollBAB() is deprecated in favor of actor.system.rollBAB()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.rollBAB(options);
  }

  /**
   * Roll a generic attack
   *
   * @example
   * Basic ranged attack
   * ```js
   * await actor.rollAttack({ ranged: true });
   * ```
   * Basic melee maneuver
   * ```js
   * await actor.rollAttack({ maneuver: true });
   * ```
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options={}] - Roll options
   * @param {boolean | string} [options.maneuver=false] - Whether this is weapon or maneuver check.
   * @param {boolean} [options.ranged=false] - Melee or ranged.
   * @param {boolean} [options.ability] - Attack ability. If not defined, appropriate one is chosen based on the ranged option. Set to null to disable.
   * @returns {ReturnType<pf1.documents.ItemPF["use"]>} The chat message if one was created, or its data if not. `void` if the roll was cancelled.
   */
  async rollAttack({ maneuver = false, ranged = false, ability, ...options } = {}) {
    if (!this.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: this.name } });
    }

    if (maneuver && this.system.config?.noManeuvers) throw new Error("Manuevers are disabled for this actor.");

    let actionType;
    if (maneuver) {
      actionType = ranged ? "rcman" : "mcman";
    }
    else {
      actionType = ranged ? "rwak" : "mwak";
    }

    const atkData = {
      name: ranged ? _loc("PF1.Ranged") : _loc("PF1.Melee"),
      actionType,
    };

    // Alter attack ability
    let atkAbl;
    if (maneuver) atkAbl = this.system.attributes?.cmbAbility;
    else atkAbl = this.system.attributes?.attack?.[`${ranged ? "ranged" : "melee"}Ability`];

    if (ability === null) atkAbl = null;
    else atkAbl = ability || atkAbl;

    atkData.ability ??= {};
    atkData.ability.attack = atkAbl;

    // Alter activation type
    atkData.activation ??= {};
    atkData.activation.type = "attack";
    atkData.activation.unchained ??= {};
    atkData.activation.unchained.type = "attack";

    // deepClone to avoid dataModel taking ownership of the data
    let actions;

    // Any maneuver
    if (maneuver === true) {
      const parsedCombatManeuvers = pf1.registry.actions.maneuver.map((combatManeuver) => {
        return new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: combatManeuver.name,
          img: combatManeuver.img,
          activation: combatManeuver.activation,
          maneuverType: combatManeuver._id,
        });
      });
      const collator = pf1.utils.i18n.sortCollator;
      parsedCombatManeuvers.sort((a, b) => collator.compare(a.name, b.name));

      actions = [
        new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: _loc("PF1.Undefined"),
        }),
        ...parsedCombatManeuvers,
      ];
    }
    // Specific maneuver
    else if (pf1.registry.actions.maneuver.has(maneuver)) {
      const maneuverEntry = pf1.registry.actions.maneuver.get(maneuver);

      actions = [
        new pf1.models.components.Action({
          ...foundry.utils.deepClone(atkData),
          name: maneuverEntry.name,
          img: maneuverEntry.img,
          activation: maneuverEntry.activation,
          maneuverType: maneuver,
        }),
      ];
    }
    // Regular attack
    else {
      actions = [new pf1.models.components.Action(foundry.utils.deepClone(atkData))];
    }

    // Generate temporary item
    /** @type {pf1.documents.ItemPF<pf1.models.item.AttackModel>} */
    const atk = new Item.implementation(
      {
        type: "attack",
        name: maneuver ? _loc("PF1.CMB.Abbr") : _loc("TYPES.Item.weapon"),
        system: {
          actions: actions.map((a) => a.toObject()),
        },
      },
      { parent: this },
    );

    return atk.use(options);
  }

  /**
   * Roll a Caster Level check using a particular spellcasting profile of this actor
   *
   * @example
   * Roll caster level check for wizard spellcasting
   * ```js
   * await actor.rollCL("wizard");
   * ```
   *
   * @deprecated - Use {@link pf1.models.item.SpellcastingModel#rollCasterLevel()} instead.
   * @category User
   * @param {string} profileId Spellcasting profile identifier
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollCL(profileId, options = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#rollCL() is deprecated in favor of pf1.models.item.SpellcastingModel#rollCasterLevel()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    /** @type {pf1.models.item.SpellcastingModel} */
    const profile = this.system.spells[profileId];
    return profile.rollCasterLevel(options);
  }

  /**
   * Roll a concentration check using a particular profile of this actor
   *
   * @deprecated - Use {@link pf1.models.item.SpellcastingModel#rollConcentration()} instead.
   * @category User
   * @param {string} profileId Spellcasting Profile identifier
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollConcentration(profileId, options = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#rollConcentration() is deprecated in favor of pf1.models.item.SpellcastingModel#rollConcentration()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    /** @type {pf1.models.item.SpellcastingModel} */
    const profile = this.system.spells[profileId];
    return profile.rollConcentration(options);
  }

  /**
   * Roll Initiative
   *
   * Roll initiative for one or multiple Combatants associated with this actor.
   *
   * If no combat exists, GM rolling initiative causes combat instance to be created.
   *
   * If viewing a full Actor document, all Tokens which map to that actor will be targeted for initiative rolls.
   * If viewing a synthetic Token actor, only that particular Token will be targeted for an initiative roll.
   *
   * @see {@link pf1.documents.CombatPF#rollInitiative}
   * @example
   * ```js
   * await actor.rollInitiative({ dice: "2d20kh", skipDialog: true });
   * ```
   *
   * @category User
   * @param {object} [options={}] Options which configure how initiative is rolled
   * @param {string | null} [options.dice=null] - Formula override for dice to roll
   * @param {string | null} [options.bonus=null] - Formula for bonus to initiative
   * @param {pf1.documents.CombatantPF} [options.combatant=null] - Roll initiative for specific combatant.
   * @param {boolean} [options.skipDialog] - Skip roll dialog
   * @param {string} [options.messageMode] - Message mode override
   * @param {boolean} [options.updateCombat] - Update combat and/or combatant automatically. Setting this false disables also createCombatants.
   * @param {boolean} [options.createCombatants=true] - Create Combatant entries for tokens associated with this actor if none exist.
   * @param {boolean} [options.rerollInitiative=false] - Reroll initiative for existing Combatants
   * @param {pf1.documents.TokenDocumentPF} [options.token=this.token] - For which token this initiative roll is for
   * @param {Event} [options.event] - Triggering event
   * @returns {Promise<InitiativeResult | null>} - Null if rolling was cancelled.
   */
  async rollInitiative(options = {}) {
    options.token ||= this.token;

    options.skipDialog ??= game.settings.get(PF1CONST.SYSTEM_ID, "skipRollDialogs");
    if (options.event?.shiftKey) options.skipDialog = !options.skipDialog;

    options.tiebreaker ??= game.settings.get(PF1CONST.SYSTEM_ID, "initiativeTiebreaker");

    const { token = null, rerollInitiative = false, updateCombat = true } = options;

    let { combatant, createCombatants = false } = options;
    if (updateCombat === false) {
      createCombatants = false;
    }

    // Obtain (or create) a combat encounter
    /** @type {pf1.documents.CombatPF} */
    let combat = combatant?.combat ?? game.combat;
    if (!combat) {
      if (game.user.isGM && updateCombat) {
        const cls = getDocumentClass("Combat");
        combat = await cls.create({ scene: canvas.scene?.id, active: true });
      }
      else {
        ui.notifications.warn("COMBAT.NoneActive", { localize: true });
        return null;
      }
    }

    // Fetch existing combatant
    if (!combatant) {
      combatant = this.getCombatants(combat).find((c) => {
        if (token && c.token !== token) return false;
        return rerollInitiative || c.initiative === null;
      });
    }

    // Create new combatants
    if (!combatant && createCombatants) {
      const scene = game.scenes.viewed;

      let tokens = [];
      if (token) tokens = [token];
      else if (scene) tokens = this.getDependentTokens({ scenes: [scene] });

      const toCreate = [];
      if (tokens.length) {
        for (const t of tokens) {
          if (t.inCombat) continue;
          toCreate.push({ actorId: this.id, sceneId: scene?.id, tokenId: t.id, hidden: t.hidden });
        }
      }
      // No tokens (on scene or explicitly defined)
      else {
        toCreate.push({ actorId: this.id, sceneId: scene?.id, hidden: false });
      }

      if (toCreate.length) {
        const newCombatants = await combat.createEmbeddedDocuments("Combatant", toCreate);
        combatant = newCombatants[0]; // BUG: Only one combatant gets rolled initiative, while multiple might've been added
      }
    }

    // No combatants. Possibly from reroll being disabled.
    if (!combatant) {
      ui.notifications.warn("PF1.Error.NoInitOnDuplicateCombatant", { localize: true });
      // TODO: Better erroring
      return { error: pf1.const.COMBAT_ERRORS.NO_COMBATANT };
    }

    const parts = [];

    const initOptions = this.getInitiativeOptions();
    if (initOptions.check === false) {
      options.dice = "10";
    }

    const genericNotes = await this.getContextNotesParsed("init");

    const notes = {
      generic: genericNotes,
    };

    const rollOptions = {
      d20: options.dice,
      ...options,
      parts,
      rollData: this.getRollData(),
      subject: { core: "init" },
      flavor: _loc("PF1.Initiative.Label"),
      notes,
      speaker: ChatMessage.getSpeaker({
        actor: this,
        token,
        alias: combatant?.name, // Combatant name can differ from token name, so alias is needed here
      }),
      messageData: {
        flags: {
          // Mimic core Foundry data
          core: { initiativeRoll: true },
        },
      },
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollInitiative", "pf1.roll.initiative.configure", true, this, rollOptions) === false) return;
    if (Hooks.call("pf1.roll.initiative.configure", this, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        noDC: true,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-initiative"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const changes = this.getPathChanges("system.attributes.init.total");
    Hooks.callAll("pf1.roll.initiative.changes", this, rollOptions, changes);

    // Add changes
    const changeParts = pf1.utils.changes.getHighestChanges(changes)
      .map((c) => c.formulaPart);
    parts.push(...changeParts);

    if (options.tiebreaker) {
      // BUG: The tiebreaker is not reflective of additional modifiers. Not a true problem.
      parts.push(`(@attributes.init.total / 100)[${_loc("PF1.Tiebreaker")}]`);
    }

    // TODO: Issue#4972 - d20roll return value
    const rollResult = await pf1.dice.d20Roll(rollOptions);
    if (!rollResult) return null; // Cancelled

    const result = {
      ...rollResult,
      combatant,
      token,
      options: rollOptions,
    };

    Hooks.callAll("pf1.roll.initiative", this, result);

    if (updateCombat) {
      if (combatant.initiative !== null || rerollInitiative) {
        combatant.update({ initiative: rollResult.roll.total });
      }
    }

    return result;
  }

  /**
   * Roll a specific saving throw
   *
   * @example
   * ```js
   * await actor.rollSavingThrow("ref", { skipDialog: true, dice: "2d20kh", bonus: "4" });
   * ```
   *
   * @deprecated - In favor of `actor.system.rollSave()`.
   * @category Deprecated
   * @param {SaveId} saveId Identifier for saving throw type.
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options.
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollSavingThrow(saveId, options = {}) {
    return this.system.rollSave(saveId, options);
  }

  /**
   * Roll an Ability Check
   *
   * @example
   * ```js
   * await actor.rollAbilityTest("str");
   * ```
   *
   * @deprecated - Use `system.rollAbility()` instead.
   * @category Deprecated
   * @param {AbilityId} abilityId - The ability ID (e.g. "str")
   * @param {pf1.documents.ActorRollOptions} [options={}] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollAbilityTest(abilityId, options = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#rollAbilityTest() is deprecated in favor of actor.system.rollAbility()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.system.rollAbility(abilityId, options);
  }

  /* ----- INTERNAL ----- */

  /**
   * @internal
   * @category Internal
   * @returns {object}
   */
  _getEquipmentEffects() {
    // ACP to attack penalty from lacking proficiency. Stacks infinitely.
    let attackACPPenalty = 0;
    const attackACPPenaltySources = [];

    const acp = {
      armor: { value: 0, skill: 0, item: null, get broken() { return this.item?.system.isBroken ?? false; } },
      shield: { value: 0, skill: 0, item: null, get broken() { return this.item?.system.isBroken ?? false; } },
    };

    const maxDex = {
      armor: { value: Infinity, item: null },
      shield: { value: Infinity, item: null },
    };

    const armorAcpBonus = this.system.attributes?.acp?.armorBonus ?? 0;
    const shieldAcpBonus = this.system.attributes?.acp?.shieldBonus ?? 0;

    const equipment = this.itemTypes.equipment;
    for (const item of equipment) {
      if (!item.system.equipped) continue;

      let eqType = item.subType;
      const isShieldOrArmor = item.system.isArmor;
      if (!isShieldOrArmor) eqType = "armor"; // Cast anything else to armor
      const isShield = eqType === "shield";

      const itemACP = item.system.armor.acp;
      const bonusAcp = isShield ? shieldAcpBonus : armorAcpBonus;
      const isBroken = item.system.isBroken ?? false;
      const effectiveACP = Math.max(0, itemACP + bonusAcp);
      // CRB p. 566: Broken armor/shield doubles its ACP on skills before Armor Training reduction (`itemACP * 2 + bonusAcp`)
      const effectiveSkillACP = isBroken ? Math.max(0, itemACP * 2 + bonusAcp) : effectiveACP;

      if (effectiveACP || effectiveSkillACP) {
        const _acp = acp[eqType];
        if (
          effectiveACP > _acp.value
          || (effectiveACP === _acp.value && effectiveSkillACP > _acp.skill)
        ) {
          _acp.value = effectiveACP;
          _acp.skill = effectiveSkillACP;
          _acp.item = item;
        }
        else if (effectiveSkillACP > _acp.skill) {
          _acp.skill = effectiveSkillACP;
          if (!_acp.item) _acp.item = item;
        }

        if (effectiveACP) {
          try {
            if (!item.system.getProficiency(false)) {
              attackACPPenalty += effectiveACP;
              attackACPPenaltySources.push({ value: effectiveACP, item });
            }
          }
          catch {
            /* item does not support proficiency */
          }
        }
      }

      const mDex = item.system.armor.dex;
      if (Number.isFinite(mDex)) {
        const mod = this.system.attributes?.mDex?.[`${eqType}Bonus`] ?? 0;
        const itemMDex = mDex + mod;
        const _maxDex = maxDex[eqType];
        if (itemMDex < _maxDex.value) {
          _maxDex.value = itemMDex;
          _maxDex.item = item;
        }
      }
    }

    // Return result (use per-slot skill ACP directly so broken armor + Armor Training matches tooltips & RAW)
    const totalACP = acp.armor.value + acp.shield.value;
    const totalSkillACP = acp.armor.skill + acp.shield.skill;
    const result = {
      acp: {
        total: totalACP,
        attack: {
          total: attackACPPenalty,
          sources: attackACPPenaltySources,
        },
        skill: totalSkillACP,
        ...acp,
      },
      maxDex: {
        ...maxDex,
        total: null,
      },
    };

    if (Number.isFinite(maxDex.armor.value) || Number.isFinite(maxDex.shield.value))
      result.maxDex.total = Math.min(maxDex.armor.value, maxDex.shield.value);

    return result;
  }

  /**
   * @internal
   * @category Internal
   * @param {pf1.documents.ItemPF[]} items - Item documents to clean links to.
   * @returns {Promise<Document[]>} - Updated documents
   */
  async _cleanItemLinksTo(items) {
    const updates = [];
    // Clean up references to this item
    for (const deleted of items) {
      const uuid = foundry.utils.buildRelativeUuid(deleted, this);
      for (const item of this.items) {
        const updateData = await item.removeItemLink(uuid, { commit: false });
        if (updateData) {
          updateData._id = item.id;
          updates.push(updateData);
        }
      }
    }

    if (updates.length) {
      return this.updateEmbeddedDocuments("Item", updates);
    }
  }

  /**
   * Synchronize actor and token vision
   *
   * @internal
   * @category Internal
   * @param {boolean} initializeVision - Initialize vision
   * @param {boolean} refreshLighting - Refresh lightning
   */
  _updateVision(initializeVision = false, refreshLighting = false) {
    if (!this.testUserPermission(game.user, "OBSERVER")) return;

    const visionUpdate = {
      refreshLighting: true,
      refreshVision: true,
    };

    const scene = game.scenes.viewed;
    if (!scene) return;

    /** @type {pf1.documents.TokenDocumentPF[]} */
    let tokens = this.getDependentTokens({ scenes: [scene] }).filter((t) => t.sight.enabled);
    const needSelection = game.settings.get(PF1CONST.SYSTEM_ID, "lowLightVisionMode");
    if (needSelection) tokens = tokens.filter((t) => t.object?.controlled ?? false);

    // Skip refresh if no tokens with vision present on scene
    if (tokens.length === 0) return;

    // Ensure vision immediately updates
    if (initializeVision) {
      for (const token of tokens) {
        token._syncSenses();

        // The following ensures darkvision and similar change takes effect immediately instead of after token update (e.g. move)
        token.object.initializeVisionSource();
      }
      visionUpdate.initializeVision = true;

      // Re-init light sources in case LLV was toggled
      pf1.canvas.lowLightVision.debouncedLightSourceReInit();
    }

    // Ensure LLV functions correctly
    if (refreshLighting) {
      visionUpdate.initializeLighting = true;
    }

    canvas.perception.update(visionUpdate);
  }

  /**
   * Resize token sizes based on actor size.
   *
   * Ignores tokens with static size set.
   *
   * @todo Add option to update token size on all scenes.
   *
   * @internal
   * @throws {Error} - On invalid parameters
   * @returns {Promise<pf1.documents.TokenDocumentPF[] | null>} - Updated token documents, or null if no update was performed.
   */
  async _updateTokenSize() {
    const scene = canvas.scene;
    if (!scene) return null;

    const size = this.system.getTokenSize?.();
    if (!size) return null;

    // Get relevant tokens (filter out null-id/unpersisted dependent tokens returned by Foundry v14)
    const seenIds = new Set();
    const tokens = this.getDependentTokens({ scenes: [scene] }).filter((token) => {
      if (typeof token?.id !== "string" || token.id.length === 0) return false;
      if (token.parent && token.parent !== scene) return false;
      if (seenIds.has(token.id)) return false;
      const activeStaticSize = token.getFlag?.("pf1-next", "staticSize") ?? token.flags?.["pf1-next"]?.staticSize;
      const staticSize = activeStaticSize ?? token.flags?.pf1?.staticSize ?? false;
      if (staticSize) return false;
      seenIds.add(token.id);
      return true;
    });
    if (!tokens.length) return null;

    const { scaleX, scaleY } = this.prototypeToken?.texture ?? {};

    const updates = tokens.map((t) => ({
      _id: t.id,
      width: size.w,
      height: size.h,
      texture: {
        scaleX: size.scale * (scaleX || 1),
        scaleY: size.scale * (scaleY || 1),
      },
    }));
    if (!updates.length) return null;

    return TokenDocument.implementation.updateDocuments(updates, { parent: scene });
  }

  /* ----- !!! DEPRECATIONS !!! ----- */

  /**
   * All items this actor is holding in containers.
   *
   * @deprecated - In favor of `items.filter(i => i.inContainer)`.
   * @internal
   * @category Deprecated
   * @type {pf1.documents.ItemPF<pf1.models.item.ContainerModel>[]}
   */
  get containerItems() {
    foundry.utils.logCompatibilityWarning(
      "Actor#containerItems is deprecated in favor of actor.items.filter(i => i.inContainer)",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    return this.items.filter((i) => i.inContainer);
  }

  /**
   * Helper function for actor energy resistance and damage reduction feedback.
   *
   * @deprecated - Use {@link pf1.utils.internal.parseResistances} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @param {"dr" | "eres"} resistanceType Value to check resistances for.
   * @returns {Record<string,string>} Entry to label mapping of resistances or reductions.
   */
  parseResistances(resistanceType) {
    foundry.utils.logCompatibilityWarning(
      "ActorPF#parseResistances() is deprecated in favor of pf1.utils.internal.parseResistances()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    const res = this.system.traits?.[resistanceType];
    const parsed = pf1.utils.internal.parseResistances(res, resistanceType);

    const result = {};
    let counter = 0;
    for (const entry of parsed) {
      result[String(++counter)] = entry;
    }

    return result;
  }

  /**
   * Parse resistance entry
   *
   * Primarily called from {@link parseResistances}
   *
   * @deprecated - In favor of {@link pf1.utils.internal.parseResistances()}. Will be removed with PF1 v13.
   * @internal
   * @category Deprecated
   * @param {object | string} entry
   * @param {"dr" | "er"} [resistanceType]
   * @returns {ParsedResistanceEntry}
   */
  _parseResistanceEntry(entry, resistanceType = "dr") {
    foundry.utils.logCompatibilityWarning(
      "ActorPF#_parseResistanceEntry() is deprecated in favor of pf1.utils.internal.parseResistances()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    const [result] = pf1.utils.internal.parseResistances([entry], resistanceType);
    return result;
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.TrapModel#getPerceptionModifier()} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.actor.TrapModel["getPerceptionModifier"]>}
   */
  getPerceptionModifier() {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#getPerceptionModifier() is deprecated in favor of TrapModel#getPerceptionModifier()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.getPerceptionModifier();
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.TrapModel#rollPerception()} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @param options
   * @returns {ReturnType<pf1.models.actor.TrapModel["rollPerception"]>}
   */
  async rollPerception(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ActorTrapPF#rollPerception() is deprecated in favor of TrapModel#rollPerception()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.rollPerception(options);
  }

  /**
   * @deprecated - Use {@link pf1.models.actor.HauntModel#auraStrength} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @returns {ReturnType<pf1.models.actor.HauntModel["auraStrength"]>}
   */
  get auraStrength() {
    foundry.utils.logCompatibilityWarning(
      "ActorHauntPF#auraStrength is deprecated in favor of HauntModel#auraStrength",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.auraStrength || 0;
  }

  /**
   * Amount of experience required to gain next level at specific character level.
   *
   * @example
   * ```js
   * getLevelExp(1); // -> 3000, the XP needed for level 2
   * ```
   *
   * @deprecated - Use `actor.system.getLevelExp()`  instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @param {number} level - Desired level to level-up.
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @throws {Error} - If invalid level is provided.
   * @returns {number} - The XP required for next level.
   */
  getLevelExp(level, options) {
    foundry.utils.logCompatibilityWarning(
      "ActorCharacterPF#getLevelExp() is deprecated in favor of actor.system.getLevelExp()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );
    return this.system.getLevelExp(level, options);
  }

  /**
   * Calculate current carry capacity limits.
   *
   * @deprecated - Use `actor.system.getCarryCapacity()` instead.
   * @category Deprecated
   * @returns {{light:number,medium:number,heavy:number}} - Capacity info
   */
  getCarryCapacity() {
    return this.system.getCarryCapacity?.();
  }

  /**
   * Return increased amount of spell slots by ability score modifier.
   *
   * @example
   * ```js
   * pf1.documents.ActorPF.getSpellSlotIncrease(2, 1); // => 1
   * pf1.documents.ActorPF.getSpellSlotIncrease(6, 1); // => 2
   * pf1.documents.ActorPF.getSpellSlotIncrease(6, 7); // => 0
   * ```
   *
   * @deprecated - Use {@link pf1.models.item.SpellcastingModel.getAbilitySlotMod()} instead. Will be removed with PF1 v13.
   * @category Deprecated
   * @param {number} mod - The associated ability modifier.
   * @param {number} level - Spell level.
   * @returns {number} Amount of spell levels to increase.
   */
  static getSpellSlotIncrease(mod, level) {
    foundry.utils.logCompatibilityWarning(
      "ActorPF.getSpellSlotIncrease() is deprecated in favor of pf1.models.item.SpellcastingModel.getAbilitySlotMod()",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    return pf1.models.item.SpellcastingModel.getAbilitySlotMod(mod, level);
  }

  /**
   * Enable and configure a new spellcasting profile.
   *
   * @example
   * Create spellbook for inquisitor
   * ```js
   * actor.createSpellbook({
   *   name: "Inquisitor",
   *   type: "spontaneous",
   *   scale: "med",
   *   ability: "wis",
   *   spells: "divine",
   *   class: "inquisitor",
   *   cantrips: true,
   *   domain: 0
   * });
   * ```
   *
   * @deprecated  - Use {@link pf1.models.item.SpellcastingModel.fromClassData()} instead.
   * @category Deprecated
   * @param {object} [casting] - Book casting configuration
   * @param {keyof typeof pf1.config.spellcasting.type} [casting.type="prepared"] - Spellbook type
   * @param {"high" | "med" | "low"} [casting.progression="high"] - Casting progression type
   * @param {string} [casting.ability="int"] - Spellcasting ability score ID
   * @param {keyof typeof pf1.config.spellcasting.kind} [casting.spells="arcane"] - Spell/spellcasting type
   * @param {string} [casting.class="_hd"] - Class tag
   * @param {boolean} [casting.cantrips=true] - Has cantrips?
   * @param {number} [casting.domain=1] - Domain/School slots
   * @param {number} [casting.offset] - Level offset
   * @param {object} [options] - Additional options
   * @param {boolean} [options.commit=true] - Commit modifications. If false, update data is returned instead of committing.
   * @returns {Promise<object | void>} - Promise to updated document, or item data if `commit` is set to false
   */
  createSpellbook(casting = {}, { commit = true } = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#createSpellbook() is deprecated in favor of pf1.models.item.SpellcastingModel.fromClassData()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    const profiles = this.itemTypes.spellcasting;
    const existingIds = new Set(profiles.map((i) => i.system.identifier));

    const itemData = pf1.models.item.SpellcastingModel.fromClassData({ system: { ...casting } }, existingIds);

    const profile = itemData.system.class
      ? profiles.find((book) => book.system.class === itemData.system.class)
      : null;

    if (profile) return;

    if (commit) return Item.create(itemData, { parent: this });
    else return itemData;
  }

  /**
   * Retrieve information about a skill.
   *
   * @example
   * ```js
   * actor.getSkillInfo("perception"); // Perception skill info
   * actor.getSkillInfo("craft.alchemy"); // Craft (Alchemy) subskill info
   * ```
   *
   * @remarks
   * - Calls {@link pf1.models.item.SkillModel["getInfo"]}
   *
   * @param {string} identifier - Full skill identifier
   * @returns {ReturnType<pf1.models.item.SkillModel["getInfo"]> | null} - Skill information or null if the skill was not found
   */
  getSkillInfo(identifier) {
    if (!identifier) return null;
    return this._getSkill(identifier)?.system ?? null;
  }

  /**
   * Retrieve skill item for given skill ID
   *
   * @internal
   * @param {string} skillId
   * @returns {pf1.documents.ItemPF<pf1.models.item.SkillModel> | null}
   */
  _getSkill(skillId) {
    if (!skillId) throw new Error("No skill ID given");

    let skill = this.skills.get(skillId);

    // Backwards compatibility
    // Only after normal search in case the old ID was used for new skill
    if (!skill) {
      skillId = pf1.utils.compat.getSkillId(skillId);
      skill = this.skills.get(skillId);
    }

    // If still no skill matches, check consolidated skill equivalency
    if (!skill && game.settings.get(PF1CONST.SYSTEM_ID, "skills").consolidated) {
      const [mainId] = skillId.split(".", 1);

      for (const [sklId, coreSkills] of Object.entries(pf1.config.consolidatedSkillConversion)) {
        if (coreSkills.includes(skillId) || coreSkills.includes(mainId)) {
          skill = this.skills.get(sklId);
          break;
        }
      }
    }

    return skill ?? null;
  }

  /**
   * @deprecated - Use {@link resetSpellcasting()} instead.
   * @param root0
   * @param root0.commit
   */
  async resetSpellbookUsage({ commit = true } = {}) {
    foundry.utils.logCompatibilityWarning("ActorPF#resetSpellbookUsage() is deprecated in favor of ActorPF#resetSpellcasting()", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.resetSpellcasting({ commit });
  }

  /**
   * Restore spellcasting slots and spellpoints.
   *
   * @category Deprecated
   * @param {object} [options] Additional options
   * @param {boolean} [options.commit=true] If false, return update data object instead of directly updating the actor.
   * @returns {Promise<Array<pf1.documents.ItemPF> | object | void>} - Result of update or the update data, void if there was nothing to update.
   */
  async resetSpellcasting({ commit = true } = {}) {
    if (this.itemTypes.spellcasting.length === 0) return;

    const updates = [];

    const operation = {
      action: "update",
      documentName: "Item",
      parent: this,
      updates,
    };

    for (const profile of this.itemTypes.spellcasting) {
      const updateData = await profile.system.resetUsage({ commit: false });
      updateData._id = profile.id;
      updates.push(updateData);
    }

    if (commit) return foundry.documents.modifyBatch([operation]);
    return operation;
  }
}
