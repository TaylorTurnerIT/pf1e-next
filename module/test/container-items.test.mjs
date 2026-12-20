import * as PF1CONST from "../const.mjs";
import { createTestActor } from "./actor-utils.mjs";
import { fetchPackEntryData } from "./utils.mjs";

export const registerContainerItemTests = () => {
  quench.registerBatch(
    "pf1.container-items",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /**
       * Handles a shared context to pass between functions
       *
       * @type {object}
       */
      const shared = {};
      /** @type {pf1.documents.ActorPF} */
      let actor;
      const messages = [];
      /** @type {Record<string, pf1.documents.ItemPF>} */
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
        shared.actor = actor;

        settingUnits = game.settings.get(PF1CONST.SYSTEM_ID, "units");
        settingWeightUnits = game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits");
      });
      after(async () => {
        await actor.delete();

        // Clean messages
        await ChatMessage.deleteDocuments(messages.map((o) => o.id));

        // Reset settings
        await game.settings.set(PF1CONST.SYSTEM_ID, "units", settingUnits);
        await game.settings.set(PF1CONST.SYSTEM_ID, "weightUnits", settingWeightUnits);
      });

      describe("basic container item", () => {
        before(async () => {
          items.container = await Item.create(
            {
              name: "Some Container",
              type: "container",
            },
            { parent: actor },
          );
        });

        it("should be able to be added to an actor", () => {
          expect(items.container.system).to.be.instanceOf(pf1.models.item.ContainerModel);
        });
        it("should have an empty 'items' collection", () => {
          expect(items.container.system.items).to.be.instanceOf(foundry.utils.Collection);
          expect(items.container.system.items.contents.length).to.equal(0);
        });
        it("should add no weight to actor", () => {
          expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(0);
        });
        it("should render a sheet", async () => {
          await items.container.sheet.render(true);
          expect(items.container.sheet.rendered, "sheet is rendered").to.be.true;
          items.container.sheet.close({ submit: false });
        });
      });

      for (const { units, weightUnits } of configurations) {
        describe(`Using ${units} units and ${weightUnits} weight units:`, function () {
          this.timeout(15_000); // These are too slow tests
          before(async () => {
            await game.settings.set(PF1CONST.SYSTEM_ID, "units", units);
            await game.settings.set(PF1CONST.SYSTEM_ID, "weightUnits", weightUnits);
            actor.reset();
          });

          it("Settings should be applied correctly", () => {
            expect(game.settings.get(PF1CONST.SYSTEM_ID, "weightUnits")).to.equal(weightUnits);
            expect(game.settings.get(PF1CONST.SYSTEM_ID, "units")).to.equal(units);
          });

          describe("alchemist's fire in a container", () => {
            const quantity = 10;
            // weight is 1
            const cost = 20; // gp

            before(async () => {
              const itemData = await fetchPackEntryData("pf1-next.items", "Alchemist's Fire", true);
              itemData.system.quantity = quantity;
              pf1.utils.container.markParent(itemData, items.container);
              items.alchemistsFire = await Item.create(itemData, { parent: actor });
            });
            after(async () => {
              await items.alchemistsFire.delete();
            });

            it("should be able to be added to the container", () => {
              expect(items.container.system.items.contents.length).to.equal(1);
              expect(items.alchemistsFire.container).to.equal(items.container);
              expect(items.alchemistsFire.system).to.be.instanceOf(pf1.models.item.WeaponModel);
            });
            it("should add to the container's weight", () => {
              expect(items.container.system.weight.total).to.equal(quantity);
              expect(items.container.system.weight.contents).to.equal(quantity);
              expect(items.container.system.weight.total).to.equal(items.alchemistsFire.system.weight.value * quantity);
              expect(items.container.system.weight.total).to.equal(items.alchemistsFire.system.weight.total);
            });
            it("should add the weight of the item to the actor", () => {
              expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(quantity));
            });
            it("should increase the container's value", () => {
              expect(items.container.system.getValue({ recursive: true })).to.equal(quantity * cost * pf1.config.currency.standardRate);
            });
            it("should increase the actor's total item value in the sheet", () => {
              expect(actor.sheet.calculateTotalItemValue({ inLowestDenomination: true, recursive: true })).to.equal(cost * quantity * pf1.config.currency.standardRate);
              expect(actor.sheet.calculateSellItemValue({ inLowestDenomination: true, recursive: true })).to.equal(cost * quantity * pf1.config.currency.standardRate / 2);
            });

            describe("should be usable from inside the container and", () => {
              let msg;
              before(async () => {
                const usage = await items.alchemistsFire.use({ skipDialog: true, options: { measureTemplate: false } });
                msg = usage.shared.message;
                messages.push(msg);
              });

              it("create a message", () => {
                expect(msg).to.be.instanceOf(ChatMessage.implementation);
              });
              it("have the right formula", () => {
                expect(msg.system.rolls.attacks[0].attack.formula).to.equal("1d20 + 2[Dexterity]");
              });
              it("reduced its quantity by 1", () => {
                expect(items.alchemistsFire.system.quantity).to.equal(quantity - 1);
              });
              it("reduced the container's weight", () => {
                expect(items.container.system.weight.total).to.equal(quantity - 1);
                expect(items.container.system.weight.contents).to.equal(quantity - 1);
              });
              it("and reduced the actor's weight", () => {
                expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(quantity - 1));
              });
              it("reduced the container's overall value", () => {
                expect(items.container.system.getValue({ recursive: true })).to.equal((quantity - 1) * cost * pf1.config.currency.standardRate);
              });
              it("reduced the actor's total item value in the sheet", () => {
                expect(actor.sheet.calculateTotalItemValue({ inLowestDenomination: true, recursive: true })).to.equal((quantity - 1) * cost * pf1.config.currency.standardRate);
                expect(actor.sheet.calculateSellItemValue({ inLowestDenomination: true, recursive: true })).to.equal((quantity - 1) * cost * pf1.config.currency.standardRate / 2);
              });
            });

            describe("with weight reduction", () => {
              before(async () => {
                await items.alchemistsFire.update({ "system.quantity": 90 });
                // NOTE: This value is to be kept until the last test in this configuration and only cleaned up after that
                await items.container.update({ "system.weight.reduction.percent": 50 });
              });
              after(async () => {
                await items.container.update({ "system.weight.reduction.percent": 0 });
              });

              it("should have the right quantity", () => {
                expect(items.alchemistsFire.system.quantity).to.equal(90);
              });
              it("should have the right weight", () => {
                expect(items.container.system.weight.total).to.equal(45);
                expect(items.container.system.weight.contents).to.equal(90);
              });
              it("should increase the actor's carried weight", () => {
                expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(45));
              });
            });

            describe("and own container weight", () => {
              before(async () => {
                // NOTE: This value is to be kept until the last test in this configuration and only cleaned up after that
                await items.container.update({ "system.weight.value": 10 });
              });

              it("should have the right total weight", () => {
                expect(items.container.system.weight.value).to.equal(10);
                expect(items.container.system.weight.total).to.equal(55);
              });
              it("should have the right contents weight", () => {
                expect(items.container.system.weight.contents).to.equal(90);
                expect(items.container.system.weight.converted.contents).to.equal(pf1.utils.convertWeight(90));
              });
              it("should increase the actor's carried weight", () => {
                expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(pf1.utils.convertWeight(55));
              });
            });
          });

          describe("with currency", () => {
            before(async () => {
              await items.container.update({
                system: {
                  currency: {
                    gp: 100,
                    sp: 50,
                  },
                },
              });
            });
            after(async () => {
              await items.container.update({ "system.currency": { pp: 0, gp: 0, sp: 0, cp: 0 } });
            });

            it("should have the correct value", () => {
              /** @type {pf1.models.item.ContainerModel} */
              const system = items.container.system;
              expect(system.getValue({ recursive: true, inLowestDenomination: false })).to.equal(105);
              expect(system.getCurrency({ inLowestDenomination: false })).to.equal(105);
              expect(system.getValue({ recursive: true, inLowestDenomination: true })).to.equal(10_500);
              expect(system.getCurrency({ inLowestDenomination: true })).to.equal(10_500);
            });
            it("should have the right weight", () => {
              /** @type {pf1.models.item.ContainerModel} */
              const system = items.container.system;
              console.log(items.container);
              expect(system.weight.total).to.equal(11.5);
              expect(system.weight.currency).to.equal(1.5);
            });
            it("should add its weight to the actor", () => {
              expect(actor.system.attributes.encumbrance.carriedWeight).to.equal(
                pf1.utils.limitPrecision(pf1.utils.convertWeight(11.5), 1, "round"),
              );
            });
            it("should add its value to the actor", () => {
              // BUG: these functions ignore coins
              expect(actor.sheet.calculateTotalItemValue({ recursive: true })).to.equal(105);
              expect(actor.sheet.calculateSellItemValue({ recursive: true })).to.equal(105);
            });

            describe("and own value", () => {
              before(async () => {
                await items.container.update({ "system.price": 100 });
              });
              after(async () => {
                await items.container.update({
                  "system.price": 0,
                  "system.weight.value": 0,
                  "system.weight.reduction.percent": 0,
                });
              });

              it("should have the correct value", () => {
                expect(items.container.system.getValue({ recursive: true })).to.equal(155);
                expect(items.container.system.getCurrency()).to.equal(105);
              });
              it("should add its value to the actor", () => {
                expect(actor.sheet.calculateTotalItemValue({ recursive: true })).to.equal(205);
                expect(actor.sheet.calculateSellItemValue({ recursive: true })).to.equal(155);
              });
            });
          });
        });
      }
    },
    { displayName: "PF1: Item – Containers" },
  );
};
