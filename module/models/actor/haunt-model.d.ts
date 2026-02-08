import { Trait } from "@root/documents/components/trait.mjs";

export {};

declare module "./haunt-model.mjs" {
  type HauntTemplate = keyof typeof pf1.config.hauntTemplates;

  interface HauntModel {
    /**
     * @hidden
     */
    constructor: typeof HauntModel;

    attributes: {
      hp: {
        value: number;
        offset: number;
        base: number;
        max: number;
      };
      init: {
        value: number;
        total: number;
      };
    };

    traits: {
      size: ActorSize;
    };

    details: {
      alignment: Alignment;
      area: {
        size: number;
        type: CONST.MEASURED_TEMPLATE_TYPES;
      };
      aura: {
        custom: boolean;
        school: FreeText | SpellSchool;
      };
      cl: number;
      cr: {
        offset: number;
        total: number;
      };
      destruction: HTML;
      effect: HTML;
      notes: HTML;
      notice: {
        dc: number;
        desc: FreeText;
        value: FreeText; // "Skills"?
      };
      reset: {
        value: string;
        units: DurationType;
      };
      trigger: FreeText;
      weakness: FreeText;
      xp: {
        value: number;
      };
    };

    templates: Trait<HauntTemplate>;
  }
}
