# PF1e-Next: Product Vision & Unified Ecosystem Roadmap

> **North Star:** Build the definitive Pathfinder 1e digital tabletop experience — combining ***Pathfinder: Wrath of the Righteous* (WotR)** UI/UX clarity, **FoundryVTT PF2e** Rule-Element automation, and **algebraic formal RAW correctness** — published independently under **GPL-3.0** and **OGL v1.0a**.

---

## 1. The Five Connected Pillars

### Pillar A: `pf1-next` Core FoundryVTT System (Primary Goal)
- Independent Foundry VTT v14+ `ApplicationV2` + `TypeDataModel` system (`id: "pf1-next"`), distributed via self-hosted GitHub Releases `system.json` manifests (never listed on the official Foundry directory).
- Side-by-side compatible with upstream `pf1`, with a one-click **World / Actor / Pack Importer** for official `pf1`, `pf1-content`, and `pf1-statblock-library`.
- **Progressive Disclosure & Zero Clutter (PF2e UX Discipline):** Keep complexity out of the player's face unless they explicitly inspect it. Never clutter sheets or chat with pointless tooltips, arbitrary counts, unused toggles, or unsolicited banners. Show only clean final totals and actions relevant to *this* character; put modifier breakdowns, shadowed bonuses, DR math, and Bench-Pressing/Defense-Imbalance advice behind click-to-expand disclosures, collapsed chat chevrons, or the dedicated Level-Up / Inspector drawer.
- Replaces `pf1-core`'s imperative `applyChanges()`, plain-text `contextNotes`, and fragile `scriptCalls` with **14 PF1e Rule Elements**, a **pure-TS algebraic `BonusLedger`**, a **5-stage acyclic preparation pipeline**, **Unified Strikes**, on-demand bonus/shadowed-duplicate inspection, a clean character-scoped stance/action toggle strip, **target-aware combat & spell chat cards** (auto AC/Touch/FF, concealment, `Mirror Image`, crit confirm, full `DR/X and Y` + Hardness + Vulnerability + Evasion + condition application with collapsible math breakdown), and **Tier-C creative magic UX** (token Figment markers, GM Disbelief Tracker, Swift-Concentration timer, `Fleeting Spell` dismiss, `Shadow Gambit` snap, `Conceal Spell` opposed prompt).

### Pillar B: Player Character Builder & Power Level Suite
- **Guided WotR-Style Level-Up & Character Builder:**
  - Step-by-step Race / Class / Archetype / Ability / Skill / Feat / ChoiceSet / Spellbook workflow.
  - Visual **Archetype Comparison Matrix** (red-strikethrough replaced features, green added features, instant conflict blocker).
  - Live **Prerequisite-Filtered Feat Picker** (`Recommended / Available / Unavailable` with red unmet prerequisites) powered by our `2,929`-node feat DAG and optional **EitR 2021** toggle.
  - Zero manual formula editing: choosing `Power Attack`, `Smite Evil`, `Wild Shape`, `Weapon Focus`, `Effortless Trickery`, or `Solid Shadows` automatically wires live rules and toggles.
- **Live Power Level, Role-Aware Bench-Pressing & Defense-Balance Suite (`docs/BENCHPRESSING_BUILDER_SPEC.md`):**
  - Benchmarks any character sheet in real time against our **Empirical 3,658-Bestiary Role-Aware Bench-Pressing** bands (`Red / Orange / Green / Blue`, exempting irrelevant stats like sword To-Hit for Wizards and Spell DC for Fighters, crediting concealment/`Mirror Image` AC equivalence), our **Standard 30** middle-bound yardstick, and full Level `1–20` career curves across Short / Normal / Crawl days.
  - **Defense-Imbalance Guard ("Glass Fortress" Blocker):** Automatically marks further investment in a `BLUE` defense as **`NOT RECOMMENDED`** with exact CR-tier failure math whenever another core defense (especially `Will` or `Fort`) sits in `RED` or low `ORANGE`, recommending concrete WBL/feat reallocations instead.
  - Live **Overlap & Errata Linter:** instantly highlights shadowed bonuses (`Barkskin` vs `Amulet of Natural Armor`, `Greater Magic Fang` vs `AoMF`), post-2016 `Jingasa`, Level 12 quadratic WBL cliffs (`Belt +6`, `Ring +3`), and legality-verified upgrade ideas.

### Pillar C: Party-Aware GM Encounter & Campaign Balance Suite
- Select your active Foundry party (`3–8` PCs) and any planned encounter or multi-room adventuring day.
- Instantly computes:
  - **Win Rate, TPK Risk, Cakewalk Risk, and Resource Attrition** via live combat simulation.
  - **Threat-Vector Weak-Link Audit** (which PC fails Fort/Ref/Will/Touch AC thresholds against those monsters).
  - **Spotlight Share & Gini Disparity** (detecting when a high-op specialist overshadows standard-table teammates).
  - **Minimal Rebalancing Prescriptions** (Advanced / Giant / Young templates, `+1/-1` minion, tactical caster/dispel support, rest cadence) verified by re-simulation.

### Pillar D: Playable PF1e Roguelike (Foundry Module or Standalone Game)
- A replayable 3-Act branching tactical PF1e roguelike built on the exact same `pf1-next` algebraic engine and character-sheet format (prototyped in `pf1e-algebraic-engine/pf1_sys/roguelike/` + `sandbox/roguelike.html` with all `41` verified builds).
- Can ship either as a **Foundry VTT companion module** (draft characters straight from your `pf1-next` compendiums and play on the Foundry canvas!) or as a **standalone playable browser/desktop game** that imports/exports `pf1-next` character sheets seamlessly.

### Pillar E: Encounter-by-Encounter Adventure Path Automation Pipeline (Future North Star)
- **Goal:** Hand an agent an Adventure Path (one encounter or chapter at a time — incremental, human-reviewed, zero giant fragile batch dumps!) and watch each encounter materialize fully automated and ready to run in `pf1-next`:
  1. **Automated Monsters & NPCs:** Parse statblocks into native `pf1-next` Actors with working Rule Elements (DR/ER/Immunities/Vulnerability, Auras, Spellbooks/SLAs with linked Buffs, Conditions, Tactics AI notes, and Combat Cockpit compact sheets).
  2. **Battlemaps (Official or Superior Community Maps):** Load the matching encounter map (choosing higher-resolution/better community remakes when legally owned/available), configure grid alignment, walls, doors, elevation/3D regions, dynamic lighting, and fog-of-war triggers.
  3. **Themed Encounter Audio & Music:** Bind curated ambient soundscapes and combat/boss music playlists matched to the encounter's mood, environment, and boss phase triggers.
  4. **Pre-Flight GM Balance Check:** Automatically run Pillar C (GM Encounter Tuner) on the newly built encounter against the GM's real table party so the GM knows *before session night* whether the fight is a cakewalk, a fair nail-biter, or a TPK trap!
  5. **Strict Copyright Hygiene:** All AP text, official maps, and licensed audio stay strictly local to the user's private Foundry world (imported from user-owned PDFs/assets) and are **never** redistributed in public `pf1-next` packages.

---

## 2. Immediate Execution Order

1. **Phase 0 (`pf1-next` Foundation):** Scaffold clean GPL-3.0 `pf1-next` repo structure from `pf1-core` v11.11 (`id: "pf1-next"`), build the pure-TS `module/engine/` (`BonusLedger`, `PredicateEvaluator`, `ResistanceDRResolver`, `PrerequisiteDAG`, `ShadowDisbeliefResolver`), add `14` Rule-Element `TypeDataModel` schemas, wire the 5-stage acyclic pipeline, build the `pf1` actor/world importer, and pass Vitest against Z3/Lean golden vectors.
2. **Phase 1 (WotR/PF2e Combat Feel — Highest Table ROI):** Unified Strikes, Persistent Glowing Stance & Ability Bar, WotR Hoverable Modifier Breakdowns, Target-Aware Attack/Save/DR/Vulnerability/Evasion/Condition Chat Pipeline, and fixed multi-token `@Check`/`@Apply`/`@Effect`/`@Template` enrichers.
3. **Phase 2 (Automated Compendiums & Full PF1e Mechanics):** Run the Rules-IR Compendium Compiler across `pf1-core` + `pf1-content` (`54.5%+` text-only backlog, `>=75%` Spell-to-Buff links), ship `PolymorphForm`/`Wild Shape`, Spatial Auras, all 35 RAW-complete Conditions, Tier-C Creative Magic UX, and the `EitR 2021` toggle.
4. **Phase 3 (Player Builder, GM Cockpit & Ecosystem Unification):** WotR Guided Level-Up & Archetype Diff Swapper, Live Power Level / Overlap Linter (Pillar B), Party-Aware GM Encounter Tuner (Pillar C), Compact 1-Screen NPC Cockpit, Canvas AoO/Opposite-Sides Flanking/Cover Overlays, Roguelike Module/Bridge (Pillar D), and Encounter-by-Encounter AP Prep Agent Workflow (Pillar E).
