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

      let diff;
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
}
