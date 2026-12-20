import * as PF1CONST from "../const.mjs";
import { createTestActor, addCompendiumItemToActor, unitTest_renderActorSheet } from "./actor-utils.mjs";

export const registerActorItemClassTests = () => {
  // ---------------------------------- //
  // Actor stats                        //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.items.class",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /**
       * @type {object}
       * Handles a shared context to pass between functions
       */
      const shared = {};
      /** @type {pf1.documents.ActorPF} */
      let actor;
      before(async () => {
        actor = await createTestActor({});
        shared.actor = actor;
      });
      after(async () => {
        await actor.delete();
      });

      // ---------------------------------- //
      // Class                              //
      // ---------------------------------- //
      describe("add classes", () => {
        // ---------------------------------- //
        // Fighter                            //
        // ---------------------------------- //
        describe("test Fighter single-class", async () => {
          const cls = {};
          before(async () => {
            cls.fighter = await addCompendiumItemToActor(actor, "pf1-next.classes", "Fighter");
          });
          after(async () => {
            await actor.deleteEmbeddedDocuments(
              "Item",
              Object.values(cls).map((cls) => cls.id),
            );
          });

          it("add Fighter", () => {
            expect(actor.itemTypes.class).to.be.an("array").with.lengthOf(1);
            expect(actor.itemTypes.class.find((o) => o === cls.fighter).name).to.equal("Fighter");
          });

          it("has 1 BAB", () => {
            expect(actor.system.attributes.bab.total).to.equal(1);
          });

          describe("has appropriate saving throws", () => {
            /**
             * Fort should be 5, Reflex should be 2 and Will should be 2
             */
            it("has appropriate Fortitude", () => {
              expect(actor.system.attributes.savingThrows.fort.total).to.equal(5);
            });
            it("has appropriate Reflex", () => {
              expect(actor.system.attributes.savingThrows.ref.total).to.equal(2);
            });
            it("has appropriate Will", () => {
              expect(actor.system.attributes.savingThrows.will.total).to.equal(2);
            });
          });

          describe("has appropriate hit points", () => {
            const previousHealthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").toObject();

            before(async () => {
              // Set HP to automatic calculation
              await game.settings.set(
                PF1CONST.SYSTEM_ID,
                "healthConfig",
                foundry.utils.mergeObject(
                  previousHealthConfig,
                  {
                    pc: {
                      continuous: true,
                      classes: {
                        base: { auto: true, rate: 0.5, maximized: true },
                        npc: { auto: true, rate: 0.5, maximized: false },
                        racial: { auto: true, rate: 0.5, maximized: false },
                      },
                      rules: {
                        useWoundsAndVigor: false,
                      },
                      rounding: "up",
                      maximized: 1,
                    },
                  },
                  { inplace: false },
                ),
              );
              actor.reset(); // Ensure setting change takes hold
            });
            after(async () => {
              await game.settings.set(PF1CONST.SYSTEM_ID, "healthConfig", previousHealthConfig);
            });
            /**
             * Combined with base Con (16),
             * HP should be 13
             */
            it("should be 13", () => {
              expect(actor.system.attributes.hp.max).to.equal(13);
            });
          });
        });

        // ---------------------------------- //
        // Wizard/Fighter/Hunter              //
        // ---------------------------------- //
        describe("add Wizard/Fighter/Hunter multiclass", () => {
          const cls = {};
          before(async () => {
            cls.fighter = await addCompendiumItemToActor(actor, "pf1-next.classes", "Fighter", { system: { level: 2 } });
            cls.wizard = await addCompendiumItemToActor(actor, "pf1-next.classes", "Wizard", { system: { level: 5 } });
            cls.hunter = await addCompendiumItemToActor(actor, "pf1-next.classes", "Hunter", { system: { level: 9 } });
          });
          after(async () => {
            await actor.deleteEmbeddedDocuments(
              "Item",
              Object.values(cls).map((cls) => cls.id),
            );
          });

          it("add classes", () => {
            expect(actor.itemTypes.class).to.be.an("array").with.lengthOf(3);
            expect(actor.itemTypes.class.find((o) => o === cls.fighter).name).to.equal("Fighter");
            expect(actor.itemTypes.class.find((o) => o === cls.wizard).name).to.equal("Wizard");
            expect(actor.itemTypes.class.find((o) => o === cls.hunter).name).to.equal("Hunter");
            it("fighter is level 2", () => {
              expect(cls.fighter.system.level).to.equal(2);
            });
            it("wizard is level 5", () => {
              expect(cls.wizard.system.level).to.equal(5);
            });
            it("hunter is level 9", () => {
              expect(cls.hunter.system.level).to.equal(9);
            });
          });

          describe("has appropriate hit points", () => {
            const previousHealthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").toObject();
            before(async () => {
              // Set HP to automatic calculation
              await game.settings.set(
                PF1CONST.SYSTEM_ID,
                "healthConfig",
                foundry.utils.mergeObject(
                  previousHealthConfig,
                  {
                    continuous: true,
                    rounding: "up",
                    hitdice: {
                      PC: { auto: true, rate: 0.5, maximized: true },
                    },
                    maximized: 1,
                    variants: {
                      pc: {
                        useWoundsAndVigor: false,
                      },
                      npc: {
                        useWoundsAndVigor: false,
                      },
                    },
                  },
                  { inplace: false },
                ),
              );
              actor.reset();
            });
            after(async () => {
              await game.settings.set(PF1CONST.SYSTEM_ID, "healthConfig", previousHealthConfig);
            });
            /**
             * Combined with base Con (16),
             * HP should be 122
             */
            it("should be 122", () => {
              expect(actor.system.attributes.hp.max).to.equal(122);
            });
          });

          describe("has appropriate wounds/vigor", () => {
            const previousHealthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").toObject();
            before(async () => {
              // Set wounds/vigor
              await game.settings.set(
                PF1CONST.SYSTEM_ID,
                "healthConfig",
                foundry.utils.mergeObject(
                  previousHealthConfig,
                  {
                    variants: {
                      pc: { useWoundsAndVigor: true },
                      npc: { useWoundsAndVigor: true },
                    },
                  },
                  {
                    inplace: false,
                  },
                ),
              );
              actor.reset();
            });
            after(async () => {
              await game.settings.set(PF1CONST.SYSTEM_ID, "healthConfig", previousHealthConfig);
            });

            describe("wounds", () => {
              it("should be 32", () => {
                expect(actor.system.attributes.wounds.max).to.equal(32);
              });
            });

            describe("vigor", () => {
              it.skip("should be 81", () => {
                expect(actor.system.attributes.vigor.max).to.equal(81);
              });
            });
          });

          describe("has appropriate BAB", () => {
            describe("under regular rules", () => {
              const prevSetting = game.settings.get(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses");
              before(async () => {
                if (prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", false);
                actor.reset();
              });
              after(async () => {
                if (prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", true);
              });

              it("has appropriate BAB", () => {
                expect(actor.system.attributes.bab.total).to.equal(10);
              });
            });

            describe("under Fractional Base Bonuses", () => {
              const prevSetting = game.settings.get(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses");
              before(async () => {
                if (!prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", true);
                actor.reset();
              });
              after(async () => {
                if (!prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", false);
              });

              it("has appropriate BAB", () => {
                expect(actor.system.attributes.bab.total).to.equal(11);
              });
            });
          });

          describe("has appropriate saving throws", () => {
            describe("under regular rules", () => {
              const prevSetting = game.settings.get(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses");
              before(async () => {
                if (prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", false);
                actor.reset();
              });
              after(async () => {
                if (prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", true);
              });

              it("has appropriate Fortitude", () => {
                expect(actor.system.attributes.savingThrows.fort.total).to.equal(13);
              });
              it("has appropriate Reflex", () => {
                expect(actor.system.attributes.savingThrows.ref.total).to.equal(9);
              });
              it("has appropriate Will", () => {
                expect(actor.system.attributes.savingThrows.will.total).to.equal(9);
              });
            });

            describe("under Fractional Base Bonuses", () => {
              const prevSetting = game.settings.get(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses");
              before(async () => {
                if (!prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", true);
                actor.reset();
              });
              after(async () => {
                if (!prevSetting) await game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", false);
              });

              it("has appropriate Fortitude", () => {
                expect(actor.system.attributes.savingThrows.fort.total).to.equal(12);
              });
              it("has appropriate Reflex", () => {
                expect(actor.system.attributes.savingThrows.ref.total).to.equal(10);
              });
              it("has appropriate Will", () => {
                expect(actor.system.attributes.savingThrows.will.total).to.equal(10);
              });
            });
          });

          // ---------------------------------- //
          // Render sheet                       //
          // ---------------------------------- //
          unitTest_renderActorSheet(shared, context);
        });
      });
    },
    { displayName: "PF1: Actor – Class Items" },
  );
};
