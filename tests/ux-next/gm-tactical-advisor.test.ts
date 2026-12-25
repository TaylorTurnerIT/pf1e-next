/**
 * GM-Only Live Tactical Advisor & Combat Belief Integration Tests.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { importEngineBuildToPF1NextActor } from "../../module/compat/roguelike-bridge";
import {
  TACTICAL_BELIEF_FLAG_KEY,
  adviseLiveEncounterStrategy,
  adviseLiveNpcAoo,
  adviseLiveNpcTurn,
  clearCachedBeliefBoards,
  observeChatMessageForBeliefs,
  type TacticalRuntimeLike,
} from "../../module/ux-next/apps/gm-tactical-advisor";
import {
  createNpcCompactActionHandlers,
  prepareNpcCompactContext,
} from "../../module/ux-next/sheets/npc-compact-sheet";
import {
  GmTacticalPreviewController,
  type GmTacticalPreviewRuntimeLike,
} from "../../module/ux-next/canvas/gm-tactical-preview-controller";
import { preparePartyMonitorContext } from "../../module/ux-next/apps/party-monitor";

function makeLiveRuntime(isGM: boolean): {
  runtime: TacticalRuntimeLike;
  savedFlags: Record<string, unknown>;
} {
  const savedFlags: Record<string, unknown> = {};
  const pcFighter = importEngineBuildToPF1NextActor({
    build_id: "pc_fighter",
    name: "Valeros",
    level: 6,
    race: "Human",
    class_levels: { fighter: 6 },
    base_abilities: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    items: [{ name: "Full Plate", slot: "armor", armor_weight: "heavy" }],
  });
  const pcWizard = importEngineBuildToPF1NextActor({
    build_id: "pc_wizard",
    name: "Ezren",
    level: 6,
    race: "Human",
    class_levels: { wizard: 6 },
    base_abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 12, cha: 10 },
  });
  const npcBruiser = importEngineBuildToPF1NextActor(
    {
      build_id: "npc_orc",
      name: "Orc Champion",
      level: 5,
      race: "Orc",
      class_levels: { fighter: 5 },
      base_abilities: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 8 },
    },
    { actorType: "npc" },
  );
  const npcFlanker = importEngineBuildToPF1NextActor(
    {
      build_id: "npc_rogue",
      name: "Goblin Cutthroat",
      level: 5,
      race: "Goblin",
      class_levels: { rogue: 5 },
      base_abilities: { str: 10, dex: 18, con: 12, int: 12, wis: 10, cha: 10 },
    },
    { actorType: "npc" },
  );

  // Place tokens on a large 80x80 scene around (40, 40) to test bounding-box normalization!
  const runtime: TacticalRuntimeLike = {
    game: {
      user: { isGM },
      combat: {
        id: "combat-live-1",
        round: 1,
        turn: 0,
        combatant: { tokenId: "tok-npc-1", actorId: npcBruiser._id },
        combatants: [
          { id: "c1", tokenId: "tok-npc-1", actorId: npcBruiser._id, initiative: 18 },
          { id: "c2", tokenId: "tok-npc-2", actorId: npcFlanker._id, initiative: 14 },
          { id: "c3", tokenId: "tok-pc-1", actorId: pcFighter._id, initiative: 12 },
          { id: "c4", tokenId: "tok-pc-2", actorId: pcWizard._id, initiative: 10 },
        ],
        getFlag: (_scope, key) => savedFlags[key],
        setFlag: async (_scope, key, val) => {
          savedFlags[key] = val;
        },
      },
    },
    canvas: {
      grid: { size: 100 },
      scene: {
        id: "scene-dungeon-1",
        grid: { size: 100 },
        walls: [
          // Wall segment north of combat area
          { id: "w1", c: [3800, 3800, 4500, 3800], move: 20, door: 0, ds: 0 },
        ],
      },
      tokens: {
        placeables: [
          {
            id: "tok-pc-1",
            name: "Valeros",
            x: 4200,
            y: 4100,
            document: { id: "tok-pc-1", name: "Valeros", x: 4200, y: 4100, elevation: 0, disposition: 1, actorId: pcFighter._id },
            actor: { ...pcFighter, id: pcFighter._id, type: "character", hasPlayerOwner: true },
          },
          {
            id: "tok-pc-2",
            name: "Ezren",
            x: 4000,
            y: 4100,
            document: { id: "tok-pc-2", name: "Ezren", x: 4000, y: 4100, elevation: 0, disposition: 1, actorId: pcWizard._id },
            actor: { ...pcWizard, id: pcWizard._id, type: "character", hasPlayerOwner: true },
          },
          {
            id: "tok-npc-1",
            name: "Orc Champion",
            x: 4100,
            y: 4100,
            document: { id: "tok-npc-1", name: "Orc Champion", x: 4100, y: 4100, elevation: 0, disposition: -1, actorId: npcBruiser._id },
            actor: { ...npcBruiser, id: npcBruiser._id, type: "npc", hasPlayerOwner: false },
          },
          {
            id: "tok-npc-2",
            name: "Goblin Cutthroat",
            x: 4100,
            y: 4300,
            document: { id: "tok-npc-2", name: "Goblin Cutthroat", x: 4100, y: 4300, elevation: 0, disposition: -1, actorId: npcFlanker._id },
            actor: { ...npcFlanker, id: npcFlanker._id, type: "npc", hasPlayerOwner: false },
          },
        ],
      },
    },
  };

  return { runtime, savedFlags };
}

describe("GM Tactical Advisor Live Integration", () => {
  beforeEach(() => {
    clearCachedBeliefBoards();
  });

  it("enforces strict GM-only privacy across all advisory entry points", () => {
    const { runtime } = makeLiveRuntime(false);
    expect(adviseLiveNpcTurn(runtime)).toBeNull();
    expect(adviseLiveEncounterStrategy(runtime)).toBeNull();
    expect(adviseLiveNpcAoo(runtime, "tok-npc-1", "tok-pc-1")).toBeNull();
    expect(observeChatMessageForBeliefs({ flags: { "pf1-next": { type: "strike", attacks: [{ total: 20, hit: true }] } } }, runtime)).toBe(0);
  });

  it("produces turn advice on a large 80x80 scene with world-coordinate previews and respects GM overrides", () => {
    const { runtime } = makeLiveRuntime(true);
    const normal = adviseLiveNpcTurn(runtime, { tokenId: "tok-npc-1", beliefMode: "blind" });
    expect(normal).not.toBeNull();
    expect(normal!.hasCandidates).toBe(true);
    expect(normal!.previews[0]!.dest[0]).toBeGreaterThanOrEqual(32);
    expect(normal!.previews[0]!.dest[1]).toBeGreaterThanOrEqual(32);
    expect(normal!.isBlindBelief).toBe(true);

    const retreat = adviseLiveNpcTurn(runtime, { tokenId: "tok-npc-1", overrideMode: "retreat", beliefMode: "blind" });
    expect(retreat!.isRetreatOverride).toBe(true);
    expect(retreat!.candidates[0]!.actionKind).toBe("retreat");
  });

  it("ingests resolved chat cards into BeliefBoardV2 and persists snapshots to combat flags", () => {
    const { runtime, savedFlags } = makeLiveRuntime(true);
    const ingested = observeChatMessageForBeliefs(
      {
        speaker: { token: "tok-npc-1" },
        flags: {
          "pf1-next": {
            type: "strike",
            targetTokenId: "tok-pc-1",
            label: "Longsword",
            attacks: [{ total: 21, d20: 10, hit: false, isTouch: false }],
          },
        },
      },
      runtime,
    );
    expect(ingested).toBe(1);
    expect(savedFlags[TACTICAL_BELIEF_FLAG_KEY]).toBeDefined();

    const advice = adviseLiveNpcTurn(runtime, { tokenId: "tok-npc-1", beliefMode: "blind" });
    const valerosBelief = advice!.beliefs.find((b) => b.targetName === "Valeros");
    expect(valerosBelief?.summary).toContain("AC=[22,");
  });

  it("provides selective AoO advice and wires cleanly into NPC Compact Sheet & Party Monitor view models", () => {
    const { runtime } = makeLiveRuntime(true);
    const aoo = adviseLiveNpcAoo(runtime, "tok-npc-1", "tok-pc-1", "blind");
    expect(aoo).not.toBeNull();
    expect(typeof aoo!.shouldTakeAoo).toBe("boolean");

    const advice = adviseLiveNpcTurn(runtime, { tokenId: "tok-npc-1", beliefMode: "blind" });
    const npcCtx = prepareNpcCompactContext({
      actor: { id: "npc-1", name: "Orc Champion", cr: 5, hp: { current: 50, max: 50 } },
      tacticalAdvice: advice,
    });
    expect(npcCtx.hasTacticalAdvice).toBe(true);
    expect(npcCtx.hasTacticsOrStats).toBe(true);
    expect(npcCtx.tacticsDefaultOpen).toBe(false);

    const onOverride = vi.fn();
    const onBelief = vi.fn();
    const onRefresh = vi.fn();
    const handlers = createNpcCompactActionHandlers({
      onSetTacticalOverride: onOverride,
      onSetTacticalBeliefMode: onBelief,
      onRefreshTacticalAdvice: onRefresh,
    });
    handlers["set-npc-tactical-override"]!({}, { dataset: { mode: "reckless" } });
    handlers["set-npc-tactical-belief"]!({}, { dataset: { mode: "omniscient" } });
    handlers["refresh-npc-tactical-advice"]!({}, {});
    expect(onOverride).toHaveBeenCalledWith({ mode: "reckless" });
    expect(onBelief).toHaveBeenCalledWith({ mode: "omniscient" });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    const brief = adviseLiveEncounterStrategy(runtime, { beliefMode: "blind" });
    expect(brief).not.toBeNull();
    expect(brief!.openingSequence.length).toBe(2);

    const pmCtx = preparePartyMonitorContext({
      members: [
        {
          id: "pc-1",
          name: "Valeros",
          level: 6,
          hp: { current: 64, max: 64 },
          ac: 23,
          touchAc: 12,
          flatFootedAc: 22,
          saves: { fort: 8, ref: 4, will: 3 },
          skills: { perception: 6, senseMotive: 2 },
        },
      ],
      viewerIsGm: true,
      activeTab: "tuner",
      encounterName: "Dungeon Gate",
      encounterMonsters: [{ id: "m1", name: "Orc Champion", cr: 5, hp: 50, ac: 18, attackBonus: 10, dpr: 15, saves: { fort: 7, ref: 3, will: 2 } }],
      encounterStrategyBrief: brief,
    });
    expect(pmCtx.encounterTuner?.hasStrategyBrief).toBe(true);
    expect(pmCtx.encounterTuner?.strategyBrief?.openingSequence.length).toBe(2);
  });

  it("renders GM-only hover PixiJS canvas previews (path, dest, AoE, target line) and clears cleanly", () => {
    const makeMockPixi = () => {
      const drawnRects: number[][] = [];
      const drawnLines: number[][] = [];
      const children: unknown[] = [];
      return {
        drawnRects,
        drawnLines,
        children,
        factory: {
          createContainer: () => ({
            visible: false,
            children,
            addChild: (...items: unknown[]) => { children.push(...items); },
            destroy: vi.fn(),
          }),
          createGraphics: () => ({
            clear: vi.fn(),
            rect: (x: number, y: number, w: number, h: number) => { drawnRects.push([x, y, w, h]); },
            fill: vi.fn(),
            stroke: vi.fn(),
            moveTo: (x: number, y: number) => { drawnLines.push([x, y]); },
            lineTo: (x: number, y: number) => { drawnLines.push([x, y]); },
          }),
          createText: (text: string) => ({
            text,
            visible: false,
            x: 0,
            y: 0,
            anchor: { set: vi.fn() },
          }),
        },
      };
    };

    const preview = {
      actorUid: 10,
      actorTokenId: "tok-npc-1",
      dest: [6, 4] as const,
      destZ: 3,
      movePath: [[2, 4], [4, 4], [6, 4]] as const,
      targetUid: 1,
      targetTokenId: "tok-pc-1",
      aoeCenter: [8, 4] as const,
      aoeTiles: [[7, 4], [8, 4], [9, 4]] as const,
      pathAoos: 1,
    };

    // Player client is strictly blocked
    const playerMock = makeMockPixi();
    const playerCtrl = new GmTacticalPreviewController(
      { game: { user: { isGM: false } }, canvas: { interface: { addChild: vi.fn() } } } as GmTacticalPreviewRuntimeLike,
      { pixiFactory: playerMock.factory },
    );
    expect(playerCtrl.showPreview(preview)).toBe(false);
    expect(playerCtrl.isMounted).toBe(false);

    // GM client mounts once, draws AoE + path + dest + target line, and clears immediately
    const gmMock = makeMockPixi();
    const addChild = vi.fn();
    const removeChild = vi.fn();
    const gmCtrl = new GmTacticalPreviewController(
      {
        game: { user: { isGM: true } },
        canvas: {
          grid: { size: 100 },
          interface: { addChild, removeChild },
          tokens: {
            placeables: [
              { id: "tok-pc-1", document: { id: "tok-pc-1", x: 800, y: 400, width: 1, height: 1 } },
            ],
          },
        },
      },
      { pixiFactory: gmMock.factory },
    );
    expect(gmCtrl.showPreview(preview, { label: "AoE Breath", footprintSq: 2 })).toBe(true);
    expect(gmCtrl.isMounted).toBe(true);
    expect(gmCtrl.isVisible).toBe(true);
    expect(gmCtrl.drawCount).toBe(1);
    expect(gmMock.drawnRects.length).toBeGreaterThanOrEqual(5); // 3 AoE + center + waypoint + dest
    expect(gmMock.drawnLines.length).toBeGreaterThan(2); // move path + dashed target line
    expect(gmCtrl.activeLabelTexts).toContain("AoE Breath · 15 ft aloft · 1 AoO");
    expect(gmCtrl.activeLabelTexts).toContain("AoE Center");

    gmCtrl.clearPreview();
    expect(gmCtrl.isVisible).toBe(false);
    expect(gmCtrl.activeLabelTexts).toEqual([]);

    gmCtrl.teardown();
    expect(gmCtrl.isMounted).toBe(false);
    expect(removeChild).toHaveBeenCalledTimes(1);
  });
});
