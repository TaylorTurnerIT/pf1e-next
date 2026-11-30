import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

async function addChargedBow(actor) {
  const bow = await addCompendiumItemToActor(actor, "pf1.weapons-and-ammo", "Composite Longbow");
  await bow.defaultAction.update({
    ammo: { type: "arrow" },
    uses: { cost: "1", perAttack: true },
    bab: "6",
  });
  await bow.update({ "system.uses": { per: "charges", value: 20, maxFormula: "20" } });

  const arrows = await addCompendiumItemToActor(actor, "pf1.weapons-and-ammo", "Arrow");
  await arrows.update({ system: { quantity: 20, abundant: false } });
  await bow.update({ "system.ammo.default": arrows.id });
  return { bow, arrows };
}

const summarizeAttacks = (attacks) => attacks.map((attack) => ({
  type: attack.type,
  index: attack.index,
  ammo: attack.ammo?.id ?? null,
}));

/**
 * Action use extra attack tests.
 */
export const registerActionUseExtraAttackTests = () => {
  quench.registerBatch(
    "pf1.action-use.extra-attacks",
    async (context) => {
      const { it, expect, beforeEach, afterEach } = context;

      /** @type {pf1.documents.ActorPF} */
      let actor;
      /** @type {pf1.documents.ItemPF<pf1.models.item.WeaponModel>} */
      let bow;
      let arrows;

      beforeEach(async () => {
        actor = await createTestActor();
        ({ bow, arrows } = await addChargedBow(actor));
      });

      afterEach(async () => {
        await actor.delete();
      });

      it("uses the same complete attack collection with or without the dialog", async () => {
        const options = {
          haste: true,
          rapidShot: true,
          manyshot: true,
          chatMessage: false,
        };

        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        let dialogAttacks;
        /** @type {pf1.components.ActionUse} */
        let dialogUse;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          dialogAttacks = summarizeAttacks(dialog.attacks);
          expect(actionUse.shared.config.fullAttack).to.equal(true);
          return true;
        };

        try {
          dialogUse = await bow.use({ ...options, fullAttack: false, skipDialog: false });
        }
        finally {
          Dialog.wait = originalWait;
        }

        await arrows.update({ "system.quantity": 20 });
        await bow.update({ "system.uses.value": 20 });
        /** @type {pf1.components.ActionUse} */
        const skippedDialogUse = await bow.use({ ...options, skipDialog: true });

        expect(dialogAttacks).to.deep.equal(summarizeAttacks(skippedDialogUse.shared.attacks));
        expect(summarizeAttacks(dialogUse.shared.attacks)).to.deep.equal(dialogAttacks);
        expect(skippedDialogUse.shared.attacks.map((attack) => attack.type)).to.deep.equal([
          null,
          "manyshot",
          "rapidShot",
          "haste",
          "iterative",
        ]);

        const [first, manyshot] = skippedDialogUse.shared.attacks;
        expect(manyshot.index).to.equal(first.index);
        expect(manyshot.chatAttack.hasAttack).to.equal(false);
        expect(manyshot.chatAttack.hasDamage).to.equal(true);
        expect(skippedDialogUse.haveAttackType("haste")).to.equal(true);
        expect(skippedDialogUse.haveAttackType("rapidShot")).to.equal(true);
        expect(skippedDialogUse.haveAttackType("manyshot")).to.equal(true);
        expect(skippedDialogUse.shared.attackBonus).to.include(`-2[${_loc("PF1.ChangeFlags.rapidShot")}]`);
      });

      it("generates each extra attack alone, combinations, and disabled options", async () => {
        const cases = [
          [{ haste: true }, [null, "haste", "iterative"]],
          [{ rapidShot: true }, [null, "rapidShot", "iterative"]],
          [{ manyshot: true }, [null, "manyshot", "iterative"]],
          [{ haste: true, rapidShot: true }, [null, "rapidShot", "haste", "iterative"]],
          [{ haste: true, rapidShot: true, manyshot: true }, [null, "manyshot", "rapidShot", "haste", "iterative"]],
          [{ haste: false, rapidShot: false, manyshot: false }, [null, "iterative"]],
        ];

        for (const [options, expected] of cases) {
          await arrows.update({ "system.quantity": 20 });
          await bow.update({ "system.uses.value": 20 });
          /** @type {pf1.components.ActionUse} */
          const use = await bow.defaultAction.use({ ...options, skipDialog: true, chatMessage: false });
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal(expected);
        }
      });

      it("inherits actor flags and lets explicit false override them", async () => {
        const extraFlags = ["haste", "rapidShot", "manyshot"];
        await actor.createEmbeddedDocuments("Item", [{
          type: "feat",
          name: "Extra attack flags",
          system: { changeFlags: extraFlags },
        }]);
        for (const flag of extraFlags) expect(actor.changeFlags.has(flag)).to.equal(true);

        /** @type {pf1.components.ActionUse} */
        const use = await bow.defaultAction.use({ skipDialog: true, chatMessage: false });
        expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "manyshot", "rapidShot", "haste", "iterative"]);
        /** @type {pf1.components.ActionUse} */
        const disabled = await bow.defaultAction.use({
          haste: false, rapidShot: false, manyshot: false, skipDialog: true, chatMessage: false,
        });
        expect(disabled.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "iterative"]);
      });

      it("assigns default ammo after adding Haste in firing order in both paths", async () => {
        const options = { haste: true, rapidShot: false, manyshot: false, chatMessage: false };
        const expected = [
          { type: null, index: 0, ammo: arrows.id },
          { type: "haste", index: 1, ammo: arrows.id },
          { type: "iterative", index: 2, ammo: null },
        ];

        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          expect(summarizeAttacks(dialog.attacks)).to.deep.equal(expected);
          return true;
        };

        try {
          for (const skipDialog of [false, true]) {
            await arrows.update({ "system.quantity": 2 });
            await bow.update({ "system.uses.value": 20 });
            const use = await bow.defaultAction.use({ ...options, skipDialog, fullAttack: true });
            expect(summarizeAttacks(use.shared.attacks)).to.deep.equal(expected.slice(0, 2));
            expect(use.shared.ammoUsage[arrows.id]).to.equal(2);
          }
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("keeps existing ammo selections when an extra row is toggled", async () => {
        await arrows.update({ "system.quantity": 2 });
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          dialog.features.add("haste");

          const firstAmmo = dialog.attacks[0].ammo;
          const secondAmmo = dialog.attacks[1].ammo;
          dialog._onToggleFlag(new MouseEvent("click"), { name: "config.haste", checked: true });

          expect(summarizeAttacks(dialog.attacks)).to.deep.equal([
            { type: null, index: 0, ammo: arrows.id },
            { type: "haste", index: 1, ammo: null },
            { type: "iterative", index: 2, ammo: arrows.id },
          ]);
          expect(dialog.attacks[0].ammo).to.equal(firstAmmo);
          expect(dialog.attacks[2].ammo).to.equal(secondAmmo);
          actionUse.setAttackAmmo(dialog.attacks[1], arrows.id);
          expect(dialog.attacks[1].ammo).to.equal(null);
          actionUse.setAttackAmmo(dialog.attacks[0], null);
          dialog._onToggleFlag(new MouseEvent("click"), { name: "config.haste", checked: false });
          dialog._onToggleFlag(new MouseEvent("click"), { name: "config.haste", checked: true });
          expect(dialog.attacks[0].ammo).to.equal(null);
          expect(dialog.attacks[1].ammo?.id).to.equal(arrows.id);
          expect(dialog.attacks[2].ammo).to.equal(secondAmmo);

          const haste = dialog.attacks[1];
          const hasteAmmo = haste.ammo;
          dialog.features.add("rapidShot");
          dialog._onToggleFlag(new MouseEvent("click"), { name: "config.rapidShot", checked: true });
          expect(dialog.attacks.map((attack) => attack.type)).to.deep.equal([null, "rapidShot", "haste", "iterative"]);
          expect(dialog.attacks[1].ammo).to.equal(null);
          expect(dialog.attacks[2]).to.equal(haste);
          expect(haste.ammo).to.equal(hasteAmmo);
          dialog._onToggleFlag(new MouseEvent("click"), { name: "config.rapidShot", checked: false });
          expect(dialog.attacks[1]).to.equal(haste);
          expect(haste.ammo).to.equal(hasteAmmo);
          return true;
        };

        try {
          const use = await bow.defaultAction.use({ haste: false, skipDialog: false, chatMessage: false });
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal(["haste", "iterative"]);
          expect(use.shared.ammoUsage[arrows.id]).to.equal(2);
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("pairs Manyshot with its first attack and preserves its damage", async () => {
        await pf1.models.components.Conditional.create({
          name: "Arrow damage",
          default: true,
          modifiers: [
            { target: "damage", subTarget: "attack_0", formula: "101", damageType: ["fire"] },
            { target: "damage", subTarget: "allDamage", formula: "203", damageType: ["cold"] },
          ],
        }, { parent: bow.defaultAction });

        const use = await bow.defaultAction.use({ manyshot: true, skipDialog: true, chatMessage: false });
        const [firstAttack, manyshot] = use.shared.attacks;
        const damageTotals = (attack) => attack.chatAttack.damage.rolls.map((roll) => roll.total);

        expect(manyshot.type).to.equal("manyshot");
        expect(manyshot.index).to.equal(firstAttack.index);
        expect(damageTotals(firstAttack)).to.include.members([101, 203]);
        expect(damageTotals(manyshot)).to.include.members([101, 203]);
      });

      it("changes Manyshot's ammo independently in the rendered dialog", async () => {
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          try {
            await dialog.render({ force: true });
            const [first, manyshot] = dialog.attacks;
            expect(first.ammo?.id).to.equal(arrows.id);
            expect(manyshot.ammo?.id).to.equal(arrows.id);

            const manyshotElement = dialog.element.querySelector('.attack[data-type="manyshot"]');
            manyshotElement.querySelector('[data-action="openAmmoSelect"]').click();
            manyshotElement.querySelector('[data-ammo-id="null"] [data-action="selectAmmo"]').click();
            expect(first.ammo?.id).to.equal(arrows.id);
            expect(manyshot.ammo).to.equal(null);

            await dialog.render({ parts: ["main"] });
            dialog.element.querySelector('[data-action="fullAttack"]').click();
            return await dialog.promise;
          }
          finally {
            await dialog.close();
          }
        };

        try {
          const use = await bow.defaultAction.use({ manyshot: true, fullAttack: true, skipDialog: false, chatMessage: false });
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "iterative"]);
          expect(arrows.system.quantity).to.equal(18);
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("rejects Manyshot for a ranged attack without damage", async () => {
        const action = bow.defaultAction;
        await action.update({ "damage.parts": [] });
        expect(action.isRanged).to.equal(true);
        expect(action.hasDamage).to.equal(false);

        const use = await action.use({ manyshot: true, fullAttack: true, skipDialog: true, chatMessage: false });
        expect(use.shared.config.manyshot).to.equal(false);
        expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "iterative"]);
      });

      it("drops Manyshot when its paired first attack does not fire", async () => {
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          actionUse.setAttackAmmo(dialog.attacks[0], null);
          dialog.refreshAmmoUsage();
          return true;
        };

        try {
          /** @type {pf1.components.ActionUse} */
          const use = await bow.defaultAction.use({ manyshot: true, rapidShot: true, skipDialog: false, chatMessage: false });
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal(["rapidShot", "iterative"]);
          expect(use.haveAttackType("manyshot")).to.equal(false);
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("shows only the extra attack tags that apply to the roll", async () => {
        const tags = (use) => use.shared.templateData.properties.find((property) => property.id === "common").value.map((tag) => tag.text);
        const haste = _loc("PF1.ChangeFlags.haste");
        const manyshot = _loc("PF1.ChangeFlags.manyshot");
        const rapidShot = _loc("PF1.ChangeFlags.rapidShot");
        const options = { haste: true, manyshot: true, rapidShot: true, skipDialog: true, chatMessage: false };

        await arrows.update({ "system.quantity": 1 });
        const full = await bow.defaultAction.use(options);
        expect(full.shared.attacks.map((attack) => attack.type)).to.deep.equal([null]);
        expect(tags(full)).to.include(rapidShot);
        expect(tags(full)).to.not.include(haste);
        expect(tags(full)).to.not.include(manyshot);

        await arrows.update({ "system.quantity": 1 });
        const single = await bow.defaultAction.use({ ...options, fullAttack: false });
        expect(tags(single)).to.not.include(haste);
        expect(tags(single)).to.not.include(rapidShot);
        expect(tags(single)).to.not.include(manyshot);
      });

      it("uses logical attack indexes for conditionals in both paths and after ammo filtering", async () => {
        await pf1.models.components.Conditional.create({
          name: "Attack-specific modifiers",
          default: true,
          modifiers: [
            { target: "damage", subTarget: "attack_0", formula: "101", damageType: ["fire"] },
            { target: "attack", subTarget: "attack_0", formula: "102" },
            { target: "attack", subTarget: "rapidShotAttack", formula: "103" },
            { target: "attack", subTarget: "hasteAttack", formula: "104" },
            { target: "damage", subTarget: "allDamage", formula: "200 + @attackCount", damageType: ["cold"] },
          ],
        }, { parent: bow.defaultAction });

        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        let removeFirstAttackAmmo = false;
        Dialog.wait = async (actionUse) => {
          if (removeFirstAttackAmmo) actionUse.setAttackAmmo(actionUse.shared.attacks[0], null);
          return true;
        };

        try {
          const cases = [
            { skipDialog: false, removeFirst: false, indexes: [0, 0, 1, 2, 3] },
            { skipDialog: true, removeFirst: false, indexes: [0, 0, 1, 2, 3] },
            { skipDialog: false, removeFirst: true, indexes: [1, 2, 3] },
          ];
          for (const { skipDialog, removeFirst, indexes } of cases) {
            removeFirstAttackAmmo = removeFirst;
            await arrows.update({ "system.quantity": 20 });
            await bow.update({ "system.uses.value": 20 });
            const use = await bow.defaultAction.use({ rapidShot: true, haste: true, manyshot: true, skipDialog, chatMessage: false });
            expect(use.shared.attacks.map((attack) => attack.index)).to.deep.equal(indexes);

            for (const { chatAttack, index, type } of use.shared.attacks) {
              expect(chatAttack.hasAttack).to.equal(type !== "manyshot");
              if (type !== "manyshot") {
                expect(/\b102\b/.test(chatAttack.attack.formula)).to.equal(index === 0);
                expect(/\b103\b/.test(chatAttack.attack.formula)).to.equal(type === "rapidShot");
                expect(/\b104\b/.test(chatAttack.attack.formula)).to.equal(type === "haste");
              }
              expect(chatAttack.damage.rolls.some((roll) => roll.total === 101)).to.equal(index === 0);
              expect(chatAttack.damage.rolls.some((roll) => roll.total === 200 + index)).to.equal(true);
            }
          }
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("rolls only the first attack and honors conditional overrides from the rendered dialog", async () => {
        await actor.createEmbeddedDocuments("Item", [{
          type: "feat",
          name: "Haste flag",
          system: { changeFlags: ["haste"] },
        }]);
        const [conditional] = await pf1.models.components.Conditional.create({
          name: "Optional bonus",
          default: true,
          modifiers: [{ target: "attack", subTarget: "allAttack", formula: "250" }],
        }, { parent: bow.defaultAction });
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          try {
            await dialog.render({ force: true });
            expect(dialog.attacks[1].type).to.equal("haste");
            expect(dialog.attacks[1].ammo?.id).to.equal(arrows.id);
            expect(dialog.element.querySelector(`input[name="conditionals.${conditional.id}"]`).checked).to.equal(true);
            dialog.element.querySelector(`input[name="conditionals.${conditional.id}"]`).click();
            await dialog.render({ parts: ["main"] });
            dialog.element.querySelector('[data-action="singleAttack"]').click();
            return await dialog.promise;
          }
          finally {
            await dialog.close();
          }
        };

        try {
          const use = await bow.defaultAction.use({ skipDialog: false, chatMessage: false });
          expect(use.shared.fullAttack).to.equal(false);
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null]);
          expect(use.shared.conditionals).to.not.include(conditional.id);
          expect(use.shared.attacks[0].chatAttack.attack.formula).to.not.include("250");
        }
        finally {
          Dialog.wait = originalWait;
        }
      });
    },
    { displayName: "PF1: Action Use – Extra Attacks" },
  );
};

/**
 * Action use charge tests.
 */
export const registerActionUseChargeTests = () => {
  quench.registerBatch(
    "pf1.action-use.charges",
    (context) => {
      const { it, expect, beforeEach, afterEach } = context;

      let actor;
      let bow;
      let arrows;

      beforeEach(async () => {
        actor = await createTestActor();
        ({ bow, arrows } = await addChargedBow(actor));
      });

      afterEach(async () => {
        await actor.delete();
      });

      it("fires once with one charge left in either attack mode", async () => {
        for (const fullAttack of [false, true]) {
          await arrows.update({ "system.quantity": 2 });
          await bow.update({ "system.uses.value": 1 });
          /** @type {pf1.components.ActionUse} */
          const use = await bow.defaultAction.use({
            haste: true,
            rapidShot: true,
            manyshot: true,
            fullAttack,
            skipDialog: true,
            chatMessage: false,
          });

          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null]);
          expect(use.shared.attacks[0].chargeCost).to.equal(1);
          expect(use.shared.totalChargeCost).to.equal(1);
          expect(use.shared.ammoUsage[arrows.id]).to.equal(1);
          expect(bow.charges).to.equal(0);
          expect(arrows.system.quantity).to.equal(1);
          expect(use.haveAttackType("haste"), "haste disabled").to.equal(false);
          expect(use.haveAttackType("manyshot"), "manyshot disabled").to.equal(false);
          expect(use.shared.config.rapidShot, "rapidshot enabled in config").to.equal(true);
        }
      });

      it("spends the charge cost once for a Full Attack with Per Attack disabled", async () => {
        await bow.defaultAction.update({ uses: { cost: "2", perAttack: false } });
        await bow.update({ "system.uses.value": 5 });

        /** @type {pf1.components.ActionUse} */
        const use = await bow.defaultAction.use({ fullAttack: true, skipDialog: true, chatMessage: false });

        expect(use.shared.chatAttacks).to.have.lengthOf(2);
        expect(use.shared.totalChargeCost).to.equal(2);
        expect(bow.charges).to.equal(3);
      });
    },
    { displayName: "PF1: Action Use – Charges" },
  );
};
