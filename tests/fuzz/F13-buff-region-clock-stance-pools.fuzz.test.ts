import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

import {
  SECONDS_PER_ROUND,
  BuffClockManager,
  type BuffExpiryTiming,
} from "../../module/combat-next/buff-clock-manager";
import {
  CANONICAL_STANCE_RESOURCE_TRANSACTIONS,
  evaluateResourcePoolTransaction,
  evaluateStanceMutualExclusion,
  evaluateTurnStartModeTicks,
  normalizeResourcePoolTransaction,
} from "../../module/combat-next/class-actions-engine";
import {
  createPlacedAreaEffectRegionData,
} from "../../module/combat-next/demoralize-and-area-effects";
import {
  buildCombatAnchor,
  expireAllActorEffects,
  expireCasterAnchoredEffects,
  expireSpellRegions,
  processActorCombatTurnEnd,
  processActorCombatTurnStart,
} from "../../module/combat-next/foundry-clock-bridge.mjs";
import {
  collectTokenAuraSources,
} from "../../module/ux-next/canvas/foundry-aura-bridge.mjs";
import { assertAsyncFuzz, assertFuzz } from "./_fuzz-config";

const FILE_HINT = "tests/fuzz/F13-buff-region-clock-stance-pools.fuzz.test.ts";

/* ========================================================================== */
/*  Shared Helpers & Mock Builders                                            */
/* ========================================================================== */

interface MockCombatant {
  id: string;
  actorId: string;
  tokenId: string;
  initiative: number;
  actor: MockFoundryActor;
}

interface MockEffect {
  id: string;
  parent?: any;
  flags: Record<string, any>;
}

interface MockItem {
  id: string;
  name: string;
  type: string;
  parent?: any;
  system: Record<string, any>;
  flags?: Record<string, any>;
}

interface MockFoundryActor {
  id: string;
  uuid: string;
  name: string;
  type: string;
  hasPlayerOwner: boolean;
  isToken: boolean;
  statuses: Set<string>;
  classes: Record<string, { level: number }>;
  system: {
    attributes: { hp: { value: number; max: number; temp: number; nonlethal: number } };
    abilities: { con: { total: number; mod: number }; cha: { total: number; mod: number } };
    details: { level: { value: number } };
    traits: { regen: string; fastHealing: string };
  };
  flags: Record<string, any>;
  effects: MockEffect[];
  items: MockItem[];
  itemTypes: { buff: MockItem[] };
  itemTrackerEffects: MockEffect[];
  allApplicableEffects: () => MockEffect[];
  getActiveTokens: () => any[];
  update: (patch: Record<string, any>) => Promise<any>;
  updateEmbeddedDocuments: (embeddedName: string, updates: Array<Record<string, any>>) => Promise<any>;
  deleteEmbeddedDocuments: (embeddedName: string, ids: string[]) => Promise<any>;
  expireActiveEffects: () => Promise<any>;
  setConditions: (...args: any[]) => Promise<any>;
  setCondition: (...args: any[]) => Promise<any>;
  deletedEffectIds: string[];
  deactivatedBuffIds: string[];
  mutationCount: number;
  lastUpdateEmbeddedItemsBatches: Array<Array<Record<string, any>>>;
}

interface MockRegionDoc {
  id: string;
  name: string;
  flags: Record<string, any>;
  delete: () => Promise<boolean>;
}

interface MockScene {
  id: string;
  regions: MockRegionDoc[];
  tokens: Array<{ id: string; actor: MockFoundryActor }>;
  deleteEmbeddedDocuments: (embeddedName: string, ids: string[]) => Promise<any>;
  deletedRegionIds: string[];
  mutationCount: number;
}

function applyDotPatch(target: Record<string, any>, patch: Record<string, any>): void {
  for (const [rawKey, val] of Object.entries(patch)) {
    const parts = rawKey.split(".");
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      if (!cursor[seg] || typeof cursor[seg] !== "object") {
        cursor[seg] = {};
      }
      cursor = cursor[seg];
    }
    const leaf = parts[parts.length - 1]!;
    if (leaf.startsWith("-=")) {
      delete cursor[leaf.slice(2)];
    } else {
      cursor[leaf] = val;
    }
  }
}

function createStatefulMockActor(
  id: string,
  opts: {
    name?: string;
    uuid?: string;
    items?: MockItem[];
    activeStances?: string[];
    classes?: Record<string, { level: number }>;
  } = {},
): MockFoundryActor {
  const actor: MockFoundryActor = {
    id,
    uuid: opts.uuid ?? `Actor.${id}`,
    name: opts.name ?? id,
    type: "character",
    hasPlayerOwner: true,
    isToken: false,
    statuses: new Set(),
    classes: opts.classes ?? { bard: { level: 7 }, skald: { level: 7 }, barbarian: { level: 7 } },
    system: {
      attributes: { hp: { value: 60, max: 60, temp: 0, nonlethal: 0 } },
      abilities: { con: { total: 14, mod: 2 }, cha: { total: 16, mod: 3 } },
      details: { level: { value: 7 } },
      traits: { regen: "", fastHealing: "" },
    },
    flags: {
      "pf1-next": {
        ...(opts.activeStances ? { activeStances: [...opts.activeStances] } : {}),
      },
    },
    effects: [],
    items: (opts.items ?? []).map((it) => ({ ...it, system: structuredClone(it.system) })),
    get itemTypes() {
      return { buff: this.items.filter((i) => i.type === "buff") };
    },
    itemTrackerEffects: [],
    allApplicableEffects() {
      return [...this.effects, ...this.itemTrackerEffects];
    },
    getActiveTokens: () => [],
    deletedEffectIds: [],
    deactivatedBuffIds: [],
    mutationCount: 0,
    lastUpdateEmbeddedItemsBatches: [],
    update: vi.fn(async function (this: MockFoundryActor, patch: Record<string, any>) {
      this.mutationCount += 1;
      applyDotPatch(this as unknown as Record<string, any>, patch);
      return this;
    }),
    updateEmbeddedDocuments: vi.fn(async function (
      this: MockFoundryActor,
      embeddedName: string,
      updates: Array<Record<string, any>>,
    ) {
      this.mutationCount += 1;
      if (embeddedName === "Item") {
        this.lastUpdateEmbeddedItemsBatches.push(updates.map((u) => ({ ...u })));
        for (const upd of updates) {
          const item = this.items.find((i) => i.id === upd._id);
          if (!item) continue;
          const patchCopy = { ...upd };
          delete patchCopy._id;
          applyDotPatch(item as unknown as Record<string, any>, patchCopy);
          if (item.type === "buff" && upd["system.active"] === false) {
            this.deactivatedBuffIds.push(item.id);
          }
        }
      }
      return updates;
    }),
    deleteEmbeddedDocuments: vi.fn(async function (
      this: MockFoundryActor,
      embeddedName: string,
      ids: string[],
    ) {
      this.mutationCount += 1;
      if (embeddedName === "ActiveEffect") {
        for (const effId of ids) {
          this.deletedEffectIds.push(effId);
        }
        const idSet = new Set(ids);
        this.effects = this.effects.filter((e) => !idSet.has(e.id));
      }
      return ids;
    }),
    expireActiveEffects: vi.fn(async () => undefined),
    setConditions: vi.fn(async () => undefined),
    setCondition: vi.fn(async () => undefined),
  };
  for (const item of actor.items) {
    item.parent = actor;
  }
  return actor;
}

function createStatefulMockScene(id: string, tokens: Array<{ id: string; actor: MockFoundryActor }>): MockScene {
  const scene: MockScene = {
    id,
    regions: [],
    tokens,
    deletedRegionIds: [],
    mutationCount: 0,
    deleteEmbeddedDocuments: vi.fn(async function (
      this: MockScene,
      embeddedName: string,
      ids: string[],
    ) {
      this.mutationCount += 1;
      if (embeddedName === "Region") {
        for (const regId of ids) {
          this.deletedRegionIds.push(regId);
        }
        const idSet = new Set(ids);
        this.regions = this.regions.filter((r) => !idSet.has(r.id));
      }
      return ids;
    }),
  };
  return scene;
}

function sortCombatantsInPlace(combatants: MockCombatant[]): void {
  const originalIdx = new Map(combatants.map((c, idx) => [c.id, idx]));
  combatants.sort((a, b) => {
    if (b.initiative !== a.initiative) return b.initiative - a.initiative;
    return (originalIdx.get(a.id) ?? 0) - (originalIdx.get(b.id) ?? 0);
  });
}

/* ========================================================================== */
/*  Suite 1: BuffClockManager Stateful Property Model (Exact Expiry Timing)   */
/* ========================================================================== */

interface BuffShadow {
  id: string;
  casterId: string;
  targetId: string;
  timing: BuffExpiryTiming;
  permanent: boolean;
  expiresOnRound: number | null;
  expiresAtSeconds: number | null;
  originInitiative: number | null;
}

interface ClockModel {
  actors: readonly string[];
  order: string[];
  scores: Record<string, number>;
  activeTurnIndex: number;
  round: number;
  worldTime: number;
  nextBuffSeq: number;
  buffs: Map<string, BuffShadow>;
}

function shouldBuffExpireOnTurnStart(
  buff: BuffShadow,
  actorId: string,
  round: number,
  worldTime: number,
  order: readonly string[],
  scores: Readonly<Record<string, number>>,
): boolean {
  if (buff.permanent) return false;
  if (buff.timing === "target-turn-end") return false;
  const ownerId = buff.timing === "target-turn-start" ? buff.targetId : buff.casterId;
  const isOwnerTurn = ownerId === actorId;
  const ownerInCombat = order.includes(ownerId);
  const activeInit = scores[actorId];

  if (buff.timing === "caster-turn-start" && buff.expiresOnRound !== null) {
    if (round > buff.expiresOnRound) return true;
    if (round === buff.expiresOnRound) {
      if (buff.originInitiative !== null && typeof activeInit === "number") {
        if (activeInit < buff.originInitiative) return true;
        if (activeInit === buff.originInitiative) {
          const casterCurInit = scores[buff.casterId];
          return isOwnerTurn || (typeof casterCurInit === "number" && casterCurInit !== buff.originInitiative);
        }
        return false;
      }
      return isOwnerTurn;
    }
    return false;
  }

  if (isOwnerTurn) {
    if (buff.expiresOnRound !== null) return round >= buff.expiresOnRound;
    if (buff.expiresAtSeconds !== null) return worldTime >= buff.expiresAtSeconds;
    return false;
  }

  if (!ownerInCombat && buff.expiresAtSeconds !== null) {
    return worldTime >= buff.expiresAtSeconds;
  }

  return false;
}

function shouldBuffExpireOnTurnEnd(
  buff: BuffShadow,
  endingActorId: string,
  round: number,
  worldTime: number,
): boolean {
  if (buff.permanent) return false;
  if (buff.timing !== "target-turn-end" || buff.targetId !== endingActorId) return false;
  if (buff.expiresOnRound !== null) return round >= buff.expiresOnRound;
  if (buff.expiresAtSeconds !== null) return worldTime >= buff.expiresAtSeconds;
  return false;
}

class ClockAddBuffCmd implements fc.Command<ClockModel, BuffClockManager> {
  constructor(
    private readonly casterIdx: number,
    private readonly targetIdx: number,
    private readonly rounds: number,
    private readonly timing: BuffExpiryTiming,
    private readonly permanent: boolean,
  ) {}

  check(): boolean {
    return true;
  }

  run(m: ClockModel, r: BuffClockManager): void {
    const casterId = m.actors[this.casterIdx % m.actors.length]!;
    const targetId = m.actors[this.targetIdx % m.actors.length]!;
    const id = `buff_${m.nextBuffSeq++}`;

    const added = r.addBuff({
      id,
      name: `Spell ${id}`,
      casterId,
      targetId,
      expiryTiming: this.timing,
      duration: this.permanent
        ? { kind: "permanent" }
        : { kind: "fixed-rounds", rounds: this.rounds },
    });

    m.buffs.set(id, {
      id,
      casterId,
      targetId,
      timing: this.timing,
      permanent: this.permanent,
      expiresOnRound: this.permanent ? null : m.round + this.rounds,
      expiresAtSeconds: this.permanent ? null : m.worldTime + this.rounds * SECONDS_PER_ROUND,
      originInitiative: typeof m.scores[casterId] === "number" ? m.scores[casterId]! : null,
    });

    expect(added.originInitiative).toBe(m.buffs.get(id)!.originInitiative);
    expect(added.expiresOnRound).toBe(m.buffs.get(id)!.expiresOnRound);
    expect(added.expiresAtSeconds).toBe(m.buffs.get(id)!.expiresAtSeconds);
  }

  toString(): string {
    return `AddBuff(c=${this.casterIdx},t=${this.targetIdx},r=${this.rounds},${this.timing},perm=${this.permanent})`;
  }
}

class ClockAdvanceTurnCmd implements fc.Command<ClockModel, BuffClockManager> {
  check(): boolean {
    return true;
  }

  run(m: ClockModel, r: BuffClockManager): void {
    const expectedExpired = new Set<string>();
    const departingActor = m.order[m.activeTurnIndex];
    if (departingActor) {
      for (const [id, b] of m.buffs) {
        if (shouldBuffExpireOnTurnEnd(b, departingActor, m.round, m.worldTime)) {
          expectedExpired.add(id);
        }
      }
      for (const id of expectedExpired) m.buffs.delete(id);
    }

    m.activeTurnIndex += 1;
    if (m.activeTurnIndex >= m.order.length) {
      m.activeTurnIndex = 0;
      m.round += 1;
      m.worldTime += SECONDS_PER_ROUND;
    }

    const incomingActor = m.order[m.activeTurnIndex]!;
    const startExpired: string[] = [];
    for (const [id, b] of m.buffs) {
      if (shouldBuffExpireOnTurnStart(b, incomingActor, m.round, m.worldTime, m.order, m.scores)) {
        startExpired.push(id);
        expectedExpired.add(id);
      }
    }
    for (const id of startExpired) m.buffs.delete(id);

    const res = r.advanceCombatTurn();

    expect(r.round).toBe(m.round);
    expect(r.worldTimeSeconds).toBe(m.worldTime);
    expect(r.activeActorId).toBe(incomingActor);

    const actualExpiredIds = new Set(res.expiredBuffs.map((b) => b.id));
    expect(actualExpiredIds).toEqual(expectedExpired);

    const remainingIds = new Set(r.buffs.map((b) => b.id));
    expect(remainingIds).toEqual(new Set(m.buffs.keys()));

    // Invariant: no caster-turn-start buff lingers past its expiry round
    for (const b of r.buffs) {
      if (b.durationKind === "permanent") continue;
      if (b.expiryTiming === "caster-turn-start" && b.expiresOnRound !== null) {
        expect(r.round).toBeLessThanOrEqual(b.expiresOnRound);
      }
    }
  }

  toString(): string {
    return "AdvanceTurn()";
  }
}

class ClockDelayReadyCmd implements fc.Command<ClockModel, BuffClockManager> {
  constructor(
    private readonly actorIdx: number,
    private readonly newInit: number,
  ) {}

  check(): boolean {
    return true;
  }

  run(m: ClockModel, r: BuffClockManager): void {
    const actorId = m.actors[this.actorIdx % m.actors.length]!;
    const activeBefore = m.order[m.activeTurnIndex] ?? null;

    m.scores[actorId] = this.newInit;
    const baseOrder = [...m.order];
    m.order.sort((a, b) => {
      const sa = m.scores[a] ?? -Infinity;
      const sb = m.scores[b] ?? -Infinity;
      if (sb !== sa) return sb - sa;
      return baseOrder.indexOf(a) - baseOrder.indexOf(b);
    });
    m.activeTurnIndex = activeBefore ? Math.max(0, m.order.indexOf(activeBefore)) : m.activeTurnIndex;

    const originsBefore = new Map(r.buffs.map((b) => [b.id, b.originInitiative]));
    r.updateInitiative(actorId, this.newInit);

    expect(r.state.initiativeOrder).toEqual(m.order);
    expect(r.activeActorId).toBe(m.order[m.activeTurnIndex]);
    // CRB p. 178: Delay/Ready NEVER mutates existing buffs' originInitiative!
    for (const b of r.buffs) {
      expect(b.originInitiative).toBe(originsBefore.get(b.id));
    }
  }

  toString(): string {
    return `DelayReady(a=${this.actorIdx},init=${this.newInit})`;
  }
}

class ClockWorldTimeJumpCmd implements fc.Command<ClockModel, BuffClockManager> {
  constructor(private readonly deltaSeconds: number) {}

  check(): boolean {
    return true;
  }

  run(m: ClockModel, r: BuffClockManager): void {
    const expectedExpired = new Set<string>();
    if (this.deltaSeconds > 0) {
      m.worldTime += this.deltaSeconds;
      m.round += Math.floor(this.deltaSeconds / SECONDS_PER_ROUND);
      for (const [id, b] of m.buffs) {
        if (!b.permanent && b.expiresAtSeconds !== null && m.worldTime >= b.expiresAtSeconds) {
          expectedExpired.add(id);
        }
      }
      for (const id of expectedExpired) m.buffs.delete(id);
    }

    const res = r.advanceWorldTime({ seconds: this.deltaSeconds });
    expect(r.worldTimeSeconds).toBe(m.worldTime);
    expect(r.round).toBe(m.round);
    expect(new Set(res.expiredBuffs.map((b) => b.id))).toEqual(expectedExpired);
    expect(new Set(r.buffs.map((b) => b.id))).toEqual(new Set(m.buffs.keys()));

    // Idempotency: zero-delta worldTime jump expires nothing
    const repeat = r.advanceWorldTime({ seconds: 0 });
    expect(repeat.expiredBuffs).toHaveLength(0);
  }

  toString(): string {
    return `WorldTimeJump(${this.deltaSeconds}s)`;
  }
}

/* ========================================================================== */
/*  Suite 2: Foundry Clock Bridge Stateful Model (Regions, Effects, GM, Idem) */
/* ========================================================================== */

interface RegionTracker {
  id: string;
  kind: "spellClock" | "spellRegion";
  casterCombatantId: string;
  casterTokenId: string;
  casterActorUuid: string;
  originCombatId: string | null;
  originInitiative: number | null;
  expiresOnRound: number;
  expiresAtWorldTime: number;
}

interface BridgeModel {
  combatId: string;
  inCombat: boolean;
  round: number;
  turn: number;
  worldTime: number;
  combatants: Array<{
    id: string;
    tokenId: string;
    actorUuid: string;
    initiative: number;
  }>;
  regions: Map<string, RegionTracker>;
  casterEffects: Map<string, {
    id: string;
    targetActorId: string;
    casterCombatantId: string;
    casterTokenId: string;
    casterActorUuid: string;
    originInitiative: number;
    expiresOnRound: number;
    isItemBuff: boolean;
  }>;
  offSceneTimedEffects: Map<string, { id: string; expiresAtWorldTime: number }>;
  nextSeq: number;
}

interface BridgeReal {
  combat: {
    id: string;
    started: boolean;
    round: number;
    turn: number;
    combatants: MockCombatant[];
    readonly combatant: MockCombatant | null;
  };
  scene: MockScene;
  actors: MockFoundryActor[];
  offSceneActor: MockFoundryActor;
  gameObj: {
    user: { isActiveGM: boolean };
    time: { worldTime: number };
    combat: any;
    combats: any[];
    actors: MockFoundryActor[];
    scenes: MockScene[];
    settings: { get: () => boolean };
  };
  canvasObj: { scene: MockScene };
  ChatMessageClass: { create: (data: any) => Promise<any>; getWhisperRecipients: () => Array<{ id: string }> };
}

function shouldCombatAnchoredExpireOnTurnStart(
  item: {
    originInitiative: number | null;
    expiresOnRound: number;
    casterCombatantId: string;
    casterTokenId: string;
    casterActorUuid: string;
  },
  active: { id: string; tokenId: string; actorUuid: string; initiative: number },
  round: number,
  allCombatants: ReadonlyArray<{ id: string; initiative: number }>,
): boolean {
  if (round > item.expiresOnRound) return true;
  if (round < item.expiresOnRound) return false;
  const isCasterTurn = active.id === item.casterCombatantId || active.tokenId === item.casterTokenId;
  if (item.originInitiative !== null) {
    if (active.initiative < item.originInitiative) return true;
    if (active.initiative === item.originInitiative) {
      if (isCasterTurn) return true;
      const casterCmb = allCombatants.find((c) => c.id === item.casterCombatantId);
      if (casterCmb && casterCmb.initiative !== item.originInitiative) return true;
      return false;
    }
    return false;
  }
  return isCasterTurn;
}

function assertNoDuplicateDeletions(ids: readonly string[]): void {
  expect(new Set(ids).size).toBe(ids.length);
}

class BridgePlaceRegionCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(
    private readonly casterIdx: number,
    private readonly durationRounds: number,
    private readonly kind: "spellClock" | "spellRegion",
    private readonly stampOriginInit: boolean,
  ) {}

  check(m: Readonly<BridgeModel>): boolean {
    return m.inCombat && m.regions.size < 6;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const caster = m.combatants[this.casterIdx % m.combatants.length]!;
    const id = `reg_${m.nextSeq++}`;
    const expiresOnRound = m.round + this.durationRounds;
    const expiresAtWorldTime = m.worldTime + this.durationRounds * SECONDS_PER_ROUND;
    const originInit = this.stampOriginInit ? caster.initiative : null;

    let regDoc: MockRegionDoc;
    if (this.kind === "spellClock") {
      const payload = createPlacedAreaEffectRegionData({
        name: `Placed Aura ${id}`,
        slug: `aura-${id}`,
        kind: "persistent-aura",
        originPx: { x: 200, y: 200 },
        radiusFt: 20,
        durationRounds: this.durationRounds,
        currentRound: m.round,
        worldTimeSeconds: m.worldTime,
        casterActorUuid: caster.actorUuid,
        casterTokenId: caster.tokenId,
      });
      const spellClockFlag: Record<string, any> = {
        ...payload.flags["pf1-next"].spellClock,
        ...(originInit !== null ? { originInitiative: originInit } : {}),
      };
      regDoc = {
        id,
        name: payload.name,
        flags: {
          "pf1-next": {
            ...payload.flags["pf1-next"],
            spellClock: spellClockFlag,
          },
        },
        delete: vi.fn(async () => {
          r.scene.deletedRegionIds.push(id);
          r.scene.regions = r.scene.regions.filter((reg) => reg.id !== id);
          return true;
        }),
      };
    } else {
      regDoc = {
        id,
        name: `Spell Region ${id}`,
        flags: {
          "pf1-next": {
            spellRegion: true,
            casterActorUuid: caster.actorUuid,
            casterAnchor: buildCombatAnchor({
              combatantId: caster.id,
              tokenId: caster.tokenId,
              actorUuid: caster.actorUuid,
            }),
            originCombatId: m.combatId,
            originInitiative: originInit,
            created: m.worldTime,
            duration: this.durationRounds * SECONDS_PER_ROUND,
            expiresAtWorldTime,
            expiresOnRound,
            expiryTiming: "caster-turn-start",
          },
        },
        delete: vi.fn(async () => {
          r.scene.deletedRegionIds.push(id);
          r.scene.regions = r.scene.regions.filter((reg) => reg.id !== id);
          return true;
        }),
      };
    }

    r.scene.regions.push(regDoc);
    m.regions.set(id, {
      id,
      kind: this.kind,
      casterCombatantId: caster.id,
      casterTokenId: caster.tokenId,
      casterActorUuid: caster.actorUuid,
      originCombatId: this.kind === "spellRegion" ? m.combatId : null,
      originInitiative: originInit,
      expiresOnRound,
      expiresAtWorldTime,
    });
  }

  toString(): string {
    return `PlaceRegion(${this.kind},c=${this.casterIdx},dur=${this.durationRounds},init=${this.stampOriginInit})`;
  }
}

class BridgeAddBuffCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(
    private readonly casterIdx: number,
    private readonly targetIdx: number,
    private readonly durationRounds: number,
    private readonly isItemBuff: boolean,
  ) {}

  check(m: Readonly<BridgeModel>): boolean {
    return m.inCombat && m.casterEffects.size < 6;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const caster = m.combatants[this.casterIdx % m.combatants.length]!;
    const targetCmb = m.combatants[this.targetIdx % m.combatants.length]!;
    const targetActor = r.actors.find((a) => a.uuid === targetCmb.actorUuid)!;
    const id = `eff_${m.nextSeq++}`;
    const expiresOnRound = m.round + this.durationRounds;
    const flags = {
      "pf1-next": {
        expiryTiming: "caster-turn-start",
        casterActorUuid: caster.actorUuid,
        casterAnchor: buildCombatAnchor({
          combatantId: caster.id,
          tokenId: caster.tokenId,
          actorUuid: caster.actorUuid,
        }),
        originCombatId: m.combatId,
        originInitiative: caster.initiative,
        expiresOnRound,
        expiresAtWorldTime: m.worldTime + this.durationRounds * SECONDS_PER_ROUND,
      },
    };

    if (this.isItemBuff) {
      const buffItem: MockItem = {
        id,
        name: `Buff ${id}`,
        type: "buff",
        parent: targetActor,
        system: { active: true, duration: { units: "round", value: String(this.durationRounds) } },
        flags,
      };
      targetActor.items.push(buffItem);
      targetActor.itemTrackerEffects.push({
        id: `ae_${id}`,
        parent: buffItem,
        flags,
      });
    } else {
      targetActor.effects.push({
        id,
        parent: targetActor,
        flags,
      });
    }

    m.casterEffects.set(id, {
      id,
      targetActorId: targetActor.id,
      casterCombatantId: caster.id,
      casterTokenId: caster.tokenId,
      casterActorUuid: caster.actorUuid,
      originInitiative: caster.initiative,
      expiresOnRound,
      isItemBuff: this.isItemBuff,
    });
  }

  toString(): string {
    return `AddBuff(c=${this.casterIdx},t=${this.targetIdx},dur=${this.durationRounds},item=${this.isItemBuff})`;
  }
}

class BridgeAddOffSceneBuffCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(private readonly durationSeconds: number) {}

  check(m: Readonly<BridgeModel>): boolean {
    return m.offSceneTimedEffects.size < 4;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const id = `off_${m.nextSeq++}`;
    const expiresAtWorldTime = m.worldTime + this.durationSeconds;
    r.offSceneActor.effects.push({
      id,
      parent: r.offSceneActor,
      flags: { "pf1-next": { expiresAtWorldTime } },
    });
    m.offSceneTimedEffects.set(id, { id, expiresAtWorldTime });
  }

  toString(): string {
    return `AddOffSceneBuff(${this.durationSeconds}s)`;
  }
}

class BridgeAdvanceTurnCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  check(m: Readonly<BridgeModel>): boolean {
    return m.inCombat;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    m.turn += 1;
    let wrapped = false;
    if (m.turn >= m.combatants.length) {
      m.turn = 0;
      m.round += 1;
      m.worldTime += SECONDS_PER_ROUND;
      wrapped = true;
    }

    r.combat.turn = m.turn;
    r.combat.round = m.round;
    r.gameObj.time.worldTime = m.worldTime;

    // 1. When round wraps, Foundry fires `updateWorldTime` (+6s) BEFORE turnStart!
    // Combat-anchored regions and in-combat actor effects MUST NOT expire prematurely here,
    // while off-scene actor effects with elapsed expiresAtWorldTime MUST expire!
    if (wrapped) {
      await expireAllActorEffects({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        event: "time",
        worldTime: m.worldTime,
        worldTimeDelta: SECONDS_PER_ROUND,
      });
      await expireSpellRegions({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        event: "time",
        worldTime: m.worldTime,
      });

      // Off-scene timed effects expire on worldTime
      for (const [id, eff] of [...m.offSceneTimedEffects]) {
        if (m.worldTime >= eff.expiresAtWorldTime) {
          m.offSceneTimedEffects.delete(id);
        }
      }
      expect(new Set(r.offSceneActor.effects.map((e) => e.id))).toEqual(new Set(m.offSceneTimedEffects.keys()));
      // ALL combat-anchored regions MUST still be alive before the incoming combatant's turnStart!
      expect(new Set(r.scene.regions.map((reg) => reg.id))).toEqual(new Set(m.regions.keys()));
    }

    // 2. Incoming combatant's turn start
    const active = m.combatants[m.turn]!;
    const activeActor = r.actors.find((a) => a.uuid === active.actorUuid)!;
    await processActorCombatTurnStart(activeActor, {
      combat: r.combat,
      worldTime: m.worldTime,
      round: m.round,
      activeCombatantId: active.id,
      activeTokenId: active.tokenId,
      activeActorUuid: active.actorUuid,
      activeInitiative: active.initiative,
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      ChatMessageClass: r.ChatMessageClass,
    });

    // Update shadow model for regions & caster-anchored effects
    for (const [id, reg] of [...m.regions]) {
      if (shouldCombatAnchoredExpireOnTurnStart(reg, active, m.round, m.combatants)) {
        m.regions.delete(id);
      }
    }
    for (const [id, eff] of [...m.casterEffects]) {
      if (shouldCombatAnchoredExpireOnTurnStart(eff, active, m.round, m.combatants)) {
        m.casterEffects.delete(id);
      }
    }

    // Exact match: neither early nor lingering!
    expect(new Set(r.scene.regions.map((reg) => reg.id))).toEqual(new Set(m.regions.keys()));
    assertNoDuplicateDeletions(r.scene.deletedRegionIds);

    for (const actor of r.actors) {
      const expectedDirectIds = new Set(
        [...m.casterEffects.values()]
          .filter((e) => e.targetActorId === actor.id && !e.isItemBuff)
          .map((e) => e.id),
      );
      expect(new Set(actor.effects.map((e) => e.id))).toEqual(expectedDirectIds);
      assertNoDuplicateDeletions(actor.deletedEffectIds);

      const expectedActiveBuffIds = new Set(
        [...m.casterEffects.values()]
          .filter((e) => e.targetActorId === actor.id && e.isItemBuff)
          .map((e) => e.id),
      );
      const actualActiveBuffIds = new Set(
        actor.items.filter((i) => i.type === "buff" && i.system.active === true).map((i) => i.id),
      );
      expect(actualActiveBuffIds).toEqual(expectedActiveBuffIds);
      assertNoDuplicateDeletions(actor.deactivatedBuffIds);
    }
  }

  toString(): string {
    return "BridgeAdvanceTurn()";
  }
}

class BridgeDelayReadyCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(
    private readonly combatantIdx: number,
    private readonly newInit: number,
  ) {}

  check(m: Readonly<BridgeModel>): boolean {
    return m.inCombat;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const activeIdBefore = m.combatants[m.turn]!.id;
    const target = m.combatants[this.combatantIdx % m.combatants.length]!;
    target.initiative = this.newInit;
    const realTarget = r.combat.combatants.find((c) => c.id === target.id)!;
    realTarget.initiative = this.newInit;

    const origIdx = new Map(m.combatants.map((c, idx) => [c.id, idx]));
    m.combatants.sort((a, b) => {
      if (b.initiative !== a.initiative) return b.initiative - a.initiative;
      return (origIdx.get(a.id) ?? 0) - (origIdx.get(b.id) ?? 0);
    });
    sortCombatantsInPlace(r.combat.combatants);

    m.turn = Math.max(0, m.combatants.findIndex((c) => c.id === activeIdBefore));
    r.combat.turn = m.turn;

    // CRB p. 178: If a Delay/Ready initiative change moves either the active combatant
    // or a buff's caster across `originInitiative` on the expiry round, reconcile expiry
    // immediately so the real bridge and shadow model remain synchronized before any rerun.
    const active = m.combatants[m.turn]!;
    await expireCasterAnchoredEffects(active.actorUuid, {
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: r.combat,
      worldTime: m.worldTime,
      round: m.round,
      activeCombatantId: active.id,
      activeTokenId: active.tokenId,
      activeInitiative: active.initiative,
    });
    await expireSpellRegions({
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: r.combat,
      activeCasterActorUuid: active.actorUuid,
      activeCombatantId: active.id,
      activeTokenId: active.tokenId,
      activeInitiative: active.initiative,
      round: m.round,
      event: "turnStart",
      worldTime: m.worldTime,
    });
    for (const [id, reg] of [...m.regions]) {
      if (shouldCombatAnchoredExpireOnTurnStart(reg, active, m.round, m.combatants)) {
        m.regions.delete(id);
      }
    }
    for (const [id, eff] of [...m.casterEffects]) {
      if (shouldCombatAnchoredExpireOnTurnStart(eff, active, m.round, m.combatants)) {
        m.casterEffects.delete(id);
      }
    }
  }

  toString(): string {
    return `BridgeDelayReady(c=${this.combatantIdx},init=${this.newInit})`;
  }
}

class BridgeRerunIdempotencyCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  check(): boolean {
    return true;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const regDeletedBefore = r.scene.deletedRegionIds.length;
    const effDeletedBefore = r.actors.map((a) => a.deletedEffectIds.length);
    const buffDeactBefore = r.actors.map((a) => a.deactivatedBuffIds.length);
    const offSceneBefore = r.offSceneActor.deletedEffectIds.length;

    await expireAllActorEffects({
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: m.inCombat ? r.combat : null,
      event: "time",
      worldTime: m.worldTime,
    });
    await expireSpellRegions({
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: m.inCombat ? r.combat : null,
      event: "time",
      worldTime: m.worldTime,
    });

    if (m.inCombat) {
      const active = m.combatants[m.turn]!;
      const activeActor = r.actors.find((a) => a.uuid === active.actorUuid)!;
      const expiredEffects = await expireCasterAnchoredEffects(active.actorUuid, {
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        worldTime: m.worldTime,
        round: m.round,
        activeCombatantId: active.id,
        activeTokenId: active.tokenId,
        activeInitiative: active.initiative,
      });
      const expiredRegions = await expireSpellRegions({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        activeCasterActorUuid: active.actorUuid,
        activeCombatantId: active.id,
        activeTokenId: active.tokenId,
        activeInitiative: active.initiative,
        round: m.round,
        event: "turnStart",
        worldTime: m.worldTime,
      });
      expect(expiredEffects).toBe(0);
      expect(expiredRegions).toBe(0);

      await processActorCombatTurnStart(activeActor, {
        combat: r.combat,
        worldTime: m.worldTime,
        round: m.round,
        activeCombatantId: active.id,
        activeTokenId: active.tokenId,
        activeActorUuid: active.actorUuid,
        activeInitiative: active.initiative,
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        ChatMessageClass: r.ChatMessageClass,
      });
    }

    expect(r.scene.deletedRegionIds.length).toBe(regDeletedBefore);
    expect(r.actors.map((a) => a.deletedEffectIds.length)).toEqual(effDeletedBefore);
    expect(r.actors.map((a) => a.deactivatedBuffIds.length)).toEqual(buffDeactBefore);
    expect(r.offSceneActor.deletedEffectIds.length).toBe(offSceneBefore);
  }

  toString(): string {
    return "BridgeRerunIdempotency()";
  }
}

class BridgeNonGmClientCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(private readonly futureJumpSeconds: number) {}

  check(): boolean {
    return true;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    const sceneMutBefore = r.scene.mutationCount;
    const actorMutBefore = r.actors.map((a) => a.mutationCount);
    const offMutBefore = r.offSceneActor.mutationCount;
    const futureTime = m.worldTime + this.futureJumpSeconds;

    r.gameObj.user.isActiveGM = false;
    try {
      const effRes = await expireAllActorEffects({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: null,
        event: "time",
        worldTime: futureTime,
        forceInCombat: true,
      });
      expect(effRes).toEqual({ checked: 0, expired: 0 });

      const regRes = await expireSpellRegions({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: m.inCombat ? r.combat : null,
        activeCasterActorUuid: m.combatants[0]!.actorUuid,
        activeCombatantId: m.combatants[0]!.id,
        activeTokenId: m.combatants[0]!.tokenId,
        round: m.round + 100,
        event: "turnStart",
        worldTime: futureTime,
      });
      expect(regRes).toBe(0);

      const casterRes = await expireCasterAnchoredEffects(m.combatants[0]!.actorUuid, {
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        round: m.round + 100,
        worldTime: futureTime,
      });
      expect(casterRes).toBe(0);

      const turnStartRes = await processActorCombatTurnStart(r.actors[0]!, {
        combat: r.combat,
        round: m.round + 100,
        worldTime: futureTime,
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        ChatMessageClass: r.ChatMessageClass,
      });
      expect(turnStartRes.events).toHaveLength(0);

      const turnEndRes = await processActorCombatTurnEnd(r.actors[0]!, {
        combat: r.combat,
        departingRound: m.round + 100,
        worldTime: futureTime,
        gameObj: r.gameObj,
        ChatMessageClass: r.ChatMessageClass,
      });
      expect(turnEndRes.events).toHaveLength(0);
    } finally {
      r.gameObj.user.isActiveGM = true;
    }

    expect(r.scene.mutationCount).toBe(sceneMutBefore);
    expect(r.actors.map((a) => a.mutationCount)).toEqual(actorMutBefore);
    expect(r.offSceneActor.mutationCount).toBe(offMutBefore);
  }

  toString(): string {
    return `NonGmAttempt(+${this.futureJumpSeconds}s)`;
  }
}

class BridgeEndCombatAndWorldTimeCmd implements fc.AsyncCommand<BridgeModel, BridgeReal> {
  constructor(private readonly jumpSeconds: number) {}

  check(): boolean {
    return true;
  }

  async run(m: BridgeModel, r: BridgeReal): Promise<void> {
    if (m.inCombat) {
      m.inCombat = false;
      r.combat.started = false;
      r.gameObj.combat = null;

      await expireSpellRegions({
        gameObj: r.gameObj,
        canvasObj: r.canvasObj,
        combat: r.combat,
        event: "combatEnd",
        worldTime: m.worldTime,
      });

      for (const [id, reg] of [...m.regions]) {
        if (m.worldTime >= reg.expiresAtWorldTime) {
          m.regions.delete(id);
        }
      }
      expect(new Set(r.scene.regions.map((reg) => reg.id))).toEqual(new Set(m.regions.keys()));
    }

    m.worldTime += this.jumpSeconds;
    r.gameObj.time.worldTime = m.worldTime;

    await expireAllActorEffects({
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: null,
      event: "time",
      worldTime: m.worldTime,
    });
    await expireSpellRegions({
      gameObj: r.gameObj,
      canvasObj: r.canvasObj,
      combat: null,
      event: "time",
      worldTime: m.worldTime,
    });

    for (const [id, reg] of [...m.regions]) {
      if (m.worldTime >= reg.expiresAtWorldTime) {
        m.regions.delete(id);
      }
    }
    for (const [id, eff] of [...m.offSceneTimedEffects]) {
      if (m.worldTime >= eff.expiresAtWorldTime) {
        m.offSceneTimedEffects.delete(id);
      }
    }

    expect(new Set(r.scene.regions.map((reg) => reg.id))).toEqual(new Set(m.regions.keys()));
    expect(new Set(r.offSceneActor.effects.map((e) => e.id))).toEqual(new Set(m.offSceneTimedEffects.keys()));
    assertNoDuplicateDeletions(r.scene.deletedRegionIds);
  }

  toString(): string {
    return `EndCombatAndJump(${this.jumpSeconds}s)`;
  }
}

/* ========================================================================== */
/*  Suite 3: Per-Round Stance Pool Conservation, Idempotency & Aura Cleanup   */
/* ========================================================================== */

const FUZZ_STANCES = [
  "self:mode:inspire-courage",
  "self:mode:dirge-of-doom",
  "self:mode:inspired-rage",
  "self:mode:rage",
  "self:mode:bloodrage",
] as const;

type FuzzStance = (typeof FUZZ_STANCES)[number];

const STANCE_TO_AURA_SLUG: Partial<Record<FuzzStance, string>> = {
  "self:mode:inspire-courage": "bard-inspire-courage",
  "self:mode:dirge-of-doom": "bard-dirge-of-doom",
  "self:mode:inspired-rage": "skald-inspired-rage",
};

interface StancePoolModel {
  round: number;
  combatId: string;
  combatantId: string;
  pools: Record<string, { value: number; max: number }>;
  activeStances: string[];
  decoyUsesValue: number;
  tickedThisRound: boolean;
}

interface StancePoolReal {
  actor: MockFoundryActor;
  token: { id: string; actor: MockFoundryActor; document: { id: string; x: number; y: number; disposition: number; width: number; height: number } };
  gameObj: {
    user: { isActiveGM: boolean };
    time: { worldTime: number };
    actors: MockFoundryActor[];
    scenes: any[];
    settings: { get: () => boolean };
  };
  ChatMessageClass: { create: (data: any) => Promise<any>; getWhisperRecipients: () => Array<{ id: string }> };
}

function assertAuraCleanupConsistency(m: StancePoolModel, r: StancePoolReal): void {
  const emitted = collectTokenAuraSources(r.token, r.actor);
  const emittedSlugs = new Set(emitted.map((s: any) => s.rule?.slug));
  for (const [stanceKey, auraSlug] of Object.entries(STANCE_TO_AURA_SLUG)) {
    const isActive = m.activeStances.includes(stanceKey);
    expect(emittedSlugs.has(auraSlug)).toBe(isActive);
  }
}

function assertPoolInvariants(m: StancePoolModel, r: StancePoolReal): void {
  for (const [poolTag, expected] of Object.entries(m.pools)) {
    const item = r.actor.items.find((i) => i.system.tag === poolTag)!;
    const actualVal = Number(item.system.uses.value);
    expect(actualVal).toBe(expected.value);
    expect(actualVal).toBeGreaterThanOrEqual(0);
    expect(actualVal).toBeLessThanOrEqual(expected.max);
  }
  // Decoy "Inspire Courage" feat (whose name contains "rage") MUST NEVER be debited!
  const decoy = r.actor.items.find((i) => i.id === "item-decoy-courage");
  if (decoy) {
    expect(decoy.system.uses.value).toBe(m.decoyUsesValue);
  }
  expect(r.actor.flags["pf1-next"].activeStances).toEqual(m.activeStances);
  assertAuraCleanupConsistency(m, r);
}

class StanceActivateCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  constructor(private readonly stance: FuzzStance) {}

  check(): boolean {
    return true;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    if (m.activeStances.includes(this.stance)) return;
    const excl = evaluateStanceMutualExclusion({
      activeModes: m.activeStances,
      requestedMode: this.stance,
    });
    if (!excl.allowed) return;

    const tx = CANONICAL_STANCE_RESOURCE_TRANSACTIONS[this.stance]!;
    const pool = m.pools[tx.poolTag]!;
    const res = evaluateResourcePoolTransaction({
      transaction: tx,
      phase: "activate",
      available: pool.value,
      maxPool: pool.max,
    });

    expect(res.nextRemaining).toBeGreaterThanOrEqual(0);
    if (!res.allowed) {
      expect(pool.value).toBeLessThan(tx.minimumRemaining);
      return;
    }

    pool.value = res.nextRemaining;
    m.activeStances = [...m.activeStances, this.stance];
    const item = r.actor.items.find((i) => i.system.tag === tx.poolTag)!;
    await r.actor.updateEmbeddedDocuments("Item", [{ _id: item.id, "system.uses.value": pool.value }]);
    await r.actor.update({ "flags.pf1-next.activeStances": [...m.activeStances] });

    assertPoolInvariants(m, r);
  }

  toString(): string {
    return `Activate(${this.stance})`;
  }
}

class StanceAdvanceRoundTickCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  check(): boolean {
    return true;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    m.round += 1;
    m.tickedThisRound = true;
    r.gameObj.time.worldTime += SECONDS_PER_ROUND;

    const poolSnapshot: Record<string, number> = {};
    for (const [k, v] of Object.entries(m.pools)) poolSnapshot[k] = v.value;
    const expectedTick = evaluateTurnStartModeTicks({
      activeModes: m.activeStances,
      pools: poolSnapshot,
    });

    const batchesBefore = r.actor.lastUpdateEmbeddedItemsBatches.length;

    await processActorCombatTurnStart(r.actor, {
      combat: { id: m.combatId, round: m.round, turn: 0 },
      round: m.round,
      activeCombatantId: m.combatantId,
      activeActorUuid: r.actor.uuid,
      worldTime: r.gameObj.time.worldTime,
      gameObj: r.gameObj,
      canvasObj: null,
      ChatMessageClass: r.ChatMessageClass,
    });

    for (const [k, nextVal] of Object.entries(expectedTick.updatedPools)) {
      if (m.pools[k]) m.pools[k]!.value = nextVal;
    }
    const expiredSet = new Set(expectedTick.expiredModes);
    m.activeStances = m.activeStances.filter((s) => !expiredSet.has(s));

    for (let i = batchesBefore; i < r.actor.lastUpdateEmbeddedItemsBatches.length; i += 1) {
      const batch = r.actor.lastUpdateEmbeddedItemsBatches[i]!;
      const batchIds = batch.map((u) => u._id);
      expect(new Set(batchIds).size).toBe(batchIds.length);
    }

    assertPoolInvariants(m, r);
  }

  toString(): string {
    return "AdvanceRoundTick()";
  }
}

class StanceRerunSameTurnCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  check(m: Readonly<StancePoolModel>): boolean {
    return m.tickedThisRound;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    const poolsBefore = Object.fromEntries(Object.entries(m.pools).map(([k, v]) => [k, v.value]));
    const stancesBefore = [...m.activeStances];
    const rageRoundsBefore = r.actor.flags["pf1-next"].rageRoundsActive ?? null;

    await processActorCombatTurnStart(r.actor, {
      combat: { id: m.combatId, round: m.round, turn: 0 },
      round: m.round,
      activeCombatantId: m.combatantId,
      activeActorUuid: r.actor.uuid,
      worldTime: r.gameObj.time.worldTime,
      gameObj: r.gameObj,
      canvasObj: null,
      ChatMessageClass: r.ChatMessageClass,
    });

    for (const [k, valBefore] of Object.entries(poolsBefore)) {
      const item = r.actor.items.find((i) => i.system.tag === k)!;
      expect(item.system.uses.value).toBe(valBefore);
    }
    expect(r.actor.flags["pf1-next"].activeStances).toEqual(stancesBefore);
    expect(r.actor.flags["pf1-next"].rageRoundsActive ?? null).toBe(rageRoundsBefore);
    assertAuraCleanupConsistency(m, r);
  }

  toString(): string {
    return "RerunSameTurnTick()";
  }
}

class StanceNonGmTickCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  check(): boolean {
    return true;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    const mutBefore = r.actor.mutationCount;
    r.gameObj.user.isActiveGM = false;
    try {
      const res = await processActorCombatTurnStart(r.actor, {
        combat: { id: m.combatId, round: m.round + 1, turn: 0 },
        round: m.round + 1,
        activeCombatantId: m.combatantId,
        activeActorUuid: r.actor.uuid,
        worldTime: r.gameObj.time.worldTime + SECONDS_PER_ROUND,
        gameObj: r.gameObj,
        canvasObj: null,
        ChatMessageClass: r.ChatMessageClass,
      });
      expect(res.events).toHaveLength(0);
    } finally {
      r.gameObj.user.isActiveGM = true;
    }

    expect(r.actor.mutationCount).toBe(mutBefore);
    assertPoolInvariants(m, r);
  }

  toString(): string {
    return "NonGmStanceTick()";
  }
}

class StanceDuplicateEntryTickCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  check(m: Readonly<StancePoolModel>): boolean {
    return m.activeStances.length > 0;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    const dupTarget = m.activeStances[0]!;
    r.actor.flags["pf1-next"].activeStances = [...m.activeStances, dupTarget];
    m.round += 1;
    m.tickedThisRound = true;
    r.gameObj.time.worldTime += SECONDS_PER_ROUND;

    const poolSnapshot: Record<string, number> = {};
    for (const [k, v] of Object.entries(m.pools)) poolSnapshot[k] = v.value;
    const expectedTick = evaluateTurnStartModeTicks({
      activeModes: m.activeStances,
      pools: poolSnapshot,
    });

    const batchesBefore = r.actor.lastUpdateEmbeddedItemsBatches.length;

    await processActorCombatTurnStart(r.actor, {
      combat: { id: m.combatId, round: m.round, turn: 0 },
      round: m.round,
      activeCombatantId: m.combatantId,
      activeActorUuid: r.actor.uuid,
      worldTime: r.gameObj.time.worldTime,
      gameObj: r.gameObj,
      canvasObj: null,
      ChatMessageClass: r.ChatMessageClass,
    });

    for (const [k, nextVal] of Object.entries(expectedTick.updatedPools)) {
      if (m.pools[k]) m.pools[k]!.value = nextVal;
    }
    const expiredSet = new Set(expectedTick.expiredModes);
    m.activeStances = m.activeStances.filter((s) => !expiredSet.has(s));

    const realStances: string[] = r.actor.flags["pf1-next"].activeStances ?? [];
    for (const exp of expiredSet) {
      expect(realStances).not.toContain(exp);
    }
    r.actor.flags["pf1-next"].activeStances = [...new Set(realStances)];

    for (let i = batchesBefore; i < r.actor.lastUpdateEmbeddedItemsBatches.length; i += 1) {
      const batch = r.actor.lastUpdateEmbeddedItemsBatches[i]!;
      const batchIds = batch.map((u) => u._id);
      expect(new Set(batchIds).size).toBe(batchIds.length);
    }

    assertPoolInvariants(m, r);
  }

  toString(): string {
    return "DuplicateEntryRoundTick()";
  }
}

class StanceDeactivateOrRefillCmd implements fc.AsyncCommand<StancePoolModel, StancePoolReal> {
  constructor(
    private readonly mode: "deactivate" | "refill",
    private readonly idx: number,
  ) {}

  check(): boolean {
    return true;
  }

  async run(m: StancePoolModel, r: StancePoolReal): Promise<void> {
    if (this.mode === "deactivate") {
      if (m.activeStances.length === 0) return;
      const removeIdx = this.idx % m.activeStances.length;
      const target = m.activeStances[removeIdx]!;
      if (target === "self:mode:power-attack") return;
      m.activeStances = m.activeStances.filter((_, i) => i !== removeIdx);
      await r.actor.update({ "flags.pf1-next.activeStances": [...m.activeStances] });
    } else {
      const poolTags = Object.keys(m.pools);
      const tag = poolTags[this.idx % poolTags.length]!;
      const pool = m.pools[tag]!;
      pool.value = pool.max;
      const item = r.actor.items.find((i) => i.system.tag === tag)!;
      await r.actor.updateEmbeddedDocuments("Item", [{ _id: item.id, "system.uses.value": pool.max }]);
    }
    assertPoolInvariants(m, r);
  }

  toString(): string {
    return `${this.mode}(${this.idx})`;
  }
}

/* ========================================================================== */
/*  Test Registration                                                         */
/* ========================================================================== */

describe("F11 — Stateful Fuzz: Buff & Placed-Region Clock Expiry and Per-Round Stance Pools", () => {
  it("1. BuffClockManager stateful model preserves exact caster/target turn & worldTime expiry across Delay, Ready, and initiative ties", () => {
    const actors = ["caster", "ally", "foe", "rogue"] as const;
    const cmdArb = fc.commands(
      [
        fc.tuple(
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 1, max: 4 }),
          fc.constantFrom<BuffExpiryTiming>("caster-turn-start", "target-turn-start", "target-turn-end"),
          fc.boolean(),
        ).map(([c, t, r, timing, perm]) => new ClockAddBuffCmd(c, t, r, timing, perm)),
        fc.constant(new ClockAdvanceTurnCmd()),
        fc.tuple(
          fc.integer({ min: 0, max: 3 }),
          fc.integer({ min: 1, max: 30 }),
        ).map(([a, init]) => new ClockDelayReadyCmd(a, init)),
        fc.integer({ min: 0, max: 30 }).map((s) => new ClockWorldTimeJumpCmd(s)),
      ],
      { maxCommands: 35 },
    );

    assertFuzz(
      fc.property(
        fc.tuple(
          fc.integer({ min: 1, max: 25 }),
          fc.integer({ min: 1, max: 25 }),
          fc.integer({ min: 1, max: 25 }),
          fc.integer({ min: 1, max: 25 }),
        ),
        cmdArb,
        ([i0, i1, i2, i3], cmds) => {
          const scores: Record<string, number> = {
            caster: i0,
            ally: i1,
            foe: i2,
            rogue: i3,
          };
          const order = [...actors].sort((a, b) => scores[b]! - scores[a]!);

          const model: ClockModel = {
            actors,
            order: [...order],
            scores: { ...scores },
            activeTurnIndex: 0,
            round: 1,
            worldTime: 0,
            nextBuffSeq: 1,
            buffs: new Map(),
          };
          const real = new BuffClockManager({
            inCombat: true,
            round: 1,
            worldTimeSeconds: 0,
            initiativeOrder: order,
            initiativeScores: scores,
            activeTurnIndex: 0,
          });

          fc.modelRun(() => ({ model, real }), cmds);
        },
      ),
      { baseRuns: 150, fileHint: FILE_HINT },
    );
  });

  it("2. Foundry Clock Bridge stateful model enforces exact spellClock/spellRegion & buff expiry, Delay/Ready, GM authority, and idempotency", async () => {
    const cmdArb = fc.commands(
      [
        fc.tuple(
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 1, max: 3 }),
          fc.constantFrom<"spellClock" | "spellRegion">("spellClock", "spellRegion"),
          fc.boolean(),
        ).map(([c, dur, kind, stampInit]) => new BridgePlaceRegionCmd(c, dur, kind, stampInit)),
        fc.tuple(
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 1, max: 3 }),
          fc.boolean(),
        ).map(([c, t, dur, isItem]) => new BridgeAddBuffCmd(c, t, dur, isItem)),
        fc.integer({ min: 6, max: 24 }).map((sec) => new BridgeAddOffSceneBuffCmd(sec)),
        fc.constant(new BridgeAdvanceTurnCmd()),
        fc.tuple(
          fc.integer({ min: 0, max: 2 }),
          fc.integer({ min: 1, max: 30 }),
        ).map(([c, init]) => new BridgeDelayReadyCmd(c, init)),
        fc.constant(new BridgeRerunIdempotencyCmd()),
        fc.integer({ min: 6, max: 600 }).map((s) => new BridgeNonGmClientCmd(s)),
        fc.integer({ min: 0, max: 36 }).map((s) => new BridgeEndCombatAndWorldTimeCmd(s)),
      ],
      { maxCommands: 28 },
    );

    await assertAsyncFuzz(
      fc.asyncProperty(
        fc.tuple(
          fc.integer({ min: 1, max: 25 }),
          fc.integer({ min: 1, max: 25 }),
          fc.integer({ min: 1, max: 25 }),
        ),
        cmdArb,
        async ([i0, i1, i2], cmds) => {
          const wizard = createStatefulMockActor("wizard", { name: "Ezren" });
          const fighter = createStatefulMockActor("fighter", { name: "Valeros" });
          const goblin = createStatefulMockActor("goblin", { name: "Goblin" });
          const offScene = createStatefulMockActor("offscene", { name: "Off-Scene Familiar" });

          const rawCombatants: MockCombatant[] = [
            { id: "cmb-wiz", actorId: wizard.id, tokenId: "tok-wiz", initiative: i0, actor: wizard },
            { id: "cmb-ftr", actorId: fighter.id, tokenId: "tok-ftr", initiative: i1, actor: fighter },
            { id: "cmb-gob", actorId: goblin.id, tokenId: "tok-gob", initiative: i2, actor: goblin },
          ];
          sortCombatantsInPlace(rawCombatants);

          const scene = createStatefulMockScene("scene-1", [
            { id: "tok-wiz", actor: wizard },
            { id: "tok-ftr", actor: fighter },
            { id: "tok-gob", actor: goblin },
          ]);

          const combat = {
            id: "cmb-main",
            started: true,
            round: 1,
            turn: 0,
            combatants: rawCombatants,
            get combatant(): MockCombatant | null {
              return this.combatants[this.turn] ?? null;
            },
          };

          const gameObj = {
            user: { isActiveGM: true },
            time: { worldTime: 100 },
            combat,
            combats: [combat],
            actors: [wizard, fighter, goblin, offScene],
            scenes: [scene],
            settings: { get: () => false },
          };

          const model: BridgeModel = {
            combatId: "cmb-main",
            inCombat: true,
            round: 1,
            turn: 0,
            worldTime: 100,
            combatants: rawCombatants.map((c) => ({
              id: c.id,
              tokenId: c.tokenId,
              actorUuid: c.actor.uuid,
              initiative: c.initiative,
            })),
            regions: new Map(),
            casterEffects: new Map(),
            offSceneTimedEffects: new Map(),
            nextSeq: 1,
          };

          const real: BridgeReal = {
            combat,
            scene,
            actors: [wizard, fighter, goblin],
            offSceneActor: offScene,
            gameObj,
            canvasObj: { scene },
            ChatMessageClass: {
              create: vi.fn(async (d: any) => d),
              getWhisperRecipients: () => [{ id: "gm-1" }],
            },
          };

          await fc.asyncModelRun(() => ({ model, real }), cmds);
        },
      ),
      { baseRuns: 100, fileHint: FILE_HINT },
    );
  });

  it("3. Per-round stance pool stateful model preserves non-negative conservation, auto-deactivation, idempotency, GM authority & spatial aura cleanup", async () => {
    const cmdArb = fc.commands(
      [
        fc.constantFrom<FuzzStance>(...FUZZ_STANCES).map((s) => new StanceActivateCmd(s)),
        fc.constant(new StanceAdvanceRoundTickCmd()),
        fc.constant(new StanceRerunSameTurnCmd()),
        fc.constant(new StanceNonGmTickCmd()),
        fc.constant(new StanceDuplicateEntryTickCmd()),
        fc.tuple(
          fc.constantFrom<"deactivate" | "refill">("deactivate", "refill"),
          fc.integer({ min: 0, max: 5 }),
        ).map(([mode, idx]) => new StanceDeactivateOrRefillCmd(mode, idx)),
      ],
      { maxCommands: 25 },
    );

    await assertAsyncFuzz(
      fc.asyncProperty(
        fc.record({
          bardic: fc.integer({ min: 0, max: 4 }),
          ragingSong: fc.integer({ min: 0, max: 4 }),
          rage: fc.integer({ min: 0, max: 4 }),
          bloodrage: fc.integer({ min: 0, max: 4 }),
          includePowerAttack: fc.boolean(),
        }),
        cmdArb,
        async (initPools, cmds) => {
          const decoyItem: MockItem = {
            id: "item-decoy-courage",
            name: "Inspire Courage",
            type: "feat",
            system: { tag: "inspire-courage-display", uses: { value: 9, max: 9 } },
          };
          const items: MockItem[] = [
            // Intentionally placed BEFORE Rage to catch naive `name.includes("rage")` substring collisions!
            decoyItem,
            {
              id: "item-bardic",
              name: "Bardic Performance",
              type: "feat",
              system: { tag: "bardic-performance", uses: { value: initPools.bardic, max: Math.max(4, initPools.bardic) } },
            },
            {
              id: "item-raging-song",
              name: "Raging Song",
              type: "feat",
              system: { tag: "raging-song", uses: { value: initPools.ragingSong, max: Math.max(4, initPools.ragingSong) } },
            },
            {
              id: "item-rage",
              name: "Rage",
              type: "feat",
              system: { tag: "rage", uses: { value: initPools.rage, max: Math.max(4, initPools.rage) } },
            },
            {
              id: "item-bloodrage",
              name: "Bloodrage",
              type: "feat",
              system: { tag: "bloodrage", uses: { value: initPools.bloodrage, max: Math.max(4, initPools.bloodrage) } },
            },
          ];

          const initialStances = initPools.includePowerAttack ? ["self:mode:power-attack"] : [];
          const actor = createStatefulMockActor("skald-bard-barb", {
            name: "Valiant Skald",
            items,
            activeStances: initialStances,
          });
          const token = {
            id: "tok-skald",
            actor,
            document: { id: "tok-skald", x: 0, y: 0, disposition: 1, width: 1, height: 1 },
          };

          const model: StancePoolModel = {
            round: 1,
            combatId: "cmb-stance",
            combatantId: "cmb-skald",
            pools: {
              "bardic-performance": { value: initPools.bardic, max: Math.max(4, initPools.bardic) },
              "raging-song": { value: initPools.ragingSong, max: Math.max(4, initPools.ragingSong) },
              rage: { value: initPools.rage, max: Math.max(4, initPools.rage) },
              bloodrage: { value: initPools.bloodrage, max: Math.max(4, initPools.bloodrage) },
            },
            activeStances: [...initialStances],
            decoyUsesValue: 9,
            tickedThisRound: false,
          };

          const real: StancePoolReal = {
            actor,
            token,
            gameObj: {
              user: { isActiveGM: true },
              time: { worldTime: 0 },
              actors: [actor],
              scenes: [],
              settings: { get: () => false },
            },
            ChatMessageClass: {
              create: vi.fn(async (d: any) => d),
              getWhisperRecipients: () => [{ id: "gm-1" }],
            },
          };

          await fc.asyncModelRun(() => ({ model, real }), cmds);
        },
      ),
      { baseRuns: 100, fileHint: FILE_HINT },
    );
  });

  it("4. class-actions-engine resource pool transaction helpers enforce non-negative conservation, deduplication & exact exhaustion thresholds", () => {
    const stanceKeyArb = fc.constantFrom(
      "self:mode:inspire-courage",
      "self:mode:dirge-of-doom",
      "self:mode:inspired-rage",
      "self:mode:rage",
      "self:mode:bloodrage",
      "self:mode:inquisitor-bane",
      "self:mode:power-attack",
    );

    assertFuzz(
      fc.property(
        fc.integer({ min: -5, max: 15 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 0, max: 20 }),
        fc.constantFrom<"activate" | "turn-start" | "cancel">("activate", "turn-start", "cancel"),
        fc.array(stanceKeyArb, { minLength: 0, maxLength: 8 }),
        fc.record({
          "bardic-performance": fc.integer({ min: -3, max: 6 }),
          "raging-song": fc.integer({ min: -3, max: 6 }),
          rage: fc.integer({ min: -3, max: 6 }),
          bloodrage: fc.integer({ min: -3, max: 6 }),
          "inquisitor-bane": fc.integer({ min: -3, max: 6 }),
        }),
        (rawAvailable, amount, maxPool, phase, activeModes, pools) => {
          const tx = normalizeResourcePoolTransaction({
            poolTag: "rage",
            amount,
            per: "round",
            refundOnCancel: amount,
          });
          const res = evaluateResourcePoolTransaction({
            transaction: tx,
            phase,
            available: rawAvailable,
            maxPool,
          });

          const clampedAvail = Math.max(0, Math.floor(rawAvailable));
          expect(res.nextRemaining).toBeGreaterThanOrEqual(0);
          expect(res.debited).toBeGreaterThanOrEqual(0);
          expect(res.refunded).toBeGreaterThanOrEqual(0);
          expect(res.allowed).toBe(!res.blocked);

          if (phase === "cancel") {
            expect(res.allowed).toBe(true);
            expect(res.autoDisable).toBe(false);
            expect(res.nextRemaining).toBe(Math.max(clampedAvail, Math.min(maxPool, clampedAvail + amount)));
            expect(res.refunded).toBe(res.nextRemaining - clampedAvail);
          } else {
            const enough = clampedAvail >= amount;
            expect(res.allowed).toBe(enough);
            expect(res.debited).toBe(enough ? amount : 0);
            expect(res.nextRemaining).toBe(enough ? clampedAvail - amount : clampedAvail);
            expect(res.autoDisable).toBe(phase === "turn-start" && !enough);
          }

          // Multi-stance turn-start tick: deduplicates repeated entries & never drives pools < 0
          const tick = evaluateTurnStartModeTicks({ activeModes, pools });
          for (const val of Object.values(tick.updatedPools)) {
            expect(val).toBeGreaterThanOrEqual(0);
          }
          const seenOptions = tick.entries.map((e) => e.option);
          expect(new Set(seenOptions).size).toBe(seenOptions.length);

          for (const entry of tick.entries) {
            expect(entry.remainingAfter).toBeGreaterThanOrEqual(0);
            if (entry.expired) {
              expect(entry.debited).toBe(0);
              expect(tick.expiredModes).toContain(entry.option);
            } else {
              expect(entry.continued).toBe(true);
              expect(tick.expiredModes).not.toContain(entry.option);
            }
          }
        },
      ),
      { baseRuns: 300, fileHint: FILE_HINT },
    );
  });

  it("5. Exact boundary invariants: spellClock worldTime/round separation, out-of-combat boundary, and single-round stance exhaustion + aura drop", async () => {
    await assertAsyncFuzz(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 10 }),
        fc.constantFrom<FuzzStance>("self:mode:inspire-courage", "self:mode:dirge-of-doom", "self:mode:inspired-rage", "self:mode:rage"),
        fc.integer({ min: 0, max: 5 }),
        async (startWorldTime, durationRounds, startRound, stance, startPool) => {
          // 5A. Out-of-combat spellClock Region: NEVER expires at expiresAtWorldTime - 1, ALWAYS expires at expiresAtWorldTime
          const payload = createPlacedAreaEffectRegionData({
            name: "Dread Zone",
            slug: "dread-zone",
            kind: "persistent-aura",
            originPx: { x: 100, y: 100 },
            radiusFt: 20,
            durationRounds,
            currentRound: 0,
            worldTimeSeconds: startWorldTime,
            casterActorUuid: "Actor.bard",
            casterTokenId: "tok-bard",
          });
          const expiresAt = startWorldTime + durationRounds * SECONDS_PER_ROUND;
          const scene = createStatefulMockScene("sc-boundary", []);
          scene.regions.push({
            id: "reg-ooc",
            name: payload.name,
            flags: structuredClone(payload.flags),
            delete: vi.fn(async () => true),
          });
          const gmGame = { user: { isActiveGM: true }, time: { worldTime: expiresAt - 1 }, combat: null, scenes: [scene] };

          // 1 second before expiry: MUST survive
          const earlyDel = await expireSpellRegions({ gameObj: gmGame, canvasObj: { scene }, event: "time", worldTime: expiresAt - 1 });
          expect(earlyDel).toBe(0);
          expect(scene.regions).toHaveLength(1);

          // Exact expiry timestamp: MUST expire
          gmGame.time.worldTime = expiresAt;
          const exactDel = await expireSpellRegions({ gameObj: gmGame, canvasObj: { scene }, event: "time", worldTime: expiresAt });
          expect(exactDel).toBe(1);
          expect(scene.regions).toHaveLength(0);

          // Re-run at exact same timestamp: idempotent (0 deletions)
          const repeatDel = await expireSpellRegions({ gameObj: gmGame, canvasObj: { scene }, event: "time", worldTime: expiresAt });
          expect(repeatDel).toBe(0);

          // 5B. In-combat spellRegion with worldTime already past expiresAtWorldTime while round < expiresOnRound:
          // turnStart MUST NOT fall through to worldTime and expire prematurely!
          const combatRegion: MockRegionDoc = {
            id: "reg-cmb-guard",
            name: "Web",
            flags: {
              "pf1-next": {
                spellRegion: true,
                casterActorUuid: "Actor.bard",
                casterAnchor: buildCombatAnchor({ combatantId: "cmb-bard", tokenId: "tok-bard", actorUuid: "Actor.bard" }),
                originCombatId: "cmb-guard",
                expiresOnRound: startRound + durationRounds,
                expiresAtWorldTime: startWorldTime + durationRounds * SECONDS_PER_ROUND,
                expiryTiming: "caster-turn-start",
              },
            },
            delete: vi.fn(async () => true),
          };
          scene.regions.push(combatRegion);
          const combatGuard = { id: "cmb-guard", started: true, round: startRound, combatants: [{ id: "cmb-bard", tokenId: "tok-bard", actor: { uuid: "Actor.bard" } }] };
          const preRoundDel = await expireSpellRegions({
            gameObj: { user: { isActiveGM: true }, time: { worldTime: expiresAt + 600 }, combat: combatGuard, scenes: [scene] },
            canvasObj: { scene },
            combat: combatGuard,
            activeCasterActorUuid: "Actor.bard",
            activeCombatantId: "cmb-bard",
            activeTokenId: "tok-bard",
            round: startRound + durationRounds - 1,
            event: "turnStart",
            worldTime: expiresAt + 600,
          });
          expect(preRoundDel).toBe(0);
          expect(scene.regions).toHaveLength(1);

          // 5C. Exact per-round stance pool exhaustion: active stance runs for `startPool` turn-start ticks,
          // then auto-deactivates on tick `startPool + 1` and drops spatial aura cleanly.
          const tx = CANONICAL_STANCE_RESOURCE_TRANSACTIONS[stance]!;
          const actor = createStatefulMockActor("bard-exact", {
            items: [
              { id: "pool-item", name: tx.poolTag, type: "feat", system: { tag: tx.poolTag, uses: { value: startPool, max: Math.max(5, startPool) } } },
            ],
            activeStances: [stance],
          });
          const token = { id: "tok-exact", actor, document: { id: "tok-exact", x: 0, y: 0, disposition: 1, width: 1, height: 1 } };
          const stanceGame = { user: { isActiveGM: true }, time: { worldTime: 0 }, actors: [actor], scenes: [], settings: { get: () => false } };
          const chatMock = { create: vi.fn(async (d: any) => d), getWhisperRecipients: () => [{ id: "gm-1" }] };

          for (let tickIdx = 0; tickIdx < startPool; tickIdx += 1) {
            await processActorCombatTurnStart(actor, {
              combat: { id: "cmb-exact", round: tickIdx + 2, turn: 0 },
              round: tickIdx + 2,
              activeCombatantId: "cmb-exact-actor",
              activeActorUuid: actor.uuid,
              worldTime: (tickIdx + 1) * SECONDS_PER_ROUND,
              gameObj: stanceGame,
              canvasObj: null,
              ChatMessageClass: chatMock,
            });
            expect(actor.items[0]!.system.uses.value).toBe(startPool - (tickIdx + 1));
            expect(actor.flags["pf1-next"].activeStances).toEqual([stance]);
          }

          // Pool is now 0; next round turn-start MUST auto-deactivate stance and keep pool at 0 (never -1)
          await processActorCombatTurnStart(actor, {
            combat: { id: "cmb-exact", round: startPool + 2, turn: 0 },
            round: startPool + 2,
            activeCombatantId: "cmb-exact-actor",
            activeActorUuid: actor.uuid,
            worldTime: (startPool + 1) * SECONDS_PER_ROUND,
            gameObj: stanceGame,
            canvasObj: null,
            ChatMessageClass: chatMock,
          });
          expect(actor.items[0]!.system.uses.value).toBe(0);
          expect(actor.flags["pf1-next"].activeStances).toEqual([]);
          const auraSlug = STANCE_TO_AURA_SLUG[stance];
          if (auraSlug) {
            const aurasAfter = collectTokenAuraSources(token, actor);
            expect(aurasAfter.some((a: any) => a.rule?.slug === auraSlug)).toBe(false);
          }
        },
      ),
      { baseRuns: 150, fileHint: FILE_HINT },
    );
  });
});
