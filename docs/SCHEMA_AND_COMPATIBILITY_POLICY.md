# Schema Freeze, Migration Matrix & Foundry v15 Compatibility Policy

Status: Frozen v1.0.0 contract baseline for `pf1-next` (current manifest package version: `0.1.0-alpha.1`)
Provenance: `original_book_verified: false`

This document defines the frozen persistence, migration, privacy, and Foundry VTT compatibility contracts for `pf1-next`. Automated enforcement lives in [`tests/unit/schema-freeze-and-migration-matrix.test.ts`](../tests/unit/schema-freeze-and-migration-matrix.test.ts).

## 1. Decoupled Schema & Package Versioning

`pf1-next` separates its internal migration schema version from the public package semver in `public/system.json`.

| Identifier                           | Source                           | Frozen Value                                                        | Purpose                                                                                                   |
| ------------------------------------ | -------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `MIGRATION_SCHEMA_VERSION`           | `module/const.mjs`               | `"12.0.0"`                                                          | Monotonic schema version stamped into `pf1-next.systemMigrationVersion` and `flags["pf1-next"].migration` |
| `PF1E_NEXT_MIGRATION_SCHEMA_VERSION` | `module/engine/index.ts`         | `"12.0.0"`                                                          | Pure-TypeScript mirror used by `pf1-importer.ts` and `roguelike-bridge.ts`                                |
| `SUPPORTED_MINIMUM_VERSION`          | `module/migration/migration.mjs` | `"0.82.5"`                                                          | Oldest legacy `pf1` world version eligible for automatic migration                                        |
| `MUST_COMMIT`                        | `module/migration/migration.mjs` | `{ 11.5: { Actor: [...] }, "12.0": { Actor: [...], Item: [...] } }` | Schema thresholds requiring soft/fragile document migration                                               |
| `game.system.version`                | `public/system.json`             | `"0.1.0-alpha.1"` (public semver)                                   | Release version for users and package managers; never compared against migration thresholds               |

### Rules for Bumping Versions

1. Bump `game.system.version` for feature, fix, and prerelease packages without touching `MIGRATION_SCHEMA_VERSION`.
2. Bump `MIGRATION_SCHEMA_VERSION` (and its pure-TS mirror `PF1E_NEXT_MIGRATION_SCHEMA_VERSION`) only when world, document, or compendium migration steps change.
3. Update `MUST_COMMIT` in `module/migration/migration.mjs` whenever a new schema change requires mandatory document commits.

### Multi-Version Migration Matrix

`pf1.migrations.check()` in `module/migration/migration.mjs` evaluates `pf1-next.systemMigrationVersion` first. It falls back read-only to legacy `pf1.systemMigrationVersion` only when `pf1-next.systemMigrationVersion` is unset, empty, or `"0.0.0"`. Single-segment versions receive a `.0` suffix.

| Stored World State                                            | `check().from`    | `check().need` | `isNewerVersion("0.82.5", from)` | Expected Behavior                                                                                                           |
| ------------------------------------------------------------- | ----------------- | -------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Legacy `pf1` `"0.80.0"` (active unset)                        | `"0.80.0"`        | `true`         | `true` (unsupported)             | Production `autoMigrate()` aborts with `PF1.Migration.Unsupported`                                                          |
| Legacy `pf1` `"0.82.5"` (active unset)                        | `"0.82.5"`        | `true`         | `false`                          | Eligible minimum; runs legacy migration and stamps `"12.0.0"`                                                               |
| Legacy `pf1` `"9.6"` (active unset)                           | `"9.6"`           | `true`         | `false`                          | Runs legacy migration and stamps `"12.0.0"`                                                                                 |
| Legacy `pf1` `"10.0"` (active unset)                          | `"10.0"`          | `true`         | `false`                          | Runs legacy migration and stamps `"12.0.0"`                                                                                 |
| Legacy `pf1` `"11.8"` (active unset)                          | `"11.8"`          | `true`         | `false`                          | Runs legacy migration and stamps `"12.0.0"`                                                                                 |
| Legacy `pf1` `"12.0"` (active unset)                          | `"12.0"`          | `true`         | `false`                          | Forced one-time migration until `pf1-next.systemMigrationVersion` is stamped                                                |
| Legacy `pf1` `"12.0.0"` (active unset)                        | `"12.0.0"`        | `true`         | `false`                          | Forced one-time migration until `pf1-next.systemMigrationVersion` is stamped                                                |
| Legacy `pf1` `"12.0.0-next.0"` (active unset)                 | `"12.0.0-next.0"` | `true`         | `false`                          | Forced one-time migration until `pf1-next.systemMigrationVersion` is stamped                                                |
| Active `pf1-next` `"12.0.0-next.0"`                           | `"12.0.0-next.0"` | `true`         | `false`                          | Release `"12.0"` is newer than prerelease `"12.0.0-next.0"`; upgrades once to `"12.0.0"`, then boot 2 returns `need: false` |
| Active `pf1-next` `"12.0.0"`                                  | `"12.0.0"`        | `false`        | `false`                          | Current frozen schema; no migration loop                                                                                    |
| Fresh world (`"0.1.0-alpha.1"`, `"0.1.0"`, `"1.0.0"`) boot 1  | `"0.0.0"`         | `true`         | N/A (new world)                  | Silent `world.migrate({ from: "0.0.0", dialog: false })` stamps `"12.0.0"`                                                  |
| Fresh world (`"0.1.0-alpha.1"`, `"0.1.0"`, `"1.0.0"`) boot 2  | `"12.0.0"`        | `false`        | `false`                          | No migration loop on subsequent boots                                                                                       |
| Active `pf1-next` `"12.0.0"` with stale legacy `pf1` `"11.8"` | `"12.0.0"`        | `false`        | `false`                          | Active marker wins; stale legacy record is ignored                                                                          |

Note: `autoMigrate()` returns early when `import.meta.env.DEV` is true. Production builds execute the full `SUPPORTED_MINIMUM_VERSION` guard and world migration path.

## 2. Option A `"pf1-next"` Namespace Freeze

All active persistence, settings, flags, and sockets use the independent `"pf1-next"` namespace.

| Surface                   | Active Namespace                                                 | Legacy Namespace Handling                                                                                                  |
| ------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| System manifest ID        | `public/system.json` -> `"id": "pf1-next"`                       | `LEGACY_SYSTEM_ID = "pf1"` kept only for migration and import                                                              |
| Asset path                | `SYSTEM_PATH = "systems/pf1-next"`                               | Rewritten by `UuidRewriter` on import                                                                                      |
| World and client settings | `pf1-next.<key>` (`module/settings.mjs`)                         | One-time idempotent copy via `copyLegacyWorldSettings()` in `module/migration/setting-migration.mjs`                       |
| Document flags            | `flags["pf1-next"].<key>`                                        | One-time copy via `copyLegacyDocumentFlags()` and `copyLegacyPf1FlagsToNext()` without clobbering existing `pf1-next` keys |
| Legacy backup flags       | `flags["pf1-next"].legacyBackup`                                 | Original `flags.pf1.*` remains intact for lossless rollback                                                                |
| Socket channel            | `system.pf1-next` via `getSocketChannel()` (`module/socket.mjs`) | `public/system.json` freezes `"socket": true`                                                                              |
| Sheet overrides           | `core.sheetClasses` remapped to `pf1-next.<SheetName>`           | Remaps both v11 and v12 `pf1.*` actor sheet names during migration                                                         |

Key namespace invariants:

- `canRunWorldSettingsMigration()` gates settings migration to the active GM (`game.users.activeGM.isSelf`), falling back to `game.user?.isGM === true` when `activeGM` is unset.
- `copyLegacyWorldSettings()` skips `systemMigrationVersion` and `allowBackgroundSkills`, skips non-`"world"` settings, never overwrites already-stored `pf1-next` values (including `false`, `0`, `""`, or `null`), and leaves copied `pf1.*` entries intact as a read-only backup.
- `migrateBackgroundSkills()` (`module/migration/setting-migration.mjs:122-142`) handles `pf1.allowBackgroundSkills` separately: when enabled, it sets `background: true` in `pf1-next.skills`, and then it deletes the legacy `pf1.allowBackgroundSkills` entry (`await bgsk.delete?.()`).
- `copyLegacyDocumentFlags()` and `copyLegacyPf1FlagsToNext()` never overwrite existing `flags["pf1-next"]` values and skip dedicated/internal keys (`migration`, `legacyBackup`, `migrationMeta`, plus legacy vision/duration keys in `SKIP_LEGACY_FLAG_KEYS`).
- `isMigrated(doc)` checks only `doc.flags?.["pf1-next"]?.migration`, while `getMigratedVersion(doc)` reads `pf1-next` first with a read-only fallback to `pf1`.
- `finalizeItemPayload()` in `module/ux-next/apps/actor-builder-commit-service.ts` strips `flags.pf1` from newly created builder items so all builder state and ChoiceSets live strictly under `flags["pf1-next"]`.

## 3. Zero-Wire L7.1 GM Privacy Contract

GM-only caches must never be written to the Foundry world database or replicated over WebSockets to player clients.

| Setting Key                     | Namespace  | Required Scope | Stored Data                                                                                         | Source                |
| ------------------------------- | ---------- | -------------- | --------------------------------------------------------------------------------------------------- | --------------------- |
| `gmAttackSnapshots`             | `pf1-next` | `"client"`     | Private GM-only attack and spell hydration snapshots (`window.localStorage`)                        | `module/settings.mjs` |
| `gmNpcResourceHistory`          | `pf1-next` | `"client"`     | Private GM-only NPC combat and resource undo/redo history (`window.localStorage`)                   | `module/settings.mjs` |
| `allowAutoHiddenTargetMutation` | `pf1-next` | `"world"`      | Optional table toggle allowing GMs to block automatic HP/condition updates on hidden/SECRET targets | `module/settings.mjs` |

Privacy invariants:

1. Every `gm*` setting registered in `module/settings.mjs` must use `scope: "client"`. It must never use `scope: "world"` or `scope: "user"`.
2. GM-only NPC data (secret target stats, hidden tokens, private receipts, NPC buff names, resource deltas, undo/redo history) must never be written to `actor.flags` on NPC documents.
3. No player client may receive GM-only snapshots or NPC resource history through document updates or sockets.

## 4. Foundry v14 PF1e DataModel Invariants

All live item builders, resolvers, and actor mutators must conform to the Foundry v14 PF1e `TypeDataModel` schemas.

| Document / Model                                              | Source                                                                                  | Frozen Invariant                                                                                                                                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actor skills (`BaseCharacterModel`)                           | `module/models/actor/abstract/base-character-model.mjs`                                 | Skills are embedded `type: "skill"` items. `_preUpdate` logs a warning and deletes `system.skills` and `system.attributes.spells`.                                                     |
| `system.changes` (`BaseItemModel` + `change-fields.mjs`)      | `module/models/fields/factory/change-fields.mjs`, `module/models/components/change.mjs` | Must be a `TypedObjectField` Record keyed by 8-char alphanumeric IDs (`^[a-zA-Z0-9]{8}$`) where `entry._id === key`. Never emit an Array.                                              |
| `system.contextNotes` (`BaseItemModel` + `change-fields.mjs`) | `module/models/fields/factory/change-fields.mjs`                                        | Must be a `TypedObjectField` Record keyed by 8-char alphanumeric IDs (`^[a-zA-Z0-9]{8}$`). Never emit an Array.                                                                        |
| `system.actions` (`ActionItemModel`)                          | `module/models/item/abstract/action-item-model.mjs`                                     | Must be a `TypedObjectField` Record keyed by 8-char alphanumeric IDs (`^[a-zA-Z0-9]{8}$`) where `entry._id === key`. Never emit an Array.                                              |
| `system.notes` & `system.scriptCalls`                         | `action-item-model.mjs`, `base-item-model.mjs`                                          | Must be `TypedObjectField` Records, never legacy Arrays (`attackNotes`/`effectNotes`).                                                                                                 |
| `system.rules` (`BaseItemModel`)                              | `module/models/item/abstract/base-item-model.mjs`                                       | Optional Array of declarative Rule Elements validated by `validateRuleElement()`. Defaults to `[]`.                                                                                    |
| `RaceModel`                                                   | `module/models/item/race-model.mjs`                                                     | `defineSchema()` deletes `schema.subType`. Race payloads must never emit `system.subType`.                                                                                             |
| `SpellModel`                                                  | `module/models/item/spell-model.mjs`                                                    | `defineSchema()` deletes `schema.subType` and `schema.tag`. Legacy `spellbook` is migrated to `system.profile`. Must never emit `system.tag`, `system.subType`, or `system.spellbook`. |
| Spell schools (`SpellModel`)                                  | `module/config.mjs` (`spellSchools`)                                                    | Must use 3-letter PF1e codes: `abj`, `con`, `div`, `enc`, `evo`, `ill`, `nec`, `trs`, `uni`, or `misc`.                                                                                |
| Spell preparation (`SpellModel`)                              | `module/models/item/spell-model.mjs`                                                    | When emitted, `system.preparation` must be `{ value, max }` with non-negative integers.                                                                                                |

Observed payload-builder notes (verified by tests):

- `module/ux-next/apps/actor-builder-commit-service.ts` explicitly strips `system.subType`, `system.tag`, and `system.spellbook` on spells, normalizes full school names (such as `"evocation"` -> `"evo"`), sets `system.profile`, and always emits `system.preparation: { value, max }`.
- `module/ux-next/apps/content-resolver.ts` strips `race.subType`, `spell.subType`, and `spell.tag` on both pack hydration and Tier 3 synthesis. All 2,274 entries in `packs/next-overrides/compiled_spell_effect_links.json` use valid 3-letter school codes. Tier 3 synthetic spell payloads omit `system.preparation`, leaving `SpellModel.prepareBaseData()` to default it to `{ value: 0, max: 0 }`.
- `module/applications/ux-next/alt-polymorph-app.mjs` generates 8-char alphanumeric IDs via `makePolymorphSubdocId()` for both buff `system.changes` (`pch00001`, `pna00002`, ...) and natural attack `system.actions` (`pak00001`, ...), with `entry._id === key`.

## 5. Foundry v15 Compatibility & Upgrade Policy

`public/system.json` currently freezes Foundry compatibility to generation 14:

```json
"compatibility": {
  "minimum": "14.370",
  "verified": "14",
  "maximum": "14"
}
```

### Required Checklist Before Bumping `compatibility.maximum` to `"15"`

Do not raise `compatibility.maximum` above `"14"` until every item below passes and is recorded in release notes:

1. **DataModel & Field API Audit:** Verify `TypeDataModel`, `TypedObjectField`, `EmbeddedDataField`, `SetField`, `HTMLField`, `ForcedReplacement`, `ForcedDeletion`, and `_del` semantics under Foundry v15.
2. **Migration & Document Lifecycle Audit:** Verify `foundry.utils.isNewerVersion`, `foundry.documents.modifyBatch`, `Actor._preCreate` embedded skill seeding, `BaseCharacterModel._preUpdate` denial guards, and `Item.migrateData` / `pruneData` behavior on v15.
3. **ApplicationV2 & UI Audit:** Verify `ApplicationV2`, `HandlebarsApplicationMixin`, sheet header controls, `core.sheetClasses` registration, and `AltPolymorphAppPF` / Character Builder / Party Monitor rendering without deprecation errors.
4. **Zero-Wire Client Settings Audit:** Confirm `scope: "client"` remains strictly local to `window.localStorage` in v15 and never persists `gmAttackSnapshots` or `gmNpcResourceHistory` to the world database or WebSocket payload.
5. **Socket & Auth Audit:** Verify `game.socket.on("system.pf1-next", ...)` still passes Foundry's server-authenticated `senderId` argument and enforces `OWNER`/`LIMITED` checks and FIFO mutation locking.
6. **Compendium & Redirect Audit:** Verify `CONFIG.compendium.uuidRedirects`, `packFolders`, and compiled LevelDB packs under `packs/` open cleanly in v15.
7. **Automated Verification:** Run `npm run typecheck:next`, `npm run test:unit`, `npm run test:invariants`, `npm run build:ci`, and the live Foundry harness (`npm run test:foundry`) against a real Foundry v15 runtime.
8. **Manifest & Provenance Update:** Update `compatibility.verified` and `compatibility.maximum` to `"15"` in `public/system.json`, keep `compatibility.minimum` accurate, update `CHANGELOG.md`, and keep `original_book_verified: false` unless physical Paizo sourcebooks are verified.
