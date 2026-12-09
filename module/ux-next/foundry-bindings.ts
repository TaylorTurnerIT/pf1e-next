/**
 * PF1e-Next Foundry VTT v14 Runtime Bindings (`module/ux-next/foundry-bindings.ts`).
 *
 * Bridges PF1e-Next pure-TS modules into Foundry VTT v14 `init` / `renderChatMessageHTML`
 * hooks with zero top-level Foundry globals so Vitest can verify all bindings headlessly.
 */

import {
  parseEnricher,
  renderEnricherHtml,
  applyToAllTargets,
  type EnricherTargetActor,
} from "../chat/next-enrichers";
import {
  buildAttackChatCardContext,
  type FullAttackResolutionResult,
} from "../combat-next/action-resolver";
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
  "systems/pf1-next/templates/chat/spell-next-card.hbs",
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
  readonly fromUuidSync?: (uuid: string) => unknown;
  readonly game?: {
    user?: { isGM?: boolean; targets?: Iterable<{ id?: string; uuid?: string; actor?: unknown; document?: { uuid?: string } }> };
    settings?: { get?: (scope: string, key: string) => unknown };
    actors?: { get?: (id: string) => unknown };
  };
  readonly ui?: {
    notifications?: {
      info?: (msg: string) => unknown;
      warn?: (msg: string) => unknown;
    };
  };
  readonly canvas?: {
    tokens?: {
      get?: (id: string) => { id?: string; actor?: unknown; document?: { uuid?: string } } | undefined;
      controlled?: Array<{ id?: string; actor?: unknown; document?: { uuid?: string } }>;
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

const NEXT_ENRICHER_PATTERN = /@(Check|Damage|Effect|Template)\[([^\]]+)\](?:\{([^}]*)\})?/g;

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
}

export interface ChatActionOutcome {
  readonly applied: boolean;
  readonly count: number;
  readonly staleTarget?: boolean;
  readonly unauthorizedCount?: number;
  readonly refusedCount?: number;
}

/**
 * Resolve click action metadata from a PF1e-Next chat card button element.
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

function resolveTargetActors(
  targetId: string | null,
  targetUuid: string | null,
  runtime: FoundryRuntimeAdapter,
): ResolvedTargetResult {
  // Explicit recipient on card: MUST resolve that exact target or fail with staleTarget (never redirect to controlled PC!)
  if (targetUuid || targetId) {
    const resolved: unknown[] = [];
    if (targetUuid) {
      const lookupUuid = runtime.fromUuidSync ?? (globalThis as { fromUuidSync?: (u: string) => unknown }).fromUuidSync;
      const doc = typeof lookupUuid === "function" ? lookupUuid(targetUuid) : null;
      const actor = (doc as { actor?: unknown } | null)?.actor ?? doc;
      if (actor && typeof actor === "object") {
        resolved.push(actor);
      }
    }
    if (resolved.length === 0 && targetId) {
      const tokenActor = runtime.canvas?.tokens?.get?.(targetId)?.actor;
      if (tokenActor) resolved.push(tokenActor);
      else {
        const directActor = runtime.game?.actors?.get?.(targetId);
        if (directActor) resolved.push(directActor);
      }
    }
    return {
      actors: dedupeTargetActors(resolved),
      staleTarget: resolved.length === 0,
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
    if (delta <= 0 && (!payload.damageInstances || payload.damageInstances.length === 0)) {
      notify?.info?.("No damage to apply (0).");
      return { applied: false, count: 0, refusedCount: targets.length };
    }

    let appliedCount = 0;
    let unauthorizedCount = 0;
    let refusedCount = 0;
    const appliedNames: string[] = [];
    const unauthorizedNames: string[] = [];

    for (const actor of targets) {
      const targetActor = actor as {
        name?: string;
        isOwner?: boolean;
        applyDamage?: (amount: number, options?: Record<string, unknown>) => Promise<unknown>;
        update?: (data: Record<string, unknown>) => Promise<unknown>;
        system?: { attributes?: { hp?: { value?: number } } };
      };
      const actorName = String(targetActor.name ?? "Target");

      if (targetActor.isOwner === false) {
        unauthorizedCount += 1;
        unauthorizedNames.push(actorName);
        continue;
      }

      try {
        if (typeof targetActor.applyDamage === "function") {
          const hasTypedInstances = Array.isArray(payload.damageInstances) && payload.damageInstances.length > 0;
          const res = hasTypedInstances
            ? await targetActor.applyDamage(payload.value, {
                ratio: payload.ratio,
                damageInstances: payload.damageInstances,
                resolveDefenses: payload.resolveDefenses !== false,
              })
            : await targetActor.applyDamage(delta);

          if (res === false) {
            refusedCount += 1;
            continue;
          }
          appliedCount += 1;
          appliedNames.push(actorName);
        } else if (typeof targetActor.update === "function") {
          const currentHp = Number(targetActor.system?.attributes?.hp?.value ?? 0);
          await targetActor.update({ "system.attributes.hp.value": currentHp - delta });
          appliedCount += 1;
          appliedNames.push(actorName);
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
      notify?.info?.(`Applied ${delta} damage to ${appliedNames.join(", ")}.`);
    }
    if (unauthorizedCount > 0) {
      notify?.warn?.(`Only the GM or owner can apply damage to ${unauthorizedNames.join(", ")}.`);
    } else if (appliedCount === 0 && refusedCount > 0) {
      notify?.warn?.("Damage was not applied (refused or reduced to 0).");
    }

    return {
      applied: appliedCount > 0,
      count: appliedCount,
      ...(unauthorizedCount > 0 ? { unauthorizedCount } : {}),
      ...(refusedCount > 0 ? { refusedCount } : {}),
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

    let nativeApplied = 0;
    const fallbackTargets: EnricherTargetActor[] = [];
    const appliedNames: string[] = [];

    for (const actor of ownedTargets) {
      const targetActor = actor as {
        name?: string;
        setCondition?: (id: string, enabled: boolean) => Promise<unknown>;
        toggleStatusEffect?: (id: string, options?: Record<string, unknown>) => Promise<unknown>;
      };
      try {
        if (typeof targetActor.setCondition === "function") {
          const res = await targetActor.setCondition(payload.conditionId, true);
          if (res !== false) {
            nativeApplied += 1;
            appliedNames.push(String(targetActor.name ?? "Target"));
            continue;
          }
        } else if (typeof targetActor.toggleStatusEffect === "function") {
          const res = await targetActor.toggleStatusEffect(payload.conditionId, { active: true });
          if (res !== false) {
            nativeApplied += 1;
            appliedNames.push(String(targetActor.name ?? "Target"));
            continue;
          }
        }
        fallbackTargets.push(actor as EnricherTargetActor);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        notify?.warn?.(`Could not apply ${payload.conditionId}: ${msg}`);
      }
    }

    let fallbackApplied = 0;
    if (fallbackTargets.length > 0) {
      const result = await applyToAllTargets(fallbackTargets, {
        uuid: `Compendium.pf1-next.conditions.Item.${payload.conditionId}`,
        name: payload.conditionId,
        type: "buff",
        system: {
          active: true,
          tag: payload.conditionId,
          duration: payload.duration ? { value: payload.duration } : undefined,
        },
      });
      fallbackApplied = result.appliedCount;
    }

    const totalApplied = nativeApplied + fallbackApplied;
    if (totalApplied > 0) {
      const targetList = appliedNames.length > 0 ? appliedNames.join(", ") : `${totalApplied} target(s)`;
      notify?.info?.(`Applied ${payload.conditionId} to ${targetList}.`);
    }
    return {
      applied: totalApplied > 0,
      count: totalApplied,
      ...(unauthorizedNames.length > 0 ? { unauthorizedCount: unauthorizedNames.length } : {}),
    };
  }

  return { applied: false, count: 0 };
}

/**
 * Re-render a PF1e-Next strike chat card dynamically for the current viewer (`game.user.isGM`),
 * guaranteeing that GMs always see Apply buttons & defense math on player rolls while players
 * never see hidden NPC defenses on GM or player rolls.
 */
export async function hydrateAttackCardForViewer(
  message: unknown,
  htmlRoot: unknown,
  runtime: FoundryRuntimeAdapter,
): Promise<boolean> {
  const msg = message as {
    flags?: Record<string, Record<string, unknown> | undefined>;
  } | null;
  const pf1Flags = msg?.flags?.["pf1-next"];
  if (!pf1Flags || pf1Flags.type !== "strike-attack" || !pf1Flags.resolution) {
    return false;
  }

  const renderTemplate =
    runtime.foundry?.applications?.handlebars?.renderTemplate
    ?? (globalThis as { renderTemplate?: (path: string, data: Record<string, unknown>) => Promise<string> }).renderTemplate;
  if (typeof renderTemplate !== "function") return false;

  const isGM = Boolean(runtime.game?.user?.isGM);
  const resolution = pf1Flags.resolution as FullAttackResolutionResult;
  const tacticalBanner = (pf1Flags.tacticalBanner ?? null) as
    | { readonly severity: "ok" | "warning" | "info"; readonly message: string }
    | null;
  const tacticalTags = Array.isArray(pf1Flags.tacticalTags) ? (pf1Flags.tacticalTags as string[]) : [];
  const targetTokenUuid = typeof pf1Flags.targetTokenUuid === "string" ? pf1Flags.targetTokenUuid : null;

  const cardContext = buildAttackChatCardContext(resolution, {
    isGM,
    targetTokenUuid,
    tacticalBanner,
    tacticalTags,
  });

  const renderedHtml = await renderTemplate(ATTACK_NEXT_CARD_TEMPLATE, cardContext as unknown as Record<string, unknown>);
  const container = htmlRoot as {
    querySelector?: (sel: string) => { outerHTML: string } | null;
  } | null;
  const existingCard = container?.querySelector?.(".pf1-next-card");
  if (existingCard) {
    existingCard.outerHTML = renderedHtml;
    return true;
  }
  return false;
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

/**
 * Register PF1e-Next Foundry v14 runtime hooks, enrichers, templates, and optional
 * sheets without breaking upstream `pf1` compatibility.
 */
export function registerPF1NextRuntime(
  adapter?: Partial<FoundryRuntimeAdapter>,
): PF1NextRuntimeRegistrationResult {
  const g = globalThis as Record<string, unknown>;
  const runtime: FoundryRuntimeAdapter = {
    systemId: adapter?.systemId ?? "pf1-next",
    CONFIG: adapter?.CONFIG ?? (g.CONFIG as FoundryRuntimeAdapter["CONFIG"]),
    Hooks: adapter?.Hooks ?? (g.Hooks as FoundryRuntimeAdapter["Hooks"]),
    foundry: adapter?.foundry ?? (g.foundry as FoundryRuntimeAdapter["foundry"]),
    Actor: adapter?.Actor ?? g.Actor,
    fromUuidSync: adapter?.fromUuidSync ?? (g.fromUuidSync as FoundryRuntimeAdapter["fromUuidSync"]),
    game: adapter?.game ?? (g.game as FoundryRuntimeAdapter["game"]),
    ui: adapter?.ui ?? (g.ui as FoundryRuntimeAdapter["ui"]),
    canvas: adapter?.canvas ?? (g.canvas as FoundryRuntimeAdapter["canvas"]),
  };

  // 1. Preload Handlebars templates when available
  const loadTemplates = runtime.foundry?.applications?.handlebars?.loadTemplates;
  if (typeof loadTemplates === "function") {
    void loadTemplates(PF1_NEXT_TEMPLATE_PATHS);
  }

  // 2. Register PF1e-Next inline enrichers alongside upstream enrichers
  const enricherIds: string[] = [];
  if (Array.isArray(runtime.CONFIG?.TextEditor?.enrichers)) {
    const getGmPrivacyMode = (): boolean => {
      const setting = runtime.game?.settings?.get?.("pf1", "showNpcDcAndAc");
      const isGm = Boolean(runtime.game?.user?.isGM);
      return !isGm && setting !== "always";
    };
    const entry = createPF1NextTextEnricher(getGmPrivacyMode);
    if (!runtime.CONFIG.TextEditor.enrichers.some((e) => e.id === entry.id)) {
      runtime.CONFIG.TextEditor.enrichers.push(entry);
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

  // 4. Attach PF1e-Next per-viewer privacy hydration & interactive chat-card action delegation
  let registeredChatHook = false;
  if (typeof runtime.Hooks?.on === "function") {
    runtime.Hooks.on("renderChatMessageHTML", (message: unknown, html: unknown) => {
      const root = html as {
        addEventListener?: (ev: string, cb: (e: Event) => void) => void;
        dataset?: Record<string, string | undefined>;
      } | null;
      if (!root || typeof root.addEventListener !== "function") return;

      // Hydrate attack cards dynamically per viewer (GM sees Apply & defenses; players see redacted view)
      void hydrateAttackCardForViewer(message, root, runtime);

      if (root.dataset?.pf1NextBound === "true") return;
      if (root.dataset) root.dataset.pf1NextBound = "true";

      root.addEventListener("click", (event: Event) => {
        const target = event.target as {
          closest?: (sel: string) => { dataset?: Record<string, string | undefined>; disabled?: boolean } | null;
        } | null;
        const btn = target?.closest?.("[data-action]");
        if (!btn?.dataset || btn.dataset.pf1Busy === "true") return;
        const basePayload = extractChatActionPayload(btn.dataset);
        if (!basePayload) return;
        if (
          basePayload.action === "applyDamageNext" ||
          basePayload.action === "applyConditionNext" ||
          basePayload.action === "pf1-next-apply-damage" ||
          basePayload.action === "pf1-next-apply-target-damage"
        ) {
          event.preventDefault();
          const msgFlags = (message as { flags?: Record<string, Record<string, unknown> | undefined> } | null)?.flags?.["pf1-next"];
          const rawInstancesByAttack = msgFlags?.rawDamageInstancesByAttack as
            | Record<string, readonly Record<string, unknown>[]>
            | undefined;
          const damageOnlyInstances = Array.isArray(msgFlags?.damageInstances)
            ? (msgFlags.damageInstances as readonly Record<string, unknown>[])
            : undefined;
          const typedInstances =
            damageOnlyInstances
            ?? (basePayload.attackIndex !== null ? rawInstancesByAttack?.[String(basePayload.attackIndex)] : undefined);

          // For attack cards that already resolved target defenses on the same target, avoid double-mitigating DR/ER
          const sameTargetAlreadyMitigated =
            msgFlags?.type === "strike-attack"
            && Boolean(msgFlags?.targetTokenId)
            && (!basePayload.targetId || basePayload.targetId === String(msgFlags.targetTokenId));

          const payload: ChatActionPayload = {
            ...basePayload,
            ...(typedInstances && !sameTargetAlreadyMitigated
              ? { damageInstances: typedInstances, resolveDefenses: true }
              : {}),
          };

          btn.dataset.pf1Busy = "true";
          btn.disabled = true;
          void handlePF1NextChatAction(payload, runtime).finally(() => {
            if (btn.dataset) delete btn.dataset.pf1Busy;
            btn.disabled = false;
          });
        }
      });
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
