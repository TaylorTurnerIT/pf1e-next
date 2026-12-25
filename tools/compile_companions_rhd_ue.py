#!/usr/bin/env python3
"""
Deterministic Structured Companion Features, Racial HD & Ultimate Equipment
RollTables Compiler (`tools/compile_companions_rhd_ue.py`).

Scans:
  - `packs/companion-features/**/*.yaml` (11 files, skipping `!folders!` docs)
  - `packs/racial-hd/**/*.yaml` (13 creature types)
  - `packs/ultimate-equipment/**/*.yaml` (269 RollTables)

Lifts STRICTLY structured YAML fields using the repository's `js-yaml` parser
(via Node.js) — zero speculative prose-regex scraping! Rewrites ALL legacy
`pf1.` compendium references (`Compendium.pf1.<pack>.*`,
`@Compendium[pf1.<pack>.<id>]`, `documentCollection: "pf1.<pack>"`, and bare
local `RollTable.<id>` references) to `pf1-next`.

Provenance: `original_book_verified: false` on root and all generated records.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from compile_pf1_next_packs import (  # noqa: E402
    normalize_bonus_type,
    normalize_legacy_target,
    sanitize_formula,
    validate_rule_element_py,
)
from pf1_next_hygiene import (  # noqa: E402
    normalize_roll_data_refs,
    parse_citation_page,
    rewrite_canonical_uuids,
    sanitize_ogl_pi_tree,
)

DEFAULT_PACKS_DIR = REPO_ROOT / "packs"
DEFAULT_OUT_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "compiled_companions_rhd_ue.json"

TARGET_PACKS = ("companion-features", "racial-hd", "ultimate-equipment")
EXPECTED_RACIAL_HD_COUNT = 13

SLUG_RE = re.compile(r"[^a-z0-9]+")
NUMERIC_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")
COMPENDIUM_PF1_RE = re.compile(r"Compendium\.pf1\.")
AT_COMPENDIUM_PF1_RE = re.compile(r"@Compendium\[pf1\.")
LEGACY_PF1_QUOTE_RE = re.compile(r'"pf1\.')
FULL_COMPENDIUM_UUID_RE = re.compile(r"^Compendium\.([^.]+\.[^.]+)\.[^.]+\.([^.]+)$")
BARE_ROLLTABLE_UUID_RE = re.compile(r"^RollTable\.([A-Za-z0-9]+)$")


def slugify(text: str) -> str:
    return SLUG_RE.sub("_", text.strip().lower()).strip("_")


def rewrite_legacy_refs(value: str) -> str:
    """Rewrite all legacy `pf1.` compendium references and pack renames to `pf1-next.`."""
    return rewrite_canonical_uuids(value)


def parse_number(val: Any) -> Optional[Any]:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        num = float(val)
    elif isinstance(val, str):
        text = val.strip()
        if not NUMERIC_RE.fullmatch(text):
            return None
        num = float(text)
    else:
        return None
    if num == int(num):
        return int(num)
    return round(num, 4)


def clean_str(val: Any) -> Optional[str]:
    if isinstance(val, str) and val.strip():
        return rewrite_legacy_refs(val.strip())
    return None


def sorted_unique_strings(val: Any) -> List[str]:
    if isinstance(val, list):
        return sorted({rewrite_legacy_refs(str(item).strip()) for item in val if isinstance(item, str) and item.strip()})
    if isinstance(val, dict):
        return sorted({rewrite_legacy_refs(str(k).strip()) for k, v in val.items() if v and str(k).strip()})
    return []


def load_pack_yamls_via_js_yaml(packs_dir: Path) -> Dict[str, Dict[str, Any]]:
    """Parse all YAML documents in target packs deterministically using js-yaml."""
    node_script = r"""
import fs from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";

const packsDir = process.argv[1];
const packNames = JSON.parse(process.argv[2]);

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

const result = {};
for (const pack of packNames) {
  const dir = path.join(packsDir, pack);
  const files = walk(dir);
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
    const relDir = path.relative(dir, path.dirname(file)).replace(/\\/g, "/");
    docs.push({ relDir, doc: parsed });
  }
  result[pack] = { docs, folderDocsSkipped };
}
process.stdout.write(JSON.stringify(result));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script, str(packs_dir), json.dumps(list(TARGET_PACKS))],
        cwd=str(REPO_ROOT),
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"js-yaml parse failed (rc={proc.returncode}): {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def extract_sources(system: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = system.get("sources")
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        rec: Dict[str, Any] = {}
        for k in ("id", "pages", "title"):
            v = clean_str(entry.get(k))
            if v is not None:
                rec[k] = v
        if rec:
            out.append(rec)
    out.sort(key=lambda s: (s.get("id", ""), s.get("title", ""), s.get("pages", "")))
    return out


def extract_changes(
    changes_raw: Any,
    item_name: str,
    source_prefix: str,
    citation_book: str,
    citation_pages: Optional[str],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    if not isinstance(changes_raw, dict):
        return [], []

    raw_changes: List[Dict[str, Any]] = []
    rules: List[Dict[str, Any]] = []

    for ch_id in sorted(changes_raw.keys()):
        ch = changes_raw[ch_id]
        if not isinstance(ch, dict):
            continue
        target = str(ch.get("target", "")).strip()
        formula_raw = ch.get("formula")
        formula_str = str(formula_raw).strip() if formula_raw is not None else ""
        ch_type = str(ch.get("type", "untyped")).strip() or "untyped"
        operator = str(ch.get("operator", "add")).strip() or "add"
        raw_changes.append({
            "formula": formula_str,
            "id": str(ch.get("_id", ch_id)).strip(),
            "operator": operator,
            "target": target,
            "type": ch_type,
        })

        if operator == "set":
            # Only lift `set` changes whose base stat is 0 (e.g. Spell Resistance `sr`, senses, speeds)
            # so additive FlatModifier evaluation matches `set` semantics without drifting base abilities like Int.
            if target.lower() not in ("spellresist", "sr", "sensedv", "sensebse", "sensebs", "sensets", "sensesc"):
                continue
        elif operator != "add":
            continue
        selector = normalize_legacy_target(target)
        if not selector or not formula_str:
            continue
        # Rewrite bare `@class.level` on companion/familiar features to canonical `@classes.familiar.level`
        normalized_formula = normalize_roll_data_refs(
            re.sub(r"@class\.level\b", "@classes.familiar.level" if source_prefix.startswith("companion:") else "@details.level.value", formula_str)
        )
        num_val = parse_number(normalized_formula)
        val: Any = num_val if num_val is not None else sanitize_formula(normalized_formula)
        if val is None or val == 0:
            continue
        bonus_type = normalize_bonus_type(ch_type, target)
        if bonus_type == "penalty" and isinstance(val, (int, float)) and val > 0:
            continue
        citation: Dict[str, Any] = {
            "book": citation_book,
            "originalBookVerified": False,
        }
        page_num = parse_citation_page(citation_pages)
        if page_num is not None:
            citation["page"] = page_num
        rules.append({
            "bonusType": bonus_type,
            "citation": citation,
            "id": f"{source_prefix}:{str(ch.get('_id', ch_id)).strip()}",
            "key": "FlatModifier",
            "label": item_name,
            "selector": selector,
            "sourceTag": source_prefix,
            "value": val,
        })

    return raw_changes, rules


def extract_uses(system: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    uses_raw = system.get("uses")
    if not isinstance(uses_raw, dict):
        return None
    out: Dict[str, Any] = {}
    for k in ("cost", "maxFormula", "per", "value"):
        if k not in uses_raw or uses_raw[k] is None:
            continue
        if k in ("value", "cost"):
            num = parse_number(uses_raw[k])
            out[k] = num if num is not None else clean_str(str(uses_raw[k]))
        else:
            val = clean_str(str(uses_raw[k]))
            if val is not None:
                out[k] = val
    return out or None


def extract_companion_record(entry: Dict[str, Any]) -> Dict[str, Any]:
    rel_dir = str(entry.get("relDir", "")).strip()
    folder = rel_dir if rel_dir and rel_dir != "." else "root"
    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    sources = extract_sources(system)
    book = sources[0].get("id") if sources else "PZO1110"
    pages = sources[0].get("pages") if sources else None

    source_prefix = f"companion:{slugify(name)}"
    raw_changes, rules = extract_changes(
        system.get("changes"),
        item_name=name,
        source_prefix=source_prefix,
        citation_book=f"Core Rulebook ({book})",
        citation_pages=pages,
    )

    return {
        "abilityType": clean_str(system.get("abilityType")),
        "folder": folder,
        "id": doc_id,
        "name": name,
        "original_book_verified": False,
        "rawChanges": raw_changes,
        "rules": rules,
        "sources": sources,
        "subType": clean_str(system.get("subType")),
        "tag": clean_str(system.get("tag")),
        "type": str(doc.get("type", "")).strip(),
        "uses": extract_uses(system),
        "uuid": rewrite_legacy_refs(f"Compendium.pf1-next.companion-features.Item.{doc_id}"),
    }


def extract_racial_hd_record(entry: Dict[str, Any]) -> Dict[str, Any]:
    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    hd_num = int(parse_number(system.get("hd")) or 8)
    saving_throws_raw = system.get("savingThrows") if isinstance(system.get("savingThrows"), dict) else {}
    saving_throws = {
        save_key: str((saving_throws_raw.get(save_key) or {}).get("value", "low")).strip()
        for save_key in ("fort", "ref", "will")
    }

    sources = extract_sources(system)
    book = sources[0].get("id") if sources else "PZO1112"
    pages = sources[0].get("pages") if sources else None

    tag = clean_str(system.get("tag")) or slugify(name)
    source_prefix = f"racial_hd:{slugify(name)}"
    raw_changes, rules = extract_changes(
        system.get("changes"),
        item_name=f"{name} Racial HD",
        source_prefix=source_prefix,
        citation_book=f"Bestiary ({book})",
        citation_pages=pages,
    )

    return {
        "bab": str(system.get("bab", "med")).strip(),
        "classSkills": sorted_unique_strings(system.get("classSkills")),
        "hd": hd_num,
        "hdDie": f"d{hd_num}",
        "id": doc_id,
        "name": name,
        "original_book_verified": False,
        "rawChanges": raw_changes,
        "rules": rules,
        "savingThrows": saving_throws,
        "skillsPerLevel": int(parse_number(system.get("skillsPerLevel")) or 2),
        "slug": slugify(name),
        "sources": sources,
        "subType": clean_str(system.get("subType")) or "racial",
        "tag": tag,
        "uuid": rewrite_legacy_refs(f"Compendium.pf1-next.racial-hd.Item.{doc_id}"),
        "weaponProficiencies": sorted_unique_strings(system.get("weaponProf")),
    }


def extract_ue_table_record(entry: Dict[str, Any], known_ue_table_ids: Set[str]) -> Dict[str, Any]:
    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    formula = clean_str(doc.get("formula")) or "1d100"
    replacement = bool(doc.get("replacement", True))

    raw_results = doc.get("results") if isinstance(doc.get("results"), list) else []
    results: List[Dict[str, Any]] = []
    for res in raw_results:
        if not isinstance(res, dict):
            continue
        res_id = str(res.get("_id", "")).strip()
        rng_raw = res.get("range")
        if not isinstance(rng_raw, list) or len(rng_raw) != 2:
            raise ValueError(f"Table {name!r} ({doc_id}) result {res_id!r} has invalid range {rng_raw!r}")
        low = int(rng_raw[0])
        high = int(rng_raw[1])
        weight = int(parse_number(res.get("weight")) or max(1, high - low + 1))
        res_type = str(res.get("type", "text")).strip()

        raw_name = res.get("name")
        raw_text = res.get("text")
        raw_desc = res.get("description")
        res_name = rewrite_legacy_refs(raw_name.strip()) if isinstance(raw_name, str) and raw_name.strip() else None
        text_val: Optional[str] = None
        if isinstance(raw_text, str) and raw_text.strip():
            text_val = rewrite_legacy_refs(raw_text.strip())
        elif isinstance(raw_desc, str) and raw_desc.strip():
            text_val = rewrite_legacy_refs(raw_desc.strip())

        doc_collection: Optional[str] = clean_str(res.get("documentCollection"))
        doc_ref_id: Optional[str] = clean_str(res.get("documentId"))
        doc_uuid_raw = res.get("documentUuid")
        doc_uuid: Optional[str] = None
        if isinstance(doc_uuid_raw, str) and doc_uuid_raw.strip():
            rewritten = rewrite_legacy_refs(doc_uuid_raw.strip())
            bare_match = BARE_ROLLTABLE_UUID_RE.fullmatch(rewritten)
            if bare_match and bare_match.group(1) in known_ue_table_ids:
                target_id = bare_match.group(1)
                rewritten = f"Compendium.pf1-next.ultimate-equipment.RollTable.{target_id}"
            doc_uuid = rewritten
            full_match = FULL_COMPENDIUM_UUID_RE.fullmatch(rewritten)
            if full_match:
                if doc_collection is None:
                    doc_collection = full_match.group(1)
                if doc_ref_id is None:
                    doc_ref_id = full_match.group(2)

        results.append({
            "documentCollection": doc_collection,
            "documentId": doc_ref_id,
            "documentUuid": doc_uuid,
            "id": res_id,
            "name": res_name,
            "range": [low, high],
            "text": text_val,
            "type": res_type,
            "weight": weight,
        })

    results.sort(key=lambda r: (r["range"][0], r["range"][1], r["id"]))
    return {
        "formula": formula,
        "id": doc_id,
        "name": name,
        "original_book_verified": False,
        "replacement": replacement,
        "results": results,
        "uuid": f"Compendium.pf1-next.ultimate-equipment.RollTable.{doc_id}",
    }


def lint_catalog(
    catalog: Dict[str, Any],
    companion_folders_skipped: int,
    rhd_folders_skipped: int,
    ue_folders_skipped: int,
) -> Dict[str, Any]:
    errors: List[str] = []

    if catalog.get("original_book_verified") is not False:
        errors.append("Root original_book_verified must be false")

    serialized = json.dumps(catalog, sort_keys=True)
    legacy_uuid_count = (
        len(COMPENDIUM_PF1_RE.findall(serialized))
        + len(AT_COMPENDIUM_PF1_RE.findall(serialized))
        + len(LEGACY_PF1_QUOTE_RE.findall(serialized))
    )
    if legacy_uuid_count > 0:
        errors.append(f"Found {legacy_uuid_count} dangling legacy pf1. reference(s)")

    companions = catalog.get("companionFeatures", [])
    racial_hd = catalog.get("racialHd", [])
    ue_tables = catalog.get("ultimateEquipmentTables", [])

    if len(racial_hd) != EXPECTED_RACIAL_HD_COUNT:
        errors.append(f"Expected {EXPECTED_RACIAL_HD_COUNT} racial HD creature types, got {len(racial_hd)}")

    total_rules = 0
    invalid_rules = 0

    seen_comp_ids = set()
    for idx, rec in enumerate(companions):
        if rec.get("original_book_verified") is not False:
            errors.append(f"companionFeatures[{idx}]: original_book_verified must be false")
        if rec.get("id") in seen_comp_ids:
            errors.append(f"companionFeatures[{idx}]: duplicate id {rec.get('id')!r}")
        seen_comp_ids.add(rec.get("id"))
        if not str(rec.get("uuid", "")).startswith("Compendium.pf1-next.companion-features.Item."):
            errors.append(f"companionFeatures[{idx}]: invalid uuid {rec.get('uuid')!r}")
        for r_idx, rule in enumerate(rec.get("rules", [])):
            total_rules += 1
            r_errs = validate_rule_element_py(rule)
            if r_errs:
                invalid_rules += 1
                errors.append(f"companionFeatures[{idx}].rules[{r_idx}]: {r_errs}")

    seen_rhd_ids = set()
    for idx, rec in enumerate(racial_hd):
        if rec.get("original_book_verified") is not False:
            errors.append(f"racialHd[{idx}]: original_book_verified must be false")
        if rec.get("id") in seen_rhd_ids:
            errors.append(f"racialHd[{idx}]: duplicate id {rec.get('id')!r}")
        seen_rhd_ids.add(rec.get("id"))
        if rec.get("hd") not in (6, 8, 10, 12):
            errors.append(f"racialHd[{idx}]: invalid hd {rec.get('hd')!r}")
        if rec.get("bab") not in ("high", "med", "low"):
            errors.append(f"racialHd[{idx}]: invalid bab {rec.get('bab')!r}")
        if not str(rec.get("uuid", "")).startswith("Compendium.pf1-next.racial-hd.Item."):
            errors.append(f"racialHd[{idx}]: invalid uuid {rec.get('uuid')!r}")
        for r_idx, rule in enumerate(rec.get("rules", [])):
            total_rules += 1
            r_errs = validate_rule_element_py(rule)
            if r_errs:
                invalid_rules += 1
                errors.append(f"racialHd[{idx}].rules[{r_idx}]: {r_errs}")

    seen_ue_ids = set()
    total_ue_results = 0
    doc_results_count = 0
    for idx, tbl in enumerate(ue_tables):
        if tbl.get("original_book_verified") is not False:
            errors.append(f"ultimateEquipmentTables[{idx}]: original_book_verified must be false")
        tid = tbl.get("id")
        if tid in seen_ue_ids:
            errors.append(f"ultimateEquipmentTables[{idx}]: duplicate id {tid!r}")
        seen_ue_ids.add(tid)
        if not str(tbl.get("uuid", "")).startswith("Compendium.pf1-next.ultimate-equipment.RollTable."):
            errors.append(f"ultimateEquipmentTables[{idx}]: invalid uuid {tbl.get('uuid')!r}")
        for r_idx, res in enumerate(tbl.get("results", [])):
            total_ue_results += 1
            if res.get("type") == "document":
                doc_results_count += 1
            rng = res.get("range")
            if not (isinstance(rng, list) and len(rng) == 2 and rng[0] <= rng[1]):
                errors.append(f"ultimateEquipmentTables[{idx}].results[{r_idx}]: invalid range {rng!r}")

    if errors:
        raise ValueError("Companions/RHD/UE catalog lint failed:\n  - " + "\n  - ".join(errors[:30]))

    return {
        "companionFeaturesCount": len(companions),
        "companionFoldersSkipped": companion_folders_skipped,
        "invalidRulesCount": invalid_rules,
        "legacyUuidCount": legacy_uuid_count,
        "racialHdCount": len(racial_hd),
        "racialHdFoldersSkipped": rhd_folders_skipped,
        "totalRulesCount": total_rules,
        "ultimateEquipmentDocumentResultsCount": doc_results_count,
        "ultimateEquipmentFoldersSkipped": ue_folders_skipped,
        "ultimateEquipmentResultsCount": total_ue_results,
        "ultimateEquipmentTablesCount": len(ue_tables),
    }


def compile_catalog(packs_dir: Path) -> Dict[str, Any]:
    loaded = load_pack_yamls_via_js_yaml(packs_dir)
    comp_payload = loaded.get("companion-features", {"docs": [], "folderDocsSkipped": 0})
    rhd_payload = loaded.get("racial-hd", {"docs": [], "folderDocsSkipped": 0})
    ue_payload = loaded.get("ultimate-equipment", {"docs": [], "folderDocsSkipped": 0})

    companions = [extract_companion_record(e) for e in comp_payload["docs"]]
    companions.sort(key=lambda r: (r["folder"], r["name"].lower(), r["id"]))

    racial_hd = [extract_racial_hd_record(e) for e in rhd_payload["docs"]]
    racial_hd.sort(key=lambda r: (r["slug"], r["id"]))

    known_ue_table_ids = {str(e["doc"].get("_id", "")).strip() for e in ue_payload["docs"]}
    ue_tables = [extract_ue_table_record(e, known_ue_table_ids) for e in ue_payload["docs"]]
    ue_tables.sort(key=lambda t: (t["name"].lower(), t["id"]))

    catalog: Dict[str, Any] = {
        "companionFeatures": companions,
        "counts": {},
        "description": (
            "Deterministic structured PF1e-Next Companion Features, Racial HD & Ultimate Equipment "
            "RollTables catalog compiled from core YAML packs (zero speculative prose scraping, "
            "zero legacy pf1. compendium references)."
        ),
        "original_book_verified": False,
        "racialHd": racial_hd,
        "schemaVersion": "1.0.0",
        "ultimateEquipmentTables": ue_tables,
    }
    catalog = sanitize_ogl_pi_tree(catalog)
    catalog["counts"] = lint_catalog(
        catalog,
        int(comp_payload["folderDocsSkipped"]),
        int(rhd_payload["folderDocsSkipped"]),
        int(ue_payload["folderDocsSkipped"]),
    )
    return catalog


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Compile deterministic PF1e-Next Companion Features, Racial HD & UE RollTables catalog."
    )
    parser.add_argument("--packs-dir", type=Path, default=DEFAULT_PACKS_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    args = parser.parse_args(argv)

    catalog = compile_catalog(args.packs_dir)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(catalog, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    args.out.write_text(rendered, encoding="utf-8")

    counts = catalog["counts"]
    print(
        f"Compiled {args.out}: "
        f"companionFeatures={counts['companionFeaturesCount']} (foldersSkipped={counts['companionFoldersSkipped']}), "
        f"racialHd={counts['racialHdCount']}, "
        f"ueTables={counts['ultimateEquipmentTablesCount']} (results={counts['ultimateEquipmentResultsCount']}), "
        f"rules={counts['totalRulesCount']} (invalid={counts['invalidRulesCount']}), "
        f"legacyUuids={counts['legacyUuidCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
