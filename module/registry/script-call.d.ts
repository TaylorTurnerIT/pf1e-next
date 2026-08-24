export {};

declare module "./script-call.mjs" {
  interface ScriptCallCategory {
    /**
     * Item types this script call is valid for
     */
    itemTypes: Set<string>;
    /**
     * Category description
     */
    info: string;
    /**
     * Can this script call cancel execution?
     */
    cancelable?: boolean;
  }

  interface ScriptCalls extends Registry<ScriptCallCategory> {
    constructor: typeof ScriptCalls;
  }
}
