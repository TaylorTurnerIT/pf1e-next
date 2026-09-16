/**
 * The various {@link Application}s used by the Pathfinder 1e system.
 *
 * @module
 */

import "./compendium-browser/compendium-browser.mjs";

export * as actor from "./actor/_module.mjs";
export * as item from "./item/_module.mjs";
export * as component from "./component/_module.mjs";
export * as settings from "./settings/_module.mjs";
export * as compendiumBrowser from "./compendium-browser/_module.mjs";
export * as journal from "./journal/_module.mjs";
export * as mixin from "./mixins/_module.mjs";
export * as html from "./html/_module.mjs";
export * as sidebar from "./sidebar/_module.mjs";
import "./token/_module.mjs";

export { ActionSelector } from "./action-selector.mjs";
export { TokenSelector } from "./token-selector.mjs";
export { ActionDialog } from "./action-dialog.mjs";
export { AlignmentChangeEditor } from "./alignment-change-editor.mjs";
export { CategorizedItemPicker } from "./categorized-item-picker.mjs";
export { ChangeLog } from "./change-log.mjs";
export { CurrencyTransfer } from "./currency-transfer.mjs";
export { DamageTypeSelector } from "./damage-type-selector.mjs";
export { DamageResistanceSelector } from "./damage-resistance-selector.mjs";
export { EntrySelector } from "./entry-selector.mjs";
export * from "./set-editor.mjs";
export * from "./map-editor.mjs";
export { ItemSelector } from "./item-selector.mjs";
export * from "./help-browser.mjs";
export { Widget_ItemPicker } from "./item-picker.mjs";
export { GridPicker } from "./grid-picker.mjs";
export { LevelUpForm } from "./level-up.mjs";
export { PointBuyCalculator } from "./point-buy-calculator.mjs";
export * from "./spellbook-manager.mjs";
export { ScriptEditor } from "./script-editor.mjs";
export { SensesSelector } from "./senses-selector.mjs";
export { SkillEditor } from "./skill-editor.mjs";
export { ContentSourceEditor } from "./content-source-editor.mjs";
export { TraitSelector } from "./trait-selector.mjs";
export { FlagSelector } from "./flag-selector.mjs";
export { SpeedEditor } from "./speed-editor.mjs";
export { VisionSharingSheet } from "./vision-sharing.mjs";
export { ExperienceDistributor } from "./experience-distributor.mjs";
export * from "./change-editor.mjs";
export * from "./context-note-editor.mjs";
export * from "./item-creation-editor.mjs";
export * from "./modification-editor.mjs";

export { Troubleshooter } from "./troubleshooter.mjs";

export { ActorSelector } from "./actor-selector.mjs";
export { SplitStack } from "./split-stack.mjs";
export { HTMLEditor } from "./html-editor.mjs";
export * from "./target-selector.mjs";

export { ApplyDamage } from "./apply-damage.mjs";

export { MaterialSelector } from "./material-selector.mjs";

export { MacroWizard } from "./macro-wizard.mjs";

/**
 * {@link CompendiumBrowser}s for the various compendiums.
 *
 * @type {Record<string, CompendiumBrowser>}
 */
export const compendiums = {};
