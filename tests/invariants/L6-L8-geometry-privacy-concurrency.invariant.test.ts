import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { isAuthoritativeSpatialWriterReady } from "../../module/combat-next/aura-manager";
import {
  buildSpellChatCardViewModel,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  MAX_PRIVATE_GM_SNAPSHOTS,
  acquireGmWriterLease,
  buildPrivateSnapshotKey,
  cacheGmSpellSnapshot,
  clearGmSnapshotCache,
  clearGmWriterStateForTests,
  evaluateCardAutomationEligibility,
  getLocalGmSessionId,
  handlePF1NextSpellOrEnricherAction,
  handleSpellSaveSocketMessage,
  migrateLegacyGmSnapshots,
  persistPrivateGmSnapshot,
  pruneUnauthorizedChatButtons,
  recordHiddenOpReceipt,
  releaseGmWriterLease,
  setLocalGmSessionIdForTests,
} from "../../module/ux-next/foundry-bindings";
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
});
