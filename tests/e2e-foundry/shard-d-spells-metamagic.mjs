/**
 * Shard D (Port 30104): Spellcasting, Opt-In Metamagic Drawer (Prepared Wizard 12,
 * Spontaneous Sorcerer 10, Spell Points, At-Will), Native PF1 DamageRoll
 * Empower/Maximize/Combined CRB p. 130, Heighten Save DC, Metamagic Rods,
 * Pearl & Runestone of Power Recall + Live Sync, and Inline Enrichers (@Check/@Damage/@Template/@Condition).
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardD(port = 30104) {
  return runShard({
    name: "shard-d-spells-metamagic",
    worldId: "pf1e-next-harness-s4",
    port,
    joinPlayer: false,
    fn: async ({ gm }) => {
      await gm.resetArena();

      const res = await gm.eval(async () => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const waitMs = (ms = 100) => new Promise((r) => setTimeout(r, ms));

        // ------------------------------------------------------------------
        // 1. Prepared Wizard 12: Live AltMetamagicAppPF DOM + Save Prepared Plan + Pearl Recall
        // ------------------------------------------------------------------
        const wiz = await Actor.create({
          name: "Ezren Metamagic",
          type: "character",
          system: {
            abilities: {
              str: { value: 10 },
              dex: { value: 14 },
              con: { value: 14 },
              int: { value: 22 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
          },
          items: [
            {
              name: "Wizard",
              type: "spellcasting",
              system: {
                identifier: "primary",
                type: "prepared",
                ability: "int",
                slots: { auto: false },
                levels: {
                  3: { base: 4, value: 4 },
                  5: { base: 3, value: 3 },
                  6: { base: 2, value: 2 },
                },
              },
            },
            { name: "Empower Spell", type: "feat", system: { subType: "feat" } },
            { name: "Maximize Spell", type: "feat", system: { subType: "feat" } },
            { name: "Heighten Spell", type: "feat", system: { subType: "feat" } },
            { name: "Magical Lineage (Fireball)", type: "feat", system: { subType: "trait" } },
            { name: "Wayang Spellhunter (Fireball)", type: "feat", system: { subType: "trait" } },
            {
              name: "Metamagic Rod, Quicken, Lesser",
              type: "equipment",
              system: { uses: { per: "day", value: 3, maxFormula: "3" } },
            },
            {
              name: "Pearl of Power (3rd)",
              type: "equipment",
              system: { uses: { per: "day", value: 1, maxFormula: "1" } },
            },
            {
              name: "Fireball",
              type: "spell",
              system: {
                level: 3,
                school: "evo",
                profile: "primary",
                preparation: { value: 1, max: 2 },
                actions: {
                  actFb00000000001: {
                    _id: "actFb00000000001",
                    name: "Cast",
                    actionType: "spellsave",
                    damage: { parts: [{ formula: "10d6", types: ["fire"] }] },
                    save: { type: "ref", description: "Reflex half" },
                  },
                },
              },
            },
          ],
        });

        const wizFireball = wiz.items.find((i) => i.name === "Fireball");
        const pearlItem = wiz.items.find((i) => i.name === "Pearl of Power (3rd)");
        const mmWiz = new pf1.applications.actor.AltMetamagicAppPF(wiz, wizFireball);
        await mmWiz.render({ force: true });
        await waitMs(120);
        ok("metamagic_wiz.rendered", Boolean(mmWiz.rendered && mmWiz.element));

        // Toggle Empower + Maximize via live DOM buttons (re-query after first re-render!)
        const empBtn = mmWiz.element.querySelector('[data-action="toggleMetamagic"][data-metamagic="empower spell"], [data-action="toggleMetamagic"][data-metamagic="empower"]');
        ok("metamagic_wiz.emp_max_btns", Boolean(
          empBtn && mmWiz.element.querySelector('[data-action="toggleMetamagic"][data-metamagic="maximize spell"], [data-action="toggleMetamagic"][data-metamagic="maximize"]'),
        ));
        if (empBtn) {
          empBtn.click();
          await waitMs(120);
        }
        const maxBtn = mmWiz.element.querySelector('[data-action="toggleMetamagic"][data-metamagic="maximize spell"], [data-action="toggleMetamagic"][data-metamagic="maximize"]');
        if (maxBtn) {
          maxBtn.click();
          await waitMs(120);
        }

        const wizCtx = await mmWiz._prepareContext();
        // Fireball 3 + Empower 2 + Maximize 3 - Magical Lineage 1 - Wayang Spellhunter 1 = 6th level slot!
        eq("metamagic_wiz.effective_slot_6", wizCtx.effectiveSlotLevel, 6);
        eq("metamagic_wiz.dc_level_stays_3", wizCtx.effectiveDcSpellLevel, 3);
        ok("metamagic_wiz.can_confirm", wizCtx.canConfirm === true);

        // Save Prepared Plan -> stores overlay flag without cloning Fireball
        const savePlanBtn = mmWiz.element.querySelector('[data-action="confirmMetamagic"]');
        if (savePlanBtn) {
          savePlanBtn.click();
          await waitMs(220);
        }
        const savedOverlay = wizFireball.getFlag("pf1-next", "metamagicOverlay");
        ok("metamagic_wiz.overlay_saved", Boolean(savedOverlay && savedOverlay.appliedMetamagic?.length === 2));
        eq("metamagic_wiz.no_spell_cloning", wiz.items.filter((i) => i.type === "spell").length, 1);

        // Pearl of Power recall (prepared 1/2 -> 2/2, pearl uses 1 -> 0)
        const mmPearl = new pf1.applications.actor.AltMetamagicAppPF(wiz, wizFireball);
        await mmPearl.render({ force: true });
        await waitMs(100);
        const recallBtn = mmPearl.element.querySelector(`[data-action="recallSpell"][data-item-id="${pearlItem.id}"]`);
        ok("metamagic_wiz.pearl_recall_btn", Boolean(recallBtn && !recallBtn.disabled));
        if (recallBtn) {
          recallBtn.click();
          await waitMs(220);
        }
        eq("metamagic_wiz.pearl_restored_prep", wizFireball.system.preparation.value, 2);
        eq("metamagic_wiz.pearl_charge_spent", pearlItem.system.uses.value, 0);
        if (mmPearl.rendered) await mmPearl.close();

        // Native Foundry DamageRoll CRB p. 130 Empower / Maximize / Empower+Maximize math
        const rMax = await new pf1.dice.DamageRoll("10d6").evaluate({ maximize: true });
        const rEmp = await new pf1.dice.DamageRoll("floor((10d6) * 1.5)").evaluate();
        const rExtra = await new pf1.dice.DamageRoll("floor((10d6) * 0.5)").evaluate();
        eq("native_roll.maximize_10d6", rMax.total, 60);
        ok("native_roll.empower_10d6_range", rEmp.total >= 15 && rEmp.total <= 90);
        ok("native_roll.empower_max_extra_range", rExtra.total >= 5 && rExtra.total <= 30);

        // ------------------------------------------------------------------
        // 2. Spontaneous Sorcerer 10: Runestone of Power + Live Slot Sync + At-Will & Spell Points Labels
        // ------------------------------------------------------------------
        const sorc = await Actor.create({
          name: "Seoni Spontaneous",
          type: "character",
          system: {
            abilities: {
              str: { value: 10 },
              dex: { value: 14 },
              con: { value: 14 },
              int: { value: 12 },
              wis: { value: 10 },
              cha: { value: 20 },
            },
          },
          items: [
            { name: "Empower Spell", type: "feat", system: { subType: "feat" } },
            {
              name: "Sorcerer",
              type: "spellcasting",
              system: {
                identifier: "primary",
                type: "spontaneous",
                ability: "cha",
                slots: { auto: false, ability: { auto: false } },
                levels: {
                  3: { base: 3, value: 3 },
                  5: { base: 2, value: 2 },
                },
              },
            },
            {
              name: "Runestone of Power (3rd)",
              type: "equipment",
              system: { uses: { per: "day", value: 1, maxFormula: "1" } },
            },
            {
              name: "Fireball",
              type: "spell",
              system: { level: 3, profile: "primary" },
            },
            {
              name: "Detect Magic",
              type: "spell",
              system: { level: 0, profile: "primary", atWill: true },
            },
          ],
        });

        const sorcProfile = sorc.items.find((i) => i.type === "spellcasting");
        const sorcFb = sorc.items.find((i) => i.name === "Fireball");
        const sorcAtWill = sorc.items.find((i) => i.name === "Detect Magic");
        const runestone = sorc.items.find((i) => i.name === "Runestone of Power (3rd)");

        const mmSorc = new pf1.applications.actor.AltMetamagicAppPF(sorc, sorcFb);
        await mmSorc.render({ force: true });
        await waitMs(100);
        const ctxFull = await mmSorc._prepareContext();
        eq("sorc.runestone_blocked_when_full", ctxFull.recallItems[0]?.canRecall, false);

        // External cast expends 1 slot (3/3 -> 2/3) while drawer is open -> live sync enables Runestone!
        await sorcProfile.update({ "system.levels.3.value": 2 });
        const ctxExpended = await mmSorc._prepareContext();
        eq("sorc.runestone_enabled_after_external_cast", ctxExpended.recallItems[0]?.canRecall, true);
        await mmSorc.render({ force: false });
        await waitMs(80);
        const runeBtn = mmSorc.element.querySelector(`[data-action="recallSpell"][data-item-id="${runestone.id}"]`);
        if (runeBtn) {
          runeBtn.click();
          await waitMs(220);
        }
        eq("sorc.runestone_restored_slot", sorcProfile.system.levels[3].value, 3);
        eq("sorc.runestone_spent_charge", runestone.system.uses.value, 0);
        await mmSorc.close();

        // Honest At-Will label check
        const mmAtWill = new pf1.applications.actor.AltMetamagicAppPF(sorc, sorcAtWill);
        const atWillCtx = await mmAtWill._prepareContext();
        ok("sorc.at_will_honest_label", /at-will/i.test(atWillCtx.confirmButtonLabel));

        // ------------------------------------------------------------------
        // 3. Inline Enrichers (@Check, @Damage, @Template, @Effect) live Foundry enrichment
        // ------------------------------------------------------------------
        const TextEditorApi = foundry.applications?.ux?.TextEditor?.implementation ?? foundry.applications?.ux?.TextEditor ?? TextEditor;
        const enriched = await TextEditorApi.enrichHTML(
          "@Check[type:reflex|dc:18]{Dodge Fireball} @Damage[10d6[fire]] @Template[type:circle|distance:20] @Effect[Compendium.pf1-next.buffs.Item.haste]{Haste}",
          { async: true },
        );
        ok("enricher.check_rendered", enriched.includes("pf1-next-check") && enriched.includes("Dodge Fireball"));
        ok("enricher.damage_rendered", enriched.includes("pf1-next-damage") && enriched.includes("10d6"));
        ok("enricher.template_rendered", enriched.includes("pf1-next-template"));
        ok("enricher.effect_rendered", enriched.includes("pf1-next-effect") && enriched.includes("Haste"));

        await wiz.delete();
        await sorc.delete();

        return { passed, failures };
      });

      return {
        ok: res.failures.length === 0,
        passedChecks: res.passed,
        failedChecks: res.failures.length,
        failures: res.failures,
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardD, 30104);
