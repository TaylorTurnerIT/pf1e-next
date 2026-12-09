import { addCompendiumItemToActor, createTestActor, unitTest_renderActorSheet } from "./actor-utils.mjs";

export const registerActorBasicTests = () => {
  // ---------------------------------- //
  // Actor basics                       //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.basic-tests",
    async (context) => {
      const { describe, it, expect, before, after } = context;
      /**
       * Handles a shared context to pass between functions
       *
       * @type {object}
       */
      const shared = {};
      /** @type {pf1.documents.ActorPF<pf1.models.actor.CharacterModel>} */
      let actor;
      const messages = [];
      const miscDocs = [];
      before(async () => {
        // Requires actor to NOT be temporary for initiative rolls
        actor = await createTestActor({});
        shared.actor = actor;
      });

      after(async () => {
        await actor.delete();

        // Ensure deletion happens for valid targets no matter if the tests return something else
        const msgIds = messages.filter((msg) => msg instanceof pf1.documents.ChatMessagePF).map((msg) => msg.id);

        // Clean messages
        ChatMessage.deleteDocuments(msgIds);

        for (const d of miscDocs) d.delete();
      });

      describe("ActorPF basic rolls", () => {
        // ---------------------------------- //
        // BAB                                //
        // ---------------------------------- //
        describe("#rollBAB with defaults", () => {
          /** @type {pf1.documents.ChatMessagePF} */
          let msg;
          before(async () => {
            const { message } = await actor.system.rollBAB({ skipDialog: true });
            msg = message;
            messages.push(msg);
          });

          it("should produce a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });

          it("should have the correct formula", () => {
            expect(msg.rolls[0]?.formula).to.equal("1d20[Check] + 0[BAB]");
          });

          it("should have the correct subject", () => {
            expect(msg.system?.subject?.core).to.equal("bab");
          });
        });

        // ---------------------------------- //
        // Attack                             //
        // ---------------------------------- //
        describe("#rollAttack", () => {
          // ---------------------------------- //
          // Weapon                             //
          // ---------------------------------- //
          describe("with defaults (weapon)", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const usage = await actor.rollAttack({ skipDialog: true });
              msg = usage.shared.message;
              messages.push(msg);
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct formula", () => {
              const roll = msg.system.rolls.attacks[0].attack;
              expect(roll.formula).to.equal("1d20 + 1[Strength]");
            });
          });

          // ---------------------------------- //
          // CMB                                //
          // ---------------------------------- //
          describe("as CMB", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const usage = await actor.rollAttack({ maneuver: true, skipDialog: true });
              msg = usage.shared.message;
              messages.push(msg);
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct formula", () => {
              const roll = msg.system.rolls.attacks[0].attack;
              expect(roll.formula).to.equal("1d20 + 1[Strength]");
            });
          });
        });

        // ---------------------------------- //
        // Saving Throws                      //
        // ---------------------------------- //
        describe("#rollSavingThrow", () => {
          describe("Fortitude", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const { message } = await actor.system.rollSave("fort", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct formula", () => {
              expect(msg.rolls[0]?.formula).to.equal("1d20[Check] + 3[Constitution]");
            });
          });

          describe("Reflex", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const { message } = await actor.system.rollSave("ref", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct formula", () => {
              expect(msg.rolls[0]?.formula).to.equal("1d20[Check] + 2[Dexterity]");
            });
          });

          describe("Will", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const { message } = await actor.system.rollSave("will", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            it("should have the correct formula", () => {
              expect(msg?.rolls[0]?.formula).to.equal("1d20[Check] + 2[Wisdom]");
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });
          });
        });

        // ---------------------------------- //
        // Skills                             //
        // ---------------------------------- //
        describe("#rollSkill with defaults", () => {
          describe("for a regular skill (with legacy ID)", () => {
            /** @type {ChatMessage} */
            let msg;
            before(async () => {
              const { message } = await actor.rollSkill("per", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            it("should have the correct formula", () => {
              expect(msg.rolls[0].formula).to.equal("1d20[Check] + 2[Wisdom]");
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct subject", () => {
              expect(msg.system.subject.skill).to.equal("perception");
            });
          });

          describe("for a subSkill", () => {
            let skill;

            /** @type {pf1.documents.ChatMessagePF} */
            let msg;
            before(async () => {
              skill = await Item.create({
                name: "Foo",
                type: "skill",
                system: {
                  grouping: "craft",
                  identifier: "test",
                  rank: 1,
                  ability: "int",
                },
              }, { parent: actor });
              miscDocs.push(skill);
              console.log(skill);
              const { message } = await actor.rollSkill("craft.test", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            it("should have the correct formula", () => {
              expect(msg.rolls[0].formula).to.equal("1d20[Check] + 1[Ranks] + 1[Intelligence]");
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct subject", () => {
              expect(msg.system.subject.skill).to.equal("craft.test");
            });
          });

          describe("with ACP and ranks and class skill", () => {
            /** @type {pf1.documents.ChatMessagePF} */
            let msg;
            /** @type {pf1.documents.ItemPF} */
            const items = [];
            before(async () => {
              items.push(
                await addCompendiumItemToActor(actor, "pf1-next.armors-and-shields", "Full Plate"),
                await addCompendiumItemToActor(actor, "pf1-next.classes", "Warpriest"),
              );

              await actor.skills.get("climb").update({ "system.rank": 3 });

              const { message } = await actor.rollSkill("climb", { skipDialog: true });
              msg = message;
              messages.push(msg);
            });

            after(async () => {
              await actor.deleteEmbeddedDocuments(
                "Item",
                items.map((i) => i.id),
              );
              await actor.skills.get("climb").update({ "system.rank": 0 });
            });

            it("should be a ChatMessage", () => {
              expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
            });

            it("should have the correct formula", () => {
              expect(msg.rolls[0].formula).to.equal(
                "1d20[Check] + 3[Ranks] + 3[Class Skill] + 1[Strength] - 6[Armor Check Penalty]",
              );
            });

            it("should have the correct subject", () => {
              expect(msg.system.subject.skill).to.equal("climb");
            });
          });
        });

        // ---------------------------------- //
        // Initiative                         //
        // ---------------------------------- //
        describe("#rollInitiative", () => {
          /** @type {Combat} */
          let combat;
          /** @type {Combatant} */
          let combatant;
          /** @type {ChatMessage} */
          let roll;
          before(async () => {
            combat = await Combat.create({});
            await combat.activate();
            await actor.rollInitiative({ createCombatants: true, skipDialog: true });
            const latestMessage = game.messages.contents.pop();
            if (latestMessage.system.subject === "init") messages.push(latestMessage);
            roll = latestMessage;
            combatant = combat.combatants.find((o) => o.actor.id === actor.id);
          });
          after(async () => {
            await combat.delete();
          });

          it("combat should be a Combat", () => {
            expect(combat).to.be.instanceOf(Combat);
          });
          it("combatant should be a Combatant", () => {
            expect(combatant).to.be.instanceOf(Combatant);
          });

          it("should have the correct formula", () => {
            expect(roll.rolls[0].formula).to.equal("1d20[Check] + 2[Initiative] + 0.02[Tiebreaker]");
          });
        });

        // ---------------------------------- //
        // Render sheet                       //
        // ---------------------------------- //
        unitTest_renderActorSheet(shared, context);
      });
    },
    { displayName: "PF1: Actor – Basics" },
  );
};
