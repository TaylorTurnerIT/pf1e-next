/**
 * The core API provided by the system, available via the global `pf1`.
 *
 * @module
 */

// Imports for dev env side effects
if (import.meta.env.DEV) {
  console.debug(
    "%cPF1 - Development Mode%c",
    "color:orangered",
    "color:unset",
  );

  await import("./test/unit-tests.mjs");
}
import "./dev/hot-reload.mjs";
import "./dev/html-validation.mjs";
import "./dev/data-pruning.mjs";
import "./dev/model-validation.mjs";

// Import Modules
import { moduleToObject } from "./utils/internal.mjs";
import "./socket.mjs";
import * as tours from "./tours/_module.mjs";

// New API
import * as PF1 from "./config.mjs";
import * as PF1CONST from "./const.mjs";
import * as applications from "./applications/_module.mjs";
import * as documents from "./documents/_module.mjs";
import * as models from "@models/_module.mjs";
import * as chat from "./chat/_module.mjs";
import * as _canvas from "./canvas/_module.mjs";
import * as dice from "@dice/_module.mjs";
import * as components from "./components/_module.mjs";
import * as ux from "./ux/_module.mjs";
import * as utils from "./utils/_module.mjs";
import * as registry from "./registry/_module.mjs";
import * as migrations from "./migration/_module.mjs";

import { registerRedirects } from "./migration/migration-utils.mjs";

import "./init/_module.mjs";
import * as time from "./time/_module.mjs";

// Other
import "@root/hotbar.mjs";
import { settings, registerSystemSettings } from "@root/settings.mjs";
import { initialize as initializeRegistries } from "./registry/initialize.mjs";

// PF1e-Next modular seams (Phase 0 scaffold)
import * as pf1eNextEngine from "./engine/index.ts";
import * as pf1eNextRules from "./rules/index.ts";
import * as pf1eNextCombat from "./combat-next/index.ts";
import * as pf1eNextUx from "./ux-next/index.ts";
import * as pf1eNextCompat from "./compat/index.ts";
import * as pf1eNextAuraBridge from "./ux-next/canvas/foundry-aura-bridge.mjs";
import * as pf1eNextOverlayLayer from "./ux-next/canvas/foundry-overlay-layer.mjs";
import * as pf1eNextFigmentBridge from "./ux-next/canvas/foundry-figment-bridge.mjs";
import * as pf1eNextClockBridge from "./combat-next/foundry-clock-bridge.mjs";
import * as pf1eNextSpellBridge from "./applications/actor/alt-spell-bridge.mjs";
import { registerPartyMonitorUI } from "./applications/ux-next/alt-party-monitor-app.mjs";
import { registerKnowledgeCheckUI } from "./applications/ux-next/alt-knowledge-check-app.mjs";
import { registerMigrationWorkbenchUI } from "./applications/ux-next/alt-migration-workbench-app.mjs";
import { registerResourceHistoryUI } from "./applications/ux-next/alt-resource-history-app.mjs";
import { registerPolymorphUI } from "./applications/ux-next/alt-polymorph-app.mjs";
import { registerSubsystemsHubUI } from "./applications/ux-next/alt-subsystems-hub-app.mjs";
import { registerAutoApplyBridge } from "./ux-next/chat/foundry-auto-apply-bridge.mjs";

const pf1eNext = Object.freeze({
  systemId: PF1CONST.SYSTEM_ID,
  legacySystemId: PF1CONST.LEGACY_SYSTEM_ID,
  engine: pf1eNextEngine,
  rules: pf1eNextRules,
  combat: pf1eNextCombat,
  ux: pf1eNextUx,
  compat: pf1eNextCompat,
  bridges: Object.freeze({
    aura: pf1eNextAuraBridge,
    overlay: pf1eNextOverlayLayer,
    figment: pf1eNextFigmentBridge,
    clock: pf1eNextClockBridge,
    spell: pf1eNextSpellBridge,
  }),
});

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
  pf1eNext,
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
  next: pf1eNext,
  registry,
  utils,
  ux,
  chat,
});

// eslint-disable-next-line unicorn/no-global-object-property-assignment
globalThis.pf1eNext = pf1eNext;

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

  // @deprecated Canvas
  CONFIG.Canvas.layers.templates.layerClass = pf1.canvas.TemplateLayerPF;

  // @deprecated Measured Template
  CONFIG.MeasuredTemplate.objectClass = pf1.canvas.MeasuredTemplatePF;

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
    party: pf1.models.actor.PartyModel,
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
    skill: pf1.models.item.SkillModel,
    spellcasting: pf1.models.item.SpellcastingModel,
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

  // Canvas
  CONFIG.Region.documentClass = pf1.documents.RegionDocumentPF;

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
  applications.actor.registerAltSheetHandlebarsHelpers();

  // Register ported Alt-Sheet OFL display fonts
  CONFIG.fontDefinitions.NewRocker = {
    editor: true,
    fonts: [{ urls: [`${PF1CONST.SYSTEM_PATH}/fonts/alt-sheet/Newrocker-Gy5a.ttf`] }],
  };
  CONFIG.fontDefinitions.ModernAntiqua = {
    editor: true,
    fonts: [{ urls: [`${PF1CONST.SYSTEM_PATH}/fonts/alt-sheet/ModernAntiqua-Regular.ttf`] }],
  };
  CONFIG.fontDefinitions.EagleLake = {
    editor: true,
    fonts: [{ urls: [`${PF1CONST.SYSTEM_PATH}/fonts/alt-sheet/EagleLake-Regular.ttf`] }],
  };
  CONFIG.fontDefinitions["Medieval Sharp Regular"] = {
    editor: true,
    fonts: [{ urls: [`${PF1CONST.SYSTEM_PATH}/fonts/alt-sheet/MedievalSharp-Regular.ttf`] }],
  };

  const { DocumentSheetConfig } = foundry.applications.apps;

  // Register sheet application classes
  for (const app of Object.values(applications.actor)) {
    if (!app.SHEET_CONFIG) continue;
    DocumentSheetConfig.registerSheet(Actor, "pf1", app, { ...app.SHEET_CONFIG });
  }

  // Register PF1e-Next runtime bindings (optional Compact NPC Sheet, enrichers, chat delegates, consolidated hover overlays)
  pf1eNextUx.registerPF1NextRuntime({ systemId: PF1CONST.SYSTEM_ID });
  // Register PF1e-Next live spatial canvas bridges (GM-authoritative auras, figment opacity)
  pf1eNextAuraBridge.registerCanvasAuraBridge();
  pf1eNextFigmentBridge.registerCanvasFigmentBridge();
  pf1.applications.partyMonitorUI = registerPartyMonitorUI();
  pf1.applications.knowledgeCheckUI = registerKnowledgeCheckUI();
  pf1.applications.migrationWorkbenchUI = registerMigrationWorkbenchUI();
  pf1.applications.resourceHistoryUI = registerResourceHistoryUI();
  pf1.applications.autoApplyBridge = registerAutoApplyBridge(globalThis);
  pf1.applications.polymorphUI = registerPolymorphUI();
  pf1.applications.subsystemsHubUI = registerSubsystemsHubUI();
  pf1.applications.disbeliefTrackerLauncher = pf1eNextFigmentBridge.attachDisbeliefTrackerLauncher(
    () => (pf1.applications.disbeliefTrackerState ??= pf1eNextCombat.createFigmentManagerState()),
  );

  for (const app of Object.values(applications.item)) {
    if (!app.SHEET_CONFIG) continue;
    const label = app.SHEET_CONFIG.label || `TYPES.Item.${app.SHEET_CONFIG.types[0]}`;
    DocumentSheetConfig.registerSheet(Item, "pf1", app, { ...app.SHEET_CONFIG, label });
  }

  DocumentSheetConfig.registerSheet(JournalEntry, "pf1", applications.journal.JournalEntrySheetPF, {
    types: ["base"],
    makeDefault: true,
    label: "PF1.Sheet.Journal",
  });
  DocumentSheetConfig.registerSheet(JournalEntryPage, "pf1", applications.journal.JournalTextPageSheetPF, {
    types: ["text"],
    makeDefault: true,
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

  // Initialize registries with initial/built-in data
  initializeRegistries();

  // Initialize conditions for world
  // Clear core effects, except for "dead" if core effects are unwanted
  if (!game.settings.get(PF1CONST.SYSTEM_ID, "coreEffects")) {
    CONFIG.statusEffects = {};
  }

  // Add system conditions
  for (const cond of pf1.registry.conditions) {
    CONFIG.statusEffects[cond.id] = cond.toStatusEffect();
  }

  // Add special condition constants for senses
  CONFIG.specialStatusEffects.SWIM = "swim";
  CONFIG.specialStatusEffects.UNCONSCIOUS = "unconscious";
  CONFIG.specialStatusEffects.DEAD = "dead";

  // Register compendium browsers
  pf1.applications.compendiumBrowser.CompendiumBrowser.registerDefault();

  // Delay pack preparation after babele is ready if it is in use
  if (game.modules.get("babele")?.active && game.settings.get(PF1CONST.SYSTEM_ID, "integration").babele)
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

  time.calendar.register();

  Object.assign(CONFIG.Region.templateModeConfig, {
    coneAngle: 90,
    gridBased: true,
  });

  // Add game.packs.system collection
  Object.defineProperty(game.packs.constructor.prototype, "system", {
    get() {
      const packs = this.filter((pack) => pack.metadata.packageType === "system");
      return new foundry.utils.Collection(packs.map((p) => [p.metadata.name, p]));
    },
  });

  // Expose `game.actors.party` getter (PF2e-style convenience accessor for active party)
  const actorsProto = game.actors?.constructor?.prototype ?? foundry.documents?.collections?.Actors?.prototype;
  if (actorsProto && !Object.getOwnPropertyDescriptor(actorsProto, "party")) {
    Object.defineProperty(actorsProto, "party", {
      get() {
        return pf1.utils.party.getActiveParty();
      },
      configurable: true,
    });
  }

  markDeprecations();

  // Call post-init hook
  pf1.utils.internal.callOldHook("pf1PostInit", "pf1.init", false);
  Hooks.callAll("pf1.init");

  pf1.utils.Size._init();
});

/**
 * Prepare pack related data.
 */
function preparePacks() {
  pf1.utils.packs.generateClassCache();
  pf1.utils.packs.generateSkillCache();
}

function markDeprecations() {
  Object.defineProperties(pf1.applications, {
    helpBrowser: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.applications.helpBrowser is deprecated in favor of ui.pf1Help", {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return ui.pf1Help;
      },
    },
  });

  Object.defineProperties(pf1.documents, {
    actor: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.documents.actor is deprecated in favor of pf1.documents", {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return pf1.documents;
      },
    },
    item: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.documents.item is deprecated in favor of pf1.documents", {
          since: "PF1 v12",
          until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return pf1.applications.sidebar;
      },
      enumerable: false,
    },
    actionUse: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.actionUse is deprecated", {
          since: "PF1 v12",
          until: "PF1 v13",
          once: true,
        });

        return {
          get ActionUse() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ActionUse is deprecated in favor of pf1.components.ActionUse",
              {
                since: "PF1 v12",
                until: "PF1 v13",
              },
            );
            return pf1.components.ActionUse;
          },
          get ChatAttack() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ChatAttack is deprecated in favor of pf1.components.ChatAttack",
              {
                since: "PF1 v12",
                until: "PF1 v13",
              },
            );
            return pf1.components.ChatAttack;
          },
          get ERR_REQUIREMENT() {
            foundry.utils.logCompatibilityWarning(
              "pf1.actionUse.ERR_REQUIREMENT is deprecated in favor of pf1.const.ACTION_ERRORS",
              {
                since: "PF1 v12",
                until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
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
          since: "PF1 v12",
          until: "PF1 v13",
        });

        return pf1.const.re;
      },
    },
    hauntTemplateLabels: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.config.hauntTemplateLabels is deprecated in favor of pf1.config.hauntTemplates", {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return Object.fromEntries(Object.entries(pf1.config.hauntTemplates).map(([key, { label }]) => [key, label]));
      },
    },
    flyManeuverabilityValues: {
      get() {
        foundry.utils.logCompatibilityWarning("pf1.config.flyManeuverabilityValues is deprecated in favor of pf1.const.flyManeuverabilityModifier", {
          since: "PF1 v12",
          until: "PF1 v13",
        });

        return {
          clumsy: -8,
          poor: -4,
          average: 0,
          good: 4,
          perfect: 8,
        };
      },
    },
  });

  Object.defineProperties(pf1.applications, {
    AttackDialog: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.applications.AttackDialog is deprecated in favor of pf1.applications.ActionDialog",
          {
            since: "PF1 v12",
            until: "PF1 v13",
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
            since: "PF1 v12",
            until: "PF1 v13",
          },
        );
        return this.TraitSelector;
      },
    },
  });
}

/**
 * This function runs after game data has been requested and loaded from the servers, so documents exist
 */
Hooks.once("setup", function pf1Setup() {
  time.calendar.finalize();

  // Preload PF1e-Next compiled rule overlays (2,938 feats, 41 archetypes, EitR overrides, item/trait/spell links)
  // so Character Builder and rule lookups are ready before the user opens any sheet.
  const nextOverridesBase = `systems/${game.system?.id ?? PF1CONST.SYSTEM_ID}/next-overrides`;
  pf1eNextRules.ensureDefaultCompiledRuleIndex(nextOverridesBase).catch((err) => {
    console.warn("PF1 | Failed to preload PF1e-Next compiled rule overlays:", err);
  });

  // Replace default compendium class
  for (const pack of game.packs) {
    if (pack.documentName !== "Item") continue;
    pack.applicationClass = pf1.applications.sidebar.CompendiumPF;
  }

  // Ensure `game.actors.party` getter is attached on the live Actors collection
  if (game.actors && !("party" in game.actors)) {
    const liveProto = Object.getPrototypeOf(game.actors);
    if (liveProto && !Object.getOwnPropertyDescriptor(liveProto, "party")) {
      Object.defineProperty(liveProto, "party", {
        get() {
          return pf1.utils.party.getActiveParty();
        },
        configurable: true,
      });
    }
  }

  pf1.utils.internal.callOldHook("pf1PostSetup", "pf1.setup", false);
  Hooks.callAll("pf1.setup");
});

/* -------------------------------------------- */

/**
 * Once the entire VTT framework is initialized, check to see if we should perform a data migration
 */
Hooks.once("ready", async () => {
  // Populate `pf1.applications.compendiums`
  pf1.applications.compendiumBrowser.CompendiumBrowser.initializeBrowsers();

  await pf1.migrations.settings.migrate();

  const { need: needMigration } = pf1.migrations.check();
  if (needMigration) await pf1.migrations.autoMigrate();

  // Show changelog
  if (!game.settings.get(PF1CONST.SYSTEM_ID, "dontShowChangelog")) {
    const v = game.settings.get(PF1CONST.SYSTEM_ID, "changelogVersion");

    if (foundry.utils.isNewerVersion(game.system.version, v)) {
      new pf1.applications.ChangeLog().render(true);
      game.settings.set(PF1CONST.SYSTEM_ID, "changelogVersion", game.system.version);
    }
  }

  pf1.utils.internal.callOldHook("pf1PostReady", "pf1.ready", false);
  Hooks.callAll("pf1.ready");

  // First launch
  const firstLaunch = game.settings.get(PF1CONST.SYSTEM_ID, "firstLaunch");
  const isNewWorld = firstLaunch && pf1.utils.internal.isNewWorld();

  // Ensure default world party exists on first launch for the active GM without blocking on CampaignSetup
  if (game.user?.isActiveGM) {
    pf1.utils.party.ensureDefaultParty().catch((err) => {
      console.warn("PF1 | Failed to initialize default party:", err);
    });
  }

  if (firstLaunch) {
    if (isNewWorld) {
      Hooks.callAll("pf1.nue.firstLaunch");

      if (game.user.isActiveGM) {
        await pf1.applications.settings.CampaignSetup.open();
      }
    }
    // Unset first launch marker
    else if (game.user.isActiveGM) {
      game.settings.set(PF1CONST.SYSTEM_ID, "firstLaunch", false);
    }
  }

  refreshContainers();
});

/**
 * beb
 *
 * @type {pf1.hooks["pf1.ready"]}
 */
function onReady() {

}

/**
 * HACK: Ensure items directory containers are in valid state at world launch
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

// Ensure correct token sizing
Hooks.on("canvasReady", async (canvas) => {
  if (!game.user.isGM) return;

  /** @type {pf1.documents.TokenDocumentPF[]} */
  const tokens = canvas.scene?.tokens.filter((t) => t.actor);
  if (!tokens?.length) return;

  console.debug("PF1 | Ensuring correct sizing of", tokens.length, "tokens(s)...");
  for (const token of tokens) {
    const actor = token.actor;

    actor._updateTokenSize().catch((err) => {
      console.error("PF1 | Failed to adjust token size for", token.name, "\n", actor, "\n", err);
    });
  }
});

Hooks.on("getSceneControlButtons", function adjustDefaultConeAngle(buttons) {
  // Foundry defaults to 60 degrees
  buttons.regions.tools.cone.shapeData.angle = 90;
});

// Deploy party member tokens when dragging a Party actor / Party Folder onto a Scene canvas
Hooks.on("dropCanvasData", (canvas, data) => {
  if (data?.type !== "Actor" || !canvas?.scene) return;
  const actor = data.uuid ? fromUuidSync(data.uuid) : (data.id ? game.actors?.get(data.id) : null);
  if (!actor || actor.type !== "party") return;

  if (!game.user?.can("TOKEN_CREATE")) return false;
  actor.system.deployTokensToScene(canvas.scene, { x: data.x, y: data.y, skipExisting: true }).then((created) => {
    if (created.length > 0) {
      ui.notifications?.info(_loc("PF1.Party.DeployedTokens", { count: created.length, name: actor.name }));
    }
    else {
      ui.notifications?.info(_loc("PF1.Party.AllMembersAlreadyOnScene", { name: actor.name }));
    }
  });
  return false;
});

// Keep open Party Sheets and Actors Directory synchronized when party members or parties change
Hooks.on("updateActor", (actor) => {
  if (!actor || actor.type === "party") return;
  for (const app of foundry.applications.instances.values()) {
    if (app?.document?.type === "party" && app.document.system?.hasMember?.(actor)) {
      app.render();
    }
  }
});

Hooks.on("deleteActor", (actor) => {
  if (!actor) return;
  if (actor.type === "party") {
    const activeId = game.settings?.get?.(PF1CONST.SYSTEM_ID, "activeParty");
    if (activeId === actor.id && game.user?.isActiveGM) {
      const nextParty = pf1.utils.party.getParties().find((p) => p.id !== actor.id);
      pf1.utils.party.setActiveParty(nextParty ?? "");
    }
    return;
  }
  for (const app of foundry.applications.instances.values()) {
    if (app?.document?.type === "party" && app.document.system?.hasMember?.(actor)) {
      app.render();
    }
  }
  ui.actors?.render({ parts: ["directory"] });
});
