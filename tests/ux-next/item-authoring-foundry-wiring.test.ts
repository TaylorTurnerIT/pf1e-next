import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildPipelineBundleFromActor,
  buildReconciledActorBonusLedger,
  synthesizeActorStanceRules,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { buildModifierBreakdownView } from "../../module/ux-next/components/modifier-popover";
import { buildRollOptionsDockViewModel } from "../../module/ux-next/sheets/roll-options-dock";

class StubBaseRoll {
  formula: string;
  data: Record<string, unknown>;
  options: Record<string, unknown>;
  total = 0;

  constructor(formula: string, data: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
    this.formula = String(formula);
    this.data = data;
    this.options = options;
  }

  static safeRollSync(formula: string) {
    const num = Number(formula);
    return { total: Number.isFinite(num) ? num : 0, formula: String(formula) };
  }

  static safeRoll(formula: string) {
    return Promise.resolve(StubBaseRoll.safeRollSync(formula));
  }
}

class StubDocument {
  static getDefaultArtwork() {
    return { img: "", texture: { src: "" } };
  }

  static async _onCreateOperation() {}
  static async _onUpdateOperation() {}
  static async _preDeleteOperation() {
    return true;
  }
  static async _onDeleteOperation() {}
}

class StubActorBase extends StubDocument {}
class StubItemBase extends StubDocument {}

class StubDataModel {
  static metadata: Record<string, unknown> = {};
  static defineSchema() {
    return {};
  }
}

class StubField {
  constructor(..._args: unknown[]) {}
}

function makeBaseActorFixture(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: "actor-test-1",
    name: "Seelah",
    classes: { paladin: { level: 6, unlevel: 6, hd: 10 } },
    itemTypes: { class: [] },
    items: [],
    statuses: new Set<string>(),
    changeFlags: new Set<string>(),
    flags: {},
    system: {
      abilities: {
        str: { value: 14, total: 14, mod: 2, damage: 0, penalty: 0 },
        dex: { value: 14, total: 14, mod: 2, damage: 0, penalty: 0 },
        con: { value: 12, total: 12, mod: 1, damage: 0, penalty: 0 },
        int: { value: 10, total: 10, mod: 0, damage: 0, penalty: 0 },
        wis: { value: 12, total: 12, mod: 1, damage: 0, penalty: 0 },
        cha: { value: 16, total: 16, mod: 3, damage: 0, penalty: 0 },
      },
      details: { level: { value: 6 } },
      traits: { size: { base: "med" }, stature: "tall" },
      attributes: {
        bab: { total: 6 },
        ac: {
          normal: { total: 12, ability: "dex" },
          touch: { total: 12, ability: "dex" },
          flatFooted: { total: 10 },
        },
        savingThrows: {
          fort: { base: 5, total: 6, ability: "con" },
          ref: { base: 2, total: 4, ability: "dex" },
          will: { base: 5, total: 6, ability: "wis" },
        },
        init: { total: 2, ability: "dex" },
        cmb: { total: 8 },
        cmbAbility: "str",
        cmd: { total: 20, flatFootedTotal: 18, dexAbility: "dex", strAbility: "str" },
        attack: { general: 0, melee: 0, ranged: 0 },
      },
      skills: {
        per: { ability: "wis", rank: 6, mod: 7 },
        clm: { ability: "str", rank: 3, mod: 5 },
        dip: { ability: "cha", rank: 6, mod: 9 },
      },
    },
    ...overrides,
  };
}

describe("PF1e-Next Wave 1 Foundry Wiring — Live system.rules Projection, Bridge Reconciliation & Item CRUD", () => {
  const savedGlobals: Record<string, unknown> = {};
  let ActorPF: any;
  let ItemPF: any;
  let isRuleLifecycleSuppressed: any;
  let processChoiceSetRulesOnCreate: any;
  let processGrantItemRulesOnCreate: any;
  let planItemGrantDeletionEffects: any;
  let processGrantItemRulesOnDelete: any;
  let resolveChoiceSetPromptOptions: any;

  beforeAll(async () => {
    const g = globalThis as Record<string, unknown>;
    for (const k of ["foundry", "pf1", "CONFIG", "Hooks", "ui", "game", "_loc", "Roll", "Actor", "Item"]) {
      savedGlobals[k] = g[k];
    }

    g.Roll = StubBaseRoll;
    g.Actor = StubActorBase;
    g.Item = StubItemBase;

    const fieldProxy = new Proxy({}, { get: () => StubField });
    g.foundry = {
      documents: {
        Actor: StubActorBase,
        Item: StubItemBase,
        ActiveEffect: StubDocument,
        RegionDocument: StubDocument,
        Combat: StubDocument,
      },
      abstract: { TypeDataModel: StubDataModel, DataModel: StubDataModel },
      data: { fields: fieldProxy },
      dice: { Roll: StubBaseRoll, terms: {} },
      utils: {
        Collection: Map,
        deepClone: <T>(v: T): T => structuredClone(v),
        setProperty: (obj: Record<string, any>, propPath: string, value: unknown) => {
          const parts = propPath.split(".");
          let cur: Record<string, any> = obj;
          for (let i = 0; i < parts.length - 1; i += 1) {
            const p = parts[i]!;
            if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
            cur = cur[p];
          }
          cur[parts[parts.length - 1]!] = value;
          return true;
        },
        mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => Object.assign({}, a, b),
        isEmpty: (obj: unknown) => !obj || (typeof obj === "object" && Object.keys(obj).length === 0),
        logCompatibilityWarning: vi.fn(),
      },
    };
    g.CONFIG = { Dice: { rolls: [] }, statusEffects: [] };
    g.Hooks = { call: vi.fn(() => true), callAll: vi.fn(), on: vi.fn() };
    g.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
    g.game = {
      settings: { get: vi.fn(() => "paizo_1pp") },
      i18n: { localize: (s: string) => s, format: (s: string) => s },
      user: { id: "user-1", isSelf: true },
    };
    g._loc = (key: string) => key;
    g.pf1 = {
      const: { ACTION_ERRORS: { INSUFFICIENT_CHARGES: 4 } },
      config: {
        abilities: { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" },
        armorTypes: { none: 0 },
        shieldTypes: { none: 0 },
      },
      registry: { conditions: { get: () => null, conditionsInTrack: () => [], trackedConditions: () => [] } },
      utils: {
        internal: { callOldHook: vi.fn(() => true), callHook: vi.fn() },
        Size: { getKey: () => "med" },
        changes: { getHighestChanges: (list: unknown[]) => list },
      },
    };

    // @ts-expect-error -- Foundry .mjs runtime module without standalone .d.mts
    const actorMod = await import("../../module/documents/actor.mjs");
    // @ts-expect-error -- Foundry .mjs runtime module without standalone .d.mts
    const itemMod = await import("../../module/documents/item.mjs");

    ActorPF = actorMod.ActorPF;
    ItemPF = itemMod.ItemPF;
    isRuleLifecycleSuppressed = itemMod.isRuleLifecycleSuppressed;
    processChoiceSetRulesOnCreate = itemMod.processChoiceSetRulesOnCreate;
    processGrantItemRulesOnCreate = itemMod.processGrantItemRulesOnCreate;
    planItemGrantDeletionEffects = itemMod.planItemGrantDeletionEffects;
    processGrantItemRulesOnDelete = itemMod.processGrantItemRulesOnDelete;
    resolveChoiceSetPromptOptions = itemMod.resolveChoiceSetPromptOptions;
  });

  afterAll(() => {
    const g = globalThis as Record<string, unknown>;
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  });

  /* ---------------------------------------------------------------------- */
  /*  1. Live `system.rules` projection onto `ActorPF`                      */
  /* ---------------------------------------------------------------------- */
  describe("1. ActorPF#_preparePf1eNext live system.rules projection", () => {
    it("projects +4 Sacred AC and +4 Enhancement STR from item.system.rules onto live actor.system totals and cascades STR mod", () => {
      const actor = makeBaseActorFixture({
        items: [
          {
            id: "wond-dawn-talisman",
            name: "Dawn Guard Talisman",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "neck",
              equipped: true,
              rules: [
                {
                  key: "FlatModifier",
                  selector: "ac",
                  value: 4,
                  bonusType: "sacred",
                  label: "Dawn Guard Talisman",
                },
              ],
            },
          },
          {
            id: "wond-belt-str",
            name: "Belt of Giant Strength +4",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "belt",
              equipped: true,
              rules: [
                {
                  key: "FlatModifier",
                  selector: "str",
                  value: 4,
                  bonusType: "enhancement",
                  label: "Belt of Giant Strength +4",
                },
              ],
            },
          },
        ],
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      });

      ActorPF.prototype._preparePf1eNext.call(actor);

      // STR 14 -> 18, mod +2 -> +4
      expect(actor.system.abilities.str.total).toBe(18);
      expect(actor.system.abilities.str.mod).toBe(4);
      // AC normal/touch/FF all gain +4 Sacred
      expect(actor.system.attributes.ac.normal.total).toBe(16);
      expect(actor.system.attributes.ac.touch.total).toBe(16);
      expect(actor.system.attributes.ac.flatFooted.total).toBe(14);
      // CMB gains +2 from STR mod; CMD & FF-CMD gain +2 STR mod + 4 Sacred AC = +6
      expect(actor.system.attributes.cmb.total).toBe(10);
      expect(actor.system.attributes.cmd.total).toBe(26);
      expect(actor.system.attributes.cmd.flatFootedTotal).toBe(24);
      // Climb (STR-based skill) cascades +2
      expect(actor.system.skills.clm.mod).toBe(7);

      // Re-calling `_preparePf1eNext()` is 100% idempotent (zero compounding drift!)
      ActorPF.prototype._preparePf1eNext.call(actor);
      expect(actor.system.abilities.str.total).toBe(18);
      expect(actor.system.attributes.ac.normal.total).toBe(16);
      expect(actor.system.attributes.cmd.total).toBe(26);

      // Unequipping both items and re-preparing cleanly reverts to baseline
      actor.items[0].system.equipped = false;
      actor.items[1].system.equipped = false;
      ActorPF.prototype._preparePf1eNext.call(actor);
      expect(actor.system.abilities.str.total).toBe(14);
      expect(actor.system.abilities.str.mod).toBe(2);
      expect(actor.system.attributes.ac.normal.total).toBe(12);
      expect(actor.system.attributes.cmd.total).toBe(20);
      expect(actor.system.skills.clm.mod).toBe(5);
    });

    it("projects saves, initiative, attacks, skills, and StatReplacement onto live actor.system", () => {
      const actor = makeBaseActorFixture({
        items: [
          {
            id: "feat-noble-scion",
            name: "Noble Scion of War",
            type: "feat",
            system: {
              rules: [
                {
                  key: "StatReplacement",
                  target: "init",
                  replacesAbility: "dex",
                  withAbility: "cha",
                  mode: "replace",
                  label: "Noble Scion of War",
                },
                {
                  key: "FlatModifier",
                  selector: "all-saves",
                  value: 2,
                  bonusType: "resistance",
                  label: "Cloak Aura",
                },
                {
                  key: "FlatModifier",
                  selector: "attack",
                  value: 1,
                  bonusType: "morale",
                  label: "Heroic Morale",
                },
                {
                  key: "FlatModifier",
                  selector: "melee-attack",
                  value: 2,
                  bonusType: "insight",
                  label: "Tactical Insight",
                },
                {
                  key: "FlatModifier",
                  selector: "skill:perception",
                  value: 5,
                  bonusType: "competence",
                  label: "Eyes of the Eagle",
                },
              ],
            },
          },
        ],
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      });

      ActorPF.prototype._preparePf1eNext.call(actor);

      // Init swaps DEX (+2) -> CHA (+3) -> +1 delta (2 -> 3)
      expect(actor.system.attributes.init.total).toBe(3);
      expect(actor.system.attributes.init.ability).toBe("cha");
      // Saves gain +2 resistance
      expect(actor.system.attributes.savingThrows.fort.total).toBe(8);
      expect(actor.system.attributes.savingThrows.ref.total).toBe(6);
      expect(actor.system.attributes.savingThrows.will.total).toBe(8);
      // Attacks split cleanly into general (+1) and melee-only (+2) without double-counting
      expect(actor.system.attributes.attack.general).toBe(1);
      expect(actor.system.attributes.attack.melee).toBe(2);
      expect(actor.system.attributes.attack.ranged).toBe(0);
      // Perception (`per` mapped from `skill:perception`) gains +5
      expect(actor.system.skills.per.mod).toBe(12);
    });

    it("avoids double-counting mirrored legacy system.changes and stacks correctly against legacy items", () => {
      // Actor ALREADY has legacy Cloak of Resistance +2 (baked into Fort 8, Ref 6, Will 8)
      // and legacy Ring of Protection +2 (baked into AC 14) that ALSO mirrors its rule in system.rules.
      const actor = makeBaseActorFixture({
        system: {
          ...makeBaseActorFixture().system,
          attributes: {
            ...makeBaseActorFixture().system.attributes,
            ac: {
              normal: { total: 14, ability: "dex" },
              touch: { total: 14, ability: "dex" },
              flatFooted: { total: 12 },
            },
            savingThrows: {
              fort: { base: 5, total: 8, ability: "con" },
              ref: { base: 2, total: 6, ability: "dex" },
              will: { base: 5, total: 8, ability: "wis" },
            },
          },
        },
        items: [
          {
            id: "legacy-ring-mirrored",
            name: "Ring of Protection +2",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "ring",
              equipped: true,
              changes: [{ target: "ac", type: "deflection", value: 2 }],
              rules: [{ key: "FlatModifier", selector: "ac", value: 2, bonusType: "deflection" }],
            },
          },
          {
            id: "legacy-cloak-2",
            name: "Cloak of Resistance +2",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "shoulders",
              equipped: true,
              changes: [{ target: "allSavingThrows", type: "resist", value: 2 }],
            },
          },
          {
            id: "custom-mantle-3",
            name: "Greater Mantle +3",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "chest",
              equipped: true,
              rules: [{ key: "FlatModifier", selector: "all-saves", value: 3, bonusType: "resistance" }],
            },
          },
        ],
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      });

      ActorPF.prototype._preparePf1eNext.call(actor);

      // Ring's mirrored AC rule MUST NOT double-count (stays 14, not 16)
      expect(actor.system.attributes.ac.normal.total).toBe(14);
      // Greater Mantle (+3 resistance) over legacy Cloak (+2 resistance) adds ONLY +1 net!
      expect(actor.system.attributes.savingThrows.fort.total).toBe(9);
      expect(actor.system.attributes.savingThrows.ref.total).toBe(7);
      expect(actor.system.attributes.savingThrows.will.total).toBe(9);
    });

    it("suppresses magical wondrous item system.rules inside Antimagic Field while preserving (Ex) feats", () => {
      const actor = makeBaseActorFixture({
        items: [
          {
            id: "wond-sacred",
            name: "Amulet of Dawn",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "neck",
              equipped: true,
              rules: [{ key: "FlatModifier", selector: "ac", value: 4, bonusType: "sacred" }],
            },
          },
          {
            id: "feat-ex-dodge",
            name: "Nimble Reflex (Ex)",
            type: "feat",
            system: {
              abilityType: "ex",
              rules: [{ key: "FlatModifier", selector: "ac", value: 2, bonusType: "dodge" }],
            },
          },
        ],
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      });

      ActorPF.prototype._preparePf1eNext.call(actor);
      expect(actor.system.attributes.ac.normal.total).toBe(18); // 12 + 4 sacred + 2 dodge

      // Entering AMF suppresses the magical amulet (+4) while preserving (Ex) dodge (+2)
      ActorPF.prototype._preparePf1eNext.call(actor, {
        spatialState: { inAntimagicField: true, activeRules: [] },
      });
      expect(actor.system.attributes.ac.normal.total).toBe(14); // 12 + 2 dodge only
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  2. alt-tactical-bridge.mjs Reconciliation, Stances & Unified Rules    */
  /* ---------------------------------------------------------------------- */
  describe("2. alt-tactical-bridge.mjs ledger reconciliation, Wondrous RollOptions, choices & rule deduplication", () => {
    it("eliminates synthetic negative penalty cancellation in buildReconciledActorBonusLedger when Stage-3/Stage-2 system.rules are present", () => {
      const actor = makeBaseActorFixture({
        items: [
          {
            id: "wond-sacred-ac",
            name: "Dawn Guard Talisman",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "neck",
              equipped: true,
              rules: [
                { key: "FlatModifier", selector: "ac", value: 4, bonusType: "sacred", label: "Dawn Guard Talisman" },
                { key: "FlatModifier", selector: "fort", value: 2, bonusType: "resistance", label: "Dawn Guard Fort" },
                { key: "FlatModifier", selector: "init", value: 4, bonusType: "untyped", label: "Dawn Guard Init" },
                { key: "FlatModifier", selector: "str", value: 4, bonusType: "enhancement", label: "Dawn Guard Strength" },
              ],
            },
          },
        ],
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      });

      // Case A: BEFORE `_preparePf1eNext()` projection (actor.system still has raw pre-rule totals)
      const preBundle = buildPipelineBundleFromActor(actor);
      const preAcBreakdown = buildModifierBreakdownView(preBundle.bonusLedger, "ac", { targetLabel: "Armor Class", baseValue: 10 });
      expect(preAcBreakdown.total).toBe(16);
      expect(preAcBreakdown.applied.some((e) => e.sourceTag === "actor:ac-other")).toBe(false);
      expect(preAcBreakdown.applied.some((e) => e.label === "Dawn Guard Talisman" && e.value === 4)).toBe(true);

      const preFort = preBundle.bonusLedger.resolve("fort");
      expect(preFort.total).toBe(8);
      expect(preFort.winningModifiers.some((m) => m.sourceTag === "save:fort:other")).toBe(false);

      const preInit = preBundle.bonusLedger.resolve("init");
      expect(preInit.total).toBe(6);
      expect(preInit.winningModifiers.some((m) => m.sourceTag === "init:misc")).toBe(false);

      const preStr = preBundle.bonusLedger.resolve("str");
      expect(preStr.total).toBe(18);
      expect(preStr.winningModifiers.some((m) => m.sourceTag === "ability:str:mod")).toBe(false);

      // Case B: AFTER `_preparePf1eNext()` projection (actor.system ALREADY includes projected deltas)
      ActorPF.prototype._preparePf1eNext.call(actor);
      const postBundle = buildPipelineBundleFromActor(actor);
      expect(postBundle.bonusLedger.resolve("ac").total).toBe(6); // +2 dex +4 sacred -> 10 + 6 = 16 (zero double-count!)
      expect(postBundle.bonusLedger.resolve("fort").total).toBe(8);
      expect(postBundle.bonusLedger.resolve("init").total).toBe(6);
      expect(postBundle.bonusLedger.resolve("str").total).toBe(18);
    });

    it("includes any active owned item carrying a RollOption rule (Wondrous Item, Race, Implant) in ownedStanceItems and Combat Dock", () => {
      const actor = makeBaseActorFixture({
        items: [
          {
            id: "wond-dawn-amulet",
            name: "Amulet of Dawn Guard",
            type: "equipment",
            system: {
              subType: "wondrous",
              slot: "neck",
              equipped: true,
              rules: [
                {
                  key: "RollOption",
                  domain: "ac",
                  option: "self:option:dawn-guard",
                  label: "Dawn Guard",
                  toggleable: true,
                  placement: "combat-dock",
                },
                {
                  key: "FlatModifier",
                  selector: "ac",
                  value: 4,
                  bonusType: "sacred",
                  predicate: ["self:option:dawn-guard"],
                  label: "Dawn Guard",
                },
              ],
            },
          },
          {
            id: "race-aasimar",
            name: "Aasimar",
            type: "race",
            system: {
              rules: [
                {
                  key: "RollOption",
                  domain: "all",
                  option: "self:option:halo",
                  label: "Celestial Halo",
                  toggleable: true,
                  placement: "combat-dock",
                },
              ],
            },
          },
          {
            id: "implant-neural",
            name: "Neural Accelerator",
            type: "implant",
            system: {
              rules: [
                {
                  key: "RollOption",
                  domain: "init",
                  option: "self:option:overclock",
                  label: "Overclock",
                  toggleable: true,
                  placement: "combat-dock",
                },
              ],
            },
          },
          {
            id: "wond-unequipped",
            name: "Stashed Cloak",
            type: "equipment",
            system: {
              subType: "wondrous",
              equipped: false,
              rules: [
                {
                  key: "RollOption",
                  domain: "ac",
                  option: "self:option:stashed",
                  label: "Stashed Toggle",
                  toggleable: true,
                },
              ],
            },
          },
        ],
      });

      const bundle = buildPipelineBundleFromActor(actor, new Set(["self:option:dawn-guard"]));
      const ownedIds = bundle.ownedStanceItems.map((i: any) => i.id);
      expect(ownedIds).toContain("wond-dawn-amulet");
      expect(ownedIds).toContain("race-aasimar");
      expect(ownedIds).toContain("implant-neural");
      expect(ownedIds).not.toContain("wond-unequipped");

      const dock = buildRollOptionsDockViewModel(bundle.preparedActor, bundle.ownedStanceItems as never, bundle.rulesetVariant);
      const dockOptions = dock.topBarToggles.map((t) => t.option);
      expect(dockOptions).toContain("self:option:dawn-guard");
      expect(dockOptions).toContain("self:option:halo");
      expect(dockOptions).toContain("self:option:overclock");
      expect(dockOptions).not.toContain("self:option:stashed");
    });

    it("passes unified storedChoices in buildPipelineBundleFromActor and reads mergeDeduplicatedItemRules in weapon choices and stance synthesis", () => {
      const actor = makeBaseActorFixture({
        flags: {
          "pf1-next": {
            choices: { focusWeapon: "longsword" },
          },
        },
        items: [
          {
            id: "feat-wf-custom",
            name: "Weapon Focus (Longsword)",
            type: "feat",
            system: {
              rules: [
                {
                  key: "ChoiceSet",
                  flag: "focusWeapon",
                  prompt: "Choose weapon",
                  choices: [{ value: "longsword", label: "Longsword" }],
                  rollOptionPrefix: "self:weapon-focus",
                },
                {
                  key: "FlatModifier",
                  selector: "attack",
                  value: 1,
                  bonusType: "untyped",
                  label: "Custom Weapon Focus",
                },
              ],
            },
          },
          {
            id: "feat-smite-custom",
            name: "Smite Evil",
            type: "feat",
            system: {
              rules: [
                {
                  key: "FlatModifier",
                  selector: "attack",
                  value: 5,
                  bonusType: "untyped",
                  predicate: ["self:mode:smite-evil"],
                  label: "Custom Smite Evil",
                },
              ],
            },
          },
          {
            id: "feat-crit-focus-custom",
            name: "Critical Focus",
            type: "feat",
            system: {
              rules: [
                {
                  key: "CriticalSpec",
                  selector: "attack",
                  confirmBonus: 4,
                  sourceTag: "custom:critical-focus",
                  label: "Custom Critical Focus",
                },
              ],
            },
          },
        ],
      });

      const bundle = buildPipelineBundleFromActor(actor, new Set(["self:mode:smite-evil"]));
      expect(bundle.pipelineInput.storedChoices).toEqual({ focusWeapon: "longsword" });
      expect(bundle.preparedActor.stage1.activeOptions.has("self:weapon-focus:longsword")).toBe(true);
      // Because `Weapon Focus (Longsword)` carries explicit `system.rules`, regex fallback must NOT duplicate it
      expect((bundle as any).strikeActorInput.weaponChoices.weaponFocus).toEqual([]);

      // Because `Smite Evil` and `Critical Focus` carry explicit `system.rules`, synthesizeActorStanceRules must NOT synthesize duplicates
      const synthesized = synthesizeActorStanceRules(
        actor.items,
        new Set(["self:mode:smite-evil"]),
        { paladin: 6 },
        {},
        actor,
      );
      expect(synthesized.some((r: any) => String(r.sourceTag).includes("smite-evil"))).toBe(false);
      expect(synthesized.some((r: any) => r.key === "CriticalSpec")).toBe(false);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  3. ItemPF CRUD Lifecycle Hooks (GrantItem & ChoiceSet)                */
  /* ---------------------------------------------------------------------- */
  describe("3. ItemPF CRUD lifecycle hooks — GrantItem & ChoiceSet", () => {
    function makeMockCrudActor(initialItems: Array<Record<string, any>> = []) {
      const itemsList = [...initialItems];
      let nextSeq = 1;
      const actor: Record<string, any> = Object.assign(new StubActorBase(), {
        id: "actor-crud-1",
        name: "Valeros",
        system: { details: { level: { value: 8 } } },
        flags: {},
        itemTypes: { class: [], spellcasting: [] },
        items: itemsList,
        createEmbeddedDocuments: vi.fn(async (_type: string, payloads: Array<Record<string, any>>) => {
          const created = payloads.map((p) => ({
            ...structuredClone(p),
            id: `granted-${nextSeq++}`,
          }));
          itemsList.push(...created);
          return created;
        }),
        updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, any>>) => {
          for (const upd of updates) {
            const target = itemsList.find((i) => i.id === upd._id);
            if (!target) continue;
            target.flags ??= {};
            target.flags["pf1-next"] ??= {};
            if (upd["flags.pf1-next.grantManaged"] !== undefined) {
              target.flags["pf1-next"].grantManaged = upd["flags.pf1-next.grantManaged"];
            }
            if ("flags.pf1-next.-=grantedBy" in upd) {
              delete target.flags["pf1-next"].grantedBy;
            }
            if ("flags.pf1-next.-=grantedByItemId" in upd) {
              delete target.flags["pf1-next"].grantedByItemId;
            }
          }
          return updates;
        }),
        deleteEmbeddedDocuments: vi.fn(async (_type: string, ids: string[]) => {
          const idSet = new Set(ids);
          for (let i = itemsList.length - 1; i >= 0; i -= 1) {
            if (idSet.has(itemsList[i]!.id)) itemsList.splice(i, 1);
          }
          return ids;
        }),
      });
      return { actor, itemsList };
    }

    it("materializes GrantItem rules on embedded item create with grantedBy provenance, respects duplicate/cycle/batch guards", async () => {
      const parentFeat = {
        id: "feat-bloodline",
        name: "Draconic Bloodline",
        type: "feat",
        flags: { "pf1-next": { sourceUuid: "Compendium.pf1-next.class-abilities.draconic" } },
        system: {
          rules: [
            {
              key: "GrantItem",
              uuid: "Compendium.pf1-next.feats.power_attack",
              trackAsBonusFeat: true,
              onDeleteActions: { grantee: "restrict", granter: "cascade" },
            },
            // Self-cycle MUST be blocked
            {
              key: "GrantItem",
              uuid: "Compendium.pf1-next.class-abilities.draconic",
            },
          ],
        },
      };

      const { actor, itemsList } = makeMockCrudActor([parentFeat]);

      // Suppressed by builder batch flag -> creates nothing
      const batchRes = await processGrantItemRulesOnCreate([parentFeat], actor, {
        operation: { pf1BuilderBatch: true },
      });
      expect(batchRes.created).toHaveLength(0);
      expect(isRuleLifecycleSuppressed({ _pf1NoSupplements: true })).toBe(true);

      // Normal creation hydrates via fromUuid and stamps flags["pf1-next"].grantedBy = parent.id
      const fakeFromUuid = vi.fn(async (uuid: string) => ({
        toObject: () => ({
          _id: "comp-pa",
          name: "Power Attack",
          type: "feat",
          system: { subType: "feat" },
          flags: { core: { sourceId: uuid } },
        }),
      }));
      const createRes = await processGrantItemRulesOnCreate([parentFeat], actor, {
        fromUuid: fakeFromUuid,
      });
      expect(createRes.created).toHaveLength(1);
      expect(createRes.blockedCycles).toHaveLength(1);
      const granted = itemsList.find((i) => i.name === "Power Attack");
      expect(granted).toBeDefined();
      expect(granted!.flags["pf1-next"].grantedBy).toBe("feat-bloodline");
      expect(granted!.flags["pf1-next"].grantedByItemId).toBe("feat-bloodline");
      expect(granted!.flags["pf1-next"].grantManaged).toBe(true);
      expect(granted!.flags["pf1-next"].grantOnDeleteActions).toEqual({ grantee: "restrict", granter: "cascade" });

      // Re-running create is blocked by duplicate guard
      const dupRes = await processGrantItemRulesOnCreate([parentFeat], actor, { fromUuid: fakeFromUuid });
      expect(dupRes.created).toHaveLength(0);
      expect(dupRes.skipped.some((s: any) => s.reason === "duplicate")).toBe(true);

      // Ancestor cycle: granted item trying to grant its ancestor is blocked!
      const cyclicChild = {
        ...granted!,
        system: {
          rules: [{ key: "GrantItem", uuid: "Compendium.pf1-next.class-abilities.draconic" }],
        },
      };
      const cycleRes = await processGrantItemRulesOnCreate([cyclicChild], actor);
      expect(cycleRes.created).toHaveLength(0);
      expect(cycleRes.blockedCycles).toHaveLength(1);
    });

    it("enforces onDeleteActions.grantee (restrict, cascade, detach) and granter cascade/detach in _preDeleteOperation & _onDeleteOperation", async () => {
      // 1. RESTRICT: deleting grantee while granter exists is blocked in _preDeleteOperation
      const granterRestrict = { id: "g-restrict", name: "Granter R", type: "feat", system: {} };
      const granteeRestrict = {
        id: "c-restrict",
        name: "Grantee R",
        type: "feat",
        system: {},
        flags: {
          "pf1-next": {
            grantManaged: true,
            grantedBy: "g-restrict",
            grantOnDeleteActions: { grantee: "restrict", granter: "cascade" },
          },
        },
      };
      const { actor: actorR, itemsList: listR } = makeMockCrudActor([granterRestrict, granteeRestrict]);

      const preAllowed = await ItemPF._preDeleteOperation([granteeRestrict], { parent: actorR }, { isSelf: true });
      expect(preAllowed).toBe(false);
      expect(planItemGrantDeletionEffects([granteeRestrict], actorR).allowed).toBe(false);

      // Deleting the GRANTER cascades and deletes the restricted grantee
      const granterDelPlan = await processGrantItemRulesOnDelete([granterRestrict], actorR);
      expect(granterDelPlan.allowed).toBe(true);
      expect(granterDelPlan.cascadeDeleteIds).toEqual(["c-restrict"]);
      expect(listR.some((i) => i.id === "c-restrict")).toBe(false);

      // 2. CASCADE: deleting grantee cascades to delete its granter
      const granterCascade = { id: "g-cascade", name: "Granter C", type: "feat", system: {} };
      const granteeCascade = {
        id: "c-cascade",
        name: "Grantee C",
        type: "feat",
        system: {},
        flags: {
          "pf1-next": {
            grantManaged: true,
            grantedBy: "g-cascade",
            grantOnDeleteActions: { grantee: "cascade", granter: "cascade" },
          },
        },
      };
      const { actor: actorC, itemsList: listC } = makeMockCrudActor([granterCascade, granteeCascade]);
      const cascadeRes = await processGrantItemRulesOnDelete([granteeCascade], actorC);
      expect(cascadeRes.allowed).toBe(true);
      expect(cascadeRes.cascadeDeleteIds).toEqual(["g-cascade"]);
      expect(listC.some((i) => i.id === "g-cascade")).toBe(false);

      // 3. DETACH: deleting grantee leaves granter intact; deleting granter with granter:"detach" clears grant flags
      const granterDetach = { id: "g-detach", name: "Granter D", type: "feat", system: {} };
      const granteeDetach = {
        id: "c-detach",
        name: "Grantee D",
        type: "feat",
        system: {},
        flags: {
          "pf1-next": {
            grantManaged: true,
            grantedBy: "g-detach",
            grantedByItemId: "g-detach",
            grantOnDeleteActions: { grantee: "detach", granter: "detach" },
          },
        },
      };
      const { actor: actorD } = makeMockCrudActor([granterDetach, granteeDetach]);
      const detachGranteePlan = await processGrantItemRulesOnDelete([granteeDetach], actorD);
      expect(detachGranteePlan.allowed).toBe(true);
      expect(detachGranteePlan.cascadeDeleteIds).toEqual([]);

      const detachGranterPlan = await processGrantItemRulesOnDelete([granterDetach], actorD);
      expect(detachGranterPlan.allowed).toBe(true);
      expect(detachGranterPlan.detachUpdates).toHaveLength(1);
      expect(granteeDetach.flags["pf1-next"].grantManaged).toBe(false);
      expect(granteeDetach.flags["pf1-next"].grantedBy).toBeUndefined();
    });

    it("resolves ChoiceSet on embedded item create, stores on item.flags['pf1-next'].choices, chains into GrantItem, and skips world/headless/preselected", async () => {
      const { actor, itemsList } = makeMockCrudActor([]);
      const updateSpy = vi.fn(async function (this: any, patch: Record<string, any>) {
        this.flags ??= {};
        this.flags["pf1-next"] ??= {};
        if (patch["flags.pf1-next.choices"]) {
          this.flags["pf1-next"].choices = patch["flags.pf1-next.choices"];
        }
        if (patch.name) this.name = patch.name;
      });

      const choiceItem: Record<string, any> = {
        id: "ring-elements",
        name: "Ring of Twin Elements",
        type: "equipment",
        flags: {},
        system: {
          rules: [
            {
              key: "ChoiceSet",
              flag: "element",
              prompt: "Choose an energy type",
              choices: { query: "energy-types" },
              adjustName: true,
            },
            {
              key: "GrantItem",
              uuid: "Compendium.pf1-next.feats.energy_{choice:element}",
            },
          ],
        },
        update: updateSpy,
      };
      itemsList.push(choiceItem);

      // 1. World / compendium item (actor === null) -> NEVER prompts
      const promptSpy = vi.fn(async () => "fire");
      const worldRes = await processChoiceSetRulesOnCreate([choiceItem], null, { promptChoice: promptSpy });
      expect(worldRes.resolved).toHaveLength(0);
      expect(promptSpy).not.toHaveBeenCalled();

      // 2. Headless / non-interactive (no promptChoice and no DialogV2) -> skips gracefully
      const headlessRes = await processChoiceSetRulesOnCreate([choiceItem], actor);
      expect(headlessRes.resolved).toHaveLength(0);
      expect(headlessRes.skipped.some((s: any) => s.reason === "non-interactive")).toBe(true);

      // 3. Interactive choice prompt -> stores on item.flags["pf1-next"].choices & adjusts name
      const interactiveRes = await processChoiceSetRulesOnCreate([choiceItem], actor, {
        promptChoice: promptSpy,
      });
      expect(promptSpy).toHaveBeenCalledTimes(1);
      expect(interactiveRes.resolved).toHaveLength(1);
      expect(choiceItem.flags["pf1-next"].choices).toEqual({ element: "fire" });
      expect(choiceItem.name).toBe("Ring of Twin Elements (fire)");

      // 4. Already preselected -> skips prompt completely!
      promptSpy.mockClear();
      const preselectedRes = await processChoiceSetRulesOnCreate([choiceItem], actor, {
        promptChoice: promptSpy,
      });
      expect(promptSpy).not.toHaveBeenCalled();
      expect(preselectedRes.skipped.some((s: any) => s.reason === "preselected")).toBe(true);

      // 5. Chained GrantItem uses resolved `{choice:element}` -> grants `energy_fire`!
      const grantRes = await processGrantItemRulesOnCreate([choiceItem], actor, {
        choicesByItemId: interactiveRes.choicesByItemId,
      });
      expect(grantRes.created).toHaveLength(1);
      expect(grantRes.created[0]!.flags["pf1-next"].sourceUuid).toBe("Compendium.pf1-next.feats.energy_fire");

      // 6. EitR 2021 weapon-group upgrade in resolveChoiceSetPromptOptions
      const wfRule = {
        key: "ChoiceSet",
        flag: "weapon",
        prompt: "Choose weapon",
        choices: { query: "weapons" },
        eitrGroupUpgrade: true,
      };
      const opts1pp = resolveChoiceSetPromptOptions(wfRule, "paizo_1pp");
      const optsEitr = resolveChoiceSetPromptOptions(wfRule, "eitr_2021");
      expect(opts1pp.some((o: any) => o.value === "longsword")).toBe(true);
      expect(optsEitr.some((o: any) => o.value === "blades_heavy")).toBe(true);
    });

    it("wires ItemPF._onCreateOperation end-to-end for embedded items while ignoring world items", async () => {
      const embeddedItem = {
        id: "feat-e2e-grant",
        name: "Bonus Grant Feature",
        type: "feat",
        system: {
          constructor: { metadata: {} },
          rules: [
            {
              key: "GrantItem",
              uuid: "Compendium.pf1-next.feats.improved_initiative",
            },
          ],
        },
        flags: {},
      };
      const { actor, itemsList } = makeMockCrudActor([embeddedItem]);

      // World item (parent is null) -> does not throw or trigger grants
      await ItemPF._onCreateOperation(
        [embeddedItem],
        { parent: null, data: [{ _id: embeddedItem.id }] },
        { isSelf: true },
      );
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();

      // Embedded item on Actor -> triggers GrantItem materialization via _onCreateOperation
      await ItemPF._onCreateOperation(
        [embeddedItem],
        { parent: actor, data: [{ _id: embeddedItem.id }], _pf1NoSupplements: false },
        { isSelf: true },
      );
      const nonEmptyCreateCalls = actor.createEmbeddedDocuments.mock.calls.filter(
        ([, payloads]: [string, unknown[]]) => Array.isArray(payloads) && payloads.length > 0,
      );
      expect(nonEmptyCreateCalls).toHaveLength(1);
      expect(itemsList.some((i) => i.flags?.["pf1-next"]?.grantedBy === "feat-e2e-grant")).toBe(true);
    });
  });
});
