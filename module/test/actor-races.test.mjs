import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

export const registerActorItemRaceTests = () => {
  // ---------------------------------- //
  // Actor stats                        //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.items.race",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /** @type {pf1.documents.ActorPF} */
      let actor;
      before(async () => {
        actor = await createTestActor({});
      });
      after(async () => {
        await actor.delete();
      });

      // ---------------------------------- //
      // Race                               //
      // ---------------------------------- //
      describe("add race", () => {
        before(async () => {
          await addCompendiumItemToActor(actor, "pf1-next.races", "Human");
        });
        after(async () => {
          await actor.race.delete();
        });

        it("add Human", () => {
          const race = actor.itemTypes.race[0];
          expect(race.name).to.equal("Human");
        });

        it("replace with Elf", async () => {
          await addCompendiumItemToActor(actor, "pf1-next.races", "Elf");
          expect(actor.itemTypes.race).to.be.an("array").with.lengthOf(1);
          expect(actor.itemTypes.race[0].name).to.equal("Elf");
        });

        describe("has Elf stats", () => {
          it("has appropriate Dex", () => {
            expect(actor.system.abilities.dex.total).to.equal(16);
          });
          it("has appropriate Int", () => {
            expect(actor.system.abilities.int.total).to.equal(15);
          });
          it("has appropriate Con", () => {
            expect(actor.system.abilities.con.total).to.equal(14);
          });
        });
      });
    },
    { displayName: "PF1: Actor – Race Items" },
  );
};
