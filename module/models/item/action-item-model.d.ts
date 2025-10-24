export {};

declare module "./action-item-model.mjs" {
  interface ActionItemModel {
    /**
     * Display item and its actions in quick actions and token HUD.
     */
    showInQuickbar?: boolean;
    /**
     * Show item in combat tab.
     */
    showInCombat?: boolean;
    effectNotes?: Array<string>;
    attackNotes?: Array<string>;
    actions?: Array<pf1.components.ItemAction>;
  }
}
