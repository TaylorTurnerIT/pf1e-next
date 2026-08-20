import { ConfigWrapper } from "./abstract/config-wrapper.mjs";

export class RulesConfig extends ConfigWrapper {
  static PREFIX = "PF1.Application.Settings.Rules.Groups.";

  static SETTINGS = [
    {
      id: "optional",
      keys: [
        "allowBackgroundSkills",
        "unchainedActionEconomy",
        "useFractionalBaseBonuses",
        "critConfirm",
        "cybertech",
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
  };
}
