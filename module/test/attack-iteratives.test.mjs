import * as PF1CONST from "../const.mjs";

const iteratives = [
  [1],
  [2],
  [3],
  [4],
  [5],
  [6, 1], // Iter
  [7, 2],
  [8, 3],
  [9, 4],
  [10, 5],
  [11, 6, 1], // Iter
  [12, 7, 2],
  [13, 8, 3],
  [14, 9, 4],
  [15, 10, 5],
  [16, 11, 6, 1], // Iter
  [17, 12, 7, 2],
  [18, 13, 8, 3],
  [19, 14, 9, 4],
  [20, 15, 10, 5],
];

const flurrySingle = 0;

const flurryProg = [
  [-1, -1], // TWF
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 3],
  [4, 4, -1], // Iter
  [5, 5, 0],
  [6, 6, 1, 1], // ITWF
  [7, 7, 2, 2],
  [8, 8, 3, 3],
  [9, 9, 4, 4, -1], // Iter
  [10, 10, 5, 5, 0],
  [11, 11, 6, 6, 1],
  [12, 12, 7, 7, 2],
  [13, 13, 8, 8, 3, 3], // GTWF
  [14, 14, 9, 9, 4, 4, -1], // Iter
  [15, 15, 10, 10, 5, 5, 0],
  [16, 16, 11, 11, 6, 6, 1],
  [17, 17, 12, 12, 7, 7, 2],
  [18, 18, 13, 13, 8, 8, 3],
];

const unflurrySingle = 1;

const unflurryProg = [
  [1, 1], // Flurry
  [2, 2],
  [3, 3],
  [4, 4],
  [5, 5],
  [6, 6, 1], // Iter
  [7, 7, 2],
  [8, 8, 3],
  [9, 9, 4],
  [10, 10, 5],
  [11, 11, 11, 6, 1], // Flurry + Iter
  [12, 12, 12, 7, 2],
  [13, 13, 13, 8, 3],
  [14, 14, 14, 9, 4],
  [15, 15, 15, 10, 5],
  [16, 16, 16, 11, 6, 1], // Iter
  [17, 17, 17, 12, 7, 2],
  [18, 18, 18, 13, 8, 3],
  [19, 19, 19, 14, 9, 4],
  [20, 20, 20, 15, 10, 5],
];

const prettyArray = (arr) => "[" + arr.join(", ") + "]";

export const registerAttackIterativesTests = () => {
  quench.registerBatch(
    "pf1.attacks.iteratives",
    async (context) => {
      const { describe, it, expect, before, after } = context;

      /** @type {pf1.documents.ItemPF<pf1.models.item.AttackModel>} */
      let unarmed;
      /** @type {pf1.documents.ActorPF} */
      let actor;
      /** @type {pf1.documents.ItemPF<pf1.models.item.ClassModel>} */
      let cls;

      let unchainedWasEnabled;

      before(async () => {
        unchainedWasEnabled = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");
        // These tests fail if unchained is enabled
        await game.settings.set(PF1CONST.SYSTEM_ID, "unchainedActionEconomy", false);

        // Monk
        const baseCls = await fromUuid("Compendium.pf1-next.classes.Item.W8dxwZ1CZiwLKsqr");
        // Unarmed Strike
        const baseAtk = await fromUuid("Compendium.pf1-next.monster-abilities.Item.1sU57tRb1My6XZMC");

        actor = new Actor.implementation({
          name: "test monk",
          type: "character",
          items: [baseCls.toObject(), baseAtk.toObject()],
        });

        // Basic prep for unarmed
        unarmed = actor.itemTypes.attack[0];
        unarmed.updateSource({ system: { class: "monk" } }); // Class association

        // Class
        cls = actor.itemTypes.class[0];

        actor.reset();
      });

      after(async () => {
        game.settings.set(PF1CONST.SYSTEM_ID, "unchainedActionEconomy", unchainedWasEnabled);
      });

      describe("flurry (chained)", () => {
        before(() => {
          cls.updateSource({ system: { level: 1, bab: "med" } });

          const atkData = unarmed.toObject();
          const atkId = Object.keys(atkData.system.actions)[0];
          const act = atkData.system.actions[atkId];
          act.bab = "@class.level";
          act.extraAttacks ??= {};
          act.extraAttacks.type = "flurry";
          unarmed.updateSource({ system: { actions: atkData.system.actions } });

          actor.reset();
        });

        describe("full attack", () => {
          for (let i = 0; i < 20; i++) {
            const level = i + 1;
            const expectedProg = flurryProg[i];
            it(`Level ${level} – ${prettyArray(expectedProg)}`, () => {
              cls.updateSource({ system: { level } });
              actor.reset();

              /** @type {number[]} */
              const attacks = unarmed.defaultAction
                .getAttacks({ full: true, resolve: true, bonuses: true })
                .map((i) => i.bonus);

              attacks.sort((a, b) => b - a);
              expectedProg.sort((a, b) => b - a);

              expect(attacks).to.deep.equal(expectedProg);
            });
          }
        });

        it("single attack", () => {
          /** @type {number[]} */
          const attacks = unarmed.defaultAction
            .getAttacks({ full: false, resolve: true, bonuses: true })
            .map((i) => i.bonus);

          expect(attacks, "single attack").to.be.an("array").with.lengthOf(1);
          expect(attacks[0], "attack bonus").to.equal(flurrySingle);
        });
      });

      describe("flurry (unchained)", () => {
        before(() => {
          cls.updateSource({ system: { level: 1, bab: "high" } });

          const atkData = unarmed.toObject();
          const atkId = Object.keys(atkData.system.actions)[0];
          const act = atkData.system.actions[atkId];
          delete act.bab;
          act.extraAttacks ??= {};
          act.extraAttacks.type = "unflurry";
          unarmed.updateSource({ system: { actions: atkData.system.actions } });

          actor.reset();
        });

        describe("full attack", () => {
          for (let i = 0; i < 20; i++) {
            const level = i + 1;
            const expectedProg = unflurryProg[i];
            it(`Level ${level} – ${prettyArray(expectedProg)}`, () => {
              cls.updateSource({ system: { level } });
              actor.reset();

              /** @type {number[]} */
              const attacks = unarmed.defaultAction
                .getAttacks({ full: true, resolve: true, bonuses: true })
                .map((i) => i.bonus);

              attacks.sort((a, b) => b - a);
              expectedProg.sort((a, b) => b - a);

              expect(attacks).to.deep.equal(expectedProg);
            });
          }
        });

        it("single attack", () => {
          /** @type {number[]} */
          const attacks = unarmed.defaultAction
            .getAttacks({ full: false, resolve: true, bonuses: true })
            .map((i) => i.bonus);

          expect(attacks, "single attack").to.be.an("array").with.lengthOf(1);
          expect(attacks[0], "attack bonus").to.equal(unflurrySingle);
        });
      });
    },
    { displayName: "PF1: Item – Attack Iteratives" },
  );
};
