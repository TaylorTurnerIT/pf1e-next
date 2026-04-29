import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class BuffBrowser extends CompendiumBrowser {
  static documentName = "Item";
  static typeName = "PF1.Buffs";
  static filterClasses = [
    filters.common.PackFilter,
    filters.buff.BuffTypeFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];

  static icon = "pf-icon pf-embrassed-energy";
}
