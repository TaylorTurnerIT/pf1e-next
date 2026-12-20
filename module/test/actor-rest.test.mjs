import * as PF1CONST from "../const.mjs";
import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

export const registerActorRestTests = () => {
  // ---------------------------------- //
  // Actor stats                        //
  // ---------------------------------- //
  quench.registerBatch(
    "pf1.actor.util.rest",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /** @type {pf1.documents.ActorPF} */
      let actor;

      const hd = 10;
      const hp = 100;
      const conBonus = 2 * hd;

      let healthConfig;

      before(async () => {
        healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").toObject();
        await game.settings.set(
          PF1CONST.SYSTEM_ID,
          "healthConfig",
          foundry.utils.mergeObject(
            healthConfig,
            {
              hitdice: {
                Racial: {
                  auto: true,
                  rate: 1,
                  maximized: false,
                },
                PC: {
                  auto: true,
                  rate: 1,
                  maximized: true,
                },
                NPC: {
                  auto: true,
                  rate: 1,
                  maximized: false,
                },
              },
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
        actor = await createTestActor({ system: { abilities: { con: { value: 14 } } } });
      });
      after(async () => {
        await game.settings.set(PF1CONST.SYSTEM_ID, "healthConfig", healthConfig);
        await actor.delete();
      });

      describe("rest", () => {
        const items = {};
        before(async () => {
          items.wLongsword = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Longsword");
          items.aLongsword = await Item.implementation.create(pf1.documents.ItemPF.fromItem(items.wLongsword), {
            parent: actor,
          });

          items.sFireball = await addCompendiumItemToActor(actor, "pf1-next.spells", "Fireball", {
            system: { spellbook: "primary", level: 3 },
          });
          items.sShield = await addCompendiumItemToActor(actor, "pf1-next.spells", "Shield", {
            system: { spellbook: "primary", level: 1 },
          });
          items.fBurn = await addCompendiumItemToActor(actor, "pf1-next.class-abilities", "Burn");
          items.fFleet = await addCompendiumItemToActor(actor, "pf1-next.feats", "Fleet");
          items.fWarrior = await addCompendiumItemToActor(actor, "pf1-next.classes", "Warrior");
        });

        describe("setup and test actor", () => {
          before(async () => {
            await items.fWarrior.update({
              system: {
                level: hd,
                hp,
              },
            });

            await actor.createSpellbook({ class: "warrior" });
          });

          describe("maximum health", () => {
            const maxHP = hp + conBonus;
            it(`should have ${maxHP} hp`, () => {
              expect(actor.system.attributes.hp.value).to.equal(maxHP);
            });
          });

          // TODO: Consume spell slots, add burn, etc.
          describe("reduce resources", () => {
            const damage = Math.floor(hp / 2);
            describe(`reduce health by ${damage}`, () => {
              before(async () => {
                await actor.applyDamage(damage, { forceDialog: false });
              });

              it("should have 50 hit points missing", () => {
                expect(actor.system.attributes.hp.value).to.equal(hp + conBonus - damage);
              });
            });
          });
        });

        describe("perform rest", () => {
          let oldHP;
          before(async () => {
            oldHP = actor.system.attributes.hp.value;
            await actor.performRest();
          });

          it(`should have restored HD (${hd}) worth of hit points`, () => {
            expect(actor.system.attributes.hp.value).to.equal(oldHP + hd);
          });
        });
      });
    },
    { displayName: "PF1: Actor – Resting" },
  );
};
