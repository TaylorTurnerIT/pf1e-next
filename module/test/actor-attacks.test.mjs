import { createTestActor, addCompendiumItemToActor, unitTest_renderActorSheet } from "./actor-utils.mjs";

/**
 * Actor attack tests
 */
export const registerActorItemAttackTests = () => {
  // ---------------------------------- //
  // Actor stats                        //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.items.attacks",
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

      before(async () => {
        actor = await createTestActor({ system: { abilities: { str: { value: 18 } } } });
        shared.actor = actor;
      });

      after(async () => {
        await actor.delete();
      });

      after(async () => {
        // Ensure deletion happens for valid targets no matter if the tests return something else
        const msgIds = messages.filter((msg) => msg instanceof ChatMessage).map((msg) => msg.id);

        await ChatMessage.deleteDocuments(msgIds);
      });

      describe("longsword", () => {
        const items = {};
        before(async () => {
          items.wLongsword = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Longsword");
          items.aLongsword = await Item.implementation.create(pf1.documents.ItemPF.fromItem(items.wLongsword), {
            parent: actor,
          });
        });

        it("add longsword", () => {
          expect(actor.itemTypes.weapon).to.be.an("array").with.lengthOf(1);
          expect(actor.itemTypes.weapon.find((o) => o === items.wLongsword).name).to.equal("Longsword");
          expect(actor.itemTypes.attack).to.be.an("array").with.lengthOf(1);
          expect(actor.itemTypes.attack.find((o) => o === items.aLongsword).name).to.equal("Longsword");
        });

        it("replaces zero or nonzero actor BAB with the action override and preserves other bonuses", async () => {
          const action = items.wLongsword.defaultAction;
          const originalBab = action.bab;
          const options = { fullAttack: false, skipDialog: true, chatMessage: false };
          const babLabel = _loc("PF1.BAB.Label");
          const rollAttack = async (bab) => {
            await action.update({ bab });
            const use = await action.use(options);
            return use.shared.attacks[0].chatAttack.attack;
          };
          const addedItems = [];
          expect(actor.system.attributes.bab.total).to.equal(0);

          try {
            const normalRoll = await rollAttack("");
            expect(normalRoll.formula).to.not.include(`[${babLabel}]`);

            const overrideRoll = await rollAttack("6");
            expect(overrideRoll.formula).to.include(`6[${babLabel}]`);
            expect(overrideRoll.bonus).to.equal(normalRoll.bonus + 6);

            const fighter = await addCompendiumItemToActor(actor, "pf1-next.classes", "Fighter", { system: { level: 2 } });
            addedItems.push(fighter.id);
            const bonusName = "Test morale bonus";
            const [feat] = await actor.createEmbeddedDocuments("Item", [{
              type: "feat",
              name: bonusName,
              system: {
                changes: { bonus: { _id: "bonus", formula: "3", operator: "add", target: "attack", type: "morale" } },
              },
            }]);
            addedItems.push(feat.id);
            expect(actor.system.attributes.bab.total).to.equal(2);

            const trainedRoll = await rollAttack("");
            expect(trainedRoll.formula).to.include(`2[${babLabel}]`).and.include(`3[${bonusName}]`);

            const trainedOverrideRoll = await rollAttack("6");
            expect(trainedOverrideRoll.formula).to.include(`6[${babLabel}]`).and.include(`3[${bonusName}]`);
            expect(trainedOverrideRoll.formula).to.not.include(`2[${babLabel}]`);
            expect(trainedOverrideRoll.bonus).to.equal(trainedRoll.bonus + 4);

            await feat.update({
              "system.changes.babBonus": { _id: "babBonus", formula: "1", operator: "add", target: "bab", type: "untyped" },
            });
            expect(actor.system.attributes.bab.total).to.equal(3);

            const increasedBabRoll = await rollAttack("");
            expect(increasedBabRoll.formula).to.include(`3[${babLabel}]`);
            expect(increasedBabRoll.bonus).to.equal(trainedRoll.bonus + 1);

            const formulaOverrideRoll = await rollAttack("@attributes.bab.total + 2");
            expect(formulaOverrideRoll.formula).to.include(`5[${babLabel}]`).and.include(`3[${bonusName}]`);
            expect(formulaOverrideRoll.bonus).to.equal(increasedBabRoll.bonus + 2);
            expect(actor.system.attributes.bab.total).to.equal(3);
          }
          finally {
            await action.update({ bab: originalBab });
            if (addedItems.length) await actor.deleteEmbeddedDocuments("Item", addedItems);
          }
        });

        describe("attack with weapon", () => {
          let msg;
          let rolls;
          before(async () => {
            const usage = await items.wLongsword.use({ skipDialog: true });
            msg = usage.shared.message;
            messages.push(msg);
            rolls = msg.systemRolls.attacks[0];
          });

          it("should have the correct attack formula", () => {
            const parts = rolls.attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            const expected = new Set(["4[Strength]"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should have the correct damage formula", () => {
            const parts = rolls.damage[0].formula.split(" + ");
            const expected = new Set(["4[Strength]", "sizeRoll(1, 8, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should be a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });
        });

        describe("attack with attack", () => {
          let msg;
          let rolls;
          before(async () => {
            const usage = await items.aLongsword.use({ skipDialog: true });
            msg = usage.shared.message;
            messages.push(msg);
            rolls = msg.systemRolls.attacks[0];
          });

          it("should have the correct attack formula", () => {
            const parts = rolls.attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            const expected = new Set(["4[Strength]", "sizeRoll(1, 8, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should have the correct damage formula", () => {
            const parts = rolls.damage[0].formula.split(" + ");
            const expected = new Set(["4[Strength]", "sizeRoll(1, 8, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should be a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });

          describe("size changes", () => {
            describe("tiny size", () => {
              let msg;
              let rolls;
              let prevSize;
              before(async () => {
                prevSize = actor.system.traits.size.base;
                await actor.update({ "system.traits.size": "tiny" });
                const usage = await items.aLongsword.use({ skipDialog: true });
                msg = usage.shared.message;
                messages.push(msg);
                rolls = msg.systemRolls.attacks[0];
              });
              after(async () => {
                await actor.update({ "system.traits.size": prevSize });
              });

              it("should have the correct attack formula", () => {
                const parts = rolls.attack.formula.split(" + ");
                expect(parts.shift()).to.equal("1d20");
                const expected = new Set(["2[Size]", "4[Strength]"]);
                expect(new Set(parts)).to.deep.equal(expected);
              });

              it("should have the correct damage formula", () => {
                const parts = rolls.damage[0].formula.split(" + ");
                const expected = new Set(["4[Strength]", "sizeRoll(1, 8, 2)"]);
                expect(new Set(parts)).to.deep.equal(expected);
              });
            });

            describe("huge size", () => {
              let msg;
              let rolls;
              let prevSize;
              before(async () => {
                prevSize = actor.system.traits.size;
                await actor.update({ "system.traits.size": "huge" });
                const usage = await items.aLongsword.use({ skipDialog: true });
                msg = usage.shared.message;
                messages.push(msg);
                rolls = msg.systemRolls.attacks[0];
              });
              after(async () => {
                await actor.update({ "system.traits.size": prevSize });
              });

              it("should have the correct attack formula", () => {
                const parts = rolls.attack.formula.split(" + ");
                expect(parts.shift()).to.equal("1d20");
                const expected = new Set(["-2[Size]", "4[Strength]"]);
                expect(new Set(parts)).to.deep.equal(expected);
              });

              it("should have the correct damage formula", () => {
                const parts = rolls.damage[0].formula.split(" + ");
                const expected = new Set(["4[Strength]", "sizeRoll(1, 8, 6)"]);
                expect(new Set(parts)).to.deep.equal(expected);
              });
            });
          });
        });
      });

      // reach weapon
      describe("reach weapon range", () => {
        const items = {};
        before(async () => {
          items.wGuisarme = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Guisarme");
        });

        it("add guisarme", () => {
          expect(actor.itemTypes.weapon.find((o) => o === items.wGuisarme).name).to.equal("Guisarme");
        });

        it("should have max range of 10 ft", () => {
          const maxRange = items.wGuisarme.defaultAction.maxRange;
          expect(pf1.utils.getStandardDistance(maxRange)[0]).to.equal(10);
        });

        it("should have min range of 5 ft", () => {
          const minRange = items.wGuisarme.defaultAction.minRange;
          expect(pf1.utils.getStandardDistance(minRange)[0]).to.equal(5);
        });
      });

      describe("attack with natural attack", () => {
        const items = {};
        before(async () => {
          items.bite = await Item.implementation.create(
            {
              type: "attack",
              name: "Bite",
              system: {
                subType: "natural",
                primaryAttack: true,
                actions: [
                  new pf1.models.components.Action({
                    name: "Bite",
                    actionType: "mwak",
                    damage: {
                      parts: [
                        {
                          formula: "sizeRoll(1, 6, @size)",
                          // Following is outdated but works as test of model migrateData
                          type: { custom: "", values: ["bludgeoning", "piercing", "slashing"] },
                        },
                      ],
                    },
                    ability: {
                      attack: "str",
                      damage: "str",
                      damageMult: 1.5,
                    },
                  }).toObject(),
                ],
              },
            },
            { parent: actor },
          );
        });

        describe("attack with bite", () => {
          let msg;
          let rolls;
          before(async () => {
            const usage = await items.bite.use({ skipDialog: true });
            msg = usage.shared.message;
            messages.push(msg);
            rolls = msg.systemRolls.attacks[0];
          });

          it("should have the correct attack formula", () => {
            const parts = rolls.attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            const expected = new Set(["4[Strength]"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should have the correct damage formula", () => {
            const parts = rolls.damage[0].formula.split(" + ");
            const expected = new Set(["6[Strength]", "sizeRoll(1, 6, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });

          it("should be a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });

          describe("as secondary attack", () => {
            let msg;
            let rolls;
            before(async () => {
              const action = items.bite.defaultAction;
              await action.update({ naturalAttack: { primaryAttack: false } });
              const usage = await items.bite.use({ skipDialog: true });
              msg = usage.shared.message;
              messages.push(msg);
              rolls = msg.systemRolls.attacks[0];
            });

            it("should have the correct attack formula", () => {
              const parts = rolls.attack.formula.split(" + ");
              expect(parts.shift()).to.equal("1d20");
              const expected = new Set(["-5[Secondary Attack]", "4[Strength]"]);
              expect(new Set(parts)).to.deep.equal(expected);
            });

            it("should have the correct damage formula", () => {
              const parts = rolls.damage[0].formula.split(" + ");
              const expected = new Set(["2[Strength]", "sizeRoll(1, 6, 4)"]);
              expect(new Set(parts)).to.deep.equal(expected);
            });
          });
        });

        // ---------------------------------- //
        // Render sheet                       //
        // ---------------------------------- //
        unitTest_renderActorSheet(shared, context);
      });

      describe("composite longbow", () => {
        const items = {};
        let originalError;
        const errorNotifications = [];
        before(async () => {
          originalError = ui.notifications.error;
          ui.notifications.error = (message, options) => {
            errorNotifications.push(message);
            return originalError.call(ui.notifications, message, options);
          };
          items.longbow = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Composite Longbow");
        });
        after(() => {
          ui.notifications.error = originalError;
        });

        it("should have added an item", () => {
          expect(actor.items.getName("Composite Longbow")).to.be.ok;
        });

        it("should not be able to attack without arrows", async () => {
          const usage = await items.longbow.use({ skipDialog: true });
          expect(usage.code).to.equal(pf1.components.ERR_REQUIREMENT.INSUFFICIENT_AMMO, "out of ammo error");
          expect(errorNotifications.pop()).to.be.equal(_loc("PF1.AmmoUsage.Depleted"));
        });

        describe("attack without ammo usage", () => {
          let msg;
          before(async () => {
            await items.longbow.defaultAction.update({ ammo: { type: "none" } });
            const usage = await items.longbow.use({ skipDialog: true });
            msg = usage.shared.message;
            messages.push(msg);
          });

          it("should be a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });
          it("should have the correct attack formula", () => {
            const parts = msg.systemRolls.attacks[0].attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            const expected = new Set(["2[Dexterity]"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });
          it("should have the correct damage formula", () => {
            const parts = msg.systemRolls.attacks[0].damage[0].formula.split(" + ");
            const expected = new Set(["0[Strength]", "sizeRoll(1, 8, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });
        });

        describe("attack with ammo usage and ammo present", () => {
          let usage;
          before(async () => {
            await items.longbow.defaultAction.update({ ammo: { type: "arrow" } });

            items.arrows = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Arrow");
            await items.longbow.update({ "system.ammo.default": items.arrows.id });
            await items.arrows.update({ "system.abundant": false });
            usage = await items.longbow.use({ skipDialog: true, chatMessage: false });
          });

          it("should be an object", () => {
            expect(usage).to.be.an("object");
          });
          it("should have the correct attack formula", () => {
            const parts = usage.shared.chatData.system.rolls.attacks[0].attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            const expected = new Set(["2[Dexterity]"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });
          it("should have the correct damage formula", () => {
            const parts = usage.shared.chatData.system.rolls.attacks[0].damage[0].formula.split(" + ");
            const expected = new Set(["min(4,0)[Strength]", "sizeRoll(1, 8, 4)"]);
            expect(new Set(parts)).to.deep.equal(expected);
          });
          it("should use ammo", () => {
            expect(items.arrows.system.quantity).to.equal(19);
          });
        });

        describe("attack with higher BAB and ammo present", () => {
          let msg;
          before(async () => {
            items.fighterClass = await addCompendiumItemToActor(actor, "pf1-next.classes", "Fighter", {
              system: { level: 10 },
            });
            const usage = await items.longbow.use({ skipDialog: true });
            msg = usage.shared.message;
            messages.push(msg);
          });
          after(async () => {
            await items.fighterClass.delete();
          });

          it("should be a ChatMessage", () => {
            expect(msg).to.be.instanceOf(pf1.documents.ChatMessagePF);
          });
          it("should have the correct attack formula", () => {
            const parts = msg.systemRolls.attacks[0].attack.formula.split(" + ");
            expect(parts.shift()).to.equal("1d20");
            expect(parts).to.have.lengthOf(2);
            const expected = new Set(["10[Base Attack Bonus]", "2[Dexterity]"]);
            expect(new Set(parts)).to.deep.equal(expected);
            // TODO: Add test for iterative attacks
            // TODO: Add test for additional ammo usage
          });
        });
      });
    },
    { displayName: "PF1: Actor – Attack Items" },
  );
};
