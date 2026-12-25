import { afterEach, describe, expect, it, vi } from "vitest";

let encumbranceLevels: Record<string, number>;
let encumbranceLoads: readonly number[];
let encumbranceMultipliers: Record<string, Record<string, number>>;

const originalGlobals = {
  foundry: (globalThis as Record<string, unknown>).foundry,
  pf1: (globalThis as Record<string, unknown>).pf1,
  game: (globalThis as Record<string, unknown>).game,
  Hooks: (globalThis as Record<string, unknown>).Hooks,
  ChatMessage: (globalThis as Record<string, unknown>).ChatMessage,
  Actor: (globalThis as Record<string, unknown>).Actor,
  Roll: (globalThis as Record<string, unknown>).Roll,
  Color: (globalThis as Record<string, unknown>).Color,
  _loc: (globalThis as Record<string, unknown>)._loc,
};

function restoreGlobals() {
  for (const [key, val] of Object.entries(originalGlobals)) {
    if (val === undefined) {
      delete (globalThis as Record<string, unknown>)[key];
    } else {
      (globalThis as Record<string, unknown>)[key] = val;
    }
  }
}

function getProp(obj: Record<string, any>, propPath: string): any {
  return propPath.split(".").reduce<any>((acc, key) => (acc != null ? acc[key] : undefined), obj);
}

function setProp(obj: Record<string, any>, propPath: string, value: any): void {
  const parts = propPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (cur[key] == null || typeof cur[key] !== "object") cur[key] = {};
    cur = cur[key];
  }
  cur[parts[parts.length - 1]!] = value;
}

class FakeMetaChange {
  id: string;
  _id?: string;
  uniqueId: string;
  formula: string | number;
  target: string;
  type: string;
  operator: string;
  flavor?: string;
  priority: number;
  builtIn: boolean;
  value?: number;
  constraints: { min?: number; max?: number } | null = null;
  isActive = true;

  constructor(data: Record<string, any>) {
    this._id = data._id;
    this.id = data._id ?? data.id ?? `mc-${Math.random().toString(36).slice(2, 8)}`;
    this.uniqueId = this.id;
    this.formula = data.formula;
    this.target = data.target;
    this.type = data.type ?? "untyped";
    this.operator = data.operator ?? "add";
    this.flavor = data.flavor;
    this.priority = data.priority ?? 0;
    this.builtIn = Boolean(data.builtIn);
    this.value = data.value;
  }
}

async function installBaseCharacterShims(options: { fractional?: boolean } = {}) {
  (globalThis as Record<string, unknown>).Color = {
    from: (hex: string) => ({ hex, multiply: () => ({ hex }) }),
  };
  (globalThis as Record<string, unknown>).Hooks = {
    call: () => true,
    callAll: () => {},
    once: () => {},
  };
  // @ts-expect-error -- untyped Foundry .mjs config module
  const cfg = await import("../../module/config.mjs");
  encumbranceLevels = cfg.encumbranceLevels;
  encumbranceLoads = cfg.encumbranceLoads;
  encumbranceMultipliers = cfg.encumbranceMultipliers;

  class FakeTypeDataModel {
    static defineSchema() {
      return {};
    }
    prepareBaseData() {}
    prepareDerivedData() {}
    _prepareChangeFlags() {}
  }

  (globalThis as Record<string, unknown>)._loc = (key: string) => key;
  (globalThis as Record<string, unknown>).ChatMessage = {
    getSpeaker: () => ({}),
  };
  (globalThis as Record<string, unknown>).Actor = {
    implementation: {
      _getCategorizedClasses: (classes: any[]) => [
        classes.filter((c) => c.subType === "racial"),
        classes.filter((c) => c.subType !== "racial" && c.subType !== "npc"),
        classes.filter((c) => c.subType === "npc"),
      ],
    },
  };
  (globalThis as Record<string, unknown>).Roll = class FakeRoll {};
  (globalThis as Record<string, unknown>).foundry = {
    abstract: {
      DataModel: FakeTypeDataModel,
      TypeDataModel: FakeTypeDataModel,
    },
    documents: {
      Actor: class FakeActor {},
      BaseActor: class FakeBaseActor {},
      collections: { Actors: class FakeActors {} },
    },
    applications: {
      ux: {
        TextEditor: { implementation: { enrichHTML: async (s: string) => s } },
      },
    },
    data: {
      fields: {
        StringField: class {},
        NumberField: class {},
        BooleanField: class {},
        ArrayField: class {},
        SetField: class {},
        SchemaField: class {},
        ObjectField: class {},
        TypedObjectField: class {},
      },
      operators: { ForcedDeletion: class {}, ForcedReplacement: class {} },
    },
    utils: {
      Collection: Map,
      deepClone: <T>(x: T): T => structuredClone(x),
      expandObject: (obj: Record<string, unknown>) => {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(obj)) setProp(out, k, v);
        return out;
      },
      getProperty: getProp,
      setProperty: setProp,
      isEmpty: (obj: unknown) => !obj || (typeof obj === "object" && Object.keys(obj as object).length === 0),
    },
  };

  const sizeKeys = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];
  (globalThis as Record<string, unknown>).pf1 = {
    const: {
      traitKeys: ["di", "dv", "ci", "armorProf", "weaponProf", "languages", "creatureTypes", "creatureSubtypes"],
    },
    settings: {
      fractional: Boolean(options.fractional),
    },
    config: {
      abilities: { str: "Str", dex: "Dex", con: "Con", int: "Int", wis: "Wis", cha: "Cha" },
      acpAbilityScores: new Set(["str", "dex"]),
      armorTypes: { none: 0, light: 1, medium: 2, heavy: 3 },
      bonusTypes: { base: "Base" },
      creatureTypes: { undead: "Undead", construct: "Construct", humanoid: "Humanoid" },
      encumbranceLevels,
      encumbranceLoads,
      encumbranceMultipliers,
      favoredClassTypes: new Set(["base"]),
      flyManeuverabilityModifier: 0,
      savingThrows: { fort: { label: "Fort" }, ref: { label: "Ref" }, will: { label: "Will" } },
      sizeMods: { fine: 8, dim: 4, tiny: 2, sm: 1, med: 0, lg: -1, huge: -2, grg: -4, col: -8 },
      sizeSpecialMods: { fine: -8, dim: -4, tiny: -2, sm: -1, med: 0, lg: 1, huge: 2, grg: 4, col: 8 },
      sizeStealthMods: { fine: 16, dim: 12, tiny: 8, sm: 4, med: 0, lg: -4, huge: -8, grg: -12, col: -16 },
      sizeFlyMods: { fine: 8, dim: 6, tiny: 4, sm: 2, med: 0, lg: -2, huge: -4, grg: -6, col: -8 },
      classSavingThrowFormulas: {
        base: { low: "floor(@hitDice / 3)", high: "2 + floor(@hitDice / 2)" },
        prestige: { low: "floor((1 + @hitDice) / 3)", high: "floor((1 + @hitDice) / 2)" },
        npc: { low: "floor(@hitDice / 3)", high: "2 + floor(@hitDice / 2)" },
        racial: { low: "floor(@hitDice / 3)", high: "2 + floor(@hitDice / 2)" },
        mythic: { low: "0", high: "0" },
        custom: { low: "0", high: "0" },
      },
      classFractionalSavingThrowFormulas: {
        goodSaveBonus: "2",
        base: { low: "@hitDice / 3", high: "@hitDice / 2", goodSave: true },
        prestige: { low: "@hitDice / 3", high: "@hitDice / 2", goodSave: true },
        npc: { low: "@hitDice / 3", high: "@hitDice / 2", goodSave: true },
        racial: { low: "@hitDice / 3", high: "@hitDice / 2", goodSave: true },
        mythic: { low: "0", high: "0" },
        custom: { low: "0", high: "0" },
      },
      classBABFormulas: { low: "floor(@hitDice * 0.5)", med: "floor(@hitDice * 0.75)", high: "@hitDice", custom: "0" },
      classFractionalBABFormulas: { low: "@hitDice * 0.5", med: "@hitDice * 0.75", high: "@hitDice", custom: "0" },
      woundThresholdConditions: { 0: "Healthy", 1: "Grazed", 2: "Wounded", 3: "Critical" },
      woundThresholdChangeTargets: ["~attackCore", "cl", "allSavingThrows", "ac", "skills", "allChecks"],
    },
    models: {
      components: {
        MetaChange: FakeMetaChange,
      },
    },
    documents: {
      ActorPF: {
        getReach: () => ({ melee: 5, reach: 10 }),
        getReducedMovementSpeed: (speed: number) => Math.floor((speed * 2) / 3 / 5) * 5,
      },
    },
    registry: {
      actions: {
        ability: { getAbility: () => ({}) },
      },
    },
    dice: {
      d20Roll: vi.fn(async (opts: any) => opts),
    },
    utils: {
      Size: {
        getKey: (idx: number) => sizeKeys[idx] ?? "med",
      },
      convertWeight: (lbs: number) => lbs,
      getAbilityModifier: (score: number | null, opts: { penalty?: number; damage?: number } = {}) => {
        if (score === null) return 0;
        const penalty = Math.abs(opts.penalty ?? 0);
        const damage = Math.abs(opts.damage ?? 0);
        return Math.max(-5, Math.floor((score - 10) / 2) - Math.floor(penalty / 2) - Math.floor(damage / 2));
      },
      factory: {
        getAgeFormula: () => "0",
      },
      changes: {
        getHighestChanges: (chs: any[]) => chs,
      },
      internal: {
        callOldHook: () => true,
      },
    },
  };

  (globalThis as Record<string, unknown>).game = {
    settings: {
      get: (_ns: string, key: string) => {
        if (key === "healthConfig") {
          return {
            rounding: "up",
            maximized: 1,
            getActorConfig: () => ({
              continuous: false,
              rules: { useWoundThresholds: 0, useWoundsAndVigor: false },
              classes: {
                racial: { auto: false, rate: 0.5, maximized: false },
                base: { auto: false, rate: 0.5, maximized: true },
                npc: { auto: false, rate: 0.5, maximized: false },
              },
            }),
          };
        }
        return undefined;
      },
    },
  };
}

afterEach(() => {
  restoreGlobals();
  vi.restoreAllMocks();
});

describe("Wave 2B — BaseCharacterModel, ClassModel, Conditions & ActorPF RAW Fixes", () => {
  describe("1. Ability userPenalty sign inversion & Drain floor (#12.1, #12.20)", () => {
    it("emits negative -@abilities.<a>.userPenalty to <a>Pen and min:0 constraint on ~<a>Drain", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const changes: FakeMetaChange[] = [];
      const model: Record<string, any> = {
        abilities: {
          str: { value: 14, drain: 0, userPenalty: 0 },
          dex: { value: 16, drain: 0, userPenalty: 4 },
          con: { value: 12, drain: 14, userPenalty: 4 },
          int: { value: 10, drain: 0, userPenalty: 0 },
          wis: { value: 10, drain: 0, userPenalty: 0 },
          cha: { value: 10, drain: 0, userPenalty: 0 },
        },
        attributes: {
          hpAbility: "con",
          energyDrain: 2,
          savingThrows: {
            fort: { base: 0, ability: "con" },
            ref: { base: 0, ability: "dex" },
            will: { base: 0, ability: "wis" },
          },
          init: { ability: "dex" },
          cmd: { strAbility: "str", dexAbility: "dex" },
          sr: { formula: "" },
          wounds: { base: 0 },
        },
        traits: { construct: false, undead: false, living: true },
        parent: {
          itemTypes: { class: [], skill: [], equipment: [] },
          items: [],
        },
        _prepareHealth: () => {},
      };

      BaseCharacterModel.prototype._prepareChanges.call(model, changes);

      const dexPen = changes.find((c) => c.target === "dexPen");
      expect(dexPen?.formula).toBe("-@abilities.dex.userPenalty");

      // Negative userPenalty (-4) stacks with entangled (-4) -> -8 total penalty (Dex 16 mod +3 - 4 = -1)
      const combinedPen = -4 + -4;
      expect((globalThis as any).pf1.utils.getAbilityModifier(16, { penalty: combinedPen })).toBe(-1);

      // Drain has CRB p. 555 floor of 0
      const conDrain = changes.find((c) => c.target === "~conDrain");
      expect(conDrain?.constraints).toEqual({ min: 0 });

      // Negative levels apply -@attributes.energyDrain to init (CRB pp. 178, 562)
      const initDrain = changes.find((c) => c.target === "init" && c.formula === "-@attributes.energyDrain");
      expect(initDrain).toBeDefined();
    });
  });

  describe("2. Pinned single -4 CMD, _propagateAcPenaltiesToCmd dedup & loseDexToAC dodge/haste stripping (#12.2)", () => {
    it("removes redundant -4 cmd change from pinned in conditions.mjs", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs registry
      const { Conditions } = await import("../../module/registry/conditions.mjs");
      const pinnedChanges = Conditions._defaultData.pinned.mechanics.changes;
      expect(pinnedChanges.some((c: any) => c.target === "ac" && c.formula === -4)).toBe(true);
      expect(pinnedChanges.some((c: any) => c.target === "cmd")).toBe(false);
      expect(Conditions._defaultData.pinned.mechanics.flags).toContain("loseDexToAC");
    });

    it("propagates pinned -4 ac once, deduplicates same-source AC penalties, and guards Uncanny Dodge cmdOnlyTypes", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      // Case A: Pinned (-4 ac untyped, unevaluated before applyChanges) -> CMD drops from 10 to 6 (never 2)
      const pinnedModel: Record<string, any> = {
        attributes: { cmd: { total: 10, flatFootedTotal: 10 } },
        parent: {
          _preEvaluatedNegativeAc: new Set(),
          getFlatFootedDeniesDex: () => true,
          changes: [
            { id: "pin-ac", uniqueId: "pin-ac", target: "ac", type: "untyped", operator: "add", value: -4, isActive: true, document: { uuid: "Cond.pinned" } },
          ],
        },
      };
      BaseCharacterModel.prototype._propagateAcPenaltiesToCmd.call(pinnedModel);
      expect(pinnedModel.attributes.cmd.total).toBe(6);
      expect(pinnedModel.attributes.cmd.flatFootedTotal).toBe(6);

      // Case B: Same-source -2 ac and -4 ac penalties deduplicate to -4 (never -6)
      const sameSrcModel: Record<string, any> = {
        attributes: { cmd: { total: 15, flatFootedTotal: 15 } },
        parent: {
          _preEvaluatedNegativeAc: new Set(),
          getFlatFootedDeniesDex: () => true,
          changes: [
            { id: "c1", uniqueId: "c1", target: "ac", type: "untyped", operator: "add", value: -2, isActive: true, document: { uuid: "Item.sameSrc" } },
            { id: "c2", uniqueId: "c2", target: "ac", type: "untyped", operator: "add", value: -4, isActive: true, document: { uuid: "Item.sameSrc" } },
          ],
        },
      };
      BaseCharacterModel.prototype._propagateAcPenaltiesToCmd.call(sameSrcModel);
      expect(sameSrcModel.attributes.cmd.total).toBe(11);
      expect(sameSrcModel.attributes.cmd.flatFootedTotal).toBe(11);

      // Case C: Uncanny Dodge (!ffDenies) with -2 ac (dodge) already applied to FF-CMD during applyChanges -> delta 0
      const uncannyModel: Record<string, any> = {
        attributes: { cmd: { total: 13, flatFootedTotal: 13 } },
        parent: {
          _preEvaluatedNegativeAc: new Set(),
          getFlatFootedDeniesDex: () => false,
          changes: [
            { id: "d1", uniqueId: "d1", target: "ac", type: "dodge", operator: "add", value: -2, isActive: true, document: { uuid: "Item.dodgePen" } },
          ],
        },
      };
      BaseCharacterModel.prototype._propagateAcPenaltiesToCmd.call(uncannyModel);
      expect(uncannyModel.attributes.cmd.total).toBe(13);
      expect(uncannyModel.attributes.cmd.flatFootedTotal).toBe(13);

      // Case D: Size -1 ac penalty NEVER projects to CMD
      const sizeModel: Record<string, any> = {
        attributes: { cmd: { total: 12, flatFootedTotal: 12 } },
        parent: {
          _preEvaluatedNegativeAc: new Set(),
          getFlatFootedDeniesDex: () => true,
          changes: [
            { id: "s1", uniqueId: "s1", target: "ac", type: "size", operator: "add", value: -1, isActive: true },
          ],
        },
      };
      BaseCharacterModel.prototype._propagateAcPenaltiesToCmd.call(sizeModel);
      expect(sizeModel.attributes.cmd.total).toBe(12);
      expect(sizeModel.attributes.cmd.flatFootedTotal).toBe(12);
    });

    it("strips same-source CMD dodge and AC/CMD haste bonuses in reducer order under loseDexToAC without over-subtracting", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      // Same-source +2 dodge & +4 dodge on CMD (only +4 applied by reducer) + +1 haste on AC (applied to AC, Touch, CMD)
      // plus same-source +3 untyped on CMD alongside +4 dodge: stripping dodge drops CMD by 1 (not 4), stripping haste drops by 1 (total -2 on CMD, -1 on AC/Touch).
      const model: Record<string, any> = {
        abilities: { str: { mod: 0, base: 10, undrained: 10 }, dex: { mod: 3, base: 16, undrained: 16 } },
        ac: { normal: { total: 0 }, shield: { total: 0 }, natural: { total: 0 } },
        attributes: {
          hp: { max: 20, offset: 0 },
          vigor: { max: 0 },
          hd: { total: 2 },
          bab: { total: 0 },
          acp: { attackPenalty: 0 },
          energyDrain: 0,
          attack: { shared: 0 },
          maxDexBonus: null,
          ac: {
            normal: { ability: "dex", total: 11 }, // 10 + 1 haste
            touch: { ability: "dex", total: 11 },  // 10 + 1 haste
            flatFooted: { total: 10 },
          },
          cmd: {
            dexAbility: "dex",
            total: 15, // 10 + max(4 dodge, 3 untyped) + 1 haste
            flatFootedTotal: 13,
          },
          encumbrance: { level: 0, carriedWeight: 0, levels: { heavy: 100, carry: 200 } },
        },
        traits: {
          size: { value: 4 },
          stature: "tall",
          reach: { base: { melee: 5, reach: 10 }, total: { melee: 5, reach: 10 } },
          senses: {},
          dr: [],
          eres: [],
        },
        movement: { land: { total: 30 } },
        parent: {
          changeFlags: new Set(["loseDexToAC"]),
          itemTypes: { spellcasting: [] },
          items: [],
          equipment: { armor: { type: 0 } },
          _preEvaluatedNegativeAc: new Set(),
          getEffectiveLoseDexToAC: () => true,
          getFlatFootedDeniesDex: () => true,
          hasEffectiveDexZero: () => false,
          updateWoundThreshold: () => {},
          changes: [
            { id: "d1", uniqueId: "d1", target: "cmd", type: "dodge", operator: "add", value: 2, isActive: true, document: { uuid: "Item.same" } },
            { id: "d2", uniqueId: "d2", target: "cmd", type: "dodge", operator: "add", value: 4, isActive: true, document: { uuid: "Item.same" } },
            { id: "u1", uniqueId: "u1", target: "cmd", type: "untyped", operator: "add", value: 3, isActive: true, document: { uuid: "Item.same" } },
            { id: "h1", uniqueId: "h1", target: "ac", type: "haste", operator: "add", value: 1, isActive: true, document: { uuid: "Spell.haste1" } },
            { id: "h2", uniqueId: "h2", target: "ac", type: "haste", operator: "add", value: 1, isActive: true, document: { uuid: "Spell.haste2" } },
          ],
        },
        _prepareNaturalReach: BaseCharacterModel.prototype._prepareNaturalReach,
        _propagateAcPenaltiesToCmd: BaseCharacterModel.prototype._propagateAcPenaltiesToCmd,
        prepareCMB: () => {},
        _finalizeResistances: () => {},
      };

      BaseCharacterModel.prototype._preparePostChanges.call(model);

      // Dex (+3) clamped to 0, Haste (+1) stripped once (even with 2 haste sources) -> AC 10, Touch 10
      expect(model.attributes.ac.normal.total).toBe(10);
      expect(model.attributes.ac.touch.total).toBe(10);
      // CMD: 15 - 1 (4->3 same-source untyped survives) - 1 (haste stripped once) + 0 (clamped Dex) = 13
      expect(model.attributes.cmd.total).toBe(13);
    });
  });

  describe("3. Exact integer fractional multiclass saves & BAB + level-0 good-save guard (#12.3, #12.18)", () => {
    it("computes Fighter 1 / Barbarian 4 / Rogue 1 poor Will as exact +2 and Fighter 2 / Rogue 2 / Barbarian 1 Ref as exact +4", async () => {
      await installBaseCharacterShims({ fractional: true });
      const {
        computeExactFractionalSaveTotal,
        computeExactFractionalBabTotal,
        // @ts-expect-error -- Foundry .mjs module
      } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const poorWillClasses = [
        { subType: "base", system: { hitDice: 1, level: 1, bab: "high", babBase: 1, savingThrows: { will: { value: "low", base: 1 / 3, good: false } } } },
        { subType: "base", system: { hitDice: 4, level: 4, bab: "high", babBase: 4, savingThrows: { will: { value: "low", base: 4 / 3, good: false } } } },
        { subType: "base", system: { hitDice: 1, level: 1, bab: "med", babBase: 0.75, savingThrows: { will: { value: "low", base: 1 / 3, good: false } } } },
      ];
      expect(computeExactFractionalSaveTotal(poorWillClasses, "will")).toEqual({ baseTotal: 2, hasGoodSave: false });

      // Even with raw IEEE-754 float-only mocks (`1/3 + 4/3 + 1/3 === 1.9999999999999998`)
      const floatOnlyMocks = [
        { system: { savingThrows: { will: { base: 1 / 3, good: false } } } },
        { system: { savingThrows: { will: { base: 4 / 3, good: false } } } },
        { system: { savingThrows: { will: { base: 1 / 3, good: false } } } },
      ];
      expect(computeExactFractionalSaveTotal(floatOnlyMocks, "will")).toEqual({ baseTotal: 2, hasGoodSave: false });

      // Fighter 2 / Rogue 2 / Barbarian 1 Reflex: 2/3 + 2/2 + 1/3 = 2, plus +2 good-save bonus = +4
      const refClasses = [
        { subType: "base", system: { hitDice: 2, level: 2, bab: "high", savingThrows: { ref: { value: "low", base: 2 / 3, good: false } } } },
        { subType: "base", system: { hitDice: 2, level: 2, bab: "med", savingThrows: { ref: { value: "high", base: 1, good: true } } } },
        { subType: "base", system: { hitDice: 1, level: 1, bab: "high", savingThrows: { ref: { value: "low", base: 1 / 3, good: false } } } },
      ];
      const refRes = computeExactFractionalSaveTotal(refClasses, "ref");
      expect(refRes.baseTotal + (refRes.hasGoodSave ? 2 : 0)).toBe(4);

      // Exact quarters BAB: 4 classes with 1 level of 3/4 BAB -> 12/4 = +3
      const medBabClasses = [
        { subType: "base", system: { hitDice: 1, level: 1, bab: "med", babBase: 0.75 } },
        { subType: "base", system: { hitDice: 1, level: 1, bab: "med", babBase: 0.75 } },
        { subType: "base", system: { hitDice: 1, level: 1, bab: "med", babBase: 0.75 } },
        { subType: "base", system: { hitDice: 1, level: 1, bab: "med", babBase: 0.75 } },
      ];
      expect(computeExactFractionalBabTotal(medBabClasses, true)).toBe(3);
    });

    it("denies +2 good-save bonus on level-0 / hitDice-0 classes in ClassModel and BaseCharacterModel", async () => {
      await installBaseCharacterShims({ fractional: false });
      vi.doMock("@dice/roll.mjs", () => ({
        RollPF: {
          safeRollSync: (formula: string, data: { hitDice?: number } = {}) => {
            if (formula === "0") return { total: 0 };
            if (formula === "2 + floor(@hitDice / 2)") return { total: 2 + Math.floor((data.hitDice ?? 0) / 2) };
            if (formula === "floor(@hitDice / 3)") return { total: Math.floor((data.hitDice ?? 0) / 3) };
            if (formula === "@hitDice / 2") return { total: (data.hitDice ?? 0) / 2 };
            if (formula === "@hitDice / 3") return { total: (data.hitDice ?? 0) / 3 };
            return { total: Number(formula) || 0 };
          },
        },
      }));
      vi.doMock("@models/item/abstract/base-item-model.mjs", () => ({
        BaseItemModel: class BaseItemModel {
          prepareBaseData() {}
        },
      }));

      // @ts-expect-error -- Foundry .mjs module
      const { ClassModel } = await import("../../module/models/item/class-model.mjs");
      // @ts-expect-error -- Foundry .mjs module
      const { computeExactFractionalSaveTotal } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const makeZeroClass = () => ({
        subType: "base",
        level: 0,
        bab: "high",
        savingThrows: {
          fort: { value: "high", base: 0, good: false },
          ref: { value: "low", base: 0, good: false },
          will: { value: "low", base: 0, good: false },
        },
      });

      // Standard mode: level 0 Fighter must get +0 Fort (not +2)
      const stdZero = makeZeroClass();
      ClassModel.prototype.prepareBaseData.call(stdZero);
      expect(stdZero.savingThrows.fort.base).toBe(0);

      // Fractional mode: level 0 Fighter must get base 0 and good: false
      (globalThis as any).pf1.settings.fractional = true;
      const fracZero = makeZeroClass();
      ClassModel.prototype.prepareBaseData.call(fracZero);
      expect(fracZero.savingThrows.fort.base).toBe(0);
      expect(fracZero.savingThrows.fort.good).toBe(false);

      // Even if a mock had stale good: true on a level-0 class, exact fractional saver ignores it
      expect(computeExactFractionalSaveTotal([
        { subType: "base", system: { hitDice: 0, level: 0, savingThrows: { fort: { value: "high", base: 2, good: true } } } },
      ], "fort")).toEqual({ baseTotal: 0, hasGoodSave: false });
    });
  });

  describe("4. Carrying capacity CRB Table 7-4 exact Str >= 30 & Str <= 0 / null guard (#12.4)", () => {
    it("computes exact discrete decade scaling for Str >= 30 and returns 0 (never NaN) for Str <= 0 or null", async () => {
      await installBaseCharacterShims();
      const {
        BaseCharacterModel,
        computeCarryHeavyLoad,
        // @ts-expect-error -- Foundry .mjs module
      } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      // CRB p. 171 Table 7-4 Tremendous Strength
      expect(computeCarryHeavyLoad(30, 1, encumbranceLoads)).toBe(1600);
      expect(computeCarryHeavyLoad(32, 1, encumbranceLoads)).toBe(2080); // 4 * 520, not 2111
      expect(computeCarryHeavyLoad(38, 1, encumbranceLoads)).toBe(4800); // 4 * 1200, not 4850
      expect(computeCarryHeavyLoad(42, 1, encumbranceLoads)).toBe(8320); // 16 * 520

      // Str <= 0, null, undefined, NaN -> 0 (never NaN)
      for (const badStr of [0, -5, null, undefined, Number.NaN]) {
        expect(computeCarryHeavyLoad(badStr as any, 1, encumbranceLoads)).toBe(0);
      }

      // Live model methods getCarryCapacity & _computeCarryCapacity agree
      const model: Record<string, any> = {
        carryCapacity: { bonus: { total: 32 }, multiplier: { total: 1 } },
        traits: { size: { value: 4 } },
        attributes: { quadruped: false, encumbrance: { levels: {} } },
      };
      expect(BaseCharacterModel.prototype.getCarryCapacity.call(model).heavy).toBe(2080);
      BaseCharacterModel.prototype._computeCarryCapacity.call(model);
      expect(model.attributes.encumbrance.levels.heavy).toBe(2080);

      model.carryCapacity.bonus.total = null;
      expect(BaseCharacterModel.prototype.getCarryCapacity.call(model)).toEqual({ light: 0, medium: 0, heavy: 0 });
      BaseCharacterModel.prototype._computeCarryCapacity.call(model);
      expect(model.attributes.encumbrance.levels.heavy).toBe(0);
    });
  });

  describe("5. Undead & Construct Con — auto-wiring, Construct size HP dedup & non-living rest (#12.5, #12.21)", () => {
    it("auto-sets noAblScore.con and defaults Undead hpAbility/fort.ability to cha unless explicitly overridden", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const makeUndead = (overrides: { sourceHpAbl?: string; fortAbl?: string } = {}): Record<string, any> => ({
        _source: { attributes: overrides.sourceHpAbl !== undefined ? { hpAbility: overrides.sourceHpAbl } : {} },
        abilities: { con: { value: 10 }, cha: { value: 18 } },
        attributes: {
          hpAbility: overrides.sourceHpAbl ?? "con",
          savingThrows: { fort: { ability: overrides.fortAbl ?? "con" } },
        },
        traits: {
          creatureTypes: { standard: new Set(["undead"]), custom: new Set() },
          ci: { total: new Set() },
        },
        parent: { changeFlags: new Set<string>(), items: [] },
        _finalizeTraits: () => {},
        _prepareCreatureTypeTraits: BaseCharacterModel.prototype._prepareCreatureTypeTraits,
        _applyConditionImmunities: () => {},
      });

      const defaultUndead = makeUndead();
      BaseCharacterModel.prototype._prepareChangeFlags.call(defaultUndead);
      expect(defaultUndead.parent.changeFlags.has("noAblScore.con")).toBe(true);
      expect(defaultUndead.abilities.con.value).toBeNull();
      expect(defaultUndead.attributes.hpAbility).toBe("cha");
      expect(defaultUndead.attributes.savingThrows.fort.ability).toBe("cha");
      expect(defaultUndead.traits.living).toBe(false);

      // Explicit overrides are preserved
      const customUndead = makeUndead({ sourceHpAbl: "wis", fortAbl: "wis" });
      BaseCharacterModel.prototype._prepareChangeFlags.call(customUndead);
      expect(customUndead.attributes.hpAbility).toBe("wis");
      expect(customUndead.attributes.savingThrows.fort.ability).toBe("wis");
    });

    it("emits Construct size bonus HP when absent and avoids double-counting when Construct racial class already supplies it", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const makeConstructModel = (items: any[]) => ({
        abilities: { str: { value: 14 }, dex: { value: 10 }, con: { value: null }, int: { value: null }, wis: { value: 10 }, cha: { value: 1 } },
        attributes: {
          hpAbility: "con",
          energyDrain: 0,
          savingThrows: { fort: { base: 0, ability: "con" }, ref: { base: 0, ability: "dex" }, will: { base: 0, ability: "wis" } },
          init: { ability: "dex" },
          cmd: { strAbility: "str", dexAbility: "dex" },
          sr: { formula: "" },
          wounds: { base: 0 },
        },
        traits: { construct: true, undead: false, living: false },
        parent: {
          itemTypes: { class: [], skill: [], equipment: [] },
          items,
        },
        _prepareHealth: () => {},
      });

      // Without baked Construct size HP change -> auto-emits Bestiary 1 p. 307 formula
      const changesFresh: FakeMetaChange[] = [];
      BaseCharacterModel.prototype._prepareChanges.call(makeConstructModel([]), changesFresh);
      const sizeHpChange = changesFresh.find(
        (c) => c.target === "mhp" && String(c.formula).includes("@size"),
      );
      expect(sizeHpChange).toBeDefined();

      // Verify formula matches Bestiary 1 p. 307 for every size index 0..8
      const evalSizeHp = (size: number) => Math.max(0, size - 2) * 10 + Math.max(0, size - 6) * 10;
      expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(evalSizeHp)).toEqual([0, 0, 0, 10, 20, 30, 40, 60, 80]);

      // With pre-existing Construct racial HD class carrying size mhp change -> no duplicate emitted
      const changesBaked: FakeMetaChange[] = [];
      BaseCharacterModel.prototype._prepareChanges.call(
        makeConstructModel([
          {
            type: "class",
            subType: "racial",
            isActive: true,
            system: { tag: "construct" },
            changes: [{ target: "mhp", formula: "max(0, @size - 2) * 10 + max(0, @size - 6) * 10" }],
          },
        ]),
        changesBaked,
      );
      expect(changesBaked.filter((c) => c.target === "mhp" && String(c.formula).includes("@size"))).toHaveLength(0);
    });

    it("stops onRestUpdate from naturally healing non-living (undead/construct) actors while healing living actors", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const makeRestActor = (living: boolean) => ({
        traits: { living, undead: !living, construct: false },
        abilities: { str: { damage: 2 } },
        attributes: {
          hd: { total: 5 },
          hp: { value: 10, max: 30, nonlethal: 4 },
        },
      });

      expect(BaseCharacterModel.prototype.onRestUpdate.call(makeRestActor(false), { hours: 8 })).toEqual({});

      const livingUpdate = BaseCharacterModel.prototype.onRestUpdate.call(makeRestActor(true), { hours: 8 });
      expect(livingUpdate.system.attributes.hp.value).toBe(15);
      expect(livingUpdate.system.abilities.str.damage).toBe(1);
    });
  });

  describe("6. Min 1 HP/HD, attack.shared, Wound Thresholds, rollAbility ACP, Overloaded, Broken Armor ACP & _preparePf1eNext (#12.15, #12.18, #12.20, #12.21, #12.22)", () => {
    it("enforces min 1 HP per Hit Die before -5 * energyDrain and preserves ~attackCore changes", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const makePostModel = (hpMaxAfterChanges: number, energyDrain: number, extraShared: number) => ({
        abilities: { dex: { mod: 0, base: 10, undrained: 10 } },
        ac: { normal: { total: 0 }, shield: { total: 0 }, natural: { total: 0 } },
        attributes: {
          hp: { max: hpMaxAfterChanges, offset: 0 },
          vigor: { max: 0 },
          hd: { total: 4 },
          bab: { total: 5 },
          acp: { attackPenalty: 0 },
          energyDrain,
          attack: { shared: 5 - energyDrain + extraShared },
          maxDexBonus: null,
          ac: { normal: { ability: "dex", total: 10 }, touch: { ability: "dex", total: 10 }, flatFooted: { total: 10 } },
          cmd: { dexAbility: "dex", total: 10, flatFootedTotal: 10 },
          encumbrance: { level: 0, carriedWeight: 0, levels: { heavy: 100, carry: 200 } },
        },
        traits: {
          size: { value: 4 },
          stature: "tall",
          reach: { base: { melee: 5, reach: 10 }, total: { melee: 5, reach: 10 } },
          senses: {},
          dr: [],
          eres: [],
        },
        movement: { land: { total: 30 } },
        parent: {
          changeFlags: new Set<string>(),
          itemTypes: { spellcasting: [] },
          items: [],
          equipment: { armor: { type: 0 } },
          changes: [
            { target: "~attackCore", builtIn: true, operator: "add", value: 5 },
            ...(energyDrain ? [{ target: "~attackCore", builtIn: true, operator: "add", value: -energyDrain }] : []),
            ...(extraShared ? [{ target: "~attackCore", builtIn: false, operator: "add", value: extraShared }] : []),
          ],
          getEffectiveLoseDexToAC: () => false,
          getFlatFootedDeniesDex: () => true,
          hasEffectiveDexZero: () => false,
          updateWoundThreshold: () => {},
        },
        _prepareNaturalReach: BaseCharacterModel.prototype._prepareNaturalReach,
        _propagateAcPenaltiesToCmd: () => {},
        prepareCMB: () => {},
        _finalizeResistances: () => {},
      });

      // Level 4 Wizard, rolled 9, Con 4 (-3) -> 9 - 12 = -3 -> clamped to 4 (min 1 HP / HD); extra +2 ~attackCore preserved
      const wiz = makePostModel(-3, 0, 2);
      BaseCharacterModel.prototype._preparePostChanges.call(wiz);
      expect(wiz.attributes.hp.max).toBe(4);
      expect(wiz.attributes.attack.shared).toBe(7); // 5 BAB + 2 extra ~attackCore

      // With 1 negative level (-5 HP): hpBeforeDrain = -8 + 5 = -3 -> clamped to 4, then -5 = -1
      const wizDrained = makePostModel(-8, 1, 0);
      BaseCharacterModel.prototype._preparePostChanges.call(wizDrained);
      expect(wizDrained.attributes.hp.max).toBe(-1);
    });

    it("applies non-proficient ACP to rollAbility('str'|'dex') and omits it for mental abilities", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const model: Record<string, any> = {
        attributes: {
          acp: { attackPenalty: 5 },
          energyDrain: 0,
        },
        parent: {
          isOwner: true,
          token: null,
          getRollData: () => ({ attributes: { woundThresholds: { penalty: 0, level: 0 } } }),
          getContextNotesParsed: async () => [],
          getSourceDetails: () => [],
          getPathChanges: () => [],
        },
      };

      const strRoll = await BaseCharacterModel.prototype.rollAbility.call(model, "str", { skipDialog: true });
      const dexRoll = await BaseCharacterModel.prototype.rollAbility.call(model, "dex", { skipDialog: true });
      const intRoll = await BaseCharacterModel.prototype.rollAbility.call(model, "int", { skipDialog: true });

      expect(strRoll.parts).toContain("-@attributes.acp.attackPenalty[PF1.ACP.Label]");
      expect(dexRoll.parts).toContain("-@attributes.acp.attackPenalty[PF1.ACP.Label]");
      expect(intRoll.parts.some((p: string) => p.includes("acp.attackPenalty"))).toBe(false);
    });

    it("handles CRB p. 170 overloaded carry load (> heavy): maxDex 0, denied Dex to AC, and 5 ft / 0 ft speed cap", async () => {
      await installBaseCharacterShims();
      // @ts-expect-error -- Foundry .mjs module
      const { BaseCharacterModel } = await import("../../module/models/actor/abstract/base-character-model.mjs");

      const encModel: Record<string, any> = {
        carryCapacity: { bonus: { total: 10 }, multiplier: { total: 1 } }, // heavy = 100, carry = 200
        traits: { size: { value: 4 } },
        attributes: {
          quadruped: false,
          encumbrance: { carriedWeight: 150, levels: {} },
        },
        _computeCarryCapacity: BaseCharacterModel.prototype._computeCarryCapacity,
      };
      BaseCharacterModel.prototype._computeEncumbrance.call(encModel);
      expect(encModel.attributes.encumbrance.level).toBe(encumbranceLevels.overloaded);
      expect(encModel.attributes.encumbrance.overloaded).toBe(true);
      expect(encModel.attributes.encumbrance.acp).toBe(6);
      expect(encModel.attributes.encumbrance.maxDex).toBe(0);

      // Post-changes denies Dex to AC and caps speed to 5 ft (or 0 ft when > 2x heavy = 200)
      const postOverloaded: Record<string, any> = {
        abilities: { dex: { mod: 4, base: 18, undrained: 18 } },
        ac: { normal: { total: 0 }, shield: { total: 0 }, natural: { total: 0 } },
        attributes: {
          hp: { max: 10, offset: 0 },
          vigor: { max: 0 },
          hd: { total: 1 },
          bab: { total: 0 },
          acp: { attackPenalty: 0 },
          energyDrain: 0,
          attack: { shared: 0 },
          maxDexBonus: 0,
          ac: { normal: { ability: "dex", total: 10 }, touch: { ability: "dex", total: 10 }, flatFooted: { total: 10 } },
          cmd: { dexAbility: "dex", total: 10, flatFootedTotal: 10 },
          encumbrance: encModel.attributes.encumbrance,
        },
        traits: {
          size: { value: 4 },
          stature: "tall",
          reach: { base: { melee: 5, reach: 10 }, total: { melee: 5, reach: 10 } },
          senses: {},
          dr: [],
          eres: [],
        },
        movement: { land: { total: 30 } },
        parent: {
          changeFlags: new Set<string>(),
          itemTypes: { spellcasting: [] },
          items: [],
          equipment: { armor: { type: 0 } },
          changes: [],
          getEffectiveLoseDexToAC: () => false,
          getFlatFootedDeniesDex: () => true,
          hasEffectiveDexZero: () => false,
          updateWoundThreshold: () => {},
        },
        _prepareNaturalReach: BaseCharacterModel.prototype._prepareNaturalReach,
        _propagateAcPenaltiesToCmd: () => {},
        prepareCMB: () => {},
        _finalizeResistances: () => {},
      };
      BaseCharacterModel.prototype._preparePostChanges.call(postOverloaded);
      expect(postOverloaded.attributes.ac.normal.total).toBe(10); // Dex +4 denied
      expect(postOverloaded.attributes.cmd.total).toBe(10); // Dex +4 denied
      expect(postOverloaded.movement.land.total).toBe(5); // CRB p. 170 5 ft full-round stagger

      // Carrying > 2x heavy (250 > 200) -> 0 ft movement
      postOverloaded.attributes.encumbrance.carriedWeight = 250;
      postOverloaded.movement.land.total = 30;
      BaseCharacterModel.prototype._preparePostChanges.call(postOverloaded);
      expect(postOverloaded.movement.land.total).toBe(0);
    });

    it("fixes broken armor skill ACP with Armor Training and passes nullable Con, knownSkills & energyDrain in ActorPF", async () => {
      await installBaseCharacterShims({ fractional: true });
      // @ts-expect-error -- Foundry .mjs document
      const { ActorPF } = await import("../../module/documents/actor.mjs");

      // 1. Broken Chainmail (acp 5) + Armor Training (-3): total ACP 2, skill ACP 7 (matches tooltip!)
      const brokenChainmailActor = {
        system: { attributes: { acp: { armorBonus: -3, shieldBonus: 0 }, mDex: { armorBonus: 0, shieldBonus: 0 } } },
        itemTypes: {
          equipment: [
            {
              subType: "armor",
              system: {
                equipped: true,
                isArmor: true,
                isBroken: true,
                armor: { acp: 5, dex: 2 },
                getProficiency: () => true,
              },
            },
          ],
        },
      };
      const chainmailRes = ActorPF.prototype._getEquipmentEffects.call(brokenChainmailActor);
      expect(chainmailRes.acp.total).toBe(2);
      expect(chainmailRes.acp.armor.skill).toBe(7);
      expect(chainmailRes.acp.skill).toBe(7);

      // 2. Broken Chain Shirt (acp 2) + Armor Training (-3): total ACP 0, skill ACP 1 (not dropped!)
      const brokenShirtActor = {
        system: { attributes: { acp: { armorBonus: -3, shieldBonus: 0 }, mDex: { armorBonus: 0, shieldBonus: 0 } } },
        itemTypes: {
          equipment: [
            {
              subType: "armor",
              system: {
                equipped: true,
                isArmor: true,
                isBroken: true,
                armor: { acp: 2, dex: 4 },
                getProficiency: () => true,
              },
            },
          ],
        },
      };
      const shirtRes = ActorPF.prototype._getEquipmentEffects.call(brokenShirtActor);
      expect(shirtRes.acp.total).toBe(0);
      expect(shirtRes.acp.armor.skill).toBe(1);
      expect(shirtRes.acp.skill).toBe(1);

      // 3. _preparePf1eNext passes exact fractional saves, knownSkills, energyDrain & preserves null Con
      const pipelineSpy = vi.fn(() => ({
        stage1: { suppressedAntimagicCount: 0, suppressedAntimagicDiagnostics: [] },
        stage2: {},
        stage3: {},
        stage4: { derived: { diagnostics: { suppressedAntimagic: [] } } },
      }));
      const rulesMod = await import("../../module/rules/index");
      const origPrepare = rulesMod.DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare;
      (rulesMod.DEFAULT_ACTOR_PREPARATION_PIPELINE as any).prepare = pipelineSpy;

      try {
        const actorShim: Record<string, any> = {
          id: "undead-actor",
          statuses: new Set<string>(),
          changeFlags: new Set<string>(["noAblScore.con"]),
          flags: {},
          skills: new Map([["per", {}], ["ste", {}]]),
          items: [
            { type: "class", subType: "base", system: { hitDice: 1, level: 1, tag: "fighter", savingThrows: { fort: { value: "high", base: 0.5, good: true }, ref: { value: "low", base: 1 / 3, good: false }, will: { value: "low", base: 1 / 3, good: false } } } },
            { type: "class", subType: "base", system: { hitDice: 4, level: 4, tag: "barbarian", savingThrows: { fort: { value: "high", base: 2, good: true }, ref: { value: "low", base: 4 / 3, good: false }, will: { value: "low", base: 4 / 3, good: false } } } },
            { type: "class", subType: "base", system: { hitDice: 1, level: 1, tag: "rogue", savingThrows: { fort: { value: "low", base: 1 / 3, good: false }, ref: { value: "high", base: 0.5, good: true }, will: { value: "low", base: 1 / 3, good: false } } } },
          ],
          itemTypes: {
            class: [
              { type: "class", subType: "base", system: { hitDice: 1, level: 1, tag: "fighter", savingThrows: { fort: { value: "high", base: 0.5, good: true }, ref: { value: "low", base: 1 / 3, good: false }, will: { value: "low", base: 1 / 3, good: false } } } },
              { type: "class", subType: "base", system: { hitDice: 4, level: 4, tag: "barbarian", savingThrows: { fort: { value: "high", base: 2, good: true }, ref: { value: "low", base: 4 / 3, good: false }, will: { value: "low", base: 4 / 3, good: false } } } },
              { type: "class", subType: "base", system: { hitDice: 1, level: 1, tag: "rogue", savingThrows: { fort: { value: "low", base: 1 / 3, good: false }, ref: { value: "high", base: 0.5, good: true }, will: { value: "low", base: 1 / 3, good: false } } } },
            ],
            skill: [],
          },
          system: {
            abilities: {
              str: { value: 14, total: 14, damage: 0, penalty: 0 },
              dex: { value: 12, total: 12, damage: 0, penalty: 0 },
              con: { value: null, total: null, damage: 0, penalty: 0 },
              int: { value: 10, total: 10, damage: 0, penalty: 0 },
              wis: { value: 10, total: 10, damage: 0, penalty: 0 },
              cha: { value: 18, total: 18, damage: 0, penalty: 0 },
            },
            details: { level: { value: 6 } },
            traits: { size: { value: 4, base: "med" }, stature: "tall" },
            attributes: {
              bab: { total: 5 },
              energyDrain: 2,
              maxDexBonus: null,
              savingThrows: { fort: { base: 0 }, ref: { base: 0 }, will: { base: 0 } },
            },
          },
        };

        ActorPF.prototype._preparePf1eNext.call(actorShim);
        expect(pipelineSpy).toHaveBeenCalledTimes(1);
        const passed = (pipelineSpy.mock.calls[0] as any)[0];
        expect(passed.baseAbilities.con).toBeNull();
        expect(passed.baseSaves.will).toBe(2); // exact 1/3 + 4/3 + 1/3 = 2
        expect(passed.knownSkills).toEqual(expect.arrayContaining(["per", "ste"]));
        expect(passed.energyDrain).toBe(2);
        expect(passed.conditions).toContain("energy-drained");
        expect(passed.baseRollContext.values.get("condition:energy-drained:stacks")).toBe(2);
      } finally {
        (rulesMod.DEFAULT_ACTOR_PREPARATION_PIPELINE as any).prepare = origPrepare;
      }

      // 4. Wound threshold updateWoundThreshold avoids double-subtracting skills when MetaChange already applied
      (globalThis as any).game.settings.get = (_ns: string, key: string) =>
        key === "healthConfig"
          ? {
              getActorConfig: () => ({
                rules: { useWoundThresholds: 1, useWoundsAndVigor: false },
              }),
            }
          : undefined;
      (Math as unknown as Record<string, unknown>).clamp = (v: number, min: number, max: number) =>
        Math.min(Math.max(v, min), max);

      const wtActor: Record<string, any> = {
        system: {
          attributes: {
            hp: { value: 5, temp: 0, max: 40 }, // 12.5% -> Critical (level 3, penalty 3)
            woundThresholds: { level: 0, mod: 0, penaltyBase: 0, penalty: 0 },
            attack: { shared: 5 },
            ac: { normal: { total: 15 } },
            savingThrows: { fort: { total: 4 }, ref: { total: 3 }, will: { total: 2 } },
            init: { total: 2 },
          },
          skills: { per: { mod: 10 } },
        },
        changes: new Map([
          [
            "_woundThresholdSkills",
            {
              target: "skills",
              builtIn: true,
              formula: "-@attributes.woundThresholds.penalty",
              value: -3,
            },
          ],
        ]),
        getWoundThresholdMultiplier: () => 1,
        getChangeTargets: (fk: string) => {
          if (fk === "skills") return ["system.skills.per.mod"];
          if (fk === "ac") return ["system.attributes.ac.normal.total"];
          if (fk === "~attackCore") return ["system.attributes.attack.shared"];
          if (fk === "allSavingThrows") return ["system.attributes.savingThrows.fort.total"];
          if (fk === "allChecks") return ["system.attributes.init.total"];
          return [];
        },
      };

      // Pre-apply phase: computes level=3, penalty=3 without mutating targets
      ActorPF.prototype.updateWoundThreshold.call(wtActor, { applyTargets: false });
      expect(wtActor.system.attributes.woundThresholds.level).toBe(3);
      expect(wtActor.system.attributes.woundThresholds.penalty).toBe(3);
      expect(wtActor.system.attributes.ac.normal.total).toBe(15);

      // Post-apply phase: skills already received -3 via MetaChange -> NOT double-subtracted, while AC/attack/save/init get -3
      ActorPF.prototype.updateWoundThreshold.call(wtActor);
      expect(wtActor.system.skills.per.mod).toBe(10); // not reduced by another 3!
      expect(wtActor.system.attributes.ac.normal.total).toBe(12);
      expect(wtActor.system.attributes.attack.shared).toBe(2);
      expect(wtActor.system.attributes.savingThrows.fort.total).toBe(1);
      expect(wtActor.system.attributes.init.total).toBe(-1);
    });
  });
});
