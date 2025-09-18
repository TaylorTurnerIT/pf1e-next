import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class FeatBrowser extends CompendiumBrowser {
  static typeName = "PF1.Feats";
  static filterClasses = [
    filters.common.PackFilter,
    filters.feat.FeatTypeFilter,
    filters.feat.FeatClassFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];
}
