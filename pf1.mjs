/**
 * The core API provided by the system, available via the global `pf1`.
 *
 * @module
 */

// Imports for side effects
import "./less/pf1.less";
if (import.meta.env.DEV) {
  import("./less/dev-mode.less");
  import("@root/dev-mode.mjs");
}
import "@root/hmr.mjs";
import "@root/patch-core.mjs";
import "@root/compendium-directory.mjs";

// Import Modules
import { moduleToObject } from "@root/utils/internal.mjs";
import { initializeSocket } from "@root/socket.mjs";
import { SemanticVersion } from "@root/utils/semver.mjs";
import * as chatUtils from "@root/utils/chat.mjs";
import { initializeModuleIntegration } from "@root/modules.mjs";
import { ActorPFProxy } from "@actor/actor-proxy.mjs";
import { ItemPFProxy } from "@item/item-proxy.mjs";
import * as tours from "@root/tours.mjs";

// New API
import * as PF1 from "@root/config.mjs";
import * as PF1CONST from "@root/const.mjs";
import * as applications from "@root/applications/_module.mjs";
import * as documents from "@root/documents/_module.mjs";
import * as models from "@models/_module.mjs";
import * as actionUse from "@actionUse/_module.mjs";
import * as chat from "@root/chat/_module.mjs";
import * as _canvas from "@root/canvas/_module.mjs";
import * as dice from "@dice/_module.mjs";
import * as calendar from "@root/calendar.mjs";
import * as components from "@root/components/_module.mjs";
import * as ux from "@root/ux/_module.mjs";
import * as sidebar from "@root/sidebar/_module.mjs";
import * as utils from "@root/utils/_module.mjs";
import * as registry from "@root/registry/_module.mjs";
import * as migrations from "@root/migration.mjs";

// Other
import "@root/hotbar.mjs";
import { settings, registerSystemSettings } from "@root/settings.mjs";

// ESM exports, to be kept in sync with globalThis.pf1
export {
  settings,
  actionUse,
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
  sidebar,
  chat,
};

globalThis.pf1 = moduleToObject({
  settings,
  actionUse,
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
  sidebar,
  chat,
  // Initialize skip confirm prompt value
  skipConfirmPrompt: false,
});

/* -------------------------------------------- */
/*  Foundry VTT Initialization                  */
/* -------------------------------------------- */
Hooks.once("init", function () {
  console.log(`PF1 | Initializing Pathfinder 1 System`);

  if (import.meta.env.DEV) {
    pf1.devMode = true;
  }

  registerSystemSettings();

  migrations.registerRedirects();

  // Temp store
  Object.defineProperty(pf1, "_temp", {
    value: {},
    enumerable: false,
    writable: false,
  });

  // Global exports
  globalThis.RollPF = dice.RollPF;

  // Record Configuration Values
  CONFIG.PF1 = pf1.config;

  // Extend chat log
  CONFIG.ui.chat = pf1.chat.ChatLogPF1;
  CONFIG.ChatMessage.popoutClass = pf1.chat.ChatPopoutPF1;

  // Extend items and actors directories
  CONFIG.ui.actors = pf1.sidebar.ActorDirectoryPF;
  CONFIG.ui.items = pf1.sidebar.ItemDirectoryPF;

  // Text Editor
  CONFIG.ux.TextEditor = pf1.ux.TextEditorPF1;

  // Canvas
  CONFIG.Canvas.layers.templates.layerClass = _canvas.TemplateLayerPF;

  // Measured Template
  CONFIG.MeasuredTemplate.objectClass = _canvas.MeasuredTemplatePF;
  CONFIG.MeasuredTemplate.defaults.originalAngle = CONFIG.MeasuredTemplate.defaults.angle;
  CONFIG.MeasuredTemplate.defaults.angle = 90; // PF1 uses 90 degree angles

  // Token
  CONFIG.Token.objectClass = _canvas.TokenPF;
  CONFIG.Token.hudClass = _canvas.TokenHUDPF;
  CONFIG.Token.documentClass = documents.TokenDocumentPF;

  // Document classes
  CONFIG.Actor.documentClass = ActorPFProxy;
  CONFIG.Actor.documentClasses = {
    character: documents.actor.ActorCharacterPF,
    npc: documents.actor.ActorNPCPF,
    haunt: documents.actor.ActorHauntPF,
    trap: documents.actor.ActorTrapPF,
    vehicle: documents.actor.ActorVehiclePF,
  };

  Object.assign(CONFIG.Actor.dataModels, {
    character: models.actor.CharacterModel,
    npc: models.actor.NPCModel,
    haunt: models.actor.HauntModel,
    trap: models.actor.TrapModel,
    vehicle: models.actor.VehicleModel,
  });

  CONFIG.Item.documentClass = ItemPFProxy;
  CONFIG.Item.documentClasses = {
    attack: documents.item.ItemAttackPF,
    buff: documents.item.ItemBuffPF,
    class: documents.item.ItemClassPF,
    consumable: documents.item.ItemConsumablePF,
    container: documents.item.ItemContainerPF,
    equipment: documents.item.ItemEquipmentPF,
    feat: documents.item.ItemFeatPF,
    loot: documents.item.ItemLootPF,
    race: documents.item.ItemRacePF,
    spell: documents.item.ItemSpellPF,
    weapon: documents.item.ItemWeaponPF,
    implant: documents.item.ItemImplantPF,
  };

  Object.assign(CONFIG.Item.dataModels, {
    class: models.item.ClassModel,
    race: models.item.RaceModel,
    feat: models.item.FeatModel,
    attack: models.item.AttackModel,
    spell: models.item.SpellModel,
    loot: models.item.LootModel,
    weapon: models.item.WeaponModel,
    equipment: models.item.EquipmentModel,
    implant: models.item.ImplantModel,
    consumable: models.item.ConsumableModel,
    container: models.item.ContainerModel,
    buff: models.item.BuffModel,
  });

  // Set document default types
  CONFIG.Actor.defaultType = "character";
  CONFIG.Item.defaultType = "feat";

  // Active Effects
  CONFIG.ActiveEffect.documentClass = documents.ActiveEffectPF;
  CONFIG.ActiveEffect.dataModels.base = models.ae.AEBaseModel;
  CONFIG.ActiveEffect.dataModels.buff = models.ae.AEBuffModel;

  // Combat
  CONFIG.Combat.documentClass = documents.CombatPF;
  CONFIG.Combatant.documentClass = documents.CombatantPF;

  // Chat
  CONFIG.ChatMessage.documentClass = documents.ChatMessagePF;

  CONFIG.ChatMessage.dataModels.base = models.chat.BaseMessageModel;
  CONFIG.ChatMessage.dataModels.item = models.chat.ItemMessageModel;
  CONFIG.ChatMessage.dataModels.action = models.chat.ActionMessageModel;
  CONFIG.ChatMessage.dataModels.check = models.chat.CheckMessageModel;

  // UI classes
  CONFIG.ui.items = applications.ItemDirectoryPF;

  // Dice config
  CONFIG.Dice.rolls.unshift(dice.RollPF);
  CONFIG.Dice.rolls.push(dice.D20RollPF, dice.DamageRoll);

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

  const { Items, Actors } = foundry.documents.collections;

  // Register sheet application classes
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFCharacter, {
    label: "PF1.Sheet.PC",
    types: ["character"],
    makeDefault: true,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFNPC, {
    label: "PF1.Sheet.NPC",
    types: ["npc"],
    makeDefault: true,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFNPCLite, {
    label: "PF1.Sheet.NPCLite",
    types: ["npc"],
    makeDefault: false,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFNPCLoot, {
    label: "PF1.Sheet.NPCLoot",
    types: ["npc"],
    makeDefault: false,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFHaunt, {
    label: "PF1.Sheet.Haunt",
    types: ["haunt"],
    makeDefault: true,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFTrap, {
    label: "PF1.Sheet.Trap",
    types: ["trap"],
    makeDefault: true,
  });
  Actors.registerSheet("pf1", applications.actor.ActorSheetPFVehicle, {
    label: "PF1.Sheet.Vehicle",
    types: ["vehicle"],
    makeDefault: true,
  });

  Items.registerSheet("pf1", applications.item.ItemSheetPF, {
    label: "PF1.Sheet.Item",
    types: ["class", "feat", "spell", "consumable", "equipment", "loot", "weapon", "buff", "attack", "race", "implant"],
    makeDefault: true,
  });
  Items.registerSheet("pf1", applications.item.ItemSheetPF_Container, {
    label: "PF1.Sheet.Container",
    types: ["container"],
    makeDefault: true,
  });

  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    JournalEntryPage,
    "pf1",
    applications.journal.JournalTextPageSheetPF1,
    {
      types: ["text"],
      makeDefault: false,
      label: "PF1.Sheet.TextPage",
    }
  );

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
  const registries = /** @type {const} */ ([
    ["damageTypes", registry.DamageTypes],
    ["materials", registry.Materials],
    ["scriptCalls", registry.ScriptCalls],
    ["conditions", registry.Conditions],
    ["sources", registry.Sources],
    ["skillActions", registry.SkillActions],
    ["combatManeuvers", registry.CombatManeuvers],
    ["concentration", registry.Concentration],
    ["abilityChecks", registry.AbilityChecks],
  ]);

  for (const [registryName, registryClass] of registries) {
    pf1.registry[registryName] = new registryClass();
  }

  //Calculate conditions for world
  CONFIG.statusEffects = pf1.utils.init.getConditions();
  // Add special condition constants for senses
  CONFIG.specialStatusEffects.SWIM = "swim";
  CONFIG.specialStatusEffects.UNCONSCIOUS = "unconscious";
  CONFIG.specialStatusEffects.DEAD = "dead";

  // Register controls
  documents.controls.registerSystemControls();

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
      return new Collection(packs.map((p) => [p.metadata.name, p]));
    },
  });

  markDeprecations();

  // Call post-init hook
  Hooks.callAll("pf1PostInit");

  pf1.utils.Size._init();
});

function markDeprecations() {
  const settings = Object.create(null);
  Object.defineProperties(settings, {
    getSkipActionPrompt: {
      get() {
        foundry.utils.logCompatibilityWarning(
          "pf1.documents.settings.getSkipActionPrompt() is deprecated with no replacement",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          }
        );
        return pf1.utils.internal.getSkipActionPrompt;
      },
      enumerable: false,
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
          }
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
          }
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
Hooks.once("i18nInit", function () {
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
    "timePeriodsShort",
    "durationEndEvents",
    "savingThrows",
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
    "bonusTypes",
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
      if (typeof value === "string") return [key, game.i18n.localize(value)];
      else if (typeof value === "object") return [key, doLocalize(value, `${cat}.${key}`)];
      return [key, value];
    });

    if (toSort.has(cat)) {
      // Sort simple strings, fall back to sorting by label for objects/categories
      localized.sort(([akey, aval], [bkey, bval]) => {
        // Move misc to bottom of every list
        if (akey === "misc") return 1;
        else if (bkey === "misc") return -1;

        // Regular sorting of localized strings
        const labelA = typeof aval === "string" ? aval : aval._label;
        const labelB = typeof bval === "string" ? bval : bval._label;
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
    "ageCategories",
    "chatNotes",
    "vehicleMaterials",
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
  for (const registry of Object.values(pf1.registry)) {
    if (registry instanceof pf1.registry.Registry) registry.localize();
  }

  calendar.localize();
});

/**
 * This function runs after game data has been requested and loaded from the servers, so documents exist
 */
Hooks.once("setup", () => {
  calendar.finalize();

  Hooks.callAll("pf1PostSetup");
});

/* -------------------------------------------- */

/**
 * Once the entire VTT framework is initialized, check to see if we should perform a data migration
 */
Hooks.once("ready", async function () {
  // Migrate data
  const NEEDS_MIGRATION_VERSION = "11.5";
  let PREVIOUS_MIGRATION_VERSION = game.settings.get("pf1", "systemMigrationVersion");
  if (typeof PREVIOUS_MIGRATION_VERSION === "number") {
    PREVIOUS_MIGRATION_VERSION = PREVIOUS_MIGRATION_VERSION.toString() + ".0";
  } else if (
    typeof PREVIOUS_MIGRATION_VERSION === "string" &&
    /^([0-9]+)\.([0-9]+)$/.test(PREVIOUS_MIGRATION_VERSION)
  ) {
    PREVIOUS_MIGRATION_VERSION = `${PREVIOUS_MIGRATION_VERSION}.0`;
  }
  const needMigration = SemanticVersion.fromString(NEEDS_MIGRATION_VERSION).isHigherThan(
    SemanticVersion.fromString(PREVIOUS_MIGRATION_VERSION)
  );

  if (needMigration) {
    const options = {};
    // Omit dialog for new worlds with presumably nothing to migrate
    if (PREVIOUS_MIGRATION_VERSION === "0.0.0") options.dialog = false;
    else {
      // Abort for unsupported legacy versions
      if (foundry.utils.isNewerVersion("0.82.5", PREVIOUS_MIGRATION_VERSION)) {
        return void ui.notifications.error(`Migration from PF1 ${PREVIOUS_MIGRATION_VERSION} NOT supported!`, {
          permanent: true,
        });
      }
      console.debug("PF1 | Migration |", PREVIOUS_MIGRATION_VERSION, "to", game.system.version);
    }

    // Use lack of actors and items as soft block against new world migration
    if (game.actors.size > 0 || game.items.size > 0) {
      await pf1.migrations.migrateWorld(options);
    } else {
      if (game.user.isGM) {
        // Set the migration as complete
        await game.settings.set("pf1", "systemMigrationVersion", game.system.version);
      }
    }
  }

  // Inform users who aren't running migration
  if (!game.user.isGM && game.settings.get("pf1", "migrating")) {
    ui.notifications.warn("PF1.Migration.InProgress", { localize: true });
  }

  // Populate `pf1.applications.compendiums`
  pf1.applications.compendiumBrowser.CompendiumBrowser.initializeBrowsers();

  // Show changelog
  if (!game.settings.get("pf1", "dontShowChangelog")) {
    const v = game.settings.get("pf1", "changelogVersion");
    const changelogVersion = SemanticVersion.fromString(v);
    const curVersion = SemanticVersion.fromString(game.system.version);

    if (curVersion.isHigherThan(changelogVersion)) {
      const app = new pf1.applications.ChangeLog({ lastVersion: true });
      app.render(true);
      game.settings.set("pf1", "changelogVersion", curVersion.toString());
    }
  }

  Hooks.callAll("pf1PostReady");
});

/* -------------------------------------------- */
/*  Other Hooks                                 */
/* -------------------------------------------- */

Hooks.on(
  "renderChatMessageHTML",
  /**
   * @param {ChatMessage} cm - Chat message instance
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
    if (desc && !desc.textContent.trim()) {
      desc.append(game.i18n.localize("PF1.NoDescription"));
    }

    // Hide non-visible targets for players
    if (!game.user.isGM) chatUtils.hideInvisibleTargets(cm, html);

    // Create target callbacks
    chatUtils.addTargetCallbacks(cm, html);

    // Alter target defense options
    chatUtils.alterTargetDefense(cm, html);

    // Optionally collapse the content
    if (game.settings.get("pf1", "autoCollapseItemCards")) {
      html.querySelector(".card-content")?.classList.add("hidden");
    }

    // Optionally hide chat buttons
    if (game.settings.get("pf1", "hideChatButtons")) {
      for (const button of html.querySelectorAll(".card-buttons")) button.remove();
    }

    // Alter ammo recovery options
    chatUtils.alterAmmoRecovery(cm, html);
  }
);

Hooks.on("renderChatMessageHTML", (cm, html) => pf1.utils.chat.addListeners(cm, html));

/**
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
    sizingTemplateData
  );

  const systemVision = pf1.settings.vision;

  html
    .querySelector('.tab[data-tab="appearance"] input[name="width"]')
    .closest(".form-group")
    .insertAdjacentHTML("afterEnd", sizeContent);

  const visionTab = html.querySelector(`.tab[data-tab="vision"]`);

  // Disable vision elements if custom vision is disabled
  const enableCustomVision = flags.customVisionRules === true || !systemVision;

  const toggleCustomVision = (enabled) => {
    // Disable vision mode selection
    visionTab.querySelector("select[name='sight.visionMode']").disabled = !enabled;

    // Disable detection mode tab
    const dmTab = visionTab.querySelector(".detection-mode").parentElement;

    for (const el of dmTab.querySelectorAll("input,select")) {
      if (el.name === "flags.pf1.customVisionRules") continue;
      el.disabled = !enabled;
    }

    // Disable detection mode tab buttons via CSS
    // TODO: Apply inert property instead
    dmTab.classList.toggle("disabled", !enabled);
  };

  if (!enableCustomVision) toggleCustomVision(enableCustomVision);

  const visionContent = await foundry.applications.handlebars.renderTemplate(
    "systems/pf1/templates/foundry/token/custom-vision.hbs",
    {
      enabled: enableCustomVision || !systemVision,
      noSystemVision: !systemVision,
      appId: app.id,
    }
  );

  visionTab.insertAdjacentHTML("beforeEnd", visionContent);

  const ac = new AbortController();
  app.addEventListener("close", () => ac.abort(), { once: true, signal: ac.signal });

  // Add listener for custom vision rules checkbox
  // Soft toggle to work nicer with Foundry's preview behaviour
  visionTab.querySelector(`input[name="flags.pf1.customVisionRules"]`).addEventListener(
    "change",
    async (event) => {
      toggleCustomVision(event.target.checked);
    },
    { signal: ac.signal }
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
    "pf1-changelog": () => {
      const chlog = foundry.applications.instances.get("pf1-changelog") ?? new pf1.applications.ChangeLog();
      chlog.render(true);
    },
    "pf1-documentation": () => pf1.applications.helpBrowser.openUrl("Help/Home"),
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
    true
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
  if (!game.users.activeGM?.isSelf) return;

  for (const t of canvas.tokens.placeables) {
    if (!t.actor) continue;

    // Skip tokens in combat to avoid too early expiration
    // TODO: Expire effects if the duration has explicitly run out.
    if (t.combatant?.combat?.started) continue;

    try {
      t.actor.expireActiveEffects({ event: "time" });
    } catch (err) {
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

  /** @type {TokenDocument[]} */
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

// Refresh skip state (alleviates sticky modifier issue #1572)
globalThis.addEventListener("focus", () => (pf1.skipConfirmPrompt = false), { passive: true });
