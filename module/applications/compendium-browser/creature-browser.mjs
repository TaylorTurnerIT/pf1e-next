import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class CreatureBrowser extends CompendiumBrowser {
  static documentName = "Actor";
  static typeName = "PF1.Creatures";
  static filterClasses = [
    filters.common.PackFilter,
    filters.creature.ActorTypeFilter,
    filters.creature.CreatureCRFilter,
  ];

  static icon = "pf-icon pf-sea-dragon";
}
