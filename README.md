# PF1e-Next

An independent **Pathfinder 1e** system (`pf1-next`) for Foundry VTT v14, built on top of `pf1-core` (`ApplicationV2` + `TypeDataModel`), the `foundryvtt-pf1-alt-sheet` UX foundation, and a pure-TypeScript algebraic rules engine aligned with a formal Z3/Lean 4 legality oracle.

> **Provenance:** `"original_book_verified": false` across compiled rule datasets and automated proof oracles until verified directly against physical or official Paizo sourcebooks.

## Highlights

- **Strict Paizo 1PP RAW (plus optional Elephant in the Room 2021):** Keeps PF1e stacking, opposite-sides flanking, enhancement DR tiers, real Adamantine Hardness bypass, ER-before-Vulnerability ordering, Polymorph gear melding, and Paizo FAQ rules faithful to RAW, with an optional world setting (`pf1.rulesetVariant`) for EitR 2021.
- **Clean Alt-Sheet UX with Progressive Disclosure:** Uses the cool grey and steel-blue `theme-default` design system from `foundryvtt-pf1-alt-sheet`. Situational modifiers live inside the Contextual Attack Dialog, stance chips stay scoped to owned features, and deep audits (Modifier Popover, Build Inspector, Metamagic Drawer, Character Builder) stay out of sight until requested.
- **Formal Proof Oracle + Lean-Grounded Invariant Suite + Live Foundry v14 Harness:** Every algebraic kernel cross-checks against formally verified builds, negative traps (`tools/foundry-harness/proof-oracle.json`), and 7 Lean-grounded invariant suites (`npm run test:invariants`), and executes inside live Foundry VTT v14 across six isolated parallel validation shards (`178` live checks, zero runtime errors).
- **Independent Distribution & Licensing:** Uses distinct system ID `pf1-next` for side-by-side installation with official `pf1`, plus a built-in legacy `pf1` importer.
  - **Code License:** GNU General Public License v3 ([LICENSE.txt](LICENSE.txt)) with upstream `pf1-core`, `pf1-content`, and `foundryvtt-pf1-alt-sheet` attribution in [CREDITS.md](CREDITS.md).
  - **Game Content License:** Open Game License v1.0a ([OGL.txt](OGL.txt)) with the full Section 15 chain preserved and Paizo Product Identity excluded.

## Feature Overview

See the complete 10-vertical feature matrix in [docs/FEATURES.md](docs/FEATURES.md).

1. **Pure Algebraic Rules Engine (`module/engine/`):** `BonusLedger`, `PredicateEvaluator`, canonical DR/ER/Hardness/Incorporeal/Object solver, Polymorph Engine, Metamagic Resolver, Prerequisite DAG, Shadow Disbelief Engine, and Role-Aware Benchpressing Advisor.
2. **Five-Stage Actor Pipeline & Rule Elements (`module/rules/`):** Deterministic 5-stage `prepareDerivedData` pipeline, 14 typed Rule Elements, compiled overlays (`2,938` feats, `41` archetypes, EitR 2021 overrides), and safe formula evaluator.
3. **Strikes, Ammunition & Tactical Targeting (`module/combat-next/`, `alt-tactical-bridge.mjs`):** Unified Strike Factory, per-shot mixed-quiver ammunition and tracked magazines, Magus Arcane Pool weapon picker, closest-enemy auto-targeting with 3D/v14 `level` reach and 10-ft diagonal support, auto-flanking with tri-state override, and automatic 1-round Charge `(−2 AC)` buffs.
4. **Spells, AoE Regions, Zero-Wire GM Privacy & Chat Cards (`module/ux-next/`, `alt-spell-bridge.mjs`):** Multi-target Spell/SR/Save Matrix cards, Foundry v14 composed-polygon Regions and Grid-Intersection 1-2-1-2 Spread Dijkstra, `{ keepId: true }` pre-publication `originScene` GM capture, client-scoped (`window.localStorage`) GM snapshots with single-tab Web-Lock writer election and unconditional hidden/`SECRET` redaction, non-reentrant `card -> sorted actors` locking, eviction-safe `opId`s, live finite DR recomputation, 0-HP `Absorb`, tracked `± HP` manual adjustment, and `@Check`/`@Damage`/`@Effect`/`@Template` enrichers.
5. **Interactive Windows, Spatial Auras & Clocks (`module/applications/actor/`, `module/ux-next/canvas/`):** PC and NPC Alt Sheets, Contextual Attack Dialog, Modifier Popover, Role-Aware Build Inspector, 5-Step Guided Character Builder (with `[7, 18]` point-buy enforcement and per-pick repeatable feat persistence), Opt-In Metamagic Drawer, token-scoped Canvas Auras + two-pass Antimagic Field, pre-update departing-snapshot Combat/Buff Clocks, Alt Settings, and conflict-safe Note Editor.

## Development & Verification Commands

```bash
# Type-check PF1e-Next TypeScript modules
npm run typecheck:next

# Run the unified headless Vitest suite (unit + Lean-grounded invariants)
npm run test:unit

# Run only the 7 Lean-grounded invariant suites (asserting 0 defect witnesses)
npm run test:invariants

# Build production Foundry dist/ and LevelDB compendiums
npm run build:ci

# Run live Foundry VTT v14 two-client smoke check (GM + Player)
npm run harness:smoke

# Validate all 10 Z3/Lean verified builds and 15 negative traps inside live Foundry v14
npm run harness:oracle

# Run the full 6-shard parallel live Foundry validation suite (ports 30101-30106)
npm run test:foundry
```

## Next Priorities

1. **Anticipatory UX** (drag-time AoO outlines with Withdraw and Acrobatics Tumble, Token HUD Quick Strip, opt-in Turn-Start Automation, RAW Delay vs. AFK Hold Turn, and GM hidden-receipt reconciliation UI)
2. **Interaction Friction Reduction** across multi-step spell, ammo, and builder workflows
3. **End-to-End Archetype Application** on live Foundry actors

## Key Documents

- [docs/FEATURES.md](docs/FEATURES.md) — Full 10-vertical feature catalog and status table.
- [AGENTS.md](AGENTS.md) — Repository engineering rules, licensing guardrails, and verification invariants.
- [docs/VISION_AND_ECOSYSTEM.md](docs/VISION_AND_ECOSYSTEM.md) — Product vision and ecosystem architecture.
- [docs/audit/pf1e_next_architecture.md](docs/audit/pf1e_next_architecture.md) — Six-layer technical architecture and Rule-Element contracts.
