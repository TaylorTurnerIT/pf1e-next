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
  "systems/pf1-next/templates/chat/attack-next-card.hbs",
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
      };
    };
  };
  readonly Actor?: unknown;
  readonly game?: {
    user?: { isGM?: boolean; targets?: Iterable<{ actor?: unknown }> };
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
      get?: (id: string) => { actor?: unknown } | undefined;
      controlled?: Array<{ actor?: unknown }>;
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
  readonly value: number | null;
  readonly ratio: number;
  readonly conditionId: string | null;
  readonly duration: string | null;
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

  return {
    action,
    targetId: dataset.targetId?.trim() || null,
    value: parsedValue !== null && Number.isFinite(parsedValue) ? parsedValue : null,
    ratio: Number.isFinite(parsedRatio) && parsedRatio > 0 ? parsedRatio : 1,
    conditionId: dataset.conditionId?.trim() || null,
    duration: dataset.duration?.trim() || null,
  };
}

/**
 * Dispatch a PF1e-Next chat card button action cleanly against resolved target actors.
 */
export async function handlePF1NextChatAction(
  payload: ChatActionPayload,
  runtime: FoundryRuntimeAdapter,
): Promise<{ applied: boolean; count: number }> {
  const notify = runtime.ui?.notifications ?? (globalThis as { ui?: FoundryRuntimeAdapter["ui"] }).ui?.notifications;
  const targets = resolveTargetActors(payload.targetId, runtime);
  if (targets.length === 0) {
    notify?.warn?.("Select or target a token before applying damage or conditions.");
    return { applied: false, count: 0 };
  }

  if (
    payload.action === "applyDamageNext" ||
    payload.action === "pf1-next-apply-damage" ||
    payload.action === "pf1-next-apply-target-damage"
  ) {
    if (payload.value === null) return { applied: false, count: 0 };
    const delta = Math.max(0, Math.floor(payload.value * payload.ratio));
    let appliedCount = 0;
    const names: string[] = [];
    for (const actor of targets) {
      const targetActor = actor as {
        name?: string;
        applyDamage?: (amount: number) => Promise<unknown>;
        update?: (data: Record<string, unknown>) => Promise<unknown>;
        system?: { attributes?: { hp?: { value?: number } } };
      };
      if (typeof targetActor.applyDamage === "function") {
        await targetActor.applyDamage(delta);
        appliedCount += 1;
        names.push(String(targetActor.name ?? "Target"));
      } else if (typeof targetActor.update === "function") {
        const currentHp = Number(targetActor.system?.attributes?.hp?.value ?? 0);
        await targetActor.update({ "system.attributes.hp.value": currentHp - delta });
        appliedCount += 1;
        names.push(String(targetActor.name ?? "Target"));
      }
    }
    if (appliedCount > 0) {
      notify?.info?.(`Applied ${delta} damage to ${names.join(", ")}.`);
    }
    return { applied: appliedCount > 0, count: appliedCount };
  }

  if (payload.action === "applyConditionNext" && payload.conditionId) {
    const result = await applyToAllTargets(targets as EnricherTargetActor[], {
      uuid: `Compendium.pf1-next.conditions.Item.${payload.conditionId}`,
      name: payload.conditionId,
      type: "buff",
      system: {
        active: true,
        tag: payload.conditionId,
        duration: payload.duration ? { value: payload.duration } : undefined,
      },
    });
    if (result.appliedCount > 0) {
      notify?.info?.(`Applied ${payload.conditionId} to ${result.appliedCount} target(s).`);
    }
    return { applied: result.appliedCount > 0, count: result.appliedCount };
  }

  return { applied: false, count: 0 };
}

function resolveTargetActors(targetId: string | null, runtime: FoundryRuntimeAdapter): unknown[] {
  if (targetId) {
    const tokenActor = runtime.canvas?.tokens?.get?.(targetId)?.actor;
    if (tokenActor) return [tokenActor];
    const directActor = runtime.game?.actors?.get?.(targetId);
    if (directActor) return [directActor];
  }
  const controlled = runtime.canvas?.tokens?.controlled ?? [];
  if (controlled.length > 0) {
    return controlled.map((t) => t.actor).filter((a): a is NonNullable<typeof a> => Boolean(a));
  }
  const targeted = runtime.game?.user?.targets ? Array.from(runtime.game.user.targets) : [];
  return targeted.map((t) => t.actor).filter((a): a is NonNullable<typeof a> => Boolean(a));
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
 * Compact NPC Sheet without breaking upstream `pf1` compatibility.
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
    game: adapter?.game ?? (g.game as FoundryRuntimeAdapter["game"]),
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

  // 3. Register optional PF1e-Next Character Sheet (Alt Layout) & Compact NPC Sheet
  let registeredCharacterSheet = false;
  let registeredNpcSheet = false;
  const sheetConfig = runtime.foundry?.applications?.apps?.DocumentSheetConfig;
  const characterSheetClass = createNextCharacterSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && characterSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, characterSheetClass, {
      types: ["character"],
      makeDefault: false,
      label: "PF1e-Next Sheet (Alt Layout)",
    });
    registeredCharacterSheet = true;
  }
  const npcSheetClass = createCompactNpcSheetClass(runtime);
  if (typeof sheetConfig?.registerSheet === "function" && runtime.Actor && npcSheetClass) {
    sheetConfig.registerSheet(runtime.Actor, runtime.systemId, npcSheetClass, {
      types: ["npc"],
      makeDefault: false,
      label: "PF1e-Next Compact NPC Sheet",
    });
    registeredNpcSheet = true;
  }

  // 4. Attach PF1e-Next interactive chat-card action delegation
  let registeredChatHook = false;
  if (typeof runtime.Hooks?.on === "function") {
    runtime.Hooks.on("renderChatMessageHTML", (_message: unknown, html: unknown) => {
      const root = html as { addEventListener?: (ev: string, cb: (e: Event) => void) => void } | null;
      if (!root || typeof root.addEventListener !== "function") return;
      root.addEventListener("click", (event: Event) => {
        const target = event.target as { closest?: (sel: string) => { dataset?: Record<string, string | undefined> } | null } | null;
        const btn = target?.closest?.("[data-action]");
        if (!btn?.dataset) return;
        const payload = extractChatActionPayload(btn.dataset);
        if (!payload) return;
        if (
          payload.action === "applyDamageNext" ||
          payload.action === "applyConditionNext" ||
          payload.action === "pf1-next-apply-damage" ||
          payload.action === "pf1-next-apply-target-damage"
        ) {
          event.preventDefault();
          void handlePF1NextChatAction(payload, runtime);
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
