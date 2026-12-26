import * as PF1CONST from "./const.mjs";
import {
  AbpConfig,
  AbpConfigModel,
  ABP_MODE_CHOICES,
  ABP_SCOPE_CHOICES,
  ExperienceConfig,
  ExperienceConfigModel,
  HealthConfig,
  HealthConfigModel,
  IntegrationConfig,
  IntegrationConfigModel,
  PerformanceConfig,
  PerformanceConfigModel,
  SourcesConfig,
  SourcesConfigModel,
  UserExperienceConfig,
  RulesConfig,
  SkillPresetConfig,
  SkillPresetConfigModel,
} from "@app/settings/_module.mjs";

/**
 * System of Units wrapper
 *
 * @internal
 */
export class SystemOfUnits {
  /**
   * Current system of units ID.
   *
   * @type {"metric" | "imperial"}
   */
  system;
  /**
   * Is this in metric?
   *
   * @type {boolean}
   */
  metric;
  /**
   * Is this in imperial?
   *
   * @type {boolean}
   */
  imperial;

  /**
   * @param {"metric" | "imperial"} system
   */
  constructor(system) {
    const isMetric = system === "metric";

    Object.defineProperties(this, {
      system: {
        value: system,
        writable: false,
        configurable: false,
      },
      metric: {
        value: isMetric,
        writable: false,
        configurable: false,
      },
      imperial: {
        value: !isMetric,
        writable: false,
        configurable: false,
      },
    });
  }
}

/**
 * Register System Settings
 */
export function registerSystemSettings() {
  const { fields } = foundry.data;

  /**
   * Track the system version upon which point a migration was last applied
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "systemMigrationVersion", {
    scope: "world",
    type: new fields.StringField({ initial: "0.0.0" }),
    config: false,
    onChange: (value) => {
      // Remove interaction blocker if updated to current version
      if (value === PF1CONST.MIGRATION_SCHEMA_VERSION) {
        foundry.applications.instances.get("pf1-interaction-blocker")?.close({ force: true });
      }
    },
  });

  /**
   * Is this the first launch of the world?
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "firstLaunch", {
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: false,
  });

  /**
   * Active party actor ID (`"__unset__"` before initial setup, `""` if none active).
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "activeParty", {
    scope: "world",
    type: new fields.StringField({ initial: "__unset__", blank: true }),
    config: false,
    onChange: () => {
      ui.actors?.render({ parts: ["directory"] });
    },
  });

  /**
   * Track when the last changelog was shown
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "changelogVersion", {
    scope: "client",
    type: new fields.StringField({ initial: "0.74.9" }),
    config: false,
  });

  /**
   * Don't automatically show changelog
   */
  // cSpell:disable-next-line
  game.settings.register(PF1CONST.SYSTEM_ID, "dontShowChangelog", {
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false,
  });

  // Rules configuration
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "rules", {
    name: "PF1.Application.Settings.Rules.Title",
    label: "PF1.Application.Settings.Rules.Button",
    hint: "PF1.Application.Settings.Rules.Hint",
    icon: "fa-solid fa-graduation-cap",
    type: RulesConfig,
    restricted: false, // Visible to normal users, not editable
  });

  // Automatic Bonus Progression configuration menu
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "abpConfigMenu", {
    name: "PF1.SETTINGS.Next.ABP.ConfigMenu.Title",
    label: "PF1.SETTINGS.Next.ABP.ConfigMenu.Button",
    hint: "PF1.SETTINGS.Next.ABP.ConfigMenu.Hint",
    icon: "fa-solid fa-sliders",
    type: AbpConfig,
    restricted: true,
  });

  // Health configuration
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "healthConfig", {
    name: "PF1.Application.Settings.Health.Title",
    label: "PF1.Application.Settings.Health.Label",
    hint: "PF1.Application.Settings.Health.Hint",
    icon: "fa-solid fa-heartbeat",
    type: HealthConfig,
    restricted: true,
  });
  game.settings.register(PF1CONST.SYSTEM_ID, "healthConfig", {
    scope: "world",
    default: new HealthConfigModel(),
    type: HealthConfigModel,
    config: false,
    requiresReload: true,
    // onChange: () => pf1.utils.refreshActors(), // Excessive if reloading instantly
  });

  // Experience configuration
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "experienceConfig", {
    name: "PF1.Application.Settings.Experience.Title",
    label: "PF1.Application.Settings.Experience.Label",
    hint: "PF1.Application.Settings.Experience.Hint",
    icon: "fa-solid fa-book",
    type: ExperienceConfig,
    restricted: true,
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "experienceConfig", {
    scope: "world",
    default: new ExperienceConfigModel(),
    type: ExperienceConfigModel,
    config: false,
    onChange: () => pf1.utils.refreshActors({ renderOnly: true }),
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "skills", {
    type: SkillPresetConfigModel,
    default: new SkillPresetConfigModel(),
    config: false,
    onChange: () => {
      // Regenerate cache; restart preferable
      pf1.utils.packs.skills = null;
      pf1.utils.packs.generateSkillCache();
    },
    scope: "world",
  });

  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "skills", {
    name: "PF1.Application.Settings.SkillPresets.Title",
    label: "PF1.Application.Settings.SkillPresets.Button",
    hint: "PF1.Application.Settings.SkillPresets.Hint",
    icon: "fas fa-book",
    type: SkillPresetConfig,
    restricted: false,
  });

  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "ux", {
    name: "PF1.Application.Settings.UX.Title",
    label: "PF1.Application.Settings.UX.Button",
    hint: "PF1.Application.Settings.UX.Hint",
    icon: "fa-solid fa-hands-asl-interpreting",
    type: UserExperienceConfig,
    restricted: false,
  });

  // Default source filters
  game.settings.register(PF1CONST.SYSTEM_ID, "sources", {
    scope: "world",
    default: new SourcesConfigModel(),
    type: SourcesConfigModel,
    config: false,
    requiresReload: false,
  });

  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "sources", {
    name: "PF1.Application.Settings.Sources.Title",
    label: "PF1.Application.Settings.Sources.Button",
    hint: "PF1.Application.Settings.Sources.Hint",
    restricted: true,
    icon: "fa-solid fa-filter",
    type: SourcesConfig,
  });

  // Additional menus

  /*
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "transparency", {
    name: "Transparency",
    hint: "Control what information is public.",
    icon: "fa-solid fa-eye",
    type: TransparencyConfig,
  });
  */

  // USER EXPERIENCE

  /**
   * Option to automatically collapse Item Card descriptions
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "autoCollapseItemCards", {
    name: "PF1.SETTINGS.Chat.AutoCollapse",
    hint: "PF1.SETTINGS.Chat.AutoCollapseHint",
    scope: "client",
    type: new fields.BooleanField({ initial: true }),
    config: false, // in ux menu
    onChange: () => ui.chat.render(), // BUG: This doesn't work
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "keepCardHeader", {
    name: "PF1.SETTINGS.Chat.KeepHeader",
    hint: "PF1.SETTINGS.Chat.KeepHeaderHint",
    scope: "client",
    type: new fields.BooleanField({ initial: true }),
    config: false, // in ux menu
    onChange: () => ui.chat.render(), // BUG: This doesn't work
  });

  /**
   * Option to hide chat buttons
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "hideChatButtons", {
    name: "PF1.SETTINGS.Chat.HideButtons",
    hint: "PF1.SETTINGS.Chat.HideButtonsHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
    onChange: () => ui.chat.render(),
  });

  /**
   * Use Dual Heal by default
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "dualHeal", {
    name: "PF1.SETTINGS.DualHealDefault",
    hint: "PF1.SETTINGS.DualHealDefaultHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /**
   * Skip action dialog
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "skipActionDialogs", {
    name: "PF1.SETTINGS.SkipDialogs.Action",
    hint: "PF1.SETTINGS.SkipDialogs.ActionHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /**
   * Skip roll confirmation dialogs.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "skipRollDialogs", {
    name: "PF1.SETTINGS.SkipDialogs.Roll",
    hint: "PF1.SETTINGS.SkipDialogs.RollHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /**
   * Skip destructive action confirmation dialogs.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "skipDestructivePrompts", {
    name: "PF1.SETTINGS.SkipDialogs.Destructive",
    hint: "PF1.SETTINGS.SkipDialogs.DestructiveHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /**
   * Skip apply damage dialog.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "skipApplyDamageDialogs", {
    name: "PF1.SETTINGS.SkipDialogs.ApplyDamage",
    hint: "PF1.SETTINGS.SkipDialogs.ApplyDamageHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /*
   * When skipping an action dialog prompt still place the template if one is configured
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "placeMeasureTemplateOnQuickRolls", {
    name: "PF1.SETTINGS.MeasureOnQuickUse",
    hint: "PF1.SETTINGS.MeasureOnQuickUseHint",
    scope: "client",
    type: new fields.BooleanField({ initial: true }),
    config: false, // in ux menu
  });

  /**
   * Invert filter Shift-clicking
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "invertSectionFilterShiftBehaviour", {
    name: "PF1.SETTINGS.Sheet.InvertFilters",
    hint: "PF1.SETTINGS.Sheet.InvertFiltersHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  /**
   * Clear targets after attack
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "clearTargetsAfterAttack", {
    name: "PF1.SETTINGS.Chat.ClearTargets",
    hint: "PF1.SETTINGS.Chat.ClearTargetsHint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in ux menu
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "compendiumViewMode", {
    name: "PF1.CompendiumBrowser.Settings.ViewMode",
    hint: "PF1.CompendiumBrowser.Settings.ViewModeHint",
    scope: "client",
    type: new fields.StringField({
      initial: "grid",
      required: true,
      blank: false,
      choices: {
        grid: "PF1.CompendiumBrowser.ViewMode.grid",
        list: "PF1.CompendiumBrowser.ViewMode.list",
      },
    }),
    config: false, // in ux menu
  });

  /*
  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "accessibility", {
    name: "Accessibility",
    hint: "Accessibility options",
    icon: "fa-solid fa-eye",
    type: AccessibilityConfig,
  });
  */

  game.settings.register(PF1CONST.SYSTEM_ID, "performance", {
    scope: "client",
    default: new PerformanceConfigModel(),
    type: PerformanceConfigModel,
    config: false,
    onChange: (value) => {
      pf1.settings.performance = value;
    },
  });

  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "performance", {
    name: "PF1.Application.Settings.Performance.Title",
    label: "PF1.Application.Settings.Performance.Button",
    hint: "PF1.Application.Settings.Performance.Hint",
    restricted: false,
    icon: "fa-solid fa-gauge",
    type: PerformanceConfig,
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "integration", {
    type: IntegrationConfigModel,
    default: new IntegrationConfigModel(),
    scope: "world",
    config: false,
    requiresReload: true,
  });

  game.settings.registerMenu(PF1CONST.SYSTEM_ID, "integration", {
    name: "PF1.Application.Settings.Integration.Title",
    label: "PF1.Application.Settings.Integration.Label",
    hint: "PF1.Application.Settings.Integration.Hint",
    restricted: true,
    icon: "fa-solid fa-check-to-slot",
    type: IntegrationConfig,
  });

  // MEASURING

  /**
   * System of Units
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "units", {
    name: "PF1.SETTINGS.Units.System",
    hint: "PF1.SETTINGS.Units.SystemHint",
    scope: "world",
    type: new fields.StringField({
      initial: "imperial",
      required: true,
      blank: false,
      choices: {
        imperial: "PF1.SETTINGS.Units.Imperial",
        metric: "PF1.SETTINGS.Units.Metric",
      },
    }),
    config: true,
    requiresReload: true,
    onChange: () => {
      pf1.settings.distance = new SystemOfUnits(pf1.utils.getDistanceSystem(), true);
      pf1.settings.weight = new SystemOfUnits(pf1.utils.getWeightSystem(), false);
    },
  });

  /**
   * System of units override for distances.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "distanceUnits", {
    name: "PF1.SETTINGS.Units.Distance",
    hint: "PF1.SETTINGS.Units.DistanceHint",
    scope: "world",
    type: new fields.StringField({
      initial: "default",
      required: true,
      blank: false,
      choices: {
        default: "PF1.Default",
        imperial: "PF1.SETTINGS.Units.ImperialDistance",
        metric: "PF1.SETTINGS.Units.MetricDistance",
      },
    }),
    config: true,
    requiresReload: true,
    onChange: () => {
      pf1.settings.distance = new SystemOfUnits(pf1.utils.getDistanceSystem(), true);
    },
  });

  /**
   * System of units override for weights.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "weightUnits", {
    name: "PF1.SETTINGS.Units.Weight",
    hint: "PF1.SETTINGS.Units.WeightHint",
    scope: "world",
    type: new fields.StringField({
      initial: "default",
      required: true,
      blank: false,
      choices: {
        default: "PF1.Default",
        imperial: "PF1.SETTINGS.Units.ImperialWeight",
        metric: "PF1.SETTINGS.Units.MetricWeight",
      },
    }),
    config: true,
    requiresReload: true,
    onChange: () => {
      pf1.settings.weight = new SystemOfUnits(pf1.utils.getWeightSystem(), false);
    },
  });

  /**
   * Overland speed variant for metric.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "overlandMetricVariant", {
    name: "PF1.SETTINGS.OverlandVariant.Label",
    hint: "PF1.SETTINGS.OverlandVariant.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "rounded",
      required: true,
      blank: false,
      choices: {
        rounded: "PF1.SETTINGS.OverlandVariant.metric.rounded",
        exact: "PF1.SETTINGS.OverlandVariant.metric.exact",
      },
    }),
    config: true,
    onChange: (/** @type {boolean} */ value) => {
      pf1.settings.overlandVariant = value;
    },
  });

  // OPTIONAL RULES

  /**
   * Option to use the Fractional Base Bonuses optional ruleset.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", {
    name: "PF1.SETTINGS.VariantRules.FractionalBaseBonuses",
    hint: "PF1.SETTINGS.VariantRules.FractionalBaseBonusesHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in rules config
    requiresReload: true,
    onChange: (value) => {
      pf1.settings.fractional = value;
    },
  });

  // RULES AS INTERPRETED

  /**
   * Option to automatically apply armor weight and cost multipliers to weapons
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "armorMultiplierToWeapons", {
    name: "PF1.SETTINGS.RulesAsInterpreted.ArmorMultiplierToWeapons",
    hint: "PF1.SETTINGS.RulesAsInterpreted.ArmorMultiplierToWeaponsHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: false, // in rules config
    onChange: () => pf1.utils.refreshActors(),
  });

  /**
   * Unchained action economy
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "unchainedActionEconomy", {
    name: "PF1.SETTINGS.RevisedActionEconomy.Name",
    hint: "PF1.SETTINGS.RevisedActionEconomy.Hint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in rules config
    onChange: () => pf1.utils.refreshActors({ renderOnly: true }),
  });

  /**
   * Cybertech
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "cybertech", {
    name: "PF1.SETTINGS.Cybertech",
    hint: "PF1.SETTINGS.CybertechHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in rules config
    onChange: () => pf1.utils.refreshActors({ renderOnly: true }),
  });

  // Armor as DR

  /**
   * Critical confirmation rolls
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "critConfirm", {
    name: "PF1.SETTINGS.CriticalConfirm",
    hint: "PF1.SETTINGS.CriticalConfirmHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: false, // in config rules
  });

  /**
   * Scrolling health required permission
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "healthPermission", {
    name: "PF1.SETTINGS.HealthDisplay.Label",
    hint: "PF1.SETTINGS.HealthDisplay.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "OBSERVER",
      required: true,
      blank: false,
      choices: {
        NONE: "PF1.SETTINGS.HealthDisplay.AnyPermission",
        LIMITED: "OWNERSHIP.LIMITED",
        OBSERVER: "OWNERSHIP.OBSERVER",
        OWNER: "OWNERSHIP.OWNER",
      },
    }),
    config: true,
  });

  // VISION

  /**
   * Special Vision Needs Selection
   *
   * Formerly: "Low-light Vision Mode"
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "lowLightVisionMode", {
    name: "PF1.SETTINGS.Vision.RequiresSelection",
    hint: "PF1.SETTINGS.Vision.RequiresSelectionHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: true,
    onChange: () => {
      // Refresh canvas sight
      canvas.perception.update(
        { initializeLighting: true, initializeVision: true, refreshLighting: true, refreshVision: true },
        true,
      );
    },
  });

  /**
   * Shared Vision sharing style.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "sharedVisionMode", {
    name: "PF1.SETTINGS.Vision.Sharing",
    hint: "PF1.SETTINGS.Vision.SharingHint",
    scope: "world",
    type: new fields.NumberField({
      initial: 0,
      choices: {
        0: "PF1.SETTINGS.Vision.SharingWithoutSelection",
        1: "PF1.SETTINGS.Vision.SharingWithSelection",
      },
    }),
    config: false, // Hidden as it is unused; TODO: Re-implement #187's setting usage or remove setting/feature completely
    onChange: () => canvas.perception.update({ refreshLighting: true, refreshVision: true }, true),
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "guaranteedVision", {
    name: "PF1.SETTINGS.Vision.Guaranteed",
    hint: "PF1.SETTINGS.Vision.GuaranteedHint",
    scope: "world",
    type: new fields.StringField({
      initial: "OBSERVER",
      required: true,
      blank: false,
      choices: {
        OBSERVER: "OWNERSHIP.OBSERVER",
        OWNER: "OWNERSHIP.OWNER",
      },
    }),
    config: true,
    onChange: () => canvas.perception.update({ refreshLighting: true, refreshVision: true }, true),
  });

  /**
   * Enable vision for player characters by default.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "characterVision", {
    name: "PF1.SETTINGS.Vision.PCDefault",
    hint: "PF1.SETTINGS.Vision.PCDefaultHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: true,
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "pcDisposition", {
    name: "PF1.SETTINGS.Token.PCDisposition",
    hint: "PF1.SETTINGS.Token.PCDispositionHint",
    scope: "world",
    type: new fields.StringField({
      initial: "FRIENDLY",
      required: true,
      blank: false,
      choices: {
        NONE: "PF1.NoOverride",
        FRIENDLY: "TOKEN.DISPOSITION.FRIENDLY",
        NEUTRAL: "TOKEN.DISPOSITION.NEUTRAL",
      },
    }),
    config: true,
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "npcDisposition", {
    name: "PF1.SETTINGS.Token.NPCDisposition",
    hint: "PF1.SETTINGS.Token.NPCDispositionHint",
    scope: "world",
    type: new fields.StringField({
      initial: "NONE",
      required: true,
      blank: false,
      choices: {
        NONE: "PF1.NoOverride",
        NEUTRAL: "TOKEN.DISPOSITION.NEUTRAL",
        HOSTILE: "TOKEN.DISPOSITION.HOSTILE",
      },
    }),
    config: true,
  });

  game.settings.register(PF1CONST.SYSTEM_ID, "systemVision", {
    name: "PF1.SETTINGS.Vision.SystemControl",
    hint: "PF1.SETTINGS.Vision.SystemControlHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: true,
    onChange: (value) => {
      pf1.settings.vision = value;

      for (const app of foundry.applications.instances
        .values()
        .filter((app) => app instanceof foundry.applications.sheets.TokenConfig)) {
        app.render();
      }

      // Initialize lighting is required for LLV to take effect
      canvas.perception.update({ initializeLighting: true, refreshLighting: true, refreshVision: true }, true);
    },
  });

  // HOMEBREW

  /**
   * Set coin weight
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "coinWeight", {
    name: "PF1.SETTINGS.Houserules.CoinDivisor",
    hint: "PF1.SETTINGS.Houserules.CoinDivisorHint",
    scope: "world",
    type: new fields.NumberField({ initial: 50, integer: true, min: 0 }),
    config: false, // in rules config
    requiresReload: true,
  });

  /**
   * Default spell point cost
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "spellPointCost", {
    name: "PF1.SETTINGS.Houserules.SpellPointCost",
    hint: "PF1.SETTINGS.Houserules.SpellPointCostHint",
    scope: "world",
    type: new pf1.models.fields.FormulaField({ initial: "1 + @sl" }),
    config: false, // in rules config
    onChange: () => pf1.utils.refreshSheets({ reset: false }),
  });

  /**
   * Alternative reach corner rule
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "eitr", {
    name: "PF1.SETTINGS.Houserules.EitR",
    hint: "PF1.SETTINGS.Houserules.EitRHint",
    scope: "world",
    type: new fields.StringField({
      initial: "none",
      choices: {
        none: "PF1.Disabled",
        pc: "PF1.Application.ActorSelector.PlayerActors",
        all: "PF1.All",
      },
      required: true,
      blank: false,
    }),
    config: false, // in rules config
    onChange: (value) => {
      pf1.settings.eitr = value;
    },
    requiresReload: true,
  });

  /**
   * Alternative reach corner rule
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "alternativeReachCornerRule", {
    name: "PF1.SETTINGS.Houserules.AltReach",
    hint: "PF1.SETTINGS.Houserules.AltReachHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in rules config
    onChange: (value) => {
      pf1.settings.altReach = value;
    },
  });

  /**
   * Allow proficiencies on NPCs.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "npcProficiencies", {
    name: "PF1.SETTINGS.Houserules.NPCProficiencies",
    hint: "PF1.SETTINGS.Houserules.NPCProficienciesHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: false, // in rules config
    onChange: (value) => {
      pf1.settings.npcProficiencies = value;
      pf1.utils.refreshSheets({ reset: false });
    },
  });

  // TOKENS / CONDITIONS

  /**
   * Display default token conditions alongside system ones
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "coreEffects", {
    name: "PF1.SETTINGS.CoreEffects.Label",
    hint: "PF1.SETTINGS.CoreEffects.Hint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    requiresReload: true,
  });

  /**
   * Hide token conditions
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "hideTokenConditions", {
    name: "PF1.SETTINGS.HideEffects.Label",
    hint: "PF1.SETTINGS.HideEffects.Hint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    requiresReload: true,
  });

  // TRANSPARENCY

  /**
   * Obfuscate roll details from non-observers.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "obscureInlineRolls", {
    name: "PF1.SETTINGS.Chat.ObscureInlineRolls",
    hint: "PF1.SETTINGS.Chat.ObscureInlineRollsHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    requiresReload: true,
  });

  /**
   * Hide DCs.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "obscureSaveDCs", {
    name: "PF1.SETTINGS.Chat.ObscureSaveDCs",
    hint: "PF1.SETTINGS.Chat.ObscureSaveDCsHint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: true,
    requiresReload: true,
  });

  // COMBAT

  game.settings.register(PF1CONST.SYSTEM_ID, "initiativeTiebreaker", {
    name: "PF1.SETTINGS.InitTiebreaker.Label",
    hint: "PF1.SETTINGS.InitTiebreaker.Hint",
    scope: "world",
    type: new fields.BooleanField({ initial: true }),
    config: true,
    requiresReload: true,
  });

  // TARGETING

  /**
   * Disable targets for attack cards
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "disableAttackCardTargets", {
    name: "PF1.SETTINGS.Chat.NoTargets",
    hint: "PF1.SETTINGS.Chat.NoTargetsHint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: true,
  });

  /**
   * Compendiums hidden from Compendium Browser
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "hiddenCompendiums", {
    scope: "world",
    type: new fields.SetField(new fields.StringField({ blank: false, required: true })),
    config: false,
  });

  // PF1E-NEXT

  /**
   * Active ruleset variant (strict Paizo 1PP RAW default vs optional EitR 2021)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "rulesetVariant", {
    name: "PF1.SETTINGS.Next.RulesetVariant.Label",
    hint: "PF1.SETTINGS.Next.RulesetVariant.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "paizo_1pp",
      required: true,
      blank: false,
      choices: {
        paizo_1pp: "PF1.SETTINGS.Next.RulesetVariant.Paizo1PP",
        eitr_2021: "PF1.SETTINGS.Next.RulesetVariant.EitR2021",
      },
    }),
    config: true,
    onChange: (value) => {
      pf1.settings.rulesetVariant = value;
      pf1.utils.refreshActors();
    },
  });

  /**
   * Automatic Bonus Progression mode (orthogonal to rulesetVariant; disabled by default)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "abpMode", {
    name: "PF1.SETTINGS.Next.ABP.Mode.Label",
    hint: "PF1.SETTINGS.Next.ABP.Mode.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "disabled",
      required: true,
      blank: false,
      choices: { ...ABP_MODE_CHOICES },
    }),
    config: false, // in rules config and abpConfigMenu
    onChange: (value) => {
      pf1.settings.abpMode = value;
      pf1.utils.refreshActors();
    },
  });

  /**
   * Automatic Bonus Progression actor scope (defaults to PCs to protect printed NPC statblocks)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "abpScope", {
    name: "PF1.SETTINGS.Next.ABP.Scope.Label",
    hint: "PF1.SETTINGS.Next.ABP.Scope.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "pc",
      required: true,
      blank: false,
      choices: { ...ABP_SCOPE_CHOICES },
    }),
    config: false, // in rules config and abpConfigMenu
    onChange: (value) => {
      pf1.settings.abpScope = value;
      pf1.utils.refreshActors();
    },
  });

  /**
   * Automatic Bonus Progression preset and modular community tweak overrides
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "abpConfig", {
    name: "PF1.SETTINGS.Next.ABP.Config.Label",
    hint: "PF1.SETTINGS.Next.ABP.Config.Hint",
    scope: "world",
    default: new AbpConfigModel(),
    type: AbpConfigModel,
    config: false, // in abpConfigMenu
    onChange: (value) => {
      pf1.settings.abpConfig = value;
      pf1.utils.refreshActors();
    },
  });

  /**
   * Visibility of NPC DCs and AC on combat cards
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "showNpcDcAndAc", {
    name: "PF1.SETTINGS.Next.ShowNpcDcAndAc.Label",
    hint: "PF1.SETTINGS.Next.ShowNpcDcAndAc.Hint",
    scope: "world",
    type: new fields.StringField({
      initial: "gm-only",
      required: true,
      blank: false,
      choices: {
        "gm-only": "PF1.SETTINGS.Next.ShowNpcDcAndAc.GmOnly",
        always: "PF1.SETTINGS.Next.ShowNpcDcAndAc.Always",
      },
    }),
    config: true,
    onChange: (value) => {
      pf1.settings.showNpcDcAndAc = value;
    },
  });

  /**
   * Automatically apply resolved damage from combat cards
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "autoApplyDamage", {
    name: "PF1.SETTINGS.Next.AutoApplyDamage.Label",
    hint: "PF1.SETTINGS.Next.AutoApplyDamage.Hint",
    scope: "world",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    onChange: (value) => {
      pf1.settings.autoApplyDamage = value;
    },
  });

  /**
   * Fail-closed GM-routed automatic damage application policy (default strictly "off")
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "autoApplyFastPlayMode", {
    name: "Auto-Apply Fast-Play Mode",
    hint: "Controls optional GM-routed automatic damage application. Default is Off.",
    scope: "world",
    type: new fields.StringField({
      initial: "off",
      required: true,
      blank: false,
      choices: {
        off: "Off (Manual Only)",
        "gm-only": "GM-Originated Rolls Only",
        "authenticated-owner": "GM and Authenticated Actor Owner",
      },
    }),
    default: "off",
    config: true,
  });

  /**
   * Knowledge check rules mode (strict Paizo 1PP RAW default vs optional PF2e-style progressive recall)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "knowledgeRulesMode", {
    name: "Knowledge Check Rules Mode",
    hint: "Paizo 1PP RAW allows one attempt per creature with no retries. PF2e-Style Progressive Recall (Homebrew) allows continuing to try with escalating DCs (+2/+5/+10) until you fail.",
    scope: "world",
    type: new fields.StringField({
      initial: "paizo_1pp",
      required: true,
      blank: false,
      choices: {
        paizo_1pp: "Paizo 1PP RAW (No Retries)",
        pf2e_progressive: "PF2e-Style Progressive Recall (Homebrew: Retry Until Fail)",
      },
    }),
    default: "paizo_1pp",
    config: true,
  });

  /**
   * Sanitized per-species GM-approved Known Lore facts (GM-write, world-read)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "knownLore", {
    name: "Known Lore",
    scope: "world",
    type: Object,
    default: { version: 1, entries: {} },
    config: false,
  });

  /**
   * Opt-in canvas tactical overlays (AoO, flanking, cover, reach)
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "tacticalOverlaysEnabled", {
    name: "PF1.SETTINGS.Next.TacticalOverlays.Label",
    hint: "PF1.SETTINGS.Next.TacticalOverlays.Hint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    onChange: (value) => {
      pf1.settings.tacticalOverlaysEnabled = value;
    },
  });

  /**
   * Opt-in gentle viewport pan & token selection when an owned combatant's turn starts
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "autoPanOnTurn", {
    name: "PF1.SETTINGS.Next.AutoPanOnTurn.Label",
    hint: "PF1.SETTINGS.Next.AutoPanOnTurn.Hint",
    scope: "client",
    type: new fields.BooleanField({ initial: false }),
    config: true,
    onChange: (value) => {
      pf1.settings.autoPanOnTurn = value;
    },
  });

  /**
   * Private GM-only attack & spell hydration snapshots stored strictly in client
   * `window.localStorage` (`scope: "client"`, Master Spec v2.5 L7.1) so Foundry VTT
   * NEVER writes secret target stats, hidden tokens, or private receipts to the world
   * database or replicates them over the WebSocket wire.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "gmAttackSnapshots", {
    scope: "client",
    config: false,
    type: new fields.ObjectField({ initial: {} }),
    default: {},
  });

  /**
   * Private GM-only NPC combat & resource undo/redo history stored strictly in client
   * `window.localStorage` (`scope: "client"`, Master Spec v2.5 L7.1) so Foundry VTT
   * NEVER writes NPC history, buff names, or hidden combat deltas to the world DB
   * or replicates them over WebSockets to player clients.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "gmNpcResourceHistory", {
    scope: "client",
    config: false,
    type: new fields.ObjectField({ initial: {} }),
    default: {},
  });

  /**
   * Optional table privacy toggle (Master Spec v2.5 L7.1): allows GMs to disable
   * automatic HP/condition document mutations on hidden/SECRET targets so even ordinary
   * Foundry actor updates stay off the wire until applied manually.
   */
  game.settings.register(PF1CONST.SYSTEM_ID, "allowAutoHiddenTargetMutation", {
    name: "Allow Automatic Hidden-Target Document Mutation",
    hint: "When disabled, automatic chat-card Apply All skips hidden/SECRET targets so their Actor updates stay off the wire until applied manually.",
    scope: "world",
    config: true,
    type: new fields.BooleanField({ initial: true }),
    default: true,
  });

  // Define setting cache
  Object.defineProperty(pf1, "settings", {
    value: {
      // System vision
      vision: game.settings.get(PF1CONST.SYSTEM_ID, "systemVision"),
      // Performance settings
      performance: game.settings.get(PF1CONST.SYSTEM_ID, "performance"),
      // Weight system of units
      weight: new SystemOfUnits(pf1.utils.getWeightSystem(), false),
      // Distance system of units
      distance: new SystemOfUnits(pf1.utils.getDistanceSystem(), true),
      // Alt 10 ft diagonal reach
      altReach: game.settings.get(PF1CONST.SYSTEM_ID, "alternativeReachCornerRule"),
      // Fractional bonuses
      fractional: game.settings.get(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses"),
      // NPC proficiencies
      npcProficiencies: game.settings.get(PF1CONST.SYSTEM_ID, "npcProficiencies"),
      // Overland variant
      overlandVariant: game.settings.get(PF1CONST.SYSTEM_ID, "overlandMetricVariant"),
      // Hide conditions
      hideConditions: game.settings.get(PF1CONST.SYSTEM_ID, "hideTokenConditions"),
      // Elephant in the Room
      eitr: game.settings.get(PF1CONST.SYSTEM_ID, "eitr"),
      // PF1e-Next ruleset variant
      rulesetVariant: game.settings.get(PF1CONST.SYSTEM_ID, "rulesetVariant"),
      // PF1e-Next Automatic Bonus Progression
      abpMode: game.settings.get(PF1CONST.SYSTEM_ID, "abpMode"),
      abpScope: game.settings.get(PF1CONST.SYSTEM_ID, "abpScope"),
      abpConfig: game.settings.get(PF1CONST.SYSTEM_ID, "abpConfig"),
      // PF1e-Next NPC DC & AC visibility
      showNpcDcAndAc: game.settings.get(PF1CONST.SYSTEM_ID, "showNpcDcAndAc"),
      // PF1e-Next auto-apply damage
      autoApplyDamage: game.settings.get(PF1CONST.SYSTEM_ID, "autoApplyDamage"),
      // PF1e-Next opt-in canvas tactical overlays
      tacticalOverlaysEnabled: game.settings.get(PF1CONST.SYSTEM_ID, "tacticalOverlaysEnabled"),
    },
    enumerable: false,
    writable: false,
    configurable: false,
  });
}

/**
 * Settings cache
 *
 * @internal
 * @type {SettingsCache}
 */
export const settings = {};
