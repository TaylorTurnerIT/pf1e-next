/**
 * PF1e-Next Public Privacy Serializer, Snapshot Store & Chat-Action Primitives (Layer 1).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 (zero behavior change).
 * Strict DAG Layer 1: imports ONLY from Layer 0 (`actor-lock.ts`) and pure engine/combat/template
 * modules (NEVER `spell-card-controller.ts` or `foundry-bindings.ts`).
 */

import type { ReplayRegionGeometry } from "../combat-next/aoe-geometry";
import {
  applyToAllTargets,
  type EnricherTargetActor,
} from "../chat/next-enrichers";
import {
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
  type ActionAttackInput,
  type FullAttackResolutionResult,
  type RecordedAttackDice,
} from "../combat-next/action-resolver";
import type {
  ConcentrationSituation,
  EnergyPolarityMode,
  ShadowMagicSpellConfig,
  SpellCastContextMetadata,
  SpellCastResolution,
  SpellConditionSpec,
  SpellSaveResolutionMode,
  SpellSaveSpec,
} from "../combat-next/spell-resolver";
import {
  buildFoundryFlagMapReplacePatch,
  buildTargetCombatProfileFromToken,
  encodeFoundryFlagKey,
  extractActorDefenses,
  type TargetProfileOverrides,
} from "../combat-next/target-defense-adapter";
import {
  resolveDamage,
  type DamagePart,
  type SaveResolutionContext,
} from "../engine/resistance-dr";
import type { SaveKey } from "../engine/types";
import { getActorLockKey, withOrderedLocks } from "./actor-lock";
import {
  resolveApplyModeAdjustment,
  type SmartApplyMode,
} from "./chat/apply-history";
import {
  getLocalGmSessionId,
  isActiveGmRuntime,
  withExclusiveGmWriter,
  type GmWriterRuntimeLike,
} from "./gm-writer";
import { NPC_COMPACT_TEMPLATE } from "./sheets/npc-compact-sheet";
import { CHARACTER_SHEET_TEMPLATE } from "./sheets/character-sheet";
import { STRIKES_NEXT_TEMPLATE } from "./sheets/strikes-part";
import { ROLL_OPTIONS_DOCK_TEMPLATE } from "./sheets/roll-options-dock";
import { MODIFIER_POPOVER_TEMPLATE } from "./components/modifier-popover";
import { DISBELIEF_TRACKER_TEMPLATE } from "./apps/disbelief-tracker";
import { METAMAGIC_DRAWER_TEMPLATE } from "./apps/metamagic-drawer";
import { BUILD_INSPECTOR_TEMPLATE } from "./apps/build-inspector";
import { PARTY_MONITOR_TEMPLATE } from "./apps/party-monitor";
import { CHARACTER_BUILDER_TEMPLATE } from "./apps/character-builder";

export const ATTACK_NEXT_CARD_TEMPLATE = "systems/pf1-next/templates/chat/attack-next-card.hbs" as const;
export const DAMAGE_NEXT_CARD_TEMPLATE = "systems/pf1-next/templates/chat/damage-next-card.hbs" as const;
export const SPELL_NEXT_CARD_TEMPLATE = "systems/pf1-next/templates/chat/spell-next-card.hbs" as const;
export const TURN_START_STRIP_TEMPLATE = "systems/pf1-next/templates/ux-next/turn-start-strip.hbs" as const;

export const PF1_NEXT_TEMPLATE_PATHS = Object.freeze([
  CHARACTER_SHEET_TEMPLATE,
  STRIKES_NEXT_TEMPLATE,
  ROLL_OPTIONS_DOCK_TEMPLATE,
  MODIFIER_POPOVER_TEMPLATE,
  NPC_COMPACT_TEMPLATE,
  DISBELIEF_TRACKER_TEMPLATE,
  METAMAGIC_DRAWER_TEMPLATE,
  BUILD_INSPECTOR_TEMPLATE,
  PARTY_MONITOR_TEMPLATE,
  CHARACTER_BUILDER_TEMPLATE,
  ATTACK_NEXT_CARD_TEMPLATE,
  DAMAGE_NEXT_CARD_TEMPLATE,
  SPELL_NEXT_CARD_TEMPLATE,
  TURN_START_STRIP_TEMPLATE,
  "systems/pf1-next/templates/ux-next/parts/info-tooltip.hbs",
  "systems/pf1-next/templates/ux-next/parts/detail-tooltip-button.hbs",
  "systems/pf1-next/templates/actors/alt/apps/alt-attack-dialog.hbs",
] as const);

export interface FoundryEnricherEntry {
  id: string;
  pattern: RegExp;
  enricher: (match: RegExpMatchArray, options?: Record<string, unknown>) => Promise<unknown>;
}

export interface FoundryRuntimeAdapter {
  readonly systemId: string;
  readonly CONFIG?: {
    TextEditor?: { enrichers?: FoundryEnricherEntry[] };
    Canvas?: {
      polygonBackends?: {
        move?: {
          testCollision?: (
            origin: { x: number; y: number },
            target: { x: number; y: number },
            options?: Record<string, unknown>,
          ) => boolean;
        };
      };
    };
  };
  readonly Hooks?: {
    on?: (hook: string, fn: (...args: unknown[]) => unknown) => unknown;
  };
  readonly foundry?: {
    utils?: {
      randomID?: (length?: number) => string;
    };
    applications?: {
      apps?: {
        DocumentSheetConfig?: {
          registerSheet?: (
            docClass: unknown,
            scope: string,
            sheetClass: unknown,
            options: Record<string, unknown>,
          ) => unknown;
        };
      };
      api?: {
        HandlebarsApplicationMixin?: (base: unknown) => unknown;
        DialogV2?: {
          confirm?: (options: Record<string, unknown>) => Promise<boolean>;
        };
      };
      sheets?: {
        ActorSheet?: unknown;
      };
      handlebars?: {
        loadTemplates?: (paths: readonly string[]) => Promise<unknown>;
        renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string>;
      };
    };
  };
  readonly Actor?: unknown;
  readonly ChatMessage?: {
    create?: (data: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
    getWhisperRecipients?: (role: string) => unknown[];
    getSpeaker?: (options?: Record<string, unknown>) => Record<string, unknown>;
    applyMode?: (data: Record<string, unknown>, mode: string) => unknown;
  };
  readonly Roll?: new (formula: string) => {
    total?: number;
    dice?: Array<{ results?: Array<{ result?: number }> }>;
    terms?: Array<{ results?: Array<{ result?: number }> }>;
    evaluate: (options?: Record<string, unknown>) => Promise<unknown>;
  };
  readonly fromUuid?: (uuid: string) => Promise<unknown>;
  readonly fromUuidSync?: (uuid: string) => unknown;
  readonly game?: {
    world?: { id?: string };
    system?: { id?: string };
    user?: {
      id?: string;
      isGM?: boolean;
      isActiveGM?: boolean;
      color?: string;
      character?: unknown;
      targets?: Iterable<{ id?: string; uuid?: string; actor?: unknown; document?: { uuid?: string } }>;
    };
    users?: {
      activeGM?: { id?: string; isSelf?: boolean } | null;
      get?: (id: string) => unknown;
      filter?: (fn: (u: { id?: string; isGM?: boolean }) => boolean) => Array<{ id?: string }>;
      [Symbol.iterator]?: () => Iterator<{ id?: string; isGM?: boolean; active?: boolean }>;
    };
    socket?: {
      on?: (channel: string, handler: (payload: unknown, senderId?: string) => unknown) => void;
      emit?: (channel: string, payload: unknown, options?: Record<string, unknown>, ack?: (...args: unknown[]) => void) => void;
    };
    messages?: Iterable<{ id?: string; flags?: Record<string, Record<string, unknown> | undefined> }> & {
      get?: (id: string) => unknown;
      contents?: ReadonlyArray<{ id?: string; flags?: Record<string, Record<string, unknown> | undefined> }>;
    };
    settings?: {
      get?: (scope: string, key: string) => unknown;
      set?: (scope: string, key: string, value: unknown) => Promise<unknown>;
      settings?: { has?: (fullKey: string) => boolean };
      storage?: {
        get?: (scope: string) => unknown;
      };
    };
    actors?: { get?: (id: string) => unknown };
    scenes?: {
      get?: (id: string) => unknown;
      active?: unknown;
    };
  };
  readonly navigator?: GmWriterRuntimeLike["navigator"];
  readonly localStorage?: GmWriterRuntimeLike["localStorage"];
  readonly BroadcastChannel?: GmWriterRuntimeLike["BroadcastChannel"];
  readonly requireExplicitActiveGM?: boolean;
  readonly requireWebLocks?: boolean;
  readonly ui?: {
    notifications?: {
      info?: (msg: string) => unknown;
      warn?: (msg: string) => unknown;
      error?: (msg: string) => unknown;
    };
  };
  readonly canvas?: {
    scene?: { id?: string };
    level?: { id?: string };
    grid?: { isHexagonal?: boolean; distance?: number; size?: number };
    dimensions?: { distancePixels?: number; distance?: number };
    walls?: { placeables?: readonly unknown[] };
    regions?: {
      placeRegion?: (data: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
    };
    tokens?: {
      get?: (id: string) => { id?: string; actor?: unknown; document?: { id?: string; uuid?: string } } | undefined;
      controlled?: Array<{ id?: string; actor?: unknown; document?: { id?: string; uuid?: string } }>;
      placeables?: Array<{
        id?: string;
        actor?: unknown;
        center?: { x: number; y: number };
        getOccupiedCells?: (opts?: { center?: boolean }) => Array<{ x: number; y: number }>;
        document?: {
          id?: string;
          uuid?: string;
          level?: string;
          elevation?: number;
          hidden?: boolean;
          disposition?: number;
          isLarge?: boolean;
          x?: number;
          y?: number;
          width?: number;
          height?: number;
        };
      }>;
    };
  };
}

export interface PF1NextRuntimeRegistrationResult {
  readonly registered: boolean;
  readonly templateCount: number;
  readonly enricherIds: readonly string[];
  readonly registeredCharacterSheet: boolean;
  readonly registeredNpcSheet: boolean;
  readonly registeredChatHook: boolean;
}


export interface RawHitPartInput extends DamagePart {
  readonly hitGroup?: number;
  readonly traits?: readonly string[];
  readonly enhancementBonus?: number;
  readonly isActualAdamantine?: boolean;
  readonly isMagical?: boolean;
  readonly isRanged?: boolean;
  readonly isAreaEffect?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly ignoresDR?: boolean;
  readonly ignoresHardness?: boolean;
  readonly isNaturalAttack?: boolean;
  readonly isChannelEnergy?: boolean;
  readonly fullDamageToObjects?: boolean;
  readonly attackerDrTraits?: readonly string[];
  readonly attackerAlignmentSubtypes?: readonly string[];
  readonly nonlethal?: boolean;
}

export interface PreMitigatedPartInput {
  readonly damageType: string;
  readonly finalAmount: number;
  readonly traits?: readonly string[];
  readonly partTraits?: readonly string[];
  readonly nonlethal?: boolean;
}

export interface ChatActionPayload {
  readonly action: string;
  readonly targetId: string | null;
  readonly targetUuid: string | null;
  readonly attackIndex: number | null;
  readonly attackIndices?: readonly number[];
  readonly value: number | null;
  readonly ratio: number;
  readonly applyMode?: SmartApplyMode;
  readonly conditionId: string | null;
  readonly duration: string | null;
  readonly damageInstances?: readonly Record<string, unknown>[];
  readonly resolveDefenses?: boolean;
  readonly drPoolUpdates?: readonly Record<string, unknown>[];
  readonly preMitigatedParts?: readonly PreMitigatedPartInput[];
  readonly regenerationSuppressed?: boolean;
  readonly regenerationSuppressedBy?: readonly string[];
  readonly nonlethalDamage?: number;
  readonly saveContext?: SaveResolutionContext;
  readonly isSpellOrSupernatural?: boolean;
  readonly isAreaEffect?: boolean;
  readonly isWeaponAttack?: boolean;
  readonly saveType?: SaveKey | null;
  readonly checkType?: string | null;
  readonly checkAction?: string | null;
  readonly dc?: number | null;
  readonly formula?: string | null;
  readonly damageTypes?: readonly string[];
  readonly uuid?: string | null;
  readonly level?: number | null;
  readonly templateType?: string | null;
  readonly distance?: number | null;
  readonly situation?: ConcentrationSituation | null;
  readonly damageTaken?: number | null;
  readonly enemyCmb?: number | null;
  readonly distractingSpellDc?: number | null;
  readonly hasThoughtComponent?: boolean;
  readonly centeredSelf?: boolean;
  readonly profileId?: string | null;
  /** Wave 4 L8 idempotency & live DR recomputation metadata (optional for direct callers). */
  readonly opId?: string | null;
  readonly reapplyNonce?: string | null;
  readonly messageId?: string | null;
  readonly cardTimestamp?: number | null;
  readonly isHiddenOrSecret?: boolean;
  /** Optional per-recipient hidden actor UUIDs for mixed visible/hidden batches (keeps visible recipients on public receipts). */
  readonly hiddenActorUuids?: ReadonlySet<string>;
  readonly rawHitParts?: readonly RawHitPartInput[];
  readonly pinnedActors?: readonly unknown[];
  readonly _locksHeld?: boolean;
}

export interface ChatActionOutcome {
  readonly applied: boolean;
  readonly count: number;
  readonly staleTarget?: boolean;
  readonly unauthorizedCount?: number;
  readonly appliedOpIds?: readonly string[];
  readonly refusedCount?: number;
  readonly mitigatedZeroCount?: number;
  readonly immuneOrSkippedCount?: number;
  readonly duplicateSkippedCount?: number;
  readonly pendingReconcileCount?: number;
  readonly pendingSaveCount?: number;
  readonly pendingSrCount?: number;
  readonly fullyApplied?: boolean;
  readonly updatedCard?: boolean;
}

/**
 * Reads whether world-level GM privacy (`showNpcDcAndAc` / legacy `obscureSaveDCs`) is enabled,
 * independent of whether the executing local user is a GM.
 * Fails closed to `true` when unconfigured (matching live Foundry default `"gm-only"`).
 */
export function isWorldGmPrivacyEnabled(runtime: FoundryRuntimeAdapter): boolean {
  try {
    const showSetting = runtime.game?.settings?.get?.("pf1-next", "showNpcDcAndAc");
    if (showSetting === "always") return false;
    if (showSetting === "gm-only") return true;
    const legacyObscure = runtime.game?.settings?.get?.("pf1-next", "obscureSaveDCs");
    if (typeof legacyObscure === "boolean") return legacyObscure;
  } catch {
    return true;
  }
  return true;
}

/**
 * Unified GM Privacy lookup reconciling `pf1-next.showNpcDcAndAc` and legacy `pf1-next.obscureSaveDCs`.
 */
export function isGmPrivacyEnforced(runtime: FoundryRuntimeAdapter): boolean {
  if (runtime.game?.user?.isGM) return false;
  return isWorldGmPrivacyEnabled(runtime);
}

/**
 * Resolve click action metadata from a PF1e-Next chat card button or inline enricher element.
 */
export function extractChatActionPayload(dataset: Record<string, string | undefined>): ChatActionPayload | null {
  const action = dataset.action?.trim();
  if (!action) return null;

  const rawValue = dataset.value ?? dataset.damage ?? dataset.total;
  const parsedValue = rawValue !== undefined && rawValue !== "" ? Number(rawValue) : null;
  const rawRatio = dataset.ratio;
  const parsedRatio = rawRatio !== undefined && rawRatio !== "" ? Number(rawRatio) : 1;
  const rawIdx = dataset.attackIndex;
  const parsedIdx = rawIdx !== undefined && rawIdx !== "" ? Number(rawIdx) : null;
  const rawDc = dataset.dc;
  const parsedDc = rawDc !== undefined && rawDc !== "" ? Number(rawDc) : null;
  const rawDist = dataset.distance;
  const parsedDist = rawDist !== undefined && rawDist !== "" ? Number(rawDist) : null;
  const rawLevel = dataset.level;
  const parsedLevel = rawLevel !== undefined && rawLevel !== "" ? Number(rawLevel) : null;

  let damageInstances: readonly Record<string, unknown>[] | undefined;
  if (typeof dataset.damageInstances === "string" && dataset.damageInstances.trim().length > 0) {
    try {
      const parsed = JSON.parse(dataset.damageInstances);
      if (Array.isArray(parsed)) {
        damageInstances = parsed.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"));
      }
    } catch {
      damageInstances = undefined;
    }
  }

  let saveContext: SaveResolutionContext | undefined;
  if (typeof dataset.saveContext === "string" && dataset.saveContext.trim().length > 0) {
    try {
      const parsed = JSON.parse(dataset.saveContext) as Partial<SaveResolutionContext>;
      if (
        parsed
        && (parsed.saveType === "fort" || parsed.saveType === "ref" || parsed.saveType === "will")
        && (parsed.result === "pass" || parsed.result === "fail")
      ) {
        saveContext = {
          saveType: parsed.saveType,
          saveEffect: parsed.saveEffect === "half" || parsed.saveEffect === "partial" || parsed.saveEffect === "negates" || parsed.saveEffect === "none"
            ? parsed.saveEffect
            : "half",
          result: parsed.result,
        };
      }
    } catch {
      saveContext = undefined;
    }
  }

  const rawSave = dataset.save?.trim().toLowerCase();
  const saveType: SaveKey | null = rawSave === "fort" || rawSave === "ref" || rawSave === "will" ? rawSave : null;
  const damageTypes = typeof dataset.damageTypes === "string" && dataset.damageTypes.trim().length > 0
    ? dataset.damageTypes.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : undefined;
  const rawApplyMode = dataset.applyMode?.trim().toLowerCase();
  const applyMode: SmartApplyMode | undefined =
    rawApplyMode === "heal" || rawApplyMode === "nonlethal" || rawApplyMode === "damage"
      ? rawApplyMode
      : undefined;
  const attackIndices = typeof dataset.attackIndices === "string" && dataset.attackIndices.trim().length > 0
    ? dataset.attackIndices
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0)
    : undefined;

  return {
    action,
    targetId: dataset.targetId?.trim() || null,
    targetUuid: dataset.targetUuid?.trim() || null,
    attackIndex: parsedIdx !== null && Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null,
    ...(attackIndices && attackIndices.length > 0 ? { attackIndices } : {}),
    value: parsedValue !== null && Number.isFinite(parsedValue) ? parsedValue : null,
    ratio: Number.isFinite(parsedRatio) && parsedRatio > 0 ? parsedRatio : 1,
    ...(applyMode ? { applyMode } : {}),
    conditionId: dataset.conditionId?.trim() || null,
    duration: dataset.duration?.trim() || null,
    ...(damageInstances && damageInstances.length > 0 ? { damageInstances } : {}),
    ...(saveContext ? { saveContext } : {}),
    ...(saveType ? { saveType } : {}),
    ...(dataset.checkType?.trim() ? { checkType: dataset.checkType.trim().toLowerCase() } : {}),
    ...(dataset.checkAction?.trim() ? { checkAction: dataset.checkAction.trim().toLowerCase() } : {}),
    ...(parsedDc !== null && Number.isFinite(parsedDc) ? { dc: parsedDc } : {}),
    ...(dataset.formula?.trim() ? { formula: dataset.formula.trim() } : {}),
    ...(damageTypes && damageTypes.length > 0 ? { damageTypes } : {}),
    ...(dataset.uuid?.trim() ? { uuid: dataset.uuid.trim() } : {}),
    ...(parsedLevel !== null && Number.isFinite(parsedLevel) ? { level: parsedLevel } : {}),
    ...(dataset.templateType?.trim() ? { templateType: dataset.templateType.trim().toLowerCase() } : {}),
    ...(parsedDist !== null && Number.isFinite(parsedDist) ? { distance: parsedDist } : {}),
    ...(dataset.situation?.trim() ? { situation: dataset.situation.trim().toLowerCase() as ConcentrationSituation } : {}),
    ...(dataset.damageTaken !== undefined && dataset.damageTaken !== "" && Number.isFinite(Number(dataset.damageTaken))
      ? { damageTaken: Number(dataset.damageTaken) }
      : {}),
    ...(dataset.enemyCmb !== undefined && dataset.enemyCmb !== "" && Number.isFinite(Number(dataset.enemyCmb))
      ? { enemyCmb: Number(dataset.enemyCmb) }
      : {}),
    ...(dataset.distractingSpellDc !== undefined && dataset.distractingSpellDc !== "" && Number.isFinite(Number(dataset.distractingSpellDc))
      ? { distractingSpellDc: Number(dataset.distractingSpellDc) }
      : {}),
    ...(dataset.hasThoughtComponent === "true" ? { hasThoughtComponent: true } : {}),
    ...(dataset.centeredSelf === "true" ? { centeredSelf: true } : {}),
    ...(dataset.profileId?.trim() ? { profileId: dataset.profileId.trim() } : {}),
  };
}

export interface ResolvedSpatialTokenRef {
  readonly sceneId: string;
  readonly tokenId: string;
}

interface ResolvedTargetResult {
  readonly actors: unknown[];
  readonly staleTarget: boolean;
  readonly tokenRefsByActor: WeakMap<object, ResolvedSpatialTokenRef>;
  /** Exact set of resolved actor objects whose backing token is hidden or secret (`disposition === -2`). */
  readonly hiddenActors: ReadonlySet<object>;
}

export function extractSpatialTokenRef(
  tokenLike: unknown,
  fallbackUuid?: string | null,
  runtime?: FoundryRuntimeAdapter,
): ResolvedSpatialTokenRef | null {
  const tryUuid = (raw: unknown): ResolvedSpatialTokenRef | null => {
    if (typeof raw !== "string") return null;
    const m = /^Scene\.([^.]+)\.Token\.([^.]+)$/.exec(raw.trim());
    return m ? { sceneId: m[1]!, tokenId: m[2]! } : null;
  };
  if (tokenLike && typeof tokenLike === "object") {
    const rec = tokenLike as {
      id?: string;
      uuid?: string;
      scene?: { id?: string };
      parent?: { id?: string };
      document?: { id?: string; uuid?: string; parent?: { id?: string } };
    };
    const fromDocUuid = tryUuid(rec.document?.uuid) ?? tryUuid(rec.uuid);
    if (fromDocUuid) return fromDocUuid;
    const tokenId = typeof rec.document?.id === "string" && rec.document.id
      ? rec.document.id
      : (typeof rec.id === "string" && rec.id ? rec.id : null);
    const sceneId = rec.document?.parent?.id ?? rec.parent?.id ?? rec.scene?.id ?? runtime?.canvas?.scene?.id ?? null;
    if (tokenId && sceneId) {
      return { sceneId, tokenId };
    }
  }
  return tryUuid(fallbackUuid);
}

export function dedupeTargetActors(rawActors: unknown[]): unknown[] {
  const seen = new Set<string>();
  const unique: unknown[] = [];
  for (const actor of rawActors) {
    if (!actor || typeof actor !== "object") continue;
    const rec = actor as { uuid?: string; id?: string; isToken?: boolean; token?: { id?: string; uuid?: string } };
    // Preserve distinct synthetic unlinked token actors while deduplicating linked tokens sharing one Actor
    const key = rec.isToken
      ? `tok:${rec.token?.uuid ?? rec.token?.id ?? rec.uuid ?? Math.random()}`
      : `act:${rec.uuid ?? rec.id ?? Math.random()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(actor);
  }
  return unique;
}

export function resolveTokenByRef(
  targetId: string | null,
  targetUuid: string | null,
  runtime: FoundryRuntimeAdapter,
): { token: unknown; actor: unknown } | null {
  if (targetUuid) {
    const lookupUuid = runtime.fromUuidSync ?? (globalThis as { fromUuidSync?: (u: string) => unknown }).fromUuidSync;
    const doc = typeof lookupUuid === "function" ? lookupUuid(targetUuid) : null;
    if (doc && typeof doc === "object") {
      const rec = doc as { object?: unknown; actor?: unknown };
      const actor = rec.actor ?? (typeof (doc as { applyDamage?: unknown }).applyDamage === "function" ? doc : null);
      if (actor && typeof actor === "object") {
        return { token: rec.object ?? doc, actor };
      }
    }
    const placeables = runtime.canvas?.tokens?.placeables ?? [];
    const matched = placeables.find((t) => t.document?.uuid === targetUuid);
    if (matched?.actor) {
      return { token: matched, actor: matched.actor };
    }
    // Explicit UUID did NOT resolve — NEVER fall back to bare short ID (could collide across scenes/world actors!)
    return null;
  }

  if (targetId) {
    const tok = runtime.canvas?.tokens?.get?.(targetId)
      ?? (runtime.canvas?.tokens?.placeables ?? []).find(
        (t) => t.id === targetId || t.document?.id === targetId,
      );
    if (tok?.actor) {
      return { token: tok, actor: tok.actor };
    }
    // Never fall back to world `game.actors.get(targetId)` for token targets
    return null;
  }

  return null;
}

export function resolveTargetActors(
  targetId: string | null,
  targetUuid: string | null,
  runtime: FoundryRuntimeAdapter,
): ResolvedTargetResult {
  const tokenRefsByActor = new WeakMap<object, ResolvedSpatialTokenRef>();
  const hiddenActors = new Set<object>();
  const isSecretDisposition = (disp: unknown): boolean => disp === -2 || disp === "secret";
  const isTokenHiddenOrSecret = (tok: unknown, actor: unknown): boolean => {
    const rec = tok as {
      hidden?: boolean;
      disposition?: number | string;
      document?: { hidden?: boolean; disposition?: number | string };
    } | null | undefined;
    if (
      rec?.document?.hidden === true
      || isSecretDisposition(rec?.document?.disposition)
      || rec?.hidden === true
      || isSecretDisposition(rec?.disposition)
    ) {
      return true;
    }
    const actorTok = (actor as { token?: { hidden?: boolean; disposition?: number | string } } | null | undefined)?.token;
    return actorTok?.hidden === true || isSecretDisposition(actorTok?.disposition);
  };
  const registerTokenRef = (tok: unknown, actor: unknown, fallbackUuid?: string | null): void => {
    if (!actor || typeof actor !== "object") return;
    if (isTokenHiddenOrSecret(tok, actor)) {
      hiddenActors.add(actor);
    }
    if (tokenRefsByActor.has(actor)) return;
    const ref = extractSpatialTokenRef(tok, fallbackUuid, runtime);
    if (ref) tokenRefsByActor.set(actor, ref);
  };

  // Explicit recipient on card: MUST resolve that exact target or fail with staleTarget (never redirect to controlled PC!)
  if (targetUuid || targetId) {
    const found = resolveTokenByRef(targetId, targetUuid, runtime);
    if (found?.actor) {
      registerTokenRef(found.token, found.actor, targetUuid);
    }
    return {
      actors: found?.actor ? dedupeTargetActors([found.actor]) : [],
      staleTarget: !found?.actor,
      tokenRefsByActor,
      hiddenActors,
    };
  }

  // Untargeted card: prefer explicit user targets FIRST so a player never accidentally damages their own controlled PC
  const targeted = runtime.game?.user?.targets ? Array.from(runtime.game.user.targets) : [];
  if (targeted.length > 0) {
    for (const tok of targeted) {
      registerTokenRef(tok, tok.actor, tok.document?.uuid ?? tok.uuid ?? null);
    }
    return {
      actors: dedupeTargetActors(targeted.map((t) => t.actor)),
      staleTarget: false,
      tokenRefsByActor,
      hiddenActors,
    };
  }

  const controlled = runtime.canvas?.tokens?.controlled ?? [];
  for (const tok of controlled) {
    registerTokenRef(tok, tok.actor, tok.document?.uuid ?? null);
  }
  return {
    actors: dedupeTargetActors(controlled.map((t) => t.actor)),
    staleTarget: false,
    tokenRefsByActor,
    hiddenActors,
  };
}

export const MAX_APPLIED_OPS = 100;

export interface AppliedOpsLedger {
  readonly ids: Record<string, number>;
  readonly prunedBefore: number;
}

/**
 * Canonical L8 `opId` builder guaranteed to produce the EXACT same key whether invoked
 * from a direct target row Apply button or from batch `Apply All`.
 */
export function buildCanonicalOpId(params: {
  readonly messageId: string;
  readonly semanticAction: string;
  readonly attackIndex?: number | null;
  readonly targetStorageKey: string;
  readonly stableEffectKey?: string | null;
}): string {
  const atk = params.attackIndex !== null && params.attackIndex !== undefined ? String(params.attackIndex) : "-";
  const eff = params.stableEffectKey ? String(params.stableEffectKey).trim().toLowerCase() : "-";
  return `${params.messageId}|${params.semanticAction}|${atk}|${params.targetStorageKey}|${eff}`;
}

export { buildFoundryFlagMapReplacePatch, encodeFoundryFlagKey };

export function readActorAppliedOps(actor: unknown): AppliedOpsLedger {
  const rec = actor as {
    flags?: Record<string, Record<string, unknown> | undefined>;
    getFlag?: (scope: string, key: string) => unknown;
  } | null;
  const raw = (rec?.flags?.["pf1-next"]?.appliedOps ?? rec?.getFlag?.("pf1-next", "appliedOps")) as Partial<AppliedOpsLedger> | undefined;
  const ids: Record<string, number> = {};
  if (raw?.ids && typeof raw.ids === "object") {
    for (const [k, v] of Object.entries(raw.ids)) {
      if (typeof v === "number" && Number.isFinite(v)) ids[k] = v;
    }
  }
  const prunedBefore = typeof raw?.prunedBefore === "number" && Number.isFinite(raw.prunedBefore) ? raw.prunedBefore : 0;
  return { ids, prunedBefore };
}

export function checkAppliedOpsEligibility(
  ledger: AppliedOpsLedger | null | undefined,
  opId: string,
  cardTimestamp: number,
): { readonly allowed: boolean; readonly reason: "ok" | "duplicate-op" | "pruned-before-window" } {
  const safeId = encodeFoundryFlagKey(opId);
  if (
    ledger?.ids
    && (Object.prototype.hasOwnProperty.call(ledger.ids, safeId)
      || Object.prototype.hasOwnProperty.call(ledger.ids, opId))
  ) {
    return { allowed: false, reason: "duplicate-op" };
  }
  const prunedBefore = typeof ledger?.prunedBefore === "number" && Number.isFinite(ledger.prunedBefore) ? ledger.prunedBefore : 0;
  if (prunedBefore > 0 && cardTimestamp > 0 && cardTimestamp <= prunedBefore) {
    return { allowed: false, reason: "pruned-before-window" };
  }
  return { allowed: true, reason: "ok" };
}

export function buildNextAppliedOpsLedger(
  existing: AppliedOpsLedger | null | undefined,
  opId: string,
  cardTimestamp: number,
  maxEntries = MAX_APPLIED_OPS,
): AppliedOpsLedger {
  const ids: Record<string, number> = {};
  for (const [k, v] of Object.entries(existing?.ids ?? {})) {
    if (typeof v === "number" && Number.isFinite(v)) {
      ids[k.includes(".") ? encodeFoundryFlagKey(k) : k] = v;
    }
  }
  ids[encodeFoundryFlagKey(opId)] = cardTimestamp;
  let prunedBefore = typeof existing?.prunedBefore === "number" && Number.isFinite(existing.prunedBefore) ? existing.prunedBefore : 0;

  const keys = Object.keys(ids);
  if (keys.length > maxEntries) {
    const sorted = keys
      .map((k) => ({ k, ts: ids[k] ?? 0 }))
      .sort((a, b) => a.ts - b.ts || a.k.localeCompare(b.k));
    const evictCount = keys.length - maxEntries;
    for (let i = 0; i < evictCount; i += 1) {
      const victim = sorted[i]!;
      prunedBefore = Math.max(prunedBefore, victim.ts);
      delete ids[victim.k];
    }
  }
  return { ids, prunedBefore };
}

export function buildRemovedAppliedOpsLedger(
  existing: AppliedOpsLedger | null | undefined,
  opIdsToRemove: readonly string[],
): AppliedOpsLedger | null {
  if (!existing?.ids || opIdsToRemove.length === 0) return null;
  const ids: Record<string, number> = { ...existing.ids };
  let removed = false;
  for (const opId of opIdsToRemove) {
    const safeId = encodeFoundryFlagKey(opId);
    if (Object.prototype.hasOwnProperty.call(ids, safeId)) {
      delete ids[safeId];
      removed = true;
    }
    if (safeId !== opId && Object.prototype.hasOwnProperty.call(ids, opId)) {
      delete ids[opId];
      removed = true;
    }
  }
  if (!removed) return null;
  const prunedBefore = typeof existing.prunedBefore === "number" && Number.isFinite(existing.prunedBefore)
    ? existing.prunedBefore
    : 0;
  return { ids, prunedBefore };
}

/**
 * Build a Foundry v14-safe update patch for removing undone `opId`s from `flags.pf1-next.appliedOps.ids`.
 * All keys are dot-free (`encodeFoundryFlagKey`) so real Actor/Token UUIDs never split under Foundry
 * `expandObject`, and uses `ForcedReplacement` in Foundry v14 (zero `-=` deprecation warnings).
 */
export function buildRemovedAppliedOpsPatch(
  existing: AppliedOpsLedger | null | undefined,
  opIdsToRemove: readonly string[],
): Record<string, unknown> {
  if (!existing?.ids || opIdsToRemove.length === 0) return {};
  const nextIds: Record<string, number> = {};
  for (const [k, v] of Object.entries(existing.ids)) {
    if (typeof v === "number" && Number.isFinite(v)) nextIds[k] = v;
  }
  const removedKeys: string[] = [];
  for (const opId of opIdsToRemove) {
    const safeId = encodeFoundryFlagKey(opId);
    if (Object.prototype.hasOwnProperty.call(nextIds, safeId)) {
      delete nextIds[safeId];
      removedKeys.push(safeId);
    } else if (safeId !== opId && Object.prototype.hasOwnProperty.call(nextIds, opId)) {
      delete nextIds[opId];
      removedKeys.push(opId.includes(".") ? safeId : opId);
    }
  }
  if (removedKeys.length === 0) return {};
  return buildFoundryFlagMapReplacePatch("flags.pf1-next.appliedOps.ids", nextIds, removedKeys);
}

const PHYSICAL_DAMAGE_TYPES_LIVE = new Set(["bludgeoning", "piercing", "slashing"]);

/**
 * Shared per-`hitGroup` attack metadata mapper preserving ALL bypass traits and attack flags
 * (`traits`, `partTraits`, `enhancementBonus`, `isActualAdamantine`, `isMagical`, `isRanged`,
 * `isAreaEffect`, `isWeaponAttack`, `ignoresDR`, `ignoresHardness`, `isNaturalAttack`,
 * `isChannelEnergy`, `attackerDrTraits`, `attackerAlignmentSubtypes`, `fullDamageToObjects`).
 */
export function buildHitGroupAttackInput(
  groupParts: readonly RawHitPartInput[],
  options: {
    readonly saveContext?: SaveResolutionContext;
    readonly isSpellOrSupernatural?: boolean;
    readonly isAreaEffect?: boolean;
    readonly isWeaponAttack?: boolean;
  } = {},
): Record<string, unknown> {
  const traitSet = new Set<string>();
  const attackerDrTraitSet = new Set<string>();
  const attackerAlignSet = new Set<string>();
  let maxEnh = 0;
  let anyActualAdamantineTrue = false;
  let anyActualAdamantineFalse = false;
  let anyMagicalTrue = false;
  let anyMagicalFalse = false;
  let anyRanged = false;
  let anyAreaEffect = options.isAreaEffect === true;
  let anyWeaponAttackTrue = options.isWeaponAttack === true;
  let anyWeaponAttackFalse = options.isWeaponAttack === false;
  let anyIgnoresDr = false;
  let anyIgnoresHardness = false;
  let anyNaturalAttack = false;
  let anyChannelEnergy = false;
  let anyFullDamageToObjects = false;

  const normalizedParts: DamagePart[] = [];
  for (const part of groupParts) {
    const normType = String(part.damageType ?? "untyped").trim().toLowerCase() || "untyped";
    const partTraitsMerged = [
      ...(Array.isArray(part.partTraits) ? part.partTraits : []),
      ...(Array.isArray(part.traits) ? part.traits : []),
    ].filter((t): t is string => typeof t === "string" && t.trim().length > 0);
    const uniquePartTraits = [...new Set(partTraitsMerged)];

    normalizedParts.push({
      ...part,
      amount: Math.max(0, Math.floor(Number(part.amount ?? 0))),
      damageType: normType,
      ...(uniquePartTraits.length > 0 ? { partTraits: uniquePartTraits } : {}),
    });

    for (const t of uniquePartTraits) traitSet.add(t);
    if (PHYSICAL_DAMAGE_TYPES_LIVE.has(normType)) traitSet.add(normType);
    if (Array.isArray(part.secondaryDamageTypes)) {
      for (const s of part.secondaryDamageTypes) {
        const ns = String(s ?? "").trim().toLowerCase();
        if (PHYSICAL_DAMAGE_TYPES_LIVE.has(ns)) traitSet.add(ns);
      }
    }
    if (typeof part.enhancementBonus === "number" && Number.isFinite(part.enhancementBonus) && part.enhancementBonus > maxEnh) {
      maxEnh = part.enhancementBonus;
    }
    if (part.isActualAdamantine === true) anyActualAdamantineTrue = true;
    if (part.isActualAdamantine === false) anyActualAdamantineFalse = true;
    if (part.isMagical === true) anyMagicalTrue = true;
    if (part.isMagical === false) anyMagicalFalse = true;
    if (part.isRanged === true) anyRanged = true;
    if (part.isAreaEffect === true) anyAreaEffect = true;
    if (part.isWeaponAttack === true) anyWeaponAttackTrue = true;
    if (part.isWeaponAttack === false) anyWeaponAttackFalse = true;
    if (part.ignoresDR === true) anyIgnoresDr = true;
    if (part.ignoresHardness === true) anyIgnoresHardness = true;
    if (part.isNaturalAttack === true) anyNaturalAttack = true;
    if (part.isChannelEnergy === true) anyChannelEnergy = true;
    if (part.fullDamageToObjects === true) anyFullDamageToObjects = true;
    if (Array.isArray(part.attackerDrTraits)) {
      for (const dt of part.attackerDrTraits) {
        if (typeof dt === "string" && dt.trim()) attackerDrTraitSet.add(dt);
      }
    }
    if (Array.isArray(part.attackerAlignmentSubtypes)) {
      for (const al of part.attackerAlignmentSubtypes) {
        if (typeof al === "string" && al.trim()) attackerAlignSet.add(al);
      }
    }
  }

  const isActualAdamantine = anyActualAdamantineTrue
    ? true
    : (anyActualAdamantineFalse ? false : undefined);
  const isMagical = anyMagicalTrue
    ? true
    : (anyMagicalFalse ? false : undefined);
  const isWeaponAttack = anyWeaponAttackTrue
    ? true
    : (anyWeaponAttackFalse ? false : undefined);

  return {
    parts: normalizedParts,
    ...(traitSet.size > 0 ? { traits: [...traitSet] } : {}),
    ...(maxEnh > 0 ? { enhancementBonus: maxEnh } : {}),
    ...(isActualAdamantine !== undefined ? { isActualAdamantine } : {}),
    ...(isMagical !== undefined ? { isMagical } : {}),
    ...(anyRanged ? { isRanged: true } : {}),
    ...(anyAreaEffect ? { isAreaEffect: true } : {}),
    ...(isWeaponAttack !== undefined ? { isWeaponAttack } : {}),
    ...(anyIgnoresDr ? { ignoresDR: true } : {}),
    ...(anyIgnoresHardness ? { ignoresHardness: true } : {}),
    ...(anyNaturalAttack ? { isNaturalAttack: true } : {}),
    ...(anyChannelEnergy ? { isChannelEnergy: true } : {}),
    ...(anyFullDamageToObjects ? { fullDamageToObjects: true } : {}),
    ...(attackerDrTraitSet.size > 0 ? { attackerDrTraits: [...attackerDrTraitSet] } : {}),
    ...(attackerAlignSet.size > 0 ? { attackerAlignmentSubtypes: [...attackerAlignSet] } : {}),
    ...(options.saveContext ? { save: options.saveContext } : {}),
    ...(options.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
  };
}

function evaluateGroupedLiveDamage(
  actor: unknown,
  params: {
    readonly rawHitParts: readonly RawHitPartInput[];
    readonly ratio?: number;
    readonly saveContext?: SaveResolutionContext;
    readonly isSpellOrSupernatural?: boolean;
    readonly isAreaEffect?: boolean;
    readonly isWeaponAttack?: boolean;
  },
): {
  readonly hasFinitePool: boolean;
  readonly finalHpDamage: number;
  readonly nonlethalDamage: number;
  readonly drPoolUpdates: readonly Record<string, unknown>[];
  readonly preMitigatedParts: readonly PreMitigatedPartInput[];
  readonly regenerationSuppressed: boolean;
  readonly regenerationSuppressedBy: readonly string[];
} {
  const liveDefenses = extractActorDefenses(actor);
  const hasFinitePool = liveDefenses.dr.some((d) => typeof d.poolRemaining === "number")
    || liveDefenses.energyResistance.some((e) => typeof e.poolRemaining === "number");

  // Skip `ratio` pre-scaling whenever `saveContext` is supplied (prevents double-halving, matching actor.mjs!)
  const hasSaveContext = Boolean(params.saveContext && typeof params.saveContext === "object");
  const ratio = typeof params.ratio === "number" && Number.isFinite(params.ratio) && params.ratio > 0 ? params.ratio : 1;
  const scaledParts: RawHitPartInput[] = (!hasSaveContext && ratio !== 1)
    ? params.rawHitParts.map((p) => ({
        ...p,
        amount: Math.max(0, Math.floor(p.amount * ratio)),
      }))
    : [...params.rawHitParts];

  // Group parts by `hitGroup` while preserving original order (exact parity with resolveIncomingDamage)
  const groupOrder: number[] = [];
  const groups = new Map<number, RawHitPartInput[]>();
  for (const part of scaledParts) {
    const gid = typeof part.hitGroup === "number" && Number.isFinite(part.hitGroup) ? part.hitGroup : 0;
    let bucket = groups.get(gid);
    if (!bucket) {
      bucket = [];
      groups.set(gid, bucket);
      groupOrder.push(gid);
    }
    bucket.push(part);
  }

  let activeDr = liveDefenses.dr.map((d) => ({ ...d }));
  let activeEr = liveDefenses.energyResistance.map((e) => ({ ...e }));
  let totalFinalHpDamage = 0;
  let totalNonlethalDamage = 0;
  let regenSuppressed = false;
  const regenSuppressedBySet = new Set<string>();
  const drPoolMap = new Map<string, { readonly kind: string; readonly id: string; readonly absorbed: number; readonly remainingAfter: number }>();
  const preMitigatedParts: PreMitigatedPartInput[] = [];

  for (const gid of groupOrder) {
    const groupParts = groups.get(gid)!;
    const attackInput = buildHitGroupAttackInput(groupParts, {
      saveContext: params.saveContext,
      isSpellOrSupernatural: params.isSpellOrSupernatural,
      isAreaEffect: params.isAreaEffect,
      isWeaponAttack: params.isWeaponAttack,
    });
    const res = resolveDamage(
      attackInput as unknown as Parameters<typeof resolveDamage>[0],
      {
        ...liveDefenses,
        dr: activeDr,
        energyResistance: activeEr,
      },
    );
    totalFinalHpDamage += res.finalHpDamage;
    if (res.regenerationSuppressed) {
      regenSuppressed = true;
      for (const b of res.regenerationSuppressedBy ?? []) {
        if (b) regenSuppressedBySet.add(b);
      }
    }
    const breakdowns = res.partBreakdowns ?? [];
    for (let i = 0; i < breakdowns.length; i += 1) {
      const p = breakdowns[i]!;
      const srcPart = groupParts[i];
      if (p.finalDamage > 0) {
        const isNl = Boolean(srcPart?.nonlethal === true || p.damageType === "nonlethal");
        if (isNl) totalNonlethalDamage += p.finalDamage;
        const mergedTraits = [
          ...(Array.isArray(srcPart?.partTraits) ? srcPart.partTraits : []),
          ...(Array.isArray(srcPart?.traits) ? srcPart.traits : []),
        ].filter((t): t is string => typeof t === "string" && t.trim().length > 0);
        const uniqTraits = [...new Set(mergedTraits)];
        preMitigatedParts.push({
          damageType: p.damageType,
          finalAmount: p.finalDamage,
          ...(uniqTraits.length > 0 ? { traits: uniqTraits } : {}),
          ...(isNl ? { nonlethal: true } : {}),
        });
      }
    }
    for (const u of res.poolUpdates ?? []) {
      const absorbed = Number(u.absorbed ?? 0);
      if (absorbed <= 0) continue;
      if (u.kind === "dr" || u.kind === "energy-resistance") {
        const mapKey = `${u.kind}:${u.id}`;
        const existing = drPoolMap.get(mapKey);
        drPoolMap.set(mapKey, {
          kind: u.kind,
          id: u.id,
          absorbed: (existing?.absorbed ?? 0) + absorbed,
          remainingAfter: u.remainingAfter,
        });
        if (u.kind === "dr") {
          activeDr = activeDr.map((d) => (d.id === u.id ? { ...d, poolRemaining: u.remainingAfter } : d));
        } else {
          activeEr = activeEr.map((e) => (e.id === u.id ? { ...e, poolRemaining: u.remainingAfter } : e));
        }
      }
    }
  }

  return {
    hasFinitePool,
    finalHpDamage: totalFinalHpDamage,
    nonlethalDamage: totalNonlethalDamage,
    drPoolUpdates: Array.from(drPoolMap.values()) as unknown as readonly Record<string, unknown>[],
    preMitigatedParts,
    regenerationSuppressed: regenSuppressed,
    regenerationSuppressedBy: [...regenSuppressedBySet].sort(),
  };
}

/**
 * Recompute finite DR/ER pool absorption and final HP damage against the target actor's
 * CURRENT live `flags["pf1-next"].drPoolRemaining` (called strictly inside `withActorLock`).
 * Resolves each distinct `hitGroup` independently (preserving Manyshot per-arrow Stoneskin/DR math!)
 * while threading updated finite pool balances sequentially from group to group.
 */
export function recomputeLiveDrPoolDamageForActor(
  actor: unknown,
  params: {
    readonly rawHitParts: readonly RawHitPartInput[];
    readonly ratio?: number;
    readonly saveContext?: SaveResolutionContext;
    readonly isSpellOrSupernatural?: boolean;
    readonly isAreaEffect?: boolean;
    readonly isWeaponAttack?: boolean;
  },
): {
  readonly recomputed: boolean;
  readonly finalHpDamage: number;
  readonly nonlethalDamage: number;
  readonly drPoolUpdates: readonly Record<string, unknown>[];
  readonly preMitigatedParts: readonly PreMitigatedPartInput[];
  readonly regenerationSuppressed: boolean;
  readonly regenerationSuppressedBy: readonly string[];
} {
  if (params.rawHitParts.length === 0) {
    return {
      recomputed: false,
      finalHpDamage: 0,
      nonlethalDamage: 0,
      drPoolUpdates: [],
      preMitigatedParts: [],
      regenerationSuppressed: false,
      regenerationSuppressedBy: [],
    };
  }
  const liveDefenses = extractActorDefenses(actor);
  const hasFinitePool = liveDefenses.dr.some((d) => typeof d.poolRemaining === "number")
    || liveDefenses.energyResistance.some((e) => typeof e.poolRemaining === "number");
  if (!hasFinitePool) {
    return {
      recomputed: false,
      finalHpDamage: 0,
      nonlethalDamage: 0,
      drPoolUpdates: [],
      preMitigatedParts: [],
      regenerationSuppressed: false,
      regenerationSuppressedBy: [],
    };
  }
  const evaluated = evaluateGroupedLiveDamage(actor, params);
  return {
    recomputed: true,
    finalHpDamage: evaluated.finalHpDamage,
    nonlethalDamage: evaluated.nonlethalDamage,
    drPoolUpdates: evaluated.drPoolUpdates,
    preMitigatedParts: evaluated.preMitigatedParts,
    regenerationSuppressed: evaluated.regenerationSuppressed,
    regenerationSuppressedBy: evaluated.regenerationSuppressedBy,
  };
}

const HYDRATION_GENERATIONS = new Map<string, number>();

export function nextHydrationGeneration(messageId: string | null): number {
  if (!messageId) return 0;
  const next = (HYDRATION_GENERATIONS.get(messageId) ?? 0) + 1;
  HYDRATION_GENERATIONS.set(messageId, next);
  return next;
}

export function isHydrationGenerationCurrent(messageId: string | null, gen: number): boolean {
  if (!messageId || gen === 0) return true;
  return HYDRATION_GENERATIONS.get(messageId) === gen;
}

/**
 * Dispatch a PF1e-Next chat card button action cleanly against resolved target actors.
 * - Enforces fail-closed ownership (`Boolean(isGM || actor?.isOwner === true)`).
 * - Acquires actor locks in lexicographical order (`card -> sorted actors`).
 * - Enforces eviction-safe `opId` idempotency (atomic `appliedOps` on visible targets;
 *   fail-closed `pending` -> `committed` in GM `scope: "client"` store for hidden targets).
 * - Recomputes live finite DR pool balances (e.g., Stoneskin) inside the actor lock.
 */
export async function handlePF1NextChatAction(
  payload: ChatActionPayload,
  runtime: FoundryRuntimeAdapter,
): Promise<ChatActionOutcome> {
  const notify = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
  const isGM = Boolean(runtime.game?.user?.isGM);
  const resolved = Array.isArray(payload.pinnedActors) && payload.pinnedActors.length > 0
    ? {
        actors: [...payload.pinnedActors],
        staleTarget: false,
        tokenRefsByActor: new WeakMap<object, { id?: string; uuid?: string }>(),
        hiddenActors: new Set<object>(),
      }
    : resolveTargetActors(payload.targetId, payload.targetUuid, runtime);
  const { actors: targets, staleTarget, tokenRefsByActor, hiddenActors } = resolved;

  if (staleTarget) {
    notify?.warn?.("Target token is no longer on the active scene. Target or select a token to apply manually.");
    return { applied: false, count: 0, staleTarget: true };
  }

  if (targets.length === 0) {
    notify?.warn?.("Target or select a token before applying damage or conditions.");
    return { applied: false, count: 0 };
  }

  const runWithActorLocks = <T>(actorList: readonly unknown[], task: () => Promise<T>): Promise<T> => {
    if (payload._locksHeld) return task();
    const actorKeys = actorList.map((a) => getActorLockKey(a));
    return withOrderedLocks({ actorKeys }, task);
  };

  const cardTs = typeof payload.cardTimestamp === "number" && Number.isFinite(payload.cardTimestamp) && payload.cardTimestamp > 0
    ? payload.cardTimestamp
    : Date.now();
  const baseOpId = typeof payload.opId === "string" && payload.opId.length > 0 ? payload.opId : null;
  const reapplySuffix = typeof payload.reapplyNonce === "string" && payload.reapplyNonce.length > 0
    ? `|reapply:${payload.reapplyNonce}`
    : "";
  const msgIdForReceipt = typeof payload.messageId === "string" && payload.messageId.length > 0 ? payload.messageId : null;
  const isHiddenTarget = Boolean(payload.isHiddenOrSecret);
  const isActorHiddenRecipient = (actorObj: unknown, storageKey: string): boolean =>
    Boolean(
      isHiddenTarget
      || (actorObj && typeof actorObj === "object" && hiddenActors.has(actorObj))
      || payload.hiddenActorUuids?.has(storageKey),
    );

  if (
    payload.action === "applyDamageNext" ||
    payload.action === "pf1-next-apply-damage" ||
    payload.action === "pf1-next-apply-target-damage"
  ) {
    if (payload.value === null) return { applied: false, count: 0 };
    const delta = Math.max(0, Math.floor(payload.value * payload.ratio));
    if (
      delta <= 0
      && (!payload.damageInstances || payload.damageInstances.length === 0)
      && (!payload.rawHitParts || payload.rawHitParts.length === 0)
      && (!payload.drPoolUpdates || payload.drPoolUpdates.length === 0)
    ) {
      notify?.info?.("No damage to apply (0).");
      return { applied: false, count: 0, refusedCount: targets.length };
    }

    return runWithActorLocks(targets, async () => {
      let appliedCount = 0;
      let unauthorizedCount = 0;
      let refusedCount = 0;
      let mitigatedZeroCount = 0;
      let duplicateSkippedCount = 0;
      let pendingReconcileCount = 0;
      const appliedDetails: Array<{ name: string; applied: number }> = [];
      const appliedOpIds: string[] = [];
      const mitigatedZeroNames: string[] = [];
      const unauthorizedNames: string[] = [];

      for (const actor of targets) {
        const targetActor = actor as {
          id?: string;
          uuid?: string;
          name?: string;
          isOwner?: boolean;
          applyDamage?: (amount: number, options?: Record<string, unknown>) => Promise<unknown>;
          update?: (data: Record<string, unknown>) => Promise<unknown>;
          system?: { attributes?: { hp?: { value?: number; temp?: number } } };
          flags?: Record<string, Record<string, unknown> | undefined>;
        };
        const actorName = String(targetActor.name ?? "Target");

        // Strict fail-closed ownership (Master Spec v2.5 L8)
        if (!isGM && targetActor.isOwner !== true) {
          unauthorizedCount += 1;
          unauthorizedNames.push(actorName);
          continue;
        }

        const targetStorageKey = String(targetActor.uuid ?? targetActor.id ?? "unknown");
        const isActorHidden = isActorHiddenRecipient(targetActor, targetStorageKey);
        const semanticDamageAction = payload.applyMode === "heal"
          ? "apply-heal"
          : (payload.applyMode === "nonlethal" ? "apply-nonlethal" : "apply-damage");
        const canonicalOpId = baseOpId
          ?? (msgIdForReceipt
            ? buildCanonicalOpId({
                messageId: msgIdForReceipt,
                semanticAction: semanticDamageAction,
                attackIndex: payload.attackIndex,
                targetStorageKey,
              })
            : null);
        const opId = canonicalOpId ? `${canonicalOpId}${reapplySuffix}` : null;

        // Idempotency receipt pre-check (per-recipient visibility so mixed batches never leak or misplace receipts!)
        let nextVisibleAppliedOps: AppliedOpsLedger | undefined;
        if (opId) {
          if (isActorHidden && msgIdForReceipt) {
            const hiddenCheck = checkHiddenOpReceiptEligibility(msgIdForReceipt, opId, cardTs, runtime);
            if (!hiddenCheck.allowed) {
              if (hiddenCheck.reason === "pending-reconciliation") {
                pendingReconcileCount += 1;
                notify?.warn?.("A prior hidden-target operation is still pending reconciliation; retry blocked.");
              } else {
                duplicateSkippedCount += 1;
              }
              continue;
            }
            // Write fail-closed `"pending"` receipt in GM client store BEFORE first mutation (ZERO bytes on hidden actor!)
            await recordHiddenOpReceipt(
              msgIdForReceipt,
              opId,
              { state: "pending", cardTimestamp: cardTs, startedAt: Date.now() },
              runtime,
            );
          } else {
            const existingLedger = readActorAppliedOps(targetActor);
            const visCheck = checkAppliedOpsEligibility(existingLedger, opId, cardTs);
            if (!visCheck.allowed) {
              duplicateSkippedCount += 1;
              continue;
            }
            nextVisibleAppliedOps = buildNextAppliedOpsLedger(existingLedger, opId, cardTs);
          }
        }

        try {
          // Live finite DR pool recomputation inside actor lock (Master Spec v2.5 L8)
          const applyMode: SmartApplyMode = payload.applyMode ?? "damage";
          const modeAdjusted = resolveApplyModeAdjustment(delta, applyMode, 1);
          const isHealMode = applyMode === "heal";
          let isNonlethalMode = applyMode === "nonlethal";
          let effectiveDelta = isHealMode ? modeAdjusted.amount : delta;
          let effectiveDrPoolUpdates = isHealMode ? undefined : payload.drPoolUpdates;
          let effectivePreMitigatedParts = isHealMode ? undefined : payload.preMitigatedParts;
          let effectiveRegenSuppressed: boolean | undefined = isHealMode ? undefined : payload.regenerationSuppressed;
          let effectiveRegenSuppressedBy: readonly string[] | undefined = isHealMode ? undefined : payload.regenerationSuppressedBy;
          let effectiveNonlethalDamage = isHealMode ? 0 : Math.max(0, Math.floor(Number(payload.nonlethalDamage ?? 0) || 0));
          let liveRecomputed = false;
          if (!isHealMode && Array.isArray(payload.rawHitParts) && payload.rawHitParts.length > 0) {
            const liveRes = recomputeLiveDrPoolDamageForActor(targetActor, {
              rawHitParts: payload.rawHitParts,
              ratio: payload.ratio,
              saveContext: payload.saveContext,
              isSpellOrSupernatural: payload.isSpellOrSupernatural,
              isAreaEffect: payload.isAreaEffect,
              isWeaponAttack: payload.isWeaponAttack,
            });
            if (liveRes.recomputed) {
              liveRecomputed = true;
              effectiveDelta = liveRes.finalHpDamage;
              effectiveDrPoolUpdates = liveRes.drPoolUpdates;
              effectivePreMitigatedParts = liveRes.preMitigatedParts;
              effectiveRegenSuppressed = liveRes.regenerationSuppressed;
              effectiveRegenSuppressedBy = liveRes.regenerationSuppressedBy;
              effectiveNonlethalDamage = liveRes.nonlethalDamage;
            } else if (
              (!effectivePreMitigatedParts || effectivePreMitigatedParts.length === 0)
              && effectiveDelta > 0
            ) {
              // NEVER pass unmitigated `rawHitParts` as `finalAmount` (fixes resisted fire suppressing Troll regen!).
              // Evaluate canonical `resolveDamage` against live defenses to extract post-mitigation parts & regen suppression!
              const postMit = evaluateGroupedLiveDamage(targetActor, {
                rawHitParts: payload.rawHitParts,
                ratio: payload.ratio,
                saveContext: payload.saveContext,
                isSpellOrSupernatural: payload.isSpellOrSupernatural,
                isAreaEffect: payload.isAreaEffect,
                isWeaponAttack: payload.isWeaponAttack,
              });
              effectivePreMitigatedParts = postMit.preMitigatedParts;
              effectiveRegenSuppressed = postMit.regenerationSuppressed;
              effectiveRegenSuppressedBy = postMit.regenerationSuppressedBy;
              if (effectiveNonlethalDamage === 0 && postMit.nonlethalDamage > 0) {
                effectiveNonlethalDamage = postMit.nonlethalDamage;
              }
            }
          }

          // Infer pure-nonlethal mode (Sap / Merciful strikes) when all positive damage is nonlethal
          if (!isHealMode && !isNonlethalMode && effectiveDelta > 0) {
            if (effectiveNonlethalDamage > 0 && effectiveNonlethalDamage >= effectiveDelta) {
              isNonlethalMode = true;
            } else if (
              Array.isArray(effectivePreMitigatedParts)
              && effectivePreMitigatedParts.length > 0
              && effectivePreMitigatedParts.every((p) => p.nonlethal === true || p.damageType === "nonlethal")
            ) {
              isNonlethalMode = true;
            } else if (
              Array.isArray(payload.rawHitParts)
              && payload.rawHitParts.length > 0
              && payload.rawHitParts.every((p) => p.nonlethal === true || String(p.damageType ?? "").toLowerCase() === "nonlethal")
            ) {
              isNonlethalMode = true;
            } else if (
              Array.isArray(payload.damageInstances)
              && payload.damageInstances.length > 0
              && payload.damageInstances.every((inst) => inst?.nonlethal === true || String(inst?.damageType ?? "").toLowerCase() === "nonlethal")
            ) {
              isNonlethalMode = true;
            }
          }

          const splitNonlethalAmount = !isHealMode && !isNonlethalMode && effectiveNonlethalDamage > 0 && effectiveNonlethalDamage < effectiveDelta
            ? effectiveNonlethalDamage
            : 0;

          if (typeof targetActor.applyDamage === "function") {
            const hpBefore = Number(targetActor.system?.attributes?.hp?.value ?? Number.NaN);
            const tempBefore = Number(targetActor.system?.attributes?.hp?.temp ?? 0) || 0;
            const hasTypedInstances = !isHealMode && !liveRecomputed && Array.isArray(payload.damageInstances) && payload.damageInstances.length > 0;
            const hasPreMitigatedPools = !isHealMode && !hasTypedInstances
              && Array.isArray(effectiveDrPoolUpdates)
              && effectiveDrPoolUpdates.length > 0;
            const hasPreMitigatedParts = !isHealMode && !hasTypedInstances
              && Array.isArray(effectivePreMitigatedParts)
              && effectivePreMitigatedParts.length > 0;
            const targetHasRegen = Boolean(extractActorDefenses(targetActor).regeneration);
            const hasRegenInfo = !isHealMode && !hasTypedInstances
              && (effectiveRegenSuppressed === true || (effectiveRegenSuppressed === false && targetHasRegen));

            let applyOpts: Record<string, unknown> | undefined;
            if (hasTypedInstances) {
              applyOpts = {
                ratio: payload.ratio,
                damageInstances: payload.damageInstances,
                resolveDefenses: payload.resolveDefenses !== false,
                ...(isNonlethalMode ? { asNonlethal: true } : {}),
                ...(splitNonlethalAmount > 0 ? { splitNonlethalAmount } : {}),
                ...(payload.saveContext ? { save: payload.saveContext } : {}),
                ...(payload.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
                ...(typeof payload.isAreaEffect === "boolean" ? { isAreaEffect: payload.isAreaEffect } : {}),
                ...(typeof payload.isWeaponAttack === "boolean" ? { isWeaponAttack: payload.isWeaponAttack } : {}),
                ...(nextVisibleAppliedOps ? { appliedOpsUpdate: nextVisibleAppliedOps } : {}),
              };
            } else if (hasPreMitigatedPools || hasPreMitigatedParts || hasRegenInfo || nextVisibleAppliedOps || isNonlethalMode || splitNonlethalAmount > 0) {
              applyOpts = {
                ...(isNonlethalMode ? { asNonlethal: true } : {}),
                ...(splitNonlethalAmount > 0 ? { splitNonlethalAmount } : {}),
                ...(payload.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
                ...(hasPreMitigatedPools || hasPreMitigatedParts || hasRegenInfo
                  ? {
                      defenseBreakdown: {
                        totalDamage: effectiveDelta,
                        ...(hasPreMitigatedPools ? { drPoolUpdates: effectiveDrPoolUpdates } : {}),
                        ...(hasPreMitigatedParts ? { instances: effectivePreMitigatedParts } : {}),
                        ...(hasRegenInfo ? { regenerationSuppressed: effectiveRegenSuppressed } : {}),
                        ...(effectiveRegenSuppressedBy && effectiveRegenSuppressedBy.length > 0
                          ? { regenerationSuppressedBy: effectiveRegenSuppressedBy }
                          : {}),
                      },
                    }
                  : {}),
                ...(nextVisibleAppliedOps ? { appliedOpsUpdate: nextVisibleAppliedOps } : {}),
              };
            }

            const res = applyOpts
              ? await targetActor.applyDamage(hasTypedInstances && payload.value !== null ? payload.value : effectiveDelta, applyOpts)
              : await targetActor.applyDamage(effectiveDelta);

            const breakdown = applyOpts?.defenseBreakdown as { totalDamage?: number } | undefined;
            if (res === false) {
              if ((breakdown && breakdown.totalDamage === 0) || hasPreMitigatedPools) {
                mitigatedZeroCount += 1;
                mitigatedZeroNames.push(actorName);
                if (opId) appliedOpIds.push(opId);
                if (opId && isActorHidden && msgIdForReceipt) {
                  await recordHiddenOpReceipt(
                    msgIdForReceipt,
                    opId,
                    { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                    runtime,
                  );
                }
              } else {
                refusedCount += 1;
                if (opId && isActorHidden && msgIdForReceipt) {
                  // Clean non-throwing refusal with no mutation: clear `"pending"` receipt so retries are not stranded.
                  await removeHiddenOpReceipts(msgIdForReceipt, [opId], runtime);
                }
              }
              continue;
            }

            if (opId && isActorHidden && msgIdForReceipt) {
              await recordHiddenOpReceipt(
                msgIdForReceipt,
                opId,
                { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                runtime,
              );
            }

            const hpAfter = Number(targetActor.system?.attributes?.hp?.value ?? Number.NaN);
            const tempAfter = Number(targetActor.system?.attributes?.hp?.temp ?? 0) || 0;
            const observedLoss = Number.isFinite(hpBefore) && Number.isFinite(hpAfter)
              ? (hpBefore + tempBefore) - (hpAfter + tempAfter)
              : null;
            const actualApplied =
              typeof breakdown?.totalDamage === "number" && Number.isFinite(breakdown.totalDamage)
                ? breakdown.totalDamage
                : (observedLoss !== null && observedLoss > 0 ? observedLoss : effectiveDelta);

            appliedCount += 1;
            if (opId) appliedOpIds.push(opId);
            appliedDetails.push({ name: actorName, applied: actualApplied });
          } else if (typeof targetActor.update === "function") {
            const hpObj = (targetActor.system?.attributes?.hp ?? {}) as { value?: number; nonlethal?: number };
            const currentHp = Number(hpObj.value ?? 0);
            const currentNonlethal = Number(hpObj.nonlethal ?? 0);
            const patch: Record<string, unknown> = isNonlethalMode
              ? { "system.attributes.hp.nonlethal": currentNonlethal + Math.abs(effectiveDelta) }
              : { "system.attributes.hp.value": currentHp - effectiveDelta };
            if (nextVisibleAppliedOps) {
              patch["flags.pf1-next.appliedOps"] = nextVisibleAppliedOps;
            }
            await targetActor.update(patch);
            if (opId && isActorHidden && msgIdForReceipt) {
              await recordHiddenOpReceipt(
                msgIdForReceipt,
                opId,
                { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                runtime,
              );
            }
            appliedCount += 1;
            if (opId) appliedOpIds.push(opId);
            appliedDetails.push({ name: actorName, applied: effectiveDelta });
          } else {
            refusedCount += 1;
            if (opId && isActorHidden && msgIdForReceipt) {
              await removeHiddenOpReceipts(msgIdForReceipt, [opId], runtime);
            }
          }
        } catch (err) {
          refusedCount += 1;
          const msg = err instanceof Error ? err.message : String(err);
          notify?.warn?.(`Could not apply damage to ${actorName}: ${msg}`);
        }
      }

      if (appliedCount > 0) {
        const allSameAmount = appliedDetails.every((d) => d.applied === appliedDetails[0]!.applied);
        if (allSameAmount) {
          const appliedAmt = appliedDetails[0]!.applied;
          const rawNote = appliedAmt !== delta ? ` (${delta} raw)` : "";
          notify?.info?.(`Applied ${appliedAmt} damage${rawNote} to ${appliedDetails.map((d) => d.name).join(", ")}.`);
        } else {
          const perTarget = appliedDetails.map((d) => `${d.name}: ${d.applied}`).join("; ");
          notify?.info?.(`Applied damage — ${perTarget}.`);
        }
      }
      if (mitigatedZeroCount > 0) {
        notify?.info?.(`0 damage applied to ${mitigatedZeroNames.join(", ")} (mitigated by defenses).`);
      }
      if (unauthorizedCount > 0) {
        notify?.warn?.(`Only the GM or owner can apply damage to ${unauthorizedNames.join(", ")}.`);
      } else if (appliedCount === 0 && mitigatedZeroCount === 0 && refusedCount > 0) {
        notify?.warn?.("Damage was not applied (refused or cancelled).");
      }

      return {
        applied: appliedCount > 0,
        count: appliedCount,
        ...(appliedOpIds.length > 0 ? { appliedOpIds } : {}),
        ...(unauthorizedCount > 0 ? { unauthorizedCount } : {}),
        ...(refusedCount > 0 ? { refusedCount } : {}),
        ...(mitigatedZeroCount > 0 ? { mitigatedZeroCount } : {}),
        ...(duplicateSkippedCount > 0 ? { duplicateSkippedCount } : {}),
        ...(pendingReconcileCount > 0 ? { pendingReconcileCount } : {}),
      };
    });
  }

  if (payload.action === "applyConditionNext" && payload.conditionId) {
    const ownedTargets: unknown[] = [];
    const unauthorizedNames: string[] = [];
    for (const actor of targets) {
      const targetActor = actor as { name?: string; isOwner?: boolean };
      if (!isGM && targetActor.isOwner !== true) {
        unauthorizedNames.push(String(targetActor.name ?? "Target"));
      } else {
        ownedTargets.push(actor);
      }
    }

    if (unauthorizedNames.length > 0) {
      notify?.warn?.(`Only the GM or owner can apply ${payload.conditionId} to ${unauthorizedNames.join(", ")}.`);
    }
    if (ownedTargets.length === 0) {
      return { applied: false, count: 0, unauthorizedCount: unauthorizedNames.length };
    }

    return runWithActorLocks(ownedTargets, async () => {
      const parseConditionDuration = (raw?: string | null): {
        readonly nativeData: Record<string, unknown>;
        readonly buffDuration: { readonly value: string; readonly units: string };
      } | null => {
        if (!raw) return null;
        const trimmed = raw.trim().toLowerCase();
        const m = /^(\d+)\s*(round|rounds|rd|rds|minute|minutes|min|mins|hour|hours|hr|hrs|second|seconds|sec|secs)$/.exec(trimmed);
        if (!m) return null;
        const n = Number(m[1]);
        if (!Number.isFinite(n) || n <= 0) return null;
        const unit = m[2]!;
        const runtimeConfig = (runtime.CONFIG ?? (globalThis as { CONFIG?: Record<string, unknown> }).CONFIG) as
          | { time?: { roundTime?: unknown } }
          | undefined;
        const roundTime = Number(runtimeConfig?.time?.roundTime) || 6;
        let totalSeconds = n;
        let buffValue = String(n);
        let buffUnits = "round";
        if (unit.startsWith("r")) {
          totalSeconds = n * roundTime;
          buffUnits = "round";
        } else if (unit.startsWith("m")) {
          totalSeconds = n * 60;
          buffUnits = "minute";
        } else if (unit.startsWith("h")) {
          totalSeconds = n * 3600;
          buffUnits = "hour";
        } else {
          totalSeconds = n;
          buffValue = String(Math.max(1, Math.ceil(n / roundTime)));
          buffUnits = "round";
        }
        return {
          nativeData: { duration: { value: totalSeconds, units: "seconds", expiry: null } },
          buffDuration: { value: buffValue, units: buffUnits },
        };
      };
      const parsedDuration = parseConditionDuration(payload.duration);
      const parsedDurationData = parsedDuration?.nativeData ?? null;

      let nativeApplied = 0;
      let durationTrackedCount = 0;
      let immuneOrSkippedCount = 0;
      let duplicateSkippedCount = 0;
      let pendingReconcileCount = 0;
      const fallbackTargets: Array<{ actor: EnricherTargetActor; opId: string | null; isActorHidden: boolean; nextVisibleAppliedOps?: AppliedOpsLedger }> = [];
      const appliedNames: string[] = [];
      const appliedConditionLabels: string[] = [];
      const skippedNames: string[] = [];

      for (const actor of ownedTargets) {
        const targetActor = actor as {
          id?: string;
          uuid?: string;
          name?: string;
          update?: (data: Record<string, unknown>) => Promise<unknown>;
          setCondition?: (id: string, enabled: boolean | Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>;
          toggleStatusEffect?: (id: string, options?: Record<string, unknown>) => Promise<unknown>;
        };
        const actorName = String(targetActor.name ?? "Target");
        const targetStorageKey = String(targetActor.uuid ?? targetActor.id ?? "unknown");
        const isActorHidden = isActorHiddenRecipient(targetActor, targetStorageKey);
        const canonicalOpId = baseOpId
          ?? (msgIdForReceipt
            ? buildCanonicalOpId({
                messageId: msgIdForReceipt,
                semanticAction: "apply-condition",
                attackIndex: payload.attackIndex,
                targetStorageKey,
                stableEffectKey: payload.conditionId,
              })
            : null);
        const opId = canonicalOpId ? `${canonicalOpId}${reapplySuffix}` : null;

        let nextVisibleAppliedOps: AppliedOpsLedger | undefined;
        if (opId) {
          if (isActorHidden && msgIdForReceipt) {
            const hiddenCheck = checkHiddenOpReceiptEligibility(msgIdForReceipt, opId, cardTs, runtime);
            if (!hiddenCheck.allowed) {
              if (hiddenCheck.reason === "pending-reconciliation") pendingReconcileCount += 1;
              else duplicateSkippedCount += 1;
              continue;
            }
            await recordHiddenOpReceipt(
              msgIdForReceipt,
              opId,
              { state: "pending", cardTimestamp: cardTs, startedAt: Date.now() },
              runtime,
            );
          } else if (!isActorHidden) {
            const existingLedger = readActorAppliedOps(targetActor);
            const visCheck = checkAppliedOpsEligibility(existingLedger, opId, cardTs);
            if (!visCheck.allowed) {
              duplicateSkippedCount += 1;
              continue;
            }
            nextVisibleAppliedOps = buildNextAppliedOpsLedger(existingLedger, opId, cardTs);
          }
        }

        try {
          const spatialTokenRef = tokenRefsByActor.get(actor as object) ?? null;
          if (typeof targetActor.setCondition === "function") {
            const enabledArg: boolean | Record<string, unknown> = parsedDurationData ?? true;
            const pf1Context: Record<string, unknown> = {
              escalate: true,
              ...(spatialTokenRef ? { spatialTokenRef } : {}),
              ...(opId && !isActorHidden ? { appliedOpId: opId, appliedOpsUpdate: nextVisibleAppliedOps } : {}),
            };
            const condContext: Record<string, unknown> = { pf1: pf1Context };
            const res = await targetActor.setCondition(payload.conditionId!, enabledArg, condContext);
            let wasApplied = false;
            let resolvedCondName = payload.conditionId!;
            if (res === true) {
              wasApplied = true;
            } else if (res !== false && res !== null && res !== undefined && typeof res === "object" && !Array.isArray(res)) {
              const rec = res as Record<string, unknown>;
              const enabledEntry = Object.entries(rec).find(([, v]) => Boolean(v));
              if (enabledEntry) {
                wasApplied = true;
                resolvedCondName = enabledEntry[0];
              } else if (payload.conditionId! in rec) {
                wasApplied = Boolean(rec[payload.conditionId!]);
              }
            } else if (res !== false && res !== null && res !== undefined) {
              wasApplied = true;
            }
            if (!wasApplied) {
              if (opId && isActorHidden && msgIdForReceipt) {
                // Definitive no-mutation outcome (immune/skipped): clear the fail-closed pending receipt (L8).
                await reconcileHiddenOpReceipt(msgIdForReceipt, opId, "authorize-retry", runtime);
              }
              immuneOrSkippedCount += 1;
              skippedNames.push(actorName);
              continue;
            }
            if (opId && isActorHidden && msgIdForReceipt) {
              await recordHiddenOpReceipt(
                msgIdForReceipt,
                opId,
                { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                runtime,
              );
            }
            nativeApplied += 1;
            if (parsedDurationData) durationTrackedCount += 1;
            appliedNames.push(actorName);
            if (!appliedConditionLabels.includes(resolvedCondName)) {
              appliedConditionLabels.push(resolvedCondName);
            }
            continue;
          } else if (typeof targetActor.toggleStatusEffect === "function") {
            const actorWithEffects = targetActor as {
              effects?: Iterable<{ flags?: Record<string, Record<string, unknown> | undefined> }>;
            };
            const existingMarked = opId && !isActorHidden && actorWithEffects.effects
              ? Array.from(actorWithEffects.effects).find((e) => e?.flags?.["pf1-next"]?.appliedOpId === opId)
              : null;
            if (!existingMarked) {
              const res = await targetActor.toggleStatusEffect(payload.conditionId!, { active: true });
              if (res === false) {
                if (opId && isActorHidden && msgIdForReceipt) {
                  await reconcileHiddenOpReceipt(msgIdForReceipt, opId, "authorize-retry", runtime);
                }
                immuneOrSkippedCount += 1;
                skippedNames.push(actorName);
                continue;
              }
              if (opId && !isActorHidden && res && typeof res === "object") {
                const effDoc = res as {
                  setFlag?: (s: string, k: string, v: unknown) => Promise<unknown>;
                  update?: (d: Record<string, unknown>) => Promise<unknown>;
                };
                if (typeof effDoc.setFlag === "function") {
                  await effDoc.setFlag("pf1-next", "appliedOpId", opId);
                } else if (typeof effDoc.update === "function") {
                  await effDoc.update({ "flags.pf1-next.appliedOpId": opId });
                }
              }
            }
            if (!isActorHidden && nextVisibleAppliedOps && typeof targetActor.update === "function") {
              await targetActor.update({ "flags.pf1-next.appliedOps": nextVisibleAppliedOps });
            } else if (opId && isActorHidden && msgIdForReceipt) {
              await recordHiddenOpReceipt(
                msgIdForReceipt,
                opId,
                { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                runtime,
              );
            }
            nativeApplied += 1;
            appliedNames.push(actorName);
            if (!appliedConditionLabels.includes(payload.conditionId!)) {
              appliedConditionLabels.push(payload.conditionId!);
            }
            continue;
          }
          fallbackTargets.push({ actor: actor as EnricherTargetActor, opId, isActorHidden, nextVisibleAppliedOps });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          notify?.warn?.(`Could not apply ${payload.conditionId}: ${msg}`);
        }
      }

      let fallbackApplied = 0;
      if (fallbackTargets.length > 0) {
        const fallbackDuration = parsedDuration ? { ...parsedDuration.buffDuration } : undefined;
        for (const f of fallbackTargets) {
          const itemList = Array.isArray(f.actor.items) ? f.actor.items : [];
          const existingMarkedItem = f.opId && !f.isActorHidden
            ? itemList.find((item) => (item as { flags?: Record<string, Record<string, unknown> | undefined> })?.flags?.["pf1-next"]?.appliedOpId === f.opId)
            : null;
          let targetSucceeded = Boolean(existingMarkedItem);
          if (!existingMarkedItem) {
            const result = await applyToAllTargets(
              [f.actor],
              {
                uuid: `Compendium.pf1-next.conditions.Item.${payload.conditionId}`,
                name: payload.conditionId!,
                type: "buff",
                refreshDuration: Boolean(fallbackDuration),
                ...(f.opId && !f.isActorHidden ? { flags: { "pf1-next": { appliedOpId: f.opId } } } : {}),
                system: {
                  active: true,
                  tag: payload.conditionId,
                  conditions: [payload.conditionId],
                  ...(fallbackDuration ? { duration: fallbackDuration } : {}),
                },
              },
            );
            targetSucceeded = result.appliedCount > 0;
          }
          if (targetSucceeded) {
            fallbackApplied += 1;
            if (fallbackDuration) durationTrackedCount += 1;
            if (!f.isActorHidden && f.nextVisibleAppliedOps) {
              const a = f.actor as { update?: (d: Record<string, unknown>) => Promise<unknown> };
              if (typeof a.update === "function") {
                await a.update({ "flags.pf1-next.appliedOps": f.nextVisibleAppliedOps });
              }
            } else if (f.opId && f.isActorHidden && msgIdForReceipt) {
              await recordHiddenOpReceipt(
                msgIdForReceipt,
                f.opId,
                { state: "committed", cardTimestamp: cardTs, startedAt: Date.now() },
                runtime,
              );
            }
          }
          // Failed fallback writes have uncertain mutation state: leave `"pending"` receipt intact for GM reconciliation!
        }
      }

      const totalApplied = nativeApplied + fallbackApplied;
      const durationWasTracked = totalApplied > 0 && durationTrackedCount === totalApplied;
      const durSuffix = payload.duration
        ? (durationWasTracked ? ` (${payload.duration})` : ` (track duration: ${payload.duration})`)
        : "";
      if (totalApplied > 0) {
        const targetList = appliedNames.length > 0 ? appliedNames.join(", ") : `${totalApplied} target(s)`;
        const condSummary = appliedConditionLabels.length > 0 ? appliedConditionLabels.join("/") : payload.conditionId;
        notify?.info?.(`Applied ${condSummary}${durSuffix} to ${targetList}.`);
      }
      if (immuneOrSkippedCount > 0) {
        notify?.info?.(`${skippedNames.join(", ")}: immune or already affected by ${payload.conditionId}.`);
      }
      return {
        applied: totalApplied > 0,
        count: totalApplied,
        ...(unauthorizedNames.length > 0 ? { unauthorizedCount: unauthorizedNames.length } : {}),
        ...(immuneOrSkippedCount > 0 ? { immuneOrSkippedCount } : {}),
        ...(duplicateSkippedCount > 0 ? { duplicateSkippedCount } : {}),
        ...(pendingReconcileCount > 0 ? { pendingReconcileCount } : {}),
      };
    });
  }

  return { applied: false, count: 0 };
}

/**
 * Hide or disable chat Apply/Condition buttons when the viewer is not GM and does not own
 * the card's explicit target actor, preventing misleading clickable buttons on GM-owned NPCs.
 */
export function pruneUnauthorizedChatButtons(
  htmlRoot: unknown,
  message: unknown,
  runtime: FoundryRuntimeAdapter,
): number {
  const container = htmlRoot as {
    querySelector?: (sel: string) => {
      querySelector?: (sel: string) => unknown;
      insertAdjacentHTML?: (pos: string, html: string) => void;
    } | null;
    querySelectorAll?: (sel: string) => Iterable<{
      dataset?: Record<string, string | undefined>;
      disabled?: boolean;
      hidden?: boolean;
      setAttribute?: (k: string, v: string) => void;
    }>;
  } | null;
  if (!container || typeof container.querySelectorAll !== "function") return 0;

  const msgFlags = (message as { flags?: Record<string, Record<string, unknown> | undefined> } | null)?.flags?.["pf1-next"];
  const actionButtonsSelector =
    '[data-action="applyDamageNext"], [data-action="applyAllHitsNext"], [data-action="applyConditionNext"], [data-action="pf1-next-apply-damage"], [data-action="pf1-next-apply-target-damage"], [data-action="pf1-next-apply-all-damage"], [data-action="pf1-next-roll-npc-saves"], [data-action="pf1-next-apply-effect"]';

  const isGM = Boolean(runtime.game?.user?.isGM);
  const pendingAt = Number(msgFlags?.ammoCommitPendingAt ?? 0);
  const isStalePendingForGm = isGM
    && msgFlags?.ammoCommitPending === true
    && Number.isFinite(pendingAt)
    && pendingAt > 0
    && (Date.now() - pendingAt) >= 30_000;

  // Disable Apply/Condition buttons for ALL viewers (including GM) while ammo debit is pending or failed
  // (GM regains confirm-gated override if a pending debit is stranded > 30s).
  if (msgFlags?.ammoCommitPending === true || msgFlags?.ammoCommitFailed === true) {
    let disabledCount = 0;
    if (!isStalePendingForGm) {
      for (const btn of container.querySelectorAll(actionButtonsSelector)) {
        btn.disabled = true;
        btn.setAttribute?.("aria-disabled", "true");
        disabledCount += 1;
      }
    }
    const cardEl = container.querySelector?.(".pf1-next-card");
    if (cardEl && typeof cardEl.insertAdjacentHTML === "function") {
      if (msgFlags?.ammoCommitFailed === true && !cardEl.querySelector?.("[data-ammo-commit-failed]")) {
        cardEl.insertAdjacentHTML(
          "beforeend",
          `<div class="pf1-next-card__tactical is-warning" data-ammo-commit-failed="true"><div class="pf1-next-card__tactical-warn">Cancelled: ammunition debit failed.</div></div>`,
        );
      } else if (msgFlags?.ammoCommitPending === true && !cardEl.querySelector?.("[data-ammo-commit-pending]")) {
        const pendingText = isStalePendingForGm
          ? "Ammunition debit timed out — GM may click Apply to override."
          : "Ammunition debit in progress…";
        cardEl.insertAdjacentHTML(
          "beforeend",
          `<div class="pf1-next-card__tactical is-warning" data-ammo-commit-pending="true"><div class="pf1-next-card__tactical-warn">${pendingText}</div></div>`,
        );
      }
    }
    return disabledCount;
  }

  if (isGM) return 0;

  const fallbackTargetId = typeof msgFlags?.targetTokenId === "string" ? msgFlags.targetTokenId : null;
  const fallbackTargetUuid = typeof msgFlags?.targetTokenUuid === "string" ? msgFlags.targetTokenUuid : null;
  const replayCasterCl = (msgFlags?.spellReplay as SpellReplayPayload | undefined)?.caster?.casterLevel;
  const hideNpcSrForPlayer = msgFlags?.type === "spell-cast" && msgFlags?.gmPrivacyMode !== false && typeof replayCasterCl !== "number";

  let hiddenCount = 0;
  for (const btn of container.querySelectorAll(
    '[data-action="applyDamageNext"], [data-action="applyAllHitsNext"], [data-action="applyConditionNext"], [data-action="pf1-next-apply-target-damage"], [data-action="pf1-next-save"], [data-action="pf1-next-apply-all-damage"], [data-action="pf1-next-roll-npc-saves"], [data-action="pf1-next-sr"], [data-action="pf1-next-check"], [data-action="pf1-next-confused"], [data-action="pf1-next-stop-bleed"], [data-action="pf1-next-concentration"], [data-action="pf1-next-reconcile-hidden"], [data-pf1-next-action]',
  )) {
    const btnAction = btn.dataset?.action?.trim() || btn.dataset?.pf1NextAction?.trim() || "";
    if (
      btnAction === "pf1-next-apply-all-damage"
      || btnAction === "applyAllHitsNext"
      || btnAction === "pf1-next-roll-npc-saves"
      || btnAction === "pf1-next-reconcile-hidden"
      || (btnAction === "pf1-next-sr" && hideNpcSrForPlayer)
    ) {
      btn.disabled = true;
      btn.hidden = true;
      btn.setAttribute?.("aria-hidden", "true");
      hiddenCount += 1;
      continue;
    }
    const isTurnTickOrSelfAction =
      btnAction === "pf1-next-check"
      || btnAction === "pf1-next-confused"
      || btnAction === "pf1-next-stop-bleed"
      || btnAction === "pf1-next-concentration";
    const tId = btn.dataset?.targetId?.trim() || (!isTurnTickOrSelfAction && btnAction !== "pf1-next-save" ? fallbackTargetId : null);
    const tUuid = btn.dataset?.targetUuid?.trim()
      || (btnAction === "pf1-next-concentration" ? (typeof msgFlags?.casterActorUuid === "string" ? msgFlags.casterActorUuid : null) : null)
      || (!isTurnTickOrSelfAction && btnAction !== "pf1-next-save" ? fallbackTargetUuid : null);
    if (!tId && !tUuid) continue;
    const found = resolveTokenByRef(tId, tUuid, runtime);
    let targetActor = found?.actor as { isOwner?: boolean } | undefined;
    if (!targetActor && tUuid && typeof runtime.fromUuidSync === "function") {
      const doc = runtime.fromUuidSync(tUuid) as { actor?: { isOwner?: boolean }; isOwner?: boolean } | null;
      targetActor = doc?.actor ?? (doc && "isOwner" in doc ? (doc as { isOwner?: boolean }) : undefined);
    }
    // SECURITY (#56.W16.5): Fail closed whenever an explicit target ref cannot be resolved on the client!
    const ownerAllowed = Boolean(targetActor && targetActor.isOwner === true);
    if (!ownerAllowed) {
      btn.disabled = true;
      btn.hidden = true;
      btn.setAttribute?.("aria-hidden", "true");
      hiddenCount += 1;
    }
  }
  return hiddenCount;
}


interface TacticalBannerPayload {
  readonly severity: "ok" | "warning" | "info";
  readonly message: string;
  readonly template?: string;
}

interface CachedGmCardSnapshot {
  readonly resolution: FullAttackResolutionResult;
  readonly tacticalTags: readonly string[];
  readonly tacticalBanner?: TacticalBannerPayload | null;
  readonly authoritative?: boolean;
  readonly source?: "live-gm" | "create-hook" | "render-replay";
}

export const MAX_PRIVATE_GM_SNAPSHOTS = 200;
export const MAX_PRIVATE_GM_STORE_BYTES = 2 * 1024 * 1024;

export interface HiddenOpReceiptRecord {
  readonly state: "pending" | "committed";
  readonly cardTimestamp: number;
  readonly startedAt: number;
}

const GM_SNAPSHOT_CACHE = new Map<string, CachedGmCardSnapshot>();
const GM_SPELL_SNAPSHOT_CACHE = new Map<string, SpellCastResolution>();
const GM_PRIVATE_APPLIED_BUTTONS = new Map<string, Record<string, boolean>>();
const GM_SNAPSHOT_PERSIST_INFLIGHT = new Map<string, Promise<void>>();
const DELETED_PARENT_IDS = new Set<string>();

function markParentDeleted(parentMessageId: string): void {
  DELETED_PARENT_IDS.add(parentMessageId);
  if (DELETED_PARENT_IDS.size > 200) {
    const oldest = DELETED_PARENT_IDS.values().next().value;
    if (oldest !== undefined) DELETED_PARENT_IDS.delete(oldest);
  }
}

export function isParentMessageDeleted(parentMessageId: string): boolean {
  return DELETED_PARENT_IDS.has(parentMessageId);
}

/**
 * Returns the world-scoped key (`${worldId}:${messageId}`) when `game.world?.id` is present,
 * falling back to plain `messageId` in unit fixtures without a world ID (Master Spec v2.5 L7.1).
 */
export function buildPrivateSnapshotKey(
  messageId: string,
  runtime?: FoundryRuntimeAdapter,
): string {
  const worldId = runtime?.game?.world?.id;
  if (typeof worldId === "string" && worldId.trim().length > 0) {
    return `${worldId.trim()}:${messageId}`;
  }
  return messageId;
}

function extractSnapshotWorldPrefix(storageKey: string): string {
  const idx = storageKey.lastIndexOf(":");
  return idx > 0 ? storageKey.slice(0, idx) : "";
}

function measureSerializedBytes(value: unknown): number {
  const json = JSON.stringify(value);
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(json).length;
  }
  return json.length * 2;
}

function hasPendingHiddenReceipt(rec: Record<string, unknown> | undefined): boolean {
  if (!rec || typeof rec !== "object") return false;
  const receipts = rec.hiddenReceipts;
  if (!receipts || typeof receipts !== "object") return false;
  return Object.values(receipts as Record<string, { state?: unknown }>).some((r) => r?.state === "pending");
}

/**
 * Returns false only when the world setting `pf1.allowAutoHiddenTargetMutation` is explicitly set to false.
 */
export function isAutoHiddenTargetMutationAllowed(runtime?: FoundryRuntimeAdapter): boolean {
  try {
    const val = runtime?.game?.settings?.get?.("pf1-next", "allowAutoHiddenTargetMutation");
    if (val === false) return false;
  } catch {
    // Default to allowed when setting is unregistered in unit fixtures
  }
  return true;
}

export interface SpellReplayPayload {
  readonly spellId?: string;
  readonly spellName?: string;
  readonly spellLevel?: number;
  readonly profileId?: string | null;
  readonly isSpellLike?: boolean;
  readonly hasThoughtComponent?: boolean;
  readonly school?: string | null;
  readonly img?: string | null;
  readonly caster?: {
    readonly id?: string;
    readonly name?: string;
    readonly casterLevel?: number;
    readonly spellPenetrationBonus?: number;
    readonly isNpc?: boolean;
  };
  readonly spellContext?: SpellCastContextMetadata;
  readonly sr?: boolean;
  readonly save?: SpellSaveSpec;
  readonly rawDamageParts?: readonly DamagePart[];
  readonly conditions?: readonly SpellConditionSpec[];
  readonly effectUuid?: string | null;
  readonly effectLabel?: string | null;
  readonly shadowMagic?: ShadowMagicSpellConfig | null;
  readonly template?: { readonly type: "burst" | "cone" | "line" | "emanation" | "ray" | "circle" | "rect"; readonly distance: number } | null;
  readonly excludedTargetIds?: readonly string[];
  readonly saveResolutionMode?: SpellSaveResolutionMode;
  readonly metamagicSummary?: string | null;
  readonly damageFormulaLabel?: string | null;
  readonly energyPolarity?: EnergyPolarityMode;
  readonly isAreaEffect?: boolean;
  readonly visibleTargetRefs?: readonly { readonly id: string; readonly uuid: string | null }[];
  readonly regionGeometry?: ReplayRegionGeometry | null;
}

export function clearGmSnapshotCache(): void {
  GM_SNAPSHOT_CACHE.clear();
  GM_SPELL_SNAPSHOT_CACHE.clear();
  GM_PRIVATE_APPLIED_BUTTONS.clear();
  GM_SNAPSHOT_PERSIST_INFLIGHT.clear();
  DELETED_PARENT_IDS.clear();
}

export type MessageLikeRecord = {
  id?: string;
  author?: { id?: string } | string | null;
  user?: string | null;
  flags?: Record<string, Record<string, unknown> | undefined>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
  setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
  delete?: () => Promise<unknown>;
};

export function readMessageRecords(runtime: FoundryRuntimeAdapter): readonly MessageLikeRecord[] {
  const messagesSource = (runtime.game?.messages
    ?? (globalThis as { game?: { messages?: unknown } }).game?.messages) as
    | { contents?: MessageLikeRecord[] }
    | Iterable<MessageLikeRecord>
    | undefined;
  if (!messagesSource) return [];
  if ("contents" in messagesSource && Array.isArray(messagesSource.contents)) {
    return messagesSource.contents;
  }
  if (typeof (messagesSource as Iterable<MessageLikeRecord>)[Symbol.iterator] === "function") {
    return Array.from(messagesSource as Iterable<MessageLikeRecord>);
  }
  return [];
}

function getSnapshotPriority(meta: { readonly authoritative?: boolean; readonly source?: string } | null | undefined): number {
  if (!meta) return 0;
  let score = meta.authoritative === true ? 100 : 0;
  if (meta.source === "live-gm") score += 30;
  else if (meta.source === "create-hook") score += 20;
  else if (meta.source === "render-replay") score += 10;
  return score;
}

let gmSnapshotStoreQueue: Promise<void> = Promise.resolve();

export function hasPrivateClientSnapshotStore(runtime: FoundryRuntimeAdapter): boolean {
  if (!runtime.game?.user?.isGM) return false;
  const settings = runtime.game.settings;
  if (!settings || typeof settings.get !== "function" || typeof settings.set !== "function") return false;
  return Boolean(settings.settings?.has?.("pf1-next.gmAttackSnapshots"));
}

function readPrivateClientSnapshotMap(runtime: FoundryRuntimeAdapter): Record<string, Record<string, unknown>> {
  if (!hasPrivateClientSnapshotStore(runtime)) return {};
  try {
    const raw = runtime.game?.settings?.get?.("pf1-next", "gmAttackSnapshots");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return raw as Record<string, Record<string, unknown>>;
    }
  } catch {
    // Ignore read error
  }
  return {};
}

function hydrateSnapshotFromPrivateRecord(rec: Record<string, unknown> | undefined): CachedGmCardSnapshot | null {
  if (!rec || typeof rec !== "object" || rec.kind === "spell-cast") return null;
  if (!rec.resolution || typeof rec.resolution !== "object") return null;
  const rawBanner = rec.tacticalBanner;
  const banner = rawBanner && typeof rawBanner === "object" && typeof (rawBanner as { message?: unknown }).message === "string"
    ? (rawBanner as TacticalBannerPayload)
    : undefined;
  return {
    resolution: rec.resolution as FullAttackResolutionResult,
    tacticalTags: Array.isArray(rec.tacticalTags) ? rec.tacticalTags.map(String) : [],
    ...(banner ? { tacticalBanner: banner } : {}),
    authoritative: Boolean(rec.authoritative),
    ...(rec.source === "live-gm" || rec.source === "create-hook" || rec.source === "render-replay"
      ? { source: rec.source }
      : {}),
  };
}

/**
 * Serialized cross-world read-modify-write on GM's `scope: "client"` (`window.localStorage`)
 * snapshot store (`pf1.gmAttackSnapshots`), enforcing:
 * - Max `MAX_PRIVATE_GM_SNAPSHOTS` (200) entries per world.
 * - Max `MAX_PRIVATE_GM_STORE_BYTES` (2 MiB) total serialized size across all worlds.
 * - Committed-only pruning (NEVER auto-evicting entries with `"pending"` hidden receipts).
 * - Fail-closed rejection if pending entries or a storage error prevent a durable write.
 */
function enqueuePrivateSnapshotMutation(
  runtime: FoundryRuntimeAdapter,
  mutator: (current: Record<string, Record<string, unknown>>) => Record<string, Record<string, unknown>> | null,
  protectedKey?: string,
): Promise<void> {
  const run = gmSnapshotStoreQueue.then(async () => {
    if (!hasPrivateClientSnapshotStore(runtime)) return;
    const current = { ...readPrivateClientSnapshotMap(runtime) };
    const next = mutator(current);
    if (!next) return;

    // 1. Enforce per-world entry quota (200/world), pruning oldest committed entries only
    const byWorld = new Map<string, string[]>();
    for (const key of Object.keys(next)) {
      const worldPrefix = extractSnapshotWorldPrefix(key);
      const list = byWorld.get(worldPrefix);
      if (list) list.push(key);
      else byWorld.set(worldPrefix, [key]);
    }
    for (const [, worldKeys] of byWorld) {
      if (worldKeys.length <= MAX_PRIVATE_GM_SNAPSHOTS) continue;
      const evictable = worldKeys
        .filter((k) => k !== protectedKey && !hasPendingHiddenReceipt(next[k]))
        .sort((a, b) => Number(next[a]?.savedAt ?? 0) - Number(next[b]?.savedAt ?? 0));
      let excess = worldKeys.length - MAX_PRIVATE_GM_SNAPSHOTS;
      for (const key of evictable) {
        if (excess <= 0) break;
        delete next[key];
        excess -= 1;
      }
      if (excess > 0) {
        throw new Error(
          "Private GM snapshot store quota exceeded by unprunable pending hidden receipts; reconcile pending operations before continuing.",
        );
      }
    }

    // 2. Enforce 2 MiB cross-world serialized byte cap, pruning oldest committed entries across all worlds
    if (measureSerializedBytes(next) > MAX_PRIVATE_GM_STORE_BYTES) {
      const evictableAll = Object.keys(next)
        .filter((k) => k !== protectedKey && !hasPendingHiddenReceipt(next[k]))
        .sort((a, b) => Number(next[a]?.savedAt ?? 0) - Number(next[b]?.savedAt ?? 0));
      for (const key of evictableAll) {
        if (measureSerializedBytes(next) <= MAX_PRIVATE_GM_STORE_BYTES) break;
        delete next[key];
      }
      if (measureSerializedBytes(next) > MAX_PRIVATE_GM_STORE_BYTES) {
        throw new Error(
          "Private GM snapshot store exceeded 2 MiB limit with unprunable pending hidden receipts; reconcile pending operations before continuing.",
        );
      }
    }

    // 3. Durable write — propagate storage/quota errors so callers fail closed!
    await runtime.game?.settings?.set?.("pf1-next", "gmAttackSnapshots", next);
  });
  gmSnapshotStoreQueue = run.catch(() => undefined);
  return run;
}

export function findPersistedGmSnapshot(
  parentMessageId: string | null,
  runtime: FoundryRuntimeAdapter,
): CachedGmCardSnapshot | null {
  if (!parentMessageId) return null;
  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  const cached = GM_SNAPSHOT_CACHE.get(key) ?? (key !== parentMessageId ? GM_SNAPSHOT_CACHE.get(parentMessageId) : undefined);
  if (cached) return cached;

  if (hasPrivateClientSnapshotStore(runtime)) {
    const privateMap = readPrivateClientSnapshotMap(runtime);
    const hydrated = hydrateSnapshotFromPrivateRecord(privateMap[key]);
    if (hydrated) {
      GM_SNAPSHOT_CACHE.set(key, hydrated);
      return hydrated;
    }
  }
  return null;
}

/**
 * Persist an attack snapshot into GM's private `scope: "client"` store (`window.localStorage`),
 * rejecting on quota or storage write failure so callers can fail closed.
 * Zero whispered `gm-snapshot` ChatMessages are ever created (retired in Wave 3A).
 */
export async function persistPrivateGmSnapshot(
  parentMessageId: string,
  snapshot: CachedGmCardSnapshot,
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId || DELETED_PARENT_IDS.has(parentMessageId) || !runtime.game?.user?.isGM) return;
  if (!hasPrivateClientSnapshotStore(runtime)) return;

  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  const incomingPriority = getSnapshotPriority(snapshot);
  const work = enqueuePrivateSnapshotMutation(
    runtime,
    (current) => {
      if (DELETED_PARENT_IDS.has(parentMessageId)) return null;
      const latestSnap = GM_SNAPSHOT_CACHE.get(key) ?? GM_SNAPSHOT_CACHE.get(parentMessageId) ?? snapshot;
      const existing = current[key];
      if (existing) {
        const existingPriority = getSnapshotPriority({
          authoritative: Boolean(existing.authoritative),
          source: typeof existing.source === "string" ? existing.source : undefined,
        });
        if (Math.max(incomingPriority, getSnapshotPriority(latestSnap)) < existingPriority) {
          return null;
        }
      }
      current[key] = {
        ...(existing?.appliedButtons && typeof existing.appliedButtons === "object"
          ? { appliedButtons: existing.appliedButtons }
          : {}),
        ...(existing?.hiddenReceipts && typeof existing.hiddenReceipts === "object"
          ? { hiddenReceipts: existing.hiddenReceipts }
          : {}),
        authoritative: Boolean(latestSnap.authoritative),
        ...(latestSnap.source ? { source: latestSnap.source } : {}),
        resolution: latestSnap.resolution,
        tacticalTags: [...latestSnap.tacticalTags],
        ...(latestSnap.tacticalBanner ? { tacticalBanner: latestSnap.tacticalBanner } : {}),
        savedAt: Date.now(),
      };
      return current;
    },
    key,
  ).finally(() => {
    GM_SNAPSHOT_PERSIST_INFLIGHT.delete(key);
  });
  GM_SNAPSHOT_PERSIST_INFLIGHT.set(key, work);
  await work;
}

/**
 * Freeze an exact attack-time GM snapshot immediately at message creation (on GM-authored attacks)
 * so the resolution is never recomputed against later target state changes.
 * Marks the snapshot as `authoritative: true` so it supersedes any earlier replay snapshot.
 */
export function cacheGmAttackSnapshot(
  parentMessageId: string | null,
  resolution: FullAttackResolutionResult,
  tacticalTags: readonly string[],
  runtime?: FoundryRuntimeAdapter,
  tacticalBanner?: TacticalBannerPayload | null,
): void {
  if (!parentMessageId || DELETED_PARENT_IDS.has(parentMessageId)) return;
  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  const snap: CachedGmCardSnapshot = {
    resolution,
    tacticalTags: [...tacticalTags],
    ...(tacticalBanner ? { tacticalBanner } : {}),
    authoritative: true,
    source: "live-gm",
  };
  GM_SNAPSHOT_CACHE.set(key, snap);
  if (runtime) {
    void persistPrivateGmSnapshot(parentMessageId, snap, runtime).catch((err) => {
      const notify = runtime.ui?.notifications;
      const msg = err instanceof Error ? err.message : "storage write failed";
      notify?.warn?.(`Could not persist private GM snapshot: ${msg}`);
    });
  }
}

/**
 * Discard any cached or persisted private GM snapshot for a rolled-back or deleted chat message.
 * Awaits any in-flight private store write before cleanup so delayed writes cannot survive deletion.
 */
export async function discardGmAttackSnapshot(
  parentMessageId: string | null,
  runtime?: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId) return;
  markParentDeleted(parentMessageId);
  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  const inflight = GM_SNAPSHOT_PERSIST_INFLIGHT.get(key) ?? GM_SNAPSHOT_PERSIST_INFLIGHT.get(parentMessageId);
  if (inflight) {
    try {
      await inflight;
    } catch {
      // Ignore inflight error before cleanup
    }
  }
  GM_SNAPSHOT_CACHE.delete(key);
  GM_SNAPSHOT_CACHE.delete(parentMessageId);
  GM_SPELL_SNAPSHOT_CACHE.delete(key);
  GM_SPELL_SNAPSHOT_CACHE.delete(parentMessageId);
  GM_PRIVATE_APPLIED_BUTTONS.delete(key);
  GM_PRIVATE_APPLIED_BUTTONS.delete(parentMessageId);
  if (!runtime || !runtime.game?.user?.isGM) return;
  if (hasPrivateClientSnapshotStore(runtime)) {
    try {
      await enqueuePrivateSnapshotMutation(runtime, (current) => {
        const hadKey = key in current;
        const hadPlain = key !== parentMessageId && parentMessageId in current;
        if (!hadKey && !hadPlain) return null;
        delete current[key];
        if (hadPlain) delete current[parentMessageId];
        return current;
      });
    } catch {
      // Best-effort cleanup on deletion
    }
  }
}

/**
 * Idempotent Wave 3A GM migration (Master Spec v2.5 L7.1):
 * 1. Deletes any pre-existing legacy whispered `type === "gm-snapshot"` ChatMessages.
 * 2. Deletes any pre-existing legacy world/user DB `Setting` documents for `pf1.gmAttackSnapshots`.
 * Running repeatedly produces `{ deletedCompanionMessages: 0, clearedWorldSettings: 0 }`.
 */
export async function migrateLegacyGmSnapshots(
  runtime: FoundryRuntimeAdapter,
): Promise<{ readonly deletedCompanionMessages: number; readonly clearedWorldSettings: number }> {
  if (!isActiveGmRuntime(runtime)) {
    return Object.freeze({ deletedCompanionMessages: 0, clearedWorldSettings: 0 });
  }

  let deletedCompanionMessages = 0;
  const messages = readMessageRecords(runtime);
  for (const entry of messages) {
    if (entry?.flags?.["pf1-next"]?.type === "gm-snapshot" && typeof entry.delete === "function") {
      try {
        await entry.delete();
        deletedCompanionMessages += 1;
      } catch {
        // Continue best-effort migration
      }
    }
  }

  let clearedWorldSettings = 0;
  const storage = runtime.game?.settings?.storage;
  const collectSettingsFromBucket = (bucket: unknown): Array<{ id?: string; key?: string; delete?: () => Promise<unknown> }> => {
    if (!bucket || typeof bucket !== "object") return [];
    if (Array.isArray(bucket)) return bucket as Array<{ id?: string; key?: string; delete?: () => Promise<unknown> }>;
    const rec = bucket as { contents?: unknown[]; values?: () => Iterable<unknown> };
    if (Array.isArray(rec.contents)) {
      return rec.contents as Array<{ id?: string; key?: string; delete?: () => Promise<unknown> }>;
    }
    if (typeof rec.values === "function") {
      return Array.from(rec.values()) as Array<{ id?: string; key?: string; delete?: () => Promise<unknown> }>;
    }
    return [];
  };

  for (const scopeName of ["world", "user"] as const) {
    const bucket = storage?.get?.(scopeName);
    if (!bucket) continue;
    const docs = collectSettingsFromBucket(bucket);
    for (const doc of docs) {
      if (doc?.key !== "pf1-next.gmAttackSnapshots" && doc?.key !== "pf1.gmAttackSnapshots") continue;
      if (typeof doc.delete === "function") {
        try {
          await doc.delete();
          clearedWorldSettings += 1;
        } catch {
          // Continue best-effort migration
        }
      } else if (typeof (bucket as { delete?: (k: string) => boolean }).delete === "function") {
        const deleted = (bucket as { delete: (k: string) => boolean }).delete(doc.id ?? doc.key);
        if (deleted) clearedWorldSettings += 1;
      }
    }
    // Also support plain Map<settingKey, value> test mocks on world storage
    if (docs.length === 0) {
      for (const legacyKey of ["pf1-next.gmAttackSnapshots", "pf1.gmAttackSnapshots"]) {
        if (
          typeof (bucket as { has?: (k: string) => boolean; delete?: (k: string) => boolean }).has === "function"
          && (bucket as { has: (k: string) => boolean }).has(legacyKey)
        ) {
          if ((bucket as { delete?: (k: string) => boolean }).delete?.(legacyKey)) {
            clearedWorldSettings += 1;
          }
        }
      }
    }
  }

  return Object.freeze({ deletedCompanionMessages, clearedWorldSettings });
}

function restoreBannerWithTargetName(
  banner: TacticalBannerPayload | null,
  gmName: string,
): TacticalBannerPayload | null {
  if (!banner || !gmName) return banner;
  if (typeof banner.template === "string" && banner.template.includes("{target}")) {
    return {
      severity: banner.severity,
      message: banner.template.replace("{target}", () => gmName),
    };
  }
  return banner;
}

function resolveReplaySnapshotFromMessage(
  pf1Flags: Record<string, unknown>,
  runtime: FoundryRuntimeAdapter,
  authoritative: boolean,
  source: "create-hook" | "render-replay",
  forceGmPrivacyMode = false,
): { readonly status: "resolved"; readonly snapshot: CachedGmCardSnapshot } | { readonly status: "target-missing" } | { readonly status: "none" } {
  const replay = pf1Flags.gmReplay as {
    actionInput?: Omit<ActionAttackInput, "target" | "rng" | "recordedAttacks">;
    targetOverrides?: TargetProfileOverrides;
    recordedAttacks?: readonly RecordedAttackDice[];
    recordedDice?: readonly number[];
    hadTarget?: boolean;
  } | undefined;
  if (!replay || typeof replay !== "object" || !replay.actionInput) {
    return { status: "none" };
  }

  const targetTokenId = typeof pf1Flags.targetTokenId === "string" ? pf1Flags.targetTokenId : null;
  const targetTokenUuid = typeof pf1Flags.targetTokenUuid === "string" ? pf1Flags.targetTokenUuid : null;
  const bannerTargetTokenId = typeof pf1Flags.bannerTargetTokenId === "string" ? pf1Flags.bannerTargetTokenId : null;
  const bannerTargetTokenUuid = typeof pf1Flags.bannerTargetTokenUuid === "string" ? pf1Flags.bannerTargetTokenUuid : null;
  const tacticalBanner = (pf1Flags.tacticalBanner ?? null) as TacticalBannerPayload | null;
  let hydratedTags = Array.isArray(pf1Flags.tacticalTags) ? [...(pf1Flags.tacticalTags as string[])] : [];
  let hydratedBanner = tacticalBanner;

  const hadTarget = Boolean(replay.hadTarget ?? targetTokenUuid ?? targetTokenId);
  const found = hadTarget ? resolveTokenByRef(targetTokenId, targetTokenUuid, runtime) : null;
  if (hadTarget && !found?.token) {
    return { status: "target-missing" };
  }
  const liveTarget = found?.token
    ? buildTargetCombatProfileFromToken(found.token, replay.targetOverrides ?? {})
    : null;
  const recordedAttacks = Array.isArray(replay.recordedAttacks) && replay.recordedAttacks.length > 0
    ? replay.recordedAttacks
    : undefined;
  const recorded = !recordedAttacks && Array.isArray(replay.recordedDice) ? replay.recordedDice : [];
  // Always supply a deterministic fallback RNG so unrecorded dice (e.g. a miss that flips to hit
  // on late view replay) NEVER fall back to Math.random() across GM clients!
  const deterministicReplayRng = createSequenceRng(recorded, (sides) => Math.max(1, Math.ceil(sides / 2)));
  const resolution = resolveAction({
    ...replay.actionInput,
    target: liveTarget,
    gmPrivacyMode: Boolean(pf1Flags.gmPrivacyMode) || forceGmPrivacyMode,
    ...(recordedAttacks ? { recordedAttacks } : {}),
    rng: deterministicReplayRng,
  });

  // Reconstruct GM-only cover & concealment tags strictly on the GM client
  const coverMap: Record<string, string> = {
    partial: "Target Partial (+2 AC)",
    cover: "Target Cover (+4 AC)",
    improved: "Target Improved (+8 AC)",
  };
  const coverKey = replay.targetOverrides?.cover;
  if (coverKey && coverMap[coverKey] && !hydratedTags.includes(coverMap[coverKey]!)) {
    hydratedTags = [...hydratedTags, coverMap[coverKey]!];
  }
  if (liveTarget?.concealmentPercent && liveTarget.concealmentPercent > 0) {
    const concTag = `Concealment ${liveTarget.concealmentPercent}%`;
    if (!hydratedTags.includes(concTag)) hydratedTags = [...hydratedTags, concTag];
  }

  if (liveTarget?.name) {
    hydratedTags = hydratedTags.map((t) => (t === "Auto-Target: Target" ? `Auto-Target: ${liveTarget.name}` : t));
    hydratedBanner = restoreBannerWithTargetName(hydratedBanner, liveTarget.name);
  } else if (hydratedBanner?.template && (bannerTargetTokenId || bannerTargetTokenUuid)) {
    const bannerFound = resolveTokenByRef(bannerTargetTokenId, bannerTargetTokenUuid, runtime);
    const gmBannerName =
      (bannerFound?.token as { name?: string } | undefined)?.name
      ?? (bannerFound?.actor as { name?: string } | undefined)?.name;
    if (typeof gmBannerName === "string" && gmBannerName.length > 0) {
      hydratedTags = hydratedTags.map((t) => (t === "Auto-Target: Target" ? `Auto-Target: ${gmBannerName}` : t));
      hydratedBanner = restoreBannerWithTargetName(hydratedBanner, gmBannerName);
    }
  }

  return {
    status: "resolved",
    snapshot: {
      resolution,
      tacticalTags: [...hydratedTags],
      ...(hydratedBanner ? { tacticalBanner: hydratedBanner } : {}),
      authoritative,
      source,
    },
  };
}

async function stampAuthoringGmSessionIdOnMessage(
  msg: MessageLikeRecord | null,
  sessionId: string,
): Promise<void> {
  if (!msg) return;
  const pf1Flags = msg.flags?.["pf1-next"];
  if (pf1Flags?.authoringGmSessionId === sessionId) return;
  if (typeof msg.update === "function") {
    try {
      await msg.update({ "flags.pf1-next.authoringGmSessionId": sessionId });
    } catch {
      // Non-fatal in mock fixtures
    }
  } else if (typeof msg.setFlag === "function") {
    try {
      await msg.setFlag("pf1-next", "authoringGmSessionId", sessionId);
    } catch {
      // Non-fatal in mock fixtures
    }
  }
  if (pf1Flags && typeof pf1Flags === "object" && !pf1Flags.authoringGmSessionId) {
    pf1Flags.authoringGmSessionId = sessionId;
  }
}

/**
 * Capture and persist an authoritative attack-time GM snapshot immediately when a player
 * client creates a `strike-attack` ChatMessage, stamping `authoringGmSessionId` unconditionally
 * (zero-bit-leak provenance) and storing secret target defenses in GM's `scope: "client"` store.
 */
export async function captureGmAttackSnapshotOnCreate(
  message: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!isActiveGmRuntime(runtime)) return false;

  const msg = message as MessageLikeRecord | null;
  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!messageId || DELETED_PARENT_IDS.has(messageId) || !pf1Flags || pf1Flags.type !== "strike-attack") {
    return false;
  }
  // Live GM-authored rolls capture their exact in-execution snapshot via `cacheGmAttackSnapshot` immediately
  // after `ChatMessage.create` resolves; skip redundant hook replay so the two paths never race!
  const authorId = typeof msg?.author === "string" ? msg.author : (msg?.author?.id ?? msg?.user ?? null);
  if (authorId && runtime.game?.user?.id && authorId === runtime.game.user.id) {
    return false;
  }

  // Authoritatively verify whether the message author is a GM (never trust client-supplied `msg.author.isGM`).
  let authorIsGm = false;
  if (authorId) {
    const usersGet = runtime.game?.users?.get;
    if (typeof usersGet === "function") {
      const lookedUp = usersGet.call(runtime.game?.users, authorId) as { isGM?: boolean } | null | undefined;
      authorIsGm = lookedUp?.isGM === true;
    } else if (runtime.game?.user?.id && authorId === runtime.game.user.id && runtime.game.user.isGM === true) {
      authorIsGm = true;
    }
  }
  const forcePrivateCapture = !authorIsGm && isWorldGmPrivacyEnabled(runtime);

  const exec = await withExclusiveGmWriter(runtime, async () => {
    const key = buildPrivateSnapshotKey(messageId, runtime);
    const sessionId = getLocalGmSessionId(runtime);

    // Non-private card with public resolution: cache locally and stamp session provenance unconditionally.
    // SECURITY: When world GM privacy is active and the author is NOT a GM, NEVER trust forged
    // `pf1Flags.gmPrivacyMode: false` or inline `pf1Flags.resolution` — fall through to replay capture.
    if (!forcePrivateCapture && pf1Flags.resolution && typeof pf1Flags.resolution === "object") {
      if (pf1Flags.gmPrivacyMode) return false;
      const snap: CachedGmCardSnapshot = {
        resolution: pf1Flags.resolution as FullAttackResolutionResult,
        tacticalTags: Array.isArray(pf1Flags.tacticalTags) ? [...(pf1Flags.tacticalTags as string[])] : [],
        ...(pf1Flags.tacticalBanner && typeof pf1Flags.tacticalBanner === "object"
          ? { tacticalBanner: pf1Flags.tacticalBanner as TacticalBannerPayload }
          : {}),
        authoritative: true,
        source: "create-hook",
      };
      GM_SNAPSHOT_CACHE.set(key, snap);
      await persistPrivateGmSnapshot(messageId, snap, runtime);
      await stampAuthoringGmSessionIdOnMessage(msg, sessionId);
      return true;
    }

    if (!pf1Flags.gmPrivacyMode && !forcePrivateCapture) return false;

    const existing = findPersistedGmSnapshot(messageId, runtime);
    if (existing?.authoritative === true) {
      if (!GM_SNAPSHOT_PERSIST_INFLIGHT.has(key)) {
        await persistPrivateGmSnapshot(messageId, existing, runtime);
      }
      await stampAuthoringGmSessionIdOnMessage(msg, sessionId);
      return true;
    }

    const outcome = resolveReplaySnapshotFromMessage(pf1Flags, runtime, true, "create-hook", forcePrivateCapture);
    if (outcome.status !== "resolved" || DELETED_PARENT_IDS.has(messageId)) {
      return false;
    }
    GM_SNAPSHOT_CACHE.set(key, outcome.snapshot);
    await persistPrivateGmSnapshot(messageId, outcome.snapshot, runtime);
    await stampAuthoringGmSessionIdOnMessage(msg, sessionId);
    return true;
  });

  return exec.executed ? exec.result : false;
}

/**
 * Re-render a PF1e-Next strike chat card dynamically for GM clients without ever storing
 * secret NPC defense numbers in public ChatMessage flags:
 * - Players keep the already-redacted persisted HTML (zero redundant DOM swap).
 * - GMs hydrate from frozen GM-only `scope: "client"` snapshots before falling back to deterministic replay.
 */
export async function hydrateAttackCardForViewer(
  message: unknown,
  htmlRoot: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  const msg = message as {
    id?: string;
    author?: { id?: string } | string | null;
    user?: string | null;
    flags?: Record<string, Record<string, unknown> | undefined>;
  } | null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!pf1Flags || pf1Flags.type !== "strike-attack") {
    return false;
  }

  const isGM = Boolean(runtime.game?.user?.isGM);
  // Persisted card HTML is already player-safe/redacted (including token displayName privacy); skip DOM swap for players!
  if (!isGM) {
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return false;
  }

  const renderTemplate =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTemplate !== "function") return false;

  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  const authorId = typeof msg?.author === "string" ? msg.author : (msg?.author?.id ?? msg?.user ?? null);
  let authorIsGm = false;
  if (authorId) {
    const usersGet = runtime.game?.users?.get;
    if (typeof usersGet === "function") {
      const lookedUp = usersGet.call(runtime.game?.users, authorId) as { isGM?: boolean } | null | undefined;
      authorIsGm = lookedUp?.isGM === true;
    } else if (runtime.game?.user?.id && authorId === runtime.game.user.id && runtime.game.user.isGM === true) {
      authorIsGm = true;
    }
  } else if (
    !msg?.author
    && !msg?.user
    && typeof runtime.game?.users?.get !== "function"
  ) {
    // Minimal synthetic unit fixture without author or game.users directory
    authorIsGm = true;
  }
  const refuseInlineResolution = !authorIsGm && isWorldGmPrivacyEnabled(runtime);

  const targetTokenId = typeof pf1Flags.targetTokenId === "string" ? pf1Flags.targetTokenId : null;
  const targetTokenUuid = typeof pf1Flags.targetTokenUuid === "string" ? pf1Flags.targetTokenUuid : null;
  const bannerTargetTokenId = typeof pf1Flags.bannerTargetTokenId === "string" ? pf1Flags.bannerTargetTokenId : null;
  const bannerTargetTokenUuid = typeof pf1Flags.bannerTargetTokenUuid === "string" ? pf1Flags.bannerTargetTokenUuid : null;
  const tacticalBanner = (pf1Flags.tacticalBanner ?? null) as TacticalBannerPayload | null;
  const baseTags = Array.isArray(pf1Flags.tacticalTags) ? [...(pf1Flags.tacticalTags as string[])] : [];

  const resolveBannerOnlyGmName = (): string | null => {
    if (!bannerTargetTokenId && !bannerTargetTokenUuid) return null;
    const found = resolveTokenByRef(bannerTargetTokenId, bannerTargetTokenUuid, runtime);
    const gmName =
      (found?.token as { name?: string } | undefined)?.name
      ?? (found?.actor as { name?: string } | undefined)?.name;
    return typeof gmName === "string" && gmName.length > 0 ? gmName : null;
  };

  let resolution: FullAttackResolutionResult | null = null;
  let hydratedTags = baseTags;
  let hydratedBanner = tacticalBanner;

  // SECURITY (#56.W16.3): ALWAYS resolve the GM's authoritative persisted snapshot FIRST before
  // ever consulting inline `pf1Flags.resolution`, and REFUSE inline `pf1Flags.resolution` whenever
  // `!authorIsGm && isWorldGmPrivacyEnabled(runtime)` so forged player payloads can NEVER override GM!
  const frozen = findPersistedGmSnapshot(messageId, runtime);
  if (frozen) {
    resolution = frozen.resolution;
    hydratedTags = [...frozen.tacticalTags];
    if (frozen.tacticalBanner) {
      hydratedBanner = frozen.tacticalBanner;
    }
    if (messageId) {
      const key = buildPrivateSnapshotKey(messageId, runtime);
      if (hasPrivateClientSnapshotStore(runtime) && !GM_SNAPSHOT_PERSIST_INFLIGHT.has(key)) {
        const stored = readPrivateClientSnapshotMap(runtime)[key];
        if (!stored) {
          void persistPrivateGmSnapshot(messageId, frozen, runtime).catch(() => undefined);
        }
      }
    }
  } else if (!refuseInlineResolution && pf1Flags.resolution && typeof pf1Flags.resolution === "object") {
    resolution = pf1Flags.resolution as FullAttackResolutionResult;
    // Restore full GM-visible target name, tag, & structured banner template on GM clients
    if (isGM && (targetTokenId || targetTokenUuid)) {
      const found = resolveTokenByRef(targetTokenId, targetTokenUuid, runtime);
      const gmTokName =
        (found?.token as { name?: string } | undefined)?.name
        ?? (found?.actor as { name?: string } | undefined)?.name;
      if (typeof gmTokName === "string" && gmTokName.length > 0 && resolution.targetName !== gmTokName) {
        resolution = { ...resolution, targetName: gmTokName };
        hydratedTags = hydratedTags.map((t) => (t === "Auto-Target: Target" ? `Auto-Target: ${gmTokName}` : t));
        hydratedBanner = restoreBannerWithTargetName(hydratedBanner, gmTokName);
      }
    } else if (isGM && hydratedBanner?.template) {
      const gmBannerName = resolveBannerOnlyGmName();
      if (gmBannerName) {
        hydratedTags = hydratedTags.map((t) => (t === "Auto-Target: Target" ? `Auto-Target: ${gmBannerName}` : t));
        hydratedBanner = restoreBannerWithTargetName(hydratedBanner, gmBannerName);
      }
    }
  } else if (pf1Flags.gmReplay && typeof pf1Flags.gmReplay === "object") {
    const outcome = resolveReplaySnapshotFromMessage(pf1Flags, runtime, false, "render-replay", refuseInlineResolution);
    if (outcome.status === "target-missing") {
      // Explicit target was removed before any GM captured an attack-time snapshot:
      // preserve the persisted card intact and annotate that original target defenses are unavailable.
      const container = htmlRoot as {
        querySelector?: (sel: string) => {
          dataset?: Record<string, string | undefined>;
          querySelector?: (sel: string) => unknown;
          insertAdjacentHTML?: (pos: string, html: string) => void;
        } | null;
      } | null;
      const cardEl = container?.querySelector?.(".pf1-next-card");
      if (cardEl) {
        if (cardEl.dataset) cardEl.dataset.gmSnapshotUnavailable = "true";
        if (typeof cardEl.insertAdjacentHTML === "function" && !cardEl.querySelector?.("[data-gm-snapshot-unavailable]")) {
          const i18n = (runtime.game as { i18n?: { has?: (k: string) => boolean; localize?: (k: string) => string } } | undefined)?.i18n;
          const unavailableMsg = i18n?.has?.("PF1.Next.Chat.GmSnapshotUnavailable")
            ? i18n.localize!("PF1.Next.Chat.GmSnapshotUnavailable")
            : "Original attack-time target state unavailable (target removed before GM capture).";
          cardEl.insertAdjacentHTML(
            "beforeend",
            `<div class="pf1-next-card__tactical is-warning" data-gm-snapshot-unavailable="true"><div class="pf1-next-card__tactical-warn">${unavailableMsg}</div></div>`,
          );
        }
      }
      pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
      return false;
    }
    if (outcome.status === "resolved") {
      resolution = outcome.snapshot.resolution;
      hydratedTags = [...outcome.snapshot.tacticalTags];
      if (!hydratedTags.includes("Defenses captured at GM view time")) {
        hydratedTags.push("Defenses captured at GM view time");
      }
      if (outcome.snapshot.tacticalBanner) {
        hydratedBanner = outcome.snapshot.tacticalBanner;
      }
      // Display non-authoritative render replay visually ONLY — NEVER persist or cache it as an authoritative snapshot!
    }
  }

  if (!resolution) {
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return false;
  }

  const cardContext = buildAttackChatCardContext(resolution, {
    isGM: true,
    targetOwnedByViewer: true,
    targetTokenUuid,
    tacticalBanner: hydratedBanner,
    tacticalTags: hydratedTags,
  });

  const hydrationGen = nextHydrationGeneration(messageId);
  const renderedHtml = await renderTemplate(ATTACK_NEXT_CARD_TEMPLATE, cardContext as unknown as Record<string, unknown>);
  if (!isHydrationGenerationCurrent(messageId, hydrationGen)) {
    return false;
  }
  const container = htmlRoot as {
    querySelector?: (sel: string) => { outerHTML: string } | null;
  } | null;
  const existingCard = container?.querySelector?.(".pf1-next-card");
  if (existingCard) {
    existingCard.outerHTML = renderedHtml;
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return true;
  }
  return false;
}


/**
 * Freeze an authoritative spell-cast `SpellCastResolution` strictly inside GM's private
 * `scope: "client"` (`window.localStorage`) store (`pf1.gmAttackSnapshots`) keyed by
 * `${worldId}:${messageId}` so zero NPC saves, SR, Evasion, Immunity, or hidden tokens
 * ever replicate over the wire.
 */
export function cacheGmSpellSnapshot(
  parentMessageId: string | null,
  resolution: SpellCastResolution,
  runtime?: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId || DELETED_PARENT_IDS.has(parentMessageId)) return Promise.resolve();
  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  GM_SPELL_SNAPSHOT_CACHE.set(key, resolution);
  if (runtime && hasPrivateClientSnapshotStore(runtime)) {
    return enqueuePrivateSnapshotMutation(
      runtime,
      (current) => {
        if (DELETED_PARENT_IDS.has(parentMessageId)) return null;
        const existing = current[key];
        current[key] = {
          ...existing,
          kind: "spell-cast",
          authoritative: true,
          resolution,
          savedAt: Date.now(),
        };
        return current;
      },
      key,
    );
  }
  return Promise.resolve();
}

export function readPrivateAppliedButtons(
  messageId: string | null,
  runtime?: FoundryRuntimeAdapter,
): Record<string, boolean> {
  if (!messageId) return {};
  const key = buildPrivateSnapshotKey(messageId, runtime);
  const mem = GM_PRIVATE_APPLIED_BUTTONS.get(key) ?? (key !== messageId ? GM_PRIVATE_APPLIED_BUTTONS.get(messageId) : undefined);
  if (mem) return mem;
  if (runtime && runtime.game?.user?.isGM && hasPrivateClientSnapshotStore(runtime)) {
    const rec = readPrivateClientSnapshotMap(runtime)[key];
    if (rec?.appliedButtons && typeof rec.appliedButtons === "object") {
      const map = { ...(rec.appliedButtons as Record<string, boolean>) };
      GM_PRIVATE_APPLIED_BUTTONS.set(key, map);
      return map;
    }
  }
  return {};
}

export async function recordPrivateAppliedButtons(
  messageId: string | null,
  keys: Record<string, boolean>,
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!messageId || Object.keys(keys).length === 0) return;
  const storageKey = buildPrivateSnapshotKey(messageId, runtime);
  const merged = { ...readPrivateAppliedButtons(messageId, runtime), ...keys };
  GM_PRIVATE_APPLIED_BUTTONS.set(storageKey, merged);
  if (runtime.game?.user?.isGM && hasPrivateClientSnapshotStore(runtime)) {
    await enqueuePrivateSnapshotMutation(
      runtime,
      (current) => {
        const prev = current[storageKey] ?? {};
        const prevMap = (prev.appliedButtons && typeof prev.appliedButtons === "object")
          ? (prev.appliedButtons as Record<string, boolean>)
          : {};
        current[storageKey] = {
          ...prev,
          appliedButtons: { ...prevMap, ...keys },
          savedAt: Date.now(),
        };
        return current;
      },
      storageKey,
    );
  }
}

export async function removePrivateAppliedButtons(
  messageId: string | null,
  keysToRemove: readonly string[],
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!messageId || keysToRemove.length === 0) return;
  const storageKey = buildPrivateSnapshotKey(messageId, runtime);
  const existing = { ...readPrivateAppliedButtons(messageId, runtime) };
  let changed = false;
  for (const k of keysToRemove) {
    if (k in existing) {
      delete existing[k];
      changed = true;
    }
  }
  if (changed) {
    GM_PRIVATE_APPLIED_BUTTONS.set(storageKey, existing);
  }
  if (runtime.game?.user?.isGM && hasPrivateClientSnapshotStore(runtime)) {
    await enqueuePrivateSnapshotMutation(
      runtime,
      (current) => {
        const prev = current[storageKey];
        if (!prev?.appliedButtons || typeof prev.appliedButtons !== "object") return current;
        const nextMap = { ...(prev.appliedButtons as Record<string, boolean>) };
        let mutated = false;
        for (const k of keysToRemove) {
          if (k in nextMap) {
            delete nextMap[k];
            mutated = true;
          }
        }
        if (!mutated) return current;
        current[storageKey] = {
          ...prev,
          appliedButtons: nextMap,
          savedAt: Date.now(),
        };
        return current;
      },
      storageKey,
    );
  }
}

export function readHiddenOpReceipts(
  messageId: string | null,
  runtime?: FoundryRuntimeAdapter,
): Record<string, HiddenOpReceiptRecord> {
  if (!messageId || !runtime?.game?.user?.isGM || !hasPrivateClientSnapshotStore(runtime)) return {};
  const key = buildPrivateSnapshotKey(messageId, runtime);
  const rec = readPrivateClientSnapshotMap(runtime)[key];
  if (rec?.hiddenReceipts && typeof rec.hiddenReceipts === "object") {
    return { ...(rec.hiddenReceipts as Record<string, HiddenOpReceiptRecord>) };
  }
  return {};
}

export function checkHiddenOpReceiptEligibility(
  messageId: string | null,
  opId: string,
  cardTimestamp: number,
  runtime?: FoundryRuntimeAdapter,
): { readonly allowed: boolean; readonly reason: "ok" | "duplicate-op" | "pending-reconciliation" | "pruned-before-window" } {
  if (!messageId || !runtime?.game?.user?.isGM || !hasPrivateClientSnapshotStore(runtime)) {
    return { allowed: true, reason: "ok" };
  }
  const key = buildPrivateSnapshotKey(messageId, runtime);
  const rec = readPrivateClientSnapshotMap(runtime)[key];
  const receipts = (rec?.hiddenReceipts && typeof rec.hiddenReceipts === "object")
    ? (rec.hiddenReceipts as Record<string, HiddenOpReceiptRecord>)
    : {};
  const familyRoot = opId.split("|reapply:")[0]!;
  for (const [keyOp, recOp] of Object.entries(receipts)) {
    if (recOp?.state === "pending" && (keyOp === familyRoot || keyOp.startsWith(`${familyRoot}|reapply:`))) {
      return { allowed: false, reason: "pending-reconciliation" };
    }
  }
  const existing = receipts[opId];
  if (existing) {
    return existing.state === "pending"
      ? { allowed: false, reason: "pending-reconciliation" }
      : { allowed: false, reason: "duplicate-op" };
  }
  const prunedBefore = typeof rec?.hiddenReceiptsPrunedBefore === "number" && Number.isFinite(rec.hiddenReceiptsPrunedBefore)
    ? rec.hiddenReceiptsPrunedBefore
    : 0;
  if (prunedBefore > 0 && cardTimestamp > 0 && cardTimestamp <= prunedBefore) {
    return { allowed: false, reason: "pruned-before-window" };
  }
  return { allowed: true, reason: "ok" };
}

export async function recordHiddenOpReceipt(
  messageId: string,
  opId: string,
  receipt: HiddenOpReceiptRecord,
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!messageId || !opId || !runtime.game?.user?.isGM || !hasPrivateClientSnapshotStore(runtime)) return;
  const key = buildPrivateSnapshotKey(messageId, runtime);
  await enqueuePrivateSnapshotMutation(
    runtime,
    (current) => {
      const prev = current[key] ?? {};
      const prevReceipts = (prev.hiddenReceipts && typeof prev.hiddenReceipts === "object")
        ? { ...(prev.hiddenReceipts as Record<string, HiddenOpReceiptRecord>) }
        : {};
      prevReceipts[opId] = receipt;

      let prunedBefore = typeof prev.hiddenReceiptsPrunedBefore === "number" && Number.isFinite(prev.hiddenReceiptsPrunedBefore)
        ? prev.hiddenReceiptsPrunedBefore
        : 0;

      // Prune ONLY committed receipts when count > MAX_APPLIED_OPS; NEVER evict `"pending"` receipts!
      const committedEntries = Object.entries(prevReceipts)
        .filter(([, r]) => r?.state === "committed")
        .sort((a, b) => (a[1].cardTimestamp ?? 0) - (b[1].cardTimestamp ?? 0) || a[0].localeCompare(b[0]));
      if (committedEntries.length > MAX_APPLIED_OPS) {
        const excess = committedEntries.length - MAX_APPLIED_OPS;
        for (let i = 0; i < excess; i += 1) {
          const [victimKey, victimRec] = committedEntries[i]!;
          prunedBefore = Math.max(prunedBefore, Number(victimRec.cardTimestamp ?? 0) || 0);
          delete prevReceipts[victimKey];
        }
      }

      current[key] = {
        ...prev,
        hiddenReceipts: prevReceipts,
        ...(prunedBefore > 0 ? { hiddenReceiptsPrunedBefore: prunedBefore } : {}),
        savedAt: Date.now(),
      };
      return current;
    },
    key,
  );
}

/**
 * Explicit GM reconciliation helper for a stranded `"pending"` hidden-target receipt
 * (Master Spec v2.5 L8):
 * - `"confirm-committed"`: marks the receipt `"committed"` when the GM confirms the mutation landed.
 * - `"authorize-retry"`: clears the `"pending"` receipt when the GM confirms no mutation occurred.
 */
export async function reconcileHiddenOpReceipt(
  messageId: string,
  opId: string,
  decision: "confirm-committed" | "authorize-retry",
  runtime: FoundryRuntimeAdapter,
): Promise<{ readonly reconciled: boolean; readonly state: "committed" | "cleared" | "missing" }> {
  if (!messageId || !opId || !runtime.game?.user?.isGM || !hasPrivateClientSnapshotStore(runtime)) {
    return { reconciled: false, state: "missing" };
  }
  const key = buildPrivateSnapshotKey(messageId, runtime);
  let outcome: { reconciled: boolean; state: "committed" | "cleared" | "missing" } = { reconciled: false, state: "missing" };
  await enqueuePrivateSnapshotMutation(
    runtime,
    (current) => {
      const prev = current[key];
      if (!prev || !prev.hiddenReceipts || typeof prev.hiddenReceipts !== "object") return null;
      const receipts = { ...(prev.hiddenReceipts as Record<string, HiddenOpReceiptRecord>) };
      const existing = receipts[opId];
      if (!existing) return null;
      if (decision === "confirm-committed") {
        receipts[opId] = { ...existing, state: "committed" };
        outcome = { reconciled: true, state: "committed" };
      } else {
        delete receipts[opId];
        outcome = { reconciled: true, state: "cleared" };
      }
      current[key] = {
        ...prev,
        hiddenReceipts: receipts,
        savedAt: Date.now(),
      };
      return current;
    },
    key,
  );
  return outcome;
}

export function findPersistedGmSpellSnapshot(
  parentMessageId: string | null,
  runtime: FoundryRuntimeAdapter,
): SpellCastResolution | null {
  if (!parentMessageId) return null;
  const key = buildPrivateSnapshotKey(parentMessageId, runtime);
  const cached = GM_SPELL_SNAPSHOT_CACHE.get(key) ?? (key !== parentMessageId ? GM_SPELL_SNAPSHOT_CACHE.get(parentMessageId) : undefined);
  if (cached) return cached;

  if (hasPrivateClientSnapshotStore(runtime)) {
    const privateMap = readPrivateClientSnapshotMap(runtime);
    const rec = privateMap[key];
    if (rec && rec.kind === "spell-cast" && rec.resolution && typeof rec.resolution === "object") {
      const res = rec.resolution as SpellCastResolution;
      GM_SPELL_SNAPSHOT_CACHE.set(key, res);
      return res;
    }
  }
  return null;
}


export async function removeHiddenOpReceipts(
  messageId: string,
  opIds: readonly string[],
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!messageId || opIds.length === 0 || !runtime.game?.user?.isGM || !hasPrivateClientSnapshotStore(runtime)) return;
  const key = buildPrivateSnapshotKey(messageId, runtime);
  await enqueuePrivateSnapshotMutation(
    runtime,
    (current) => {
      const prev = current[key];
      if (!prev || !prev.hiddenReceipts || typeof prev.hiddenReceipts !== "object") return current;
      const nextReceipts = { ...(prev.hiddenReceipts as Record<string, HiddenOpReceiptRecord>) };
      let changed = false;
      for (const opId of opIds) {
        if (opId in nextReceipts) {
          delete nextReceipts[opId];
          changed = true;
        }
      }
      if (!changed) return current;
      return {
        ...current,
        [key]: { ...prev, hiddenReceipts: nextReceipts },
      };
    },
  );
}


export function buildChatButtonKey(dataset: Record<string, string | undefined>): string {
  const action = dataset.action ?? "";
  const slot = dataset.clustered === "true" ? "clustered" : (dataset.attackIndex ?? "");
  const ratio = dataset.ratio ?? "1";
  const rawMode = (dataset.applyMode ?? "").trim().toLowerCase();
  const modeSegment = rawMode === "heal" || rawMode === "nonlethal" ? `:${rawMode}` : "";
  const cond = dataset.conditionId ?? dataset.condition ?? "";
  const target = dataset.targetUuid || dataset.targetId || "";
  return encodeFoundryFlagKey(`${action}:${slot}:${ratio}${modeSegment}:${cond}:${target}`);
}

export function markChatButtonApplied(btn: {
  dataset?: Record<string, string | undefined>;
  textContent?: string | null;
  classList?: { add?: (cls: string) => void };
  querySelector?: (sel: string) => { textContent?: string | null } | null;
}): void {
  if (btn.dataset) btn.dataset.pf1Applied = "true";
  btn.classList?.add?.("is-applied");
  const hasIcon = Boolean(btn.querySelector?.("i, svg"));
  const labelTarget = hasIcon ? btn.querySelector?.("span") : btn;
  if (labelTarget && typeof labelTarget.textContent === "string") {
    const trimmed = labelTarget.textContent.trim();
    if (!trimmed.endsWith("✓")) {
      if (btn.dataset && !btn.dataset.pf1OriginalLabel) {
        btn.dataset.pf1OriginalLabel = trimmed;
      }
      labelTarget.textContent = trimmed === "½" ? "½ ✓" : (trimmed === "Apply" ? "Applied ✓" : `${trimmed} ✓`);
    }
  }
}

export function unmarkChatButtonApplied(btn: {
  dataset?: Record<string, string | undefined>;
  textContent?: string | null;
  classList?: { remove?: (cls: string) => void };
  querySelector?: (sel: string) => { textContent?: string | null } | null;
}): void {
  if (btn.dataset) delete btn.dataset.pf1Applied;
  btn.classList?.remove?.("is-applied");
  const hasIcon = Boolean(btn.querySelector?.("i, svg"));
  const labelTarget = hasIcon ? btn.querySelector?.("span") : btn;
  if (labelTarget && typeof labelTarget.textContent === "string") {
    if (btn.dataset?.pf1OriginalLabel) {
      labelTarget.textContent = btn.dataset.pf1OriginalLabel;
      delete btn.dataset.pf1OriginalLabel;
    } else {
      const trimmed = labelTarget.textContent.trim();
      if (trimmed === "Applied ✓") labelTarget.textContent = "Apply";
      else if (trimmed.endsWith(" ✓")) labelTarget.textContent = trimmed.slice(0, -2);
    }
  }
}

export function restoreAppliedChatButtons(
  htmlRoot: unknown,
  message: unknown,
  runtime?: FoundryRuntimeAdapter,
): void {
  const container = htmlRoot as {
    querySelectorAll?: (sel: string) => Iterable<{
      dataset?: Record<string, string | undefined>;
      textContent?: string | null;
      classList?: { add?: (cls: string) => void };
      querySelector?: (sel: string) => { textContent?: string | null } | null;
    }>;
  } | null;
  if (!container || typeof container.querySelectorAll !== "function") return;
  const msgRec = message as { id?: string; flags?: Record<string, Record<string, unknown> | undefined> } | null;
  const publicMap = (msgRec?.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>;
  const privateMap = runtime?.game?.user?.isGM && typeof msgRec?.id === "string"
    ? readPrivateAppliedButtons(msgRec.id, runtime)
    : {};
  if (Object.keys(publicMap).length === 0 && Object.keys(privateMap).length === 0) return;
  for (const btn of container.querySelectorAll("[data-action]")) {
    if (!btn.dataset) continue;
    const key = buildChatButtonKey(btn.dataset);
    if (publicMap[key] || privateMap[key]) {
      markChatButtonApplied(btn);
    }
  }
}

function escapeReconcileAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function summarizePendingHiddenOp(opId: string): string {
  const base = opId.split("|reapply:")[0] ?? opId;
  const parts = base.split("|");
  const semantic = parts[1] ?? "action";
  const effect = parts[4] ? ` (${parts[4]})` : "";
  const isReapply = opId.includes("|reapply:");
  const kindLabel = semantic === "apply-condition" ? "Condition" : semantic === "apply-damage" ? "Damage" : semantic;
  return `${kindLabel}${effect}${isReapply ? " reapplication" : ""}`;
}

/**
 * Renders (or removes) a compact GM-only reconciliation strip inside a chat card when
 * stranded `"pending"` hidden-target receipts exist in the GM private client store.
 * Strict zero-idle-clutter: adds zero DOM nodes when no pending receipts exist or on non-GM clients.
 */
export function renderPendingHiddenReconciliationStrip(
  htmlRoot: unknown,
  message: unknown,
  runtime?: FoundryRuntimeAdapter,
): number {
  const container = htmlRoot as {
    querySelector?: (sel: string) => { remove?: () => void; appendChild?: (child: unknown) => void } | null;
    appendChild?: (child: unknown) => void;
  } | null;
  if (!container || typeof container.querySelector !== "function") return 0;

  const existingStrip = container.querySelector(".pf1-next-pending-reconcile");
  const msgRec = message as { id?: string } | null;
  const msgId = typeof msgRec?.id === "string" && msgRec.id.length > 0 ? msgRec.id : null;
  if (!runtime?.game?.user?.isGM || !msgId) {
    existingStrip?.remove?.();
    return 0;
  }

  const receipts = readHiddenOpReceipts(msgId, runtime);
  const pendingEntries = Object.entries(receipts).filter(([, rec]) => rec?.state === "pending");
  if (pendingEntries.length === 0) {
    existingStrip?.remove?.();
    return 0;
  }

  const doc = (globalThis as {
    document?: {
      createElement?: (tag: string) => {
        className: string;
        innerHTML: string;
        setAttribute?: (k: string, v: string) => void;
      };
    };
  }).document;
  if (!doc || typeof doc.createElement !== "function") return pendingEntries.length;

  existingStrip?.remove?.();
  const strip = doc.createElement("div");
  strip.className = "pf1-next-pending-reconcile";
  strip.setAttribute?.("role", "status");
  strip.setAttribute?.("data-gm-only", "true");
  const rowsHtml = pendingEntries
    .map(([opId]) => {
      const escapedOpId = escapeReconcileAttr(opId);
      const label = escapeReconcileAttr(summarizePendingHiddenOp(opId));
      return (
        `<div class="pf1-next-pending-reconcile__row">` +
        `<span class="pf1-next-pending-reconcile__label">Pending hidden ${label}</span>` +
        `<span class="pf1-next-pending-reconcile__actions">` +
        `<button type="button" class="pf1-next-card__btn pf1-next-pending-reconcile__btn" ` +
        `data-action="pf1-next-reconcile-hidden" data-decision="confirm-committed" data-op-id="${escapedOpId}">Confirm Committed</button>` +
        `<button type="button" class="pf1-next-card__btn pf1-next-pending-reconcile__btn" ` +
        `data-action="pf1-next-reconcile-hidden" data-decision="authorize-retry" data-op-id="${escapedOpId}">Authorize Retry</button>` +
        `</span></div>`
      );
    })
    .join("");
  strip.innerHTML = rowsHtml;

  const host = container.querySelector(".pf1-next-card, .pf1-next-spell-card") ?? container;
  host.appendChild?.(strip);
  return pendingEntries.length;
}


/**
 * Handles `deleteChatMessage` snapshot cleanup strictly inside Layer 1.
 */
export function handleDeletedChatMessageSnapshot(
  deletedMsg: unknown,
  runtime: FoundryRuntimeAdapter,
): void {
  const del = deletedMsg as { id?: string; flags?: Record<string, Record<string, unknown> | undefined> } | null;
  const delId = typeof del?.id === "string" ? del.id : null;
  if (!delId) return;

  const delFlags = del?.flags?.["pf1-next"];
  if (delFlags?.type === "gm-snapshot") {
    return;
  }

  // Reuse in-flight-aware discard so delayed writes cannot survive parent deletion
  void discardGmAttackSnapshot(delId, runtime);
}
