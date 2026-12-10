/**
 * Minimal Foundry VTT global shim for headless Vitest execution of native `.mjs`
 * Foundry document/application/model classes inside `tests/invariants/`.
 */
export function installFoundryModuleShims(): () => void {
  const g = globalThis as Record<string, unknown>;
  const keys = ["Roll", "foundry", "pf1", "CONFIG", "Hooks", "ui", "game", "canvas", "_loc"] as const;
  const saved: Record<string, unknown> = {};
  for (const k of keys) saved[k] = g[k];

  class StubRoll {
    formula: string;
    data: Record<string, unknown>;
    options: Record<string, unknown>;
    total = 0;
    constructor(formula = "0", data: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
      this.formula = String(formula);
      this.data = data;
      this.options = options;
    }
  }
  class StubActor {
    static getDefaultArtwork() {
      return { img: "", texture: { src: "" } };
    }
  }
  class StubDataModel {
    static defineSchema() {
      return {};
    }
  }
  class StubAppV2 {
    constructor(..._args: unknown[]) {}
  }
  class StubField {
    constructor(..._args: unknown[]) {}
  }

  g.Roll = StubRoll;
  g.foundry = {
    documents: { Actor: StubActor },
    abstract: { TypeDataModel: StubDataModel, DataModel: StubDataModel },
    applications: {
      api: {
        ApplicationV2: StubAppV2,
        HandlebarsApplicationMixin: <T extends new (...args: unknown[]) => unknown>(Base: T) => Base,
      },
    },
    data: {
      fields: new Proxy(
        {},
        {
          get: () => StubField,
        },
      ),
    },
    utils: {
      deepClone: <T>(x: T): T => JSON.parse(JSON.stringify(x)),
      getProperty: (obj: Record<string, unknown>, pathStr: string): unknown =>
        pathStr.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj),
      setProperty: (obj: Record<string, unknown>, pathStr: string, val: unknown): boolean => {
        const parts = pathStr.split(".");
        let cur: Record<string, unknown> = obj;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const p = parts[i]!;
          if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
          cur = cur[p] as Record<string, unknown>;
        }
        cur[parts[parts.length - 1]!] = val;
        return true;
      },
    },
  };
  g.CONFIG = { Dice: { terms: {} }, statusEffects: [] };
  g.Hooks = { callAll: () => {}, call: () => true, on: () => 0 };
  g.ui = { notifications: { warn: () => {}, info: () => {}, error: () => {} } };
  g.game = {
    settings: {
      get: (_ns: string, key: string) => {
        if (key === "healthConfig") {
          return { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) };
        }
        return false;
      },
    },
  };
  g._loc = (s: string) => s;

  return () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete g[k];
      else g[k] = saved[k];
    }
  };
}
