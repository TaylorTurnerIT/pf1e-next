import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  evaluateCover,
  evaluateFlanking,
  findBestOneStepFlankSquare,
  type TacticalToken,
} from "../../module/ux-next/canvas/tactical-overlays";
import {
  adaptFoundryWallsToSegments,
  SceneWallCache,
} from "../../module/ux-next/canvas/scene-wall-adapter";
import { buildDragMovementPlan } from "../../module/ux-next/canvas/drag-movement-planner";
import { buildTokenHudQuickStrip } from "../../module/ux-next/canvas/token-hud-context";
import {
  createTacticalOverlayController,
  type CanvasTokenLike,
  type PixiContainerLike,
  type PixiFactoryLike,
  type PixiGraphicsLike,
  type PixiTextLike,
  type TacticalOverlayRuntimeLike,
} from "../../module/ux-next/canvas/tactical-overlay-controller";

function makeToken(overrides: Partial<TacticalToken> & { id: string; x: number; y: number }): TacticalToken {
  return {
    size: "med",
    disposition: "friendly",
    team: "friendly",
    ...overrides,
  };
}

function createMockPixiFactory() {
  const counts = { containers: 0, graphics: 0, texts: 0, destroyed: 0, cleared: 0 };
  const factory: PixiFactoryLike = {
    createContainer(): PixiContainerLike {
      counts.containers += 1;
      const children: unknown[] = [];
      return {
        visible: true,
        children,
        addChild(...items: unknown[]) {
          children.push(...items);
        },
        removeChild(item: unknown) {
          const idx = children.indexOf(item);
          if (idx >= 0) children.splice(idx, 1);
        },
        destroy() {
          counts.destroyed += 1;
          children.length = 0;
        },
      };
    },
    createGraphics(): PixiGraphicsLike {
      counts.graphics += 1;
      return {
        clear() {
          counts.cleared += 1;
        },
        lineStyle() {},
        beginFill() {},
        endFill() {},
        drawRect() {},
        drawRoundedRect() {},
        moveTo() {},
        lineTo() {},
      };
    },
    createText(text: string): PixiTextLike {
      counts.texts += 1;
      return {
        text,
        visible: false,
        x: 0,
        y: 0,
        anchor: { set() {} },
      };
    },
  };
  return { factory, counts };
}

function makeCanvasToken(opts: {
  id: string;
  name: string;
  gx: number;
  gy: number;
  disposition: number;
  hidden?: boolean;
  cmd?: number;
  onSetFlag?: (scope: string, key: string, value: unknown) => void;
}): CanvasTokenLike {
  return {
    id: opts.id,
    name: opts.name,
    x: opts.gx * 100,
    y: opts.gy * 100,
    visible: !opts.hidden,
    document: {
      id: opts.id,
      name: opts.name,
      x: opts.gx * 100,
      y: opts.gy * 100,
      width: 1,
      height: 1,
      hidden: opts.hidden ?? false,
      disposition: opts.disposition,
      async setFlag(scope: string, key: string, value: unknown) {
        opts.onSetFlag?.(scope, key, value);
      },
    },
    actor: {
      id: `actor-${opts.id}`,
      name: opts.name,
      statuses: new Set(),
      system: {
        traits: { size: "med" },
        attributes: {
          speed: { land: { total: 30 } },
          cmd: { total: opts.cmd ?? 18 },
        },
        abilities: { dex: { mod: 2 } },
      },
    },
  };
}

describe("Anticipatory UX Phase 1 — Palette, Geometry & Wall Adapter", () => {
  it("keeps tactical-overlays.ts strictly free of amber/gold hex codes and badge tones", () => {
    const src = readFileSync(
      resolve(process.cwd(), "module/ux-next/canvas/tactical-overlays.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/0xf59e0b/i);
    expect(src).not.toMatch(/0xeab308/i);
    expect(src).not.toMatch(/"gold"\s*\|\s*"amber"/);

    const attacker = makeToken({ id: "pc", x: 1, y: 2 });
    const ally = makeToken({ id: "ally", x: 3, y: 2 });
    const foe = makeToken({ id: "foe", x: 2, y: 2, disposition: "hostile", team: "hostile" });
    const flank = evaluateFlanking(attacker, foe, [ally]);
    expect(flank.isFlanking).toBe(true);
    expect(flank.badge?.tone).toBe("steel");

    const cover = evaluateCover(
      makeToken({ id: "pc", x: 0, y: 2 }),
      makeToken({ id: "foe", x: 4, y: 2, disposition: "hostile", team: "hostile" }),
      { attackKind: "ranged", creatures: [makeToken({ id: "blocker", x: 2, y: 2 })] },
    );
    expect(cover.effectiveCoverLevel).toBe("soft");
    expect(cover.badge?.tone).toBe("slate");
  });

  it("enforces privacyMode in evaluateFlanking without leaking hidden flanking immunities to players", () => {
    const attacker = makeToken({ id: "pc", x: 1, y: 2 });
    const ally = makeToken({ id: "ally", x: 3, y: 2 });
    const elemental = makeToken({
      id: "elem",
      x: 2,
      y: 2,
      disposition: "hostile",
      team: "hostile",
      cannotBeFlanked: true,
      allAroundVision: true,
    });

    const gmRes = evaluateFlanking(attacker, elemental, [ally], { privacyMode: "gm" });
    expect(gmRes.isFlanking).toBe(false);
    expect(gmRes.targetCannotBeFlanked).toBe(true);

    const playerRes = evaluateFlanking(attacker, elemental, [ally], { privacyMode: "player" });
    expect(playerRes.isFlanking).toBe(true);
    expect(playerRes.targetCannotBeFlanked).toBe(false);
  });

  it("finds at most one reachable 5-ft step flanking square and respects walls & blockers", () => {
    const target = makeToken({ id: "foe", x: 2, y: 2, disposition: "hostile", team: "hostile" });
    const ally = makeToken({ id: "ally", x: 3, y: 2 });
    // Attacker at (1, 1) is diagonal (not opposite (3,2)); stepping to (1,2) flanks!
    const attacker = makeToken({ id: "pc", x: 1, y: 1 });
    const cand = findBestOneStepFlankSquare(attacker, target, [ally]);
    expect(cand).not.toBeNull();
    expect(cand?.square).toEqual({ x: 1, y: 2 });
    expect(cand?.bonus).toBe(2);

    // Already flanking returns null
    const already = findBestOneStepFlankSquare({ ...attacker, x: 1, y: 2 }, target, [ally]);
    expect(already).toBeNull();

    // Solid wall between (1,1) and (1,2) blocks that step
    const blocked = findBestOneStepFlankSquare(attacker, target, [ally], {
      walls: [{ x1: 0, y1: 2, x2: 2, y2: 2, blocksLineOfEffect: true }],
    });
    expect(blocked).toBeNull();
  });

  it("adapts Foundry walls to grid WallSegments and caches per scene/level", () => {
    const walls = [
      { id: "w1", c: [200, 0, 200, 300], move: 20, door: 0, ds: 0 },
      { id: "open-door", c: [300, 0, 300, 100], move: 20, door: 1, ds: 1 },
      { id: "ethereal", c: [400, 0, 400, 100], move: 0, door: 0, ds: 0 },
      { id: "low-wall", c: [500, 0, 500, 200], move: 20, sight: 0, door: 0, ds: 0, flags: { "pf1-next": { isLowWall: true } } },
      { id: "other-level", c: [600, 0, 600, 200], move: 20, levels: new Set(["level-2"]) },
    ];
    const segs = adaptFoundryWallsToSegments(walls, { gridSizePx: 100, levelId: "level-1" });
    expect(segs.map((s) => s.id)).toEqual(["w1", "low-wall"]);
    expect(segs[0]?.blocksLineOfEffect).toBe(true);
    expect(segs[1]?.blocksLineOfEffect).toBe(false);

    const cache = new SceneWallCache();
    const first = cache.getSegments("scene-1", walls, { gridSizePx: 100, levelId: "level-1" });
    const second = cache.getSegments("scene-1", [], { gridSizePx: 100, levelId: "level-1" });
    expect(second).toBe(first);
    cache.invalidate();
    const third = cache.getSegments("scene-1", [], { gridSizePx: 100, levelId: "level-1" });
    expect(third).toEqual([]);
  });
});

describe("Anticipatory UX Phase 1 — Drag Movement Planner & WotR AoO Visuals", () => {
  const mover = makeToken({ id: "pc", x: 1, y: 2, disposition: "friendly", team: "friendly" });
  const foe1 = {
    ...makeToken({ id: "orc-1", name: "Orc 1", x: 2, y: 1, disposition: "hostile", team: "hostile", cmd: 16 }),
    rawDisposition: -1,
  };
  const foe2 = {
    ...makeToken({ id: "orc-2", name: "Orc 2", x: 3, y: 1, disposition: "hostile", team: "hostile", cmd: 18 }),
    rawDisposition: -1,
  };
  const hiddenFoe = {
    ...makeToken({ id: "spy", name: "Hidden Assassin", x: 2, y: 3, disposition: "hostile", team: "hostile", cmd: 24 }),
    hidden: true,
    rawDisposition: -1,
  };
  const secretFoe = {
    ...makeToken({ id: "mimic", name: "Chest", x: 3, y: 3, disposition: "hostile", team: "hostile", cmd: 22 }),
    rawDisposition: -2,
  };

  it("classifies 5-ft Step, Move, Withdraw, Acrobatics Half/Full, and Charge cleanly", () => {
    const step = buildDragMovementPlan({
      mover,
      path: [{ x: 1, y: 2 }, { x: 2, y: 2 }],
      enemies: [foe1],
    });
    expect(step.mode).toBe("five-foot-step");
    expect(step.provokingEnemyCount).toBe(0);

    const movePlan = buildDragMovementPlan({
      mover,
      path: [{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }],
      enemies: [foe1, foe2, hiddenFoe, secretFoe],
      privacyMode: "player",
    });
    expect(movePlan.mode).toBe("move");
    // Hidden & SECRET enemies must NEVER appear in threat perimeters or provoking vectors
    expect(movePlan.threatPerimeters.map((p) => p.enemyId).sort()).toEqual(["orc-1", "orc-2"]);
    expect(movePlan.provokingVectors.every((v) => v.enemyId !== "spy" && v.enemyId !== "mimic")).toBe(true);

    const withdrawPlan = buildDragMovementPlan({
      mover: { ...mover, x: 2, y: 2 },
      path: [{ x: 2, y: 2 }, { x: 2, y: 3 }, { x: 2, y: 4 }],
      enemies: [foe1],
      withdrawActive: true,
    });
    expect(withdrawPlan.mode).toBe("withdraw");
    expect(withdrawPlan.provokingEnemyCount).toBe(0);

    const chargePlan = buildDragMovementPlan({
      mover: { ...mover, x: 0, y: 2 },
      path: [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
      enemies: [{ ...foe1, x: 3, y: 2 }],
    });
    expect(chargePlan.mode).toBe("charge");
    expect(chargePlan.chargeEligible).toBe(true);
    expect(chargePlan.chargeTargetId).toBe("orc-1");
  });

  it("computes exact PF1e CRB p. 87 Acrobatics DCs and redacts NPC CMDs in player privacy mode", () => {
    // Path passes through orc-1's occupied square (2,1) -> CMD + 5 = 21, then threatens orc-2 -> CMD 18 + 2 (2nd foe) = 20
    const path = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 2 }, { x: 4, y: 2 }];
    const gmFull = buildDragMovementPlan({
      mover: { ...mover, x: 1, y: 1 },
      path,
      enemies: [foe1, foe2],
      acrobaticsState: "full",
      privacyMode: "gm",
    });
    expect(gmFull.mode).toBe("acrobatics-full");
    expect(gmFull.acrobaticsRollRequired).toBe(true);
    expect(gmFull.acrobaticsChecks.length).toBe(2);
    // First foe through space at full speed: 16 + 5 + 0 + 10 = 31
    expect(gmFull.acrobaticsChecks[0]?.authoritativeDc).toBe(31);
    expect(gmFull.acrobaticsChecks[0]?.dc).toBe(31);
    // Second foe threatened at full speed: 18 + 0 + 2 + 10 = 30
    expect(gmFull.acrobaticsChecks[1]?.authoritativeDc).toBe(30);
    expect(gmFull.acrobaticsChecks[1]?.dc).toBe(30);

    const playerFull = buildDragMovementPlan({
      mover: { ...mover, x: 1, y: 1 },
      path,
      enemies: [foe1, foe2],
      acrobaticsState: "full",
      privacyMode: "player",
    });
    expect(playerFull.acrobaticsChecks.every((c) => c.dc === null)).toBe(true);
    expect(playerFull.acrobaticsChecks.every((c) => c.authoritativeDc === undefined)).toBe(true);
    expect(JSON.stringify(playerFull)).not.toContain("31");
    expect(JSON.stringify(playerFull)).not.toContain("30");
  });
});

describe("Anticipatory UX Phase 1 — TacticalOverlayController Lifecycle & Pooling", () => {
  it("pools 1 container + 1 graphics + 8 text pills, honors 150ms dwell, dirty-checks, hotkeys, Charge arm, and tears down cleanly", async () => {
    const { factory, counts } = createMockPixiFactory();
    const hooks = new Map<string, Array<(...args: unknown[]) => void>>();
    const scheduled: Array<{ id: number; fn: () => void; ms: number; cleared: boolean }> = [];
    let nextTimer = 1;
    const setFlags: Array<{ scope: string; key: string; value: unknown }> = [];

    const pcTok = makeCanvasToken({
      id: "pc-1",
      name: "Valeros",
      gx: 0,
      gy: 2,
      disposition: 1,
      onSetFlag: (scope, key, value) => setFlags.push({ scope, key, value }),
    });
    const foeTok = makeCanvasToken({ id: "orc-1", name: "Orc", gx: 3, gy: 2, disposition: -1, cmd: 17 });
    const allyTok = makeCanvasToken({ id: "ally-1", name: "Seoni", gx: 4, gy: 2, disposition: 1 });
    const iface = factory.createContainer();
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();

    const runtime: TacticalOverlayRuntimeLike = {
      Hooks: {
        on(event, fn) {
          const list = hooks.get(event) ?? [];
          list.push(fn);
          hooks.set(event, list);
          return list.length;
        },
      },
      game: {
        user: { isGM: false },
        combat: { started: true, round: 2, turn: 1 },
        settings: {
          get(_scope, key) {
            return key === "tacticalOverlaysEnabled" ? true : false;
          },
          settings: { has: () => true },
        },
      },
      canvas: {
        ready: true,
        scene: { id: "scene-1", grid: { size: 100, distance: 5 }, walls: [] },
        interface: iface,
        tokens: { placeables: [pcTok, foeTok, allyTok], controlled: [pcTok] },
      },
      window: {
        addEventListener(type, fn) {
          const list = winListeners.get(type) ?? [];
          list.push(fn as (ev: unknown) => void);
          winListeners.set(type, list);
        },
        removeEventListener() {},
      },
    };

    const ctrl = createTacticalOverlayController(runtime, {
      hoverDwellMs: 150,
      pixiFactory: factory,
      setTimeoutFn: (fn, ms) => {
        const entry = { id: nextTimer++, fn, ms, cleared: false };
        scheduled.push(entry);
        return entry.id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeoutFn: (handle) => {
        const entry = scheduled.find((e) => e.id === (handle as unknown as number));
        if (entry) entry.cleared = true;
      },
    });

    ctrl.registerHooks();
    expect(ctrl.isMounted).toBe(true);
    expect(ctrl.textPoolSize).toBe(8);
    expect(counts.graphics).toBe(1);
    expect(counts.texts).toBe(8);

    // Hover dwell: must NOT draw before 150 ms
    ctrl.onHoverToken(foeTok, true);
    expect(ctrl.drawCount).toBe(0);
    expect(scheduled[0]?.ms).toBe(150);
    scheduled[0]!.fn();
    expect(ctrl.drawCount).toBe(1);

    // Dirty check: identical hover frame does not redraw or allocate PIXI nodes
    ctrl.renderHoverNow(foeTok);
    expect(ctrl.drawCount).toBe(1);
    expect(counts.graphics).toBe(1);
    expect(counts.texts).toBe(8);

    // Drag Charge lane + W/A hotkeys (ignored inside editable input)
    const chargePlan = ctrl.onDragWaypoints(pcTok, [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }]);
    expect(chargePlan?.mode).toBe("charge");
    expect(ctrl.handleKeyDown({ key: "w", altKey: false, repeat: false, target: { tagName: "INPUT" } as unknown as EventTarget })).toBe(false);
    expect(ctrl.handleKeyDown({ key: "w", altKey: false, repeat: false, target: null })).toBe(true);
    expect(ctrl.withdrawActive).toBe(true);
    expect(ctrl.lastDragPlan?.mode).toBe("withdraw");
    expect(ctrl.handleKeyDown({ key: "a", altKey: false, repeat: false, target: null })).toBe(true);
    expect(ctrl.acrobaticsState).toBe("half");
    expect(ctrl.withdrawActive).toBe(false);
    // Cycle back to off -> restores charge mode, then commit arms Charge flag
    ctrl.handleKeyDown({ key: "a", altKey: false, repeat: false, target: null });
    ctrl.handleKeyDown({ key: "a", altKey: false, repeat: false, target: null });
    expect(ctrl.lastDragPlan?.mode).toBe("charge");
    const committed = await ctrl.commitDragAndClear();
    expect(committed.armedCharge).toEqual({ targetId: "orc-1", armedAtRound: 2, armedAtTurn: 1 });
    expect(setFlags).toHaveLength(1);

    // Zero additional PIXI allocations across the entire hover + drag + hotkey sequence
    expect(counts.graphics).toBe(1);
    expect(counts.texts).toBe(8);

    // canvasTearDown destroys container cleanly
    for (const fn of hooks.get("canvasTearDown") ?? []) fn();
    expect(ctrl.isMounted).toBe(false);
    expect(counts.destroyed).toBeGreaterThanOrEqual(1);
  });
});

describe("Anticipatory UX Phase 1 — Context-Aware Token HUD Quick Strip", () => {
  it("surfaces Stand Up first when owned token is prone, orders in-reach strikes first, and overflows past 5", () => {
    const strip = buildTokenHudQuickStrip({
      hudToken: { id: "pc", name: "Valeros", isOwner: true, isHostile: false, isFriendly: true, isProne: true },
      currentTargetDistanceFt: 5,
      hudStrikes: [
        { id: "glaive", name: "Glaive", isMelee: true, minReachFt: 10, maxReachFt: 10 },
        { id: "sword", name: "Longsword", isMelee: true, minReachFt: 0, maxReachFt: 5 },
        { id: "dagger", name: "Dagger", isMelee: true, minReachFt: 0, maxReachFt: 5 },
        { id: "bow", name: "Longbow", isMelee: false, rangeIncrementFt: 100 },
        { id: "spikes", name: "Armor Spikes", isMelee: true, minReachFt: 0, maxReachFt: 5 },
        { id: "sling", name: "Sling", isMelee: false, rangeIncrementFt: 50 },
      ],
      maxVisible: 5,
    });
    expect(strip.context).toBe("owned");
    expect(strip.visibleChips[0]?.action).toBe("hudStandUp");
    expect(strip.visibleChips[0]?.label).toBe("Stand Up");
    expect(strip.visibleChips).toHaveLength(5);
    expect(strip.hasOverflow).toBe(true);
    expect(strip.overflowChips.map((c) => c.itemId)).toContain("glaive");
  });

  it("offers Target + PC in-reach strikes for hostile tokens and confirm-first heal chips for allies", () => {
    const hostileStrip = buildTokenHudQuickStrip({
      hudToken: {
        id: "orc",
        name: "Orc",
        isOwner: false,
        isHostile: true,
        isFriendly: false,
        isProne: false,
        distanceToControlledFt: 5,
      },
      controlledActorId: "pc-actor",
      controlledStrikes: [
        { id: "sword", name: "Longsword", isMelee: true, minReachFt: 0, maxReachFt: 5 },
        { id: "glaive", name: "Glaive", isMelee: true, minReachFt: 10, maxReachFt: 10 },
        { id: "clw", name: "Cure Light Wounds", isMelee: true, isHealing: true, uses: 2, maxUses: 2, isCharged: true },
      ],
    });
    expect(hostileStrip.context).toBe("hostile");
    expect(hostileStrip.visibleChips.map((c) => c.action)).toEqual(["hudTarget", "hudQuickStrike"]);
    expect(hostileStrip.visibleChips[1]?.itemId).toBe("sword");

    const allyStrip = buildTokenHudQuickStrip({
      hudToken: {
        id: "ally",
        name: "Seoni",
        isOwner: false,
        isHostile: false,
        isFriendly: true,
        isProne: false,
        distanceToControlledFt: 5,
      },
      controlledActorId: "pc-actor",
      controlledStrikes: [
        { id: "sword", name: "Longsword", isMelee: true },
        { id: "clw", name: "Cure Light Wounds", isMelee: true, isHealing: true, uses: 2, maxUses: 2, isCharged: true },
        { id: "spent", name: "Cure Moderate Wounds", isMelee: true, isHealing: true, uses: 0, maxUses: 1, isCharged: true },
      ],
    });
    expect(allyStrip.context).toBe("ally");
    expect(allyStrip.visibleChips.map((c) => c.itemId)).toEqual(["clw"]);
    expect(allyStrip.visibleChips[0]?.action).toBe("hudHeal");
    expect(allyStrip.visibleChips[0]?.usesLabel).toBe("2/2");
  });
});
