import * as PF1CONST from "./const.mjs";
import { getActorLockKey, withOrderedLocks } from "./ux-next/actor-lock.ts";

/**
 * Resolve the dynamic Foundry socket channel for this system.
 *
 * @returns {string}
 */
export function getSocketChannel() {
  return `system.${game.system?.id ?? PF1CONST.SYSTEM_ID}`;
}

/**
 * Check whether a resolved document is a world Actor (not a compendium document).
 *
 * @param {unknown} doc
 * @returns {boolean}
 */
function isWorldActor(doc) {
  if (!doc || typeof doc !== "object") return false;
  if (doc.pack || doc.inCompendium) return false;
  if (doc.documentName !== undefined && doc.documentName !== "Actor") return false;
  if (!doc.items || typeof doc.items.get !== "function") return false;
  if (doc.parent && (doc.parent.pack || doc.parent.inCompendium)) return false;
  return true;
}

/**
 * Check whether a resolved item belongs to the given world Actor.
 *
 * @param {unknown} item
 * @param {object} parentActor
 * @returns {boolean}
 */
function isWorldItemOfActor(item, parentActor) {
  if (!item || typeof item !== "object" || !parentActor) return false;
  if (item.pack || item.inCompendium) return false;
  if (item.documentName !== undefined && item.documentName !== "Item") return false;
  if (item.parent !== parentActor) return false;
  return parentActor.items?.get?.(item.id) === item;
}

/**
 * Check whether the server-authenticated sender can mutate the given source Actor.
 *
 * @param {object} sender - User resolved strictly from Foundry's authenticated senderId argument
 * @param {object} actor - Target Actor document
 * @returns {boolean}
 */
function canControlActor(sender, actor) {
  if (!sender || !actor) return false;
  if (sender.isGM) return true;
  if (typeof actor.testUserPermission !== "function") return false;
  return Boolean(actor.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));
}

/**
 * Check whether the server-authenticated sender may send gifts/currency to the destination Actor.
 * Requires GM status or OWNER permission on the recipient (never letting a LIMITED/OBSERVER
 * player dump items or coins onto unowned NPCs).
 *
 * @param {object} sender
 * @param {object} actor
 * @returns {boolean}
 */
function canTargetActor(sender, actor) {
  if (!sender || !actor) return false;
  if (sender.isGM) return true;
  if (typeof actor.testUserPermission !== "function") return false;
  return Boolean(actor.testUserPermission(sender, CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER));
}

/**
 * Check whether an actor type supports inventory / physical currency and items.
 * Matches `actor-sheet.mjs` gift-target filtering (`metadata?.inventory !== false`).
 *
 * @param {object} actor
 * @returns {boolean}
 */
function supportsInventory(actor) {
  return actor?.system?.constructor?.metadata?.inventory !== false;
}

/**
 * Build the set of valid currency denomination keys.
 *
 * @returns {Set<string>}
 */
function getAllowedCurrencyKeys() {
  const order = globalThis.pf1?.applications?.CurrencyTransfer?.order;
  if (Array.isArray(order) && order.length > 0) return new Set(order);
  const rates = Object.keys(globalThis.pf1?.config?.currency?.rate ?? {});
  const base = globalThis.pf1?.config?.currency?.base;
  if (base && !rates.includes(base)) rates.push(base);
  if (rates.length > 0) return new Set(rates);
  return new Set(["pp", "gp", "sp", "cp"]);
}

/**
 * Validate and sanitize a socket currency transfer payload against source and destination balances.
 *
 * @param {unknown} rawAmount
 * @param {object} sourceDoc
 * @param {boolean} sourceAlt
 * @param {object} destDoc
 * @param {boolean} destAlt
 * @returns {Record<string, number> | null}
 */
function sanitizeTransferAmount(rawAmount, sourceDoc, sourceAlt, destDoc, destAlt) {
  if (!rawAmount || typeof rawAmount !== "object" || Array.isArray(rawAmount)) return null;

  const sourceCurrency = sourceAlt ? sourceDoc.system?.altCurrency : sourceDoc.system?.currency;
  if (!sourceCurrency || typeof sourceCurrency !== "object") return null;
  const destCurrency = destAlt ? destDoc.system?.altCurrency : destDoc.system?.currency;
  if (!destCurrency || typeof destCurrency !== "object") return null;

  const allowedKeys = getAllowedCurrencyKeys();
  const sanitized = {};
  let hasPositive = false;

  for (const [key, value] of Object.entries(rawAmount)) {
    if (!allowedKeys.has(key)) return null;
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isSafeInteger(value) || value < 0) {
      return null;
    }

    const available = sourceCurrency[key] ?? 0;
    if (typeof available !== "number" || !Number.isFinite(available) || !Number.isSafeInteger(available) || available < 0) {
      return null;
    }
    if (value > available) return null;

    const existingDest = destCurrency[key] ?? 0;
    if (typeof existingDest !== "number" || !Number.isFinite(existingDest) || !Number.isSafeInteger(existingDest + value)) {
      return null;
    }

    sanitized[key] = value;
    if (value > 0) hasPositive = true;
  }

  return hasPositive ? sanitized : null;
}

Hooks.once("init", function initializeSocket() {
  game.socket.on(getSocketChannel(), runSocketFunction);
});

/**
 * Handle socket message using Foundry's server-authenticated senderId (never trusting payload userId).
 *
 * @param {object} msg - Message data
 * @param {string} senderId - Server-authenticated User ID from Foundry socket transport
 * @returns {Promise<boolean>} Whether the socket event was authorized and processed
 */
export async function runSocketFunction(msg, senderId) {
  if (!msg || typeof msg !== "object") return false;
  if (typeof senderId !== "string" || !senderId) return false;

  const sender = game.users?.get?.(senderId);
  if (!sender) return false;

  const isPrimaryGM = Boolean(game.users?.activeGM?.isSelf);

  try {
    switch (msg.eventType) {
      case "currencyTransfer": {
        if (!isPrimaryGM) return false;

        const data = msg.data;
        if (!data || typeof data !== "object") return false;
        if (typeof data.sourceActor !== "string" || !data.sourceActor) return false;
        if (typeof data.destActor !== "string" || !data.destActor) return false;

        const initialSourceActor = await fromUuid(data.sourceActor);
        const initialDestActor = await fromUuid(data.destActor);
        if (!isWorldActor(initialSourceActor) || !isWorldActor(initialDestActor)) return false;

        return await withOrderedLocks(
          { actorKeys: [getActorLockKey(initialSourceActor), getActorLockKey(initialDestActor)] },
          async () => {
            const sourceActor = await fromUuid(data.sourceActor);
            const destActor = await fromUuid(data.destActor);
            if (!isWorldActor(sourceActor) || !isWorldActor(destActor)) return false;
            if (!supportsInventory(sourceActor) || !supportsInventory(destActor)) return false;

            if (!canControlActor(sender, sourceActor)) {
              console.warn(`PF1 | Unauthorized currencyTransfer rejected for user ${senderId} on ${sourceActor.uuid}`);
              return false;
            }
            if (!canTargetActor(sender, destActor)) {
              console.warn(`PF1 | Forbidden currencyTransfer destination rejected for user ${senderId} on ${destActor.uuid}`);
              return false;
            }

            let source = sourceActor;
            let dest = destActor;
            let sourceAlt = Boolean(data.sourceAlt);
            let destAlt = Boolean(data.destAlt);

            if (data.sourceContainer) {
              if (typeof data.sourceContainer !== "string") return false;
              const container = sourceActor.items.get(data.sourceContainer);
              if (!container || container.type !== "container" || !isWorldItemOfActor(container, sourceActor)) return false;
              source = container;
              sourceAlt = false;
            }
            if (data.destContainer) {
              if (typeof data.destContainer !== "string") return false;
              const container = destActor.items.get(data.destContainer);
              if (!container || container.type !== "container" || !isWorldItemOfActor(container, destActor)) return false;
              dest = container;
              destAlt = false;
            }

            if (source === dest && sourceAlt === destAlt) return false;

            const sanitizedAmount = sanitizeTransferAmount(data.amount, source, sourceAlt, dest, destAlt);
            if (!sanitizedAmount) return false;

            const result = await pf1.applications.CurrencyTransfer.transfer(source, dest, sanitizedAmount, sourceAlt, destAlt, false);
            return Boolean(result);
          },
        );
      }
      case "giveItem": {
        if (!isPrimaryGM) return false;
        if (typeof msg.uuid !== "string" || !msg.uuid) return false;
        if (typeof msg.target !== "string" || !msg.target) return false;

        const initialItem = await fromUuid(msg.uuid);
        const initialTargetActor = await fromUuid(msg.target);
        if (!initialItem || !isWorldActor(initialTargetActor)) return false;
        const initialSourceActor = initialItem.parent ?? initialItem.actor ?? null;
        if (!isWorldActor(initialSourceActor)) return false;

        return await withOrderedLocks(
          { actorKeys: [getActorLockKey(initialSourceActor), getActorLockKey(initialTargetActor)] },
          async () => {
            const sourceItem = await fromUuid(msg.uuid);
            const targetActor = await fromUuid(msg.target);
            if (!sourceItem || !isWorldActor(targetActor)) return false;

            const sourceActor = sourceItem.parent ?? sourceItem.actor ?? null;
            if (!isWorldActor(sourceActor) || !isWorldItemOfActor(sourceItem, sourceActor)) return false;
            if (!supportsInventory(sourceActor) || !supportsInventory(targetActor)) return false;
            if (sourceActor === targetActor || sourceActor.uuid === targetActor.uuid) return false;

            if (!canControlActor(sender, sourceActor)) {
              console.warn(`PF1 | Unauthorized giveItem rejected for user ${senderId} on ${sourceItem.uuid}`);
              return false;
            }
            if (!canTargetActor(sender, targetActor)) {
              console.warn(`PF1 | Forbidden giveItem target rejected for user ${senderId} on ${targetActor.uuid}`);
              return false;
            }

            if (!sourceItem.isPhysical) return false;
            const rawQty = sourceItem.system?.quantity;
            if (rawQty !== undefined) {
              if (typeof rawQty !== "number" || !Number.isFinite(rawQty) || !Number.isSafeInteger(rawQty) || rawQty <= 0) {
                return false;
              }
            }

            const updates = await pf1.utils.container.getImportData(sourceItem, targetActor.items);
            if (!Array.isArray(updates) || updates.length === 0) return false;

            const created = await Item.implementation.createDocuments(updates, {
              parent: targetActor,
              keepId: true,
              pf1: { action: "importContainer", origin: sourceItem.uuid },
            });

            if (created?.length) {
              await sourceItem.delete();
              return true;
            }
            return false;
          },
        );
      }
      case "knowledgeIdentifyRequest": {
        if (!isPrimaryGM) return false;
        const sourceActor = typeof msg.actorUuid === "string" && msg.actorUuid
          ? await fromUuid(msg.actorUuid)
          : (typeof msg.actorId === "string" ? game.actors?.get?.(msg.actorId) : null);
        if (!isWorldActor(sourceActor)) return false;
        if (!canControlActor(sender, sourceActor)) {
          console.warn(`PF1 | Unauthorized knowledgeIdentifyRequest rejected for user ${senderId} on ${sourceActor.uuid}`);
          return false;
        }
        const handler = pf1.applications?.knowledgeCheckUI?.handleSocketRequest;
        if (typeof handler !== "function") return false;
        return Boolean(await handler(msg, sender));
      }
      case "refreshActorSheets":
        if (sender.hasPermission?.(CONST.USER_PERMISSIONS.SETTINGS_MODIFY)) {
          pf1.utils.refreshActors({ renderOnly: true });
          return true;
        }
        return false;
      default:
        return false;
    }
  }
  catch (err) {
    console.log("PF1 | Socket Error:", err);
    return false;
  }
}
