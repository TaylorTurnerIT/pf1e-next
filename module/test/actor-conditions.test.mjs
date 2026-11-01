import { createTestActor } from "./actor-utils.mjs";

/**
 * @param {string} name
 * @param {number} value
 * @param {string} modifier
 * @returns {object}
 */
const createSourceInfo = (name, value, modifier) => ({ name, value, modifier });

export const registerActorConditionsTests = () => {
  // ---------------------------------- //
  // Actor stats                        //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.conditions",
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

      const shakenCondition = createSourceInfo("Shaken", -2, "untyped");

      // ---------------------------------- //
      // Shaken                             //
      // ---------------------------------- //
      describe("Shaken condition", () => {
        before(async () => {
          await actor.setCondition("shaken", true);
        });
        after(async () => {
          await actor.setCondition("shaken", false);
        });

        it("can enable", async () => {
          expect(actor.statuses.has("shaken")).to.be.true;
        });

        describe("lowered saving throws", () => {
          it("lowered Fortitude", () => {
            expect(actor.system.attributes.savingThrows.fort.total).to.equal(1);
            expect(actor.getSourceDetails("system.attributes.savingThrows.fort.total"))
              .to.be.an("array")
              .that.deep.includes(shakenCondition);
          });

          it("lowered Reflex", () => {
            expect(actor.system.attributes.savingThrows.ref.total).to.equal(0);
            expect(actor.getSourceDetails("system.attributes.savingThrows.ref.total"))
              .to.be.an("array")
              .that.deep.includes(shakenCondition);
          });

          it("lowered Will", () => {
            expect(actor.system.attributes.savingThrows.will.total).to.equal(0);
            expect(actor.getSourceDetails("system.attributes.savingThrows.will.total"))
              .to.be.an("array")
              .that.deep.includes(shakenCondition);
          });
        });

        it("lowered attack", () => {
          expect(actor.system.attributes.attack.general).to.equal(-2);
          expect(actor.getSourceDetails("system.attributes.attack.general"))
            .to.be.an("array")
            .that.deep.includes(shakenCondition);
        });

        it("lowered skill checks", () => {
          for (const [skill, value] of [
            ["acrobatics", 0],
            ["climb", -1],
            ["useMagicDevice", 1],
          ]) {
            expect(actor.getSkillInfo(skill).mod).to.equal(value);
            expect(actor.getSourceDetails(`system.skills.${skill}.mod`))
              .to.be.an("array")
              .that.deep.includes(shakenCondition);
          }
        });

        it("lowered ability checks", () => {
          for (const ability of Object.keys(pf1.config.abilities)) {
            expect(actor.system.abilities[ability].checkMod).to.equal(-2);
            expect(actor.getSourceDetails(`system.abilities.${ability}.checkMod`))
              .to.be.an("array")
              .that.deep.includes(shakenCondition);
          }
        });
      });

      // ---------------------------------- //
      // Sickened                           //
      // ---------------------------------- //
      describe("sickened", () => {
        before(async () => {
          await actor.setCondition("sickened", true);
        });
        after(async () => {
          await actor.setCondition("sickened", false);
        });

        const sickenedCondition = createSourceInfo("Sickened", -2, "untyped");

        it("can be enabled", async () => {
          expect(actor.statuses.has("sickened")).to.be.true;
        });

        describe("lowered saving throws", () => {
          it("lowered Fortitude", () => {
            expect(actor.system.attributes.savingThrows.fort.total).to.equal(1);
            expect(actor.getSourceDetails("system.attributes.savingThrows.fort.total"))
              .to.be.an("array")
              .that.deep.includes(sickenedCondition);
          });

          it("lowered Reflex", () => {
            expect(actor.system.attributes.savingThrows.ref.total).to.equal(0);
            expect(actor.getSourceDetails("system.attributes.savingThrows.ref.total"))
              .to.be.an("array")
              .that.deep.includes(sickenedCondition);
          });

          it("lowered Will", () => {
            expect(actor.system.attributes.savingThrows.will.total).to.equal(0);
            expect(actor.getSourceDetails("system.attributes.savingThrows.will.total"))
              .to.be.an("array")
              .that.deep.includes(sickenedCondition);
          });
        });

        it("lowered attack", () => {
          expect(actor.system.attributes.attack.general).to.equal(-2);
          expect(actor.getSourceDetails("system.attributes.attack.general"))
            .to.be.an("array")
            .that.deep.includes(sickenedCondition);
        });

        it("lowered weapon damage", () => {
          expect(actor.system.attributes.damage.weapon).to.equal(-2);
          expect(actor.getSourceDetails("system.attributes.damage.weapon"))
            .to.be.an("array")
            .that.deep.includes(sickenedCondition);
        });

        it("lowered skill checks", () => {
          for (const [skill, value] of [
            ["acrobatics", 0],
            ["climb", -1],
            ["useMagicDevice", 1],
          ]) {
            expect(actor.getSkillInfo(skill).mod).to.equal(value);
            expect(actor.getSourceDetails(`system.skills.${skill}.mod`))
              .to.be.an("array")
              .that.deep.includes(sickenedCondition);
          }
        });

        it("lowered ability checks", () => {
          for (const ability of Object.keys(pf1.config.abilities)) {
            expect(actor.system.abilities[ability].checkMod).to.equal(-2);
            expect(actor.getSourceDetails(`system.abilities.${ability}.checkMod`))
              .to.be.an("array")
              .that.deep.includes(sickenedCondition);
          }
        });
      });

      // ---------------------------------- //
      // Blind                              //
      // ---------------------------------- //
      describe("blind", () => {
        before(async () => {
          await actor.setCondition("blind", true);
        });
        after(async () => {
          await actor.setCondition("blind", false);
        });

        it("lowered AC by 2", async () => {
          const previousDex = actor.toObject().system.abilities.dex.value;
          await actor.update({ "system.abilities.dex.value": 10 });
          expect(actor.system.attributes.ac.normal.total).to.equal(8);
          await actor.update({ "system.abilities.dex.value": previousDex });
        });

        it("lost Dexterity to AC", () => {
          // Blindness also lowers AC by 2, in addition negating Dex bonus to AC, so this should be 8
          expect(actor.system.attributes.ac.normal.total).to.equal(8);
        });

        it("still gains Dexterity penalties to AC", async () => {
          const previousDex = actor.toObject().system.abilities.dex.value;
          await actor.update({ "system.abilities.dex.value": 6 });
          // Blindness also lowers AC by 2, in addition negating Dex bonus to AC, so this should be 6
          expect(actor.system.attributes.ac.normal.total).to.equal(6);
          await actor.update({ "system.abilities.dex.value": previousDex });
        });
      });

      // ---------------------------------- //
      // Fatigue/Exhaustion                 //
      // ---------------------------------- //
      describe("fatigue/exhaustion", () => {
        before(async () => {
          await actor.setCondition("fatigued", true);
        });
        after(async () => {
          await actor.setConditions({ fatigued: false, exhausted: false });
        });

        it("Str and Dex penalty of -1 for fatigue", () => {
          for (const ability of ["str", "dex"]) {
            const baseModifier = pf1.utils.getAbilityModifier(actor.system.abilities[ability].value);
            expect(actor.system.abilities[ability].mod).to.equal(baseModifier - 1);
            expect(actor.getSourceDetails(`system.abilities.${ability}.penalty`))
              .to.be.an("array")
              .that.deep.includes(createSourceInfo("Fatigued", -2, "untyped"));
          }
        });

        it("applying exhausted removes fatigue", async () => {
          await actor.setCondition("exhausted", true);
          expect(actor.statuses.has("fatigued")).to.be.false;
          expect(actor.statuses.has("exhausted")).to.be.true;
        });

        it("Str and Dex penalty of -3 for exhausted", () => {
          for (const ability of ["str", "dex"]) {
            const baseModifier = pf1.utils.getAbilityModifier(actor.system.abilities[ability].value);
            expect(actor.system.abilities[ability].mod).to.equal(baseModifier - 3);
            expect(actor.getSourceDetails(`system.abilities.${ability}.penalty`))
              .to.be.an("array")
              .that.deep.includes(createSourceInfo("Exhausted", -6, "untyped"));
          }
        });
      });
    },
    { displayName: "PF1: Actor – Conditions" },
  );
};
