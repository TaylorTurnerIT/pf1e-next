/**
 * Time Management
 *
 * Global world-time & canvas-ready expiration of Active Effects, timed buffs, and spell Regions.
 * Fixes RE-020: scans BOTH world `game.actors` (including off-scene party members, mounts,
 * and familiars) AND unlinked `canvas.scene.tokens` strictly on `game.user.isActiveGM`.
 */

import {
  expireAllActorEffects,
  expireSpellRegions,
} from "../combat-next/foundry-clock-bridge.mjs";

// On game time change
Hooks.on("updateWorldTime", (worldTime) => expireFromWorldAndScene(worldTime));

// On canvas render ensure visible tokens and off-scene actors have up-to-date AE state
Hooks.on("canvasReady", () => expireFromWorldAndScene(game.time?.worldTime));

/**
 * Expire Active Effects, timed buffs, and expired spell Regions globally across world and scene.
 */
function expireFromWorldAndScene(worldTime) {
  if (!game.user?.isActiveGM) return;

  void expireAllActorEffects({
    gameObj: game,
    canvasObj: canvas,
    event: "time",
    worldTime,
  });

  void expireSpellRegions({
    gameObj: game,
    canvasObj: canvas,
    event: "time",
    worldTime,
  });
}
