import { describe, expect, it } from "vitest";

import {
  buildAfkHoldParkFlag,
  buildCombatantAoOPips,
  buildDelayParkFlag,
  buildReadyParkFlag,
  computeActFromDelayPlan,
  computeRunHeldTurnPlan,
  computeTurnStartStanceCleanup,
  findDefeatedTargetsToClear,
  getUnresolvedHeldCombatants,
  isCombatantRound1FlatFooted,
  resolveNextTurnWithReturnPointer,
  type CombatTrackerSnapshot,
} from "../../module/ux-next/apps/combat-tracker-state";
import {
  buildTurnStartStripContext,
  evaluateRageDropHazard,
} from "../../module/ux-next/apps/turn-start-strip";
import { buildTargetCombatProfileFromToken } from "../../module/combat-next/target-defense-adapter";

describe("Anticipatory UX Phase 2 — Round-1 Flat-Footed & AoO Pips Privacy", () => {
  it("flags unacted Round-1 combatants as flat-footed and hides NPC Uncanny Dodge from players", () => {
    const npcRogue = {
      hasActed: false,
      surpriseOverrideCleared: false,
      hasUncannyDodge: true,
      isOwner: false,
      hasPlayerOwner: false,
      defeated: false,
    };
    // GM knows NPC has Uncanny Dodge -> not FF
    expect(isCombatantRound1FlatFooted({ started: true, round: 1 }, npcRogue, { privacyMode: "gm" })).toBe(false);
    // Player client NEVER learns NPC has Uncanny Dodge -> still shows FF pill
    expect(isCombatantRound1FlatFooted({ started: true, round: 1 }, npcRogue, { privacyMode: "player" })).toBe(true);
    // Round 2 or after acting -> never FF
    expect(isCombatantRound1FlatFooted({ started: true, round: 2 }, npcRogue, { privacyMode: "player" })).toBe(false);
    expect(isCombatantRound1FlatFooted({ started: true, round: 1 }, { ...npcRogue, hasActed: true }, { privacyMode: "player" })).toBe(false);

    // Live target-defense-adapter integration for Round-1 FF
    const tok = {
      id: "tok-gob",
      name: "Goblin",
      combatant: {
        defeated: false,
        combat: { started: true, round: 1 },
        flags: { "pf1-next": { hasActed: false } },
      },
      actor: {
        id: "act-gob",
        name: "Goblin",
        statuses: new Set<string>(),
        items: [],
        system: { attributes: { ac: { normal: { total: 16 }, touch: { total: 13 }, flatFooted: { total: 13 } }, cmd: { total: 12, flatFootedTotal: 10 }, conditions: {} } },
      },
    };
    const profile = buildTargetCombatProfileFromToken(tok);
    expect(profile?.isFlatFooted).toBe(true);
    expect(profile?.denyDexCauses?.has("flatFooted")).toBe(true);
  });

  it("enforces privacy-safe AoO pips and zero idle clutter", () => {
    // Non-Combat-Reflexes PC with 0 AoOs used -> hidden at rest
    expect(buildCombatantAoOPips({ isOwner: true, hasCombatReflexes: false, dexMod: 2, aoosUsed: 0 }).visible).toBe(false);
    // Combat Reflexes PC -> shows full capacity
    const crVm = buildCombatantAoOPips({ isOwner: true, hasCombatReflexes: true, dexMod: 3, aoosUsed: 1 });
    expect(crVm).toEqual({ visible: true, totalCapacity: 4, usedCount: 1, remainingCount: 3, redacted: false });
    // Non-owned NPC with Combat Reflexes on player client: NEVER reveals capacity!
    const npcHidden = buildCombatantAoOPips({ isOwner: false, hasPlayerOwner: false, hasCombatReflexes: true, dexMod: 4, aoosUsed: 0 }, { isGM: false });
    expect(npcHidden.visible).toBe(false);
    expect(npcHidden.totalCapacity).toBeNull();
    const npcSpent = buildCombatantAoOPips({ isOwner: false, hasPlayerOwner: false, hasCombatReflexes: true, dexMod: 4, aoosUsed: 2 }, { isGM: false });
    expect(npcSpent).toEqual({ visible: true, totalCapacity: null, usedCount: 1, remainingCount: null, redacted: true });
  });
});

describe("Anticipatory UX Phase 2 — PF1e RAW Delay vs. GM AFK Hold Turn", () => {
  const baseSnapshot: CombatTrackerSnapshot = {
    started: true,
    round: 2,
    turn: 1,
    combatants: [
      { id: "c-valeros", name: "Valeros", initiative: 18 },
      { id: "c-orc", name: "Orc", initiative: 14 },
      { id: "c-seoni", name: "Seoni", initiative: 10 },
    ],
  };

  it("permanently updates initiative when acting from PF1e RAW Delay", () => {
    const delayed = buildDelayParkFlag(baseSnapshot.combatants[0]!, 2);
    expect(delayed.kind).toBe("delay");
    expect(delayed.deferredTurnStart).toBe(false);

    const delayedSnapshot: CombatTrackerSnapshot = {
      ...baseSnapshot,
      combatants: [
        { ...baseSnapshot.combatants[0]!, turnPark: delayed },
        baseSnapshot.combatants[1]!,
        baseSnapshot.combatants[2]!,
      ],
    };
    const plan = computeActFromDelayPlan(delayedSnapshot, "c-valeros", "after");
    expect(plan).not.toBeNull();
    expect(plan?.newInitiative).toBe(13.99);
    expect(plan?.logMessage).toContain("Valeros acts from Delay");

    const ready = buildReadyParkFlag(baseSnapshot.combatants[2]!, 2, "When the orc charges");
    expect(ready.kind).toBe("ready");
    expect(ready.triggerText).toBe("When the orc charges");
  });

  it("preserves original initiative and jumps back via resumeAfterHeld pointer for GM AFK Hold Turn", () => {
    const holdFlag = buildAfkHoldParkFlag(baseSnapshot.combatants[0]!, 2);
    expect(holdFlag.kind).toBe("hold");
    expect(holdFlag.deferredTurnStart).toBe(true);

    const heldSnapshot: CombatTrackerSnapshot = {
      ...baseSnapshot,
      turn: 1, // Currently Orc's turn (init 14)
      combatants: [
        { ...baseSnapshot.combatants[0]!, turnPark: holdFlag },
        baseSnapshot.combatants[1]!,
        baseSnapshot.combatants[2]!,
      ],
    };

    expect(getUnresolvedHeldCombatants(heldSnapshot).map((c) => c.id)).toEqual(["c-valeros"]);

    // Returning player clicks Run Held Turn -> records resumeAfterHeld = Orc, runs deferred turn start
    const runPlan = computeRunHeldTurnPlan(heldSnapshot, "c-valeros");
    expect(runPlan).toEqual({
      targetCombatantId: "c-valeros",
      resumeAfterHeld: { combatantId: "c-orc", round: 2 },
      runDeferredTurnStart: true,
    });

    // When Valeros finishes his held turn, nextTurn jumps straight back to Orc (init 14) instead of advancing to Seoni
    const afterValeros: CombatTrackerSnapshot = {
      ...baseSnapshot,
      turn: 0,
      resumeAfterHeld: runPlan!.resumeAfterHeld,
    };
    const nextRes = resolveNextTurnWithReturnPointer(afterValeros);
    expect(nextRes).toEqual({
      action: "resume-held-pointer",
      nextCombatantId: "c-orc",
      clearResumePointer: true,
    });
  });
});

describe("Anticipatory UX Phase 2 — Stance Cleanup, Dead-Target Hygiene, Turn-Start Strip & Rage Guard", () => {
  it("clears only 1-round stances and clears only defeated/dead targets (never unconscious)", () => {
    const cleaned = computeTurnStartStanceCleanup([
      "self:mode:power-attack",
      "self:mode:charge",
      "self:mode:lunge",
      "self:mode:rage",
      "self:mode:fighting-defensively",
    ]);
    expect(cleaned.clearedModes).toEqual(["self:mode:charge", "self:mode:lunge", "self:mode:fighting-defensively"]);
    expect(cleaned.remainingModes).toEqual(["self:mode:power-attack", "self:mode:rage"]);

    const toClear = findDefeatedTargetsToClear([
      { id: "t-dead", name: "Dead Goblin", statuses: new Set(["dead"]) },
      { id: "t-defeated", name: "Defeated Orc", defeated: true },
      { id: "t-ko", name: "Unconscious Bandit", defeated: false, statuses: new Set(["unconscious", "prone"]) },
      { id: "t-alive", name: "Healthy Ogre", defeated: false, statuses: new Set() },
    ]);
    expect(toClear.map((t) => t.id)).toEqual(["t-dead", "t-defeated"]);
  });

  it("renders Turn-Start Action Strip only when mandatory triggers exist and enforces NPC privacy", () => {
    const healthy = buildTurnStartStripContext({
      id: "pc-1", name: "Valeros", isOwner: true, hasPlayerOwner: true, hp: 30, maxHp: 30,
    });
    expect(healthy.shouldDisplay).toBe(false);

    const dyingBleeding = buildTurnStartStripContext({
      id: "pc-2",
      name: "Merisiel",
      isOwner: true,
      hasPlayerOwner: true,
      hp: -3,
      maxHp: 24,
      bleedFormula: "1d4",
      fastHealing: 2,
      regeneration: 5,
      regenerationSuppressed: true,
      regenerationSuppressedReason: "Fire damage",
      concentrationEffects: [{ id: "e1", name: "Silent Image" }],
    });
    expect(dyingBleeding.shouldDisplay).toBe(true);
    expect(dyingBleeding.prompts.map((p) => p.kind)).toEqual([
      "stabilize",
      "bleed",
      "fast-healing",
      "regeneration-suppressed",
      "concentration",
    ]);

    // NPC with regeneration MUST NOT display to non-GM player clients
    const npcToPlayer = buildTurnStartStripContext(
      { id: "npc-troll", name: "Troll", isOwner: false, hasPlayerOwner: false, hp: 40, maxHp: 63, regeneration: 5 },
      { isGM: false },
    );
    expect(npcToPlayer.shouldDisplay).toBe(false);
    const npcToGm = buildTurnStartStripContext(
      { id: "npc-troll", name: "Troll", isOwner: false, hasPlayerOwner: false, hp: 40, maxHp: 63, regeneration: 5 },
      { isGM: true },
    );
    expect(npcToGm.shouldDisplay).toBe(true);
  });

  it("detects Core Barbarian rage-drop lethality while leaving Unchained Barbarian safe", () => {
    const lethalCore = evaluateRageDropHazard({ currentHp: 10, barbarianLevel: 6, isUnchainedBarbarian: false });
    expect(lethalCore.hazardous).toBe(true);
    expect(lethalCore.hpLoss).toBe(12);
    expect(lethalCore.projectedHp).toBe(-2);

    const safeCore = evaluateRageDropHazard({ currentHp: 25, barbarianLevel: 6, isUnchainedBarbarian: false });
    expect(safeCore.hazardous).toBe(false);

    const unchained = evaluateRageDropHazard({ currentHp: 10, barbarianLevel: 6, isUnchainedBarbarian: true });
    expect(unchained.hazardous).toBe(false);
    expect(unchained.hpLoss).toBe(0);
  });
});
