/**
 * PF1e-Next Spell Card Resolution, Hydration, Save Socket & Enricher Controller (Layer 2).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 (zero behavior change).
 * Strict DAG Layer 2: imports ONLY from Layer 0 (`aoe-geometry.ts`, `actor-lock.ts`),
 * Layer 1 (`public-privacy-serializer.ts`), and pure combat-next/engine/chat modules.
 */

import {
  applyToAllTargets,
  parseDamageEnricher,
  type EnricherTargetActor,
} from "../chat/next-enrichers";
import {
  decodeRegionGeometryFromWire,
  evaluateReplayGeometryContainsToken,
  evaluateTokensOnSceneForGeometry,
  serializeRegionGeometryForWire,
  type ReplayRegionGeometry,
  type ReplaySceneLike,
} from "../combat-next/aoe-geometry";
import {
  applyTargetSaveRoll,
  applyTargetSrRoll,
  buildSpellChatCardViewModel,
  computeConcentrationDC,
  resolvePendingNpcTargets,
  resolveSpellCast,
  sanitizePublicSpellResolution,
  type ConcentrationSituation,
  type SpellCastResolution,
} from "../combat-next/spell-resolver";
import {
  buildSpellTargetInputFromToken,
  computeContextualSaveDeltaForActor,
} from "../combat-next/target-defense-adapter";
import { computeStabilizeCheckParams } from "../combat-next/hp-state-machine";
import type { SaveKey } from "../engine/types";
import {
  getActorLockKey,
  serializeSpellCardMutation,
  withCardLock,
  withOrderedLocks,
} from "./actor-lock";
import type { ActorHealthSnapshot } from "./chat/apply-history";
import {
  evaluateCardAutomationEligibility,
  getLocalGmSessionId,
  hasActiveGM,
  isActiveGmRuntime,
  withExclusiveGmWriter,
} from "./gm-writer";
import {
  DAMAGE_NEXT_CARD_TEMPLATE,
  SPELL_NEXT_CARD_TEMPLATE,
  buildCanonicalOpId,
  buildChatButtonKey,
  cacheGmSpellSnapshot,
  extractSpatialTokenRef,
  findPersistedGmSpellSnapshot,
  handlePF1NextChatAction,
  hydrateAttackCardForViewer,
  isAutoHiddenTargetMutationAllowed,
  isGmPrivacyEnforced,
  isWorldGmPrivacyEnabled,
  isHydrationGenerationCurrent,
  isParentMessageDeleted,
  nextHydrationGeneration,
  pruneUnauthorizedChatButtons,
  readMessageRecords,
  readPrivateAppliedButtons,
  recordPrivateAppliedButtons,
  resolveTargetActors,
  resolveTokenByRef,
  type ChatActionOutcome,
  type ChatActionPayload,
  type FoundryRuntimeAdapter,
  type MessageLikeRecord,
  type SpellReplayPayload,
} from "./public-privacy-serializer";


export interface PrePublicationCaptureRecord {
  readonly captureToken: string;
  readonly reservedMessageId: string;
  readonly senderId: string;
  readonly casterTokenId: string | null;
  readonly originSceneId: string;
  readonly authoringGmSessionId: string;
  readonly resolution: SpellCastResolution;
  readonly capturedCount: number;
  readonly createdAt: number;
  consumed: boolean;
}

export interface PrePublicationCaptureResult {
  readonly ok: boolean;
  readonly captureToken?: string;
  readonly authoringGmSessionId?: string;
  readonly reason?: string;
}

interface PendingCaptureRequest {
  readonly requestId: string;
  readonly expectedGmId: string;
  readonly resolve: (res: PrePublicationCaptureResult) => void;
  readonly timer: ReturnType<typeof setTimeout> | null;
}

const PENDING_PREPUB_CAPTURES = new Map<string, PrePublicationCaptureRecord>();
const OUTSTANDING_CAPTURE_REQUESTS = new Map<string, PendingCaptureRequest>();
const MAX_PENDING_PREPUB_CAPTURES = 128;

function generateOpaqueToken(prefix: string, runtime?: FoundryRuntimeAdapter): string {
  const rand = runtime?.foundry?.utils?.randomID
    ?? (globalThis as { foundry?: { utils?: { randomID?: (n?: number) => string } } }).foundry?.utils?.randomID;
  if (typeof rand === "function") {
    return `${prefix}-${rand(16)}`;
  }
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === "function") {
    return `${prefix}-${cryptoObj.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getSceneTokenList(scene: ReplaySceneLike | undefined): unknown[] {
  const tokensCol = scene?.tokens;
  if (!tokensCol) return [];
  if (Array.isArray(tokensCol)) return [...tokensCol];
  const colObj = tokensCol as { readonly contents?: readonly unknown[]; [Symbol.iterator]?: () => Iterator<unknown> };
  if (Array.isArray(colObj.contents)) return [...colObj.contents];
  if (typeof colObj[Symbol.iterator] === "function") {
    return Array.from(colObj as Iterable<unknown>);
  }
  return [];
}

function isUserAuthoritativelyGm(
  userId: string | null | undefined,
  runtime: FoundryRuntimeAdapter,
): boolean {
  if (!userId) return false;
  const usersGet = runtime.game?.users?.get;
  if (typeof usersGet === "function") {
    const lookedUp = usersGet.call(runtime.game?.users, userId) as { isGM?: boolean } | null | undefined;
    return lookedUp?.isGM === true;
  }
  if (runtime.game?.user?.id && userId === runtime.game.user.id) {
    return runtime.game.user.isGM === true;
  }
  return false;
}

function resolveAuthoritativeSpellPrivacyMode(
  authorId: string | null | undefined,
  flagGmPrivacyMode: unknown,
  runtime: FoundryRuntimeAdapter,
): boolean {
  if (!isUserAuthoritativelyGm(authorId, runtime)) {
    // SECURITY (#56.W16.1): NEVER trust client-supplied `gmPrivacyMode: false` from a non-GM!
    return isWorldGmPrivacyEnabled(runtime);
  }
  return flagGmPrivacyMode !== false;
}

function validateAoECaptureReplayAgainstCaster(
  casterToken: unknown,
  casterActor: unknown,
  spellReplay: SpellReplayPayload | undefined,
  decodedGeometry: ReplayRegionGeometry,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (!spellReplay || typeof spellReplay !== "object" || !spellReplay.spellName) {
    return { ok: false, reason: "invalid-spell-replay" };
  }
  const distFt = Number(decodedGeometry.distanceFt ?? 0);
  if (!Number.isFinite(distFt) || distFt <= 0 || distFt > 1000) {
    return { ok: false, reason: "aoe-radius-out-of-bounds" };
  }
  const pxPerFt = Number(decodedGeometry.pxPerFt ?? 20) || 20;
  if (typeof decodedGeometry.radius === "number" && decodedGeometry.radius > 1000 * pxPerFt) {
    return { ok: false, reason: "aoe-radius-out-of-bounds" };
  }

  const actorRec = casterActor as {
    items?: Iterable<{
      id?: string;
      _id?: string;
      type?: string;
      name?: string;
      casterLevel?: number;
      system?: {
        level?: number;
        actions?: Record<string, unknown> | Array<Record<string, unknown>> | { values?: () => Iterable<Record<string, unknown>> };
      };
    }>;
  } | null;

  const actorItems = actorRec?.items ? Array.from(actorRec.items) : [];
  const spellItems = actorItems.filter((i) => i?.type === "spell");
  if (spellItems.length > 0) {
    const matchedSpell = spellItems.find(
      (s) =>
        (spellReplay.spellId && (s.id === spellReplay.spellId || s._id === spellReplay.spellId))
        || (s.name && s.name.trim().toLowerCase() === spellReplay.spellName!.trim().toLowerCase()),
    );
    if (!matchedSpell) {
      return { ok: false, reason: "spell-not-owned-by-caster" };
    }
    const actionsRaw = matchedSpell.system?.actions;
    const firstAction = (actionsRaw
      ? (typeof (actionsRaw as { values?: () => Iterable<unknown> }).values === "function"
          ? Array.from((actionsRaw as { values: () => Iterable<Record<string, unknown>> }).values())[0]
          : (Array.isArray(actionsRaw) ? actionsRaw[0] : Object.values(actionsRaw)[0]))
      : undefined) as {
      range?: { units?: string; value?: string | number };
      areaTemplate?: { size?: string | number };
      measureTemplate?: { size?: string | number };
    } | undefined;

    // Validate template size against the spell's actual template size (allowing Widen Spell 2x)
    const rawTplSize = Number(firstAction?.areaTemplate?.size ?? firstAction?.measureTemplate?.size);
    if (Number.isFinite(rawTplSize) && rawTplSize > 0 && distFt > rawTplSize * 2) {
      return { ok: false, reason: "aoe-size-exceeds-spell" };
    }

    // Validate template origin distance against spell range from caster token (allowing Enlarge Spell 2x)
    const tokRec = casterToken as {
      x?: number;
      y?: number;
      center?: { x?: number; y?: number };
      document?: { x?: number; y?: number };
    } | null;
    const casterX = typeof tokRec?.center?.x === "number" ? tokRec.center.x : Number(tokRec?.x ?? tokRec?.document?.x);
    const casterY = typeof tokRec?.center?.y === "number" ? tokRec.center.y : Number(tokRec?.y ?? tokRec?.document?.y);
    const geomX = Number(decodedGeometry.x);
    const geomY = Number(decodedGeometry.y);
    if (Number.isFinite(casterX) && Number.isFinite(casterY) && Number.isFinite(geomX) && Number.isFinite(geomY)) {
      const rangeUnits = String(firstAction?.range?.units ?? "").trim().toLowerCase();
      const cl = Math.max(1, Math.floor(Number(matchedSpell.casterLevel ?? spellReplay.caster?.casterLevel ?? 1) || 1));
      let maxRangeFt: number | null = null;
      if (rangeUnits === "personal" || rangeUnits === "self" || rangeUnits === "touch") {
        maxRangeFt = 15;
      } else if (rangeUnits === "close") {
        maxRangeFt = (25 + 5 * Math.floor(cl / 2)) * 2;
      } else if (rangeUnits === "medium") {
        maxRangeFt = (100 + 10 * cl) * 2;
      } else if (rangeUnits === "long") {
        maxRangeFt = (400 + 40 * cl) * 2;
      } else if (rangeUnits === "ft") {
        const explicitFt = Number(firstAction?.range?.value);
        if (Number.isFinite(explicitFt) && explicitFt > 0) {
          maxRangeFt = explicitFt * 2;
        }
      }
      if (maxRangeFt !== null) {
        const originDistFt = Math.hypot(geomX - casterX, geomY - casterY) / pxPerFt;
        if (originDistFt > maxRangeFt + 10) {
          return { ok: false, reason: "aoe-origin-out-of-range" };
        }
      }
    }
  }

  return { ok: true };
}

function resolveCasterActorForSpellCard(
  chatMsg: MessageLikeRecord & { speaker?: { actor?: string; token?: string; scene?: string } | null },
  pf1Flags: Record<string, unknown>,
  resolution: SpellCastResolution,
  runtime: FoundryRuntimeAdapter,
): { testUserPermission?: (user: unknown, level: number) => boolean; ownership?: Record<string, number> } | null {
  type ActorLike = {
    id?: string;
    uuid?: string;
    testUserPermission?: (user: unknown, level: number) => boolean;
    ownership?: Record<string, number>;
  };

  // 1. Explicit casterActorUuid flag
  const casterActorUuid = typeof pf1Flags.casterActorUuid === "string" && pf1Flags.casterActorUuid.trim()
    ? pf1Flags.casterActorUuid.trim()
    : null;
  if (casterActorUuid) {
    const fromRef = resolveTokenByRef(null, casterActorUuid, runtime)?.actor as ActorLike | undefined;
    if (fromRef) return fromRef;
    const lookupSync = runtime.fromUuidSync ?? (globalThis as { fromUuidSync?: (u: string) => unknown }).fromUuidSync;
    if (typeof lookupSync === "function") {
      const doc = lookupSync(casterActorUuid) as { actor?: ActorLike } & ActorLike | null;
      const actor = doc?.actor ?? (doc && typeof doc === "object" ? doc : null);
      if (actor) return actor;
    }
  }

  // 2. resolution.caster.id (via game.actors or canvas/scene tokens)
  const casterId = resolution.caster?.id && resolution.caster.id !== "npc-caster" && resolution.caster.id !== "caster"
    ? resolution.caster.id
    : null;
  const gameActors = (runtime.game as { actors?: { get?: (id: string) => unknown } } | undefined)?.actors;
  if (casterId) {
    const byGameActor = gameActors?.get?.(casterId) as ActorLike | undefined;
    if (byGameActor) return byGameActor;
    const placeables = runtime.canvas?.tokens?.placeables ?? [];
    for (const tok of placeables) {
      const a = tok?.actor as ActorLike | undefined;
      if (a && (a.id === casterId || tok.id === casterId)) return a;
    }
  }

  // 3. chatMsg.speaker.actor / chatMsg.speaker.token
  const speaker = chatMsg.speaker;
  if (speaker?.actor) {
    const bySpeakerActor = gameActors?.get?.(speaker.actor) as ActorLike | undefined;
    if (bySpeakerActor) return bySpeakerActor;
    const placeables = runtime.canvas?.tokens?.placeables ?? [];
    for (const tok of placeables) {
      const a = tok?.actor as ActorLike | undefined;
      if (a && a.id === speaker.actor) return a;
    }
  }
  if (speaker?.token) {
    const bySpeakerTok = resolveTokenByRef(speaker.token, null, runtime)?.actor as ActorLike | undefined;
    if (bySpeakerTok) return bySpeakerTok;
  }

  return null;
}

function findTokenOnScene(
  scene: ReplaySceneLike,
  tokenId: string | null | undefined,
  actorId: string | null | undefined,
  actorUuid: string | null | undefined,
): { token: unknown; actor: unknown } | null {
  const tokensCol = scene.tokens as { get?: (id: string) => unknown } | undefined;
  if (tokenId && typeof tokensCol?.get === "function") {
    const found = tokensCol.get(tokenId) as { actor?: unknown } | undefined;
    if (found) return { token: found, actor: found.actor ?? null };
  }
  const list = getSceneTokenList(scene);
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as {
      id?: string;
      document?: { id?: string; actorId?: string };
      actorId?: string;
      actor?: { id?: string; uuid?: string };
    };
    const tid = String(rec.id ?? rec.document?.id ?? "");
    if (tokenId && tid === tokenId) {
      return { token: rec, actor: rec.actor ?? null };
    }
  }
  if (!tokenId && (actorId || actorUuid)) {
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as {
        actorId?: string;
        document?: { actorId?: string };
        actor?: { id?: string; uuid?: string };
      };
      const a = rec.actor;
      if ((actorUuid && a?.uuid === actorUuid) || (actorId && (a?.id === actorId || rec.actorId === actorId || rec.document?.actorId === actorId))) {
        return { token: rec, actor: a ?? null };
      }
    }
  }
  return null;
}

function resolveSpellReplayFromMessage(
  pf1Flags: Record<string, unknown>,
  runtime: FoundryRuntimeAdapter,
  options?: { readonly explicitOriginScene?: ReplaySceneLike | null; readonly decodedGeometry?: ReplayRegionGeometry | null },
): SpellCastResolution | null {
  const replay = pf1Flags.spellReplay as SpellReplayPayload | undefined;
  if (!replay || typeof replay !== "object" || !replay.spellName) return null;
  // When privacy omitted an NPC caster's CL/SP/DC from public flags, refuse to fabricate CL 1 math.
  // The GM's private client-scoped snapshot (`findPersistedGmSpellSnapshot`) is the sole authority.
  if (pf1Flags.gmPrivacyMode !== false && typeof replay.caster?.casterLevel !== "number") {
    return null;
  }

  const matchedTokens: unknown[] = [];
  const seenTokenIds = new Set<string>();
  const addToken = (tok: unknown): void => {
    if (!tok || typeof tok !== "object") return;
    const rec = tok as { id?: string; document?: { id?: string } };
    const id = String(rec.id ?? rec.document?.id ?? "");
    if (!id || seenTokenIds.has(id)) return;
    seenTokenIds.add(id);
    matchedTokens.push(tok);
  };

  const rawGeom = options?.decodedGeometry ?? (replay.regionGeometry ? decodeRegionGeometryFromWire(replay.regionGeometry) : null);
  const originScene = options?.explicitOriginScene
    ?? (rawGeom?.sceneId ? (runtime.game?.scenes?.get?.(rawGeom.sceneId) as ReplaySceneLike | undefined) : undefined)
    ?? null;

  // When AoE geometry is present, derive targets STRICTLY from authoritative scene geometry + 3D sphere +
  // wall LoE / Spread Dijkstra (NEVER trusting client-reported `visibleTargetRefs`, which could inject off-area tokens!).
  // Use `visibleTargetRefs` ONLY for non-AoE targeted spells (`!rawGeom`).
  if (rawGeom) {
    if (originScene) {
      const captured = evaluateTokensOnSceneForGeometry(originScene, rawGeom, runtime as never, { isGM: true });
      for (const tok of captured) addToken(tok);
    } else if (!options?.explicitOriginScene) {
      const placeables = runtime.canvas?.tokens?.placeables ?? [];
      for (const tok of placeables) {
        if (evaluateReplayGeometryContainsToken(rawGeom, tok as never, runtime as never)) {
          addToken(tok);
        }
      }
    }
  } else {
    for (const ref of replay.visibleTargetRefs ?? []) {
      if (originScene) {
        const sceneTok = findTokenOnScene(originScene, ref.id, null, null);
        if (sceneTok?.token) {
          addToken(sceneTok.token);
          continue;
        }
      }
      if (!options?.explicitOriginScene) {
        const found = resolveTokenByRef(ref.id, ref.uuid, runtime);
        if (found?.token) addToken(found.token);
      }
    }
  }

  const targetInputs = matchedTokens
    .map((tok) => buildSpellTargetInputFromToken(tok, { isGM: true, spellContext: replay.spellContext }))
    .filter((t): t is NonNullable<typeof t> => t !== null);

  return resolveSpellCast({
    id: replay.spellId,
    spellName: replay.spellName,
    spellLevel: Number(replay.spellLevel ?? 0),
    school: replay.school ?? undefined,
    img: replay.img ?? undefined,
    caster: {
      id: replay.caster?.id ?? "caster",
      name: replay.caster?.name ?? "Caster",
      casterLevel: Number(replay.caster?.casterLevel ?? 1),
      spellPenetrationBonus: Number(replay.caster?.spellPenetrationBonus ?? 0),
      isNpc: Boolean(replay.caster?.isNpc),
    },
    ...(replay.spellContext ? { spellContext: replay.spellContext } : {}),
    sr: replay.sr !== false,
    ...(replay.save ? { save: replay.save } : {}),
    ...(replay.energyPolarity && replay.energyPolarity !== "none" ? { energyPolarity: replay.energyPolarity } : {}),
    ...(replay.isAreaEffect ? { isAreaEffect: true } : {}),
    ...(Array.isArray(replay.rawDamageParts) && replay.rawDamageParts.length > 0
      ? { damageParts: replay.rawDamageParts }
      : {}),
    ...(Array.isArray(replay.conditions) && replay.conditions.length > 0
      ? { conditions: replay.conditions }
      : {}),
    ...(replay.effectUuid ? { effectUuid: replay.effectUuid, effectLabel: replay.effectLabel ?? undefined } : {}),
    ...(replay.shadowMagic ? { shadowMagic: replay.shadowMagic } : {}),
    ...(replay.template ? { template: replay.template } : {}),
    ...(Array.isArray(replay.excludedTargetIds) && replay.excludedTargetIds.length > 0
      ? { excludedTargetIds: replay.excludedTargetIds }
      : {}),
    saveResolutionMode: replay.saveResolutionMode ?? "auto-npc-prompt-pc",
    metamagicSummary: replay.metamagicSummary ?? null,
    damageFormulaLabel: replay.damageFormulaLabel ?? null,
    targets: targetInputs,
  });
}

/**
 * Player-side pre-publication originating-scene AoE capture request (Master Spec v2.5 L6).
 * Uses Foundry's stock socket `recipients` targeting the active GM, treats relay callbacks
 * strictly as transport acknowledgments, and accepts ONLY a separate GM reply whose BOTH
 * `requestId` AND server-supplied sender match the outstanding request and selected GM.
 */
export async function requestPrePublicationSpellCapture(params: {
  readonly reservedMessageId: string;
  readonly originSceneId: string;
  readonly casterTokenId?: string | null;
  readonly casterActorId?: string | null;
  readonly casterActorUuid?: string | null;
  readonly spellReplay: SpellReplayPayload;
  readonly regionGeometry: ReplayRegionGeometry;
  readonly gmPrivacyMode?: boolean;
  readonly runtime: FoundryRuntimeAdapter;
  readonly timeoutMs?: number;
}): Promise<PrePublicationCaptureResult> {
  const { runtime } = params;
  if (!hasActiveGM(runtime)) {
    return { ok: false, reason: "no-active-gm" };
  }
  const activeGmId = runtime.game?.users?.activeGM?.id ?? null;
  if (!activeGmId) {
    return { ok: false, reason: "no-active-gm" };
  }
  const socket = runtime.game?.socket
    ?? (globalThis as { game?: { socket?: FoundryRuntimeAdapter["game"] extends { socket?: infer S } ? S : never } }).game?.socket;
  if (!socket || typeof socket.emit !== "function") {
    return { ok: false, reason: "socket-unavailable" };
  }

  const requestId = generateOpaqueToken("capreq", runtime);
  const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
  const wireGeometry = serializeRegionGeometryForWire(params.regionGeometry);
  const timeoutMs = Math.max(50, Math.floor(Number(params.timeoutMs ?? 4000)));

  return new Promise<PrePublicationCaptureResult>((resolve) => {
    const timer = setTimeout(() => {
      OUTSTANDING_CAPTURE_REQUESTS.delete(requestId);
      resolve({ ok: false, reason: "capture-timeout" });
    }, timeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }

    OUTSTANDING_CAPTURE_REQUESTS.set(requestId, {
      requestId,
      expectedGmId: activeGmId,
      resolve,
      timer,
    });

    const wireReplay: Record<string, unknown> = {
      ...params.spellReplay,
      regionGeometry: wireGeometry,
    };

    try {
      // Transport relay callback is strictly ignored for resolution; ONLY authenticated reply resolves!
      socket.emit!(
        channel,
        {
          eventType: "pf1NextSpellAoECapture",
          requestId,
          reservedMessageId: params.reservedMessageId,
          originSceneId: params.originSceneId,
          casterTokenId: params.casterTokenId ?? null,
          casterActorId: params.casterActorId ?? null,
          casterActorUuid: params.casterActorUuid ?? null,
          gmPrivacyMode: params.gmPrivacyMode !== false,
          spellReplay: wireReplay,
          regionGeometry: wireGeometry,
        },
        { recipients: [activeGmId] },
        () => {
          // Relay transport ack only — do NOT resolve here!
        },
      );
    } catch {
      clearTimeout(timer);
      OUTSTANDING_CAPTURE_REQUESTS.delete(requestId);
      resolve({ ok: false, reason: "socket-emit-failed" });
    }
  });
}

/**
 * Requester-side handler for `pf1NextSpellAoECaptureReply`.
 * Accepts a reply ONLY when BOTH `requestId` AND server-supplied `senderId` match the
 * outstanding request and selected GM.
 */
export function handleSpellAoECaptureReplySocketMessage(
  data: unknown,
  senderId: string | undefined,
): boolean {
  if (!data || typeof data !== "object") return false;
  const msg = data as {
    eventType?: string;
    requestId?: string;
    ok?: boolean;
    captureToken?: string;
    authoringGmSessionId?: string;
    reason?: string;
  };
  if (msg.eventType !== "pf1NextSpellAoECaptureReply" || !msg.requestId) {
    return false;
  }
  const pending = OUTSTANDING_CAPTURE_REQUESTS.get(msg.requestId);
  if (!pending) return false;
  // Authenticate server-supplied sender against the exact GM targeted by the request!
  if (!senderId || senderId !== pending.expectedGmId) {
    return false;
  }
  OUTSTANDING_CAPTURE_REQUESTS.delete(msg.requestId);
  if (pending.timer) clearTimeout(pending.timer);
  if (msg.ok === true && typeof msg.captureToken === "string" && msg.captureToken.length > 0 && typeof msg.authoringGmSessionId === "string" && msg.authoringGmSessionId.length > 0) {
    pending.resolve({
      ok: true,
      captureToken: msg.captureToken,
      authoringGmSessionId: msg.authoringGmSessionId,
    });
  } else {
    pending.resolve({
      ok: false,
      reason: typeof msg.reason === "string" ? msg.reason : "capture-rejected",
    });
  }
  return true;
}

/**
 * Authoritative GM-side socket handler for `pf1NextSpellAoECapture` (Master Spec v2.5 L6).
 * - Runs inside Wave 3A's exclusive GM writer.
 * - Resolves strictly against `game.scenes.get(originSceneId)` (NEVER `canvas.scene`!).
 * - Validates server-supplied sender identity, caster token on `originScene`, and OWNER permission.
 * - Stores capture privately with reserved ID + sender + scene + GM session (preserving empty `[]`).
 * - Replies via `recipients: [senderId]` with ONLY opaque `{ captureToken, authoringGmSessionId }`.
 */
export async function handleSpellAoECaptureSocketMessage(
  data: unknown,
  senderId: string | undefined,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!isActiveGmRuntime(runtime)) return false;
  if (!data || typeof data !== "object") return false;
  const msg = data as {
    eventType?: string;
    requestId?: string;
    reservedMessageId?: string;
    originSceneId?: string;
    casterTokenId?: string | null;
    casterActorId?: string | null;
    casterActorUuid?: string | null;
    gmPrivacyMode?: boolean;
    spellReplay?: SpellReplayPayload;
    regionGeometry?: unknown;
  };
  if (msg.eventType !== "pf1NextSpellAoECapture" || !msg.requestId || !msg.reservedMessageId || !msg.originSceneId) {
    return false;
  }
  const sender = senderId ? runtime.game?.users?.get?.(senderId) : null;
  if (!sender || !senderId) return false;

  const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
  const sendReply = (payload: Record<string, unknown>): void => {
    runtime.game?.socket?.emit?.(
      channel,
      { eventType: "pf1NextSpellAoECaptureReply", requestId: msg.requestId, ...payload },
      { recipients: [senderId] },
    );
  };

  const exec = await withExclusiveGmWriter(runtime, async () => {
    const originScene = runtime.game?.scenes?.get?.(msg.originSceneId!) as ReplaySceneLike | undefined;
    if (!originScene) {
      sendReply({ ok: false, reason: "origin-scene-not-found" });
      return false;
    }

    const senderIsGm = Boolean((sender as { isGM?: boolean }).isGM);
    const ownerLevel = (globalThis as { CONST?: { DOCUMENT_OWNERSHIP_LEVELS?: { OWNER?: number } } }).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
    const casterLookup = findTokenOnScene(
      originScene,
      msg.casterTokenId ?? null,
      msg.casterActorId ?? null,
      msg.casterActorUuid ?? null,
    );
    if (!casterLookup?.token || !casterLookup.actor) {
      sendReply({ ok: false, reason: "caster-token-not-on-origin-scene" });
      return false;
    }
    const casterActor = casterLookup.actor as {
      testUserPermission?: (user: unknown, level: number) => boolean;
      ownership?: Record<string, number>;
    };
    const ownsCaster = senderIsGm
      || (typeof casterActor.testUserPermission === "function"
        ? casterActor.testUserPermission(sender, ownerLevel)
        : Number(casterActor.ownership?.[senderId] ?? 0) >= ownerLevel);
    if (!ownsCaster) {
      sendReply({ ok: false, reason: "caster-not-owned" });
      return false;
    }

    const decodedGeometry = decodeRegionGeometryFromWire(msg.regionGeometry ?? msg.spellReplay?.regionGeometry);
    if (!decodedGeometry) {
      sendReply({ ok: false, reason: "invalid-geometry" });
      return false;
    }

    // SECURITY (#56.W16.1): Validate AoE capture spellReplay & range against the caster actor on the GM,
    // and derive gmPrivacyMode strictly from world settings whenever sender is not a GM!
    const replayValidation = validateAoECaptureReplayAgainstCaster(
      casterLookup.token,
      casterLookup.actor,
      msg.spellReplay,
      decodedGeometry,
    );
    if (!replayValidation.ok) {
      sendReply({ ok: false, reason: replayValidation.reason });
      return false;
    }

    const authoritativePrivacy = resolveAuthoritativeSpellPrivacyMode(senderId, msg.gmPrivacyMode, runtime);
    const resolution = resolveSpellReplayFromMessage(
      {
        gmPrivacyMode: authoritativePrivacy,
        spellReplay: msg.spellReplay,
      },
      runtime,
      { explicitOriginScene: originScene, decodedGeometry },
    );
    if (!resolution) {
      sendReply({ ok: false, reason: "replay-resolution-failed" });
      return false;
    }

    const authoringGmSessionId = getLocalGmSessionId(runtime);
    const captureToken = generateOpaqueToken("cap", runtime);
    if (PENDING_PREPUB_CAPTURES.size >= MAX_PENDING_PREPUB_CAPTURES) {
      const oldestKey = PENDING_PREPUB_CAPTURES.keys().next().value;
      if (oldestKey) PENDING_PREPUB_CAPTURES.delete(oldestKey);
    }
    PENDING_PREPUB_CAPTURES.set(captureToken, {
      captureToken,
      reservedMessageId: msg.reservedMessageId!,
      senderId,
      casterTokenId: msg.casterTokenId ?? null,
      originSceneId: msg.originSceneId!,
      authoringGmSessionId,
      resolution,
      capturedCount: resolution.outcomes.length,
      createdAt: Date.now(),
      consumed: false,
    });

    // Return ONLY opaque captureToken + authoringGmSessionId — ZERO hidden target info on the wire!
    sendReply({ ok: true, captureToken, authoringGmSessionId });
    return true;
  });

  if (!exec.executed) {
    sendReply({ ok: false, reason: exec.reason });
    return false;
  }
  return exec.result;
}

/**
 * Single-use binding of a GM pre-publication capture to a newly published `ChatMessage`.
 * Verifies exact reserved `_id`, author/sender match, GM session match, and unconsumed state.
 */
export function bindPrePublicationSpellCapture(params: {
  readonly captureToken: string;
  readonly messageId: string;
  readonly authorId: string | null;
  readonly runtime?: FoundryRuntimeAdapter;
}): { readonly bound: true; readonly resolution: SpellCastResolution; readonly authoringGmSessionId: string } | { readonly bound: false; readonly reason: string } {
  const rec = PENDING_PREPUB_CAPTURES.get(params.captureToken);
  if (!rec) {
    return { bound: false, reason: "missing-capture" };
  }
  if (rec.consumed) {
    return { bound: false, reason: "capture-already-consumed" };
  }
  if (rec.reservedMessageId !== params.messageId) {
    return { bound: false, reason: "reserved-id-mismatch" };
  }
  if (!params.authorId || rec.senderId !== params.authorId) {
    return { bound: false, reason: "author-mismatch" };
  }
  if (rec.authoringGmSessionId !== getLocalGmSessionId(params.runtime)) {
    return { bound: false, reason: "session-mismatch" };
  }
  rec.consumed = true;
  return {
    bound: true,
    resolution: rec.resolution,
    authoringGmSessionId: rec.authoringGmSessionId,
  };
}

export function clearPrePublicationCapturesForTests(): void {
  for (const pending of OUTSTANDING_CAPTURE_REQUESTS.values()) {
    if (pending.timer) clearTimeout(pending.timer);
  }
  OUTSTANDING_CAPTURE_REQUESTS.clear();
  PENDING_PREPUB_CAPTURES.clear();
}

async function persistUpdatedSpellCard(
  message: MessageLikeRecord & { author?: { id?: string } | string | null; user?: string | null },
  resolution: SpellCastResolution,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  const msgId = typeof message.id === "string" && message.id.length > 0 ? message.id : null;
  const pf1Flags = message.flags?.["pf1-next"] ?? {};
  const authorId = typeof message.author === "string" ? message.author : (message.author?.id ?? message.user ?? null);
  const gmPrivacyMode = resolveAuthoritativeSpellPrivacyMode(authorId, pf1Flags.gmPrivacyMode, runtime);

  const renderTemplate =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTemplate !== "function" || typeof message.update !== "function") {
    return false;
  }

  // Always persist player-safe redacted HTML into the public ChatMessage document FIRST (independent of gmPrivacyMode!);
  // commit GM snapshot cache ONLY AFTER message.update succeeds so failed updates allow clean retry!
  const publicVm = buildSpellChatCardViewModel(resolution, {
    viewer: "player",
    gmPrivacyMode,
  });
  const publicHtml = await renderTemplate(SPELL_NEXT_CARD_TEMPLATE, publicVm as unknown as Record<string, unknown>);
  const sessionId = runtime.game?.user?.isGM ? getLocalGmSessionId(runtime) : null;
  const updatePayload: Record<string, unknown> = { content: publicHtml };
  if (gmPrivacyMode && pf1Flags.gmPrivacyMode === false) {
    // Overwrite forged client `gmPrivacyMode: false` on public message flags!
    updatePayload["flags.pf1-next.gmPrivacyMode"] = true;
  }
  if (!gmPrivacyMode) {
    updatePayload["flags.pf1-next.resolution"] = sanitizePublicSpellResolution(resolution);
  }
  if (sessionId) {
    updatePayload["flags.pf1-next.authoringGmSessionId"] = sessionId;
  }
  try {
    await message.update(updatePayload);
  } catch {
    return false;
  }
  if (gmPrivacyMode && message.flags?.["pf1-next"] && message.flags["pf1-next"].gmPrivacyMode === false) {
    message.flags["pf1-next"].gmPrivacyMode = true;
  }
  if (sessionId && message.flags?.["pf1-next"] && !message.flags["pf1-next"].authoringGmSessionId) {
    message.flags["pf1-next"].authoringGmSessionId = sessionId;
  }

  if (runtime.game?.user?.isGM && msgId) {
    await cacheGmSpellSnapshot(msgId, resolution, runtime);
  }
  return true;
}

/**
 * Capture and persist an authoritative cast-time GM spell snapshot immediately when a player
 * client creates a `spell-cast` ChatMessage, capturing hidden/SECRET targets in AoE Regions,
 * stamping `authoringGmSessionId` unconditionally, and freezing NPC defenses in GM's private
 * `scope: "client"` (`pf1.gmAttackSnapshots`) store.
 */
export async function captureGmSpellSnapshotOnCreate(
  message: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!isActiveGmRuntime(runtime)) return false;

  const msg = message as (MessageLikeRecord & { author?: { id?: string } | string | null; user?: string | null }) | null;
  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!messageId || isParentMessageDeleted(messageId) || !pf1Flags || pf1Flags.type !== "spell-cast") {
    return false;
  }
  if (pf1Flags.captureUnavailable === true) {
    return false;
  }
  const authorId = typeof msg?.author === "string" ? msg.author : (msg?.author?.id ?? msg?.user ?? null);
  if (authorId && runtime.game?.user?.id && authorId === runtime.game.user.id) {
    return false;
  }
  if (findPersistedGmSpellSnapshot(messageId, runtime)) {
    return true;
  }

  // Run pre-publication binding and `captureUnavailable` flagging strictly INSIDE the exclusive GM writer
  // and card lock so a secondary non-writer GM tab can NEVER poison a valid capture!
  const exec = await withExclusiveGmWriter(runtime, () =>
    withCardLock(messageId, async () => {
      if (isParentMessageDeleted(messageId) || pf1Flags.captureUnavailable === true) {
        return false;
      }
      if (findPersistedGmSpellSnapshot(messageId, runtime)) {
        return true;
      }

      const rawCaptureToken = typeof pf1Flags.captureToken === "string" && pf1Flags.captureToken.trim().length > 0
        ? pf1Flags.captureToken.trim()
        : null;

      let resolution: SpellCastResolution | null = null;
      if (rawCaptureToken) {
        const bound = bindPrePublicationSpellCapture({
          captureToken: rawCaptureToken,
          messageId,
          authorId,
          runtime,
        });
        if (!bound.bound) {
          // Fail closed on missing capture, ID mismatch, author mismatch, or consumed token — NEVER fall back to canvas.scene!
          pf1Flags.captureUnavailable = true;
          if (typeof msg?.setFlag === "function") {
            try {
              await msg.setFlag("pf1-next", "captureUnavailable", true);
            } catch {
              // Non-fatal
            }
          }
          return false;
        }
        resolution = bound.resolution;
      } else {
        const authoritativePrivacy = resolveAuthoritativeSpellPrivacyMode(authorId, pf1Flags.gmPrivacyMode, runtime);
        resolution = resolveSpellReplayFromMessage(
          { ...pf1Flags, gmPrivacyMode: authoritativePrivacy },
          runtime,
        );
      }
      if (!resolution || isParentMessageDeleted(messageId)) {
        return false;
      }

      const persisted = await persistUpdatedSpellCard(msg!, resolution, runtime);
      if (!persisted) {
        await cacheGmSpellSnapshot(messageId, resolution, runtime);
        const sessionId = getLocalGmSessionId(runtime);
        if (typeof msg?.setFlag === "function") {
          try {
            await msg.setFlag("pf1-next", "authoringGmSessionId", sessionId);
          } catch {
            // Non-fatal
          }
        }
        if (msg?.flags?.["pf1-next"] && !msg.flags["pf1-next"].authoringGmSessionId) {
          msg.flags["pf1-next"].authoringGmSessionId = sessionId;
        }
      }
      return true;
    }),
  );
  return exec.executed ? exec.result : false;
}

/**
 * Unified per-viewer chat card hydrator supporting BOTH `strike-attack` and `spell-cast` cards.
 */
export async function hydrateNextCardForViewer(
  message: unknown,
  htmlRoot: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  const msg = message as MessageLikeRecord | null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!pf1Flags) return false;

  if (pf1Flags.type === "strike-attack") {
    return hydrateAttackCardForViewer(message, htmlRoot, runtime);
  }
  if (pf1Flags.type !== "spell-cast") {
    return false;
  }

  const isGM = Boolean(runtime.game?.user?.isGM);
  if (!isGM) {
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return false;
  }

  const renderTemplate =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTemplate !== "function") return false;

  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  let resolution: SpellCastResolution | null =
    findPersistedGmSpellSnapshot(messageId, runtime)
    ?? (pf1Flags.resolution && typeof pf1Flags.resolution === "object"
      ? (pf1Flags.resolution as SpellCastResolution)
      : null);

  if (!resolution && pf1Flags.spellReplay) {
    // Visual render-time fallback ONLY — NEVER fabricate or cache a local authoritative snapshot!
    resolution = resolveSpellReplayFromMessage(pf1Flags, runtime);
  }
  if (!resolution) {
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return false;
  }

  const gmVm = buildSpellChatCardViewModel(resolution, {
    viewer: "gm",
    gmPrivacyMode: Boolean(pf1Flags.gmPrivacyMode),
  });
  const hydrationGen = nextHydrationGeneration(messageId);
  const renderedHtml = await renderTemplate(SPELL_NEXT_CARD_TEMPLATE, gmVm as unknown as Record<string, unknown>);
  if (!isHydrationGenerationCurrent(messageId, hydrationGen)) {
    return false;
  }
  const container = htmlRoot as { querySelector?: (sel: string) => { outerHTML: string } | null } | null;
  const existingCard = container?.querySelector?.(".pf1-next-card");
  if (existingCard) {
    existingCard.outerHTML = renderedHtml;
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return true;
  }
  return false;
}

async function rollD20Natural(runtime: FoundryRuntimeAdapter): Promise<number> {
  const RollClass = runtime.Roll ?? (globalThis as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
  if (typeof RollClass === "function") {
    try {
      const r = new RollClass("1d20");
      await r.evaluate();
      const val = Number(r.total ?? r.dice?.[0]?.results?.[0]?.result ?? 10);
      if (Number.isFinite(val)) return Math.max(1, Math.min(20, Math.trunc(val)));
    } catch {
      // Fall back below
    }
  }
  return Math.floor(Math.random() * 20) + 1;
}

function getActorSaveBonus(actor: unknown, saveType: SaveKey): number {
  const sys = (actor as { system?: { attributes?: { savingThrows?: Record<string, { total?: unknown }> } } } | null)?.system;
  return Math.trunc(Number(sys?.attributes?.savingThrows?.[saveType]?.total ?? 0) || 0);
}

interface PendingSpellActionReply {
  readonly requestId: string;
  readonly expectedGmId: string;
  readonly expectedEventType: "pf1NextSpellSaveRollReply" | "pf1NextSpellSrRollReply";
  readonly resolve: (res: { readonly ok: boolean; readonly reason?: string }) => void;
  readonly timer: ReturnType<typeof setTimeout> | null;
}

const OUTSTANDING_SPELL_ACTION_REPLIES = new Map<string, PendingSpellActionReply>();

function parseCanonicalSceneTokenPair(uuid: string | null | undefined): { sceneId: string; tokenId: string } | null {
  if (!uuid || typeof uuid !== "string") return null;
  const m = /^Scene\.([^.]+)\.Token\.([^.]+)$/.exec(uuid.trim());
  if (!m) return null;
  return { sceneId: m[1]!, tokenId: m[2]! };
}

function hasTargetRefConflict(
  requestedTargetId: string | null | undefined,
  requestedTargetUuid: string | null | undefined,
  storedTargetId: string,
  storedTargetUuid: string | null | undefined,
): boolean {
  const reqPair = parseCanonicalSceneTokenPair(requestedTargetUuid);
  const storedPair = parseCanonicalSceneTokenPair(storedTargetUuid);
  if (requestedTargetId && reqPair && reqPair.tokenId !== requestedTargetId) {
    return true;
  }
  if (requestedTargetUuid && storedTargetUuid) {
    if (reqPair && storedPair) {
      if (reqPair.sceneId !== storedPair.sceneId || reqPair.tokenId !== storedPair.tokenId) {
        return true;
      }
    } else if (requestedTargetUuid !== storedTargetUuid) {
      return true;
    }
  }
  if (reqPair && reqPair.tokenId !== storedTargetId) {
    return true;
  }
  return false;
}

export function handleSpellActionReplySocketMessage(
  data: unknown,
  senderId: string | undefined,
): boolean {
  if (!data || typeof data !== "object") return false;
  const msg = data as { eventType?: string; requestId?: string; ok?: boolean; reason?: string };
  if (
    (msg.eventType !== "pf1NextSpellSaveRollReply" && msg.eventType !== "pf1NextSpellSrRollReply")
    || !msg.requestId
  ) {
    return false;
  }
  const pending = OUTSTANDING_SPELL_ACTION_REPLIES.get(msg.requestId);
  if (!pending || pending.expectedEventType !== msg.eventType) return false;
  if (!senderId || senderId !== pending.expectedGmId) return false;
  OUTSTANDING_SPELL_ACTION_REPLIES.delete(msg.requestId);
  if (pending.timer) clearTimeout(pending.timer);
  pending.resolve({ ok: msg.ok === true, ...(typeof msg.reason === "string" ? { reason: msg.reason } : {}) });
  return true;
}

function emitAuthenticatedSpellActionRequest(params: {
  readonly eventType: "pf1NextSpellSaveRoll" | "pf1NextSpellSrRoll";
  readonly replyEventType: "pf1NextSpellSaveRollReply" | "pf1NextSpellSrRollReply";
  readonly payload: Record<string, unknown>;
  readonly runtime: FoundryRuntimeAdapter;
  readonly awaitReply?: boolean;
  readonly timeoutMs?: number;
}): Promise<{ readonly sent: boolean; readonly ok?: boolean; readonly reason?: string }> {
  const { runtime } = params;
  const activeGmId = runtime.game?.users?.activeGM?.id ?? null;
  const socket = runtime.game?.socket
    ?? (globalThis as { game?: { socket?: { emit?: (ch: string, d: unknown, opts?: Record<string, unknown>, ack?: () => void) => void } } }).game?.socket;
  if (!socket || typeof socket.emit !== "function") {
    return Promise.resolve({ sent: false, ok: false, reason: "socket-unavailable" });
  }
  const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
  const requestId = generateOpaqueToken("spreq", runtime);
  const fullPayload = { eventType: params.eventType, requestId, ...params.payload };
  const emitOpts = activeGmId ? { recipients: [activeGmId] } : undefined;

  if (!params.awaitReply || !activeGmId) {
    if (emitOpts) {
      socket.emit(channel, fullPayload, emitOpts, () => undefined);
    } else {
      socket.emit(channel, fullPayload);
    }
    return Promise.resolve({ sent: true });
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      OUTSTANDING_SPELL_ACTION_REPLIES.delete(requestId);
      resolve({ sent: true, ok: false, reason: "reply-timeout" });
    }, Math.max(50, Math.floor(Number(params.timeoutMs ?? 4000))));
    if (typeof (timer as { unref?: () => void }).unref === "function") {
      (timer as { unref: () => void }).unref();
    }
    OUTSTANDING_SPELL_ACTION_REPLIES.set(requestId, {
      requestId,
      expectedGmId: activeGmId,
      expectedEventType: params.replyEventType,
      resolve: (r) => resolve({ sent: true, ok: r.ok, reason: r.reason }),
      timer,
    });
    socket.emit!(channel, fullPayload, emitOpts, () => {
      // Transport relay ack only — never resolves the action!
    });
  });
}

/**
 * Authoritative GM-side socket handler for quiet in-place PC saving throws clicked by
 * non-author players on GM-cast spell cards.
 * - Uses Wave 3B's `recipients` + authenticated `requestId` reply contract.
 * - Resolves the stored pending row FIRST and rejects canonical `sceneId:tokenId` conflicts.
 * - Verifies target actor ownership strictly against the stored row's actor.
 * - Generates authoritative d20 rolls on the GM client for non-GM senders.
 */
export async function handleSpellSaveSocketMessage(
  data: unknown,
  senderId: string | undefined,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!isActiveGmRuntime(runtime)) return false;
  if (!data || typeof data !== "object") return false;
  const msg = data as {
    eventType?: string;
    requestId?: string;
    messageId?: string;
    targetId?: string;
    targetUuid?: string | null;
    natural?: number;
    persistentNatural?: number;
    saveBonus?: number;
  };
  if (msg.eventType !== "pf1NextSpellSaveRoll" || !msg.messageId || !msg.targetId) {
    return false;
  }

  const sender = senderId ? runtime.game?.users?.get?.(senderId) : null;
  if (!sender || !senderId) return false;
  const senderIsGm = Boolean((sender as { isGM?: boolean }).isGM);
  const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
  const sendReply = (ok: boolean, reason?: string): void => {
    if (!msg.requestId) return;
    runtime.game?.socket?.emit?.(
      channel,
      { eventType: "pf1NextSpellSaveRollReply", requestId: msg.requestId, ok, ...(reason ? { reason } : {}) },
      { recipients: [senderId] },
    );
  };

  if (
    msg.natural !== undefined
    && (typeof msg.natural !== "number" || !Number.isInteger(msg.natural) || msg.natural < 1 || msg.natural > 20)
  ) {
    sendReply(false, "invalid-natural");
    return false;
  }
  if (
    msg.persistentNatural !== undefined
    && (
      typeof msg.persistentNatural !== "number"
      || !Number.isInteger(msg.persistentNatural)
      || msg.persistentNatural < 1
      || msg.persistentNatural > 20
    )
  ) {
    sendReply(false, "invalid-persistent-natural");
    return false;
  }

  const messageId = msg.messageId;
  const requestedTargetId = msg.targetId;
  const requestedTargetUuid = typeof msg.targetUuid === "string" && msg.targetUuid.trim() ? msg.targetUuid.trim() : null;
  const ownerLevel = (globalThis as { CONST?: { DOCUMENT_OWNERSHIP_LEVELS?: { OWNER?: number } } }).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;

  const exec = await withExclusiveGmWriter(runtime, () =>
    withCardLock(messageId, async () => {
      const chatMsg = (runtime.game?.messages?.get?.(messageId)
        ?? readMessageRecords(runtime).find((m) => m.id === messageId)) as MessageLikeRecord | undefined;
      if (!chatMsg) return false;

      const pf1Flags = chatMsg.flags?.["pf1-next"];
      if (!pf1Flags || pf1Flags.type !== "spell-cast") return false;

      const localSnapshot = findPersistedGmSpellSnapshot(messageId, runtime);
      const eligibility = evaluateCardAutomationEligibility({
        messageFlags: pf1Flags,
        hasLocalSnapshot: Boolean(localSnapshot),
        runtime,
      });
      if (!eligibility.allowed) {
        runtime.ui?.notifications?.warn?.(eligibility.reason ?? "Automatic spell-card update is paused.");
        return false;
      }

      const resolution = localSnapshot
        ?? (pf1Flags.resolution && typeof pf1Flags.resolution === "object"
          ? (pf1Flags.resolution as SpellCastResolution)
          : null)
        ?? resolveSpellReplayFromMessage(pf1Flags, runtime);
      if (!resolution) return false;

      // 1. Resolve the stored pending outcome row FIRST; reject any canonical `sceneId:tokenId` conflict!
      const storedOutcome = resolution.outcomes.find((o) => o.targetId === requestedTargetId);
      if (!storedOutcome) return false;
      if (hasTargetRefConflict(requestedTargetId, requestedTargetUuid, storedOutcome.targetId, storedOutcome.targetUuid)) {
        return false;
      }
      if (!storedOutcome.sr.overcome || storedOutcome.save?.status !== "pending") {
        return false;
      }

      // 2. Resolve authoritative token & actor SOLELY from the stored row's canonical target reference
      const found = resolveTokenByRef(storedOutcome.targetId, storedOutcome.targetUuid ?? null, runtime);
      const resolvedTokId = (found?.token as { id?: string; document?: { id?: string } } | undefined)?.id
        ?? (found?.token as { document?: { id?: string } } | undefined)?.document?.id
        ?? null;
      if (!found?.actor || (resolvedTokId && resolvedTokId !== storedOutcome.targetId)) {
        return false;
      }
      const targetActor = found.actor as {
        testUserPermission?: (user: unknown, level: number) => boolean;
        ownership?: Record<string, number>;
        system?: { attributes?: { savingThrows?: Record<string, { total?: unknown }> } };
      };

      // 3. Verify ownership strictly against that stored row's actor
      const owns = senderIsGm
        || (typeof targetActor.testUserPermission === "function"
          ? targetActor.testUserPermission(sender, ownerLevel)
          : Boolean(senderId && Number(targetActor.ownership?.[senderId] ?? 0) >= ownerLevel));
      if (!owns) return false;

      // 4. Generate authoritative d20 rolls on the GM client for non-GM senders (zero forged rolls!)
      const natural = senderIsGm && typeof msg.natural === "number"
        ? msg.natural
        : await rollD20Natural(runtime);
      const persistentNatural = resolution.saveSpec?.persistent
        ? (senderIsGm && typeof msg.persistentNatural === "number"
            ? msg.persistentNatural
            : await rollD20Natural(runtime))
        : undefined;

      // 5. Read authoritative save bonus + token-scoped contextual aura modifiers from GM's actor document
      const saveType = resolution.saveSpec?.type;
      const rawAuthoritative = saveType
        ? targetActor.system?.attributes?.savingThrows?.[saveType]?.total
        : undefined;
      const spatialRef = extractSpatialTokenRef(found.token, storedOutcome.targetUuid, runtime);
      const contextualDelta = saveType
        ? computeContextualSaveDeltaForActor(
            targetActor,
            saveType,
            resolution.spellContext,
            spatialRef ? { tokenRef: spatialRef } : {},
          )
        : 0;
      const authoritativeSaveBonus = typeof rawAuthoritative === "number" && Number.isFinite(rawAuthoritative)
        ? Math.trunc(rawAuthoritative) + contextualDelta
        : undefined;

      const updated = applyTargetSaveRoll(resolution, storedOutcome.targetId, natural, {
        ...(typeof persistentNatural === "number" ? { persistentNatural } : {}),
        ...(authoritativeSaveBonus !== undefined ? { saveBonusOverride: authoritativeSaveBonus } : {}),
      });
      if (updated === resolution) return false;
      return persistUpdatedSpellCard(chatMsg, updated, runtime);
    }),
  );
  const ok = exec.executed ? exec.result : false;
  sendReply(ok, ok ? undefined : (exec.executed ? "save-rejected" : exec.reason));
  return ok;
}

/**
 * Authoritative GM-side socket handler for non-GM Spell Resistance checks (`pf1NextSpellSrRoll`,
 * Master Spec v2.5 L7.1): validates server-supplied sender, caster ownership, stored pending SR row,
 * canonical `sceneId:tokenId`, rolls authoritative GM d20, and replies via `recipients` + `requestId`.
 */
export async function handleSpellSrSocketMessage(
  data: unknown,
  senderId: string | undefined,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!isActiveGmRuntime(runtime)) return false;
  if (!data || typeof data !== "object") return false;
  const msg = data as {
    eventType?: string;
    requestId?: string;
    messageId?: string;
    targetId?: string | null;
    targetUuid?: string | null;
  };
  if (msg.eventType !== "pf1NextSpellSrRoll" || !msg.messageId) return false;

  const sender = senderId ? runtime.game?.users?.get?.(senderId) : null;
  if (!sender || !senderId) return false;
  const senderIsGm = Boolean((sender as { isGM?: boolean }).isGM);
  const ownerLevel = (globalThis as { CONST?: { DOCUMENT_OWNERSHIP_LEVELS?: { OWNER?: number } } }).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
  const sendReply = (ok: boolean, reason?: string): void => {
    if (!msg.requestId) return;
    runtime.game?.socket?.emit?.(
      channel,
      { eventType: "pf1NextSpellSrRollReply", requestId: msg.requestId, ok, ...(reason ? { reason } : {}) },
      { recipients: [senderId] },
    );
  };

  const messageId = msg.messageId;
  const requestedTargetId = typeof msg.targetId === "string" && msg.targetId.trim() ? msg.targetId.trim() : null;
  const requestedTargetUuid = typeof msg.targetUuid === "string" && msg.targetUuid.trim() ? msg.targetUuid.trim() : null;

  const exec = await withExclusiveGmWriter(runtime, () =>
    withCardLock(messageId, async () => {
      const chatMsg = (runtime.game?.messages?.get?.(messageId)
        ?? readMessageRecords(runtime).find((m) => m.id === messageId)) as MessageLikeRecord | undefined;
      if (!chatMsg) return false;

      const pf1Flags = chatMsg.flags?.["pf1-next"];
      if (!pf1Flags || pf1Flags.type !== "spell-cast") return false;

      const localSnapshot = findPersistedGmSpellSnapshot(messageId, runtime);
      const eligibility = evaluateCardAutomationEligibility({
        messageFlags: pf1Flags,
        hasLocalSnapshot: Boolean(localSnapshot),
        runtime,
      });
      if (!eligibility.allowed) return false;

      const resolution = localSnapshot
        ?? (pf1Flags.resolution && typeof pf1Flags.resolution === "object"
          ? (pf1Flags.resolution as SpellCastResolution)
          : null);
      if (!resolution) return false;

      const pendingRow = requestedTargetId
        ? resolution.outcomes.find((o) => o.targetId === requestedTargetId && o.sr.status === "pending")
        : resolution.outcomes.find((o) => o.sr.status === "pending");
      if (!pendingRow) return false;
      if (hasTargetRefConflict(requestedTargetId, requestedTargetUuid, pendingRow.targetId, pendingRow.targetUuid)) {
        return false;
      }

      // SECURITY (#56.W16.4 & Wave 9 #4): Verify sender owns the CASTER actor (NOT the target actor!)
      // CRB p. 214: the caster rolls `1d20 + CL + SP >= SR`; a PC Wizard must be allowed to roll SR
      // against an unowned hostile Drow, and a PC target must NOT be allowed to trigger an NPC caster's SR!
      if (!senderIsGm) {
        const casterActor = resolveCasterActorForSpellCard(
          chatMsg as MessageLikeRecord & { speaker?: { actor?: string; token?: string; scene?: string } | null },
          pf1Flags,
          resolution,
          runtime,
        );
        const ownsCaster = Boolean(
          casterActor
          && (typeof casterActor.testUserPermission === "function"
            ? casterActor.testUserPermission(sender, ownerLevel) === true
            : Number(casterActor.ownership?.[senderId] ?? 0) >= ownerLevel),
        );
        if (!ownsCaster) {
          return false;
        }
      }

      const nat = await rollD20Natural(runtime);
      const updated = applyTargetSrRoll(resolution, pendingRow.targetId, nat, { autoResolveSave: false });
      if (updated === resolution) return false;
      return persistUpdatedSpellCard(chatMsg, updated, runtime);
    }),
  );
  const ok = exec.executed ? exec.result : false;
  sendReply(ok, ok ? undefined : (exec.executed ? "sr-rejected" : exec.reason));
  return ok;
}

/**
 * Dispatch interactive spell-card actions (`pf1-next-save`, `pf1-next-roll-npc-saves`,
 * `pf1-next-sr`, `pf1-next-apply-all-damage`, `pf1-next-apply-effect`, `pf1-next-template`,
 * `pf1-next-concentration`) and inline enricher actions (`pf1-next-check`, `pf1-next-damage`,
 * `pf1-next-effect`).
 */
function parseEffectDurationSeconds(raw: string | null | undefined): number | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|r|rd|rds|round|rounds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/i.exec(trimmed);
  if (!m) return undefined;
  const qty = Number(m[1]);
  if (!Number.isFinite(qty) || qty <= 0) return undefined;
  const unit = (m[2] ?? "r").toLowerCase();
  if (unit.startsWith("s")) return Math.round(qty);
  if (unit.startsWith("m")) return Math.round(qty * 60);
  if (unit.startsWith("h")) return Math.round(qty * 3600);
  if (unit.startsWith("d")) return Math.round(qty * 86400);
  return Math.round(qty * 6);
}

function escapeSimpleHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

function resolveActorCasterCheckBonus(
  actor: unknown,
  mode: "concentration" | "cl",
): number {
  const actorRec = actor as {
    items?: Iterable<{
      id?: string;
      _id?: string;
      type?: string;
      system?: {
        ability?: string;
        concentration?: { total?: number };
        cl?: { total?: number };
      };
    }>;
    system?: {
      abilities?: Record<string, { mod?: number }>;
      attributes?: {
        spells?: {
          spellbooks?: Record<string, {
            ability?: string;
            cl?: { total?: number };
            concentration?: { total?: number };
          }>;
        };
      };
      details?: { level?: { value?: number } };
    };
  };
  const items = Array.from(actorRec.items ?? []);
  const profileItem = items.find((i) => i?.type === "spellcasting" || i?.type === "spellbook");
  const spellbooks = actorRec.system?.attributes?.spells?.spellbooks;
  const legacyBook = spellbooks?.primary ?? (spellbooks ? Object.values(spellbooks)[0] : undefined);

  if (mode === "cl") {
    const clVal = profileItem?.system?.cl?.total
      ?? legacyBook?.cl?.total
      ?? actorRec.system?.details?.level?.value
      ?? 1;
    return Number.isFinite(Number(clVal)) ? Math.trunc(Number(clVal)) : 1;
  }

  const explicitConc = profileItem?.system?.concentration?.total ?? legacyBook?.concentration?.total;
  if (typeof explicitConc === "number" && Number.isFinite(explicitConc)) {
    return Math.trunc(explicitConc);
  }
  const cl = resolveActorCasterCheckBonus(actor, "cl");
  const ablKey = String(profileItem?.system?.ability ?? legacyBook?.ability ?? "int").toLowerCase();
  const ablMod = Math.trunc(Number(actorRec.system?.abilities?.[ablKey]?.mod ?? 0) || 0);
  return cl + ablMod;
}

function resolveActorInlineCheckMod(
  actor: unknown,
  checkType: string,
  energyDrainPenalty: number,
): number {
  const normalized = checkType.trim().toLowerCase();
  if (normalized === "fort" || normalized === "ref" || normalized === "will") {
    return getActorSaveBonus(actor, normalized);
  }
  if (normalized === "concentration" || normalized === "conc") {
    return resolveActorCasterCheckBonus(actor, "concentration");
  }
  if (normalized === "cl" || normalized === "casterlevel" || normalized === "caster-level") {
    return resolveActorCasterCheckBonus(actor, "cl");
  }

  const actorRec = actor as {
    _getSkill?: (id: string) => { system?: { mod?: number }; mod?: number } | null | undefined;
    skills?: { get?: (id: string) => { system?: { mod?: number }; mod?: number } | null | undefined };
    items?: Iterable<{
      type?: string;
      name?: string;
      system?: { identifier?: string; fullIdentifier?: string; mod?: number };
    }>;
    system?: {
      skills?: Record<string, { mod?: number }>;
      abilities?: Record<string, { mod?: number }>;
    };
  };

  // Foundry v14 PF1e embedded skill resolution (`actor._getSkill()` -> `actor.skills.get()` -> embedded items)
  if (typeof actorRec._getSkill === "function") {
    const skillObj = actorRec._getSkill(normalized) ?? actorRec._getSkill(checkType);
    const mod = skillObj?.system?.mod ?? skillObj?.mod;
    if (typeof mod === "number" && Number.isFinite(mod)) {
      return Math.trunc(mod);
    }
  }
  if (typeof actorRec.skills?.get === "function") {
    const skillObj = actorRec.skills.get(normalized) ?? actorRec.skills.get(checkType);
    const mod = skillObj?.system?.mod ?? skillObj?.mod;
    if (typeof mod === "number" && Number.isFinite(mod)) {
      return Math.trunc(mod);
    }
  }
  for (const item of Array.from(actorRec.items ?? [])) {
    if (item?.type !== "skill") continue;
    const fullId = String(item.system?.fullIdentifier ?? "").toLowerCase();
    const shortId = String(item.system?.identifier ?? "").toLowerCase();
    const name = String(item.name ?? "").toLowerCase();
    if (fullId === normalized || shortId === normalized || name === normalized) {
      const mod = item.system?.mod;
      if (typeof mod === "number" && Number.isFinite(mod)) {
        return Math.trunc(mod);
      }
    }
  }

  // Legacy/mock fallback
  const legacySkillMod = actorRec.system?.skills?.[normalized]?.mod ?? actorRec.system?.skills?.[checkType]?.mod;
  if (typeof legacySkillMod === "number" && Number.isFinite(legacySkillMod)) {
    return Math.trunc(legacySkillMod) - energyDrainPenalty;
  }
  const ablMod = actorRec.system?.abilities?.[normalized]?.mod ?? actorRec.system?.abilities?.[checkType]?.mod;
  if (typeof ablMod === "number" && Number.isFinite(ablMod)) {
    return Math.trunc(ablMod) - energyDrainPenalty;
  }
  return -energyDrainPenalty;
}

export interface SpellUndoHealthEntry {
  readonly actorUuid: string;
  readonly before: ActorHealthSnapshot;
  readonly after: ActorHealthSnapshot;
}

export interface SpellCreatedEffectRef {
  readonly actorUuid: string;
  readonly actor: unknown;
  readonly itemIds: readonly string[];
  readonly effectName: string;
}

export interface SpellActionOutcome extends ChatActionOutcome {
  readonly undoEntries?: readonly SpellUndoHealthEntry[];
  readonly undoActorsByUuid?: ReadonlyMap<string, unknown>;
  readonly appliedPublicButtonKeys?: readonly string[];
  readonly appliedPrivateButtonKeys?: readonly string[];
  readonly hiddenActorUuids?: ReadonlySet<string>;
  readonly createdEffectRefs?: readonly SpellCreatedEffectRef[];
}

function captureSpellActorHealthSnapshot(actor: unknown): ActorHealthSnapshot {
  const rec = actor as {
    id?: string;
    uuid?: string;
    system?: {
      attributes?: {
        hp?: { value?: number; temp?: number; nonlethal?: number };
        vigor?: { value?: number; temp?: number };
        wounds?: { value?: number };
      };
    };
  } | null;
  const attrs = rec?.system?.attributes ?? {};
  const hp = attrs.hp ?? {};
  return {
    actorUuid: String(rec?.uuid ?? rec?.id ?? "unknown"),
    hp: Number(hp.value ?? 0),
    temp: Number(hp.temp ?? 0),
    nonlethal: Number(hp.nonlethal ?? 0),
    ...(typeof attrs.vigor?.value === "number" ? { vigor: attrs.vigor.value } : {}),
    ...(typeof attrs.vigor?.temp === "number" ? { tempVigor: attrs.vigor.temp } : {}),
    ...(typeof attrs.wounds?.value === "number" ? { wounds: attrs.wounds.value } : {}),
  };
}

export async function handlePF1NextSpellOrEnricherAction(
  payload: ChatActionPayload & { readonly width?: number | null },
  message: MessageLikeRecord | null,
  runtime: FoundryRuntimeAdapter,
): Promise<SpellActionOutcome> {
  const notify = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
  const msgFlags = message?.flags?.["pf1-next"];
  const msgId = typeof message?.id === "string" && message.id.length > 0 ? message.id : null;
  const isGM = Boolean(runtime.game?.user?.isGM);

  const getSpellResolution = (): SpellCastResolution | null => {
    if (!msgFlags || msgFlags.type !== "spell-cast") return null;
    if (isGM) {
      return findPersistedGmSpellSnapshot(msgId, runtime)
        ?? (msgFlags.resolution && typeof msgFlags.resolution === "object" ? (msgFlags.resolution as SpellCastResolution) : null)
        ?? resolveSpellReplayFromMessage(msgFlags, runtime);
    }
    return msgFlags.resolution && typeof msgFlags.resolution === "object"
      ? (msgFlags.resolution as SpellCastResolution)
      : null;
  };

  // 1. Quiet in-place Saving Throw (per-target PC button OR header Save button)
  if (payload.action === "pf1-next-save") {
    const saveType: SaveKey = payload.saveType
      ?? ((msgFlags?.saveSpec as { type?: SaveKey } | undefined)?.type ?? "ref");
    const saveLabels: Record<SaveKey, string> = { fort: "Fortitude", ref: "Reflex", will: "Will" };

    // Resolve the rolling actor (explicit row target, or user's controlled token / assigned character)
    let targetTokenId = payload.targetId;
    let targetTokenUuid = payload.targetUuid;
    let rollingToken: unknown = null;
    let rollingActor: unknown = null;
    if (targetTokenId || targetTokenUuid) {
      const found = resolveTokenByRef(targetTokenId, targetTokenUuid, runtime);
      if (!found?.actor) {
        notify?.warn?.("Target token is no longer on the active scene.");
        return { applied: false, count: 0, staleTarget: true };
      }
      rollingToken = found.token;
      rollingActor = found.actor;
    } else {
      const controlled = runtime.canvas?.tokens?.controlled ?? [];
      const tok = controlled[0] ?? null;
      if (tok?.actor) {
        rollingToken = tok;
        rollingActor = tok.actor;
        targetTokenId = tok.id ?? null;
        targetTokenUuid = tok.document?.uuid ?? null;
      } else if (runtime.game?.user?.character) {
        const charActor = runtime.game.user.character as {
          id?: string;
          getActiveTokens?: () => Array<{ id?: string; document?: { id?: string; uuid?: string } }>;
        };
        rollingActor = charActor;
        const activeTok = charActor.getActiveTokens?.()?.[0]
          ?? (runtime.canvas?.tokens?.placeables ?? []).find(
            (t) => (t.actor as { id?: string } | undefined)?.id === charActor.id,
          );
        rollingToken = activeTok ?? null;
        targetTokenId = activeTok?.id ?? activeTok?.document?.id ?? null;
        targetTokenUuid = activeTok?.document?.uuid ?? null;
      }
    }

    if (!rollingActor) {
      notify?.warn?.("Select a token or assign a character before rolling a saving throw.");
      return { applied: false, count: 0 };
    }
    const actorRec = rollingActor as { name?: string; isOwner?: boolean };
    if (!isGM && actorRec.isOwner !== true) {
      notify?.warn?.(`Only the GM or owner can roll saves for ${actorRec.name ?? "this actor"}.`);
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }

    const msgAuthorRaw = (message as { author?: { id?: string } | string | null; user?: string | null } | null)?.author
      ?? (message as { user?: string | null } | null)?.user
      ?? null;
    const msgAuthorId = typeof msgAuthorRaw === "string" ? msgAuthorRaw : (msgAuthorRaw?.id ?? null);
    const canEditCardDirectly = isGM || Boolean(msgAuthorId && runtime.game?.user?.id && msgAuthorId === runtime.game.user.id);

    // Non-author Player rolling on ANY GM-authored spell card (private OR non-private):
    // pre-flight check active GM connection, emit authorized socket request with `recipients` + `requestId`, and await GM reply!
    if (!canEditCardDirectly && msgFlags?.type === "spell-cast" && msgId) {
      if (!hasActiveGM(runtime)) {
        notify?.warn?.("No active GM is currently connected to resolve this saving throw.");
        return { applied: false, count: 0 };
      }
      if (!targetTokenId) {
        notify?.warn?.("Place or select your character's token on the active scene before rolling this save.");
        return { applied: false, count: 0 };
      }
      const reply = await emitAuthenticatedSpellActionRequest({
        eventType: "pf1NextSpellSaveRoll",
        replyEventType: "pf1NextSpellSaveRollReply",
        payload: {
          messageId: msgId,
          targetId: targetTokenId,
          targetUuid: targetTokenUuid,
        },
        runtime,
        awaitReply: true,
      });
      if (!reply.ok) {
        notify?.warn?.(`Saving throw for ${actorRec.name ?? "Target"} was not applied (${reply.reason ?? "rejected"}).`);
        return { applied: false, count: 0 };
      }
      notify?.info?.(`Saving throw resolved by GM for ${actorRec.name ?? "Target"}.`);
      return { applied: true, count: 1, updatedCard: true };
    }

    const resolution = getSpellResolution();
    const localSpatialRef = extractSpatialTokenRef(rollingToken, targetTokenUuid, runtime);
    const contextualDelta = computeContextualSaveDeltaForActor(
      rollingActor,
      saveType,
      resolution?.spellContext ?? (msgFlags?.spellReplay as SpellReplayPayload | undefined)?.spellContext,
      localSpatialRef ? { tokenRef: localSpatialRef } : {},
    );
    const natural = await rollD20Natural(runtime);
    const saveBonus = getActorSaveBonus(rollingActor, saveType) + contextualDelta;
    const isPersistent = Boolean((msgFlags?.saveSpec as { persistent?: boolean } | undefined)?.persistent);
    const persistentNatural = isPersistent ? await rollD20Natural(runtime) : undefined;
    const total = natural + saveBonus;

    if (resolution && message && targetTokenId && canEditCardDirectly) {
      const hasRow = resolution.outcomes.some(
        (o) => o.targetId === targetTokenId || (targetTokenUuid && o.targetUuid === targetTokenUuid),
      );
      if (hasRow) {
        if (isGM) {
          const eligibility = evaluateCardAutomationEligibility({
            messageFlags: msgFlags,
            hasLocalSnapshot: Boolean(findPersistedGmSpellSnapshot(msgId, runtime)),
            runtime,
          });
          if (!eligibility.allowed) {
            notify?.warn?.(eligibility.reason ?? "Automatic spell-card update is paused.");
            return { applied: false, count: 0 };
          }
        }
        const runCardSave = () => serializeSpellCardMutation(msgId, async () => {
          const latest = getSpellResolution() ?? resolution;
          const updated = applyTargetSaveRoll(latest, targetTokenId!, natural, {
            ...(persistentNatural !== undefined ? { persistentNatural } : {}),
            saveBonusOverride: saveBonus,
          });
          if (updated === latest) return "already-resolved";
          const ok = await persistUpdatedSpellCard(message, updated, runtime);
          return ok ? "updated" : "persist-failed";
        });
        let appliedRow: string;
        if (isGM) {
          const exec = await withExclusiveGmWriter(runtime, runCardSave);
          if (!exec.executed) {
            notify?.warn?.(exec.reason);
            return { applied: false, count: 0 };
          }
          appliedRow = exec.result;
        } else {
          appliedRow = await runCardSave();
        }
        if (appliedRow === "already-resolved") {
          notify?.info?.(`${actorRec.name ?? "Target"}'s saving throw is already resolved on this card.`);
          return { applied: false, count: 0 };
        }
        if (appliedRow === "persist-failed") {
          notify?.warn?.(`Could not update spell card with ${actorRec.name ?? "Target"}'s saving throw.`);
          return { applied: false, count: 0 };
        }
        notify?.info?.(`${actorRec.name ?? "Target"} rolled ${saveLabels[saveType]} ${total} (d20 ${natural} ${saveBonus >= 0 ? "+" : ""}${saveBonus}).`);
        return { applied: true, count: 1, updatedCard: true };
      }
    }

    // Standalone save roll (no matching row on card)
    let dcText = "";
    if (payload.dc !== null && payload.dc !== undefined) {
      const firstPassed = natural === 20 || (natural !== 1 && total >= payload.dc);
      if (firstPassed && isPersistent && persistentNatural !== undefined) {
        const persistTotal = persistentNatural + saveBonus;
        const persistPassed = persistentNatural === 20 || (persistentNatural !== 1 && persistTotal >= payload.dc);
        dcText = ` vs DC ${payload.dc} (Persistent reroll: ${persistTotal} [d20 ${persistentNatural}] — ${persistPassed ? "Passed" : "Failed"})`;
      } else {
        dcText = ` vs DC ${payload.dc} (${firstPassed ? "Passed" : "Failed"})`;
      }
    }
    notify?.info?.(`${actorRec.name ?? "Target"} rolled ${saveLabels[saveType]} ${total} (d20 ${natural} ${saveBonus >= 0 ? "+" : ""}${saveBonus})${dcText}.`);
    return { applied: true, count: 1 };
  }

  // 2. GM Batch Roll All Pending NPC Saves
  if (payload.action === "pf1-next-roll-npc-saves") {
    if (!isGM) {
      notify?.warn?.("Only the GM can roll pending NPC saves.");
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }
    if (!message) {
      notify?.warn?.("Spell card data is unavailable.");
      return { applied: false, count: 0 };
    }
    const eligibility = evaluateCardAutomationEligibility({
      messageFlags: msgFlags,
      hasLocalSnapshot: Boolean(findPersistedGmSpellSnapshot(msgId, runtime)),
      runtime,
    });
    if (!eligibility.allowed) {
      notify?.warn?.(eligibility.reason ?? "Automatic NPC save rolling is paused for this card.");
      return { applied: false, count: 0 };
    }
    const exec = await withExclusiveGmWriter(runtime, () =>
      serializeSpellCardMutation(msgId, async () => {
        const resolution = getSpellResolution();
        if (!resolution) return { status: "missing" as const, count: 0 };
        const pendingNpcs = resolution.outcomes.filter((o) => o.isNpc && o.sr.overcome && o.save?.status === "pending");
        if (pendingNpcs.length === 0) return { status: "none" as const, count: 0 };
        let updated = resolution;
        for (const npc of pendingNpcs) {
          const nat = await rollD20Natural(runtime);
          const persistNat = resolution.saveSpec?.persistent ? await rollD20Natural(runtime) : undefined;
          updated = applyTargetSaveRoll(updated, npc.targetId, nat, {
            ...(persistNat !== undefined ? { persistentNatural: persistNat } : {}),
          });
        }
        const persisted = await persistUpdatedSpellCard(message, updated, runtime);
        if (!persisted) return { status: "persist-failed" as const, count: 0 };
        return { status: "ok" as const, count: pendingNpcs.length };
      }),
    );
    if (!exec.executed) {
      notify?.warn?.(exec.reason);
      return { applied: false, count: 0 };
    }
    if (exec.result.status === "missing") {
      notify?.warn?.("Spell card data is unavailable.");
      return { applied: false, count: 0 };
    }
    if (exec.result.status === "persist-failed") {
      notify?.warn?.("Could not persist updated NPC saving throws to the spell card.");
      return { applied: false, count: 0 };
    }
    if (exec.result.status === "none") {
      notify?.info?.("All NPC saves are already resolved.");
      return { applied: false, count: 0 };
    }
    notify?.info?.(`Resolved ${exec.result.count} NPC saving throw(s).`);
    return { applied: true, count: exec.result.count, updatedCard: true };
  }

  // 3. GM Batch Apply All Resolved Spell Damage (strict card -> sorted actors lock order, canonical opIds,
  // live finite-DR recomputation, resumable when saves/SR still pending, hidden receipts strictly private!)
  if (payload.action === "pf1-next-apply-all-damage") {
    if (!isGM) {
      notify?.warn?.("Only the GM can batch-apply spell damage to all targets.");
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }
    const eligibility = evaluateCardAutomationEligibility({
      messageFlags: msgFlags,
      hasLocalSnapshot: Boolean(findPersistedGmSpellSnapshot(msgId, runtime)),
      runtime,
    });
    if (!eligibility.allowed) {
      notify?.warn?.(eligibility.reason ?? "Auto-apply is paused for this card.");
      return { applied: false, count: 0 };
    }
    const allowAutoHidden = isAutoHiddenTargetMutationAllowed(runtime);
    const cardTimestamp = Number((message as { timestamp?: number } | null)?.timestamp ?? Date.now()) || Date.now();
    const preResolution = getSpellResolution();
    const targetActorKeys: string[] = [];
    if (preResolution) {
      for (const o of preResolution.outcomes) {
        const found = resolveTokenByRef(o.targetId, o.targetUuid, runtime);
        if (found?.actor) targetActorKeys.push(getActorLockKey(found.actor));
      }
    }

    const exec = await withExclusiveGmWriter(runtime, () =>
      withOrderedLocks({ cardMessageId: msgId, actorKeys: targetActorKeys }, async () => {
        const resolution = getSpellResolution();
        if (!resolution) {
          return { missing: true, totalAppliedTargets: 0, skippedHiddenCount: 0, pendingSaveCount: 0, pendingSrCount: 0 };
        }
        const publicAppliedMap = (msgFlags?.appliedButtons ?? {}) as Record<string, boolean>;
        const privateAppliedMap = readPrivateAppliedButtons(msgId, runtime);
        const newlyAppliedPublicKeys: Record<string, boolean> = {};
        const newlyAppliedPrivateKeys: Record<string, boolean> = {};
        const undoBeforeByUuid = new Map<string, ActorHealthSnapshot>();
        const undoAfterByUuid = new Map<string, ActorHealthSnapshot>();
        const undoActorsByUuid = new Map<string, unknown>();
        const collectedOpIds: string[] = [];
        const hiddenActorUuids = new Set<string>();
        let totalAppliedTargets = 0;
        let skippedHiddenCount = 0;
        let pendingSaveCount = 0;
        let pendingSrCount = 0;

        for (const outcome of resolution.outcomes) {
          if (outcome.sr.status === "pending") {
            pendingSrCount += 1;
            continue;
          }
          if (outcome.save?.status === "pending") {
            pendingSaveCount += 1;
            continue;
          }
          const drPoolUpdates = (outcome.damage?.poolUpdates ?? [])
            .filter((u) => (u.kind === "dr" || u.kind === "energy-resistance") && Number(u.absorbed ?? 0) > 0) as unknown as readonly Record<string, unknown>[];
          const healAmount = Math.max(0, Math.floor(Number(outcome.hpHealAmount ?? 0) || 0));
          if (outcome.finalHpDamage <= 0 && healAmount <= 0 && drPoolUpdates.length === 0) continue;

          const isHiddenOrSecret = Boolean(outcome.hidden || outcome.disposition === "secret");
          if (isHiddenOrSecret && !allowAutoHidden) {
            skippedHiddenCount += 1;
            continue;
          }

          const rowKey = buildChatButtonKey({
            action: "pf1-next-apply-target-damage",
            ratio: "1",
            targetUuid: outcome.targetUuid ?? undefined,
            targetId: outcome.targetId,
          });
          if (publicAppliedMap[rowKey] || privateAppliedMap[rowKey]) continue;

          const spellTraits = (resolution.spellContext?.descriptors ?? []).filter(Boolean);
          const preMitigatedParts = (outcome.damage?.partBreakdowns ?? [])
            .filter((p) => p.finalDamage > 0)
            .map((p) => ({
              damageType: p.damageType,
              finalAmount: p.finalDamage,
              ...(spellTraits.length > 0 ? { traits: spellTraits } : {}),
            }));
          const taggedRawParts = outcome.rawDamageParts.map((p) => (
            spellTraits.length > 0
              ? { ...p, traits: [...new Set([...(p.traits ?? []), ...spellTraits])] }
              : p
          ));
          const foundTok = resolveTokenByRef(outcome.targetId, outcome.targetUuid, runtime);
          const actorRec = foundTok?.actor as { uuid?: string; id?: string } | undefined;
          const targetStorageKey = String(actorRec?.uuid ?? actorRec?.id ?? outcome.targetUuid ?? outcome.targetId);
          if (actorRec && !undoBeforeByUuid.has(targetStorageKey)) {
            undoBeforeByUuid.set(targetStorageKey, captureSpellActorHealthSnapshot(actorRec));
            undoActorsByUuid.set(targetStorageKey, actorRec);
          }
          if (isHiddenOrSecret) {
            hiddenActorUuids.add(targetStorageKey);
          }
          const opId = msgId
            ? buildCanonicalOpId({
                messageId: msgId,
                semanticAction: "apply-damage",
                attackIndex: null,
                targetStorageKey,
              })
            : null;
          const saveContext = outcome.save && (outcome.save.status === "pass" || outcome.save.status === "fail")
            ? { saveType: outcome.save.saveType, saveEffect: outcome.save.effect, result: outcome.save.status }
            : undefined;

          const effectiveApplyValue = healAmount > 0 && outcome.finalHpDamage <= 0 ? -healAmount : outcome.finalHpDamage;
          const res = await handlePF1NextChatAction(
            {
              action: "pf1-next-apply-target-damage",
              targetId: outcome.targetId,
              targetUuid: outcome.targetUuid,
              attackIndex: null,
              value: effectiveApplyValue,
              ratio: 1,
              conditionId: null,
              duration: null,
              isSpellOrSupernatural: true,
              ...(saveContext ? { saveContext } : {}),
              ...(taggedRawParts.length > 0 ? { rawHitParts: taggedRawParts } : {}),
              ...(preMitigatedParts.length > 0 ? { preMitigatedParts } : {}),
              ...(typeof outcome.damage?.regenerationSuppressed === "boolean"
                ? {
                    regenerationSuppressed: outcome.damage.regenerationSuppressed,
                    ...(outcome.damage.regenerationSuppressedBy?.length
                      ? { regenerationSuppressedBy: outcome.damage.regenerationSuppressedBy }
                      : {}),
                  }
                : {}),
              ...(drPoolUpdates.length > 0 ? { drPoolUpdates } : {}),
              ...(opId ? { opId, messageId: msgId, cardTimestamp, isHiddenOrSecret } : {}),
              _locksHeld: true,
            },
            runtime,
          );
          if (res.applied || (res.mitigatedZeroCount ?? 0) > 0) {
            totalAppliedTargets += 1;
            if (Array.isArray(res.appliedOpIds)) {
              collectedOpIds.push(...res.appliedOpIds);
            }
            if (actorRec) {
              undoAfterByUuid.set(targetStorageKey, captureSpellActorHealthSnapshot(actorRec));
            }
            if (isHiddenOrSecret) {
              newlyAppliedPrivateKeys[rowKey] = true;
            } else {
              newlyAppliedPublicKeys[rowKey] = true;
            }
          }
        }

        if (Object.keys(newlyAppliedPrivateKeys).length > 0) {
          await recordPrivateAppliedButtons(msgId, newlyAppliedPrivateKeys, runtime);
        }
        if (
          Object.keys(newlyAppliedPublicKeys).length > 0
          && message
          && typeof (message as { setFlag?: (s: string, k: string, v: unknown) => Promise<unknown> }).setFlag === "function"
        ) {
          try {
            await (message as { setFlag: (s: string, k: string, v: unknown) => Promise<unknown> }).setFlag("pf1-next", "appliedButtons", {
              ...publicAppliedMap,
              ...newlyAppliedPublicKeys,
            });
          } catch {
            // Non-fatal
          }
        }
        const undoEntries: SpellUndoHealthEntry[] = [];
        for (const [uuid, afterSnap] of undoAfterByUuid) {
          const beforeSnap = undoBeforeByUuid.get(uuid);
          if (beforeSnap) {
            undoEntries.push({ actorUuid: uuid, before: beforeSnap, after: afterSnap });
          }
        }
        return {
          missing: false,
          totalAppliedTargets,
          skippedHiddenCount,
          pendingSaveCount,
          pendingSrCount,
          undoEntries,
          undoActorsByUuid,
          collectedOpIds,
          appliedPublicButtonKeys: Object.keys(newlyAppliedPublicKeys),
          appliedPrivateButtonKeys: Object.keys(newlyAppliedPrivateKeys),
          hiddenActorUuids,
        };
      }),
    );

    if (!exec.executed) {
      notify?.warn?.(exec.reason);
      return { applied: false, count: 0 };
    }
    const batchResult = exec.result;
    if (batchResult.missing) {
      notify?.warn?.("Spell damage resolution data is unavailable.");
      return { applied: false, count: 0 };
    }
    if (batchResult.skippedHiddenCount > 0) {
      notify?.warn?.(
        `Skipped ${batchResult.skippedHiddenCount} hidden/secret target(s) because automatic hidden-target mutation is disabled in world settings.`,
      );
    }
    if (batchResult.totalAppliedTargets === 0 && batchResult.skippedHiddenCount === 0) {
      notify?.info?.("No pending target damage remaining to apply.");
    }
    const fullyApplied = batchResult.pendingSaveCount === 0
      && batchResult.pendingSrCount === 0
      && batchResult.skippedHiddenCount === 0;
    return {
      applied: batchResult.totalAppliedTargets > 0,
      count: batchResult.totalAppliedTargets,
      pendingSaveCount: batchResult.pendingSaveCount,
      pendingSrCount: batchResult.pendingSrCount,
      fullyApplied,
      ...(batchResult.collectedOpIds?.length ? { appliedOpIds: batchResult.collectedOpIds } : {}),
      ...(batchResult.undoEntries?.length ? { undoEntries: batchResult.undoEntries } : {}),
      ...(batchResult.undoActorsByUuid && batchResult.undoActorsByUuid.size > 0
        ? { undoActorsByUuid: batchResult.undoActorsByUuid }
        : {}),
      ...(batchResult.appliedPublicButtonKeys?.length
        ? { appliedPublicButtonKeys: batchResult.appliedPublicButtonKeys }
        : {}),
      ...(batchResult.appliedPrivateButtonKeys?.length
        ? { appliedPrivateButtonKeys: batchResult.appliedPrivateButtonKeys }
        : {}),
      ...(batchResult.hiddenActorUuids && batchResult.hiddenActorUuids.size > 0
        ? { hiddenActorUuids: batchResult.hiddenActorUuids }
        : {}),
    };
  }

  // 4. Caster Spell Resistance Check (`pf1-next-sr`) — strictly pending targets only; non-GM routes over authorized socket!
  if (payload.action === "pf1-next-sr") {
    const resolution = getSpellResolution();
    const replayCaster = (msgFlags?.spellReplay as SpellReplayPayload | undefined)?.caster;
    if (!resolution && typeof replayCaster?.casterLevel !== "number") {
      notify?.warn?.("Only the GM can roll Spell Resistance checks for hidden NPC casters.");
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }

    if (!isGM && msgFlags?.type === "spell-cast" && msgId) {
      if (!hasActiveGM(runtime)) {
        notify?.warn?.("No active GM is currently connected to resolve Spell Resistance.");
        return { applied: false, count: 0 };
      }
      const reply = await emitAuthenticatedSpellActionRequest({
        eventType: "pf1NextSpellSrRoll",
        replyEventType: "pf1NextSpellSrRollReply",
        payload: {
          messageId: msgId,
          targetId: payload.targetId ?? null,
          targetUuid: payload.targetUuid ?? null,
        },
        runtime,
        awaitReply: true,
      });
      if (!reply.ok) {
        notify?.warn?.(`Spell Resistance check was not applied (${reply.reason ?? "rejected"}).`);
        return { applied: false, count: 0 };
      }
      notify?.info?.("Spell Resistance check resolved by GM.");
      return { applied: true, count: 1, updatedCard: true };
    }

    const nat = await rollD20Natural(runtime);
    const cl = resolution?.caster.casterLevel ?? Number(replayCaster?.casterLevel ?? 1);
    const sp = resolution?.caster.spellPenetrationBonus ?? Number(replayCaster?.spellPenetrationBonus ?? 0);
    const total = nat + cl + sp;

    if (resolution && message && isGM) {
      const pendingTargetId = payload.targetId
        ? (resolution.outcomes.find((o) => o.targetId === payload.targetId && o.sr.status === "pending")?.targetId ?? null)
        : (resolution.outcomes.find((o) => o.sr.status === "pending")?.targetId ?? null);
      if (pendingTargetId) {
        const eligibility = evaluateCardAutomationEligibility({
          messageFlags: msgFlags,
          hasLocalSnapshot: Boolean(findPersistedGmSpellSnapshot(msgId, runtime)),
          runtime,
        });
        if (!eligibility.allowed) {
          notify?.warn?.(eligibility.reason ?? "Automatic Spell Resistance update is paused for this card.");
          return { applied: false, count: 0 };
        }
        const exec = await withExclusiveGmWriter(runtime, () =>
          withCardLock(msgId, async () => {
            const latest = getSpellResolution() ?? resolution;
            const updated = applyTargetSrRoll(latest, pendingTargetId, nat, { autoResolveSave: false });
            if (updated === latest) return "already-resolved";
            const ok = await persistUpdatedSpellCard(message, updated, runtime);
            return ok ? "updated" : "persist-failed";
          }),
        );
        if (!exec.executed) {
          notify?.warn?.(exec.reason);
          return { applied: false, count: 0 };
        }
        const srState = exec.result;
        if (srState === "already-resolved") {
          notify?.info?.("Spell Resistance check is already resolved for this target.");
          return { applied: false, count: 0 };
        }
        if (srState === "persist-failed") {
          notify?.warn?.("Could not update spell card with Spell Resistance result.");
          return { applied: false, count: 0 };
        }
        notify?.info?.(`Caster Level check vs SR: ${total} (d20 ${nat} + ${cl} CL${sp ? ` + ${sp} SP` : ""}).`);
        return { applied: true, count: 1, updatedCard: true };
      }
      if (resolution.outcomes.length > 0) {
        notify?.info?.("All Spell Resistance checks on this card are already resolved.");
        return { applied: false, count: 0 };
      }
    }

    notify?.info?.(`Spell Resistance check: ${total} (d20 ${nat} + ${cl} CL${sp ? ` + ${sp} SP` : ""}).`);
    return { applied: true, count: 1 };
  }

  // 5. Apply Effect / Inline `@Effect[uuid]`
  if (payload.action === "pf1-next-apply-effect" || payload.action === "pf1-next-effect") {
    const uuid = payload.uuid;
    if (!uuid) {
      notify?.warn?.("Effect reference UUID is missing.");
      return { applied: false, count: 0 };
    }
    const { actors } = resolveTargetActors(payload.targetId, payload.targetUuid, runtime);
    const owned = actors.filter((a) => isGM || (a as { isOwner?: boolean }).isOwner === true) as EnricherTargetActor[];
    if (owned.length === 0) {
      notify?.warn?.("Target or select an owned token before applying an effect.");
      return { applied: false, count: 0 };
    }
    const lookupAsync = runtime.fromUuid ?? (globalThis as { fromUuid?: (u: string) => Promise<unknown> }).fromUuid;
    let sourceDoc: Record<string, unknown> | null = null;
    if (typeof lookupAsync === "function") {
      try {
        const resolved = await lookupAsync(uuid);
        if (resolved && typeof resolved === "object") {
          const rec = resolved as { toObject?: () => Record<string, unknown> };
          sourceDoc = typeof rec.toObject === "function" ? rec.toObject() : (resolved as Record<string, unknown>);
        }
      } catch {
        sourceDoc = null;
      }
    }
    if (!sourceDoc) {
      notify?.warn?.(`Effect "${uuid}" could not be found.`);
      return { applied: false, count: 0 };
    }
    const durationSeconds = parseEffectDurationSeconds(payload.duration);
    const effectName = String(sourceDoc.name ?? uuid.split(".").pop() ?? "Effect");
    const readActorItemIds = (a: unknown): Set<string> => {
      const ids = new Set<string>();
      const items = (a as { items?: Iterable<{ id?: string; _id?: string }> } | null)?.items;
      if (items) {
        for (const it of items) {
          const id = String(it?.id ?? it?._id ?? "");
          if (id) ids.add(id);
        }
      }
      return ids;
    };
    const beforeIdsByActor = new Map<object, Set<string>>();
    for (const target of owned) {
      beforeIdsByActor.set(target as object, readActorItemIds(target));
    }
    const res = await applyToAllTargets(owned, {
      uuid,
      name: effectName,
      type: String(sourceDoc.type ?? "buff"),
      ...(payload.level !== null && payload.level !== undefined ? { level: payload.level } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(sourceDoc.system && typeof sourceDoc.system === "object"
        ? { system: sourceDoc.system as Record<string, unknown> }
        : {}),
    });
    const createdEffectRefs: SpellCreatedEffectRef[] = [];
    for (const target of owned) {
      const beforeIds = beforeIdsByActor.get(target as object) ?? new Set<string>();
      const afterIds = readActorItemIds(target);
      const newlyCreated: string[] = [];
      for (const id of afterIds) {
        if (!beforeIds.has(id)) newlyCreated.push(id);
      }
      const actorRec = target as { uuid?: string; id?: string };
      createdEffectRefs.push({
        actorUuid: String(actorRec.uuid ?? actorRec.id ?? "unknown"),
        actor: target,
        itemIds: newlyCreated,
        effectName,
      });
    }
    if (res.appliedCount > 0) {
      notify?.info?.(`Applied ${effectName} to ${res.appliedCount} target(s).`);
    } else {
      notify?.warn?.(`Could not apply ${effectName} to any target.`);
    }
    return {
      applied: res.appliedCount > 0,
      count: res.appliedCount,
      ...(res.appliedCount > 0 && createdEffectRefs.length > 0 ? { createdEffectRefs } : {}),
    };
  }

  // 6. Re-place AoE Template / Inline `@Template[type:burst|distance:20|width:10]`
  if (payload.action === "pf1-next-template") {
    const placeRegion = runtime.canvas?.regions?.placeRegion;
    if (!runtime.canvas?.scene || typeof placeRegion !== "function") {
      notify?.warn?.("An active scene is required to place a template.");
      return { applied: false, count: 0 };
    }
    const tplType = payload.templateType ?? "burst";
    const distanceFt = Math.max(5, Number(payload.distance ?? 20) || 20);
    const rawWidth = Number(payload.width);
    const widthFt = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : null;
    const pxPerFt = Number(runtime.canvas.dimensions?.distancePixels ?? 20) || 20;
    const gridDistFt = Number(runtime.canvas.grid?.distance ?? runtime.canvas.dimensions?.distance ?? 5) || 5;
    const lineWidthPx = Math.max(1, Math.round((widthFt ?? gridDistFt) * pxPerFt));
    const radiusPx = distanceFt * pxPerFt;
    const rectHeightPx = widthFt !== null ? Math.max(1, Math.round(widthFt * pxPerFt)) : radiusPx;
    const shape: Record<string, unknown> = tplType === "cone"
      ? { type: "cone", x: 0, y: 0, radius: radiusPx, angle: runtime.canvas.grid?.isHexagonal ? 60 : 90, rotation: 0 }
      : (tplType === "line" || tplType === "ray"
          ? { type: "line", x: 0, y: 0, length: radiusPx, width: lineWidthPx, rotation: 0 }
          : (tplType === "rect" || tplType === "rectangle"
              ? { type: "rectangle", x: 0, y: 0, width: radiusPx, height: rectHeightPx }
              : { type: "circle", x: 0, y: 0, radius: radiusPx }));
    try {
      await placeRegion(
        {
          name: `${distanceFt}-ft ${tplType}`,
          color: runtime.game?.user?.color ?? "#3a7ca5",
          shapes: [shape],
          highlightMode: "coverage",
          displayMeasurements: false,
          restriction: { enabled: true, type: "move", priority: 0 },
          ...(runtime.canvas.level?.id ? { levels: [runtime.canvas.level.id] } : {}),
        },
        { create: true, allowEmpty: true },
      );
      return { applied: true, count: 1 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "template placement failed";
      notify?.warn?.(`Could not place ${distanceFt}-ft ${tplType} template: ${msg}`);
      return { applied: false, count: 0 };
    }
  }

  // 7. Concentration Check (`pf1-next-concentration`)
  if (payload.action === "pf1-next-concentration") {
    const situation: ConcentrationSituation = payload.situation ?? "defensive";
    const controlled = runtime.canvas?.tokens?.controlled?.[0]?.actor ?? runtime.game?.user?.character ?? null;
    const casterUuid = typeof msgFlags?.casterActorUuid === "string" ? msgFlags.casterActorUuid : null;
    const resolvedCaster = casterUuid ? resolveTokenByRef(null, casterUuid, runtime)?.actor : null;
    const ownedCaster = resolvedCaster && (isGM || (resolvedCaster as { isOwner?: boolean }).isOwner === true)
      ? resolvedCaster
      : null;
    const ownedControlled = controlled && (isGM || (controlled as { isOwner?: boolean }).isOwner === true)
      ? controlled
      : null;
    const actor = ownedCaster ?? ownedControlled;
    if (!actor) {
      notify?.warn?.("Select the caster's token before rolling Concentration.");
      return { applied: false, count: 0 };
    }
    const spellReplay = msgFlags?.spellReplay as SpellReplayPayload | undefined;
    const spellLevel = Number(spellReplay?.spellLevel ?? 1);
    const isSpellLike = Boolean(spellReplay?.isSpellLike);
    const hasThoughtComponent = !isSpellLike && Boolean(payload.hasThoughtComponent ?? spellReplay?.hasThoughtComponent);
    const centeredSelf = Boolean(payload.centeredSelf);
    const dcResult = computeConcentrationDC({
      situation,
      spellLevel,
      ...(typeof payload.damageTaken === "number" && Number.isFinite(payload.damageTaken)
        ? { damageTaken: payload.damageTaken }
        : {}),
      ...(typeof payload.enemyCmb === "number" && Number.isFinite(payload.enemyCmb)
        ? { enemyCmb: payload.enemyCmb }
        : {}),
      ...(typeof payload.distractingSpellDc === "number" && Number.isFinite(payload.distractingSpellDc)
        ? { distractingSpellDc: payload.distractingSpellDc }
        : {}),
      hasThoughtComponent,
      centeredSelf,
    });
    const dc = typeof payload.dc === "number" && Number.isFinite(payload.dc) ? payload.dc : dcResult.dc;
    const nat = await rollD20Natural(runtime);
    const actorRec = actor as {
      items?: Iterable<{
        id?: string;
        _id?: string;
        name?: string;
        type?: string;
        system?: {
          identifier?: string;
          tag?: string;
          ability?: string;
          disabled?: boolean;
          concentration?: { total?: number };
          cl?: { total?: number };
        };
      }>;
      system?: {
        abilities?: Record<string, { mod?: number }>;
        attributes?: {
          hd?: { total?: number };
          spells?: {
            spellbooks?: Record<string, {
              ability?: string;
              cl?: { total?: number };
              concentration?: { total?: number };
            }>;
          };
        };
        details?: { level?: { value?: number }; hd?: { total?: number } };
      };
    };
    const actorItems = Array.from(actorRec.items ?? []);
    const targetProfileId = String(payload.profileId ?? spellReplay?.profileId ?? "").trim();
    const spellcastingItems = actorItems.filter((i) => i?.type === "spellcasting");
    const matchedProfileItem = targetProfileId
      ? spellcastingItems.find(
          (i) => i.id === targetProfileId || i._id === targetProfileId || i.system?.identifier === targetProfileId || i.system?.tag === targetProfileId,
        )
      : spellcastingItems[0];
    const spellbooks = actorRec.system?.attributes?.spells?.spellbooks;
    const matchedLegacyBook = targetProfileId && spellbooks?.[targetProfileId]
      ? spellbooks[targetProfileId]
      : (spellbooks?.primary ?? (spellbooks ? Object.values(spellbooks)[0] : undefined));

    // Look up exact profileId concentration.total first, falling back to CL + castingAbilityMod (CL + Cha for SLAs)
    const explicitConc =
      (typeof matchedProfileItem?.system?.concentration?.total === "number" && Number.isFinite(matchedProfileItem.system.concentration.total)
        ? matchedProfileItem.system.concentration.total
        : undefined)
      ?? (typeof matchedLegacyBook?.concentration?.total === "number" && Number.isFinite(matchedLegacyBook.concentration.total)
        ? matchedLegacyBook.concentration.total
        : undefined);

    let baseConcBonus: number;
    if (explicitConc !== undefined) {
      baseConcBonus = Math.trunc(explicitConc);
    } else {
      const ablKey = String(
        matchedProfileItem?.system?.ability
        ?? matchedLegacyBook?.ability
        ?? (isSpellLike ? "cha" : "int"),
      ).toLowerCase();
      const ablMod = Math.trunc(Number(actorRec.system?.abilities?.[ablKey]?.mod ?? 0) || 0);
      const fallbackCl = Number(
        matchedProfileItem?.system?.cl?.total
        ?? matchedLegacyBook?.cl?.total
        ?? spellReplay?.caster?.casterLevel
        ?? (isSpellLike
          ? (actorRec.system?.attributes?.hd?.total ?? actorRec.system?.details?.hd?.total ?? actorRec.system?.details?.level?.value)
          : actorRec.system?.details?.level?.value)
        ?? 1,
      );
      baseConcBonus = (Number.isFinite(fallbackCl) ? Math.max(0, Math.trunc(fallbackCl)) : 1) + ablMod;
    }

    // Restrict Combat Casting lookup strictly to active feat/feature items!
    const hasCombatCasting = (situation === "defensive" || situation === "grappled")
      && actorItems.some((i) => {
        const t = String(i?.type ?? "").toLowerCase();
        return (t === "feat" || t === "feature")
          && i?.system?.disabled !== true
          && /^combat\s+casting$/i.test(String(i?.name ?? "").trim());
      });
    const concBonus = baseConcBonus + (hasCombatCasting ? 4 : 0);
    const total = nat + concBonus;
    const passed = total >= dc;
    const ccNote = hasCombatCasting ? " [Combat Casting +4]" : "";
    notify?.info?.(`Concentration (${situation}): ${total} (d20 ${nat} ${concBonus >= 0 ? "+" : ""}${concBonus}${ccNote}) vs DC ${dc} — ${passed ? "Success" : "Spell Lost"}.`);
    return { applied: true, count: 1 };
  }

  // 8. Inline `@Check[type:will|dc:23]` & Bound Turn-Tick Checks (`stabilize` / `extinguish`)
  if (payload.action === "pf1-next-check") {
    const checkType = payload.checkType ?? "will";
    let targets: unknown[];
    if (payload.targetId || payload.targetUuid) {
      const bound = resolveTokenByRef(payload.targetId, payload.targetUuid, runtime);
      if (!bound?.actor) {
        notify?.warn?.("Target token is no longer on the active scene.");
        return { applied: false, count: 0, staleTarget: true };
      }
      targets = [bound.actor];
    } else {
      const controlled = runtime.canvas?.tokens?.controlled ?? [];
      targets = controlled.length > 0
        ? controlled.map((t) => t.actor).filter(Boolean)
        : (runtime.game?.user?.character ? [runtime.game.user.character] : []);
    }
    if (targets.length === 0) {
      notify?.warn?.("Select a token before rolling an inline check.");
      return { applied: false, count: 0 };
    }
    const owned = targets.filter((a) => isGM || (a as { isOwner?: boolean }).isOwner === true);
    if (owned.length === 0) {
      notify?.warn?.("Only the GM or owner can roll checks for selected tokens.");
      return { applied: false, count: 0, unauthorizedCount: targets.length };
    }
    const isSave = checkType === "fort" || checkType === "ref" || checkType === "will";
    const summaries: string[] = [];
    let resolvedCount = 0;
    for (const actor of owned) {
      const actorRec = actor as {
        name?: string;
        statuses?: Set<string> | readonly string[];
        setCondition?: (id: string, enabled: boolean) => Promise<unknown>;
        setConditions?: (map: Record<string, boolean>) => Promise<unknown>;
        toggleStatusEffect?: (id: string, opts?: Record<string, unknown>) => Promise<unknown>;
        applyDamage?: (amount: number, opts?: Record<string, unknown>) => Promise<unknown>;
        update?: (data: Record<string, unknown>) => Promise<unknown>;
        system?: {
          attributes?: { hp?: { value?: number }; energyDrain?: number };
          skills?: Record<string, { mod?: number }>;
          abilities?: Record<string, { mod?: number }>;
        };
      };

      if (payload.checkAction === "stabilize") {
        const stabParams = computeStabilizeCheckParams(actorRec, payload.dc);
        if (!stabParams.eligible) {
          const reasonMsg = stabParams.reason === "dead"
            ? `${actorRec.name ?? "Actor"} is already dead.`
            : stabParams.reason === "already-stable"
              ? `${actorRec.name ?? "Actor"} is already stable.`
              : stabParams.reason === "undead-or-construct"
                ? `${actorRec.name ?? "Actor"} does not roll to stabilize.`
                : stabParams.reason === "active-regeneration"
                  ? `${actorRec.name ?? "Actor"} has active regeneration and does not need to stabilize.`
                  : `${actorRec.name ?? "Actor"} is no longer dying.`;
          notify?.warn?.(reasonMsg);
          continue;
        }
        const nat = await rollD20Natural(runtime);
        const total = nat + stabParams.conMod - stabParams.energyDrainPenalty;
        const passed = total >= stabParams.dc;
        let outcomeExtra = "";
        if (passed) {
          if (typeof actorRec.setConditions === "function") {
            await actorRec.setConditions({ dying: false, stable: true });
          } else if (typeof actorRec.setCondition === "function") {
            await actorRec.setCondition("dying", false);
            await actorRec.setCondition("stable", true);
          } else if (typeof actorRec.toggleStatusEffect === "function") {
            await actorRec.toggleStatusEffect("stable", { active: true });
            const hasDying = actorRec.statuses instanceof Set
              ? actorRec.statuses.has("dying")
              : Array.isArray(actorRec.statuses) && actorRec.statuses.includes("dying");
            if (hasDying) await actorRec.toggleStatusEffect("dying", { active: false });
          }
          outcomeExtra = " — Stabilized";
        } else {
          // CRB p. 190: Failed stabilize check loses 1 HP (and checks death at -Con)
          if (typeof actorRec.applyDamage === "function") {
            await actorRec.applyDamage(1, { resolveDefenses: false });
          } else if (typeof actorRec.update === "function" && stabParams.liveHp !== null) {
            await actorRec.update({ "system.attributes.hp.value": stabParams.liveHp - 1 });
          }
          const isNowDead = actorRec.statuses instanceof Set
            ? actorRec.statuses.has("dead")
            : Array.isArray(actorRec.statuses) && actorRec.statuses.includes("dead");
          outcomeExtra = isNowDead ? " — Lost 1 HP (Dead)" : " — Lost 1 HP";
        }
        resolvedCount += 1;
        summaries.push(`${actorRec.name ?? "Actor"}: ${total} vs DC ${stabParams.dc} (${passed ? "Pass" : "Fail"}${outcomeExtra})`);
        continue;
      }

      const nat = await rollD20Natural(runtime);
      const energyDrainPenalty = Math.max(0, Math.trunc(Number(actorRec.system?.attributes?.energyDrain ?? 0) || 0));
      const baseMod = resolveActorInlineCheckMod(actor, checkType, energyDrainPenalty);
      const total = nat + baseMod;
      const passed = payload.dc !== null && payload.dc !== undefined
        ? (isSave ? (nat === 20 || (nat !== 1 && total >= payload.dc)) : total >= payload.dc)
        : null;
      let outcomeExtra = "";
      if (passed === true && payload.checkAction === "extinguish") {
        if (typeof actorRec.setCondition === "function") {
          await actorRec.setCondition("burning", false);
        }
        outcomeExtra = " — Flames Extinguished";
      }
      const dcNote = payload.dc !== null && payload.dc !== undefined
        ? ` vs DC ${payload.dc} (${passed ? "Pass" : "Fail"}${outcomeExtra})`
        : "";
      resolvedCount += 1;
      summaries.push(`${actorRec.name ?? "Actor"}: ${total}${dcNote}`);
    }
    if (resolvedCount === 0) {
      return { applied: false, count: 0 };
    }
    notify?.info?.(`${checkType.toUpperCase()} — ${summaries.join("; ")}`);
    return { applied: true, count: resolvedCount };
  }

  // 8b. Bound Turn-Start Confused Behavior Roll (`pf1-next-confused`, CRB p. 566)
  if (payload.action === "pf1-next-confused") {
    let targetActor: unknown = null;
    if (payload.targetId || payload.targetUuid) {
      const bound = resolveTokenByRef(payload.targetId, payload.targetUuid, runtime);
      if (!bound?.actor) {
        notify?.warn?.("Target token is no longer on the active scene.");
        return { applied: false, count: 0, staleTarget: true };
      }
      targetActor = bound.actor;
    } else {
      targetActor = runtime.canvas?.tokens?.controlled?.[0]?.actor ?? runtime.game?.user?.character ?? null;
    }
    if (!targetActor) {
      notify?.warn?.("Select a confused token before rolling behavior.");
      return { applied: false, count: 0 };
    }
    const actorRec = targetActor as { name?: string; isOwner?: boolean };
    if (!isGM && actorRec.isOwner !== true) {
      notify?.warn?.(`Only the GM or owner can roll Confused behavior for ${actorRec.name ?? "this actor"}.`);
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }
    let rollVal = Math.floor(Math.random() * 100) + 1;
    const RollClass = runtime.Roll ?? (globalThis as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
    if (typeof RollClass === "function") {
      try {
        const r = new RollClass("1d100");
        await r.evaluate();
        const n = Number(r.total);
        if (Number.isFinite(n)) rollVal = Math.max(1, Math.min(100, Math.trunc(n)));
      } catch {
        // Keep fallback
      }
    }
    const behavior = rollVal <= 25
      ? "Act normally"
      : (rollVal <= 50
          ? "Do nothing but babble incoherently"
          : (rollVal <= 75
              ? "Deal 1d8 + Str damage to self with item in hand"
              : "Attack nearest creature"));
    notify?.info?.(`${actorRec.name ?? "Combatant"} Confused (d% ${rollVal}): ${behavior}.`);
    return { applied: true, count: 1 };
  }

  // 9. Inline `@Damage[10d6[fire]]`
  if (payload.action === "pf1-next-damage") {
    const formula = payload.formula;
    if (!formula) return { applied: false, count: 0 };
    const parsed = parseDamageEnricher(`@Damage[${formula}]`);
    const parts = parsed?.parts ?? [{ formula, damageType: payload.damageTypes?.[0] ?? "untyped", tags: [] }];
    const RollClass = runtime.Roll ?? (globalThis as { Roll?: FoundryRuntimeAdapter["Roll"] }).Roll;
    const rolledInstances: Array<{ amount: number; damageType: string }> = [];
    let total = 0;

    for (const part of parts) {
      let amount = 0;
      if (typeof RollClass === "function") {
        try {
          const r = new RollClass(part.formula);
          await r.evaluate();
          amount = Math.max(0, Math.floor(Number(r.total) || 0));
        } catch {
          amount = Math.max(0, Math.floor(Number(part.formula) || 0));
        }
      } else {
        const m = /^(\d+)d(\d+)(?:([+-]\d+))?$/i.exec(part.formula.replace(/\s+/g, ""));
        if (m) {
          const cnt = Number(m[1]);
          const sides = Number(m[2]);
          const flat = Number(m[3] ?? 0);
          let sum = flat;
          for (let i = 0; i < cnt; i += 1) sum += Math.floor(Math.random() * sides) + 1;
          amount = Math.max(0, sum);
        } else {
          amount = Math.max(0, Math.floor(Number(part.formula) || 0));
        }
      }
      total += amount;
      rolledInstances.push({ amount, damageType: part.damageType || "untyped" });
    }

    const ChatMsg = runtime.ChatMessage ?? (globalThis as { ChatMessage?: FoundryRuntimeAdapter["ChatMessage"] }).ChatMessage;
    const renderTpl = runtime.foundry?.applications?.handlebars?.renderTemplate
      ?? (globalThis as { renderTemplate?: (p: string, d: Record<string, unknown>) => Promise<string> }).renderTemplate;
    if (ChatMsg && typeof ChatMsg.create === "function") {
      const headline = rolledInstances.map((i) => `${i.amount} ${i.damageType}`).join(" + ");
      const damageInstancesJson = JSON.stringify(rolledInstances);
      const strikeLabel = parsed?.label ?? formula;
      const content = typeof renderTpl === "function"
        ? await renderTpl(DAMAGE_NEXT_CARD_TEMPLATE, {
            strikeLabel,
            attackerName: "Inline Damage",
            damageHeadline: headline,
            grandTotal: total,
            damageInstancesJson,
            detailSummary: formula,
          })
        : `<div class="pf1-next-card"><strong>${escapeSimpleHtml(headline)}</strong> <button type="button" data-action="applyDamageNext" data-value="${total}" data-ratio="1" data-damage-instances="${escapeSimpleHtml(damageInstancesJson)}">Apply</button></div>`;
      await ChatMsg.create({
        content,
        flags: {
          "pf1-next": {
            type: "damage-only",
            damageInstances: rolledInstances,
          },
        },
      });
    } else {
      notify?.info?.(`Rolled ${rolledInstances.map((i) => `${i.amount} ${i.damageType}`).join(" + ")} (${total}).`);
    }
    return { applied: true, count: 1 };
  }

  // 10. Stop Bleed (`pf1-next-stop-bleed` on Turn Start bleed cards)
  if (payload.action === "pf1-next-stop-bleed") {
    const { actors, staleTarget } = resolveTargetActors(payload.targetId, payload.targetUuid, runtime);
    if (staleTarget || actors.length === 0) {
      notify?.warn?.("Target actor could not be found to stop bleeding.");
      return { applied: false, count: 0, staleTarget };
    }
    let stopped = 0;
    for (const actor of actors) {
      const targetActor = actor as {
        name?: string;
        isOwner?: boolean;
        setCondition?: (id: string, enabled: boolean) => Promise<unknown>;
        update?: (data: Record<string, unknown>) => Promise<unknown>;
      };
      if (!isGM && targetActor.isOwner !== true) continue;
      if (typeof targetActor.setCondition === "function") {
        await targetActor.setCondition("bleed", false);
      }
      if (typeof targetActor.update === "function") {
        await targetActor.update({ "flags.pf1-next.-=bleedAmount": null });
      }
      stopped += 1;
    }
    if (stopped > 0) {
      notify?.info?.(`Stopped bleeding on ${stopped} actor(s).`);
    } else {
      notify?.warn?.("Only the GM or owner can stop bleeding on the target actor.");
    }
    return { applied: stopped > 0, count: stopped };
  }

  return { applied: false, count: 0 };
}
