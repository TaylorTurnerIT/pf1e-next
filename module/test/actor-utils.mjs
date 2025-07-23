import { fetchPackEntryData } from "./utils.mjs";

/**
 * @param {object} data - Additional data merged into the actor to be created
 * @returns {Promise<ActorPF>} The created actor
 */
export const createTestActor = async (data = {}) => {
  const createData = foundry.utils.mergeObject(
    {
      name: "PF1 Crash Test Dummy",
      type: "character",
      system: {
        abilities: {
          str: { value: 12 },
          dex: { value: 14 },
          con: { value: 16 },
          int: { value: 13 },
          wis: { value: 15 },
          cha: { value: 17 },
        },
      },
      flags: {
        pf1: {
          forTesting: true,
        },
      },
    },
    data
  );

  return Actor.implementation.create(createData);
};

/**
 * Adds an item from a compendium to an actor
 *
 * @param {ActorPF} actor - The actor to which the item will be added
 * @param {string} packName - The compendium's name in which the item can be found
 * @param {string} itemName - The name of the item to be added
 * @param {object} [extraData={}] - Additional data to be merged into the item's data
 * @returns {Promise<ItemPF>} The item added to the actor
 */
export const addCompendiumItemToActor = async (actor, packName, itemName, extraData = {}) => {
  const packItemData = await fetchPackEntryData(packName, itemName, true);
  const data = foundry.utils.mergeObject(packItemData, extraData, { inplace: false });
  foundry.utils.mergeObject(data, {
    flags: {
      pf1: {
        forTesting: true,
      },
    },
  });

  const item = await Item.implementation.create(data, { parent: actor });
  return item;
};

/**
 * Opens the sheet and closes it.
 * This could emit errors on its own in some cases, so it can be an important test.
 *
 * @param {object} shared - The shared context for this batch of tests.
 * @param {import("@ethaks/fvtt-quench").QuenchBatchContext} context - Quench context
 * @param {object} [options] - Optional options to pass.
 * @param {string} [options.altName] - An alternate name to give to the test.
 */
export const unitTest_renderActorSheet = (shared, context, options = { altName: null }) => {
  const { describe, before, it, expect } = context;

  describe(options.altName ?? "render sheet", function () {
    let sheet;
    before(() => {
      sheet = shared.actor.sheet;
    });

    it("sheet should be an ActorSheet", function () {
      expect(sheet instanceof foundry.appv1.sheets.ActorSheet).to.be.true;
    });

    it("sheet should render", async function () {
      await sheet._render(true);
      await sheet.close({ force: true });
    });
  });
};
