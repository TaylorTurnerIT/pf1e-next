import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();

async function importFreshMjs(relPath: string): Promise<Record<string, any>> {
  const full = path.resolve(ROOT, relPath);
  const url = `${pathToFileURL(full).href}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return (await import(url)) as Record<string, any>;
}

const OWNERSHIP = { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 } as const;

function makeActor(opts: {
  id: string;
  name?: string;
  owners?: string[];
  limited?: string[];
  currency?: Record<string, number>;
  altCurrency?: Record<string, number>;
  pack?: string | null;
  items?: any[];
}) {
  const itemMap = new Map<string, any>();
  const actor: any = {
    id: opts.id,
    uuid: `Actor.${opts.id}`,
    name: opts.name ?? opts.id,
    documentName: "Actor",
    pack: opts.pack ?? null,
    inCompendium: Boolean(opts.pack),
    system: {
      currency: { pp: 0, gp: 0, sp: 0, cp: 0, ...(opts.currency ?? {}) },
      altCurrency: { pp: 0, gp: 0, sp: 0, cp: 0, ...(opts.altCurrency ?? {}) },
    },
    items: {
      get: (id: string) => itemMap.get(id),
      _map: itemMap,
      [Symbol.iterator]: () => itemMap.values(),
    },
    testUserPermission(user: any, level: number) {
      if (!user) return false;
      if (user.isGM) return true;
      if (opts.owners?.includes(user.id)) return level <= OWNERSHIP.OWNER;
      if (opts.limited?.includes(user.id)) return level <= OWNERSHIP.LIMITED;
      return false;
    },
  };
  for (const raw of opts.items ?? []) {
    const item = {
      documentName: "Item",
      pack: null,
      inCompendium: false,
      isPhysical: true,
      parent: actor,
      actor,
      uuid: `${actor.uuid}.Item.${raw.id}`,
      system: { quantity: 1, ...(raw.system ?? {}) },
      delete: vi.fn(async () => true),
      update: vi.fn(async () => ({})),
      addCharges: vi.fn(async () => ({})),
      charges: raw.charges ?? raw.system?.uses?.value ?? 0,
      ...raw,
    };
    item.parent = raw.parent === undefined ? actor : raw.parent;
    item.actor = raw.actor === undefined ? item.parent : raw.actor;
    if (!raw.skipInsert) itemMap.set(item.id, item);
  }
  return actor;
}

describe("socket.mjs channel, auth, and validation hardening", () => {
  const savedKeys = ["Hooks", "game", "CONST", "fromUuid", "Item", "pf1"] as const;
  const savedGlobals: Record<string, unknown> = {};

  let registeredChannel: string | null = null;
  let registeredHandler: ((msg: unknown, senderId: string) => Promise<boolean>) | null = null;
  let socketMod: Record<string, any>;
  let transferSpy: ReturnType<typeof vi.fn>;
  let createDocsSpy: ReturnType<typeof vi.fn>;
  let getImportDataSpy: ReturnType<typeof vi.fn>;
  let refreshActorsSpy: ReturnType<typeof vi.fn>;
  let uuidRegistry: Map<string, any>;
  let usersMap: Map<string, any>;

  const gmUser = {
    id: "gm-1",
    isGM: true,
    hasPermission: (p: string): boolean => p === "SETTINGS_MODIFY",
  };
  const ownerUser = {
    id: "player-a",
    isGM: false,
    hasPermission: (_p: string): boolean => false,
  };
  const attackerUser = {
    id: "player-b",
    isGM: false,
    hasPermission: (_p: string): boolean => false,
  };

  beforeEach(async () => {
    for (const k of savedKeys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];
    registeredChannel = null;
    registeredHandler = null;
    uuidRegistry = new Map();
    usersMap = new Map<string, any>([
      [gmUser.id, gmUser],
      [ownerUser.id, ownerUser],
      [attackerUser.id, attackerUser],
    ]);

    transferSpy = vi.fn(async () => ({}));
    createDocsSpy = vi.fn(async (updates: any[]) => updates.map((u, idx) => ({ id: `new-${idx}`, ...u })));
    getImportDataSpy = vi.fn(async (item: any) => [{ _id: item.id, name: item.name, type: item.type ?? "loot" }]);
    refreshActorsSpy = vi.fn();

    (globalThis as any).CONST = {
      DOCUMENT_OWNERSHIP_LEVELS: OWNERSHIP,
      USER_PERMISSIONS: { SETTINGS_MODIFY: "SETTINGS_MODIFY" },
    };
    (globalThis as any).Hooks = {
      once: (name: string, cb: () => void) => {
        if (name === "init") cb();
      },
    };
    (globalThis as any).game = {
      system: { id: "pf1-next" },
      user: gmUser,
      users: {
        activeGM: { id: gmUser.id, isSelf: true },
        get: (id: string) => usersMap.get(id),
      },
      socket: {
        on: (channel: string, handler: (msg: unknown, senderId: string) => Promise<boolean>) => {
          registeredChannel = channel;
          registeredHandler = handler;
        },
        emit: vi.fn(),
      },
    };
    (globalThis as any).fromUuid = async (uuid: string) => uuidRegistry.get(uuid) ?? null;
    (globalThis as any).Item = {
      implementation: {
        createDocuments: createDocsSpy,
      },
    };
    (globalThis as any).pf1 = {
      config: { currency: { base: "cp", standard: "gp", rate: { pp: 10, gp: 1, sp: 0.1 } } },
      applications: {
        CurrencyTransfer: {
          order: ["pp", "gp", "sp", "cp"],
          transfer: transferSpy,
        },
      },
      utils: {
        container: { getImportData: getImportDataSpy },
        refreshActors: refreshActorsSpy,
      },
    };

    socketMod = await importFreshMjs("module/socket.mjs");
  });

  afterEach(() => {
    for (const k of savedKeys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = savedGlobals[k];
    }
    vi.restoreAllMocks();
  });

  it("binds the dynamic system.pf1-next socket channel and falls back to PF1CONST.SYSTEM_ID", () => {
    expect(registeredChannel).toBe("system.pf1-next");
    expect(typeof registeredHandler).toBe("function");
    expect(socketMod.getSocketChannel()).toBe("system.pf1-next");

    (globalThis as any).game.system = {};
    expect(socketMod.getSocketChannel()).toBe("system.pf1-next");

    (globalThis as any).game.system = { id: "custom-pf1" };
    expect(socketMod.getSocketChannel()).toBe("system.custom-pf1");
  });

  it("uses dynamic system socket channel and PF1CONST.SYSTEM_ID settings in currency-transfer, actor-sheet, and alt-sheet-mixin", () => {
    const ctSrc = fs.readFileSync(path.join(ROOT, "module/applications/currency-transfer.mjs"), "utf8");
    const sheetSrc = fs.readFileSync(path.join(ROOT, "module/applications/actor/abstract/actor-sheet.mjs"), "utf8");
    const mixinSrc = fs.readFileSync(path.join(ROOT, "module/applications/actor/alt-sheet-mixin.mjs"), "utf8");

    expect(ctSrc).not.toContain('"system.pf1"');
    expect(ctSrc).toContain("`system.${game.system?.id ?? PF1CONST.SYSTEM_ID}`");

    expect(sheetSrc).not.toContain('"system.pf1"');
    expect(sheetSrc).toContain("`system.${game.system?.id ?? PF1CONST.SYSTEM_ID}`");
    expect(sheetSrc).not.toMatch(/game\.settings\.(get|set|register|registerMenu)\("pf1"/);
    expect(sheetSrc).toContain('game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy")');
    expect(sheetSrc).toContain('game.settings.get(PF1CONST.SYSTEM_ID, "cybertech")');
    expect(sheetSrc).toContain('game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig")');
    expect(sheetSrc).toContain('game.settings.get(PF1CONST.SYSTEM_ID, "invertSectionFilterShiftBehaviour")');
    expect(sheetSrc).toContain("delete itemData.flags?.[PF1CONST.SYSTEM_ID]?.container;");
    expect(sheetSrc).toContain("delete itemData.flags?.pf1?.container;");

    expect(mixinSrc).not.toMatch(/game\?\.settings\?\.get\?\.\("pf1"/);
    expect(mixinSrc).toContain('game?.settings?.get?.(SYSTEM_ID, "showNpcDcAndAc")');
  });

  it("allows authorized owner currencyTransfer and rejects unauthorized player or spoofed payload userId", async () => {
    const source = makeActor({ id: "pc-a", owners: [ownerUser.id], currency: { gp: 100 } });
    const stash = makeActor({ id: "stash-1", owners: [ownerUser.id], limited: [attackerUser.id], currency: { gp: 10 } });
    const limitedNpc = makeActor({ id: "npc-limited", limited: [ownerUser.id], currency: { gp: 5 } });
    uuidRegistry.set(source.uuid, source);
    uuidRegistry.set(stash.uuid, stash);
    uuidRegistry.set(limitedNpc.uuid, limitedNpc);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Authorized owner transfer to owned stash succeeds
    const ok = await socketMod.runSocketFunction(
      {
        eventType: "currencyTransfer",
        data: {
          sourceActor: source.uuid,
          destActor: stash.uuid,
          sourceContainer: "",
          destContainer: "",
          sourceAlt: false,
          destAlt: false,
          amount: { gp: 25 },
        },
      },
      ownerUser.id,
    );
    expect(ok).toBe(true);
    expect(transferSpy).toHaveBeenCalledTimes(1);
    expect(transferSpy).toHaveBeenCalledWith(source, stash, { gp: 25 }, false, false, false);

    // Non-GM player with only LIMITED permission on unowned NPC MUST be rejected
    transferSpy.mockClear();
    const limitedDenied = await socketMod.runSocketFunction(
      {
        eventType: "currencyTransfer",
        data: {
          sourceActor: source.uuid,
          destActor: limitedNpc.uuid,
          amount: { gp: 10 },
        },
      },
      ownerUser.id,
    );
    expect(limitedDenied).toBe(false);
    expect(transferSpy).not.toHaveBeenCalled();

    // Unauthorized attacker with SPOOFED payload userId (gm-1 / player-a) MUST be rejected
    transferSpy.mockClear();
    const denied = await socketMod.runSocketFunction(
      {
        eventType: "currencyTransfer",
        userId: gmUser.id,
        senderId: ownerUser.id,
        data: {
          userId: gmUser.id,
          sourceActor: source.uuid,
          destActor: stash.uuid,
          amount: { gp: 50 },
        },
      },
      attackerUser.id,
    );
    expect(denied).toBe(false);
    expect(transferSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it("rejects currencyTransfer when not active primary GM, missing sender, secret dest, or self-transfer", async () => {
    const source = makeActor({ id: "pc-a", owners: [ownerUser.id], currency: { gp: 100 } });
    const secretNpc = makeActor({ id: "npc-secret", currency: { gp: 0 } });
    uuidRegistry.set(source.uuid, source);
    uuidRegistry.set(secretNpc.uuid, secretNpc);

    vi.spyOn(console, "warn").mockImplementation(() => {});

    // Non-primary GM must not execute mutations (prevents double-apply)
    (globalThis as any).game.users.activeGM = { id: "gm-other", isSelf: false };
    expect(await socketMod.runSocketFunction(
      { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: secretNpc.uuid, amount: { gp: 1 } } },
      gmUser.id,
    )).toBe(false);
    expect(transferSpy).not.toHaveBeenCalled();

    // Restore primary GM
    (globalThis as any).game.users.activeGM = { id: gmUser.id, isSelf: true };

    // Unknown senderId rejected
    expect(await socketMod.runSocketFunction(
      { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: secretNpc.uuid, amount: { gp: 1 } } },
      "ghost-user",
    )).toBe(false);

    // Secret dest without LIMITED permission rejected for non-GM
    expect(await socketMod.runSocketFunction(
      { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: secretNpc.uuid, amount: { gp: 1 } } },
      ownerUser.id,
    )).toBe(false);

    // Identical source and destination pool rejected
    expect(await socketMod.runSocketFunction(
      { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: source.uuid, amount: { gp: 1 } } },
      ownerUser.id,
    )).toBe(false);

    expect(transferSpy).not.toHaveBeenCalled();
  });

  it("rejects negative, NaN, Infinity, float, non-numeric, zero, unknown-key, over-balance, and overflow currency amounts", async () => {
    const source = makeActor({ id: "pc-a", owners: [ownerUser.id], currency: { gp: 50, sp: 10 } });
    const dest = makeActor({ id: "pc-b", owners: [ownerUser.id], currency: { gp: Number.MAX_SAFE_INTEGER - 2 } });
    uuidRegistry.set(source.uuid, source);
    uuidRegistry.set(dest.uuid, dest);

    const badAmounts: unknown[] = [
      { gp: -10 },
      { gp: Number.NaN },
      { gp: Number.POSITIVE_INFINITY },
      { gp: 1.5 },
      { gp: "10" },
      { gp: 0, sp: 0 },
      { gp: 51 }, // exceeds source balance (50)
      { gp: 5 }, // overflows dest (MAX_SAFE_INTEGER - 2 + 5)
      { gp: Number.MAX_SAFE_INTEGER + 1 },
      { platinum: 1 }, // unknown coin key
      JSON.parse('{"__proto__": 1, "gp": 1}'),
      [10],
      null,
      10,
    ];

    for (const amount of badAmounts) {
      const res = await socketMod.runSocketFunction(
        {
          eventType: "currencyTransfer",
          data: { sourceActor: source.uuid, destActor: dest.uuid, amount },
        },
        ownerUser.id,
      );
      expect(res, `amount=${String(amount)}`).toBe(false);
    }
    expect(transferSpy).not.toHaveBeenCalled();
  });

  it("enforces ownership, world-actor membership, target visibility, and quantity checks on giveItem", async () => {
    const source = makeActor({
      id: "pc-a",
      owners: [ownerUser.id],
      items: [
        { id: "dagger-1", name: "Dagger", type: "weapon", system: { quantity: 1 } },
        { id: "zero-qty", name: "Empty Vial", type: "loot", system: { quantity: 0 } },
        { id: "orphan-1", name: "Orphan", type: "loot", parent: null, actor: null, skipInsert: true },
        { id: "comp-item", name: "Compendium Sword", type: "weapon", pack: "pf1-next.weapons", inCompendium: true },
      ],
    });
    const recipient = makeActor({ id: "stash-1", owners: [ownerUser.id], limited: [attackerUser.id] });
    const secretNpc = makeActor({ id: "npc-secret" });
    const limitedNpc = makeActor({ id: "npc-limited-gift", limited: [ownerUser.id] });
    const compActor = makeActor({ id: "comp-actor", pack: "pf1-next.bestiary", owners: [ownerUser.id] });

    const dagger = source.items.get("dagger-1");
    const zeroQty = source.items.get("zero-qty");
    const compItem = source.items.get("comp-item");

    uuidRegistry.set(source.uuid, source);
    uuidRegistry.set(recipient.uuid, recipient);
    uuidRegistry.set(secretNpc.uuid, secretNpc);
    uuidRegistry.set(limitedNpc.uuid, limitedNpc);
    uuidRegistry.set(compActor.uuid, compActor);
    uuidRegistry.set(dagger.uuid, dagger);
    uuidRegistry.set(zeroQty.uuid, zeroQty);
    uuidRegistry.set(compItem.uuid, compItem);
    uuidRegistry.set("Item.orphan-99", {
      id: "orphan-99",
      uuid: "Item.orphan-99",
      documentName: "Item",
      parent: null,
      system: { quantity: 1 },
      delete: vi.fn(),
    });

    vi.spyOn(console, "warn").mockImplementation(() => {});

    // Unauthorized attacker with spoofed gm userId rejected
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", userId: gmUser.id, uuid: dagger.uuid, target: recipient.uuid },
      attackerUser.id,
    )).toBe(false);
    expect(createDocsSpy).not.toHaveBeenCalled();
    expect(dagger.delete).not.toHaveBeenCalled();

    // Non-GM targeting un-viewable secret NPC or LIMITED-only unowned NPC rejected
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: dagger.uuid, target: secretNpc.uuid },
      ownerUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: dagger.uuid, target: limitedNpc.uuid },
      ownerUser.id,
    )).toBe(false);

    // Zero quantity, orphan item, compendium item, compendium target, self target all rejected
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: zeroQty.uuid, target: recipient.uuid },
      ownerUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: "Item.orphan-99", target: recipient.uuid },
      gmUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: compItem.uuid, target: recipient.uuid },
      gmUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: dagger.uuid, target: compActor.uuid },
      gmUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: dagger.uuid, target: source.uuid },
      ownerUser.id,
    )).toBe(false);
    expect(createDocsSpy).not.toHaveBeenCalled();

    // Authorized owner transfer succeeds and deletes original after creation
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: dagger.uuid, target: recipient.uuid },
      ownerUser.id,
    )).toBe(true);
    expect(getImportDataSpy).toHaveBeenCalledWith(dagger, recipient.items);
    expect(createDocsSpy).toHaveBeenCalledTimes(1);
    expect(dagger.delete).toHaveBeenCalledTimes(1);
  });

  it("fails closed when item isPhysical is false/undefined or target actor disables inventory", async () => {
    const source = makeActor({
      id: "pc-a",
      owners: [ownerUser.id],
      currency: { gp: 50 },
      items: [
        { id: "dagger-ok", name: "Dagger", type: "weapon", isPhysical: true, system: { quantity: 1 } },
        { id: "feat-1", name: "Power Attack", type: "feat", isPhysical: false, system: { quantity: 1 } },
        { id: "undef-phys", name: "Mystery Item", type: "loot", isPhysical: undefined, system: { quantity: 1 } },
      ],
    });
    const noInvSystemCtor = { metadata: { inventory: false } };
    const noInvTarget = makeActor({ id: "no-inv", owners: [ownerUser.id] });
    Object.setPrototypeOf(noInvTarget.system, { constructor: noInvSystemCtor });
    const normalTarget = makeActor({ id: "stash-ok", owners: [ownerUser.id] });

    for (const item of [source.items.get("dagger-ok"), source.items.get("feat-1"), source.items.get("undef-phys")]) {
      uuidRegistry.set(item.uuid, item);
    }
    uuidRegistry.set(source.uuid, source);
    uuidRegistry.set(noInvTarget.uuid, noInvTarget);
    uuidRegistry.set(normalTarget.uuid, normalTarget);

    // Non-physical and undefined isPhysical rejected (fail-closed)
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: source.items.get("feat-1").uuid, target: normalTarget.uuid },
      ownerUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: source.items.get("undef-phys").uuid, target: normalTarget.uuid },
      ownerUser.id,
    )).toBe(false);

    // Non-inventory target actor rejected on both giveItem and currencyTransfer
    expect(await socketMod.runSocketFunction(
      { eventType: "giveItem", uuid: source.items.get("dagger-ok").uuid, target: noInvTarget.uuid },
      ownerUser.id,
    )).toBe(false);
    expect(await socketMod.runSocketFunction(
      {
        eventType: "currencyTransfer",
        data: { sourceActor: source.uuid, destActor: noInvTarget.uuid, amount: { gp: 10 } },
      },
      ownerUser.id,
    )).toBe(false);
    expect(createDocsSpy).not.toHaveBeenCalled();
    expect(transferSpy).not.toHaveBeenCalled();
  });

  it("serializes concurrent currencyTransfer and giveItem mutations to block double-spend and item duplication", async () => {
    const callOrder: string[] = [];
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const source = makeActor({
      id: "pc-race",
      owners: [ownerUser.id],
      currency: { gp: 100 },
      items: [
        { id: "sword-race", name: "Unique Sword", type: "weapon", isPhysical: true, system: { quantity: 1 } },
      ],
    });
    const destA = makeActor({ id: "stash-a", owners: [ownerUser.id], currency: { gp: 0 } });
    const destB = makeActor({ id: "stash-b", owners: [ownerUser.id], currency: { gp: 0 } });
    source.isOwner = true;
    destA.isOwner = true;
    destB.isOwner = true;

    for (const actor of [source, destA, destB]) {
      actor.system.toObject = () => ({
        currency: { ...actor.system.currency },
        altCurrency: { ...actor.system.altCurrency },
      });
      actor.update = vi.fn(async (patch: Record<string, any>) => {
        callOrder.push(`${actor.id}:start`);
        await delay(15);
        if (patch["system.currency"]) actor.system.currency = { ...patch["system.currency"] };
        if (patch["system.altCurrency"]) actor.system.altCurrency = { ...patch["system.altCurrency"] };
        callOrder.push(`${actor.id}:end`);
      });
      uuidRegistry.set(actor.uuid, actor);
    }

    const sword = source.items.get("sword-race");
    sword.delete = vi.fn(async () => {
      await delay(15);
      source.items._map.delete(sword.id);
      return true;
    });
    uuidRegistry.set(sword.uuid, sword);

    // Wire real CurrencyTransfer.transfer (with minimal Foundry globals)
    (globalThis as any).foundry = {
      applications: {
        api: {
          HandlebarsApplicationMixin: (Base: any) => class extends Base {},
          ApplicationV2: class {},
        },
      },
      utils: {
        deepClone: (v: any) => JSON.parse(JSON.stringify(v)),
      },
    };
    (globalThis as any).pf1.utils.currency = {
      merge: (c: Record<string, number>) => (c.pp ?? 0) * 10 + (c.gp ?? 0) + (c.sp ?? 0) * 0.1 + (c.cp ?? 0) * 0.01,
    };
    const { CurrencyTransfer } = await importFreshMjs("module/applications/currency-transfer.mjs");
    (globalThis as any).pf1.applications.CurrencyTransfer = CurrencyTransfer;

    // 1. Two concurrent 100 gp transfers from a 100 gp actor -> exactly 1 succeeds, 0 gp left, 100 gp total credited
    const [ct1, ct2] = await Promise.all([
      socketMod.runSocketFunction(
        { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: destA.uuid, amount: { gp: 100 } } },
        ownerUser.id,
      ),
      socketMod.runSocketFunction(
        { eventType: "currencyTransfer", data: { sourceActor: source.uuid, destActor: destB.uuid, amount: { gp: 100 } } },
        ownerUser.id,
      ),
    ]);
    expect([ct1, ct2].filter(Boolean)).toHaveLength(1);
    expect(source.system.currency.gp).toBe(0);
    expect(destA.system.currency.gp + destB.system.currency.gp).toBe(100);
    // Source debit must finish BEFORE destination credit starts
    expect(callOrder.indexOf("pc-race:end")).toBeLessThan(
      callOrder.indexOf(ct1 ? "stash-a:start" : "stash-b:start"),
    );

    // 2. Rollback check: if dest update throws, source balance is restored
    source.system.currency.gp = 50;
    const origDestUpdate = destA.update;
    destA.update = vi.fn(async () => {
      throw new Error("dest write failed");
    });
    await expect(CurrencyTransfer.transfer(source, destA, { gp: 20 }, false, false, false)).rejects.toThrow("dest write failed");
    expect(source.system.currency.gp).toBe(50);
    destA.update = origDestUpdate;

    // 3. Two concurrent giveItem requests for the same sword -> exactly 1 succeeds, createDocuments called once
    createDocsSpy.mockClear();
    const [gi1, gi2] = await Promise.all([
      socketMod.runSocketFunction(
        { eventType: "giveItem", uuid: sword.uuid, target: destA.uuid },
        ownerUser.id,
      ),
      socketMod.runSocketFunction(
        { eventType: "giveItem", uuid: sword.uuid, target: destB.uuid },
        ownerUser.id,
      ),
    ]);
    expect([gi1, gi2].filter(Boolean)).toHaveLength(1);
    expect(createDocsSpy).toHaveBeenCalledTimes(1);
    expect(sword.delete).toHaveBeenCalledTimes(1);
    expect(source.items.get("sword-race")).toBeUndefined();
  });

  it("refreshActorSheets guards against unknown senders and checks SETTINGS_MODIFY permission", async () => {
    expect(await socketMod.runSocketFunction({ eventType: "refreshActorSheets" }, "unknown-id")).toBe(false);
    expect(await socketMod.runSocketFunction({ eventType: "refreshActorSheets" }, ownerUser.id)).toBe(false);
    expect(refreshActorsSpy).not.toHaveBeenCalled();

    expect(await socketMod.runSocketFunction({ eventType: "refreshActorSheets" }, gmUser.id)).toBe(true);
    expect(refreshActorsSpy).toHaveBeenCalledWith({ renderOnly: true });
  });
});

describe("ActorSheetPF #onWheel data-for fix and guards", () => {
  const savedKeys = ["foundry", "game", "pf1", "document", "HTMLInputElement", "Roll", "_loc"] as const;
  const savedGlobals: Record<string, unknown> = {};

  beforeEach(() => {
    for (const k of savedKeys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];
    if (typeof (Math as any).clamp !== "function") {
      (Math as any).clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
    }
    (globalThis as any).Roll = class {
      static defaultImplementation = this;
    };
    (globalThis as any).foundry = {
      applications: {
        api: {
          HandlebarsApplicationMixin: (Base: any) => class extends Base {},
        },
        sheets: {
          ActorSheet: class {
            actor: any;
            options: any;
            isEditable = true;
            constructor(opts: any = {}) {
              this.options = opts;
              this.actor = opts.actor;
            }
          },
        },
      },
      utils: {
        mergeObject: (a: any, b: any) => ({ ...a, ...b }),
        isEmpty: (o: any) => !o || Object.keys(o).length === 0,
      },
    };
    (globalThis as any).game = { system: { id: "pf1-next" } };
    (globalThis as any).HTMLInputElement = class {};
  });

  afterEach(() => {
    for (const k of savedKeys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = savedGlobals[k];
    }
  });

  function makeWheelTarget(opts: { dataset: Record<string, string>; textContent: string; name?: string }) {
    const listeners = new Map<string, (() => void)[]>();
    return {
      dataset: opts.dataset,
      textContent: opts.textContent,
      name: opts.name ?? "",
      classList: { contains: (cls: string) => cls === "wheel-adjust" },
      getAttribute: (attr: string) => (attr === "name" ? (opts.name || null) : null),
      addEventListener: (ev: string, fn: () => void) => {
        listeners.set(ev, [...(listeners.get(ev) ?? []), fn]);
      },
      dispatchPointerLeave: async () => {
        for (const fn of listeners.get("pointerleave") ?? []) await fn();
      },
      listenerCount: (ev: string) => (listeners.get(ev) ?? []).length,
    };
  }

  it("handles data-for spans without name, disambiguates data-path keys, preserves native scroll, and blocks unowned sheets", async () => {
    const src = fs.readFileSync(path.join(ROOT, "module/applications/actor/abstract/actor-sheet.mjs"), "utf8");
    // Exercise the actual #getWheelKey + #onWheel + _onFinishWheelUpdate contract via ActorSheetPF
    expect(src).toContain("static #getWheelKey(target)");
    expect(src).toContain("if (!this.isEditable || this.actor?.isOwner === false) return;");
    expect(src).toContain("ALLOWED_WHEEL_ITEM_PATHS");

    // Use dynamic import via Vite alias resolution so `@dice/roll.mjs` resolves cleanly
    // @ts-expect-error Untyped .mjs Foundry sheet module
    const { ActorSheetPF } = await import("../../module/applications/actor/abstract/actor-sheet.mjs");
    const wand = {
      id: "wand-1",
      charges: 5,
      addCharges: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    };
    const spell = {
      id: "spell-1",
      charges: 0,
      addCharges: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    };
    const actor = {
      isOwner: true,
      system: {},
      testUserPermission: () => actor.isOwner,
      items: { get: (id: string) => (id === "wand-1" ? wand : id === "spell-1" ? spell : undefined) },
      update: vi.fn(async () => ({})),
    };
    const sheet = new ActorSheetPF({ actor });
    sheet.document = actor;
    sheet.isEditable = true;

    // 1. Direct _onFinishWheelUpdate on data-for="item.wand-1.uses"
    const usesEl = makeWheelTarget({
      dataset: { for: "item.wand-1.uses", wheelStep: "1", min: "0" },
      textContent: "4",
    });
    await sheet._onFinishWheelUpdate(usesEl);
    expect(wand.addCharges).toHaveBeenCalledWith(-1);

    // 2. data-for="item.spell-1" + data-path="system.preparation.value" and "system.preparation.max"
    const prepValEl = makeWheelTarget({
      dataset: { for: "item.spell-1", path: "system.preparation.value", wheelStep: "1", min: "0" },
      textContent: "2",
    });
    const prepMaxEl = makeWheelTarget({
      dataset: { for: "item.spell-1", path: "system.preparation.max", wheelStep: "1", min: "0" },
      textContent: "3",
    });
    await sheet._onFinishWheelUpdate(prepValEl);
    await sheet._onFinishWheelUpdate(prepMaxEl);
    expect(spell.update).toHaveBeenCalledWith({ "system.preparation.value": 2 });
    expect(spell.update).toHaveBeenCalledWith({ "system.preparation.max": 3 });

    // 3. Disallowed data-path throws
    const badPathEl = makeWheelTarget({
      dataset: { for: "item.spell-1", path: "system.hack", wheelStep: "1" },
      textContent: "9",
    });
    await expect(sheet._onFinishWheelUpdate(badPathEl)).rejects.toThrow("Unhandled!");

    // 4. Unowned sheet refuses update
    actor.isOwner = false;
    spell.update.mockClear();
    await sheet._onFinishWheelUpdate(prepValEl);
    expect(spell.update).not.toHaveBeenCalled();

    // 5. Real _onRender wheel listener registration uses passive: false and calls preventDefault() ONLY on valid Ctrl+Wheel
    const registered = new Map<string, { fn: (ev: any) => void; opts: any }>();
    const contentEl = {
      addEventListener: (ev: string, fn: (e: any) => void, opts: any) => {
        registered.set(ev, { fn, opts });
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const rootEl = {
      classList: { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() },
    };
    actor.isOwner = true;
    sheet.isEditable = true;
    Object.defineProperties(sheet, {
      isEdit: { value: true, configurable: true },
      isLocked: { value: false, configurable: true },
      isSafeEditable: { value: true, configurable: true },
    });
    sheet.element = rootEl;
    (globalThis as any)._loc = (k: string) => k;
    (globalThis as any).document = {
      createElement: () => ({
        classList: { add: vi.fn(), toggle: vi.fn(), remove: vi.fn() },
        dataset: {},
        innerHTML: "",
        type: "",
      }),
    };
    sheet.window = { content: contentEl, controls: { before: vi.fn() } };
    sheet.constructor.PARTS = {};
    // Stub _renderFrame / _onRender super calls
    const superProto = Object.getPrototypeOf(Object.getPrototypeOf(sheet));
    superProto._renderFrame = async () => ({});
    superProto._onRender = () => {};
    await sheet._renderFrame({});
    sheet._onRender({}, {});

    const wheelBinding = registered.get("wheel");
    expect(wheelBinding).toBeDefined();
    expect(wheelBinding!.opts?.passive).toBe(false);

    // 5a. Valid Ctrl+Wheel on .wheel-adjust span with data-for + data-path prevents default and updates value
    const ctrlTarget = makeWheelTarget({
      dataset: { for: "item.spell-1", path: "system.preparation.value", wheelStep: "1", min: "0" },
      textContent: "2",
    });
    const preventCtrl = vi.fn();
    wheelBinding!.fn({ ctrlKey: true, deltaY: -100, target: ctrlTarget, preventDefault: preventCtrl });
    expect(preventCtrl).toHaveBeenCalledTimes(1);
    expect(ctrlTarget.textContent).toBe(3);

    // 5b. Normal scroll (ctrlKey: false) does NOT call preventDefault or mutate value
    const preventScroll = vi.fn();
    wheelBinding!.fn({ ctrlKey: false, deltaY: -100, target: ctrlTarget, preventDefault: preventScroll });
    expect(preventScroll).not.toHaveBeenCalled();
    expect(ctrlTarget.textContent).toBe(3);

    // 5c. Unowned sheet does NOT call preventDefault or mutate value
    actor.isOwner = false;
    const preventUnowned = vi.fn();
    wheelBinding!.fn({ ctrlKey: true, deltaY: -100, target: ctrlTarget, preventDefault: preventUnowned });
    expect(preventUnowned).not.toHaveBeenCalled();
    expect(ctrlTarget.textContent).toBe(3);
  });
});

describe("AltSheetMixin skipRollDialogs parity on Unified Strikes", () => {
  const savedKeys = ["game", "ui", "pf1", "foundry", "Hooks", "CONFIG"] as const;
  const savedGlobals: Record<string, unknown> = {};

  beforeEach(() => {
    for (const k of savedKeys) savedGlobals[k] = (globalThis as Record<string, unknown>)[k];
    (globalThis as any).CONFIG = { time: { roundTime: 6 } };
    (globalThis as any).Hooks = { callAll: vi.fn() };
    (globalThis as any).ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
    (globalThis as any).foundry = {
      applications: {
        api: {
          HandlebarsApplicationMixin: (Base: any) => class extends Base {},
          ApplicationV2: class {
            static DEFAULT_OPTIONS = { actions: {} };
            render() {}
            bringToFront() {}
          },
        },
        instances: new Map(),
      },
      utils: { mergeObject: (a: any, b: any) => ({ ...a, ...b }) },
    };
  });

  afterEach(() => {
    for (const k of savedKeys) {
      if (savedGlobals[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = savedGlobals[k];
    }
    vi.restoreAllMocks();
  });

  it("uses pf1.utils.internal.getSkipDialog('skipRollDialogs', event.shiftKey) across strike attack, full, and maneuver", async () => {
    let skipRollDialogs = false;
    const settingsGet = vi.fn((ns: string, key: string) => {
      if (ns === "pf1-next" && key === "skipRollDialogs") return skipRollDialogs;
      if (ns === "pf1-next" && key === "showNpcDcAndAc") return "gm-only";
      return undefined;
    });
    const getSkipDialog = vi.fn((key: string, reverse = false) => {
      const val = Boolean(settingsGet("pf1-next", key));
      return reverse === true ? !val : val;
    });
    const chatCreate = vi.fn(async (data: any) => ({ id: "msg-1", ...data }));

    (globalThis as any).game = {
      system: { id: "pf1-next" },
      user: { id: "gm-1", isGM: true },
      settings: { get: settingsGet },
      i18n: { localize: (k: string) => k },
    };
    (globalThis as any).ChatMessage = { create: chatCreate };
    (globalThis as any).Roll = class {
      total = 15;
      formula = "1d20 + 5";
      dice = [{ results: [{ result: 10, active: true }] }];
      async evaluate() { return this; }
      async render() { return "<div>15</div>"; }
    };
    (globalThis as any).pf1 = {
      utils: { internal: { getSkipDialog } },
    };

    const { AltSheetMixin } = await importFreshMjs("module/applications/actor/alt-sheet-mixin.mjs");
    class BaseSheet {
      static DEFAULT_OPTIONS = { actions: {} };
      static PARTS = {};
      actor: any;
      constructor(actor: any) { this.actor = actor; }
      async _prepareContext() { return {}; }
    }
    const SheetCls = AltSheetMixin(BaseSheet);

    const sword = {
      id: "wpn-swd",
      name: "Longsword",
      type: "weapon",
      system: {
        equipped: true,
        proficient: true,
        subType: "martial",
        weaponSubtype: "1h",
        held: "1h",
        actions: {
          a1: {
            _id: "a1",
            name: "Strike",
            actionType: "mwak",
            damage: { parts: [{ formula: "1d8", types: ["slashing"] }] },
            ability: { attack: "str", damage: "str", critRange: 19, critMult: 2 },
          },
        },
      },
    };
    const actor = {
      id: "pc-1",
      uuid: "Actor.pc-1",
      name: "Valeros",
      type: "character",
      isOwner: true,
      flags: {},
      getFlag: () => undefined,
      items: [sword],
      itemTypes: { weapon: [sword], attack: [], class: [], feat: [], buff: [] },
      system: {
        abilities: { str: { value: 16, mod: 3 }, dex: { value: 14, mod: 2 }, con: { value: 14, mod: 2 }, int: { value: 10, mod: 0 }, wis: { value: 10, mod: 0 }, cha: { value: 10, mod: 0 } },
        attributes: { bab: { total: 4 }, hp: { value: 30, max: 30 }, cmd: { total: 19 }, cmb: { total: 7 } },
        traits: { size: "med" },
        config: { noManeuvers: false },
      },
    };
    const sheet = new SheetCls(actor);

    // 1. skipRollDialogs = false, plain click -> opens AltAttackDialogPF (does NOT direct-roll)
    skipRollDialogs = false;
    getSkipDialog.mockClear();
    chatCreate.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-strike-attack"].call(sheet, { shiftKey: false }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(getSkipDialog).toHaveBeenCalledWith("skipRollDialogs", false);
    expect(chatCreate).not.toHaveBeenCalled();

    // Close opened singleton dialog instance
    (globalThis as any).foundry.applications.instances.clear();

    // 2. skipRollDialogs = true, plain click -> bypasses dialog and checks SYSTEM_ID ("pf1-next") for showNpcDcAndAc
    skipRollDialogs = true;
    getSkipDialog.mockClear();
    settingsGet.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-strike-attack"].call(sheet, { shiftKey: false }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(getSkipDialog).toHaveBeenCalledWith("skipRollDialogs", false);
    expect(settingsGet).toHaveBeenCalledWith("pf1-next", "showNpcDcAndAc");

    // 3. skipRollDialogs = true, Shift+Click -> inverted back to opening dialog (no direct roll)
    getSkipDialog.mockClear();
    chatCreate.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-strike-full"].call(sheet, { shiftKey: true }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(getSkipDialog).toHaveBeenCalledWith("skipRollDialogs", true);
    expect(chatCreate).not.toHaveBeenCalled();
    (globalThis as any).foundry.applications.instances.clear();

    // 4. skipRollDialogs = true, plain click on maneuver handler -> bypasses dialog
    getSkipDialog.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-maneuver"].call(sheet, { shiftKey: false }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(getSkipDialog).toHaveBeenCalledWith("skipRollDialogs", false);

    // 5. skipRollDialogs = false, Shift+Click on strike-full -> bypasses dialog
    skipRollDialogs = false;
    getSkipDialog.mockClear();
    await SheetCls.DEFAULT_OPTIONS.actions["roll-strike-full"].call(sheet, { shiftKey: true }, { dataset: { strikeId: "strike:wpn-swd" } });
    expect(getSkipDialog).toHaveBeenCalledWith("skipRollDialogs", true);
  });
});
