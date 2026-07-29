export {};

declare module "./trap-model.mjs" {
  interface TrapModel {
    /**
     * @hidden
     */
    constructor: typeof TrapModel;

    bypass: keyof typeof pf1.config.traps.bypass;
    cr: {
      offset: number;
      total: number;
    };
    disarm: number;
    duration: {
      value: string;
      units: DurationType;
    };
    effect: HTML;
    notes: HTML;
    perception: number;
    reset: {
      type: keyof typeof pf1.config.traps.reset;
      value: string;
      units: DurationType;
    };
    trigger: {
      type: keyof typeof pf1.config.traps.trigger;
      value: Formula;
      vision: keyof typeof pf1.config.traps.vision;
      units: DurationType;
    };
    type: keyof typeof pf1.config.traps.types;
    technology: boolean;
  }
}
