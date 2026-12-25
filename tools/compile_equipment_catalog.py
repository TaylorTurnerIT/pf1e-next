#!/usr/bin/env python3
"""
Deterministic Structured Equipment Catalog Compiler (`tools/compile_equipment_catalog.py`).

Scans:
  - `packs/weapons-and-ammo/**/*.yaml`
  - `packs/armors-and-shields/**/*.yaml`
  - `packs/items/**/*.yaml`

Skips `!folders!` documents and lifts STRICTLY structured YAML fields using
the repository's `js-yaml` parser (via Node.js) — zero speculative prose-regex
scraping! Merges curated PF1e-Next special-material and enchantment overlays
from `packs/next-overrides/curated_equipment_overlays.json` and runs strict
self-lint invariants before writing sorted deterministic JSON.

Provenance: `original_book_verified: false` on all generated records.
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

from pf1_next_hygiene import sanitize_ogl_pi_tree  # noqa: E402

DEFAULT_PACKS_DIR = REPO_ROOT / "packs"
DEFAULT_OVERLAYS_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "curated_equipment_overlays.json"
DEFAULT_OUT_PATH = DEFAULT_PACKS_DIR / "next-overrides" / "compiled_equipment_catalog.json"

TARGET_PACKS = ("weapons-and-ammo", "armors-and-shields", "items")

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

SLUG_RE = re.compile(r"[^a-z0-9]+")


def slugify_tag(name: str, doc_id: str) -> str:
    cleaned = SLUG_RE.sub("_", name.lower()).strip("_")
    return cleaned if cleaned else f"item_{doc_id.lower()}"


def rewrite_legacy_uuid(raw: Optional[str]) -> Optional[str]:
    if not isinstance(raw, str):
        return None
    if raw.startswith("Compendium.pf1."):
        return "Compendium.pf1-next." + raw[len("Compendium.pf1."):]
    return raw


def load_pack_yamls_via_js_yaml(packs_dir: Path) -> Dict[str, List[Dict[str, Any]]]:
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


def extract_number(val: Any) -> Optional[float]:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        if val == int(val):
            return int(val)
        return round(float(val), 4)
    return None


def extract_price(system: Dict[str, Any]) -> Tuple[Optional[float], Optional[str]]:
    price = system.get("price")
    if isinstance(price, dict):
        return extract_number(price.get("base")), price.get("unit") if isinstance(price.get("unit"), str) else "gp"
    num = extract_number(price)
    if num is not None:
        return num, "gp"
    return None, None


def extract_weight(system: Dict[str, Any]) -> Optional[float]:
    weight = system.get("weight")
    if isinstance(weight, dict):
        return extract_number(weight.get("value"))
    return extract_number(weight)


def extract_hp(system: Dict[str, Any]) -> Optional[float]:
    hp = system.get("hp")
    if isinstance(hp, dict):
        return extract_number(hp.get("base"))
    return extract_number(hp)


def extract_material(system: Dict[str, Any]) -> Dict[str, Any]:
    mat = system.get("material")
    if not isinstance(mat, dict):
        armor = system.get("armor")
        if isinstance(armor, dict) and isinstance(armor.get("material"), dict):
            mat = armor.get("material")
    normal_val: Optional[str] = None
    addon_vals: List[str] = []
    if isinstance(mat, dict):
        base = mat.get("base")
        normal = mat.get("normal")
        if isinstance(normal, dict) and isinstance(normal.get("value"), str) and normal.get("value").strip():
            normal_val = normal["value"].strip()
        elif isinstance(base, dict) and isinstance(base.get("value"), str) and base.get("value").strip():
            normal_val = base["value"].strip()
        addon = mat.get("addon")
        if isinstance(addon, list):
            addon_vals = sorted(str(a).strip() for a in addon if isinstance(a, str) and a.strip())
    return {
        "normal": normal_val,
        "addon": addon_vals,
    }


def extract_weapon_groups(system: Dict[str, Any]) -> List[str]:
    wg = system.get("weaponGroups")
    if isinstance(wg, list):
        return sorted(str(g).strip() for g in wg if isinstance(g, str) and g.strip())
    if isinstance(wg, dict) and isinstance(wg.get("value"), list):
        return sorted(str(g).strip() for g in wg["value"] if isinstance(g, str) and g.strip())
    return []


def extract_weapon_properties(system: Dict[str, Any]) -> List[str]:
    props = system.get("properties")
    if isinstance(props, list):
        return sorted(str(p).strip() for p in props if isinstance(p, str) and p.strip())
    if isinstance(props, dict):
        return sorted(str(k).strip() for k, v in props.items() if v and str(k).strip())
    return []


def extract_primary_attack_fields(system: Dict[str, Any]) -> Dict[str, Any]:
    """Lift structured damage formula, damage types, crit range, and crit multiplier from the primary action."""
    actions = system.get("actions")
    damage_formula: Optional[str] = None
    damage_types: List[str] = []
    crit_range: Optional[int] = None
    crit_multiplier: Optional[int] = None

    if isinstance(actions, dict) and actions:
        ordered = sorted(
            (a for a in actions.values() if isinstance(a, dict)),
            key=lambda a: (a.get("sort", 0) if isinstance(a.get("sort"), (int, float)) else 0, str(a.get("_id", ""))),
        )
        # Prefer first attack action (mwak/rwak/twak/msak/rsak), else first action with damage parts
        chosen: Optional[Dict[str, Any]] = None
        for act in ordered:
            if act.get("actionType") in ("mwak", "rwak", "twak", "msak", "rsak"):
                chosen = act
                break
        if chosen is None:
            for act in ordered:
                dmg = act.get("damage")
                if isinstance(dmg, dict) and isinstance(dmg.get("parts"), list) and dmg["parts"]:
                    chosen = act
                    break
        if chosen is not None:
            dmg = chosen.get("damage")
            if isinstance(dmg, dict) and isinstance(dmg.get("parts"), list) and dmg["parts"]:
                first_part = dmg["parts"][0]
                if isinstance(first_part, dict):
                    formula = first_part.get("formula")
                    if isinstance(formula, str) and formula.strip():
                        damage_formula = formula.strip()
                    types = first_part.get("types")
                    if isinstance(types, list):
                        damage_types = sorted(
                            {str(t).strip() for t in types if isinstance(t, str) and t.strip()}
                        )
            ability = chosen.get("ability")
            if isinstance(ability, dict):
                cr = ability.get("critRange")
                if isinstance(cr, int) and not isinstance(cr, bool) and 2 <= cr <= 20:
                    crit_range = cr
                cm = ability.get("critMult")
                if isinstance(cm, int) and not isinstance(cm, bool) and cm >= 1:
                    crit_multiplier = cm

    return {
        "damageFormula": damage_formula,
        "damageTypes": damage_types,
        "critRange": crit_range,
        "critMultiplier": crit_multiplier,
    }


def extract_armor_fields(system: Dict[str, Any]) -> Dict[str, Any]:
    armor = system.get("armor")
    armor_ac: Optional[float] = None
    armor_acp: Optional[float] = None
    armor_max_dex: Optional[float] = None
    if isinstance(armor, dict):
        armor_ac = extract_number(armor.get("value"))
        armor_acp = extract_number(armor.get("acp"))
        armor_max_dex = extract_number(armor.get("dex"))
    armor_asf = extract_number(system.get("spellFailure"))
    return {
        "armorAc": armor_ac,
        "armorAcp": armor_acp,
        "armorMaxDex": armor_max_dex,
        "armorAsf": armor_asf,
    }


def extract_structured_record(doc: Dict[str, Any], pack: str) -> Dict[str, Any]:
    doc_id = str(doc.get("_id", "")).strip()
    name = str(doc.get("name", "")).strip()
    item_type = str(doc.get("type", "")).strip()
    system = doc.get("system") if isinstance(doc.get("system"), dict) else {}

    explicit_tag = system.get("tag")
    tag = explicit_tag.strip() if isinstance(explicit_tag, str) and explicit_tag.strip() else slugify_tag(name, doc_id)

    sub_type_raw = system.get("subType")
    sub_type = sub_type_raw.strip() if isinstance(sub_type_raw, str) and sub_type_raw.strip() else None

    eq_sub_raw = system.get("equipmentSubtype")
    eq_subtype = eq_sub_raw.strip() if isinstance(eq_sub_raw, str) and eq_sub_raw.strip() else None

    slot_raw = system.get("slot")
    equipment_slot = slot_raw.strip() if isinstance(slot_raw, str) and slot_raw.strip() else None

    price_val, price_unit = extract_price(system)
    attack = extract_primary_attack_fields(system)
    armor = extract_armor_fields(system)

    aura = system.get("aura")
    aura_school: Optional[str] = None
    if isinstance(aura, dict) and isinstance(aura.get("school"), str) and aura["school"].strip():
        aura_school = aura["school"].strip()

    cl_val = extract_number(system.get("cl"))
    enh_val = extract_number(system.get("enh"))

    uuid = rewrite_legacy_uuid(f"Compendium.pf1-next.{pack}.Item.{doc_id}")

    return {
        "id": doc_id,
        "name": name,
        "tag": tag,
        "pack": pack,
        "itemType": item_type,
        "subType": sub_type,
        "equipmentSubtype": eq_subtype,
        "uuid": uuid,
        "price": price_val,
        "priceUnit": price_unit,
        "weight": extract_weight(system),
        "hp": extract_hp(system),
        "hardness": extract_number(system.get("hardness")),
        "masterwork": bool(system.get("masterwork", False)),
        "enh": enh_val,
        "material": extract_material(system),
        "weaponGroups": extract_weapon_groups(system),
        "weaponProperties": extract_weapon_properties(system),
        "damageFormula": attack["damageFormula"],
        "damageTypes": attack["damageTypes"],
        "critRange": attack["critRange"],
        "critMultiplier": attack["critMultiplier"],
        "armorAc": armor["armorAc"],
        "armorAcp": armor["armorAcp"],
        "armorMaxDex": armor["armorMaxDex"],
        "armorAsf": armor["armorAsf"],
        "equipmentSlot": equipment_slot,
        "auraSchool": aura_school,
        "cl": cl_val,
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


def validate_rule_dict(rule: Any, path: str, errors: List[str]) -> None:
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


def lint_catalog(catalog: Dict[str, Any]) -> Dict[str, Any]:
    """Run strict self-lint invariants on the compiled equipment catalog."""
    errors: List[str] = []

    if catalog.get("original_book_verified") is not False:
        errors.append("Root original_book_verified must be false")

    serialized = json.dumps(catalog, sort_keys=True)
    legacy_uuid_count = serialized.count("Compendium.pf1.")
    if legacy_uuid_count > 0:
        errors.append(f"Found {legacy_uuid_count} dangling legacy Compendium.pf1. UUID reference(s)")

    unbalanced_formulas = 0
    for section in ("weapons", "ammo", "armors", "shields", "items"):
        records = catalog.get(section, [])
        if not isinstance(records, list):
            errors.append(f"Section {section} must be a list")
            continue
        for idx, rec in enumerate(records):
            if rec.get("original_book_verified") is not False:
                errors.append(f"{section}[{idx}]: original_book_verified must be false")
            if not rec.get("id") or not rec.get("name"):
                errors.append(f"{section}[{idx}]: missing id or name")
            uuid = rec.get("uuid")
            if not isinstance(uuid, str) or not uuid.startswith("Compendium.pf1-next."):
                errors.append(f"{section}[{idx}]: invalid uuid {uuid!r}")
            formula = rec.get("damageFormula")
            if isinstance(formula, str) and not validate_balanced_parens(formula):
                unbalanced_formulas += 1
                errors.append(f"{section}[{idx}] ({rec.get('name')}): unbalanced damageFormula {formula!r}")

    overlays = catalog.get("curatedOverlays", {})
    overlay_rule_count = 0
    for group in ("specialMaterials", "weaponEnchantments", "armorShieldEnchantments"):
        entries = overlays.get(group, {})
        if not isinstance(entries, dict):
            errors.append(f"curatedOverlays.{group} must be an object")
            continue
        for entry_id, entry in entries.items():
            if entry.get("original_book_verified") is not False:
                errors.append(f"curatedOverlays.{group}.{entry_id}: original_book_verified must be false")
            for r_idx, rule in enumerate(entry.get("rules", [])):
                overlay_rule_count += 1
                validate_rule_dict(rule, f"curatedOverlays.{group}.{entry_id}.rules[{r_idx}]", errors)

    if errors:
        raise ValueError("Equipment catalog lint failed:\n  - " + "\n  - ".join(errors[:25]))

    return {
        "weapons": len(catalog["weapons"]),
        "ammo": len(catalog["ammo"]),
        "armors": len(catalog["armors"]),
        "shields": len(catalog["shields"]),
        "items": len(catalog["items"]),
        "curatedSpecialMaterials": len(overlays.get("specialMaterials", {})),
        "curatedWeaponEnchantments": len(overlays.get("weaponEnchantments", {})),
        "curatedArmorShieldEnchantments": len(overlays.get("armorShieldEnchantments", {})),
        "curatedOverlayRules": overlay_rule_count,
        "legacyUuidCount": legacy_uuid_count,
        "unbalancedFormulas": unbalanced_formulas,
    }


def compile_catalog(packs_dir: Path, overlays_path: Path) -> Dict[str, Any]:
    raw_packs = load_pack_yamls_via_js_yaml(packs_dir)
    overlays = json.loads(overlays_path.read_text(encoding="utf-8"))

    weapons: List[Dict[str, Any]] = []
    ammo: List[Dict[str, Any]] = []
    armors: List[Dict[str, Any]] = []
    shields: List[Dict[str, Any]] = []
    items: List[Dict[str, Any]] = []

    for pack in TARGET_PACKS:
        docs = raw_packs.get(pack, [])
        for doc in docs:
            rec = extract_structured_record(doc, pack)
            if pack == "weapons-and-ammo":
                if rec["itemType"] == "ammo":
                    ammo.append(rec)
                else:
                    weapons.append(rec)
            elif pack == "armors-and-shields":
                if rec["subType"] == "shield":
                    shields.append(rec)
                else:
                    armors.append(rec)
            else:
                items.append(rec)

    sort_key = lambda r: (r["pack"], r["id"], r["name"])
    weapons.sort(key=sort_key)
    ammo.sort(key=sort_key)
    armors.sort(key=sort_key)
    shields.sort(key=sort_key)
    items.sort(key=sort_key)

    catalog: Dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "description": "Deterministic structured PF1e-Next equipment catalog compiled from core YAML packs and curated overlays (zero speculative prose scraping).",
        "original_book_verified": False,
        "counts": {
            "weapons": len(weapons),
            "ammo": len(ammo),
            "armors": len(armors),
            "shields": len(shields),
            "items": len(items),
            "curatedSpecialMaterials": len(overlays.get("specialMaterials", {})),
            "curatedWeaponEnchantments": len(overlays.get("weaponEnchantments", {})),
            "curatedArmorShieldEnchantments": len(overlays.get("armorShieldEnchantments", {})),
        },
        "weapons": weapons,
        "ammo": ammo,
        "armors": armors,
        "shields": shields,
        "items": items,
        "curatedOverlays": {
            "schemaVersion": overlays.get("schemaVersion", "1.0.0"),
            "original_book_verified": False,
            "specialMaterials": overlays.get("specialMaterials", {}),
            "weaponEnchantments": overlays.get("weaponEnchantments", {}),
            "armorShieldEnchantments": overlays.get("armorShieldEnchantments", {}),
        },
    }

    catalog = sanitize_ogl_pi_tree(catalog)
    catalog["counts"] = lint_catalog(catalog)
    return catalog


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compile deterministic PF1e-Next equipment catalog.")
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
        f"weapons={counts['weapons']}, ammo={counts['ammo']}, "
        f"armors={counts['armors']}, shields={counts['shields']}, "
        f"items={counts['items']}, "
        f"curatedMaterials={counts['curatedSpecialMaterials']}, "
        f"curatedWeaponEnchants={counts['curatedWeaponEnchantments']}, "
        f"curatedArmorEnchants={counts['curatedArmorShieldEnchantments']}, "
        f"overlayRules={counts['curatedOverlayRules']}, "
        f"legacyUuids={counts['legacyUuidCount']}, "
        f"unbalancedFormulas={counts['unbalancedFormulas']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
