import { ItemPhysicalPF } from "./item-physical.mjs";

/** @import { WeightData } from "@documents/item/item-physical.mjs" */

/**
 * Container item
 *
 * Bags, backpacks, chests, etc.
 *
 * @deprecated
 */
export class ItemContainerPF extends ItemPhysicalPF {
  /** @override */
  static system = Object.freeze({
    ...super.system,
    hasIdentifier: true,
    hasActions: false,
  });

  /**
   * @protected
   * @param {object[]} itemsData Item creation data
   * @param {object} [options={}] Additional options
   * @returns {Promise<this>} Promise to the updated document.
   */
  async createContainerContent(itemsData, options = {}) {
    itemsData = Array.isArray(itemsData) ? itemsData : [itemsData];

    const itemOptions = foundry.utils.deepClone(options);
    const user = game.user;

    const actuallyCreated = [];
    const updateData = { system: { items: {} } };

    // Iterate over data to create
    for (const itemData of itemsData) {
      // Find unique ID
      do {
        itemData._id = foundry.utils.randomID(16);
      } while (this.system.items[itemData._id] !== undefined);

      // Create temporary item
      const item = new Item.implementation(itemData);

      // Run pre-create workflow
      let allowed = (await item._preCreate(itemData, options, game.user)) ?? true;
      allowed &&= options.noHook || Hooks.call("preCreateItem", item, itemData, itemOptions, user.id);
      if (allowed === false) {
        console.debug(`PF1 | Item creation prevented during pre-create`);
        continue;
      }

      // Update _stats
      item.updateSource({
        _stats: {
          coreVersion: game.version,
          systemVersion: game.system.version,
          createdTime: Date.now(),
          lastModifiedBy: user.id,
        },
      });

      updateData.system.items[itemData._id] = item.toObject();
      actuallyCreated.push(itemData._id);
    }

    await this.update(updateData, { pf1: { createContained: actuallyCreated } });

    // Mimic createEmbeddedDocuments()
    const created = this.items.filter((i) => actuallyCreated.includes(i.id));
    if (options.renderSheet !== false) {
      for (const item of created) item.sheet.render(true);
    }
    return created;
  }

  async deleteContainerContent(data, context = {}) {
    const ids = new Set(Array.isArray(data) ? data : [data]);

    const embeddedName = "ContainerContent";
    const user = game.user;

    const updateData = { system: { items: {} } };

    const actuallyDeleted = [];

    // Iterate over data to delete
    for (const id of ids) {
      const item = this.items.get(id);

      // Run pre-delete workflow
      let allowed = (await item._preDelete(context, user)) ?? true;
      allowed &&= context.noHook || Hooks.call(`preDelete${embeddedName}`, item, context, user.id);
      if (allowed === false) {
        console.debug(`PF1 | ${embeddedName} deletion prevented during pre-delete`);
        continue;
      }

      updateData.system.items[`-=${id}`] = null;
      actuallyDeleted.push(id);
    }

    await this.update(updateData, { pf1: { removeContained: actuallyDeleted } });
  }

  async updateContainerContents(data) {
    data = Array.isArray(data) ? data : [data];

    const embeddedName = "ContainerContent";
    const user = game.user;
    const options = { diff: true };

    const actuallyUpdated = [];
    const updateData = { system: { items: {} } };

    // Difference each update against existing data
    for (const changes of data) {
      if (!changes._id) throw new Error("You must provide an id for every Embedded Document in an update operation");

      const item = this.items.get(changes._id);

      let diff = {};
      try {
        diff = item.updateSource(changes, { dryRun: true, fallback: false });
      } catch (err) {
        console.error(err);
        continue;
      }

      // Run pre-update workflow
      let allowed = (await item._preUpdate(diff, options, user)) ?? true;
      allowed &&= options.noHook || Hooks.call(`preUpdate${embeddedName}`, item, diff, options, user.id);
      if (allowed === false) {
        console.debug(`PF1 | ${embeddedName} update prevented during pre-update`);
        continue;
      }

      diff._stats = {
        coreVersion: game.version,
        systemVersion: game.system.version,
        modifiedTime: Date.now(),
        lastModifiedBy: user.id,
      };

      updateData.system.items[changes._id] = diff;
      actuallyUpdated.push(changes._id);
    }

    await this.update(updateData, { pf1: { updateContained: actuallyUpdated } });
  }

  /**
   * @deprecated Use {@link pf1.models.item.ContainerModel.getTotalCurrency} instead.
   * @param {object} [options] - Additional options affecting how the value is returned
   * @param {boolean} [options.inLowestDenomination=false] - Whether to return the value in copper, or in gold (default)
   * @returns {number} The total amount of currency this item contains, in gold pieces
   */
  getTotalCurrency({ inLowestDenomination = false } = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#getTotalCurrency() is deprecated in favor of ContainerModel#getTotalCurrency()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getTotalCurrency({ inLowestDenomination });
  }

  /**
   * Converts currencies to the given currency type
   *
   * @deprecated
   * @param {CoinType} type - Converts as much currency as possible to this type.
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive] - Was this from user interaction?
   * @returns {Promise<this>} The updated item
   */
  convertCurrency(type = "pp", options = {}) {
    foundry.utils.logCompatibilityWarning("ItemContainerPF#convertCurrency() is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    const cp = this.getTotalCurrency({ inLowestDenomination: true });

    const currency = pf1.utils.currency.convert(cp, type, { pad: true });

    return this.update({ system: { currency } });
  }

  /**
   * @deprecated Use {@link pf1.models.item.ContainerModel.getCoinWeight()} instead.
   */
  _calculateCoinWeight() {
    foundry.utils.logCompatibilityWarning(
      "ItemContainerPF#_calculateCoinWeight() is deprecated in favor of ContainerModel#getCoinWeight()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.system.getCoinWeight();
  }

  /** @inheritDoc */
  async getChatData(options = {}) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    const currency = pf1.utils.currency.merge(this.system.currency, pf1.config.currency.base);

    // Contents value
    const cpValueAll = this.system.getValue?.({ sellValue: 1, recursive: true, inLowestDenomination: true }) ?? 0;
    const cpValueSelf = this.system.getValue?.({ sellValue: 1, recursive: false, inLowestDenomination: true }) ?? 0;
    const cpValue = cpValueAll - cpValueSelf - currency;

    const totalValue = pf1.utils.currency.uniform(cpValue);
    const inlineTotalValue = Object.entries(totalValue).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    commonProps.push({
      text: game.i18n.localize("PF1.Containers.Contents.Value") + ": " + pf1.utils.i18n.join(inlineTotalValue),
    });

    // Currency
    const uniformCurrency = pf1.utils.currency.uniform(currency);
    const inlineCurrency = Object.entries(uniformCurrency).map(([key, value]) =>
      game.i18n.format(`PF1.Currency.Inline.${key}`, { value })
    );
    commonProps.push({ text: game.i18n.localize("PF1.Currency.Label") + ": " + pf1.utils.i18n.join(inlineCurrency) });

    return result;
  }
}
