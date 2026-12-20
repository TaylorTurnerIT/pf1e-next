import * as PF1CONST from "../const.mjs";
import { createTestActor } from "./actor-utils.mjs";
import { fetchPackEntryData } from "./utils.mjs";

/**
 * Item Weight tests
 */
export const registerItemWeightTests = () => {
  quench.registerBatch(
    "pf1.item-weight",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      let actor;
      const items = {};
      let settingUnits, settingWeightUnits;

      const configurations = [
        { units: "imperial", weightUnits: "default" },
        { units: "metric", weightUnits: "default" },
        { units: "imperial", weightUnits: "metric" },
        { units: "metric", weightUnits: "imperial" },
      ];

      before(async () => {
        // Use permanent actor to allow testing regular item creation calls
        actor = await createTestActor({});

        // Create world item
        const acid = await fetchPackEntryData("pf1-next.items", "Acid");
        const pack = game.packs.get("pf1-next.items");
        items.worldAcid = await game.items.importFromCompendium(pack, acid.id);
        items.embeddedAcid = await Item.implementation.create(acid.toObject(), { parent: actor });

        settingUnits = game.settings.get(PF1CONST.SYSTEM_ID, "units");
        settingWeightUnits = game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits");
      });

      after(async () => {
        await items.embeddedAcid.sheet.close({ submit: false });
        await items.worldAcid.sheet.close({ submit: false });
        await items.worldAcid.delete();
        await actor.sheet.close({ submit: false });
        await actor.delete();

        await game.settings.set(PF1CONST.SYSTEM_ID, "units", settingUnits);
        await game.settings.set(PF1CONST.SYSTEM_ID, "weightUnits", settingWeightUnits);
      });

      for (const { units, weightUnits } of configurations) {
        describe(`Using ${units} units and ${weightUnits} weight units:`, function () {
          this.timeout(15_000); // These are slow tests
          before(async () => {
            await game.settings.set(PF1CONST.SYSTEM_ID, "units", units);
            await game.settings.set(PF1CONST.SYSTEM_ID, "weightUnits", weightUnits);
            actor.reset();
          });

          it("Settings should be applied correctly", () => {
            expect(game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits")).to.equal(weightUnits);
            expect(game.settings.get(PF1CONST.SYSTEM_ID, "units")).to.equal(units);
            let expectedSystem = weightUnits;
            if (expectedSystem === "default") expectedSystem = units;
            expect(pf1.utils.getWeightSystem()).to.equal(expectedSystem);
          });

          for (const kind of ["world", "embedded"]) {
            describe(`${kind.capitalize()} item 'Acid'`, function () {
              this.timeout(15_000); // These are slow tests
              let item, getItemSheetWeight, getActorSheetCarried;
              before(async () => {
                item = items[`${kind}Acid`];
                await item.update({ "system.quantity": 1, "system.weight.value": 1 });
                getItemSheetWeight = async () => {
                  await item.sheet.render(true);
                  return item.sheet.element.querySelector("input[name='system.weight.value']").value;
                };
                getActorSheetCarried = async () => {
                  await actor.sheet.render(true);
                  return actor.sheet.element.querySelector(".inventory-tags.tag-list span").textContent;
                };
              });
              it("should have quantity of 1", () => {
                expect(item.system.quantity).to.equal(1);
              });
              it("should have a weight of 1 lbs/0.5 kg", () => {
                expect(item.system.weight.total).to.equal(1);
                expect(item.system.weight.converted.value).to.equal(pf1.utils.convertWeight(1));
                expect(item.system.weight.converted.total).to.equal(pf1.utils.convertWeight(1));
              });
              it("should display correct weight", async () => {
                expect(await getItemSheetWeight()).to.equal(getPresentationForWeight(1));
              });
              it("should have a price of 10g", () => {
                expect(item.system.price).to.equal(10);
              });

              if (kind === "embedded") {
                it("should add its weight to the actor", async () => {
                  expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(1));
                  expect(await getActorSheetCarried()).to.equal(getCarriedPresentationForWeight(1));
                });
              }

              describe("with a quantity of 2", () => {
                before(async () => {
                  await item.update({ "system.quantity": 2 });
                });

                it("should have a total weight of 2 lbs/1 kg", async () => {
                  expect(item.system.quantity).to.equal(2);
                  expect(item.system.weight.total).to.equal(2);
                  expect(item.system.weight.converted.value).to.equal(pf1.utils.convertWeight(1));
                  expect(item.system.weight.converted.total).to.equal(pf1.utils.convertWeight(2));
                  expect(await getItemSheetWeight()).to.equal(getPresentationForWeight(2));
                });
                it("should have a sell value of 10g", () => {
                  expect(item.system.getValue()).to.equal(20);
                  expect(item.system.getValue({ type: "resale" })).to.equal(10);
                  expect(item.system.price).to.equal(10);
                });

                if (kind === "embedded") {
                  it("should add its weight to the actor", async () => {
                    expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(2));
                    expect(await getActorSheetCarried()).to.equal(getCarriedPresentationForWeight(2));
                  });
                }

                describe("and a weight value of 10", () => {
                  before(async () => {
                    await item.update({ "system.weight.value": 10 });
                  });

                  it("should have a total weight of 20 lbs/10 kg", async () => {
                    expect(item.system.quantity).to.equal(2);
                    expect(item.system.weight.total).to.equal(20);
                    expect(item.system.weight.converted.value).to.equal(pf1.utils.convertWeight(10));
                    expect(item.system.weight.converted.total).to.equal(pf1.utils.convertWeight(20));
                    expect(await getItemSheetWeight()).to.equal(getPresentationForWeight(20));
                  });

                  if (kind === "embedded") {
                    it("should add its weight to the actor", async () => {
                      expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(20));
                      expect(await getActorSheetCarried()).to.equal(getCarriedPresentationForWeight(20));
                    });
                  }
                });
              });
            });
          }
        });
      }
    },
    { displayName: "PF1: Item – Weight and Price" },
  );
};

/**
 * Returns a weight's presentation as it its shown in item sheets
 *
 * @param {number} weight - The weight for which a string is generated
 * @returns {string} The weight's presentation
 */
const getPresentationForWeight = (weight) => pf1.utils.convertWeight(weight).toFixed(2);

/**
 * Returns a weight's presentation as it its shown in the actor sheet's carried weight tag
 *
 * @param {number} weight - The weight for which a string is generated
 * @returns {string} The weight's presentation
 */
const getCarriedPresentationForWeight = (weight) => {
  let usystem = game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits"); // override
  if (usystem === "default") usystem = game.settings.get(PF1CONST.SYSTEM_ID, "units");
  const displayWeight = pf1.utils.limitPrecision(pf1.utils.convertWeight(weight), 1, "round");
  if (usystem === "metric") return _loc("PF1.CarryLabelKg", { kg: displayWeight });
  else return _loc("PF1.Carry.Label", { lbs: displayWeight });
};
