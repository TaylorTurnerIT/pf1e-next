import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Real runtime behavioral tests for native PF1 Foundry document/model classes
 * modified by PF1e-Next:
 * - ActorPF#getConditionImmunities and ActorPF#setConditions (module/documents/actor.mjs)
 * - SpellModel#addCharges (module/models/item/spell-model.mjs)
 * - ActionUse#applyConfig, checkAttackRequirements, prepareChargeCost, addFootnotes (module/components/action-use.mjs)
 * - Action#rollDamage native Empower, Maximize, and combined Empower+Maximize (module/models/components/action.mjs)
 *
 * Replaces static source-string checks with direct execution of the real ES modules.
 */

interface FakeDamageRollRecord {
  formula: string;
  rollData: Record<string, unknown>;
  options: Record<string, unknown>;
  evaluateOpts?: Record<string, unknown>;
  total: number;
}

const recordedDamageRolls: FakeDamageRollRecord[] = [];

class StubBaseRoll {
  formula: string;
  data: Record<string, unknown>;
  options: Record<string, unknown>;
  total = 0;
  dice: Array<{ expression: string; faces: number; number: number }> = [];

  constructor(formula: string, data: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
    this.formula = String(formula);
    this.data = data;
    this.options = options;
  }

  static safeRollSync(formula: string, rollData: Record<string, unknown> = {}) {
    const replaced = String(formula).replaceAll(/@([a-zA-Z0-9_.]+)/g, (_m, key: string) => {
      const val = key.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), rollData);
      return String(val ?? 0);
    });
    const num = Number(replaced);
    return { total: Number.isFinite(num) ? num : 0, formula: replaced };
  }

  static safeRoll(formula: string, rollData: Record<string, unknown> = {}) {
    return Promise.resolve(StubBaseRoll.safeRollSync(formula, rollData));
  }

  async evaluate(evalOpts: Record<string, unknown> = {}) {
    const isMax = Boolean(evalOpts?.maximize);
    if (this.formula === "6d6") {
      this.total = isMax ? 36 : 20;
    } else if (this.formula === "floor((6d6) * 1.5)") {
      this.total = 30;
    } else if (this.formula === "36[Maximize] + floor((6d6) * 0.5)[Empower]") {
      this.total = 46;
    } else if (this.formula === "1d6") {
      this.total = isMax ? 6 : 4;
    } else {
      this.total = 10;
    }
    recordedDamageRolls.push({
      formula: this.formula,
      rollData: this.data,
      options: this.options,
      evaluateOpts: evalOpts,
      total: this.total,
    });
    return this;
  }
}

class StubDocument {
  static getDefaultArtwork() {
    return { img: "", texture: { src: "" } };
  }

  static async _preUpdateOperation() {
    return true;
  }

  async _preUpdate() {}

  _onUpdate() {}

  async nextTurn() {
    const self = this as unknown as { turn?: number; update?: (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown> };
    return self.update?.({ turn: Number(self.turn ?? 0) + 1 }, { direction: 1 });
  }

  async nextRound() {
    const self = this as unknown as { round?: number; update?: (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown> };
    return self.update?.({ round: Number(self.round ?? 0) + 1, turn: 0 }, { direction: 1 });
  }

  async _manageTurnEvents() {
    const self = this as unknown as {
      _nativeManageTurnEventsCalled?: () => void;
    };
    self._nativeManageTurnEventsCalled?.();
  }
}

class StubDataModel {
  static metadata: Record<string, unknown> = {};
  static defineSchema() {
    return {};
  }
}

class StubField {
  constructor(..._args: unknown[]) {}
}

describe("PF1e-Next Foundry Core Runtime Behavior", () => {
  const savedGlobals: Record<string, unknown> = {};
  let ActorPF: {
    prototype: {
      getConditionImmunities: (this: any) => Set<string>;
      setConditions: (this: any, conditions?: Record<string, unknown>, context?: Record<string, unknown>) => Promise<Record<string, unknown>>;
      resolveDamageDefenses: (this: any, instances?: unknown[]) => Record<string, any>;
      applyDamage: (this: any, value?: number, options?: Record<string, unknown>) => Promise<unknown>;
    };
  };
  let SpellModel: {
    prototype: {
      addCharges: (this: any, value: number, options?: Record<string, unknown>) => Promise<unknown>;
    };
  };
  let ActionUse: {
    prototype: {
      applyConfig: (this: any) => void;
      checkAttackRequirements: (this: any) => number;
      prepareChargeCost: (this: any) => Promise<void>;
      addFootnotes: (this: any) => Promise<void>;
    };
  };
  let Action: {
    prototype: {
      rollDamage: (this: any, opts?: Record<string, unknown>) => Promise<Array<{ total: number }>>;
    };
  };

  beforeAll(async () => {
    const g = globalThis as Record<string, unknown>;
    for (const k of ["foundry", "pf1", "CONFIG", "Hooks", "ui", "game", "canvas", "_loc", "Roll", "Combatant"]) {
      savedGlobals[k] = g[k];
    }

    g.Roll = StubBaseRoll;
    g.Combatant = StubDocument;

    const fieldProxy = new Proxy(
      {},
      {
        get: () => StubField,
      },
    );

    g.foundry = {
      documents: { Actor: StubDocument, Item: StubDocument, ActiveEffect: StubDocument, RegionDocument: StubDocument, Combat: StubDocument },
      abstract: { TypeDataModel: StubDataModel, DataModel: StubDataModel },
      data: { fields: fieldProxy },
      dice: { Roll: StubBaseRoll, terms: { Die: class {}, NumericTerm: class {}, OperatorTerm: class {}, ParentheticalTerm: class {} } },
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
        logCompatibilityWarning: vi.fn(),
      },
    };
    g.CONFIG = { Dice: { rolls: [] }, statusEffects: [] };
    g.Hooks = { call: vi.fn(() => true), callAll: vi.fn(), on: vi.fn() };
    g.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
    g.game = { settings: { get: vi.fn(() => false) }, i18n: { localize: (s: string) => s, format: (s: string) => s } };
    g._loc = (key: string) => key;

    const fearTrack = ["shaken", "frightened", "panicked"];
    const condMap = new Map<string, { id: string; name: string; statuses?: Set<string> }>([
      ["shaken", { id: "shaken", name: "Shaken" }],
      ["frightened", { id: "frightened", name: "Frightened" }],
      ["panicked", { id: "panicked", name: "Panicked" }],
      ["blind", { id: "blind", name: "Blinded" }],
    ]);

    g.pf1 = {
      const: {
        ACTION_ERRORS: { INSUFFICIENT_CHARGES: 4 },
      },
      config: {
        abilities: { str: "Strength", dex: "Dexterity" },
        abilityDamageHeldMultipliers: { "1h": 1, "2h": 1.5, oh: 0.5 },
        naturalAttacks: { secondary: { penalty: -5, damageMult: 0.5 } },
      },
      registry: {
        conditions: {
          get: (id: string) => condMap.get(id),
          conditionsInTrack: (track: string) => (track === "fear" ? [...fearTrack] : []),
          trackedConditions: () => [[...fearTrack]],
        },
      },
      utils: {
        internal: { callOldHook: vi.fn(() => true) },
        changes: { getHighestChanges: (list: unknown[]) => list },
        formula: { safeFlair: (s: string) => s },
      },
      documents: {
        ActiveEffectPF: {
          fromStatusEffect: vi.fn(async (conditionId: string) => {
            const state: Record<string, any> = { id: `ae-${conditionId}`, statuses: [conditionId], duration: {} };
            return {
              statuses: new Set([conditionId]),
              updateSource(patch: Record<string, unknown>) {
                Object.assign(state, patch);
              },
              toObject: () => ({ ...state }),
            };
          }),
        },
      },
    };

    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const actorMod = await import("../../module/documents/actor.mjs");
    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const spellMod = await import("../../module/models/item/spell-model.mjs");
    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const actionUseMod = await import("../../module/components/action-use.mjs");
    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const actionMod = await import("../../module/models/components/action.mjs");
    ActorPF = actorMod.ActorPF as unknown as typeof ActorPF;
    SpellModel = spellMod.SpellModel as unknown as typeof SpellModel;
    ActionUse = actionUseMod.ActionUse as unknown as typeof ActionUse;
    Action = actionMod.Action as unknown as typeof Action;
  });

  afterAll(() => {
    const g = globalThis as Record<string, unknown>;
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  });

  it("executes ActorPF#setConditions and skips native fear-immune frightened without deleting shaken", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const deleteEmbeddedDocuments = vi.fn(async () => []);
    const createEmbeddedDocuments = vi.fn(async () => []);
    const actor: Record<string, any> = {
      name: "Paladin",
      system: {
        getDefenses: () => ({ ci: new Set(["fear"]) }),
        traits: { ci: { total: new Set(["fear"]) } },
      },
      statuses: new Set(["shaken"]),
      effects: [{ id: "ae-shaken", statuses: new Set(["shaken"]) }],
      getConditionImmunities: ActorPF.prototype.getConditionImmunities,
      _conditionToggleNotify: vi.fn(),
      deleteEmbeddedDocuments,
      createEmbeddedDocuments,
    };

    try {
      const result = await ActorPF.prototype.setConditions.call(actor, { frightened: true });
      expect(result).toEqual({});
      expect(deleteEmbeddedDocuments).not.toHaveBeenCalled();
      expect(createEmbeddedDocuments).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("merges PF1e-Next Rule Element conditionImmunities into ActorPF#getConditionImmunities before track clearing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const deleteEmbeddedDocuments = vi.fn(async () => []);
    const createEmbeddedDocuments = vi.fn(async () => []);
    const actor: Record<string, any> = {
      name: "Aura Recipient",
      system: {
        getDefenses: () => ({ ci: new Set() }),
        traits: {},
      },
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              conditionImmunities: new Set(["fear"]),
            },
          },
        },
      },
      statuses: new Set(["shaken"]),
      effects: [{ id: "ae-shaken", statuses: new Set(["shaken"]) }],
      getConditionImmunities: ActorPF.prototype.getConditionImmunities,
      _conditionToggleNotify: vi.fn(),
      deleteEmbeddedDocuments,
      createEmbeddedDocuments,
    };

    try {
      const imm = ActorPF.prototype.getConditionImmunities.call(actor) as Set<string>;
      expect(imm.has("fear")).toBe(true);
      expect(imm.has("frightened")).toBe(true);

      const result = await ActorPF.prototype.setConditions.call(actor, { frightened: true });
      expect(result).toEqual({});
      expect(deleteEmbeddedDocuments).not.toHaveBeenCalled();
      expect(createEmbeddedDocuments).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("replaces track sibling shaken with frightened on a non-immune actor and forwards duration payload", async () => {
    const deleteEmbeddedDocuments = vi.fn(async () => []);
    const createEmbeddedDocuments = vi.fn(async () => []);
    const actor: Record<string, any> = {
      name: "Goblin",
      system: {
        getDefenses: () => ({ ci: new Set() }),
        traits: {},
      },
      statuses: new Set(["shaken"]),
      effects: [{ id: "ae-shaken", statuses: new Set(["shaken"]) }],
      getConditionImmunities: ActorPF.prototype.getConditionImmunities,
      _conditionToggleNotify: vi.fn(),
      deleteEmbeddedDocuments,
      createEmbeddedDocuments,
    };

    const result = await ActorPF.prototype.setConditions.call(actor, {
      frightened: { duration: { value: 12, units: "seconds", expiry: null } },
    });
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["ae-shaken"], expect.any(Object));
    expect(createEmbeddedDocuments).toHaveBeenCalledWith(
      "ActiveEffect",
      [expect.objectContaining({ id: "ae-frightened", duration: { value: 12, units: "seconds", expiry: null } })],
      expect.any(Object),
    );
    expect(result).toEqual({
      frightened: { duration: { value: 12, units: "seconds", expiry: null } },
      shaken: false,
    });
  });

  it("executes SpellModel#addCharges to debit requested spontaneous slotLevel and fail closed when slotLevel is missing", async () => {
    const profileUpdate = vi.fn(async () => true);
    const profile = {
      system: {
        spontaneous: true,
        spellPoints: { enabled: false },
        levels: {
          3: { value: 4, max: 4 },
          5: { value: 2, max: 2 },
        },
      },
      update: profileUpdate,
    };
    const spellModel = {
      atWill: false,
      profile: "primary",
      level: 3,
      parent: { name: "Fireball", actor: { id: "act-sorc" }, update: vi.fn() },
      getProfile: () => profile,
      getUses: () => 4,
    };

    await SpellModel.prototype.addCharges.call(spellModel, -1, { slotLevel: 5 });
    expect(profileUpdate).toHaveBeenCalledWith({ "system.levels.5.value": 1 });

    profileUpdate.mockClear();
    await expect(
      SpellModel.prototype.addCharges.call(spellModel, -1, { slotLevel: 6 }),
    ).rejects.toThrow("Spellcasting profile lacks level 6 spell slots.");
    expect(profileUpdate).not.toHaveBeenCalled();
  });

  it("executes ActionUse applyConfig, checkAttackRequirements, prepareChargeCost (Spell Points), and addFootnotes", async () => {
    const warnSpy = (globalThis as unknown as { ui: { notifications: { warn: ReturnType<typeof vi.fn> } } }).ui.notifications.warn;
    warnSpy.mockClear();

    const profileSys: Record<string, any> = {
      spontaneous: true,
      spellPoints: { enabled: false },
      levels: {
        3: { value: 4, max: 4 },
        5: { value: 1, max: 2 },
      },
    };
    const getChargeCost = vi.fn(async ({ rollData }: { rollData: Record<string, any> }) => ({
      total: Number(rollData.sl ?? 0) * 2 - 1,
    }));

    const useCtx: Record<string, any> = {
      item: {
        name: "Fireball",
        type: "spell",
        held: "1h",
        charges: 4,
        maxCharges: 4,
        system: {
          usesSpellPoints: false,
          preparation: { value: 1 },
          getProfile: () => ({ system: profileSys }),
        },
      },
      action: {
        isRanged: false,
        held: "1h",
        touch: false,
        alwaysUsable: false,
        conditionals: [],
        notes: { footer: [] },
        getChargeCost,
      },
      shared: {
        _baseSl: 3,
        rollData: {
          sl: 3,
          item: { subType: "spell" },
          action: { ability: {}, naturalAttack: {} },
          chargeCost: 1,
        },
        config: {
          slOffset: "2",
          pf1NextMetamagic: {
            effectiveSlotLevel: 5,
            slOffset: 2,
            summaryLabel: "Heighten (5th slot, Save DC level 5, Full-round action)",
          },
        },
        attackBonus: [],
        damageBonus: [],
        conditionals: [],
        chatData: {},
        fullAttack: false,
      },
      get rollData() {
        return this.shared.rollData;
      },
      _applyAttackSelection: vi.fn(),
    };

    // 1. applyConfig applies slOffset idempotently from _baseSl (calling twice still gives sl=5, not 7!)
    ActionUse.prototype.applyConfig.call(useCtx);
    ActionUse.prototype.applyConfig.call(useCtx);
    expect(useCtx.shared.rollData.sl).toBe(5);
    expect(useCtx.shared.rollData.pf1NextMetamagic.effectiveSlotLevel).toBe(5);

    // 2. checkAttackRequirements passes when effective slot level 5 has 1 slot, and fails closed when level 6 is absent!
    expect(ActionUse.prototype.checkAttackRequirements.call(useCtx)).toBe(0);
    useCtx.shared.config.pf1NextMetamagic.effectiveSlotLevel = 6;
    expect(ActionUse.prototype.checkAttackRequirements.call(useCtx)).toBe(4);
    expect(warnSpy).toHaveBeenCalled();

    // 3. prepareChargeCost scales Spell Points off effectiveSlotLevel (5 -> cost 9) while keeping Save DC sl=3!
    useCtx.shared.rollData.sl = 3;
    useCtx.item.system.usesSpellPoints = true;
    useCtx.shared.config.pf1NextMetamagic.effectiveSlotLevel = 5;
    await ActionUse.prototype.prepareChargeCost.call(useCtx);
    expect(getChargeCost).toHaveBeenCalledWith({ rollData: expect.objectContaining({ sl: 5 }) });
    expect(useCtx.shared.rollData.chargeCost).toBe(9);
    expect(useCtx.shared.rollData.sl).toBe(3);

    // 4. addFootnotes appends Metamagic summary line cleanly
    useCtx.actor = { getContextNotesParsed: vi.fn(async () => []) };
    useCtx.shared.attacks = [];
    useCtx.shared.templateData = {};
    useCtx.shared.effectNotes = [];
    await ActionUse.prototype.addFootnotes.call(useCtx);
    const notesText = JSON.stringify(useCtx.shared.templateData.footnotes ?? []);
    expect(notesText).toContain("Heighten (5th slot, Save DC level 5, Full-round action)");
  });

  it("executes Action#rollDamage with native Empower, Maximize, combined Empower+Maximize, and skips crit bonus dice", async () => {
    const makeAction = () => ({
      hasDamage: true,
      isHealing: true,
      item: { type: "spell", subType: "spell", system: { isBroken: false } },
      damage: {
        parts: [{ formula: "6d6", types: ["fire"] }],
        critParts: [{ formula: "1d6", types: ["fire"] }],
        nonCritParts: [],
      },
      damageSources: [],
    });

    const baseRollData = (keys: string[]) => ({
      item: { held: "1h" },
      action: { held: "1h", ability: { damage: "", critMult: 2 } },
      pf1NextMetamagic: { appliedMetamagicKeys: keys },
    });

    // 1. Empower Spell -> floor((6d6) * 1.5)
    recordedDamageRolls.length = 0;
    const empRolls = await Action.prototype.rollDamage.call(makeAction(), {
      data: baseRollData(["empower spell"]),
    });
    expect(empRolls).toHaveLength(1);
    expect(recordedDamageRolls[0]?.formula).toBe("floor((6d6) * 1.5)");
    expect(empRolls[0]?.total).toBe(30);

    // 2. Maximize Spell -> evaluate({ maximize: true })
    recordedDamageRolls.length = 0;
    const maxRolls = await Action.prototype.rollDamage.call(makeAction(), {
      data: baseRollData(["maximize spell"]),
    });
    expect(maxRolls).toHaveLength(1);
    expect(recordedDamageRolls[0]?.formula).toBe("6d6");
    expect(recordedDamageRolls[0]?.evaluateOpts).toEqual({ maximize: true });
    expect(maxRolls[0]?.total).toBe(36);

    // 3. Empower + Maximize (PF1e CRB p. 130) -> maximized base + floor((6d6) * 0.5)
    recordedDamageRolls.length = 0;
    const bothRolls = await Action.prototype.rollDamage.call(makeAction(), {
      data: baseRollData(["empower spell", "maximize spell"]),
    });
    expect(bothRolls).toHaveLength(1);
    expect(recordedDamageRolls[0]?.evaluateOpts).toEqual({ maximize: true });
    expect(recordedDamageRolls[1]?.formula).toBe("36[Maximize] + floor((6d6) * 0.5)[Empower]");
    expect(bothRolls[0]?.total).toBe(46);

    // 4. Critical bonus roll (`critical: true`) does NOT maximize or empower critical extra dice
    recordedDamageRolls.length = 0;
    const critRolls = await Action.prototype.rollDamage.call(makeAction(), {
      data: baseRollData(["empower spell", "maximize spell"]),
      critical: true,
    });
    expect(critRolls).toHaveLength(2);
    expect(recordedDamageRolls[0]?.formula).toBe("6d6");
    expect(recordedDamageRolls[0]?.evaluateOpts).toEqual({});
    expect(recordedDamageRolls[1]?.formula).toBe("1d6");
    expect(recordedDamageRolls[1]?.evaluateOpts).toEqual({});
  });

  it("persists finite DR pool depletion via ActorPF#applyDamage across sequential hits including 0-net-damage full absorption", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const origGet = (globalThis as unknown as { game: { settings: { get: (...args: any[]) => any } } }).game.settings.get;
    (globalThis as unknown as { game: { settings: { get: (...args: any[]) => any } } }).game.settings.get = vi.fn((_s: string, key: string) => {
      if (key === "healthConfig") return { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) };
      return false;
    });

    const updates: Array<Record<string, any>> = [];
    const actor: Record<string, any> = {
      name: "Stoneskin Knight",
      uuid: "Actor.stone-1",
      isOwner: true,
      flags: {},
      getFlag(scope: string, key: string) {
        return this.flags?.[scope]?.[key];
      },
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [{ id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 12 }],
            },
          },
        },
      },
      system: {
        traits: {},
        attributes: { hp: { value: 50, max: 50, temp: 0, nonlethal: 0 } },
      },
      resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      update: vi.fn(async (patch: Record<string, any>) => {
        updates.push(patch);
        if (patch["system.attributes.hp.value"] !== undefined) {
          actor.system.attributes.hp.value = patch["system.attributes.hp.value"];
        }
        if (patch["flags.pf1-next.drPoolRemaining"] !== undefined) {
          actor.flags["pf1-next"] = { drPoolRemaining: patch["flags.pf1-next.drPoolRemaining"] };
        }
        return actor;
      }),
    };

    try {
      // Hit 1: 10 slashing -> fully absorbed (0 HP damage), pool drops 12 -> 2 and persists!
      const res1 = await ActorPF.prototype.applyDamage.call(actor, 10, {
        damageInstances: [{ amount: 10, damageType: "slashing" }],
      });
      expect(res1).toBe(false);
      expect(actor.system.attributes.hp.value).toBe(50);
      expect(actor.flags["pf1-next"].drPoolRemaining).toEqual({ stoneskin: 2 });

      // Hit 2: 15 slashing -> only remaining pool 2 absorbs (13 HP damage), pool drops 2 -> 0 atomically with HP!
      await ActorPF.prototype.applyDamage.call(actor, 15, {
        damageInstances: [{ amount: 15, damageType: "slashing" }],
      });
      expect(actor.system.attributes.hp.value).toBe(37);
      expect(actor.flags["pf1-next"].drPoolRemaining).toEqual({ stoneskin: 0 });

      // Hit 3: 15 slashing -> 0 pool left -> full 15 HP damage!
      await ActorPF.prototype.applyDamage.call(actor, 15, {
        damageInstances: [{ amount: 15, damageType: "slashing" }],
      });
      expect(actor.system.attributes.hp.value).toBe(22);
    } finally {
      (globalThis as unknown as { game: { settings: { get: (...args: any[]) => any } } }).game.settings.get = origGet;
      warnSpy.mockRestore();
      debugSpy.mockRestore();
    }
  });

  it("assigns unique per-instance DR pool keys on Stoneskin recast and prunes stale keys via BuffModel & ActorPF", async () => {
    const { DEFAULT_ACTOR_PREPARATION_PIPELINE } = await import("../../module/rules/pipeline");
    const { extractActorDefenses } = await import("../../module/combat-next/target-defense-adapter");
    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const { BuffModel } = await import("../../module/models/item/buff-model.mjs");

    const stoneskinRule = {
      key: "ResistanceDR" as const,
      kind: "dr" as const,
      value: 10,
      bypass: { logic: "or" as const, traits: ["adamantine"] },
      poolMax: 20,
      label: "Stoneskin",
    };

    // Cast 1: buff item id "st-1", createdTime 1000
    const prep1 = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "act-recast",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set(), values: new Map() },
      items: [{ id: "st-1", name: "Stoneskin", type: "buff", enabled: true, createdTime: 1000, rules: [stoneskinRule] }],
    });
    const key1 = prep1.stage4.derived.defenses.dr[0]?.id;
    expect(key1).toBeTruthy();

    // Deplete Cast 1 to 0 in actor flags
    const actor: any = {
      id: "act-recast",
      name: "Seelah",
      isOwner: true,
      flags: { "pf1-next": { drPoolRemaining: { [key1!]: 0 } } },
      getFlag(scope: string, key: string) { return this.flags?.[scope]?.[key]; },
      pf1eNext: { stage4: prep1.stage4 },
      system: { traits: {}, attributes: { hp: { value: 60, max: 60, temp: 0, nonlethal: 0 } } },
      update: vi.fn(async (patch: Record<string, any>) => {
        for (const [k, v] of Object.entries(patch)) {
          if (k.startsWith("flags.pf1-next.drPoolRemaining.-=")) {
            const delKey = k.slice("flags.pf1-next.drPoolRemaining.-=".length);
            delete actor.flags["pf1-next"].drPoolRemaining[delKey];
          } else if (k === "flags.pf1-next.drPoolRemaining") {
            actor.flags["pf1-next"].drPoolRemaining = { ...actor.flags["pf1-next"].drPoolRemaining, ...v };
          }
        }
      }),
    };
    expect(extractActorDefenses(actor).dr[0]?.poolRemaining).toBe(0);

    // Cast 2: recast creates new buff item id "st-2", createdTime 2000 -> fresh full pool 20!
    const prep2 = DEFAULT_ACTOR_PREPARATION_PIPELINE.prepare({
      actorId: "act-recast",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: { options: new Set(), values: new Map() },
      items: [{ id: "st-2", name: "Stoneskin", type: "buff", enabled: true, createdTime: 2000, rules: [stoneskinRule] }],
    });
    const key2 = prep2.stage4.derived.defenses.dr[0]?.id;
    expect(key2).toBeTruthy();
    expect(key2).not.toBe(key1);
    actor.pf1eNext = { stage4: prep2.stage4 };
    expect(extractActorDefenses(actor).dr[0]?.poolRemaining).toBe(20);

    // BuffModel#_clearFiniteDrPools prunes cast 1's key cleanly when buff 1 is deactivated/deleted
    const mockBuffModel: any = {
      parent: { id: "st-1", flags: {} },
      rules: [stoneskinRule],
    };
    await BuffModel.prototype._clearFiniteDrPools.call(mockBuffModel, actor);
    expect(actor.flags["pf1-next"].drPoolRemaining[key1!]).toBeUndefined();
  });

  it("refreshes BuffModel tracking ActiveEffect start clock when pf1NextRefreshDuration is set", async () => {
    // @ts-expect-error -- PF1 core .mjs runtime module without standalone .d.mts
    const { BuffModel } = await import("../../module/models/item/buff-model.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origConst = (globalThis as Record<string, unknown>).CONST;
    const trackerUpdates: Array<Record<string, unknown>> = [];
    const oldTracker = {
      type: "buff",
      start: { time: 100, initiative: 12 },
      getFlag: (scope: string, key: string) => scope === "pf1-next" && key === "tracker",
      update: vi.fn(async (data: Record<string, unknown>) => {
        trackerUpdates.push(data);
        if ((data as { start?: { time?: number } }).start?.time !== undefined) {
          oldTracker.start.time = (data as { start: { time: number } }).start.time;
        }
      }),
    };
    const fakeParent = {
      effects: [oldTracker],
      getEffectData: vi.fn(async ({ update }: { update?: boolean } = {}) => ({
        duration: { seconds: 6 },
        start: update === true ? {} : { time: 106, initiative: 18 },
      })),
    };
    const fakeBuffModel: any = {
      active: true,
      parent: fakeParent,
      get effect() { return oldTracker; },
    };

    try {
      // Without pf1NextRefreshDuration -> update: true keeps original start time
      await BuffModel.prototype._updateTrackingEffect.call(fakeBuffModel, { system: { active: true } }, {});
      expect(fakeParent.getEffectData).toHaveBeenLastCalledWith({ update: true });
      expect(oldTracker.start.time).toBe(100);

      // With pf1NextRefreshDuration: true -> update: false resets start.time & start.initiative!
      await BuffModel.prototype._updateTrackingEffect.call(
        fakeBuffModel,
        { system: { active: true } },
        { pf1NextRefreshDuration: true },
      );
      expect(fakeParent.getEffectData).toHaveBeenLastCalledWith({ update: false });
      expect(oldTracker.start.time).toBe(106);
      expect(trackerUpdates[1]).toMatchObject({ start: { time: 106, initiative: 18 } });
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).CONST = origConst;
    }
  });

  it("extracts PF1 v11 roll-data classes and class base saves inside ActorPF#_preparePf1eNext", () => {
    const fighterClass = {
      id: "cls-fighter",
      name: "Fighter",
      type: "class",
      system: {
        tag: "fighter",
        level: 12,
        savingThrows: {
          fort: { base: 8, good: true },
          ref: { base: 4, good: false },
          will: { base: 4, good: false },
        },
      },
    };
    const fakeActor: Record<string, any> = {
      id: "act-v11-prep",
      name: "Fighter 12",
      // Live PF1 v11 exposes roll-data class summaries (`{ level }`), not ItemPF documents, on `actor.classes`
      classes: { fighter: { level: 12, unlevel: 12, hd: 10 } },
      itemTypes: { class: [fighterClass] },
      items: [fighterClass],
      statuses: new Set(),
      flags: {},
      system: {
        abilities: {
          str: { total: 20 },
          dex: { total: 14 },
          con: { total: 14 },
          int: { total: 10 },
          wis: { total: 12 },
          cha: { total: 8 },
        },
        details: { level: { value: 12 } },
        traits: { size: { base: "med" }, stature: "tall" },
        attributes: {
          bab: { total: 12 },
          // PC savingThrows have no top-level `.base`; base saves come from `itemTypes.class`
          savingThrows: {
            fort: { total: 10 },
            ref: { total: 6 },
            will: { total: 5 },
          },
        },
      },
      resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
    };

    (ActorPF.prototype as Record<string, any>)._preparePf1eNext.call(fakeActor);
    expect(fakeActor.pf1eNext.stage1._inputSnapshot.classes).toEqual({ fighter: 12 });
    expect(fakeActor.pf1eNext.stage1._inputSnapshot.baseSaves).toEqual({ fort: 8, ref: 4, will: 4 });
  });

  it("enforces Evasion (including Mithral medium armor step-down), Improved Evasion, Mettle, legacy instances defense math, and Troll fire regen suppression in ActorPF#applyDamage", async () => {
    const origGame = (globalThis as Record<string, unknown>).game;
    (globalThis as Record<string, unknown>).game = {
      settings: {
        get: (_ns: string, key: string) =>
          key === "healthConfig"
            ? { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) }
            : undefined,
      },
      combat: { round: 2 },
      time: { worldTime: 12 },
    };
    try {
    // 1. Rogue with Evasion in Mithral Breastplate (medium -> light per CRB p. 154) takes 0 on Reflex half pass!
    const rogueUpdate = vi.fn(async () => ({}));
    const rogue: Record<string, any> = {
      name: "Merisiel",
      isOwner: true,
      items: [
        { type: "feat", name: "Evasion", system: {} },
        { type: "equipment", name: "Mithral Breastplate", system: { subType: "armor", equipped: true, armor: { subType: "medium" }, material: { normal: { value: "mithral" } } } },
      ],
      system: {
        attributes: { hp: { value: 40, max: 40, temp: 0, nonlethal: 0 } },
        traits: { eres: { value: [] }, di: { value: [] }, dv: { value: [] } },
      },
      flags: {},
      update: rogueUpdate,
      resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
    };
    await ActorPF.prototype.applyDamage.call(rogue, 30, {
      damageInstances: [{ amount: 30, damageType: "fire" }],
      resolveDefenses: true,
      isSpellOrSupernatural: true,
      save: { saveType: "ref", saveEffect: "half", result: "pass" },
    });
    expect(rogueUpdate).not.toHaveBeenCalled();

    // 2. Same Rogue in regular Steel Breastplate (medium armor blocks Evasion!) takes half = 15!
    const heavyRogueUpdate = vi.fn(async () => ({}));
    const heavyRogue: Record<string, any> = {
      ...rogue,
      items: [
        { type: "feat", name: "Evasion", system: {} },
        { type: "equipment", name: "Breastplate", system: { subType: "armor", equipped: true, armor: { subType: "medium" }, material: { normal: { value: "steel" } } } },
      ],
      update: heavyRogueUpdate,
    };
    await ActorPF.prototype.applyDamage.call(heavyRogue, 30, {
      damageInstances: [{ amount: 30, damageType: "fire" }],
      resolveDefenses: true,
      isSpellOrSupernatural: true,
      save: { saveType: "ref", saveEffect: "half", result: "pass" },
    });
    expect(heavyRogueUpdate).toHaveBeenCalledWith(expect.objectContaining({ "system.attributes.hp.value": 25 }));

    // 3. Improved Evasion takes half (15) even on FAILED Reflex save!
    const impUpdate = vi.fn(async () => ({}));
    const impRogue: Record<string, any> = {
      ...rogue,
      items: [{ type: "feat", name: "Improved Evasion", system: {} }],
      update: impUpdate,
    };
    await ActorPF.prototype.applyDamage.call(impRogue, 30, {
      damageInstances: [{ amount: 30, damageType: "fire" }],
      resolveDefenses: true,
      isSpellOrSupernatural: true,
      save: { saveType: "ref", saveEffect: "half", result: "fail" },
    });
    expect(impUpdate).toHaveBeenCalledWith(expect.objectContaining({ "system.attributes.hp.value": 25 }));

    // 4. Legacy Shift-click / options.instances path still resolves Fire Resistance 10 AND sets Troll regenSuppressed!
    const trollUpdate = vi.fn(async () => ({}));
    const troll: Record<string, any> = {
      name: "Cave Troll",
      isOwner: true,
      items: [],
      system: {
        attributes: { hp: { value: 60, max: 63, temp: 0, nonlethal: 0 } },
        traits: {
          regen: "5 (acid or fire)",
          eres: { value: [{ amount: 10, types: ["fire"] }] },
          di: { value: [] },
          dv: { value: [] },
        },
      },
      flags: {},
      update: trollUpdate,
      resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
    };
    await ActorPF.prototype.applyDamage.call(troll, 25, {
      instances: [{ value: 25, types: new Set(["fire"]) }],
      resolveDefenses: true,
    });
    expect(trollUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        "system.attributes.hp.value": 45, // 60 - (25 - 10 fire resist) = 45
        "flags.pf1-next.regenSuppressed": expect.objectContaining({
          suppressedBy: "fire",
          turnsRemaining: 1,
        }),
      }),
    );
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
    }
  });

  it("escalates duplicate shaken -> frightened in ActorPF#setConditions and honors Paladin Aura of Courage vs Antipaladin Aura of Cowardice", async () => {
    const deleteEmbeddedDocuments = vi.fn(async () => []);
    const createEmbeddedDocuments = vi.fn(async () => []);
    const goblin: Record<string, any> = {
      name: "Goblin",
      system: { getDefenses: () => ({ ci: new Set() }), traits: {} },
      statuses: new Set(["shaken"]),
      effects: [{ id: "ae-shaken", statuses: new Set(["shaken"]) }],
      flags: {},
      getConditionImmunities: ActorPF.prototype.getConditionImmunities,
      _conditionToggleNotify: vi.fn(),
      deleteEmbeddedDocuments,
      createEmbeddedDocuments,
    };

    // Duplicate `shaken` escalates cleanly to `frightened`!
    const res = await ActorPF.prototype.setConditions.call(goblin, { shaken: true });
    expect(deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["ae-shaken"], expect.any(Object));
    expect(createEmbeddedDocuments).toHaveBeenCalledWith(
      "ActiveEffect",
      [expect.objectContaining({ id: "ae-frightened" })],
      expect.any(Object),
    );
    expect(res).toMatchObject({ frightened: true, shaken: false });

    // Paladin with Aura of Courage (`grantedImmunities: ["fear"]`) blocks fear!
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const paladinCreate = vi.fn(async () => []);
      const paladin: Record<string, any> = {
        ...goblin,
        name: "Seelah",
        statuses: new Set(),
        effects: [],
        flags: {},
        createEmbeddedDocuments: paladinCreate,
      };
      const blocked = await ActorPF.prototype.setConditions.call(
        paladin,
        { shaken: true },
        { pf1: { spatialState: { grantedImmunities: ["fear"], strippedImmunities: [] } } },
      );
      expect(blocked).toEqual({});
      expect(paladinCreate).not.toHaveBeenCalled();

      // Antipaladin Aura of Cowardice (`strippedImmunities: ["fear"]`) overrides Paladin fear immunity AND native ci: ["fear"]!
      paladin.system = { getDefenses: () => ({ ci: new Set(["fear"]) }), traits: {} };
      const stripped = await ActorPF.prototype.setConditions.call(
        paladin,
        { shaken: true },
        { pf1: { spatialState: { grantedImmunities: ["fear"], strippedImmunities: ["fear"] } } },
      );
      expect(stripped).toMatchObject({ shaken: true });
      expect(paladinCreate).toHaveBeenCalledTimes(1);

      // Escalation carries over prior ActiveEffect duration (`shaken` 5 rounds -> `frightened` 5 rounds),
      // and automated lower tier (`shaken`) does NOT downgrade already-active `frightened`!
      const timedCreate = vi.fn(async () => []);
      const timedDelete = vi.fn(async () => []);
      const timedTarget: Record<string, any> = {
        ...goblin,
        name: "Timed Bandit",
        statuses: new Set(["shaken"]),
        effects: [{
          id: "ae-shaken-5r",
          statuses: new Set(["shaken"]),
          duration: { rounds: 5, seconds: 30, startRound: 1, startTime: 100 },
          flags: { "pf1-next": { expiresOnRound: 6 } },
        }],
        createEmbeddedDocuments: timedCreate,
        deleteEmbeddedDocuments: timedDelete,
      };
      await ActorPF.prototype.setConditions.call(timedTarget, { shaken: true });
      expect(timedCreate).toHaveBeenCalledWith(
        "ActiveEffect",
        [expect.objectContaining({
          id: "ae-frightened",
          duration: expect.objectContaining({ rounds: 5, seconds: 30 }),
        })],
        expect.any(Object),
      );

      timedTarget.statuses = new Set(["frightened"]);
      timedCreate.mockClear();
      timedDelete.mockClear();
      const downgraded = await ActorPF.prototype.setConditions.call(timedTarget, { shaken: true });
      expect(downgraded).toEqual({});
      expect(timedCreate).not.toHaveBeenCalled();
      expect(timedDelete).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("keeps sickened scoped to weapon damage (wdamage), normalizes space-separated 'cold iron' regen suppression, and suppresses regen on pre-mitigated spell defenseBreakdown", async () => {
    // @ts-expect-error -- PF1 registry .mjs module
    const { Conditions } = await import("../../module/registry/conditions.mjs");
    expect(Conditions._defaultData.sickened.mechanics.changes.some((c: any) => c.target === "wdamage" && c.formula === -2)).toBe(true);
    expect(Conditions._defaultData.sickened.mechanics.changes.some((c: any) => c.target === "damage")).toBe(false);

    const origGame = (globalThis as Record<string, unknown>).game;
    (globalThis as Record<string, unknown>).game = {
      settings: {
        get: (_ns: string, key: string) =>
          key === "healthConfig"
            ? { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) }
            : undefined,
      },
      combat: { round: 3 },
      time: { worldTime: 18 },
    };
    try {
      // 1. Space-separated "cold iron" in regen string matches canonical "cold-iron" / "coldIron" bypass trait!
      const feyUpdate = vi.fn(async () => ({}));
      const fey: Record<string, any> = {
        name: "Fey Stalker",
        isOwner: true,
        items: [],
        system: {
          attributes: { hp: { value: 50, max: 50, temp: 0, nonlethal: 0 } },
          traits: { regen: "5 (cold iron)", eres: { value: [] }, di: { value: [] }, dv: { value: [] } },
        },
        flags: {},
        update: feyUpdate,
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      };
      await ActorPF.prototype.applyDamage.call(fey, 12, {
        damageInstances: [{ amount: 12, damageType: "slashing", traits: ["coldIron"] }],
        resolveDefenses: true,
      });
      expect(feyUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          "system.attributes.hp.value": 38,
          "flags.pf1-next.regenSuppressed": expect.objectContaining({
            suppressedBy: "cold-iron",
            turnsRemaining: 1,
          }),
        }),
      );

      // 2. Pre-mitigated spell card Apply (`resolveDefenses: false` + `defenseBreakdown.instances`) suppresses Troll fire regen!
      const trollUpdate = vi.fn(async () => ({}));
      const troll: Record<string, any> = {
        name: "Fire-Hit Troll",
        isOwner: true,
        items: [],
        system: {
          attributes: { hp: { value: 60, max: 63, temp: 0, nonlethal: 0 } },
          traits: { regen: "5 (acid or fire)", eres: { value: [] }, di: { value: [] }, dv: { value: [] } },
        },
        flags: {},
        update: trollUpdate,
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      };
      await ActorPF.prototype.applyDamage.call(troll, 18, {
        resolveDefenses: false,
        defenseBreakdown: {
          instances: [{ amount: 18, damageType: "fire" }],
        },
      });
      expect(trollUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          "system.attributes.hp.value": 42,
          "flags.pf1-next.regenSuppressed": expect.objectContaining({
            suppressedBy: "fire",
            turnsRemaining: 1,
          }),
        }),
      );

      // 3. RegionDocumentPF#getTokensWithin enforces true 3D spherical radius (dx²+dy²+dz² <= r²) on circle shapes!
      // @ts-expect-error -- PF1 document .mjs module
      const { RegionDocumentPF } = await import("../../module/documents/region.mjs");
      const origCanvas = (globalThis as Record<string, unknown>).canvas;
      const centerTok = { id: "t-center", center: { x: 550, y: 550 }, document: { id: "t-center", elevation: 0 } };
      const cornerTok = { id: "t-corner", center: { x: 900, y: 550 }, document: { id: "t-corner", elevation: 20 } };
      (globalThis as Record<string, unknown>).canvas = {
        dimensions: { distancePixels: 20 },
        tokens: { placeables: [centerTok, cornerTok] },
        walls: { placeables: [] },
      };
      try {
        const fakeRegion = {
          elevation: { bottom: 0, top: null },
          levels: new Set(),
          shapes: [{
            type: "circle",
            x: 550,
            y: 550,
            radius: 400,
            testPoint: (pt: { x: number; y: number }) => (pt.x - 550) ** 2 + (pt.y - 550) ** 2 <= 400 ** 2,
          }],
        };
        const inside = RegionDocumentPF.prototype.getTokensWithin.call(fakeRegion, {
          checkElevation: true,
          checkLoE: false,
          originElevationFt: 0,
          radiusFt: 20,
        });
        expect(Array.from(inside).map((t: any) => t.id)).toEqual(["t-center"]);
      } finally {
        (globalThis as Record<string, unknown>).canvas = origCanvas;
      }
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
    }
  });

  it("skips setConditions on cancelled ActorPF#applyDamage updates while still stopping Bleed on full-HP magical healing (Sol R6 + Opus P3-1)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { ActorPF } = await import("../../module/documents/actor.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    (globalThis as Record<string, unknown>).game = {
      settings: {
        get: (ns: string, key: string) => {
          if (ns === "pf1-next" && key === "healthConfig") {
            return { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) };
          }
          return undefined;
        },
      },
      time: { worldTime: 100 },
      combat: null,
    };

    try {
      // 1. Cancelled non-empty HP update (`this.update` resolves `undefined`) MUST NOT call `setConditions`
      const cancelledSetConditions = vi.fn(async () => true);
      const cancelledUpdate = vi.fn(async () => undefined);
      const bleedingHurt = {
        id: "actor-cancel-dmg",
        type: "character",
        isOwner: true,
        statuses: new Set(["bleed"]),
        flags: { "pf1-next": { bleedAmount: 2 } },
        system: { attributes: { hp: { value: 10, max: 20, temp: 0, nonlethal: 0 } }, traits: {} },
        update: cancelledUpdate,
        setConditions: cancelledSetConditions,
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      };
      const cancelRes = await ActorPF.prototype.applyDamage.call(bleedingHurt, -5, { resolveDefenses: false });
      expect(cancelRes).toBeUndefined();
      expect(cancelledUpdate).toHaveBeenCalledTimes(1);
      expect(cancelledSetConditions).not.toHaveBeenCalled();

      // 2. Full-HP magical healing on an actor with ONLY `statuses.has("bleed")` (no `bleedAmount` flag)
      //    keeps `updateData` empty and STILL calls `setConditions({ bleed: false })` per CRB p. 566!
      const fullHpSetConditions = vi.fn(async () => true);
      const fullHpUpdate = vi.fn(async (patch: Record<string, unknown>) => {
        expect(Object.keys(patch)).toHaveLength(0);
        return undefined;
      });
      const bleedingFullHp = {
        id: "actor-full-hp-bleed",
        type: "character",
        isOwner: true,
        statuses: new Set(["bleed"]),
        flags: { "pf1-next": {} },
        system: { attributes: { hp: { value: 20, max: 20, temp: 0, nonlethal: 0 } }, traits: {} },
        update: fullHpUpdate,
        setConditions: fullHpSetConditions,
        resolveDamageDefenses: ActorPF.prototype.resolveDamageDefenses,
      };
      await ActorPF.prototype.applyDamage.call(bleedingFullHp, -5, { resolveDefenses: false });
      expect(fullHpSetConditions).toHaveBeenCalledWith({ bleed: false });
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
    }
  });

  it("handles non-GM player Ready and Delay at 1-ULP unowned NPC boundaries safely via GM socket delegation and fails closed without an active GM (Sol R6 P2-1)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    const {
      handleCombatTurnParkReplySocketMessage,
      handleCombatTurnParkSocketMessage,
      requestGmCombatTurnParkAction,
    } = await import("../../module/ux-next/combat-turn-park-socket");

    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    const makeCombat = (mode: "ready" | "delay") => {
      const npcHigher = {
        id: "c-npc",
        name: "NPC Neighbor",
        initiative: mode === "ready" ? 20.000000000000004 : 19.999999999999996,
        isOwner: false,
        flags: {},
        getFlag: () => null,
        testUserPermission: () => false,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.initiative === "number") npcHigher.initiative = patch.initiative;
          return npcHigher;
        }),
      };
      const npcActive = {
        id: "c-act",
        name: "Active NPC",
        initiative: 20,
        isOwner: false,
        flags: {},
        getFlag: () => null,
        testUserPermission: () => false,
        update: vi.fn(async () => npcActive),
      };
      const pcMover = {
        id: "c-pc",
        name: "Player Hero",
        initiative: mode === "ready" ? 10 : 25,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: mode, round: 1 } } },
        getFlag: (_ns: string, k: string) => (k === "turnPark" ? (pcMover.flags["pf1-next"] as Record<string, unknown>).turnPark : null),
        testUserPermission: (u: { id?: string }) => u?.id === "u-player",
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.initiative === "number") pcMover.initiative = patch.initiative;
          return pcMover;
        }),
      };
      const list = mode === "ready" ? [npcHigher, npcActive, pcMover] : [npcActive, npcHigher, pcMover];
      const byId = new Map(list.map((c) => [c.id, c]));
      const combatObj: Record<string, unknown> = {
        id: `cmb-${mode}`,
        started: true,
        round: 1,
        turn: mode === "ready" ? 1 : 0,
        isOwner: false,
        combatant: npcActive,
        combatants: {
          get: (id: string) => byId.get(id),
          contents: list,
          [Symbol.iterator]: () => list[Symbol.iterator](),
        },
        get turns() {
          return [...list].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        _toTrackerSnapshot() {
          return {
            started: true,
            round: 1,
            turn: mode === "ready" ? 1 : 0,
            combatants: list.map((c) => ({
              id: c.id,
              name: c.name,
              initiative: c.initiative,
              turnPark: c.getFlag("pf1-next", "turnPark"),
            })),
          };
        },
        updateEmbeddedDocuments: vi.fn(async (_type: string, patches: Array<Record<string, unknown>>) => {
          const isGmNow = Boolean((globalThis as { game?: { user?: { isGM?: boolean } } }).game?.user?.isGM);
          for (const p of patches) {
            const target = byId.get(String(p._id));
            if (!isGmNow && !target?.isOwner) {
              throw new Error(`User lacks permission to update Combatant ${p._id}`);
            }
          }
          for (const p of patches) {
            const target = byId.get(String(p._id));
            if (target && typeof p.initiative === "number") target.initiative = p.initiative;
          }
          return patches;
        }),
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.turn === "number") combatObj.turn = patch.turn;
          return combatObj;
        }),
        triggerReady: CombatPF.prototype.triggerReady,
        actFromDelay: CombatPF.prototype.actFromDelay,
      };
      return { combatObj, npcHigher, npcActive, pcMover };
    };

    try {
      (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async () => ({})) };
      const warnSpy = vi.fn();
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: warnSpy, info: vi.fn() } };

      // 1. Without an active GM: player Ready and Delay at 1-ULP unowned NPC fail closed cleanly (NO permission throw!)
      for (const mode of ["ready", "delay"] as const) {
        const { combatObj, npcHigher, pcMover } = makeCombat(mode);
        (globalThis as Record<string, unknown>).game = {
          user: { id: "u-player", isGM: false },
          users: { activeGM: null },
          system: { id: "pf1" },
        };
        const res = mode === "ready"
          ? await CombatPF.prototype.triggerReady.call(combatObj, pcMover.id)
          : await CombatPF.prototype.actFromDelay.call(combatObj, pcMover.id, "after");
        expect(res).toBeNull();
        expect(combatObj.updateEmbeddedDocuments).not.toHaveBeenCalled();
        expect(npcHigher.initiative).toBe(mode === "ready" ? 20.000000000000004 : 19.999999999999996);
      }
      expect(warnSpy).toHaveBeenCalledTimes(2);

      // 2. With an active GM connected over socket: player Ready and Delay at 1-ULP unowned NPC delegate to GM and succeed!
      for (const mode of ["ready", "delay"] as const) {
        const { combatObj, npcHigher, pcMover } = makeCombat(mode);
        const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
        const playerUser = { id: "u-player", isGM: false, active: true };
        const otherPlayer = { id: "u-other", isGM: false, active: true };
        const usersMap = new Map([
          [gmUser.id, gmUser],
          [playerUser.id, playerUser],
          [otherPlayer.id, otherPlayer],
        ]);
        const gmSocket = {
          emit: (_ch: string, payload: unknown) => {
            handleCombatTurnParkReplySocketMessage(payload, gmUser.id);
          },
        };
        const gmRuntime = {
          systemId: "pf1",
          game: {
            user: gmUser,
            users: { activeGM: gmUser, get: (id: string) => usersMap.get(id) },
            combats: { get: (id: string) => (id === combatObj.id ? combatObj : undefined) },
            system: { id: "pf1" },
            socket: gmSocket,
          },
        };
        const playerSocket = {
          emit: (_ch: string, payload: unknown) => {
            // Execute GM handler with GM active user context, then restore player context
            const prevG = (globalThis as Record<string, unknown>).game;
            (globalThis as Record<string, unknown>).game = gmRuntime.game;
            void handleCombatTurnParkSocketMessage(payload, playerUser.id, gmRuntime as never).finally(() => {
              (globalThis as Record<string, unknown>).game = prevG;
            });
          },
        };
        (globalThis as Record<string, unknown>).game = {
          user: playerUser,
          users: { activeGM: gmUser, get: (id: string) => usersMap.get(id) },
          combats: { get: (id: string) => (id === combatObj.id ? combatObj : undefined) },
          system: { id: "pf1" },
          socket: playerSocket,
        };
        const res = mode === "ready"
          ? await CombatPF.prototype.triggerReady.call(combatObj, pcMover.id)
          : await CombatPF.prototype.actFromDelay.call(combatObj, pcMover.id, "after");
        expect(res).not.toBeNull();
        if (mode === "ready") {
          expect(pcMover.initiative).toBeGreaterThan(20);
          expect(npcHigher.initiative).toBeGreaterThan(pcMover.initiative);
        } else {
          expect(pcMover.initiative).toBeLessThan(20);
          expect(npcHigher.initiative).toBeLessThan(pcMover.initiative);
        }

        // 3. Unauthorized non-owner player attempting to trigger another player's combatant over GM socket is rejected!
        const replySpy = vi.fn();
        await handleCombatTurnParkSocketMessage(
          { eventType: "pf1NextCombatTurnParkAction", requestId: "unauth-1", action: "triggerReady", combatId: combatObj.id, combatantId: pcMover.id },
          otherPlayer.id,
          { ...gmRuntime, game: { ...gmRuntime.game, socket: { emit: replySpy } } } as never,
        );
        expect(replySpy).toHaveBeenCalledWith(
          "system.pf1",
          expect.objectContaining({ requestId: "unauth-1", ok: false, reason: "unauthorized" }),
          expect.anything(),
        );
      }

      // 4. Sol R7 P2-1/P2-2/P2-3/P2-4 + Opus Nit #4:
      //    (a) Consumed/absent Delay marker rejected both directly AND via GM relay (`turn-park-consumed`)
      //    (b) Non-GM player Act Now with normal open gap & no active GM updates BOTH initiative AND Combat.turn directly!
      //    (c) Stale GM relay request carrying old round or active combatant rejected (`stale-turn`)
      //    (d) Trigger Ready against a hidden active combatant masks the hidden name in public chat!
      const chatCreateSpy = vi.fn(async () => ({}));
      (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy };
      const { combatObj: openDelayCombat, pcMover: openDelayPc, npcHigher: openDelayNpc } = makeCombat("delay");
      openDelayNpc.initiative = 10; // open gap: no unowned tied updates needed!
      (globalThis as Record<string, unknown>).game = {
        user: { id: "u-player", isGM: false },
        users: { activeGM: null },
        system: { id: "pf1" },
      };
      const directDelayPlan = await CombatPF.prototype.actFromDelay.call(openDelayCombat, openDelayPc.id, "after");
      expect(directDelayPlan).not.toBeNull();
      expect(openDelayCombat.update).toHaveBeenCalledWith(
        expect.objectContaining({ turn: expect.any(Number) }),
        expect.objectContaining({ direction: 1, pf1: expect.objectContaining({ delayActNow: true, delayPlacement: "after" }) }),
      );

      // Consumed Delay marker rejected directly AND over GM relay
      (openDelayPc.flags["pf1-next"] as Record<string, unknown>).turnPark = null;
      const replayedDirect = await CombatPF.prototype.actFromDelay.call(openDelayCombat, openDelayPc.id, "after");
      expect(replayedDirect).toBeNull();
      const gmUser4 = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      const pUser4 = { id: "u-player", isGM: false, active: true };
      const relayReplySpy = vi.fn();
      const gmRt4 = {
        systemId: "pf1",
        game: {
          user: gmUser4,
          users: { activeGM: gmUser4, get: (id: string) => (id === "u-gm" ? gmUser4 : (id === "u-player" ? pUser4 : undefined)) },
          combats: { get: (id: string) => (id === openDelayCombat.id ? openDelayCombat : undefined) },
          system: { id: "pf1" },
          socket: { emit: relayReplySpy },
        },
      };
      await handleCombatTurnParkSocketMessage(
        { eventType: "pf1NextCombatTurnParkAction", requestId: "consumed-1", action: "actFromDelay", combatId: openDelayCombat.id, combatantId: openDelayPc.id, expectedRound: 1, expectedActiveCombatantId: "c-act" },
        pUser4.id,
        gmRt4 as never,
      );
      expect(relayReplySpy).toHaveBeenCalledWith(
        "system.pf1",
        expect.objectContaining({ requestId: "consumed-1", ok: false, reason: "turn-park-consumed" }),
        expect.anything(),
      );

      // Stale round AND stale active combatant rejected (`stale-turn`, Sol R8 P3)
      (openDelayPc.flags["pf1-next"] as Record<string, unknown>).turnPark = { kind: "delay", round: 1 };
      openDelayCombat.round = 2;
      await handleCombatTurnParkSocketMessage(
        { eventType: "pf1NextCombatTurnParkAction", requestId: "stale-round-1", action: "actFromDelay", combatId: openDelayCombat.id, combatantId: openDelayPc.id, expectedRound: 1, expectedActiveCombatantId: "c-act" },
        pUser4.id,
        gmRt4 as never,
      );
      expect(relayReplySpy).toHaveBeenCalledWith(
        "system.pf1",
        expect.objectContaining({ requestId: "stale-round-1", ok: false, reason: "stale-turn" }),
        expect.anything(),
      );
      openDelayCombat.round = 1;
      openDelayCombat.combatant = { id: "c-other" };
      await handleCombatTurnParkSocketMessage(
        { eventType: "pf1NextCombatTurnParkAction", requestId: "stale-active-1", action: "actFromDelay", combatId: openDelayCombat.id, combatantId: openDelayPc.id, expectedRound: 1, expectedActiveCombatantId: "c-act" },
        pUser4.id,
        gmRt4 as never,
      );
      expect(relayReplySpy).toHaveBeenCalledWith(
        "system.pf1",
        expect.objectContaining({ requestId: "stale-active-1", ok: false, reason: "stale-turn" }),
        expect.anything(),
      );

      // Hidden active combatant (`token.hidden === true`, `combatant.hidden === false`) masks name in public chat;
      // hidden acting combatant whispers to GMs or skips public chat when zero GMs exist (Opus R8 N1 & N3)!
      const { combatObj: hidReadyCombat, npcActive: hidActive, pcMover: hidReadier } = makeCombat("ready");
      (hidActive as Record<string, unknown>).name = "Secret Assassin Boss";
      (hidActive as Record<string, unknown>).hidden = false;
      (hidActive as Record<string, unknown>).token = { hidden: true };
      hidReadyCombat._toTrackerSnapshot = CombatPF.prototype._toTrackerSnapshot;
      (globalThis as Record<string, unknown>).game = { user: gmUser4, users: { activeGM: gmUser4 }, system: { id: "pf1" } };
      chatCreateSpy.mockClear();
      const hidPlan = await CombatPF.prototype.triggerReady.call(hidReadyCombat, hidReadier.id);
      expect(hidPlan).not.toBeNull();
      expect(hidPlan!.logMessage).not.toContain("Secret Assassin Boss");
      expect(hidPlan!.logMessage).toContain("a hidden creature");
      expect(chatCreateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ content: expect.not.stringContaining("Secret Assassin Boss") }),
      );

      // Hidden acting combatant with GM recipients whispers ONLY to GMs; with zero GMs skips public chat completely!
      const { combatObj: hidMoverCombat, pcMover: hidMover } = makeCombat("ready");
      (hidMover as Record<string, unknown>).token = { hidden: true };
      (globalThis as Record<string, unknown>).ChatMessage = {
        create: chatCreateSpy,
        getWhisperRecipients: vi.fn(() => [{ id: "u-gm" }]),
      };
      chatCreateSpy.mockClear();
      await CombatPF.prototype.triggerReady.call(hidMoverCombat, hidMover.id);
      expect(chatCreateSpy).toHaveBeenCalledWith(expect.objectContaining({ whisper: ["u-gm"] }));

      const { combatObj: noGmHiddenCombat, pcMover: noGmHiddenMover } = makeCombat("ready");
      (noGmHiddenMover as Record<string, unknown>).hidden = true;
      (globalThis as Record<string, unknown>).ChatMessage = {
        create: chatCreateSpy,
        getWhisperRecipients: vi.fn(() => []),
      };
      (globalThis as Record<string, unknown>).game = { user: gmUser4, users: [], system: { id: "pf1" } };
      chatCreateSpy.mockClear();
      await CombatPF.prototype.triggerReady.call(noGmHiddenCombat, noGmHiddenMover.id);
      expect(chatCreateSpy).not.toHaveBeenCalled();

      // Reply handler rejects undefined senderId when expectedGmId is set (Opus R8 N1)
      let capturedReqId = "";
      const fakeSocket = {
        emit: (_ch: string, payload: { requestId?: string }) => {
          capturedReqId = String(payload?.requestId ?? "");
        },
      };
      const pendingReplyPromise = requestGmCombatTurnParkAction({
        action: "actFromDelay",
        combatId: "cmb-reply",
        combatantId: "c-1",
        timeoutMs: 60,
        runtime: {
          systemId: "pf1",
          game: {
            user: pUser4,
            users: { activeGM: gmUser4, get: () => gmUser4 },
            socket: fakeSocket,
            system: { id: "pf1" },
          },
        } as never,
      });
      expect(capturedReqId).not.toBe("");
      expect(
        handleCombatTurnParkReplySocketMessage(
          { eventType: "pf1NextCombatTurnParkReply", requestId: capturedReqId, ok: true, plan: null },
          undefined,
        ),
      ).toBe(false);
      expect(
        handleCombatTurnParkReplySocketMessage(
          { eventType: "pf1NextCombatTurnParkReply", requestId: capturedReqId, ok: true, plan: null },
          gmUser4.id,
        ),
      ).toBe(true);
      const replyRes = await pendingReplyPromise;
      expect(replyRes.ok).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("runs PF1 turn-end and turn-start lifecycle on same-index and before-placement Delay Act Now (Sol R8 P2-1)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        time: { worldTime: 100 },
        system: { id: "pf1" },
      };
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async () => ({})) };

      const makeDynamicCombat = (applyCombatTurnInStep1: boolean) => {
        const cA = {
          id: "c-a",
          name: "Delayed Hero",
          initiative: 20,
          isOwner: true,
          flags: { "pf1-next": { turnPark: { kind: "delay", round: 1 } } } as Record<string, Record<string, unknown>>,
          getFlag: (_ns: string, k: string) => cA.flags["pf1-next"]?.[k] ?? null,
          update: vi.fn(async (patch: Record<string, unknown>, opts?: { combatTurn?: number }) => {
            if (typeof patch.initiative === "number") cA.initiative = patch.initiative;
            if ("flags.pf1-next.-=turnPark" in patch || "flags.pf1-next.turnPark" in patch) {
              delete cA.flags["pf1-next"]!.turnPark;
            }
            if (applyCombatTurnInStep1 && typeof opts?.combatTurn === "number") {
              combat.turn = opts.combatTurn;
            }
            return cA;
          }),
        };
        const cB = {
          id: "c-b",
          name: "Active Guard",
          initiative: 15,
          isOwner: true,
          flags: { "pf1-next": {} } as Record<string, Record<string, unknown>>,
          getFlag: () => null,
          update: vi.fn(async () => cB),
        };
        const cC = {
          id: "c-c",
          name: "Rear Archer",
          initiative: 10,
          isOwner: true,
          flags: { "pf1-next": {} } as Record<string, Record<string, unknown>>,
          getFlag: () => null,
          update: vi.fn(async () => cC),
        };
        const list = [cA, cB, cC];
        const byId = new Map(list.map((x) => [x.id, x]));
        const endTurnSpy = vi.fn(async (_from?: unknown, _ctx?: unknown) => undefined);
        const startTurnSpy = vi.fn(async (_changed?: unknown, _ctx?: unknown, _uid?: unknown) => undefined);
        const initSpy = vi.fn(async (_ctx?: unknown) => undefined);
        const combat: Record<string, unknown> = {
          id: "cmb-same-idx",
          started: true,
          round: 1,
          turn: 1, // Active Guard (cB) is at index 1 while Delayed Hero (cA) is at index 0!
          combatants: {
            get: (id: string) => byId.get(id),
            contents: list,
            [Symbol.iterator]: () => list[Symbol.iterator](),
          },
          get turns() {
            return [...list].sort((a, b) => Number(b.initiative) - Number(a.initiative));
          },
          get combatant() {
            return (combat.turns as typeof list)[combat.turn as number] ?? null;
          },
          _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
          _processEndTurn: endTurnSpy,
          _processTurnStart: startTurnSpy,
          _processInitiative: initSpy,
          _onNewTurn: CombatPF.prototype._onNewTurn,
          update: vi.fn(async (patch: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
            const changed: Record<string, unknown> = { _id: combat.id };
            // Emulate Foundry v14 ClientDatabaseBackend diff filtering:
            // same numeric turn is dropped UNLESS `diff: false`, and even with `diff: false`
            // server `updateSource` returns `{ _id }` without `"turn"` if value matches!
            if (typeof patch.turn === "number" && patch.turn !== combat.turn) {
              combat.turn = patch.turn;
              changed.turn = patch.turn;
            } else if (opts.diff !== false) {
              return undefined;
            }
            CombatPF.prototype._onUpdate.call(combat, changed, opts, gmUser.id);
            return combat;
          }),
        };
        return { combat, cA, cB, endTurnSpy, startTurnSpy, initSpy };
      };

      // Case 1: Real Foundry v14 Step 1 applies `combatTurn: 0` (keeping B anchored), so Step 2 transitions `0 -> 1` cleanly!
      const realCase = makeDynamicCombat(true);
      const realPlan = await CombatPF.prototype.actFromDelay.call(realCase.combat, realCase.cA.id, "after");
      expect(realPlan).not.toBeNull();
      expect(realCase.cA.update).toHaveBeenCalledWith(
        expect.objectContaining({ initiative: realPlan!.newInitiative }),
        expect.objectContaining({ combatTurn: 0, turnEvents: false }),
      );
      expect(realCase.combat.turn).toBe(1);
      expect((realCase.combat.combatant as { id: string }).id).toBe("c-a");
      expect(realCase.endTurnSpy).toHaveBeenCalledTimes(1);
      expect(realCase.endTurnSpy.mock.calls[0]?.[0]).toMatchObject({ combatantId: "c-b" });
      expect(realCase.startTurnSpy).toHaveBeenCalledTimes(1);

      // Case 2: Same-numeric-index fallback (Step 1 did NOT shift `turn` from 1 -> 0):
      // `actFromDelay` passes `diff: false` + `pf1.delayActNow: true`, so `_onUpdate` STILL runs end-turn(B) & start-turn(A)!
      const sameIdxCase = makeDynamicCombat(false);
      const sameIdxPlan = await CombatPF.prototype.actFromDelay.call(sameIdxCase.combat, sameIdxCase.cA.id, "after");
      expect(sameIdxPlan).not.toBeNull();
      expect(sameIdxCase.combat.update).toHaveBeenCalledWith(
        { turn: 1 },
        expect.objectContaining({
          diff: false,
          direction: 1,
          pf1: expect.objectContaining({ delayActNow: true, delayPlacement: "after", departingCombatantId: "c-b" }),
        }),
      );
      expect(sameIdxCase.endTurnSpy).toHaveBeenCalledTimes(1);
      expect(sameIdxCase.endTurnSpy.mock.calls[0]?.[0]).toMatchObject({ combatantId: "c-b" });
      expect(sameIdxCase.startTurnSpy).toHaveBeenCalledTimes(1);

      // Case 3: Placement `"before"` (nextIdx = 0 < turn = 1) runs `_processTurnStart(A)` without prematurely ending B's turn!
      const beforeCase = makeDynamicCombat(true);
      const beforePlan = await CombatPF.prototype.actFromDelay.call(beforeCase.combat, beforeCase.cA.id, "before");
      expect(beforePlan).not.toBeNull();
      expect(beforeCase.combat.turn).toBe(0);
      expect((beforeCase.combat.combatant as { id: string }).id).toBe("c-a");
      expect(beforeCase.endTurnSpy).not.toHaveBeenCalled();
      expect(beforeCase.startTurnSpy).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("serializes in-flight turn-park clicks and blocks stale turn overwrites across pending initiative writes (Sol R8 P2-2)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    const { handleCombatTurnParkSocketMessage } = await import("../../module/ux-next/combat-turn-park-socket");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      const playerUser = { id: "u-player", isGM: false, active: true };
      const chatCreateSpy = vi.fn(async () => ({}));
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy };

      // 1. In-flight double-click race on direct `actFromDelay` AND relayed `handleCombatTurnParkSocketMessage`:
      //    Two concurrent requests arrive while the first initiative write is pending -> ONLY first succeeds!
      let releaseFirstWrite!: () => void;
      const firstWriteGate = new Promise<void>((r) => { releaseFirstWrite = r; });
      const cDelayed = {
        id: "c-del",
        name: "Concurrent Delayer",
        initiative: 25,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "delay", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => cDelayed.flags["pf1-next"]?.[k] ?? null,
        testUserPermission: (u: { id?: string }) => u?.id === playerUser.id,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          await firstWriteGate;
          if (typeof patch.initiative === "number") cDelayed.initiative = patch.initiative;
          delete cDelayed.flags["pf1-next"]!.turnPark;
          return cDelayed;
        }),
      };
      const cActive = {
        id: "c-act",
        name: "Active Foe",
        initiative: 15,
        isOwner: true,
        flags: { "pf1-next": {} },
        getFlag: () => null,
        testUserPermission: () => false,
      };
      const cLater = {
        id: "c-lat",
        name: "Slow Foe",
        initiative: 5,
        isOwner: true,
        flags: { "pf1-next": {} },
        getFlag: () => null,
        testUserPermission: () => false,
      };
      const raceList = [cDelayed, cActive, cLater];
      const raceMap = new Map(raceList.map((x) => [x.id, x]));
      const raceCombat: Record<string, unknown> = {
        id: "cmb-race",
        started: true,
        round: 1,
        turn: 1,
        combatants: {
          get: (id: string) => raceMap.get(id),
          contents: raceList,
          [Symbol.iterator]: () => raceList[Symbol.iterator](),
        },
        get turns() {
          return [...raceList].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        get combatant() {
          return (raceCombat.turns as typeof raceList)[raceCombat.turn as number] ?? null;
        },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.turn === "number") raceCombat.turn = patch.turn;
          return raceCombat;
        }),
        actFromDelay: CombatPF.prototype.actFromDelay,
        triggerReady: CombatPF.prototype.triggerReady,
      };
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser, get: (id: string) => (id === gmUser.id ? gmUser : (id === playerUser.id ? playerUser : undefined)) },
        combats: { get: (id: string) => (id === raceCombat.id ? raceCombat : undefined) },
        system: { id: "pf1" },
      };

      const relayReplies: Array<Record<string, unknown>> = [];
      const relayRt = {
        systemId: "pf1",
        game: {
          ...((globalThis as unknown as { game: Record<string, unknown> }).game),
          socket: { emit: (_ch: string, payload: Record<string, unknown>) => { relayReplies.push(payload); } },
        },
      };

      const p1 = CombatPF.prototype.actFromDelay.call(raceCombat, cDelayed.id, "after");
      const p2 = CombatPF.prototype.actFromDelay.call(raceCombat, cDelayed.id, "after");
      const p3 = handleCombatTurnParkSocketMessage(
        {
          eventType: "pf1NextCombatTurnParkAction",
          requestId: "race-relay-1",
          action: "actFromDelay",
          combatId: raceCombat.id,
          combatantId: cDelayed.id,
          expectedRound: 1,
          expectedActiveCombatantId: cActive.id,
        },
        playerUser.id,
        relayRt as never,
      );
      releaseFirstWrite();
      const [r1, r2] = await Promise.all([p1, p2, p3]);
      expect(r1).not.toBeNull();
      expect(r2).toBeNull();
      expect(cDelayed.update).toHaveBeenCalledTimes(1);
      expect(raceCombat.update).toHaveBeenCalledTimes(1);
      expect(chatCreateSpy).toHaveBeenCalledTimes(1);
      expect(relayReplies).toEqual([
        expect.objectContaining({ requestId: "race-relay-1", ok: false, reason: "stale-turn" }),
      ]);

      // 1b. Concurrent Ready double-click via GM relay (active combatant stays unchanged -> second hits `turn-park-consumed`!)
      let releaseReadyWrite!: () => void;
      const readyWriteGate = new Promise<void>((r) => { releaseReadyWrite = r; });
      const cRdyConc = {
        id: "c-rdy-conc",
        name: "Concurrent Readier",
        initiative: 5,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "ready", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => cRdyConc.flags["pf1-next"]?.[k] ?? null,
        testUserPermission: (u: { id?: string }) => u?.id === playerUser.id,
        update: vi.fn(async (patch: Record<string, unknown>, opts?: { combatTurn?: number }) => {
          await readyWriteGate;
          if (typeof patch.initiative === "number") cRdyConc.initiative = patch.initiative;
          delete cRdyConc.flags["pf1-next"]!.turnPark;
          if (typeof opts?.combatTurn === "number") rdyConcCombat.turn = opts.combatTurn;
          return cRdyConc;
        }),
      };
      const cRdyAct = { id: "c-rdy-act", name: "Active Ogre", initiative: 15, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null, testUserPermission: () => false };
      const rdyConcList = [cRdyAct, cRdyConc];
      const rdyConcMap = new Map(rdyConcList.map((x) => [x.id, x]));
      const rdyConcCombat: Record<string, unknown> = {
        id: "cmb-rdy-conc",
        started: true,
        round: 1,
        turn: 0,
        combatants: {
          get: (id: string) => rdyConcMap.get(id),
          contents: rdyConcList,
          [Symbol.iterator]: () => rdyConcList[Symbol.iterator](),
        },
        get turns() {
          return [...rdyConcList].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        get combatant() {
          return (rdyConcCombat.turns as typeof rdyConcList)[rdyConcCombat.turn as number] ?? null;
        },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.turn === "number") rdyConcCombat.turn = patch.turn;
          return rdyConcCombat;
        }),
        triggerReady: CombatPF.prototype.triggerReady,
      };
      const rdyReplies: Array<Record<string, unknown>> = [];
      const rdyRelayRt = {
        systemId: "pf1",
        game: {
          user: gmUser,
          users: { activeGM: gmUser, get: (id: string) => (id === gmUser.id ? gmUser : (id === playerUser.id ? playerUser : undefined)) },
          combats: { get: (id: string) => (id === rdyConcCombat.id ? rdyConcCombat : undefined) },
          system: { id: "pf1" },
          socket: { emit: (_ch: string, payload: Record<string, unknown>) => { rdyReplies.push(payload); } },
        },
      };
      (globalThis as Record<string, unknown>).game = rdyRelayRt.game;
      const rr1 = handleCombatTurnParkSocketMessage(
        { eventType: "pf1NextCombatTurnParkAction", requestId: "rdy-1", action: "triggerReady", combatId: rdyConcCombat.id, combatantId: cRdyConc.id, expectedRound: 1, expectedActiveCombatantId: cRdyAct.id },
        playerUser.id,
        rdyRelayRt as never,
      );
      const rr2 = handleCombatTurnParkSocketMessage(
        { eventType: "pf1NextCombatTurnParkAction", requestId: "rdy-2", action: "triggerReady", combatId: rdyConcCombat.id, combatantId: cRdyConc.id, expectedRound: 1, expectedActiveCombatantId: cRdyAct.id },
        playerUser.id,
        rdyRelayRt as never,
      );
      releaseReadyWrite();
      await Promise.all([rr1, rr2]);
      expect(cRdyConc.update).toHaveBeenCalledTimes(1);
      expect(rdyReplies).toEqual([
        expect.objectContaining({ requestId: "rdy-1", ok: true }),
        expect.objectContaining({ requestId: "rdy-2", ok: false, reason: "turn-park-consumed" }),
      ]);
      // Restore game pointing to raceCombat for step 2
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser, get: (id: string) => (id === gmUser.id ? gmUser : (id === playerUser.id ? playerUser : undefined)) },
        combats: { get: (id: string) => (id === raceCombat.id ? raceCombat : undefined) },
        system: { id: "pf1" },
      };

      // 2. External turn advance DURING a pending Delay initiative write MUST NOT be overwritten by Delay's turn update!
      cDelayed.initiative = 25;
      cDelayed.flags["pf1-next"]!.turnPark = { kind: "delay", round: 1 };
      raceCombat.round = 1;
      raceCombat.turn = 1;
      (raceCombat.update as ReturnType<typeof vi.fn>).mockClear();
      cDelayed.update = vi.fn(async (patch: Record<string, unknown>) => {
        if (typeof patch.initiative === "number") cDelayed.initiative = patch.initiative;
        delete cDelayed.flags["pf1-next"]!.turnPark;
        // Simulate GM clicking Next Turn -> Round 2 (or moving to Slow Foe) mid-write!
        raceCombat.round = 2;
        raceCombat.turn = 0;
        return cDelayed;
      });
      const abortedDelay = await CombatPF.prototype.actFromDelay.call(raceCombat, cDelayed.id, "after");
      expect(abortedDelay).toBeNull();
      expect(raceCombat.update).not.toHaveBeenCalled();
      expect(raceCombat.round).toBe(2);
      expect(raceCombat.turn).toBe(0);

      // 3. External turn advance DURING a pending Ready initiative write MUST NOT be reverted by Ready's fallback reindex!
      const cReadier = {
        id: "c-rdy",
        name: "Ready Archer",
        initiative: 5,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "ready", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => cReadier.flags["pf1-next"]?.[k] ?? null,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.initiative === "number") cReadier.initiative = patch.initiative;
          delete cReadier.flags["pf1-next"]!.turnPark;
          // Simulate GM advancing turn to cOther (turn 2 -> now index 2/3, or round 2) during the pending write!
          readyCombat.turn = 2;
          return cReadier;
        }),
      };
      const cTrig = { id: "c-trig", name: "Triggering Ogre", initiative: 15, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const cNext = { id: "c-next", name: "Following Goblin", initiative: 10, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const readyList = [cTrig, cNext, cReadier];
      const readyMap = new Map(readyList.map((x) => [x.id, x]));
      const readyCombat: Record<string, unknown> = {
        id: "cmb-ready-race",
        started: true,
        round: 1,
        turn: 0, // Triggering Ogre at index 0
        combatants: {
          get: (id: string) => readyMap.get(id),
          contents: readyList,
          [Symbol.iterator]: () => readyList[Symbol.iterator](),
        },
        get turns() {
          return [...readyList].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        get combatant() {
          return (readyCombat.turns as typeof readyList)[readyCombat.turn as number] ?? null;
        },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.turn === "number") readyCombat.turn = patch.turn;
          return readyCombat;
        }),
      };
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === readyCombat.id ? readyCombat : undefined) },
        system: { id: "pf1" },
      };
      const rdyRes = await CombatPF.prototype.triggerReady.call(readyCombat, cReadier.id);
      expect(rdyRes).not.toBeNull();
      // Fallback reindex MUST NOT overwrite the external turn advance to index 2 (Following Goblin)!
      expect(readyCombat.update).not.toHaveBeenCalled();
      expect(readyCombat.turn).toBe(2);
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("preserves departing turn-end and skipped-turn live actors across Socket.IO JSON round-trip (Opus R9 P1 / Sol R9 P2-2)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      const makeActor = (id: string, name: string) => ({
        id,
        uuid: `Actor.${id}`,
        name,
        activeOwner: { isSelf: true },
        effects: [],
        items: [],
        flags: { "pf1-next": {} },
        getFlag: () => null,
        expireActiveEffects: vi.fn(async () => undefined),
      });
      const actA = makeActor("a-a", "Hero A");
      const actB = makeActor("a-b", "Hero B");
      const actC = makeActor("a-c", "Hero C");

      const makeCombatant = (id: string, name: string, init: number, actorObj: ReturnType<typeof makeActor>, park?: Record<string, unknown>) => {
        const obj: Record<string, unknown> = {
          id,
          name,
          initiative: init,
          tokenId: `tok-${id}`,
          isOwner: true,
          flags: { "pf1-next": park ? { turnPark: park } : {} } as Record<string, Record<string, unknown>>,
          get actor() { return actorObj; },
          getFlag: (_ns: string, k: string) => (obj.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.[k] ?? null,
          // Emulate Foundry v14 Document#toJSON(): plain data without live `.actor` getter!
          toJSON() { return { _id: id, name, initiative: obj.initiative, actorId: actorObj.id }; },
          update: vi.fn(async (patch: Record<string, unknown>, opts?: { combatTurn?: number }) => {
            if (typeof patch.initiative === "number") obj.initiative = patch.initiative;
            if ("flags.pf1-next.-=turnPark" in patch || "flags.pf1-next.turnPark" in patch) {
              delete (obj.flags as Record<string, Record<string, unknown>>)["pf1-next"]!.turnPark;
            }
            if (typeof opts?.combatTurn === "number") combat.turn = opts.combatTurn;
            return obj;
          }),
        };
        return obj;
      };

      const cA = makeCombatant("c-a", "Hero A", 20, actA, { kind: "delay", round: 1 });
      const cB = makeCombatant("c-b", "Hero B", 15, actB);
      const cC = makeCombatant("c-c", "Hero C", 10, actC);
      const list = [cA, cB, cC];
      const byId = new Map(list.map((c) => [String(c.id), c]));

      const combat: Record<string, unknown> = {
        id: "cmb-json-rt",
        started: true,
        round: 1,
        turn: 1, // Hero B active
        combatants: {
          get: (id: string) => byId.get(id),
          contents: list,
          [Symbol.iterator]: () => list[Symbol.iterator](),
        },
        get turns() {
          return [...list].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        get combatant() {
          return (combat.turns as typeof list)[combat.turn as number] ?? null;
        },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        _isForwardTime: CombatPF.prototype._isForwardTime,
        _collectSkippedOccurrences: CombatPF.prototype._collectSkippedOccurrences,
        _handleSkippedTurns: CombatPF.prototype._handleSkippedTurns,
        _processEndTurn: CombatPF.prototype._processEndTurn,
        _processTurnStart: vi.fn(async () => undefined),
        _processInitiative: vi.fn(async () => undefined),
        _onNewTurn: CombatPF.prototype._onNewTurn,
        // Emulate real Foundry v14 Client -> Server JSON round-trip -> _onUpdate!
        update: vi.fn(async (patch: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
          const preCtx: Record<string, unknown> = { ...opts };
          await CombatPF.prototype._preUpdate.call(combat, patch, preCtx, gmUser);
          // Assert `_preUpdate` stored ONLY JSON-safe scalar metadata (NO live `combatant` document object!)
          const fromMeta = (preCtx.pf1 as { from?: Record<string, unknown> } | undefined)?.from;
          if (fromMeta) {
            expect("combatant" in fromMeta).toBe(false);
          }
          const changed: Record<string, unknown> = { _id: combat.id };
          if (typeof patch.turn === "number" && patch.turn !== combat.turn) {
            combat.turn = patch.turn;
            changed.turn = patch.turn;
          }
          const wireCtx = JSON.parse(JSON.stringify(preCtx)) as Record<string, unknown>;
          CombatPF.prototype._onUpdate.call(combat, changed, wireCtx, gmUser.id);
          // Flush async `_onNewTurn` microtasks
          await new Promise((r) => setTimeout(r, 15));
          return combat;
        }),
      };

      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === combat.id ? combat : undefined) },
        time: { worldTime: 100 },
        system: { id: "pf1" },
      };
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async () => ({})) };

      // 1. Act Now ("after" Hero B) with full JSON round-trip MUST run Hero B's `expireActiveEffects({ event: "turnEnd" })`!
      const delayPlan = await CombatPF.prototype.actFromDelay.call(combat, "c-a", "after");
      expect(delayPlan).not.toBeNull();
      expect(actB.expireActiveEffects).toHaveBeenCalledTimes(1);
      expect(actB.expireActiveEffects).toHaveBeenCalledWith(expect.objectContaining({ event: "turnEnd", activeCombatantId: "c-b" }));

      // 2. Ordinary forward turn with JSON round-trip MUST run Hero A's turn-end!
      // Order is now [B(15), A(12.5)*, C(10)] at turn=1 -> advance to turn=2 (C)
      await (combat.update as (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown>)({ turn: 2 }, { direction: 1 });
      expect(actA.expireActiveEffects).toHaveBeenCalledTimes(1);
      expect(actA.expireActiveEffects).toHaveBeenCalledWith(expect.objectContaining({ event: "turnEnd", activeCombatantId: "c-a" }));

      // 3. Multi-turn skip (turn 0 -> turn 2, skipping index 1 Hero A) with JSON round-trip MUST resolve live skipped combatant!
      combat.turn = 0; // Hero B
      actB.expireActiveEffects.mockClear();
      actA.expireActiveEffects.mockClear();
      await (combat.update as (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown>)({ turn: 2 }, { direction: 1 });
      expect(actB.expireActiveEffects).toHaveBeenCalledTimes(1);
      expect(actA.expireActiveEffects).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("resumes an interrupted combatant after before-placement Delay without replaying turn-start twice (Sol R9 P2-3)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      const actA = {
        id: "a-ba",
        uuid: "Actor.a-ba",
        name: "Delayed Rogue",
        activeOwner: { isSelf: true },
        effects: [],
        items: [],
        flags: { "pf1-next": {} },
        getFlag: () => null,
        expireActiveEffects: vi.fn(async () => undefined),
      };
      const actB = {
        id: "a-bb",
        uuid: "Actor.a-bb",
        name: "Interrupted Fighter",
        activeOwner: { isSelf: true },
        effects: [],
        items: [],
        flags: { "pf1-next": {} },
        getFlag: () => null,
        expireActiveEffects: vi.fn(async () => undefined),
      };
      const makeComb = (id: string, name: string, init: number, actorObj: typeof actA, flagsInit: Record<string, unknown>) => {
        const c: Record<string, unknown> = {
          id,
          name,
          initiative: init,
          isOwner: true,
          flags: { "pf1-next": { ...flagsInit } } as Record<string, Record<string, unknown>>,
          get actor() { return actorObj; },
          getFlag: (_ns: string, k: string) => (c.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.[k] ?? null,
          update: vi.fn(async (patch: Record<string, unknown>, opts?: { combatTurn?: number }) => {
            const pf = (c.flags as Record<string, Record<string, unknown>>)["pf1-next"]!;
            if (typeof patch.initiative === "number") c.initiative = patch.initiative;
            for (const [k, v] of Object.entries(patch)) {
              if (k.startsWith("flags.pf1-next.-=")) {
                delete pf[k.slice("flags.pf1-next.-=".length)];
              } else if (k.startsWith("flags.pf1-next.")) {
                pf[k.slice("flags.pf1-next.".length)] = v;
              }
            }
            if (typeof opts?.combatTurn === "number") combat.turn = opts.combatTurn;
            return c;
          }),
        };
        return c;
      };
      const cA = makeComb("c-ba", "Delayed Rogue", 20, actA, { turnPark: { kind: "delay", round: 1 } });
      const cB = makeComb("c-bb", "Interrupted Fighter", 15, actB, { aoosUsed: 1, turnStartProcessedRound: 1 });
      const list = [cA, cB];
      const byId = new Map(list.map((x) => [String(x.id), x]));
      const combat: Record<string, unknown> = {
        id: "cmb-before-seq",
        started: true,
        round: 1,
        turn: 1, // Fighter B already started Round 1 and spent 1 AoO!
        combatants: {
          get: (id: string) => byId.get(id),
          contents: list,
          [Symbol.iterator]: () => list[Symbol.iterator](),
        },
        get turns() {
          return [...list].sort((a, b) => Number(b.initiative) - Number(a.initiative));
        },
        get combatant() {
          return (combat.turns as typeof list)[combat.turn as number] ?? null;
        },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        _isForwardTime: CombatPF.prototype._isForwardTime,
        _collectSkippedOccurrences: CombatPF.prototype._collectSkippedOccurrences,
        _handleSkippedTurns: CombatPF.prototype._handleSkippedTurns,
        _processEndTurn: CombatPF.prototype._processEndTurn,
        _processTurnStart: CombatPF.prototype._processTurnStart,
        _processInitiative: vi.fn(async () => undefined),
        _onNewTurn: CombatPF.prototype._onNewTurn,
        update: vi.fn(async (patch: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
          const preCtx: Record<string, unknown> = { ...opts };
          await CombatPF.prototype._preUpdate.call(combat, patch, preCtx, gmUser);
          const changed: Record<string, unknown> = { _id: combat.id };
          if (typeof patch.round === "number" && patch.round !== combat.round) {
            combat.round = patch.round;
            changed.round = patch.round;
          }
          if (typeof patch.turn === "number" && patch.turn !== combat.turn) {
            combat.turn = patch.turn;
            changed.turn = patch.turn;
          }
          const wireCtx = JSON.parse(JSON.stringify(preCtx)) as Record<string, unknown>;
          CombatPF.prototype._onUpdate.call(combat, changed, wireCtx, gmUser.id);
          await new Promise((r) => setTimeout(r, 15));
          return combat;
        }),
      };

      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === combat.id ? combat : undefined) },
        time: { worldTime: 200 },
        system: { id: "pf1" },
      };
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async () => ({})) };

      // 1. Rogue A acts BEFORE Fighter B in Round 1 -> Rogue starts turn, Fighter's turn-end does NOT fire!
      const beforePlan = await CombatPF.prototype.actFromDelay.call(combat, "c-ba", "before");
      expect(beforePlan).not.toBeNull();
      expect((combat.combatant as { id: string }).id).toBe("c-ba");
      expect(actB.expireActiveEffects).not.toHaveBeenCalled();

      // 2. Rogue A finishes turn and advances to Fighter B in the SAME Round 1 ->
      //    Rogue A ends turn, Fighter B resumes WITHOUT replaying turn-start (aoosUsed stays 1, NO second turnStart expiry!)
      await (combat.update as (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown>)({ turn: 1 }, { direction: 1 });
      expect((combat.combatant as { id: string }).id).toBe("c-bb");
      expect(actA.expireActiveEffects).toHaveBeenCalledWith(expect.objectContaining({ event: "turnEnd", activeCombatantId: "c-ba" }));
      expect((cB.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.aoosUsed).toBe(1);
      expect(actB.expireActiveEffects).not.toHaveBeenCalledWith(expect.objectContaining({ event: "turnStart" }));

      // 3. Next round (Round 2) arriving on Fighter B runs turn-start normally again (resets aoosUsed to 0)!
      await (combat.update as (d: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown>)({ round: 2, turn: 1 }, { direction: 1 });
      expect((cB.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.aoosUsed).toBe(0);
      expect(actB.expireActiveEffects).toHaveBeenCalledWith(expect.objectContaining({ event: "turnStart", round: 2 }));
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("prevents Delay and Ready from overwriting a same-round Next Turn via lock, _preUpdateOperation, and epoch recovery (Sol R9 P2-1)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatantPF } = await import("../../module/documents/combatant.mjs");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: vi.fn(async () => ({})) };

      // 1. Write-boundary check: `CombatantPF._preUpdateOperation` aborts embedded write when combat already moved B -> C!
      const boundaryParent = { started: true, round: 1, combatant: { id: "c-c" } };
      const blocked = await CombatantPF._preUpdateOperation(
        [],
        { parent: boundaryParent, pf1: { turnParkCheck: { expectedRound: 1, expectedActiveCombatantId: "c-b" } } },
        gmUser,
      );
      expect(blocked).toBe(false);
      const allowed = await CombatantPF._preUpdateOperation(
        [],
        { parent: boundaryParent, pf1: { turnParkCheck: { expectedRound: 1, expectedActiveCombatantId: "c-c" } } },
        gmUser,
      );
      expect(allowed).toBe(true);

      // 2. Wire-level ordering where Next Turn (B -> C) commits & fires `_onUpdate` FIRST, and THEN
      //    Foundry v14 server applies the in-flight embedded update's stale `combatTurn` reverting `turn` back to B!
      //    Verify BOTH `actFromDelay` AND `triggerReady` detect `_pf1TurnEpoch` mismatch, ROLL BACK A's
      //    initiative/hasActed/turnPark, AND restore C cleanly! (Sol R10 P1-1 / Opus R10 P2-1)
      for (const mode of ["delay", "ready"] as const) {
        const origInit = mode === "delay" ? 20 : 5;
        let firstWriteDone = false;
        const cA = {
          id: "c-a",
          name: "Mover A",
          initiative: origInit,
          isOwner: true,
          flags: { "pf1-next": { hasActed: false, turnPark: { kind: mode, round: 1 } } } as Record<string, Record<string, unknown>>,
          getFlag: (_ns: string, k: string) => cA.flags["pf1-next"]?.[k] ?? null,
          update: vi.fn(async (patch: Record<string, unknown>, opts?: { combatTurn?: number }) => {
            if (!firstWriteDone) {
              firstWriteDone = true;
              // Step A: Concurrent Next Turn (B -> C) commits on the server & broadcasts `_onUpdate` FIRST!
              const cIdxBeforeSort = (combat.turns as typeof list).findIndex((t) => t.id === "c-c");
              combat.turn = cIdxBeforeSort;
              CombatPF.prototype._onUpdate.call(combat, { turn: cIdxBeforeSort }, { direction: 1 }, gmUser.id);
            }
            // Apply patch faithfully (both forward write AND rollback write!)
            const pf = cA.flags["pf1-next"]!;
            if (typeof patch.initiative === "number") cA.initiative = patch.initiative;
            for (const [k, v] of Object.entries(patch)) {
              if (k.startsWith("flags.pf1-next.-=")) {
                delete pf[k.slice("flags.pf1-next.-=".length)];
              } else if (k.startsWith("flags.pf1-next.")) {
                pf[k.slice("flags.pf1-next.".length)] = v;
              }
            }
            if (typeof opts?.combatTurn === "number") combat.turn = opts.combatTurn;
            return cA;
          }),
        };
        const cB = { id: "c-b", name: "Departing B", initiative: 15, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
        const cC = { id: "c-c", name: "Advanced C", initiative: 10, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
        const list = [cA, cB, cC];
        const byId = new Map(list.map((x) => [x.id, x]));
        const combat: Record<string, unknown> = {
          id: `cmb-wire-race-${mode}`,
          started: true,
          round: 1,
          turn: mode === "delay" ? 1 : 0, // Active B
          combatants: {
            get: (id: string) => byId.get(id),
            contents: list,
            [Symbol.iterator]: () => list[Symbol.iterator](),
          },
          get turns() {
            return [...list].sort((a, b) => Number(b.initiative) - Number(a.initiative));
          },
          get combatant() {
            return (combat.turns as typeof list)[combat.turn as number] ?? null;
          },
          _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
          _onNewTurn: vi.fn(async () => undefined),
          update: vi.fn(async (patch: Record<string, unknown>, opts: Record<string, unknown> = {}) => {
            if (typeof patch.turn === "number") combat.turn = patch.turn;
            CombatPF.prototype._onUpdate.call(combat, patch, opts, gmUser.id);
            return combat;
          }),
        };
        (globalThis as Record<string, unknown>).game = {
          user: gmUser,
          users: { activeGM: gmUser },
          combats: { get: (id: string) => (id === combat.id ? combat : undefined) },
          time: { worldTime: 300 },
          system: { id: "pf1" },
        };

        const res = mode === "delay"
          ? await CombatPF.prototype.actFromDelay.call(combat, "c-a", "after")
          : await CombatPF.prototype.triggerReady.call(combat, "c-a");
        expect(res).toBeNull();
        // C MUST be restored as active AND A MUST retain its original initiative, hasActed, and turnPark!
        expect((combat.combatant as { id: string }).id).toBe("c-c");
        expect(cA.initiative).toBe(origInit);
        expect(cA.flags["pf1-next"]?.hasActed).toBe(false);
        expect(cA.flags["pf1-next"]?.turnPark).toEqual({ kind: mode, round: 1 });
      }

      // 3. Authoritative GM serialization: `combat.nextTurn()` starting first commits B -> C before concurrent `actFromDelay` runs!
      let releaseNextTurn!: () => void;
      const nextTurnGate = new Promise<void>((r) => { releaseNextTurn = r; });
      const sA = {
        id: "s-a",
        name: "Serialized A",
        initiative: 20,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "delay", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => sA.flags["pf1-next"]?.[k] ?? null,
        update: vi.fn(async () => sA),
      };
      const sB = { id: "s-b", name: "Serialized B", initiative: 15, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const sC = { id: "s-c", name: "Serialized C", initiative: 10, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const sList = [sA, sB, sC];
      const sMap = new Map(sList.map((x) => [x.id, x]));
      const serialCombat = Object.create(CombatPF.prototype) as Record<string, unknown>;
      Object.assign(serialCombat, {
        id: "cmb-serial-next",
        started: true,
        round: 1,
        turn: 1, // B active
        settings: {},
        combatants: {
          get: (id: string) => sMap.get(id),
          contents: sList,
          [Symbol.iterator]: () => sList[Symbol.iterator](),
        },
        update: vi.fn(async (patch: Record<string, unknown>) => {
          await nextTurnGate;
          if (typeof patch.turn === "number") serialCombat.turn = patch.turn;
          return serialCombat;
        }),
      });
      Object.defineProperties(serialCombat, {
        turns: {
          configurable: true,
          get: () => [...sList].sort((a, b) => Number(b.initiative) - Number(a.initiative)),
        },
        combatant: {
          configurable: true,
          get: () => (serialCombat.turns as typeof sList)[serialCombat.turn as number] ?? null,
        },
      });
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === serialCombat.id ? serialCombat : undefined) },
        time: { worldTime: 400 },
        system: { id: "pf1" },
      };

      const nextTurnPromise = CombatPF.prototype.nextTurn.call(serialCombat);
      const concurrentDelayPromise = CombatPF.prototype.actFromDelay.call(serialCombat, "s-a", "after", {
        expectedRound: 1,
        expectedActiveCombatantId: "s-b",
      });
      releaseNextTurn();
      const [, delayOutcome] = await Promise.all([nextTurnPromise, concurrentDelayPromise]);
      expect(delayOutcome).toBeNull();
      expect(sA.update).not.toHaveBeenCalled();
      expect((serialCombat.combatant as { id: string }).id).toBe("s-c");
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });

  it("serializes immediate Next Turn lifecycle order, atomic round wrap, partial batch rejection, native turn-start suppression, player nextTurn relay, and deleted combatant lookup (Round 11)", async () => {
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatPF } = await import("../../module/documents/combat.mjs");
    // @ts-expect-error -- PF1 document .mjs module
    const { CombatantPF } = await import("../../module/documents/combatant.mjs");
    const {
      handleCombatTurnParkReplySocketMessage,
      handleCombatTurnParkSocketMessage,
    } = await import("../../module/ux-next/combat-turn-park-socket");
    const origGame = (globalThis as Record<string, unknown>).game;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;

    try {
      const gmUser = { id: "u-gm", isGM: true, isActiveGM: true, active: true };
      const playerUser = { id: "u-player", isGM: false, active: true };
      const chatCreateSpy = vi.fn(async () => ({}));
      (globalThis as Record<string, unknown>).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as Record<string, unknown>).ChatMessage = { create: chatCreateSpy };

      // 1. Sol R10 P1-2 + P2-5: Immediate Next Turn while `"before"` Delay's flag write is pending
      //    - Captures incoming occurrence synchronously so Rogue A gets turn-start (NEVER Fighter B!)
      //    - Serializes `_onNewTurn` strictly in update order
      //    - Suppresses native `_manageTurnEvents` start-turn on Fighter B while firing native `_onEndTurn` on Rogue A!
      let releaseFlagWrite!: () => void;
      const flagWriteGate = new Promise<void>((r) => { releaseFlagWrite = r; });
      const turnStartTargets: string[] = [];
      const turnEndTargets: string[] = [];
      const nativeEndTargets: string[] = [];
      const nativeFallbackCalled = vi.fn();
      const actRogue = { id: "a-r", uuid: "Actor.a-r", name: "Rogue", activeOwner: { isSelf: true }, effects: [], items: [], flags: {}, getFlag: () => null, expireActiveEffects: vi.fn(async () => undefined) };
      const actFighter = { id: "a-f", uuid: "Actor.a-f", name: "Fighter", activeOwner: { isSelf: true }, effects: [], items: [], flags: {}, getFlag: () => null, expireActiveEffects: vi.fn(async () => undefined) };
      const cRogue: Record<string, unknown> = {
        id: "c-rogue",
        name: "Rogue",
        initiative: 17.5,
        isOwner: true,
        flags: { "pf1-next": {} } as Record<string, Record<string, unknown>>,
        get actor() { return actRogue; },
        getFlag: (_ns: string, k: string) => (cRogue.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.[k] ?? null,
        update: vi.fn(async () => cRogue),
      };
      const cFighter: Record<string, unknown> = {
        id: "c-fighter",
        name: "Fighter",
        initiative: 15,
        isOwner: true,
        flags: { "pf1-next": { aoosUsed: 1 } } as Record<string, Record<string, unknown>>,
        get actor() { return actFighter; },
        getFlag: (_ns: string, k: string) => (cFighter.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.[k] ?? null,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if ("flags.pf1-next.delayInterruptedRound" in patch) {
            await flagWriteGate;
          }
          const pf = (cFighter.flags as Record<string, Record<string, unknown>>)["pf1-next"]!;
          for (const [k, v] of Object.entries(patch)) {
            if (k.startsWith("flags.pf1-next.-=")) delete pf[k.slice("flags.pf1-next.-=".length)];
            else if (k.startsWith("flags.pf1-next.")) pf[k.slice("flags.pf1-next.".length)] = v;
          }
          return cFighter;
        }),
      };
      const lcList = [cRogue, cFighter];
      const lcMap = new Map(lcList.map((x) => [String(x.id), x]));
      const lcCombat = Object.create(CombatPF.prototype) as Record<string, unknown>;
      Object.assign(lcCombat, {
        id: "cmb-lifecycle-order",
        started: true,
        round: 1,
        turn: 0, // After before-Delay jump: Rogue is at 0
        previous: { round: 1, turn: 0, combatantId: "c-rogue" },
        current: { round: 1, turn: 1, combatantId: "c-fighter" },
        combatants: { get: (id: string) => lcMap.get(id), contents: lcList, [Symbol.iterator]: () => lcList[Symbol.iterator]() },
        _nativeManageTurnEventsCalled: nativeFallbackCalled,
        _onEndTurn: vi.fn(async (comb: { id?: string }) => { nativeEndTargets.push(String(comb?.id)); }),
        _processTurnStart: vi.fn(async (_ch: unknown, ctx: { pf1?: { incoming?: { combatantId?: string } } }) => {
          turnStartTargets.push(String(ctx?.pf1?.incoming?.combatantId ?? (lcCombat.combatant as { id?: string })?.id));
        }),
        _processEndTurn: vi.fn(async (from: { combatantId?: string }) => {
          turnEndTargets.push(String(from?.combatantId));
        }),
        _processInitiative: vi.fn(async () => undefined),
      });
      Object.defineProperties(lcCombat, {
        turns: { configurable: true, get: () => lcList },
        combatant: { configurable: true, get: () => lcList[lcCombat.turn as number] ?? null },
      });
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === lcCombat.id ? lcCombat : undefined) },
        time: { worldTime: 500 },
        system: { id: "pf1" },
      };

      // Update 1 (`before` Delay -> Rogue at turn 0) starts and blocks awaiting Fighter's flag write
      CombatPF.prototype._onUpdate.call(
        lcCombat,
        { turn: 0 },
        { direction: 1, pf1: { delayActNow: true, delayPlacement: "before", departingCombatantId: "c-fighter", departingRound: 1, departingTurn: 1 } },
        gmUser.id,
      );
      // Immediately fire Update 2 (Next Turn Rogue -> Fighter at turn 1) BEFORE Update 1 finishes awaiting!
      lcCombat.turn = 1;
      CombatPF.prototype._onUpdate.call(
        lcCombat,
        { turn: 1 },
        { direction: 1, pf1: { from: { combatId: lcCombat.id, round: 1, turn: 0, combatantId: "c-rogue" } } },
        gmUser.id,
      );
      // Verify native `_manageTurnEvents` runs custom end-turn-only path (NOT super._manageTurnEvents!)
      await CombatPF.prototype._manageTurnEvents.call(Object.assign(Object.create(CombatPF.prototype), {
        started: true,
        combatants: lcCombat.combatants,
        previous: { round: 1, turn: 0, combatantId: "c-rogue" },
        current: { round: 1, turn: 1, combatantId: "c-fighter" },
        _pf1PendingNativeResumeSuppression: { round: 1, combatantId: "c-fighter" },
        _onEndTurn: lcCombat._onEndTurn,
        _nativeManageTurnEventsCalled: nativeFallbackCalled,
      }));
      expect(nativeEndTargets).toEqual(["c-rogue"]);
      expect(nativeFallbackCalled).not.toHaveBeenCalled();

      releaseFlagWrite();
      await (lcCombat._pf1TurnLifecycleQueue as Promise<unknown>);
      expect(turnStartTargets).toEqual(["c-rogue"]);
      expect(turnEndTargets).toEqual(["c-rogue"]);
      expect((cFighter.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.delayInterruptedRound).toBeUndefined();

      // 2. Sol R10 P2-3: Atomic round wrap under `exec:` lock — queued `"before"` Delay CANNOT sneak between
      //    end-of-round decision and `super.nextRound()`!
      let releaseWrap!: () => void;
      const wrapGate = new Promise<void>((r) => { releaseWrap = r; });
      const wA = {
        id: "w-a",
        name: "Wrap Delayer",
        initiative: 20,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "delay", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => wA.flags["pf1-next"]?.[k] ?? null,
        update: vi.fn(async () => wA),
      };
      const wB = { id: "w-b", name: "Last Fighter", initiative: 10, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const wList = [wA, wB];
      const wMap = new Map(wList.map((x) => [x.id, x]));
      const wrapCombat = Object.create(CombatPF.prototype) as Record<string, unknown>;
      Object.assign(wrapCombat, {
        id: "cmb-atomic-wrap",
        started: true,
        round: 1,
        turn: 1, // Last combatant active -> nextTurn wraps to Round 2!
        settings: {},
        combatants: { get: (id: string) => wMap.get(id), contents: wList, [Symbol.iterator]: () => wList[Symbol.iterator]() },
        update: vi.fn(async (patch: Record<string, unknown>) => {
          await wrapGate;
          if (typeof patch.round === "number") wrapCombat.round = patch.round;
          if (typeof patch.turn === "number") wrapCombat.turn = patch.turn;
          return wrapCombat;
        }),
      });
      Object.defineProperties(wrapCombat, {
        turns: { configurable: true, get: () => wList },
        combatant: { configurable: true, get: () => wList[wrapCombat.turn as number] ?? null },
      });
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === wrapCombat.id ? wrapCombat : undefined) },
        time: { worldTime: 600 },
        system: { id: "pf1" },
      };
      const wrapNextP = CombatPF.prototype.nextTurn.call(wrapCombat);
      const wrapDelayP = CombatPF.prototype.actFromDelay.call(wrapCombat, "w-a", "before", { expectedRound: 1, expectedActiveCombatantId: "w-b" });
      releaseWrap();
      const [, wrapDelayRes] = await Promise.all([wrapNextP, wrapDelayP]);
      expect(wrapCombat.round).toBe(2);
      expect(wrapDelayRes).toBeNull();
      expect(wA.update).not.toHaveBeenCalled();

      // 3. Sol R10 P2-4: Partial tied-initiative batch rejected both in `_preUpdateOperation` AND in `applyTurnParkInitiativeUpdates`!
      const partialBlocked = await CombatantPF._preUpdateOperation(
        [{ id: "c-neighbor" }],
        {
          parent: { started: true, round: 1, combatant: { id: "c-act" } },
          updates: [{ _id: "c-neighbor", initiative: 19.99 }],
          pf1: { turnParkCheck: { expectedRound: 1, expectedActiveCombatantId: "c-act", expectedBatchIds: ["c-mover", "c-neighbor"] } },
        },
        gmUser,
      );
      expect(partialBlocked).toBe(false);

      const pMover = {
        id: "p-mover",
        name: "Partial Mover",
        initiative: 25,
        isOwner: true,
        flags: { "pf1-next": { turnPark: { kind: "delay", round: 1 } } } as Record<string, Record<string, unknown>>,
        getFlag: (_ns: string, k: string) => pMover.flags["pf1-next"]?.[k] ?? null,
      };
      const pActive = { id: "p-act", name: "Active", initiative: 20, isOwner: true, flags: { "pf1-next": {} }, getFlag: () => null };
      const pNeighbor = {
        id: "p-nbr",
        name: "Tied Neighbor",
        initiative: 19.999999999999996,
        isOwner: true,
        flags: { "pf1-next": {} },
        getFlag: () => null,
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.initiative === "number") pNeighbor.initiative = patch.initiative;
          return pNeighbor;
        }),
      };
      const pList = [pMover, pActive, pNeighbor];
      const pMap = new Map(pList.map((x) => [x.id, x]));
      const partialCombat: Record<string, unknown> = {
        id: "cmb-partial-batch",
        started: true,
        round: 1,
        turn: 1,
        combatants: { get: (id: string) => pMap.get(id), contents: pList, [Symbol.iterator]: () => pList[Symbol.iterator]() },
        get turns() { return [...pList].sort((a, b) => Number(b.initiative) - Number(a.initiative)); },
        get combatant() { return pActive; },
        _toTrackerSnapshot: CombatPF.prototype._toTrackerSnapshot,
        // Emulate hook vetoing mover while neighbor commits!
        updateEmbeddedDocuments: vi.fn(async (_type: string, patches: Array<Record<string, unknown>>) => {
          const onlyNeighbor = patches.filter((p) => p._id === "p-nbr");
          for (const p of onlyNeighbor) {
            if (typeof p.initiative === "number") pNeighbor.initiative = p.initiative;
          }
          return onlyNeighbor.map((p) => ({ id: p._id, ...p }));
        }),
        update: vi.fn(async () => partialCombat),
      };
      (globalThis as Record<string, unknown>).game = {
        user: gmUser,
        users: { activeGM: gmUser },
        combats: { get: (id: string) => (id === partialCombat.id ? partialCombat : undefined) },
        system: { id: "pf1" },
      };
      chatCreateSpy.mockClear();
      const partialRes = await CombatPF.prototype.actFromDelay.call(partialCombat, "p-mover", "after");
      expect(partialRes).toBeNull();
      expect(partialCombat.update).not.toHaveBeenCalled();
      expect(chatCreateSpy).not.toHaveBeenCalled();
      expect(pNeighbor.initiative).toBe(19.999999999999996); // Neighbor rolled back cleanly!

      // 4. Opus R10 P2-2: Non-GM player `nextTurn()` routes through active GM's authoritative `exec:` lock!
      const pEndA = {
        id: "pe-a",
        name: "Player A",
        initiative: 20,
        isOwner: true,
        flags: { "pf1-next": {} },
        getFlag: () => null,
        testUserPermission: (u: { id?: string }) => u?.id === playerUser.id,
      };
      const pEndB = { id: "pe-b", name: "Foe B", initiative: 10, isOwner: false, flags: { "pf1-next": {} }, getFlag: () => null, testUserPermission: () => false };
      const peList = [pEndA, pEndB];
      const peMap = new Map(peList.map((x) => [x.id, x]));
      const peCombat = Object.create(CombatPF.prototype) as Record<string, unknown>;
      Object.assign(peCombat, {
        id: "cmb-player-end",
        started: true,
        round: 1,
        turn: 0,
        settings: {},
        combatants: { get: (id: string) => peMap.get(id), contents: peList, [Symbol.iterator]: () => peList[Symbol.iterator]() },
        update: vi.fn(async (patch: Record<string, unknown>) => {
          if (typeof patch.turn === "number") peCombat.turn = patch.turn;
          return peCombat;
        }),
      });
      Object.defineProperties(peCombat, {
        turns: { configurable: true, get: () => peList },
        combatant: { configurable: true, get: () => peList[peCombat.turn as number] ?? null },
      });
      const usersMap = new Map([[gmUser.id, gmUser], [playerUser.id, playerUser]]);
      const gmRt = {
        systemId: "pf1",
        game: {
          user: gmUser,
          users: { activeGM: gmUser, get: (id: string) => usersMap.get(id) },
          combats: { get: (id: string) => (id === peCombat.id ? peCombat : undefined) },
          system: { id: "pf1" },
          socket: { emit: (_ch: string, payload: unknown) => { handleCombatTurnParkReplySocketMessage(payload, gmUser.id); } },
        },
      };
      (globalThis as Record<string, unknown>).game = {
        user: playerUser,
        users: { activeGM: gmUser, get: (id: string) => usersMap.get(id) },
        combats: { get: (id: string) => (id === peCombat.id ? peCombat : undefined) },
        system: { id: "pf1" },
        socket: {
          emit: (_ch: string, payload: unknown) => {
            const prevG = (globalThis as Record<string, unknown>).game;
            (globalThis as Record<string, unknown>).game = gmRt.game;
            void handleCombatTurnParkSocketMessage(payload, playerUser.id, gmRt as never).finally(() => {
              (globalThis as Record<string, unknown>).game = prevG;
            });
          },
        },
      };
      await CombatPF.prototype.nextTurn.call(peCombat);
      expect(peCombat.turn).toBe(1);
      expect((peCombat.combatant as { id: string }).id).toBe("pe-b");

      // 5. Opus R10 P3-1: Deleted `combatantId` in `_processEndTurn` does NOT fall back to a different combatant at `ref.turn`!
      const survivorActor = { id: "a-surv", uuid: "Actor.a-surv", activeOwner: { isSelf: true }, expireActiveEffects: vi.fn(async () => undefined) };
      const survivorComb = { id: "c-surv", actor: survivorActor };
      const delCombat = {
        id: "cmb-deleted-ref",
        round: 1,
        combatants: { get: (id: string) => (id === "c-surv" ? survivorComb : undefined) },
        turns: [survivorComb],
      };
      (globalThis as Record<string, unknown>).game = { user: gmUser, time: { worldTime: 700 } };
      await CombatPF.prototype._processEndTurn.call(delCombat, { combatantId: "c-deleted", turn: 0, round: 1 }, {});
      expect(survivorActor.expireActiveEffects).not.toHaveBeenCalled();
    } finally {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
    }
  });
});
