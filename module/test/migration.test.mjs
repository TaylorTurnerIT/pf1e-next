export function registerMigrationTests() {
  quench.registerBatch(
    "pf1.migration",
    async (context) => {
      const { describe, before, it, expect } = context;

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

          let itemUpdate;

          before(async () => {
            console.log(itemData);
            const item = new Item.implementation(foundry.utils.deepClone(itemData));
            const updates = await pf1.migrations.item.migrate(item, { commit: false });
            console.log(updates);
            itemUpdate = updates[0].updates[0];
          });

          it("update alters type", () => {
            expect(itemUpdate.effects).to.be.an("array").with.lengthOf(1);
            const effectUpdate = itemUpdate.effects?.[0];
            expect(effectUpdate.type).does.not.equal("base");
            expect(effectUpdate.type).equals("buff");
          });
        });

        describe("Action chat message", () => {
          /** @type {pf1.documents.ChatMessagePF} */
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
            updateData = await pf1.migrations.chat._migrateMessage(msg, { commit: false });
            console.log(msg, msgData, updateData);
          });

          it("update alters type", () => {
            expect(updateData.type).does.not.equal("base");
            expect(updateData.type).equals("action");
          });
        });
      });
    },
    {
      displayName: "PF1: Migrations",
    },
  );
}
