export {};

declare module "./buff-model.mjs" {
  interface BuffModel {
    active?: boolean;
    level?: number;
    duration?: {
      value?: string;
      units?: string;
      end?: keyof typeof pf1.config.durationEndEvents;
    };
    conditions?: Set<string>;
    hideFromToken?: boolean;
  }
}
