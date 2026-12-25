#!/usr/bin/env python3
"""
Deterministic Structured Races Catalog Compiler (`tools/compile_races_catalog.py`).

Scans `packs/races/**/*.yaml`, skips `!folders!` documents, and lifts STRICTLY
structured YAML fields using the repository's `js-yaml` parser (via Node.js) —
zero speculative prose-regex scraping!

Provenance: `original_book_verified: false` on root and all generated records.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pf1_next_hygiene import rewrite_canonical_uuids, sanitize_ogl_pi_tree  # noqa: E402

DEFAULT_RACES_DIR = REPO_ROOT / "packs" / "races"
DEFAULT_OUT_PATH = REPO_ROOT / "packs" / "next-overrides" / "compiled_races_catalog.json"

ABILITY_KEYS = ("str", "dex", "con", "int", "wis", "cha")
VALID_SIZES = frozenset({"fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"})
EXPECTED_RACES_COUNT = 80

# Curated PF1e RAW metadata for races whose YAML stores no fixed ability changes
# because the race grants a flexible +2 ability bonus at character creation.
# Zero prose scraping.
FLEXIBLE_ABILITY_BONUS_SLUGS = frozenset({
    "human",
    "half_elf",
    "half_orc",
    "primitive_human",
})

SLUG_RE = re.compile(r"[^a-z0-9]+")


def normalize_race_slug(name: str) -> str:
    return SLUG_RE.sub("_", name.strip().lower()).strip("_")


def rewrite_legacy_uuid(raw: Optional[str]) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    return rewrite_canonical_uuids(raw)


def load_race_yamls_via_js_yaml(races_dir: Path) -> Tuple[List[Dict[str, Any]], int]:
    """Parse all non-folder race YAML documents deterministically using js-yaml."""
    node_script = r"""
import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";

const racesDir = process.argv[1];

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walk(full));
    } else if (ent.isFile() && ent.name.endsWith(".yaml")) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(racesDir);
const docs = [];
let folderDocsSkipped = 0;
for (const file of files) {
  const raw = fs.readFileSync(file, "utf8");
  const parsed = yaml.load(raw);
  if (!parsed || typeof parsed !== "object") continue;
  if (String(parsed._key ?? "").startsWith("!folders!")) {
    folderDocsSkipped += 1;
    continue;
  }
  const relDir = path.relative(racesDir, path.dirname(file)).replace(/\\/g, "/");
  docs.push({ relDir, doc: parsed });
}
process.stdout.write(JSON.stringify({ docs, folderDocsSkipped }));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script, str(races_dir)],
        cwd=str(REPO_ROOT),
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"js-yaml parse failed (rc={proc.returncode}): {proc.stderr.strip()}")
    payload = json.loads(proc.stdout)
    return payload["docs"], int(payload["folderDocsSkipped"])


def parse_numeric_formula(val: Any) -> Optional[float]:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        num = float(val)
    elif isinstance(val, str):
        text = val.strip()
        if not re.fullmatch(r"[+-]?\d+(?:\.\d+)?", text):
            return None
        num = float(text)
    else:
        return None
    if num == int(num):
        return int(num)
    return round(num, 4)


def sorted_unique_strings(val: Any) -> List[str]:
    if not isinstance(val, list):
        return []
    return sorted({str(item).strip() for item in val if isinstance(item, str) and item.strip()})


def extract_ability_modifiers(changes: Dict[str, Any]) -> Dict[str, Any]:
    totals: Dict[str, Any] = {}
    for ch_id in sorted(changes.keys()):
        ch = changes[ch_id]
        if not isinstance(ch, dict):
            continue
        target = str(ch.get("target", "")).strip()
        if target not in ABILITY_KEYS:
            continue
        num = parse_numeric_formula(ch.get("formula"))
        if num is None:
            raise ValueError(f"Non-numeric ability formula for target {target!r}: {ch.get('formula')!r}")
        if ch.get("operator") == "set":
            totals[target] = num
        else:
            prev = totals.get(target, 0)
            combined = prev + num
            totals[target] = int(combined) if combined == int(combined) else round(float(combined), 4)
    return {k: totals[k] for k in sorted(totals.keys())}


def extract_senses(changes: Dict[str, Any], change_flags: List[str]) -> Dict[str, Any]:
    darkvision: Optional[int] = None
    blindsense: Optional[int] = None
    for ch_id in sorted(changes.keys()):
        ch = changes[ch_id]
        if not isinstance(ch, dict):
            continue
        target = str(ch.get("target", "")).strip()
        num = parse_numeric_formula(ch.get("formula"))
        if num is None:
            continue
        if target == "sensedv":
            val = int(num)
            darkvision = val if darkvision is None else max(darkvision, val)
        elif target == "sensebse":
            val = int(num)
            blindsense = val if blindsense is None else max(blindsense, val)
    return {
        "blindsense": blindsense,
        "darkvision": darkvision,
        "lowLightVision": "lowLightVision" in change_flags,
        "seeInDarkness": "seeInDarkness" in change_flags,
    }


def extract_speeds(system: Dict[str, Any]) -> Dict[str, Any]:
    speeds_raw = system.get("speeds")
    if not isinstance(speeds_raw, dict):
        return {}
    out: Dict[str, Any] = {}
    for key in sorted(speeds_raw.keys()):
        num = parse_numeric_formula(speeds_raw[key])
        if num is not None:
            out[str(key).strip()] = num
    return out


def extract_energy_resistances(system: Dict[str, Any]) -> List[Dict[str, Any]]:
    eres = system.get("eres")
    if not isinstance(eres, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in eres:
        if not isinstance(entry, dict):
            continue
        amount = parse_numeric_formula(entry.get("formula"))
        types = sorted_unique_strings(entry.get("types"))
        if amount is not None and types:
            out.append({"amount": amount, "types": types})
    out.sort(key=lambda e: (e["types"], e["amount"]))
    return out


def extract_sources(system: Dict[str, Any]) -> List[Dict[str, Any]]:
    sources = system.get("sources")
    if not isinstance(sources, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in sources:
        if not isinstance(entry, dict):
            continue
        rec: Dict[str, Any] = {}
        for k in ("id", "pages", "title"):
            v = entry.get(k)
            if isinstance(v, str) and v.strip():
                rec[k] = v.strip()
        if rec:
            out.append(rec)
    out.sort(key=lambda s: (s.get("id", ""), s.get("title", ""), s.get("pages", "")))
    return out


def extract_race_record(entry: Dict[str, Any]) -> Dict[str, Any]:
    rel_dir = str(entry.get("relDir", "")).strip()
    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    slug = normalize_race_slug(name)
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    size_raw = str(system.get("size", "")).strip().lower()
    changes_raw = system.get("changes")
    changes = changes_raw if isinstance(changes_raw, dict) else {}
    change_flags = sorted_unique_strings(system.get("changeFlags"))

    ability_mods = extract_ability_modifiers(changes)
    has_flex = slug in FLEXIBLE_ABILITY_BONUS_SLUGS

    uuid = rewrite_legacy_uuid(f"Compendium.pf1-next.races.Item.{doc_id}")

    return {
        "abilityModifiers": ability_mods,
        "changeFlags": change_flags,
        "classSkills": sorted_unique_strings(system.get("classSkills")),
        "conditionImmunities": sorted_unique_strings(system.get("ci")),
        "creatureSubtypes": sorted_unique_strings(system.get("creatureSubtypes")),
        "creatureTypes": sorted_unique_strings(system.get("creatureTypes")),
        "damageImmunities": sorted_unique_strings(system.get("di")),
        "energyResistances": extract_energy_resistances(system),
        "folder": rel_dir if rel_dir and rel_dir != "." else "root",
        "hasFlexibleAbilityBonus": has_flex,
        "id": doc_id,
        "languages": sorted_unique_strings(system.get("languages")),
        "name": name,
        "original_book_verified": False,
        "senses": extract_senses(changes, change_flags),
        "size": size_raw,
        "slug": slug,
        "sources": extract_sources(system),
        "speeds": extract_speeds(system),
        "structuredChangesCount": len(changes),
        "tags": sorted_unique_strings(system.get("tags")),
        "uuid": uuid,
        "weaponProficiencies": sorted_unique_strings(system.get("weaponProf")),
    }


def lint_catalog(catalog: Dict[str, Any], folder_docs_skipped: int) -> Dict[str, Any]:
    errors: List[str] = []

    if catalog.get("original_book_verified") is not False:
        errors.append("Root original_book_verified must be false")

    serialized = json.dumps(catalog, sort_keys=True)
    legacy_uuid_count = serialized.count("Compendium.pf1.")
    if legacy_uuid_count > 0:
        errors.append(f"Found {legacy_uuid_count} dangling legacy Compendium.pf1. UUID reference(s)")

    races = catalog.get("races", [])
    if not isinstance(races, list):
        raise ValueError("races must be a list")

    if len(races) != EXPECTED_RACES_COUNT:
        errors.append(f"Expected {EXPECTED_RACES_COUNT} races, got {len(races)}")

    seen_ids = set()
    seen_slugs = set()
    core_count = 0
    other_count = 0
    flex_count = 0
    total_changes = 0

    for idx, rec in enumerate(races):
        rid = rec.get("id")
        name = rec.get("name")
        slug = rec.get("slug")
        uuid = rec.get("uuid")
        size = rec.get("size")

        if rec.get("original_book_verified") is not False:
            errors.append(f"races[{idx}] ({name}): original_book_verified must be false")
        if not rid or not name or not slug:
            errors.append(f"races[{idx}]: missing id, name, or slug")
        if rid in seen_ids:
            errors.append(f"races[{idx}]: duplicate id {rid!r}")
        seen_ids.add(rid)
        if slug in seen_slugs:
            errors.append(f"races[{idx}]: duplicate slug {slug!r}")
        seen_slugs.add(slug)
        if not isinstance(uuid, str) or not uuid.startswith("Compendium.pf1-next.races.Item."):
            errors.append(f"races[{idx}] ({name}): invalid uuid {uuid!r}")
        if size not in VALID_SIZES:
            errors.append(f"races[{idx}] ({name}): invalid size {size!r}")
        if rec.get("hasFlexibleAbilityBonus") and rec.get("abilityModifiers"):
            errors.append(f"races[{idx}] ({name}): flexible race unexpectedly has fixed abilityModifiers")

        folder = rec.get("folder")
        if folder == "core":
            core_count += 1
        else:
            other_count += 1
        if rec.get("hasFlexibleAbilityBonus"):
            flex_count += 1
        total_changes += int(rec.get("structuredChangesCount", 0))

    if errors:
        raise ValueError("Races catalog lint failed:\n  - " + "\n  - ".join(errors[:25]))

    return {
        "coreRacesCount": core_count,
        "flexibleAbilityBonusCount": flex_count,
        "folderDocsSkipped": folder_docs_skipped,
        "legacyUuidCount": legacy_uuid_count,
        "otherRacesCount": other_count,
        "racesCount": len(races),
        "totalStructuredChanges": total_changes,
    }


def compile_catalog(races_dir: Path) -> Dict[str, Any]:
    entries, folder_docs_skipped = load_race_yamls_via_js_yaml(races_dir)
    races = [extract_race_record(entry) for entry in entries]
    races.sort(key=lambda r: (r["slug"], r["id"], r["name"]))

    catalog: Dict[str, Any] = {
        "counts": {},
        "description": "Deterministic structured PF1e-Next races catalog compiled from packs/races/**/*.yaml (zero speculative prose scraping).",
        "original_book_verified": False,
        "races": races,
        "schemaVersion": "1.0.0",
    }
    catalog = sanitize_ogl_pi_tree(catalog)
    catalog["counts"] = lint_catalog(catalog, folder_docs_skipped)
    return catalog


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compile deterministic PF1e-Next races catalog.")
    parser.add_argument("--races-dir", type=Path, default=DEFAULT_RACES_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    args = parser.parse_args(argv)

    catalog = compile_catalog(args.races_dir)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(catalog, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    args.out.write_text(rendered, encoding="utf-8")

    counts = catalog["counts"]
    print(
        f"Compiled {args.out}: "
        f"races={counts['racesCount']} (core={counts['coreRacesCount']}, other={counts['otherRacesCount']}), "
        f"flexAbility={counts['flexibleAbilityBonusCount']}, "
        f"structuredChanges={counts['totalStructuredChanges']}, "
        f"foldersSkipped={counts['folderDocsSkipped']}, "
        f"legacyUuids={counts['legacyUuidCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
