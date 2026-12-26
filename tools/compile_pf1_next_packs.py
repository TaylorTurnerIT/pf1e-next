#!/usr/bin/env python3
"""
PF1e-Next 5-Stage Deterministic Compendium Compiler
(`tools/compile_pf1_next_packs.py`).

Compiles structured Rules-IR (`dataset/pf1_ir_v1/`), local `pf1-core` YAML packs
(`packs/`), and upstream `pf1-content` YAML packs (`pf1-content/src/`) into
validated, compact PF1e-Next Rule Element overlays under `packs/next-overrides/`
and emits an empirical coverage report to `out/compiler_coverage_report.json`.

Five deterministic stages:
  1. Stable UUID Reconciliation & Pack Indexing (rewriting `Compendium.pf1.*`
     to `Compendium.pf1-next.*` across all 25 core packs).
  2. Generalized Rule-Shape Lowering (Feat DAG prerequisites, SpellEffectLink
     synthesis, Items/Feats/Buffs Rule Elements, Traits & Alternate Racial
     Traits, ArchetypeReplace with feature-delay propagation, EitR 2021).
  3. Strict Schema, Formula & UUID Validation Gate (100% parity with all 14
     validators in `module/rules/elements/*.ts`).
  4. Semantic Parity Verification (RAW checks for Cave Druid L6 wild shape,
     Greater Weapon Focus Fighter 8, Chokehold disjunctive OR, Shadow Magic
     reality fractions, Personal-range guards, Barkskin naturalArmorEnhancement).
  5. Optional Human Curation Overlay Merge (`packs/overrides/<pack>/*.override.json`).

Pure Python 3 standard library only (zero external dependencies).
Provenance: `original_book_verified: false` on all generated records.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

# ---------------------------------------------------------------------------
# Default Paths & Constants
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pf1_next_hygiene import (  # noqa: E402
    find_invalid_roll_data_refs,
    normalize_roll_data_refs,
    rewrite_canonical_uuids,
    sanitize_ogl_pi_tree,
)

DEFAULT_IR_DIR = Path(
    "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769/dataset/pf1_ir_v1"
)
DEFAULT_CONTENT_DIR = Path(
    "/Users/taylor/.t3/scratch/2026-12-05-i-ve-got-two-zip-87f2a769/data/pf1_repos/pf1-content/src"
)
DEFAULT_CORE_PACKS_DIR = REPO_ROOT / "packs"
DEFAULT_OUT_DIR = REPO_ROOT / "packs" / "next-overrides"
DEFAULT_REPORT_PATH = REPO_ROOT / "out" / "compiler_coverage_report.json"
DEFAULT_CURATED_DIR = REPO_ROOT / "packs" / "overrides"
DEFAULT_CURATED_FILE = DEFAULT_OUT_DIR / "curated_overrides.json"

SCHEMA_VERSION = "1.0.0"

KNOWN_PF1_NEXT_PACKS: Set[str] = {
    "basic-monsters",
    "classes",
    "companion-features",
    "mythic-paths",
    "buffs",
    "effects",
    "spells",
    "feats",
    "items",
    "armors-and-shields",
    "weapons-and-ammo",
    "technology",
    "monster-abilities",
    "racial-hd",
    "races",
    "class-abilities",
    "monster-templates",
    "template-abilities",
    "macros",
    "roll-tables",
    "ultimate-equipment",
    "rules",
    "skills-core",
    "skills-background",
    "skills-consolidated",
}

LEGACY_PACK_RENAMES: Dict[str, str] = {
    "commonbuffs": "buffs",
    "pf1e-rules": "rules",
    "racialhd": "racial-hd",
    "mythicpaths": "mythic-paths",
    "sample-macros": "macros",
}

ABILITY_KEYS: Tuple[str, ...] = ("str", "dex", "con", "int", "wis", "cha")
ABILITY_SET: Set[str] = set(ABILITY_KEYS)
ABILITY_NAME_MAP: Dict[str, str] = {
    "strength": "str",
    "str": "str",
    "dexterity": "dex",
    "dex": "dex",
    "constitution": "con",
    "con": "con",
    "intelligence": "int",
    "int": "int",
    "wisdom": "wis",
    "wis": "wis",
    "charisma": "cha",
    "cha": "cha",
}

SAVE_KEYS: Set[str] = {"fort", "ref", "will"}
SIZE_KEYS: Set[str] = {"fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"}
SIZE_NAME_TO_KEY: Dict[str, str] = {
    "fine": "fine",
    "diminutive": "dim",
    "dim": "dim",
    "tiny": "tiny",
    "small": "sm",
    "sm": "sm",
    "medium": "med",
    "med": "med",
    "large": "lg",
    "lg": "lg",
    "huge": "huge",
    "gargantuan": "grg",
    "grg": "grg",
    "colossal": "col",
    "col": "col",
}

PF1_CANONICAL_BONUS_TYPES: Tuple[str, ...] = (
    "dodge",
    "untyped",
    "circumstance",
    "racial",
    "enhancement",
    "armorEnhancement",
    "shieldEnhancement",
    "naturalArmorEnhancement",
    "deflection",
    "naturalArmor",
    "armor",
    "shield",
    "resistance",
    "morale",
    "luck",
    "sacred",
    "profane",
    "insight",
    "competence",
    "alchemical",
    "size",
    "trait",
    "inherent",
)
PF1_BONUS_TYPES: Set[str] = set(PF1_CANONICAL_BONUS_TYPES) | {"penalty"}

PF1_RULE_ELEMENT_KEYS: Set[str] = {
    "FlatModifier",
    "StatReplacement",
    "RollOption",
    "ChoiceSet",
    "GrantItem",
    "ArchetypeReplace",
    "DamageDice",
    "CriticalSpec",
    "ResistanceDR",
    "Aura",
    "PolymorphForm",
    "SpellEffectLink",
    "ActionTrigger",
    "MetamagicModifier",
}

BONUS_TYPE_NORMALIZE: Dict[str, str] = {
    "dodge": "dodge",
    "untyped": "untyped",
    "base": "untyped",
    "misc": "untyped",
    "circumstance": "circumstance",
    "racial": "racial",
    "enh": "enhancement",
    "enhancement": "enhancement",
    "armorenhancement": "armorEnhancement",
    "armor_enhancement": "armorEnhancement",
    "shieldenhancement": "shieldEnhancement",
    "shield_enhancement": "shieldEnhancement",
    "naturalarmorenhancement": "naturalArmorEnhancement",
    "natural_armor_enhancement": "naturalArmorEnhancement",
    "deflection": "deflection",
    "naturalarmor": "naturalArmor",
    "natural_armor": "naturalArmor",
    "natural armor": "naturalArmor",
    "nac": "naturalArmor",
    "armor": "armor",
    "shield": "shield",
    "resist": "resistance",
    "resistance": "resistance",
    "morale": "morale",
    "luck": "luck",
    "sacred": "sacred",
    "profane": "profane",
    "insight": "insight",
    "competence": "competence",
    "alchemical": "alchemical",
    "size": "size",
    "trait": "trait",
    "inherent": "inherent",
    "penalty": "penalty",
    "untypedperm": "untyped",
    "haste": "dodge",
}

LEGACY_SKILL_ABBR: Dict[str, str] = {
    "acr": "acrobatics",
    "apr": "appraise",
    "art": "artistry",
    "blf": "bluff",
    "clm": "climb",
    "crf": "craft",
    "dip": "diplomacy",
    "dev": "disableDevice",
    "dis": "disguise",
    "esc": "escapeArtist",
    "fly": "fly",
    "han": "handleAnimal",
    "hea": "heal",
    "int": "intimidate",
    "kar": "knowledge.arcana",
    "kdu": "knowledge.dungeoneering",
    "ken": "knowledge.engineering",
    "kge": "knowledge.geography",
    "khi": "knowledge.history",
    "klo": "knowledge.local",
    "kna": "knowledge.nature",
    "kno": "knowledge.nobility",
    "kpl": "knowledge.planes",
    "kre": "knowledge.religion",
    "lin": "linguistics",
    "lor": "lore",
    "per": "perception",
    "prf": "perform",
    "pro": "profession",
    "rid": "ride",
    "sen": "senseMotive",
    "slt": "sleightOfHand",
    "spl": "spellcraft",
    "ste": "stealth",
    "sur": "survival",
    "swm": "swim",
    "umd": "useMagicDevice",
}

SKILL_NAME_TO_CANON: Dict[str, str] = {
    "acrobatics": "acrobatics",
    "appraise": "appraise",
    "artistry": "artistry",
    "bluff": "bluff",
    "climb": "climb",
    "craft": "craft",
    "diplomacy": "diplomacy",
    "disable device": "disableDevice",
    "disguise": "disguise",
    "escape artist": "escapeArtist",
    "fly": "fly",
    "handle animal": "handleAnimal",
    "heal": "heal",
    "intimidate": "intimidate",
    "knowledge": "knowledge",
    "knowledge (arcana)": "knowledge.arcana",
    "knowledge (dungeoneering)": "knowledge.dungeoneering",
    "knowledge (engineering)": "knowledge.engineering",
    "knowledge (geography)": "knowledge.geography",
    "knowledge (history)": "knowledge.history",
    "knowledge (local)": "knowledge.local",
    "knowledge (nature)": "knowledge.nature",
    "knowledge (nobility)": "knowledge.nobility",
    "knowledge (planes)": "knowledge.planes",
    "knowledge (religion)": "knowledge.religion",
    "linguistics": "linguistics",
    "lore": "lore",
    "perception": "perception",
    "perform": "perform",
    "profession": "profession",
    "ride": "ride",
    "sense motive": "senseMotive",
    "sleight of hand": "sleightOfHand",
    "spellcraft": "spellcraft",
    "stealth": "stealth",
    "survival": "survival",
    "swim": "swim",
    "use magic device": "useMagicDevice",
}

LEGACY_TARGET_MAP: Dict[str, str] = {
    "ac": "ac",
    "aac": "ac",
    "sac": "ac",
    "nac": "ac",
    "tac": "ac-touch",
    "ffac": "ac-ff",
    "allSavingThrows": "all-saves",
    "allsavingthrows": "all-saves",
    "all_saves": "all-saves",
    "saves": "all-saves",
    "fort": "fort",
    "ref": "ref",
    "will": "will",
    "attack": "attack",
    "wattack": "weapon-attack",
    "mattack": "melee-attack",
    "rattack": "ranged-attack",
    "nattack": "natural-attack",
    "tattack": "thrown-attack",
    "sattack": "spell-attack",
    "damage": "damage",
    "wdamage": "weapon-damage",
    "mdamage": "melee-damage",
    "mwdamage": "melee-damage",
    "rdamage": "ranged-damage",
    "rwdamage": "ranged-damage",
    "twdamage": "thrown-damage",
    "ndamage": "natural-damage",
    "sdamage": "spell-damage",
    "critConfirm": "crit-confirm",
    "critconfirm": "crit-confirm",
    "bab": "bab",
    "cmb": "cmb",
    "cmd": "cmd",
    "ffcmd": "cmd-ff",
    "init": "init",
    "initiative": "init",
    "str": "str",
    "dex": "dex",
    "con": "con",
    "int": "int",
    "wis": "wis",
    "cha": "cha",
    "mhp": "hp-max",
    "hp": "hp-max",
    "wounds": "wounds",
    "vigor": "vigor",
    "spellResist": "sr",
    "spellresist": "sr",
    "sr": "sr",
    "cl": "cl",
    "caster_level": "cl",
    "dc": "spell-dc",
    "spell_dc": "spell-dc",
    "concentration": "concentration",
    "asf": "asf",
    "reach": "reach",
    "size": "size",
    "landSpeed": "speed:land",
    "landspeed": "speed:land",
    "speed": "speed:land",
    "flySpeed": "speed:fly",
    "flyspeed": "speed:fly",
    "swimSpeed": "speed:swim",
    "swimspeed": "speed:swim",
    "climbSpeed": "speed:climb",
    "climbspeed": "speed:climb",
    "burrowSpeed": "speed:burrow",
    "burrowspeed": "speed:burrow",
    "allSpeeds": "speed:all",
    "allspeeds": "speed:all",
    "flyManeuverability": "speed:fly-maneuverability",
    "acpA": "armor-check-penalty:armor",
    "acpS": "armor-check-penalty:shield",
    "mDexA": "armor-max-dex:armor",
    "mDexS": "armor-max-dex:shield",
    "skills": "all-skills",
    "all_skills": "all-skills",
    "unskills": "skill:untrained",
    "strSkills": "skill:ability:str",
    "dexSkills": "skill:ability:dex",
    "conSkills": "skill:ability:con",
    "intSkills": "skill:ability:int",
    "wisSkills": "skill:ability:wis",
    "chaSkills": "skill:ability:cha",
    "allChecks": "ability-check:all",
    "strChecks": "ability-check:str",
    "dexChecks": "ability-check:dex",
    "conChecks": "ability-check:con",
    "intChecks": "ability-check:int",
    "wisChecks": "ability-check:wis",
    "chaChecks": "ability-check:cha",
    "senselv": "sense:low-light",
    "sensedv": "sense:darkvision",
    "sensets": "sense:tremorsense",
    "sensebse": "sense:blindsense",
    "sensebs": "sense:blindsight",
    "sensels": "sense:lifesense",
    "sensesc": "sense:scent",
    "sensetr": "sense:true-seeing",
    "senseths": "sense:thoughtsense",
    "bonusFeats": "bonus-feats",
    "bonusSkillRanks": "bonus-skill-ranks",
    "carryStr": "carry-str",
    "carryMult": "carry-mult",
    "melee": "melee-attack",
    "meleeWeapon": "melee-attack",
    "meleeSpell": "spell-attack",
    "ranged": "ranged-attack",
    "rangedWeapon": "ranged-attack",
    "rangedSpell": "spell-attack",
    "critical": "crit-confirm",
    "perception": "skill:perception",
    "stealth": "skill:stealth",
    "diplomacy": "skill:diplomacy",
    "intimidate": "skill:intimidate",
    "bluff": "skill:bluff",
    "acrobatics": "skill:acrobatics",
    "climb": "skill:climb",
    "swim": "skill:swim",
    "fly": "skill:fly",
    "ride": "skill:ride",
    "survival": "skill:survival",
    "spellcraft": "skill:spellcraft",
    "sense_motive": "skill:senseMotive",
    "escape_artist": "skill:escapeArtist",
    "disable_device": "skill:disableDevice",
    "handle_animal": "skill:handleAnimal",
    "sleight_of_hand": "skill:sleightOfHand",
    "use_magic_device": "skill:useMagicDevice",
    "disguise": "skill:disguise",
    "heal": "skill:heal",
    "appraise": "skill:appraise",
    "linguistics": "skill:linguistics",
}

CHANGE_FLAG_SPECS: Dict[str, Dict[str, Any]] = {
    "loseDexToAC": {"domain": "ac", "option": "self:condition:denied-dex", "defaultValue": True, "placement": "hidden"},
    "noMediumEncumbrance": {"domain": "all", "option": "self:encumbrance:ignore-medium", "defaultValue": True, "placement": "hidden"},
    "noHeavyEncumbrance": {"domain": "all", "option": "self:encumbrance:ignore-heavy", "defaultValue": True, "placement": "hidden"},
    "mediumArmorFullSpeed": {"domain": "all", "option": "self:armor:medium-full-speed", "defaultValue": True, "placement": "hidden"},
    "heavyArmorFullSpeed": {"domain": "all", "option": "self:armor:heavy-full-speed", "defaultValue": True, "placement": "hidden"},
    "lowLightVision": {"domain": "all", "option": "self:sense:low-light-vision", "defaultValue": True, "placement": "hidden"},
    "seeInDarkness": {"domain": "all", "option": "self:sense:see-in-darkness", "defaultValue": True, "placement": "hidden"},
    "seeInvisibility": {"domain": "all", "option": "self:sense:see-invisibility", "defaultValue": True, "placement": "hidden"},
    "immuneToMorale": {"domain": "all", "option": "self:immunity:morale", "defaultValue": True, "placement": "hidden"},
    "powerAttack": {"domain": "attack", "option": "self:mode:power-attack", "toggleable": True, "defaultValue": False, "placement": "combat-dock", "mutuallyExclusiveWith": ["self:mode:piranha-strike"]},
    "piranhaStrike": {"domain": "attack", "option": "self:mode:piranha-strike", "toggleable": True, "defaultValue": False, "placement": "combat-dock", "mutuallyExclusiveWith": ["self:mode:power-attack"]},
    "deadlyAim": {"domain": "attack", "option": "self:mode:deadly-aim", "toggleable": True, "defaultValue": False, "placement": "combat-dock"},
    "haste": {"domain": "attack", "option": "self:mode:haste", "toggleable": True, "defaultValue": True, "placement": "combat-dock"},
    "pointBlankShot": {"domain": "attack", "option": "self:mode:point-blank-shot", "toggleable": True, "defaultValue": False, "placement": "combat-dock"},
    "rapidShot": {"domain": "attack", "option": "self:mode:rapid-shot", "toggleable": True, "defaultValue": False, "placement": "combat-dock"},
    "manyshot": {"domain": "attack", "option": "self:mode:manyshot", "toggleable": True, "defaultValue": False, "placement": "combat-dock"},
    "doubleSlice": {"domain": "damage", "option": "self:feature:double-slice", "defaultValue": True, "placement": "hidden"},
    "noDex": {"domain": "ac", "option": "self:condition:denied-dex", "defaultValue": True, "placement": "hidden"},
    "noStr": {"domain": "attack", "option": "self:condition:no-str", "defaultValue": True, "placement": "hidden"},
    "oneInt": {"domain": "all", "option": "self:condition:feeblemind", "defaultValue": True, "placement": "hidden"},
    "oneCha": {"domain": "all", "option": "self:condition:one-cha", "defaultValue": True, "placement": "hidden"},
    "oneWis": {"domain": "all", "option": "self:condition:one-wis", "defaultValue": True, "placement": "hidden"},
    "uncannyDodge": {"domain": "ac", "option": "self:feature:uncanny-dodge", "defaultValue": True, "placement": "hidden"},
}

# ---------------------------------------------------------------------------
# Generalized Feat Prerequisite Parser (Z3 Parity — Shapes 1..4)
# ---------------------------------------------------------------------------

BASE_CLASS_LVL_NAMES: Tuple[str, ...] = (
    "alchemist", "antipaladin", "arcanist", "barbarian", "bard", "bloodrager", "brawler",
    "cavalier", "cleric", "druid", "fighter", "gunslinger", "hunter", "inquisitor",
    "investigator", "kineticist", "magus", "medium", "mesmerist", "monk", "ninja",
    "occultist", "oracle", "paladin", "psychic", "ranger", "rogue", "samurai", "shaman",
    "shifter", "skald", "slayer", "sorcerer", "spiritualist", "summoner", "swashbuckler",
    "vigilante", "warpriest", "witch", "wizard",
)
_CLS_LVL_PAT_ALT = "|".join(sorted(BASE_CLASS_LVL_NAMES, key=len, reverse=True))
RE_GEN_CLS_LVL = re.compile(
    rf"\b(?:({_CLS_LVL_PAT_ALT})\s+level\s+(\d+)(?:st|nd|rd|th)?|(\d+)(?:st|nd|rd|th)-level\s+({_CLS_LVL_PAT_ALT}))\b"
)
RE_GEN_BAB = re.compile(r"\bbase attack bonus\s+\+(\d+)\b")
RE_GEN_CLS_FEAT = re.compile(r"([a-z][a-z\s'\-]{1,36}?)\s+class\s+feature\b")
RE_GEN_CAST_LVL = re.compile(
    r"\b(?:ability|able)\s+to\s+(?:cast|prepare)\s+(\d+)(?:st|nd|rd|th)-level\s+(?:(arcane|divine|psychic)\s+)?spells?\b"
)
RE_GEN_CAST_ANY = re.compile(
    r"\b(?:(?:ability|able)\s+to\s+(?:cast|prepare)\s+(?:the\s+)?(?:(arcane|divine|psychic)\s+)?spells?\b|(arcane|divine|psychic)\s+spellcaster\b)"
)
RE_GEN_ALIGN_CLAUSE = re.compile(r"\balignment\b")
RE_GLUED_SOURCEBOOK = re.compile(
    r"(?<=[a-z])(?:ISWG|BotD|ACG|APG|ARG|ISG|CRB|GMG|HoG|CoT|DTT|PPC|UC|UM|OA|UI|UW|PU|MA|UE|HA|MC|VC|PA|AA|B[1-6])\b"
)
RE_SHARED_CLS_OR = re.compile(
    rf"\b({_CLS_LVL_PAT_ALT})\s+or\s+({_CLS_LVL_PAT_ALT})\s+level\s+(\d+)(?:st|nd|rd|th)?\b"
)
RE_GEN_BASE_SAVE = re.compile(r"\bbase\s+(fortitude|reflex|will)\s+save\s+\+(\d+)\b")
RE_GEN_SNEAK_DICE = re.compile(r"\bsneak\s+attack\s+\+?(\d+)d6\b")
RE_GEN_CHANNEL_DICE = re.compile(r"\bchannel\s+(?:(positive|negative)\s+)?energy\s+(\d+)d6\b")
RE_GEN_FEAT_TYPE_COUNT = re.compile(
    r"\b(?:any|at\s+least)\s+(?:(\d+|one|two|three|four|five)\s+)?(critical|item\s+creation|teamwork|style|combat|grit|panache|performance|story|conduit|stare|targeting)\s+feats?\b"
)

KNOWN_RACE_ALIASES: Dict[str, Set[str]] = {
    "human": {"human", "half-elf", "half-orc"},
    "elf": {"elf", "half-elf"},
    "orc": {"orc", "half-orc"},
    "dwarf": {"dwarf"},
    "halfling": {"halfling"},
    "gnome": {"gnome"},
    "half-elf": {"half-elf"},
    "half-orc": {"half-orc"},
    "tiefling": {"tiefling"},
    "aasimar": {"aasimar"},
    "tengu": {"tengu"},
    "goblin": {"goblin"},
    "hobgoblin": {"hobgoblin"},
    "kobold": {"kobold"},
    "catfolk": {"catfolk"},
    "drow": {"drow"},
    "ratfolk": {"ratfolk"},
    "sylph": {"sylph"},
    "undine": {"undine"},
    "ifrit": {"ifrit"},
    "oread": {"oread"},
    "fetchling": {"fetchling"},
    "dhampir": {"dhampir"},
    "kitsune": {"kitsune"},
    "nagaji": {"nagaji"},
    "samsaran": {"samsaran"},
    "strix": {"strix"},
    "suli": {"suli"},
    "vanara": {"vanara"},
    "vishkanya": {"vishkanya"},
    "wayang": {"wayang"},
    "grippli": {"grippli"},
    "changeling": {"changeling"},
    "duergar": {"duergar"},
    "gillman": {"gillman"},
    "merfolk": {"merfolk"},
    "svirfneblin": {"svirfneblin"},
    "android": {"android"},
    "ganzi": {"ganzi"},
    "aphorite": {"aphorite"},
    "duskwalker": {"duskwalker"},
    "lashunta": {"lashunta"},
    "kasatha": {"kasatha"},
    "skinwalker": {"skinwalker"},
    "wyrwood": {"wyrwood"},
    "wyvaran": {"wyvaran"},
    "shabti": {"shabti"},
}

WORD_NUM_MAP: Dict[str, int] = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
}


def strip_sourcebook_tags(text: str) -> str:
    """Strip glued sourcebook abbreviations (e.g. `brawler's cunningACG`, `BodyguardAPG`) before lowercasing."""
    return RE_GLUED_SOURCEBOOK.sub("", text or "")


GENERALIZED_CLASS_FEATURE_TAGS: Dict[str, str] = {
    "channel energy": "channel_energy",
    "channel positive energy": "channel_positive_energy",
    "channel negative energy": "channel_negative_energy",
    "rage": "rage",
    "weapon training": "weapon_training",
    "armor training": "armor_training",
    "bravery": "bravery",
    "ki pool": "ki_pool",
    "bardic performance": "bardic_performance",
    "lay on hands": "lay_on_hands",
    "mercy": "mercy",
    "smite evil": "smite_evil",
    "smite good": "smite_good",
    "bane": "bane",
    "wild shape": "wild_shape",
    "change shape": "change_shape",
    "wild empathy": "wild_empathy",
    "favored enemy": "favored_enemy",
    "favored terrain": "favored_terrain",
    "grit": "grit",
    "panache": "panache",
    "sneak attack": "sneak_attack",
    "hex": "hex",
    "bomb": "bombs",
    "bombs": "bombs",
    "mutagen": "mutagen",
    "eidolon": "eidolon",
    "animal companion": "animal_companion",
    "familiar": "familiar",
    "domain": "domains",
    "evasion": "evasion",
    "poison use": "poison_use",
    "painful stare": "painful_stare",
    "hypnotic stare": "hypnotic_stare",
    "mesmerist trick": "mesmerist_tricks",
    "phantom": "phantom",
    "kinetic blast": "kinetic_blast",
    "studied target": "studied_target",
    "flurry of blows": "flurry_of_blows",
    "arcane pool": "arcane_pool",
    "spell combat": "spell_combat",
    "spellstrike": "spellstrike",
    "spell recall": "spell_recall",
    "judgment": "judgment",
    "challenge": "challenge",
    "revelation": "revelation",
    "oracle's curse": "oracles_curse",
    "mystery": "mystery",
    "bloodline": "bloodline",
    "bloodrage": "bloodrage",
    "blood casting": "blood_casting",
    "inspiration": "inspiration",
    "studied combat": "studied_combat",
    "keen recollection": "keen_recollection",
    "arcane reservoir": "arcane_reservoir",
    "fervor": "fervor",
    "sacred weapon": "sacred_weapon",
    "sacred armor": "sacred_armor",
    "blessing": "blessings",
    "blessings": "blessings",
    "raging song": "raging_song",
    "martial flexibility": "martial_flexibility",
    "brawler's flurry": "brawlers_flurry",
    "brawler's cunning": "brawlers_cunning",
    "still mind": "still_mind",
    "slow fall": "slow_fall",
    "tactician": "tactician",
    "expert trainer": "expert_trainer",
    "animal focus": "animal_focus",
    "trap sense": "trap_sense",
    "shared consciousness": "shared_consciousness",
    "mental focus": "mental_focus",
    "shield ally": "shield_ally",
    "aura": "aura",
    "monster lore": "monster_lore",
    "stern gaze": "stern_gaze",
    "quivering palm": "quivering_palm",
    "woodland stride": "woodland_stride",
    "cunning initiative": "cunning_initiative",
    "detect alignment": "detect_alignment",
    "detect evil": "detect_evil",
    "abundant step": "abundant_step",
    "uncanny dodge": "uncanny_dodge",
    "trapfinding": "trapfinding",
    "stunning fist": "stunning_fist",
    "rogue talent": "rogue_talents",
    "ninja trick": "ninja_tricks",
    "slayer talent": "slayer_talents",
    "investigator talent": "investigator_talents",
    "rage power": "rage_powers",
    "magus arcana": "magus_arcana",
    "discovery": "discoveries",
}

EXPLICIT_FEAT_TO_FEATURE: Dict[str, str] = {
    "natural spell": "wild_shape",
    "extra bombs": "bombs",
    "extra rage": "rage",
    "raging vitality": "rage",
    "extra lay on hands": "lay_on_hands",
}

ALIGN_ALL: Set[str] = {"LG", "NG", "CG", "LN", "N", "CN", "LE", "NE", "CE"}
ALIGN_TOKENS: Tuple[Tuple[str, Set[str]], ...] = (
    ("lawful good", {"LG"}),
    ("neutral good", {"NG"}),
    ("chaotic good", {"CG"}),
    ("lawful neutral", {"LN"}),
    ("true neutral", {"N"}),
    ("chaotic neutral", {"CN"}),
    ("lawful evil", {"LE"}),
    ("neutral evil", {"NE"}),
    ("chaotic evil", {"CE"}),
    ("nonlawful", {"NG", "CG", "N", "CN", "NE", "CE"}),
    ("non-lawful", {"NG", "CG", "N", "CN", "NE", "CE"}),
    ("nonchaotic", {"LG", "NG", "LN", "N", "LE", "NE"}),
    ("non-chaotic", {"LG", "NG", "LN", "N", "LE", "NE"}),
    ("nongood", {"LN", "N", "CN", "LE", "NE", "CE"}),
    ("non-good", {"LN", "N", "CN", "LE", "NE", "CE"}),
    ("nonevil", {"LG", "NG", "CG", "LN", "N", "CN"}),
    ("non-evil", {"LG", "NG", "CG", "LN", "N", "CN"}),
    ("nonneutral", {"LG", "CG", "LE", "CE"}),
    ("non-neutral", {"LG", "CG", "LE", "CE"}),
    ("lawful", {"LG", "LN", "LE"}),
    ("chaotic", {"CG", "CN", "CE"}),
    ("good", {"LG", "NG", "CG"}),
    ("evil", {"LE", "NE", "CE"}),
    ("neutral", {"NG", "LN", "N", "CN", "NE"}),
)

CANONICAL_FEAT_TYPES: Set[str] = {
    "general",
    "combat",
    "item creation",
    "metamagic",
    "monster",
    "grit",
    "achievement",
    "story",
    "mythic",
    "familiar",
    "teamwork",
    "item mastery",
    "meditation",
    "style",
    "conduit",
    "panache",
    "critical",
    "targeting",
    "betrayal",
    "stare",
}

# Canonical PF1e conditions for SpellEffectLink inlineEffect.conditions
CANONICAL_CONDITIONS: Tuple[str, ...] = (
    "blinded",
    "confused",
    "cowering",
    "dazed",
    "dazzled",
    "deafened",
    "entangled",
    "exhausted",
    "fascinated",
    "fatigued",
    "flat-footed",
    "frightened",
    "grappled",
    "helpless",
    "incorporeal",
    "invisible",
    "nauseated",
    "panicked",
    "paralyzed",
    "petrified",
    "pinned",
    "prone",
    "shaken",
    "sickened",
    "staggered",
    "stunned",
    "unconscious",
    "bleed",
)

CONDITION_SYNONYMS: Dict[str, str] = {
    "asleep": "unconscious",
    "sleep": "unconscious",
    "fall asleep": "unconscious",
    "falls asleep": "unconscious",
    "blind": "blinded",
    "deafen": "deafened",
    "deaf": "deafened",
    "entangle": "entangled",
    "exhaust": "exhausted",
    "fascinate": "fascinated",
    "fatigue": "fatigued",
    "frighten": "frightened",
    "nauseate": "nauseated",
    "panic": "panicked",
    "paralyze": "paralyzed",
    "petrify": "petrified",
    "sicken": "sickened",
    "stagger": "staggered",
    "stun": "stunned",
    "bleeding": "bleed",
    "knocked prone": "prone",
    "falls prone": "prone",
    "fall prone": "prone",
}

SHADOW_MAGIC_SPELLS: Dict[str, Tuple[str, float]] = {
    "shadow conjuration": ("shadow_conjuration", 0.2),
    "shadow evocation": ("shadow_evocation", 0.2),
    "greater shadow conjuration": ("greater_shadow_conjuration", 0.6),
    "shadow conjuration greater": ("greater_shadow_conjuration", 0.6),
    "greater shadow evocation": ("greater_shadow_evocation", 0.6),
    "shadow evocation greater": ("greater_shadow_evocation", 0.6),
    "shades": ("shades", 0.8),
}

# ---------------------------------------------------------------------------
# Helpers: Normalization, Slugify, Safe Formula Parsing, YAML Extraction
# ---------------------------------------------------------------------------


def slugify(raw: str) -> str:
    s = raw.strip().lower()
    s = re.sub(r"[^a-z0-9]+", "_", s)
    return s.strip("_") or "unnamed"


def kebabify(raw: str) -> str:
    s = raw.strip().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-") or "unnamed"


def norm_name(raw: str) -> str:
    s = re.sub(r"[^a-z0-9]+", " ", raw.lower()).strip()
    return s


def normalize_feat_id(raw: str) -> str:
    lower = raw.strip().lower()
    stripped = lower[5:] if lower.startswith("feat:") else lower
    snake = re.sub(r"[^a-z0-9]+", "_", stripped).strip("_")
    if snake == "armor_proficiency_light":
        return "feat:light_armor_proficiency"
    if snake == "armor_proficiency_medium":
        return "feat:medium_armor_proficiency"
    if snake == "armor_proficiency_heavy":
        return "feat:heavy_armor_proficiency"
    return f"feat:{snake}"


def normalize_class_tag(raw: str) -> str:
    lower = raw.strip().lower()
    stripped = lower[6:] if lower.startswith("class:") else lower
    return re.sub(r"[^a-z0-9]+", "_", stripped).strip("_")


def rewrite_pf1_uuid(uuid_str: str) -> str:
    """Rewrite any `Compendium.pf1.<pack>.*` into `Compendium.pf1-next.<pack>.*`."""
    m = re.match(r"^Compendium\.pf1\.([^.]+)\.(.+)$", uuid_str.strip())
    if not m:
        return uuid_str.strip()
    pack = m.group(1)
    rest = m.group(2)
    pack = LEGACY_PACK_RENAMES.get(pack, pack)
    return f"Compendium.pf1-next.{pack}.{rest}"


def clean_html(raw: str) -> str:
    s = html.unescape(raw)
    # Replace @UUID[...]{Label} and @Compendium[...]{Label} with Label
    s = re.sub(r"@(?:UUID|Compendium)\[[^\]]+\]\{([^}]+)\}", r"\1", s)
    s = re.sub(r"@(?:UUID|Compendium)\[[^\]]+\]", " ", s)
    # Unwrap Foundry inline numeric rolls like [[2]] or [[10]] -> 2, 10
    s = re.sub(r"\[\[\s*([+-]?\d+)\s*\]\]", r"\1", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def extract_yaml_scalar(txt: str, key: str, default: str = "") -> str:
    m = re.search(rf"(?m)^(?:  )?{re.escape(key)}:[ \t]*([^\n]+)", txt)
    if not m:
        return default
    v = m.group(1).strip()
    if v in (">-", "|", ">", "|-", "null", "~", "{}", "[]"):
        return default
    return v.strip("'").strip('"')


def extract_top_scalar(txt: str, key: str, default: str = "") -> str:
    m = re.search(rf"(?m)^{re.escape(key)}:[ \t]*([^\n]+)", txt)
    if not m:
        return default
    v = m.group(1).strip()
    if v in (">-", "|", ">", "|-", "null", "~", "{}", "[]"):
        return default
    return v.strip("'").strip('"')


def extract_yaml_block_scalar(txt: str, indent_key: str) -> str:
    """Extract a YAML scalar or folded/literal multiline block at exact key prefix."""
    m = re.search(rf"(?m)^{re.escape(indent_key)}:[ \t]*(.*)$", txt)
    if not m:
        return ""
    first = m.group(1).strip()
    if first and first not in (">-", "|", ">", "|-", ">+", "|+"):
        return first.strip("'").strip('"')
    # Collect lines indented deeper than indent_key
    key_indent = len(indent_key) - len(indent_key.lstrip(" "))
    rest = txt[m.end() + 1 :]
    lines: List[str] = []
    for ln in rest.splitlines():
        if not ln.strip():
            lines.append("")
            continue
        cur_indent = len(ln) - len(ln.lstrip(" "))
        if cur_indent <= key_indent:
            break
        lines.append(ln.strip())
    return " ".join(x for x in lines if x).strip()


def extract_yaml_list_strings(txt: str, indent_key: str) -> List[str]:
    m = re.search(rf"(?m)^{re.escape(indent_key)}:[ \t]*(.*)$", txt)
    if not m:
        return []
    first = m.group(1).strip()
    if first.startswith("[") and first.endswith("]"):
        inner = first[1:-1].strip()
        if not inner:
            return []
        return [x.strip().strip("'\"") for x in inner.split(",") if x.strip()]
    key_indent = len(indent_key) - len(indent_key.lstrip(" "))
    rest = txt[m.end() + 1 :]
    out: List[str] = []
    for ln in rest.splitlines():
        if not ln.strip():
            continue
        cur_indent = len(ln) - len(ln.lstrip(" "))
        if cur_indent <= key_indent:
            break
        st = ln.strip()
        if st.startswith("- "):
            out.append(st[2:].strip().strip("'\""))
    return out


def extract_changes_list(txt: str) -> List[Dict[str, str]]:
    """Extract Foundry `system.changes` entries `{formula, target, type}` including YAML block scalars."""
    m = re.search(r"(?m)^  changes:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    chunks = re.split(r"(?m)^    (?:- )?[a-zA-Z0-9_]+:(?:\n| )", block)
    out: List[Dict[str, str]] = []
    for ch in chunks:
        if "formula:" not in ch or "target:" not in ch:
            continue
        f_m = re.search(r"(?m)^([ \t]*)formula:[ \t]*(.*)$", ch)
        t_m = re.search(r"target:\s*([^\n]+)", ch)
        ty_m = re.search(r"type:\s*([^\n]+)", ch)
        op_m = re.search(r"operator:\s*([^\n]+)", ch)
        if f_m and t_m:
            raw_first = f_m.group(2).strip()
            if raw_first in (">-", "|", ">", "|-", ">+", "|+"):
                f_indent = len(f_m.group(1))
                after = ch[f_m.end() + 1 :]
                flines: List[str] = []
                for ln in after.splitlines():
                    if not ln.strip():
                        continue
                    cur_indent = len(ln) - len(ln.lstrip(" "))
                    if cur_indent <= f_indent:
                        break
                    flines.append(ln.strip())
                formula = " ".join(flines).strip().strip("'").strip('"')
            else:
                formula = raw_first.strip("'").strip('"')
            target = t_m.group(1).strip().strip("'").strip('"')
            btype = ty_m.group(1).strip().strip("'").strip('"') if ty_m else "untyped"
            op = op_m.group(1).strip().strip("'").strip('"') if op_m else "add"
            if formula and target:
                out.append({"formula": formula, "target": target, "type": btype, "operator": op})
    return out


def extract_change_flags(txt: str) -> List[str]:
    m = re.search(r"(?m)^  changeFlags:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    flags: List[str] = []
    for ln in block.splitlines():
        st = ln.strip()
        if not st:
            continue
        m_kv = re.match(r"^([a-zA-Z0-9_]+):\s*(true|True|1)\b", st)
        if m_kv:
            flags.append(m_kv.group(1))
    return flags


def extract_context_notes(txt: str) -> List[Dict[str, str]]:
    m = re.search(r"(?m)^  contextNotes:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    chunks = re.split(r"(?m)^    - ", block)
    out: List[Dict[str, str]] = []
    for ch in chunks:
        if "text:" not in ch:
            continue
        tm = re.search(r"target:\s*([^\n]+)", ch)
        # text can be multiline >-
        text_val = ""
        m_tx = re.search(r"text:\s*(.*)$", ch, re.M)
        if m_tx:
            first = m_tx.group(1).strip()
            if first and first not in (">-", "|", ">", "|-"):
                text_val = first.strip("'\"")
            else:
                after = ch[m_tx.end() + 1 :]
                tlines: List[str] = []
                for ln in after.splitlines():
                    if re.match(r"^\s{6}[a-zA-Z_]+:", ln):
                        break
                    tlines.append(ln.strip())
                text_val = " ".join(x for x in tlines if x)
        if text_val:
            out.append({
                "target": tm.group(1).strip().strip("'\"") if tm else "",
                "text": clean_html(text_val),
            })
    return out


def extract_description_plain(txt: str) -> Tuple[str, str]:
    """Return (summary_plain, value_plain_before_construction) anchored to `system.description`."""
    m_desc = re.search(r"(?m)^  description:\n", txt)
    if not m_desc:
        return "", ""
    rest = txt[m_desc.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest

    summary = clean_html(extract_yaml_block_scalar(block, "    summary"))
    val = extract_yaml_block_scalar(block, "    value")
    if not val:
        val = extract_yaml_block_scalar(block, "    unidentified")
    cpos = val.lower().find("<h3>construction")
    if cpos < 0:
        cpos = val.lower().find("<strong>construction")
    if cpos < 0:
        cpos = val.lower().find("construction</h3>")
    if cpos > 30:
        val = val[:cpos]
    return summary, clean_html(val)


def extract_structured_dr_eres(txt: str) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Extract structured Foundry `system.dr` and `system.eres` lists."""
    def _parse_block(key_name: str) -> List[Dict[str, Any]]:
        m = re.search(rf"(?m)^  {key_name}:\n", txt)
        if not m:
            return []
        rest = txt[m.end() :]
        m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
        block = rest[: m_end.start()] if m_end else rest
        out: List[Dict[str, Any]] = []
        for chunk in re.split(r"(?m)^    - ", block):
            if not chunk.strip():
                continue
            fm = re.search(r"(?:formula|amount):\s*([^\n]+)", chunk)
            if not fm:
                continue
            formula_raw = fm.group(1).strip().strip("'\"")
            op_m = re.search(r"operator:\s*([^\n]+)", chunk)
            op_raw = op_m.group(1).strip().strip("'\"").lower() if op_m else ""
            types: List[str] = []
            tm = re.search(r"types:\n((?:\s+-\s+[^\n]+\n?)+)", chunk)
            if tm:
                for ln in tm.group(1).splitlines():
                    st = ln.strip()
                    if st.startswith("- "):
                        val = st[2:].strip().strip("'\"")
                        if val and val.lower() not in ("null", "~", ""):
                            types.append(val)
            out.append({"formula": formula_raw, "types": types, "operator": op_raw})
        return out

    return _parse_block("dr"), _parse_block("eres")


def parse_foundry_conditional_formula(raw: str) -> Optional[Dict[str, Any]]:
    """Convert simple Foundry `ifelse(lte(@item.level, 8), 30, 60)` into a BracketedValue."""
    s = raw.strip()
    m1 = re.match(
        r"^ifelse\(\s*lte\(\s*@([a-zA-Z0-9_.]+)\s*,\s*(\d+)\s*\)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$",
        s,
    )
    if m1:
        field, thresh, v_lo, v_hi = m1.group(1), int(m1.group(2)), int(m1.group(3)), int(m1.group(4))
        return {
            "field": field,
            "brackets": [
                {"end": thresh, "value": v_lo},
                {"start": thresh + 1, "value": v_hi},
            ],
        }
    m2 = re.match(
        r"^ifelse\(\s*gte\(\s*@([a-zA-Z0-9_.]+)\s*,\s*(\d+)\s*\)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$",
        s,
    )
    if m2:
        field, thresh, v_hi, v_lo = m2.group(1), int(m2.group(2)), int(m2.group(3)), int(m2.group(4))
        return {
            "field": field,
            "brackets": [
                {"end": thresh - 1, "value": v_lo},
                {"start": thresh, "value": v_hi},
            ],
        }
    m3 = re.match(
        r"^if\(\s*gte\(\s*@([a-zA-Z0-9_.]+)\s*,\s*(\d+)\s*\)\s*,\s*(-?\d+)\s*\)$",
        s,
    )
    if m3:
        field, thresh, v_hi = m3.group(1), int(m3.group(2)), int(m3.group(3))
        return {
            "field": field,
            "brackets": [
                {"start": thresh, "value": v_hi},
            ],
        }
    return None


def sanitize_formula(raw: str) -> Optional[Any]:
    """
    Convert a Foundry formula string or number into a clean numeric value,
    formula string, or BracketedValue compatible with `module/rules/formula.ts`.
    """
    if isinstance(raw, dict) and "field" in raw and "brackets" in raw:
        norm_bv = dict(raw)
        if isinstance(norm_bv.get("field"), str):
            norm_bv["field"] = norm_bv["field"].replace(".subskills.", ".subSkills.")
        if find_invalid_roll_data_refs(norm_bv):
            return None
        return norm_bv
    if isinstance(raw, (int, float)):
        if math.isfinite(raw):
            return int(raw) if float(raw).is_integer() else raw
        return None
    s = str(raw).strip().strip("'").strip('"')
    if not s:
        return None
    # Strip inline roll brackets [[...]]
    s = re.sub(r"\[\[([^\]]+)\]\]", r"(\1)", s)
    s = normalize_roll_data_refs(s)
    # Strip leading '+'
    if s.startswith("+"):
        s = s[1:].strip()
    # Direct numeric check
    try:
        num = float(s)
        if math.isfinite(num):
            return int(num) if num.is_integer() else num
    except ValueError:
        pass
    # Convert Foundry ifelse/if level ladders into BracketedValue
    bv = parse_foundry_conditional_formula(s)
    if bv is not None:
        if isinstance(bv.get("field"), str):
            bv["field"] = bv["field"].replace(".subskills.", ".subSkills.")
        if find_invalid_roll_data_refs(bv):
            return None
        return bv
    s = s.replace("Math.floor", "floor").replace("Math.ceil", "ceil").replace("Math.min", "min").replace("Math.max", "max")
    s = re.sub(r"\s+", " ", s).strip()
    # Disallow dice expressions (e.g. "1d8", "min(20, 1d8)") in numeric FlatModifier formulas
    if re.search(r"\b\d+d\d+\b", s, re.IGNORECASE):
        return None
    if is_valid_formula_string(s):
        if find_invalid_roll_data_refs(s):
            return None
        return s
    m_lead = re.match(r"^(-?\d+)\b", s)
    if m_lead and "?" not in s and ":" not in s:
        return int(m_lead.group(1))
    return None


ALLOWED_FORMULA_FUNCS: Set[str] = {"floor", "ceil", "round", "abs", "min", "max", "clamp"}


def is_valid_formula_string(formula: str) -> bool:
    """Mirror `module/rules/formula.ts` tokenizer & parser rules strictly."""
    s = formula.strip()
    if not s:
        return False
    # Disallow characters outside tokenizer alphabet
    if re.search(r"[^0-9a-zA-Z_@.:+\-*/%(),\s]", s):
        return False
    # Disallow dice expressions (not supported by deterministic formula evaluator)
    if re.search(r"\b\d+d\d+\b", s, re.IGNORECASE):
        return False
    # Balanced parens
    depth = 0
    for ch in s:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < 0:
                return False
    if depth != 0:
        return False
    # Check function calls use only allowed functions
    for m in re.finditer(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(", s):
        if m.group(1).lower() not in ALLOWED_FORMULA_FUNCS:
            return False
    # Disallow empty @
    if re.search(r"@(?![a-zA-Z0-9_.:-])", s):
        return False
    return True


def normalize_bonus_type(raw_type: str, raw_target: str = "") -> str:
    tl = raw_type.strip().lower()
    tgt = raw_target.strip().lower()
    if tl in ("enh", "enhancement"):
        if tgt in ("nac", "naturalarmor", "natural_armor"):
            return "naturalArmorEnhancement"
        if tgt in ("aac", "armor"):
            return "armorEnhancement"
        if tgt in ("sac", "shield"):
            return "shieldEnhancement"
        return "enhancement"
    if tl in ("untyped", "base", "misc", "") and tgt == "nac":
        return "naturalArmor"
    if tl in ("untyped", "base", "misc", "") and tgt == "aac":
        return "armor"
    if tl in ("untyped", "base", "misc", "") and tgt == "sac":
        return "shield"
    return BONUS_TYPE_NORMALIZE.get(tl, "untyped")


def normalize_legacy_target(raw_target: str) -> Optional[str]:
    t = raw_target.strip()
    if not t:
        return None
    if t in LEGACY_TARGET_MAP:
        return LEGACY_TARGET_MAP[t]
    tl = t.lower()
    if tl in LEGACY_TARGET_MAP:
        return LEGACY_TARGET_MAP[tl]
    if t.startswith("skill."):
        sk = t[6:]
        parts = sk.split(".")
        base = LEGACY_SKILL_ABBR.get(parts[0].lower(), parts[0])
        if len(parts) > 1:
            return f"skill:{base}.{'.'.join(parts[1:])}"
        return f"skill:{base}"
    if t.startswith("skill:"):
        sk = t[6:].strip()
        if sk:
            return f"skill:{LEGACY_SKILL_ABBR.get(sk.lower(), sk)}"
    if tl in SKILL_NAME_TO_CANON:
        return f"skill:{SKILL_NAME_TO_CANON[tl]}"
    if t.startswith("cl.school.") or t.startswith("dc.school.") or t.startswith("spellbook."):
        return t.replace(".", ":")
    if tl.endswith("mod") and tl[:-3] in ABILITY_SET:
        return tl[:-3]
    return None


def make_flat_modifier(
    selector: Any,
    value: Any,
    bonus_type: str,
    label: str,
    source_tag: str,
    predicate: Optional[List[Any]] = None,
    ruleset_scope: Optional[str] = None,
    ability_source: Optional[str] = None,
    ability_derivation: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    val = sanitize_formula(value)
    if val is None or val == 0:
        return None
    bt = bonus_type if bonus_type in PF1_BONUS_TYPES else normalize_bonus_type(bonus_type)
    # Validate penalty sign rule: penalty cannot have positive numeric value
    if bt == "penalty" and isinstance(val, (int, float)) and val > 0:
        val = -val
    if isinstance(val, (int, float)) and val < 0 and bt != "penalty":
        # Negative numeric modifier -> promote to penalty for RAW clarity & validator parity
        bt = "penalty"
    rule: Dict[str, Any] = {
        "key": "FlatModifier",
        "selector": selector,
        "value": val,
        "bonusType": bt,
        "label": label,
        "sourceTag": source_tag,
    }
    if predicate:
        rule["predicate"] = predicate
    if ruleset_scope and ruleset_scope != "always":
        rule["rulesetScope"] = ruleset_scope
    if ability_source in ABILITY_SET:
        rule["abilitySource"] = ability_source
        if ability_derivation in ("none", "untypedAbilityMod", "typedFromAbility"):
            rule["abilityDerivation"] = ability_derivation
    return rule


# ---------------------------------------------------------------------------
# Stage 3 Validator (Exact Python Mirror of module/rules/elements/*.ts)
# ---------------------------------------------------------------------------


def _is_non_empty_str(v: Any) -> bool:
    return isinstance(v, str) and len(v.strip()) > 0


def _is_finite_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _is_pos_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= 1


def _is_nonneg_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def _validate_predicate_stmt(stmt: Any, path: str, errors: List[str]) -> None:
    if isinstance(stmt, str):
        if not _is_non_empty_str(stmt):
            errors.append(f"{path} empty predicate string")
        return
    if not isinstance(stmt, dict) or len(stmt) != 1:
        errors.append(f"{path} invalid predicate object")
        return
    op, payload = next(iter(stmt.items()))
    if op in ("and", "or", "nor"):
        if not isinstance(payload, list) or len(payload) == 0:
            errors.append(f"{path}.{op} must be non-empty list")
            return
        for i, sub in enumerate(payload):
            _validate_predicate_stmt(sub, f"{path}.{op}[{i}]", errors)
    elif op == "not":
        _validate_predicate_stmt(payload, f"{path}.not", errors)
    elif op == "eq":
        if not (isinstance(payload, list) and len(payload) == 2 and _is_non_empty_str(payload[0]) and (isinstance(payload[1], str) or _is_finite_num(payload[1]))):
            errors.append(f"{path}.eq invalid")
    elif op in ("gt", "gte", "lt", "lte"):
        if not (isinstance(payload, list) and len(payload) == 2 and _is_non_empty_str(payload[0]) and _is_finite_num(payload[1])):
            errors.append(f"{path}.{op} invalid")
    else:
        errors.append(f"{path} unsupported op {op}")


def validate_rule_element_py(rule: Any) -> List[str]:
    """Strict Python mirror of `validateRuleElement()` from `module/rules/index.ts`."""
    errors: List[str] = []
    if not isinstance(rule, dict):
        return ["rule must be dict"]
    key = rule.get("key")
    if key not in PF1_RULE_ELEMENT_KEYS:
        return [f"invalid key {key!r}"]

    if "id" in rule and not _is_non_empty_str(rule["id"]):
        errors.append("id must be non-empty string")
    if "label" in rule and not isinstance(rule["label"], str):
        errors.append("label must be string")
    if "sourceTag" in rule and not _is_non_empty_str(rule["sourceTag"]):
        errors.append("sourceTag must be non-empty string")
    if "priority" in rule and not _is_finite_num(rule["priority"]):
        errors.append("priority must be finite number")
    if "specificityTier" in rule and rule["specificityTier"] not in (0, 1, 2, 3, 4, 5, 6):
        errors.append("specificityTier must be 0..6")
    if "rulesetScope" in rule and rule["rulesetScope"] not in ("always", "paizo_1pp", "eitr_2021"):
        errors.append("rulesetScope invalid")
    if "ignored" in rule and not isinstance(rule["ignored"], bool):
        errors.append("ignored must be bool")
    if "predicate" in rule:
        if not isinstance(rule["predicate"], list):
            errors.append("predicate must be list")
        else:
            for i, p in enumerate(rule["predicate"]):
                _validate_predicate_stmt(p, f"predicate[{i}]", errors)
    if "citation" in rule:
        c = rule["citation"]
        if not isinstance(c, dict) or not _is_non_empty_str(c.get("book")) or c.get("originalBookVerified") is not False:
            errors.append("citation invalid")

    def check_selector(sel: Any) -> None:
        if isinstance(sel, str):
            if not _is_non_empty_str(sel):
                errors.append("selector empty")
        elif isinstance(sel, list) and len(sel) > 0 and all(_is_non_empty_str(x) for x in sel):
            pass
        else:
            errors.append("selector invalid")

    def check_num_or_formula(v: Any, field: str, allow_bracket: bool = True) -> None:
        if _is_finite_num(v) or _is_non_empty_str(v):
            return
        if allow_bracket and isinstance(v, dict) and _is_non_empty_str(v.get("field")) and isinstance(v.get("brackets"), list) and len(v["brackets"]) > 0:
            return
        errors.append(f"{field} invalid numeric/formula")

    if key == "FlatModifier":
        check_selector(rule.get("selector"))
        check_num_or_formula(rule.get("value"), "value")
        bt = rule.get("bonusType")
        if bt not in PF1_BONUS_TYPES:
            errors.append(f"invalid bonusType {bt!r}")
        if bt == "penalty" and _is_finite_num(rule.get("value")) and rule["value"] > 0:
            errors.append("penalty with positive value")
        if rule.get("abilitySource") not in (None, *ABILITY_KEYS):
            errors.append("invalid abilitySource")
    elif key == "StatReplacement":
        tgt = rule.get("target")
        valid_static = {"attack:melee", "attack:ranged", "damage:melee", "damage:ranged", "ac:dex", "cmd:dex", "init", "cmb", "save:fort", "save:ref", "save:will", "hp:con"}
        if not (isinstance(tgt, str) and (tgt in valid_static or (tgt.startswith("skill:") and len(tgt) > 6))):
            errors.append(f"invalid StatReplacement target {tgt!r}")
        if rule.get("replacesAbility") not in ABILITY_SET:
            errors.append("invalid replacesAbility")
        if rule.get("withAbility") not in ABILITY_SET:
            errors.append("invalid withAbility")
        if rule.get("mode") not in ("replace", "replace-if-higher"):
            errors.append("invalid mode")
    elif key == "RollOption":
        if not _is_non_empty_str(rule.get("domain")):
            errors.append("domain invalid")
        if not _is_non_empty_str(rule.get("option")):
            errors.append("option invalid")
        if "placement" in rule and rule["placement"] not in ("combat-dock", "sheet-actions", "roll-dialog", "hidden"):
            errors.append("placement invalid")
        if "actionCost" in rule and rule["actionCost"] not in ("passive", "free", "swift", "move", "standard"):
            errors.append("actionCost invalid")
        if rule.get("resourceCost") is not None:
            rc = rule["resourceCost"]
            if not (isinstance(rc, dict) and _is_non_empty_str(rc.get("poolTag")) and _is_finite_num(rc.get("amount")) and rc["amount"] > 0 and rc.get("per") in ("round", "use", "minute")):
                errors.append("resourceCost invalid")
    elif key == "ChoiceSet":
        if not _is_non_empty_str(rule.get("flag")):
            errors.append("flag invalid")
        if not _is_non_empty_str(rule.get("prompt")):
            errors.append("prompt invalid")
        ch = rule.get("choices")
        if isinstance(ch, list):
            if not ch:
                errors.append("choices empty")
        elif isinstance(ch, dict):
            if ch.get("query") not in ("weapons", "weapon-groups", "skills", "spell-schools", "creature-types", "energy-types", "compendium"):
                errors.append("choices.query invalid")
        else:
            errors.append("choices invalid")
    elif key == "GrantItem":
        if not _is_non_empty_str(rule.get("uuid")):
            errors.append("uuid invalid")
    elif key == "ArchetypeReplace":
        if not _is_non_empty_str(rule.get("baseClassTag")):
            errors.append("baseClassTag invalid")
        if not isinstance(rule.get("replaces"), list):
            errors.append("replaces must be list")
        else:
            for r in rule["replaces"]:
                if not isinstance(r, dict) or not _is_non_empty_str(r.get("featureTag")):
                    errors.append("replaces item invalid")
        if not isinstance(rule.get("alters"), list):
            errors.append("alters must be list")
        else:
            for a in rule["alters"]:
                if not isinstance(a, dict) or not _is_non_empty_str(a.get("featureTag")):
                    errors.append("alters item invalid")
                if "delayToLevel" in a and not _is_pos_int(a["delayToLevel"]):
                    errors.append("delayToLevel invalid")
                for pr in a.get("patchRules") or []:
                    errors.extend(validate_rule_element_py(pr))
        if not isinstance(rule.get("adds"), list):
            errors.append("adds must be list")
        else:
            for ad in rule["adds"]:
                if not (isinstance(ad, dict) and _is_non_empty_str(ad.get("uuid")) and _is_non_empty_str(ad.get("featureTag")) and _is_pos_int(ad.get("level"))):
                    errors.append("adds item invalid")
    elif key == "DamageDice":
        check_selector(rule.get("selector"))
        if not _is_non_empty_str(rule.get("damageType")):
            errors.append("damageType invalid")
        if rule.get("category") not in ("weapon-base", "precision", "elemental", "energy", "bleed", "vital-strike"):
            errors.append("category invalid")
        if rule.get("dieSize") not in (None, "d3", "d4", "d6", "d8", "d10", "d12"):
            errors.append("dieSize invalid")
    elif key == "CriticalSpec":
        check_selector(rule.get("selector"))
        if "threatRangeMultiplier" in rule and rule["threatRangeMultiplier"] != 2:
            errors.append("threatRangeMultiplier must be 2")
    elif key == "ResistanceDR":
        kind = rule.get("kind")
        if kind not in ("dr", "energy-resistance", "hardness", "immunity", "vulnerability"):
            errors.append("ResistanceDR kind invalid")
        if kind in ("dr", "energy-resistance", "hardness"):
            check_num_or_formula(rule.get("value"), "value")
        if kind in ("energy-resistance", "vulnerability"):
            et = rule.get("energyTypes")
            if not (isinstance(et, list) and len(et) > 0 and all(_is_non_empty_str(x) for x in et)):
                errors.append("energyTypes required")
        if kind == "immunity":
            et = rule.get("energyTypes") or []
            ci = rule.get("conditionOrTraitImmunities") or []
            if not et and not ci:
                errors.append("immunity requires energyTypes or conditionOrTraitImmunities")
        if "bypass" in rule:
            bp = rule["bypass"]
            if not (isinstance(bp, dict) and bp.get("logic") in ("none", "or", "and") and isinstance(bp.get("traits"), list)):
                errors.append("bypass invalid")
            elif bp["logic"] != "none" and not bp["traits"]:
                errors.append("bypass.traits required when logic != none")
    elif key == "Aura":
        if not _is_non_empty_str(rule.get("slug")):
            errors.append("slug invalid")
        check_num_or_formula(rule.get("radiusFt"), "radiusFt", allow_bracket=False)
        if rule.get("affects") not in ("self-and-allies", "allies", "enemies", "all"):
            errors.append("affects invalid")
        if not isinstance(rule.get("effects"), list):
            errors.append("effects must be list")
        else:
            for eff in rule["effects"]:
                for irule in eff.get("inlineRules") or []:
                    errors.extend(validate_rule_element_py(irule))
    elif key == "PolymorphForm":
        if rule.get("subschoolTag") not in ("alter-self", "beast-shape", "elemental-body", "form-of-the-dragon", "giant-form", "plant-shape", "undead-anatomy", "vermin-shape", "wild-shape"):
            errors.append("subschoolTag invalid")
        if not _is_non_empty_str(rule.get("formName")):
            errors.append("formName invalid")
        if rule.get("targetSize") not in SIZE_KEYS:
            errors.append("targetSize invalid")
        if not isinstance(rule.get("abilityBonuses"), dict):
            errors.append("abilityBonuses must be dict")
        if rule.get("meldGearPolicy") not in ("meld-all-non-constant", "resize-keep-worn", "keep-all"):
            errors.append("meldGearPolicy invalid")
    elif key == "SpellEffectLink":
        has_uuid = _is_non_empty_str(rule.get("effectUuid"))
        ie = rule.get("inlineEffect")
        has_ie = ie is not None
        if not has_uuid and not has_ie:
            errors.append("SpellEffectLink needs effectUuid or inlineEffect")
        if has_ie:
            if not (isinstance(ie, dict) and _is_non_empty_str(ie.get("name")) and ie.get("subType") in ("spell", "temp", "debuff", "aura", "figment") and isinstance(ie.get("rules"), list)):
                errors.append("inlineEffect invalid")
            else:
                for sub in ie["rules"]:
                    errors.extend(validate_rule_element_py(sub))
        if rule.get("targetScope") not in ("self", "target", "targets-in-template", "allies-in-template", "enemies-in-template", "canvas-marker"):
            errors.append("targetScope invalid")
        if rule.get("applyOn") not in ("cast", "hit", "failed-save", "saved-partial", "manual-badge"):
            errors.append("applyOn invalid")
        dur = rule.get("duration")
        if not (isinstance(dur, dict) and _is_non_empty_str(dur.get("formula")) and dur.get("units") in ("round", "minute", "hour", "day", "concentration", "permanent")):
            errors.append("duration invalid")
        sm = rule.get("shadowMagic")
        if sm is not None:
            if not (isinstance(sm, dict) and sm.get("spellKey") in ("shadow_conjuration", "shadow_evocation", "greater_shadow_conjuration", "greater_shadow_evocation", "shades") and _is_finite_num(sm.get("baseReality")) and 0 < sm["baseReality"] <= 1 and isinstance(sm.get("allowSolidShadows"), bool)):
                errors.append("shadowMagic invalid")
    elif key == "ActionTrigger":
        if rule.get("event") not in ("on-attack-roll", "on-hit", "on-crit", "on-miss", "on-save-roll", "on-save-fail", "on-save-pass", "on-damage-taken", "on-turn-start", "on-turn-end", "on-round-end"):
            errors.append("event invalid")
        if rule.get("actionCost") not in ("none", "free", "immediate", "swift"):
            errors.append("actionCost invalid")
        out = rule.get("outcome")
        if not isinstance(out, dict) or not _is_non_empty_str(out.get("kind")):
            errors.append("outcome invalid")
    elif key == "MetamagicModifier":
        if not _is_non_empty_str(rule.get("metamagicId")):
            errors.append("metamagicId invalid")
        sla = rule.get("slotLevelAdjust")
        if not (isinstance(sla, int) and not isinstance(sla, bool) and -5 <= sla <= 9):
            errors.append("slotLevelAdjust invalid")
        if not isinstance(rule.get("effects"), dict):
            errors.append("effects must be dict")

    return errors


# ---------------------------------------------------------------------------
# Stage 1: Pack Scanning & Stable UUID Reconciliation
# ---------------------------------------------------------------------------


def scan_yaml_pack(pack_dir: Path, namespace: str, pack_id: str) -> List[Dict[str, Any]]:
    """Parse all non-folder YAML docs in a Foundry pack directory deterministically."""
    if not pack_dir.exists():
        return []
    docs: List[Dict[str, Any]] = []
    for p in sorted(pack_dir.rglob("*.yaml")):
        txt = p.read_text(encoding="utf-8", errors="ignore")
        if "_key: '!folders!" in txt:
            continue
        doc_id = extract_top_scalar(txt, "_id")
        name = extract_top_scalar(txt, "name")
        if not doc_id or not name:
            continue
        doc_type = extract_top_scalar(txt, "type")
        sub_type = extract_yaml_scalar(txt, "subType")
        trait_type = extract_yaml_scalar(txt, "traitType")
        summary, desc_plain = extract_description_plain(txt)
        changes = extract_changes_list(txt)
        change_flags = extract_change_flags(txt)
        context_notes = extract_context_notes(txt)
        struct_dr, struct_eres = extract_structured_dr_eres(txt)
        has_actions = "\n  actions:\n" in txt
        has_script_calls = "scriptCalls:" in txt
        has_class_assoc = "classAssociations:" in txt
        is_prose_only = not (changes or context_notes or has_actions or has_script_calls or change_flags or has_class_assoc)
        tags = extract_yaml_list_strings(txt, "  tags")

        # Extract uses.per & maxFormula
        uses_per = ""
        uses_max = 0
        m_up = re.search(r"uses:\n(?:\s+[^\n]+\n){0,5}?\s+per:\s*(\S+)", txt)
        if m_up:
            uses_per = m_up.group(1).strip("'\"")
        m_um = re.search(r"maxFormula:\s*'?(\d+)'?", txt)
        if m_um:
            uses_max = int(m_um.group(1))

        # Extract spell-specific metadata if spell
        school = extract_yaml_scalar(txt, "school")
        subschool = extract_yaml_list_strings(txt, "  subschool")
        if not subschool:
            sub_s = extract_yaml_scalar(txt, "subschool")
            if sub_s:
                subschool = [sub_s]
        descriptors = extract_yaml_list_strings(txt, "  descriptors")
        level_s = extract_yaml_scalar(txt, "level", "0")
        try:
            level = int(level_s)
        except ValueError:
            level = 0

        # Extract spell action duration/range/save/target/area
        dur_units = ""
        dur_val = ""
        m_dur = re.search(r"(?m)^      duration:\n((?:        [^\n]+\n)+)", txt)
        if m_dur:
            db = m_dur.group(1)
            mu = re.search(r"(?m)^        units:\s*([^\n]+)", db)
            mv = re.search(r"(?m)^        value:\s*([^\n]+)", db)
            if mu:
                dur_units = mu.group(1).strip().strip("'\"")
            if mv:
                dur_val = mv.group(1).strip().strip("'\"")
        elif "\n  duration:\n" in txt:
            m_dur2 = re.search(r"(?m)^  duration:\n((?:    [^\n]+\n)+)", txt)
            if m_dur2:
                db = m_dur2.group(1)
                mu = re.search(r"(?m)^    units:\s*([^\n]+)", db)
                mv = re.search(r"(?m)^    value:\s*([^\n]+)", db)
                if mu:
                    dur_units = mu.group(1).strip().strip("'\"")
                if mv:
                    dur_val = mv.group(1).strip().strip("'\"")

        rng_units = ""
        m_rng = re.search(r"(?m)^      range:\n((?:        [^\n]+\n)+)", txt)
        if m_rng:
            mr = re.search(r"(?m)^        units:\s*([^\n]+)", m_rng.group(1))
            if mr:
                rng_units = mr.group(1).strip().strip("'\"")

        save_type = ""
        save_harmless = False
        save_desc = ""
        m_sv = re.search(r"(?m)^      save:\n((?:        [^\n]+\n)+)", txt)
        if m_sv:
            sb = m_sv.group(1)
            mt = re.search(r"(?m)^        type:\s*([^\n]+)", sb)
            mh = re.search(r"(?m)^        harmless:\s*true\b", sb)
            md = re.search(r"(?m)^        description:\s*([^\n]+)", sb)
            if mt:
                save_type = mt.group(1).strip().strip("'\"")
            save_harmless = bool(mh)
            if md:
                save_desc = md.group(1).strip().strip("'\"")

        action_type = ""
        m_at = re.search(r"(?m)^      actionType:\s*([^\n]+)", txt)
        if m_at:
            action_type = m_at.group(1).strip().strip("'\"")

        target_val = ""
        m_tg = re.search(r"(?m)^      target:\n\s+value:\s*([^\n]+)", txt)
        if m_tg:
            target_val = m_tg.group(1).strip().strip("'\"")

        area_val = ""
        m_ar = re.search(r"(?m)^      area:\s*([^\n]+)", txt)
        if m_ar:
            area_val = m_ar.group(1).strip().strip("'\"")
        has_template = "areaTemplate:" in txt

        # Linked spell UUIDs (present inside buffs)
        linked_spell_ids = sorted(
            set(
                re.findall(r"Compendium\.pf1(?:-next)?\.spells\.(?:Item\.)?([A-Za-z0-9]+)", txt)
                + re.findall(r"@Compendium\[pf1\.spells\.([A-Za-z0-9]+)\]", txt)
            )
        )

        # Source book tag if present
        source_id = ""
        m_src = re.search(r"(?m)^    - id:\s*([^\n]+)", txt)
        if m_src:
            source_id = m_src.group(1).strip().strip("'\"")

        uuid = f"Compendium.{namespace}.{pack_id}.Item.{doc_id}"
        docs.append({
            "_id": doc_id,
            "uuid": uuid,
            "namespace": namespace,
            "pack": pack_id,
            "name": name,
            "normName": norm_name(name),
            "slug": slugify(name),
            "type": doc_type,
            "subType": sub_type,
            "traitType": trait_type,
            "tags": tags,
            "summary": summary,
            "desc": desc_plain,
            "changes": changes,
            "changeFlags": change_flags,
            "contextNotes": context_notes,
            "structDr": struct_dr,
            "structEres": struct_eres,
            "hasActions": has_actions,
            "hasScriptCalls": has_script_calls,
            "isProseOnly": is_prose_only,
            "usesPer": uses_per,
            "usesMax": uses_max,
            "school": school.lower(),
            "subschool": [s.lower() for s in subschool],
            "descriptors": [d.lower() for d in descriptors],
            "level": level,
            "durUnits": dur_units,
            "durVal": dur_val,
            "rngUnits": rng_units.lower(),
            "saveType": save_type.lower(),
            "saveHarmless": save_harmless,
            "saveDesc": save_desc.lower(),
            "actionType": action_type.lower(),
            "targetVal": target_val.lower(),
            "areaVal": area_val.lower(),
            "hasTemplate": has_template,
            "linkedSpellIds": linked_spell_ids,
            "sourceId": source_id,
            "relPath": str(p.relative_to(pack_dir)),
        })
    return docs


# ---------------------------------------------------------------------------
# Generalized Prose Rule-Shape Extraction Engine (Shared across Items, Feats,
# Buffs, Spells, Traits, Racial Traits)
# ---------------------------------------------------------------------------

RE_BONUS_PHRASE = re.compile(
    r"(?:(?<!\w)\+|plus\s+|a\s+\+?)(\d+)(?:[-–]\d+)?\s+"
    r"(?:(alchemical|armor|circumstance|competence|deflection|dodge|enhancement|inherent|insight|luck|morale|natural\s+armor|profane|racial|resistance|sacred|shield|size|trait)\s+)?"
    r"(bonus(?:es)?|penalty|penalties)\s+"
    r"(?:on|to|with)\s+([^.;]{3,110})",
    re.I,
)

RE_PENALTY_PHRASE = re.compile(
    r"(?:(?<!\w)-|a\s+-)(\d+)\s+"
    r"(?:(alchemical|circumstance|morale|size|untyped)\s+)?"
    r"penalt(?:y|ies)\s+(?:on|to|with)\s+([^.;]{3,110})",
    re.I,
)

RE_DR_PHRASE = re.compile(
    r"\b(?:DR|damage\s+reduction)\s+(\d+)/([a-zA-Z0-9\s\-—–]{1,42}?)(?=[.,;)\]]|$|\s+(?:against|for|while|when|until|and\s+(?:gains?|has|can|it|this|you|the|a\b)))",
    re.I,
)

RE_ERES_PHRASE_1 = re.compile(
    r"\b(?:energy\s+)?resist(?:ance)?\s+(?:to\s+)?(acid|cold|electricity|fire|sonic)\s+(\d+)\b",
    re.I,
)
RE_ERES_PHRASE_2 = re.compile(
    r"\b(acid|cold|electricity|fire|sonic)\s+resistance\s+(\d+)\b",
    re.I,
)
RE_ERES_PHRASE_3 = re.compile(
    r"\bresistance\s+(\d+)\s+(?:to|against)\s+((?:(?:acid|cold|electricity|fire|sonic)(?:,\s*|\s+and\s+|\s+or\s+)?)+)\b",
    re.I,
)

RE_IMMUNITY_PHRASE = re.compile(
    r"\bimmun(?:e|ity)\s+to\s+([a-zA-Z\s,\-]{3,55}?)(?=[.;)\]]|$|\s+(?:effects?|damage|attacks?|spells?|for|while|when|and\s+(?:gains?|can|does|is|receives?)))",
    re.I,
)

RE_VULN_PHRASE = re.compile(
    r"\bvulnerab(?:le|ility)\s+to\s+(acid|cold|electricity|fire|sonic)\b",
    re.I,
)

RE_HARDNESS_PHRASE = re.compile(
    r"\bhardness\s+(?:of\s+|increases?\s+by\s+)?(\d+)\b",
    re.I,
)

RE_EXTRA_DICE = re.compile(
    r"\b(?:extra|additional|bonus|deals?\s+an?\s+extra)\s+(\d+)d(3|4|6|8|10|12)\s*(?:points?\s+of\s+)?(acid|cold|electricity|fire|sonic|force|negative|positive|precision|bleed|nonlethal|untyped|weapon|sneak\s+attack)?\s*damage\b",
    re.I,
)

RE_STAT_REPLACE = re.compile(
    r"\b(?:add|use)\s+(?:your\s+|its\s+|his\s+|her\s+)?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+modifier\s+"
    r"(?:instead\s+of|in\s+place\s+of)\s+(?:your\s+|its\s+|his\s+|her\s+)?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+"
    r"(?:modifier\s+)?(?:on|to|for)\s+([^.;]{3,80})",
    re.I,
)

RE_CLASS_SKILL = re.compile(
    r"\b("
    + "|".join(sorted((re.escape(k) for k in SKILL_NAME_TO_CANON), key=len, reverse=True))
    + r")\s+(?:is\s+always\s+a\s+class\s+skill|becomes?\s+a\s+class\s+skill)",
    re.I,
)

RE_CRIT_CONFIRM = re.compile(
    r"\+(\d+)\s+(?:(circumstance|competence|insight|luck|morale|profane|racial|sacred|trait|untyped)\s+)?bonus\s+(?:on|to)\s+(?:attack\s+)?rolls?\s+(?:made\s+)?to\s+confirm\s+critical\s+hits?",
    re.I,
)

RE_CRIT_DOUBLE = re.compile(
    r"\b(?:threat\s+range\s+(?:is\s+doubled|doubles)|double\s+(?:the|your)\s+(?:weapon'?s\s+)?(?:critical\s+)?threat\s+range)\b",
    re.I,
)

RE_CRIT_MULT = re.compile(
    r"\bcritical\s+(?:hit\s+)?multiplier\s+(?:is\s+increased|increases?)\s+by\s+(?:1|one)\b",
    re.I,
)

RE_METAMAGIC_SLOT = re.compile(
    r"\buses?\s+up\s+a\s+spell\s+slot\s+(one|two|three|four|five|six|1|2|3|4|5|6)\s+levels?\s+higher\b",
    re.I,
)

RE_CHOICE_WEAPON = re.compile(r"\bchoose\s+one\s+(?:type\s+of\s+)?(?:specific\s+)?weapon\b", re.I)
RE_CHOICE_SKILL = re.compile(r"\bchoose\s+a\s+skill\b|\bchoose\s+one\s+skill\b", re.I)
RE_CHOICE_SCHOOL = re.compile(r"\bchoose\s+a\s+school\s+of\s+magic\b", re.I)
RE_CHOICE_ENERGY = re.compile(r"\bchoose\s+one\s+energy\s+type\b", re.I)
RE_CHOICE_CREATURE = re.compile(r"\bchoose\s+a\s+(?:type\s+of\s+creature|creature\s+type)\b", re.I)

RE_FREE_MANEUVER = re.compile(
    r"\b(?:as\s+a\s+free\s+action\s+to\s+attempt\s+a|free\s+)(trip|bull\s+rush|disarm|sunder|grapple|dirty\s+trick)\s+(?:combat\s+maneuver|attempt|check)\b",
    re.I,
)

RE_SPELL_RESIST = re.compile(r"\b(?:grants?|gains?|bestows?)\s+(?:the\s+(?:wearer|target|creature|subject)\s+)?spell\s+resistance\s+(?:of\s+|equal\s+to\s+)?(\d+)(?:\s*\+\s*(?:your\s+)?caster\s+level)?\b", re.I)

RE_CONCEALMENT = re.compile(r"\b(?:(total)\s+concealment|(50|20)%\s+miss\s+chance|grants?\s+concealment|gains?\s+concealment)\b", re.I)
RE_SHORT_STAT_BONUS = re.compile(
    r"(?<!\w)\+(\d+)\s+(?:to|on)\s+(AC|armor\s+class|attack\s+rolls?|damage\s+rolls?|CMB|CMD|saving\s+throws?|Fortitude\s+saves?|Reflex\s+saves?|Will\s+saves?|initiative)\b",
    re.I,
)
RE_COMBAT_WARD_EFFECT = re.compile(
    r"\b(?:doesn't\s+provoke\s+attacks?\s+of\s+opportunity|without\s+provoking\s+attacks?\s+of\s+opportunity|"
    r"free\s+re-?roll|re-?roll\s+(?:a|any|one)\s+(?:attack|save|saving\s+throw|check|d20)|"
    r"protects?\s+(?:you|yourself|the\s+target|the\s+subject|against)|"
    r"bars?\s+extradimensional|prevents?\s+(?:extradimensional|teleportation|scrying|healing|movement|anyone\s+from\s+(?:viewing|scrying|entering))|"
    r"cannot\s+be\s+(?:detected|scried|flanked|tripped|grappled|pushed|moved|harmed)|"
    r"ignore(?:s)?\s+difficult\s+terrain|attacks?\s+of\s+opportunity\s+per\s+round|"
    r"globe\s+of\s+invulnerability|redirect(?:s|ed)?\s+(?:back|the\s+attack)|"
    r"breathe\s+(?:water|underwater)|walk\s+on\s+(?:water|air|walls)|"
    r"blocks?\s+planar\s+travel|immune\s+to\s+gaze|deflection\s+bonus\s+to\s+(?:their\s+)?ac|"
    r"no\s+attacks?\s+of\s+opportunity)\b",
    re.I,
)
RE_TEMP_HP = re.compile(r"\b(?:gains?|grants?)\s+(?:(\d+)\s+)?temporary\s+hit\s+points\b", re.I)
RE_FAST_HEALING = re.compile(r"\b(fast\s+healing|regeneration)\s+(\d+)\b", re.I)
RE_SPEED_GRANT = re.compile(r"\b(fly|swim|climb|burrow)\s+speed\s+(?:of\s+)?(\d+)\s+(?:feet|ft\.?)\b", re.I)
RE_SENSE_RANGE = re.compile(r"\b(darkvision|blindsense|blindsight|tremorsense)\s+(?:out\s+to\s+|to\s+a\s+range\s+of\s+)?(\d+)\s+(?:feet|ft\.?)\b", re.I)
RE_SENSE_BOOL = re.compile(r"\b(low-light\s+vision|see\s+invisibility|true\s+seeing|see\s+in\s+darkness|scent)\b", re.I)
RE_AURA_EMANATION = re.compile(r"\b(\d+)-(?:foot|ft\.?)-radius\s+(?:emanation|aura)\b", re.I)

WORD_TO_INT: Dict[str, int] = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6,
}

# Condition predicates detected in target phrases
CONDITIONAL_PREDICATE_PATTERNS: Tuple[Tuple[re.Pattern[str], Any], ...] = (
    (re.compile(r"\bagainst\s+fear\b", re.I), "source:fear"),
    (re.compile(r"\bagainst\s+poison\b", re.I), "source:poison"),
    (re.compile(r"\bagainst\s+disease\b", re.I), "source:disease"),
    (re.compile(r"\bagainst\s+mind-affecting\b", re.I), "source:mind-affecting"),
    (re.compile(r"\bagainst\s+charm\b", re.I), "source:charm"),
    (re.compile(r"\bagainst\s+compulsion\b", re.I), "source:compulsion"),
    (re.compile(r"\bagainst\s+illusion\b", re.I), "source:illusion"),
    (re.compile(r"\bagainst\s+spells?\s+and\s+spell-like\b", re.I), {"or": ["source:spell", "source:sla"]}),
    (re.compile(r"\bagainst\s+spells?\b", re.I), "source:spell"),
    (re.compile(r"\bagainst\s+traps?\b", re.I), "source:trap"),
    (re.compile(r"\bagainst\s+attacks?\s+of\s+opportunity\b", re.I), "action:aoo"),
    (re.compile(r"\bagainst\s+undead\b", re.I), "target:type:undead"),
    (re.compile(r"\bagainst\s+(?:an?\s+)?evil(?:-aligned)?\b", re.I), "target:alignment:evil"),
    (re.compile(r"\bagainst\s+(?:an?\s+)?good(?:-aligned)?\b", re.I), "target:alignment:good"),
    (re.compile(r"\bagainst\s+(?:an?\s+)?chaotic(?:-aligned)?\b", re.I), "target:alignment:chaotic"),
    (re.compile(r"\bagainst\s+(?:an?\s+)?lawful(?:-aligned)?\b", re.I), "target:alignment:lawful"),
    (re.compile(r"\bagainst\s+(?:giants?|dragons?|outsiders?|aberrations?|fey|constructs?|vermin|animals?|plants?|oozes?|demons?|devils?)\b", re.I), "target:creature-type-matched"),
    (re.compile(r"\bwhile\s+flanking\b|\bwhen\s+flanking\b", re.I), "attack:flanking"),
    (re.compile(r"\bon\s+a\s+charge\b|\bwhile\s+charging\b|\bwhen\s+charging\b", re.I), "attack:charge"),
    (re.compile(r"\bwhile\s+raging\b|\bduring\s+(?:a\s+)?rage\b", re.I), "self:condition:raging"),
    (re.compile(r"\bwithin\s+30\s+feet\b", re.I), {"lte": ["target:distance-ft", 30]}),
    (re.compile(r"\bwhile\s+mounted\b|\bwhen\s+mounted\b", re.I), "self:condition:mounted"),
    (re.compile(r"\bwhile\s+fighting\s+defensively\b", re.I), "self:mode:fighting-defensively"),
    (re.compile(r"\bagainst\s+ranged\s+attacks?\b", re.I), "attack:ranged"),
    (re.compile(r"\bagainst\s+melee\s+attacks?\b", re.I), "attack:melee"),
    (re.compile(r"\bagainst\s+(?:fire|cold|acid|electricity|sonic)\b", re.I), "source:energy"),
    (re.compile(r"\bto\s+confirm\s+critical\b", re.I), "attack:crit-confirm"),
    (re.compile(r"\bin\s+(?:dim\s+light|darkness|shadows?)\b", re.I), "environment:low-light"),
    (re.compile(r"\bunderwater\b", re.I), "environment:underwater"),
    (re.compile(r"\bagainst\s+(?:trip|grapple|bull\s+rush|disarm|sunder|overrun|reposition|steal|dirty\s+trick)\b", re.I), "action:combat-maneuver"),
)


def parse_selectors_from_phrase(phrase: str) -> List[str]:
    """Map a natural-language PF1e target phrase to canonical Rule Element selectors."""
    p = phrase.lower()
    selectors: List[str] = []

    # Saving throws
    if re.search(r"\ball\s+saving\s+throws?\b|\bsaving\s+throws?\b|\ball\s+saves?\b", p):
        has_specific = False
        if re.search(r"\bfortitude\b", p):
            selectors.append("fort")
            has_specific = True
        if re.search(r"\breflex\b", p):
            selectors.append("ref")
            has_specific = True
        if re.search(r"\bwill\b", p):
            selectors.append("will")
            has_specific = True
        if not has_specific:
            selectors.append("all-saves")
    else:
        if re.search(r"\bfortitude\s+sav", p):
            selectors.append("fort")
        if re.search(r"\breflex\s+sav", p):
            selectors.append("ref")
        if re.search(r"\bwill\s+sav", p):
            selectors.append("will")

    # Armor Class
    if re.search(r"\btouch\s+(?:ac|armor\s+class)\b", p):
        selectors.append("ac-touch")
    elif re.search(r"\b(?:ac|armor\s+class)\b", p):
        selectors.append("ac")

    # Attacks & Damage
    if re.search(r"\bconfirm(?:ing)?\s+critical\b", p):
        selectors.append("crit-confirm")
    elif re.search(r"\bmelee\s+attack\b", p):
        selectors.append("melee-attack")
    elif re.search(r"\branged\s+attack\b", p):
        selectors.append("ranged-attack")
    elif re.search(r"\battack\s+rolls?\b|\battack\s+and\s+(?:weapon\s+)?damage\b|\bto\s+hit\b", p):
        selectors.append("attack")

    if re.search(r"\bmelee\s+(?:weapon\s+)?damage\b", p):
        selectors.append("melee-damage")
    elif re.search(r"\branged\s+(?:weapon\s+)?damage\b", p):
        selectors.append("ranged-damage")
    elif re.search(r"\b(?:weapon\s+)?damage\s+rolls?\b|\battack\s+and\s+(?:weapon\s+)?damage\b", p):
        selectors.append("damage")

    # Combat Maneuvers / Initiative / Caster / Concentration / DC
    if re.search(r"\bcmb\b|\bcombat\s+maneuver\s+(?:checks?|bonus)\b", p):
        selectors.append("cmb")
    if re.search(r"\bcmd\b|\bcombat\s+maneuver\s+defense\b", p):
        selectors.append("cmd")
    if re.search(r"\binitiative\b", p):
        selectors.append("init")
    if re.search(r"\bcaster\s+level\b", p):
        selectors.append("cl")
    if re.search(r"\bconcentration\b", p):
        selectors.append("concentration")
    if re.search(r"\bsave\s+dc\b|\bspell\s+dc\b|\bdifficulty\s+class\b", p):
        selectors.append("spell-dc")
    if re.search(r"\bspell\s+resistance\b", p):
        selectors.append("sr")

    # Ability scores (only when modifying the score/check, not "equal to your Strength")
    if not re.search(r"\bequal\s+to\b|\binstead\s+of\b", p):
        for ab_word, ab_key in (
            ("strength", "str"),
            ("dexterity", "dex"),
            ("constitution", "con"),
            ("intelligence", "int"),
            ("wisdom", "wis"),
            ("charisma", "cha"),
        ):
            if re.search(rf"\b{ab_word}\s+(?:score|check|checks)\b|\b{ab_word}\b(?=\s*(?:,|$|and\s+(?:strength|dexterity|constitution|intelligence|wisdom|charisma)))", p):
                if re.search(rf"\b{ab_word}\s+checks?\b", p):
                    selectors.append(f"ability-check:{ab_key}")
                else:
                    selectors.append(ab_key)

    # Skills
    if re.search(r"\ball\s+skill\s+checks?\b|\bskill\s+checks?\b", p):
        found_specific_skill = False
        for sk_name, sk_canon in SKILL_NAME_TO_CANON.items():
            if re.search(rf"\b{re.escape(sk_name)}\b", p):
                selectors.append(f"skill:{sk_canon}")
                found_specific_skill = True
        if not found_specific_skill:
            selectors.append("all-skills")
    else:
        for sk_name, sk_canon in SKILL_NAME_TO_CANON.items():
            if sk_name == "fly" and "fly speed" in p:
                continue
            if sk_name == "swim" and "swim speed" in p:
                continue
            if sk_name == "climb" and "climb speed" in p:
                continue
            if re.search(rf"\b{re.escape(sk_name)}\b", p):
                selectors.append(f"skill:{sk_canon}")

    # Speed
    if re.search(r"\bbase\s+(?:land\s+)?speed\b|\bland\s+speed\b|\bmovement\s+speed\b", p):
        selectors.append("speed:land")
    elif re.search(r"\bfly\s+speed\b", p):
        selectors.append("speed:fly")
    elif re.search(r"\bswim\s+speed\b", p):
        selectors.append("speed:swim")
    elif re.search(r"\bclimb\s+speed\b", p):
        selectors.append("speed:climb")

    # Deduplicate while preserving order
    seen: Set[str] = set()
    deduped: List[str] = []
    for s in selectors:
        if s not in seen:
            seen.add(s)
            deduped.append(s)
    return deduped


def extract_predicates_from_phrase(phrase: str) -> List[Any]:
    preds: List[Any] = []
    for pat, pred in CONDITIONAL_PREDICATE_PATTERNS:
        if pat.search(phrase):
            if pred not in preds:
                preds.append(pred)
    return preds


def parse_dr_bypass(raw_bypass: str) -> Dict[str, Any]:
    """Parse PF1e DR bypass string preserving exact `and` vs `or` vs `none` logic."""
    b = raw_bypass.strip().lower().rstrip(".,;:")
    if not b or b in ("-", "—", "–", "none", "—."):
        return {"logic": "none", "traits": []}

    TRAIT_CANON: Dict[str, str] = {
        "magic": "magic",
        "cold iron": "coldIron",
        "silver": "alchemicalSilver",
        "alchemical silver": "alchemicalSilver",
        "adamantine": "adamantine",
        "good": "good",
        "evil": "evil",
        "lawful": "lawful",
        "chaotic": "chaotic",
        "bludgeoning": "bludgeoning",
        "piercing": "piercing",
        "slashing": "slashing",
        "epic": "epic",
        "vorpal": "vorpal",
        "mithral": "mithral",
        "wood": "wood",
    }

    logic = "and" if " and " in f" {b} " else "or"
    parts = re.split(r"\s+(?:and|or)\s+|,\s*", b)
    traits: List[str] = []
    for part in parts:
        p = part.strip()
        for k, v in TRAIT_CANON.items():
            if k in p:
                if v not in traits:
                    traits.append(v)
                break
    if not traits:
        return {"logic": "none", "traits": []}
    if len(traits) == 1:
        logic = "or"
    return {"logic": logic, "traits": traits}


def parse_stat_replacement_target(phrase: str) -> Optional[str]:
    p = phrase.lower()
    if re.search(r"\binitiative\b", p):
        return "init"
    if re.search(r"\b(?:ac|armor\s+class)\b", p):
        return "ac:dex"
    if re.search(r"\bcmd\b|\bcombat\s+maneuver\s+defense\b", p):
        return "cmd:dex"
    if re.search(r"\bcmb\b|\bcombat\s+maneuver\b", p):
        return "cmb"
    if re.search(r"\bfortitude\b", p):
        return "save:fort"
    if re.search(r"\breflex\b", p):
        return "save:ref"
    if re.search(r"\bwill\b", p):
        return "save:will"
    if re.search(r"\bmelee\s+attack\b", p):
        return "attack:melee"
    if re.search(r"\branged\s+attack\b", p):
        return "attack:ranged"
    if re.search(r"\bmelee\s+damage\b|\bdamage\s+rolls?\b", p):
        return "damage:melee"
    if re.search(r"\branged\s+damage\b", p):
        return "damage:ranged"
    if re.search(r"\bhit\s+points?\b", p):
        return "hp:con"
    for sk_name, sk_canon in SKILL_NAME_TO_CANON.items():
        if re.search(rf"\b{re.escape(sk_name)}\b", p):
            return f"skill:{sk_canon}"
    return None


def compile_prose_rules(
    name: str,
    source_tag: str,
    desc: str,
    context_notes: Sequence[Dict[str, str]] = (),
    tags: Sequence[str] = (),
    uses_per: str = "",
    uses_max: int = 0,
    is_feat: bool = False,
    is_item: bool = False,
    is_trait: bool = False,
    default_bonus_type: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Generalized rule-shape lowering over PF1e prose + contextNotes.
    Emits validated FlatModifier, ResistanceDR, DamageDice, StatReplacement,
    CriticalSpec, MetamagicModifier, ChoiceSet, ActionTrigger, and RollOption rules.
    """
    rules: List[Dict[str, Any]] = []
    seen_sig: Set[str] = set()

    def add_rule(r: Optional[Dict[str, Any]]) -> None:
        if not r:
            return
        if validate_rule_element_py(r):
            return
        sig = json.dumps(r, sort_keys=True, separators=(",", ":"))
        if sig not in seen_sig:
            seen_sig.add(sig)
            rules.append(r)

    full_text = desc
    if context_notes:
        full_text = full_text + " " + " ".join(cn.get("text", "") for cn in context_notes)

    # 1. FlatModifier from bonus phrases
    for m in RE_BONUS_PHRASE.finditer(full_text):
        amt = int(m.group(1))
        if amt <= 0 or amt > 30:
            continue
        raw_bt = (m.group(2) or "").strip().lower()
        kind_word = (m.group(3) or "bonus").lower()
        tgt_phrase = m.group(4)
        selectors = parse_selectors_from_phrase(tgt_phrase)
        if not selectors:
            continue
        if "penalt" in kind_word:
            bt = "penalty"
            val = -amt
        else:
            if raw_bt == "natural armor":
                bt = "naturalArmor"
            elif raw_bt:
                bt = normalize_bonus_type(raw_bt)
            elif default_bonus_type:
                bt = default_bonus_type
            else:
                bt = "untyped"
            # Upgrade enhancement to natural armor -> naturalArmorEnhancement
            if bt == "enhancement" and "natural armor" in tgt_phrase.lower():
                bt = "naturalArmorEnhancement"
            val = amt
        preds = extract_predicates_from_phrase(tgt_phrase)
        # Reject unmapped situational bonuses (`against ...`, `vs. ...`, `to resist ...`, `when ...`, `while ...`)
        # so items/buffs like Veemod (Brown) never leak permanent unconditional save/AC bonuses.
        if not preds and re.search(r"\b(?:against|vs\.?|versus|to\s+resist|when|while)\b", tgt_phrase, re.I):
            continue
        sel: Any = selectors[0] if len(selectors) == 1 else selectors
        add_rule(make_flat_modifier(sel, val, bt, name, source_tag, predicate=preds or None))
        if len(rules) >= 6:
            break

    # 1b. Shorthand "+N to AC / attack / CMD / saves" (e.g., "As mental barrier I, but +6 to AC.")
    if not rules:
        for m in RE_SHORT_STAT_BONUS.finditer(full_text):
            amt = int(m.group(1))
            if 1 <= amt <= 20:
                sels = parse_selectors_from_phrase(m.group(2))
                if sels:
                    sel_v: Any = sels[0] if len(sels) == 1 else sels
                    bt = default_bonus_type or ("shield" if "mental barrier" in name.lower() else "untyped")
                    add_rule(make_flat_modifier(sel_v, amt, bt, name, source_tag))
                    break

    # 2. FlatModifier from penalty phrases
    for m in RE_PENALTY_PHRASE.finditer(full_text):
        amt = int(m.group(1))
        if amt <= 0 or amt > 20:
            continue
        tgt_phrase = m.group(3)
        selectors = parse_selectors_from_phrase(tgt_phrase)
        if not selectors:
            continue
        preds = extract_predicates_from_phrase(tgt_phrase)
        sel = selectors[0] if len(selectors) == 1 else selectors
        add_rule(make_flat_modifier(sel, -amt, "penalty", name, source_tag, predicate=preds or None))
        if len(rules) >= 8:
            break

    # 3. ResistanceDR: DR, Energy Resistance, Immunity, Vulnerability, Hardness
    for m in RE_DR_PHRASE.finditer(full_text):
        val = int(m.group(1))
        if val <= 0 or val > 50:
            continue
        bp = parse_dr_bypass(m.group(2))
        add_rule({
            "key": "ResistanceDR",
            "kind": "dr",
            "value": val,
            "bypass": bp,
            "label": name,
            "sourceTag": source_tag,
        })
        break

    energy_resists: Dict[str, int] = {}
    for m in RE_ERES_PHRASE_1.finditer(full_text):
        e, v = m.group(1).lower(), int(m.group(2))
        if 1 <= v <= 50:
            energy_resists[e] = max(energy_resists.get(e, 0), v)
    for m in RE_ERES_PHRASE_2.finditer(full_text):
        e, v = m.group(1).lower(), int(m.group(2))
        if 1 <= v <= 50:
            energy_resists[e] = max(energy_resists.get(e, 0), v)
    for m in RE_ERES_PHRASE_3.finditer(full_text):
        v = int(m.group(1))
        if 1 <= v <= 50:
            for e in re.findall(r"acid|cold|electricity|fire|sonic", m.group(2).lower()):
                energy_resists[e] = max(energy_resists.get(e, 0), v)
    for e_type, v in sorted(energy_resists.items()):
        add_rule({
            "key": "ResistanceDR",
            "kind": "energy-resistance",
            "value": v,
            "energyTypes": [e_type],
            "label": name,
            "sourceTag": source_tag,
        })

    # Immunities
    imm_energies: List[str] = []
    imm_conds: List[str] = []
    for m in RE_IMMUNITY_PHRASE.finditer(full_text):
        chunk = m.group(1).lower()
        for e in ("acid", "cold", "electricity", "fire", "sonic"):
            if re.search(rf"\b{e}\b", chunk) and e not in imm_energies:
                imm_energies.append(e)
        for c in (
            "poison", "disease", "fear", "mind-affecting", "critical hits", "precision",
            "bleed", "paralysis", "sleep", "charm", "compulsion", "death", "fatigue",
            "exhaustion", "nausea", "sickened", "petrification", "blindness", "deafness",
            "dazzled", "stunning", "curse", "curses", "ability damage", "ability drain",
            "energy drain",
        ):
            if re.search(rf"\b{re.escape(c)}\b", chunk):
                tag = kebabify(c)
                if tag not in imm_conds:
                    imm_conds.append(tag)
    if imm_energies or imm_conds:
        imm_rule: Dict[str, Any] = {
            "key": "ResistanceDR",
            "kind": "immunity",
            "label": name,
            "sourceTag": source_tag,
        }
        if imm_energies:
            imm_rule["energyTypes"] = sorted(imm_energies)
        if imm_conds:
            imm_rule["conditionOrTraitImmunities"] = sorted(imm_conds)
        add_rule(imm_rule)

    # Vulnerability
    vuln_e = sorted({m.group(1).lower() for m in RE_VULN_PHRASE.finditer(full_text)})
    if vuln_e:
        add_rule({
            "key": "ResistanceDR",
            "kind": "vulnerability",
            "energyTypes": vuln_e,
            "label": name,
            "sourceTag": source_tag,
        })

    # Hardness
    m_hard = RE_HARDNESS_PHRASE.search(full_text)
    if m_hard and not is_trait:
        hv = int(m_hard.group(1))
        if 1 <= hv <= 40:
            add_rule({
                "key": "ResistanceDR",
                "kind": "hardness",
                "value": hv,
                "label": name,
                "sourceTag": source_tag,
            })

    # 4. DamageDice
    for m in RE_EXTRA_DICE.finditer(full_text):
        dn = int(m.group(1))
        ds = f"d{m.group(2)}"
        dt_raw = (m.group(3) or "untyped").strip().lower()
        if dn < 1 or dn > 10:
            continue
        if dt_raw in ("acid", "cold", "electricity", "fire", "sonic"):
            cat = "elemental"
            dt = dt_raw
        elif dt_raw in ("force", "negative", "positive"):
            cat = "energy"
            dt = dt_raw
        elif dt_raw in ("precision", "sneak attack"):
            cat = "precision"
            dt = "precision"
        elif dt_raw == "bleed":
            cat = "bleed"
            dt = "bleed"
        else:
            cat = "precision" if "precision" in full_text.lower() else "elemental"
            dt = dt_raw if dt_raw else "untyped"
        add_rule({
            "key": "DamageDice",
            "selector": "weapon-damage",
            "diceNumber": dn,
            "dieSize": ds,
            "damageType": dt,
            "category": cat,
            "multiplyOnCrit": False,
            "label": name,
            "sourceTag": source_tag,
        })
        break

    # 5. StatReplacement
    for m in RE_STAT_REPLACE.finditer(full_text):
        with_ab = ABILITY_NAME_MAP.get(m.group(1).lower())
        rep_ab = ABILITY_NAME_MAP.get(m.group(2).lower())
        tgt = parse_stat_replacement_target(m.group(3))
        if with_ab and rep_ab and tgt and with_ab != rep_ab:
            add_rule({
                "key": "StatReplacement",
                "target": tgt,
                "replacesAbility": rep_ab,
                "withAbility": with_ab,
                "mode": "replace",
                "label": name,
                "sourceTag": source_tag,
            })
            break

    # 6. CriticalSpec
    m_cc = RE_CRIT_CONFIRM.search(full_text)
    has_cd = bool(RE_CRIT_DOUBLE.search(full_text))
    has_cm = bool(RE_CRIT_MULT.search(full_text))
    if m_cc or has_cd or has_cm:
        cs: Dict[str, Any] = {
            "key": "CriticalSpec",
            "selector": "weapon-attack",
            "label": name,
            "sourceTag": source_tag,
        }
        if has_cd:
            cs["threatExpansionSource"] = "improved-critical" if is_feat else "keen"
            cs["threatRangeMultiplier"] = 2
        if has_cm:
            cs["multiplierDelta"] = 1
        if m_cc:
            cs["confirmBonus"] = int(m_cc.group(1))
        add_rule(cs)

    # 7. MetamagicModifier (feats with metamagic slot adjustment)
    is_metamagic_tag = any("metamagic" in t.lower() for t in tags) or "metamagic" in name.lower()
    m_mm = RE_METAMAGIC_SLOT.search(full_text)
    if is_feat and (m_mm or is_metamagic_tag):
        adj = WORD_TO_INT.get(m_mm.group(1).lower(), 1) if m_mm else 1
        eff: Dict[str, Any] = {}
        dl = full_text.lower()
        if "half again" in dl or "50%" in dl:
            eff["damageDiceMultiplier"] = 1.5
        if "maximized" in dl or "maximum possible" in dl:
            eff["maximizeVariableDice"] = True
        if "lasts twice as long" in dl or "duration is doubled" in dl:
            eff["durationMultiplier"] = 2
        if "roll twice" in dl and "saving throw" in dl:
            eff["saveRerollOnPass"] = True
        if "20% more real" in dl or "reality" in dl:
            eff["realityBonus"] = 0.2
        if "dismiss" in dl and "swift" in dl:
            eff["dismissAsSwift"] = True
        add_rule({
            "key": "MetamagicModifier",
            "metamagicId": kebabify(re.sub(r"\s*spell$", "", name, flags=re.I)),
            "slotLevelAdjust": adj,
            "spontaneousCastingTime": "swift" if "quicken" in name.lower() else "full-round",
            "effects": eff,
            "label": name,
            "sourceTag": source_tag,
        })

    # 8. ChoiceSet
    if RE_CHOICE_WEAPON.search(full_text):
        add_rule({
            "key": "ChoiceSet",
            "flag": "weapon",
            "prompt": f"Choose a weapon for {name}",
            "choices": {"query": "weapons"},
            "adjustName": True,
            "rollOptionPrefix": f"self:choice:{kebabify(name)}",
            "label": name,
            "sourceTag": source_tag,
        })
    elif RE_CHOICE_SKILL.search(full_text):
        add_rule({
            "key": "ChoiceSet",
            "flag": "skill",
            "prompt": f"Choose a skill for {name}",
            "choices": {"query": "skills"},
            "adjustName": True,
            "rollOptionPrefix": f"self:choice:{kebabify(name)}",
            "label": name,
            "sourceTag": source_tag,
        })
    elif RE_CHOICE_SCHOOL.search(full_text):
        add_rule({
            "key": "ChoiceSet",
            "flag": "spellSchool",
            "prompt": f"Choose a school of magic for {name}",
            "choices": {"query": "spell-schools"},
            "adjustName": True,
            "rollOptionPrefix": f"self:choice:{kebabify(name)}",
            "label": name,
            "sourceTag": source_tag,
        })
    elif RE_CHOICE_ENERGY.search(full_text):
        add_rule({
            "key": "ChoiceSet",
            "flag": "energyType",
            "prompt": f"Choose an energy type for {name}",
            "choices": {"query": "energy-types"},
            "adjustName": True,
            "rollOptionPrefix": f"self:choice:{kebabify(name)}",
            "label": name,
            "sourceTag": source_tag,
        })
    elif RE_CHOICE_CREATURE.search(full_text):
        add_rule({
            "key": "ChoiceSet",
            "flag": "creatureType",
            "prompt": f"Choose a creature type for {name}",
            "choices": {"query": "creature-types"},
            "adjustName": True,
            "rollOptionPrefix": f"self:choice:{kebabify(name)}",
            "label": name,
            "sourceTag": source_tag,
        })

    # 9. Class skill grants (common in traits!)
    for m in RE_CLASS_SKILL.finditer(full_text):
        sk_canon = SKILL_NAME_TO_CANON.get(m.group(1).lower())
        if sk_canon:
            add_rule({
                "key": "RollOption",
                "domain": "skill",
                "option": f"self:class-skill:{sk_canon}",
                "toggleable": False,
                "defaultValue": True,
                "placement": "hidden",
                "label": name,
                "sourceTag": source_tag,
            })

    # 10. Spell resistance, Temp HP, Fast Healing, Movement Speeds, Senses, Concealment
    m_sr = RE_SPELL_RESIST.search(full_text)
    if m_sr:
        srv = int(m_sr.group(1))
        if 5 <= srv <= 40:
            add_rule(make_flat_modifier("sr", srv, "untyped", name, source_tag))

    m_fh = RE_FAST_HEALING.search(full_text)
    if m_fh:
        fh_sel = "fast-healing" if "fast" in m_fh.group(1).lower() else "regeneration"
        fh_val = int(m_fh.group(2))
        if 1 <= fh_val <= 30:
            add_rule(make_flat_modifier(fh_sel, fh_val, "untyped", name, source_tag))

    m_thp = RE_TEMP_HP.search(full_text)
    if m_thp and m_thp.group(1):
        tv = int(m_thp.group(1))
        if 1 <= tv <= 150:
            add_rule(make_flat_modifier("hp-temp", tv, "untyped", name, source_tag))

    for m_sp in RE_SPEED_GRANT.finditer(full_text):
        mode = m_sp.group(1).lower()
        ft = int(m_sp.group(2))
        if 5 <= ft <= 180:
            add_rule(make_flat_modifier(f"speed:{mode}", ft, "untyped", name, source_tag))

    for m_sn in RE_SENSE_RANGE.finditer(full_text):
        s_kind = m_sn.group(1).lower()
        ft = int(m_sn.group(2))
        if 5 <= ft <= 240:
            add_rule(make_flat_modifier(f"sense:{s_kind}", ft, "untyped", name, source_tag))

    # Require explicit self-grant verbs and reject negation/counter clauses on boolean senses & concealment
    RE_SELF_GRANT_VERB = re.compile(
        r"\b(?:grants?|gains?|gives?|has|have|possesses?|bestows?|provides?|receives?|confers?|"
        r"treat(?:s|ed)?\s+as\s+having|gains?\s+the\s+benefits?\s+of|you\s+benefit\s+from|"
        r"subject\s+(?:gains?|has|receives?|benefits?\s+from)|"
        r"target\s+(?:gains?|has|receives?|benefits?\s+from)|wearer\s+(?:gains?|has|receives?)|"
        r"you\s+(?:gain|have|receive)|appears?\s+blurred|subject\s+appears?\s+to\s+be|creature\s+benefits?\s+from)\b",
        re.I,
    )
    RE_SENSE_COUNTER_NEG = re.compile(
        r"\b(?:does\s+not\s+counteract|doesn't\s+counteract|cannot\s+counteract|not\s+counteract|"
        r"reveals?|ignores?|negates?|foils?|pierces?|defeats?|overcomes?|penetrates?|"
        r"without\s+leaving|cannot\s+be\s+tracked|tracked\s+by\s+scent|detect(?:ed|ing|s)?\s+(?:you|them|the\s+subject|creatures?)?\s*by\s+scent|"
        r"by\s+scent|through\s+scent|using\s+scent|cannot\s+sense|cannot\s+detect|cannot\s+smell|"
        r"against\s+creatures?\s+with|defeated\s+by|bypassed\s+by|countered\s+by|nullified\s+by)\b",
        re.I,
    )
    RE_CONCEAL_COUNTER_NEG = re.compile(
        r"\b(?:ignores?|negates?|foils?|pierces?|defeats?|overcomes?|penetrates?|reveals?|"
        r"reduces?\s+(?:the\s+)?(?:concealment|miss\s+chance)|reroll\s+.*miss\s+chance|"
        r"does\s+not\s+grant|doesn't\s+grant|no\s+longer\s+(?:has|grants?)|still\s+has\s+total\s+concealment|"
        r"against\s+(?:a\s+target\s+with\s+)?(?:total\s+)?concealment|blindsense\s+does\s+not|"
        r"against\s+a\s+creature\s+with\s+blindsense|any\s+opponent\b|opponents?\s+(?:that|who)\s+cannot|"
        r"cannot\s+pinpoint|suffer\s+a\s+50%\s+miss\s+chance|still\s+suffer|miss\s+chance\s+due\s+to\s+concealment|"
        r"negating\s+concealment|denies?\s+concealment|ignores?\s+the\s+miss\s+chance)\b",
        re.I,
    )
    for sent in re.split(r"(?<=[.!?])\s+", full_text):
        s_clean = sent.strip()
        if not s_clean:
            continue
        m_sb = RE_SENSE_BOOL.search(s_clean)
        if m_sb and RE_SELF_GRANT_VERB.search(s_clean) and not RE_SENSE_COUNTER_NEG.search(s_clean):
            # Ensure the matched sense itself is not the grammatical subject of a negation/counter sentence
            s_tag = kebabify(m_sb.group(1))
            add_rule({
                "key": "RollOption",
                "domain": "all",
                "option": f"self:sense:{s_tag}",
                "toggleable": False,
                "defaultValue": True,
                "placement": "hidden",
                "label": name,
                "sourceTag": source_tag,
            })
            break

    for sent in re.split(r"(?<=[.!?])\s+", full_text):
        s_clean = sent.strip()
        if not s_clean:
            continue
        m_conc = RE_CONCEALMENT.search(s_clean)
        if m_conc and RE_SELF_GRANT_VERB.search(s_clean) and not RE_CONCEAL_COUNTER_NEG.search(s_clean):
            pct = "50" if (m_conc.group(1) or m_conc.group(2) == "50") else "20"
            add_rule({
                "key": "RollOption",
                "domain": "ac",
                "option": f"self:concealment:{pct}",
                "toggleable": False,
                "defaultValue": True,
                "placement": "hidden",
                "label": name,
                "sourceTag": source_tag,
            })
            break

    if not is_feat and not is_item and not is_trait and RE_COMBAT_WARD_EFFECT.search(full_text):
        add_rule({
            "key": "RollOption",
            "domain": "all",
            "option": f"self:ward:{kebabify(name)}",
            "toggleable": False,
            "defaultValue": True,
            "placement": "hidden",
            "label": name,
            "sourceTag": source_tag,
        })

    # 11. ActionTrigger (free maneuvers on hit)
    m_fm = RE_FREE_MANEUVER.search(full_text)
    if m_fm:
        mv_raw = m_fm.group(1).lower().replace(" ", "-")
        mv = "grab" if mv_raw == "grapple" else mv_raw
        if mv in ("grab", "trip", "bull-rush", "disarm", "sunder", "dirty-trick"):
            add_rule({
                "key": "ActionTrigger",
                "event": "on-hit",
                "actionCost": "free",
                "outcome": {"kind": "free-maneuver", "maneuver": mv},
                "label": name,
                "sourceTag": source_tag,
            })

    # 12. RollOption for genuine toggleable combat stances / activated daily items / feats
    # Only emit when genuinely activated or toggleable (command word, N/day, action cost, style stance)
    dl = full_text.lower()
    action_cost: Optional[str] = None
    if re.search(r"\bas\s+a\s+swift\s+action\b", dl):
        action_cost = "swift"
    elif re.search(r"\bas\s+a\s+free\s+action\b", dl):
        action_cost = "free"
    elif re.search(r"\bas\s+a\s+move\s+action\b", dl):
        action_cost = "move"
    elif re.search(r"\bas\s+a\s+standard\s+action\b|\bon\s+command\b|\bcommand\s+word\b", dl):
        action_cost = "standard"

    is_style_or_stance = any("style" in t.lower() for t in tags) or "style" in name.lower().split()
    has_daily_uses = bool(
        uses_per in ("day", "charges")
        or re.search(r"\b(?:once|twice|\d+\s+times)\s+per\s+day\b", dl)
    )
    has_opt_toggle = bool(
        re.search(r"\byou\s+can\s+(?:choose\s+to|forgo|take\s+a\s+-\d+|activate|spend|expend)\b", dl)
        or re.search(r"\bwhile\s+using\s+this\s+(?:style|feat|stance)\b", dl)
    )

    if action_cost or is_style_or_stance or has_daily_uses or (is_feat and has_opt_toggle):
        # Determine domain
        if any(k in dl for k in ("attack", "damage", "weapon", "flank", "charge", "combat maneuver", "grapple", "trip", "bull rush")):
            domain = "attack"
        elif any(k in dl for k in ("armor class", " ac ", "dodge", "shield")):
            domain = "ac"
        elif any(k in dl for k in ("saving throw", "fortitude", "reflex", "will save")):
            domain = "saving-throw"
        elif any(k in dl for k in ("spell", "caster level", "concentration")):
            domain = "spell"
        else:
            domain = "all"

        prefix = "self:mode" if (is_feat or is_style_or_stance) else "self:item-active"
        ro: Dict[str, Any] = {
            "key": "RollOption",
            "domain": domain,
            "option": f"{prefix}:{kebabify(name)}",
            "toggleable": True,
            "defaultValue": False,
            "placement": "combat-dock" if (is_feat or is_style_or_stance or domain in ("attack", "ac")) else "sheet-actions",
            "actionCost": action_cost or ("swift" if is_style_or_stance else "free"),
            "label": name,
            "sourceTag": source_tag,
        }
        if has_daily_uses:
            ro["resourceCost"] = {
                "poolTag": f"uses:{kebabify(name)}",
                "amount": 1,
                "per": "use",
            }
        add_rule(ro)

    return rules


# ---------------------------------------------------------------------------
# Curated Tier-B Parametric Templates (Iconic Combat Feats, Stances, Spells)
# ---------------------------------------------------------------------------


def build_curated_feat_templates() -> Dict[str, List[Dict[str, Any]]]:
    """Parametric RAW Rule Elements for iconic PF1e feats and stances."""
    return {
        "power attack": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:power-attack",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "mutuallyExclusiveWith": ["self:mode:piranha-strike"],
                "rulesetScope": "paizo_1pp",
                "label": "Power Attack",
                "sourceTag": "feat:power_attack",
            },
            {
                "key": "FlatModifier",
                "selector": ["melee-attack", "cmb"],
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "predicate": ["self:mode:power-attack"],
                "rulesetScope": "paizo_1pp",
                "label": "Power Attack",
                "sourceTag": "feat:power_attack",
            },
            {
                "key": "FlatModifier",
                "selector": "melee-damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 2",
                "bonusType": "untyped",
                "predicate": ["self:mode:power-attack", {"not": "item:held:2h"}],
                "rulesetScope": "paizo_1pp",
                "label": "Power Attack",
                "sourceTag": "feat:power_attack",
            },
            {
                "key": "FlatModifier",
                "selector": "melee-damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 3",
                "bonusType": "untyped",
                "predicate": ["self:mode:power-attack", "item:held:2h"],
                "rulesetScope": "paizo_1pp",
                "label": "Power Attack (2H)",
                "sourceTag": "feat:power_attack",
            },
        ],
        "deadly aim": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:deadly-aim",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "rulesetScope": "paizo_1pp",
                "label": "Deadly Aim",
                "sourceTag": "feat:deadly_aim",
            },
            {
                "key": "FlatModifier",
                "selector": "ranged-attack",
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "predicate": ["self:mode:deadly-aim"],
                "rulesetScope": "paizo_1pp",
                "label": "Deadly Aim",
                "sourceTag": "feat:deadly_aim",
            },
            {
                "key": "FlatModifier",
                "selector": "ranged-damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 2",
                "bonusType": "untyped",
                "predicate": ["self:mode:deadly-aim"],
                "rulesetScope": "paizo_1pp",
                "label": "Deadly Aim",
                "sourceTag": "feat:deadly_aim",
            },
        ],
        "piranha strike": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:piranha-strike",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "mutuallyExclusiveWith": ["self:mode:power-attack"],
                "label": "Piranha Strike",
                "sourceTag": "feat:piranha_strike",
            },
            {
                "key": "FlatModifier",
                "selector": "melee-attack",
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "predicate": ["self:mode:piranha-strike", "item:light"],
                "label": "Piranha Strike",
                "sourceTag": "feat:piranha_strike",
            },
            {
                "key": "FlatModifier",
                "selector": "melee-damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 2",
                "bonusType": "untyped",
                "predicate": ["self:mode:piranha-strike", "item:light"],
                "label": "Piranha Strike",
                "sourceTag": "feat:piranha_strike",
            },
        ],
        "combat expertise": [
            {
                "key": "RollOption",
                "domain": "ac",
                "option": "self:mode:combat-expertise",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "rulesetScope": "paizo_1pp",
                "label": "Combat Expertise",
                "sourceTag": "feat:combat_expertise",
            },
            {
                "key": "FlatModifier",
                "selector": ["melee-attack", "cmb"],
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "predicate": ["self:mode:combat-expertise"],
                "rulesetScope": "paizo_1pp",
                "label": "Combat Expertise",
                "sourceTag": "feat:combat_expertise",
            },
            {
                "key": "FlatModifier",
                "selector": "ac",
                "value": "1 + floor(@attributes.bab.total / 4)",
                "bonusType": "dodge",
                "predicate": ["self:mode:combat-expertise"],
                "rulesetScope": "paizo_1pp",
                "label": "Combat Expertise",
                "sourceTag": "feat:combat_expertise",
            },
        ],
        "weapon finesse": [
            {
                "key": "StatReplacement",
                "target": "attack:melee",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace-if-higher",
                "predicate": ["item:finesse"],
                "label": "Weapon Finesse",
                "sourceTag": "feat:weapon_finesse",
            },
        ],
        "agile maneuvers": [
            {
                "key": "StatReplacement",
                "target": "cmb",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace",
                "label": "Agile Maneuvers",
                "sourceTag": "feat:agile_maneuvers",
            },
        ],
        "fencing grace": [
            {
                "key": "StatReplacement",
                "target": "damage:melee",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace",
                "predicate": ["item:base-type:rapier", "item:held:1h"],
                "label": "Fencing Grace",
                "sourceTag": "feat:fencing_grace",
            },
        ],
        "slashing grace": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a light or one-handed slashing weapon for Slashing Grace",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:slashing-grace",
                "label": "Slashing Grace",
                "sourceTag": "feat:slashing_grace",
            },
            {
                "key": "StatReplacement",
                "target": "damage:melee",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace",
                "predicate": ["item:held:1h"],
                "label": "Slashing Grace",
                "sourceTag": "feat:slashing_grace",
            },
        ],
        "noble scion": [
            {
                "key": "StatReplacement",
                "target": "init",
                "replacesAbility": "dex",
                "withAbility": "cha",
                "mode": "replace",
                "predicate": ["self:choice:noble-scion:war"],
                "label": "Noble Scion of War",
                "sourceTag": "feat:noble_scion",
            },
        ],
        "point blank shot": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:point-blank-shot",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "passive",
                "label": "Point-Blank Shot (<=30 ft)",
                "sourceTag": "feat:point_blank_shot",
            },
            {
                "key": "FlatModifier",
                "selector": ["ranged-attack", "ranged-damage"],
                "value": 1,
                "bonusType": "untyped",
                "predicate": [{"or": ["self:mode:point-blank-shot", {"lte": ["target:distance-ft", 30]}]}],
                "label": "Point-Blank Shot",
                "sourceTag": "feat:point_blank_shot",
            },
        ],
        "rapid shot": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:rapid-shot",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "label": "Rapid Shot",
                "sourceTag": "feat:rapid_shot",
            },
            {
                "key": "FlatModifier",
                "selector": "ranged-attack",
                "value": -2,
                "bonusType": "penalty",
                "predicate": ["self:mode:rapid-shot", "action:full-attack"],
                "label": "Rapid Shot",
                "sourceTag": "feat:rapid_shot",
            },
        ],
        "manyshot": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:manyshot",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "label": "Manyshot",
                "sourceTag": "feat:manyshot",
            },
        ],
        "dodge": [
            {
                "key": "FlatModifier",
                "selector": "ac",
                "value": 1,
                "bonusType": "dodge",
                "label": "Dodge",
                "sourceTag": "feat:dodge",
            },
            {
                "key": "FlatModifier",
                "selector": "ac",
                "value": 4,
                "bonusType": "dodge",
                "predicate": ["action:aoo-movement"],
                "rulesetScope": "eitr_2021",
                "label": "Dodge (EitR Mobility)",
                "sourceTag": "feat:dodge_eitr_mobility",
            },
        ],
        "mobility": [
            {
                "key": "FlatModifier",
                "selector": "ac",
                "value": 4,
                "bonusType": "dodge",
                "predicate": ["action:aoo-movement"],
                "rulesetScope": "paizo_1pp",
                "label": "Mobility",
                "sourceTag": "feat:mobility",
            },
        ],
        "weapon focus": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a weapon for Weapon Focus",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:weapon-focus",
                "eitrGroupUpgrade": True,
                "label": "Weapon Focus",
                "sourceTag": "feat:weapon_focus",
            },
            {
                "key": "FlatModifier",
                "selector": "weapon-attack",
                "value": 1,
                "bonusType": "untyped",
                "predicate": ["item:matches:weapon-focus"],
                "label": "Weapon Focus",
                "sourceTag": "feat:weapon_focus",
            },
        ],
        "greater weapon focus": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a weapon for Greater Weapon Focus",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:greater-weapon-focus",
                "eitrGroupUpgrade": True,
                "label": "Greater Weapon Focus",
                "sourceTag": "feat:greater_weapon_focus",
            },
            {
                "key": "FlatModifier",
                "selector": "weapon-attack",
                "value": 1,
                "bonusType": "untyped",
                "predicate": ["item:matches:greater-weapon-focus"],
                "label": "Greater Weapon Focus",
                "sourceTag": "feat:greater_weapon_focus",
            },
        ],
        "weapon specialization": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a weapon for Weapon Specialization",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:weapon-specialization",
                "eitrGroupUpgrade": True,
                "label": "Weapon Specialization",
                "sourceTag": "feat:weapon_specialization",
            },
            {
                "key": "FlatModifier",
                "selector": "weapon-damage",
                "value": 2,
                "bonusType": "untyped",
                "predicate": ["item:matches:weapon-specialization"],
                "label": "Weapon Specialization",
                "sourceTag": "feat:weapon_specialization",
            },
        ],
        "greater weapon specialization": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a weapon for Greater Weapon Specialization",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:greater-weapon-specialization",
                "eitrGroupUpgrade": True,
                "label": "Greater Weapon Specialization",
                "sourceTag": "feat:greater_weapon_specialization",
            },
            {
                "key": "FlatModifier",
                "selector": "weapon-damage",
                "value": 2,
                "bonusType": "untyped",
                "predicate": ["item:matches:greater-weapon-specialization"],
                "label": "Greater Weapon Specialization",
                "sourceTag": "feat:greater_weapon_specialization",
            },
        ],
        "improved critical": [
            {
                "key": "ChoiceSet",
                "flag": "weapon",
                "prompt": "Choose a weapon for Improved Critical",
                "choices": {"query": "weapons"},
                "adjustName": True,
                "rollOptionPrefix": "self:improved-critical",
                "eitrGroupUpgrade": True,
                "label": "Improved Critical",
                "sourceTag": "feat:improved_critical",
            },
            {
                "key": "CriticalSpec",
                "selector": "weapon-attack",
                "threatExpansionSource": "improved-critical",
                "threatRangeMultiplier": 2,
                "predicate": ["item:matches:improved-critical"],
                "label": "Improved Critical",
                "sourceTag": "feat:improved_critical",
            },
        ],
        "improved initiative": [
            {
                "key": "FlatModifier",
                "selector": "init",
                "value": 4,
                "bonusType": "untyped",
                "label": "Improved Initiative",
                "sourceTag": "feat:improved_initiative",
            },
        ],
        "iron will": [
            {
                "key": "FlatModifier",
                "selector": "will",
                "value": 2,
                "bonusType": "untyped",
                "label": "Iron Will",
                "sourceTag": "feat:iron_will",
            },
        ],
        "lightning reflexes": [
            {
                "key": "FlatModifier",
                "selector": "ref",
                "value": 2,
                "bonusType": "untyped",
                "label": "Lightning Reflexes",
                "sourceTag": "feat:lightning_reflexes",
            },
        ],
        "great fortitude": [
            {
                "key": "FlatModifier",
                "selector": "fort",
                "value": 2,
                "bonusType": "untyped",
                "label": "Great Fortitude",
                "sourceTag": "feat:great_fortitude",
            },
        ],
        "toughness": [
            {
                "key": "FlatModifier",
                "selector": "hp-max",
                "value": "max(3, @details.level.value)",
                "bonusType": "untyped",
                "label": "Toughness",
                "sourceTag": "feat:toughness",
            },
        ],
        "vital strike": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:vital-strike",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "standard",
                "label": "Vital Strike",
                "sourceTag": "feat:vital_strike",
            },
            {
                "key": "DamageDice",
                "selector": "weapon-damage",
                "diceNumber": 1,
                "dieSize": None,
                "damageType": "weapon",
                "category": "vital-strike",
                "multiplyOnCrit": False,
                "predicate": ["self:mode:vital-strike", "action:standard-attack"],
                "label": "Vital Strike",
                "sourceTag": "feat:vital_strike",
            },
        ],
        "empower spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "empower",
                "slotLevelAdjust": 2,
                "spontaneousCastingTime": "full-round",
                "effects": {"damageDiceMultiplier": 1.5},
                "label": "Empower Spell",
                "sourceTag": "feat:empower_spell",
            },
        ],
        "maximize spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "maximize",
                "slotLevelAdjust": 3,
                "spontaneousCastingTime": "full-round",
                "effects": {"maximizeVariableDice": True},
                "label": "Maximize Spell",
                "sourceTag": "feat:maximize_spell",
            },
        ],
        "quicken spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "quicken",
                "slotLevelAdjust": 4,
                "spontaneousCastingTime": "swift",
                "effects": {},
                "label": "Quicken Spell",
                "sourceTag": "feat:quicken_spell",
            },
        ],
        "extend spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "extend",
                "slotLevelAdjust": 1,
                "spontaneousCastingTime": "full-round",
                "effects": {"durationMultiplier": 2},
                "label": "Extend Spell",
                "sourceTag": "feat:extend_spell",
            },
        ],
        "persistent spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "persist",
                "slotLevelAdjust": 2,
                "spontaneousCastingTime": "full-round",
                "effects": {"saveRerollOnPass": True},
                "label": "Persistent Spell",
                "sourceTag": "feat:persistent_spell",
            },
        ],
        "solid shadows": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "solid-shadows",
                "slotLevelAdjust": 1,
                "spontaneousCastingTime": "full-round",
                "effects": {"realityBonus": 0.2},
                "label": "Solid Shadows",
                "sourceTag": "feat:solid_shadows",
            },
        ],
        "fleeting spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "fleeting",
                "slotLevelAdjust": 0,
                "spontaneousCastingTime": "unchanged",
                "effects": {"durationMultiplier": 0.5, "dismissAsSwift": True},
                "label": "Fleeting Spell",
                "sourceTag": "feat:fleeting_spell",
            },
        ],
        "dazing spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "dazing",
                "slotLevelAdjust": 3,
                "spontaneousCastingTime": "full-round",
                "effects": {"addConditionOnFail": {"conditionId": "dazed", "durationFormula": "@spell.level"}},
                "label": "Dazing Spell",
                "sourceTag": "feat:dazing_spell",
            },
        ],
        "rime spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "rime",
                "slotLevelAdjust": 1,
                "spontaneousCastingTime": "full-round",
                "effects": {"addConditionOnFail": {"conditionId": "entangled", "durationFormula": "@spell.level"}},
                "label": "Rime Spell",
                "sourceTag": "feat:rime_spell",
            },
        ],
        "conceal spell": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "conceal",
                "slotLevelAdjust": 0,
                "spontaneousCastingTime": "unchanged",
                "effects": {
                    "concealOpposedCheck": {
                        "casterSkills": ["bluff", "sleightOfHand"],
                        "observerSkills": ["perception", "senseMotive", "spellcraft"],
                    }
                },
                "label": "Conceal Spell",
                "sourceTag": "feat:conceal_spell",
            },
        ],
    }


# ---------------------------------------------------------------------------
# Stage 2A: Compile Feat Prerequisite DAG (`compiled_feats_prereqs.json`)
# ---------------------------------------------------------------------------


def parse_prereq_skills(raw: str) -> List[List[Tuple[str, int]]]:
    if not raw or not raw.strip():
        return []
    groups: List[List[Tuple[str, int]]] = []
    for clause in re.split(r"[,;]", raw):
        clause = clause.strip()
        if not clause:
            continue
        or_opts: List[Tuple[str, int]] = []
        for alt in clause.split("|"):
            part = re.sub(r"^@\s*", "", alt.strip()).strip()
            m = re.match(
                r"^(?:and\s+|or\s+)?([A-Za-z][A-Za-z\s\(\)\-']+?)\s+(?:rank\s*)?(\d+)(?:\s*ranks?)?\.?$",
                part,
                re.I,
            )
            if m:
                sk = m.group(1).strip()
                if sk:
                    or_opts.append((sk, int(m.group(2))))
        if or_opts:
            groups.append(or_opts)
    return groups


def _parse_single_alignment_term_py(term: str, in_or_list: bool = False) -> Optional[Set[str]]:
    t = re.sub(r"\b(?:alignment|only|must|be|have|an|a|the)\b", " ", term.strip().lower())
    t = re.sub(r"\s+", " ", t).strip(" .,;:")
    if not t:
        return None
    if t in ("any", "none", "no restriction"):
        return set(ALIGN_ALL)
    if in_or_list and t == "neutral":
        return {"N"}
    matched_sets: List[Set[str]] = []
    masked = t
    for tok, aset in ALIGN_TOKENS:
        pat = rf"(?<![a-z0-9_]){re.escape(tok)}(?![a-z0-9_])"
        if re.search(pat, masked):
            matched_sets.append(set(aset))
            masked = re.sub(pat, " ", masked)
    if not matched_sets:
        return None
    acc = set(ALIGN_ALL)
    for ms in matched_sets:
        acc &= ms
    return acc


def parse_alignment_clause_allowed(clause: str) -> Optional[Set[str]]:
    c = clause.strip().lower()
    if "alignment" not in c:
        return None
    c = c.split("alignment", 1)[0].strip()
    c_norm = re.sub(r"\s+", " ", c).strip(" .,;:")
    if not c_norm or c_norm in ("any", "none", "no restriction"):
        return set(ALIGN_ALL)

    has_or = bool(re.search(r"\bor\b", c_norm))
    if has_or:
        raw_or_parts = [p.strip(" ,;") for p in re.split(r"(?:,\s*|\s+)or\s+", c_norm) if p.strip(" ,;")]
        or_branches: List[str] = []
        for part in raw_or_parts:
            if "," in part and not re.search(r"\bnon-?", part):
                or_branches.extend([sub.strip() for sub in part.split(",") if sub.strip()])
            else:
                or_branches.append(part)
    else:
        or_branches = [c_norm]

    union_allowed: Set[str] = set()
    any_parsed = False
    for branch in or_branches:
        conj_parts = [p.strip() for p in re.split(r"\s*,\s*|\s+and\s+", branch) if p.strip()]
        if not conj_parts:
            continue
        branch_set: Optional[Set[str]] = None
        branch_ok = True
        for cp in conj_parts:
            parsed = _parse_single_alignment_term_py(cp, in_or_list=(has_or and len(or_branches) > 1))
            if parsed is None:
                branch_ok = False
                break
            branch_set = parsed if branch_set is None else (branch_set & parsed)
        if branch_ok and branch_set is not None:
            any_parsed = True
            union_allowed |= branch_set
    return union_allowed if any_parsed else None


def normalize_feat_types(raw_type: str) -> List[str]:
    if not raw_type:
        return ["general"]
    parts = [p.strip().lower() for p in raw_type.split(",") if p.strip()]
    out: List[str] = []
    for p in parts:
        p_clean = re.sub(r"\s+feat$", "", p).strip()
        if p_clean in CANONICAL_FEAT_TYPES:
            if p_clean not in out:
                out.append(p_clean)
        else:
            # Handle noisy entries like "combat you hold strong against aberrations."
            matched = False
            for ct in sorted(CANONICAL_FEAT_TYPES, key=len, reverse=True):
                if p_clean.startswith(ct + " ") or p_clean == ct:
                    if ct not in out:
                        out.append(ct)
                    matched = True
                    break
            if not matched and not out:
                out.append("general")
    return out or ["general"]


def _normalize_single_proficiency_token(raw: str) -> Optional[str]:
    """Map a single normalized proficiency noun phrase to canonical `<domain>:<slug>`."""
    t = raw.strip().lower()
    t = re.sub(r"^(?:and|or)\s+", "", t).strip()
    t = re.sub(r"^(?:the|a|an|your|at least one|one|all)\s+", "", t).strip()
    t = re.sub(r"\s+(?:feat|class feature)$", "", t).strip()
    t = re.sub(r"[.;:]+$", "", t).strip()
    if not t:
        return None
    # Strip trailing trailing sourcebook tags like `uc`, `apg`, `acg` stuck to parens
    t = re.sub(r"\s*(?:\b(?:uc|apg|um|acg|crb|arg)\b)$", "", t).strip()

    # Exact canonical armor/shield/weapon category mappings
    if re.fullmatch(r"(?:selected|chosen)\s+armor", t):
        return "armor:selected"
    if re.fullmatch(r"light\s+armor", t):
        return "armor:light"
    if re.fullmatch(r"medium\s+armor", t):
        return "armor:medium"
    if re.fullmatch(r"heavy\s+armor", t):
        return "armor:heavy"
    if t == "armor":
        return "armor:light"

    if re.fullmatch(r"(?:selected|chosen)\s+shield", t):
        return "shield:selected"
    if re.fullmatch(r"tower\s+shields?", t):
        return "shield:tower"
    if re.fullmatch(r"bucklers?", t):
        return "shield:buckler"
    if re.fullmatch(r"light\s+shields?", t):
        return "shield:light"
    if re.fullmatch(r"heavy\s+shields?", t):
        return "shield:heavy"
    if re.fullmatch(r"shields?", t):
        return "shield:standard"

    if re.fullmatch(r"(?:selected|chosen)\s+weapon|weapon", t):
        return "weapon:selected"
    if re.fullmatch(r"martial\s+weapons?", t):
        return "weapon:martial"
    if re.fullmatch(r"simple\s+weapons?", t):
        return "weapon:simple"
    if "deity's favored weapon" in t or "deity favored weapon" in t:
        return "weapon:deity_favored"
    if t in ("firearm", "firearms"):
        return "weapon:firearm"
    if t in ("siege engine", "siege engines"):
        return "weapon:siege_engine"
    if t == "firearm siege engine":
        return "weapon:firearm_siege_engine"
    if t in ("crossbow type chosen", "crossbow"):
        return "weapon:crossbow"
    if t == "at least one firearm":
        return "weapon:firearm"

    # Guard against accidental non-proficiency trailing text
    if len(t) > 40 or any(kw in t for kw in ("ranks", "level", "bonus", "worshiper", "alignment", "size ")):
        return None

    slug = slugify(t)
    return f"weapon:{slug}" if slug else None


def _parse_proficiency_phrase_group(phrase: str) -> List[Dict[str, Any]]:
    """
    Parse a phrase after `proficiency with` / `proficient with` / `proficient in`
    into canonical `proficiency` (or `any-of` of `proficiency`) PrerequisiteClause nodes.
    """
    p = re.sub(r"\s+", " ", phrase.strip().lower()).rstrip(".;:")
    if not p:
        return []

    # EitR 2021 weapon-group proficiency phrase: e.g.
    # "at least one weapon from selected group (crossbows or thrown)"
    m_sel_grp = re.fullmatch(
        r"(?:at least one\s+)?weapon from selected group\s*\(([^)]+)\)",
        p,
    )
    if m_sel_grp:
        grp_raw = m_sel_grp.group(1).strip()
        grp_parts = [x.strip() for x in re.split(r",\s*(?:or\s+)?|\s+or\s+", grp_raw) if x.strip()]
        grp_tokens: List[str] = []
        for gp in grp_parts:
            gslug = slugify(gp)
            if gslug:
                tok = f"weapon:weapon_from_selected_group_{gslug}"
                if tok not in grp_tokens:
                    grp_tokens.append(tok)
        if len(grp_tokens) > 1:
            return [{
                "kind": "any-of",
                "clauses": [{"kind": "proficiency", "proficiency": t} for t in grp_tokens],
            }]
        if len(grp_tokens) == 1:
            return [{"kind": "proficiency", "proficiency": grp_tokens[0]}]
        return []

    # Handle shared trailing noun: "medium or heavy armor" / "light or heavy shields"
    m_shared_armor = re.fullmatch(
        r"(light|medium|heavy)(?:\s*,\s*|\s+or\s+)(light|medium|heavy)\s+armor",
        p,
    )
    if m_shared_armor:
        return [{
            "kind": "any-of",
            "clauses": [
                {"kind": "proficiency", "proficiency": f"armor:{m_shared_armor.group(1)}"},
                {"kind": "proficiency", "proficiency": f"armor:{m_shared_armor.group(2)}"},
            ],
        }]

    m_shared_shield = re.fullmatch(
        r"(light|heavy|tower|buckler)(?:\s*,\s*|\s+or\s+)(light|heavy|tower|buckler)(?:\s*,\s*or\s+(light|heavy|tower|buckler))?\s+shields?",
        p,
    )
    if m_shared_shield:
        opts = [m_shared_shield.group(1), m_shared_shield.group(2)]
        if m_shared_shield.group(3):
            opts.append(m_shared_shield.group(3))
        return [{
            "kind": "any-of",
            "clauses": [{"kind": "proficiency", "proficiency": f"shield:{o}"} for o in opts],
        }]

    # Multi-item Oxford comma "or" list: e.g. "light crossbow, heavy crossbow, or musket"
    if " or " in p:
        parts = [x.strip() for x in re.split(r",\s*(?:or\s+)?|\s+or\s+", p) if x.strip()]
        resolved: List[str] = []
        for part in parts:
            tok = _normalize_single_proficiency_token(part)
            if tok and tok not in resolved:
                resolved.append(tok)
        if len(resolved) > 1:
            return [{
                "kind": "any-of",
                "clauses": [{"kind": "proficiency", "proficiency": t} for t in resolved],
            }]
        if len(resolved) == 1:
            return [{"kind": "proficiency", "proficiency": resolved[0]}]
        return []

    # Conjunction "and": e.g. "bucklers and light shields"
    if " and " in p:
        parts = [x.strip() for x in re.split(r",\s*(?:and\s+)?|\s+and\s+", p) if x.strip()]
        out: List[Dict[str, Any]] = []
        for part in parts:
            tok = _normalize_single_proficiency_token(part)
            if tok:
                out.append({"kind": "proficiency", "proficiency": tok})
        return out

    tok = _normalize_single_proficiency_token(p)
    return [{"kind": "proficiency", "proficiency": tok}] if tok else []


def _parse_proficiency_feat_name(raw_pf: str) -> Optional[str]:
    """Extract canonical proficiency code from a structured proficiency feat name."""
    s = raw_pf.strip().lower()
    if s == "light armor proficiency" or s == "armor proficiency, light":
        return "armor:light"
    if s == "medium armor proficiency" or s == "armor proficiency, medium":
        return "armor:medium"
    if s == "heavy armor proficiency" or s == "armor proficiency, heavy":
        return "armor:heavy"
    if s == "tower shield proficiency":
        return "shield:tower"
    if s == "shield proficiency":
        return "shield:standard"
    m_sh = re.fullmatch(r"shield proficiency\s*\(([^)]+)\)", s)
    if m_sh:
        return _normalize_single_proficiency_token(m_sh.group(1))
    if s == "martial weapon proficiency":
        return "weapon:martial"
    if s == "simple weapon proficiency":
        return "weapon:simple"
    m_wp = re.fullmatch(r"(?:exotic|martial|simple)?\s*weapon proficiency\s*\(([^)]+)\)", s)
    if m_wp:
        return _normalize_single_proficiency_token(m_wp.group(1))
    return None


def parse_textual_proficiencies(prereq_text: str, prereq_feats: Sequence[str]) -> List[Dict[str, Any]]:
    """
    Generalized Stage 2A proficiency-clause parser covering:
    - `proficiency with ...` / `proficient with ...` / `proficient in ...`
    - `<light|medium|heavy> armor proficiency` / `<tower >shield proficiency`
    - multi-item `or` lists (including across commas like "light crossbow, heavy crossbow, or musket")
    - structured proficiency prerequisite feat entries (`Shield Proficiency`, `Exotic Weapon Proficiency (...)`, etc.)
    """
    out: List[Dict[str, Any]] = []
    seen_codes: Set[str] = set()
    seen_sigs: Set[str] = set()

    def add_node(node: Dict[str, Any]) -> None:
        sig = json.dumps(node, sort_keys=True, separators=(",", ":"))
        if sig in seen_sigs:
            return
        seen_sigs.add(sig)
        if node.get("kind") == "proficiency":
            code = str(node["proficiency"])
            if code in seen_codes:
                return
            seen_codes.add(code)
        out.append(node)

    ptxt = re.sub(r"\s+", " ", (prereq_text or "").lower()).strip().rstrip(".")

    # 1. Special full-list pattern: "proficiency with A, B, or C" (spanning commas before next `;` or `.`)
    for seg in [s.strip() for s in re.split(r";+", ptxt) if s.strip()]:
        m_list = re.search(
            r"\bproficien(?:t|cy)\s+(?:with|in)\s+([^;]+?)(?=$|,\s*(?:size|base attack|str|dex|con|int|wis|cha|dazzling|greater|shatter|point-blank|perform|sleight|worshiper|urdefhan|hobgoblin|gnome|fighter|monk|gunslinger|alchemist|ability|character|improved|two-weapon|combat|endurance|great|iron|enhanced|alertness|dodge|mobility|shot|spring|swift|saving|bodyguard|lucky|acrobatics|knowledge|profession|channel|spell|weapon focus|armor focus|shield focus)\b)",
            seg,
        )
        if m_list:
            cand = m_list.group(1).strip().rstrip(",")
            # Only treat as a multi-item comma-or list if it genuinely contains ", " + " or "
            if "," in cand and " or " in cand:
                for node in _parse_proficiency_phrase_group(cand):
                    add_node(node)
                continue

        # 2. Clause-by-clause extraction split on commas
        for clause in [c.strip() for c in seg.split(",") if c.strip()]:
            m_with = re.search(r"\bproficien(?:t|cy)\s+(?:with|in)\s+(.+)$", clause)
            if m_with:
                for node in _parse_proficiency_phrase_group(m_with.group(1)):
                    add_node(node)
                continue
            if re.search(r"\bheavy\s+armor\s+proficiency\b", clause):
                add_node({"kind": "proficiency", "proficiency": "armor:heavy"})
            elif re.search(r"\bmedium\s+armor\s+proficiency\b", clause):
                add_node({"kind": "proficiency", "proficiency": "armor:medium"})
            elif re.search(r"\blight\s+armor\s+proficiency\b", clause):
                add_node({"kind": "proficiency", "proficiency": "armor:light"})
            if re.search(r"\btower\s+shield\s+proficiency\b(?!\s*\()", clause):
                add_node({"kind": "proficiency", "proficiency": "shield:tower"})
            elif re.search(r"\bshield\s+proficiency\b(?!\s*\()", clause):
                add_node({"kind": "proficiency", "proficiency": "shield:standard"})

    # 3. Structured proficiency feats in prereq_feats (covers Shield Focus, Net Adept, Aldori feats, etc.)
    for raw_pf in prereq_feats:
        s_pf = str(raw_pf).strip()
        if not s_pf:
            continue
        if "|" in s_pf:
            alts = [_parse_proficiency_feat_name(a) for a in s_pf.split("|")]
            alts_clean = [a for a in alts if a]
            if len(alts_clean) > 1:
                # Only add if none of the alternatives are already covered
                if not any(a in seen_codes for a in alts_clean):
                    add_node({
                        "kind": "any-of",
                        "clauses": [{"kind": "proficiency", "proficiency": a} for a in alts_clean],
                    })
            elif len(alts_clean) == 1:
                add_node({"kind": "proficiency", "proficiency": alts_clean[0]})
        else:
            code = _parse_proficiency_feat_name(s_pf)
            if code:
                add_node({"kind": "proficiency", "proficiency": code})

    return out


def _match_known_class_feature_tag(raw_phrase: str) -> Optional[str]:
    p_clean = re.sub(r"\s+class\s+feature.*$", "", raw_phrase.strip()).strip()
    p_clean = re.sub(r"^(?:ability|able)\s+to\s+use\s+", "", p_clean).strip()
    p_clean = re.sub(r"^(?:the|a|an)\s+", "", p_clean).strip()
    for fk in sorted(GENERALIZED_CLASS_FEATURE_TAGS, key=len, reverse=True):
        if p_clean == fk or p_clean.endswith(f" {fk}"):
            return GENERALIZED_CLASS_FEATURE_TAGS[fk]
    return None


def parse_feat_prerequisites(
    name: str,
    bab: int,
    abilities: Dict[str, Any],
    prereq_feats: Sequence[str],
    prereq_skills: str,
    prereq_text: str,
    known_feat_by_norm: Optional[Dict[str, str]] = None,
    known_spell_norms: Optional[Set[str]] = None,
) -> Tuple[List[Dict[str, Any]], Optional[int]]:
    """
    Parse a feat's structured + text prerequisites into `PrerequisiteClause[]`
    matching `module/engine/prerequisite-dag.ts` and `pf1_sys/z3_legality_prover.py`.
    Returns `(clauses, caster_level_min)`.
    """
    clauses: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    feat_lookup = known_feat_by_norm or {}
    spell_lookup = known_spell_norms or set()

    def push(c: Dict[str, Any]) -> None:
        sig = json.dumps(c, sort_keys=True, separators=(",", ":"))
        if sig not in seen:
            seen.add(sig)
            clauses.append(c)

    # 1. Abilities
    for ab_k in ABILITY_KEYS:
        v = abilities.get(ab_k)
        if isinstance(v, (int, float)) and int(v) > 0:
            push({"kind": "ability", "ability": ab_k, "min": int(v)})

    # 2. Prerequisite feats (stripping glued sourcebook suffixes & handling `|` OR groups)
    cleaned_prereq_feats: List[str] = []
    for pf in prereq_feats:
        raw_pf = strip_sourcebook_tags(str(pf)).strip()
        if not raw_pf:
            continue
        cleaned_prereq_feats.append(raw_pf)
        if "|" in raw_pf:
            alts = [normalize_feat_id(x) for x in raw_pf.split("|") if x.strip()]
            alts = [a for a in alts if a != "feat:"]
            if len(alts) > 1:
                push({"kind": "any-of", "clauses": [{"kind": "feat", "featId": a} for a in alts]})
            elif len(alts) == 1:
                push({"kind": "feat", "featId": alts[0]})
        else:
            fid = normalize_feat_id(raw_pf)
            if fid != "feat:":
                push({"kind": "feat", "featId": fid})

    # 3. Prerequisite skills (handling `|` OR groups)
    for or_group in parse_prereq_skills(strip_sourcebook_tags(prereq_skills or "")):
        if len(or_group) == 1:
            sk, rk = or_group[0]
            push({"kind": "skill", "skill": sk, "minRanks": rk})
        elif len(or_group) > 1:
            push({
                "kind": "any-of",
                "clauses": [{"kind": "skill", "skill": sk, "minRanks": rk} for sk, rk in or_group],
            })

    clean_prereq_text = strip_sourcebook_tags(prereq_text or "")
    ptxt = clean_prereq_text.lower().strip()
    fn_l = name.strip().lower()
    has_see_special = "see special" in ptxt
    ptxt_clauses = [c.strip() for c in re.split(r"[,;]+", ptxt.rstrip(".")) if c.strip()]

    # Caster level (emitted BOTH as a `{ kind: "caster-level" }` clause AND preserved in `casterLevelMin`)
    caster_level_min: Optional[int] = None
    m_cl = re.search(r"caster level\s+(\d+)", ptxt)
    if m_cl:
        caster_level_min = int(m_cl.group(1))
        push({"kind": "caster-level", "min": caster_level_min})

    # Character level
    m_chl = re.search(r"character level\s+(\d+)", ptxt)
    if m_chl:
        push({"kind": "character-level", "minLevel": int(m_chl.group(1))})

    # Shape 1: Class-level (`<class> level Nth` / `Nth-level <class>`) + shared-suffix & disjunctive `or` (with BAB)
    bab_in_disjunct: Set[int] = set()
    for clause in ptxt_clauses:
        norm_clause = RE_SHARED_CLS_OR.sub(r"\1 level \3th or \2 level \3th", clause)
        cls_matches = list(RE_GEN_CLS_LVL.finditer(norm_clause))
        if not cls_matches:
            continue
        bab_matches = list(RE_GEN_BAB.finditer(norm_clause))
        has_or = " or " in f" {norm_clause} "
        n_or_parts = len(norm_clause.split(" or ")) if has_or else 1
        if has_or and (len(cls_matches) + len(bab_matches)) < n_or_parts:
            continue
        sub_clauses: List[Dict[str, Any]] = []
        for bm in bab_matches:
            b_rq = int(bm.group(1))
            sub_clauses.append({"kind": "bab", "min": b_rq})
            if has_or:
                bab_in_disjunct.add(b_rq)
        for cm in cls_matches:
            c_nm = cm.group(1) or cm.group(4)
            c_rq = int(cm.group(2) or cm.group(3))
            sub_clauses.append({"kind": "class-level", "classTag": normalize_class_tag(c_nm), "minLevel": c_rq})
        if has_or and len(sub_clauses) > 1:
            push({"kind": "any-of", "clauses": sub_clauses})
        else:
            for sc in sub_clauses:
                push(sc)

    # Shape 3: Spell-level casting (`ability/able to cast/prepare Nth-level [arcane|divine|psychic] spells`)
    # Excludes Alchemist extracts per Paizo FAQ 2013!
    for clause in ptxt_clauses:
        m_cast = RE_GEN_CAST_LVL.search(clause)
        if not m_cast:
            continue
        req_sl = int(m_cast.group(1))
        trad = m_cast.group(2) or "any"
        cast_clause: Dict[str, Any] = {
            "kind": "spell-level",
            "minSpellLevel": req_sl,
            "tradition": trad,
        }
        if " or " in f" {clause} ":
            m_bab_alt = RE_GEN_BAB.search(clause)
            if m_bab_alt:
                b_rq = int(m_bab_alt.group(1))
                bab_in_disjunct.add(b_rq)
                push({"kind": "any-of", "clauses": [cast_clause, {"kind": "bab", "min": b_rq}]})
            else:
                continue
        else:
            push(cast_clause)

    # Shape 3b: Non-ordinal spellcasting prerequisites (`ability to cast [arcane|divine|psychic] spells`,
    # `[arcane|divine|psychic] spellcaster`, and `Psychic Sensitivity or ability to cast psychic spells`).
    for clause in ptxt_clauses:
        if RE_GEN_CAST_LVL.search(clause):
            continue
        m_cast_any = RE_GEN_CAST_ANY.search(clause)
        if not m_cast_any:
            continue
        if " or " in f" {clause} ":
            if "spell-like abilit" in clause:
                continue
            parts_c = [p.strip() for p in clause.split(" or ") if p.strip()]
            branch_c: List[Dict[str, Any]] = []
            all_c_parsed = True
            for p_c in parts_c:
                m_pc = RE_GEN_CAST_ANY.search(p_c)
                if m_pc:
                    kf_pc = m_pc.group(1) or m_pc.group(2) or "any"
                    branch_c.append({"kind": "spell-level", "minSpellLevel": 1, "tradition": kf_pc})
                    continue
                if p_c.startswith("psychic sensitivity"):
                    branch_c.append({"kind": "feat", "featId": "feat:psychic_sensitivity"})
                    continue
                all_c_parsed = False
                break
            if all_c_parsed and branch_c:
                if len(branch_c) > 1:
                    push({"kind": "any-of", "clauses": branch_c})
                else:
                    push(branch_c[0])
            continue
        k_filt_any = m_cast_any.group(1) or m_cast_any.group(2) or "any"
        push({"kind": "spell-level", "minSpellLevel": 1, "tradition": k_filt_any})

    # Unconditional BAB (skip if already captured in a disjunctive `or` like Chokehold!)
    if isinstance(bab, (int, float)) and int(bab) > 0 and int(bab) not in bab_in_disjunct:
        push({"kind": "bab", "min": int(bab)})

    # Shape 2: Class-feature (`<X> class feature`) with negated-CF detection & typed mixed-OR branch parsers
    emitted_ftags: Set[str] = set()
    _RE_MIXED_SKILL_BRANCH = re.compile(r"^([a-z][a-z\s'\-\(\)]+?)\s+(\d+)\s+ranks?$")

    def _parse_mixed_or_branch(p: str) -> Optional[Dict[str, Any]]:
        p_s = p.strip()
        if not p_s:
            return None
        # 1. Skill rank branch ("craft (poison) 6 ranks")
        m_sk = _RE_MIXED_SKILL_BRANCH.match(p_s)
        if m_sk:
            sk_raw = m_sk.group(1).strip()
            # Title-case canonical skill label
            sk_label = sk_raw.title().replace(" ( ", " (")
            return {"kind": "skill", "skill": sk_label, "minRanks": int(m_sk.group(2))}
        # 2. Known class feature ("grit class feature", "brawler's cunning class feature", "poison use class feature")
        cf_tag = _match_known_class_feature_tag(p_s)
        if cf_tag is not None:
            return {"kind": "class-feature", "featureTag": cf_tag}
        # 3. Alternative feat ("the amateur gunslinger feat", "combat expertise")
        p_feat = re.sub(r"^(?:the\s+)?", "", p_s).strip()
        p_feat = re.sub(r"\s+feat$", "", p_feat).strip()
        if p_feat:
            f_hit = feat_lookup.get(norm_name(p_feat))
            if f_hit:
                return {"kind": "feat", "featId": f_hit}
        # 4. Alternative named spell ("cast dimension door", "ability to cast dimension door")
        m_cast_sp = re.search(r"(?:ability to |able to )?cast\s+([a-z][a-z\s'\-]+)$", p_s)
        if m_cast_sp:
            sp_nm = m_cast_sp.group(1).strip()
            if not spell_lookup or norm_name(sp_nm) in spell_lookup:
                return {"kind": "spell-access", "spellName": sp_nm}
        # 5. Alternative class level
        m_clvl = RE_GEN_CLS_LVL.search(p_s)
        if m_clvl:
            c_nm = m_clvl.group(1) or m_clvl.group(4)
            c_rq = int(m_clvl.group(2) or m_clvl.group(3))
            return {"kind": "class-level", "classTag": normalize_class_tag(c_nm), "minLevel": c_rq}
        # 6. Alternative BAB
        m_bab_b = RE_GEN_BAB.search(p_s)
        if m_bab_b:
            return {"kind": "bab", "min": int(m_bab_b.group(1))}
        return None

    if not has_see_special:
        for clause in ptxt_clauses:
            has_or = " or " in f" {clause} "
            if has_or and ("class feature" in clause or "rank" in clause):
                parts = [p.strip() for p in clause.split(" or ") if p.strip()]
                if len(parts) >= 2:
                    parsed_branches: List[Dict[str, Any]] = []
                    all_parsed = True
                    for p in parts:
                        br = _parse_mixed_or_branch(p)
                        if br is None:
                            all_parsed = False
                            break
                        parsed_branches.append(br)
                    if all_parsed and parsed_branches:
                        for br in parsed_branches:
                            if br.get("kind") == "class-feature":
                                emitted_ftags.add(str(br["featureTag"]))
                        if len(parsed_branches) > 1:
                            push({"kind": "any-of", "clauses": parsed_branches})
                        else:
                            push(parsed_branches[0])
                        continue
            if "class feature" not in clause or has_or:
                continue
            is_negated_cf = bool(
                re.search(r"\bno\s+levels\s+in\b|\bcannot\s+have\b|\bwithout\s+(?:the\s+)?", clause)
            )
            for fm in RE_GEN_CLS_FEAT.finditer(clause):
                lbl = re.sub(r"^(?:the|a|an)\s+", "", fm.group(1).strip()).strip()
                found_tag = _match_known_class_feature_tag(lbl)
                if (
                    not found_tag
                    and lbl
                    and len(lbl) <= 32
                    and not re.search(r"\d|\branks?\b|\bcast\b|\bfeat\b|\blevel\b", lbl)
                ):
                    found_tag = slugify(lbl)
                if found_tag and found_tag not in emitted_ftags:
                    emitted_ftags.add(found_tag)
                    if is_negated_cf:
                        push({"kind": "not-class-feature", "featureTag": found_tag})
                    else:
                        push({"kind": "class-feature", "featureTag": found_tag})

    if fn_l in EXPLICIT_FEAT_TO_FEATURE and EXPLICIT_FEAT_TO_FEATURE[fn_l] not in emitted_ftags:
        # Skip adding unconditional wild_shape when EitR Natural Spell already parsed "change shape or wild shape"
        if not (fn_l == "natural spell" and "change_shape" in emitted_ftags):
            ft = EXPLICIT_FEAT_TO_FEATURE[fn_l]
            emitted_ftags.add(ft)
            push({"kind": "class-feature", "featureTag": ft})

    # Shape 4: Alignment prerequisites (`<X> alignment`)
    if RE_GEN_ALIGN_CLAUSE.search(ptxt) and not has_see_special and "detect alignment" not in ptxt:
        m_al_seg = re.search(
            r"((?:(?:lawful|chaotic|neutral|good|evil|true|non-?lawful|non-?chaotic|non-?good|non-?evil|non-?neutral|any|or|,)\s+)+alignment)",
            ptxt,
        )
        if m_al_seg:
            seg = m_al_seg.group(1).strip()
            allowed = parse_alignment_clause_allowed(seg)
            if allowed and 0 < len(allowed) < len(ALIGN_ALL):
                push({"kind": "alignment", "requirement": seg})

    # Shape 5: Generalized weapon / armor / shield proficiency prerequisites
    for prof_node in parse_textual_proficiencies(clean_prereq_text, cleaned_prereq_feats):
        push(prof_node)

    # Shape 6 (Wave 4B): Racial prerequisites (`Elf`, `Dwarf`, `dwarf, elf, or gnome`, etc.)
    if not has_see_special:
        for clause in ptxt_clauses:
            c_race = re.sub(r"^(?:member of the\s+)?", "", clause).strip()
            c_race = re.sub(r"\s+race$", "", c_race).strip()
            if not c_race:
                continue
            if " or " in f" {c_race} ":
                r_parts = [p.strip(" ,") for p in re.split(r"(?:,\s*|\s+)or\s+", c_race) if p.strip(" ,")]
                expanded_r: List[str] = []
                for rp in r_parts:
                    if "," in rp:
                        expanded_r.extend([x.strip() for x in rp.split(",") if x.strip()])
                    else:
                        expanded_r.append(rp)
                if expanded_r and all(p in KNOWN_RACE_ALIASES for p in expanded_r):
                    push({"kind": "race", "races": sorted(set(expanded_r))})
            elif c_race in KNOWN_RACE_ALIASES:
                push({"kind": "race", "races": [c_race]})

    # Shape 7 (Wave 4B): Numeric feature dice (`Sneak attack +Xd6`, `Channel energy Xd6`) & unlabelled `ability to channel energy`
    if not has_see_special:
        for clause in ptxt_clauses:
            if " or " in f" {clause} ":
                continue
            m_sa_d = RE_GEN_SNEAK_DICE.search(clause)
            if m_sa_d:
                push({"kind": "feature-dice", "feature": "sneak_attack", "minDice": int(m_sa_d.group(1))})
            m_ch_d = RE_GEN_CHANNEL_DICE.search(clause)
            if m_ch_d:
                ch_pol = m_ch_d.group(1) or (
                    "positive" if "positive" in clause else ("negative" if "negative" in clause else None)
                )
                ch_feat = (
                    "channel_positive_energy"
                    if ch_pol == "positive"
                    else ("channel_negative_energy" if ch_pol == "negative" else "channel_energy")
                )
                push({"kind": "feature-dice", "feature": ch_feat, "minDice": int(m_ch_d.group(2))})
            elif (
                ("ability to channel energy" in clause or clause == "channel energy")
                and "channel_energy" not in emitted_ftags
            ):
                emitted_ftags.add("channel_energy")
                push({"kind": "class-feature", "featureTag": "channel_energy"})

    # Shape 8 (Wave 4B): Base save prerequisites (`base Fortitude/Reflex/Will save +X`)
    for clause in ptxt_clauses:
        m_bsv = RE_GEN_BASE_SAVE.search(clause)
        if m_bsv and " or " not in f" {clause} ":
            sv_short = {"fortitude": "fort", "reflex": "ref", "will": "will"}[m_bsv.group(1)]
            push({"kind": "base-save", "save": sv_short, "min": int(m_bsv.group(2))})

    # Shape 9 (Wave 4B): Feat-type count prerequisites (`any two critical feats`, `any item creation feat`)
    if not has_see_special:
        for clause in ptxt_clauses:
            if " or " in f" {clause} ":
                continue
            m_ftc = RE_GEN_FEAT_TYPE_COUNT.search(clause)
            if m_ftc:
                cnt_raw = (m_ftc.group(1) or "1").strip().lower()
                cnt = int(cnt_raw) if cnt_raw.isdigit() else WORD_NUM_MAP.get(cnt_raw, 1)
                ft_norm = re.sub(r"\s+", " ", m_ftc.group(2).strip().lower())
                push({"kind": "feat-type-count", "featType": ft_norm, "minCount": cnt})

    # Shape 10 (Wave 4B): Named-spell prerequisites (`ability/able to cast <spell>`)
    if not has_see_special:
        for clause in ptxt_clauses:
            if " or " in f" {clause} " or "spell" in clause or "level" in clause or "class feature" in clause:
                continue
            m_nsp = re.search(r"\b(?:ability|able)\s+to\s+cast\s+([a-z][a-z\s'\-]+)$", clause)
            if m_nsp:
                sp_nm_req = m_nsp.group(1).strip()
                if spell_lookup and norm_name(sp_nm_req) in spell_lookup:
                    push({"kind": "spell-access", "spellName": sp_nm_req})

    return clauses, caster_level_min


CURATED_REPEATABLE_NO_CHOICE: Set[str] = {
    "feat:extra_rage",
    "feat:extra_ki",
    "feat:extra_channel",
    "feat:extra_performance",
    "feat:fleet",
    "feat:extra_bombs",
    "feat:extra_lay_on_hands",
    "feat:extra_panache",
    "feat:extra_arcane_pool",
    "feat:extra_bane",
}

CURATED_REPEATABLE_DISTINCT_CHOICE: Set[str] = {
    "feat:weapon_focus",
    "feat:greater_weapon_focus",
    "feat:weapon_specialization",
    "feat:greater_weapon_specialization",
    "feat:spell_focus",
    "feat:greater_spell_focus",
    "feat:skill_focus",
    "feat:improved_critical",
    "feat:exotic_weapon_proficiency",
    "feat:martial_weapon_proficiency",
    "feat:elemental_focus",
    "feat:greater_elemental_focus",
    "feat:spell_specialization",
}


def infer_feat_repeatability(fid: str, desc_plain: str) -> Tuple[bool, bool]:
    """Return (repeatable, requires_distinct_choice) from curated overrides + compendium Special text."""
    if fid in CURATED_REPEATABLE_NO_CHOICE:
        return True, False
    if fid in CURATED_REPEATABLE_DISTINCT_CHOICE:
        return True, True
    if not desc_plain:
        return False, False
    lower = desc_plain.lower()
    if not re.search(
        r"you\s+can\s+(?:gain|take|select)\s+this\s+feat\s+multiple\s+times",
        lower,
    ):
        return False, False
    # Check if the Special text specifies distinct choices vs stacking choice-free repeats
    m_spec = re.search(r"special\s*:(.*)", lower, re.DOTALL)
    spec_text = m_spec.group(1) if m_spec else lower
    if re.search(r"(?:its\s+effects\s+do\s+not\s+stack|applies\s+to\s+a\s+(?:new|different)|each\s+time.*?(?:new|different))", spec_text):
        return True, True
    if re.search(r"(?:its\s+effects\s+stack|these\s+bonuses\s+stack|the\s+effects\s+stack)", spec_text):
        return True, False
    return True, False


def compile_feats_prereqs(
    ir_dir: Path,
    eitr_raw: Dict[str, Any],
    feat_uuid_by_norm: Dict[str, str],
    feat_desc_by_norm: Optional[Dict[str, str]] = None,
    known_spell_norms: Optional[Set[str]] = None,
) -> Dict[str, Any]:
    removed_ids = {normalize_feat_id(r["feat_id"]) for r in eitr_raw.get("removed_feats", []) if r.get("feat_id")}
    consolidated_map: Dict[str, Dict[str, Any]] = {}
    new_eitr_feats: List[Dict[str, Any]] = []
    for m in eitr_raw.get("merged_and_new_feats", []):
        if m.get("feat_id"):
            consolidated_map[normalize_feat_id(m["feat_id"])] = m
        else:
            new_eitr_feats.append(m)
    altered_map: Dict[str, Dict[str, Any]] = {
        normalize_feat_id(a["feat_id"]): a
        for a in eitr_raw.get("altered_feats", [])
        if a.get("feat_id")
    }
    wg_feat_ids: Set[str] = {
        normalize_feat_id(g["feat_id"])
        for g in eitr_raw.get("weapon_group_rules", {}).get("group_scoped_feats", [])
        if g.get("feat_id")
    }

    compiled: List[Dict[str, Any]] = []
    seen_ids: Set[str] = set()
    shape_counts: Counter[str] = Counter()

    dag_path = ir_dir / "feats_dag.jsonl"
    raw_dag_records: List[Dict[str, Any]] = [
        json.loads(line)
        for line in dag_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    known_feat_by_norm: Dict[str, str] = {}
    for rec in raw_dag_records:
        fid_r = normalize_feat_id(rec["id"])
        known_feat_by_norm[norm_name(rec["name"])] = fid_r
    for nm_rec in new_eitr_feats:
        known_feat_by_norm[norm_name(nm_rec["name"])] = normalize_feat_id(nm_rec["name"])

    for rec in raw_dag_records:
        fid = normalize_feat_id(rec["id"])
        if fid in seen_ids:
            continue
        seen_ids.add(fid)

        name = rec["name"].strip()
        types = normalize_feat_types(rec.get("feat_type", "general"))
        clauses, cl_min = parse_feat_prerequisites(
            name=name,
            bab=rec.get("bab") or 0,
            abilities=rec.get("abilities") or {},
            prereq_feats=rec.get("prerequisite_feats") or [],
            prereq_skills=rec.get("prerequisite_skills") or "",
            prereq_text=rec.get("prerequisites_text") or "",
            known_feat_by_norm=known_feat_by_norm,
            known_spell_norms=known_spell_norms,
        )

        # Count rule shapes for coverage report
        for c in clauses:
            shape_counts[c["kind"]] += 1
            if c["kind"] == "any-of":
                for sub in c["clauses"]:
                    shape_counts[f"or:{sub['kind']}"] += 1

        # Determine EitR status + eitrPrerequisites
        eitr_status = "retained"
        eitr_prereqs: Optional[List[Dict[str, Any]]] = None
        if fid in removed_ids:
            eitr_status = "removed"
        elif fid in consolidated_map:
            eitr_status = "consolidated"
            cm = consolidated_map[fid]
            pr = cm.get("prerequisites") or {}
            eitr_prereqs, _ = parse_feat_prerequisites(
                name=cm["name"],
                bab=pr.get("bab") or 0,
                abilities=pr.get("abilities") or {},
                prereq_feats=pr.get("prerequisite_feats") or [],
                prereq_skills="",
                prereq_text=", ".join(pr.get("other") or []),
                known_feat_by_norm=known_feat_by_norm,
                known_spell_norms=known_spell_norms,
            )
        elif fid in altered_map:
            eitr_status = "altered"
            am = altered_map[fid]
            after = am.get("after_eitr_2021") or {}
            eitr_prereqs, _ = parse_feat_prerequisites(
                name=name,
                bab=after.get("bab") or 0,
                abilities=after.get("abilities") or {},
                prereq_feats=after.get("prerequisite_feats") or [],
                prereq_skills="",
                prereq_text=", ".join(after.get("other") or []),
                known_feat_by_norm=known_feat_by_norm,
                known_spell_norms=known_spell_norms,
            )
        elif fid in wg_feat_ids:
            eitr_status = "altered"

        entry: Dict[str, Any] = {
            "featId": fid,
            "name": name,
            "types": types,
            "prerequisites": clauses,
            "eitrStatus": eitr_status,
        }
        if eitr_prereqs is not None:
            entry["eitrPrerequisites"] = eitr_prereqs
        if fid in wg_feat_ids:
            entry["eitrWeaponGroupUpgrade"] = True
        if rec.get("first_level_only"):
            entry["firstLevelOnly"] = True
        repeatable, req_distinct = infer_feat_repeatability(
            fid,
            (feat_desc_by_norm or {}).get(norm_name(name), ""),
        )
        if repeatable:
            entry["repeatable"] = True
            entry["requiresDistinctChoice"] = req_distinct
        if cl_min is not None:
            entry["casterLevelMin"] = cl_min
        matched_uuid = feat_uuid_by_norm.get(norm_name(name))
        if matched_uuid:
            entry["uuid"] = matched_uuid
        sb = rec.get("source_book")
        if sb:
            entry["sourceBook"] = sb
        compiled.append(entry)

    base_1pp_count = len(compiled)

    # Add EitR 2021 new / consolidated-only feats (e.g., Deft Maneuvers, Powerful Maneuvers, Savage Charge)
    eitr_new_count = 0
    for nm_rec in new_eitr_feats:
        fid = normalize_feat_id(nm_rec["name"])
        if fid in seen_ids:
            continue
        seen_ids.add(fid)
        pr = nm_rec.get("prerequisites") or {}
        clauses, _ = parse_feat_prerequisites(
            name=nm_rec["name"],
            bab=pr.get("bab") or 0,
            abilities=pr.get("abilities") or {},
            prereq_feats=pr.get("prerequisite_feats") or [],
            prereq_skills="",
            prereq_text=", ".join(pr.get("other") or []),
            known_feat_by_norm=known_feat_by_norm,
            known_spell_norms=known_spell_norms,
        )
        status = "consolidated" if "consolidated" in (nm_rec.get("status") or "") else "new"
        entry = {
            "featId": fid,
            "name": nm_rec["name"],
            "types": normalize_feat_types(nm_rec.get("feat_type", "combat")),
            "prerequisites": clauses,
            "eitrPrerequisites": clauses,
            "eitrStatus": status,
            "rulesetScope": "eitr_2021",
            "sourceBook": "The Elephant in the Room: Feat Taxes in Pathfinder (2021)",
        }
        if fid == "feat:weapon_proficiency":
            entry["eitrWeaponGroupUpgrade"] = True
        compiled.append(entry)
        eitr_new_count += 1

    compiled.sort(key=lambda x: x["featId"])
    return {
        "schemaVersion": SCHEMA_VERSION,
        "original_book_verified": False,
        "excludesAlchemistExtractsForSpellCastingPrereqs": True,
        "base1ppCount": base_1pp_count,
        "eitrNewCount": eitr_new_count,
        "totalCount": len(compiled),
        "shapeCounts": dict(sorted(shape_counts.items())),
        "feats": compiled,
    }


# ---------------------------------------------------------------------------
# Stage 2B: Compile SpellEffectLink Pack (`compiled_spell_effect_links.json`)
# ---------------------------------------------------------------------------


def normalize_spell_duration(doc: Dict[str, Any], desc: str) -> Dict[str, Any]:
    """Produce a schema-valid SpellEffectLink duration `{formula, units, ...}`."""
    u = (doc.get("durUnits") or "").lower()
    v = (doc.get("durVal") or "").strip()
    dl = f"{v} {desc[:500]}".lower()

    dismissible = "(d)" in dl or "dismissible" in dl
    conc_plus: Optional[int] = None

    m_cp = re.search(r"concentration\s*\+\s*(\d+)\s*rounds?", dl)
    if m_cp:
        conc_plus = int(m_cp.group(1))
        out: Dict[str, Any] = {"formula": "1", "units": "concentration", "concentrationPlusRounds": conc_plus}
        if dismissible:
            out["dismissible"] = True
        return out

    unit_map = {
        "round": "round",
        "minute": "minute",
        "hour": "hour",
        "day": "day",
        "perm": "permanent",
        "permanent": "permanent",
        "conc": "concentration",
        "concentration": "concentration",
    }

    if u in unit_map:
        units = unit_map[u]
        formula = sanitize_formula(v)
        if formula is None:
            formula_str = "1" if units in ("permanent", "concentration") else "@cl"
        else:
            formula_str = str(formula)
        out = {"formula": formula_str, "units": units}
        if dismissible:
            out["dismissible"] = True
        return out

    if u == "week":
        formula = sanitize_formula(v)
        fstr = f"({formula}) * 7" if formula is not None else "7"
        out = {"formula": fstr, "units": "day"}
        if dismissible:
            out["dismissible"] = True
        return out

    if u == "month":
        formula = sanitize_formula(v)
        fstr = f"({formula}) * 30" if formula is not None else "30"
        out = {"formula": fstr, "units": "day"}
        if dismissible:
            out["dismissible"] = True
        return out

    # Parse `spec` / `seeText` / `inst`
    if "concentration" in dl:
        out = {"formula": "1", "units": "concentration"}
        if dismissible:
            out["dismissible"] = True
        return out
    if re.search(r"\bpermanent\b", dl):
        out = {"formula": "1", "units": "permanent"}
        if dismissible:
            out["dismissible"] = True
        return out
    if re.search(r"10\s*min(?:utes?|\.)?/level", dl):
        out = {"formula": "@cl * 10", "units": "minute"}
    elif re.search(r"1\s*min(?:ute|\.)?/level|minute/level", dl):
        out = {"formula": "@cl", "units": "minute"}
    elif re.search(r"1\s*hour/level|hour/level", dl):
        out = {"formula": "@cl", "units": "hour"}
    elif re.search(r"24\s*hours|1\s*day/level|day/level", dl):
        out = {"formula": "@cl", "units": "day"}
    elif re.search(r"1\s*round/level|round/level", dl):
        out = {"formula": "@cl", "units": "round"}
    else:
        out = {"formula": "@cl", "units": "round"}
    if dismissible:
        out["dismissible"] = True
    return out


def infer_polymorph_subschool_tag(name: str) -> str:
    nl = name.lower()
    if "alter self" in nl:
        return "alter-self"
    if "elemental body" in nl:
        return "elemental-body"
    if "form of the dragon" in nl or "dragon" in nl:
        return "form-of-the-dragon"
    if "giant form" in nl:
        return "giant-form"
    if "plant shape" in nl or "tree shape" in nl:
        return "plant-shape"
    if "undead anatomy" in nl:
        return "undead-anatomy"
    if "vermin shape" in nl:
        return "vermin-shape"
    return "beast-shape"


def extract_spell_conditions(text: str) -> List[str]:
    tl = text.lower()
    found: List[str] = []
    for cond in CANONICAL_CONDITIONS:
        if re.search(rf"\b{re.escape(cond)}\b", tl):
            # Ignore immunity/remove-only mentions ("removes blinded", "cures blinded", "immune to blinded")
            if re.search(rf"\b(?:removes?|cures?|ends?|suppresses?|immun(?:e|ity)\s+to|protects?\s+(?:against|from)|prevents?)\s+(?:the\s+)?{re.escape(cond)}\b", tl):
                continue
            found.append(cond)
    for syn, canon in CONDITION_SYNONYMS.items():
        if canon not in found and re.search(rf"\b{re.escape(syn)}\b", tl):
            if not re.search(rf"\b(?:removes?|cures?|ends?|immun(?:e|ity)\s+to)\s+(?:the\s+)?{re.escape(syn)}\b", tl):
                found.append(canon)
    return sorted(set(found))


def _try_lift_foundry_stat_replacement(
    sel: str,
    formula_raw: str,
    name: str,
    source_tag: str,
) -> Optional[Dict[str, Any]]:
    """Lift `@abilities.<with>.mod - @abilities.<rep>.mod` or `(-@abilities.<rep>.mod + @abilities.<with>.mod)` into StatReplacement."""
    sr_target_map = {
        "ac": "ac:dex",
        "cmd": "cmd:dex",
        "init": "init",
        "cmb": "cmb",
        "fort": "save:fort",
        "ref": "save:ref",
        "will": "save:will",
    }
    sr_target = sr_target_map.get(sel) or (sel if sel.startswith("skill:") else None)
    if not sr_target:
        return None
    f = str(formula_raw).strip().strip("'").strip('"')
    while f.startswith("(") and f.endswith(")"):
        f = f[1:-1].strip()
    m1 = re.match(
        r"^@abilities\.(str|dex|con|int|wis|cha)\.mod\s*-\s*@abilities\.(str|dex|con|int|wis|cha)\.mod$",
        f,
    )
    if m1:
        with_ab, rep_ab = m1.group(1), m1.group(2)
    else:
        m2 = re.match(
            r"^-\s*@abilities\.(str|dex|con|int|wis|cha)\.mod\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod$",
            f,
        )
        if not m2:
            return None
        rep_ab, with_ab = m2.group(1), m2.group(2)
    if with_ab == rep_ab:
        return None
    rule: Dict[str, Any] = {
        "key": "StatReplacement",
        "target": sr_target,
        "replacesAbility": rep_ab,
        "withAbility": with_ab,
        "mode": "replace",
        "label": name,
        "sourceTag": source_tag,
    }
    if sr_target == "ac:dex":
        rule["respectsArmorMaxDex"] = True
        rule["denyWhenFlatFooted"] = True
    elif sr_target == "cmd:dex":
        rule["denyWhenFlatFooted"] = True
    return rule


def transpile_foundry_doc_changes(doc: Dict[str, Any], source_tag: str) -> List[Dict[str, Any]]:
    """Transpile a Foundry YAML doc's structured `changes` and `changeFlags` into REs."""
    rules: List[Dict[str, Any]] = []
    name = doc["name"]
    for ch in doc.get("changes", []):
        raw_tgt = ch["target"]
        sel = normalize_legacy_target(raw_tgt)
        if not sel:
            continue
        sr = _try_lift_foundry_stat_replacement(sel, ch["formula"], name, source_tag)
        if sr and not validate_rule_element_py(sr):
            rules.append(sr)
            continue
        bt = normalize_bonus_type(ch.get("type", "untyped"), raw_tgt)
        r = make_flat_modifier(sel, ch["formula"], bt, name, source_tag)
        if r and not validate_rule_element_py(r):
            rules.append(r)

    for cf in doc.get("changeFlags", []):
        spec = CHANGE_FLAG_SPECS.get(cf)
        if not spec:
            continue
        ro: Dict[str, Any] = {
            "key": "RollOption",
            "domain": spec["domain"],
            "option": spec["option"],
            "defaultValue": spec.get("defaultValue", True),
            "placement": spec.get("placement", "hidden"),
            "label": name,
            "sourceTag": source_tag,
        }
        if spec.get("toggleable"):
            ro["toggleable"] = True
        if spec.get("mutuallyExclusiveWith"):
            ro["mutuallyExclusiveWith"] = list(spec["mutuallyExclusiveWith"])
        if not validate_rule_element_py(ro):
            rules.append(ro)

    for dr_e in doc.get("structDr", []):
        val = sanitize_formula(dr_e["formula"])
        if val is None or val == 0:
            continue
        traits = [t for t in dr_e.get("types", []) if t]
        logic = "none" if not traits else ("and" if dr_e.get("operator") in ("true", "and") and len(traits) > 1 else "or")
        r_dr = {
            "key": "ResistanceDR",
            "kind": "dr",
            "value": val,
            "bypass": {"logic": logic, "traits": traits},
            "label": name,
            "sourceTag": source_tag,
        }
        if not validate_rule_element_py(r_dr):
            rules.append(r_dr)

    for er_e in doc.get("structEres", []):
        val = sanitize_formula(er_e["formula"])
        etypes = [t.lower() for t in er_e.get("types", []) if t]
        if val is None or val == 0 or not etypes:
            continue
        r_er = {
            "key": "ResistanceDR",
            "kind": "energy-resistance",
            "value": val,
            "energyTypes": etypes,
            "label": name,
            "sourceTag": source_tag,
        }
        if not validate_rule_element_py(r_er):
            rules.append(r_er)

    return rules


def _normalize_spell_descriptors(raw_descriptors: Sequence[str]) -> Set[str]:
    """Normalize structured YAML spell descriptors (e.g. 'mind-affecting' -> 'mindaffecting')."""
    out: Set[str] = set()
    for raw in raw_descriptors:
        for part in str(raw).lower().replace(" or ", ",").split(","):
            tok = re.sub(r"[^a-z]+", "", part)
            if tok and tok not in ("seetext", "none"):
                out.add(tok)
    return out


def compile_spell_effect_links(
    core_spells: List[Dict[str, Any]],
    core_buffs: List[Dict[str, Any]],
    content_buffs: List[Dict[str, Any]],
    ir_spells_by_norm: Dict[str, Dict[str, Any]],
    curated_spell_doc_ids: Optional[Set[str]] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Compile validated `SpellEffectLink` rules across all 3,028 core spells."""
    curated_ids: Set[str] = curated_spell_doc_ids or set()
    # Index core buffs by linked spell ID and by normalized name (spell buffs only for name match)
    core_buff_by_spell_id: Dict[str, Dict[str, Any]] = {}
    core_buff_by_norm: Dict[str, Dict[str, Any]] = {}
    for b in core_buffs:
        for sid in b.get("linkedSpellIds", []):
            core_buff_by_spell_id.setdefault(sid, b)
        if b.get("subType") in ("spell", "temp", ""):
            core_buff_by_norm.setdefault(b["normName"], b)

    content_buff_by_spell_id: Dict[str, Dict[str, Any]] = {}
    content_buff_by_norm: Dict[str, Dict[str, Any]] = {}
    for b in content_buffs:
        for sid in b.get("linkedSpellIds", []):
            content_buff_by_spell_id.setdefault(sid, b)
        if b.get("subType") in ("spell", "temp", ""):
            content_buff_by_norm.setdefault(b["normName"], b)

    # Applicable IR effect kinds
    APPLICABLE_IR_KINDS: Set[str] = {
        "buff",
        "debuff",
        "condition_aoe",
        "defense_immunity",
        "dr_pool",
        "energy_pool",
        "polymorph",
        "hazard_zone",
        "grapple_zone",
    }
    # Structured YAML spell classification sets (zero prose scraping)
    STRUCTURED_TRACKED_SUBSCHOOLS: Set[str] = {
        "compulsion",
        "charm",
    }
    STRUCTURED_CONJ_DIV_HEAL_SUBSCHOOLS: Set[str] = {
        "summoning",
        "calling",
        "creation",
        "creation or calling",
        "teleportation",
        "scrying",
        "healing",
    }
    STRUCTURED_CORE_DESCRIPTORS: Set[str] = {
        "fear",
        "mindaffecting",
        "curse",
        "poison",
        "disease",
        "pain",
        "emotion",
    }
    STRUCTURED_EXT_DESCRIPTORS: Set[str] = {
        "death",
        "darkness",
        "light",
        "shadow",
        "languagedependent",
        "meditative",
        "ruse",
        "force",
        "acid",
        "cold",
        "electricity",
        "fire",
        "sonic",
        "air",
        "earth",
        "water",
        "good",
        "evil",
        "lawful",
        "chaotic",
        "draconic",
    }
    STRUCTURED_COMBAT_IR_KINDS: Set[str] = {"damage", "heal", "summon"}

    compiled: List[Dict[str, Any]] = []
    stats = Counter()
    category_counts = Counter()

    applicable_total = 0
    applicable_compiled = 0

    for sp in sorted(core_spells, key=lambda x: x["slug"]):
        stats["total_core_spells"] += 1
        sid = sp["_id"]
        sname = sp["name"]
        snorm = sp["normName"]
        sslug = sp["slug"]
        source_tag = f"spell:{sslug}"
        desc_full = f"{sp['summary']} {sp['desc']}".strip()
        ir_rec = ir_spells_by_norm.get(snorm)
        ir_kind = (ir_rec or {}).get("effect_kind", "")

        matched_core_buff = core_buff_by_spell_id.get(sid) or core_buff_by_norm.get(snorm)
        matched_content_buff = content_buff_by_spell_id.get(sid) or content_buff_by_norm.get(snorm)
        shadow_info = SHADOW_MAGIC_SPELLS.get(snorm)
        is_polymorph = ("polymorph" in sp["subschool"]) or (ir_kind == "polymorph")
        is_figment = any(s in sp["subschool"] for s in ("figment", "pattern", "glamer", "phantasm", "shadow"))
        is_non_instant = sp["durUnits"] not in ("inst", "none", "")

        # Extract mechanical rules from prose + IR
        extracted_conditions = extract_spell_conditions(desc_full)
        extracted_rules = compile_prose_rules(
            name=sname,
            source_tag=source_tag,
            desc=desc_full,
            is_feat=False,
            is_item=False,
        )
        # Keep genuine sense/concealment/ward RollOptions; exclude generic item-active RollOptions
        mech_rules = [
            r for r in extracted_rules
            if r["key"] != "RollOption"
            or r["option"].startswith(("self:sense:", "self:concealment:", "self:ward:"))
        ]

        # Spatial Aura extraction (e.g., Antimagic Field, Magic Circle, Silence, Invisibility Sphere)
        m_aura = RE_AURA_EMANATION.search(f"{sp['areaVal']} {desc_full[:600]}")
        if m_aura:
            rad = int(m_aura.group(1))
            if 5 <= rad <= 120:
                is_antimagic = "antimagic" in snorm
                affects = (
                    "all"
                    if is_antimagic
                    else ("self-and-allies" if (sp["saveHarmless"] or "harmless" in sp["saveDesc"]) else "enemies")
                )
                aura_slug = kebabify(sname)
                aura_option = "self:in-antimagic-field" if is_antimagic else f"self:aura:{aura_slug}"
                aura_effect: Dict[str, Any] = {
                    "inlineRules": [
                        {
                            "key": "RollOption",
                            "domain": "aura",
                            "option": aura_option,
                            "toggleable": False,
                            "defaultValue": True,
                            "placement": "hidden",
                            "label": f"{sname} (Suppresses Magic)" if is_antimagic else f"{sname} (Aura Effect)",
                            "sourceTag": f"{source_tag}:aura-effect",
                        },
                    ],
                }
                if (
                    not is_antimagic
                    and sp["saveType"] in SAVE_KEYS
                    and not (sp["saveHarmless"] or "harmless" in sp["saveDesc"])
                ):
                    aura_effect["save"] = {
                        "type": sp["saveType"],
                        "dc": f"10 + {int(sp['level'])}",
                    }
                aura_rule: Dict[str, Any] = {
                    "key": "Aura",
                    "slug": aura_slug,
                    "radiusFt": rad,
                    "shape": "emanation",
                    "affects": affects,
                    "suppressesMagic": is_antimagic,
                    "effects": [aura_effect],
                    "label": sname,
                    "sourceTag": source_tag,
                }
                if not validate_rule_element_py(aura_rule):
                    mech_rules.append(aura_rule)

        # Enrich from IR mechanics (Stoneskin DR pool, Protection from Energy pool, Polymorph, Buffs)
        ir_mech = (ir_rec or {}).get("mechanics") if isinstance((ir_rec or {}).get("mechanics"), dict) else {}
        if ir_kind == "dr_pool" or snorm == "stoneskin":
            dr_amt = int(ir_mech.get("dr_amount") or 10)
            dr_bp = ir_mech.get("dr_bypass") or ["adamantine"]
            pool_f = ir_mech.get("pool_formula") or "min(150, @cl * 10)"
            r_dr = {
                "key": "ResistanceDR",
                "kind": "dr",
                "value": dr_amt,
                "bypass": {"logic": "or", "traits": dr_bp},
                "poolMax": pool_f,
                "label": sname,
                "sourceTag": source_tag,
            }
            if not validate_rule_element_py(r_dr):
                mech_rules.insert(0, r_dr)
        elif ir_kind == "energy_pool" or "protection from energy" in snorm:
            etypes = ir_mech.get("energy_types") or ["acid", "cold", "electricity", "fire", "sonic"]
            pool_f = ir_mech.get("pool_formula") or "min(120, @cl * 12)"
            r_ep = {
                "key": "ResistanceDR",
                "kind": "energy-resistance",
                "value": 999,
                "energyTypes": etypes,
                "poolMax": pool_f,
                "label": sname,
                "sourceTag": source_tag,
            }
            if not validate_rule_element_py(r_ep):
                mech_rules.insert(0, r_ep)

        if is_polymorph:
            size_raw = str(ir_mech.get("target_size") or "Medium").lower()
            target_size = SIZE_NAME_TO_KEY.get(size_raw, "med")
            ab_bonuses: Dict[str, Dict[str, Any]] = {}
            if isinstance(ir_mech.get("str_bonus"), (int, float)) and ir_mech["str_bonus"]:
                ab_bonuses["str"] = {"value": int(ir_mech["str_bonus"]), "bonusType": "size"}
            if isinstance(ir_mech.get("dex_bonus"), (int, float)) and ir_mech["dex_bonus"]:
                ab_bonuses["dex"] = {"value": int(ir_mech["dex_bonus"]), "bonusType": "size"}
            if isinstance(ir_mech.get("con_bonus"), (int, float)) and ir_mech["con_bonus"]:
                ab_bonuses["con"] = {"value": int(ir_mech["con_bonus"]), "bonusType": "size"}
            poly_rule: Dict[str, Any] = {
                "key": "PolymorphForm",
                "subschoolTag": infer_polymorph_subschool_tag(sname),
                "formName": str(ir_mech.get("form_name") or sname),
                "targetSize": target_size,
                "abilityBonuses": ab_bonuses,
                "meldGearPolicy": "meld-all-non-constant",
                "respectsWildArmorEnchant": True,
                "suppressNonPolymorphSizeSpells": True,
                "label": sname,
                "sourceTag": source_tag,
            }
            if isinstance(ir_mech.get("nac_bonus"), (int, float)) and ir_mech["nac_bonus"] > 0:
                poly_rule["naturalArmorBonus"] = int(ir_mech["nac_bonus"])
            if isinstance(ir_mech.get("fly_sq"), (int, float)) and ir_mech["fly_sq"] > 0:
                poly_rule["speeds"] = {"fly": int(ir_mech["fly_sq"]) * 5}
            if not validate_rule_element_py(poly_rule):
                mech_rules.insert(0, poly_rule)

        # Applicable effect-bearing spells (non-instantaneous or condition/buff/debuff/defense/polymorph/shadow/illusion)
        is_applicable_spell = bool(
            matched_core_buff
            or matched_content_buff
            or shadow_info
            or is_polymorph
            or is_figment
            or ir_kind in APPLICABLE_IR_KINDS
            or extracted_conditions
            or mech_rules
            or is_non_instant
        )

        if not is_applicable_spell:
            stats["skipped_instantaneous_non_effect"] += 1
            continue

        applicable_total += 1

        # Only compile spells backed by genuine buff link, IR effect_kind, shadow/polymorph/figment,
        # extracted mechanical rules/conditions, curated spell overlay ID, or structured YAML fields
        # (subschool, normalized descriptors, saveType, area/template, or combat IR kind).
        subschools_norm = {s.lower().strip() for s in sp["subschool"]}
        descriptors_norm = _normalize_spell_descriptors(sp["descriptors"])
        is_curated_spell = sid in curated_ids
        has_legacy_grounded = bool(
            matched_core_buff
            or matched_content_buff
            or shadow_info
            or is_polymorph
            or is_figment
            or ir_kind in APPLICABLE_IR_KINDS
            or extracted_conditions
            or mech_rules
            or (subschools_norm & STRUCTURED_TRACKED_SUBSCHOOLS)
            or (descriptors_norm & STRUCTURED_CORE_DESCRIPTORS)
        )
        has_struct_subschool = bool(subschools_norm & STRUCTURED_CONJ_DIV_HEAL_SUBSCHOOLS)
        has_struct_descriptor = bool(descriptors_norm & STRUCTURED_EXT_DESCRIPTORS)
        has_struct_area_save = bool(
            sp["saveType"] in SAVE_KEYS
            or sp["areaVal"]
            or sp["hasTemplate"]
            or ir_kind in STRUCTURED_COMBAT_IR_KINDS
        )
        has_grounded_effect = bool(
            has_legacy_grounded
            or is_curated_spell
            or has_struct_subschool
            or has_struct_descriptor
            or has_struct_area_save
        )

        if not has_grounded_effect:
            stats["applicable_uncompiled_utility"] += 1
            continue

        # Determine targetScope, personalRangeGuard, applyOn
        is_personal = (sp["rngUnits"] == "personal") or (sp["targetVal"] == "you")
        has_save = sp["saveType"] in SAVE_KEYS and not sp["saveHarmless"] and "harmless" not in sp["saveDesc"]
        is_attack = sp["actionType"] in ("rsak", "msak", "rwak", "mwak")

        if is_personal:
            target_scope = "self"
        elif is_figment and any(s in sp["subschool"] for s in ("figment", "pattern")) or ir_kind in ("hazard_zone", "grapple_zone"):
            target_scope = "canvas-marker"
        elif sp["hasTemplate"] or sp["areaVal"]:
            if sp["saveHarmless"] or "harmless" in sp["saveDesc"] or ir_kind == "buff":
                target_scope = "allies-in-template"
            elif has_save or ir_kind in ("debuff", "condition_aoe"):
                target_scope = "enemies-in-template"
            else:
                target_scope = "targets-in-template"
        else:
            target_scope = "target"

        if has_save:
            apply_on = "saved-partial" if ("partial" in sp["saveDesc"] or "half" in sp["saveDesc"]) else "failed-save"
        elif is_attack and not sp["saveHarmless"]:
            apply_on = "hit"
        else:
            apply_on = "cast"

        duration = normalize_spell_duration(sp, desc_full)

        # Build the SpellEffectLink rule
        link_rule: Dict[str, Any] = {
            "key": "SpellEffectLink",
            "targetScope": target_scope,
            "applyOn": apply_on,
            "personalRangeGuard": is_personal,
            "duration": duration,
            "label": sname,
            "sourceTag": source_tag,
        }

        if shadow_info:
            link_rule["shadowMagic"] = {
                "spellKey": shadow_info[0],
                "baseReality": shadow_info[1],
                "allowSolidShadows": True,
            }

        link_kind = ""
        if matched_core_buff and not shadow_info and not is_polymorph:
            link_rule["effectUuid"] = rewrite_pf1_uuid(matched_core_buff["uuid"])
            link_kind = "core-buff-uuid"
            stats["linked_core_buff_uuid"] += 1
        else:
            # Build compact inlineEffect
            inline_rules: List[Dict[str, Any]] = []
            if matched_content_buff:
                inline_rules.extend(transpile_foundry_doc_changes(matched_content_buff, source_tag))
                link_kind = "content-buff-inline"
                stats["linked_content_buff_inline"] += 1
            for mr in mech_rules:
                # Avoid duplicate selectors if content buff already had them
                inline_rules.append(mr)

            # Dedupe inline rules
            dedup_inline: List[Dict[str, Any]] = []
            seen_ir: Set[str] = set()
            for r in inline_rules:
                sig = json.dumps(r, sort_keys=True, separators=(",", ":"))
                if sig not in seen_ir:
                    seen_ir.add(sig)
                    dedup_inline.append(r)

            # Ensure at least one declarative state marker if no numeric/condition rules were extracted
            if not dedup_inline and not extracted_conditions:
                dedup_inline.append({
                    "key": "RollOption",
                    "domain": "spell",
                    "option": f"self:spell:{kebabify(sname)}",
                    "toggleable": False,
                    "defaultValue": True,
                    "placement": "hidden",
                    "label": sname,
                    "sourceTag": source_tag,
                })

            # Classify inlineEffect subType
            if is_figment or shadow_info:
                ie_subtype = "figment"
            elif sp["hasTemplate"] and ("emanation" in sp["areaVal"] or "aura" in snorm):
                ie_subtype = "aura"
            elif has_save or ir_kind in ("debuff", "condition_aoe", "hazard_zone", "grapple_zone") or (extracted_conditions and not sp["saveHarmless"] and not is_personal):
                ie_subtype = "debuff"
            else:
                ie_subtype = "spell"

            inline_eff: Dict[str, Any] = {
                "name": sname,
                "subType": ie_subtype,
                "rules": dedup_inline,
            }
            if extracted_conditions:
                inline_eff["conditions"] = extracted_conditions

            link_rule["effectUuid"] = None
            link_rule["inlineEffect"] = inline_eff
            if not link_kind:
                if shadow_info:
                    link_kind = "shadow-magic"
                elif is_polymorph:
                    link_kind = "polymorph"
                elif ie_subtype == "figment":
                    link_kind = "figment-illusion"
                elif not has_legacy_grounded:
                    if is_curated_spell:
                        link_kind = "curated-spell-overlay"
                    elif has_struct_subschool:
                        link_kind = "structured-subschool"
                    elif has_struct_descriptor:
                        link_kind = "structured-descriptor"
                    else:
                        link_kind = "structured-area-save"
                elif ie_subtype == "debuff":
                    link_kind = "debuff-condition"
                else:
                    link_kind = "buff-defense"
                stats[f"inline_{link_kind}"] += 1

        errs = validate_rule_element_py(link_rule)
        if errs:
            stats["validation_failed"] += 1
            continue

        applicable_compiled += 1
        category_counts[link_kind] += 1
        compiled.append({
            "spellId": f"spell:{sslug}",
            "name": sname,
            "uuid": sp["uuid"],
            "school": sp["school"],
            "level": sp["level"],
            "linkKind": link_kind,
            "effectLink": link_rule,
        })

    coverage = {
        "totalCoreSpells": stats["total_core_spells"],
        "baselineCoreBuffs": len(core_buffs),
        "baselineCoveragePct": round(100.0 * len(core_buffs) / max(1, stats["total_core_spells"]), 2),
        "applicableSpells": applicable_total,
        "compiledSpellLinks": applicable_compiled,
        "applicableCoveragePct": round(100.0 * applicable_compiled / max(1, applicable_total), 2),
        "allCoreSpellsCoveragePct": round(100.0 * applicable_compiled / max(1, stats["total_core_spells"]), 2),
        "skippedInstantaneousNonEffect": stats["skipped_instantaneous_non_effect"],
        "byLinkKind": dict(sorted(category_counts.items())),
        "validationErrors": stats["validation_failed"],
    }

    pack_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "original_book_verified": False,
        "totalCoreSpells": stats["total_core_spells"],
        "applicableSpells": applicable_total,
        "compiledCount": len(compiled),
        "applicableCoveragePct": coverage["applicableCoveragePct"],
        "allCoreSpellsCoveragePct": coverage["allCoreSpellsCoveragePct"],
        "spells": compiled,
    }
    return pack_obj, coverage


# ---------------------------------------------------------------------------
# Stage 2C: Compile Item / Feat / Buff Rules (`compiled_item_rules.json`)
# ---------------------------------------------------------------------------


def compile_ir_bonuses(bonuses: Sequence[Dict[str, Any]], name: str, source_tag: str, extra_preds: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for b in bonuses:
        raw_tgt = str(b.get("target") or "")
        sel = normalize_legacy_target(raw_tgt)
        if not sel:
            continue
        bt = normalize_bonus_type(str(b.get("bonus_type") or "untyped"), raw_tgt)
        cond_txt = str(b.get("condition") or "").strip()
        preds: List[Any] = list(extra_preds or [])
        if cond_txt:
            extracted = extract_predicates_from_phrase(cond_txt)
            if extracted:
                preds.extend(extracted)
            else:
                preds.append(f"condition:{kebabify(cond_txt[:48])}")
        r = make_flat_modifier(sel, b.get("formula"), bt, name, source_tag, predicate=preds or None)
        if r and not validate_rule_element_py(r):
            out.append(r)
    return out


def compile_item_feat_buff_pack(
    core_magic_items: List[Dict[str, Any]],
    content_wondrous: List[Dict[str, Any]],
    core_feats: List[Dict[str, Any]],
    content_feats: List[Dict[str, Any]],
    core_buffs: List[Dict[str, Any]],
    content_buffs: List[Dict[str, Any]],
    ir_items_by_norm: Dict[str, Dict[str, Any]],
    ir_feats_by_norm: Dict[str, Dict[str, Any]],
    ir_buffs_by_norm: Dict[str, Dict[str, Any]],
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    curated_feats = build_curated_feat_templates()

    pack_groups: List[Tuple[str, str, List[Dict[str, Any]]]] = [
        ("pf1-core/magic-items", "item", core_magic_items),
        ("pf1-content/pf-wondrous", "item", content_wondrous),
        ("pf1-core/feats", "feat", core_feats),
        ("pf1-content/pf-feats", "feat", content_feats),
        ("pf1-core/buffs", "buff", core_buffs),
        ("pf1-content/pf-buffs", "buff", content_buffs),
    ]

    compiled_entries: List[Dict[str, Any]] = []
    per_pack_stats: Dict[str, Dict[str, Any]] = {}
    rule_type_counts: Counter[str] = Counter()

    total_docs = 0
    total_prose_only = 0
    total_prose_automated = 0
    total_docs_automated = 0
    baseline_structured_changes = 0
    validation_errors = 0

    for pack_label, domain_kind, docs in pack_groups:
        p_total = len(docs)
        p_prose = 0
        p_prose_auto = 0
        p_auto = 0
        p_base_ch = 0

        for doc in docs:
            total_docs += 1
            if doc["changes"]:
                p_base_ch += 1
                baseline_structured_changes += 1
            if doc["isProseOnly"]:
                p_prose += 1
                total_prose_only += 1

            nm = doc["name"]
            nn = doc["normName"]
            source_tag = f"{domain_kind}:{doc['slug']}"
            rules: List[Dict[str, Any]] = []
            seen_sig: Set[str] = set()

            def push_rules(rlist: Iterable[Dict[str, Any]]) -> None:
                nonlocal validation_errors
                for r in rlist:
                    errs = validate_rule_element_py(r)
                    if errs:
                        validation_errors += 1
                        continue
                    sig = json.dumps(r, sort_keys=True, separators=(",", ":"))
                    if sig not in seen_sig:
                        seen_sig.add(sig)
                        rules.append(r)

            # 1. Curated Tier-B templates (for iconic feats)
            if domain_kind == "feat" and nn in curated_feats:
                push_rules(curated_feats[nn])

        # 2. Direct Foundry `changes:` + `changeFlags:` + structured `dr:`/`eres:`
            if doc["changes"] or doc["changeFlags"] or doc["structDr"] or doc["structEres"]:
                push_rules(transpile_foundry_doc_changes(doc, source_tag))

            # 3. Structured IR record enrichment
            if domain_kind == "item" and nn in ir_items_by_norm:
                ir_it = ir_items_by_norm[nn]
                dep_preds: List[Any] = [
                    {"or": ["self:class:alchemist", "self:class:investigator"]}
                    if d.split(":")[-1] == "extracts"
                    else f"self:feature:{d.split(':')[-1]}"
                    for d in (ir_it.get("depends_on") or [])
                    if d
                ]
                push_rules(compile_ir_bonuses(ir_it.get("bonuses") or [], nm, source_tag, extra_preds=dep_preds or None))
                # If item has granted_actions in IR, emit clean activated RollOption
                if ir_it.get("granted_actions") and not any(r["key"] == "RollOption" for r in rules):
                    act_raw = str(ir_it.get("activation") or "standard").lower()
                    act_cost = act_raw if act_raw in ("passive", "free", "swift", "move", "standard") else "standard"
                    ro: Dict[str, Any] = {
                        "key": "RollOption",
                        "domain": "all",
                        "option": f"self:item-active:{kebabify(nm)}",
                        "toggleable": True,
                        "defaultValue": False,
                        "placement": "sheet-actions",
                        "actionCost": act_cost,
                        "label": nm,
                        "sourceTag": source_tag,
                    }
                    if dep_preds:
                        ro["predicate"] = dep_preds
                    upd = ir_it.get("uses_per_day")
                    if isinstance(upd, int) and upd > 0:
                        ro["resourceCost"] = {"poolTag": f"uses:{kebabify(nm)}", "amount": 1, "per": "use"}
                    push_rules([ro])
            elif domain_kind == "feat" and nn in ir_feats_by_norm:
                ir_ft = ir_feats_by_norm[nn]
                push_rules(compile_ir_bonuses(ir_ft.get("bonuses") or [], nm, source_tag))
            elif domain_kind == "buff" and nn in ir_buffs_by_norm:
                ir_bf = ir_buffs_by_norm[nn]
                push_rules(compile_ir_bonuses(ir_bf.get("bonuses") or [], nm, source_tag))

            # 4. Generalized prose + contextNotes rule-shape compilation
            # Run if rules is still empty or to lift contextNotes/defenses/dice/stat-replacements
            prose_rules = compile_prose_rules(
                name=nm,
                source_tag=source_tag,
                desc=f"{doc['summary']} {doc['desc']}".strip(),
                context_notes=doc.get("contextNotes", ()),
                tags=doc.get("tags", ()),
                uses_per=doc.get("usesPer", ""),
                uses_max=doc.get("usesMax", 0),
                is_feat=(domain_kind == "feat"),
                is_item=(domain_kind == "item"),
            )
            if not rules:
                push_rules(prose_rules)
            else:
                # Only append complementary rule kinds not already present (e.g., ResistanceDR, DamageDice, StatReplacement, CriticalSpec, MetamagicModifier, ChoiceSet)
                existing_keys = {r["key"] for r in rules}
                for pr in prose_rules:
                    if pr["key"] not in existing_keys and pr["key"] != "RollOption":
                        push_rules([pr])

            if rules:
                p_auto += 1
                total_docs_automated += 1
                if doc["isProseOnly"]:
                    p_prose_auto += 1
                    total_prose_automated += 1
                for r in rules:
                    rule_type_counts[r["key"]] += 1
                compiled_entries.append({
                    "id": source_tag,
                    "name": nm,
                    "uuid": doc["uuid"],
                    "pack": pack_label,
                    "kind": domain_kind,
                    "wasProseOnly": doc["isProseOnly"],
                    "rules": rules,
                })

        per_pack_stats[pack_label] = {
            "totalDocs": p_total,
            "baselineStructuredChanges": p_base_ch,
            "baselineProseOnly": p_prose,
            "automatedTotal": p_auto,
            "automatedTotalPct": round(100.0 * p_auto / max(1, p_total), 2),
            "proseOnlyAutomated": p_prose_auto,
            "proseOnlyAutomationPct": round(100.0 * p_prose_auto / max(1, p_prose), 2),
        }

    compiled_entries.sort(key=lambda x: (x["pack"], x["id"], x["uuid"]))
    backlog_cov_pct = round(100.0 * total_prose_automated / max(1, total_prose_only), 2)
    overall_cov_pct = round(100.0 * total_docs_automated / max(1, total_docs), 2)

    coverage = {
        "totalDocs": total_docs,
        "baselineStructuredChanges": baseline_structured_changes,
        "baselineStructuredChangesPct": round(100.0 * baseline_structured_changes / max(1, total_docs), 2),
        "primaryProseOnlyBacklog": total_prose_only,
        "primaryProseOnlyAutomated": total_prose_automated,
        "primaryProseOnlyAutomationPct": backlog_cov_pct,
        "overallAutomatedDocs": total_docs_automated,
        "overallAutomationPct": overall_cov_pct,
        "perPack": per_pack_stats,
        "ruleTypeCounts": dict(sorted(rule_type_counts.items())),
        "validationErrors": validation_errors,
    }

    pack_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "original_book_verified": False,
        "totalDocsAudited": total_docs,
        "compiledCount": len(compiled_entries),
        "primaryProseOnlyAutomationPct": backlog_cov_pct,
        "overallAutomationPct": overall_cov_pct,
        "items": compiled_entries,
    }
    return pack_obj, coverage


# ---------------------------------------------------------------------------
# Stage 2D: Compile Traits & Alternate Racial Traits (`compiled_trait_rules.json`)
# ---------------------------------------------------------------------------


def compile_traits_pack(
    ir_dir: Path,
    content_traits: List[Dict[str, Any]],
    content_racial_traits: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    ir_traits_by_norm: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for line in (ir_dir / "traits.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        ir_traits_by_norm[norm_name(rec["name"])].append(rec)

    def match_ir_trait(doc: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        candidates = ir_traits_by_norm.get(doc["normName"], [])
        if not candidates:
            return None
        if len(candidates) == 1:
            return candidates[0]
        doc_cat = str(doc.get("traitType") or "").strip().lower()
        doc_nm = str(doc.get("name") or "").strip().lower()
        if doc_cat:
            exact_both = [
                c for c in candidates
                if str(c.get("trait_category") or "").strip().lower() == doc_cat
                and str(c.get("name") or "").strip().lower() == doc_nm
            ]
            if exact_both:
                return exact_both[0]
            by_cat = [
                c for c in candidates
                if str(c.get("trait_category") or "").strip().lower() == doc_cat
            ]
            if by_cat:
                return by_cat[0]
        by_name = [c for c in candidates if str(c.get("name") or "").strip().lower() == doc_nm]
        if by_name:
            return by_name[0]
        return candidates[0]

    ir_racial_by_norm: Dict[str, Dict[str, Any]] = {}
    for line in (ir_dir / "alternate_racial_traits.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        ir_racial_by_norm[norm_name(rec["name"])] = rec

    compiled_traits: List[Dict[str, Any]] = []
    compiled_racial: List[Dict[str, Any]] = []
    rule_counts: Counter[str] = Counter()
    validation_errors = 0

    # Curated iconic trait rules (Magical Lineage, Wayang Spellhunter, Fate's Favored)
    curated_traits: Dict[str, List[Dict[str, Any]]] = {
        "magical lineage": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "magical-lineage-reducer",
                "slotLevelAdjust": -1,
                "spontaneousCastingTime": "unchanged",
                "effects": {},
                "label": "Magical Lineage",
                "sourceTag": "trait:magical_lineage",
            },
        ],
        "wayang spellhunter": [
            {
                "key": "MetamagicModifier",
                "metamagicId": "wayang-spellhunter-reducer",
                "slotLevelAdjust": -1,
                "spontaneousCastingTime": "unchanged",
                "effects": {},
                "label": "Wayang Spellhunter",
                "sourceTag": "trait:wayang_spellhunter",
            },
        ],
        "reactionary": [
            {
                "key": "FlatModifier",
                "selector": "init",
                "value": 2,
                "bonusType": "trait",
                "label": "Reactionary",
                "sourceTag": "trait:reactionary",
            },
        ],
    }

    seen_ir_trait_ids: Set[str] = set()
    for doc in content_traits:
        nm = doc["name"]
        nn = doc["normName"]
        ir_t = match_ir_trait(doc)
        if ir_t and ir_t.get("id"):
            seen_ir_trait_ids.add(str(ir_t["id"]))
        tid = (ir_t or {}).get("id") or f"trait:{doc['slug']}"
        rules: List[Dict[str, Any]] = []
        seen_sig: Set[str] = set()

        def push(rlist: Iterable[Dict[str, Any]]) -> None:
            nonlocal validation_errors
            for r in rlist:
                if validate_rule_element_py(r):
                    validation_errors += 1
                    continue
                sig = json.dumps(r, sort_keys=True, separators=(",", ":"))
                if sig not in seen_sig:
                    seen_sig.add(sig)
                    rules.append(r)

        if nn in curated_traits:
            push(curated_traits[nn])
        if ir_t and ir_t.get("bonuses"):
            push(compile_ir_bonuses(ir_t["bonuses"], nm, tid))
        if doc["changes"] or doc["changeFlags"]:
            push(transpile_foundry_doc_changes(doc, tid))
        prose_r = compile_prose_rules(
            name=nm,
            source_tag=tid,
            desc=f"{doc['summary']} {doc['desc']}".strip(),
            context_notes=doc.get("contextNotes", ()),
            tags=doc.get("tags", ()),
            uses_per=doc.get("usesPer", ""),
            is_trait=True,
            default_bonus_type="trait",
        )
        if not rules:
            push(prose_r)
        else:
            existing_keys = {r["key"] for r in rules}
            for pr in prose_r:
                if pr["key"] not in existing_keys and pr["key"] != "RollOption":
                    push([pr])

        # Wave 4B (#22.6 / #6.12): Always emit canonical traits (including prose-only with rules: [])
        # so all 404 previously dropped IR traits (Adopted, Clever Wordplay, Criminal, Helpful,
        # Internal Compass, Irrepressible, Killer, Hard to Kill, etc.) resolve cleanly.
        for r in rules:
            rule_counts[r["key"]] += 1
        compiled_traits.append({
            "traitId": tid,
            "name": nm,
            "uuid": doc["uuid"],
            "category": (ir_t or {}).get("trait_category") or doc.get("traitType") or doc.get("subType") or "general",
            "rules": rules,
        })

    # Also include ALL remaining structured IR traits not matched by pf-traits YAML name
    for nn, ir_list in sorted(ir_traits_by_norm.items()):
        for ir_t in ir_list:
            tid = ir_t["id"]
            if tid in seen_ir_trait_ids:
                continue
            nm = ir_t["name"]
            rules = []
            if nn in curated_traits:
                rules.extend(curated_traits[nn])
            if ir_t.get("bonuses"):
                rules.extend(compile_ir_bonuses(ir_t["bonuses"], nm, tid))
            if not rules and ir_t.get("mechanics"):
                rules.extend(
                    compile_prose_rules(
                        name=nm,
                        source_tag=tid,
                        desc=str(ir_t["mechanics"]),
                        is_trait=True,
                        default_bonus_type="trait",
                    )
                )
            valid_rules = [r for r in rules if not validate_rule_element_py(r)]
            for r in valid_rules:
                rule_counts[r["key"]] += 1
            compiled_traits.append({
                "traitId": tid,
                "name": nm,
                "category": ir_t.get("trait_category") or "general",
                "rules": valid_rules,
            })

    # Alternate Racial Traits (emit ALL content + IR ARTs, keeping rules: [] when prose-only)
    seen_racial_norms: Set[str] = set()
    seen_racial_ids: Set[str] = set()
    for doc in content_racial_traits:
        nm = doc["name"]
        nn = doc["normName"]
        seen_racial_norms.add(nn)
        ir_rt = ir_racial_by_norm.get(nn)
        rtid = (ir_rt or {}).get("id") or f"racial_trait:{doc['slug']}"
        seen_racial_ids.add(rtid)
        rules = []
        seen_sig = set()

        def push_rt(rlist: Iterable[Dict[str, Any]]) -> None:
            nonlocal validation_errors
            for r in rlist:
                if validate_rule_element_py(r):
                    validation_errors += 1
                    continue
                sig = json.dumps(r, sort_keys=True, separators=(",", ":"))
                if sig not in seen_sig:
                    seen_sig.add(sig)
                    rules.append(r)

        if doc["changes"] or doc["changeFlags"]:
            push_rt(transpile_foundry_doc_changes(doc, rtid))
        prose_r = compile_prose_rules(
            name=nm,
            source_tag=rtid,
            desc=f"{doc['summary']} {doc['desc']}".strip(),
            context_notes=doc.get("contextNotes", ()),
            tags=doc.get("tags", ()),
            uses_per=doc.get("usesPer", ""),
            is_trait=True,
            default_bonus_type="racial",
        )
        if not rules:
            push_rt(prose_r)
        else:
            existing_keys = {r["key"] for r in rules}
            for pr in prose_r:
                if pr["key"] not in existing_keys and pr["key"] != "RollOption":
                    push_rt([pr])

        for r in rules:
            rule_counts[r["key"]] += 1
        entry: Dict[str, Any] = {
            "traitId": rtid,
            "name": nm,
            "uuid": doc["uuid"],
            "race": (ir_rt or {}).get("race") or "",
            "raceSlug": (ir_rt or {}).get("race_slug") or "",
            "isAlternate": bool((ir_rt or {}).get("is_alternate", False)),
            "replacesTraits": list((ir_rt or {}).get("replaces_traits") or []),
            "rules": rules,
        }
        compiled_racial.append(entry)

    # Also emit ALL remaining IR Alternate Racial Traits not matched by pf-racial-traits YAML
    for nn, ir_rt in sorted(ir_racial_by_norm.items()):
        rtid = ir_rt["id"]
        if nn in seen_racial_norms or rtid in seen_racial_ids:
            continue
        nm = ir_rt["name"]
        rules = []
        if ir_rt.get("mechanics"):
            rules.extend(
                compile_prose_rules(
                    name=nm,
                    source_tag=rtid,
                    desc=str(ir_rt["mechanics"]),
                    is_trait=True,
                    default_bonus_type="racial",
                )
            )
        valid_rules = [r for r in rules if not validate_rule_element_py(r)]
        for r in valid_rules:
            rule_counts[r["key"]] += 1
        compiled_racial.append({
            "traitId": rtid,
            "name": nm,
            "race": ir_rt.get("race") or "",
            "raceSlug": ir_rt.get("race_slug") or "",
            "isAlternate": bool(ir_rt.get("is_alternate", True)),
            "replacesTraits": list(ir_rt.get("replaces_traits") or []),
            "rules": valid_rules,
        })

    compiled_traits.sort(key=lambda x: (x["traitId"], x.get("uuid", "")))
    compiled_racial.sort(key=lambda x: (x["traitId"], x.get("uuid", "")))

    coverage = {
        "totalIrTraits": len(ir_traits_by_norm),
        "totalFoundryTraits": len(content_traits),
        "compiledTraits": len(compiled_traits),
        "traitsAutomationPct": round(100.0 * len(compiled_traits) / max(1, len(content_traits)), 2),
        "totalIrRacialTraits": len(ir_racial_by_norm),
        "totalFoundryRacialTraits": len(content_racial_traits),
        "compiledRacialTraits": len(compiled_racial),
        "racialTraitsAutomationPct": round(100.0 * len(compiled_racial) / max(1, len(content_racial_traits)), 2),
        "ruleTypeCounts": dict(sorted(rule_counts.items())),
        "validationErrors": validation_errors,
    }

    pack_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "original_book_verified": False,
        "compiledTraitsCount": len(compiled_traits),
        "compiledRacialTraitsCount": len(compiled_racial),
        "traits": compiled_traits,
        "racialTraits": compiled_racial,
    }
    return pack_obj, coverage


# ---------------------------------------------------------------------------
# Stage 2E: Compile Archetype Rules (`compiled_archetype_rules.json`)
# ---------------------------------------------------------------------------


def compile_archetypes_pack(
    ir_dir: Path,
    class_ability_uuid_by_norm: Dict[str, str],
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    # Load base class feature unlock levels from classes.jsonl for automatic delay detection
    base_feature_levels: Dict[str, int] = {}
    classes_path = ir_dir / "classes.jsonl"
    if classes_path.exists():
        for line in classes_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            crec = json.loads(line)
            for feat in crec.get("features") or []:
                fid = feat.get("id")
                ml = feat.get("min_level")
                if fid and isinstance(ml, int):
                    base_feature_levels[fid] = ml

    # Collect archetypes from archetypes.jsonl + shards/archetypes_*.json (includes Cave Druid!)
    raw_archs_by_id: Dict[str, Dict[str, Any]] = {}
    for line in (ir_dir / "archetypes.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        raw_archs_by_id[rec["id"]] = rec

    shards_dir = ir_dir / "shards"
    if shards_dir.exists():
        for sf in sorted(shards_dir.glob("archetypes_*.json")):
            for rec in json.loads(sf.read_text(encoding="utf-8")):
                if rec.get("id") and rec["id"] not in raw_archs_by_id:
                    raw_archs_by_id[rec["id"]] = rec

    compiled: List[Dict[str, Any]] = []
    validation_errors = 0
    delayed_count = 0

    for arch_id in sorted(raw_archs_by_id.keys()):
        rec = raw_archs_by_id[arch_id]
        name = rec["name"]
        base_class = rec["base_class"]
        base_class_tag = normalize_class_tag(base_class)

        replaces = [{"featureTag": f} for f in (rec.get("replaces_features") or []) if f]
        adds_raw = rec.get("adds_features") or []

        # Data-driven alters + explicit delayToLevel detection (avoids false positives on upgrades like Beastmorph Mutagen)
        alters: List[Dict[str, Any]] = []
        stack_notes_l = str(rec.get("stacking_notes") or "").lower()
        for alt_tag in (rec.get("alters_features") or []):
            if not alt_tag:
                continue
            alt_entry: Dict[str, Any] = {"featureTag": alt_tag}
            alt_short = alt_tag.split(":")[-1].replace("_", " ").lower()
            base_lvl = base_feature_levels.get(alt_tag, 1)
            best_delay: Optional[int] = None

            for af in adds_raw:
                af_name = str(af.get("name") or "").lower()
                af_sum = str(af.get("summary") or "").lower()
                af_min = int(af.get("min_level") or 1)
                if alt_short in af_sum:
                    m_dl = re.search(
                        rf"{re.escape(alt_short)}\s*\(?[^.,;()&]{{0,18}}?(?:starts?\s+at|delayed\s+to|begins?\s+at|gained\s+at)\s+(?:level\s+|l)(\d+)",
                        af_sum,
                    )
                    if m_dl:
                        d_lvl = int(m_dl.group(1))
                        if d_lvl > base_lvl:
                            best_delay = max(best_delay or 0, d_lvl)
                if alt_short in af_name and af_min > base_lvl and (
                    "delayed to" in stack_notes_l or "starts at level" in af_sum or "delayed to" in af_sum
                ):
                    best_delay = max(best_delay or 0, af_min)

            if best_delay is None and alt_short in stack_notes_l:
                m_sn = re.search(
                    rf"{re.escape(alt_short)}\s*\(?[^.,;()]{{0,18}}?delayed\s+to\s+(?:level\s+|l)(\d+)",
                    stack_notes_l,
                )
                if m_sn:
                    d_lvl = int(m_sn.group(1))
                    if d_lvl > base_lvl:
                        best_delay = d_lvl

            if best_delay is not None and best_delay > 0:
                alt_entry["delayToLevel"] = best_delay
                delayed_count += 1
            alters.append(alt_entry)

        adds: List[Dict[str, Any]] = []
        for af in adds_raw:
            af_name = str(af.get("name") or "").strip()
            af_tag = str(af.get("id") or f"archetype_feature:{base_class_tag}:{slugify(name)}:{slugify(af_name)}")
            af_lvl = max(1, int(af.get("min_level") or 1))
            matched_uuid = class_ability_uuid_by_norm.get(norm_name(af_name))
            if not matched_uuid:
                matched_uuid = f"Compendium.pf1-next.class-abilities.Item.{slugify(af_tag)}"
            adds.append({
                "uuid": rewrite_pf1_uuid(matched_uuid),
                "featureTag": af_tag,
                "level": af_lvl,
            })

        overrides: Dict[str, Any] = {}
        align_ov = rec.get("alignment_override")
        if isinstance(align_ov, str) and align_ov.strip():
            allowed = parse_alignment_clause_allowed(align_ov + " alignment")
            if allowed:
                overrides["alignmentAllowed"] = sorted(allowed)
            else:
                overrides["alignmentAllowed"] = [align_ov.strip()]
        elif isinstance(align_ov, list) and align_ov:
            overrides["alignmentAllowed"] = [str(x).strip() for x in align_ov if str(x).strip()]

        cast_ov = rec.get("casting_stat_override")
        if isinstance(cast_ov, str) and cast_ov.strip():
            ab = ABILITY_NAME_MAP.get(cast_ov.strip().lower())
            if ab:
                overrides["castingAbility"] = ab

        rule: Dict[str, Any] = {
            "key": "ArchetypeReplace",
            "id": arch_id,
            "label": name,
            "sourceTag": arch_id,
            "baseClassTag": base_class_tag,
            "replaces": replaces,
            "alters": alters,
            "adds": adds,
        }
        if overrides:
            rule["overrides"] = overrides

        errs = validate_rule_element_py(rule)
        if errs:
            validation_errors += 1
            continue

        entry: Dict[str, Any] = {
            "archetypeId": arch_id,
            "name": name,
            "baseClass": base_class,
            "baseClassTag": base_class_tag,
            "sourceBook": rec.get("source_book") or "",
            "stackingNotes": rec.get("stacking_notes") or "",
            "rule": rule,
        }
        if rec.get("mutually_exclusive_with"):
            entry["mutuallyExclusiveWith"] = list(rec["mutually_exclusive_with"])
        if "unchained_monk_compatible" in rec:
            entry["unchainedMonkCompatible"] = bool(rec["unchained_monk_compatible"])
        compiled.append(entry)

    coverage = {
        "totalArchetypes": len(compiled),
        "delayedFeaturesCompiled": delayed_count,
        "validationErrors": validation_errors,
    }
    pack_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "original_book_verified": False,
        "totalCount": len(compiled),
        "archetypes": compiled,
    }
    return pack_obj, coverage


# ---------------------------------------------------------------------------
# Stage 2F: Compile Normalized EitR 2021 Manifest (`eitr_2021_overrides.json`)
# ---------------------------------------------------------------------------


def compile_eitr_manifest(eitr_raw: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    universal_rules_map: Dict[str, List[Dict[str, Any]]] = {
        "eitr_2021:risky_strike": [
            {
                "key": "RollOption",
                "domain": "attack",
                "option": "self:mode:risky-strike",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "rulesetScope": "eitr_2021",
                "predicate": [{"gte": ["actor:bab", 1]}],
                "label": "Risky Strike",
                "sourceTag": "eitr_2021:risky_strike",
            },
            {
                "key": "FlatModifier",
                "selector": ["attack", "cmb"],
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:risky-strike", {"gte": ["actor:bab", 1]}],
                "label": "Risky Strike",
                "sourceTag": "eitr_2021:risky_strike",
            },
            {
                "key": "FlatModifier",
                "selector": "damage",
                "value": "1 + floor(@attributes.bab.total / 4)",
                "bonusType": "untyped",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:risky-strike", {"or": ["item:off-hand", "item:natural-secondary"]}],
                "label": "Risky Strike (Off-Hand / Secondary)",
                "sourceTag": "eitr_2021:risky_strike",
            },
            {
                "key": "FlatModifier",
                "selector": "damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 2",
                "bonusType": "untyped",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:risky-strike", {"nor": ["item:held:2h", "item:off-hand", "item:natural-secondary"]}],
                "label": "Risky Strike",
                "sourceTag": "eitr_2021:risky_strike",
            },
            {
                "key": "FlatModifier",
                "selector": "melee-damage",
                "value": "(1 + floor(@attributes.bab.total / 4)) * 3",
                "bonusType": "untyped",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:risky-strike", "item:held:2h"],
                "label": "Risky Strike (2H)",
                "sourceTag": "eitr_2021:risky_strike",
            },
        ],
        "eitr_2021:defensive_stance": [
            {
                "key": "RollOption",
                "domain": "ac",
                "option": "self:mode:defensive-stance",
                "toggleable": True,
                "defaultValue": False,
                "placement": "combat-dock",
                "actionCost": "free",
                "rulesetScope": "eitr_2021",
                "predicate": [{"gte": ["actor:bab", 1]}],
                "label": "Defensive Stance",
                "sourceTag": "eitr_2021:defensive_stance",
            },
            {
                "key": "FlatModifier",
                "selector": ["melee-attack", "cmb"],
                "value": "-(1 + floor(@attributes.bab.total / 4))",
                "bonusType": "penalty",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:defensive-stance", {"gte": ["actor:bab", 1]}],
                "label": "Defensive Stance",
                "sourceTag": "eitr_2021:defensive_stance",
            },
            {
                "key": "FlatModifier",
                "selector": "ac",
                "value": "1 + floor(@attributes.bab.total / 4)",
                "bonusType": "dodge",
                "rulesetScope": "eitr_2021",
                "predicate": ["self:mode:defensive-stance", {"gte": ["actor:bab", 1]}],
                "label": "Defensive Stance",
                "sourceTag": "eitr_2021:defensive_stance",
            },
        ],
        "eitr_2021:finesse_melee_weapons": [
            {
                "key": "StatReplacement",
                "target": "attack:melee",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace-if-higher",
                "rulesetScope": "eitr_2021",
                "predicate": ["item:finesse"],
                "label": "Finesse Melee Weapons (EitR)",
                "sourceTag": "eitr_2021:finesse_melee_weapons",
            },
            {
                "key": "StatReplacement",
                "target": "cmb",
                "replacesAbility": "str",
                "withAbility": "dex",
                "mode": "replace-if-higher",
                "rulesetScope": "eitr_2021",
                "predicate": ["item:finesse", "action:weapon-maneuver"],
                "label": "Finesse Weapon Maneuvers (EitR)",
                "sourceTag": "eitr_2021:finesse_melee_weapons",
            },
        ],
    }

    universal_options: List[Dict[str, Any]] = []
    for opt in eitr_raw.get("universal_combat_options", []):
        oid = opt["option_id"]
        universal_options.append({
            "optionId": oid,
            "name": opt["name"],
            "minBab": int((opt.get("gates") or {}).get("min_bab", 0)),
            "replaces1ppFeats": list(opt.get("replaces_1pp_feats") or []),
            "rules": universal_rules_map.get(oid, []),
        })

    wg_upgrades: List[Dict[str, Any]] = []
    for g in eitr_raw.get("weapon_group_rules", {}).get("group_scoped_feats", []):
        fid = normalize_feat_id(g["feat_id"]) if g.get("feat_id") else normalize_feat_id(g["name"])
        wg_upgrades.append({
            "featId": fid,
            "name": g["name"],
            "groupConstraint": g.get("group_constraint") or "",
            "choiceSetRule": {
                "key": "ChoiceSet",
                "flag": "weaponGroup",
                "prompt": f"Choose a Fighter Weapon Group for {g['name']}",
                "choices": {"query": "weapon-groups"},
                "adjustName": True,
                "rollOptionPrefix": f"self:eitr-group:{kebabify(g['name'])}",
                "eitrGroupUpgrade": True,
                "rulesetScope": "eitr_2021",
                "label": f"{g['name']} (EitR Weapon Group)",
                "sourceTag": f"eitr:{fid}",
            },
        })

    removed_feats = [
        {
            "featId": normalize_feat_id(r["feat_id"]),
            "name": r["name"],
            "replacedBy": r.get("replaced_by") or "",
            "satisfiesDownstreamPrereqs": list(r.get("satisfies_downstream_prereqs") or []),
        }
        for r in eitr_raw.get("removed_feats", [])
    ]

    merged_and_new: List[Dict[str, Any]] = []
    for m in eitr_raw.get("merged_and_new_feats", []):
        fid = normalize_feat_id(m["feat_id"]) if m.get("feat_id") else normalize_feat_id(m["name"])
        pr = m.get("prerequisites") or {}
        clauses, _ = parse_feat_prerequisites(
            name=m["name"],
            bab=pr.get("bab") or 0,
            abilities=pr.get("abilities") or {},
            prereq_feats=pr.get("prerequisite_feats") or [],
            prereq_skills="",
            prereq_text=", ".join(pr.get("other") or []),
        )
        merged_and_new.append({
            "featId": fid,
            "name": m["name"],
            "status": m.get("status") or "new",
            "absorbs1ppFeats": [normalize_feat_id(x) for x in (m.get("absorbs_1pp_feats") or [])],
            "prerequisites": clauses,
            "summary": m.get("summary") or "",
        })

    altered_feats: List[Dict[str, Any]] = []
    for a in eitr_raw.get("altered_feats", []):
        fid = normalize_feat_id(a["feat_id"])
        after = a.get("after_eitr_2021") or {}
        clauses, _ = parse_feat_prerequisites(
            name=a["name"],
            bab=after.get("bab") or 0,
            abilities=after.get("abilities") or {},
            prereq_feats=after.get("prerequisite_feats") or [],
            prereq_skills="",
            prereq_text=", ".join(after.get("other") or []),
        )
        altered_feats.append({
            "featId": fid,
            "name": a["name"],
            "afterPrerequisites": clauses,
            "effectNote": after.get("effect") or "",
        })

    added_apg_feats = [
        {
            "featId": normalize_feat_id(x["feat_id"]),
            "name": x["name"],
            "note": x.get("note") or "",
        }
        for x in eitr_raw.get("added_apg_feats", [])
    ]

    class_overrides = [
        {
            "classId": c.get("class_id") or "",
            "overrideKind": c.get("override_kind") or "",
            "replacedOrCompensatedFeature": c.get("replaced_or_compensated_feature") or "",
            "replacement": c.get("replacement") or "",
        }
        for c in eitr_raw.get("class_and_archetype_overrides", [])
    ]

    # Consolidated aliases exact parity with ElephantInTheRoom.lean & prerequisite-dag.ts
    consolidated_aliases: Dict[str, List[str]] = {
        "feat:dodge": ["feat:dodge", "feat:mobility"],
        "feat:deft_maneuvers": [
            "feat:deft_maneuvers",
            "feat:improved_disarm",
            "feat:improved_trip",
            "feat:improved_feint",
            "feat:combat_expertise",
        ],
        "feat:powerful_maneuvers": [
            "feat:powerful_maneuvers",
            "feat:improved_bull_rush",
            "feat:improved_overrun",
            "feat:improved_sunder",
            "feat:power_attack",
        ],
        "feat:unarmed_combatant": [
            "feat:unarmed_combatant",
            "feat:improved_unarmed_strike",
            "feat:improved_grapple",
        ],
        "feat:greater_two_weapon_fighting": [
            "feat:greater_two_weapon_fighting",
            "feat:improved_two_weapon_fighting",
        ],
        "feat:weapon_proficiency": [
            "feat:weapon_proficiency",
            "feat:martial_weapon_proficiency",
            "feat:exotic_weapon_proficiency",
        ],
        "feat:catch_off_guard": ["feat:catch_off_guard", "feat:throw_anything"],
        "feat:scorpion_stance": ["feat:scorpion_stance", "feat:scorpion_style"],
        "feat:agile_combatant": ["feat:agile_combatant", "feat:agile_maneuvers"],
    }

    catalog_scope = eitr_raw.get("catalog_scope") or {}
    total_feats_in_pdf = int(catalog_scope.get("total_feats_in_pdf") or 187)

    # Validate all embedded rules
    val_errs = 0
    for uo in universal_options:
        for r in uo["rules"]:
            if validate_rule_element_py(r):
                val_errs += 1
    for wg in wg_upgrades:
        if validate_rule_element_py(wg["choiceSetRule"]):
            val_errs += 1

    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "rulesetId": "elephant_in_the_room_2021",
        "sourceTitle": eitr_raw.get("source_title") or "The Elephant in the Room: Feat Taxes in Pathfinder (2021)",
        "printingEdition": eitr_raw.get("printing_edition") or "Third printing (v2.2) April 2021",
        "original_book_verified": False,
        "totalFeatsCovered": total_feats_in_pdf,
        "catalogScope": {
            "totalFeatsInPdf": total_feats_in_pdf,
            "chapter1FeatsCount": int(catalog_scope.get("chapter_1_feats_count") or 174),
            "appendixVMonsterFeatsCount": int(catalog_scope.get("appendix_v_monster_feats_count") or 13),
        },
        "universalCombatOptions": universal_options,
        "weaponGroupUpgrades": wg_upgrades,
        "removedFeats": removed_feats,
        "consolidatedFeatAliases": consolidated_aliases,
        "mergedAndNewFeats": merged_and_new,
        "alteredFeats": altered_feats,
        "addedApgFeats": added_apg_feats,
        "classOverrides": class_overrides,
    }

    coverage = {
        "totalFeatsCovered": total_feats_in_pdf,
        "universalCombatOptionsCount": len(universal_options),
        "weaponGroupUpgradesCount": len(wg_upgrades),
        "removedFeatsCount": len(removed_feats),
        "mergedAndNewFeatsCount": len(merged_and_new),
        "alteredFeatsCount": len(altered_feats),
        "addedApgFeatsCount": len(added_apg_feats),
        "classOverridesCount": len(class_overrides),
        "validationErrors": val_errs,
    }
    return manifest, coverage


# ---------------------------------------------------------------------------
# Stage 3 & Stage 4: Global Schema, UUID & RAW Semantic Parity Gate
# ---------------------------------------------------------------------------


def collect_all_rules_recursive(obj: Any) -> Iterable[Dict[str, Any]]:
    if isinstance(obj, dict):
        if obj.get("key") in PF1_RULE_ELEMENT_KEYS:
            yield obj
        for v in obj.values():
            yield from collect_all_rules_recursive(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from collect_all_rules_recursive(item)


def check_dangling_pf1_uuids(obj: Any, path: str = "") -> List[str]:
    bad: List[str] = []
    if isinstance(obj, str):
        if "Compendium.pf1." in obj:
            bad.append(f"{path}: {obj}")
    elif isinstance(obj, dict):
        for k, v in obj.items():
            bad.extend(check_dangling_pf1_uuids(v, f"{path}.{k}"))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            bad.extend(check_dangling_pf1_uuids(v, f"{path}[{i}]"))
    return bad


def run_semantic_parity_gate(
    feats_pack: Dict[str, Any],
    spells_pack: Dict[str, Any],
    items_pack: Dict[str, Any],
    archetypes_pack: Dict[str, Any],
    eitr_pack: Dict[str, Any],
) -> Dict[str, Any]:
    checks: Dict[str, bool] = {}

    feat_by_id = {f["featId"]: f for f in feats_pack["feats"]}
    gwf = feat_by_id.get("feat:greater_weapon_focus")
    checks["greater_weapon_focus_fighter_8"] = bool(
        gwf and any(c == {"kind": "class-level", "classTag": "fighter", "minLevel": 8} for c in gwf["prerequisites"])
    )
    nat_spell = feat_by_id.get("feat:natural_spell")
    checks["natural_spell_wild_shape_feature"] = bool(
        nat_spell and any(c == {"kind": "class-feature", "featureTag": "wild_shape"} for c in nat_spell["prerequisites"])
    )
    chokehold = feat_by_id.get("feat:chokehold")
    checks["chokehold_disjunctive_bab6_or_monk5"] = bool(
        chokehold
        and not any(c == {"kind": "bab", "min": 6} for c in chokehold["prerequisites"])
        and any(
            c.get("kind") == "any-of"
            and {"kind": "bab", "min": 6} in c.get("clauses", [])
            and {"kind": "class-level", "classTag": "monk", "minLevel": 5} in c.get("clauses", [])
            for c in chokehold["prerequisites"]
        )
    )
    mse = feat_by_id.get("feat:major_spell_expertise")
    checks["major_spell_expertise_9th_level_spells"] = bool(
        mse and any(c.get("kind") == "spell-level" and c.get("minSpellLevel") == 9 for c in mse["prerequisites"])
    )

    arch_by_id = {a["archetypeId"]: a for a in archetypes_pack["archetypes"]}
    cave = arch_by_id.get("archetype:druid:cave-druid")
    checks["cave_druid_l6_wild_shape_delay"] = bool(
        cave
        and any(
            alt.get("featureTag") == "class_feature:druid:wild_shape" and alt.get("delayToLevel") == 6
            for alt in cave["rule"]["alters"]
        )
    )

    spell_by_id = {s["spellId"]: s for s in spells_pack["spells"]}
    sc = spell_by_id.get("spell:shadow_conjuration")
    checks["shadow_conjuration_20pct_reality"] = bool(
        sc and (sc["effectLink"].get("shadowMagic") or {}).get("baseReality") == 0.2
    )
    shades = spell_by_id.get("spell:shades")
    checks["shades_80pct_reality"] = bool(
        shades and (shades["effectLink"].get("shadowMagic") or {}).get("baseReality") == 0.8
    )
    shield = spell_by_id.get("spell:shield")
    checks["shield_personal_range_guard"] = bool(
        shield
        and shield["effectLink"].get("personalRangeGuard") is True
        and shield["effectLink"].get("targetScope") == "self"
    )
    stoneskin = spell_by_id.get("spell:stoneskin")
    checks["stoneskin_dr_pool"] = bool(
        stoneskin
        and (
            stoneskin["effectLink"].get("effectUuid")
            or any(
                r.get("key") == "ResistanceDR" and r.get("kind") == "dr"
                for r in (stoneskin["effectLink"].get("inlineEffect") or {}).get("rules", [])
            )
        )
    )

    # Barkskin buff uses naturalArmorEnhancement
    barkskin_item = next(
        (it for it in items_pack["items"] if it["kind"] == "buff" and norm_name(it["name"]) == "barkskin"),
        None,
    )
    checks["barkskin_natural_armor_enhancement"] = bool(
        barkskin_item
        and any(r.get("key") == "FlatModifier" and r.get("bonusType") == "naturalArmorEnhancement" for r in barkskin_item["rules"])
    )

    checks["eitr_187_feats_13_weapon_groups"] = (
        eitr_pack["totalFeatsCovered"] == 187
        and len(eitr_pack["weaponGroupUpgrades"]) == 13
        and len(eitr_pack["removedFeats"]) == 19
    )

    failed = [k for k, v in checks.items() if not v]
    if failed:
        raise RuntimeError(f"Stage 4 semantic parity gate failed: {failed}")
    return {"passed": len(checks), "total": len(checks), "checks": checks}


# ---------------------------------------------------------------------------
# Stage 5: Optional Human Curation Overlay Merge
# ---------------------------------------------------------------------------


CURATED_TRAIT_CATEGORY_FALLBACK: Dict[str, str] = {
    "blade of the society": "combat",
}


def apply_curated_overrides_file(
    curated_file: Path,
    archetypes_pack: Dict[str, Any],
    items_pack: Dict[str, Any],
    traits_pack: Optional[Dict[str, Any]] = None,
    trait_category_by_norm: Optional[Dict[str, str]] = None,
) -> Tuple[int, int]:
    """Deterministically merge `packs/next-overrides/curated_overrides.json`."""
    if not curated_file.exists():
        return 0, 0
    payload = json.loads(curated_file.read_text(encoding="utf-8"))
    if payload.get("original_book_verified") is not False:
        raise ValueError(f"Curated overrides root {curated_file} must set original_book_verified: false")

    applied = 0
    applied_archetypes = 0

    # 1. Merge curated archetypes (idempotent upsert by archetypeId, sorted deterministically)
    arch_by_id: Dict[str, Dict[str, Any]] = {}
    for entry in archetypes_pack["archetypes"]:
        aid = entry["archetypeId"]
        if aid in arch_by_id:
            raise ValueError(f"Duplicate base archetypeId detected: {aid}")
        arch_by_id[aid] = entry

    seen_curated_arch: Set[str] = set()
    for arch in payload.get("archetypes", []):
        if arch.get("original_book_verified") is not False:
            raise ValueError(f"Curated archetype {arch.get('archetypeId')} must set original_book_verified: false")
        aid = str(arch.get("archetypeId") or "").strip()
        if not aid:
            raise ValueError("Curated archetype is missing archetypeId")
        if aid in seen_curated_arch:
            raise ValueError(f"Duplicate curated archetypeId in {curated_file}: {aid}")
        seen_curated_arch.add(aid)
        rule = arch.get("rule")
        if not isinstance(rule, dict) or rule.get("key") != "ArchetypeReplace":
            raise ValueError(f"Curated archetype {aid} must contain an ArchetypeReplace rule")
        errs = validate_rule_element_py(rule)
        if errs:
            raise ValueError(f"Curated archetype {aid} contains invalid rule: {errs}")
        dangling = check_dangling_pf1_uuids(arch, aid)
        if dangling:
            raise ValueError(f"Curated archetype {aid} contains dangling Compendium.pf1. refs: {dangling}")

        # Keep clean CompiledArchetypeEntry schema (and preserve original_book_verified: false)
        merged_entry: Dict[str, Any] = {
            "archetypeId": aid,
            "name": str(arch["name"]).strip(),
            "baseClass": str(arch["baseClass"]).strip(),
            "baseClassTag": str(arch["baseClassTag"]).strip(),
            "sourceBook": str(arch.get("sourceBook") or "").strip(),
            "stackingNotes": str(arch.get("stackingNotes") or "").strip(),
            "original_book_verified": False,
            "rule": rule,
        }
        if arch.get("mutuallyExclusiveWith"):
            merged_entry["mutuallyExclusiveWith"] = list(arch["mutuallyExclusiveWith"])
        if "unchainedMonkCompatible" in arch:
            merged_entry["unchainedMonkCompatible"] = bool(arch["unchainedMonkCompatible"])

        arch_by_id[aid] = merged_entry
        applied += 1
        applied_archetypes += 1

    archetypes_pack["archetypes"] = [arch_by_id[k] for k in sorted(arch_by_id.keys())]
    archetypes_pack["totalCount"] = len(archetypes_pack["archetypes"])

    # 2. Merge curated Rule Element overrides into items_pack (prefer exact (id, pack), then pf1-core/* id)
    seen_curated_rules: Set[Tuple[str, str]] = set()
    items_list: List[Dict[str, Any]] = items_pack["items"]
    exact_idx: Dict[Tuple[str, str], int] = {
        (it["id"], it["pack"]): i for i, it in enumerate(items_list)
    }
    first_core_idx: Dict[str, int] = {}
    first_any_idx: Dict[str, int] = {}
    for i, it in enumerate(items_list):
        if it["pack"].startswith("pf1-core/") and it["id"] not in first_core_idx:
            first_core_idx[it["id"]] = i
        if it["id"] not in first_any_idx:
            first_any_idx[it["id"]] = i

    existing_trait_by_id: Dict[str, Dict[str, Any]] = {}
    existing_trait_by_norm: Dict[str, Dict[str, Any]] = {}
    if traits_pack is not None:
        for tr in traits_pack.get("traits", []):
            existing_trait_by_id[str(tr.get("traitId") or "").strip().lower()] = tr
            existing_trait_by_norm.setdefault(norm_name(str(tr.get("name") or "")), tr)

    for ov in payload.get("ruleOverrides", []):
        if ov.get("original_book_verified") is not False:
            raise ValueError(f"Curated ruleOverride {ov.get('id')} must set original_book_verified: false")
        oid = str(ov.get("id") or "").strip()
        opack = str(ov.get("pack") or "").strip()
        okind = str(ov.get("kind") or "").strip()
        if not oid or not opack or okind not in ("item", "feat", "buff"):
            raise ValueError(f"Curated ruleOverride has invalid id/pack/kind: {ov}")
        dedup_key = (oid, opack)
        if dedup_key in seen_curated_rules:
            raise ValueError(f"Duplicate curated ruleOverride ({oid}, {opack}) in {curated_file}")
        seen_curated_rules.add(dedup_key)

        rules = ov.get("rules")
        if not isinstance(rules, list) or not rules:
            raise ValueError(f"Curated ruleOverride {oid} must have a non-empty rules array")
        for r in rules:
            errs = validate_rule_element_py(r)
            if errs:
                raise ValueError(f"Curated ruleOverride {oid} contains invalid rule: {errs}")
        dangling = check_dangling_pf1_uuids(ov, oid)
        if dangling:
            raise ValueError(f"Curated ruleOverride {oid} contains dangling Compendium.pf1. refs: {dangling}")

        # Route trait overrides directly into traits_pack["traits"] (zero double-counting
        # against items_pack["items"] in totalValidatedRuleElements and sweep.ts).
        is_trait_override = opack == "pf1-content/pf-traits" or oid.startswith("trait:")
        if is_trait_override and traits_pack is not None:
            ov_name = str(ov.get("name") or "").strip()
            ov_norm = norm_name(ov_name)
            existing_tr = existing_trait_by_id.get(oid.lower()) or existing_trait_by_norm.get(ov_norm)
            if existing_tr is not None:
                # Apply curated rules & canonical curated traitId onto an existing trait
                # (e.g., Fate's Favored previously dropped when prose-only now emitted with rules: [])
                if not existing_tr.get("rules"):
                    existing_tr["rules"] = rules
                    existing_tr["original_book_verified"] = False
                    if oid.lower() not in existing_trait_by_id:
                        old_id = str(existing_tr.get("traitId") or "").strip().lower()
                        if old_id in existing_trait_by_id:
                            del existing_trait_by_id[old_id]
                        existing_tr["traitId"] = oid
                        existing_trait_by_id[oid.lower()] = existing_tr
                    if ov.get("uuid") and not existing_tr.get("uuid"):
                        existing_tr["uuid"] = str(ov["uuid"]).strip()
            else:
                raw_cat = str(ov.get("category") or "").strip().lower()
                category = (
                    raw_cat
                    or (trait_category_by_norm or {}).get(ov_norm, "")
                    or CURATED_TRAIT_CATEGORY_FALLBACK.get(ov_norm, "")
                    or "general"
                )
                new_tr = {
                    "traitId": oid,
                    "name": ov_name,
                    "uuid": str(ov["uuid"]).strip(),
                    "category": category,
                    "original_book_verified": False,
                    "rules": rules,
                }
                traits_pack["traits"].append(new_tr)
                existing_trait_by_id[oid.lower()] = new_tr
                existing_trait_by_norm[ov_norm] = new_tr
            applied += 1
            continue

        target_i = exact_idx.get((oid, opack))
        if target_i is None:
            target_i = first_core_idx.get(oid)
        if target_i is None:
            target_i = first_any_idx.get(oid)

        if target_i is not None:
            existing = items_list[target_i]
            existing["rules"] = rules
            existing["original_book_verified"] = False
            if ov.get("uuid"):
                existing["uuid"] = str(ov["uuid"]).strip()
            if ov.get("name"):
                existing["name"] = str(ov["name"]).strip()
        else:
            new_entry = {
                "id": oid,
                "name": str(ov["name"]).strip(),
                "uuid": str(ov["uuid"]).strip(),
                "pack": opack,
                "kind": okind,
                "wasProseOnly": bool(ov.get("wasProseOnly", False)),
                "original_book_verified": False,
                "rules": rules,
            }
            items_list.append(new_entry)
            new_i = len(items_list) - 1
            exact_idx[(oid, opack)] = new_i
            if opack.startswith("pf1-core/") and oid not in first_core_idx:
                first_core_idx[oid] = new_i
            first_any_idx.setdefault(oid, new_i)

        applied += 1

    items_pack["compiledCount"] = len(items_list)
    if traits_pack is not None:
        traits_pack["traits"].sort(key=lambda x: (str(x["traitId"]), str(x.get("uuid", ""))))
        traits_pack["compiledTraitsCount"] = len(traits_pack["traits"])
    return applied, applied_archetypes


def _uuid_tail_slug(uuid: str) -> str:
    tail = str(uuid or "").rsplit(".", 1)[-1].strip().lower()
    return re.sub(r"[^a-z0-9]+", "_", tail).strip("_") or "dup"


def disambiguate_compiled_ids(
    items_pack: Dict[str, Any],
    traits_pack: Dict[str, Any],
) -> Dict[str, int]:
    """
    Deterministically disambiguate colliding entry IDs while preserving the
    canonical primary entry ID (preferring `pf1-core/*` for items and matching
    IR hash suffix for racial traits).
    """
    items_renamed = 0
    traits_renamed = 0
    racial_renamed = 0

    # 1. Items / Feats / Buffs (`items_pack["items"]`, key = "id")
    items_list: List[Dict[str, Any]] = items_pack["items"]
    used_item_ids: Set[str] = {str(x["id"]) for x in items_list}
    by_item_id: Dict[str, List[Dict[str, Any]]] = {}
    for entry in items_list:
        by_item_id.setdefault(str(entry["id"]), []).append(entry)
    for eid in sorted(by_item_id.keys()):
        group = by_item_id[eid]
        if len(group) <= 1:
            continue
        group.sort(
            key=lambda x: (
                0 if str(x.get("pack", "")).startswith("pf1-core/") else 1,
                str(x.get("pack", "")),
                str(x.get("uuid", "")),
                str(x.get("name", "")),
            )
        )
        for sec in group[1:]:
            base = f"{eid}__{_uuid_tail_slug(str(sec.get('uuid', '')))}"
            cand = base
            n = 2
            while cand in used_item_ids:
                cand = f"{base}_{n}"
                n += 1
            sec["id"] = cand
            used_item_ids.add(cand)
            items_renamed += 1
    if items_renamed:
        items_list.sort(key=lambda x: (x["pack"], x["id"], x.get("uuid", "")))

    # 2. Traits (`traits_pack["traits"]`, key = "traitId")
    traits_list: List[Dict[str, Any]] = traits_pack["traits"]
    used_trait_ids: Set[str] = {str(x["traitId"]) for x in traits_list}
    by_trait_id: Dict[str, List[Dict[str, Any]]] = {}
    for entry in traits_list:
        by_trait_id.setdefault(str(entry["traitId"]), []).append(entry)
    for tid in sorted(by_trait_id.keys()):
        group = by_trait_id[tid]
        if len(group) <= 1:
            continue
        group.sort(key=lambda x: (str(x.get("uuid", "")), str(x.get("name", ""))))
        for sec in group[1:]:
            base = f"{tid}__{_uuid_tail_slug(str(sec.get('uuid', '')))}"
            cand = base
            n = 2
            while cand in used_trait_ids:
                cand = f"{base}_{n}"
                n += 1
            sec["traitId"] = cand
            used_trait_ids.add(cand)
            traits_renamed += 1
    if traits_renamed:
        traits_list.sort(key=lambda x: (x["traitId"], x.get("uuid", "")))

    # 3. Racial Traits (`traits_pack["racialTraits"]`, key = "traitId")
    racial_list: List[Dict[str, Any]] = traits_pack["racialTraits"]
    used_racial_ids: Set[str] = {str(x["traitId"]) for x in racial_list}
    by_racial_id: Dict[str, List[Dict[str, Any]]] = {}
    for entry in racial_list:
        by_racial_id.setdefault(str(entry["traitId"]), []).append(entry)
    for rtid in sorted(by_racial_id.keys()):
        group = by_racial_id[rtid]
        if len(group) <= 1:
            continue
        hash_suffix = rtid.rsplit(":", 1)[-1].lower()
        group.sort(
            key=lambda x: (
                0 if _uuid_tail_slug(str(x.get("uuid", ""))).startswith(hash_suffix) else 1,
                str(x.get("uuid", "")),
                str(x.get("name", "")),
            )
        )
        for sec in group[1:]:
            base = f"{rtid}__{_uuid_tail_slug(str(sec.get('uuid', '')))}"
            cand = base
            n = 2
            while cand in used_racial_ids:
                cand = f"{base}_{n}"
                n += 1
            sec["traitId"] = cand
            used_racial_ids.add(cand)
            racial_renamed += 1
    if racial_renamed:
        racial_list.sort(key=lambda x: (x["traitId"], x.get("uuid", "")))

    return {
        "itemsRenamed": items_renamed,
        "traitsRenamed": traits_renamed,
        "racialTraitsRenamed": racial_renamed,
    }


def apply_curated_overrides(
    curated_dir: Path,
    items_pack: Dict[str, Any],
    spells_pack: Dict[str, Any],
    traits_pack: Dict[str, Any],
) -> int:
    if not curated_dir.exists():
        return 0
    applied = 0
    item_by_id = {x["id"]: x for x in items_pack["items"]}
    spell_by_id = {x["spellId"]: x for x in spells_pack["spells"]}
    trait_by_id = {x["traitId"]: x for x in traits_pack["traits"]}

    for p in sorted(curated_dir.rglob("*.override.json")):
        patch = json.loads(p.read_text(encoding="utf-8"))
        # Validate any rules inside patch before merging
        for r in collect_all_rules_recursive(patch):
            errs = validate_rule_element_py(r)
            if errs:
                raise ValueError(f"Curated override {p} contains invalid rule: {errs}")
        if patch.get("spellId") and patch["spellId"] in spell_by_id:
            spell_by_id[patch["spellId"]].update(patch)
            applied += 1
        elif patch.get("traitId") and patch["traitId"] in trait_by_id:
            trait_by_id[patch["traitId"]].update(patch)
            applied += 1
        elif patch.get("id") and patch["id"] in item_by_id:
            item_by_id[patch["id"]].update(patch)
            applied += 1
    return applied


# ---------------------------------------------------------------------------
# Main 5-Stage Pipeline Entrypoint
# ---------------------------------------------------------------------------


def write_compact_json(path: Path, data: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    raw = (text + "\n").encode("utf-8")
    path.write_bytes(raw)
    return len(raw)


def write_pretty_json(path: Path, data: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2)
    raw = (text + "\n").encode("utf-8")
    path.write_bytes(raw)
    return len(raw)


def compile_all(
    ir_dir: Path,
    content_dir: Path,
    core_packs_dir: Path,
    out_dir: Path,
    report_path: Path,
    curated_dir: Path,
    curated_file: Optional[Path] = None,
) -> Dict[str, Any]:
    # ------------------------------------------------------------------
    # Stage 1: Stable UUID Reconciliation & Pack Indexing
    # ------------------------------------------------------------------
    core_spells = scan_yaml_pack(core_packs_dir / "spells", "pf1-next", "spells")
    core_buffs = scan_yaml_pack(core_packs_dir / "buffs", "pf1-next", "buffs")
    core_feats = scan_yaml_pack(core_packs_dir / "feats", "pf1-next", "feats")
    core_magic_items = scan_yaml_pack(core_packs_dir / "items" / "magic-items", "pf1-next", "items")
    core_class_abilities = scan_yaml_pack(core_packs_dir / "class-abilities", "pf1-next", "class-abilities")

    content_wondrous = scan_yaml_pack(content_dir / "pf-wondrous", "pf-content", "pf-wondrous")
    content_feats = scan_yaml_pack(content_dir / "pf-feats", "pf-content", "pf-feats")
    content_buffs = scan_yaml_pack(content_dir / "pf-buffs", "pf-content", "pf-buffs")
    content_traits = scan_yaml_pack(content_dir / "pf-traits", "pf-content", "pf-traits")
    content_racial_traits = scan_yaml_pack(content_dir / "pf-racial-traits", "pf-content", "pf-racial-traits")

    feat_uuid_by_norm: Dict[str, str] = {}
    feat_desc_by_norm: Dict[str, str] = {}
    for d in core_feats:
        feat_uuid_by_norm.setdefault(d["normName"], d["uuid"])
        if d.get("desc"):
            feat_desc_by_norm.setdefault(d["normName"], d["desc"])
    for d in content_feats:
        feat_uuid_by_norm.setdefault(d["normName"], d["uuid"])
        if d.get("desc"):
            feat_desc_by_norm.setdefault(d["normName"], d["desc"])

    class_ability_uuid_by_norm: Dict[str, str] = {}
    for d in core_class_abilities:
        class_ability_uuid_by_norm.setdefault(d["normName"], d["uuid"])

    # Load IR JSON/JSONL records
    ir_manifest = json.loads((ir_dir / "manifest.json").read_text(encoding="utf-8"))
    eitr_raw = json.loads((ir_dir / "eitr_2021_overrides.json").read_text(encoding="utf-8"))

    ir_spells_by_norm: Dict[str, Dict[str, Any]] = {}
    for line in (ir_dir / "spells.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            rec = json.loads(line)
            ir_spells_by_norm[norm_name(rec["name"])] = rec

    ir_items_by_norm: Dict[str, Dict[str, Any]] = {}
    for fn in ("items_standalone.jsonl", "items_dependent.jsonl"):
        for line in (ir_dir / fn).read_text(encoding="utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                ir_items_by_norm[norm_name(rec["name"])] = rec

    ir_feats_by_norm: Dict[str, Dict[str, Any]] = {}
    for line in (ir_dir / "feats.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            rec = json.loads(line)
            ir_feats_by_norm[norm_name(rec["name"])] = rec

    ir_buffs_by_norm: Dict[str, Dict[str, Any]] = {}
    for line in (ir_dir / "buffs.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            rec = json.loads(line)
            ir_buffs_by_norm[norm_name(rec["name"])] = rec

    curated_spell_doc_ids: Set[str] = set()
    csb_fname = "curated_spell_buffs.json"
    csb_src = DEFAULT_OUT_DIR / csb_fname
    if csb_src.exists():
        csb_data = json.loads(csb_src.read_text(encoding="utf-8"))
        for entry in csb_data.get("spellBuffs", []):
            sdoc = entry.get("spellDocId")
            if isinstance(sdoc, str) and sdoc.strip():
                curated_spell_doc_ids.add(sdoc.strip())

    # ------------------------------------------------------------------
    # Stage 2: Generalized Rule-Shape Lowering
    # ------------------------------------------------------------------
    known_spell_norms: Set[str] = set(ir_spells_by_norm.keys()) | {d["normName"] for d in core_spells}
    feats_pack = compile_feats_prereqs(
        ir_dir,
        eitr_raw,
        feat_uuid_by_norm,
        feat_desc_by_norm,
        known_spell_norms=known_spell_norms,
    )
    spells_pack, spells_cov = compile_spell_effect_links(
        core_spells,
        core_buffs,
        content_buffs,
        ir_spells_by_norm,
        curated_spell_doc_ids=curated_spell_doc_ids,
    )
    items_pack, items_cov = compile_item_feat_buff_pack(
        core_magic_items,
        content_wondrous,
        core_feats,
        content_feats,
        core_buffs,
        content_buffs,
        ir_items_by_norm,
        ir_feats_by_norm,
        ir_buffs_by_norm,
    )
    traits_pack, traits_cov = compile_traits_pack(ir_dir, content_traits, content_racial_traits)
    archetypes_pack, archetypes_cov = compile_archetypes_pack(ir_dir, class_ability_uuid_by_norm)
    eitr_pack, eitr_cov = compile_eitr_manifest(eitr_raw)

    # Stage 2F: Compile Class Abilities (`compiled_class_abilities.json`)
    tools_dir_str = str(Path(__file__).resolve().parent)
    if tools_dir_str not in sys.path:
        sys.path.insert(0, tools_dir_str)
    from compile_class_abilities import (
        DEFAULT_CURATED_PATH as DEFAULT_CURATED_CLASS_ABILITIES_PATH,
        compile_class_abilities,
    )

    class_abilities_out = out_dir / "compiled_class_abilities.json"
    class_abilities_pack = compile_class_abilities(
        packs_dir=core_packs_dir / "class-abilities",
        feats_dir=core_packs_dir / "feats",
        curated_path=DEFAULT_CURATED_CLASS_ABILITIES_PATH,
        out_path=class_abilities_out,
    )
    class_abilities_cov = {
        "totalYamlFiles": class_abilities_pack["totalYamlFiles"],
        "folderDocsSkipped": class_abilities_pack["folderDocsSkipped"],
        "totalScanned": class_abilities_pack["totalScanned"],
        "subfolderYamlFiles": class_abilities_pack["subfolderYamlFiles"],
        "subfolderFolderDocsSkipped": class_abilities_pack["subfolderFolderDocsSkipped"],
        "subfolderScanned": class_abilities_pack["subfolderScanned"],
        "subfolderCount": class_abilities_pack["subfolderCount"],
        "compiledCount": class_abilities_pack["compiledCount"],
        "classAbilitiesCount": class_abilities_pack["compiledCount"],
        "classAbilitySubfolderCount": class_abilities_pack["subfolderCount"],
        "curatedApplied": class_abilities_pack["curatedApplied"],
        "wasProseOnlyCount": class_abilities_pack["wasProseOnlyCount"],
        "totalRuleElements": class_abilities_pack["totalRuleElements"],
        "ruleTypeCounts": class_abilities_pack["ruleTypeCounts"],
        "byAbilityType": class_abilities_pack["byAbilityType"],
        "validationErrors": 0,
    }

    # Stage 2G: Compile Structured Equipment Catalog (`compiled_equipment_catalog.json`)
    # and validate/copy Curated Consumables (`curated_consumables.json`)
    from compile_equipment_catalog import (
        DEFAULT_OVERLAYS_PATH as DEFAULT_EQUIPMENT_OVERLAYS_PATH,
        compile_catalog as compile_equipment_catalog,
    )

    eq_fname = "compiled_equipment_catalog.json"
    eq_out = out_dir / eq_fname
    equipment_catalog_pack = compile_equipment_catalog(
        packs_dir=core_packs_dir,
        overlays_path=DEFAULT_EQUIPMENT_OVERLAYS_PATH,
    )
    eq_out.parent.mkdir(parents=True, exist_ok=True)
    eq_rendered = json.dumps(equipment_catalog_pack, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    eq_out.write_text(eq_rendered, encoding="utf-8")
    eq_counts = equipment_catalog_pack["counts"]
    eq_entries_total = (
        int(eq_counts["weapons"])
        + int(eq_counts["ammo"])
        + int(eq_counts["armors"])
        + int(eq_counts["shields"])
        + int(eq_counts["items"])
    )

    cons_fname = "curated_consumables.json"
    cons_src = DEFAULT_OUT_DIR / cons_fname
    cons_out = out_dir / cons_fname
    if not cons_src.exists():
        raise FileNotFoundError(f"Required curated consumables file missing: {cons_src}")
    cons_raw_bytes = cons_src.read_bytes()
    consumables_pack = json.loads(cons_raw_bytes.decode("utf-8"))
    if consumables_pack.get("original_book_verified") is not False:
        raise ValueError(f"Curated consumables root {cons_src} must set original_book_verified: false")
    for cons_entry in consumables_pack.get("consumables", []):
        if cons_entry.get("original_book_verified") is not False:
            raise ValueError(
                f"Curated consumable {cons_entry.get('name', cons_entry.get('id'))} must set original_book_verified: false"
            )
    if cons_out.resolve() != cons_src.resolve():
        cons_out.parent.mkdir(parents=True, exist_ok=True)
        cons_out.write_bytes(cons_raw_bytes)
    consumables_count = len(consumables_pack.get("consumables", []))

    # Stage 2H: Validate and copy Curated Spells & Buffs (`curated_spell_buffs.json`)
    csb_out = out_dir / csb_fname
    if not csb_src.exists():
        raise FileNotFoundError(f"Required curated spell buffs file missing: {csb_src}")
    csb_raw_bytes = csb_src.read_bytes()
    spell_buffs_pack = json.loads(csb_raw_bytes.decode("utf-8"))
    if spell_buffs_pack.get("original_book_verified") is not False:
        raise ValueError(f"Curated spell buffs root {csb_src} must set original_book_verified: false")
    for sb_entry in spell_buffs_pack.get("spellBuffs", []):
        if sb_entry.get("original_book_verified") is not False:
            raise ValueError(
                f"Curated spell/buff {sb_entry.get('name', sb_entry.get('id'))} must set original_book_verified: false"
            )
    if csb_out.resolve() != csb_src.resolve():
        csb_out.parent.mkdir(parents=True, exist_ok=True)
        csb_out.write_bytes(csb_raw_bytes)
    spell_buffs_count = len(spell_buffs_pack.get("spellBuffs", []))

    # Stage 2I: Compile Structured Monster Catalog (`compiled_monster_catalog.json`)
    from compile_monster_catalog import (
        DEFAULT_OVERLAYS_PATH as DEFAULT_MONSTER_OVERLAYS_PATH,
        compile_catalog as compile_monster_catalog,
    )

    monster_fname = "compiled_monster_catalog.json"
    monster_out = out_dir / monster_fname
    monster_catalog_pack = compile_monster_catalog(
        packs_dir=core_packs_dir,
        overlays_path=DEFAULT_MONSTER_OVERLAYS_PATH,
    )
    if monster_catalog_pack.get("original_book_verified") is not False:
        raise ValueError("Monster catalog root must set original_book_verified: false")
    monster_counts = monster_catalog_pack["counts"]
    if int(monster_counts["legacyUuidCount"]) != 0:
        raise ValueError(
            f"Monster catalog contains {monster_counts['legacyUuidCount']} legacy Compendium.pf1. UUID(s)"
        )
    if int(monster_counts["invalidCuratedIds"]) != 0:
        raise ValueError(
            f"Monster catalog contains {monster_counts['invalidCuratedIds']} invalid curated ID(s)"
        )
    monster_out.parent.mkdir(parents=True, exist_ok=True)
    monster_rendered = json.dumps(monster_catalog_pack, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    monster_out.write_text(monster_rendered, encoding="utf-8")
    monster_entries_total = (
        int(monster_counts["monsterTemplates"])
        + int(monster_counts["templateAbilities"])
        + int(monster_counts["monsterAbilities"])
    )

    # Stage 2J: Compile Structured Races Catalog (`compiled_races_catalog.json`)
    from compile_races_catalog import (
        DEFAULT_RACES_DIR,
        compile_catalog as compile_races_catalog,
    )

    races_fname = "compiled_races_catalog.json"
    races_out = out_dir / races_fname
    races_catalog_pack = compile_races_catalog(races_dir=DEFAULT_RACES_DIR)
    if races_catalog_pack.get("original_book_verified") is not False:
        raise ValueError("Races catalog root must set original_book_verified: false")
    races_counts = races_catalog_pack["counts"]
    if int(races_counts["legacyUuidCount"]) != 0:
        raise ValueError(
            f"Races catalog contains {races_counts['legacyUuidCount']} legacy Compendium.pf1. UUID(s)"
        )
    races_out.parent.mkdir(parents=True, exist_ok=True)
    races_rendered = json.dumps(races_catalog_pack, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    races_out.write_text(races_rendered, encoding="utf-8")

    # Stage 2K: Compile Structured Mythic Paths & Technology Catalog (`compiled_mythic_tech.json`)
    from compile_mythic_tech_catalog import compile_catalog as compile_mythic_tech_catalog

    mythic_tech_fname = "compiled_mythic_tech.json"
    mythic_tech_out = out_dir / mythic_tech_fname
    mythic_tech_pack = compile_mythic_tech_catalog(packs_dir=core_packs_dir)
    if mythic_tech_pack.get("original_book_verified") is not False:
        raise ValueError("Mythic/Tech catalog root must set original_book_verified: false")
    mythic_tech_counts = mythic_tech_pack["counts"]
    if int(mythic_tech_counts["legacyUuidCount"]) != 0:
        raise ValueError(
            f"Mythic/Tech catalog contains {mythic_tech_counts['legacyUuidCount']} legacy Compendium.pf1. UUID(s)"
        )
    if int(mythic_tech_counts["invalidRulesCount"]) != 0:
        raise ValueError(
            f"Mythic/Tech catalog contains {mythic_tech_counts['invalidRulesCount']} invalid rule(s)"
        )
    mythic_tech_out.parent.mkdir(parents=True, exist_ok=True)
    mythic_tech_rendered = json.dumps(mythic_tech_pack, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    mythic_tech_out.write_text(mythic_tech_rendered, encoding="utf-8")

    # Stage 2L: Compile Companion Features, Racial HD & UE RollTables (`compiled_companions_rhd_ue.json`)
    from compile_companions_rhd_ue import compile_catalog as compile_companions_rhd_ue_catalog

    comp_rhd_ue_fname = "compiled_companions_rhd_ue.json"
    comp_rhd_ue_out = out_dir / comp_rhd_ue_fname
    comp_rhd_ue_pack = compile_companions_rhd_ue_catalog(packs_dir=core_packs_dir)
    if comp_rhd_ue_pack.get("original_book_verified") is not False:
        raise ValueError("Companions/RHD/UE catalog root must set original_book_verified: false")
    comp_rhd_ue_counts = comp_rhd_ue_pack["counts"]
    if int(comp_rhd_ue_counts["legacyUuidCount"]) != 0:
        raise ValueError(
            f"Companions/RHD/UE catalog contains {comp_rhd_ue_counts['legacyUuidCount']} legacy Compendium.pf1. UUID(s)"
        )
    if int(comp_rhd_ue_counts["invalidRulesCount"]) != 0:
        raise ValueError(
            f"Companions/RHD/UE catalog contains {comp_rhd_ue_counts['invalidRulesCount']} invalid rule(s)"
        )
    comp_rhd_ue_out.parent.mkdir(parents=True, exist_ok=True)
    comp_rhd_ue_rendered = json.dumps(comp_rhd_ue_pack, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    comp_rhd_ue_out.write_text(comp_rhd_ue_rendered, encoding="utf-8")

    # Build canonical IR trait category map for data-driven curated trait projection
    trait_category_by_norm: Dict[str, str] = {}
    ir_traits_path = ir_dir / "traits.jsonl"
    if ir_traits_path.exists():
        for line in ir_traits_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                cat = str(rec.get("trait_category") or "").strip().lower()
                if cat:
                    trait_category_by_norm.setdefault(norm_name(str(rec.get("name") or "")), cat)

    # ------------------------------------------------------------------
    # Stage 5 (pre-gate merge if curated overrides exist)
    # ------------------------------------------------------------------
    curated_json_path = curated_file if curated_file is not None else DEFAULT_CURATED_FILE
    curated_applied = apply_curated_overrides(curated_dir, items_pack, spells_pack, traits_pack)
    file_applied, curated_arch_count = apply_curated_overrides_file(
        curated_json_path,
        archetypes_pack,
        items_pack,
        traits_pack=traits_pack,
        trait_category_by_norm=trait_category_by_norm,
    )
    curated_applied += file_applied
    disambiguate_compiled_ids(items_pack, traits_pack)
    traits_cov["compiledTraits"] = traits_pack["compiledTraitsCount"]
    archetypes_cov["totalArchetypes"] = archetypes_pack["totalCount"]
    archetypes_cov["curatedArchetypesApplied"] = curated_arch_count
    archetypes_cov["delayedFeaturesCompiled"] = sum(
        1
        for arch in archetypes_pack["archetypes"]
        for alt in ((arch.get("rule") or {}).get("alters") or [])
        if alt.get("delayToLevel") is not None
    )

    # ------------------------------------------------------------------
    # Stage 2.9: OGL v1.0a Product Identity Sanitization (preserving slugs/IDs)
    # ------------------------------------------------------------------
    feats_pack = sanitize_ogl_pi_tree(feats_pack)
    spells_pack = sanitize_ogl_pi_tree(spells_pack)
    items_pack = sanitize_ogl_pi_tree(items_pack)
    traits_pack = sanitize_ogl_pi_tree(traits_pack)
    archetypes_pack = sanitize_ogl_pi_tree(archetypes_pack)
    eitr_pack = sanitize_ogl_pi_tree(eitr_pack)

    # ------------------------------------------------------------------
    # Stage 3: Strict Schema, Formula & UUID Validation Gate
    # ------------------------------------------------------------------
    all_packs = {
        "compiled_feats_prereqs.json": feats_pack,
        "compiled_spell_effect_links.json": spells_pack,
        "compiled_item_rules.json": items_pack,
        "compiled_trait_rules.json": traits_pack,
        "compiled_archetype_rules.json": archetypes_pack,
        "eitr_2021_overrides.json": eitr_pack,
    }

    total_rules_validated = 0
    invalid_rules: List[str] = []
    dangling_pf1_refs: List[str] = []
    global_rule_key_counts: Counter[str] = Counter()

    for fname, pack_data in all_packs.items():
        dangling_pf1_refs.extend(check_dangling_pf1_uuids(pack_data, fname))
        for r in collect_all_rules_recursive(pack_data):
            total_rules_validated += 1
            global_rule_key_counts[r["key"]] += 1
            errs = validate_rule_element_py(r)
            if errs:
                invalid_rules.append(f"{fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2F class abilities pack through the same Stage 3 gate (keeping its exact indent=2 file)
    ca_fname = "compiled_class_abilities.json"
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(class_abilities_pack, ca_fname))
    for r in collect_all_rules_recursive(class_abilities_pack):
        total_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{ca_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2G equipment catalog overlays + curated consumables through the same Stage 3 gate
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(equipment_catalog_pack, eq_fname))
    eq_overlay_rules_validated = 0
    for r in collect_all_rules_recursive(equipment_catalog_pack):
        total_rules_validated += 1
        eq_overlay_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{eq_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    dangling_pf1_refs.extend(check_dangling_pf1_uuids(consumables_pack, cons_fname))
    consumable_rules_validated = 0
    for r in collect_all_rules_recursive(consumables_pack):
        total_rules_validated += 1
        consumable_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{cons_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2H curated spell buffs through the same Stage 3 gate
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(spell_buffs_pack, csb_fname))
    spell_buff_rules_validated = 0
    for r in collect_all_rules_recursive(spell_buffs_pack):
        total_rules_validated += 1
        spell_buff_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{csb_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2I monster catalog curated overlays through the same Stage 3 gate
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(monster_catalog_pack, monster_fname))
    monster_overlay_rules_validated = 0
    for r in collect_all_rules_recursive(monster_catalog_pack):
        total_rules_validated += 1
        monster_overlay_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{monster_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2J races catalog through the same Stage 3 gate (0 prose scraping, 0 rules, 0 legacy UUIDs)
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(races_catalog_pack, races_fname))
    for r in collect_all_rules_recursive(races_catalog_pack):
        total_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{races_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2K Mythic Paths & Technology catalog through the same Stage 3 gate
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(mythic_tech_pack, mythic_tech_fname))
    mythic_tech_rules_validated = 0
    for r in collect_all_rules_recursive(mythic_tech_pack):
        total_rules_validated += 1
        mythic_tech_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{mythic_tech_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    # Validate Stage 2L Companion Features, Racial HD & UE RollTables through the same Stage 3 gate
    dangling_pf1_refs.extend(check_dangling_pf1_uuids(comp_rhd_ue_pack, comp_rhd_ue_fname))
    comp_rhd_ue_rules_validated = 0
    for r in collect_all_rules_recursive(comp_rhd_ue_pack):
        total_rules_validated += 1
        comp_rhd_ue_rules_validated += 1
        global_rule_key_counts[r["key"]] += 1
        errs = validate_rule_element_py(r)
        if errs:
            invalid_rules.append(f"{comp_rhd_ue_fname}:{r.get('sourceTag', r.get('label', '?'))}: {errs}")

    if invalid_rules:
        raise RuntimeError(f"Stage 3 schema gate failed with {len(invalid_rules)} invalid rules: {invalid_rules[:5]}")
    if dangling_pf1_refs:
        raise RuntimeError(f"Stage 3 UUID gate failed with {len(dangling_pf1_refs)} unrewritten Compendium.pf1. refs: {dangling_pf1_refs[:5]}")

    # ------------------------------------------------------------------
    # Stage 4: Semantic Parity Verification
    # ------------------------------------------------------------------
    parity_result = run_semantic_parity_gate(
        feats_pack, spells_pack, items_pack, archetypes_pack, eitr_pack
    )

    # ------------------------------------------------------------------
    # Emit Compact Pack Files + Manifest + Coverage Report
    # ------------------------------------------------------------------
    file_sizes: Dict[str, int] = {}
    for fname, pack_data in all_packs.items():
        file_sizes[fname] = write_compact_json(out_dir / fname, pack_data)
    file_sizes[ca_fname] = class_abilities_out.stat().st_size
    file_sizes[eq_fname] = eq_out.stat().st_size
    file_sizes[cons_fname] = cons_out.stat().st_size
    file_sizes[csb_fname] = csb_out.stat().st_size
    file_sizes[monster_fname] = monster_out.stat().st_size
    file_sizes[races_fname] = races_out.stat().st_size
    file_sizes[mythic_tech_fname] = mythic_tech_out.stat().st_size
    file_sizes[comp_rhd_ue_fname] = comp_rhd_ue_out.stat().st_size

    manifest_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "compiler": "tools/compile_pf1_next_packs.py",
        "irVersion": ir_manifest.get("version") or "3.4.0",
        "irTotalRecords": int((ir_manifest.get("counts") or {}).get("total_active_ir_records") or 20484),
        "original_book_verified": False,
        "counts": {
            "featPrereqNodes": feats_pack["totalCount"],
            "featPrereqBase1ppNodes": feats_pack["base1ppCount"],
            "featPrereqEitrNewNodes": feats_pack["eitrNewCount"],
            "spellEffectLinks": spells_pack["compiledCount"],
            "itemFeatBuffEntries": items_pack["compiledCount"],
            "traitEntries": traits_pack["compiledTraitsCount"],
            "racialTraitEntries": traits_pack["compiledRacialTraitsCount"],
            "archetypes": archetypes_pack["totalCount"],
            "classAbilities": class_abilities_pack["compiledCount"],
            "classAbilitiesCount": class_abilities_pack["compiledCount"],
            "classAbilitySubfolderCount": class_abilities_pack["subfolderCount"],
            "classAbilityCuratedApplied": class_abilities_pack["curatedApplied"],
            "equipmentCatalogEntries": eq_entries_total,
            "curatedEquipmentOverlayRules": eq_overlay_rules_validated,
            "curatedConsumables": consumables_count,
            "curatedConsumableRules": consumable_rules_validated,
            "curatedSpellBuffs": spell_buffs_count,
            "curatedSpellBuffRules": spell_buff_rules_validated,
            "monsterCatalogEntries": monster_entries_total,
            "curatedMonsterTemplates": int(monster_counts["curatedTemplates"]),
            "curatedMonsterAbilities": int(monster_counts["curatedAbilities"]),
            "curatedMonsterOverlayRules": monster_overlay_rules_validated,
            "racesCatalogCount": int(races_counts["racesCount"]),
            "coreRacesCount": int(races_counts["coreRacesCount"]),
            "otherRacesCount": int(races_counts["otherRacesCount"]),
            "racesStructuredChanges": int(races_counts["totalStructuredChanges"]),
            "mythicPathsCount": int(mythic_tech_counts["mythicPathsCount"]),
            "technologyItemsCount": int(mythic_tech_counts["techItemsCount"]),
            "mythicTechRules": mythic_tech_rules_validated,
            "companionFeaturesCount": int(comp_rhd_ue_counts["companionFeaturesCount"]),
            "racialHdCount": int(comp_rhd_ue_counts["racialHdCount"]),
            "ultimateEquipmentTablesCount": int(comp_rhd_ue_counts["ultimateEquipmentTablesCount"]),
            "ultimateEquipmentResultsCount": int(comp_rhd_ue_counts["ultimateEquipmentResultsCount"]),
            "companionsRhdUeRules": comp_rhd_ue_rules_validated,
            "eitrFeatsCovered": eitr_pack["totalFeatsCovered"],
            "totalValidatedRuleElements": total_rules_validated,
            "invalidRuleElements": 0,
            "danglingLegacyPf1Uuids": 0,
            "curatedOverridesApplied": curated_applied,
        },
        "files": {
            fname: {
                "bytes": sz,
                "sha256": hashlib.sha256((out_dir / fname).read_bytes()).hexdigest(),
            }
            for fname, sz in sorted(file_sizes.items())
        },
    }
    file_sizes["manifest.json"] = write_pretty_json(out_dir / "manifest.json", manifest_obj)

    coverage_report = {
        "schemaVersion": SCHEMA_VERSION,
        "compiler": "tools/compile_pf1_next_packs.py",
        "irVersion": manifest_obj["irVersion"],
        "irTotalRecords": manifest_obj["irTotalRecords"],
        "original_book_verified": False,
        "validationGate": {
            "totalRuleElementsValidated": total_rules_validated,
            "invalidRuleElements": 0,
            "danglingLegacyPf1Uuids": 0,
            "ruleElementCountsByKey": dict(sorted(global_rule_key_counts.items())),
        },
        "semanticParityGate": parity_result,
        "domains": {
            "featPrerequisites": {
                "base1ppNodes": feats_pack["base1ppCount"],
                "eitrNewNodes": feats_pack["eitrNewCount"],
                "totalNodes": feats_pack["totalCount"],
                "shapeCounts": feats_pack["shapeCounts"],
                "excludesAlchemistExtracts": True,
            },
            "spellEffectLinks": spells_cov,
            "itemsFeatsBuffs": items_cov,
            "traitsAndRacialTraits": traits_cov,
            "archetypes": archetypes_cov,
            "classAbilities": class_abilities_cov,
            "equipmentCatalog": {
                **eq_counts,
                "totalEntries": eq_entries_total,
                "validationErrors": 0,
            },
            "curatedConsumables": {
                "consumablesCount": consumables_count,
                "rulesCount": consumable_rules_validated,
                "validationErrors": 0,
            },
            "curatedSpellBuffs": {
                "curatedSpellBuffs": spell_buffs_count,
                "curatedSpellBuffRules": spell_buff_rules_validated,
                "validationErrors": 0,
            },
            "monsterCatalog": {
                **monster_counts,
                "monsterCatalogEntries": monster_entries_total,
                "curatedMonsterTemplates": int(monster_counts["curatedTemplates"]),
                "curatedMonsterAbilities": int(monster_counts["curatedAbilities"]),
                "curatedMonsterOverlayRules": monster_overlay_rules_validated,
                "validationErrors": 0,
            },
            "racesCatalog": {
                **races_counts,
                "racesCatalogCount": int(races_counts["racesCount"]),
                "racesStructuredChanges": int(races_counts["totalStructuredChanges"]),
                "validationErrors": 0,
            },
            "mythicTechCatalog": {
                **mythic_tech_counts,
                "mythicPathsCount": int(mythic_tech_counts["mythicPathsCount"]),
                "technologyItemsCount": int(mythic_tech_counts["techItemsCount"]),
                "mythicTechRules": mythic_tech_rules_validated,
                "validationErrors": 0,
            },
            "companionsRhdUeCatalog": {
                **comp_rhd_ue_counts,
                "companionFeaturesCount": int(comp_rhd_ue_counts["companionFeaturesCount"]),
                "racialHdCount": int(comp_rhd_ue_counts["racialHdCount"]),
                "ultimateEquipmentTablesCount": int(comp_rhd_ue_counts["ultimateEquipmentTablesCount"]),
                "companionsRhdUeRules": comp_rhd_ue_rules_validated,
                "validationErrors": 0,
            },
            "eitr2021": eitr_cov,
        },
        "outputFileSizesBytes": dict(sorted(file_sizes.items())),
    }
    write_pretty_json(report_path, coverage_report)
    return coverage_report


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="PF1e-Next 5-Stage Deterministic Compendium Compiler")
    ap.add_argument("--ir-dir", type=Path, default=DEFAULT_IR_DIR, help="Path to dataset/pf1_ir_v1/")
    ap.add_argument("--content-dir", type=Path, default=DEFAULT_CONTENT_DIR, help="Path to pf1-content/src/")
    ap.add_argument("--core-packs-dir", type=Path, default=DEFAULT_CORE_PACKS_DIR, help="Path to local packs/")
    ap.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="Output directory for compiled packs")
    ap.add_argument("--report-path", type=Path, default=DEFAULT_REPORT_PATH, help="Output coverage report JSON path")
    ap.add_argument("--curated-dir", type=Path, default=DEFAULT_CURATED_DIR, help="Optional curated overrides dir")
    ap.add_argument("--curated-file", type=Path, default=DEFAULT_CURATED_FILE, help="Optional curated_overrides.json bundle path")
    return ap.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    report = compile_all(
        ir_dir=args.ir_dir,
        content_dir=args.content_dir,
        core_packs_dir=args.core_packs_dir,
        out_dir=args.out_dir,
        report_path=args.report_path,
        curated_dir=args.curated_dir,
        curated_file=args.curated_file,
    )
    dom = report["domains"]
    print("=== PF1e-Next 5-Stage Compendium Compiler Complete ===")
    print(f"  Feat Prereq DAG Nodes   : {dom['featPrerequisites']['totalNodes']} ({dom['featPrerequisites']['base1ppNodes']} 1PP + {dom['featPrerequisites']['eitrNewNodes']} EitR new)")
    print(f"  SpellEffectLink         : {dom['spellEffectLinks']['compiledSpellLinks']}/{dom['spellEffectLinks']['applicableSpells']} applicable ({dom['spellEffectLinks']['applicableCoveragePct']}%) | {dom['spellEffectLinks']['allCoreSpellsCoveragePct']}% of all {dom['spellEffectLinks']['totalCoreSpells']} core spells (baseline {dom['spellEffectLinks']['baselineCoveragePct']}%)")
    print(f"  Primary Backlog (I/F/B) : {dom['itemsFeatsBuffs']['primaryProseOnlyAutomated']}/{dom['itemsFeatsBuffs']['primaryProseOnlyBacklog']} prose-only ({dom['itemsFeatsBuffs']['primaryProseOnlyAutomationPct']}%) | {dom['itemsFeatsBuffs']['overallAutomatedDocs']}/{dom['itemsFeatsBuffs']['totalDocs']} overall ({dom['itemsFeatsBuffs']['overallAutomationPct']}%)")
    print(f"  Traits / Racial Traits  : {dom['traitsAndRacialTraits']['compiledTraits']} traits ({dom['traitsAndRacialTraits']['traitsAutomationPct']}%) | {dom['traitsAndRacialTraits']['compiledRacialTraits']} racial traits ({dom['traitsAndRacialTraits']['racialTraitsAutomationPct']}%)")
    print(f"  Archetypes              : {dom['archetypes']['totalArchetypes']} compiled ({dom['archetypes']['delayedFeaturesCompiled']} delayed features)")
    print(f"  Class Abilities         : {dom['classAbilities']['compiledCount']} compiled ({dom['classAbilities']['subfolderCount']} subfolder, {dom['classAbilities']['curatedApplied']} curated, {dom['classAbilities']['totalRuleElements']} rules)")
    print(f"  Monster Catalog         : {dom['monsterCatalog']['monsterCatalogEntries']} compiled ({dom['monsterCatalog']['curatedMonsterTemplates']} curated templates, {dom['monsterCatalog']['curatedMonsterAbilities']} curated abilities, {dom['monsterCatalog']['curatedMonsterOverlayRules']} rules)")
    print(f"  Races Catalog           : {dom['racesCatalog']['racesCatalogCount']} compiled ({dom['racesCatalog']['coreRacesCount']} core, {dom['racesCatalog']['otherRacesCount']} other, {dom['racesCatalog']['racesStructuredChanges']} structured changes)")
    print(f"  Mythic & Technology     : {dom['mythicTechCatalog']['mythicPathsCount']} mythic paths, {dom['mythicTechCatalog']['technologyItemsCount']} tech items ({dom['mythicTechCatalog']['mythicTechRules']} rules)")
    print(f"  Companions / RHD / UE   : {dom['companionsRhdUeCatalog']['companionFeaturesCount']} companions, {dom['companionsRhdUeCatalog']['racialHdCount']} racial HD, {dom['companionsRhdUeCatalog']['ultimateEquipmentTablesCount']} UE tables ({dom['companionsRhdUeCatalog']['companionsRhdUeRules']} rules)")
    print(f"  EitR 2021 Overrides     : {dom['eitr2021']['totalFeatsCovered']} feats ({dom['eitr2021']['weaponGroupUpgradesCount']} weapon-group upgrades, {dom['eitr2021']['removedFeatsCount']} removed)")
    print(f"  Validated Rule Elements : {report['validationGate']['totalRuleElementsValidated']} (0 invalid, 0 dangling pf1 UUIDs)")
    print(f"  Semantic Parity Checks  : {report['semanticParityGate']['passed']}/{report['semanticParityGate']['total']} passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
