import { createTestActor, addCompendiumItemToActor } from "./actor-utils.mjs";

async function addChargedBow(actor) {
  const bow = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Composite Longbow");
  await bow.defaultAction.update({
    ammo: { type: "arrow" },
    uses: { cost: "1", perAttack: true },
    bab: "6",
  });
  await bow.update({ "system.uses": { per: "charges", value: 20, maxFormula: "20" } });

  const arrows = await addCompendiumItemToActor(actor, "pf1-next.weapons-and-ammo", "Arrow");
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

      it("selects iteratives by number and extra attacks by type in firing order", async () => {
        const use = await bow.defaultAction.use({
          attacks: ["haste", 1, 99, 0], rapidShot: true, manyshot: true, skipDialog: true, chatMessage: false,
        });
        expect(use.shared.config.attacks).to.deep.equal([0, "manyshot", "haste", 1]);
        expect(use.shared.attacks.map((attack) => [attack.selectionId, attack.type])).to.deep.equal([
          [0, null], ["manyshot", "manyshot"], ["haste", "haste"], [1, "iterative"],
        ]);

        const manyshot = await bow.defaultAction.use({
          attacks: ["manyshot"], skipDialog: true, chatMessage: false,
        });
        expect(manyshot.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "manyshot"]);
      });

      it("includes Manyshot with attack zero when enabled by an actor flag", async () => {
        await actor.createEmbeddedDocuments("Item", [{
          type: "feat",
          name: "Manyshot flag",
          system: { changeFlags: ["manyshot"] },
        }]);
        const options = { attacks: [0], skipDialog: true, chatMessage: false };
        const enabled = await bow.defaultAction.use(options);
        expect(enabled.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "manyshot"]);
        const disabled = await bow.defaultAction.use({ ...options, manyshot: false });
        expect(disabled.shared.attacks.map((attack) => attack.type)).to.deep.equal([null]);
      });

      it("translates skipped attacks into selection keys in firing order", async () => {
        const use = await bow.defaultAction.use({
          skipAttacks: 2, fullAttack: false, skipDialog: true, haste: true, rapidShot: true, manyshot: true, chatMessage: false,
        });
        expect(use.shared.fullAttack).to.equal(true);
        expect(use.shared.config.attacks).to.deep.equal(["haste", 1]);
        expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal(["haste", "iterative"]);
      });

      it("numbers custom attacks individually for selection and skipping", async () => {
        const action = bow.defaultAction;
        await action.update({
          extraAttacks: {
            type: "custom",
            manual: [
              { name: "First follow-up", formula: "0" },
              { name: "Second follow-up", formula: "0" },
            ],
          },
        });
        const options = { skipDialog: true, chatMessage: false };

        const selected = await action.use({ ...options, attacks: [2] });
        expect(selected.shared.attacks.map((attack) => attack.label)).to.deep.equal(["Second follow-up"]);

        const skipped = await action.use({ ...options, skipAttacks: 2 });
        expect(skipped.shared.config.attacks).to.deep.equal([2]);
        expect(skipped.shared.attacks.map((attack) => attack.label)).to.deep.equal(["Second follow-up"]);
      });

      it("lets an explicit Full Attack selection take precedence over skipping attacks", async () => {
        const explicit = await bow.defaultAction.use({
          skipAttacks: 99, fullAttack: false, skipDialog: true, chatMessage: false, attacks: [0],
        });
        expect(explicit.shared.fullAttack).to.equal(true);
        expect(explicit.shared.config.attacks).to.deep.equal([0]);
        expect(explicit.shared.attacks.map((attack) => attack.type)).to.deep.equal([null]);
      });

      it("ignores attack selections if Full Attack is turned off", async () => {
        const hook = Hooks.on("pf1.action.init", (actionUse) => {
          if (actionUse.item === bow) actionUse.shared.config.fullAttack = false;
        });
        try {
          for (const selection of [{ attacks: [99] }, { skipAttacks: 99 }]) {
            const use = await bow.defaultAction.use({ ...selection, skipDialog: true, chatMessage: false });
            expect(use.shared.fullAttack).to.equal(false);
            expect(use.shared.attacks.map((attack) => attack.selectionId)).to.deep.equal([0]);
          }
        }
        finally {
          Hooks.off("pf1.action.init", hook);
        }
      });

      it("warns without spending ammo or charges when no requested attacks match", async () => {
        const warnings = [];
        const originalWarn = ui.notifications.warn;
        ui.notifications.warn = (message) => warnings.push(message);
        try {
          for (const selection of [{ skipAttacks: 99 }, { attacks: [99] }]) {
            warnings.length = 0;
            const use = await bow.defaultAction.use({ ...selection, skipDialog: true, chatMessage: false });
            expect(use).to.equal(undefined);
            expect(warnings).to.include("PF1.Application.ActionUse.NoMatchingAttacks");
            expect(arrows.system.quantity).to.equal(20);
            expect(bow.charges).to.equal(20);
          }
        }
        finally {
          ui.notifications.warn = originalWarn;
        }
      });

      it("rolls every attack when the dialog's All button is clicked with skipAttacks set", async () => {
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          expect(actionUse.shared.config.attacks).to.deep.equal(["haste", 1]);
          const dialog = new Dialog({ actionUse });
          try {
            await dialog.render({ force: true });
            const checkboxes = dialog.element.querySelectorAll("input.attack-selection:checked");
            expect(Array.from(checkboxes, (input) => input.closest(".attack").dataset.type)).to.deep.equal(["haste", "iterative"]);
            dialog.element.querySelector('[data-action="fullAttack"]').click();
            return await dialog.promise;
          }
          finally {
            await dialog.close();
          }
        };

        try {
          const use = await bow.defaultAction.use({
            skipAttacks: 2, skipDialog: false, haste: true, rapidShot: true, manyshot: true, chatMessage: false,
          });
          expect(use.shared.config.attacks).to.deep.equal([]);
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([
            null, "manyshot", "rapidShot", "haste", "iterative",
          ]);
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("submits iterative numbers and explicit extra attack types from the dialog", async () => {
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        Dialog.wait = async (actionUse) => {
          expect(actionUse.shared.config.attacks).to.deep.equal([0, "manyshot"]);
          const dialog = new Dialog({ actionUse });
          dialog.features.add("manyshot");
          try {
            await dialog.render({ force: true });
            const firstCheckbox = '.attack[data-index="0"] .attack-selection';
            const manyshotCheckbox = '.attack[data-type="manyshot"] .attack-selection';
            expect(dialog.element.querySelector(firstCheckbox).checked).to.equal(true);
            expect(dialog.element.querySelector(manyshotCheckbox).checked).to.equal(true);
            dialog.element.querySelector(firstCheckbox).click();
            await dialog.render({ parts: ["main", "footer"] });
            expect(dialog.element.querySelector(manyshotCheckbox).checked).to.equal(false);
            expect(actionUse.shared.config.attacks).to.deep.equal([]);
            dialog.element.querySelector(manyshotCheckbox).click();
            await dialog.render({ parts: ["main", "footer"] });
            expect(dialog.element.querySelector(firstCheckbox).checked).to.equal(true);

            const manyshotFlag = 'input[name="config.manyshot"]';
            dialog.element.querySelector(manyshotFlag).click();
            await dialog.render({ parts: ["main", "footer"] });
            expect(dialog.element.querySelector(manyshotCheckbox)).to.equal(null);
            expect(dialog.element.querySelector(firstCheckbox).checked).to.equal(true);
            expect(actionUse.shared.config.attacks).to.deep.equal([0]);
            dialog.element.querySelector(manyshotFlag).click();
            await dialog.render({ parts: ["main", "footer"] });
            expect(dialog.element.querySelector(manyshotCheckbox).checked).to.equal(true);

            dialog.element.querySelector('.attack[data-type="iterative"] .attack-selection').click();
            await dialog.render({ parts: ["main", "footer"] });
            dialog.element.querySelector('[data-action="selectedAttacks"]').click();
            return await dialog.promise;
          }
          finally {
            await dialog.close();
          }
        };

        try {
          const attacks = [0, 99];
          const use = await bow.defaultAction.use({ attacks, manyshot: true, haste: true, skipDialog: false, chatMessage: false });
          expect(attacks).to.deep.equal([0, 99]);
          expect(use.shared.config.attacks).to.deep.equal([0, "manyshot", 1]);
          expect(use.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "manyshot", "iterative"]);
        }
        finally {
          Dialog.wait = originalWait;
        }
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

      it("assigns the last arrow to the requested attack when skipping the dialog", async () => {
        for (const selection of [{ attacks: [1] }, { skipAttacks: 1 }]) {
          await arrows.update({ "system.quantity": 1 });
          const use = await bow.defaultAction.use({ ...selection, skipDialog: true, chatMessage: false });

          expect(summarizeAttacks(use.shared.attacks)).to.deep.equal([
            { type: "iterative", index: 1, ammo: arrows.id },
          ]);
          expect(arrows.system.quantity).to.equal(0);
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

      it("shows a Rapid Shot tag for its penalty", async () => {
        const tags = (use) => use.shared.templateData.properties.find((property) => property.id === "common").value.map((tag) => tag.text);
        const haste = _loc("PF1.ChangeFlags.haste");
        const manyshot = _loc("PF1.ChangeFlags.manyshot");
        const rapidShot = _loc("PF1.ChangeFlags.rapidShot");
        const options = { haste: true, manyshot: true, rapidShot: true, skipDialog: true, chatMessage: false };

        const penalty = `-2[${rapidShot}]`;
        const full = await bow.defaultAction.use({ ...options, attacks: [0, "haste"] });
        expect(full.shared.attacks.map((attack) => attack.type)).to.deep.equal([null, "manyshot", "haste"]);
        expect(full.shared.attackBonus).to.include(penalty);
        expect(tags(full)).to.include(rapidShot);
        expect(tags(full)).to.not.include(haste);
        expect(tags(full)).to.not.include(manyshot);

        const single = await bow.defaultAction.use({ ...options, fullAttack: false });
        expect(single.shared.attackBonus).to.not.include(penalty);
        expect(tags(single)).to.not.include(rapidShot);
      });

      it("targets named manual attack rows by their array index", async () => {
        const action = bow.defaultAction;
        const name = "Shield Bash";
        const manual = [{ name, formula: "0" }, { name: "", formula: "0" }, { name, formula: "0" }];
        await action.update({
          extraAttacks: { type: "advanced", manual, formula: { count: "1", label: "Follow-up {0}" } },
        });

        const { attack, damage } = action.getConditionalTargets();
        for (const { choices } of [attack, damage]) {
          expect(choices.attack_2).to.equal(`${_loc("PF1.Attack.one")} #3`);
          expect(Object.entries(choices).filter(([key]) => key.startsWith("manualAttack_"))).to.deep.equal([
            ["manualAttack_0", name],
            ["manualAttack_2", name],
          ]);
          expect(Object.keys(choices).slice(-2)).to.deep.equal(["manualAttack_0", "manualAttack_2"]);
        }

        await pf1.models.components.Conditional.create({
          name: "Manual attack modifiers",
          default: true,
          modifiers: [
            { target: "attack", subTarget: "manualAttack_0", formula: "101" },
            { target: "damage", subTarget: "manualAttack_0", formula: "102", damageType: ["fire"] },
            { target: "damage", subTarget: "attack_2", formula: "103", damageType: ["cold"] },
            { target: "attack", subTarget: "manualAttack_0", critical: "crit", formula: "104" },
          ],
        }, { parent: action });

        const resolved = action.getAttacks({ resolve: true, conditionals: true });
        const matchingRows = resolved.filter((attack) => attack.label === name);
        expect(matchingRows.map((attack) => attack.bonus)).to.deep.equal([307, 0]);
        expect(matchingRows.map((attack) => attack.type)).to.deep.equal(["manual", "manual"]);
        expect(resolved.find((attack) => attack.label === "Follow-up 1").type).to.equal("formulaic");

        for (const extras of [false, true]) {
          if (extras) {
            const renamed = "Pommel Strike";
            await action.update({ extraAttacks: { manual: [{ ...manual[0], name: renamed }, ...manual.slice(1)] } });
            expect(action.getConditionalTargets().attack.choices.manualAttack_0).to.equal(renamed);
          }
          const use = await action.use({ haste: extras, rapidShot: extras, skipDialog: true, chatMessage: false });
          const position = extras ? 4 : 2;
          expect(use.shared.attacks.find((attack) => attack.manualIndex === 0).index).to.equal(position);
          for (const { chatAttack, index } of use.shared.attacks) {
            const damageTotals = new Set(chatAttack.damage.rolls.map((roll) => roll.total));
            expect(/\b101\b/.test(chatAttack.attack.formula)).to.equal(index === position);
            expect(damageTotals.has(102)).to.equal(index === position);
            expect(damageTotals.has(103)).to.equal(index === 2);
          }
        }

        const selected = await action.use({ attacks: [4], fullAttack: true, skipDialog: true, chatMessage: false });
        expect(selected.shared.attacks.map((attack) => attack.manualIndex)).to.deep.equal([2]);
        expect(selected.shared.attacks[0].chatAttack.attack.formula).to.not.match(/\b101\b/);
        expect(selected.shared.attacks[0].chatAttack.damage.rolls.some((roll) => roll.total === 102)).to.equal(false);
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

      it("updates conditional bonuses in the rendered dialog and honors the submitted choices", async () => {
        await bow.defaultAction.update({ bab: "" });
        await actor.createEmbeddedDocuments("Item", [{
          type: "feat",
          name: "Haste and Manyshot flags",
          system: { changeFlags: ["haste", "manyshot"] },
        }]);
        const [conditional] = await pf1.models.components.Conditional.create({
          name: "Optional bonus",
          default: true,
          modifiers: [{ target: "attack", subTarget: "allAttack", formula: "250" }],
        }, { parent: bow.defaultAction });
        const [hasteConditional] = await pf1.models.components.Conditional.create({
          name: "Haste attack bonus",
          default: false,
          modifiers: [{ target: "attack", subTarget: "hasteAttack", formula: "7 + @attackCount" }],
        }, { parent: bow.defaultAction });
        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        let uncheckedBonus;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          try {
            await dialog.render({ force: true });
            expect(dialog.attacks[1].type).to.equal("manyshot");
            expect(dialog.attacks[2].type).to.equal("haste");
            expect(dialog.attacks[2].index).to.equal(1);
            expect(dialog.attacks[2].ammo?.id).to.equal(arrows.id);

            const checkbox = (id) => dialog.element.querySelector(`input[name="conditionals.${id}"]`);
            const bonuses = () => Array.from(
              dialog.element.querySelectorAll(".attack .bonus"),
              (el) => (el.querySelector(".full-attack-bonus") ?? el).textContent.trim(),
            );
            const toggle = async (id) => {
              const rendered = new Promise((resolve) => Hooks.once("renderActionDialog", resolve));
              checkbox(id).click();
              await rendered;
            };

            expect(checkbox(hasteConditional.id).checked).to.equal(false);
            const originalBonuses = bonuses();
            await toggle(hasteConditional.id);
            const updatedBonuses = bonuses();
            expect(Number(updatedBonuses[2]) - Number(originalBonuses[2])).to.equal(8);
            expect(updatedBonuses.toSpliced(2, 1)).to.deep.equal(originalBonuses.toSpliced(2, 1));
            await toggle(hasteConditional.id);
            expect(bonuses()).to.deep.equal(originalBonuses);

            expect(checkbox(conditional.id).checked).to.equal(true);
            await toggle(conditional.id);
            uncheckedBonus = Number(bonuses()[0]);
            expect(uncheckedBonus).to.equal(Number(originalBonuses[0]) - 250);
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
          expect(use.shared.attacks[0].chatAttack.attack.bonus).to.equal(uncheckedBonus);
        }
        finally {
          Dialog.wait = originalWait;
        }
      });

      it("previews the standard attack bonus while hovering Single Attack", async () => {
        await bow.defaultAction.update({ bab: "", attackBonus: "4 * @fullAttack" });
        await pf1.models.components.Conditional.create({
          name: "Full attack bonus",
          default: true,
          modifiers: [{ target: "attack", subTarget: "allAttack", formula: "7 + 3 * @fullAttack" }],
        }, { parent: bow.defaultAction });

        const Dialog = pf1.applications.ActionDialog;
        const originalWait = Dialog.wait;
        let standardBonus;
        Dialog.wait = async (actionUse) => {
          const dialog = new Dialog({ actionUse });
          try {
            await dialog.render({ force: true });
            const button = dialog.element.querySelector('[data-action="singleAttack"]');
            const [first, rapidShot] = dialog.element.querySelectorAll(".attack");
            expect(rapidShot.dataset.type).to.equal("rapidShot");
            const displayedBonus = () => {
              const visible = Array.from(first.querySelector(".bonus").children)
                .filter((element) => getComputedStyle(element).display !== "none");
              expect(visible).to.have.lengthOf(1);
              return Number(visible[0].textContent.trim());
            };
            const fullBonus = displayedBonus();

            button.dispatchEvent(new PointerEvent("pointerenter"));
            standardBonus = displayedBonus();
            expect(standardBonus, "mode-dependent modifiers in the preview").to.equal(fullBonus - 5);
            expect(rapidShot.classList.contains("disabled")).to.equal(true);
            expect(actionUse.shared.config.fullAttack).to.equal(true);
            expect(actionUse.shared.config.rapidShot).to.equal(true);

            button.dispatchEvent(new PointerEvent("pointerleave"));
            expect(displayedBonus()).to.equal(fullBonus);
            expect(rapidShot.classList.contains("disabled")).to.equal(false);

            button.click();
            return await dialog.promise;
          }
          finally {
            await dialog.close();
          }
        };

        try {
          const use = await bow.defaultAction.use({ rapidShot: true, skipDialog: false, chatMessage: false });
          expect(use.shared.attacks).to.have.lengthOf(1);
          const roll = use.shared.attacks[0].chatAttack.attack;
          expect(roll.bonus, `modifier in ${roll.formula}`).to.equal(standardBonus);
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
          expect(use.shared.config.rapidShot, "Rapid Shot enabled only for Full Attack").to.equal(fullAttack);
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

      it("does not spend charges when no requested attack exists", async () => {
        await bow.defaultAction.update({ ammo: { cost: 0 }, uses: { cost: "1", perAttack: false } });
        await bow.update({ "system.uses.value": 5 });

        const use = await bow.defaultAction.use({ attacks: [99], skipDialog: true, chatMessage: false });

        expect(use).to.equal(undefined);
        expect(bow.charges).to.equal(5);
      });
    },
    { displayName: "PF1: Action Use – Charges" },
  );
};
