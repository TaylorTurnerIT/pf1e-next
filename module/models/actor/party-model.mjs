import { BaseActorModel } from "./abstract/base-actor-model.mjs";
import {
  addPartyMemberRefs,
  computeCurrencyDistribution,
  computePartyApl,
  computePartyTokenFormation,
  normalizePartyMemberRefs,
  removePartyMemberRefs,
  reorderPartyMemberRefs,
  updatePartyMemberRole,
} from "../../ux-next/party/party-sheet-engine.ts";

/**
 * Party actor data model (`type: "party"`).
 *
 * Acts as a PF2e-style Party Folder & shared Party Sheet container:
 * - Tracks ordered member references (marching order + exploration roles).
 * - Holds shared party stash items (`metadata.container = true`) and currency (`pp/gp/sp/cp`).
 * - Provides copper-conserving currency distribution, item hand-off, and scene token deployment.
 *
 * @hideconstructor
 */
export class PartyModel extends BaseActorModel {
  static metadata = Object.freeze({
    ...super.metadata,
    container: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const createCurrencySchema = () =>
      new fields.SchemaField({
        pp: new fields.NumberField({ integer: true, min: 0, initial: 0, nullable: false }),
        gp: new fields.NumberField({ integer: true, min: 0, initial: 0, nullable: false }),
        sp: new fields.NumberField({ integer: true, min: 0, initial: 0, nullable: false }),
        cp: new fields.NumberField({ integer: true, min: 0, initial: 0, nullable: false }),
      });

    return {
      ...super.defineSchema(),
      members: new fields.ArrayField(
        new fields.SchemaField({
          uuid: new fields.StringField({ required: true, blank: false }),
          role: new fields.StringField({ initial: "", blank: true }),
          notes: new fields.StringField({ initial: "", blank: true }),
        }),
        { initial: [] },
      ),
      currency: createCurrencySchema(),
      altCurrency: createCurrencySchema(),
      details: new fields.SchemaField({
        description: new fields.HTMLField({ initial: "" }),
        notes: new fields.HTMLField({ initial: "" }),
        gmNotes: new fields.HTMLField({ initial: "" }),
        travelTerrain: new fields.StringField({ initial: "road", blank: false }),
        travelPace: new fields.StringField({ initial: "walk", blank: false }),
      }),
    };
  }

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /** @inheritDoc */
  prepareBaseData() {
    super.prepareBaseData();

    this.attributes = {
      encumbrance: {
        carriedWeight: 0,
      },
      hp: {
        value: 0,
        max: 0,
        temp: 0,
        offset: 0,
      },
    };
  }

  /** @inheritDoc */
  _prepareDependentData() {
    super._prepareDependentData();

    for (const item of this.parent.items) {
      if (item.isPhysical) {
        item.system.adjustContained?.();
      }
    }
  }

  /** @inheritDoc */
  prepareDerivedData() {
    super.prepareDerivedData();

    let carriedWeight = 0;
    for (const item of this.parent.items) {
      if (!item.isPhysical) continue;
      if (item.inContainer) continue;
      const w = Number(item.system?.weight?.total ?? item.system?.weight?.converted?.total ?? 0);
      if (Number.isFinite(w) && w > 0) carriedWeight += w;
    }

    const coinWeight = this._computeCoinWeight();
    this.attributes.encumbrance.carriedWeight = Math.round((carriedWeight + coinWeight) * 100) / 100;
  }

  /**
   * Compute carried weight of standard `currency` coins (50 coins = 1 lb per PF1e CRB p. 140).
   *
   * @internal
   * @returns {number}
   */
  _computeCoinWeight() {
    const useCoinWeight = game.settings?.get?.("pf1-next", "coinWeight") ?? true;
    if (!useCoinWeight) return 0;
    const totalCoins
      = (this.currency?.pp ?? 0)
        + (this.currency?.gp ?? 0)
        + (this.currency?.sp ?? 0)
        + (this.currency?.cp ?? 0);
    const coinsPerUnit = pf1.config?.currency?.weight ?? 50;
    return coinsPerUnit > 0 ? totalCoins / coinsPerUnit : 0;
  }

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);
    const resolved = this.resolvedMembers;
    const levels = resolved.map((m) => Number(m.system?.details?.level?.value ?? 1));
    const apl = computePartyApl(levels);
    result.party = {
      memberCount: resolved.length,
      apl: apl.apl,
      rawAverageLevel: apl.rawAverage,
    };
    return result;
  }

  /* -------------------------------------------- */
  /*  Member Resolution & Roster Operations       */
  /* -------------------------------------------- */

  /**
   * Resolve a stored member reference UUID to a live world Actor document.
   *
   * @param {string} uuid
   * @returns {pf1.documents.ActorPF | null}
   */
  static _resolveActorSync(uuid) {
    if (!uuid) return null;
    if (typeof fromUuidSync === "function") {
      try {
        const doc = fromUuidSync(uuid);
        if (doc && doc.documentName === "Actor") return doc;
      }
      catch {
        // Fallback to direct game.actors lookup below
      }
    }
    const tailId = String(uuid).split(".").at(-1);
    if (tailId && game.actors?.get) {
      return game.actors.get(tailId) ?? null;
    }
    return null;
  }

  /**
   * Ordered list of live member Actor documents currently belonging to this party.
   *
   * @returns {pf1.documents.ActorPF[]}
   */
  get resolvedMembers() {
    const refs = normalizePartyMemberRefs(this.members);
    const out = [];
    const seenIds = new Set();

    for (const ref of refs) {
      const actor = this.constructor._resolveActorSync(ref.uuid);
      if (!actor || actor.type === "party" || actor.id === this.parent.id) continue;
      if (seenIds.has(actor.id)) continue;
      seenIds.add(actor.id);
      out.push(actor);
    }

    return out;
  }

  /**
   * Set of resolved member Actor IDs.
   *
   * @returns {Set<string>}
   */
  get memberIds() {
    return new Set(this.resolvedMembers.map((a) => a.id));
  }

  /**
   * Set of resolved member Actor UUIDs.
   *
   * @returns {Set<string>}
   */
  get memberUuids() {
    return new Set(this.resolvedMembers.map((a) => a.uuid));
  }

  /**
   * Check whether a given Actor (or ID/UUID) belongs to this party.
   *
   * @param {pf1.documents.ActorPF | string} actorOrId
   * @returns {boolean}
   */
  hasMember(actorOrId) {
    if (!actorOrId) return false;
    const id = typeof actorOrId === "string" ? actorOrId : actorOrId.id;
    const uuid = typeof actorOrId === "string" ? actorOrId : actorOrId.uuid;
    return this.memberIds.has(id) || this.memberUuids.has(uuid);
  }

  /**
   * Add one or more Actors to this party (ignoring duplicates and other `party` actors).
   *
   * @param {pf1.documents.ActorPF | pf1.documents.ActorPF[]} actors
   * @returns {Promise<pf1.documents.ActorPF | undefined>}
   */
  async addMembers(actors) {
    const list = Array.isArray(actors) ? actors : [actors];
    const uuids = [];
    for (const item of list) {
      if (!item) continue;
      if (typeof item === "string") {
        const resolved = this.constructor._resolveActorSync(item);
        if (resolved && resolved.type !== "party" && resolved.id !== this.parent.id) {
          uuids.push(resolved.uuid);
        }
      }
      else if (item.type !== "party" && item.id !== this.parent.id && item.uuid) {
        uuids.push(item.uuid);
      }
    }
    if (uuids.length === 0) return;

    const current = normalizePartyMemberRefs(this.members);
    const next = addPartyMemberRefs(current, uuids);
    if (next.length === current.length) return this.parent;
    return this.parent.update({ "system.members": next });
  }

  /**
   * Remove one or more Actors (or IDs/UUIDs) from this party.
   *
   * @param {pf1.documents.ActorPF | string | Array<pf1.documents.ActorPF | string>} actors
   * @returns {Promise<pf1.documents.ActorPF | undefined>}
   */
  async removeMembers(actors) {
    const list = Array.isArray(actors) ? actors : [actors];
    const ids = list
      .flatMap((entry) => {
        if (!entry) return [];
        if (typeof entry === "string") return [entry];
        return [entry.uuid, entry.id].filter(Boolean);
      });
    if (ids.length === 0) return;

    const current = normalizePartyMemberRefs(this.members);
    const next = removePartyMemberRefs(current, ids);
    if (next.length === current.length) return this.parent;
    return this.parent.update({ "system.members": next });
  }

  /**
   * Reorder a member in marching order.
   *
   * @param {string} uuid
   * @param {{ delta?: number, targetIndex?: number }} move
   * @returns {Promise<pf1.documents.ActorPF | undefined>}
   */
  async reorderMember(uuid, move) {
    const current = normalizePartyMemberRefs(this.members);
    const next = reorderPartyMemberRefs(current, uuid, move);
    return this.parent.update({ "system.members": next });
  }

  /**
   * Set a member's exploration role.
   *
   * @param {string} uuid
   * @param {string} role
   * @returns {Promise<pf1.documents.ActorPF | undefined>}
   */
  async setMemberRole(uuid, role) {
    const current = normalizePartyMemberRefs(this.members);
    const next = updatePartyMemberRole(current, uuid, role);
    return this.parent.update({ "system.members": next });
  }

  /* -------------------------------------------- */
  /*  Currency & Stash Distribution               */
  /* -------------------------------------------- */

  /**
   * Total currency stored on the party stash (compatible with `BaseCharacterModel.getCurrency`).
   *
   * @param {object} [options]
   * @param {boolean} [options.inLowestDenomination=true]
   * @param {"all" | "currency" | "altCurrency"} [options.pool="all"]
   * @returns {number}
   */
  getCurrency({ inLowestDenomination = true, pool = "all" } = {}) {
    const cc = pf1.config?.currency ?? { rate: { pp: 1_000, gp: 100, sp: 10, cp: 1 }, standardRate: 100 };
    const pools = [];
    if (pool === "all" || pool === "currency") pools.push(this.currency ?? {});
    if (pool === "all" || pool === "altCurrency") pools.push(this.altCurrency ?? {});

    let total = 0;
    for (const source of pools) {
      for (let [unit, value] of Object.entries(source)) {
        value = Math.max(0, Number(value) || 0);
        if (value === 0) continue;
        total += value * (cc.rate?.[unit] || 1);
      }
    }

    return inLowestDenomination ? total : total / (cc.standardRate || 100);
  }

  /**
   * Evenly distribute party stash `currency` across party members using exact copper conservation.
   *
   * @param {object} [options]
   * @param {string[]} [options.recipientIds] - Specific member IDs (defaults to all resolved members).
   * @param {"convert" | "exact"} [options.mode="convert"] - Split mode.
   * @param {boolean} [options.postChat=true] - Whether to post a chat summary card.
   * @returns {Promise<ReturnType<typeof computeCurrencyDistribution>>}
   */
  async distributeCurrency({ recipientIds, mode = "convert", postChat = true } = {}) {
    const members = this.resolvedMembers;
    const targets = Array.isArray(recipientIds) && recipientIds.length > 0
      ? members.filter((m) => recipientIds.includes(m.id) || recipientIds.includes(m.uuid))
      : members;

    const plan = computeCurrencyDistribution(
      this.currency,
      targets.map((m) => m.id),
      { mode },
    );

    if (!plan.canDistribute) return plan;

    // Update party stash to exact remainder first
    await this.parent.update({
      "system.currency.pp": plan.remainder.pp,
      "system.currency.gp": plan.remainder.gp,
      "system.currency.sp": plan.remainder.sp,
      "system.currency.cp": plan.remainder.cp,
    });

    // Credit each recipient actor
    const targetMap = new Map(targets.map((m) => [m.id, m]));
    for (const share of plan.shares) {
      const actor = targetMap.get(share.recipientId);
      if (!actor) continue;
      const cur = actor.system?.currency ?? {};
      await actor.update({
        "system.currency.pp": Math.max(0, Math.trunc(Number(cur.pp ?? 0))) + share.coins.pp,
        "system.currency.gp": Math.max(0, Math.trunc(Number(cur.gp ?? 0))) + share.coins.gp,
        "system.currency.sp": Math.max(0, Math.trunc(Number(cur.sp ?? 0))) + share.coins.sp,
        "system.currency.cp": Math.max(0, Math.trunc(Number(cur.cp ?? 0))) + share.coins.cp,
      });
    }

    if (postChat && typeof globalThis.ChatMessage?.create === "function") {
      const formatCoins = (c) => {
        const parts = [];
        if (c.pp) parts.push(`${c.pp} pp`);
        if (c.gp) parts.push(`${c.gp} gp`);
        if (c.sp) parts.push(`${c.sp} sp`);
        if (c.cp) parts.push(`${c.cp} cp`);
        return parts.length > 0 ? parts.join(", ") : "0 cp";
      };

      const sampleCoins = formatCoins(plan.shares[0].coins);
      const remCoins = formatCoins(plan.remainder);
      const names = targets.map((m) => foundry.utils.escapeHTML(m.name)).join(", ");
      const partyName = foundry.utils.escapeHTML(this.parent.name);

      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.parent }),
        content: `<div class="pf1n-party-chat-card">
          <h4>${partyName} — ${_loc("PF1.Party.CurrencyDistributed")}</h4>
          <p>${_loc("PF1.Party.EachMemberReceived", { amount: sampleCoins })}: ${names}</p>
          ${plan.remainderCopper > 0 ? `<p>${_loc("PF1.Party.StashRemainder", { amount: remCoins })}</p>` : ""}
        </div>`,
      });
    }

    return plan;
  }

  /**
   * Transfer an item (or partial stack) from the Party Stash to a target party member.
   *
   * @param {pf1.documents.ItemPF} item - Embedded item on this party actor.
   * @param {pf1.documents.ActorPF} targetActor - Destination member actor.
   * @param {object} [options]
   * @param {number} [options.quantity] - Quantity to transfer (defaults to full stack).
   * @returns {Promise<pf1.documents.ItemPF | null>}
   */
  async transferItemToMember(item, targetActor, { quantity } = {}) {
    if (!item || !targetActor || targetActor.id === this.parent.id) return null;

    const currentQty = Math.max(1, Math.trunc(Number(item.system?.quantity ?? 1)));
    const transferQty = quantity === undefined
      ? currentQty
      : Math.max(1, Math.min(currentQty, Math.trunc(Number(quantity) || 1)));

    const itemData = item.toObject();
    delete itemData._id;
    if (itemData.system && "quantity" in itemData.system) {
      itemData.system.quantity = transferQty;
    }

    const [created] = await targetActor.createEmbeddedDocuments("Item", [itemData]);
    if (!created) return null;

    if (transferQty >= currentQty) {
      await item.delete();
    }
    else {
      await item.update({ "system.quantity": currentQty - transferQty });
    }

    return created;
  }

  /**
   * Deploy all party member tokens in marching-order formation onto a Scene.
   *
   * @param {Scene} [scene=canvas.scene]
   * @param {object} [options]
   * @param {number} [options.x] - Drop X coordinate (defaults to scene center).
   * @param {number} [options.y] - Drop Y coordinate (defaults to scene center).
   * @param {boolean} [options.skipExisting=true] - Skip members who already have a token on the scene.
   * @returns {Promise<TokenDocument[]>}
   */
  async deployTokensToScene(scene = globalThis.canvas?.scene, { x, y, skipExisting = true } = {}) {
    if (!scene) return [];

    const members = this.resolvedMembers;
    if (members.length === 0) return [];

    const existingActorIds = new Set(
      skipExisting
        ? Array.from(scene.tokens ?? [], (t) => t.actorId).filter(Boolean)
        : [],
    );

    const toDeploy = members.filter((m) => !existingActorIds.has(m.id));
    if (toDeploy.length === 0) return [];

    const gridSize = Number(scene.grid?.size ?? canvas?.grid?.size ?? 100);
    const centerX = Number.isFinite(Number(x))
      ? Number(x)
      : Math.round((Number(scene.width ?? 2_000) / 2));
    const centerY = Number.isFinite(Number(y))
      ? Number(y)
      : Math.round((Number(scene.height ?? 2_000) / 2));

    const formation = computePartyTokenFormation(centerX, centerY, gridSize, toDeploy.length);
    const tokenDatas = [];

    for (let i = 0; i < toDeploy.length; i += 1) {
      const member = toDeploy[i];
      const pt = formation[i];
      const snapped = canvas?.grid?.getSnappedPoint
        ? canvas.grid.getSnappedPoint(
            { x: pt.x, y: pt.y },
            { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_VERTEX },
          )
        : { x: pt.x, y: pt.y };
      const tokenDoc = await member.getTokenDocument({ x: snapped.x, y: snapped.y });
      tokenDatas.push(tokenDoc.toObject());
    }

    if (tokenDatas.length === 0) return [];
    return scene.createEmbeddedDocuments("Token", tokenDatas);
  }
}
