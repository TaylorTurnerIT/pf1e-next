import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class SpellBrowser extends CompendiumBrowser {
  static typeName = "PF1.Spells";

  static types = ["spell"];

  static filterClasses = [
    filters.common.PackFilter,
    filters.spell.SpellSchoolFilter,
    filters.spell.SpellSubschoolFilter,
    filters.spell.SpellDescriptorFilter,
    filters.spell.SpellLearnedByClassFilter,
    filters.spell.SpellLearnedByDomainFilter,
    filters.spell.SpellLearnedBySubdomainFilter,
    filters.spell.SpellLearnedByBloodlineFilter,
    filters.spell.SpellLevelFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];

  static icon = "pf-icon pf-scroll-unfurled";

  static sortOrders = {
    ...super.sortOrders,
    sl: {
      property: "system.level",
      label: "PF1.SpellLevel",
      numeric: true,
    },
  };

  /** @override */
  static _prepareIndexing() {
    super._prepareIndexing();

    const summaryPath = "system.description.summary";
    if (!CONFIG.Item.compendiumIndexFields.includes(summaryPath)) {
      CONFIG.Item.compendiumIndexFields.push(summaryPath);
    }
  }

  /** @override */
  static _mapEntry(entry, pack) {
    const result = super._mapEntry(entry, pack);

    // BUG: This works extremely poorly if the compendium content is not translated fully.
    const and = game.i18n.localize("PF1.JoinAnd");
    const or = game.i18n.localize("PF1.JoinOr");
    const seeText = game.i18n.localize("PF1.SeeText").toLocaleLowerCase();
    const seeTextRe = new RegExp(`\\b${seeText}\\b`, "i");

    const splitExp = new RegExp(`,|\\b${or}\\b|\\b${and}\\b`, "i");

    const propMap = {};

    const prepareTrait = (systemPath, configPath) => {
      const entries = pf1.config[configPath];
      propMap[configPath] ??= foundry.utils.invertObject(entries);
      const inverted = propMap[configPath];

      const prop = foundry.utils.getProperty(result.system, systemPath) ?? [];

      const values = [...prop]
        .flatMap((c) =>
          c?.split(splitExp).map((type) => {
            /** @type {string} */
            const typeString = type.trim();
            if (seeTextRe.test(typeString)) return seeText?.trim();
            return typeString?.trim();
          }),
        )
        .filter((typeString) => typeString?.length)
        .map((key) => {
          if (key in entries) return key;
          if (key in inverted) return inverted[key];
          return key;
        });

      result.system[systemPath] = [...new Set(values)];
    };

    prepareTrait("descriptors", "spellDescriptors");
    prepareTrait("subschool", "spellSubschools");

    /** @type {Record<string, Record<string, number>>} */
    const learnedAtData = result.system.learnedAt ?? {};
    const learnedAtLevels = Object.values(learnedAtData).flatMap((learnedAtSource) =>
      Object.values(learnedAtSource ?? {}),
    );

    if (typeof result.system.level === "number") learnedAtLevels.push(result.system.level);
    // NOTE: This results in `level` being a number[] instead of a number like in the source data.
    result.system.level = [...new Set(learnedAtLevels)];

    return result;
  }
}
