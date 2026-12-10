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
  MAX_PRIVATE_GM_SNAPSHOTS,
  acquireGmWriterLease,
  bindPrePublicationSpellCapture,
  buildPrivateSnapshotKey,
  cacheGmSpellSnapshot,
  captureGmSpellSnapshotOnCreate,
  clearGmSnapshotCache,
  clearGmWriterStateForTests,
  clearPrePublicationCapturesForTests,
  evaluateCardAutomationEligibility,
  findPersistedGmSpellSnapshot,
  getLocalGmSessionId,
  handlePF1NextSpellOrEnricherAction,
  handleSpellAoECaptureReplySocketMessage,
  handleSpellAoECaptureSocketMessage,
  handleSpellSaveSocketMessage,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  recordHiddenOpReceipt,
  releaseGmWriterLease,
  requestPrePublicationSpellCapture,
  setLocalGmSessionIdForTests,
} from "../../module/ux-next/foundry-bindings";
import { placeAndCaptureSpellTemplate } from "../../module/applications/actor/alt-spell-bridge.mjs";
import { expectDefectWitness } from "./_defect-witness";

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
      const blockMatch = source.match(/register\("pf1",\s*"gmAttackSnapshots",\s*\{[\s\S]*?\}\);/);
      expect(blockMatch).not.toBeNull();
      const scopeMatch = blockMatch![0].match(/scope:\s*"([^"]+)"/);
      expect(scopeMatch?.[1]).toBe("client");

      const hiddenToggleMatch = source.match(/register\("pf1",\s*"allowAutoHiddenTargetMutation",\s*\{[\s\S]*?\}\);/);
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
      expectDefectWitness(vm.caster.id, "npc-caster", "Actor.secretBoss123", "L7.1-B");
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
      expectDefectWitness(isHiddenOrRemoved, true, false, "L7.1-C");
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
            settings: new Set(["pf1.gmAttackSnapshots"]),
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
            settings: new Set(["pf1.gmAttackSnapshots"]),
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
            settings: new Set(["pf1.gmAttackSnapshots"]),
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
});
