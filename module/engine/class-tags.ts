/**
 * Canonical PF1e class tag normalization shared across pure-TS engine,
 * rules pipeline, combat-next strike/action engines, and compiled indexes.
 *
 * Normalizes camelCase (`barbarianUnchained`, `arcaneTrickster`),
 * reversed Unchained forms (`monk_unchained`, `rogue (unchained)`, `monkunchained`),
 * and `class:` prefixes into canonical lowercase snake_case tags.
 */

const CANONICAL_CLASS_TAG_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  // Unchained Barbarian
  barbarian_unchained: "unchained_barbarian",
  barbarianunchained: "unchained_barbarian",
  unchainedbarbarian: "unchained_barbarian",
  uc_barbarian: "unchained_barbarian",
  ubarbarian: "unchained_barbarian",
  // Unchained Monk
  monk_unchained: "unchained_monk",
  monkunchained: "unchained_monk",
  unchainedmonk: "unchained_monk",
  uc_monk: "unchained_monk",
  umonk: "unchained_monk",
  // Unchained Rogue
  rogue_unchained: "unchained_rogue",
  rogueunchained: "unchained_rogue",
  unchainedrogue: "unchained_rogue",
  uc_rogue: "unchained_rogue",
  urogue: "unchained_rogue",
  // Unchained Summoner
  summoner_unchained: "unchained_summoner",
  summonerunchained: "unchained_summoner",
  unchainedsummoner: "unchained_summoner",
  uc_summoner: "unchained_summoner",
  usummoner: "unchained_summoner",
  // Antipaladin / Prestige camelCase edge cases
  anti_paladin: "antipaladin",
  arcanetrickster: "arcane_trickster",
  dragondisciple: "dragon_disciple",
  eldritchknight: "eldritch_knight",
  horizonwalker: "horizon_walker",
  mystictheurge: "mystic_theurge",
  stalwartdefender: "stalwart_defender",
  shadow_dancer: "shadowdancer",
  hell_knight: "hellknight",
  iron_knight: "hellknight",
  ironknight: "hellknight",
});

/**
 * Normalizes any class name, Foundry `system.tag`, or IR class ID into canonical
 * lowercase `snake_case` (e.g. `"barbarianUnchained"` -> `"unchained_barbarian"`,
 * `"class:Unchained Monk"` -> `"unchained_monk"`, `"eldritchKnight"` -> `"eldritch_knight"`).
 */
export function normalizeClassTag(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = /^class:/i.test(trimmed) ? trimmed.slice(6).trim() : trimmed;
  // Insert underscore at camelCase boundaries before lowercasing
  const camelSplit = stripped.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  const snake = camelSplit
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return CANONICAL_CLASS_TAG_ALIASES[snake] ?? snake;
}

/**
 * Maps an Unchained class tag to its base class equivalent, or returns the tag unchanged.
 */
export function getBaseClassForUnchained(tag: string): string {
  const norm = normalizeClassTag(tag);
  if (norm === "unchained_barbarian") return "barbarian";
  if (norm === "unchained_monk") return "monk";
  if (norm === "unchained_rogue") return "rogue";
  if (norm === "unchained_summoner") return "summoner";
  return norm;
}
