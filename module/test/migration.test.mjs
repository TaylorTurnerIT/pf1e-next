export function registerMigrationTests() {
  quench.registerBatch(
    "pf1.migration",
    async (context) => {
      const { describe, before, it, expect } = context;

      describe("Basics", function () {
        const itemData = {
          name: "dummy",
          type: "weapon",
          system: {
            actionType: "mwak",
            description: {
              value: "stabby stick",
            },
            activation: {
              type: "standard",
            },
            measureTemplate: {},
            powerAttack: {
              multiplier: "50",
            },
            flimflam: 500,
          },
        };

        let updateData = {};
        before(function () {
          pf1.migrations._migrateItemActionToActions(itemData, updateData);
          updateData = foundry.utils.expandObject(updateData);
          console.log(updateData);
        });

        describe("pre-action activation data", function () {
          let newData;
          before(function () {
            newData = foundry.utils.mergeObject(itemData, updateData, { inplace: false, performDeletions: true });
          });

          it("gained actions", function () {
            expect(newData.system.actions).to.be.an("array").with.lengthOf(1);
          });

          // This is actually expected to fail since the old migration never included data removal
          it("removed now unused item data", function () {
            // Only description survived with added actions
            expect(Object.keys(newData.system)).has.lengthOf(2);
          });
        });
      });

      describe("Type shifting", async function () {
        const itemData = {
          name: "dummy",
          type: "buff",
          effects: [
            {
              name: "dummier",
              img: null,
              type: "base",
              system: { level: 5 },
              flags: {
                pf1: {
                  tracker: true,
                },
              },
            },
          ],
        };

        /*
        let item;
        before(function () {
          item = new Item.implementation(itemData);
        });
        */

        describe("Buff state tracking active effect", function () {
          const updateData = {};

          let effectUpdate;

          before(async function () {
            await pf1.migrations._migrateItemDataActiveEffects(itemData, updateData);
            effectUpdate = updateData.effects[0];
          });

          it("update alters type", function () {
            expect(effectUpdate.type).does.not.equal("base");
            expect(effectUpdate.type).equals("buff");
          });

          if (game.release.generation >= 13) {
            it("v13 compatible system update", function () {
              expect(effectUpdate.system).is.undefined;
              expect(effectUpdate["==system"], "includes system data").is.not.undefined;
              expect(effectUpdate["==system"].level, "preserves system data").equals(5); // Entire system data is preserved
            });
          } else {
            it("v12 compatible system update", function () {
              expect(effectUpdate.system, "no pointless system update").is.undefined;
              expect(effectUpdate["==system"], "no == syntax").is.undefined;
            });
          }
        });

        describe("Action chat message", function () {
          /** @type {ChatMessagePF} */
          let msg;
          const msgData = {
            type: "base",
            system: {
              config: { dodo: "doot" },
            },
            flags: {
              pf1: {
                metadata: {},
              },
            },
          };

          let updateData;
          before(async function () {
            msg = new ChatMessage.implementation(msgData);
            updateData = await pf1.migrations.migrateMessage(msg, { commit: false });
            console.log(msg, msgData, updateData);
          });

          it("update alters type", function () {
            expect(updateData.type).does.not.equal("base");
            expect(updateData.type).equals("action");
          });

          if (game.release.generation >= 13) {
            it("v13 compatible system update", function () {
              expect(updateData.system).is.undefined;
              expect(updateData["==system"]).is.not.undefined;
              expect(updateData["==system"].config?.dodo).equals("doot"); // Entire system data is preserved
            });
          } else {
            it("v12 compatible system update", function () {
              expect(updateData.system).is.not.undefined;
              expect(updateData["==system"], "no == syntax").is.undefined;
              expect(updateData.system.config?.dodo, "did not include all data").is.undefined;
            });
          }
        });
      });
    },
    {
      displayName: "PF1: Migrations",
    }
  );
}
