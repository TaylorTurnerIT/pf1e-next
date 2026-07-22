export {};

interface D20RollConstructorOptions extends RollTerm.EvaluationOptions, Pick<D20RollChatOptions, "subject"> {
  /**
   * The number on the d20 that is considered a critical success.
   *
   * @defaultValue `20`
   */
  critical?: number;
  /**
   * The number and below on the d20 that is considered a misfire.
   *
   * @defaultValue `undefined`
   */
  misfire?: number;
  /**
   * The flavor of the roll
   */
  flavor?: string;
  /**
   * An additional bonus to be added to the roll.
   *
   * @deprecated - Include the bonus in the formula instead. To be removed with PF1 vNEXT+2 at latest.
   */
  bonus?: string | number;
  /**
   * A number used as a static roll result of the d20.
   * If null, the d20 is rolled normally and the result is used.
   *
   * @defaultValue `undefined`
   */
  staticRoll?: number;
  /**
   * Is this actually a check.
   *
   * @defaultValue `true`
   */
  check?: boolean;
  /**
   * Record DC for this roll.
   */
  dc?: number;
  /**
   * The sub-actions to show in the dialog (dependant on the context)
   */
  actions?: pf1.registry.actions.SubAction[];
  /**
   * The selected sub-action depending on the context.
   */
  action?: string;
}

interface D20RollOptions extends D20RollConstructorOptions, Pick<D20RollChatOptions, "rollMode"> {}

interface D20RollContext {
  /**
   * Speaker data
   */
  speaker?: foundry.data.ChatMessageData["_source"]["speaker"];
}

interface D20RollChatOptions {
  /**
   * The template used to render the chat message.
   *
   * @defaultValue {@link D20RollPF.CHAT_TEMPLATE}
   */
  chatTemplate?: string;
  /**
   * Additional data passed to the chat message's content's {@link renderTemplate}.
   */
  chatTemplateData?: object;

  /**
   * The speaker of the chat message.
   *
   * @see {@link https://foundryvtt.com/api/interfaces/foundry.documents.types.ChatSpeakerData.html}
   */
  speaker?: {
    alias?: string;
  };

  /**
   * Whether no dice sound should be played when the chat message is created.
   *
   * @defaultValue `false`
   */
  noSound?: boolean;
  /**
   * The rollMode with which the chat message is created.
   *
   * @defaultValue `game.settings.get("core", "rollMode")`
   */
  rollMode?: string;
  /**
   * Whether a chat message should be created.
   *
   * @defaultValue `true`
   */
  create?: boolean;
  /**
   * Data used to create a link to a compendium entry in the chat message.
   */
  compendium?: { entry: string; type: string };
  /**
   * Data stored in the chat message's flags to allow for easier identification of the message's subject.
   */
  subject?: object;

  /**
   * List of notes to display along the chat card.
   */
  notes?: Record<string, Array<{ text: string; source?: string }>>;

  /**
   * Array of properties to later be added on chat card notes
   */
  properties?: Array<{ id: string; header: string; value?: Array<{ text: string; source?: string }> }>;
}

interface D20ActorRollOptions
  extends Pick<D20RollConstructorOptions, "flavor" | "bonus" | "staticRoll" | "action">,
    Pick<D20RollChatOptions, "noSound" | "compendium" | "rollMode" | "chatTemplateData" | "subject" | "speaker"> {
  /**
   * Data object the roll is evaluated against.
   *
   * @defaultValue `{}`
   */
  rollData?: object;
  /**
   * An array of strings from which the roll's formula is created.
   *
   * @defaultValue `[]`
   */
  parts?: string[];
  /**
   * The roll's d20 die (replacement), or the static result the d20 should have.
   *
   * @defaultValue `"1d20"`
   */
  dice?: string;
  /**
   * Bonus to the roll.
   */
  bonus?: string;
  /**
   * Whether a chat message should be created.
   *
   * @defaultValue `true`
   */
  chatMessage?: boolean;
  /**
   * Whether a user facing dialog should be shown.
   *
   * @defaultValue `true`
   */
  skipDialog?: boolean;

  /**
   * Additional data to add to the chat message.
   */
  messageData?: object;

  /**
   * Associated token if any.
   */
  token?: TokenDocument;
  /**
   * DC threshold
   */
  dc?: number;
  /**
   * Associated item
   */
  item?: Item;

  /**
   * Dialog form data from external source
   */
  formData?: pf1.dice.dialog.PromptFormData;
}

interface ActorRollOptions
  extends Omit<
    D20ActorRollOptions,
    "rollData" | "parts" | "subject" | "flavor" | "chatTemplateData" | "compendium" | "speaker"
  > {
  /**
   * Whether this is a maneuver and its id.
   */
  maneuver?: string | boolean | null;

  /**
   * Spell level
   */
  sl?: number;
}

declare module "./d20roll.mjs" {
  interface D20RollPF {
    /**
     * @hidden
     */
    constructor: typeof D20RollPF;
  }

  type D20RollResult = {
    /**
     * Resolved roll
     */
    roll: pf1.dice.D20RollPF;
    /**
     * Chat message instance or data for creating it.
     */
    message: pf1.documents.ChatMessagePF | object;
  };
}
