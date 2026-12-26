import { ConfigWrapper } from "./abstract/config-wrapper.mjs";
import { AbpConfig } from "./abp-config.mjs";

/**
 * World rules configuration dialog.
 */
export class RulesConfig extends ConfigWrapper {
  static PREFIX = "PF1.Application.Settings.Rules.Groups.";

  static SETTINGS = [
    {
      id: "optional",
      keys: [
        "unchainedActionEconomy",
        "useFractionalBaseBonuses",
        "critConfirm",
        "cybertech",
        "abpMode",
        "abpScope",
      ],
    },
    {
      id: "interpretations",
      keys: [
        "npcProficiencies",
        "armorMultiplierToWeapons",
      ],
    },
    {
      id: "homebrew",
      keys: [
        "spellPointCost",
        "coinWeight",
        "alternativeReachCornerRule",
        "eitr",
      ],
    },
  ];

  static DEFAULT_OPTIONS = {
    id: "pf1-rules-config",
    classes: ["rules-config", "settings"],
    window: {
      icon: "fa-solid fa-graduation-cap",
      title: "PF1.Application.Settings.Rules.Title",
    },
    actions: {
      openAbpConfig: this._onOpenAbpConfig,
    },
  };

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    if (partId === "footer" && game.user?.isGM) {
      context.buttons = [
        {
          type: "button",
          label: "PF1.SETTINGS.Next.ABP.ConfigMenu.Button",
          icon: "fa-solid fa-sliders",
          action: "openAbpConfig",
        },
        ...context.buttons,
      ];
    }

    return context;
  }

  /**
   * Open the Automatic Bonus Progression preset & tweaks dialog.
   *
   * @this {RulesConfig}
   * @param {PointerEvent} _event
   * @param {HTMLElement} _target
   */
  static _onOpenAbpConfig(_event, _target) {
    new AbpConfig().render({ force: true });
  }
}
