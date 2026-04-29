import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class RaceBrowser extends CompendiumBrowser {
  static typeName = "PF1.CompendiumBrowser.Category.races";
  static filterClasses = [
    filters.common.PackFilter,
    filters.race.CreatureTypeFilter,
    filters.race.CreatureSubTypeFilter,
    filters.race.CreatureSizeFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];

  static icon = "pf-icon pf-kenku-head";
}
