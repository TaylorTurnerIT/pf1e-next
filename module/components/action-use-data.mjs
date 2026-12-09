/** @import { UseOptions } from "../models/components/action" */

/**
 * A common data object used to store and share data between stages of an action's usage.
 *
 * @see {@link ActionUse}
 */
export class ActionUseData {
  /** @type {Event} */
  #EVENT = null;
  /** @type {WeakRef<pf1.models.components.Action>} */
  #ACTION;
  /** @type {WeakRef<pf1.documents.TokenDocumentPF> | null} */
  #TOKEN;

  /**
   * Triggering event if any.
   *
   * @type {Event | null}
   */
  get event() {
    return this.#EVENT;
  }

  /**
   * Action this usage is based on.
   *
   * @type {pf1.models.components.Action}
   */
  get action() {
    return this.#ACTION.deref();
  }

  /**
   * Item this action belongs to.
   *
   * @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel> | null}
   */
  get item() {
    return this.action.item;
  }

  /**
   * Token for the origin actor.
   *
   * @type {pf1.documents.TokenDocumentPF | null}
   */
  get token() {
    return this.#TOKEN?.deref() ?? null;
  }

  /**
   * @type {ReturnType<pf1.models.components.Action["actor"]>}
   */
  get actor() {
    return this.action.actor;
  }

  /**
   *Roll data object used for all rolls in the action
   */
  rollData = {};
  /**
   * Whether a chat message should be created at the end of the action's usage.
   *
   * @defaultValue `true`
   */
  chatMessage = true;
  /**
   * Created chat message.
   *
   * Only available in post-use.
   *
   * @type {pf1.documents.ChatMessagePF | null}
   */
  message = null;
  /**
   * Data to be passed to `ChatMessage.create`, excluding `content` rendered using {@link templateData} and {@link template}.
   */
  messageData = {};
  /**
   * @deprecated - In favor of {@link messageData}. To be removed with PF1 v14.
   * @category Deprecated
   * @returns {typeof this.messageData}
   */
  get chatData() {
    foundry.utils.logCompatibilityWarning("ActionUseData#chatData is deprecated in favor of ActionUseData#messageData", {
      since: "PF1 v12",
      until: "PF1 v14",
    });
    return this.messageData;
  }

  /**
   * Bonus values to be added to the attack roll formula
   *
   * @type {Formula[]}
   */
  attackBonus = [];
  /**
   * Bonus values to be added to the damage roll formula
   *
   * @type {Formula[]}
   */
  damageBonus = [];
  /**
   * Array of attacks
   *
   * @type {pf1.components.AttackInstance[]}
   */
  attacks = [];
  /**
   * Array of chat attacks for this action's use
   *
   * @type {pf1.components.ChatAttack[]}
   */
  chatAttacks = [];
  /**
   * Declares whether the action targets tokens.
   */
  useTargets = false;
  /**
   * Targeted tokens
   *
   * @type {Set<pf1.canvas.TokenPF>}
   */
  targets = new Set();
  /**
   * Conditionals
   *
   * @type {object[] | null}
   */
  conditionals = null;
  /**
   * Common conditionals
   */
  conditionalPartsCommon = {};

  /**
   * @deprecated
   */
  get useMeasureTemplate() {
    foundry.utils.logCompatibilityWarning("ActionUseData#useMeasuredTemplate is deprecated in favor of ActionUseData#config.areaTemplate", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.config.areaTemplate;
  }

  /**
   * @deprecated
   */
  set useMeasureTemplate(v) {
    foundry.utils.logCompatibilityWarning("ActionUseData#useMeasuredTemplate is deprecated in favor of ActionUseData#config.areaTemplate", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    this.config.areaTemplate = v;
  }

  /**
   * Region document after being placed representing the action's area templates.
   *
   * @type {foundry.documents.RegionDocument}
   */
  template = null;

  /**
   * The number of templates to be used.
   *
   * @defaultValue `0`
   */
  templateCount = 0;

  /**
   * Maximum distance between targets.
   *
   * @defaultValue `0`
   */
  targetSpacing = 0;

  /**
   * Maximum number of targets, or `0` for no limit.
   *
   * @defaultValue `0`
   */
  maxTargets = 0;

  /**
   * Problems the target selector reported for the selected targets.
   *
   * @type {Array<{uuid: string, type: string, distance: number|null, name: string|undefined}>}
   */
  targetProblems = [];

  /**
   * The template to be used for the creation of the chat message.
   */
  chatTemplate = "systems/pf1-next/templates/chat/attack-roll.hbs";
  /**
   * Data used to render the chat card template.
   */
  templateData = {};

  /**
   * Usage options
   *
   * @type {UseOptions}
   */
  useOptions;
  /**
   * Active Configuration
   *
   * @type {pf1.components.ActionUseConfiguration}
   */
  config = {};
  /**
   * Overrides
   *
   * As provided in use options or otherwise.
   */
  overrides = {};
  /**
   * Baseline values
   *
   * Original unmodified values.
   */
  baseline = {};
  /**
   * @deprecated
   */
  get formData() {
    foundry.utils.logCompatibilityWarning("ActionUseData#formData is deprecated in favor of ActionUseData#config.", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.config;
  }

  constructor(action, useOptions = {}, context = {}) {
    const { token, event, chatMessage } = context;

    useOptions.actionId = action.id;

    this.#ACTION = new WeakRef(action);
    this.#EVENT = event ?? null;
    this.#TOKEN = token ? new WeakRef(token) : null;

    this.useOptions = useOptions;

    this.useTargets = action.hasTargets;

    this.chatMessage = chatMessage;

    // Adjust held option
    if (useOptions.held) {
      // Convert human friendly options to internal types
      if (useOptions.held === "twohanded") useOptions.held = "2h";
      else if (useOptions.held === "offhand") useOptions.held = "oh";
    }

    this.#markDeprecations();
  }

  /**
   * Prepare data
   *
   * @internal
   */
  async _prepare() {
    if (this.useOptions.ammo) {
      if (this.item.usesAmmo) {
        // FIXME: This should not change the default for all uses, only this
        await this.item.update({ "system.ammo.default": this.useOptions.ammo });
      }
      else {
        console.error("Attempted to set ammo for action that does not use ammo");
      }
    }
  }

  /**
   * @deprecated
   * @returns {this}
   */
  get scriptData() {
    foundry.utils.logCompatibilityWarning("ActionUseData#scriptData is deprecated, access ActionUseData directly.", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this;
  }

  /**
   * @deprecated
   */
  set hideChat(hide) {
    this.chatMessage = hide === false;
  }

  /**
   * @deprecated
   * @returns {boolean} - {@link ActionUseData#chatMessage}
   */
  get hideChat() {
    foundry.utils.logCompatibilityWarning("ActionUseData#hideChat is deprecated in favor of ActionUseData#chatMessage", {
      since: "PF1 v12",
      until: "PF1 v14",
    });
    return this.chatMessage === false;
  }

  /**
   * @deprecated - Use shared.config.messageMode instead
   */
  get rollMode() {
    foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of config.messageMode", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.config.messageMode;
  }

  /**
   * @deprecated - Use shared.config.messageMode instead
   */
  set rollMode(v) {
    foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of config.messageMode", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    this.config.messageMode = Roll._mapLegacyRollMode(v);
  }

  /** @type {boolean} */
  get fullAttack() {
    return this.config.fullAttack;
  }

  /**
   * @deprecated
   */
  set fullAttack(v) {
    foundry.utils.logCompatibilityWarning("Setting shared.fullAttack is deprecated in favor shared.config.fullAttack", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    this.config.fullAttack = Boolean(v);
  }

  /**
   * Power Attack-like feature enabled
   *
   * @type {boolean}
   */
  get powerAttack() {
    return this.config.powerAttack || this.config.deadlyAim || this.config.piranhaStrike || false;
  }

  /**
   * @deprecated Use shared.config.powerAttack instead.
   */
  set powerAttack(v) {
    foundry.utils.logCompatibilityWarning("Setting shared.powerAttack is deprecated in favor shared.config.powerAttack, shared.config.piranhaStrike, or shared.config.deadlyAim", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    this.config.powerAttack = Boolean(v);
  }

  get cost() {
    return this.config.cost;
  }

  /**
   * @deprecated - Use shared.config.cost instead
   */
  set cost(v) {
    foundry.utils.logCompatibilityWarning("Setting shared.cost is deprecated in favor shared.config.cost", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    this.config.cost = v;
  }

  #markDeprecations() {
    const shared = this;

    const RENAMED = {
      concentrationCheck: "concentration",
      casterLevelCheck: "clCheck",
    };

    const MOVED = ["dice", "touch", "rapidShot", "haste", "manyshot", "charge", "flanking", "highGround", "pointBlankShot"];
    for (const m of MOVED) RENAMED[m] = m;

    for (const [old, moved] of Object.entries(RENAMED)) {
      Object.defineProperties(this, {
        [old]: {
          get() {
            foundry.utils.logCompatibilityWarning(`shared.${old} is deprecated in favor shared.config.${moved}`, {
              since: "PF1 v12",
              until: "PF1 v13",
            });
            return shared.config[moved];
          },
          set(v) {
            foundry.utils.logCompatibilityWarning(`Setting shared.${old} is deprecated in favor shared.config.${moved}`, {
              since: "PF1 v12",
              until: "PF1 v13",
            });
            shared.config[moved] = v;
          },
        },
      });
    }
  }
}
