/**
 * PF1e-Next Foundry VTT v14 Runtime Bindings (`module/ux-next/foundry-bindings.ts`).
 *
 * Bridges PF1e-Next pure-TS modules into Foundry VTT v14 `init` / `renderChatMessageHTML`
 * hooks with zero top-level Foundry globals so Vitest can verify all bindings headlessly.
 */

import {
  parseDamageEnricher,
  parseEnricher,
  renderEnricherHtml,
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
import {
  applyTargetSaveRoll,
  applyTargetSrRoll,
  buildSpellChatCardViewModel,
  computeConcentrationDC,
  resolvePendingNpcTargets,
  resolveSpellCast,
  type ConcentrationSituation,
  type SpellCastContextMetadata,
  type SpellCastResolution,
  type SpellConditionSpec,
  type SpellSaveResolutionMode,
  type SpellSaveSpec,
} from "../combat-next/spell-resolver";
import {
  buildSpellTargetInputFromToken,
  buildTargetCombatProfileFromToken,
  computeContextualSaveDeltaForActor,
  type TargetProfileOverrides,
} from "../combat-next/target-defense-adapter";
import type { DamagePart, SaveResolutionContext } from "../engine/resistance-dr";
import type { SaveKey } from "../engine/types";
import {
  NPC_COMPACT_TEMPLATE,
  prepareNpcCompactContext,
  type PrepareNpcCompactContextInput,
} from "./sheets/npc-compact-sheet";
import {
  CHARACTER_SHEET_APP_CONFIG,
  CHARACTER_SHEET_TEMPLATE,
  prepareCharacterSheetContext,
  type PrepareCharacterSheetInput,
  type SheetAbilityInput,
} from "./sheets/character-sheet";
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
      activeGM?: { isSelf?: boolean } | null;
      get?: (id: string) => unknown;
      filter?: (fn: (u: { id?: string; isGM?: boolean }) => boolean) => Array<{ id?: string }>;
    };
    socket?: {
      on?: (channel: string, handler: (payload: unknown, senderId?: string) => unknown) => void;
      emit?: (channel: string, payload: unknown) => void;
    };
    messages?: Iterable<{ id?: string; flags?: Record<string, Record<string, unknown> | undefined> }> & {
      get?: (id: string) => unknown;
      contents?: ReadonlyArray<{ id?: string; flags?: Record<string, Record<string, unknown> | undefined> }>;
    };
    settings?: {
      get?: (scope: string, key: string) => unknown;
      set?: (scope: string, key: string, value: unknown) => Promise<unknown>;
      settings?: { has?: (fullKey: string) => boolean };
    };
    actors?: { get?: (id: string) => unknown };
  };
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

const NEXT_ENRICHER_PATTERN = /@(Check|Damage|Effect|Template)\[((?:[^[\]]|\[[^[\]]*\])+)\](?:\{([^}]*)\})?/g;

function createTextEnricherElement(html: string): unknown {
  const doc = (globalThis as {
    document?: { createElement?: (tag: string) => { innerHTML: string; firstElementChild?: unknown } };
  }).document;
  if (doc && typeof doc.createElement === "function") {
    const wrapper = doc.createElement("span");
    wrapper.innerHTML = html;
    return wrapper.firstElementChild ?? wrapper;
  }
  return html;
}

/**
 * Build the Foundry `CONFIG.TextEditor.enrichers` descriptor for `@Check`,
 * `@Damage`, `@Effect`, and `@Template` enrichers while respecting GM Privacy Mode.
 */
export function createPF1NextTextEnricher(
  getGmPrivacyMode: () => boolean,
): FoundryEnricherEntry {
  return {
    id: "pf1-next-inline-enrichers",
    pattern: NEXT_ENRICHER_PATTERN,
    async enricher(match: RegExpMatchArray): Promise<unknown> {
      const token = match[0];
      if (!token) return null;
      // Preserve legacy PF1 core `@Damage[10;nonlethal]` enricher syntax when no typed bracket `[fire]` or pipe `|` is used
      if (match[1] === "Damage") {
        const inner = match[2] ?? "";
        if (!inner.includes("[") && !inner.includes("|")) {
          return null;
        }
      }
      const parsed = parseEnricher(token);
      if (!parsed) return null;
      const html = renderEnricherHtml(parsed, {
        hideDc: getGmPrivacyMode(),
      });
      return createTextEnricherElement(html);
    },
  };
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

function dedupeTargetActors(rawActors: unknown[]): unknown[] {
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

function resolveTokenByRef(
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

function resolveTargetActors(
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

const GM_SNAPSHOT_CACHE = new Map<string, CachedGmCardSnapshot>();
const GM_SPELL_SNAPSHOT_CACHE = new Map<string, SpellCastResolution>();
const GM_PRIVATE_APPLIED_BUTTONS = new Map<string, Record<string, boolean>>();
const GM_SNAPSHOT_COMPANION_IDS = new Map<string, string>();
const GM_SNAPSHOT_PERSIST_INFLIGHT = new Map<string, Promise<void>>();
const DELETED_PARENT_IDS = new Set<string>();
const BOUND_SOCKETS = new WeakSet<object>();
let gmSnapshotIndexSignature = "";

function markParentDeleted(parentMessageId: string): void {
  DELETED_PARENT_IDS.add(parentMessageId);
  if (DELETED_PARENT_IDS.size > 200) {
    const oldest = DELETED_PARENT_IDS.values().next().value;
    if (oldest !== undefined) DELETED_PARENT_IDS.delete(oldest);
  }
}

export function clearGmSnapshotCache(): void {
  GM_SNAPSHOT_CACHE.clear();
  GM_SPELL_SNAPSHOT_CACHE.clear();
  GM_PRIVATE_APPLIED_BUTTONS.clear();
  GM_SNAPSHOT_COMPANION_IDS.clear();
  GM_SNAPSHOT_PERSIST_INFLIGHT.clear();
  DELETED_PARENT_IDS.clear();
  gmSnapshotIndexSignature = "";
}

type MessageLikeRecord = {
  id?: string;
  author?: { id?: string } | string | null;
  user?: string | null;
  flags?: Record<string, Record<string, unknown> | undefined>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
  delete?: () => Promise<unknown>;
};

function readMessageRecords(runtime: FoundryRuntimeAdapter): readonly MessageLikeRecord[] {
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

function computeMessageListSignature(list: readonly MessageLikeRecord[]): string {
  const len = list.length;
  if (len === 0) return "0";
  const firstId = list[0]?.id ?? "";
  const midId = list[Math.floor(len / 2)]?.id ?? "";
  const lastId = list[len - 1]?.id ?? "";
  return `${len}:${firstId}:${midId}:${lastId}`;
}

function getSnapshotPriority(meta: { readonly authoritative?: boolean; readonly source?: string } | null | undefined): number {
  if (!meta) return 0;
  let score = meta.authoritative === true ? 100 : 0;
  if (meta.source === "live-gm") score += 30;
  else if (meta.source === "create-hook") score += 20;
  else if (meta.source === "render-replay") score += 10;
  return score;
}

function syncGmSnapshotIndex(runtime: FoundryRuntimeAdapter): void {
  const list = readMessageRecords(runtime);
  const sig = computeMessageListSignature(list);
  if (sig === gmSnapshotIndexSignature) return;
  gmSnapshotIndexSignature = sig;
  const seenCompanions = new Map<string, { readonly entry: MessageLikeRecord; readonly priority: number }>();
  const isActiveGm = Boolean(runtime.game?.user?.isGM) && runtime.game?.users?.activeGM?.isSelf !== false;
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    const f = entry?.flags?.["pf1-next"];
    if (
      f
      && f.type === "gm-snapshot"
      && typeof f.parentMessageId === "string"
      && f.parentMessageId.length > 0
      && !DELETED_PARENT_IDS.has(f.parentMessageId)
      && f.resolution
      && typeof f.resolution === "object"
    ) {
      const entryIsAuth = f.authoritative === true;
      const entrySource: CachedGmCardSnapshot["source"] =
        f.source === "live-gm" || f.source === "create-hook" || f.source === "render-replay"
          ? f.source
          : undefined;
      const entryPriority = getSnapshotPriority({ authoritative: entryIsAuth, source: entrySource });
      const prior = seenCompanions.get(f.parentMessageId);
      if (prior) {
        if (entryPriority > prior.priority) {
          // Prefer higher-priority companion (`live-gm` > `create-hook` > `render-replay`, authoritative > non-authoritative)
          if (isActiveGm && typeof prior.entry?.delete === "function") {
            void prior.entry.delete().catch(() => undefined);
          }
        } else {
          // Clean up any lower-priority or equal duplicate companion snapshot for the same parent attack card
          if (isActiveGm && typeof entry?.delete === "function") {
            void entry.delete().catch(() => undefined);
          }
          continue;
        }
      }
      const existingCached = GM_SNAPSHOT_CACHE.get(f.parentMessageId);
      const existingPriority = getSnapshotPriority(existingCached);
      if (entryPriority >= existingPriority) {
        GM_SNAPSHOT_CACHE.set(f.parentMessageId, {
          resolution: f.resolution as FullAttackResolutionResult,
          tacticalTags: Array.isArray(f.tacticalTags) ? [...(f.tacticalTags as string[])] : [],
          ...(f.tacticalBanner && typeof f.tacticalBanner === "object"
            ? {
                tacticalBanner: f.tacticalBanner as TacticalBannerPayload,
              }
            : {}),
          ...(typeof f.authoritative === "boolean" ? { authoritative: f.authoritative } : {}),
          ...(entrySource ? { source: entrySource } : {}),
        });
      }
      if (typeof entry?.id === "string" && entry.id.length > 0) {
        GM_SNAPSHOT_COMPANION_IDS.set(f.parentMessageId, entry.id);
        seenCompanions.set(f.parentMessageId, { entry, priority: entryPriority });
      }
    }
  }
  for (const parentId of Array.from(GM_SNAPSHOT_COMPANION_IDS.keys())) {
    if (!seenCompanions.has(parentId)) {
      GM_SNAPSHOT_COMPANION_IDS.delete(parentId);
    }
  }
}

const MAX_PRIVATE_GM_SNAPSHOTS = 200;
let gmSnapshotStoreQueue: Promise<void> = Promise.resolve();

function hasPrivateUserSnapshotStore(runtime: FoundryRuntimeAdapter): boolean {
  if (!runtime.game?.user?.isGM) return false;
  const settings = runtime.game.settings;
  if (!settings || typeof settings.get !== "function" || typeof settings.set !== "function") return false;
  return Boolean(settings.settings?.has?.("pf1.gmAttackSnapshots"));
}

function readPrivateUserSnapshotMap(runtime: FoundryRuntimeAdapter): Record<string, Record<string, unknown>> {
  if (!hasPrivateUserSnapshotStore(runtime)) return {};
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

function enqueuePrivateSnapshotMutation(
  runtime: FoundryRuntimeAdapter,
  mutator: (current: Record<string, Record<string, unknown>>) => Record<string, Record<string, unknown>> | null,
): Promise<void> {
  const run = gmSnapshotStoreQueue.then(async () => {
    if (!hasPrivateUserSnapshotStore(runtime)) return;
    const current = { ...readPrivateUserSnapshotMap(runtime) };
    const next = mutator(current);
    if (!next) return;
    const keys = Object.keys(next);
    if (keys.length > MAX_PRIVATE_GM_SNAPSHOTS) {
      keys.sort((a, b) => Number(next[a]?.savedAt ?? 0) - Number(next[b]?.savedAt ?? 0));
      const dropCount = keys.length - MAX_PRIVATE_GM_SNAPSHOTS;
      for (let i = 0; i < dropCount; i += 1) {
        delete next[keys[i]!];
      }
    }
    try {
      await runtime.game?.settings?.set?.("pf1", "gmAttackSnapshots", next);
    } catch {
      // Non-fatal: in-memory cache still stabilizes the GM session.
    }
  });
  gmSnapshotStoreQueue = run.catch(() => undefined);
  return run;
}

function findPersistedGmSnapshot(
  parentMessageId: string | null,
  runtime: FoundryRuntimeAdapter,
): CachedGmCardSnapshot | null {
  if (!parentMessageId) return null;
  const cached = GM_SNAPSHOT_CACHE.get(parentMessageId);
  if (cached) return cached;

  if (hasPrivateUserSnapshotStore(runtime)) {
    const privateMap = readPrivateUserSnapshotMap(runtime);
    const hydrated = hydrateSnapshotFromPrivateRecord(privateMap[parentMessageId]);
    if (hydrated) {
      GM_SNAPSHOT_CACHE.set(parentMessageId, hydrated);
      return hydrated;
    }
  }

  syncGmSnapshotIndex(runtime);
  return GM_SNAPSHOT_CACHE.get(parentMessageId) ?? null;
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
  const snap: CachedGmCardSnapshot = {
    resolution,
    tacticalTags: [...tacticalTags],
    ...(tacticalBanner ? { tacticalBanner } : {}),
    authoritative: true,
    source: "live-gm",
  };
  GM_SNAPSHOT_CACHE.set(parentMessageId, snap);
  if (runtime) {
    void persistGmCompanionSnapshot(parentMessageId, snap, runtime);
  }
}

/**
 * Discard any cached or persisted GM companion snapshot for a rolled-back chat message
 * (for example, when post-chat ammunition debit fails and the attack card is deleted).
 * Awaits any in-flight companion creation so delayed companions are never orphaned.
 */
export async function discardGmAttackSnapshot(
  parentMessageId: string | null,
  runtime?: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId) return;
  markParentDeleted(parentMessageId);
  const inflight = GM_SNAPSHOT_PERSIST_INFLIGHT.get(parentMessageId);
  if (inflight) {
    try {
      await inflight;
    } catch {
      // Ignore inflight error before cleanup
    }
  }
  const companionId = GM_SNAPSHOT_COMPANION_IDS.get(parentMessageId);
  GM_SNAPSHOT_CACHE.delete(parentMessageId);
  GM_SPELL_SNAPSHOT_CACHE.delete(parentMessageId);
  GM_SNAPSHOT_COMPANION_IDS.delete(parentMessageId);
  gmSnapshotIndexSignature = "";
  if (!runtime || !runtime.game?.user?.isGM) return;
  if (hasPrivateUserSnapshotStore(runtime)) {
    await enqueuePrivateSnapshotMutation(runtime, (current) => {
      if (!(parentMessageId in current)) return null;
      delete current[parentMessageId];
      return current;
    });
  }
  const activeGM = runtime.game.users?.activeGM;
  if (activeGM && activeGM.isSelf === false) return;
  const list = readMessageRecords(runtime);
  for (const entry of list) {
    const isMatchingCompanion =
      (companionId && entry.id === companionId)
      || (entry.flags?.["pf1-next"]?.type === "gm-snapshot" && entry.flags["pf1-next"]?.parentMessageId === parentMessageId);
    if (isMatchingCompanion && typeof entry.delete === "function") {
      try {
        await entry.delete();
      } catch {
        // Best-effort cleanup
      }
    }
  }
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

/**
 * Capture and persist an authoritative attack-time GM snapshot immediately when a player
 * client creates a `strike-attack` ChatMessage under `gmPrivacyMode`, so later target
 * AC/DR/condition changes before the GM opens chat can never alter history.
 */
export async function captureGmAttackSnapshotOnCreate(
  message: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!runtime.game?.user?.isGM) return false;
  const activeGM = runtime.game.users?.activeGM;
  if (activeGM && activeGM.isSelf === false) return false;

  const msg = message as {
    id?: string;
    author?: { id?: string } | string | null;
    user?: string | null;
    flags?: Record<string, Record<string, unknown> | undefined>;
  } | null;
  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!messageId || DELETED_PARENT_IDS.has(messageId) || !pf1Flags || pf1Flags.type !== "strike-attack" || !pf1Flags.gmPrivacyMode) {
    return false;
  }
  if (pf1Flags.resolution && typeof pf1Flags.resolution === "object") {
    return false;
  }
  // Live GM-authored rolls capture their exact in-execution snapshot via `cacheGmAttackSnapshot` immediately
  // after `ChatMessage.create` resolves; skip redundant hook replay so the two paths never race!
  const authorId = typeof msg?.author === "string" ? msg.author : (msg?.author?.id ?? msg?.user ?? null);
  if (authorId && runtime.game.user.id && authorId === runtime.game.user.id) {
    return false;
  }

  const existing = findPersistedGmSnapshot(messageId, runtime);
  if (existing?.authoritative === true) {
    if (!GM_SNAPSHOT_COMPANION_IDS.has(messageId) && !GM_SNAPSHOT_PERSIST_INFLIGHT.has(messageId)) {
      await persistGmCompanionSnapshot(messageId, existing, runtime);
    }
    return true;
  }

  const outcome = resolveReplaySnapshotFromMessage(pf1Flags, runtime, true, "create-hook");
  if (outcome.status !== "resolved" || DELETED_PARENT_IDS.has(messageId)) {
    return false;
  }
  GM_SNAPSHOT_CACHE.set(messageId, outcome.snapshot);
  await persistGmCompanionSnapshot(messageId, outcome.snapshot, runtime);
  return true;
}

async function persistGmCompanionSnapshot(
  parentMessageId: string,
  snapshot: CachedGmCardSnapshot,
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId || DELETED_PARENT_IDS.has(parentMessageId) || !runtime.game?.user?.isGM) return;

  // Prefer Foundry v14 private `scope: "user"` server storage when registered so ZERO
  // GM snapshot documents or secret NPC flags ever replicate over the wire to players.
  if (hasPrivateUserSnapshotStore(runtime)) {
    const incomingPriority = getSnapshotPriority(snapshot);
    const work = enqueuePrivateSnapshotMutation(runtime, (current) => {
      if (DELETED_PARENT_IDS.has(parentMessageId)) return null;
      const latestSnap = GM_SNAPSHOT_CACHE.get(parentMessageId) ?? snapshot;
      const existing = current[parentMessageId];
      if (existing) {
        const existingPriority = getSnapshotPriority({
          authoritative: Boolean(existing.authoritative),
          source: typeof existing.source === "string" ? existing.source : undefined,
        });
        if (Math.max(incomingPriority, getSnapshotPriority(latestSnap)) < existingPriority) {
          return null;
        }
      }
      current[parentMessageId] = {
        authoritative: Boolean(latestSnap.authoritative),
        ...(latestSnap.source ? { source: latestSnap.source } : {}),
        resolution: latestSnap.resolution,
        tacticalTags: [...latestSnap.tacticalTags],
        ...(latestSnap.tacticalBanner ? { tacticalBanner: latestSnap.tacticalBanner } : {}),
        savedAt: Date.now(),
      };
      return current;
    }).finally(() => {
      GM_SNAPSHOT_PERSIST_INFLIGHT.delete(parentMessageId);
    });
    GM_SNAPSHOT_PERSIST_INFLIGHT.set(parentMessageId, work);
    await work;
    return;
  }

  const activeGM = runtime.game.users?.activeGM;
  if (activeGM && activeGM.isSelf === false) return;

  const isAuthoritative = Boolean(snapshot.authoritative);
  const isLiveGm = snapshot.source === "live-gm";
  const existingInflight = GM_SNAPSHOT_PERSIST_INFLIGHT.get(parentMessageId);
  if (existingInflight) {
    await existingInflight;
    if (DELETED_PARENT_IDS.has(parentMessageId)) return;
    if (!isAuthoritative) {
      return;
    }
  }
  if (DELETED_PARENT_IDS.has(parentMessageId)) return;

  const ChatMsg = runtime.ChatMessage
    ?? (globalThis as { ChatMessage?: FoundryRuntimeAdapter["ChatMessage"] }).ChatMessage;

  // Avoid duplicate companion snapshots for the same parent message using the O(1) index.
  // Authoritative or live-GM snapshots update an earlier lower-priority companion in place.
  syncGmSnapshotIndex(runtime);
  const existingCompanionId = GM_SNAPSHOT_COMPANION_IDS.get(parentMessageId);
  if (existingCompanionId) {
    if (isAuthoritative) {
      const existingMsg = readMessageRecords(runtime).find((m) => m?.id === existingCompanionId);
      const existingFlags = existingMsg?.flags?.["pf1-next"];
      const existingPriority = getSnapshotPriority({
        authoritative: Boolean(existingFlags?.authoritative),
        source: typeof existingFlags?.source === "string" ? existingFlags.source : undefined,
      });
      const incomingPriority = getSnapshotPriority(snapshot);
      const shouldSupersede = incomingPriority > existingPriority;
      if (existingMsg && shouldSupersede && typeof existingMsg.update === "function") {
        const updateFlags = {
          type: "gm-snapshot",
          parentMessageId,
          authoritative: true,
          ...(snapshot.source ? { source: snapshot.source } : {}),
          resolution: snapshot.resolution,
          tacticalTags: [...snapshot.tacticalTags],
          ...(snapshot.tacticalBanner ? { tacticalBanner: snapshot.tacticalBanner } : {}),
        };
        try {
          await existingMsg.update({ "flags.pf1-next": updateFlags });
          GM_SNAPSHOT_CACHE.set(parentMessageId, snapshot);
          gmSnapshotIndexSignature = "";
        } catch {
          // Non-fatal: in-memory cache already holds the authoritative snapshot.
        }
      }
    }
    return;
  }

  if (!ChatMsg || typeof ChatMsg.create !== "function") return;

  let gmIds: string[] = [];
  if (typeof ChatMsg.getWhisperRecipients === "function") {
    gmIds = ChatMsg.getWhisperRecipients("GM")
      .map((u) => (typeof u === "string" ? u : String((u as { id?: string } | null)?.id ?? "")))
      .filter((id) => id.length > 0);
  } else if (typeof runtime.game.users?.filter === "function") {
    gmIds = runtime.game.users.filter((u) => Boolean(u.isGM)).map((u) => String(u.id ?? "")).filter(Boolean);
  } else if (runtime.game.user.id) {
    gmIds = [runtime.game.user.id];
  }
  if (gmIds.length === 0) return;

  const createMsg = ChatMsg.create.bind(ChatMsg);
  // Register the in-flight promise BEFORE invoking `createMsg` so even synchronous re-entrant
  // render hooks inside `ChatMessage.create` see the lock and never create a duplicate companion.
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  const work = (async (): Promise<void> => {
    await gate;
    try {
      if (DELETED_PARENT_IDS.has(parentMessageId)) return;
      const latestSnap = GM_SNAPSHOT_CACHE.get(parentMessageId) ?? snapshot;
      const created = await createMsg({
        content: `<div class="pf1-next-gm-snapshot" hidden></div>`,
        whisper: gmIds,
        sound: null,
        flags: {
          "pf1-next": {
            type: "gm-snapshot",
            parentMessageId,
            authoritative: Boolean(latestSnap.authoritative),
            ...(latestSnap.source ? { source: latestSnap.source } : {}),
            resolution: latestSnap.resolution,
            tacticalTags: [...latestSnap.tacticalTags],
            ...(latestSnap.tacticalBanner ? { tacticalBanner: latestSnap.tacticalBanner } : {}),
          },
        },
      }) as { id?: string; delete?: () => Promise<unknown> } | null | undefined;
      // If the parent attack card was deleted while `createMsg` was in flight (e.g., ammo rollback or
      // parent message deletion), immediately delete the newly created companion so no orphan whisper survives!
      if (DELETED_PARENT_IDS.has(parentMessageId)) {
        const createdRecord = created && typeof created.delete === "function"
          ? created
          : (created?.id ? readMessageRecords(runtime).find((m) => m.id === created.id) : null);
        if (createdRecord && typeof createdRecord.delete === "function") {
          try {
            await createdRecord.delete();
          } catch {
            // Best-effort cleanup
          }
        }
        GM_SNAPSHOT_CACHE.delete(parentMessageId);
        GM_SNAPSHOT_COMPANION_IDS.delete(parentMessageId);
        gmSnapshotIndexSignature = "";
        return;
      }
      if (created && typeof created.id === "string" && created.id.length > 0) {
        GM_SNAPSHOT_COMPANION_IDS.set(parentMessageId, created.id);
      }
      gmSnapshotIndexSignature = "";
    } catch {
      // Non-fatal: in-memory cache still stabilizes the GM session.
    } finally {
      GM_SNAPSHOT_PERSIST_INFLIGHT.delete(parentMessageId);
    }
  })();

  GM_SNAPSHOT_PERSIST_INFLIGHT.set(parentMessageId, work);
  releaseGate();
  await work;
}

/**
 * Re-render a PF1e-Next strike chat card dynamically for GM clients without ever storing
 * secret NPC defense numbers in public ChatMessage flags:
 * - Players keep the already-redacted persisted HTML (zero redundant DOM swap).
 * - GMs hydrate from frozen GM-only snapshots (surviving target AC/condition changes,
 *   token deletion, and page reloads) before falling back to one-time deterministic replay.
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
      // Ensure an in-memory snapshot from GM-authored rolls is also persisted (in-flight guarded against duplicates!)
      if (messageId) {
        syncGmSnapshotIndex(runtime);
        if (!GM_SNAPSHOT_COMPANION_IDS.has(messageId) && !GM_SNAPSHOT_PERSIST_INFLIGHT.has(messageId)) {
          void persistGmCompanionSnapshot(messageId, frozen, runtime);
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
        // Freeze the GM snapshot in memory & GM-only whispered companion message
        if (messageId) {
          GM_SNAPSHOT_CACHE.set(messageId, { ...outcome.snapshot, tacticalTags: [...hydratedTags] });
          void persistGmCompanionSnapshot(messageId, { ...outcome.snapshot, tacticalTags: [...hydratedTags] }, runtime);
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

// ============================================================================
// Spell Card GM Snapshot Storage, Hydration & Interactive Actions
// ============================================================================

const SPELL_CARD_MUTATION_QUEUE = new Map<string, Promise<unknown>>();

function serializeSpellCardMutation<T>(messageId: string | null, task: () => Promise<T>): Promise<T> {
  if (!messageId) return task();
  const prev = SPELL_CARD_MUTATION_QUEUE.get(messageId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  SPELL_CARD_MUTATION_QUEUE.set(messageId, next);
  void next.finally(() => {
    if (SPELL_CARD_MUTATION_QUEUE.get(messageId) === next) {
      SPELL_CARD_MUTATION_QUEUE.delete(messageId);
    }
  });
  return next;
}

/**
 * Freeze an authoritative spell-cast `SpellCastResolution` strictly inside GM's private
 * `scope: "user"` server setting (`pf1.gmAttackSnapshots`) so zero NPC saves, SR, Evasion,
 * Immunity, or hidden tokens ever replicate to player clients.
 */
export function cacheGmSpellSnapshot(
  parentMessageId: string | null,
  resolution: SpellCastResolution,
  runtime?: FoundryRuntimeAdapter,
): Promise<void> {
  if (!parentMessageId || DELETED_PARENT_IDS.has(parentMessageId)) return Promise.resolve();
  GM_SPELL_SNAPSHOT_CACHE.set(parentMessageId, resolution);
  if (runtime && hasPrivateUserSnapshotStore(runtime)) {
    return enqueuePrivateSnapshotMutation(runtime, (current) => {
      if (DELETED_PARENT_IDS.has(parentMessageId)) return null;
      const prevApplied = current[parentMessageId]?.appliedButtons;
      current[parentMessageId] = {
        kind: "spell-cast",
        authoritative: true,
        resolution,
        ...(prevApplied && typeof prevApplied === "object" ? { appliedButtons: prevApplied } : {}),
        savedAt: Date.now(),
      };
      return current;
    });
  }
  return Promise.resolve();
}

function readPrivateAppliedButtons(
  messageId: string | null,
  runtime?: FoundryRuntimeAdapter,
): Record<string, boolean> {
  if (!messageId) return {};
  const mem = GM_PRIVATE_APPLIED_BUTTONS.get(messageId);
  if (mem) return mem;
  if (runtime && runtime.game?.user?.isGM && hasPrivateUserSnapshotStore(runtime)) {
    const rec = readPrivateUserSnapshotMap(runtime)[messageId];
    if (rec?.appliedButtons && typeof rec.appliedButtons === "object") {
      const map = { ...(rec.appliedButtons as Record<string, boolean>) };
      GM_PRIVATE_APPLIED_BUTTONS.set(messageId, map);
      return map;
    }
  }
  return {};
}

async function recordPrivateAppliedButtons(
  messageId: string | null,
  keys: Record<string, boolean>,
  runtime: FoundryRuntimeAdapter,
): Promise<void> {
  if (!messageId || Object.keys(keys).length === 0) return;
  const merged = { ...readPrivateAppliedButtons(messageId, runtime), ...keys };
  GM_PRIVATE_APPLIED_BUTTONS.set(messageId, merged);
  if (runtime.game?.user?.isGM && hasPrivateUserSnapshotStore(runtime)) {
    await enqueuePrivateSnapshotMutation(runtime, (current) => {
      const prev = current[messageId] ?? {};
      const prevMap = (prev.appliedButtons && typeof prev.appliedButtons === "object")
        ? (prev.appliedButtons as Record<string, boolean>)
        : {};
      current[messageId] = {
        ...prev,
        appliedButtons: { ...prevMap, ...keys },
        savedAt: Date.now(),
      };
      return current;
    });
  }
}

export function findPersistedGmSpellSnapshot(
  parentMessageId: string | null,
  runtime: FoundryRuntimeAdapter,
): SpellCastResolution | null {
  if (!parentMessageId) return null;
  const cached = GM_SPELL_SNAPSHOT_CACHE.get(parentMessageId);
  if (cached) return cached;

  if (hasPrivateUserSnapshotStore(runtime)) {
    const privateMap = readPrivateUserSnapshotMap(runtime);
    const rec = privateMap[parentMessageId];
    if (rec && rec.kind === "spell-cast" && rec.resolution && typeof rec.resolution === "object") {
      const res = rec.resolution as SpellCastResolution;
      GM_SPELL_SNAPSHOT_CACHE.set(parentMessageId, res);
      return res;
    }
  }
  return null;
}

interface SpellReplayPayload {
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

function evaluateReplayGeometryContainsToken(
  geom: NonNullable<SpellReplayPayload["regionGeometry"]>,
  tok: {
    center?: { x: number; y: number };
    getOccupiedCells?: (opts?: { center?: boolean }) => Array<{ x: number; y: number }>;
    document?: {
      level?: string;
      elevation?: number;
      isLarge?: boolean;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    };
  },
  runtime: FoundryRuntimeAdapter,
): boolean {
  if (!tok.center) return false;
  if (geom.sceneId && runtime.canvas?.scene?.id && geom.sceneId !== runtime.canvas.scene.id) {
    return false;
  }
  if (geom.levelId && tok.document?.level && tok.document.level !== geom.levelId) {
    return false;
  }

  const shapeType = String(geom.type ?? "circle").toLowerCase();
  const tokElev = Number(tok.document?.elevation ?? 0);
  const originElev = typeof geom.originElevationFt === "number" && Number.isFinite(geom.originElevationFt)
    ? geom.originElevationFt
    : 0;
  const distFt = typeof geom.distanceFt === "number" && Number.isFinite(geom.distanceFt) && geom.distanceFt > 0
    ? geom.distanceFt
    : null;
  const pxPerFt = typeof geom.pxPerFt === "number" && Number.isFinite(geom.pxPerFt) && geom.pxPerFt > 0
    ? geom.pxPerFt
    : (typeof geom.radius === "number" && geom.radius > 0 && distFt
        ? geom.radius / distFt
        : (Number(runtime.canvas?.dimensions?.distancePixels ?? 20) || 20));
  const dzPx = (tokElev - originElev) * pxPerFt;

  if (distFt !== null && Math.abs(tokElev - originElev) > distFt) {
    return false;
  }

  const points: Array<{ x: number; y: number }> = [tok.center];
  if (typeof tok.getOccupiedCells === "function" && (tok.document?.isLarge || (tok.document?.width ?? 1) > 1 || (tok.document?.height ?? 1) > 1)) {
    for (const c of tok.getOccupiedCells({ center: true })) {
      if (c && typeof c.x === "number" && typeof c.y === "number") points.push(c);
    }
  } else if (
    typeof tok.document?.x === "number"
    && typeof tok.document?.y === "number"
    && ((tok.document?.width ?? 1) > 1 || (tok.document?.height ?? 1) > 1)
  ) {
    const gridPx = Number(runtime.canvas?.grid?.size ?? ((runtime.canvas?.grid?.distance ?? 5) * pxPerFt)) || 100;
    const wCells = Math.max(1, Math.round(tok.document.width ?? 1));
    const hCells = Math.max(1, Math.round(tok.document.height ?? 1));
    for (let cx = 0; cx < wCells; cx += 1) {
      for (let cy = 0; cy < hCells; cy += 1) {
        points.push({
          x: tok.document.x + (cx + 0.5) * gridPx,
          y: tok.document.y + (cy + 0.5) * gridPx,
        });
      }
    }
  }

  const moveBackend = runtime.CONFIG?.Canvas?.polygonBackends?.move
    ?? (globalThis as { CONFIG?: FoundryRuntimeAdapter["CONFIG"] }).CONFIG?.Canvas?.polygonBackends?.move;
  const canTestLoE = Boolean(
    moveBackend
    && typeof moveBackend.testCollision === "function"
    && (runtime.canvas?.walls?.placeables?.length ?? 0) > 0,
  );
  const loeOrigin =
    (shapeType === "line" || shapeType === "ray" || shapeType === "rectangle" || shapeType === "rect") && geom.originPx
      ? geom.originPx
      : (shapeType === "rectangle" || shapeType === "rect"
          ? { x: geom.x + (geom.width ?? 0) / 2, y: geom.y + (geom.height ?? 0) / 2 }
          : { x: geom.x, y: geom.y });

  const hasClearLoE = (pt: { x: number; y: number }): boolean => {
    if (!canTestLoE) return true;
    const dx = pt.x - loeOrigin.x;
    const dy = pt.y - loeOrigin.y;
    if (dx * dx + dy * dy < 1e-4) return true;
    try {
      return !moveBackend!.testCollision!(loeOrigin, pt, { type: "move", mode: "any" });
    } catch {
      return true;
    }
  };

  const pointInShape = (pt: { x: number; y: number }): boolean => {
    if (shapeType === "cone") {
      const r = Number(geom.radius ?? 0);
      if (r <= 0) return false;
      const dx = pt.x - geom.x;
      const dy = pt.y - geom.y;
      if (dx * dx + dy * dy + dzPx * dzPx > r * r + 1) return false;
      if (dx * dx + dy * dy < 1e-4) return true;
      const coneAngle = Math.max(1, Number(geom.angle ?? 90));
      const rotDeg = Number(geom.rotation ?? 0);
      const ptDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      let diff = ((ptDeg - rotDeg + 540) % 360) - 180;
      diff = Math.abs(diff);
      return diff <= coneAngle / 2 + 0.5;
    }
    if (shapeType === "line" || shapeType === "ray") {
      const len = Number(geom.length ?? geom.radius ?? 0);
      const wid = Math.max(1, Number(geom.width ?? 5 * pxPerFt));
      if (len <= 0) return false;
      const rotRad = (Number(geom.rotation ?? 0) * Math.PI) / 180;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const dx = pt.x - geom.x;
      const dy = pt.y - geom.y;
      const along = dx * cosR + dy * sinR;
      const perp = Math.abs(-dx * sinR + dy * cosR);
      return along >= -1 && along <= len + 1 && perp <= wid / 2 + 1;
    }
    if (shapeType === "rectangle" || shapeType === "rect") {
      const w = Number(geom.width ?? geom.radius ?? 0);
      const h = Number(geom.height ?? w);
      if (w <= 0 || h <= 0) return false;
      return pt.x >= geom.x - 1 && pt.x <= geom.x + w + 1 && pt.y >= geom.y - 1 && pt.y <= geom.y + h + 1;
    }
    const r = Number(geom.radius ?? 0);
    if (r <= 0) return false;
    const dx = pt.x - geom.x;
    const dy = pt.y - geom.y;
    return dx * dx + dy * dy + dzPx * dzPx <= r * r + 1;
  };

  return points.some((pt) => pointInShape(pt) && hasClearLoE(pt));
}

function resolveSpellReplayFromMessage(
  pf1Flags: Record<string, unknown>,
  runtime: FoundryRuntimeAdapter,
): SpellCastResolution | null {
  const replay = pf1Flags.spellReplay as SpellReplayPayload | undefined;
  if (!replay || typeof replay !== "object" || !replay.spellName) return null;
  // When privacy omitted an NPC caster's CL/SP/DC from public flags, refuse to fabricate CL 1 math.
  // The GM's private user-scoped snapshot (`findPersistedGmSpellSnapshot`) is the sole authority.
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

  // First capture all visible refs reported by the casting client
  for (const ref of replay.visibleTargetRefs ?? []) {
    const found = resolveTokenByRef(ref.id, ref.uuid, runtime);
    if (found?.token) addToken(found.token);
  }

  // Also include GM-side tokens inside the exact placed AoE geometry + 3D sphere + wall LoE (including hidden/SECRET foes!)
  if (replay.regionGeometry) {
    const geom = replay.regionGeometry;
    const placeables = runtime.canvas?.tokens?.placeables ?? [];
    for (const tok of placeables) {
      if (evaluateReplayGeometryContainsToken(geom, tok, runtime)) {
        addToken(tok);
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
    ...(Array.isArray(replay.rawDamageParts) && replay.rawDamageParts.length > 0
      ? { damageParts: replay.rawDamageParts }
      : {}),
    ...(Array.isArray(replay.conditions) && replay.conditions.length > 0
      ? { conditions: replay.conditions }
      : {}),
    ...(replay.effectUuid ? { effectUuid: replay.effectUuid, effectLabel: replay.effectLabel ?? undefined } : {}),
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

async function persistUpdatedSpellCard(
  message: MessageLikeRecord,
  resolution: SpellCastResolution,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  const msgId = typeof message.id === "string" && message.id.length > 0 ? message.id : null;
  const pf1Flags = message.flags?.["pf1-next"] ?? {};
  const gmPrivacyMode = pf1Flags.gmPrivacyMode !== false;

  const renderTemplate =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTemplate !== "function" || typeof message.update !== "function") {
    return false;
  }

  // Always persist player-safe redacted HTML into the public ChatMessage document FIRST;
  // commit GM snapshot cache ONLY AFTER message.update succeeds so failed updates allow clean retry!
  const publicVm = buildSpellChatCardViewModel(resolution, {
    viewer: gmPrivacyMode ? "player" : "gm",
    gmPrivacyMode,
  });
  const publicHtml = await renderTemplate(SPELL_NEXT_CARD_TEMPLATE, publicVm as unknown as Record<string, unknown>);
  const updatePayload: Record<string, unknown> = { content: publicHtml };
  if (!gmPrivacyMode) {
    updatePayload["flags.pf1-next.resolution"] = resolution;
  }
  try {
    await message.update(updatePayload);
  } catch {
    return false;
  }

  if (runtime.game?.user?.isGM && msgId) {
    await cacheGmSpellSnapshot(msgId, resolution, runtime);
  }
  return true;
}

/**
 * Capture and persist an authoritative cast-time GM spell snapshot immediately when a player
 * client creates a `spell-cast` ChatMessage, capturing hidden/SECRET targets in AoE Regions
 * and freezing NPC defenses in GM's private `pf1.gmAttackSnapshots` store.
 */
export async function captureGmSpellSnapshotOnCreate(
  message: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!runtime.game?.user?.isGM) return false;
  const activeGM = runtime.game.users?.activeGM;
  if (activeGM && activeGM.isSelf === false) return false;

  const msg = message as (MessageLikeRecord & { author?: { id?: string } | string | null; user?: string | null }) | null;
  const messageId = typeof msg?.id === "string" && msg.id.length > 0 ? msg.id : null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!messageId || DELETED_PARENT_IDS.has(messageId) || !pf1Flags || pf1Flags.type !== "spell-cast") {
    return false;
  }
  const authorId = typeof msg?.author === "string" ? msg.author : (msg?.author?.id ?? msg?.user ?? null);
  if (authorId && runtime.game.user.id && authorId === runtime.game.user.id) {
    return false;
  }
  if (findPersistedGmSpellSnapshot(messageId, runtime)) {
    return true;
  }

  const resolution = resolveSpellReplayFromMessage(pf1Flags, runtime);
  if (!resolution || DELETED_PARENT_IDS.has(messageId)) {
    return false;
  }
  return serializeSpellCardMutation(messageId, async () => {
    const persisted = await persistUpdatedSpellCard(msg!, resolution, runtime);
    if (!persisted) {
      await cacheGmSpellSnapshot(messageId, resolution, runtime);
    }
    return true;
  });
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
    resolution = resolveSpellReplayFromMessage(pf1Flags, runtime);
    if (resolution && messageId) {
      cacheGmSpellSnapshot(messageId, resolution, runtime);
    }
  }
  if (!resolution) {
    pruneUnauthorizedChatButtons(htmlRoot, message, runtime);
    return false;
  }

  const gmVm = buildSpellChatCardViewModel(resolution, {
    viewer: "gm",
    gmPrivacyMode: Boolean(pf1Flags.gmPrivacyMode),
  });
  const renderedHtml = await renderTemplate(SPELL_NEXT_CARD_TEMPLATE, gmVm as unknown as Record<string, unknown>);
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

/**
 * Authoritative GM-side socket handler for quiet in-place PC saving throws clicked by
 * non-author players on GM-cast spell cards.
 * - Resolves the stored pending row FIRST and rejects mismatched `targetId` / `targetUuid`.
 * - Verifies target actor ownership strictly against the stored row's actor.
 * - Generates authoritative d20 rolls on the GM client for non-GM senders (ignoring any client-forged dice or bonuses).
 */
export async function handleSpellSaveSocketMessage(
  data: unknown,
  senderId: string | undefined,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  if (!runtime.game?.user?.isGM) return false;
  if (runtime.game.users?.activeGM?.isSelf === false) return false;
  if (!data || typeof data !== "object") return false;
  const msg = data as {
    eventType?: string;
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

  const sender = senderId ? runtime.game.users?.get?.(senderId) : null;
  if (!sender) return false;
  const senderIsGm = Boolean((sender as { isGM?: boolean }).isGM);

  // Validate explicit dice only if provided; non-GM senders ALWAYS use GM-generated rolls below
  if (
    msg.natural !== undefined
    && (typeof msg.natural !== "number" || !Number.isInteger(msg.natural) || msg.natural < 1 || msg.natural > 20)
  ) {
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
    return false;
  }

  const messageId = msg.messageId;
  const requestedTargetId = msg.targetId;
  const requestedTargetUuid = typeof msg.targetUuid === "string" && msg.targetUuid.trim() ? msg.targetUuid.trim() : null;
  const ownerLevel = (globalThis as { CONST?: { DOCUMENT_OWNERSHIP_LEVELS?: { OWNER?: number } } }).CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;

  return serializeSpellCardMutation(messageId, async () => {
    const chatMsg = (runtime.game?.messages?.get?.(messageId)
      ?? readMessageRecords(runtime).find((m) => m.id === messageId)) as MessageLikeRecord | undefined;
    if (!chatMsg) return false;

    const pf1Flags = chatMsg.flags?.["pf1-next"];
    if (!pf1Flags || pf1Flags.type !== "spell-cast") return false;

    const resolution = findPersistedGmSpellSnapshot(messageId, runtime)
      ?? (pf1Flags.resolution && typeof pf1Flags.resolution === "object"
        ? (pf1Flags.resolution as SpellCastResolution)
        : null)
      ?? resolveSpellReplayFromMessage(pf1Flags, runtime);
    if (!resolution) return false;

    // 1. Resolve the stored pending outcome row FIRST; reject any `targetId` / `targetUuid` mismatch!
    const storedOutcome = resolution.outcomes.find((o) => o.targetId === requestedTargetId);
    if (!storedOutcome) return false;
    if (requestedTargetUuid && storedOutcome.targetUuid && storedOutcome.targetUuid !== requestedTargetUuid) {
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

    // 5. Read authoritative save bonus + contextual aura modifiers from GM's actor document
    const saveType = resolution.saveSpec?.type;
    const rawAuthoritative = saveType
      ? targetActor.system?.attributes?.savingThrows?.[saveType]?.total
      : undefined;
    const contextualDelta = saveType
      ? computeContextualSaveDeltaForActor(targetActor, saveType, resolution.spellContext)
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
  });
}

/**
 * Dispatch interactive spell-card actions (`pf1-next-save`, `pf1-next-roll-npc-saves`,
 * `pf1-next-sr`, `pf1-next-apply-all-damage`, `pf1-next-apply-effect`, `pf1-next-template`,
 * `pf1-next-concentration`) and inline enricher actions (`pf1-next-check`, `pf1-next-damage`,
 * `pf1-next-effect`).
 */
export async function handlePF1NextSpellOrEnricherAction(
  payload: ChatActionPayload,
  message: MessageLikeRecord | null,
  runtime: FoundryRuntimeAdapter,
): Promise<ChatActionOutcome> {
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
    let rollingActor: unknown = null;
    if (targetTokenId || targetTokenUuid) {
      const found = resolveTokenByRef(targetTokenId, targetTokenUuid, runtime);
      if (!found?.actor) {
        notify?.warn?.("Target token is no longer on the active scene.");
        return { applied: false, count: 0, staleTarget: true };
      }
      rollingActor = found.actor;
    } else {
      const controlled = runtime.canvas?.tokens?.controlled ?? [];
      const tok = controlled[0] ?? null;
      if (tok?.actor) {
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
        targetTokenId = activeTok?.id ?? activeTok?.document?.id ?? null;
        targetTokenUuid = activeTok?.document?.uuid ?? null;
      }
    }

    if (!rollingActor) {
      notify?.warn?.("Select a token or assign a character before rolling a saving throw.");
      return { applied: false, count: 0 };
    }
    const actorRec = rollingActor as { name?: string; isOwner?: boolean };
    if (actorRec.isOwner === false) {
      notify?.warn?.(`Only the GM or owner can roll saves for ${actorRec.name ?? "this actor"}.`);
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }

    const msgAuthorRaw = (message as { author?: { id?: string } | string | null; user?: string | null } | null)?.author
      ?? (message as { user?: string | null } | null)?.user
      ?? null;
    const msgAuthorId = typeof msgAuthorRaw === "string" ? msgAuthorRaw : (msgAuthorRaw?.id ?? null);
    const canEditCardDirectly = isGM || Boolean(msgAuthorId && runtime.game?.user?.id && msgAuthorId === runtime.game.user.id);

    // Non-author Player rolling on ANY GM-authored spell card (private OR non-private):
    // emit authorized socket request to active GM (GM rolls d20 authoritatively!)
    if (!canEditCardDirectly && msgFlags?.type === "spell-cast" && msgId) {
      if (!targetTokenId) {
        notify?.warn?.("Place or select your character's token on the active scene before rolling this save.");
        return { applied: false, count: 0 };
      }
      const socket = runtime.game?.socket ?? (globalThis as { game?: { socket?: { emit?: (ch: string, d: unknown) => void } } }).game?.socket;
      const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
      socket?.emit?.(channel, {
        eventType: "pf1NextSpellSaveRoll",
        messageId: msgId,
        targetId: targetTokenId,
        targetUuid: targetTokenUuid,
      });
      notify?.info?.(`Saving throw request sent to GM for ${actorRec.name ?? "Target"}.`);
      return { applied: true, count: 1 };
    }

    const resolution = getSpellResolution();
    const contextualDelta = computeContextualSaveDeltaForActor(
      rollingActor,
      saveType,
      resolution?.spellContext ?? (msgFlags?.spellReplay as SpellReplayPayload | undefined)?.spellContext,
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
        const appliedRow = await serializeSpellCardMutation(msgId, async () => {
          const latest = getSpellResolution() ?? resolution;
          const updated = applyTargetSaveRoll(latest, targetTokenId!, natural, {
            ...(persistentNatural !== undefined ? { persistentNatural } : {}),
            saveBonusOverride: saveBonus,
          });
          if (updated === latest) return "already-resolved";
          const ok = await persistUpdatedSpellCard(message, updated, runtime);
          return ok ? "updated" : "persist-failed";
        });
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
    const resolvedCount = await serializeSpellCardMutation(msgId, async () => {
      const resolution = getSpellResolution();
      if (!resolution) return -1;
      const pendingNpcs = resolution.outcomes.filter((o) => o.isNpc && o.sr.overcome && o.save?.status === "pending");
      if (pendingNpcs.length === 0) return 0;
      let updated = resolution;
      for (const npc of pendingNpcs) {
        const nat = await rollD20Natural(runtime);
        const persistNat = resolution.saveSpec?.persistent ? await rollD20Natural(runtime) : undefined;
        updated = applyTargetSaveRoll(updated, npc.targetId, nat, {
          ...(persistNat !== undefined ? { persistentNatural: persistNat } : {}),
        });
      }
      await persistUpdatedSpellCard(message, updated, runtime);
      return pendingNpcs.length;
    });
    if (resolvedCount < 0) {
      notify?.warn?.("Spell card data is unavailable.");
      return { applied: false, count: 0 };
    }
    if (resolvedCount === 0) {
      notify?.info?.("All NPC saves are already resolved.");
      return { applied: false, count: 0 };
    }
    notify?.info?.(`Resolved ${resolvedCount} NPC saving throw(s).`);
    return { applied: true, count: resolvedCount, updatedCard: true };
  }

  // 3. GM Batch Apply All Resolved Spell Damage (serialized with per-target Apply, forwards regen parts & finite pools, keeps hidden receipts private!)
  if (payload.action === "pf1-next-apply-all-damage") {
    if (!isGM) {
      notify?.warn?.("Only the GM can batch-apply spell damage to all targets.");
      return { applied: false, count: 0, unauthorizedCount: 1 };
    }
    const batchResult = await serializeSpellCardMutation(msgId, async () => {
      const resolution = getSpellResolution();
      if (!resolution) {
        return { missing: true, totalAppliedTargets: 0 };
      }
      const gmPrivacyActive = msgFlags?.gmPrivacyMode !== false;
      const publicAppliedMap = (msgFlags?.appliedButtons ?? {}) as Record<string, boolean>;
      const privateAppliedMap = readPrivateAppliedButtons(msgId, runtime);
      const newlyAppliedPublicKeys: Record<string, boolean> = {};
      const newlyAppliedPrivateKeys: Record<string, boolean> = {};
      let totalAppliedTargets = 0;

      for (const outcome of resolution.outcomes) {
        if (outcome.save?.status === "pending" || outcome.sr.status === "pending") continue;
        const drPoolUpdates = (outcome.damage?.poolUpdates ?? [])
          .filter((u) => u.kind === "dr" && Number(u.absorbed ?? 0) > 0) as unknown as readonly Record<string, unknown>[];
        if (outcome.finalHpDamage <= 0 && drPoolUpdates.length === 0) continue;

        const rowKey = buildChatButtonKey({
          action: "pf1-next-apply-target-damage",
          ratio: "1",
          targetUuid: outcome.targetUuid ?? undefined,
          targetId: outcome.targetId,
        });
        if (publicAppliedMap[rowKey] || privateAppliedMap[rowKey]) continue;

        const preMitigatedParts = (outcome.damage?.partBreakdowns ?? [])
          .filter((p) => p.finalDamage > 0)
          .map((p) => ({ damageType: p.damageType, finalAmount: p.finalDamage }));

        const res = await handlePF1NextChatAction(
          {
            action: "pf1-next-apply-target-damage",
            targetId: outcome.targetId,
            targetUuid: outcome.targetUuid,
            attackIndex: null,
            value: outcome.finalHpDamage,
            ratio: 1,
            conditionId: null,
            duration: null,
            ...(preMitigatedParts.length > 0 ? { preMitigatedParts } : {}),
            ...(drPoolUpdates.length > 0 ? { drPoolUpdates } : {}),
          },
          runtime,
        );
        if (res.applied || (res.mitigatedZeroCount ?? 0) > 0) {
          totalAppliedTargets += 1;
          if (gmPrivacyActive && (outcome.hidden || outcome.disposition === "secret")) {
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
      return { missing: false, totalAppliedTargets };
    });

    if (batchResult.missing) {
      notify?.warn?.("Spell damage resolution data is unavailable.");
      return { applied: false, count: 0 };
    }
    if (batchResult.totalAppliedTargets === 0) {
      notify?.info?.("No pending target damage remaining to apply.");
    }
    return { applied: batchResult.totalAppliedTargets > 0, count: batchResult.totalAppliedTargets };
  }

  // 4. Caster Spell Resistance Check (`pf1-next-sr`) — strictly pending targets only!
  if (payload.action === "pf1-next-sr") {
    const resolution = getSpellResolution();
    const replayCaster = (msgFlags?.spellReplay as SpellReplayPayload | undefined)?.caster;
    if (!resolution && typeof replayCaster?.casterLevel !== "number") {
      notify?.warn?.("Only the GM can roll Spell Resistance checks for hidden NPC casters.");
      return { applied: false, count: 0, unauthorizedCount: 1 };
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
        const srState = await serializeSpellCardMutation(msgId, async () => {
          const latest = getSpellResolution() ?? resolution;
          const updated = applyTargetSrRoll(latest, pendingTargetId, nat, { autoResolveSave: false });
          if (updated === latest) return "already-resolved";
          const ok = await persistUpdatedSpellCard(message, updated, runtime);
          return ok ? "updated" : "persist-failed";
        });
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
    const owned = actors.filter((a) => (a as { isOwner?: boolean }).isOwner !== false) as EnricherTargetActor[];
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
    const slugName = uuid.split(".").pop() ?? "Effect";
    const res = await applyToAllTargets(owned, {
      uuid,
      name: String(sourceDoc?.name ?? slugName.charAt(0).toUpperCase() + slugName.slice(1)),
      type: String(sourceDoc?.type ?? "buff"),
      ...(payload.level !== null && payload.level !== undefined ? { level: payload.level } : {}),
      ...(sourceDoc?.system && typeof sourceDoc.system === "object"
        ? { system: sourceDoc.system as Record<string, unknown> }
        : {}),
    });
    if (res.appliedCount > 0) {
      notify?.info?.(`Applied ${String(sourceDoc?.name ?? slugName)} to ${res.appliedCount} target(s).`);
    } else {
      notify?.warn?.(`Could not apply ${String(sourceDoc?.name ?? slugName)} to any target.`);
    }
    return { applied: res.appliedCount > 0, count: res.appliedCount };
  }

  // 6. Re-place AoE Template / Inline `@Template[type:burst|distance:20]`
  if (payload.action === "pf1-next-template") {
    const placeRegion = runtime.canvas?.regions?.placeRegion;
    if (!runtime.canvas?.scene || typeof placeRegion !== "function") {
      notify?.warn?.("An active scene is required to place a template.");
      return { applied: false, count: 0 };
    }
    const tplType = payload.templateType ?? "burst";
    const distanceFt = Math.max(5, Number(payload.distance ?? 20) || 20);
    const pxPerFt = Number(runtime.canvas.dimensions?.distancePixels ?? 20) || 20;
    const gridDistFt = Number(runtime.canvas.grid?.distance ?? runtime.canvas.dimensions?.distance ?? 5) || 5;
    const lineWidthPx = Math.max(1, Math.round(gridDistFt * pxPerFt));
    const radiusPx = distanceFt * pxPerFt;
    const shape: Record<string, unknown> = tplType === "cone"
      ? { type: "cone", x: 0, y: 0, radius: radiusPx, angle: runtime.canvas.grid?.isHexagonal ? 60 : 90, rotation: 0 }
      : (tplType === "line" || tplType === "ray"
          ? { type: "line", x: 0, y: 0, length: radiusPx, width: lineWidthPx, rotation: 0 }
          : (tplType === "rect" || tplType === "rectangle"
              ? { type: "rectangle", x: 0, y: 0, width: radiusPx, height: radiusPx }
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
    const ownedCaster = resolvedCaster && (resolvedCaster as { isOwner?: boolean }).isOwner !== false
      ? resolvedCaster
      : null;
    const ownedControlled = controlled && (controlled as { isOwner?: boolean }).isOwner !== false
      ? controlled
      : null;
    const actor = ownedCaster ?? ownedControlled;
    if (!actor) {
      notify?.warn?.("Select the caster's token before rolling Concentration.");
      return { applied: false, count: 0 };
    }
    const spellLevel = Number((msgFlags?.spellReplay as SpellReplayPayload | undefined)?.spellLevel ?? 1);
    const dc = payload.dc ?? computeConcentrationDC({ situation, spellLevel }).dc;
    const nat = await rollD20Natural(runtime);
    const actorRec = actor as {
      items?: Iterable<{ type?: string; system?: { concentration?: { total?: number }; cl?: { total?: number } } }>;
      system?: { attributes?: { spells?: { spellbooks?: Record<string, { concentration?: { total?: number } }> } } };
    };
    const spellcastingItemConc = Array.from(actorRec.items ?? [])
      .find((i) => i?.type === "spellcasting" && typeof i.system?.concentration?.total === "number")
      ?.system?.concentration?.total;
    const spellbooks = actorRec.system?.attributes?.spells?.spellbooks;
    const legacyConc = spellbooks?.primary?.concentration?.total
      ?? (spellbooks ? Object.values(spellbooks).find((b) => typeof b?.concentration?.total === "number")?.concentration?.total : undefined);
    const concBonus = Math.trunc(Number(spellcastingItemConc ?? legacyConc ?? 0) || 0);
    const total = nat + concBonus;
    const passed = total >= dc;
    notify?.info?.(`Concentration (${situation}): ${total} (d20 ${nat} ${concBonus >= 0 ? "+" : ""}${concBonus}) vs DC ${dc} — ${passed ? "Success" : "Spell Lost"}.`);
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
    const owned = targets.filter((a) => (a as { isOwner?: boolean }).isOwner !== false);
    if (owned.length === 0) {
      notify?.warn?.("Only the GM or owner can roll checks for selected tokens.");
      return { applied: false, count: 0, unauthorizedCount: targets.length };
    }
    const isSave = checkType === "fort" || checkType === "ref" || checkType === "will";
    const summaries: string[] = [];
    for (const actor of owned) {
      const actorRec = actor as {
        name?: string;
        setCondition?: (id: string, enabled: boolean) => Promise<unknown>;
        setConditions?: (map: Record<string, boolean>) => Promise<unknown>;
        system?: { skills?: Record<string, { mod?: number }>; abilities?: Record<string, { mod?: number }> };
      };
      const nat = await rollD20Natural(runtime);
      const mod = isSave
        ? getActorSaveBonus(actor, checkType)
        : Number(actorRec.system?.skills?.[checkType]?.mod ?? actorRec.system?.abilities?.[checkType]?.mod ?? 0) || 0;
      const total = nat + mod;
      const passed = payload.dc !== null && payload.dc !== undefined
        ? (isSave ? (nat === 20 || (nat !== 1 && total >= payload.dc)) : total >= payload.dc)
        : null;
      let outcomeExtra = "";
      if (passed === true && payload.checkAction === "stabilize") {
        if (typeof actorRec.setConditions === "function") {
          await actorRec.setConditions({ dying: false, stable: true });
        } else if (typeof actorRec.setCondition === "function") {
          await actorRec.setCondition("dying", false);
          await actorRec.setCondition("stable", true);
        }
        outcomeExtra = " — Stabilized";
      } else if (passed === true && payload.checkAction === "extinguish") {
        if (typeof actorRec.setCondition === "function") {
          await actorRec.setCondition("burning", false);
        }
        outcomeExtra = " — Flames Extinguished";
      }
      const dcNote = payload.dc !== null && payload.dc !== undefined
        ? ` vs DC ${payload.dc} (${passed ? "Pass" : "Fail"}${outcomeExtra})`
        : "";
      summaries.push(`${actorRec.name ?? "Actor"}: ${total}${dcNote}`);
    }
    notify?.info?.(`${checkType.toUpperCase()} — ${summaries.join("; ")}`);
    return { applied: true, count: owned.length };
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
    if (actorRec.isOwner === false) {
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
      const content = typeof renderTpl === "function"
        ? await renderTpl(DAMAGE_NEXT_CARD_TEMPLATE, {
            title: parsed?.label ?? formula,
            subtitle: "Inline Damage",
            total,
            headline,
            instances: rolledInstances,
          })
        : `<div class="pf1-next-card"><strong>${headline}</strong> <button type="button" data-action="applyDamageNext" data-value="${total}" data-ratio="1">Apply</button></div>`;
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
      if (targetActor.isOwner === false) continue;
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

function adaptFoundryActorToCharacterSheetInput(actor: Record<string, unknown>): PrepareCharacterSheetInput {
  const sys = (actor.system ?? {}) as Record<string, unknown>;
  const attrs = (sys.attributes ?? {}) as Record<string, unknown>;
  const details = (sys.details ?? {}) as Record<string, unknown>;
  const abilitiesRaw = (sys.abilities ?? {}) as Record<string, { total?: number; mod?: number; damage?: number }>;
  const ac = (attrs.ac ?? {}) as Record<string, { total?: number }>;
  const saves = (attrs.savingThrows ?? {}) as Record<string, { total?: number }>;
  const hp = (attrs.hp ?? {}) as { value?: number; max?: number; temp?: number; nonlethal?: number };
  const xp = (details.xp ?? {}) as { value?: number; max?: number };
  const speed = (attrs.speed ?? {}) as { land?: { total?: number } };
  const abilityKeys = ["str", "dex", "con", "int", "wis", "cha"] as const;

  const abilities: SheetAbilityInput[] = abilityKeys.map((key) => {
    const entry = abilitiesRaw[key];
    return {
      key,
      labelShort: key.toUpperCase(),
      total: Number(entry?.total ?? 10),
      mod: Number(entry?.mod ?? 0),
      damaged: Number(entry?.damage ?? 0) > 0,
    };
  });

  const levelObj = (details.level ?? {}) as { value?: number };
  const bab = Number((attrs.bab as { total?: number } | undefined)?.total ?? 0);
  const strMod = abilities[0]?.mod ?? 0;
  const dexMod = abilities[1]?.mod ?? 0;

  return {
    name: String(actor.name ?? "Unnamed Character"),
    portraitImg: typeof actor.img === "string" ? actor.img : null,
    raceName: String((details.race as { name?: string } | undefined)?.name ?? "Unknown"),
    classSummary: String(details.classSummary ?? "Adventurer"),
    level: Number(levelObj.value ?? 1),
    alignment: String(details.alignment ?? "Neutral"),
    deity: typeof details.deity === "string" ? details.deity : null,
    speedLandFt: Number(speed.land?.total ?? 30),
    xpCurrent: typeof xp.value === "number" ? xp.value : null,
    xpMax: typeof xp.max === "number" ? xp.max : null,
    hpCurrent: Number(hp.value ?? 0),
    hpMax: Number(hp.max ?? 1),
    hpTemp: Number(hp.temp ?? 0),
    hpNonlethal: Number(hp.nonlethal ?? 0),
    ac: Number(ac.normal?.total ?? 10),
    acTouch: Number(ac.touch?.total ?? 10),
    acFlatFooted: Number(ac.flatFooted?.total ?? 10),
    fort: Number(saves.fort?.total ?? 0),
    ref: Number(saves.ref?.total ?? 0),
    will: Number(saves.will?.total ?? 0),
    initiative: Number((attrs.init as { total?: number } | undefined)?.total ?? dexMod),
    bab,
    cmb: Number((attrs.cmb as { total?: number } | undefined)?.total ?? bab + strMod),
    cmd: Number((attrs.cmd as { total?: number } | undefined)?.total ?? 10 + bab + strMod + dexMod),
    cmdFlatFooted: Number(
      (attrs.cmd as { flatFootedTotal?: number } | undefined)?.flatFootedTotal ?? 10 + bab + strMod,
    ),
    meleeAttackBonus: bab + strMod,
    rangedAttackBonus: bab + dexMod,
    abilities,
    skills: [],
  };
}

function createNextCharacterSheetClass(runtime: FoundryRuntimeAdapter): unknown | null {
  const mixin = runtime.foundry?.applications?.api?.HandlebarsApplicationMixin;
  const baseSheet = runtime.foundry?.applications?.sheets?.ActorSheet;
  if (typeof mixin !== "function" || typeof baseSheet !== "function") {
    return null;
  }

  const MixedBase = mixin(baseSheet) as new (...args: unknown[]) => {
    document?: Record<string, unknown>;
  };

  return class PF1NextCharacterSheet extends MixedBase {
    static DEFAULT_OPTIONS = {
      id: `${CHARACTER_SHEET_APP_CONFIG.id}-{id}`,
      classes: ["pf1", "pf1-next", ...CHARACTER_SHEET_APP_CONFIG.classes, "sheet"],
      position: {
        width: CHARACTER_SHEET_APP_CONFIG.defaultWidth,
        height: CHARACTER_SHEET_APP_CONFIG.defaultHeight,
      },
      window: { resizable: true },
    };

    static PARTS = {
      body: {
        template: CHARACTER_SHEET_TEMPLATE,
      },
    };

    async _prepareContext(): Promise<Record<string, unknown>> {
      const actor = this.document;
      if (!actor) return {};
      return prepareCharacterSheetContext(
        adaptFoundryActorToCharacterSheetInput(actor),
      ) as unknown as Record<string, unknown>;
    }
  };
}

function createCompactNpcSheetClass(runtime: FoundryRuntimeAdapter): unknown | null {
  const mixin = runtime.foundry?.applications?.api?.HandlebarsApplicationMixin;
  const baseSheet = runtime.foundry?.applications?.sheets?.ActorSheet;
  if (typeof mixin !== "function" || typeof baseSheet !== "function") {
    return null;
  }

  const MixedBase = mixin(baseSheet) as new (...args: unknown[]) => {
    document?: PrepareNpcCompactContextInput["actor"];
  };

  return class NPCCompactSheetPF extends MixedBase {
    static DEFAULT_OPTIONS = {
      id: "pf1-next-npc-compact-{id}",
      classes: ["pf1", "pf1-next", "npc-compact", "sheet"],
      position: { width: 620, height: 700 },
      window: { resizable: true },
    };

    static PARTS = {
      body: {
        template: NPC_COMPACT_TEMPLATE,
      },
    };

    async _prepareContext(): Promise<Record<string, unknown>> {
      const actor = this.document;
      if (!actor) return {};
      return prepareNpcCompactContext({ actor }) as unknown as Record<string, unknown>;
    }
  };
}

function buildChatButtonKey(dataset: Record<string, string | undefined>): string {
  const action = dataset.action ?? "";
  const slot = dataset.clustered === "true" ? "clustered" : (dataset.attackIndex ?? "");
  const ratio = dataset.ratio ?? "1";
  const cond = dataset.conditionId ?? dataset.condition ?? "";
  const target = dataset.targetUuid || dataset.targetId || "";
  return `${action}:${slot}:${ratio}:${cond}:${target}`;
}

function markChatButtonApplied(btn: {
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

function restoreAppliedChatButtons(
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
 * Register PF1e-Next Foundry v14 runtime hooks, enrichers, templates, and optional
 * sheets without breaking upstream `pf1` compatibility.
 */
export function registerPF1NextRuntime(
  adapter?: Partial<FoundryRuntimeAdapter>,
): PF1NextRuntimeRegistrationResult {
  const g = globalThis as Record<string, unknown>;
  // Dynamic getters so hooks registered during `Hooks.once("init")` always read live post-`ready`
  // Foundry globals (`canvas`, `game`, `ui`, `ChatMessage`, `fromUuidSync`) instead of `undefined`!
  const runtime: FoundryRuntimeAdapter = {
    systemId: adapter?.systemId ?? "pf1-next",
    get CONFIG() {
      return adapter?.CONFIG ?? (g.CONFIG as FoundryRuntimeAdapter["CONFIG"]);
    },
    get Hooks() {
      return adapter?.Hooks ?? (g.Hooks as FoundryRuntimeAdapter["Hooks"]);
    },
    get foundry() {
      return adapter?.foundry ?? (g.foundry as FoundryRuntimeAdapter["foundry"]);
    },
    get Actor() {
      return adapter?.Actor ?? g.Actor;
    },
    get ChatMessage() {
      return adapter?.ChatMessage ?? (g.ChatMessage as FoundryRuntimeAdapter["ChatMessage"]);
    },
    get Roll() {
      return adapter?.Roll ?? (g.Roll as FoundryRuntimeAdapter["Roll"]);
    },
    get fromUuid() {
      return adapter?.fromUuid ?? (g.fromUuid as FoundryRuntimeAdapter["fromUuid"]);
    },
    get fromUuidSync() {
      return adapter?.fromUuidSync ?? (g.fromUuidSync as FoundryRuntimeAdapter["fromUuidSync"]);
    },
    get game() {
      return adapter?.game ?? (g.game as FoundryRuntimeAdapter["game"]);
    },
    get ui() {
      return adapter?.ui ?? (g.ui as FoundryRuntimeAdapter["ui"]);
    },
    get canvas() {
      return adapter?.canvas ?? (g.canvas as FoundryRuntimeAdapter["canvas"]);
    },
  };

  // 1. Preload Handlebars templates when available
  const loadTemplates = runtime.foundry?.applications?.handlebars?.loadTemplates;
  if (typeof loadTemplates === "function") {
    void loadTemplates(PF1_NEXT_TEMPLATE_PATHS);
  }

  // 2. Register PF1e-Next inline enrichers alongside upstream enrichers
  const enricherIds: string[] = [];
  if (Array.isArray(runtime.CONFIG?.TextEditor?.enrichers)) {
    const getGmPrivacyMode = (): boolean => isGmPrivacyEnforced(runtime);
    const entry = createPF1NextTextEnricher(getGmPrivacyMode);
    if (!runtime.CONFIG.TextEditor.enrichers.some((e) => e.id === entry.id)) {
      runtime.CONFIG.TextEditor.enrichers.unshift(entry);
    }
    enricherIds.push(entry.id);
  }

  // 3. Register optional PF1e-Next Summary Preview & Compact NPC Sheets (distinct from default Alt Character Sheet)
  let registeredCharacterSheet = false;
  let registeredNpcSheet = false;
  const sheetConfig = runtime.foundry?.applications?.apps?.DocumentSheetConfig;
  const characterSheetClass = createNextCharacterSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && characterSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, characterSheetClass, {
      types: ["character"],
      makeDefault: false,
      label: "PF1e-Next Read-Only Summary Card",
    });
    registeredCharacterSheet = true;
  }
  const npcSheetClass = createCompactNpcSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && npcSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, npcSheetClass, {
      types: ["npc"],
      makeDefault: false,
      label: "PF1e-Next Compact NPC Statblock",
    });
    registeredNpcSheet = true;
  }

  const bindSystemSocket = (): void => {
    const sock = runtime.game?.socket;
    if (!sock || typeof sock.on !== "function" || BOUND_SOCKETS.has(sock)) return;
    BOUND_SOCKETS.add(sock);
    const channel = `system.${runtime.game?.system?.id ?? runtime.systemId}`;
    sock.on(channel, (payload: unknown, senderId?: string) => {
      void handleSpellSaveSocketMessage(payload, senderId, runtime);
    });
  };
  bindSystemSocket();

  // 4. Attach PF1e-Next cast/attack-time GM snapshot capture, per-viewer privacy hydration, & interactive chat-card delegation
  let registeredChatHook = false;
  if (typeof runtime.Hooks?.on === "function") {
    runtime.Hooks.on("ready", () => {
      bindSystemSocket();
    });

    // Capture authoritative attack/spell-time GM snapshot immediately when ANY client creates a PF1e-Next card
    // so player-authored rolls freeze target defenses before the GM even renders or scrolls chat!
    runtime.Hooks.on("createChatMessage", (message: unknown) => {
      void captureGmAttackSnapshotOnCreate(message, runtime);
      void captureGmSpellSnapshotOnCreate(message, runtime);
    });

    runtime.Hooks.on("renderChatMessageHTML", (message: unknown, html: unknown) => {
      const root = html as {
        addEventListener?: (ev: string, cb: (e: Event) => void) => void;
        dataset?: Record<string, string | undefined>;
        hidden?: boolean;
        style?: { display?: string };
      } | null;
      if (!root) return;

      // Hide GM-only whispered companion snapshot messages cleanly so they add zero visual chat clutter
      const rawFlags = (message as { flags?: Record<string, Record<string, unknown> | undefined> } | null)?.flags?.["pf1-next"];
      if (rawFlags?.type === "gm-snapshot") {
        root.hidden = true;
        if (root.style) root.style.display = "none";
        return;
      }

      if (typeof root.addEventListener !== "function") return;

      // Hydrate strike & spell cards dynamically for GM clients, prune unauthorized buttons, & restore durable Applied ✓ state
      void hydrateNextCardForViewer(message, root, runtime).then(() => {
        restoreAppliedChatButtons(root, message, runtime);
      });
      pruneUnauthorizedChatButtons(root, message, runtime);
      restoreAppliedChatButtons(root, message, runtime);

      if (root.dataset?.pf1NextBound === "true") return;
      if (root.dataset) root.dataset.pf1NextBound = "true";

      const SPELL_OR_ENRICHER_ACTIONS = new Set([
        "pf1-next-save",
        "pf1-next-roll-npc-saves",
        "pf1-next-apply-all-damage",
        "pf1-next-sr",
        "pf1-next-apply-effect",
        "pf1-next-effect",
        "pf1-next-template",
        "pf1-next-concentration",
        "pf1-next-check",
        "pf1-next-confused",
        "pf1-next-damage",
        "pf1-next-stop-bleed",
      ]);

      root.addEventListener("click", (event: Event) => {
        const target = event.target as {
          closest?: (sel: string) => {
            dataset?: Record<string, string | undefined>;
            disabled?: boolean;
            textContent?: string | null;
            classList?: { add?: (cls: string) => void };
            querySelector?: (sel: string) => { textContent?: string | null } | null;
          } | null;
        } | null;
        const btn = target?.closest?.("[data-action]");
        if (!btn?.dataset || btn.dataset.pf1Busy === "true" || btn.disabled) return;
        const basePayload = extractChatActionPayload(btn.dataset);
        if (!basePayload) return;

        if (SPELL_OR_ENRICHER_ACTIONS.has(basePayload.action)) {
          event.preventDefault();
          const msgObj = message as (MessageLikeRecord & {
            setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
          }) | null;
          const btnKey = buildChatButtonKey(btn.dataset);
          const runSpellAction = async (): Promise<void> => {
            try {
              const res = await handlePF1NextSpellOrEnricherAction(basePayload, msgObj, runtime);
              if (
                basePayload.action === "pf1-next-apply-all-damage"
                && res.applied
              ) {
                markChatButtonApplied(btn);
                if (msgObj && typeof msgObj.setFlag === "function") {
                  try {
                    const existingMap = (msgObj.flags?.["pf1-next"]?.appliedButtons ?? {}) as Record<string, boolean>;
                    await msgObj.setFlag("pf1-next", "appliedButtons", { ...existingMap, [btnKey]: true });
                  } catch {
                    // Non-fatal
                  }
                }
              }
            } catch (err) {
              const notifyObj = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
              const msg = err instanceof Error ? err.message : "unexpected error";
              notifyObj?.error?.(`Spell card action failed: ${msg}`);
            }
          };
          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runSpellAction().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
          return;
        }

        if (
          basePayload.action === "applyDamageNext" ||
          basePayload.action === "applyConditionNext" ||
          basePayload.action === "pf1-next-apply-damage" ||
          basePayload.action === "pf1-next-apply-target-damage"
        ) {
          event.preventDefault();
          const msgObj = message as {
            id?: string;
            flags?: Record<string, Record<string, unknown> | undefined>;
            update?: (data: Record<string, unknown>) => Promise<unknown>;
            setFlag?: (scope: string, key: string, value: unknown) => Promise<unknown>;
          } | null;
          const msgFlags = msgObj?.flags?.["pf1-next"];
          const pendingAt = Number(msgFlags?.ammoCommitPendingAt ?? 0);
          const canGmOverrideStalePending = Boolean(runtime.game?.user?.isGM)
            && msgFlags?.ammoCommitPending === true
            && Number.isFinite(pendingAt)
            && pendingAt > 0
            && (Date.now() - pendingAt) >= 30_000;
          if (msgFlags?.ammoCommitPending === true && !canGmOverrideStalePending) {
            runtime.ui?.notifications?.warn?.("Ammunition debit is still completing — wait a moment and try again.");
            return;
          }
          if (msgFlags?.ammoCommitFailed === true) {
            runtime.ui?.notifications?.warn?.("Attack was cancelled because ammunition debit failed.");
            return;
          }
          const rawInstancesByAttack = msgFlags?.rawDamageInstancesByAttack as
            | Record<string, readonly Record<string, unknown>[]>
            | undefined;
          const damageOnlyInstances = Array.isArray(msgFlags?.damageInstances)
            ? (msgFlags.damageInstances as readonly Record<string, unknown>[])
            : undefined;
          const spellRawInstances = Array.isArray(msgFlags?.rawDamageParts)
            ? (msgFlags.rawDamageParts as readonly Record<string, unknown>[])
            : undefined;
          let typedInstances =
            damageOnlyInstances
            ?? (basePayload.attackIndex !== null ? rawInstancesByAttack?.[String(basePayload.attackIndex)] : undefined)
            ?? spellRawInstances;

          // Aggregate all hit instances for Clustered Shots buttons (preferring explicit `clustered` key)
          if (!typedInstances && btn.dataset.clustered === "true" && rawInstancesByAttack) {
            if (Array.isArray(rawInstancesByAttack.clustered) && rawInstancesByAttack.clustered.length > 0) {
              typedInstances = rawInstancesByAttack.clustered;
            } else {
              const aggregated: Record<string, unknown>[] = [];
              for (const list of Object.values(rawInstancesByAttack)) {
                if (Array.isArray(list)) aggregated.push(...list);
              }
              if (aggregated.length > 0) typedInstances = aggregated;
            }
          }

          // CRITICAL DEFENSE INTEGRITY: Only skip re-running target DR/ER on a same-target ratio-1 button
          // when the rendered button actually holds PRE-MITIGATED damage (`data-pre-mitigated="true"`, or
          // viewer is GM / gmPrivacyMode === false). Under gmPrivacyMode: true, a player's own PC card holds
          // RAW damage (`data-pre-mitigated="false"`), so Apply MUST run raw typedInstances through ActorPF#applyDamage!
          const buttonHoldsPreMitigatedDamage =
            btn.dataset.preMitigated === "true"
            || (
              btn.dataset.preMitigated === undefined
              && (Boolean(runtime.game?.user?.isGM) || msgFlags?.gmPrivacyMode === false)
            );
          const sameTargetAlreadyMitigated =
            (
              msgFlags?.type === "strike-attack"
              && buttonHoldsPreMitigatedDamage
              && Boolean(msgFlags?.targetTokenId)
              && !msgFlags?.outOfReach
              && basePayload.ratio === 1
              && (!basePayload.targetId || basePayload.targetId === String(msgFlags.targetTokenId))
            )
            || (
              msgFlags?.type === "spell-cast"
              && basePayload.action === "pf1-next-apply-target-damage"
              && btn.dataset.preMitigated === "true"
              && basePayload.ratio === 1
            );

          const useTypedDefenses = Boolean(typedInstances && typedInstances.length > 0 && !sameTargetAlreadyMitigated);
          const rawInstancesTotal = useTypedDefenses && typedInstances
            ? typedInstances.reduce((sum, inst) => sum + Math.max(0, Number(inst?.amount ?? inst?.value ?? 0)), 0)
            : null;

          // When the GM clicks Apply on a pre-mitigated strike OR spell card, forward finite DR pool updates
          // (e.g., Stoneskin) AND positive resolved damage parts (for Troll Regeneration suppression)!
          let preMitigatedDrPoolUpdates: readonly Record<string, unknown>[] | undefined;
          let preMitigatedParts: readonly { readonly damageType: string; readonly finalAmount: number }[] | undefined;
          let targetOutcomeIsHiddenOrSecret = false;
          const clickedMsgId = typeof msgObj?.id === "string" && msgObj.id.length > 0 ? msgObj.id : null;
          if (sameTargetAlreadyMitigated && msgFlags?.type === "strike-attack" && basePayload.action !== "applyConditionNext") {
            const resSource =
              (msgFlags?.resolution && typeof msgFlags.resolution === "object"
                ? (msgFlags.resolution as FullAttackResolutionResult)
                : null)
              ?? (runtime.game?.user?.isGM ? findPersistedGmSnapshot(clickedMsgId, runtime)?.resolution ?? null : null);
            if (resSource) {
              let updates: readonly { readonly kind?: string; readonly absorbed?: number }[] = [];
              if (btn.dataset.clustered === "true") {
                updates = resSource.clusteredDamage?.poolUpdates ?? [];
              } else if (basePayload.attackIndex !== null) {
                const atk = resSource.attacks.find((a) => a.index === basePayload.attackIndex)
                  ?? resSource.attacks[basePayload.attackIndex];
                if (atk) {
                  updates = [
                    ...(atk.damage?.poolUpdates ?? []),
                    ...(atk.manyshotSecondaryDamage?.poolUpdates ?? []),
                  ];
                }
              }
              const drOnly = updates.filter((u) => u?.kind === "dr" && Number(u.absorbed ?? 0) > 0);
              if (drOnly.length > 0) {
                preMitigatedDrPoolUpdates = drOnly as unknown as readonly Record<string, unknown>[];
              }
            }
          } else if (msgFlags?.type === "spell-cast" && basePayload.action === "pf1-next-apply-target-damage") {
            const spellRes =
              (runtime.game?.user?.isGM ? findPersistedGmSpellSnapshot(clickedMsgId, runtime) : null)
              ?? (msgFlags?.resolution && typeof msgFlags.resolution === "object"
                ? (msgFlags.resolution as SpellCastResolution)
                : null);
            const matchedOutcome = spellRes?.outcomes.find(
              (o) =>
                (basePayload.targetId && o.targetId === basePayload.targetId)
                || (basePayload.targetUuid && o.targetUuid === basePayload.targetUuid),
            );
            if (matchedOutcome) {
              targetOutcomeIsHiddenOrSecret = Boolean(matchedOutcome.hidden || matchedOutcome.disposition === "secret");
              if (sameTargetAlreadyMitigated) {
                const drOnly = (matchedOutcome.damage?.poolUpdates ?? [])
                  .filter((u) => u.kind === "dr" && Number(u.absorbed ?? 0) > 0);
                if (drOnly.length > 0) {
                  preMitigatedDrPoolUpdates = drOnly as unknown as readonly Record<string, unknown>[];
                }
                const parts = (matchedOutcome.damage?.partBreakdowns ?? [])
                  .filter((p) => p.finalDamage > 0)
                  .map((p) => ({ damageType: p.damageType, finalAmount: p.finalDamage }));
                if (parts.length > 0) {
                  preMitigatedParts = parts;
                }
              }
            }
          }

          const payload: ChatActionPayload = {
            ...basePayload,
            ...(msgFlags?.type === "spell-cast" ? { isSpellOrSupernatural: true } : {}),
            ...(useTypedDefenses && typedInstances
              ? {
                  value: rawInstancesTotal !== null && rawInstancesTotal > 0 ? rawInstancesTotal : basePayload.value,
                  damageInstances: typedInstances,
                  resolveDefenses: true,
                }
              : {
                  ...(preMitigatedDrPoolUpdates ? { drPoolUpdates: preMitigatedDrPoolUpdates } : {}),
                  ...(preMitigatedParts ? { preMitigatedParts } : {}),
                }),
          };

          const btnKey = buildChatButtonKey(btn.dataset);
          const executeRowAction = async (): Promise<void> => {
            const confirmFn =
              runtime.foundry?.applications?.api?.DialogV2?.confirm
              ?? (globalThis as { foundry?: { applications?: { api?: { DialogV2?: { confirm?: (o: Record<string, unknown>) => Promise<boolean> } } } } }).foundry?.applications?.api?.DialogV2?.confirm;
            if (canGmOverrideStalePending) {
              if (typeof confirmFn === "function") {
                const overrideOk = await confirmFn({
                  window: { title: "Override Pending Ammunition?" },
                  content: "<p>Ammunition debit has been pending for over 30 seconds. Override and apply this card anyway?</p>",
                });
                if (!overrideOk) return;
              }
              if (msgObj && typeof msgObj.update === "function") {
                try {
                  await msgObj.update({ "flags.pf1-next.ammoCommitPending": false });
                } catch {
                  if (msgFlags) msgFlags.ammoCommitPending = false;
                }
              } else if (msgObj && typeof msgObj.setFlag === "function") {
                try {
                  await msgObj.setFlag("pf1-next", "ammoCommitPending", false);
                } catch {
                  if (msgFlags) msgFlags.ammoCommitPending = false;
                }
              } else if (msgFlags) {
                msgFlags.ammoCommitPending = false;
              }
            }
            const existingPublicApplied = (msgFlags?.appliedButtons ?? {}) as Record<string, boolean>;
            const existingPrivateApplied = runtime.game?.user?.isGM ? readPrivateAppliedButtons(clickedMsgId, runtime) : {};
            const alreadyApplied =
              btn.dataset?.pf1Applied === "true"
              || Boolean(existingPublicApplied[btnKey])
              || Boolean(existingPrivateApplied[btnKey]);
            if (alreadyApplied) {
              if (typeof confirmFn === "function") {
                const again = await confirmFn({
                  window: { title: "Apply Again?" },
                  content: "<p>This chat card action was already applied. Apply it again?</p>",
                });
                if (!again) return;
              }
            }
            const res = await handlePF1NextChatAction(payload, runtime);
            if (res.applied || (res.mitigatedZeroCount ?? 0) > 0) {
              markChatButtonApplied(btn);
              // Persist applied state durably; keep hidden/SECRET target receipts strictly in GM private store!
              const storePrivately = msgFlags?.type === "spell-cast"
                && msgFlags?.gmPrivacyMode !== false
                && targetOutcomeIsHiddenOrSecret;
              if (storePrivately) {
                await recordPrivateAppliedButtons(clickedMsgId, { [btnKey]: true }, runtime);
              } else if (msgObj && typeof msgObj.setFlag === "function") {
                try {
                  const nextMap = { ...existingPublicApplied, [btnKey]: true };
                  await msgObj.setFlag("pf1-next", "appliedButtons", nextMap);
                } catch {
                  // Non-author players without message-update rights still retain DOM session protection
                }
              }
            }
          };
          const runAction = (): Promise<void> =>
            msgFlags?.type === "spell-cast"
              ? serializeSpellCardMutation(clickedMsgId, executeRowAction)
              : executeRowAction();

          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void runAction().finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
        }
      });
    });

    // Automatically remove hidden `gm-snapshot` companion messages when their parent attack card is deleted,
    // and clear reverse index mappings cleanly if a companion message itself is deleted.
    runtime.Hooks.on("deleteChatMessage", (deletedMsg: unknown) => {
      const del = deletedMsg as { id?: string; flags?: Record<string, Record<string, unknown> | undefined> } | null;
      const delId = typeof del?.id === "string" ? del.id : null;
      gmSnapshotIndexSignature = "";
      if (!delId) return;

      const delFlags = del?.flags?.["pf1-next"];
      if (delFlags?.type === "gm-snapshot") {
        const parentId = typeof delFlags.parentMessageId === "string" ? delFlags.parentMessageId : null;
        if (parentId) {
          GM_SNAPSHOT_COMPANION_IDS.delete(parentId);
        }
        for (const [pId, cId] of Array.from(GM_SNAPSHOT_COMPANION_IDS.entries())) {
          if (cId === delId) GM_SNAPSHOT_COMPANION_IDS.delete(pId);
        }
        return;
      }

      // Reuse in-flight-aware discard so delayed companion creation cannot survive parent deletion
      void discardGmAttackSnapshot(delId, runtime);
    });
    registeredChatHook = true;
  }

  return {
    registered: true,
    templateCount: PF1_NEXT_TEMPLATE_PATHS.length,
    enricherIds,
    registeredCharacterSheet,
    registeredNpcSheet,
    registeredChatHook,
  };
}
