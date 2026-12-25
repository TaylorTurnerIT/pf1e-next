#!/usr/bin/env python3
"""
Shared Canonical UUID Rewriter, OGL v1.0a Product Identity (PI) Sanitizer,
and RollData Schema Validator for PF1e-Next Python Compilers.

Mirrors `tools/uuid-rewriter.mjs` and `tools/check-ogl-pi-and-uuids.mjs`.
Provenance invariant: `original_book_verified: false` is never altered.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Set, Tuple

LEGACY_PACK_RENAMES: Dict[str, str] = {
    "commonbuffs": "buffs",
    "pf1e-rules": "rules",
    "racialhd": "racial-hd",
    "mythicpaths": "mythic-paths",
    "sample-macros": "macros",
}

_RENAME_ALT = "|".join(re.escape(k) for k in LEGACY_PACK_RENAMES)
_COMP_PF1_PACK_RE = re.compile(rf"Compendium\.pf1\.({_RENAME_ALT})(?=\.|\b)")
_AT_COMP_PF1_PACK_RE = re.compile(rf"@Compendium\[pf1\.({_RENAME_ALT})(?=\.|\b)")
_COMP_NEXT_PACK_RE = re.compile(rf"Compendium\.pf1-next\.({_RENAME_ALT})(?=\.|\b)")
_AT_COMP_NEXT_PACK_RE = re.compile(rf"@Compendium\[pf1-next\.({_RENAME_ALT})(?=\.|\b)")


def rewrite_canonical_uuids(text: str, system_id: str = "pf1-next") -> str:
    """Canonical Foundry UUID & asset path rewriter shared across all compilers."""
    if not isinstance(text, str) or "pf1" not in text:
        return text
    out = text.replace("systems/pf1/", f"systems/{system_id}/")
    out = _COMP_PF1_PACK_RE.sub(lambda m: f"Compendium.{system_id}.{LEGACY_PACK_RENAMES[m.group(1)]}", out)
    out = _AT_COMP_PF1_PACK_RE.sub(lambda m: f"@Compendium[{system_id}.{LEGACY_PACK_RENAMES[m.group(1)]}", out)
    out = out.replace("Compendium.pf1.", f"Compendium.{system_id}.")
    out = out.replace("@Compendium[pf1.", f"@Compendium[{system_id}.")
    out = _COMP_NEXT_PACK_RE.sub(lambda m: f"Compendium.{system_id}.{LEGACY_PACK_RENAMES[m.group(1)]}", out)
    out = _AT_COMP_NEXT_PACK_RE.sub(lambda m: f"@Compendium[{system_id}.{LEGACY_PACK_RENAMES[m.group(1)]}", out)
    if out.startswith("pf1."):
        rest = out[4:]
        dot = rest.find(".")
        pack = rest[:dot] if dot >= 0 else rest
        mapped = LEGACY_PACK_RENAMES.get(pack, pack)
        out = f"{system_id}.{mapped}{rest[dot:] if dot >= 0 else ''}"
    return out


# ---------------------------------------------------------------------------
# Stage-3 RollData Schema Validator
# ---------------------------------------------------------------------------

VALID_ROLL_DATA_ROOTS: Set[str] = {
    "abilities",
    "attributes",
    "movement",
    "details",
    "classes",
    "class",
    "item",
    "skills",
    "armor",
    "level",
    "bab",
    "cl",
    "cha",
    "tier",
    "size",
    "sizeKey",
}

VALID_BRACKET_COLON_PREFIXES: Tuple[str, ...] = (
    "actor:",
    "class:",
    "ability:",
    "skill:",
    "condition:",
    "armor:",
)

SKILL_FULL_TO_ABBR: Dict[str, str] = {
    "acrobatics": "acr",
    "appraise": "apr",
    "artistry": "art",
    "bluff": "blf",
    "climb": "clm",
    "craft": "crf",
    "diplomacy": "dip",
    "disabledevice": "dev",
    "disguise": "dis",
    "escapeartist": "esc",
    "fly": "fly",
    "handleanimal": "han",
    "heal": "hea",
    "intimidate": "int",
    "knowledge": "kno",
    "linguistics": "lin",
    "lore": "lor",
    "perception": "per",
    "perform": "prf",
    "profession": "pro",
    "ride": "rid",
    "sensemotive": "sen",
    "sleightofhand": "slt",
    "spellcraft": "spl",
    "stealth": "ste",
    "survival": "sur",
    "swim": "swm",
    "usemagicdevice": "umd",
}

_AT_REF_RE = re.compile(r"@([a-zA-Z_][a-zA-Z0-9_.:-]*)")
_LEGACY_SKILL_SINGULAR_RE = re.compile(r"@skill\.([a-zA-Z0-9_]+)\.rank\b")


def normalize_roll_data_refs(formula: str) -> str:
    """Normalize known legacy `@skill.<name>.rank` and `.subskills.` typos."""
    out = formula.replace(".subskills.", ".subSkills.")
    out = _LEGACY_SKILL_SINGULAR_RE.sub(
        lambda m: f"@skills.{SKILL_FULL_TO_ABBR.get(m.group(1).lower(), m.group(1).lower())}.rank",
        out,
    )
    return out


def find_invalid_roll_data_refs(value: Any) -> List[str]:
    """Return any `@ref` or `BracketedValue.field` missing from the canonical Stage-3 RollData schema."""
    invalid: List[str] = []
    if isinstance(value, str):
        for m in _AT_REF_RE.finditer(value):
            ref = m.group(1)
            root = ref.split(".", 1)[0]
            if root not in VALID_ROLL_DATA_ROOTS:
                invalid.append(ref)
    elif isinstance(value, dict) and "field" in value and "brackets" in value:
        fld = str(value.get("field") or "").strip().lstrip("@")
        if fld and not fld.startswith(VALID_BRACKET_COLON_PREFIXES):
            root = fld.split(".", 1)[0]
            if root not in VALID_ROLL_DATA_ROOTS:
                invalid.append(fld)
        for br in value.get("brackets") or []:
            if isinstance(br, dict) and "value" in br:
                invalid.extend(find_invalid_roll_data_refs(br["value"]))
    return invalid


def parse_citation_page(raw_pages: Any) -> Optional[int]:
    """Extract first positive integer page number for canonical `RuleCitation.page`."""
    if isinstance(raw_pages, int) and not isinstance(raw_pages, bool) and raw_pages > 0:
        return raw_pages
    if isinstance(raw_pages, str):
        m = re.search(r"(\d+)", raw_pages)
        if m:
            num = int(m.group(1))
            if num > 0:
                return num
    return None


# ---------------------------------------------------------------------------
# OGL v1.0a Paizo Product Identity (PI) Sanitizer
# ---------------------------------------------------------------------------
# Strict 1-to-1 setting-agnostic replacements preserve uniqueness of display
# names (zero duplicate trait/feat/spell names!) while removing Paizo Product
# Identity (Golarion deities, nations, regions, cities, and factions).

OGL_PI_REPLACEMENTS: Dict[str, str] = {
    # Major & Minor Golarion Deities / Demigods (1-to-1 unique generic epithets)
    "Cayden Cailean": "Luckbringer",
    "Zon-Kuthon": "Shadowlord",
    "Abadar": "Vaultkeeper",
    "Achaekek": "Mantis Lord",
    "Alseta": "Threshold Keeper",
    "Apsu": "Wayfarer Dragon",
    "Aroden": "Fallen Patron",
    "Asmodeus": "Archfiend",
    "Baphomet": "Labyrinth Lord",
    "Besmara": "Pirate Queen",
    "Brigh": "Clockwork Patron",
    "Calistria": "Wasp Patron",
    "Dahak": "Cinder Wyrm",
    "Deskari": "Locust Lord",
    "Desna": "Starfarer",
    "Dispater": "Iron Archdevil",
    "Erastil": "Hearthwarden",
    "Gorum": "Iron Lord",
    "Gozreh": "Tempest Patron",
    "Groetus": "Moon of Ends",
    "Hanspur": "River Rat",
    "Iomedae": "Valor Patron",
    "Irori": "Perfection Master",
    "Kostchtchie": "Frost Demon Lord",
    "Kurgess": "Strongman Patron",
    "Lamashtu": "Monster Mother",
    "Lissala": "Rune Patron",
    "Mephistopheles": "Cinder Archdevil",
    "Milani": "Everbloom Patron",
    "Naderi": "Drowned Maiden",
    "Nethys": "Arcane Eye",
    "Nocticula": "Midnight Queen",
    "Norgorber": "Veiled Reaper",
    "Pazuzu": "Sky Demon Lord",
    "Pharasma": "Fate Judge",
    "Razmir": "Masked Hierophant",
    "Rovagug": "World Eater",
    "Sarenrae": "Dawnflower",
    "Shelyn": "Songbird Patron",
    "Sivanah": "Sevenfold Veil",
    "Torag": "Forgefather",
    "Urgathoa": "Pallid Queen",
    "Zyphus": "Grim Harvest",
    # Factions, Organizations, Institutions
    "Pathfinder Society": "Explorer Guild",
    "Aspis Consortium": "Serpent Syndicate",
    "Bellflower Network": "Freedom Network",
    "Silver Crusade": "Silver Order",
    "Eagle Knights": "Aerie Guard",
    "Grand Lodge": "Central Lodge",
    "Scarab Sages": "Scarab Scholars",
    "Sovereign Court": "Royal Court",
    "Dark Archive": "Shadow Archive",
    "Liberty's Edge": "Vanguard of Liberty",
    "Red Mantis": "Crimson Mantis",
    "Hellknights": "Iron Knights",
    "Hellknight": "Iron Knight",
    "Firebrands": "Torchbearers",
    "Acadamae": "Arcane Academy",
    "Aldori": "Dueling Master",
    "Whispering Tyrant": "Lich Tyrant",
    "Tar-Baphon": "Lich Overlord",
    "Runelords": "Archmages of Sin",
    "Runelord": "Archmage of Sin",
    # World, Continents, Seas, Regions, Nations, Cities, Peoples
    "Lands of the Linnorm Kings": "Northern Jarldoms",
    "Realm of the Mammoth Lords": "Tundra Clans",
    "Crown of the World": "Polar Wastes",
    "Eye of Abendego": "Eternal Hurricane",
    "Hold of Belkzen": "Orc Marches",
    "River Kingdoms": "Free Riverlands",
    "Sodden Lands": "Drowned Coast",
    "Mana Wastes": "Arcane Wastes",
    "Shattered Star": "Broken Sigil",
    "Linnorm Kings": "Northern Jarls",
    "Inner Sea": "Inland Sea",
    "Tian Xia": "Far East",
    "Kaer Maga": "Cliff City",
    "Thassilonian": "Ancient Runic",
    "Thassilon": "Ancient Rune Empire",
    "Golarion": "the Material World",
    "Absalom": "Starstone Metropolis",
    "Andoran": "Free Republic",
    "Andoren": "Free Republican",
    "Brevoy": "Northern Duchy",
    "Cheliax": "Infernal Empire",
    "Chelaxian": "Infernal Imperial",
    "Druma": "Mercantile League",
    "Galt": "Revolutionary State",
    "Galtan": "Revolutionary",
    "Geb": "Necromantic Realm",
    "Gebbite": "Necromantic",
    "Irrisen": "Winter Queendom",
    "Irriseni": "Winterland",
    "Isger": "Vassal Marches",
    "Jalmeray": "Island Monasteries",
    "Katapesh": "Bazaar Emirate",
    "Kyonin": "Elven Forest Realm",
    "Lastwall": "Crusader Bastion",
    "Mendev": "Border Crusade",
    "Mendevian": "Border Crusader",
    "Molthune": "Imperial Province",
    "Molthuni": "Provincial Imperial",
    "Nex": "Archmage Dominion",
    "Nexian": "Archmage-Realm",
    "Nidal": "Shadow Barony",
    "Nidalese": "Shadowland",
    "Nirmathas": "Forest Freeholds",
    "Nirmathi": "Forest-Freehold",
    "Numeria": "Starmetal Wastes",
    "Numerian": "Starmetal-Waste",
    "Osirion": "Desert Kingdom",
    "Osiriani": "Desert-Kingdom",
    "Qadira": "Eastern Satrapy",
    "Qadiran": "Eastern-Satrapy",
    "Rahadoum": "Secular Kingdom",
    "Razmiran": "Masked Theocracy",
    "Sargava": "Southern Colony",
    "Sargavan": "Southern-Colonial",
    "Shackles": "Pirate Isles",
    "Taldor": "Old Empire",
    "Taldane": "Old-Imperial",
    "Taldan": "Old-Imperial",
    "Thuvia": "Sun-Orchid Desert",
    "Ustalav": "Gothic County",
    "Ustalavic": "Gothic-County",
    "Varisia": "Northern Frontier",
    "Varisian": "Frontier-Wanderer",
    "Worldwound": "Abyssal Rift",
    "Sarkoris": "Riftlands",
    "Korvosa": "Crimson Spire City",
    "Magnimar": "Monument City",
    "Sandpoint": "Coastal Haven",
    "Riddleport": "Corsair Port",
    "Kintargo": "Silver Harbor",
    "Egorian": "Infernal Capital",
    "Almas": "Republic Capital",
    "Oppara": "Gilded Capital",
    "Sothis": "Sun-Pyramid City",
    "Katheer": "Satrapy Capital",
    "Quantium": "Arcane Spire City",
    "Caliphas": "Mist Harbor",
    "Kassen": "Timberstead",
    "Nerosyan": "Crusader Citadel",
    "Kelesh": "Golden Empire",
    "Keleshite": "Golden-Imperial",
    "Minkai": "Jade Empire",
    "Shenmen": "Spider-Mist Province",
    "Mwangi": "Jungle Expanse",
    "Garund": "Southern Continent",
    "Garundi": "Southern-Continental",
    "Avistan": "Northern Continent",
    "Casmaron": "Central Continent",
    "Arcadia": "Western Continent",
    "Azlant": "Sunken Empire",
    "Ulfen": "Northlander",
    "Kellid": "Steppe-Clanner",
    "Shoanti": "Plateau-Warrior",
    "Vudrani": "Eastern-Subcontinental",
    "Tian": "Far-Eastern",
    "Aballon": "Forge Planet",
    "Castrovel": "Jungle Planet",
    "Akiton": "Red Planet",
    "Verces": "Tidal Planet",
    "Eox": "Bone Planet",
    "Triaxus": "Dragon Planet",
    "Bretheda": "Gas Giant",
    "Apostae": "Dark Asteroid",
    "Aucturn": "Outer Anomaly",
    "Abendego": "Tempest-Maelstrom",
    "Okeno": "Corsair Isle",
    "Alkenstar": "Clockwork Duchy",
    "Jistka": "Ancient Golem Empire",
    "Shory": "Sky-City Empire",
    "Belkzen": "Orc Wastes",
    "Mediogalti": "Assassin Isle",
    "Hermea": "Gilded Island",
    "Lirgeni": "Star-Seer",
    "Mierani": "Western Elven Wood",
    "Cinderlands": "Ash Badlands",
    "Storval": "Highland Plateau",
    "Oprak": "Iron Legion Realm",
}

_OGL_PI_KEYS_SORTED = sorted(OGL_PI_REPLACEMENTS.keys(), key=len, reverse=True)
OGL_PI_PATTERN = re.compile(
    r"\b(?:" + "|".join(re.escape(k) for k in _OGL_PI_KEYS_SORTED) + r")\b"
)

# Fields whose values are mechanical slugs/IDs/UUIDs and MUST NOT be PI-rewritten
PRESERVED_SLUG_KEYS: Set[str] = {
    "id",
    "_id",
    "_key",
    "uuid",
    "documentUuid",
    "documentId",
    "documentCollection",
    "compendiumSource",
    "traitId",
    "featId",
    "spellId",
    "spellDocId",
    "archetypeId",
    "entryId",
    "optionId",
    "classId",
    "baseClassTag",
    "featureTag",
    "tag",
    "slug",
    "raceSlug",
    "sourceTag",
    "option",
    "flag",
    "rollOptionPrefix",
    "poolTag",
    "metamagicId",
    "selector",
    "target",
    "field",
    "pack",
    "sourcePack",
    "img",
    "folder",
    "category",
    "subType",
    "type",
    "key",
    "bonusType",
    "rulesetScope",
    "abilityType",
    "compiler",
    "schemaVersion",
    "sha256",
    "buffId",
    "buffUuid",
}


def sanitize_ogl_pi_text(text: str) -> str:
    """Replace Paizo Product Identity proper nouns with OGL-safe generic equivalents."""
    if not isinstance(text, str) or not text:
        return text
    return OGL_PI_PATTERN.sub(lambda m: OGL_PI_REPLACEMENTS[m.group(0)], text)


def sanitize_ogl_pi_tree(node: Any, parent_key: Optional[str] = None) -> Any:
    """Recursively sanitize display names, labels, descriptions, and flavor strings in a JSON tree."""
    if isinstance(node, str):
        if parent_key in PRESERVED_SLUG_KEYS:
            return node
        return sanitize_ogl_pi_text(node)
    if isinstance(node, list):
        if parent_key in ("predicate", "mutuallyExclusiveWith", "tags", "replacesTraits", "replaces1ppFeats", "absorbs1ppFeats", "satisfiesDownstreamPrereqs", "classes"):
            # Preserve mechanical predicate tokens & class slugs; sanitize human-readable strings if needed
            if parent_key != "tags":
                return node
        return [sanitize_ogl_pi_tree(item, parent_key) for item in node]
    if isinstance(node, dict):
        out: Dict[str, Any] = {}
        for k, v in node.items():
            if k in PRESERVED_SLUG_KEYS:
                out[k] = v
            else:
                out[k] = sanitize_ogl_pi_tree(v, k)
        return out
    return node
