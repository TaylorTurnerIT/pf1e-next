import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error untyped legacy JS factory module
import { resistances } from "../../module/models/fields/factory/resistance-fields.mjs";
import { FOUNDRY_APP_DIR, readFoundryPackageMeta } from "../../tools/foundry-headless/boot.mjs";

const originalGlobals = {
  foundry: (globalThis as Record<string, unknown>).foundry,
  pf1: (globalThis as Record<string, unknown>).pf1,
  CONFIG: (globalThis as Record<string, unknown>).CONFIG,
  Hooks: (globalThis as Record<string, unknown>).Hooks,
  parent: (globalThis as Record<string, unknown>).parent,
  game: (globalThis as Record<string, unknown>).game,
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

function makeFakeFields() {
  class FakeField {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown> = {}) {
      this.options = options;
    }
  }
  class FakeSchemaField extends FakeField {
    fields: Record<string, unknown>;
    constructor(schema: Record<string, unknown>, options: Record<string, unknown> = {}) {
      super(options);
      this.fields = schema;
    }
  }
  class FakeArrayField extends FakeField {
    element: unknown;
    constructor(element: unknown, options: Record<string, unknown> = {}) {
      super(options);
      this.element = element;
    }
  }
  class FakeSetField extends FakeField {
    element: unknown;
    constructor(element: unknown, options: Record<string, unknown> = {}) {
      super(options);
      this.element = element;
    }
  }
  return {
    SchemaField: FakeSchemaField,
    ArrayField: FakeArrayField,
    SetField: FakeSetField,
    StringField: class StringField extends FakeField {},
    NumberField: class NumberField extends FakeField {},
    BooleanField: class BooleanField extends FakeField {},
    ObjectField: class ObjectField extends FakeField {},
    HTMLField: class HTMLField extends FakeField {},
    ColorField: class ColorField extends FakeField {},
    EmbeddedDataField: class EmbeddedDataField extends FakeField {},
    EmbeddedCollectionField: class EmbeddedCollectionField extends FakeField {},
  };
}

function getProp(obj: Record<string, unknown>, propPath: string): unknown {
  return propPath.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

function setProp(obj: Record<string, unknown>, propPath: string, value: unknown): void {
  const parts = propPath.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object") cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

afterEach(() => {
  restoreGlobals();
  vi.restoreAllMocks();
});

describe("Fix Wave P0/P1 Foundry DataModel, ActorPF _rollData, DR AND, Incorporeal, Change & FAQ 2015", () => {
  it("resistance-fields adds operator choices ['or', 'and'] (initial 'or') on DR schema only, not ER", () => {
    const fields = makeFakeFields();
    (globalThis as Record<string, unknown>).foundry = { data: { fields } };
    (globalThis as Record<string, unknown>).pf1 = {
      models: { fields: { FormulaField: class FormulaField {} } },
    };

    const res = resistances(true) as {
      dr: { element: { fields: Record<string, { options?: Record<string, unknown> }> } };
      eres: { element: { fields: Record<string, { options?: Record<string, unknown> }> } };
    };

    expect(res.dr.element.fields.operator).toBeDefined();
    expect(res.dr.element.fields.operator?.options).toEqual({
      choices: ["or", "and"],
      initial: "or",
      required: false,
    });
    expect(res.eres.element.fields.operator).toBeUndefined();
  });

  it("change.mjs evaluate() never touches undeclared global `parent` and uses this.document.isOwner", async () => {
    delete (globalThis as Record<string, unknown>).parent;
    const capturedOptions: Array<Record<string, unknown>> = [];

    vi.resetModules();
    vi.doMock("@dice/roll.mjs", () => ({
      RollPF: {
        parse: () => [{ isDeterministic: true }],
        replaceFormulaData: (f: string) => f,
        safeRollSync: (_f: string, _rd: unknown, _ctx: unknown, options: Record<string, unknown>) => {
          capturedOptions.push(options);
          return { total: 4 };
        },
      },
    }));
    vi.doMock("@models/abstract/document-like-model.mjs", () => ({
      DocumentLikeModel: class DocumentLikeModel {
        reset() {}
      },
    }));
    vi.doMock("@models/mixins/replaceable-source.mjs", () => ({
      ReplaceableSourceMixin: (base: new (...args: unknown[]) => unknown) => base,
    }));
    vi.doMock("@models/mixins/compacting-mixin.mjs", () => ({
      CompactingMixin: (base: new (...args: unknown[]) => unknown) => base,
    }));
    vi.doMock("@datafields/id-field.mjs", () => ({ IDField: class {} }));
    vi.doMock("@datafields/formula-field.mjs", () => ({ FormulaField: class {} }));

    (globalThis as Record<string, unknown>).foundry = {
      data: {
        fields: makeFakeFields(),
      },
      utils: {
        getProperty: getProp,
        setProperty: setProp,
        randomID: () => "chg00001",
      },
    };
    (globalThis as Record<string, unknown>).pf1 = {
      config: {
        stackingBonusTypes: new Set(["untyped", "dodge", "circumstance", "racial"]),
      },
    };

    // @ts-expect-error untyped legacy JS data model module
    const { Change } = await import("../../module/models/components/change.mjs");

    const unownedChange = new Change() as InstanceType<typeof Change> & {
      formula: string;
      document: { isOwner: boolean; uuid: string; getRollData: () => Record<string, unknown> };
      value?: number;
      evaluate: (rollData: Record<string, unknown>) => void;
    };
    Object.defineProperty(unownedChange, "isDeferred", { value: false, configurable: true });
    unownedChange.formula = "@abilities.cha.mod + 1";
    unownedChange.document = { isOwner: false, uuid: "Item.unowned", getRollData: () => ({}) };
    expect(() => unownedChange.evaluate({ abilities: { cha: { mod: 3 } } })).not.toThrow();
    expect(capturedOptions[0]?.suppressError).toBe(true);

    const ownedChange = new Change() as typeof unownedChange;
    Object.defineProperty(ownedChange, "isDeferred", { value: false, configurable: true });
    ownedChange.formula = "@abilities.cha.mod + 1";
    ownedChange.document = { isOwner: true, uuid: "Item.owned", getRollData: () => ({}) };
    expect(() => ownedChange.evaluate({ abilities: { cha: { mod: 3 } } })).not.toThrow();
    expect(capturedOptions[1]?.suppressError).toBe(false);
  });

  it("change.mjs applyChange() enforces Paizo FAQ 2015 for duplicate same-ability untyped AC bonuses while stacking typed or distinct abilities", async () => {
    vi.resetModules();
    vi.doMock("@dice/roll.mjs", () => ({
      RollPF: {
        parse: () => [{ isDeterministic: true }],
        replaceFormulaData: (f: string) => f,
        safeRollSync: (formula: string, rollData: { abilities: Record<string, { mod: number }> }) => {
          const cha = rollData.abilities.cha?.mod ?? 0;
          const wis = rollData.abilities.wis?.mod ?? 0;
          if (formula === "@abilities.cha.mod" || formula === "max(0, @abilities.cha.mod)") return { total: cha };
          if (formula === "max(1, @abilities.cha.mod)") return { total: Math.max(1, cha) };
          if (formula === "max(@abilities.cha.mod, 1)") return { total: Math.max(1, cha) };
          if (formula === "max(@abilities.cha.mod, @abilities.wis.mod)") return { total: Math.max(cha, wis) };
          if (formula === "min(2, @abilities.cha.mod)") return { total: Math.min(2, cha) };
          if (formula === "floor(@abilities.cha.mod / 2)") return { total: Math.floor(cha / 2) };
          if (formula === "@abilities.wis.mod") return { total: wis };
          return { total: 0 };
        },
      },
    }));
    vi.doMock("@models/abstract/document-like-model.mjs", () => ({
      DocumentLikeModel: class DocumentLikeModel {
        reset() {}
      },
    }));
    vi.doMock("@models/mixins/replaceable-source.mjs", () => ({
      ReplaceableSourceMixin: (base: new (...args: unknown[]) => unknown) => base,
    }));
    vi.doMock("@models/mixins/compacting-mixin.mjs", () => ({
      CompactingMixin: (base: new (...args: unknown[]) => unknown) => base,
    }));
    vi.doMock("@datafields/id-field.mjs", () => ({ IDField: class {} }));
    vi.doMock("@datafields/formula-field.mjs", () => ({ FormulaField: class {} }));

    (globalThis as Record<string, unknown>).foundry = {
      data: { fields: makeFakeFields() },
      utils: { getProperty: getProp, setProperty: setProp, randomID: () => "chg00002" },
    };
    (globalThis as Record<string, unknown>).pf1 = {
      config: { stackingBonusTypes: new Set(["untyped", "dodge", "circumstance", "racial"]) },
    };

    // @ts-expect-error untyped legacy JS data model module
    const { Change } = await import("../../module/models/components/change.mjs");
    const targetPath = "system.attributes.ac.normal.total";

    const runScenario = (
      specs: Array<{ uuid: string; formula: string; type: string }>,
    ) => {
      const actor = {
        system: { attributes: { ac: { normal: { total: 10 } } } },
        statuses: new Set<string>(),
        changeFlags: new Set<string>(),
        changeOverrides: {
          [targetPath]: {
            add: {
              untyped: { value: 0 },
              deflection: { value: 0 },
            },
          },
        },
        getEffectiveLoseDexToAC: () => false,
        getRollData: () => ({ abilities: { cha: { mod: 4 }, wis: { mod: 3 } } }),
      };

      for (const spec of specs) {
        const ch = new Change() as unknown as {
          formula: string;
          type: string;
          operator: string;
          constraints: null;
          document: { uuid: string; isOwner: boolean; getRollData: () => Record<string, unknown> };
          reset: () => void;
          applyChange: (a: unknown, t: string[]) => void;
        };
        Object.defineProperties(ch, {
          isActive: { value: true, configurable: true },
          isDeferred: { value: false, configurable: true },
          isAC: { value: true, configurable: true },
        });
        ch.formula = spec.formula;
        ch.type = spec.type;
        ch.operator = "add";
        ch.constraints = null;
        ch.document = {
          uuid: spec.uuid,
          isOwner: true,
          getRollData: () => actor.getRollData(),
        };
        ch.reset();
        ch.applyChange(actor, [targetPath]);
      }

      return actor.system.attributes.ac.normal.total;
    };

    // Duplicate same-ability untyped AC bonuses do NOT stack (FAQ 2015), including max(1, ...) bounds
    expect(runScenario([
      { uuid: "Item.natureWhispers", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.scaledFist", formula: "max(0, @abilities.cha.mod)", type: "untyped" },
    ])).toBe(14);
    expect(runScenario([
      { uuid: "Item.boundA", formula: "max(1, @abilities.cha.mod)", type: "untyped" },
      { uuid: "Item.boundB", formula: "max(@abilities.cha.mod, 1)", type: "untyped" },
    ])).toBe(14);

    // Multi-ability and scaled formulas are NOT collapsed as single-ability duplicates
    expect(runScenario([
      { uuid: "Item.natureWhispers", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.multiAb", formula: "max(@abilities.cha.mod, @abilities.wis.mod)", type: "untyped" },
    ])).toBe(18);
    expect(runScenario([
      { uuid: "Item.natureWhispers", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.halfCha", formula: "floor(@abilities.cha.mod / 2)", type: "untyped" },
    ])).toBe(16);

    // Order-independent max when one is capped
    expect(runScenario([
      { uuid: "Item.full", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.capped", formula: "min(2, @abilities.cha.mod)", type: "untyped" },
    ])).toBe(14);
    expect(runScenario([
      { uuid: "Item.capped", formula: "min(2, @abilities.cha.mod)", type: "untyped" },
      { uuid: "Item.full", formula: "@abilities.cha.mod", type: "untyped" },
    ])).toBe(14);

    // Typed bonus from same ability (e.g. Smite Evil deflection) DOES stack
    expect(runScenario([
      { uuid: "Item.natureWhispers", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.smiteEvil", formula: "@abilities.cha.mod", type: "deflection" },
    ])).toBe(18);

    // Untyped bonuses from DIFFERENT abilities DO stack
    expect(runScenario([
      { uuid: "Item.natureWhispers", formula: "@abilities.cha.mod", type: "untyped" },
      { uuid: "Item.monkWis", formula: "@abilities.wis.mod", type: "untyped" },
    ])).toBe(17);
  });

  it("base-character-model prepareDerivedData applies incorporeal status for creature type, standard subtype, and custom subtype", () => {
    const modelSource = fs.readFileSync(
      path.resolve("module/models/actor/abstract/base-character-model.mjs"),
      "utf8",
    );
    const prepareIdx = modelSource.indexOf("prepareDerivedData()");
    const nextIdx = modelSource.indexOf("_prepareNaturalReach()");
    const snippet = modelSource.slice(prepareIdx, nextIdx);

    const runCheck = (types: string[], stdSubtypes: string[], customSubtypes: string[]) => {
      const statuses = new Set<string>();
      const ctx = {
        attributes: { quadruped: false },
        traits: {
          creatureTypes: { standard: new Set(types) },
          creatureSubtypes: { standard: new Set(stdSubtypes), custom: new Set(customSubtypes) },
        },
        parent: { statuses, race: null },
        _finalizeTraits: () => {},
      };
      // Execute the exact trait/incorporeal classification logic block
      const bodyStart = snippet.indexOf("const creatureTypes =");
      const bodyEnd = snippet.indexOf("\n  }", bodyStart);
      const block = snippet.slice(bodyStart, bodyEnd);
      // eslint-disable-next-line no-new-func
      new Function(block).call(ctx);
      return statuses.has("incorporeal");
    };

    expect(runCheck(["incorporeal"], [], [])).toBe(true);
    expect(runCheck(["undead"], ["incorporeal"], [])).toBe(true);
    expect(runCheck(["undead"], [], ["Incorporeal"])).toBe(true);
    expect(runCheck(["humanoid"], ["elf"], ["custom"])).toBe(false);
  });

  it("base-character-model legacy DR migration preserves operator: 'and' without splitting entries", () => {
    const modelSource = fs.readFileSync(
      path.resolve("module/models/actor/abstract/base-character-model.mjs"),
      "utf8",
    );
    const start = modelSource.indexOf("// DR & ER to complex object");
    const end = modelSource.indexOf("const oldER = source.traits?.eres;", start);
    const block = modelSource.slice(start, end);

    const runMigrate = (dr: unknown) => {
      const source: Record<string, unknown> = { traits: { dr } };
      const pf1 = { const: { re: { traitSeparator: /;/ } } };
      // eslint-disable-next-line no-new-func
      new Function("source", "pf1", `${block}\n}`)(source, pf1);
      return (source.traits as { dr: unknown }).dr;
    };

    expect(runMigrate({
      custom: "",
      value: [{ amount: 15, operator: false, types: ["good", "slashing"] }],
    })).toEqual([{ formula: "15", types: ["good", "slashing"], operator: "and" }]);

    expect(runMigrate([{ formula: "10", types: ["coldIron", "good"], operator: false }]))
      .toEqual([{ formula: "10", types: ["coldIron", "good"], operator: "and" }]);

    expect(runMigrate([{ formula: "5", types: ["magic"], operator: true }]))
      .toEqual([{ formula: "5", types: ["magic"], operator: "or" }]);
  });

  it("boot.mjs readFoundryPackageMeta reads version dynamically from package.json", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pf1-foundry-meta-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "package.json"),
        JSON.stringify({
          version: "15.402.1",
          release: { generation: 15, build: 402, channel: "testing", node_version: 24 },
        }),
      );
      const meta = readFoundryPackageMeta(tmpDir);
      expect(meta.version).toBe("15.402.1");
      expect(meta.coreVersion).toBe("15.402");
      expect(meta.release).toEqual({
        generation: 15,
        build: 402,
        channel: "testing",
        version: "15.402",
        node_version: 24,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    if (fs.existsSync(path.join(FOUNDRY_APP_DIR, "package.json"))) {
      const liveMeta = readFoundryPackageMeta();
      expect(liveMeta.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(liveMeta.coreVersion).toBe(`${liveMeta.release.generation}.${liveMeta.release.build}`);
    }
  });

  it("actor.mjs and base-actor-model.mjs cache _rollData as a plain reference (no WeakRef pin)", () => {
    const actorSrc = fs.readFileSync(path.resolve("module/documents/actor.mjs"), "utf8");
    const baseActorSrc = fs.readFileSync(path.resolve("module/models/actor/abstract/base-actor-model.mjs"), "utf8");
    expect(actorSrc).not.toContain("this._rollData = new WeakRef(");
    expect(actorSrc).not.toContain("this._rollData?.deref()");
    expect(baseActorSrc).not.toContain("this.parent._rollData?.deref()");
  });
});
