import { ConfigWrapper } from "./abstract/config-wrapper.mjs";

export class UserExperienceConfig extends ConfigWrapper {
  static PREFIX = "PF1.Application.Settings.UX.Groups.";

  static SETTINGS = [
    {
      id: "chat",
      keys: [
        "autoCollapseItemCards",
        "keepCardHeader",
        "hideChatButtons",
      ],
    },
    {
      id: "prompts",
      keys: [
        "skipActionDialogs",
        "skipRollDialogs",
        "skipDestructivePrompts",
        "skipApplyDamageDialogs",
      ],
    },
    {
      id: "actions",
      keys: [
        "placeMeasureTemplateOnQuickRolls",
        "clearTargetsAfterAttack",
      ],
    },
    {
      id: "misc",
      keys: [
        "invertSectionFilterShiftBehaviour",
        "dualHeal",
        "compendiumViewMode",
      ],
    },
  ];

  static DEFAULT_OPTIONS = {
    id: "pf1-user-experience-config",
    classes: ["user-experience-config"],
    window: {
      icon: "fa-solid fa-hands-asl-interpreting",
      title: "PF1.Application.Settings.UX.Title",
    },
  };
}
