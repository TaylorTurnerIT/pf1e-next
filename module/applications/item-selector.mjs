import { AbstractDocumentSelector } from "@app/abstract-document-selector.mjs";

/** @import { ItemSelectorOptions } from "./item-selector"; */

/**
 * A specialized form application for selecting an Item from a list of available choices
 *
 * Used for example with ammo selector.
 *
 * @hideconstructor
 */
export class ItemSelector extends AbstractDocumentSelector {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    actor: undefined,
    items: undefined,
    filterFunc: undefined,
    selected: null,
    window: {
      title: "PF1.Application.ItemSelector.Title",
    },
    empty: true,
  };

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.items ||= options.actor?.items || [];
    return options;
  }

  /** @type {Item[]} */
  get documents() {
    return this.options.items;
  }

  /* -------------------------------------------- */

  async _getSections() {
    let itemList = this.options.filterFunc
      ? // eslint-disable-next-line unicorn/no-array-callback-reference -- intentional
        this.options.items.filter(this.options.filterFunc)
      : [...this.options.items];

    const collator = pf1.utils.i18n.sortCollator;
    itemList.sort((a, b) => collator.compare(a.name, b.name));

    itemList = itemList.map((item) => {
      return {
        id: item.id,
        name: item.name,
        img: item.img,
        isOwner: item.actor?.isOwner || false,
        extras: [
          {
            label: "PF1.Application.ItemSelector.Quantity",
            value: item.system.quantity,
          },
        ],
      };
    });

    return [
      {
        id: "items",
        label: "PF1.Application.ItemSelector.Items",
        documents: itemList,
      },
    ];
  }
}
