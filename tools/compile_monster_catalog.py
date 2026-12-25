#!/usr/bin/env python3
"""
Deterministic Structured Monster Templates & UMR Catalog Compiler
(`tools/compile_monster_catalog.py`).

Scans:
  - `packs/monster-templates/**/*.yaml`
  - `packs/template-abilities/**/*.yaml`
  - `packs/monster-abilities/**/*.yaml`

Skips `!folders!` documents and lifts STRICTLY structured YAML fields using
the repository's `js-yaml` parser (via Node.js) — zero speculative prose-regex
scraping! Embeds curated monster template and UMR/template-ability overlays
from `packs/next-overrides/curated_monster_overlays.json` and enforces strict
self-lint invariants before writing sorted, byte-for-byte deterministic JSON.

Provenance: `original_book_verified: false` on all generated records.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from pf1_next_hygiene import sanitize_ogl_pi_tree  # noqa: E402

DEFAULT_PACKS_DIR = REPO_ROOT / "packs"
DEFAULT_OVERLAYS_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "curated_monster_overlays.json"
DEFAULT_OUT_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "compiled_monster_catalog.json"

TARGET_PACKS = ("monster-templates", "template-abilities", "monster-abilities")

VALID_RULE_KEYS = frozenset({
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
})

KNOWN_RUNTIME_PREDICATE_PREFIXES = (
    "self:",
    "attack:",
    "domain:",
    "target:",
    "weapon:",
    "spell:",
    "action:",
    "item:",
    "source:",
)

SLUG_RE = re.compile(r"[^a-z0-9]+")


def slugify_tag(name: str, doc_id: str) -> str:
    cleaned = SLUG_RE.sub("_", name.lower()).strip("_")
    return cleaned if cleaned else f"entry_{doc_id.lower()}"


def rewrite_legacy_uuid(raw: Optional[str]) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    if raw.startswith("Compendium.pf1."):
        return "Compendium.pf1-next." + raw[len("Compendium.pf1."):]
    return raw


def load_pack_yamls_via_js_yaml(packs_dir: Path) -> Dict[str, List[Dict[str, Any]]]:
    """Parse all non-folder YAML documents in target packs deterministically using js-yaml."""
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
  for (const file of files) {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = yaml.load(raw);
    if (!parsed || typeof parsed !== "object") continue;
    if (String(parsed._key ?? "").startsWith("!folders!")) continue;
    docs.push(parsed);
  }
  result[pack] = docs;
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


def count_collection(value: Any) -> int:
    if isinstance(value, list):
        return len(value)
    if isinstance(value, dict):
        return len(value)
    return 0


def clean_optional_str(value: Any) -> Optional[str]:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def extract_structured_record(doc: Dict[str, Any], pack: str) -> Dict[str, Any]:
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    item_type = str(doc.get("type", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    explicit_tag = clean_optional_str(system.get("tag"))
    tag = explicit_tag if explicit_tag else slugify_tag(name, doc_id)

    sub_type = clean_optional_str(system.get("subType"))
    ability_type = clean_optional_str(system.get("abilityType"))
    cr_offset = clean_optional_str(system.get("crOffset"))

    creature_types_raw = system.get("creatureTypes")
    creature_types = (
        sorted({str(ct).strip() for ct in creature_types_raw if isinstance(ct, str) and ct.strip()})
        if isinstance(creature_types_raw, list)
        else []
    )

    uuid = rewrite_legacy_uuid(f"Compendium.pf1-next.{pack}.Item.{doc_id}")

    return {
        "id": doc_id,
        "name": name,
        "tag": tag,
        "pack": pack,
        "uuid": uuid,
        "itemType": item_type,
        "subType": sub_type,
        "abilityType": ability_type,
        "crOffset": cr_offset,
        "simple": bool(system.get("simple", False)),
        "acquired": bool(system.get("acquired", False)),
        "inherited": bool(system.get("inherited", False)),
        "summons": bool(system.get("summons", False)),
        "creatureTypes": creature_types,
        "structuredChangesCount": count_collection(system.get("changes")),
        "hasActions": count_collection(system.get("actions")) > 0,
        "hasDr": count_collection(system.get("dr")) > 0,
        "hasEres": count_collection(system.get("eres")) > 0,
        "original_book_verified": False,
    }


def validate_balanced_parens(expr: str) -> bool:
    depth = 0
    for ch in expr:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < 0:
                return False
    return depth == 0


def collect_predicate_strings(stmt: Any, out: List[str]) -> None:
    if isinstance(stmt, str):
        out.append(stmt)
        return
    if isinstance(stmt, dict):
        for op, payload in stmt.items():
            if op in ("and", "or", "nor") and isinstance(payload, list):
                for child in payload:
                    collect_predicate_strings(child, out)
            elif op == "not":
                collect_predicate_strings(payload, out)


def validate_rule_dict(
    rule: Any,
    path: str,
    produced_options: Set[str],
    errors: List[str],
) -> None:
    if not isinstance(rule, dict):
        errors.append(f"{path}: rule must be an object")
        return
    key = rule.get("key")
    if key not in VALID_RULE_KEYS:
        errors.append(f"{path}: invalid rule key {key!r}")
    cit = rule.get("citation")
    if isinstance(cit, dict) and cit.get("originalBookVerified") is not False:
        errors.append(f"{path}: citation.originalBookVerified must be false")
    if key == "FlatModifier":
        if rule.get("bonusType") == "penalty" and isinstance(rule.get("value"), (int, float)) and rule["value"] > 0:
            errors.append(f"{path}: penalty FlatModifier cannot have positive value")
        if isinstance(rule.get("value"), str) and not validate_balanced_parens(rule["value"]):
            errors.append(f"{path}: unbalanced parentheses in formula {rule['value']!r}")
    if key == "ResistanceDR" and isinstance(rule.get("value"), str) and not validate_balanced_parens(rule["value"]):
        errors.append(f"{path}: unbalanced parentheses in formula {rule['value']!r}")

    pred = rule.get("predicate")
    if isinstance(pred, list):
        pred_strings: List[str] = []
        for stmt in pred:
            collect_predicate_strings(stmt, pred_strings)
        for p in pred_strings:
            if p not in produced_options and not p.startswith(KNOWN_RUNTIME_PREDICATE_PREFIXES):
                errors.append(f"{path}: dead predicate {p!r} has no RollOption producer in overlay")


def lint_catalog(catalog: Dict[str, Any]) -> Dict[str, Any]:
    """Run strict self-lint invariants on the compiled monster catalog."""
    errors: List[str] = []

    if catalog.get("original_book_verified") is not False:
        errors.append("Root original_book_verified must be false")

    serialized = json.dumps(catalog, sort_keys=True)
    legacy_uuid_count = serialized.count("Compendium.pf1.")
    if legacy_uuid_count > 0:
        errors.append(f"Found {legacy_uuid_count} dangling legacy Compendium.pf1. UUID reference(s)")

    pack_ids: Dict[str, Set[str]] = {
        "monster-templates": set(),
        "template-abilities": set(),
        "monster-abilities": set(),
    }

    for section, expected_pack in (
        ("monsterTemplates", "monster-templates"),
        ("templateAbilities", "template-abilities"),
        ("monsterAbilities", "monster-abilities"),
    ):
        records = catalog.get(section, [])
        if not isinstance(records, list):
            errors.append(f"Section {section} must be a list")
            continue
        for idx, rec in enumerate(records):
            if rec.get("original_book_verified") is not False:
                errors.append(f"{section}[{idx}]: original_book_verified must be false")
            doc_id = rec.get("id")
            name = rec.get("name")
            if not doc_id or not name:
                errors.append(f"{section}[{idx}]: missing id or name")
                continue
            uuid = rec.get("uuid")
            if not isinstance(uuid, str) or not uuid.startswith(f"Compendium.pf1-next.{expected_pack}.Item."):
                errors.append(f"{section}[{idx}]: invalid uuid {uuid!r}")
            if doc_id in pack_ids[expected_pack]:
                errors.append(f"{section}[{idx}]: duplicate id {doc_id!r}")
            pack_ids[expected_pack].add(doc_id)

    overlays = catalog.get("curatedOverlays", {})
    if overlays.get("original_book_verified") is not False:
        errors.append("curatedOverlays.original_book_verified must be false")

    invalid_curated_ids = 0
    overlay_rule_count = 0

    for group, allowed_packs in (
        ("templates", ("monster-templates",)),
        ("abilities", ("monster-abilities", "template-abilities")),
    ):
        entries = overlays.get(group, {})
        if not isinstance(entries, dict):
            errors.append(f"curatedOverlays.{group} must be an object")
            continue
        for entry_id, entry in entries.items():
            if not isinstance(entry, dict):
                errors.append(f"curatedOverlays.{group}.{entry_id}: entry must be an object")
                continue
            if entry.get("original_book_verified") is not False:
                errors.append(f"curatedOverlays.{group}.{entry_id}: original_book_verified must be false")
            if entry.get("id") != entry_id:
                errors.append(f"curatedOverlays.{group}.{entry_id}: mismatched entry.id {entry.get('id')!r}")
            pack = entry.get("pack")
            if pack not in allowed_packs or entry_id not in pack_ids.get(str(pack), set()):
                invalid_curated_ids += 1
                errors.append(f"curatedOverlays.{group}.{entry_id}: _id not found in pack {pack!r}")
            expected_uuid = f"Compendium.pf1-next.{pack}.Item.{entry_id}"
            if entry.get("uuid") != expected_uuid:
                errors.append(f"curatedOverlays.{group}.{entry_id}: uuid {entry.get('uuid')!r} != {expected_uuid!r}")

            rules = entry.get("rules", [])
            if not isinstance(rules, list):
                errors.append(f"curatedOverlays.{group}.{entry_id}: rules must be a list")
                continue
            produced_options = {
                str(r["option"])
                for r in rules
                if isinstance(r, dict) and r.get("key") == "RollOption" and isinstance(r.get("option"), str)
            }
            for r_idx, rule in enumerate(rules):
                overlay_rule_count += 1
                validate_rule_dict(
                    rule,
                    f"curatedOverlays.{group}.{entry_id}.rules[{r_idx}]",
                    produced_options,
                    errors,
                )

    if errors:
        raise ValueError("Monster catalog lint failed:\n  - " + "\n  - ".join(errors[:30]))

    return {
        "monsterTemplates": len(catalog["monsterTemplates"]),
        "templateAbilities": len(catalog["templateAbilities"]),
        "monsterAbilities": len(catalog["monsterAbilities"]),
        "curatedTemplates": len(overlays.get("templates", {})),
        "curatedAbilities": len(overlays.get("abilities", {})),
        "curatedOverlayRules": overlay_rule_count,
        "invalidCuratedIds": invalid_curated_ids,
        "legacyUuidCount": legacy_uuid_count,
    }


def compile_catalog(packs_dir: Path, overlays_path: Path) -> Dict[str, Any]:
    raw_packs = load_pack_yamls_via_js_yaml(packs_dir)
    overlays = json.loads(overlays_path.read_text(encoding="utf-8"))

    monster_templates: List[Dict[str, Any]] = []
    template_abilities: List[Dict[str, Any]] = []
    monster_abilities: List[Dict[str, Any]] = []

    for pack in TARGET_PACKS:
        docs = raw_packs.get(pack, [])
        for doc in docs:
            rec = extract_structured_record(doc, pack)
            if pack == "monster-templates":
                monster_templates.append(rec)
            elif pack == "template-abilities":
                template_abilities.append(rec)
            else:
                monster_abilities.append(rec)

    sort_key = lambda r: (r["pack"], r["id"], r["name"])
    monster_templates.sort(key=sort_key)
    template_abilities.sort(key=sort_key)
    monster_abilities.sort(key=sort_key)

    catalog: Dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "description": "Deterministic structured PF1e-Next monster templates, template abilities, and UMR catalog compiled from core YAML packs and curated overlays (zero speculative prose scraping).",
        "original_book_verified": False,
        "counts": {},
        "monsterTemplates": monster_templates,
        "templateAbilities": template_abilities,
        "monsterAbilities": monster_abilities,
        "curatedOverlays": {
            "schemaVersion": overlays.get("schemaVersion", "1.0.0"),
            "original_book_verified": False,
            "templates": overlays.get("templates", {}),
            "abilities": overlays.get("abilities", {}),
        },
    }

    catalog = sanitize_ogl_pi_tree(catalog)
    catalog["counts"] = lint_catalog(catalog)
    return catalog


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compile deterministic PF1e-Next monster catalog.")
    parser.add_argument("--packs-dir", type=Path, default=DEFAULT_PACKS_DIR)
    parser.add_argument("--overlays", type=Path, default=DEFAULT_OVERLAYS_PATH)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    args = parser.parse_args(argv)

    catalog = compile_catalog(args.packs_dir, args.overlays)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(catalog, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    args.out.write_text(rendered, encoding="utf-8")

    counts = catalog["counts"]
    print(
        f"Compiled {args.out}: "
        f"monsterTemplates={counts['monsterTemplates']}, "
        f"templateAbilities={counts['templateAbilities']}, "
        f"monsterAbilities={counts['monsterAbilities']}, "
        f"curatedTemplates={counts['curatedTemplates']}, "
        f"curatedAbilities={counts['curatedAbilities']}, "
        f"overlayRules={counts['curatedOverlayRules']}, "
        f"invalidCuratedIds={counts['invalidCuratedIds']}, "
        f"legacyUuids={counts['legacyUuidCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
