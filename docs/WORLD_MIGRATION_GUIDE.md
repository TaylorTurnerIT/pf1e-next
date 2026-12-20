# PF1e-Next GM World Migration Guide

This guide explains how a Game Master moves data from upstream Foundry `pf1` to PF1e-Next (`pf1-next`) on Foundry VTT v14 (`minimum: 14.370`).

> **Provenance:** `"original_book_verified": false` applies to all compiled rule datasets, synthetic items, migrated snapshots, and automated proof oracles until verified directly against physical or official Paizo sourcebooks.

## 1. Back Up Your World First (Required)

Always create a full backup before you edit `world.json` or commit imported documents.

1. Stop Foundry VTT completely.
2. Copy the entire `Data/worlds/<world-id>` directory to a safe backup location outside `Data/worlds/`.
3. Keep the backup untouched until you finish testing the migrated world with your players.
4. Keep your official `pf1` system installed if you want to compare old sheets side by side. `pf1-next` uses a separate system ID and installs alongside `pf1`.

## 2. Choose Your Migration Path

| Goal                                                                                                                      | Recommended Path                          |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Import selected Actors, Items, `pf-content` Item arrays, or exported JSON bundles into a new or existing `pf1-next` world | **Path A: In-App GM Migration Workbench** |
| Convert an entire existing `pf1` world in place while keeping scenes, journals, and world settings                        | **Path B: `world.json` System-ID Swap**   |

For scripted batch transforms from a Foundry Script Macro, see the `pf1eNext.compat` macro example in [README.md](../README.md).

## 3. Path A: In-App GM Migration Workbench

The Migration Workbench (`module/applications/ux-next/alt-migration-workbench-app.mjs`) is strictly GM-only. Non-GM clients cannot see the launcher or call its actions.

### Open the Workbench

1. Open your `pf1-next` world as a GM.
2. Open the **Token** scene controls on the left toolbar.
3. Click **PF1 Migration Workbench** (`migrationWorkbench`).

### Step 1: Load and Validate JSON (**Import** tab)

Paste or drop a JSON payload for one of four supported shapes:

- Single `pf1` Actor
- Single `pf1` Item
- `pf-content` Item array
- Exported World JSON bundle (`system: "pf1"` or `"pf1-next"`, with `actors`, `items`, or `packs` arrays)

The validator checks each payload before preview:

- Maximum size: **5 MiB** (`5,242,880` bytes)
- Maximum nesting depth: **32** levels
- Maximum entries: **2,000** items or world entries
- Rejects malformed JSON, circular references, unsupported `system` values, and forbidden keys (`__proto__`, `constructor`, `prototype`)

### Step 2: Review the Dry-Run Preview (**Preview** tab)

The workbench runs `importPf1Actor`, `importPf1Item`, `importPf1ContentItems`, or `importPf1World` strictly in memory. No database writes happen during preview.

Review these fields before you commit:

- **Lifted rules and UUID rewrites:** Counts of legacy mechanics converted into `system.rules` and rewritten pack UUIDs.
- **Stat deltas:** Before/after comparison for `AC`, `Fort`, `Ref`, `Will`, and `BAB` when Actors are present.
- **Warnings and broken links:** Missing compendium references, shadowed modifiers, and pack entries that are not auto-created as world compendia.
- **Collisions:** Incoming Actors or Items that match an existing world document by ID or normalized `name` + `type`.
- **Backup verification:** Confirms each target document includes a valid `flags["pf1-next"].legacyBackup` snapshot.

### Step 3: Commit the Import

1. Click **Commit** only after you inspect all warnings and collisions.
2. The workbench serializes commits with an async lock so double-clicks cannot duplicate writes.
3. Newly created documents keep `flags["pf1-next"].legacyBackup` and `original_book_verified: false`.

### Step 4: Roll Back If Needed (**Rollback** tab)

1. Open the **Rollback** tab to list world Actors and Items that carry `flags["pf1-next"].legacyBackup`.
2. Click **Rollback** on a document and confirm the prompt.
3. `rollbackImportedDocument` restores the document from its `legacyBackup` snapshot and replaces the migrated fields.
4. Confirm prompts fail closed when no confirmation dialog is available.

## 4. Path B: Swap an Existing `pf1` World (`world.json`)

Use this 5-step checklist to convert an existing `pf1` world in place:

1. **Back up the entire world directory.** Stop Foundry VTT and copy `Data/worlds/<world-id>` to a safe backup location.
2. **Install PF1e-Next for Foundry v14.** Confirm `Data/systems/pf1-next` is installed and compatible with your Foundry VTT v14 build (`minimum: 14.370`).
3. **Swap the system ID in `world.json`.** Change `"system": "pf1"` to `"system": "pf1-next"`. Leave actor, item, and setting data intact so Stage 1 auto-migration can run.
4. **Boot once as the active GM.** Stage 1 checks the decoupled `MIGRATION_SCHEMA_VERSION` (`"12.0.0"`), independent of the public package version (`0.1.0-alpha.1`). It performs these actions one time:
   - Copies eligible legacy `pf1.<key>` world settings into `pf1-next.<key>` without overwriting existing `pf1-next` values (including `false`, `0`, `""`, or `null`).
   - Leaves copied legacy `pf1.*` settings and `flags.pf1.*` untouched as read-only backups.
   - Skips `systemMigrationVersion` during settings copy. Handles `pf1.allowBackgroundSkills` separately: if enabled, it sets `background: true` in `pf1-next.skills`, and then deletes the legacy `pf1.allowBackgroundSkills` entry.
   - Copies eligible `flags.pf1.*` document keys into `flags["pf1-next"].*` while skipping keys owned by `pf1-next` or dedicated migrators (for example, `migration`, `legacyBackup`, `migrationMeta`, `visionPermission`, `visionSharing`, `defaultAmmo`, `duration`, and `abundant`).
   - Stamps `flags["pf1-next"].migration` so subsequent boots skip already-migrated documents.
   - Isolates per-key setting errors so one bad key does not halt the migration.
5. **Review modules and provenance.** Disable incompatible `pf1`-only modules (such as `pf-content`). Use the **Migration Workbench** for selective JSON exports or rollback. Verify that migrated documents retain `"original_book_verified": false`.

> **Second-boot check:** After the first boot completes, restart the world once and confirm no migration error toasts appear and no repeated migration prompt runs.

## 5. Known `pf1`-Only Module Caveats

Upstream modules such as `pf-content`, `pf1-statblock-converter`, and `statblock-library` target official `pf1`, not `pf1-next`. They are not listed under `relationships.recommends` in `public/system.json`.

- Disable modules that require `"system": "pf1"` before you report bugs against a migrated world.
- Active socket traffic uses `system.pf1-next` (dynamic `game.system.id`). Legacy modules hard-coded to `system.pf1` will not communicate with PF1e-Next handlers.
- Do not copy `pf1`-only compendium pack links blindly. Review broken-link warnings in the Migration Workbench preview.

### How the 3-Tier Content Resolver Handles Missing `pf-content` Packs

When `pf-content` is not active, the Character Builder and actor commit service use `module/ux-next/apps/content-resolver.ts` to resolve feats, traits, racial traits, classes, races, spells, and items in order:

1. **Tier 1 — Native `pf1-next` packs:** Searches loaded `pf1-next` compendium packs first.
2. **Tier 2 — Compatible companion packs:** Checks optional compatible packs if they are installed and enabled (for example, `pf-content` or custom modules).
3. **Tier 3 — Synthetic compiled fallback:** Materializes a deterministic, OGL-clean synthetic Foundry v14 PF1e `Item` from `CompiledRuleIndex` with validated `system.rules` Rule Elements and `"original_book_verified": false`.

This pipeline avoids missing-pack errors and unhandled rejections when `pf-content` is absent. You can still replace any synthetic item with your own custom or companion-pack item later.

## 6. Provenance & Legal Notes

- Every migrated snapshot, synthetic fallback item, and compiled rule entry carries `"original_book_verified": false`. Automated verification does not replace checking against physical or official Paizo sourcebooks.
- PF1e-Next is distributed under GPL-3.0 (code) and OGL v1.0a (game content), and follows Paizo's Community Use Policy. See [README.md](../README.md#legal--licensing) for full notices.
