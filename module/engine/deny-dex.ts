/**
 * Pure PF1e Deny-Dex-to-AC Cause Lattice & Shared Uncanny Dodge Helpers.
 *
 * Grounded in:
 * - formal/PF1e/BonusAlgebra.lean
 * - formal/PF1e/CegarHardening.lean
 * - formal/PF1e/CharacterLegality.lean
 * - module/registry/conditions.mjs (all 12 core `loseDexToAC` status IDs & aliases)
 *
 * Provenance: original_book_verified: false.
 */

/**
 * Canonical normalized causes that deny Dexterity bonus (and positive Dodge bonuses) to AC & CMD.
 *
 * - Uncanny-Dodge-exempt causes: `"flatFooted"` and `"invisible-attacker"`.
 * - Non-exempt causes: all 11 remaining core `loseDexToAC` status conditions plus `"feinted"` and `"other"`.
 */
export type DenyDexCause =
  | "flatFooted"
  | "invisible-attacker"
  | "blind"
  | "cowering"
  | "dying"
  | "helpless"
  | "paralyzed"
  | "petrified"
  | "pinned"
  | "sleep"
  | "stable"
  | "stunned"
  | "unconscious"
  | "feinted"
  | "other";

/** All 12 core status IDs in `module/registry/conditions.mjs` that carry `flags: ["loseDexToAC"]`. */
export const CORE_LOSE_DEX_STATUS_IDS: readonly DenyDexCause[] = Object.freeze([
  "blind",
  "cowering",
  "dying",
  "flatFooted",
  "helpless",
  "paralyzed",
  "petrified",
  "pinned",
  "sleep",
  "stable",
  "stunned",
  "unconscious",
]);

/** Causes negated by Uncanny Dodge (CRB p. 34, 68). */
export const UNCANNY_DODGE_EXEMPT_CAUSES: ReadonlySet<DenyDexCause> = new Set<DenyDexCause>([
  "flatFooted",
  "invisible-attacker",
]);

/** Causes that impose effective Dexterity 0 (-5 Dex modifier) per PF1e Helpless rules (CRB p. 567). */
export const EFFECTIVE_DEX_ZERO_CAUSES: ReadonlySet<DenyDexCause> = new Set<DenyDexCause>([
  "dying",
  "helpless",
  "paralyzed",
  "petrified",
  "sleep",
  "stable",
  "unconscious",
]);

const STATUS_TO_DENY_DEX_CAUSE: Readonly<Record<string, DenyDexCause>> = Object.freeze({
  flatfooted: "flatFooted",
  "flat-footed": "flatFooted",
  flat_footed: "flatFooted",
  "invisible-attacker": "invisible-attacker",
  invisible_attacker: "invisible-attacker",
  invisibleattacker: "invisible-attacker",
  blind: "blind",
  blinded: "blind",
  cowering: "cowering",
  dying: "dying",
  helpless: "helpless",
  paralyzed: "paralyzed",
  petrified: "petrified",
  pinned: "pinned",
  sleep: "sleep",
  asleep: "sleep",
  sleeping: "sleep",
  stable: "stable",
  stunned: "stunned",
  stun: "stunned",
  unconscious: "unconscious",
  feinted: "feinted",
  climbing: "other",
  running: "other",
  immobilized: "other",
  bound: "other",
  "tied-up": "other",
  tied_up: "other",
  tiedup: "other",
  dead: "other",
  other: "other",
});

/**
 * Normalizes any core `conditions.mjs` status ID, `conditions-next.ts` ID, or alias
 * into a canonical `DenyDexCause`, or `null` when that status does not deny Dex to AC.
 */
export function normalizeDenyDexStatusId(raw: string | null | undefined): DenyDexCause | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === "flatFooted") return "flatFooted";
  const lower = trimmed.toLowerCase();
  return STATUS_TO_DENY_DEX_CAUSE[lower] ?? null;
}

export interface CollectDenyDexCausesInput {
  /** Active status IDs or condition IDs on the actor (e.g. `actor.statuses` or `input.conditions`). */
  readonly statusIds?: Iterable<string> | null;
  /**
   * True when ANY non-status source (item/buff/feature `changeFlags.loseDexToAC`, spell flag, etc.)
   * denies Dexterity to AC. Collected independently BEFORE merging status flags so `"other"` is
   * preserved even when `"flatFooted"` is simultaneously active.
   */
  readonly hasNonStatusLoseDexFlag?: boolean;
  /** Explicit additional causes (e.g. `"invisible-attacker"`, `"feinted"`, or upstream `baseline.denyDexCauses`). */
  readonly extraCauses?: Iterable<DenyDexCause | string> | null;
}

/**
 * Builds the canonical `DenyDexCause` set for an actor or target.
 */
export function collectDenyDexCauses(input: CollectDenyDexCausesInput): ReadonlySet<DenyDexCause> {
  const causes = new Set<DenyDexCause>();

  if (input.hasNonStatusLoseDexFlag) {
    causes.add("other");
  }

  if (input.statusIds) {
    for (const rawId of input.statusIds) {
      const normalized = normalizeDenyDexStatusId(rawId);
      if (normalized) causes.add(normalized);
    }
  }

  if (input.extraCauses) {
    for (const rawCause of input.extraCauses) {
      if (typeof rawCause !== "string") continue;
      const trimmed = rawCause.trim();
      if (!trimmed) continue;
      const normalized = normalizeDenyDexStatusId(trimmed);
      causes.add(normalized ?? "other");
    }
  }

  return causes;
}

interface UncannyDodgeItemLike {
  readonly type?: string;
  readonly name?: string;
  readonly isActive?: boolean;
  readonly enabled?: boolean;
  readonly system?: {
    readonly tag?: string;
    readonly disabled?: boolean;
    readonly active?: boolean;
    readonly equipped?: boolean;
  };
}

const UNCANNY_DODGE_EXCLUDED_ITEM_TYPES = new Set<string>([
  "skill",
  "spell",
  "consumable",
  "loot",
  "container",
]);

const UNCANNY_DODGE_EQUIPPABLE_TYPES = new Set<string>(["equipment", "weapon"]);

const NEGATED_UNCANNY_DODGE_RE =
  /(?:\b(?:no|without|lose|loses|lost|negate|negates|negated|suppress|suppresses|suppressed|bypass|bypasses|ignore|ignores|denied|deny|anti[-\s]?)\s+(?:improved\s+)?uncanny\s+dodge\b|\buncanny\s+dodge\s+(?:negated|suppressed|lost|disabled|denied)\b)/i;

export interface UncannyDodgeActorLike {
  readonly items?: Iterable<UncannyDodgeItemLike> | null;
  readonly rollOptions?: ReadonlySet<string> | readonly string[] | null;
  readonly hasUncannyDodge?: boolean;
  readonly pf1eNext?: {
    readonly stage1?: { readonly activeOptions?: ReadonlySet<string> | readonly string[] };
  };
}

function hasOption(
  opts: ReadonlySet<string> | readonly string[] | null | undefined,
  key: string,
): boolean {
  if (!opts) return false;
  if (opts instanceof Set) return opts.has(key);
  return Array.isArray(opts) && opts.includes(key);
}

/**
 * Single shared Uncanny Dodge detector across pipeline, bonus-ledger, legacy actor prep,
 * target-defense-adapter, and action-resolver.
 * Matches active features/items named `Uncanny Dodge` (including `Improved Uncanny Dodge`)
 * OR the `self:feature:uncanny-dodge` roll option.
 */
export function hasUncannyDodge(
  actorOrOptions: UncannyDodgeActorLike | ReadonlySet<string> | readonly string[] | null | undefined,
): boolean {
  if (!actorOrOptions) return false;

  if (actorOrOptions instanceof Set || Array.isArray(actorOrOptions)) {
    return (
      hasOption(actorOrOptions, "self:feature:uncanny-dodge") ||
      hasOption(actorOrOptions, "self:feature:improved-uncanny-dodge")
    );
  }

  const actor = actorOrOptions as UncannyDodgeActorLike;
  if (actor.hasUncannyDodge === true) return true;

  if (
    hasOption(actor.rollOptions, "self:feature:uncanny-dodge") ||
    hasOption(actor.rollOptions, "self:feature:improved-uncanny-dodge") ||
    hasOption(actor.pf1eNext?.stage1?.activeOptions, "self:feature:uncanny-dodge") ||
    hasOption(actor.pf1eNext?.stage1?.activeOptions, "self:feature:improved-uncanny-dodge")
  ) {
    return true;
  }

  if (actor.items) {
    for (const item of actor.items) {
      if (!item) continue;
      const itemType = typeof item.type === "string" ? item.type.trim().toLowerCase() : "";
      if (itemType && UNCANNY_DODGE_EXCLUDED_ITEM_TYPES.has(itemType)) continue;
      if (item.isActive === false || item.enabled === false) continue;
      if (item.system?.disabled === true) continue;
      if (item.system?.equipped === false) continue;
      if (itemType === "buff" && item.system?.active === false) continue;
      if (itemType && UNCANNY_DODGE_EQUIPPABLE_TYPES.has(itemType) && item.system?.equipped !== true && item.isActive !== true) {
        continue;
      }
      const lowerName = String(item.name ?? "").trim().toLowerCase();
      if (NEGATED_UNCANNY_DODGE_RE.test(lowerName)) continue;
      const lowerTag = String(item.system?.tag ?? "").trim().toLowerCase();
      if (
        lowerName.includes("uncanny dodge") ||
        lowerTag === "uncannydodge" ||
        lowerTag === "uncanny-dodge" ||
        lowerTag === "improveduncannydodge" ||
        lowerTag === "improved-uncanny-dodge"
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Returns true iff at least one active Dex-denial cause survives Uncanny Dodge exemption.
 *
 * Exact Lean / Master Spec v2.5 L1.2 law:
 *   `effectiveDenyDex(causes, ud) = (causes \ {"flatFooted", "invisible-attacker"} if ud else causes).size > 0`
 */
export function effectiveDenyDex(
  causes: ReadonlySet<DenyDexCause> | Iterable<DenyDexCause> | null | undefined,
  actorHasUncannyDodge: boolean,
): boolean {
  if (!causes) return false;
  for (const cause of causes) {
    if (actorHasUncannyDodge && UNCANNY_DODGE_EXEMPT_CAUSES.has(cause)) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Returns true iff the actor loses Dexterity and positive Dodge bonuses on Flat-Footed AC / CMD.
 *
 * Exact Master Spec v2.5 L1.2 law:
 *   `flatFootedDeniesDex(causes, ud) = !ud || effectiveDenyDex(causes, ud)`
 */
export function flatFootedDeniesDex(
  causes: ReadonlySet<DenyDexCause> | Iterable<DenyDexCause> | null | undefined,
  actorHasUncannyDodge: boolean,
): boolean {
  return !actorHasUncannyDodge || effectiveDenyDex(causes, actorHasUncannyDodge);
}

/**
 * Returns true iff any active cause imposes Helpless effective Dexterity 0 (-5 Dex modifier).
 */
export function hasEffectiveDexZeroCause(
  causes: ReadonlySet<DenyDexCause> | Iterable<DenyDexCause> | null | undefined,
): boolean {
  if (!causes) return false;
  for (const cause of causes) {
    if (EFFECTIVE_DEX_ZERO_CAUSES.has(cause)) return true;
  }
  return false;
}
