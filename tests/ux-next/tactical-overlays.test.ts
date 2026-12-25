import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_TACTICAL_OVERLAY_SETTINGS,
  buildTacticalOverlayFrame,
  computeReachRing,
  evaluateCover,
  evaluateFlanking,
  expandGridWaypoints,
  getRemainingAoOBudget,
  measurePf1DistanceFt,
  previewMovementAoOs,
  renderTacticalOverlayPlan,
  type PixiGraphicsLike,
  type TacticalToken,
  type WallSegment,
} from "../../module/ux-next/canvas/tactical-overlays";

function makeToken(overrides: Partial<TacticalToken> & { id: string }): TacticalToken {
  return {
    x: 0,
    y: 0,
    size: "med",
    team: "party",
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<TacticalToken> & { id: string }): TacticalToken {
  return makeToken({
    team: "monsters",
    cmd: 18,
    ...overrides,
  });
}

function makeMockGraphics(): {
  graphics: PixiGraphicsLike;
  calls: {
    clear: ReturnType<typeof vi.fn>;
    lineStyle: ReturnType<typeof vi.fn>;
    beginFill: ReturnType<typeof vi.fn>;
    endFill: ReturnType<typeof vi.fn>;
    moveTo: ReturnType<typeof vi.fn>;
    lineTo: ReturnType<typeof vi.fn>;
    drawPolygon: ReturnType<typeof vi.fn>;
  };
} {
  const calls = {
    clear: vi.fn(),
    lineStyle: vi.fn(),
    beginFill: vi.fn(),
    endFill: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    drawPolygon: vi.fn(),
  };
  return { graphics: calls, calls };
}

/* -------------------------------------------------------------------------- */
/*  1. Strict Paizo 1PP Opposite-Sides Flanking (CRB p. 153)                  */
/* -------------------------------------------------------------------------- */

describe("evaluateFlanking — Strict Paizo 1PP Opposite-Sides Geometry (CRB p. 153)", () => {
  it("grants +2 flanking and emits attack:flanking for opposite horizontal, vertical, and diagonal Medium positioning", () => {
    const target = makeEnemy({ id: "goblin", x: 2, y: 2 });

    // Horizontal opposite: W (1,2) vs E (3,2)
    const horiz = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 2 }),
      target,
      [makeToken({ id: "rogue", x: 3, y: 2 })],
    );
    expect(horiz.isFlanking).toBe(true);
    expect(horiz.flankingBonus).toBe(2);
    expect(horiz.winningMatch?.mode).toBe("opposite-borders");
    expect(horiz.predicateOptions).toContain("attack:flanking");
    expect(horiz.renderSegment).not.toBeNull();
    expect(horiz.renderSegment?.kind).toBe("flanking-line");
    expect(horiz.citation.originalBookVerified).toBe(false);

    // Vertical opposite: N (2,1) vs S (2,3)
    const vert = evaluateFlanking(
      makeToken({ id: "fighter", x: 2, y: 1 }),
      target,
      [makeToken({ id: "rogue", x: 2, y: 3 })],
    );
    expect(vert.isFlanking).toBe(true);
    expect(vert.flankingBonus).toBe(2);
    expect(vert.winningMatch?.mode).toBe("opposite-borders");

    // Diagonal opposite corners: NW (1,1) vs SE (3,3)
    const diag = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 1 }),
      target,
      [makeToken({ id: "rogue", x: 3, y: 3 })],
    );
    expect(diag.isFlanking).toBe(true);
    expect(diag.flankingBonus).toBe(2);
    expect(diag.winningMatch?.mode).toBe("opposite-corners");
    expect(diag.predicateOptions).toContain("attack:flanking");
  });

  it("STRICTLY REJECTS WotR-style 90-degree L-shape and knight-offset non-opposite positioning on Medium targets", () => {
    const target = makeEnemy({ id: "goblin", x: 2, y: 2 });

    // 90-degree L-shape: W (1,2) and N (2,1) — adjacent borders, NEVER flanking in Paizo 1PP RAW
    const lShape = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 2 }),
      target,
      [makeToken({ id: "rogue", x: 2, y: 1 })],
    );
    expect(lShape.isFlanking).toBe(false);
    expect(lShape.flankingBonus).toBe(0);
    expect(lShape.predicateOptions).toEqual([]);
    expect(lShape.renderSegment).toBeNull();
    expect(lShape.badge).toBeNull();
    expect(lShape.rejectedAllies).toEqual([{ allyId: "rogue", reason: "not-opposite-sides" }]);

    // Offset NW (1,1) and E (3,2) — passes through top and right borders (adjacent, NOT opposite)
    const offset = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 1 }),
      target,
      [makeToken({ id: "rogue", x: 3, y: 2 })],
    );
    expect(offset.isFlanking).toBe(false);
    expect(offset.flankingBonus).toBe(0);
    expect(offset.renderSegment).toBeNull();
  });

  it("supports Large (2x2), Huge (3x3), Gargantuan (4x4), and Colossal (6x6) footprints and rejects 90-degree L-shapes on Large targets", () => {
    // Large (2x2) target at [2..4] x [2..4]
    const ogre = makeEnemy({ id: "ogre", x: 2, y: 2, size: "lg" });

    // Staggered opposite sides: W-top (1,2) and E-bottom (4,3) -> left & right borders
    const largeStaggered = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 2 }),
      ogre,
      [makeToken({ id: "rogue", x: 4, y: 3 })],
    );
    expect(largeStaggered.isFlanking).toBe(true);
    expect(largeStaggered.winningMatch?.mode).toBe("opposite-borders");

    // Opposite corners of Large: NW (1,1) and SE (4,4)
    const largeCorners = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 1 }),
      ogre,
      [makeToken({ id: "rogue", x: 4, y: 4 })],
    );
    expect(largeCorners.isFlanking).toBe(true);
    expect(largeCorners.winningMatch?.mode).toBe("opposite-corners");

    // 90-degree adjacent sides of Large: W-bottom (1,3) and N-right (3,1) -> left & top borders -> REJECTED!
    const largeAdjacent = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 3 }),
      ogre,
      [makeToken({ id: "rogue", x: 3, y: 1 })],
    );
    expect(largeAdjacent.isFlanking).toBe(false);
    expect(largeAdjacent.renderSegment).toBeNull();

    // Huge (3x3) target at [2..5] x [2..5]
    const giant = makeEnemy({ id: "giant", x: 2, y: 2, size: "huge" });
    expect(
      evaluateFlanking(
        makeToken({ id: "a", x: 1, y: 3 }),
        giant,
        [makeToken({ id: "b", x: 5, y: 4 })],
      ).isFlanking,
    ).toBe(true);

    // Gargantuan (4x4) target at [2..6] x [2..6]
    const dragon = makeEnemy({ id: "dragon", x: 2, y: 2, size: "grg" });
    expect(
      evaluateFlanking(
        makeToken({ id: "a", x: 3, y: 1 }),
        dragon,
        [makeToken({ id: "b", x: 4, y: 6 })],
      ).isFlanking,
    ).toBe(true);

    // Colossal (6x6) target at [2..8] x [2..8]
    const tarrasque = makeEnemy({ id: "tarrasque", x: 2, y: 2, size: "col" });
    expect(
      evaluateFlanking(
        makeToken({ id: "a", x: 1, y: 4 }),
        tarrasque,
        [makeToken({ id: "b", x: 8, y: 6 })],
      ).isFlanking,
    ).toBe(true);
    // Reject adjacent left & top borders on Colossal
    expect(
      evaluateFlanking(
        makeToken({ id: "a", x: 1, y: 7 }),
        tarrasque,
        [makeToken({ id: "b", x: 7, y: 1 })],
      ).isFlanking,
    ).toBe(false);
  });

  it("applies CRB p. 153 multi-square flanker exception when a Large attacker flanks from any occupied square", () => {
    const target = makeEnemy({ id: "orc", x: 3, y: 3 });
    // Large attacker occupies [1..3] x [3..5]; square (2,4) and ally (4,2) pass through opposite corners of (3,3)
    const largeAttacker = makeToken({ id: "enlarged-fighter", x: 1, y: 3, size: "lg" });
    const ally = makeToken({ id: "rogue", x: 4, y: 2 });

    const res = evaluateFlanking(largeAttacker, target, [ally]);
    expect(res.isFlanking).toBe(true);
    expect(res.winningMatch?.attackerSquare).toEqual({ x: 2, y: 4 });
  });

  it("grants +4 Outflank bonus only when both flankers share Outflank (or attacker has Solo Tactics)", () => {
    const target = makeEnemy({ id: "goblin", x: 2, y: 2 });

    // Only attacker has Outflank -> normal +2
    const onlyOne = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 2, hasOutflank: true }),
      target,
      [makeToken({ id: "rogue", x: 3, y: 2, hasOutflank: false })],
    );
    expect(onlyOne.isFlanking).toBe(true);
    expect(onlyOne.flankingBonus).toBe(2);
    expect(onlyOne.outflankActive).toBe(false);

    // Both have Outflank -> +4!
    const both = evaluateFlanking(
      makeToken({ id: "fighter", x: 1, y: 2, hasOutflank: true }),
      target,
      [makeToken({ id: "rogue", x: 3, y: 2, hasOutflank: true })],
    );
    expect(both.isFlanking).toBe(true);
    expect(both.flankingBonus).toBe(4);
    expect(both.outflankActive).toBe(true);
    expect(both.predicateOptions).toContain("attack:flanking");
    expect(both.predicateOptions).toContain("attack:outflank");
    expect(both.badge?.text).toBe("+4 Outflank");

    // Inquisitor Solo Tactics counts ally as sharing Outflank -> +4!
    const soloTactics = evaluateFlanking(
      makeToken({ id: "inquisitor", x: 1, y: 2, hasOutflank: true, hasSoloTactics: true }),
      target,
      [makeToken({ id: "ally", x: 3, y: 2 })],
    );
    expect(soloTactics.flankingBonus).toBe(4);
    expect(soloTactics.outflankActive).toBe(true);
  });

  it("supports Pack Flanking companion exception on 90-degree adjacent or shared squares (and stacks with Outflank)", () => {
    const target = makeEnemy({ id: "orc", x: 2, y: 2 });

    // 90-degree L-shape: Hunter at (1,2), Wolf companion at (2,1) -> distance between Hunter & Wolf is 5 ft (diagonal adjacent)
    const hunter = makeToken({
      id: "hunter",
      x: 1,
      y: 2,
      hasPackFlanking: true,
      hasOutflank: true,
      companionId: "wolf",
    });
    const wolf = makeToken({
      id: "wolf",
      x: 2,
      y: 1,
      hasPackFlanking: true,
      hasOutflank: true,
      companionId: "hunter",
    });

    const packed = evaluateFlanking(hunter, target, [wolf]);
    expect(packed.isFlanking).toBe(true);
    expect(packed.packFlankingActive).toBe(true);
    expect(packed.flankingBonus).toBe(4);
    expect(packed.predicateOptions).toContain("attack:flanking");
    expect(packed.predicateOptions).toContain("attack:pack-flanking");

    // Mounted / shared square (both at (1,2)) also qualifies
    const sharedSquare = evaluateFlanking(hunter, target, [{ ...wolf, x: 1, y: 2 }]);
    expect(sharedSquare.isFlanking).toBe(true);
    expect(sharedSquare.packFlankingActive).toBe(true);

    // If companion is NOT adjacent (> 5 ft away) and not opposite sides, Pack Flanking does not apply
    const farWolf = { ...wolf, x: 3, y: 1, isReachWeapon: false };
    const notAdjacent = evaluateFlanking(hunter, target, [farWolf]);
    expect(notAdjacent.isFlanking).toBe(false);
  });

  it("rejects non-threatening allies (ranged-only archer, helpless/unconscious, dead-zone reach weapon, 0-ft Tiny) and allows Snap Shot", () => {
    const target = makeEnemy({ id: "orc", x: 2, y: 2 });
    const fighter = makeToken({ id: "fighter", x: 1, y: 2 });

    // Plain Longbow archer on opposite side does NOT threaten -> REJECTED!
    const archer = makeToken({ id: "archer", x: 3, y: 2, rangedOnly: true });
    const withArcher = evaluateFlanking(fighter, target, [archer]);
    expect(withArcher.isFlanking).toBe(false);
    expect(withArcher.rejectedAllies).toEqual([{ allyId: "archer", reason: "ranged-only" }]);

    // Archer with Snap Shot DOES threaten within 5 ft -> ACCEPTED!
    const snapShotArcher = makeToken({ id: "archer-snap", x: 3, y: 2, rangedOnly: true, hasSnapShot: true });
    const withSnapShot = evaluateFlanking(fighter, target, [snapShotArcher]);
    expect(withSnapShot.isFlanking).toBe(true);
    expect(withSnapShot.flankingBonus).toBe(2);

    // Archer with Improved Snap Shot threatens at 10 ft -> ACCEPTED!
    const impSnapArcher = makeToken({
      id: "archer-imp-snap",
      x: 4,
      y: 2,
      rangedOnly: true,
      hasSnapShot: true,
      hasImprovedSnapShot: true,
    });
    expect(evaluateFlanking(fighter, target, [impSnapArcher]).isFlanking).toBe(true);

    // Unconscious or helpless ally -> REJECTED!
    const unconsciousAlly = makeToken({ id: "downed", x: 3, y: 2, conditions: ["unconscious"] });
    const withUnconscious = evaluateFlanking(fighter, target, [unconsciousAlly]);
    expect(withUnconscious.isFlanking).toBe(false);
    expect(withUnconscious.rejectedAllies).toEqual([{ allyId: "downed", reason: "incapacitated" }]);

    // Glaive ally standing adjacent (5 ft dead zone, no Armor Spikes) -> REJECTED!
    const adjacentGlaive = makeToken({ id: "glaive-adj", x: 3, y: 2, isReachWeapon: true });
    const withDeadZoneAlly = evaluateFlanking(fighter, target, [adjacentGlaive]);
    expect(withDeadZoneAlly.isFlanking).toBe(false);
    expect(withDeadZoneAlly.rejectedAllies).toEqual([{ allyId: "glaive-adj", reason: "in-reach-dead-zone" }]);

    // Glaive ally standing 10 ft away on opposite side -> ACCEPTED!
    const reachGlaive = makeToken({ id: "glaive-10", x: 4, y: 2, isReachWeapon: true });
    expect(evaluateFlanking(fighter, target, [reachGlaive]).isFlanking).toBe(true);

    // Tiny 0-ft reach creature cannot flank!
    const tinyFamiliar = makeToken({ id: "familiar", x: 3, y: 2, size: "tiny" });
    expect(evaluateFlanking(fighter, target, [tinyFamiliar]).isFlanking).toBe(false);

    // Ranged attack by attacker cannot flank even with opposite melee ally!
    const rangedAttack = evaluateFlanking(
      fighter,
      target,
      [makeToken({ id: "rogue", x: 3, y: 2 })],
      { attackKind: "ranged" },
    );
    expect(rangedAttack.isFlanking).toBe(false);
    expect(rangedAttack.ineligibilityReason).toBe("not-melee-attack");

    // Target immune to flanking (All-Around Vision / Improved Uncanny Dodge)
    const elemental = makeEnemy({ id: "elemental", x: 2, y: 2, cannotBeFlanked: true });
    const immuneRes = evaluateFlanking(fighter, elemental, [makeToken({ id: "rogue", x: 3, y: 2 })]);
    expect(immuneRes.isFlanking).toBe(false);
    expect(immuneRes.targetCannotBeFlanked).toBe(true);
    expect(immuneRes.ineligibilityReason).toBe("target-cannot-be-flanked");
  });
});

/* -------------------------------------------------------------------------- */
/*  2. CRB p. 195 Corner-to-Corner Cover & Soft Cover Raycaster               */
/* -------------------------------------------------------------------------- */

describe("evaluateCover — CRB p. 195 Corner-to-Corner Wall Cover, Soft Cover & Improved Precise Shot", () => {
  it("returns no cover and zero render rays in open line of sight", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 2 });
    const target = makeEnemy({ id: "goblin", x: 4, y: 2 });

    const res = evaluateCover(archer, target, { attackKind: "ranged" });
    expect(res.rawCoverLevel).toBe("none");
    expect(res.effectiveCoverLevel).toBe("none");
    expect(res.acBonus).toBe(0);
    expect(res.canAttack).toBe(true);
    expect(res.badge).toBeNull();
    expect(res.renderRays).toEqual([]);
    expect(res.predicateOptions).toEqual([]);
  });

  it("detects +4 Wall Cover when a wall blocks some rays from every attacker corner, while picking the best corner when clear", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 2 });
    const walls: WallSegment[] = [{ id: "corner-wall", x1: 2, y1: 0, x2: 2, y2: 2 }];

    // Target at (3,0): even from archer's best corner (1,3), ray (1,3)->(3,0) crosses x=2 at y=1.5 (blocked),
    // while ray (1,3)->(4,1) crosses x=2 at y=2.33 (clear) -> +4 Cover!
    const targetCovered = makeEnemy({ id: "goblin", x: 3, y: 0 });
    const res = evaluateCover(archer, targetCovered, { attackKind: "ranged", walls });
    expect(res.rawCoverLevel).toBe("cover");
    expect(res.effectiveCoverLevel).toBe("cover");
    expect(res.acBonus).toBe(4);
    expect(res.reflexSaveBonus).toBe(2);
    expect(res.canAttack).toBe(true);
    expect(res.chosenAttackerCorner).toEqual({ x: 1, y: 3 });
    expect(res.wallBlockedRayCount).toBeGreaterThan(0);
    expect(res.wallBlockedRayCount).toBeLessThan(4);
    expect(res.badge?.text).toBe("+4 Cover");
    expect(res.predicateOptions).toContain("target:cover");
    expect(res.renderRays).toHaveLength(4);

    // Target at (4,1): archer's bottom-right corner (1,3) clears wall (2,0)-(2,2) on all 4 rays (y >= 2.33 > 2)!
    const targetClear = makeEnemy({ id: "goblin-clear", x: 4, y: 1 });
    const clearRes = evaluateCover(archer, targetClear, { attackKind: "ranged", walls });
    expect(clearRes.effectiveCoverLevel).toBe("none");
    expect(clearRes.chosenAttackerCorner).toEqual({ x: 1, y: 3 });
  });

  it("allows an attacker leaning around a corner to shoot cleanly while keeping cover when shot back at (CRB p. 195 asymmetry)", () => {
    // Solid wall occupies square (1,0): bottom edge (1,1)-(2,1) and right edge (2,0)-(2,1)
    const cornerWalls: WallSegment[] = [
      { id: "w-bottom", x1: 1, y1: 1, x2: 2, y2: 1 },
      { id: "w-right", x1: 2, y1: 0, x2: 2, y2: 1 },
    ];
    const peeker = makeToken({ id: "peeker", x: 1, y: 1 });
    const openTarget = makeEnemy({ id: "open-foe", x: 3, y: 0 });

    // Peeker chooses corner (2,1) leaning around the wall -> target has NO cover!
    const outgoing = evaluateCover(peeker, openTarget, { attackKind: "ranged", walls: cornerWalls });
    expect(outgoing.effectiveCoverLevel).toBe("none");
    expect(outgoing.acBonus).toBe(0);
    expect(outgoing.chosenAttackerCorner).toEqual({ x: 2, y: 1 });

    // Open target shooting BACK at peeker behind the wall -> peeker HAS +4 Cover!
    const incoming = evaluateCover(openTarget, peeker, { attackKind: "ranged", walls: cornerWalls });
    expect(incoming.effectiveCoverLevel).toBe("cover");
    expect(incoming.acBonus).toBe(4);
  });

  it("detects Total Cover when all 4 rays from every attacker corner are blocked (including tiled walls & diagonal pillars)", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 1 });
    const target = makeEnemy({ id: "goblin", x: 3, y: 1 });

    // Tiled Foundry wall segments meeting at (2,1) and (2,2) across corridor
    const tiledWalls: WallSegment[] = [
      { id: "w1", x1: 2, y1: 0, x2: 2, y2: 1 },
      { id: "w2", x1: 2, y1: 1, x2: 2, y2: 2 },
      { id: "w3", x1: 2, y1: 2, x2: 2, y2: 3 },
    ];
    const fullWall = evaluateCover(archer, target, { attackKind: "ranged", walls: tiledWalls });
    expect(fullWall.rawCoverLevel).toBe("total");
    expect(fullWall.effectiveCoverLevel).toBe("total");
    expect(fullWall.canAttack).toBe(false);
    expect(fullWall.lineOfEffectBlockedRayCount).toBe(4);
    expect(fullWall.badge?.text).toBe("Total Cover");
    expect(fullWall.predicateOptions).toContain("target:cover:total");

    // Solid 1x1 pillar directly on the diagonal between (0,0) and (2,2)
    const pillarWalls: WallSegment[] = [
      { id: "p-top", x1: 1, y1: 1, x2: 2, y2: 1 },
      { id: "p-right", x1: 2, y1: 1, x2: 2, y2: 2 },
      { id: "p-bottom", x1: 1, y1: 2, x2: 2, y2: 2 },
      { id: "p-left", x1: 1, y1: 1, x2: 1, y2: 2 },
    ];
    const diagPillar = evaluateCover(
      makeToken({ id: "a", x: 0, y: 0 }),
      makeEnemy({ id: "b", x: 2, y: 2 }),
      { attackKind: "ranged", walls: pillarWalls },
    );
    expect(diagPillar.effectiveCoverLevel).toBe("total");
    expect(diagPillar.canAttack).toBe(false);

    // Low wall provides +4 Cover but NEVER Total Cover (can still shoot over parapet)
    const lowWall: WallSegment[] = [{ id: "parapet", x1: 2, y1: 0, x2: 2, y2: 3, isLowWall: true }];
    const overParapet = evaluateCover(archer, target, { attackKind: "ranged", walls: lowWall });
    expect(overParapet.effectiveCoverLevel).toBe("cover");
    expect(overParapet.acBonus).toBe(4);
    expect(overParapet.canAttack).toBe(true);
  });

  it("detects +4 Soft Cover from intervening creature footprints on ranged and reach attacks, not off-axis or adjacent melee", () => {
    const archer = makeToken({ id: "archer", x: 0, y: 1 });
    const allyInLine = makeToken({ id: "ally", x: 1, y: 1 });
    const target = makeEnemy({ id: "goblin", x: 2, y: 1 });

    // Ranged attack through ally -> +4 Soft Cover (CRB p. 195)
    const rangedSoft = evaluateCover(archer, target, {
      attackKind: "ranged",
      creatures: [archer, allyInLine, target],
    });
    expect(rangedSoft.rawCoverLevel).toBe("soft");
    expect(rangedSoft.effectiveCoverLevel).toBe("soft");
    expect(rangedSoft.acBonus).toBe(4);
    expect(rangedSoft.reflexSaveBonus).toBe(0);
    expect(rangedSoft.canAttack).toBe(true);
    expect(rangedSoft.badge?.text).toBe("+4 Soft Cover");
    expect(rangedSoft.predicateOptions).toContain("target:cover:soft");

    // Non-adjacent 10-ft reach weapon melee attack past intervening ally -> +4 Soft Cover
    const reachSoft = evaluateCover(
      { ...archer, isReachWeapon: true },
      target,
      { attackKind: "melee", creatures: [archer, allyInLine, target] },
    );
    expect(reachSoft.effectiveCoverLevel).toBe("soft");
    expect(reachSoft.acBonus).toBe(4);

    // Intervening creature off to the side at (1,0) -> archer picks bottom-right corner (1,2) -> NO soft cover!
    const offAxisAlly = makeToken({ id: "side-ally", x: 1, y: 0 });
    const clearShot = evaluateCover(archer, target, {
      attackKind: "ranged",
      creatures: [archer, offAxisAlly, target],
    });
    expect(clearShot.effectiveCoverLevel).toBe("none");
    expect(clearShot.acBonus).toBe(0);

    // Adjacent melee attack ignores creature soft cover
    const adjMelee = evaluateCover(
      makeToken({ id: "fighter", x: 1, y: 1 }),
      target,
      { attackKind: "melee", creatures: [makeToken({ id: "side", x: 1, y: 0 })] },
    );
    expect(adjMelee.softCoverApplicable).toBe(false);
    expect(adjMelee.effectiveCoverLevel).toBe("none");
  });

  it("respects Improved Precise Shot ignoring standard Cover (+4) and Soft Cover (+2), while never ignoring Total Cover", () => {
    const ipsArcher = makeToken({ id: "ips-archer", x: 0, y: 2, hasImprovedPreciseShot: true });
    const targetCorner = makeEnemy({ id: "goblin-corner", x: 3, y: 0 });
    const cornerWall: WallSegment[] = [{ id: "corner", x1: 2, y1: 0, x2: 2, y2: 2 }];

    // Ignores +4 standard wall cover!
    const vsWallCover = evaluateCover(ipsArcher, targetCorner, { attackKind: "ranged", walls: cornerWall });
    expect(vsWallCover.rawCoverLevel).toBe("cover");
    expect(vsWallCover.effectiveCoverLevel).toBe("none");
    expect(vsWallCover.acBonus).toBe(0);
    expect(vsWallCover.ignoredByImprovedPreciseShot).toBe(true);
    expect(vsWallCover.badge).toBeNull();

    // Ignores +2 soft cover!
    const ally = makeToken({ id: "ally", x: 1, y: 2 });
    const targetSoft = makeEnemy({ id: "goblin-soft", x: 3, y: 2 });
    const vsSoftCover = evaluateCover(ipsArcher, targetSoft, {
      attackKind: "ranged",
      creatures: [ipsArcher, ally, targetSoft],
    });
    expect(vsSoftCover.rawCoverLevel).toBe("soft");
    expect(vsSoftCover.effectiveCoverLevel).toBe("none");
    expect(vsSoftCover.acBonus).toBe(0);
    expect(vsSoftCover.ignoredByImprovedPreciseShot).toBe(true);

    // NEVER ignores Total Cover!
    const solidWall: WallSegment[] = [{ id: "solid", x1: 2, y1: 0, x2: 2, y2: 5 }];
    const vsTotalCover = evaluateCover(ipsArcher, targetSoft, { attackKind: "ranged", walls: solidWall });
    expect(vsTotalCover.rawCoverLevel).toBe("total");
    expect(vsTotalCover.effectiveCoverLevel).toBe("total");
    expect(vsTotalCover.canAttack).toBe(false);
    expect(vsTotalCover.ignoredByImprovedPreciseShot).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Exact PF1e 1-2-1-2 Reach & Dead-Zone Rings                             */
/* -------------------------------------------------------------------------- */

describe("computeReachRing — Exact PF1e 1-2-1-2 Reach & Dead-Zone Donuts", () => {
  it("computes exact PF1e 1-2-1-2 diagonal distances", () => {
    const o = { x: 0, y: 0 };
    expect(measurePf1DistanceFt(o, { x: 1, y: 0 })).toBe(5);
    expect(measurePf1DistanceFt(o, { x: 1, y: 1 })).toBe(5);
    expect(measurePf1DistanceFt(o, { x: 2, y: 1 })).toBe(10);
    expect(measurePf1DistanceFt(o, { x: 2, y: 2 })).toBe(15);
    expect(measurePf1DistanceFt(o, { x: 3, y: 2 })).toBe(20);
    expect(measurePf1DistanceFt(o, { x: 3, y: 3 })).toBe(20);
    expect(measurePf1DistanceFt(o, { x: 4, y: 4 })).toBe(30);
  });

  it("computes 5 ft natural reach (8 squares) and 0 ft Tiny reach (0 squares)", () => {
    const med = computeReachRing(makeToken({ id: "fighter", x: 5, y: 5, size: "med" }));
    expect(med.maxReachFt).toBe(5);
    expect(med.isDonut).toBe(false);
    expect(med.threatenedSquares).toHaveLength(8);
    expect(med.deadZoneSquares).toHaveLength(0);
    expect(med.renderPolygons.filter((p) => p.kind === "reach-threatened").length).toBeGreaterThanOrEqual(1);

    const tiny = computeReachRing(makeToken({ id: "imp", x: 5, y: 5, size: "tiny" }));
    expect(tiny.maxReachFt).toBe(0);
    expect(tiny.canThreaten).toBe(false);
    expect(tiny.threatenedSquares).toHaveLength(0);
  });

  it("computes 10 ft glaive reach donut (5 ft inner dead-zone vs 10 ft outer ring including CRB p. 193 diagonal corners)", () => {
    const glaive = computeReachRing(makeToken({ id: "pikeman", x: 5, y: 5, size: "med", isReachWeapon: true }));
    expect(glaive.maxReachFt).toBe(10);
    expect(glaive.deadZoneMaxFt).toBe(5);
    expect(glaive.isDonut).toBe(true);
    // 5x5 outer perimeter = 16 squares (including (3,3), (7,3), (3,7), (7,7) per CRB p. 193 10-ft diagonal exception!)
    expect(glaive.threatenedSquares).toHaveLength(16);
    expect(glaive.deadZoneSquares).toHaveLength(8);
    // Verify 2-diagonal corners ARE threatened and adjacent 5-ft squares are in dead zone
    expect(glaive.threatenedKeySet.has("3,3")).toBe(true);
    expect(glaive.threatenedKeySet.has("7,7")).toBe(true);
    expect(glaive.threatenedKeySet.has("6,5")).toBe(false);
    expect(glaive.deadZoneKeySet.has("6,5")).toBe(true);
    expect(glaive.deadZoneKeySet.has("6,6")).toBe(true);
    expect(glaive.renderPolygons.some((p) => p.kind === "reach-dead-zone")).toBe(true);
  });

  it("eliminates the 5 ft dead zone when Armor Spikes, Bite, Short Haft, or Lunge (on 5 ft weapon) is present", () => {
    const withSpikes = computeReachRing(
      makeToken({ id: "spikes", x: 5, y: 5, isReachWeapon: true, hasArmorSpikes: true }),
    );
    expect(withSpikes.isDonut).toBe(false);
    expect(withSpikes.deadZoneSquares).toHaveLength(0);
    expect(withSpikes.threatenedSquares).toHaveLength(24);
    expect(withSpikes.adjacentBackupSquares).toHaveLength(8);

    const withBite = computeReachRing(
      makeToken({ id: "bite", x: 5, y: 5, isReachWeapon: true, hasBite: true }),
    );
    expect(withBite.isDonut).toBe(false);
    expect(withBite.threatenedSquares).toHaveLength(24);

    const withShortHaft = computeReachRing(
      makeToken({ id: "short-haft", x: 5, y: 5, isReachWeapon: true, hasShortHaft: true }),
    );
    expect(withShortHaft.isDonut).toBe(false);
    expect(withShortHaft.threatenedSquares).toHaveLength(24);

    // 5-ft melee weapon + Lunge on active turn = 10-ft reach with ZERO dead zone
    const lungingSword = computeReachRing(
      makeToken({ id: "lunge-fighter", x: 5, y: 5, lunge: true }),
      { offTurnOnly: false },
    );
    expect(lungingSword.maxReachFt).toBe(10);
    expect(lungingSword.lungeApplied).toBe(true);
    expect(lungingSword.isDonut).toBe(false);
    expect(lungingSword.threatenedSquares).toHaveLength(24);

    // Off-turn AoO threat ignores Lunge (CRB p. 130: lasts until end of turn)
    const lungingOffTurn = computeReachRing(
      makeToken({ id: "lunge-fighter", x: 5, y: 5, lunge: true }),
      { offTurnOnly: true },
    );
    expect(lungingOffTurn.maxReachFt).toBe(5);
    expect(lungingOffTurn.lungeApplied).toBe(false);
    expect(lungingOffTurn.threatenedSquares).toHaveLength(8);
  });

  it("computes exact Large (10 ft -> 32 squares) and Huge (15 ft beveled octagon -> 60 squares) reach rings", () => {
    const largeTall = computeReachRing(makeToken({ id: "ogre", x: 5, y: 5, size: "lg", stature: "tall" }));
    expect(largeTall.maxReachFt).toBe(10);
    expect(largeTall.isDonut).toBe(false);
    // 6x6 minus 2x2 center = 32 squares (includes CRB p. 193 10-ft diagonal corners)
    expect(largeTall.threatenedSquares).toHaveLength(32);

    const hugeTall = computeReachRing(makeToken({ id: "giant", x: 5, y: 5, size: "huge", stature: "tall" }));
    expect(hugeTall.maxReachFt).toBe(15);
    expect(hugeTall.isDonut).toBe(false);
    // Official CRB p. 194 Huge Tall 15-ft diagram: 9x9 (81) - 3x3 (9) - 4*3 beveled corners (12) = 60 squares!
    expect(hugeTall.threatenedSquares).toHaveLength(60);
    // (3,3) is dx=2, dy=2 from (5,5) -> 15 ft -> INCLUDED
    expect(hugeTall.threatenedKeySet.has("3,3")).toBe(true);
    // (2,3) is dx=3, dy=2 from (5,5) -> 20 ft -> EXCLUDED
    expect(hugeTall.threatenedKeySet.has("2,3")).toBe(false);
    // (2,2) is dx=3, dy=3 from (5,5) -> 20 ft -> EXCLUDED
    expect(hugeTall.threatenedKeySet.has("2,2")).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  4. Hover-Only AoO Movement Threat Preview (CRB pp. 180-193)               */
/* -------------------------------------------------------------------------- */

describe("previewMovementAoOs — Hover/Drag Movement Threat, 5-ft Step, Withdraw & Combat Reflexes", () => {
  it("detects AoO when leaving a threatened square with Acrobatics CMD / CMD + 5 labels and minimal red chevrons", () => {
    const mover = makeToken({ id: "rogue", x: 2, y: 2 });
    const guard = makeEnemy({ id: "guard", name: "Orc Guard", x: 3, y: 2, cmd: 21 });

    // Leaving threatened square (2,2) -> (1,2) provokes AoO (Acrobatics DC 21 CMD)
    const normalMove = previewMovementAoOs(
      mover,
      [{ x: 2, y: 2 }, { x: 1, y: 2 }, { x: 0, y: 2 }],
      [guard],
    );
    expect(normalMove.provokesAny).toBe(true);
    expect(normalMove.totalAoOsProvoked).toBe(1);
    expect(normalMove.markers).toHaveLength(1);
    expect(normalMove.markers[0]?.kind).toBe("aoo-chevron");
    expect(normalMove.markers[0]?.stepIndex).toBe(0);
    expect(normalMove.provocations[0]?.acrobaticsDc).toBe(21);
    expect(normalMove.provocations[0]?.throughEnemySpace).toBe(false);
    expect(normalMove.provocations[0]?.acrobaticsPrompt).toContain("Acrobatics DC 21 (CMD)");

    // Tumbling THROUGH the guard's occupied square (2,2) -> (3,2) -> (4,2) requires CMD + 5 (DC 26)!
    const tumbleThrough = previewMovementAoOs(
      mover,
      [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }],
      [guard],
    );
    expect(tumbleThrough.provokesAny).toBe(true);
    expect(tumbleThrough.totalAoOsProvoked).toBe(1);
    expect(tumbleThrough.provocations[0]?.throughEnemySpace).toBe(true);
    expect(tumbleThrough.provocations[0]?.acrobaticsDc).toBe(26);
    expect(tumbleThrough.provocations[0]?.acrobaticsPrompt).toContain("Acrobatics DC 26 (CMD + 5)");
  });

  it("grants zero AoOs for a 5-foot step and for moving INTO (without leaving) a threatened square", () => {
    const mover = makeToken({ id: "wizard", x: 2, y: 2 });
    const guard = makeEnemy({ id: "guard", x: 3, y: 2, cmd: 19 });

    // 5-foot step out of threatened square -> ZERO AoOs!
    const fiveFootStep = previewMovementAoOs(
      mover,
      [{ x: 2, y: 2 }, { x: 1, y: 2 }],
      [guard],
      { movementMode: "five-foot-step" },
    );
    expect(fiveFootStep.isValidFiveFootStep).toBe(true);
    expect(fiveFootStep.provokesAny).toBe(false);
    expect(fiveFootStep.markers).toEqual([]);

    // Moving INTO threatened square (1,2) -> (2,2) and stopping -> ZERO AoOs!
    const moveInto = previewMovementAoOs(
      { ...mover, x: 1, y: 2 },
      [{ x: 1, y: 2 }, { x: 2, y: 2 }],
      [guard],
    );
    expect(moveInto.provokesAny).toBe(false);
    expect(moveInto.markers).toEqual([]);
  });

  it("enforces Withdraw: leaving the first threatened square is safe while leaving a second threatened square provokes", () => {
    // Large ogre at [4..6] x [2..4] has 10-ft reach, threatening x=2 and x=3!
    const ogre = makeEnemy({ id: "ogre", name: "Ogre", x: 4, y: 2, size: "lg", cmd: 23 });
    const wizard = makeToken({ id: "wizard", x: 3, y: 2 });

    // Withdraw path: (3,2) [1st threatened, SAFE!] -> (2,2) [2nd threatened, PROVOKES on exit!] -> (1,2)
    const withdrawOutOfReach = previewMovementAoOs(
      wizard,
      [{ x: 3, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 2 }],
      [ogre],
      { movementMode: "withdraw" },
    );
    expect(withdrawOutOfReach.withdrawFirstSquareProtected).toBe(true);
    expect(withdrawOutOfReach.provokesAny).toBe(true);
    expect(withdrawOutOfReach.totalProvokingSteps).toBe(1);
    // Step 0 ((3,2)->(2,2)) was protected; Step 1 ((2,2)->(1,2)) provoked!
    expect(withdrawOutOfReach.provocations[0]?.stepIndex).toBe(1);
    expect(withdrawOutOfReach.provocations[0]?.fromSquare).toEqual({ x: 2, y: 2 });
    expect(withdrawOutOfReach.provocations[0]?.toSquare).toEqual({ x: 1, y: 2 });
    expect(withdrawOutOfReach.markers).toHaveLength(1);
    expect(withdrawOutOfReach.markers[0]?.stepIndex).toBe(1);

    // Withdrawing out of a 5-ft reach enemy's single threatened square is completely safe!
    const goblin = makeEnemy({ id: "goblin", x: 4, y: 2, size: "med", cmd: 14 });
    const safeWithdraw = previewMovementAoOs(
      wizard,
      [{ x: 3, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 2 }],
      [goblin],
      { movementMode: "withdraw" },
    );
    expect(safeWithdraw.withdrawFirstSquareProtected).toBe(true);
    expect(safeWithdraw.provokesAny).toBe(false);
    expect(safeWithdraw.markers).toEqual([]);

    // Invisible enemy STILL provokes on the first square of Withdraw (CRB p. 193: visible enemies only)
    const invisibleRogue = makeEnemy({ id: "inv-rogue", x: 4, y: 2, size: "med", invisible: true, cmd: 18 });
    const vsInvisible = previewMovementAoOs(
      wizard,
      [{ x: 3, y: 2 }, { x: 2, y: 2 }],
      [invisibleRogue],
      { movementMode: "withdraw" },
    );
    expect(vsInvisible.provokesAny).toBe(true);
    expect(vsInvisible.provocations[0]?.stepIndex).toBe(0);
  });

  it("enforces Combat Reflexes remaining AoO budgets, flat-footed suppression, single-AoO-per-enemy-per-move, and multi-foe Acrobatics DC", () => {
    const spentGuard = makeEnemy({ id: "spent", x: 2, y: 1, cmd: 18, aoosUsedThisRound: 1 });
    const reflexesGuard = makeEnemy({
      id: "reflexes",
      x: 2,
      y: 3,
      cmd: 20,
      hasCombatReflexes: true,
      dexMod: 3,
      aoosUsedThisRound: 1,
    });
    const flatFootedNoReflexes = makeEnemy({ id: "ff", x: 3, y: 1, cmd: 17, isFlatFooted: true });
    const flatFootedWithReflexes = makeEnemy({
      id: "ff-cr",
      x: 4,
      y: 3,
      cmd: 19,
      isFlatFooted: true,
      hasCombatReflexes: true,
      dexMod: 2,
    });

    expect(getRemainingAoOBudget(spentGuard)).toBe(0);
    expect(getRemainingAoOBudget(reflexesGuard)).toBe(3);
    expect(getRemainingAoOBudget(flatFootedNoReflexes)).toBe(0);
    expect(getRemainingAoOBudget(flatFootedWithReflexes)).toBe(3);

    // Path drags across x=1..5 on row y=2 (using coarse waypoints to also verify expansion)
    const mover = makeToken({ id: "scout", x: 1, y: 2 });
    expect(expandGridWaypoints([{ x: 1, y: 2 }, { x: 5, y: 2 }])).toHaveLength(5);

    const res = previewMovementAoOs(
      mover,
      [{ x: 1, y: 2 }, { x: 5, y: 2 }],
      [spentGuard, reflexesGuard, flatFootedNoReflexes, flatFootedWithReflexes],
    );

    // `spentGuard` (0 AoOs) and `flatFootedNoReflexes` (0 AoOs) NEVER provoke.
    // `reflexesGuard` threatens (1,2), (2,2), (3,2) -> provokes ONCE on step 0 ((1,2)->(2,2)) per CRB p. 181!
    // `flatFootedWithReflexes` threatens (3,2), (4,2), (5,2) -> provokes ONCE on step 2 ((3,2)->(4,2)), with +2 multi-foe Acrobatics DC!
    expect(res.totalAoOsProvoked).toBe(2);
    expect(res.provocations).toHaveLength(2);
    expect(res.provocations[0]?.enemies.map((e) => e.enemyId)).toEqual(["reflexes"]);
    expect(res.provocations[0]?.acrobaticsDc).toBe(20);
    expect(res.provocations[1]?.enemies.map((e) => e.enemyId)).toEqual(["ff-cr"]);
    expect(res.provocations[1]?.acrobaticsDc).toBe(21); // CMD 19 + 2 for 2nd opponent (CRB p. 87)
    expect(res.remainingAoOBudgetByEnemy.reflexes).toBe(2);
    expect(res.remainingAoOBudgetByEnemy["ff-cr"]).toBe(2);
  });

  it("handles polearm closing AoOs (10 ft -> 5 ft provokes; 5 ft dead zone -> 10 ft does not) and wall Cover blocking AoOs", () => {
    const pikeman = makeEnemy({ id: "pikeman", x: 4, y: 2, isReachWeapon: true, cmd: 19 });

    // Closing from 10 ft (2,2) into 5 ft dead zone (3,2) leaves threatened square (2,2) -> PROVOKES!
    const closing = previewMovementAoOs(
      makeToken({ id: "fighter", x: 2, y: 2 }),
      [{ x: 2, y: 2 }, { x: 3, y: 2 }],
      [pikeman],
    );
    expect(closing.provokesAny).toBe(true);

    // Stepping from 5 ft dead zone (3,2) to (2,2) leaves UNTHREATENED dead zone -> ZERO AoOs!
    const leavingDeadZone = previewMovementAoOs(
      makeToken({ id: "fighter", x: 3, y: 2 }),
      [{ x: 3, y: 2 }, { x: 2, y: 2 }],
      [pikeman],
    );
    expect(leavingDeadZone.provokesAny).toBe(false);

    // Wall Cover between enemy and mover blocks melee AoO (CRB p. 195)
    const walledGuard = makeEnemy({ id: "walled", x: 3, y: 2, cmd: 18 });
    const wallBetween: WallSegment[] = [{ id: "wall", x1: 3, y1: 1, x2: 3, y2: 4 }];
    const blockedByWall = previewMovementAoOs(
      makeToken({ id: "mover", x: 2, y: 2 }),
      [{ x: 2, y: 2 }, { x: 1, y: 2 }],
      [walledGuard],
      { walls: wallBetween },
    );
    expect(blockedByWall.provokesAny).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  5. Progressive Disclosure & Opt-In Hover/Drag Gating                      */
/* -------------------------------------------------------------------------- */

describe("buildTacticalOverlayFrame & renderTacticalOverlayPlan — Opt-In & Zero Clutter Gating", () => {
  it("defaults tacticalOverlaysEnabled to false and emits ZERO canvas primitives while keeping silent Stage-5 predicates", () => {
    expect(DEFAULT_TACTICAL_OVERLAY_SETTINGS.tacticalOverlaysEnabled).toBe(false);

    const fighter = makeToken({ id: "fighter", x: 1, y: 2 });
    const rogue = makeToken({ id: "rogue", x: 3, y: 2 });
    const goblin = makeEnemy({ id: "goblin", x: 2, y: 2 });

    const flanking = evaluateFlanking(fighter, goblin, [rogue]);
    const reach = computeReachRing(fighter);
    const aoo = previewMovementAoOs(fighter, [{ x: 1, y: 2 }, { x: 0, y: 2 }], [goblin]);

    // Default settings (disabled): ZERO visual lines/polygons/chevrons even during hover or drag!
    const disabledFrame = buildTacticalOverlayFrame(
      undefined,
      { mode: "hover", hoveredTokenId: "fighter", targetTokenId: "goblin" },
      { flanking, reach, movementAoO: aoo },
    );
    expect(disabledFrame.visible).toBe(false);
    expect(disabledFrame.suppressedReason).toBe("disabled-by-default");
    expect(disabledFrame.lines).toEqual([]);
    expect(disabledFrame.polygons).toEqual([]);
    expect(disabledFrame.chevrons).toEqual([]);
    expect(disabledFrame.badges).toEqual([]);
    // Silent background Stage-5 predicate flag STILL available!
    expect(disabledFrame.predicateOptions).toContain("attack:flanking");

    const { graphics, calls } = makeMockGraphics();
    renderTacticalOverlayPlan(graphics, disabledFrame);
    expect(calls.clear).toHaveBeenCalledTimes(1);
    expect(calls.drawPolygon).not.toHaveBeenCalled();
    expect(calls.lineTo).not.toHaveBeenCalled();
  });

  it("NEVER paints permanent overlays when idle even after opting in; renders strictly on hover or drag", () => {
    const fighter = makeToken({ id: "fighter", x: 1, y: 2, isReachWeapon: true });
    const rogue = makeToken({ id: "rogue", x: 4, y: 2 });
    const goblin = makeEnemy({ id: "goblin", x: 3, y: 2, cmd: 16 });

    const flanking = evaluateFlanking(fighter, goblin, [rogue]);
    const reach = computeReachRing(fighter);
    const aoo = previewMovementAoOs(
      makeToken({ id: "scout", x: 2, y: 2 }),
      [{ x: 2, y: 2 }, { x: 1, y: 2 }],
      [goblin],
    );

    const enabled = { tacticalOverlaysEnabled: true };

    // Idle mode -> ZERO permanent clutter on the battlemap!
    const idleFrame = buildTacticalOverlayFrame(enabled, { mode: "idle" }, { flanking, reach, movementAoO: aoo });
    expect(idleFrame.visible).toBe(false);
    expect(idleFrame.suppressedReason).toBe("idle-no-hover-or-drag");
    expect(idleFrame.lines).toEqual([]);
    expect(idleFrame.polygons).toEqual([]);
    expect(idleFrame.chevrons).toEqual([]);

    // Hover mode -> renders reach ring & active flanking line ONLY (no drag AoO chevrons)
    const hoverFrame = buildTacticalOverlayFrame(
      enabled,
      { mode: "hover", hoveredTokenId: "fighter", targetTokenId: "goblin" },
      { flanking, reach, movementAoO: aoo },
    );
    expect(hoverFrame.visible).toBe(true);
    expect(hoverFrame.polygons.length).toBeGreaterThan(0);
    expect(hoverFrame.lines).toHaveLength(1);
    expect(hoverFrame.chevrons).toEqual([]);

    // Drag mode -> renders ONLY minimal red-chevron AoO markers along dragged path (no reach polygons)
    const dragFrame = buildTacticalOverlayFrame(
      enabled,
      { mode: "drag", draggedTokenId: "scout" },
      { reach, movementAoO: aoo },
    );
    expect(dragFrame.visible).toBe(true);
    expect(dragFrame.polygons).toEqual([]);
    expect(dragFrame.chevrons).toHaveLength(1);
    expect(dragFrame.chevrons[0]?.kind).toBe("aoo-chevron");

    // PIXI adapter paints when visible
    const { graphics, calls } = makeMockGraphics();
    renderTacticalOverlayPlan(graphics, hoverFrame);
    expect(calls.clear).toHaveBeenCalledTimes(1);
    expect(calls.drawPolygon).toHaveBeenCalled();
    expect(calls.lineTo).toHaveBeenCalled();

    const dragMock = makeMockGraphics();
    renderTacticalOverlayPlan(dragMock.graphics, dragFrame);
    expect(dragMock.calls.clear).toHaveBeenCalledTimes(1);
    expect(dragMock.calls.drawPolygon).not.toHaveBeenCalled();
    expect(dragMock.calls.lineTo).toHaveBeenCalledTimes(2); // 2 chevron arms
  });
});
