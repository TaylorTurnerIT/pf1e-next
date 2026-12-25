import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  computeSpreadReachableCells,
  evaluateReplayGeometryContainsToken,
  testSingleShape2D,
  type ReplayRegionGeometry,
  type ReplaySceneLike,
} from "../../module/combat-next/aoe-geometry";
import {
  computeReachRing,
  evaluateCover,
  evaluateFlanking,
  previewMovementAoOs,
  type TacticalToken,
  type WallSegment,
} from "../../module/ux-next/canvas/tactical-overlays";
import { buildDragMovementPlan } from "../../module/ux-next/canvas/drag-movement-planner";
import { adaptFoundryWallsToSegments } from "../../module/ux-next/canvas/scene-wall-adapter";
import {
  adaptCanvasTokenToTactical,
  createTacticalOverlayController,
  type CanvasTokenLike,
  type PixiContainerLike,
  type PixiFactoryLike,
  type PixiGraphicsLike,
  type PixiTextLike,
  type TacticalOverlayRuntimeLike,
} from "../../module/ux-next/canvas/tactical-overlay-controller";
import { renderHoverTokenOverlay } from "../../module/ux-next/canvas/foundry-overlay-layer.mjs";

function makeToken(overrides: Partial<TacticalToken> & { id: string }): TacticalToken {
  return {
    x: 0,
    y: 0,
    size: "med",
    team: "party",
    disposition: "friendly",
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<TacticalToken> & { id: string }): TacticalToken {
  return makeToken({
    team: "monsters",
    disposition: "hostile",
    cmd: 18,
    ...overrides,
  });
}

function makeSimplePixiFactory() {
  const factory: PixiFactoryLike = {
    createContainer(): PixiContainerLike {
      const children: unknown[] = [];
      return {
        visible: false,
        children,
        addChild(...items: unknown[]) {
          children.push(...items);
        },
        removeChild(item: unknown) {
          const idx = children.indexOf(item);
          if (idx >= 0) children.splice(idx, 1);
        },
        destroy() {
          children.length = 0;
        },
      };
    },
    createGraphics(): PixiGraphicsLike {
      return {
        clear() {},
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
      return { text, visible: false, x: 0, y: 0, anchor: { set() {} } };
    },
  };
  return factory;
}

/* -------------------------------------------------------------------------- */
/*  1. Grid-Intersection Wall Endpoints (#34.A1)                              */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #1 Grid-Intersection Wall Endpoints (aoe-geometry.ts)", () => {
  it("allows doorway-centered Fireball spreads to seed all open cells around a wall endpoint while still blocking direct wall crossing", () => {
    // Hallway wall runs vertically from doorway endpoint (0,0) south to (0,300).
    const scene: ReplaySceneLike = {
      id: "scene-doorway",
      grid: { size: 100, distance: 5 },
      walls: [{ c: [0, 0, 0, 300], move: 20, door: 0, ds: 0 }],
    };
    const fireball: ReplayRegionGeometry = {
      type: "circle",
      x: 0,
      y: 0,
      originPx: { x: 0, y: 0 },
      radius: 400,
      distanceFt: 20,
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
      isSpread: true,
    };

    // Tokens in all 4 cells touching doorway (0,0) are hit (not zeroed out!)
    const cells = [
      { id: "nw", center: { x: -50, y: -50 } },
      { id: "ne", center: { x: 50, y: -50 } },
      { id: "sw", center: { x: -50, y: 50 } },
      { id: "se", center: { x: 50, y: 50 } },
    ];
    for (const tok of cells) {
      expect(evaluateReplayGeometryContainsToken(fireball, tok, {}, { originScene: scene })).toBe(true);
    }

    // Direct spread computation with exact wall segment tester still blocks crossing into a sealed room
    const sealedRoomWalls = [
      [100, 0, 200, 0],
      [200, 0, 200, 100],
      [200, 100, 100, 100],
      [100, 100, 100, 0],
    ] as const;
    const hitSealed = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      sealedRoomWalls.some(([x1, y1, x2, y2]) => {
        const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
          (qx - px) * (ry - py) - (qy - py) * (rx - px);
        const o1 = orient(a.x, a.y, b.x, b.y, x1, y1);
        const o2 = orient(a.x, a.y, b.x, b.y, x2, y2);
        const o3 = orient(x1, y1, x2, y2, a.x, a.y);
        const o4 = orient(x1, y1, x2, y2, b.x, b.y);
        return ((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6))
          && ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6));
      });
    const spread = computeSpreadReachableCells({
      originPx: { x: 0, y: 0 },
      radiusFt: 20,
      gridSizePx: 100,
      testWallCollision: hitSealed,
    });
    expect(spread.has("0,0")).toBe(true);
    expect(spread.has("1,0")).toBe(false);
  });

  it("allows Burning Hands and Lightning Bolt originating on a room wall corner to hit open-room targets while blocking targets behind interior walls", () => {
    // North wall (0,0)->(500,0), plus an interior divider wall (200,0)->(200,300)
    const scene: ReplaySceneLike = {
      id: "scene-room",
      grid: { size: 100, distance: 5 },
      walls: [
        { c: [0, 0, 500, 0], move: 20, door: 0, ds: 0 },
        { c: [200, 0, 200, 300], move: 20, door: 0, ds: 0 },
      ],
    };

    const burningHands: ReplayRegionGeometry = {
      type: "cone",
      x: 100,
      y: 0,
      radius: 300,
      angle: 90,
      rotation: 90, // South into open room
      distanceFt: 15,
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
    };
    // Open-room target at cell (1,0) center (150,50) has clear LoE
    expect(
      evaluateReplayGeometryContainsToken(burningHands, { id: "t-open", center: { x: 150, y: 50 } }, {}, { originScene: scene }),
    ).toBe(true);
    // Target behind divider wall at cell (2,1) center (250,150) is blocked (also outside 15-ft cone)
    expect(
      evaluateReplayGeometryContainsToken(burningHands, { id: "t-behind", center: { x: 250, y: 150 } }, {}, { originScene: scene }),
    ).toBe(false);

    const lightningBolt: ReplayRegionGeometry = {
      type: "line",
      x: 100,
      y: 0,
      originPx: { x: 100, y: 0 },
      length: 600,
      width: 100,
      rotation: 0, // East along row gy=0
      distanceFt: 30,
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
    };
    // Open-room target in cell (1,0) center (150,50) is hit!
    expect(
      evaluateReplayGeometryContainsToken(lightningBolt, { id: "t-l1", center: { x: 150, y: 50 } }, {}, { originScene: scene }),
    ).toBe(true);
    // Target behind divider wall (200,0)->(200,300) at cell (2,0) center (250,50) is BLOCKED by LoE!
    expect(
      evaluateReplayGeometryContainsToken(lightningBolt, { id: "t-l2", center: { x: 250, y: 50 } }, {}, { originScene: scene }),
    ).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  2. PF1e 5-10-5 Grid-Intersection AoEs, Single-Row Lines & 3D Cones        */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #2 PF1e 5-10-5 Grid-Intersection Templates, Cardinal 5-ft Lines & 3D Cone Half-Angle", () => {
  it("matches exact PF1e CRB p. 214 5-10-5 burst cell counts (15-ft = 24, 20-ft = 44) and excludes Euclidean-only far corners", () => {
    const burst15 = { type: "circle", x: 0, y: 0, radius: 300 };
    const burst20 = { type: "circle", x: 0, y: 0, radius: 400 };

    // Counterexamples from #34.A2:
    // (2,1) center (250,150) has Euclidean 291.5 <= 300, but 5-10-5 far corner (3,2) = 20 ft > 15 ft!
    expect(testSingleShape2D(burst15, { x: 250, y: 150 }, 20, 100, 5)).toBe(false);
    // (3,1) center (350,150) has Euclidean 380.8 <= 400, but 5-10-5 far corner (4,2) = 25 ft > 20 ft!
    expect(testSingleShape2D(burst20, { x: 350, y: 150 }, 20, 100, 5)).toBe(false);
    // Positive boundary: (2,2) far corner (3,3) = 20 ft <= 20 ft -> IN 20-ft burst, OUT of 15-ft burst!
    expect(testSingleShape2D(burst20, { x: 250, y: 250 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(burst15, { x: 250, y: 250 }, 20, 100, 5)).toBe(false);

    let count15 = 0;
    let count20 = 0;
    for (let gx = -5; gx <= 4; gx += 1) {
      for (let gy = -5; gy <= 4; gy += 1) {
        const pt = { x: (gx + 0.5) * 100, y: (gy + 0.5) * 100 };
        if (testSingleShape2D(burst15, pt, 20, 100, 5)) count15 += 1;
        if (testSingleShape2D(burst20, pt, 20, 100, 5)) count20 += 1;
      }
    }
    expect(count15).toBe(24);
    expect(count20).toBe(44);

    // Non-grid-based (gridBased: false) preserves Euclidean check
    expect(testSingleShape2D({ ...burst15, gridBased: false }, { x: 250, y: 150 }, 20, 100, 5)).toBe(true);
  });

  it("applies 5-10-5 far-corner metric to cones, rings, and Large-base emanations", () => {
    const cone15East = { type: "cone", x: 0, y: 0, radius: 300, angle: 90, rotation: 0 };
    expect(testSingleShape2D(cone15East, { x: 250, y: 50 }, 20, 100, 5)).toBe(true); // (2,0) = 15 ft
    expect(testSingleShape2D(cone15East, { x: 150, y: 150 }, 20, 100, 5)).toBe(true); // (1,1) = 15 ft
    expect(testSingleShape2D(cone15East, { x: 250, y: 150 }, 20, 100, 5)).toBe(false); // (2,1) = 20 ft > 15 ft!

    const ring5to15 = { type: "ring", x: 0, y: 0, innerRadius: 100, radius: 300 };
    expect(testSingleShape2D(ring5to15, { x: 50, y: 50 }, 20, 100, 5)).toBe(false); // 5 ft inner hole
    expect(testSingleShape2D(ring5to15, { x: 150, y: 50 }, 20, 100, 5)).toBe(true); // 10 ft ring
    expect(testSingleShape2D(ring5to15, { x: 250, y: 150 }, 20, 100, 5)).toBe(false); // 20 ft > 15 ft

    // Large (2x2) caster at [200..400] x [200..400] with 10-ft emanation
    const largeEmanation = {
      type: "emanation",
      x: 300,
      y: 300,
      radius: 200,
      base: { x: 200, y: 200, width: 200, height: 200 },
    };
    expect(testSingleShape2D(largeEmanation, { x: 550, y: 250 }, 20, 100, 5)).toBe(true); // 10 ft East
    expect(testSingleShape2D(largeEmanation, { x: 550, y: 550 }, 20, 100, 5)).toBe(false); // 2 diagonals = 15 ft > 10 ft
  });

  it("keeps cardinal 5-ft Lines strictly 1 square wide (never 10 ft wide) and uses 5-10-5 supercover on diagonal lines", () => {
    const eastLine = { type: "line", x: 0, y: 100, length: 400, width: 100, rotation: 0 };
    // Strictly row gy=1 (y=150), NEVER row gy=0 (y=50)!
    expect(testSingleShape2D(eastLine, { x: 50, y: 150 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(eastLine, { x: 350, y: 150 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(eastLine, { x: 50, y: 50 }, 20, 100, 5)).toBe(false);
    expect(testSingleShape2D(eastLine, { x: 350, y: 50 }, 20, 100, 5)).toBe(false);
    expect(testSingleShape2D(eastLine, { x: 450, y: 150 }, 20, 100, 5)).toBe(false); // past 20 ft

    const southLine = { type: "line", x: 100, y: 0, length: 300, width: 100, rotation: 90 };
    expect(testSingleShape2D(southLine, { x: 150, y: 50 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(southLine, { x: 50, y: 50 }, 20, 100, 5)).toBe(false);

    // 45-degree SE 15-ft diagonal line from (0,0): hits (0,0) [5 ft] and (1,1) [15 ft], skips (1,0)/(0,1) and (2,2) [20 ft]
    const diagLine = { type: "line", x: 0, y: 0, length: 300, width: 100, rotation: 45 };
    expect(testSingleShape2D(diagLine, { x: 50, y: 50 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(diagLine, { x: 150, y: 150 }, 20, 100, 5)).toBe(true);
    expect(testSingleShape2D(diagLine, { x: 150, y: 50 }, 20, 100, 5)).toBe(false);
    expect(testSingleShape2D(diagLine, { x: 250, y: 250 }, 20, 100, 5)).toBe(false);
  });

  it("enforces 3D cone vertical half-angle instead of spherical 3D check", () => {
    const cone30: ReplayRegionGeometry = {
      type: "cone",
      x: 0,
      y: 0,
      radius: 600,
      angle: 90,
      rotation: 0,
      distanceFt: 30,
      pxPerFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
      originElevationFt: 0,
    };

    // Counterexample from #34.A8: dx=100, dy=0, dz=250 (12.5 ft up -> 68.2° > 45° half-angle) -> EXCLUDED!
    expect(
      evaluateReplayGeometryContainsToken(
        cone30,
        { id: "fly-high", center: { x: 100, y: 0 }, document: { elevation: 12.5 } },
        {},
      ),
    ).toBe(false);

    // Positive inside vertical half-angle: dx=200, dy=0, dz=100 (5 ft up -> 26.6° <= 45°) -> INCLUDED!
    expect(
      evaluateReplayGeometryContainsToken(
        cone30,
        { id: "fly-mid", center: { x: 200, y: 0 }, document: { elevation: 5 } },
        {},
      ),
    ).toBe(true);

    // Positive exact 45-degree boundary: dx=200, dy=0, dz=200 (10 ft up -> 45.0°) -> INCLUDED!
    expect(
      evaluateReplayGeometryContainsToken(
        cone30,
        { id: "fly-edge", center: { x: 200, y: 0 }, document: { elevation: 10 } },
        {},
      ),
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Soft Cover +4, Adjacent Melee 16-Corner Cover, Partial/Improved Cover  */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #3 Soft Cover +4 AC, Adjacent Melee 16-Corner Cover & Partial/Improved Cover", () => {
  it("defaults Soft Cover to +4 AC / +0 Ref (CRB p. 195) while still honoring explicit override", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 1 });
    const ally = makeToken({ id: "ally", x: 1, y: 1 });
    const target = makeEnemy({ id: "goblin", x: 2, y: 1 });

    const soft = evaluateCover(archer, target, { attackKind: "ranged", creatures: [archer, ally, target] });
    expect(soft.effectiveCoverLevel).toBe("soft");
    expect(soft.acBonus).toBe(4);
    expect(soft.reflexSaveBonus).toBe(0);
    expect(soft.badge?.text).toBe("+4 Soft Cover");

    const custom = evaluateCover(archer, target, {
      attackKind: "ranged",
      creatures: [archer, ally, target],
      softCoverAcBonus: 2,
    });
    expect(custom.acBonus).toBe(2);
  });

  it("evaluates ALL 16 corner-to-corner lines for adjacent melee so doorway corners grant +4 Cover and block AoOs", () => {
    // Counterexample from #34.A3: attacker (0,0) vs diagonal adjacent target (1,1) past doorway wall (1,0)-(1,1)
    const doorwayWall: WallSegment[] = [{ id: "jamb", x1: 1, y1: 0, x2: 1, y2: 1 }];
    const attacker = makeToken({ id: "fighter", x: 0, y: 0 });
    const target = makeEnemy({ id: "orc", x: 1, y: 1 });

    const meleeCover = evaluateCover(attacker, target, { attackKind: "melee", walls: doorwayWall });
    expect(meleeCover.rays).toHaveLength(16);
    expect(meleeCover.rawCoverLevel).toBe("cover");
    expect(meleeCover.effectiveCoverLevel).toBe("cover");
    expect(meleeCover.acBonus).toBe(4);
    expect(meleeCover.reflexSaveBonus).toBe(2);

    // Movement AoO around that doorway corner MUST be blocked!
    const aoo = previewMovementAoOs(
      target,
      [{ x: 1, y: 1 }, { x: 2, y: 1 }],
      [makeEnemy({ id: "guard", team: "party", disposition: "friendly", x: 0, y: 0 })],
      { walls: doorwayWall },
    );
    expect(aoo.provokesAny).toBe(false);

    // Positive boundary: orthogonal adjacent melee (0,0)->(1,0) next to south wall (1,1)-(1,3) has NO cover!
    const openAdj = evaluateCover(
      attacker,
      makeEnemy({ id: "orc-open", x: 1, y: 0 }),
      { attackKind: "melee", walls: [{ id: "south-jamb", x1: 1, y1: 1, x2: 1, y2: 3 }] },
    );
    expect(openAdj.effectiveCoverLevel).toBe("none");
    expect(openAdj.acBonus).toBe(0);
  });

  it("supports Partial Cover (+2 AC / +1 Ref) and Improved Cover (+8 AC / +4 Ref) with Improved Precise Shot bypass", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 1 });
    const target = makeEnemy({ id: "goblin", x: 3, y: 1 });

    const partial = evaluateCover(archer, target, {
      attackKind: "ranged",
      walls: [{ id: "crate", x1: 2, y1: 0, x2: 2, y2: 3, isPartialCover: true }],
    });
    expect(partial.effectiveCoverLevel).toBe("partial");
    expect(partial.acBonus).toBe(2);
    expect(partial.reflexSaveBonus).toBe(1);
    expect(partial.canAttack).toBe(true);
    expect(partial.badge?.text).toBe("+2 Partial Cover");

    const improved = evaluateCover(archer, target, {
      attackKind: "ranged",
      walls: [{ id: "arrow-slit", x1: 2, y1: 0, x2: 2, y2: 3, isImprovedCover: true }],
    });
    expect(improved.effectiveCoverLevel).toBe("improved");
    expect(improved.acBonus).toBe(8);
    expect(improved.reflexSaveBonus).toBe(4);
    expect(improved.canAttack).toBe(true);
    expect(improved.badge?.text).toBe("+8 Improved Cover");

    // Improved Precise Shot ignores Improved Cover (+8) and Partial Cover (+2) on ranged attacks
    const ips = evaluateCover({ ...archer, hasImprovedPreciseShot: true }, target, {
      attackKind: "ranged",
      walls: [{ id: "arrow-slit", x1: 2, y1: 0, x2: 2, y2: 3, isImprovedCover: true }],
    });
    expect(ips.rawCoverLevel).toBe("improved");
    expect(ips.effectiveCoverLevel).toBe("none");
    expect(ips.acBonus).toBe(0);
    expect(ips.ignoredByImprovedPreciseShot).toBe(true);
  });

  it("infers melee vs ranged attackKind on TacticalOverlayController hover instead of hardcoding ranged", () => {
    const factory = makeSimplePixiFactory();
    const iface = factory.createContainer();
    const pcTok: CanvasTokenLike = {
      id: "pc",
      name: "Fighter",
      x: 0,
      y: 0,
      document: { id: "pc", x: 0, y: 0, width: 1, height: 1, disposition: 1 },
      actor: {
        id: "act-pc",
        name: "Fighter",
        system: { traits: { size: "med" } },
        items: [{ id: "w1", name: "Longsword", type: "weapon", system: { equipped: true, weaponSubtype: "1h" } }],
      },
    };
    const orcTok: CanvasTokenLike = {
      id: "orc",
      name: "Orc",
      x: 100,
      y: 100,
      document: { id: "orc", x: 100, y: 100, width: 1, height: 1, disposition: -1 },
      actor: { id: "act-orc", name: "Orc", system: { traits: { size: "med" } } },
    };
    const runtime: TacticalOverlayRuntimeLike = {
      game: {
        user: { isGM: true },
        settings: { get: () => true, settings: { has: () => true } },
      },
      canvas: {
        ready: true,
        scene: {
          id: "sc-door",
          grid: { size: 100, distance: 5 },
          walls: [{ id: "jamb", c: [100, 0, 100, 100], move: 20, door: 0, ds: 0 }],
        },
        interface: iface,
        tokens: { placeables: [pcTok, orcTok], controlled: [pcTok] },
      },
    };
    const ctrl = createTacticalOverlayController(runtime, { hoverDwellMs: 0, pixiFactory: factory });
    ctrl.mount();
    ctrl.renderHoverNow(orcTok);
    // Adjacent melee past doorway wall (1,0)-(1,1) MUST display "+4 Cover" (ranged best-corner would have missed it!)
    expect(ctrl.activeLabelTexts).toContain("+4 Cover");
    ctrl.teardown();
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Hover Consolidation, Canonical Adapter & Tiny + Long Arm (#34.A4/5/9)  */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #4 Hover Consolidation, Canonical TacticalToken Adapter & Tiny Reach", () => {
  it("eliminates duplicate registerCanvasOverlayLayer call in module/pf1.mjs", () => {
    const pf1Src = readFileSync(resolve(process.cwd(), "module/pf1.mjs"), "utf8");
    expect(pf1Src).not.toContain("pf1eNextOverlayLayer.registerCanvasOverlayLayer(");
  });

  it("extracts stature, per-weapon reach profiles, reach dead zones, ranged-only/Snap Shot, flanking immunities, Pack Flanking, Gang Up, flat-footed, and filters disabled/non-feature items", () => {
    // 1. Large Long horse -> 5-ft reach (not 10-ft tall!)
    const horse = adaptCanvasTokenToTactical({
      id: "horse",
      x: 0,
      y: 0,
      document: { id: "horse", width: 2, height: 2, disposition: 1 },
      actor: { system: { traits: { size: "lg", stature: "long" } } },
    }, 100);
    expect(horse.stature).toBe("long");
    expect(computeReachRing(horse).maxReachFt).toBe(5);

    // 2. Longbow archer (ranged-only) -> 0 threatened squares without Snap Shot
    const archer = adaptCanvasTokenToTactical({
      id: "archer",
      x: 0,
      y: 0,
      document: { id: "archer", width: 1, height: 1, disposition: 1 },
      actor: {
        system: { traits: { size: "med" } },
        items: [
          { id: "bow", name: "Longbow", type: "weapon", system: { equipped: true, weaponSubtype: "ranged" } },
          // Disabled feat & non-feature scroll MUST be ignored!
          { id: "d1", name: "Snap Shot", type: "feat", system: { disabled: true } },
          { id: "s1", name: "Scroll of Outflank", type: "consumable", system: {} },
        ],
      },
    }, 100);
    expect(archer.rangedOnly).toBe(true);
    expect(archer.hasSnapShot).toBe(false);
    expect(archer.hasOutflank).toBe(false);
    expect(computeReachRing(archer).canThreaten).toBe(false);

    // 3. Pikeman with Glaive -> 10-ft donut with 5-ft dead zone
    const pikeman = adaptCanvasTokenToTactical({
      id: "pike",
      x: 500,
      y: 500,
      document: { id: "pike", width: 1, height: 1, disposition: 1 },
      actor: {
        system: { traits: { size: "med" } },
        items: [
          { id: "glv", name: "Glaive", type: "weapon", system: { equipped: true, weaponSubtype: "2h", properties: { rch: true } } },
        ],
      },
    }, 100);
    expect(pikeman.isReachWeapon).toBe(true);
    expect(pikeman.maxReachFt).toBe(10);
    expect(pikeman.minReachFt).toBe(5);
    const pikeRing = computeReachRing(pikeman);
    expect(pikeRing.isDonut).toBe(true);
    expect(pikeRing.threatenedSquares).toHaveLength(16);
    expect(pikeRing.deadZoneSquares).toHaveLength(8);

    // 4. Huge Dragon with 15-ft Bite & 10-ft Claws -> preserves both weaponReachProfiles & 15-ft maxReachFt
    const dragon = adaptCanvasTokenToTactical({
      id: "dragon",
      x: 0,
      y: 0,
      document: { id: "dragon", width: 3, height: 3, disposition: -1 },
      actor: {
        system: { traits: { size: "huge", stature: "long", reach: { total: { melee: 10 } } } },
        items: [
          {
            id: "bite",
            name: "Bite",
            type: "attack",
            system: { subType: "natural", actions: [{ actionType: "mwak", range: { value: 15, units: "ft" } }] },
          },
          {
            id: "claws",
            name: "Claws",
            type: "attack",
            system: { subType: "natural", actions: [{ actionType: "mwak", range: { value: 10, units: "ft" } }] },
          },
        ],
      },
    }, 100);
    expect(dragon.weaponReachProfiles).toHaveLength(2);
    expect(dragon.maxReachFt).toBe(15);
    expect(computeReachRing(dragon).maxReachFt).toBe(15);

    // 5. Flanking immunities, Improved Uncanny Dodge class levels, Pack Flanking, Gang Up & Flat-Footed
    const rogueTarget = adaptCanvasTokenToTactical({
      id: "rogue-def",
      x: 200,
      y: 200,
      document: { id: "rogue-def", width: 1, height: 1, disposition: -1 },
      actor: {
        statuses: new Set(["flat-footed"]),
        system: { traits: { size: "med" } },
        items: [
          { id: "c1", name: "Rogue", type: "class", system: { level: 8 } },
          { id: "f1", name: "Improved Uncanny Dodge", type: "feat", system: {} },
        ],
      },
    }, 100);
    expect(rogueTarget.cannotBeFlanked).toBe(false);
    expect(rogueTarget.improvedUncannyDodgeLevel).toBe(8);
    expect(rogueTarget.isFlatFooted).toBe(true);

    const hunter = adaptCanvasTokenToTactical({
      id: "hunter",
      x: 100,
      y: 200,
      document: { id: "hunter", width: 1, height: 1, disposition: 1, flags: { "pf1-next": { companionId: "wolf" } } },
      actor: {
        system: { traits: { size: "med" } },
        items: [
          { id: "f1", name: "Pack Flanking", type: "feat", system: {} },
          { id: "f2", name: "Gang Up", type: "feat", system: {} },
          { id: "f3", name: "Solo Tactics", type: "feat", system: {} },
          { id: "c1", name: "Unchained Rogue", type: "class", system: { level: 12 } },
        ],
      },
    }, 100);
    expect(hunter.hasPackFlanking).toBe(true);
    expect(hunter.hasGangUp).toBe(true);
    expect(hunter.hasSoloTactics).toBe(true);
    expect(hunter.companionId).toBe("wolf");
    expect(hunter.attackerFlankingClassLevel).toBe(12);

    // 6. Foundry overlay layer renders Medium + Long Arm (10 ft) accurately (no dead reachFt field!)
    const drawnPolys: number[][] = [];
    const mockGfx = {
      clear: vi.fn(),
      lineStyle: vi.fn(),
      beginFill: vi.fn(),
      endFill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      drawCircle: vi.fn(),
      drawPolygon: vi.fn((pts: number[]) => drawnPolys.push(pts)),
    };
    const longArmToken = {
      id: "t-la",
      name: "Fighter",
      x: 500,
      y: 500,
      document: { id: "t-la", x: 500, y: 500, width: 1, height: 1, disposition: 1 },
      actor: { system: { traits: { size: "med", reach: { total: { melee: 10 } } } } },
    };
    const overlayRes = renderHoverTokenOverlay(mockGfx, longArmToken, true, {
      game: { user: { isGM: true }, settings: { get: () => true } },
      canvas: { scene: { grid: { size: 100, distance: 5 } } },
    });
    expect(overlayRes.rendered).toBe(true);
    // 10-ft reach around (5,5) spans pixels [300..800] (5x5 outer box), NOT [400..700] (5-ft 3x3 box)!
    const allCoords = drawnPolys.flat();
    expect(Math.min(...allCoords)).toBe(300);
    expect(Math.max(...allCoords)).toBe(800);
  });

  it("computes Tiny 0-ft + Long Arm (reachBonusFt: 5) reach with reach weapon instead of dropping to 0 ft", () => {
    const tinyPlain = computeReachRing(makeToken({ id: "t0", x: 5, y: 5, size: "tiny", isReachWeapon: true }));
    expect(tinyPlain.maxReachFt).toBe(0);
    expect(tinyPlain.threatenedSquares).toHaveLength(0);

    const tinyLongArm = computeReachRing(
      makeToken({ id: "t5", x: 5, y: 5, size: "tiny", isReachWeapon: true, reachBonusFt: 5 }),
    );
    expect(tinyLongArm.maxReachFt).toBe(5);
    expect(tinyLongArm.deadZoneMaxFt).toBe(0);
    expect(tinyLongArm.threatenedSquares).toHaveLength(8);
  });
});

/* -------------------------------------------------------------------------- */
/*  5. Gang Up & Improved Uncanny Dodge Bypass (#34.A6)                       */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #5 Gang Up (APG p. 161) & Improved Uncanny Dodge Rogue-Level Bypass", () => {
  it("grants flanking via Gang Up when >= 2 qualifying allies threaten target, and rejects < 2 or ranged-only allies", () => {
    const target = makeEnemy({ id: "ogre", x: 2, y: 2 });
    const gangUpAttacker = makeToken({ id: "rogue", x: 1, y: 2, hasGangUp: true });
    const ally1 = makeToken({ id: "ally-1", x: 2, y: 1 }); // 90° North (not opposite)
    const ally2 = makeToken({ id: "ally-2", x: 1, y: 1 }); // NW (not opposite)
    const rangedAlly = makeToken({ id: "archer", x: 1, y: 1, rangedOnly: true });

    // Only 1 non-opposite ally -> NO flank!
    const oneAlly = evaluateFlanking(gangUpAttacker, target, [ally1]);
    expect(oneAlly.isFlanking).toBe(false);
    expect(oneAlly.gangUpActive).toBe(false);

    // 1 melee + 1 non-threatening ranged ally -> only 1 qualifying ally -> NO flank!
    const withRanged = evaluateFlanking(gangUpAttacker, target, [ally1, rangedAlly]);
    expect(withRanged.isFlanking).toBe(false);

    // 2 qualifying threatening allies (neither opposite!) -> Gang Up flanks!
    const twoAllies = evaluateFlanking(gangUpAttacker, target, [ally1, ally2]);
    expect(twoAllies.isFlanking).toBe(true);
    expect(twoAllies.gangUpActive).toBe(true);
    expect(twoAllies.flankingBonus).toBe(2);
    expect(twoAllies.predicateOptions).toContain("attack:flanking");
    expect(twoAllies.predicateOptions).toContain("attack:gang-up");

    // Non-Gang-Up ally in same positioning does NOT gain Gang Up flanking
    const withoutFeat = evaluateFlanking({ ...gangUpAttacker, hasGangUp: false }, target, [ally1, ally2]);
    expect(withoutFeat.isFlanking).toBe(false);
  });

  it("enforces Improved Uncanny Dodge >= targetLevel + 4 rogue-level bypass separately from absolute immunities", () => {
    const ally = makeToken({ id: "fighter", x: 3, y: 2 });
    const barb5 = makeEnemy({ id: "barb", x: 2, y: 2, improvedUncannyDodgeLevel: 5 });

    // Rogue 8 (< 5 + 4 = 9) CANNOT flank Barbarian 5
    const rogue8 = evaluateFlanking(
      makeToken({ id: "rogue-8", x: 1, y: 2, attackerFlankingClassLevel: 8 }),
      barb5,
      [ally],
    );
    expect(rogue8.isFlanking).toBe(false);
    expect(rogue8.targetCannotBeFlanked).toBe(true);
    expect(rogue8.bypassedImprovedUncannyDodge).toBe(false);

    // Rogue 9 (>= 5 + 4 = 9) BYPASSES Barbarian 5's Improved Uncanny Dodge!
    const rogue9 = evaluateFlanking(
      makeToken({ id: "rogue-9", x: 1, y: 2, attackerFlankingClassLevel: 9 }),
      barb5,
      [ally],
    );
    expect(rogue9.isFlanking).toBe(true);
    expect(rogue9.flankingBonus).toBe(2);
    expect(rogue9.bypassedImprovedUncannyDodge).toBe(true);

    // Absolute immunity (All-Around Vision / Elemental / Ooze / Swarm) CANNOT be bypassed even by Rogue 20!
    const elemental = makeEnemy({ id: "elem", x: 2, y: 2, cannotBeFlanked: true });
    const beholder = makeEnemy({ id: "eye", x: 2, y: 2, allAroundVision: true });
    const rogue20 = makeToken({ id: "rogue-20", x: 1, y: 2, attackerFlankingClassLevel: 20 });
    expect(evaluateFlanking(rogue20, elemental, [ally]).isFlanking).toBe(false);
    expect(evaluateFlanking(rogue20, beholder, [ally]).isFlanking).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  6. 5-ft Step, Soft-Cover AoO, Staggered/Large Charge, Acrobatics & Walls  */
/* -------------------------------------------------------------------------- */

describe("Wave 8 — #6 5-ft Step, Soft-Cover AoO Block, Staggered/Large Charge, Acrobatics Cap & Transparent Walls", () => {
  it("blocks 5-ft step on speed <= 5 ft, prone/grappled/pinned, wall crossing, enemy overlap, and controller difficult terrain", () => {
    const baseMover = makeToken({ id: "pc", x: 1, y: 1 });
    const enemy = makeEnemy({ id: "orc", x: 2, y: 1 });

    // Speed 5 ft -> blocked
    expect(
      buildDragMovementPlan({ mover: baseMover, path: [{ x: 1, y: 1 }, { x: 1, y: 2 }], enemies: [enemy], baseSpeedFt: 5 }).mode,
    ).toBe("move");
    // Speed 10 ft -> allowed!
    expect(
      buildDragMovementPlan({ mover: baseMover, path: [{ x: 1, y: 1 }, { x: 1, y: 2 }], enemies: [enemy], baseSpeedFt: 10 }).mode,
    ).toBe("five-foot-step");
    // Prone / Grappled / Pinned -> blocked!
    for (const cond of ["prone", "grappled", "pinned"]) {
      expect(
        buildDragMovementPlan({
          mover: { ...baseMover, conditions: [cond] },
          path: [{ x: 1, y: 1 }, { x: 1, y: 2 }],
          enemies: [enemy],
          baseSpeedFt: 30,
        }).mode,
      ).toBe("move");
    }
    // Crossing solid wall -> blocked!
    expect(
      buildDragMovementPlan({
        mover: baseMover,
        path: [{ x: 1, y: 1 }, { x: 1, y: 2 }],
        enemies: [],
        walls: [{ id: "w", x1: 0, y1: 2, x2: 3, y2: 2 }],
      }).mode,
    ).toBe("move");
    // Stepping into enemy's occupied square -> blocked!
    expect(
      buildDragMovementPlan({
        mover: baseMover,
        path: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
        enemies: [enemy],
      }).mode,
    ).toBe("move");

    // TacticalOverlayController forwards difficultTerrain from scene regions into drag planner
    const factory = makeSimplePixiFactory();
    const pcTok: CanvasTokenLike = {
      id: "pc",
      name: "PC",
      x: 100,
      y: 100,
      document: { id: "pc", x: 100, y: 100, width: 1, height: 1, disposition: 1 },
      actor: { system: { traits: { size: "med" }, attributes: { speed: { land: { total: 30 } } } } },
    };
    const ctrl = createTacticalOverlayController({
      game: { user: { isGM: true } },
      canvas: {
        ready: true,
        scene: {
          id: "sc-mud",
          grid: { size: 100, distance: 5 },
          walls: [],
          regions: [{ difficultTerrain: true, shapes: [{ type: "rectangle", x: 100, y: 200, width: 200, height: 200 }] }],
        },
        interface: factory.createContainer(),
        tokens: { placeables: [pcTok], controlled: [pcTok] },
      },
    }, { pixiFactory: factory });
    ctrl.mount();
    const diffPlan = ctrl.onDragWaypoints(pcTok, [{ x: 1, y: 1 }, { x: 1, y: 2 }]);
    expect(diffPlan?.mode).toBe("move");
    ctrl.teardown();
  });

  it("blocks reach-weapon AoOs when an intervening creature provides Soft Cover (CRB p. 195)", () => {
    // Pikeman at (0,1) threatens (2,1) at 10 ft, with intervening ally at (1,1)
    const pikeman = makeEnemy({ id: "pikeman", x: 0, y: 1, isReachWeapon: true, cmd: 18 });
    const screenCreature = makeToken({ id: "screen", x: 1, y: 1 });
    const mover = makeToken({ id: "mover", x: 2, y: 1 });

    // Without intervening creature -> leaving (2,1) provokes reach AoO!
    expect(
      previewMovementAoOs(mover, [{ x: 2, y: 1 }, { x: 3, y: 1 }], [pikeman]).provokesAny,
    ).toBe(true);

    // With intervening creature at (1,1) -> Soft Cover blocks reach AoO!
    expect(
      previewMovementAoOs(mover, [{ x: 2, y: 1 }, { x: 3, y: 1 }], [pikeman], {
        creatures: [mover, screenCreature, pikeman],
      }).provokesAny,
    ).toBe(false);

    // Drag movement planner passes occupants as cover creatures too
    const dragPlan = buildDragMovementPlan({
      mover,
      path: [{ x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }],
      enemies: [pikeman],
      occupants: [screenCreature],
    });
    expect(dragPlan.provokingEnemyCount).toBe(0);
  });

  it("allows Staggered Charge capped at 1x baseSpeedFt and sweeps ALL Large+ footprint squares for wall collisions", () => {
    const staggeredMover = makeToken({ id: "pc", x: 0, y: 2, conditions: ["staggered"] });
    const foeAt30 = makeEnemy({ id: "orc-30", x: 7, y: 2 });
    const foeAt35 = makeEnemy({ id: "orc-35", x: 8, y: 2 });

    // Staggered 30-ft Charge (1x speed = 30 ft) -> LEGAL!
    const stag30 = buildDragMovementPlan({
      mover: staggeredMover,
      path: [{ x: 0, y: 2 }, { x: 6, y: 2 }],
      enemies: [foeAt30],
      baseSpeedFt: 30,
    });
    expect(stag30.chargeEligible).toBe(true);
    expect(stag30.mode).toBe("charge");

    // Staggered 35-ft Charge (> 1x speed) -> REJECTED!
    const stag35 = buildDragMovementPlan({
      mover: staggeredMover,
      path: [{ x: 0, y: 2 }, { x: 7, y: 2 }],
      enemies: [foeAt35],
      baseSpeedFt: 30,
    });
    expect(stag35.chargeEligible).toBe(false);
    expect(stag35.mode).not.toBe("charge");

    // Large (2x2) Charge at (0,0) -> (3,0) with wall blocking ONLY lower row y=1..2 at x=2
    const largeMover = makeToken({ id: "ogre-pc", x: 0, y: 0, size: "lg" });
    const largeTarget = makeEnemy({ id: "foe", x: 5, y: 0 });
    const lowerWall: WallSegment[] = [{ id: "low-half-wall", x1: 2, y1: 1, x2: 2, y2: 2 }];

    const blockedLargeCharge = buildDragMovementPlan({
      mover: largeMover,
      path: [{ x: 0, y: 0 }, { x: 2, y: 0 }],
      enemies: [largeTarget],
      walls: lowerWall,
      baseSpeedFt: 30,
    });
    expect(blockedLargeCharge.chargeEligible).toBe(false);

    // Without that lower wall, Large Charge succeeds cleanly
    const clearLargeCharge = buildDragMovementPlan({
      mover: largeMover,
      path: [{ x: 0, y: 0 }, { x: 2, y: 0 }],
      enemies: [largeTarget],
      walls: [],
      baseSpeedFt: 30,
    });
    expect(clearLargeCharge.chargeEligible).toBe(true);
  });

  it("enforces half-speed cap on acrobatics-half (escalating to acrobatics-full +10 DC when distance > speed/2)", () => {
    const mover = makeToken({ id: "rogue", x: 0, y: 2 });
    const guard = makeEnemy({ id: "guard", x: 1, y: 1, cmd: 18 });

    // 15 ft <= 30 / 2 -> stays acrobatics-half (DC 18, no +10)
    const halfOk = buildDragMovementPlan({
      mover,
      path: [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }],
      enemies: [guard],
      baseSpeedFt: 30,
      acrobaticsState: "half",
      privacyMode: "gm",
    });
    expect(halfOk.mode).toBe("acrobatics-half");
    expect(halfOk.acrobaticsHalfSpeedExceeded).toBe(false);
    expect(halfOk.acrobaticsChecks[0]?.dc).toBe(18);

    // 20 ft > 30 / 2 -> escalates to acrobatics-full (+10 DC -> DC 28)!
    const halfExceeded = buildDragMovementPlan({
      mover,
      path: [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }],
      enemies: [guard],
      baseSpeedFt: 30,
      acrobaticsState: "half",
      privacyMode: "gm",
    });
    expect(halfExceeded.mode).toBe("acrobatics-full");
    expect(halfExceeded.acrobaticsHalfSpeedExceeded).toBe(true);
    expect(halfExceeded.acrobaticsChecks[0]?.dc).toBe(28);
  });

  it("blocks Line of Effect through transparent walls (glass / Wall of Force) unless explicitly flagged isLowWall", () => {
    const adapted = adaptFoundryWallsToSegments(
      [
        { id: "wall-of-force", c: [200, 0, 200, 300], move: 20, sight: 0, door: 0, ds: 0 },
        { id: "parapet", c: [400, 0, 400, 300], move: 20, sight: 0, door: 0, ds: 0, flags: { "pf1-next": { isLowWall: true } } },
      ],
      { gridSizePx: 100 },
    );

    const wallOfForce = adapted.find((w) => w.id === "wall-of-force")!;
    expect(wallOfForce.isLowWall).toBe(false);
    expect(wallOfForce.blocksLineOfEffect).toBe(true);

    // Attack across Wall of Force gets Total Cover (cannot attack / blocks AoOs)!
    const coverVsForce = evaluateCover(
      makeToken({ id: "archer", x: 0, y: 1 }),
      makeEnemy({ id: "foe", x: 3, y: 1 }),
      { attackKind: "ranged", walls: [wallOfForce] },
    );
    expect(coverVsForce.effectiveCoverLevel).toBe("total");
    expect(coverVsForce.canAttack).toBe(false);

    // Explicit low wall still allows shooting over parapet with +4 Cover
    const parapet = adapted.find((w) => w.id === "parapet")!;
    expect(parapet.isLowWall).toBe(true);
    expect(parapet.blocksLineOfEffect).toBe(false);
    const coverVsParapet = evaluateCover(
      makeToken({ id: "archer", x: 2, y: 1 }),
      makeEnemy({ id: "foe", x: 5, y: 1 }),
      { attackKind: "ranged", walls: [parapet] },
    );
    expect(coverVsParapet.effectiveCoverLevel).toBe("cover");
    expect(coverVsParapet.canAttack).toBe(true);
  });
});
