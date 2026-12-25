/**
 * Shard H (Port 30108): Simultaneous Dual-Client (GM + Player) Socket Channel & Authorization Security.
 *
 * Proves on live Foundry v14:
 * - Active socket channel is `system.pf1-next` (dynamic `game.system.id`).
 * - Unauthorized player `currencyTransfer` and `giveItem` requests (including spoofed payload `userId` and unowned LIMITED recipients) are rejected.
 * - Malformed negative and over-balance `currencyTransfer` requests are rejected.
 * - Authorized owner `currencyTransfer` and `giveItem` requests to an OWNER party stash succeed on the GM client.
 */
import { runShard, runShardIfMain } from "./_shared.mjs";

export async function runShardH(port = 30108) {
  return runShard({
    name: "shard-h-socket-security",
    worldId: "pf1e-next-harness-s8",
    port,
    joinPlayer: true,
    fn: async ({ gm, player }) => {
      await gm.resetArena();

      const setup = await gm.eval(async () => {
        const gmUser = game.users.find((u) => u.isGM);
        const playerUser = game.users.find((u) => !u.isGM);
        if (!gmUser || !playerUser) throw new Error("Expected both GM and Player users in harness world");

        const playerPc = await Actor.create({
          name: "SocketAuth PlayerPC",
          type: "character",
          ownership: { default: 0, [playerUser.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
          system: {
            currency: { pp: 0, gp: 100, sp: 0, cp: 0 },
          },
          items: [
            {
              name: "Traveler Dagger",
              type: "weapon",
              system: { quantity: 1, subType: "simple", weaponSubtype: "light" },
            },
          ],
        });

        const victimPc = await Actor.create({
          name: "SocketAuth GMVictim",
          type: "character",
          ownership: { default: 0 },
          system: {
            currency: { pp: 0, gp: 250, sp: 0, cp: 0 },
          },
          items: [
            {
              name: "Secret Relic Blade",
              type: "weapon",
              system: { quantity: 1, subType: "martial", weaponSubtype: "1h" },
            },
          ],
        });

        const limitedNpc = await Actor.create({
          name: "SocketAuth LimitedNpc",
          type: "character",
          ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
          system: {
            currency: { pp: 0, gp: 0, sp: 0, cp: 0 },
          },
        });

        const partyStash = await Actor.create({
          name: "SocketAuth PartyStash",
          type: "character",
          ownership: { default: 0, [playerUser.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
          system: {
            currency: { pp: 0, gp: 0, sp: 0, cp: 0 },
          },
        });

        return {
          systemId: game.system.id,
          gmUserId: gmUser.id,
          playerUserId: playerUser.id,
          playerPcId: playerPc.id,
          playerPcUuid: playerPc.uuid,
          victimPcId: victimPc.id,
          victimPcUuid: victimPc.uuid,
          limitedNpcId: limitedNpc.id,
          limitedNpcUuid: limitedNpc.uuid,
          partyStashId: partyStash.id,
          partyStashUuid: partyStash.uuid,
          daggerUuid: playerPc.items.find((i) => i.name === "Traveler Dagger").uuid,
          relicUuid: victimPc.items.find((i) => i.name === "Secret Relic Blade").uuid,
        };
      });

      await new Promise((r) => setTimeout(r, 300));

      // 1. Player sends malicious / malformed socket payloads on `system.${game.system.id}`
      const attackPhase = await player.eval(async (ctx) => {
        const failures = [];
        let passed = 0;
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };
        const channel = `system.${game.system.id}`;
        ok("socket.channel_is_pf1_next", channel === "system.pf1-next");

        // Spoofed GM userId trying to drain GMVictim's gold
        game.socket.emit(channel, {
          eventType: "currencyTransfer",
          userId: ctx.gmUserId,
          data: {
            userId: ctx.gmUserId,
            sourceActor: ctx.victimPcUuid,
            destActor: ctx.playerPcUuid,
            sourceContainer: "",
            destContainer: "",
            sourceAlt: false,
            destAlt: false,
            amount: { gp: 100 },
          },
        });

        // Spoofed GM userId trying to steal Secret Relic Blade
        game.socket.emit(channel, {
          eventType: "giveItem",
          userId: ctx.gmUserId,
          uuid: ctx.relicUuid,
          target: ctx.playerPcUuid,
        });

        // Negative currency transfer attempt from owned PC to party stash
        game.socket.emit(channel, {
          eventType: "currencyTransfer",
          data: {
            sourceActor: ctx.playerPcUuid,
            destActor: ctx.partyStashUuid,
            sourceContainer: "",
            destContainer: "",
            sourceAlt: false,
            destAlt: false,
            amount: { gp: -50 },
          },
        });

        // Over-balance currency transfer attempt
        game.socket.emit(channel, {
          eventType: "currencyTransfer",
          data: {
            sourceActor: ctx.playerPcUuid,
            destActor: ctx.partyStashUuid,
            sourceContainer: "",
            destContainer: "",
            sourceAlt: false,
            destAlt: false,
            amount: { gp: 9999 },
          },
        });

        // Wave 16A (#56.W16.8): Unowned LIMITED recipient griefing attempts MUST be rejected
        game.socket.emit(channel, {
          eventType: "currencyTransfer",
          data: {
            sourceActor: ctx.playerPcUuid,
            destActor: ctx.limitedNpcUuid,
            sourceContainer: "",
            destContainer: "",
            sourceAlt: false,
            destAlt: false,
            amount: { gp: 10 },
          },
        });
        game.socket.emit(channel, {
          eventType: "giveItem",
          uuid: ctx.daggerUuid,
          target: ctx.limitedNpcUuid,
        });

        return { passed, failures };
      }, setup);

      await new Promise((r) => setTimeout(r, 600));

      const verifyRejected = await gm.eval(async (ctx) => {
        const failures = [];
        let passed = 0;
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };

        const playerPc = game.actors.get(ctx.playerPcId);
        const victimPc = game.actors.get(ctx.victimPcId);
        const limitedNpc = game.actors.get(ctx.limitedNpcId);
        const partyStash = game.actors.get(ctx.partyStashId);

        eq("security.victim_gold_unchanged", victimPc.system.currency.gp, 250);
        eq("security.player_gold_unchanged", playerPc.system.currency.gp, 100);
        eq("security.limited_npc_gold_unchanged", limitedNpc.system.currency.gp, 0);
        ok("security.limited_npc_rejected_unsolicited_item", !limitedNpc.items.some((i) => i.name === "Traveler Dagger"));
        eq("security.stash_gold_unchanged", partyStash.system.currency.gp, 0);
        ok("security.victim_relic_preserved", victimPc.items.some((i) => i.name === "Secret Relic Blade"));
        ok("security.player_did_not_receive_relic", !playerPc.items.some((i) => i.name === "Secret Relic Blade"));

        return { passed, failures };
      }, setup);

      // 2. Player sends AUTHORIZED currencyTransfer (25 gp) and giveItem (Traveler Dagger) to OWNER party stash
      await player.eval(async (ctx) => {
        const channel = `system.${game.system.id}`;
        game.socket.emit(channel, {
          eventType: "currencyTransfer",
          data: {
            sourceActor: ctx.playerPcUuid,
            destActor: ctx.partyStashUuid,
            sourceContainer: "",
            destContainer: "",
            sourceAlt: false,
            destAlt: false,
            amount: { gp: 25 },
          },
        });
        game.socket.emit(channel, {
          eventType: "giveItem",
          uuid: ctx.daggerUuid,
          target: ctx.partyStashUuid,
        });
      }, setup);

      await new Promise((r) => setTimeout(r, 700));

      const verifyAuthorized = await gm.eval(async (ctx) => {
        const failures = [];
        let passed = 0;
        const eq = (label, actual, expected) => {
          if (actual === expected) passed += 1;
          else failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        };
        const ok = (label, cond) => {
          if (cond) passed += 1;
          else failures.push(`${label}: assertion failed`);
        };

        const playerPc = game.actors.get(ctx.playerPcId);
        const victimPc = game.actors.get(ctx.victimPcId);
        const partyStash = game.actors.get(ctx.partyStashId);

        eq("authorized.player_gold_debited", playerPc.system.currency.gp, 75);
        eq("authorized.stash_gold_credited", partyStash.system.currency.gp, 25);
        ok("authorized.dagger_removed_from_player", !playerPc.items.some((i) => i.name === "Traveler Dagger"));
        ok("authorized.dagger_received_by_stash", partyStash.items.some((i) => i.name === "Traveler Dagger"));

        await playerPc.delete();
        await victimPc.delete();
        await game.actors.get(ctx.limitedNpcId)?.delete();
        await partyStash.delete();

        return { passed, failures };
      }, setup);

      const allFailures = [
        ...attackPhase.failures,
        ...verifyRejected.failures,
        ...verifyAuthorized.failures,
      ];
      const totalPassed = attackPhase.passed + verifyRejected.passed + verifyAuthorized.passed;

      return {
        ok: allFailures.length === 0,
        passedChecks: totalPassed,
        failedChecks: allFailures.length,
        failures: allFailures,
        details: {
          attackChecks: attackPhase.passed,
          rejectedChecks: verifyRejected.passed,
          authorizedChecks: verifyAuthorized.passed,
        },
      };
    },
  });
}

runShardIfMain(import.meta.url, runShardH, 30108);
