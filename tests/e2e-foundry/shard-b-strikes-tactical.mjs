/**
 * Shard B (Port 30102): Strikes, Per-Shot Mixed-Quiver Ammunition, Crossbow Reload,
 * Magus Arcane Pool Weapon Picker, 3D Spatial Auto-Targeting, 10-ft Diagonal Reach,
 * Dead Zone + Short Haft, Auto-Flanking + Tri-State Override, and Charge (-2 AC) Buff.
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardB(port = 30102) {
  return runShard({
    name: "shard-b-strikes-tactical",
    worldId: "pf1e-next-harness-s2",
    port,
    joinPlayer: false,
    fn: async ({ gm }) => {
      await gm.resetArena();

      const res = await gm.eval(async () => {
        const failures = [];
        let passed = 0;
        const assertTrue = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const assertEq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const waitMs = (ms = 90) => new Promise((r) => setTimeout(r, ms));
        const gridPx = canvas.scene.grid.size || 100;

        // Clear any existing user targets (Foundry v14)
        for (const t of Array.from(game.user.targets ?? [])) {
          t.setTarget(false, { releaseOthers: false });
        }

        // ------------------------------------------------------------------
        // 1. Create Attacker PC (Fighter 6 + Longsword + Glaive + Longbow + Mixed Quiver + Crossbow)
        // ------------------------------------------------------------------
        const classesPack = game.packs.get("pf1-next.classes");
        const classIdx = await classesPack.getIndex({ fields: ["name", "system.tag"] });
        const fighterEntry = classIdx.find((e) => e.name.toLowerCase() === "fighter");
        const fighterDoc = (await classesPack.getDocument(fighterEntry._id)).toObject();
        delete fighterDoc._id;
        fighterDoc.system.level = 6;

        const hero = await Actor.create({
          name: "Valeros Tactical",
          type: "character",
          system: {
            abilities: {
              str: { value: 18 },
              dex: { value: 16 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
          },
          items: [
            fighterDoc,
            {
              name: "Longsword",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                subType: "martial",
                weaponSubtype: "1h",
                held: "1h",
                actions: {
                  actSword00000001: {
                    _id: "actSword00000001",
                    name: "Melee",
                    actionType: "mwak",
                    damage: { parts: [{ formula: "1d8", types: ["slashing"] }] },
                    ability: { attack: "str", damage: "str", critRange: 19, critMult: 2 },
                  },
                },
              },
            },
            {
              name: "Glaive",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                subType: "martial",
                weaponSubtype: "2h",
                held: "2h",
                properties: ["rch"],
                actions: {
                  actGlaive0000001: {
                    _id: "actGlaive0000001",
                    name: "Reach Melee",
                    actionType: "mwak",
                    range: { value: "10", units: "reach" },
                    damage: { parts: [{ formula: "1d10", types: ["slashing"] }] },
                    ability: { attack: "str", damage: "str", critRange: 20, critMult: 3 },
                  },
                },
              },
            },
            {
              name: "Composite Longbow",
              type: "weapon",
              system: {
                equipped: true,
                proficient: true,
                subType: "martial",
                weaponSubtype: "ranged",
                held: "2h",
                ammo: { type: "arrow" },
                actions: {
                  actBow0000000001: {
                    _id: "actBow0000000001",
                    name: "Shoot",
                    actionType: "rwak",
                    ammo: { type: "arrow", cost: 1 },
                    range: { value: "110", units: "ft" },
                    damage: { parts: [{ formula: "1d8", types: ["piercing"] }] },
                    ability: { attack: "dex", damage: "str", critRange: 20, critMult: 3 },
                  },
                },
              },
            },
            {
              name: "+1 Arrows",
              type: "ammo",
              system: {
                subType: "arrow",
                quantity: 1,
                enh: 1,
              },
            },
            {
              name: "Arrows",
              type: "ammo",
              system: {
                subType: "arrow",
                quantity: 5,
              },
            },
            {
              name: "Light Crossbow",
              type: "weapon",
              flags: { "pf1-next": { loadedAmmo: 0 } },
              system: {
                equipped: true,
                proficient: true,
                subType: "simple",
                weaponSubtype: "ranged",
                held: "2h",
                ammo: { type: "bolt", capacity: 1 },
                actions: {
                  actXbow000000001: {
                    _id: "actXbow000000001",
                    name: "Shoot",
                    actionType: "rwak",
                    ammo: { type: "bolt", cost: 1 },
                    range: { value: "80", units: "ft" },
                    damage: { parts: [{ formula: "1d8", types: ["piercing"] }] },
                    ability: { attack: "dex", critRange: 19, critMult: 2 },
                  },
                },
              },
            },
            {
              name: "Crossbow Bolts",
              type: "ammo",
              system: {
                subType: "bolt",
                quantity: 10,
              },
            },
          ],
        });

        const nearFoe = await Actor.create({
          name: "Goblin Scout",
          type: "npc",
          system: { attributes: { hp: { value: 30, max: 30 } } },
        });
        const farFoe = await Actor.create({
          name: "Orc Raider",
          type: "npc",
          system: { attributes: { hp: { value: 30, max: 30 } } },
        });
        const allyActor = await Actor.create({
          name: "Seelah Ally",
          type: "character",
          system: { attributes: { hp: { value: 40, max: 40 } } },
          items: [{
            name: "Longsword",
            type: "weapon",
            system: { equipped: true, proficient: true, weaponSubtype: "1h", held: "1h" },
          }],
        });

        // Place tokens on Harness Arena:
        // Hero at (5, 5), Goblin at (6, 5) [5 ft east], Orc at (10, 5) [25 ft east], Ally at (7, 5) [opposite side -> flanking!]
        const [heroTok, nearTok, farTok, allyTok] = await canvas.scene.createEmbeddedDocuments("Token", [
          { name: "Valeros", actorId: hero.id, x: 5 * gridPx, y: 5 * gridPx, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY },
          { name: "Goblin Scout", actorId: nearFoe.id, x: 6 * gridPx, y: 5 * gridPx, disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE },
          { name: "Orc Raider", actorId: farFoe.id, x: 10 * gridPx, y: 5 * gridPx, disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE },
          { name: "Seelah Ally", actorId: allyActor.id, x: 7 * gridPx, y: 5 * gridPx, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY },
        ]);
        await waitMs(150);

        const swordItem = hero.items.find((i) => i.name === "Longsword");
        const glaiveItem = hero.items.find((i) => i.name === "Glaive");
        const bowItem = hero.items.find((i) => i.name === "Composite Longbow");
        const xbowItem = hero.items.find((i) => i.name === "Light Crossbow");

        // ------------------------------------------------------------------
        // 2. Closest-enemy auto-targeting + Auto-Flanking + Tri-State Override
        // ------------------------------------------------------------------
        const dlg1 = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: swordItem.id, mode: "full" });
        await dlg1.render({ force: true });
        await waitMs(120);
        const ctx1 = await dlg1._prepareContext();
        assertTrue("auto_target.picked_closest_hostile", ctx1.tactical.autoTargeted === true && ctx1.tactical.targetName === "Goblin Scout");
        assertTrue("auto_target.in_range", ctx1.tactical.inRange === true);
        assertTrue("auto_flanking.detected", ctx1.tactical.autoFlanking === true && ctx1.preview.flankingActive === true);
        assertTrue("auto_target.confirm_enabled", ctx1.canRoll === true);

        // Tri-state flanking override: click toggleFlankingOverride -> flips auto ON to forced OFF
        const flankToggleBtn = dlg1.element.querySelector('[data-action="toggleFlankingOverride"]');
        assertTrue("flanking.toggle_btn_exists", Boolean(flankToggleBtn));
        if (flankToggleBtn) {
          flankToggleBtn.click();
          await waitMs(80);
          const ctx1Off = await dlg1._prepareContext();
          assertEq("flanking.forced_off", ctx1Off.preview.flankingActive, false);
        }
        await dlg1.close();

        // ------------------------------------------------------------------
        // 3. 10-ft diagonal reach (CRB p. 193) + 5-ft dead zone + Short Haft + 3D elevation
        // ------------------------------------------------------------------
        // Move Goblin to (7, 7) -> dx=2, dy=2 diagonal (15 ft grid measure, legal 10-ft reach per CRB p. 193!)
        await nearTok.update({ x: 7 * gridPx, y: 7 * gridPx, elevation: 0 }, { animate: false });
        await allyTok.update({ x: 2 * gridPx, y: 2 * gridPx }, { animate: false });
        for (let i = 0; i < 30; i += 1) {
          const p = canvas.tokens?.placeables?.find((t) => t.id === nearTok.id);
          if (p && Math.round(p.x) === 7 * gridPx && Math.round(p.y) === 7 * gridPx) break;
          await waitMs(40);
        }
        await waitMs(120);

        const dlgDiag = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: glaiveItem.id, mode: "single" });
        await dlgDiag.render({ force: true });
        await waitMs(80);
        const ctxDiag = await dlgDiag._prepareContext();
        assertTrue("reach.10ft_diagonal_in_range", ctxDiag.tactical.inRange === true && ctxDiag.canRoll === true);
        await dlgDiag.close();

        // Move Goblin to adjacent (6, 5) -> Glaive reach dead zone blocks attack!
        await nearTok.update({ x: 6 * gridPx, y: 5 * gridPx, elevation: 0 }, { animate: false });
        await waitMs(120);
        const dlgDead = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: glaiveItem.id, mode: "single" });
        await dlgDead.render({ force: true });
        await waitMs(80);
        const ctxDead = await dlgDead._prepareContext();
        assertTrue("reach.dead_zone_blocks_without_short_haft", ctxDead.canRoll === false);
        await dlgDead.close();

        // Grant Short Haft feat -> adjacent 5 ft now legal with Glaive!
        await hero.createEmbeddedDocuments("Item", [{ name: "Short Haft", type: "feat", system: { subType: "feat" } }]);
        await waitMs(80);
        const dlgShortHaft = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: glaiveItem.id, mode: "single" });
        await dlgShortHaft.render({ force: true });
        await waitMs(80);
        const ctxShortHaft = await dlgShortHaft._prepareContext();
        assertTrue("reach.short_haft_unlocks_adjacent", ctxShortHaft.tactical.inRange === true && ctxShortHaft.canRoll === true);
        await dlgShortHaft.close();

        // 3D elevation check: elevate Goblin to 25 ft -> 5-ft Longsword is blocked!
        await nearTok.update({ elevation: 25 }, { animate: false });
        for (let i = 0; i < 30; i += 1) {
          const placeable = canvas.tokens?.placeables?.find((t) => t.id === nearTok.id);
          const docElev = Number(placeable?.document?.elevation ?? nearTok.object?.document?.elevation ?? nearTok.elevation);
          if (placeable && docElev === 25) break;
          await waitMs(40);
        }
        await waitMs(80);
        const dlgElev = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: swordItem.id, mode: "single" });
        await dlgElev.render({ force: true });
        let ctxElev = null;
        let overrideBtn = null;
        let didRerenderElev = false;
        for (let i = 0; i < 25; i += 1) {
          ctxElev = await dlgElev._prepareContext();
          overrideBtn = dlgElev.element?.querySelector('[data-action="toggleSituational"][data-field="manualRangeOverride"]') ?? null;
          if (ctxElev.tactical?.noMeleeEnemyInReach === true && Boolean(overrideBtn)) break;
          if (!didRerenderElev && ctxElev.tactical?.noMeleeEnemyInReach === true && !overrideBtn) {
            await dlgElev.render({ force: true });
            didRerenderElev = true;
          }
          await waitMs(50);
        }
        assertTrue(
          "spatial.elevation_25ft_blocks_melee",
          ctxElev?.tactical?.noMeleeEnemyInReach === true && ctxElev?.canRoll === false,
        );
        assertTrue("spatial.manual_override_present", Boolean(overrideBtn));
        await dlgElev.close();

        // ------------------------------------------------------------------
        // 4. Neutral / Friendly / Incapacitated diagnostics
        // ------------------------------------------------------------------
        await nearTok.update({ elevation: 0, disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL }, { animate: false });
        await farTok.update({ x: 18 * gridPx, y: 18 * gridPx }, { animate: false });
        for (
          let i = 0;
          i < 30
          && (
            Number(nearTok.object?.document?.elevation ?? nearTok.elevation) !== 0
            || Number(nearTok.object?.document?.disposition ?? nearTok.disposition) !== CONST.TOKEN_DISPOSITIONS.NEUTRAL
          );
          i += 1
        ) {
          await waitMs(40);
        }
        await waitMs(80);
        const dlgNeut = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: swordItem.id, mode: "single" });
        await dlgNeut.render({ force: true });
        await waitMs(80);
        const ctxNeut = await dlgNeut._prepareContext();
        assertTrue("diag.neutral_adjacent_message", ctxNeut.canRoll === false && /neutral/i.test(ctxNeut.tactical.rangeMessage));
        await dlgNeut.close();

        // Restore hostile Goblin at 5 ft and test Charge (-2 AC) automatic 1-round buff!
        await nearTok.update({ elevation: 0, disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE }, { animate: false });
        for (
          let i = 0;
          i < 30
          && (
            Number(nearTok.object?.document?.elevation ?? nearTok.elevation) !== 0
            || Number(nearTok.object?.document?.disposition ?? nearTok.disposition) !== CONST.TOKEN_DISPOSITIONS.HOSTILE
          );
          i += 1
        ) {
          await waitMs(40);
        }
        await waitMs(80);
        const acBeforeCharge = hero.system.attributes.ac.normal.total;
        const dlgCharge = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: swordItem.id, mode: "single" });
        await dlgCharge.render({ force: true });
        await waitMs(80);
        const chargeToggle = dlgCharge.element.querySelector('[data-action="toggleSituational"][data-field="charge"]');
        assertTrue("charge.toggle_exists", Boolean(chargeToggle));
        if (chargeToggle) {
          chargeToggle.click();
          await waitMs(60);
        }
        const confirmCharge = dlgCharge.element.querySelector('[data-action="confirmAttack"]');
        assertTrue("charge.confirm_enabled", Boolean(confirmCharge && !confirmCharge.disabled));
        if (confirmCharge) {
          confirmCharge.click();
          await waitMs(350);
        }
        const chargeBuff = hero.items.find((i) => i.type === "buff" && /charge/i.test(i.name));
        assertTrue("charge.buff_created_active", Boolean(chargeBuff && chargeBuff.system?.active === true));
        assertEq("charge.ac_dropped_by_2", hero.system.attributes.ac.normal.total, acBeforeCharge - 2);

        // ------------------------------------------------------------------
        // 5. Mixed-quiver per-shot Full Attack ammo debit (+1 Arrow then Mundane Arrow)
        // ------------------------------------------------------------------
        const dlgBow = new pf1.applications.actor.AltAttackDialogPF({ actor: hero, strikeId: bowItem.id, mode: "full" });
        await dlgBow.render({ force: true });
        await waitMs(100);
        const bowConfirm = dlgBow.element.querySelector('[data-action="confirmAttack"]');
        assertTrue("bow.confirm_enabled", Boolean(bowConfirm && !bowConfirm.disabled));
        if (bowConfirm) {
          bowConfirm.click();
          await waitMs(350);
        }
        const plus1Arrows = hero.items.find((i) => i.name === "+1 Arrows");
        const mundaneArrows = hero.items.find((i) => i.name === "Arrows");
        // Fighter 6 full attack = 2 attacks (+6/+1) -> consumes 1x +1 Arrow and 1x Mundane Arrow!
        assertEq("ammo.plus1_arrow_consumed", plus1Arrows?.system?.quantity, 0);
        assertEq("ammo.mundane_arrow_consumed", mundaneArrows?.system?.quantity, 4);

        // Tracked Crossbow chamber reload
        const sheet = hero.sheet;
        await sheet.render({ force: true });
        await waitMs(100);
        const attacksTab = sheet.element.querySelector('[data-tab="attacks"], [data-tab="combat"]');
        if (attacksTab) attacksTab.click();
        await waitMs(80);
        const reloadBtn = sheet.element.querySelector(`[data-action="reload-strike-ammo"][data-item-id="${xbowItem.id}"]`);
        assertTrue("xbow.reload_btn_exists", Boolean(reloadBtn));
        if (reloadBtn) {
          reloadBtn.click();
          await waitMs(200);
        }
        const boltsAfter = hero.items.find((i) => i.name === "Crossbow Bolts");
        assertEq("xbow.bolt_debited_on_reload", boltsAfter?.system?.quantity, 9);
        assertEq("xbow.loaded_chamber_flag", xbowItem.getFlag("pf1-next", "loadedAmmo"), 1);
        await sheet.close();

        // ------------------------------------------------------------------
        // 6. Magus Arcane Pool Weapon Picker suboptions
        // ------------------------------------------------------------------
        const magusEntry = classIdx.find((e) => e.name.toLowerCase() === "magus");
        const magusDoc = (await classesPack.getDocument(magusEntry._id)).toObject();
        delete magusDoc._id;
        magusDoc.system.level = 5;

        const magus = await Actor.create({
          name: "Seltyiel Magus",
          type: "character",
          items: [
            magusDoc,
            { name: "Arcane Pool", type: "feat", system: { subType: "classFeat", tag: "arcanePool" } },
            { name: "Scimitar", type: "weapon", system: { equipped: true, proficient: true, weaponSubtype: "1h", held: "1h" } },
            { name: "Dagger", type: "weapon", system: { equipped: true, proficient: true, weaponSubtype: "light", held: "1h" } },
          ],
        });
        const magusItems = magus.items.map((i) => ({ id: i.id, name: i.name, type: i.type, tag: i.system?.tag, system: i.system }));
        const dockVm = pf1eNext.ux.buildRollOptionsDockViewModel(magus.pf1eNext, magusItems, "paizo_1pp");
        const apToggle = dockVm.topBarToggles.find((t) => t.option === "self:mode:arcane-pool");
        assertTrue("magus.arcane_pool_toggle_exists", Boolean(apToggle));
        assertTrue("magus.arcane_pool_has_scimitar_and_dagger", Boolean(
          apToggle?.suboptions?.some((s) => s.label === "Scimitar")
          && apToggle?.suboptions?.some((s) => s.label === "Dagger"),
        ));

        await magus.delete();
        await hero.delete();
        await nearFoe.delete();
        await farFoe.delete();
        await allyActor.delete();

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

runShardIfMain(import.meta.url, runShardB, 30102);
