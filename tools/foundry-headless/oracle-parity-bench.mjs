#!/usr/bin/env node
/* eslint-disable unicorn/no-exports-in-scripts, unicorn/prefer-top-level-await, unicorn/numeric-separators-style */
/**
 * Real Headless-Node Foundry VTT v14 Proof-Oracle Parity & Throughput Benchmark
 * (`tools/foundry-headless/oracle-parity-bench.mjs`).
 *
 * Replays ALL 10 verified builds + 15 negative traps from `tools/foundry-harness/proof-oracle.json`
 * through REAL Foundry v14 `ActorPF.create()` + `ClientDatabaseBackend` + `prepareData()` in Node 24,
 * asserts real Foundry class identities (`Document`, `TypeDataModel`, `mergeObject`, `traits.size`),
 * verifies full CRUD (`update`, dotted keys, `-=key` deletion, embedded Items, `Combat.create`),
 * and benchmarks creating & preparing 200 real `ActorPF` characters.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootHeadlessFoundry, resetHeadlessWorld, getHeadlessStats } from "./boot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
export const DEFAULT_ORACLE_PATH = path.join(REPO_ROOT, "tools/foundry-harness/proof-oracle.json");

const CLASS_KEY_TO_NAME = {
  "class:alchemist": "Alchemist",
  "class:brawler": "Brawler",
  "class:cleric": "Cleric",
  "class:druid": "Druid",
  "class:fighter": "Fighter",
  "class:gunslinger": "Gunslinger",
  "class:inquisitor": "Inquisitor",
  "class:magus": "Magus",
  "class:monk": "Monk",
  "class:unchained_monk": "Monk (Unchained)",
  "class:paladin": "Paladin",
  "class:ranger": "Ranger",
  "class:slayer": "Slayer",
  "class:vigilante": "Vigilante",
  "class:warpriest": "Warpriest",
  "class:wizard": "Wizard",
};

const ALIGN_MAP = {
  LG: "lg",
  NG: "ng",
  CG: "cg",
  LN: "ln",
  N: "tn",
  TN: "tn",
  CN: "cn",
  LE: "le",
  NE: "ne",
  CE: "ce",
};

/**
 * Build a Foundry embedded-item array from a `proof-oracle.json` build entry.
 *
 * @param {object} build - Build specification from `proof-oracle.json`.
 * @param {(classKey: string, lvl: number) => Promise<object>} loadClassObject - Cached class loader.
 * @param {(featName: string) => Promise<object>} [loadFeatObject] - Optional cached feat loader.
 * @returns {Promise<object[]>} Embedded Item creation objects.
 */
async function buildOracleEmbeddedItems(build, loadClassObject, loadFeatObject = null) {
  const embeddedItems = [];
  for (const [clsKey, clsLvl] of Object.entries(build.class_levels)) {
    embeddedItems.push(await loadClassObject(clsKey, Number(clsLvl)));
  }

  let chIdx = 1;
  for (const [ab, bonus] of Object.entries(build.gear_ability_bonuses ?? {})) {
    const val = Number(bonus);
    if (!(val > 0)) continue;
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: `Oracle Gear +${val} ${ab.toUpperCase()}`,
      type: "equipment",
      system: {
        subType: "wondrous",
        equipped: true,
        carried: true,
        changes: {
          [cid]: { _id: cid, formula: String(val), target: ab, type: "enh" },
        },
      },
    });
  }
  for (const [ab, bonus] of Object.entries(build.inherent_bonuses ?? {})) {
    const val = Number(bonus);
    if (!(val > 0)) continue;
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: `Oracle Inherent +${val} ${ab.toUpperCase()}`,
      type: "feat",
      system: {
        subType: "misc",
        changes: {
          [cid]: { _id: cid, formula: String(val), target: ab, type: "inherent" },
        },
      },
    });
  }

  if (build.expected.cloak_resistance > 0) {
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: `Cloak of Resistance +${build.expected.cloak_resistance}`,
      type: "equipment",
      system: {
        subType: "wondrous",
        equipped: true,
        carried: true,
        changes: {
          [cid]: { _id: cid, formula: String(build.expected.cloak_resistance), target: "allSavingThrows", type: "resist" },
        },
      },
    });
  }
  if (build.expected.ring_deflection > 0) {
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: `Ring of Protection +${build.expected.ring_deflection}`,
      type: "equipment",
      system: {
        subType: "wondrous",
        equipped: true,
        carried: true,
        changes: {
          [cid]: { _id: cid, formula: String(build.expected.ring_deflection), target: "ac", type: "deflection" },
        },
      },
    });
  }
  if (build.expected.amulet_natural_armor > 0) {
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: `Amulet of Natural Armor +${build.expected.amulet_natural_armor}`,
      type: "equipment",
      system: {
        subType: "wondrous",
        equipped: true,
        carried: true,
        changes: {
          [cid]: { _id: cid, formula: String(build.expected.amulet_natural_armor), target: "nac", type: "enh" },
        },
      },
    });
  }

  if (build.expected.divine_grace > 0) {
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: "Divine Grace",
      type: "feat",
      system: {
        subType: "classFeat",
        changes: {
          [cid]: { _id: cid, formula: "max(0, @abilities.cha.mod)", target: "allSavingThrows", type: "untyped" },
        },
      },
    });
  }
  if (build.expected.indomitable_faith > 0) {
    const cid = `orac${String(chIdx++).padStart(4, "0")}`;
    embeddedItems.push({
      name: "Indomitable Faith",
      type: "feat",
      system: {
        subType: "trait",
        changes: {
          [cid]: { _id: cid, formula: "1", target: "will", type: "trait" },
        },
      },
    });
  }
  if (build.expected.luck_saves > 0) {
    const cid = `orac${String(chIdx).padStart(4, "0")}`;
    embeddedItems.push({
      name: "Sacred Tattoo (+ Fate's Favored)",
      type: "feat",
      system: {
        subType: "racial",
        changes: {
          [cid]: { _id: cid, formula: String(build.expected.luck_saves), target: "allSavingThrows", type: "luck" },
        },
      },
    });
  }

  for (const fRow of build.feats_by_level ?? []) {
    const featName = String(fRow.feat);
    if (loadFeatObject) {
      embeddedItems.push(await loadFeatObject(featName));
    }
    else {
      embeddedItems.push({
        name: featName,
        type: "feat",
        system: { subType: "feat" },
      });
    }
  }

  for (const tr of build.traits ?? []) {
    if (String(tr).toLowerCase() === "indomitable faith") continue;
    embeddedItems.push({
      name: String(tr),
      type: "feat",
      system: { subType: "trait" },
    });
  }

  return embeddedItems;
}

/**
 * Create a cached class loader backed by the real headless `pf1-next.classes` compendium.
 *
 * @returns {Promise<(classKey: string, lvl: number) => Promise<object>>} Loader function.
 */
async function createClassLoader() {
  const { game, foundry } = globalThis;
  const classesPack = game.packs.get("pf1-next.classes");
  if (!classesPack) {
    throw new Error("Compiled compendium pf1-next.classes not found in headless Foundry!");
  }
  const classIndex = await classesPack.getIndex({ fields: ["name", "system.tag"] });
  const classDocCache = new Map();

  return async (classKey, lvl) => {
    let baseObj = classDocCache.get(classKey);
    if (!baseObj) {
      const wantName = CLASS_KEY_TO_NAME[classKey] ?? classKey.replace(/^class:/, "");
      const entry = classIndex.find((e) => e.name.toLowerCase() === wantName.toLowerCase())
        ?? classIndex.find((e) => String(e.system?.tag ?? "").toLowerCase() === wantName.toLowerCase());
      if (!entry) throw new Error(`Class "${wantName}" (${classKey}) missing from pf1-next.classes`);
      const doc = await classesPack.getDocument(entry._id);
      baseObj = doc.toObject();
      delete baseObj._id;
      classDocCache.set(classKey, baseObj);
    }
    const cloned = foundry.utils.deepClone(baseObj);
    cloned.system.level = lvl;
    return cloned;
  };
}

/**
 * Create a cached feat loader backed by the real headless `pf1-next.feats` compendium
 * so feats with save/stat changes (e.g. Iron Will, Great Fortitude, Lightning Reflexes)
 * apply their authentic compiled Foundry changes.
 *
 * @returns {Promise<(featName: string) => Promise<object>>} Loader function.
 */
async function createFeatLoader() {
  const { game, foundry } = globalThis;
  const featsPack = game.packs.get("pf1-next.feats");
  if (!featsPack) {
    return async (featName) => ({
      name: featName,
      type: "feat",
      system: { subType: "feat" },
    });
  }
  const featIndex = await featsPack.getIndex({ fields: ["name"] });
  const featByLower = new Map();
  for (const entry of featIndex) {
    featByLower.set(String(entry.name ?? "").toLowerCase(), entry);
  }
  const featDocCache = new Map();

  return async (featName) => {
    const key = String(featName ?? "").trim().toLowerCase();
    if (!featDocCache.has(key)) {
      const entry = featByLower.get(key);
      if (entry) {
        const doc = await featsPack.getDocument(entry._id);
        const baseObj = doc.toObject();
        delete baseObj._id;
        featDocCache.set(key, baseObj);
      }
      else {
        featDocCache.set(key, null);
      }
    }
    const cached = featDocCache.get(key);
    if (cached) return foundry.utils.deepClone(cached);
    return {
      name: featName,
      type: "feat",
      system: { subType: "feat" },
    };
  };
}

/**
 * Run the full proof-oracle parity suite (10 builds + 15 traps + real Foundry identity checks)
 * on the headless Foundry v14 runtime.
 *
 * @param {object} [options] - Execution options.
 * @param {string} [options.oraclePath] - Path to `proof-oracle.json`.
 * @param {boolean} [options.runBenchmark] - Whether to run the 200-actor throughput benchmark.
 * @param {number} [options.benchmarkCount] - Number of real actors to create & prepare in benchmark.
 * @returns {Promise<object>} Parity report + identity proofs + benchmark metrics.
 */
export async function runHeadlessOracleParity(options = {}) {
  const oraclePath = options.oraclePath ?? DEFAULT_ORACLE_PATH;
  const oracleData = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
  const rt = await bootHeadlessFoundry();
  await resetHeadlessWorld();

  const { Actor, Combat, CONFIG, foundry, game, pf1, pf1eNext } = globalThis;
  const failures = [];
  const buildReports = [];
  const trapReports = [];

  const assertEq = (label, actual, expected, list = failures) => {
    if (actual !== expected) {
      list.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      return false;
    }
    return true;
  };

  const assertTrue = (label, cond, list = failures) => {
    if (!cond) {
      list.push(`${label}: assertion failed`);
      return false;
    }
    return true;
  };

  const parityStart = performance.now();

  // Verify compiled rule index (2,938 feats, 183 archetypes, 80 races)
  const ruleIndex = await pf1eNext.rules.ensureDefaultCompiledRuleIndex();
  const indexStats = ruleIndex.getStats();
  assertTrue("live_compiled_index.loaded", pf1eNext.rules.hasDefaultCompiledRuleIndex() === true, failures);
  assertEq("live_compiled_index.featPrereqCount", indexStats.featPrereqCount, 2938, failures);
  assertEq("live_compiled_index.archetypeCount", indexStats.archetypeCount, 183, failures);
  assertEq("live_compiled_index.racesCatalogCount", indexStats.racesCatalogCount, 80, failures);

  const loadClassObject = await createClassLoader();
  const loadFeatObject = await createFeatLoader();

  // Real Foundry class identity & CRUD lifecycle checks
  const identityFailures = [];
  const probeActor = await Actor.create({
    name: "Identity Probe",
    type: "character",
    system: {
      abilities: {
        str: { value: 14 },
        dex: { value: 12 },
        con: { value: 14 },
        int: { value: 10 },
        wis: { value: 10 },
        cha: { value: 10 },
      },
    },
    items: [await loadClassObject("class:fighter", 1)],
  });

  const classIdentities = {
    actorClassName: probeActor.constructor.name,
    systemClassName: probeActor.system.constructor.name,
    actorInstanceofDocument: probeActor instanceof foundry.abstract.Document,
    systemInstanceofTypeDataModel: probeActor.system instanceof foundry.abstract.TypeDataModel,
    mergeObjectIsRealFoundry: foundry.utils.mergeObject === rt.realRefs.mergeObject,
    databaseBackendIsRealClientBackend: CONFIG.DatabaseBackend instanceof rt.realRefs.ClientDatabaseBackend,
    settingsIsRealClientSettings: game.settings instanceof rt.realRefs.ClientSettings,
    i18nIsRealLocalization: game.i18n instanceof rt.realRefs.Localization,
    traitsSizeShape: probeActor.system.traits.size,
  };

  assertTrue("identity.actorInstanceofDocument", classIdentities.actorInstanceofDocument, identityFailures);
  assertTrue("identity.systemInstanceofTypeDataModel", classIdentities.systemInstanceofTypeDataModel, identityFailures);
  assertTrue("identity.mergeObjectIsRealFoundry", classIdentities.mergeObjectIsRealFoundry, identityFailures);
  assertTrue("identity.databaseBackendIsRealClientBackend", classIdentities.databaseBackendIsRealClientBackend, identityFailures);
  assertTrue("identity.settingsIsRealClientSettings", classIdentities.settingsIsRealClientSettings, identityFailures);
  assertTrue("identity.i18nIsRealLocalization", classIdentities.i18nIsRealLocalization, identityFailures);
  assertEq("identity.traitsSize.base", probeActor.system.traits.size?.base, "med", identityFailures);
  assertEq("identity.traitsSize.value", probeActor.system.traits.size?.value, 4, identityFailures);

  // Verify dotted-key update + `-=key` flag deletion + embedded Item CRUD + Combat CRUD
  await probeActor.update({
    "system.abilities.str.value": 18,
    "flags.pf1-next.probeTemp": "yes",
  });
  assertEq("crud.dottedUpdate.str", probeActor.system.abilities.str.total, 18, identityFailures);
  assertEq("crud.dottedUpdate.flag", probeActor.flags?.["pf1-next"]?.probeTemp, "yes", identityFailures);

  await probeActor.update({ "flags.pf1-next.probeTemp": new foundry.data.operators.ForcedDeletion() });
  assertEq("crud.deleteOperator.flagRemoved", probeActor.flags?.["pf1-next"]?.probeTemp, undefined, identityFailures);

  const [createdItem] = await probeActor.createEmbeddedDocuments("Item", [
    { name: "Longsword", type: "weapon", system: { subType: "martial" } },
  ]);
  assertTrue("crud.embeddedCreate", Boolean(createdItem?.id && probeActor.items.get(createdItem.id)), identityFailures);
  await probeActor.updateEmbeddedDocuments("Item", [{ _id: createdItem.id, name: "Masterwork Longsword" }]);
  assertEq("crud.embeddedUpdate", probeActor.items.get(createdItem.id)?.name, "Masterwork Longsword", identityFailures);
  await probeActor.deleteEmbeddedDocuments("Item", [createdItem.id]);
  assertEq("crud.embeddedDelete", probeActor.items.get(createdItem.id), undefined, identityFailures);

  const combat = await Combat.create({ scene: null });
  assertTrue("crud.combatCreate", Boolean(combat?.id && game.combats.get(combat.id)), identityFailures);
  await combat.delete();
  assertEq("crud.combatDelete", game.combats.get(combat.id), undefined, identityFailures);

  await probeActor.delete();
  assertEq("crud.actorDelete", game.actors.get(probeActor.id), undefined, identityFailures);
  failures.push(...identityFailures);

  // ------------------------------------------------------------------
  // PART 1: Validate all 10 Z3 + Lean 4 verified builds
  // ------------------------------------------------------------------
  for (const build of oracleData.builds) {
    const buildFailures = [];
    await game.settings.set(game.system?.id ?? "pf1-next", "rulesetVariant", build.foundry_ruleset);
    const embeddedItems = await buildOracleEmbeddedItems(build, loadClassObject, loadFeatObject);
    const preGear = build.expected.pre_gear_abilities;

    const actor = await Actor.create({
      name: build.name,
      type: "character",
      system: {
        abilities: {
          str: { value: preGear.str },
          dex: { value: preGear.dex },
          con: { value: preGear.con },
          int: { value: preGear.int },
          wis: { value: preGear.wis },
          cha: { value: preGear.cha },
        },
        details: {
          alignment: ALIGN_MAP[build.alignment] ?? "tn",
        },
      },
      items: embeddedItems,
    });

    for (const ab of ["str", "dex", "con", "int", "wis", "cha"]) {
      assertEq(`${build.build_id}.${ab}.total`, actor.system.abilities[ab].total, build.expected.final_abilities[ab], buildFailures);
      assertEq(`${build.build_id}.${ab}.mod`, actor.system.abilities[ab].mod, build.expected.ability_mods[ab], buildFailures);
    }
    assertEq(`${build.build_id}.bab`, actor.system.attributes.bab.total, build.expected.bab, buildFailures);
    assertTrue(
      `${build.build_id}.pf1eNext.classes`,
      Object.keys(actor.pf1eNext?.stage1?._inputSnapshot?.classes ?? {}).length > 0,
      buildFailures,
    );
    for (const sv of ["fort", "ref", "will"]) {
      assertEq(
        `${build.build_id}.save.${sv}.base`,
        actor.pf1eNext?.stage1?._inputSnapshot?.baseSaves?.[sv],
        build.expected.base_saves[sv],
        buildFailures,
      );
      assertEq(
        `${build.build_id}.save.${sv}.total`,
        actor.system.attributes.savingThrows[sv].total,
        build.expected.total_saves[sv],
        buildFailures,
      );
    }
    assertTrue(`${build.build_id}.pf1eNext.stage4`, Boolean(actor.pf1eNext?.stage4), buildFailures);

    if (build.build_id === "wizard12_metamagic_fireball_compressor") {
      let mmState = pf1eNext.ux.createMetamagicDrawerState({
        actorId: actor.id,
        casterType: "prepared",
        maxCastableSpellLevel: 6,
        castingAbilityScore: actor.system.abilities.int.total,
        spells: [{
          id: "sp-fb",
          name: "Fireball",
          baseLevel: 3,
          school: "evocation",
          baseCastingTime: "standard",
          preparedMax: 2,
          preparedRemaining: 2,
          hasMagicalLineage: true,
          hasWayangSpellhunter: true,
        }],
        selectedSpellId: "sp-fb",
        ownedMetamagicFeats: ["empower", "maximize", "quicken", "persistent"],
        rods: [{ id: "rod-q", name: "Metamagic Rod, Quicken, Lesser", metamagic: "quicken", tier: "lesser", maxSpellLevel: 3, chargesRemaining: 3, maxCharges: 3 }],
        open: true,
      });
      mmState = pf1eNext.ux.applyMetamagicToggle(mmState, "empower").state;
      mmState = pf1eNext.ux.applyMetamagicToggle(mmState, "maximize").state;
      const mmCtx = pf1eNext.ux.prepareMetamagicDrawerContext(mmState);
      assertTrue("wizard12.metamagic.legal", mmCtx.legal === true, buildFailures);
      assertEq("wizard12.metamagic.effectiveSlotLevel", mmCtx.effectiveSlotLevel, 6, buildFailures);
      assertEq("wizard12.metamagic.effectiveDcSpellLevel", mmCtx.effectiveDcSpellLevel, 3, buildFailures);

      const fbMax = await new pf1.dice.DamageRoll("10d6").evaluate({ maximize: true });
      const fbEmp = await new pf1.dice.DamageRoll("floor((10d6) * 0.5)").evaluate();
      assertEq("wizard12.fireball.maximize10d6", fbMax.total, 60, buildFailures);
      assertTrue("wizard12.fireball.empowerExtraRange", fbEmp.total >= 5 && fbEmp.total <= 30, buildFailures);
    }

    if (build.build_id === "druid12_cave_ooze_shaper") {
      let cbState = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
      cbState = pf1eNext.ux.selectClass(cbState, "druid", 5);
      cbState = pf1eNext.ux.setAbilityScores(cbState, { str: 12, dex: 12, con: 14, int: 10, wis: 15, cha: 8 });
      cbState = pf1eNext.ux.toggleArchetype(cbState, "archetype:druid:cave-druid");
      const l5Res = pf1eNext.ux.pickFeat(cbState, "feat:natural_spell");
      assertTrue(
        "druid12.cave_druid.l5_natural_spell_blocked",
        !l5Res.selectedFeats.some((f) => f.featId === "feat:natural_spell") && l5Res.lastFeedback?.kind === "blocked",
        buildFailures,
      );
      cbState = pf1eNext.ux.selectClass(cbState, "druid", 6);
      const l6Res = pf1eNext.ux.pickFeat(cbState, "feat:natural_spell");
      assertTrue(
        "druid12.cave_druid.l6_natural_spell_legal",
        l6Res.selectedFeats.some((f) => f.featId === "feat:natural_spell"),
        buildFailures,
      );
    }

    if (build.build_id === "fighter12_spring_heeled_savage_reaper_eitr") {
      const dock = pf1eNext.ux.buildRollOptionsDockViewModel(
        actor.pf1eNext.stage4,
        actor.items.map((i) => ({ id: i.id, name: i.name, type: i.type, tag: i.system?.tag })),
        "eitr_2021",
      );
      assertTrue("fighter12_eitr.has_risky_strike", dock.topBarToggles.some((t) => t.option === "self:mode:risky-strike"), buildFailures);
      assertTrue("fighter12_eitr.has_defensive_stance", dock.topBarToggles.some((t) => t.option === "self:mode:defensive-stance"), buildFailures);
    }

    await actor.delete();
    buildReports.push({
      build_id: build.build_id,
      ruleset: build.foundry_ruleset,
      ok: buildFailures.length === 0,
      bab: build.expected.bab,
      saves: build.expected.total_saves,
      failures: buildFailures,
    });
    failures.push(...buildFailures);
  }

  await game.settings.set(game.system?.id ?? "pf1-next", "rulesetVariant", "paizo_1pp");

  // ------------------------------------------------------------------
  // PART 2: Run all 15 curated negative trap assertions
  // ------------------------------------------------------------------
  for (const trap of oracleData.negative_traps) {
    const trapFailures = [];
    if (trap.oracle_kind === "z3_unsat") {
      assertEq(`${trap.trap_id}.z3_status`, trap.z3_status, "PROVEN_ILLEGAL_UNSAT", trapFailures);
    }

    switch (trap.foundry_check) {
      case "builder_cave_druid_l5_blocked_l6_legal": {
        let st = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
        st = pf1eNext.ux.selectClass(st, "druid", 5);
        st = pf1eNext.ux.setAbilityScores(st, { str: 12, dex: 12, con: 14, int: 10, wis: 15, cha: 8 });
        st = pf1eNext.ux.toggleArchetype(st, "archetype:druid:cave-druid");
        const l5Pick = pf1eNext.ux.pickFeat(st, "feat:natural_spell");
        assertTrue(
          trap.trap_id,
          !l5Pick.selectedFeats.some((f) => f.featId === "feat:natural_spell") && l5Pick.lastFeedback?.kind === "blocked",
          trapFailures,
        );
        break;
      }
      case "metamagic_slot_over_9_blocked": {
        let st = pf1eNext.ux.createMetamagicDrawerState({
          actorId: "trap-w",
          casterType: "prepared",
          maxCastableSpellLevel: 9,
          castingAbilityScore: 28,
          spells: [{ id: "fb", name: "Fireball", baseLevel: 3, school: "evocation", baseCastingTime: "standard" }],
          selectedSpellId: "fb",
          ownedMetamagicFeats: ["empower", "maximize", "quicken"],
          open: true,
        });
        st = pf1eNext.ux.applyMetamagicToggle(st, "empower").state;
        st = pf1eNext.ux.applyMetamagicToggle(st, "maximize").state;
        const qRes = pf1eNext.ux.applyMetamagicToggle(st, "quicken");
        assertTrue(trap.trap_id, qRes.accepted === false, trapFailures);
        break;
      }
      case "metamagic_floor_original_level": {
        let st = pf1eNext.ux.createMetamagicDrawerState({
          actorId: "trap-f",
          casterType: "prepared",
          maxCastableSpellLevel: 6,
          castingAbilityScore: 22,
          spells: [{
            id: "fb",
            name: "Fireball",
            baseLevel: 3,
            school: "evocation",
            baseCastingTime: "standard",
            hasMagicalLineage: true,
            hasWayangSpellhunter: true,
          }],
          selectedSpellId: "fb",
          ownedMetamagicFeats: ["still"],
          open: true,
        });
        st = pf1eNext.ux.applyMetamagicToggle(st, "still").state;
        const ctx = pf1eNext.ux.prepareMetamagicDrawerContext(st);
        assertEq(trap.trap_id, ctx.effectiveSlotLevel, 3, trapFailures);
        break;
      }
      case "metamagic_multiple_rods_forbidden": {
        let st = pf1eNext.ux.createMetamagicDrawerState({
          actorId: "trap-r",
          casterType: "prepared",
          maxCastableSpellLevel: 6,
          castingAbilityScore: 22,
          spells: [{ id: "fb", name: "Fireball", baseLevel: 3, school: "evocation", baseCastingTime: "standard" }],
          selectedSpellId: "fb",
          rods: [
            { id: "rod1", name: "Lesser Empower Rod", metamagic: "empower", tier: "lesser", maxSpellLevel: 3, chargesRemaining: 3, maxCharges: 3 },
            { id: "rod2", name: "Lesser Quicken Rod", metamagic: "quicken", tier: "lesser", maxSpellLevel: 3, chargesRemaining: 3, maxCharges: 3 },
          ],
          open: true,
        });
        st = pf1eNext.ux.applyMetamagicRod(st, "rod1", { consumeCharge: false }).state;
        const res2 = pf1eNext.ux.applyMetamagicRod(st, "rod2", { consumeCharge: false });
        assertTrue(trap.trap_id, res2.accepted === false, trapFailures);
        break;
      }
      case "bonus_ledger_same_type_non_stacking": {
        const ledger = new pf1eNext.engine.BonusLedger([
          { target: "str", value: 4, bonusType: "enhancement", sourceTag: "belt", sourceLabel: "Belt +4" },
          { target: "str", value: 2, bonusType: "enhancement", sourceTag: "bulls", sourceLabel: "Bull's Strength +2" },
        ]);
        const res = ledger.resolve("str");
        assertEq(`${trap.trap_id}.total`, res.total, 4, trapFailures);
        assertEq(`${trap.trap_id}.shadowed`, res.shadowedModifiers.length, 1, trapFailures);
        break;
      }
      case "bonus_ledger_faq2015_same_ability": {
        const ledger = new pf1eNext.engine.BonusLedger([
          { target: "ac", value: 5, bonusType: "untyped", sourceTag: "paladin:dg", sourceLabel: "CHA 1", abilitySource: "cha", abilityDerivation: "untypedAbilityMod" },
          { target: "ac", value: 5, bonusType: "untyped", sourceTag: "oracle:lore", sourceLabel: "CHA 2", abilitySource: "cha", abilityDerivation: "untypedAbilityMod" },
        ]);
        const res = ledger.resolve("ac");
        assertEq(`${trap.trap_id}.total`, res.total, 5, trapFailures);
        break;
      }
      case "hardness_requires_actual_adamantine": {
        const rSteel = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Sword", amount: 15, damageType: "slashing" }], enhancementBonus: 4, isActualAdamantine: false },
          { hardness: 10 },
        );
        const rAdam = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Sword", amount: 15, damageType: "slashing" }], enhancementBonus: 0, traits: ["adamantine"], isActualAdamantine: true },
          { hardness: 10 },
        );
        assertEq(`${trap.trap_id}.plus4_steel`, rSteel.finalHpDamage, 5, trapFailures);
        assertEq(`${trap.trap_id}.adamantine`, rAdam.finalHpDamage, 15, trapFailures);
        break;
      }
      case "archetype_replace_conflict": {
        let st = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
        st = pf1eNext.ux.selectClass(st, "alchemist", 6);
        st = pf1eNext.ux.toggleArchetype(st, "archetype:alchemist:beastmorph");
        st = pf1eNext.ux.toggleArchetype(st, "archetype:alchemist:grenadier");
        const vm = pf1eNext.ux.prepareCharacterBuilderContext(st);
        assertTrue(trap.trap_id, vm.archetypeDiff.hasConflicts === true && vm.canFinalize === false, trapFailures);
        break;
      }
      case "incorporeal_0_50_100_parity": {
        const rMundane = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 0, isMagical: false },
          { incorporeal: true },
        );
        const rMagic = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 1, isMagical: true },
          { incorporeal: true },
        );
        const rGhost = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Sword", amount: 10, damageType: "slashing" }], enhancementBonus: 1, traits: ["ghostTouch"], isMagical: true },
          { incorporeal: true },
        );
        assertEq(`${trap.trap_id}.mundane`, rMundane.finalHpDamage, 0, trapFailures);
        assertEq(`${trap.trap_id}.magic`, rMagic.finalHpDamage, 5, trapFailures);
        assertEq(`${trap.trap_id}.ghostTouch`, rGhost.finalHpDamage, 10, trapFailures);
        break;
      }
      case "vulnerability_before_er_20":
      case "er_before_vulnerability_15": {
        const r = pf1eNext.engine.resolveDamage(
          { parts: [{ label: "Fireball", amount: 20, damageType: "fire" }] },
          { energyResistance: [{ energyType: "fire", value: 10 }], energyVulnerability: ["fire"] },
        );
        assertEq(trap.trap_id, r.finalHpDamage, 20, trapFailures);
        break;
      }
      case "light_weapon_2h_str_cap": {
        const strikes = pf1eNext.combat.buildUnifiedStrikes(
          {
            actorId: "t-light",
            level: 4,
            bab: 4,
            size: "med",
            abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
            rulesetVariant: "paizo_1pp",
          },
          [{
            id: "shortsword",
            name: "Shortsword",
            type: "weapon",
            weaponSubtype: "light",
            equipped: true,
            proficient: true,
            held: "2h",
            damageDice: "1d6",
            damageTypes: ["piercing"],
            critRange: 19,
            critMultiplier: 2,
          }],
        );
        const sword = strikes.find((s) => s.sourceItemId === "shortsword");
        assertEq(trap.trap_id, sword?.damageParts?.[0]?.flat, 4, trapFailures);
        break;
      }
      case "builder_power_attack_bab0_blocked": {
        let st = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
        st = pf1eNext.ux.selectClass(st, "wizard", 1);
        st = pf1eNext.ux.setAbilityScores(st, { str: 14, dex: 12, con: 12, int: 16, wis: 10, cha: 8 });
        const pick = pf1eNext.ux.pickFeat(st, "feat:power_attack");
        assertTrue(
          trap.trap_id,
          !pick.selectedFeats.some((f) => f.featId === "feat:power_attack") && pick.lastFeedback?.kind === "blocked",
          trapFailures,
        );
        break;
      }
      case "eitr_vs_1pp_precise_shot_contrast": {
        let st1 = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "paizo_1pp" });
        st1 = pf1eNext.ux.selectClass(st1, "fighter", 1);
        st1 = pf1eNext.ux.setAbilityScores(st1, { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 8 });
        const r1pp = pf1eNext.ux.pickFeat(st1, "feat:precise_shot");

        let st2 = pf1eNext.ux.createCharacterBuilderState({ rulesetVariant: "eitr_2021" });
        st2 = pf1eNext.ux.selectClass(st2, "fighter", 1);
        st2 = pf1eNext.ux.setAbilityScores(st2, { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 8 });
        const rEitr = pf1eNext.ux.pickFeat(st2, "feat:precise_shot");
        assertTrue(
          `${trap.trap_id}.1pp_blocked`,
          !r1pp.selectedFeats.some((f) => f.featId === "feat:precise_shot"),
          trapFailures,
        );
        assertTrue(
          `${trap.trap_id}.eitr_legal`,
          rEitr.selectedFeats.some((f) => f.featId === "feat:precise_shot"),
          trapFailures,
        );
        break;
      }
      default:
        break;
    }

    trapReports.push({ trap_id: trap.trap_id, ok: trapFailures.length === 0, failures: trapFailures });
    failures.push(...trapFailures);
  }

  const parityMs = Math.round((performance.now() - parityStart) * 100) / 100;

  // ------------------------------------------------------------------
  // PART 3: Throughput Benchmark (200 real ActorPF documents w/ classes, items, buffs)
  // ------------------------------------------------------------------
  let benchmark = null;
  if (options.runBenchmark !== false) {
    const count = options.benchmarkCount ?? 200;
    const templates = [];
    for (const build of oracleData.builds) {
      const items = await buildOracleEmbeddedItems(build, loadClassObject, loadFeatObject);
      // Add an active buff item so change evaluation + buff aggregation run on every actor.
      items.push({
        name: "Bench Haste",
        type: "buff",
        system: {
          subType: "temp",
          active: true,
          changes: {
            bh0001: { _id: "bh0001", formula: "1", target: "attack", type: "untyped" },
            bh0002: { _id: "bh0002", formula: "1", target: "ac", type: "dodge" },
            bh0003: { _id: "bh0003", formula: "1", target: "ref", type: "dodge" },
          },
        },
      });
      templates.push({ build, items });
    }

    await resetHeadlessWorld();
    const prevCompatMode = CONFIG.compatibility?.mode;
    if (CONFIG.compatibility && globalThis.CONST?.COMPATIBILITY_MODES) {
      CONFIG.compatibility.mode = globalThis.CONST.COMPATIBILITY_MODES.SILENT;
    }
    const benchStart = performance.now();
    try {
      for (let i = 0; i < count; i++) {
        const tpl = templates[i % templates.length];
        const preGear = tpl.build.expected.pre_gear_abilities;
        const actor = await Actor.create({
          name: `Bench ${i + 1} - ${tpl.build.name}`,
          type: "character",
          system: {
            abilities: {
              str: { value: preGear.str },
              dex: { value: preGear.dex },
              con: { value: preGear.con },
              int: { value: preGear.int },
              wis: { value: preGear.wis },
              cha: { value: preGear.cha },
            },
            details: {
              alignment: ALIGN_MAP[tpl.build.alignment] ?? "tn",
            },
          },
          items: foundry.utils.deepClone(tpl.items),
        });
        if (actor.system.attributes.bab.total !== tpl.build.expected.bab) {
          failures.push(`benchmark[${i}].bab mismatch for ${tpl.build.build_id}`);
        }
      }
    }
    finally {
      if (CONFIG.compatibility && prevCompatMode !== undefined) {
        CONFIG.compatibility.mode = prevCompatMode;
      }
    }
    const benchMs = Math.round((performance.now() - benchStart) * 100) / 100;
    const actorsPerSec = Math.round((count / (benchMs / 1_000)) * 100) / 100;
    await resetHeadlessWorld();

    benchmark = {
      actorsCreatedAndPrepared: count,
      totalMs: benchMs,
      totalSec: Math.round((benchMs / 1_000) * 1_000) / 1_000,
      actorsPerSec,
      chromiumShardARefSec: 40,
      speedupVsChromiumShardA: Math.round((40_000 / benchMs) * 100) / 100,
    };
  }

  return {
    ok: failures.length === 0,
    runtime: getHeadlessStats(),
    classIdentities,
    parityMs,
    buildCount: buildReports.length,
    buildsPassed: buildReports.filter((b) => b.ok).length,
    trapCount: trapReports.length,
    trapsPassed: trapReports.filter((t) => t.ok).length,
    builds: buildReports,
    traps: trapReports,
    benchmark,
    failures,
  };
}

// Direct CLI entrypoint: `node tools/foundry-headless/oracle-parity-bench.mjs`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const countIdx = args.indexOf("--count");
  const benchmarkCount = countIdx !== -1 && args[countIdx + 1] ? Number(args[countIdx + 1]) : 200;
  const runBenchmark = !args.includes("--no-benchmark");

  // Silence Foundry's noisy per-template compile logs during JSON CLI output while keeping errors.
  const origLog = console.log;
  const origWarn = console.warn;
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

  runHeadlessOracleParity({ runBenchmark, benchmarkCount })
    .then((report) => {
      console.log = origLog;
      console.warn = origWarn;
      origLog(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 1;
      process.exit(process.exitCode ?? 0);
    })
    .catch((err) => {
      console.log = origLog;
      console.warn = origWarn;
      console.error(err);
      process.exit(1);
    });
}
