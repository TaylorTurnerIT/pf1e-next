import { CompendiumBrowser } from "./compendium-browser.mjs";
import * as filters from "./filters/_module.mjs";

export class ItemBrowser extends CompendiumBrowser {
  static typeName = "PF1.Items";
  static filterClasses = [
    filters.common.PackFilter,
    filters.item.ItemTypeFilter,
    filters.item.WeaponTypeFilter,
    filters.item.WeaponSubtypeFilter,
    filters.item.WeaponPropertyFilter,
    filters.item.WeaponGroupFilter,
    filters.item.EquipmentTypeFilter,
    filters.item.EquipmentSubtypeFilter,
    filters.item.ItemSlotFilter,
    filters.item.ConsumableTypeFilter,
    filters.item.MiscItemTypeFilter,
    filters.item.ItemPriceFilter,
    filters.item.ItemCasterLevelFilter,
    filters.common.SourceFilter,
    filters.common.TagFilter,
  ];

  static icon = "pf-icon pf-battle-gear";

  static sortOrders = {
    ...super.sortOrders,
    price: {
      property: "system.price",
      label: "PF1.Price.Label",
      numeric: true,
    },
    cl: {
      property: "system.cl",
      label: "PF1.CasterLevel.Label",
      numeric: true,
    },
  };

  /** @override */
  static _mapEntry(entry, pack) {
    const result = super._mapEntry(entry, pack);

    // Remove equipmentSubtype if the item subtype should not have one
    const { subType, equipmentSubtype } = result.system;
    if (subType) {
      const equipmentSubtypes = Object.keys(pf1.config.equipmentTypes[subType] ?? {}).filter((o) => !o.startsWith("_"));
      if (equipmentSubtypes.length === 0) {
        // Clear equipmentSubtype if subType has no equipmentSubtypes
        result.system.equipmentSubtype = "";
      }
      else if (!equipmentSubtypes.includes(equipmentSubtype)) {
        // Default to first equipmentSubtype if current equipmentSubtype is invalid
        result.system.equipmentSubtype = equipmentSubtypes.at(0);
      }
    }

    const model = CONFIG.Item.dataModels[entry.type];
    result.isPhysical = model.isPhysical ?? false;

    if (result.isPhysical) {
      // Price display
      const unit = game.i18n
        .localize(`PF1.Currency.Inline.${pf1.config.currency.standard}`)
        .replace(/\s*\{value}\s*/, "");

      let price;
      if (entry instanceof Item)
        price = entry.system.getValue?.() ?? NaN;
      else {
        price = entry.flags?.["pf1-next"]?.cache?.price ?? entry.flags?.pf1?.cache?.price;
        if (price === undefined) {
          price = entry.system?.price?.base;
          const unit = entry.system?.price?.unit || pf1.config.currency.standard;
          price = pf1.utils.currency.merge({ [unit]: price });
        }
        price ??= NaN;
      }

      if (!Number.isNaN(price)) {
        let value;
        if (Number.isFinite(price)) {
          if (price === 0 && entry.system.artifact)
            value = "–";
          else
            value = pf1.utils.i18n.numberFormat(pf1.utils.limitPrecision(price / pf1.config.currency.standardRate, 2));
        }

        result.details.push({
          id: "price",
          icon: "fa-solid fa-coins",
          label: "PF1.Price.Label",
          value,
          unit,
        });
      }
    }

    return result;
  }

  _getAdditionalIndexFields(fields) {
    super._getAdditionalIndexFields(fields);

    fields.push("system.artifact");
  }
}
