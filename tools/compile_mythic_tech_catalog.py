#!/usr/bin/env python3
"""
Deterministic Structured Mythic Paths & Technology Catalog Compiler
(`tools/compile_mythic_tech_catalog.py`).

Scans:
  - `packs/mythic-paths/**/*.yaml` (6 Mythic Paths)
  - `packs/technology/**/*.yaml` (289 files, skipping `!folders!` docs)

Lifts STRICTLY structured YAML fields using the repository's `js-yaml` parser
(via Node.js) plus verified curated Mythic Path progression metadata — zero
speculative prose-regex scraping! Validates all emitted rule elements through
`validate_rule_element_py()` from `tools/compile_pf1_next_packs.py`.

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

from compile_pf1_next_packs import (  # noqa: E402
    normalize_bonus_type,
    normalize_legacy_target,
    sanitize_formula,
    validate_rule_element_py,
)
from pf1_next_hygiene import (  # noqa: E402
    parse_citation_page,
    rewrite_canonical_uuids,
    sanitize_ogl_pi_tree,
)

DEFAULT_PACKS_DIR = REPO_ROOT / "packs"
DEFAULT_OUT_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "compiled_mythic_tech.json"

TARGET_PACKS = ("mythic-paths", "technology")

EXPECTED_MYTHIC_PATHS_COUNT = 6

# Verified Mythic Adventures (PZO1126) curated metadata for the 6 Mythic Paths.
# Cross-checked against each YAML's `system.hd` field during compilation.
CURATED_MYTHIC_PATHS: Dict[str, Dict[str, Any]] = {
    "mythicArchmage": {"slug": "archmage", "hpPerTier": 3, "pages": "14"},
    "mythicChampion": {"slug": "champion", "hpPerTier": 5, "pages": "20"},
    "mythicGuardian": {"slug": "guardian", "hpPerTier": 5, "pages": "26"},
    "mythicHierophant": {"slug": "hierophant", "hpPerTier": 4, "pages": "32"},
    "mythicMarshal": {"slug": "marshal", "hpPerTier": 4, "pages": "38"},
    "mythicTrickster": {"slug": "trickster", "hpPerTier": 4, "pages": "44"},
}

UNIVERSAL_MYTHIC_PROGRESSION: Dict[str, Any] = {
    "mythicPowerFormula": "3 + 2 * tier",
    "original_book_verified": False,
    "surgeDieByTier": [
        {"die": "1d6", "maxTier": 3, "minTier": 1},
        {"die": "1d8", "maxTier": 6, "minTier": 4},
        {"die": "1d10", "maxTier": 9, "minTier": 7},
        {"die": "1d12", "maxTier": 10, "minTier": 10},
    ],
    "universalUnlocksByTier": [
        {"ability": "Hard to Kill", "tier": 1},
        {"ability": "Surge", "tier": 1},
        {"ability": "Amazing Initiative", "tier": 2},
        {"ability": "Recuperation", "tier": 3},
        {"ability": "Mythic Saves", "tier": 5},
        {"ability": "Force of Will", "tier": 7},
        {"ability": "Unstoppable", "tier": 8},
        {"ability": "Immortal", "tier": 9},
        {"ability": "Legendary Hero", "tier": 10},
    ],
}

SLUG_RE = re.compile(r"[^a-z0-9]+")
COMPENDIUM_PF1_RE = re.compile(r"Compendium\.pf1\.")
AT_COMPENDIUM_PF1_RE = re.compile(r"@Compendium\[pf1\.")
LEGACY_PF1_QUOTE_RE = re.compile(r'"pf1\.')
NUMERIC_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")


def slugify(text: str) -> str:
    return SLUG_RE.sub("_", text.strip().lower()).strip("_")


def rewrite_legacy_refs(value: str) -> str:
    """Rewrite all legacy PF1 compendium references and pack renames to `pf1-next`."""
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
    """Lift structured `system.changes` and compile valid `FlatModifier` rules."""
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

        if operator != "add":
            continue
        selector = normalize_legacy_target(target)
        if not selector or not formula_str:
            continue
        num_val = parse_number(formula_str)
        val: Any = num_val if num_val is not None else sanitize_formula(formula_str)
        if val is None or val == 0:
            continue
        bonus_type = normalize_bonus_type(ch_type, target)
        if bonus_type == "untyped" and isinstance(val, (int, float)) and val < 0:
            bonus_type = "penalty"
        if bonus_type == "penalty" and isinstance(val, (int, float)) and val > 0:
            continue
        citation: Dict[str, Any] = {
            "book": citation_book,
            "originalBookVerified": False,
        }
        page_num = parse_citation_page(citation_pages)
        if page_num is not None:
            citation["page"] = page_num
        rule: Dict[str, Any] = {
            "bonusType": bonus_type,
            "citation": citation,
            "id": f"{source_prefix}:{str(ch.get('_id', ch_id)).strip()}",
            "key": "FlatModifier",
            "label": item_name,
            "selector": selector,
            "sourceTag": source_prefix,
            "value": val,
        }
        rules.append(rule)

    return raw_changes, rules


def extract_mythic_path_record(entry: Dict[str, Any]) -> Dict[str, Any]:
    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}
    tag = str(system.get("tag", "")).strip()

    curated = CURATED_MYTHIC_PATHS.get(tag)
    if curated is None:
        raise ValueError(f"Unrecognized Mythic Path tag {tag!r} for {name!r} ({doc_id})")

    hd = parse_number(system.get("hd"))
    if hd != curated["hpPerTier"]:
        raise ValueError(
            f"Mythic Path {name!r} ({tag}) YAML hd={hd!r} disagrees with curated hpPerTier={curated['hpPerTier']!r}"
        )

    sources = extract_sources(system)
    pages = sources[0].get("pages") if sources else curated["pages"]
    book = sources[0].get("id") if sources else "PZO1126"

    saving_throws_raw = system.get("savingThrows") if isinstance(system.get("savingThrows"), dict) else {}
    saving_throws = {
        save_key: str((saving_throws_raw.get(save_key) or {}).get("value", "low")).strip()
        for save_key in ("fort", "ref", "will")
    }

    source_prefix = f"mythic_path:{curated['slug']}"
    raw_changes, rules = extract_changes(
        system.get("changes"),
        item_name=f"{name} Mythic Path",
        source_prefix=source_prefix,
        citation_book=f"Mythic Adventures ({book})",
        citation_pages=pages,
    )

    hp_citation: Dict[str, Any] = {
        "book": f"Mythic Adventures ({book})",
        "originalBookVerified": False,
    }
    hp_page = parse_citation_page(pages)
    if hp_page is not None:
        hp_citation["page"] = hp_page
    hp_rule: Dict[str, Any] = {
        "bonusType": "untyped",
        "citation": hp_citation,
        "id": f"{source_prefix}:bonus_hp",
        "key": "FlatModifier",
        "label": f"{name} Bonus HP per Tier",
        "selector": "hp-max",
        "sourceTag": f"{source_prefix}:hp",
        "value": f"{curated['hpPerTier']} * @classes.{tag}.level",
    }
    rules.append(hp_rule)

    return {
        "bab": str(system.get("bab", "low")).strip(),
        "bonusHpPerTier": int(curated["hpPerTier"]),
        "hd": int(curated["hpPerTier"]),
        "id": doc_id,
        "name": name,
        "original_book_verified": False,
        "rawChanges": raw_changes,
        "rules": rules,
        "savingThrows": saving_throws,
        "skillsPerLevel": int(parse_number(system.get("skillsPerLevel")) or 0),
        "slug": curated["slug"],
        "sources": sources,
        "subType": clean_str(system.get("subType")) or "mythic",
        "tag": tag,
        "tags": sorted_unique_strings(system.get("tags")),
        "uuid": rewrite_legacy_refs(f"Compendium.pf1-next.mythic-paths.Item.{doc_id}"),
    }


def extract_uses(system: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[int]]:
    uses_raw = system.get("uses")
    if not isinstance(uses_raw, dict):
        return None, None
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
    if not out:
        return None, None
    capacity: Optional[int] = None
    if out.get("per") == "charges" and isinstance(out.get("maxFormula"), str):
        parsed_cap = parse_number(out["maxFormula"])
        if isinstance(parsed_cap, int) and parsed_cap >= 0:
            capacity = parsed_cap
    return out, capacity


def extract_price(system: Dict[str, Any]) -> Dict[str, Any]:
    price_raw = system.get("price")
    if isinstance(price_raw, dict):
        base = parse_number(price_raw.get("base"))
        unit = clean_str(price_raw.get("unit")) or "gp"
        return {"base": base if base is not None else 0, "unit": unit}
    num = parse_number(price_raw)
    return {"base": num if num is not None else 0, "unit": "gp"}


def extract_weight(system: Dict[str, Any]) -> Optional[Any]:
    weight_raw = system.get("weight")
    if isinstance(weight_raw, dict):
        return parse_number(weight_raw.get("value"))
    return parse_number(weight_raw)


def extract_links(system: Dict[str, Any]) -> Dict[str, Any]:
    links_raw = system.get("links")
    if not isinstance(links_raw, dict):
        return {}
    out: Dict[str, Any] = {}
    for link_key in sorted(links_raw.keys()):
        entries = links_raw[link_key]
        if not isinstance(entries, list) or not entries:
            continue
        cleaned_entries: List[Dict[str, Any]] = []
        for item in entries:
            if not isinstance(item, dict):
                continue
            rec: Dict[str, Any] = {}
            for k in sorted(item.keys()):
                v = item[k]
                if isinstance(v, str):
                    rec[k] = rewrite_legacy_refs(v)
                elif isinstance(v, (int, float, bool)):
                    rec[k] = v
            if rec:
                cleaned_entries.append(rec)
        if cleaned_entries:
            out[link_key] = cleaned_entries
    return out


def extract_tech_record(entry: Dict[str, Any]) -> Dict[str, Any]:
    rel_dir = str(entry.get("relDir", "")).strip()
    folder = rel_dir if rel_dir and rel_dir != "." else "root"
    category = folder.split("/", 1)[0] if folder != "root" else "miscellaneous"

    doc = entry["doc"]
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    item_type = str(doc.get("type", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    sources = extract_sources(system)
    book = sources[0].get("id") if sources else "PZO9272"
    pages = sources[0].get("pages") if sources else None

    source_prefix = f"tech:{slugify(name)}"
    raw_changes, rules = extract_changes(
        system.get("changes"),
        item_name=name,
        source_prefix=source_prefix,
        citation_book=f"Technology Guide ({book})",
        citation_pages=pages,
    )

    uses, capacity = extract_uses(system)
    tags = sorted_unique_strings(system.get("tags"))
    # Strictly structured timeworn check (ZERO prose scraping).
    timeworn = bool(system.get("timeworn", False)) or ("timeworn" in {t.lower() for t in tags})

    implant_raw = parse_number(system.get("implant"))
    install_raw = parse_number(system.get("install"))
    flags_raw = system.get("flags")
    flags: List[str] = sorted_unique_strings(flags_raw) if isinstance(flags_raw, (list, dict)) else []

    return {
        "artifact": bool(system.get("artifact", False)),
        "capacity": capacity,
        "category": category,
        "equipmentSubtype": clean_str(system.get("equipmentSubtype")),
        "flags": flags,
        "folder": folder,
        "id": doc_id,
        "implant": int(implant_raw) if isinstance(implant_raw, int) else implant_raw,
        "install": int(install_raw) if isinstance(install_raw, int) else install_raw,
        "links": extract_links(system),
        "name": name,
        "original_book_verified": False,
        "price": extract_price(system),
        "properties": sorted_unique_strings(system.get("properties")),
        "rawChanges": raw_changes,
        "rules": rules,
        "slot": clean_str(system.get("slot")),
        "sources": sources,
        "subType": clean_str(system.get("subType")),
        "tags": tags,
        "technology": bool(system.get("technology", False)),
        "timeworn": timeworn,
        "type": item_type,
        "uses": uses,
        "uuid": rewrite_legacy_refs(f"Compendium.pf1-next.technology.Item.{doc_id}"),
        "weaponSubtype": clean_str(system.get("weaponSubtype")),
        "weight": extract_weight(system),
    }


def lint_catalog(catalog: Dict[str, Any], mythic_folders_skipped: int, tech_folders_skipped: int) -> Dict[str, Any]:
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

    mythic_paths = catalog.get("mythicPaths", [])
    if len(mythic_paths) != EXPECTED_MYTHIC_PATHS_COUNT:
        errors.append(f"Expected {EXPECTED_MYTHIC_PATHS_COUNT} mythic paths, got {len(mythic_paths)}")

    invalid_rules = 0
    total_rules = 0
    seen_mythic_ids = set()
    for idx, rec in enumerate(mythic_paths):
        if rec.get("original_book_verified") is not False:
            errors.append(f"mythicPaths[{idx}]: original_book_verified must be false")
        if rec.get("id") in seen_mythic_ids:
            errors.append(f"mythicPaths[{idx}]: duplicate id {rec.get('id')!r}")
        seen_mythic_ids.add(rec.get("id"))
        if not str(rec.get("uuid", "")).startswith("Compendium.pf1-next.mythic-paths.Item."):
            errors.append(f"mythicPaths[{idx}]: invalid uuid {rec.get('uuid')!r}")
        for r_idx, rule in enumerate(rec.get("rules", [])):
            total_rules += 1
            r_errs = validate_rule_element_py(rule)
            if r_errs:
                invalid_rules += 1
                errors.append(f"mythicPaths[{idx}].rules[{r_idx}]: {r_errs}")

    tech_items = catalog.get("technologyItems", [])
    seen_tech_ids = set()
    category_counts: Dict[str, int] = {}
    type_counts: Dict[str, int] = {}
    cybertech_count = 0
    artifact_count = 0
    with_capacity = 0
    with_changes = 0
    for idx, rec in enumerate(tech_items):
        if rec.get("original_book_verified") is not False:
            errors.append(f"technologyItems[{idx}]: original_book_verified must be false")
        doc_id = rec.get("id")
        if not doc_id or not rec.get("name"):
            errors.append(f"technologyItems[{idx}]: missing id or name")
        if doc_id in seen_tech_ids:
            errors.append(f"technologyItems[{idx}]: duplicate id {doc_id!r}")
        seen_tech_ids.add(doc_id)
        if not str(rec.get("uuid", "")).startswith("Compendium.pf1-next.technology.Item."):
            errors.append(f"technologyItems[{idx}]: invalid uuid {rec.get('uuid')!r}")
        cat = str(rec.get("category", "miscellaneous"))
        category_counts[cat] = category_counts.get(cat, 0) + 1
        t_key = str(rec.get("type", ""))
        type_counts[t_key] = type_counts.get(t_key, 0) + 1
        if rec.get("implant") is not None:
            cybertech_count += 1
        if rec.get("artifact"):
            artifact_count += 1
        if rec.get("capacity") is not None:
            with_capacity += 1
        if rec.get("rawChanges"):
            with_changes += 1
        for r_idx, rule in enumerate(rec.get("rules", [])):
            total_rules += 1
            r_errs = validate_rule_element_py(rule)
            if r_errs:
                invalid_rules += 1
                errors.append(f"technologyItems[{idx}].rules[{r_idx}]: {r_errs}")

    if errors:
        raise ValueError("Mythic/Tech catalog lint failed:\n  - " + "\n  - ".join(errors[:30]))

    return {
        "invalidRulesCount": invalid_rules,
        "legacyUuidCount": legacy_uuid_count,
        "mythicFoldersSkipped": mythic_folders_skipped,
        "mythicPathsCount": len(mythic_paths),
        "techArtifactsCount": artifact_count,
        "techByCategory": {k: category_counts[k] for k in sorted(category_counts.keys())},
        "techByType": {k: type_counts[k] for k in sorted(type_counts.keys())},
        "techCybertechWithImplantCount": cybertech_count,
        "techFoldersSkipped": tech_folders_skipped,
        "techItemsCount": len(tech_items),
        "techItemsWithCapacityCount": with_capacity,
        "techItemsWithChangesCount": with_changes,
        "totalRulesCount": total_rules,
    }


def compile_catalog(packs_dir: Path) -> Dict[str, Any]:
    loaded = load_pack_yamls_via_js_yaml(packs_dir)
    mythic_payload = loaded.get("mythic-paths", {"docs": [], "folderDocsSkipped": 0})
    tech_payload = loaded.get("technology", {"docs": [], "folderDocsSkipped": 0})

    mythic_paths = [extract_mythic_path_record(e) for e in mythic_payload["docs"]]
    mythic_paths.sort(key=lambda r: (r["slug"], r["id"]))

    tech_items = [extract_tech_record(e) for e in tech_payload["docs"]]
    tech_items.sort(key=lambda r: (r["category"], r["folder"], r["name"].lower(), r["id"]))

    catalog: Dict[str, Any] = {
        "counts": {},
        "description": (
            "Deterministic structured PF1e-Next Mythic Paths & Technology catalog compiled "
            "from packs/mythic-paths/**/*.yaml and packs/technology/**/*.yaml "
            "(zero speculative prose scraping)."
        ),
        "mythicPaths": mythic_paths,
        "mythicProgression": UNIVERSAL_MYTHIC_PROGRESSION,
        "original_book_verified": False,
        "schemaVersion": "1.0.0",
        "technologyItems": tech_items,
    }
    catalog = sanitize_ogl_pi_tree(catalog)
    catalog["counts"] = lint_catalog(
        catalog,
        int(mythic_payload["folderDocsSkipped"]),
        int(tech_payload["folderDocsSkipped"]),
    )
    return catalog


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compile deterministic PF1e-Next Mythic Paths & Technology catalog.")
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
        f"mythicPaths={counts['mythicPathsCount']}, "
        f"techItems={counts['techItemsCount']} (foldersSkipped={counts['techFoldersSkipped']}), "
        f"rules={counts['totalRulesCount']} (invalid={counts['invalidRulesCount']}), "
        f"legacyUuids={counts['legacyUuidCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
