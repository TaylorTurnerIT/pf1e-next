import { AbstractDocumentSelector } from "./abstract-document-selector.mjs";

/**
 * A specialized form application for selecting a Token from a list of available choices.
 *
 * Used for example when target limit is exceeded.
 *
 * @hideconstructor
 */
export class TokenSelector extends AbstractDocumentSelector {
  /** @type {AbortController} */
  #controller;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    window: {
      title: "PF1.Application.TokenSelector.Title",
      icon: "fa-solid fa-arrows-down-to-people",
    },
  };

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    // We trigger the hovering for each entry so the user know what's being selected

    /** @type {HTMLLIElement[]} */
    const elements = this.element.querySelectorAll("li.document");
    for (const el of elements) {
      /** @type {string | undefined} */
      const { documentId } = el.dataset;

      if (!documentId) continue;

      el.addEventListener(
        "pointerenter",
        (/** @type {PointerEvent} */ event) => {
          const doc = this.documents.find((d) => d.id === documentId);
          doc?.object?._onHoverIn(event, { hoverOutOthers: false });
        },
        { passive: true, signal: this.#controller.signal },
      );
      el.addEventListener(
        "pointerleave",
        (/** @type {PointerEvent} */ event) => {
          const doc = this.documents.find((d) => d.id === documentId);
          doc?.object?._onHoverOut(event);
        },
        { passive: true, signal: this.#controller.signal },
      );
    }
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
    this.#controller = null;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} options
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    options.tokens ||= [...game.user.targets].map((t) => t.document);
    return options;
  }

  /** @type {pf1.documents.TokenDocumentPF[]} */
  get documents() {
    return this.options.tokens;
  }

  /* -------------------------------------------- */

  /** @inheritdoc */
  async _getSections() {
    let targetList = [...this.documents];

    const collator = pf1.utils.i18n.sortCollator;
    targetList = targetList.sort((a, b) => collator.compare(a.name, b.name));

    let allies, foes, neutral, secret;
    if (this.options.filter) {
      [targetList, allies] = targetList.partition(
        (t) => this.options.filter?.(this.options.reference, t, "friendly") ?? true,
      );
      [targetList, foes] = targetList.partition(
        (t) => this.options.filter?.(this.options.reference, t, "hostile") ?? true,
      );
    }

    [targetList, neutral] = targetList.partition((t) => t.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL);
    [targetList, secret] = targetList.partition((t) => t.disposition === CONST.TOKEN_DISPOSITIONS.SECRET);

    /**
     * Convert TokenDocument array into DocumentSelectorDocument array.
     *
     * @param {pf1.documents.TokenDocumentPF[]} documents - List of documents to convert into appropriate format.
     * @returns {import("./abstract-document-selector.mjs").DocumentSelectorDocument[]}
     */
    const formatDocuments = (documents) =>
      documents.map((d) => {
        const canDisplay
          = d.isOwner || [CONST.TOKEN_DISPLAY_MODES.ALWAYS, CONST.TOKEN_DISPLAY_MODES.HOVER].includes(d.displayName);

        return {
          id: d.id,
          name: canDisplay ? d.name : "???",
          img: d.texture.src,
        };
      });

    return [
      {
        id: "allies",
        label: "PF1.Application.TokenSelector.Section.Allies",
        documents: formatDocuments(allies),
      },
      {
        id: "foes",
        label: "PF1.Application.TokenSelector.Section.Enemies",
        documents: formatDocuments(foes),
      },
      {
        id: "neutral",
        label: "PF1.Application.TokenSelector.Section.Neutral",
        documents: formatDocuments(neutral),
      },
      {
        id: "secret",
        label: "PF1.Application.TokenSelector.Section.Secret",
        documents: formatDocuments(secret),
      },
      {
        id: "other",
        label: "PF1.Application.TokenSelector.Section.Other",
        documents: formatDocuments(targetList),
      },
    ];
  }

  /* -------------------------------------------- */

  /**
   * Given a source disposition it returns a ternary that can be used for later filtering
   * allies and foes to the source.
   *
   * @todo This does not handle neutral or secret dispositions. That might be added later with #3644
   *
   * @param {number} sourceDisp - Source disposition.
   * @param {TargetDisposition} disposition - Desired target disposition relative to source.
   * @returns {number} - The disposition in which to filter targets.
   */
  static getRelativeDisposition(sourceDisp, disposition) {
    const hostile = CONST.TOKEN_DISPOSITIONS.HOSTILE;
    const friendly = CONST.TOKEN_DISPOSITIONS.FRIENDLY;

    const foe = sourceDisp === hostile ? friendly : hostile;
    const ally = sourceDisp === hostile ? hostile : friendly;

    return disposition === "friendly" ? ally : foe;
  }
}
