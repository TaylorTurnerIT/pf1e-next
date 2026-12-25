/**
 * Canonical Foundry VTT UUID and legacy system-ID rewriter for PF1e-Next.
 *
 * Shared by `tools/packs.mjs` and CI hygiene linters (`tools/check-ogl-pi-and-uuids.mjs`).
 * Mirrors `tools/pf1_next_hygiene.py` so JavaScript and Python compilers apply
 * identical rewrites across `Compendium.pf1.`, `@Compendium[pf1.`, `systems/pf1/`,
 * and renamed legacy packs (`pf1e-rules` -> `rules`, `commonbuffs` -> `buffs`,
 * `racialhd` -> `racial-hd`, `mythicpaths` -> `mythic-paths`, `sample-macros` -> `macros`).
 */

export const LEGACY_PACK_RENAMES = Object.freeze({
  commonbuffs: "buffs",
  "pf1e-rules": "rules",
  racialhd: "racial-hd",
  mythicpaths: "mythic-paths",
  "sample-macros": "macros",
});

const RENAME_ALT = Object.keys(LEGACY_PACK_RENAMES)
  .map((k) => k.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");

const COMPENDIUM_PF1_PACK_RE = new RegExp(`Compendium\\.pf1\\.(${RENAME_ALT})(?=\\.|\\b)`, "g");
const AT_COMPENDIUM_PF1_PACK_RE = new RegExp(`@Compendium\\[pf1\\.(${RENAME_ALT})(?=\\.|\\b)`, "g");
const COMPENDIUM_NEXT_PACK_RE = new RegExp(`Compendium\\.pf1-next\\.(${RENAME_ALT})(?=\\.|\\b)`, "g");
const AT_COMPENDIUM_NEXT_PACK_RE = new RegExp(`@Compendium\\[pf1-next\\.(${RENAME_ALT})(?=\\.|\\b)`, "g");

/**
 * Rewrite all legacy `pf1` system paths, `Compendium.pf1.*` UUIDs,
 * `@Compendium[pf1.*]` short links, and renamed legacy pack collections in a string.
 *
 * @param {string} text
 * @param {string} [systemId]
 * @returns {string}
 */
export function rewriteCanonicalUuidString(text, systemId = "pf1-next") {
  if (typeof text !== "string" || !text.includes("pf1")) return text;

  let out = text;
  out = out.replaceAll("systems/pf1/", `systems/${systemId}/`);
  out = out.replace(COMPENDIUM_PF1_PACK_RE, (_, oldPack) => `Compendium.${systemId}.${LEGACY_PACK_RENAMES[oldPack]}`);
  out = out.replace(AT_COMPENDIUM_PF1_PACK_RE, (_, oldPack) => `@Compendium[${systemId}.${LEGACY_PACK_RENAMES[oldPack]}`);
  out = out.replaceAll("Compendium.pf1.", `Compendium.${systemId}.`);
  out = out.replaceAll("@Compendium[pf1.", `@Compendium[${systemId}.`);
  out = out.replace(COMPENDIUM_NEXT_PACK_RE, (_, oldPack) => `Compendium.${systemId}.${LEGACY_PACK_RENAMES[oldPack]}`);
  out = out.replace(AT_COMPENDIUM_NEXT_PACK_RE, (_, oldPack) => `@Compendium[${systemId}.${LEGACY_PACK_RENAMES[oldPack]}`);

  if (out.startsWith("pf1.")) {
    const rest = out.slice(4);
    const dot = rest.indexOf(".");
    const packName = dot === -1 ? rest : rest.slice(0, dot);
    const mapped = LEGACY_PACK_RENAMES[packName] ?? packName;
    out = `${systemId}.${mapped}${dot === -1 ? "" : rest.slice(dot)}`;
  }
  return out;
}

/**
 * Recursively rewrite all legacy `pf1` UUIDs and asset paths inside a parsed document tree.
 * Mutates objects/arrays in-place and returns the rewritten value.
 *
 * @template T
 * @param {T} value
 * @param {string} [systemId]
 * @returns {T}
 */
export function rewriteCanonicalUuidsInValue(value, systemId = "pf1-next") {
  if (typeof value === "string") {
    return /** @type {T} */ (rewriteCanonicalUuidString(value, systemId));
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = rewriteCanonicalUuidsInValue(value[i], systemId);
    }
    return value;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      value[key] = rewriteCanonicalUuidsInValue(value[key], systemId);
    }
  }
  return value;
}
