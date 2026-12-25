/**
 * Managed PIXI Tactical Overlay Controller (Phase B1 + C1).
 *
 * Bridges pure-TS `tactical-overlays.ts`, `scene-wall-adapter.ts`, and `drag-movement-planner.ts`
 * onto Foundry v14's `canvas.interface` layer with strict performance, palette, and privacy bounds:
 * - ONE pooled `PIXI.Container` (`name = "pf1-next-tactical-overlays"`, `eventMode = "none"`,
 *   `interactiveChildren = false`), ONE reusable `PIXI.Graphics`, and `8` pooled `PIXI.Text` pills
 *   (`visible = false` at rest, `0` per-frame allocations).
 * - 150 ms hover dwell before painting reach/flank/cover/one-step-flank hints.
 * - Cell/path dirty-checking so animation frames skip redundant recomputation.
 * - `SceneWallCache` invalidated only on `canvasReady` and `*Wall` hooks.
 * - Drag-scoped `W` (Withdraw) and `A` (Acrobatics `off -> half -> full`) hotkeys + `Alt` transient peek.
 * - Cool slate/steel-blue/muted-crimson `theme-default` palette only (zero amber/gold/yellow).
 * - Strict GM Privacy Mode: player view never exposes hidden/invisible/SECRET enemies, NPC CMD,
 *   or hidden flanking immunities (`cannotBeFlanked` / `allAroundVision`).
 */

import type { SizeKey } from "../../engine/types";
import {
  NATURAL_REACH_LONG_FT,
  NATURAL_REACH_TALL_FT,
  computeReachRing,
  evaluateCover,
  evaluateFlanking,
  findBestOneStepFlankSquare,
  getTokenCenter,
  getTokenFootprint,
  getTokenOccupiedSquares,
  measureFootprintToSquareFt,
  measureTokenDistanceFt,
  previewMovementAoOs,
  type CreatureStature,
  type GridCoord,
  type MovementActionMode,
  type TacticalAttackKind,
  type TokenDisposition,
  type WeaponReachProfile,
} from "./tactical-overlays";
import {
  buildDragMovementPlan,
  buildDragPathHash,
  type AcrobaticsToggleState,
  type DragEnemyCandidate,
  type DragMovementPlan,
} from "./drag-movement-planner";
import {
  MOVEMENT_AOO_CARD_TEMPLATE,
  MovementAooDeduper,
  buildMovementAooCardViewModel,
  buildMovementResolutionPayloads,
  cloneMutableMovementAooFlagPayload,
  isEnemyHiddenOrAmbush,
  renderMovementAooCardFallbackHtml,
  sanitizeMovementCardStateForPublic,
  type MovementAooCardState,
  type MovementThreatInput,
} from "../chat/movement-aoo-card";
import { SceneWallCache, type FoundryWallDocLike } from "./scene-wall-adapter";
import { getVisibleHoverAurasForToken } from "./foundry-aura-bridge.mjs";

/* -------------------------------------------------------------------------- */
/*  Injectable PIXI & Runtime Interfaces (Zero Hard Foundry Globals)          */
/* -------------------------------------------------------------------------- */

export interface PixiGraphicsLike {
  clear(): void;
  lineStyle?(width: number, color: number, alpha?: number): void;
  beginFill?(color: number, alpha?: number): void;
  endFill?(): void;
  drawRect?(x: number, y: number, w: number, h: number): void;
  drawRoundedRect?(x: number, y: number, w: number, h: number, radius: number): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  // PIXI v8 fluent methods (optional fallback if Foundry uses v8 API)
  setStrokeStyle?(opts: { width: number; color: number; alpha?: number }): void;
  rect?(x: number, y: number, w: number, h: number): void;
  stroke?(opts?: { width: number; color: number; alpha?: number }): void;
  fill?(opts?: { color: number; alpha?: number }): void;
}

export interface PixiTextLike {
  text: string;
  visible: boolean;
  x: number;
  y: number;
  anchor?: { set?(x: number, y?: number): void };
  style?: Record<string, unknown>;
  destroy?(): void;
}

export interface PixiContainerLike {
  name?: string;
  eventMode?: string;
  interactiveChildren?: boolean;
  visible: boolean;
  children?: unknown[];
  addChild(...children: unknown[]): void;
  removeChild?(child: unknown): void;
  destroy?(options?: { children?: boolean }): void;
}

export interface PixiFactoryLike {
  createContainer(): PixiContainerLike;
  createGraphics(): PixiGraphicsLike;
  createText(text: string, style: Record<string, unknown>): PixiTextLike;
}

export interface CanvasTokenLike {
  readonly id?: string;
  readonly name?: string;
  readonly visible?: boolean;
  readonly controlled?: boolean;
  readonly x?: number;
  readonly y?: number;
  readonly document?: {
    readonly id?: string;
    readonly uuid?: string;
    readonly name?: string;
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
    readonly hidden?: boolean;
    readonly disposition?: number;
    readonly level?: string | null;
    readonly flags?: Record<string, Record<string, unknown> | undefined>;
    setFlag?(scope: string, key: string, value: unknown): Promise<unknown>;
  };
  readonly actor?: {
    readonly id?: string;
    readonly uuid?: string;
    readonly name?: string;
    readonly isOwner?: boolean;
    readonly statuses?: ReadonlySet<string> | readonly string[];
    readonly classes?: Record<string, { readonly level?: number } | undefined>;
    readonly flags?: Record<string, Record<string, unknown> | undefined>;
    readonly pf1eNext?: {
      readonly stage4?: {
        readonly derived?: {
          readonly reach?: { readonly melee?: number };
          readonly reachFt?: number;
        };
      };
    };
    readonly system?: {
      readonly details?: { readonly level?: { readonly value?: number } };
      readonly traits?: {
        readonly size?: string | number | { readonly base?: string; readonly value?: string | number; readonly stature?: string };
        readonly stature?: string;
        readonly reach?: { readonly total?: { readonly melee?: number }; readonly melee?: number };
        readonly creatureTypes?: unknown;
        readonly creatureSubtypes?: unknown;
      };
      readonly attributes?: {
        readonly speed?: { readonly land?: { readonly total?: number } };
        readonly cmd?: { readonly total?: number };
        readonly conditions?: Record<string, boolean | undefined>;
      };
      readonly abilities?: { readonly dex?: { readonly mod?: number } };
    };
    readonly items?: Iterable<{
      readonly id?: string;
      readonly name?: string;
      readonly type?: string;
      readonly system?: Record<string, unknown>;
    }>;
  } | null;
}

export interface SceneRegionLike {
  readonly flags?: Record<string, Record<string, unknown> | undefined>;
  readonly difficultTerrain?: boolean;
  readonly shapes?: readonly {
    readonly type?: string;
    readonly x?: number;
    readonly y?: number;
    readonly width?: number;
    readonly height?: number;
    readonly radius?: number;
  }[];
  readonly testPoint?: (pt: { x: number; y: number; elevation?: number }) => boolean;
}

export interface TacticalOverlayRuntimeLike {
  readonly Hooks?: {
    on(event: string, fn: (...args: unknown[]) => void): number;
    off?(event: string, fnOrId: unknown): void;
  };
  readonly ChatMessage?: {
    create?(data: Record<string, unknown>): Promise<unknown>;
    getWhisperRecipients?(name: string): readonly unknown[];
  };
  readonly foundry?: {
    readonly applications?: {
      readonly handlebars?: {
        renderTemplate?(path: string, data: Record<string, unknown>): Promise<string>;
      };
    };
  };
  readonly game?: {
    readonly user?: {
      readonly id?: string;
      readonly isGM?: boolean;
      readonly targets?: ReadonlySet<CanvasTokenLike> | Iterable<CanvasTokenLike>;
    };
    readonly users?: Iterable<{ readonly id?: string; readonly isGM?: boolean }> & {
      filter?(fn: (u: { readonly id?: string; readonly isGM?: boolean }) => boolean): readonly { readonly id?: string; readonly isGM?: boolean }[];
    };
    readonly combat?: {
      readonly started?: boolean;
      readonly round?: number;
      readonly turn?: number;
    } | null;
    readonly settings?: {
      get(scope: string, key: string): unknown;
      readonly settings?: { has(key: string): boolean };
    };
  };
  readonly canvas?: {
    readonly ready?: boolean;
    readonly scene?: {
      readonly id?: string;
      readonly grid?: { readonly size?: number; readonly distance?: number };
      readonly walls?: Iterable<FoundryWallDocLike>;
      readonly regions?: Iterable<SceneRegionLike> | { readonly contents?: readonly SceneRegionLike[] };
      readonly flags?: Record<string, Record<string, unknown> | undefined>;
    } | null;
    readonly interface?: PixiContainerLike | null;
    readonly tokens?: {
      readonly placeables?: readonly CanvasTokenLike[];
      readonly controlled?: readonly CanvasTokenLike[];
    };
  } | null;
  readonly window?: WindowListenerLike;
}

export interface KeyboardEventLike {
  readonly key: string;
  readonly altKey?: boolean;
  readonly repeat?: boolean;
  readonly target?: unknown;
}

export interface WindowListenerLike {
  addEventListener(type: string, listener: (ev: unknown) => void, opts?: { signal?: AbortSignal }): void;
  removeEventListener(type: string, listener: (ev: unknown) => void): void;
}

export interface ArmedChargeFlag {
  readonly targetId: string;
  readonly armedAtRound: number;
  readonly armedAtTurn: number;
}

export interface MovementCommitEvent {
  readonly mover: CanvasTokenLike;
  readonly plan: DragMovementPlan;
  readonly publicCard: MovementAooCardState | null;
  readonly gmAmbushCard: MovementAooCardState | null;
}

export interface TacticalOverlayControllerOptions {
  readonly hoverDwellMs?: number;
  readonly pixiFactory?: PixiFactoryLike;
  readonly setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly onMovementCommitted?: (event: MovementCommitEvent) => void | Promise<void>;
  readonly dedupeWindowMs?: number;
  readonly nowFn?: () => number;
  readonly emitChatCards?: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Constants & Palette (Strictly theme-default Slate / Steel / Crimson)      */
/* -------------------------------------------------------------------------- */

const CONTAINER_NAME = "pf1-next-tactical-overlays";
const TEXT_POOL_SIZE = 8;
const DEFAULT_HOVER_DWELL_MS = 150;

const COLOR_STEEL = 0x6eb8cc;
const COLOR_STEEL_DEEP = 0x4b93a8;
const COLOR_SLATE = 0x6c8aa5;
const COLOR_CRIMSON = 0xb54343;
const COLOR_GREEN = 0x53c987;

const BADGE_STYLE: Record<string, unknown> = {
  fontFamily: "Signika, Inter, sans-serif",
  fontSize: 13,
  fontWeight: "600",
  fill: "#eaf2f7",
  stroke: "#16202a",
  strokeThickness: 3,
  align: "center",
};

function createDefaultPixiFactory(): PixiFactoryLike | null {
  const g = globalThis as unknown as {
    PIXI?: {
      Container?: new () => PixiContainerLike;
      Graphics?: new () => PixiGraphicsLike;
      Text?: new (text: string, style?: Record<string, unknown>) => PixiTextLike;
    };
  };
  if (!g.PIXI?.Container || !g.PIXI?.Graphics || !g.PIXI?.Text) return null;
  const PIXI = g.PIXI;
  return {
    createContainer: () => new PIXI.Container!(),
    createGraphics: () => new PIXI.Graphics!(),
    createText: (text, style) => new PIXI.Text!(text, style),
  };
}

const SIZE_INDEX_MAP: readonly SizeKey[] = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];

function mapSizeKey(raw: unknown): SizeKey {
  if (raw && typeof raw === "object") {
    const rec = raw as { base?: unknown; value?: unknown };
    return mapSizeKey(rec.base ?? rec.value ?? "med");
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < SIZE_INDEX_MAP.length) {
    return SIZE_INDEX_MAP[raw]!;
  }
  const s = String(raw ?? "med").trim().toLowerCase();
  if (/^[0-8]$/.test(s)) return SIZE_INDEX_MAP[Number(s)]!;
  if (s === "fine" || s === "dim" || s === "tiny" || s === "sm" || s === "med" || s === "lg" || s === "huge" || s === "grg" || s === "col") {
    return s;
  }
  return "med";
}

function mapDisposition(raw: unknown): TokenDisposition {
  const n = Number(raw);
  if (n >= 1) return "friendly";
  if (n <= -1) return "hostile";
  return "neutral";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = String(el.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

function unwrapTraitStrings(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === "string") {
    return raw.split(/[,;]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  }
  if (raw instanceof Set) {
    return Array.from(raw).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  }
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === "object") {
    const rec = raw as { total?: unknown; value?: unknown; base?: unknown; custom?: unknown };
    const out = new Set<string>();
    for (const part of [rec.total, rec.value, rec.base, rec.custom]) {
      for (const s of unwrapTraitStrings(part)) out.add(s);
    }
    return Array.from(out);
  }
  return [];
}

function hasWeaponProp(props: unknown, ...keys: string[]): boolean {
  if (!props) return false;
  if (props instanceof Set) {
    return keys.some((k) => props.has(k));
  }
  if (Array.isArray(props)) {
    const lower = new Set(props.map((p) => String(p).toLowerCase()));
    return keys.some((k) => lower.has(k));
  }
  if (typeof props === "object") {
    const rec = props as Record<string, unknown>;
    return keys.some((k) => Boolean(rec[k]));
  }
  return false;
}

function getFirstAction(item: { readonly system?: Record<string, unknown> }): Record<string, unknown> | null {
  const actions = item.system?.actions;
  if (!actions) return null;
  if (Array.isArray(actions)) return (actions[0] as Record<string, unknown> | undefined) ?? null;
  if (typeof actions === "object") {
    const iterable = actions as { contents?: unknown[]; [Symbol.iterator]?: () => Iterator<unknown> };
    if (Array.isArray(iterable.contents)) return (iterable.contents[0] as Record<string, unknown> | undefined) ?? null;
    if (typeof iterable[Symbol.iterator] === "function") {
      for (const a of iterable as Iterable<unknown>) {
        if (a && typeof a === "object") return a as Record<string, unknown>;
      }
    }
    const vals = Object.values(actions as Record<string, unknown>);
    return (vals[0] as Record<string, unknown> | undefined) ?? null;
  }
  return null;
}

const IUD_STACKING_CLASS_RE = /\b(rogue|barbarian|bloodrager|slayer|skald|ninja|shadowdancer|assassin|stalwart defender)\b/i;
const FLANK_BYPASS_CLASS_RE = /\b(rogue|ninja|assassin|arcane trickster|vivisectionist)\b/i;

export function adaptCanvasTokenToTactical(
  token: CanvasTokenLike,
  gridSizePx: number,
): DragEnemyCandidate {
  const doc = token.document;
  const actor = token.actor;
  const safeGridPx = Number.isFinite(gridSizePx) && gridSizePx > 0 ? gridSizePx : 100;
  const rawX = Number(token.x ?? doc?.x ?? 0);
  const rawY = Number(token.y ?? doc?.y ?? 0);
  const gx = Math.round(rawX / safeGridPx);
  const gy = Math.round(rawY / safeGridPx);
  const widthSquares = Math.max(1, Math.round(Number(doc?.width ?? 1)));
  const heightSquares = Math.max(1, Math.round(Number(doc?.height ?? doc?.width ?? 1)));
  const traits = actor?.system?.traits;
  const size = mapSizeKey(traits?.size);

  const rawStature =
    traits?.stature
    ?? (traits?.size && typeof traits.size === "object" ? traits.size.stature : undefined)
    ?? actor?.flags?.["pf1-next"]?.stature;
  const stature: CreatureStature = String(rawStature ?? "").trim().toLowerCase() === "long" ? "long" : "tall";

  const rawReach =
    actor?.pf1eNext?.stage4?.derived?.reach?.melee
    ?? actor?.pf1eNext?.stage4?.derived?.reachFt
    ?? traits?.reach?.total?.melee
    ?? traits?.reach?.melee;
  const parsedReach = Number(rawReach);
  const explicitNaturalReachFt =
    rawReach !== undefined && rawReach !== null && Number.isFinite(parsedReach) && parsedReach >= 0
      ? parsedReach
      : undefined;
  const effectiveNaturalReachFt =
    explicitNaturalReachFt
    ?? (stature === "long" ? NATURAL_REACH_LONG_FT[size] : NATURAL_REACH_TALL_FT[size]);

  const rawDisp = typeof doc?.disposition === "number" ? doc.disposition : 0;
  const disposition = mapDisposition(rawDisp);

  // Collect normalized conditions from actor.statuses and actor.system.attributes.conditions
  const conditionSet = new Set<string>();
  if (actor?.statuses) {
    for (const s of actor.statuses) {
      const k = String(s).trim().toLowerCase();
      if (k) conditionSet.add(k);
    }
  }
  const attrConds = actor?.system?.attributes?.conditions;
  if (attrConds && typeof attrConds === "object") {
    for (const [k, v] of Object.entries(attrConds)) {
      if (v === true) conditionSet.add(k.trim().toLowerCase());
    }
  }
  const conditions = Array.from(conditionSet);
  const isFlatFooted =
    conditionSet.has("flat-footed")
    || conditionSet.has("flatfooted")
    || Boolean(actor?.flags?.["pf1-next"]?.isFlatFooted);

  const cmd = Number(actor?.system?.attributes?.cmd?.total);
  const dexMod = Number(actor?.system?.abilities?.dex?.mod);

  let hasOutflank = false;
  let hasPackFlanking = false;
  let hasSoloTactics = false;
  let hasGangUp = false;
  let hasImprovedPreciseShot = false;
  let hasCombatReflexes = false;
  let hasSnapShot = false;
  let hasImprovedSnapShot = false;
  let hasShortHaft = false;
  let hasArmorSpikes = false;
  let hasBite = false;
  let hasImprovedUnarmed = false;
  let allAroundVision = false;
  let cannotBeFlanked = false;
  let hasImprovedUncannyDodge = false;
  let iudClassLevelSum = 0;
  let flankBypassClassLevelSum = 0;

  let equippedWeaponCount = 0;
  let hasMeleeWeapon = false;
  let hasNonReachMeleeWeapon = false;
  let anyReachWeapon = false;
  let bestMeleeMaxReachFt: number | undefined;
  const weaponReachProfiles: WeaponReachProfile[] = [];

  if (actor?.items) {
    for (const item of actor.items) {
      if (!item || item.system?.disabled === true) continue;
      const itemType = String(item.type ?? "").toLowerCase();
      const lower = String(item.name ?? "").trim().toLowerCase();

      if (itemType === "class") {
        const lvl = Math.max(0, Math.floor(Number(item.system?.level ?? 0) || 0));
        if (IUD_STACKING_CLASS_RE.test(lower)) iudClassLevelSum += lvl;
        if (FLANK_BYPASS_CLASS_RE.test(lower)) flankBypassClassLevelSum += lvl;
      }

      if (itemType === "feat" || itemType === "class") {
        if (lower.includes("outflank")) hasOutflank = true;
        if (lower.includes("pack flanking")) hasPackFlanking = true;
        if (lower.includes("solo tactics")) hasSoloTactics = true;
        if (lower.includes("gang up")) hasGangUp = true;
        if (lower.includes("improved precise shot")) hasImprovedPreciseShot = true;
        if (lower.includes("combat reflexes")) hasCombatReflexes = true;
        if (lower.includes("all-around vision")) {
          allAroundVision = true;
          cannotBeFlanked = true;
        }
        if (lower.includes("improved uncanny dodge")) {
          hasImprovedUncannyDodge = true;
        }
        if (lower.includes("improved snap shot")) {
          hasSnapShot = true;
          hasImprovedSnapShot = true;
        } else if (lower.includes("snap shot")) {
          hasSnapShot = true;
        }
        if (lower.includes("short haft")) hasShortHaft = true;
        if (lower.includes("improved unarmed strike")) hasImprovedUnarmed = true;
        if (/\bswarm\s+traits\b/i.test(lower)) cannotBeFlanked = true;
      }

      if (itemType === "weapon" || itemType === "attack") {
        const isEquipped = item.system?.equipped !== undefined
          ? Boolean(item.system.equipped)
          : itemType === "attack";
        if (!isEquipped) continue;

        equippedWeaponCount += 1;
        const weaponSubtype = String(item.system?.weaponSubtype ?? "").toLowerCase();
        const subType = String(item.system?.subType ?? "").toLowerCase();
        const firstAction = getFirstAction(item);
        const firstActionType = String(firstAction?.actionType ?? "").toLowerCase();
        const isRangedItem =
          weaponSubtype === "ranged"
          || firstActionType === "rwak"
          || firstActionType === "rsak";

        if (lower.includes("armor spikes")) hasArmorSpikes = true;
        if (lower.includes("bite") && subType === "natural") hasBite = true;

        const isReachItem = !isRangedItem && hasWeaponProp(item.system?.properties, "rch", "reach");
        const explicitItemReach = Number(item.system?.reachFt);
        const actionRange = firstAction?.range as { value?: unknown; units?: unknown; maxIncrements?: unknown } | undefined;
        const actionRangeUnits = String(actionRange?.units ?? "").toLowerCase();
        const actionRangeVal = Number(actionRange?.value);

        let profileMaxReachFt = 0;
        let profileMinReachFt = 0;
        if (!isRangedItem) {
          hasMeleeWeapon = true;
          if (!isReachItem) hasNonReachMeleeWeapon = true;
          if (Number.isFinite(explicitItemReach) && explicitItemReach >= 0) {
            profileMaxReachFt = explicitItemReach;
          } else if (
            (actionRangeUnits === "ft" || actionRangeUnits === "reach" || actionRangeUnits === "melee")
            && Number.isFinite(actionRangeVal)
            && actionRangeVal > 0
          ) {
            profileMaxReachFt = actionRangeVal;
          } else if (isReachItem) {
            profileMaxReachFt = effectiveNaturalReachFt * 2;
          } else {
            profileMaxReachFt = effectiveNaturalReachFt;
          }
          if (isReachItem) {
            anyReachWeapon = true;
            profileMinReachFt = effectiveNaturalReachFt;
          }
          bestMeleeMaxReachFt = Math.max(bestMeleeMaxReachFt ?? 0, profileMaxReachFt);
        }

        weaponReachProfiles.push({
          ...(item.id ? { id: String(item.id) } : {}),
          name: String(item.name ?? "Weapon"),
          isRanged: isRangedItem,
          isReachWeapon: isReachItem,
          maxReachFt: profileMaxReachFt,
          minReachFt: profileMinReachFt,
        });
      }
    }
  }

  // Fallback to actor.classes map when class items are not enumerated
  if (actor?.classes && typeof actor.classes === "object") {
    if (iudClassLevelSum === 0) {
      for (const [clsKey, clsObj] of Object.entries(actor.classes)) {
        if (IUD_STACKING_CLASS_RE.test(clsKey)) {
          iudClassLevelSum += Math.max(0, Math.floor(Number(clsObj?.level ?? 0) || 0));
        }
      }
    }
    if (flankBypassClassLevelSum === 0) {
      for (const [clsKey, clsObj] of Object.entries(actor.classes)) {
        if (FLANK_BYPASS_CLASS_RE.test(clsKey)) {
          flankBypassClassLevelSum += Math.max(0, Math.floor(Number(clsObj?.level ?? 0) || 0));
        }
      }
    }
  }

  // Creature types/subtypes with absolute flanking immunity (Elemental, Ooze, Swarm)
  const creatureTypes = unwrapTraitStrings(traits?.creatureTypes);
  const creatureSubtypes = unwrapTraitStrings(traits?.creatureSubtypes);
  if (
    creatureTypes.some((t) => t === "ooze" || t === "elemental" || t === "swarm")
    || creatureSubtypes.includes("swarm")
  ) {
    cannotBeFlanked = true;
  }

  const explicitIudLevel = Number(actor?.flags?.["pf1-next"]?.improvedUncannyDodgeLevel);
  const improvedUncannyDodgeLevel = hasImprovedUncannyDodge
    ? (Number.isFinite(explicitIudLevel) && explicitIudLevel > 0
        ? Math.floor(explicitIudLevel)
        : (iudClassLevelSum > 0
            ? iudClassLevelSum
            : Math.max(1, Math.floor(Number(actor?.system?.details?.level?.value ?? 1) || 1))))
    : (Number.isFinite(explicitIudLevel) && explicitIudLevel > 0 ? Math.floor(explicitIudLevel) : undefined);

  const explicitFlankBypassLevel = Number(actor?.flags?.["pf1-next"]?.flankingClassLevel);
  const attackerFlankingClassLevel =
    Number.isFinite(explicitFlankBypassLevel) && explicitFlankBypassLevel > 0
      ? Math.floor(explicitFlankBypassLevel)
      : (flankBypassClassLevelSum > 0 ? flankBypassClassLevelSum : undefined);

  const rawCompanionId = doc?.flags?.["pf1-next"]?.companionId ?? actor?.flags?.["pf1-next"]?.companionId;
  const companionId = typeof rawCompanionId === "string" && rawCompanionId.trim().length > 0
    ? rawCompanionId.trim()
    : undefined;

  const hasAdjacentMeleeBackup =
    hasNonReachMeleeWeapon || hasArmorSpikes || hasBite || hasShortHaft || hasImprovedUnarmed;
  const rangedOnly = equippedWeaponCount > 0 && !hasMeleeWeapon && !hasAdjacentMeleeBackup;
  const isReachWeapon = anyReachWeapon;
  const maxReachFt =
    !rangedOnly && bestMeleeMaxReachFt !== undefined && (isReachWeapon || bestMeleeMaxReachFt > effectiveNaturalReachFt)
      ? bestMeleeMaxReachFt
      : undefined;
  const minReachFt =
    !rangedOnly && isReachWeapon
      ? (hasAdjacentMeleeBackup ? 0 : effectiveNaturalReachFt)
      : undefined;

  return {
    id: String(token.id ?? doc?.id ?? ""),
    name: String(doc?.name ?? token.name ?? actor?.name ?? "Token"),
    x: gx,
    y: gy,
    size,
    stature,
    ...(explicitNaturalReachFt !== undefined ? { naturalReachFt: explicitNaturalReachFt } : {}),
    ...(maxReachFt !== undefined ? { maxReachFt } : {}),
    ...(minReachFt !== undefined ? { minReachFt } : {}),
    ...(weaponReachProfiles.length > 0 ? { weaponReachProfiles } : {}),
    isReachWeapon,
    rangedOnly,
    hasSnapShot,
    hasImprovedSnapShot,
    hasArmorSpikes,
    hasBite,
    hasShortHaft,
    ...(hasAdjacentMeleeBackup && isReachWeapon ? { threatensAdjacent: true } : {}),
    widthSquares,
    heightSquares,
    disposition,
    team: disposition,
    cmd: Number.isFinite(cmd) ? cmd : 10,
    dexMod: Number.isFinite(dexMod) ? dexMod : 0,
    hasOutflank,
    hasPackFlanking,
    hasSoloTactics,
    hasGangUp,
    ...(companionId ? { companionId } : {}),
    hasImprovedPreciseShot,
    hasCombatReflexes,
    allAroundVision,
    cannotBeFlanked,
    ...(improvedUncannyDodgeLevel !== undefined ? { improvedUncannyDodgeLevel } : {}),
    ...(attackerFlankingClassLevel !== undefined ? { attackerFlankingClassLevel } : {}),
    isFlatFooted,
    conditions,
    hidden: doc?.hidden === true,
    visible: token.visible !== false,
    invisible: conditionSet.has("invisible"),
    rawDisposition: rawDisp,
    levelId: doc?.level ?? null,
  };
}

function drawDashedLine(
  gfx: PixiGraphicsLike,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dashLen = 8,
  gapLen = 6,
): void {
  if (typeof gfx.moveTo !== "function" || typeof gfx.lineTo !== "function") return;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return;
  const ux = dx / dist;
  const uy = dy / dist;
  let pos = 0;
  while (pos < dist) {
    const end = Math.min(pos + dashLen, dist);
    gfx.moveTo(x1 + ux * pos, y1 + uy * pos);
    gfx.lineTo(x1 + ux * end, y1 + uy * end);
    pos += dashLen + gapLen;
  }
}

/* -------------------------------------------------------------------------- */
/*  TacticalOverlayController                                                 */
/* -------------------------------------------------------------------------- */

export class TacticalOverlayController {
  readonly #runtime: TacticalOverlayRuntimeLike;
  readonly #hoverDwellMs: number;
  readonly #pixiFactoryOverride: PixiFactoryLike | null;
  readonly #setTimeoutFn: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly #clearTimeoutFn: (handle: ReturnType<typeof setTimeout>) => void;
  readonly #wallCache = new SceneWallCache();
  readonly #movementDeduper: MovementAooDeduper;
  readonly #onMovementCommitted: ((event: MovementCommitEvent) => void | Promise<void>) | null;
  readonly #nowFn: () => number;
  readonly #emitChatCards: boolean;

  #container: PixiContainerLike | null = null;
  #gfx: PixiGraphicsLike | null = null;
  #textPool: PixiTextLike[] = [];
  #abortController: AbortController | null = null;
  #registeredHookIds: Array<{ event: string; fn: (...args: unknown[]) => void }> = [];

  #hoverTimer: ReturnType<typeof setTimeout> | null = null;
  #hoveredToken: CanvasTokenLike | null = null;
  #altHeld = false;

  // Drag state
  #dragActive = false;
  #dragMover: CanvasTokenLike | null = null;
  #dragPath: GridCoord[] = [];
  #dragDifficultTerrainOverride: boolean | undefined = undefined;
  #withdrawActive = false;
  #acrobaticsState: AcrobaticsToggleState = "off";
  #lastDragPlan: DragMovementPlan | null = null;
  #lastRenderKey: string | null = null;
  #drawCount = 0;

  constructor(
    runtime: TacticalOverlayRuntimeLike,
    options: TacticalOverlayControllerOptions = {},
  ) {
    this.#runtime = runtime;
    this.#hoverDwellMs = Math.max(0, Number(options.hoverDwellMs ?? DEFAULT_HOVER_DWELL_MS));
    this.#pixiFactoryOverride = options.pixiFactory ?? null;
    this.#setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimeoutFn = options.clearTimeoutFn ?? ((h) => clearTimeout(h));
    this.#movementDeduper = new MovementAooDeduper(options.dedupeWindowMs);
    this.#onMovementCommitted = options.onMovementCommitted ?? null;
    this.#nowFn = options.nowFn ?? (() => Date.now());
    this.#emitChatCards = options.emitChatCards !== false;
  }

  /* --- Introspection getters for tests & TokenRulerPF --- */

  get isMounted(): boolean {
    return this.#container !== null;
  }

  get isDragActive(): boolean {
    return this.#dragActive;
  }

  get withdrawActive(): boolean {
    return this.#withdrawActive;
  }

  get acrobaticsState(): AcrobaticsToggleState {
    return this.#acrobaticsState;
  }

  get lastDragPlan(): DragMovementPlan | null {
    return this.#lastDragPlan;
  }

  get drawCount(): number {
    return this.#drawCount;
  }

  get textPoolSize(): number {
    return this.#textPool.length;
  }

  get activeLabelTexts(): readonly string[] {
    return this.#textPool.filter((t) => t.visible).map((t) => t.text);
  }

  /* --- Lifecycle Registration --- */

  registerHooks(): void {
    const hooks = this.#runtime.Hooks;
    if (!hooks || typeof hooks.on !== "function") return;
    if (this.#registeredHookIds.length > 0) return;

    const addHook = (event: string, fn: (...args: unknown[]) => void): void => {
      hooks.on(event, fn);
      this.#registeredHookIds.push({ event, fn });
    };

    addHook("canvasReady", () => this.mount());
    addHook("canvasTearDown", () => this.teardown());
    addHook("hoverToken", (token: unknown, hovered: unknown) => {
      this.onHoverToken(token as CanvasTokenLike, Boolean(hovered));
    });
    addHook("controlToken", () => {
      if (this.#hoveredToken) this.renderHoverNow(this.#hoveredToken);
      else if (this.#altHeld) this.renderAltPeek();
    });
    addHook("targetToken", () => {
      if (this.#hoveredToken) this.renderHoverNow(this.#hoveredToken);
    });
    addHook("refreshToken", (token: unknown) => {
      if (this.#hoveredToken && (token as CanvasTokenLike)?.id === this.#hoveredToken.id) {
        this.renderHoverNow(this.#hoveredToken);
      }
    });
    addHook("updateToken", (doc: unknown) => {
      const docId = (doc as { id?: string } | null)?.id;
      if (this.#dragActive && docId && docId === (this.#dragMover?.id ?? this.#dragMover?.document?.id)) {
        void this.commitDragAndClear();
      } else if (this.#hoveredToken) {
        this.#lastRenderKey = null;
        this.renderHoverNow(this.#hoveredToken);
      }
    });
    const invalidateSceneGeometry = () => {
      this.#wallCache.invalidate();
      this.#lastRenderKey = null;
      this.#lastDragPlan = null;
      if (this.#dragActive) {
        this.#recomputeActiveDrag();
      } else if (this.#hoveredToken) {
        this.renderHoverNow(this.#hoveredToken);
      }
    };
    addHook("createWall", invalidateSceneGeometry);
    addHook("updateWall", invalidateSceneGeometry);
    addHook("deleteWall", invalidateSceneGeometry);

    if (this.#runtime.canvas?.ready && this.#runtime.canvas.interface) {
      this.mount();
    }
  }

  mount(): void {
    this.teardown();
    const iface = this.#runtime.canvas?.interface;
    if (!iface || typeof iface.addChild !== "function") return;
    const factory = this.#pixiFactoryOverride ?? createDefaultPixiFactory();
    if (!factory) return;

    const container = factory.createContainer();
    container.name = CONTAINER_NAME;
    container.eventMode = "none";
    container.interactiveChildren = false;
    container.visible = false;

    const gfx = factory.createGraphics();
    container.addChild(gfx);

    const pool: PixiTextLike[] = [];
    for (let i = 0; i < TEXT_POOL_SIZE; i += 1) {
      const txt = factory.createText("", BADGE_STYLE);
      txt.visible = false;
      txt.anchor?.set?.(0.5, 0.5);
      container.addChild(txt);
      pool.push(txt);
    }

    iface.addChild(container);
    this.#container = container;
    this.#gfx = gfx;
    this.#textPool = pool;
    this.#wallCache.invalidate();

    // Bind window keyboard listeners via AbortController for guaranteed teardown
    const globalWin = (globalThis as { window?: WindowListenerLike }).window;
    const win = this.#runtime.window ?? globalWin;
    if (win && typeof win.addEventListener === "function") {
      this.#abortController = new AbortController();
      const { signal } = this.#abortController;
      win.addEventListener("keydown", (ev: unknown) => this.handleKeyDown(ev as KeyboardEventLike), { signal });
      win.addEventListener("keyup", (ev: unknown) => this.handleKeyUp(ev as KeyboardEventLike), { signal });
      win.addEventListener("blur", () => {
        this.#altHeld = false;
        if (!this.#dragActive) this.clearGraphics();
      }, { signal });
    }
  }

  teardown(): void {
    this.#cancelHoverTimer();
    this.#abortController?.abort();
    this.#abortController = null;
    this.#wallCache.clear();
    this.#hoveredToken = null;
    this.#dragActive = false;
    this.#dragMover = null;
    this.#dragPath = [];
    this.#withdrawActive = false;
    this.#acrobaticsState = "off";
    this.#lastDragPlan = null;
    this.#lastRenderKey = null;
    this.#altHeld = false;

    if (this.#gfx) {
      this.#gfx.clear();
      this.#gfx = null;
    }
    this.#textPool = [];
    if (this.#container) {
      const iface = this.#runtime.canvas?.interface;
      iface?.removeChild?.(this.#container);
      this.#container.destroy?.({ children: true });
      this.#container = null;
    }
  }

  /* --- Settings & Privacy Helpers --- */

  isEnabled(): boolean {
    if (this.#altHeld) return true;
    const settings = this.#runtime.game?.settings;
    if (!settings) return false;
    if (settings.settings && !settings.settings.has("pf1-next.tacticalOverlaysEnabled")) return false;
    try {
      return Boolean(settings.get("pf1-next", "tacticalOverlaysEnabled"));
    } catch {
      return false;
    }
  }

  isGmView(): boolean {
    return Boolean(this.#runtime.game?.user?.isGM);
  }

  #getGridSizePx(): number {
    const sz = Number(this.#runtime.canvas?.scene?.grid?.size ?? 100);
    return Number.isFinite(sz) && sz > 0 ? sz : 100;
  }

  #getSceneWalls(levelId?: string | null) {
    const scene = this.#runtime.canvas?.scene;
    return this.#wallCache.getSegments(scene?.id ?? null, scene?.walls, {
      gridSizePx: this.#getGridSizePx(),
      levelId: levelId ?? null,
    });
  }

  #cancelHoverTimer(): void {
    if (this.#hoverTimer !== null) {
      this.#clearTimeoutFn(this.#hoverTimer);
      this.#hoverTimer = null;
    }
  }

  clearGraphics(): void {
    this.#lastRenderKey = null;
    if (this.#gfx) this.#gfx.clear();
    for (const txt of this.#textPool) {
      txt.visible = false;
    }
    if (this.#container) this.#container.visible = false;
  }

  #setBadge(slotIndex: number, text: string, xPx: number, yPx: number): void {
    if (slotIndex < 0 || slotIndex >= this.#textPool.length) return;
    const badge = this.#textPool[slotIndex]!;
    badge.text = text;
    badge.x = xPx;
    badge.y = yPx;
    badge.visible = true;
  }

  /* --- Keyboard Handling (Drag-Scoped W / A + Alt Transient Peek) --- */

  handleKeyDown(ev: KeyboardEventLike): boolean {
    if (isEditableElement((ev.target ?? null) as EventTarget | null)) return false;

    if (ev.key === "Alt" && !this.#altHeld) {
      this.#altHeld = true;
      if (!this.#dragActive) this.renderAltPeek();
      return true;
    }

    if (!this.#dragActive || ev.repeat) return false;

    const lower = String(ev.key ?? "").toLowerCase();
    if (lower === "w") {
      this.#withdrawActive = !this.#withdrawActive;
      if (this.#withdrawActive) this.#acrobaticsState = "off";
      this.#recomputeActiveDrag();
      return true;
    }
    if (lower === "a") {
      const next: AcrobaticsToggleState =
        this.#acrobaticsState === "off"
          ? "half"
          : this.#acrobaticsState === "half"
            ? "full"
            : "off";
      this.#acrobaticsState = next;
      if (next !== "off") this.#withdrawActive = false;
      this.#recomputeActiveDrag();
      return true;
    }
    if (ev.key === "Escape") {
      this.cancelDrag();
      return true;
    }
    return false;
  }

  handleKeyUp(ev: Pick<KeyboardEventLike, "key">): void {
    if (ev.key === "Alt" && this.#altHeld) {
      this.#altHeld = false;
      if (!this.#dragActive) {
        if (this.#hoveredToken && this.isEnabled()) {
          this.#lastRenderKey = null;
          this.renderHoverNow(this.#hoveredToken);
        } else {
          this.clearGraphics();
        }
      }
    }
  }

  /* --- Hover Flow (150 ms Dwell + Zero-Clutter Dirty Check) --- */

  onHoverToken(token: CanvasTokenLike | null, hovered: boolean): void {
    this.#cancelHoverTimer();
    if (!hovered || !token) {
      this.#hoveredToken = null;
      if (!this.#dragActive && !this.#altHeld) this.clearGraphics();
      return;
    }
    this.#hoveredToken = token;
    if (this.#dragActive || !this.isEnabled()) return;

    if (this.#hoverDwellMs === 0) {
      this.renderHoverNow(token);
      return;
    }
    this.#hoverTimer = this.#setTimeoutFn(() => {
      this.#hoverTimer = null;
      if (this.#hoveredToken === token && !this.#dragActive && this.isEnabled()) {
        this.renderHoverNow(token);
      }
    }, this.#hoverDwellMs);
  }

  renderAltPeek(): void {
    const controlled = this.#runtime.canvas?.tokens?.controlled?.[0] ?? null;
    if (!controlled) {
      this.clearGraphics();
      return;
    }
    this.#lastRenderKey = null;
    this.renderHoverNow(controlled);
  }

  renderHoverNow(hoveredToken: CanvasTokenLike): void {
    if (!this.#container || !this.#gfx || !this.isEnabled()) return;
    const gridSizePx = this.#getGridSizePx();
    const isGM = this.isGmView();
    const privacyMode = isGM ? "gm" : "player";
    const placeables = this.#runtime.canvas?.tokens?.placeables ?? [];
    const controlled = this.#runtime.canvas?.tokens?.controlled?.[0] ?? null;

    const hoveredAdapted = adaptCanvasTokenToTactical(hoveredToken, gridSizePx);
    // Do not leak hidden/SECRET/invisible tokens to players on hover (shares exact filter with nearby tokens!)
    if (!isGM && (hoveredAdapted.hidden || hoveredAdapted.rawDisposition === -2 || hoveredAdapted.visible === false || hoveredAdapted.invisible)) {
      this.clearGraphics();
      return;
    }

    const attackerToken = controlled && controlled.id !== hoveredToken.id ? controlled : hoveredToken;
    const targetToken = controlled && controlled.id !== hoveredToken.id ? hoveredToken : null;
    const attackerAdapted = adaptCanvasTokenToTactical(attackerToken, gridSizePx);
    const targetAdapted = targetToken ? adaptCanvasTokenToTactical(targetToken, gridSizePx) : null;

    const renderKey = `hover|${attackerAdapted.id}@${attackerAdapted.x},${attackerAdapted.y}|${targetAdapted ? `${targetAdapted.id}@${targetAdapted.x},${targetAdapted.y}` : "none"}|alt:${this.#altHeld ? 1 : 0}|gm:${isGM ? 1 : 0}`;
    if (renderKey === this.#lastRenderKey) return;
    this.#lastRenderKey = renderKey;

    this.#gfx.clear();
    for (const txt of this.#textPool) txt.visible = false;

    const walls = this.#getSceneWalls(attackerAdapted.levelId);
    const visibleOthers = placeables
      .filter((t) => t.id !== attackerToken.id)
      .map((t) => adaptCanvasTokenToTactical(t, gridSizePx))
      .filter((t) => {
        if (attackerAdapted.levelId && t.levelId && t.levelId !== attackerAdapted.levelId) return false;
        if (t.rawDisposition === -2) return false;
        if (!isGM && (t.hidden || t.visible === false || t.invisible)) return false;
        return true;
      });

    let badgeSlot = 0;

    // 1. Subtle reach footprint around attacker (cool steel-blue outline + slate dead-zone donut when present)
    const reachRing = computeReachRing(attackerAdapted, { offTurnOnly: false, gridSizePx });
    if (reachRing.threatenedSquares.length > 0) {
      this.#gfx.lineStyle?.(1.5, COLOR_STEEL, 0.42);
      this.#gfx.beginFill?.(COLOR_STEEL, 0.06);
      for (const sq of reachRing.threatenedSquares) {
        this.#gfx.drawRect?.(sq.x * gridSizePx + 2, sq.y * gridSizePx + 2, gridSizePx - 4, gridSizePx - 4);
      }
      this.#gfx.endFill?.();
    }
    if (reachRing.deadZoneSquares.length > 0) {
      this.#gfx.lineStyle?.(1.25, COLOR_SLATE, 0.38);
      this.#gfx.beginFill?.(COLOR_SLATE, 0.05);
      for (const sq of reachRing.deadZoneSquares) {
        this.#gfx.drawRect?.(sq.x * gridSizePx + 4, sq.y * gridSizePx + 4, gridSizePx - 8, gridSizePx - 8);
      }
      this.#gfx.endFill?.();
    }

    // 1b. Consolidated opt-in hover aura rings (5-10-5 grid cells, zero duplicate hoverToken layer)
    const visibleAuras = getVisibleHoverAurasForToken(hoveredToken, this.#runtime as Record<string, unknown>);
    if (visibleAuras.length > 0) {
      const hoveredFootprint = getTokenFootprint(hoveredAdapted);
      const gridDistFt = Number(this.#runtime.canvas?.scene?.grid?.distance ?? 5) || 5;
      for (const ring of visibleAuras) {
        const radiusSq = Math.ceil(ring.radiusFt / gridDistFt);
        this.#gfx.lineStyle?.(1.25, ring.color, Math.min(0.6, ring.alpha * 2.4));
        this.#gfx.beginFill?.(ring.color, ring.alpha * 0.7);
        for (let gy = hoveredFootprint.minY - radiusSq; gy < hoveredFootprint.maxY + radiusSq; gy += 1) {
          for (let gx = hoveredFootprint.minX - radiusSq; gx < hoveredFootprint.maxX + radiusSq; gx += 1) {
            const distFt = measureFootprintToSquareFt(hoveredFootprint, { x: gx, y: gy });
            if (distFt <= ring.radiusFt) {
              this.#gfx.drawRect?.(gx * gridSizePx + 2, gy * gridSizePx + 2, gridSizePx - 4, gridSizePx - 4);
            }
          }
        }
        this.#gfx.endFill?.();
      }
    }

    // 2. If hovering another token while controlling a PC, evaluate flanking, 1-step flank whisper, and cover
    if (targetAdapted) {
      const allies = visibleOthers.filter((t) => t.id !== targetAdapted.id && t.disposition === attackerAdapted.disposition);
      const flank = evaluateFlanking(attackerAdapted, targetAdapted, allies, {
        attackKind: "melee",
        walls,
        gridSizePx,
        privacyMode,
      });

      if (flank.isFlanking && flank.renderSegment) {
        this.#gfx.lineStyle?.(2.5, flank.renderSegment.color, flank.renderSegment.alpha);
        drawDashedLine(
          this.#gfx,
          flank.renderSegment.fromPx.x,
          flank.renderSegment.fromPx.y,
          flank.renderSegment.toPx.x,
          flank.renderSegment.toPx.y,
          10,
          5,
        );
        if (flank.badge) {
          this.#setBadge(badgeSlot++, flank.badge.text, flank.badge.positionPx.x, flank.badge.positionPx.y);
        }
      } else {
        // Quiet 1-step ghost-flank whisper (at most ONE reachable 5-ft step square)
        const oneStep = findBestOneStepFlankSquare(attackerAdapted, targetAdapted, allies, {
          attackKind: "melee",
          walls,
          gridSizePx,
          privacyMode,
          blockingTokens: [targetAdapted, ...visibleOthers],
        });
        if (oneStep) {
          this.#gfx.lineStyle?.(2, COLOR_STEEL_DEEP, 0.72);
          this.#gfx.beginFill?.(COLOR_STEEL, 0.14);
          this.#gfx.drawRoundedRect?.(
            oneStep.square.x * gridSizePx + 4,
            oneStep.square.y * gridSizePx + 4,
            gridSizePx - 8,
            gridSizePx - 8,
            6,
          );
          this.#gfx.endFill?.();
          this.#setBadge(
            badgeSlot++,
            `5-ft → +${oneStep.bonus} Flank`,
            (oneStep.square.x + 0.5) * gridSizePx,
            (oneStep.square.y + 0.5) * gridSizePx,
          );
        }
      }

      // Infer attackKind from attacker's active weapon capability & distance rather than hardcoding "ranged".
      const distToTargetFt = measureTokenDistanceFt(attackerAdapted, targetAdapted);
      const coverAttackKind: TacticalAttackKind = attackerAdapted.rangedOnly
        ? "ranged"
        : (reachRing.maxReachFt > 0 && distToTargetFt <= reachRing.maxReachFt ? "melee" : "ranged");

      const cover = evaluateCover(attackerAdapted, targetAdapted, {
        attackKind: coverAttackKind,
        walls,
        creatures: visibleOthers.filter((t) => t.id !== targetAdapted.id),
        gridSizePx,
      });
      if (cover.effectiveCoverLevel !== "none" && cover.badge) {
        const lineColor =
          cover.effectiveCoverLevel === "soft" || cover.effectiveCoverLevel === "partial"
            ? COLOR_SLATE
            : COLOR_CRIMSON;
        this.#gfx.lineStyle?.(1.75, lineColor, 0.65);
        for (const ray of cover.renderRays) {
          if (ray.kind !== "cover-ray-clear") {
            drawDashedLine(this.#gfx, ray.fromPx.x, ray.fromPx.y, ray.toPx.x, ray.toPx.y, 6, 4);
          }
        }
        const targetCenter = getTokenCenter(targetAdapted);
        this.#setBadge(
          badgeSlot++,
          cover.badge.text,
          targetCenter.x * gridSizePx,
          (targetAdapted.y + (targetAdapted.heightSquares ?? 1)) * gridSizePx + 12,
        );
      }
    }

    this.#container.visible = true;
    this.#drawCount += 1;
  }

  /* --- Drag Movement & WotR-Style AoO Pathing (Phase C1) --- */

  getActiveDragMoverId(): string | null {
    return this.#dragActive ? (this.#dragMover?.id ?? null) : null;
  }

  onDragWaypoints(
    moverToken: CanvasTokenLike,
    waypointsGrid: readonly GridCoord[],
    options?: { readonly difficultTerrain?: boolean },
  ): DragMovementPlan | null {
    this.#cancelHoverTimer();
    if (!moverToken || waypointsGrid.length <= 1) {
      this.cancelDrag();
      return null;
    }

    const isSameMover = this.#dragActive && this.#dragMover?.id === moverToken.id;
    if (!isSameMover) {
      this.#withdrawActive = false;
      this.#acrobaticsState = "off";
    }

    this.#dragActive = true;
    this.#dragMover = moverToken;
    this.#dragPath = waypointsGrid.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    this.#dragDifficultTerrainOverride = options?.difficultTerrain;
    return this.#recomputeActiveDrag();
  }

  #detectPathDifficultTerrain(moverToken: CanvasTokenLike, gridSizePx: number): boolean {
    if (this.#dragDifficultTerrainOverride !== undefined) {
      return this.#dragDifficultTerrainOverride;
    }
    if (moverToken.document?.flags?.["pf1-next"]?.difficultTerrain === true) return true;
    const scene = this.#runtime.canvas?.scene;
    if (scene?.flags?.["pf1-next"]?.difficultTerrain === true) return true;

    const rawRegions = scene?.regions;
    if (!rawRegions) return false;
    let regionList: readonly SceneRegionLike[] = [];
    if (Array.isArray(rawRegions)) {
      regionList = rawRegions;
    } else if (typeof rawRegions === "object") {
      const col = rawRegions as { contents?: readonly SceneRegionLike[]; [Symbol.iterator]?: () => Iterator<SceneRegionLike> };
      if (Array.isArray(col.contents)) regionList = col.contents;
      else if (typeof col[Symbol.iterator] === "function") regionList = Array.from(col as Iterable<SceneRegionLike>);
    }

    for (const region of regionList) {
      const isDiff = region?.difficultTerrain === true || region?.flags?.["pf1-next"]?.difficultTerrain === true;
      if (!isDiff) continue;
      for (let i = 1; i < this.#dragPath.length; i += 1) {
        const sq = this.#dragPath[i]!;
        const pt = { x: (sq.x + 0.5) * gridSizePx, y: (sq.y + 0.5) * gridSizePx };
        if (typeof region.testPoint === "function") {
          try {
            if (region.testPoint(pt)) return true;
          } catch {
            // Ignore partial mock errors
          }
        } else if (Array.isArray(region.shapes)) {
          for (const sh of region.shapes) {
            const sx = Number(sh.x ?? 0);
            const sy = Number(sh.y ?? 0);
            const sw = Number(sh.width ?? 0);
            const shH = Number(sh.height ?? 0);
            if (sw > 0 && shH > 0 && pt.x >= sx && pt.x <= sx + sw && pt.y >= sy && pt.y <= sy + shH) {
              return true;
            }
            const sr = Number(sh.radius ?? 0);
            if (sr > 0 && (pt.x - sx) ** 2 + (pt.y - sy) ** 2 <= sr * sr) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  #recomputeActiveDrag(): DragMovementPlan | null {
    if (!this.#dragActive || !this.#dragMover || this.#dragPath.length <= 1) return null;

    const gridSizePx = this.#getGridSizePx();
    const isGM = this.isGmView();
    const privacyMode = isGM ? "gm" : "player";
    const moverAdapted = adaptCanvasTokenToTactical(this.#dragMover, gridSizePx);
    const difficultTerrain = this.#detectPathDifficultTerrain(this.#dragMover, gridSizePx);
    const pathHash = buildDragPathHash(
      moverAdapted.id,
      this.#dragPath,
      this.#withdrawActive,
      this.#acrobaticsState,
    );
    const renderKey = `drag|${pathHash}|dt:${difficultTerrain ? 1 : 0}|gm:${isGM ? 1 : 0}`;
    if (renderKey === this.#lastRenderKey && this.#lastDragPlan) {
      return this.#lastDragPlan;
    }

    const placeables = this.#runtime.canvas?.tokens?.placeables ?? [];
    const adaptedOthers = placeables
      .filter((t) => t.id !== this.#dragMover?.id)
      .map((t) => adaptCanvasTokenToTactical(t, gridSizePx));
    const enemies = adaptedOthers
      .filter((t) => t.disposition !== moverAdapted.disposition && t.disposition !== "neutral");
    const occupants = adaptedOthers
      .filter((t) => t.disposition === moverAdapted.disposition || t.disposition === "neutral");

    const walls = this.#getSceneWalls(moverAdapted.levelId);
    const rawSpeed = Number(this.#dragMover.actor?.system?.attributes?.speed?.land?.total ?? 30);

    const plan = buildDragMovementPlan({
      mover: moverAdapted,
      path: this.#dragPath,
      enemies,
      occupants,
      walls,
      baseSpeedFt: Number.isFinite(rawSpeed) && rawSpeed >= 0 ? rawSpeed : 30,
      withdrawActive: this.#withdrawActive,
      acrobaticsState: this.#acrobaticsState,
      difficultTerrain,
      privacyMode,
      gridSizePx,
    });

    this.#lastDragPlan = plan;
    this.#lastRenderKey = renderKey;
    this.#renderDragPlan(plan, gridSizePx);
    return plan;
  }

  #renderDragPlan(plan: DragMovementPlan, gridSizePx: number): void {
    if (!this.#container || !this.#gfx) return;
    this.#gfx.clear();
    for (const txt of this.#textPool) txt.visible = false;

    // 1. WotR-style thin muted-crimson threat perimeter outlines for visible enemies bordering the path
    for (const perim of plan.threatPerimeters) {
      this.#gfx.lineStyle?.(1.5, perim.color, perim.alpha);
      for (const sq of perim.squares) {
        this.#gfx.drawRect?.(sq.x * gridSizePx + 1, sq.y * gridSizePx + 1, gridSizePx - 2, gridSizePx - 2);
      }
    }

    // 2. Path tile highlights (crimson provoking, steel-blue Acrobatics/Charge, green 5-ft step / Withdraw safe)
    for (const tile of plan.pathHighlights) {
      this.#gfx.lineStyle?.(2, tile.color, Math.min(1, tile.alpha + 0.25));
      this.#gfx.beginFill?.(tile.color, tile.alpha);
      this.#gfx.drawRoundedRect?.(
        tile.square.x * gridSizePx + 3,
        tile.square.y * gridSizePx + 3,
        gridSizePx - 6,
        gridSizePx - 6,
        5,
      );
      this.#gfx.endFill?.();
    }

    // 3. Dashed provoking vector lines from each threatening foe straight to the provoking path cell
    for (const vec of plan.provokingVectors) {
      this.#gfx.lineStyle?.(2, vec.color, vec.alpha);
      drawDashedLine(this.#gfx, vec.fromPx.x, vec.fromPx.y, vec.toPx.x, vec.toPx.y, 8, 5);
    }

    // 4. Pooled status pills (at most 1 mode pill at destination + GM-only Acrobatics DC cues)
    let slot = 0;
    const dest = this.#dragPath[this.#dragPath.length - 1];
    if (dest && plan.modeLabel) {
      this.#setBadge(slot++, plan.modeLabel, (dest.x + 0.5) * gridSizePx, dest.y * gridSizePx - 14);
    }
    if (plan.acrobaticsRollRequired && this.isGmView()) {
      for (const chk of plan.acrobaticsChecks) {
        if (slot >= TEXT_POOL_SIZE || chk.dc === null) break;
        const stepSq = plan.expandedPath[chk.stepIndex] ?? this.#dragPath[chk.stepIndex] ?? dest;
        if (!stepSq) continue;
        this.#setBadge(
          slot++,
          `Acrobatics DC ${chk.dc}`,
          (stepSq.x + 0.5) * gridSizePx,
          (stepSq.y + 0.5) * gridSizePx + 16,
        );
      }
    }

    this.#container.visible = true;
    this.#drawCount += 1;
  }

  #isWorldGmPrivacyEnabled(): boolean {
    try {
      const settings = this.#runtime.game?.settings;
      if (!settings) return true;
      const showVal = settings.get("pf1-next", "showNpcDcAndAc");
      if (showVal === "always") return false;
      if (showVal === "gm-only") return true;
      const legacyObscure = settings.get("pf1-next", "obscureSaveDCs");
      if (typeof legacyObscure === "boolean") return legacyObscure;
    } catch {
      // Fail closed to GM Privacy Mode enabled
    }
    return true;
  }

  #readTokenAoOsUsedThisRound(token: CanvasTokenLike): number {
    const combat = this.#runtime.game?.combat;
    const curRound = Number(combat?.round ?? 0);
    const rawFlag = (token.document?.flags?.["pf1-next"]?.aooReactionState
      ?? token.actor?.flags?.["pf1-next"]?.aooReactionState) as
      | { readonly round?: number; readonly used?: number }
      | undefined;
    if (!rawFlag || typeof rawFlag !== "object") return 0;
    if (combat?.started && Number.isFinite(Number(rawFlag.round)) && Number(rawFlag.round) !== curRound) {
      return 0;
    }
    return Math.max(0, Math.floor(Number(rawFlag.used ?? 0) || 0));
  }

  #resolveGmWhisperRecipients(): string[] {
    const ChatMsg = this.#runtime.ChatMessage
      ?? (globalThis as { ChatMessage?: TacticalOverlayRuntimeLike["ChatMessage"] }).ChatMessage;
    if (typeof ChatMsg?.getWhisperRecipients === "function") {
      try {
        const recs = ChatMsg.getWhisperRecipients("GM");
        const ids = Array.from(recs ?? [])
          .map((u) => (typeof u === "string" ? u : String((u as { id?: string } | null)?.id ?? "")))
          .filter(Boolean);
        if (ids.length > 0) return ids;
      } catch {
        // Fall through to game.users lookup
      }
    }
    const users = this.#runtime.game?.users;
    if (users) {
      const gmIds: string[] = [];
      for (const u of users) {
        if (u?.isGM && u.id) gmIds.push(u.id);
      }
      if (gmIds.length > 0) return gmIds;
    }
    return [];
  }

  async #emitMovementChatCards(
    publicCard: MovementAooCardState | null,
    gmAmbushCard: MovementAooCardState | null,
  ): Promise<void> {
    if (!this.#emitChatCards) return;
    const ChatMsg = this.#runtime.ChatMessage
      ?? (globalThis as { ChatMessage?: TacticalOverlayRuntimeLike["ChatMessage"] }).ChatMessage;
    if (!ChatMsg || typeof ChatMsg.create !== "function") return;

    const renderTpl =
      this.#runtime.foundry?.applications?.handlebars?.renderTemplate
      ?? (globalThis as { renderTemplate?: (p: string, d: Record<string, unknown>) => Promise<string> }).renderTemplate;
    const gmPrivacyMode = this.#isWorldGmPrivacyEnabled();

    const renderCardHtml = async (
      card: MovementAooCardState,
      viewer: "player" | "gm",
    ): Promise<string> => {
      const vm = buildMovementAooCardViewModel(card, { viewer, gmPrivacyMode });
      if (typeof renderTpl === "function") {
        try {
          return await renderTpl(MOVEMENT_AOO_CARD_TEMPLATE, vm as unknown as Record<string, unknown>);
        } catch {
          // Fall back to escaped HTML builder
        }
      }
      return renderMovementAooCardFallbackHtml(vm);
    };

    if (publicCard) {
      // Public chat message HTML is ALWAYS player-safe (GM clients hydrate exact DCs dynamically without leaking CMD!)
      const publicContent = await renderCardHtml(publicCard, "player");
      const publicFlagState = cloneMutableMovementAooFlagPayload(
        sanitizeMovementCardStateForPublic(publicCard, gmPrivacyMode),
      );
      await ChatMsg.create({
        content: publicContent,
        flags: {
          "pf1-next": {
            type: "movement-aoo",
            gmPrivacyMode,
            movementAoo: publicFlagState,
          },
        },
      });
    }

    if (gmAmbushCard) {
      const gmWhisperIds = this.#resolveGmWhisperRecipients();
      const ambushContent = await renderCardHtml(gmAmbushCard, "gm");
      const ambushFlagState = cloneMutableMovementAooFlagPayload(gmAmbushCard);
      await ChatMsg.create({
        content: ambushContent,
        whisper: gmWhisperIds,
        flags: {
          "pf1-next": {
            type: "movement-aoo-ambush",
            gmPrivacyMode: true,
            movementAoo: ambushFlagState,
          },
        },
      });
    }
  }

  /**
   * Called on token drop commit: arms Charge flag if applicable, emits ONE deduplicated
   * Movement AoO / Acrobatics Tumble chat card (plus a separate GM-whispered ambush card
   * for any hidden/invisible/SECRET provoking foes), and clears all drag graphics.
   */
  async commitDragAndClear(): Promise<{
    readonly armedCharge: ArmedChargeFlag | null;
    readonly acrobaticsPlan: DragMovementPlan | null;
    readonly emittedPublicCard: MovementAooCardState | null;
    readonly emittedAmbushCard: MovementAooCardState | null;
  }> {
    const plan = this.#lastDragPlan;
    const mover = this.#dragMover;
    const gridSizePx = this.#getGridSizePx();
    const difficultTerrain = mover ? this.#detectPathDifficultTerrain(mover, gridSizePx) : false;
    this.cancelDrag();

    let armedCharge: ArmedChargeFlag | null = null;
    if (plan?.mode === "charge" && plan.chargeEligible && plan.chargeTargetId && mover?.document?.setFlag) {
      const combat = this.#runtime.game?.combat;
      armedCharge = {
        targetId: plan.chargeTargetId,
        armedAtRound: Number(combat?.round ?? 0),
        armedAtTurn: Number(combat?.turn ?? 0),
      };
      try {
        await mover.document.setFlag("pf1-next", "armedCharge", armedCharge);
      } catch {
        // Non-owning client cannot set flag
      }
    }

    let emittedPublicCard: MovementAooCardState | null = null;
    let emittedAmbushCard: MovementAooCardState | null = null;

    if (plan && mover) {
      const moverAdapted = adaptCanvasTokenToTactical(mover, gridSizePx);
      const placeables = this.#runtime.canvas?.tokens?.placeables ?? [];
      const tokenById = new Map<string, CanvasTokenLike>();
      const adaptedById = new Map<string, DragEnemyCandidate>();
      const hiddenCandidates: DragEnemyCandidate[] = [];
      const allCreatures: DragEnemyCandidate[] = [moverAdapted];

      for (const tok of placeables) {
        const tid = String(tok.id ?? tok.document?.id ?? "");
        if (!tid || tid === moverAdapted.id) continue;
        const adapted = adaptCanvasTokenToTactical(tok, gridSizePx);
        tokenById.set(tid, tok);
        adaptedById.set(tid, adapted);
        allCreatures.push(adapted);
        if (moverAdapted.levelId && adapted.levelId && adapted.levelId !== moverAdapted.levelId) {
          continue;
        }
        const isHostileEnemy = adapted.disposition !== moverAdapted.disposition && adapted.disposition !== "neutral";
        const isSecretAmbush = adapted.rawDisposition === -2;
        if ((isHostileEnemy || isSecretAmbush) && isEnemyHiddenOrAmbush(adapted)) {
          hiddenCandidates.push(adapted);
        }
      }

      const visibleThreatInputs: MovementThreatInput[] = [];
      const seenVisible = new Set<string>();
      for (const vec of plan.provokingVectors) {
        if (seenVisible.has(vec.enemyId)) continue;
        seenVisible.add(vec.enemyId);
        const adapted = adaptedById.get(vec.enemyId);
        const rawTok = tokenById.get(vec.enemyId);
        if (!adapted) continue;
        visibleThreatInputs.push({
          enemy: {
            ...adapted,
            documentUuid: rawTok?.document?.uuid ?? null,
            actorUuid: rawTok?.actor?.uuid ?? null,
            aoosUsedThisRound: rawTok ? this.#readTokenAoOsUsedThisRound(rawTok) : 0,
          },
          stepIndex: vec.stepIndex,
          throughEnemySpace: vec.throughEnemySpace,
        });
      }

      const hiddenThreatInputs: MovementThreatInput[] = [];
      if (hiddenCandidates.length > 0 && plan.expandedPath.length > 1) {
        const movementMode: MovementActionMode = plan.mode === "five-foot-step"
          ? "five-foot-step"
          : (plan.mode === "withdraw" ? "withdraw" : "normal");
        const walls = this.#getSceneWalls(moverAdapted.levelId);
        const hiddenPreview = previewMovementAoOs(moverAdapted, plan.expandedPath, hiddenCandidates, {
          movementMode,
          difficultTerrain,
          acrobaticsFullSpeed: plan.mode === "acrobatics-full",
          walls,
          creatures: allCreatures,
          gridSizePx,
        });
        const seenHidden = new Set<string>();
        for (const prov of hiddenPreview.provocations) {
          for (const det of prov.enemies) {
            if (seenHidden.has(det.enemyId)) continue;
            seenHidden.add(det.enemyId);
            const adapted = adaptedById.get(det.enemyId);
            const rawTok = tokenById.get(det.enemyId);
            if (!adapted) continue;
            const foeSquares = getTokenOccupiedSquares(adapted);
            const overlapsSpace = det.throughEnemySpace || plan.expandedPath.some((sq) => {
              const moverSquares = getTokenOccupiedSquares({ ...moverAdapted, x: sq.x, y: sq.y });
              return moverSquares.some((ms) => foeSquares.some((fs) => fs.x === ms.x && fs.y === ms.y));
            });
            hiddenThreatInputs.push({
              enemy: {
                ...adapted,
                documentUuid: rawTok?.document?.uuid ?? null,
                actorUuid: rawTok?.actor?.uuid ?? null,
                aoosUsedThisRound: rawTok ? this.#readTokenAoOsUsedThisRound(rawTok) : 0,
              },
              stepIndex: prov.stepIndex,
              throughEnemySpace: overlapsSpace,
            });
          }
        }
      }

      const shouldPrompt =
        plan.provokingVectors.length > 0
        || plan.acrobaticsRollRequired
        || hiddenThreatInputs.length > 0;
      const moverId = moverAdapted.id || String(mover.id ?? mover.document?.id ?? "");
      if (shouldPrompt && this.#movementDeduper.shouldEmit(moverId, plan.pathHash, this.#nowFn())) {
        const built = buildMovementResolutionPayloads({
          mover: {
            id: moverId,
            name: moverAdapted.name ?? String(mover.name ?? "Token"),
            documentUuid: mover.document?.uuid ?? null,
            actorUuid: mover.actor?.uuid ?? null,
          },
          plan,
          visibleThreats: visibleThreatInputs,
          hiddenThreats: hiddenThreatInputs,
          difficultTerrain,
        });
        emittedPublicCard = built.publicCard;
        emittedAmbushCard = built.gmAmbushCard;

        if (this.#onMovementCommitted) {
          try {
            await this.#onMovementCommitted({
              mover,
              plan,
              publicCard: emittedPublicCard,
              gmAmbushCard: emittedAmbushCard,
            });
          } catch {
            // Do not block chat card emission or cleanup on listener errors
          }
        }
        await this.#emitMovementChatCards(emittedPublicCard, emittedAmbushCard);
      }
    }

    const acrobaticsPlan = plan?.acrobaticsRollRequired ? plan : null;
    return { armedCharge, acrobaticsPlan, emittedPublicCard, emittedAmbushCard };
  }

  cancelDrag(): void {
    this.#dragActive = false;
    this.#dragMover = null;
    this.#dragPath = [];
    this.#dragDifficultTerrainOverride = undefined;
    this.#withdrawActive = false;
    this.#acrobaticsState = "off";
    this.#lastDragPlan = null;
    this.clearGraphics();
  }
}

export function createTacticalOverlayController(
  runtime: TacticalOverlayRuntimeLike,
  options: TacticalOverlayControllerOptions = {},
): TacticalOverlayController {
  return new TacticalOverlayController(runtime, options);
}
