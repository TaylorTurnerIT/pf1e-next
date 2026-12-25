import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLockStateForTests,
  withCardLock,
  withOrderedLocks,
} from "../../module/ux-next/actor-lock";
import {
  createPF1NextTextEnricher,
  handlePF1NextSpellOrEnricherAction,
  registerPF1NextRuntime,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/foundry-bindings";
import { buildAltSkillRows, skillAlwaysShown } from "../../module/applications/actor/alt-helpers.mjs";
// @ts-expect-error -- tools/check-design-idioms.mjs is an untyped Node ESM guard script.
import { runDesignIdiomChecks as runDesignIdiomChecksRaw } from "../../tools/check-design-idioms.mjs";

const ROOT = path.resolve(__dirname, "../..");

const runDesignIdiomChecks = runDesignIdiomChecksRaw as (rootDir?: string) => {
  violations: Array<{ rule: string; file: string; line: number; message: string }>;
  counts: { cssFiles: number; hbsFiles: number; mjsFiles: number; toolWindowFiles: number; staticActions: number; totalFiles: number };
};

afterEach(() => {
  clearLockStateForTests();
  vi.restoreAllMocks();
});

describe("Wave 17 — Alt/Compact Sheets, Chat Cards, Enrichers, Design Idiom Guard & Lock Races", () => {
  it("W17.1 & W17.6: AltSheetMixin.useItem delegates to static BaseClass._onUseItem and populates part contexts in AppV2 order", async () => {
    const origUi = (globalThis as { ui?: unknown }).ui;
    const origGame = (globalThis as { game?: unknown }).game;
    const origFoundry = (globalThis as { foundry?: unknown }).foundry;
    const origPf1 = (globalThis as { pf1?: unknown }).pf1;
    try {
      (globalThis as { ui?: unknown }).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
      (globalThis as { game?: unknown }).game = {
        user: { isGM: true },
        time: { worldTime: 60 },
        combat: { started: true, round: 2 },
        i18n: { localize: (k: string) => k },
        actors: new Map(),
      };
      (globalThis as { foundry?: unknown }).foundry = {
        applications: {
          api: {
            ApplicationV2: class {},
            HandlebarsApplicationMixin: (Base: new (...a: unknown[]) => object) => Base,
          },
        },
        utils: {
          mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b }),
          getProperty: () => undefined,
          setProperty: () => undefined,
        },
      };
      (globalThis as { pf1?: unknown }).pf1 = {
        config: {
          sheetSections: { classes: { class: { id: "class", sort: 10, items: [] } } },
          flyManeuverabilities: { clumsy: "Clumsy", poor: "Poor", average: "Average", good: "Good", perfect: "Perfect" },
          alignments: { lg: "Lawful Good" },
        },
      };

      const mixinPath = "../../module/applications/actor/alt-sheet-mixin.mjs";
      const { AltSheetMixin } = (await import(mixinPath)) as {
        AltSheetMixin: (Base: unknown) => {
          new (actor: Record<string, unknown>): Record<string, unknown> & {
            _prepareContext: (o?: unknown) => Promise<Record<string, unknown>>;
            _preparePartContext: (partId: string, ctx: Record<string, unknown>, o?: unknown) => Promise<Record<string, unknown>>;
          };
          DEFAULT_OPTIONS: { actions: Record<string, (this: unknown, ev: unknown, target: unknown) => unknown> };
        };
      };

      const staticUseSpy = vi.fn(() => "used-static");
      class FakeBaseSheet {
        static PARTS = {};
        static DEFAULT_OPTIONS = {};
        static _onUseItem = staticUseSpy;
        actor: Record<string, unknown>;
        constructor(actor: Record<string, unknown>) {
          this.actor = actor;
        }
        render = vi.fn();
        async _prepareContext() {
          return { system: this.actor.system, items: Array.from((this.actor.items as Map<string, unknown>).values()), labels: {}, traits: {} };
        }
        async _preparePartContext(partId: string, ctx: Record<string, unknown>) {
          if (partId === "inventory") {
            ctx.encumbrance = { pct: { light: 25, medium: 50, heavy: 75 } };
          }
          if (partId === "buffs") {
            ctx.buffs = [{
              id: "temp",
              items: [{
                id: "b1",
                name: "Haste",
                document: {
                  id: "b1",
                  name: "Haste",
                  system: { active: true, duration: { value: "5", units: "round", start: 60, end: 90 } },
                },
              }],
            }];
          }
          return ctx;
        }
      }

      const Mixed = AltSheetMixin(FakeBaseSheet);
      const weaponItem = { id: "w1", name: "Longsword", type: "weapon", system: {} };
      const clsItem = { id: "c1", name: "Fighter", type: "class", system: { hd: 10, level: 5 } };
      const actor = {
        id: "a1",
        name: "Valeros",
        isOwner: true,
        items: new Map<string, unknown>([["w1", weaponItem], ["c1", clsItem]]),
        itemTypes: { class: [clsItem], buff: [] },
        flags: {},
        getFlag: () => undefined,
        system: {
          abilities: { str: { total: 16, mod: 3 } },
          attributes: { ac: { normal: { total: 18 } }, hp: { value: 40, max: 40 }, bab: { total: 5 } },
          movement: { land: { total: 30 }, fly: { total: 60, maneuverability: 1 } },
          traits: { creatureTypes: { empty: false, clone: () => ({ selected: [{ cssId: "humanoid", label: "Humanoid" }] }) } },
          details: { alignment: "lg" },
        },
      };

      const sheet = new Mixed(actor);
      // 1. Non-spell useItem delegates to static BaseClass._onUseItem
      const res = await Mixed.DEFAULT_OPTIONS.actions.useItem!.call(sheet, {}, { dataset: { itemId: "w1" } });
      expect(staticUseSpy).toHaveBeenCalledTimes(1);
      expect(res).toBe("used-static");

      // 2. Root _prepareContext exposes shared classes & creatureTypes for header/features even before summary runs
      const rootCtx = await sheet._prepareContext({});
      expect((rootCtx.classes as Array<{ items: unknown[] }>)[0]?.items).toHaveLength(1);
      expect((rootCtx.traits as { creatureTypes?: { selected?: unknown[] } }).creatureTypes?.selected).toHaveLength(1);

      // 3. Part contexts populate encumbrance.colors in "inventory", duration badges in "buffs", and flyManeuverability in "attributes"
      const invCtx = await sheet._preparePartContext("inventory", { ...rootCtx }, {});
      expect((invCtx.encumbrance as { colors?: { light: string } }).colors?.light).toMatch(/^#[0-9a-f]{6}$/);

      const buffCtx = await sheet._preparePartContext("buffs", { ...rootCtx }, {});
      const buffItem = ((buffCtx.buffs as Array<{ items: Array<{ pf1NextDurationBadge?: unknown }> }>)[0]?.items[0]);
      expect(buffItem?.pf1NextDurationBadge).toBeDefined();

      const attrCtx = await sheet._preparePartContext("attributes", { ...rootCtx, labels: {} }, {});
      expect((attrCtx.labels as { flyManeuverability?: string }).flyManeuverability).toBe("Good");
    } finally {
      (globalThis as { ui?: unknown }).ui = origUi;
      (globalThis as { game?: unknown }).game = origGame;
      (globalThis as { foundry?: unknown }).foundry = origFoundry;
      (globalThis as { pf1?: unknown }).pf1 = origPf1;
    }
  });

  it("W17.2: actor-sheet.mjs closes [data-application-part] attribute selector in _toggleItemSummary", () => {
    const src = fs.readFileSync(path.join(ROOT, "module/applications/actor/abstract/actor-sheet.mjs"), "utf8");
    expect(src).not.toContain('closest("[data-application-part")');
    expect(src).toContain('closest("[data-application-part]")');
  });

  it("W17.3: NPCCompactSheetPF & PF1NextCharacterSheet wire live actions, full statblock fields, and movement.land.total", async () => {
    const registeredSheets: Array<{ cls: unknown; opts: Record<string, unknown> }> = [];
    class FakeActorSheet {}
    class FakeActor {}

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Actor: FakeActor,
      CONFIG: { TextEditor: { enrichers: [] } },
      Hooks: { on: vi.fn() },
      foundry: {
        applications: {
          apps: {
            DocumentSheetConfig: {
              registerSheet(_doc: unknown, _scope: string, cls: unknown, opts: Record<string, unknown>) {
                registeredSheets.push({ cls, opts });
              },
            },
          },
          api: { HandlebarsApplicationMixin: (Base: unknown) => Base },
          sheets: { ActorSheet: FakeActorSheet },
          handlebars: { loadTemplates: vi.fn(async () => undefined) },
        },
      },
      game: { user: { isGM: true }, settings: { get: () => "gm-only" } },
      ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
    };

    registerPF1NextRuntime(runtime);
    expect(registeredSheets).toHaveLength(2);

    // 1. PF1NextCharacterSheet reads system.movement.land.total and wires live actions
    const CharSheetCls = registeredSheets[0]!.cls as {
      new (): { document?: Record<string, unknown>; _prepareContext: () => Promise<Record<string, unknown>>; render: () => void };
      DEFAULT_OPTIONS: { actions: Record<string, (...a: unknown[]) => unknown> };
    };
    const charSheet = new CharSheetCls();
    charSheet.render = vi.fn();
    const rollSkillSpy = vi.fn(async () => undefined);
    charSheet.document = {
      name: "Merisiel",
      system: {
        movement: { land: { total: 40 } },
        abilities: { dex: { total: 20, mod: 5 } },
        attributes: { hp: { value: 60, max: 60 }, ac: { normal: { total: 22 } } },
        details: { level: { value: 7 }, alignment: "CN" },
      },
      items: [
        { id: "s1", type: "skill", name: "Stealth", system: { fullIdentifier: "ste", mod: 15, rank: 7, cs: true } },
      ],
      rollSkill: rollSkillSpy,
    };
    const charCtx = await charSheet._prepareContext();
    expect(charCtx.speedLabel).toContain("40");
    expect((charCtx.summarySkills as Array<{ key: string }>).some((s) => s.key === "ste")).toBe(true);
    await CharSheetCls.DEFAULT_OPTIONS.actions.rollSkill!.call(charSheet, { shiftKey: false }, { dataset: { skill: "ste" } });
    expect(rollSkillSpy).toHaveBeenCalledWith("ste", { skipDialog: true });

    // 2. NPCCompactSheetPF wires all 11 actions and populates strikes, spells, abilities, perception, senses, tactics, languages, bio
    const NpcSheetCls = registeredSheets[1]!.cls as {
      new (): { document?: Record<string, unknown>; _prepareContext: () => Promise<Record<string, unknown>> };
      DEFAULT_OPTIONS: { actions: Record<string, (...a: unknown[]) => unknown> };
    };
    for (const actionName of [
      "roll-npc-init",
      "roll-npc-perception",
      "open-npc-hp-adjust",
      "adjust-npc-hp",
      "inspect-npc-stat",
      "roll-npc-save",
      "roll-npc-strike",
      "roll-npc-full-attack",
      "roll-npc-damage",
      "cast-npc-spell",
      "use-special-ability",
    ]) {
      expect(typeof NpcSheetCls.DEFAULT_OPTIONS.actions[actionName]).toBe("function");
    }

    const rollInitSpy = vi.fn(async () => undefined);
    const rollPerSpy = vi.fn(async () => undefined);
    const rollSaveSpy = vi.fn(async () => undefined);
    const clawUseSpy = vi.fn(async () => undefined);
    const spellUseSpy = vi.fn(async () => undefined);
    const breathUseSpy = vi.fn(async () => undefined);
    const npcItemsList = [
      {
        id: "atk-claw",
        type: "attack",
        name: "Claw",
        use: clawUseSpy,
        system: { subType: "natural", actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } }] },
      },
      {
        id: "sp-fireball",
        type: "spell",
        name: "Fireball",
        use: spellUseSpy,
        system: { level: 3, preparation: { value: 2, max: 2 }, actions: [{ save: { type: "ref", dc: 18 } }] },
      },
      {
        id: "ab-breath",
        type: "feat",
        name: "Breath Weapon",
        use: breathUseSpy,
        system: { subType: "monster", abilityType: "su", description: { value: "<p>6d6 fire cone</p>" }, actions: [{ save: { type: "ref", dc: 19 }, damage: { parts: [{ formula: "6d6" }] } }] },
      },
      {
        id: "sc-1",
        type: "spellcasting",
        name: "Sorcerer",
        system: { cl: { total: 8 }, concentration: { total: 12 } },
      },
    ];
    const npcItems = Object.assign(npcItemsList, {
      get: (id: string) => npcItemsList.find((i) => i.id === id),
    });

    const npcSheet = new NpcSheetCls();
    npcSheet.document = {
      id: "dragon-1",
      name: "Young Red Dragon",
      system: {
        details: {
          cr: { total: 10 },
          alignment: "ce",
          tactics: { duringCombat: "Breathes fire first." },
          biography: { value: "<p>Fierce wyrm.</p>" },
        },
        abilities: { str: { total: 25 }, dex: { total: 10 }, con: { total: 19 }, int: { total: 12 }, wis: { total: 13 }, cha: { total: 12 } },
        attributes: {
          hp: { value: 115, max: 115 },
          ac: { normal: { total: 22 }, touch: { total: 9 }, flatFooted: { total: 22 } },
          savingThrows: { fort: { total: 11 }, ref: { total: 7 }, will: { total: 8 } },
          init: { total: 4 },
          bab: { total: 10 },
          cmd: { total: 28 },
          cmb: { total: 18 },
        },
        movement: { land: { total: 40 }, fly: { total: 200, maneuverability: "poor" } },
        traits: {
          size: { value: "lg" },
          reach: { total: { melee: 10 } },
          senses: { dv: { value: 120 }, bs: { value: 60 }, ll: { enabled: true } },
          languages: { total: ["Common", "Draconic"] },
        },
      },
      _getSkill: (id: string) => (id === "per" ? { system: { mod: 16 } } : null),
      items: npcItems,
      rollInitiative: rollInitSpy,
      rollSkill: rollPerSpy,
      rollSavingThrow: rollSaveSpy,
    };

    const npcCtx = await npcSheet._prepareContext();
    expect(npcCtx.perceptionFormatted).toBe("+16");
    expect(String(npcCtx.sensesLine)).toContain("darkvision 120 ft.");
    expect(npcCtx.hasStrikes).toBe(true);
    expect(npcCtx.hasSpellsSection).toBe(true);
    expect(npcCtx.hasSpecialAbilities).toBe(true);
    expect((npcCtx.tactics as { duringCombat?: string }).duringCombat).toBe("Breathes fire first.");
    expect(String(npcCtx.languagesLine)).toContain("Draconic");
    expect(npcCtx.bio).toBe("Fierce wyrm.");

    await NpcSheetCls.DEFAULT_OPTIONS.actions["roll-npc-init"]!.call(npcSheet, { shiftKey: false }, {});
    await NpcSheetCls.DEFAULT_OPTIONS.actions["roll-npc-perception"]!.call(npcSheet, { shiftKey: false }, {});
    await NpcSheetCls.DEFAULT_OPTIONS.actions["roll-npc-save"]!.call(npcSheet, { shiftKey: false }, { dataset: { save: "ref" } });
    await NpcSheetCls.DEFAULT_OPTIONS.actions["roll-npc-strike"]!.call(npcSheet, { shiftKey: false }, { dataset: { strikeId: "strike:atk-claw", attackIndex: "0" } });
    await NpcSheetCls.DEFAULT_OPTIONS.actions["cast-npc-spell"]!.call(npcSheet, { shiftKey: false }, { dataset: { spellId: "sp-fireball", spellKind: "spell" } });
    await NpcSheetCls.DEFAULT_OPTIONS.actions["use-special-ability"]!.call(npcSheet, { shiftKey: false }, { dataset: { abilityId: "ab-breath" } });

    expect(rollInitSpy).toHaveBeenCalledTimes(1);
    expect(rollPerSpy).toHaveBeenCalledWith("per", { skipDialog: true });
    expect(rollSaveSpy).toHaveBeenCalledWith("ref", { skipDialog: true });
    expect(clawUseSpy).toHaveBeenCalledTimes(1);
    expect(spellUseSpy).toHaveBeenCalledTimes(1);
    expect(breathUseSpy).toHaveBeenCalledTimes(1);
  });

  it("W17.4 & W17.12: @Damage schema, @Check v14 skills/concentration/CL, @Effect duration & null UUID rejection, @Template width, and onRender journal clicks", async () => {
    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const renderTplSpy = vi.fn(async (_tpl: string, data: Record<string, unknown>) => JSON.stringify(data));
    const chatCreateSpy = vi.fn(async (d: Record<string, unknown>) => d);
    const placeRegionSpy = vi.fn(async (data: Record<string, unknown>) => data);
    const createEmbeddedSpy = vi.fn(async (_t: string, docs: unknown[]) => docs);

    const controlledActor = {
      id: "pc-1",
      name: "Ezren",
      isOwner: true,
      _getSkill: (id: string) => (id === "per" ? { system: { mod: 14 } } : null),
      items: [
        { id: "sc-1", type: "spellcasting", system: { cl: { total: 9 }, concentration: { total: 15 }, ability: "int" } },
      ],
      system: { abilities: { int: { mod: 6 } } },
      createEmbeddedDocuments: createEmbeddedSpy,
    };

    class DeterministicRoll {
      total: number;
      constructor(public formula: string) {
        this.total = formula.includes("d20") ? 10 : 28;
      }
      async evaluate() {
        return this;
      }
    }

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Roll: DeterministicRoll as unknown as FoundryRuntimeAdapter["Roll"],
      ChatMessage: { create: chatCreateSpy },
      fromUuid: vi.fn(async (uuid: string) => {
        if (uuid === "Compendium.pf1-next.buffs.Item.haste") {
          return { name: "Haste", type: "buff", system: { changes: [{ formula: "1", target: "ac" }] } };
        }
        return null;
      }),
      foundry: { applications: { handlebars: { renderTemplate: renderTplSpy } } },
      game: { user: { isGM: true, color: "#3a7ca5" } },
      ui: { notifications: { info: infoSpy, warn: warnSpy, error: vi.fn() } },
      canvas: {
        scene: { id: "s1" },
        dimensions: { distancePixels: 20, distance: 5 },
        grid: { distance: 5, isHexagonal: false },
        tokens: { controlled: [{ actor: controlledActor }], placeables: [] },
        regions: { placeRegion: placeRegionSpy },
      },
    };

    // 1. @Damage passes exact damage-next-card.hbs schema
    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-damage", formula: "10d6[fire]", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    expect(renderTplSpy).toHaveBeenCalledTimes(1);
    const dmgData = renderTplSpy.mock.calls[0]![1] as Record<string, unknown>;
    expect(dmgData.strikeLabel).toBeTruthy();
    expect(dmgData.attackerName).toBe("Inline Damage");
    expect(dmgData.damageHeadline).toBe("28 fire");
    expect(dmgData.grandTotal).toBe(28);
    expect(dmgData.damageInstancesJson).toBe(JSON.stringify([{ amount: 28, damageType: "fire" }]));

    // 2. @Check resolves v14 _getSkill, concentration, and cl
    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-check", checkType: "per", dc: 20, targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    expect(infoSpy).toHaveBeenLastCalledWith(expect.stringContaining("24 vs DC 20 (Pass)"));

    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-check", checkType: "concentration", dc: 21, targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    expect(infoSpy).toHaveBeenLastCalledWith(expect.stringContaining("25 vs DC 21 (Pass)"));

    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-check", checkType: "cl", dc: 18, targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    expect(infoSpy).toHaveBeenLastCalledWith(expect.stringContaining("19 vs DC 18 (Pass)"));

    // 3. @Effect parses duration into durationSeconds and rejects null UUIDs without creating blank buffs
    const badEffect = await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-effect", uuid: "Compendium.pf1-next.buffs.Item.missing", duration: "10r", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null },
      null,
      runtime,
    );
    expect(badEffect.applied).toBe(false);
    expect(createEmbeddedSpy).not.toHaveBeenCalled();

    const goodEffect = await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-effect", uuid: "Compendium.pf1-next.buffs.Item.haste", duration: "10r", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null },
      null,
      runtime,
    );
    expect(goodEffect.applied).toBe(true);
    const createdDoc = (createEmbeddedSpy.mock.calls[0]![1] as Array<{ system?: { duration?: { seconds?: number } } }>)[0];
    expect(createdDoc?.system?.duration?.seconds).toBe(60);

    // 4. @Template honors explicit width for line and rect shapes
    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-template", templateType: "line", distance: 60, width: 10, targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    const lineShape = ((placeRegionSpy.mock.calls[0]![0] as { shapes: Array<{ length: number; width: number }> }).shapes)[0]!;
    expect(lineShape.length).toBe(1200);
    expect(lineShape.width).toBe(200);

    await handlePF1NextSpellOrEnricherAction(
      { action: "pf1-next-template", templateType: "rect", distance: 30, width: 10, targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
      null,
      runtime,
    );
    const rectShape = ((placeRegionSpy.mock.calls[1]![0] as { shapes: Array<{ width: number; height: number }> }).shapes)[0]!;
    expect(rectShape.width).toBe(600);
    expect(rectShape.height).toBe(200);

    // 5. createPF1NextTextEnricher.onRender wires clicks outside chat (journals/sheets)
    const enricherEntry = createPF1NextTextEnricher(() => false, runtime);
    expect(typeof enricherEntry.onRender).toBe("function");
    let clickCb: ((ev: Event) => void) | null = null;
    const fakeContainer = {
      dataset: {} as Record<string, string | undefined>,
      addEventListener: (ev: string, cb: (e: Event) => void) => {
        if (ev === "click") clickCb = cb;
      },
      firstElementChild: {
        dataset: { action: "pf1-next-template", templateType: "line", distance: "40", width: "15" },
        closest: () => null,
      },
      closest: () => null,
    };
    enricherEntry.onRender(fakeContainer);
    expect(clickCb).not.toBeNull();
    clickCb!({ target: null, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as Event);
    await new Promise((r) => setTimeout(r, 10));
    expect(placeRegionSpy).toHaveBeenCalledTimes(3);
    const journalLine = ((placeRegionSpy.mock.calls[2]![0] as { shapes: Array<{ length: number; width: number }> }).shapes)[0]!;
    expect(journalLine.length).toBe(800);
    expect(journalLine.width).toBe(300);
  });

  it("W17.5 & W17.14: legacy chat onApplyDamage forwards ratio + extracts damage card instances + locks button; onRecoverAmmo handles '0' and concurrency", async () => {
    const applyDamageSpy = vi.fn(async () => undefined);
    const origGame = (globalThis as { game?: unknown }).game;
    const origPf1 = (globalThis as { pf1?: unknown }).pf1;
    const origUi = (globalThis as { ui?: unknown }).ui;
    const origFoundry = (globalThis as { foundry?: unknown }).foundry;
    try {
      const dmgMsg = {
        id: "cm-dmg-1",
        uuid: "ChatMessage.cm-dmg-1",
        type: "damage",
        system: { config: {} },
        rolls: [{ total: 30, damageType: { toObject: () => ({ types: ["fire"] }) } }],
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
      };
      (globalThis as { game?: unknown }).game = { messages: new Map([["cm-dmg-1", dmgMsg]]) };
      (globalThis as { ui?: unknown }).ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
      (globalThis as { foundry?: unknown }).foundry = { dice: { MersenneTwister: { random: () => 0.1 } } };
      (globalThis as { pf1?: unknown }).pf1 = {
        models: {
          action: {
            DamagePartModel: class {
              types: string[];
              value = 0;
              constructor(obj: { types?: string[] }) {
                this.types = obj.types ?? ["untyped"];
              }
            },
          },
        },
        documents: { ActorPF: { applyDamage: applyDamageSpy } },
      };

      const chatActionsPath = "../../module/chat/chat-actions.mjs";
      const { Actions } = (await import(chatActionsPath)) as {
        Actions: {
          onApplyDamage: (ev: unknown, target: unknown) => Promise<void>;
          onRecoverAmmo: (ev: unknown, target: unknown) => unknown;
        };
      };
      const btn = {
        disabled: false,
        dataset: { value: "30", ratio: "0.5", tags: "" },
        closest: (sel: string) => (sel.includes("data-message-id") ? { dataset: { messageId: "cm-dmg-1" } } : null),
      };
      await Actions.onApplyDamage({}, btn);
      expect(applyDamageSpy).toHaveBeenCalledTimes(1);
      const [val, opts] = applyDamageSpy.mock.calls[0] as unknown as [number, { ratio: number; instances: Array<{ types: string[]; value: number }> }];
      expect(val).toBe(30);
      expect(opts.ratio).toBe(0.5);
      expect(opts.instances).toHaveLength(1);
      expect(opts.instances[0]!.types).toEqual(["fire"]);
      expect(opts.instances[0]!.value).toBe(30);
      expect(btn.disabled).toBe(false);

      // onRecoverAmmo treats string "0" as zero ammo used (does not call setFlag)
      const ammoItem = { system: { abundant: false, recoverChance: 50 }, addCharges: vi.fn(async () => undefined) };
      const ammoMsg = {
        id: "cm-ammo-1",
        itemSource: { isOwner: true, actor: { items: new Map([["a1", ammoItem]]) } },
        getFlag: () => undefined,
        setFlag: vi.fn(async () => undefined),
      };
      const msgMap = ((globalThis as unknown as { game: { messages: Map<string, unknown> } }).game).messages;
      msgMap.set("cm-ammo-1", ammoMsg);
      const ammoBtn = {
        disabled: false,
        dataset: { action: "recoverAmmo", ammoId: "a1", ammoQuantity: "0" },
        closest: (sel: string) =>
          sel.includes("data-message-id")
            ? { dataset: { messageId: "cm-ammo-1" } }
            : (sel === ".chat-attack" ? { dataset: { index: "0" } } : null),
      };
      Actions.onRecoverAmmo({}, ammoBtn);
      expect(ammoMsg.setFlag).not.toHaveBeenCalled();
    } finally {
      (globalThis as { game?: unknown }).game = origGame;
      (globalThis as { pf1?: unknown }).pf1 = origPf1;
      (globalThis as { ui?: unknown }).ui = origUi;
      (globalThis as { foundry?: unknown }).foundry = origFoundry;
    }
  });

  it("W17.7 & W17.11: text-enrichers escapes tooltip XSS, fixes TDZ/getSheet/unknown-type/vars=target, and chat privacy strips data-dc/formula/tooltip & public target AC", async () => {
    const enricherSrc = fs.readFileSync(path.join(ROOT, "module/chat/text-enrichers.mjs"), "utf8");
    expect(enricherSrc).not.toContain("const skill = _getContextSkill(target, skill);");
    expect(enricherSrc).not.toContain("skillId.system.reference");
    expect(enricherSrc).not.toContain("el.dataset.appId");
    expect(enricherSrc).not.toContain("if (actors.length === 0) return;");
    expect((enricherSrc.match(/if \(actors\.size === 0\) return;/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(enricherSrc).toContain("escapeTooltip(");

    const chatUtilSrc = fs.readFileSync(path.join(ROOT, "module/utils/chat.mjs"), "utf8");
    expect(chatUtilSrc).not.toContain('delete elem.dataset["gm-sensitive-inner"]');
    expect(chatUtilSrc).toContain("delete elem.dataset.gmSensitiveInner;");
    expect(chatUtilSrc).toContain("delete elem.dataset.dc;");
    expect(chatUtilSrc).toContain("delete elem.dataset.formula;");
    expect(chatUtilSrc).toContain("delete elem.dataset.tooltip;");

    const targetsHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/parts/attack-roll-targets.hbs"), "utf8");
    expect(targetsHbs).not.toContain("actor.system.attributes.ac");
    expect(targetsHbs).not.toContain("actor.system.attributes.cmd");

    const headerHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/parts/attack-roll-header.hbs"), "utf8");
    expect(headerHbs.indexOf("</blockquote>")).toBeLessThan(headerHbs.lastIndexOf("{{~/if~}}"));

    const attackRollHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/attack-roll.hbs"), "utf8");
    expect(attackRollHbs).not.toContain('data-value="{{#if isHealing}}-{{/if}}{{damage.half}}"');
    expect(attackRollHbs).not.toContain('data-tags="{{item.tags}}">{{../save.label}}');

    const damageRollHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/damage-roll.hbs"), "utf8");
    expect(damageRollHbs).toContain('data-value="{{value.total}}" data-ratio="0.5"');

    const vehicleDefHbs = fs.readFileSync(path.join(ROOT, "public/templates/chat/defense-card-vehicle.hbs"), "utf8");
    expect(vehicleDefHbs).not.toContain('data-action="defense-save"');
    expect(vehicleDefHbs).not.toContain("saves.save");
    expect(vehicleDefHbs).toContain("saves.fort");
    expect(vehicleDefHbs).toContain("saves.ref");

    // Live generateTooltip XSS check
    const origLoc = (globalThis as { _loc?: unknown })._loc;
    const origRoll = (globalThis as { Roll?: unknown }).Roll;
    const origHooks = (globalThis as { Hooks?: unknown }).Hooks;
    try {
      (globalThis as { _loc?: unknown })._loc = (k: string) => k;
      (globalThis as { Roll?: unknown }).Roll = class {};
      (globalThis as { Hooks?: unknown }).Hooks = { once: vi.fn(), on: vi.fn(), callAll: vi.fn() };
      const textEnrichersPath = "../../module/chat/text-enrichers.mjs";
      const { generateTooltip } = (await import(textEnrichersPath)) as {
        generateTooltip: (el: unknown) => void;
      };
      const fakeEl = {
        dataset: {
          name: '<img src=x onerror="alert(1)">',
          bonus: '<script>evil()</script>',
        } as Record<string, string>,
      };
      generateTooltip(fakeEl);
      expect(fakeEl.dataset.tooltip).not.toContain("<img");
      expect(fakeEl.dataset.tooltip).not.toContain("<script>");
      expect(fakeEl.dataset.tooltip).toContain("&lt;img");
      expect(fakeEl.dataset.tooltip).toContain("&lt;script&gt;");
    } finally {
      (globalThis as { _loc?: unknown })._loc = origLoc;
      (globalThis as { Roll?: unknown }).Roll = origRoll;
      (globalThis as { Hooks?: unknown }).Hooks = origHooks;
    }
  });

  it("W17.8, W17.9, W17.10 & W17.15: Alt inventory bindings, Familiar mRank > rank RAW, spellbook ../unlimitedCasts, and zero-clutter progressive disclosure", () => {
    // Familiar master ranks RAW (CRB p. 82): use whichever is better (`mRank > rank`), never downgrade familiar's higher ranks!
    const famConfig = {
      headerSidebar: "false" as const,
      theme: "theme-default" as const,
      features: { minimizeClasses: false },
      links: { mode: "familiar" as const },
      skills: { "kno.arc": { as: true } },
    };
    expect(skillAlwaysShown(famConfig, "kno.arc")).toBe(true);
    expect(
      skillAlwaysShown(
        { ...famConfig, skills: { kno: { arc: { as: true } } } as unknown as typeof famConfig.skills },
        "kno.arc",
      ),
    ).toBe(true);

    const rows = buildAltSkillRows(
      [
        { item: { id: "s-per", name: "Perception", system: { identifier: "per", fullIdentifier: "per", rank: 5, mod: 10, cs: true, rt: false } } },
        { item: { id: "s-spl", name: "Spellcraft", system: { identifier: "spl", fullIdentifier: "spl", rank: 1, mod: 5, cs: true, rt: true } } },
      ],
      famConfig,
      { per: { rank: 2 }, spl: { rank: 8 } },
    );
    const perRow = rows.find((r: { fullIdentifier: string }) => r.fullIdentifier === "per")!;
    expect(perRow.hasMasterRank).toBe(false);
    expect(perRow.masterMod).toBe(10); // Keeps familiar's own 5 ranks, never downgraded to master's 2!
    const splRow = rows.find((r: { fullIdentifier: string }) => r.fullIdentifier === "spl")!;
    expect(splRow.hasMasterRank).toBe(true);
    expect(splRow.masterMod).toBe(12); // 5 - 1 + 8 = 12

    // Alt Inventory template fixes
    const invHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-inventory.hbs"), "utf8");
    expect(invHbs).toContain("item.system.weight.converted.total");
    expect(invHbs).toContain("(and item.showIdentified item.uses.resource)");
    expect(invHbs).toContain("item.price.label");
    expect(invHbs).not.toContain("item.hasResource");

    // Alt Skills unified pinning & Summary masterMod
    const skillsHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-skills.hbs"), "utf8");
    expect(skillsHbs).not.toContain('data-action="toggleAltConfig"');
    expect(skillsHbs).toContain('data-action="playToggleSkillPin"');

    const detailsHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-details.hbs"), "utf8");
    expect(detailsHbs).toContain("skill.hasMasterRank");
    expect(detailsHbs).toContain('data-action="rollMasterSkill"');
    expect(detailsHbs).toContain("skill.masterMod");

    // Alt Spellbook scope fix & Spell Points UI
    const spellHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-spellbook.hbs"), "utf8");
    expect(spellHbs).not.toContain("../../unlimitedCasts");
    expect(spellHbs).toContain("../unlimitedCasts");
    expect(spellHbs).toContain("spellPoints.enabled");

    // Progressive-disclosure zero-clutter checks
    const buffsHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-buffs.hbs"), "utf8");
    expect(buffsHbs).not.toContain("activeBuffCount");
    expect(buffsHbs).toContain("{{#if pf1Next.isGM}}");

    const altSheetHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/alt-sheet.hbs"), "utf8");
    expect(altSheetHbs).not.toContain("PF1AS.InfoMissingClass");

    const attacksHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-attacks.hbs"), "utf8");
    expect(attacksHbs).not.toContain("legacyWeaponsHiddenCount");

    const headerHbs = fs.readFileSync(path.join(ROOT, "public/templates/actors/alt/parts/actor-header.hbs"), "utf8");
    expect(headerHbs).toContain("{{#if (and isCharacter @root.editable)}}");
  });

  it("W17.13: expanded check-design-idioms.mjs scans npc-compact-next, strikes-next, roll-options-dock, chat/*-next* with per-surface accuracy and catches dead NPC actions", () => {
    const report = runDesignIdiomChecks(ROOT);
    expect(report.violations).toEqual([]);
    expect(report.counts.hbsFiles).toBeGreaterThanOrEqual(38);

    // Negative test: an uncalled helper in another file MUST NOT satisfy a dead data-action in npc-compact-next.hbs
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pf1n-w17-surface-"));
    try {
      fs.mkdirSync(path.join(tmpRoot, "public/templates/actors"), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, "module/ux-next/sheets"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "public/templates/actors/npc-compact-next.hbs"),
        '<button data-action="roll-npc-init">Init</button>',
      );
      fs.writeFileSync(
        path.join(tmpRoot, "module/ux-next/sheets/npc-compact-sheet.ts"),
        'export const deadHelper = { "roll-npc-init": () => {} };',
      );
      fs.writeFileSync(
        path.join(tmpRoot, "module/ux-next/foundry-bindings.ts"),
        "export class NPCCompactSheetPF { static DEFAULT_OPTIONS = { actions: {} }; }",
      );
      const neg = runDesignIdiomChecks(tmpRoot);
      const deadActionHits = neg.violations.filter((v) => v.rule === "dead-data-action" && v.file.endsWith("npc-compact-next.hbs"));
      expect(deadActionHits).toHaveLength(1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("W16.8: foundry-bindings threads parent: cardLockCtx on nested locks and re-reads appliedButtons inside withCardLock", async () => {
    const src = fs.readFileSync(path.join(ROOT, "module/ux-next/foundry-bindings.ts"), "utf8");
    // Verify parent: cardLockCtx is threaded on all 3 nested lock acquisitions (undo, applyAllHitsNext, single-row)
    const parentThreads = src.match(/parent:\s*cardLockCtx\s*\?\?\s*null/g) ?? [];
    expect(parentThreads.length).toBeGreaterThanOrEqual(3);
    // Verify single-row re-reads live appliedButtons inside lock instead of writing stale outer existingPublicApplied
    expect(src).toContain("const livePublicApplied = (msgObj.flags?.[\"pf1-next\"]?.appliedButtons ?? {}) as Record<string, boolean>;");

    // Runtime verification: nested withCardLock -> withOrderedLocks({ actorKeys, parent: ctx }) succeeds cleanly without deadlock
    const trace: string[] = [];
    await withCardLock("msg-w16-8", async (ctx) => {
      trace.push("card-enter");
      await withOrderedLocks({ actorKeys: ["actor:a1", "actor:a2"], parent: ctx }, async () => {
        trace.push("actors-enter");
      });
      trace.push("card-exit");
    });
    expect(trace).toEqual(["card-enter", "actors-enter", "card-exit"]);
  });
});
