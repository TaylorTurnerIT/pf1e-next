/**
 * GM-Only Live Tactical Advisor & Combat Belief Coordinator (`module/ux-next/apps/gm-tactical-advisor.ts`).
 *
 * Connects the pure-TS `V2TacticalController` + `BeliefBoardV2` + `buildEncounterStrategyBrief`
 * to live Foundry VTT v14 scenes, walls, tokens, combatants, and chat messages while staying
 * 100% testable headlessly in Vitest (runtime passed as a lightweight structural interface).
 *
 * Non-negotiable invariants:
 * - Strictly GM-only: non-GM callers receive `null` / no-op.
 * - Strictly advisory: never auto-moves tokens, never auto-rolls dice.
 * - Bounding-box normalization: shifts large Foundry maps (e.g. 100x100) into a local
 *   padded coordinate window around active combatants, then maps results back to exact scene
 *   grid coordinates so turn evaluation stays fast (< 10 ms).
 */

import {
  BeliefBoardV2,
  IncrementalThreatGrid,
  TacticalBattleMap,
  V2TacticalController,
  buildEncounterStrategyBrief,
  buildLiveTacticalUnit,
  translateFoundryRollToCombatEvents,
  type BeliefBoardMode,
  type EncounterStrategyBrief,
  type SerializedBeliefBoardV2,
  type TacticalCanvasPreview,
  type TacticalCombatEvent,
  type TacticalDecisionReceipt,
  type TacticalOverrideMode,
  type TacticalUnit,
} from "../../combat-next/tactical-ai/index";
import { adaptFoundryWallsToSegments, type FoundryWallDocLike } from "../canvas/scene-wall-adapter";

export const TACTICAL_BELIEF_FLAG_KEY = "tacticalBeliefs" as const;

/* -------------------------------------------------------------------------- */
/*  Lightweight Structural Foundry Runtime Contracts (Zero Globals)           */
/* -------------------------------------------------------------------------- */

export interface TacticalRuntimeTokenLike {
  readonly id?: string;
  readonly name?: string;
  readonly x?: number;
  readonly y?: number;
  readonly document?: {
    readonly id?: string;
    readonly name?: string;
    readonly x?: number;
    readonly y?: number;
    readonly elevation?: number;
    readonly disposition?: number;
    readonly hidden?: boolean;
    readonly actorId?: string;
  };
  readonly actor?: Record<string, unknown> & {
    readonly id?: string;
    readonly name?: string;
    readonly type?: string;
    readonly hasPlayerOwner?: boolean;
    readonly statuses?: Iterable<string>;
    readonly toObject?: () => Record<string, unknown>;
  };
}

export interface TacticalRuntimeCombatLike {
  readonly id?: string;
  readonly round?: number;
  readonly turn?: number;
  readonly combatant?: { readonly tokenId?: string; readonly actorId?: string } | null;
  readonly combatants?: Iterable<{
    readonly id?: string;
    readonly tokenId?: string;
    readonly actorId?: string;
    readonly initiative?: number | null;
    readonly defeated?: boolean;
    readonly actor?: TacticalRuntimeTokenLike["actor"];
    readonly token?: TacticalRuntimeTokenLike["document"] & { readonly object?: TacticalRuntimeTokenLike };
  }>;
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  readonly getFlag?: (scope: string, key: string) => unknown;
  readonly setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
}

export interface TacticalRuntimeLike {
  readonly game?: {
    readonly user?: { readonly isGM?: boolean };
    readonly combat?: TacticalRuntimeCombatLike | null;
    readonly scenes?: { readonly active?: { readonly grid?: { readonly size?: number }; readonly walls?: Iterable<FoundryWallDocLike> } | null };
  };
  readonly canvas?: {
    readonly grid?: { readonly size?: number };
    readonly scene?: {
      readonly id?: string;
      readonly grid?: { readonly size?: number };
      readonly walls?: Iterable<FoundryWallDocLike>;
    } | null;
    readonly tokens?: { readonly placeables?: readonly TacticalRuntimeTokenLike[] };
  };
}

/* -------------------------------------------------------------------------- */
/*  GM Advisor View Models                                                    */
/* -------------------------------------------------------------------------- */

export interface TacticalAdviceCandidateView {
  readonly index: number;
  readonly actionKind: string;
  readonly actionDesc: string;
  readonly totalScore: string;
  readonly hpSwing: string;
  readonly threatCost: string;
  readonly coordBonus: string;
  readonly voiBonus: string;
  readonly destLabel: string;
  readonly preview: TacticalCanvasPreview | null;
}

export interface TacticalBeliefRowView {
  readonly targetName: string;
  readonly summary: string;
}

export interface GmTacticalAdviceView {
  readonly actorId: string;
  readonly actorTokenId: string | null;
  readonly actorName: string;
  readonly roundNum: number;
  readonly overrideMode: TacticalOverrideMode;
  readonly beliefMode: BeliefBoardMode;
  readonly doctrine: string;
  readonly role: string;
  readonly recommendedAction: string;
  readonly latencyLabel: string;
  readonly candidates: readonly TacticalAdviceCandidateView[];
  readonly hasCandidates: boolean;
  readonly beliefs: readonly TacticalBeliefRowView[];
  readonly hasBeliefs: boolean;
  readonly recentTmsEvents: readonly string[];
  readonly hasRecentTmsEvents: boolean;
  readonly unmodeledAbilities: readonly string[];
  readonly hasUnmodeledAbilities: boolean;
  readonly isNormalOverride: boolean;
  readonly isRecklessOverride: boolean;
  readonly isCautiousOverride: boolean;
  readonly isRetreatOverride: boolean;
  readonly isRealisticBelief: boolean;
  readonly isBlindBelief: boolean;
  readonly isOmniscientBelief: boolean;
  readonly receipt: TacticalDecisionReceipt;
  readonly previews: readonly TacticalCanvasPreview[];
}

export interface ExtractedSceneTacticalState {
  readonly bmap: TacticalBattleMap;
  readonly units: readonly TacticalUnit[];
  readonly originX: number;
  readonly originY: number;
  readonly tokenIdToUid: ReadonlyMap<string, number>;
  readonly actorIdToUid: ReadonlyMap<string, number>;
  readonly roundNum: number;
  readonly pendingAllyUids: ReadonlySet<number>;
}

/* -------------------------------------------------------------------------- */
/*  Belief Board Store (In-Memory + Foundry Combat Flag Persistence)          */
/* -------------------------------------------------------------------------- */

const beliefBoardsByCombatKey = new Map<string, BeliefBoardV2>();

function combatBeliefKey(runtime: TacticalRuntimeLike | undefined, mode: BeliefBoardMode): string {
  const cid = runtime?.game?.combat?.id ?? runtime?.canvas?.scene?.id ?? "default";
  return `${cid}:${mode}`;
}

export function clearCachedBeliefBoards(): void {
  beliefBoardsByCombatKey.clear();
}

export function getOrCreateCombatBeliefBoard(
  runtime: TacticalRuntimeLike | undefined,
  allies: readonly TacticalUnit[],
  enemies: readonly TacticalUnit[],
  mode: BeliefBoardMode = "realistic",
): BeliefBoardV2 {
  const key = combatBeliefKey(runtime, mode);
  const existing = beliefBoardsByCombatKey.get(key);
  if (existing && enemies.every((e) => existing.beliefs.has(e.uid))) {
    return existing;
  }

  // Try restoring persisted snapshot from combat flags
  const combat = runtime?.game?.combat;
  const savedRaw = typeof combat?.getFlag === "function"
    ? combat.getFlag("pf1-next", TACTICAL_BELIEF_FLAG_KEY)
    : combat?.flags?.["pf1-next"]?.[TACTICAL_BELIEF_FLAG_KEY];
  if (savedRaw && typeof savedRaw === "object" && (savedRaw as SerializedBeliefBoardV2).mode === mode) {
    try {
      const restored = BeliefBoardV2.deserialize(savedRaw as SerializedBeliefBoardV2);
      const missing = enemies.filter((e) => !restored.beliefs.has(e.uid));
      if (missing.length > 0) restored.initializeEncounter(allies, missing);
      beliefBoardsByCombatKey.set(key, restored);
      return restored;
    } catch {
      // Fall through to fresh initialization
    }
  }

  const fresh = new BeliefBoardV2(1, mode);
  fresh.initializeEncounter(allies, enemies);
  beliefBoardsByCombatKey.set(key, fresh);
  return fresh;
}

export async function persistCombatBeliefBoard(
  runtime: TacticalRuntimeLike | undefined,
  board: BeliefBoardV2,
): Promise<void> {
  if (!runtime?.game?.user?.isGM) return;
  const combat = runtime.game.combat;
  if (!combat || typeof combat.setFlag !== "function") return;
  try {
    await combat.setFlag("pf1-next", TACTICAL_BELIEF_FLAG_KEY, board.serialize());
  } catch {
    // Non-fatal in read-only or headless harness contexts
  }
}

/* -------------------------------------------------------------------------- */
/*  Scene Extraction with Local Bounding-Box Shift                            */
/* -------------------------------------------------------------------------- */

function toPlainActorObject(actor: TacticalRuntimeTokenLike["actor"]): Record<string, unknown> {
  if (!actor) return {};
  if (typeof actor.toObject === "function") {
    try {
      return actor.toObject();
    } catch {
      // Fallback to shallow structural object
    }
  }
  return actor as Record<string, unknown>;
}

function classifyTokenTeam(tok: TacticalRuntimeTokenLike): 0 | 1 {
  const disp = tok.document?.disposition;
  if (disp === 1) return 0; // Friendly / PC
  if (disp === -1) return 1; // Hostile / Enemy
  const actor = tok.actor;
  if (actor?.type === "character" || actor?.hasPlayerOwner) return 0;
  return 1;
}

export function extractSceneTacticalState(
  runtime: TacticalRuntimeLike | undefined,
): ExtractedSceneTacticalState | null {
  const placeables = runtime?.canvas?.tokens?.placeables ?? [];
  if (placeables.length === 0) return null;

  const gridSizePx = Number(
    runtime?.canvas?.grid?.size
    ?? runtime?.canvas?.scene?.grid?.size
    ?? runtime?.game?.scenes?.active?.grid?.size
    ?? 100,
  ) || 100;

  interface RawTokenEntry {
    readonly uid: number;
    readonly tokenId: string;
    readonly actorId: string;
    readonly team: 0 | 1;
    readonly gx: number;
    readonly gy: number;
    readonly elevationFt: number;
    readonly hidden: boolean;
    readonly actorObj: Record<string, unknown>;
    readonly statuses: string[];
  }

  const rawEntries: RawTokenEntry[] = [];
  const tokenIdToUid = new Map<string, number>();
  const actorIdToUid = new Map<string, number>();
  let nextUid = 1;

  for (const tok of placeables) {
    if (!tok?.actor) continue;
    const tokenId = String(tok.document?.id ?? tok.id ?? `tok-${nextUid}`);
    const actorId = String(tok.actor.id ?? tok.document?.actorId ?? `act-${nextUid}`);
    const px = Number(tok.document?.x ?? tok.x ?? 0);
    const py = Number(tok.document?.y ?? tok.y ?? 0);
    const gx = Math.max(0, Math.round(px / gridSizePx));
    const gy = Math.max(0, Math.round(py / gridSizePx));
    const elevationFt = Number(tok.document?.elevation ?? 0) || 0;
    const hidden = Boolean(tok.document?.hidden);
    const team = classifyTokenTeam(tok);
    const statuses = tok.actor.statuses ? Array.from(tok.actor.statuses).map(String) : [];

    const uid = nextUid;
    nextUid += 1;
    tokenIdToUid.set(tokenId, uid);
    if (!actorIdToUid.has(actorId)) actorIdToUid.set(actorId, uid);

    rawEntries.push({
      uid,
      tokenId,
      actorId,
      team,
      gx,
      gy,
      elevationFt,
      hidden,
      actorObj: toPlainActorObject(tok.actor),
      statuses,
    });
  }

  if (rawEntries.length === 0) return null;

  // Compute tight local bounding box around combatants (with 8-sq tactical margin)
  const pad = 8;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of rawEntries) {
    if (e.gx < minX) minX = e.gx;
    if (e.gy < minY) minY = e.gy;
    if (e.gx > maxX) maxX = e.gx;
    if (e.gy > maxY) maxY = e.gy;
  }
  const originX = Math.max(0, minX - pad);
  const originY = Math.max(0, minY - pad);
  const width = Math.max(12, Math.min(44, maxX - originX + pad + 2));
  const height = Math.max(12, Math.min(44, maxY - originY + pad + 2));

  const wallDocs = runtime?.canvas?.scene?.walls ?? runtime?.game?.scenes?.active?.walls;
  const worldWalls = adaptFoundryWallsToSegments(wallDocs, { gridSizePx });
  const shiftedWalls = worldWalls
    .map((w) => ({
      ...w,
      x1: w.x1 - originX,
      y1: w.y1 - originY,
      x2: w.x2 - originX,
      y2: w.y2 - originY,
    }))
    .filter(
      (w) =>
        Math.max(w.x1, w.x2) >= -1
        && Math.min(w.x1, w.x2) <= width + 1
        && Math.max(w.y1, w.y2) >= -1
        && Math.min(w.y1, w.y2) <= height + 1,
    );

  const bmap = new TacticalBattleMap({ width, height, wallSegments: shiftedWalls });

  const units: TacticalUnit[] = rawEntries.map((e) =>
    buildLiveTacticalUnit({
      uid: e.uid,
      tokenId: e.tokenId,
      actorId: e.actorId,
      team: e.team,
      x: Math.max(0, Math.min(width - 1, e.gx - originX)),
      y: Math.max(0, Math.min(height - 1, e.gy - originY)),
      elevationFt: e.elevationFt,
      hidden: e.hidden,
      actorJson: e.actorObj,
      activeConditions: e.statuses,
    }),
  );

  // Determine unacted allies in current combat round (for Delay-for-Flank accuracy)
  const combat = runtime?.game?.combat;
  const roundNum = Math.max(1, Number(combat?.round ?? 1) || 1);
  const pendingAllyUids = new Set<number>();
  if (combat?.combatants) {
    const list = Array.from(combat.combatants);
    const curTurn = Number(combat.turn ?? 0);
    for (let i = Math.max(0, curTurn + 1); i < list.length; i += 1) {
      const c = list[i];
      if (!c || c.defeated) continue;
      const uid = (c.tokenId ? tokenIdToUid.get(c.tokenId) : undefined)
        ?? (c.actorId ? actorIdToUid.get(c.actorId) : undefined);
      if (uid !== undefined) pendingAllyUids.add(uid);
    }
  }

  return {
    bmap,
    units,
    originX,
    originY,
    tokenIdToUid,
    actorIdToUid,
    roundNum,
    pendingAllyUids,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public GM Advisory Entry Points                                           */
/* -------------------------------------------------------------------------- */

export interface AdviseLiveTurnOptions {
  readonly actorId?: string;
  readonly tokenId?: string;
  readonly overrideMode?: TacticalOverrideMode;
  readonly beliefMode?: BeliefBoardMode;
  readonly canDelay?: boolean;
}

function shiftCoordToWorld(
  coord: readonly [number, number],
  originX: number,
  originY: number,
): readonly [number, number] {
  if (coord[0] < 0 || coord[1] < 0) return coord;
  return [coord[0] + originX, coord[1] + originY];
}

export function buildGmTacticalAdviceView(
  receipt: TacticalDecisionReceipt,
  previews: readonly TacticalCanvasPreview[],
  originX = 0,
  originY = 0,
): GmTacticalAdviceView {
  const shiftedPreviews: TacticalCanvasPreview[] = previews.map((p) => ({
    ...p,
    dest: shiftCoordToWorld(p.dest, originX, originY),
    movePath: p.movePath.map((pt) => shiftCoordToWorld(pt, originX, originY)),
    aoeCenter: p.aoeCenter ? shiftCoordToWorld(p.aoeCenter, originX, originY) : null,
    aoeTiles: p.aoeTiles.map((pt) => shiftCoordToWorld(pt, originX, originY)),
  }));

  const candidates: TacticalAdviceCandidateView[] = receipt.topCandidates.map((c, idx) => {
    const worldDest = shiftCoordToWorld(c.action.dest, originX, originY);
    const zPart = c.action.destZ > 0 ? ` · ${c.action.destZ * 5} ft aloft` : "";
    return {
      index: idx,
      actionKind: c.action.kind,
      actionDesc: c.actionDesc,
      totalScore: c.totalScore.toFixed(1),
      hpSwing: c.hpSwing.toFixed(1),
      threatCost: c.threatCost.toFixed(1),
      coordBonus: c.coordBonus.toFixed(1),
      voiBonus: c.voiBonus.toFixed(1),
      destLabel: `(${worldDest[0]}, ${worldDest[1]})${zPart}`,
      preview: shiftedPreviews[idx] ?? null,
    };
  });

  const beliefs: TacticalBeliefRowView[] = Object.entries(receipt.beliefSummary).map(
    ([targetName, summary]) => ({ targetName, summary }),
  );

  return {
    actorId: receipt.actorTokenId ?? String(receipt.actorUid),
    actorTokenId: receipt.actorTokenId ?? null,
    actorName: receipt.actorName,
    roundNum: receipt.roundNum,
    overrideMode: receipt.overrideMode,
    beliefMode: receipt.beliefMode,
    doctrine: receipt.doctrine,
    role: receipt.role,
    recommendedAction: receipt.chosenAction,
    latencyLabel: `${receipt.latencyMs.toFixed(1)} ms`,
    candidates,
    hasCandidates: candidates.length > 0,
    beliefs,
    hasBeliefs: beliefs.length > 0,
    recentTmsEvents: receipt.recentTmsEvents,
    hasRecentTmsEvents: receipt.recentTmsEvents.length > 0,
    unmodeledAbilities: receipt.unmodeledAbilities,
    hasUnmodeledAbilities: receipt.unmodeledAbilities.length > 0,
    isNormalOverride: receipt.overrideMode === "normal",
    isRecklessOverride: receipt.overrideMode === "reckless",
    isCautiousOverride: receipt.overrideMode === "cautious",
    isRetreatOverride: receipt.overrideMode === "retreat",
    isRealisticBelief: receipt.beliefMode === "realistic",
    isBlindBelief: receipt.beliefMode === "blind",
    isOmniscientBelief: receipt.beliefMode === "omniscient",
    receipt,
    previews: shiftedPreviews,
  };
}

export function adviseLiveNpcTurn(
  runtime: TacticalRuntimeLike | undefined,
  options: AdviseLiveTurnOptions = {},
): GmTacticalAdviceView | null {
  if (!runtime?.game?.user?.isGM) return null;
  const state = extractSceneTacticalState(runtime);
  if (!state) return null;

  let actorUid: number | undefined;
  if (options.tokenId) actorUid = state.tokenIdToUid.get(options.tokenId);
  if (actorUid === undefined && options.actorId) actorUid = state.actorIdToUid.get(options.actorId);
  if (actorUid === undefined) {
    const activeTokenId = runtime.game.combat?.combatant?.tokenId;
    const activeActorId = runtime.game.combat?.combatant?.actorId;
    actorUid = (activeTokenId ? state.tokenIdToUid.get(activeTokenId) : undefined)
      ?? (activeActorId ? state.actorIdToUid.get(activeActorId) : undefined);
  }
  if (actorUid === undefined) return null;

  const actor = state.units.find((u) => u.uid === actorUid);
  if (!actor) return null;

  const allies = state.units.filter((u) => u.team === actor.team && u.hp > 0);
  const enemies = state.units.filter((u) => u.team !== actor.team && u.hp > 0);
  const beliefMode = options.beliefMode ?? "realistic";
  const board = getOrCreateCombatBeliefBoard(runtime, allies, enemies, beliefMode);
  const tgrid = new IncrementalThreatGrid(state.bmap, state.units);
  const ctrl = new V2TacticalController({ overrideMode: options.overrideMode ?? "normal" });

  const { receipt, previews } = ctrl.chooseAction(
    actor,
    state.units,
    state.bmap,
    board,
    tgrid,
    state.roundNum,
    options.canDelay ?? true,
    state.pendingAllyUids.size > 0 ? state.pendingAllyUids : undefined,
  );

  return buildGmTacticalAdviceView(receipt, previews, state.originX, state.originY);
}

export function adviseLiveEncounterStrategy(
  runtime: TacticalRuntimeLike | undefined,
  options: { readonly beliefMode?: BeliefBoardMode } = {},
): EncounterStrategyBrief | null {
  if (!runtime?.game?.user?.isGM) return null;
  const state = extractSceneTacticalState(runtime);
  if (!state) return null;
  const enemies = state.units.filter((u) => u.team === 1 && u.hp > 0);
  const party = state.units.filter((u) => u.team === 0 && u.hp > 0);
  if (enemies.length === 0 || party.length === 0) return null;

  return buildEncounterStrategyBrief({
    enemies,
    party,
    bmap: state.bmap,
    beliefMode: options.beliefMode ?? "blind",
  });
}

export function adviseLiveNpcAoo(
  runtime: TacticalRuntimeLike | undefined,
  reactorTokenId: string,
  provokerTokenId: string,
  beliefMode: BeliefBoardMode = "realistic",
): { readonly shouldTakeAoo: boolean; readonly reason: string } | null {
  if (!runtime?.game?.user?.isGM) return null;
  const state = extractSceneTacticalState(runtime);
  if (!state) return null;
  const rUid = state.tokenIdToUid.get(reactorTokenId);
  const pUid = state.tokenIdToUid.get(provokerTokenId);
  if (rUid === undefined || pUid === undefined) return null;
  const reactor = state.units.find((u) => u.uid === rUid);
  const provoker = state.units.find((u) => u.uid === pUid);
  if (!reactor || !provoker) return null;

  const allies = state.units.filter((u) => u.team === reactor.team && u.hp > 0);
  const enemies = state.units.filter((u) => u.team !== reactor.team && u.hp > 0);
  const board = getOrCreateCombatBeliefBoard(runtime, allies, enemies, beliefMode);
  const ctrl = new V2TacticalController();
  const shouldTakeAoo = ctrl.shouldTakeAoo(reactor, provoker, state.units, state.bmap, board);
  const reason = shouldTakeAoo
    ? reactor.aooLeft >= 2
      ? "Take AoO (Combat Reflexes leaves spare reactions)."
      : "Take AoO (strong hit or kill opportunity)."
    : "Hold single AoO: a higher-value visible caster is also threatened in reach.";
  return { shouldTakeAoo, reason };
}

/**
 * Ingest a resolved `pf1-next` chat message into the active combat's GM `BeliefBoardV2`.
 */
export function observeChatMessageForBeliefs(
  message: unknown,
  runtime: TacticalRuntimeLike | undefined,
): number {
  if (!runtime?.game?.user?.isGM) return 0;
  const msg = message as {
    readonly flags?: Record<string, Record<string, unknown> | undefined>;
    readonly speaker?: { readonly token?: string; readonly actor?: string };
  } | null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!pf1Flags || typeof pf1Flags !== "object") return 0;

  const state = extractSceneTacticalState(runtime);
  if (!state) return 0;
  const enemies = state.units.filter((u) => u.team === 0 && u.hp > 0);
  const allies = state.units.filter((u) => u.team === 1 && u.hp > 0);
  if (allies.length === 0 || enemies.length === 0) return 0;

  const actorUid = (msg?.speaker?.token ? state.tokenIdToUid.get(msg.speaker.token) : undefined)
    ?? (msg?.speaker?.actor ? state.actorIdToUid.get(msg.speaker.actor) : undefined)
    ?? -1;

  const events: TacticalCombatEvent[] = [];
  const cardType = String(pf1Flags.type ?? "");
  const roundNum = state.roundNum;

  if (cardType === "strike" || cardType === "attack") {
    const attacks = Array.isArray(pf1Flags.attacks) ? pf1Flags.attacks : [];
    const targetTokenId = typeof pf1Flags.targetTokenId === "string" ? pf1Flags.targetTokenId : undefined;
    const targetUid = targetTokenId ? (state.tokenIdToUid.get(targetTokenId) ?? -1) : -1;
    for (const rawAtk of attacks) {
      if (!rawAtk || typeof rawAtk !== "object") continue;
      const a = rawAtk as Record<string, unknown>;
      events.push(
        ...translateFoundryRollToCombatEvents({
          roundNum,
          kind: "attack",
          actorUid,
          targetUid,
          rollTotal: Number(a.total ?? 0),
          naturalRoll: typeof a.d20 === "number" ? a.d20 : undefined,
          hit: Boolean(a.hit),
          isTouch: Boolean(a.isTouch),
          label: String(pf1Flags.label ?? ""),
        }),
      );
      if (typeof a.damageFinal === "number" || typeof a.damageBlocked === "number") {
        events.push(
          ...translateFoundryRollToCombatEvents({
            roundNum,
            kind: "damage",
            actorUid,
            targetUid,
            damageDealt: Number(a.damageFinal ?? 0),
            damageBlocked: Number(a.damageBlocked ?? 0),
            damageType: String(a.damageType ?? "slashing"),
            materials: Array.isArray(a.materials) ? a.materials.map(String) : [],
            label: String(pf1Flags.label ?? ""),
          }),
        );
      }
    }
  } else if (cardType === "spell") {
    const spellName = String(pf1Flags.spellName ?? pf1Flags.label ?? "spell");
    const targets = Array.isArray(pf1Flags.targets) ? pf1Flags.targets : [];
    events.push(
      ...translateFoundryRollToCombatEvents({
        roundNum,
        kind: pf1Flags.isBuff ? "buff" : "spell",
        actorUid,
        targetUid: actorUid,
        label: spellName,
      }),
    );
    for (const rawT of targets) {
      if (!rawT || typeof rawT !== "object") continue;
      const t = rawT as Record<string, unknown>;
      const tUid = typeof t.tokenId === "string" ? (state.tokenIdToUid.get(t.tokenId) ?? -1) : -1;
      if (tUid < 0) continue;
      if (typeof t.savePassed === "boolean" && typeof t.saveType === "string") {
        events.push(
          ...translateFoundryRollToCombatEvents({
            roundNum,
            kind: "save",
            actorUid,
            targetUid: tUid,
            saveType: t.saveType,
            dc: Number(t.dc ?? 15),
            passed: t.savePassed,
            naturalRoll: typeof t.saveD20 === "number" ? t.saveD20 : undefined,
          }),
        );
      }
      if (typeof t.srPassed === "boolean") {
        events.push(
          ...translateFoundryRollToCombatEvents({
            roundNum,
            kind: "sr",
            actorUid,
            targetUid: tUid,
            rollTotal: Number(t.srRollTotal ?? 0),
            passed: t.srPassed,
          }),
        );
      }
    }
  }

  if (events.length === 0) return 0;

  for (const mode of ["realistic", "blind"] as const) {
    const board = getOrCreateCombatBeliefBoard(runtime, allies, enemies, mode);
    for (const ev of events) board.observeEvent(ev);
    if (mode === "realistic") {
      void persistCombatBeliefBoard(runtime, board);
    }
  }
  return events.length;
}
