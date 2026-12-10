/**
 * PF1e-Next Public Privacy Serializer, Snapshot Store & Chat-Action Primitives (Layer 1).
 *
 * Extracted from `module/ux-next/foundry-bindings.ts` in Wave 2.5 (zero behavior change).
 * Strict DAG Layer 1: imports ONLY from Layer 0 (`actor-lock.ts`) and pure engine/combat/template
 * modules (NEVER `spell-card-controller.ts` or `foundry-bindings.ts`).
 */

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
  SpellCastContextMetadata,
  SpellCastResolution,
  SpellConditionSpec,
  SpellSaveResolutionMode,
  SpellSaveSpec,
} from "../combat-next/spell-resolver";
import {
  buildTargetCombatProfileFromToken,
  type TargetProfileOverrides,
} from "../combat-next/target-defense-adapter";
import type { DamagePart, SaveResolutionContext } from "../engine/resistance-dr";
import type { SaveKey } from "../engine/types";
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
    create?: (data: Record<string, unknown>) => Promise<unknown>;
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


export interface ChatActionPayload {
  readonly action: string;
  readonly targetId: string | null;
  readonly targetUuid: string | null;
  readonly attackIndex: number | null;
  readonly value: number | null;
  readonly ratio: number;
  readonly conditionId: string | null;
  readonly duration: string | null;
  readonly damageInstances?: readonly Record<string, unknown>[];
  readonly resolveDefenses?: boolean;
  readonly drPoolUpdates?: readonly Record<string, unknown>[];
  readonly preMitigatedParts?: readonly { readonly damageType: string; readonly finalAmount: number }[];
  readonly saveContext?: SaveResolutionContext;
  readonly isSpellOrSupernatural?: boolean;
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
}

export interface ChatActionOutcome {
  readonly applied: boolean;
  readonly count: number;
  readonly staleTarget?: boolean;
  readonly unauthorizedCount?: number;
  readonly refusedCount?: number;
  readonly mitigatedZeroCount?: number;
  readonly immuneOrSkippedCount?: number;
  readonly updatedCard?: boolean;
}

/**
 * Unified GM Privacy lookup reconciling `pf1.showNpcDcAndAc` and legacy `pf1.obscureSaveDCs`.
 */
export function isGmPrivacyEnforced(runtime: FoundryRuntimeAdapter): boolean {
  if (runtime.game?.user?.isGM) return false;
  const showSetting = runtime.game?.settings?.get?.("pf1", "showNpcDcAndAc");
  if (showSetting === "always") return false;
  if (showSetting === "gm-only") return true;
  const legacyObscure = runtime.game?.settings?.get?.("pf1", "obscureSaveDCs");
  if (typeof legacyObscure === "boolean") return legacyObscure;
  return true;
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

  return {
    action,
    targetId: dataset.targetId?.trim() || null,
    targetUuid: dataset.targetUuid?.trim() || null,
    attackIndex: parsedIdx !== null && Number.isInteger(parsedIdx) && parsedIdx >= 0 ? parsedIdx : null,
    value: parsedValue !== null && Number.isFinite(parsedValue) ? parsedValue : null,
    ratio: Number.isFinite(parsedRatio) && parsedRatio > 0 ? parsedRatio : 1,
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
  };
}

interface ResolvedTargetResult {
  readonly actors: unknown[];
  readonly staleTarget: boolean;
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
  // Explicit recipient on card: MUST resolve that exact target or fail with staleTarget (never redirect to controlled PC!)
  if (targetUuid || targetId) {
    const found = resolveTokenByRef(targetId, targetUuid, runtime);
    return {
      actors: found?.actor ? dedupeTargetActors([found.actor]) : [],
      staleTarget: !found?.actor,
    };
  }

  // Untargeted card: prefer explicit user targets FIRST so a player never accidentally damages their own controlled PC
  const targeted = runtime.game?.user?.targets ? Array.from(runtime.game.user.targets) : [];
  if (targeted.length > 0) {
    return {
      actors: dedupeTargetActors(targeted.map((t) => t.actor)),
      staleTarget: false,
    };
  }

  const controlled = runtime.canvas?.tokens?.controlled ?? [];
  return {
    actors: dedupeTargetActors(controlled.map((t) => t.actor)),
    staleTarget: false,
  };
}

/**
 * Dispatch a PF1e-Next chat card button action cleanly against resolved target actors.
 * - Never redirects a stale explicit target onto a controlled PC.
 * - Never counts refused (`false`) or unauthorized targets as applied.
 * - Preserves typed `damageInstances` for live DR/ER/Vulnerability when present.
 */
export async function handlePF1NextChatAction(
  payload: ChatActionPayload,
  runtime: FoundryRuntimeAdapter,
): Promise<ChatActionOutcome> {
  const notify = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
  const { actors: targets, staleTarget } = resolveTargetActors(payload.targetId, payload.targetUuid, runtime);

  if (staleTarget) {
    notify?.warn?.("Target token is no longer on the active scene. Target or select a token to apply manually.");
    return { applied: false, count: 0, staleTarget: true };
  }

  if (targets.length === 0) {
    notify?.warn?.("Target or select a token before applying damage or conditions.");
    return { applied: false, count: 0 };
  }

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
      && (!payload.drPoolUpdates || payload.drPoolUpdates.length === 0)
    ) {
      notify?.info?.("No damage to apply (0).");
      return { applied: false, count: 0, refusedCount: targets.length };
    }

    let appliedCount = 0;
    let unauthorizedCount = 0;
    let refusedCount = 0;
    let mitigatedZeroCount = 0;
    const appliedDetails: Array<{ name: string; applied: number }> = [];
    const mitigatedZeroNames: string[] = [];
    const unauthorizedNames: string[] = [];

    for (const actor of targets) {
      const targetActor = actor as {
        name?: string;
        isOwner?: boolean;
        applyDamage?: (amount: number, options?: Record<string, unknown>) => Promise<unknown>;
        update?: (data: Record<string, unknown>) => Promise<unknown>;
        system?: { attributes?: { hp?: { value?: number; temp?: number } } };
      };
      const actorName = String(targetActor.name ?? "Target");

      if (targetActor.isOwner === false) {
        unauthorizedCount += 1;
        unauthorizedNames.push(actorName);
        continue;
      }

      try {
        if (typeof targetActor.applyDamage === "function") {
          const hpBefore = Number(targetActor.system?.attributes?.hp?.value ?? Number.NaN);
          const tempBefore = Number(targetActor.system?.attributes?.hp?.temp ?? 0) || 0;
          const hasTypedInstances = Array.isArray(payload.damageInstances) && payload.damageInstances.length > 0;
          const hasPreMitigatedPools = !hasTypedInstances
            && Array.isArray(payload.drPoolUpdates)
            && payload.drPoolUpdates.length > 0;
          const hasPreMitigatedParts = !hasTypedInstances
            && Array.isArray(payload.preMitigatedParts)
            && payload.preMitigatedParts.length > 0;
          const applyOpts: Record<string, unknown> | undefined = hasTypedInstances
            ? {
                ratio: payload.ratio,
                damageInstances: payload.damageInstances,
                resolveDefenses: payload.resolveDefenses !== false,
                ...(payload.saveContext ? { save: payload.saveContext } : {}),
                ...(payload.isSpellOrSupernatural ? { isSpellOrSupernatural: true } : {}),
              }
            : (hasPreMitigatedPools || hasPreMitigatedParts
                ? {
                    defenseBreakdown: {
                      totalDamage: delta,
                      ...(hasPreMitigatedPools ? { drPoolUpdates: payload.drPoolUpdates } : {}),
                      ...(hasPreMitigatedParts ? { instances: payload.preMitigatedParts } : {}),
                    },
                  }
                : undefined);
          const res = applyOpts
            ? await targetActor.applyDamage(hasTypedInstances ? payload.value : delta, applyOpts)
            : await targetActor.applyDamage(delta);

          const breakdown = applyOpts?.defenseBreakdown as { totalDamage?: number } | undefined;
          if (res === false) {
            if (breakdown && breakdown.totalDamage === 0) {
              mitigatedZeroCount += 1;
              mitigatedZeroNames.push(actorName);
            } else {
              refusedCount += 1;
            }
            continue;
          }

          const hpAfter = Number(targetActor.system?.attributes?.hp?.value ?? Number.NaN);
          const tempAfter = Number(targetActor.system?.attributes?.hp?.temp ?? 0) || 0;
          const observedLoss = Number.isFinite(hpBefore) && Number.isFinite(hpAfter)
            ? (hpBefore + tempBefore) - (hpAfter + tempAfter)
            : null;
          const actualApplied =
            typeof breakdown?.totalDamage === "number" && Number.isFinite(breakdown.totalDamage)
              ? breakdown.totalDamage
              : (observedLoss !== null && observedLoss > 0 ? observedLoss : delta);

          appliedCount += 1;
          appliedDetails.push({ name: actorName, applied: actualApplied });
        } else if (typeof targetActor.update === "function") {
          const currentHp = Number(targetActor.system?.attributes?.hp?.value ?? 0);
          await targetActor.update({ "system.attributes.hp.value": currentHp - delta });
          appliedCount += 1;
          appliedDetails.push({ name: actorName, applied: delta });
        } else {
          refusedCount += 1;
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
      ...(unauthorizedCount > 0 ? { unauthorizedCount } : {}),
      ...(refusedCount > 0 ? { refusedCount } : {}),
      ...(mitigatedZeroCount > 0 ? { mitigatedZeroCount } : {}),
    };
  }

  if (payload.action === "applyConditionNext" && payload.conditionId) {
    const ownedTargets: unknown[] = [];
    const unauthorizedNames: string[] = [];
    for (const actor of targets) {
      const targetActor = actor as { name?: string; isOwner?: boolean };
      if (targetActor.isOwner === false) {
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
      // PF1 v14 ActiveEffectPF#isExpired() and ActorSheet#setCondition expect `{ duration: { value, units: "seconds", expiry: null } }`.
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
    const fallbackTargets: EnricherTargetActor[] = [];
    const appliedNames: string[] = [];
    const appliedConditionLabels: string[] = [];
    const skippedNames: string[] = [];

    for (const actor of ownedTargets) {
      const targetActor = actor as {
        name?: string;
        setCondition?: (id: string, enabled: boolean | Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>;
        toggleStatusEffect?: (id: string, options?: Record<string, unknown>) => Promise<unknown>;
      };
      const actorName = String(targetActor.name ?? "Target");
      try {
        if (typeof targetActor.setCondition === "function") {
          const enabledArg: boolean | Record<string, unknown> = parsedDurationData ?? true;
          const res = await targetActor.setCondition(payload.conditionId, enabledArg, { pf1: { escalate: true } });
          let wasApplied = false;
          let resolvedCondName = payload.conditionId;
          if (res === true) {
            wasApplied = true;
          } else if (res !== false && res !== null && res !== undefined && typeof res === "object" && !Array.isArray(res)) {
            const rec = res as Record<string, unknown>;
            const enabledEntry = Object.entries(rec).find(([, v]) => Boolean(v));
            if (enabledEntry) {
              wasApplied = true;
              resolvedCondName = enabledEntry[0];
            } else if (payload.conditionId in rec) {
              wasApplied = Boolean(rec[payload.conditionId]);
            }
          } else if (res !== false && res !== null && res !== undefined) {
            wasApplied = true;
          }
          if (!wasApplied) {
            immuneOrSkippedCount += 1;
            skippedNames.push(actorName);
            continue;
          }
          nativeApplied += 1;
          if (parsedDurationData) durationTrackedCount += 1;
          appliedNames.push(actorName);
          if (!appliedConditionLabels.includes(resolvedCondName)) {
            appliedConditionLabels.push(resolvedCondName);
          }
          continue;
        } else if (typeof targetActor.toggleStatusEffect === "function") {
          const res = await targetActor.toggleStatusEffect(payload.conditionId, { active: true });
          if (res === false) {
            immuneOrSkippedCount += 1;
            skippedNames.push(actorName);
            continue;
          }
          nativeApplied += 1;
          appliedNames.push(actorName);
          if (!appliedConditionLabels.includes(payload.conditionId)) {
            appliedConditionLabels.push(payload.conditionId);
          }
          continue;
        }
        fallbackTargets.push(actor as EnricherTargetActor);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        notify?.warn?.(`Could not apply ${payload.conditionId}: ${msg}`);
      }
    }

    let fallbackApplied = 0;
    if (fallbackTargets.length > 0) {
      const fallbackDuration = parsedDuration ? { ...parsedDuration.buffDuration } : undefined;
      const result = await applyToAllTargets(fallbackTargets, {
        uuid: `Compendium.pf1-next.conditions.Item.${payload.conditionId}`,
        name: payload.conditionId,
        type: "buff",
        refreshDuration: Boolean(fallbackDuration),
        system: {
          active: true,
          tag: payload.conditionId,
          conditions: [payload.conditionId],
          ...(fallbackDuration ? { duration: fallbackDuration } : {}),
        },
      });
      fallbackApplied = result.appliedCount;
      if (fallbackDuration) {
        durationTrackedCount += fallbackApplied;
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
    };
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
    '[data-action="applyDamageNext"], [data-action="applyConditionNext"], [data-action="pf1-next-apply-damage"], [data-action="pf1-next-apply-target-damage"], [data-action="pf1-next-apply-all-damage"], [data-action="pf1-next-roll-npc-saves"], [data-action="pf1-next-apply-effect"]';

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
    '[data-action="applyDamageNext"], [data-action="applyConditionNext"], [data-action="pf1-next-apply-target-damage"], [data-action="pf1-next-save"], [data-action="pf1-next-apply-all-damage"], [data-action="pf1-next-roll-npc-saves"], [data-action="pf1-next-sr"]',
  )) {
    const btnAction = btn.dataset?.action?.trim() ?? "";
    if (
      btnAction === "pf1-next-apply-all-damage"
      || btnAction === "pf1-next-roll-npc-saves"
      || (btnAction === "pf1-next-sr" && hideNpcSrForPlayer)
    ) {
      btn.disabled = true;
      btn.hidden = true;
      btn.setAttribute?.("aria-hidden", "true");
      hiddenCount += 1;
      continue;
    }
    const tId = btn.dataset?.targetId?.trim() || (btnAction !== "pf1-next-save" ? fallbackTargetId : null);
    const tUuid = btn.dataset?.targetUuid?.trim() || (btnAction !== "pf1-next-save" ? fallbackTargetUuid : null);
    if (!tId && !tUuid) continue;
    const found = resolveTokenByRef(tId, tUuid, runtime);
    const targetActor = found?.actor as { isOwner?: boolean } | undefined;
    if (targetActor && targetActor.isOwner === false) {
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
    const val = runtime?.game?.settings?.get?.("pf1", "allowAutoHiddenTargetMutation");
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
  readonly template?: { readonly type: "burst" | "cone" | "line" | "emanation" | "ray" | "circle" | "rect"; readonly distance: number } | null;
  readonly excludedTargetIds?: readonly string[];
  readonly saveResolutionMode?: SpellSaveResolutionMode;
  readonly metamagicSummary?: string | null;
  readonly damageFormulaLabel?: string | null;
  readonly visibleTargetRefs?: readonly { readonly id: string; readonly uuid: string | null }[];
  readonly regionGeometry?: {
    readonly type?: string;
    readonly x: number;
    readonly y: number;
    readonly radius?: number;
    readonly length?: number;
    readonly width?: number;
    readonly height?: number;
    readonly angle?: number;
    readonly rotation?: number;
    readonly distanceFt?: number;
    readonly pxPerFt?: number;
    readonly originPx?: { readonly x: number; readonly y: number } | null;
    readonly originElevationFt?: number;
    readonly levelId?: string | null;
    readonly sceneId?: string | null;
  } | null;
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
  return Boolean(settings.settings?.has?.("pf1.gmAttackSnapshots"));
}

function readPrivateClientSnapshotMap(runtime: FoundryRuntimeAdapter): Record<string, Record<string, unknown>> {
  if (!hasPrivateClientSnapshotStore(runtime)) return {};
  try {
    const raw = runtime.game?.settings?.get?.("pf1", "gmAttackSnapshots");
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
    await runtime.game?.settings?.set?.("pf1", "gmAttackSnapshots", next);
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
      if (doc?.key !== "pf1.gmAttackSnapshots") continue;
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
    if (
      docs.length === 0
      && typeof (bucket as { has?: (k: string) => boolean; delete?: (k: string) => boolean }).has === "function"
      && (bucket as { has: (k: string) => boolean }).has("pf1.gmAttackSnapshots")
    ) {
      if ((bucket as { delete?: (k: string) => boolean }).delete?.("pf1.gmAttackSnapshots")) {
        clearedWorldSettings += 1;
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
    gmPrivacyMode: Boolean(pf1Flags.gmPrivacyMode),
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

  const exec = await withExclusiveGmWriter(runtime, async () => {
    const key = buildPrivateSnapshotKey(messageId, runtime);
    const sessionId = getLocalGmSessionId(runtime);

    // Non-private card with public resolution: cache locally and stamp session provenance unconditionally
    if (pf1Flags.resolution && typeof pf1Flags.resolution === "object") {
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

    if (!pf1Flags.gmPrivacyMode) return false;

    const existing = findPersistedGmSnapshot(messageId, runtime);
    if (existing?.authoritative === true) {
      if (!GM_SNAPSHOT_PERSIST_INFLIGHT.has(key)) {
        await persistPrivateGmSnapshot(messageId, existing, runtime);
      }
      await stampAuthoringGmSessionIdOnMessage(msg, sessionId);
      return true;
    }

    const outcome = resolveReplaySnapshotFromMessage(pf1Flags, runtime, true, "create-hook");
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

  if (pf1Flags.resolution && typeof pf1Flags.resolution === "object") {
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
  } else if (isGM) {
    // 1. Prefer immutable attack-time GM snapshot (never drifts when target state changes or token is deleted!)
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
    } else if (pf1Flags.gmReplay && typeof pf1Flags.gmReplay === "object") {
      const outcome = resolveReplaySnapshotFromMessage(pf1Flags, runtime, false, "render-replay");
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
        // Freeze the GM snapshot in memory & GM's `scope: "client"` localStorage store
        if (messageId) {
          const key = buildPrivateSnapshotKey(messageId, runtime);
          const viewSnap: CachedGmCardSnapshot = { ...outcome.snapshot, tacticalTags: [...hydratedTags] };
          GM_SNAPSHOT_CACHE.set(key, viewSnap);
          void persistPrivateGmSnapshot(messageId, viewSnap, runtime).catch(() => undefined);
        }
      }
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

  const renderedHtml = await renderTemplate(ATTACK_NEXT_CARD_TEMPLATE, cardContext as unknown as Record<string, unknown>);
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
        const prevApplied = existing?.appliedButtons;
        const prevReceipts = existing?.hiddenReceipts;
        current[key] = {
          kind: "spell-cast",
          authoritative: true,
          resolution,
          ...(prevApplied && typeof prevApplied === "object" ? { appliedButtons: prevApplied } : {}),
          ...(prevReceipts && typeof prevReceipts === "object" ? { hiddenReceipts: prevReceipts } : {}),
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
        ? (prev.hiddenReceipts as Record<string, HiddenOpReceiptRecord>)
        : {};
      current[key] = {
        ...prev,
        hiddenReceipts: { ...prevReceipts, [opId]: receipt },
        savedAt: Date.now(),
      };
      return current;
    },
    key,
  );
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


export function buildChatButtonKey(dataset: Record<string, string | undefined>): string {
  const action = dataset.action ?? "";
  const slot = dataset.clustered === "true" ? "clustered" : (dataset.attackIndex ?? "");
  const ratio = dataset.ratio ?? "1";
  const cond = dataset.conditionId ?? dataset.condition ?? "";
  const target = dataset.targetUuid || dataset.targetId || "";
  return `${action}:${slot}:${ratio}:${cond}:${target}`;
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
      labelTarget.textContent = trimmed === "½" ? "½ ✓" : (trimmed === "Apply" ? "Applied ✓" : `${trimmed} ✓`);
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
