# PF1e-Next Character Builder: Role-Aware Bench-Pressing & Defense-Balance Spec

> **Provenance:** `"original_book_verified": false`. Target curves are empirically audited against `3,658` printed Bestiary creatures (`dataset/pf1_ir_v1/shards/artemis_bestiary_structured.jsonl`), Paizo Bestiary Table 1-1, `2,983` Adventure Path statblocks, and `31` verified Level 12 builds (`docs/audit/pf1_benchpressing_empirical_audit.json`).

---

## 1. Design Goal

Use the familiar Pathfinder 1e **Bench-Pressing** color-band mental model (`Red <50%`, `Orange ~50%`, `Green ~70%`, `Blue ~90%+ ceiling`) inside the **`PF1e-Next` Guided Character Builder**, while fixing all seven empirical flaws found in classical Bench-Pressing spreadsheets:

1. **Role-Aware Metric Exemptions:** Never grade a Wizard, Witch, or Illusionist on melee sword `To-Hit` or weapon `EDV`, and never grade a Fighter or Barbarian on `Spell Save DC`.
2. **Real Printed Bestiary Calibration (`n = 3,658`):** Calibrate targets across CR `1–20` from empirical printed Bestiary medians (splitting **Fort / Ref / Will** separately because monster Reflex trails Fortitude by `-3` to `-6` at mid-to-high CRs, and tracking flat **Touch AC** `12 -> 14` separately from scaling Normal AC `14 -> 36`).
3. **Average Monster Attack vs. Brute Peak AC:** Base general AC bands on average CR monster attack `(high_atk + low_atk) / 2` (CR 12: `Orange 27 / Green 31 / Blue 35`), while showing brute-peak hit chance in hover tooltips.
4. **Miss-Chance & Concealment Equivalence:** For `DEFENSE_FLEX` roles (`controller`, `support`, `ranged`), credit active concealment / `Mirror Image` / `Displacement` (`20%` ~ `+3` AC, `50%` ~ `+7` AC) so casters are not falsely nagged to wear heavy armor.
5. **Defense-Imbalance & Over-Investment Guard ("Glass Fortress" Blocker):** Whenever any defensive pillar reaches **Blue** (over-invested / diminishing returns) while another core defense sits in **Red** (or low **Orange** on lethal saves **Will / Fort**), flag the upgrade as **NOT RECOMMENDED** with exact CR-tier failure math and specific WBL/feat reallocation tips.
6. **3-Regime Attrition Overlay:** Pair single-round EDV with Short (`6` rd) / Normal (`16` rd) / Grueling Crawl (`32` rd) endurance warnings so 3-round nova traps (`Fast Bombs`) never display an unqualified Blue badge.

---

## 2. Role Relevance Matrix

| Role | `PRIMARY` (Aim Green+) | `SECONDARY` (Aim Orange+) | `DEFENSE_CORE` (Never Red) | `DEFENSE_FLEX` (Concealment OK) | `EXEMPT` (Never Graded) |
|---|---|---|---|---|---|
| **`frontliner`** | `attack_bonus`, `edv` | `initiative` | `ac`, `fort`, `ref`, `will`, `hp` | `touch_ac` | `spell_dc` |
| **`tank`** | `attack_bonus`, `ac`, `hp` | `edv`, `initiative` | `touch_ac`, `fort`, `ref`, `will` | — | `spell_dc` |
| **`ranged`** | `attack_bonus`, `edv`, `initiative` | — | `fort`, `ref`, `will`, `hp` | `ac`, `touch_ac` | `spell_dc` |
| **`flanker`** | `attack_bonus`, `edv`, `initiative` | — | `ac`, `touch_ac`, `fort`, `ref`, `will`, `hp` | — | `spell_dc` |
| **`gish`** | `attack_bonus`, `edv` | `spell_dc`, `initiative` | `ac`, `fort`, `ref`, `will`, `hp` | `touch_ac` | — |
| **`support`** | `initiative` | `spell_dc` | `fort`, `ref`, `will`, `hp` | `ac`, `touch_ac` | `attack_bonus`, `edv` |
| **`controller`** | `spell_dc`, `initiative` | — | `fort`, `ref`, `will`, `hp` | `ac`, `touch_ac` | `attack_bonus`, `edv` |

*(Builders also detect touch-attack chassis such as Alchemist Bombers, Kineticists, and Ray Casters and grade them against empirical **Monster Touch AC** instead of Full AC.)*

---

## 3. Defense-Imbalance Recommendation Rules (TypeScript Engine Contract)

Implement inside `module/engine/benchpressing-advisor.ts` (pure TypeScript, zero Foundry globals, parity-tested against `pf1e-algebraic-engine/pf1_sys/benchpressing_audit.py`):

1. **Over-Investment Detection:** Any defensive metric in `["ac", "fort", "ref", "will", "touch_ac"]` at **`BLUE`** triggers a diminishing-returns advisory (`"Diminishing returns reached — avoid spending additional feats or WBL here"`).
2. **Abandoned Defense Detection:** Any `DEFENSE_CORE` pillar in **`RED`**, OR `will`/`fort` at low **`ORANGE`** (`<= -4` below Green), triggers a vulnerability alert showing the exact failure rate against CR-L primary DC / attacks.
3. **Imbalance Guard (`NOT RECOMMENDED` Recommendation Downgrade):**
   - When **both** an over-invested defense (`BLUE`) and an abandoned defense (`RED` or lethal low `ORANGE`) exist simultaneously:
     - Any feat, trait, or magic item in the Level-Up / Gear Advisor that pushes the **`BLUE`** defense even higher is automatically downgraded to **`NOT RECOMMENDED (Defense Imbalance)`** with a plain-English reason (for example: *"AC 38 is already Blue, while Will +6 fails 70% of CR 12 abilities (DC 21). Shift WBL from Ring/Amulet +3 into Cloak of Resistance +5 or Iron Will."*).
     - Any option that patches the abandoned defense is automatically promoted to **`RECOMMENDED (Closes Defense Hole)`**.
4. **Progressive Disclosure Only (Zero Combat-Sheet Clutter):** Never display red/orange/blue Bench-Pressing grades, arbitrary counts, or warning banners on the normal play sheet. Surface Bench-Pressing grades and Defense-Imbalance advice **only** inside the Level-Up Wizard, Character Builder, or an explicit opt-in Inspector drawer when the user asks to inspect their build. Expandable breakdown rows show exact CR-L medians, failure percentages, and shadowed bonuses only when clicked.
