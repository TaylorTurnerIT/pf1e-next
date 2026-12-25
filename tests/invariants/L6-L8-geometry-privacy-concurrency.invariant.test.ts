import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  NEG_INF_WIRE_SENTINEL,
  POS_INF_WIRE_SENTINEL,
  computeSpreadReachableCells,
  decodeRegionGeometryFromWire,
  evaluateReplayGeometryContainsToken,
  serializeRegionGeometryForWire,
  testComposedRegionHorizontal,
} from "../../module/combat-next/aoe-geometry";
import { isAuthoritativeSpatialWriterReady } from "../../module/combat-next/aura-manager";
import {
  buildSpellChatCardViewModel,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  MAX_APPLIED_OPS,
  MAX_PRIVATE_GM_SNAPSHOTS,
  acquireGmWriterLease,
  bindPrePublicationSpellCapture,
  buildCanonicalOpId,
  buildNextAppliedOpsLedger,
  buildPrivateSnapshotKey,
  cacheGmSpellSnapshot,
  captureGmSpellSnapshotOnCreate,
  checkAppliedOpsEligibility,
  checkHiddenOpReceiptEligibility,
  clearGmSnapshotCache,
  clearGmWriterStateForTests,
  clearLockStateForTests,
  clearPrePublicationCapturesForTests,
  deferAfterLocks,
  evaluateCardAutomationEligibility,
  findPersistedGmSnapshot,
  findPersistedGmSpellSnapshot,
  getLocalGmSessionId,
  handlePF1NextChatAction,
  handlePF1NextSpellOrEnricherAction,
  handleSpellActionReplySocketMessage,
  handleSpellAoECaptureReplySocketMessage,
  handleSpellAoECaptureSocketMessage,
  handleSpellSaveSocketMessage,
  handleSpellSrSocketMessage,
  hydrateAttackCardForViewer,
  hydrateNextCardForViewer,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  readHiddenOpReceipts,
  recomputeLiveDrPoolDamageForActor,
  reconcileHiddenOpReceipt,
  recordHiddenOpReceipt,
  registerPF1NextRuntime,
  releaseGmWriterLease,
  requestPrePublicationSpellCapture,
  setLocalGmSessionIdForTests,
  withActorLock,
  withCardLock,
  withOrderedLocks,
} from "../../module/ux-next/foundry-bindings";
import { commitSpellResources, executeSpellCast, placeAndCaptureSpellTemplate } from "../../module/applications/actor/alt-spell-bridge.mjs";
import { projectFigmentOpacityByObserver } from "../../module/ux-next/canvas/foundry-figment-bridge.mjs";
import { installFoundryModuleShims } from "./_foundry-stub";

/**
 * Domains L6, L7 & L8 — Foundry v14 Geometry/Spreads, Zero-Wire Confidentiality,
 * Settings Scope, Turn-Tick Button Pruning & Pending-Only SR.
 * Grounded in Foundry v14.371.0 source (`client-settings.mjs`, `server-backend.mjs`,
 * `region.mjs`, `data.mjs`) and Master Spec v2.5 (§6–§7 L6–L8).
 */
describe("L6–L8 — Geometry, Zero-Wire Confidentiality & Concurrency Invariants", () => {
  describe("L7.1 — Zero-Wire Confidentiality & Scope Audit", () => {
    it("[L7.1-A] module/settings.mjs registers pf1.gmAttackSnapshots with scope: 'client' (NOT 'user') and allowAutoHiddenTargetMutation world toggle", () => {
      const settingsPath = path.resolve(process.cwd(), "module/settings.mjs");
      const source = fs.readFileSync(settingsPath, "utf8");
      const blockMatch = source.match(/register\(PF1CONST\.SYSTEM_ID,\s*"gmAttackSnapshots",\s*\{[\s\S]*?\}\);/);
      expect(blockMatch).not.toBeNull();
      const scopeMatch = blockMatch![0].match(/scope:\s*"([^"]+)"/);
      expect(scopeMatch?.[1]).toBe("client");

      const hiddenToggleMatch = source.match(/register\(PF1CONST\.SYSTEM_ID,\s*"allowAutoHiddenTargetMutation",\s*\{[\s\S]*?\}\);/);
      expect(hiddenToggleMatch).not.toBeNull();
      expect(hiddenToggleMatch![0]).toMatch(/scope:\s*"world"/);
      expect(hiddenToggleMatch![0]).toMatch(/default:\s*true/);
    });

    it("[L7.1-B] buildSpellChatCardViewModel hides caster.id under omitNpcCasterStats (gmPrivacyMode + NPC caster)", () => {
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "Actor.secretBoss123",
          name: "Secret Lich",
          casterLevel: 12,
          spellPenetrationBonus: 2,
          isNpc: true,
        },
        sr: true,
        save: { type: "ref", dc: 19, effect: "half" },
        damageParts: [{ amount: 30, damageType: "fire" }],
        targets: [
          {
            id: "tok-pc1",
            name: "Valeros",
            disposition: "friendly",
            isNpc: false,
            saves: { fort: 8, ref: 5, will: 4 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const vm = buildSpellChatCardViewModel(resolution, {
        viewer: "player",
        gmPrivacyMode: true,
      });
      expect(vm.caster.id).toBe("npc-caster");
    });

    it("[L7.1-C] pruneUnauthorizedChatButtons prunes turn-tick action buttons (pf1-next-stop-bleed) for non-owners", () => {
      const fakeBtn = {
        dataset: { pf1NextAction: "pf1-next-stop-bleed", targetUuid: "Scene.s1.Token.t-enemy" },
        disabled: false,
        hidden: false,
        removed: false,
        setAttribute() {},
        remove() {
          this.removed = true;
        },
      };
      const fakeRoot = {
        querySelectorAll: () => [fakeBtn],
      };
      pruneUnauthorizedChatButtons(
        fakeRoot,
        { id: "msg-tick", flags: { "pf1-next": { type: "turn-tick" } } },
        {
          game: {
            user: { isGM: false },
            scenes: {
              get: () => ({
                tokens: {
                  get: () => ({
                    id: "t-enemy",
                    actor: { id: "npc-1", isOwner: false },
                  }),
                },
              }),
            },
          },
        } as never,
      );
      const isHiddenOrRemoved = fakeBtn.removed || fakeBtn.hidden || fakeBtn.disabled;
      expect(isHiddenOrRemoved).toBe(true);
    });

    it("pending-only SR button stays hidden when all targets have SR 0 (holding boundary)", () => {
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: {
          id: "pc-wiz",
          name: "Ezren",
          casterLevel: 6,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: true,
        save: { type: "ref", dc: 17, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [
          {
            id: "tok-goblin",
            name: "Goblin",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 2, ref: 4, will: 0 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const vm = buildSpellChatCardViewModel(resolution, { viewer: "player", gmPrivacyMode: true });
      expect(vm.actions.srCheck).toBeNull();
    });
  });

  describe("L7.1 / L8 — Active-GM Pre-Flight Check on Player Socket Requests", () => {
    it("[L7.1-NO-GM] player Roll Save warns and returns applied:false when no active GM is connected", async () => {
      const warnings: string[] = [];
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        saveResolutionMode: "auto-npc-prompt-pc",
        caster: {
          id: "pc-wiz",
          name: "Ezren",
          casterLevel: 6,
          spellPenetrationBonus: 0,
          isNpc: false,
        },
        sr: false,
        save: { type: "ref", dc: 17, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [
          {
            id: "tok-pc1",
            name: "Valeros",
            disposition: "friendly",
            isNpc: false,
            saves: { fort: 8, ref: 5, will: 4 },
            sr: 0,
            defenses: {},
          },
        ],
      });
      const emitted: unknown[] = [];
      const msg = {
        id: "msg-no-gm",
        flags: {
          "pf1-next": {
            type: "spell-cast",
            resolution,
          },
        },
      };
      const outcome = await handlePF1NextSpellOrEnricherAction(
        {
          action: "pf1-next-save",
          targetId: "tok-pc1",
          targetUuid: null,
          attackIndex: null,
          value: null,
          ratio: 1,
          conditionId: null,
          duration: null,
        },
        msg as never,
        {
          game: {
            user: { id: "u-player", isGM: false },
            users: { activeGM: null },
            messages: {
              get: () => msg,
            },
            socket: {
              emit: (_ch: string, payload: unknown) => emitted.push(payload),
            },
            scenes: { active: null },
          },
          canvas: {
            tokens: {
              placeables: [
                {
                  id: "tok-pc1",
                  actor: {
                    id: "actor-pc1",
                    isOwner: true,
                    system: { attributes: { savingThrows: { ref: { total: 5 } } } },
                  },
                },
              ],
            },
          },
          ui: {
            notifications: {
              warn: (m: string) => warnings.push(m),
            },
          },
        } as never,
      );
      expect({ applied: outcome.applied, emittedCount: emitted.length }).toEqual({
        applied: false,
        emittedCount: 0,
      });
      expect(warnings.some((w) => /no active gm/i.test(w))).toBe(true);
    });
  });

  describe("Wave 3A — Client-Scoped Store Quota, Legacy Migration, Web-Lock Writer & Handover Stop Rule", () => {
    it("keys client snapshots by worldId:messageId, prunes committed entries at 200/world, refuses to evict pending receipts, and propagates storage errors", async () => {
      clearGmSnapshotCache();
      expect(buildPrivateSnapshotKey("m1", { systemId: "pf1-next", game: { world: { id: "w-alpha" } } })).toBe("w-alpha:m1");
      expect(buildPrivateSnapshotKey("m1", { systemId: "pf1-next", game: {} })).toBe("m1");

      let store: Record<string, Record<string, unknown>> = {};
      for (let i = 0; i < MAX_PRIVATE_GM_SNAPSHOTS; i += 1) {
        store[`w-alpha:old-${i}`] = {
          kind: "spell-cast",
          savedAt: 1000 + i,
          resolution: { id: `old-${i}` },
        };
      }
      // Put a pending hidden receipt on the oldest entry (old-0) so it MUST NEVER be evicted!
      store["w-alpha:old-0"]!.hiddenReceipts = {
        "op-pending-1": { state: "pending", cardTimestamp: 1000, startedAt: 1000 },
      };

      const makeRuntime = (failWrite = false) => ({
        systemId: "pf1-next",
        game: {
          world: { id: "w-alpha" },
          user: { id: "gm-1", isGM: true, isActiveGM: true },
          settings: {
            settings: new Set(["pf1-next.gmAttackSnapshots"]),
            get: (_ns: string, k: string) => (k === "gmAttackSnapshots" ? store : undefined),
            set: async (_ns: string, k: string, val: Record<string, Record<string, unknown>>) => {
              if (failWrite) throw new Error("QuotaExceededError");
              if (k === "gmAttackSnapshots") store = val;
            },
          },
        },
      });

      // Adding #201 evicts oldest COMMITTED entry (old-1), preserving pending old-0!
      await cacheGmSpellSnapshot("new-201", { id: "new-201" } as never, makeRuntime() as never);
      expect(Object.keys(store)).toHaveLength(MAX_PRIVATE_GM_SNAPSHOTS);
      expect(store["w-alpha:old-0"]).toBeDefined();
      expect(store["w-alpha:old-1"]).toBeUndefined();
      expect(store["w-alpha:new-201"]).toBeDefined();

      // Storage write errors MUST reject (fail-closed) rather than silently swallowing
      await expect(
        persistPrivateGmSnapshot("fail-write", { resolution: {} as never, tacticalTags: [], authoritative: true }, makeRuntime(true) as never),
      ).rejects.toThrow("QuotaExceededError");

      // When ALL 200 entries hold pending hidden receipts, adding #201 MUST fail closed without evicting any pending entry!
      store = {};
      for (let i = 0; i < MAX_PRIVATE_GM_SNAPSHOTS; i += 1) {
        store[`w-alpha:p-${i}`] = {
          kind: "spell-cast",
          savedAt: 1000 + i,
          resolution: { id: `p-${i}` },
          hiddenReceipts: { [`op-${i}`]: { state: "pending", cardTimestamp: 1000 + i, startedAt: 1000 + i } },
        };
      }
      await expect(
        cacheGmSpellSnapshot("overflow-blocked", { id: "overflow" } as never, makeRuntime() as never),
      ).rejects.toThrow(/pending hidden receipts/i);
      expect(Object.keys(store)).toHaveLength(MAX_PRIVATE_GM_SNAPSHOTS);
      expect(store["w-alpha:p-0"]).toBeDefined();

      // Pending receipt helper writes cleanly when under quota
      store = {};
      await recordHiddenOpReceipt(
        "msg-hid",
        "op-hid-1",
        { state: "pending", cardTimestamp: 5000, startedAt: 5000 },
        makeRuntime() as never,
      );
      expect((store["w-alpha:msg-hid"]?.hiddenReceipts as Record<string, { state: string }>)?.["op-hid-1"]?.state).toBe("pending");
    });

    it("idempotently migrates pre-existing legacy whispered gm-snapshot messages AND world/user DB snapshot settings", async () => {
      const legacyMsgs: Array<{ id: string; flags: Record<string, Record<string, unknown>>; delete: () => Promise<void> }> = [];
      const makeMsg = (id: string, type: string) => {
        const rec = {
          id,
          flags: { "pf1-next": { type, parentMessageId: "parent-1" } },
          delete: async () => {
            const idx = legacyMsgs.indexOf(rec);
            if (idx >= 0) legacyMsgs.splice(idx, 1);
          },
        };
        return rec;
      };
      legacyMsgs.push(makeMsg("legacy-snap-1", "gm-snapshot"), makeMsg("normal-card-1", "strike-attack"), makeMsg("legacy-snap-2", "gm-snapshot"));

      const worldDocs: Array<{ id: string; key: string; delete: () => Promise<void> }> = [];
      const makeWorldSetting = (id: string, key: string) => {
        const doc = {
          id,
          key,
          delete: async () => {
            const idx = worldDocs.indexOf(doc);
            if (idx >= 0) worldDocs.splice(idx, 1);
          },
        };
        return doc;
      };
      worldDocs.push(makeWorldSetting("set-1", "pf1.gmAttackSnapshots"), makeWorldSetting("set-2", "pf1.otherSetting"));

      const runtime = {
        systemId: "pf1-next",
        game: {
          user: { id: "gm-1", isGM: true, isActiveGM: true },
          messages: { contents: legacyMsgs },
          settings: {
            storage: new Map<string, unknown>([["world", { contents: worldDocs }]]),
          },
        },
      };

      const pass1 = await migrateLegacyGmSnapshots(runtime as never);
      expect(pass1).toEqual({ deletedCompanionMessages: 2, clearedWorldSettings: 1 });
      expect(legacyMsgs.map((m) => m.id)).toEqual(["normal-card-1"]);
      expect(worldDocs.map((d) => d.key)).toEqual(["pf1.otherSetting"]);

      // Second run is strictly idempotent (zero work)
      const pass2 = await migrateLegacyGmSnapshots(runtime as never);
      expect(pass2).toEqual({ deletedCompanionMessages: 0, clearedWorldSettings: 0 });
    });

    it("enforces exclusive Web-Lock single-tab GM writer election and toggles authoritative spatial writer readiness", async () => {
      clearGmWriterStateForTests();
      expect(isAuthoritativeSpatialWriterReady()).toBe(false);

      // 1. Web Locks unavailable -> fail closed!
      const noLocks = await acquireGmWriterLease({
        game: { world: { id: "w-lock" }, user: { id: "gm-1", isGM: true, isActiveGM: true } },
        navigator: { locks: undefined },
        requireWebLocks: true,
      });
      expect(noLocks.acquired).toBe(false);
      expect(noLocks.reason).toBe("web-locks-unavailable");
      expect(isAuthoritativeSpatialWriterReady()).toBe(false);

      // 2. Contended Web Lock held by another tab -> fail closed!
      const contended = await acquireGmWriterLease({
        game: { world: { id: "w-lock" }, user: { id: "gm-1", isGM: true, isActiveGM: true } },
        navigator: {
          locks: {
            request: async (_name, _opts, cb) => cb(null),
          },
        },
        requireWebLocks: true,
      });
      expect(contended.acquired).toBe(false);
      expect(contended.reason).toBe("held-by-another-tab");
      expect(isAuthoritativeSpatialWriterReady()).toBe(false);

      // 3. Free Web Lock -> acquired and activates spatial writer; release deactivates cleanly!
      let lockReleased = false;
      const free = await acquireGmWriterLease({
        game: { world: { id: "w-lock" }, user: { id: "gm-1", isGM: true, isActiveGM: true } },
        navigator: {
          locks: {
            request: async (_name, _opts, cb) => {
              await cb({ name: _name });
              lockReleased = true;
            },
          },
        },
        requireWebLocks: true,
      });
      expect(free.acquired).toBe(true);
      expect(isAuthoritativeSpatialWriterReady()).toBe(true);

      releaseGmWriterLease();
      await new Promise((r) => setTimeout(r, 10));
      expect(lockReleased).toBe(true);
      expect(isAuthoritativeSpatialWriterReady()).toBe(false);
      clearGmWriterStateForTests();
    });

    it("enforces manual-only legacy cards, fail-closed cross-session handover stop rule, and allowAutoHiddenTargetMutation world setting", async () => {
      clearGmSnapshotCache();
      clearGmWriterStateForTests();
      setLocalGmSessionIdForTests("gm-session-B");

      // Legacy card without authoringGmSessionId -> manual-only (NEVER classified as public-only!)
      const legacyCheck = evaluateCardAutomationEligibility({
        messageFlags: { type: "spell-cast", gmPrivacyMode: false },
        hasLocalSnapshot: true,
      });
      expect(legacyCheck.allowed).toBe(false);
      expect(legacyCheck.mode).toBe("manual-only");

      // Cross-session card -> paused-handover with exact spec message
      const handoverCheck = evaluateCardAutomationEligibility({
        messageFlags: { type: "spell-cast", authoringGmSessionId: "gm-session-A" },
        hasLocalSnapshot: true,
      });
      expect(handoverCheck.allowed).toBe(false);
      expect(handoverCheck.mode).toBe("paused-handover");
      expect(handoverCheck.reason).toContain("captured on another GM browser session");

      // Same session but missing local snapshot -> paused-handover
      const missingSnapCheck = evaluateCardAutomationEligibility({
        messageFlags: { type: "spell-cast", authoringGmSessionId: "gm-session-B" },
        hasLocalSnapshot: false,
      });
      expect(missingSnapCheck.allowed).toBe(false);
      expect(missingSnapCheck.mode).toBe("paused-handover");

      // Live Apply All + Socket Save refuse legacy AND cross-session cards, and respect allowAutoHiddenTargetMutation: false!
      const visibleApply = vi.fn(async () => ({}));
      const hiddenApply = vi.fn(async () => ({}));
      const warnings: string[] = [];
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: { id: "pc-1", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
        sr: false,
        save: { type: "ref", dc: 18, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        saveResolutionMode: "auto-all",
        targets: [
          { id: "tok-vis", targetUuid: "Scene.s1.Token.tok-vis", name: "Orc", disposition: "hostile", isNpc: true, hidden: false, saves: { fort: 2, ref: 1, will: 1 }, sr: 0 },
          { id: "tok-hid", targetUuid: "Scene.s1.Token.tok-hid", name: "Hidden Assassin", disposition: "secret", isNpc: true, hidden: true, saves: { fort: 2, ref: 1, will: 1 }, sr: 0 },
        ],
      });

      let allowAutoHidden = false;
      const runtime: any = {
        systemId: "pf1-next",
        game: {
          user: { id: "gm-1", isGM: true, isActiveGM: true },
          users: { activeGM: { isSelf: true }, get: () => ({ id: "p-1", isGM: false }) },
          messages: { contents: [], get: () => null },
          settings: {
            settings: new Set(["pf1-next.gmAttackSnapshots"]),
            get: (_ns: string, k: string) => (k === "allowAutoHiddenTargetMutation" ? allowAutoHidden : {}),
            set: async () => undefined,
          },
        },
        canvas: {
          tokens: {
            placeables: [
              { id: "tok-vis", document: { id: "tok-vis", uuid: "Scene.s1.Token.tok-vis" }, actor: { id: "a-vis", name: "Orc", isOwner: true, applyDamage: visibleApply } },
              { id: "tok-hid", document: { id: "tok-hid", uuid: "Scene.s1.Token.tok-hid" }, actor: { id: "a-hid", name: "Hidden Assassin", isOwner: true, applyDamage: hiddenApply } },
            ],
          },
        },
        ui: { notifications: { info: vi.fn(), warn: (m: string) => warnings.push(m) } },
      };

      await cacheGmSpellSnapshot("msg-w3a", resolution, runtime);

      // 1. Legacy card (missing authoringGmSessionId) blocks Apply All
      const legacyOutcome = await handlePF1NextSpellOrEnricherAction(
        { action: "pf1-next-apply-all-damage", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
        { id: "msg-w3a", flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true } } },
        runtime,
      );
      expect(legacyOutcome.applied).toBe(false);
      expect(visibleApply).not.toHaveBeenCalled();

      // 2. Cross-session card blocks socket save too
      const crossMsg = { id: "msg-w3a", flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, authoringGmSessionId: "gm-session-A" } } };
      runtime.game.messages.get = () => crossMsg;
      const crossSocket = await handleSpellSaveSocketMessage(
        { eventType: "pf1NextSpellSaveRoll", messageId: "msg-w3a", targetId: "tok-vis" },
        "p-1",
        runtime,
      );
      expect(crossSocket).toBe(false);

      // 3. Matching session with allowAutoHiddenTargetMutation === false applies ONLY visible target and skips hidden target!
      const localMsg = { id: "msg-w3a", flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, authoringGmSessionId: getLocalGmSessionId(runtime) } } };
      const partialOutcome = await handlePF1NextSpellOrEnricherAction(
        { action: "pf1-next-apply-all-damage", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
        localMsg,
        runtime,
      );
      expect(partialOutcome.applied).toBe(true);
      expect(partialOutcome.count).toBe(1);
      expect(visibleApply).toHaveBeenCalledTimes(1);
      expect(hiddenApply).not.toHaveBeenCalled();
      expect(warnings.some((w) => /automatic hidden-target mutation is disabled/i.test(w))).toBe(true);

      allowAutoHidden = true;
      clearGmWriterStateForTests();
    });
  });

  describe("Wave 3B (L6) — Foundry v14 Geometry, Grid-Intersection Spread Dijkstra & Pre-Publication Originating-Scene Capture", () => {
    it("computes exact PF1e Grid-Intersection 1-2-1-2 open-field spread counts (5ft=4, 10ft=12, 15ft=24, 20ft Fireball=44 = 11/quadrant)", () => {
      const origin = { x: 500, y: 500 }; // exact grid intersection (gridSizePx = 100)
      const c5 = computeSpreadReachableCells({ originPx: origin, radiusFt: 5, gridSizePx: 100 });
      const c10 = computeSpreadReachableCells({ originPx: origin, radiusFt: 10, gridSizePx: 100 });
      const c15 = computeSpreadReachableCells({ originPx: origin, radiusFt: 15, gridSizePx: 100 });
      const c20 = computeSpreadReachableCells({ originPx: origin, radiusFt: 20, gridSizePx: 100 });

      expect(c5.size).toBe(4);
      expect(c10.size).toBe(12);
      expect(c15.size).toBe(24);
      expect(c20.size).toBe(44);
      // Verify 11 squares per quadrant on 20-ft Fireball
      const qPP = Array.from(c20.values()).filter((c) => c.gx >= 5 && c.gy >= 5);
      const qPN = Array.from(c20.values()).filter((c) => c.gx >= 5 && c.gy < 5);
      const qNP = Array.from(c20.values()).filter((c) => c.gx < 5 && c.gy >= 5);
      const qNN = Array.from(c20.values()).filter((c) => c.gx < 5 && c.gy < 5);
      expect([qPP.length, qPN.length, qNP.length, qNN.length]).toEqual([11, 11, 11, 11]);
    });

    it("enforces first-square origin wall exclusion, around-corner wall-wrap inclusion, and sealed-room exclusion for spreads", () => {
      const segHit = (a: { x: number; y: number }, b: { x: number; y: number }, wx1: number, wy1: number, wx2: number, wy2: number) => {
        const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
          (qx - px) * (ry - py) - (qy - py) * (rx - px);
        const onSeg = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
          Math.min(px, rx) - 1e-6 <= qx && qx <= Math.max(px, rx) + 1e-6 && Math.min(py, ry) - 1e-6 <= qy && qy <= Math.max(py, ry) + 1e-6;
        const o1 = orient(a.x, a.y, b.x, b.y, wx1, wy1);
        const o2 = orient(a.x, a.y, b.x, b.y, wx2, wy2);
        const o3 = orient(wx1, wy1, wx2, wy2, a.x, a.y);
        const o4 = orient(wx1, wy1, wx2, wy2, b.x, b.y);
        if (((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6)) && ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6))) {
          return true;
        }
        return (
          (Math.abs(o1) <= 1e-6 && onSeg(a.x, a.y, wx1, wy1, b.x, b.y))
          || (Math.abs(o2) <= 1e-6 && onSeg(a.x, a.y, wx2, wy2, b.x, b.y))
          || (Math.abs(o3) <= 1e-6 && onSeg(wx1, wy1, a.x, a.y, wx2, wy2))
          || (Math.abs(o4) <= 1e-6 && onSeg(wx1, wy1, b.x, b.y, wx2, wy2))
        );
      };

      // 1. First-square wall at origin: vertical wall at x=500 from y=0..1000 splits left vs right at origin (500,500)
      // Shift wall to x=505 so origin (500,500) is strictly on left side -> right seed cells (5,4) and (5,5) are blocked!
      const blockedOrigin = computeSpreadReachableCells({
        originPx: { x: 500, y: 500 },
        radiusFt: 5,
        gridSizePx: 100,
        testWallCollision: (a, b) => segHit(a, b, 505, 0, 505, 1000),
      });
      expect(blockedOrigin.has("4,4")).toBe(true);
      expect(blockedOrigin.has("4,5")).toBe(true);
      expect(blockedOrigin.has("5,4")).toBe(false);
      expect(blockedOrigin.has("5,5")).toBe(false);

      // 2. Around-corner wall wrap: vertical wall at x=200, y=0..300; origin intersection at (100,200);
      // cell (2,2) behind wall is blocked straight-line, yet reachable around the gap at y>=300 within 20ft!
      const wrapped = computeSpreadReachableCells({
        originPx: { x: 100, y: 200 },
        radiusFt: 20,
        gridSizePx: 100,
        testWallCollision: (a, b) => segHit(a, b, 200, 0, 200, 300),
      });
      expect(wrapped.has("2,2")).toBe(true);
      expect(wrapped.get("2,2")!.costFt).toBeLessThanOrEqual(20);

      // 3. Sealed room exclusion: box enclosing cell (2,2) [x=200..300, y=200..300] completely -> NEVER reachable!
      const sealedWalls = [
        [200, 200, 300, 200],
        [300, 200, 300, 300],
        [300, 300, 200, 300],
        [200, 300, 200, 200],
      ] as const;
      const sealed = computeSpreadReachableCells({
        originPx: { x: 100, y: 200 },
        radiusFt: 20,
        gridSizePx: 100,
        testWallCollision: (a, b) => sealedWalls.some(([x1, y1, x2, y2]) => segHit(a, b, x1, y1, x2, y2)),
      });
      expect(sealed.has("2,2")).toBe(false);
    });

    it("enforces composed Region holes, elevation topInclusive & wire sentinels, restriction single-level, and selfOrigin-only emanation attachment", async () => {
      // Composed shapes: outer 400px circle minus inner 100px hole
      const shapes = [
        { type: "circle", x: 500, y: 500, radius: 400 },
        { type: "circle", x: 500, y: 500, radius: 100, hole: true },
      ];
      expect(testComposedRegionHorizontal(shapes, { x: 500, y: 500 })).toBe(false);
      expect(testComposedRegionHorizontal(shapes, { x: 700, y: 500 })).toBe(true);

      // Elevation wire sentinel round-trip + topInclusive: false + restriction.enabled single-level
      const wire = serializeRegionGeometryForWire({
        type: "circle",
        x: 500,
        y: 500,
        radius: 400,
        levels: new Set(["lvl-1", "lvl-2"]),
        restriction: { enabled: true, type: "move", priority: 0 },
        elevation: { bottom: -Infinity, top: 20, topInclusive: false },
      });
      expect(wire?.levels).toEqual(["lvl-1", "lvl-2"]);
      expect((wire?.elevation as Record<string, unknown>)?.bottom).toBe(NEG_INF_WIRE_SENTINEL);
      const wirePos = serializeRegionGeometryForWire({
        type: "circle",
        x: 0,
        y: 0,
        radius: 100,
        elevation: { bottom: 0, top: Infinity },
      });
      expect((wirePos?.elevation as Record<string, unknown>)?.top).toBe(POS_INF_WIRE_SENTINEL);

      const decoded = decodeRegionGeometryFromWire(wire)!;
      expect(decoded.levels instanceof Set).toBe(true);
      expect(decoded.elevation?.bottom).toBe(-Infinity);
      // Level 2 excluded because restriction.enabled constrains to first level ("lvl-1"); elevation 20 excluded because topInclusive: false!
      expect(
        evaluateReplayGeometryContainsToken(
          decoded,
          { center: { x: 500, y: 500 }, document: { level: "lvl-1", elevation: 15 } },
          {},
        ),
      ).toBe(true);
      expect(
        evaluateReplayGeometryContainsToken(
          decoded,
          { center: { x: 500, y: 500 }, document: { level: "lvl-1", elevation: 20 } },
          {},
        ),
      ).toBe(false);
      expect(
        evaluateReplayGeometryContainsToken(
          decoded,
          { center: { x: 500, y: 500 }, document: { level: "lvl-2", elevation: 15 } },
          {},
        ),
      ).toBe(false);

      // Self-origin emanation attaches to caster token ONLY when templateSpec.selfOrigin === true
      const placedPayloads: Record<string, unknown>[] = [];
      const mockCanvas = {
        scene: { id: "s1", createEmbeddedDocuments: vi.fn(async () => [{ id: "r1" }]) },
        level: { id: "lvl-canvas" },
        dimensions: { distancePixels: 20 },
        grid: { distance: 5 },
        regions: {
          placeRegion: vi.fn(async (data: Record<string, unknown>) => {
            placedPayloads.push(data);
            return null;
          }),
        },
      };
      const fakeCaster = { id: "c1", name: "Cleric" };
      const fakeTok = { id: "tok-c", center: { x: 100, y: 100 }, document: { id: "tok-c", level: "lvl-caster", elevation: 0 } };
      await placeAndCaptureSpellTemplate(
        fakeCaster,
        {
          spellId: "sp-silence",
          spellName: "Silence",
          isInstantaneous: false,
          durationSeconds: 60,
          templateSpec: { type: "emanation", distanceFt: 20, selfOrigin: false },
        },
        { canvas: mockCanvas, game: { user: { isGM: true } }, casterToken: fakeTok },
      );
      expect(placedPayloads[0]?.attachment).toBeUndefined();

      await placeAndCaptureSpellTemplate(
        fakeCaster,
        {
          spellId: "sp-antimagic",
          spellName: "Antimagic Field",
          isInstantaneous: false,
          durationSeconds: 600,
          templateSpec: { type: "emanation", distanceFt: 10, selfOrigin: true },
        },
        { canvas: mockCanvas, game: { user: { isGM: true } }, casterToken: fakeTok },
      );
      expect(placedPayloads[1]?.attachment).toEqual({ token: "tok-c" });
      expect(placedPayloads[1]?.levels).toEqual(["lvl-caster"]);
    });

    it("executes authoritative pre-publication originating-scene capture (never canvas.scene), authenticates recipients/requestId, preserves empty [], and blocks ID mismatch / consumed token", async () => {
      clearGmSnapshotCache();
      clearGmWriterStateForTests();
      clearPrePublicationCapturesForTests();
      setLocalGmSessionIdForTests("gm-sess-cap");

      const originHiddenToken = {
        id: "tok-secret-origin",
        center: { x: 250, y: 250 },
        document: {
          id: "tok-secret-origin",
          uuid: "Scene.scene-origin.Token.tok-secret-origin",
          name: "Hidden Boss",
          hidden: true,
          disposition: -2,
          elevation: 0,
        },
        actor: {
          id: "act-boss",
          name: "Hidden Boss",
          type: "npc",
          system: { attributes: { savingThrows: { fort: { total: 5 }, ref: { total: 3 }, will: { total: 4 } }, sr: { total: 0 } } },
        },
      };
      const casterOnOrigin = {
        id: "tok-caster",
        center: { x: 1000, y: 1000 },
        document: { id: "tok-caster", uuid: "Scene.scene-origin.Token.tok-caster", elevation: 0 },
        actor: {
          id: "act-pc",
          uuid: "Actor.act-pc",
          ownership: { "u-player": 3 },
          testUserPermission: (u: { id?: string }, lvl: number) => u?.id === "u-player" && lvl <= 3,
        },
      };
      const wrongCanvasToken = {
        id: "tok-wrong-canvas",
        center: { x: 250, y: 250 },
        document: { id: "tok-wrong-canvas", uuid: "Scene.scene-other.Token.tok-wrong-canvas", hidden: false, disposition: -1, elevation: 0 },
        actor: { id: "act-other", name: "Wrong Scene Orc", type: "npc", system: { attributes: { savingThrows: { fort: { total: 1 }, ref: { total: 1 }, will: { total: 1 } } } } },
      };

      const originScene = {
        id: "scene-origin",
        grid: { size: 100, distance: 5 },
        dimensions: { distancePixels: 20 },
        tokens: {
          contents: [casterOnOrigin, originHiddenToken],
          get: (id: string) => [casterOnOrigin, originHiddenToken].find((t) => t.id === id),
        },
      };

      const emittedWirePayloads: Array<{ payload: Record<string, unknown>; opts: Record<string, unknown> | undefined }> = [];
      let gmRuntime: any;
      const playerRuntime: any = {
        systemId: "pf1-next",
        game: {
          system: { id: "pf1-next" },
          user: { id: "u-player", isGM: false },
          users: { activeGM: { id: "u-gm", isSelf: false } },
          socket: {
            emit: (_ch: string, payload: Record<string, unknown>, opts?: Record<string, unknown>, ack?: () => void) => {
              emittedWirePayloads.push({ payload, opts });
              // Relay callback fires immediately as transport ack only — MUST NOT resolve request!
              ack?.();
              if (payload.eventType === "pf1NextSpellAoECapture") {
                // First test spoofed non-GM reply with same requestId -> MUST be ignored!
                handleSpellAoECaptureReplySocketMessage(
                  { eventType: "pf1NextSpellAoECaptureReply", requestId: payload.requestId, ok: true, captureToken: "spoofed", authoringGmSessionId: "evil" },
                  "u-attacker",
                );
                void handleSpellAoECaptureSocketMessage(payload, "u-player", gmRuntime);
              }
            },
          },
        },
      };

      gmRuntime = {
        systemId: "pf1-next",
        game: {
          system: { id: "pf1-next" },
          world: { id: "w-cap" },
          user: { id: "u-gm", isGM: true, isActiveGM: true },
          users: {
            activeGM: { id: "u-gm", isSelf: true },
            get: (id: string) => (id === "u-player" ? { id: "u-player", isGM: false } : null),
          },
          scenes: {
            get: (id: string) => (id === "scene-origin" ? originScene : undefined),
          },
          settings: {
            settings: new Set(["pf1-next.gmAttackSnapshots"]),
            get: () => ({}),
            set: async () => undefined,
          },
          socket: {
            emit: (_ch: string, payload: Record<string, unknown>, opts?: Record<string, unknown>) => {
              emittedWirePayloads.push({ payload, opts });
              if (payload.eventType === "pf1NextSpellAoECaptureReply") {
                handleSpellAoECaptureReplySocketMessage(payload, "u-gm");
              }
            },
          },
        },
        // GM's canvas is viewing a DIFFERENT scene with a decoy token at (250,250)!
        canvas: {
          scene: { id: "scene-other" },
          tokens: { placeables: [wrongCanvasToken] },
        },
      };

      const capRes = await requestPrePublicationSpellCapture({
        reservedMessageId: "msg-reserved-1",
        originSceneId: "scene-origin",
        casterTokenId: "tok-caster",
        casterActorId: "act-pc",
        spellReplay: {
          spellId: "sp-fb",
          spellName: "Fireball",
          spellLevel: 3,
          caster: { id: "act-pc", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
          sr: false,
          save: { type: "ref", dc: 17, effect: "half" },
          rawDamageParts: [{ amount: 20, damageType: "fire" }],
          visibleTargetRefs: [],
        },
        regionGeometry: {
          type: "circle",
          x: 250,
          y: 250,
          radius: 400,
          distanceFt: 20,
          pxPerFt: 20,
          sceneId: "scene-origin",
          levels: new Set(["lvl-1"]),
          elevation: { bottom: -Infinity, top: Infinity },
        },
        runtime: playerRuntime,
      });

      expect(capRes.ok).toBe(true);
      expect(capRes.captureToken).toBeTruthy();
      expect(capRes.authoringGmSessionId).toBe("gm-sess-cap");

      // Verify socket `recipients` routing AND zero hidden target info leaked in GM reply!
      const reqFrame = emittedWirePayloads.find((e) => e.payload.eventType === "pf1NextSpellAoECapture");
      const replyFrame = emittedWirePayloads.find((e) => e.payload.eventType === "pf1NextSpellAoECaptureReply");
      expect(reqFrame?.opts).toEqual({ recipients: ["u-gm"] });
      expect(replyFrame?.opts).toEqual({ recipients: ["u-player"] });
      expect(JSON.stringify(replyFrame?.payload)).not.toContain("tok-secret-origin");
      expect(JSON.stringify(replyFrame?.payload)).not.toContain("Hidden Boss");

      // Binding with wrong message ID fails closed and leaves capture token unconsumed until exact match;
      // binding with exact reserved ID succeeds ONCE and captures ONLY originScene's hidden boss (NOT canvas decoy)!
      const mismatchBind = bindPrePublicationSpellCapture({
        captureToken: capRes.captureToken!,
        messageId: "msg-wrong-id",
        authorId: "u-player",
        runtime: gmRuntime,
      });
      expect(mismatchBind.bound).toBe(false);

      const createdCard = {
        id: "msg-reserved-1",
        author: { id: "u-player" },
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: true,
            captureToken: capRes.captureToken,
            authoringGmSessionId: capRes.authoringGmSessionId,
          },
        },
      };
      const boundOnCreate = await captureGmSpellSnapshotOnCreate(createdCard, gmRuntime);
      expect(boundOnCreate).toBe(true);
      const snap = findPersistedGmSpellSnapshot("msg-reserved-1", gmRuntime);
      expect(snap?.outcomes.map((o) => o.targetId)).toEqual(["tok-secret-origin"]);

      // Re-using the consumed captureToken on a second message MUST fail closed and flag captureUnavailable!
      const replayCard: any = {
        id: "msg-reserved-2",
        author: { id: "u-player" },
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: true,
            captureToken: capRes.captureToken,
            authoringGmSessionId: capRes.authoringGmSessionId,
          },
        },
      };
      expect(await captureGmSpellSnapshotOnCreate(replayCard, gmRuntime)).toBe(false);
      expect(replayCard.flags["pf1-next"].captureUnavailable).toBe(true);
      expect(
        evaluateCardAutomationEligibility({
          messageFlags: replayCard.flags["pf1-next"],
          hasLocalSnapshot: true,
          runtime: gmRuntime,
        }).allowed,
      ).toBe(false);

      // Empty capture [] is preserved cleanly (distinct from missing!)
      const emptyRes = await requestPrePublicationSpellCapture({
        reservedMessageId: "msg-empty-1",
        originSceneId: "scene-origin",
        casterTokenId: "tok-caster",
        casterActorId: "act-pc",
        spellReplay: {
          spellId: "sp-fb",
          spellName: "Fireball",
          spellLevel: 3,
          caster: { id: "act-pc", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
          sr: false,
          save: { type: "ref", dc: 17, effect: "half" },
          rawDamageParts: [{ amount: 20, damageType: "fire" }],
          visibleTargetRefs: [],
        },
        regionGeometry: {
          type: "circle",
          x: 5000,
          y: 5000,
          radius: 100,
          distanceFt: 5,
          pxPerFt: 20,
          sceneId: "scene-origin",
        },
        runtime: playerRuntime,
      });
      expect(emptyRes.ok).toBe(true);
      const emptyBound = bindPrePublicationSpellCapture({
        captureToken: emptyRes.captureToken!,
        messageId: "msg-empty-1",
        authorId: "u-player",
        runtime: gmRuntime,
      });
      expect(emptyBound.bound).toBe(true);
      if (emptyBound.bound) {
        expect(emptyBound.resolution.outcomes).toEqual([]);
      }

      clearPrePublicationCapturesForTests();
      clearGmWriterStateForTests();
    });
  });

  describe("Wave 4 (L7.1.3–4 & L8) — Strict Allowlist Privacy, Sockets, Lock Hierarchy, Eviction-Safe opIds, Crash-Safe Escalation & Live DR", () => {
    it("redacts hidden/SECRET targets unconditionally, strips NPC rawDamageParts labels/rolls/speaker, and filters Figment observer projections to player-owned observers", async () => {
      const resolution = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: { id: "npc-lich", name: "Secret Lich", publicName: "Caster", casterLevel: 12, spellPenetrationBonus: 2, isNpc: true },
        sr: false,
        save: { type: "ref", dc: 21, effect: "half" },
        damageParts: [{ amount: 30, damageType: "fire", label: "10d6 fire" }],
        targets: [
          { id: "tok-vis", name: "Valeros", disposition: "friendly", isNpc: false, hidden: false, saves: { fort: 5, ref: 5, will: 5 }, sr: 0 },
          { id: "tok-sec", name: "Hidden Assassin", disposition: "secret", isNpc: true, hidden: true, saves: { fort: 5, ref: 5, will: 5 }, sr: 0 },
        ],
      });
      // Even with gmPrivacyMode: false, players MUST NOT see hidden/SECRET targets!
      const playerNoPrivacy = buildSpellChatCardViewModel(resolution, { viewer: "player", gmPrivacyMode: false });
      expect(playerNoPrivacy.targets.map((t) => t.targetId)).toEqual(["tok-vis"]);

      // NPC cast under privacy omits rawDamageParts.label, omits ChatMessage.rolls, and strips speaker.actor/token
      const createdPayloads: Record<string, unknown>[] = [];
      const npcCaster = {
        id: "act-lich",
        uuid: "Actor.act-lich",
        name: "Secret Lich",
        type: "npc",
        isOwner: true,
        items: [],
        statuses: new Set(),
        system: { abilities: { int: { total: 20 } } },
      };
      const spell = {
        id: "sp-fb",
        name: "Fireball",
        type: "spell",
        system: {
          level: 3,
          profile: "primary",
          preparation: { value: 2, max: 2 },
          actions: { a1: { save: { type: "ref", description: "Reflex half" }, damage: { parts: [{ formula: "10d6", types: ["fire"] }] } } },
          getProfile: () => ({
            id: "primary",
            type: "spellcasting",
            flags: { "pf1-next": { isSpellLike: false } },
            system: { class: "wizard", kind: "arcane", ability: "int", cl: { total: 10 }, spellPreparationMode: "prepared" },
          }),
        },
        update: vi.fn(async () => ({})),
      };
      await executeSpellCast({
        actor: npcCaster,
        spell,
        isGM: true,
        gmPrivacyMode: true,
        skipTemplate: true,
        targets: [],
        rng: () => 0.5,
        runtime: {
          ChatMessage: {
            getSpeaker: () => ({ actor: "act-lich", token: "tok-lich", alias: "Secret Lich" }),
            create: vi.fn(async (data: Record<string, unknown>) => {
              createdPayloads.push(data);
              return { id: "msg-npc-priv", ...data };
            }),
          },
          game: { user: { id: "u-gm", isGM: true, isActiveGM: true } },
          ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
        },
      });
      expect(createdPayloads).toHaveLength(1);
      const posted = createdPayloads[0]!;
      expect(posted.rolls).toBeUndefined();
      expect((posted.speaker as Record<string, unknown>)?.actor).toBeUndefined();
      expect((posted.speaker as Record<string, unknown>)?.token).toBeUndefined();
      const flags = (posted.flags as Record<string, Record<string, unknown>>)["pf1-next"]!;
      const parts = flags.rawDamageParts as Array<Record<string, unknown>>;
      expect(parts).toHaveLength(1);
      expect(parts[0]).toEqual({ amount: 40, damageType: "fire" });
      expect("label" in parts[0]!).toBe(false);

      // Figment observer projection excludes NPC-only & hidden observers, keeping only non-GM player-owned observers
      const proj = projectFigmentOpacityByObserver(
        {
          id: "fig-1",
          observers: {
            "tok-pc": { beliefState: "disbelieved", ownerUserIds: ["u-p1"], hidden: false },
            "tok-npc": { beliefState: "disbelieved", ownerUserIds: ["u-gm"], hidden: false },
            "tok-hidden-pc": { beliefState: "disbelieved", ownerUserIds: ["u-p1"], hidden: true },
            "tok-unowned": { beliefState: "disbelieved", ownerUserIds: [], hidden: false },
          },
        } as never,
        [{ id: "u-gm", isGM: true }, { id: "u-p1", isGM: false }],
      );
      expect(proj).toEqual({ "tok-pc": 0.3 });
    });

    it("surfaces 0-HP Absorb on finite DR pools, keeps Apply All resumable while saves/SR are pending, routes authenticated SR sockets, and guards monotonic DOM hydration", async () => {
      clearGmSnapshotCache();
      clearGmWriterStateForTests();
      setLocalGmSessionIdForTests("gm-w4-sess");

      // 1. 0-HP DR-pool Absorb button + inclusion in Apply All targetCount
      const absorbRes = resolveSpellCast({
        spellName: "Stone Call",
        spellLevel: 2,
        caster: { id: "pc-1", name: "Druid", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
        sr: false,
        damageParts: [{ amount: 8, damageType: "bludgeoning" }],
        targets: [
          {
            id: "tok-stone",
            targetUuid: "Scene.s1.Token.tok-stone",
            name: "Golem",
            disposition: "hostile",
            isNpc: true,
            saves: { fort: 5, ref: 2, will: 2 },
            sr: 0,
            defenses: { dr: [{ id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 60 }] },
          },
        ],
      });
      const absorbVm = buildSpellChatCardViewModel(absorbRes, { viewer: "gm", gmPrivacyMode: true });
      expect(absorbVm.targets[0]?.finalHpDamage).toBe(0);
      expect(absorbVm.targets[0]?.canApplyDamage).toBe(true);
      expect(absorbVm.targets[0]?.applyDamageLabel).toBe("Absorb");
      expect(absorbVm.actions.applyAll?.targetCount).toBe(1);
      expect(absorbVm.actions.applyAll?.label).toBe("Apply All (Absorb)");

      // 2. Resumable Apply All: PC save still pending -> applies resolved NPC only, returns fullyApplied: false!
      const mixedRes = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        saveResolutionMode: "auto-npc-prompt-pc",
        caster: { id: "pc-1", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
        sr: false,
        save: { type: "ref", dc: 18, effect: "half" },
        damageParts: [{ amount: 24, damageType: "fire" }],
        targets: [
          { id: "tok-orc", targetUuid: "Scene.s1.Token.tok-orc", name: "Orc", disposition: "hostile", isNpc: true, saves: { fort: 2, ref: 1, will: 1 }, sr: 0 },
          { id: "tok-pc", targetUuid: "Scene.s1.Token.tok-pc", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 5, ref: 4, will: 2 }, sr: 0 },
        ],
      });
      const orcApply = vi.fn(async () => ({}));
      const pcApply = vi.fn(async () => ({}));
      const gmRuntime: any = {
        systemId: "pf1-next",
        game: {
          world: { id: "w4" },
          user: { id: "u-gm", isGM: true, isActiveGM: true },
          users: { activeGM: { id: "u-gm", isSelf: true }, get: (id: string) => ({ id, isGM: id === "u-gm" }) },
          messages: { contents: [], get: () => null },
          settings: { settings: new Set(["pf1-next.gmAttackSnapshots"]), get: () => ({}), set: async () => undefined },
          socket: { emit: vi.fn() },
        },
        canvas: {
          tokens: {
            placeables: [
              {
                id: "tok-orc",
                document: { id: "tok-orc", uuid: "Scene.s1.Token.tok-orc" },
                actor: {
                  id: "a-orc",
                  uuid: "Actor.a-orc",
                  name: "Orc",
                  isOwner: true,
                  testUserPermission: (u: { id?: string; isGM?: boolean }) => Boolean(u?.isGM),
                  applyDamage: orcApply,
                },
              },
              {
                id: "tok-pc",
                document: { id: "tok-pc", uuid: "Scene.s1.Token.tok-pc" },
                actor: {
                  id: "a-pc",
                  uuid: "Actor.a-pc",
                  name: "Valeros",
                  isOwner: true,
                  testUserPermission: (u: { id?: string; isGM?: boolean }) => Boolean(u?.isGM || u?.id === "u-p1"),
                  applyDamage: pcApply,
                },
              },
            ],
          },
        },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };
      await cacheGmSpellSnapshot("msg-resume", mixedRes, gmRuntime);
      const cardMsg = {
        id: "msg-resume",
        timestamp: 1000,
        flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, authoringGmSessionId: "gm-w4-sess" } },
      };
      const partial = await handlePF1NextSpellOrEnricherAction(
        { action: "pf1-next-apply-all-damage", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null },
        cardMsg,
        gmRuntime,
      );
      expect(partial.applied).toBe(true);
      expect(partial.count).toBe(1);
      expect(partial.pendingSaveCount).toBe(1);
      expect(partial.fullyApplied).toBe(false);
      expect(orcApply).toHaveBeenCalledTimes(1);
      expect(pcApply).not.toHaveBeenCalled();

      // 3. Authenticated pf1NextSpellSrRoll socket enforces CASTER OWNER permission (#56.W16.4 & CRB p. 214),
      //    rejects non-owners of the caster, rejects canonical sceneId:tokenId conflicts, and sends reply to [senderId]!
      const srPendingRes = {
        ...mixedRes,
        srApplies: true,
        outcomes: mixedRes.outcomes.map((o) => ({
          ...o,
          sr: { ...o.sr, status: "pending" as const, overcome: false, targetSr: 15 },
          ...(o.targetState ? { targetState: { ...o.targetState, sr: 15 } } : {}),
        })),
      };
      await cacheGmSpellSnapshot("msg-sr", srPendingRes, gmRuntime);
      const casterActorForSr = {
        id: "pc-1",
        uuid: "Actor.pc-1",
        name: "Ezren",
        testUserPermission: (u: { id?: string; isGM?: boolean }) => Boolean(u?.isGM || u?.id === "u-p1"),
      };
      gmRuntime.game.actors = { get: (id: string) => (id === "pc-1" ? casterActorForSr : null) };
      gmRuntime.game.users.get = (id: string) => ({ id, isGM: id === "u-gm" });
      const srCard = {
        id: "msg-sr",
        author: { id: "u-p1" },
        flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, casterActorUuid: "Actor.pc-1", authoringGmSessionId: "gm-w4-sess" } },
        update: vi.fn(async () => ({})),
      };
      gmRuntime.game.messages.get = (id: string) => (id === "msg-sr" ? srCard : null);
      gmRuntime.foundry = { applications: { handlebars: { renderTemplate: async () => "<div class='pf1-next-card'>ok</div>" } } };
      // A non-owner (`u-p2`) of the caster MUST be rejected!
      const unownedCasterSr = await handleSpellSrSocketMessage(
        { eventType: "pf1NextSpellSrRoll", requestId: "req-unowned", messageId: "msg-sr", targetId: "tok-orc", targetUuid: "Scene.s1.Token.tok-orc" },
        "u-p2",
        gmRuntime,
      );
      expect(unownedCasterSr).toBe(false);
      // Conflicting targetUuid token ID must be rejected!
      const conflictSr = await handleSpellSrSocketMessage(
        { eventType: "pf1NextSpellSrRoll", requestId: "req-1", messageId: "msg-sr", targetId: "tok-orc", targetUuid: "Scene.s1.Token.tok-DIFFERENT" },
        "u-p1",
        gmRuntime,
      );
      expect(conflictSr).toBe(false);
      // Caster owner (`u-p1` owns `pc-1`) rolling SR against unowned hostile `tok-orc` SUCCEEDS and emits reply to [senderId]!
      const validSr = await handleSpellSrSocketMessage(
        { eventType: "pf1NextSpellSrRoll", requestId: "req-2", messageId: "msg-sr", targetId: "tok-orc", targetUuid: "Scene.s1.Token.tok-orc" },
        "u-p1",
        gmRuntime,
      );
      expect(validSr).toBe(true);
      expect(gmRuntime.game.socket.emit).toHaveBeenCalledWith(
        "system.pf1-next",
        expect.objectContaining({ eventType: "pf1NextSpellSrRollReply", requestId: "req-2", ok: true }),
        { recipients: ["u-p1"] },
      );

      // 4. Monotonic DOM hydration: slow render #1 NEVER overwrites fast render #2!
      let resolveSlow!: (s: string) => void;
      const slowPromise = new Promise<string>((r) => {
        resolveSlow = r;
      });
      let renderCall = 0;
      const cardEl = { outerHTML: "<div class='pf1-next-card'>initial</div>" };
      const rootEl = { querySelector: () => cardEl, querySelectorAll: () => [] };
      const hydraRuntime: any = {
        ...gmRuntime,
        foundry: {
          applications: {
            handlebars: {
              renderTemplate: () => {
                renderCall += 1;
                return renderCall === 1 ? slowPromise : Promise.resolve("<div class='pf1-next-card'>NEWER</div>");
              },
            },
          },
        },
      };
      const h1 = hydrateNextCardForViewer(cardMsg, rootEl, hydraRuntime);
      const h2 = hydrateNextCardForViewer(cardMsg, rootEl, hydraRuntime);
      expect(await h2).toBe(true);
      expect(cardEl.outerHTML).toContain("NEWER");
      resolveSlow("<div class='pf1-next-card'>STALE_OLDER</div>");
      expect(await h1).toBe(false);
      expect(cardEl.outerHTML).toContain("NEWER");

      // Silence unused import check for handleSpellActionReplySocketMessage
      expect(handleSpellActionReplySocketMessage({ eventType: "other" }, "u-gm")).toBe(false);
      clearGmWriterStateForTests();
    });

    it("enforces L8 lock hierarchy, eviction-safe opIds, crash-safe condition escalation, hidden pending receipts, relative-delta rollback, live finite DR recomputation, and fail-closed ownership", async () => {
      clearLockStateForTests();
      clearGmSnapshotCache();
      clearGmWriterStateForTests();

      // 1. Lock order violation (`card` inside `actor`) + same-key re-entry rejected + deferAfterLocks runs after release!
      const deferredEvents: string[] = [];
      await withActorLock("actor:A", async () => {
        deferAfterLocks(() => {
          deferredEvents.push("deferred-ran");
        });
        await expect(withOrderedLocks({ cardMessageId: "msg-1" }, async () => undefined)).rejects.toThrow(/Lock order violation/i);
        await expect(withActorLock("actor:A", async () => undefined)).rejects.toThrow(/re-entrancy violation/i);
        expect(deferredEvents).toEqual([]);
      });
      await new Promise((r) => setTimeout(r, 10));
      expect(deferredEvents).toEqual(["deferred-ran"]);

      // 2. Eviction-safe appliedOps ledger (> 100 entries advances prunedBefore and rejects older retries)
      let ledger = { ids: {} as Record<string, number>, prunedBefore: 0 };
      for (let i = 1; i <= MAX_APPLIED_OPS + 5; i += 1) {
        const opId = buildCanonicalOpId({ messageId: `m-${i}`, semanticAction: "apply-damage", attackIndex: null, targetStorageKey: "Actor.a1" });
        ledger = buildNextAppliedOpsLedger(ledger, opId, i * 100);
      }
      expect(Object.keys(ledger.ids)).toHaveLength(MAX_APPLIED_OPS);
      expect(ledger.prunedBefore).toBe(500);
      expect(checkAppliedOpsEligibility(ledger, "m-1|apply-damage|-|Actor.a1|-", 100)).toEqual({
        allowed: false,
        reason: "pruned-before-window",
      });
      expect(checkAppliedOpsEligibility(ledger, "m-105|apply-damage|-|Actor.a1|-", 10500)).toEqual({
        allowed: false,
        reason: "duplicate-op",
      });

      // 3. Hidden-target fail-closed `"pending"` receipt + GM reconciliation + ZERO bytes written on hidden actor
      let clientStore: Record<string, Record<string, unknown>> = {};
      const gmStoreRuntime: any = {
        systemId: "pf1-next",
        game: {
          world: { id: "w-hid" },
          user: { id: "u-gm", isGM: true, isActiveGM: true },
          settings: {
            settings: new Set(["pf1-next.gmAttackSnapshots"]),
            get: () => clientStore,
            set: async (_ns: string, _k: string, val: Record<string, Record<string, unknown>>) => {
              clientStore = val;
            },
          },
        },
      };
      await recordHiddenOpReceipt("msg-h", "op-h1", { state: "pending", cardTimestamp: 2000, startedAt: 2000 }, gmStoreRuntime);
      expect(checkHiddenOpReceiptEligibility("msg-h", "op-h1", 2000, gmStoreRuntime)).toEqual({
        allowed: false,
        reason: "pending-reconciliation",
      });
      const cleared = await reconcileHiddenOpReceipt("msg-h", "op-h1", "authorize-retry", gmStoreRuntime);
      expect(cleared).toEqual({ reconciled: true, state: "cleared" });
      expect(checkHiddenOpReceiptEligibility("msg-h", "op-h1", 2000, gmStoreRuntime).allowed).toBe(true);

      // 4. Relative-delta resource rollback under withActorLock (concurrent spend between commit & rollback!)
      let prepVal = 3;
      const spell = {
        id: "sp-1",
        system: { preparation: { value: prepVal, max: 3 } },
        update: vi.fn(async (patch: Record<string, number>) => {
          prepVal = patch["system.preparation.value"]!;
          spell.system.preparation.value = prepVal;
        }),
      };
      const actor = { id: "wiz-rb", uuid: "Actor.wiz-rb", items: [] };
      const tx = await commitSpellResources(actor, spell, { isAtWill: false, usesSpellPoints: false, isSpontaneous: false, effectiveSlotLevel: 3, activeRodId: null });
      expect(prepVal).toBe(2);
      // Simulate concurrent second cast spending another slot -> live balance is now 1!
      prepVal = 1;
      spell.system.preparation.value = 1;
      // Rollback refunds exact +1 -> live becomes 2 (NOT stale prevVal 3!), and second rollback call is a no-op!
      await tx.rollback();
      expect(prepVal).toBe(2);
      await tx.rollback();
      expect(prepVal).toBe(2);

      // 5. Live finite DR pool recomputation inside actor lock (Stoneskin dropped to 10 remaining -> absorbs ONLY 10!)
      const stoneskinActor = {
        id: "a-stone",
        uuid: "Actor.a-stone",
        name: "Stoneskin Tank",
        isOwner: true,
        pf1eNext: {
          stage4: {
            derived: {
              defenses: {
                dr: [{ id: "buff:stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100 }],
              },
            },
          },
        },
        flags: { "pf1-next": { drPoolRemaining: { "buff:stoneskin": 10 } } },
        system: { traits: { dr: { value: [] } } },
      };
      const liveDr = recomputeLiveDrPoolDamageForActor(stoneskinActor, {
        rawHitParts: [{ amount: 25, damageType: "slashing" }],
      });
      expect(liveDr.recomputed).toBe(true);
      expect(liveDr.finalHpDamage).toBe(15);
      expect((liveDr.drPoolUpdates[0] as { absorbed?: number })?.absorbed).toBe(10);

      // 6. Fail-closed ownership: actor without `isOwner: true` is rejected for non-GM!
      const unownedApply = vi.fn();
      const failClosedOutcome = await handlePF1NextChatAction(
        { action: "applyDamageNext", targetId: "tok-un", targetUuid: null, attackIndex: null, value: 10, ratio: 1, conditionId: null, duration: null },
        {
          systemId: "pf1-next",
          game: { user: { id: "u-p", isGM: false } },
          canvas: { tokens: { get: () => ({ id: "tok-un", actor: { id: "a-un", name: "Unowned", applyDamage: unownedApply } }) } },
        } as never,
      );
      expect(failClosedOutcome.applied).toBe(false);
      expect(failClosedOutcome.unauthorizedCount).toBe(1);
      expect(unownedApply).not.toHaveBeenCalled();

      // 7. Crash-safe condition escalation: creates marked replacement FIRST, resumes predecessor cleanup without re-escalating!
      const restoreShims = installFoundryModuleShims();
      const opOrder: string[] = [];
      let liveEffects: any[] = [
        { id: "eff-shaken", statuses: new Set(["shaken"]), duration: { rounds: 3 }, flags: {} },
      ];
      const fakePf1 = (globalThis as Record<string, unknown>).pf1;
      (globalThis as Record<string, unknown>).pf1 = {
        registry: {
          conditions: {
            get: (id: string) => ({ id, name: id, track: id === "shaken" || id === "frightened" || id === "panicked" ? "fear" : null, statuses: new Set([id]) }),
            trackedConditions: () => [["shaken", "frightened", "panicked"]],
          },
        },
        documents: {
          ActiveEffectPF: {
            fromStatusEffect: async (id: string) => {
              const obj: any = { id: `eff-${id}`, statuses: [id], duration: {}, flags: {} };
              return {
                statuses: new Set([id]),
                updateSource: (patch: Record<string, unknown>) => Object.assign(obj, patch),
                toObject: () => structuredClone(obj),
              };
            },
          },
        },
      };
      try {
        // @ts-expect-error -- PF1 document .mjs module
        const { ActorPF } = await import("../../module/documents/actor.mjs");
        const fakeActor: any = {
          id: "a-esc",
          name: "Fighter",
          statuses: new Set(["shaken"]),
          get effects() {
            return liveEffects;
          },
          getConditionImmunities: () => new Set(),
          getNonAuraManagedStatuses: () => new Set(liveEffects.flatMap((e) => Array.from(e.statuses))),
          _conditionToggleNotify: () => undefined,
          createEmbeddedDocuments: vi.fn(async (_t: string, docs: any[]) => {
            opOrder.push("create");
            for (const d of docs) {
              liveEffects.push({ ...d, statuses: new Set(d.statuses) });
            }
            return docs;
          }),
          deleteEmbeddedDocuments: vi.fn(async (_t: string, ids: string[]) => {
            opOrder.push("delete");
            liveEffects = liveEffects.filter((e) => !ids.includes(e.id));
            return ids;
          }),
          update: vi.fn(async () => {
            opOrder.push("update-receipt");
            return {};
          }),
        };

        await ActorPF.prototype.setConditions.call(
          fakeActor,
          { shaken: true },
          { pf1: { escalate: true, appliedOpId: "op-esc-1", appliedOpsUpdate: { ids: { "op-esc-1": 5000 }, prunedBefore: 0 } } },
        );
        // MUST create marked replacement FIRST, then delete predecessor, then commit actor receipt!
        expect(opOrder).toEqual(["create", "delete", "update-receipt"]);
        expect(liveEffects.map((e) => e.id)).toEqual(["eff-frightened"]);
        expect(liveEffects[0]?.flags?.["pf1-next"]?.appliedOpId).toBe("op-esc-1");

        // Simulate crash AFTER create & BEFORE delete (both eff-shaken AND marked eff-frightened exist!):
        // Retrying with the same appliedOpId MUST delete ONLY eff-shaken and NOT escalate to panicked!
        liveEffects.push({ id: "eff-shaken", statuses: new Set(["shaken"]), duration: { rounds: 3 }, flags: {} });
        opOrder.length = 0;
        await ActorPF.prototype.setConditions.call(
          fakeActor,
          { shaken: true },
          { pf1: { escalate: true, appliedOpId: "op-esc-1", appliedOpsUpdate: { ids: { "op-esc-1": 5000 }, prunedBefore: 0 } } },
        );
        expect(opOrder).toEqual(["delete", "update-receipt"]);
        expect(liveEffects.map((e) => e.id)).toEqual(["eff-frightened"]);
      } finally {
        (globalThis as Record<string, unknown>).pf1 = fakePf1;
        restoreShims();
        clearLockStateForTests();
      }
    });

    it("Wave 5 polish: independent concurrent lock flows queue cleanly without false re-entrancy or lock-order errors", async () => {
      clearLockStateForTests();
      const events: string[] = [];
      let releaseA!: () => void;
      const holdA = new Promise<void>((r) => {
        releaseA = r;
      });

      const flowA = withActorLock("Actor.X", async () => {
        events.push("A-enter");
        await holdA;
        events.push("A-exit");
      });

      // Wait one tick so Flow A holds `actor:Actor.X`
      await new Promise((r) => setTimeout(r, 5));

      // Independent Flow B requesting the SAME actor lock MUST queue (NEVER throw re-entrancy)!
      const flowB = withActorLock("Actor.X", async () => {
        events.push("B-enter");
      });

      // Independent Flow C requesting an unrelated card lock MUST NOT throw lock-order violation!
      const flowC = withCardLock("msg-unrelated", async () => {
        events.push("C-enter");
      });

      await flowC;
      expect(events).toEqual(["A-enter", "C-enter"]);

      releaseA();
      await Promise.all([flowA, flowB]);
      expect(events).toEqual(["A-enter", "C-enter", "A-exit", "B-enter"]);

      // True same-flow nested re-entry and card-inside-actor violations STILL reject loudly!
      await withActorLock("Actor.Y", async (ctx) => {
        await expect(withActorLock("Actor.Y", async () => undefined, ctx)).rejects.toThrow(/re-entrancy violation/i);
        await expect(withCardLock("msg-bad", async () => undefined, ctx)).rejects.toThrow(/Lock order violation/i);
      });
      clearLockStateForTests();
    });

    it("Wave 5 polish: enforces unconditional hidden/SECRET redaction when gmPrivacyMode is false, display-only render replay, hidden-mutation gate, immune receipt cleanup, and watermark preservation", async () => {
      clearGmSnapshotCache();
      clearGmWriterStateForTests();
      clearLockStateForTests();
      setLocalGmSessionIdForTests("gm-w5-sess");

      let clientStore: Record<string, Record<string, unknown>> = {};
      const storeRuntime: any = {
        systemId: "pf1-next",
        game: {
          world: { id: "w5" },
          user: { id: "u-gm", isGM: true, isActiveGM: true },
          users: { activeGM: { id: "u-gm", isSelf: true }, get: (id: string) => ({ id, isGM: id === "u-gm" }) },
          messages: { contents: [], get: () => null },
          settings: {
            settings: new Set(["pf1-next.gmAttackSnapshots", "pf1-next.allowAutoHiddenTargetMutation"]),
            get: (_ns: string, k: string) => (k === "gmAttackSnapshots" ? clientStore : k === "allowAutoHiddenTargetMutation" ? false : undefined),
            set: async (_ns: string, k: string, v: unknown) => {
              if (k === "gmAttackSnapshots") clientStore = v as Record<string, Record<string, unknown>>;
            },
          },
          socket: { emit: vi.fn() },
        },
        ui: { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
      };

      // 1. Unconditional hidden/SECRET target redaction even when gmPrivacyMode === false!
      const createdMessages: any[] = [];
      const spell = {
        id: "sp-fb",
        name: "Fireball",
        system: {
          level: 3,
          school: "evocation",
          sr: true,
          preparation: { value: 2, max: 2 },
          actions: {
            a1: {
              save: { type: "ref", description: "Reflex half" },
              damage: { parts: [{ formula: "6d6", types: ["fire"] }] },
            },
          },
        },
        update: vi.fn(async () => ({})),
      };
      const caster = {
        id: "act-wiz",
        name: "Ezren",
        type: "character",
        isOwner: true,
        system: { abilities: { int: { total: 18, mod: 4 } }, attributes: { spells: { spellbooks: { primary: { cl: { total: 6 }, ability: "int", spellPreparationMode: "prepared" } } } } },
        items: [],
      };
      const hiddenTok = {
        id: "tok-hid-spy",
        name: "Invisible Assassin",
        document: { id: "tok-hid-spy", uuid: "Scene.s1.Token.tok-hid-spy", hidden: true, disposition: -1 },
        actor: {
          id: "act-spy",
          uuid: "Actor.act-spy",
          name: "Invisible Assassin",
          type: "npc",
          isOwner: true,
          system: { attributes: { savingThrows: { fort: { total: 2 }, ref: { total: 5 }, will: { total: 2 } }, sr: { total: 0 } } },
          applyDamage: vi.fn(async () => true),
          setCondition: vi.fn(async () => false),
        },
      };
      const secretTok = {
        id: "tok-sec-spy",
        name: "Secret Lich",
        document: { id: "tok-sec-spy", uuid: "Scene.s1.Token.tok-sec-spy", hidden: false, disposition: -2 },
        actor: {
          id: "act-lich",
          uuid: "Actor.act-lich",
          name: "Secret Lich",
          type: "npc",
          isOwner: true,
          system: { attributes: { savingThrows: { fort: { total: 4 }, ref: { total: 3 }, will: { total: 8 } }, sr: { total: 18 } } },
          applyDamage: vi.fn(async () => true),
        },
      };
      const visibleTok = {
        id: "tok-vis-orc",
        name: "Visible Orc",
        document: { id: "tok-vis-orc", uuid: "Scene.s1.Token.tok-vis-orc", hidden: false, disposition: -1 },
        actor: {
          id: "act-orc",
          uuid: "Actor.act-orc",
          name: "Visible Orc",
          type: "npc",
          isOwner: true,
          system: { attributes: { savingThrows: { fort: { total: 2 }, ref: { total: 1 }, will: { total: 1 } }, sr: { total: 0 } } },
          applyDamage: vi.fn(async () => true),
        },
      };
      const castRes = await executeSpellCast({
        actor: caster,
        spell,
        isGM: true,
        gmPrivacyMode: false,
        skipTemplate: true,
        targets: [visibleTok, hiddenTok, secretTok],
        rng: () => 0.4,
        runtime: {
          ...storeRuntime,
          foundry: {
            utils: { randomID: () => "msg-w5-uncond" },
            applications: {
              handlebars: {
                renderTemplate: async (_tpl: string, vm: Record<string, unknown>) => JSON.stringify(vm),
              },
            },
          },
          ChatMessage: {
            create: async (data: Record<string, unknown>) => {
              const doc = { id: String(data._id ?? "msg-w5-uncond"), ...data, setFlag: vi.fn(async () => undefined) };
              createdMessages.push(doc);
              return doc;
            },
          },
        },
      });
      expect(castRes.cast).toBe(true);
      const posted = createdMessages[0]!;
      expect(String(posted.content)).not.toContain("Invisible Assassin");
      expect(String(posted.content)).not.toContain("Secret Lich");
      expect(String(posted.content)).toContain("Visible Orc");
      const pubRes = posted.flags["pf1-next"].resolution as { outcomes: Array<{ targetId: string }> };
      expect(pubRes.outcomes.map((o) => o.targetId)).toEqual(["tok-vis-orc"]);

      // 2. Render-time replay MUST NOT fabricate a local authoritative snapshot for strikes or spells!
      const noSnapRuntime: any = {
        ...storeRuntime,
        foundry: { applications: { handlebars: { renderTemplate: async () => "<div class='pf1-next-card'>replay</div>" } } },
        canvas: { tokens: { placeables: [visibleTok, hiddenTok], get: (id: string) => (id === "tok-vis-orc" ? visibleTok : id === "tok-hid-spy" ? hiddenTok : undefined) } },
      };
      const lateSpellCard = {
        id: "msg-late-spell",
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: true,
            spellReplay: {
              spellId: "sp-1",
              spellName: "Fireball",
              spellLevel: 3,
              caster: { id: "pc-1", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
              sr: false,
              save: { type: "ref", dc: 18, effect: "half" },
              rawDamageParts: [{ amount: 20, damageType: "fire" }],
              visibleTargetRefs: [{ id: "tok-vis-orc", uuid: "Scene.s1.Token.tok-vis-orc" }],
            },
          },
        },
      };
      const lateRoot = { querySelector: () => ({ outerHTML: "<div class='pf1-next-card'>orig</div>" }), querySelectorAll: () => [] };
      expect(await hydrateNextCardForViewer(lateSpellCard, lateRoot, noSnapRuntime)).toBe(true);
      expect(findPersistedGmSpellSnapshot("msg-late-spell", noSnapRuntime)).toBeNull();

      const lateStrikeCard = {
        id: "msg-late-strike",
        flags: {
          "pf1-next": {
            type: "strike-attack",
            gmPrivacyMode: true,
            targetTokenId: "tok-vis-orc",
            targetTokenUuid: "Scene.s1.Token.tok-vis-orc",
            gmReplay: {
              actionInput: { actionName: "Sword", attackerName: "Valeros", attackKind: "melee", baseAttackBonus: 6, damageInstances: [{ fixedAmount: 8, damageType: "slashing", category: "weapon-base" }] },
              recordedAttacks: [{ d20: 14, concealmentRolls: [], damageDice: [], manyshotSecondaryDamageDice: [] }],
              hadTarget: true,
            },
          },
        },
      };
      expect(await hydrateAttackCardForViewer(lateStrikeCard, lateRoot, noSnapRuntime)).toBe(true);
      expect(findPersistedGmSnapshot("msg-late-strike", noSnapRuntime)).toBeNull();

      // 3. Direct Apply enforces `allowAutoHiddenTargetMutation: false` inside lock even on single hidden row!
      const hooksMap = new Map<string, (...args: unknown[]) => unknown>();
      let clickCb: ((e: unknown) => void) | null = null;
      const hidRowBtn: any = {
        dataset: { action: "pf1-next-apply-target-damage", targetId: "tok-hid-spy", targetUuid: "Scene.s1.Token.tok-hid-spy", value: "12", ratio: "1", preMitigated: "true" },
        disabled: false,
        textContent: "Apply",
        classList: { add: vi.fn() },
        querySelector: () => null,
        closest: function (sel: string) {
          return sel.includes("data-action") ? this : null;
        },
      };
      registerPF1NextRuntime({
        ...noSnapRuntime,
        Hooks: { on: (name, fn) => hooksMap.set(name, fn) },
      });
      const renderHook = hooksMap.get("renderChatMessageHTML")!;
      renderHook(posted, {
        dataset: {},
        addEventListener: (_t: string, fn: (e: unknown) => void) => {
          clickCb = fn;
        },
        querySelector: () => null,
        querySelectorAll: () => [hidRowBtn],
      });
      clickCb!({ target: hidRowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 15));
      expect(hiddenTok.actor.applyDamage).not.toHaveBeenCalled();
      expect(noSnapRuntime.ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("Automatic hidden-target mutation is disabled"));

      // 4. Immune hidden target clears its `"pending"` receipt cleanly (never stranded in quota)!
      const immuneOutcome = await handlePF1NextChatAction(
        {
          action: "applyConditionNext",
          targetId: "tok-hid-spy",
          targetUuid: "Scene.s1.Token.tok-hid-spy",
          attackIndex: null,
          value: null,
          ratio: 1,
          conditionId: "shaken",
          duration: "2 rounds",
          messageId: "msg-w5-uncond",
          opId: "msg-w5-uncond|apply-condition|-|Actor.act-spy|shaken",
          cardTimestamp: 5000,
          isHiddenOrSecret: true,
        },
        noSnapRuntime,
      );
      expect(immuneOutcome.applied).toBe(false);
      expect(immuneOutcome.immuneOrSkippedCount).toBe(1);
      expect(readHiddenOpReceipts("msg-w5-uncond", noSnapRuntime)["msg-w5-uncond|apply-condition|-|Actor.act-spy|shaken"]).toBeUndefined();

      // 5. `cacheGmSpellSnapshot` preserves `hiddenReceiptsPrunedBefore` across snapshot refresh!
      for (let i = 1; i <= MAX_APPLIED_OPS + 3; i += 1) {
        await recordHiddenOpReceipt(
          "msg-w5-uncond",
          `op-evict-${i}`,
          { state: "committed", cardTimestamp: i * 100, startedAt: i * 100 },
          storeRuntime,
        );
      }
      await cacheGmSpellSnapshot("msg-w5-uncond", castRes.resolution!, storeRuntime);
      expect(checkHiddenOpReceiptEligibility("msg-w5-uncond", "op-evict-1", 100, storeRuntime)).toEqual({
        allowed: false,
        reason: "pruned-before-window",
      });

      // 6. Fail-closed ownership: undefined `isOwner` rejected for non-GM across Apply Effect, Concentration, Check, Confused, Stop Bleed, and executeSpellCast!
      const unownedNoFlagActor = { id: "act-undef", name: "Guard", setCondition: vi.fn(), update: vi.fn() };
      const playerUnownedRuntime: any = {
        systemId: "pf1-next",
        game: { user: { id: "u-p2", isGM: false }, users: { activeGM: { id: "u-gm" } } },
        canvas: { tokens: { controlled: [{ id: "tok-u", actor: unownedNoFlagActor }], placeables: [{ id: "tok-u", document: { id: "tok-u" }, actor: unownedNoFlagActor }], get: () => ({ id: "tok-u", actor: unownedNoFlagActor }) } },
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };
      expect((await handlePF1NextSpellOrEnricherAction({ action: "pf1-next-apply-effect", uuid: "Compendium.pf1.buffs.Item.haste", targetId: "tok-u", targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null }, null, playerUnownedRuntime)).applied).toBe(false);
      expect((await handlePF1NextSpellOrEnricherAction({ action: "pf1-next-concentration", situation: "defensive", targetId: null, targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null }, null, playerUnownedRuntime)).applied).toBe(false);
      expect((await handlePF1NextSpellOrEnricherAction({ action: "pf1-next-check", checkType: "will", dc: 15, targetId: "tok-u", targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null }, null, playerUnownedRuntime)).applied).toBe(false);
      expect((await handlePF1NextSpellOrEnricherAction({ action: "pf1-next-confused", targetId: "tok-u", targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null }, null, playerUnownedRuntime)).applied).toBe(false);
      expect((await handlePF1NextSpellOrEnricherAction({ action: "pf1-next-stop-bleed", targetId: "tok-u", targetUuid: null, attackIndex: null, value: null, ratio: 1, conditionId: null, duration: null }, null, playerUnownedRuntime)).applied).toBe(false);
      const blockedCast = await executeSpellCast({ actor: unownedNoFlagActor, spell, isGM: false, skipTemplate: true, runtime: playerUnownedRuntime });
      expect(blockedCast.blocked).toBe(true);
      expect(blockedCast.reason).toBe("not-owner");

      // 7. Shadow Magic cast-time legality gate in `executeSpellCast` blocks >3rd-level mimicked Shadow Conjuration BEFORE spending slots!
      const illegalShadowSpell = {
        ...spell,
        id: "sp-shad-bad",
        name: "Shadow Conjuration",
        flags: { "pf1-next": { shadowMagic: { spellKey: "shadow_conjuration", mimickedSpellLevel: 4 } } },
        update: vi.fn(async () => ({})),
      };
      const shadowBlocked = await executeSpellCast({
        actor: caster,
        spell: illegalShadowSpell,
        isGM: true,
        skipTemplate: true,
        targets: [visibleTok],
        runtime: storeRuntime,
      });
      expect(shadowBlocked.blocked).toBe(true);
      expect(illegalShadowSpell.update).not.toHaveBeenCalled();

      // 8. Concurrent `acquireGmWriterLease` shares one lock request; secondary non-writer GM tab NEVER poisons `captureUnavailable`!
      clearGmWriterStateForTests();
      let webLockCalls = 0;
      const webLockRuntime: any = {
        ...storeRuntime,
        requireWebLocks: true,
        navigator: {
          locks: {
            request: async (_name: string, _opts: unknown, cb: (lock: unknown) => Promise<void>) => {
              webLockCalls += 1;
              if (webLockCalls > 1) {
                await cb(null);
                return;
              }
              await cb({ name: _name });
            },
          },
        },
      };
      const [lease1, lease2] = await Promise.all([
        acquireGmWriterLease(webLockRuntime),
        acquireGmWriterLease(webLockRuntime),
      ]);
      expect(lease1.acquired).toBe(true);
      expect(lease2.acquired).toBe(true);
      expect(webLockCalls).toBe(1);
      releaseGmWriterLease(webLockRuntime);

      // Non-writer GM tab (Web Lock unavailable) MUST NOT stamp `captureUnavailable: true` on a player's capture-token card!
      const nonWriterSetFlag = vi.fn(async () => undefined);
      const nonWriterMsg: any = {
        id: "msg-nonwriter-cap",
        author: { id: "u-p1" },
        flags: { "pf1-next": { type: "spell-cast", gmPrivacyMode: true, captureToken: "cap-from-writer" } },
        setFlag: nonWriterSetFlag,
      };
      const secondaryTabRuntime: any = {
        ...storeRuntime,
        requireWebLocks: true,
        navigator: {
          locks: {
            request: async (_name: string, _opts: unknown, cb: (lock: unknown) => Promise<void>) => {
              await cb(null);
            },
          },
        },
      };
      expect(await captureGmSpellSnapshotOnCreate(nonWriterMsg, secondaryTabRuntime)).toBe(false);
      expect(nonWriterMsg.flags["pf1-next"].captureUnavailable).toBeUndefined();
      expect(nonWriterSetFlag).not.toHaveBeenCalled();

      // 9. Cone angle modulo wrap + horizontal line default unbounded elevation + AoE replay ignores off-area client visibleTargetRefs!
      const wrappedConeGeom = {
        type: "cone",
        x: 100,
        y: 100,
        radius: 300,
        angle: 90,
        rotation: 350,
        distanceFt: 15,
        pxPerFt: 20,
        originElevationFt: 0,
      };
      // Point at angle +10° (20° clockwise from 350°) is well inside a 90° cone (half-angle 45°)!
      expect(testComposedRegionHorizontal([wrappedConeGeom], { x: 100 + 100 * Math.cos((10 * Math.PI) / 180), y: 100 + 100 * Math.sin((10 * Math.PI) / 180) })).toBe(true);

      const defaultLineGeom = {
        type: "line",
        x: 0,
        y: 100,
        length: 400,
        width: 100,
        rotation: 0,
        distanceFt: 20,
        pxPerFt: 20,
        originElevationFt: 0,
        elevation: { bottom: null, top: null },
      };
      // Token at 20 ft elevation above a 5-ft wide horizontal line (default null bounds) MUST be excluded by vertical half-width!
      expect(
        evaluateReplayGeometryContainsToken(
          defaultLineGeom,
          { id: "tok-fly", center: { x: 200, y: 100 }, document: { id: "tok-fly", elevation: 20 } },
          noSnapRuntime,
        ),
      ).toBe(false);

      // AoE replay with geometry MUST NOT accept off-area tokens spoofed in client `visibleTargetRefs`!
      const farOffAreaTok = {
        id: "tok-far",
        center: { x: 9000, y: 9000 },
        document: { id: "tok-far", uuid: "Scene.s1.Token.tok-far", hidden: false, disposition: -1, elevation: 0 },
        actor: visibleTok.actor,
      };
      const inAreaTok = {
        id: "tok-near",
        center: { x: 120, y: 100 },
        document: { id: "tok-near", uuid: "Scene.s1.Token.tok-near", hidden: false, disposition: -1, elevation: 0 },
        actor: visibleTok.actor,
      };
      const originScene = { id: "sc-aoe", tokens: [farOffAreaTok, inAreaTok], walls: [] };
      const aoeRuntime: any = {
        ...storeRuntime,
        game: { ...storeRuntime.game, scenes: { get: (id: string) => (id === "sc-aoe" ? originScene : undefined) } },
        foundry: { applications: { handlebars: { renderTemplate: async () => "<div class='pf1-next-card'>ok</div>" } } },
      };
      const aoeCard: any = {
        id: "msg-aoe-spoof",
        author: { id: "u-p1" },
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: true,
            spellReplay: {
              spellId: "sp-fb",
              spellName: "Fireball",
              spellLevel: 3,
              caster: { id: "pc-1", name: "Ezren", casterLevel: 6, spellPenetrationBonus: 0, isNpc: false },
              sr: false,
              save: { type: "ref", dc: 18, effect: "half" },
              rawDamageParts: [{ amount: 20, damageType: "fire" }],
              visibleTargetRefs: [{ id: "tok-far", uuid: "Scene.s1.Token.tok-far" }],
              regionGeometry: { type: "circle", x: 100, y: 100, radius: 100, distanceFt: 5, pxPerFt: 20, originElevationFt: 0, sceneId: "sc-aoe" },
            },
          },
        },
        update: vi.fn(async () => undefined),
      };
      expect(await captureGmSpellSnapshotOnCreate(aoeCard, aoeRuntime)).toBe(true);
      const aoeSnap = findPersistedGmSpellSnapshot("msg-aoe-spoof", aoeRuntime);
      expect(aoeSnap?.outcomes.map((o) => o.targetId)).toEqual(["tok-near"]);

      // 10. Hidden condition Apply honors `allowAutoHiddenTargetMutation: false` and never leaks into public `appliedButtons`;
      //     hidden skipped targets are stripped from public resolution; Shadow badge stays invariant to hidden targets;
      //     and `spellReplay.shadowMagic` propagates into GM AoE capture!
      const hidCondBtn: any = {
        dataset: { action: "applyConditionNext", conditionId: "shaken", targetId: "tok-hid-spy", targetUuid: "Scene.s1.Token.tok-hid-spy" },
        disabled: false,
        textContent: "Shaken",
        classList: { add: vi.fn() },
        querySelector: () => null,
        closest: function (sel: string) {
          return sel.includes("data-action") ? this : null;
        },
      };
      hiddenTok.actor.setCondition.mockClear();
      clickCb!({ target: hidCondBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 15));
      expect(hiddenTok.actor.setCondition).not.toHaveBeenCalled();

      const { sanitizePublicSpellResolution } = await import("../../module/combat-next/spell-resolver");
      const shadowWithHiddenRes = resolveSpellCast({
        spellName: "Shadow Evocation",
        spellLevel: 5,
        caster: { id: "pc-1", name: "Ezren", casterLevel: 10, spellPenetrationBonus: 0, isNpc: false },
        sr: false,
        save: { type: "ref", dc: 19, effect: "half" },
        damageParts: [{ amount: 20, damageType: "fire" }],
        shadowMagic: { spellKey: "shadow_evocation", mimickedSpellLevel: 3, disbeliefDc: 19 },
        excludedTargetIds: ["tok-hid-skip"],
        targets: [
          { id: "tok-vis-pc", targetUuid: "Scene.s1.Token.tok-vis-pc", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 5, ref: 5, will: 5 }, sr: 0 },
          { id: "tok-hid-skip", targetUuid: "Scene.s1.Token.tok-hid-skip", name: "Hidden Selective Spy", disposition: "hostile", hidden: true, isNpc: true, saves: { fort: 2, ref: 2, will: 2 }, sr: 0 },
          { id: "tok-hid-hit", targetUuid: "Scene.s1.Token.tok-hid-hit", name: "Hidden Hit Spy", disposition: "hostile", hidden: true, isNpc: true, saves: { fort: 2, ref: 2, will: 2 }, sr: 0 },
        ],
      });
      const sanitizedShadow = sanitizePublicSpellResolution(shadowWithHiddenRes);
      expect(sanitizedShadow.skippedTargets).toEqual([]);
      expect(sanitizedShadow.outcomes.map((o) => o.targetId)).toEqual(["tok-vis-pc"]);
      const vmWithHidden = buildSpellChatCardViewModel(shadowWithHiddenRes, { viewer: "player", gmPrivacyMode: false });
      const vmWithoutHidden = buildSpellChatCardViewModel(sanitizedShadow, { viewer: "player", gmPrivacyMode: false });
      expect(vmWithHidden.spell.shadowTag).toBe(vmWithoutHidden.spell.shadowTag);
      expect(vmWithHidden.spell.shadowTag).toContain("Shadow");

      const shadowReplayCard: any = {
        id: "msg-aoe-shadow-replay",
        author: { id: "u-p1" },
        flags: {
          "pf1-next": {
            type: "spell-cast",
            gmPrivacyMode: true,
            spellReplay: {
              spellId: "sp-se",
              spellName: "Shadow Evocation",
              spellLevel: 5,
              caster: { id: "pc-1", name: "Ezren", casterLevel: 10, spellPenetrationBonus: 0, isNpc: false },
              sr: false,
              save: { type: "ref", dc: 19, effect: "half" },
              rawDamageParts: [{ amount: 20, damageType: "fire" }],
              shadowMagic: { spellKey: "shadow_evocation", mimickedSpellLevel: 3, disbeliefDc: 19 },
              visibleTargetRefs: [],
              regionGeometry: { type: "circle", x: 100, y: 100, radius: 100, distanceFt: 5, pxPerFt: 20, originElevationFt: 0, sceneId: "sc-aoe" },
            },
          },
        },
        update: vi.fn(async () => undefined),
      };
      expect(await captureGmSpellSnapshotOnCreate(shadowReplayCard, aoeRuntime)).toBe(true);
      const shadowSnap = findPersistedGmSpellSnapshot("msg-aoe-shadow-replay", aoeRuntime);
      expect(shadowSnap?.shadowAnalytics?.effectiveReality).toBeCloseTo(0.2, 5);
      expect(shadowSnap?.outcomes[0]?.shadow).not.toBeNull();

      clearGmWriterStateForTests();
      clearLockStateForTests();
      clearGmSnapshotCache();
    });

    it("Wave 5 follow-up: confirmed hidden Apply Again creates a durable pending receipt and blocks retry until GM reconciles", async () => {
      clearGmWriterStateForTests();
      clearLockStateForTests();
      clearGmSnapshotCache();

      let privateSetting: Record<string, unknown> = {};
      let clickHandler: ((ev: Event) => void) | null = null;
      let renderHandler: ((msg: unknown, html: unknown) => void) | null = null;
      let condCalls = 0;
      const hiddenActor: any = {
        id: "act-spy-reapply",
        uuid: "Actor.act-spy-reapply",
        name: "Hidden Spy",
        isOwner: true,
        setCondition: vi.fn(async () => {
          condCalls += 1;
          if (condCalls === 1) return true; // initial apply commits cleanly
          if (condCalls === 2) throw new Error("uncertain network drop on reapply");
          return true; // post-reconcile retry succeeds
        }),
      };
      const hiddenToken: any = {
        id: "tok-spy-reapply",
        document: { id: "tok-spy-reapply", uuid: "Token.tok-spy-reapply", hidden: true },
        actor: hiddenActor,
      };
      const confirmFn = vi.fn(async () => true);
      const notifyWarn = vi.fn();
      const notifyInfo = vi.fn();
      let nonceCounter = 0;

      const gmRuntime: any = {
        systemId: "pf1-next",
        Hooks: {
          on: (hook: string, fn: (...args: unknown[]) => void) => {
            if (hook === "renderChatMessageHTML") renderHandler = fn as (msg: unknown, html: unknown) => void;
          },
        },
        foundry: {
          utils: {
            randomID: () => `nonce${++nonceCounter}`,
          },
          applications: {
            api: {
              DialogV2: { confirm: confirmFn },
            },
          },
        },
        game: {
          world: { id: "w-reapply" },
          user: { id: "u-gm", isGM: true, isActiveGM: true },
          users: { activeGM: { id: "u-gm" } },
          settings: {
            settings: new Map([
              ["pf1-next.gmAttackSnapshots", {}],
              ["pf1-next.allowAutoHiddenTargetMutation", {}],
            ]),
            get: (_ns: string, key: string) => {
              if (key === "gmAttackSnapshots") return privateSetting;
              if (key === "allowAutoHiddenTargetMutation") return true;
              return false;
            },
            set: async (_ns: string, key: string, val: unknown) => {
              if (key === "gmAttackSnapshots") privateSetting = val as Record<string, unknown>;
            },
          },
        },
        canvas: {
          tokens: {
            placeables: [hiddenToken],
            controlled: [],
            get: (id: string) => (id === "tok-spy-reapply" ? hiddenToken : null),
          },
        },
        ui: { notifications: { info: notifyInfo, warn: notifyWarn, error: vi.fn() } },
      };

      const { registerPF1NextRuntime, renderPendingHiddenReconciliationStrip, getLocalGmSessionId } = await import(
        "../../module/ux-next/foundry-bindings"
      );
      registerPF1NextRuntime(gmRuntime);
      expect(renderHandler).toBeTypeOf("function");

      const msgId = "msg-hidden-reapply-1";
      await cacheGmSpellSnapshot(
        msgId,
        {
          spellName: "Fear",
          outcomes: [
            {
              targetId: "tok-spy-reapply",
              targetUuid: "Token.tok-spy-reapply",
              hidden: true,
              disposition: "hostile",
            },
          ],
        } as any,
        gmRuntime,
      );

      const applyBtn: any = {
        dataset: {
          action: "applyConditionNext",
          conditionId: "shaken",
          targetId: "tok-spy-reapply",
          targetUuid: "Token.tok-spy-reapply",
        },
        disabled: false,
        textContent: "Apply Shaken",
        classList: { add: vi.fn() },
        querySelector: () => null,
      };
      const appendedStrips: any[] = [];
      let activeStrip: any = null;
      const rootHtml: any = {
        dataset: {},
        addEventListener: (_ev: string, cb: (ev: Event) => void) => {
          clickHandler = cb;
        },
        querySelectorAll: () => [applyBtn],
        querySelector: (sel: string) => {
          if (sel === ".pf1-next-pending-reconcile") return activeStrip;
          return null;
        },
        appendChild: (el: any) => {
          activeStrip = el;
          activeStrip.remove = () => {
            activeStrip = null;
          };
          appendedStrips.push(el);
        },
      };
      const origDoc = (globalThis as { document?: unknown }).document;
      (globalThis as { document?: unknown }).document = {
        createElement: () => ({ className: "", innerHTML: "", setAttribute: vi.fn() }),
      };

      try {
        const msgObj: any = {
          id: msgId,
          timestamp: 1_700_000_000_000,
          flags: {
            "pf1-next": {
              type: "spell-cast",
              gmPrivacyMode: true,
              authoringGmSessionId: getLocalGmSessionId(gmRuntime),
            },
          },
        };
        renderHandler!(msgObj, rootHtml);
        await new Promise((r) => setTimeout(r, 15));
        expect(clickHandler).toBeTypeOf("function");
        // Zero idle clutter when no pending receipts exist
        expect(renderPendingHiddenReconciliationStrip(rootHtml, msgObj, gmRuntime)).toBe(0);
        expect(activeStrip).toBeNull();

        // 1. Initial Apply commits cleanly
        clickHandler!({
          preventDefault: vi.fn(),
          target: { closest: () => applyBtn },
        } as unknown as Event);
        await new Promise((r) => setTimeout(r, 25));
        expect(condCalls).toBe(1);
        expect(applyBtn.dataset.pf1Applied).toBe("true");
        const receiptsAfter1 = readHiddenOpReceipts(msgId, gmRuntime);
        expect(Object.values(receiptsAfter1).every((r) => r.state === "committed")).toBe(true);

        // 2. Confirmed Apply Again encounters an uncertain failure -> MUST create a durable `"pending"` reapply receipt!
        clickHandler!({
          preventDefault: vi.fn(),
          target: { closest: () => applyBtn },
        } as unknown as Event);
        await new Promise((r) => setTimeout(r, 25));
        expect(confirmFn).toHaveBeenCalledTimes(1);
        expect(condCalls).toBe(2);
        const receiptsAfter2 = readHiddenOpReceipts(msgId, gmRuntime);
        const pendingEntry = Object.entries(receiptsAfter2).find(([, r]) => r.state === "pending");
        expect(pendingEntry).toBeDefined();
        expect(pendingEntry![0]).toContain("|reapply:nonce1");
        // GM reconciliation strip must now be visible with both actions!
        expect(activeStrip).not.toBeNull();
        expect(String(activeStrip.innerHTML)).toContain("pf1-next-reconcile-hidden");
        expect(String(activeStrip.innerHTML)).toContain("Confirm Committed");
        expect(String(activeStrip.innerHTML)).toContain("Authorize Retry");

        // 3. A third click MUST be blocked before reaching the condition writer (and without even asking Apply Again)!
        clickHandler!({
          preventDefault: vi.fn(),
          target: { closest: () => applyBtn },
        } as unknown as Event);
        await new Promise((r) => setTimeout(r, 25));
        expect(condCalls).toBe(2);
        expect(confirmFn).toHaveBeenCalledTimes(1);
        expect(notifyWarn).toHaveBeenCalledWith(expect.stringMatching(/pending reconciliation/i));

        // 4. GM clicks Authorize Retry on the card strip -> clears `"pending"`, removes strip, and allows next Apply Again!
        const retryBtn: any = {
          dataset: {
            action: "pf1-next-reconcile-hidden",
            decision: "authorize-retry",
            opId: pendingEntry![0],
          },
          disabled: false,
        };
        clickHandler!({
          preventDefault: vi.fn(),
          target: { closest: () => retryBtn },
        } as unknown as Event);
        await new Promise((r) => setTimeout(r, 25));
        expect(activeStrip).toBeNull();
        expect(Object.values(readHiddenOpReceipts(msgId, gmRuntime)).some((r) => r.state === "pending")).toBe(false);

        // 5. Subsequent confirmed Apply Again now succeeds cleanly and commits its fresh receipt!
        clickHandler!({
          preventDefault: vi.fn(),
          target: { closest: () => applyBtn },
        } as unknown as Event);
        await new Promise((r) => setTimeout(r, 25));
        expect(condCalls).toBe(3);
        expect(confirmFn).toHaveBeenCalledTimes(2);
        const finalReceipts = readHiddenOpReceipts(msgId, gmRuntime);
        expect(Object.values(finalReceipts).some((r) => r.state === "pending")).toBe(false);
        expect(Object.keys(finalReceipts).some((k) => k.includes("|reapply:nonce2"))).toBe(true);
      } finally {
        (globalThis as { document?: unknown }).document = origDoc;
        clearGmWriterStateForTests();
        clearLockStateForTests();
        clearGmSnapshotCache();
      }
    });

    it("Wave 5 gate: zero expectDefectWitness calls remain across all invariant suites", () => {
      const dir = path.resolve(process.cwd(), "tests/invariants");
      const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.ts"));
      expect(files.length).toBeGreaterThanOrEqual(7);
      const remaining: string[] = [];
      for (const file of files) {
        const content = fs.readFileSync(path.join(dir, file), "utf8");
        if (/\bexpectDefectWitness\s*\(/.test(content)) {
          remaining.push(file);
        }
      }
      expect(remaining).toEqual([]);
    });
  });
});
