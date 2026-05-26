import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class FeatBrowser extends CompendiumBrowser {
  static typeName = "PF1.CompendiumBrowser.Category.feats";
  static filterClasses = [
    filters.common.PackFilter,
    filters.feat.FeatTypeFilter,
    filters.feat.TraitTypeFilter,
    filters.feat.FeatClassFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];

  /** @override */
  static _prepareIndexing() {
    super._prepareIndexing();

    const summaryPath = "system.description.summary";
    if (!CONFIG.Item.compendiumIndexFields.includes(summaryPath)) {
      CONFIG.Item.compendiumIndexFields.push(summaryPath);
    }
  }

  static icon = "pf-icon pf-hand";
}
