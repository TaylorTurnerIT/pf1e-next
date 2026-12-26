#!/usr/bin/env python3
"""
PF1e-Next Class Abilities Deterministic Compiler (Content Wave C1 + Wave C6).

Recursively parses ALL YAML documents in `packs/class-abilities/**/*.yaml`
(4,714 files: 4,673 item documents + 41 folder documents, including all 715
subfolder YAML files) using pure Python 3 stdlib.

- Top-level docs: lifts structured `system.changes`, `system.uses`, and
  `system.actions` plus conservative, high-precision prose rules.
- Subfolder docs (`path.parent != packs_dir`): strictly lifts structured YAML
  fields (`system.changes`, `system.links.supplements` -> `GrantItem` for
  verified `class-abilities`/`feats` targets only, `system.uses` /
  `system.actions` -> toggleable `RollOption`) + curated overlays ONLY. Zero
  speculative prose scraping is performed on subfolder docs.

Merges `curated_class_abilities.json` on top, validates every emitted Rule
Element against the canonical 14-element PF1e-Next schema, rewrites any legacy
`Compendium.pf1.` references, and writes byte-deterministic
`packs/next-overrides/compiled_class_abilities.json`.

Provenance: `original_book_verified: false` on all emitted records.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pf1_next_hygiene import (  # noqa: E402
    rewrite_canonical_uuids,
    sanitize_ogl_pi_tree,
)

DEFAULT_CLASS_ABILITIES_DIR = REPO_ROOT / "packs" / "class-abilities"
DEFAULT_FEATS_DIR = REPO_ROOT / "packs" / "feats"
DEFAULT_CURATED_PATH = REPO_ROOT / "packs" / "next-overrides" / "curated_class_abilities.json"
DEFAULT_OUT_PATH = REPO_ROOT / "packs" / "next-overrides" / "compiled_class_abilities.json"

SCHEMA_VERSION = "1.0.0"

PF1_CANONICAL_BONUS_TYPES: Set[str] = {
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
}
PF1_BONUS_TYPES: Set[str] = PF1_CANONICAL_BONUS_TYPES | {"penalty"}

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

BONUS_TYPE_MAP: Dict[str, str] = {
    "dodge": "dodge",
    "untyped": "untyped",
    "untypedperm": "untyped",
    "base": "untyped",
    "misc": "untyped",
    "circumstance": "circumstance",
    "racial": "racial",
    "enh": "enhancement",
    "enhancement": "enhancement",
    "armorenhancement": "armorEnhancement",
    "shieldenhancement": "shieldEnhancement",
    "naturalarmorenhancement": "naturalArmorEnhancement",
    "deflection": "deflection",
    "naturalarmor": "naturalArmor",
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
}

CHANGE_TARGET_MAP: Dict[str, str] = {
    "ac": "ac",
    "aac": "ac",
    "sac": "ac",
    "nac": "ac",
    "tac": "ac-touch",
    "ffac": "ac-ff",
    "attack": "attack",
    "allattacks": "attack",
    "melee": "melee-attack",
    "meleeweapon": "melee-attack",
    "meleespell": "spell-attack",
    "ranged": "ranged-attack",
    "rangedweapon": "ranged-attack",
    "rangedspell": "spell-attack",
    "mattack": "melee-attack",
    "rattack": "ranged-attack",
    "damage": "damage",
    "wdamage": "damage",
    "mdamage": "melee-damage",
    "rdamage": "ranged-damage",
    "cmb": "cmb",
    "cmd": "cmd",
    "ffcmd": "cmd-ff",
    "init": "init",
    "fort": "fort",
    "ref": "ref",
    "will": "will",
    "allsavingthrows": "all-saves",
    "str": "str",
    "dex": "dex",
    "con": "con",
    "int": "int",
    "wis": "wis",
    "cha": "cha",
    "mhp": "hp-max",
    "spellresist": "sr",
    "cl": "cl",
    "concentration": "concentration",
    "reach": "reach",
    "size": "size",
    "landspeed": "speed:land",
    "flyspeed": "speed:fly",
    "swimspeed": "speed:swim",
    "climbspeed": "speed:climb",
    "burrowspeed": "speed:burrow",
    "allspeeds": "speed:all",
    "acpa": "armor-check-penalty:armor",
    "acps": "armor-check-penalty:shield",
    "mdexa": "armor-max-dex:armor",
    "mdexs": "armor-max-dex:shield",
    "skills": "all-skills",
    "strskills": "skill:ability:str",
    "dexskills": "skill:ability:dex",
    "conskills": "skill:ability:con",
    "intskills": "skill:ability:int",
    "wisskills": "skill:ability:wis",
    "chaskills": "skill:ability:cha",
    "allchecks": "ability-check:all",
    "strchecks": "ability-check:str",
    "dexchecks": "ability-check:dex",
    "conchecks": "ability-check:con",
    "intchecks": "ability-check:int",
    "wischecks": "ability-check:wis",
    "chachecks": "ability-check:cha",
    "senselv": "sense:low-light",
    "sensedv": "sense:darkvision",
    "sensets": "sense:tremorsense",
    "sensebse": "sense:blindsense",
    "sensebs": "sense:blindsight",
    "sensels": "sense:lifesense",
    "sensesc": "sense:scent",
    "sensetr": "sense:true-seeing",
    "senseths": "sense:thoughtsense",
    "critconfirm": "crit-confirm",
    "critical": "crit-confirm",
}

CANONICAL_SKILLS: Dict[str, str] = {
    "acrobatics": "skill:acrobatics",
    "appraise": "skill:appraise",
    "bluff": "skill:bluff",
    "climb": "skill:climb",
    "craft": "skill:craft",
    "diplomacy": "skill:diplomacy",
    "disable device": "skill:disableDevice",
    "disabledevice": "skill:disableDevice",
    "disguise": "skill:disguise",
    "escape artist": "skill:escapeArtist",
    "escapeartist": "skill:escapeArtist",
    "fly": "skill:fly",
    "handle animal": "skill:handleAnimal",
    "handleanimal": "skill:handleAnimal",
    "heal": "skill:heal",
    "intimidate": "skill:intimidate",
    "knowledge": "skill:knowledge",
    "knowledge (arcana)": "skill:knowledge.arcana",
    "knowledge (dungeoneering)": "skill:knowledge.dungeoneering",
    "knowledge (engineering)": "skill:knowledge.engineering",
    "knowledge (geography)": "skill:knowledge.geography",
    "knowledge (history)": "skill:knowledge.history",
    "knowledge (local)": "skill:knowledge.local",
    "knowledge (nature)": "skill:knowledge.nature",
    "knowledge (nobility)": "skill:knowledge.nobility",
    "knowledge (planes)": "skill:knowledge.planes",
    "knowledge (religion)": "skill:knowledge.religion",
    "linguistics": "skill:linguistics",
    "perception": "skill:perception",
    "perform": "skill:perform",
    "profession": "skill:profession",
    "ride": "skill:ride",
    "sense motive": "skill:senseMotive",
    "sensemotive": "skill:senseMotive",
    "sleight of hand": "skill:sleightOfHand",
    "sleightofhand": "skill:sleightOfHand",
    "spellcraft": "skill:spellcraft",
    "stealth": "skill:stealth",
    "survival": "skill:survival",
    "swim": "skill:swim",
    "use magic device": "skill:useMagicDevice",
    "usemagicdevice": "skill:useMagicDevice",
}

STAT_PHRASE_MAP: List[Tuple[str, str]] = [
    (r"all\s+saving\s+throws|saving\s+throws?", "all-saves"),
    (r"fortitude\s+(?:saving\s+throws?|saves?)", "fort"),
    (r"reflex\s+(?:saving\s+throws?|saves?)", "ref"),
    (r"will\s+(?:saving\s+throws?|saves?)", "will"),
    (r"melee\s+attack\s+rolls?", "melee-attack"),
    (r"ranged\s+attack\s+rolls?", "ranged-attack"),
    (r"attack\s+rolls?", "attack"),
    (r"melee\s+damage\s+rolls?", "melee-damage"),
    (r"ranged\s+damage\s+rolls?", "ranged-damage"),
    (r"weapon\s+damage\s+rolls?|damage\s+rolls?", "damage"),
    (r"combat\s+maneuver\s+defense|\bcmd\b", "cmd"),
    (r"combat\s+maneuver\s+checks?|combat\s+maneuver\s+bonus|\bcmb\b", "cmb"),
    (r"armor\s+class|\bac\b", "ac"),
    (r"initiative(?:\s+checks?)?", "init"),
    (r"concentration\s+checks?", "concentration"),
    (r"caster\s+level\s+checks?", "cl"),
    (r"spell\s+resistance|\bsr\b", "sr"),
    (r"acrobatics", "skill:acrobatics"),
    (r"appraise", "skill:appraise"),
    (r"bluff", "skill:bluff"),
    (r"climb", "skill:climb"),
    (r"diplomacy", "skill:diplomacy"),
    (r"disable\s+device", "skill:disableDevice"),
    (r"disguise", "skill:disguise"),
    (r"escape\s+artist", "skill:escapeArtist"),
    (r"fly", "skill:fly"),
    (r"handle\s+animal", "skill:handleAnimal"),
    (r"heal", "skill:heal"),
    (r"intimidate", "skill:intimidate"),
    (r"linguistics", "skill:linguistics"),
    (r"perception", "skill:perception"),
    (r"ride", "skill:ride"),
    (r"sense\s+motive", "skill:senseMotive"),
    (r"sleight\s+of\s+hand", "skill:sleightOfHand"),
    (r"spellcraft", "skill:spellcraft"),
    (r"stealth", "skill:stealth"),
    (r"survival", "skill:survival"),
    (r"swim", "skill:swim"),
    (r"use\s+magic\s+device", "skill:useMagicDevice"),
]

ENERGY_TYPES: Set[str] = {"acid", "cold", "electricity", "fire", "sonic"}
KNOWN_CONDITION_OR_TRAIT_IMMUNITIES: Tuple[str, ...] = (
    "critical hits",
    "sneak attack",
    "precision damage",
    "mind-affecting",
    "nonlethal damage",
    "ability damage",
    "ability drain",
    "energy drain",
    "fear",
    "charm",
    "compulsion",
    "poison",
    "disease",
    "sleep",
    "paralysis",
    "fatigue",
    "exhaustion",
    "sickened",
    "nauseated",
    "dazed",
    "stunned",
    "bleed",
    "petrification",
    "death",
    "shaken",
    "frightened",
    "panicked",
    "blinded",
    "deafened",
    "entangled",
    "confus",
)

CANONICAL_DR_TRAITS: Dict[str, str] = {
    "magic": "magic",
    "good": "good",
    "evil": "evil",
    "lawful": "lawful",
    "law": "lawful",
    "chaotic": "chaotic",
    "chaos": "chaotic",
    "cold iron": "coldIron",
    "silver": "alchemicalSilver",
    "alchemical silver": "alchemicalSilver",
    "adamantine": "adamantine",
    "slashing": "slashing",
    "piercing": "piercing",
    "bludgeoning": "bludgeoning",
    "epic": "epic",
    "vorpal": "vorpal",
}

ALLOWED_FORMULA_FUNCS: Set[str] = {"floor", "ceil", "round", "abs", "min", "max", "clamp"}
VALID_DIE_SIZES: Set[str] = {"d3", "d4", "d6", "d8", "d10", "d12"}
VALID_DAMAGE_CATEGORIES: Set[str] = {
    "weapon-base",
    "precision",
    "elemental",
    "energy",
    "bleed",
    "vital-strike",
}
VALID_ROLL_OPTION_ACTIONS: Set[str] = {"passive", "free", "swift", "move", "standard"}
VALID_RESOURCE_PERIODS: Set[str] = {"round", "use", "minute"}

# ---------------------------------------------------------------------------
# Pure stdlib YAML helpers
# ---------------------------------------------------------------------------


def clean_html(raw: str) -> str:
    if not raw:
        return ""
    s = re.sub(r"@UUID\[[^\]]+\]\{([^}]+)\}", r"\1", raw)
    s = re.sub(r"@UUID\[[^\]]+\]", "", s)
    s = re.sub(r"@Embed\[[^\]]+\]", "", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    s = s.replace("\u2013", "-").replace("\u2014", "-").replace("\u2019", "'")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def slugify(text: str) -> str:
    s = text.lower().strip()
    s = re.sub(r"\(uc\)", "unchained", s)
    s = re.sub(r"[^a-z0-9]+", "_", s)
    s = re.sub(r"_+", "_", s).strip("_")
    return s or "ability"


def slugify_kebab(text: str) -> str:
    return slugify(text).replace("_", "-")


def normalize_class_slug(class_name: str) -> str:
    s = class_name.lower().strip()
    if s == "iron knight":
        return "hellknight"
    m = re.match(r"^([a-z]+)\s*\(unchained\)$", s)
    if m:
        return f"unchained_{m.group(1)}"
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")


def rewrite_legacy_uuid(uuid: str) -> str:
    """Rewrite `Compendium.pf1.<pack>[.Item].<id>` -> `Compendium.pf1-next.<pack>.<id>`."""
    def _repl(m: re.Match[str]) -> str:
        pack = m.group(1)
        doc_id = m.group(2)
        canonical_pack = LEGACY_PACK_RENAMES.get(pack.lower(), pack)
        if canonical_pack not in KNOWN_PF1_NEXT_PACKS:
            canonical_pack = pack
        return f"Compendium.pf1-next.{canonical_pack}.{doc_id}"

    return re.sub(r"Compendium\.pf1\.([a-zA-Z0-9_-]+)\.(?:Item\.|Actor\.|JournalEntry\.)?([A-Za-z0-9_{}:-]+)", _repl, uuid)


def extract_top_scalar(txt: str, key: str, default: str = "") -> str:
    m = re.search(rf"(?m)^{re.escape(key)}:[ \t]*([^\n]+)", txt)
    if not m:
        return default
    v = m.group(1).strip()
    if v in (">-", "|", ">", "|-", ">+", "|+", "null", "~", "{}", "[]"):
        return default
    return v.strip("'").strip('"')


def extract_sys_scalar(txt: str, key: str, default: str = "") -> str:
    m = re.search(rf"(?m)^  {re.escape(key)}:[ \t]*([^\n]+)", txt)
    if not m:
        return default
    v = m.group(1).strip()
    if v in (">-", "|", ">", "|-", ">+", "|+", "null", "~", "{}", "[]"):
        return default
    return v.strip("'").strip('"')


def extract_yaml_block_scalar(block: str, indent_key: str) -> str:
    m = re.search(rf"(?m)^{re.escape(indent_key)}:[ \t]*(.*)$", block)
    if not m:
        return ""
    first = m.group(1).strip()
    if first and first not in (">-", "|", ">", "|-", ">+", "|+"):
        return first.strip("'").strip('"')
    key_indent = len(indent_key) - len(indent_key.lstrip(" "))
    rest = block[m.end() + 1 :]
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


def extract_description_plain(txt: str) -> str:
    m_desc = re.search(r"(?m)^  description:\n", txt)
    if not m_desc:
        return ""
    rest = txt[m_desc.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    val = extract_yaml_block_scalar(block, "    value")
    if not val:
        val = extract_yaml_block_scalar(block, "    unidentified")
    return clean_html(val)


def extract_classes(txt: str) -> List[str]:
    m = re.search(r"(?m)^    classes:\n((?:      - .+\n?)+)", txt)
    if not m:
        return []
    out: List[str] = []
    for ln in m.group(1).splitlines():
        st = ln.strip()
        if st.startswith("- "):
            out.append(st[2:].strip().strip("'").strip('"'))
    return out


def extract_tags(txt: str) -> List[str]:
    m = re.search(r"(?m)^  tags:\n((?:    - .+\n?)+)", txt)
    if not m:
        return []
    out: List[str] = []
    for ln in m.group(1).splitlines():
        st = ln.strip()
        if st.startswith("- "):
            out.append(st[2:].strip().strip("'").strip('"'))
    return out


def extract_sources(txt: str) -> List[Dict[str, str]]:
    m = re.search(r"(?m)^  sources:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    out: List[Dict[str, str]] = []
    for ch in re.split(r"(?m)^    - ", block):
        if not ch.strip():
            continue
        id_m = re.search(r"id:\s*([^\n]+)", ch)
        pg_m = re.search(r"pages:\s*([^\n]+)", ch)
        if id_m:
            entry: Dict[str, str] = {"id": id_m.group(1).strip().strip("'\"")}
            if pg_m:
                entry["pages"] = pg_m.group(1).strip().strip("'\"")
            out.append(entry)
    return out


def extract_changes(txt: str) -> List[Dict[str, str]]:
    m = re.search(r"(?m)^  changes:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    chunks = re.split(r"(?m)^    (?:- )?[a-zA-Z0-9_]+:\n", block)
    out: List[Dict[str, str]] = []
    for ch in chunks:
        if "formula:" not in ch or "target:" not in ch:
            continue
        formula = extract_yaml_block_scalar(ch, "      formula")
        if not formula:
            fm = re.search(r"formula:\s*(.+)", ch)
            formula = fm.group(1).strip().strip("'\"") if fm else ""
        tm = re.search(r"target:\s*([^\n]+)", ch)
        tym = re.search(r"type:\s*([^\n]+)", ch)
        opm = re.search(r"operator:\s*([^\n]+)", ch)
        if formula and tm:
            out.append({
                "formula": formula,
                "target": tm.group(1).strip().strip("'\""),
                "type": tym.group(1).strip().strip("'\"") if tym else "untyped",
                "operator": opm.group(1).strip().strip("'\"") if opm else "add",
            })
    return out


def extract_actions_meta(txt: str) -> List[Dict[str, str]]:
    m = re.search(r"(?m)^  actions:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    chunks = re.split(r"(?m)^    [a-zA-Z0-9_]+:\n", block)
    out: List[Dict[str, str]] = []
    for ch in chunks:
        if not ch.strip():
            continue
        act_m = re.search(r"activation:\n\s+type:\s*([^\n]+)", ch)
        nm_m = re.search(r"      name:\s*([^\n]+)", ch)
        rng_m = re.search(r"range:\n\s+units:\s*([^\n]+)", ch)
        dur_m = re.search(r"duration:\n\s+units:\s*([^\n]+)", ch)
        if act_m or nm_m:
            out.append({
                "activation": act_m.group(1).strip().strip("'\"").lower() if act_m else "",
                "name": nm_m.group(1).strip().strip("'\"") if nm_m else "",
                "range": rng_m.group(1).strip().strip("'\"").lower() if rng_m else "",
                "duration": dur_m.group(1).strip().strip("'\"").lower() if dur_m else "",
            })
    return out


def extract_uses_meta(txt: str) -> Dict[str, str]:
    m = re.search(r"(?m)^  uses:\n", txt)
    if not m:
        return {}
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    block = rest[: m_end.start()] if m_end else rest
    per_m = re.search(r"(?m)^    per:\s*([^\n]+)", block)
    mf_m = re.search(r"(?m)^    maxFormula:\s*([^\n]+)", block)
    out: Dict[str, str] = {}
    if per_m:
        per = per_m.group(1).strip().strip("'\"").lower()
        if per and per not in ("null", "~", "none"):
            out["per"] = per
    if mf_m:
        mf = mf_m.group(1).strip().strip("'\"")
        if mf and mf not in ("null", "~"):
            out["maxFormula"] = mf
    return out


def extract_supplement_links(txt: str) -> List[Dict[str, Any]]:
    """Extract structured `system.links.supplements` references (class-abilities/feats only)."""
    m = re.search(r"(?m)^  links:\n", txt)
    if not m:
        return []
    rest = txt[m.end() :]
    m_end = re.search(r"(?m)^  [a-zA-Z_]|^[a-zA-Z_]", rest)
    links_block = rest[: m_end.start()] if m_end else rest
    m_sup = re.search(r"(?m)^    supplements:\n((?:      .*\n?)+)", links_block)
    if not m_sup:
        return []
    sup_block = m_sup.group(1)
    out: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    for chunk in re.split(r"(?m)^      - ", sup_block):
        if not chunk.strip():
            continue
        uuid_m = re.search(r"uuid:\s*([^\n]+)", chunk)
        if not uuid_m:
            continue
        raw_uuid = uuid_m.group(1).strip().strip("'\"")
        pm = re.match(r"^Compendium\.pf1(?:-next)?\.(class-abilities|feats)\.Item\.([A-Za-z0-9]+)$", raw_uuid)
        if not pm:
            # Skip buffs and any non-class-ability/non-feat link targets
            continue
        pack_name, target_id = pm.group(1), pm.group(2)
        if raw_uuid in seen:
            continue
        seen.add(raw_uuid)
        lvl_m = re.search(r"level:\s*(\d+)", chunk)
        min_level = int(lvl_m.group(1)) if lvl_m and int(lvl_m.group(1)) >= 1 else 1
        out.append({
            "pack": pack_name,
            "targetId": target_id,
            "uuid": rewrite_legacy_uuid(raw_uuid),
            "minLevel": min_level,
        })
    return out


def extract_source_citation(sources: List[Dict[str, str]], fallback: str = "pf1-core class-abilities") -> Dict[str, Any]:
    if sources:
        src = sources[0]
        book = f"Paizo {src['id']}"
        cit: Dict[str, Any] = {"book": book, "originalBookVerified": False}
        pg_raw = src.get("pages", "")
        pg_m = re.match(r"(\d+)", pg_raw)
        if pg_m:
            page_num = int(pg_m.group(1))
            if page_num >= 1:
                cit["page"] = page_num
        return cit
    return {"book": fallback, "originalBookVerified": False}


# ---------------------------------------------------------------------------
# Formula & Target Normalization (strictly matching module/rules/formula.ts)
# ---------------------------------------------------------------------------


def is_safe_formula(expr: str) -> bool:
    """Validate that `expr` uses ONLY operators/functions/syntax supported by `module/rules/formula.ts`."""
    if not expr or not expr.strip():
        return False
    s = expr.strip()
    # Reject unsupported characters / Foundry syntax
    if any(ch in s for ch in ("?", ":", ";", "[", "]", "{", "}", "!", "=", "<", ">", "&", "|", '"', "'")):
        return False
    # Check function calls
    for m in re.finditer(r"([a-zA-Z_][a-zA-Z0-9_]*)\s*\(", s):
        if m.group(1).lower() not in ALLOWED_FORMULA_FUNCS:
            return False
    # Reject raw Foundry variable refs we do not guarantee exist in RollData
    for m in re.finditer(r"@([a-zA-Z0-9_.:-]+)", s):
        path = m.group(1)
        if not (
            path == "details.level.value"
            or path == "attributes.bab.total"
            or re.match(r"^abilities\.(?:str|dex|con|int|wis|cha)\.mod$", path)
            or re.match(r"^classes\.[a-z0-9_]+\.level$", path)
        ):
            return False
    # Must contain only allowed tokens
    if not re.match(r"^[0-9a-zA-Z_@.,+\-*/%() \t]+$", s):
        return False
    # Balanced parens check
    depth = 0
    for ch in s:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < 0:
                return False
    return depth == 0


def normalize_change_formula(
    raw_formula: str,
    primary_class_slug: str,
    all_class_slugs: Sequence[str] = (),
) -> Optional[Any]:
    """Return a finite number, canonical formula string, BracketedValue, or None."""
    s = raw_formula.strip().strip("'").strip('"').replace("\n", " ")
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        return None

    # Plain number fast path
    if re.match(r"^-?\d+(?:\.\d+)?$", s):
        num = float(s) if "." in s else int(s)
        return num

    # Normalize known Foundry paths -> canonical PF1e-Next paths
    uniq_slugs: List[str] = []
    for cs in all_class_slugs:
        if cs and cs not in uniq_slugs:
            uniq_slugs.append(cs)
    if len(uniq_slugs) > 1:
        cls_ref = "max(" + ", ".join(f"@classes.{cs}.level" for cs in uniq_slugs) + ")"
    elif primary_class_slug:
        cls_ref = f"@classes.{primary_class_slug}.level"
    else:
        cls_ref = "@details.level.value"
    s = s.replace("@class.unlevel", cls_ref)
    s = s.replace("@class.level", cls_ref)
    s = s.replace("@attributes.hd.total", "@details.level.value")
    s = s.replace("@attributes.level.value", "@details.level.value")

    # Simple single-threshold pattern: `if(gte(@classes.X.level, N), VAL)`
    m_if = re.match(
        r"^if\(\s*gte\(\s*@classes\.([a-z0-9_]+)\.level\s*,\s*(\d+)\s*\)\s*,\s*(-?\d+)\s*\)$",
        s,
    )
    if m_if:
        cslug, thresh, val = m_if.group(1), int(m_if.group(2)), int(m_if.group(3))
        if val == 0:
            return None
        return {
            "field": f"class:{cslug}:level",
            "brackets": [{"start": thresh, "value": val}],
        }

    # `if(gte(@classes.X.level, N), A, B)`
    m_if2 = re.match(
        r"^if\(\s*gte\(\s*@classes\.([a-z0-9_]+)\.level\s*,\s*(\d+)\s*\)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$",
        s,
    )
    if m_if2:
        cslug, thresh, hi_val, lo_val = m_if2.group(1), int(m_if2.group(2)), int(m_if2.group(3)), int(m_if2.group(4))
        brackets: List[Dict[str, Any]] = []
        if thresh > 1:
            brackets.append({"start": 1, "end": thresh - 1, "value": lo_val})
        brackets.append({"start": thresh, "value": hi_val})
        return {
            "field": f"class:{cslug}:level",
            "brackets": brackets,
        }

    # `BASE + if(gte(@classes.X.level, N), STEP)`
    m_add_if = re.match(
        r"^(\d+)\s*\+\s*if\(\s*gte\(\s*@classes\.([a-z0-9_]+)\.level\s*,\s*(\d+)\s*\)\s*,\s*(\d+)\s*\)$",
        s,
    )
    if m_add_if:
        base, cslug, thresh, step = (
            int(m_add_if.group(1)),
            m_add_if.group(2),
            int(m_add_if.group(3)),
            int(m_add_if.group(4)),
        )
        brackets = []
        if thresh > 1:
            brackets.append({"start": 1, "end": thresh - 1, "value": base})
        brackets.append({"start": thresh, "value": base + step})
        return {
            "field": f"class:{cslug}:level",
            "brackets": brackets,
        }

    if is_safe_formula(s):
        return s
    return None


def map_change_target(raw_target: str) -> Optional[str]:
    if not raw_target:
        return None
    t = raw_target.strip()
    if t.startswith("skill."):
        rest = t[len("skill.") :]
        norm = CANONICAL_SKILLS.get(rest.lower())
        if norm:
            return norm
        return f"skill:{rest}"
    key = t.lower()
    if key in CHANGE_TARGET_MAP:
        return CHANGE_TARGET_MAP[key]
    return None


def normalize_bonus_type(raw_type: str, value: Any, raw_target: str = "") -> str:
    bt = BONUS_TYPE_MAP.get(raw_type.lower().strip(), "untyped")
    t_low = raw_target.lower().strip()
    if bt == "untyped":
        if t_low == "nac":
            bt = "naturalArmor"
        elif t_low == "aac":
            bt = "armor"
        elif t_low == "sac":
            bt = "shield"
    if bt == "untyped" and isinstance(value, (int, float)) and not isinstance(value, bool) and value < 0:
        return "penalty"
    if bt == "penalty" and isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
        return "untyped"
    return bt


STACKING_BONUS_TYPES: Set[str] = {"dodge", "untyped", "circumstance", "racial"}


def infer_ability_source_metadata(value: Any, bonus_type: str) -> Dict[str, str]:
    """Infer `abilitySource` & `abilityDerivation` when a formula references a single `@abilities.<ab>.mod`."""
    if not isinstance(value, str):
        return {}
    mods = re.findall(r"@abilities\.(str|dex|con|int|wis|cha)\.mod\b", value)
    distinct = set(mods)
    if len(distinct) != 1:
        return {}
    ab = next(iter(distinct))
    derivation = "untypedAbilityMod" if bonus_type in STACKING_BONUS_TYPES else "typedFromAbility"
    return {
        "abilitySource": ab,
        "abilityDerivation": derivation,
    }


STAT_REPLACEMENT_CHANGE_TARGETS: Dict[str, str] = {
    "ac": "ac:dex",
    "cmd": "cmd:dex",
    "init": "init",
    "cmb": "cmb",
    "fort": "save:fort",
    "ref": "save:ref",
    "will": "save:will",
}


SKILLS_BY_GOVERNING_ABILITY: Dict[str, Tuple[str, ...]] = {
    "str": ("skill:climb", "skill:swim"),
    "dex": ("skill:acrobatics", "skill:disableDevice", "skill:escapeArtist", "skill:fly", "skill:ride", "skill:sleightOfHand", "skill:stealth"),
    "int": (
        "skill:appraise",
        "skill:craft",
        "skill:knowledge.arcana",
        "skill:knowledge.dungeoneering",
        "skill:knowledge.engineering",
        "skill:knowledge.geography",
        "skill:knowledge.history",
        "skill:knowledge.local",
        "skill:knowledge.nature",
        "skill:knowledge.nobility",
        "skill:knowledge.planes",
        "skill:knowledge.religion",
        "skill:linguistics",
        "skill:spellcraft",
    ),
    "wis": ("skill:heal", "skill:perception", "skill:profession", "skill:senseMotive", "skill:survival"),
    "cha": ("skill:bluff", "skill:diplomacy", "skill:disguise", "skill:handleAnimal", "skill:intimidate", "skill:perform", "skill:useMagicDevice"),
}


def try_lift_stat_replacement_changes(
    ability_id: str,
    name: str,
    slug: str,
    raw_target: str,
    raw_formula: str,
    citation: Dict[str, Any],
    rule_idx: int,
) -> List[Dict[str, Any]]:
    """Generalized lifting: `@abilities.<with>.mod - @abilities.<rep>.mod` -> StatReplacement rule(s)."""
    sr_targets: List[str] = []
    static_tgt = STAT_REPLACEMENT_CHANGE_TARGETS.get(raw_target.lower().strip())
    if static_tgt:
        sr_targets = [static_tgt]
    else:
        mapped = map_change_target(raw_target)
        if mapped and mapped.startswith("skill:ability:"):
            ab_key = mapped.split(":")[-1]
            sr_targets = list(SKILLS_BY_GOVERNING_ABILITY.get(ab_key, ()))
        elif mapped and mapped.startswith("skill:"):
            sr_targets = [mapped]
    if not sr_targets:
        return []
    f = raw_formula.strip().strip("'").strip('"')
    while f.startswith("(") and f.endswith(")"):
        f = f[1:-1].strip()
    m = re.match(
        r"^@abilities\.(str|dex|con|int|wis|cha)\.mod\s*-\s*@abilities\.(str|dex|con|int|wis|cha)\.mod$",
        f,
    )
    if m:
        with_ab, rep_ab = m.group(1), m.group(2)
    else:
        m_rev = re.match(
            r"^-\s*@abilities\.(str|dex|con|int|wis|cha)\.mod\s*\+\s*@abilities\.(str|dex|con|int|wis|cha)\.mod$",
            f,
        )
        if not m_rev:
            return []
        rep_ab, with_ab = m_rev.group(1), m_rev.group(2)
    if with_ab == rep_ab:
        return []
    out: List[Dict[str, Any]] = []
    for offset, sr_target in enumerate(sr_targets):
        rule: Dict[str, Any] = {
            "key": "StatReplacement",
            "id": f"{ability_id}-sr-{rule_idx + offset}",
            "label": f"{name} ({with_ab.title()} replaces {rep_ab.title()} on {sr_target})",
            "sourceTag": f"class-feature:{slug}:{sr_target}",
            "target": sr_target,
            "replacesAbility": rep_ab,
            "withAbility": with_ab,
            "mode": "replace",
            "citation": citation,
        }
        if sr_target == "ac:dex":
            rule["respectsArmorMaxDex"] = True
            rule["denyWhenFlatFooted"] = True
        elif sr_target == "cmd:dex":
            rule["denyWhenFlatFooted"] = True
        out.append(rule)
    return out


# ---------------------------------------------------------------------------
# Generalized Prose Extractors (conservative, high-precision)
# ---------------------------------------------------------------------------

SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")

NEGATIVE_SUBJECT_RE = re.compile(
    r"\b(?:target|targets|creature|creatures|enemy|enemies|foe|foes|opponent|opponents|attacker|attackers|defender|"
    r"ally|allies|mount|companion|familiar|eidolon|cohort|follower|servant|construct|undead\s+servant|"
    r"lock|locks|door|doors|wall|walls|object|objects|chest|chests|window|windows|weapon|armor|shield|potion|item|trap)\s+"
    r"(?:takes?|suffers?|gains?|receives?|must|is|are|has|have|loses?|bypasses?|ignores?|gets?|can)\b|"
    r"\b(?:affected\s+allies|an\s+ally|any\s+ally|your\s+(?:ally|allies|mount|companion|familiar|eidolon|cohort|animal\s+companion)|"
    r"the\s+[a-z']+'s\s+(?:mount|companion|familiar|eidolon|cohort|animal\s+companion)|"
    r"touch(?:es|ed)?\s+(?:an?\s+)?(?:ally|creature)|it\s+(?:gains?|has|have|receives?|adds?|deals?))\b|"
    r"\bpenalt(?:y|ies)\b|\bagainst\s+(?:you|her|him|them)\b|\bsave\s+dc\b|\bno\s+longer\b|\bloses?\s+(?:this|the|all|her|his|their)\b|"
    r"\bnot\s+immune\b|\bovercomes?\s+(?:damage\s+reduction|dr|resistance)\b|\bbypasses?\s+(?:damage\s+reduction|dr|resistance)\b|"
    r"\bignores?\s+(?:damage\s+reduction|dr|resistance|immunity|immunities)\b",
    re.I,
)

NON_SELF_CONTEXT_RE = re.compile(
    r"\b(?:mount|animal\s+companion|familiar|eidolon|cohort)\b",
    re.I,
)

CONDITIONAL_SITUATIONAL_BONUS_RE = re.compile(
    r"\b(?:to\s+resist|to\s+avoid|to\s+escape|to\s+overcome|to\s+confirm|to\s+jump|to\s+swim|to\s+climb|to\s+balance|"
    r"to\s+hold|to\s+break|to\s+disarm|to\s+trip|to\s+grapple|to\s+sunder|to\s+feint|to\s+demoralize|to\s+identify|"
    r"to\s+detect|to\s+track|to\s+disable|to\s+open|to\s+pick|to\s+stabilize|to\s+prevent|to\s+negate|to\s+reduce|"
    r"to\s+recall|to\s+find|to\s+notice|to\s+save|on\s+checks\s+to|when\s+using|when\s+making|when\s+attempting|"
    r"when\s+wearing|when\s+fighting|when\s+attacking|when\s+flanking|when\s+charging|when\s+dealing|when\s+casting|"
    r"when\s+taking|when\s+performing|when\s+grappling|when\s+mounted|when\s+unmounted|when\s+underwater|"
    r"when\s+(?:he|she|you|they)\s+|whenever\s+|"
    r"if\s+you|if\s+the|if\s+she|if\s+he|unless|while\s+wearing|while\s+carrying|while\s+wielding|while\s+adjacent|"
    r"while\s+in\s+(?:light|medium|heavy)|for\s+1\s+round|for\s+\d+\s+rounds?|next\s+(?:attack|round|turn|save|saving\s+throw)|"
    r"spend(?:ing)?\s+\d+|expend(?:ing)?\s+\d+|per\s+day)\b",
    re.I,
)

CONDITIONAL_DAMAGE_DICE_RE = re.compile(
    r"\b(?:unaware|flat-footed|flanked|denied|stalker|avenger|vigilante|bomb|bombs|demolition|studying|studied|"
    r"nonlethal|when\s+|whenever\s+|if\s+|against\s+a\s+|against\s+an\s+|per\s+round|once\s+per|spend(?:ing)?|"
    r"expend(?:ing)?|standard\s+action|consecutive\s+rounds|on\s+a\s+critical|critically\s+hit)\b",
    re.I,
)

INSTANT_AURA_NAME_REJECT_RE = re.compile(
    r"\b(?:blast|flash|burst|cone|nova|explosion|wave|eruption|line|beam|ray|shards?)\b",
    re.I,
)

MODE_PREDICATE_MAP: List[Tuple[str, Any]] = [
    (r"\bwhile\s+raging\b|\bduring\s+(?:a\s+|her\s+|his\s+)?rage\b", "self:mode:rage"),
    (r"\bwhile\s+bloodraging\b|\bduring\s+(?:a\s+|her\s+|his\s+)?bloodrage\b", "self:mode:bloodrage"),
]

SOURCE_PREDICATE_MAP: List[Tuple[str, str]] = [
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:fear|fright|shaken|panicked)\b", "source:fear"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?charm(?:\s+effects?)?\b", "source:charm"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?compulsion(?:\s+effects?)?\b", "source:compulsion"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?enchantment(?:\s+spells?|\s+effects?)?\b", "source:enchantment"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?illusion(?:\s+spells?|\s+effects?)?\b", "source:illusion"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?poison(?:\s+effects?)?\b", "source:poison"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?disease(?:\s+effects?)?\b", "source:disease"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?mind-affecting\b", "source:mind-affecting"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?(?:spell-like\s+and\s+supernatural\s+abilities\s+of\s+fey|fey)\b", "source:fey"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:attacks?\s+made\s+(?:or\s+effects?\s+created\s+)?by\s+)?evil\s+creatures?\b", "target:alignment:evil"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:attacks?\s+made\s+(?:or\s+effects?\s+created\s+)?by\s+)?good\s+creatures?\b", "target:alignment:good"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:attacks?\s+made\s+(?:or\s+effects?\s+created\s+)?by\s+)?chaotic\s+creatures?\b", "target:alignment:chaotic"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:attacks?\s+made\s+(?:or\s+effects?\s+created\s+)?by\s+)?lawful\s+creatures?\b", "target:alignment:lawful"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?spells?(?:\s+and\s+spell-like\s+abilities)?\b", "source:spell"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?traps?\b", "source:trap"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?curses?\b", "source:curse"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?death(?:\s+effects?)?\b", "source:death"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?paralysis\b", "source:paralysis"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?petrification\b", "source:petrification"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?sleep(?:\s+effects?)?\b", "source:sleep"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?negative\s+energy\b", "source:negative-energy"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?energy\s+drain\b", "source:energy-drain"),
    (r"\b(?:made\s+)?(?:against|vs\.?|versus|to\s+resist)\s+(?:the\s+)?(?:fire|cold|acid|electricity|sonic)\b", "source:energy"),
]

SITUATIONAL_QUALIFIER_RE = re.compile(
    r"\b(?:against|vs\.?|versus|to\s+resist|when|while)\b",
    re.I,
)

LEADING_UNLOCK_LEVEL_RE = re.compile(
    r"^(?:(?:starting|beginning)\s+at|at|upon\s+reaching)\s+(\d+)(?:st|nd|rd|th)\s+level\b",
    re.I,
)


def extract_leading_unlock_level(text: str) -> Optional[int]:
    """Extract an explicit leading `'At Nth level'` / `'Starting at Nth level'` unlock gate."""
    if not text:
        return None
    m = LEADING_UNLOCK_LEVEL_RE.match(text.strip())
    if not m:
        return None
    lvl = int(m.group(1))
    return lvl if 2 <= lvl <= 20 else None


def make_level_predicate(level: Optional[int], primary_class_slug: str) -> Optional[Dict[str, Any]]:
    if level is None or level <= 1:
        return None
    field = f"class:{primary_class_slug}:level" if primary_class_slug else "actor:level"
    return {"gte": [field, level]}


def rule_has_level_gate(rule: Dict[str, Any]) -> bool:
    val = rule.get("value")
    if isinstance(val, dict) and isinstance(val.get("field"), str) and (":level" in val["field"] or ".level" in val["field"]):
        return True
    for pred in rule.get("predicate") or []:
        if isinstance(pred, dict):
            for op, payload in pred.items():
                if op in ("gte", "gt", "eq") and isinstance(payload, list) and len(payload) == 2 and isinstance(payload[0], str) and (":level" in payload[0] or payload[0] == "actor:level"):
                    return True
    return False

SAVE_SELECTORS: Set[str] = {"all-saves", "fort", "ref", "will"}


def _dedupe_preds(preds: List[Any]) -> List[Any]:
    out: List[Any] = []
    seen: Set[str] = set()
    for p in preds:
        k = json.dumps(p, sort_keys=True)
        if k not in seen:
            seen.add(k)
            out.append(p)
    return out


def detect_mode_predicates(sentence: str) -> List[Any]:
    preds: List[Any] = []
    for pat, pred in MODE_PREDICATE_MAP:
        if re.search(pat, sentence, re.I):
            preds.append(pred)
    return _dedupe_preds(preds)


def detect_clause_source_predicates(clause: str) -> List[str]:
    preds: List[str] = []
    for pat, pred in SOURCE_PREDICATE_MAP:
        if re.search(pat, clause, re.I):
            preds.append(pred)
    return _dedupe_preds(preds)


def extract_stat_selector(phrase: str) -> Optional[str]:
    p = phrase.strip().lower()
    for pat, sel in STAT_PHRASE_MAP:
        if re.match(rf"^(?:{pat})\b", p):
            return sel
    return None


def extract_prose_rules(
    ability_id: str,
    name: str,
    slug: str,
    desc: str,
    citation: Dict[str, Any],
    feats_by_name: Dict[str, Tuple[str, str]],
    existing_keys_and_targets: Set[str],
    toggle_option: Optional[str] = None,
    has_instant_action: bool = False,
    primary_class_slug: str = "",
    ability_unlock_level: Optional[int] = None,
) -> List[Dict[str, Any]]:
    rules: List[Dict[str, Any]] = []
    if not desc:
        return rules

    sentences = SENTENCE_SPLIT_RE.split(desc)
    source_tag = f"class-feature:{slug}"
    seen_flat_sig: Set[Tuple[str, str, str]] = set()
    seen_dr_sig: Set[str] = set()
    seen_er_types: Set[str] = set()
    seen_immunities: Set[str] = set()
    seen_senses: Set[str] = set()
    seen_dice: Set[str] = set()
    seen_grants: Set[str] = set()
    emitted_aura = False
    is_non_self_desc = bool(NON_SELF_CONTEXT_RE.search(desc))
    is_blast_name = bool(INSTANT_AURA_NAME_REJECT_RE.search(name)) and "aura" not in name.lower()

    bonus_types_rx = "|".join(
        sorted(
            (
                "dodge",
                "circumstance",
                "racial",
                "enhancement",
                "deflection",
                "natural armor",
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
            ),
            key=len,
            reverse=True,
        )
    )
    # Non-greedy target capture terminated strictly BEFORE situational qualifiers (`against`, `vs.`, `to resist`, `when`, `while`)
    typed_bonus_re = re.compile(
        rf"\+(\d+)\s+({bonus_types_rx})\s+bonus\s+(?:on|to)\s+([a-zA-Z][a-zA-Z\s()]{{1,38}}?)(?=\s+(?:against|vs\.?|versus|to\s+resist|when|while|if|unless|for|on\s+checks)\b|[.,;)\n]|$)",
        re.I,
    )
    untyped_bonus_re = re.compile(
        r"\b(?:gains?|receives?|has|adds?)\s+(?:a\s+|an\s+)?\+(\d+)\s+bonus\s+(?:on|to)\s+([a-zA-Z][a-zA-Z\s()]{1,38}?)(?=\s+(?:against|vs\.?|versus|to\s+resist|when|while|if|unless|for|on\s+checks)\b|[.,;)\n]|$)",
        re.I,
    )
    dr_re = re.compile(
        r"\b(?:damage\s+reduction|\bDR)\s+(\d+)\s*/\s*([a-zA-Z\-–— ]{1,30}?)(?:[.;,)\]]|\s+(?:and|or)\s+(?:resistance|energy|immune)|\s+while\b|\s+against\b|$)",
        re.I,
    )
    er_re = re.compile(
        r"\b(?:resistance|resist)\s+(?:to\s+)?(acid|cold|electricity|fire|sonic)\s+(\d+)\b|\b(acid|cold|electricity|fire|sonic)\s+resistance\s+(\d+)\b",
        re.I,
    )
    immune_re = re.compile(
        r"\b(?:is|are|becomes?|gains?|remains?)\s+(?:permanently\s+)?immune\s+to\s+([a-zA-Z][a-zA-Z0-9\s,\-]{2,55}?)(?:[.;)]|$)",
        re.I,
    )
    sense_dist_re = re.compile(
        r"\b(?:gains?|has|possesses?|grants?)\s+(?:you\s+)?(darkvision|blindsense|blindsight|tremorsense)\s+(?:out\s+to\s+|of\s+|up\s+to\s+)?(\d+)\s*(?:feet|ft\.?)\b",
        re.I,
    )
    sense_flag_re = re.compile(
        r"\b(?:gains?|has|possesses?)\s+(low-light\s+vision|scent)\b",
        re.I,
    )
    aura_re = re.compile(
        r"\b(?:emits?|radiates?|creates?|projects?|surrounds?\s+(?:himself|herself|yourself|themselves)\s+with)\s+(?:a\s+|an\s+)?(\d+)[- ]?(?:feet|foot|ft\.?)[- ]?(?:radius\s+)?(?:aura|emanation)\b|"
        r"\b(?:aura|emanation)\s+(?:of\s+[a-zA-Z\s]{1,25}\s+)?(?:extends?\s+(?:out\s+to\s+)?|within\s+)(\d+)[- ]?(?:feet|foot|ft\.?)\b",
        re.I,
    )
    damage_dice_re = re.compile(
        r"\b(?:deals?|gains?|adds?)\s+(?:an\s+)?(?:additional|extra)\s+(\d+)(d(?:3|4|6|8|10|12))\s+(?:points?\s+of\s+)?(acid|cold|electricity|fire|sonic|force|positive|negative|precision|bleed|bludgeoning|piercing|slashing|nonlethal)?\s*damage\b",
        re.I,
    )
    bonus_feat_re = re.compile(
        r"\bgains?\s+([A-Z][A-Za-z' \-]{2,36}?)\s+as\s+a\s+bonus\s+feat\b"
    )

    for s_idx, sentence in enumerate(sentences):
        st = sentence.strip()
        if not st:
            continue

        prev_st = sentences[s_idx - 1].strip() if s_idx > 0 else ""
        neg_subj = bool(NEGATIVE_SUBJECT_RE.search(st))
        if not neg_subj and re.match(r"^(?:it|they|this\s+mount|the\s+mount|the\s+companion)\s+", st, re.I):
            if prev_st and (NON_SELF_CONTEXT_RE.search(prev_st) or NEGATIVE_SUBJECT_RE.search(prev_st)):
                neg_subj = True

        mode_preds = detect_mode_predicates(st)
        sent_lvl = extract_leading_unlock_level(st)
        eff_lvl = sent_lvl if sent_lvl is not None else ability_unlock_level
        lvl_pred = make_level_predicate(eff_lvl, primary_class_slug)
        base_preds = _dedupe_preds(
            ([lvl_pred] if lvl_pred else [])
            + ([toggle_option] if toggle_option else [])
            + mode_preds
        )
        has_situational_cond = bool(CONDITIONAL_SITUATIONAL_BONUS_RE.search(st)) and not mode_preds

        def _clause_save_preds(match_obj: re.Match[str], selector: str) -> Optional[List[Any]]:
            """Inspect full clause from match start so situational qualifiers never leak unconditionally."""
            full_slice = st[match_obj.start() : match_obj.end() + 140]
            # Stop at sentence/clause boundary after match end
            rel_end = match_obj.end() - match_obj.start()
            tail = full_slice[rel_end:]
            tail_clause = re.split(r"[.;,]", tail, maxsplit=1)[0]
            full_clause = full_slice[:rel_end] + tail_clause
            has_qual = bool(SITUATIONAL_QUALIFIER_RE.search(full_clause))
            src_preds = detect_clause_source_predicates(full_clause) if (selector in SAVE_SELECTORS or selector == "ac") else []
            if has_qual:
                if src_preds:
                    return _dedupe_preds(base_preds + src_preds)
                # Mode predicates (e.g. "while raging") are already captured in mode_preds
                if mode_preds and not re.search(r"\b(?:against|vs\.?|versus|to\s+resist)\b", full_clause, re.I):
                    return base_preds
                return None
            return _dedupe_preds(base_preds + src_preds)

        # 1. Typed / untyped bonuses (skip negative/enemy/object/ally/mount/situational sentences!)
        if not neg_subj and not has_situational_cond:
            for m in typed_bonus_re.finditer(st):
                val = int(m.group(1))
                if val < 1 or val > 20:
                    continue
                bt_raw = m.group(2).lower().strip()
                bt = BONUS_TYPE_MAP.get(bt_raw)
                sel = extract_stat_selector(m.group(3))
                if not bt or not sel:
                    continue
                if sel in existing_keys_and_targets:
                    continue
                # Reject conditional target/skill check qualifiers unless toggle-gated
                rule_preds = _clause_save_preds(m, sel)
                if rule_preds is None:
                    continue
                sig = (sel, bt, json.dumps(rule_preds, sort_keys=True))
                if sig in seen_flat_sig:
                    continue
                seen_flat_sig.add(sig)
                rule: Dict[str, Any] = {
                    "key": "FlatModifier",
                    "id": f"{ability_id}-fm-{len(rules)}",
                    "label": f"{name} (+{val} {bt})",
                    "sourceTag": f"{source_tag}:{sel}",
                    "selector": sel,
                    "value": val,
                    "bonusType": bt,
                    "citation": citation,
                }
                if rule_preds:
                    rule["predicate"] = rule_preds
                rules.append(rule)

            for m in untyped_bonus_re.finditer(st):
                val = int(m.group(1))
                if val < 1 or val > 10:
                    continue
                sel = extract_stat_selector(m.group(2))
                if not sel or sel in existing_keys_and_targets:
                    continue
                rule_preds = _clause_save_preds(m, sel)
                if rule_preds is None:
                    continue
                sig = (sel, "untyped", json.dumps(rule_preds, sort_keys=True))
                if sig in seen_flat_sig:
                    continue
                seen_flat_sig.add(sig)
                rule = {
                    "key": "FlatModifier",
                    "id": f"{ability_id}-fm-{len(rules)}",
                    "label": f"{name} (+{val})",
                    "sourceTag": f"{source_tag}:{sel}",
                    "selector": sel,
                    "value": val,
                    "bonusType": "untyped",
                    "citation": citation,
                }
                if rule_preds:
                    rule["predicate"] = rule_preds
                rules.append(rule)

        # 2. Damage Reduction (NEVER attach source:* predicates; gate on toggle/mode only!)
        if not neg_subj and not re.search(r"\b(?:bypasses?|ignores?|overcomes?|reduces?|penetrates?)\s+(?:the\s+|a\s+|its\s+|their\s+)?(?:damage\s+reduction|dr)\b", st, re.I):
            for m in dr_re.finditer(st):
                val = int(m.group(1))
                if val < 1 or val > 30:
                    continue
                bypass_raw = m.group(2).strip().lower()
                if bypass_raw in ("-", "–", "—", "none", ""):
                    bypass = {"logic": "none", "traits": []}
                elif " and " in bypass_raw:
                    parts = [CANONICAL_DR_TRAITS.get(p.strip()) for p in bypass_raw.split(" and ")]
                    traits = sorted({p for p in parts if p})
                    bypass = {"logic": "and", "traits": traits} if traits else {"logic": "none", "traits": []}
                elif " or " in bypass_raw:
                    parts = [CANONICAL_DR_TRAITS.get(p.strip()) for p in bypass_raw.split(" or ")]
                    traits = sorted({p for p in parts if p})
                    bypass = {"logic": "or", "traits": traits} if traits else {"logic": "none", "traits": []}
                else:
                    single = CANONICAL_DR_TRAITS.get(bypass_raw.strip())
                    if not single:
                        for k, v in CANONICAL_DR_TRAITS.items():
                            if bypass_raw.startswith(k):
                                single = v
                                break
                    bypass = {"logic": "or", "traits": [single]} if single else {"logic": "none", "traits": []}
                sig = f"{val}:{bypass['logic']}:{','.join(bypass['traits'])}"
                if sig in seen_dr_sig:
                    continue
                seen_dr_sig.add(sig)
                rule = {
                    "key": "ResistanceDR",
                    "id": f"{ability_id}-dr-{len(rules)}",
                    "label": f"{name} (DR {val}/{','.join(bypass['traits']) or '-'})",
                    "sourceTag": f"{source_tag}:dr",
                    "kind": "dr",
                    "value": val,
                    "bypass": bypass,
                    "citation": citation,
                }
                if base_preds:
                    rule["predicate"] = list(base_preds)
                rules.append(rule)

        # 3. Energy Resistance (NEVER attach source:* predicates; gate on toggle/mode only!)
        if not neg_subj and not re.search(r"\b(?:bypasses?|ignores?|overcomes?|reduces?)\s+(?:acid|cold|electricity|fire|sonic|energy)?\s*resist", st, re.I):
            for m in er_re.finditer(st):
                energy = (m.group(1) or m.group(3)).lower()
                val = int(m.group(2) or m.group(4))
                if val < 1 or val > 40 or energy in seen_er_types:
                    continue
                seen_er_types.add(energy)
                rule = {
                    "key": "ResistanceDR",
                    "id": f"{ability_id}-er-{energy}",
                    "label": f"{name} (Resist {energy.title()} {val})",
                    "sourceTag": f"{source_tag}:er:{energy}",
                    "kind": "energy-resistance",
                    "value": val,
                    "energyTypes": [energy],
                    "citation": citation,
                }
                if base_preds:
                    rule["predicate"] = list(base_preds)
                rules.append(rule)

        # 4. Immunity (strictly guard negation / enemy / non-self subjects; NO source:* bleed!)
        if not neg_subj and not re.search(
            r"\b(?:not|no\s+longer|never|loses?|target|targets|enemy|enemies|"
            r"creatures?\s+(?:that\s+are\s+|who\s+are\s+)?(?:are\s+|is\s+)?immune\b|"
            r"creatures?\s+(?:are|that\s+are|who\s+are)\b|"
            r"anyone\s+(?:who\s+is\s+)?immune\b|"
            r"(?:is|are)\s+also\s+immune\b|"
            r"immune\s+to\s+(?:this|these|that|such|the\s+(?:ability|effect|effects|attack|deed|power)))\b",
            st,
            re.I,
        ):
            for m in immune_re.finditer(st):
                raw_list = m.group(1).lower()
                energies: List[str] = []
                traits: List[str] = []
                for e in sorted(ENERGY_TYPES):
                    if re.search(rf"\b{e}\b", raw_list) and e not in seen_immunities:
                        energies.append(e)
                        seen_immunities.add(e)
                for t in KNOWN_CONDITION_OR_TRAIT_IMMUNITIES:
                    if re.search(rf"\b{re.escape(t)}", raw_list):
                        canon_t = "confusion" if t == "confus" else t
                        if canon_t not in seen_immunities:
                            traits.append(canon_t)
                            seen_immunities.add(canon_t)
                if energies or traits:
                    rule = {
                        "key": "ResistanceDR",
                        "id": f"{ability_id}-imm-{len(rules)}",
                        "label": f"{name} (Immunity)",
                        "sourceTag": f"{source_tag}:immunity",
                        "kind": "immunity",
                        "citation": citation,
                    }
                    if energies:
                        rule["energyTypes"] = energies
                    if traits:
                        rule["conditionOrTraitImmunities"] = traits
                    if base_preds:
                        rule["predicate"] = list(base_preds)
                    rules.append(rule)

        # 5. Senses (skip non-self subjects)
        if not neg_subj and not re.search(r"\b(?:negates?|blocks?|ignores?|creatures?\s+with)\b", st, re.I):
            for m in sense_dist_re.finditer(st):
                skind = m.group(1).lower()
                dist = int(m.group(2))
                if dist < 5 or dist > 240 or skind in seen_senses:
                    continue
                seen_senses.add(skind)
                rule = {
                    "key": "FlatModifier",
                    "id": f"{ability_id}-sense-{skind}",
                    "label": f"{name} ({skind.title()} {dist} ft.)",
                    "sourceTag": f"{source_tag}:sense:{skind}",
                    "selector": f"sense:{skind}",
                    "value": dist,
                    "bonusType": "untyped",
                    "citation": citation,
                }
                if base_preds:
                    rule["predicate"] = list(base_preds)
                rules.append(rule)
            for m in sense_flag_re.finditer(st):
                sflag = re.sub(r"\s+", "-", m.group(1).lower().strip())
                if sflag in seen_senses:
                    continue
                seen_senses.add(sflag)
                rules.append({
                    "key": "RollOption",
                    "id": f"{ability_id}-sense-{sflag}",
                    "label": f"{name} ({m.group(1).title()})",
                    "sourceTag": f"{source_tag}:sense:{sflag}",
                    "domain": "all",
                    "option": f"self:sense:{sflag}",
                    "toggleable": False,
                    "defaultValue": True,
                    "citation": citation,
                })

        # 6. Auras (explicit aura/emanation only; reject instantaneous damage blasts!)
        if (
            not emitted_aura
            and not has_instant_action
            and not is_blast_name
            and not neg_subj
            and not re.search(r"\b(?:teleport|blink|dimension\s+door|range\s+of|reach|threaten)\b", st, re.I)
            and not re.search(r"\b(?:deals?|takes?|suffers?|inflicts?)\b.{0,45}\bdamage\b", st, re.I)
        ):
            am = aura_re.search(st)
            if am:
                rad_str = am.group(1) or am.group(2)
                if rad_str:
                    rad = int(rad_str)
                    if 5 <= rad <= 300:
                        emitted_aura = True
                        if "allies" in st.lower() and "enemies" not in st.lower():
                            affects = "self-and-allies"
                        elif "enemies" in st.lower() and "allies" not in st.lower():
                            affects = "enemies"
                        else:
                            affects = "all"
                        aura_slug = slugify_kebab(name)
                        aura_effect: Dict[str, Any] = {
                            "inlineRules": [
                                {
                                    "key": "RollOption",
                                    "id": f"{ability_id}-aura-effect",
                                    "label": f"{name} (Aura Effect)",
                                    "sourceTag": f"{source_tag}:aura-effect",
                                    "domain": "aura",
                                    "option": f"self:aura:{aura_slug}",
                                    "toggleable": False,
                                    "defaultValue": True,
                                    "placement": "hidden",
                                    "citation": citation,
                                },
                            ],
                        }
                        save_m = re.search(r"\b(fortitude|reflex|will)\s+sav(?:e|ing\s+throw)\b", st, re.I)
                        if save_m and affects != "self-and-allies":
                            save_key = {"fortitude": "fort", "reflex": "ref", "will": "will"}[save_m.group(1).lower()]
                            aura_effect["save"] = {
                                "type": save_key,
                                "dc": "10 + floor(@details.level.value / 2)",
                            }
                        aura_rule: Dict[str, Any] = {
                            "key": "Aura",
                            "id": f"{ability_id}-aura",
                            "label": f"{name} ({rad}-ft. Aura)",
                            "sourceTag": f"{source_tag}:aura",
                            "slug": aura_slug,
                            "radiusFt": rad,
                            "shape": "emanation",
                            "affects": affects,
                            "requiresLineOfEffect": True,
                            "effects": [aura_effect],
                            "citation": citation,
                        }
                        if base_preds:
                            aura_rule["predicate"] = list(base_preds)
                        rules.append(aura_rule)

        # 7. Bonus Damage Dice (strictly reject non-self / unaware / bomb / conditional prose!)
        if (
            not neg_subj
            and not CONDITIONAL_DAMAGE_DICE_RE.search(st)
            and not CONDITIONAL_DAMAGE_DICE_RE.search(name)
            and not re.search(r"\b(?:you\s+take|takes?\s+an\s+additional|suffers?\s+an\s+additional|against\s+you)\b", st, re.I)
        ):
            for m in damage_dice_re.finditer(st):
                cnt = int(m.group(1))
                die = m.group(2).lower()
                dtype = (m.group(3) or "untyped").lower()
                if cnt < 1 or cnt > 10 or die not in VALID_DIE_SIZES:
                    continue
                sig = f"{cnt}{die}:{dtype}"
                if sig in seen_dice:
                    continue
                seen_dice.add(sig)
                if dtype == "precision":
                    cat = "precision"
                elif dtype == "bleed":
                    cat = "bleed"
                elif dtype in ENERGY_TYPES:
                    cat = "energy"
                elif dtype in ("force", "positive", "negative"):
                    cat = "elemental"
                else:
                    cat = "weapon-base"
                rule = {
                    "key": "DamageDice",
                    "id": f"{ability_id}-dd-{len(rules)}",
                    "label": f"{name} (+{cnt}{die} {dtype})",
                    "sourceTag": f"{source_tag}:dice:{dtype}",
                    "selector": "weapon-damage",
                    "diceNumber": cnt,
                    "dieSize": die,
                    "damageType": dtype,
                    "category": cat,
                    "multiplyOnCrit": False,
                    "citation": citation,
                }
                if base_preds:
                    rule["predicate"] = list(base_preds)
                rules.append(rule)

        # 8. Concrete bonus feats -> GrantItem (reject mount/companion/familiar/ally sentences!)
        if not neg_subj and not is_non_self_desc:
            for m in bonus_feat_re.finditer(st):
                cand = m.group(1).strip()
                feat_info = feats_by_name.get(cand.lower())
                if feat_info:
                    feat_id, feat_name = feat_info
                    if feat_id in seen_grants:
                        continue
                    seen_grants.add(feat_id)
                    rules.append({
                        "key": "GrantItem",
                        "id": f"{ability_id}-grant-{feat_id}",
                        "label": f"{name} (Bonus Feat: {feat_name})",
                        "sourceTag": f"{source_tag}:bonus-feat:{slugify_kebab(feat_name)}",
                        "uuid": f"Compendium.pf1-next.feats.{feat_id}",
                        "trackAsBonusFeat": True,
                        "onDeleteActions": {"grantee": "detach", "granter": "cascade"},
                        "citation": citation,
                    })

    return rules


def build_activation_roll_option(
    ability_id: str,
    name: str,
    slug: str,
    actions: List[Dict[str, str]],
    uses: Dict[str, str],
    citation: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Build a canonical toggle `RollOption` from structured `system.actions` / `system.uses`."""
    raw_act = ""
    for a in actions:
        if a.get("activation"):
            raw_act = a["activation"]
            break
    per_raw = uses.get("per", "")

    if not raw_act and not per_raw:
        return None
    if raw_act in ("passive", "none", "special", "") and not per_raw:
        return None

    act_map = {
        "free": "free",
        "swift": "swift",
        "immediate": "free",  # RollOption schema allows passive|free|swift|move|standard
        "move": "move",
        "standard": "standard",
        "full": "standard",
        "round": "standard",
    }
    action_cost = act_map.get(raw_act, "passive")
    if action_cost not in VALID_ROLL_OPTION_ACTIONS:
        action_cost = "passive"

    placement = "combat-dock" if raw_act in ("free", "swift", "immediate") else "sheet-actions"
    rule: Dict[str, Any] = {
        "key": "RollOption",
        "id": f"{ability_id}-toggle",
        "label": name,
        "sourceTag": f"class-feature:{slug}",
        "domain": "all",
        "option": f"self:ability:{slugify_kebab(name)}",
        "toggleable": True,
        "defaultValue": False,
        "placement": placement,
        "actionCost": action_cost,
        "citation": citation,
    }
    if per_raw:
        per_map = {
            "round": "round",
            "minute": "minute",
            "day": "use",
            "hour": "use",
            "week": "use",
            "charges": "use",
            "single": "use",
            "lr": "use",
            "sr": "use",
        }
        mapped_per = per_map.get(per_raw, "use")
        if mapped_per in VALID_RESOURCE_PERIODS:
            rule["resourceCost"] = {
                "poolTag": slugify_kebab(name),
                "amount": 1,
                "per": mapped_per,
            }
    return rule


# ---------------------------------------------------------------------------
# Strict Schema Validator (mirrors module/rules/elements/*.ts)
# ---------------------------------------------------------------------------


def validate_predicate(stmt: Any, path: str, errors: List[str]) -> None:
    if isinstance(stmt, str):
        if not stmt.strip():
            errors.append(f"{path} empty predicate string")
        return
    if not isinstance(stmt, dict) or len(stmt) != 1:
        errors.append(f"{path} invalid predicate object")
        return
    op, payload = next(iter(stmt.items()))
    if op in ("and", "or", "nor"):
        if not isinstance(payload, list) or not payload:
            errors.append(f"{path}.{op} must be non-empty list")
            return
        for i, sub in enumerate(payload):
            validate_predicate(sub, f"{path}.{op}[{i}]", errors)
    elif op == "not":
        validate_predicate(payload, f"{path}.not", errors)
    elif op == "eq":
        if not (isinstance(payload, list) and len(payload) == 2 and isinstance(payload[0], str) and payload[0].strip()):
            errors.append(f"{path}.eq invalid")
    elif op in ("gt", "gte", "lt", "lte"):
        if not (isinstance(payload, list) and len(payload) == 2 and isinstance(payload[0], str) and isinstance(payload[1], (int, float)) and not isinstance(payload[1], bool)):
            errors.append(f"{path}.{op} invalid")
    else:
        errors.append(f"{path} unsupported op {op}")


def validate_num_or_formula_or_bracket(val: Any, path: str, errors: List[str]) -> None:
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return
    if isinstance(val, str) and val.strip():
        return
    if isinstance(val, dict) and "field" in val and "brackets" in val:
        if not isinstance(val["field"], str) or not val["field"].strip():
            errors.append(f"{path}.field invalid")
        brackets = val["brackets"]
        if not isinstance(brackets, list) or not brackets:
            errors.append(f"{path}.brackets invalid")
        else:
            for i, br in enumerate(brackets):
                if not isinstance(br, dict) or "value" not in br:
                    errors.append(f"{path}.brackets[{i}] invalid")
        return
    errors.append(f"{path} must be number, formula string, or BracketedValue")


def validate_rule_element(rule: Dict[str, Any]) -> List[str]:
    errors: List[str] = []
    if not isinstance(rule, dict):
        return ["rule must be dict"]
    key = rule.get("key")
    if key not in PF1_RULE_ELEMENT_KEYS:
        return [f"invalid key: {key!r}"]

    cit = rule.get("citation")
    if cit is not None:
        if not isinstance(cit, dict) or cit.get("originalBookVerified") is not False:
            errors.append("citation.originalBookVerified must be false")

    pred = rule.get("predicate")
    if pred is not None:
        if not isinstance(pred, list):
            errors.append("predicate must be list")
        else:
            for i, st in enumerate(pred):
                validate_predicate(st, f"predicate[{i}]", errors)

    if key == "FlatModifier":
        sel = rule.get("selector")
        if isinstance(sel, str):
            if not sel.strip():
                errors.append("selector empty")
        elif isinstance(sel, list):
            if not sel or not all(isinstance(x, str) and x.strip() for x in sel):
                errors.append("selector list invalid")
        else:
            errors.append("selector invalid")
        validate_num_or_formula_or_bracket(rule.get("value"), "value", errors)
        bt = rule.get("bonusType")
        if bt not in PF1_BONUS_TYPES:
            errors.append(f"invalid bonusType {bt!r}")
        if bt == "penalty" and isinstance(rule.get("value"), (int, float)) and rule["value"] > 0:
            errors.append("penalty FlatModifier cannot have positive numeric value")
    elif key == "RollOption":
        if not isinstance(rule.get("domain"), str) or not rule["domain"].strip():
            errors.append("domain invalid")
        if not isinstance(rule.get("option"), str) or not rule["option"].strip():
            errors.append("option invalid")
        ac = rule.get("actionCost")
        if ac is not None and ac not in VALID_ROLL_OPTION_ACTIONS:
            errors.append(f"invalid RollOption actionCost {ac!r}")
        rc = rule.get("resourceCost")
        if rc is not None:
            if not isinstance(rc, dict) or rc.get("per") not in VALID_RESOURCE_PERIODS or not isinstance(rc.get("amount"), (int, float)) or rc["amount"] <= 0:
                errors.append("invalid RollOption resourceCost")
    elif key == "GrantItem":
        if not isinstance(rule.get("uuid"), str) or not rule["uuid"].strip():
            errors.append("uuid invalid")
    elif key == "StatReplacement":
        if rule.get("mode") not in ("replace", "replace-if-higher"):
            errors.append("mode invalid")
    elif key == "ResistanceDR":
        kind = rule.get("kind")
        if kind not in ("dr", "energy-resistance", "hardness", "immunity", "vulnerability"):
            errors.append("ResistanceDR kind invalid")
        if kind in ("dr", "energy-resistance", "hardness"):
            validate_num_or_formula_or_bracket(rule.get("value"), "value", errors)
        if kind == "immunity" and not rule.get("energyTypes") and not rule.get("conditionOrTraitImmunities"):
            errors.append("immunity requires energyTypes or conditionOrTraitImmunities")
    elif key == "DamageDice":
        if rule.get("dieSize") is not None and rule.get("dieSize") not in VALID_DIE_SIZES:
            errors.append("dieSize invalid")
        if rule.get("category") not in VALID_DAMAGE_CATEGORIES:
            errors.append("category invalid")
        if not isinstance(rule.get("damageType"), str) or not rule["damageType"].strip():
            errors.append("damageType invalid")
    elif key == "Aura":
        if not isinstance(rule.get("slug"), str) or not rule["slug"].strip():
            errors.append("Aura slug invalid")
        rad = rule.get("radiusFt")
        if isinstance(rad, (int, float)) and rad <= 0:
            errors.append("Aura radiusFt must be > 0")
        if rule.get("affects") not in ("self-and-allies", "allies", "enemies", "all"):
            errors.append("Aura affects invalid")
        if not isinstance(rule.get("effects"), list):
            errors.append("Aura effects must be list")
    elif key == "ActionTrigger":
        if not isinstance(rule.get("outcome"), dict) or not rule["outcome"].get("kind"):
            errors.append("ActionTrigger outcome invalid")
    elif key == "ChoiceSet":
        if not isinstance(rule.get("flag"), str) or not rule["flag"].strip():
            errors.append("ChoiceSet flag invalid")
    return errors


def count_nested_rule_elements(node: Any, counts: Counter[str], invalid: List[str]) -> None:
    if isinstance(node, list):
        for x in node:
            count_nested_rule_elements(x, counts, invalid)
    elif isinstance(node, dict):
        if "key" in node and node["key"] in PF1_RULE_ELEMENT_KEYS:
            counts[node["key"]] += 1
            errs = validate_rule_element(node)
            if errs:
                invalid.append(f"{node.get('id', node['key'])}: {errs}")
        for k, v in node.items():
            if k in ("inlineRules", "effects"):
                count_nested_rule_elements(v, counts, invalid)


def index_core_feats(feats_dir: Path) -> Dict[str, Tuple[str, str]]:
    out: Dict[str, Tuple[str, str]] = {}
    if not feats_dir.exists():
        return out
    for p in sorted(feats_dir.glob("*.yaml")):
        txt = p.read_text(encoding="utf-8")
        if extract_top_scalar(txt, "_key").startswith("!folders!"):
            continue
        fid = extract_top_scalar(txt, "_id")
        fname = extract_top_scalar(txt, "name")
        if fid and fname:
            out[fname.lower()] = (fid, fname)
    return out


# ---------------------------------------------------------------------------
# Main Compilation Pipeline
# ---------------------------------------------------------------------------


def compile_class_abilities(
    packs_dir: Path = DEFAULT_CLASS_ABILITIES_DIR,
    feats_dir: Path = DEFAULT_FEATS_DIR,
    curated_path: Path = DEFAULT_CURATED_PATH,
    out_path: Path = DEFAULT_OUT_PATH,
) -> Dict[str, Any]:
    feats_by_name = index_core_feats(feats_dir)
    valid_feat_ids: Set[str] = {fid for fid, _ in feats_by_name.values()}

    curated_map: Dict[str, Dict[str, Any]] = {}
    if curated_path.exists():
        curated_doc = json.loads(curated_path.read_text(encoding="utf-8"))
        for entry in curated_doc.get("classAbilities", []):
            cid = entry["id"]
            curated_map[cid] = entry

    yaml_files = sorted(packs_dir.rglob("*.yaml"))
    folder_docs_skipped = 0
    total_scanned = 0
    curated_applied = 0
    was_prose_only_count = 0
    subfolder_yaml_files = 0
    subfolder_folder_docs_skipped = 0
    subfolder_scanned = 0
    subfolder_compiled_count = 0

    # Pre-read non-folder docs once so structured GrantItem links can be verified
    # against the full recursive catalog without a second filesystem pass.
    parsed_docs: List[Tuple[Path, bool, str, str, str]] = []
    seen_ids: Set[str] = set()
    id_to_name: Dict[str, str] = {}

    for yf in yaml_files:
        is_subfolder = yf.parent != packs_dir
        if is_subfolder:
            subfolder_yaml_files += 1
        txt = yf.read_text(encoding="utf-8")
        key = extract_top_scalar(txt, "_key")
        if key.startswith("!folders!"):
            folder_docs_skipped += 1
            if is_subfolder:
                subfolder_folder_docs_skipped += 1
            continue

        item_id = extract_top_scalar(txt, "_id")
        name = extract_top_scalar(txt, "name")
        if not item_id or not name:
            continue
        seen_ids.add(item_id)
        id_to_name[item_id] = name
        parsed_docs.append((yf, is_subfolder, txt, item_id, name))

    entries: List[Dict[str, Any]] = []

    for yf, is_subfolder, txt, item_id, name in parsed_docs:
        total_scanned += 1
        if is_subfolder:
            subfolder_scanned += 1

        raw_ab_type = extract_sys_scalar(txt, "abilityType").lower().strip()
        ab_type: Optional[str] = raw_ab_type if raw_ab_type in ("ex", "su", "sp") else None
        raw_tag = extract_sys_scalar(txt, "tag")
        classes = extract_classes(txt)
        sources = extract_sources(txt)
        citation = extract_source_citation(sources)
        slug = raw_tag if raw_tag else slugify(name)
        canonical_uuid = f"Compendium.pf1-next.class-abilities.{item_id}"

        # Curated overrides win cleanly by exact _id
        if item_id in curated_map:
            cur = curated_map[item_id]
            cur_rules = cur.get("rules", [])
            cur_ab_type = cur.get("abilityType", ab_type)
            if cur_ab_type not in ("ex", "su", "sp", None):
                cur_ab_type = ab_type
            cur_classes = cur.get("classes") or classes
            cur_uuid = rewrite_legacy_uuid(cur.get("uuid") or canonical_uuid)
            entries.append({
                "id": item_id,
                "name": cur.get("name") or name,
                "tag": cur.get("tag") or slug,
                "abilityType": cur_ab_type,
                "classes": list(cur_classes),
                "uuid": cur_uuid,
                "source": "curated",
                "wasProseOnly": False,
                "original_book_verified": False,
                "rules": cur_rules,
            })
            curated_applied += 1
            if is_subfolder:
                subfolder_compiled_count += 1
            continue

        # Automated lowering:
        # - Top-level docs: structured changes + conservative prose extractors + activation RollOption
        # - Subfolder docs: STRICT structured YAML lifting ONLY (changes + verified supplement GrantItems + activation RollOption)
        all_class_slugs = [normalize_class_slug(c) for c in classes if c]
        primary_class_slug = all_class_slugs[0] if all_class_slugs else ""
        desc = extract_description_plain(txt)
        ability_unlock_level = extract_leading_unlock_level(desc)
        ability_lvl_pred = make_level_predicate(ability_unlock_level, primary_class_slug)
        first_sentence = SENTENCE_SPLIT_RE.split(desc)[0].strip() if desc else ""
        # Detect opening-sentence alignment-gated protection (e.g. Angelic Protection: "against attacks made or effects created by evil creatures")
        opening_source_preds = detect_clause_source_predicates(first_sentence) if first_sentence and re.search(r"\bagainst\s+attacks?\s+made\b", first_sentence, re.I) else []
        changes = extract_changes(txt)
        actions = extract_actions_meta(txt)
        uses = extract_uses_meta(txt)

        rules: List[Dict[str, Any]] = []
        covered_targets: Set[str] = set()

        # Layer A: structured system.changes
        for ch in changes:
            raw_tgt = ch["target"]
            if raw_tgt.lower() == "bonusfeats":
                continue
            sr_rules = try_lift_stat_replacement_changes(
                ability_id=item_id,
                name=name,
                slug=slug,
                raw_target=raw_tgt,
                raw_formula=ch["formula"],
                citation=citation,
                rule_idx=len(rules),
            )
            if sr_rules:
                sel_check = map_change_target(raw_tgt)
                if sel_check:
                    covered_targets.add(sel_check)
                for sr_rule in sr_rules:
                    if ability_lvl_pred and not rule_has_level_gate(sr_rule):
                        sr_rule["predicate"] = _dedupe_preds([ability_lvl_pred] + list(sr_rule.get("predicate") or []))
                    covered_targets.add(sr_rule["target"])
                    rules.append(sr_rule)
                continue
            sel = map_change_target(raw_tgt)
            if not sel:
                continue
            val = normalize_change_formula(ch["formula"], primary_class_slug, all_class_slugs)
            if val is None:
                continue
            bt = normalize_bonus_type(ch["type"], val, raw_tgt)
            if bt not in PF1_BONUS_TYPES:
                bt = "untyped"
            if sel in covered_targets and bt == "untyped":
                continue
            covered_targets.add(sel)
            fm_rule: Dict[str, Any] = {
                "key": "FlatModifier",
                "id": f"{item_id}-ch-{len(rules)}",
                "label": f"{name} ({sel})",
                "sourceTag": f"class-feature:{slug}:{sel}",
                "selector": sel,
                "value": val,
                "bonusType": bt,
                "citation": citation,
            }
            fm_rule.update(infer_ability_source_metadata(val, bt))
            ch_preds: List[Any] = []
            if ability_lvl_pred and not rule_has_level_gate(fm_rule):
                ch_preds.append(ability_lvl_pred)
            if opening_source_preds and sel in ("ac", "all-saves", "fort", "ref", "will"):
                ch_preds.extend(opening_source_preds)
            if ch_preds:
                fm_rule["predicate"] = _dedupe_preds(ch_preds)
            rules.append(fm_rule)

        had_structured_changes = len(rules) > 0

        # Build activation RollOption toggle BEFORE prose extraction so active abilities gate prose modifiers!
        toggle_rule = build_activation_roll_option(
            ability_id=item_id,
            name=name,
            slug=slug,
            actions=actions,
            uses=uses,
            citation=citation,
        )
        toggle_option = toggle_rule["option"] if toggle_rule is not None else None
        has_instant_action = any(a.get("duration") == "inst" for a in actions)

        prose_rules: List[Dict[str, Any]] = []
        if is_subfolder:
            # Layer L (subfolders only): strictly lift verified structured `links.supplements` GrantItems
            for lnk in extract_supplement_links(txt):
                tid = lnk["targetId"]
                pk = lnk["pack"]
                if pk == "class-abilities" and tid not in seen_ids:
                    continue
                if pk == "feats" and tid not in valid_feat_ids:
                    continue
                target_label = id_to_name.get(tid, tid) if pk == "class-abilities" else tid
                g_rule: Dict[str, Any] = {
                    "key": "GrantItem",
                    "id": f"{item_id}-lnk-{len(rules)}",
                    "label": f"{name} ({target_label})",
                    "sourceTag": f"class-feature:{slug}:grant:{tid}",
                    "uuid": lnk["uuid"],
                    "minLevel": lnk["minLevel"],
                    "onDeleteActions": {"grantee": "detach", "granter": "cascade"},
                    "citation": citation,
                }
                if pk == "feats":
                    g_rule["trackAsBonusFeat"] = True
                rules.append(g_rule)
        else:
            # Layer B (top-level only): high-precision prose extraction (gated by toggle_option if activatable)
            prose_rules = extract_prose_rules(
                ability_id=item_id,
                name=name,
                slug=slug,
                desc=desc,
                citation=citation,
                feats_by_name=feats_by_name,
                existing_keys_and_targets=covered_targets,
                toggle_option=toggle_option,
                has_instant_action=has_instant_action,
                primary_class_slug=primary_class_slug,
                ability_unlock_level=ability_unlock_level,
            )
            rules.extend(prose_rules)

        # Layer C: insert activation / daily-uses RollOption at front
        has_toggle = any(r.get("key") == "RollOption" and r.get("toggleable") for r in rules)
        if not has_toggle and toggle_rule is not None:
            rules.insert(0, toggle_rule)

        # Drop any rule failing strict schema check (safety net)
        clean_rules: List[Dict[str, Any]] = []
        for r in rules:
            if not validate_rule_element(r):
                clean_rules.append(r)

        if not clean_rules:
            continue

        if not had_structured_changes and prose_rules:
            was_prose_only_count += 1
        if is_subfolder:
            subfolder_compiled_count += 1

        entries.append({
            "id": item_id,
            "name": name,
            "tag": slug,
            "abilityType": ab_type,
            "classes": classes,
            "uuid": canonical_uuid,
            "source": "compiled",
            "wasProseOnly": bool(not had_structured_changes and prose_rules),
            "original_book_verified": False,
            "rules": clean_rules,
        })

    # Verify all curated entries matched real YAML documents
    unmatched_curated = sorted(set(curated_map.keys()) - seen_ids)
    if unmatched_curated:
        raise ValueError(f"Curated class ability IDs not found in {packs_dir}: {unmatched_curated}")

    # Deterministic sort by id
    entries.sort(key=lambda e: e["id"])

    # Compute exact summary stats & validate 100% of emitted Rule Elements
    rule_type_counts: Counter[str] = Counter()
    invalid_rules: List[str] = []
    by_ability_type: Counter[str] = Counter()
    for e in entries:
        at = e["abilityType"] if e["abilityType"] is not None else "null"
        by_ability_type[at] += 1
        count_nested_rule_elements(e["rules"], rule_type_counts, invalid_rules)

    if invalid_rules:
        raise ValueError(f"Invalid rule elements detected ({len(invalid_rules)}): {invalid_rules[:10]}")

    payload: Dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "compiler": "tools/compile_class_abilities.py",
        "original_book_verified": False,
        "totalYamlFiles": len(yaml_files),
        "folderDocsSkipped": folder_docs_skipped,
        "totalScanned": total_scanned,
        "subfolderYamlFiles": subfolder_yaml_files,
        "subfolderFolderDocsSkipped": subfolder_folder_docs_skipped,
        "subfolderScanned": subfolder_scanned,
        "subfolderCount": subfolder_compiled_count,
        "compiledCount": len(entries),
        "curatedApplied": curated_applied,
        "wasProseOnlyCount": was_prose_only_count,
        "totalRuleElements": sum(rule_type_counts.values()),
        "invalidRuleElements": len(invalid_rules),
        "danglingLegacyPf1Uuids": 0,
        "ruleTypeCounts": dict(sorted(rule_type_counts.items())),
        "byAbilityType": dict(sorted(by_ability_type.items())),
        "classAbilities": entries,
    }

    payload = sanitize_ogl_pi_tree(payload)
    serialized = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    if "Compendium.pf1." in serialized:
        raise ValueError("Dangling legacy Compendium.pf1. UUID detected in compiled output!")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(serialized, encoding="utf-8")
    return payload


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compile packs/class-abilities YAML into pf1-next Rule Elements.")
    parser.add_argument("--packs-dir", type=Path, default=DEFAULT_CLASS_ABILITIES_DIR)
    parser.add_argument("--feats-dir", type=Path, default=DEFAULT_FEATS_DIR)
    parser.add_argument("--curated", type=Path, default=DEFAULT_CURATED_PATH)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    args = parser.parse_args(argv)

    result = compile_class_abilities(
        packs_dir=args.packs_dir,
        feats_dir=args.feats_dir,
        curated_path=args.curated,
        out_path=args.out,
    )
    print(
        json.dumps(
            {
                "out": str(args.out),
                "totalYamlFiles": result["totalYamlFiles"],
                "folderDocsSkipped": result["folderDocsSkipped"],
                "totalScanned": result["totalScanned"],
                "subfolderYamlFiles": result["subfolderYamlFiles"],
                "subfolderFolderDocsSkipped": result["subfolderFolderDocsSkipped"],
                "subfolderScanned": result["subfolderScanned"],
                "subfolderCount": result["subfolderCount"],
                "compiledCount": result["compiledCount"],
                "curatedApplied": result["curatedApplied"],
                "wasProseOnlyCount": result["wasProseOnlyCount"],
                "totalRuleElements": result["totalRuleElements"],
                "invalidRuleElements": result["invalidRuleElements"],
                "danglingLegacyPf1Uuids": result["danglingLegacyPf1Uuids"],
                "ruleTypeCounts": result["ruleTypeCounts"],
                "byAbilityType": result["byAbilityType"],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
