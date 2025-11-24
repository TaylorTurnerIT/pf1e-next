export {};

declare module "./buff-model.mjs" {
  interface BuffModel {
    active?: boolean;
    level?: number;
    duration?: {
      value?: string;
      units?: keyof typeof pf1.config.effectDurations;
      end?: DurationEndEvents;
    };
    conditions?: Set<string>;
    hideFromToken?: boolean;
  }
}
