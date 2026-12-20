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

  /** @override */
  static _mapEntry(entry, pack) {
    const result = super._mapEntry(entry, pack);

    // const model = CONFIG.Actor.dataModels[entry.type];

    // CR display
    let cr;
    if (entry instanceof Actor)
      cr = entry.system.getCR?.({ step: true }) ?? NaN;
    else
      cr = entry.flags?.["pf1-next"]?.cache?.cr ?? entry.flags?.pf1?.cache?.cr ?? NaN;

    if (cr > 0) {
      result.details.push({
        id: "cr",
        icon: "fa-solid fa-skull",
        label: "PF1.CR.Abbr",
        value: pf1.utils.fractionalToString(pf1.utils.CR.fromStep(cr)),
      });
    }

    return result;
  }
}
