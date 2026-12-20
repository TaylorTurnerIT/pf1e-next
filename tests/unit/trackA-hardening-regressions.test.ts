import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  applyArchetypesToLiveActor,
  computeActorArchetypePlan,
  rollbackLastArchetypeApplication,
  syncActorArchetypesOnLevelChange,
  validateActorArchetypeSelection,
  type LiveActorLike,
} from "../../module/ux-next/apps/actor-archetype-service";
import {
  buildAfkHoldParkFlag,
  buildDelayParkFlag,
  buildReadyParkFlag,
  computeActFromDelayPlan,
  computeRunHeldTurnPlan,
  computeTriggerReadyPlan,
  type CombatTrackerSnapshot,
} from "../../module/ux-next/apps/combat-tracker-state";
import {
  buildTurnStartStripContext,
  evaluateRageDropHazard,
} from "../../module/ux-next/apps/turn-start-strip";
import {
  buildDragMovementPlan,
  expandSparseGridPath,
} from "../../module/ux-next/canvas/drag-movement-planner";
import { createTacticalOverlayController } from "../../module/ux-next/canvas/tactical-overlay-controller";
import { checkUndoDrift } from "../../module/ux-next/chat/apply-history";
import {
  buildCanonicalOpId,
  buildChatButtonKey,
  buildFoundryFlagMapReplacePatch,
  buildNextAppliedOpsLedger,
  buildRemovedAppliedOpsLedger,
  buildRemovedAppliedOpsPatch,
  cacheGmAttackSnapshot,
  checkAppliedOpsEligibility,
  clearGmSnapshotCache,
  encodeFoundryFlagKey,
  handlePF1NextChatAction,
  markChatButtonApplied,
  pruneUnauthorizedChatButtons,
  readActorAppliedOps,
  readHiddenOpReceipts,
  readPrivateAppliedButtons,
  recomputeLiveDrPoolDamageForActor,
  unmarkChatButtonApplied,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";
import { extractActorDefenses } from "../../module/combat-next/target-defense-adapter";
import { evaluateResistanceDR, resolveIncomingDamage } from "../../module/rules/elements/resistance-dr";
import { processActorCombatTurnStart } from "../../module/combat-next/foundry-clock-bridge.mjs";
import { getActorLockKey, withActorLock } from "../../module/ux-next/actor-lock";
import { getLocalGmSessionId, registerPF1NextRuntime } from "../../module/ux-next/foundry-bindings";
import {
  createCompiledRuleIndex,
  getDefaultCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  type CompiledArchetypeRulesPack,
} from "../../module/rules/compiled-index";
import {
  findMatchingSpellRecallItem,
  prepareAttackSubmissionPlan,
} from "../../module/ux-next/sheets/friction-helpers";

beforeAll(() => {
  const archPath = path.resolve(process.cwd(), "packs/next-overrides/compiled_archetype_rules.json");
  const archetypeRules = JSON.parse(fs.readFileSync(archPath, "utf8")) as CompiledArchetypeRulesPack;
  setDefaultCompiledRuleIndex(createCompiledRuleIndex({ archetypeRules }));
});

describe("Track A Final Review Hardening — Apply All, Undo & Button Keys (Sol P1-1/2/3)", () => {
  it("disables Apply All on ammo-cancelled cards and hides it for non-GM viewers", () => {
    const btn = {
      dataset: { action: "applyAllHitsNext", attackIndices: "0,1" },
      disabled: false,
      hidden: false,
      setAttribute: vi.fn(),
    };
    const root = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("applyAllHitsNext") ? [btn] : []),
    };
    const runtime = { systemId: "pf1", game: { user: { id: "p1", isGM: false } } } as unknown as FoundryRuntimeAdapter;

    // 1. Ammo commit failed disables Apply All even before role hiding
    pruneUnauthorizedChatButtons(root, { flags: { "pf1-next": { ammoCommitFailed: true } } }, runtime);
    expect(btn.disabled).toBe(true);

    // 2. Non-GM viewer hides Apply All on strike cards
    const btn2 = {
      dataset: { action: "applyAllHitsNext", attackIndices: "0,1" },
      disabled: false,
      hidden: false,
      setAttribute: vi.fn(),
    };
    const root2 = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => (sel.includes("applyAllHitsNext") ? [btn2] : []),
    };
    pruneUnauthorizedChatButtons(root2, { flags: { "pf1-next": { type: "strike-attack" } } }, runtime);
    expect(btn2.hidden).toBe(true);
    expect(btn2.disabled).toBe(true);
  });

  it("distinguishes Heal and Nonlethal button keys while preserving canonical normal damage key", () => {
    const dmgKey = buildChatButtonKey({ action: "applyDamageNext", attackIndex: "0", ratio: "1" });
    const healKey = buildChatButtonKey({ action: "applyDamageNext", attackIndex: "0", ratio: "1", applyMode: "heal" });
    const nlKey = buildChatButtonKey({ action: "applyDamageNext", attackIndex: "0", ratio: "1", applyMode: "nonlethal" });
    expect(dmgKey).toBe("applyDamageNext:0:1::");
    expect(healKey).not.toBe(dmgKey);
    expect(nlKey).not.toBe(dmgKey);
    expect(healKey).not.toBe(nlKey);
  });

  it("tracks tempVigor, defensePools, and clears appliedOps on Undo so re-apply works cleanly", () => {
    const drift = checkUndoDrift(
      {
        buttonKey: "applyDamageNext:0:1::",
        appliedAt: 1000,
        messageId: "msg-1",
        appliedOpIds: ["op-a", "op-b"],
        entries: [
          {
            actorUuid: "Actor.t1",
            before: { actorUuid: "Actor.t1", hp: 50, temp: 5, nonlethal: 0, vigor: 30, tempVigor: 10, defensePools: { stoneskin: 40 } },
            after: { actorUuid: "Actor.t1", hp: 40, temp: 0, nonlethal: 0, vigor: 20, tempVigor: 0, defensePools: { stoneskin: 30 } },
          },
        ],
      },
      new Map([
        [
          "Actor.t1",
          // Simulate an intervening +4 heal after the card applied
          { actorUuid: "Actor.t1", hp: 44, temp: 0, nonlethal: 0, vigor: 20, tempVigor: 0, defensePools: { stoneskin: 30 } },
        ],
      ]),
    );
    expect(drift.hasDrift).toBe(true);
    expect(drift.revertPlans[0]!.exactTarget.hp).toBe(54);
    expect(drift.revertPlans[0]!.exactTarget.temp).toBe(5);
    expect(drift.revertPlans[0]!.exactTarget.tempVigor).toBe(10);
    expect(drift.revertPlans[0]!.exactTarget.defensePools?.stoneskin).toBe(40);

    const nextLedger = buildRemovedAppliedOpsLedger({ ids: { "op-a": 100, "op-b": 100, "op-c": 200 }, prunedBefore: 0 }, ["op-a", "op-b"]);
    expect(nextLedger?.ids).toEqual({ "op-c": 200 });
  });
});

describe("Track A Final Review Hardening — Turn-Start Strip XSS/Actions & updateItem Hook (Opus P1-1/2/3/4, Sol P2-5/7)", () => {
  it("escapes XSS in Turn-Start Strip, hides hidden combatants from players, wires actions + dismiss + deleteCombat, and guards updateItem by userId & weaponSubtype", async () => {
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const insertedHtml: string[] = [];
    const stripListeners = new Map<string, (ev: { target?: unknown; preventDefault?: () => void }) => void>();
    let stripRemoved = false;
    let remainingBtns = 1;
    const stripEl = {
      remove: () => { stripRemoved = true; },
      addEventListener: (ev: string, fn: (e: { target?: unknown; preventDefault?: () => void }) => void) => {
        stripListeners.set(ev, fn);
      },
      querySelectorAll: () => (remainingBtns > 0 ? [{}] : []),
    };

    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && insertedHtml.length > 0 && !stripRemoved ? stripEl : null),
      body: {
        insertAdjacentHTML: (_pos: string, html: string) => {
          insertedHtml.push(html);
          stripRemoved = false;
        },
      },
    };

    try {
      const runtime: FoundryRuntimeAdapter = {
        systemId: "pf1",
        Hooks: {
          on: (name, fn) => {
            const list = hooks.get(name) ?? [];
            list.push(fn);
            hooks.set(name, list);
          },
        },
        game: {
          user: { id: "user-gm", isGM: true },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      };

      registerPF1NextRuntime(runtime);

      const updateCombatFns = hooks.get("updateCombat") ?? [];
      const deleteCombatFns = hooks.get("deleteCombat") ?? [];
      const updateItemFns = hooks.get("updateItem") ?? [];
      expect(deleteCombatFns.length).toBeGreaterThan(0);

      // 1. XSS payload in actorName and bleedFormula must be escaped
      const applyDamageSpy = vi.fn().mockResolvedValue(true);
      const xssActor = {
        id: "a-xss",
        name: '<img src=x onerror="alert(1)">',
        isOwner: true,
        hasPlayerOwner: true,
        system: { attributes: { hp: { value: 10, max: 30 } }, traits: { fastHealing: "5" } },
        flags: { "pf1-next": { bleedFormula: "<script>bad()</script>" } },
        applyDamage: applyDamageSpy,
      };
      for (const fn of updateCombatFns) {
        fn({ started: true, round: 1, turn: 0, combatant: { id: "c1", hidden: false, actor: xssActor } }, { turn: 0 });
      }
      expect(insertedHtml.length).toBe(1);
      expect(insertedHtml[0]).not.toContain("<img");
      expect(insertedHtml[0]).not.toContain("<script>");
      expect(insertedHtml[0]).toContain("&lt;img");
      expect(insertedHtml[0]).toContain("&lt;script&gt;");

      // 2. Clicking Fast Healing button invokes live applyDamage(-5) and removes strip when last button finishes
      const clickFn = stripListeners.get("click");
      expect(clickFn).toBeTypeOf("function");
      const fhBtn = {
        dataset: { promptId: "fast-healing", promptKind: "fast-healing" },
        disabled: false,
        remove: () => { remainingBtns = 0; },
      };
      clickFn!({
        preventDefault: vi.fn(),
        target: { closest: (sel: string) => (sel === ".pf1-next-turn-strip__btn" ? fhBtn : null) },
      });
      await new Promise((r) => setTimeout(r, 15));
      expect(applyDamageSpy).toHaveBeenCalledWith(-5);
      expect(stripRemoved).toBe(true);

      // 3. deleteCombat clears any active strip
      stripRemoved = false;
      for (const fn of deleteCombatFns) fn();
      expect(stripRemoved).toBe(true);

      // 4. updateItem ignores calls from OTHER userId (multi-client anti-duplication)
      const updateEmbeddedSpy = vi.fn().mockResolvedValue([]);
      const shieldParent = {
        id: "a-fighter",
        isOwner: true,
        items: [
          { id: "w-ls", name: "Longsword", type: "weapon", system: { held: "2h", equipped: true, subType: "martial", weaponSubtype: "1h" } },
          { id: "w-nod", name: "Nodachi", type: "weapon", system: { held: "2h", equipped: true, subType: "martial", weaponSubtype: "2h" } },
          { id: "w-un", name: "Backup Sword", type: "weapon", system: { held: "2h", equipped: false, subType: "martial", weaponSubtype: "1h" } },
        ],
        updateEmbeddedDocuments: updateEmbeddedSpy,
      };
      const heavyShield = {
        id: "sh-1",
        name: "Heavy Steel Shield",
        type: "equipment",
        system: { subType: "shield", equipmentSubtype: "heavyShield", equipped: true },
        parent: shieldParent,
      };
      for (const fn of updateItemFns) {
        fn(heavyShield, { system: { equipped: true } }, {}, "other-user-id");
      }
      expect(updateEmbeddedSpy).not.toHaveBeenCalled();

      // 5. Same userId steps ONLY equipped weaponSubtype==="1h" (Longsword), NOT 2H Nodachi or unequipped Backup Sword!
      for (const fn of updateItemFns) {
        fn(heavyShield, { system: { equipped: true } }, {}, "user-gm");
      }
      expect(updateEmbeddedSpy).toHaveBeenCalledTimes(1);
      expect(updateEmbeddedSpy).toHaveBeenCalledWith("Item", [{ _id: "w-ls", "system.held": "1h" }]);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });
});

describe("Track A Final Review Hardening — Canvas Privacy, Sparse Charge Paths & Wall Invalidation (Sol P1-6, P2-2/3, Opus P2-2)", () => {
  it("expands sparse Charge paths, blocks Charge through allies/enemies, and redacts authoritativeDc in player mode", () => {
    const expanded = expandSparseGridPath([{ x: 0, y: 0 }, { x: 4, y: 0 }]);
    expect(expanded).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }]);

    const mover = { id: "pc", name: "Valeros", x: 0, y: 0, size: "med" as const, reachFt: 5, disposition: "friendly" as const };
    const foe = { id: "orc", name: "Orc", x: 5, y: 0, size: "med" as const, reachFt: 5, disposition: "hostile" as const, cmd: 29 };
    const ally = { id: "ally", name: "Kyra", x: 2, y: 0, size: "med" as const, reachFt: 5, disposition: "friendly" as const };

    // Blocked by ally in middle of sparse path [(0,0) -> (4,0)]
    const blockedCharge = buildDragMovementPlan({
      mover,
      path: [{ x: 0, y: 0 }, { x: 4, y: 0 }],
      enemies: [foe],
      occupants: [ally],
      privacyMode: "player",
    });
    expect(blockedCharge.chargeEligible).toBe(false);
    expect(blockedCharge.mode).not.toBe("charge");

    // Sparse path passing closer legal reach square (3,0) when foe is at (4,0) is rejected
    const pastClosest = buildDragMovementPlan({
      mover,
      path: [{ x: 0, y: 0 }, { x: 4, y: 0 }],
      enemies: [{ ...foe, x: 4, y: 1 }],
      privacyMode: "player",
    });
    expect(pastClosest.chargeEligible).toBe(false);

    // Player Acrobatics plan exposes ZERO numeric CMD values anywhere in serialized object
    const playerTumble = buildDragMovementPlan({
      mover,
      path: [{ x: 3, y: 0 }, { x: 4, y: 0 }, { x: 5, y: 0 }, { x: 6, y: 0 }],
      enemies: [foe],
      acrobaticsState: "full",
      privacyMode: "player",
    });
    expect(playerTumble.acrobaticsChecks.length).toBeGreaterThan(0);
    expect(playerTumble.acrobaticsChecks[0]!.dc).toBeNull();
    expect(playerTumble.acrobaticsChecks[0]!.authoritativeDc).toBeUndefined();
    expect(JSON.stringify(playerTumble)).not.toContain("29");
    expect(JSON.stringify(playerTumble)).not.toContain("44");
  });

  it("invalidates rendered drag plan when walls change", () => {
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const walls: unknown[] = [];
    const moverTok = {
      id: "pc",
      name: "Valeros",
      x: 0,
      y: 0,
      document: { id: "pc", x: 0, y: 0, width: 1, height: 1, disposition: 1 },
      actor: { system: { attributes: { speed: { land: { total: 30 } } } } },
    };
    const foeTok = {
      id: "orc",
      name: "Orc",
      x: 400,
      y: 0,
      document: { id: "orc", x: 400, y: 0, width: 1, height: 1, disposition: -1 },
      actor: { system: { attributes: { cmd: { total: 18 } } } },
    };
    const controller = createTacticalOverlayController({
      Hooks: {
        on: (name: string, fn: (...args: unknown[]) => unknown) => {
          const arr = hooks.get(name) ?? [];
          arr.push(fn);
          hooks.set(name, arr);
        },
      },
      game: { user: { isGM: true } },
      canvas: {
        ready: true,
        grid: { size: 100 },
        scene: { id: "scene-1", walls },
        interface: { addChild: vi.fn(), removeChild: vi.fn() },
        tokens: { placeables: [moverTok, foeTok], controlled: [moverTok] },
      },
    } as never, {
      pixiFactory: {
        createContainer: () => ({ addChild: vi.fn(), removeChildren: vi.fn(), destroy: vi.fn(), visible: false }),
        createGraphics: () => ({ clear: vi.fn(), lineStyle: vi.fn(), beginFill: vi.fn(), endFill: vi.fn(), drawRect: vi.fn(), drawRoundedRect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn() }),
        createText: () => ({ visible: false, text: "", x: 0, y: 0, anchor: { set: vi.fn() } }),
      },
    });
    controller.registerHooks();

    const p1 = controller.onDragWaypoints(moverTok as never, [{ x: 0, y: 0 }, { x: 3, y: 0 }]);
    expect(p1?.chargeEligible).toBe(true);

    // Add a wall blocking the Charge lane and fire createWall hook -> plan must re-evaluate immediately!
    walls.push({ c: [200, -100, 200, 100], move: 20, door: 0, ds: 0 });
    for (const fn of hooks.get("createWall") ?? []) fn();
    const p2 = controller.onDragWaypoints(moverTok as never, [{ x: 0, y: 0 }, { x: 3, y: 0 }]);
    expect(p2?.chargeEligible).toBe(false);
    controller.teardown();
  });
});

describe("Track A Final Review Hardening — Ready vs Delay, Archetypes, Rage HD & Recall (Opus P2-1/3, Sol P1-4, P2-1/4/6/8/9)", () => {
  it("separates Ready (before trigger) from Delay (after trigger) and blocks nested Held Turn overrides", () => {
    const baseSnap: CombatTrackerSnapshot = {
      started: true,
      round: 1,
      turn: 1,
      combatants: [
        { id: "c1", name: "Merisiel", initiative: 20, isOwner: true, hasPlayerOwner: true, defeated: false, hasActed: false, turnPark: null },
        { id: "c2", name: "Orc", initiative: 14, isOwner: false, hasPlayerOwner: false, defeated: false, hasActed: true, turnPark: null },
      ],
      resumeAfterHeld: null,
    };
    const readySnap: CombatTrackerSnapshot = {
      ...baseSnap,
      combatants: [
        { ...baseSnap.combatants[0]!, turnPark: buildReadyParkFlag(baseSnap.combatants[0]!, 1, "Orc charges") },
        baseSnap.combatants[1]!,
      ],
    };
    // computeActFromDelayPlan rejects ready parks; computeTriggerReadyPlan places BEFORE active (14.01)
    expect(computeActFromDelayPlan(readySnap, "c1", "after")).toBeNull();
    const readyPlan = computeTriggerReadyPlan(readySnap, "c1");
    expect(readyPlan?.newInitiative).toBe(14.01);

    // Delay park works with computeActFromDelayPlan and is rejected by computeTriggerReadyPlan
    const delaySnap: CombatTrackerSnapshot = {
      ...baseSnap,
      combatants: [
        { ...baseSnap.combatants[0]!, turnPark: buildDelayParkFlag(baseSnap.combatants[0]!, 1) },
        baseSnap.combatants[1]!,
      ],
    };
    expect(computeTriggerReadyPlan(delaySnap, "c1")).toBeNull();
    expect(computeActFromDelayPlan(delaySnap, "c1", "after")?.newInitiative).toBe(13.99);

    // Nested held turn blocked while resumeAfterHeld is active in same round
    const nestedHoldSnap: CombatTrackerSnapshot = {
      ...baseSnap,
      resumeAfterHeld: { combatantId: "c2", round: 1 },
      combatants: [
        { ...baseSnap.combatants[0]!, turnPark: buildAfkHoldParkFlag(baseSnap.combatants[0]!, 1) },
        baseSnap.combatants[1]!,
      ],
    };
    expect(computeRunHeldTurnPlan(nestedHoldSnap, "c1")).toBeNull();
  });

  it("matches monkUnchained for Scaled Fist, protects ordinary feats named Bomb, reports honest rollback failures, and checks latest state on history undo", async () => {
    const index = getDefaultCompiledRuleIndex();
    const scaledFist = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("scaled-fist"));
    const vivi = index.getAllCompiledArchetypes().find((a) => a.archetypeId.includes("vivisectionist"));
    expect(scaledFist).toBeDefined();
    expect(vivi).toBeDefined();

    // 1. Shipped tag `monkUnchained` accepted by Scaled Fist
    const umActor: LiveActorLike = {
      id: "a-um",
      isOwner: true,
      items: [{ id: "cls-um", name: "Monk (Unchained)", type: "class", system: { tag: "monkUnchained", level: 4 } }],
    };
    expect(validateActorArchetypeSelection(umActor, [scaledFist!.archetypeId]).valid).toBe(true);

    // 2. Ordinary feat (`subType: "feat"`) named "Bomb" is NOT disabled by Vivisectionist
    const alchActor: LiveActorLike = {
      id: "a-alch",
      isOwner: true,
      items: [
        { id: "cls-alch", name: "Alchemist", type: "class", system: { tag: "alchemist", level: 4 } },
        { id: "ordinary-bomb", name: "Bomb", type: "feat", system: { subType: "feat", disabled: false } },
      ],
    };
    const plan = computeActorArchetypePlan(alchActor, [vivi!.archetypeId]);
    expect(plan.itemUpdates.some((u) => u._id === "ordinary-bomb")).toBe(false);

    // 3. Honest rolledBack: false when compensation itself throws
    let updateCalls = 0;
    const brokenActor: LiveActorLike = {
      id: "a-broken",
      isOwner: true,
      items: [
        { id: "cls-alch", name: "Alchemist", type: "class", system: { tag: "alchemist", level: 4 } },
        { id: "cf-bomb", name: "Bomb", type: "feat", system: { subType: "classFeat", tag: "bomb", disabled: false, associations: { classes: ["alchemist"] } } },
      ],
      updateEmbeddedDocuments: async () => {
        updateCalls += 1;
        if (updateCalls >= 2) throw new Error("compensation write failed");
      },
      createEmbeddedDocuments: async () => {
        throw new Error("primary create failed");
      },
      setFlag: async () => undefined,
    };
    const brokenOutcome = await applyArchetypesToLiveActor(brokenActor, [vivi!.archetypeId]);
    expect(brokenOutcome.applied).toBe(false);
    expect(brokenOutcome.rolledBack).toBe(false);
    expect(brokenOutcome.errors[0]).toContain("incomplete");

    // 4. Stale history snapshot rejected by rollbackLastArchetypeApplication
    const staleActor: LiveActorLike = {
      id: "a-stale",
      isOwner: true,
      flags: {
        "pf1-next": {
          activeArchetypeIds: ["archetype:alchemist:grenadier"],
          archetypeHistory: [
            {
              snapshotId: "snap-1",
              timestamp: 1000,
              previousArchetypeIds: [],
              appliedArchetypeIds: [vivi!.archetypeId],
              priorItemStates: [],
              createdItemIds: [],
              deletedItemData: [],
            },
          ],
        },
      },
    };
    const staleUndo = await rollbackLastArchetypeApplication(staleActor, "snap-1");
    expect(staleUndo.restored).toBe(false);
  });

  it("shares preview/submit attack prep, computes multiclass Core Rage HP loss by total HD, and separates Pearl vs Runestone recall", () => {
    const bowPlan = prepareAttackSubmissionPlan({
      category: "ranged",
      mode: "single",
      statuses: ["prone"],
      weapon: { label: "Composite Weapon", weaponGroups: ["bows"] },
      activeStances: ["self:mode:rapid-shot", "self:mode:smite-evil", "self:mode:deadly-aim"],
      stanceTargets: { "self:mode:smite-evil": "Token.other" },
      currentTargetUuid: "Token.target",
    });
    expect(bowPlan.isBow).toBe(true);
    expect(bowPlan.blockedWithoutOverride).toBe(true);
    expect(bowPlan.effectiveStances).toEqual(["self:mode:deadly-aim"]);
    expect(bowPlan.pausedModes).toContain("self:mode:smite-evil");
    expect(bowPlan.pausedModes).toContain("self:mode:rapid-shot");

    const xbowPlan = prepareAttackSubmissionPlan({
      category: "ranged",
      mode: "single",
      statuses: ["prone"],
      weapon: { label: "Heavy Crossbow", weaponGroups: ["crossbows"] },
      activeStances: [],
    });
    expect(xbowPlan.isCrossbow).toBe(true);
    expect(xbowPlan.blockedWithoutOverride).toBe(false);

    // Core Rage multiclass: Barbarian 2 / Fighter 8 (10 total HD) loses +2 Con mod * 10 HD = 20 HP!
    const rageHazard = evaluateRageDropHazard({
      currentHp: 18,
      barbarianLevel: 2,
      totalHitDice: 10,
      isUnchainedBarbarian: false,
    });
    expect(rageHazard.hpLoss).toBe(20);
    expect(rageHazard.hazardous).toBe(true);

    // Pearl of Power matches prepared ONLY; Runestone of Power matches spontaneous ONLY
    const gear = [
      { id: "p1", name: "Pearl of Power (1st)", charges: 1 },
      { id: "r1", name: "Runestone of Power (1st)", charges: 1 },
    ];
    expect(findMatchingSpellRecallItem({ spellLevel: 1, preparedValue: 0, preparedMax: 1, preparationMode: "prepared", ownedItems: gear })?.kind).toBe("pearl-of-power");
    expect(findMatchingSpellRecallItem({ spellLevel: 1, preparedValue: 0, preparedMax: 4, preparationMode: "spontaneous", ownedItems: gear })?.kind).toBe("runestone-of-power");
    expect(findMatchingSpellRecallItem({ spellLevel: 1, preparedValue: 0, preparedMax: 1, preparationMode: "prepared", ownedItems: [gear[1]!] })).toBeNull();
  });

  it("enforces Opus/Sol Round-2 fixes: Manyshot hitGroup Stoneskin math, Undo -= deletion & button label reset, adjacent Ready midpoint, level-sync Undo isolation, sparse Charge straightness, and Turn-Start Strip deduplication + Stabilize penalty", async () => {
    // 1. Manyshot two 8-pt arrows (distinct hitGroups) vs Stoneskin DR 10/adamantine pool 100 -> 0 HP damage, 16 pool spent!
    const stoneskinActor = {
      id: "a-stone",
      uuid: "Actor.a-stone",
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [
                { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100 },
              ],
            },
          },
        },
      },
      flags: { "pf1-next": { drPoolRemaining: { stoneskin: 100 } } },
    };
    const manyshotLive = recomputeLiveDrPoolDamageForActor(stoneskinActor, {
      rawHitParts: [
        { label: "Arrow 1", amount: 8, damageType: "piercing", hitGroup: 0 },
        { label: "Arrow 2", amount: 8, damageType: "piercing", hitGroup: 1 },
      ],
      ratio: 1,
    });
    expect(manyshotLive.recomputed).toBe(true);
    expect(manyshotLive.finalHpDamage).toBe(0);
    expect(manyshotLive.drPoolUpdates.length).toBe(1);
    expect(manyshotLive.drPoolUpdates[0]).toMatchObject({ absorbed: 16, remainingAfter: 84 });

    // 2. Undo -= deletion patch & button label restoration ("Apply" -> "Applied ✓" -> "Apply")
    const delPatch = buildRemovedAppliedOpsPatch({ ids: { "op-1": 100, "op-2": 200 }, prunedBefore: 0 }, ["op-1"]);
    expect(delPatch).toEqual({ "flags.pf1-next.appliedOps.ids.-=op-1": null });

    const btnMock = {
      dataset: {} as Record<string, string | undefined>,
      textContent: "Apply",
      classList: {
        classes: new Set<string>(),
        add(c: string) { this.classes.add(c); },
        remove(c: string) { this.classes.delete(c); },
      },
    };
    markChatButtonApplied(btnMock);
    expect(btnMock.textContent).toBe("Applied ✓");
    expect(btnMock.dataset.pf1Applied).toBe("true");
    unmarkChatButtonApplied(btnMock);
    expect(btnMock.textContent).toBe("Apply");
    expect(btnMock.dataset.pf1Applied).toBeUndefined();
    expect(btnMock.classList.classes.has("is-applied")).toBe(false);

    // 3. Ready midpoint with adjacent initiatives (10.01 and 10.00 -> 10.005, never skips 10.01!)
    const adjacentSnap: CombatTrackerSnapshot = {
      started: true,
      round: 2,
      turn: 2,
      combatants: [
        { id: "c-ready", name: "Readier", initiative: 15, turnPark: buildReadyParkFlag({ id: "c-ready", name: "Readier", initiative: 15 }, 1, "Enemy moves") },
        { id: "c-mid", name: "Middle", initiative: 10.01 },
        { id: "c-trig", name: "Trigger", initiative: 10.0 },
      ],
    };
    const adjReady = computeTriggerReadyPlan(adjacentSnap, "c-ready");
    expect(adjReady).not.toBeNull();
    expect(adjReady!.newInitiative).toBeGreaterThan(10.0);
    expect(adjReady!.newInitiative).toBeLessThan(10.01);

    // AFK Hold already-started turn does NOT re-run deferredTurnStart
    const startedHold = buildAfkHoldParkFlag({ id: "c-h", name: "Hero", initiative: 18 }, 1, { turnStartAlreadyProcessed: true });
    const runPlan = computeRunHeldTurnPlan(
      {
        started: true,
        round: 1,
        turn: 1,
        combatants: [
          { id: "c-h", name: "Hero", initiative: 18, turnPark: startedHold },
          { id: "c-b", name: "Partner", initiative: 12 },
        ],
      },
      "c-h",
    );
    expect(runPlan?.runDeferredTurnStart).toBe(false);

    // 4. Sparse non-45° straight Charge stays Charge-eligible & expandedPath aligns with Acrobatics stepIndex
    const mover = { id: "pc", name: "Valeros", x: 0, y: 0, size: "med" as const, reachFt: 5, disposition: "friendly" as const };
    const foeDiag = { id: "orc", name: "Orc", x: 4, y: 1, size: "med" as const, reachFt: 5, disposition: "hostile" as const, cmd: 20 };
    const non45Charge = buildDragMovementPlan({
      mover,
      path: [{ x: 0, y: 0 }, { x: 3, y: 1 }],
      enemies: [foeDiag],
      privacyMode: "gm",
    });
    expect(non45Charge.chargeEligible).toBe(true);
    expect(non45Charge.mode).toBe("charge");
    expect(non45Charge.expandedPath.length).toBeGreaterThan(2);

    // 5. Turn-Start Strip skips already-resolved periodic ticks & exposes dying penalty detail
    const stripFiltered = buildTurnStartStripContext(
      {
        id: "pc-1",
        name: "Valeros",
        isOwner: true,
        hasPlayerOwner: true,
        hp: -6,
        maxHp: 30,
        fastHealing: 5,
        regeneration: 5,
        bleedFormula: "1d6",
        resolvedKinds: ["fast-healing", "regeneration"],
        concentrationEffects: [{ id: "e-1", name: "Silent Image" }],
      },
      { isGM: true },
    );
    expect(stripFiltered.prompts.some((p) => p.kind === "fast-healing")).toBe(false);
    expect(stripFiltered.prompts.some((p) => p.kind === "regeneration")).toBe(false);
    const stabPrompt = stripFiltered.prompts.find((p) => p.kind === "stabilize");
    expect(stabPrompt?.detail).toContain("-6 penalty");
    expect(stripFiltered.prompts.some((p) => p.kind === "concentration")).toBe(true);

    // 6. Archetype level-sync does NOT hijack user Undo stack & preserves preArchetypeDisabled on unlock
    const idx = getDefaultCompiledRuleIndex();
    const caveDruid = idx.getAllCompiledArchetypes().find((a) => /cave[- ]druid/i.test(a.archetypeId) || /cave\s*druid/i.test(a.name));
    if (caveDruid) {
      const itemsMap = new Map<string, Record<string, unknown>>([
        ["cls-drd", { id: "cls-drd", name: "Druid", type: "class", system: { tag: "druid", level: 5 }, flags: {} }],
        ["cf-ws", { id: "cf-ws", name: "Wild Shape", type: "feat", system: { subType: "classFeat", tag: "wildShape", disabled: true, associations: { classes: ["druid"] } }, flags: {} }],
      ]);
      const actorFlags: Record<string, unknown> = {};
      const applyDotPatch = (obj: Record<string, unknown>, patch: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(patch)) {
          if (k === "_id") continue;
          const parts = k.split(".");
          let cur: Record<string, unknown> = obj;
          for (let i = 0; i < parts.length - 1; i += 1) {
            const p = parts[i]!;
            if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
            cur = cur[p] as Record<string, unknown>;
          }
          const last = parts[parts.length - 1]!;
          if (last.startsWith("-=")) delete cur[last.slice(2)];
          else cur[last] = v;
        }
      };
      const druidActor: LiveActorLike = {
        id: "a-cave",
        isOwner: true,
        get items() {
          const arr = Array.from(itemsMap.values()) as never[];
          return Object.assign(arr, { get: (id: string) => itemsMap.get(id) as never });
        },
        get flags() { return { "pf1-next": actorFlags }; },
        getFlag: (_s, k) => actorFlags[k],
        setFlag: async (_s, k, v) => { actorFlags[k] = v; },
        update: async (patch) => {
          for (const [k, v] of Object.entries(patch)) {
            if (k.startsWith("flags.pf1-next.")) actorFlags[k.slice("flags.pf1-next.".length)] = v;
          }
        },
        updateEmbeddedDocuments: async (_t, ups) => {
          for (const u of ups) {
            const target = itemsMap.get(String(u._id));
            if (target) applyDotPatch(target, u);
          }
        },
        createEmbeddedDocuments: async (_t, docs) => {
          const out: unknown[] = [];
          for (let i = 0; i < docs.length; i += 1) {
            const d = { ...docs[i], id: String(docs[i]!._id ?? `gen-${itemsMap.size + i}`) };
            itemsMap.set(d.id, d);
            out.push(d);
          }
          return out as never;
        },
        deleteEmbeddedDocuments: async (_t, ids) => {
          for (const id of ids) itemsMap.delete(id);
        },
      };
      const firstApply = await applyArchetypesToLiveActor(druidActor, [caveDruid.archetypeId]);
      expect(firstApply.applied).toBe(true);
      const histAfterApply = actorFlags.archetypeHistory as unknown[];
      expect(histAfterApply.length).toBe(1);

      // Level up Druid 5 -> 6 and run level-sync: Wild Shape stays disabled (preserving preArchetypeDisabled=true) AND history length stays 1!
      (itemsMap.get("cls-drd")!.system as { level: number }).level = 6;
      await syncActorArchetypesOnLevelChange(druidActor);
      expect((actorFlags.archetypeHistory as unknown[]).length).toBe(1);
      expect((itemsMap.get("cf-ws")!.system as { disabled: boolean }).disabled).toBe(true);

      // Single user Undo cleanly removes Cave Druid in ONE click!
      const undoRes = await rollbackLastArchetypeApplication(druidActor);
      expect(undoRes.restored).toBe(true);
      expect(actorFlags.activeArchetypeIds).toEqual([]);
    }
  });

  it("prunes Turn-Start Strip buttons live when updateActor writes turnStartResolved (no async clock race)", () => {
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const fhBtn = {
      dataset: { promptKind: "fast-healing", resolvedKey: "fast-healing" },
      removed: false,
      remove() { this.removed = true; },
    };
    const bleedBtn = {
      dataset: { promptKind: "bleed", resolvedKey: "bleed" },
      removed: false,
      remove() { this.removed = true; },
    };
    let stripRemoved = false;
    const stripEl = {
      dataset: { actorId: "a-fh", combatId: "comb-1", round: "2" },
      addEventListener: vi.fn(),
      querySelectorAll: (sel: string) => {
        if (sel === ".pf1-next-turn-strip__btn") {
          return [fhBtn, bleedBtn].filter((b) => !b.removed);
        }
        return [];
      },
      remove() { stripRemoved = true; },
    };
    let mounted = false;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      body: {
        insertAdjacentHTML: (_pos: string, html: string) => {
          if (html.includes("pf1-next-turn-strip")) mounted = true;
        },
      },
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
    };
    try {
      const actorFlags: Record<string, unknown> = { bleedFormula: "2" };
      const actorObj = {
        id: "a-fh",
        name: "Trollen",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(),
        system: { attributes: { hp: { value: 12, max: 30 } }, traits: { fastHealing: "5" } },
        flags: { "pf1-next": actorFlags },
      };
      const runtime: FoundryRuntimeAdapter = {
        Hooks: {
          on: (name: string, fn: (...args: unknown[]) => unknown) => {
            const arr = hooks.get(name) ?? [];
            arr.push(fn);
            hooks.set(name, arr);
          },
        },
        game: { user: { id: "gm-1", isGM: true }, combat: { id: "comb-1", started: true, round: 2 } },
      } as never;
      registerPF1NextRuntime(runtime);

      // 1. updateCombat mounts strip synchronously before async clock finishes
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn({ id: "comb-1", started: true, round: 2, turn: 0, combatant: { id: "c1", actor: actorObj } }, { round: 2, turn: 0 });
      }
      expect(mounted).toBe(true);
      expect(fhBtn.removed).toBe(false);
      expect(bleedBtn.removed).toBe(false);

      // 2. Async combat clock completes Fast Healing & broadcasts updateActor with turnStartResolved
      actorFlags.turnStartResolved = { combatId: "comb-1", round: 2, kinds: { "fast-healing": true } };
      for (const fn of hooks.get("updateActor") ?? []) {
        fn(actorObj, { flags: { "pf1-next": { turnStartResolved: actorFlags.turnStartResolved } } });
      }
      expect(fhBtn.removed).toBe(true);
      expect(bleedBtn.removed).toBe(false);
      expect(stripRemoved).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });
});

/** Minimal faithful mirror of Foundry v14 `expandObject` + recursive `mergeObject` to verify dotted keys & merges. */
function foundryExpandObject(flat: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) {
    const parts = k.split(".");
    let cur = out;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      if (!cur[seg] || typeof cur[seg] !== "object") cur[seg] = {};
      cur = cur[seg] as Record<string, unknown>;
    }
    cur[parts[parts.length - 1]!] = v;
  }
  return out;
}

function foundryMergeObject(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (k.startsWith("-=")) {
      const realKey = k.slice(2);
      if (v !== null) {
        throw new Error(`deprecated -= deletion syntax requires the value of ${k} to be null`);
      }
      delete out[realKey];
      continue;
    }
    if (v && typeof v === "object" && (v as { __forcedReplacement?: boolean }).__forcedReplacement === true) {
      out[k] = { ...((v as { value: Record<string, unknown> }).value) };
      continue;
    }
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = foundryMergeObject(out[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

describe("Track A Round-3 Sign-Off Hardening — Foundry v14 Fidelity, Privacy, Turn-Start, Finite ER & Combat", () => {
  it("encodes dotted UUID opIds and button keys so Foundry expandObject/mergeObject Apply -> Undo -> Apply never splits or throws", () => {
    const opId = buildCanonicalOpId({
      messageId: "msg-r3",
      semanticAction: "apply-damage",
      attackIndex: 0,
      targetStorageKey: "Actor.abc123",
    });
    expect(opId).toContain("Actor.abc123");

    // 1. Store ledger via Foundry expandObject + mergeObject -> key stays flat numeric (not nested under `Actor`)
    const ledger1 = buildNextAppliedOpsLedger({ ids: {}, prunedBefore: 0 }, opId, 5000);
    const storedKey = encodeFoundryFlagKey(opId);
    expect(storedKey).not.toContain(".");
    expect(ledger1.ids[storedKey]).toBe(5000);

    let actorDoc: Record<string, unknown> = { flags: { "pf1-next": {} } };
    actorDoc = foundryMergeObject(actorDoc, foundryExpandObject({ "flags.pf1-next.appliedOps": ledger1 }));
    const readBack = readActorAppliedOps(actorDoc);
    expect(checkAppliedOpsEligibility(readBack, opId, 5000)).toEqual({ allowed: false, reason: "duplicate-op" });

    // 2. Second op on same actor does NOT double-encode the first key!
    const opId2 = buildCanonicalOpId({
      messageId: "msg-r3",
      semanticAction: "apply-damage",
      attackIndex: 1,
      targetStorageKey: "Scene.s1.Token.t2",
    });
    const ledger2 = buildNextAppliedOpsLedger(readBack, opId2, 5001);
    expect(ledger2.ids[storedKey]).toBe(5000);
    expect(ledger2.ids[encodeFoundryFlagKey(opId2)]).toBe(5001);
    actorDoc = foundryMergeObject(actorDoc, foundryExpandObject({ "flags.pf1-next.appliedOps": ledger2 }));

    // 3. Undo via `-=` fallback (no ForcedReplacement) deletes op1 cleanly with ZERO throw
    const delPatchFallback = buildRemovedAppliedOpsPatch(readActorAppliedOps(actorDoc), [opId]);
    expect(() => foundryMergeObject(actorDoc, foundryExpandObject(delPatchFallback))).not.toThrow();
    const afterUndoFallback = foundryMergeObject(actorDoc, foundryExpandObject(delPatchFallback));
    expect(checkAppliedOpsEligibility(readActorAppliedOps(afterUndoFallback), opId, 5000).allowed).toBe(true);
    expect(checkAppliedOpsEligibility(readActorAppliedOps(afterUndoFallback), opId2, 5001).allowed).toBe(false);

    // 4. Undo via Foundry v14 ForcedReplacement replaces map cleanly with ZERO `-=` keys
    const prevFoundry = (globalThis as Record<string, unknown>).foundry;
    (globalThis as Record<string, unknown>).foundry = {
      data: {
        operators: {
          ForcedReplacement: {
            create: (value: unknown) => ({ __forcedReplacement: true, value }),
          },
        },
      },
    };
    try {
      const delPatchV14 = buildRemovedAppliedOpsPatch(readActorAppliedOps(actorDoc), [opId]);
      expect(Object.keys(delPatchV14)).toEqual(["flags.pf1-next.appliedOps.ids"]);
      const afterUndoV14 = foundryMergeObject(actorDoc, foundryExpandObject(delPatchV14));
      expect(checkAppliedOpsEligibility(readActorAppliedOps(afterUndoV14), opId, 5000).allowed).toBe(true);
      expect(checkAppliedOpsEligibility(readActorAppliedOps(afterUndoV14), opId2, 5001).allowed).toBe(false);

      // Button key with dotted Scene.s1.Token.t2 AND 0.5 ratio is dot-free and deletes cleanly via ForcedReplacement
      const btnKey = buildChatButtonKey({ action: "applyDamageNext", attackIndex: "0", ratio: "0.5", targetUuid: "Scene.s1.Token.t2" });
      expect(btnKey).not.toContain(".");
      const msgPatch = buildFoundryFlagMapReplacePatch("flags.pf1-next.appliedButtons", {}, [btnKey]);
      expect(Object.keys(msgPatch)).toEqual(["flags.pf1-next.appliedButtons"]);
    } finally {
      (globalThis as Record<string, unknown>).foundry = prevFoundry;
    }
  });

  it("keeps Round 2 Stabilize prompt active even when Foundry mergeObject merges Round 1 stabilize token with Round 2 fast-healing, and clock claims BEFORE heal", async () => {
    const callOrder: string[] = [];
    let actorFlags: Record<string, unknown> = {
      fastHealing: 5,
      turnStartResolved: {
        combatId: "comb-m",
        round: 1,
        turnToken: "comb-m:1:c1",
        kinds: { stabilize: "comb-m:1:c1" },
      },
    };
    const dyingActor = {
      id: "a-merge",
      uuid: "Actor.a-merge",
      name: "Dying Hero",
      isOwner: true,
      hasPlayerOwner: true,
      statuses: new Set<string>(["dying"]),
      system: {
        attributes: { hp: { value: -4, max: 30 } },
        abilities: { con: { total: 14, mod: 2 } },
        traits: { fastHealing: "5" },
      },
      flags: { "pf1-next": actorFlags },
      update: vi.fn(async (patch: Record<string, unknown>) => {
        callOrder.push("update-claim");
        const merged = foundryMergeObject(
          { flags: { "pf1-next": actorFlags } },
          foundryExpandObject(patch),
        );
        actorFlags = (merged.flags as Record<string, Record<string, unknown>>)["pf1-next"]!;
        dyingActor.flags["pf1-next"] = actorFlags;
      }),
      applyDamage: vi.fn(async (amt: number) => {
        callOrder.push(`applyDamage:${amt}`);
        dyingActor.system.attributes.hp.value -= amt;
      }),
    };

    // 1. GM clock processes Round 2 -> MUST claim turnStartResolved BEFORE calling applyDamage(-5)
    await processActorCombatTurnStart(dyingActor, {
      combat: { id: "comb-m", round: 2, combatant: { id: "c1" } },
      round: 2,
      activeCombatantId: "c1",
      gameObj: { user: { isActiveGM: true }, time: { worldTime: 12 }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(callOrder[0]).toBe("update-claim");
    expect(callOrder[1]).toBe("applyDamage:-5");

    // 2. Simulate Round 2 actor still at -2 HP with merged Round-1 stabilize token STILL present in `kinds`!
    dyingActor.system.attributes.hp.value = -2;
    const mergedRec = actorFlags.turnStartResolved as { kinds: Record<string, unknown> };
    expect(mergedRec.kinds.stabilize).toBe("comb-m:1:c1");
    expect(mergedRec.kinds["fast-healing"]).toBe("comb-m:2:c1");

    // Mount strip on Round 2 with activeGM present -> fast-healing is omitted (GM clock owns it), Stabilize IS shown!
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const insertedHtml: string[] = [];
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      querySelector: () => null,
      body: { insertAdjacentHTML: (_pos: string, html: string) => insertedHtml.push(html) },
    };
    try {
      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "gm-1", isGM: true, isActiveGM: true },
          users: { activeGM: { id: "gm-1", isSelf: true } },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn({ id: "comb-m", started: true, round: 2, turn: 0, combatant: { id: "c1", actor: dyingActor } }, { round: 2, turn: 0 });
      }
      expect(insertedHtml.length).toBe(1);
      expect(insertedHtml[0]).toContain('data-prompt-kind="stabilize"');
      expect(insertedHtml[0]).not.toContain('data-prompt-kind="fast-healing"');
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("Stabilize calls system.rollAbility with dying penalty, preserves prompt on cancel, and applies stable on >= 10", async () => {
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let clickFn: ((ev: { target?: unknown; preventDefault?: () => void }) => void) | null = null;
    let mounted = false;
    let stripRemoved = false;
    const stabBtn = {
      dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
      disabled: false,
      removed: false,
      remove() { this.removed = true; },
    };
    const stripEl = {
      addEventListener: (ev: string, fn: (e: { target?: unknown; preventDefault?: () => void }) => void) => {
        if (ev === "click") clickFn = fn;
      },
      querySelectorAll: () => (stabBtn.removed ? [] : [stabBtn]),
      remove: () => { stripRemoved = true; },
    };
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
      body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
    };
    try {
      const rollAbilitySpy = vi.fn()
        .mockResolvedValueOnce(null) // 1st click: user cancels dialog!
        .mockResolvedValueOnce({ roll: { total: 12 }, message: {} }); // 2nd click: rolls 12 >= 10!
      const toggleStatusSpy = vi.fn(async () => true);
      const updateSpy = vi.fn(async () => true);
      const dyingPc = {
        id: "a-stab",
        uuid: "Actor.a-stab",
        name: "Kyra",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -4, max: 25 } },
          abilities: { con: { total: 14, mod: 2 } },
          traits: {},
          rollAbility: rollAbilitySpy,
        },
        flags: { "pf1-next": {} },
        toggleStatusEffect: toggleStatusSpy,
        update: updateSpy,
      };

      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: { user: { id: "u-1", isGM: false }, settings: { settings: new Map(), get: () => false } } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn({ id: "c-stab", started: true, round: 1, turn: 0, combatant: { id: "cb-1", actor: dyingPc } }, { round: 1, turn: 0 });
      }
      expect(clickFn).toBeTypeOf("function");

      // Click 1: Cancelled -> button re-enabled, NOT resolved, NOT stable!
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 20));
      expect(rollAbilitySpy).toHaveBeenCalledWith("con", expect.objectContaining({
        parts: ["-4[Dying]"],
        dc: 10,
      }));
      expect(stabBtn.disabled).toBe(false);
      expect(stabBtn.removed).toBe(false);
      expect(toggleStatusSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();

      // Click 2: Succeeds with total 12 -> toggles `stable` active & persists turnStartResolved!
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 20));
      expect(toggleStatusSpy).toHaveBeenCalledWith("stable", { active: true });
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(stabBtn.removed).toBe(true);
      expect(stripRemoved).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("routes single-row hidden strikes privately, preserves Manyshot hitGroup on single-row Apply, and commits fallback hidden receipts", async () => {
    clearGmSnapshotCache();
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const clientStore: Record<string, unknown> = {};
    const warnSpy = vi.fn();
    const infoSpy = vi.fn();
    let allowHiddenAuto = false;

    const hiddenActor: Record<string, unknown> = {
      id: "hid-1",
      uuid: "Actor.hid-1",
      name: "Invisible Stalker",
      isOwner: true,
      system: { attributes: { hp: { value: 40, temp: 0, nonlethal: 0 } } },
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [{ id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 100 }],
            },
          },
        },
      },
      flags: { "pf1-next": { drPoolRemaining: { stoneskin: 100 } } },
      applyDamage: vi.fn(async function (this: Record<string, unknown>, amt: number, opts?: Record<string, unknown>) {
        // Verify ZERO appliedOps written onto hidden actor!
        expect(opts?.appliedOpsUpdate).toBeUndefined();
        const hp = (this.system as { attributes: { hp: { value: number } } }).attributes.hp;
        hp.value -= amt;
        const poolUps = (opts?.defenseBreakdown as { drPoolUpdates?: Array<{ id: string; remainingAfter: number }> } | undefined)?.drPoolUpdates;
        if (poolUps?.[0]) {
          ((this.flags as Record<string, Record<string, Record<string, number>>>)["pf1-next"]!.drPoolRemaining!)[poolUps[0].id] = poolUps[0].remainingAfter;
        }
        return amt > 0;
      }),
    };

    const setFlagSpy = vi.fn(async () => undefined);
    const strikeMsg = {
      id: "msg-hid-row",
      timestamp: 9000,
      flags: {
        "pf1-next": {
          type: "strike-attack",
          authoringGmSessionId: getLocalGmSessionId(),
          targetTokenId: "tok-hid",
          rawDamageInstancesByAttack: {
            "0": [
              { amount: 8, damageType: "piercing", hitGroup: 0 },
              { amount: 8, damageType: "piercing", hitGroup: 1 },
            ],
          },
        },
      },
      setFlag: setFlagSpy,
    };

    const rowBtn: Record<string, unknown> = {
      dataset: { action: "applyDamageNext", targetId: "tok-hid", attackIndex: "0", value: "16", ratio: "1", preMitigated: "false" },
      disabled: false,
      textContent: "Apply",
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      closest: function (sel: string) { return sel.includes("data-action") ? this : null; },
    };

    let clickCb: ((ev: unknown) => void) | null = null;
    const root = {
      dataset: {},
      addEventListener: (_ev: string, fn: (ev: unknown) => void) => { clickCb = fn; },
      querySelector: () => null,
      querySelectorAll: () => [],
    };

    const runtime: FoundryRuntimeAdapter = {
      systemId: "pf1-next",
      Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
      game: {
        user: { id: "gm-1", isGM: true, isActiveGM: true },
        users: { activeGM: { id: "gm-1", isSelf: true } },
        settings: {
          settings: new Map([["pf1-next.gmAttackSnapshots", true], ["pf1-next.allowAutoHiddenTargetMutation", true]]),
          get: (_s: string, k: string) => (k === "gmAttackSnapshots" ? clientStore : k === "allowAutoHiddenTargetMutation" ? allowHiddenAuto : undefined),
          set: async (_s: string, k: string, v: unknown) => {
            if (k === "gmAttackSnapshots") {
              for (const oldK of Object.keys(clientStore)) delete clientStore[oldK];
              Object.assign(clientStore, v);
            }
          },
        },
      } as never,
      canvas: {
        tokens: {
          get: (id: string) => (id === "tok-hid" ? { id: "tok-hid", actor: hiddenActor, document: { id: "tok-hid", hidden: true, disposition: -1 } } : undefined),
          controlled: [],
        },
      } as never,
      ui: { notifications: { warn: warnSpy, info: infoSpy } },
    };

    cacheGmAttackSnapshot("msg-hid-row", {} as never, []);
    registerPF1NextRuntime(runtime);
    for (const fn of hooks.get("renderChatMessageHTML") ?? []) fn(strikeMsg, root);

    // 1. When allowAutoHiddenTargetMutation is false, single-row hidden strike MUST be blocked!
    clickCb!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 20));
    expect(hiddenActor.applyDamage).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Automatic hidden-target mutation is disabled"));

    // 2. When allowed: Manyshot 8 + 8 against Stoneskin DR 10 deals 0 HP, absorbs 16 pool (100 -> 84),
    //    writes ZERO public appliedButtons, and records BOTH hidden op receipt & private appliedButton!
    allowHiddenAuto = true;
    clickCb!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 20));
    expect(hiddenActor.applyDamage).toHaveBeenCalledWith(0, expect.anything());
    expect((hiddenActor.flags as Record<string, Record<string, Record<string, number>>>)["pf1-next"]!.drPoolRemaining!.stoneskin).toBe(84);
    expect(setFlagSpy).not.toHaveBeenCalled();
    expect(Object.keys(readPrivateAppliedButtons("msg-hid-row", runtime)).length).toBeGreaterThan(0);
    expect(Object.values(readHiddenOpReceipts("msg-hid-row", runtime)).some((r) => r.state === "committed")).toBe(true);

    // 3. Fallback `actor.update` path (no `applyDamage`) on a mixed batch commits hidden actor's receipt!
    const fallbackHidden = {
      id: "fb-hid",
      uuid: "Actor.fb-hid",
      name: "Fallback Hidden",
      isOwner: true,
      system: { attributes: { hp: { value: 20, nonlethal: 0 } } },
      update: vi.fn(async () => true),
    };
    await handlePF1NextChatAction(
      {
        action: "applyDamageNext",
        targetId: null,
        targetUuid: null,
        attackIndex: 0,
        value: 5,
        ratio: 1,
        conditionId: null,
        duration: null,
        messageId: "msg-fb-mix",
        cardTimestamp: 9500,
        pinnedActors: [fallbackHidden],
        hiddenActorUuids: new Set(["Actor.fb-hid"]),
        isHiddenOrSecret: false,
      },
      runtime,
    );
    expect(Object.values(readHiddenOpReceipts("msg-fb-mix", runtime)).some((r) => r.state === "committed")).toBe(true);
  });

  it("preserves finite Protection from Energy pools end-to-end and never resurrects vanished pools on Undo", () => {
    const evalDef = evaluateResistanceDR(
      [
        {
          key: "ResistanceDR",
          id: "prot-fire",
          label: "Protection from Energy (Fire)",
          kind: "energy-resistance",
          value: 60,
          energyTypes: ["fire"],
          poolMax: 60,
          stackingMode: "highest-only",
          predicate: [],
          priority: 100,
          ignored: false,
          rulesetScope: "always",
        },
      ],
      { options: new Set(), values: new Map() },
      {},
    );
    expect(evalDef.energyResistance.has("fire")).toBe(false);
    expect(evalDef.energyResistancePools?.length).toBe(1);
    expect(evalDef.energyResistancePools?.[0]).toMatchObject({ id: "prot-fire", energyType: "fire", poolMax: 60 });

    const erActor = {
      id: "a-er",
      uuid: "Actor.a-er",
      pf1eNext: { stage4: { derived: { defenses: evalDef } } },
      flags: { "pf1-next": { erPoolRemaining: { "prot-fire": 60 } } },
    };
    const extracted = extractActorDefenses(erActor);
    expect(extracted.energyResistance[0]).toMatchObject({ id: "prot-fire", energyType: "fire", poolRemaining: 60, poolMax: 60 });

    const liveRes = recomputeLiveDrPoolDamageForActor(erActor, {
      rawHitParts: [
        { label: "Scorching Ray 1", amount: 40, damageType: "fire", hitGroup: 0 },
        { label: "Scorching Ray 2", amount: 30, damageType: "fire", hitGroup: 1 },
      ],
      ratio: 1,
    });
    expect(liveRes.recomputed).toBe(true);
    expect(liveRes.finalHpDamage).toBe(10); // 60 absorbed across both rays, 10 leaks through!
    expect(liveRes.drPoolUpdates).toEqual([
      expect.objectContaining({ kind: "energy-resistance", id: "prot-fire", absorbed: 60, remainingAfter: 0 }),
    ]);

    // Also verify resolveIncomingDamage preserves & threads finite energyResistancePools directly
    const directRes = resolveIncomingDamage(evalDef, [
      { amount: 40, damageType: "fire", hitGroup: 0 },
      { amount: 30, damageType: "fire", hitGroup: 1 },
    ]);
    expect(directRes.totalDamage).toBe(10);
    expect(directRes.drPoolUpdates?.filter((u) => u.kind === "energy-resistance").length).toBe(2);

    // Vanished pool Undo guard (Sol P2-3): removing a pool marks drift AND omits it from exactTarget!
    const vanishedDrift = checkUndoDrift(
      {
        buttonKey: "applyDamageNext:0:1::",
        appliedAt: 1000,
        entries: [
          {
            actorUuid: "Actor.a-er",
            before: { actorUuid: "Actor.a-er", hp: 50, temp: 0, nonlethal: 0, defensePools: { stoneskin: 40 }, erDefensePools: { "prot-fire": 60 } },
            after: { actorUuid: "Actor.a-er", hp: 50, temp: 0, nonlethal: 0, defensePools: { stoneskin: 30 }, erDefensePools: { "prot-fire": 20 } },
          },
        ],
      },
      new Map([
        ["Actor.a-er", { actorUuid: "Actor.a-er", hp: 50, temp: 0, nonlethal: 0 }], // Both pools vanished!
      ]),
    );
    expect(vanishedDrift.hasDrift).toBe(true);
    expect(vanishedDrift.revertPlans[0]!.exactTarget.defensePools).toBeUndefined();
    expect(vanishedDrift.revertPlans[0]!.exactTarget.erDefensePools).toBeUndefined();
  });

  it("requires confirmation and clears stale ammoCommitPending on Apply All before applying", async () => {
    clearGmSnapshotCache();
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const confirmMock = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const applyDamageSpy = vi.fn(async () => true);
    const targetActor = {
      id: "t-ammo",
      uuid: "Actor.t-ammo",
      name: "Goblin",
      isOwner: true,
      system: { attributes: { hp: { value: 20, temp: 0, nonlethal: 0 } } },
      applyDamage: applyDamageSpy,
    };
    const msgFlags: Record<string, unknown> = {
      type: "strike-attack",
      authoringGmSessionId: getLocalGmSessionId(),
      ammoCommitPending: true,
      ammoCommitPendingAt: Date.now() - 35_000,
      rawDamageInstancesByAttack: { "0": [{ amount: 7, damageType: "piercing" }], "1": [{ amount: 6, damageType: "piercing" }] },
    };
    const msgUpdateSpy = vi.fn(async (patch: Record<string, unknown>) => {
      if (patch["flags.pf1-next.ammoCommitPending"] === false) msgFlags.ammoCommitPending = false;
    });
    const msgObj = { id: "msg-stale-all", timestamp: 8000, flags: { "pf1-next": msgFlags }, update: msgUpdateSpy };
    const allBtn: Record<string, unknown> = {
      dataset: { action: "applyAllHitsNext", attackIndices: "0,1", targetId: "tok-a", ratio: "1" },
      disabled: false,
      textContent: "Apply All",
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      closest: function (s: string) { return s.includes("data-action") ? this : null; },
    };
    let clickCb: ((ev: unknown) => void) | null = null;
    const root = {
      dataset: {},
      addEventListener: (_e: string, fn: (ev: unknown) => void) => { clickCb = fn; },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    cacheGmAttackSnapshot("msg-stale-all", {} as never, []);
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
      foundry: { applications: { api: { DialogV2: { confirm: confirmMock } } } } as never,
      game: { user: { id: "gm-1", isGM: true, isActiveGM: true }, users: { activeGM: { id: "gm-1", isSelf: true } } } as never,
      canvas: { tokens: { get: () => ({ id: "tok-a", actor: targetActor, document: { id: "tok-a", hidden: false } }), controlled: [] } } as never,
      ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
    });
    for (const fn of hooks.get("renderChatMessageHTML") ?? []) fn(msgObj, root);

    // 1. Declining confirmation aborts Apply All without mutating HP or clearing flag
    clickCb!({ target: allBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 20));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(msgUpdateSpy).not.toHaveBeenCalled();
    expect(applyDamageSpy).not.toHaveBeenCalled();

    // 2. Accepting confirmation clears durable ammoCommitPending and applies both hits
    clickCb!({ target: allBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 25));
    expect(confirmMock).toHaveBeenCalledTimes(2);
    expect(msgUpdateSpy).toHaveBeenCalledWith({ "flags.pf1-next.ammoCommitPending": false });
    expect(applyDamageSpy).toHaveBeenCalledTimes(2);
  });

  it("places Readied combatant strictly between tied earlier combatant and active trigger, and handles >2-decimal neighbors without crossing", () => {
    const tiedSnap: CombatTrackerSnapshot = {
      started: true,
      round: 2,
      turn: 2,
      combatants: [
        { id: "r", name: "Readier", initiative: 15, turnPark: buildReadyParkFlag({ id: "r", name: "Readier", initiative: 15 }, 1, "Trigger acts") },
        { id: "a", name: "EarlierTied", initiative: 10 },
        { id: "b", name: "ActiveTrigger", initiative: 10 },
      ],
    };
    const plan = computeTriggerReadyPlan(tiedSnap, "r");
    expect(plan).not.toBeNull();
    expect(plan!.tiedNeighborUpdates?.length).toBe(1);
    expect(plan!.tiedNeighborUpdates![0]!.combatantId).toBe("a");
    const aInit = plan!.tiedNeighborUpdates![0]!.newInitiative;
    const rInit = plan!.newInitiative;
    // Strict Foundry sort order: EarlierTied (aInit) > Readier (rInit) > ActiveTrigger (10)!
    expect(aInit).toBeGreaterThan(rInit);
    expect(rInit).toBeGreaterThan(10);
    expect(aInit).toBeLessThan(15);

    // Decimal neighbor (10.004 active, 10.013 higher): must NOT round to 10.014 or 10.02 and cross 10.013!
    const decSnap: CombatTrackerSnapshot = {
      started: true,
      round: 2,
      turn: 2,
      combatants: [
        { id: "r", name: "Readier", initiative: 15, turnPark: buildReadyParkFlag({ id: "r", name: "Readier", initiative: 15 }, 1, "Trigger") },
        { id: "m", name: "Neighbor", initiative: 10.013 },
        { id: "b", name: "Active", initiative: 10.004 },
      ],
    };
    const decPlan = computeTriggerReadyPlan(decSnap, "r");
    expect(decPlan).not.toBeNull();
    expect(decPlan!.newInitiative).toBeGreaterThan(10.004);
    expect(decPlan!.newInitiative).toBeLessThan(10.013);
  });

  it("keeps Archetype A level-synced features intact when rolling back Archetype B after a level-up (Sol P2-8)", async () => {
    const customIndex = createCompiledRuleIndex({
      archetypeRules: {
        schemaVersion: "1.0.0",
        original_book_verified: false,
        totalCount: 2,
        archetypes: [
          {
            archetypeId: "arch-a",
            name: "Arch A",
            baseClass: "Fighter",
            baseClassTag: "fighter",
            sourceBook: "test",
            stackingNotes: "",
            rule: {
              key: "ArchetypeReplace",
              id: "arch-a-rule",
              label: "Arch A",
              baseClassTag: "fighter",
              replaces: [{ featureTag: "bravery" }],
              alters: [],
              adds: [
                { featureTag: "arch_a_l1", level: 1, uuid: "" },
                { featureTag: "arch_a_l2", level: 2, uuid: "" },
              ],
              predicate: [],
              priority: 100,
              ignored: false,
              rulesetScope: "always",
            },
          },
          {
            archetypeId: "arch-b",
            name: "Arch B",
            baseClass: "Fighter",
            baseClassTag: "fighter",
            sourceBook: "test",
            stackingNotes: "",
            rule: {
              key: "ArchetypeReplace",
              id: "arch-b-rule",
              label: "Arch B",
              baseClassTag: "fighter",
              replaces: [{ featureTag: "armor_training" }],
              alters: [],
              adds: [
                { featureTag: "arch_b_l1", level: 1, uuid: "" },
                { featureTag: "arch_b_l2", level: 2, uuid: "" },
              ],
              predicate: [],
              priority: 100,
              ignored: false,
              rulesetScope: "always",
            },
          },
        ],
      },
    });

    const flags: Record<string, unknown> = {};
    let nextId = 1;
    const items: Array<Record<string, unknown>> = [
      { id: "cls-f", name: "Fighter", type: "class", system: { tag: "fighter", level: 1 }, flags: {} },
      { id: "f-brav", name: "Bravery", type: "feat", system: { tag: "bravery", disabled: false }, flags: {} },
      { id: "f-at", name: "Armor Training", type: "feat", system: { tag: "armor_training", disabled: false }, flags: {} },
    ];
    const actor: LiveActorLike = {
      id: "a-ab",
      name: "Stacked Fighter",
      isOwner: true,
      items: items as never,
      flags: { "pf1-next": flags },
      getFlag: (_s, k) => flags[k],
      update: async (patch) => {
        for (const [k, v] of Object.entries(patch)) {
          if (k.startsWith("flags.pf1-next.")) flags[k.slice("flags.pf1-next.".length)] = v;
        }
      },
      createEmbeddedDocuments: async (_t, docs) => {
        const created = docs.map((d) => {
          const rec = { ...d, id: typeof d._id === "string" ? d._id : `gen-${nextId++}` };
          items.push(rec);
          return rec;
        });
        return created as never;
      },
      deleteEmbeddedDocuments: async (_t, ids) => {
        for (const id of ids) {
          const idx = items.findIndex((i) => i.id === id);
          if (idx >= 0) items.splice(idx, 1);
        }
      },
      updateEmbeddedDocuments: async (_t, patches) => {
        for (const p of patches) {
          const it = items.find((i) => i.id === p._id);
          if (!it) continue;
          if ("system.disabled" in p) (it.system as Record<string, unknown>).disabled = p["system.disabled"];
          for (const [k, v] of Object.entries(p)) {
            if (k.startsWith("flags.pf1-next.-=")) {
              delete ((it.flags as Record<string, Record<string, unknown>>)["pf1-next"] ?? {})[k.slice("flags.pf1-next.-=".length)];
            } else if (k.startsWith("flags.pf1-next.")) {
              (it.flags as Record<string, Record<string, unknown>>)["pf1-next"] ??= {};
              (it.flags as Record<string, Record<string, unknown>>)["pf1-next"]![k.slice("flags.pf1-next.".length)] = v;
            }
          }
        }
      },
    };

    // 1. Apply A at level 1, then add compatible B at level 1
    expect((await applyArchetypesToLiveActor(actor, ["arch-a"], { index: customIndex })).applied).toBe(true);
    expect((await applyArchetypesToLiveActor(actor, ["arch-a", "arch-b"], { index: customIndex })).applied).toBe(true);

    // 2. Level up Fighter to level 2 -> sync unlocks BOTH arch_a_l2 AND arch_b_l2!
    (items[0]!.system as Record<string, unknown>).level = 2;
    await syncActorArchetypesOnLevelChange(actor, { index: customIndex });
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_a_l2")).toBe(true);
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_b_l2")).toBe(true);

    // 3. Roll back B -> MUST preserve BOTH arch_a_l1 AND arch_a_l2 while deleting BOTH arch_b_l1 AND arch_b_l2!
    const rb = await rollbackLastArchetypeApplication(actor, undefined, { index: customIndex });
    expect(rb.restored).toBe(true);
    expect(flags.activeArchetypeIds).toEqual(["arch-a"]);
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_a_l1")).toBe(true);
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_a_l2")).toBe(true);
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_b_l1")).toBe(false);
    expect(items.some((i) => (i.system as Record<string, unknown>)?.tag === "arch_b_l2")).toBe(false);
    expect((items.find((i) => i.id === "f-at")!.system as Record<string, unknown>).disabled).toBe(false);
  });

  it("TokenRulerPF ignores completed passedWaypoints history and retains overlay during path search (Sol P2-7)", async () => {
    const prevConfig = (globalThis as Record<string, unknown>).CONFIG;
    const prevPf1 = (globalThis as Record<string, unknown>).pf1;
    const prevGame = (globalThis as Record<string, unknown>).game;

    class BaseRulerStub {
      token: unknown;
      constructor(token: unknown) { this.token = token; }
      clear() {}
      destroy() {}
      refresh(_data: unknown) {}
      _getWaypointLabelContext(_wp: unknown, _state: unknown) { return { cost: { total: "10 ft." } }; }
    }
    const onDragWaypoints = vi.fn(() => ({ modeLabel: "Charge" }));
    const cancelDrag = vi.fn();

    (globalThis as Record<string, unknown>).CONFIG = { Token: { rulerClass: BaseRulerStub } };
    (globalThis as Record<string, unknown>).game = { user: { id: "u-me" } };
    (globalThis as Record<string, unknown>).pf1 = {
      uxNext: {
        tacticalOverlayController: {
          onDragWaypoints,
          cancelDrag,
          getActiveDragMoverId: () => "tok-1",
        },
      },
    };
    try {
      // @ts-expect-error ESM Foundry ruler class without ambient .d.ts
      const { TokenRulerPF } = await import("../../module/canvas/token-ruler.mjs");
      const ruler = new TokenRulerPF({ id: "tok-1", scene: { grid: { size: 100 } } });

      // 1. Active drag via current user's plannedMovement.foundPath calls onDragWaypoints and labels active waypoint
      ruler.refresh({
        plannedMovement: { "u-me": { foundPath: [{ x: 0, y: 0 }, { x: 200, y: 0 }] } },
        pendingWaypoints: [],
        passedWaypoints: [],
      });
      expect(onDragWaypoints).toHaveBeenCalledTimes(1);
      expect(cancelDrag).not.toHaveBeenCalled();
      const activeCtx = ruler._getWaypointLabelContext({ x: 200, y: 0, userId: "u-me", stage: "planned" }, {});
      expect(activeCtx?.pf1NextModeLabel).toBe("Charge");

      // 2. While path search is momentarily running (userPlan exists with empty foundPath), MUST NOT flicker/cancel!
      ruler.refresh({
        plannedMovement: { "u-me": { foundPath: [] } },
        pendingWaypoints: [],
        passedWaypoints: [],
      });
      expect(cancelDrag).not.toHaveBeenCalled();

      // 3. Completed movement with ONLY passedWaypoints cancels drag and _getWaypointLabelContext NEVER restarts it!
      onDragWaypoints.mockClear();
      ruler.refresh({
        plannedMovement: {},
        pendingWaypoints: [],
        passedWaypoints: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
      });
      expect(cancelDrag).toHaveBeenCalledTimes(1);
      const passedCtx = ruler._getWaypointLabelContext(
        { x: 200, y: 0, userId: "u-me", stage: "passed", previous: { x: 0, y: 0 } },
        {},
      );
      expect(onDragWaypoints).not.toHaveBeenCalled();
      expect(passedCtx?.pf1NextModeLabel).toBeUndefined();
    } finally {
      (globalThis as Record<string, unknown>).CONFIG = prevConfig;
      (globalThis as Record<string, unknown>).pf1 = prevPf1;
      (globalThis as Record<string, unknown>).game = prevGame;
    }
  });

  it("ActorPF#rollAbilityTest returns promise and BaseCharacterModel preserves caller parts & flavor (Sol P1-4)", () => {
    const actorSrc = fs.readFileSync(path.resolve(process.cwd(), "module/documents/actor.mjs"), "utf8");
    expect(actorSrc).toContain("return this.system.rollAbility(abilityId, options);");

    const baseCharSrc = fs.readFileSync(
      path.resolve(process.cwd(), "module/models/actor/abstract/base-character-model.mjs"),
      "utf8",
    );
    expect(baseCharSrc).toContain("parts.push(...options.parts.filter");
    expect(baseCharSrc).toContain("flavor: options.flavor ?? _loc(");

    const combatSrc = fs.readFileSync(path.resolve(process.cwd(), "module/documents/combat.mjs"), "utf8");
    expect(combatSrc).toContain('worldTime: { delta }');
    expect(combatSrc).toContain('Hooks?.callAll?.("combatRound"');
    expect(combatSrc).toContain("tiedNeighborUpdates");

    const mixinSrc = fs.readFileSync(path.resolve(process.cwd(), "module/applications/actor/alt-sheet-mixin.mjs"), "utf8");
    expect(mixinSrc).toContain("targetSpell.system.getProfile()");
    expect(mixinSrc).toContain("resolvedBookKey");
  });

  it("Stabilize roll dialog runs outside withActorLock and discards stale roll if resolved while open (Opus R3 P2)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let clickFn: ((ev: unknown) => void) | null = null;
    let mounted = false;
    let stripRemoved = false;
    const stabBtn = {
      dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
      disabled: false,
      removed: false,
      remove: function () { this.removed = true; },
    };
    const stripEl = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === "click") clickFn = fn;
      },
      querySelectorAll: () => (stabBtn.removed ? [] : [stabBtn]),
      remove: () => { stripRemoved = true; },
    };
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
      body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
    };

    try {
      let resolveRollDialog: ((val: unknown) => void) | null = null;
      const rollAbilitySpy = vi.fn(() => new Promise((res) => { resolveRollDialog = res; }));
      const toggleStatusSpy = vi.fn(async () => true);
      const flagsObj: Record<string, unknown> = {};
      const updateSpy = vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          flagsObj.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
      });
      const dyingPc = {
        id: "pc-stab-lock",
        uuid: "Actor.pc-stab-lock",
        name: "Dying Cleric",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -3, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: rollAbilitySpy,
        },
        flags: { "pf1-next": flagsObj },
        toggleStatusEffect: toggleStatusSpy,
        update: updateSpy,
      };

      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: { user: { id: "u-1", isGM: false }, settings: { settings: new Map(), get: () => false } } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn({ id: "c-lock", started: true, round: 2, turn: 0, combatant: { id: "cb-lock", actor: dyingPc } }, { round: 2, turn: 0 });
      }
      expect(clickFn).toBeTypeOf("function");

      // Trigger Stabilize — roll dialog stays OPEN!
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 10));
      expect(rollAbilitySpy).toHaveBeenCalledTimes(1);

      // Concurrent actor write MUST acquire withActorLock IMMEDIATELY while Stabilize dialog is open!
      let lockAcquiredWhileDialogOpen = false;
      await withActorLock(getActorLockKey(dyingPc), async () => {
        lockAcquiredWhileDialogOpen = true;
      });
      expect(lockAcquiredWhileDialogOpen).toBe(true);

      // Now simulate another client resolving stabilize while the dialog was still open
      flagsObj.turnStartResolved = {
        combatId: "c-lock",
        round: 2,
        turnToken: "c-lock:2:cb-lock",
        kinds: { stabilize: "c-lock:2:cb-lock" },
      };
      resolveRollDialog!({ roll: { total: 14 } });
      await new Promise((r) => setTimeout(r, 20));
      expect(toggleStatusSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("fails closed on both Apply All and Single-Row Apply when stale ammoCommitPending clear write rejects (Sol R3 P2-1)", async () => {
    clearGmSnapshotCache();
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const confirmMock = vi.fn().mockResolvedValue(true);
    const applyDamageSpy = vi.fn(async () => true);
    const warnSpy = vi.fn();
    const targetActor = {
      id: "t-ammo-fail",
      uuid: "Actor.t-ammo-fail",
      name: "Orc",
      isOwner: true,
      system: { attributes: { hp: { value: 25, temp: 0, nonlethal: 0 } } },
      applyDamage: applyDamageSpy,
    };
    const msgFlags: Record<string, unknown> = {
      type: "strike-attack",
      authoringGmSessionId: getLocalGmSessionId(),
      ammoCommitPending: true,
      ammoCommitPendingAt: Date.now() - 40_000,
      rawDamageInstancesByAttack: { "0": [{ amount: 9, damageType: "piercing" }] },
    };
    const msgUpdateFail = vi.fn(async () => { throw new Error("DB write denied"); });
    const msgObj = { id: "msg-ammo-fail", timestamp: 8100, flags: { "pf1-next": msgFlags }, update: msgUpdateFail };

    const allBtn: Record<string, unknown> = {
      dataset: { action: "applyAllHitsNext", attackIndices: "0", targetId: "tok-af", ratio: "1" },
      disabled: false,
      textContent: "Apply All",
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      closest: function (s: string) { return s.includes("data-action") ? this : null; },
    };
    const rowBtn: Record<string, unknown> = {
      dataset: { action: "applyDamageNext", attackIndex: "0", targetId: "tok-af", value: "9", ratio: "1" },
      disabled: false,
      textContent: "Apply",
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      closest: function (s: string) { return s.includes("data-action") ? this : null; },
    };

    let clickCb: ((ev: unknown) => void) | null = null;
    const root = {
      dataset: {},
      addEventListener: (_e: string, fn: (ev: unknown) => void) => { clickCb = fn; },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    cacheGmAttackSnapshot("msg-ammo-fail", {} as never, []);
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
      foundry: { applications: { api: { DialogV2: { confirm: confirmMock } } } } as never,
      game: { user: { id: "gm-1", isGM: true, isActiveGM: true }, users: { activeGM: { id: "gm-1", isSelf: true } } } as never,
      canvas: { tokens: { get: () => ({ id: "tok-af", actor: targetActor, document: { id: "tok-af", hidden: false } }), controlled: [] } } as never,
      ui: { notifications: { warn: warnSpy, info: vi.fn() } },
    });
    for (const fn of hooks.get("renderChatMessageHTML") ?? []) fn(msgObj, root);

    // Apply All rejects -> fails closed, does NOT apply damage or clear local flag
    clickCb!({ target: allBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 20));
    expect(msgUpdateFail).toHaveBeenCalledTimes(1);
    expect(applyDamageSpy).not.toHaveBeenCalled();
    expect(msgFlags.ammoCommitPending).toBe(true);

    // Single-Row Apply rejects -> fails closed, does NOT apply damage or clear local flag
    clickCb!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 20));
    expect(msgUpdateFail).toHaveBeenCalledTimes(2);
    expect(applyDamageSpy).not.toHaveBeenCalled();
    expect(msgFlags.ammoCommitPending).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Could not clear pending ammunition flag"));
  });

  it("mounted Undo ignores orphaned drPoolRemaining/erPoolRemaining flags after buff removal and never resurrects them (Sol R3 P2-2)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let undoClickFn: ((ev: { preventDefault?: () => void }) => void) | null = null;
    const undoSlot = { innerHTML: "", appendChild: vi.fn() };
    (globalThis as Record<string, unknown>).document = {
      createElement: () => ({
        type: "button",
        className: "",
        textContent: "",
        disabled: false,
        addEventListener: (_e: string, fn: (ev: { preventDefault?: () => void }) => void) => { undoClickFn = fn; },
        remove: vi.fn(),
      }),
    };

    try {
      const updatePatches: Array<Record<string, unknown>> = [];
      const activeDrDef = {
        dr: [{ id: "Item.buf1.r0", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolMax: 50 }],
        energyResistance: [],
        energyResistancePools: [],
      };
      const actor: Record<string, unknown> = {
        id: "a-stale-pool",
        uuid: "Actor.a-stale-pool",
        name: "Stoneskin Target",
        isOwner: true,
        system: { attributes: { hp: { value: 40, temp: 0, nonlethal: 0 } } },
        pf1eNext: { stage4: { derived: { defenses: activeDrDef } } },
        flags: { "pf1-next": { drPoolRemaining: { [encodeFoundryFlagKey("Item.buf1.r0")]: 50 } } },
        applyDamage: vi.fn(async function (this: Record<string, unknown>, amt: number, opts?: Record<string, unknown>) {
          const hp = (this.system as { attributes: { hp: { value: number } } }).attributes.hp;
          hp.value -= amt;
          const upds = (opts?.defenseBreakdown as { drPoolUpdates?: Array<{ id: string; remainingAfter: number }> } | undefined)?.drPoolUpdates;
          if (upds?.[0]) {
            ((this.flags as Record<string, Record<string, Record<string, number>>>)["pf1-next"]!.drPoolRemaining!)[encodeFoundryFlagKey(upds[0].id)] = upds[0].remainingAfter;
          }
          return true;
        }),
        update: vi.fn(async (patch: Record<string, unknown>) => {
          updatePatches.push(patch);
        }),
      };

      const msgObj = {
        id: "msg-stale-undo",
        timestamp: 9200,
        flags: {
          "pf1-next": {
            type: "strike-attack",
            authoringGmSessionId: getLocalGmSessionId(),
            rawDamageInstancesByAttack: { "0": [{ amount: 15, damageType: "slashing" }] },
          },
        },
        setFlag: vi.fn(async () => undefined),
        update: vi.fn(async () => undefined),
      };
      const rowBtn: Record<string, unknown> = {
        dataset: { action: "applyDamageNext", attackIndex: "0", targetId: "tok-sp", value: "15", ratio: "1" },
        disabled: false,
        textContent: "Apply",
        classList: { add: vi.fn(), remove: vi.fn() },
        querySelector: () => null,
        closest: function (s: string) { return s.includes("data-action") ? this : null; },
      };
      let clickCb: ((ev: unknown) => void) | null = null;
      const root = {
        dataset: {},
        addEventListener: (_e: string, fn: (ev: unknown) => void) => { clickCb = fn; },
        querySelector: (sel: string) => (sel === '[data-undo-slot="0"]' ? undoSlot : null),
        querySelectorAll: () => [],
      };
      const confirmDrift = vi.fn().mockResolvedValue(true);

      cacheGmAttackSnapshot("msg-stale-undo", {} as never, []);
      registerPF1NextRuntime({
        systemId: "pf1-next",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        foundry: { applications: { api: { DialogV2: { confirm: confirmDrift } } } } as never,
        game: { user: { id: "gm-1", isGM: true, isActiveGM: true }, users: { activeGM: { id: "gm-1", isSelf: true } } } as never,
        canvas: { tokens: { get: () => ({ id: "tok-sp", actor, document: { id: "tok-sp", hidden: false } }), controlled: [] } } as never,
        ui: { notifications: { warn: vi.fn(), info: vi.fn() } },
      });
      for (const fn of hooks.get("renderChatMessageHTML") ?? []) fn(msgObj, root);

      // 1. Apply 15 slashing vs Stoneskin DR 10 (pool 50 -> 40, HP 40 -> 35)
      clickCb!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      await new Promise((r) => setTimeout(r, 25));
      expect(undoClickFn).toBeTypeOf("function");

      // 2. Buff expires (removed from derived defenses), leaving behind an ORPHANED drPoolRemaining flag!
      activeDrDef.dr = [];

      // 3. Click Undo -> MUST detect drift (confirmDrift called) AND omit any drPoolRemaining key from patch!
      undoClickFn!({ preventDefault: vi.fn() });
      await new Promise((r) => setTimeout(r, 25));
      expect(confirmDrift).toHaveBeenCalledTimes(1);
      expect(updatePatches.length).toBe(1);
      expect(updatePatches[0]!["system.attributes.hp.value"]).toBe(40);
      expect(Object.keys(updatePatches[0]!).some((k) => k.includes("drPoolRemaining"))).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("combat clock aborts HP mutation if turn-start claim write fails and rolls back claim if applyDamage throws (Sol R3 P2-3)", async () => {
    // Case A: Claim write fails -> applyDamage MUST NOT be called, zero heal events!
    const applyDamageA = vi.fn(async () => true);
    const actorClaimFail = {
      id: "clk-fail-1",
      uuid: "Actor.clk-fail-1",
      name: "Troll A",
      statuses: new Set<string>(),
      system: {
        attributes: { hp: { value: 10, max: 30 } },
        abilities: { con: { total: 16 } },
        traits: { fastHealing: "5" },
      },
      flags: { "pf1-next": {} },
      update: vi.fn(async () => { throw new Error("Claim write failed"); }),
      applyDamage: applyDamageA,
    };
    const resA = await processActorCombatTurnStart(actorClaimFail, {
      combat: { id: "c-clk", round: 1, combatant: { id: "cb-a" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(applyDamageA).not.toHaveBeenCalled();
    expect(resA.events.filter((e) => e.kind === "fast-healing-tick")).toHaveLength(0);

    // Case B: Claim succeeds, then applyDamage throws -> claim MUST be rolled back cleanly!
    const flagsB: Record<string, unknown> = {};
    const updatePatchesB: Array<Record<string, unknown>> = [];
    const actorDamageFail = {
      id: "clk-fail-2",
      uuid: "Actor.clk-fail-2",
      name: "Troll B",
      statuses: new Set<string>(),
      system: {
        attributes: { hp: { value: 10, max: 30 } },
        abilities: { con: { total: 16 } },
        traits: { fastHealing: "5" },
      },
      flags: { "pf1-next": flagsB },
      update: vi.fn(async (patch: Record<string, unknown>) => {
        updatePatchesB.push(patch);
        if ("flags.pf1-next.turnStartResolved" in patch) {
          flagsB.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
      }),
      applyDamage: vi.fn(async () => { throw new Error("HP mutation failed"); }),
    };
    const resB = await processActorCombatTurnStart(actorDamageFail, {
      combat: { id: "c-clk", round: 1, combatant: { id: "cb-b" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(resB.events.filter((e) => e.kind === "fast-healing-tick")).toHaveLength(0);
    expect(updatePatchesB.length).toBe(2); // claim + rollback
    const finalKinds = ((flagsB.turnStartResolved as { kinds?: Record<string, unknown> } | undefined)?.kinds) ?? {};
    expect("fast-healing" in finalKinds).toBe(false);
  });

  it("keeps Delay/Ready tied-neighbor scores strictly monotonic and distinct even in narrow <6-decimal gaps (Sol R3 P2-4)", () => {
    const narrowSnap: CombatTrackerSnapshot = {
      started: true,
      round: 2,
      turn: 1,
      combatants: [
        { id: "d", name: "Delayer", initiative: 25, turnPark: buildDelayParkFlag({ id: "d", name: "Delayer", initiative: 25 }, 1) },
        { id: "a", name: "Active", initiative: 20 },
        { id: "t1", name: "Tied1", initiative: 20 },
        { id: "t2", name: "Tied2", initiative: 20 },
        { id: "t3", name: "Tied3", initiative: 20 },
        { id: "t4", name: "Tied4", initiative: 20 },
        { id: "low", name: "TightLower", initiative: 19.999998 },
      ],
    };
    const plan = computeActFromDelayPlan(narrowSnap, "d", "after");
    expect(plan).not.toBeNull();
    expect(plan!.tiedNeighborUpdates?.length).toBe(4);
    const seq = [
      20,
      plan!.newInitiative,
      ...plan!.tiedNeighborUpdates!.map((u) => u.newInitiative),
      19.999998,
    ];
    for (let i = 0; i < seq.length - 1; i += 1) {
      expect(seq[i]!).toBeGreaterThan(seq[i + 1]!);
    }
    expect(new Set(seq).size).toBe(seq.length);

    // Extreme magnitude fallback (`1e16`, both tied and untied) must produce strictly distinct ordered scores without throwing!
    const hugeSnap: CombatTrackerSnapshot = {
      started: true,
      round: 2,
      turn: 2,
      combatants: [
        { id: "r", name: "Readier", initiative: 1e16 + 100, turnPark: buildReadyParkFlag({ id: "r", name: "Readier", initiative: 1e16 + 100 }, 1, "Trigger") },
        { id: "a", name: "EarlierTied", initiative: 1e16 },
        { id: "t1", name: "Active", initiative: 1e16 },
      ],
    };
    const hugePlan = computeTriggerReadyPlan(hugeSnap, "r");
    expect(hugePlan).not.toBeNull();
    expect(hugePlan!.tiedNeighborUpdates?.length).toBe(1);
    expect(hugePlan!.tiedNeighborUpdates![0]!.newInitiative).toBeGreaterThan(hugePlan!.newInitiative);
    expect(hugePlan!.newInitiative).toBeGreaterThan(1e16);
  });

  it("fails closed when Foundry cancels ammunition override update/setFlag by resolving undefined (Sol R4 P2-1)", async () => {
    clearGmSnapshotCache();
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const confirmMock = vi.fn().mockResolvedValue(true);
    const applyDamageSpy = vi.fn(async () => true);
    const warnSpy = vi.fn();
    const targetActor = {
      id: "t-ammo-cancel",
      uuid: "Actor.t-ammo-cancel",
      name: "Goblin",
      isOwner: true,
      system: { attributes: { hp: { value: 20, temp: 0, nonlethal: 0 } } },
      applyDamage: applyDamageSpy,
    };
    const msgFlags: Record<string, unknown> = {
      type: "strike-attack",
      authoringGmSessionId: getLocalGmSessionId(),
      ammoCommitPending: true,
      ammoCommitPendingAt: Date.now() - 45_000,
      rawDamageInstancesByAttack: { "0": [{ amount: 5, damageType: "piercing" }] },
    };
    // Foundry v14 preUpdate cancellation resolves `undefined` without clearing the persisted flag!
    const msgObjUpdateCancel = {
      id: "msg-ammo-cancel-u",
      timestamp: 8200,
      flags: { "pf1-next": msgFlags },
      update: vi.fn(async () => undefined),
    };
    const msgObjSetFlagCancel = {
      id: "msg-ammo-cancel-f",
      timestamp: 8201,
      flags: { "pf1-next": { ...msgFlags } },
      setFlag: vi.fn(async () => undefined),
    };
    const rowBtn: Record<string, unknown> = {
      dataset: { action: "applyDamageNext", attackIndex: "0", targetId: "tok-ac", value: "5", ratio: "1" },
      disabled: false,
      textContent: "Apply",
      classList: { add: vi.fn(), remove: vi.fn() },
      querySelector: () => null,
      closest: function (s: string) { return s.includes("data-action") ? this : null; },
    };
    const clicks: Array<(ev: unknown) => void> = [];
    const makeRoot = () => ({
      dataset: {},
      addEventListener: (_e: string, fn: (ev: unknown) => void) => { clicks.push(fn); },
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    cacheGmAttackSnapshot("msg-ammo-cancel-u", {} as never, []);
    cacheGmAttackSnapshot("msg-ammo-cancel-f", {} as never, []);
    registerPF1NextRuntime({
      systemId: "pf1-next",
      Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
      foundry: { applications: { api: { DialogV2: { confirm: confirmMock } } } } as never,
      game: { user: { id: "gm-1", isGM: true, isActiveGM: true }, users: { activeGM: { id: "gm-1", isSelf: true } } } as never,
      canvas: { tokens: { get: () => ({ id: "tok-ac", actor: targetActor, document: { id: "tok-ac", hidden: false } }), controlled: [] } } as never,
      ui: { notifications: { warn: warnSpy, info: vi.fn() } },
    });
    for (const fn of hooks.get("renderChatMessageHTML") ?? []) {
      fn(msgObjUpdateCancel, makeRoot());
      fn(msgObjSetFlagCancel, makeRoot());
    }

    clicks[0]!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    clicks[1]!({ target: rowBtn, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await new Promise((r) => setTimeout(r, 25));
    expect(applyDamageSpy).not.toHaveBeenCalled();
    expect(msgFlags.ammoCommitPending).toBe(true);
    expect(msgObjSetFlagCancel.flags["pf1-next"].ammoCommitPending).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("cancelled"));
  });

  it("combat clock fails closed on canceled/missing claim writes and preserves claim if applyDamage throws after mutating HP (Sol R4 P2-2 & P2-3)", async () => {
    // Case 1: Foundry cancels claim write by returning undefined without mutating flags -> MUST NOT call applyDamage!
    const apply1 = vi.fn(async () => true);
    const actorCancelClaim = {
      id: "clk-cancel-1",
      uuid: "Actor.clk-cancel-1",
      name: "Cancel Claim Troll",
      statuses: new Set<string>(),
      system: { attributes: { hp: { value: 10, max: 30 } }, abilities: { con: { total: 16 } }, traits: { fastHealing: "5" } },
      flags: { "pf1-next": {} },
      update: vi.fn(async () => undefined),
      applyDamage: apply1,
    };
    const r1 = await processActorCombatTurnStart(actorCancelClaim, {
      combat: { id: "c-r4", round: 1, combatant: { id: "cb-1" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(apply1).not.toHaveBeenCalled();
    expect(r1.events.filter((e) => e.kind === "fast-healing-tick")).toHaveLength(0);
    expect((actorCancelClaim.flags["pf1-next"] as Record<string, unknown>).turnStartResolved).toBeUndefined();

    // Case 2: Actor has applyDamage but NO update method -> MUST NOT mutate HP without a durable claim!
    const apply2 = vi.fn(async () => true);
    const actorNoUpdate = {
      id: "clk-noupdate-2",
      uuid: "Actor.clk-noupdate-2",
      name: "No Update Troll",
      statuses: new Set<string>(),
      system: { attributes: { hp: { value: 10, max: 30 } }, abilities: { con: { total: 16 } }, traits: { fastHealing: "5" } },
      flags: { "pf1-next": {} },
      applyDamage: apply2,
    };
    const r2 = await processActorCombatTurnStart(actorNoUpdate, {
      combat: { id: "c-r4", round: 1, combatant: { id: "cb-2" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(apply2).not.toHaveBeenCalled();
    expect(r2.events.filter((e) => e.kind === "fast-healing-tick")).toHaveLength(0);

    // Case 3: applyDamage saves HP (10 -> 15) and THEN throws on condition update -> claim MUST stay committed so retry never double-heals (15 stays 15)!
    const flags3: Record<string, unknown> = {};
    const actorMidThrow = {
      id: "clk-midthrow-3",
      uuid: "Actor.clk-midthrow-3",
      name: "Mid-Throw Troll",
      statuses: new Set<string>(),
      system: { attributes: { hp: { value: 10, max: 30 } }, abilities: { con: { total: 16 } }, traits: { fastHealing: "5" } },
      flags: { "pf1-next": flags3 },
      update: vi.fn(async function (this: unknown, patch: Record<string, unknown>) {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          flags3.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
        return this;
      }),
      applyDamage: vi.fn(async function (this: { system: { attributes: { hp: { value: number } } } }, delta: number) {
        this.system.attributes.hp.value -= delta; // HP mutates 10 -> 15 first!
        throw new Error("Condition update failed after HP save");
      }),
    };
    await processActorCombatTurnStart(actorMidThrow, {
      combat: { id: "c-r4", round: 1, combatant: { id: "cb-3" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(actorMidThrow.system.attributes.hp.value).toBe(15);
    expect(actorMidThrow.update).toHaveBeenCalledTimes(1); // Claim KEPT, NOT rolled back!

    // Same-turn retry MUST be a no-op (HP stays 15, NOT 20!)
    await processActorCombatTurnStart(actorMidThrow, {
      combat: { id: "c-r4", round: 1, combatant: { id: "cb-3" } },
      round: 1,
      gameObj: { user: { isActiveGM: true }, settings: { get: () => false } },
      ChatMessageClass: null,
    });
    expect(actorMidThrow.system.attributes.hp.value).toBe(15);
    expect(actorMidThrow.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("discards a stale round-2 Stabilize dialog when combat has advanced to round 3 and preserves round-3 claims (Sol R4 P2-4)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let clickFn: ((ev: unknown) => void) | null = null;
    let mounted = false;
    let stripRemoved = false;
    const stabBtn = {
      dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
      disabled: false,
      removed: false,
      remove: function () { this.removed = true; },
    };
    const stripEl = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => { if (ev === "click") clickFn = fn; },
      querySelectorAll: () => (stabBtn.removed ? [] : [stabBtn]),
      remove: () => { stripRemoved = true; },
    };
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
      body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
    };

    try {
      let resolveRound2Roll: ((val: unknown) => void) | null = null;
      const rollAbilitySpy = vi.fn(() => new Promise((res) => { resolveRound2Roll = res; }));
      const toggleStatusSpy = vi.fn(async () => true);
      const flagsObj: Record<string, unknown> = {};
      const updateSpy = vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          flagsObj.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
        return dyingPc;
      });
      const dyingPc = {
        id: "pc-stale-r2",
        uuid: "Actor.pc-stale-r2",
        name: "Round 2 Dying PC",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -4, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: rollAbilitySpy,
        },
        flags: { "pf1-next": flagsObj },
        toggleStatusEffect: toggleStatusSpy,
        update: updateSpy,
      };
      const liveCombat = {
        id: "c-stale",
        started: true,
        round: 2,
        turn: 0,
        combatant: { id: "cb-pc", actor: dyingPc },
      };

      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: liveCombat,
          combats: { get: (id: string) => (id === "c-stale" ? liveCombat : undefined) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn(liveCombat, { round: 2, turn: 0 });
      }
      expect(clickFn).toBeTypeOf("function");

      // Open Stabilize dialog during Round 2
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 10));
      expect(rollAbilitySpy).toHaveBeenCalledTimes(1);

      // Advance combat to Round 3 and record a Round-3 turnStartResolved claim while Round-2 dialog is still open
      liveCombat.round = 3;
      const round3Claim = {
        combatId: "c-stale",
        round: 3,
        turnToken: "c-stale:3:cb-pc",
        kinds: { bleed: "c-stale:3:cb-pc" },
      };
      flagsObj.turnStartResolved = round3Claim;

      // Now user finishes the stale Round-2 dialog with a passing roll (15 >= 10)
      resolveRound2Roll!({ roll: { total: 15 } });
      await new Promise((r) => setTimeout(r, 20));
      expect(toggleStatusSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();
      expect(flagsObj.turnStartResolved).toEqual(round3Claim);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("keeps turn-start Bleed claim when temp HP absorbs damage before a post-save throw, and rolls back when applyDamage resolves undefined with no HP mutation (Sol R5 P2-1/P2-2)", async () => {
    // 1. Bleed absorbed entirely by temp HP + follow-up setConditions throws -> claim MUST stay so retry does NOT double-apply!
    let bleedFlags: Record<string, unknown> = { bleedAmount: 2 };
    let bleedCalls = 0;
    const tempActor: Record<string, unknown> = {
      id: "a-bleed-temp",
      name: "Temp Shielded Bleeder",
      statuses: new Set(["bleed"]),
      system: {
        attributes: { hp: { value: 20, max: 20, temp: 4, nonlethal: 0 } },
        abilities: { con: { total: 12 } },
        traits: {},
      },
      flags: { "pf1-next": bleedFlags },
      update: vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          bleedFlags = { ...bleedFlags, turnStartResolved: patch["flags.pf1-next.turnStartResolved"] };
          (tempActor.flags as Record<string, unknown>)["pf1-next"] = bleedFlags;
        }
        return tempActor;
      }),
      applyDamage: vi.fn(async (amt: number) => {
        bleedCalls += 1;
        const hp = (tempActor.system as { attributes: { hp: { temp: number } } }).attributes.hp;
        hp.temp = Math.max(0, hp.temp - amt);
        throw new Error("post-save setConditions threw");
      }),
    };
    const bleedCtx = {
      combat: { id: "c-r6-1", round: 2, combatant: { id: "cb-temp" } },
      round: 2,
      activeCombatantId: "cb-temp",
      gameObj: { user: { isActiveGM: true }, time: { worldTime: 12 }, settings: { get: (_s: string, k: string) => k === "autoApplyDamage" } },
      ChatMessageClass: null,
    };
    await processActorCombatTurnStart(tempActor, bleedCtx);
    expect((tempActor.system as { attributes: { hp: { temp: number } } }).attributes.hp.temp).toBe(2);
    expect(bleedCalls).toBe(1);
    // Same-turn retry MUST NOT bleed temp HP a second time (stays at 2, NOT 0)!
    await processActorCombatTurnStart(tempActor, bleedCtx);
    expect((tempActor.system as { attributes: { hp: { temp: number } } }).attributes.hp.temp).toBe(2);
    expect(bleedCalls).toBe(1);

    // 2. Claim saves, then applyDamage resolves undefined without mutating HP (preUpdateActor cancelled)
    //    -> MUST roll back claim, NOT report fast-healing-tick, and allow a same-turn retry!
    let fhFlags: Record<string, unknown> = { fastHealing: 5 };
    let cancelDamageWrite = true;
    const fhActor: Record<string, unknown> = {
      id: "a-fh-cancel",
      name: "Cancelled Fast Healer",
      statuses: new Set<string>(),
      system: {
        attributes: { hp: { value: 10, max: 20, temp: 0, nonlethal: 0 } },
        abilities: { con: { total: 12 } },
        traits: {},
      },
      flags: { "pf1-next": fhFlags },
      update: vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          fhFlags = { ...fhFlags, turnStartResolved: patch["flags.pf1-next.turnStartResolved"] };
          (fhActor.flags as Record<string, unknown>)["pf1-next"] = fhFlags;
        }
        return fhActor;
      }),
      applyDamage: vi.fn(async (amt: number) => {
        if (cancelDamageWrite) return undefined;
        const hp = (fhActor.system as { attributes: { hp: { value: number } } }).attributes.hp;
        hp.value -= amt;
        return fhActor;
      }),
    };
    const fhCtx = {
      combat: { id: "c-r6-2", round: 2, combatant: { id: "cb-fh" } },
      round: 2,
      activeCombatantId: "cb-fh",
      gameObj: { user: { isActiveGM: true }, time: { worldTime: 12 }, settings: { get: () => false } },
      ChatMessageClass: null,
    };
    const res1 = await processActorCombatTurnStart(fhActor, fhCtx);
    expect((fhActor.system as { attributes: { hp: { value: number } } }).attributes.hp.value).toBe(10);
    expect(res1.events.some((e) => e.kind === "fast-healing-tick")).toBe(false);
    // Retry once update is allowed -> heals 10 -> 15 and reports fast-healing-tick!
    cancelDamageWrite = false;
    const res2 = await processActorCombatTurnStart(fhActor, fhCtx);
    expect((fhActor.system as { attributes: { hp: { value: number } } }).attributes.hp.value).toBe(15);
    expect(res2.events.some((e) => e.kind === "fast-healing-tick")).toBe(true);
  });

  it("allows linked combatants sharing an actor to Stabilize in the same round, discards after combat deletion, and never overwrites a newer round claim after awaited status write (Sol R5 P2-3/P2-4)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let clickFn: ((ev: unknown) => void) | null = null;
    let mounted = false;
    let stripRemoved = false;
    const makeBtn = () => ({
      dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
      disabled: false,
      removed: false,
      remove: function () { this.removed = true; },
    });
    let stabBtn = makeBtn();
    const stripEl = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => { if (ev === "click") clickFn = fn; },
      querySelectorAll: () => (stabBtn.removed ? [] : [stabBtn]),
      remove: () => { stripRemoved = true; },
    };
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
      body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
    };

    try {
      // Case A: Linked combatant B in Round 2 succeeds even when earlier combatant A holds a Round-2 claim on the shared actor
      const linkedFlags: Record<string, unknown> = {
        turnStartResolved: {
          combatId: "c-linked",
          round: 2,
          turnToken: "c-linked:2:cb-A",
          kinds: { stabilize: "c-linked:2:cb-A" },
        },
      };
      const linkedToggle = vi.fn(async () => true);
      const linkedUpdate = vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          linkedFlags.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
        return linkedActor;
      });
      const linkedActor = {
        id: "pc-linked",
        uuid: "Actor.pc-linked",
        name: "Linked Actor",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -3, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: vi.fn(async () => ({ roll: { total: 14 } })),
        },
        flags: { "pf1-next": linkedFlags },
        toggleStatusEffect: linkedToggle,
        update: linkedUpdate,
      };
      const combatMap = new Map<string, { id: string; started: boolean; round: number; turn: number; combatant: { id: string; actor: unknown } }>();
      const linkedCombat = { id: "c-linked", started: true, round: 2, turn: 1, combatant: { id: "cb-B", actor: linkedActor } };
      combatMap.set("c-linked", linkedCombat);

      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: linkedCombat,
          combats: { get: (id: string) => combatMap.get(id) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) fn(linkedCombat, { round: 2, turn: 1 });
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 20));
      expect(linkedToggle).toHaveBeenCalledWith("stable", { active: true });
      expect((linkedFlags.turnStartResolved as { turnToken: string }).turnToken).toBe("c-linked:2:cb-B");

      // Case B: Combat deleted from game.combats while dialog is open -> roll discarded (no fallback to stale comb!)
      hooks.clear();
      clickFn = null;
      stabBtn = makeBtn();
      let resolveDeletedRoll: ((v: unknown) => void) | null = null;
      const delToggle = vi.fn(async () => true);
      const delUpdate = vi.fn(async () => delActor);
      const delActor = {
        id: "pc-del",
        uuid: "Actor.pc-del",
        name: "Deleted Combat PC",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -2, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: vi.fn(() => new Promise((res) => { resolveDeletedRoll = res; })),
        },
        flags: { "pf1-next": {} },
        toggleStatusEffect: delToggle,
        update: delUpdate,
      };
      const delCombat = { id: "c-del", started: true, round: 2, turn: 0, combatant: { id: "cb-del", actor: delActor } };
      combatMap.set("c-del", delCombat);
      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: null,
          combats: { get: (id: string) => combatMap.get(id) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) fn(delCombat, { round: 2, turn: 0 });
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 10));
      combatMap.delete("c-del");
      resolveDeletedRoll!({ roll: { total: 16 } });
      await new Promise((r) => setTimeout(r, 20));
      expect(delToggle).not.toHaveBeenCalled();
      expect(delUpdate).not.toHaveBeenCalled();

      // Case C: Combat advances to Round 3 DURING awaited toggleStatusEffect -> stale handler MUST NOT overwrite Round-3 claim!
      hooks.clear();
      clickFn = null;
      stabBtn = makeBtn();
      const midFlags: Record<string, unknown> = {};
      const midUpdate = vi.fn(async (patch: Record<string, unknown>) => {
        if ("flags.pf1-next.turnStartResolved" in patch) {
          midFlags.turnStartResolved = patch["flags.pf1-next.turnStartResolved"];
        }
        return midActor;
      });
      const r3Claim = { combatId: "c-mid", round: 3, turnToken: "c-mid:3:cb-mid", kinds: { bleed: "c-mid:3:cb-mid" } };
      const midCombat = { id: "c-mid", started: true, round: 2, turn: 0, combatant: { id: "cb-mid", actor: null as unknown } };
      const midActor = {
        id: "pc-mid",
        uuid: "Actor.pc-mid",
        name: "Mid-Await PC",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -2, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: vi.fn(async () => ({ roll: { total: 15 } })),
        },
        flags: { "pf1-next": midFlags },
        toggleStatusEffect: vi.fn(async () => {
          // Simulate combat advancing to Round 3 & saving Round 3's claim while status toggle awaits!
          midCombat.round = 3;
          midFlags.turnStartResolved = r3Claim;
          return true;
        }),
        update: midUpdate,
      };
      midCombat.combatant.actor = midActor;
      combatMap.set("c-mid", midCombat);
      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: midCombat,
          combats: { get: (id: string) => combatMap.get(id) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) fn(midCombat, { round: 2, turn: 0 });
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 25));
      expect(midUpdate).not.toHaveBeenCalled();
      expect(midFlags.turnStartResolved).toEqual(r3Claim);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("preserves strict neighbor order for 1-ULP adjacent Ready/Delay initiatives at 20 and 1e16 (Sol R5 precision boundary)", () => {
    const cases: Array<{ active: number; higher: number }> = [
      { active: 20, higher: 20.000000000000004 },
      { active: 1e16, higher: 1e16 + 2 },
    ];
    for (const { active, higher } of cases) {
      const snap: CombatTrackerSnapshot = {
        round: 1,
        turn: 1,
        started: true,
        combatants: [
          { id: "c-high", name: "Higher", initiative: higher },
          { id: "c-act", name: "Active", initiative: active },
          { id: "c-rdy", name: "Readier", initiative: 10, turnPark: { kind: "ready", round: 1, triggerText: "spell" } },
        ],
      };
      const plan = computeTriggerReadyPlan(snap, "c-rdy");
      expect(plan).not.toBeNull();
      const bumpedHigh = plan!.tiedNeighborUpdates?.find((u) => u.combatantId === "c-high")?.newInitiative ?? higher;
      expect(plan!.newInitiative).toBeGreaterThan(active);
      expect(plan!.newInitiative).toBeLessThan(bumpedHigh);
      expect(bumpedHigh).toBeGreaterThan(plan!.newInitiative);
    }

    // Symmetric 1-ULP Delay ("after") boundary
    const delaySnap: CombatTrackerSnapshot = {
      round: 1,
      turn: 0,
      started: true,
      combatants: [
        { id: "c-act", name: "Active", initiative: 20 },
        { id: "c-low", name: "Lower", initiative: 19.999999999999996 },
        { id: "c-dly", name: "Delayer", initiative: 25, turnPark: { kind: "delay", round: 1 } },
      ],
    };
    const dPlan = computeActFromDelayPlan(delaySnap, "c-dly", "after");
    expect(dPlan).not.toBeNull();
    const bumpedLow = dPlan!.tiedNeighborUpdates?.find((u) => u.combatantId === "c-low")?.newInitiative ?? 19.999999999999996;
    expect(dPlan!.newInitiative).toBeLessThan(20);
    expect(dPlan!.newInitiative).toBeGreaterThan(bumpedLow);
  });

  it("does not overwrite a newer round turnStartResolved claim in memory when Stabilize claim update is cancelled (Sol R6 P2-2)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    let clickFn: ((ev: unknown) => void) | null = null;
    let mounted = false;
    let stripRemoved = false;
    const stabBtn = {
      dataset: { promptId: "stabilize", promptKind: "stabilize", resolvedKey: "stabilize" },
      disabled: false,
      removed: false,
      remove: function () { this.removed = true; },
    };
    const stripEl = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => { if (ev === "click") clickFn = fn; },
      querySelectorAll: () => (stabBtn.removed ? [] : [stabBtn]),
      remove: () => { stripRemoved = true; },
    };
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
      body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
    };

    try {
      const flagsObj: Record<string, unknown> = {};
      const r3BleedClaim = {
        combatId: "c-cancel-stab",
        round: 3,
        turnToken: "c-cancel-stab:3:cb-pc",
        kinds: { bleed: "c-cancel-stab:3:cb-pc" },
      };
      const liveCombat = {
        id: "c-cancel-stab",
        started: true,
        round: 2,
        turn: 0,
        combatant: { id: "cb-pc", actor: null as unknown },
      };
      const actor = {
        id: "pc-cancel-stab",
        uuid: "Actor.pc-cancel-stab",
        name: "Cancelled Claim PC",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(["dying"]),
        system: {
          attributes: { hp: { value: -2, max: 20 } },
          abilities: { con: { total: 12, mod: 1 } },
          traits: {},
          rollAbility: vi.fn(async () => ({ roll: { total: 14 } })),
        },
        flags: { "pf1-next": flagsObj },
        toggleStatusEffect: vi.fn(async () => true),
        update: vi.fn(async () => {
          // Simulate combat advancing to Round 3 & recording Round-3 Bleed while this Round-2 update is cancelled!
          liveCombat.round = 3;
          flagsObj.turnStartResolved = r3BleedClaim;
          return undefined;
        }),
      };
      liveCombat.combatant.actor = actor;

      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: liveCombat,
          combats: { get: (id: string) => (id === "c-cancel-stab" ? liveCombat : undefined) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      for (const fn of hooks.get("updateCombat") ?? []) fn(liveCombat, { round: 2, turn: 0 });
      clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? stabBtn : null) } });
      await new Promise((r) => setTimeout(r, 25));

      // Round-3 Bleed claim MUST remain completely intact in memory!
      expect(flagsObj.turnStartResolved).toEqual(r3BleedClaim);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("blocks stale non-Stabilize turn-start prompts (Fast Healing & Bleed) when combat advances during the claim write (Sol R7 P2-5 / R8 P3)", async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    for (const promptCase of ["fast-healing", "bleed"] as const) {
      const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
      let clickFn: ((ev: unknown) => void) | null = null;
      let mounted = false;
      let stripRemoved = false;
      const actionBtn = {
        dataset: { promptId: promptCase, promptKind: promptCase, resolvedKey: promptCase },
        disabled: false,
        removed: false,
        remove: function () { this.removed = true; },
      };
      const stripEl = {
        addEventListener: (ev: string, fn: (e: unknown) => void) => { if (ev === "click") clickFn = fn; },
        querySelectorAll: () => (actionBtn.removed ? [] : [actionBtn]),
        remove: () => { stripRemoved = true; },
      };
      (globalThis as Record<string, unknown>).document = {
        querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" && mounted && !stripRemoved ? stripEl : null),
        body: { insertAdjacentHTML: vi.fn(() => { mounted = true; stripRemoved = false; }) },
      };

      try {
        const flagsObj: Record<string, unknown> = promptCase === "bleed" ? { bleedFormula: "1d6" } : {};
        const applyDamageSpy = vi.fn(async () => true);
        const liveCombat = {
          id: `c-stale-${promptCase}`,
          started: true,
          round: 2,
          turn: 0,
          combatant: { id: `cb-${promptCase}`, actor: null as unknown },
        };
        const actor = {
          id: `pc-stale-${promptCase}`,
          uuid: `Actor.pc-stale-${promptCase}`,
          name: `Stale ${promptCase} PC`,
          isOwner: true,
          hasPlayerOwner: true,
          statuses: new Set<string>(promptCase === "bleed" ? ["bleed"] : []),
          system: {
            attributes: { hp: { value: 10, max: 20 } },
            abilities: { con: { total: 12, mod: 1 } },
            traits: promptCase === "fast-healing" ? { fastHealing: "5" } : {},
          },
          flags: { "pf1-next": flagsObj },
          applyDamage: applyDamageSpy,
          update: vi.fn(async () => {
            // Combat advances to Round 3 (with NO Round-3 claim yet) while the Round-2 claim awaits!
            liveCombat.round = 3;
            return actor;
          }),
        };
        liveCombat.combatant.actor = actor;

        class StubRoll {
          total = 4;
          async evaluate() { return this; }
        }

        registerPF1NextRuntime({
          systemId: "pf1",
          Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
          Roll: StubRoll as never,
          game: {
            user: { id: "u-1", isGM: false },
            combat: liveCombat,
            combats: { get: (id: string) => (id === liveCombat.id ? liveCombat : undefined) },
            settings: { settings: new Map(), get: () => false },
          } as never,
          ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
        });
        for (const fn of hooks.get("updateCombat") ?? []) fn(liveCombat, { round: 2, turn: 0 });
        expect(clickFn).not.toBeNull();
        clickFn!({ preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".pf1-next-turn-strip__btn" ? actionBtn : null) } });
        await new Promise((r) => setTimeout(r, 25));

        // Stale Round-2 Fast Healing AND Bleed MUST NOT call applyDamage after combat moved to Round 3!
        expect(applyDamageSpy).not.toHaveBeenCalled();
        expect(actionBtn.removed).toBe(true);
      } finally {
        (globalThis as Record<string, unknown>).document = prevDoc;
      }
    }
  });

  it("refreshes the Turn-Start Action Strip on delayActNow even when same-index update carries no turn diff (Sol R8 P2-1)", () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const hooks = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const insertedHtml: string[] = [];
    const oldStripRemove = vi.fn();
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => (sel === ".pf1-next-turn-strip" ? { remove: oldStripRemove, addEventListener: vi.fn() } : null),
      body: { insertAdjacentHTML: vi.fn((_pos: string, html: string) => { insertedHtml.push(html); }) },
    };

    try {
      const delayedActor = {
        id: "pc-delay-strip",
        uuid: "Actor.pc-delay-strip",
        name: "Delayed Striker",
        isOwner: true,
        hasPlayerOwner: true,
        statuses: new Set<string>(),
        system: {
          attributes: { hp: { value: 12, max: 20 } },
          abilities: { con: { total: 14, mod: 2 } },
          traits: { fastHealing: "5" },
        },
        flags: { "pf1-next": {} },
      };
      const liveCombat = {
        id: "c-delay-strip",
        started: true,
        round: 1,
        turn: 1,
        combatant: { id: "cb-delay", actor: delayedActor },
      };
      registerPF1NextRuntime({
        systemId: "pf1",
        Hooks: { on: (n, f) => { hooks.set(n, [...(hooks.get(n) ?? []), f]); } },
        game: {
          user: { id: "u-1", isGM: false },
          combat: liveCombat,
          combats: { get: (id: string) => (id === liveCombat.id ? liveCombat : undefined) },
          settings: { settings: new Map(), get: () => false },
        } as never,
        ui: { notifications: { info: vi.fn(), warn: vi.fn() } },
      });
      // Same-index update with empty changed `{ _id }` but `pf1.delayActNow: true` MUST tear down old strip and mount new actor's strip!
      for (const fn of hooks.get("updateCombat") ?? []) {
        fn(liveCombat, { _id: liveCombat.id }, { pf1: { delayActNow: true, delayPlacement: "after" } });
      }
      expect(oldStripRemove).toHaveBeenCalledTimes(1);
      expect(insertedHtml.length).toBe(1);
      expect(insertedHtml[0]).toContain("Delayed Striker");
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });
});
