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
import { getCompiledClassAbilityRules } from "./compiled-index";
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

export type ArmorCategory = "none" | "light" | "medium" | "heavy";
export type ArmorEnergyElement = "acid" | "cold" | "electricity" | "fire" | "sonic";
export type FortificationPercent = 0 | 25 | 50 | 75 | 100;

export interface MaterialSpecLike {
  readonly base?: string | { readonly value?: string };
  readonly normal?: string | { readonly value?: string };
  readonly addon?: Iterable<string>;
}

const CANONICAL_MATERIAL_MAP: Readonly<Record<string, string>> = Object.freeze({
  adamantine: "adamantine",
  alchemicalsilver: "alchemicalSilver",
  silver: "alchemicalSilver",
  angelskin: "angelSkin",
  aszite: "aszite",
  blackwood: "blackwood",
  blightburn: "blightburn",
  blightquartz: "blightQuartz",
  bloodcrystal: "bloodCrystal",
  bone: "bone",
  bronze: "bronze",
  caphorite: "caphorite",
  cloth: "cloth",
  coldiron: "coldIron",
  cryptstone: "cryptstone",
  darkleaf: "darkleafCloth",
  darkleafcloth: "darkleafCloth",
  darkwood: "darkwood",
  dragonhide: "dragonhide",
  druchite: "druchite",
  eelhide: "eelHide",
  elysianbronze: "elysianBronze",
  fireforgedsteel: "fireForgedSteel",
  frostforgedsteel: "frostForgedSteel",
  glass: "glass",
  glaucite: "glaucite",
  gold: "gold",
  greenwood: "greenwood",
  griffonmane: "griffonMane",
  heatstoneplating: "heatstonePlating",
  hide: "hide",
  horacalcum: "horacalcum",
  inubrix: "inubrix",
  iron: "iron",
  lazurite: "lazurite",
  leaf: "leaf",
  leather: "leather",
  liquidglass: "liquidGlass",
  livingsteel: "livingSteel",
  mithral: "mithral",
  mithril: "mithral",
  nexavaransteel: "nexavaranSteel",
  noqual: "noqual",
  obsidian: "obsidian",
  padded: "padded",
  paueliel: "paueliel",
  pyresteel: "pyreSteel",
  siccatite: "siccatite",
  silversheen: "silversheen",
  singingsteel: "singingSteel",
  spiresteel: "spireSteel",
  steel: "steel",
  stone: "stone",
  sunsilk: "sunsilk",
  sunsilver: "sunsilver",
  throneglass: "throneglass",
  viridium: "viridium",
  voidglass: "voidglass",
  whipwood: "whipwood",
  wood: "wood",
  wyroot: "wyroot",
});

const NON_METAL_MATERIALS = new Set<string>([
  "angelSkin",
  "blackwood",
  "bloodCrystal",
  "bone",
  "cloth",
  "darkleafCloth",
  "darkwood",
  "dragonhide",
  "eelHide",
  "glass",
  "greenwood",
  "griffonMane",
  "hide",
  "leaf",
  "leather",
  "obsidian",
  "padded",
  "paueliel",
  "stone",
  "sunsilk",
  "voidglass",
  "whipwood",
  "wood",
  "wyroot",
]);

const BASIC_FALLBACK_MATERIALS = new Set<string>(["steel", "iron", "wood", "leather", "cloth"]);

const NAME_SPECIAL_MATERIALS: readonly (readonly [RegExp, string])[] = [
  [/\badamantine\b/i, "adamantine"],
  [/\bmithr[ai]l\b/i, "mithral"],
  [/\bdragonhide\b/i, "dragonhide"],
  [/\bdarkwood\b/i, "darkwood"],
  [/\bdarkleaf(?:\s+cloth)?\b/i, "darkleafCloth"],
  [/\bcold[\s_-]+iron\b/i, "coldIron"],
  [/\balchemical[\s_-]+silver\b/i, "alchemicalSilver"],
  [/\bliving[\s_-]+steel\b/i, "livingSteel"],
  [/\bnoqual\b/i, "noqual"],
  [/\bangelskin\b/i, "angelSkin"],
  [/\bgreenwood\b/i, "greenwood"],
  [/\beel[\s_-]+hide\b/i, "eelHide"],
];

const ARMOR_SUBTYPE_SHIELD = new Set<string>(["shield", "buckler", "lightshield", "heavyshield", "towershield"]);
const ARMOR_SUBTYPE_ARMOR = new Set<string>(["armor", "lightarmor", "mediumarmor", "heavyarmor"]);

const SHIELD_NAME_FALLBACK_RE = /\b(shield|buckler)\b/i;
const NON_ARMOR_WONDROUS_NAME_RE =
  /\b(amulet|bracers|ring|cloak|boots|belt|gloves|gauntlets|helm|helmet|hat|robe|mantle|vest|bag|backpack|pouch|talisman|ioun|cape|scarf|goggles|mask|necklace|periapt|brooch|circlet|crown|headband|diadem)\b/i;
const ARMOR_NAME_FALLBACK_RE =
  /(?:\b(?:armor|plate|breastplate|chain\s+shirt|chainmail|scale\s+mail|banded\s+mail|splint\s+mail|half[\s-]plate|studded\s+leather|hide\s+armor|leather\s+armor|padded\s+armor|leaf\s+armor|lamellar|o-yoroi|tatami-do|haramaki|brigandine|armored\s+kilt|do-maru|four-mirror|mountain\s+pattern|silken\s+ceremonial|quilted\s+cloth)\b|^(?:hide|leather|padded)$)/i;

const HEAVY_ARMOR_NAME_RE =
  /\b(full[\s-]plate|half[\s-]plate|splint[\s-]mail|banded[\s-]mail|o-yoroi|stone[\s-]plate|tatami-do|field[\s-]plate|hellknight[\s-]plate|gray[\s-]maiden[\s-]plate)\b/i;
const MEDIUM_ARMOR_NAME_RE =
  /\b(breastplate|chainmail|scale[\s-]mail|hide(?:\s+armor)?|do-maru|armored[\s-]coat|four-mirror|horn[\s-]lamellar|steel[\s-]lamellar|mountain[\s-]pattern)\b/i;
const LIGHT_ARMOR_NAME_RE =
  /\b(chain[\s-]shirt|studded[\s-]leather|leather(?:\s+armor)?|padded(?:\s+armor)?|leaf[\s-]armor|haramaki|silken[\s-]ceremonial|quilted[\s-]cloth|lamellar[\s-]cuirass|wooden[\s-]armor|hide[\s-]shirt|parade[\s-]armor|reinforced[\s-]tunic)\b/i;

const ENERGY_RESIST_TIER_VALUES: Readonly<Record<string, number>> = Object.freeze({
  minor: 10,
  improved: 20,
  greater: 30,
});

const CANONICAL_ENERGY_TYPES: Readonly<Record<string, ArmorEnergyElement>> = Object.freeze({
  acid: "acid",
  cold: "cold",
  electricity: "electricity",
  electric: "electricity",
  fire: "fire",
  sonic: "sonic",
});

/**
 * Normalizes a PF1e material identifier across spaces, hyphens, underscores, and camelCase.
 * Fails closed (`null`) on unrecognized strings.
 */
export function normalizeArmorMaterialId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s_-]+/g, "");
  return CANONICAL_MATERIAL_MAP[compact] ?? null;
}

function readMaterialSlot(slot: string | { readonly value?: string } | undefined): string | null {
  if (typeof slot === "string") return normalizeArmorMaterialId(slot);
  if (slot && typeof slot === "object" && typeof slot.value === "string") {
    return normalizeArmorMaterialId(slot.value);
  }
  return null;
}

function readMaterialAddons(spec: MaterialSpecLike | string | undefined): string[] {
  if (!spec || typeof spec === "string" || !spec.addon) return [];
  const out: string[] = [];
  for (const raw of spec.addon) {
    const norm = normalizeArmorMaterialId(raw);
    if (norm) out.push(norm);
  }
  return out;
}

function detectArmorOrShieldKind(item: FoundryLikeItem): "armor" | "shield" | null {
  const type = String(item.type ?? "").toLowerCase();
  if (type !== "equipment") return null;
  const sys = item.system ?? {};
  const sub = String(sys.subType ?? "").trim().toLowerCase();
  const eqSub = String(sys.equipmentSubtype ?? "").trim().toLowerCase();

  if (ARMOR_SUBTYPE_SHIELD.has(sub) || ARMOR_SUBTYPE_SHIELD.has(eqSub)) return "shield";
  if (ARMOR_SUBTYPE_ARMOR.has(sub) || ARMOR_SUBTYPE_ARMOR.has(eqSub)) return "armor";
  if (sub && sub !== "equipment") return null;

  // Reject non-armor wondrous/worn slots and wondrous/container item names before fallback matching.
  const slot = String(sys.slot ?? "").trim().toLowerCase();
  if (slot && CONSTANT_WORN_SLOTS.has(slot)) return null;

  const name = String(item.name ?? "").trim();
  if (NON_ARMOR_WONDROUS_NAME_RE.test(name)) return null;
  if (SHIELD_NAME_FALLBACK_RE.test(name)) return "shield";
  if (ARMOR_NAME_FALLBACK_RE.test(name)) return "armor";
  return null;
}

function resolveBaseArmorCategory(item: FoundryLikeItem, kind: "armor" | "shield"): ArmorCategory {
  if (kind !== "armor") return "none";
  const sys = item.system ?? {};
  const rawCat = String(sys.equipmentSubtype ?? sys.armor?.category ?? sys.armor?.subType ?? "").trim().toLowerCase();
  if (rawCat.includes("heavy") && !rawCat.includes("shield")) return "heavy";
  if (rawCat.includes("medium")) return "medium";
  if (rawCat.includes("light") && !rawCat.includes("shield")) return "light";

  const name = String(item.name ?? "");
  if (HEAVY_ARMOR_NAME_RE.test(name)) return "heavy";
  if (MEDIUM_ARMOR_NAME_RE.test(name)) return "medium";
  if (LIGHT_ARMOR_NAME_RE.test(name)) return "light";
  return "none";
}

function resolveItemMaterialId(item: FoundryLikeItem): string | null {
  const flagMat = normalizeArmorMaterialId(item.flags?.["pf1-next"]?.material);
  if (flagMat) return flagMat;

  const sys = item.system ?? {};
  const armorMat = sys.armor?.material;
  const sysMat = sys.material;

  const explicitNormal =
    readMaterialSlot(typeof armorMat === "object" ? armorMat.normal : undefined)
    ?? readMaterialSlot(typeof sysMat === "object" ? sysMat.normal : undefined);
  if (explicitNormal) return explicitNormal;

  const addons = [...readMaterialAddons(armorMat), ...readMaterialAddons(sysMat)];
  const specialAddon = addons.find((m) => !BASIC_FALLBACK_MATERIALS.has(m));
  if (specialAddon) return specialAddon;

  const baseMat =
    readMaterialSlot(typeof armorMat === "object" ? armorMat.base : undefined)
    ?? readMaterialSlot(typeof sysMat === "object" ? sysMat.base : undefined)
    ?? (typeof sysMat === "string" ? normalizeArmorMaterialId(sysMat) : null);

  const name = String(item.name ?? "");
  const tagNormalized = String(sys.tag ?? "").replace(/[_-]+/g, " ");
  if (!baseMat || BASIC_FALLBACK_MATERIALS.has(baseMat)) {
    for (const [pattern, matId] of NAME_SPECIAL_MATERIALS) {
      if (pattern.test(name) || (tagNormalized && pattern.test(tagNormalized))) {
        return matId;
      }
    }
  }

  return baseMat ?? addons[0] ?? null;
}

function isArmorMaterialNonMetal(materialId: string | null, itemName: string): boolean {
  if (materialId !== null) {
    if (materialId === "leather" && /\bstudded[\s_-]+leather\b/i.test(itemName)) {
      return false;
    }
    return NON_METAL_MATERIALS.has(materialId);
  }
  if (/\bstudded[\s_-]+leather\b/i.test(itemName)) return false;
  if (/\b(?:dragonhide|darkwood|darkleaf|padded|leaf\s+armor|hide\s+armor|wooden\s+(?:armor|shield)|leather\s+armor)\b/i.test(itemName)) {
    return true;
  }
  return false;
}

function capitalizeEnergy(energy: ArmorEnergyElement): string {
  return energy.charAt(0).toUpperCase() + energy.slice(1);
}

function snapFortificationPercent(raw: number): FortificationPercent {
  if (raw >= 100) return 100;
  if (raw >= 75) return 75;
  if (raw >= 50) return 50;
  if (raw >= 25) return 25;
  return 0;
}

function parseEnergyResistancesFromToken(
  token: string,
): readonly { readonly energyType: ArmorEnergyElement; readonly value: number; readonly enchantId: string }[] {
  const cleaned = token.trim().toLowerCase();
  if (!cleaned) return [];

  const toEntry = (
    energyRaw: string,
    tierRaw: string | undefined,
  ): { readonly energyType: ArmorEnergyElement; readonly value: number; readonly enchantId: string } | null => {
    const energy = CANONICAL_ENERGY_TYPES[energyRaw];
    if (!energy) return null;
    const t = tierRaw ?? "minor";
    const value = ENERGY_RESIST_TIER_VALUES[t] ?? Number(t);
    if (!(value > 0 && Number.isFinite(value))) return null;
    const tierLabel = value >= 30 ? "Greater" : value >= 20 ? "Improved" : "Minor";
    return { energyType: energy, value, enchantId: `energyResistance${capitalizeEnergy(energy)}${tierLabel}` };
  };

  const results = new Map<ArmorEnergyElement, { readonly energyType: ArmorEnergyElement; readonly value: number; readonly enchantId: string }>();
  const record = (entry: { readonly energyType: ArmorEnergyElement; readonly value: number; readonly enchantId: string } | null): void => {
    if (!entry) return;
    const prev = results.get(entry.energyType);
    if (!prev || entry.value > prev.value) results.set(entry.energyType, entry);
  };

  // Structured colon form: `energyResistance:fire:20` / `energyResistance:cold:improved`
  const colonMatch = cleaned.match(/^energy[\s_-]*resistance:(acid|cold|electricity|electric|fire|sonic)(?::(minor|improved|greater|10|20|30))?$/);
  if (colonMatch) {
    record(toEntry(colonMatch[1]!, colonMatch[2]));
    return Array.from(results.values());
  }

  // Pattern: `improved energy resistance (fire)`, `improvedEnergyResistanceFire`,
  // `energy resistance (improved fire)`, `energy resistance (fire) (greater)`,
  // `energyResistanceFireImproved`, `energy-resistance-acid-greater`
  const erRe =
    /(?:^|[^a-z])(?:(minor|improved|greater)[\s_-]*)?energy[\s_-]*resistance(?:\s*\(\s*(?:(minor|improved|greater|10|20|30)\s+)?(acid|cold|electricity|electric|fire|sonic)(?:\s*[,;:\-]\s*(minor|improved|greater|10|20|30))?\s*\)(?:\s*\(\s*(minor|improved|greater|10|20|30)\s*\))?|[\s_:\[-]*(acid|cold|electricity|electric|fire|sonic)(?:(?:[\s_:\-]+|,\s*)(minor|improved|greater|10|20|30)(?!\s*(?:acid|cold|electricity|electric|fire|sonic)\b)|(minor|improved|greater|10|20|30))?)/g;
  for (const m of cleaned.matchAll(erRe)) {
    const energyRaw = m[3] ?? m[6];
    const tierRaw = m[4] ?? m[5] ?? m[2] ?? m[7] ?? m[8] ?? m[1];
    if (energyRaw) record(toEntry(energyRaw, tierRaw));
  }

  // Pattern: `improved fire resistance`, `minor cold resistance`, `fire resistance`,
  // `fire resistance (improved)`, `improvedFireResistance`.
  // Negative lookahead prevents stealing the tier prefix of a subsequent energy type after a comma.
  const prefixRe =
    /(?:^|[\s_,(])(?:(minor|improved|greater)[\s_-]*)?(acid|cold|electricity|electric|fire|sonic)[\s_-]*resistance(?:\s*\(\s*(minor|improved|greater|10|20|30)\s*\)|(?:[\s_:\-]+|,\s*)(minor|improved|greater|10|20|30)(?!\s*(?:acid|cold|electricity|electric|fire|sonic)\b)|(minor|improved|greater|10|20|30))?(?=$|[\s_,)\]])/g;
  for (const m of cleaned.matchAll(prefixRe)) {
    record(toEntry(m[2]!, m[3] ?? m[4] ?? m[5] ?? m[1]));
  }

  return Array.from(results.values());
}

function parseSpellResistanceFromToken(token: string, allowBareSr: boolean): number {
  const cleaned = token.trim().toLowerCase();
  if (!cleaned) return 0;
  let maxSr = 0;

  const compactMatch = cleaned.match(/^spellresistance(\d+)$/);
  if (compactMatch) {
    const val = Number(compactMatch[1]);
    if (Number.isFinite(val) && val > maxSr) maxSr = Math.floor(val);
  }

  for (const m of cleaned.matchAll(/\bspell[\s_-]*resistance[\s_(\[:,-]*(\d+)\b/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > maxSr) maxSr = Math.floor(val);
  }

  if (allowBareSr) {
    for (const m of cleaned.matchAll(/(?:^|[\s_,(:\[-])sr[\s_(\[:,-]*(13|15|17|19)(?=$|[\s_,)\]:;\-])/g)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > maxSr) maxSr = Math.floor(val);
    }
  }
  return maxSr;
}

export interface ExtractedArmorDefenseMetadata {
  readonly isArmorOrShield: boolean;
  readonly kind: "armor" | "shield" | null;
  readonly materialId: string | null;
  readonly isNonMetal: boolean;
  readonly requiredProficiencyCategory: ArmorCategory;
  readonly effectiveArmorCategory: ArmorCategory;
  readonly hasWildEnchant: boolean;
  readonly hasGhostTouch: boolean;
  readonly fortificationPercent: FortificationPercent;
  readonly enchantments: readonly string[];
  readonly dr: readonly {
    readonly value: number;
    readonly bypassLogic: "none" | "or" | "and";
    readonly bypassTraits: readonly string[];
    readonly sourceLabel: string;
  }[];
  readonly energyResistance: readonly {
    readonly energyType: ArmorEnergyElement;
    readonly value: number;
    readonly sourceLabel: string;
  }[];
  readonly sr: number;
  readonly ghostTouchAcBonus: number;
}

/**
 * Extracts structured PF1e material, armor category (Mithral step-down without lowering required
 * proficiency per `FeatSchedule.lean:240`), and defensive enchantment metadata from an armor or
 * shield item. Reads ONLY structured flags/fields and canonical item names/tags (never prose).
 */
export function extractArmorEnchantmentsAndMaterial(item: FoundryLikeItem): ExtractedArmorDefenseMetadata {
  const kind = detectArmorOrShieldKind(item);
  if (!kind) {
    return {
      isArmorOrShield: false,
      kind: null,
      materialId: null,
      isNonMetal: false,
      requiredProficiencyCategory: "none",
      effectiveArmorCategory: "none",
      hasWildEnchant: false,
      hasGhostTouch: false,
      fortificationPercent: 0,
      enchantments: [],
      dr: [],
      energyResistance: [],
      sr: 0,
      ghostTouchAcBonus: 0,
    };
  }

  const name = String(item.name ?? "");
  const sys = item.system ?? {};
  const pf1NextFlags = item.flags?.["pf1-next"];
  const materialId = resolveItemMaterialId(item);
  const isNonMetal = isArmorMaterialNonMetal(materialId, name);
  const requiredProficiencyCategory = resolveBaseArmorCategory(item, kind);
  const effectiveArmorCategory: ArmorCategory =
    materialId === "mithral" && requiredProficiencyCategory === "heavy"
      ? "medium"
      : materialId === "mithral" && requiredProficiencyCategory === "medium"
        ? "light"
        : requiredProficiencyCategory;

  const structuredTokens: string[] = [];
  if (Array.isArray(pf1NextFlags?.enchantments)) {
    for (const e of pf1NextFlags.enchantments) {
      if (typeof e === "string" && e.trim()) structuredTokens.push(e.trim());
    }
  }
  if (Array.isArray(sys.specialAbilities)) {
    for (const sa of sys.specialAbilities) {
      if (typeof sa === "string" && sa.trim()) structuredTokens.push(sa.trim());
    }
  }
  const tagText = typeof sys.tag === "string" ? sys.tag.replace(/[_-]+/g, " ") : "";
  const allTextSources = [...structuredTokens, name, ...(tagText ? [tagText] : [])];

  const enchantSet = new Set<string>();
  const hasWildEnchant = detectItemWildEnchant(item);
  if (hasWildEnchant) enchantSet.add("wild");

  let hasGhostTouch = false;
  if (pf1NextFlags?.hasGhostTouch === false) {
    hasGhostTouch = false;
  } else if (pf1NextFlags?.hasGhostTouch === true) {
    hasGhostTouch = true;
  } else {
    hasGhostTouch = allTextSources.some((src) => /\bghost[\s_-]+touch\b/i.test(src) || src.replace(/[\s_-]+/g, "").toLowerCase() === "ghosttouch");
  }
  if (hasGhostTouch) enchantSet.add("ghostTouch");

  let fortificationRaw = 0;
  if (typeof pf1NextFlags?.fortificationPercent === "number" && Number.isFinite(pf1NextFlags.fortificationPercent)) {
    fortificationRaw = Math.max(0, pf1NextFlags.fortificationPercent);
  } else {
    for (const src of allTextSources) {
      const compact = src.trim().toLowerCase().replace(/[\s_-]+/g, "");
      if (
        compact === "fortificationheavy"
        || compact === "heavyfortification"
        || /\bheavy[\s_-]+fortification\b/i.test(src)
        || /\bfortification\s*\(\s*heavy\s*\)/i.test(src)
      ) {
        fortificationRaw = Math.max(fortificationRaw, 75);
      } else if (
        compact === "fortificationmoderate"
        || compact === "moderatefortification"
        || /\bmoderate[\s_-]+fortification\b/i.test(src)
        || /\bfortification\s*\(\s*moderate\s*\)/i.test(src)
      ) {
        fortificationRaw = Math.max(fortificationRaw, 50);
      } else if (
        compact === "fortificationlight"
        || compact === "lightfortification"
        || /\blight[\s_-]+fortification\b/i.test(src)
        || /\bfortification\s*\(\s*light\s*\)/i.test(src)
      ) {
        fortificationRaw = Math.max(fortificationRaw, 25);
      }
    }
  }
  const fortificationPercent = snapFortificationPercent(fortificationRaw);
  if (fortificationPercent >= 75) enchantSet.add("fortificationHeavy");
  else if (fortificationPercent >= 50) enchantSet.add("fortificationModerate");
  else if (fortificationPercent >= 25) enchantSet.add("fortificationLight");

  const hasInvulnerability = allTextSources.some((src) => {
    const compact = src.trim().toLowerCase().replace(/[\s_-]+/g, "");
    return compact === "invulnerability" || compact === "ofinvulnerability" || /\b(?:of\s+)?invulnerability\b/i.test(src);
  });
  if (hasInvulnerability) enchantSet.add("invulnerability");

  const explicitItemRules = [
    ...(Array.isArray(sys.rules) ? sys.rules : []),
    ...(Array.isArray(pf1NextFlags?.rules) ? pf1NextFlags.rules : []),
  ];
  const isForgeResistanceDRRule = (
    rule: PF1RuleElementSource | undefined,
    expectedKind: "dr" | "energy-resistance",
  ): boolean => {
    if (!rule || rule.ignored || rule.key !== "ResistanceDR" || rule.kind !== expectedKind) {
      return false;
    }
    const id = typeof rule.id === "string" ? rule.id : "";
    const sourceTag = typeof rule.sourceTag === "string" ? rule.sourceTag : "";
    return id.startsWith("forge:") || sourceTag.startsWith("forge:");
  };
  const hasExplicitForgeDrRule = explicitItemRules.some((r) => isForgeResistanceDRRule(r, "dr"));
  const hasExplicitForgeUnbypassedDrRule = explicitItemRules.some(
    (r) =>
      isForgeResistanceDRRule(r, "dr")
      && r.key === "ResistanceDR"
      && (!r.bypass || r.bypass.logic === "none" || r.bypass.traits.length === 0),
  );
  const hasExplicitForgeErRule = explicitItemRules.some((r) => isForgeResistanceDRRule(r, "energy-resistance"));

  const dr: Array<{
    readonly value: number;
    readonly bypassLogic: "none" | "or" | "and";
    readonly bypassTraits: readonly string[];
    readonly sourceLabel: string;
  }> = [];

  // CRB p. 154: Adamantine ARMOR grants DR 1/- (light), 2/- (medium), 3/- (heavy).
  // Adamantine shields do NOT grant DR!
  if (!hasExplicitForgeUnbypassedDrRule && kind === "armor" && materialId === "adamantine") {
    const adamDr =
      requiredProficiencyCategory === "heavy"
        ? 3
        : requiredProficiencyCategory === "medium"
          ? 2
          : requiredProficiencyCategory === "light"
            ? 1
            : 0;
    if (adamDr > 0) {
      dr.push({
        value: adamDr,
        bypassLogic: "none",
        bypassTraits: [],
        sourceLabel: `DR ${adamDr}/— (Adamantine ${requiredProficiencyCategory} armor)`,
      });
    }
  }

  // Skip fallback enchantment DR extraction when the item already carries explicit `forge:*` ResistanceDR rules.
  if (hasInvulnerability && !hasExplicitForgeDrRule) {
    dr.push({
      value: 5,
      bypassLogic: "or",
      bypassTraits: ["magic"],
      sourceLabel: "DR 5/magic (Invulnerability)",
    });
  }

  const erByElement = new Map<ArmorEnergyElement, number>();
  const scanForEr = (src: string): void => {
    for (const parsed of parseEnergyResistancesFromToken(src)) {
      if (!hasExplicitForgeErRule) {
        erByElement.set(parsed.energyType, Math.max(erByElement.get(parsed.energyType) ?? 0, parsed.value));
      }
      enchantSet.add(parsed.enchantId);
    }
  };
  for (const src of structuredTokens) scanForEr(src);
  scanForEr(name);
  if (tagText) scanForEr(tagText);

  const energyResistance = hasExplicitForgeErRule
    ? []
    : Array.from(erByElement, ([energyType, value]) => ({
      energyType,
      value,
      sourceLabel: `ER ${value} (${energyType})`,
    }));

  let sr = 0;
  for (const src of structuredTokens) {
    sr = Math.max(sr, parseSpellResistanceFromToken(src, true));
  }
  sr = Math.max(sr, parseSpellResistanceFromToken(name, true));
  if (tagText) sr = Math.max(sr, parseSpellResistanceFromToken(tagText, false));
  if (sr > 0) enchantSet.add(`spellResistance${sr}`);

  const baseAc = Math.max(0, Number(sys.armor?.value ?? 0) || 0);
  const enhAc = Math.max(0, Number(sys.armor?.enh ?? 0) || 0);
  const ghostTouchAcBonus = hasGhostTouch ? baseAc + enhAc : 0;

  return {
    isArmorOrShield: true,
    kind,
    materialId,
    isNonMetal,
    requiredProficiencyCategory,
    effectiveArmorCategory,
    hasWildEnchant,
    hasGhostTouch,
    fortificationPercent,
    enchantments: Array.from(enchantSet),
    dr,
    energyResistance,
    sr,
    ghostTouchAcBonus,
  };
}

export interface FoundryLikeItem {
  readonly id?: string;
  readonly _id?: string;
  readonly name?: string;
  readonly type?: string;
  readonly uuid?: string;
  readonly isActive?: boolean;
  readonly isPhysical?: boolean;
  readonly broken?: boolean;
  readonly isBroken?: boolean;
  readonly _stats?: { readonly createdTime?: number | null; readonly compendiumSource?: string | null };
  readonly flags?: {
    readonly core?: { readonly sourceId?: string | null };
    readonly pf1?: { readonly choices?: Record<string, string> };
    readonly "pf1-next"?: {
      readonly choices?: Record<string, string>;
      readonly rules?: readonly PF1RuleElementSource[];
      readonly sourceUuid?: string | null;
      readonly grantSourceUuid?: string | null;
      readonly classTag?: string | null;
      readonly isSizeSpell?: boolean;
      readonly hasWildEnchant?: boolean;
      readonly hasGhostTouch?: boolean;
      readonly fortificationPercent?: number;
      readonly material?: string;
      readonly enchantments?: readonly string[];
      readonly isConstantMagicBonus?: boolean;
      readonly isMagicItem?: boolean;
    };
  };
  readonly system?: {
    readonly tag?: string;
    readonly abilityType?: string;
    readonly subType?: string;
    readonly associations?: { readonly classes?: readonly string[] };
    readonly equipmentSubtype?: string;
    readonly slot?: string;
    readonly enh?: number | null;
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
      readonly category?: string;
      readonly subType?: string;
      readonly material?: MaterialSpecLike;
    };
    readonly material?: MaterialSpecLike | string;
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
 * Resolves the canonical compendium source UUID for an item if present.
 */
function resolveItemCompendiumSource(item: FoundryLikeItem): string {
  return (
    (typeof item._stats?.compendiumSource === "string" && item._stats.compendiumSource.trim())
    || (typeof item.flags?.["pf1-next"]?.grantSourceUuid === "string" && item.flags["pf1-next"].grantSourceUuid.trim())
    || (typeof item.flags?.["pf1-next"]?.sourceUuid === "string" && item.flags["pf1-next"].sourceUuid.trim())
    || (typeof item.flags?.core?.sourceId === "string" && item.flags.core.sourceId.trim())
    || ""
  );
}

/**
 * Looks up compiled class-ability Rule Elements from the default CompiledRuleIndex,
 * keyed strictly by canonical `sourceUuid` or item ID (never fuzzy name matching),
 * for class-ability items.
 */
function resolveCompiledClassAbilityRulesForItem(item: FoundryLikeItem): readonly PF1RuleElementSource[] {
  const compendiumSource = resolveItemCompendiumSource(item);
  const subType = String(item.system?.subType ?? "").trim().toLowerCase();
  const isClassAbilityCandidate =
    compendiumSource.includes(".class-abilities.")
    || (item.type === "feat" && (subType === "classfeat" || subType === "classfeature"));

  if (!isClassAbilityCandidate) return [];

  if (compendiumSource) {
    const byUuid = getCompiledClassAbilityRules(compendiumSource);
    if (byUuid.length > 0) return byUuid;
  }

  const itemId = String(item.id ?? item._id ?? "").trim();
  if (itemId) {
    const byId = getCompiledClassAbilityRules(itemId);
    if (byId.length > 0) return byId;
  }

  return [];
}

/**
 * Merges `item.flags["pf1-next"].rules`, `item.system.rules`, and compiled class-ability
 * overlays (`getCompiledClassAbilityRules`), deduplicating by `rule.id` with explicit
 * `flags["pf1-next"].rules` taking precedence (mirroring `roll-options-dock.ts:635`).
 */
export function mergeDeduplicatedItemRules(item: FoundryLikeItem): readonly PF1RuleElementSource[] {
  const hasExplicitFlagRules = Array.isArray(item.flags?.["pf1-next"]?.rules);
  const flagRules = hasExplicitFlagRules ? item.flags!["pf1-next"]!.rules! : [];
  const sysRules = Array.isArray(item.system?.rules) ? item.system.rules : [];

  // Explicit `flags["pf1-next"].rules` always takes precedence over compiled class-ability overlays
  // so hand-authored overrides never double-apply alongside compiled rules.
  const compiledClassAbilityRules =
    flagRules.length === 0 && sysRules.length === 0
      ? resolveCompiledClassAbilityRulesForItem(item)
      : [];

  if (flagRules.length === 0 && sysRules.length === 0) {
    return compiledClassAbilityRules;
  }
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

  const flagEnchants = item.flags?.["pf1-next"]?.enchantments;
  if (Array.isArray(flagEnchants) && flagEnchants.some((e) => String(e).trim().toLowerCase() === "wild")) {
    return true;
  }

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

const MAGIC_CONSUMABLE_SUBTYPES = new Set<string>(["wand", "staff", "rod", "scroll", "potion"]);

/**
 * Detects whether an item is a magic item suppressed inside an Antimagic Field (CRB p. 241),
 * independent of whether it grants a constant worn bonus during polymorph melding
 * (e.g. +2 Fire Resistance Full Plate, magic weapons, activated Boots of Speed, wands/scrolls).
 */
export function detectItemIsMagicItem(
  item: FoundryLikeItem,
  isArmorOrShield: boolean,
  isConstantMagicBonus: boolean,
  armorMeta?: ExtractedArmorDefenseMetadata | null,
): boolean {
  if (item.flags?.["pf1-next"]?.isMagicItem === true) return true;
  if (item.flags?.["pf1-next"]?.isMagicItem === false) return false;

  if (isConstantMagicBonus) return true;

  const sys = item.system ?? {};
  const type = String(item.type ?? "").trim().toLowerCase();
  const subType = String(sys.subType ?? "").trim().toLowerCase();
  const slot = String(sys.slot ?? "").trim().toLowerCase();

  if (isArmorOrShield) {
    const enhAc = Number(sys.armor?.enh ?? 0) || 0;
    if (enhAc > 0) return true;
    if (
      armorMeta &&
      (armorMeta.enchantments.length > 0 ||
        armorMeta.energyResistance.length > 0 ||
        armorMeta.sr > 0 ||
        armorMeta.hasGhostTouch ||
        armorMeta.hasWildEnchant ||
        armorMeta.fortificationPercent > 0)
    ) {
      return true;
    }
    return false;
  }

  if (type === "weapon") {
    const enh = Number(sys.enh ?? 0) || 0;
    if (enh > 0) return true;
    if (Array.isArray(item.flags?.["pf1-next"]?.enchantments) && item.flags["pf1-next"].enchantments.length > 0) {
      return true;
    }
    if (Array.isArray(sys.specialAbilities) && sys.specialAbilities.length > 0) {
      return true;
    }
    return false;
  }

  if (type === "equipment") {
    if (CONSTANT_WORN_SLOTS.has(slot) || subType === "wondrous") return true;
    if (Array.isArray(item.flags?.["pf1-next"]?.enchantments) && item.flags["pf1-next"].enchantments.length > 0) {
      return true;
    }
    return false;
  }

  if (type === "consumable") {
    return MAGIC_CONSUMABLE_SUBTYPES.has(subType);
  }

  return false;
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
    if (item.type === "skill") continue;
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
  readonly isMagicItem: boolean;
  readonly hasWildEnchant: boolean;
  readonly hasGhostTouch: boolean;
  readonly fortificationPercent: FortificationPercent;
  readonly materialId: string | null;
  readonly isNonMetal: boolean;
  readonly requiredProficiencyCategory: ArmorCategory;
  readonly effectiveArmorCategory: ArmorCategory;
  readonly enchantments: readonly string[];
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
  const eqSub = String(sys.equipmentSubtype ?? "").toLowerCase();
  const isArmorOrShield =
    isEquipment
    && (sub === "armor"
      || sub === "shield"
      || (sub === "" && (ARMOR_SUBTYPE_ARMOR.has(eqSub) || ARMOR_SUBTYPE_SHIELD.has(eqSub))));
  const isPhysicalGear =
    typeof item.isPhysical === "boolean"
      ? item.isPhysical
      : type === "equipment" || type === "weapon" || type === "consumable" || type === "ammo" || type === "loot" || type === "container";

  const armorMeta = isArmorOrShield
    ? extractArmorEnchantmentsAndMaterial(item)
    : null;
  const hasWildEnchant = armorMeta ? armorMeta.hasWildEnchant : false;
  const hasGhostTouch = armorMeta ? armorMeta.hasGhostTouch : false;
  const fortificationPercent: FortificationPercent = armorMeta ? armorMeta.fortificationPercent : 0;
  const materialId = armorMeta ? armorMeta.materialId : null;
  const isNonMetal = armorMeta ? armorMeta.isNonMetal : false;
  const requiredProficiencyCategory: ArmorCategory = armorMeta ? armorMeta.requiredProficiencyCategory : "none";
  const effectiveArmorCategory: ArmorCategory = armorMeta ? armorMeta.effectiveArmorCategory : "none";
  const enchantments = armorMeta ? armorMeta.enchantments : [];
  const isConstantMagicBonus = detectItemConstantMagicBonus(item, isArmorOrShield);
  const isMagicItem = detectItemIsMagicItem(item, isArmorOrShield, isConstantMagicBonus, armorMeta);
  const isSizeSpell = detectItemIsSizeSpell(item);
  const rules = mergeDeduplicatedItemRules(item);

  const isNonPassiveItemType =
    type === "spell"
    || type === "consumable"
    || type === "ammo"
    || (type === "loot" && sub === "ammo");

  const baseEnabled =
    typeof item.isActive === "boolean"
      ? item.isActive
      : type === "buff"
        ? Boolean(sys.active)
        : type === "weapon" || type === "equipment"
          ? Boolean(sys.equipped ?? true)
          : !sys.disabled;

  const hasSpellEffectLink = rules.some((r) => r.key === "SpellEffectLink" && !r.ignored);
  const enabled = isNonPassiveItemType
    ? (hasSpellEffectLink ? baseEnabled : false)
    : baseEnabled;
  const pipelineRules = isNonPassiveItemType
    ? rules.filter((r) => r.key === "SpellEffectLink")
    : rules;

  const compendiumSource =
    (typeof item._stats?.compendiumSource === "string" && item._stats.compendiumSource.trim())
    || (typeof item.flags?.["pf1-next"]?.grantSourceUuid === "string" && item.flags["pf1-next"].grantSourceUuid.trim())
    || (typeof item.flags?.["pf1-next"]?.sourceUuid === "string" && item.flags["pf1-next"].sourceUuid.trim())
    || (typeof item.flags?.core?.sourceId === "string" && item.flags.core.sourceId.trim())
    || "";

  const owningClassTag =
    (typeof item.flags?.["pf1-next"]?.classTag === "string" && item.flags["pf1-next"].classTag.trim())
    || (type === "class" ? tag : "")
    || (Array.isArray(sys.associations?.classes) && sys.associations!.classes.length > 0
      ? String(sys.associations!.classes[0] ?? "").trim()
      : "");

  const pipelineItem: ActorItemInput = {
    id,
    name,
    tag,
    type,
    ...(compendiumSource ? { uuid: compendiumSource, sourceUuid: compendiumSource } : item.uuid ? { uuid: item.uuid } : {}),
    ...(owningClassTag ? { classTag: owningClassTag } : {}),
    enabled,
    rules: pipelineRules,
    choices: item.flags?.["pf1-next"]?.choices ?? item.flags?.pf1?.choices ?? {},
    isPhysicalGear,
    isArmorOrShield,
    isConstantMagicBonus,
    isMagicItem,
    hasWildEnchant,
    isSizeSpell,
    ...(typeof sys.abilityType === "string" && sys.abilityType.trim()
      ? { abilityType: sys.abilityType.trim() }
      : {}),
    ...(typeof item._stats?.createdTime === "number" ? { createdTime: item._stats.createdTime } : {}),
  };

  let equippedArmor: ActorEquipmentArmorInput | null = null;
  if (isArmorOrShield && Boolean(sys.equipped)) {
    const kind: "armor" | "shield" =
      sub === "shield" || ARMOR_SUBTYPE_SHIELD.has(eqSub) ? "shield" : "armor";
    equippedArmor = {
      id,
      name,
      kind,
      baseAC: Number(sys.armor?.value ?? 0) || 0,
      enhAC: Number(sys.armor?.enh ?? 0) || 0,
      maxDex: computeEffectiveArmorMaxDex(item, kind, actor),
      isBroken:
        sys.broken === true || sys.isBroken === true || item.broken === true
          ? true
          : typeof sys.broken === "boolean" ||
              typeof sys.isBroken === "boolean" ||
              typeof item.broken === "boolean"
            ? false
            : Boolean(item.isBroken),
      hasWildEnchant,
      equipped: true,
      isNonMetal,
    };
  }

  return {
    pipelineItem,
    equippedArmor,
    enabled,
    isPhysicalGear,
    isArmorOrShield,
    isConstantMagicBonus,
    isMagicItem,
    hasWildEnchant,
    hasGhostTouch,
    fortificationPercent,
    materialId,
    isNonMetal,
    requiredProficiencyCategory,
    effectiveArmorCategory,
    enchantments,
    isSizeSpell,
    rules,
  };
}
