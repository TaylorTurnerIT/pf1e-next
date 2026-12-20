/**
 * Shared Foundry Item -> Pipeline Metadata Extractor (Master Spec v2.5 L2.2).
 *
 * Eliminates divergence between `ActorPF#_preparePF1eNextPipeline` (`module/documents/actor.mjs`)
 * and `buildPipelineBundleFromActor` (`module/applications/actor/alt-tactical-bridge.mjs`).
 *
 * Populates:
 * - `isPhysicalGear`, `isArmorOrShield`, `isConstantMagicBonus`, `hasWildEnchant`, `isSizeSpell`
 * - Effective armor `maxDex` (accounting for Armor Training and encumbrance caps when available)
 * - Rule deduplication across `item.flags["pf1-next"].rules` and `item.system.rules` by `rule.id`
 *   using `roll-options-dock.ts:635` precedence (`flags["pf1-next"].rules` overrides `system.rules`
 *   when both share the same non-empty `rule.id`).
 *
 * Provenance: original_book_verified: false.
 */

import type { PF1RuleElementSource } from "../engine/types";
import type { ActorEquipmentArmorInput, ActorItemInput } from "./pipeline";

const KNOWN_SIZE_SPELL_PATTERN =
  /\b(enlarge\s+person|reduce\s+person|righteous\s+might|legendary\s+proportions|frightful\s+aspect|animal\s+growth|giant\s+vermin)\b/i;

const CONSTANT_WORN_SLOTS = new Set<string>([
  "belt",
  "body",
  "chest",
  "eyes",
  "feet",
  "hands",
  "head",
  "headband",
  "neck",
  "ring",
  "shoulders",
  "slotless",
  "wrists",
]);

export interface FoundryLikeItem {
  readonly id?: string;
  readonly _id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly uuid?: string;
  readonly isActive?: boolean;
  readonly isPhysical?: boolean;
  readonly _stats?: { readonly createdTime?: number | null };
  readonly flags?: {
    readonly pf1?: { readonly choices?: Record<string, string> };
    readonly "pf1-next"?: {
      readonly choices?: Record<string, string>;
      readonly rules?: readonly PF1RuleElementSource[];
      readonly isSizeSpell?: boolean;
      readonly hasWildEnchant?: boolean;
      readonly isConstantMagicBonus?: boolean;
    };
  };
  readonly system?: {
    readonly tag?: string;
    readonly abilityType?: string;
    readonly subType?: string;
    readonly slot?: string;
    readonly equipped?: boolean;
    readonly carried?: boolean;
    readonly active?: boolean;
    readonly disabled?: boolean;
    readonly broken?: boolean;
    readonly isBroken?: boolean;
    readonly rules?: readonly PF1RuleElementSource[];
    readonly armor?: {
      readonly value?: number | null;
      readonly enh?: number | null;
      readonly dex?: number | null;
      readonly acp?: number | null;
      readonly material?: {
        readonly base?: { readonly value?: string };
        readonly normal?: { readonly value?: string };
        readonly addon?: Iterable<string>;
      };
    };
    readonly spellFailure?: number | null;
    readonly specialAbilities?: readonly string[];
    readonly actions?: readonly { readonly activation?: { readonly type?: string } }[];
    readonly uses?: { readonly per?: string | null };
    readonly subschool?: string;
  };
}

export interface FoundryLikeActorContext {
  readonly system?: {
    readonly attributes?: {
      readonly encumbrance?: {
        readonly level?: number;
      };
    };
    readonly abilities?: Record<string, unknown>;
  };
  readonly items?: Iterable<FoundryLikeItem> | null;
}

/**
 * Merges `item.flags["pf1-next"].rules` and `item.system.rules`, deduplicating by `rule.id`
 * with `flags["pf1-next"].rules` taking precedence (mirroring `roll-options-dock.ts:635`).
 */
export function mergeDeduplicatedItemRules(item: FoundryLikeItem): readonly PF1RuleElementSource[] {
  const flagRules = Array.isArray(item.flags?.["pf1-next"]?.rules) ? item.flags["pf1-next"].rules : [];
  const sysRules = Array.isArray(item.system?.rules) ? item.system.rules : [];

  if (flagRules.length === 0) return sysRules;
  if (sysRules.length === 0) return flagRules;

  const merged: PF1RuleElementSource[] = [];
  const seenIds = new Set<string>();

  for (const rule of flagRules) {
    if (!rule) continue;
    const id = typeof rule.id === "string" && rule.id.length > 0 ? rule.id : null;
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    merged.push(rule);
  }

  for (const rule of sysRules) {
    if (!rule) continue;
    const id = typeof rule.id === "string" && rule.id.length > 0 ? rule.id : null;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    merged.push(rule);
  }

  return merged;
}

/**
 * Detects whether an equipment item carries the PF1e `Wild` armor/shield enchantment.
 */
export function detectItemWildEnchant(item: FoundryLikeItem): boolean {
  if (item.flags?.["pf1-next"]?.hasWildEnchant === true) return true;
  if (item.flags?.["pf1-next"]?.hasWildEnchant === false) return false;

  const lowerName = String(item.name ?? "").trim().toLowerCase();
  if (/\bwild\b/.test(lowerName)) return true;

  const specials = item.system?.specialAbilities;
  if (Array.isArray(specials) && specials.some((sa) => String(sa).trim().toLowerCase() === "wild")) {
    return true;
  }

  return false;
}

/**
 * Detects whether an item/buff represents a non-polymorph actual-size spell (CRB p. 212).
 */
export function detectItemIsSizeSpell(item: FoundryLikeItem): boolean {
  if (item.flags?.["pf1-next"]?.isSizeSpell === true) return true;
  if (item.flags?.["pf1-next"]?.isSizeSpell === false) return false;

  const isBuffOrSpell = item.type === "buff" || item.type === "spell";
  if (!isBuffOrSpell) return false;

  const name = String(item.name ?? "");
  const tag = String(item.system?.tag ?? "");
  return KNOWN_SIZE_SPELL_PATTERN.test(name) || KNOWN_SIZE_SPELL_PATTERN.test(tag.replace(/[_-]+/g, " "));
}

/**
 * Detects whether a physical worn item provides a constant magic bonus (stays active while melded
 * during Polymorph per CRB p. 212: cloaks, rings, headbands, belts, amulets, etc.).
 */
export function detectItemConstantMagicBonus(item: FoundryLikeItem, isArmorOrShield: boolean): boolean {
  if (item.flags?.["pf1-next"]?.isConstantMagicBonus === true) return true;
  if (item.flags?.["pf1-next"]?.isConstantMagicBonus === false) return false;

  if (isArmorOrShield || item.type === "weapon" || item.type === "consumable") return false;
  if (item.type !== "equipment") return false;

  const slot = String(item.system?.slot ?? "").trim().toLowerCase();
  const subType = String(item.system?.subType ?? "").trim().toLowerCase();
  const hasActivatedUse = Boolean(
    item.system?.uses?.per ||
      (Array.isArray(item.system?.actions) &&
        item.system.actions.some((a) => {
          const actType = String(a?.activation?.type ?? "").trim().toLowerCase();
          return actType !== "" && actType !== "passive" && actType !== "nonaction";
        })),
  );
  if (hasActivatedUse) return false;

  return CONSTANT_WORN_SLOTS.has(slot) || subType === "wondrous" || subType === "other";
}

/**
 * Estimates Fighter Armor Training Max Dex bonus from actor class features (`+1` per 4 levels, max `+4`,
 * or explicit Armor Training N feature name).
 */
export function computeArmorTrainingMaxDexBonus(actor?: FoundryLikeActorContext | null): number {
  if (!actor?.items) return 0;
  let maxBonus = 0;
  let fighterLevel = 0;
  let hasArmorTrainingFeature = false;

  for (const item of actor.items) {
    if (!item) continue;
    const lowerName = String(item.name ?? "").trim().toLowerCase();
    const tag = String(item.system?.tag ?? "").trim().toLowerCase();

    if (item.type === "class" && (tag === "fighter" || lowerName === "fighter")) {
      const lvl = Number((item.system as { level?: number } | undefined)?.level ?? 0);
      if (Number.isFinite(lvl) && lvl > 0) fighterLevel += lvl;
    }
    if (item.type === "feat" && item.system?.disabled !== true && item.isActive !== false) {
      const match = lowerName.match(/\barmor training(?:\s+(\d+))?\b/);
      if (match) {
        hasArmorTrainingFeature = true;
        if (match[1]) {
          const rank = Number(match[1]);
          if (Number.isFinite(rank) && rank > maxBonus) maxBonus = rank;
        }
      }
    }
  }

  if (hasArmorTrainingFeature && maxBonus === 0 && fighterLevel >= 3) {
    maxBonus = Math.min(4, Math.floor((fighterLevel + 1) / 4));
  }
  return maxBonus;
}

/**
 * Computes effective Max Dex cap for an equipped armor or shield, factoring in Fighter Armor Training
 * (for armor, not shields) and actor encumbrance level (Medium = max 3, Heavy = max 1).
 */
export function computeEffectiveArmorMaxDex(
  item: FoundryLikeItem,
  kind: "armor" | "shield",
  actor?: FoundryLikeActorContext | null,
): number | null {
  const rawDex = item.system?.armor?.dex;
  let cap: number | null =
    rawDex !== undefined && rawDex !== null && Number.isFinite(Number(rawDex))
      ? Number(rawDex)
      : null;

  if (cap !== null && kind === "armor") {
    const trainingBonus = computeArmorTrainingMaxDexBonus(actor);
    if (trainingBonus > 0) {
      cap += trainingBonus;
    }
  }

  const encLevel = Number(actor?.system?.attributes?.encumbrance?.level ?? 0);
  if (encLevel >= 2) {
    // Heavy encumbrance: max Dex +1
    cap = cap === null ? 1 : Math.min(cap, 1);
  } else if (encLevel === 1) {
    // Medium encumbrance: max Dex +3
    cap = cap === null ? 3 : Math.min(cap, 3);
  }

  return cap;
}

export interface ExtractedPipelineItemMetadata {
  readonly pipelineItem: ActorItemInput;
  readonly equippedArmor: ActorEquipmentArmorInput | null;
  readonly enabled: boolean;
  readonly isPhysicalGear: boolean;
  readonly isArmorOrShield: boolean;
  readonly isConstantMagicBonus: boolean;
  readonly hasWildEnchant: boolean;
  readonly isSizeSpell: boolean;
  readonly rules: readonly PF1RuleElementSource[];
}

/**
 * Single canonical item metadata extractor shared by `actor.mjs` and `alt-tactical-bridge.mjs`.
 */
export function extractPipelineItemMetadata(
  item: FoundryLikeItem,
  actor?: FoundryLikeActorContext | null,
): ExtractedPipelineItemMetadata {
  const sys = item.system ?? {};
  const id = String(item.id ?? item._id ?? "");
  const name = String(item.name ?? id);
  const rawTag = String(sys.tag || name || id)
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-");
  const tag = sys.tag ? String(sys.tag) : rawTag || id;
  const type = String(item.type ?? "feat");

  const isEquipment = type === "equipment";
  const sub = String(sys.subType ?? "").toLowerCase();
  const isArmorOrShield = isEquipment && (sub === "armor" || sub === "shield");
  const isPhysicalGear =
    typeof item.isPhysical === "boolean"
      ? item.isPhysical
      : type === "equipment" || type === "weapon" || type === "consumable" || type === "loot" || type === "container";

  const hasWildEnchant = isArmorOrShield ? detectItemWildEnchant(item) : false;
  const isConstantMagicBonus = detectItemConstantMagicBonus(item, isArmorOrShield);
  const isSizeSpell = detectItemIsSizeSpell(item);
  const rules = mergeDeduplicatedItemRules(item);

  const enabled =
    typeof item.isActive === "boolean"
      ? item.isActive
      : type === "buff"
        ? Boolean(sys.active)
        : type === "weapon" || type === "equipment"
          ? Boolean(sys.equipped ?? true)
          : !sys.disabled;

  const pipelineItem: ActorItemInput = {
    id,
    name,
    tag,
    type,
    ...(item.uuid ? { uuid: item.uuid } : {}),
    enabled,
    rules,
    choices: item.flags?.["pf1-next"]?.choices ?? item.flags?.pf1?.choices ?? {},
    isPhysicalGear,
    isArmorOrShield,
    isConstantMagicBonus,
    hasWildEnchant,
    isSizeSpell,
    ...(typeof sys.abilityType === "string" && sys.abilityType.trim()
      ? { abilityType: sys.abilityType.trim() }
      : {}),
    ...(typeof item._stats?.createdTime === "number" ? { createdTime: item._stats.createdTime } : {}),
  };

  let equippedArmor: ActorEquipmentArmorInput | null = null;
  if (isArmorOrShield && Boolean(sys.equipped)) {
    const kind: "armor" | "shield" = sub === "shield" ? "shield" : "armor";
    equippedArmor = {
      id,
      name,
      kind,
      baseAC: Number(sys.armor?.value ?? 0) || 0,
      enhAC: Number(sys.armor?.enh ?? 0) || 0,
      maxDex: computeEffectiveArmorMaxDex(item, kind, actor),
      isBroken: Boolean(sys.isBroken ?? sys.broken),
      hasWildEnchant,
      equipped: true,
    };
  }

  return {
    pipelineItem,
    equippedArmor,
    enabled,
    isPhysicalGear,
    isArmorOrShield,
    isConstantMagicBonus,
    hasWildEnchant,
    isSizeSpell,
    rules,
  };
}
