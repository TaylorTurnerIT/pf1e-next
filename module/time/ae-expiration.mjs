/**
 * Time Management
 *
 * Such as expiration of active effects when they expire.
 */

// On game time change
Hooks.on("updateWorldTime", () => expireFromTokens());

// On canvas render ensure visible tokens have correct AE state
Hooks.on("canvasReady", () => expireFromTokens());

/**
 * Expire Active Effects from Tokens
 *
 * Triggers duration end handling of active effects on currently viewed scene.
 *
 * Called with `updateWorldTime` and `canvasReady` events.
 */
function expireFromTokens() {
  if (!game.user.isActiveGM) return;

  for (const t of canvas.tokens.placeables) {
    if (!t.actor) continue;

    // Skip tokens in combat to avoid too early expiration
    // TODO: Expire effects if the duration has explicitly run out.
    if (t.combatant?.combat?.started) continue;

    try {
      t.actor.expireActiveEffects({ event: "time" });
    }
    catch (err) {
      console.error(`PF1 | Failed to expire active effects from token: ${t.name} [${t.document?.uuid}]\n`, err);
    }
  }
}
