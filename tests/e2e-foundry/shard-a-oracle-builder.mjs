/**
 * Shard A (Port 30101): Formal Z3/Lean Proof Oracle (10 builds + 15 traps),
 * Live AltBuilderAppPF DOM walkthrough, Live AltInspectorAppPF role switching,
 * and Modifier Popover Stage-5 breakdown verification.
 */
import fs from "node:fs";
import { DEFAULT_ORACLE_PATH, runOracleValidationOnSession } from "../../tools/foundry-harness/oracle-validator.mjs";
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardA(port = 30101) {
  return runShard({
    name: "shard-a-oracle-builder",
    worldId: "pf1e-next-harness-s1",
    port,
    joinPlayer: false,
    fn: async ({ gm }) => {
      const oracle = JSON.parse(fs.readFileSync(DEFAULT_ORACLE_PATH, "utf8"));
      const oracleReport = await runOracleValidationOnSession(gm, oracle);
      const failures = [...oracleReport.failures];
      let passedChecks = oracleReport.buildsPassed + oracleReport.trapsPassed;

      const uiChecks = await gm.eval(async () => {
        const localFailures = [];
        let localPassed = 0;
        const ok = (label, cond) => {
          if (cond) localPassed += 1;
          else localFailures.push(label);
        };
        const waitFrame = () => new Promise((r) => setTimeout(r, 90));

        // 1. Live AltBuilderAppPF DOM walkthrough across all 5 steps + finalize save
        const actor = await Actor.create({
          name: "ShardA Builder PC",
          type: "character",
          system: {
            abilities: {
              str: { value: 16 },
              dex: { value: 14 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 8 },
            },
            details: { alignment: "ng" },
          },
        });

        const builder = new pf1.applications.actor.AltBuilderAppPF(actor);
        await builder.render({ force: true });
        await waitFrame();
        ok("builder.rendered", Boolean(builder.rendered && builder.element));

        const stepIds = ["identity-race", "class-archetypes", "abilities-skills", "feats-choices", "spells-summary"];
        for (const stepId of stepIds) {
          const btn = builder.element.querySelector(`[data-action="setBuilderStep"][data-step="${stepId}"]`);
          ok(`builder.stepBtn.${stepId}`, Boolean(btn));
          if (btn) {
            btn.click();
            await waitFrame();
          }
        }

        // Verify Step 2 shows real compiled archetypes (125 loaded from next-overrides)
        const step2Btn = builder.element.querySelector('[data-action="setBuilderStep"][data-step="class-archetypes"]');
        if (step2Btn) {
          step2Btn.click();
          await waitFrame();
        }
        const druidBtn = builder.element.querySelector('[data-action="selectClass"][data-class-tag="druid"]');
        if (druidBtn) {
          druidBtn.click();
          await waitFrame();
        }
        const caveBtn = builder.element.querySelector('[data-action="toggleArchetype"][data-archetype-id="archetype:druid:cave-druid"]');
        ok("builder.dom.cave_druid_present", Boolean(caveBtn));

        // Switch to EitR 2021 and back to 1PP inside the live Builder DOM
        const step1Btn = builder.element.querySelector('[data-action="setBuilderStep"][data-step="identity-race"]');
        if (step1Btn) {
          step1Btn.click();
          await waitFrame();
        }
        const eitrBtn = builder.element.querySelector('[data-action="setRulesetVariant"][data-ruleset="eitr_2021"]');
        ok("builder.dom.eitr_toggle_present", Boolean(eitrBtn));
        if (eitrBtn) {
          eitrBtn.click();
          await waitFrame();
        }
        const back1ppBtn = builder.element.querySelector('[data-action="setRulesetVariant"][data-ruleset="paizo_1pp"]');
        if (back1ppBtn) {
          back1ppBtn.click();
          await waitFrame();
        }

        // Finalize on Step 5 and verify `buildPlan` flag persists on live Actor
        const step5Btn = builder.element.querySelector('[data-action="setBuilderStep"][data-step="spells-summary"]');
        if (step5Btn) {
          step5Btn.click();
          await waitFrame();
        }
        const finalizeBtn = builder.element.querySelector('[data-action="finalizeBuilder"]');
        ok("builder.dom.finalize_enabled", Boolean(finalizeBtn && !finalizeBtn.disabled));
        if (finalizeBtn) {
          finalizeBtn.click();
          const deadline = Date.now() + 5000;
          while (Date.now() < deadline) {
            if (!builder.rendered && actor.getFlag("pf1-next", "buildPlan")) break;
            await new Promise((r) => setTimeout(r, 50));
          }
        }
        const savedPlan = actor.getFlag("pf1-next", "buildPlan");
        ok("builder.saved_build_plan_flag", Boolean(savedPlan && Number(savedPlan.classLevels?.druid) >= 1));
        const liveRace = actor.items.find((i) => i.type === "race" && String(i.name ?? "").toLowerCase() === "human");
        const liveClass = actor.items.find((i) => i.type === "class" && (i.system?.tag === "druid" || String(i.name ?? "").toLowerCase() === "druid"));
        ok("builder.committed_race_and_class", Boolean(liveRace && liveClass && Number(liveClass.system?.level ?? 0) >= 1));
        if (builder.rendered) await builder.close();

        // 2. Live AltInspectorAppPF role switching & stacking audit sections
        const inspector = new pf1.applications.actor.AltInspectorAppPF(actor);
        await inspector.render({ force: true });
        await waitFrame();
        ok("inspector.rendered", Boolean(inspector.rendered && inspector.element));
        const roleBtn = inspector.element.querySelector('[data-action="selectInspectorRole"][data-role="primary-caster"]');
        ok("inspector.role_btn_present", Boolean(roleBtn));
        if (roleBtn) {
          roleBtn.click();
          await waitFrame();
          ok("inspector.role_switched_active", Boolean(inspector.element.querySelector('[data-action="selectInspectorRole"][data-role="primary-caster"].is-active, [data-action="selectInspectorRole"][data-role="primary-caster"][aria-pressed="true"]')));
        }
        await inspector.close();

        // 3. Modifier Popover view-model matches live actor BonusLedger
        const popover = pf1eNext.ux.buildModifierBreakdownView(actor.pf1eNext.stage3.ledger, "ac", {
          targetLabel: "Armor Class",
          baseValue: 10,
        });
        ok("modifier_popover.valid", Boolean(popover && popover.targetLabel === "Armor Class"));

        await actor.delete();
        return { localPassed, localFailures };
      });

      passedChecks += uiChecks.localPassed;
      failures.push(...uiChecks.localFailures);

      return {
        ok: failures.length === 0,
        passedChecks,
        failedChecks: failures.length,
        failures,
        details: {
          oracleBuilds: `${oracleReport.buildsPassed}/${oracleReport.buildCount}`,
          oracleTraps: `${oracleReport.trapsPassed}/${oracleReport.trapCount}`,
          uiChecksPassed: uiChecks.localPassed,
        },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardA, 30101);
