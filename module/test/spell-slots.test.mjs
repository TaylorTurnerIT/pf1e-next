import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

/**
 * Spell Slot tests
 */
export const registerSpellSlotTests = () => {
  quench.registerBatch(
    "pf1.actor.spells.slots",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /** @type {ActorPF} */
      let actor;

      const items = {};

      let rollData;

      let spellbook;

      describe("Primary Caster Types", async () => {
        before(async () => {
          actor = await createTestActor({
            system: {
              abilities: {
                str: { value: 13 },
                dex: { value: 13 },
                con: { value: 13 },
                int: { value: 13 },
                wis: { value: 13 },
                cha: { value: 13 },
              },
            },
          });
        });

        after(async () => {
          await actor?.delete();
        });

        describe("Wizard (Pure Prepared)", async () => {
          before(async () => {
            items.wizard = await addCompendiumItemToActor(actor, "pf1.classes", "Wizard", { system: { level: 7 } });
            rollData = actor.getRollData();
            spellbook = rollData.spells?.primary;
          });

          it("has spellbook rolldata", function () {
            expect(spellbook, "spellbook in roll data").to.not.be.undefined;
            expect(spellbook.class).to.equal("wizard");
          });

          it("has caster level 7", function () {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", function () {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slot preparation", () => {
            it("level 0 has 4 slots", function () {
              const levelData = spellbook?.spells?.spell0;
              expect(levelData.preparation?.max).to.equal(4);
            });
            it("level 1 has 4 base + 1 school + 1 bonus slots", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(4 + 1);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(6);
            });
            it("level 2 has 3+1 slots", function () {
              const levelData = spellbook?.spells?.spell2;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(4);
            });
            it("level 3 has 2+1 slots", function () {
              const levelData = spellbook?.spells?.spell3;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(3);
            });
            it("level 4 has 1+1 slots", function () {
              const levelData = spellbook?.spells?.spell4;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(1);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(2);
            });
            it("level 5 has no slots", function () {
              const levelData = spellbook?.spells?.spell5;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
              expect(levelData.max, "total").to.be.NaN;
            });
          });
        });

        describe("Sorcerer (Pure Spontaneous)", async () => {
          before(async () => {
            items.wizard = await addCompendiumItemToActor(actor, "pf1.classes", "Sorcerer", { system: { level: 7 } });
            rollData = actor.getRollData();
            spellbook = rollData.spells?.secondary;
          });

          it("has spellbook rolldata", function () {
            expect(spellbook, "spellbook in roll data").to.not.be.undefined;
            expect(spellbook.class).to.equal("sorcerer");
          });

          it("has caster level 7", function () {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", function () {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slots", () => {
            it("level 0 has 7 known", function () {
              const levelData = spellbook?.spells?.spell0;
              expect(levelData.preparation?.max).to.equal(7);
            });
            it("level 0 has infinite casts", function () {
              const levelData = spellbook?.spells?.spell0;
              expect(levelData.max).to.be.greaterThanOrEqual(Infinity); // casts
            });
            it("level 1 has 5 known", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 1 has 6+1 casts", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData.max, "total").to.equal(6 + 1);
            });
            it("level 2 has 3 known", function () {
              const levelData = spellbook?.spells?.spell2;
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 2 has 6 casts", function () {
              const levelData = spellbook?.spells?.spell2;
              expect(levelData.max, "total").to.equal(6); // casts
            });
            it("level 3 has 2 known", function () {
              const levelData = spellbook?.spells?.spell3;
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 3 has 4 casts", function () {
              const levelData = spellbook?.spells?.spell3;
              expect(levelData.max, "total").to.equal(4); // casts
            });
            it("level 4 has no known spells", function () {
              const levelData = spellbook?.spells?.spell4;
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
            });
            it("level 4 has no casts", function () {
              const levelData = spellbook?.spells?.spell4;
              expect(levelData.max, "total").to.be.NaN;
            });
          });

          describe("exotic domain slots", async function () {
            before(async () => {
              await actor.update({ "system.attributes.spells.spellbooks.secondary.domainSlotValue": 1 });

              rollData = actor.getRollData();
              spellbook = rollData.spells?.secondary;
            });

            it("level 1 has 5+1 known (1 more)", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(1);
            });
            it("level 1 has 6+1 casts (unchanged)", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData.max, "total").to.equal(6 + 1);
            });
          });
        });

        describe("Arcanist (Hybrid)", async () => {
          before(async () => {
            items.wizard = await addCompendiumItemToActor(actor, "pf1.classes", "Arcanist", { system: { level: 7 } });
            rollData = actor.getRollData();
            spellbook = rollData.spells?.tertiary;
          });

          it("has spellbook rolldata", function () {
            expect(spellbook, "spellbook in roll data").to.not.be.undefined;
            expect(spellbook.class).to.equal("arcanist");
          });

          it("has caster level 7", function () {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", function () {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slots", () => {
            it("level 0 has 7 prepared", function () {
              const levelData = spellbook?.spells?.spell0;
              expect(levelData.preparation?.max).to.equal(7);
            });
            it("level 0 has infinite casts", function () {
              const levelData = spellbook?.spells?.spell0;
              expect(levelData.max).to.be.greaterThanOrEqual(Infinity); // casts
            });
            it("level 1 has 5 prepared", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 1 has 4+1 casts", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData.max, "total").to.equal(4 + 1);
            });
            it("level 2 has 3 prepared", function () {
              const levelData = spellbook?.spells?.spell2;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 2 has 4 casts", function () {
              const levelData = spellbook?.spells?.spell2;
              expect(levelData.max, "total").to.equal(4);
            });
            it("level 3 has 2 prepared", function () {
              const levelData = spellbook?.spells?.spell3;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 3 has 3 casts", function () {
              const levelData = spellbook?.spells?.spell3;
              expect(levelData.max, "total").to.equal(3);
            });
            it("level 4 has no spells prepared", function () {
              const levelData = spellbook?.spells?.spell4;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
            });
            it("level 4 has no casts", function () {
              const levelData = spellbook?.spells?.spell4;
              expect(levelData.max, "total").to.be.NaN;
            });
          });

          describe("exotic domain slots", async function () {
            before(async () => {
              await actor.update({ "system.attributes.spells.spellbooks.tertiary.domainSlotValue": 1 });

              rollData = actor.getRollData();
              spellbook = rollData.spells?.tertiary;
            });

            it("level 1 has 5+1 prepared (1 more)", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(1);
            });
            it("level 1 has 4+1+1 casts (1 more)", function () {
              const levelData = spellbook?.spells?.spell1;
              expect(levelData.max, "total").to.equal(4 + 1 + 1);
            });
          });
        });
      });
    },
    { displayName: "PF1: Actor – Spells – Slots" }
  );
};
