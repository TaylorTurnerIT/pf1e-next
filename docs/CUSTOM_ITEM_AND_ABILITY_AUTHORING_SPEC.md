# PF1e-Next Custom Magic Item & Ability Authoring Spec (v2)

> **Provenance:** `"original_book_verified": false`. All RAW cost formulas, enhancement caps, stacking rules, and Rule Element contracts mirror `module/engine/types.ts`, `module/rules/index.ts`, `module/rules/materials-and-enchantments.ts`, `module/rules/formula.ts`, and `formal/PF1e/`.
>
> **Review History:** Revised after 4-agent swarm audit (`raw-engine-reviewer`, `foundry-arch-reviewer`, `ux-contrast-reviewer`, `adversarial-critic`) to add Phase 0 runtime/lifecycle prerequisites, canonical predicate & formula mappings, the Hybrid Special Abilities Combobox/Popover, Activated Power authoring, and strict `tokens.css` / `check-design-idioms.mjs` compliance.

---

## 1. Design Goal & Core UX Invariants

Make creating custom magic items, homebrew feats, class abilities, and buffs as fast and clear as writing a Pathfinder 1e statblock—with **zero `@abilities.cha.mod` formula hunting**.

Every guided control compiles directly to validated `PF1RuleElementSource` entries on `item.system.rules` (`module/models/item/abstract/base-item-model.mjs`), while advanced formulas and raw JSON stay hidden behind explicit disclosures.

### Core UX Invariants

1. **Plain-English First:** Every effect reads as a clear sentence (for example, *"+Charisma mod (+4) Sacred bonus to Armor Class while Dawn Guard is on"*). Internal schema keys (`FlatModifier`, `StatReplacement`, `RollOption`) and property paths (`system.rules[1]`) never appear on default surfaces.
2. **Silence Means Valid (Zero Clutter — `AGENTS.md` §2):**
   - Never display happy-path validation badges (`Valid RAW`, `RAW Legal`), empty legacy disclosures (`Legacy Changes (0)`), tab counters (`Effects (3)`), or warning badges on valid rules (`AND bypass`).
   - Show status badges only when an actual error, budget overflow, compatibility warning, or shadowed bonus occurs.
3. **Structured Value Picking:** Fixed numbers, ability modifiers, level scaling (`1× Level`, `Every N Levels`, or `Level Breakpoint Table`), and Save DCs use structured controls. Custom formulas live behind a quiet secondary link (`Use custom formula`), never a top-level tab.
4. **High-Contrast Visual Hierarchy & WCAG AAA (`css/next/tokens.css`, `tools/check-design-idioms.mjs`):**
   - **Closed 6-step type scale with hard `12px` floor:** `--pf1n-fs-xs` (`12px`) through `--pf1n-fs-xl` (`22px`). Zero sub-`12px` text anywhere.
   - **Zero pill radii & zero resting card shadows:** Radii strictly `--pf1n-radius-xs` (`3px`) to `--pf1n-radius-lg` (`8px`). Toggle switches use crisp `4px` rounded rectangles, never `999px` / `50%` circles.
   - **Zero `opacity < 1` disabled states:** Muted (`ignored: true`) rows and out-of-budget options use `--pf1n-disabled-bg`, `--pf1n-disabled-ink`, and `--pf1n-disabled-border`.
   - **Tier-1 Anchor Header Contrast Parity:** Any badge rendered inside a dark `--pf1n-anchor-bg` header must use `--pf1n-anchor-*` tokens (never light-mode `--pf1n-status-*-surface` over dark charcoal).
   - **Three-Tier Focus Hierarchy:**
     - *Tier 1 (Primary focus only):* Solid `--pf1n-primary` fill reserved for the main action CTA (`+ Add Effect`, `Create & Open Sheet`), active segmented option, and the live evaluated result pill (`+4`).
     - *Tier 2 (Structural anchors & semantic rails):* Heavy `1.5px–2px` borders on headers, active tabs, and the expanded editor card; `4px–5px` semantic left rails (`--pf1n-blue` for Modes, `--pf1n-accent` for Modifiers, `--pf1n-tier-defense-bar` for Defenses, `--pf1n-status-ok` for Forge-generated rules).
     - *Tier 3 (Controls & selection states):* Crisp `>= 4.5:1` borders (`--pf1n-border-control`) on inputs, selects, and chips; enabled switches use `--pf1n-status-ok`; selected chips use tinted surface + `2px` primary border + bold ink.
5. **Unowned & Read-Only Grace:** When editing a world or compendium item (`isolated === true`, no owning actor), show symbolic previews (`+CHA`, `Level Table`, `10 + ½ Lvl + CHA`) instead of fake `+0` numbers and skip actor `BonusLedger` shadowed checks. When `!this.isSafeEditable` (locked compendium or unmigrated `_pending` item), lock all authoring controls cleanly.
6. **Non-Destructive Round-Tripping:** Every draft preserves opaque `PF1RuleElementBase` fields (`id`, `sourceTag`, `priority`, `specificityTier`, `citation`, `deferred`, `rulesetScope`) and `FlatModifier` extras (`critical`, `damageType`). Hand-authored or multi-selector compendium rules that exceed guided presets open cleanly in the Advanced disclosure without data loss.

---

## 2. Phase 0 — Runtime Wiring & Lifecycle Prerequisites (Required Before UI)

Before shipping Phase 1 UI, resolve the six engine/Foundry wiring blockers identified in audit:

1. **Live `system.rules` Projection onto `ActorPF`:**
   - Wire `actor.pf1eNext` Stage-3/Stage-4 derived totals onto `actor.system.*` (or migrate actor sheets and rolls to read `actor.pf1eNext.stage4.derived`) so authored `FlatModifier`, `StatReplacement`, and `ResistanceDR` rules immediately update displayed AC, saves, abilities, attacks, initiative, and skills.
   - Remove synthetic negative penalty cancellation in `buildReconciledActorBonusLedger()` (`module/applications/actor/alt-tactical-bridge.mjs:2112-2235`).
2. **Pipeline Ingestion & Choice/Stance Parity:**
   - **Per-item `{choice:<flag>}` interpolation (`module/rules/pipeline.ts`):** Interpolate `{choice:<flag>}` across all rule string fields (`DamageDice.damageType`, `ResistanceDR.energyTypes`, `predicate` strings) before Stages 2–5, not only in `GrantItem`.
   - **Passive spell/consumable/ammo guard (`module/rules/pipeline-item-metadata.ts:1026-1033`):** Force `enabled = false` for non-`SpellEffectLink` passive rules on `spell`, `consumable`, and `ammo` items so spellbook spells and backpack potions never apply passively.
   - **Wondrous/Race/Implant stances (`alt-tactical-bridge.mjs:2303-2332`):** Include any active owned item carrying a `RollOption` rule in `ownedStanceItems` so custom toggles on Wondrous Items, Races, and Implants appear in the Combat Dock.
   - **Unified rule/choice reads:** Switch `alt-tactical-bridge.mjs:1149, 1218, 1227` to `mergeDeduplicatedItemRules(item)`, pass `storedChoices` in `buildPipelineBundleFromActor()` (`:2470-2512`), and unify choice storage (`item.flags["pf1-next"].choices` for item-scoped choices).
   - **Flag rule reconciliation:** When saving `system.rules` from the Effects tab, clear/migrate superseded `flags["pf1-next"].rules` entries so stale flag rules cannot silently shadow edits.
3. **Exported Formula Validator (`module/rules/formula.ts`):**
   - Export a strict throwing `validateFormulaSyntax(formula: string)` helper (do not rely on `evaluateNumericValue`, which swallows syntax errors and returns `0`).
   - Add `save:` to `ROLL_TIME_PREFIXES` (`formula.ts:20-28`) so save-specific modifiers (`save:against:*`) auto-defer to Stage 5.
4. **Foundry CRUD Lifecycle Hooks (`module/documents/item.mjs`):**
   - Implement `GrantItem` creation on embedded item add + `cascade` / `detach` / `restrict` handling on delete (with cycle guard).
   - Implement `ChoiceSet` acquisition `DialogV2` prompt on embedded item add (never prompt when editing world/compendium items).
5. **Missing Core PF1e Rule Primitives (`module/engine/types.ts` & `module/rules/elements/`):**
   - **Item-local weapon scope:** Support `selector: "item:attack"` / `"item:damage"` (or `scope: "this-item"`) so conditional weapon effects (*Bane*) never bleed onto other equipped weapons.
   - **Additive enhancement delta:** Allow conditional weapon enhancement (`Bane +2` stacking atop base `+1` -> effective `+3` enhancement + `+3` DR bypass, capped at `+5`).
   - **Offensive DR bypass & prohibitions:** Support declarative offensive DR bypass (`all` or traits, for *Smite Evil*) and state/action prohibitions (`blocksSpellcasting`, `blocksConcentration`, `fortificationPercent`, for *Rage* stances & *Fortification* armor).
   - **Stance exclusion groups:** Add `exclusiveGroup?: string` to `RollOptionRule` alongside `mutuallyExclusiveWith`.
   - **Generic weapon damage dice category:** Add `"untyped"` / `"weapon-extra"` to `DamageDiceRule.category` so *Bane* `+2d6` is not misclassified as `precision`.
6. **Forge Catalog Pricing & Metadata (`module/rules/materials-and-enchantments.ts`):**
   - Add mundane base special-material pricing (`mithral` `+1k/+4k/+9k gp` armor & `+500 gp/lb`, `adamantine` `+5k/+10k/+15k gp` armor & `+3k gp` weapon, `coldIron` `2×` base weapon gp, `darkwood`, `dragonhide`) to `SPECIAL_MATERIALS` and `evaluateEnchantmentBudget`.
   - Add `casterLevel` and `auraSchool` metadata to `WEAPON_ENCHANTMENTS` and `ARMOR_SHIELD_ENCHANTMENTS` so CL computes `max(3 * enh, max(ability CLs))` (CRB pp. 462, 468) and Craft Cost computes `mundaneBase + masterwork + materialBase + 0.5 * (enhancementCost + flatAbilities + coldIronEnchantSurcharge)` (CRB p. 549).
   - Support dual-head budgeting for double weapons (or explicitly gate with a clear note until dual-head support lands).

---

## 3. Three Authoring Entry Points

### Flow A — Guided Item Creation (`ItemCreateDialog`)

Upgrades `module/applications/item/item-create.mjs` while preserving caller `options.types` and `creationData` filtering (and fixing the pre-existing `packType` sort bug at line 85):

1. **Choose Category:** `Magic Weapon`, `Magic Armor / Shield`, `Wondrous Item`, `Custom Ability / Feat`, `Custom Buff / Effect`, `Custom Spell`, `Consumable (Potion / Scroll / Wand)`, or `Other Gear` (filtered by `options.types` when launched from an actor sheet `+` button).
2. **Optional Starter Template + Quick Setup Row:**
   - Optional compact setup field matching the category (for example, Wondrous Slot, Base Weapon/Armor chassis picker, or Ability Type `(Ex)/(Su)/(Sp)`) so users do not bounce back to Details immediately.
   - Starter presets (`Ability Score Booster`, `Defense & Save Booster`, `Toggleable Stance`, `Activated Power (X/day)`, `Protective Aura`, `Blank`).
   - Dynamic footer hint matching the destination tab (`Opens to Enchantment & Material` for weapons/armor; `Opens to Effects` for abilities/wondrous items), plus explicit `Cancel` and `Create & Open Sheet` buttons.
   - Post-create routing opens directly to the relevant tab (`forge` or `effects`).

### Flow B — Guided Effects Tab (Item Sheets)

Available on `weapon`, `equipment`, `feat`, `buff`, `race`, `class`, `implant`, `attack`, and misc `loot` (excluded on `container`, `spellcasting`, `skill`; passive modifiers gated on `spell`/`consumable`/`ammo`).

- **Unidentified Item Security:** Registered in `public/templates/items/base-item-sheet.hbs`, marked `identified: true` in `ItemSheetPF.TABS`, and deleted in `PhysicalItemSheetPF._configureRenderParts()` when `showIdentified === false`.
- **Safe `ArrayField` Editing:** Effects-tab inputs omit `name` attributes so `ItemSheetPF`'s `submitOnChange: true` never corrupts `system.rules` mid-typing. Drafts live in sheet instance state (preserving expanded-card state across re-renders) and commit explicitly via `item.update({ "system.rules": nextRules })` after `validateRuleElement()` checks.
- **Preserved Non-Change Editors:** Legacy `changeFlags`, `contextNotes`, `alignmentChange`, `classSkills`, `proficiencies`, `languages`, and `creatureTypes` from `item-changes.hbs` remain cleanly accessible (not deleted when replacing raw `Changes`).
- **Effect List UX:**
  - Compact single-line plain-English cards with semantic left rails, accessible `role="switch"` enable toggle (using `--pf1n-disabled-*` when muted), click-to-expand chevron, live evaluated badge (`+4` when owned; `+CHA` when unowned), and row controls (Duplicate / Delete).
  - Ability Type `(Ex)/(Su)/(Sp)` selector surfaced cleanly in the header/toolbar on custom abilities so Antimagic Field suppression follows RAW.
  - **+ Add Effect** opens the categorized palette (including `Add Player Choice` inside the menu rather than as a confusing top-level button).
  - **From Forge rows:** Displayed as read-only summaries with an `Edit in Forge` jump button so users never desync Forge pricing.
  - **Legacy Changes Disclosure:** Rendered **only when `system.changes.length > 0`** (hidden completely when `0`), offering one-click atomic conversion (`LegacyChangeAdapter` + backup snapshot + `_del` of converted IDs).

### Flow C — Magic Item Forge (Weapons, Armor, and Shields)

Mounted on `WeaponSheetPF` and dynamically on `EquipmentSheetPF` when `["armor", "shield"].includes(item.system.subType)`, marked `identified: true` and hidden on unidentified gear.

- **Single Source of Truth Contract:**
  - Writes directly to native `system.enh` / `system.armor.enh`, `system.masterwork`, `system.material` / `system.armor.material`, and `system.price.base` (mundane base price) without double-charging `PhysicalItemModel.getValue()`.
  - Stores selected Forge ability IDs and manual price-override flag in `flags["pf1-next"].forge` (synced to `system.mods` `MagicQuality` entries where native pricing applies).
  - Preserves unrecognized/custom `pf1.registry.materials` entries without wiping them.
  - Emits `forge:*` `system.rules` only for mechanics not already computed by native models, suppressing duplicate fallback synthesis in `extractArmorEnchantmentsAndMaterial`.
- **Base Chassis + Grouped Special Material Picker:**
  - Optional base weapon/armor chassis picker on newly created items.
  - Material `<select>` grouped into `<optgroup>` sections (`Standard`, `Common Special`, `Exotic & Primitive`), excluding `category: "addon"` (`magic`, `epic`). Displays a clean 1-line mechanical impact bar below the select only when a non-standard material is chosen.
- **Enhancement Bonus Stepper:** Cycles through `Mundane`, `Masterwork`, and `+1` through `+5`. Clearly displays the CRB p. 468 enhancement DR bypass (`+1` magic, `+3` cold iron/silver, `+4` adamantine DR-only, `+5` alignment).
- **Hybrid Special Abilities Picker (Selected Tray + Inline Search Combobox with Anchored Filterable Popover):**
  - *Designed for the real catalog (`30` weapon abilities, `26` armor/shield abilities of which `12` are Flat gp, and `28` total entries in `tierGroup` upgrade ladders).*
  - **Resting state:** Shows only currently active abilities as compact removable rows (name + `+N` / `+X gp` tag + inline choice picker for *Bane* / *Energy Resistance* + `×` remove) and one search input (`Search or add special ability…`). If `enh < 1`, shows an inline notice (`Requires at least +1 enhancement before adding special abilities`).
  - **Anchored non-modal popover (top-layer / fixed positioning so Foundry windows never clip it; keeps the live Budget & Price strip visible above; stays open for multi-add until `Esc` or blur):**
    - Top `.pf1n-segmented` cost filter bar: `All` | `+1` | `+2` | `+3+` | `Flat gp`.
    - When search is empty, groups results by role (`Elemental`, `Alignment`, `Combat & Crit`, `Defense & Saves`, `Stealth & Utility`).
    - Auto-hides incompatible abilities for the current item (`rangedOnly`, `meleeOnly`, `Vorpal` slashing, `Keen` P/S, `Agile` finesseable, `Brawling` light armor, `Bashing` shield) by passing `armorCategory`, `isRanged`, `damageTypes`, and `isFinesseable` into `evaluateEnchantmentBudget`, with a collapsed `"Show incompatible"` footer toggle.
    - **Two-line scannable rows (`>= 12px`, ARIA `combobox`/`listbox`):** Line 1 = Name + cost tag + contextual status (`Upgrades Flaming`, `Conflicts with Holy`, or `--pf1n-disabled-*` `Needs +2 budget`); Line 2 = 1-line plain-English mechanical effect.
    - **One-click `tierGroup` upgrade/swap:** Clicking *Flaming Burst* replaces *Flaming* (or *Moderate Fortification* replaces *Light Fortification*) directly instead of throwing a mutual-exclusion error.
- **Live Budget & Price Strip:**
  - 4 aligned metric tiles: `Effective Bonus (+N / +10)` with progress bar, `Market Price (gp)` with manual override lock toggle, `Craft Cost (gp)` (RAW CRB p. 549), and `CL N` with `Aura` sub-label.
  - Passes silence-when-valid: no green "RAW Legal" banner; shows a red danger callout only when exceeding `+10` or missing `+1`.

---

## 4. Plain-English Effect Cards to `system.rules` Mapping (10 Cards)

| Plain-English Card | Rule Element `key` | Primary Guided Controls & Schema Guarantees |
|---|---|---|
| **Bonus or Penalty** | `FlatModifier` | Searchable grouped Target picker (supports multi-selector + `This weapon only`), canonical Bonus Type dropdown (highlighting `inherent` `+5` cap & `armorEnhancement`/`shieldEnhancement`/`naturalArmorEnhancement`), Structured Amount Picker (auto-negates numeric penalties so validator never rejects positive penalty values), optional Conditions. |
| **Extra Damage Dice** | `DamageDice` | Dice count (finite number, formula, or numeric `BracketedValue`), die size (`d2`–`d12`), damage type (or `[Player's Choice]`), category (`Elemental`, `Energy`, `Precision`, `Bleed`, `Vital Strike`, `Weapon Base`, `Weapon Extra`), *Multiply on crit*, `Size Step` option (for *Impact*), attack scope (`This weapon`, `All weapon attacks`, `Melee`, `Ranged`). |
| **Resistance, DR, or Immunity** | `ResistanceDR` | Kind tabs (`DR`, `Energy Resistance`, `Immunity`, `Vulnerability`, `Hardness`), numeric/formula/numeric-bracket Amount (omitted for `immunity`/`vulnerability`), energy/condition chips (non-empty enforced), DR bypass chips with **`None (DR/—)`**, **`AND`**, and **`OR`** logic selector, optional `Pool Max` (e.g., *Stoneskin*) and `Stacking Mode`. |
| **Swap Ability Score** | `StatReplacement` | Exact target mapping (`ac:dex`, `cmd:dex`, `attack:melee`, `attack:ranged`, `damage:melee`, `damage:ranged`, `init`, `cmb`, `save:fort/ref/will`, `hp:con`, `skill:<key>`), `Use [Ability] instead of [Ability]`, `Always` vs `Only if higher`, `Respects armor max Dex`, `Lost when flat-footed`. |
| **Toggleable Mode / Stance** | `RollOption` | Toggle label, auto-generated `domain` + `option` slug, placement (`Combat Dock`, `Sheet Actions`, `Roll Dialog`, `Hidden`), action cost (`Passive`, `Free`, `Swift`, `Move`, `Standard`), structured Resource Pool picker (`Rage rounds`, `Ki`, `Panache`, or `This item's uses`, per `round`/`use`/`minute`), `Exclusive Group`, optional `Suboptions` (e.g., selectable element/stance mode), optional Prohibitions (`Blocks spellcasting`). |
| **Activated Power / Spell** | `SpellEffectLink` + `system.actions` | Action cost (`Standard`, `Move`, `Swift`, `Free`, `Immediate`), uses (`X/day`, `Charges`, `At-will`), Caster Level, targeting scope, Mode 4 Save DC Helper, duration builder (`1d4 rounds`, `1 min/CL`, `Concentration`), and linked compendium spell or inline effect/condition. |
| **Critical Hit Upgrade** | `CriticalSpec` | Weapon/attack scope, threat expansion (`Keen / Double` or `+N` flat), multiplier delta (`+1×`), confirm bonus, optional on-crit condition with Mode 4 Save DC (always emitted as `FormulaString`). |
| **Aura** | `Aura` | Auto-generated `slug`, radius (`ft`, `> 0`, no brackets), shape (`Emanation` / `Cone`), affects (`Self & Allies`, `Allies`, `Enemies`, `All`), power type (`Ex`, `Su`, `Sp`, `Spell`, `Magic Item`, `Mundane`), optional Save DC (`FormulaString`), nested child Effect Cards (preserving multi-entry `Aura.effects` on round-trip). |
| **On-Hit / Reactive Trigger** | `ActionTrigger` | Event (`On Attack`, `On Hit`, `On Crit`, `On Miss`, `On Save Roll/Fail/Pass`, `When Damaged`, `Turn Start/End`), reactive action cost (`None`, `Free`, `Immediate`, `Swift`), optional weapon filter, outcome builder (`Free Maneuver`, `Apply Condition + Save`, `Extra Damage`, `Modify Save Damage`, `Prompt Reaction`, `Maintain Concentration`). |
| **Grant Feat, Spell, or Item** | `GrantItem` | Drag-and-drop compendium target or picker, optional min/max level, `Bonus feat` flag, and complete `onDeleteActions: { grantee, granter }` pair. |

### Player Choice Prompts (`ChoiceSet`, inside `+ Add Effect`)
- Query picker (`Energy Type`, `Weapon`, `Weapon Group`, `Skill`, `Creature Type`, `Bane Foe Subtypes`, `Spell School`, or custom list), plus `Adjust item name`, `Roll option prefix`, and EitR 2021 `Upgrade Weapon to Weapon Group` (`eitrGroupUpgrade`).
- Exposes `[Player's Choice]` inside Damage Type, Energy Resistance, and `Target is...` conditions (`{choice:<flag>}` interpolated in Stage 1.5 of `pipeline.ts`).

---

## 5. Structured Value Picker & Canonical Condition Compiler

### Structured Value Modes (`ValueSpec`)
1. **Fixed Number:** Integer stepper (`+2`, `-2`, `10`). Auto-negates positive input when `bonusType === "penalty"`.
2. **Ability Modifier:** Ability (`Str`–`Cha`), multiplier (`Full 1×`, `Half 0.5×`, `1.5×`, `2×`), optional `Min` floor / `Max` cap. Auto-sets `abilitySource` and Paizo June 2013 FAQ `abilityDerivation`.
3. **Scales with Level:**
   - Source: `Character Level` (`@attributes.hd.total`), `Named Class Level` (`@classes.<tag>.level`), `This Item's Level` (`@item.level`), `Caster Level` (`@cl`), or `Base Attack Bonus` (`@attributes.bab.total`).
   - Three sub-modes: **Direct (`1×` / `½×` Level)**, **Every N Levels** (`Start [1], +[1] every [4] levels`, distinguishing 0-indexed vs 1-indexed on decompile), or **Editable Level Table** (validated non-overlapping `BracketedValue`).
4. **Save DC Helper:** `10 + [Half Character Level | Half Class Level | Spell/Item Level | Fixed] + [Ability Mod] + [Misc]`. Always compiles to a non-empty `FormulaString` (even for fixed DCs like `"15"`).
5. **Custom Formula (Quiet Secondary Link):** Hidden behind `Use custom formula` link (never a primary tab). Includes clickable semantic variable chips (`Cha Mod`, `Char Level`, `Class Level`, `BAB`, `Caster Level`), live validation via `validateFormulaSyntax()`, automatic `abilitySource` / `abilityDerivation` detection when `@abilities.<key>.mod` is referenced, and live actor preview.

### Canonical Condition Builder (`PredicateStatement`)
Defaults to **Always active** (zero condition UI until user clicks **+ Add Condition**). Multiple conditions combine with **Match ALL (`and`)** or **Match ANY (`or`)**.

| Plain-English Condition | Canonical Engine Predicate Emitted | Auto-Deferred |
|---|---|---|
| **Item Toggle is ON / OFF** | `"self:option:<slug>"` or `{ "not": "self:option:<slug>" }` | No (Stage 1) |
| **Actor State** (`Power Attack`, `Flanking`, `Charging`, `Raging`, `Flat-Footed`) | `"self:mode:power-attack"`, `"attack:flanking"`, `"attack:charge"`, `"self:condition:flat-footed"` | Per prefix |
| **Target is Marked** (`Smite Target`, `Quarry`, `Studied Target`) | `"target:marked:<slug>"` | Yes (`target:`) |
| **Target Alignment / Type** (`Evil`, `Undead`, `Dragon`, `Evil Outsiders`, or `[Player's Choice]`) | `"target:alignment:evil"`, `"target:type:undead"`, `{ "and": ["target:alignment:evil", "target:type:outsider"] }` | Yes (`target:`) |
| **Against...** (`Spells`, `Poison`, `Fear`, `Enchantment`, `Traps`, `Disease`) | `"source:spell"`, `"source:poison"`, `"spell:descriptor:fear"`, `"spell:school:enchantment"`, `"save:against:<desc>"` | Yes (`deferred: true` enforced) |
| **Attack Type** (`Melee`, `Ranged`, `Natural`, `Touch`, `Critical Hit`, `CMB`) | `"attack:melee"`, `"attack:ranged"`, `"attack:critical"`, etc. | Yes (`attack:`) |
| **Wearing Armor** (`No Armor`, `Light or No Armor`, `Medium`, `Heavy`, `Shield`) | `"self:unarmored"`, `{ "or": ["self:unarmored", "self:armor:light"] }`, `"self:armor:medium"`, `"self:armor:heavy"`, `"self:shield:equipped"` | No (Stage 1) |
| **Ruleset Variant** (`Always`, `Paizo 1PP only`, `EitR 2021 only`) | Sets rule `rulesetScope` | N/A |

---

## 6. Architecture, Implementation Phases & Verification

### Module Layout
- **Pure-TypeScript Core (`module/ux-next/item-authoring/`, zero Foundry globals):**
  - `target-catalog.ts` — Canonical selectors from `stacking.ts` (`ac`, `ac-touch`, `ac-ff`, `all-saves`, `fort`, `ref`, `will`, `attack`, `melee-attack`, `ranged-attack`, `damage`, `cl`, `concentration`, `speed:land/fly/all`, `hp-max`, `sr`, skills), bonus types, DR bypasses, and canonical condition presets.
  - `effect-model.ts` — Typed draft models for all 10 Effect Cards, `ValueSpec`, `SaveDCSpec`, `ConditionSpec`, and `ChoicePromptDraft`, preserving opaque metadata.
  - `rule-compiler.ts` — Lossless bidirectional `compileEffectDraftToRule` / `decompileRuleToEffectDraft` + `formatEffectPlainEnglish` (supports owned live preview and unowned symbolic preview).
  - `magic-item-forge.ts` — Pure controller wrapping `materials-and-enchantments.ts` with Special Abilities search/filter/tierGroup-upgrade state, single-source-of-truth diffing, RAW market/craft pricing, CL, and aura calculation.
  - `starter-presets.ts` — Editable presets for Quick Create.
- **Styles & CI Hygiene:**
  - `css/next/item-authoring.css` registered in `css/next/_index.css` under `layer(pf1n.surfaces)` (no nested `@layer`, consuming `tokens.css` + `primitives.css` only).
  - Extend `tools/check-design-idioms.mjs` to scan `public/templates/items/` for inline `style=`, raw `title=`, and dead `data-action`.

### Phased Rollout
- **Phase 0:** Live `system.rules` projection onto `ActorPF`, pipeline `{choice:...}` interpolation, spell/consumable passive guard, Wondrous `RollOption` dock fix, `validateFormulaSyntax`, `ItemPF` CRUD hooks for `GrantItem`/`ChoiceSet`, missing rule primitives (`item-local`, offensive DR bypass, prohibitions, `exclusiveGroup`), and material pricing/CL metadata in `materials-and-enchantments.ts`.
- **Phase 1:** Pure-TypeScript authoring core + Guided **Effects** tab on `ItemSheetPF` (nameless draft editing, unidentified gating, preserved non-change editors, atomic legacy conversion) + `css/next/item-authoring.css`.
- **Phase 2:** **Magic Item Forge** (`Enchantment & Material` tab on `WeaponSheetPF` / `EquipmentSheetPF`) with the Hybrid Special Abilities Combobox/Popover and single-source-of-truth pricing/rules sync.
- **Phase 3:** Upgraded `ItemCreateDialog` with plain-English categories, quick setup row, starter presets, and post-create tab routing.

### Automated Verification (`tests/ux-next/item-authoring.test.ts`)
- Round-trip tests (`draft -> compile -> validateRuleElement -> decompile -> compile`) across all 10 cards, all 5 value modes, opaque metadata preservation, and multi-selector fallback.
- Canonical predicate tests confirming every Condition Builder output matches live `pipeline.ts` / `action-resolver.ts` tags (and auto-defers `save:*`).
- Paizo June 2013 FAQ `abilityDerivation` tests (including Custom Formula `@abilities.cha.mod` auto-detection) and `RE-008` `DR/—`, `AND`, and `OR` bypass tests.
- Forge tests: `+1` prerequisite, `+10` cap, `tierGroup` one-click upgrade swaps, Flat gp + bonus-equivalent combos (*+3 Mithral Breastplate of Light Fortification, Glamered*), Cold Iron `2×` base + `+2,000 gp` surcharge, and zero double-pricing with `PhysicalItemModel.getValue()`.
- Adversarial tabletop parity tests covering all 8 benchmark homebrew items (*Smite Evil*, *Bane Cold Iron Longsword*, *Belt +4 w/ 1/day Haste*, *Mithral Breastplate*, *Iron-Willed Bastion*, *Rage Stance*, *Ring of Twin Elements*, *3/day Save-DC Relic*).
