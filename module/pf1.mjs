/**
 * The core API provided by the system, available via the global `pf1`.
 *
 * @module
 */

// Imports for side effects
if (import.meta.env.DEV) {
  import("../css/dev-mode.css");
  import("@root/dev-mode.mjs");
}

import "@root/hmr.mjs";
import "@root/patch-core.mjs";
import "@root/compendium-directory.mjs";

// Import Modules
import { moduleToObject } from "@root/utils/internal.mjs";
import { initializeSocket } from "@root/socket.mjs";
import * as chatUtils from "@root/utils/chat.mjs";
import { initializeModuleIntegration } from "@root/modules.mjs";
import * as tours from "@root/tours.mjs";

// New API
import * as PF1 from "@root/config.mjs";
import * as PF1CONST from "@root/const.mjs";
import * as applications from "@root/applications/_module.mjs";
import * as documents from "@root/documents/_module.mjs";
import * as models from "@models/_module.mjs";
import * as chat from "@root/chat/_module.mjs";
import * as _canvas from "@root/canvas/_module.mjs";
import * as dice from "@dice/_module.mjs";
import * as calendar from "@root/calendar.mjs";
import * as components from "@root/components/_module.mjs";
import * as ux from "@root/ux/_module.mjs";
import * as utils from "@root/utils/_module.mjs";
import * as registry from "@root/registry/_module.mjs";
import * as migrations from "@root/migration/_module.mjs";

import { registerRedirects } from "./migration/migration-utils.mjs";

import "./pre-localization.mjs";

// Other
import "@root/hotbar.mjs";
import { initializeRegistries } from "@root/registries.mjs";
import { settings, registerSystemSettings } from "@root/settings.mjs";

// ESM exports, to be kept in sync with globalThis.pf1
export {
  settings,
  applications,
  _canvas as canvas,
  components,
  PF1 as config,
  PF1CONST as const,
  dice,
  documents,
  models,
  migrations,
  registry,
  tours,
  utils,
  ux,
  chat,
};

// eslint-disable-next-line unicorn/no-global-object-property-assignment
globalThis.pf1 = moduleToObject({
  settings,
  applications,
  canvas: _canvas,
  components,
  config: PF1,
  const: PF1CONST,
  dice,
  documents,
  models,
  migrations,
  registry,
  utils,
  ux,
  chat,
});

/* -------------------------------------------- */
/*  Foundry VTT Initialization                  */
/* -------------------------------------------- */
Hooks.once("init", function pf1Init() {
  console.log("PF1 | Initializing Pathfinder 1 System");

  if (import.meta.env.DEV) {
    pf1.devMode = true;
  }

  registerSystemSettings();

  registerRedirects();

  // Temp store
  Object.defineProperty(pf1, "_temp", {
    value: {},
    enumerable: false,
    writable: false,
  });

  // Global exports
  // eslint-disable-next-line unicorn/no-global-object-property-assignment
  globalThis.RollPF = dice.RollPF;

  // Record Configuration Values
  CONFIG.PF1 = pf1.config;

  // Extend chat log
  CONFIG.ui.chat = pf1.chat.ChatLogPF1;
  CONFIG.ChatMessage.popoutClass = pf1.chat.ChatPopoutPF1;

  // Extend items and actors directories
  CONFIG.ui.actors = pf1.applications.sidebar.ActorDirectoryPF;
  CONFIG.ui.items = pf1.applications.sidebar.ItemDirectoryPF;
  CONFIG.ui.combat = pf1.applications.sidebar.CombatTrackerPF;
  CONFIG.Item.collection = pf1.documents.collections.ItemsPF;

  // Register system singleton apps
  CONFIG.ui.pf1Help = pf1.applications.HelpBrowserPF;

  // Text Editor
  CONFIG.ux.TextEditor = pf1.ux.TextEditorPF1;

  // Canvas
  CONFIG.Canvas.layers.templates.layerClass = pf1.canvas.TemplateLayerPF;

  // Measured Template
  CONFIG.MeasuredTemplate.objectClass = pf1.canvas.MeasuredTemplatePF;
  CONFIG.MeasuredTemplate.defaults.originalAngle = CONFIG.MeasuredTemplate.defaults.angle;
  CONFIG.MeasuredTemplate.defaults.angle = 90; // PF1 uses 90 degree angles

  // Token
  CONFIG.Token.objectClass = pf1.canvas.TokenPF;
  CONFIG.Token.hudClass = pf1.canvas.TokenHUDPF;
  CONFIG.Token.documentClass = pf1.documents.TokenDocumentPF;

  // Actor
  CONFIG.Actor.documentClass = pf1.documents.ActorPF;
  CONFIG.Actor.defaultType = "character";

  Object.assign(CONFIG.Actor.dataModels, {
    character: pf1.models.actor.CharacterModel,
    npc: pf1.models.actor.NPCModel,
    haunt: pf1.models.actor.HauntModel,
    trap: pf1.models.actor.TrapModel,
    vehicle: pf1.models.actor.VehicleModel,
  });

  // Item
  CONFIG.Item.documentClass = pf1.documents.ItemPF;
  CONFIG.Item.defaultType = "feat";

  Object.assign(CONFIG.Item.dataModels, {
    class: pf1.models.item.ClassModel,
    race: pf1.models.item.RaceModel,
    feat: pf1.models.item.FeatModel,
    attack: pf1.models.item.AttackModel,
    spell: pf1.models.item.SpellModel,
    loot: pf1.models.item.LootModel,
    weapon: pf1.models.item.WeaponModel,
    equipment: pf1.models.item.EquipmentModel,
    implant: pf1.models.item.ImplantModel,
    consumable: pf1.models.item.ConsumableModel,
    container: pf1.models.item.ContainerModel,
    buff: pf1.models.item.BuffModel,
    ammo: pf1.models.item.AmmoModel,
  });

  // Active Effects
  CONFIG.ActiveEffect.documentClass = pf1.documents.ActiveEffectPF;
  Object.assign(CONFIG.ActiveEffect.dataModels, {
    base: pf1.models.ae.AEBaseModel,
    buff: pf1.models.ae.AEBuffModel,
  });

  // Combat
  CONFIG.Combat.documentClass = pf1.documents.CombatPF;
  CONFIG.Combatant.documentClass = pf1.documents.CombatantPF;

  // Chat
  CONFIG.ChatMessage.documentClass = pf1.documents.ChatMessagePF;

  Object.assign(CONFIG.ChatMessage.dataModels, {
    base: pf1.models.chat.BaseMessageModel,
    item: pf1.models.chat.ItemMessageModel,
    action: pf1.models.chat.ActionMessageModel,
    check: pf1.models.chat.CheckMessageModel,
    damage: pf1.models.chat.CheckMessageModel,
  });

  // Dice config
  CONFIG.Dice.rolls.unshift(pf1.dice.RollPF);
  CONFIG.Dice.rolls.push(pf1.dice.D20RollPF, pf1.dice.DamageRoll);

  /**
   * Add custom resolver for Take X
   * Requires upstream features to function right:
   * - https://github.com/foundryvtt/foundryvtt/issues/13174
   * - https://github.com/foundryvtt/foundryvtt/issues/13175
   * - https://github.com/foundryvtt/foundryvtt/issues/13176
   * - https://github.com/foundryvtt/foundryvtt/issues/13177
   */
  /*
  CONFIG.Dice.fulfillment.methods.takeX = {
    icon: '<i class="fa-solid fa-dice-d20"></i>',
    interactive: false,
    handler: (term) => result, // Requires access to the entire roll [core#13176]
  };
  */

  // Replace core terms to provide custom functionality
  CONFIG.Dice.termTypes.FunctionTerm = pf1.dice.terms.FunctionTermPF;
  CONFIG.Dice.termTypes.StringTerm = pf1.dice.terms.StringTermPF;

  // Roll functions
  for (const [key, fn] of Object.entries(pf1.utils.roll.functions)) {
    CONFIG.Dice.functions[key] = fn;
  }

  // Combat time progression
  CONFIG.time.roundTime = 6;

  // Low-Light Vision mixin
  CONFIG.AmbientLight.objectClass = _canvas.lowLightVision.LLVMixin(CONFIG.AmbientLight.objectClass);
  CONFIG.Token.objectClass = _canvas.lowLightVision.LLVMixin(CONFIG.Token.objectClass);

  pf1.utils.internal.setDefaultSceneScaling();

  // Preload Handlebars Templates
  utils.handlebars.preload();
  // Register helpers
  utils.handlebars.helpers.register();

  const { DocumentSheetConfig } = foundry.applications.apps;

  // Register sheet application classes
  for (const app of Object.values(applications.actor)) {
    if (!app.SHEET_CONFIG) continue;
    DocumentSheetConfig.registerSheet(Actor, "pf1", app, { ...app.SHEET_CONFIG });
  }

  for (const app of Object.values(applications.item)) {
    if (!app.SHEET_CONFIG) continue;
    const label = app.SHEET_CONFIG.label || `TYPES.Item.${app.SHEET_CONFIG.types[0]}`;
    DocumentSheetConfig.registerSheet(Item, "pf1", app, { ...app.SHEET_CONFIG, label });
  }

  DocumentSheetConfig.registerSheet(JournalEntryPage, "pf1", applications.journal.JournalTextPageSheetPF1, {
    types: ["text"],
    makeDefault: false,
    label: "PF1.Sheet.TextPage",
  });

  // Register detection modes
  for (const mode of Object.values(pf1.canvas.detectionModes)) {
    CONFIG.Canvas.detectionModes[mode.ID] = new mode({
      id: mode.ID,
      label: mode.LABEL,
      type: mode.DETECTION_TYPE ?? foundry.canvas.perception.DetectionMode.DETECTION_TYPES.SIGHT,
    });
  }

  // Register vision modes
  CONFIG.Canvas.visionModes.darkvision = pf1.canvas.visionModes.darkvision;

  // Initialize socket listener
  initializeSocket();

  // Initialize module integrations
  initializeModuleIntegration();

  // Initialize registries with initial/built-in data
  initializeRegistries();

  // Calculate conditions for world
  CONFIG.statusEffects = pf1.utils.init.getConditions();
  // Add special condition constants for senses
  CONFIG.specialStatusEffects.SWIM = "swim";
  CONFIG.specialStatusEffects.UNCONSCIOUS = "unconscious";
  CONFIG.specialStatusEffects.DEAD = "dead";

  // Register compendium browsers
  pf1.applications.compendiumBrowser.CompendiumBrowser.registerDefault();

  // Delay pack preparation after babele is ready if it is in use
  if (game.modules.get("babele")?.active && game.settings.get("pf1", "integration").babele)
    Hooks.once("babele.ready", preparePacks);
  else Hooks.once("ready", preparePacks);

  // Register token ruler
  CONFIG.Token.rulerClass = pf1.canvas.TokenRulerPF;

  const baseMovementCost = () => (cost) => cost;

  // Movement action details
  // Foundry defaults climb, crawl and jump to use double movement
  CONFIG.Token.movement.actions.climb.getCostFunction = baseMovementCost;
  CONFIG.Token.movement.actions.crawl.getCostFunction = baseMovementCost;
  CONFIG.Token.movement.actions.jump.getCostFunction = baseMovementCost;
  CONFIG.Token.movement.actions.forced = {
    icon: "fa-solid fa-wind",
    label: "TOKEN.MOVEMENT.ACTIONS.forced.label",
    getCostFunction: () => (_cost) => 0,
    deriveTerrainDifficulty: () => 1,
  };
  CONFIG.Token.movement.actions.blink.getCostFunction = () => (_cost) => 0;

  calendar.register();

  // Add game.packs.system collection
  Object.defineProperty(game.packs.constructor.prototype, "system", {
    get() {
      const packs = this.filter((pack) => pack.metadata.packageType === "system");
      return new foundry.utils.Collection(packs.map((p) => [p.metadata.name, p]));
    },
  });

  markDeprecations();

  // Call post-init hook
  Hooks.callAll("pf1PostInit");

  pf1.utils.Size._init();
});

function markDeprecations() {
  Object.defineProperties(pf1.applications, {
    helpBrowser: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.applications.helpBrowser is deprecated in favor of ui.pf1Help", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return ui.pf1Help;
      },
    },
  });

  Object.defineProperties(pf1.documents, {
    actor: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.documents.actor is deprecated in favor of pf1.documents", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return pf1.documents;
      },
    },
    item: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.documents.item is deprecated in favor of pf1.documents", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return pf1.documents;
      },
    },
  });

  Object.defineProperties(pf1.documents, {
    components: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.documents.actor.components is deprecated in favor of pf1.components",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.components;
      },
    },
    changes: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.documents.actor.changes is deprecated in favor of pf1.utils.changes",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.utils.changes;
      },
    },
  });

  Object.defineProperties(pf1, {
    sidebar: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.sidebar is deprecated in favor of pf1.applications.sidebar", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return pf1.applications.sidebar;
      },
      enumerable: false,
    },
    actionUse: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.actionUse is deprecated", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
          once: true,
        });

        return {
          get ActionUse() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ActionUse is deprecated in favor of pf1.components.ActionUse",
              {
                since: "PF1 vNEXT",
                until: "PF1 vNEXT+1",
              },
            );
            return pf1.components.ActionUse;
          },
          get ChatAttack() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ChatAttack is deprecated in favor of pf1.components.ChatAttack",
              {
                since: "PF1 vNEXT",
                until: "PF1 vNEXT+1",
              },
            );
            return pf1.components.ChatAttack;
          },
          get ERR_REQUIREMENT() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ERR_REQUIREMENT is deprecated in favor of pf1.const.ACTION_ERRORS",
              {
                since: "PF1 vNEXT",
                until: "PF1 vNEXT+1",
              },
            );

            return pf1.const.ACTION_ERRORS;
          },
        };
      },
    },
  });

  Object.defineProperties(pf1.applications.component, {
    ItemActionSheet: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.applications.component.ItemActionSheet is deprecated in favor of pf1.applications.components.ActionSheet",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.applications.component.ActionSheet;
      },
    },
  });

  Object.defineProperties(pf1.components, {
    ItemAction: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.components.ItemAction is deprecated in favor of pf1.models.components.Action",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.Action;
      },
    },
    ItemChange: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.models.components.Change is deprecated in favor of pf1.models.components.Change",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.Change;
      },
    },
    ItemConditional: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.models.components.Conditional is deprecated in favor of pf1.models.components.Conditional",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.Conditional;
      },
    },
    ItemConditionalModifier: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.models.components.ConditionalModifier is deprecated in favor of pf1.models.components.ConditionalModifier",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.ConditionalModifier;
      },
    },
    ItemScriptCall: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.models.components.ScriptCall is deprecated in favor of pf1.models.components.ScriptCall",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.ScriptCall;
      },
    },
    ContextNote: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.models.components.ContextNote is deprecated in favor of pf1.models.components.ContextNote",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return pf1.models.components.ContextNote;
      },
    },
  });

  const settings = Object.create(null);
  Object.defineProperties(settings, {
    getSkipActionPrompt: {
      get() {
        throw new Error("pf1.documents.settings.getSkipActionPrompt() has been removed with no replacement");
      },
    },
  });

  Object.defineProperties(pf1.documents, {
    settings: {
      value: settings,
      enumerable: false,
      configurable: false,
      writable: false,
    },
  });

  Object.defineProperties(pf1.config, {
    re: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.config.re is deprecated in favor of pf1.const.re", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });

        return pf1.const.re;
      },
    },
  });

  Object.defineProperties(pf1.applications, {
    AttackDialog: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.applications.AttackDialog is deprecated in favor of pf1.applications.ActionDialog",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return this.ActionDialog;
      },
    },
    ActorTraitSelector: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.applications.ActorTraitSelector is deprecated in favor of pf1.applications.TraitSelector",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return this.TraitSelector;
      },
    },
  });
}

/**
 * Prepare pack related data.
 */
function preparePacks() {
  pf1.utils.packs.generateClassIdMap();
}

// Load Quench test in development environment
if (import.meta.env.DEV) {
  await import("@root/test/unit-tests.mjs");
}

/* -------------------------------------------- */
/*  Foundry VTT Setup                           */
/* -------------------------------------------- */

// Pre-translation passes
Hooks.once("i18nInit", function pf1i18nInit() {
  const collator = pf1.utils.i18n.sortCollator;

  // Localize pf1.config objects once up-front
  const toLocalize = [
    "abilities",
    "abilitiesShort",
    "alignments",
    "alignmentsShort",
    "currencies",
    "distanceUnits",
    "itemActionTypes",
    "senses",
    "timePeriods",
    "effectDurations",
    "durationEndEvents",
    "ac",
    "featTypes",
    "featTypesPlurals",
    "traitTypes",
    "racialTraitCategories",
    "raceTypes",
    "conditionTypes",
    "lootTypes",
    "flyManeuverabilities",
    "favouredClassBonuses",
    "abilityTypes",
    "weaponGroups",
    "weaponTypes",
    "weaponProperties",
    "spellComponents",
    "spellDescriptors",
    "spellSchools",
    "spellSubschools",
    "spellLevels",
    "spellcasting",
    "armorProficiencies",
    "weaponProficiencies",
    "actorSizes",
    "abilityActivationTypes",
    "abilityActivationTypesPlurals",
    "limitedUsePeriods",
    "equipmentTypes",
    "equipmentSlots",
    "implantSlots",
    "implantTypes",
    "consumableTypes",
    "attackTypes",
    "buffTypes",
    "divineFocus",
    "classSavingThrows",
    "classBAB",
    "classTypes",
    "creatureTypes",
    "creatureSubtypes",
    "measureUnits",
    "measureUnitsShort",
    "areaExpansion",
    "targetDisposition",
    "speedUnits",
    "speedUnitsShort",
    "weightUnitsShort",
    "languages",
    "weaponHoldTypes",
    "auraStrengths",
    "conditionalTargets",
    "bonusTypes",
    "abilityActivationTypes_unchained",
    "abilityActivationTypesPlurals_unchained",
    "actorStatures",
    "ammoTypes",
    "damageResistances",
    "vehicles",
    "woundThresholdConditions",
    "changeFlags",
    "hauntTemplateLabels",
    "traps",
  ];

  // Config (sub-)objects to be sorted
  const toSort = new Set([
    "skills",
    "traitTypes",
    "racialTraitCategories",
    "conditionTypes",
    "consumableTypes",
    "creatureTypes",
    "creatureSubtypes",
    "featTypes",
    "weaponProperties",
    "spellSchools",
    "languages",
  ]);

  /**
   * Helper function to recursively localize object entries
   *
   * @param {object} obj - The object to be localized
   * @param {string} cat - The object's name
   * @returns {object} The localized object
   */
  const doLocalize = (obj, cat) => {
    // Create tuples of (key, localized object/string)
    const localized = Object.entries(obj).map(([key, value]) => {
      if (typeof value === "string") {
        if (value === "") return [key, ""];
        if (import.meta.env.DEV) {
          if (!game.i18n.has(value)) console.warn(`${cat} : "${value}" is not valid i18n key`);
        }
        return [key, game.i18n.localize(value)];
      }
      else if (typeof value === "object") return [key, doLocalize(value, `${cat}.${key}`)];
      return [key, value];
    });

    if (toSort.has(cat)) {
      // Sort simple strings, fall back to sorting by label for objects/categories
      localized.sort(([aKey, aValue], [bKey, bValue]) => {
        // Move misc to bottom of every list
        if (aKey === "misc") return 1;
        else if (bKey === "misc") return -1;

        // Regular sorting of localized strings
        const labelA = typeof aValue === "string" ? aValue : aValue._label;
        const labelB = typeof bValue === "string" ? bValue : bValue._label;
        return collator.compare(labelA, labelB);
      });
    }

    // Get the localized and sorted object out of tuple
    return Object.fromEntries(localized);
  };

  const doLocalizePaths = (obj, paths = []) => {
    for (const path of paths) {
      const value = foundry.utils.getProperty(obj, path);
      if (value) {
        foundry.utils.setProperty(obj, path, game.i18n.localize(value));
      }
    }
  };

  const doLocalizeKeys = (obj, keys = []) => {
    keys = new Set(keys);
    for (const path of Object.keys(foundry.utils.flattenObject(obj))) {
      const key = path.split(".").at(-1);
      if (!keys.has(key)) continue;

      const value = foundry.utils.getProperty(obj, path);
      if (value) {
        foundry.utils.setProperty(obj, path, game.i18n.localize(value));
      }
    }
  };

  // Localize and sort CONFIG objects
  for (const o of toLocalize) {
    pf1.config[o] = doLocalize(pf1.config[o], o);
  }

  // Localize labels ({label})
  const localizeLabels = [
    "skills",
    "buffTargets",
    "buffTargetCategories",
    "contextNoteTargets",
    "contextNoteCategories",
    "savingThrows",
    "ageCategories",
    "chatNotes",
    "vehicleMaterials",
    "hitDieProgression",
  ];
  for (const l of localizeLabels) {
    for (const [k, v] of Object.entries(pf1.config[l])) {
      pf1.config[l][k].label = game.i18n.localize(v.label);
    }
  }

  // Extra attack structure
  doLocalizeKeys(pf1.config.extraAttacks, ["label", "flavor"]);

  // Spell conversion hints
  doLocalizeKeys(pf1.config.spellCosts, ["hint"]);

  // Level-up data
  doLocalizePaths(pf1.config.levelAbilityScoreFeature, ["name", "system.description.value"]);

  // Point buy data
  doLocalizeKeys(pf1.config.pointBuy, ["label"]);

  // Caster type labels
  doLocalizeKeys(pf1.config.caster.type, ["label"]);
  doLocalizeKeys(pf1.config.caster.progression, ["label", "hint"]);

  // Localize registry data
  for (const registry of Object.values({ ...pf1.registry, ...pf1.registry.actions })) {
    if (registry instanceof pf1.registry.Registry) registry.localize();
  }

  calendar.localize();
});

/**
 * This function runs after game data has been requested and loaded from the servers, so documents exist
 */
Hooks.once("setup", function pf1Setup() {
  calendar.finalize();

  // Replace default compendium class
  for (const pack of game.packs) {
    if (pack.documentName !== "Item") continue;
    pack.applicationClass = pf1.applications.sidebar.CompendiumPF;
  }

  Hooks.callAll("pf1PostSetup");
});

/* -------------------------------------------- */

/**
 * Once the entire VTT framework is initialized, check to see if we should perform a data migration
 */
Hooks.once("ready", async () => {
  // Populate `pf1.applications.compendiums`
  pf1.applications.compendiumBrowser.CompendiumBrowser.initializeBrowsers();

  await pf1.migrations.mitigateDataCorruption();

  const { need: needMigration } = pf1.migrations.check();
  if (needMigration) await pf1.migrations.autoMigrate();

  // Show changelog
  if (!game.settings.get("pf1", "dontShowChangelog")) {
    const v = game.settings.get("pf1", "changelogVersion");

    if (foundry.utils.isNewerVersion(game.system.version, v)) {
      const app = new pf1.applications.ChangeLog({ lastVersion: true });
      app.render(true);
      game.settings.set("pf1", "changelogVersion", game.system.version);
    }
  }

  Hooks.callAll("pf1PostReady");

  const firstLaunch = game.settings.get("pf1", "firstLaunch");
  if (firstLaunch) {
    Hooks.callAll("pf1FirstLaunch");

    if (game.user.isActiveGM) {
      pf1.applications.settings.CampaignSetup.open();
    }
  }

  refreshContainers();
});

/**
 * HACK: Ensure containers are in valid state at world launch
 *
 * This corrects issues caused by initialization order
 */
function refreshContainers() {
  /** @type {pf1.documents.ItemPF<pf1.models.item.ContainerModel>[]} */
  const containers = game.items.filter((i) => i.type === "container" && !i.inContainer);
  if (containers.length === 0) return;

  console.debug("PF1 | Resetting", containers.length, "container(s) to ensure correct state...");
  const t0 = performance.now();
  for (const item of containers) {
    pf1.utils.container.refreshTree(item);
  }
  const t1 = performance.now();
  console.debug("PF1 | Container reset completed in", Math.floor(t1 - t0) / 1_000, "s");
}

/* -------------------------------------------- */
/*  Other Hooks                                 */
/* -------------------------------------------- */

Hooks.on(
  "renderChatMessageHTML",
  /**
   * @param {pf1.documents.ChatMessagePF} cm - Chat message instance
   * @param {HTMLElement} html - HTML element
   * @param {object} options - Render options
   */
  (cm, html, options) => {
    // Hide roll info
    chatUtils.hideRollInfo(cm, html, options);

    // Hide GM sensitive info
    chatUtils.hideGMSensitiveInfo(cm, html, options);

    // Display placeholder if no description is present.
    const desc = html.querySelector(".card-content .item-description");
    const hasDesc = Boolean(desc?.textContent.trim().length);
    if (desc && !hasDesc) {
      desc.append(game.i18n.localize("PF1.NoDescription"));
    }

    // Hide non-visible targets for players
    if (!game.user.isGM) chatUtils.hideInvisibleTargets(cm, html);

    // Create target callbacks
    chatUtils.addTargetCallbacks(cm, html);

    // Alter target defense options
    chatUtils.alterTargetDefense(cm, html);

    // Automatically collapse the content if user has enabled it
    const autoCollapse = game.settings.get("pf1", "autoCollapseItemCards");
    if (autoCollapse && hasDesc) {
      const keepHeader = game.settings.get("pf1", "keepCardHeader");
      const desc = html.querySelector(".card-content .description-body");
      if (keepHeader && desc) desc?.classList.add("hidden");
      else html.querySelector(".card-content")?.classList.add("hidden");
    }

    // Optionally hide chat buttons
    if (game.settings.get("pf1", "hideChatButtons")) {
      for (const button of html.querySelectorAll(".card-buttons")) button.remove();
    }

    // Alter ammo recovery options
    chatUtils.alterAmmoRecovery(cm, html);
  },
);

Hooks.on("renderChatMessageHTML", (cm, html) => pf1.utils.chat.addListeners(cm, html));

/**
 * Add system configuration to Token Config sheet
 *
 * @param {TokenConfig} app - Config application
 * @param {HTMLElement} html - HTML element
 */
async function addTokenConfigSettings(app, html) {
  if (!app.actor) return; // Default Token Config

  const token = app.token;

  const flags = token.flags?.pf1 ?? {};

  // Add static size checkbox
  const sizingTemplateData = { flags, appId: app.id };
  const sizeContent = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1/templates/foundry/token/token-sizing.hbs",
    sizingTemplateData,
  );

  const systemVision = pf1.settings.vision;

  html
    .querySelector('.tab[data-tab="appearance"] input[name="width"]')
    .closest(".form-group")
    .insertAdjacentHTML("afterEnd", sizeContent);

  const visionTab = html.querySelector('.tab[data-tab="vision"]');

  // Disable vision elements if custom vision is disabled
  const enableCustomVision = flags.customVisionRules === true || !systemVision;

  const toggleCustomVision = (enabled) => {
    // Disable vision mode selection
    visionTab.querySelector("select[name='sight.visionMode']").disabled = !enabled;

    // Disable detection mode fieldset
    const elem = visionTab.querySelector(".detection-mode").parentElement;
    elem.disabled = !enabled;
    elem.inert = !enabled;
    elem.classList.toggle("disabled", !enabled);
  };

  if (!enableCustomVision) toggleCustomVision(enableCustomVision);

  const visionContent = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1/templates/foundry/token/custom-vision.hbs",
    {
      enabled: enableCustomVision || !systemVision,
      noSystemVision: !systemVision,
      appId: app.id,
    },
  );

  visionTab.insertAdjacentHTML("beforeEnd", visionContent);

  const ac = new AbortController();
  app.addEventListener("close", () => ac.abort(), { once: true, signal: ac.signal });

  // Add listener for custom vision rules checkbox
  // Soft toggle to work nicer with Foundry's preview behaviour
  visionTab.querySelector('input[name="flags.pf1.customVisionRules"]').addEventListener(
    "change",
    async (event) => {
      toggleCustomVision(event.target.checked);
    },
    { signal: ac.signal },
  );

  // Resize windows
  app.setPosition();
}

// Token config settings
Hooks.on("renderTokenConfig", addTokenConfigSettings);
Hooks.on("renderPrototypeTokenConfig", addTokenConfigSettings);

Hooks.on("renderSettings", (app, html) => {
  if (!(app instanceof CONFIG.ui.settings)) return;

  const template = document.createElement("template");
  template.innerHTML = `<section class="flexcol" id="pf1-details">
    <h4 class="divider">${game.i18n.localize("PF1.Title")}</h4>
    <button type="button" data-action="pf1-changelog">
      <i class="fa-solid fa-receipt" inert></i>
      ${game.i18n.localize("PF1.Application.Changelog.Title")}
    </button>
    <button type="button" data-action="pf1-documentation">
      <i class="fa-solid fa-book" inert></i>
      ${game.i18n.localize("PF1.Help.Label")}
    </button>
    <button type="button" data-action="pf1-troubleshooter">
      <i class="fa-solid fa-screwdriver-wrench" inert></i>
      ${game.i18n.localize("PF1.Troubleshooter.Button")}
    </button>
  </section>`;

  Object.assign(app.options.actions, {
    "pf1-changelog": () => pf1.applications.ChangeLog.open(),
    "pf1-documentation": () => ui.pf1Help.openUrl("Home"),
    "pf1-troubleshooter": () => pf1.applications.Troubleshooter.open(),
  });

  const details = html.querySelector("section.info");
  details.after(template.content);
});

Hooks.on("controlToken", () => {
  // Refresh lighting to (un)apply low-light vision parameters to them
  canvas.perception.update(
    {
      initializeLighting: true,
    },
    true,
  );
});

/* ------------------------------- */
/* Expire active effects
/* ------------------------------- */

/**
 * Expire Active Effects from Tokens
 *
 * Triggers duration end handling of active effects on currently viewed scene.
 *
 * Called with `updateWorldTime` and `canvasReady` events.
 */
function expireFromTokens() {
  if (!game.user.isActiveGM) return;

  for (const t of canvas.tokens.placeables) {
    if (!t.actor) continue;

    // Skip tokens in combat to avoid too early expiration
    // TODO: Expire effects if the duration has explicitly run out.
    if (t.combatant?.combat?.started) continue;

    try {
      t.actor.expireActiveEffects({ event: "time" });
    }
    catch (err) {
      console.error(`PF1 | Failed to expire active effects from token: ${t.name} [${t.document?.uuid}]\n`, err);
    }
  }
}

// On game time change
Hooks.on("updateWorldTime", () => expireFromTokens());

// On canvas render
Hooks.on("canvasReady", () => expireFromTokens());

// Ensure correct token sizing
Hooks.on("canvasReady", async (canvas) => {
  if (!game.user.isGM) return;

  /** @type {pf1.documents.TokenDocumentPF[]} */
  const tokens = canvas.scene?.tokens.filter((t) => t.actor);
  if (!tokens?.length) return;

  console.debug("PF1 | Ensuring correct sizing of", tokens.length, "tokens(s)...");
  for (const token of tokens) {
    const actor = token.actor;

    actor._updateTokenSize?.().catch((err) => {
      console.error("PF1 | Failed to adjust token size for", token.name, "\n", actor, "\n", err);
    });
  }
});
