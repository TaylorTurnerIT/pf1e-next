/**
 * Tier 2 real Headless-Node Foundry VTT v14 evaluator.
 *
 * Boots real Headless-Node Foundry (`tools/foundry-headless/boot.mjs`) ONCE,
 * silences deprecation spam (`CONFIG.compatibility.mode = CONST.COMPATIBILITY_MODES.SILENT`),
 * creates REAL `ActorPF` documents in a SINGLE `Actor.create({ name, type, system, items })`
 * call, reads real prepared `actor.system` values, and deletes the actor cleanly.
 */

import { bootHeadlessFoundry } from "../foundry-headless/boot.mjs";
import { CLASSIFICATION } from "./shrinker.mjs";

const CLASS_KEY_TO_NAME = Object.freeze({
  "class:alchemist": "Alchemist",
  "class:barbarian": "Barbarian",
  "class:bard": "Bard",
  "class:brawler": "Brawler",
  "class:cleric": "Cleric",
  "class:druid": "Druid",
  "class:fighter": "Fighter",
  "class:gunslinger": "Gunslinger",
  "class:inquisitor": "Inquisitor",
  "class:magus": "Magus",
  "class:monk": "Monk",
  "class:unchained_monk": "Monk (Unchained)",
  "class:unchained_barbarian": "Barbarian (Unchained)",
  "class:oracle": "Oracle",
  "class:paladin": "Paladin",
  "class:ranger": "Ranger",
  "class:rogue": "Rogue",
  "class:slayer": "Slayer",
  "class:sorcerer": "Sorcerer",
  "class:summoner": "Summoner",
  "class:swashbuckler": "Swashbuckler",
  "class:vigilante": "Vigilante",
  "class:warpriest": "Warpriest",
  "class:wizard": "Wizard",
});

const WIRE_SIZE_TO_FOUNDRY = Object.freeze({
  Fine: "fine",
  Diminutive: "dim",
  Tiny: "tiny",
  Small: "sm",
  Medium: "med",
  Large: "lg",
  Huge: "huge",
  Gargantuan: "grg",
  Colossal: "col",
});

const WIRE_ABILITY_KIND_TO_PF1 = Object.freeze({
  spell_arcane: "spell",
  spell_divine: "spell",
  spell_psychic: "spell",
  sp: "sp",
  su: "su",
  ex: "ex",
  na: "natural",
});

const WIRE_BONUS_TO_PF1_CHANGE = Object.freeze({
  enhancement: "enh",
  naturalarmorenhancement: "enh",
  resistance: "resist",
  deflection: "deflection",
  natural: "untyped",
  naturalarmor: "untyped",
  dodge: "dodge",
  // Real Foundry ActorPF uses `{ target: "aac", type: "base" }` for physical armor and Mage Armor
  // (`packs/buffs/spells/mage-armor.IlO0CNpAIKZtNYu8.yaml:14-15`), which is non-stacking in `config.mjs`.
  armor: "base",
  shield: "untyped",
  morale: "morale",
  luck: "luck",
  trait: "trait",
  untyped: "untyped",
  inherent: "inherent",
});

/**
 * Resolve wire `(target, bonusType)` into authentic PF1e Foundry Change `(target, type)`.
 *
 * @param {string} wireTarget - Wire target name.
 * @param {string} wireBonusType - Wire bonus type.
 * @returns {{ target: string, type: string } | null} Change target/type pair or null.
 */
function resolvePf1ChangeTargetAndType(wireTarget, wireBonusType) {
  const bTypeLow = String(wireBonusType ?? "").toLowerCase();
  const chType = WIRE_BONUS_TO_PF1_CHANGE[bTypeLow];
  if (!chType) return null;
  let target = WIRE_TARGET_TO_PF1[wireTarget];
  if (wireTarget === "ac") {
    switch (bTypeLow) {
      case "natural":
      case "naturalarmorenhancement":
        target = "nac";
        break;
      case "armor":
        target = "aac";
        break;
      case "shield":
        target = "sac";
        break;
    }
  }
  return target ? { target, type: chType } : null;
}

const WIRE_TARGET_TO_PF1 = Object.freeze({
  ac: "ac",
  fort: "fort",
  ref: "ref",
  will: "will",
  "all-saves": "allSavingThrows",
  str: "str",
  dex: "dex",
  con: "con",
  int: "int",
  wis: "wis",
  cha: "cha",
});

/**
 * Create a reusable Headless Foundry VTT v14 evaluator handle with cached
 * compendium class templates and throughput counters.
 *
 * @param {object} [options] - Boot options forwarded to `bootHeadlessFoundry`.
 * @returns {Promise<object>} Evaluator handle `{ runtime, evaluateCase, getStats }`.
 */
export async function createFoundryEvaluator(options = {}) {
  const origLog = console.log;
  const origWarn = console.warn;
  const quietBoot = options.quietBoot !== false;
  // Silence Foundry template/index compile logs AND the noisy `.tag` deprecation warning
  // across the entire fuzz session while preserving real errors.
  if (quietBoot) {
    console.log = (...items) => {
      const first = String(items[0] ?? "");
      if (
        first.startsWith("Foundry VTT | Retrieved and compiled template")
        || first.startsWith("Foundry VTT | Constructed index of")
        || first.startsWith("PF1 | ")
      ) {
        return;
      }
      origLog(...items);
    };
    console.warn = (...items) => {
      const first = String(items[0] ?? "");
      if (first === "use .fullIdentifier instead of .tag") return;
      origWarn(...items);
    };
  }

  let runtime;
  try {
    runtime = await bootHeadlessFoundry(options);
  }
  catch (err) {
    if (quietBoot) {
      console.log = origLog;
      console.warn = origWarn;
    }
    throw err;
  }
  const { Actor, CONFIG, CONST, foundry, game, pf1eNext } = globalThis;

  // Prevent headless `CampaignSetup` UI popup (triggered on `ready` in fresh worlds)
  // from attempting real DOM template rendering while async fuzz campaigns run.
  const csCls = globalThis.pf1?.applications?.settings?.CampaignSetup;
  if (csCls) {
    csCls.open = async () => null;
    if (csCls.prototype) {
      csCls.prototype._renderHTML = async () => ({});
      csCls.prototype._replaceHTML = () => {};
      csCls.prototype._onRender = async () => {};
      csCls.prototype._attachFrameListeners = () => {};
      csCls.prototype._insertElement = () => {};
      csCls.prototype._updateFrame = () => {};
      csCls.prototype._updatePosition = (pos) => pos;
      csCls.prototype.setPosition = (pos) => pos;
      csCls.prototype.bringToFront = () => {};
    }
  }
  const appV2Proto = foundry?.applications?.api?.ApplicationV2?.prototype;
  if (appV2Proto && !appV2Proto.__pf1HeadlessPatched) {
    if (typeof appV2Proto.bringToFront === "function") {
      const origBringToFront = appV2Proto.bringToFront;
      appV2Proto.bringToFront = function headlessBringToFront(...args) {
        if (!this?.element?.ownerDocument) return;
        return origBringToFront.apply(this, args);
      };
    }
    if (typeof appV2Proto._updatePosition === "function") {
      const origUpdatePosition = appV2Proto._updatePosition;
      appV2Proto._updatePosition = function headlessUpdatePosition(pos) {
        if (!this?.element?.parentElement) return pos;
        return origUpdatePosition.call(this, pos);
      };
    }
    if (typeof appV2Proto._attachFrameListeners === "function") {
      const origAttachFrame = appV2Proto._attachFrameListeners;
      appV2Proto._attachFrameListeners = function headlessAttachFrameListeners(...args) {
        if (!this?.element?.ownerDocument) return;
        return origAttachFrame.apply(this, args);
      };
    }
    if (typeof appV2Proto._insertElement === "function") {
      const origInsertElement = appV2Proto._insertElement;
      appV2Proto._insertElement = function headlessInsertElement(...args) {
        if (!this?.element?.ownerDocument) return;
        return origInsertElement.apply(this, args);
      };
    }
    appV2Proto.__pf1HeadlessPatched = true;
  }

  // Silence Foundry deprecation warnings during high-throughput fuzzing.
  if (CONFIG?.compatibility && CONST?.COMPATIBILITY_MODES?.SILENT !== undefined) {
    CONFIG.compatibility.mode = CONST.COMPATIBILITY_MODES.SILENT;
  }
  // Ensure `game.time.worldTime` is a finite number in headless mode so `actor.setCondition()`
  // ActiveEffectPF creation passes Foundry v14 `start.time` schema validation.
  if (game?.time && typeof game.time.worldTime !== "number") {
    try {
      Object.defineProperty(game.time, "worldTime", { value: 0, writable: true, configurable: true });
    }
    catch {
      // Ignore if non-configurable
    }
  }

  // Pre-load and cache class document objects from the real `pf1-next.classes` compendium.
  const classesPack = game.packs.get("pf1-next.classes");
  if (!classesPack) {
    throw new Error("Compiled compendium pf1-next.classes missing in headless Foundry!");
  }
  const classIndex = await classesPack.getIndex({ fields: ["name", "system.tag"] });
  const classDocCache = new Map();

  const loadClassItem = async (classKey, level) => {
    let baseObj = classDocCache.get(classKey);
    if (!baseObj) {
      const wantName = CLASS_KEY_TO_NAME[classKey] ?? classKey.replace(/^class:/, "");
      const entry = classIndex.find((e) => e.name.toLowerCase() === wantName.toLowerCase())
        ?? classIndex.find((e) => String(e.system?.tag ?? "").toLowerCase() === wantName.toLowerCase());
      if (!entry) return null;
      const doc = await classesPack.getDocument(entry._id);
      baseObj = doc.toObject();
      delete baseObj._id;
      classDocCache.set(classKey, baseObj);
    }
    const cloned = foundry.utils.deepClone(baseObj);
    cloned.system.level = level;
    return cloned;
  };

  let actorsCreated = 0;
  let totalEvalMs = 0;

  /**
   * Evaluate a `derived_sheet` case inside real Headless Foundry `ActorPF`.
   *
   * @param {object} record - Oracle record.
   * @returns {Promise<object>} Evaluation result.
   */
  const evalDerivedSheetInFoundry = async (record) => {
    const inp = record.input;
    const exp = record.expected;
    const t0 = performance.now();
    const embeddedItems = [];
    const missingClasses = [];
    const negativeClasses = Object.entries(inp.classLevels ?? {}).filter(([, lv]) => Number(lv) <= 0);
    if (negativeClasses.length > 0) {
      return {
        status: CLASSIFICATION.UNIMPLEMENTED_GAP,
        mismatches: [],
        gaps: [{
          kind: "oracle_invalid_class_level",
          detail: `Oracle emitted non-positive class level(s): ${JSON.stringify(inp.classLevels)}.`,
        }],
        hydrationGaps: [],
      };
    }

    for (const [clsKey, clsLvl] of Object.entries(inp.classLevels ?? {})) {
      const doc = await loadClassItem(clsKey, Number(clsLvl));
      if (doc) {
        embeddedItems.push(doc);
      }
      else {
        missingClasses.push(clsKey);
      }
    }
    if (missingClasses.length > 0) {
      return {
        status: CLASSIFICATION.HYDRATION_GAP,
        mismatches: [],
        gaps: [],
        hydrationGaps: missingClasses.map((c) => ({ kind: "missing_class", name: c })),
      };
    }

    let chIdx = 1;
    const nextCid = () => `fz${String(chIdx++).padStart(6, "0")}`;

    // Always instantiate ALL magical gear, class features, bonuses, and buffs on the real ActorPF
    // so token-scoped AMF (`_preparePf1eNext({ spatialState: { inAntimagicField: true } })`) is tested
    // honestly instead of pre-deleting magical items before Actor.create!
    for (const [ab, val] of Object.entries(inp.gearAbilityBonuses ?? {})) {
      const n = Number(val);
      if (!n) continue;
      const cid = nextCid();
      embeddedItems.push({
        name: `Gear +${n} ${ab.toUpperCase()}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(n), target: ab, type: "enh" } },
        },
      });
    }

    for (const [ab, val] of Object.entries(inp.inherentBonuses ?? {})) {
      const n = Number(val);
      if (n === 0 || !Number.isFinite(n)) continue;
      const cid = nextCid();
      embeddedItems.push({
        name: `Inherent +${n} ${ab.toUpperCase()}`,
        type: "feat",
        flags: { "pf1-next": { amfExempt: true } },
        system: {
          subType: "misc",
          changes: { [cid]: { _id: cid, formula: String(n), target: ab, type: "inherent" } },
        },
      });
    }

    if (exp.cloakResistance > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Cloak of Resistance +${exp.cloakResistance}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(exp.cloakResistance), target: "allSavingThrows", type: "resist" } },
        },
      });
    }
    if (exp.ringDeflection > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Ring of Protection +${exp.ringDeflection}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(exp.ringDeflection), target: "ac", type: "deflection" } },
        },
      });
    }
    if (exp.amuletNaturalArmor > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: `Amulet of Natural Armor +${exp.amuletNaturalArmor}`,
        type: "equipment",
        system: {
          subType: "wondrous",
          equipped: true,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(exp.amuletNaturalArmor), target: "nac", type: "enh" } },
        },
      });
    }

    const paladinLvl = Number(inp.classLevels?.["class:paladin"] ?? 0);
    if (paladinLvl >= 2) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Divine Grace (Su)",
        type: "feat",
        system: {
          subType: "classFeat",
          abilityType: "su",
          changes: { [cid]: { _id: cid, formula: "max(0, @abilities.cha.mod)", target: "allSavingThrows", type: "untyped" } },
        },
      });
    }
    if (exp.indomitableFaith > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Indomitable Faith",
        type: "feat",
        system: {
          subType: "trait",
          changes: { [cid]: { _id: cid, formula: "1", target: "will", type: "trait" } },
        },
      });
    }
    if (exp.luckSaves > 0) {
      const cid = nextCid();
      embeddedItems.push({
        name: "Sacred Tattoo",
        type: "feat",
        system: {
          subType: "racial",
          changes: { [cid]: { _id: cid, formula: String(exp.luckSaves), target: "allSavingThrows", type: "luck" } },
        },
      });
    }

    if (inp.armorBonus > 0) {
      const armorDef = {
        name: `Armor +${inp.armorBonus}`,
        type: "equipment",
        system: {
          subType: "armor",
          equipped: true,
          carried: true,
          armor: {
            value: inp.armorBonus,
            dex: inp.armorMaxDex,
          },
        },
      };
      embeddedItems.push(armorDef);
    }
    if (inp.shieldBonus > 0) {
      embeddedItems.push({
        name: `Shield +${inp.shieldBonus}`,
        type: "equipment",
        system: {
          subType: "shield",
          equipped: true,
          carried: true,
          armor: { value: inp.shieldBonus },
        },
      });
    }

    // Active bonuses (with authentic PF1e abilityType so real ActorPF AMF filters Su/Sp/spell!)
    for (const b of inp.bonuses ?? []) {
      const resolved = resolvePf1ChangeTargetAndType(b.target, b.bonusType);
      if (!resolved) continue;
      const abSrc = typeof b.abilitySource === "string" ? b.abilitySource.trim().toLowerCase() : "";
      let formula = String(b.value);
      if (["str", "dex", "con", "int", "wis", "cha"].includes(abSrc)) {
        const abScore = Number(exp.finalAbilities?.[abSrc]);
        const rawMod = Number.isFinite(abScore) ? Math.floor((abScore - 10) / 2) : null;
        const valNum = Number(b.value);
        if (rawMod !== null && valNum === Math.max(1, rawMod)) {
          formula = `max(1, @abilities.${abSrc}.mod)`;
        }
        else if (rawMod !== null && valNum === rawMod) {
          formula = `@abilities.${abSrc}.mod`;
        }
        else if (rawMod !== null && valNum === Math.max(0, rawMod)) {
          formula = `max(0, @abilities.${abSrc}.mod)`;
        }
      }
      const cid = nextCid();
      const mappedAbilityType = WIRE_ABILITY_KIND_TO_PF1[b.abilityKind] ?? "none";
      embeddedItems.push({
        name: b.source,
        type: "feat",
        flags: { "pf1-next": { abilityType: mappedAbilityType } },
        system: {
          subType: "misc",
          abilityType: mappedAbilityType,
          changes: { [cid]: { _id: cid, formula, target: resolved.target, type: resolved.type } },
        },
      });
    }

    const expectedBuffNames = new Set();
    for (const buff of inp.activeBuffs ?? []) {
      expectedBuffNames.add(buff.name);
      // Map `Barkskin (Su)` and `naturalArmorEnhancement` directly to `{ target: "nac", type: "enh" }`
      // so it non-stacks authentically with `Amulet of Natural Armor` in real `ActorPF`.
      const isBarkskinEnh = (
        buff.target === "ac"
        && String(buff.bonusType).toLowerCase() === "enhancement"
        && String(buff.name ?? "").toLowerCase().includes("barkskin")
      );
      const resolved = isBarkskinEnh
        ? { target: "nac", type: "enh" }
        : resolvePf1ChangeTargetAndType(buff.target, buff.bonusType);
      if (!resolved) continue;
      const cid = nextCid();
      const mappedAbilityType = WIRE_ABILITY_KIND_TO_PF1[buff.abilityKind] ?? "spell";
      embeddedItems.push({
        name: buff.name,
        type: "buff",
        flags: { "pf1-next": { abilityType: mappedAbilityType }, pf1Fuzz: { isDerivedBuff: true } },
        system: {
          active: true,
          abilityType: mappedAbilityType,
          changes: { [cid]: { _id: cid, formula: String(buff.value), target: resolved.target, type: resolved.type } },
        },
      });
    }

    const abilities = {};
    for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
      abilities[ab] = { value: exp.preGearAbilities[ab] };
    }

    let actor = null;
    const prevFractionalSetting = Boolean(game.settings.get("pf1-next", "useFractionalBaseBonuses"));
    const wantFractional = Boolean(inp.useFractionalBonuses);
    const changedFractional = wantFractional !== prevFractionalSetting;
    try {
      if (changedFractional) {
        await game.settings.set("pf1-next", "useFractionalBaseBonuses", wantFractional);
      }
      // Single Actor.create() call with all embedded items for peak throughput!
      actor = await Actor.create({
        name: inp.name,
        type: "character",
        system: {
          abilities,
          traits: { size: WIRE_SIZE_TO_FOUNDRY[inp.size] ?? "med" },
        },
        items: embeddedItems,
      });
      actorsCreated += 1;

      // Apply REAL token-scoped Antimagic Field on the live Foundry ActorPF!
      if (inp.inAmf) {
        actor._preparePf1eNext({ spatialState: { inAntimagicField: true, activeRules: [] } });
      }

      const mismatches = [];
      const gaps = [];

      if (inp.inAmf) {
        if (!actor.pf1eNext?.inAntimagicField) {
          mismatches.push({
            field: "inAntimagicField",
            expected: true,
            actual: Boolean(actor.pf1eNext?.inAntimagicField),
            triggeringRuleOrItem: "foundry_amf_state",
            detail: "ActorPF failed to activate token-scoped inAntimagicField state.",
          });
        }
        const suppressedList = actor.pf1eNext?.diagnostics?.suppressedAntimagic ?? [];
        const buffItemIds = new Set(
          actor.items.filter((it) => it.flags?.pf1Fuzz?.isDerivedBuff === true).map((it) => it.id),
        );
        const actualSuppressedBuffs = suppressedList.filter((d) => buffItemIds.has(d.itemId)).length;
        if (actualSuppressedBuffs !== exp.amfSuppressedCount) {
          mismatches.push({
            field: "amfSuppressedCount",
            expected: exp.amfSuppressedCount,
            actual: actualSuppressedBuffs,
            triggeringRuleOrItem: "foundry_amf_buff_suppression",
            detail: `ActorPF suppressed ${actualSuppressedBuffs} buffs in AMF, oracle expected ${exp.amfSuppressedCount}.`,
          });
        }
      }

      for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
        const actual = Number(actor.system.abilities?.[ab]?.total ?? 0);
        if (actual !== exp.finalAbilities[ab]) {
          mismatches.push({
            field: `finalAbilities.${ab}`,
            expected: exp.finalAbilities[ab],
            actual,
            triggeringRuleOrItem: inp.inAmf ? `foundry_amf_${ab}` : `foundry_ability_${ab}`,
            detail: `ActorPF ${ab} total mismatch (expected ${exp.finalAbilities[ab]}, got ${actual}).`,
          });
        }
      }

      const actualBab = Number(actor.system.attributes?.bab?.total ?? 0);
      if (actualBab !== exp.bab) {
        mismatches.push({
          field: "bab",
          expected: exp.bab,
          actual: actualBab,
          triggeringRuleOrItem: Object.keys(inp.classLevels).join("+"),
          detail: `ActorPF BAB mismatch (expected ${exp.bab}, got ${actualBab}, fractional=${wantFractional}).`,
        });
      }
      const snapshotBaseSaves = actor.pf1eNext?.stage1?._inputSnapshot?.baseSaves ?? {};
      for (const sv of ["fort", "ref", "will"]) {
        const actualBase = snapshotBaseSaves[sv] === undefined
          ? Number(actor.system.attributes?.savingThrows?.[sv]?.base ?? 0)
          : Number(snapshotBaseSaves[sv]);
        if (actualBase !== exp.baseSaves[sv]) {
          mismatches.push({
            field: `baseSaves.${sv}`,
            expected: exp.baseSaves[sv],
            actual: actualBase,
            triggeringRuleOrItem: Object.keys(inp.classLevels).join("+"),
            detail: `ActorPF base ${sv} mismatch (expected ${exp.baseSaves[sv]}, got ${actualBase}, fractional=${wantFractional}).`,
          });
        }
        const actualTotal = Number(actor.system.attributes?.savingThrows?.[sv]?.total ?? 0);
        if (actualTotal !== exp.totalSaves[sv]) {
          mismatches.push({
            field: `totalSaves.${sv}`,
            expected: exp.totalSaves[sv],
            actual: actualTotal,
            triggeringRuleOrItem: `foundry_save_${sv}`,
            detail: `ActorPF total ${sv} mismatch (expected ${exp.totalSaves[sv]}, got ${actualTotal}, fractional=${wantFractional}).`,
          });
        }
      }

      const actualAc = Number(actor.system.attributes?.ac?.normal?.total ?? 0);
      if (actualAc !== exp.ac) {
        mismatches.push({
          field: "ac",
          expected: exp.ac,
          actual: actualAc,
          triggeringRuleOrItem: "foundry_ac_normal",
          detail: `ActorPF normal AC mismatch (expected ${exp.ac}, got ${actualAc}).`,
        });
      }
      const actualTouch = Number(actor.system.attributes?.ac?.touch?.total ?? 0);
      if (actualTouch !== exp.touchAc) {
        mismatches.push({
          field: "touchAc",
          expected: exp.touchAc,
          actual: actualTouch,
          triggeringRuleOrItem: "foundry_ac_touch",
          detail: `ActorPF touch AC mismatch (expected ${exp.touchAc}, got ${actualTouch}).`,
        });
      }
      const actualFf = Number(actor.system.attributes?.ac?.flatFooted?.total ?? 0);
      if (actualFf !== exp.flatFootedAc) {
        mismatches.push({
          field: "flatFootedAc",
          expected: exp.flatFootedAc,
          actual: actualFf,
          triggeringRuleOrItem: "foundry_ac_flat_footed",
          detail: `ActorPF flat-footed AC mismatch (expected ${exp.flatFootedAc}, got ${actualFf}).`,
        });
      }
      const actualCmb = Number(actor.system.attributes?.cmb?.total ?? 0);
      if (actualCmb !== exp.cmb) {
        mismatches.push({
          field: "cmb",
          expected: exp.cmb,
          actual: actualCmb,
          triggeringRuleOrItem: `foundry_cmb_${inp.size}`,
          detail: `ActorPF CMB mismatch (expected ${exp.cmb}, got ${actualCmb}, size=${inp.size}, cmbAbility=${actor.system.attributes?.cmbAbility}).`,
        });
      }
      const actualCmd = Number(actor.system.attributes?.cmd?.total ?? 0);
      if (actualCmd !== exp.cmd) {
        mismatches.push({
          field: "cmd",
          expected: exp.cmd,
          actual: actualCmd,
          triggeringRuleOrItem: "foundry_cmd",
          detail: `ActorPF CMD mismatch (expected ${exp.cmd}, got ${actualCmd}).`,
        });
      }

      if (mismatches.length > 0) {
        return { status: CLASSIFICATION.REAL_DIVERGENCE, mismatches, gaps, hydrationGaps: [] };
      }
      if (gaps.length > 0) {
        return { status: CLASSIFICATION.UNIMPLEMENTED_GAP, mismatches: [], gaps, hydrationGaps: [] };
      }
      return { status: CLASSIFICATION.MATCH, mismatches: [], gaps: [], hydrationGaps: [] };
    }
    finally {
      if (actor) await actor.delete();
      if (changedFractional) {
        await game.settings.set("pf1-next", "useFractionalBaseBonuses", prevFractionalSetting);
      }
      totalEvalMs += performance.now() - t0;
    }
  };

  /**
   * Evaluate a `stateful_mutation` case by creating a real `ActorPF`, applying
   * real HP/nonlethal/item/buff updates, checking prepared values, and deleting cleanly.
   *
   * @param {object} record - Stateful mutation oracle record.
   * @returns {Promise<object>} Evaluation result.
   */
  const evalStatefulInFoundry = async (record) => {
    const inp = record.input;
    const exp = record.expected.finalState;
    const t0 = performance.now();

    const makeItemDoc = (it, cid, equipped = true) => {
      const resolved = resolvePf1ChangeTargetAndType(it.target, it.bonusType);
      if (!resolved) return null;
      return {
        name: it.name,
        type: "equipment",
        flags: { pf1Fuzz: { itemId: it.id, slot: it.slot } },
        system: {
          subType: "wondrous",
          equipped,
          carried: true,
          changes: { [cid]: { _id: cid, formula: String(it.value), target: resolved.target, type: resolved.type } },
        },
      };
    };

    const makeBuffDoc = (b, cid, active = true) => {
      const resolved = resolvePf1ChangeTargetAndType(b.target, b.bonusType);
      if (!resolved) return null;
      const mappedAbilityType = WIRE_ABILITY_KIND_TO_PF1[b.abilityKind] ?? "spell";
      return {
        name: b.name,
        type: "buff",
        flags: { "pf1-next": { abilityType: mappedAbilityType }, pf1Fuzz: { buffId: b.id, abilityKind: b.abilityKind } },
        system: {
          active,
          abilityType: mappedAbilityType,
          changes: { [cid]: { _id: cid, formula: String(b.value), target: resolved.target, type: resolved.type } },
        },
      };
    };

    let chIdx = 1;
    const nextCid = () => `sf${String(chIdx++).padStart(6, "0")}`;

    // Start from authentic initial state: full HP (offset=0, nonlethal=0) + base armor/shield + initial items & buffs.
    const initialDocs = [];
    if (inp.armorBonus > 0) {
      initialDocs.push({
        name: "Base Armor",
        type: "equipment",
        system: { subType: "armor", equipped: true, carried: true, armor: { value: inp.armorBonus } },
      });
    }
    if (inp.shieldBonus > 0) {
      initialDocs.push({
        name: "Base Shield",
        type: "equipment",
        system: { subType: "shield", equipped: true, carried: true, armor: { value: inp.shieldBonus } },
      });
    }
    for (const it of inp.initialItems ?? []) {
      const doc = makeItemDoc(it, nextCid(), true);
      if (doc) initialDocs.push(doc);
    }
    for (const b of inp.initialBuffs ?? []) {
      const doc = makeBuffDoc(b, nextCid(), true);
      if (doc) initialDocs.push(doc);
    }

    let actor = null;
    try {
      actor = await Actor.create({
        name: `Stateful_${record.caseId}`,
        type: "character",
        system: {
          abilities: {
            str: { value: inp.baseAbilities.str },
            dex: { value: inp.baseAbilities.dex },
            con: { value: inp.baseAbilities.con },
            int: { value: inp.baseAbilities.int },
            wis: { value: inp.baseAbilities.wis },
            cha: { value: inp.baseAbilities.cha },
          },
          attributes: {
            hp: { offset: 0, nonlethal: 0 },
          },
        },
        items: initialDocs,
      });
      actorsCreated += 1;

      const sim = {
        maxHp: inp.maxHp,
        hitDice: Number.isFinite(Number(inp.hitDice)) ? Number(inp.hitDice) : 0,
        currentHp: inp.maxHp,
        nonlethal: 0,
        tempHp: 0,
        bleed: 0,
        inAmf: false,
        fearState: "none",
        fatigueState: "none",
        items: new Map((inp.initialItems ?? []).map((it) => [it.id, it])),
        buffs: new Map((inp.initialBuffs ?? []).map((b) => [b.id, b])),
      };
      const undoStack = [];

      const findItemDoc = (itemId) => actor.items.find((d) => d.flags?.pf1Fuzz?.itemId === itemId);
      const findBuffDoc = (buffId) => actor.items.find((d) => d.flags?.pf1Fuzz?.buffId === buffId);

      // Apply REAL token-scoped Antimagic Field on ActorPF instead of manually toggling equipped/active!
      const syncAmfSuppression = async (inAmf) => {
        actor._preparePf1eNext({ spatialState: { inAntimagicField: Boolean(inAmf), activeRules: [] } });
      };

      const syncConditionsAndHp = async () => {
        const wantConditions = new Set();
        if (sim.fearState !== "none") wantConditions.add(sim.fearState);
        if (sim.fatigueState !== "none") wantConditions.add(sim.fatigueState);
        const managedConds = ["shaken", "frightened", "panicked", "fatigued", "exhausted"];
        for (const cid of managedConds) {
          const active = actor.statuses?.has?.(cid) ?? false;
          const want = wantConditions.has(cid);
          if (active !== want && typeof actor.setCondition === "function") {
            await actor.setCondition(cid, want);
          }
        }
        await actor.update({
          "system.attributes.hp.offset": sim.currentHp - sim.maxHp,
          "system.attributes.hp.nonlethal": sim.nonlethal,
        });
        await syncAmfSuppression(sim.inAmf);
      };

      const applyHpState = async () => {
        await actor.update({
          "system.attributes.hp.offset": sim.currentHp - sim.maxHp,
          "system.attributes.hp.nonlethal": sim.nonlethal,
        });
        if (sim.inAmf) {
          await syncAmfSuppression(true);
        }
      };

      const getCurrentConMod = () => Number(actor.system.abilities?.con?.mod ?? Math.floor((inp.baseAbilities.con - 10) / 2));

      const syncConHpScaling = (prevConMod) => {
        if (inp.isUndead || sim.hitDice <= 0) return;
        const nextConMod = getCurrentConMod();
        const deltaMod = nextConMod - prevConMod;
        if (deltaMod !== 0) {
          const deltaHp = deltaMod * sim.hitDice;
          sim.maxHp = Math.max(sim.hitDice, sim.maxHp + deltaHp);
          sim.currentHp += deltaHp;
        }
      };

      const isCurrentlyDead = () => {
        if (inp.isUndead) return sim.currentHp <= 0;
        const conScore = Number(actor.system.abilities?.con?.total ?? inp.baseAbilities.con);
        return sim.currentHp <= -conScore;
      };

      const syncFullActorState = async (snap) => {
        sim.maxHp = snap.maxHp;
        sim.currentHp = snap.currentHp;
        sim.nonlethal = snap.nonlethal;
        sim.tempHp = snap.tempHp;
        sim.bleed = snap.bleed;
        sim.inAmf = snap.inAmf;
        sim.fearState = snap.fearState;
        sim.fatigueState = snap.fatigueState;
        sim.items = new Map(snap.items);
        sim.buffs = new Map(snap.buffs);

        const toDelete = [];
        for (const doc of actor.items) {
          const iid = doc.flags?.pf1Fuzz?.itemId;
          const bid = doc.flags?.pf1Fuzz?.buffId;
          if (iid && !sim.items.has(iid)) toDelete.push(doc.id);
          if (bid && !sim.buffs.has(bid)) toDelete.push(doc.id);
        }
        if (toDelete.length > 0) {
          await actor.deleteEmbeddedDocuments("Item", toDelete);
        }

        const toCreate = [];
        for (const [iid, it] of sim.items) {
          if (!findItemDoc(iid)) {
            const doc = makeItemDoc(it, nextCid(), true);
            if (doc) toCreate.push(doc);
          }
        }
        for (const [bid, b] of sim.buffs) {
          if (!findBuffDoc(bid)) {
            const doc = makeBuffDoc(b, nextCid(), true);
            if (doc) toCreate.push(doc);
          }
        }
        if (toCreate.length > 0) {
          await actor.createEmbeddedDocuments("Item", toCreate);
        }

        await syncConditionsAndHp();
      };

      // Execute every step as real Foundry document mutations!
      for (const step of inp.steps ?? []) {
        if (step.op === "undo_last") {
          const prev = undoStack.pop();
          if (prev) await syncFullActorState(prev);
          continue;
        }
        undoStack.push({
          maxHp: sim.maxHp,
          currentHp: sim.currentHp,
          nonlethal: sim.nonlethal,
          tempHp: sim.tempHp,
          bleed: sim.bleed,
          inAmf: sim.inAmf,
          fearState: sim.fearState,
          fatigueState: sim.fatigueState,
          items: [...sim.items.entries()],
          buffs: [...sim.buffs.entries()],
        });

        switch (step.op) {
          case "equip_item": {
            const prevConMod = getCurrentConMod();
            sim.items.set(step.item.id, step.item);
            const existing = findItemDoc(step.item.id);
            if (existing) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
            const doc = makeItemDoc(step.item, nextCid(), true);
            if (doc) await actor.createEmbeddedDocuments("Item", [doc]);
            await syncAmfSuppression(sim.inAmf);
            syncConHpScaling(prevConMod);
            await applyHpState();
            break;
          }
          case "unequip_item": {
            const prevConMod = getCurrentConMod();
            sim.items.delete(step.itemId);
            const existing = findItemDoc(step.itemId);
            if (existing) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
            await syncAmfSuppression(sim.inAmf);
            syncConHpScaling(prevConMod);
            await applyHpState();
            break;
          }
          case "apply_buff": {
            sim.buffs.set(step.buff.id, step.buff);
            const existing = findBuffDoc(step.buff.id);
            if (existing) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
            const doc = makeBuffDoc(step.buff, nextCid(), true);
            if (doc) await actor.createEmbeddedDocuments("Item", [doc]);
            await syncAmfSuppression(sim.inAmf);
            break;
          }
          case "expire_buff": {
            sim.buffs.delete(step.buffId);
            const existing = findBuffDoc(step.buffId);
            if (existing) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
            await syncAmfSuppression(sim.inAmf);
            break;
          }
          case "deal_lethal_damage":
            sim.currentHp -= Math.max(0, Number(step.amount));
            await applyHpState();
            break;
          case "deal_nonlethal_damage":
            if (!inp.isUndead) {
              const rawNl = sim.nonlethal + Math.max(0, Number(step.amount));
              if (rawNl > sim.maxHp) {
                const overflow = rawNl - sim.maxHp;
                sim.nonlethal = sim.maxHp;
                sim.currentHp -= overflow;
              }
              else {
                sim.nonlethal = rawNl;
              }
              await applyHpState();
            }
            break;
          case "apply_bleed":
            if (!inp.isUndead) sim.bleed = Math.max(sim.bleed, Number(step.amount));
            break;
          case "tick_bleed":
            if (!inp.isUndead && sim.bleed > 0) {
              const absorbed = Math.min(sim.tempHp, sim.bleed);
              sim.tempHp -= absorbed;
              sim.currentHp -= (sim.bleed - absorbed);
              await applyHpState();
            }
            break;
          case "magical_heal":
            if (!sim.inAmf && !inp.isUndead && !isCurrentlyDead()) {
              const amt = Math.max(0, Number(step.amount));
              sim.currentHp = Math.min(sim.maxHp, sim.currentHp + amt);
              sim.nonlethal = Math.max(0, sim.nonlethal - amt);
              sim.bleed = 0;
              await applyHpState();
            }
            break;
          case "toggle_amf": {
            const prevConMod = getCurrentConMod();
            sim.inAmf = Boolean(step.inAmf);
            await syncAmfSuppression(sim.inAmf);
            syncConHpScaling(prevConMod);
            await applyHpState();
            break;
          }
          case "escalate_fear":
            if (!inp.isUndead) {
              const active = sim.fearState === "none" ? [] : [sim.fearState];
              const res = pf1eNext.combat.escalateCondition(active, step.incoming);
              const highest = ["panicked", "frightened", "shaken"].find((f) => res.conditions.includes(f));
              sim.fearState = highest ?? "none";
              await syncConditionsAndHp();
            }
            break;
          case "escalate_fatigue":
            if (!inp.isUndead) {
              const active = sim.fatigueState === "none" ? [] : [sim.fatigueState];
              const res = pf1eNext.combat.escalateCondition(active, step.incoming);
              const highest = ["exhausted", "fatigued"].find((f) => res.conditions.includes(f));
              sim.fatigueState = highest ?? "none";
              await syncConditionsAndHp();
            }
            break;
        }
      }

      const mismatches = [];
      const expectedOffset = exp.currentHp - sim.maxHp;
      const actualOffset = Number(actor.system.attributes?.hp?.offset ?? 0);
      const actualNl = Number(actor.system.attributes?.hp?.nonlethal ?? 0);
      if (actualOffset !== expectedOffset) {
        mismatches.push({
          field: "finalState.currentHp",
          expected: exp.currentHp,
          actual: sim.maxHp + actualOffset,
          triggeringRuleOrItem: "foundry_hp_offset",
          detail: `ActorPF HP offset mismatch after real mutations (expected ${expectedOffset}, got ${actualOffset}).`,
        });
      }
      if (actualNl !== exp.nonlethal) {
        mismatches.push({
          field: "finalState.nonlethal",
          expected: exp.nonlethal,
          actual: actualNl,
          triggeringRuleOrItem: "foundry_hp_nonlethal",
          detail: `ActorPF nonlethal mismatch after real mutations (expected ${exp.nonlethal}, got ${actualNl}).`,
        });
      }
      for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
        const abNode = actor.system.abilities?.[ab];
        // Foundry PF1e applies fatigue/exhausted (-2/-6 Str/Dex) via `abilities.<ab>.penalty`
        // rather than mutating `total`; compare effective penalized ability score against oracle.
        const actualAb = Math.max(1, Number(abNode?.total ?? 0) + Number(abNode?.penalty ?? 0));
        if (actualAb !== exp.abilities[ab]) {
          mismatches.push({
            field: `finalState.abilities.${ab}`,
            expected: exp.abilities[ab],
            actual: actualAb,
            triggeringRuleOrItem: `foundry_stateful_${ab}`,
            detail: `ActorPF ${ab} mismatch after real mutations (expected ${exp.abilities[ab]}, got ${actualAb}).`,
          });
        }
      }
      const actualAc = Number(actor.system.attributes?.ac?.normal?.total ?? 0);
      if (actualAc !== exp.ac) {
        mismatches.push({
          field: "finalState.ac",
          expected: exp.ac,
          actual: actualAc,
          triggeringRuleOrItem: "foundry_stateful_ac",
          detail: `ActorPF AC mismatch after real mutations (expected ${exp.ac}, got ${actualAc}).`,
        });
      }
      // Compare save delta from actor's prepared item/buff bonuses against oracle save delta.
      for (const sv of ["fort", "ref", "will"]) {
        const abModKey = sv === "fort" ? "con" : (sv === "ref" ? "dex" : "wis");
        const abMod = Number(actor.system.abilities?.[abModKey]?.mod ?? 0);
        const expectedSaveBonus = exp.totalSaves[sv] - inp.baseSaves[sv] - abMod;
        const actualSaveTotal = Number(actor.system.attributes?.savingThrows?.[sv]?.total ?? 0);
        const actualSaveBonus = actualSaveTotal - abMod;
        if (actualSaveBonus !== expectedSaveBonus) {
          mismatches.push({
            field: `finalState.totalSaves.${sv}`,
            expected: expectedSaveBonus,
            actual: actualSaveBonus,
            triggeringRuleOrItem: `foundry_stateful_save_${sv}`,
            detail: `ActorPF ${sv} bonus delta mismatch after real mutations (expected +${expectedSaveBonus}, got +${actualSaveBonus}).`,
          });
        }
      }

      if (mismatches.length > 0) {
        return { status: CLASSIFICATION.REAL_DIVERGENCE, mismatches, gaps: [], hydrationGaps: [] };
      }
      return { status: CLASSIFICATION.MATCH, mismatches: [], gaps: [], hydrationGaps: [] };
    }
    finally {
      if (actor) await actor.delete();
      totalEvalMs += performance.now() - t0;
    }
  };

  /**
   * Evaluate a `legality` case by instantiating a minimal `ActorPF` and confirming
   * live compiled index parity inside Headless Foundry.
   *
   * @param {object} record - Legality oracle record.
   * @returns {Promise<object>} Evaluation result.
   */
  const evalLegalityInFoundry = async (record) => {
    const inp = record.input;
    const t0 = performance.now();
    let actor = null;
    try {
      const embeddedItems = [];
      for (const [clsKey, clsLvl] of Object.entries(inp.classLevels ?? {})) {
        const doc = await loadClassItem(clsKey, Number(clsLvl));
        if (doc) embeddedItems.push(doc);
      }
      actor = await Actor.create({
        name: inp.name,
        type: "character",
        system: {
          abilities: {
            str: { value: inp.baseAbilities.str },
            dex: { value: inp.baseAbilities.dex },
            con: { value: inp.baseAbilities.con },
            int: { value: inp.baseAbilities.int },
            wis: { value: inp.baseAbilities.wis },
            cha: { value: inp.baseAbilities.cha },
          },
        },
        items: embeddedItems,
      });
      actorsCreated += 1;

      const idx = pf1eNext.rules.getDefaultCompiledRuleIndex();
      const rulesetVariant = inp.useElephantInTheRoom || inp.ruleset === "eitr_2021"
        ? "eitr_2021"
        : "paizo_1pp";
      let st = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant });
      st = pf1eNext.ux.setCharacterIdentity(st, {
        name: inp.name,
        alignment: inp.alignment === "N" ? "N" : inp.alignment,
      });
      st = pf1eNext.ux.setAbilityScores(st, {
        str: inp.baseAbilities.str,
        dex: inp.baseAbilities.dex,
        con: inp.baseAbilities.con,
        int: inp.baseAbilities.int,
        wis: inp.baseAbilities.wis,
        cha: inp.baseAbilities.cha,
      });
      const clsEntries = Object.entries(inp.classLevels ?? {});
      for (let i = 0; i < clsEntries.length; i += 1) {
        const [clsKey, clsLvl] = clsEntries[i];
        st = pf1eNext.ux.selectClass(st, clsKey.replace(/^class:/, ""), Number(clsLvl), {
          mode: i === 0 ? "replace" : "set",
          index: idx,
        });
      }
      let archConflict = false;
      for (const archName of inp.archetypes ?? []) {
        const compiled = idx.getCompiledArchetype(archName);
        if (compiled) {
          st = pf1eNext.ux.toggleArchetype(st, compiled.archetypeId, idx);
          if (st.lastFeedback?.kind === "conflict") archConflict = true;
        }
      }

      // Run ordered feat-pick loop against live Foundry's CompiledRuleIndex so
      // builder feat-prereq divergences (e.g. EitR Weapon Focus) reproduce accurately!
      const orderedFeats = [...(inp.feats ?? [])].sort((a, b) => {
        const la = Number(inp.pinnedFeatLevels?.[a] ?? inp.level);
        const lb = Number(inp.pinnedFeatLevels?.[b] ?? inp.level);
        return la - lb;
      });
      const blockedFeats = [];
      const missingFeats = [];
      for (const featName of orderedFeats) {
        const compiledFeat = idx.getCompiledFeatPrereq(featName);
        if (!compiledFeat) {
          missingFeats.push(featName);
          continue;
        }
        const pinnedLvl = Number(inp.pinnedFeatLevels?.[featName] ?? inp.level);
        let checkState = st;
        if (pinnedLvl < inp.level && Array.isArray(inp.classProgression) && inp.classProgression.length >= pinnedLvl) {
          const partialCounts = {};
          for (let p = 0; p < pinnedLvl; p += 1) {
            const cls = String(inp.classProgression[p]).replace(/^class:/, "");
            partialCounts[cls] = (partialCounts[cls] ?? 0) + 1;
          }
          const partialEntries = Object.entries(partialCounts);
          for (let i = 0; i < partialEntries.length; i += 1) {
            const [cls, lv] = partialEntries[i];
            checkState = pf1eNext.ux.selectClass(checkState, cls, lv, {
              mode: i === 0 ? "replace" : "set",
              index: idx,
            });
          }
        }
        const pickOpts = { takenLevel: pinnedLvl, index: idx };
        const lowFeat = featName.toLowerCase();
        if (lowFeat === "weapon focus" || lowFeat === "greater weapon focus" || lowFeat === "weapon specialization") {
          pickOpts.choiceValue = rulesetVariant === "eitr_2021" ? "blades_heavy" : "longsword";
        }
        const pickRes = pf1eNext.ux.pickFeat(checkState, compiledFeat.featId, pickOpts);
        if (pickRes.lastFeedback?.kind === "blocked") {
          blockedFeats.push({
            feat: featName,
            featId: compiledFeat.featId,
            code: pickRes.lastFeedback.code,
            reasons: pickRes.lastFeedback.reasons ?? [],
          });
        }
        else {
          st = pf1eNext.ux.pickFeat(st, compiledFeat.featId, { ...pickOpts, force: true });
        }
      }

      const actorLevel = Number(actor.system.details?.level?.value ?? 0);
      if (actorLevel !== inp.level && embeddedItems.length === clsEntries.length) {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "actorLevel",
            expected: inp.level,
            actual: actorLevel,
            triggeringRuleOrItem: "foundry_class_level",
            detail: `ActorPF level mismatch (expected ${inp.level}, got ${actorLevel}).`,
          }],
          gaps: [],
          hydrationGaps: [],
        };
      }
      if (record.subfamily === "conflicting_archetypes" && !archConflict) {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "archetypeConflict",
            expected: true,
            actual: false,
            triggeringRuleOrItem: (inp.archetypes ?? []).join("+"),
            detail: "Archetype conflict failed to trigger inside Headless Foundry.",
          }],
          gaps: [],
          hydrationGaps: [],
        };
      }
      if (blockedFeats.length > 0 && record.expected?.z3Status === "PROVEN_LEGAL") {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "z3Status",
            expected: "PROVEN_LEGAL",
            actual: "PROVEN_ILLEGAL_UNSAT",
            triggeringRuleOrItem: blockedFeats[0].featId,
            detail: `blockedFeats=${JSON.stringify(blockedFeats)}`,
          }],
          gaps: [],
          hydrationGaps: [],
        };
      }
      if (
        missingFeats.length === 0
        && record.expected?.z3Status === "PROVEN_ILLEGAL_UNSAT"
        && (record.subfamily === "missing_bab_power_attack"
          || record.subfamily === "missing_stat_prereq"
          || record.subfamily === "missing_feat_prereq_1pp_eitr_delta"
          || record.subfamily === "missing_feat_prereq_rapid_shot"
          || record.subfamily === "missing_class_level_gwf"
          || record.subfamily === "cave_druid_l5_wild_shape")
        && blockedFeats.length === 0
      ) {
        return {
          status: CLASSIFICATION.REAL_DIVERGENCE,
          mismatches: [{
            field: "z3Status",
            expected: "PROVEN_ILLEGAL_UNSAT",
            actual: "PROVEN_LEGAL",
            triggeringRuleOrItem: record.expected?.unsatAxiomIds?.[0] ?? record.subfamily,
            detail: "Illegal feat pick unexpectedly succeeded inside Headless Foundry.",
          }],
          gaps: [],
          hydrationGaps: [],
        };
      }
      return { status: CLASSIFICATION.MATCH, mismatches: [], gaps: [], hydrationGaps: [] };
    }
    finally {
      if (actor) await actor.delete();
      totalEvalMs += performance.now() - t0;
    }
  };

  /**
   * Dispatch a sampled oracle record to the appropriate Tier 2 Foundry evaluator.
   *
   * @param {object} record - Oracle NDJSON record.
   * @returns {Promise<object>} Evaluation result.
   */
  const evaluateCase = async (record) => {
    switch (record?.family) {
      case "derived_sheet":
        return evalDerivedSheetInFoundry(record);
      case "stateful_mutation":
        return evalStatefulInFoundry(record);
      case "legality":
        return evalLegalityInFoundry(record);
      default:
        return { status: "NOT_APPLICABLE", mismatches: [], gaps: [], hydrationGaps: [] };
    }
  };

  const getStats = () => ({
    bootMs: runtime.bootMs,
    foundryVersion: runtime.foundryVersion,
    actorsCreated,
    totalEvalMs: Math.round(totalEvalMs * 100) / 100,
    actorsPerSec: totalEvalMs > 0 ? Math.round((actorsCreated / (totalEvalMs / 1_000)) * 100) / 100 : 0,
  });

  return { runtime, pf1eNext, evaluateCase, getStats };
}
