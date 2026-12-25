/**
 * Pure-TS Movement AoO & Acrobatics Tumble Chat Card Model & Renderer (Wave B).
 *
 * Strictly Paizo PF1e 1PP RAW (CRB pp. 87, 137, 189, 193-198; `original_book_verified: false`):
 * - Computes exact CRB p. 87 Acrobatics Tumble DCs:
 *   * Threatened square: enemy CMD
 *   * Through enemy space: enemy CMD + 5
 *   * Each additional threatening foe beyond the first: +2 cumulative
 *   * Full speed (or exceeding half speed): +10
 *   * Difficult / obstructed terrain: +2
 * - Enforces strict GM Privacy Mode:
 *   * Visible provoking foes go on the public movement card WITHOUT exposing enemy CMD or
 *     exact DCs to non-GM players (exact DCs appear ONLY in GM view or when gmPrivacyMode is off).
 *   * Hidden, invisible, or SECRET-disposition (`-2`) provoking foes are separated into a
 *     dedicated GM-whispered ambush AoO card (`whisper: ChatMessage.getWhisperRecipients("GM")`).
 * - Tracks per-foe AoO reaction budget (`1` + Combat Reflexes Dex mod) and prevents duplicate
 *   cards via a bounded `moverId + pathHash` deduplication window (`1500 ms`).
 */

import type { DragEnemyCandidate, DragMovementMode, DragMovementPlan } from "../canvas/drag-movement-planner";

export const MOVEMENT_AOO_CARD_TEMPLATE =
  "systems/pf1-next/templates/chat/movement-aoo-card.hbs" as const;

export const MOVEMENT_AOO_DEDUPE_WINDOW_MS = 1500;

export type MovementThreatStatus =
  | "pending"
  | "avoided"
  | "provoked"
  | "aoo-rolled"
  | "dismissed";

export interface MovementThreatInput {
  readonly enemy: DragEnemyCandidate & {
    readonly documentUuid?: string | null;
    readonly actorUuid?: string | null;
    readonly aoosUsedThisRound?: number;
  };
  readonly stepIndex: number;
  readonly throughEnemySpace: boolean;
}

export interface MovementThreatEntry {
  readonly enemyId: string;
  readonly enemyUuid: string | null;
  readonly enemyActorUuid: string | null;
  readonly enemyName: string;
  readonly stepIndex: number;
  readonly throughEnemySpace: boolean;
  readonly hidden: boolean;
  readonly invisible: boolean;
  readonly rawDisposition: number;
  /** Authoritative CRB p. 87 DC — stripped from public non-GM view and sanitized flags. */
  readonly authoritativeDc: number | null;
  readonly cmd: number | null;
  readonly aoosMax: number;
  readonly aoosRemaining: number;
  readonly status: MovementThreatStatus;
  readonly acrobaticsRollTotal: number | null;
}

export interface MovementAooCardState {
  readonly id: string;
  readonly moverTokenId: string;
  readonly moverTokenUuid: string | null;
  readonly moverActorUuid: string | null;
  readonly moverName: string;
  readonly mode: DragMovementMode;
  readonly modeLabel: string;
  readonly totalDistanceFt: number;
  readonly pathHash: string;
  readonly difficultTerrain: boolean;
  readonly acrobaticsRequested: boolean;
  readonly acrobaticsAttempted: boolean;
  readonly acrobaticsFullSpeed: boolean;
  readonly acrobaticsRollTotal: number | null;
  readonly acrobaticsRolledAt: number | null;
  readonly dismissed: boolean;
  readonly isAmbushWhisper: boolean;
  readonly threats: readonly MovementThreatEntry[];
  readonly original_book_verified: false;
}

export interface MovementResolutionPayloads {
  readonly publicCard: MovementAooCardState | null;
  readonly gmAmbushCard: MovementAooCardState | null;
}

export interface MovementThreatViewRow {
  readonly enemyId: string;
  readonly enemyUuid: string | null;
  readonly enemyName: string;
  readonly throughEnemySpace: boolean;
  readonly status: MovementThreatStatus;
  readonly statusClass: string;
  readonly statusLabel: string;
  readonly dcLabel: string | null;
  readonly aoosRemaining: number;
  readonly aoosMax: number;
  readonly noAoosRemaining: boolean;
  readonly canRollAoo: boolean;
}

export interface MovementAooCardViewModel {
  readonly cardTitle: string;
  readonly moverTokenId: string;
  readonly moverTokenUuid: string | null;
  readonly moverActorUuid: string | null;
  readonly moverName: string;
  readonly modeLabel: string;
  readonly totalDistanceFt: number;
  readonly difficultTerrain: boolean;
  readonly isAmbushWhisper: boolean;
  readonly dismissed: boolean;
  readonly showExactDc: boolean;
  readonly acrobaticsAttempted: boolean;
  readonly acrobaticsSummary: string | null;
  readonly canRollAcrobatics: boolean;
  readonly threats: readonly MovementThreatViewRow[];
  readonly original_book_verified: false;
}

export function isEnemyHiddenOrAmbush(enemy: Pick<DragEnemyCandidate, "hidden" | "visible" | "invisible" | "unseenByMover" | "rawDisposition">): boolean {
  return (
    enemy.hidden === true
    || enemy.visible === false
    || enemy.invisible === true
    || enemy.unseenByMover === true
    || enemy.rawDisposition === -2
  );
}

/**
 * Compute maximum Attacks of Opportunity per round for a creature under Paizo 1PP RAW (CRB p. 120):
 * - Base: 1 AoO/round.
 * - Combat Reflexes: 1 + max(0, Dex mod) AoOs/round.
 */
export function computeTokenMaxAoOs(enemy: Pick<DragEnemyCandidate, "hasCombatReflexes" | "dexMod">): number {
  if (!enemy.hasCombatReflexes) return 1;
  const dex = Number.isFinite(Number(enemy.dexMod)) ? Math.trunc(Number(enemy.dexMod)) : 0;
  return 1 + Math.max(0, dex);
}

/**
 * Compute exact PF1e CRB p. 87 Acrobatics Tumble DC:
 * - Threatened square: CMD
 * - Through opponent's space: CMD + 5
 * - Each additional opponent beyond the first: +2 cumulative
 * - Full speed: +10
 * - Difficult / obstructed terrain: +2
 */
export function computeMovementAcrobaticsDc(input: {
  readonly cmd: number;
  readonly throughEnemySpace: boolean;
  readonly additionalOpponents: number;
  readonly fullSpeed: boolean;
  readonly difficultTerrain: boolean;
}): number {
  const baseCmd = Number.isFinite(Number(input.cmd)) ? Math.trunc(Number(input.cmd)) : 10;
  const extraFoes = Math.max(0, Math.floor(Number(input.additionalOpponents) || 0));
  return (
    baseCmd
    + (input.throughEnemySpace ? 5 : 0)
    + extraFoes * 2
    + (input.fullSpeed ? 10 : 0)
    + (input.difficultTerrain ? 2 : 0)
  );
}

/**
 * Bounded `moverId + pathHash` deduplication window preventing repeated `updateToken` hooks
 * from posting duplicate movement AoO cards within `windowMs` (default 1500 ms).
 */
export class MovementAooDeduper {
  readonly #windowMs: number;
  readonly #recent = new Map<string, number>();

  constructor(windowMs = MOVEMENT_AOO_DEDUPE_WINDOW_MS) {
    this.#windowMs = Math.max(0, Math.floor(Number(windowMs) || MOVEMENT_AOO_DEDUPE_WINDOW_MS));
  }

  shouldEmit(moverId: string, pathHash: string, nowMs = Date.now()): boolean {
    const key = `${moverId}|${pathHash}`;
    // Prune stale entries when map grows
    if (this.#recent.size > 64) {
      for (const [k, ts] of this.#recent) {
        if (nowMs - ts >= this.#windowMs) this.#recent.delete(k);
      }
    }
    const prev = this.#recent.get(key);
    if (prev !== undefined && nowMs - prev < this.#windowMs) {
      return false;
    }
    this.#recent.set(key, nowMs);
    return true;
  }

  clear(): void {
    this.#recent.clear();
  }
}

function formatModeSummary(mode: DragMovementMode): string {
  switch (mode) {
    case "acrobatics-half":
      return "Acrobatics (Half Speed)";
    case "acrobatics-full":
      return "Acrobatics (Full Speed)";
    case "withdraw":
      return "Withdraw";
    case "charge":
      return "Charge";
    case "five-foot-step":
      return "5-ft Step";
    default:
      return "Move";
  }
}

/**
 * Partition committed movement provocations into:
 * 1. `publicCard`: visible provoking foes (Acrobatics tumble + AoO prompts; privacy-safe).
 * 2. `gmAmbushCard`: hidden / invisible / SECRET provoking foes (whispered strictly to GM).
 */
export function buildMovementResolutionPayloads(input: {
  readonly mover: {
    readonly id: string;
    readonly name: string;
    readonly documentUuid?: string | null;
    readonly actorUuid?: string | null;
  };
  readonly plan: DragMovementPlan;
  readonly visibleThreats: readonly MovementThreatInput[];
  readonly hiddenThreats?: readonly MovementThreatInput[];
  readonly difficultTerrain?: boolean;
  readonly idPrefix?: string;
}): MovementResolutionPayloads {
  const difficultTerrain = Boolean(input.difficultTerrain);
  const fullSpeed = input.plan.mode === "acrobatics-full";
  const acrobaticsRequested = input.plan.acrobaticsRollRequired
    || input.plan.mode === "acrobatics-half"
    || input.plan.mode === "acrobatics-full";
  const idPrefix = input.idPrefix ?? `move-${input.mover.id}-${Date.now().toString(36)}`;

  const toThreatEntries = (
    list: readonly MovementThreatInput[],
    isAmbush: boolean,
  ): MovementThreatEntry[] => {
    const out: MovementThreatEntry[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const e = item.enemy;
      if (!e.id || seen.has(e.id)) continue;
      const additionalOpponents = seen.size;
      seen.add(e.id);
      const maxAoOs = computeTokenMaxAoOs(e);
      const used = Math.max(0, Math.floor(Number(e.aoosUsedThisRound ?? 0) || 0));
      const remaining = Math.max(0, maxAoOs - used);
      const cmd = Number.isFinite(Number(e.cmd)) ? Math.trunc(Number(e.cmd)) : 10;
      const dc = computeMovementAcrobaticsDc({
        cmd,
        throughEnemySpace: item.throughEnemySpace,
        additionalOpponents,
        fullSpeed,
        difficultTerrain,
      });
      out.push(
        Object.freeze({
          enemyId: e.id,
          enemyUuid: e.documentUuid ?? null,
          enemyActorUuid: e.actorUuid ?? null,
          enemyName: e.name ?? "Enemy",
          stepIndex: item.stepIndex,
          throughEnemySpace: item.throughEnemySpace,
          hidden: e.hidden === true,
          invisible: e.invisible === true,
          rawDisposition: typeof e.rawDisposition === "number" ? e.rawDisposition : -1,
          authoritativeDc: dc,
          cmd,
          aoosMax: maxAoOs,
          aoosRemaining: remaining,
          status: isAmbush ? "provoked" : (acrobaticsRequested ? "pending" : "provoked"),
          acrobaticsRollTotal: null,
        }),
      );
    }
    return out;
  };

  // Enforce strict privacy partition even if caller passed mixed lists
  const pureVisibleInputs: MovementThreatInput[] = [];
  const pureHiddenInputs: MovementThreatInput[] = [];
  for (const item of [...input.visibleThreats, ...(input.hiddenThreats ?? [])]) {
    if (isEnemyHiddenOrAmbush(item.enemy)) {
      pureHiddenInputs.push(item);
    } else {
      pureVisibleInputs.push(item);
    }
  }

  const visibleEntries = toThreatEntries(pureVisibleInputs, false);
  const hiddenEntries = toThreatEntries(pureHiddenInputs, true);

  const publicCard: MovementAooCardState | null = visibleEntries.length > 0
    ? Object.freeze({
        id: `${idPrefix}-public`,
        moverTokenId: input.mover.id,
        moverTokenUuid: input.mover.documentUuid ?? null,
        moverActorUuid: input.mover.actorUuid ?? null,
        moverName: input.mover.name,
        mode: input.plan.mode,
        modeLabel: formatModeSummary(input.plan.mode),
        totalDistanceFt: input.plan.totalDistanceFt,
        pathHash: input.plan.pathHash,
        difficultTerrain,
        acrobaticsRequested,
        acrobaticsAttempted: false,
        acrobaticsFullSpeed: fullSpeed,
        acrobaticsRollTotal: null,
        acrobaticsRolledAt: null,
        dismissed: false,
        isAmbushWhisper: false,
        threats: Object.freeze(visibleEntries),
        original_book_verified: false,
      })
    : null;

  const gmAmbushCard: MovementAooCardState | null = hiddenEntries.length > 0
    ? Object.freeze({
        id: `${idPrefix}-ambush`,
        moverTokenId: input.mover.id,
        moverTokenUuid: input.mover.documentUuid ?? null,
        moverActorUuid: input.mover.actorUuid ?? null,
        moverName: input.mover.name,
        mode: input.plan.mode,
        modeLabel: formatModeSummary(input.plan.mode),
        totalDistanceFt: input.plan.totalDistanceFt,
        pathHash: input.plan.pathHash,
        difficultTerrain,
        acrobaticsRequested: false,
        acrobaticsAttempted: false,
        acrobaticsFullSpeed: fullSpeed,
        acrobaticsRollTotal: null,
        acrobaticsRolledAt: null,
        dismissed: false,
        isAmbushWhisper: true,
        threats: Object.freeze(hiddenEntries),
        original_book_verified: false,
      })
    : null;

  return Object.freeze({ publicCard, gmAmbushCard });
}

/**
 * Deep-clones a `MovementAooCardState` into a plain mutable object/array tree safe for
 * Foundry v14 `ChatMessage.create`, `message.update`, and `message.setFlag`
 * (`DocumentFlagsField._cleanType -> #reconstructOperators` mutates array indices in place
 * and throws `TypeError: Cannot assign to read only property '0'` on frozen arrays).
 */
export function cloneMutableMovementAooFlagPayload(
  state: MovementAooCardState,
): MovementAooCardState {
  try {
    if (typeof structuredClone === "function") {
      return structuredClone(state);
    }
  } catch {
    // Fall through to JSON clone
  }
  return JSON.parse(JSON.stringify(state)) as MovementAooCardState;
}

/**
 * Strip exact NPC CMD / Acrobatics DCs from public ChatMessage flags under GM Privacy Mode
 * so player clients NEVER receive enemy CMD numbers over the wire!
 */
export function sanitizeMovementCardStateForPublic(
  state: MovementAooCardState,
  gmPrivacyMode: boolean,
): MovementAooCardState {
  if (!gmPrivacyMode || state.isAmbushWhisper) {
    return state;
  }
  return Object.freeze({
    ...state,
    threats: Object.freeze(
      state.threats.map((t) =>
        Object.freeze({
          ...t,
          authoritativeDc: null,
          cmd: null,
        }),
      ),
    ),
  });
}

function statusMeta(status: MovementThreatStatus): { label: string; cssClass: string } {
  switch (status) {
    case "avoided":
      return { label: "Avoided", cssClass: "avoided" };
    case "aoo-rolled":
      return { label: "AoO Rolled", cssClass: "rolled" };
    case "dismissed":
      return { label: "Dismissed", cssClass: "dismissed" };
    case "provoked":
      return { label: "Provoked", cssClass: "provoked" };
    default:
      return { label: "Pending", cssClass: "pending" };
  }
}

/**
 * Build the Handlebars template context for `public/templates/chat/movement-aoo-card.hbs`.
 */
export function buildMovementAooCardViewModel(
  state: MovementAooCardState,
  options: { readonly viewer?: "player" | "gm"; readonly gmPrivacyMode?: boolean } = {},
): MovementAooCardViewModel {
  const viewer = options.viewer ?? "player";
  const gmPrivacyMode = options.gmPrivacyMode !== false;
  const showExactDc = state.isAmbushWhisper || viewer === "gm" || !gmPrivacyMode;

  const threats: MovementThreatViewRow[] = state.threats.map((t) => {
    const meta = statusMeta(t.status);
    const dcLabel = showExactDc && typeof t.authoritativeDc === "number"
      ? `DC ${t.authoritativeDc}`
      : null;
    const noAoosRemaining = t.aoosRemaining <= 0;
    const canRollAoo = !state.dismissed
      && t.status !== "avoided"
      && t.status !== "dismissed"
      && t.status !== "aoo-rolled";
    return Object.freeze({
      enemyId: t.enemyId,
      enemyUuid: t.enemyUuid,
      enemyName: t.enemyName,
      throughEnemySpace: t.throughEnemySpace,
      status: t.status,
      statusClass: meta.cssClass,
      statusLabel: meta.label,
      dcLabel,
      aoosRemaining: t.aoosRemaining,
      aoosMax: t.aoosMax,
      noAoosRemaining,
      canRollAoo,
    });
  });

  const canRollAcrobatics = !state.dismissed
    && !state.isAmbushWhisper
    && !state.acrobaticsAttempted
    && state.threats.some((t) => t.status === "pending" || t.status === "provoked");

  const acrobaticsSummary = state.acrobaticsAttempted && state.acrobaticsRollTotal !== null
    ? `Acrobatics ${state.acrobaticsRollTotal}${state.acrobaticsFullSpeed ? " (Full Speed +10)" : ""}${state.difficultTerrain ? " (Difficult Terrain +2)" : ""}`
    : null;

  return Object.freeze({
    cardTitle: state.isAmbushWhisper ? "Hidden Ambush AoO" : "Movement & Attacks of Opportunity",
    moverTokenId: state.moverTokenId,
    moverTokenUuid: state.moverTokenUuid,
    moverActorUuid: state.moverActorUuid,
    moverName: state.moverName,
    modeLabel: state.modeLabel,
    totalDistanceFt: state.totalDistanceFt,
    difficultTerrain: state.difficultTerrain,
    isAmbushWhisper: state.isAmbushWhisper,
    dismissed: state.dismissed,
    showExactDc,
    acrobaticsAttempted: state.acrobaticsAttempted,
    acrobaticsSummary,
    canRollAcrobatics,
    threats: Object.freeze(threats),
    original_book_verified: false,
  });
}

/**
 * Evaluate a mover's Acrobatics tumble check against every threatening foe's CRB p. 87 DC.
 * Accepts optional `liveDcOverrides` (keyed by `enemyId`) so GM-authoritative live CMD lookup
 * resolves pass/fail accurately even when public card flags redacted enemy CMD!
 */
export function resolveMovementAcrobaticsRoll(
  state: MovementAooCardState,
  rollTotal: number,
  liveDcOverrides?: Readonly<Record<string, number>>,
): {
  readonly nextState: MovementAooCardState;
  readonly avoidedEnemyIds: readonly string[];
  readonly provokedEnemyIds: readonly string[];
} {
  const total = Math.trunc(Number(rollTotal) || 0);
  const avoidedEnemyIds: string[] = [];
  const provokedEnemyIds: string[] = [];

  const nextThreats = state.threats.map((t, idx) => {
    if (t.status === "dismissed" || t.status === "aoo-rolled") {
      return t;
    }
    const dc = liveDcOverrides?.[t.enemyId]
      ?? t.authoritativeDc
      ?? computeMovementAcrobaticsDc({
        cmd: t.cmd ?? 10,
        throughEnemySpace: t.throughEnemySpace,
        additionalOpponents: idx,
        fullSpeed: state.acrobaticsFullSpeed,
        difficultTerrain: state.difficultTerrain,
      });
    const avoided = total >= dc;
    if (avoided) avoidedEnemyIds.push(t.enemyId);
    else provokedEnemyIds.push(t.enemyId);

    return Object.freeze({
      ...t,
      status: (avoided ? "avoided" : "provoked") as MovementThreatStatus,
      acrobaticsRollTotal: total,
    });
  });

  const nextState: MovementAooCardState = Object.freeze({
    ...state,
    acrobaticsAttempted: true,
    acrobaticsRollTotal: total,
    acrobaticsRolledAt: Date.now(),
    threats: Object.freeze(nextThreats),
  });

  return Object.freeze({
    nextState,
    avoidedEnemyIds: Object.freeze(avoidedEnemyIds),
    provokedEnemyIds: Object.freeze(provokedEnemyIds),
  });
}

/**
 * Check & debit one AoO reaction from a threatening foe on a movement AoO card.
 * Enforces `0` remaining warning cleanly without going negative.
 */
export function debitMovementAooReaction(
  state: MovementAooCardState,
  enemyId: string,
): {
  readonly allowed: boolean;
  readonly warning: string | null;
  readonly remainingAfter: number;
  readonly nextState: MovementAooCardState;
} {
  const target = state.threats.find((t) => t.enemyId === enemyId);
  if (!target) {
    return Object.freeze({
      allowed: false,
      warning: "Threatening combatant was not found on this movement card.",
      remainingAfter: 0,
      nextState: state,
    });
  }
  if (state.dismissed || target.status === "dismissed") {
    return Object.freeze({
      allowed: false,
      warning: "This movement prompt has already been dismissed.",
      remainingAfter: target.aoosRemaining,
      nextState: state,
    });
  }
  if (target.status === "avoided") {
    return Object.freeze({
      allowed: false,
      warning: `${state.moverName} avoided ${target.enemyName}'s Attack of Opportunity with Acrobatics.`,
      remainingAfter: target.aoosRemaining,
      nextState: state,
    });
  }
  if (target.aoosRemaining <= 0) {
    return Object.freeze({
      allowed: false,
      warning: `${target.enemyName} has 0 Attacks of Opportunity remaining this round.`,
      remainingAfter: 0,
      nextState: state,
    });
  }

  const remainingAfter = Math.max(0, target.aoosRemaining - 1);
  const nextThreats = state.threats.map((t) =>
    t.enemyId === enemyId
      ? Object.freeze({
          ...t,
          aoosRemaining: remainingAfter,
          status: "aoo-rolled" as MovementThreatStatus,
        })
      : t,
  );
  const nextState: MovementAooCardState = Object.freeze({
    ...state,
    threats: Object.freeze(nextThreats),
  });

  return Object.freeze({
    allowed: true,
    warning: null,
    remainingAfter,
    nextState,
  });
}

/**
 * Mark a movement AoO card dismissed cleanly.
 */
export function dismissMovementAooCard(state: MovementAooCardState): MovementAooCardState {
  return Object.freeze({
    ...state,
    dismissed: true,
    threats: Object.freeze(
      state.threats.map((t) =>
        t.status === "aoo-rolled" || t.status === "avoided"
          ? t
          : Object.freeze({ ...t, status: "dismissed" as MovementThreatStatus }),
      ),
    ),
  });
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch
  ));
}

/**
 * Escaped fallback HTML renderer mirroring `public/templates/chat/movement-aoo-card.hbs`
 * for headless/test environments without Foundry `renderTemplate`.
 */
export function renderMovementAooCardFallbackHtml(vm: MovementAooCardViewModel): string {
  const rowsHtml = vm.threats
    .map((t) => {
      const dcBadge = vm.showExactDc && t.dcLabel
        ? `<span class="pf1-next-card__tag">${escapeHtml(t.dcLabel)}</span>`
        : "";
      const spaceBadge = t.throughEnemySpace
        ? `<span class="pf1-next-card__tag">Through Space</span>`
        : "";
      const aooBtn = t.canRollAoo
        ? `<button type="button" class="pf1-next-card__btn ${t.noAoosRemaining ? "pf1-next-card__btn--subtle" : "pf1-next-card__btn--apply"}" data-action="rollMovementAoo" data-enemy-id="${escapeHtml(t.enemyId)}"${t.enemyUuid ? ` data-enemy-uuid="${escapeHtml(t.enemyUuid)}"` : ""} data-mover-id="${escapeHtml(vm.moverTokenId)}"${vm.moverTokenUuid ? ` data-mover-uuid="${escapeHtml(vm.moverTokenUuid)}"` : ""} aria-label="Roll Attack of Opportunity for ${escapeHtml(t.enemyName)}" data-tooltip="${t.noAoosRemaining ? "0 AoOs remaining this round" : `Roll AoO (${t.aoosRemaining}/${t.aoosMax} remaining)`}">Roll AoO (${t.aoosRemaining}/${t.aoosMax})</button>`
        : "";
      return `<li class="pf1-next-card__row pf1-next-movement-card__row" data-enemy-id="${escapeHtml(t.enemyId)}" data-status="${escapeHtml(t.status)}"><div class="pf1-next-card__row-main"><span class="pf1-next-card__attack-label">${escapeHtml(t.enemyName)}</span><span class="pf1-next-card__actions">${spaceBadge}${dcBadge}<span class="pf1-next-card__badge pf1-next-movement-card__badge--${escapeHtml(t.statusClass)}">${escapeHtml(t.statusLabel)}</span>${aooBtn}</span></div></li>`;
    })
    .join("");

  const acroBtn = vm.canRollAcrobatics
    ? `<button type="button" class="pf1-next-card__btn pf1-next-card__btn--apply" data-action="rollMovementAcrobatics" data-mover-id="${escapeHtml(vm.moverTokenId)}"${vm.moverTokenUuid ? ` data-mover-uuid="${escapeHtml(vm.moverTokenUuid)}"` : ""} aria-label="Roll Acrobatics to tumble" data-tooltip="Roll Acrobatics (Tumble)">Roll Acrobatics (Tumble)</button>`
    : "";
  const dismissBtn = !vm.dismissed
    ? `<button type="button" class="pf1-next-card__btn pf1-next-card__btn--subtle" data-action="dismissMovementAoo" aria-label="Dismiss movement prompt" data-tooltip="Dismiss movement prompt">Dismiss</button>`
    : "";
  const acroSummary = vm.acrobaticsSummary
    ? `<p class="pf1-next-card__subtitle">${escapeHtml(vm.acrobaticsSummary)}</p>`
    : "";

  return `<article class="pf1-next-card pf1-next-movement-card" data-mover-id="${escapeHtml(vm.moverTokenId)}" data-ambush="${vm.isAmbushWhisper ? "true" : "false"}"><header class="pf1-next-card__header"><div class="pf1-next-card__title-group"><h3 class="pf1-next-card__title">${escapeHtml(vm.cardTitle)}</h3><p class="pf1-next-card__subtitle">${escapeHtml(vm.moverName)} · ${vm.totalDistanceFt} ft. · ${escapeHtml(vm.modeLabel)}</p>${acroSummary}</div></header>${acroBtn || dismissBtn ? `<div class="pf1-next-movement-card__controls">${acroBtn}${dismissBtn}</div>` : ""}<ul class="pf1-next-card__outcomes pf1-next-movement-card__list">${rowsHtml}</ul></article>`;
}
