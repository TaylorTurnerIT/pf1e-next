/**
 * Shard F (Port 30106): Simultaneous Dual-Client (GM + Player) Live Foundry VTT v14 Validation for:
 * - Multi-target Empowered Spell Cast (`executeSpellCast`) & GM-Privacy Spell Matrix Card
 * - Quiet in-place Player `Roll Reflex` via authorized `system.pf1-next` socket
 * - GM `Apply All` with Evasion (0 dmg), Fire Immunity (0 dmg), Fire Resistance, and hidden NPC privacy
 * - Live Conditions (`pinned` AC/Reflex separation, `shaken` -> `frightened` escalation, `fascinated` registry)
 * - RE-020 Off-Scene Actor Buff Expiration on `game.time.advance(600)` + Troll Fire Regeneration Suppression
 * - Live Spatial Canvas Auras (Paladin Aura of Courage 1-2-1-2 enter/exit symmetry, fear immunity, opt-in overlays default OFF)
 * - GM-only `AltDisbeliefTrackerAppPF` enforcement across GM vs Player browsers
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardF(port = 30106) {
  return runShard({
    name: "shard-f-spells-auras-live",
    worldId: "pf1e-next-harness-s6",
    port,
    joinPlayer: true,
    fn: async ({ gm, player }) => {
      await gm.resetArena();

      // 1. GM sets up actors, tokens, and casts a multi-target Empowered Fireball
      const setup = await gm.eval(async () => {
        await game.settings.set("pf1-next", "showNpcDcAndAc", "gm-only");
        const gridPx = canvas.scene.grid.size || 100;
        const playerUser = game.users.find((u) => !u.isGM);
        if (!playerUser) throw new Error("No player user found in harness world");

        const ezren = await Actor.create({
          name: "Ezren SpellCaster",
          type: "character",
          ownership: { default: 0, [playerUser.id]: 3 },
          system: {
            abilities: {
              str: { value: 10 },
              dex: { value: 14 },
              con: { value: 14 },
              int: { value: 20 },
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
                cl: { total: 10 },
                slots: { auto: false },
                levels: {
                  3: { base: 3, value: 3 },
                  5: { base: 2, value: 2 },
                },
              },
            },
            { name: "Empower Spell", type: "feat", system: { subType: "feat" } },
            {
              name: "Fireball",
              type: "spell",
              system: {
                level: 3,
                school: "evo",
                profile: "primary",
                sr: false,
                preparation: { value: 2, max: 2 },
                duration: { units: "inst", value: "" },
                actions: {
                  actFbLive0000001: {
                    _id: "actFbLive0000001",
                    name: "Cast",
                    actionType: "spellsave",
                    damage: { parts: [{ formula: "10d6", types: ["fire"] }] },
                    save: { type: "ref", description: "Reflex half" },
                    measureTemplate: { type: "circle", size: "20" },
                  },
                },
              },
            },
          ],
        });

        const valeros = await Actor.create({
          name: "Valeros AllyPC",
          type: "character",
          ownership: { default: 0, [playerUser.id]: 3 },
          system: {
            abilities: {
              str: { value: 18 },
              dex: { value: 16 },
              con: { value: 14 },
              int: { value: 10 },
              wis: { value: 12 },
              cha: { value: 10 },
            },
            attributes: {
              hp: { value: 60, max: 60 },
              savingThrows: {
                fort: { total: 8, base: 6 },
                ref: { total: 8, base: 5 },
                will: { total: 4, base: 3 },
              },
            },
            traits: {
              eres: { value: [{ amount: 5, types: ["fire"] }] },
            },
          },
          items: [
            {
              name: "Fighter",
              type: "class",
              system: {
                tag: "fighter",
                level: 8,
                hd: 10,
                hp: 60,
                savingThrows: {
                  fort: { value: "high" },
                  ref: { value: "low" },
                  will: { value: "low" },
                },
              },
            },
          ],
        });

        const rogue = await Actor.create({
          name: "Shadow Rogue NPC",
          type: "npc",
          system: {
            abilities: { str: { value: 12 }, dex: { value: 24 }, con: { value: 12 }, int: { value: 10 }, wis: { value: 12 }, cha: { value: 10 } },
            attributes: {
              hp: { value: 50, max: 50 },
              savingThrows: { fort: { base: 4 }, ref: { base: 10 }, will: { base: 4 } },
            },
          },
          items: [
            { name: "Evasion", type: "feat", system: { subType: "classFeat" } },
            { name: "Humanoid", type: "class", system: { subType: "racial", level: 6, hd: 8, hp: 50 } },
          ],
        });

        const fireElem = await Actor.create({
          name: "Fire Elemental NPC",
          type: "npc",
          system: {
            attributes: { hp: { value: 50, max: 50 } },
            traits: { di: { value: ["fire"] } },
          },
          items: [
            { name: "Elemental", type: "class", system: { subType: "racial", level: 6, hd: 10, hp: 50 } },
          ],
        });

        const goblin = await Actor.create({
          name: "Goblin Grunt NPC",
          type: "npc",
          system: {
            abilities: { str: { value: 10 }, dex: { value: 10 }, con: { value: 10 }, int: { value: 10 }, wis: { value: 10 }, cha: { value: 8 } },
            attributes: { hp: { value: 80, max: 80 } },
          },
          items: [
            { name: "Humanoid", type: "class", system: { subType: "racial", level: 10, hd: 8, hp: 80 } },
          ],
        });

        const secretAssassin = await Actor.create({
          name: "Secret Assassin NPC",
          type: "npc",
          system: {
            attributes: { hp: { value: 50, max: 50 } },
          },
          items: [
            { name: "Humanoid", type: "class", system: { subType: "racial", level: 6, hd: 8, hp: 50 } },
          ],
        });

        const paladin = await Actor.create({
          name: "Seelah Paladin",
          type: "character",
          ownership: { default: 0, [playerUser.id]: 3 },
          system: {
            abilities: { str: { value: 16 }, dex: { value: 12 }, con: { value: 14 }, int: { value: 10 }, wis: { value: 12 }, cha: { value: 18 } },
            attributes: { hp: { value: 60, max: 60 } },
          },
          items: [
            { name: "Aura of Courage", type: "feat", system: { subType: "classFeat" } },
            { name: "Paladin", type: "class", system: { tag: "paladin", level: 6, hd: 10, hp: 60 } },
          ],
        });

        const troll = await Actor.create({
          name: "Cave Troll",
          type: "npc",
          system: {
            abilities: { str: { value: 21 }, dex: { value: 14 }, con: { value: 23 }, int: { value: 6 }, wis: { value: 9 }, cha: { value: 6 } },
            attributes: { hp: { value: 60, max: 63 } },
            traits: { regen: "5 (acid or fire)" },
          },
          items: [
            { name: "Humanoid", type: "class", system: { subType: "racial", level: 6, hd: 10, hp: 63 } },
          ],
        });

        // Off-scene actor (NO token placed on canvas!) to verify RE-020 world-time expiration
        const offSceneFamiliar = await Actor.create({
          name: "OffScene Familiar",
          type: "character",
          items: [
            {
              name: "Bless",
              type: "buff",
              system: {
                active: false,
                duration: { value: "1", units: "minute" },
              },
            },
          ],
        });
        const offSceneBless = offSceneFamiliar.items.find((i) => i.name === "Bless");
        await offSceneBless.setActive(true);

        await canvas.scene.createEmbeddedDocuments("Token", [
          { name: ezren.name, actorId: ezren.id, actorLink: true, x: 1 * gridPx, y: 1 * gridPx, disposition: 1, displayName: 50 },
          { name: valeros.name, actorId: valeros.id, actorLink: true, x: 4 * gridPx, y: 4 * gridPx, disposition: 1, displayName: 50 },
          { name: rogue.name, actorId: rogue.id, actorLink: true, x: 5 * gridPx, y: 4 * gridPx, disposition: -1, displayName: 50 },
          { name: fireElem.name, actorId: fireElem.id, actorLink: true, x: 4 * gridPx, y: 5 * gridPx, disposition: -1, displayName: 50 },
          { name: goblin.name, actorId: goblin.id, actorLink: true, x: 5 * gridPx, y: 5 * gridPx, disposition: -1, displayName: 50 },
          { name: secretAssassin.name, actorId: secretAssassin.id, actorLink: true, x: 6 * gridPx, y: 5 * gridPx, disposition: -2, hidden: true, displayName: 0 },
          { name: paladin.name, actorId: paladin.id, actorLink: true, x: 2 * gridPx, y: 4 * gridPx, disposition: 1, displayName: 50 },
        ]);

        // Refresh actor HP to exact baseline
        await valeros.update({ "system.attributes.hp.value": 60 });
        await rogue.update({ "system.attributes.hp.value": 50 });
        await fireElem.update({ "system.attributes.hp.value": 50 });
        await goblin.update({ "system.attributes.hp.value": 80 });
        await troll.update({ "system.attributes.hp.value": 50 });

        await new Promise((r) => setTimeout(r, 150));

        const tokValeros = canvas.tokens.placeables.find((t) => t.actor?.id === valeros.id);
        const tokRogue = canvas.tokens.placeables.find((t) => t.actor?.id === rogue.id);
        const tokElem = canvas.tokens.placeables.find((t) => t.actor?.id === fireElem.id);
        const tokGoblin = canvas.tokens.placeables.find((t) => t.actor?.id === goblin.id);
        const tokSecret = canvas.tokens.placeables.find((t) => t.actor?.id === secretAssassin.id);

        const fb = ezren.items.find((i) => i.name === "Fireball");
        // Constant RNG 0.5 -> 10d6 = 40 -> Empowered x1.5 = 60 fire damage; d20 = 11!
        const castRes = await pf1.next.bridges.spell.executeSpellCast({
          actor: ezren,
          spell: fb,
          pf1NextMetamagic: {
            appliedMetamagic: ["Empower Spell"],
            appliedMetamagicKeys: ["empower spell"],
            effectiveSlotLevel: 5,
            effectiveDcSpellLevel: 3,
          },
          targets: [tokValeros, tokRogue, tokElem, tokGoblin, tokSecret],
          skipTemplate: true,
          saveResolutionMode: "auto-npc-prompt-pc",
          gmPrivacyMode: true,
          isGM: true,
          rng: () => 0.5,
        });

        await new Promise((r) => setTimeout(r, 250));

        return {
          messageId: castRes.chatMessage?.id ?? null,
          castBlockedReason: castRes.reason ?? null,
          messageCountBeforeSave: game.messages.size,
          valerosId: valeros.id,
          valerosTokenId: tokValeros?.id ?? null,
          rogueId: rogue.id,
          fireElemId: fireElem.id,
          goblinId: goblin.id,
          paladinId: paladin.id,
          trollId: troll.id,
          offSceneId: offSceneFamiliar.id,
        };
      });

      // 2. Player Browser checks GM Privacy redaction + clicks quiet in-place `Roll Reflex` + checks Disbelief Tracker lockout
      const playerCheck = await player.eval(async ({ messageId, valerosTokenId }) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`player.${label}: assertion failed`);
        };
        const waitMs = (ms = 120) => new Promise((r) => setTimeout(r, ms));
        await waitMs(250);

        const msg = game.messages.get(messageId);
        ok("spell_msg_present", Boolean(msg));
        const flagJson = JSON.stringify(msg?.flags?.["pf1-next"] ?? {});
        ok("no_hidden_secret_in_flags", !flagJson.includes("Secret Assassin"));
        ok("no_evasion_in_flags", !/evasion/i.test(flagJson));

        const cardEl = document.querySelector(`li.chat-message[data-message-id="${messageId}"]`);
        ok("spell_card_rendered", Boolean(cardEl));
        const cardText = cardEl?.textContent ?? "";
        ok("no_secret_assassin_in_dom", !cardText.includes("Secret Assassin"));
        ok("no_evasion_leak_in_dom", !/evasion/i.test(cardText));
        ok("no_apply_all_for_player", !cardEl?.querySelector('[data-action="pf1-next-apply-all-damage"]'));

        // Player clicks Roll Reflex on Valeros's row -> updates quietly in place (no new chat card!)
        const countBefore = game.messages.size;
        const saveBtn = cardEl?.querySelector(`[data-action="pf1-next-save"][data-target-id="${valerosTokenId}"]`);
        ok("player_has_roll_save_btn", Boolean(saveBtn));
        if (saveBtn) {
          saveBtn.click();
          await waitMs(500);
        }
        const countAfter = game.messages.size;
        ok("quiet_in_place_save_no_extra_msg", countAfter === countBefore);

        // Verify Disbelief Tracker refuses to open for non-GM player
        const dtState = pf1.next.combat.placeFigmentMarker(
          pf1.next.combat.createFigmentManagerState(1),
          {
            id: "ill-live-1",
            spellName: "Silent Image",
            spellLevel: 1,
            caster: { id: "wiz", name: "Ezren", casterLevel: 5, castingAbilityMod: 4, feats: [], classFeatures: [] },
            observers: [],
          },
        ).state;
        const dtApp = new pf1.applications.actor.AltDisbeliefTrackerAppPF("ill-live-1", dtState);
        await dtApp.render({ force: true });
        await waitMs(80);
        ok("disbelief_tracker_blocked_for_player", !dtApp.rendered);

        // Opt-in tactical overlays setting defaults strictly to false
        ok("tactical_overlays_default_off", game.settings.get("pf1-next", "tacticalOverlaysEnabled") === false);

        return { passed, failures };
      }, { messageId: setup.messageId, valerosTokenId: setup.valerosTokenId });

      // 3. GM Browser verifies hydrated spell card, Apply All, Conditions, Buff Clock, Troll Regen, and Spatial Canvas Auras!
      const gmCheck = await gm.eval(async (ids) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`gm.${label}: assertion failed`);
        };
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`gm.${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const waitMs = (ms = 120) => new Promise((r) => setTimeout(r, ms));
        await waitMs(250);

        // 3A. GM hydrated spell card shows Evasion & Secret Assassin, and Apply All applies exact mitigated HP!
        const cardEl = document.querySelector(`li.chat-message[data-message-id="${ids.messageId}"]`);
        ok("gm_spell_card_rendered", Boolean(cardEl));
        const gmText = cardEl?.textContent ?? "";
        ok("gm_sees_evasion", /evasion/i.test(gmText));
        ok("gm_sees_secret_assassin", gmText.includes("Secret Assassin"));

        const applyAllBtn = cardEl?.querySelector('[data-action="pf1-next-apply-all-damage"]');
        ok("gm_has_apply_all_btn", Boolean(applyAllBtn));
        if (applyAllBtn) {
          applyAllBtn.click();
          await waitMs(450);
        }

        const rogue = game.actors.get(ids.rogueId);
        const fireElem = game.actors.get(ids.fireElemId);
        const goblin = game.actors.get(ids.goblinId);
        const valeros = game.actors.get(ids.valerosId);

        // Rogue Evasion -> 0 damage (50 HP intact!)
        eq("rogue_evasion_zero_dmg", rogue.system.attributes.hp.value, 50);
        // Fire Elemental Immunity -> 0 damage (50 HP intact!)
        eq("fire_elem_immune_zero_dmg", fireElem.system.attributes.hp.value, 50);
        // Goblin Grunt failed save -> 60 empowered fire damage (80 -> 20 HP!)
        eq("goblin_empowered_full_dmg", goblin.system.attributes.hp.value, 20);
        // Valeros rolled Reflex save quietly on player client -> took either 25 (pass: 30 - 5 ER) or 55 (fail: 60 - 5 ER)
        const valHp = valeros.system.attributes.hp.value;
        ok("valeros_applied_after_player_save", valHp === 35 || valHp === 5);

        // 3B. Live Conditions: `fascinated` in registry, `pinned` denies Dex to AC without clamping Reflex, `shaken` escalates -> `frightened`
        ok("registry_has_fascinated", Boolean(pf1.registry.conditions.get("fascinated")));
        const refBeforePin = valeros.system.attributes.savingThrows.ref.total;
        await valeros.setConditions({ pinned: true });
        await waitMs(80);
        eq("pinned_preserves_reflex_save", valeros.system.attributes.savingThrows.ref.total, refBeforePin);
        ok(
          "pinned_denies_dex_in_next_pipeline",
          valeros.pf1eNext?.stage1?._inputSnapshot?.loseDexToAC === true
          && valeros.pf1eNext?.stage4?.derived?.ac?.normal <= valeros.pf1eNext?.stage4?.derived?.ac?.flatFooted,
        );
        await valeros.setConditions({ pinned: false });

        await goblin.setConditions({ shaken: true });
        await waitMs(80);
        ok("goblin_shaken_first", goblin.statuses.has("shaken"));
        await goblin.setConditions({ shaken: true });
        await waitMs(80);
        ok("goblin_escalated_to_frightened", goblin.statuses.has("frightened") && !goblin.statuses.has("shaken"));

        // 3C. RE-020 Off-scene actor buff expires on +10 min worldTime advance
        const offScene = game.actors.get(ids.offSceneId);
        const blessBefore = offScene.items.find((i) => i.name === "Bless");
        ok("offscene_bless_initially_active", blessBefore?.system?.active === true);
        await game.time.advance(600);
        await waitMs(250);
        const blessAfter = offScene.items.find((i) => i.name === "Bless");
        ok("offscene_bless_expired_re020", blessAfter?.system?.active === false);

        // 3D. Troll fire damage suppresses regeneration for 1 turn, then resumes +5 HP
        const troll = game.actors.get(ids.trollId);
        await troll.applyDamage(10, {
          damageInstances: [{ amount: 10, damageType: "fire" }],
          resolveDefenses: true,
        });
        eq("troll_took_fire_dmg", troll.system.attributes.hp.value, 40);
        ok("troll_regen_suppressed_flag", troll.flags?.["pf1-next"]?.regenSuppressed?.suppressedBy === "fire");
        await pf1.next.bridges.clock.processActorCombatTurnStart(troll, { combat: { round: 2 } });
        eq("troll_regen_blocked_turn_1", troll.system.attributes.hp.value, 40);
        await pf1.next.bridges.clock.processActorCombatTurnStart(troll, { combat: { round: 3 } });
        eq("troll_regen_resumed_turn_2", troll.system.attributes.hp.value, 45);

        // 3E. Spatial Canvas Auras: Paladin Aura of Courage enter/exit 1-2-1-2 symmetry & fear immunity (token-scoped L2.6)!
        const paladin = game.actors.get(ids.paladinId);
        const gridPx = canvas.scene.grid.size || 100;
        const palTokDoc = canvas.scene.tokens.find((t) => t.actorId === ids.paladinId);
        const valTokDoc = canvas.scene.tokens.find((t) => t.actorId === ids.valerosId);
        // Valeros is at (4,4), Paladin at (2,4) -> 10 ft orthogonal -> INSIDE Aura of Courage!
        await pf1.next.bridges.aura.syncCanvasAuras();
        await waitMs(120);
        const palProj = palTokDoc?.flags?.["pf1-next"]?.tokenSpatialProjection;
        const valProj = valTokDoc?.flags?.["pf1-next"]?.tokenSpatialProjection;
        ok("paladin_self_fear_immune", palProj?.grantedImmunities?.includes("fear"));
        ok("valeros_in_aura_10ft", valProj?.activeAuraIds?.some((id) => id.includes("paladin-courage")));
        // Paladin blocks fear via token-scoped Aura of Courage!
        await paladin.setConditions(
          { shaken: true },
          { pf1: { spatialTokenRef: { sceneId: canvas.scene.id, tokenId: palTokDoc.id } } },
        );
        ok("paladin_blocks_shaken_via_aura", !paladin.statuses.has("shaken"));

        // Move Valeros to (4, 6) -> 2 diagonals from (2,4) = 15 ft -> OUTSIDE 10 ft aura!
        await valTokDoc.update({ x: 4 * gridPx, y: 6 * gridPx }, { animate: false });
        await waitMs(150);
        await pf1.next.bridges.aura.syncCanvasAuras();
        await waitMs(150);
        const exitProj = valTokDoc?.flags?.["pf1-next"]?.tokenSpatialProjection;
        const exitAuraIds = exitProj?.activeAuraIds ?? [];
        const exitAuraRules = exitProj?.activeRules ?? [];
        eq(`valeros_aura_cleaned_on_exit (pos=${valTokDoc.x},${valTokDoc.y} grid=${gridPx} ids=${JSON.stringify(exitAuraIds)})`, exitAuraIds.length, 0);
        eq("valeros_aura_rules_cleaned_on_exit", exitAuraRules.length, 0);

        // 3F. GM can render AltDisbeliefTrackerAppPF cleanly
        const dtState = pf1.next.combat.placeFigmentMarker(
          pf1.next.combat.createFigmentManagerState(1),
          {
            id: "ill-live-gm",
            spellName: "Silent Image",
            spellLevel: 1,
            caster: { id: "wiz", name: "Ezren", casterLevel: 5, castingAbilityMod: 4, feats: [], classFeatures: [] },
            observers: [],
          },
        ).state;
        const gmDt = new pf1.applications.actor.AltDisbeliefTrackerAppPF("ill-live-gm", dtState);
        await gmDt.render({ force: true });
        await waitMs(100);
        ok("gm_disbelief_tracker_rendered", Boolean(gmDt.rendered && gmDt.element));
        await gmDt.close();

        return { passed, failures };
      }, setup);

      const failures = [...playerCheck.failures, ...gmCheck.failures];
      const passedChecks = playerCheck.passed + gmCheck.passed;
      return {
        ok: failures.length === 0,
        passedChecks,
        failedChecks: failures.length,
        failures,
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardF, 30106);
