import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  createPartySequenceRng,
  type PartyMonitorContext,
  type PartyMonitorMemberInput,
  type SecretGroupRollKey,
  type SecretGroupRollResult,
} from "../../module/ux-next/apps/party-monitor";
import type {
  EncounterBalanceReport,
  EncounterMonsterProfile,
} from "../../module/combat-next/encounter-tuner";
// @ts-expect-error Wave-1 .mjs module intentionally has no sibling .d.mts file yet.
import * as partyMonitorLiveRaw from "../../module/applications/ux-next/alt-party-monitor-app.mjs";

interface PartyMonitorLiveController {
  readonly isRegistered: boolean;
  open: () => unknown;
  close: () => void;
  toggle: () => unknown;
  refresh: () => void;
  getApp: () => unknown;
  getEdgeTab: () => MockElement | null;
  handleSceneControlButtons: (buttons: unknown) => boolean;
  teardown: () => void;
}

interface AltPartyMonitorAppInstance {
  readonly rendered: boolean;
  readonly activeTab: "party" | "tuner";
  readonly lastGroupRoll: SecretGroupRollResult | null;
  render: (options?: { force?: boolean }, _options?: Record<string, unknown>) => Promise<AltPartyMonitorAppInstance>;
  close: () => Promise<AltPartyMonitorAppInstance>;
  _prepareContext: () => Promise<PartyMonitorContext>;
  dispatchAction: (name: string, event?: Record<string, unknown>, target?: Record<string, unknown>) => Promise<void>;
  switchTab: (tab: "party" | "tuner") => Promise<void>;
  applyTweakById: (tweakId: string) => Promise<EncounterBalanceReport | null>;
  invalidateEncounterCache: () => void;
}

interface PartyMonitorLiveModule {
  AltPartyMonitorAppPF: {
    new (options?: { runtime?: unknown }): AltPartyMonitorAppInstance;
    DEFAULT_OPTIONS: { classes: string[] };
  };
  attachPartyMonitorSceneControl: (buttons: unknown, options?: { runtime?: unknown; onClick?: () => void }) => boolean;
  buildBlindGroupRollChatPayload: (result: SecretGroupRollResult, runtime?: unknown) => Record<string, unknown> | null;
  collectPartyMembers: (runtime?: unknown) => PartyMonitorMemberInput[];
  collectSceneEncounter: (runtime?: unknown) => { encounterName: string | null; monsters: EncounterMonsterProfile[] };
  collectSceneEncounterMonsters: (runtime?: unknown) => EncounterMonsterProfile[];
  executeSecretGroupRoll: (
    rollKey: SecretGroupRollKey,
    options?: { runtime?: unknown; dc?: number | null; rng?: unknown },
  ) => Promise<SecretGroupRollResult | null>;
  isCurrentUserGm: (runtime?: unknown) => boolean;
  openPartyMonitor: (options?: { runtime?: unknown; freshInstance?: boolean }) => AltPartyMonitorAppInstance | null;
  registerPartyMonitorUI: (runtime?: unknown) => PartyMonitorLiveController;
}

const {
  AltPartyMonitorAppPF,
  attachPartyMonitorSceneControl,
  buildBlindGroupRollChatPayload,
  collectPartyMembers,
  collectSceneEncounter,
  collectSceneEncounterMonsters,
  executeSecretGroupRoll,
  isCurrentUserGm,
  openPartyMonitor,
  registerPartyMonitorUI,
} = partyMonitorLiveRaw as PartyMonitorLiveModule;

interface MockElement {
  id: string;
  type: string;
  className: string;
  textContent: string;
  attrs: Record<string, string>;
  listeners: Record<string, Array<(...args: unknown[]) => void>>;
  classes: Set<string>;
  removed: boolean;
  classList: {
    toggle: (cls: string, force?: boolean) => boolean;
    contains: (cls: string) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | undefined;
  addEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
  removeEventListener: (event: string, fn: (...args: unknown[]) => void) => void;
  click: () => void;
  remove: () => void;
}

function createMockDom() {
  const byId = new Map<string, MockElement>();
  const docListeners = new Map<string, Array<(event: { key?: string }) => void>>();
  const appended: MockElement[] = [];

  const createElement = (tag: string): MockElement => {
    void tag;
    const el: MockElement = {
      id: "",
      type: "",
      className: "",
      textContent: "",
      attrs: {},
      listeners: {},
      classes: new Set<string>(),
      removed: false,
      classList: {
        toggle(cls: string, force?: boolean) {
          const next = force === undefined ? !el.classes.has(cls) : Boolean(force);
          if (next) el.classes.add(cls);
          else el.classes.delete(cls);
          return next;
        },
        contains(cls: string) {
          return el.classes.has(cls);
        },
      },
      setAttribute(name: string, value: string) {
        el.attrs[name] = value;
      },
      getAttribute(name: string) {
        return el.attrs[name];
      },
      addEventListener(event: string, fn: (...args: unknown[]) => void) {
        const list = el.listeners[event] ?? [];
        list.push(fn);
        el.listeners[event] = list;
      },
      removeEventListener(event: string, fn: (...args: unknown[]) => void) {
        const list = el.listeners[event] ?? [];
        el.listeners[event] = list.filter((entry) => entry !== fn);
      },
      click() {
        for (const fn of el.listeners.click ?? []) fn({});
      },
      remove() {
        el.removed = true;
        if (el.id) byId.delete(el.id);
      },
    };
    return el;
  };

  return {
    appended,
    byId,
    document: {
      createElement,
      getElementById: (id: string) => byId.get(id) ?? null,
      body: {
        append(...els: MockElement[]) {
          for (const el of els) {
            appended.push(el);
            if (el.id) byId.set(el.id, el);
          }
        },
        appendChild(el: MockElement) {
          appended.push(el);
          if (el.id) byId.set(el.id, el);
          return el;
        },
      },
      addEventListener(event: string, fn: (event: { key?: string }) => void) {
        const list = docListeners.get(event) ?? [];
        list.push(fn);
        docListeners.set(event, list);
      },
      removeEventListener(event: string, fn: (event: { key?: string }) => void) {
        const list = docListeners.get(event) ?? [];
        docListeners.set(event, list.filter((entry) => entry !== fn));
      },
    },
    dispatchKey(key: string) {
      for (const fn of docListeners.get("keydown") ?? []) fn({ key });
    },
    listenerCount(event: string) {
      return (docListeners.get(event) ?? []).length;
    },
  };
}

function createMockRuntime(isGM: boolean) {
  const dom = createMockDom();
  const chatCreates: Array<Record<string, unknown>> = [];
  const hookOffs: Array<{ name: string; ref: unknown }> = [];
  const hookMap = new Map<string, number>();
  let nextHookId = 1;
  const openSheetSpy = vi.fn();

  const pcValeros = {
    id: "pc-valeros",
    name: "Valeros",
    type: "character",
    img: "tokens/valeros.png",
    hasPlayerOwner: true,
    statuses: new Set(["shaken"]),
    effects: [],
    items: [{ name: "Longsword", type: "weapon", system: { attackBonus: 10 } }],
    sheet: { render: openSheetSpy },
    system: {
      details: { level: { value: 5 } },
      attributes: {
        hp: { value: 42, max: 52, temp: 5 },
        ac: { normal: { total: 21 }, touch: { total: 12 }, flatFooted: { total: 19 } },
        savingThrows: { fort: { total: 7 }, ref: { total: 4 }, will: { total: 2 } },
        bab: { total: 5 },
        init: { total: 2 },
        conditions: { blinded: false, fatigued: true },
      },
      abilities: { str: { mod: 4 }, dex: { mod: 2 } },
      skills: { per: { mod: 8 }, sen: { mod: 3 }, ste: { mod: -1 } },
    },
  };

  const pcSeoni = {
    id: "pc-seoni",
    name: "Seoni",
    type: "character",
    img: "tokens/seoni.png",
    hasPlayerOwner: true,
    statuses: new Set<string>(),
    effects: [],
    items: [{ name: "Evasion", type: "feat" }],
    sheet: { render: vi.fn() },
    system: {
      details: { level: { value: 5 } },
      attributes: {
        hp: { value: 28, max: 32, temp: 0 },
        ac: { normal: { total: 16 }, touch: { total: 14 }, flatFooted: { total: 14 } },
        savingThrows: { fort: { total: 3 }, ref: { total: 5 }, will: { total: 6 } },
        bab: { total: 2 },
        init: { total: 6 },
        spells: {
          spellbooks: {
            primary: {
              inUse: true,
              ability: "cha",
              cl: { total: 5 },
              spells: { spell1: { max: 5 }, spell2: { max: 4 } },
            },
          },
        },
      },
      abilities: { str: { mod: -1 }, dex: { mod: 2 }, cha: { mod: 5 } },
      skills: { per: { mod: 6 }, sen: { mod: 5 }, ste: { mod: 2 } },
    },
  };

  const unownedNpc = {
    id: "npc-goblin",
    name: "Goblin Raider",
    type: "npc",
    hasPlayerOwner: false,
    items: [],
    system: {
      details: { cr: { total: 1 } },
      attributes: {
        hp: { value: 14, max: 14 },
        ac: { normal: { total: 16 }, touch: { total: 13 }, flatFooted: { total: 13 } },
        savingThrows: { fort: { total: 3 }, ref: { total: 4 }, will: { total: -1 } },
        bab: { total: 1 },
        init: { total: 6 },
      },
      abilities: { str: { mod: 0 }, dex: { mod: 3 } },
      traits: { sr: { total: 0 }, dr: [], eres: [] },
    },
  };

  const deadNpc = {
    ...unownedNpc,
    id: "npc-dead",
    name: "Dead Goblin",
    system: {
      ...unownedNpc.system,
      attributes: { ...unownedNpc.system.attributes, hp: { value: 0, max: 14 } },
    },
  };

  const tokens = [
    { id: "tok-gob-1", name: "Goblin 1", disposition: -1, actor: unownedNpc },
    { id: "tok-gob-2", name: "Goblin 2", disposition: -1, actor: unownedNpc },
    { id: "tok-dead", name: "Dead Goblin", disposition: -1, actor: deadNpc },
    { id: "tok-defeated", name: "Downed Goblin", disposition: -1, actor: unownedNpc, combatant: { defeated: true } },
    { id: "tok-ally", name: "Friendly Valeros", disposition: 1, actor: pcValeros },
    { id: "tok-neutral", name: "Bystander", disposition: 0, actor: unownedNpc },
  ];

  const runtime = {
    CONST: {
      DICE_ROLL_MODES: { BLIND: "blindroll", PUBLIC: "publicroll" },
      TOKEN_DISPOSITIONS: { HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 },
      DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
    },
    game: {
      ready: true,
      user: { id: isGM ? "gm-1" : "player-1", isGM },
      users: [
        { id: "gm-1", isGM: true },
        { id: "player-1", isGM: false },
      ],
      actors: {
        values: () => [pcValeros, pcSeoni, unownedNpc],
        get: (id: string) => [pcValeros, pcSeoni, unownedNpc].find((a) => a.id === id) ?? null,
      },
    },
    canvas: {
      scene: {
        name: "Thistletop Courtyard",
        tokens,
      },
    },
    ChatMessage: {
      getWhisperRecipients: (target: string) => (target === "GM" ? [{ id: "gm-1" }] : []),
      create: async (data: Record<string, unknown>) => {
        chatCreates.push(data);
        return data;
      },
    },
    ui: {
      notifications: {
        info: vi.fn(),
        warn: vi.fn(),
      },
    },
    Hooks: {
      on: (name: string) => {
        const id = nextHookId++;
        hookMap.set(`${name}:${id}`, id);
        return id;
      },
      off: (name: string, ref: unknown) => {
        hookOffs.push({ name, ref });
      },
    },
    document: dom.document,
  };

  return { runtime, dom, chatCreates, hookOffs, openSheetSpy, pcValeros, unownedNpc };
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? clean.split("").map((c) => `${c}${c}`).join("")
    : clean.slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

describe("AltPartyMonitorAppPF — Live Foundry GM Party Monitor", () => {
  it("blocks non-GM players from opening, rendering, reading data, invoking actions, rolling, or mounting UI", async () => {
    const { runtime, dom, chatCreates, openSheetSpy } = createMockRuntime(false);

    expect(isCurrentUserGm(runtime)).toBe(false);
    expect(openPartyMonitor({ runtime, freshInstance: true })).toBeNull();
    expect(collectPartyMembers(runtime)).toEqual([]);
    expect(collectSceneEncounterMonsters(runtime)).toEqual([]);

    const app = new AltPartyMonitorAppPF({ runtime });
    await app.render({ force: true });
    expect(app.rendered).toBe(false);

    const ctx = await app._prepareContext();
    expect(ctx.authorized).toBe(false);
    expect(ctx.rows).toEqual([]);
    expect(ctx.secretRollButtons).toEqual([]);
    expect(ctx.encounterTuner).toBeNull();

    await app.dispatchAction("switch-party-tab", {}, { dataset: { tab: "tuner" } });
    expect(app.activeTab).toBe("party");
    await app.dispatchAction("secret-group-roll", {}, { dataset: { rollKey: "perception" } });
    expect(app.lastGroupRoll).toBeNull();
    await app.dispatchAction("open-party-actor", {}, { dataset: { actorId: "pc-valeros" } });
    expect(openSheetSpy).not.toHaveBeenCalled();

    const rollResult = await executeSecretGroupRoll("will", { runtime });
    expect(rollResult).toBeNull();
    expect(chatCreates).toHaveLength(0);

    const reg = registerPartyMonitorUI(runtime);
    expect(reg.isRegistered).toBe(false);
    expect(reg.getEdgeTab()).toBeNull();
    expect(dom.appended).toHaveLength(0);

    const buttons = { tokens: { tools: {} as Record<string, unknown> } };
    expect(reg.handleSceneControlButtons(buttons)).toBe(false);
    expect(Object.keys(buttons.tokens.tools)).toHaveLength(0);
  });

  it("collects live PC actors and groups active hostile scene NPCs for Encounter Balance Tuner", async () => {
    const { runtime, unownedNpc } = createMockRuntime(true);

    const members = collectPartyMembers(runtime);
    expect(members.map((m) => m.name)).toEqual(["Seoni", "Valeros"]);
    const valeros = members.find((m) => m.id === "pc-valeros")!;
    expect(valeros.hp).toEqual({ current: 42, max: 52, temp: 5 });
    expect(valeros.conditions).toContain("shaken");
    expect(valeros.conditions).toContain("fatigued");

    const seoni = members.find((m) => m.id === "pc-seoni")!;
    expect(seoni.primarySpellDc).toBe(17);
    expect(seoni.evasion).toBe(true);

    const encounter = collectSceneEncounter(runtime);
    expect(encounter.encounterName).toBe("Thistletop Courtyard");
    expect(encounter.monsters).toHaveLength(1);
    expect(encounter.monsters[0]?.name).toBe("Goblin Raider");
    expect(encounter.monsters[0]?.count).toBe(2);

    const app = new AltPartyMonitorAppPF({ runtime });
    await app.switchTab("tuner");
    const ctx = await app._prepareContext();
    expect(ctx.authorized).toBe(true);
    expect(ctx.isTunerTab).toBe(true);
    expect(ctx.hasEncounterTuner).toBe(true);
    expect(ctx.encounterTuner?.encounterName).toBe("Thistletop Courtyard");
    expect(ctx.encounterTuner?.monsterSummary).toContain("2× Goblin Raider");
    expect(ctx.encounterTuner?.original_book_verified).toBe(false);

    // Applying a tweak re-simulates non-destructively without mutating live NPC actors
    const origAc = unownedNpc.system.attributes.ac.normal.total;
    const tweakId = ctx.encounterTuner?.tweakSuggestions[0]?.id;
    if (tweakId) {
      const updated = await app.applyTweakById(tweakId);
      expect(updated).not.toBeNull();
      expect(runtime.ui.notifications.info).toHaveBeenCalled();
    }
    expect(unownedNpc.system.attributes.ac.normal.total).toBe(origAc);
  });

  it("enforces GM-only blind roll mode and whisper recipients with zero public leaks", async () => {
    const { runtime, chatCreates } = createMockRuntime(true);
    const rng = createPartySequenceRng([1, 20]);

    const result = await executeSecretGroupRoll("will", {
      runtime,
      dc: 15,
      rng,
    });
    expect(result).not.toBeNull();
    expect(result?.gmOnly).toBe(true);
    expect(result?.blind).toBe(true);
    expect(result?.whisperTo).toBe("gm");
    expect(result?.visibleToPlayers).toBe(false);
    // Alphabetical order: Seoni (nat 1 -> auto fail), Valeros (nat 20 -> auto pass)
    expect(result?.entries[0]?.autoResult).toBe("nat1-fail");
    expect(result?.entries[1]?.autoResult).toBe("nat20-pass");

    expect(chatCreates).toHaveLength(1);
    const msg = chatCreates[0]!;
    expect(msg.blind).toBe(true);
    expect(msg.rollMode).toBe("blindroll");
    expect(msg.whisper).toEqual(["gm-1"]);
    expect((msg.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.visibleToPlayers).toBe(false);
    expect(String(msg.content)).toContain('data-gm-only="true"');

    // Empty getWhisperRecipients falls back to GM user id — never emits public empty whisper
    const emptyWhisperRuntime = {
      ...runtime,
      ChatMessage: {
        getWhisperRecipients: () => [],
        create: runtime.ChatMessage.create,
      },
    };
    const fallbackPayload = buildBlindGroupRollChatPayload(result!, emptyWhisperRuntime);
    expect(fallbackPayload?.whisper).toEqual(["gm-1"]);

    // No GM recipient ID at all -> returns null rather than leaking publicly
    const noGmIdRuntime = {
      ...runtime,
      game: { ...runtime.game, user: { isGM: true }, users: [] },
      ChatMessage: { getWhisperRecipients: () => [] },
    };
    expect(buildBlindGroupRollChatPayload(result!, noGmIdRuntime)).toBeNull();
  });

  it("mounts collapsed GM edge tab, toggles on click, collapses on Escape, adds scene tool, and tears down cleanly", () => {
    const { runtime, dom, hookOffs } = createMockRuntime(true);
    const reg = registerPartyMonitorUI(runtime);

    expect(reg.isRegistered).toBe(true);
    const tab = reg.getEdgeTab();
    expect(tab).not.toBeNull();
    expect(tab?.getAttribute("aria-expanded")).toBe("false");
    expect(tab?.getAttribute("data-gm-only")).toBe("true");

    tab?.click();
    expect(tab?.getAttribute("aria-expanded")).toBe("true");

    dom.dispatchKey("Escape");
    expect(tab?.getAttribute("aria-expanded")).toBe("false");

    const buttons = { tokens: { tools: {} as Record<string, { name?: string }> } };
    expect(reg.handleSceneControlButtons(buttons)).toBe(true);
    expect(buttons.tokens.tools.partyMonitor?.name).toBe("partyMonitor");

    reg.teardown();
    expect(tab?.removed).toBe(true);
    expect(dom.listenerCount("keydown")).toBe(0);
    expect(hookOffs.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps party-monitor.css free of raw color literals, local token dialects, and 999px pills", () => {
    const cssPath = resolve(process.cwd(), "css/next/party-monitor.css");
    const css = readFileSync(cssPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(css.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(css.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(css.match(/--pm-/g) ?? []).toEqual([]);
    expect(css.match(/999px/gi) ?? []).toEqual([]);
    expect(css).toContain("--pf1-pm-anchor-left");
    expect(css).toContain("--pf1-pm-anchor-bottom");
    expect(css).not.toContain("writing-mode: vertical-rl");
    expect(hexToHsl("#2c606d").h).toBeGreaterThan(68);
  });

  it("anchors the GM party button at bottom-left next to Foundry #players / FPS counter and re-syncs on renderPlayers", () => {
    const { runtime, dom } = createMockRuntime(true);
    let playersActiveRect = { left: 16, right: 216, top: 712, bottom: 784, width: 200, height: 72 };
    let hotbarRect: { left: number; right: number; top: number; bottom: number; width: number; height: number } | null = {
      left: 440,
      right: 840,
      top: 724,
      bottom: 784,
      width: 400,
      height: 60,
    };
    const styleProps: Record<string, string> = {};
    const renderPlayersListeners: Array<() => void> = [];
    const origGetById = dom.document.getElementById;
    const origHooksOn = runtime.Hooks.on;
    const origCreateElement = dom.document.createElement;

    dom.document.createElement = (tag: string) => {
      const el = origCreateElement(tag) as MockElement & { style?: { setProperty: (k: string, v: string) => void } };
      el.style = {
        setProperty(k: string, v: string) {
          styleProps[k] = v;
        },
      };
      return el;
    };
    dom.document.getElementById = (id: string) => {
      if (id === "players-active") {
        return { getBoundingClientRect: () => playersActiveRect } as unknown as MockElement;
      }
      if (id === "hotbar" && hotbarRect) {
        return { getBoundingClientRect: () => hotbarRect } as unknown as MockElement;
      }
      return origGetById(id);
    };
    (runtime as Record<string, unknown>).innerWidth = 1280;
    (runtime as Record<string, unknown>).innerHeight = 800;
    runtime.Hooks.on = (name: string, fn?: (...args: unknown[]) => void) => {
      if (name === "renderPlayers" && typeof fn === "function") renderPlayersListeners.push(fn);
      return origHooksOn(name);
    };

    const reg = registerPartyMonitorUI(runtime);
    expect(styleProps["--pf1-pm-anchor-left"]).toBe("224px");
    expect(styleProps["--pf1-pm-anchor-bottom"]).toBe("16px");

    // Re-syncs when Foundry re-renders #players (e.g. scaled UI or player count change)
    playersActiveRect = { left: 20, right: 260, top: 690, bottom: 780, width: 240, height: 90 };
    for (const fn of renderPlayersListeners) fn();
    expect(styleProps["--pf1-pm-anchor-left"]).toBe("268px");
    expect(styleProps["--pf1-pm-anchor-bottom"]).toBe("20px");

    // Narrow viewport guard: stacks above #players-active when #hotbar would overlap horizontally
    hotbarRect = { left: 260, right: 660, top: 720, bottom: 780, width: 400, height: 60 };
    for (const fn of renderPlayersListeners) fn();
    expect(styleProps["--pf1-pm-anchor-left"]).toBe("20px");
    expect(styleProps["--pf1-pm-anchor-bottom"]).toBe("118px");

    const outerClasses = AltPartyMonitorAppPF.DEFAULT_OPTIONS.classes;
    expect(outerClasses).toContain("is-shell-managed");
    expect((AltPartyMonitorAppPF.DEFAULT_OPTIONS as { position?: { height?: unknown } }).position?.height).toBe("auto");
    reg.teardown();
  });

  it("ignores empty FormulaField action attackBonus strings instead of collapsing to 0", () => {
    const { runtime, unownedNpc } = createMockRuntime(true);
    // Simulate real PF1e weapon/attack Action model with empty FormulaField string
    unownedNpc.items = [
      {
        name: "Dogslicer",
        type: "weapon",
        system: {
          attackBonus: "",
          actions: [{ attackBonus: "" }],
        },
      },
    ] as never[];
    unownedNpc.system.attributes.bab.total = 4;
    unownedNpc.system.abilities.dex.mod = 3;

    const monsters = collectSceneEncounterMonsters(runtime);
    expect(monsters).toHaveLength(1);
    expect(monsters[0]?.attackBonus).toBe(7);

    // Numeric delta on action adds onto BAB + ability mod instead of replacing with delta
    unownedNpc.items = [
      {
        name: "Masterwork Dogslicer",
        type: "weapon",
        system: {
          actions: [{ attackBonus: "+1" }],
        },
      },
    ] as never[];
    const mwMonsters = collectSceneEncounterMonsters(runtime);
    expect(mwMonsters[0]?.attackBonus).toBe(8);
  });

  it("supports init-time registration before game.user resolves for both GM and player", () => {
    const makeDeferredRuntime = () => {
      const dom = createMockDom();
      const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
      const hookOffs: Array<{ name: string; fn: unknown }> = [];
      const rt = {
        CONST: {
          DICE_ROLL_MODES: { BLIND: "blindroll" },
          TOKEN_DISPOSITIONS: { HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 },
          DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 },
        },
        game: {
          ready: false,
          user: null as null | { id: string; isGM: boolean },
          users: [],
          actors: [],
        },
        canvas: { scene: { name: "Deferred", tokens: [] } },
        document: dom.document,
        Hooks: {
          on(name: string, fn: (...args: unknown[]) => void) {
            const list = handlers.get(name) ?? [];
            list.push(fn);
            handlers.set(name, list);
            return fn;
          },
          off(name: string, fn: unknown) {
            hookOffs.push({ name, fn });
            const list = handlers.get(name) ?? [];
            handlers.set(name, list.filter((entry) => entry !== fn));
          },
        },
      };
      const fire = (name: string, ...args: unknown[]) => {
        for (const fn of [...(handlers.get(name) ?? [])]) fn(...args);
      };
      return { rt, dom, handlers, hookOffs, fire };
    };

    // Case A: init -> player resolves before getSceneControlButtons & ready
    const playerEnv = makeDeferredRuntime();
    const playerReg = registerPartyMonitorUI(playerEnv.rt);
    playerEnv.rt.game.user = { id: "p-1", isGM: false };
    const playerButtons = { tokens: { tools: {} as Record<string, unknown> } };
    playerEnv.fire("getSceneControlButtons", playerButtons);
    expect(Object.keys(playerButtons.tokens.tools)).toHaveLength(0);
    playerEnv.rt.game.ready = true;
    playerEnv.fire("ready");
    expect(playerReg.isRegistered).toBe(false);
    expect(playerReg.getEdgeTab()).toBeNull();
    expect(playerEnv.dom.appended).toHaveLength(0);
    expect(playerEnv.dom.listenerCount("keydown")).toBe(0);
    expect(playerEnv.hookOffs.length).toBeGreaterThanOrEqual(2);

    // Case B: init -> GM resolves before getSceneControlButtons & ready
    const gmEnv = makeDeferredRuntime();
    const gmReg = registerPartyMonitorUI(gmEnv.rt);
    gmEnv.rt.game.user = { id: "gm-1", isGM: true };
    const gmButtons = { tokens: { tools: {} as Record<string, { onChange?: () => void; onClick?: () => void }> } };
    gmEnv.fire("getSceneControlButtons", gmButtons);
    expect(gmButtons.tokens.tools.partyMonitor?.onChange).toBeTypeOf("function");
    expect(gmButtons.tokens.tools.partyMonitor?.onClick).toBeUndefined();
    gmEnv.rt.game.ready = true;
    gmEnv.fire("ready");
    expect(gmReg.isRegistered).toBe(true);
    expect(gmReg.getEdgeTab()?.getAttribute("aria-expanded")).toBe("false");
    expect(gmEnv.dom.listenerCount("keydown")).toBe(1);
    gmReg.teardown();

    // Legacy array shape attaches onClick only (no double-toggle)
    const legacyButtons = [{ name: "token", tools: [] as Array<{ name?: string; onChange?: () => void; onClick?: () => void }> }];
    expect(attachPartyMonitorSceneControl(legacyButtons, { runtime: gmEnv.rt, onClick: () => {} })).toBe(true);
    expect(legacyButtons[0]?.tools[0]?.onClick).toBeTypeOf("function");
    expect(legacyButtons[0]?.tools[0]?.onChange).toBeUndefined();
  });

  it("unifies singleton instance, omits inner/themed classes on outer window, and invalidates cached encounter report on refresh", async () => {
    const { runtime, unownedNpc } = createMockRuntime(true);

    // Outer ApplicationV2 window must NOT carry inner scope class or .themed boundary
    const outerClasses = AltPartyMonitorAppPF.DEFAULT_OPTIONS.classes;
    expect(outerClasses).not.toContain("pf1-next-party-monitor");
    expect(outerClasses).not.toContain("themed");
    expect(outerClasses).toContain("pf1-next-party-monitor-window");

    // openPartyMonitor() and registerPartyMonitorUI().open() share one singleton
    const reg = registerPartyMonitorUI(runtime);
    const viaLauncher = openPartyMonitor({ runtime });
    const viaEdge = reg.open();
    expect(viaLauncher).not.toBeNull();
    expect(viaEdge).toBe(viaLauncher);

    const app = viaEdge as AltPartyMonitorAppInstance;
    await app.switchTab("tuner");
    const firstCtx = await app._prepareContext();
    expect(firstCtx.encounterTuner?.monsterSummary).toContain("2× Goblin Raider");

    // Mutate live scene (add a 3rd hostile goblin) and trigger live refresh
    runtime.canvas.scene.tokens.push({ id: "tok-gob-3", name: "Goblin 3", disposition: -1, actor: unownedNpc });
    reg.refresh();
    const refreshedCtx = await app._prepareContext();
    expect(refreshedCtx.encounterTuner?.monsterSummary).toContain("3× Goblin Raider");

    reg.teardown();
    expect(reg.getApp()).toBeNull();
  });
});
