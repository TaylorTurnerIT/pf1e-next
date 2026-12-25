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
  collectDenyDexCauses,
  hasUncannyDodge as actorHasUncannyDodge,
  type DenyDexCause,
} from "../engine/deny-dex";
import {
  computeLegacyBucketTotal,
  getCanonicalChangeSourceKey,
  normalizeLegacyBucketKey,
  replayOrderedSaveOperations,
  type LegacyChangeConstraints,
  type SaveReplayOperation,
  type SaveReplaySegment,
} from "../engine/legacy-change-reducer";
import { evaluatePredicate } from "../engine/predicate-evaluator";
import type { PredicateStatement, SaveKey } from "../engine/types";
import {
  extractArmorEnchantmentsAndMaterial,
  type FoundryLikeItem,
} from "../rules/pipeline-item-metadata";
import {
  normalizeDamageTrait,
  type DamageReductionSpec,
  type EnergyResistanceSpec,
  type SaveDefenseFeatures,
  type TargetDefenseProfile,
} from "../engine/resistance-dr";
import type { TargetCombatProfile } from "./action-resolver";
import {
  DEFAULT_TOKEN_SPATIAL_REGISTRY,
  type SpatialResolutionFailureReason,
  type SpatialTokenRef,
  type TokenAuraState,
  type TokenSpatialRegistry,
} from "./aura-manager";
import {
  normalizeDisposition,
  type SpellCastContextMetadata,
  type SpellTargetInput,
  type TargetDisposition,
  type TargetSaves,
} from "./spell-resolver";
import {
  evaluateSpellDefenseProtections,
  type ConcealmentSourceSpec,
  type ProtectionAlignmentKey,
} from "./spell-defense-mechanics";

const COVER_AC_BONUSES: Readonly<Record<string, number>> = Object.freeze({
  none: 0,
  partial: 2,
  cover: 4,
  improved: 8,
});

export interface ExtractedDamageReductionSpec extends DamageReductionSpec {
  readonly poolMax?: number | null;
}

export interface ExtractedEnergyResistanceSpec extends EnergyResistanceSpec {
  readonly poolMax?: number | null;
}

export interface ExtractedActorDefenses {
  readonly dr: readonly ExtractedDamageReductionSpec[];
  readonly energyResistance: readonly ExtractedEnergyResistanceSpec[];
  readonly energyImmunity: readonly string[];
  readonly energyVulnerability: readonly string[];
  readonly conditionImmunity: readonly string[];
  readonly hardness: number;
  readonly incorporeal: boolean;
  readonly isObject: boolean;
  readonly immuneCritical: boolean;
  readonly immunePrecision: boolean;
  readonly swarmSize?: "fine" | "diminutive" | "tiny";
  readonly regeneration?: {
    readonly amount: number;
    readonly suppressedBy: readonly string[];
    readonly suppressedByGroups?: readonly (readonly string[])[];
  };
  readonly negativeEnergyAffinity?: boolean;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes: readonly string[];
  readonly sr: number;
  readonly fortificationPercent: number;
  readonly ghostTouchArmorBonus: number;
  readonly ghostTouchArmorSlotBonus: number;
  readonly ghostTouchShieldSlotBonus: number;
  readonly saves: TargetSaves;
  readonly saveFeatures: SaveDefenseFeatures;
}

/**
 * Bijectively encode arbitrary keys (such as Foundry UUIDs containing `.` or `0.5` ratios) into
 * dot-free flat object keys so Foundry VTT `expandObject` never splits them into nested paths
 * and v14 `Document#update` flag patches never throw or silently miss entries.
 */
export function encodeFoundryFlagKey(rawKey: string): string {
  return String(rawKey).replace(/~/g, "~t").replace(/\./g, "~d");
}

/**
 * Build a Foundry v14-safe map update patch for removing keys from a flag object (`appliedOps.ids`,
 * `appliedButtons`, `drPoolRemaining`, `erPoolRemaining`). Uses Foundry v14 `ForcedReplacement` when
 * present (zero `-=` deprecation warnings, zero dotted-key errors) and falls back to dot-free `-=`
 * deletion keys in unit-test environments without Foundry operators loaded.
 */
export function buildFoundryFlagMapReplacePatch(
  flagPath: string,
  nextMap: Record<string, unknown>,
  removedKeys: readonly string[],
): Record<string, unknown> {
  if (removedKeys.length === 0) return {};
  const forcedReplacement = (globalThis as {
    foundry?: {
      data?: {
        operators?: {
          ForcedReplacement?: { create?: (val: unknown) => unknown };
        };
      };
    };
  }).foundry?.data?.operators?.ForcedReplacement;
  if (typeof forcedReplacement?.create === "function") {
    return { [flagPath]: forcedReplacement.create(nextMap) };
  }
  const patch: Record<string, unknown> = {};
  for (const key of removedKeys) {
    patch[`${flagPath}.-=${key}`] = null;
  }
  return patch;
}

export interface TargetProfileOverrides {
  readonly cover?: string;
  readonly targetProne?: boolean;
  readonly concealmentPercent?: number;
  readonly concealmentOverride?: number;
}

const CANONICAL_PF1_CREATURE_TYPES: ReadonlySet<string> = new Set([
  "aberration",
  "animal",
  "construct",
  "dragon",
  "fey",
  "humanoid",
  "magical beast",
  "monstrous humanoid",
  "ooze",
  "outsider",
  "plant",
  "undead",
  "vermin",
]);

function unwrapTraitOrStringList(raw: unknown): string[] {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  return unwrapTraitList(raw);
}

function getBuffConcealmentPercent(lowerName: string): { percent: number; isInvisibility: boolean } {
  if (
    /\b(?:see|purge|reveal|negate|counter|detect|locate|dispel|suppress)\s+invisibility\b/i.test(lowerName)
    || /\binvisibility\s+(?:purge|alarm|ward|detector|bane|negation|suppression)\b/i.test(lowerName)
  ) {
    return { percent: 0, isInvisibility: false };
  }
  if (/(?:^|\b)(?:greater\s+|mass\s+|improved\s+|swift\s+)?invisibility\b/i.test(lowerName)) {
    return { percent: 50, isInvisibility: true };
  }
  if (/\bdisplacement\b/i.test(lowerName) || /\bblink\b/i.test(lowerName)) {
    return { percent: 50, isInvisibility: false };
  }
  if (/\bblur\b/i.test(lowerName)) {
    return { percent: 20, isInvisibility: false };
  }
  return { percent: 0, isInvisibility: false };
}

export interface ExtendedTargetCombatProfile extends TargetCombatProfile {
  readonly tokenUuid: string | null;
  readonly alignment: string;
  readonly isEvil: boolean;
  readonly isProne: boolean;
  readonly sr: number;
  readonly ghostTouchArmorBonus: number;
  readonly incorporealTouchAc: number;
  readonly armorAcBonus: number;
  readonly shieldAcBonus: number;
  readonly creatureTypes: readonly string[];
  readonly creatureSubtypes: readonly string[];
  readonly isUndead: boolean;
  readonly isConstruct: boolean;
  readonly hasFreedomOfMovement: boolean;
  readonly hasDeathWard: boolean;
  readonly hasMindBlank: boolean;
  readonly hasTrueSeeing: boolean;
  readonly hasSeeInvisibility: boolean;
}

/**
 * Computes effective Touch AC against either a normal touch attack (armor/shield excluded)
 * or an incorporeal touch attack (Ghost Touch armor/shield AC bonuses count per CRB p. 463).
 */
export function computeEffectiveTouchAc(
  target: Pick<ExtendedTargetCombatProfile, "touchAc"> & { readonly ghostTouchArmorBonus?: number },
  options: { readonly isIncorporealAttack?: boolean } = {},
): number {
  if (options.isIncorporealAttack === true) {
    return target.touchAc + Math.max(0, Number(target.ghostTouchArmorBonus ?? 0) || 0);
  }
  return target.touchAc;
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
 * Checks whether an actor item is broken without triggering the deprecated
 * Foundry `ItemPhysicalPF#isBroken` getter when `system.broken`, `system.isBroken`,
 * or `item.broken` are present.
 */
function isBrokenActorItem(item: Record<string, unknown>): boolean {
  const itemSys = item.system as { broken?: boolean; isBroken?: boolean } | undefined;
  if (itemSys?.broken === true || itemSys?.isBroken === true || item.broken === true) {
    return true;
  }
  if (
    typeof itemSys?.broken === "boolean" ||
    typeof itemSys?.isBroken === "boolean" ||
    typeof item.broken === "boolean"
  ) {
    return false;
  }
  return item.isBroken === true;
}

/**
 * Extract normalized `DR`, `ER`, `DI`, `DV`, `CI`, `Hardness`, `Incorporeal`, and creature-type
 * immunities from a live Foundry PF1 actor, merging BOTH PF1e-Next `stage4.derived.defenses`
 * Rule Elements AND live Foundry v12/v14 `actor.system.traits` (single source of truth shared
 * between Attack target profiles and Actor Apply!).
 */
export function extractActorDefenses(actor: unknown): ExtractedActorDefenses {
  const rec = (actor ?? {}) as {
    pf1eNext?: {
      stage4?: {
        derived?: {
          defenses?: {
            dr?: readonly {
              value?: unknown;
              bypassLogic?: "none" | "or" | "and";
              bypassTraits?: readonly string[];
              poolMax?: number | null;
              stackExplicit?: boolean;
              sourceLabel?: string;
            }[];
            energyResistance?:
              | Map<string, number>
              | ReadonlyMap<string, number>
              | Record<string, number>
              | readonly {
                  id?: string;
                  energyType?: unknown;
                  value?: unknown;
                  poolMax?: number | null;
                  poolRemaining?: number | null;
                  sourceLabel?: string;
                }[];
            energyResistancePools?: readonly {
              id?: string;
              energyType?: unknown;
              value?: unknown;
              poolMax?: number | null;
              poolRemaining?: number | null;
              sourceLabel?: string;
            }[];
            hardness?: unknown;
            damageImmunities?: Iterable<string>;
            conditionImmunities?: Iterable<string>;
            vulnerabilities?: Iterable<string>;
            incorporeal?: boolean;
            isObject?: boolean;
            immunePrecision?: boolean;
            immuneCritical?: boolean;
            negativeEnergyAffinity?: boolean;
            swarmSize?: "fine" | "diminutive" | "tiny" | null;
            regeneration?: {
              amount?: unknown;
              suppressedBy?: readonly string[];
              suppressedByGroups?: readonly (readonly string[])[];
            } | null;
          };
        };
      };
    };
    system?: {
      traits?: Record<string, unknown>;
      attributes?: { conditions?: Record<string, unknown> };
      details?: { race?: unknown };
    };
  };
  const nextDefenses = rec.pf1eNext?.stage4?.derived?.defenses;
  const traits = rec.system?.traits ?? {};
  const conds = rec.system?.attributes?.conditions ?? {};
  const actorRec = actor as {
    flags?: Record<string, Record<string, unknown> | undefined>;
    getFlag?: (scope: string, key: string) => unknown;
  } | null;
  const persistedDrPools = (
    actorRec?.flags?.["pf1-next"]?.drPoolRemaining
    ?? actorRec?.getFlag?.("pf1-next", "drPoolRemaining")
  ) as Record<string, unknown> | undefined;
  const persistedErPools = (
    actorRec?.flags?.["pf1-next"]?.erPoolRemaining
    ?? actorRec?.getFlag?.("pf1-next", "erPoolRemaining")
  ) as Record<string, unknown> | undefined;
  const readPersistedPool = (map: Record<string, unknown> | undefined, poolId: string): number | null => {
    if (!map || typeof map !== "object") return null;
    const encoded = encodeFoundryFlagKey(poolId);
    const raw = Object.prototype.hasOwnProperty.call(map, encoded)
      ? map[encoded]
      : (Object.prototype.hasOwnProperty.call(map, poolId) ? map[poolId] : undefined);
    return typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : null;
  };

  const dr: ExtractedDamageReductionSpec[] = [];
  if (Array.isArray(nextDefenses?.dr)) {
    for (let idx = 0; idx < nextDefenses.dr.length; idx += 1) {
      const reEntry = nextDefenses.dr[idx];
      const value = Number(reEntry?.value ?? 0);
      if (!(value > 0)) continue;
      const bypassTraits = Array.isArray(reEntry?.bypassTraits)
        ? reEntry.bypassTraits.map((t: unknown) => String(t).trim()).filter(Boolean)
        : [];
      const bypassLogic: "none" | "or" | "and" = reEntry?.bypassLogic === "and" || reEntry?.bypassLogic === "or" || reEntry?.bypassLogic === "none"
        ? reEntry.bypassLogic
        : (bypassTraits.length === 0 ? "none" : "or");
      const entryId = typeof (reEntry as { id?: unknown })?.id === "string" && (reEntry as { id: string }).id.length > 0
        ? (reEntry as { id: string }).id
        : `re-dr:${idx}:${bypassLogic}:${bypassTraits.join(",")}:${value}`;
      const rawPoolMax = reEntry?.poolMax;
      const poolMax = typeof rawPoolMax === "number" && Number.isFinite(rawPoolMax) ? Math.max(0, Math.floor(rawPoolMax)) : null;
      const rawPoolRem = (reEntry as { poolRemaining?: unknown })?.poolRemaining;
      const persistedRem = readPersistedPool(persistedDrPools, entryId);
      let poolRemaining: number | null = null;
      if (persistedRem !== null) {
        poolRemaining = poolMax !== null ? Math.min(poolMax, persistedRem) : persistedRem;
      } else if (typeof rawPoolRem === "number" && Number.isFinite(rawPoolRem)) {
        poolRemaining = Math.max(0, Math.floor(rawPoolRem));
      } else if (poolMax !== null) {
        poolRemaining = poolMax;
      }
      dr.push({
        id: entryId,
        value,
        bypassLogic,
        bypassTraits,
        ...(poolMax !== null ? { poolMax } : {}),
        ...(poolRemaining !== null ? { poolRemaining } : {}),
        ...(reEntry?.stackExplicit ? { stackExplicit: true } : {}),
        sourceLabel: reEntry?.sourceLabel ?? (
          bypassTraits.length > 0
            ? `DR ${value}/${bypassTraits.join(bypassLogic === "and" ? " and " : " or ")}`
            : `DR ${value}/—`
        ),
      });
    }
  }
  for (const rawEntry of unwrapResistanceList(traits.dr)) {
    const entry = rawEntry as { amount?: unknown; formula?: unknown; types?: unknown; operator?: unknown; logic?: unknown } | null;
    const rawVal = entry?.amount ?? (entry?.formula !== undefined && Number.isFinite(Number(entry.formula)) ? Number(entry.formula) : 0);
    const value = Number(rawVal ?? 0);
    if (!(value > 0)) continue;
    const bypassTraits = unwrapEntryTypes(entry?.types);
    const bypassLogic: "none" | "or" | "and" = bypassTraits.length === 0
      ? "none"
      : (entry?.operator === false || entry?.operator === "and" || entry?.logic === "and" ? "and" : "or");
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
  const finiteErPools: ExtractedEnergyResistanceSpec[] = [];
  const pushFiniteErEntry = (
    reEntry: {
      id?: unknown;
      energyType?: unknown;
      value?: unknown;
      poolMax?: unknown;
      poolRemaining?: unknown;
      sourceLabel?: unknown;
    } | null | undefined,
    idx: number,
  ): void => {
    const value = Number(reEntry?.value ?? 0);
    if (!(value > 0)) return;
    const energyType = normalizeDamageTrait(String(reEntry?.energyType ?? ""));
    if (!energyType) return;
    const entryId = typeof reEntry?.id === "string" && reEntry.id.length > 0
      ? reEntry.id
      : `re-er:${idx}:${energyType}:${value}`;
    const rawPoolMax = reEntry?.poolMax;
    const poolMax = typeof rawPoolMax === "number" && Number.isFinite(rawPoolMax)
      ? Math.max(0, Math.floor(rawPoolMax))
      : null;
    const rawPoolRem = reEntry?.poolRemaining;
    const persistedRem = readPersistedPool(persistedErPools, entryId);
    let poolRemaining: number | null = null;
    if (persistedRem !== null) {
      poolRemaining = poolMax !== null ? Math.min(poolMax, persistedRem) : persistedRem;
    } else if (typeof rawPoolRem === "number" && Number.isFinite(rawPoolRem)) {
      poolRemaining = Math.max(0, Math.floor(rawPoolRem));
    } else if (poolMax !== null) {
      poolRemaining = poolMax;
    }
    if (poolRemaining === null && poolMax === null) {
      energyResMap.set(energyType, Math.max(energyResMap.get(energyType) ?? 0, value));
      return;
    }
    finiteErPools.push({
      id: entryId,
      energyType,
      value,
      ...(poolMax !== null ? { poolMax } : {}),
      ...(poolRemaining !== null ? { poolRemaining } : {}),
      sourceLabel: typeof reEntry?.sourceLabel === "string" && reEntry.sourceLabel.length > 0
        ? reEntry.sourceLabel
        : `ER ${value} (${energyType})`,
    });
  };
  if (Array.isArray(nextDefenses?.energyResistancePools)) {
    for (let idx = 0; idx < nextDefenses.energyResistancePools.length; idx += 1) {
      pushFiniteErEntry(nextDefenses.energyResistancePools[idx], idx);
    }
  }
  const rawNextEr = nextDefenses?.energyResistance;
  if (Array.isArray(rawNextEr)) {
    for (let idx = 0; idx < rawNextEr.length; idx += 1) {
      pushFiniteErEntry(rawNextEr[idx], idx);
    }
  } else if (rawNextEr instanceof Map) {
    for (const [k, v] of rawNextEr.entries()) {
      const val = Number(v ?? 0);
      if (!(val > 0)) continue;
      const key = normalizeDamageTrait(String(k));
      energyResMap.set(key, Math.max(energyResMap.get(key) ?? 0, val));
    }
  } else if (rawNextEr && typeof rawNextEr === "object") {
    for (const [k, v] of Object.entries(rawNextEr)) {
      const val = Number(v ?? 0);
      if (!(val > 0)) continue;
      const key = normalizeDamageTrait(String(k));
      energyResMap.set(key, Math.max(energyResMap.get(key) ?? 0, val));
    }
  }
  for (const rawEntry of unwrapResistanceList(traits.eres)) {
    const entry = rawEntry as { amount?: unknown; formula?: unknown; types?: unknown } | null;
    const rawVal = entry?.amount ?? (entry?.formula !== undefined && Number.isFinite(Number(entry.formula)) ? Number(entry.formula) : 0);
    const value = Number(rawVal ?? 0);
    if (!(value > 0)) continue;
    for (const t of unwrapEntryTypes(entry?.types)) {
      const key = normalizeDamageTrait(t);
      energyResMap.set(key, Math.max(energyResMap.get(key) ?? 0, value));
    }
  }

  const nextDamageImmunities = nextDefenses?.damageImmunities
    ? Array.from(nextDefenses.damageImmunities, (s) => normalizeDamageTrait(String(s))).filter(Boolean)
    : [];
  const nextVulnerabilities = nextDefenses?.vulnerabilities
    ? Array.from(nextDefenses.vulnerabilities, (s) => normalizeDamageTrait(String(s))).filter(Boolean)
    : [];
  const nextConditionImmunities = nextDefenses?.conditionImmunities
    ? Array.from(nextDefenses.conditionImmunities, (s) => String(s).trim().toLowerCase()).filter(Boolean)
    : [];

  const energyImmunitySet = new Set<string>([
    ...nextDamageImmunities,
    ...unwrapTraitList(traits.di).map(normalizeDamageTrait),
  ]);
  const energyVulnerability = [...new Set([...nextVulnerabilities, ...unwrapTraitList(traits.dv).map(normalizeDamageTrait)])];
  const conditionImmunity = [...new Set([...nextConditionImmunities, ...unwrapTraitList(traits.ci)])];

  const actorItems = Array.from((actor as { items?: Iterable<Record<string, unknown>> } | null)?.items ?? []);
  const isBrokenItem = isBrokenActorItem;
  const isActiveActorItem = (item: Record<string, unknown>): boolean => {
    const itemSys = item.system as {
      disabled?: boolean;
      active?: boolean;
      equipped?: boolean;
    } | undefined;
    if (item.isActive === false || itemSys?.disabled) return false;
    if (item.type === "buff" && itemSys?.active === false) return false;
    if (item.type === "equipment" && itemSys?.equipped !== true) return false;
    return true;
  };

  // Extract creature types/subtypes from system.traits, embedded race items, AND system.details.race
  // BEFORE computing crit/precision/incorporeal/swarm/undead/construct immunities!
  const creatureTypeSet = new Set<string>(unwrapTraitList(traits.creatureTypes));
  const creatureSubtypeSet = new Set<string>(unwrapTraitList(traits.creatureSubtypes));
  let negativeEnergyAffinity = Boolean(nextDefenses?.negativeEnergyAffinity) || Boolean(traits.negativeEnergyAffinity);

  for (const item of actorItems) {
    const itemType = String(item.type ?? "").toLowerCase();
    const itemName = String(item.name ?? "");
    if (itemType === "race") {
      const raceSys = item.system as { creatureTypes?: unknown; creatureSubtypes?: unknown } | undefined;
      for (const ct of unwrapTraitOrStringList(raceSys?.creatureTypes)) creatureTypeSet.add(ct);
      for (const cst of unwrapTraitOrStringList(raceSys?.creatureSubtypes)) creatureSubtypeSet.add(cst);
      if (/\bdhampir\b/i.test(itemName)) negativeEnergyAffinity = true;
    } else if (isActiveActorItem(item) && (itemType === "feat" || itemType === "buff")) {
      const itemTag = String((item.system as { tag?: unknown } | undefined)?.tag ?? "").trim().toLowerCase();
      if (
        /\bnegative\s+energy\s+affinity\b/i.test(itemName)
        || itemTag === "negativeenergyaffinity"
        || itemTag === "negative-energy-affinity"
      ) {
        negativeEnergyAffinity = true;
      }
    }
  }

  const detailsRace = rec.system?.details?.race;
  if (typeof detailsRace === "string") {
    const raceLower = detailsRace.trim().toLowerCase();
    if (CANONICAL_PF1_CREATURE_TYPES.has(raceLower)) {
      creatureTypeSet.add(raceLower);
    }
    if (/\bdhampir\b/i.test(raceLower)) negativeEnergyAffinity = true;
  } else if (detailsRace && typeof detailsRace === "object") {
    const raceRec = detailsRace as { name?: unknown; creatureTypes?: unknown; creatureSubtypes?: unknown };
    for (const ct of unwrapTraitOrStringList(raceRec.creatureTypes)) creatureTypeSet.add(ct);
    for (const cst of unwrapTraitOrStringList(raceRec.creatureSubtypes)) creatureSubtypeSet.add(cst);
    if (typeof raceRec.name === "string" && /\bdhampir\b/i.test(raceRec.name)) {
      negativeEnergyAffinity = true;
    }
  }

  const creatureTypes = Array.from(creatureTypeSet);
  const creatureSubtypes = Array.from(creatureSubtypeSet);

  // Bestiary 1 pp. 307, 316: Undead and Constructs are immune to nonlethal and bleed damage.
  if (creatureTypes.includes("undead") || creatureTypes.includes("construct")) {
    energyImmunitySet.add("nonlethal");
    energyImmunitySet.add("bleed");
  }
  const energyImmunity = Array.from(energyImmunitySet);

  const hasSwarmTraitItem = actorItems.some(
    (item) => isActiveActorItem(item) && /\bswarm\s+traits\b/i.test(String(item.name ?? "")),
  );

  const incorporeal = Boolean(nextDefenses?.incorporeal) || creatureSubtypes.includes("incorporeal") || Boolean(conds.incorporeal);
  const actorType = String((actor as { type?: unknown })?.type ?? "").toLowerCase();
  const isObject = Boolean(nextDefenses?.isObject) || actorType === "object" || creatureTypes.includes("object") || Boolean(traits.isObject);
  // Bestiary 1 pp. 308, 313, 315; Bestiary 2 p. 9: Oozes, Swarms, Elementals (subtype!) immune to crit & precision; Aeons immune to crit.
  const immuneCritAndPrecision =
    creatureTypes.some((t) => t === "ooze" || t === "elemental" || t === "swarm")
    || creatureSubtypes.includes("elemental")
    || creatureSubtypes.includes("swarm")
    || hasSwarmTraitItem;
  const immuneCritical =
    Boolean(nextDefenses?.immuneCritical)
    || immuneCritAndPrecision
    || creatureSubtypes.includes("aeon");
  const immunePrecision = Boolean(nextDefenses?.immunePrecision) || immuneCritAndPrecision;
  const nextHardness = Math.max(0, Number(nextDefenses?.hardness ?? 0) || 0);
  const traitHardness = Math.max(0, Number(traits.hardness ?? 0) || 0);
  const hardness = Math.max(nextHardness, traitHardness);

  // Extract SR, Saves, and Save Defense Features (Evasion, Improved Evasion, Stalwart, Mettle, Improved Mettle, Armor Category)
  const attrs = (rec.system?.attributes ?? {}) as {
    sr?: { total?: unknown };
    savingThrows?: {
      fort?: { total?: unknown };
      ref?: { total?: unknown };
      will?: { total?: unknown };
    };
  };
  let sr = Math.max(0, Math.floor(Number(attrs.sr?.total ?? 0) || 0));
  const saves: TargetSaves = {
    fort: Math.trunc(Number(attrs.savingThrows?.fort?.total ?? 0) || 0),
    ref: Math.trunc(Number(attrs.savingThrows?.ref?.total ?? 0) || 0),
    will: Math.trunc(Number(attrs.savingThrows?.will?.total ?? 0) || 0),
  };

  let evasion = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.evasion);
  let improvedEvasion = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.improvedEvasion);
  let stalwart = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.stalwart);
  let mettle = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.mettle);
  let improvedMettle = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.improvedMettle);

  const ARMOR_RANK: Readonly<Record<"none" | "light" | "medium" | "heavy", number>> = {
    none: 0,
    light: 1,
    medium: 2,
    heavy: 3,
  };
  const RANK_TO_ARMOR: readonly ("none" | "light" | "medium" | "heavy")[] = ["none", "light", "medium", "heavy"];
  let maxArmorRank = ARMOR_RANK[
    ((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.armorCategory ?? "none")
  ] ?? 0;

  let fortificationPercent = 0;
  let ghostTouchArmorSlotBonus = 0;
  let ghostTouchShieldSlotBonus = 0;
  const itemDrSpecs: ExtractedDamageReductionSpec[] = [];

  for (const item of actorItems) {
    if (!isActiveActorItem(item)) continue;
    const itemName = String(item.name ?? "");
    const itemType = String(item.type ?? "").toLowerCase();
    // Skill items do not grant defensive traits; reading `.tag` on SkillModel emits deprecation warnings.
    if (itemType === "skill") continue;
    const itemSys = (item.system ?? {}) as {
      subType?: string;
      equipmentSubtype?: string;
      tag?: string;
      active?: boolean;
    };
    const subType = String(itemSys.subType ?? "").toLowerCase();
    const tag = String(itemSys.tag ?? "").toLowerCase();

    if (itemType === "equipment") {
      const armorMeta = extractArmorEnchantmentsAndMaterial(item as unknown as FoundryLikeItem);
      if (armorMeta.isArmorOrShield) {
        // Broken equipped armor still restricts Evasion/Stalwart (it is still heavy/medium armor being worn).
        if (armorMeta.kind === "armor") {
          const rank = ARMOR_RANK[armorMeta.effectiveArmorCategory] ?? 0;
          if (rank > maxArmorRank) maxArmorRank = rank;
        }
        // CRB p. 566: Broken armor/shields halve AC (including Ghost Touch AC), but retain
        // Adamantine DR, Fortification, Energy Resistance, and Spell Resistance.
        const broken = isBrokenItem(item);
        const effectiveGhostTouchAc = broken
          ? Math.floor(armorMeta.ghostTouchAcBonus / 2)
          : armorMeta.ghostTouchAcBonus;

        if (armorMeta.kind === "armor") {
          if (effectiveGhostTouchAc > ghostTouchArmorSlotBonus) {
            ghostTouchArmorSlotBonus = effectiveGhostTouchAc;
          }
        } else if (armorMeta.kind === "shield") {
          if (effectiveGhostTouchAc > ghostTouchShieldSlotBonus) {
            ghostTouchShieldSlotBonus = effectiveGhostTouchAc;
          }
        }

        // Strict non-stacking max wins across all equipped armor & shields (CRB p. 469).
        fortificationPercent = Math.max(fortificationPercent, armorMeta.fortificationPercent);
        sr = Math.max(sr, armorMeta.sr);
        for (const erSpec of armorMeta.energyResistance) {
          energyResMap.set(erSpec.energyType, Math.max(energyResMap.get(erSpec.energyType) ?? 0, erSpec.value));
        }
        for (const drSpec of armorMeta.dr) {
          itemDrSpecs.push(drSpec);
        }
        continue;
      }

      // Bracers of Armor grant a force armor bonus that applies against incorporeal touch attacks (CRB p. 500).
      if (!isBrokenItem(item) && /\bbracers\s+of\s+armor\b/i.test(itemName)) {
        const rawChanges = (itemSys as { changes?: unknown }).changes;
        const changesList = Array.isArray(rawChanges)
          ? rawChanges
          : (rawChanges && typeof rawChanges === "object" ? Object.values(rawChanges) : []);
        let bracerAc = 0;
        for (const ch of changesList) {
          const chRec = ch as { target?: unknown; formula?: unknown; value?: unknown } | null;
          if (String(chRec?.target ?? "").toLowerCase() === "aac") {
            const val = Math.floor(Number(chRec?.value ?? chRec?.formula ?? 0));
            if (Number.isFinite(val) && val > bracerAc) bracerAc = val;
          }
        }
        if (bracerAc <= 0) {
          const m = /\+(\d+)/.exec(itemName);
          if (m) bracerAc = Math.max(0, Math.floor(Number(m[1])));
        }
        if (bracerAc > ghostTouchArmorSlotBonus) {
          ghostTouchArmorSlotBonus = bracerAc;
        }
      }
    }

    if (itemType === "buff" || itemType === "feat") {
      if (itemType !== "buff" || itemSys.active === true) {
        const lowerName = itemName.toLowerCase();
        if (lowerName.includes("heavy fortification")) fortificationPercent = Math.max(fortificationPercent, 75);
        else if (lowerName.includes("moderate fortification")) fortificationPercent = Math.max(fortificationPercent, 50);
        else if (lowerName.includes("light fortification")) fortificationPercent = Math.max(fortificationPercent, 25);

        // Force armor/shield buffs (Mage Armor, Shield, Force Armor/Shield) apply against incorporeal touch attacks (CRB p. 308, 342).
        if (itemType === "buff" && itemSys.active === true) {
          const rawChanges = (itemSys as { changes?: unknown }).changes;
          const changesList = Array.isArray(rawChanges)
            ? rawChanges
            : (rawChanges && typeof rawChanges === "object" ? Object.values(rawChanges) : []);
          if (/\bmage\s+armor\b|\bforce\s+armor\b/i.test(lowerName)) {
            let forceArmor = 0;
            for (const ch of changesList) {
              const chRec = ch as { target?: unknown; formula?: unknown; value?: unknown } | null;
              const tgt = String(chRec?.target ?? "").toLowerCase();
              if (tgt === "aac" || tgt === "ac") {
                const val = Math.floor(Number(chRec?.value ?? chRec?.formula ?? 0));
                if (Number.isFinite(val) && val > forceArmor) forceArmor = val;
              }
            }
            if (forceArmor <= 0) forceArmor = 4;
            if (forceArmor > ghostTouchArmorSlotBonus) ghostTouchArmorSlotBonus = forceArmor;
          }
          // Exact Force shield buffs only ("Shield" / "Force Shield") targeting `sac` — NEVER Shield of Faith/Other/Law!
          const trimmedLower = lowerName.trim();
          if (/^(?:shield(?:\s*\([^)]*\)|\s+spell)?|force\s+shield(?:\s*\([^)]*\))?)$/i.test(trimmedLower)) {
            let forceShield = 0;
            let sawChanges = false;
            for (const ch of changesList) {
              if (!ch || typeof ch !== "object") continue;
              sawChanges = true;
              const chRec = ch as { target?: unknown; formula?: unknown; value?: unknown };
              const tgt = String(chRec.target ?? "").toLowerCase();
              if (tgt === "sac") {
                const val = Math.floor(Number(chRec.value ?? chRec.formula ?? 0));
                if (Number.isFinite(val) && val > forceShield) forceShield = val;
              }
            }
            if (!sawChanges) forceShield = 4;
            if (forceShield > ghostTouchShieldSlotBonus) ghostTouchShieldSlotBonus = forceShield;
          }
        }
      }
    }

    // Restrict Evasion / Stalwart / Mettle detection strictly to active class features, feats, buffs,
    // or equipped items (never spells, loot, consumables, or classes like "Stalwart Defender").
    const canGrantSaveFeature =
      itemType === "feat" || itemType === "buff" || itemType === "equipment";
    if (!canGrantSaveFeature) continue;

    if (/\bimproved\s+evasion\b/i.test(itemName) || tag === "improvedevasion" || tag === "improved-evasion") {
      improvedEvasion = true;
      evasion = true;
    } else if (/\bevasion\b/i.test(itemName) || tag === "evasion") {
      evasion = true;
    }
    if (/\bimproved\s+mettle\b/i.test(itemName) || tag === "improvedmettle" || tag === "improved-mettle") {
      improvedMettle = true;
      mettle = true;
    } else if (/\bmettle\b/i.test(itemName) || tag === "mettle") {
      mettle = true;
    }
    const isStalwartDefenderOrDrFeat =
      /\bstalwart\s+defender\b/i.test(itemName)
      || /\bimproved\s+stalwart\b/i.test(itemName)
      || (itemType === "feat" && subType !== "classfeat" && subType !== "classfeature" && !/inquisitor|save/i.test(itemName));
    if ((/\bstalwart\b/i.test(itemName) || tag === "stalwart") && !isStalwartDefenderOrDrFeat) {
      stalwart = true;
    }
  }

  // Merge item DR (Adamantine armor DR 1/2/3/—, Invulnerability DR 5/magic) with actor DR.
  // Same bypass signature takes max (non-stacking); distinct bypass types coexist so resolveDamage
  // applies whichever non-bypassed DR mitigates the most per hit. Finite pools & stackExplicit stay intact.
  const drSignature = (spec: ExtractedDamageReductionSpec): string => {
    const normTraits = spec.bypassTraits.map(normalizeDamageTrait).sort().join(",");
    return `${spec.bypassLogic}:${normTraits}`;
  };
  const constantDrBySig = new Map<string, number>();
  const finalDr: ExtractedDamageReductionSpec[] = [];
  for (const spec of [...dr, ...itemDrSpecs]) {
    const isConstantStandard = spec.poolRemaining === undefined && spec.poolMax === undefined && !spec.stackExplicit;
    if (!isConstantStandard) {
      finalDr.push(spec);
      continue;
    }
    const sig = drSignature(spec);
    const existingIdx = constantDrBySig.get(sig);
    if (existingIdx === undefined) {
      constantDrBySig.set(sig, finalDr.length);
      finalDr.push(spec);
    } else if (spec.value > finalDr[existingIdx]!.value) {
      finalDr[existingIdx] = spec;
    }
  }

  // Rebuild constant energyResistance entries so armor/shield ER merges with max-wins per element.
  const finalEnergyResistance: ExtractedEnergyResistanceSpec[] = [
    ...finiteErPools,
    ...Array.from(energyResMap, ([energyType, value]) => ({
      energyType,
      value,
      sourceLabel: `ER ${value} (${energyType})`,
    })),
  ];
  const ghostTouchArmorBonus = ghostTouchArmorSlotBonus + ghostTouchShieldSlotBonus;

  const actorStatuses = Array.from(
    (actor as { statuses?: Iterable<string> } | null)?.statuses ?? [],
    (s) => String(s ?? "").trim().toLowerCase(),
  );
  const helpless = Boolean((nextDefenses as { saveFeatures?: SaveDefenseFeatures } | undefined)?.saveFeatures?.helpless)
    || Boolean(
      conds.helpless || conds.paralyzed || conds.unconscious || conds.sleep || conds.petrified || conds.dying,
    )
    || actorStatuses.some((s) =>
      s === "helpless" || s === "paralyzed" || s === "unconscious" || s === "sleep" || s === "petrified" || s === "dying",
    );

  const saveFeatures: SaveDefenseFeatures = {
    ...(evasion ? { evasion: true } : {}),
    ...(improvedEvasion ? { improvedEvasion: true } : {}),
    ...(stalwart ? { stalwart: true } : {}),
    ...(mettle ? { mettle: true } : {}),
    ...(improvedMettle ? { improvedMettle: true } : {}),
    ...(helpless ? { helpless: true } : {}),
    armorCategory: RANK_TO_ARMOR[maxArmorRank] ?? "none",
  };

  // Extract Swarm constituent size ONLY for genuine swarms (creatureSubtypes/Types includes "swarm",
  // active "Swarm traits" item, or PF1e-Next `stage4.derived.defenses.swarmSize`).
  let swarmSize: "fine" | "diminutive" | "tiny" | undefined =
    nextDefenses?.swarmSize === "fine" || nextDefenses?.swarmSize === "diminutive" || nextDefenses?.swarmSize === "tiny"
      ? nextDefenses.swarmSize
      : undefined;
  const isSwarm =
    creatureTypes.includes("swarm")
    || creatureSubtypes.includes("swarm")
    || hasSwarmTraitItem;
  if (!swarmSize && isSwarm) {
    const parseSwarmSizeValue = (val: unknown): "fine" | "diminutive" | "tiny" | undefined => {
      if (typeof val === "number" && Number.isFinite(val)) {
        const idx = Math.trunc(val);
        if (idx === 0) return "fine";
        if (idx === 1) return "diminutive";
        if (idx === 2) return "tiny";
        return undefined;
      }
      if (typeof val === "string") {
        const s = val.trim().toLowerCase();
        if (s === "fine") return "fine";
        if (s === "dim" || s === "diminutive") return "diminutive";
        if (s === "tiny") return "tiny";
      }
      return undefined;
    };
    const rawSizeTrait = traits.size;
    if (rawSizeTrait && typeof rawSizeTrait === "object") {
      const sizeObj = rawSizeTrait as { value?: unknown; base?: unknown };
      if (typeof sizeObj.value === "number" && Number.isFinite(sizeObj.value)) {
        swarmSize = parseSwarmSizeValue(sizeObj.value);
      } else if (typeof sizeObj.value === "string" && sizeObj.value.trim().length > 0) {
        swarmSize = parseSwarmSizeValue(sizeObj.value);
      } else {
        swarmSize = parseSwarmSizeValue(sizeObj.base);
      }
    } else {
      swarmSize = parseSwarmSizeValue(rawSizeTrait);
    }
  }

  // Extract Regeneration from PF1e `system.traits.regen`, `nextDefenses.regeneration`, and/or
  // structured `flags["pf1-next"].regeneration`.
  // Single-pass longest-first regex prevents "cold iron" from also matching "cold".
  const REGEN_TOKEN_RE = /\b(alchemical\s+silver|cold[\s_-]+iron|ghost[\s_-]+touch|adamantine|bludgeoning|piercing|slashing|silver(?:ed)?|electric(?:ity)?|epic|acid|fire|cold|sonic|force|positive|negative|good|evil|lawful|chaotic)\b/gi;
  let regenAmount = 0;
  const regenSuppressedSet = new Set<string>();
  const regenGroups: string[][] = [];
  let hasConjunctionGroup = false;
  const addRegenToken = (raw: string): string | null => {
    const norm = normalizeDamageTrait(raw);
    if (norm && norm !== "none") {
      regenSuppressedSet.add(norm);
      return norm;
    }
    return null;
  };
  if (nextDefenses?.regeneration && typeof nextDefenses.regeneration === "object") {
    const nextAmt = Math.floor(Number(nextDefenses.regeneration.amount ?? 0));
    if (Number.isFinite(nextAmt) && nextAmt > 0) {
      regenAmount = Math.max(regenAmount, nextAmt);
      for (const entry of nextDefenses.regeneration.suppressedBy ?? []) {
        if (typeof entry === "string") addRegenToken(entry);
      }
      if (Array.isArray(nextDefenses.regeneration.suppressedByGroups)) {
        for (const group of nextDefenses.regeneration.suppressedByGroups) {
          const normGroup: string[] = [];
          for (const entry of group) {
            if (typeof entry === "string") {
              const tok = addRegenToken(entry);
              if (tok && !normGroup.includes(tok)) normGroup.push(tok);
            }
          }
          if (normGroup.length > 0) {
            regenGroups.push(normGroup.sort());
            if (normGroup.length > 1) hasConjunctionGroup = true;
          }
        }
      }
    }
  }
  const flagRegen = (
    actorRec?.flags?.["pf1-next"]?.regeneration
    ?? actorRec?.getFlag?.("pf1-next", "regeneration")
  ) as { amount?: unknown; suppressedBy?: unknown; suppressedByDamageTypes?: unknown } | undefined;
  if (flagRegen && typeof flagRegen === "object") {
    const amt = Math.floor(Number(flagRegen.amount ?? 0));
    if (Number.isFinite(amt) && amt > 0) {
      regenAmount = Math.max(regenAmount, amt);
      for (const list of [flagRegen.suppressedBy, flagRegen.suppressedByDamageTypes]) {
        if (Array.isArray(list)) {
          for (const entry of list) {
            if (typeof entry === "string") addRegenToken(entry);
          }
        }
      }
    }
  }
  const rawRegenStr = typeof traits.regen === "string"
    ? traits.regen.trim()
    : (typeof traits.regen === "number" && Number.isFinite(traits.regen) ? String(traits.regen) : "");
  if (rawRegenStr && !/^none$/i.test(rawRegenStr)) {
    const leadMatch = /^(\d+)\b/.exec(rawRegenStr);
    const parsedAmt = leadMatch ? Math.floor(Number(leadMatch[1])) : 0;
    if (parsedAmt > 0) {
      regenAmount = Math.max(regenAmount, parsedAmt);
      const clause = (/\(([^)]+)\)/.exec(rawRegenStr)?.[1] ?? rawRegenStr.replace(/^\d+\s*\/?\s*/, "")).trim();
      if (clause && !/^\s*none\s*$/i.test(clause)) {
        // Split disjunctive clauses on `or`, `,`, `;`, `/` — preserve `\band\b` as conjunction!
        for (const segment of clause.split(/\bor\b|[,;/]+/i)) {
          const conjParts = segment.split(/\band\b/i);
          const groupTokens: string[] = [];
          let nonEmptyConjParts = 0;
          for (const conjPart of conjParts) {
            let foundInPart = false;
            REGEN_TOKEN_RE.lastIndex = 0;
            for (let match = REGEN_TOKEN_RE.exec(conjPart); match !== null; match = REGEN_TOKEN_RE.exec(conjPart)) {
              const rawTok = match[1]!.toLowerCase();
              const norm = addRegenToken(rawTok === "silvered" ? "silver" : rawTok);
              if (norm) {
                foundInPart = true;
                if (!groupTokens.includes(norm)) groupTokens.push(norm);
              }
            }
            if (foundInPart) nonEmptyConjParts += 1;
          }
          if (groupTokens.length > 0) {
            const sortedGroup = [...groupTokens].sort();
            regenGroups.push(sortedGroup);
            if (nonEmptyConjParts >= 2 && sortedGroup.length >= 2) {
              hasConjunctionGroup = true;
            }
          }
        }
      }
    }
  }
  const regeneration = regenAmount > 0
    ? {
        amount: regenAmount,
        suppressedBy: Array.from(regenSuppressedSet).sort(),
        ...(hasConjunctionGroup ? { suppressedByGroups: regenGroups } : {}),
      }
    : undefined;

  return {
    dr: finalDr,
    energyResistance: finalEnergyResistance,
    energyImmunity,
    energyVulnerability,
    conditionImmunity,
    hardness,
    incorporeal,
    isObject,
    immuneCritical,
    immunePrecision,
    ...(swarmSize ? { swarmSize } : {}),
    ...(regeneration ? { regeneration } : {}),
    ...(negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
    creatureTypes,
    creatureSubtypes,
    sr,
    fortificationPercent,
    ghostTouchArmorBonus,
    ghostTouchArmorSlotBonus,
    ghostTouchShieldSlotBonus,
    saves,
    saveFeatures,
  };
}

/**
 * Resolve a strictly player-safe public name honoring Foundry Token `displayName` privacy modes
 * (`0` NONE, `10` CONTROL, `20` OWNER_HOVER, `40` OWNER hide NPC names from non-GM players),
 * independent of whether the current executing client is a GM or owner.
 */
export function getPublicTokenNameForPlayers(targetToken: unknown, isNpc = true): string {
  if (!targetToken || typeof targetToken !== "object") return "Target";
  const tok = targetToken as {
    name?: string;
    displayName?: number;
    document?: { name?: string; displayName?: number; actor?: { name?: string } };
    actor?: { name?: string };
  };
  const rawName = String(tok.name ?? tok.document?.name ?? tok.actor?.name ?? tok.document?.actor?.name ?? "Target");
  if (!isNpc) return rawName;
  const displayMode = tok.document?.displayName ?? tok.displayName;
  if (displayMode === 0 || displayMode === 10 || displayMode === 20 || displayMode === 40) {
    return "Target";
  }
  return rawName;
}

/**
 * Resolve a player-safe display name honoring Foundry Token `displayName` privacy modes
 * (`0` NONE, `10` CONTROL, `20` OWNER_HOVER, `40` OWNER hide names from non-owners).
 */
export function getPublicTokenNameForViewer(targetToken: unknown, isGM = false): string {
  if (!targetToken || typeof targetToken !== "object") return "Target";
  const tok = targetToken as {
    name?: string;
    displayName?: number;
    document?: { name?: string; displayName?: number; hidden?: boolean; actor?: { isOwner?: boolean; name?: string } };
    actor?: { isOwner?: boolean; name?: string };
  };
  const rawName = String(tok.name ?? tok.document?.name ?? tok.actor?.name ?? tok.document?.actor?.name ?? "Target");
  if (isGM) return rawName;
  const actor = tok.actor ?? tok.document?.actor;
  if (actor?.isOwner === true) return rawName;
  const displayMode = tok.document?.displayName ?? tok.displayName;
  if (displayMode === 0 || displayMode === 10 || displayMode === 20 || displayMode === 40) {
    return "Target";
  }
  return rawName;
}

/**
 * Compute contextual save modifier delta from active PF1e-Next deferred aura rules
 * (e.g., Paladin Aura of Courage `+4 morale` vs `fear`, Antipaladin Aura of Cowardice `-4` vs `fear`,
 * Bard Inspire Courage `+X morale` vs `charm`/`fear`, Magic Circle against Evil `+2 resistance` vs evil).
 *
 * Uses Master Spec v2.5 L1.3 ordered unclamped save replay:
 * 1. Recorded native save segment (`actor._pf1NextSaveReplaySegments[savePath]`), or
 * 2. Native `actor.changes` matching the save path / `allSavingThrows` (reconstructed post-`set` with constraints), or
 * 3. `actor.pf1eNext?.stage3?.ledger` ONLY when no native replay state and no native save input exist, or
 * 4. Canonical Lean BonusAlgebra reduction of the contextual entries alone.
 */
export interface ContextualSaveSpatialOptions {
  readonly spatialState?: TokenAuraState | null;
  readonly tokenRef?: SpatialTokenRef | null;
  readonly spatialRegistry?: TokenSpatialRegistry;
  readonly isPlayerAction?: boolean;
}

export type ContextualSaveDeltaResolution =
  | { readonly ok: true; readonly delta: number }
  | { readonly ok: false; readonly reason: SpatialResolutionFailureReason; readonly delta: 0 };

/**
 * Token-scoped contextual save modifier resolver (Master Spec v2.5 L1.3 & L2.6):
 * Reads spatial aura rules strictly from explicit `spatialOptions.spatialState` or
 * `TokenSpatialRegistry` keyed by `{sceneId, tokenId}` (NEVER legacy actor-wide `auraRules`).
 */
export function resolveContextualSaveDeltaForActor(
  actor: unknown,
  saveType: SaveKey,
  spellContext?: SpellCastContextMetadata | null,
  spatialOptions: ContextualSaveSpatialOptions = {},
): ContextualSaveDeltaResolution {
  if (!actor || typeof actor !== "object" || !spellContext) {
    return { ok: true, delta: 0 };
  }
  const descriptors = (spellContext.descriptors ?? [])
    .map((d) => String(d ?? "").trim().toLowerCase())
    .filter(Boolean);
  const casterIsEvil = Boolean(spellContext.casterIsEvil);
  if (descriptors.length === 0 && !casterIsEvil) {
    return { ok: true, delta: 0 };
  }

  const actorObj = actor as {
    id?: string;
    uuid?: string;
    isToken?: boolean;
    token?: { id?: string; parent?: { id?: string } };
    _pf1NextSaveReplaySegments?: Record<string, SaveReplaySegment | undefined>;
    changes?: Iterable<unknown> | readonly unknown[];
    system?: {
      attributes?: {
        savingThrows?: Record<string, { base?: number; total?: number } | undefined>;
      };
    };
    pf1eNext?: {
      stage3?: {
        ledger?: {
          resolved?: {
            entries?: ReadonlyMap<string, readonly {
              value: number;
              bonusType: string;
              sourceTag: string;
              abilitySource?: string | null;
              abilityDerivation?: "untypedAbilityMod" | "typedFromAbility";
            }[]>;
          };
        };
      };
    };
  };

  let resolvedState: TokenAuraState | null = spatialOptions.spatialState ?? null;
  if (!resolvedState) {
    const registry = spatialOptions.spatialRegistry ?? DEFAULT_TOKEN_SPATIAL_REGISTRY;
    const explicitTokenRef = spatialOptions.tokenRef
      ?? (actorObj.isToken && actorObj.token?.id
        ? { sceneId: String(actorObj.token.parent?.id ?? "default-scene"), tokenId: String(actorObj.token.id) }
        : null);
    const actorKey = String(actorObj.uuid ?? actorObj.id ?? "");
    const hasRecords = actorKey ? registry.getActorTokenRecords(actorKey).length > 0 : false;
    if (explicitTokenRef || hasRecords || spatialOptions.isPlayerAction === true) {
      const lookup = registry.resolveSpatialStateForActor({
        actorKey,
        tokenRef: explicitTokenRef,
        isPlayerAction: spatialOptions.isPlayerAction === true,
      });
      if (lookup.ok) {
        resolvedState = lookup.state;
      } else if (lookup.reason === "ambiguous-linked-tokens" || lookup.reason === "authoritative-writer-unavailable") {
        return { ok: false, reason: lookup.reason, delta: 0 };
      }
    }
  }

  const auraRules = resolvedState?.activeRules;
  if (!Array.isArray(auraRules) || auraRules.length === 0) {
    return { ok: true, delta: 0 };
  }

  const options = new Set<string>();
  for (const desc of descriptors) {
    options.add(`save:against:${desc}`);
    options.add(`check:descriptor:${desc}`);
  }
  if (casterIsEvil) {
    options.add("target:trait:evil");
    options.add("source:alignment:evil");
  }

  const contextualOps: SaveReplayOperation[] = [];
  for (let idx = 0; idx < auraRules.length; idx += 1) {
    const rawRule = auraRules[idx];
    if (!rawRule || typeof rawRule !== "object") continue;
    const rule = rawRule as {
      id?: string;
      key?: string;
      selector?: string | readonly string[];
      value?: unknown;
      bonusType?: string;
      type?: string;
      sourceTag?: string;
      label?: string;
      predicate?: readonly PredicateStatement[];
      deferred?: boolean;
    };
    if (rule.key !== "FlatModifier" || !rule.deferred) continue;
    const selectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
    if (!selectors.includes("all-saves") && !selectors.includes(saveType)) continue;
    const pred = rule.predicate;
    if (Array.isArray(pred) && pred.length > 0) {
      if (!evaluatePredicate(pred, { options, values: new Map() })) continue;
    }
    const val = Number(rule.value ?? 0);
    if (!Number.isFinite(val) || val === 0) continue;
    const bType = normalizeLegacyBucketKey(rule.bonusType ?? rule.type ?? "untyped");
    const sourceKey = String(rule.sourceTag ?? rule.id ?? `aura:save:${idx}`).trim() || `aura:save:${idx}`;
    contextualOps.push({
      value: val,
      sourceKey,
      bonusType: bType,
      ...(rule.label ? { sourceLabel: rule.label } : {}),
    });
  }

  if (contextualOps.length === 0) return { ok: true, delta: 0 };

  const savePath = `system.attributes.savingThrows.${saveType}.total`;

  // 1. Prefer exact recorded native save replay segment from `Change#applyChange`
  const recordedSegment = actorObj._pf1NextSaveReplaySegments?.[savePath];
  if (recordedSegment) {
    return { ok: true, delta: replayOrderedSaveOperations(recordedSegment, contextualOps) };
  }

  // 2. Otherwise reconstruct ordered post-`set` segment from native `actor.changes` if any match this save
  const rawChanges = actorObj.changes ? Array.from(actorObj.changes) : [];
  const matchingNativeChanges: Array<{
    id?: string | null;
    _id?: string | null;
    uniqueId?: string | null;
    target?: string | null;
    type?: string | null;
    operator?: string | null;
    value?: number | string | null;
    isActive?: boolean;
    document?: { uuid?: string | null } | null;
    constraints?: LegacyChangeConstraints | null;
  }> = [];

  for (const rawCh of rawChanges) {
    if (!rawCh || typeof rawCh !== "object") continue;
    const ch = rawCh as {
      id?: string | null;
      _id?: string | null;
      uniqueId?: string | null;
      target?: string | null;
      type?: string | null;
      operator?: string | null;
      value?: number | string | null;
      isActive?: boolean;
      document?: { uuid?: string | null } | null;
      constraints?: LegacyChangeConstraints | null;
    };
    if (ch.isActive === false) continue;
    const tgt = String(ch.target ?? "").trim();
    if (tgt !== saveType && tgt !== "allSavingThrows" && tgt !== "all-saves" && tgt !== savePath) {
      continue;
    }
    if (typeof ch.value !== "number" || !Number.isFinite(ch.value)) continue;
    matchingNativeChanges.push(ch);
  }

  if (matchingNativeChanges.length > 0) {
    let lastSetIdx = -1;
    let baseValue: number | null = null;
    for (let i = 0; i < matchingNativeChanges.length; i += 1) {
      if (matchingNativeChanges[i]!.operator === "set") {
        lastSetIdx = i;
        let setVal = Number(matchingNativeChanges[i]!.value);
        const c = matchingNativeChanges[i]!.constraints;
        if (c) {
          if (typeof c.min === "number" && Number.isFinite(c.min) && setVal < c.min) setVal = c.min;
          if (typeof c.max === "number" && Number.isFinite(c.max) && setVal > c.max) setVal = c.max;
        }
        baseValue = setVal;
      }
    }

    const postSetChanges = matchingNativeChanges.slice(lastSetIdx + 1);
    const orderedOperations: SaveReplayOperation[] = [];
    for (let i = 0; i < postSetChanges.length; i += 1) {
      const ch = postSetChanges[i]!;
      const opVal = Number(ch.value);
      if (opVal === 0) continue;
      orderedOperations.push({
        value: opVal,
        sourceKey: getCanonicalChangeSourceKey(ch, i),
        bonusType: normalizeLegacyBucketKey(ch.type),
        constraints: ch.constraints ?? null,
      });
    }

    const saveObj = actorObj.system?.attributes?.savingThrows?.[saveType];
    if (baseValue === null) {
      baseValue = typeof saveObj?.base === "number" && Number.isFinite(saveObj.base) ? saveObj.base : 0;
    }

    // Compute exact native prepared total from `baseValue` + `orderedOperations` with constraints
    let nativePrepared = baseValue;
    const acc: SaveReplayOperation[] = [];
    for (const op of orderedOperations) {
      const before = computeLegacyBucketTotal(savePath, acc);
      acc.push(op);
      const after = computeLegacyBucketTotal(savePath, acc);
      nativePrepared += after - before;
      if (op.constraints) {
        if (typeof op.constraints.min === "number" && Number.isFinite(op.constraints.min) && nativePrepared < op.constraints.min) {
          nativePrepared = op.constraints.min;
        }
        if (typeof op.constraints.max === "number" && Number.isFinite(op.constraints.max) && nativePrepared > op.constraints.max) {
          nativePrepared = op.constraints.max;
        }
      }
    }

    return {
      ok: true,
      delta: replayOrderedSaveOperations(
        {
          targetPath: savePath,
          baseValue,
          orderedOperations,
          preparedTotal: nativePrepared,
        },
        contextualOps,
      ),
    };
  }

  // 3. Fallback to `actor.pf1eNext.stage3.ledger` ONLY when no native replay state and no native save input exist
  const stage3EntriesMap = actorObj.pf1eNext?.stage3?.ledger?.resolved?.entries;
  if (stage3EntriesMap instanceof Map) {
    const baselineOps: SaveReplayOperation[] = [];
    const seen = new Set<string>();
    for (const key of [saveType, "all-saves"]) {
      const list = stage3EntriesMap.get(key);
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i += 1) {
        const entry = list[i]!;
        const dedup = `${entry.sourceTag}:${entry.bonusType}:${entry.value}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        baselineOps.push({
          value: entry.value,
          sourceKey: entry.sourceTag,
          bonusType: normalizeLegacyBucketKey(entry.bonusType),
        });
      }
    }
    if (baselineOps.length > 0) {
      const baseTotal = computeLegacyBucketTotal(savePath, baselineOps);
      const withContextTotal = computeLegacyBucketTotal(savePath, [...baselineOps, ...contextualOps]);
      return { ok: true, delta: withContextTotal - baseTotal };
    }
  }

  // 4. Pure contextual entries when actor has no native or pipeline save modifiers
  return { ok: true, delta: computeLegacyBucketTotal(savePath, contextualOps) };
}

export function computeContextualSaveDeltaForActor(
  actor: unknown,
  saveType: SaveKey,
  spellContext?: SpellCastContextMetadata | null,
  spatialOptions: ContextualSaveSpatialOptions = {},
): number {
  return resolveContextualSaveDeltaForActor(actor, saveType, spellContext, spatialOptions).delta;
}

/**
 * Build a normalized `SpellTargetInput` directly from a live Foundry Token (or TokenDocument)
 * with complete SR, Saves, Evasion/Mettle/Stalwart/Armor features, DR/ER/Immunity/Vulnerability,
 * contextual aura save bonuses, and hidden/SECRET privacy flags.
 */
export function buildSpellTargetInputFromToken(
  targetToken: unknown,
  options: {
    readonly isGM?: boolean;
    readonly spellContext?: SpellCastContextMetadata | null;
    readonly spatialState?: TokenAuraState | null;
    readonly spatialRegistry?: TokenSpatialRegistry;
  } = {},
): SpellTargetInput | null {
  if (!targetToken || typeof targetToken !== "object") return null;
  const tok = targetToken as {
    id?: string;
    uuid?: string;
    name?: string;
    hidden?: boolean;
    disposition?: number | string;
    scene?: { id?: string };
    document?: {
      id?: string;
      uuid?: string;
      name?: string;
      hidden?: boolean;
      disposition?: number | string;
      parent?: { id?: string };
      actor?: unknown;
    };
    actor?: {
      id?: string;
      name?: string;
      type?: string;
      hasPlayerOwner?: boolean;
      isOwner?: boolean;
    };
  };
  const actor = (tok.actor ?? tok.document?.actor ?? null) as typeof tok.actor | null;
  if (!actor) return null;

  const extracted = extractActorDefenses(actor);
  const rawDisp = tok.document?.disposition ?? tok.disposition ?? 0;
  const disposition: TargetDisposition = normalizeDisposition(
    (typeof rawDisp === "number" || typeof rawDisp === "string" ? rawDisp : 0) as TargetDisposition | -2 | -1 | 0 | 1,
  );
  const hidden = Boolean(tok.document?.hidden ?? tok.hidden);
  const actorType = String(actor.type ?? "").toLowerCase();
  const isNpc = actorType === "npc"
    ? true
    : (actorType === "character" || actor.hasPlayerOwner === true ? false : disposition !== "friendly");

  const actorSys = (actor as {
    items?: Iterable<Record<string, unknown>>;
    statuses?: Set<string>;
    system?: {
      attributes?: {
        hp?: { value?: unknown; max?: unknown };
        ac?: { touch?: { total?: unknown } };
        conditions?: Record<string, unknown>;
      };
      abilities?: { int?: { total?: unknown } };
      traits?: { mindless?: unknown };
    };
  }).system ?? {};
  const isUndead = extracted.creatureTypes.includes("undead");
  const isConstruct = extracted.creatureTypes.includes("construct");
  const mindless = Boolean(actorSys.traits?.mindless)
    || actorSys.abilities?.int?.total === null
    || extracted.conditionImmunity.some((c) => {
      const n = c.trim().toLowerCase();
      return n === "mindaffecting" || n === "mind-affecting" || n === "mind affecting";
    });
  const currentHp = typeof actorSys.attributes?.hp?.value === "number" && Number.isFinite(actorSys.attributes.hp.value)
    ? Math.trunc(actorSys.attributes.hp.value)
    : undefined;
  const maxHp = typeof actorSys.attributes?.hp?.max === "number" && Number.isFinite(actorSys.attributes.hp.max)
    ? Math.trunc(actorSys.attributes.hp.max)
    : undefined;
  const rawTouchAc = actorSys.attributes?.ac?.touch?.total;
  const touchAc = typeof rawTouchAc === "number" && Number.isFinite(rawTouchAc)
    ? Math.trunc(rawTouchAc)
    : undefined;

  // Wire active protective spell buffs (`Death Ward`, `Mind Blank`, `Freedom of Movement`,
  // `True Seeing`, `Protection from Alignment`), `Shield`, `Mirror Image`, and concealment sources.
  let hasFreedomOfMovement = false;
  let hasDeathWard = false;
  let hasMindBlank = false;
  let hasTrueSeeing = false;
  let hasShieldSpell = false;
  let mirrorImages = 0;
  let invisible = Boolean(
    actorSys.attributes?.conditions?.invisible
    || ((actor as { statuses?: Set<string> }).statuses instanceof Set && (actor as { statuses?: Set<string> }).statuses!.has("invisible")),
  );
  const protAlignments: ProtectionAlignmentKey[] = [];
  const concealmentSources: ConcealmentSourceSpec[] = [];
  const seenConcealKinds = new Set<string>();
  const addConcealSource = (kind: ConcealmentSourceSpec["kind"], label?: string): void => {
    if (seenConcealKinds.has(kind)) return;
    seenConcealKinds.add(kind);
    concealmentSources.push({ kind, ...(label ? { label } : {}) });
  };
  if (invisible) addConcealSource("invisibility", "Invisible");

  const actorItems = Array.from((actor as { items?: Iterable<Record<string, unknown>> }).items ?? []);
  for (const item of actorItems) {
    if (!item || typeof item !== "object") continue;
    const itemType = String(item.type ?? "").toLowerCase();
    const itemSys = item.system as { active?: boolean; disabled?: boolean; level?: number } | undefined;
    if (item.isActive === false || itemSys?.disabled === true) continue;
    if (itemType !== "buff" || itemSys?.active !== true) continue;
    const name = String(item.name ?? "").trim();
    const lower = name.toLowerCase();
    if (/\bfreedom\s+of\s+movement\b/i.test(lower)) hasFreedomOfMovement = true;
    if (/\bdeath\s+ward\b/i.test(lower)) hasDeathWard = true;
    if (/\bmind\s+blank\b/i.test(lower)) hasMindBlank = true;
    if (/\btrue\s+seeing\b/i.test(lower)) hasTrueSeeing = true;
    if (/^shield(?:\s+spell)?$/i.test(lower) || /\bspell:\s*shield\b/i.test(lower)) hasShieldSpell = true;
    const protMatch = /\b(?:protection|magic\s+circle)\s+(?:from|against)\s+(evil|good|law|lawful|chaos|chaotic)\b/i.exec(lower);
    if (protMatch) {
      const rawAxis = protMatch[1]!.toLowerCase();
      const axis: ProtectionAlignmentKey = rawAxis === "lawful" ? "law" : (rawAxis === "chaotic" ? "chaos" : (rawAxis as ProtectionAlignmentKey));
      if (!protAlignments.includes(axis)) protAlignments.push(axis);
    }
    if (lower.includes("mirror image")) {
      const cnt = Number(itemSys?.level ?? 4);
      if (Number.isFinite(cnt) && cnt > 0) mirrorImages = Math.max(mirrorImages, Math.min(8, Math.floor(cnt)));
    }
    if (/\bdisplacement\b/i.test(lower)) addConcealSource("displacement", name);
    else if (/\bblur\b/i.test(lower)) addConcealSource("blur", name);
    else if (/\bblink\b/i.test(lower)) addConcealSource("blink", name);
    else if (/\bentropic\s+shield\b/i.test(lower)) addConcealSource("entropicShield", name);
    else if (/\binvisib/i.test(lower)) {
      invisible = true;
      addConcealSource("invisibility", name);
    }
  }

  const hasAnyProtection = hasFreedomOfMovement || hasDeathWard || hasMindBlank || hasTrueSeeing || protAlignments.length > 0;
  const spellProtections = hasAnyProtection
    ? evaluateSpellDefenseProtections({
        freedomOfMovement: hasFreedomOfMovement,
        deathWard: hasDeathWard,
        mindBlank: hasMindBlank,
        trueSeeing: hasTrueSeeing,
        ...(protAlignments.length > 0 ? { protectionFromAlignment: protAlignments } : {}),
        ...(options.spellContext?.casterIsEvil ? { sourceAlignment: "evil" } : {}),
      })
    : undefined;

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
    ...(isUndead ? { isUndead: true } : {}),
    ...(extracted.negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
    ...(isConstruct ? { isConstruct: true } : {}),
    ...(extracted.creatureTypes.length > 0 ? { creatureTypes: extracted.creatureTypes } : {}),
    ...(extracted.swarmSize ? { swarmSize: extracted.swarmSize } : {}),
    ...(extracted.regeneration ? { regeneration: extracted.regeneration } : {}),
    saveFeatures: extracted.saveFeatures,
  };

  const tokenId = String(tok.document?.id ?? tok.id ?? "");
  const sceneId = String(tok.document?.parent?.id ?? tok.scene?.id ?? "default-scene");
  const spatialOpts: ContextualSaveSpatialOptions = {
    ...(options.spatialState !== undefined ? { spatialState: options.spatialState } : {}),
    ...(tokenId ? { tokenRef: { sceneId, tokenId } } : {}),
    ...(options.spatialRegistry ? { spatialRegistry: options.spatialRegistry } : {}),
  };

  const saves: TargetSaves = options.spellContext
    ? {
        fort: extracted.saves.fort + computeContextualSaveDeltaForActor(actor, "fort", options.spellContext, spatialOpts),
        ref: extracted.saves.ref + computeContextualSaveDeltaForActor(actor, "ref", options.spellContext, spatialOpts),
        will: extracted.saves.will + computeContextualSaveDeltaForActor(actor, "will", options.spellContext, spatialOpts),
      }
    : extracted.saves;

  return {
    id: String(tok.id ?? tok.document?.id ?? actor.id ?? "target"),
    targetUuid: tok.document?.uuid ?? tok.uuid ?? null,
    name: String(tok.name ?? tok.document?.name ?? actor.name ?? "Target"),
    publicName: getPublicTokenNameForPlayers(targetToken, isNpc),
    disposition,
    hidden,
    isNpc,
    sr: extracted.sr,
    saves,
    defenses: defense,
    ...(isUndead ? { isUndead: true } : {}),
    ...(extracted.negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
    ...(isConstruct ? { isConstruct: true } : {}),
    ...(mindless ? { mindless: true } : {}),
    ...(extracted.conditionImmunity.length > 0 ? { conditionImmunity: extracted.conditionImmunity } : {}),
    ...(currentHp !== undefined ? { currentHp } : {}),
    ...(maxHp !== undefined ? { maxHp } : {}),
    ...(touchAc !== undefined ? { touchAc } : {}),
    ...(hasShieldSpell ? { hasShieldSpell: true } : {}),
    ...(concealmentSources.length > 0 ? { concealmentSources } : {}),
    ...(mirrorImages > 0 ? { mirrorImages } : {}),
    ...(invisible ? { invisible: true } : {}),
    ...(spellProtections ? { spellProtections } : {}),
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
    combatant?: {
      defeated?: boolean;
      combat?: { started?: boolean; round?: number };
      flags?: Record<string, Record<string, unknown> | undefined>;
      getFlag?: (scope: string, key: string) => unknown;
    } | null;
    document?: {
      uuid?: string;
      id?: string;
      name?: string;
      actor?: unknown;
      combatant?: {
        defeated?: boolean;
        combat?: { started?: boolean; round?: number };
        flags?: Record<string, Record<string, unknown> | undefined>;
        getFlag?: (scope: string, key: string) => unknown;
      } | null;
    };
    actor?: {
      id?: string;
      name?: string;
      statuses?: Set<string>;
      items?: Iterable<Record<string, unknown>>;
      system?: {
        attributes?: {
          ac?: {
            normal?: {
              total?: number;
              armor?: number;
              armorBonus?: number;
              shield?: number;
              shieldBonus?: number;
            };
            touch?: { total?: number };
            flatFooted?: { total?: number };
          };
          cmd?: { total?: number; flatFootedTotal?: number };
          conditions?: Record<string, unknown>;
        };
        traits?: {
          creatureTypes?: unknown;
          creatureSubtypes?: unknown;
        };
        details?: {
          alignment?: string;
          race?: unknown;
        };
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
  let invisible = Boolean(conds.invisible ?? statuses.has("invisible"));

  const extracted = extractActorDefenses(actor);
  const items = Array.from(actor?.items ?? []);
  const isBrokenItem = isBrokenActorItem;
  const isItemActive = (item: Record<string, unknown>): boolean => {
    const itemSys = item.system as { disabled?: boolean; active?: boolean; equipped?: boolean } | undefined;
    if (item.isActive === false || itemSys?.disabled) return false;
    if (item.type === "buff" && itemSys?.active === false) return false;
    if (item.type === "equipment" && itemSys?.equipped === false) return false;
    return true;
  };
  const hasUncannyDodge = actorHasUncannyDodge(actor);
  const combatant = tok.combatant ?? tok.document?.combatant ?? null;
  const comb = combatant?.combat;
  const cFlags = combatant?.flags?.["pf1-next"];
  const cHasActed = typeof combatant?.getFlag === "function"
    ? Boolean(combatant.getFlag("pf1-next", "hasActed"))
    : Boolean(cFlags?.hasActed);
  const cSurpriseCleared = typeof combatant?.getFlag === "function"
    ? Boolean(combatant.getFlag("pf1-next", "surpriseOverrideCleared"))
    : Boolean(cFlags?.surpriseOverrideCleared);
  const round1FlatFooted = Boolean(
    comb?.started
    && comb.round === 1
    && !combatant?.defeated
    && !cHasActed
    && !cSurpriseCleared
    && !hasUncannyDodge,
  );
  const rawActorMeta = actor as {
    _denyDexCauses?: ReadonlySet<DenyDexCause>;
    _nonStatusLoseDexToAC?: boolean;
    changeFlags?: { has?: (k: string) => boolean };
    getDenyDexCauses?: () => ReadonlySet<DenyDexCause>;
  } | null;
  const baseDenyDexCauses: ReadonlySet<DenyDexCause> =
    typeof rawActorMeta?.getDenyDexCauses === "function"
      ? rawActorMeta.getDenyDexCauses()
      : rawActorMeta?._denyDexCauses instanceof Set
        ? new Set(rawActorMeta._denyDexCauses)
        : (() => {
            const statusList = [...statuses];
            if ((conds.flatFooted || round1FlatFooted) && !statuses.has("flatFooted")) statusList.push("flatFooted");
            const fromStatuses = collectDenyDexCauses({ statusIds: statusList });
            const hasNonStatus =
              rawActorMeta?._nonStatusLoseDexToAC === true ||
              (Boolean(rawActorMeta?.changeFlags?.has?.("loseDexToAC")) && fromStatuses.size === 0);
            return collectDenyDexCauses({
              statusIds: statusList,
              hasNonStatusLoseDexFlag: hasNonStatus,
            });
          })();
  const denyDexCauses: ReadonlySet<DenyDexCause> = round1FlatFooted && !baseDenyDexCauses.has("flatFooted")
    ? new Set<DenyDexCause>([...baseDenyDexCauses, "flatFooted"])
    : baseDenyDexCauses;

  let autoConceal = invisible ? 50 : 0;
  let mirrorImages = 0;
  let armorAcBonus = 0;
  let shieldAcBonus = 0;
  let sawEquippedArmorItem = false;
  let sawEquippedShieldItem = false;
  let hasFreedomOfMovement = false;
  let hasDeathWard = false;
  let hasMindBlank = false;
  let hasTrueSeeing = false;
  let hasSeeInvisibility = false;
  const creatureTypeSet = new Set<string>(extracted.creatureTypes);
  const creatureSubtypeSet = new Set<string>(extracted.creatureSubtypes);
  const fortificationPercent = extracted.fortificationPercent;

  for (const item of items) {
    const itemType = String(item.type ?? "").toLowerCase();
    const itemSys = item.system as {
      active?: boolean;
      equipped?: boolean;
      disabled?: boolean;
      level?: number;
      armor?: { value?: number | null; enh?: number | null };
      creatureTypes?: unknown;
      creatureSubtypes?: unknown;
    } | undefined;

    if (itemType === "race") {
      for (const ct of unwrapTraitOrStringList(itemSys?.creatureTypes)) creatureTypeSet.add(ct);
      for (const cst of unwrapTraitOrStringList(itemSys?.creatureSubtypes)) creatureSubtypeSet.add(cst);
      continue;
    }

    if (itemType === "equipment") {
      if (itemSys?.equipped !== true) continue;
      const armorMeta = extractArmorEnchantmentsAndMaterial(item as unknown as FoundryLikeItem);
      if (armorMeta.isArmorOrShield) {
        // Track equipped armor/shield BEFORE active checks so disabled gear blocks ac.normal fallback.
        // CRB p. 566: Broken equipped armor/shields halve AC (rounded down), NOT zeroed!
        if (armorMeta.kind === "armor") sawEquippedArmorItem = true;
        else if (armorMeta.kind === "shield") sawEquippedShieldItem = true;
        if (!isItemActive(item)) continue;
        const baseAc = Math.max(0, Math.floor(Number(itemSys.armor?.value ?? 0) || 0));
        const enhAc = Math.max(0, Math.floor(Number(itemSys.armor?.enh ?? 0) || 0));
        const rawTotalAc = baseAc + enhAc;
        const totalAc = isBrokenItem(item) ? Math.floor(rawTotalAc / 2) : rawTotalAc;
        if (armorMeta.kind === "armor") {
          armorAcBonus = Math.max(armorAcBonus, totalAc);
        } else if (armorMeta.kind === "shield") {
          shieldAcBonus = Math.max(shieldAcBonus, totalAc);
        }
      }
      continue;
    }

    if (!isItemActive(item)) continue;

    const name = String(item.name ?? "").toLowerCase();
    if (itemType === "buff" && itemSys?.active === true) {
      if (name.includes("mirror image")) {
        const rawCount = Number(itemSys.level ?? 4);
        const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
        mirrorImages = Math.max(mirrorImages, count);
      }
      const buffConceal = getBuffConcealmentPercent(name);
      if (buffConceal.percent > 0) {
        autoConceal = Math.max(autoConceal, buffConceal.percent);
      }
      if (buffConceal.isInvisibility) {
        invisible = true;
      }
      if (/\bfreedom\s+of\s+movement\b/i.test(name)) hasFreedomOfMovement = true;
      if (/\bdeath\s+ward\b/i.test(name)) hasDeathWard = true;
      if (/\bmind\s+blank\b/i.test(name)) hasMindBlank = true;
      if (/\btrue\s+seeing\b/i.test(name)) hasTrueSeeing = true;
      if (/\bsee\s+invisibility\b/i.test(name)) hasSeeInvisibility = true;
    }
  }

  // Fallback to ac.normal breakdown only when no equipped item was seen for that slot
  const acNormal = ac.normal;
  if (!sawEquippedArmorItem && armorAcBonus === 0 && acNormal) {
    const fallbackArmor = Number(acNormal.armorBonus ?? acNormal.armor ?? 0);
    if (Number.isFinite(fallbackArmor) && fallbackArmor > 0) {
      armorAcBonus = Math.floor(fallbackArmor);
    }
  }
  if (!sawEquippedShieldItem && shieldAcBonus === 0 && acNormal) {
    const fallbackShield = Number(acNormal.shieldBonus ?? acNormal.shield ?? 0);
    if (Number.isFinite(fallbackShield) && fallbackShield > 0) {
      shieldAcBonus = Math.floor(fallbackShield);
    }
  }

  // Include creature type/subtype metadata from system.details.race (only canonical types for plain strings)
  const detailsRace = sys.details?.race;
  if (typeof detailsRace === "string") {
    const raceLower = detailsRace.trim().toLowerCase();
    if (CANONICAL_PF1_CREATURE_TYPES.has(raceLower)) {
      creatureTypeSet.add(raceLower);
    }
  } else if (detailsRace && typeof detailsRace === "object") {
    const raceRec = detailsRace as { creatureTypes?: unknown; creatureSubtypes?: unknown };
    for (const ct of unwrapTraitOrStringList(raceRec.creatureTypes)) creatureTypeSet.add(ct);
    for (const cst of unwrapTraitOrStringList(raceRec.creatureSubtypes)) creatureSubtypeSet.add(cst);
  }

  const creatureTypes = Array.from(creatureTypeSet);
  const creatureSubtypes = Array.from(creatureSubtypeSet);
  const isUndead = creatureTypes.includes("undead");
  const isConstruct = creatureTypes.includes("construct");

  // CRB p. 314: Mirror Image caps at 8 images max
  mirrorImages = Math.min(8, Math.max(0, mirrorImages));

  const clampConcealment = (raw: unknown): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0;
    return Math.min(100, Math.max(0, n));
  };
  const concealmentPercent = overrides.concealmentOverride === undefined
    ? Math.max(clampConcealment(autoConceal), clampConcealment(overrides.concealmentPercent ?? 0))
    : clampConcealment(overrides.concealmentOverride);

  const alignment = String(sys.details?.alignment ?? "").trim().toLowerCase();
  const isEvil = alignment === "le" || alignment === "ne" || alignment === "ce" || /\bevil\b/.test(alignment);
  const touchAc = Number(ac.touch?.total ?? 10) + coverBonus;
  const ghostTouchArmorBonus = extracted.ghostTouchArmorBonus;
  const incorporealTouchAc = touchAc + ghostTouchArmorBonus;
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
    ...(isUndead ? { isUndead: true } : {}),
    ...(extracted.negativeEnergyAffinity ? { negativeEnergyAffinity: true } : {}),
    ...(isConstruct ? { isConstruct: true } : {}),
    ...(creatureTypes.length > 0 ? { creatureTypes } : {}),
    ...(extracted.swarmSize ? { swarmSize: extracted.swarmSize } : {}),
    ...(extracted.regeneration ? { regeneration: extracted.regeneration } : {}),
  };

  return {
    tokenId: String(tok.id ?? tok.document?.id ?? actor?.id ?? "target"),
    tokenUuid: tok.document?.uuid ?? tok.uuid ?? null,
    name: String(tok.name ?? tok.document?.name ?? actor?.name ?? "Target"),
    alignment,
    isEvil,
    ac: Number(ac.normal?.total ?? 10) + coverBonus,
    touchAc,
    incorporealTouchAc,
    ghostTouchArmorBonus,
    armorAcBonus,
    shieldAcBonus,
    creatureTypes,
    creatureSubtypes,
    isUndead,
    isConstruct,
    hasFreedomOfMovement,
    hasDeathWard,
    hasMindBlank,
    hasTrueSeeing,
    hasSeeInvisibility,
    sr: extracted.sr,
    flatFootedAc: Number(ac.flatFooted?.total ?? 10) + coverBonus,
    cmd: Number(cmd.total ?? 10),
    flatFootedCmd: Number(cmd.flatFootedTotal ?? 10),
    isFlatFooted: Boolean(conds.flatFooted || statuses.has("flatFooted") || round1FlatFooted),
    hasUncannyDodge,
    denyDexCauses,
    concealmentPercent,
    invisible,
    ...(mirrorImages > 0 ? { mirrorImages } : {}),
    ...(fortificationPercent > 0 ? { fortificationPercent } : {}),
    defense,
    isProne,
  };
}
