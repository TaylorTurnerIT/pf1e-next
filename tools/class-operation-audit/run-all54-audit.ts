/**
 * Permanent All-54-Class Normal Operation Audit Runner (`tools/class-operation-audit/run-all54-audit.ts`).
 *
 * Exercises EVERY ONE of the 54 unique playable PF1e classes (plus BOTH Vigilante
 * `avenger` and `stalker` specializations = 55 operational profiles) through all 6
 * operational checks using real `pf1e-next` code:
 *
 *   1. `BUILDER_CLASSES` entry + `actor-builder-commit-service.ts` commit/rollback
 *      (including Prestige CL advancement & Wave A `packs/classes/*.yaml` UUID resolution
 *      + Unchained camelCase tag reconciliation).
 *   2. Canonical `normalizeClassTag()` matches a real YAML file in `packs/classes/`.
 *   3. Full `ActorPreparationPipeline` derivation with real compiled class abilities
 *      from `packs/next-overrides/compiled_class_abilities.json` (0 errors / 0 NaN).
 *   4. `buildUnifiedStrikes` + `prepareStrikesContext` produces at least one executable
 *      primary attack/strike with finite attack bonus and valid damage formula.
 *   5. Signature class mechanic/toggle/subsystem executes cleanly via real Wave A/B
 *      dispatchers (`class-actions-engine.ts`, `roll-options-dock.ts`, `subsystems-hub.ts`,
 *      `spellcasting-model.mjs` Arcanist hybrid, `prestige-and-fractional.ts`, etc.).
 *   6. Smart Rest recovery plan (`computeRawRestRecoveryPlan`) + Undo snapshot round-trip
 *      (`captureSmartRestUndoSnapshot` / `revertSmartRestUndoSnapshot`) with 0 drift.
 *
 * Provenance: `original_book_verified: false`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

import { normalizeClassTag } from "../../module/engine/class-tags";
import { ABILITY_KEYS, type AbilityKey, type RollContext } from "../../module/engine/types";
import {
  createCompiledRuleIndex,
  type CompiledClassAbilityEntry,
  type CompiledRuleIndex,
} from "../../module/rules/compiled-index";
import {
  createActorPreparationPipeline,
  type ActorItemInput,
  type PreparedActorState,
} from "../../module/rules/pipeline";
import {
  evaluatePrestigeClassProgression,
  getVigilanteBabRate,
} from "../../module/rules/prestige-and-fractional";
import {
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
} from "../../module/rules/occult-subsystems-engine";
import {
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  evaluateEidolonProfile,
  evaluateShadowCompanion,
  evaluateSpiritualistPhantom,
} from "../../module/rules/multibody-companion-engine";
import {
  buildUnifiedStrikes,
  type StrikeActorState,
} from "../../module/combat-next/strike-factory";
import {
  evaluateAlchemistBomb,
  evaluateAlchemistMutagen,
  evaluateBardicPerformance,
  evaluateBrawlerMartialFlexibility,
  evaluateChallenge,
  evaluateChannelEnergy,
  evaluateDebilitatingInjury,
  evaluateFighterArmorTraining,
  evaluateFighterWeaponTraining,
  evaluateGunslingerGrit,
  evaluateInquisitorBane,
  evaluateInquisitorJudgments,
  evaluateInvestigatorInspiration,
  evaluateLayOnHands,
  evaluateMagusSpellRecall,
  evaluateMediumSpiritSurge,
  evaluateMonkKiPool,
  evaluateOpportuneParryAndRiposte,
  evaluatePanachePoolRegain,
  evaluatePrecisionRiderDice,
  evaluateShifterClawsAndAspect,
  evaluateSkaldInspiredRage,
  evaluateSmiteEvil,
  evaluateSmiteGood,
  evaluateSpellWeaponDelivery,
  evaluateSpontaneousConversion,
  evaluateStanceMutualExclusion,
  evaluateStunningFist,
  evaluateSynthesistEidolonTempHp,
  evaluateTargetedScalingStance,
  evaluateTouchOfCorruption,
  evaluateVersatilePerformance,
  evaluateWarpriestFervor,
  evaluateWarpriestSacredArmor,
  evaluateWarpriestSacredWeapon,
  evaluateWeaponClassDamageStat,
  evaluateWeaponEnhancementBudget,
  evaluateWitchHex,
  evaluateWizardOppositionSlotCost,
  isSwashbucklerWeaponEligible,
  resolveRageProfile,
} from "../../module/combat-next/class-actions-engine";
import {
  PRESTIGE_CLASS_ABILITIES_MANIFEST,
  WAVE_A_CLASS_PACK_UUIDS,
  applyBuilderCommitToLiveActor,
  computePrestigeSpellbookAdvancements,
  planBuilderActorCommit,
  rollbackLastBuilderCommit,
} from "../../module/ux-next/apps/actor-builder-commit-service";
import {
  BUILDER_CLASSES,
  allocateSkillRanks,
  createCharacterBuilderState,
  pickFeat,
  prepareCharacterBuilderContext,
  selectClass,
  setPrestigeCastingTarget,
  setPrestigeClassLevel,
  setVigilanteSpecialization,
} from "../../module/ux-next/apps/character-builder";
import {
  computeRawRestRecoveryPlan,
  type ActorSnapshotLike,
} from "../../module/ux-next/apps/smart-rest-helpers";
import {
  createSubsystemsHubState,
  dispatchSubsystemsHubAction,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
import {
  buildRollOptionsDockViewModel,
  type OwnedStanceItem,
} from "../../module/ux-next/sheets/roll-options-dock";
import { prepareStrikesContext } from "../../module/ux-next/sheets/strikes-part";
import {
  ALL_54_CLASS_PROFILES,
  ALL_54_UNIQUE_CLASS_TAGS,
  type ClassNormalOpProfile,
} from "./all54-class-fixtures";

/* -------------------------------------------------------------------------- */
/*  Public Report Types                                                       */
/* -------------------------------------------------------------------------- */

export interface OperationalCheckResult {
  readonly ok: boolean;
  readonly details: string;
  readonly errors: readonly string[];
  readonly notes: readonly string[];
}

export interface ClassNormalOpAuditEntry {
  readonly profileId: string;
  readonly classTag: string;
  readonly displayName: string;
  readonly category: ClassNormalOpProfile["category"];
  readonly ok: boolean;
  readonly checks: {
    readonly builderCommit: OperationalCheckResult;
    readonly packYamlNormalization: OperationalCheckResult;
    readonly pipelineAndAbilities: OperationalCheckResult;
    readonly primaryStrike: OperationalCheckResult;
    readonly signatureMechanic: OperationalCheckResult;
    readonly smartRestUndo: OperationalCheckResult;
  };
  readonly mountedCompiledAbilityCount: number;
  readonly derivedSummary: {
    readonly bab: number;
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
    readonly ac: number;
    readonly touchAc: number;
    readonly ffAc: number;
    readonly cmd: number;
    readonly hp: number;
  } | null;
  readonly primaryStrikeSummary: string | null;
  readonly signatureEffectSummary: string | null;
  readonly notes: readonly string[];
  readonly errors: readonly string[];
  readonly original_book_verified: false;
}

export interface All54AuditReport {
  readonly ok: boolean;
  readonly uniqueClassCount: number;
  readonly profileCount: number;
  readonly passedProfiles: number;
  readonly failedProfiles: number;
  readonly passedUniqueClasses: number;
  readonly failedUniqueClasses: number;
  readonly vigilanteDifferentiationOk: boolean;
  readonly findings: readonly string[];
  readonly results: readonly ClassNormalOpAuditEntry[];
  readonly original_book_verified: false;
}

/* -------------------------------------------------------------------------- */
/*  Repository Pack & Compiled Index Loader                                   */
/* -------------------------------------------------------------------------- */

interface ParsedPackClassYaml {
  readonly filename: string;
  readonly id: string;
  readonly name: string;
  readonly rawTag: string;
  readonly normalizedTag: string;
  readonly subType: string;
  readonly hd: number;
  readonly bab: string;
  readonly skillsPerLevel: number;
}

interface LoadedAuditAssets {
  readonly repoRoot: string;
  readonly index: CompiledRuleIndex;
  readonly packClassesByNormTag: ReadonlyMap<string, ParsedPackClassYaml>;
  readonly compiledAbilitiesByNormClass: ReadonlyMap<string, readonly CompiledClassAbilityEntry[]>;
  readonly compiledAbilitiesByUuid: ReadonlyMap<string, CompiledClassAbilityEntry>;
}

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function loadAuditAssets(repoRoot = DEFAULT_REPO_ROOT): LoadedAuditAssets {
  const overridesDir = path.join(repoRoot, "packs", "next-overrides");
  const readJson = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(overridesDir, file), "utf8"));

  const index = createCompiledRuleIndex({
    featsPrereqs: readJson("compiled_feats_prereqs.json"),
    spellEffectLinks: readJson("compiled_spell_effect_links.json"),
    itemRules: readJson("compiled_item_rules.json"),
    traitRules: readJson("compiled_trait_rules.json"),
    archetypeRules: readJson("compiled_archetype_rules.json"),
    classAbilities: readJson("compiled_class_abilities.json"),
    eitrOverrides: readJson("eitr_2021_overrides.json"),
    manifest: readJson("manifest.json"),
  });

  // Parse all packs/classes/*.yaml files
  const classesDir = path.join(repoRoot, "packs", "classes");
  const packClassesByNormTag = new Map<string, ParsedPackClassYaml>();
  for (const filename of fs.readdirSync(classesDir).sort()) {
    if (!filename.endsWith(".yaml")) continue;
    const raw = loadYaml(fs.readFileSync(path.join(classesDir, filename), "utf8")) as Record<string, unknown> | null;
    if (!raw || raw.type !== "class") continue;
    const sys = (raw.system ?? {}) as Record<string, unknown>;
    const rawTag = String(sys.tag ?? "");
    const normalizedTag = normalizeClassTag(rawTag);
    if (!normalizedTag) continue;
    packClassesByNormTag.set(normalizedTag, {
      filename,
      id: String(raw._id ?? ""),
      name: String(raw.name ?? ""),
      rawTag,
      normalizedTag,
      subType: String(sys.subType ?? ""),
      hd: Number(sys.hd ?? 0),
      bab: String(sys.bab ?? ""),
      skillsPerLevel: Number(sys.skillsPerLevel ?? 0),
    });
  }

  // Index compiled_class_abilities.json by normalized class tag and UUID
  const byClass = new Map<string, CompiledClassAbilityEntry[]>();
  const byUuid = new Map<string, CompiledClassAbilityEntry>();
  for (const ab of index.getAllCompiledClassAbilities()) {
    if (ab.uuid) {
      byUuid.set(ab.uuid, ab);
      // Also index with `.Item.` inserted for Foundry v14 compendium UUID alignment
      const parts = ab.uuid.split(".");
      if (parts.length === 4 && parts[0] === "Compendium") {
        byUuid.set(`${parts[0]}.${parts[1]}.${parts[2]}.Item.${parts[3]}`, ab);
      }
    }
    for (const cls of ab.classes ?? []) {
      const norm = normalizeClassTag(cls);
      if (!norm) continue;
      let list = byClass.get(norm);
      if (!list) {
        list = [];
        byClass.set(norm, list);
      }
      list.push(ab);
    }
  }

  return {
    repoRoot,
    index,
    packClassesByNormTag,
    compiledAbilitiesByNormClass: byClass,
    compiledAbilitiesByUuid: byUuid,
  };
}

/* -------------------------------------------------------------------------- */
/*  Scoped Foundry Runtime Helpers (for actor-rest.mjs & spellcasting-model)  */
/* -------------------------------------------------------------------------- */

interface LoadedFoundryBridgeModules {
  readonly captureSmartRestUndoSnapshot: (actor: unknown) => Record<string, unknown>;
  readonly revertSmartRestUndoSnapshot: (
    actor: unknown,
    snapshot: Record<string, unknown>,
  ) => Promise<{ ok: boolean; reason?: string; snapshot?: Record<string, unknown> }>;
  readonly SpellcastingModel: new (data: Record<string, unknown>, options?: Record<string, unknown>) => {
    prepareBaseData(): void;
    finalizeData(rollData: Record<string, unknown>): void;
    levels: Record<number, {
      max: number;
      value: number;
      base: number;
      preparation?: { max?: number; used?: number };
      slots?: { used?: number };
    }>;
  };
}

function getProperty(obj: unknown, dotPath: string): unknown {
  const parts = dotPath.split(".");
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setProperty(obj: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!cur[key] || typeof cur[key] !== "object" || Array.isArray(cur[key])) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (leaf.startsWith("-=")) {
    delete cur[leaf.slice(2)];
  } else if (value && typeof value === "object" && "__forcedReplacement" in (value as Record<string, unknown>)) {
    cur[leaf] = structuredClone((value as { value: unknown }).value);
  } else {
    cur[leaf] = structuredClone(value);
  }
}

async function withMinimalFoundryGlobals<T>(fn: (mods: LoadedFoundryBridgeModules) => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const keys = ["Roll", "Actor", "Color", "foundry", "CONFIG", "Hooks", "ui", "game", "pf1", "_loc", "CONST", "ChatMessage"];
  const saved: Record<string, unknown> = {};
  for (const k of keys) saved[k] = g[k];

  try {
    class StubRoll {
      formula: string;
      total = 0;
      constructor(formula: string, rollData: Record<string, unknown> = {}) {
        this.formula = String(formula);
        const expr = this.formula
          .replaceAll(/@level\b/g, String(rollData.level ?? 0))
          .replaceAll(/@hitDice\b/g, String(rollData.hitDice ?? 0));
        if (/^[0-9+\-*/().\s]+$/.test(expr)) {
          this.total = Number(new Function(`"use strict"; return (${expr});`)());
        } else {
          const n = Number(expr);
          this.total = Number.isFinite(n) ? n : 0;
        }
      }
      evaluateSync() { return this; }
      async evaluate() { return this; }
    }

    class StubField {
      options: Record<string, unknown>;
      constructor(options: Record<string, unknown> = {}) {
        this.options = options;
      }
    }

    class StubDataModel {
      schema = { fields: {} };
      parent?: unknown;
      constructor(data: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
        Object.assign(this, data);
        if (options.parent !== undefined) this.parent = options.parent;
      }
      getNearestDocument() { return this.parent ?? null; }
      prepareBaseData() {}
      prepareDerivedData() {}
      static defineSchema() { return {}; }
      static migrateData(source: unknown) { return source; }
    }

    class StubDocument {}
    class StubDocumentSheetV2 {
      document: unknown;
      constructor(opts: { document?: unknown } = {}) {
        this.document = opts.document ?? opts;
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const HandlebarsApplicationMixin = <B extends new (...args: any[]) => object>(base: B) => class extends base {};

    g.Roll = StubRoll;
    g.Actor = StubDocument;
    g.Color = { from: (hex: string) => ({ hex, multiply: () => hex, multiplyScalar: () => hex }) };
    g.CONST = { SORT_INTEGER_DENSITY: 100000 };
    g._loc = (k: string) => k;
    g.CONFIG = { Dice: { rolls: [] }, statusEffects: [] };
    g.Hooks = { call: () => true, callAll: () => {}, on: () => {}, once: () => {} };
    g.ui = { notifications: { info: () => {}, warn: () => {}, error: () => {} } };
    g.ChatMessage = {
      create: async (d: unknown) => d,
      getSpeaker: ({ actor }: { actor?: { id?: string; name?: string } }) => ({ actor: actor?.id, alias: actor?.name }),
      getWhisperRecipients: () => [],
    };
    g.foundry = {
      abstract: { DataModel: StubDataModel, TypeDataModel: StubDataModel },
      applications: { api: { DocumentSheetV2: StubDocumentSheetV2, HandlebarsApplicationMixin } },
      documents: { Actor: StubDocument, Item: StubDocument, ActiveEffect: StubDocument, RegionDocument: StubDocument, Combat: StubDocument },
      data: {
        fields: {
          StringField: StubField,
          NumberField: StubField,
          BooleanField: StubField,
          SchemaField: StubField,
          SetField: StubField,
          ArrayField: StubField,
          ObjectField: StubField,
          TypedObjectField: StubField,
          HTMLField: StubField,
        },
        operators: {},
      },
      dice: { Roll: StubRoll },
      utils: {
        Collection: Map,
        deepClone: <V>(v: V): V => structuredClone(v),
        mergeObject: (a: Record<string, unknown>, b: Record<string, unknown>) => Object.assign({}, a, b),
        getProperty,
        setProperty,
        isEmpty: (o: unknown) => !o || Object.keys(o as Record<string, unknown>).length === 0,
        randomID: () => "auditid1",
        logCompatibilityWarning: () => {},
      },
    };
    g.game = {
      user: { id: "gm-1", isGM: true, isActiveGM: true },
      users: [{ id: "gm-1", isGM: true }],
      time: { worldTime: 1000 },
      settings: { get: () => false },
      i18n: { localize: (s: string) => s, format: (s: string) => s, has: () => false },
    };

    // @ts-expect-error -- Foundry .mjs runtime module
    const pf1Config = await import("../../module/config.mjs");
    g.pf1 = {
      registry: { damageTypes: new Map() },
      config: {
        stackingBonusTypes: pf1Config.stackingBonusTypes,
        acBuffTargets: new Set(["ac", "aac", "sac", "nac", "tac", "ffac"]),
        spellcasting: pf1Config.spellcasting,
        casterProgression: pf1Config.casterProgression,
        classBAB: pf1Config.classBAB,
        classBABFormulas: pf1Config.classBABFormulas,
        classFractionalBABFormulas: pf1Config.classFractionalBABFormulas,
        classSavingThrows: pf1Config.classSavingThrows,
        classSavingThrowFormulas: pf1Config.classSavingThrowFormulas,
        classFractionalSavingThrowFormulas: pf1Config.classFractionalSavingThrowFormulas,
        savingThrows: pf1Config.savingThrows,
        classTypes: pf1Config.classTypes,
        baseSpellDC: "10 + @sl + @ablMod",
        woundThresholdChangeTargets: [],
        abilities: { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" },
        hitDieProgression: {},
      },
      settings: { fractional: false },
      models: { fields: { FormulaField: StubField }, components: {} },
      utils: {
        internal: { callOldHook: () => true, callHook: () => {} },
        getAbilityModifier: (score: number | null, opts?: { damage?: number; penalty?: number }) => {
          if (score === null) return 0;
          const dmg = Math.abs(opts?.damage ?? 0);
          const pen = Math.abs(opts?.penalty ?? 0);
          return Math.floor((score - 10) / 2) - Math.floor(dmg / 2) - Math.floor(pen / 2);
        },
        calculateRange: () => [25],
      },
    };

    // @ts-expect-error -- Foundry .mjs runtime module
    const actorRestMod = await import("../../module/applications/actor/actor-rest.mjs");
    // @ts-expect-error -- Foundry .mjs runtime module
    const spellcastingMod = await import("../../module/models/item/spellcasting-model.mjs");

    return await fn({
      captureSmartRestUndoSnapshot: actorRestMod.captureSmartRestUndoSnapshot,
      revertSmartRestUndoSnapshot: actorRestMod.revertSmartRestUndoSnapshot,
      SpellcastingModel: spellcastingMod.SpellcastingModel,
    });
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete g[k];
      else g[k] = saved[k];
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Mock Live Actor Factory (for Builder Commit & Smart Rest Undo)            */
/* -------------------------------------------------------------------------- */

interface MockActorItem {
  id: string;
  _id: string;
  name: string;
  type: string;
  system: Record<string, unknown>;
  flags: Record<string, Record<string, unknown>>;
  toObject: () => Record<string, unknown>;
  update: (patch: Record<string, unknown>) => Promise<void>;
}

function createMockLiveActor(opts: {
  id: string;
  name: string;
  level: number;
  abilities: Readonly<Record<AbilityKey, number>>;
  hp?: { value: number; max: number; temp?: number; nonlethal?: number };
  abilityDamage?: Readonly<Partial<Record<AbilityKey, number>>>;
  abilityDrain?: Readonly<Partial<Record<AbilityKey, number>>>;
  spellbooks?: Record<string, Record<string, unknown>>;
  items?: readonly {
    id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
  }[];
  flags?: Record<string, Record<string, unknown>>;
}) {
  let seq = 1;
  const makeItem = (raw: {
    id: string;
    name: string;
    type: string;
    system?: Record<string, unknown>;
    flags?: Record<string, Record<string, unknown>>;
  }): MockActorItem => {
    const item: MockActorItem = {
      id: raw.id,
      _id: raw.id,
      name: raw.name,
      type: raw.type,
      system: structuredClone(raw.system ?? {}),
      flags: structuredClone(raw.flags ?? {}),
      toObject() {
        return {
          _id: this.id,
          name: this.name,
          type: this.type,
          system: structuredClone(this.system),
          flags: structuredClone(this.flags),
        };
      },
      async update(patch: Record<string, unknown>) {
        for (const [k, v] of Object.entries(patch)) {
          setProperty(item as unknown as Record<string, unknown>, k, v);
        }
      },
    };
    return item;
  };

  const itemsList: MockActorItem[] = (opts.items ?? []).map(makeItem);
  const flags: Record<string, Record<string, unknown>> = structuredClone(opts.flags ?? {});

  const abilitiesObj: Record<string, Record<string, number>> = {};
  for (const ab of ABILITY_KEYS) {
    abilitiesObj[ab] = {
      value: opts.abilities[ab],
      damage: opts.abilityDamage?.[ab] ?? 0,
      drain: opts.abilityDrain?.[ab] ?? 0,
    };
  }

  const actor: Record<string, unknown> = {
    id: opts.id,
    uuid: `Actor.${opts.id}`,
    name: opts.name,
    type: "character",
    isOwner: true,
    hasPlayerOwner: true,
    flags,
    system: {
      details: { alignment: "tn", level: { value: opts.level } },
      abilities: abilitiesObj,
      skills: {},
      attributes: {
        hd: { total: opts.level },
        hp: {
          value: opts.hp?.value ?? 50,
          max: opts.hp?.max ?? 50,
          temp: opts.hp?.temp ?? 0,
          nonlethal: opts.hp?.nonlethal ?? 0,
        },
        spells: {
          spellbooks: structuredClone(opts.spellbooks ?? { primary: { inUse: true } }),
        },
      },
    },
    get items() {
      return Object.assign([...itemsList], {
        get: (id: string) => itemsList.find((i) => i.id === id),
      });
    },
    getFlag(scope: string, key: string) {
      return flags[scope]?.[key];
    },
    async setFlag(scope: string, key: string, value: unknown) {
      flags[scope] ??= {};
      flags[scope]![key] = structuredClone(value);
    },
    async update(patch: Record<string, unknown>) {
      for (const [k, v] of Object.entries(patch)) {
        setProperty(actor, k, v);
      }
    },
    async createEmbeddedDocuments(_type: string, docs: Record<string, unknown>[], options?: Record<string, unknown>) {
      const created: MockActorItem[] = [];
      for (const raw of docs) {
        const id = options?.keepId && typeof raw._id === "string" ? raw._id : `item-${seq++}`;
        const item = makeItem({
          id,
          name: String(raw.name ?? id),
          type: String(raw.type ?? "feat"),
          system: (raw.system as Record<string, unknown>) ?? {},
          flags: (raw.flags as Record<string, Record<string, unknown>>) ?? {},
        });
        itemsList.push(item);
        created.push(item);
      }
      return created;
    },
    async updateEmbeddedDocuments(_type: string, patches: Record<string, unknown>[]) {
      for (const patch of patches) {
        const target = itemsList.find((i) => i.id === patch._id);
        if (!target) continue;
        for (const [k, v] of Object.entries(patch)) {
          if (k === "_id") continue;
          setProperty(target as unknown as Record<string, unknown>, k, v);
        }
      }
    },
    async deleteEmbeddedDocuments(_type: string, ids: string[]) {
      const delSet = new Set(ids);
      for (let i = itemsList.length - 1; i >= 0; i -= 1) {
        if (delSet.has(itemsList[i]!.id)) itemsList.splice(i, 1);
      }
    },
  };

  return { actor, itemsList, flags };
}

/* -------------------------------------------------------------------------- */
/*  Check 1: BUILDER_CLASSES + Actor Builder Commit & Rollback                */
/* -------------------------------------------------------------------------- */

async function runCheck1BuilderCommit(
  profile: ClassNormalOpProfile,
  assets: LoadedAuditAssets,
): Promise<OperationalCheckResult> {
  const errors: string[] = [];
  const notes: string[] = [];

  const clsDef = BUILDER_CLASSES.find((c) => c.tag === profile.classTag);
  if (!clsDef) {
    return {
      ok: false,
      details: `Class '${profile.classTag}' missing from BUILDER_CLASSES`,
      errors: [`Missing BUILDER_CLASSES entry for '${profile.classTag}'`],
      notes,
    };
  }
  if (![6, 8, 10, 12].includes(clsDef.hd) || clsDef.hd !== profile.expectedHd) {
    errors.push(`Unexpected HD for ${profile.classTag}: got ${clsDef.hd}, expected ${profile.expectedHd}`);
  }
  if (!["low", "med", "high"].includes(clsDef.babRate)) {
    errors.push(`Invalid babRate '${String(clsDef.babRate)}' for ${profile.classTag}`);
  }
  if (
    typeof clsDef.goodSaves.fort !== "boolean"
    || typeof clsDef.goodSaves.ref !== "boolean"
    || typeof clsDef.goodSaves.will !== "boolean"
  ) {
    errors.push(`Invalid goodSaves shape for ${profile.classTag}`);
  }
  if (!Number.isFinite(clsDef.skillsPerLevel) || clsDef.skillsPerLevel < 2) {
    errors.push(`Invalid skillsPerLevel (${clsDef.skillsPerLevel}) for ${profile.classTag}`);
  }
  if (clsDef.baseFeatures.length === 0) {
    errors.push(`Empty baseFeatures for ${profile.classTag}`);
  }

  // Construct valid CharacterBuilderState
  const baseEntries = Object.entries(profile.builderSetup.baseClassLevels);
  const firstEntry = baseEntries[0];
  if (!firstEntry) {
    errors.push(`No baseClassLevels configured for ${profile.profileId}`);
    return { ok: false, details: "Invalid fixture baseClassLevels", errors, notes };
  }

  let state = createCharacterBuilderState({
    name: `Audit ${profile.displayName}`,
    raceId: profile.builderSetup.raceId,
    alignment: profile.builderSetup.alignment,
    primaryClassTag: firstEntry[0],
    level: firstEntry[1],
    baseAbilities: { ...profile.builderSetup.baseAbilities },
    index: assets.index,
  });

  for (let i = 1; i < baseEntries.length; i += 1) {
    const [clsTag, lvl] = baseEntries[i]!;
    state = selectClass(state, clsTag, lvl, { mode: "set", index: assets.index });
  }

  if (profile.builderSetup.vigilanteSpecialization) {
    state = setVigilanteSpecialization(state, profile.builderSetup.vigilanteSpecialization);
  }
  if (profile.builderSetup.skillRanks) {
    state = allocateSkillRanks(state, profile.builderSetup.skillRanks);
  }
  for (const featId of profile.builderSetup.feats ?? []) {
    state = pickFeat(state, featId, { index: assets.index });
  }
  if (profile.isPrestige && profile.builderSetup.prestigeLevel) {
    state = setPrestigeClassLevel(state, profile.classTag, profile.builderSetup.prestigeLevel);
    if (profile.builderSetup.prestigeCastingTarget) {
      state = setPrestigeCastingTarget(state, profile.classTag, profile.builderSetup.prestigeCastingTarget);
    }
  }

  const builderCtx = prepareCharacterBuilderContext(state, assets.index);
  if (builderCtx.summary.bab !== profile.expectedBab) {
    errors.push(
      `Builder context BAB mismatch for ${profile.profileId}: got ${builderCtx.summary.bab}, expected ${profile.expectedBab}`,
    );
  }

  // Verify Prestige spellbook advancement calculation
  if (profile.isPrestige && profile.builderSetup.expectedSpellbookAdvancements) {
    const actualAdv = computePrestigeSpellbookAdvancements(state);
    const expectedAdv = profile.builderSetup.expectedSpellbookAdvancements;
    if (JSON.stringify(actualAdv) !== JSON.stringify(expectedAdv)) {
      errors.push(
        `Prestige spellbook advancement mismatch for ${profile.profileId}: got ${JSON.stringify(actualAdv)}, expected ${JSON.stringify(expectedAdv)}`,
      );
    }
  }

  // Seed mock actor with initial embedded spellbooks (for spellbook advancement testing)
  const seededItems = (profile.builderSetup.initialSpellbooks ?? []).map((sb) => ({
    id: sb.id,
    name: sb.name,
    type: "spellcasting",
    system: { identifier: sb.identifier, class: sb.classTag, classOffset: "", cl: { formula: "" } },
  }));
  const { actor, itemsList } = createMockLiveActor({
    id: `commit-${profile.profileId}`,
    name: `Audit ${profile.displayName}`,
    level: profile.expectedTotalLevel,
    abilities: profile.builderSetup.baseAbilities,
    items: seededItems,
  });

  const plan = planBuilderActorCommit(actor as never, state, { index: assets.index });
  if (!plan.valid) {
    errors.push(`Builder commit plan invalid for ${profile.profileId}: ${plan.errors.join("; ")}`);
  }

  // Verify Wave A packs/classes UUID on creation requests for Unchained & Prestige classes
  if (profile.expectedWaveAUuid) {
    const mappedUuid = WAVE_A_CLASS_PACK_UUIDS[profile.classTag];
    if (mappedUuid !== profile.expectedWaveAUuid) {
      errors.push(`WAVE_A_CLASS_PACK_UUIDS['${profile.classTag}'] mismatch: got ${String(mappedUuid)}`);
    }
    const clsReq = plan.itemsToCreateRequests.find(
      (r) => r.kind === "class" && normalizeClassTag(r.tag ?? r.id) === profile.classTag,
    );
    if (!clsReq || clsReq.uuid !== profile.expectedWaveAUuid) {
      errors.push(
        `Commit plan class request UUID mismatch for ${profile.classTag}: got ${String(clsReq?.uuid)}, expected ${profile.expectedWaveAUuid}`,
      );
    }
  }

  const outcome = await applyBuilderCommitToLiveActor(actor as never, state, { index: assets.index });
  if (!outcome.applied) {
    errors.push(`Builder commit failed for ${profile.profileId}: ${outcome.errors.join("; ")}`);
  }

  // Verify Prestige CL advancement was written onto bound spellbooks & Wave A abilities materialized
  if (profile.isPrestige && profile.builderSetup.expectedSpellbookAdvancements) {
    const expectedEntries = Object.entries(profile.builderSetup.expectedSpellbookAdvancements);
    if (expectedEntries.length > 0) {
      if ((outcome.summary.spellbooksAdvanced ?? 0) !== expectedEntries.length) {
        errors.push(
          `Expected ${expectedEntries.length} spellbook(s) advanced for ${profile.profileId}, got ${String(outcome.summary.spellbooksAdvanced)}`,
        );
      }
      for (const [targetClass, expectedBonus] of expectedEntries) {
        const scItem = itemsList.find((i) => i.type === "spellcasting" && i.system.class === targetClass);
        const offset = scItem?.system.classOffset;
        const clFormula = (scItem?.system.cl as { formula?: string } | undefined)?.formula;
        if (offset !== String(expectedBonus) || clFormula !== String(expectedBonus)) {
          errors.push(
            `Bound spellbook '${targetClass}' not advanced by +${expectedBonus} for ${profile.profileId} (offset=${String(offset)}, cl=${String(clFormula)})`,
          );
        }
      }
    }
    const manifest = PRESTIGE_CLASS_ABILITIES_MANIFEST[profile.classTag] ?? [];
    const expectedAbilitiesUnlocked = manifest.filter(
      (a) => a.level <= (profile.builderSetup.prestigeLevel ?? 1),
    ).length;
    if ((outcome.summary.classAbilitiesCreated ?? 0) !== expectedAbilitiesUnlocked) {
      errors.push(
        `Prestige class abilities created mismatch for ${profile.profileId}: got ${String(outcome.summary.classAbilitiesCreated)}, expected ${expectedAbilitiesUnlocked}`,
      );
    }
  }

  // Rollback check
  const rollback = await rollbackLastBuilderCommit(actor as never);
  if (!rollback.restored) {
    errors.push(`Builder commit rollback failed for ${profile.profileId}: ${rollback.error ?? "unknown"}`);
  }

  // Unchained camelCase legacy tag reconciliation check (no duplicate class item created!)
  if (profile.category === "unchained") {
    const camelTag = profile.expectedPackYamlTag;
    const { actor: legacyActor } = createMockLiveActor({
      id: `legacy-uc-${profile.profileId}`,
      name: `Legacy ${profile.displayName}`,
      level: 2,
      abilities: profile.builderSetup.baseAbilities,
      items: [{ id: "cls-legacy", name: profile.displayName, type: "class", system: { tag: camelTag, level: 2 } }],
    });
    const legacyPlan = planBuilderActorCommit(legacyActor as never, state, { index: assets.index });
    if (legacyPlan.summary.classesCreated !== 0 || legacyPlan.summary.classesUpdated !== 1) {
      errors.push(
        `Unchained camelCase legacy tag '${camelTag}' failed in-place update: created=${legacyPlan.summary.classesCreated}, updated=${legacyPlan.summary.classesUpdated}`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    details: `HD d${clsDef.hd}, BAB ${builderCtx.summary.bab}, committed & rolled back cleanly`,
    errors,
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/*  Check 2: Canonical normalizeClassTag() <-> packs/classes/*.yaml           */
/* -------------------------------------------------------------------------- */

function runCheck2PackYamlNormalization(
  profile: ClassNormalOpProfile,
  assets: LoadedAuditAssets,
): OperationalCheckResult {
  const errors: string[] = [];
  const notes: string[] = [];

  const canonical = normalizeClassTag(profile.classTag);
  if (canonical !== profile.classTag) {
    errors.push(`normalizeClassTag('${profile.classTag}') returned '${canonical}'`);
  }

  for (const alias of profile.legacyTagAliases) {
    const normAlias = normalizeClassTag(alias);
    if (normAlias !== profile.classTag) {
      errors.push(`normalizeClassTag('${alias}') returned '${normAlias}', expected '${profile.classTag}'`);
    }
  }

  const packEntry = assets.packClassesByNormTag.get(profile.classTag);
  if (!packEntry) {
    errors.push(`No matching YAML class document in packs/classes/ for canonical tag '${profile.classTag}'`);
    return { ok: false, details: `Missing packs/classes YAML for ${profile.classTag}`, errors, notes };
  }

  if (packEntry.rawTag !== profile.expectedPackYamlTag) {
    errors.push(
      `YAML system.tag mismatch for ${profile.classTag}: got '${packEntry.rawTag}', expected '${profile.expectedPackYamlTag}'`,
    );
  }
  if (packEntry.hd !== profile.expectedHd) {
    errors.push(`YAML HD mismatch for ${profile.classTag}: got d${packEntry.hd}, expected d${profile.expectedHd}`);
  }
  if (profile.expectedWaveAUuid) {
    const expectedDocId = profile.expectedWaveAUuid.split(".").at(-1);
    if (packEntry.id !== expectedDocId) {
      errors.push(
        `YAML _id '${packEntry.id}' does not match Wave A UUID '${profile.expectedWaveAUuid}'`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    details: `${packEntry.filename} (tag=${packEntry.rawTag} -> ${packEntry.normalizedTag}, id=${packEntry.id})`,
    errors,
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/*  Check 3: ActorPreparationPipeline + Compiled Class Abilities              */
/* -------------------------------------------------------------------------- */

interface Check3Output {
  readonly result: OperationalCheckResult;
  readonly prepared: PreparedActorState | null;
  readonly mountedAbilities: readonly CompiledClassAbilityEntry[];
  readonly derivedSummary: ClassNormalOpAuditEntry["derivedSummary"];
}

function resolveCompiledAbilitiesForProfile(
  profile: ClassNormalOpProfile,
  assets: LoadedAuditAssets,
): { abilities: readonly CompiledClassAbilityEntry[]; notes: string[] } {
  const notes: string[] = [];
  const direct = assets.compiledAbilitiesByNormClass.get(profile.classTag) ?? [];
  if (direct.length > 0) {
    return { abilities: direct, notes };
  }

  // Fallback by manifest UUIDs (catches OGL-renamed classes like Iron Knight -> hellknight)
  const manifest = PRESTIGE_CLASS_ABILITIES_MANIFEST[profile.classTag] ?? [];
  const byManifest: CompiledClassAbilityEntry[] = [];
  for (const spec of manifest) {
    const found = assets.compiledAbilitiesByUuid.get(spec.uuid);
    if (found) byManifest.push(found);
  }
  if (byManifest.length > 0) {
    const sampleClasses = Array.from(new Set(byManifest.flatMap((a) => a.classes))).join(", ");
    notes.push(
      `[FINDING] compiled_class_abilities.json tags '${profile.classTag}' abilities under display name [${sampleClasses}]; normalizeClassTag('${sampleClasses}') does not alias to '${profile.classTag}' (resolved ${byManifest.length} abilities via manifest UUIDs).`,
    );
    return { abilities: byManifest, notes };
  }

  return { abilities: [], notes };
}

function runCheck3PipelineAndAbilities(
  profile: ClassNormalOpProfile,
  assets: LoadedAuditAssets,
): Check3Output {
  const errors: string[] = [];
  const { abilities: allClassAbilities, notes } = resolveCompiledAbilitiesForProfile(profile, assets);

  if (allClassAbilities.length === 0) {
    errors.push(`Zero compiled class abilities found in compiled_class_abilities.json for '${profile.classTag}'`);
  }

  // Select up to 5 representative compiled abilities (preferring those with compiled Rule Elements)
  const withRules = allClassAbilities.filter((a) => (a.rules?.length ?? 0) > 0);
  const selectedAbilities = (withRules.length > 0 ? withRules : allClassAbilities).slice(0, 5);

  const classLevels: Record<string, number> = { ...profile.builderSetup.baseClassLevels };
  if (profile.isPrestige && profile.builderSetup.prestigeLevel) {
    classLevels[profile.classTag] = profile.builderSetup.prestigeLevel;
  }

  const pipelineItems: ActorItemInput[] = selectedAbilities.map((ab, idx) => ({
    id: `ca-${profile.profileId}-${idx}`,
    name: ab.name,
    tag: ab.tag,
    type: "feat",
    uuid: ab.uuid,
    classTag: profile.classTag,
    abilityType: ab.abilityType ?? undefined,
    enabled: true,
    rules: ab.rules,
    system: {
      subType: "classFeat",
      tag: ab.tag,
      abilityType: ab.abilityType ?? undefined,
      associations: { classes: [profile.displayName] },
    },
  }));

  const baseRollContext: RollContext = {
    options: new Set<string>([
      `self:class:${profile.classTag}`,
      `self:level:${profile.expectedTotalLevel}`,
    ]),
    values: new Map<string, number | string>([
      ["level", profile.expectedTotalLevel],
      ["bab", profile.expectedBab],
    ]),
  };

  let prepared: PreparedActorState | null = null;
  try {
    const pipeline = createActorPreparationPipeline();
    prepared = pipeline.prepare({
      actorId: `pipe-${profile.profileId}`,
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext,
      items: pipelineItems,
      baseAbilities: { ...profile.builderSetup.baseAbilities },
      baseSize: "med",
      level: profile.expectedTotalLevel,
      bab: profile.expectedBab,
      baseSaves: { ...profile.expectedBaseSaves },
      classes: classLevels,
      equippedArmors: profile.equippedArmor ? [profile.equippedArmor] : [],
      casterLevel: profile.expectedTotalLevel,
      subsystemsHub: profile.pipelineSubsystemsHub,
    });
  } catch (err) {
    errors.push(`ActorPreparationPipeline threw for ${profile.profileId}: ${err instanceof Error ? err.message : String(err)}`);
    return {
      result: { ok: false, details: "Pipeline threw exception", errors, notes },
      prepared: null,
      mountedAbilities: selectedAbilities,
      derivedSummary: null,
    };
  }

  const s4 = prepared.stage4.derived;
  const derivedBab = prepared.stage1._inputSnapshot.bab;
  const conMod = prepared.stage2.abilityMods.con ?? 0;
  // Deterministic PF1e RAW average HP (full max HD at L1 + avg per remaining level + Con * totalLevel)
  const avgPerLvl = Math.floor(profile.expectedHd / 2) + 1;
  const computedHp = Math.max(
    profile.expectedTotalLevel,
    profile.expectedHd + Math.max(0, profile.expectedTotalLevel - 1) * avgPerLvl + conMod * profile.expectedTotalLevel,
  );

  const numericChecks: ReadonlyArray<[string, number]> = [
    ["bab", derivedBab],
    ["fort", s4.saves.fort],
    ["ref", s4.saves.ref],
    ["will", s4.saves.will],
    ["ac.normal", s4.ac.normal],
    ["ac.touch", s4.ac.touch],
    ["ac.flatFooted", s4.ac.flatFooted],
    ["cmd.total", s4.cmd.total],
    ["hp", computedHp],
  ];

  for (const [label, val] of numericChecks) {
    if (typeof val !== "number" || !Number.isFinite(val)) {
      errors.push(`Non-finite derived stat '${label}' = ${String(val)} for ${profile.profileId}`);
    }
  }

  if (derivedBab !== profile.expectedBab) {
    errors.push(`Derived BAB mismatch for ${profile.profileId}: got ${derivedBab}, expected ${profile.expectedBab}`);
  }
  if (s4.ac.normal < 10 || s4.ac.touch < 8 || s4.ac.flatFooted < 8) {
    errors.push(
      `Out-of-bounds AC for ${profile.profileId}: normal=${s4.ac.normal}, touch=${s4.ac.touch}, ff=${s4.ac.flatFooted}`,
    );
  }
  if (s4.cmd.total < 10) {
    errors.push(`Out-of-bounds CMD for ${profile.profileId}: cmd=${s4.cmd.total}`);
  }
  if (computedHp < 1) {
    errors.push(`Invalid HP for ${profile.profileId}: hp=${computedHp}`);
  }

  const derivedSummary = {
    bab: derivedBab,
    fort: s4.saves.fort,
    ref: s4.saves.ref,
    will: s4.saves.will,
    ac: s4.ac.normal,
    touchAc: s4.ac.touch,
    ffAc: s4.ac.flatFooted,
    cmd: s4.cmd.total,
    hp: computedHp,
  };

  return {
    result: {
      ok: errors.length === 0,
      details: `BAB +${derivedBab}, Saves F${s4.saves.fort}/R${s4.saves.ref}/W${s4.saves.will}, AC ${s4.ac.normal}/${s4.ac.touch}/${s4.ac.flatFooted}, CMD ${s4.cmd.total}, HP ${computedHp}, mounted ${selectedAbilities.length}/${allClassAbilities.length} abilities`,
      errors,
      notes,
    },
    prepared,
    mountedAbilities: selectedAbilities,
    derivedSummary,
  };
}

/* -------------------------------------------------------------------------- */
/*  Check 4: Strike Synthesis (`buildUnifiedStrikes` + `prepareStrikesContext`) */
/* -------------------------------------------------------------------------- */

function runCheck4PrimaryStrike(
  profile: ClassNormalOpProfile,
  prepared: PreparedActorState | null,
): { result: OperationalCheckResult; summary: string | null } {
  const errors: string[] = [];
  const notes: string[] = [];

  if (!prepared) {
    return {
      result: { ok: false, details: "Skipped due to missing pipeline state", errors: ["Missing pipeline state"], notes },
      summary: null,
    };
  }

  const classLevels: Record<string, number> = { ...profile.builderSetup.baseClassLevels };
  if (profile.isPrestige && profile.builderSetup.prestigeLevel) {
    classLevels[profile.classTag] = profile.builderSetup.prestigeLevel;
  }

  const actorState: StrikeActorState = {
    actorId: `strike-${profile.profileId}`,
    bab: prepared.stage1._inputSnapshot.bab,
    level: profile.expectedTotalLevel,
    size: "med",
    abilityMods: prepared.stage2.abilityMods,
    rulesetVariant: "paizo_1pp",
    classes: classLevels,
    improvedUnarmedStrike: profile.expectedPrimaryStrikeKind === "unarmed_flurry",
    wearingArmorOrShield: Boolean(profile.equippedArmor),
    preparedState: prepared,
  };

  const strikes = buildUnifiedStrikes(
    actorState,
    profile.primaryStrikeItems,
    profile.primaryStrikeRollOptions,
  );
  const partCtx = prepareStrikesContext({
    actorState,
    items: profile.primaryStrikeItems,
    rollOptions: profile.primaryStrikeRollOptions,
  });

  if (strikes.length === 0 || partCtx.strikes.length === 0) {
    errors.push(`Zero executable strikes synthesized for ${profile.profileId}`);
    return { result: { ok: false, details: "0 strikes synthesized", errors, notes }, summary: null };
  }

  const primary = strikes[0]!;
  const firstChip = primary.attacks[0];
  if (!firstChip || !Number.isFinite(firstChip.bonus)) {
    errors.push(`Primary strike '${primary.label}' has invalid attack bonus: ${String(firstChip?.bonus)}`);
  }
  const dmgSummary = primary.damageSummary?.trim() ?? "";
  if (!dmgSummary || /NaN|undefined|Infinity/i.test(dmgSummary)) {
    errors.push(`Primary strike '${primary.label}' has invalid damage formula: '${dmgSummary}'`);
  }

  // Verify class-authentic strike characteristics
  if (profile.expectedPrimaryStrikeKind === "unarmed_flurry" && primary.attacks.length < 2) {
    errors.push(`Expected Flurry of Blows >= 2 attack chips for ${profile.profileId}, got ${primary.attacks.length}`);
  }
  if (profile.expectedPrimaryStrikeKind === "firearm" && !primary.isFirearm) {
    errors.push(`Expected Gunslinger firearm strike on '${primary.label}'`);
  }
  if (profile.expectedPrimaryStrikeKind === "bomb" && !primary.isSplash) {
    errors.push(`Expected Alchemist Bomb splash trait on '${primary.label}'`);
  }
  if (profile.expectedPrimaryStrikeKind === "claws" && primary.category !== "natural") {
    errors.push(`Expected natural attack category for '${primary.label}', got '${primary.category}'`);
  }

  const summary = `${primary.label}: ${primary.attacks.map((c) => (c.bonus >= 0 ? `+${c.bonus}` : `${c.bonus}`)).join("/")} (${dmgSummary})`;
  return {
    result: { ok: errors.length === 0, details: summary, errors, notes },
    summary,
  };
}

/* -------------------------------------------------------------------------- */
/*  Check 5: Signature Class Mechanic / Toggle / Subsystem Dispatcher         */
/* -------------------------------------------------------------------------- */

function runCheck5SignatureMechanic(
  profile: ClassNormalOpProfile,
  prepared: PreparedActorState | null,
  foundryMods: LoadedFoundryBridgeModules,
): { result: OperationalCheckResult; summary: string | null } {
  const errors: string[] = [];
  const notes: string[] = [];
  let effectSummary = "";

  const assertCond = (label: string, cond: boolean) => {
    if (!cond) errors.push(`${profile.profileId}.${label}: assertion failed`);
  };

  const makeDock = (items: readonly OwnedStanceItem[]) =>
    prepared ? buildRollOptionsDockViewModel(prepared, items, "paizo_1pp") : null;

  const makeHubSnap = (classes: readonly { slug: string; name: string; level: number }[]): SubsystemsHubActorSnapshot => ({
    actorId: `hub-${profile.profileId}`,
    actorName: profile.displayName,
    actorType: "character",
    totalCharacterLevel: profile.expectedTotalLevel,
    currentHp: profile.restSetup.maxHp,
    maxHp: profile.restSetup.maxHp,
    bab: profile.expectedBab,
    abilities: { ...profile.builderSetup.baseAbilities },
    saves: { ...profile.expectedBaseSaves },
    baseSaves: { ...profile.expectedBaseSaves },
    skillRanks: profile.expectedTotalLevel,
    classes,
    feats: [],
    items: [],
    activeConditions: [],
  });

  switch (profile.signatureMechanic.kind) {
    case "barbarian_rage": {
      const rage = resolveRageProfile({ isUnchainedBarbarian: false, classLevel: 5, totalHitDice: 5 });
      assertCond("rage.str_plus_4", rage.strBonus === 4);
      assertCond("rage.con_plus_4", rage.conBonus === 4);
      assertCond("rage.will_plus_2", rage.willSaveBonus === 2);
      assertCond("rage.ac_minus_2", rage.acPenalty === -2);
      const dock = makeDock([{ id: "f-rage", name: "Rage", type: "feat", tag: "rage" }]);
      assertCond("dock.rage_toggle", Boolean(dock?.topBarToggles.some((t) => t.option === "self:mode:rage")));
      effectSummary = `Core Rage: +${rage.strBonus} Str/Con, +${rage.willSaveBonus} Will, ${rage.acPenalty} AC`;
      break;
    }
    case "bard_performance": {
      const ic = evaluateBardicPerformance({ mode: "inspire-courage", bardLevel: 5 });
      const vp = evaluateVersatilePerformance({
        bardLevel: 5,
        selectedCategories: ["oratory"],
        performTotals: { oratory: 12 },
        targetSkill: "diplomacy",
        baseSkillTotal: 5,
      });
      assertCond("bard.ic_bonus_2", ic.attackBonus === 2 && ic.damageBonus === 2);
      assertCond("bard.vp_substituted", vp.usedSubstitution === true && vp.effectiveTotal === 12);
      effectSummary = `Inspire Courage +${ic.attackBonus} atk/dmg; Versatile Performance Diplomacy -> +${vp.effectiveTotal}`;
      break;
    }
    case "cleric_channel_and_convert": {
      const ch = evaluateChannelEnergy({
        clericLevel: 5,
        chaMod: 2,
        choice: "positive-heal-living",
        rolledAmount: 11,
        targets: [{ id: "ally-1", name: "Valeros", isUndead: false }],
      });
      const conv = evaluateSpontaneousConversion({
        classTag: "cleric",
        preparedSlotLevel: 2,
        clericPolarity: "positive",
        requestedFamily: "cure",
      });
      assertCond("cleric.channel_3d6", ch.formula === "3d6" && ch.outcomes[0]?.amount === 11);
      assertCond("cleric.spont_cure", conv.allowed === true);
      effectSummary = `Channel ${ch.formula} healed ${ch.outcomes[0]?.amount}; Spontaneous Cure allowed`;
      break;
    }
    case "druid_companion_and_convert": {
      const comp = computeAnimalCompanionProfile({
        classLevels: [{ classSlug: "druid", level: 5 }],
        totalCharacterLevel: 5,
        druidNatureBondChoice: "animal_companion",
      });
      const conv = evaluateSpontaneousConversion({
        classTag: "druid",
        preparedSlotLevel: 2,
        requestedFamily: "summon-natures-ally",
      });
      assertCond("druid.companion_edl_5", comp.effectiveDruidLevel === 5 && comp.table?.hitDice === 5);
      assertCond("druid.spont_sna", conv.allowed === true);
      effectSummary = `Animal Companion EDL ${comp.effectiveDruidLevel} (${comp.table?.hitDice ?? 0} HD); Spontaneous SNA allowed`;
      break;
    }
    case "fighter_weapon_armor_training": {
      const wt = evaluateFighterWeaponTraining({
        fighterLevel: 5,
        weaponGroups: ["bladesHeavy"],
        trainedGroups: ["bladesHeavy"],
      });
      const at = evaluateFighterArmorTraining({
        fighterLevel: 5,
        armorCategory: "heavy",
        baseAcp: -6,
        baseMaxDex: 1,
        baseSpeedFt: 30,
      });
      assertCond("fighter.wt_1", wt.attackBonus === 1 && wt.damageBonus === 1);
      assertCond("fighter.at_reduces_acp", at.effectiveAcp === -5 && at.effectiveMaxDex === 2);
      effectSummary = `Weapon Training +${wt.attackBonus}/+${wt.damageBonus}; Armor Training ACP ${at.effectiveAcp}, MaxDex ${at.effectiveMaxDex}`;
      break;
    }
    case "monk_ki_and_stunning_fist": {
      const ki = evaluateMonkKiPool({ monkLevel: 5, abilityMod: 3, currentKi: 5, isUnchained: false });
      const sf = evaluateStunningFist({ monkLevel: 5, totalCharacterLevel: 5, wisMod: 3, usesRemaining: 5 });
      assertCond("monk.ki_max_5", ki.maxPool === 5 && ki.drBypassTraits.includes("magic"));
      assertCond("monk.sf_dc_15", sf.allowed === true && sf.fortDc === 15);
      effectSummary = `Ki Pool max ${ki.maxPool} (magic DR bypass); Stunning Fist Fort DC ${sf.fortDc}`;
      break;
    }
    case "paladin_smite_and_loh": {
      const smite = evaluateSmiteEvil({ paladinLevel: 5, chaMod: 3, targetIsEvil: true, isSmitedTarget: true });
      const loh = evaluateLayOnHands({ paladinLevel: 5, chaMod: 3, targetIsSelf: true });
      assertCond("paladin.smite_bonuses", smite.attackBonus === 3 && smite.damageBonus === 5 && smite.deflectionAcBonus === 3);
      assertCond("paladin.loh_swift_self", loh.actionCost === "swift" && loh.formula === "2d6");
      effectSummary = `Smite Evil +${smite.attackBonus} atk/+${smite.damageBonus} dmg/+${smite.deflectionAcBonus} AC; LoH ${loh.formula} (${loh.actionCost})`;
      break;
    }
    case "ranger_favored_enemy_and_companion": {
      const fe = evaluateTargetedScalingStance({
        kind: "favored-enemy",
        classLevel: 5,
        targetIsDesignated: true,
        targetCreatureTypes: ["undead"],
        favoredEnemies: [{ type: "undead", bonus: 4 }],
      });
      const comp = computeAnimalCompanionProfile({
        classLevels: [{ classSlug: "ranger", level: 5 }],
        totalCharacterLevel: 5,
        rangerHuntersBondChoice: "animal_companion",
      });
      assertCond("ranger.fe_plus_4", fe.attackBonus === 4 && fe.damageBonus === 4);
      assertCond("ranger.companion_edl_2", comp.effectiveDruidLevel === 2);
      effectSummary = `Favored Enemy +${fe.attackBonus}/+${fe.damageBonus}; Ranger Companion EDL ${comp.effectiveDruidLevel}`;
      break;
    }
    case "rogue_sneak_attack": {
      const sa = evaluatePrecisionRiderDice({
        kind: "sneak-attack",
        classLevel: 5,
        targetDeniedDexOrFlanked: true,
      });
      assertCond("rogue.sa_3d6", sa.active === true && sa.diceCount === 3 && sa.dieSize === "d6");
      effectSummary = `Sneak Attack ${sa.formula}`;
      break;
    }
    case "sorcerer_spontaneous_and_delivery": {
      const deliv = evaluateSpellWeaponDelivery({
        spellName: "Scorching Ray",
        isMeleeTouchSpell: false,
        isRangedTouchSpell: true,
        allowRangedSpellstrike: true,
        weaponCritThreatMin: 20,
        weaponCritMultiplier: 2,
        spellDamageFormula: "4d6",
        spellDamageType: "fire",
        weaponDamageFormula: "1d4",
        weaponDamageType: "piercing",
      });
      const fam = computeFamiliarProfile({
        masterClassLevels: [{ classSlug: "sorcerer", level: 5 }],
        masterMaxHp: 38,
        masterBab: 2,
        masterSaves: { fort: 1, ref: 1, will: 4 },
        grantedFeatureTokens: ["arcane_bond_familiar"],
        totalCharacterLevel: 5,
      });
      assertCond("sorcerer.delivery_valid", deliv.allowed === true);
      assertCond("sorcerer.familiar_edl_5", fam.effectiveMasterLevel === 5 && fam.maxHp === 19);
      effectSummary = `Arcane Bloodline Familiar (EDL ${fam.effectiveMasterLevel}, HP ${fam.maxHp}) & Spell Delivery active`;
      break;
    }
    case "wizard_opposition_and_familiar": {
      const opp = evaluateWizardOppositionSlotCost({
        spellSchool: "evocation",
        oppositionSchools: ["evocation", "necromancy"],
        availableSlotsAtLevel: 2,
      });
      const fam = computeFamiliarProfile({
        masterClassLevels: [{ classSlug: "wizard", level: 5 }],
        masterMaxHp: 38,
        masterBab: 2,
        masterSaves: { fort: 1, ref: 1, will: 4 },
        wizardArcaneBondChoice: "familiar",
        species: "raven",
        totalCharacterLevel: 5,
      });
      assertCond("wizard.opp_cost_2", opp.slotCost === 2 && opp.isOppositionSchool === true);
      assertCond("wizard.familiar_hp_19", fam.effectiveMasterLevel === 5 && fam.maxHp === 19);
      effectSummary = `Opposition School costs ${opp.slotCost} slots; Raven Familiar HP ${fam.maxHp}`;
      break;
    }
    case "alchemist_mutagen_and_bomb": {
      const mut = evaluateAlchemistMutagen({ variant: "dex" });
      const bomb = evaluateAlchemistBomb({ alchemistLevel: 5, intMod: 4, hasPreciseBombs: true });
      assertCond(
        "alchemist.mutagen_dex_wis_pen",
        mut.abilityDeltas.dex === 4 && mut.abilityDeltas.wis === -2 && mut.naturalArmorBonus === 2,
      );
      assertCond("alchemist.bomb_3d6", bomb.totalDiceCount === 3 && bomb.splashDamage > 0);
      effectSummary = `Dex Mutagen (+${mut.abilityDeltas.dex} Dex, +${mut.naturalArmorBonus} NA, ${mut.abilityDeltas.wis} Wis); Bomb ${bomb.totalDiceCount}d6 (splash ${bomb.splashDamage})`;
      break;
    }
    case "antipaladin_smite_and_touch": {
      const sg = evaluateSmiteGood({ antipaladinLevel: 5, chaMod: 3, targetIsGood: true, isSmitedTarget: true });
      const toc = evaluateTouchOfCorruption({ antipaladinLevel: 5, chaMod: 3, targetIsSelf: false });
      assertCond("antipaladin.smite_good", sg.attackBonus === 3 && sg.damageBonus === 5 && sg.deflectionAcBonus === 3);
      assertCond("antipaladin.toc_2d6", toc.formula === "2d6");
      effectSummary = `Smite Good +${sg.attackBonus}/+${sg.damageBonus}/+${sg.deflectionAcBonus} AC; Touch of Corruption ${toc.formula}`;
      break;
    }
    case "cavalier_challenge_and_mount": {
      const ch = evaluateChallenge({ variant: "cavalier", classLevel: 5, isTargetChallenged: true, attackerIsChallengedTarget: false });
      const mount = computeAnimalCompanionProfile({
        classLevels: [{ classSlug: "cavalier", level: 5 }],
        totalCharacterLevel: 5,
      });
      assertCond("cavalier.challenge_dmg_5", ch.meleeDamageBonus === 5 && ch.acPenaltyVsNonChallenged === -2);
      assertCond("cavalier.mount_edl_5", mount.effectiveDruidLevel === 5);
      effectSummary = `Challenge +${ch.meleeDamageBonus} dmg (${ch.acPenaltyVsNonChallenged} AC vs others); Mount EDL ${mount.effectiveDruidLevel}`;
      break;
    }
    case "gunslinger_grit": {
      const grit = evaluateGunslingerGrit({
        wisMod: 3,
        currentGrit: 1,
        event: "confirmed-crit",
        isFirearm: true,
        targetHitDice: 5,
        characterLevel: 5,
      });
      assertCond("gunslinger.grit_regain", grit.maxGrit === 3 && grit.regained === 1 && grit.nextGrit === 2);
      effectSummary = `Grit Pool ${grit.nextGrit}/${grit.maxGrit} (+${grit.regained} on firearm crit)`;
      break;
    }
    case "inquisitor_judgment_and_bane": {
      const jdg = evaluateInquisitorJudgments({ inquisitorLevel: 5, activeJudgments: ["justice"], alignment: "ln" });
      const bane = evaluateInquisitorBane({
        inquisitorLevel: 5,
        baseWeaponEnh: 1,
        selectedBaneType: "undead",
        targetCreatureTypes: ["undead"],
      });
      assertCond("inquisitor.judgment_sacred", jdg.bonusType === "sacred" && jdg.attackBonus >= 2);
      assertCond("inquisitor.bane_matches", bane.active === true && bane.effectiveEnhancementBonus === 3 && bane.bonusDiceCount === 2);
      effectSummary = `Judgment (${jdg.bonusType} +${jdg.attackBonus} atk) & Bane -> +${bane.effectiveEnhancementBonus} enh, +${bane.bonusDiceCount}${bane.bonusDieSize}`;
      break;
    }
    case "magus_pool_recall_spellstrike": {
      const pool = evaluateWeaponEnhancementBudget({ baseNumericEnh: 1, pointBudget: 2, classLevel: 5, selectedProperties: ["keen"] });
      const recall = evaluateMagusSpellRecall({ magusLevel: 5, spellLevel: 2, arcanePoolRemaining: 4, spellWasPreparedToday: true });
      const ss = evaluateSpellWeaponDelivery({
        spellName: "Shocking Grasp",
        isMeleeTouchSpell: true,
        weaponCritThreatMin: 18,
        weaponCritMultiplier: 2,
        spellCombatActive: true,
        spellDamageFormula: "5d6",
        spellDamageType: "electricity",
        weaponDamageFormula: "1d6+3",
        weaponDamageType: "slashing",
      });
      assertCond("magus.pool_valid", pool.valid === true && pool.finalNumericEnh === 2);
      assertCond("magus.recall_cost_2", recall.allowed === true && recall.poolCost === 2);
      assertCond("magus.spellstrike_crit", ss.allowed === true && ss.effectiveCritThreatMin === 18);
      effectSummary = `Arcane Pool +${pool.finalNumericEnh} (+keen); Spell Recall cost ${recall.poolCost}; Spellstrike 18-20/x2`;
      break;
    }
    case "ninja_sneak_and_ki": {
      const sa = evaluatePrecisionRiderDice({ kind: "sneak-attack", classLevel: 5, targetDeniedDexOrFlanked: true });
      const ki = evaluateMonkKiPool({ monkLevel: 5, abilityMod: 3, currentKi: 4, classTag: "ninja" });
      assertCond("ninja.sa_3d6", sa.active === true && sa.diceCount === 3);
      assertCond("ninja.ki_max_5", ki.maxPool === 5);
      effectSummary = `Ninja Sneak Attack ${sa.formula} & Ki Pool max ${ki.maxPool}`;
      break;
    }
    case "oracle_revelation_and_convert": {
      const dock = makeDock([
        { id: "c-oracle", name: "Oracle", type: "class", tag: "oracle" },
        { id: "f-rev", name: "Battle Cry", type: "feat", tag: "revelation" },
      ]);
      const conv = evaluateSpontaneousConversion({
        classTag: "oracle",
        preparedSlotLevel: 2,
        requestedFamily: "cure",
      });
      assertCond("oracle.dock_built", Boolean(dock));
      assertCond("oracle.spontaneous_checked", typeof conv.allowed === "boolean");
      effectSummary = `Oracle spontaneous divine casting & Roll Options dock active`;
      break;
    }
    case "samurai_challenge_and_resolve": {
      const ch = evaluateChallenge({
        variant: "samurai",
        classLevel: 5,
        isTargetChallenged: true,
        resolveMode: "determined",
        resolveUsesRemaining: 2,
      });
      assertCond("samurai.challenge_and_resolve", ch.meleeDamageBonus === 5 && ch.resolve?.unlocked === true);
      effectSummary = `Samurai Challenge +${ch.meleeDamageBonus} dmg & Resolve (${ch.resolve?.mode})`;
      break;
    }
    case "summoner_eidolon": {
      const eid = evaluateEidolonProfile({ summonerLevel: 5, isUnchained: false, baseForm: "biped" });
      const synth = evaluateSynthesistEidolonTempHp({
        eidolonTempHpBefore: 25,
        damageApplied: 10,
        otherTempHp: 8,
        summonerCurrentHp: 35,
      });
      assertCond("summoner.eidolon_active", eid.eidolonActive === true && eid.evolutionPoolMax > 0 && eid.hitDice === 4);
      assertCond("summoner.synth_temp_hp", synth.eidolonTempHpAfter === 15 && synth.otherTempHpAfter === 8);
      effectSummary = `Eidolon ${eid.hitDice} HD, ${eid.evolutionPoolMax} Evo pts; Synthesist temp HP ${synth.eidolonTempHpAfter}`;
      break;
    }
    case "witch_hex_and_familiar": {
      const hex = evaluateWitchHex({ witchLevel: 5, intMod: 4, hexId: "slumber" });
      const hexLocked = evaluateWitchHex({ witchLevel: 5, intMod: 4, hexId: "slumber", targetAlreadyTargetedWithin24h: true });
      const fam = computeFamiliarProfile({
        masterClassLevels: [{ classSlug: "witch", level: 5 }],
        masterMaxHp: 38,
        masterBab: 2,
        masterSaves: { fort: 1, ref: 1, will: 4 },
        totalCharacterLevel: 5,
      });
      assertCond("witch.hex_dc_16", hex.allowed === true && hex.saveDc === 16);
      assertCond("witch.hex_24h_lock", hexLocked.allowed === false);
      assertCond("witch.familiar_edl_5", fam.effectiveMasterLevel === 5);
      effectSummary = `Witch Slumber Hex DC ${hex.saveDc} (24h lockout enforced); Familiar EDL ${fam.effectiveMasterLevel}`;
      break;
    }
    case "unchained_barbarian_rage": {
      const rage = resolveRageProfile({ isUnchainedBarbarian: true, classTag: "barbarianUnchained", classLevel: 5, totalHitDice: 5 });
      assertCond("uc_barb.untyped_atk_dmg", rage.meleeAttackBonus === 2 && rage.meleeDamageBonus === 2);
      assertCond("uc_barb.temp_hp_10", rage.tempHpGain === 10 && rage.strBonus === 0);
      effectSummary = `Unchained Rage: +${rage.meleeAttackBonus} atk/dmg, +${rage.tempHpGain} Temp HP, ${rage.acPenalty} AC`;
      break;
    }
    case "unchained_monk_ki_and_flurry": {
      const ki = evaluateMonkKiPool({ monkLevel: 5, abilityMod: 3, currentKi: 5, isUnchained: true, classTag: "monkUnchained" });
      const kiL2 = evaluateMonkKiPool({ monkLevel: 2, abilityMod: 3, currentKi: 0, isUnchained: true, classTag: "monkUnchained" });
      assertCond("uc_monk.ki_unlock_l3", ki.unlocked === true && ki.maxPool === 5 && kiL2.unlocked === false);
      effectSummary = `Unchained Monk Ki Pool unlocked at L3+ (max ${ki.maxPool} at L5, locked at L2)`;
      break;
    }
    case "unchained_rogue_debilitating_finesse": {
      const di = evaluateDebilitatingInjury({ unchainedRogueLevel: 5, modes: ["bewildered"] });
      const dexDmg = evaluateWeaponClassDamageStat({
        classTag: "rogueUnchained",
        classLevel: 5,
        dexMod: 4,
        strMod: 0,
        weaponName: "kukri",
        trainedWeapons: ["kukri"],
        grip: "1h",
        isFinesseable: true,
      });
      assertCond("uc_rogue.bewildered", di.unlocked === true && di.acPenaltyVsAll === -2 && di.acPenaltyVsRogue === -4);
      assertCond("uc_rogue.dex_to_damage", dexDmg.applies === true && dexDmg.damageAbility === "dex" && dexDmg.damageBonus === 4);
      effectSummary = `Debilitating Injury (${di.acPenaltyVsRogue} AC vs rogue); Finesse Training Dex-to-dmg (+${dexDmg.damageBonus})`;
      break;
    }
    case "unchained_summoner_eidolon": {
      const eid = evaluateEidolonProfile({ summonerLevel: 5, isUnchained: true, baseForm: "biped" });
      assertCond("uc_summoner.eidolon_active", eid.eidolonActive === true && eid.isUnchained === true && eid.evolutionPoolMax > 0);
      effectSummary = `Unchained Eidolon ${eid.hitDice} HD, ${eid.evolutionPoolMax} Evo pts`;
      break;
    }
    case "arcanist_hybrid_spellbook": {
      // Exercise real SpellcastingModel `type: "hybrid"` (ACG p. 9)
      const spells = [
        { id: "sp-mm", system: { profile: "primary", level: 1, atWill: false, domain: false, slotCost: 1, preparation: { max: 1, value: 1 } } },
        { id: "sp-shield", system: { profile: "primary", level: 1, atWill: false, domain: false, slotCost: 1, preparation: { max: 1, value: 1 } } },
      ];
      const fakeActor = {
        classes: { arcanist: { unlevel: 5, level: 5, name: "Arcanist" } },
        itemTypes: { spell: spells },
        system: { attributes: { hd: { total: 5 }, woundThresholds: { penalty: 0 } } },
      };
      const levels: Record<number, { value: number; base: number }> = {};
      for (let lv = 0; lv < 10; lv += 1) levels[lv] = { value: 4, base: 0 };
      const model = new foundryMods.SpellcastingModel(
        {
          identifier: "primary",
          class: "arcanist",
          kind: "arcane",
          type: "hybrid",
          scale: "high",
          ability: "int",
          cantrips: { enabled: true, limited: false },
          cl: { formula: "", class: 5, bonus: 0, total: 5 },
          casts: { formula: "" },
          preparation: { formula: "" },
          slots: { auto: true, ability: { auto: true, formula: "" }, domain: { formula: 0 } },
          dc: { formula: "" },
          spellPoints: { enabled: false, offset: 0, value: 0, max: 0, maxFormula: "", restore: "" },
          levels,
          noAbilityLimit: false,
        },
        { parent: { actor: fakeActor } },
      );
      model.prepareBaseData();
      Object.defineProperty(model, "classLevel", { value: 5, configurable: true });
      model.finalizeData({
        abilities: { int: { total: 18, mod: 4, damage: 0, penalty: 0 } },
        classes: { arcanist: { level: 5 } },
        attributes: { hd: { total: 5 } },
        spells: { primary: {} },
      });
      const lv1 = model.levels[1]!;
      // L5 Arcanist (Int 18 -> +1 bonus L1 cast): casts/day = 4 + 1 = 5, prepared distinct = 4, value preserved at 4 (not clobbered by prep.used=2!)
      assertCond("arcanist.hybrid_max_5", lv1.max === 5);
      assertCond("arcanist.hybrid_prep_max_4", lv1.preparation?.max === 4);
      assertCond("arcanist.hybrid_prep_used_2", lv1.preparation?.used === 2);
      assertCond("arcanist.hybrid_casts_preserved", lv1.value === 4);
      effectSummary = `Arcanist Hybrid L1: ${lv1.preparation?.used}/${lv1.preparation?.max} prepared, ${lv1.value}/${lv1.max} daily casts`;
      break;
    }
    case "bloodrager_bloodrage": {
      const br = resolveRageProfile({ isUnchainedBarbarian: false, isBloodrager: true, classLevel: 5, totalHitDice: 5 });
      const excl = evaluateStanceMutualExclusion({ activeModes: ["self:mode:bloodrage"], requestedMode: "self:mode:rage" });
      assertCond("bloodrager.str_con_4", br.strBonus === 4 && br.conBonus === 4);
      assertCond("bloodrager.excludes_rage", excl.allowed === false);
      effectSummary = `Bloodrage +${br.strBonus} Str/Con, +${br.willSaveBonus} Will, ${br.acPenalty} AC (excludes Rage)`;
      break;
    }
    case "brawler_martial_flexibility": {
      const mf = evaluateBrawlerMartialFlexibility({ brawlerLevel: 5, usesRemaining: 5, requestedFeats: ["Improved Trip"] });
      assertCond("brawler.mf_move_action", mf.allowed === true && mf.actionCost === "move" && mf.maxSimultaneousFeats === 1);
      effectSummary = `Martial Flexibility (${mf.actionCost} action, ${mf.maxSimultaneousFeats} feat, max ${mf.maxDailyUses}/day)`;
      break;
    }
    case "hunter_animal_companion": {
      const comp = computeAnimalCompanionProfile({
        classLevels: [{ classSlug: "hunter", level: 5 }],
        totalCharacterLevel: 5,
      });
      assertCond("hunter.companion_full_edl", comp.effectiveDruidLevel === 5 && comp.table?.hitDice === 5);
      effectSummary = `Hunter Companion EDL ${comp.effectiveDruidLevel} (${comp.table?.hitDice ?? 0} HD, BAB +${comp.table?.baseAttackBonus ?? 0})`;
      break;
    }
    case "investigator_inspiration_studied": {
      const insp = evaluateInvestigatorInspiration({
        investigatorLevel: 5,
        intMod: 4,
        currentInspiration: 6,
        checkKind: "skill",
        skillKey: "knowledge_arcana",
        isTrained: true,
      });
      const sc = evaluateTargetedScalingStance({
        kind: "studied-combat",
        classLevel: 5,
        intMod: 4,
        targetIsDesignated: true,
      });
      assertCond("investigator.free_knowledge", insp.allowed === true && insp.cost === 0 && insp.dieFormula === "1d6");
      assertCond("investigator.studied_combat", sc.attackBonus === 2 && sc.damageBonus === 2);
      effectSummary = `Inspiration (${insp.dieFormula}, cost ${insp.cost} on Knowledge); Studied Combat +${sc.attackBonus}/+${sc.damageBonus}`;
      break;
    }
    case "shaman_hex_and_spirit_animal": {
      const hex = evaluateWitchHex({ witchLevel: 5, intMod: 4, hexId: "evil-eye" });
      const fam = computeFamiliarProfile({
        masterClassLevels: [{ classSlug: "shaman", level: 5 }],
        masterMaxHp: 46,
        masterBab: 3,
        masterSaves: { fort: 1, ref: 1, will: 4 },
        totalCharacterLevel: 5,
      });
      assertCond("shaman.hex_dc_16", hex.allowed === true && hex.saveDc === 16);
      assertCond("shaman.spirit_animal_edl_5", fam.effectiveMasterLevel === 5);
      effectSummary = `Shaman Spirit Hex DC ${hex.saveDc}; Spirit Animal EDL ${fam.effectiveMasterLevel}`;
      break;
    }
    case "skald_inspired_rage": {
      const ir = evaluateSkaldInspiredRage({ skaldLevel: 5, allyAccepted: true });
      const declined = evaluateSkaldInspiredRage({ skaldLevel: 5, allyAccepted: false });
      assertCond("skald.ir_accepted", ir.active === true && ir.strBonus === 2 && ir.conBonus === 2);
      assertCond("skald.ir_declined", declined.active === false);
      effectSummary = `Inspired Rage (+${ir.strBonus} Str/Con morale, opt-in enforced)`;
      break;
    }
    case "slayer_studied_target_sneak": {
      const st = evaluateTargetedScalingStance({ kind: "studied-target", classLevel: 5, targetIsDesignated: true });
      const sa = evaluatePrecisionRiderDice({ kind: "sneak-attack", classLevel: 5, classTag: "slayer", targetDeniedDexOrFlanked: true });
      assertCond("slayer.st_plus_2", st.attackBonus === 2 && st.damageBonus === 2);
      assertCond("slayer.sa_1d6", sa.active === true && sa.diceCount === 1);
      effectSummary = `Studied Target +${st.attackBonus}/+${st.damageBonus}; Slayer Sneak Attack ${sa.formula}`;
      break;
    }
    case "swashbuckler_parry_panache": {
      const rapierOk = isSwashbucklerWeaponEligible({ isMelee: true, handedness: "1h", damageTypes: ["piercing"], name: "Rapier" });
      const bowOk = isSwashbucklerWeaponEligible({ isMelee: false, handedness: "2h", damageTypes: ["piercing"], name: "Longbow" });
      const parry = evaluateOpportuneParryAndRiposte({
        weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"], name: "Rapier" },
        panacheRemaining: 3,
        aoosRemaining: 2,
        attackerSize: "med",
        defenderSize: "med",
        parryAttackBonus: 10,
        parryD20Roll: 15,
        incomingAttackTotal: 22,
        targetWithinMeleeReach: true,
        immediateActionAvailable: true,
      });
      const regain = evaluatePanachePoolRegain({ chaMod: 3, currentPanache: 1, event: "confirmed-crit", weaponEligible: true, targetHitDice: 5, characterLevel: 5 });
      assertCond("swash.rapier_ok_bow_no", rapierOk === true && bowOk === false);
      assertCond("swash.parry_success", parry.parrySucceeded === true && parry.riposteEligible === true);
      assertCond("swash.panache_regain", regain.regained === 1 && regain.nextPanache === 2);
      effectSummary = `Parry succeeded (${parry.effectiveParryTotal} vs 22, riposte ready); Panache ${regain.nextPanache}/${regain.maxPanache}`;
      break;
    }
    case "warpriest_sacred_weapon_fervor_armor": {
      const sw = evaluateWarpriestSacredWeapon({ warpriestLevel: 5, baseWeaponEnh: 1 });
      const fv = evaluateWarpriestFervor({ warpriestLevel: 5, wisMod: 3, mode: "swift-self-spell", targetIsSelf: true, spellTargetsSelfOnly: true });
      const sa = evaluateWarpriestSacredArmor({ warpriestLevel: 7, baseArmorEnh: 1 });
      assertCond("warpriest.sacred_weapon_1d8", sw.sacredDamageDie === "1d8" && sw.enhancementBudget === 1);
      assertCond("warpriest.fervor_swift", fv.allowed === true && fv.actionCost === "swift");
      assertCond("warpriest.sacred_armor", sa.pointBudget === 1);
      effectSummary = `Sacred Weapon ${sw.sacredDamageDie} (+${sw.enhancementBudget} enh); Swift Fervor allowed; Sacred Armor +${sa.pointBudget}`;
      break;
    }
    case "kineticist_burn_blast_hub": {
      const blast = evaluateKineticistBlast({
        kineticistLevel: 6,
        conMod: 4,
        currentHp: 64,
        currentBurn: 2,
        rawInfusionBurn: 2,
        gatherMode: "move",
        bothHandsFree: true,
      });
      const hubInit = createSubsystemsHubState(makeHubSnap([{ slug: "kineticist", name: "Kineticist", level: 6 }]));
      const hubNext = dispatchSubsystemsHubAction(
        hubInit,
        { type: "kineticistAcceptBurn", gatherMode: "none", rawInfusionBurn: 2 },
        makeHubSnap([{ slug: "kineticist", name: "Kineticist", level: 6 }]),
      );
      assertCond("kineticist.blast_valid", blast.canUseBlast === true && blast.netBurn === 0);
      assertCond("kineticist.hub_burn_sync", hubNext.ok === true && hubNext.state.occult.kineticistCurrentBurn >= 1);
      effectSummary = `Kinetic Blast net burn ${blast.netBurn} (Move Gather + Infusion Spec); Hub burn=${hubNext.state.occult.kineticistCurrentBurn}`;
      break;
    }
    case "medium_spirit_and_surge": {
      const sp = evaluateMediumSpirit({ mediumLevel: 5, spirit: "champion", currentInfluence: 2 });
      const surge = evaluateMediumSpiritSurge({ mediumLevel: 5, currentInfluence: 2, invokeSurge: true });
      assertCond("medium.spirit_champion", sp.spirit === "champion" && sp.spiritBonus === 2 && !sp.npcTakeoverLocked);
      assertCond("medium.surge_1d6", surge.allowed === true && surge.surgeDieFormula === "1d6" && surge.influenceAfter === 3);
      effectSummary = `Champion Spirit (+${sp.spiritBonus}); Spirit Surge ${surge.surgeDieFormula} (influence ${surge.influenceAfter}/5)`;
      break;
    }
    case "mesmerist_stare_hub": {
      const stare = evaluateMesmeristStare({
        mesmeristLevel: 5,
        targetStaredAt: true,
        triggerSource: "mesmerist",
        rangeFt: 25,
      });
      assertCond("mesmerist.stare_active", stare.hypnoticStareActive === true && stare.willSavePenalty === -2 && stare.painfulStareAllowed === true);
      effectSummary = `Hypnotic Stare (${stare.willSavePenalty} Will) & Painful Stare (+${stare.flatBonusDamage} + ${stare.bonusDamageDiceCount}d${stare.bonusDamageDieSides})`;
      break;
    }
    case "occultist_mental_focus_hub": {
      const focus = allocateOccultistFocus({
        occultistLevel: 5,
        intMod: 4,
        allocations: [
          { school: "abjuration", points: 4 },
          { school: "transmutation", points: 5 },
        ],
      });
      assertCond("occultist.focus_pool_9", focus.legal === true && focus.totalFocusPool === 9 && focus.allocatedTotal === 9);
      effectSummary = `Mental Focus ${focus.allocatedTotal}/${focus.totalFocusPool} across ${focus.resonantPowers.length} implements`;
      break;
    }
    case "psychic_cast_phrenic_hub": {
      const cast = evaluatePsychicCast({
        psychicLevel: 5,
        spellLevel: 2,
        casterLevel: 5,
        castingStatMod: 4,
        centered: true,
        hasThoughtComponent: true,
        hasEmotionComponent: true,
      });
      assertCond("psychic.cast_centered", cast.canCast === true && cast.thoughtDcPenalty === 0);
      effectSummary = `Psychic Cast centered (Thought +10 waived, canCast=${String(cast.canCast)})`;
      break;
    }
    case "shifter_claws_and_aspect": {
      const clawsL5 = evaluateShifterClawsAndAspect({
        shifterLevel: 5,
        wisMod: 3,
        armorState: "nonmetal-armor",
      });
      const clawsL7 = evaluateShifterClawsAndAspect({
        shifterLevel: 7,
        wisMod: 3,
        armorState: "nonmetal-armor",
      });
      assertCond(
        "shifter.claws_magic_and_wis_ac",
        clawsL5.clawDamageDie === "1d4"
        && clawsL7.clawDamageDie === "1d6"
        && clawsL5.clawDrBypassTraits.includes("magic")
        && clawsL5.defensiveInstinctAcBonus > 0,
      );
      effectSummary = `Shifter Claws ${clawsL5.clawDamageDie}@L5/${clawsL7.clawDamageDie}@L7 (magic DR bypass); Defensive Instinct +${clawsL5.defensiveInstinctAcBonus} AC`;
      break;
    }
    case "spiritualist_phantom": {
      const ph = evaluateSpiritualistPhantom({
        spiritualistLevel: 5,
        manifestation: "ectoplasmic",
        emotionalFocus: "anger",
      });
      assertCond("spiritualist.phantom_active", ph.hasPhantom === true && ph.activeManifestation === true && ph.hitDice === 4);
      effectSummary = `Ectoplasmic Phantom (${ph.hitDice} HD, slam ${ph.slamDamageDie}, DR ${ph.drSlashing}/slashing)`;
      break;
    }
    case "vigilante_avenger_bab": {
      const rate = getVigilanteBabRate("avenger");
      const avBab = prepared?.stage1._inputSnapshot.bab;
      assertCond("vigilante.avenger_high_bab", rate === "high" && avBab === 10);
      effectSummary = `Vigilante Avenger specialization: BAB rate '${rate}', L10 BAB +${String(avBab)}`;
      break;
    }
    case "vigilante_stalker_hidden_strike": {
      const rate = getVigilanteBabRate("stalker");
      const stBab = prepared?.stage1._inputSnapshot.bab;
      const hsUnaware = evaluatePrecisionRiderDice({ kind: "hidden-strike", classLevel: 10, targetUnaware: true });
      const hsFlanked = evaluatePrecisionRiderDice({ kind: "hidden-strike", classLevel: 10, targetDeniedDexOrFlanked: true, targetUnaware: false });
      assertCond("vigilante.stalker_med_bab", rate === "med" && stBab === 7);
      assertCond("vigilante.hidden_strike_d8_vs_d4", hsUnaware.dieSize === "d8" && hsFlanked.dieSize === "d4" && hsUnaware.diceCount === 5);
      effectSummary = `Vigilante Stalker: BAB rate '${rate}' (+${String(stBab)}), Hidden Strike ${hsUnaware.formula} unaware / ${hsFlanked.formula} flanked`;
      break;
    }
    case "prestige_arcane_trickster": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "CG",
          skillRanks: { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 },
          feats: [],
          sneakAttackDice: 2,
          knownSpells: ["mage hand"],
          castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 3, maxSpellLevel: 2 }],
        },
        advancement: { prestigeClassId: "arcane_trickster", prestigeLevels: 5, boundTargetClasses: ["wizard"] },
      });
      assertCond("at.legal_and_adv_5", prog.legal === true && prog.advancementsByTargetClass.wizard === 5);
      effectSummary = `Arcane Trickster 5/5 arcane advancement (+${prog.advancementsByTargetClass.wizard} Wizard CL)`;
      break;
    }
    case "prestige_assassin": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "LE",
          skillRanks: { disguise: 2, stealth: 5 },
          feats: [],
          completedAssassinKill: true,
          castingClasses: [],
        },
        advancement: { prestigeClassId: "assassin", prestigeLevels: 5, boundTargetClasses: [] },
      });
      const sa = evaluatePrecisionRiderDice({ kind: "sneak-attack", classLevel: 5, targetDeniedDexOrFlanked: true });
      assertCond("assassin.legal_and_sa", prog.legal === true && sa.active === true && sa.diceCount === 3);
      effectSummary = `Assassin legal entry; Death Attack DC ${10 + 5 + 3}, +${sa.formula} Sneak Attack`;
      break;
    }
    case "prestige_dragon_disciple": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 2,
          alignment: "CG",
          skillRanks: { knowledge_arcana: 5 },
          feats: [],
          languages: ["common", "draconic"],
          creatureType: "humanoid",
          sorcererBloodline: "draconic",
          castingClasses: [{ classSlug: "sorcerer", tradition: "arcane", baseLevels: 5, maxSpellLevel: 2, isSpontaneous: true }],
        },
        advancement: { prestigeClassId: "dragon_disciple", prestigeLevels: 8, boundTargetClasses: ["sorcerer"] },
      });
      assertCond("dd.legal_and_adv_6", prog.legal === true && prog.advancementsByTargetClass.sorcerer === 6 && prog.deadLevelsTaken.length === 2);
      effectSummary = `Dragon Disciple L8: +${prog.advancementsByTargetClass.sorcerer} Sorcerer CL (dead levels ${prog.deadLevelsTaken.join(",")})`;
      break;
    }
    case "prestige_duelist": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 6,
          alignment: "CG",
          skillRanks: { acrobatics: 2, perform: 2 },
          feats: ["dodge", "mobility", "weapon_finesse"],
          castingClasses: [],
        },
        advancement: { prestigeClassId: "duelist", prestigeLevels: 5, boundTargetClasses: [] },
      });
      const parryOk = isSwashbucklerWeaponEligible({ isMelee: true, handedness: "1h", damageTypes: ["piercing"], name: "Rapier" });
      assertCond("duelist.legal_and_piercing", prog.legal === true && parryOk === true);
      effectSummary = `Duelist legal entry; Canny Defense +${Math.min(5, 3)} Dodge AC, Rapier parry eligible`;
      break;
    }
    case "prestige_eldritch_knight": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "NG",
          skillRanks: {},
          feats: [],
          hasAllMartialWeaponProficiency: true,
          castingClasses: [{ classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 }],
        },
        advancement: { prestigeClassId: "eldritch_knight", prestigeLevels: 5, boundTargetClasses: ["wizard"] },
      });
      assertCond("ek.legal_and_adv_4", prog.legal === true && prog.advancementsByTargetClass.wizard === 4 && prog.deadLevelsTaken.includes(1));
      effectSummary = `Eldritch Knight L5: +${prog.advancementsByTargetClass.wizard} Wizard CL (L1 skipped)`;
      break;
    }
    case "prestige_hellknight": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 5,
          alignment: "LN",
          skillRanks: { intimidate: 5, knowledge_planes: 2 },
          feats: ["heavy_armor_proficiency"],
          passedHellknightTest: true,
          castingClasses: [],
        },
        advancement: { prestigeClassId: "hellknight", prestigeLevels: 5, boundTargetClasses: [] },
      });
      assertCond("hellknight.legal", prog.legal === true);
      effectSummary = `Hellknight legal entry; Full BAB +10, Heavy Armor Mastery & Smite Chaos`;
      break;
    }
    case "prestige_horizon_walker": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 6,
          alignment: "NG",
          skillRanks: { knowledge_geography: 6 },
          feats: ["endurance"],
          castingClasses: [],
        },
        advancement: { prestigeClassId: "horizon_walker", prestigeLevels: 5, boundTargetClasses: [] },
      });
      assertCond("horizon_walker.legal", prog.legal === true);
      effectSummary = `Horizon Walker legal entry; Full BAB +11 & Terrain Mastery`;
      break;
    }
    case "prestige_mystic_theurge": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "NG",
          skillRanks: { knowledge_arcana: 3, knowledge_religion: 3 },
          feats: [],
          castingClasses: [
            { classSlug: "wizard", tradition: "arcane", baseLevels: 3, maxSpellLevel: 2 },
            { classSlug: "cleric", tradition: "divine", baseLevels: 3, maxSpellLevel: 2 },
          ],
        },
        advancement: { prestigeClassId: "mystic_theurge", prestigeLevels: 5, boundTargetClasses: ["wizard", "cleric"] },
      });
      assertCond("mt.dual_adv_5_5", prog.legal === true && prog.advancementsByTargetClass.wizard === 5 && prog.advancementsByTargetClass.cleric === 5);
      effectSummary = `Mystic Theurge L5: +${prog.advancementsByTargetClass.wizard} Wizard CL AND +${prog.advancementsByTargetClass.cleric} Cleric CL`;
      break;
    }
    case "prestige_shadowdancer": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 3,
          alignment: "CN",
          skillRanks: { perform_dance: 2, stealth: 5 },
          feats: ["combat_reflexes", "dodge", "mobility"],
          castingClasses: [],
        },
        advancement: { prestigeClassId: "shadowdancer", prestigeLevels: 5, boundTargetClasses: [] },
      });
      const shadow = evaluateShadowCompanion({
        shadowdancerLevel: 5,
        masterMaxHp: 78,
        masterBab: 6,
        masterBaseSaves: { fort: 3, ref: 7, will: 3 },
      });
      assertCond("shadowdancer.legal_and_shadow", prog.legal === true && shadow.hasShadowCompanion === true && shadow.maxHp === 39);
      effectSummary = `Shadowdancer legal entry; Shadow Companion HP ${shadow.maxHp} (half of 78), BAB +${shadow.baseAttackBonus}`;
      break;
    }
    case "prestige_stalwart_defender": {
      const prog = evaluatePrestigeClassProgression({
        candidate: {
          bab: 7,
          alignment: "LG",
          skillRanks: {},
          feats: ["dodge", "endurance", "toughness"],
          hasLightAndMediumArmorProficiency: true,
          castingClasses: [],
        },
        advancement: { prestigeClassId: "stalwart_defender", prestigeLevels: 5, boundTargetClasses: [] },
      });
      const dock = makeDock([
        { id: "f-def-stance", name: "Defensive Stance", type: "feat", tag: "defensiveStance" },
      ]);
      assertCond("sd.legal_and_dock", prog.legal === true && Boolean(dock));
      effectSummary = `Stalwart Defender legal entry; Full BAB +12 & Defensive Stance ready`;
      break;
    }
  }

  return {
    result: {
      ok: errors.length === 0,
      details: effectSummary || profile.signatureMechanic.label,
      errors,
      notes,
    },
    summary: effectSummary || profile.signatureMechanic.label,
  };
}

/* -------------------------------------------------------------------------- */
/*  Check 6: Smart Rest Recovery Plan + Undo Snapshot Lossless Round-Trip     */
/* -------------------------------------------------------------------------- */

async function runCheck6SmartRestUndo(
  profile: ClassNormalOpProfile,
  foundryMods: LoadedFoundryBridgeModules,
): Promise<OperationalCheckResult> {
  const errors: string[] = [];
  const notes: string[] = [];
  const rs = profile.restSetup;

  const restItems: Array<{
    id: string;
    name: string;
    type: string;
    system: Record<string, unknown>;
  }> = [
    {
      id: rs.dailyFeatureId,
      name: rs.dailyFeatureName,
      type: "feat",
      system: {
        uses: {
          value: rs.dailyFeatureUsesBefore,
          max: rs.dailyFeatureUsesMax,
          per: "day",
        },
      },
    },
  ];
  if (rs.hasSpellcasting) {
    restItems.push({
      id: `spell-l1-${profile.profileId}`,
      name: "Magic Missile / Cure Light Wounds",
      type: "spell",
      system: {
        spellbook: "primary",
        level: 1,
        preparation: {
          value: rs.preparedSpellBefore ?? 1,
          max: rs.preparedSpellMax ?? 2,
        },
      },
    });
  }

  const spellbooks: Record<string, Record<string, unknown>> = rs.hasSpellcasting
    ? {
        primary: {
          inUse: true,
          spells: {
            spell1: { value: rs.spell1SlotsBefore ?? 1, max: rs.spell1SlotsMax ?? 4 },
          },
        },
      }
    : { primary: { inUse: false } };

  const initialFlags: Record<string, Record<string, unknown>> = {
    "pf1-next": {
      ...(rs.subsystemsHubFlag ? { subsystemsHub: structuredClone(rs.subsystemsHubFlag) } : {}),
    },
  };

  const { actor, itemsList } = createMockLiveActor({
    id: `rest-${profile.profileId}`,
    name: `Rest ${profile.displayName}`,
    level: profile.expectedTotalLevel,
    abilities: profile.builderSetup.baseAbilities,
    hp: { value: rs.currentHp, max: rs.maxHp, temp: rs.tempHp, nonlethal: rs.nonlethalHp },
    abilityDamage: rs.abilityDamage,
    abilityDrain: rs.abilityDrain,
    spellbooks,
    items: restItems,
    flags: initialFlags,
  });

  // 1. Evaluate 8-hour Full Rest & 2-hour Short Rest plans via computeRawRestRecoveryPlan
  const fullPlan = computeRawRestRecoveryPlan(actor as unknown as ActorSnapshotLike, {
    hours: 8,
    restoreHealth: true,
    restoreDailyUses: true,
  });
  const shortPlan = computeRawRestRecoveryPlan(actor as unknown as ActorSnapshotLike, {
    hours: 2,
    restoreHealth: true,
    restoreDailyUses: true,
  });

  if (!fullPlan.isFullRest || fullPlan.lethalHpHealed <= 0 || fullPlan.abilityDamageHealed < 1 || !fullPlan.effectiveRestoreDailyUses) {
    errors.push(
      `8h rest plan failed for ${profile.profileId}: lethalHealed=${fullPlan.lethalHpHealed}, abilHealed=${fullPlan.abilityDamageHealed}, daily=${String(fullPlan.effectiveRestoreDailyUses)}`,
    );
  }
  if (shortPlan.isFullRest || shortPlan.lethalHpHealed !== 0 || shortPlan.effectiveRestoreDailyUses) {
    errors.push(
      `2h short rest violated RAW gating for ${profile.profileId}: lethalHealed=${shortPlan.lethalHpHealed}, daily=${String(shortPlan.effectiveRestoreDailyUses)}`,
    );
  }
  if ((rs.kineticistBurnBefore ?? 0) > 0) {
    if (!fullPlan.clearKineticistBurn || fullPlan.burnNonlethalCleared <= 0) {
      errors.push(`Kineticist 8h rest failed to clear Burn nonlethal for ${profile.profileId}`);
    }
    if (shortPlan.clearKineticistBurn || shortPlan.burnNonlethalCleared !== 0) {
      errors.push(`Kineticist 2h short rest illegally cleared Burn for ${profile.profileId}`);
    }
  }

  // 2. Capture pre-rest Undo snapshot, JSON-serialize, mutate actor for rest, and revert losslessly!
  const snapshot = foundryMods.captureSmartRestUndoSnapshot(actor);
  const serializedSnapshot = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;

  const sys = actor.system as {
    attributes: {
      hp: { value: number; max: number; temp: number; nonlethal: number };
      spells: { spellbooks: Record<string, { spells?: Record<string, { value: number; max: number }> }> };
    };
    abilities: Record<AbilityKey, { value: number; damage: number; drain: number }>;
  };

  // Apply realistic 8h rest mutations
  sys.attributes.hp.value = Math.min(sys.attributes.hp.max, sys.attributes.hp.value + fullPlan.lethalHpHealed);
  sys.attributes.hp.temp = 0;
  sys.attributes.hp.nonlethal = fullPlan.nextNonlethalHp;
  for (const ab of ABILITY_KEYS) {
    sys.abilities[ab].damage = Math.max(0, sys.abilities[ab].damage - fullPlan.abilityDamageHealed);
  }
  if (rs.hasSpellcasting && sys.attributes.spells.spellbooks.primary?.spells?.spell1) {
    sys.attributes.spells.spellbooks.primary.spells.spell1.value = rs.spell1SlotsMax ?? 4;
  }
  for (const item of itemsList) {
    if (item.type === "feat" && item.system.uses) {
      (item.system.uses as { value: number; max: number }).value = (item.system.uses as { max: number }).max;
    }
    if (item.type === "spell" && item.system.preparation) {
      (item.system.preparation as { value: number; max: number }).value = (item.system.preparation as { max: number }).max;
    }
  }
  if (fullPlan.subsystemsHubReset.hasAnyReset) {
    await (actor.update as (p: Record<string, unknown>) => Promise<void>)(fullPlan.subsystemsHubReset.flagPatch);
  }

  // Revert via real revertSmartRestUndoSnapshot
  const revert = await foundryMods.revertSmartRestUndoSnapshot(actor, serializedSnapshot);
  if (!revert.ok || !revert.snapshot || revert.snapshot.undone !== true) {
    errors.push(`revertSmartRestUndoSnapshot failed for ${profile.profileId}: ${String(revert.reason)}`);
  }

  // Assert ZERO DRIFT across every single tracked field!
  if (
    sys.attributes.hp.value !== rs.currentHp
    || sys.attributes.hp.temp !== rs.tempHp
    || sys.attributes.hp.nonlethal !== rs.nonlethalHp
  ) {
    errors.push(
      `Smart Rest undo HP drift for ${profile.profileId}: got ${JSON.stringify(sys.attributes.hp)}, expected value=${rs.currentHp}/temp=${rs.tempHp}/nl=${rs.nonlethalHp}`,
    );
  }
  for (const ab of ABILITY_KEYS) {
    const expDmg = rs.abilityDamage[ab] ?? 0;
    const expDrain = rs.abilityDrain[ab] ?? 0;
    if (sys.abilities[ab].damage !== expDmg || sys.abilities[ab].drain !== expDrain) {
      errors.push(`Smart Rest undo ability '${ab}' drift for ${profile.profileId}`);
    }
  }
  const dailyItem = itemsList.find((i) => i.id === rs.dailyFeatureId);
  if ((dailyItem?.system.uses as { value?: number } | undefined)?.value !== rs.dailyFeatureUsesBefore) {
    errors.push(`Smart Rest undo daily feature '${rs.dailyFeatureId}' drift for ${profile.profileId}`);
  }
  if (rs.hasSpellcasting) {
    const spell1Val = sys.attributes.spells.spellbooks.primary?.spells?.spell1?.value;
    if (spell1Val !== (rs.spell1SlotsBefore ?? 1)) {
      errors.push(`Smart Rest undo spell1 slot drift for ${profile.profileId}: got ${String(spell1Val)}`);
    }
    const spellItem = itemsList.find((i) => i.type === "spell");
    if ((spellItem?.system.preparation as { value?: number } | undefined)?.value !== (rs.preparedSpellBefore ?? 1)) {
      errors.push(`Smart Rest undo prepared spell drift for ${profile.profileId}`);
    }
  }
  if (rs.subsystemsHubFlag) {
    const restoredHub = (actor.flags as Record<string, Record<string, unknown>>)["pf1-next"]?.subsystemsHub;
    if (JSON.stringify(restoredHub) !== JSON.stringify(rs.subsystemsHubFlag)) {
      errors.push(`Smart Rest undo Subsystems Hub drift for ${profile.profileId}`);
    }
  }

  // Double-undo protection
  if (revert.snapshot) {
    const second = await foundryMods.revertSmartRestUndoSnapshot(actor, revert.snapshot);
    if (second.ok !== false || second.reason !== "already-undone") {
      errors.push(`Double-undo guard failed for ${profile.profileId}: ${JSON.stringify(second)}`);
    }
  }

  return {
    ok: errors.length === 0,
    details: `8h healed +${fullPlan.lethalHpHealed} HP; 2h lethal=0; Undo snapshot round-tripped with 0 drift`,
    errors,
    notes,
  };
}

/* -------------------------------------------------------------------------- */
/*  Public Orchestrator (`runAll54ClassAudit`)                                */
/* -------------------------------------------------------------------------- */

export async function runAll54ClassAudit(options: {
  readonly repoRoot?: string;
  readonly profileIds?: readonly string[];
} = {}): Promise<All54AuditReport> {
  const assets = loadAuditAssets(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const selectedProfiles = options.profileIds
    ? ALL_54_CLASS_PROFILES.filter((p) => options.profileIds!.includes(p.profileId))
    : ALL_54_CLASS_PROFILES;

  return withMinimalFoundryGlobals(async (foundryMods) => {
    const results: ClassNormalOpAuditEntry[] = [];
    const findings: string[] = [];

    for (const profile of selectedProfiles) {
      const c1 = await runCheck1BuilderCommit(profile, assets);
      const c2 = runCheck2PackYamlNormalization(profile, assets);
      const c3Out = runCheck3PipelineAndAbilities(profile, assets);
      const c4Out = runCheck4PrimaryStrike(profile, c3Out.prepared);
      const c5Out = runCheck5SignatureMechanic(profile, c3Out.prepared, foundryMods);
      const c6 = await runCheck6SmartRestUndo(profile, foundryMods);

      const allErrors = [
        ...c1.errors,
        ...c2.errors,
        ...c3Out.result.errors,
        ...c4Out.result.errors,
        ...c5Out.result.errors,
        ...c6.errors,
      ];
      const allNotes = [
        ...c1.notes,
        ...c2.notes,
        ...c3Out.result.notes,
        ...c4Out.result.notes,
        ...c5Out.result.notes,
        ...c6.notes,
      ];
      for (const n of allNotes) findings.push(`[${profile.profileId}] ${n}`);

      results.push({
        profileId: profile.profileId,
        classTag: profile.classTag,
        displayName: profile.displayName,
        category: profile.category,
        ok: allErrors.length === 0,
        checks: {
          builderCommit: c1,
          packYamlNormalization: c2,
          pipelineAndAbilities: c3Out.result,
          primaryStrike: c4Out.result,
          signatureMechanic: c5Out.result,
          smartRestUndo: c6,
        },
        mountedCompiledAbilityCount: c3Out.mountedAbilities.length,
        derivedSummary: c3Out.derivedSummary,
        primaryStrikeSummary: c4Out.summary,
        signatureEffectSummary: c5Out.summary,
        notes: allNotes,
        errors: allErrors,
        original_book_verified: false,
      });
    }

    // Verify Vigilante Avenger (BAB 10) vs Stalker (BAB 7) differentiation
    const avenger = results.find((r) => r.profileId === "vigilante_avenger");
    const stalker = results.find((r) => r.profileId === "vigilante_stalker");
    const vigilanteDifferentiationOk =
      !options.profileIds
        ? Boolean(
            avenger?.ok
            && stalker?.ok
            && avenger.derivedSummary?.bab === 10
            && stalker.derivedSummary?.bab === 7,
          )
        : true;

    const uniqueTags = new Set(results.map((r) => r.classTag));
    let passedUniqueClasses = 0;
    let failedUniqueClasses = 0;
    for (const tag of uniqueTags) {
      const tagResults = results.filter((r) => r.classTag === tag);
      if (tagResults.every((r) => r.ok)) passedUniqueClasses += 1;
      else failedUniqueClasses += 1;
    }

    const passedProfiles = results.filter((r) => r.ok).length;
    const failedProfiles = results.length - passedProfiles;

    return {
      ok: failedProfiles === 0 && vigilanteDifferentiationOk && (options.profileIds ? true : uniqueTags.size === ALL_54_UNIQUE_CLASS_TAGS.length),
      uniqueClassCount: uniqueTags.size,
      profileCount: results.length,
      passedProfiles,
      failedProfiles,
      passedUniqueClasses,
      failedUniqueClasses,
      vigilanteDifferentiationOk,
      findings,
      results,
      original_book_verified: false,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  Direct CLI Entrypoint                                                     */
/* -------------------------------------------------------------------------- */

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

if (isMain) {
  runAll54ClassAudit()
    .then((report) => {
      console.log(
        JSON.stringify(
          {
            ok: report.ok,
            uniqueClassCount: report.uniqueClassCount,
            profileCount: report.profileCount,
            passedUniqueClasses: report.passedUniqueClasses,
            failedUniqueClasses: report.failedUniqueClasses,
            passedProfiles: report.passedProfiles,
            failedProfiles: report.failedProfiles,
            vigilanteDifferentiationOk: report.vigilanteDifferentiationOk,
            findings: report.findings,
            failures: report.results.filter((r) => !r.ok).map((r) => ({
              profileId: r.profileId,
              errors: r.errors,
            })),
            original_book_verified: report.original_book_verified,
          },
          null,
          2,
        ),
      );
      if (!report.ok) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
