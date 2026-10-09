import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class ClassBrowser extends CompendiumBrowser {
  static typeName = "PF1.ClassPlural";
  static filterClasses = [
    filters.common.PackFilter,
    filters.class.ClassTypeFilter,
    filters.class.ClassHitDieFilter,
    filters.class.ClassBaseAttackBonusFilter,
    filters.class.ClassSkillPointsFilter,
    filters.class.ClassFortitudeFilter,
    filters.class.ClassReflexFilter,
    filters.class.ClassWillFilter,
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

  static icon = "pf-icon pf-barbute";
}
