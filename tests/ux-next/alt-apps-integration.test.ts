import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildPipelineBundleFromActor } from "../../module/applications/actor/alt-tactical-bridge.mjs";
import { createFigmentManagerState, placeFigmentMarker } from "../../module/combat-next/figment-manager";

interface FakeElement {
  dataset: Record<string, string>;
  value: string;
  textContent: string;
  classList: { toggle: ReturnType<typeof vi.fn>; contains: (cls: string) => boolean };
  listeners: Map<string, Array<(ev: unknown) => void>>;
  addEventListener: (type: string, fn: (ev: unknown) => void, opts?: { signal?: AbortSignal }) => void;
  dispatch: (type: string, ev?: Record<string, unknown>) => void;
  querySelector: (sel: string) => FakeElement | null;
  querySelectorAll: (sel: string) => FakeElement[];
  closest: (sel: string) => FakeElement | null;
  focus: ReturnType<typeof vi.fn>;
  click: ReturnType<typeof vi.fn>;
  childrenBySelector: Map<string, FakeElement[]>;
}

function makeFakeElement(overrides: Partial<FakeElement> = {}): FakeElement {
  const classes = new Set<string>();
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const childrenBySelector = new Map<string, FakeElement[]>();
  const el: FakeElement = {
    dataset: {},
    value: "",
    textContent: "",
    classList: {
      toggle: vi.fn((cls: string, force?: boolean) => {
        if (force === true) classes.add(cls);
        else if (force === false) classes.delete(cls);
        else if (classes.has(cls)) classes.delete(cls);
        else classes.add(cls);
      }),
      contains: (cls: string) => classes.has(cls),
    },
    listeners,
    addEventListener(type, fn, opts) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
      if (opts?.signal) {
        opts.signal.addEventListener("abort", () => {
          const cur = listeners.get(type) ?? [];
          listeners.set(type, cur.filter((f) => f !== fn));
        });
      }
    },
    dispatch(type, ev = {}) {
      const list = [...(listeners.get(type) ?? [])];
      for (const fn of list) {
        fn({
          currentTarget: el,
          target: el,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
          ...ev,
        });
      }
    },
    querySelector(sel) {
      return (childrenBySelector.get(sel) ?? [])[0] ?? null;
    },
    querySelectorAll(sel) {
      return childrenBySelector.get(sel) ?? [];
    },
    closest() {
      return null;
    },
    focus: vi.fn(),
    click: vi.fn(),
    childrenBySelector,
    ...overrides,
  };
  return el;
}

function getProp(obj: Record<string, unknown>, pathStr: string): unknown {
  return pathStr.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

function setProp(obj: Record<string, unknown>, pathStr: string, val: unknown): void {
  const keys = pathStr.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i]!;
    if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]!] = val;
}

function expandObject(flat: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) setProp(out, k, v);
  return out;
}

function mergeObject(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(target);
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = mergeObject(out[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

class FakeApplicationV2 {
  id: string;
  options: Record<string, unknown>;
  element: FakeElement | null = null;
  rendered = false;
  closed = false;
  renderCount = 0;

  constructor(options: Record<string, unknown> = {}) {
    this.options = options;
    this.id = String(options.id ?? "fake-app");
  }

  render() {
    this.rendered = true;
    this.renderCount += 1;
    return this;
  }

  async close() {
    this.closed = true;
    await (this as unknown as { _onClose?: (o: unknown) => unknown })._onClose?.({});
    return this;
  }
}

const FakeHandlebarsMixin = <T extends new (...args: unknown[]) => FakeApplicationV2>(Base: T) => Base;

describe("Alt-Sheet & PF1e-Next AppV2 Integration Suites", () => {
  const savedGlobals: Record<string, unknown> = {};
  const hookRegistry = new Map<string, Array<{ id: number; fn: (...args: unknown[]) => void }>>();
  let nextHookId = 1;
  let notifyInfo: ReturnType<typeof vi.fn>;
  let notifyWarn: ReturnType<typeof vi.fn>;
  let gameTimeAdvance: ReturnType<typeof vi.fn>;
  let chatCreate: ReturnType<typeof vi.fn>;

  let AltInspectorAppPF: any;
  let AltBuilderAppPF: any;
  let AltMetamagicAppPF: any;
  let AltDisbeliefTrackerAppPF: any;
  let AltAttackDialogPF: any;
  let AltSettingsEditorPF: any;
  let AltNoteEditorPF: any;
  let AltActorSheetMixin: any;

  beforeAll(async () => {
    for (const key of ["foundry", "game", "ui", "Hooks", "canvas", "CONFIG", "ChatMessage", "Roll"]) {
      savedGlobals[key] = (globalThis as Record<string, unknown>)[key];
    }

    notifyInfo = vi.fn();
    notifyWarn = vi.fn();
    gameTimeAdvance = vi.fn(async () => undefined);
    chatCreate = vi.fn(async (data: unknown) => data);

    (globalThis as Record<string, unknown>).foundry = {
      applications: {
        api: {
          ApplicationV2: FakeApplicationV2,
          HandlebarsApplicationMixin: FakeHandlebarsMixin,
        },
        handlebars: {
          renderTemplate: vi.fn(async (_tpl: string, ctx: Record<string, unknown>) => `<div class="pf1-next-card">${String(ctx.weaponName ?? "")}</div>`),
        },
      },
      utils: {
        getProperty: getProp,
        setProperty: setProp,
        expandObject,
        mergeObject,
      },
    };
    (globalThis as Record<string, unknown>).ui = {
      notifications: { info: notifyInfo, warn: notifyWarn, error: vi.fn() },
    };
    (globalThis as Record<string, unknown>).game = {
      user: { isGM: true, targets: new Set() },
      time: { advance: gameTimeAdvance },
      i18n: { localize: (k: string) => k },
      settings: { get: () => "paizo_1pp" },
    };
    (globalThis as Record<string, unknown>).CONFIG = { time: { roundTime: 6 } };
    (globalThis as Record<string, unknown>).Hooks = {
      on: vi.fn((name: string, fn: (...args: unknown[]) => void) => {
        const id = nextHookId++;
        const list = hookRegistry.get(name) ?? [];
        list.push({ id, fn });
        hookRegistry.set(name, list);
        return id;
      }),
      off: vi.fn((name: string, id: number) => {
        const list = hookRegistry.get(name) ?? [];
        hookRegistry.set(name, list.filter((entry) => entry.id !== id));
      }),
      callAll: vi.fn(),
    };
    (globalThis as Record<string, unknown>).canvas = {
      grid: { size: 100, distance: 5 },
      tokens: { controlled: [], placeables: [] },
    };
    (globalThis as Record<string, unknown>).ChatMessage = {
      create: chatCreate,
      getSpeaker: () => ({ alias: "Actor" }),
      applyRollMode: (d: unknown) => d,
    };

    const importMjs = (relPath: string): Promise<Record<string, any>> => import(/* @vite-ignore */ relPath);

    const nextApps = await importMjs("../../module/applications/actor/alt-next-apps.mjs");
    AltInspectorAppPF = nextApps.AltInspectorAppPF;
    AltBuilderAppPF = nextApps.AltBuilderAppPF;
    AltMetamagicAppPF = nextApps.AltMetamagicAppPF;
    AltDisbeliefTrackerAppPF = nextApps.AltDisbeliefTrackerAppPF;

    const atkMod = await importMjs("../../module/applications/actor/alt-attack-dialog.mjs");
    AltAttackDialogPF = atkMod.AltAttackDialogPF;

    const settingsMod = await importMjs("../../module/applications/actor/alt-settings.mjs");
    AltSettingsEditorPF = settingsMod.AltSettingsEditorPF;

    const noteMod = await importMjs("../../module/applications/actor/alt-note-editor.mjs");
    AltNoteEditorPF = noteMod.AltNoteEditorPF;

    const mixinMod = await importMjs("../../module/applications/actor/alt-sheet-mixin.mjs");
    AltActorSheetMixin = mixinMod.AltSheetMixin;
  });

  afterAll(() => {
    for (const [key, val] of Object.entries(savedGlobals)) {
      if (val === undefined) delete (globalThis as Record<string, unknown>)[key];
      else (globalThis as Record<string, unknown>)[key] = val;
    }
  });

  function makeMockActor(overrides: Record<string, unknown> = {}) {
    const flags: Record<string, Record<string, unknown>> = { "pf1-next": {} };
    const itemsList: any[] = [
      { id: "cls-wiz", name: "Wizard", type: "class", system: { tag: "wizard", level: 7, casting: { type: "arcane" } } },
      { id: "feat-emp", name: "Empower Spell", type: "feat", system: {} },
      { id: "feat-pa", name: "Power Attack", type: "feat", system: {} },
      {
        id: "rod-ext",
        name: "Lesser Extend Metamagic Rod",
        type: "equipment",
        system: { equipped: true, uses: { value: 2, max: 3 } },
      },
      {
        id: "pearl-3",
        name: "Pearl of Power (3rd)",
        type: "equipment",
        system: { equipped: true, uses: { value: 1, max: 1 } },
      },
      {
        id: "spell-fb",
        name: "Fireball",
        type: "spell",
        system: { level: 3, spellbook: "primary", school: "evo", preparation: { value: 1, max: 1 } },
        flags: {} as Record<string, Record<string, unknown>>,
        getFlag(scope: string, key: string) {
          return this.flags[scope]?.[key];
        },
        setFlag: vi.fn(async function (this: any, scope: string, key: string, value: unknown) {
          this.flags[scope] ??= {};
          this.flags[scope][key] = value;
        }),
        use: vi.fn(async () => ({ ok: true })),
      },
      {
        id: "wpn-swd",
        name: "Longsword +1",
        type: "weapon",
        system: {
          equipped: true,
          weaponSubtype: "1h",
          held: "1h",
          enh: 1,
          actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d8", types: ["slashing"] }] }, ability: { critRange: 19, critMult: 2 } }],
        },
        update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
          for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
        }),
      },
      {
        id: "wpn-xbow",
        name: "Light Crossbow",
        type: "weapon",
        system: {
          equipped: true,
          weaponSubtype: "ranged",
          held: "2h",
          ammo: { type: "bolt", capacity: 1, quantity: 0 },
          actions: [{ actionType: "rwak", range: { value: 80 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } }],
        },
        update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
          for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
        }),
      },
      {
        id: "ammo-bolts",
        name: "Crossbow Bolts",
        type: "loot",
        system: { subType: "ammo", extraType: "bolt", quantity: 10 },
      },
      {
        id: "buff-haste",
        name: "Haste",
        type: "buff",
        system: { active: true, duration: { value: "@cl", units: "round" } },
      },
    ];
    const itemsMap = new Map(itemsList.map((i) => [i.id, i]));
    const itemsCollection: any = Object.assign([...itemsList], {
      get: (id: string) => itemsMap.get(id) ?? itemsCollection.find((i: any) => i.id === id),
    });

    const actor: any = {
      id: "actor-ezren",
      name: "Ezren",
      isOwner: true,
      flags,
      system: {
        details: { level: { value: 7 }, alignment: "tn" },
        traits: { size: { base: "med", value: 4 }, stature: "tall", reach: { total: { melee: 5 } } },
        abilities: {
          str: { value: 10, total: 10, mod: 0 },
          dex: { value: 14, total: 14, mod: 2 },
          con: { value: 14, total: 14, mod: 2 },
          int: { value: 18, total: 20, mod: 5 },
          wis: { value: 12, total: 12, mod: 1 },
          cha: { value: 10, total: 10, mod: 0 },
        },
        attributes: {
          bab: { total: 3 },
          hp: { value: 45, max: 45 },
          ac: { normal: { total: 16 }, touch: { total: 12 }, flatFooted: { total: 14 } },
          acNotes: "Initial note",
          cmd: { total: 15, flatFootedTotal: 13 },
          init: { total: 2 },
          savingThrows: {
            fort: { base: 2, total: 4 },
            ref: { base: 2, total: 4 },
            will: { base: 5, total: 6 },
          },
          spells: {
            spellbooks: {
              primary: {
                inUse: true,
                spellPreparationMode: "prepared",
                ability: "int",
                cl: { total: 7 },
                baseDCFormula: "10 + @sl + @ablMod",
                spells: {
                  spell1: { max: 4 },
                  spell2: { max: 3 },
                  spell3: { max: 2 },
                  spell4: { max: 1 },
                },
              },
            },
          },
        },
        skills: {
          per: { rank: 2, mod: 3, cs: false },
          spl: { rank: 7, mod: 15, cs: true },
        },
      },
      items: itemsCollection,
      itemTypes: {
        class: itemsList.filter((i) => i.type === "class"),
        feat: itemsList.filter((i) => i.type === "feat"),
        buff: itemsList.filter((i) => i.type === "buff"),
        spell: itemsList.filter((i) => i.type === "spell"),
        weapon: itemsList.filter((i) => i.type === "weapon"),
      },
      getFlag(scope: string, key: string) {
        return flags[scope]?.[key];
      },
      setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
        flags[scope] ??= {};
        flags[scope]![key] = value;
      }),
      update: vi.fn(async (patch: Record<string, unknown>) => {
        const expanded = expandObject(patch);
        const deepMergeInto = (dst: Record<string, unknown>, src: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(src)) {
            if (v && typeof v === "object" && !Array.isArray(v) && dst[k] && typeof dst[k] === "object" && !Array.isArray(dst[k])) {
              deepMergeInto(dst[k] as Record<string, unknown>, v as Record<string, unknown>);
            } else {
              dst[k] = v;
            }
          }
        };
        deepMergeInto(actor, expanded);
      }),
      updateEmbeddedDocuments: vi.fn(async (_type: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const doc = itemsMap.get(String(u._id));
          if (doc) {
            for (const [k, v] of Object.entries(u)) {
              if (k !== "_id") setProp(doc, k, v);
            }
          }
        }
        return updates;
      }),
      rollSkill: vi.fn(async () => ({ total: 20 })),
      ...overrides,
    };
    return actor;
  }

  it("instantiates AltInspectorAppPF without crashing, uses snake_case Benchpressing metrics, and switches roles", async () => {
    const actor = makeMockActor();
    const app = new AltInspectorAppPF(actor);
    expect(app.id).toBe("pf1alt-build-inspector-actor-ezren");

    const ctx = await app._prepareContext();
    expect(ctx.name).toBe("Ezren");
    expect(ctx.inspectorRole).toBe("primary-caster");
    // Must compute peak spell DC (10 + 4 max spell lvl + 5 INT = 19) and populate Benchpressing rows!
    const dcRow = ctx.metricRows?.find((r: any) => r.metric === "spell_dc");
    expect(dcRow?.rawValue).toBe(19);
    const touchRow = ctx.metricRows?.find((r: any) => r.metric === "touch_ac");
    expect(touchRow?.rawValue).toBe(12);

    // Switching role works cleanly
    AltInspectorAppPF.DEFAULT_OPTIONS.actions.selectInspectorRole.call(app, {}, { dataset: { role: "melee-martial" } });
    const martialCtx = await app._prepareContext();
    expect(martialCtx.inspectorRole).toBe("melee-martial");
  });

  it("drives AltBuilderAppPF end-to-end (class level, skill ranks > 1, alignment tn<->N, finalize writes baseAbilities + buildPlan)", async () => {
    const actor = makeMockActor();
    const app = new AltBuilderAppPF(actor);
    expect(app.id).toBe("pf1alt-character-builder-actor-ezren");

    const initCtx = await app._prepareContext();
    expect(initCtx.characterName).toBe("Ezren");
    expect(initCtx.alignment).toBe("N"); // Mapped from PF1 "tn"!

    // Adjust class level, alignment, role, flexible ability, and skill ranks up to real character level (not capped at 1!)
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.selectAlignment.call(app, {}, { dataset: { alignment: "NG" } });
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.selectRole.call(app, {}, { dataset: { role: "caster" } });
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.selectRacialAbility.call(app, {}, { dataset: { ability: "int" } });
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustClassLevel.call(app, {}, { dataset: { delta: "1" } }); // 7 -> 8
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustSkillRank.call(app, {}, { dataset: { skill: "perception", delta: "1" } });
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustSkillRank.call(app, {}, { dataset: { skill: "perception", delta: "1" } });
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.filterFeatStatus.call(app, {}, { dataset: { status: "available" } });

    const ctxAfter = await app._prepareContext();
    expect(ctxAfter.alignment).toBe("NG");
    expect(ctxAfter.classLevels?.wizard).toBe(8);
    expect(ctxAfter.featStatusFilterOptions?.find((o: any) => o.active)?.id).toBe("available");

    // Finalize writes identity + base abilities + alignment ("ng") + buildPlan atomically in ONE actor.update call
    actor.update.mockClear();
    await AltBuilderAppPF.DEFAULT_OPTIONS.actions.finalizeBuilder.call(app);
    expect(actor.update).toHaveBeenCalledTimes(1);
    expect(actor.update).toHaveBeenCalledWith(expect.objectContaining({
      name: "Ezren",
      "system.details.alignment": "ng",
      "system.abilities.int.value": 18,
      "flags.pf1-next.buildPlan": expect.objectContaining({
        alignment: "NG",
        classLevels: expect.objectContaining({ wizard: 8 }),
      }),
    }));
    expect(ctxAfter.finalizeLabel).toBe("Save Build Plan");

    // Non-owner is cleanly blocked from finalizing
    notifyWarn.mockClear();
    const roActor = makeMockActor({ isOwner: false });
    const roApp = new AltBuilderAppPF(roActor);
    await AltBuilderAppPF.DEFAULT_OPTIONS.actions.finalizeBuilder.call(roApp);
    expect(roActor.update).not.toHaveBeenCalled();
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Only the GM or owner"));
  });

  it("drives AltMetamagicAppPF without crashing on toggle, reads real spellbook & rods/pearls, and respects spellDoc.use() cancellation", async () => {
    const actor = makeMockActor();
    const fireball = actor.items.get("spell-fb");
    const app = new AltMetamagicAppPF(actor, fireball);
    expect(app.id).toBe("pf1alt-metamagic-drawer-actor-ezren");

    const ctx0 = await app._prepareContext();
    expect(ctx0.spell?.name).toBe("Fireball");
    expect(ctx0.rods?.length).toBe(1);
    expect(ctx0.recallItems?.length).toBe(1);

    // Toggle Empower Spell (+2 -> slot level 5, exceeds Wizard 7 max castable level 4 -> warns cleanly, never crashes!)
    notifyWarn.mockClear();
    AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(app, {}, { dataset: { metamagic: "empower spell" } });
    expect(notifyWarn).toHaveBeenCalled();

    // Apply Lesser Extend Metamagic Rod (valid for 3rd-level spell, +0 slot cost!)
    AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(app, {}, { dataset: { rodId: "rod-ext" } });
    const ctxRod = await app._prepareContext();
    expect(ctxRod.activeRodName).toBe("Lesser Extend Metamagic Rod");
    expect(ctxRod.legal).toBe(true);

    // Prepared caster: clicking Prepare (`confirmMetamagic`) saves the prepared metamagic plan WITHOUT calling `use()`
    // and WITHOUT burning rod charges! Reopening the drawer rehydrates the saved overlay cleanly!
    fireball.setFlag.mockClear();
    fireball.use.mockClear();
    const rodDoc = actor.items.get("rod-ext");
    const rodUsesBefore = rodDoc.system.uses.value;
    notifyInfo.mockClear();
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(app);
    expect(fireball.use).not.toHaveBeenCalled();
    expect(rodDoc.system.uses.value).toBe(rodUsesBefore);
    expect(fireball.setFlag).toHaveBeenCalledWith("pf1-next", "metamagicOverlay", expect.objectContaining({
      activeRodName: "Lesser Extend Metamagic Rod",
      activeRodId: "rod-ext",
    }));
    expect(app.closed).toBe(true);

    // Reopen drawer on Fireball -> rehydrates saved overlay automatically!
    const reopenedApp = new AltMetamagicAppPF(actor, fireball);
    const rehydratedCtx = await reopenedApp._prepareContext();
    expect(rehydratedCtx.activeRodName).toBe("Lesser Extend Metamagic Rod");

    // Clicking Cast Now (`castMetamagicNow`): if user cancels (`use()` returns undefined) OR it refuses (`{ err }`),
    // do NOT close, do NOT write metamagicOverlay flag, and do NOT decrement rod charges!
    fireball.setFlag.mockClear();
    fireball.use.mockResolvedValueOnce(undefined);
    notifyInfo.mockClear();
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(reopenedApp);
    expect(reopenedApp.closed).toBe(false);
    expect(fireball.setFlag).not.toHaveBeenCalled();
    expect(rodDoc.system.uses.value).toBe(rodUsesBefore);
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("Cancelled casting"));

    fireball.use.mockResolvedValueOnce({ err: "Insufficient spell slots" });
    notifyWarn.mockClear();
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(reopenedApp);
    expect(reopenedApp.closed).toBe(false);
    expect(fireball.setFlag).not.toHaveBeenCalled();
    expect(rodDoc.system.uses.value).toBe(rodUsesBefore);
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Insufficient spell slots"));

    // Cast Now succeeding saves overlay flag, decrements real rod charge (2 -> 1), and closes cleanly!
    fireball.use.mockResolvedValueOnce({ ok: true });
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(reopenedApp);
    expect(fireball.setFlag).toHaveBeenCalledWith("pf1-next", "metamagicOverlay", expect.objectContaining({
      activeRodName: "Lesser Extend Metamagic Rod",
    }));
    expect(rodDoc.system.uses.value).toBe(rodUsesBefore - 1);
    expect(reopenedApp.closed).toBe(true);

    // Real Pearl of Power recall: checks `res.recalled`, decrements pearl uses (1 -> 0), increments spell preparation (0 -> 1)
    fireball.system.preparation = { value: 0, max: 1 };
    const pearlDoc = actor.items.get("pearl-3");
    pearlDoc.system.uses = { value: 1, max: 1 };
    const recallApp = new AltMetamagicAppPF(actor, fireball);
    notifyInfo.mockClear();
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(recallApp, {}, { dataset: { itemId: "pearl-3", spellId: "spell-fb" } });
    expect(pearlDoc.system.uses.value).toBe(0);
    expect(fireball.system.preparation.value).toBe(1);
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("Recalled Fireball"));
  });

  it("drives AltAttackDialogPF with tri-state flanking, live hook cleanup, in-place misc updates, and drafted stances (Cancel discards, Confirm commits)", async () => {
    const actor = makeMockActor();
    const strike = {
      id: "strike-wpn-swd",
      sourceItemId: "wpn-swd",
      label: "Longsword +1",
      category: "melee",
      grip: "1h",
      reachFt: 5,
      rangeIncrementFt: null,
      critThreatMin: 19,
      critMultiplier: 2,
      attacks: [{ index: 0, bonus: 4, formattedBonus: "+4", kind: "primary" }],
      damageSummary: "1d8+1 S",
      damageParts: [{ label: "Longsword +1", formula: "1d8+1", dice: "1d8", flat: 1, damageTypes: ["slashing"], category: "weapon-base", multiplyOnCrit: true }],
    };

    const sheetRender = vi.fn();
    const dlg = new AltAttackDialogPF({
      actor,
      strikeId: "strike:wpn-swd",
      mode: "single",
      activeStances: new Set<string>(),
      sheet: { render: sheetRender },
    });
    expect(dlg.id).toBe("pf1alt-attack-dialog-actor-ezren");
    expect(dlg.title).toContain("Longsword +1");

    // Mount fake DOM with live misc inputs & preview nodes
    const root = makeFakeElement();
    const miscAtkInput = makeFakeElement({ value: "0" });
    const miscDmgInput = makeFakeElement({ value: "0" });
    const previewVal = makeFakeElement();
    const previewDmg = makeFakeElement();
    const previewTags = makeFakeElement();
    root.childrenBySelector.set('input[name="miscAttack"]', [miscAtkInput]);
    root.childrenBySelector.set('input[name="miscDamage"]', [miscDmgInput]);
    root.childrenBySelector.set(".pf1alt-atk-preview-val", [previewVal]);
    root.childrenBySelector.set(".pf1alt-atk-preview-dmg", [previewDmg]);
    root.childrenBySelector.set(".pf1alt-atk-tags", [previewTags]);
    dlg.element = root;

    const ctxBefore = await dlg._prepareContext();
    expect(ctxBefore.preview.flankingIsOverride).toBe(false);

    dlg._onRender({}, {});
    expect((hookRegistry.get("updateToken") ?? []).length).toBe(1);

    // Typing miscAttack=+3 updates preview IN-PLACE without calling render() (never swallows click!)
    const rendersBeforeInput = dlg.renderCount;
    miscAtkInput.value = "3";
    miscAtkInput.dispatch("input");
    expect(dlg.renderCount).toBe(rendersBeforeInput);
    expect(previewVal.textContent).toBe("+7");

    // Toggle Power Attack as a DRAFT stance, then click Cancel -> actor.setFlag MUST NOT be called!
    actor.setFlag.mockClear();
    AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleDialogStance.call(dlg, {}, { dataset: { option: "self:mode:power-attack" } });
    expect(actor.setFlag).not.toHaveBeenCalled();

    await AltAttackDialogPF.DEFAULT_OPTIONS.actions.cancelAttack.call(dlg);
    expect(dlg.closed).toBe(true);
    expect(actor.setFlag).not.toHaveBeenCalled();
    // Live canvas hooks MUST be deregistered on close
    expect((hookRegistry.get("updateToken") ?? []).length).toBe(0);

    // Open a second dialog, toggle flanking override -> reset to auto, draft Power Attack, then CONFIRM -> commits stances!
    const dlg2 = new AltAttackDialogPF({
      actor,
      strikeId: "strike:wpn-swd",
      mode: "single",
      activeStances: new Set<string>(),
      sheet: { render: sheetRender },
    });
    AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleFlankingOverride.call(dlg2);
    expect((await dlg2._prepareContext()).preview.flankingIsOverride).toBe(true);
    AltAttackDialogPF.DEFAULT_OPTIONS.actions.resetFlankingAuto.call(dlg2);
    expect((await dlg2._prepareContext()).preview.flankingIsOverride).toBe(false);

    AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleDialogStance.call(dlg2, {}, { dataset: { option: "self:mode:power-attack" } });
    await AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(dlg2);
    expect(actor.setFlag).toHaveBeenCalledWith("pf1-next", "activeStances", ["self:mode:power-attack"]);
    expect(sheetRender).toHaveBeenCalled();
    expect(dlg2.closed).toBe(true);
  });

  it("enforces atomic Settings save, Note Editor concurrent-edit guard, and AltActorSheetMixin operational actions", async () => {
    const actor = makeMockActor();

    // 1. AltNoteEditorPF guards stale concurrent edits & non-owners
    const noteApp = new AltNoteEditorPF(actor, { fieldPath: "system.attributes.acNotes" });
    expect(noteApp.id).toBe("pf1alt-note-editor-actor-ezren-system-attributes-acNotes");
    // Simulate another user editing the note while dialog is open
    actor.system.attributes.acNotes = "Newer GM edit";
    actor.update.mockClear();
    notifyInfo.mockClear();
    await AltNoteEditorPF.DEFAULT_OPTIONS.form.handler.call(noteApp, {}, {}, { object: { noteData: "Initial note" } });
    expect(actor.update).not.toHaveBeenCalled();
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("kept newer concurrent edit"));

    // 2. AltActorSheetMixin actions (Buff Clock GM vs non-GM, Familiar master skill, Weapon vs Unarmed grip, Ammo reload, Reset config, Class feature expand)
    class DummyBaseSheet extends FakeApplicationV2 {
      static DEFAULT_OPTIONS = { actions: {} };
      static PARTS = {};
      actor: any;
      constructor(a: any) {
        super({ id: `sheet-${a.id}` });
        this.actor = a;
      }
      async _prepareContext() {
        return {
          system: this.actor.system,
          features: [],
          classes: [{ items: this.actor.itemTypes.class }],
          skills: {},
          altSheet: {},
        };
      }
      async _preparePartContext(_partId: string, ctx: Record<string, unknown>) {
        return ctx;
      }
    }

    const SheetCls = AltActorSheetMixin(DummyBaseSheet);
    const sheet = new SheetCls(actor);

    // 2a. AltSettingsEditorPF saves atomically in ONE actor.update call
    const settingsApp = new AltSettingsEditorPF(sheet);
    expect(settingsApp.id).toBe("pf1alt-settings-editor-actor-ezren");
    actor.update.mockClear();
    await AltSettingsEditorPF.DEFAULT_OPTIONS.form.handler.call(settingsApp, {}, {}, {
      object: {
        "altSheet.headerSidebar": "true",
        "altSheet.links.mode": "familiar",
        "system.details.notes.value": "Updated",
      },
    });
    expect(actor.update).toHaveBeenCalledTimes(1);

    // 2b. Buff Clock: GM calls game.time.advance(6) and NEVER mutates Haste's "@cl" formula!
    gameTimeAdvance.mockClear();
    (globalThis as any).game.user.isGM = true;
    await SheetCls.DEFAULT_OPTIONS.actions.advanceBuffClock.call(sheet);
    expect(gameTimeAdvance).toHaveBeenCalledWith(6);
    expect(actor.items.get("buff-haste").system.duration.value).toBe("@cl");

    // Non-GM receives clear warning and does NOT call game.time.advance
    gameTimeAdvance.mockClear();
    notifyWarn.mockClear();
    (globalThis as any).game.user.isGM = false;
    await SheetCls.DEFAULT_OPTIONS.actions.advanceBuffClock.call(sheet);
    expect(gameTimeAdvance).not.toHaveBeenCalled();
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Only the GM"));
    (globalThis as any).game.user.isGM = true;

    // 2c. Familiar Master Skill roll computes exact master-rank delta (+5) from linked master skills!
    actor.getRollData = () => ({ _linked: { skills: { per: { rank: 7 } } } });
    actor.getSkillTree = () => ({
      adventure: [{ item: { id: "s-per", name: "Perception" }, system: { identifier: "per", fullIdentifier: "per", rank: 2, mod: 3, cs: false, rt: false } }],
    });
    actor.rollSkill.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions.rollMasterSkill.call(sheet, {}, {
      dataset: { skill: "per" },
    });
    expect(actor.rollSkill).toHaveBeenCalledWith("per", expect.objectContaining({
      bonus: "+5[Master's Ranks]",
    }));

    // 2d. Weapon grip updates canonical `system.held`, and synthetic unarmed-strike updates without crashing
    const sword = actor.items.get("wpn-swd");
    await SheetCls.DEFAULT_OPTIONS.actions["set-strike-grip"].call(sheet, {}, {
      dataset: { itemId: "wpn-swd", grip: "2h" },
    });
    expect(sword.update).toHaveBeenCalledWith({ "system.held": "2h" });

    notifyInfo.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["set-strike-grip"].call(sheet, {}, {
      dataset: { itemId: "unarmed-strike", grip: "offhand" },
    });
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("Unarmed Strike"));

    // 2e. Reload Strike Ammo draws 1 bolt from inventory stack (10 -> 9) and loads crossbow (0 -> 1)
    const xbow = actor.items.get("wpn-xbow");
    const bolts = actor.items.get("ammo-bolts");
    await SheetCls.DEFAULT_OPTIONS.actions["reload-strike-ammo"].call(sheet, {}, {
      dataset: { itemId: "wpn-xbow" },
    });
    expect(xbow.system.ammo.quantity).toBe(1);
    expect(bolts.system.quantity).toBe(9);

    // 2f. resetAltSheetConfig resets cleanly to defaults
    await sheet.resetAltSheetConfig();
    expect(actor.setFlag).toHaveBeenCalledWith("pf1-next", "altSheetConfig", expect.objectContaining({
      theme: "theme-default",
      headerSidebar: "false",
    }));

    // 2g. Inspect Stat produces non-empty reconciled Modifier Popover in _prepareContext
    SheetCls.DEFAULT_OPTIONS.actions.inspectStat.call(sheet, {}, { dataset: { statKey: "ac.normal" } });
    const sheetCtx = await sheet._prepareContext();
    expect(sheetCtx.pf1Next.modifierPopover).not.toBeNull();
    expect(sheetCtx.pf1Next.modifierPopover.applied.length).toBeGreaterThan(0);

    // 2h. toggleClassFeatures persists expansion state in _preparePartContext("features") across re-renders
    SheetCls.DEFAULT_OPTIONS.actions.toggleClassFeatures.call(sheet, {}, { dataset: { itemId: "cls-wiz" } });
    const featCtx = await sheet._preparePartContext("features", await sheet._prepareContext(), {});
    const classSection = featCtx.altFeatures.find((s: any) => s.isClass);
    expect(classSection?.items?.[0]?.altFeaturesExpanded).toBe(true);

    // 2i. sortSectionItems scopes strictly to clicked spell level & profile (never touches other spell levels!)
    const spellLv3A = { id: "sp-a", name: "Dispel Magic", type: "spell", system: { level: 3, spellbook: "primary" } };
    const spellLv1 = { id: "sp-1", name: "Alarm", type: "spell", system: { level: 1, spellbook: "primary" } };
    actor.itemTypes.spell.push(spellLv3A, spellLv1);
    actor.updateEmbeddedDocuments.mockClear();
    const listEl = {
      dataset: { type: "spell", level: "3" },
      closest: (sel: string) => (sel === "[data-profile-id]" ? { dataset: { profileId: "primary" } } : null),
    };
    const sortBtn = {
      dataset: {},
      closest: (sel: string) => (sel === ".item-list[data-type]" ? listEl : null),
    };
    await SheetCls.DEFAULT_OPTIONS.actions.sortSectionItems.call(sheet, {}, sortBtn);
    expect(actor.updateEmbeddedDocuments).toHaveBeenCalledWith("Item", [
      expect.objectContaining({ _id: "sp-a" }),
      expect.objectContaining({ _id: "spell-fb" }),
    ]);

    // 2j. _onRender delegates change on select[data-stance-suboption] and Enter/Space on role="button" controls
    const sheetRoot = makeFakeElement();
    sheet.element = sheetRoot;
    sheet._onRender({}, {});

    const subSelect = makeFakeElement({ dataset: { stanceSuboption: "self:mode:power-attack" }, value: "furious" });
    subSelect.closest = (sel: string) => (sel === "select[data-stance-suboption]" ? subSelect : null);
    actor.setFlag.mockClear();
    sheetRoot.dispatch("change", { target: subSelect });
    expect(actor.setFlag).toHaveBeenCalledWith("pf1-next", "stanceSuboptions", expect.objectContaining({
      "self:mode:power-attack": "furious",
    }));

    const inspectBtn = makeFakeElement({ dataset: { action: "inspectStat", statKey: "save.fort" } });
    inspectBtn.closest = (sel: string) => (sel === '[role="button"][data-action]' ? inspectBtn : null);
    sheetRoot.dispatch("keydown", { key: "Enter", target: inspectBtn });
    const fortCtx = await sheet._prepareContext();
    expect(fortCtx.pf1Next.inspectedStatKey).toBe("save.fort");
    expect(fortCtx.pf1Next.modifierPopover?.applied.length).toBeGreaterThanOrEqual(2);
  });

  it("enforces Round-2 UX hardening: observer guards, Thrown grip persistence, Note two-sided conflict, Builder cap 20->19->20, Attack Dialog busy guard & HP hook filter, and combat Buff Clock honesty", async () => {
    const actor = makeMockActor({ uuid: "Scene.s1.Token.tok1.Actor.a1" });
    actor.system.abilities.int.value = 20;
    actor.items.push(
      { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 2 } },
      {
        id: "wpn-dag",
        name: "Dagger",
        type: "weapon",
        system: {
          equipped: true,
          weaponSubtype: "light",
          held: "1h",
          properties: new Set(["thr", "fin"]),
          actions: [{ actionType: "mwak", range: { value: 10 }, damage: { parts: [{ formula: "1d4", types: ["piercing"] }] } }],
        },
        update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
          for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
        }),
      },
    );

    // 1. Distinct actor.uuid window IDs + Builder multiclass init + 20->19->20 ability cap + in-place name input
    const bApp = new AltBuilderAppPF(actor);
    expect(bApp.id).toBe("pf1alt-character-builder-Scene_s1_Token_tok1_Actor_a1");
    const bCtx0 = await bApp._prepareContext();
    expect(bCtx0.classLevels?.wizard).toBe(7);
    expect(bCtx0.classLevels?.fighter).toBe(2);
    // Stepping INT down 20 -> 19 and back up 19 -> 20 MUST NOT ratchet down to 18!
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustAbility.call(bApp, {}, { dataset: { ability: "int", delta: "-1" } });
    expect((await bApp._prepareContext()).abilityRows?.find((r: any) => r.key === "int")?.base).toBe(19);
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustAbility.call(bApp, {}, { dataset: { ability: "int", delta: "1" } });
    expect((await bApp._prepareContext()).abilityRows?.find((r: any) => r.key === "int")?.base).toBe(20);

    // Typing characterName updates state in place without calling render() (never swallows click!)
    const bRoot = makeFakeElement();
    const nameInput = makeFakeElement({ value: "Ezren" });
    bRoot.childrenBySelector.set('input[name="characterName"]', [nameInput]);
    bApp.element = bRoot;
    bApp._onRender({}, {});
    const bRenders = bApp.renderCount;
    nameInput.value = "Ezren the Wise";
    nameInput.dispatch("input");
    expect(bApp.renderCount).toBe(bRenders);
    expect((await bApp._prepareContext()).characterName).toBe("Ezren the Wise");

    // 2. Note Editor: read-only for non-owner + two-sided concurrent edit conflict stays open on 1st Save, overwrites on 2nd Save
    const roNote = new AltNoteEditorPF({ ...actor, isOwner: false }, { fieldPath: "system.attributes.acNotes" });
    expect((await roNote._prepareContext()).isOwner).toBe(false);

    const conflictNote = new AltNoteEditorPF(actor, { fieldPath: "system.attributes.acNotes" });
    actor.system.attributes.acNotes = "GM remote edit";
    actor.update.mockClear();
    notifyWarn.mockClear();
    await AltNoteEditorPF.DEFAULT_OPTIONS.form.handler.call(conflictNote, {}, {}, { object: { noteData: "My local edit" } });
    expect(actor.update).not.toHaveBeenCalled();
    expect(conflictNote.closed).toBe(false);
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Another user updated this note"));
    // Second Save confirms overwrite and closes
    await AltNoteEditorPF.DEFAULT_OPTIONS.form.handler.call(conflictNote, {}, {}, { object: { noteData: "My local edit" } });
    expect(actor.update).toHaveBeenCalledWith({ "system.attributes.acNotes": "My local edit" });
    expect(conflictNote.closed).toBe(true);

    // 3. Attack Dialog: HP-only updateToken ignored, double-click Confirm fires only 1 roll, observer blocked
    const dlg = new AltAttackDialogPF({ actor, strikeId: "strike:wpn-swd", mode: "single", activeStances: new Set() });
    dlg.rendered = true;
    dlg._onRender({}, {});
    const updateHooks = hookRegistry.get("updateToken") ?? [];
    const beforeHpRenders = dlg.renderCount;
    for (const h of updateHooks) h.fn({}, { delta: { system: { attributes: { hp: { value: 30 } } } } });
    await new Promise((r) => setTimeout(r, 90));
    expect(dlg.renderCount).toBe(beforeHpRenders);

    // Double-click Confirm busy guard -> ChatMessage.create called ONCE
    chatCreate.mockClear();
    const chatGate: { release: (() => void) | null } = { release: null };
    chatCreate.mockImplementationOnce(
      () => new Promise((resolve) => {
        chatGate.release = () => resolve({ id: "msg-1" });
      }),
    );
    const p1 = AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(dlg);
    const p2 = AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(dlg);
    await new Promise((r) => setTimeout(r, 10));
    chatGate.release?.();
    await Promise.all([p1, p2]);
    expect(chatCreate).toHaveBeenCalledTimes(1);

    // Observer blocked inside Attack Dialog Confirm
    const roDlg = new AltAttackDialogPF({ actor: { ...actor, isOwner: false }, strikeId: "strike:wpn-swd", mode: "single", activeStances: new Set() });
    chatCreate.mockClear();
    notifyWarn.mockClear();
    await AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(roDlg);
    expect(chatCreate).not.toHaveBeenCalled();
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Only the GM or owner"));

    // 4. AltActorSheetMixin: Thrown grip persisted & reflected in unifiedStrikes, observer blocked on strikes/maneuvers, noManeuvers blocked, combat Buff Clock honesty
    class DummySheet extends FakeApplicationV2 {
      static DEFAULT_OPTIONS = { actions: {} };
      static PARTS = {};
      actor: any;
      constructor(a: any) {
        super({ id: `sheet-${a.id}` });
        this.actor = a;
      }
      async _prepareContext() {
        return { system: this.actor.system, features: [], classes: [{ items: this.actor.itemTypes.class }], skills: {}, altSheet: {} };
      }
      async _preparePartContext(_p: string, ctx: Record<string, unknown>) {
        return ctx;
      }
    }
    const SheetCls = AltActorSheetMixin(DummySheet);
    const sheet = new SheetCls(actor);

    // Thrown grip on Dagger persists in strikeGripOverrides flag and updates strike to thrown!
    actor.setFlag.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["set-strike-grip"].call(sheet, {}, { dataset: { itemId: "wpn-dag", grip: "thrown" } });
    expect(actor.setFlag).toHaveBeenCalledWith("pf1-next", "strikeGripOverrides", expect.objectContaining({ "wpn-dag": "thrown" }));
    const ctxThrown = await sheet._prepareContext();
    const dagStrike = ctxThrown.pf1Next.strikes.strikes.find((s: any) => s.sourceItemId === "wpn-dag");
    expect(dagStrike?.gripButtons?.find((g: any) => g.value === "thrown")?.active).toBe(true);

    // Buff Clock in active combat gives honest message about combat turns!
    (globalThis as any).game.combat = { started: true, combatants: [{ actorId: actor.id }] };
    notifyInfo.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions.advanceBuffClock.call(sheet);
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("combat turns"));
    delete (globalThis as any).game.combat;

    // noManeuvers blocks combat maneuver rolls cleanly
    actor.system.config = { noManeuvers: true };
    notifyWarn.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-maneuver"].call(sheet, { shiftKey: true }, { dataset: { strikeId: "maneuver:trip" } });
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("disabled"));
    actor.system.config = { noManeuvers: false };

    // Observer blocked on strikes & stance suboption reverts value
    const roActor = makeMockActor({ isOwner: false });
    const roSheet = new SheetCls(roActor);
    notifyWarn.mockClear();
    chatCreate.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-strike-attack"].call(roSheet, { shiftKey: true }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(chatCreate).not.toHaveBeenCalled();
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Only the GM or owner"));

    const roSelect = makeFakeElement({ dataset: { stanceSuboption: "self:mode:power-attack" }, value: "furious" });
    await SheetCls.DEFAULT_OPTIONS.actions.toggleStance.call(roSheet, {}, { dataset: { option: "self:mode:power-attack" } });
    const roRoot = makeFakeElement();
    roSheet.element = roRoot;
    roSheet._onRender({}, {});
    roSelect.closest = (sel: string) => (sel === "select[data-stance-suboption]" ? roSelect : null);
    roRoot.dispatch("change", { target: roSelect });
    expect(roSelect.value).toBe("");
  });

  it("enforces Round-3 live SpellcastingModel system.levels, Builder multiclass & unchained tags, Note conflict remote text, Attack Dialog melee reach block & tag patching, and Shift+Click busy guard", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const ROOT = path.resolve(__dirname, "../..");

    // 1. Live PF1 v12 SpellcastingModel (`system.levels` + `spell.system.profile`) + Runestone `system.levels.3.value` persistence + spontaneous busy guard
    const sorcProfile: any = {
      id: "prof-sorc",
      name: "Sorcerer Spellcasting",
      type: "spellcasting",
      system: {
        identifier: "sorcerer",
        ability: "cha",
        spontaneous: true,
        levels: {
          "1": { value: 6, max: 6 },
          "2": { value: 5, max: 5 },
          "3": { value: 1, max: 4 },
          "4": { value: 3, max: 3 },
          "5": { value: 2, max: 2 },
        },
      },
      update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
        for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
      }),
    };
    const sorcSpell: any = {
      id: "sp-lb",
      name: "Lightning Bolt",
      type: "spell",
      system: { level: 3, school: "evocation", profile: "sorcerer" },
      flags: {},
      getFlag(scope: string, key: string) {
        return this.flags[scope]?.[key];
      },
      setFlag: vi.fn(async function (this: any, scope: string, key: string, val: unknown) {
        this.flags[scope] ??= {};
        this.flags[scope][key] = val;
      }),
      use: vi.fn(async () => ({ ok: true })),
    };
    const runestone: any = {
      id: "rune-3",
      name: "Runestone of Power (3rd)",
      type: "equipment",
      system: { uses: { value: 1, max: 1 } },
      update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
        for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
      }),
    };
    const featEmp = { id: "f-emp", name: "Empower Spell", type: "feat", system: {} };
    const sorcActor = makeMockActor({
      name: "Seoni",
      system: {
        ...makeMockActor().system,
        abilities: {
          str: { value: 10, total: 10, mod: 0 },
          dex: { value: 14, total: 14, mod: 2 },
          con: { value: 12, total: 12, mod: 1 },
          int: { value: 10, total: 10, mod: 0 },
          wis: { value: 10, total: 10, mod: 0 },
          cha: { value: 20, total: 20, mod: 5 },
        },
        attributes: { ...makeMockActor().system.attributes, spells: { spellbooks: {} } },
      },
    });
    const sorcItems = [sorcProfile, sorcSpell, runestone, featEmp];
    const sorcMap = new Map(sorcItems.map((i) => [i.id, i]));
    sorcActor.items = Object.assign([...sorcItems], { get: (id: string) => sorcMap.get(id) });
    sorcActor.itemTypes = { spellcasting: [sorcProfile], spell: [sorcSpell], feat: [featEmp], equipment: [runestone], class: [], weapon: [], buff: [] };

    const sorcMeta = new AltMetamagicAppPF(sorcActor, sorcSpell);
    // Empower Spell (+2 -> 5th level) MUST be legal because `system.levels["5"].max === 2`!
    AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(sorcMeta, {}, { dataset: { metamagic: "empower spell" } });
    const empCtx = await sorcMeta._prepareContext();
    expect(empCtx.legal).toBe(true);
    expect(empCtx.effectiveSlotLevel).toBe(5);
    expect(empCtx.isSpontaneous).toBe(true);

    // Runestone of Power persists to LIVE `system.levels.3.value` (1 -> 2), NOT legacy `system.spells.spell3.value`!
    await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(sorcMeta, {}, { dataset: { itemId: "rune-3" } });
    expect(sorcProfile.update).toHaveBeenCalledWith({ "system.levels.3.value": 2 });
    expect(sorcProfile.system.levels["3"].value).toBe(2);
    expect(runestone.system.uses.value).toBe(0);

    // Spontaneous Confirm busy guard prevents double-cast on rapid double click!
    const castGate: { release: (() => void) | null } = { release: null };
    sorcSpell.use.mockClear();
    sorcSpell.use.mockImplementationOnce(
      () => new Promise((resolve) => {
        castGate.release = () => resolve({ ok: true });
      }),
    );
    const c1 = AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(sorcMeta);
    const c2 = AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(sorcMeta);
    await new Promise((r) => setTimeout(r, 10));
    castGate.release?.();
    await Promise.all([c1, c2]);
    expect(sorcSpell.use).toHaveBeenCalledTimes(1);

    // 2. Builder: multiclass `adjustClassLevel` preserves secondary classes (`{ mode: "set" }`),
    //    preserves `unchained_rogue` underscores, disables `canFinalize` for observers, and guards double Finalize!
    const multiActor = makeMockActor();
    multiActor.items.push(
      { id: "cls-urog", name: "Unchained Rogue", type: "class", system: { tag: "unchained_rogue", level: 3 } },
      { id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 2 } },
    );
    const mbApp = new AltBuilderAppPF(multiActor);
    AltBuilderAppPF.DEFAULT_OPTIONS.actions.adjustClassLevel.call(mbApp, {}, { dataset: { delta: "1" } });
    const mbCtx = await mbApp._prepareContext();
    expect(mbCtx.classLevels?.wizard).toBe(8);
    expect(mbCtx.classLevels?.unchained_rogue).toBe(3);
    expect(mbCtx.classLevels?.fighter).toBe(2);

    const roBuilder = new AltBuilderAppPF({ ...multiActor, isOwner: false });
    expect((await roBuilder._prepareContext()).canFinalize).toBe(false);

    // 3. Note Editor: two-sided conflict exposes `conflictRemoteText` AND `loadRemoteNote` loads it cleanly!
    const noteActor = makeMockActor();
    const noteDlg = new AltNoteEditorPF(noteActor, { fieldPath: "system.attributes.acNotes" });
    noteActor.system.attributes.acNotes = "Remote GM text";
    await AltNoteEditorPF.DEFAULT_OPTIONS.form.handler.call(noteDlg, {}, {}, { object: { noteData: "Local player text" } });
    const conflictCtx = await noteDlg._prepareContext();
    expect(conflictCtx.hasConflict).toBe(true);
    expect(conflictCtx.conflictRemoteText).toBe("Remote GM text");
    expect(conflictCtx.noteData).toBe("Local player text");
    AltNoteEditorPF.DEFAULT_OPTIONS.actions.loadRemoteNote.call(noteDlg);
    const reloadedCtx = await noteDlg._prepareContext();
    expect(reloadedCtx.hasConflict).toBe(false);
    expect(reloadedCtx.noteData).toBe("Remote GM text");

    // 4. Attack Dialog: disables `canRoll` when `noMeleeEnemyInReach`, enables on Manual Range Override, AND patches `.pf1alt-atk-tags` in place!
    const actor = makeMockActor();
    const heroTok = { id: "tok-hero", name: "Ezren", x: 0, y: 0, document: { disposition: 1, hidden: false }, actor };
    const farEnemyTok = { id: "tok-ogre", name: "Ogre", x: 400, y: 0, document: { disposition: -1, hidden: false }, actor: { id: "ogre", name: "Ogre", system: { attributes: { ac: { normal: { total: 17 } } } } } };
    const origCanvas = (globalThis as any).canvas;
    const origTargets = (globalThis as any).game.user.targets;
    (globalThis as any).canvas = { grid: { size: 100 }, tokens: { controlled: [heroTok], placeables: [heroTok, farEnemyTok] } };
    (globalThis as any).game.user.targets = new Set();
    try {
      const blockedDlg = new AltAttackDialogPF({ actor, strikeId: "strike:wpn-swd", mode: "single", activeStances: new Set() });
      const bCtx = await blockedDlg._prepareContext();
      expect(bCtx.tactical.noMeleeEnemyInReach).toBe(true);
      expect(bCtx.canRoll).toBe(false);
      expect(bCtx.showManualRangeOverride).toBe(true);
      expect(bCtx.confirmButtonLabel).toContain("No Enemy in Reach");

      // Toggling Manual Range Override re-enables rolling
      AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleSituational.call(blockedDlg, {}, { dataset: { field: "manualRangeOverride" } });
      expect((await blockedDlg._prepareContext()).canRoll).toBe(true);

      // In-place patching updates `.pf1alt-atk-tags` text when typing Misc Attack!
      const dRoot = makeFakeElement();
      const miscIn = makeFakeElement({ value: "0" });
      const tagsEl = makeFakeElement();
      dRoot.childrenBySelector.set('input[name="miscAttack"]', [miscIn]);
      dRoot.childrenBySelector.set(".pf1alt-atk-tags", [tagsEl]);
      blockedDlg.element = dRoot;
      blockedDlg._onRender({}, {});
      miscIn.value = "2";
      miscIn.dispatch("input");
      expect(tagsEl.textContent).toContain("Misc Atk +2");
      await blockedDlg.close();
    } finally {
      (globalThis as any).canvas = origCanvas;
      (globalThis as any).game.user.targets = origTargets;
    }

    // 5. Shift+Click busy guard on AltActorSheetMixin + live capacity crossbow reload without destroying bolts + master skill observer guard!
    class DummySheetR3 extends FakeApplicationV2 {
      static DEFAULT_OPTIONS = { actions: {} };
      static PARTS = {};
      actor: any;
      constructor(a: any) {
        super({ id: `sheet-r3-${a.id}` });
        this.actor = a;
      }
      async _prepareContext() {
        return { system: this.actor.system, features: [], classes: [], skills: {}, altSheet: {} };
      }
      async _preparePartContext(_p: string, ctx: Record<string, unknown>) {
        return ctx;
      }
    }
    const SheetR3 = AltActorSheetMixin(DummySheetR3);
    const r3Actor = makeMockActor();
    // Live PF1 crossbow has `capacity: 1` and NO `quantity` field!
    const liveXbow: any = {
      id: "wpn-live-xbow",
      name: "Live Heavy Crossbow",
      type: "weapon",
      system: { equipped: true, weaponSubtype: "ranged", held: "2h", ammo: { type: "bolt", capacity: 1 } },
      update: vi.fn(),
    };
    r3Actor.items.push(liveXbow);
    const origGet = r3Actor.items.get;
    r3Actor.items.get = (id: string) => (id === "wpn-live-xbow" ? liveXbow : origGet(id));
    const sheetR3 = new SheetR3(r3Actor);

    const boltsBefore = r3Actor.items.get("ammo-bolts").system.quantity;
    notifyInfo.mockClear();
    await SheetR3.DEFAULT_OPTIONS.actions["reload-strike-ammo"].call(sheetR3, {}, { dataset: { itemId: "wpn-live-xbow" } });
    // MUST NOT destroy bolts into nonexistent `system.ammo.quantity`!
    expect(r3Actor.items.get("ammo-bolts").system.quantity).toBe(boltsBefore);
    expect(liveXbow.update).not.toHaveBeenCalled();
    expect(notifyInfo).toHaveBeenCalledWith(expect.stringContaining("consumed directly on attack"));

    // Shift+Click double-click fires ChatMessage.create ONCE (busy guard)
    chatCreate.mockClear();
    const fastGate: { release: (() => void) | null } = { release: null };
    chatCreate.mockImplementationOnce(
      () => new Promise((resolve) => {
        fastGate.release = () => resolve({ id: "msg-fast" });
      }),
    );
    const f1 = SheetR3.DEFAULT_OPTIONS.actions["roll-strike-attack"].call(sheetR3, { shiftKey: true }, { dataset: { strikeId: "strike:wpn-swd" } });
    const f2 = SheetR3.DEFAULT_OPTIONS.actions["roll-strike-attack"].call(sheetR3, { shiftKey: true }, { dataset: { strikeId: "strike:wpn-swd" } });
    await new Promise((r) => setTimeout(r, 10));
    fastGate.release?.();
    await Promise.all([f1, f2]);
    expect(chatCreate).toHaveBeenCalledTimes(1);

    // Master skill observer guard blocks non-owner
    const roMasterSheet = new SheetR3(makeMockActor({ isOwner: false }));
    notifyWarn.mockClear();
    await SheetR3.DEFAULT_OPTIONS.actions.rollMasterSkill.call(roMasterSheet, {}, { dataset: { skill: "per" } });
    expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("Only the GM or owner"));

    // 6. Template contract checks for Round-3 UI/accessibility fixes
    const headerTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-header.hbs"), "utf8");
    expect(headerTpl).toContain('data-action="toggleHeaderSidebar"{{#unless @root.editable}} disabled{{/unless}}');
    expect(headerTpl).toContain("{{#if @root.editable}}\n                <div class=\"settings\">");

    const attacksTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-attacks.hbs"), "utf8");
    expect(attacksTpl).toContain('{{#if @root.play}}data-action="rollSave"');
    expect(attacksTpl).toContain('{{#if @root.play}}data-action="rollInit"');
    expect(attacksTpl).toContain('{{#if @root.play}}data-action="rollBAB"');

    const detailsTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-details.hbs"), "utf8");
    expect(detailsTpl).toContain('name="system.attributes.vigor.value"');
    expect(detailsTpl).toContain("{{disabled (not @root.editable)}}");

    const skillsTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-skills-front.hbs"), "utf8");
    expect(skillsTpl).toContain('role="tab" tabindex="{{#if active}}0{{else}}-1{{/if}}"');

    const mmTpl = fs.readFileSync(path.join(ROOT, "public/templates/ux-next/metamagic-drawer.hbs"), "utf8");
    expect(mmTpl).toContain("{{#if active}}Applied{{else}}Apply Rod{{/if}}");
    expect(mmTpl).not.toContain("Use Again");
  });

  it("guards AltAttackDialogPF blocked confirms, isolates post-roll setFlag errors, and tracks ActiveEffect & v14 level hooks", async () => {
    const actor = makeMockActor();
    const heroTok = { id: "tok-hero-r5", name: "Ezren", x: 0, y: 0, document: { width: 1, height: 1, elevation: 0, disposition: 1, hidden: false }, actor };
    const farTok = {
      id: "tok-far-r5",
      name: "Distant Troll",
      x: 500,
      y: 0,
      document: { uuid: "Scene.s1.Token.tok-far-r5", width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
      actor: { id: "troll-1", name: "Distant Troll", system: { attributes: { ac: { normal: { total: 16 } } } } },
    };
    const origCanvas = (globalThis as any).canvas;
    const origTargets = (globalThis as any).game.user.targets;
    (globalThis as any).canvas = { grid: { size: 100 }, tokens: { controlled: [heroTok], placeables: [heroTok, farTok] } };
    (globalThis as any).game.user.targets = new Set();
    try {
      const dlg = new AltAttackDialogPF({ actor, strikeId: "strike:wpn-swd", mode: "single", activeStances: new Set() });
      dlg.rendered = true;
      dlg._onRender({}, {});

      // Registers full live hook set including ActiveEffects
      expect((hookRegistry.get("createToken") ?? []).length).toBeGreaterThanOrEqual(1);
      expect((hookRegistry.get("deleteToken") ?? []).length).toBeGreaterThanOrEqual(1);
      expect((hookRegistry.get("updateActor") ?? []).length).toBeGreaterThanOrEqual(1);
      expect((hookRegistry.get("updateCombatant") ?? []).length).toBeGreaterThanOrEqual(1);
      expect((hookRegistry.get("createActiveEffect") ?? []).length).toBeGreaterThanOrEqual(1);
      expect((hookRegistry.get("deleteActiveEffect") ?? []).length).toBeGreaterThanOrEqual(1);

      // Firing createActiveEffect on actor, item-owned transfer effect, OR updateToken with v14 `level` triggers a live refresh!
      const rendersBeforeEffect = dlg.renderCount;
      for (const h of hookRegistry.get("createActiveEffect") ?? []) h.fn({ parent: { id: actor.id } });
      await new Promise((r) => setTimeout(r, 85));
      expect(dlg.renderCount).toBeGreaterThan(rendersBeforeEffect);

      const rendersBeforeItemEffect = dlg.renderCount;
      for (const h of hookRegistry.get("createActiveEffect") ?? []) {
        h.fn({ parent: { documentName: "Item", id: "item-buff", parent: { id: actor.id } } });
      }
      await new Promise((r) => setTimeout(r, 85));
      expect(dlg.renderCount).toBeGreaterThan(rendersBeforeItemEffect);

      const rendersBeforeLevel = dlg.renderCount;
      for (const h of hookRegistry.get("updateToken") ?? []) h.fn({}, { level: "L2" });
      await new Promise((r) => setTimeout(r, 85));
      expect(dlg.renderCount).toBeGreaterThan(rendersBeforeLevel);

      // Blocked confirm does NOT commit drafted stance and keeps dialog open
      actor.setFlag.mockClear();
      chatCreate.mockClear();
      AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleDialogStance.call(dlg, {}, { dataset: { option: "self:mode:power-attack" } });
      await AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(dlg);
      expect(chatCreate).not.toHaveBeenCalled();
      expect(actor.setFlag).not.toHaveBeenCalled();
      expect(dlg.closed).toBe(false);

      // Even if post-roll actor.setFlag throws AFTER chat creation, dialog STILL closes cleanly (no double-roll!)
      AltAttackDialogPF.DEFAULT_OPTIONS.actions.toggleSituational.call(dlg, {}, { dataset: { field: "manualRangeOverride" } });
      actor.setFlag.mockRejectedValueOnce(new Error("DB write error"));
      notifyWarn.mockClear();
      await AltAttackDialogPF.DEFAULT_OPTIONS.actions.confirmAttack.call(dlg);
      expect(chatCreate).toHaveBeenCalledTimes(1);
      expect(dlg.closed).toBe(true);
      expect(notifyWarn).toHaveBeenCalledWith(expect.stringContaining("could not save active stance changes"));

      // All live hooks deregistered on close
      expect((hookRegistry.get("createToken") ?? []).length).toBe(0);
      expect((hookRegistry.get("deleteToken") ?? []).length).toBe(0);
      expect((hookRegistry.get("updateActor") ?? []).length).toBe(0);
      expect((hookRegistry.get("updateCombatant") ?? []).length).toBe(0);
      expect((hookRegistry.get("createActiveEffect") ?? []).length).toBe(0);
      expect((hookRegistry.get("deleteActiveEffect") ?? []).length).toBe(0);
    } finally {
      (globalThis as any).canvas = origCanvas;
      (globalThis as any).game.user.targets = origTargets;
    }
  });

  it("scopes spell sorting to live system.profile, guards Recall double-clicks, and verifies ARIA tab & pre-mitigated template contracts", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const ROOT = path.resolve(__dirname, "../..");

    // 1. #onSortSectionItems scopes strictly to live PF1 v12 `item.system.profile`
    class DummySheetR5 extends FakeApplicationV2 {
      static DEFAULT_OPTIONS = { actions: {} };
      static PARTS = {};
      actor: any;
      constructor(a: any) {
        super({ id: `sheet-r5-${a.id}` });
        this.actor = a;
      }
      async _prepareContext() {
        return { system: this.actor.system, features: [], classes: [], skills: {}, altSheet: {} };
      }
      async _preparePartContext(_p: string, ctx: Record<string, unknown>) {
        return ctx;
      }
    }
    const SheetR5 = AltActorSheetMixin(DummySheetR5);
    const sortActor = makeMockActor();
    sortActor.itemTypes.spell = [
      { id: "sp-w2", name: "Haste", type: "spell", system: { level: 3, profile: "wizard" } },
      { id: "sp-w1", name: "Dispel Magic", type: "spell", system: { level: 3, profile: "wizard" } },
      { id: "sp-c1", name: "Bestow Curse", type: "spell", system: { level: 3, profile: "cleric" } },
    ];
    const sortSheet = new SheetR5(sortActor);
    sortActor.updateEmbeddedDocuments.mockClear();
    const wizListEl = {
      dataset: { type: "spell", level: "3" },
      closest: (sel: string) => (sel === "[data-profile-id]" ? { dataset: { profileId: "wizard" } } : null),
    };
    await SheetR5.DEFAULT_OPTIONS.actions.sortSectionItems.call(sortSheet, {}, {
      dataset: {},
      closest: (sel: string) => (sel === ".item-list[data-type]" ? wizListEl : null),
    });
    expect(sortActor.updateEmbeddedDocuments).toHaveBeenCalledWith("Item", [
      expect.objectContaining({ _id: "sp-w1" }),
      expect.objectContaining({ _id: "sp-w2" }),
    ]);

    // 2. AltMetamagicAppPF.#onRecallSpell busy guard prevents rapid double-click spending 2 charges
    const recallActor = makeMockActor();
    const pearlGate: { release: (() => void) | null } = { release: null };
    const pearl2: any = {
      id: "pearl-r5",
      name: "Pearl of Power (3rd)",
      type: "equipment",
      system: { uses: { value: 2, max: 2 } },
      update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
        await new Promise<void>((res) => {
          pearlGate.release = res;
        });
        for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
      }),
    };
    const recallSpell = recallActor.items.get("spell-fb");
    recallSpell.system.preparation = { value: 0, max: 2 };
    recallSpell.update = vi.fn(async function (this: any, patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
    });
    recallActor.items.push(pearl2);
    const prevGet = recallActor.items.get;
    recallActor.items.get = (id: string) => (id === "pearl-r5" ? pearl2 : prevGet(id));
    recallActor.itemTypes.equipment ??= [];
    recallActor.itemTypes.equipment.push(pearl2);

    const mmRecall = new AltMetamagicAppPF(recallActor, recallSpell);
    const r1 = AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(mmRecall, {}, { dataset: { itemId: "pearl-r5" } });
    const r2 = AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(mmRecall, {}, { dataset: { itemId: "pearl-r5" } });
    await new Promise((r) => setTimeout(r, 10));
    pearlGate.release?.();
    await Promise.all([r1, r2]);
    expect(pearl2.update).toHaveBeenCalledTimes(1);
    expect(pearl2.system.uses.value).toBe(1);

    // 3. ARIA tab & pre-mitigated template contracts across ALL 3 tab bars and attack cards
    const rootTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/alt-sheet.hbs"), "utf8");
    expect(rootTpl).toContain('aria-selected="{{#if active}}true{{else}}false{{/if}}"');

    const spellFrontTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-spellbook-front.hbs"), "utf8");
    expect(spellFrontTpl).toContain('aria-selected="{{#if tab.active}}true{{else}}false{{/if}}"');

    const skillsTpl = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-skills-front.hbs"), "utf8");
    expect(skillsTpl).toContain('aria-selected="{{#if active}}true{{else}}false{{/if}}"');

    const attackCardTpl = fs.readFileSync(path.join(ROOT, "public/templates/chat/attack-next-card.hbs"), "utf8");
    expect(attackCardTpl).toContain('data-pre-mitigated="{{#if ../showDefenseDetails}}true{{else}}false{{/if}}"');
    expect(attackCardTpl).toContain('data-pre-mitigated="false"');

    // 4. AltActorSheetMixin.changeTab dynamically syncs aria-selected on tab switch without full re-render
    const tabCombat = Object.assign(makeFakeElement({ dataset: { tab: "combat", group: "primary" } }), { setAttribute: vi.fn() });
    const tabSpells = Object.assign(makeFakeElement({ dataset: { tab: "spells", group: "primary" } }), { setAttribute: vi.fn() });
    const tabRoot = makeFakeElement();
    tabRoot.childrenBySelector.set('[role="tab"][data-tab]', [tabCombat, tabSpells]);
    sortSheet.element = tabRoot;
    sortSheet.changeTab("spells", "primary");
    expect(tabCombat.setAttribute).toHaveBeenCalledWith("aria-selected", "false");
    expect(tabSpells.setAttribute).toHaveBeenCalledWith("aria-selected", "true");
  });

  it("persists tracked-magazine loadedAmmoMeta atomically via #onReloadStrikeAmmo and merges mixed chambers conservatively", async () => {
    const gunUpdate = vi.fn(async function (this: any, patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
    });
    const pistol: any = {
      id: "wpn-pistol-r9",
      name: "Pepperbox",
      type: "weapon",
      flags: { "pf1-next": { loadedAmmo: 0, loadedAmmoMeta: null } },
      system: {
        equipped: true,
        weaponSubtype: "ranged",
        held: "1h",
        ammo: { type: "bullet", capacity: 4 },
        actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
      },
      update: gunUpdate,
    };
    const adamBullets: any = {
      id: "ammo-adam",
      name: "Adamantine Bullets",
      type: "ammo",
      system: { subType: "bullet", quantity: 10, material: { normal: { value: "adamantine" } } },
    };
    const itemsList: any[] = [pistol, adamBullets];
    const actor: any = {
      id: "act-gun-r9",
      name: "Lirianne",
      type: "character",
      isOwner: true,
      items: Object.assign(itemsList, {
        get: (id: string) => itemsList.find((x) => x.id === id),
      }),
      updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const it = itemsList.find((x) => x.id === u._id);
          if (it && "system.quantity" in u) it.system.quantity = u["system.quantity"];
        }
      }),
    };
    class DummySheetR9 {
      actor: any;
      constructor(a: any) {
        this.actor = a;
      }
      render() {}
    }
    const SheetR9 = AltActorSheetMixin(DummySheetR9);
    const sheet: any = new SheetR9(actor);
    const reloadAction = SheetR9.DEFAULT_OPTIONS.actions["reload-strike-ammo"];

    // 1. Reload empty chamber from Adamantine Bullets -> atomic update with isActualAdamantine: true!
    await reloadAction.call(sheet, {}, { dataset: { itemId: "wpn-pistol-r9" }, closest: () => null });
    expect(gunUpdate).toHaveBeenCalledTimes(1);
    expect(pistol.flags["pf1-next"].loadedAmmo).toBe(4);
    expect(pistol.flags["pf1-next"].loadedAmmoMeta?.isActualAdamantine).toBe(true);
    expect(adamBullets.system.quantity).toBe(6);

    // 2. Partial normal chamber topped up with Adamantine Bullets -> merged conservatively to isActualAdamantine: false!
    pistol.flags["pf1-next"].loadedAmmo = 2;
    pistol.flags["pf1-next"].loadedAmmoMeta = { material: null, traits: [], enh: 0, isActualAdamantine: false };
    await reloadAction.call(sheet, {}, { dataset: { itemId: "wpn-pistol-r9" }, closest: () => null });
    expect(gunUpdate).toHaveBeenCalledTimes(2);
    expect(pistol.flags["pf1-next"].loadedAmmo).toBe(4);
    expect(pistol.flags["pf1-next"].loadedAmmoMeta?.isActualAdamantine).toBe(false);
    expect(adamBullets.system.quantity).toBe(4);
  });

  it("guards #onReloadStrikeAmmo against double-clicks and rolls back chamber state if inventory debit fails", async () => {
    const gate: { release?: () => void } = {};
    const slowUpdate = vi.fn(async function (this: any, patch: Record<string, unknown>) {
      await new Promise<void>((res) => {
        gate.release = res;
      });
      for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
    });
    const pistol: any = {
      id: "wpn-pistol-r10",
      name: "Pepperbox",
      type: "weapon",
      flags: { "pf1-next": { loadedAmmo: 0, loadedAmmoMeta: null } },
      system: {
        equipped: true,
        weaponSubtype: "ranged",
        held: "1h",
        ammo: { type: "bullet", capacity: 4 },
        actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
      },
      update: slowUpdate,
    };
    const bullets: any = { id: "ammo-b10", name: "Bullets", type: "ammo", system: { subType: "bullet", quantity: 10 } };
    const itemsList: any[] = [pistol, bullets];
    const actor: any = {
      id: "act-gun-r10",
      name: "Lirianne",
      type: "character",
      isOwner: true,
      items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
      updateEmbeddedDocuments: vi.fn(async (_t: string, updates: Array<Record<string, unknown>>) => {
        for (const u of updates) {
          const it = itemsList.find((x) => x.id === u._id);
          if (it && "system.quantity" in u) it.system.quantity = u["system.quantity"];
        }
      }),
    };
    class DummySheetR10 {
      actor: any;
      constructor(a: any) {
        this.actor = a;
      }
      render() {}
    }
    const SheetR10 = AltActorSheetMixin(DummySheetR10);
    const sheet: any = new SheetR10(actor);
    const reloadAction = SheetR10.DEFAULT_OPTIONS.actions["reload-strike-ammo"];
    const btn = Object.assign(makeFakeElement({ dataset: { itemId: "wpn-pistol-r10" } }), { disabled: false });

    // 1. Concurrent double-click invokes only ONE reload and clears disabled/.is-busy on completion
    const p1 = reloadAction.call(sheet, {}, btn);
    const p2 = reloadAction.call(sheet, {}, btn);
    await new Promise((r) => setTimeout(r, 10));
    expect(btn.disabled).toBe(true);
    expect(btn.classList.contains("is-busy")).toBe(true);
    gate.release?.();
    await Promise.all([p1, p2]);
    expect(slowUpdate).toHaveBeenCalledTimes(1);
    expect(bullets.system.quantity).toBe(6);
    expect(btn.disabled).toBe(false);
    expect(btn.classList.contains("is-busy")).toBe(false);

    // 2. If item.update fails, inventory bullets are never debited; if inventory debit fails, chamber rolls back!
    pistol.flags["pf1-next"].loadedAmmo = 0;
    pistol.flags["pf1-next"].loadedAmmoMeta = null;
    pistol.update = vi.fn(async () => {
      throw new Error("Chamber DB failure");
    });
    await reloadAction.call(sheet, {}, btn);
    expect(bullets.system.quantity).toBe(6);

    pistol.update = vi.fn(async function (this: any, patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch)) setProp(this, k, v);
    });
    actor.updateEmbeddedDocuments = vi.fn(async () => {
      throw new Error("Inventory DB failure");
    });
    await reloadAction.call(sheet, {}, btn);
    expect(pistol.flags["pf1-next"].loadedAmmo).toBe(0);
    expect(pistol.flags["pf1-next"].loadedAmmoMeta).toBeNull();
  });

  it("reports already loaded on a full tracked magazine even when spare inventory stock is 0", async () => {
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    try {
      const gunUpdate = vi.fn(async () => {});
      const pistol: any = {
        id: "wpn-pistol-full",
        name: "Pepperbox",
        type: "weapon",
        flags: { "pf1-next": { loadedAmmo: 4, loadedAmmoMeta: null } },
        system: {
          equipped: true,
          weaponSubtype: "ranged",
          held: "1h",
          ammo: { type: "bullet", capacity: 4 },
          actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
        },
        update: gunUpdate,
      };
      const emptyBullets: any = { id: "ammo-b0", name: "Bullets", type: "ammo", system: { subType: "bullet", quantity: 0 } };
      const itemsList: any[] = [pistol, emptyBullets];
      const actor: any = {
        id: "act-gun-full",
        name: "Lirianne",
        type: "character",
        isOwner: true,
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        updateEmbeddedDocuments: vi.fn(async () => []),
      };
      class DummySheetFull {
        actor: any;
        constructor(a: any) {
          this.actor = a;
        }
        render() {}
      }
      const SheetFull = AltActorSheetMixin(DummySheetFull);
      const sheet: any = new SheetFull(actor);
      const reloadAction = SheetFull.DEFAULT_OPTIONS.actions["reload-strike-ammo"];
      const btn = Object.assign(makeFakeElement({ dataset: { itemId: "wpn-pistol-full" } }), { disabled: false });

      await reloadAction.call(sheet, {}, btn);
      expect(gunUpdate).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith("Pepperbox: already loaded (4/4).");
      expect(btn.disabled).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("posts a warning notification and clears busy state when #onReloadStrikeAmmo fails a database write", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      const pistol: any = {
        id: "wpn-pistol-err",
        name: "Pepperbox",
        type: "weapon",
        flags: { "pf1-next": { loadedAmmo: 0, loadedAmmoMeta: null } },
        system: {
          equipped: true,
          weaponSubtype: "ranged",
          held: "1h",
          ammo: { type: "bullet", capacity: 4 },
          actions: { a: { actionType: "rwak", range: { value: 20 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
        },
        update: vi.fn(async () => {
          throw new Error("Simulated write failure");
        }),
      };
      const bullets: any = { id: "ammo-berr", name: "Bullets", type: "ammo", system: { subType: "bullet", quantity: 8 } };
      const itemsList: any[] = [pistol, bullets];
      const actor: any = {
        id: "act-gun-err",
        name: "Lirianne",
        type: "character",
        isOwner: true,
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        updateEmbeddedDocuments: vi.fn(async () => []),
      };
      class DummySheetErr {
        actor: any;
        constructor(a: any) {
          this.actor = a;
        }
        render() {}
      }
      const SheetErr = AltActorSheetMixin(DummySheetErr);
      const sheet: any = new SheetErr(actor);
      const reloadAction = SheetErr.DEFAULT_OPTIONS.actions["reload-strike-ammo"];
      const btn = Object.assign(makeFakeElement({ dataset: { itemId: "wpn-pistol-err" } }), { disabled: false });

      await reloadAction.call(sheet, {}, btn);
      expect(warnSpy).toHaveBeenCalledWith("Could not reload Pepperbox: Simulated write failure");
      expect(btn.disabled).toBe(false);
      expect(btn.classList.contains("is-busy")).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("disables AltAttackDialogPF Confirm when ammo is empty and refreshes live on updateItem", async () => {
    const hookMap = new Map<string, Array<(...args: any[]) => void>>();
    const origHooks = (globalThis as Record<string, unknown>).Hooks;
    (globalThis as Record<string, unknown>).Hooks = {
      on: vi.fn((name: string, fn: (...args: any[]) => void) => {
        const list = hookMap.get(name) ?? [];
        list.push(fn);
        hookMap.set(name, list);
        return list.length;
      }),
      off: vi.fn(),
    };
    try {
      const arrows: any = { id: "arr-r12", name: "Arrows", type: "ammo", system: { subType: "arrow", quantity: 0 } };
      const bow: any = {
        id: "wpn-bow-r12",
        name: "Longbow",
        type: "weapon",
        system: {
          equipped: true,
          weaponSubtype: "ranged",
          held: "2h",
          isProficient: true,
          ammo: { type: "arrow" },
          actions: { a: { actionType: "rwak", range: { value: 100 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } },
        },
      };
      const itemsList: any[] = [bow, arrows];
      const actor: any = {
        id: "act-dlg-r12",
        name: "Harsk",
        type: "character",
        isOwner: true,
        system: {
          details: { level: { value: 6 } },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 10, mod: 0 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 6 }, ac: { normal: { total: 18 } } },
        },
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
      };
      arrows.parent = actor;
      const bowStrike = buildPipelineBundleFromActor(actor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow-r12")!;
      const dlg: any = new AltAttackDialogPF({ actor, strikeId: bowStrike.id, mode: "full" });
      const ctxEmpty = await dlg._prepareContext();
      expect(ctxEmpty.canRoll).toBe(false);
      expect(ctxEmpty.confirmButtonLabel).toBe("Cannot Attack (Out of Ammo)");
      expect(ctxEmpty.preview.advisoryWarnings.some((w: string) => /no compatible arrow/i.test(w))).toBe(true);

      const renderSpy = vi.spyOn(dlg, "render").mockImplementation(() => {});
      dlg.rendered = true;
      dlg.element = makeFakeElement({});
      dlg._onRender(ctxEmpty, {});
      expect(hookMap.has("updateItem")).toBe(true);

      // Simulate restocking ammo on the actor while dialog stays open -> updateItem triggers live refresh
      arrows.system.quantity = 10;
      for (const fn of hookMap.get("updateItem") ?? []) fn(arrows);
      await new Promise((r) => setTimeout(r, 80));
      expect(renderSpy).toHaveBeenCalled();

      const ctxLoaded = await dlg._prepareContext();
      expect(ctxLoaded.canRoll).toBe(true);
      expect(ctxLoaded.confirmButtonLabel).toContain("Roll Full Attack");
      await dlg.close();
    } finally {
      (globalThis as Record<string, unknown>).Hooks = origHooks;
    }
  });

  it("restores a saved flags.pf1-next.buildPlan when AltBuilderAppPF reopens", async () => {
    const actor: any = {
      id: "act-bld-r12",
      name: "Seelah",
      type: "character",
      isOwner: true,
      system: {
        details: { level: { value: 5 }, alignment: "lg" },
        abilities: { str: { value: 16 }, dex: { value: 12 }, con: { value: 14 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 14 } },
      },
      flags: {
        "pf1-next": {
          buildPlan: {
            name: "Seelah",
            rulesetVariant: "eitr_2021",
            alignment: "LG",
            raceId: "elf",
            classLevels: { fighter: 3, rogue: 2 },
            activeArchetypeIds: [],
            selectedFeats: ["feat:improved_initiative"],
            skillRanks: { perception: 5 },
            selectedSpellIds: [],
          },
        },
      },
      getFlag(scope: string, key: string) {
        return this.flags?.[scope]?.[key];
      },
      items: [],
    };
    const app: any = new AltBuilderAppPF(actor);
    const ctx = await app._prepareContext();
    expect(ctx.rulesetVariant).toBe("eitr_2021");
    expect(ctx.race.id).toBe("elf");
    expect(ctx.level).toBe(5);
    expect(ctx.classLevels).toEqual({ fighter: 3, rogue: 2 });
    expect(ctx.selectedFeats.some((f: any) => f.featId === "feat:improved_initiative")).toBe(true);
    expect(ctx.skillRows.find((r: any) => r.key === "perception")?.ranks).toBe(5);
  });

  it("warns cleanly without unhandled rejection when grip or stance persistence fails", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      const sword: any = {
        id: "wpn-err-g",
        name: "Longsword",
        type: "weapon",
        system: { equipped: true, held: "1h", weaponSubtype: "1h" },
        update: vi.fn(async () => {
          throw new Error("Grip DB down");
        }),
      };
      const itemsList: any[] = [sword];
      const actor: any = {
        id: "act-err-gs",
        name: "Valeros",
        type: "character",
        isOwner: true,
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        getFlag: () => undefined,
        setFlag: vi.fn(async () => {
          throw new Error("Stance DB down");
        }),
      };
      class DummySheetErrGS {
        actor: any;
        constructor(a: any) {
          this.actor = a;
        }
        render() {}
      }
      const SheetGS = AltActorSheetMixin(DummySheetErrGS);
      const sheet: any = new SheetGS(actor);
      await SheetGS.DEFAULT_OPTIONS.actions["set-strike-grip"].call(sheet, {}, makeFakeElement({ dataset: { itemId: "wpn-err-g", grip: "2h" } }));
      expect(warnSpy).toHaveBeenCalledWith("Could not switch grip to Two-Handed: Grip DB down");

      const stanceBtn = Object.assign(makeFakeElement({ dataset: { option: "self:mode:power-attack" } }), { textContent: "Power Attack" });
      await SheetGS.DEFAULT_OPTIONS.actions["toggle-roll-option"].call(sheet, {}, stanceBtn);
      expect(warnSpy).toHaveBeenCalledWith("Could not toggle Power Attack: Stance DB down");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("passes resolved metamagic (slOffset and effectiveSlotLevel) into native spellDoc.use() and deducts spontaneous higher-level slots", async () => {
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    try {
      const useSpy = vi.fn(async (_opts?: Record<string, unknown>) => ({ ok: true }));
      const setFlagSpy = vi.fn(async () => undefined);
      const profileDoc: any = {
        id: "prof-sorc-r13",
        name: "Sorcerer",
        type: "spellcasting",
        system: {
          identifier: "primary",
          ability: "cha",
          spontaneous: true,
          spellPoints: { enabled: false },
          levels: {
            3: { value: 4, max: 4 },
            5: { value: 2, max: 2 },
          },
        },
        update: vi.fn(async (patch: Record<string, unknown>) => patch),
      };
      const fireball: any = {
        id: "sp-fb-r13",
        name: "Fireball",
        type: "spell",
        system: { level: 3, profile: "prof-sorc-r13", preparation: { value: 1, max: 1 } },
        getFlag: () => undefined,
        setFlag: setFlagSpy,
        use: useSpy,
      };
      const empowerFeat = { id: "ft-emp-r13", name: "Empower Spell", type: "feat", system: {} };
      const heightenFeat = { id: "ft-hgt-r13", name: "Heighten Spell", type: "feat", system: {} };
      const itemsList: any[] = [profileDoc, fireball, empowerFeat, heightenFeat];
      const actor: any = {
        id: "act-sorc-r13",
        name: "Seoni",
        type: "character",
        isOwner: true,
        system: {
          abilities: { cha: { total: 18, value: 18 } },
        },
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        itemTypes: { spellcasting: [profileDoc] },
      };

      const app: any = new AltMetamagicAppPF(actor, fireball);
      app.close = vi.fn(async () => undefined);
      app.render = vi.fn();
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(app, {}, makeFakeElement({ dataset: { metamagic: "empower" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(app);

      expect(useSpy).toHaveBeenCalledTimes(1);
      const passedOpts = useSpy.mock.calls[0]?.[0] as Record<string, any> | undefined;
      expect(passedOpts?.slOffset).toBe("0");
      expect(passedOpts?.pf1NextMetamagic).toMatchObject({
        appliedMetamagicKeys: ["empower spell"],
        effectiveSlotLevel: 5,
        effectiveDcSpellLevel: 3,
      });

      // Verify Heighten Spell passes positive `slOffset`, and spontaneous casting blocks when effective slot level has 0 slots
      profileDoc.system.levels[5].value = 0;
      const appNoSlot: any = new AltMetamagicAppPF(actor, fireball);
      appNoSlot.close = vi.fn(async () => undefined);
      appNoSlot.render = vi.fn();
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(appNoSlot, {}, makeFakeElement({ dataset: { metamagic: "empower" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(appNoSlot);
      expect(useSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("No 5th-level spell slots remaining"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("rolls back Pearl of Power charge debit when spell preparation restoration rejects", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      const pearlUsesHistory: number[] = [];
      const pearl: any = {
        id: "itm-pearl-r13",
        name: "Pearl of Power (1st)",
        type: "equipment",
        system: { uses: { value: 1, max: 1 } },
        update: vi.fn(async (patch: Record<string, unknown>) => {
          const v = Number(patch["system.uses.value"]);
          pearl.system.uses.value = v;
          pearlUsesHistory.push(v);
        }),
      };
      const spell: any = {
        id: "sp-mm-r13",
        name: "Magic Missile",
        type: "spell",
        system: { level: 1, preparation: { value: 0, max: 1 } },
        getFlag: () => undefined,
        update: vi.fn(async () => {
          throw new Error("Spell write failed");
        }),
      };
      const itemsList: any[] = [pearl, spell];
      const actor: any = {
        id: "act-wiz-r13",
        name: "Ezren",
        type: "character",
        isOwner: true,
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
      };

      const app: any = new AltMetamagicAppPF(actor, spell);
      app.render = vi.fn();
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(
        app,
        {},
        makeFakeElement({ dataset: { itemId: "itm-pearl-r13", spellId: "sp-mm-r13" } }),
      );
      expect(pearlUsesHistory).toEqual([0, 1]);
      expect(pearl.system.uses.value).toBe(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Could not recall spell slot: Spell write failed"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("persists and restores racialAbilityBonus, choiceSelections, roleOverride, and feat takenLevel in Builder buildPlan and warns on save error", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      const savedPatches: Array<Record<string, any>> = [];
      const actor: any = {
        id: "act-bld-full-r13",
        name: "Valeros",
        type: "character",
        isOwner: true,
        system: {
          details: { level: { value: 1 }, alignment: "ng" },
          abilities: { str: { value: 14 }, dex: { value: 14 }, con: { value: 12 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 10 } },
        },
        flags: {},
        getFlag(s: string, k: string) {
          return this.flags?.[s]?.[k];
        },
        items: [{ id: "cls-ftr", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 } }],
        update: vi.fn(async (patch: Record<string, any>) => {
          savedPatches.push(patch);
          actor.flags["pf1-next"] = { buildPlan: patch["flags.pf1-next.buildPlan"] };
        }),
      };

      const app1: any = new AltBuilderAppPF(actor);
      app1.render = vi.fn();
      app1.close = vi.fn(async () => undefined);
      AltBuilderAppPF.DEFAULT_OPTIONS.actions.selectRacialAbility.call(app1, {}, makeFakeElement({ dataset: { ability: "dex" } }));
      AltBuilderAppPF.DEFAULT_OPTIONS.actions.selectRole.call(app1, {}, makeFakeElement({ dataset: { role: "ranged" } }));
      AltBuilderAppPF.DEFAULT_OPTIONS.actions.pickFeat.call(app1, {}, makeFakeElement({ dataset: { featId: "feat:weapon_focus" } }));
      const ctx1 = await app1._prepareContext();
      const wfChoice = ctx1.activeChoiceSets.find((c: any) => c.featId === "feat:weapon_focus");
      expect(wfChoice).toBeTruthy();
      const selectEl = makeFakeElement({ dataset: { action: "resolveChoiceSet", featId: "feat:weapon_focus", flag: wfChoice.flag }, value: wfChoice.options[0].value });
      app1.element = {
        querySelector: () => null,
        querySelectorAll: (sel: string) => (sel.includes("resolveChoiceSet") ? [selectEl] : []),
      };
      app1._onRender({}, {});
      selectEl.dispatch("change", { currentTarget: selectEl });

      await AltBuilderAppPF.DEFAULT_OPTIONS.actions.finalizeBuilder.call(app1);
      expect(savedPatches).toHaveLength(1);
      const savedPlan = savedPatches[0]!["flags.pf1-next.buildPlan"];
      expect(savedPlan.racialAbilityBonus).toBe("dex");
      expect(savedPlan.roleOverride).toBe("ranged");
      expect(Object.values(savedPlan.choiceSelections)).toContain(wfChoice.options[0].value);
      expect(savedPlan.selectedFeats[0]).toMatchObject({ featId: "feat:weapon_focus", takenLevel: 1 });

      // Reopen Builder: all four fields restore cleanly without turning Weapon Focus into an unresolved blocker!
      const app2: any = new AltBuilderAppPF(actor);
      const ctx2 = await app2._prepareContext();
      expect(ctx2.racialAbilityBonus).toBe("dex");
      expect(ctx2.benchpressing.role).toBe("ranged");
      expect(ctx2.activeChoiceSets.find((c: any) => c.featId === "feat:weapon_focus")?.selectedValue).toBe(wfChoice.options[0].value);
      expect(ctx2.canFinalize).toBe(true);

      // Update rejection warns instead of throwing unhandled rejection
      actor.update = vi.fn(async () => {
        throw new Error("Actor write denied");
      });
      await AltBuilderAppPF.DEFAULT_OPTIONS.actions.finalizeBuilder.call(app2);
      expect(warnSpy).toHaveBeenCalledWith("Could not save build plan: Actor write denied");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("labels partial 1-shot volleys as Roll Attack, missing strikes as Weapon Unavailable, and filters item hooks by actor uuid", async () => {
    const registeredHooks: Record<string, (...args: any[]) => void> = {};
    const origHooks = (globalThis as Record<string, unknown>).Hooks;
    (globalThis as Record<string, unknown>).Hooks = {
      on: (name: string, cb: (...args: any[]) => void) => {
        registeredHooks[name] = cb;
        return 1;
      },
      off: vi.fn(),
    };
    try {
      const xbow: any = {
        id: "wpn-xbow-dlg",
        name: "Crossbow",
        type: "weapon",
        system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "bolt", capacity: 1 }, actions: { a: { actionType: "rwak", range: { value: 80 }, ammo: { type: "bolt", cost: 1 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } },
        flags: { "pf1-next": { loadedAmmo: 1 } },
        getFlag(s: string, k: string) {
          return this.flags?.[s]?.[k];
        },
      };
      const itemsList: any[] = [xbow, { id: "bolt-d", name: "Bolts", type: "ammo", system: { subType: "bolt", quantity: 10 } }];
      const actor: any = {
        id: "shared-npc-id",
        uuid: "Scene.s1.Token.tok-1.Actor.shared-npc-id",
        name: "Archer 1",
        type: "character",
        isOwner: true,
        system: {
          details: { level: { value: 6 } },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 10, mod: 0 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 6 }, ac: { normal: { total: 16 } } },
        },
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        getFlag: () => undefined,
      };
      const dlg: any = new AltAttackDialogPF({ actor, strikeId: "wpn-xbow-dlg", mode: "full" });
      const renderSpy = vi.fn();
      dlg.render = renderSpy;
      dlg.rendered = true;
      dlg.element = { querySelector: () => null };
      dlg._onRender({}, {});

      // 1 bolt loaded on BAB 6 -> partial volley trimmed to 1 shot uses singular "Roll Attack (+9)"
      const ctxPartial = await dlg._prepareContext();
      expect(ctxPartial.confirmButtonLabel).toBe("Roll Attack (+9)");

      // Sibling unlinked token with the same base actor id but different uuid must NOT trigger refresh
      registeredHooks.updateItem?.({ parent: { id: "shared-npc-id", uuid: "Scene.s1.Token.tok-2.Actor.shared-npc-id" } });
      await new Promise((r) => setTimeout(r, 80));
      expect(renderSpy).not.toHaveBeenCalled();

      // Remove weapon while open -> button reads "Weapon Unavailable"
      itemsList.splice(0, 1);
      const ctxMissing = await dlg._prepareContext();
      expect(ctxMissing.canRoll).toBe(false);
      expect(ctxMissing.confirmButtonLabel).toBe("Weapon Unavailable");
      await dlg.close();
    } finally {
      (globalThis as Record<string, unknown>).Hooks = origHooks;
    }
  });

  it("supports ArrowRight, ArrowLeft, Home, and End keyboard navigation with roving tabindex on sheet tabs", () => {
    const keyListeners: Array<(ev: any) => void> = [];
    const makeTab = (tab: string, active: boolean) => {
      const attrs: Record<string, string> = { "aria-selected": active ? "true" : "false", tabindex: active ? "0" : "-1" };
      const el: any = {
        dataset: { tab, group: "primary", action: "tab" },
        focused: false,
        getAttribute: (k: string) => attrs[k],
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
        focus() {
          this.focused = true;
        },
        closest: (sel: string) => (sel.includes('role="tab"') ? el : null),
      };
      return el;
    };
    const tabs = [makeTab("summary", true), makeTab("combat", false), makeTab("spells", false)];
    const changeTabSpy = vi.fn();
    class DummySheetTabs {
      actor: any = { id: "act-tab-r13", isOwner: true };
      element: any = {
        addEventListener: (ev: string, fn: (e: any) => void) => {
          if (ev === "keydown") keyListeners.push(fn);
        },
        querySelectorAll: () => tabs,
      };
      changeTab(tab: string, group?: string) {
        changeTabSpy(tab, group);
      }
    }
    const SheetTabs = AltActorSheetMixin(DummySheetTabs);
    const sheet: any = new SheetTabs();
    sheet._onRender({}, {});

    // ArrowRight from summary -> combat
    keyListeners[0]!({ key: "ArrowRight", target: tabs[0], preventDefault: vi.fn() });
    expect(changeTabSpy).toHaveBeenLastCalledWith("combat", "primary");
    expect(tabs[1].focused).toBe(true);
    expect(tabs[1].getAttribute("tabindex")).toBe("0");
    expect(tabs[0].getAttribute("tabindex")).toBe("-1");
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");

    // End -> spells
    keyListeners[0]!({ key: "End", target: tabs[1], preventDefault: vi.fn() });
    expect(changeTabSpy).toHaveBeenLastCalledWith("spells", "primary");
    expect(tabs[2].getAttribute("tabindex")).toBe("0");

    // ArrowLeft from spells -> combat
    keyListeners[0]!({ key: "ArrowLeft", target: tabs[2], preventDefault: vi.fn() });
    expect(changeTabSpy).toHaveBeenLastCalledWith("combat", "primary");

    // Home -> summary
    keyListeners[0]!({ key: "Home", target: tabs[1], preventDefault: vi.fn() });
    expect(changeTabSpy).toHaveBeenLastCalledWith("summary", "primary");
    expect(tabs[0].getAttribute("tabindex")).toBe("0");
  });

  it("reverts stance suboption select on setFlag error and rolls back cleared grip override flag if item.update fails", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      let storedSubopts: Record<string, string> = { "self:mode:bane": "evil-outsider" };
      let storedGrips: Record<string, string> = { "wpn-dag-r13": "thrown" };
      const dagger: any = {
        id: "wpn-dag-r13",
        name: "Dagger",
        type: "weapon",
        system: { equipped: true, held: "1h", weaponSubtype: "light" },
        update: vi.fn(async () => {
          throw new Error("Item locked");
        }),
      };
      const itemsList: any[] = [dagger];
      const setFlagSpy = vi.fn(async (_scope: string, key: string, val: any) => {
        if (key === "stanceSuboptions") throw new Error("Suboption DB down");
        if (key === "strikeGripOverrides") storedGrips = val;
      });
      const actor: any = {
        id: "act-sub-r13",
        name: "Valeros",
        type: "character",
        isOwner: true,
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        getFlag: (_scope: string, key: string) => (key === "stanceSuboptions" ? storedSubopts : (key === "strikeGripOverrides" ? storedGrips : undefined)),
        setFlag: setFlagSpy,
      };
      class DummySheetSub {
        actor: any;
        constructor(a: any) {
          this.actor = a;
        }
        render() {}
      }
      const SheetSub = AltActorSheetMixin(DummySheetSub);
      const sheet: any = new SheetSub(actor);

      // 1. Suboption persistence failure reverts <select>.value and warns
      const selectEl = Object.assign(makeFakeElement({ dataset: { stanceSuboption: "self:mode:bane" } }), { value: "undead" });
      const changeListeners: Array<(ev: any) => void> = [];
      sheet.element = {
        addEventListener: (ev: string, fn: (e: any) => void) => {
          if (ev === "change") changeListeners.push(fn);
        },
        querySelectorAll: () => [],
      };
      sheet._onRender({}, {});
      selectEl.closest = () => selectEl;
      changeListeners[0]!({ target: selectEl, stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 10));
      expect(selectEl.value).toBe("evil-outsider");
      expect(warnSpy).toHaveBeenCalledWith("Could not update combat stance option: Suboption DB down");

      // 2. Weapon grip switch failure restores previously cleared "thrown" override flag cleanly
      await SheetSub.DEFAULT_OPTIONS.actions["set-strike-grip"].call(sheet, {}, makeFakeElement({ dataset: { itemId: "wpn-dag-r13", grip: "1h" } }));
      expect(storedGrips["wpn-dag-r13"]).toBe("thrown");
      expect(warnSpy).toHaveBeenCalledWith("Could not switch grip to One-Handed: Item locked");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("refuses Runestone and Pearl of Power recall when live slots or preparations are already full without spending charges", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    try {
      // 1. Runestone of Power when live spontaneous slot was refilled (2/2) after drawer opened (1/2)
      const runestoneUpdate = vi.fn();
      const profileUpdate = vi.fn();
      const profileDoc: any = {
        id: "prof-sorc-full",
        name: "Sorcerer",
        type: "spellcasting",
        system: { identifier: "primary", spontaneous: true, ability: "cha", levels: { 3: { value: 1, max: 2 } } },
        update: profileUpdate,
      };
      const spellDoc: any = { id: "sp-fb-full", name: "Fireball", type: "spell", system: { level: 3, profile: "primary" }, getFlag: () => undefined };
      const runestone: any = { id: "itm-rune-full", name: "Runestone of Power (3rd)", type: "equipment", system: { uses: { value: 1, max: 1 } }, update: runestoneUpdate };
      const sorcItems: any[] = [profileDoc, spellDoc, runestone];
      const sorcActor: any = { id: "act-sorc-full", name: "Seoni", isOwner: true, items: Object.assign(sorcItems, { get: (id: string) => sorcItems.find((x) => x.id === id) }) };

      const sorcApp: any = new AltMetamagicAppPF(sorcActor, spellDoc);
      sorcApp.render = vi.fn();
      // Live slot gets refilled before user clicks Recall
      profileDoc.system.levels[3].value = 2;
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(sorcApp, {}, makeFakeElement({ dataset: { itemId: "itm-rune-full" } }));
      expect(runestoneUpdate).not.toHaveBeenCalled();
      expect(profileUpdate).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("already full"));

      // 2. Pearl of Power when live prepared spell was refilled (1/1) after drawer opened (0/1)
      warnSpy.mockClear();
      const pearlUpdate = vi.fn();
      const prepSpellUpdate = vi.fn();
      const prepSpell: any = { id: "sp-wiz-full", name: "Magic Missile", type: "spell", system: { level: 1, preparation: { value: 0, max: 1 } }, getFlag: () => undefined, update: prepSpellUpdate };
      const pearl: any = { id: "itm-pearl-full", name: "Pearl of Power (1st)", type: "equipment", system: { uses: { value: 1, max: 1 } }, update: pearlUpdate };
      const wizItems: any[] = [prepSpell, pearl];
      const wizActor: any = { id: "act-wiz-full", name: "Ezren", isOwner: true, items: Object.assign(wizItems, { get: (id: string) => wizItems.find((x) => x.id === id) }) };

      const wizApp: any = new AltMetamagicAppPF(wizActor, prepSpell);
      wizApp.render = vi.fn();
      prepSpell.system.preparation.value = 1;
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(wizApp, {}, makeFakeElement({ dataset: { itemId: "itm-pearl-full", spellId: "sp-wiz-full" } }));
      expect(pearlUpdate).not.toHaveBeenCalled();
      expect(prepSpellUpdate).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("already has all prepared casts available"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("disables metamagic Cast buttons with inline cues on 0 slots/casts and discloses manual-only metamagic effects honestly", async () => {
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    try {
      // 1. Spontaneous caster with 0 level-5 slots -> drawer disables Confirm and shows inline block notice
      const sorcProfile: any = {
        id: "prof-s-r14",
        type: "spellcasting",
        system: { identifier: "primary", spontaneous: true, ability: "cha", levels: { 3: { value: 3, max: 3 }, 5: { value: 0, max: 2 } } },
      };
      const sorcSpell: any = { id: "sp-s-r14", name: "Fireball", type: "spell", system: { level: 3, profile: "primary" }, getFlag: () => undefined, use: vi.fn(async () => ({ ok: true })) };
      const empFeat: any = { id: "f-emp-r14", name: "Empower Spell", type: "feat", system: {} };
      const sorcItems: any[] = [sorcProfile, sorcSpell, empFeat];
      const sorcActor: any = {
        id: "act-s-r14",
        isOwner: true,
        system: { abilities: { cha: { total: 18 } } },
        items: Object.assign(sorcItems, { get: (id: string) => sorcItems.find((x) => x.id === id) }),
      };
      const sorcApp: any = new AltMetamagicAppPF(sorcActor, sorcSpell);
      sorcApp.render = vi.fn();
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(sorcApp, {}, makeFakeElement({ dataset: { metamagic: "empower" } }));
      const sorcCtx = await sorcApp._prepareContext();
      expect(sorcCtx.canConfirm).toBe(false);
      expect(sorcCtx.slotBlockedReason).toContain("No 5th-level spell slots remaining");

      // 2. Prepared caster with 0 casts -> Cast Now disabled with cue, Save Prepared Plan still enabled!
      const useSpy = vi.fn(async (_opts?: Record<string, any>) => ({ ok: true }));
      const wizSpell: any = {
        id: "sp-w-r14",
        name: "Fireball",
        type: "spell",
        system: { level: 3, preparation: { value: 0, max: 1 } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
        use: useSpy,
      };
      const extRod: any = { id: "rod-ext-r14", name: "Lesser Extend Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } }, update: vi.fn(async () => undefined) };
      const empRod: any = { id: "rod-emp-r14", name: "Lesser Empower Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } }, update: vi.fn(async () => undefined) };
      const wizItems: any[] = [wizSpell, extRod, empRod];
      const wizActor: any = {
        id: "act-w-r14",
        isOwner: true,
        system: { abilities: { int: { total: 18 } } },
        items: Object.assign(wizItems, { get: (id: string) => wizItems.find((x) => x.id === id) }),
      };

      const wizApp: any = new AltMetamagicAppPF(wizActor, wizSpell);
      wizApp.render = vi.fn();
      wizApp.close = vi.fn(async () => undefined);
      const zeroPrepCtx = await wizApp._prepareContext();
      expect(zeroPrepCtx.canCastNow).toBe(false);
      expect(zeroPrepCtx.canConfirm).toBe(true);
      expect(zeroPrepCtx.castNowBlockedReason).toContain("0 prepared casts");

      // 3. Cast Now with Lesser Extend Rod discloses manual Extend effect; Lesser Empower Rod forwards "empower spell" automatically
      wizSpell.system.preparation.value = 1;
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(wizApp, {}, makeFakeElement({ dataset: { rodId: "rod-ext-r14" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(wizApp);
      const extOpts = useSpy.mock.calls[0]?.[0] as Record<string, any>;
      expect(extOpts?.pf1NextMetamagic?.manualEffects).toEqual(["Extend"]);
      expect(extOpts?.pf1NextMetamagic?.summaryLabel).toContain("apply Extend effect manually");
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("apply Extend effect manually"));

      useSpy.mockClear();
      infoSpy.mockClear();
      const wizApp2: any = new AltMetamagicAppPF(wizActor, wizSpell);
      wizApp2.render = vi.fn();
      wizApp2.close = vi.fn(async () => undefined);
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(wizApp2, {}, makeFakeElement({ dataset: { rodId: "rod-emp-r14" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(wizApp2);
      const empOpts = useSpy.mock.calls[0]?.[0] as Record<string, any>;
      expect(empOpts?.pf1NextMetamagic?.appliedMetamagicKeys).toContain("empower spell");
      expect(empOpts?.pf1NextMetamagic?.manualEffects).toEqual([]);
      expect(empOpts?.pf1NextMetamagic?.summaryLabel).not.toContain("manually");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("keeps modeLabel='Full Attack' when a multi-attack volley is blocked by out-of-ammo, restores default option on first-time suboption failure, and emits 0-capacity reload notice", async () => {
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };
    console.error = vi.fn();
    try {
      // 1. Blocked full attack in AltAttackDialogPF keeps modeLabel === "Full Attack"
      const bow: any = {
        id: "wpn-bow-r14",
        name: "Longbow",
        type: "weapon",
        system: { equipped: true, weaponSubtype: "ranged", held: "2h", enh: 0, isProficient: true, ammo: { type: "arrow" }, actions: { a: { actionType: "rwak", range: { value: 100 }, ammo: { type: "arrow", cost: 1 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } } } },
      };
      const zeroCapXbow: any = {
        id: "wpn-zcap-r14",
        name: "Broken Crossbow",
        type: "weapon",
        system: { equipped: true, weaponSubtype: "ranged", held: "2h", ammo: { type: "bolt", capacity: 0, quantity: 0 } },
        flags: { "pf1-next": { loadedAmmo: 0 } },
        getFlag(s: string, k: string) { return this.flags?.[s]?.[k]; },
      };
      const itemsList: any[] = [bow, zeroCapXbow];
      const actor: any = {
        id: "act-dlg-r14",
        name: "Harsk",
        type: "character",
        isOwner: true,
        system: {
          details: { level: { value: 6 } },
          traits: { size: "med", reach: { total: { melee: 5 } } },
          abilities: { str: { total: 12, mod: 1 }, dex: { total: 16, mod: 3 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 6 }, ac: { normal: { total: 16 } } },
        },
        items: Object.assign(itemsList, { get: (id: string) => itemsList.find((x) => x.id === id) }),
        getFlag: () => undefined,
        setFlag: vi.fn(async () => {
          throw new Error("DB error");
        }),
      };

      const bowStrike = buildPipelineBundleFromActor(actor, new Set()).unifiedStrikes.find((s) => s.sourceItemId === "wpn-bow-r14")!;
      const dlg: any = new AltAttackDialogPF({ actor, strikeId: bowStrike.id, mode: "full" });
      const ctx = await dlg._prepareContext();
      expect(ctx.canRoll).toBe(false);
      expect(ctx.modeLabel).toBe("Full Attack");
      expect(ctx.confirmButtonLabel).toBe("Cannot Attack (Out of Ammo)");

      // 2. First-time suboption rollback falls back to default/first <option> instead of blanking the select
      class DummySheetR14 {
        actor: any;
        constructor(a: any) { this.actor = a; }
        render() {}
      }
      const SheetR14 = AltActorSheetMixin(DummySheetR14);
      const sheet: any = new SheetR14(actor);
      const changeListeners: Array<(ev: any) => void> = [];
      sheet.element = {
        addEventListener: (ev: string, fn: (e: any) => void) => {
          if (ev === "change") changeListeners.push(fn);
        },
        querySelectorAll: () => [],
      };
      sheet._onRender({}, {});
      const selectEl = Object.assign(makeFakeElement({ dataset: { stanceSuboption: "self:mode:bane" } }), {
        value: "undead",
        options: [
          { value: "humanoid", defaultSelected: true },
          { value: "undead", defaultSelected: false },
        ],
      });
      selectEl.closest = () => selectEl;
      changeListeners[0]!({ target: selectEl, stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 10));
      expect(selectEl.value).toBe("humanoid");

      // 3. 0-capacity tracked-magazine weapon reload reaches the explicit info notice
      await SheetR14.DEFAULT_OPTIONS.actions["reload-strike-ammo"].call(sheet, {}, makeFakeElement({ dataset: { itemId: "wpn-zcap-r14" } }));
      expect(infoSpy).toHaveBeenCalledWith("Broken Crossbow: weapon has no reloadable magazine capacity.");
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("blocks casting when a selected metamagic rod was removed from inventory after drawer open", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    try {
      const useSpy = vi.fn(async () => ({ ok: true }));
      const spell: any = { id: "sp-rod-del", name: "Fireball", type: "spell", system: { level: 3, preparation: { value: 1, max: 1 } }, getFlag: () => undefined, setFlag: vi.fn(), use: useSpy };
      const empRod: any = { id: "rod-del-r15", name: "Lesser Empower Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } }, update: vi.fn() };
      const items: any[] = [spell, empRod];
      const actor: any = {
        id: "act-rod-del",
        isOwner: true,
        system: { abilities: { int: { total: 18 } } },
        items: Object.assign(items, { get: (id: string) => items.find((x) => x.id === id) }),
      };

      const app: any = new AltMetamagicAppPF(actor, spell);
      app.render = vi.fn();
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(app, {}, makeFakeElement({ dataset: { rodId: "rod-del-r15" } }));

      // Rod is removed from inventory while drawer is open
      items.splice(items.indexOf(empRod), 1);
      const ctx = await app._prepareContext();
      expect(ctx.canCastNow).toBe(false);
      expect(ctx.castNowBlockedReason).toContain("no longer in inventory");

      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.castMetamagicNow.call(app);
      expect(useSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("no longer in inventory"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("re-resolves replaced spellbook slot tables at Recall and render time without wasting Runestone charges", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    try {
      const runeUpdate = vi.fn();
      const profileDoc: any = {
        id: "prof-rep-r15",
        type: "spellcasting",
        system: { identifier: "primary", spontaneous: true, ability: "cha", levels: { 3: { value: 1, max: 2 } } },
        update: vi.fn(),
      };
      const spell: any = { id: "sp-rep-r15", name: "Fireball", type: "spell", system: { level: 3, profile: "primary" }, getFlag: () => undefined };
      const runestone: any = { id: "rune-rep-r15", name: "Runestone of Power (3rd)", type: "equipment", system: { uses: { value: 1, max: 1 } }, update: runeUpdate };
      const items: any[] = [profileDoc, spell, runestone];
      const actor: any = {
        id: "act-rep-r15",
        isOwner: true,
        system: { abilities: { cha: { total: 18 } } },
        items: Object.assign(items, { get: (id: string) => items.find((x) => x.id === id) }),
      };

      const app: any = new AltMetamagicAppPF(actor, spell);
      app.render = vi.fn();

      // Replace the entire `system.levels` object with a fresh full slot table (simulating Foundry rest update!)
      profileDoc.system.levels = { 3: { value: 2, max: 2 } };
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(app, {}, makeFakeElement({ dataset: { itemId: "rune-rep-r15" } }));
      expect(runeUpdate).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("already full"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("exempts at-will spells from zero-preparation Cast Now blocks and reports Spell Points and Save manual effects honestly", async () => {
    const infoSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: vi.fn() } };
    try {
      // 1. At-will spell with preparation.value === 0 keeps Cast Now enabled
      const atWillUse = vi.fn(async () => ({ ok: true }));
      const atWillSpell: any = {
        id: "sp-aw-r15",
        name: "Detect Magic",
        type: "spell",
        system: { level: 1, atWill: true, preparation: { value: 0, max: 0 } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
        use: atWillUse,
      };
      const extRod: any = { id: "rod-ext-aw", name: "Lesser Extend Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } }, update: vi.fn() };
      const awItems: any[] = [atWillSpell, extRod];
      const awActor: any = {
        id: "act-aw-r15",
        isOwner: true,
        system: { abilities: { int: { total: 18 } } },
        items: Object.assign(awItems, { get: (id: string) => awItems.find((x) => x.id === id) }),
      };
      const awApp: any = new AltMetamagicAppPF(awActor, atWillSpell);
      awApp.render = vi.fn();
      awApp.close = vi.fn(async () => undefined);
      const awCtx = await awApp._prepareContext();
      expect(awCtx.canCastNow).toBe(true);
      expect(awCtx.castNowBlockedReason).toBeNull();

      // Save Prepared Plan with Extend Rod includes manual-effect disclosure
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(awApp, {}, makeFakeElement({ dataset: { rodId: "rod-ext-aw" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(awApp);
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("apply Extend effect manually"));

      // 2. Spell Points caster reports "spell points spent" instead of slot copy
      infoSpy.mockClear();
      const spProfile: any = {
        id: "prof-sp-r15",
        type: "spellcasting",
        system: { identifier: "primary", spontaneous: true, ability: "cha", spellPoints: { enabled: true, value: 20, max: 20 }, levels: { 3: { value: 0, max: 3 }, 5: { value: 0, max: 2 } } },
      };
      const spSpell: any = { id: "sp-sp-r15", name: "Fireball", type: "spell", system: { level: 3, profile: "primary" }, getFlag: () => undefined, setFlag: vi.fn(), use: vi.fn(async () => ({ ok: true })) };
      const empFeat: any = { id: "f-emp-sp", name: "Empower Spell", type: "feat", system: {} };
      const spItems: any[] = [spProfile, spSpell, empFeat];
      const spActor: any = {
        id: "act-sp-r15",
        isOwner: true,
        system: { abilities: { cha: { total: 18 } } },
        items: Object.assign(spItems, { get: (id: string) => spItems.find((x) => x.id === id) }),
      };
      const spApp: any = new AltMetamagicAppPF(spActor, spSpell);
      spApp.render = vi.fn();
      spApp.close = vi.fn(async () => undefined);
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(spApp, {}, makeFakeElement({ dataset: { metamagic: "empower" } }));
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(spApp);
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("spell points spent"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("preserves a disabled Cast Now button in finally when Save Prepared Plan rejects", async () => {
    const warnSpy = vi.fn();
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origErr = console.error;
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: warnSpy } };
    console.error = vi.fn();
    try {
      const spell: any = {
        id: "sp-save-err",
        name: "Fireball",
        type: "spell",
        system: { level: 3, preparation: { value: 0, max: 1 } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => {
          throw new Error("Flag DB rejected");
        }),
        use: vi.fn(),
      };
      const items: any[] = [spell];
      const actor: any = {
        id: "act-save-err",
        isOwner: true,
        system: { abilities: { int: { total: 18 } } },
        items: Object.assign(items, { get: (id: string) => items.find((x) => x.id === id) }),
      };

      const app: any = new AltMetamagicAppPF(actor, spell);
      const castBtn = { disabled: true };
      const saveBtn = { disabled: false };
      app.element = { querySelectorAll: () => [castBtn, saveBtn] };

      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(app);
      expect(castBtn.disabled).toBe(true);
      expect(saveBtn.disabled).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Flag DB rejected"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
      console.error = origErr;
    }
  });

  it("re-enables Runestone Recall when a slot opens after drawer open, blocks saving a removed rod, and renders At-Will & 0-cost Spell Points labels honestly", async () => {
    const origUi = (globalThis as Record<string, unknown>).ui;
    const warnSpy = vi.fn();
    const infoSpy = vi.fn();
    (globalThis as Record<string, unknown>).ui = { notifications: { info: infoSpy, warn: warnSpy } };

    try {
      // 1. Spontaneous Runestone Recall opens at 2/2 (full), then external cast drops slots to 1/2 -> Recall unlocks!
      const profileUpdate = vi.fn(async () => undefined);
      const runeUpdate = vi.fn(async () => undefined);
      const profileDoc: any = {
        id: "prof-sync",
        type: "spellcasting",
        system: {
          tag: "sorcerer",
          spontaneous: true,
          ability: "cha",
          levels: { "3": { value: 2, max: 2 } },
        },
        update: profileUpdate,
      };
      const runestoneDoc: any = {
        id: "rune-sync",
        name: "Runestone of Power (3rd)",
        type: "equipment",
        system: { uses: { value: 1, max: 1 } },
        update: runeUpdate,
      };
      const spSpell: any = {
        id: "sp-sync",
        name: "Fireball",
        type: "spell",
        system: { level: 3, profile: "sorcerer" },
        getFlag: () => undefined,
      };
      const spItems: any[] = [profileDoc, runestoneDoc, spSpell];
      const sorc: any = {
        id: "act-sync",
        isOwner: true,
        system: { abilities: { cha: { total: 18 } } },
        items: Object.assign(spItems, { get: (id: string) => spItems.find((x) => x.id === id) }),
      };

      const app: any = new AltMetamagicAppPF(sorc, spSpell);
      app.render = vi.fn();
      const ctxFull = await app._prepareContext();
      expect(ctxFull.recallItems[0]?.canRecall).toBe(false);

      // External cast expends one 3rd-level slot (2/2 -> 1/2) while drawer stays open
      profileDoc.system.levels = { "3": { value: 1, max: 2 } };
      const ctxExpended = await app._prepareContext();
      expect(ctxExpended.recallItems[0]?.canRecall).toBe(true);

      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.recallSpell.call(app, {}, { dataset: { itemId: "rune-sync" }, disabled: false });
      expect(runeUpdate).toHaveBeenCalledWith({ "system.uses.value": 0 });
      expect(profileUpdate).toHaveBeenCalledWith({ "system.levels.3.value": 2 });

      // 2. Removed rod blocks Save Prepared Plan too (not only Cast Now)
      const rod: any = { id: "rod-rem-save", name: "Lesser Empower Metamagic Rod", type: "equipment", system: { uses: { value: 3, max: 3 } } };
      const wizSpell: any = {
        id: "sp-rem-save",
        name: "Fireball",
        type: "spell",
        system: { level: 3, preparation: { value: 1, max: 1 } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
        use: vi.fn(async () => ({})),
      };
      const wizItems: any[] = [rod, wizSpell];
      const wiz: any = {
        id: "act-rem-save",
        isOwner: true,
        system: { abilities: { int: { total: 18 } } },
        items: Object.assign(wizItems, { get: (id: string) => wizItems.find((x) => x.id === id) }),
      };
      const wizApp: any = new AltMetamagicAppPF(wiz, wizSpell);
      wizApp.render = vi.fn();
      wizApp.close = vi.fn(async () => undefined);
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.applyMetamagicRod.call(wizApp, {}, { dataset: { rodId: "rod-rem-save" } });
      wizItems.splice(0, 1); // Rod removed after drawer open
      const ctxRemoved = await wizApp._prepareContext();
      expect(ctxRemoved.canConfirm).toBe(false);
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(wizApp);
      expect(wizSpell.setFlag).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("no longer in inventory"));

      // 3. At-Will and zero-cost Spell Points render honest labels & toast copy
      const spZeroProfile: any = {
        id: "prof-sp0",
        type: "spellcasting",
        system: { tag: "primary", spontaneous: true, ability: "cha", spellPoints: { enabled: true }, levels: { "5": { value: 0, max: 1 } } },
      };
      const spZeroSpell: any = {
        id: "sp-zero",
        name: "Fireball",
        type: "spell",
        system: { level: 3, profile: "primary", spellPoints: { cost: "0" } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
        use: vi.fn(async () => ({ shared: { totalChargeCost: 0 } })),
      };
      const empFeat: any = { id: "feat-emp-sp0", name: "Empower Spell", type: "feat", system: {} };
      const spZeroItems: any[] = [spZeroProfile, spZeroSpell, empFeat];
      const spZeroActor: any = {
        id: "act-sp0",
        isOwner: true,
        system: { abilities: { cha: { total: 18 } } },
        items: Object.assign(spZeroItems, { get: (id: string) => spZeroItems.find((x) => x.id === id) }),
      };
      const spZeroApp: any = new AltMetamagicAppPF(spZeroActor, spZeroSpell);
      spZeroApp.render = vi.fn();
      spZeroApp.close = vi.fn(async () => undefined);
      AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(spZeroApp, {}, { dataset: { metamagic: "empower" } });
      const spCtx = await spZeroApp._prepareContext();
      expect(spCtx.confirmButtonLabel).toBe("Cast (Spell Points)");
      await AltMetamagicAppPF.DEFAULT_OPTIONS.actions.confirmMetamagic.call(spZeroApp);
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("0 spell points spent"));
    } finally {
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });

  it("returns extensible _prepareContext objects from all interactive Alt ApplicationV2 windows for Foundry v14 partId assignment", async () => {
    const actor: any = {
      id: "act-extensible",
      name: "Valeros",
      isOwner: true,
      system: {
        abilities: {
          str: { value: 16, total: 16, mod: 3 },
          dex: { value: 14, total: 14, mod: 2 },
          con: { value: 14, total: 14, mod: 2 },
          int: { value: 10, total: 10, mod: 0 },
          wis: { value: 12, total: 12, mod: 1 },
          cha: { value: 10, total: 10, mod: 0 },
        },
        details: { level: { value: 4 }, alignment: "ng" },
        attributes: {
          bab: { total: 4 },
          hp: { value: 40, max: 40 },
          ac: { normal: { total: 19 }, touch: { total: 12 }, flatFooted: { total: 17 } },
          savingThrows: { fort: { total: 6 }, ref: { total: 3 }, will: { total: 2 } },
          cmb: { total: 7 },
          cmd: { total: 19 },
          init: { total: 2 },
        },
      },
      items: Object.assign([], { get: () => undefined }),
      getFlag: () => undefined,
    };
    const spellDoc: any = { id: "sp-ext", name: "Shield", type: "spell", system: { level: 1 }, getFlag: () => undefined };

    const inspectorCtx = await (new AltInspectorAppPF(actor) as any)._prepareContext();
    expect(Object.isExtensible(inspectorCtx)).toBe(true);
    inspectorCtx.partId = "body";
    expect(inspectorCtx.partId).toBe("body");

    const builderCtx = await (new AltBuilderAppPF(actor) as any)._prepareContext();
    expect(Object.isExtensible(builderCtx)).toBe(true);
    builderCtx.partId = "body";

    const metamagicCtx = await (new AltMetamagicAppPF(actor, spellDoc) as any)._prepareContext();
    expect(Object.isExtensible(metamagicCtx)).toBe(true);
    metamagicCtx.partId = "body";

    const attackDialogCtx = await (new AltAttackDialogPF({ actor, strikeId: "unarmed-strike", mode: "single" }) as any)._prepareContext();
    expect(Object.isExtensible(attackDialogCtx)).toBe(true);
    attackDialogCtx.partId = "body";
  });

  it("extracts Magical Lineage and Wayang Spellhunter traits and manual base slots inside AltMetamagicAppPF", async () => {
    const profile: any = {
      id: "prof-wiz-traits",
      type: "spellcasting",
      system: {
        identifier: "primary",
        type: "prepared",
        ability: "int",
        levels: {
          3: { max: 0, base: 4, value: 4 },
          6: { max: 0, base: 2, value: 2 },
        },
      },
    };
    const fb: any = { id: "sp-fb-traits", name: "Fireball", type: "spell", system: { level: 3, profile: "primary", preparation: { value: 2, max: 2 } }, getFlag: () => undefined };
    const items: any[] = [
      profile,
      fb,
      { id: "f-emp", name: "Empower Spell", type: "feat", system: {} },
      { id: "f-max", name: "Maximize Spell", type: "feat", system: {} },
      { id: "t-ml", name: "Magical Lineage (Fireball)", type: "feat", system: { subType: "trait" } },
      { id: "t-ws", name: "Wayang Spellhunter (Fireball)", type: "feat", system: { subType: "trait" } },
    ];
    const wiz: any = {
      id: "act-wiz-traits",
      isOwner: true,
      system: { abilities: { int: { total: 22 } } },
      items: Object.assign(items, { get: (id: string) => items.find((x) => x.id === id) }),
    };

    const app: any = new AltMetamagicAppPF(wiz, fb);
    app.render = vi.fn();
    AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(app, {}, { dataset: { metamagic: "empower spell" } });
    AltMetamagicAppPF.DEFAULT_OPTIONS.actions.toggleMetamagic.call(app, {}, { dataset: { metamagic: "maximize spell" } });
    const ctx = await app._prepareContext();
    expect(ctx.legal).toBe(true);
    expect(ctx.effectiveSlotLevel).toBe(6);
    expect(ctx.effectiveDcSpellLevel).toBe(3);
  });

  it("AltDisbeliefTrackerAppPF enforces GM-only rendering, returns extensible context, and updates privacy-safe figmentOpacityByUser", async () => {
    const placed = placeFigmentMarker(createFigmentManagerState(1), {
      id: "ill-bridge",
      spellName: "Silent Image",
      spellLevel: 1,
      caster: {
        id: "wiz-1",
        name: "Ezren",
        casterLevel: 5,
        castingAbilityMod: 4,
        feats: [],
        classFeatures: [],
      },
      observers: [
        { observerId: "obs-1", name: "Valeros", willSaveBonus: 5, ownerUserIds: ["u-p1"] },
        { observerId: "obs-2", name: "Merisiel", willSaveBonus: 4, ownerUserIds: ["u-p2"] },
      ],
    });

    const origGame = (globalThis as Record<string, any>).game;
    try {
      // 1. Non-GM player is strictly blocked from rendering and sees ZERO illusion metadata
      (globalThis as Record<string, any>).game = { user: { id: "u-p1", isGM: false }, users: [] };
      const playerApp = new AltDisbeliefTrackerAppPF("ill-bridge", placed.state);
      const playerCtx = await playerApp._prepareContext();
      expect(Object.isExtensible(playerCtx)).toBe(true);
      expect(playerCtx.authorized).toBe(false);
      expect(playerCtx.visible).toBe(false);
      expect(playerCtx.marker).toBeNull();
      await playerApp.render();
      expect(playerApp.rendered).toBe(false);

      // 2. GM renders extensible context, toggles Valeros to disbelieved, and syncs ONLY { "u-p1": 0.3 }
      const docUpdate = vi.fn(async () => undefined);
      const persistState = vi.fn(async () => undefined);
      (globalThis as Record<string, any>).game = {
        user: { id: "u-gm", isGM: true },
        users: [
          { id: "u-gm", isGM: true },
          { id: "u-p1", isGM: false },
          { id: "u-p2", isGM: false },
        ],
      };
      const gmApp = new AltDisbeliefTrackerAppPF("ill-bridge", placed.state, {
        placeableDoc: { update: docUpdate },
        persistState,
        rng: () => 0.9,
      });
      await gmApp.render();
      expect(gmApp.rendered).toBe(true);
      const gmCtx = await gmApp._prepareContext();
      expect(Object.isExtensible(gmCtx)).toBe(true);
      gmCtx.partId = "tracker";
      expect(gmCtx.authorized).toBe(true);
      expect(gmCtx.marker?.dc).toBe(15);

      await AltDisbeliefTrackerAppPF.DEFAULT_OPTIONS.actions.setBeliefState.call(
        gmApp,
        {},
        makeFakeElement({ dataset: { observerId: "obs-1", beliefState: "disbelieved" } }),
      );
      expect(persistState).toHaveBeenCalledTimes(1);
      expect(docUpdate).toHaveBeenCalledWith({
        "flags.pf1-next.isFigmentMarker": true,
        "flags.pf1-next.figmentMarkerId": "ill-bridge",
        "flags.pf1-next.==figmentOpacityByUser": { "u-p1": 0.3 },
        "flags.pf1-next.==figmentOpacityByObserver": { "obs-1": 0.3 },
      });

      // Reverting obs-1 back to believes MUST send empty == maps so Foundry force-replaces stale 0.3 entries!
      docUpdate.mockClear();
      await AltDisbeliefTrackerAppPF.DEFAULT_OPTIONS.actions.setBeliefState.call(
        gmApp,
        {},
        makeFakeElement({ dataset: { observerId: "obs-1", beliefState: "believes" } }),
      );
      expect(docUpdate).toHaveBeenCalledWith({
        "flags.pf1-next.isFigmentMarker": true,
        "flags.pf1-next.figmentMarkerId": "ill-bridge",
        "flags.pf1-next.==figmentOpacityByUser": {},
        "flags.pf1-next.==figmentOpacityByObserver": {},
      });

      // 3. openDisbeliefTrackerForMarker wires positional (markerId, managerState, options) directly to real AltDisbeliefTrackerAppPF!
      const { openDisbeliefTrackerForMarker } = await import("../../module/ux-next/canvas/foundry-figment-bridge.mjs");
      const markerPlaceable = {
        document: {
          flags: { "pf1-next": { isFigmentMarker: true, figmentMarkerId: "ill-bridge" } },
          update: docUpdate,
        },
      };
      const opened = await openDisbeliefTrackerForMarker(markerPlaceable, placed.state, {
        game: (globalThis as Record<string, any>).game,
        AppClass: AltDisbeliefTrackerAppPF,
        persistState,
      });
      expect(opened.opened).toBe(true);
      expect(opened.app).toBeInstanceOf(AltDisbeliefTrackerAppPF);
      const openedCtx = await opened.app._prepareContext();
      expect(openedCtx.authorized).toBe(true);
      expect(openedCtx.marker?.id).toBe("ill-bridge");
      expect(openedCtx.marker?.spellName).toBe("Silent Image");
    } finally {
      (globalThis as Record<string, any>).game = origGame;
    }
  });
});
