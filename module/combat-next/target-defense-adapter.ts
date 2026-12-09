/**
 * Shared PF1 v12/v14 DataModel & Legacy Target Defense / Trait Adapter.
 *
 * Single source of truth used by `ActorPF#resolveDamageDefenses`, `alt-tactical-bridge.mjs`,
 * and `foundry-bindings.ts` (GM-side deterministic chat card hydration).
 *
 * Handles BOTH live Foundry PF1 v12/v14 DataModels:
 * - `system.traits.dr` & `system.traits.eres` as direct `Array`s where `entry.types` is a `Set<string>`
 * - `system.traits.di`, `dv`, `ci`, `creatureTypes`, `creatureSubtypes` as `pf1.components.Trait`
 *   objects exposing `.total` (`Set`), `.standard` (`Set`), and `.custom` (`Set`)
 * - `weapon.system.properties` as a `Set<string>`
 * AND legacy v10/mock shapes (`{ value: [...] }` and plain arrays/objects).
 */

import {
  normalizeDamageTrait,
  type DamageReductionSpec,
  type EnergyResistanceSpec,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import type { TargetCombatProfile } from "./action-resolver";

const COVER_AC_BONUSES: Readonly<Record<string, number>> = Object.freeze({
  none: 0,
  partial: 2,
  cover: 4,
  improved: 8,
});

export interface ExtractedActorDefenses {
  readonly dr: readonly DamageReductionSpec[];
  readonly energyResistance: readonly EnergyResistanceSpec[];
  readonly energyImmunity: readonly string[];
  readonly energyVulnerability: readonly string[];
  readonly conditionImmunity: readonly string[];
  readonly hardness: number;
  readonly incorporeal: boolean;
  readonly isObject: boolean;
  readonly immuneCritical: boolean;
  readonly immunePrecision: boolean;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes: readonly string[];
}

export interface TargetProfileOverrides {
  readonly cover?: string;
  readonly targetProne?: boolean;
  readonly concealmentPercent?: number;
  readonly concealmentOverride?: number;
}

export interface ExtendedTargetCombatProfile extends TargetCombatProfile {
  readonly tokenUuid: string | null;
  readonly alignment: string;
  readonly isEvil: boolean;
  readonly isProne: boolean;
}

/**
 * Unwrap a PF1 v12/v14 resistance list (`Array`, `Set`, or legacy `{ value: Array | Set }`).
 */
export function unwrapResistanceList(raw: unknown): unknown[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (raw instanceof Set) return Array.from(raw);
  if (typeof raw === "object" && "value" in raw) {
    const val = (raw as { value?: unknown }).value;
    if (Array.isArray(val)) return val;
    if (val instanceof Set) return Array.from(val);
  }
  return [];
}

/**
 * Unwrap `entry.types` from either a PF1 v12/v14 `SetField` (`Set<string>`) or a plain `Array`.
 */
export function unwrapEntryTypes(rawTypes: unknown): string[] {
  let list: unknown[];
  if (rawTypes instanceof Set) list = Array.from(rawTypes);
  else if (Array.isArray(rawTypes)) list = rawTypes;
  else if (rawTypes && typeof (rawTypes as Iterable<unknown>)[Symbol.iterator] === "function" && typeof rawTypes !== "string") {
    list = Array.from(rawTypes as Iterable<unknown>);
  } else {
    list = [];
  }
  const out: string[] = [];
  for (const item of list) {
    const str = typeof item === "string"
      ? item.trim()
      : (item && typeof item === "object" && "id" in item ? String((item as { id?: unknown }).id ?? "").trim() : "");
    if (str.length > 0 && str !== "-" && str !== "—") {
      out.push(str);
    }
  }
  return out;
}

/**
 * Unwrap a PF1 `Trait` component (`.total`, `.standard`, `.custom`), `Set`, `Array`, or `{ value }`
 * into deduplicated lowercase strings.
 */
export function unwrapTraitList(raw: unknown): string[] {
  if (!raw) return [];
  const collected = new Set<string>();
  const addFrom = (src: unknown): void => {
    if (!src || typeof src === "string") return;
    if (typeof (src as Iterable<unknown>)[Symbol.iterator] === "function") {
      for (const item of src as Iterable<unknown>) {
        const s = typeof item === "string"
          ? item.trim().toLowerCase()
          : (item && typeof item === "object" && "id" in item ? String((item as { id?: unknown }).id ?? "").trim().toLowerCase() : "");
        if (s.length > 0) collected.add(s);
      }
    }
  };

  if (typeof raw === "object") {
    const rec = raw as { total?: unknown; standard?: unknown; custom?: unknown; value?: unknown };
    if (rec.total !== undefined) {
      addFrom(rec.total);
    } else {
      let hadNamed = false;
      if (rec.standard !== undefined) {
        addFrom(rec.standard);
        hadNamed = true;
      }
      if (rec.custom !== undefined) {
        addFrom(rec.custom);
        hadNamed = true;
      }
      if (rec.value !== undefined) {
        addFrom(rec.value);
        hadNamed = true;
      }
      if (!hadNamed) {
        addFrom(raw);
      }
    }
  }
  return Array.from(collected);
}

/**
 * Check a PF1 weapon `properties` field whether stored as a v12/v14 `Set<string>` or legacy object map.
 */
export function hasWeaponProperty(props: unknown, ...keys: readonly string[]): boolean {
  if (!props) return false;
  if (props instanceof Set) {
    for (const k of keys) {
      if (props.has(k) || props.has(k.toLowerCase())) return true;
    }
    return false;
  }
  if (typeof props === "object") {
    const rec = props as Record<string, unknown>;
    for (const k of keys) {
      if (Boolean(rec[k] ?? rec[k.toLowerCase()])) return true;
    }
  }
  return false;
}

/**
 * Extract normalized `DR`, `ER`, `DI`, `DV`, `CI`, `Hardness`, `Incorporeal`, and creature-type
 * immunities from a live Foundry PF1 actor (supports v12/v14 DataModels and legacy shapes).
 */
export function extractActorDefenses(actor: unknown): ExtractedActorDefenses {
  const rec = (actor ?? {}) as {
    system?: {
      traits?: Record<string, unknown>;
      attributes?: { conditions?: Record<string, unknown> };
    };
  };
  const traits = rec.system?.traits ?? {};
  const conds = rec.system?.attributes?.conditions ?? {};

  const dr: DamageReductionSpec[] = [];
  for (const rawEntry of unwrapResistanceList(traits.dr)) {
    const entry = rawEntry as { amount?: unknown; types?: unknown; operator?: unknown; logic?: unknown } | null;
    const value = Number(entry?.amount ?? 0);
    if (!(value > 0)) continue;
    const bypassTraits = unwrapEntryTypes(entry?.types);
    const bypassLogic: "none" | "or" | "and" = bypassTraits.length === 0
      ? "none"
      : (entry?.operator === false || entry?.logic === "and" ? "and" : "or");
    dr.push({
      value,
      bypassLogic,
      bypassTraits,
      sourceLabel: bypassTraits.length > 0
        ? `DR ${value}/${bypassTraits.join(bypassLogic === "and" ? " and " : " or ")}`
        : `DR ${value}/—`,
    });
  }

  const energyResMap = new Map<string, number>();
  for (const rawEntry of unwrapResistanceList(traits.eres)) {
    const entry = rawEntry as { amount?: unknown; types?: unknown } | null;
    const value = Number(entry?.amount ?? 0);
    if (!(value > 0)) continue;
    for (const t of unwrapEntryTypes(entry?.types)) {
      const key = normalizeDamageTrait(t);
      energyResMap.set(key, Math.max(energyResMap.get(key) ?? 0, value));
    }
  }
  const energyResistance: EnergyResistanceSpec[] = Array.from(energyResMap, ([energyType, value]) => ({
    energyType,
    value,
    sourceLabel: `ER ${value} (${energyType})`,
  }));

  const energyImmunity = [...new Set(unwrapTraitList(traits.di).map(normalizeDamageTrait))];
  const energyVulnerability = [...new Set(unwrapTraitList(traits.dv).map(normalizeDamageTrait))];
  const conditionImmunity = unwrapTraitList(traits.ci);
  const creatureTypes = unwrapTraitList(traits.creatureTypes);
  const creatureSubtypes = unwrapTraitList(traits.creatureSubtypes);

  const incorporeal = creatureSubtypes.includes("incorporeal") || Boolean(conds.incorporeal);
  const actorType = String((actor as { type?: unknown })?.type ?? "").toLowerCase();
  const isObject = actorType === "object" || creatureTypes.includes("object") || Boolean(traits.isObject);
  const immuneCritAndPrecision =
    creatureTypes.some((t) => t === "ooze" || t === "elemental" || t === "swarm")
    || creatureSubtypes.includes("swarm");
  const hardness = Math.max(0, Number(traits.hardness ?? 0) || 0);

  return {
    dr,
    energyResistance,
    energyImmunity,
    energyVulnerability,
    conditionImmunity,
    hardness,
    incorporeal,
    isObject,
    immuneCritical: immuneCritAndPrecision,
    immunePrecision: immuneCritAndPrecision,
    creatureTypes,
    creatureSubtypes,
  };
}

/**
 * Build a full `TargetCombatProfile` directly from a Foundry Token (or TokenDocument)
 * for `resolveAction` and GM-side deterministic chat card hydration.
 */
export function buildTargetCombatProfileFromToken(
  targetToken: unknown,
  overrides: TargetProfileOverrides = {},
): ExtendedTargetCombatProfile | null {
  if (!targetToken || typeof targetToken !== "object") return null;
  const tok = targetToken as {
    id?: string;
    uuid?: string;
    name?: string;
    document?: { uuid?: string; id?: string; name?: string; actor?: unknown };
    actor?: {
      id?: string;
      name?: string;
      statuses?: Set<string>;
      items?: Iterable<Record<string, unknown>>;
      system?: {
        attributes?: {
          ac?: { normal?: { total?: number }; touch?: { total?: number }; flatFooted?: { total?: number } };
          cmd?: { total?: number; flatFootedTotal?: number };
          conditions?: Record<string, unknown>;
        };
        details?: { alignment?: string };
      };
    };
  };
  const actor = tok.actor ?? (tok.document?.actor as typeof tok.actor) ?? null;
  const sys = actor?.system ?? {};
  const ac = sys.attributes?.ac ?? {};
  const cmd = sys.attributes?.cmd ?? {};
  const conds = sys.attributes?.conditions ?? {};
  const statuses = actor?.statuses instanceof Set ? actor.statuses : new Set<string>();

  const coverBonus = COVER_AC_BONUSES[overrides.cover ?? "none"] ?? 0;
  const isProne = Boolean(overrides.targetProne ?? conds.prone ?? statuses.has("prone"));
  const invisible = Boolean(conds.invisible ?? statuses.has("invisible"));

  const autoConceal = invisible ? 50 : 0;
  const concealmentPercent = overrides.concealmentOverride === undefined
    ? Math.max(autoConceal, Number(overrides.concealmentPercent ?? 0))
    : Number(overrides.concealmentOverride) || 0;

  const extracted = extractActorDefenses(actor);
  const items = Array.from(actor?.items ?? []);
  const isItemActive = (item: Record<string, unknown>): boolean => {
    const itemSys = item.system as { disabled?: boolean; active?: boolean; equipped?: boolean } | undefined;
    if (itemSys?.disabled) return false;
    if (item.type === "buff" && itemSys?.active === false) return false;
    if (item.type === "equipment" && itemSys?.equipped === false) return false;
    return true;
  };
  const hasUncannyDodge = items.some(
    (i) => isItemActive(i) && /\buncanny\s+dodge\b/i.test(String(i.name ?? "")),
  );

  let mirrorImages = 0;
  let fortificationPercent = 0;
  for (const item of items) {
    if (!isItemActive(item)) continue;
    const itemSys = item.system as { active?: boolean; level?: number; equipped?: boolean } | undefined;
    const name = String(item.name ?? "").toLowerCase();
    if (item.type === "buff" && itemSys?.active && name.includes("mirror image")) {
      mirrorImages = Math.max(mirrorImages, Number(itemSys.level ?? 4));
    }
    if (item.type === "equipment" || item.type === "buff" || item.type === "feat") {
      if (name.includes("heavy fortification")) fortificationPercent = Math.max(fortificationPercent, 75);
      else if (name.includes("moderate fortification")) fortificationPercent = Math.max(fortificationPercent, 50);
      else if (name.includes("light fortification")) fortificationPercent = Math.max(fortificationPercent, 25);
    }
  }

  const alignment = String(sys.details?.alignment ?? "").trim().toLowerCase();
  const isEvil = alignment === "le" || alignment === "ne" || alignment === "ce" || /\bevil\b/.test(alignment);
  const defense: TargetDefenseProfile = {
    ...(extracted.dr.length > 0 ? { dr: extracted.dr } : {}),
    ...(extracted.energyResistance.length > 0 ? { energyResistance: extracted.energyResistance } : {}),
    ...(extracted.energyImmunity.length > 0 ? { energyImmunity: extracted.energyImmunity } : {}),
    ...(extracted.energyVulnerability.length > 0 ? { energyVulnerability: extracted.energyVulnerability } : {}),
    ...(extracted.hardness > 0 ? { hardness: extracted.hardness } : {}),
    ...(extracted.isObject ? { isObject: true } : {}),
    ...(extracted.incorporeal ? { incorporeal: true } : {}),
    ...(extracted.immuneCritical ? { immuneCritical: true } : {}),
    ...(extracted.immunePrecision ? { immunePrecision: true } : {}),
  };

  return {
    tokenId: String(tok.id ?? tok.document?.id ?? actor?.id ?? "target"),
    tokenUuid: tok.document?.uuid ?? tok.uuid ?? null,
    name: String(tok.name ?? tok.document?.name ?? actor?.name ?? "Target"),
    alignment,
    isEvil,
    ac: Number(ac.normal?.total ?? 10) + coverBonus,
    touchAc: Number(ac.touch?.total ?? 10) + coverBonus,
    flatFootedAc: Number(ac.flatFooted?.total ?? 10) + coverBonus,
    cmd: Number(cmd.total ?? 10),
    flatFootedCmd: Number(cmd.flatFootedTotal ?? 10),
    isFlatFooted: Boolean(conds.flatFooted ?? statuses.has("flatFooted")),
    hasUncannyDodge,
    concealmentPercent,
    invisible,
    ...(mirrorImages > 0 ? { mirrorImages } : {}),
    ...(fortificationPercent > 0 ? { fortificationPercent } : {}),
    defense,
    isProne,
  };
}
