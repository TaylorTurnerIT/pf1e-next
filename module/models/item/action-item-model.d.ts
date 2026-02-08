export {};

declare module "./action-item-model.mjs" {
  interface ActionItemModel {
    /**
     * @hidden
     */
    constructor: typeof ActionItemModel;

    /**
     * Display item and its actions in quick actions and token HUD.
     */
    showInQuickbar?: boolean;
    /**
     * Show item in combat tab.
     */
    showInCombat?: boolean;
    effectNotes?: Array<FreeText>;
    attackNotes?: Array<FreeText>;
    actions: Array<pf1.components.Action>;
  }
}
