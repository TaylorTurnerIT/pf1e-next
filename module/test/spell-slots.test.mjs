import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

/**
 * Spell Slot tests
 */
export const registerSpellSlotTests = () => {
  quench.registerBatch(
    "pf1.actor.spells.slots",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /** @type {pf1.documents.ActorPF} */
      let actor;

      const items = {};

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
            items.wizard = await addCompendiumItemToActor(actor, "pf1-next.classes", "Wizard", { system: { level: 7 } });
            spellbook = actor.itemTypes.spellcasting.find((i) => i.system.class === "wizard").system;
          });

          it("has spellbook rolldata", () => {
            const rolldata = actor.getRollData();
            expect(rolldata.spells.wizard, "spellbook in roll data").to.not.be.undefined;
            expect(rolldata.spells.wizard.class).to.equal("wizard");
          });

          it("has caster level 7", () => {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", () => {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slot preparation", () => {
            it("level 0 has 4 slots", () => {
              const levelData = spellbook.levels[0];
              expect(levelData.preparation?.max).to.equal(4);
            });
            it("level 1 has 4 base + 1 school + 1 bonus slots", () => {
              const levelData = spellbook.levels[1];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(4 + 1);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(6);
            });
            it("level 2 has 3+1 slots", () => {
              const levelData = spellbook.levels[2];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(4);
            });
            it("level 3 has 2+1 slots", () => {
              const levelData = spellbook.levels[3];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(3);
            });
            it("level 4 has 1+1 slots", () => {
              const levelData = spellbook.levels[4];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(1);
              expect(levelData.domain?.max, "domain").to.equal(1);
              expect(levelData.max, "total").to.equal(2);
            });
            it("level 5 has no slots", () => {
              const levelData = spellbook.levels[5];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
              expect(levelData.max, "total").to.be.NaN;
            });
          });
        });

        describe("Sorcerer (Pure Spontaneous)", async () => {
          before(async () => {
            items.sorcerer = await addCompendiumItemToActor(actor, "pf1-next.classes", "Sorcerer", { system: { level: 7 } });
            spellbook = actor.itemTypes.spellcasting.find((i) => i.system.class === "sorcerer").system;
          });

          it("has spellbook rolldata", () => {
            const rolldata = actor.getRollData();
            expect(rolldata.spells.sorcerer, "spellbook in roll data").to.not.be.undefined;
            expect(rolldata.spells.sorcerer.class).to.equal("sorcerer");
          });

          it("has caster level 7", () => {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", () => {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slots", () => {
            it("level 0 has 7 known", () => {
              const levelData = spellbook.levels[0];
              expect(levelData.preparation?.max).to.equal(7);
            });
            it("level 0 has infinite casts", () => {
              const levelData = spellbook.levels[0];
              expect(levelData.casts.max).to.be.greaterThanOrEqual(Infinity); // casts
            });
            it("level 1 has 5 known", () => {
              const levelData = spellbook.levels[1];
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 1 has 6+1 casts", () => {
              const levelData = spellbook.levels[1];
              expect(levelData.max, "total").to.equal(6 + 1);
            });
            it("level 2 has 3 known", () => {
              const levelData = spellbook.levels[2];
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 2 has 6 casts", () => {
              const levelData = spellbook.levels[2];
              expect(levelData.max, "total").to.equal(6); // casts
            });
            it("level 3 has 2 known", () => {
              const levelData = spellbook.levels[3];
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 3 has 4 casts", () => {
              const levelData = spellbook.levels[3];
              expect(levelData.max, "total").to.equal(4); // casts
            });
            it("level 4 has no known spells", () => {
              const levelData = spellbook.levels[4];
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
            });
            it("level 4 has no casts", () => {
              const levelData = spellbook.levels[4];
              expect(levelData.max, "total").to.be.NaN;
            });
          });

          describe("exotic domain slots", async () => {
            before(async () => {
              const profile = actor.itemTypes.spellcasting.find((i) => i.system.class === "sorcerer");
              await profile.update({ "system.slots.domain.formula": 1 });
              spellbook = profile.system;
            });

            it("level 1 has 5+1 known (1 more)", () => {
              const levelData = spellbook.levels[1];
              expect(levelData).to.not.be.undefined;
              expect(levelData.known?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(1);
            });
            it("level 1 has 6+1 casts (unchanged)", () => {
              const levelData = spellbook.levels[1];
              expect(levelData.max, "total").to.equal(6 + 1);
            });
          });
        });

        describe("Arcanist (Hybrid)", async () => {
          before(async () => {
            items.arcanist = await addCompendiumItemToActor(actor, "pf1-next.classes", "Arcanist", { system: { level: 7 } });
            spellbook = actor.itemTypes.spellcasting.find((i) => i.system.class === "arcanist").system;
          });

          it("has spellbook rolldata", () => {
            const rolldata = actor.getRollData();
            expect(rolldata.spells.arcanist, "spellbook in roll data").to.not.be.undefined;
            expect(rolldata.spells.arcanist.class).to.equal("arcanist");
          });

          it("has caster level 7", () => {
            expect(spellbook?.cl?.total).to.equal(7);
          });

          it("has caster ability mod of 1", () => {
            expect(spellbook?.abilityMod).to.equal(1);
          });

          describe("available slots", () => {
            it("level 0 has 7 prepared", () => {
              const levelData = spellbook.levels[0];
              expect(levelData.preparation?.max).to.equal(7);
            });
            it("level 0 has infinite casts", () => {
              const levelData = spellbook.levels[0];
              expect(levelData.casts.max).to.be.greaterThanOrEqual(Infinity); // casts
            });
            it("level 1 has 5 prepared", () => {
              const levelData = spellbook.levels[1];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 1 has 4+1 casts", () => {
              const levelData = spellbook.levels[1];
              expect(levelData.max, "total").to.equal(4 + 1);
            });
            it("level 2 has 3 prepared", () => {
              const levelData = spellbook.levels[2];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(3);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 2 has 4 casts", () => {
              const levelData = spellbook.levels[2];
              expect(levelData.max, "total").to.equal(4);
            });
            it("level 3 has 2 prepared", () => {
              const levelData = spellbook.levels[3];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(2);
              expect(levelData.domain?.max, "domain").to.equal(0);
            });
            it("level 3 has 3 casts", () => {
              const levelData = spellbook.levels[3];
              expect(levelData.max, "total").to.equal(3);
            });
            it("level 4 has no spells prepared", () => {
              const levelData = spellbook.levels[4];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.be.NaN;
              expect(levelData.domain?.max, "domain").to.be.NaN;
            });
            it("level 4 has no casts", () => {
              const levelData = spellbook.levels[4];
              expect(levelData.max, "total").to.be.NaN;
            });
          });

          describe("exotic domain slots", async () => {
            before(async () => {
              const profile = actor.itemTypes.spellcasting.find((i) => i.system.class === "arcanist");
              await profile.update({ "system.slots.domain.formula": 1 });
              spellbook = profile.system;
            });

            it("level 1 has 5+1 prepared (1 more)", () => {
              const levelData = spellbook.levels[1];
              expect(levelData).to.not.be.undefined;
              expect(levelData.preparation?.max, "base").to.equal(5);
              expect(levelData.domain?.max, "domain").to.equal(1);
            });
            it("level 1 has 4+1+1 casts (1 more)", () => {
              const levelData = spellbook.levels[1];
              expect(levelData.max, "total").to.equal(4 + 1 + 1);
            });
          });
        });
      });
    },
    { displayName: "PF1: Actor – Spells – Slots" },
  );
};
