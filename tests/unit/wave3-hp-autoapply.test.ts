/**
 * Wave 3B — HP/Death State Machine, Regeneration, Nonlethal, Stabilize,
 * Auto-Apply, Live DR/ER Pool Recomputation & AltHpAdjustPopoverPF Tests.
 *
 * Covers negative traps and positive boundaries for audit findings
 * #18.1, #18.2, #18.3, #18.4, #18.5, #18.6, #18.8, #18.11, #18.13, #18.14, #18.16.
 *
 * Provenance: original_book_verified: false.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MASSIVE_DAMAGE_FORT_DC,
  computeStabilizeCheckParams,
  evaluateHpStateTransition,
  evaluateNonlethalThresholdWithTemp,
  extractActorLifeState,
  isActorDeadOrDestroyed,
} from "../../module/combat-next/hp-state-machine";
import { buildTurnStartStripContext } from "../../module/ux-next/apps/turn-start-strip";
import {
  cacheGmSpellSnapshot,
  handlePF1NextChatAction,
  recomputeLiveDrPoolDamageForActor,
} from "../../module/ux-next/public-privacy-serializer";
import { getLocalGmSessionId } from "../../module/ux-next/gm-writer";
import { handlePF1NextSpellOrEnricherAction } from "../../module/ux-next/spell-card-controller";
import { registerPF1NextRuntime } from "../../module/ux-next/foundry-bindings";
import { processActorCombatTurnStart } from "../../module/combat-next/foundry-clock-bridge.mjs";
// @ts-expect-error -- Foundry .mjs runtime module
import { extractAutoApplyCandidates, processAutoApplyChatMessage } from "../../module/ux-next/chat/foundry-auto-apply-bridge.mjs";

let ActorPF: any;
let AltHpAdjustPopoverPF: any;

const savedGlobals: Record<string, unknown> = {};
const GLOBAL_KEYS = ["Roll", "Actor", "foundry", "CONFIG", "Hooks", "ui", "game", "pf1", "_loc"];

beforeAll(async () => {
  const g = globalThis as Record<string, any>;
  for (const k of GLOBAL_KEYS) savedGlobals[k] = g[k];

  class StubRoll {
    formula: string;
    total = 0;
    constructor(formula: string) { this.formula = String(formula); }
    async evaluate() { return this; }
  }
  class StubDocument {}
  class StubAppV2 {
    element: any = null;
    async render() { return this; }
    async close() { return this; }
    _onRender() {}
  }

  g.Roll = StubRoll;
  g.Actor = StubDocument;
  g.foundry = {
    documents: { Actor: StubDocument, Item: StubDocument, ActiveEffect: StubDocument, RegionDocument: StubDocument, Combat: StubDocument },
    applications: {
      api: {
        ApplicationV2: StubAppV2,
        HandlebarsApplicationMixin: (Base: any) => Base,
        DialogV2: { confirm: vi.fn(async () => true) },
      },
    },
    dice: { Roll: StubRoll },
    utils: {
      Collection: Map,
      deepClone: <T>(v: T): T => structuredClone(v),
      mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => Object.assign({}, a, b),
      logCompatibilityWarning: vi.fn(),
    },
  };
  g.CONFIG = { Dice: { rolls: [] }, statusEffects: [] };
  g.Hooks = { call: vi.fn(() => true), callAll: vi.fn(), on: vi.fn() };
  g.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
  g.game = { settings: { get: vi.fn(() => false) }, i18n: { localize: (s: string) => s, format: (s: string) => s } };
  g._loc = (key: string) => key;
  g.pf1 = {
    utils: { internal: { callOldHook: vi.fn(() => true), callHook: vi.fn() } },
  };

  // @ts-expect-error -- Foundry .mjs runtime module
  ({ ActorPF } = await import("../../module/documents/actor.mjs"));
  // @ts-expect-error -- Foundry .mjs runtime module
  ({ AltHpAdjustPopoverPF } = await import("../../module/applications/actor/alt-next-apps.mjs"));
});

afterAll(() => {
  const g = globalThis as Record<string, any>;
  for (const k of GLOBAL_KEYS) {
    if (savedGlobals[k] === undefined) delete g[k];
    else g[k] = savedGlobals[k];
  }
});

function withMockGame<T>(settings: Record<string, unknown>, fn: () => Promise<T> | T): Promise<T> {
  const origGame = (globalThis as Record<string, unknown>).game;
  const origHooks = (globalThis as Record<string, unknown>).Hooks;
  const origPf1 = (globalThis as Record<string, unknown>).pf1;
  (globalThis as Record<string, unknown>).game = {
    user: { id: "gm-1", isGM: true, isActiveGM: true },
    combat: { round: 2 },
    time: { worldTime: 12 },
    settings: {
      get: (_ns: string, key: string) => {
        if (key in settings) return settings[key];
        if (key === "healthConfig") {
          return { getActorConfig: () => ({ rules: { useWoundsAndVigor: false } }) };
        }
        if (key === "dualHeal") return true;
        return undefined;
      },
    },
  };
  if (!(globalThis as Record<string, unknown>).Hooks) {
    (globalThis as Record<string, unknown>).Hooks = { callAll: vi.fn() };
  }
  if (!(globalThis as Record<string, unknown>).pf1) {
    (globalThis as Record<string, unknown>).pf1 = {
      utils: { internal: { callOldHook: vi.fn(), callHook: vi.fn() } },
    };
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      (globalThis as Record<string, unknown>).game = origGame;
      (globalThis as Record<string, unknown>).Hooks = origHooks;
      (globalThis as Record<string, unknown>).pf1 = origPf1;
    });
}

function makeLiveActor(opts: Record<string, any> = {}): Record<string, any> {
  const statuses = new Set<string>(opts.statuses ?? []);
  const hp = {
    value: opts.hp ?? 30,
    max: opts.maxHp ?? 30,
    temp: opts.tempHp ?? 0,
    nonlethal: opts.nonlethal ?? 0,
  };
  const flags: Record<string, any> = structuredClone(opts.flags ?? {});
  const updates: Record<string, unknown>[] = [];
  const condCalls: Record<string, boolean>[] = [];

  const actor: Record<string, any> = {
    id: opts.id ?? "actor-1",
    uuid: opts.uuid ?? `Actor.${opts.id ?? "actor-1"}`,
    name: opts.name ?? "Test Actor",
    type: opts.type ?? "character",
    isOwner: true,
    hasPlayerOwner: opts.hasPlayerOwner ?? true,
    statuses,
    items: opts.items ?? [],
    effects: opts.effects ?? [],
    flags,
    system: {
      attributes: {
        hp,
        hd: { total: opts.hd ?? 5 },
        energyDrain: opts.energyDrain ?? 0,
      },
      abilities: {
        con: opts.con === null
          ? { total: null, value: null, mod: 0, damage: 0 }
          : {
              total: opts.con ?? 14,
              value: opts.con ?? 14,
              mod: opts.conMod ?? Math.floor(((opts.con ?? 14) - 10) / 2),
              damage: opts.conDamage ?? 0,
            },
      },
      traits: {
        creatureTypes: opts.creatureTypes ?? [],
        regen: opts.regen ?? "",
        fastHealing: opts.fastHealing ?? "",
        dr: opts.dr ?? { value: [] },
        eres: opts.eres ?? { value: [] },
        di: opts.di ?? { value: [] },
        dv: opts.dv ?? { value: [] },
        ...(opts.swarmSize ? { swarmSize: opts.swarmSize } : {}),
      },
    },
    _updates: updates,
    _condCalls: condCalls,
    update: vi.fn(async function (this: any, patch: Record<string, unknown>) {
      updates.push(patch);
      for (const [k, v] of Object.entries(patch)) {
        if (k === "system.attributes.hp.value") hp.value = Number(v);
        else if (k === "system.attributes.hp.temp") hp.temp = Number(v);
        else if (k === "system.attributes.hp.nonlethal") hp.nonlethal = Number(v);
        else if (k === "system" && v && typeof v === "object") {
          const sysPatch = v as { attributes?: { hp?: { temp?: number } } };
          if (typeof sysPatch.attributes?.hp?.temp === "number") hp.temp = sysPatch.attributes.hp.temp;
        } else if (k === "flags.pf1-next.regenSuppressed") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].regenSuppressed = v;
        } else if (k === "flags.pf1-next.-=regenSuppressed") {
          if (flags["pf1-next"]) delete flags["pf1-next"].regenSuppressed;
        } else if (k === "flags.pf1-next.regenSuppressed.turnsRemaining") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].regenSuppressed ??= {};
          flags["pf1-next"].regenSuppressed.turnsRemaining = v;
        } else if (k === "flags.pf1-next.tempHpSources") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].tempHpSources = v;
        } else if (k === "flags.pf1-next.-=tempHpSources") {
          if (flags["pf1-next"]) delete flags["pf1-next"].tempHpSources;
        } else if (k === "flags.pf1-next.drPoolRemaining") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].drPoolRemaining = v;
        } else if (k === "flags.pf1-next.erPoolRemaining") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].erPoolRemaining = v;
        } else if (k === "flags.pf1-next.turnStartResolved") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].turnStartResolved = v;
        } else if (k === "flags.pf1-next.appliedOps") {
          flags["pf1-next"] ??= {};
          flags["pf1-next"].appliedOps = v;
        }
      }
      return this;
    }),
    setConditions: vi.fn(async function (map: Record<string, boolean>) {
      condCalls.push({ ...map });
      for (const [cid, active] of Object.entries(map)) {
        if (active) statuses.add(cid);
        else statuses.delete(cid);
      }
      return map;
    }),
    setCondition: vi.fn(async function (cid: string, active: boolean) {
      condCalls.push({ [cid]: active });
      if (active) statuses.add(cid);
      else statuses.delete(cid);
      return { [cid]: active };
    }),
  };
  actor.resolveDamageDefenses = ActorPF.prototype.resolveDamageDefenses.bind(actor);
  actor.applyDamage = ActorPF.prototype.applyDamage.bind(actor);
  actor.addTempHP = ActorPF.prototype.addTempHP.bind(actor);
  return actor;
}

describe("Wave 3B — HP/Death State Machine, Regeneration, Nonlethal, Stabilize, Auto-Apply & Live Pools", () => {
  /* ======================================================================== */
  /*  1. Pure-TS HP/Death State Machine & Unkillable Troll / Undead (#18.3)   */
  /* ======================================================================== */
  describe("1. HP/Death State Machine (#18.3)", () => {
    it("destroys Undead & Constructs immediately at <= 0 HP without ever defaulting conScore === null to 10", async () => {
      const skeleton = makeLiveActor({
        id: "skel-1",
        name: "Skeleton",
        hp: 4,
        maxHp: 10,
        con: null,
        creatureTypes: ["undead"],
        fastHealing: "2",
      });

      const lifeState = extractActorLifeState(skeleton);
      expect(lifeState.conScore).toBeNull();
      expect(lifeState.isUndead).toBe(true);

      await withMockGame({}, async () => {
        await skeleton.applyDamage(4, { resolveDefenses: false });
      });

      expect(skeleton.system.attributes.hp.value).toBe(0);
      expect(skeleton.statuses.has("dead")).toBe(true);

      // Construct at -2 HP with con: null -> destroyed, NO fast healing, NO stabilize prompt on clock or strip
      const golem = makeLiveActor({
        id: "golem-1",
        name: "Clay Golem",
        hp: 0,
        maxHp: 60,
        con: null,
        creatureTypes: ["construct"],
        fastHealing: "5",
      });
      const turnRes = await processActorCombatTurnStart(golem, {
        combat: { round: 2 },
        gameObj: { user: { isActiveGM: true }, actors: [golem], scenes: [], time: { worldTime: 12 } },
        ChatMessageClass: { create: vi.fn() },
        canvasObj: null,
      });
      expect(golem.statuses.has("dead")).toBe(true);
      expect(golem.system.attributes.hp.value).toBe(0);
      expect(turnRes.events).toHaveLength(0);

      const strip = buildTurnStartStripContext(
        {
          id: "golem-1",
          name: "Clay Golem",
          isOwner: true,
          hasPlayerOwner: false,
          hp: 0,
          maxHp: 60,
          conScore: null,
          isConstruct: true,
          fastHealing: 5,
        },
        { isGM: true },
      );
      expect(strip.shouldDisplay).toBe(false);
    });

    it("kills living creatures at con.total === 0, conDamage >= conScore, or energyDrain >= hitDice", () => {
      const conZero = isActorDeadOrDestroyed(20, { conScore: 0 });
      expect(conZero.isDead).toBe(true);
      expect(conZero.reason).toBe("con-zero");

      const conDamaged = isActorDeadOrDestroyed(20, { conScore: 12, conDamage: 12 });
      expect(conDamaged.isDead).toBe(true);
      expect(conDamaged.reason).toBe("con-damage");

      const drained = isActorDeadOrDestroyed(35, { conScore: 14, hitDice: 5, energyDrain: 5 });
      expect(drained.isDead).toBe(true);
      expect(drained.reason).toBe("energy-drain-hd");

      // Boundary: 4 negative levels on 5 HD is still alive
      const aliveDrained = isActorDeadOrDestroyed(35, { conScore: 14, hitDice: 5, energyDrain: 4 });
      expect(aliveDrained.isDead).toBe(false);
    });

    it("kills a Troll when fire/acid drops HP <= -Con (fixing Unkillable Troll) and never revives on turn tick", async () => {
      const troll = makeLiveActor({
        id: "troll-kill",
        name: "Cave Troll",
        hp: -20,
        maxHp: 63,
        con: 23,
        regen: "5 (acid or fire)",
      });

      await withMockGame({}, async () => {
        await troll.applyDamage(10, {
          damageInstances: [{ amount: 10, damageType: "fire" }],
          resolveDefenses: true,
        });
      });

      expect(troll.system.attributes.hp.value).toBe(-30);
      expect(troll.flags["pf1-next"]?.regenSuppressed?.suppressedBy).toBe("fire");
      expect(troll.statuses.has("dead")).toBe(true);

      // Turn N+1: clock MUST NOT clear regenSuppressed or heal/revive the dead Troll
      const turn1 = await processActorCombatTurnStart(troll, {
        combat: { round: 3 },
        gameObj: { user: { isActiveGM: true }, actors: [troll], scenes: [], time: { worldTime: 18 } },
        ChatMessageClass: { create: vi.fn() },
        canvasObj: null,
      });
      expect(turn1.events).toHaveLength(0);
      expect(troll.flags["pf1-next"]?.regenSuppressed?.turnsRemaining).toBe(1);
      expect(troll.system.attributes.hp.value).toBe(-30);

      // Even if a pre-existing suppressed Troll at -30 HP wasn't marked `dead` yet, clock marks `dead` and refuses to revive!
      const unmarkedTroll = makeLiveActor({
        id: "troll-unmarked",
        name: "Suppressed Troll",
        hp: -30,
        maxHp: 63,
        con: 23,
        regen: "5 (acid or fire)",
        flags: { "pf1-next": { regenSuppressed: { suppressedBy: "fire", turnsRemaining: 1 } } },
      });
      await processActorCombatTurnStart(unmarkedTroll, {
        combat: { round: 4 },
        gameObj: { user: { isActiveGM: true }, actors: [unmarkedTroll], scenes: [], time: { worldTime: 24 } },
        ChatMessageClass: { create: vi.fn() },
        canvasObj: null,
      });
      expect(unmarkedTroll.statuses.has("dead")).toBe(true);
      expect(unmarkedTroll.flags["pf1-next"]?.regenSuppressed?.turnsRemaining).toBe(1);
      expect(unmarkedTroll.system.attributes.hp.value).toBe(-30);

      // Positive boundary: Troll with ACTIVE (unsuppressed) regen at -30 HP is NOT dead and heals +5 on turn start
      const activeTroll = makeLiveActor({
        id: "troll-alive",
        name: "Regenerating Troll",
        hp: -30,
        maxHp: 63,
        con: 23,
        regen: "5 (acid or fire)",
      });
      await withMockGame({}, async () => {
        await processActorCombatTurnStart(activeTroll, {
          combat: { round: 5 },
          gameObj: { user: { isActiveGM: true }, actors: [activeTroll], scenes: [], time: { worldTime: 30 } },
          ChatMessageClass: { create: vi.fn() },
          canvasObj: null,
        });
      });
      expect(activeTroll.statuses.has("dead")).toBe(false);
      expect(activeTroll.system.attributes.hp.value).toBe(-25);
    });

    it("handles Disabled, Dying, re-dying from Stable, auto-stabilize on >=1 HP heal, recovery, and setting-gated Massive Damage", async () => {
      const fighter = makeLiveActor({ id: "val", name: "Valeros", hp: 10, maxHp: 60, con: 14 });

      await withMockGame({}, async () => {
        // 10 -> 0 HP: Disabled
        await fighter.applyDamage(10, { resolveDefenses: false });
        expect(fighter.statuses.has("disabled")).toBe(true);
        expect(fighter.statuses.has("dying")).toBe(false);

        // 0 -> -5 HP: Dying + Unconscious (clears Disabled)
        await fighter.applyDamage(5, { resolveDefenses: false });
        expect(fighter.statuses.has("disabled")).toBe(false);
        expect(fighter.statuses.has("dying")).toBe(true);
        expect(fighter.statuses.has("unconscious")).toBe(true);

        // Heal +1 HP (-5 -> -4): Auto-stabilizes (dying -> stable), still unconscious
        await fighter.applyDamage(-1, { resolveDefenses: false });
        expect(fighter.system.attributes.hp.value).toBe(-4);
        expect(fighter.statuses.has("dying")).toBe(false);
        expect(fighter.statuses.has("stable")).toBe(true);
        expect(fighter.statuses.has("unconscious")).toBe(true);

        // Stable creature takes 2 lethal damage (-4 -> -6): Re-dying!
        await fighter.applyDamage(2, { resolveDefenses: false });
        expect(fighter.statuses.has("stable")).toBe(false);
        expect(fighter.statuses.has("dying")).toBe(true);

        // Heal +10 HP (-6 -> +4): Clears dying, stable, disabled, unconscious!
        await fighter.applyDamage(-10, { resolveDefenses: false });
        expect(fighter.system.attributes.hp.value).toBe(4);
        expect(fighter.statuses.has("dying")).toBe(false);
        expect(fighter.statuses.has("stable")).toBe(false);
        expect(fighter.statuses.has("disabled")).toBe(false);
        expect(fighter.statuses.has("unconscious")).toBe(false);
      });

      // Massive Damage: setting-gated (>= 50 dmg AND >= 50% max HP -> DC 15 Fort)
      const mdOff = evaluateHpStateTransition(
        { hp: 80, maxHp: 100 },
        { hp: 30, maxHp: 100 },
        { conScore: 14 },
        { singleAttackDamage: 50, massiveDamageEnabled: false },
      );
      expect(mdOff.massiveDamageTriggered).toBe(false);

      const mdOn = evaluateHpStateTransition(
        { hp: 80, maxHp: 100 },
        { hp: 30, maxHp: 100 },
        { conScore: 14 },
        { singleAttackDamage: 50, massiveDamageEnabled: true },
      );
      expect(mdOn.massiveDamageTriggered).toBe(true);
      expect(mdOn.massiveDamageSaveDc).toBe(MASSIVE_DAMAGE_FORT_DC);

      // Boundary: 50 dmg on 102 max HP (< 50%) does NOT trigger
      const mdUnderHalf = evaluateHpStateTransition(
        { hp: 80, maxHp: 102 },
        { hp: 30, maxHp: 102 },
        { conScore: 14 },
        { singleAttackDamage: 50, massiveDamageEnabled: true },
      );
      expect(mdUnderHalf.massiveDamageTriggered).toBe(false);
    });
  });

  /* ======================================================================== */
  /*  2. Stabilize Checks (#18.4)                                             */
  /* ======================================================================== */
  describe("2. Stabilize Checks (#18.4)", () => {
    it("applies -energyDrain, deducts 1 HP & checks death on fail, transitions dying->stable on pass, and rejects stale clicks", async () => {
      // Dying Fighter at -11 HP, Con 12 (+1 mod), 1 negative level (-1):
      // Effective DC = 10 + 11 = 21; Roll nat 10 + 1 (Con) - 1 (energyDrain) = 10 < 21 -> FAIL -> -1 HP -> -12 HP == -Con -> DEAD!
      const fighter = makeLiveActor({
        id: "stab-fail",
        name: "Dying Fighter",
        hp: -11,
        maxHp: 30,
        con: 12,
        conMod: 1,
        energyDrain: 1,
        statuses: ["dying", "unconscious"],
      });
      const tok = { id: "tok-f", actor: fighter, document: { id: "tok-f", uuid: "Scene.s1.Token.tok-f" } };
      const makeRuntime = (natRoll: number): any => ({
        systemId: "pf1-next",
        game: { user: { id: "gm", isGM: true } },
        canvas: { tokens: { get: () => tok, placeables: [tok], controlled: [tok] } },
        Roll: class FixedD20 {
          total = natRoll;
          async evaluate() { return this; }
        },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });

      await withMockGame({}, async () => {
        const failRes = await handlePF1NextSpellOrEnricherAction(
          {
            action: "pf1-next-check",
            targetId: "tok-f",
            targetUuid: "Scene.s1.Token.tok-f",
            checkType: "con",
            checkAction: "stabilize",
            dc: 12, // stale card DC ignored in favor of live -11 HP (DC 21)!
            attackIndex: null,
            value: null,
            ratio: 1,
            conditionId: null,
            duration: null,
          },
          null,
          makeRuntime(14), // 14 + 1 - 1 = 14 >= stale 12, but < live 21 -> FAILS!
        );
        expect(failRes.applied).toBe(true);
      });

      expect(fighter.system.attributes.hp.value).toBe(-12);
      expect(fighter.statuses.has("dead")).toBe(true);
      expect(fighter.statuses.has("dying")).toBe(false);

      // Stale click on now-dead Fighter MUST be rejected!
      const staleDead = await handlePF1NextSpellOrEnricherAction(
        {
          action: "pf1-next-check",
          targetId: "tok-f",
          targetUuid: "Scene.s1.Token.tok-f",
          checkType: "con",
          checkAction: "stabilize",
          dc: 15,
          attackIndex: null,
          value: null,
          ratio: 1,
          conditionId: null,
          duration: null,
        },
        null,
        makeRuntime(20),
      );
      expect(staleDead.applied).toBe(false);

      // Positive boundary: dying hero at -4 HP (Con 14, +2 mod, 1 negative level) rolls nat 13 -> 13 + 2 - 1 = 14 vs DC 14 -> PASS!
      const hero = makeLiveActor({
        id: "stab-pass",
        name: "Dying Hero",
        hp: -4,
        maxHp: 30,
        con: 14,
        conMod: 2,
        energyDrain: 1,
        statuses: ["dying", "unconscious"],
      });
      const heroTok = { id: "tok-h", actor: hero, document: { id: "tok-h", uuid: "Scene.s1.Token.tok-h" } };
      const passRuntime: any = {
        systemId: "pf1-next",
        game: { user: { id: "gm", isGM: true } },
        canvas: { tokens: { get: () => heroTok, placeables: [heroTok], controlled: [heroTok] } },
        Roll: class FixedD20 {
          total = 13;
          async evaluate() { return this; }
        },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };

      const passRes = await handlePF1NextSpellOrEnricherAction(
        {
          action: "pf1-next-check",
          targetId: "tok-h",
          targetUuid: "Scene.s1.Token.tok-h",
          checkType: "con",
          checkAction: "stabilize",
          dc: 14,
          attackIndex: null,
          value: null,
          ratio: 1,
          conditionId: null,
          duration: null,
        },
        null,
        passRuntime,
      );
      expect(passRes.applied).toBe(true);
      expect(hero.statuses.has("stable")).toBe(true);
      expect(hero.statuses.has("dying")).toBe(false);

      // Stale click after stabilizing MUST be rejected
      const staleStable = computeStabilizeCheckParams(hero);
      expect(staleStable.eligible).toBe(false);
      expect(staleStable.reason).toBe("already-stable");
    });

    it("deducts 1 HP on failed Turn-Start Strip stabilize and includes -energyDrain in fallback Roll formula", async () => {
      const hooks = new Map<string, Array<(...args: any[]) => void>>();
      let clickFn: ((ev: any) => void) | null = null;
      const stabBtn = {
        dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
        disabled: false,
        remove: vi.fn(),
      };
      const stripEl = {
        addEventListener: (_ev: string, fn: (e: any) => void) => { clickFn = fn; },
        querySelectorAll: () => [],
        remove: vi.fn(),
      };
      const prevDoc = (globalThis as Record<string, unknown>).document;
      (globalThis as Record<string, unknown>).document = {
        querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" ? stripEl : null),
        body: { insertAdjacentHTML: vi.fn() },
      };

      const capturedFormulas: string[] = [];
      const dyingPc = makeLiveActor({
        id: "strip-stab",
        name: "Dying Rogue",
        hp: -5,
        maxHp: 30,
        con: 12,
        conMod: 1,
        energyDrain: 2,
        statuses: ["dying", "unconscious"],
      });

      try {
        await withMockGame({}, async () => {
          registerPF1NextRuntime({
            systemId: "pf1-next",
            Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
            game: { user: { id: "u-1", isGM: false }, settings: { settings: new Map(), get: () => false } } as never,
            Roll: class MockRoll {
              total = 6;
              constructor(formula: string) { capturedFormulas.push(formula); }
              async evaluate() { return this; }
            } as never,
            ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
          });
          for (const fn of hooks.get("updateCombat") ?? []) {
            fn({ id: "c-1", started: true, round: 1, turn: 0, combatant: { id: "cb-1", actor: dyingPc } }, { round: 1, turn: 0 });
          }
          expect(clickFn).toBeTypeOf("function");
          clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
          await new Promise((r) => setTimeout(r, 25));
        });
      } finally {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }

      expect(capturedFormulas[0]).toBe("1d20 + 1 - 5 - 2");
      expect(dyingPc.system.attributes.hp.value).toBe(-6);
    });
  });

  /* ======================================================================== */
  /*  3. Nonlethal Overflow, Undead Immunity, Split & Temp HP (#18.5, #18.11) */
  /* ======================================================================== */
  describe("3. Nonlethal Split, Overflow Clamp, Undead Immunity & Temp HP (#18.5, #18.11)", () => {
    it("clamps nonlethal room >= 0 (never amplifying lethal damage when nonlethal > maxHp)", async () => {
      const barb = makeLiveActor({
        id: "barb-rage",
        name: "Amiri",
        hp: 30,
        maxHp: 40,
        nonlethal: 45, // Rage dropped maxHp below existing nonlethal
      });

      await withMockGame({}, async () => {
        await barb.applyDamage(10, { asNonlethal: true, resolveDefenses: false });
      });

      // Exactly 10 lethal overflow (30 -> 20), NOT 15!
      expect(barb.system.attributes.hp.value).toBe(20);
      expect(barb.system.attributes.hp.nonlethal).toBe(45);
    });

    it("enforces Undead/Construct nonlethal immunity even when asNonlethal: true without damageInstances", async () => {
      const skeleton = makeLiveActor({
        id: "skel-nl",
        name: "Skeleton",
        hp: 10,
        maxHp: 10,
        con: null,
        creatureTypes: ["undead"],
      });

      let res: unknown;
      await withMockGame({}, async () => {
        res = await skeleton.applyDamage(12, { asNonlethal: true, resolveDefenses: false });
      });

      expect(res).toBe(false);
      expect(skeleton.system.attributes.hp.value).toBe(10);
      expect(skeleton.system.attributes.hp.nonlethal).toBe(0);
      expect(skeleton.statuses.has("unconscious")).toBe(false);
    });

    it("absorbs Temp HP before nonlethal, includes Temp HP in nonlethal thresholds, and clears staggered/unconscious on heal", async () => {
      const pc = makeLiveActor({
        id: "pc-thp-nl",
        name: "Seelah",
        hp: 10,
        maxHp: 30,
        tempHp: 15,
        nonlethal: 0,
      });

      await withMockGame({}, async () => {
        // 12 nonlethal absorbed by 15 Temp HP -> Temp 3, NL 0, HP 10 -> NOT unconscious!
        await pc.applyDamage(12, { asNonlethal: true, resolveDefenses: false });
      });
      expect(pc.system.attributes.hp.temp).toBe(3);
      expect(pc.system.attributes.hp.nonlethal).toBe(0);
      expect(pc.system.attributes.hp.value).toBe(10);
      expect(pc.statuses.has("unconscious")).toBe(false);

      // Existing nonlethal vs HP + Temp HP threshold
      expect(evaluateNonlethalThresholdWithTemp(10, 15, 12).threshold).toBe("none");
      expect(evaluateNonlethalThresholdWithTemp(10, 5, 15).threshold).toBe("staggered");
      expect(evaluateNonlethalThresholdWithTemp(10, 5, 16).threshold).toBe("unconscious");

      // Healing nonlethal below HP clears staggered & unconscious
      const koPc = makeLiveActor({
        id: "pc-ko",
        name: "Merisiel",
        hp: 10,
        maxHp: 30,
        nonlethal: 12,
        statuses: ["unconscious"],
      });
      await withMockGame({}, async () => {
        await koPc.applyDamage(-5, { dualHeal: true, resolveDefenses: false });
      });
      expect(koPc.system.attributes.hp.nonlethal).toBe(7);
      expect(koPc.statuses.has("unconscious")).toBe(false);
      expect(koPc.statuses.has("staggered")).toBe(false);
    });

    it("applies Sap / Merciful nonlethal hits as NONLETHAL through handlePF1NextChatAction and splits hybrid hits", async () => {
      const bandit = makeLiveActor({ id: "bandit-nl", name: "Bandit", hp: 20, maxHp: 20 });
      const runtime: any = {
        systemId: "pf1-next",
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };

      await withMockGame({}, async () => {
        // Sap strike (all parts nonlethal: true)
        const sapRes = await handlePF1NextChatAction(
          {
            action: "applyDamageNext",
            targetId: null,
            targetUuid: null,
            attackIndex: 0,
            value: 12,
            ratio: 1,
            conditionId: null,
            duration: null,
            pinnedActors: [bandit],
            rawHitParts: [{ amount: 12, damageType: "bludgeoning", nonlethal: true }],
            nonlethalDamage: 12,
          },
          runtime,
        );
        expect(sapRes.applied).toBe(true);
      });

      expect(bandit.system.attributes.hp.value).toBe(20);
      expect(bandit.system.attributes.hp.nonlethal).toBe(12);

      // Hybrid hit: 6 slashing lethal + 4 nonlethal
      const bandit2 = makeLiveActor({ id: "bandit-mix", name: "Bandit 2", hp: 20, maxHp: 20 });
      await withMockGame({}, async () => {
        await bandit2.applyDamage(10, {
          damageInstances: [
            { amount: 6, damageType: "slashing" },
            { amount: 4, damageType: "bludgeoning", nonlethal: true },
          ],
          resolveDefenses: true,
        });
      });
      expect(bandit2.system.attributes.hp.value).toBe(14);
      expect(bandit2.system.attributes.hp.nonlethal).toBe(4);
    });

    it("tracks Temp HP by sourceTag (same-source takes max per CRB p. 208; distinct sources stack; untagged preserves compatibility)", async () => {
      const wiz = makeLiveActor({ id: "ezren", name: "Ezren", hp: 30, maxHp: 30, tempHp: 0 });

      await withMockGame({}, async () => {
        // False Life (12) then False Life (10) -> stays 12 (max, not 22!)
        await wiz.addTempHP(12, { sourceTag: "false-life" });
        expect(wiz.system.attributes.hp.temp).toBe(12);

        await wiz.addTempHP(10, { sourceTag: "false-life" });
        expect(wiz.system.attributes.hp.temp).toBe(12);

        // False Life (15) upgrades same source to 15
        await wiz.addTempHP(15, { sourceTag: "false-life" });
        expect(wiz.system.attributes.hp.temp).toBe(15);

        // Aid (8) is a distinct source -> stacks to 15 + 8 = 23!
        await wiz.addTempHP(8, { sourceTag: "aid" });
        expect(wiz.system.attributes.hp.temp).toBe(23);

        // Backward-compatible call without sourceTag still adds directly
        await wiz.addTempHP(5);
        expect(wiz.system.attributes.hp.temp).toBe(28);
      });
    });
  });

  /* ======================================================================== */
  /*  4. Live DR/ER Pool Recomputation & Regen Suppression (#18.1,#18.6,#18.8)*/
  /* ======================================================================== */
  describe("4. Live DR/ER Pools, Regeneration Suppression & Spell ER Pools (#18.1, #18.6, #18.8, #18.16)", () => {
    it("preserves adamantine/magic bypass traits in recomputeLiveDrPoolDamageForActor and avoids double-halving ratio + saveContext", () => {
      // Wizard with Stoneskin (DR 10/adamantine, pool 100)
      const wizard = makeLiveActor({
        id: "wiz-stone",
        name: "Wizard",
        hp: 40,
        maxHp: 40,
        flags: { "pf1-next": { drPoolRemaining: { stoneskin: 100 } } },
      });
      wizard.pf1eNext = {
        stage4: {
          derived: {
            defenses: {
              dr: [
                { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100 },
              ],
            },
          },
        },
      };

      const res = recomputeLiveDrPoolDamageForActor(wizard, {
        rawHitParts: [
          {
            amount: 20,
            damageType: "slashing",
            traits: ["adamantine", "magic"],
            isActualAdamantine: true,
            enhancementBonus: 1,
            isMagical: true,
          },
        ],
      });
      expect(res.recomputed).toBe(true);
      expect(res.finalHpDamage).toBe(20); // Bypassed Stoneskin!
      expect(res.drPoolUpdates).toHaveLength(0);

      // Save + ratio:0.5 MUST NOT double-halve (25%) — only halved ONCE to 15 (30 -> 15)!
      const erTarget = makeLiveActor({
        id: "er-save",
        name: "Protected Wizard",
        hp: 50,
        maxHp: 50,
        flags: { "pf1-next": { erPoolRemaining: { "pfe-fire": 120 } } },
      });
      erTarget.pf1eNext = {
        stage4: {
          derived: {
            defenses: {
              energyResistancePools: [
                { id: "pfe-fire", energyType: "fire", value: 100, poolMax: 120 },
              ],
            },
          },
        },
      };
      const saveRes = recomputeLiveDrPoolDamageForActor(erTarget, {
        rawHitParts: [{ amount: 30, damageType: "fire" }],
        ratio: 0.5,
        saveContext: { saveType: "ref", saveEffect: "half", result: "pass" },
        isSpellOrSupernatural: true,
      });
      expect(saveRes.recomputed).toBe(true);
      expect(saveRes.finalHpDamage).toBe(0);
      // Pool absorbed 15 (50% of 30), NOT 7 (25% of 30)!
      expect(saveRes.drPoolUpdates[0]).toMatchObject({ kind: "energy-resistance", absorbed: 15, remainingAfter: 105 });
    });

    it("never suppresses Troll regen on resisted fire, guards energy riders from weapon material traits, and preserves turnsRemaining max", async () => {
      // 1. Troll with ER 10 fire takes 12 slashing + 6 fire via handlePF1NextChatAction -> fire resisted to 0 -> NO regen suppression!
      const troll = makeLiveActor({
        id: "troll-er",
        name: "Fire-Resistant Troll",
        hp: 60,
        maxHp: 63,
        con: 23,
        regen: "5 (acid or fire)",
        eres: { value: [{ amount: 10, types: ["fire"] }] },
      });
      const runtime: any = {
        systemId: "pf1-next",
        game: { user: { id: "gm", isGM: true } },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };

      await withMockGame({}, async () => {
        await handlePF1NextChatAction(
          {
            action: "applyDamageNext",
            targetId: null,
            targetUuid: null,
            attackIndex: 0,
            value: 12,
            ratio: 1,
            conditionId: null,
            duration: null,
            pinnedActors: [troll],
            rawHitParts: [
              { amount: 12, damageType: "slashing" },
              { amount: 6, damageType: "fire" },
            ],
          },
          runtime,
        );
      });
      expect(troll.system.attributes.hp.value).toBe(48);
      expect(troll.flags["pf1-next"]?.regenSuppressed).toBeUndefined();

      // 2. Devil (DR 10/good, Regen 5 (silver or good)) hit by Silver Flaming Longsword (8 slashing blocked to 0 + 4 fire):
      // Fire rider MUST NOT inherit weapon's `alchemicalSilver` trait!
      const devil = makeLiveActor({
        id: "devil-rider",
        name: "Bearded Devil",
        hp: 50,
        maxHp: 50,
        regen: "5 (silver or good)",
        dr: { value: [{ amount: 10, types: ["good"] }] },
      });
      await withMockGame({}, async () => {
        await devil.applyDamage(4, {
          resolveDefenses: false,
          damageInstances: [
            { amount: 8, damageType: "slashing", traits: ["alchemicalSilver"] },
            { amount: 4, damageType: "fire", traits: ["alchemicalSilver"] },
          ],
          defenseBreakdown: {
            totalDamage: 4,
            instances: [
              { damageType: "slashing", finalAmount: 0 },
              { damageType: "fire", finalAmount: 4 },
            ],
          },
        });
      });
      expect(devil.system.attributes.hp.value).toBe(46);
      expect(devil.flags["pf1-next"]?.regenSuppressed).toBeUndefined();

      // 3. Electric normalization + preserves Math.max(existing, 1) on turnsRemaining + Temp HP does NOT block suppression
      const elecTroll = makeLiveActor({
        id: "elec-troll",
        name: "Storm Troll",
        hp: 40,
        maxHp: 60,
        tempHp: 20,
        regen: "5 (electricity)",
        flags: { "pf1-next": { regenSuppressed: { suppressedBy: "electricity", turnsRemaining: 3 } } },
      });
      await withMockGame({}, async () => {
        await elecTroll.applyDamage(10, {
          damageInstances: [{ amount: 10, damageType: "electric" }],
          resolveDefenses: true,
        });
      });
      expect(elecTroll.system.attributes.hp.temp).toBe(10);
      expect(elecTroll.flags["pf1-next"]?.regenSuppressed?.suppressedBy).toBe("electricity");
      expect(elecTroll.flags["pf1-next"]?.regenSuppressed?.turnsRemaining).toBe(3);

      // 4. Compound AND regeneration suppression ("good and silver") requires BOTH tokens (silver alone fails; good+silver succeeds!)
      const pitDevil = makeLiveActor({
        id: "pit-and",
        name: "Archdevil",
        hp: 100,
        maxHp: 100,
        regen: "5 (good and silver)",
      });
      await withMockGame({}, async () => {
        await pitDevil.applyDamage(12, {
          resolveDefenses: false,
          damageInstances: [{ amount: 12, damageType: "slashing", traits: ["alchemicalSilver"] }],
          defenseBreakdown: { totalDamage: 12, instances: [{ damageType: "slashing", finalAmount: 12 }] },
        });
        expect(pitDevil.flags["pf1-next"]?.regenSuppressed).toBeUndefined();

        await pitDevil.applyDamage(12, {
          resolveDefenses: false,
          damageInstances: [{ amount: 12, damageType: "slashing", traits: ["alchemicalSilver", "good"] }],
          defenseBreakdown: { totalDamage: 12, instances: [{ damageType: "slashing", finalAmount: 12 }] },
        });
        expect(pitDevil.flags["pf1-next"]?.regenSuppressed?.suppressedBy).toBe("good and silver");
      });
    });

    it("forwards isAreaEffect in ActorPF#applyDamage (Swarm +50% AoE) and depletes Protection from Energy on Spell Apply All when finalHpDamage === 0", async () => {
      // 1. Spider Swarm taking Fireball (`isAreaEffect: true`) via actor.applyDamage deals 20 * 1.5 = 30!
      const swarm = makeLiveActor({
        id: "swarm-1",
        name: "Spider Swarm",
        hp: 40,
        maxHp: 40,
        swarmSize: "diminutive",
        flags: { "pf1-next": { swarmSize: "diminutive" } },
        items: [{ id: "r-sw", name: "Spider Swarm", type: "race", system: { creatureSubtypes: ["swarm"], size: "dim" } }],
      });
      // Inject swarmSize via traits/subtypes supported by extractActorDefenses
      swarm.system.traits.size = "dim";
      swarm.system.traits.creatureSubtypes = ["swarm"];

      await withMockGame({}, async () => {
        await swarm.applyDamage(20, {
          damageInstances: [{ amount: 20, damageType: "fire", isAreaEffect: true }],
          resolveDefenses: true,
          isSpellOrSupernatural: true,
          isAreaEffect: true,
        });
      });
      expect(swarm.system.attributes.hp.value).toBe(10); // 40 - 30 = 10!

      // 2. Spell Apply All depletes Protection from Energy pool even when finalHpDamage === 0!
      const protectedPc = makeLiveActor({
        id: "pc-pfe",
        name: "Kyra",
        hp: 40,
        maxHp: 40,
        flags: { "pf1-next": { erPoolRemaining: { "b-pfe": 120 } } },
      });
      protectedPc.pf1eNext = {
        stage4: {
          derived: {
            defenses: {
              energyResistancePools: [
                { id: "b-pfe", energyType: "fire", value: 100, poolMax: 120 },
              ],
            },
          },
        },
      };
      const tok = { id: "tok-pfe", actor: protectedPc, document: { id: "tok-pfe", uuid: "Scene.s1.Token.tok-pfe" } };
      const runtime: any = {
        systemId: "pf1-next",
        game: {
          user: { id: "gm", isGM: true, isActiveGM: true },
          users: { activeGM: { isSelf: true } },
          settings: {
            settings: new Set(),
            get: (_ns: string, key: string) => (key === "showNpcDcAndAc" ? "always" : undefined),
          },
        },
        canvas: { scene: { id: "s1" }, tokens: { get: () => tok, placeables: [tok] } },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };
      const spellResObj: any = {
        spellName: "Fireball",
        spellContext: { descriptors: ["fire"] },
        outcomes: [
          {
            targetId: "tok-pfe",
            targetUuid: "Scene.s1.Token.tok-pfe",
            affected: true,
            sr: { status: "none" },
            save: { status: "fail", saveType: "ref", effect: "half" },
            finalHpDamage: 0,
            rawDamageParts: [{ amount: 30, damageType: "fire" }],
            damage: {
              poolUpdates: [{ kind: "energy-resistance", id: "b-pfe", absorbed: 30, remainingBefore: 120, remainingAfter: 90 }],
              partBreakdowns: [{ damageType: "fire", finalDamage: 0 }],
            },
          },
        ],
      };
      cacheGmSpellSnapshot("msg-pfe-all", spellResObj);
      const msg: Record<string, any> = {
        id: "msg-pfe-all",
        timestamp: Date.now(),
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: false,
            authoringGmSessionId: getLocalGmSessionId(runtime),
            resolution: spellResObj,
          },
        },
        setFlag: vi.fn(async () => ({})),
      };

      await withMockGame({}, async () => {
        const applyRes = await handlePF1NextSpellOrEnricherAction(
          {
            action: "pf1-next-apply-all-damage",
            targetId: null,
            targetUuid: null,
            attackIndex: null,
            value: 0,
            ratio: 1,
            conditionId: null,
            duration: null,
          },
          msg,
          runtime,
        );
        expect(applyRes.applied).toBe(true);
      });
      expect(protectedPc.flags["pf1-next"]?.erPoolRemaining?.["b-pfe"]).toBe(90);
      expect(protectedPc.system.attributes.hp.value).toBe(40);
    });
  });

  /* ======================================================================== */
  /*  5. Auto-Apply Crits, Clustered Shots, Descriptors & Invisibility (#18.2)*/
  /* ======================================================================== */
  describe("5. Auto-Apply Confirmed Crits, Clustered Shots, Spell Descriptors & Invisibility Buffs (#18.2)", () => {
    it("accepts confirmed 'critical-hit', classifies 'concealment-miss' & 'mirror-image-popped' as misses, fixes Clustered Shots, attaches spell descriptors, and ignores See Invisibility / Invisibility Purge", async () => {
      const target = makeLiveActor({
        id: "orc-aa",
        name: "Orc",
        type: "npc",
        hp: 60,
        maxHp: 60,
        items: [
          { id: "b-see", name: "See Invisibility", type: "buff", system: { active: true } },
          { id: "b-purge", name: "Invisibility Purge", type: "buff", system: { active: true } },
        ],
      });
      const tok = { id: "tok-orc", actor: target, document: { id: "tok-orc", uuid: "Scene.s1.Token.tok-orc", hidden: false, disposition: -1 } };
      const runtime: any = {
        systemId: "pf1-next",
        game: {
          user: { id: "gm", isGM: true, isActiveGM: true },
          users: { activeGM: { isSelf: true }, get: () => ({ id: "gm", isGM: true, name: "GM" }) },
          settings: {
            get: (_ns: string, key: string) => {
              if (key === "autoApplyFastPlayMode") return "gm-only";
              if (key === "showNpcDcAndAc") return "always";
              return false;
            },
          },
        },
        canvas: { tokens: { get: () => tok, placeables: [tok] } },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };

      // 1. Confirmed critical hit + concealment-miss + mirror-image-popped
      const critMsg: Record<string, any> = {
        id: "msg-crit",
        author: { id: "gm" },
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            targetTokenId: "tok-orc",
            targetTokenUuid: "Scene.s1.Token.tok-orc",
            attackerActorUuid: "Actor.pc-1",
            resolution: {
              actionName: "Longsword",
              attacks: [
                { index: 0, hitStatus: "critical-hit", finalHpDamage: 24 },
                { index: 1, hitStatus: "concealment-miss", finalHpDamage: 0 },
                { index: 2, hitStatus: "mirror-image-popped", finalHpDamage: 0 },
              ],
            },
            rawDamageInstancesByAttack: {
              "0": [{ amount: 24, damageType: "slashing" }],
            },
          },
        },
        setFlag: vi.fn(async () => ({})),
      };

      const critCandidates = extractAutoApplyCandidates(critMsg, runtime);
      expect(critCandidates).toHaveLength(3);
      expect(critCandidates[0].hit).toBe(true);
      expect(critCandidates[0].criticalStatus).toBe("confirmed");
      expect(critCandidates[1].hit).toBe(false);
      expect(critCandidates[2].hit).toBe(false);

      await withMockGame({}, async () => {
        const proc = await processAutoApplyChatMessage(critMsg, runtime);
        expect(proc.applied).toBe(1);
      });
      // Target has See Invisibility & Invisibility Purge -> NOT rejected as hidden; took 24 crit damage!
      expect(target.system.attributes.hp.value).toBe(36);

      // 2. Clustered Shots reads `finalHpDamage` and forwards `rawDamageInstancesByAttack.clustered`
      const clusteredMsg: Record<string, any> = {
        id: "msg-cluster",
        author: { id: "gm" },
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            targetTokenId: "tok-orc",
            targetTokenUuid: "Scene.s1.Token.tok-orc",
            attackerActorUuid: "Actor.pc-1",
            resolution: {
              actionName: "Longbow",
              clusteredShotsApplied: true,
              hitCount: 2,
              clusteredDamage: {
                finalHpDamage: 18,
                auditLines: [{ damageType: "piercing", finalAmount: 18 }],
              },
              attacks: [
                { index: 0, hitStatus: "hit", finalHpDamage: 10 },
                { index: 1, hitStatus: "hit", finalHpDamage: 8 },
              ],
            },
            rawDamageInstancesByAttack: {
              clustered: [{ amount: 28, damageType: "piercing", traits: ["magic"], hitGroup: 0 }],
            },
          },
        },
      };
      const clusterCands = extractAutoApplyCandidates(clusteredMsg, runtime);
      expect(clusterCands).toHaveLength(1);
      expect(clusterCands[0].netDamage).toBe(18);
      expect(clusterCands[0].rawHitParts).toHaveLength(1);
      expect(clusterCands[0].rawHitParts[0].traits).toContain("magic");

      // 3. Spell candidates attach `spellContext.descriptors` (e.g., Holy Smite ["good"]) to rawHitParts
      const holySmiteMsg: Record<string, any> = {
        id: "msg-holy",
        author: { id: "gm" },
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: false,
            casterActorUuid: "Actor.pc-cleric",
            resolution: {
              spellName: "Holy Smite",
              spellContext: { descriptors: ["good"] },
              outcomes: [
                {
                  targetId: "tok-orc",
                  targetUuid: "Scene.s1.Token.tok-orc",
                  affected: true,
                  finalHpDamage: 15,
                  rawDamageParts: [{ amount: 15, damageType: "untyped" }],
                },
              ],
            },
          },
        },
      };
      const spellCands = extractAutoApplyCandidates(holySmiteMsg, runtime);
      expect(spellCands).toHaveLength(1);
      expect(spellCands[0].rawHitParts[0].traits).toContain("good");

      // 4. Sap / Merciful nonlethal auto-apply applies nonlethal (NOT lethal!)
      const sapTarget = makeLiveActor({ id: "sap-orc", name: "Bandit", type: "npc", hp: 20, maxHp: 20 });
      const sapTok = { id: "tok-sap", actor: sapTarget, document: { id: "tok-sap", uuid: "Scene.s1.Token.tok-sap", hidden: false, disposition: -1 } };
      const sapRuntime = {
        ...runtime,
        canvas: { tokens: { get: () => sapTok, placeables: [sapTok] } },
      };
      const sapMsg: Record<string, any> = {
        id: "msg-sap-aa",
        author: { id: "gm" },
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            targetTokenId: "tok-sap",
            targetTokenUuid: "Scene.s1.Token.tok-sap",
            attackerActorUuid: "Actor.pc-1",
            resolution: {
              actionName: "Sap",
              attacks: [
                {
                  index: 0,
                  hitStatus: "hit",
                  finalHpDamage: 11,
                  damage: { finalHpDamage: 11, nonlethalDamage: 11, auditLines: [{ damageType: "bludgeoning", finalAmount: 11, nonlethal: true }] },
                },
              ],
            },
            rawDamageInstancesByAttack: {
              "0": [{ amount: 11, damageType: "bludgeoning", nonlethal: true }],
            },
          },
        },
        setFlag: vi.fn(async () => ({})),
      };
      await withMockGame({}, async () => {
        const res = await processAutoApplyChatMessage(sapMsg, sapRuntime);
        expect(res.applied).toBe(1);
      });
      expect(sapTarget.system.attributes.hp.value).toBe(20);
      expect(sapTarget.system.attributes.hp.nonlethal).toBe(11);

      // 5. Player hitting enemy with "See Invisibility" succeeds, while enemy with "Greater Invisibility" fails with target-hidden-zero-wire!
      const playerActor = makeLiveActor({ id: "pc-att", name: "Valeros", type: "character" });
      const visibleFoe = makeLiveActor({
        id: "foe-see",
        name: "Mage",
        type: "npc",
        hp: 40,
        maxHp: 40,
        items: [{ id: "b1", name: "See Invisibility", type: "buff", system: { active: true } }],
      });
      const invisFoe = makeLiveActor({
        id: "foe-inv",
        name: "Invisible Rogue",
        type: "npc",
        hp: 40,
        maxHp: 40,
        items: [{ id: "b2", name: "Greater Invisibility", type: "buff", system: { active: true } }],
      });
      const tokSee = { id: "tok-see", actor: visibleFoe, document: { id: "tok-see", uuid: "Scene.s1.Token.tok-see", hidden: false, disposition: -1 } };
      const tokInv = { id: "tok-inv", actor: invisFoe, document: { id: "tok-inv", uuid: "Scene.s1.Token.tok-inv", hidden: false, disposition: -1 } };
      const playerRuntime: any = {
        systemId: "pf1-next",
        game: {
          user: { id: "gm", isGM: true, isActiveGM: true },
          users: {
            activeGM: { isSelf: true },
            get: (id: string) => (id === "u-p1" ? { id: "u-p1", isGM: false, name: "Player 1" } : { id: "gm", isGM: true, name: "GM" }),
          },
          actors: { get: (id: string) => (id === "pc-att" ? playerActor : null) },
          settings: {
            get: (_ns: string, key: string) => {
              if (key === "autoApplyFastPlayMode") return "authenticated-owner";
              if (key === "showNpcDcAndAc") return "always";
              return false;
            },
          },
        },
        canvas: {
          tokens: {
            get: (id: string) => (id === "tok-see" ? tokSee : (id === "tok-inv" ? tokInv : undefined)),
            placeables: [tokSee, tokInv],
          },
        },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };
      playerActor.testUserPermission = () => true;

      const makePlayerHitMsg = (id: string, tokId: string, tokUuid: string) => ({
        id,
        author: { id: "u-p1" },
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: false,
            targetTokenId: tokId,
            targetTokenUuid: tokUuid,
            attackerActorUuid: "Actor.pc-att",
            resolution: {
              actionName: "Longsword",
              attacks: [{ index: 0, hitStatus: "hit", finalHpDamage: 10 }],
            },
            rawDamageInstancesByAttack: { "0": [{ amount: 10, damageType: "slashing" }] },
          },
        },
        setFlag: vi.fn(async () => ({})),
      });

      await withMockGame({}, async () => {
        const resSee = await processAutoApplyChatMessage(makePlayerHitMsg("msg-see", "tok-see", "Scene.s1.Token.tok-see"), playerRuntime);
        expect(resSee.applied).toBe(1);
        expect(visibleFoe.system.attributes.hp.value).toBe(30);

        const resInv = await processAutoApplyChatMessage(makePlayerHitMsg("msg-inv", "tok-inv", "Scene.s1.Token.tok-inv"), playerRuntime);
        expect(resInv.applied).toBe(0);
        expect(resInv.decisions[0]?.reason).toBe("target-hidden-zero-wire");
        expect(invisFoe.system.attributes.hp.value).toBe(40);
      });
    });
  });

  /* ======================================================================== */
  /*  6. Fast Healing/Regen Dual-Heal & AltHpAdjustPopoverPF (#18.13, #18.14) */
  /* ======================================================================== */
  describe("6. Fast Healing & Regeneration Dual-Heal + AltHpAdjustPopoverPF (#18.13, #18.14)", () => {
    it("triggers Fast Healing at full HP when nonlethal > 0, and heals full Regeneration/Fast Healing nonlethal without clamping to missing lethal HP", async () => {
      // 1. Fast Healing 5 at 30/30 lethal HP + 35 nonlethal
      const fhActor = makeLiveActor({
        id: "fh-nl",
        name: "Fast Healer",
        hp: 30,
        maxHp: 30,
        nonlethal: 35,
        fastHealing: "5",
      });
      await withMockGame({}, async () => {
        const res = await processActorCombatTurnStart(fhActor, {
          combat: { round: 2 },
          gameObj: { user: { isActiveGM: true }, actors: [fhActor], scenes: [], time: { worldTime: 12 } },
          ChatMessageClass: { create: vi.fn() },
          canvasObj: null,
        });
        expect(res.events.some((e: any) => e.kind === "fast-healing-tick" && e.amountHealed === 5)).toBe(true);
      });
      expect(fhActor.system.attributes.hp.value).toBe(30);
      expect(fhActor.system.attributes.hp.nonlethal).toBe(30);

      // Turn-Start Strip also surfaces Fast Healing at 30/30 lethal + 35 nonlethal
      const strip = buildTurnStartStripContext(
        {
          id: "fh-nl",
          name: "Fast Healer",
          isOwner: true,
          hasPlayerOwner: true,
          hp: 30,
          maxHp: 30,
          nonlethal: 35,
          fastHealing: 5,
        },
        { isGM: true },
      );
      expect(strip.prompts.some((p) => p.kind === "fast-healing" && p.amount === 5)).toBe(true);

      // 2. Troll with Regeneration 5 at 61/63 lethal HP + 20 nonlethal -> heals lethal to 63 AND nonlethal by full 5 (20 -> 15, NOT 18!)
      const troll = makeLiveActor({
        id: "troll-dual",
        name: "Cave Troll",
        hp: 61,
        maxHp: 63,
        nonlethal: 20,
        con: 23,
        regen: "5 (acid or fire)",
      });
      await withMockGame({}, async () => {
        await processActorCombatTurnStart(troll, {
          combat: { round: 3 },
          gameObj: { user: { isActiveGM: true }, actors: [troll], scenes: [], time: { worldTime: 18 } },
          ChatMessageClass: { create: vi.fn() },
          canvasObj: null,
        });
      });
      expect(troll.system.attributes.hp.value).toBe(63);
      expect(troll.system.attributes.hp.nonlethal).toBe(15);
    });

    it("AltHpAdjustPopoverPF forwards incorporeal/swarm/regen/undead defenses into preview and builds audit card from actual post-apply snapshot", async () => {
      const ghost = makeLiveActor({
        id: "ghost-1",
        name: "Incorporeal Ghost",
        type: "npc",
        hp: 45,
        maxHp: 45,
        con: null,
        creatureTypes: ["undead"],
      });
      ghost.system.traits.creatureSubtypes = ["incorporeal"];

      const createdCards: Record<string, any>[] = [];
      const origChatMessage = (globalThis as Record<string, unknown>).ChatMessage;
      (globalThis as Record<string, unknown>).ChatMessage = {
        create: vi.fn(async (data: Record<string, any>) => {
          createdCards.push(data);
          return data;
        }),
        getWhisperRecipients: () => [{ id: "gm-1" }],
      };

      try {
        await withMockGame({ showNpcDcAndAc: "always" }, async () => {
          const popover = new AltHpAdjustPopoverPF(ghost, { mode: "damage" });
          const ctx = await popover._prepareContext();
          // Default damageType is untyped; switch to fire & 20 via DOM/context check or apply
          expect(ctx.preview.before.hp).toBe(45);

          // Simulate applying 20 fire with resolveDefenses: true against Incorporeal Ghost
          // Non-magical fire damage vs incorporeal deals 0 (or magical/spell fire deals 50% = 10)
          // Verify preview and live applyDamage BOTH see incorporeal!
          const origPrepare = await popover._prepareContext();
          expect(origPrepare.actorName).toBe("Incorporeal Ghost");

          // Set internal amount=20 and damageType="fire" via render listeners
          const listeners = new Map<string, (ev: any) => void>();
          const fakeInput = (name: string) => ({
            addEventListener: (ev: string, fn: (e: any) => void) => listeners.set(`${name}:${ev}`, fn),
          });
          popover.element = {
            querySelector: (sel: string) => {
              if (sel.includes('name="amount"')) return fakeInput("amount");
              if (sel.includes('name="damageType"')) return fakeInput("damageType");
              if (sel.includes('name="resolveDefenses"')) return fakeInput("resolveDefenses");
              if (sel.includes('name="isMagicalHealing"')) return fakeInput("isMagicalHealing");
              if (sel.includes('name="dualHeal"')) return fakeInput("dualHeal");
              if (sel.includes('name="reason"')) return fakeInput("reason");
              return null;
            },
          };
          popover.close = vi.fn(async () => undefined);
          popover._onRender({}, {});
          listeners.get("amount:input")?.({ target: { value: "20" } });
          listeners.get("damageType:change")?.({ target: { value: "fire" } });

          const updatedCtx = await popover._prepareContext();
          // Bestiary p. 301 RAW (Wave 3A+3B): non-magical fire vs Incorporeal Ghost deals 0 (HP 45 -> 45, NOT unmitigated 25!)
          expect(updatedCtx.preview.after.hp).toBe(45);
          expect(updatedCtx.preview.effectiveAmount).toBe(0);

          // Apply and verify audit card matches actual post-apply HP (45 -> 45, NOT stale 45 -> 25!)
          await AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.apply.call(popover);
          expect(ghost.system.attributes.hp.value).toBe(45);
          expect(createdCards).toHaveLength(1);
          expect(createdCards[0]!.content).toContain("45/45 → 45/45");
          expect(createdCards[0]!.content).not.toContain("25/45");

          // Force damage vs Incorporeal Ghost deals full 100% (20 -> HP 45 -> 25) in both preview and apply
          listeners.get("damageType:change")?.({ target: { value: "force" } });
          const forceCtx = await popover._prepareContext();
          expect(forceCtx.preview.after.hp).toBe(25);
          expect(forceCtx.preview.effectiveAmount).toBe(20);
          await AltHpAdjustPopoverPF.DEFAULT_OPTIONS.actions.apply.call(popover);
          expect(ghost.system.attributes.hp.value).toBe(25);
        });
      } finally {
        (globalThis as Record<string, unknown>).ChatMessage = origChatMessage;
      }
    });
  });
});
