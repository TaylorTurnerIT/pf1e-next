export function registerMigrationTests() {
  quench.registerBatch(
    "pf1.migration",
    async (context) => {
      const { describe, before, it, expect } = context;

      describe("Basics", () => {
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
        before(() => {
          pf1.migrations._migrateItemActionToActions(itemData, updateData);
          updateData = foundry.utils.expandObject(updateData);
          console.log(updateData);
        });

        describe("pre-action activation data", () => {
          let newData;
          before(() => {
            newData = foundry.utils.mergeObject(itemData, updateData, { inplace: false, performDeletions: true });
          });

          it("gained actions", () => {
            expect(newData.system.actions).to.be.an("array").with.lengthOf(1);
          });

          // This is actually expected to fail since the old migration never included data removal
          it("removed now unused item data", () => {
            // Only description survived with added actions
            expect(Object.keys(newData.system)).has.lengthOf(2);
          });
        });
      });

      describe("Type shifting", async () => {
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

        describe("Buff state tracking active effect", () => {
          const updateData = {};

          let effectUpdate;

          before(async () => {
            await pf1.migrations._migrateItemDataActiveEffects(itemData, updateData);
            effectUpdate = updateData.effects[0];
          });

          it("update alters type", () => {
            expect(effectUpdate.type).does.not.equal("base");
            expect(effectUpdate.type).equals("buff");
          });

          it("v13 compatible system update", () => {
            expect(effectUpdate.system).is.undefined;
            expect(effectUpdate["==system"], "includes system data").is.not.undefined;
            expect(effectUpdate["==system"].level, "preserves system data").equals(5); // Entire system data is preserved
          });
        });

        describe("Action chat message", () => {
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
          before(async () => {
            msg = new ChatMessage.implementation(msgData);
            updateData = await pf1.migrations.migrateMessage(msg, { commit: false });
            console.log(msg, msgData, updateData);
          });

          it("update alters type", () => {
            expect(updateData.type).does.not.equal("base");
            expect(updateData.type).equals("action");
          });

          it("v13 compatible system update", () => {
            expect(updateData.system).is.undefined;
            expect(updateData["==system"]).is.not.undefined;
            expect(updateData["==system"].config?.dodo).equals("doot"); // Entire system data is preserved
          });
        });
      });
    },
    {
      displayName: "PF1: Migrations",
    }
  );
}
