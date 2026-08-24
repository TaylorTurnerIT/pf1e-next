import { AbstractSettingsApplication } from "./abstract/abstract-settings.mjs";

export {};

declare module "./experinece.mjs" {
  interface ExperienceConfigModel extends foundry.abstract.DataModel<any> {
    disable: boolean;
    track: "fast" | "medium" | "slow" | "custom";
    custom: {
      formula: string;
    };
    openDistributor: boolean;
  }

  interface ExperienceConfig extends AbstractSettingsApplication<ExperienceConfigModel> {
    constructor: typeof ExperienceConfig;
  }
}
