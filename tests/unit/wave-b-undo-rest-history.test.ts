import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearLockStateForTests } from "../../module/ux-next/actor-lock";
import {
  RESOURCE_HISTORY_FLAG_SCOPE,
  buildHistoryViewModel,
  createEmptyHistoryState,
  minimizeHistoryEntry,
  planUndoHistoryEntry,
  recordResourceChange,
} from "../../module/ux-next/history/resource-history-engine";
import {
  AltResourceHistoryAppPF,
  openResourceHistory,
  readActorResourceHistory,
  recordActorResourceChange,
  undoResourceHistoryEntry,
  undoTurnTick,
  // @ts-expect-error .mjs module without companion .d.mts
} from "../../module/applications/ux-next/alt-resource-history-app.mjs";
import {
  buildTurnStartStripContext,
  type TurnStartTickUndoSnapshot,
} from "../../module/ux-next/apps/turn-start-strip";

function setByDotPath(obj: Record<string, unknown>, pathStr: string, value: unknown): void {
  const parts = pathStr.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object") {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1]!;
  if (value && typeof value === "object" && "__forcedReplacement" in (value as Record<string, unknown>)) {
    cur[last] = structuredClone((value as { value: unknown }).value);
  } else {
    cur[last] = structuredClone(value);
  }
}

interface MockItem {
  id: string;
  _id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  update: ReturnType<typeof vi.fn>;
}

function createMockRestActor(options: {
  id?: string;
  uuid?: string;
  name?: string;
  type?: string;
  isOwner?: boolean;
  hasPlayerOwner?: boolean;
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  nonlethal?: number;
  strDamage?: number;
  conDamage?: number;
  wisDrain?: number;
  spell1Slots?: number;
  spell2Slots?: number;
  magicMissilePrep?: number;
  smiteUses?: number;
  kiUses?: number;
  bombUses?: number;
  subsystemsHub?: Record<string, unknown> | null;
} = {}) {
  const id = options.id ?? "pc-rest-1";
  const uuid = options.uuid ?? `Actor.${id}`;

  const makeItem = (itemData: Omit<MockItem, "_id" | "update">): MockItem => {
    const item: MockItem = {
      ...itemData,
      _id: itemData.id,
      update: vi.fn(async (patch: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(patch)) {
          setByDotPath(item as unknown as Record<string, unknown>, k, v);
        }
      }),
    };
    return item;
  };

  const spellItem = makeItem({
    id: "spell-mm",
    name: "Magic Missile",
    type: "spell",
    system: {
      spellbook: "primary",
      level: 1,
      preparation: { value: options.magicMissilePrep ?? 1, max: 2 },
    },
  });

  const smiteItem = makeItem({
    id: "feat-smite",
    name: "Smite Evil",
    type: "feat",
    system: { uses: { value: options.smiteUses ?? 1, max: 3, per: "day" } },
  });

  const kiItem = makeItem({
    id: "feat-ki",
    name: "Ki Pool",
    type: "feat",
    system: { uses: { value: options.kiUses ?? 2, max: 6, per: "day" } },
  });

  const bombItem = makeItem({
    id: "feat-bomb",
    name: "Alchemist Bomb",
    type: "feat",
    system: { uses: { value: options.bombUses ?? 3, max: 7, per: "day" } },
  });

  const itemsList = [spellItem, smiteItem, kiItem, bombItem] as MockItem[] & {
    get: (itemId: string) => MockItem | undefined;
  };
  itemsList.get = (itemId: string) => itemsList.find((i) => i.id === itemId);

  const actor: any = {
    id,
    uuid,
    name: options.name ?? "Seelah",
    type: options.type ?? "character",
    isOwner: options.isOwner ?? true,
    hasPlayerOwner: options.hasPlayerOwner ?? (options.type !== "npc"),
    system: {
      attributes: {
        hd: { total: 6 },
        hp: {
          value: options.hp ?? 22,
          max: options.maxHp ?? 54,
          temp: options.tempHp ?? 5,
          nonlethal: options.nonlethal ?? 18,
        },
        spells: {
          spellbooks: {
            primary: {
              spells: {
                spell1: { value: options.spell1Slots ?? 1, max: 4 },
                spell2: { value: options.spell2Slots ?? 0, max: 2 },
              },
            },
          },
        },
      },
      abilities: {
        str: { value: 18, damage: options.strDamage ?? 2, drain: 0 },
        dex: { value: 12, damage: 0, drain: 0 },
        con: { value: 14, damage: options.conDamage ?? 3, drain: 0 },
        int: { value: 10, damage: 0, drain: 0 },
        wis: { value: 12, damage: 0, drain: options.wisDrain ?? 1 },
        cha: { value: 16, damage: 0, drain: 0 },
      },
    },
    flags: {
      "pf1-next": {
        ...(options.subsystemsHub !== undefined
          ? { subsystemsHub: structuredClone(options.subsystemsHub) }
          : {
              subsystemsHub: {
                occult: {
                  kineticist: { burn: 3, maxBurn: 7 },
                  medium: { influence: 4, spirit: "champion" },
                },
              },
            }),
      },
    },
    items: itemsList,
    getFlag(scope: string, key: string) {
      return actor.flags?.[scope]?.[key];
    },
    setFlag: vi.fn(async (scope: string, key: string, value: unknown) => {
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = structuredClone(value);
    }),
    update: vi.fn(async (data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        setByDotPath(actor, k, v);
      }
    }),
    updateEmbeddedDocuments: vi.fn(async (_docType: string, updates: Array<Record<string, unknown>>) => {
      for (const patch of updates) {
        const target = itemsList.get(String(patch._id ?? ""));
        if (!target) continue;
        for (const [k, v] of Object.entries(patch)) {
          if (k === "_id") continue;
          setByDotPath(target as unknown as Record<string, unknown>, k, v);
        }
      }
    }),
    performRest: vi.fn(async (restOpts: Record<string, unknown>) => {
      const hours = Number(restOpts.hours ?? 8);
      if (hours >= 8) {
        if (restOpts.restoreHealth !== false) {
          actor.system.attributes.hp.value = Math.min(
            actor.system.attributes.hp.max,
            actor.system.attributes.hp.value + 6,
          );
          actor.system.attributes.hp.temp = 0;
          actor.system.attributes.hp.nonlethal = 0;
          actor.system.abilities.str.damage = Math.max(0, actor.system.abilities.str.damage - 1);
          actor.system.abilities.con.damage = Math.max(0, actor.system.abilities.con.damage - 1);
        }
        if (restOpts.restoreDailyUses) {
          actor.system.attributes.spells.spellbooks.primary.spells.spell1.value = 4;
          actor.system.attributes.spells.spellbooks.primary.spells.spell2.value = 2;
          spellItem.system.preparation = { value: 2, max: 2 };
          smiteItem.system.uses = { value: 3, max: 3, per: "day" };
          kiItem.system.uses = { value: 6, max: 6, per: "day" };
          bombItem.system.uses = { value: 7, max: 7, per: "day" };
          if (actor.flags["pf1-next"]?.subsystemsHub?.occult) {
            actor.flags["pf1-next"].subsystemsHub.occult.kineticist.burn = 0;
            actor.flags["pf1-next"].subsystemsHub.occult.medium.influence = 0;
          }
        }
      }
    }),
  };

  return { actor, spellItem, smiteItem, kiItem, bombItem };
}

function createHistoryRuntime(options: { isGM?: boolean } = {}) {
  const notifications = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  return {
    game: {
      user: { id: options.isGM ? "gm-1" : "player-1", name: options.isGM ? "GM" : "Player", isGM: Boolean(options.isGM) },
      world: { id: "wave-b-test-world" },
      combat: { round: 2, turn: 1 },
    },
    ui: { notifications },
  };
}

describe("Wave B — Smart Rest Undo Snapshot & Summary Chat Card", () => {
  const savedKeys = ["foundry", "game", "ChatMessage", "_loc"];
  const origGlobals: Record<string, unknown> = {};
  let ActorRestMod: any;

  beforeEach(async () => {
    for (const k of savedKeys) {
      origGlobals[k] = (globalThis as Record<string, unknown>)[k];
    }

    class MockDocumentSheetV2 {
      document: any;
      constructor(opts: any = {}) {
        this.document = opts.document ?? opts;
      }
    }
    const HandlebarsApplicationMixin = (base: any) => class extends base {};

    (globalThis as any)._loc = (k: string) => k;
    (globalThis as any).foundry = {
      applications: { api: { DocumentSheetV2: MockDocumentSheetV2, HandlebarsApplicationMixin } },
    };
    (globalThis as any).game = {
      user: { id: "player-1", isGM: false },
      users: [
        { id: "gm-1", isGM: true },
        { id: "player-1", isGM: false },
      ],
      time: { worldTime: 1000 },
    };
    (globalThis as any).ChatMessage = {
      create: vi.fn(async (data: any) => data),
      getSpeaker: vi.fn(({ actor }: any) => ({ actor: actor?.id, alias: actor?.name })),
      getWhisperRecipients: vi.fn((role: string) => (role === "GM" ? [{ id: "gm-1" }] : [])),
    };

    // @ts-expect-error .mjs module without companion .d.mts
    ActorRestMod = await import("../../module/applications/actor/actor-rest.mjs");
  });

  afterEach(() => {
    for (const k of savedKeys) {
      if (origGlobals[k] === undefined) {
        delete (globalThis as Record<string, unknown>)[k];
      } else {
        (globalThis as Record<string, unknown>)[k] = origGlobals[k];
      }
    }
  });

  it("captures exact pre-rest snapshot and losslessly reverts HP, nonlethal, ability damage, spell slots, item uses, and Subsystems Hub Burn/Influence", async () => {
    const { actor, spellItem, smiteItem, kiItem, bombItem } = createMockRestActor();
    const snapshot = ActorRestMod.captureSmartRestUndoSnapshot(actor);

    // Contract shape verification & JSON serializability
    const roundTripped = JSON.parse(JSON.stringify(snapshot));
    expect(roundTripped).toMatchObject({
      actorUuid: "Actor.pc-rest-1",
      undone: false,
      hp: { value: 22, temp: 5, nonlethal: 18 },
      abilities: {
        str: { damage: 2, drain: 0 },
        dex: { damage: 0, drain: 0 },
        con: { damage: 3, drain: 0 },
        int: { damage: 0, drain: 0 },
        wis: { damage: 0, drain: 1 },
        cha: { damage: 0, drain: 0 },
      },
      spellbooks: {
        primary: {
          spell1: { value: 1, prepared: { "spell-mm": 1 } },
          spell2: { value: 0, prepared: {} },
        },
      },
      itemUses: {
        "feat-smite": 1,
        "feat-ki": 2,
        "feat-bomb": 3,
      },
      subsystemsHub: {
        occult: {
          kineticist: { burn: 3, maxBurn: 7 },
          medium: { influence: 4, spirit: "champion" },
        },
      },
    });
    expect(typeof roundTripped.appliedAt).toBe("number");

    // Mutate actor via a full 8-hour rest
    await actor.performRest({ hours: 8, restoreHealth: true, restoreDailyUses: true });
    expect(actor.system.attributes.hp.value).toBe(28);
    expect(actor.system.attributes.hp.nonlethal).toBe(0);
    expect(actor.system.abilities.str.damage).toBe(1);
    expect(actor.system.attributes.spells.spellbooks.primary.spells.spell1.value).toBe(4);
    expect((spellItem.system.preparation as any).value).toBe(2);
    expect((smiteItem.system.uses as any).value).toBe(3);
    expect((kiItem.system.uses as any).value).toBe(6);
    expect((bombItem.system.uses as any).value).toBe(7);
    expect(actor.flags["pf1-next"].subsystemsHub.occult.kineticist.burn).toBe(0);
    expect(actor.flags["pf1-next"].subsystemsHub.occult.medium.influence).toBe(0);

    // Lossless revert from serialized snapshot
    const revertRes = await ActorRestMod.revertSmartRestUndoSnapshot(actor, roundTripped);
    expect(revertRes.ok).toBe(true);
    expect(revertRes.snapshot.undone).toBe(true);
    expect(actor.system.attributes.hp).toMatchObject({ value: 22, temp: 5, nonlethal: 18 });
    expect(actor.system.abilities.str.damage).toBe(2);
    expect(actor.system.abilities.con.damage).toBe(3);
    expect(actor.system.abilities.wis.drain).toBe(1);
    expect(actor.system.attributes.spells.spellbooks.primary.spells.spell1.value).toBe(1);
    expect(actor.system.attributes.spells.spellbooks.primary.spells.spell2.value).toBe(0);
    expect((spellItem.system.preparation as any).value).toBe(1);
    expect((smiteItem.system.uses as any).value).toBe(1);
    expect((kiItem.system.uses as any).value).toBe(2);
    expect((bombItem.system.uses as any).value).toBe(3);
    expect(actor.flags["pf1-next"].subsystemsHub.occult.kineticist.burn).toBe(3);
    expect(actor.flags["pf1-next"].subsystemsHub.occult.medium.influence).toBe(4);

    // Double-undo protection
    const secondRevert = await ActorRestMod.revertSmartRestUndoSnapshot(actor, revertRes.snapshot);
    expect(secondRevert.ok).toBe(false);
    expect(secondRevert.reason).toBe("already-undone");
  });

  it("posts a Smart Rest summary ChatMessage with compact icon-only undo on full rest and short rest, whispering GM for NPCs", async () => {
    const { actor: pc } = createMockRestActor({ id: "pc-2", name: "Valeros", type: "character" });
    const dialog = new ActorRestMod.ActorRestDialog({ document: pc });

    // Full rest (8h)
    await ActorRestMod.ActorRestDialog._rest.call(dialog, {}, {}, {
      object: { hours: 8, restoreHealth: true, restoreDailyUses: true },
    });

    expect((globalThis as any).ChatMessage.create).toHaveBeenCalledTimes(1);
    const pcMsg = (globalThis as any).ChatMessage.create.mock.calls[0][0];
    expect(pcMsg.whisper).toBeUndefined();
    expect(pcMsg.flags["pf1-next"].smartRestUndoSnapshot.hp).toEqual({ value: 22, temp: 5, nonlethal: 18 });
    expect(pcMsg.flags["pf1-next"].smartRestUndoSnapshot.undone).toBe(false);
    expect(pcMsg.content).toContain('class="pf1-next-card__btn pf1-next-card__undo-btn"');
    expect(pcMsg.content).toContain('data-action="undoSmartRest"');
    expect(pcMsg.content).toContain('aria-label="Undo rest"');
    expect(pcMsg.content).toContain('data-tooltip="Undo rest"');
    expect(pcMsg.content).toContain('<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>');
    expect(pcMsg.content).not.toContain("style=");
    expect(pcMsg.content).not.toMatch(/\btitle=/);

    // Short rest (2h) captures pre-rest nonlethal BEFORE short rest heals it
    const { actor: shortPc } = createMockRestActor({ id: "pc-short", name: "Merisiel", nonlethal: 18 });
    const shortDialog = new ActorRestMod.ActorRestDialog({ document: shortPc });
    await ActorRestMod.ActorRestDialog._rest.call(shortDialog, {}, {}, {
      object: { hours: 2, restoreHealth: true, restoreDailyUses: false },
    });
    const shortMsg = (globalThis as any).ChatMessage.create.mock.calls[1][0];
    expect(shortMsg.flags["pf1-next"].smartRestUndoSnapshot.hp.nonlethal).toBe(18);
    expect(shortPc.system.attributes.hp.nonlethal).toBe(6); // healed 2h * 6 HD = 12 nonlethal
    await ActorRestMod.revertSmartRestUndoSnapshot(shortPc, shortMsg.flags["pf1-next"].smartRestUndoSnapshot);
    expect(shortPc.system.attributes.hp.nonlethal).toBe(18);

    // NPC rest card whispers strictly to GM (zero player leak!)
    (globalThis as any).game.user = { id: "gm-1", isGM: true };
    const { actor: npc } = createMockRestActor({
      id: "npc-boss",
      name: "Secret Lich",
      type: "npc",
      isOwner: true,
      hasPlayerOwner: false,
    });
    const npcDialog = new ActorRestMod.ActorRestDialog({ document: npc });
    await ActorRestMod.ActorRestDialog._rest.call(npcDialog, {}, {}, {
      object: { hours: 8, restoreHealth: true, restoreDailyUses: true },
    });
    const npcMsg = (globalThis as any).ChatMessage.create.mock.calls[2][0];
    expect(npcMsg.whisper).toEqual(["gm-1"]);
  });
});

describe("Wave B — Resource History Drawer Per-Row Icon-Only Undo", () => {
  beforeEach(() => {
    clearLockStateForTests();
  });

  it("supports reversible metadata fields, refunds spell slots / Ki / Smite / Bomb / HP deltas, and blocks double-undo", async () => {
    const runtime = createHistoryRuntime({ isGM: false });
    const { actor, smiteItem, kiItem, bombItem } = createMockRestActor({
      id: "pc-rh",
      hp: 26,
      spell1Slots: 2,
      smiteUses: 2,
      kiUses: 4,
      bombUses: 5,
    });

    // Record 4 distinct undoable actions (testing both explicit changes and shorthand metadata)
    await recordActorResourceChange(
      actor,
      {
        id: "ev-spell",
        label: "Cast Magic Missile",
        undoable: true,
        undoKind: "spell-slot",
        spellbookKey: "primary",
        spellLevel: "1",
        delta: -1,
        previousValue: 3,
      },
      { runtime },
    );
    await recordActorResourceChange(
      actor,
      {
        id: "ev-ki",
        label: "Spend Ki Point",
        undoable: true,
        undoKind: "pool",
        itemId: "feat-ki",
        delta: -1,
        previousValue: 5,
      },
      { runtime },
    );
    await recordActorResourceChange(
      actor,
      {
        id: "ev-smite",
        label: "Smite Evil",
        undoable: true,
        undoKind: "item-use",
        itemId: "feat-smite",
        delta: -1,
        previousValue: 3,
      },
      { runtime },
    );
    await recordActorResourceChange(
      actor,
      {
        id: "ev-bomb",
        label: "Throw Alchemist Bomb",
        undoable: true,
        undoKind: "item-use",
        itemId: "feat-bomb",
        delta: -1,
        previousValue: 6,
      },
      { runtime },
    );
    await recordActorResourceChange(
      actor,
      {
        id: "ev-hp",
        label: "Orc Greataxe Hit",
        undoable: true,
        undoKind: "hp",
        delta: -14,
        previousValue: 40,
      },
      { runtime },
    );

    const beforeHistory = readActorResourceHistory(actor, { runtime });
    const beforeVm = buildHistoryViewModel(beforeHistory.state, {
      authorized: true,
      isNpc: false,
      actorName: actor.name,
    });
    expect(beforeVm.undoEntries.every((row) => row.canUndo)).toBe(true);

    // Open drawer and spy on render to verify re-render after per-row undo
    const app = openResourceHistory(actor, { runtime, freshInstance: true }) as InstanceType<typeof AltResourceHistoryAppPF>;
    const renderSpy = vi.spyOn(app, "render");

    // 1. Refund spell slot via per-row undo
    const spellUndo = await undoResourceHistoryEntry(actor, "ev-spell", { runtime });
    expect(spellUndo.ok).toBe(true);
    expect(actor.system.attributes.spells.spellbooks.primary.spells.spell1.value).toBe(3);
    expect(renderSpy).toHaveBeenCalled();

    // Double-undo blocked cleanly (slot stays 3, not 4!)
    const spellDoubleUndo = await undoResourceHistoryEntry(actor, "ev-spell", { runtime });
    expect(spellDoubleUndo.ok).toBe(false);
    expect(spellDoubleUndo.reason).toBe("already-undone");
    expect(actor.system.attributes.spells.spellbooks.primary.spells.spell1.value).toBe(3);

    // 2. Refund Ki, Smite, Bomb, and HP independently
    expect((await undoResourceHistoryEntry(actor, "ev-ki", { runtime })).ok).toBe(true);
    expect((kiItem.system.uses as any).value).toBe(5);

    expect((await undoResourceHistoryEntry(actor, "ev-smite", { runtime })).ok).toBe(true);
    expect((smiteItem.system.uses as any).value).toBe(3);

    expect((await undoResourceHistoryEntry(actor, "ev-bomb", { runtime })).ok).toBe(true);
    expect((bombItem.system.uses as any).value).toBe(6);

    expect((await undoResourceHistoryEntry(actor, "ev-hp", { runtime })).ok).toBe(true);
    expect(actor.system.attributes.hp.value).toBe(40);

    // Verify undone flags and non-undoable refund audit entries in view model
    const afterHistory = readActorResourceHistory(actor, { runtime });
    const afterVm = buildHistoryViewModel(afterHistory.state, {
      authorized: true,
      isNpc: false,
      actorName: actor.name,
    });

    const spellRow = afterVm.undoEntries.find((r) => r.id === "ev-spell");
    expect(spellRow?.undone).toBe(true);
    expect(spellRow?.canUndo).toBe(false);

    const refundRows = afterVm.undoEntries.filter((r) => r.source === "undo-refund");
    expect(refundRows.length).toBe(5);
    expect(refundRows.every((r) => r.canUndo === false)).toBe(true);
    expect(refundRows.some((r) => r.label.includes("Cast Magic Missile"))).toBe(true);

    // Pure planner rejects trying to undo a refund audit entry
    const refundAuditId = refundRows[0]!.id;
    const refundUndoPlan = planUndoHistoryEntry(afterHistory.state, refundAuditId, {});
    expect(refundUndoPlan.ok).toBe(false);
    expect(refundUndoPlan.reason).toBe("not-undoable");
  });

  it("handles dispatchAction('undo-resource-entry') cleanly on AltResourceHistoryAppPF and verifies template markup", async () => {
    const runtime = createHistoryRuntime({ isGM: false });
    const { actor, kiItem } = createMockRestActor({ id: "pc-dispatch", kiUses: 3 });

    await recordActorResourceChange(
      actor,
      {
        id: "ev-dispatch-ki",
        label: "Flurry Ki Spend",
        undoable: true,
        undoKind: "item-use",
        itemId: "feat-ki",
        delta: -1,
        previousValue: 4,
      },
      { runtime },
    );

    const app = new AltResourceHistoryAppPF(actor, { runtime });
    const res = await app.dispatchAction("undo-resource-entry", {}, { dataset: { entryId: "ev-dispatch-ki" } });
    expect(res.ok).toBe(true);
    expect((kiItem.system.uses as any).value).toBe(4);

    // Verify resource-history.hbs contains exact icon-only per-row Undo button contract
    const hbs = fs.readFileSync(
      path.join(process.cwd(), "public/templates/ux-next/resource-history.hbs"),
      "utf8",
    );
    expect(hbs).toContain('data-action="undo-resource-entry"');
    expect(hbs).toContain('data-entry-id="{{entry.id}}"');
    expect(hbs).toContain('aria-label="Undo {{entry.label}}"');
    expect(hbs).toContain('data-tooltip="Undo {{entry.label}}"');
    expect(hbs).toContain('<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>');
    expect(hbs).not.toContain("style=");
    expect(hbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/);

    // Verify backwards-compatible minimizeHistoryEntry preserves optional metadata
    const min = minimizeHistoryEntry({
      id: "meta-1",
      label: "Smite",
      actorUuid: "Actor.pc-1",
      undoable: true,
      undone: false,
      undoKind: "item-use",
      itemId: "feat-smite",
      delta: -1,
      previousValue: 3,
    });
    expect(min).toMatchObject({
      undoable: true,
      undone: false,
      undoKind: "item-use",
      itemId: "feat-smite",
      delta: -1,
      previousValue: 3,
    });
  });

  it("blocks non-GM clients from invoking per-row undo on NPC actors", async () => {
    const playerRuntime = createHistoryRuntime({ isGM: false });
    const gmRuntime = createHistoryRuntime({ isGM: true });
    const { actor: npc } = createMockRestActor({
      id: "npc-rh",
      type: "npc",
      isOwner: false,
      hasPlayerOwner: false,
      hp: 20,
    });

    await recordActorResourceChange(
      npc,
      {
        id: "npc-hit",
        label: "Fireball",
        undoable: true,
        undoKind: "hp",
        delta: -15,
        previousValue: 35,
      },
      { runtime: gmRuntime },
    );

    const denied = await undoResourceHistoryEntry(npc, "npc-hit", { runtime: playerRuntime });
    expect(denied.ok).toBe(false);
    expect(denied.denied).toBe(true);
    expect(npc.system.attributes.hp.value).toBe(20);
  });
});

describe("Wave B — Turn-Start Strip Compact Undo Icon", () => {
  it("hides undo icon when idle and shows it ONLY when an automatic turn tick fired on this turn", () => {
    const idleCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 40,
      maxHp: 40,
    });
    expect(idleCtx.shouldDisplay).toBe(false);
    expect(idleCtx.hasTurnTickUndo).toBe(false);
    expect(idleCtx.turnTickUndo).toBeNull();

    const tickSnap: TurnStartTickUndoSnapshot = {
      actorUuid: "Actor.pc-1",
      label: "Fast Healing +5",
      round: 3,
      turn: 1,
      undone: false,
      hpBefore: { value: 30, temp: 0, nonlethal: 0 },
    };

    // Shown via direct `lastTurnTickUndo` even when no manual prompts remain
    const activeTickCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 35,
      maxHp: 40,
      currentRound: 3,
      currentTurn: 1,
      lastTurnTickUndo: tickSnap,
    });
    expect(activeTickCtx.shouldDisplay).toBe(true);
    expect(activeTickCtx.hasTurnTickUndo).toBe(true);
    expect(activeTickCtx.turnTickUndo?.actorUuid).toBe("Actor.pc-1");

    // Shown via `actor.flags["pf1-next"].lastTurnTickUndo`
    const flagTickCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 35,
      maxHp: 40,
      flags: { "pf1-next": { lastTurnTickUndo: tickSnap } },
    });
    expect(flagTickCtx.shouldDisplay).toBe(true);
    expect(flagTickCtx.hasTurnTickUndo).toBe(true);

    // Shown via `_pf1NextLastTurnTickUndo`
    const transientTickCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 35,
      maxHp: 40,
      _pf1NextLastTurnTickUndo: tickSnap,
    });
    expect(transientTickCtx.shouldDisplay).toBe(true);
    expect(transientTickCtx.hasTurnTickUndo).toBe(true);

    // Hidden once undone
    const undoneTickCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 30,
      maxHp: 40,
      lastTurnTickUndo: { ...tickSnap, undone: true },
    });
    expect(undoneTickCtx.shouldDisplay).toBe(false);
    expect(undoneTickCtx.hasTurnTickUndo).toBe(false);

    // Hidden on stale round
    const staleTickCtx = buildTurnStartStripContext({
      id: "pc-1",
      name: "Valeros",
      isOwner: true,
      hasPlayerOwner: true,
      hp: 35,
      maxHp: 40,
      currentRound: 4,
      currentTurn: 1,
      lastTurnTickUndo: tickSnap,
    });
    expect(staleTickCtx.shouldDisplay).toBe(false);
    expect(staleTickCtx.hasTurnTickUndo).toBe(false);

    // NPC privacy gate: non-GM player NEVER sees NPC turn-tick undo
    const npcHiddenFromPlayer = buildTurnStartStripContext(
      {
        id: "npc-1",
        name: "Troll",
        isOwner: false,
        hasPlayerOwner: false,
        hp: 65,
        maxHp: 70,
        lastTurnTickUndo: { ...tickSnap, actorUuid: "Actor.npc-1" },
      },
      { isGM: false },
    );
    expect(npcHiddenFromPlayer.shouldDisplay).toBe(false);
    expect(npcHiddenFromPlayer.hasTurnTickUndo).toBe(false);

    // GM DOES see NPC turn-tick undo
    const npcVisibleToGm = buildTurnStartStripContext(
      {
        id: "npc-1",
        name: "Troll",
        isOwner: false,
        hasPlayerOwner: false,
        hp: 65,
        maxHp: 70,
        lastTurnTickUndo: { ...tickSnap, actorUuid: "Actor.npc-1" },
      },
      { isGM: true },
    );
    expect(npcVisibleToGm.shouldDisplay).toBe(true);
    expect(npcVisibleToGm.hasTurnTickUndo).toBe(true);
  });

  it("reverts turn-start tick snapshot via undoTurnTick and verifies turn-start-strip.hbs markup", async () => {
    const runtime = createHistoryRuntime({ isGM: true });
    const { actor, kiItem } = createMockRestActor({ id: "pc-tick", hp: 25, tempHp: 0, nonlethal: 0, kiUses: 4 });
    actor.flags[RESOURCE_HISTORY_FLAG_SCOPE].lastTurnTickUndo = {
      actorUuid: actor.uuid,
      label: "Bleed -5",
      round: 2,
      turn: 0,
      undone: false,
      hpBefore: { value: 30, temp: 2, nonlethal: 0 },
      itemUsesBefore: { "feat-ki": 5 },
    };

    const res = await undoTurnTick(actor, null, { runtime });
    expect(res.ok).toBe(true);
    expect(actor.system.attributes.hp).toMatchObject({ value: 30, temp: 2, nonlethal: 0 });
    expect((kiItem.system.uses as any).value).toBe(5);
    expect(actor.flags[RESOURCE_HISTORY_FLAG_SCOPE].lastTurnTickUndo.undone).toBe(true);

    // Double-undo blocked
    const second = await undoTurnTick(actor, null, { runtime });
    expect(second.ok).toBe(false);
    expect(second.reason).toBe("already-undone");

    // Verify turn-start-strip.hbs markup & zero idle clutter guard
    const hbs = fs.readFileSync(
      path.join(process.cwd(), "public/templates/ux-next/turn-start-strip.hbs"),
      "utf8",
    );
    expect(hbs).toContain("{{#if hasTurnTickUndo}}");
    expect(hbs).toContain('data-action="undoTurnTick"');
    expect(hbs).toContain('aria-label="Undo turn tick"');
    expect(hbs).toContain('data-tooltip="Undo last turn tick"');
    expect(hbs).toContain('<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>');
    expect(hbs).not.toContain("style=");
    expect(hbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/);
  });
});
