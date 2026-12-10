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
  buildChatButtonKey,
  buildRemovedAppliedOpsLedger,
  buildRemovedAppliedOpsPatch,
  markChatButtonApplied,
  pruneUnauthorizedChatButtons,
  recomputeLiveDrPoolDamageForActor,
  unmarkChatButtonApplied,
  type FoundryRuntimeAdapter,
} from "../../module/ux-next/public-privacy-serializer";
import { registerPF1NextRuntime } from "../../module/ux-next/foundry-bindings";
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
