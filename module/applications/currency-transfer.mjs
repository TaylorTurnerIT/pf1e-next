import * as PF1CONST from "../const.mjs";

const { api } = foundry.applications;

/**
 * Currency Transfer Dialog
 *
 * @hideconstructor
 */
export class CurrencyTransfer extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
  static PRELOAD = false;

  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  constructor(source = {}, dest = {}, options = {}) {
    super(options);

    if (!dest.actor && !dest.container) throw new Error("No destination actor or container");

    source.mount ??= {};
    dest.amount ??= {};
    source.alt ??= false;
    dest.alt ??= false;

    if (source.container) {
      source.alt = false;

      if (typeof source.container === "string") {
        source.container = source.actor.items.find((i) => i.id === source.container);
      }

      source.amount = foundry.utils.mergeObject(source.container.system.currency, source.amount ?? {}, {
        inplace: false,
      });
    }
    else if (source.actor) {
      source.amount = foundry.utils.mergeObject(
        source.alt ? source.actor.system.altCurrency : source.actor.system.currency,
        source.amount ?? {},
        { inplace: false },
      );
    }

    if (dest.container) {
      dest.alt = false;

      if (typeof dest.container === "string") {
        dest.container = dest.actor.items.find((i) => i.id === dest.container);
      }
    }

    if (source.actor === dest.actor && source.container === dest.container)
      throw new Error("Attempting to transfer currency to self");

    this.source = source;
    this.dest = dest;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    let title;
    if (this.source.actor) {
      title = this.source.actor.name + " ";
      if (this.source.container) title += `(${this.source.container.name}) `;
    }
    else {
      if (this.source.container) title = this.source.container.name + " ";
      else title = "∞ ";
    }
    title += "➤ ";
    if (this.source.actor === this.dest.actor && (this.source.alt || this.dest.alt))
      title += this.dest.alt ? _loc("PF1.Currency.Weightless") : _loc("PF1.Currency.Label");
    else {
      if (this.dest.actor) {
        title += this.dest.actor.name;
        if (this.dest.container) title += ` (${this.dest.container.name})`;
      }
      else {
        title += this.dest.container.name;
      }
    }
    return title;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "currency-transfer-{id}",
    classes: ["pf1", "currency-transfer", "standard-form"],
    window: {
      icon: "fa-solid fa-receipt",
    },
    position: {
      width: 380,
    },
    form: {
      handler: this._onCommit,
    },
    actions: {
      sendNone: this._onSendNone,
      sendAll: this._onSendAll,
    },
  };

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    return options;
  }

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/currency-transfer.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  static #order;
  /**
   * Order of coin types, descending in value
   *
   * @type {CoinType[]}
   */
  static get order() {
    if (!this.#order) {
      const rates = Object.entries(pf1.config.currency.rate);
      if (!(pf1.config.currency.base in pf1.config.currency.rate)) {
        rates.push([pf1.config.currency.base, 1]);
      }
      rates.sort((a, b) => b[1] - a[1]);

      this.#order = rates.map(([c]) => c);
    }
    return this.#order;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "form": {
        const { standard } = pf1.config.currency;

        context.source = this.source;
        context.dest = this.dest;
        context.options = this.options;
        context.title = this.title;
        const currency = {};
        for (const c of this.constructor.order) {
          currency[c] = {
            label: _loc(`PF1.Currency.Full.${c}`),
            source: this.source.amount[c] ?? 0,
            dest: this.dest.amount[c] ?? 0,
          };
        }

        context.total = {
          source: Number.isFinite(this.source.amount[standard]) ? pf1.utils.currency.merge(this.source.amount) : "∞",
          dest: pf1.utils.currency.merge(this.dest.amount, "gp"),
        };

        context.currency = currency;

        context.labels = {
          baseline: `PF1.Currency.Inline.${standard}`,
        };
        break;
      }
      case "footer":
        context.buttons = [
          {
            default: true,
            type: "submit",
            icon: "fa-solid fa-floppy-disk",
            label: "PF1.Application.CurrencyTransfer.Send",
          },
        ];
        break;
    }

    return context;
  }

  /**
   * Commit Send
   *
   * @protected
   * @this {CurrencyTransfer}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onCommit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    const transferAmount = {};
    for (const c of this.constructor.order) {
      transferAmount[c] = formData[c] ?? 0;
    }

    const total = pf1.utils.currency.merge(transferAmount);
    if (!Number.isFinite(total) || total <= 0) {
      console.debug("PF1 | Currency transfer canceled");
      this.close();
    }

    this.#resolvers.resolve(foundry.utils.deepClone(transferAmount));

    this.constructor.transfer(
      this.source.container ?? this.source.actor,
      this.dest.container ?? this.dest.actor,
      transferAmount,
      this.source.alt,
      this.dest.alt,
      2,
    );

    this.close();
  }

  /**
   * Send All
   *
   * @protected
   * @this {CurrencyTransfer}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSendAll(event, target) {
    const { currency } = target.dataset;

    this.dest.amount[currency] = this.source.amount[currency] ?? 0;

    this.render({ parts: ["form"] });
  }

  /**
   * Send None
   *
   * @protected
   * @this {CurrencyTransfer}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSendNone(event, target) {
    const { currency } = target.dataset;

    this.dest.amount[currency] = 0;

    this.render({ parts: ["form"] });
  }

  /**
   * Error message handler
   *
   * @param {string} i18nKey
   * @returns {void}
   */
  static _onFail(i18nKey) {
    return void ui.notifications.error(
      _loc("PF1.Application.CurrencyTransfer.Failed") + _loc(i18nKey),
    );
  }

  /**
   * @internal
   * @param {DragEvent} event - Drag event
   * @param {object} dropData - Drop data
   * @param {pf1.documents.ItemPF | pf1.documents.ActorPF} target - Target document
   * @returns {ReturnType<typeof this.wait>}
   * @alpha
   */
  static async _onDirectoryDrop(event, dropData, target) {
    if (!dropData.currency) return;

    event.preventDefault();

    const sourceActor = await fromUuid(dropData.actorUuid || "");
    if (!sourceActor) return;

    return this.wait(
      {
        actor: sourceActor,
        container: dropData.containerId,
        alt: dropData.alt,
      },
      {
        actor: target?.actor ?? target,
        container: target.system.type === "container" ? target.id : null,
        amount: {
          [dropData.currency]: parseInt(dropData.amount),
        },
      },
    );
  }

  /**
   * Transfer an amount of currency to a valid document
   *
   * @param {Document} sourceDoc ActorPF or ItemPF with currency
   * @param {Document} destDoc ActorPF or ItemPF with currency
   * @param {object | number} amount currency object containing transferred amount. Undefined keys will be assumed to be zero. Providing just a number will assume just gold
   * @param {boolean} sourceAlt Use alt currency on source
   * @param {boolean} destAlt Use alt currency on destination
   * @param {number} [allowConversion=false] Attempts to make change with sourceDoc's currency limit
   * @returns {Promise<boolean | object>} false if failed, object containing amount transferred on success
   */
  static async transfer(sourceDoc, destDoc, amount, sourceAlt = false, destAlt = false, allowConversion = false) {
    if ((!sourceDoc && !game.user.isGM) || !destDoc || !amount) return false;

    if (typeof amount !== "object") amount = { [pf1.config.currency.standard]: parseInt(amount) };

    for (const c of this.order) amount[c] ??= 0;

    if (Object.values(amount).every((a) => a <= 0))
      return void this._onFail("PF1.Application.CurrencyTransfer.Insufficient");

    let sourceCurrency = sourceDoc
      ? foundry.utils.deepClone(
          sourceAlt ? sourceDoc.system.altCurrency : sourceDoc.system.currency,
        )
      : null;

    const destCurrency = destDoc ? foundry.utils.deepClone(destAlt ? destDoc.system.toObject().altCurrency : destDoc.system.toObject().currency) : null;

    if ((!sourceCurrency && !game.user.isGM) || !destCurrency) return false;

    for (const c of this.order) {
      if (sourceCurrency) sourceCurrency[c] ??= 0;
      destCurrency[c] ??= 0;
    }

    const originalSource = Object.assign(Object.fromEntries(this.order.map((o) => [o, Infinity])), sourceCurrency);

    const totalAmount = pf1.utils.currency.merge(amount);
    const totalSource = pf1.utils.currency.merge(sourceCurrency);

    if (totalAmount > totalSource) return void this._onFail("PF1.Application.CurrencyTransfer.Insufficient");

    if (sourceCurrency) {
      for (const a of this.order) {
        const newSource = sourceCurrency[a] - amount[a];

        if (newSource < 0 && allowConversion) {
          amount = this.convert(originalSource, totalAmount, allowConversion);
          sourceCurrency = Object.fromEntries(this.order.map((o) => [o, originalSource[o] - amount[o]]));
          break;
        }
        else sourceCurrency[a] = newSource;
      }
    }

    if (!amount || Object.values(sourceCurrency).some((c) => c < 0)) return false;

    if (!sourceDoc.isOwner || !destDoc.isOwner) {
      if (!game.users.activeGM) return void this._onFail("PF1.Application.CurrencyTransfer.GMRequired");

      game.socket.emit(`system.${game.system?.id ?? PF1CONST.SYSTEM_ID}`, {
        eventType: "currencyTransfer",
        data: {
          sourceActor: sourceDoc.actor?.uuid ?? sourceDoc.uuid,
          destActor: destDoc.actor?.uuid ?? destDoc.uuid,
          sourceContainer: sourceDoc.type === "container" ? sourceDoc.id : "",
          destContainer: destDoc.type === "container" ? destDoc.id : "",
          sourceAlt,
          destAlt,
          amount,
        },
      });
      return amount;
    }

    for (const c of this.order) {
      destCurrency[c] ??= 0;
      destCurrency[c] += amount[c];
    }

    if (sourceDoc === destDoc) {
      return await sourceDoc.update({
        "system.altCurrency": sourceAlt ? sourceCurrency : destCurrency,
        "system.currency": destAlt ? sourceCurrency : destCurrency,
      });
    }

    const sourcePath = sourceAlt ? "system.altCurrency" : "system.currency";
    const destPath = destAlt ? "system.altCurrency" : "system.currency";
    const prevSource = foundry.utils.deepClone(sourceAlt ? sourceDoc.system.altCurrency : sourceDoc.system.currency);

    await sourceDoc.update({ [sourcePath]: sourceCurrency });
    try {
      await destDoc.update({ [destPath]: destCurrency });
    }
    catch (err) {
      try {
        await sourceDoc.update({ [sourcePath]: prevSource });
      }
      catch {
        // Best-effort rollback; rethrow original destination write error
      }
      throw err;
    }
    return amount;
  }

  /**
   * Convert totalAmount to object
   *
   * @param {object} limit currency object containing max number of coins. Falsy values will assume infinity
   * @param {number | object} totalAmount currency as gold pieces. If provided as a currency object, will convert to gold
   * @returns {boolean | object} false if failed, currency object containing new amounts on conversion success
   */
  static convert(limit, totalAmount) {
    if (limit) {
      limit = foundry.utils.deepClone(limit);
    }
    else {
      limit = Object.fromEntries(this.order.map((o) => [o, Infinity]));
    }

    if (typeof totalAmount !== "number") {
      totalAmount = pf1.utils.currency.merge(totalAmount);
    }

    if (!totalAmount) return false;

    const amount = {};

    totalAmount

      = this.order.reduce((acc, cur, idx) => {
        const minRequired = Math.min(limit[cur], Math.floor((acc % 10_000) / 10 ** (3 - idx))), // Start from left to allow clumping
          inCopper = minRequired * 10 ** (3 - idx);
        amount[cur] = minRequired;
        limit[cur] -= minRequired;
        return acc - inCopper;
      }, totalAmount * 100) / 100; // Operate in copper pieces to avoid floating point errors

    if (totalAmount < 0) return false;

    return amount;
  }

  /**
   * Initialize transfer and wait for it to finish
   *
   * @param source
   * @param dest
   * @param {object} options
   * @returns {Promise<void>}
   */
  static wait(source, dest, options) {
    const app = new this(source, dest, options);
    app.render(true);
    return app.promise;
  }

  /**
   * @override
   * @hidden
   * @param {object} config
   * @param {Event} event
   */
  _onChangeForm(config, event) {
    super._onChangeForm(config, event);

    const target = event.target;

    if (target instanceof HTMLInputElement) {
      const c = target.name;
      this.dest.amount[c] = target.valueAsNumber;
      this.render({ parts: ["form"] });
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve(null);
  }
}
