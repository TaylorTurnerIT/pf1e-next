import { describe, expect, it, vi } from "vitest";
import { checkUndoDrift } from "../../module/ux-next/chat/apply-history";
import {
  AUTO_APPLY_FAST_PLAY_SETTING,
  AutoApplyReceiptLedger,
  SECRET_VISIBILITY_LEVEL,
  buildAutoApplyReceiptKey,
} from "../../module/ux-next/chat/auto-apply-policy";
import {
  isPrimaryActiveGm,
  registerAutoApplyBridge,
  // @ts-expect-error .mjs runtime bridge intentionally has no sibling .d.mts file yet.
} from "../../module/ux-next/chat/foundry-auto-apply-bridge.mjs";
import {
  GM_NPC_RESOURCE_HISTORY_SETTING,
  RESOURCE_HISTORY_FLAG_KEY,
  RESOURCE_HISTORY_FLAG_SCOPE,
} from "../../module/ux-next/history/resource-history-engine";
import {
  clearGmWriterStateForTests,
} from "../../module/ux-next/gm-writer";
import {
  buildCanonicalOpId,
  buildChatButtonKey,
  cacheGmAttackSnapshot,
  cacheGmSpellSnapshot,
  captureGmAttackSnapshotOnCreate,
  checkHiddenOpReceiptEligibility,
  clearGmSnapshotCache,
  encodeFoundryFlagKey,
  findPersistedGmSnapshot,
  handlePF1NextChatAction,
  readPrivateAppliedButtons,
} from "../../module/ux-next/public-privacy-serializer";

interface MockActorOptions {
  id: string;
  uuid?: string;
  name?: string;
  type?: string;
  hp?: number;
  temp?: number;
  nonlethal?: number;
  ownership?: Record<string, number>;
}

interface MockActor {
  id: string;
  uuid: string;
  name: string;
  type: string;
  ownership: Record<string, number>;
  system: {
    attributes: {
      hp: { value: number; temp: number; nonlethal: number };
    };
  };
  flags: Record<string, Record<string, unknown>>;
  applyDamageCalls: Array<{ amount: number; opts?: Record<string, unknown> }>;
  updateCalls: Array<Record<string, unknown>>;
  getFlag(scope: string, key: string): unknown;
  setFlag(scope: string, key: string, value: unknown): Promise<void>;
  applyDamage(amount: number, opts?: Record<string, unknown>): Promise<boolean>;
  update(patch: Record<string, unknown>): Promise<boolean>;
}

function setNested(obj: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i]!;
    const existing = cur[seg];
    if (!existing || typeof existing !== "object") {
      cur[seg] = {};
    }
    cur = cur[seg] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

function makeActor(opts: MockActorOptions): MockActor {
  const actor: MockActor = {
    id: opts.id,
    uuid: opts.uuid ?? `Actor.${opts.id}`,
    name: opts.name ?? opts.id,
    type: opts.type ?? "npc",
    ownership: { ...(opts.ownership ?? {}) },
    system: {
      attributes: {
        hp: {
          value: opts.hp ?? 50,
          temp: opts.temp ?? 0,
          nonlethal: opts.nonlethal ?? 0,
        },
      },
    },
    flags: {},
    applyDamageCalls: [],
    updateCalls: [],
    getFlag(scope, key) {
      return actor.flags[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = value;
      actor.updateCalls.push({ [`flags.${scope}.${key}`]: value });
    },
    async applyDamage(amount, applyOpts) {
      actor.applyDamageCalls.push({ amount, opts: applyOpts });
      const hp = actor.system.attributes.hp;
      if (amount > 0) {
        const tempAbsorbed = Math.min(hp.temp, amount);
        hp.temp -= tempAbsorbed;
        hp.value -= (amount - tempAbsorbed);
      }
      else if (amount < 0) {
        hp.value -= amount;
      }
      if (applyOpts?.appliedOpsUpdate) {
        actor.flags["pf1-next"] ??= {};
        actor.flags["pf1-next"].appliedOps = applyOpts.appliedOpsUpdate;
      }
      return true;
    },
    async update(patch) {
      actor.updateCalls.push(patch);
      for (const [k, v] of Object.entries(patch)) {
        setNested(actor as unknown as Record<string, unknown>, k, v);
      }
      return true;
    },
  };
  return actor;
}

interface MockToken {
  id: string;
  actor: MockActor;
  document: {
    id: string;
    uuid: string;
    hidden: boolean;
    disposition: number;
    parent: { id: string };
  };
}

function makeToken(
  id: string,
  actor: MockActor,
  overrides: { hidden?: boolean; disposition?: number; sceneId?: string } = {},
): MockToken {
  const sceneId = overrides.sceneId ?? "scene-1";
  return {
    id,
    actor,
    document: {
      id,
      uuid: `Scene.${sceneId}.Token.${id}`,
      hidden: overrides.hidden ?? false,
      disposition: overrides.disposition ?? -1,
      parent: { id: sceneId },
    },
  };
}

interface MockMessage {
  id: string;
  author: { id: string; isGM?: boolean; name?: string } | string;
  user?: { id: string; isGM?: boolean } | string;
  timestamp: number;
  blind?: boolean;
  whisper?: string[];
  speaker?: { actor?: string };
  flags: Record<string, Record<string, unknown>>;
  updateCalls: Array<Record<string, unknown>>;
  setFlagCalls: Array<{ scope: string; key: string; value: unknown }>;
  update(patch: Record<string, unknown>): Promise<boolean>;
  setFlag(scope: string, key: string, value: unknown): Promise<boolean>;
}

function makeStrikeMessage(opts: {
  id: string;
  authorId: string;
  authorIsGM?: boolean;
  attackerActorUuid: string;
  targetToken: MockToken;
  hitStatus?: string;
  finalHpDamage?: number;
  attackIndex?: number;
  critConfirm?: Record<string, unknown>;
  blind?: boolean;
  whisper?: string[];
  rollMode?: string | number;
  extraPf1Flags?: Record<string, unknown>;
}): MockMessage {
  const msg: MockMessage = {
    id: opts.id,
    author: { id: opts.authorId, ...(typeof opts.authorIsGM === "boolean" ? { isGM: opts.authorIsGM } : {}) },
    timestamp: 1_760_000_000_000,
    ...(opts.blind ? { blind: true } : {}),
    ...(opts.whisper ? { whisper: opts.whisper } : {}),
    flags: {
      ...(opts.rollMode !== undefined ? { core: { rollMode: opts.rollMode } } : {}),
      "pf1-next": {
        type: "strike-attack",
        gmPrivacyMode: false,
        attackerActorUuid: opts.attackerActorUuid,
        targetTokenId: opts.targetToken.id,
        targetTokenUuid: opts.targetToken.document.uuid,
        resolution: {
          actionName: "Longsword",
          targetTokenId: opts.targetToken.id,
          attacks: [
            {
              index: opts.attackIndex ?? 0,
              label: "Primary",
              hitStatus: opts.hitStatus ?? "hit",
              finalHpDamage: opts.finalHpDamage ?? 12,
              ...(opts.critConfirm ? { critConfirm: opts.critConfirm } : {}),
            },
          ],
        },
        ...(opts.extraPf1Flags ?? {}),
      },
    },
    updateCalls: [],
    setFlagCalls: [],
    async update(patch) {
      msg.updateCalls.push(patch);
      for (const [k, v] of Object.entries(patch)) {
        setNested(msg as unknown as Record<string, unknown>, k, v);
      }
      return true;
    },
    async setFlag(scope, key, value) {
      msg.setFlagCalls.push({ scope, key, value });
      msg.flags[scope] ??= {};
      msg.flags[scope][key] = value;
      return true;
    },
  };
  return msg;
}

interface HarnessOptions {
  mode?: string | undefined;
  showNpcDcAndAc?: "gm-only" | "always" | "OMIT";
  activeGM?: { id: string; isSelf: boolean } | null | "OMIT";
  currentUser?: { id: string; isGM: boolean; name?: string; isActiveGM?: boolean };
  users?: Array<{ id: string; isGM: boolean; name?: string }>;
  actors?: MockActor[];
  tokens?: MockToken[];
  scenes?: Map<string, { id: string; tokens: Map<string, unknown> }>;
  navigator?: { locks?: { request?: (name: string, opts: { mode?: "exclusive" | "shared"; ifAvailable?: boolean }, cb: (lock: unknown | null) => Promise<unknown>) => Promise<unknown> } };
  allowHiddenTargetMutation?: boolean;
}

function createHarness(opts: HarnessOptions = {}) {
  const hookMap = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const settingsData = new Map<string, unknown>();
  const settingsMeta = new Map<string, { scope: string }>();

  settingsData.set(`pf1-next.${AUTO_APPLY_FAST_PLAY_SETTING}`, opts.mode ?? "off");
  settingsMeta.set(`pf1-next.${AUTO_APPLY_FAST_PLAY_SETTING}`, { scope: "world" });
  if (opts.showNpcDcAndAc !== "OMIT") {
    settingsData.set("pf1-next.showNpcDcAndAc", opts.showNpcDcAndAc ?? "always");
    settingsMeta.set("pf1-next.showNpcDcAndAc", { scope: "world" });
  }
  settingsData.set(`pf1-next.${GM_NPC_RESOURCE_HISTORY_SETTING}`, {});
  settingsMeta.set(`pf1-next.${GM_NPC_RESOURCE_HISTORY_SETTING}`, { scope: "client" });
  settingsData.set("pf1-next.gmAttackSnapshots", {});
  settingsMeta.set("pf1-next.gmAttackSnapshots", { scope: "client" });

  if (typeof opts.allowHiddenTargetMutation === "boolean") {
    settingsData.set("pf1-next.allowAutoHiddenTargetMutation", opts.allowHiddenTargetMutation);
    settingsMeta.set("pf1-next.allowAutoHiddenTargetMutation", { scope: "world" });
  }

  const usersById = new Map<string, { id: string; isGM: boolean; name?: string }>();
  for (const u of opts.users ?? []) {
    usersById.set(u.id, u);
  }
  const currentUser = opts.currentUser ?? { id: "gm-1", isGM: true, name: "GM" };
  if (!usersById.has(currentUser.id)) {
    usersById.set(currentUser.id, currentUser);
  }

  const actorsById = new Map<string, MockActor>();
  const actorsByUuid = new Map<string, MockActor>();
  for (const a of opts.actors ?? []) {
    actorsById.set(a.id, a);
    actorsByUuid.set(a.uuid, a);
  }

  const tokensById = new Map<string, MockToken>();
  const tokensByUuid = new Map<string, MockToken>();
  for (const t of opts.tokens ?? []) {
    tokensById.set(t.id, t);
    tokensByUuid.set(t.document.uuid, t);
  }

  const settingsGetSpy = vi.fn((scope: string, key: string) => settingsData.get(`${scope}.${key}`));
  const settingsSetSpy = vi.fn(async (scope: string, key: string, value: unknown) => {
    settingsData.set(`${scope}.${key}`, value);
  });
  const fromUuidSyncSpy = vi.fn((uuid: string) => {
    if (tokensByUuid.has(uuid)) return tokensByUuid.get(uuid);
    if (actorsByUuid.has(uuid)) return actorsByUuid.get(uuid);
    return null;
  });

  const usersObj: Record<string, unknown> = {
    get: (id: string) => usersById.get(id),
  };
  if (opts.activeGM !== "OMIT") {
    usersObj.activeGM = opts.activeGM === undefined ? { id: "gm-1", isSelf: true } : opts.activeGM;
  }

  const runtime = {
    CONST: {
      DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    },
    Hooks: {
      on(event: string, fn: (...args: unknown[]) => unknown) {
        const list = hookMap.get(event) ?? [];
        list.push(fn);
        hookMap.set(event, list);
        return fn;
      },
      off(event: string, fn: (...args: unknown[]) => unknown) {
        const list = hookMap.get(event) ?? [];
        hookMap.set(event, list.filter((entry) => entry !== fn));
      },
    },
    fromUuidSync: fromUuidSyncSpy,
    ...(opts.navigator ? { navigator: opts.navigator } : {}),
    game: {
      world: { id: "world-test" },
      user: currentUser,
      users: usersObj,
      actors: { get: (id: string) => actorsById.get(id) },
      ...(opts.scenes ? { scenes: { get: (id: string) => opts.scenes!.get(id) } } : {}),
      combat: { round: 2, turn: 1 },
      settings: {
        get: settingsGetSpy,
        set: settingsSetSpy,
        settings: {
          get: (fullKey: string) => settingsMeta.get(fullKey),
          has: (fullKey: string) => settingsMeta.has(fullKey),
        },
      },
    },
    canvas: {
      scene: { id: "scene-1" },
      tokens: {
        get: (id: string) => tokensById.get(id),
        placeables: Array.from(tokensById.values()),
      },
    },
    ui: {
      notifications: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
    },
  };

  async function emitCreateChatMessage(msg: MockMessage) {
    const handlers = [...(hookMap.get("createChatMessage") ?? [])];
    const results = [];
    for (const fn of handlers) {
      results.push(await fn(msg));
    }
    return results;
  }

  return {
    runtime,
    settingsData,
    settingsGetSpy,
    settingsSetSpy,
    fromUuidSyncSpy,
    hookMap,
    emitCreateChatMessage,
  };
}

async function resetGmWriter(): Promise<void> {
  clearGmWriterStateForTests();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("Live Foundry autoApplyFastPlayMode Runtime Bridge", () => {
  it("exits immediately with zero DB reads/writes when mode is 'off' or unrecognized", async () => {
    for (const badMode of ["off", "yolo", "", null as unknown as string]) {
      const attacker = makeActor({ id: "pc-1", type: "character", ownership: { "gm-1": 3 } });
      const target = makeActor({ id: "npc-1", type: "npc", hp: 40 });
      const token = makeToken("tok-1", target);
      const harness = createHarness({
        mode: badMode,
        actors: [attacker, target],
        tokens: [token],
      });
      const bridge = registerAutoApplyBridge(harness.runtime);

      const msg = makeStrikeMessage({
        id: `msg-off-${String(badMode)}`,
        authorId: "gm-1",
        authorIsGM: true,
        attackerActorUuid: attacker.uuid,
        targetToken: token,
        finalHpDamage: 15,
      });

      const [res] = await harness.emitCreateChatMessage(msg);
      expect(res).toMatchObject({ processed: false, applied: 0 });
      expect(target.system.attributes.hp.value).toBe(40);
      expect(target.applyDamageCalls).toHaveLength(0);
      expect(target.updateCalls).toHaveLength(0);
      expect(msg.updateCalls).toHaveLength(0);
      expect(msg.setFlagCalls).toHaveLength(0);
      expect(harness.fromUuidSyncSpy).not.toHaveBeenCalled();
      expect(harness.settingsSetSpy).not.toHaveBeenCalled();
      bridge.dispose();
    }
  });

  it("skips non-GM clients and secondary GMs, and handles single-GM fallback strictly", async () => {
    const attacker = makeActor({ id: "pc-1", type: "character", ownership: { "gm-1": 3 } });
    const target = makeActor({ id: "npc-1", type: "npc", hp: 40 });
    const token = makeToken("tok-1", target);

    // 1. Non-GM player client
    const playerHarness = createHarness({
      mode: "gm-only",
      currentUser: { id: "player-1", isGM: false },
      activeGM: { id: "gm-1", isSelf: false },
      actors: [attacker, target],
      tokens: [token],
    });
    const playerBridge = registerAutoApplyBridge(playerHarness.runtime);
    expect(isPrimaryActiveGm(playerHarness.runtime)).toBe(false);
    await playerHarness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-player-client",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: token,
    }));
    expect(target.applyDamageCalls).toHaveLength(0);
    expect(playerHarness.settingsGetSpy).not.toHaveBeenCalled();
    playerBridge.dispose();

    // 2. Secondary GM (isGM: true, but activeGM.isSelf === false)
    const secondaryGmHarness = createHarness({
      mode: "gm-only",
      currentUser: { id: "gm-2", isGM: true },
      activeGM: { id: "gm-1", isSelf: false },
      actors: [attacker, target],
      tokens: [token],
    });
    const secondaryBridge = registerAutoApplyBridge(secondaryGmHarness.runtime);
    expect(isPrimaryActiveGm(secondaryGmHarness.runtime)).toBe(false);
    await secondaryGmHarness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-secondary-gm",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: token,
    }));
    expect(target.applyDamageCalls).toHaveLength(0);
    expect(secondaryGmHarness.settingsGetSpy).not.toHaveBeenCalled();
    secondaryBridge.dispose();

    // 3. Explicit activeGM === null fails closed
    const nullActiveGmHarness = createHarness({
      mode: "gm-only",
      currentUser: { id: "gm-1", isGM: true },
      activeGM: null,
      actors: [attacker, target],
      tokens: [token],
    });
    expect(isPrimaryActiveGm(nullActiveGmHarness.runtime)).toBe(false);

    // 4. Single-GM fallback ONLY when activeGM is undefined (omitted)
    const singleGmHarness = createHarness({
      mode: "gm-only",
      currentUser: { id: "gm-1", isGM: true },
      activeGM: "OMIT",
      actors: [attacker, target],
      tokens: [token],
    });
    const singleBridge = registerAutoApplyBridge(singleGmHarness.runtime);
    expect(isPrimaryActiveGm(singleGmHarness.runtime)).toBe(true);
    await singleGmHarness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-single-gm",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: token,
      finalHpDamage: 9,
    }));
    expect(target.system.attributes.hp.value).toBe(31);
    singleBridge.dispose();
  });

  it("in 'gm-only' mode blocks player attack cards and allows GM-authored cards", async () => {
    const pc = makeActor({ id: "pc-1", type: "character", ownership: { "player-1": 3 } });
    const npc = makeActor({ id: "npc-1", type: "npc", hp: 50 });
    const npcTok = makeToken("tok-npc", npc);
    const harness = createHarness({
      mode: "gm-only",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-1", isGM: false, name: "Alice" },
      ],
      actors: [pc, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // Player attack card -> blocked
    const [playerRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-gmonly-player",
      authorId: "player-1",
      attackerActorUuid: pc.uuid,
      targetToken: npcTok,
      finalHpDamage: 12,
      // Attempt spoofing GM via payload flags (must be ignored!)
      extraPf1Flags: { userId: "gm-1", senderId: "gm-1", isGM: true, senderIsGM: true },
    }));
    expect(playerRes).toMatchObject({ applied: 0, skipped: 1 });
    expect((playerRes as { decisions: Array<{ reason: string }> }).decisions[0]?.reason).toBe("sender-not-gm");
    expect(npc.system.attributes.hp.value).toBe(50);

    // GM attack card -> allowed
    const [gmRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-gmonly-gm",
      authorId: "gm-1",
      attackerActorUuid: pc.uuid,
      targetToken: npcTok,
      finalHpDamage: 12,
    }));
    expect(gmRes).toMatchObject({ applied: 1, skipped: 0 });
    expect(npc.system.attributes.hp.value).toBe(38);
    bridge.dispose();
  });

  it("in 'authenticated-owner' mode allows owned PC cards and blocks spoofed/non-owner cards", async () => {
    const alicePc = makeActor({ id: "pc-alice", type: "character", ownership: { "player-alice": 3 } });
    const npc = makeActor({ id: "npc-1", type: "npc", hp: 60 });
    const npcTok = makeToken("tok-npc", npc);
    const harness = createHarness({
      mode: "authenticated-owner",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-alice", isGM: false, name: "Alice" },
        { id: "player-mallory", isGM: false, name: "Mallory" },
      ],
      actors: [alicePc, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // Mallory tries to spoof Alice's PC via untrusted payload flags
    const [spoofRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-spoof-owner",
      authorId: "player-mallory",
      attackerActorUuid: alicePc.uuid,
      targetToken: npcTok,
      finalHpDamage: 18,
      extraPf1Flags: { userId: "player-alice", senderId: "player-alice", isGM: true },
    }));
    expect(spoofRes).toMatchObject({ applied: 0, skipped: 1 });
    expect((spoofRes as { decisions: Array<{ reason: string }> }).decisions[0]?.reason).toBe("sender-not-owner");
    expect(npc.system.attributes.hp.value).toBe(60);

    // Alice (verified server author + OWNER on Actor.pc-alice) succeeds
    const [ownerRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-real-owner",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: npcTok,
      finalHpDamage: 18,
    }));
    expect(ownerRes).toMatchObject({ applied: 1, skipped: 0 });
    expect(npc.system.attributes.hp.value).toBe(42);
    bridge.dispose();
  });

  it("blocks hidden, SECRET (-2), and blind-roll targets for player rolls (Zero-Wire)", async () => {
    const alicePc = makeActor({ id: "pc-alice", type: "character", ownership: { "player-alice": 3 } });
    const hiddenNpc = makeActor({ id: "npc-hidden", type: "npc", hp: 50 });
    const secretNpc = makeActor({ id: "npc-secret", type: "npc", hp: 50 });
    const blindNpc = makeActor({ id: "npc-blind", type: "npc", hp: 50 });

    const hiddenTok = makeToken("tok-hidden", hiddenNpc, { hidden: true });
    const secretTok = makeToken("tok-secret", secretNpc, { disposition: SECRET_VISIBILITY_LEVEL });
    const blindTok = makeToken("tok-blind", blindNpc, { hidden: false, disposition: -1 });

    const harness = createHarness({
      mode: "authenticated-owner",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-alice", isGM: false, name: "Alice" },
      ],
      actors: [alicePc, hiddenNpc, secretNpc, blindNpc],
      tokens: [hiddenTok, secretTok, blindTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // Hidden token
    const msgHidden = makeStrikeMessage({
      id: "msg-hidden-target",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: hiddenTok,
      finalHpDamage: 14,
    });
    const [r1] = await harness.emitCreateChatMessage(msgHidden);
    expect((r1 as { decisions: Array<{ reason: string; zeroWireSuppressed: boolean }> }).decisions[0]).toMatchObject({
      reason: "target-hidden-zero-wire",
      zeroWireSuppressed: true,
    });
    expect(hiddenNpc.system.attributes.hp.value).toBe(50);
    expect(msgHidden.updateCalls).toHaveLength(0);

    // SECRET (-2) disposition
    const msgSecret = makeStrikeMessage({
      id: "msg-secret-target",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: secretTok,
      finalHpDamage: 14,
    });
    const [r2] = await harness.emitCreateChatMessage(msgSecret);
    expect((r2 as { decisions: Array<{ reason: string; zeroWireSuppressed: boolean }> }).decisions[0]).toMatchObject({
      reason: "target-hidden-zero-wire",
      zeroWireSuppressed: true,
    });
    expect(secretNpc.system.attributes.hp.value).toBe(50);
    expect(msgSecret.updateCalls).toHaveLength(0);

    // Blind roll on visible target
    const msgBlind = makeStrikeMessage({
      id: "msg-blind-roll",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: blindTok,
      finalHpDamage: 14,
      blind: true,
      rollMode: "blindroll",
    });
    const [r3] = await harness.emitCreateChatMessage(msgBlind);
    expect((r3 as { decisions: Array<{ reason: string; zeroWireSuppressed: boolean }> }).decisions[0]).toMatchObject({
      reason: "target-hidden-zero-wire",
      zeroWireSuppressed: true,
    });
    expect(blindNpc.system.attributes.hp.value).toBe(50);
    expect(msgBlind.updateCalls).toHaveLength(0);

    bridge.dispose();
  });

  it("skips self-damage without explicit confirmation", async () => {
    const pc = makeActor({ id: "pc-1", type: "character", hp: 35, ownership: { "player-1": 3 } });
    const pcTok = makeToken("tok-pc", pc, { disposition: 1 });
    const harness = createHarness({
      mode: "authenticated-owner",
      users: [
        { id: "gm-1", isGM: true },
        { id: "player-1", isGM: false },
      ],
      actors: [pc],
      tokens: [pcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    const [res] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-self-dmg",
      authorId: "player-1",
      attackerActorUuid: pc.uuid,
      targetToken: pcTok,
      finalHpDamage: 10,
    }));
    expect(res).toMatchObject({ applied: 0, skipped: 1 });
    expect((res as { decisions: Array<{ reason: string; requiresConfirmation: string }> }).decisions[0]).toMatchObject({
      reason: "self-damage-requires-confirmation",
      requiresConfirmation: "self-damage",
    });
    expect(pc.system.attributes.hp.value).toBe(35);
    bridge.dispose();
  });

  it("is idempotent across duplicate sequential and concurrent createChatMessage deliveries", async () => {
    const pc = makeActor({ id: "pc-1", type: "character", hp: 50, ownership: { "gm-1": 3 } });
    const pcTok = makeToken("tok-pc", pc, { disposition: 1 });
    const attacker = makeActor({ id: "npc-atk", type: "npc", ownership: { "gm-1": 3 } });
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, pc],
      tokens: [pcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    const msg = makeStrikeMessage({
      id: "msg-dup-1",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: pcTok,
      finalHpDamage: 11,
    });

    // Fire two deliveries concurrently before awaiting either
    const [concurrentA, concurrentB] = await Promise.all([
      bridge.processMessage(msg),
      bridge.processMessage(msg),
    ]);
    // Plus a third sequential delivery
    const seqC = await bridge.processMessage(msg);

    const totalApplied = concurrentA.applied + concurrentB.applied + seqC.applied;
    expect(totalApplied).toBe(1);
    expect(pc.system.attributes.hp.value).toBe(39);
    expect(pc.applyDamageCalls).toHaveLength(1);
    bridge.dispose();
  });

  it("skips already-applied persisted receipts across a simulated reload (fresh bridge ledger)", async () => {
    const pc = makeActor({ id: "pc-1", type: "character", hp: 45, ownership: { "gm-1": 3 } });
    const pcTok = makeToken("tok-pc", pc, { disposition: 1 });
    const attacker = makeActor({ id: "npc-atk", type: "npc", ownership: { "gm-1": 3 } });
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, pc],
      tokens: [pcTok],
    });

    const msg = makeStrikeMessage({
      id: "msg-reload-1",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: pcTok,
      finalHpDamage: 10,
    });

    // First session applies damage and persists receipt on chat card
    const session1 = registerAutoApplyBridge(harness.runtime);
    const r1 = await session1.processMessage(msg);
    expect(r1.applied).toBe(1);
    expect(pc.system.attributes.hp.value).toBe(35);
    session1.dispose();

    // Simulated reload: brand-new bridge instance with an empty in-memory ledger!
    const session2 = registerAutoApplyBridge(harness.runtime, {
      ledger: new AutoApplyReceiptLedger(),
    });
    const r2 = await session2.processMessage(msg);
    expect(r2.applied).toBe(0);
    expect(r2.skipped).toBe(1);
    expect(r2.decisions[0]?.reason).toBe("duplicate-receipt");
    expect(pc.system.attributes.hp.value).toBe(35);
    expect(pc.applyDamageCalls).toHaveLength(1);

    // Verify stamped undo receipt on visible PC card is compatible with checkUndoDrift
    const receiptKey = buildAutoApplyReceiptKey({
      messageId: msg.id,
      hitIndex: 0,
      targetActorUuid: pc.uuid,
    })!;
    const safeKey = encodeFoundryFlagKey(receiptKey);
    const undoMap = msg.flags["pf1-next"]?.autoApplyUndo as Record<string, Parameters<typeof checkUndoDrift>[0]>;
    const undoRecord = undoMap[safeKey]!;
    expect(undoRecord).toBeDefined();
    const drift = checkUndoDrift(
      undoRecord,
      new Map([[pc.uuid, { actorUuid: pc.uuid, hp: 35, temp: 0, nonlethal: 0 }]]),
    );
    expect(drift.hasDrift).toBe(false);
    expect(drift.revertPlans[0]?.exactTarget.hp).toBe(45);
    session2.dispose();
  });

  it("writes ZERO keys to npc.flags['pf1-next'].resourceHistory and routes NPC history to GM client store", async () => {
    const attacker = makeActor({ id: "pc-1", type: "character", ownership: { "gm-1": 3 } });
    const npc = makeActor({ id: "npc-goblin", type: "npc", hp: 30 });
    const npcTok = makeToken("tok-goblin", npc);
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    const msg = makeStrikeMessage({
      id: "msg-npc-privacy",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: npcTok,
      finalHpDamage: 12,
    });
    const [res] = await harness.emitCreateChatMessage(msg);
    expect(res).toMatchObject({ applied: 1 });
    expect(npc.system.attributes.hp.value).toBe(18);

    // CRITICAL Zero-Wire invariants:
    // 1. ZERO writes to npc.flags["pf1-next"].resourceHistory (or any npc flag)
    expect(npc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeUndefined();
    expect(npc.updateCalls).toHaveLength(0);
    // 2. ZERO public chat-card flag leaks for NPC target
    expect(msg.updateCalls).toHaveLength(0);
    expect(msg.setFlagCalls).toHaveLength(0);
    // 3. History IS persisted in client-scoped GM `gmNpcResourceHistory` setting
    const gmStore = harness.settingsData.get(`pf1-next.${GM_NPC_RESOURCE_HISTORY_SETTING}`) as Record<string, { undoStack: Array<{ label: string }> }>;
    const storeValues = Object.values(gmStore);
    expect(storeValues).toHaveLength(1);
    expect(storeValues[0]?.undoStack).toHaveLength(1);
    expect(storeValues[0]?.undoStack[0]?.label).toContain("Auto-Apply");

    // 4. GM can still retrieve the 1-click Undo receipt privately from the bridge
    const receiptKey = buildAutoApplyReceiptKey({
      messageId: msg.id,
      hitIndex: 0,
      targetActorUuid: npc.uuid,
    })!;
    expect(bridge.getUndoReceipt(receiptKey)).not.toBeNull();
    bridge.dispose();
  });

  it("defers unconfirmed critical threats and unresolved save-for-half spell cards, and applies resolved spells", async () => {
    const caster = makeActor({ id: "pc-wiz", type: "character", ownership: { "gm-1": 3 } });
    const npc = makeActor({ id: "npc-1", type: "npc", hp: 50 });
    const npcTok = makeToken("tok-1", npc);
    const harness = createHarness({
      mode: "gm-only",
      actors: [caster, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // Unconfirmed critical threat -> deferred
    const critMsg = makeStrikeMessage({
      id: "msg-unconfirmed-crit",
      authorId: "gm-1",
      attackerActorUuid: caster.uuid,
      targetToken: npcTok,
      hitStatus: "crit-threat",
      critConfirm: { threatened: true, confirmed: false, blockedReason: "untargeted" },
      finalHpDamage: 20,
    });
    const [critRes] = await harness.emitCreateChatMessage(critMsg);
    expect((critRes as { decisions: Array<{ reason: string }> }).decisions[0]?.reason).toBe("critical-unconfirmed");
    expect(npc.system.attributes.hp.value).toBe(50);

    // Unresolved save-for-half spell card -> deferred
    const pendingSpellMsg: MockMessage = {
      id: "msg-spell-pending",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: false,
          casterActorUuid: caster.uuid,
          spellName: "Fireball",
          resolution: {
            spellName: "Fireball",
            saveSpec: { type: "ref", effect: "half" },
            outcomes: [
              {
                targetId: npcTok.id,
                targetUuid: npcTok.document.uuid,
                hidden: false,
                isNpc: true,
                affected: true,
                save: null,
                finalHpDamage: 24,
              },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const [pendRes] = await harness.emitCreateChatMessage(pendingSpellMsg);
    expect((pendRes as { decisions: Array<{ reason: string }> }).decisions[0]?.reason).toBe("save-unresolved");
    expect(npc.system.attributes.hp.value).toBe(50);

    // Resolved save-for-half spell card -> applies net damage once
    const resolvedSpellMsg: MockMessage = {
      id: "msg-spell-resolved",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: false,
          casterActorUuid: caster.uuid,
          spellName: "Fireball",
          resolution: {
            spellName: "Fireball",
            saveSpec: { type: "ref", effect: "half" },
            outcomes: [
              {
                targetId: npcTok.id,
                targetUuid: npcTok.document.uuid,
                hidden: false,
                isNpc: true,
                affected: true,
                save: { result: "pass" },
                finalHpDamage: 12,
              },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const [spellRes] = await harness.emitCreateChatMessage(resolvedSpellMsg);
    expect(spellRes).toMatchObject({ applied: 1 });
    expect(npc.system.attributes.hp.value).toBe(38);

    // Also verify hidden PC never leaks into pc.flags["pf1-next"].resourceHistory
    const hiddenPc = makeActor({ id: "pc-hidden", type: "character", hp: 40 });
    const hiddenPcTok = makeToken("tok-pc-hidden", hiddenPc, { hidden: true, disposition: 1 });
    harness.runtime.canvas.tokens.placeables.push(hiddenPcTok);
    const origGet = harness.runtime.canvas.tokens.get;
    harness.runtime.canvas.tokens.get = (id: string) => (id === hiddenPcTok.id ? hiddenPcTok : origGet(id));
    const origUuid = harness.runtime.fromUuidSync;
    harness.runtime.fromUuidSync = vi.fn((uuid: string) => (uuid === hiddenPcTok.document.uuid ? hiddenPcTok : origUuid(uuid)));

    const hiddenPcMsg = makeStrikeMessage({
      id: "msg-gm-hidden-pc",
      authorId: "gm-1",
      attackerActorUuid: caster.uuid,
      targetToken: hiddenPcTok,
      finalHpDamage: 7,
    });
    const [hiddenPcRes] = await harness.emitCreateChatMessage(hiddenPcMsg);
    expect(hiddenPcRes).toMatchObject({ applied: 1 });
    expect(hiddenPc.system.attributes.hp.value).toBe(33);
    expect(hiddenPc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeUndefined();
    expect(hiddenPcMsg.updateCalls).toHaveLength(0);

    // Dispose removes hook cleanly
    bridge.dispose();
    expect(harness.hookMap.get("createChatMessage")).toHaveLength(0);
  });

  it("skips cards with ammoCommitPending and writes visible PC history to actor flags", async () => {
    const attacker = makeActor({ id: "npc-1", type: "npc", ownership: { "gm-1": 3 } });
    const pc = makeActor({ id: "pc-hero", type: "character", hp: 40, ownership: { "gm-1": 3 } });
    const pcTok = makeToken("tok-hero", pc, { disposition: 1 });
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, pc],
      tokens: [pcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    const pendingAmmo = makeStrikeMessage({
      id: "msg-ammo-pending",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: pcTok,
      finalHpDamage: 8,
      extraPf1Flags: { ammoCommitPending: true },
    });
    const [rAmmo] = await harness.emitCreateChatMessage(pendingAmmo);
    expect(rAmmo).toMatchObject({ processed: false, applied: 0 });
    expect(pc.system.attributes.hp.value).toBe(40);

    const normalHit = makeStrikeMessage({
      id: "msg-pc-hit",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: pcTok,
      finalHpDamage: 8,
    });
    const [rHit] = await harness.emitCreateChatMessage(normalHit);
    expect(rHit).toMatchObject({ applied: 1 });
    expect(pc.system.attributes.hp.value).toBe(32);
    const pcHist = pc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY] as { undoStack: unknown[] } | undefined;
    expect(pcHist?.undoStack).toHaveLength(1);
    bridge.dispose();
  });

  it("handles live gmPrivacyMode: true GM-authored (microtask cache) and player-authored cards", async () => {
    const attacker = makeActor({ id: "pc-priv", type: "character", ownership: { "gm-1": 3, "player-1": 3 } });
    const npc = makeActor({ id: "npc-priv", type: "npc", hp: 50 });
    const npcTok = makeToken("tok-priv", npc);
    const harness = createHarness({
      mode: "authenticated-owner",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-1", isGM: false, name: "Alice" },
      ],
      actors: [attacker, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // 1. GM-authored live card: public `resolution` is omitted when `gmPrivacyMode: true`;
    //    `cacheGmAttackSnapshot` runs right after `ChatMessage.create` resolves (before microtask completes).
    const gmPrivMsg: MockMessage = {
      id: "msg-gm-priv-1",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          attackerActorUuid: attacker.uuid,
          targetTokenId: npcTok.id,
          targetTokenUuid: npcTok.document.uuid,
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const pendingGmPromise = bridge.processMessage(gmPrivMsg);
    cacheGmAttackSnapshot(
      gmPrivMsg.id,
      {
        actionName: "Rapier",
        targetTokenId: npcTok.id,
        attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 11 }],
      } as never,
      [],
      harness.runtime as never,
    );
    const gmPrivRes = await pendingGmPromise;
    expect(gmPrivRes.applied).toBe(1);
    expect(npc.system.attributes.hp.value).toBe(39);

    // 2. Player-authored live card with `gmPrivacyMode: true` and `gmReplay` (no cached snapshot yet):
    //    bridge invokes `captureGmAttackSnapshotOnCreate` before extracting candidates.
    const playerPrivMsg: MockMessage = {
      id: "msg-player-priv-1",
      author: { id: "player-1", isGM: false },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          attackerActorUuid: attacker.uuid,
          targetTokenId: npcTok.id,
          targetTokenUuid: npcTok.document.uuid,
          gmReplay: {
            actionInput: {
              actionName: "Longsword",
              attackKind: "melee",
              baseAttackBonus: 15,
              attacks: [{ label: "Primary" }],
              damageInstances: [
                {
                  key: "base",
                  label: "Longsword",
                  dice: "1d8",
                  flatBonus: 4,
                  damageType: "slashing",
                  category: "weapon",
                },
              ],
            },
            targetOverrides: { ac: 10 },
            recordedAttacks: [
              { d20: 15, damageDice: [6] },
            ],
            hadTarget: true,
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update(patch) {
        for (const [k, v] of Object.entries(patch)) setNested(playerPrivMsg as unknown as Record<string, unknown>, k, v);
        return true;
      },
      async setFlag(scope, key, value) {
        playerPrivMsg.flags[scope] ??= {};
        playerPrivMsg.flags[scope][key] = value;
        return true;
      },
    };
    const playerPrivRes = await bridge.processMessage(playerPrivMsg);
    expect(playerPrivRes.applied).toBe(1);
    expect(npc.system.attributes.hp.value).toBeLessThan(39);
    bridge.dispose();
  });

  it("blocks whisper spoofing, live invisible targets, and unknown senders with spoofed author.isGM", async () => {
    const alicePc = makeActor({ id: "pc-alice-sec", type: "character", ownership: { "player-alice": 3 } });
    const visNpc = makeActor({ id: "npc-vis-sec", type: "npc", hp: 50 });
    const invNpc = makeActor({ id: "npc-inv-sec", type: "npc", hp: 50 });
    (invNpc as unknown as { statuses: Set<string> }).statuses = new Set(["invisible"]);

    const visTok = makeToken("tok-vis-sec", visNpc, { hidden: false, disposition: -1 });
    const invTok = makeToken("tok-inv-sec", invNpc, { hidden: false, disposition: -1 });

    const harness = createHarness({
      mode: "authenticated-owner",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-alice", isGM: false, name: "Alice" },
      ],
      actors: [alicePc, visNpc, invNpc],
      tokens: [visTok, invTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // 1. Whisper spoofing: non-empty `whisper` overrides client-supplied `pf1Flags.rollMode: "publicroll"`
    const [whisperRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-whisper-spoof",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: visTok,
      finalHpDamage: 12,
      whisper: ["gm-1"],
      extraPf1Flags: { rollMode: "publicroll" },
    }));
    expect((whisperRes as { decisions: Array<{ reason: string; zeroWireSuppressed: boolean }> }).decisions[0]).toMatchObject({
      reason: "target-hidden-zero-wire",
      zeroWireSuppressed: true,
    });
    expect(visNpc.system.attributes.hp.value).toBe(50);

    // 2. Live invisible target (statuses includes "invisible", hidden: false, disposition: -1)
    const [invRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-live-invisible",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: invTok,
      finalHpDamage: 12,
    }));
    expect((invRes as { decisions: Array<{ reason: string; zeroWireSuppressed: boolean }> }).decisions[0]).toMatchObject({
      reason: "target-hidden-zero-wire",
      zeroWireSuppressed: true,
    });
    expect(invNpc.system.attributes.hp.value).toBe(50);

    // 3. Unknown sender ID when `game.users.get` returns undefined MUST fail closed even if `author.isGM === true`
    const [unknownRes] = await harness.emitCreateChatMessage(makeStrikeMessage({
      id: "msg-unknown-sender",
      authorId: "ghost-user-999",
      authorIsGM: true,
      attackerActorUuid: alicePc.uuid,
      targetToken: visTok,
      finalHpDamage: 12,
    }));
    expect((unknownRes as { decisions: Array<{ reason: string; senderIsGM: boolean }> }).decisions[0]).toMatchObject({
      reason: "sender-not-owner",
      senderIsGM: false,
    });
    expect(visNpc.system.attributes.hp.value).toBe(50);
    bridge.dispose();
  });

  it("matches live buttonKey/opId without double-encoding across PC strike, spell-cast, and Clustered Shots", async () => {
    const attacker = makeActor({ id: "npc-key-atk", type: "npc", ownership: { "gm-1": 3 } });
    const pc = makeActor({ id: "pc-key-tgt", type: "character", hp: 100, ownership: { "gm-1": 3 } });
    const pcTok = makeToken("tok-key-pc", pc, { disposition: 1 });
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, pc],
      tokens: [pcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // 1. Visible PC strike: buttonKey is NOT double-encoded (no `%25`)
    const strikeMsg = makeStrikeMessage({
      id: "msg-key-strike",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: pcTok,
      attackIndex: 0,
      finalHpDamage: 10,
    });
    const strikeRes = await bridge.processMessage(strikeMsg);
    expect(strikeRes.applied).toBe(1);
    const expectedStrikeBtnKey = buildChatButtonKey({
      action: "applyDamageNext",
      attackIndex: "0",
      targetId: pcTok.id,
      targetUuid: pcTok.document.uuid,
      ratio: "1",
    });
    const appliedButtons = strikeMsg.flags["pf1-next"]?.appliedButtons as Record<string, boolean>;
    expect(appliedButtons[expectedStrikeBtnKey]).toBe(true);
    expect(Object.keys(appliedButtons).some((k) => k.includes("%25"))).toBe(false);

    // 2. Spell-cast outcome at index 1 uses `attackIndex: null` opId + `pf1-next-apply-target-damage` buttonKey + forwards saveContext
    const otherNpc = makeActor({ id: "npc-spell-0", type: "npc", hp: 40 });
    const otherTok = makeToken("tok-spell-0", otherNpc);
    harness.runtime.canvas.tokens.placeables.push(otherTok);
    const origGet = harness.runtime.canvas.tokens.get;
    harness.runtime.canvas.tokens.get = (id: string) => (id === otherTok.id ? otherTok : origGet(id));
    const origFromUuid = harness.runtime.fromUuidSync;
    harness.runtime.fromUuidSync = vi.fn((uuid: string) => (uuid === otherTok.document.uuid ? otherTok : origFromUuid(uuid)));

    const spellMsg: MockMessage = {
      id: "msg-key-spell",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: false,
          casterActorUuid: attacker.uuid,
          spellName: "Fireball",
          resolution: {
            spellName: "Fireball",
            saveSpec: { type: "ref", effect: "half" },
            outcomes: [
              { targetId: otherTok.id, targetUuid: otherTok.document.uuid, hidden: false, isNpc: true, affected: false, save: null, finalHpDamage: 0 },
              {
                targetId: pcTok.id,
                targetUuid: pcTok.document.uuid,
                hidden: false,
                isNpc: false,
                affected: true,
                save: { result: "pass" },
                finalHpDamage: 14,
              },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update(patch) {
        for (const [k, v] of Object.entries(patch)) setNested(spellMsg as unknown as Record<string, unknown>, k, v);
        return true;
      },
      async setFlag(scope, key, value) {
        spellMsg.flags[scope] ??= {};
        spellMsg.flags[scope][key] = value;
        return true;
      },
    };
    const spellRes = await bridge.processMessage(spellMsg);
    expect(spellRes.applied).toBe(1);
    const expectedSpellBtnKey = buildChatButtonKey({
      action: "pf1-next-apply-target-damage",
      targetId: pcTok.id,
      targetUuid: pcTok.document.uuid,
      ratio: "1",
    });
    const spellAppliedBtns = spellMsg.flags["pf1-next"]?.appliedButtons as Record<string, boolean>;
    expect(spellAppliedBtns[expectedSpellBtnKey]).toBe(true);
    const expectedSpellOpId = buildCanonicalOpId({
      messageId: spellMsg.id,
      semanticAction: "apply-damage",
      attackIndex: null,
      targetStorageKey: pc.uuid,
    });
    expect(pc.flags["pf1-next"]?.appliedOps).toBeDefined();
    const opIds = (pc.flags["pf1-next"]?.appliedOps as { ids: Record<string, number> }).ids;
    expect(opIds[encodeFoundryFlagKey(expectedSpellOpId)]).toBeDefined();

    // 3. Clustered Shots with unconfirmed critical threat MUST defer; confirmed/normal uses `clustered: "true"` + `attackIndex: null`
    const clusteredThreatMsg: MockMessage = {
      id: "msg-clustered-threat",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          attackerActorUuid: attacker.uuid,
          targetTokenId: pcTok.id,
          targetTokenUuid: pcTok.document.uuid,
          resolution: {
            actionName: "Longbow",
            targetTokenId: pcTok.id,
            clusteredShotsApplied: true,
            hitCount: 2,
            clusteredDamage: { totalDamage: 30 },
            attacks: [
              { index: 0, hitStatus: "hit", finalHpDamage: 0 },
              { index: 1, hitStatus: "crit-threat", critConfirm: { threatened: true, confirmed: false, blockedReason: "untargeted" }, finalHpDamage: 0 },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const threatRes = await bridge.processMessage(clusteredThreatMsg);
    expect(threatRes.applied).toBe(0);
    expect(threatRes.decisions[0]?.reason).toBe("critical-unconfirmed");

    const clusteredOkMsg: MockMessage = {
      id: "msg-clustered-ok",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          attackerActorUuid: attacker.uuid,
          targetTokenId: pcTok.id,
          targetTokenUuid: pcTok.document.uuid,
          resolution: {
            actionName: "Longbow",
            targetTokenId: pcTok.id,
            clusteredShotsApplied: true,
            hitCount: 2,
            clusteredDamage: { totalDamage: 22 },
            attacks: [
              { index: 0, hitStatus: "hit", finalHpDamage: 0 },
              { index: 1, hitStatus: "hit", finalHpDamage: 0 },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update(patch) {
        for (const [k, v] of Object.entries(patch)) setNested(clusteredOkMsg as unknown as Record<string, unknown>, k, v);
        return true;
      },
      async setFlag(scope, key, value) {
        clusteredOkMsg.flags[scope] ??= {};
        clusteredOkMsg.flags[scope][key] = value;
        return true;
      },
    };
    const okRes = await bridge.processMessage(clusteredOkMsg);
    expect(okRes.applied).toBe(1);
    const expectedClusteredBtnKey = buildChatButtonKey({
      action: "applyDamageNext",
      clustered: "true",
      targetId: pcTok.id,
      targetUuid: pcTok.document.uuid,
      ratio: "1",
    });
    expect((clusteredOkMsg.flags["pf1-next"]?.appliedButtons as Record<string, boolean>)[expectedClusteredBtnKey]).toBe(true);
    const expectedClusteredOpId = buildCanonicalOpId({
      messageId: clusteredOkMsg.id,
      semanticAction: "apply-damage",
      attackIndex: null,
      targetStorageKey: pc.uuid,
    });
    const finalOpIds = (pc.flags["pf1-next"]?.appliedOps as { ids: Record<string, number> }).ids;
    expect(finalOpIds[encodeFoundryFlagKey(expectedClusteredOpId)]).toBeDefined();
    bridge.dispose();
  });

  it("skips already-applied NPC hits across a simulated reload via GM client store with zero npc.flags writes", async () => {
    const attacker = makeActor({ id: "pc-npc-reload", type: "character", ownership: { "gm-1": 3 } });
    const npc = makeActor({ id: "npc-reload", type: "npc", hp: 40 });
    const npcTok = makeToken("tok-npc-reload", npc);
    const harness = createHarness({
      mode: "gm-only",
      actors: [attacker, npc],
      tokens: [npcTok],
    });
    const msg = makeStrikeMessage({
      id: "msg-npc-reload-1",
      authorId: "gm-1",
      attackerActorUuid: attacker.uuid,
      targetToken: npcTok,
      finalHpDamage: 13,
    });

    const session1 = registerAutoApplyBridge(harness.runtime);
    const r1 = await session1.processMessage(msg);
    expect(r1.applied).toBe(1);
    expect(npc.system.attributes.hp.value).toBe(27);
    expect(npc.updateCalls).toHaveLength(0);
    expect(npc.flags[RESOURCE_HISTORY_FLAG_SCOPE]?.[RESOURCE_HISTORY_FLAG_KEY]).toBeUndefined();
    expect(Object.keys(readPrivateAppliedButtons(msg.id, harness.runtime as never)).length).toBeGreaterThan(0);
    session1.dispose();

    // Reload: brand-new bridge instance with fresh empty ledger
    const session2 = registerAutoApplyBridge(harness.runtime, {
      ledger: new AutoApplyReceiptLedger(),
    });
    const r2 = await session2.processMessage(msg);
    expect(r2.applied).toBe(0);
    expect(r2.skipped).toBe(1);
    expect(r2.decisions[0]?.reason).toBe("duplicate-receipt");
    expect(npc.system.attributes.hp.value).toBe(27);
    expect(npc.applyDamageCalls).toHaveLength(1);
    expect(npc.updateCalls).toHaveLength(0);
    session2.dispose();
  });

  it("refuses forged player gmPrivacyMode: false and inline resolution under world GM privacy (serializer + bridge)", async () => {
    clearGmSnapshotCache();
    await resetGmWriter();
    const pc = makeActor({ id: "pc-forge-1", type: "character", ownership: { "player-1": 3, "gm-1": 3 } });
    const npc = makeActor({ id: "npc-forge-1", type: "npc", hp: 60 });
    const npcTok = makeToken("tok-forge-1", npc);

    // Test both explicit "gm-only" and omitted (fail-closed default = true)
    for (const privacySetting of ["gm-only", "OMIT"] as const) {
      clearGmSnapshotCache();
      await resetGmWriter();
      const harness = createHarness({
        mode: "authenticated-owner",
        showNpcDcAndAc: privacySetting,
        users: [
          { id: "gm-1", isGM: true, name: "GM" },
          { id: "player-1", isGM: false, name: "Mallory" },
        ],
        actors: [pc, npc],
        tokens: [npcTok],
      });
      const bridge = registerAutoApplyBridge(harness.runtime);

      // 1a. Forged player strike with gmPrivacyMode: false, author.isGM: true spoof, inline resolution (999 dmg!), NO gmReplay -> MUST fail closed
      const forgedNoReplay = makeStrikeMessage({
        id: `msg-forge-noreplay-${privacySetting}`,
        authorId: "player-1",
        authorIsGM: true,
        attackerActorUuid: pc.uuid,
        targetToken: npcTok,
        finalHpDamage: 999,
      });
      const capturedNoReplay = await captureGmAttackSnapshotOnCreate(forgedNoReplay, harness.runtime as never);
      expect(capturedNoReplay).toBe(false);
      expect(findPersistedGmSnapshot(forgedNoReplay.id, harness.runtime as never)).toBeNull();

      const bridgeNoReplay = await bridge.processMessage(forgedNoReplay);
      expect(bridgeNoReplay.applied).toBe(0);
      expect(npc.system.attributes.hp.value).toBe(60);

      // 1b. Forged player strike WITH gmReplay -> ignores inline 999 dmg and caches authoritative replay snapshot!
      const forgedWithReplay = makeStrikeMessage({
        id: `msg-forge-replay-${privacySetting}`,
        authorId: "player-1",
        authorIsGM: true,
        attackerActorUuid: pc.uuid,
        targetToken: npcTok,
        finalHpDamage: 999,
        extraPf1Flags: {
          gmReplay: {
            actionInput: {
              actionName: "Dagger",
              attackKind: "melee",
              baseAttackBonus: 15,
              attacks: [{ label: "Primary" }],
              damageInstances: [
                {
                  key: "base",
                  label: "Dagger",
                  formula: "1d4",
                  flatBonus: 2,
                  damageType: "piercing",
                  category: "weapon",
                },
              ],
            },
            targetOverrides: { ac: 10 },
            recordedAttacks: [{ d20: 16, damageDice: [3] }],
            hadTarget: true,
          },
        },
      });
      const replayRes = await bridge.processMessage(forgedWithReplay);
      expect(replayRes.applied).toBe(1);
      // Authoritative replay damage is 3 + 2 = 5, NEVER the forged inline 999!
      expect(60 - npc.system.attributes.hp.value).toBe(5);
      // Reset HP for next loop iteration
      npc.system.attributes.hp.value = 60;

      // 1c. Forged player spell-cast with gmPrivacyMode: false + inline resolution -> refused!
      const forgedSpellMsg: MockMessage = {
        id: `msg-forge-spell-${privacySetting}`,
        author: { id: "player-1", isGM: true },
        timestamp: 1_760_000_000_000,
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: false,
            casterActorUuid: pc.uuid,
            spellName: "Meteor Swarm",
            resolution: {
              spellName: "Meteor Swarm",
              outcomes: [
                {
                  targetId: npcTok.id,
                  targetUuid: npcTok.document.uuid,
                  hidden: false,
                  isNpc: true,
                  affected: true,
                  save: null,
                  finalHpDamage: 500,
                },
              ],
            },
          },
        },
        updateCalls: [],
        setFlagCalls: [],
        async update() { return true; },
        async setFlag() { return true; },
      };
      const spellRes = await bridge.processMessage(forgedSpellMsg);
      expect(spellRes.applied).toBe(0);
      expect(npc.system.attributes.hp.value).toBe(60);

      bridge.dispose();
    }

    // 1d. Secondary GM author with gmPrivacyMode: false + inline resolution is still allowed
    clearGmSnapshotCache();
    await resetGmWriter();
    const gmHarness = createHarness({
      mode: "gm-only",
      showNpcDcAndAc: "gm-only",
      users: [
        { id: "gm-1", isGM: true, name: "Primary GM" },
        { id: "gm-2", isGM: true, name: "Secondary GM" },
      ],
      actors: [pc, npc],
      tokens: [npcTok],
    });
    const gmMsg = makeStrikeMessage({
      id: "msg-secondary-gm-inline",
      authorId: "gm-2",
      authorIsGM: true,
      attackerActorUuid: pc.uuid,
      targetToken: npcTok,
      finalHpDamage: 14,
    });
    expect(await captureGmAttackSnapshotOnCreate(gmMsg, gmHarness.runtime as never)).toBe(true);
    expect(findPersistedGmSnapshot(gmMsg.id, gmHarness.runtime as never)?.resolution?.attacks?.[0]?.finalHpDamage).toBe(14);
    await resetGmWriter();
  });

  it("fails closed with gm-writer-lease-unavailable when another GM tab holds the exclusive Web Lock", async () => {
    await resetGmWriter();
    try {
      const attacker = makeActor({ id: "pc-lock", type: "character", ownership: { "gm-1": 3 } });
      const npc = makeActor({ id: "npc-lock", type: "npc", hp: 50 });
      const npcTok = makeToken("tok-lock", npc);

      const lockRequest = vi.fn(async (_name, _opts, cb: (lock: unknown | null) => Promise<unknown>) => {
        // Simulate another GM browser tab already holding the exclusive lock
        return cb(null);
      });
      const harness = createHarness({
        mode: "gm-only",
        actors: [attacker, npc],
        tokens: [npcTok],
        navigator: { locks: { request: lockRequest } },
      });
      const bridge = registerAutoApplyBridge(harness.runtime);

      const msg = makeStrikeMessage({
        id: "msg-lock-contention",
        authorId: "gm-1",
        attackerActorUuid: attacker.uuid,
        targetToken: npcTok,
        finalHpDamage: 15,
      });
      const res = await bridge.processMessage(msg);
      expect(lockRequest).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        processed: false,
        skippedReason: "gm-writer-lease-unavailable",
        applied: 0,
        skipped: 0,
        decisions: [],
        audits: [],
      });
      expect(npc.system.attributes.hp.value).toBe(50);
      expect(npc.applyDamageCalls).toHaveLength(0);
      bridge.dispose();
    }
    finally {
      await resetGmWriter();
    }
  });

  it("waits across macrotask setTimeout steps for late GM-authored private strike and spell snapshots", async () => {
    clearGmSnapshotCache();
    await resetGmWriter();
    const attacker = makeActor({ id: "pc-macro", type: "character", ownership: { "gm-1": 3 } });
    const npc = makeActor({ id: "npc-macro", type: "npc", hp: 80 });
    const npcTok = makeToken("tok-macro", npc);
    const harness = createHarness({
      mode: "gm-only",
      showNpcDcAndAc: "gm-only",
      actors: [attacker, npc],
      tokens: [npcTok],
    });
    const bridge = registerAutoApplyBridge(harness.runtime, {
      snapshotSettleScheduleMs: [5, 10, 20, 40],
    });

    // 1. Strike card cached after a 15ms macrotask (well beyond a single microtask!)
    const gmStrikeMsg: MockMessage = {
      id: "msg-gm-macro-strike",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: true,
          attackerActorUuid: attacker.uuid,
          targetTokenId: npcTok.id,
          targetTokenUuid: npcTok.document.uuid,
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    setTimeout(() => {
      cacheGmAttackSnapshot(
        gmStrikeMsg.id,
        {
          actionName: "Greatsword",
          targetTokenId: npcTok.id,
          attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 16 }],
        } as never,
        [],
        harness.runtime as never,
      );
    }, 15);
    const strikeRes = await bridge.processMessage(gmStrikeMsg);
    expect(strikeRes.applied).toBe(1);
    expect(npc.system.attributes.hp.value).toBe(64);

    // 2. Spell card cached after a 15ms macrotask
    const gmSpellMsg: MockMessage = {
      id: "msg-gm-macro-spell",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: true,
          casterActorUuid: attacker.uuid,
          spellName: "Lightning Bolt",
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    setTimeout(() => {
      void cacheGmSpellSnapshot(
        gmSpellMsg.id,
        {
          spellName: "Lightning Bolt",
          outcomes: [
            {
              targetId: npcTok.id,
              targetUuid: npcTok.document.uuid,
              hidden: false,
              isNpc: true,
              affected: true,
              save: null,
              finalHpDamage: 14,
            },
          ],
        } as never,
        harness.runtime as never,
      );
    }, 15);
    const spellRes = await bridge.processMessage(gmSpellMsg);
    expect(spellRes.applied).toBe(1);
    expect(npc.system.attributes.hp.value).toBe(50);

    bridge.dispose();
  });

  it("blocks self-damage for unlinked synthetic tokens and redacted GM-cast spells matching caster.id", async () => {
    clearGmSnapshotCache();
    await resetGmWriter();
    const synthActorA = makeActor({
      id: "goblin-base",
      uuid: "Scene.scene-1.Token.tok-gob-a.Actor.goblin-base",
      type: "npc",
      hp: 30,
      ownership: { "gm-1": 3 },
    });
    const synthActorB = makeActor({
      id: "goblin-base",
      uuid: "Scene.scene-1.Token.tok-gob-b.Actor.goblin-base",
      type: "npc",
      hp: 30,
      ownership: { "gm-1": 3 },
    });
    const tokA = makeToken("tok-gob-a", synthActorA);
    const tokB = makeToken("tok-gob-b", synthActorB);

    const harness = createHarness({
      mode: "gm-only",
      showNpcDcAndAc: "gm-only",
      actors: [],
      tokens: [tokA, tokB],
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // 1. Unlinked synthetic token A attacking itself via message.speaker (no attackerActorUuid) -> self-damage blocked!
    const selfStrikeMsg: MockMessage = {
      id: "msg-synth-self",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      speaker: { scene: "scene-1", token: "tok-gob-a", actor: "goblin-base" } as MockMessage["speaker"],
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          targetTokenId: tokA.id,
          targetTokenUuid: tokA.document.uuid,
          resolution: {
            actionName: "Scimitar",
            targetTokenId: tokA.id,
            attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 8 }],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const selfRes = await bridge.processMessage(selfStrikeMsg);
    expect(selfRes.applied, JSON.stringify(selfRes)).toBe(0);
    expect(selfRes.decisions[0]?.reason, JSON.stringify(selfRes)).toBe("self-damage-requires-confirmation");
    expect(synthActorA.system.attributes.hp.value).toBe(30);

    // 2. Unlinked synthetic token A attacking DIFFERENT unlinked token B (same base actor ID) -> allowed!
    const crossStrikeMsg: MockMessage = {
      id: "msg-synth-other",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      speaker: { scene: "scene-1", token: "tok-gob-a", actor: "goblin-base" } as MockMessage["speaker"],
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          targetTokenId: tokB.id,
          targetTokenUuid: tokB.document.uuid,
          resolution: {
            actionName: "Scimitar",
            targetTokenId: tokB.id,
            attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 8 }],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const crossRes = await bridge.processMessage(crossStrikeMsg);
    expect(crossRes.applied).toBe(1);
    expect(synthActorB.system.attributes.hp.value).toBe(22);

    // 3. Redacted GM-cast spell omitting casterActorUuid and speaker.actor, snapshot caster.id matches synthetic target actor ID -> blocked!
    const redactedSpellMsg: MockMessage = {
      id: "msg-redacted-spell-self",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      flags: {
        "pf1-next": {
          type: "spell-cast",
          gmPrivacyMode: true,
          spellName: "Fireball",
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    await cacheGmSpellSnapshot(
      redactedSpellMsg.id,
      {
        spellName: "Fireball",
        caster: { id: "goblin-base" },
        outcomes: [
          {
            targetId: tokA.id,
            targetUuid: tokA.document.uuid,
            hidden: false,
            isNpc: true,
            affected: true,
            save: null,
            finalHpDamage: 12,
          },
        ],
      } as never,
      harness.runtime as never,
    );
    const redactedSpellRes = await bridge.processMessage(redactedSpellMsg);
    expect(redactedSpellRes.applied).toBe(0);
    expect(redactedSpellRes.decisions[0]?.reason).toBe("self-damage-requires-confirmation");
    expect(synthActorA.system.attributes.hp.value).toBe(30);

    // 4. PA-01: strike-attack with bare attackerActorUuid "Actor.goblin-base" AND speaker.token "tok-gob-a"
    //    hitting distinct unlinked token "tok-gob-b" MUST NOT false-positive as self-damage;
    //    hitting SAME token "tok-gob-a" (even when targetActorUuid lacks `.Actor.<id>`) MUST block!
    const bareAttackerCrossMsg: MockMessage = {
      id: "msg-synth-bare-cross",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      speaker: { scene: "scene-1", token: "tok-gob-a", actor: "goblin-base" } as MockMessage["speaker"],
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          attackerActorUuid: "Actor.goblin-base",
          targetTokenId: tokB.id,
          targetTokenUuid: tokB.document.uuid,
          resolution: {
            actionName: "Scimitar",
            targetTokenId: tokB.id,
            attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 5 }],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const bareCrossRes = await bridge.processMessage(bareAttackerCrossMsg);
    expect(bareCrossRes.applied).toBe(1);
    expect(synthActorB.system.attributes.hp.value).toBe(17);

    // Same token with bare attackerActorUuid + target actor missing `.uuid` (falls back to `Scene.scene-1.Token.tok-gob-a` or `Actor.goblin-base`)
    const synthActorNoUuid = makeActor({
      id: "goblin-base",
      uuid: "",
      type: "npc",
      hp: 30,
      ownership: { "gm-1": 3 },
    });
    const tokSameNoUuid = makeToken("tok-gob-nouuid", synthActorNoUuid);
    harness.runtime.canvas.tokens.placeables.push(tokSameNoUuid);
    const prevGet = harness.runtime.canvas.tokens.get;
    harness.runtime.canvas.tokens.get = (id: string) => (id === tokSameNoUuid.id ? tokSameNoUuid : prevGet(id));
    const prevUuid = harness.runtime.fromUuidSync;
    harness.runtime.fromUuidSync = vi.fn((uuid: string) => (uuid === tokSameNoUuid.document.uuid ? tokSameNoUuid : prevUuid(uuid)));

    const bareSelfSameTokenMsg: MockMessage = {
      id: "msg-synth-bare-self-token",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      speaker: { scene: "scene-1", token: tokSameNoUuid.id, actor: "goblin-base" } as MockMessage["speaker"],
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          attackerActorUuid: "Actor.goblin-base",
          targetTokenId: tokSameNoUuid.id,
          targetTokenUuid: tokSameNoUuid.document.uuid,
          resolution: {
            actionName: "Scimitar",
            targetTokenId: tokSameNoUuid.id,
            attacks: [{ index: 0, label: "Primary", hitStatus: "hit", finalHpDamage: 5 }],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const bareSelfRes = await bridge.processMessage(bareSelfSameTokenMsg);
    expect(bareSelfRes.applied).toBe(0);
    expect(bareSelfRes.decisions[0]?.reason).toBe("self-damage-requires-confirmation");
    expect(synthActorNoUuid.system.attributes.hp.value).toBe(30);

    // Clustered Shots variant also carries sourceSpeakerTokenId (no false positive on distinct unlinked token)
    const bareClusteredCrossMsg: MockMessage = {
      id: "msg-synth-bare-clustered-cross",
      author: { id: "gm-1", isGM: true },
      timestamp: 1_760_000_000_000,
      speaker: { scene: "scene-1", token: "tok-gob-a", actor: "goblin-base" } as MockMessage["speaker"],
      flags: {
        "pf1-next": {
          type: "strike-attack",
          gmPrivacyMode: false,
          attackerActorUuid: "Actor.goblin-base",
          targetTokenId: tokB.id,
          targetTokenUuid: tokB.document.uuid,
          resolution: {
            actionName: "Shortbow",
            targetTokenId: tokB.id,
            clusteredShotsApplied: true,
            hitCount: 2,
            clusteredDamage: { totalDamage: 4 },
            attacks: [
              { index: 0, hitStatus: "hit", finalHpDamage: 0 },
              { index: 1, hitStatus: "hit", finalHpDamage: 0 },
            ],
          },
        },
      },
      updateCalls: [],
      setFlagCalls: [],
      async update() { return true; },
      async setFlag() { return true; },
    };
    const clusteredCrossRes = await bridge.processMessage(bareClusteredCrossMsg);
    expect(clusteredCrossRes.applied).toBe(1);
    expect(synthActorB.system.attributes.hp.value).toBe(13);

    bridge.dispose();
  });

  it("prevents duplicate-receipt probing leaks and blocks Set/string whisper, Vanish, isVisible: false, and off-canvas hidden tokens", async () => {
    clearGmSnapshotCache();
    await resetGmWriter();
    const alicePc = makeActor({ id: "pc-zw-alice", type: "character", ownership: { "player-alice": 3 } });
    const npcVis = makeActor({ id: "npc-zw-vis", type: "npc", hp: 50 });
    const npcVanish = makeActor({ id: "npc-zw-vanish", type: "npc", hp: 50 });
    (npcVanish as unknown as { items: Array<Record<string, unknown>> }).items = [
      { type: "buff", name: "Vanish", active: true },
    ];
    const npcNotVis = makeActor({ id: "npc-zw-notvis", type: "npc", hp: 50 });
    const npcOffCanvas = makeActor({ id: "npc-zw-off", type: "npc", hp: 50 });

    const tokVis = makeToken("tok-zw-vis", npcVis);
    const tokVanish = makeToken("tok-zw-vanish", npcVanish);
    const tokNotVis = makeToken("tok-zw-notvis", npcNotVis);
    (tokNotVis as unknown as { isVisible: boolean }).isVisible = false;
    const tokOffCanvas = makeToken("tok-zw-off", npcOffCanvas, { hidden: true, sceneId: "scene-off" });

    const offSceneMap = new Map([
      ["scene-off", { id: "scene-off", tokens: new Map([[tokOffCanvas.id, tokOffCanvas]]) }],
    ]);

    const harness = createHarness({
      mode: "authenticated-owner",
      showNpcDcAndAc: "always",
      users: [
        { id: "gm-1", isGM: true, name: "GM" },
        { id: "player-alice", isGM: false, name: "Alice" },
        { id: "player-mallory", isGM: false, name: "Mallory" },
      ],
      actors: [alicePc, npcVis, npcVanish, npcNotVis, npcOffCanvas],
      tokens: [tokVis, tokVanish, tokNotVis],
      scenes: offSceneMap,
    });
    const bridge = registerAutoApplyBridge(harness.runtime);

    // 1. Pre-apply a message as Alice on a visible target, then probe it as Mallory -> MUST return sender-not-owner, NOT duplicate-receipt!
    const sharedMsg = makeStrikeMessage({
      id: "msg-probe-check",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVis,
      finalHpDamage: 10,
    });
    expect((await bridge.processMessage(sharedMsg)).applied).toBe(1);

    const malloryProbe = makeStrikeMessage({
      id: "msg-probe-check",
      authorId: "player-mallory",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVis,
      finalHpDamage: 10,
    });
    const probeRes = await bridge.processMessage(malloryProbe);
    expect(probeRes.applied).toBe(0);
    expect(probeRes.decisions[0]?.reason).toBe("sender-not-owner");

    // And Alice probing an already-applied HIDDEN/Vanish target -> MUST return target-hidden-zero-wire, NOT duplicate-receipt!
    const preAppliedHidden = makeStrikeMessage({
      id: "msg-probe-hidden",
      authorId: "gm-1",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVanish,
      finalHpDamage: 5,
    });
    expect((await bridge.processMessage(preAppliedHidden)).applied).toBe(1);
    const aliceProbeHidden = makeStrikeMessage({
      id: "msg-probe-hidden",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVanish,
      finalHpDamage: 5,
    });
    const hiddenProbeRes = await bridge.processMessage(aliceProbeHidden);
    expect(hiddenProbeRes.applied).toBe(0);
    expect(hiddenProbeRes.decisions[0]?.reason).toBe("target-hidden-zero-wire");

    // 2. Set whisper & non-empty string whisper override spoofed rollMode: "publicroll"
    const setWhisperMsg = makeStrikeMessage({
      id: "msg-whisper-set",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVis,
      finalHpDamage: 8,
      extraPf1Flags: { rollMode: "publicroll" },
    });
    (setWhisperMsg as unknown as { whisper: Set<string> }).whisper = new Set(["gm-1"]);
    expect((await bridge.processMessage(setWhisperMsg)).decisions[0]?.reason).toBe("target-hidden-zero-wire");

    const strWhisperMsg = makeStrikeMessage({
      id: "msg-whisper-str",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokVis,
      finalHpDamage: 8,
      extraPf1Flags: { rollMode: "publicroll" },
    });
    (strWhisperMsg as unknown as { whisper: string }).whisper = "gm-1";
    expect((await bridge.processMessage(strWhisperMsg)).decisions[0]?.reason).toBe("target-hidden-zero-wire");

    // 3. tok.isVisible === false -> target-hidden-zero-wire
    const notVisMsg = makeStrikeMessage({
      id: "msg-tok-not-visible",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokNotVis,
      finalHpDamage: 8,
    });
    expect((await bridge.processMessage(notVisMsg)).decisions[0]?.reason).toBe("target-hidden-zero-wire");
    expect(npcNotVis.system.attributes.hp.value).toBe(50);

    // 4. Off-canvas hidden scene token resolved via game.scenes.get(sceneId).tokens.get(tid) -> target-hidden-zero-wire
    const offCanvasMsg = makeStrikeMessage({
      id: "msg-off-canvas-hidden",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokOffCanvas,
      finalHpDamage: 8,
    });
    expect((await bridge.processMessage(offCanvasMsg)).decisions[0]?.reason).toBe("target-hidden-zero-wire");
    expect(npcOffCanvas.system.attributes.hp.value).toBe(50);

    // 5. PA-02: Off-canvas synthetic actor UUID where fromUuidSync returns the Actor directly
    //    (causing resolveTokenByRef to return `{ token: actor, actor }`) MUST still look up the
    //    TokenDocument in `game.scenes` and enforce hidden/disposition/isVisible/observed Zero-Wire!
    const synthOffActor = makeActor({
      id: "npc-off-synth",
      uuid: "Scene.scene-off.Token.tok-off-synth.Actor.npc-off-synth",
      type: "npc",
      hp: 50,
    });
    const tokOffSynth = makeToken("tok-off-synth", synthOffActor, { hidden: true, sceneId: "scene-off" });
    (tokOffSynth as unknown as { isVisible: boolean; observed: boolean }).isVisible = false;
    (tokOffSynth as unknown as { isVisible: boolean; observed: boolean }).observed = false;
    offSceneMap.get("scene-off")!.tokens.set(tokOffSynth.id, tokOffSynth);
    const origFromUuid = harness.runtime.fromUuidSync;
    harness.runtime.fromUuidSync = vi.fn((uuid: string) => (uuid === synthOffActor.uuid ? synthOffActor : origFromUuid(uuid)));

    const offCanvasSynthActorMsg = makeStrikeMessage({
      id: "msg-off-canvas-synth-actor-uuid",
      authorId: "player-alice",
      attackerActorUuid: alicePc.uuid,
      targetToken: tokOffSynth,
      finalHpDamage: 8,
      extraPf1Flags: {
        targetTokenUuid: synthOffActor.uuid,
      },
    });
    const pa02Res = await bridge.processMessage(offCanvasSynthActorMsg);
    expect(pa02Res.applied).toBe(0);
    expect(pa02Res.decisions[0]?.reason).toBe("target-hidden-zero-wire");
    expect(synthOffActor.system.attributes.hp.value).toBe(50);

    bridge.dispose();
  });

  it("clears pending hiddenOpReceipts on clean applyDamage false refusal while preserving pending on thrown errors", async () => {
    clearGmSnapshotCache();
    await resetGmWriter();
    const hiddenNpc = makeActor({ id: "npc-refuse-hidden", type: "npc", hp: 40 });
    const hiddenTok = makeToken("tok-refuse-hidden", hiddenNpc, { hidden: true });
    const harness = createHarness({
      mode: "gm-only",
      actors: [hiddenNpc],
      tokens: [hiddenTok],
    });

    const msgId = "msg-hidden-refuse";
    const opIdClean = buildCanonicalOpId({
      messageId: msgId,
      semanticAction: "apply-damage",
      attackIndex: 0,
      targetStorageKey: hiddenNpc.uuid,
    });
    const opIdThrow = buildCanonicalOpId({
      messageId: msgId,
      semanticAction: "apply-damage",
      attackIndex: 1,
      targetStorageKey: hiddenNpc.uuid,
    });

    // 1. Clean non-throwing refusal (`applyDamage` returns `false`): `"pending"` receipt MUST be removed so retry works!
    let mode: "refuse" | "throw" | "succeed" = "refuse";
    hiddenNpc.applyDamage = async (amount) => {
      if (mode === "refuse") return false;
      if (mode === "throw") throw new Error("network write interrupted");
      hiddenNpc.system.attributes.hp.value -= amount;
      return true;
    };

    const refuseRes = await handlePF1NextChatAction(
      {
        action: "applyDamageNext",
        targetId: hiddenTok.id,
        targetUuid: hiddenTok.document.uuid,
        attackIndex: 0,
        value: 10,
        ratio: 1,
        applyMode: "damage",
        conditionId: null,
        duration: null,
        opId: opIdClean,
        messageId: msgId,
        cardTimestamp: 1_760_000_000_000,
        isHiddenOrSecret: true,
        pinnedActors: [hiddenNpc],
      },
      harness.runtime as never,
    );
    expect(refuseRes.applied).toBe(false);
    expect(refuseRes.refusedCount).toBe(1);
    expect(checkHiddenOpReceiptEligibility(msgId, opIdClean, 1_760_000_000_000, harness.runtime as never)).toEqual({
      allowed: true,
      reason: "ok",
    });

    // Retry succeeds cleanly because pending was cleared!
    mode = "succeed";
    const retryOk = await handlePF1NextChatAction(
      {
        action: "applyDamageNext",
        targetId: hiddenTok.id,
        targetUuid: hiddenTok.document.uuid,
        attackIndex: 0,
        value: 10,
        ratio: 1,
        applyMode: "damage",
        conditionId: null,
        duration: null,
        opId: opIdClean,
        messageId: msgId,
        cardTimestamp: 1_760_000_000_000,
        isHiddenOrSecret: true,
        pinnedActors: [hiddenNpc],
      },
      harness.runtime as never,
    );
    expect(retryOk.applied).toBe(true);
    expect(hiddenNpc.system.attributes.hp.value).toBe(30);

    // 2. Thrown error: mutation outcome is uncertain -> `"pending"` receipt MUST stay intact (fail-closed)!
    mode = "throw";
    const throwRes = await handlePF1NextChatAction(
      {
        action: "applyDamageNext",
        targetId: hiddenTok.id,
        targetUuid: hiddenTok.document.uuid,
        attackIndex: 1,
        value: 10,
        ratio: 1,
        applyMode: "damage",
        conditionId: null,
        duration: null,
        opId: opIdThrow,
        messageId: msgId,
        cardTimestamp: 1_760_000_000_000,
        isHiddenOrSecret: true,
        pinnedActors: [hiddenNpc],
      },
      harness.runtime as never,
    );
    expect(throwRes.applied).toBe(false);
    expect(checkHiddenOpReceiptEligibility(msgId, opIdThrow, 1_760_000_000_000, harness.runtime as never)).toEqual({
      allowed: false,
      reason: "pending-reconciliation",
    });

    mode = "succeed";
    const blockedRetry = await handlePF1NextChatAction(
      {
        action: "applyDamageNext",
        targetId: hiddenTok.id,
        targetUuid: hiddenTok.document.uuid,
        attackIndex: 1,
        value: 10,
        ratio: 1,
        applyMode: "damage",
        conditionId: null,
        duration: null,
        opId: opIdThrow,
        messageId: msgId,
        cardTimestamp: 1_760_000_000_000,
        isHiddenOrSecret: true,
        pinnedActors: [hiddenNpc],
      },
      harness.runtime as never,
    );
    expect(blockedRetry.applied).toBe(false);
    expect(blockedRetry.pendingReconcileCount).toBe(1);
    expect(hiddenNpc.system.attributes.hp.value).toBe(30);
  });
});
