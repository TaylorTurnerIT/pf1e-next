# PF1e-Next

An independent **Pathfinder 1e** system (`pf1-next`) for Foundry VTT v14, built on top of `pf1-core` (`ApplicationV2` + `TypeDataModel`), the `foundryvtt-pf1-alt-sheet` UX foundation, and a pure-TypeScript algebraic rules engine aligned with a formal Z3/Lean 4 legality oracle.

> **Provenance:** `"original_book_verified": false` across compiled rule datasets, synthetic items, migrated snapshots, and automated proof oracles until verified directly against physical or official Paizo sourcebooks.

## Highlights

- **Strict Paizo 1PP RAW (plus optional Elephant in the Room 2021):** Keeps PF1e stacking, opposite-sides flanking, enhancement DR tiers, real Adamantine Hardness bypass, ER-before-Vulnerability ordering, Polymorph gear melding, and Paizo FAQ rules faithful to RAW, with an optional world setting (`pf1-next.rulesetVariant`) for EitR 2021.
- **Clean Alt-Sheet UX with Progressive Disclosure:** Uses the cool grey and steel-blue `theme-default` design system from `foundryvtt-pf1-alt-sheet`. Situational modifiers live inside the Contextual Attack Dialog, stance chips stay scoped to owned features, and deep audits (Modifier Popover, Build Inspector, Metamagic Drawer, Character Builder, Polymorph Manager, and Resource History) open on demand.
- **Anticipatory Combat Flow & Live GM Cockpit:** Ships drag-time AoO outlines with Withdraw/Acrobatics Tumble prompts, contextual Token HUD quick strip, Turn-Start automation with Round-1 Flat-Footed detection, RAW Delay vs. AFK Hold Turn with GM socket relay, 40-step Undo/Redo with Zero-Wire client-scoped GM NPC history, Smart Rest, interactive AoE aiming, GM Disbelief Launcher & Tier-C creative magic triggers, and a live GM Party Monitor & Encounter Balance Tuner.
- **Safe Legacy `pf1` Migration & 3-Tier Content Resolver:** Uses decoupled `MIGRATION_SCHEMA_VERSION = "12.0.0"`, unified `pf1-next` namespace, authenticated `system.pf1-next` sockets, a 3-tab GM Migration Workbench with dry-run preview and lossless rollback, and a 3-tier Content Resolver that falls back to OGL-clean synthetic items when `pf-content` is absent.
- **Formal Proof Oracle + Lean-Grounded Invariant Suite + 9-Shard Foundry v14 Harness:** Every algebraic kernel cross-checks against formally verified builds, negative traps (`tools/foundry-harness/proof-oracle.json`), and Lean-grounded invariant suites (`npm run test:invariants`), and runs inside live Foundry VTT v14 across 9 parallel validation shards (`A–I`, ports `30101–30109`, including `shard-i-stage2-3-apps`).
- **Independent Distribution & Licensing:** Uses distinct system ID `pf1-next` for side-by-side installation with official `pf1`, plus a built-in legacy `pf1` importer (`pf1eNext.compat`) and release tooling (`tools/release.mjs`).

## Feature Overview

See the complete 10-vertical feature matrix in [docs/FEATURES.md](docs/FEATURES.md).

1. **Pure Algebraic Rules Engine (`module/engine/`):** `BonusLedger`, `PredicateEvaluator`, canonical DR/ER/Hardness/Incorporeal/Object solver, Polymorph Engine, Metamagic Resolver, Prerequisite DAG, Shadow Disbelief Engine, and Role-Aware Benchpressing Advisor.
2. **Five-Stage Actor Pipeline & Rule Elements (`module/rules/`):** Deterministic 5-stage `prepareDerivedData` pipeline, 14 typed Rule Elements, compiled overlays (`2,938` feats, `67` archetypes, `42` curated overrides, `15,117` validated Rule Elements, EitR 2021 overrides, `"original_book_verified": false`), and safe formula evaluator.
3. **Strikes, Ammunition & Tactical Targeting (`module/combat-next/`, `alt-tactical-bridge.mjs`):** Unified Strike Factory with `skipRollDialogs` quick-roll support, per-shot mixed-quiver ammunition and tracked magazines, Magus Arcane Pool weapon picker, closest-enemy auto-targeting with 3D/v14 `level` reach and 10-ft diagonal support, auto-flanking with tri-state override, and automatic 1-round Charge `(−2 AC)` buffs.
4. **Spells, AoE Regions, Zero-Wire GM Privacy & Chat Cards (`module/ux-next/`, `alt-spell-bridge.mjs`):** Multi-target Spell/SR/Save Matrix cards, Foundry v14 composed-polygon Regions and Grid-Intersection 1-2-1-2 Spread Dijkstra, interactive `AbilityTemplate` aiming with caster perimeter snap and `selectiveMaxExclusions`, `{ keepId: true }` pre-publication `originScene` GM capture, client-scoped (`window.localStorage`) GM snapshots with single-tab Web-Lock writer election and unconditional hidden/`SECRET` redaction, non-reentrant `card -> sorted actors` locking, eviction-safe `opId`s, durable hidden `Apply Again` receipts with GM pending reconciliation UI, optional fail-closed `autoApplyFastPlayMode` (`"off"` default), chat Undo with drift detection, resumable `Apply All`, live finite DR recomputation, 0-HP `Absorb`, tracked `± HP` manual adjustment, and `@Check`/`@Damage`/`@Effect`/`@Template` enrichers.
5. **Sheets, Builder, Polymorph, Rest, History & Creative Magic (`module/applications/`, `module/ux-next/`):** PC/NPC Alt Sheets with `#onWheel` editable/owner guard, play-mode toggles, anchored `inspectStat` popovers, and stacking-collision whispers; Contextual Attack Dialog, Modifier Popover, Role-Aware Build Inspector, 5-Step Guided Character Builder with collapsed Step-4 **Level-Up Newly-Unlocked Feat Spotlight** (`feat-spotlight.ts`) and transactional live-actor commit/rollback (`flags["pf1-next"].choices`, footer undo), 3-tier Content Resolver, live actor archetype application/rollback/level-sync, Smart Rest with **Keep Yesterday's Preparations**, 40-step Resource Undo/Redo (PC flags + client-scoped GM-only NPC store), live Polymorph & Wild Shape Manager UI, Opt-In Metamagic Drawer, GM Disbelief Launcher & Tier-C creative magic triggers, drag-time AoO/Acrobatics overlays, contextual Token HUD quick strip, Turn-Start strip with RAW Delay vs. AFK Hold Turn, token-scoped Canvas Auras + two-pass Antimagic Field, pre-update departing-snapshot Combat/Buff Clocks, Alt Settings, and conflict-safe Note Editor.
6. **GM Cockpit, Migration & Authenticated Sockets (`module/applications/ux-next/`, `module/migration/`, `module/compat/`):** Live GM Party Monitor & Encounter Balance Tuner (`ApplicationV2` with collapsed edge tab and blind GM group rolls), 3-tab GM Legacy `pf1` Migration Workbench (Import, Dry-Run Preview & Commit, Rollback & World-Swap Checklist), decoupled `MIGRATION_SCHEMA_VERSION = "12.0.0"`, unified `pf1-next` namespace, and authenticated `system.pf1-next` sockets (`currencyTransfer` rollback and `giveItem` auth).

## Ecosystem Compatibility & Legacy `pf1` Migration

See the step-by-step [docs/WORLD_MIGRATION_GUIDE.md](docs/WORLD_MIGRATION_GUIDE.md) for backups, the in-app **GM Migration Workbench**, the 5-step `world.json` swap checklist, `pf1`-only module caveats, and how the 3-tier Content Resolver handles missing `pf-content` packs.

Upstream modules such as `pf-content`, `pf1-statblock-converter`, and `statblock-library` target official `pf1`, not `pf1-next` directly. They are therefore not listed in `public/system.json` `relationships.recommends`.

GMs who prefer a Script Macro instead of the Migration Workbench UI can call `pf1eNext.compat` (`module/pf1.mjs`):

```js
// Scripted GM migration helper: dry-run preview + reversible actor import
if (!game.user.isGM) {
  return ui.notifications.warn("GM only.");
}

const actor = canvas.tokens.controlled[0]?.actor;
if (!actor) {
  return ui.notifications.warn("Select one controlled token first.");
}

const raw = actor.toObject();
const preview = pf1eNext.compat.previewImportMigration(raw);
console.log("PF1e-Next migration preview:", preview);

// Pure transform: returns { document } with lifted system.rules and flags["pf1-next"].legacyBackup.
// It does NOT write to the Foundry database automatically.
const imported = pf1eNext.compat.importPf1Actor(raw);
console.log("Imported document result:", imported);
// To commit the migrated actor as a new Foundry document:
// await Actor.create(imported.document);
// Optional rollback helper:
// const restored = pf1eNext.compat.rollbackImportedDocument(imported.document);
```

For full world bundles or single items, use `pf1eNext.compat.importPf1World(bundle)` or `pf1eNext.compat.importPf1Item(itemData)`.

## Release Tooling & Manifest URLs

`public/system.json` ships with placeholder GitHub URLs (`https://github.com/OWNER/pf1e-next/...`) and prerelease version `0.1.0-alpha.1`.

Once the target GitHub repository exists, stamp real URLs and build a release archive:

```bash
# Stamp real GitHub URLs into public/system.json
node ./tools/release.mjs stamp --repo-url https://github.com/<org>/<repo> --write

# Bump versions cleanly (supports prerelease, patch, minor, major)
npm run prerelease -- --no-git   # 0.1.0-alpha.1 -> 0.1.0-alpha.2
npm run patch -- --no-git        # 0.1.0-alpha.2 -> 0.1.0

# Build production dist/ (never dev build) and package release/pf1-next-<version>.zip + release/system.json
npm run build:ci
PF1_NEXT_REPO_URL=https://github.com/<org>/<repo> npm run release:package
```

`tools/release.mjs` ignores the 548 legacy upstream fragments in `changelogs/unreleased/` so they are never swallowed into or deleted by `pf1-next` releases. Place new `pf1-next` fragments in `changelogs/pf1-next-unreleased/` or prefix filenames with `pf1-next_` (or include `"system": "pf1-next"` in the JSON).

## Development & Verification Commands

```bash
# Type-check PF1e-Next TypeScript modules
npm run typecheck:next

# Run the unified headless Vitest suite (unit + Lean-grounded invariants)
npm run test:unit

# Run only the Lean-grounded invariant suites (asserting 0 defect witnesses)
npm run test:invariants

# Build production Foundry dist/ and LevelDB compendiums
npm run build:ci

# Run live Foundry VTT v14 two-client smoke check (GM + Player)
npm run harness:smoke

# Validate all 10 Z3/Lean verified builds and 15 negative traps inside live Foundry v14
npm run harness:oracle

# Run the full 9-shard parallel live Foundry validation suite (ports 30101-30109, including shard-i-stage2-3-apps)
npm run test:foundry
```

## Next Priorities

### Pre-v1.0.0 Polish

1. **Public Repo Wiring & First Tagged Alpha Release** (`v0.1.0-alpha.1` via `.github/workflows/release.yml`)
2. **Additional Live Browser E2E Coverage** beyond Shard I (`shard-i-stage2-3-apps`) for Builder commit/rollback, Smart Rest, interactive AoE aiming, and drag AoO overlays
   (Schema versioning, v14 DataModel invariants, and Foundry v15 upgrade policy live in [docs/SCHEMA_AND_COMPATIBILITY_POLICY.md](docs/SCHEMA_AND_COMPATIBILITY_POLICY.md).)

### Post-v1.0.0 Pillars

4. **Pillar D — Playable PF1e Roguelike** sharing the `pf1-next` algebraic engine and sheet format
5. **Pillar E — Encounter-by-Encounter Adventure Path Automation Pipeline** using strictly local, user-owned assets

## Legal & Licensing

- **Code License:** GNU General Public License v3 ([LICENSE.txt](LICENSE.txt)) with upstream `pf1-core`, `pf1-content`, and `foundryvtt-pf1-alt-sheet` attribution in [CREDITS.md](CREDITS.md).
- **Game Content License:** Open Game License v1.0a ([OGL.txt](OGL.txt)) with the full Section 15 chain preserved and Paizo Product Identity excluded.
- **Paizo Community Use Policy:** This system uses trademarks and/or copyrights owned by Paizo Inc., which are used under Paizo's Community Use Policy. We are expressly prohibited from charging you to use or access this content. This system is not published, endorsed, or specifically approved by Paizo Inc. For more information about Paizo's Community Use Policy, please visit [paizo.com/communityuse](https://paizo.com/communityuse). For more information about Paizo Inc. and Paizo products, please visit [paizo.com](https://paizo.com).

## Key Documents

- [docs/FEATURES.md](docs/FEATURES.md) — Full 10-vertical feature catalog and status table.
- [docs/WORLD_MIGRATION_GUIDE.md](docs/WORLD_MIGRATION_GUIDE.md) — Step-by-step GM guide for migrating from upstream `pf1`.
- [docs/SCHEMA_AND_COMPATIBILITY_POLICY.md](docs/SCHEMA_AND_COMPATIBILITY_POLICY.md) — Schema versioning, compatibility, and flag/setting policy matrix.
- [AGENTS.md](AGENTS.md) — Repository engineering rules, licensing guardrails, and verification invariants.
- [docs/VISION_AND_ECOSYSTEM.md](docs/VISION_AND_ECOSYSTEM.md) — Product vision and ecosystem architecture.
- [docs/audit/pf1e_next_architecture.md](docs/audit/pf1e_next_architecture.md) — Six-layer technical architecture and Rule-Element contracts.
