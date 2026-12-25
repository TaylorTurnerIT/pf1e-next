/**
 * Wave B — Core Actor & DataModel RAW Fixes Regression Suite
 *
 * Covers every Wave B actor/model fix in strict Paizo 1PP RAW (`original_book_verified: false`):
 * 1. `Change#applyChange` (`module/models/components/change.mjs`):
 *    - `type: "penalty"` (e.g. Dexterity Mutagen `-2 wis`) initializes missing `overrideOpSet[type]`
 *      without throwing TypeError and stacks distinct-source penalties while deduplicating same-source.
 *    - `operator: "set"` with unregistered/custom `type` initializes `overrideOpSet[type]` cleanly.
 * 2. `SpellcastingModel` (`module/models/item/spellcasting-model.mjs`):
 *    - Arcanist `hybrid` spellbook separates distinct spells prepared (`preparation.max`) from
 *      daily cast slots (`max` / `casts.max` / `value`) per ACG p. 9, including Int bonus casts,
 *      domain slots, cantrip infinity, and non-overwrite of `value` by `preparation.used`.
 * 3. `ActorPF#applyDamage` & `foundry-clock-bridge.mjs` & `ClassModel`:
 *    - Mythic `Hard to Kill` (`-2 * Con` death threshold + auto-stabilize below 0 HP, MA p. 11).
 *    - RAW `Diehard` (auto-stabilize + conscious disabled/staggered below 0 HP, CRB p. 122).
 *    - Bestiary `Ferocity` (conscious staggered while still dying/bleeding 1/round, Bestiary p. 300).
 *    - Half-Orc `Orc Ferocity` (1 round conscious disabled/staggered 1/day + turn-end expiry, ARG p. 136).
 *    - `Ex` Fast Healing & Regeneration pass `mundaneHealing: true` so `bleed` is preserved and ticks.
 *    - Kineticist unhealable Burn nonlethal floor (`burnPoints * characterLevel`, OA p. 10) on healing & ticks.
 *    - `rage_first` Temp HP drain priority (PU p. 10) & Synthesist zero-Temp-HP banish flag/callback (UM p. 80).
 *    - Vigilante `avenger` (`high` BAB) vs `stalker` (`med` BAB) specialization override (`class-model.mjs`, UI p. 11).
 *    - Turn-start mutating tick undo snapshot (`turnTickUndoSnapshot`, `actor._pf1NextLastTurnTickUndo`,
 *      and compact icon-only `data-action="undoTurnTick"` button without raw `title=` or inline `style=`).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  processActorCombatTurnEnd,
  processActorCombatTurnStart,
} from "../../module/combat-next/foundry-clock-bridge.mjs";

let ActorPF: any;
let Change: any;
let SpellcastingModel: any;
let ClassModel: any;
let resolveVigilanteSpecialization: any;

const savedGlobals: Record<string, unknown> = {};
const GLOBAL_KEYS = [
  "Roll",
  "Actor",
  "Color",
  "foundry",
  "CONFIG",
  "Hooks",
  "ui",
  "game",
  "pf1",
  "_loc",
  "CONST",
];

function getProperty(obj: any, path: string): any {
  const parts = path.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setProperty(obj: any, path: string, val: any): boolean {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur[k] == null || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  cur[parts.at(-1)!] = val;
  return true;
}

beforeAll(async () => {
  const g = globalThis as Record<string, any>;
  for (const k of GLOBAL_KEYS) savedGlobals[k] = g[k];

  class StubRoll {
    formula: string;
    total = 0;
    constructor(formula: string, rollData: Record<string, any> = {}) {
      this.formula = String(formula);
      const expr = this.formula
        .replaceAll(/@level\b/g, String(rollData.level ?? 0))
        .replaceAll(/@hitDice\b/g, String(rollData.hitDice ?? 0));
      if (/^[0-9+\-*/().\s]+$/.test(expr)) {
        // Safe numeric test evaluator for static formulas
        this.total = Number(new Function(`"use strict"; return (${expr});`)());
      } else if (/^floor\(\s*([0-9+\-*/().\s]+)\s*\)$/.test(expr)) {
        const inner = /^floor\(\s*([0-9+\-*/().\s]+)\s*\)$/.exec(expr)![1]!;
        this.total = Math.floor(Number(new Function(`"use strict"; return (${inner});`)()));
      } else {
        const n = Number(expr);
        this.total = Number.isFinite(n) ? n : 0;
      }
    }
    evaluateSync() { return this; }
    async evaluate() { return this; }
  }

  class StubField {
    options: Record<string, any>;
    constructor(options: Record<string, any> = {}) {
      this.options = options;
    }
  }
  class StubDataModel {
    schema = { fields: {} };
    constructor(data: Record<string, any> = {}, options: Record<string, any> = {}) {
      Object.assign(this, data);
      if (options.parent !== undefined) (this as any).parent = options.parent;
    }
    getNearestDocument() { return (this as any).parent ?? null; }
    prepareBaseData() {}
    prepareDerivedData() {}
    static defineSchema() { return {}; }
    static migrateData(source: any) { return source; }
  }
  class StubDocument {}

  g.Roll = StubRoll;
  g.Actor = StubDocument;
  g.Color = { from: (hex: string) => ({ hex, multiply: () => hex, multiplyScalar: () => hex }) };
  g.CONST = { SORT_INTEGER_DENSITY: 100000 };
  g.foundry = {
    abstract: { DataModel: StubDataModel, TypeDataModel: StubDataModel },
    documents: {
      Actor: StubDocument,
      Item: StubDocument,
      ActiveEffect: StubDocument,
      RegionDocument: StubDocument,
      Combat: StubDocument,
    },
    data: {
      fields: {
        StringField: StubField,
        NumberField: StubField,
        BooleanField: StubField,
        SchemaField: StubField,
        SetField: StubField,
        ArrayField: StubField,
        ObjectField: StubField,
        TypedObjectField: StubField,
        HTMLField: StubField,
      },
      operators: {},
    },
    dice: { Roll: StubRoll },
    utils: {
      Collection: Map,
      deepClone: <T>(v: T): T => structuredClone(v),
      mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => Object.assign({}, a, b),
      getProperty,
      setProperty,
      isEmpty: (o: any) => !o || Object.keys(o).length === 0,
      randomID: () => "testid01",
      logCompatibilityWarning: vi.fn(),
    },
  };
  g.CONFIG = { Dice: { rolls: [] }, statusEffects: [] };
  g.Hooks = { call: vi.fn(() => true), callAll: vi.fn(), on: vi.fn(), once: vi.fn() };
  g.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
  g.game = {
    user: { id: "gm-1", isGM: true, isActiveGM: true },
    combat: { round: 2, turn: 0 },
    time: { worldTime: 12 },
    settings: {
      get: (_ns: string, key: string) => {
        if (key === "healthConfig") {
          return {
            getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }),
            getClassHD: () => ({ auto: true }),
          };
        }
        if (key === "dualHeal") return true;
        if (key === "autoApplyDamage") return true;
        return false;
      },
    },
    i18n: { localize: (s: string) => s, format: (s: string) => s, has: () => false },
  };
  g._loc = (key: string) => key;
  // @ts-expect-error -- Foundry .mjs runtime module
  const pf1Config = await import("../../module/config.mjs");

  g.pf1 = {
    registry: { damageTypes: new Map() },
    config: {
      stackingBonusTypes: pf1Config.stackingBonusTypes,
      acBuffTargets: new Set(["ac", "aac", "sac", "nac", "tac", "ffac"]),
      spellcasting: pf1Config.spellcasting,
      casterProgression: pf1Config.casterProgression,
      classBAB: pf1Config.classBAB,
      classBABFormulas: pf1Config.classBABFormulas,
      classFractionalBABFormulas: pf1Config.classFractionalBABFormulas,
      classSavingThrows: pf1Config.classSavingThrows,
      classSavingThrowFormulas: pf1Config.classSavingThrowFormulas,
      classFractionalSavingThrowFormulas: pf1Config.classFractionalSavingThrowFormulas,
      savingThrows: pf1Config.savingThrows,
      classTypes: pf1Config.classTypes,
      baseSpellDC: "10 + @sl + @ablMod",
      woundThresholdChangeTargets: [],
      abilities: { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" },
      hitDieProgression: {},
    },
    settings: { fractional: false },
    models: {
      fields: { FormulaField: StubField },
      components: {},
    },
    utils: {
      internal: { callOldHook: vi.fn(() => true), callHook: vi.fn() },
      getAbilityModifier: (score: number | null, opts?: { damage?: number; penalty?: number }) => {
        if (score === null) return 0;
        const dmg = Math.abs(opts?.damage ?? 0);
        const pen = Math.abs(opts?.penalty ?? 0);
        return Math.floor((score - 10) / 2) - Math.floor(dmg / 2) - Math.floor(pen / 2);
      },
      calculateRange: () => [25],
    },
  };

  // @ts-expect-error -- Foundry .mjs runtime module
  ({ ActorPF } = await import("../../module/documents/actor.mjs"));
  // @ts-expect-error -- Foundry .mjs runtime module
  ({ Change } = await import("../../module/models/components/change.mjs"));
  // @ts-expect-error -- Foundry .mjs runtime module
  ({ SpellcastingModel } = await import("../../module/models/item/spellcasting-model.mjs"));
  // @ts-expect-error -- Foundry .mjs runtime module
  ({ ClassModel, resolveVigilanteSpecialization } = await import("../../module/models/item/class-model.mjs"));
});

afterAll(() => {
  const g = globalThis as Record<string, any>;
  for (const k of GLOBAL_KEYS) {
    if (savedGlobals[k] === undefined) delete g[k];
    else g[k] = savedGlobals[k];
  }
});

/** Builds a realistic mock ActorPF wired directly to `ActorPF.prototype.applyDamage`. */
function createLiveApplyDamageActor(opts: {
  id?: string;
  name?: string;
  hp: number;
  maxHp: number;
  temp?: number;
  nonlethal?: number;
  con?: number;
  conMod?: number;
  level?: number;
  mythicTier?: number;
  statuses?: string[];
  items?: any[];
  classes?: Record<string, any>;
  flags?: Record<string, any>;
  regen?: string;
  fastHealing?: string;
}) {
  const statuses = new Set<string>(opts.statuses ?? []);
  const flags: Record<string, any> = structuredClone(opts.flags ?? {});
  const conScore = opts.con ?? 14;
  const actor: Record<string, any> = {
    id: opts.id ?? "actor-1",
    uuid: `Actor.${opts.id ?? "actor-1"}`,
    name: opts.name ?? "Test Actor",
    type: "character",
    hasPlayerOwner: true,
    isOwner: true,
    statuses,
    flags,
    items: opts.items ?? [],
    classes: opts.classes ?? {},
    effects: [],
    temporaryEffects: [],
    system: {
      abilities: {
        con: { total: conScore, value: conScore, mod: opts.conMod ?? Math.floor((conScore - 10) / 2), damage: 0 },
      },
      attributes: {
        hp: {
          value: opts.hp,
          max: opts.maxHp,
          temp: opts.temp ?? 0,
          nonlethal: opts.nonlethal ?? 0,
        },
        hd: { total: opts.level ?? 5 },
        energyDrain: 0,
      },
      details: {
        level: { value: opts.level ?? 5 },
        ...(opts.mythicTier !== undefined ? { mythicTier: opts.mythicTier } : {}),
      },
      traits: {
        regen: opts.regen ?? "",
        fastHealing: opts.fastHealing ?? "",
        creatureTypes: { total: ["humanoid"] },
      },
    },
    getFlag(ns: string, key: string) {
      return this.flags?.[ns]?.[key];
    },
    update: vi.fn(async function (this: any, patch: Record<string, any>) {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "system.attributes.hp.value") this.system.attributes.hp.value = v;
        else if (k === "system.attributes.hp.temp") this.system.attributes.hp.temp = v;
        else if (k === "system.attributes.hp.nonlethal") this.system.attributes.hp.nonlethal = v;
        else if (k === "flags.pf1-next.-=bleedAmount") {
          if (this.flags?.["pf1-next"]) delete this.flags["pf1-next"].bleedAmount;
        } else if (k === "flags.pf1-next.-=tempHpSources") {
          if (this.flags?.["pf1-next"]) delete this.flags["pf1-next"].tempHpSources;
        } else if (k === "flags.pf1-next.tempHpSources") {
          this.flags["pf1-next"] ??= {};
          this.flags["pf1-next"].tempHpSources = structuredClone(v);
        } else if (k.startsWith("flags.pf1-next.tempHpSources.-=")) {
          const delKey = k.slice("flags.pf1-next.tempHpSources.-=".length);
          if (this.flags?.["pf1-next"]?.tempHpSources) {
            delete this.flags["pf1-next"].tempHpSources[delKey];
          }
        } else if (k.startsWith("flags.pf1-next.")) {
          const sub = k.slice("flags.pf1-next.".length);
          this.flags["pf1-next"] ??= {};
          if (sub.startsWith("-=")) {
            delete this.flags["pf1-next"][sub.slice(2)];
          } else {
            setProperty(this.flags["pf1-next"], sub, v);
          }
        }
      }
      return this;
    }),
    setConditions: vi.fn(async function (this: any, conds: Record<string, boolean>) {
      for (const [k, enabled] of Object.entries(conds)) {
        if (enabled) this.statuses.add(k);
        else this.statuses.delete(k);
      }
      return this;
    }),
    setCondition: vi.fn(async function (this: any, cond: string, enabled: boolean) {
      if (enabled) this.statuses.add(cond);
      else this.statuses.delete(cond);
      return this;
    }),
    resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
    applyDamage: ActorPF.prototype.applyDamage,
  };
  return actor;
}

describe("Wave B Fix 1 — Change#applyChange penalty & custom type initialization", () => {
  function makeAbilityActor(wisScore = 14) {
    return {
      system: {
        abilities: {
          wis: { total: wisScore, value: wisScore, mod: Math.floor((wisScore - 10) / 2), damage: 0, penalty: 0 },
        },
      },
      changeFlags: new Set<string>(),
      statuses: new Set<string>(),
      changeOverrides: {
        "system.abilities.wis.total": {
          // Intentionally omit "penalty" and custom keys (matches live pf1.config.bonusTypes)
          add: {
            untyped: { value: null },
            enhancement: { value: null },
            alchemical: { value: null },
          },
          set: {
            untyped: { value: null },
          },
        },
      },
      getRollData: () => ({}),
      getChangeTargets: () => ["system.abilities.wis.total"],
    };
  }

  function makeChange(opts: {
    id: string;
    value: number;
    type: string;
    operator?: "add" | "set";
    sourceUuid: string;
  }) {
    const ch = new Change(
      {
        _id: opts.id,
        formula: String(opts.value),
        value: opts.value,
        type: opts.type,
        operator: opts.operator ?? "add",
        target: "wis",
      },
      {
        parent: { id: opts.sourceUuid, uuid: opts.sourceUuid, name: opts.sourceUuid, getRollData: () => ({}) },
      },
    );
    ch.evaluate = () => {
      ch.value = opts.value;
    };
    return ch;
  }

  it("applies Vespera Dexterity Mutagen -2 wis (type: 'penalty') without throwing TypeError and updates ability mod", () => {
    const actor = makeAbilityActor(14);
    const mutagenPenalty = makeChange({
      id: "mutagen-wis",
      value: -2,
      type: "penalty",
      sourceUuid: "Item.dexterity-mutagen",
    });

    expect(() => mutagenPenalty.applyChange(actor, ["system.abilities.wis.total"])).not.toThrow();
    expect(actor.system.abilities.wis.total).toBe(12);
    expect(actor.system.abilities.wis.mod).toBe(1);
    expect((actor.changeOverrides["system.abilities.wis.total"].add as any).penalty).toEqual({ value: -2 });
  });

  it("stacks two distinct-source penalties on wis and deduplicates same-source penalties", () => {
    const actor = makeAbilityActor(16);
    const mutagenPenalty = makeChange({
      id: "mutagen-wis",
      value: -2,
      type: "penalty",
      sourceUuid: "Item.dexterity-mutagen",
    });
    const cursePenalty = makeChange({
      id: "curse-wis",
      value: -4,
      type: "penalty",
      sourceUuid: "Item.bestow-curse",
    });
    const duplicateMutagenPenalty = makeChange({
      id: "mutagen-wis-dup",
      value: -2,
      type: "penalty",
      sourceUuid: "Item.dexterity-mutagen",
    });

    mutagenPenalty.applyChange(actor, ["system.abilities.wis.total"]);
    cursePenalty.applyChange(actor, ["system.abilities.wis.total"]);
    duplicateMutagenPenalty.applyChange(actor, ["system.abilities.wis.total"]);

    expect(actor.system.abilities.wis.total).toBe(10); // 16 - 2 - 4 = 10 (duplicate same-source ignored)
    expect(actor.system.abilities.wis.mod).toBe(0);
    expect((actor.changeOverrides["system.abilities.wis.total"].add as any).penalty).toEqual({ value: -6 });
  });

  it("guards operator: 'set' when overrideOpSet lacks the Change type key", () => {
    const actor = makeAbilityActor(14);
    const setPenalty = makeChange({
      id: "set-custom",
      value: 8,
      type: "penalty",
      operator: "set",
      sourceUuid: "Item.feeblemind",
    });

    expect(() => setPenalty.applyChange(actor, ["system.abilities.wis.total"])).not.toThrow();
    expect(actor.system.abilities.wis.total).toBe(8);
    expect(actor.system.abilities.wis.mod).toBe(-1);
    expect((actor.changeOverrides["system.abilities.wis.total"].set as any).penalty).toEqual({ value: 8 });
  });
});

describe("Wave B Fix 2 — Arcanist hybrid spellbook distinct prepared vs daily cast slots (ACG p. 9)", () => {
  function runSpellbookFinalize(opts: {
    type: "hybrid" | "prepared" | "spontaneous";
    scale?: "high" | "med" | "low";
    classLevel: number;
    abilityScore: number;
    domainSlots?: number;
    initialLevelValues?: Record<number, number>;
    preparedSpells?: Array<{ level: number; max: number; domain?: boolean; slotCost?: number }>;
  }) {
    const spells = (opts.preparedSpells ?? []).map((sp, idx) => ({
      id: `sp-${idx}`,
      system: {
        profile: "primary",
        level: sp.level,
        atWill: false,
        domain: Boolean(sp.domain),
        slotCost: sp.slotCost ?? 1,
        preparation: { max: sp.max, value: sp.max },
      },
    }));
    const actor = {
      classes: { arcanist: { unlevel: opts.classLevel, level: opts.classLevel, name: "Arcanist" } },
      itemTypes: { spell: spells },
      system: {
        attributes: { hd: { total: opts.classLevel }, woundThresholds: { penalty: 0 } },
      },
    };
    const levels: Record<number, any> = {};
    for (let lv = 0; lv < 10; lv++) {
      levels[lv] = {
        value: opts.initialLevelValues?.[lv] ?? 0,
        base: 0,
      };
    }

    const model = new SpellcastingModel(
      {
        identifier: "primary",
        class: "arcanist",
        kind: "arcane",
        type: opts.type,
        scale: opts.scale ?? "high",
        ability: "int",
        cantrips: { enabled: true, limited: false },
        cl: { formula: "", class: opts.classLevel, bonus: 0, total: opts.classLevel },
        casts: { formula: "" },
        preparation: { formula: "" },
        slots: {
          auto: true,
          ability: { auto: true, formula: "" },
          domain: { formula: opts.domainSlots ?? 0 },
        },
        dc: { formula: "" },
        spellPoints: { enabled: false, offset: 0, value: 0, max: 0, maxFormula: "", restore: "" },
        levels,
        noAbilityLimit: false,
      },
      { parent: { actor } },
    );

    model.prepareBaseData();
    Object.defineProperty(model, "classLevel", { value: opts.classLevel, configurable: true });
    model.finalizeData({
      abilities: {
        int: { total: opts.abilityScore, mod: Math.floor((opts.abilityScore - 10) / 2) },
      },
      spells: { primary: {} },
    });
    return model;
  }

  it("keeps Arcanist L7 (Int 12/+1) preparation.max and daily casts/day (max/casts.max) completely distinct", () => {
    const sb = runSpellbookFinalize({
      type: "hybrid",
      classLevel: 7,
      abilityScore: 12,
      initialLevelValues: { 1: 4, 2: 3, 3: 2 },
      preparedSpells: [
        { level: 1, max: 1 },
        { level: 1, max: 1 },
        { level: 2, max: 1 },
        { level: 3, max: 1 },
      ],
    });

    // Level 0: 7 cantrips prepared, infinite casts/day
    expect(sb.levels[0].preparation.max).toBe(7);
    expect(sb.levels[0].casts.max).toBe(Infinity);
    expect(sb.levels[0].max).toBe(Infinity);

    // Level 1: 5 distinct spells prepared (NO Int bonus), 4+1 = 5 casts/day
    expect(sb.levels[1].preparation.max).toBe(5);
    expect(sb.levels[1].casts.max).toBe(5);
    expect(sb.levels[1].max).toBe(5);
    expect(sb.levels[1].preparation.used).toBe(2);
    expect(sb.levels[1].value).toBe(4); // Remaining daily casts preserved (NOT overwritten by slots.used=2!)

    // Level 2: 3 distinct spells prepared, 4 casts/day (bug previously overwrote max to 3!)
    expect(sb.levels[2].preparation.max).toBe(3);
    expect(sb.levels[2].casts.max).toBe(4);
    expect(sb.levels[2].max).toBe(4);
    expect(sb.levels[2].preparation.used).toBe(1);
    expect(sb.levels[2].value).toBe(3);

    // Level 3: 2 distinct spells prepared, 3 casts/day (bug previously overwrote max to 2!)
    expect(sb.levels[3].preparation.max).toBe(2);
    expect(sb.levels[3].casts.max).toBe(3);
    expect(sb.levels[3].max).toBe(3);
    expect(sb.levels[3].preparation.used).toBe(1);
    expect(sb.levels[3].value).toBe(2);

    // Level 4: unavailable at Arcanist L7
    expect(sb.levels[4].preparation.max).toBeNaN();
    expect(sb.levels[4].max).toBeNaN();
  });

  it("grants Arcanist Int bonus slots to daily casts (max/casts.max) without inflating preparation.max", () => {
    // Arcanist L4 with Int 18 (+4 mod -> +1 bonus 1st, +1 bonus 2nd)
    const sb = runSpellbookFinalize({
      type: "hybrid",
      classLevel: 4,
      abilityScore: 18,
      domainSlots: 1,
    });

    // L1: prep = 3 (no Int bonus), casts = 4 + 1(Int) + 1(domain) = 6
    expect(sb.levels[1].preparation.max).toBe(3);
    expect(sb.levels[1].casts.max).toBe(6);
    expect(sb.levels[1].max).toBe(6);

    // L2: prep = 1 (no Int bonus), casts = 2 + 1(Int) + 1(domain) = 4
    expect(sb.levels[2].preparation.max).toBe(1);
    expect(sb.levels[2].casts.max).toBe(4);
    expect(sb.levels[2].max).toBe(4);
  });

  it("preserves pure prepared (Wizard) slot calculations unchanged", () => {
    const sb = runSpellbookFinalize({
      type: "prepared",
      classLevel: 4,
      abilityScore: 18,
      domainSlots: 1,
      preparedSpells: [{ level: 1, max: 2 }],
    });

    // Wizard L4 Int 18 (+1 bonus L1/L2) + 1 specialist school slot:
    // L1 base 3 + 1 Int = 4 prep + 1 domain = 5 total
    expect(sb.levels[1].preparation.max).toBe(4);
    expect(sb.levels[1].max).toBe(5);
    expect(sb.levels[1].value).toBe(2); // Pure prepared tracks slots.used + domain.used in value
  });
});

describe("Wave B Fix 3 — Wired HP/Death/Diehard/Ferocity/Burn/Regen/TempHP/Vigilante & Turn-Tick Undo", () => {
  it("wires Mythic Hard to Kill (-2*Con death threshold + auto-stabilize) in ActorPF#applyDamage and clock bridge", async () => {
    const actor = createLiveApplyDamageActor({
      name: "Mythic Champion",
      hp: 10,
      maxHp: 60,
      con: 14,
      mythicTier: 1,
    });

    // Take 26 damage -> -16 HP (past -14 Con, still alive above -28 Hard to Kill threshold, auto-stabilizes!)
    const opts1: Record<string, any> = {};
    await actor.applyDamage(26, opts1);
    expect(actor.system.attributes.hp.value).toBe(-16);
    expect(opts1.hpTransition.isDead).toBe(false);
    expect(opts1.hpTransition.deathThreshold).toBe(-28);
    expect(opts1.hpTransition.autoStabilized).toBe(true);
    expect(actor.statuses.has("dead")).toBe(false);
    expect(actor.statuses.has("stable")).toBe(true);
    expect(actor.statuses.has("dying")).toBe(false);

    // Turn-start clock bridge MUST NOT mark Mythic PC dead at -16 HP or prompt Stabilize check
    const ChatMessage = { create: vi.fn(async (d: any) => d) };
    const turnRes = await processActorCombatTurnStart(actor, {
      combat: { round: 2, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(actor.statuses.has("dead")).toBe(false);
    expect(turnRes.events.some((e: any) => e.kind === "dying-stabilize-prompt")).toBe(false);

    // Another 12 damage -> -28 HP (=== -2*Con) -> now DEAD!
    const opts2: Record<string, any> = {};
    await actor.applyDamage(12, opts2);
    expect(actor.system.attributes.hp.value).toBe(-28);
    expect(opts2.hpTransition.isDead).toBe(true);
    expect(actor.statuses.has("dead")).toBe(true);
  });

  it("wires RAW Diehard (auto-stabilize + disabled/staggered below 0 HP) in ActorPF#applyDamage and clock bridge", async () => {
    const actor = createLiveApplyDamageActor({
      name: "Stalwart Fighter",
      hp: 8,
      maxHp: 45,
      con: 14,
      items: [{ type: "feat", name: "Diehard" }],
    });

    const opts: Record<string, any> = {};
    await actor.applyDamage(13, opts);
    expect(actor.system.attributes.hp.value).toBe(-5);
    expect(opts.hpTransition.lifeState).toBe("disabled");
    expect(opts.hpTransition.autoStabilized).toBe(true);
    expect(opts.hpTransition.consciousBelowZero).toBe(true);
    expect(actor.statuses.has("stable")).toBe(true);
    expect(actor.statuses.has("disabled")).toBe(true);
    expect(actor.statuses.has("staggered")).toBe(true);
    expect(actor.statuses.has("dying")).toBe(false);
    expect(actor.statuses.has("unconscious")).toBe(false);

    // Turn start skips dying stabilize check for Diehard actor
    const ChatMessage = { create: vi.fn(async (d: any) => d) };
    const turnRes = await processActorCombatTurnStart(actor, {
      combat: { round: 2, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(turnRes.events.some((e: any) => e.kind === "dying-stabilize-prompt")).toBe(false);
  });

  it("wires Bestiary Ferocity (conscious & staggered while dying/stabilizing) and Half-Orc Orc Ferocity (1 round 1/day + turn-end expiry)", async () => {
    // 1. Ferocity: stays conscious/staggered while still dying & needing Stabilize checks
    const boar = createLiveApplyDamageActor({
      id: "boar-1",
      name: "Dire Boar",
      hp: 10,
      maxHp: 40,
      con: 16,
      items: [{ type: "feat", name: "Ferocity" }],
    });
    const boarOpts: Record<string, any> = {};
    await boar.applyDamage(14, boarOpts);
    expect(boar.system.attributes.hp.value).toBe(-4);
    expect(boarOpts.hpTransition.lifeState).toBe("dying");
    expect(boarOpts.hpTransition.consciousBelowZero).toBe(true);
    expect(boar.statuses.has("dying")).toBe(true);
    expect(boar.statuses.has("staggered")).toBe(true);
    expect(boar.statuses.has("unconscious")).toBe(false);

    const ChatMessage = { create: vi.fn(async (d: any) => d) };
    const boarTurn = await processActorCombatTurnStart(boar, {
      combat: { round: 2, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(boarTurn.events.some((e: any) => e.kind === "dying-stabilize-prompt" && e.dc === 14)).toBe(true);

    // 2. Orc Ferocity: 1 round conscious disabled/staggered once/day, then expires at turn end
    const halfOrc = createLiveApplyDamageActor({
      id: "halforc-1",
      name: "Grom",
      hp: 6,
      maxHp: 35,
      con: 14,
      items: [{ type: "feat", name: "Orc Ferocity" }],
    });
    const orcOpts: Record<string, any> = {};
    await halfOrc.applyDamage(9, orcOpts);
    expect(halfOrc.system.attributes.hp.value).toBe(-3);
    expect(orcOpts.hpTransition.orcFerocityTriggered).toBe(true);
    expect(halfOrc.flags["pf1-next"].orcFerocityUsedToday).toBe(true);
    expect(halfOrc.flags["pf1-next"].orcFerocityActiveThisRound).toBe(true);
    expect(halfOrc.statuses.has("disabled")).toBe(true);
    expect(halfOrc.statuses.has("staggered")).toBe(true);
    expect(halfOrc.statuses.has("unconscious")).toBe(false);
    expect(halfOrc.statuses.has("dying")).toBe(false);

    // End of Half-Orc's bonus round: Orc Ferocity ends -> falls unconscious and begins dying!
    const endRes = await processActorCombatTurnEnd(halfOrc, {
      combat: { round: 2, turn: 0 },
      departingRound: 2,
      gameObj: (globalThis as any).game,
      ChatMessageClass: ChatMessage,
    });
    expect(endRes.events.some((e: any) => e.kind === "orc-ferocity-ended")).toBe(true);
    expect(halfOrc.flags["pf1-next"].orcFerocityActiveThisRound).toBe(false);
    expect(halfOrc.statuses.has("dying")).toBe(true);
    expect(halfOrc.statuses.has("unconscious")).toBe(true);
  });

  it("passes mundaneHealing: true on Ex Fast Healing and Regeneration ticks so bleed is NOT cleared and still ticks", async () => {
    const messages: any[] = [];
    const ChatMessage = { create: vi.fn(async (d: any) => { messages.push(d); return d; }) };

    // Fast Healing (Ex) + Bleed 4
    const fhActor = createLiveApplyDamageActor({
      id: "fh-bleed",
      name: "Bleeding Vanguard",
      hp: 30,
      maxHp: 60,
      fastHealing: "5",
      statuses: ["bleed"],
      flags: { "pf1-next": { bleedAmount: 4 } },
    });
    const fhRes = await processActorCombatTurnStart(fhActor, {
      combat: { round: 2, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });

    // +5 Fast Healing then -4 Bleed = 31 HP, AND bleed stays active!
    expect(fhActor.system.attributes.hp.value).toBe(31);
    expect(fhActor.statuses.has("bleed")).toBe(true);
    expect(fhActor.flags["pf1-next"].bleedAmount).toBe(4);
    expect(fhRes.events.some((e: any) => e.kind === "fast-healing-tick" && e.mundaneHealing === true)).toBe(true);
    expect(fhRes.events.some((e: any) => e.kind === "bleed-tick" && e.damage === 4)).toBe(true);

    // Regeneration (Ex) + Bleed 3
    const regenActor = createLiveApplyDamageActor({
      id: "regen-bleed",
      name: "Bleeding Troll",
      hp: 25,
      maxHp: 63,
      regen: "5 (acid or fire)",
      statuses: ["bleed"],
      flags: { "pf1-next": { bleedAmount: 3 } },
    });
    const regenRes = await processActorCombatTurnStart(regenActor, {
      combat: { round: 2, turn: 1 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    // +5 Regeneration then -3 Bleed = 27 HP, AND bleed stays active!
    expect(regenActor.system.attributes.hp.value).toBe(27);
    expect(regenActor.statuses.has("bleed")).toBe(true);
    expect(regenActor.flags["pf1-next"].bleedAmount).toBe(3);
    expect(regenRes.events.some((e: any) => e.kind === "regeneration-tick" && e.mundaneHealing === true)).toBe(true);
    expect(regenRes.events.some((e: any) => e.kind === "bleed-tick" && e.damage === 3)).toBe(true);

    // Contrast: Magical Cure spell (no mundaneHealing) DOES stop bleed per CRB p. 566
    const cureOpts: Record<string, any> = {};
    await fhActor.applyDamage(-6, cureOpts);
    expect(cureOpts.bleedStopped).toBe(true);
    expect(fhActor.statuses.has("bleed")).toBe(false);
    expect(fhActor.flags["pf1-next"].bleedAmount).toBeUndefined();
  });

  it("enforces Kineticist unhealable Burn nonlethal floor (burn * level) on healing and regeneration/fast-healing ticks", async () => {
    const kineticist = createLiveApplyDamageActor({
      id: "kin-1",
      name: "Klara",
      hp: 30,
      maxHp: 50,
      nonlethal: 22,
      level: 5,
      flags: {
        "pf1-next": {
          subsystemsHub: {
            kineticist: { burn: 3 }, // 3 * 5 = 15 unhealable nonlethal floor
          },
        },
      },
    });

    // Magical heal for 10: HP heals 30 -> 40, nonlethal heals 22 -> 15 (NEVER below 15!)
    const healOpts: Record<string, any> = { dualHeal: true };
    await kineticist.applyDamage(-10, healOpts);
    expect(kineticist.system.attributes.hp.value).toBe(40);
    expect(kineticist.system.attributes.hp.nonlethal).toBe(15);
    expect(healOpts.burnNonlethalFloor).toBe(15);

    // Turn-start Fast Healing 5 with occult.kineticistCurrentBurn = 2 at L5 (floor = 10)
    const kinTickActor = createLiveApplyDamageActor({
      id: "kin-2",
      name: "Aethel",
      hp: 50,
      maxHp: 50,
      nonlethal: 12,
      level: 5,
      fastHealing: "5",
      flags: {
        "pf1-next": {
          subsystemsHub: {
            occult: { kineticistCurrentBurn: 2 }, // 2 * 5 = 10 unhealable nonlethal floor
          },
        },
      },
    });
    const ChatMessage = { create: vi.fn(async (d: any) => d) };
    const tick1 = await processActorCombatTurnStart(kinTickActor, {
      combat: { round: 2, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(kinTickActor.system.attributes.hp.nonlethal).toBe(10);
    expect(tick1.events.some((e: any) => e.kind === "fast-healing-tick" && e.nonlethalHealed === 2)).toBe(true);

    // Next round at full HP and nonlethal === burn floor (10): Fast Healing does NOT heal below floor!
    const tick2 = await processActorCombatTurnStart(kinTickActor, {
      combat: { round: 3, turn: 0 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(kinTickActor.system.attributes.hp.nonlethal).toBe(10);
    expect(tick2.events.some((e: any) => e.kind === "fast-healing-tick")).toBe(false);
  });

  it("enforces rage_first Temp HP drain priority (PU p. 10) and Synthesist zero-Temp-HP banish flag & callback (UM p. 80)", async () => {
    // 1. Unchained Barbarian: Rage Temp HP drains BEFORE False Life & Aid regardless of insertion order
    const barb = createLiveApplyDamageActor({
      id: "ubarb-1",
      name: "Amiri",
      hp: 50,
      maxHp: 50,
      temp: 30,
      flags: {
        "pf1-next": {
          tempHpSources: {
            "spell:false-life": 12,
            "class:unchained-rage": 10,
            "spell:aid": 8,
          },
        },
      },
    });

    const dmgOpts: Record<string, any> = {};
    await barb.applyDamage(14, dmgOpts);
    expect(barb.system.attributes.hp.value).toBe(50);
    expect(barb.system.attributes.hp.temp).toBe(16);
    expect(dmgOpts.tempConsumedBySource).toEqual({
      "class:unchained-rage": 10,
      "spell:false-life": 4,
    });
    expect(dmgOpts.tempHpSourcesAfter).toEqual({
      "spell:false-life": 8,
      "spell:aid": 8,
    });
    expect(barb.flags["pf1-next"].tempHpSources).toEqual({
      "spell:false-life": 8,
      "spell:aid": 8,
    });
    expect(dmgOpts.synthesistBanished).toBe(false);

    // 2. Synthesist Summoner: Eidolon Temp HP dropping to 0 sets banish flag, invokes callback & Hook
    const synth = createLiveApplyDamageActor({
      id: "synth-1",
      name: "Balazar",
      hp: 40,
      maxHp: 40,
      temp: 20,
      flags: {
        "pf1-next": {
          synthesistFused: true,
          tempHpSources: {
            "spell:aid": 5,
            "class:synthesist-eidolon": 15,
          },
        },
      },
    });
    const onBanish = vi.fn();
    const hookSpy = (globalThis as any).Hooks.callAll as ReturnType<typeof vi.fn>;
    hookSpy.mockClear();

    const synthOpts: Record<string, any> = { onSynthesistBanish: onBanish };
    await synth.applyDamage(15, synthOpts);
    expect(synth.system.attributes.hp.temp).toBe(5);
    expect(synthOpts.synthesistBanished).toBe(true);
    expect(synth.flags["pf1-next"].synthesistBanished).toBe(true);
    expect(synth.flags["pf1-next"].synthesistFused).toBe(false);
    expect(synth.flags["pf1-next"].tempHpSources).toEqual({ "spell:aid": 5 });
    expect(onBanish).toHaveBeenCalledTimes(1);
    expect(hookSpy).toHaveBeenCalledWith("pf1Next.synthesistBanished", synth, expect.objectContaining({ synthesistBanished: true }));
  });

  it("overrides Vigilante BAB to high for Avenger and keeps med for Stalker in ClassModel (UI p. 11)", () => {
    const buildClass = (opts: {
      tag: string;
      name: string;
      level: number;
      bab: string;
      specialization?: string;
      actorFlags?: Record<string, any>;
      actorItems?: any[];
    }) => {
      const actor = {
        classes: {} as Record<string, any>,
        flags: opts.actorFlags ?? {},
        items: opts.actorItems ?? [],
        system: {},
      };
      const parentItem = {
        id: `cls-${opts.tag}`,
        name: opts.name,
        actor,
        flags: {},
      };
      const cls = new ClassModel(
        {
          tag: opts.tag,
          subType: "base",
          level: opts.level,
          hd: 8,
          bab: opts.bab,
          specialization: opts.specialization,
          savingThrows: {
            fort: { value: "low" },
            ref: { value: "high" },
            will: { value: "high" },
          },
          fc: { hp: { value: 0 }, skill: { value: 0 }, alt: { value: 0 } },
        },
        { parent: parentItem },
      );
      cls.prepareBaseData();
      cls._registerOnActor();
      return { cls, actor };
    };

    // Vigilante L8 Avenger via class specialization field -> full BAB (+8)
    const avengerByField = buildClass({
      tag: "vigilante",
      name: "Vigilante",
      level: 8,
      bab: "med",
      specialization: "avenger",
    });
    expect(resolveVigilanteSpecialization(avengerByField.cls, avengerByField.actor)).toBe("avenger");
    expect(avengerByField.cls.effectiveBab).toBe("high");
    expect(avengerByField.cls.babBase).toBe(8);
    expect(avengerByField.actor.classes.vigilante.bab).toBe("high");

    // Vigilante L8 Avenger via actor flag -> full BAB (+8)
    const avengerByFlag = buildClass({
      tag: "vigilante",
      name: "Vigilante",
      level: 8,
      bab: "med",
      actorFlags: { "pf1-next": { vigilanteSpecialization: "avenger" } },
    });
    expect(avengerByFlag.cls.effectiveBab).toBe("high");
    expect(avengerByFlag.cls.babBase).toBe(8);

    // Vigilante L8 Avenger via embedded specialization feat -> full BAB (+8)
    const avengerByFeat = buildClass({
      tag: "vigilante",
      name: "Vigilante",
      level: 8,
      bab: "med",
      actorItems: [{ type: "feat", name: "Vigilante Specialization: Avenger", system: { tag: "avenger" } }],
    });
    expect(avengerByFeat.cls.effectiveBab).toBe("high");
    expect(avengerByFeat.cls.babBase).toBe(8);

    // Vigilante L8 Stalker -> 3/4 BAB (+6)
    const stalker = buildClass({
      tag: "vigilante",
      name: "Vigilante",
      level: 8,
      bab: "med",
      specialization: "stalker",
    });
    expect(stalker.cls.effectiveBab).toBe("med");
    expect(stalker.cls.babBase).toBe(6);
    expect(stalker.actor.classes.vigilante.bab).toBe("med");

    // Non-Vigilante class (Rogue L8) unaffected even if actor flag exists
    const rogue = buildClass({
      tag: "rogue",
      name: "Rogue",
      level: 8,
      bab: "med",
      actorFlags: { "pf1-next": { vigilanteSpecialization: "avenger" } },
    });
    expect(resolveVigilanteSpecialization(rogue.cls, rogue.actor)).toBeNull();
    expect(rogue.cls.effectiveBab).toBe("med");
    expect(rogue.cls.babBase).toBe(6);
  });

  it("captures turnTickUndoSnapshot and renders compact icon-only undo button on mutating turn-start ticks (zero clutter when idle)", async () => {
    const messages: any[] = [];
    const ChatMessage = { create: vi.fn(async (d: any) => { messages.push(d); return d; }) };

    // 1. Mutating tick: Fast Healing + active Rage round spend
    const ragePoolItem = {
      id: "item-rage-pool",
      type: "feat",
      name: "Rage",
      system: { tag: "rage", uses: { value: 6, max: 10 } },
    };
    const ragingActor = createLiveApplyDamageActor({
      id: "rage-undo-1",
      name: "Korg",
      hp: 40,
      maxHp: 60,
      fastHealing: "3",
      items: [ragePoolItem],
      flags: {
        "pf1-next": {
          activeStances: ["self:mode:rage"],
          rageRoundsActive: 1,
        },
      },
    });
    ragingActor.updateEmbeddedDocuments = vi.fn(async () => []);

    await processActorCombatTurnStart(ragingActor, {
      combat: { round: 3, turn: 1 },
      ChatMessageClass: ChatMessage,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });

    expect(messages).toHaveLength(1);
    const card = messages[0];
    const snap = card.flags["pf1-next"].turnTickUndoSnapshot;
    expect(snap).toBeDefined();
    expect(snap.actorUuid).toBe("Actor.rage-undo-1");
    expect(snap.round).toBe(3);
    expect(snap.turn).toBe(1);
    expect(snap.undone).toBe(false);
    expect(snap.hpBefore).toEqual({ value: 40, temp: 0, nonlethal: 0 });
    expect(snap.itemUsesBefore).toEqual({ "item-rage-pool": 6 });
    expect(ragingActor._pf1NextLastTurnTickUndo).toEqual(snap);

    // Compact icon-only undo button markup contract (Board #112)
    expect(card.content).toContain('data-action="undoTurnTick"');
    expect(card.content).toContain('<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>');
    expect(card.content).toContain('aria-label="Undo turn tick"');
    expect(card.content).toContain('data-tooltip="Undo turn tick"');
    expect(card.content).not.toContain("title=");
    expect(card.content).not.toContain("style=");

    // 2. Advisory-only tick (Concentration reminder only, zero mutations): NO undo snapshot, NO undo button
    const advisorMessages: any[] = [];
    const AdvisorChat = { create: vi.fn(async (d: any) => { advisorMessages.push(d); return d; }) };
    const caster = createLiveApplyDamageActor({
      id: "caster-adv-1",
      name: "Ezren",
      hp: 30,
      maxHp: 30,
      flags: {
        "pf1-next": {
          concentration: { active: true, spellName: "Detect Magic", actionCost: "standard" },
        },
      },
    });
    await processActorCombatTurnStart(caster, {
      combat: { round: 4, turn: 0 },
      ChatMessageClass: AdvisorChat,
      gameObj: (globalThis as any).game,
      canvasObj: null,
    });
    expect(advisorMessages).toHaveLength(1);
    expect(advisorMessages[0].flags["pf1-next"].turnTickUndoSnapshot).toBeUndefined();
    expect(advisorMessages[0].content).not.toContain('data-action="undoTurnTick"');
    expect(caster._pf1NextLastTurnTickUndo).toBeUndefined();
  });
});
