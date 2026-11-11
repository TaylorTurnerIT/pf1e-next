/**
 * PF1 System Hook Events
 *
 * This namespace contains hook events fired by the system, all of which are prefixed with `pf1` to distinguish them.
 *
 * Each hook contains a remark denoting whether it is called with [`Hooks.callAll`](https://foundryvtt.com/api/v10/classes/client.Hooks.html#callAll)
 * or [`Hooks.call`](https://foundryvtt.com/api/v10/classes/client.Hooks.html#callAll).
 * Only hooks that are called with `Hooks.call` can be stopped by returning `false` from the callback.
 *
 * @example Registering callback
 * ```javascript
 * Hooks.on("pf1.ready", () => {
 *   console.log("The system is now ready.");
 * });
 * ```
 * @example Stopping a process by returning `false`
 * ```javascript
 * Hooks.on("pf1.roll.skill.configure", () => {
 *   return false; // Cancel roll
 * });
 * ```
 * @module hookEvents
 */

export type Events = {
  /* ----- Initialization ----- */

  /**
   * System initialization complete.
   *
   * Fired when system finishes its `init` hook handling.
   *
   * Formerly: `pf1PostInit`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Initialization
   */
  "pf.init": () => void;

  /**
   * System setup complete
   *
   * Fired when system finishes its `setup` hook handling.
   *
   * Formerly: `pf1PostSetup`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Initialization
   */
  "pf1.setup": () => void;

  /**
   * A hook event fired by the system when it has finished its own `ready` phase.
   * As the system's `ready` hook is asynchronous, this is the only hook that guarantees that the system is ready.
   * The default `ready` hook includes no such guarantee.
   *
   * Formerly: `pf1PostReady`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Initialization
   */
  "pf1.ready": () => void;

  /**
   * System first launch
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Initialization
   */
  "pf1.nue.firstLaunch": () => void;

  /* ----- Action Use ----- */

  /**
   * Action use initialization
   *
   * A hook event fired by the system when an action is to be used.
   * This hook fires before any updates are applied to the actor/item, like ammo or spell slots, and before
   * any attacks are rolled.
   *
   * Formerly: `pf1CreateActionUse`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Action Use
   * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
   */
  "pf1.action.init": (actionUse: ActionUse) => void;

  /**
   * Configure action use
   *
   * @group Action Use
   */
  "pf1.action.configure": (actionUse: pf1.components.ActionUse) => void;

  /**
   * Configure area template and placement options before actual placement
   *
   * @group Action Use
   */
  "pf1.action.template.configure": (actionUse: pf1.components.ActionUse, templateData: object, placementOptions: object) => void;

  /**
   * Action use finished
   *
   * A hook event fired by the system when an action has been successfully used.
   * This hook fires after the action has been used and after any chat .
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Action Use
   */
  "pf1.action.finished": (actionUse: pf1.components.ActionUse) => void;

  /**
   * Configure action use
   *
   * A hook event fired by the system when an action is to be used.
   * This hook fires before any updates are applied to the actor/item, like ammo or spell slots and includes
   * all of the action's rolled attacks.
   *
   * Formerly: `pf1PreActionUse`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actions
   * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
   * @returns Explicitly return `false` to prevent the action from being used.
   */
  "pf1.action.configure": (actionUse: ActionUse) => boolean;

  /**
   * Configure action message handling
   *
   * A hook event fired by the system before action chat message is created.
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actions
   * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
   * @returns Explicitly return `false` to prevent the action chat card being displayed.
   */
  "pf1.action.message.configure": (actionUse: pf1.components.ActionUse) => boolean;

  /**
   * Configure attack roll
   *
   * Pre-attack roll hook fired before rolling an attack.
   *
   * Formerly: `pf1PreAttackRoll`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @param action - Action triggering the attack roll
   * @param config - Attack configuration
   * @param rollOptions - Options to be passed to D20RollPF
   * @param context - Additional mutable attack-roll context
   * @param context.rollData - Roll data
   * @param context.parts - Individual roll parts added to the formula
   * @param context.changes - The {@link pf1.models.components.Change Change}s applicable to this attack before they're reduced to the highest bonus of each type
   * @param context.options - Additional options passed to the attack roll
   */
  "pf1.action.attack.configure": (
    action: Action,
    config: object,
    rollOptions: object,
    context: {
      rollData: object;
      parts: string[];
      changes: Change[];
      options: object;
    },
  ) => void;

  /**
   * Attack roll
   *
   * Post attack roll hook fired after evaluating attack roll.
   *
   * Formerly: `pf1AttackRoll`
   *
   * @param {Action} action - Action that triggered the attack roll
   * @param {D20RollPF} roll - The attack roll
   * @param {object} config - Attack configuration
   */
  "pf1.action.attack": (
    action: Action,
    roll: D20RollPF,
    config: object,
    options: object,
  ) => void;

  /**
   * Configure damage roll
   *
   * Pre-damage roll hook fired before rolling damage.
   *
   * Formerly: `pf1PreDamageRoll`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @param action - Action triggering the damage roll
   * @param options - Additional options passed to the damage roll
   * @param context - Additional mutable damage-roll context
   * @param context.rollData - Roll data
   * @param context.parts - Individual DamageParts added to formula (only the first's `extra` is used)
   * @param context.changes - The Changes applicable to this damage roll before they're reduced to the highest bonus of each type
   */
  "pf1.action.damage.configure": (
    action: Action,
    options: object,
    context: {
      rollData: object;
      parts: DamagePart[];
      changes: Change[];
    },
  ) => void;

  /* ----- Applications ----- */

  /**
   * Token HUD quick action render.
   *
   * Formerly: `pf1RenderQuickActions`
   *
   * @group Applications
   * @param hud - Token HUD
   * @param token - Token placeable
   * @param template - HTML document fragment before being added to DOM.
   * @since PF1 v11
   */
  "pf1.hud.actions.render": (hud: TokenHUD, token: Token, template: DocumentFragment) => void;

  /**
   * Extended tooltip render hook just before tooltip is activated.
   *
   * Formerly: `renderPF1ExtendedTooltip`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Applications
   * @param sheet - Linked sheet
   * @param id - Tooltip ID
   * @param template - HTML document fragment providing live DOM to the tooltip.
   * @since PF1 v10
   */
  "pf1.app.tooltip.render": (sheet: pf1.applications.actor.abstract.ActorSheetPF, id: string, template: DocumentFragment) => void;

  /* ----- Links ----- */

  /**
   * A hook event fired by the system after an item link is created.
   *
   * Formerly: `pf1CreateItemLink`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Item Links
   * @param item - The item on which the link is being created.
   * @param link - The link being created.
   * @param context
   * @param context.kind - The kind of link being created.
   */
  "pf1.link.create": (
    item: pf1.documents.ItemPF,
    link: ItemLink,
    context: {
      kind: "children" | "charges" | "classAssociations" | "ammunition";
    },
  ) => void;

  /**
   * A hook event fired by the system after an item link is deleted.
   *
   * Formerly: `pf1DeleteItemLink`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Item Links
   * @param item - The item whose links data was changed.
   * @param link - Link data that was deleted.
   * @param context
   * @param context.kind - The type of the link that was deleted.
   */
  "pf1.link.delete": (
    item: pf1.documents.ItemPF,
    link: ItemLink,
    context: {
      kind: "children" | "charges" | "classAssociations" | "ammunition";
    },
  ) => void;

  /**
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} gains XP.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param app - XP distributor
   * @param actor - The actor who gained XP.
   * @param xp - An object containing a number that can be adjusted in callbacks.
   * @param xp.value - The amount of XP gained.
   */
  "pf1.combat.reward": (app: pf1.applications.ExperienceDistributor, actor: pf1.documents.ActorPF, xp: { value: number }) => void;

  /* ----- Enrichers ----- */

  /**
   * `@Apply` text enricher
   *
   * Formerly: `pf1ApplyEnricher`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Text Enrichers
   */
  "pf1.enricher.apply": (
    updateData: object,
    context: {
      actor: pf1.documents.ActorPF;
      dataset: object;
      existing: pf1.documents.ItemPF | null;
      message: pf1.documents.ChatMessagePF | null;
      rollData: object;
      event: PointerEvent;
      target: HTMLElement;
    },
  ) => void;

  /* ----- Dynamic ----- */

  /**
   * Register Registry
   *
   * A hook event fired by the system when a registry is initialized.
   * Substitute the `Registry` part of the hook name with the name of the registry,
   * for example `pf1.register.DamageTypes`.
   *
   * @see {@link pf1.registry}
   *
   * @see {@link pf1.registry.Registry.register Registry#register}
   * @see {@link pf1.registry.Registry.unregister Registry#unregister}
   * @example
   * ```js
   * Hooks.on("pf1.register.DamageTypes", (registry, model) => {
   *   registry.register("my-module", "bleed", {
   *     name: "Bleed",
   *     icon: "ra ra-droplet",
   *     color: "red",
   *     category: "misc",
   *   });
   * });
   * ```
   *
   * @remarks Called by {@link Hooks.callAll}
   * @abstract
   * @group Registry
   * @group Dynamic Hooks
   * @param registry - The registry that is initialized.
   */
  "pf1.register.Registry": <R extends pf1.registry.Registry = pf1.registry.Registry>(registry: R) => void;

  /* ----- Item ----- */

  /**
   * Configure item card
   *
   * A hook event fired by the system when an item's chat card is to be displayed.
   *
   * Formerly: `pf1DisplayCard`
   *
   * @see {@link pf1.documents.ItemPF.displayCard ItemPF#displayCard}
   * @remarks Called by {@link Hooks.call}
   * @group Item
   * @param item - The item whose chat card is being displayed.
   * @param data - Data related to the item's use.
   * @param data.template - The path of the template used to render the chat card
   * @param data.templateData - The data to be passed to the {@link foundry.utils.renderTemplate} call.
   * @param data.msgData - The data passed to {@link ChatMessage.create} (excluding `content` from the rendered template)
   * @returns Explicitly return `false` to prevent the item's chat card from being displayed.
   */
  "pf1.item.card.configure": (
    item: pf1.documents.ItemPF,
    data: {
      template: string;
      templateData: object;
      msgData: object;
    },
  ) => boolean;

  /**
   * A hook event fired by the system when the level of an item is changed.
   *
   * Formerly: `pf1ClassLevelChange`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Item
   * @param item - The item whose level is being changed.
   * @param change
   * @param change.previous - The prior level of the item.
   * @param change.new - The new level of the item.
   */
  "pf1.item.level": (
    item: pf1.documents.ItemPF,
    change: {
      previous: number;
      new: number;
    },
  ) => void;

  /**
   * Item enabled toggle
   *
   * This is also fired when an item with its `active` state already set to `true` is added to an actor.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param item - The buff whose active state has changed.
   * @param state - The new state of the item.
   */
  "pf1.item.toggle": (item: pf1.documents.ItemPF, state: boolean) => void;

  /* ----- Party ----- */

  /**
   * Party rest hook fired just before the configuration is used to rest the actors and pass time.
   *
   * Formerly: `pf1PrePartyRest`
   *
   * @group Party
   * @param {object} config - Rest configuration object
   * @returns Return `false` to prevent party resting.
   */
  "pf1.party.rest.configure": (config: object) => void;

  /**
   * Party rest hook fired after all actors have rested and time has been passed.
   *
   * Formerly: `pf1PartyRest`
   *
   * @group Party
   * @param {object} config - Rest configuration object
   */
  "pf1.party.rest.finished": (config: object) => void;

  /* ----- Roll Data ----- */

  /**
   * A hook event fired by the system when roll data is created.
   * The hook is fired at the end of the system's roll data creation process.
   *
   * @see {@link pf1.documents.ActorPF.getRollData ActorPF#getRollData}
   * @see {@link pf1.documents.ItemPF.getRollData ItemPF#getRollData}
   * @see {@link pf1.models.item.BaseItemModel#getRollData BaseItemModel#getRollData}
   * @see {@link pf1.components.Action.getRollData ItemAction#getRollData}
   * @remarks Called by {@link Hooks.callAll}
   * @group Roll Data
   * @param document - The document or component whose roll data is to be created.
   * @param data - The created roll data that can be modified.
   */
  "pf1.rollData": (document: pf1.documents.ActorPF | pf1.documents.ItemPF | pf1.models.components.Action, data: object) => void;

  /**
   * A hook event fired by the system when message roll data is created.
   * The hook is fired at the end of the system's message roll data creation process.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Roll Data
   * @param message - The chat message the roll data was derived from.
   * @param data - The roll data that can be modified.
   */
  "pf1.message.rollData": (message: pf1.documents.ChatMessagePF, data: Record<string, unknown>) => void;

  /* ----- Changes ----- */

  /**
   * Get Change Targets
   *
   * A hook event fired by the system when the system determines which data fields a change target should affect.
   *
   * This is called for every {@link pf1.models.components.Change Change} on every actor for every data preparation,
   * so callbacks should be efficient.
   *
   * Formerly: `pf1GetChangeFlat`
   *
   * @example Adding a (weird) Change that increases an actor's gold
   * ```js
   * // Add a change target
   * Hooks.once("init", () => {
   *   CONFIG.PF1.buffTargets.gp = {
   *     label: "Gold Pieces",
   *     category: "misc",
   *   };
   * });
   * // Define the correct data field for the change to target
   * Hooks.on("pf1.change.targets", (target, result, context) => {
   *   if (target === "gp") {
   *     result.push("system.currency.gp");
   *   }
   * });
   * ```
   * @remarks Called by {@link Hooks.callAll}
   * @group Changes
   * @param target - The change target as per the change's `target` property,
   *   see {@link pf1.models.components.Change.target Change#target} and {@link pf1.config.buffTargets change targets}.
   * @param result - An array of target data fields.
   * @param context
   * @param context.type - The change type as per the change's `modifier` property,
   *   see {@link pf1.models.components.Change.type Change#type}.
   * @param context.value - The numerical change value, if any.
   * @param context.actor - The actor the change is being applied to.
   */
  "pf1.change.targets": (
    target: BuffTarget | (string & {}),
    result: string[],
    context: {
      actor: pf1.documents.ActorPF;
      type?: ModifierType;
      value: number | undefined;
    },
  ) => void;

  /**
   * A hook event fired by the system when an actor's data is prepared and the system adds inherent/default Changes.
   *
   * Formerly: `pf1AddDefaultChanges`
   *
   * @example Adding a default Change that increases every actor's strength
   * ```js
   * Hooks.on("pf1.change.defaults", (actor, changes) => {
   *   changes.push(
   *     new pf1.models.components.Change({
   *       target: "str",
   *       formula: "2",
   *     })
   *   );
   * });
   * ```
   * @remarks Called by {@link Hooks.callAll}
   * @group Changes
   * @param actor - The actor whose data is being prepared.
   * @param changes - An array of default changes to be applied to the actor.
   */
  "pf1.change.defaults": (actor: pf1.documents.ActorPF, changes: pf1.models.components.Change[]) => void;

  /* ----- Migration ----- */

  /**
   * Migration start
   *
   * A hook event fired by the system when it starts large scale migration.
   *
   * Formerly: `pf1MigrationStarted`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Migration
   */
  "pf1.migration.start": ({ scope: string }) => void;

  /**
   * Migration finished
   *
   * A hook event fired by the system when it has finished large scale migration.
   *
   * Formerly: `pf1MigrationFinished`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Migration
   */
  "pf1.migration.finished": ({ scope: string }) => void;

  /* ----- Rolls ----- */

  /**
   * A hook event fired by the system when an {@link ActorPF} is preparing to roll a skill.
   *
   * Formerly: `pf1PreActorRollSkill`
   *
   * @remarks Called by {@link Hooks.call} before the skill roll dialog is shown.
   * @group Actor Rolls
   * @param actor - The actor rolling a skill
   * @param skill - The ID of the skill being rolled
   * @param options - Initial options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling the skill.
   */
  "pf1.roll.skill.configure": (actor: pf1.documents.ActorPF, skill: string, options: pf1.dice.D20RollOptions) => boolean;

  /**
   * A hook event fired by the system after a skill roll's dialog choices have been resolved.
   *
   * This hook fires before skill changes are reduced to the highest bonus of each type.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling a skill
   * @param skill - The ID of the skill being rolled
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The {@link pf1.models.components.Change Change}s applicable to this skill before reduction
   */
  "pf1.roll.skill.changes": (
    actor: pf1.documents.ActorPF,
    skill: string,
    options: pf1.dice.D20RollOptions,
    changes: Change[],
  ) => void;

  /**
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled a skill.
   *
   * Formerly: `pf1ActorRollSkill`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled a skill
   * @param skill - The ID of the skill that was rolled
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.skill": (
    actor: pf1.documents.ActorPF,
    skill: string,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls a save.
   *
   * Formerly: `pf1PreActorRollSave`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Rolls
   * @param actor - The actor rolling a save
   * @param save - The key of the save being rolled
   * @param options - Additional options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling the save.
   */
  "pf1.roll.save.configure": (
    actor: pf1.documents.ActorPF,
    save: SaveId,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * A hook event fired after a save roll's dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Rolls
   * @param actor - The actor rolling a save
   * @param save - The key of the save being rolled
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The {@link pf1.models.components.Change Change}s applicable to this save before reduction
   */
  "pf1.roll.save.changes": (
    actor: pf1.documents.ActorPF,
    save: SaveId,
    options: pf1.dice.D20RollOptions,
    changes: Change[],
  ) => void;

  /**
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled a save.
   *
   * Formerly: `pf1ActorRollSave`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Rolls
   * @param actor - The actor who rolled a save
   * @param save - The key of the save that was rolled
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.save": (
    actor: pf1.documents.ActorPF,
    save: SaveId,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * Configure ability roll
   *
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls an ability check.
   *
   * Formerly: `pf1PreActorRollAbility`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actor Rolls
   * @param actor - The actor rolling an ability check
   * @param ability - The key of the ability being rolled
   * @param options - Additional options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling the ability check.
   */
  "pf1.roll.ability.configure": (
    actor: pf1.documents.ActorPF,
    ability: string,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * A hook event fired after an ability roll's dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling an ability check
   * @param ability - The key of the ability being rolled
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The {@link pf1.models.components.Change Change}s applicable to this ability check before reduction
   */
  "pf1.roll.ability.changes": (
    actor: pf1.documents.ActorPF,
    ability: string,
    options: pf1.dice.D20RollOptions,
    changes: Change[],
  ) => void;

  /**
   * Ability roll
   *
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled an ability check.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled an ability check
   * @param ability - The key of the ability that was rolled
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.ability": (
    actor: pf1.documents.ActorPF,
    ability: string,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls a caster level check.
   *
   * Formerly: `pf1PreActorRollCl`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actor Rolls
   * @param actor - The actor rolling a caster level check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose caster level is rolled
   * @param options - Additional options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling the caster level check.
   */
  "pf1.roll.cl.configure": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * A hook event fired after a caster level roll's dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling a caster level check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose caster level is rolled
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The {@link pf1.models.components.Change Change}s applicable to this caster level check before reduction
   */
  "pf1.roll.cl.changes": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    options: pf1.dice.D20RollOptions,
    changes: pf1.models.components.Change[],
  ) => void;

  /**
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled a caster level check.
   *
   * Formerly: `pf1ActorRollCl`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled a caster level check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose caster level was rolled
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.cl": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * Configure concentration roll
   *
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls a concentration check.
   *
   * Formerly: `pf1PreActorRollConcentration`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actor Rolls
   * @param actor - The actor rolling a concentration check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose concentration is rolled
   * @param options - Additional options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling the concentration check.
   */
  "pf1.roll.concentration.configure": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * A hook event fired after a concentration roll's dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling a concentration check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose concentration is rolled
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The {@link pf1.models.components.Change Change}s applicable to this concentration check before reduction
   */
  "pf1.roll.concentration.changes": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    options: pf1.dice.D20RollOptions,
    changes: pf1.models.components.Change[],
  ) => void;

  /**
   * Concentration roll
   *
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled a concentration check.
   *
   * Formerly: `pf1ActorRollConcentration`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled a concentration check
   * @param profile - The {@link pf1.models.item.SpellcastingModel} whose concentration was rolled
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.concentration": (
    actor: pf1.documents.ActorPF,
    profile: pf1.models.item.SpellcastingModel,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * Configure BAB roll
   *
   * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls their BAB.
   *
   * Formerly: `pf1PreActorRollBab`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actor Rolls
   * @param actor - The actor rolling their BAB
   * @param options - Additional options for the roll
   * @returns Explicitly return `false` to prevent the actor from rolling their BAB.
   */
  "pf1.roll.bab.configure": (
    actor: pf1.documents.ActorPF,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * Configure BAB changes.
   *
   * A hook event fired after the BAB roll dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling their BAB
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The BAB {@link pf1.models.components.Change Change}s before reduction
   */
  "pf1.roll.bab.changes": (
    actor: pf1.documents.ActorPF,
    options: pf1.dice.D20RollOptions,
    changes: Change[],
  ) => void;

  /**
   * BAB roll
   *
   * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled their BAB.
   *
   * Formerly: `pf1ActorRollBab`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled their BAB
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.bab": (
    actor: pf1.documents.ActorPF,
    result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
  ) => void;

  /**
   * Configure initiative roll
   *
   * Formerly: `pf1PreActorRollInitiative`
   *
   * @remarks Called by {@link Hooks.call}
   * @group Actor Rolls
   * @param actor - The actor rolling initiative
   * @param options - Roll options
   * @returns Explicitly return `false` to prevent the initiative roll.
   */
  "pf1.roll.initiative.configure": (
    actor: pf1.documents.ActorPF,
    options: pf1.dice.D20RollOptions,
  ) => boolean;

  /**
   * A hook event fired after an initiative roll's dialog choices are resolved and before its changes are reduced.
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor rolling initiative
   * @param options - Roll options, including `formData` when a dialog was used
   * @param changes - The active initiative {@link pf1.models.components.Change Change}s before reduction
   */
  "pf1.roll.initiative.changes": (
    actor: pf1.documents.ActorPF,
    options: pf1.dice.D20RollOptions,
    changes: Change[],
  ) => void;

  /**
   * Initiative roll
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor Rolls
   * @param actor - The actor who rolled their BAB
   * @param result - Result from {@link pf1.dice.d20Roll()}.
   */
  "pf1.roll.initiative": (actor: pf1.documents.ActorPF, result: object) => void;

  /* ---- Misc ----- */

  /**
   * Configure rest
   *
   * A hook event fired by the system when an actor's {@link pf1.documents.ActorPF.performRest} is called.
   *
   * Formerly: `pf1PreActorRest`
   *
   * @see {@link pf1.documents.ActorPF.performRest ActorPF#performRest}
   * @remarks Called by {@link Hooks.call}
   * @group Actor
   * @param actor - The actor who is resting.
   * @param restOptions - The options passed to the method's call.
   *   Mutating this data will not affect the system's calculations, as they are finished when this hook is fired.
   *   This data can be used to base different rest calculations on, however.
   * @param operations - Database operations
   * @returns Explicitly return `false` to prevent the actor from resting.
   */
  "pf1.rest.configure": (
    actor: pf1.documents.ActorPF,
    restOptions: pf1.documents.ActorRestOptions,
    operations: Array<object>,
  ) => boolean;

  /**
   * Actor rested
   *
   * A hook event fired by the system after an actor has rested.
   *
   * Formerly: `pf1ActorRest`
   *
   * @see {@link pf1.documents.ActorPF.performRest ActorPF#performRest}
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param actor - The actor who has rested.
   * @param restOptions - The options passed to the method's call.
   *   Mutating this data will not affect the system's calculations, as they are finished when this hook is fired.
   *   This data can be used to base different rest calculations on, however.
   * @param operations - Update operations performed.
   */
  "pf1.rest": (
    actor: pf1.documents.ActorPF,
    restOptions: pf1.documents.ActorRestOptions,
    operations: Array<object>,
  ) => void;

  /**
   * Configure damage application
   *
   * A hook fired just before apply damage starts processing the provided information.
   *
   * Formerly: `pf1ApplyDamage`
   *
   * @remarks
   * - The damage value is passed as part of the options (which preferably remains unmodified by handlers)
   */
  "pf1.damage.configure": (actor: pf1.documents.ActorPF, options: ApplyDamageOptions) => void;

  /**
   * Per-target options from apply damage dialog to be passed to {@link pf1.documents.ActorPF#applyDamage} fucntion.
   *
   * Called just before the apply damage dialog passes
   *
   * Formerly: `pf1ApplyDamageTargetOptions`
   *
   * @remarks
   * - Only actor part of the target object is guaranteed to be there.
   */
  "pf1.damage.target.configure": (
    app: pf1.applications.ApplyDamage,
    target: object,
    options: ApplyDamageOptions,
  ) => void;

  /**
   * Hook event fired when turns are skipped in combat.
   *
   * Formerly: `pf1CombatTurnSkip`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Combat
   * @param combat - Relevant combat instance
   * @param skipped - Set of combatants whose turn was passed over.
   * @param context - Combat update context object.
   */
  "pf1.combat.turnSkip": (combat: pf1.documents.CombatPF, skipped: Set<pf1.documents.CombatantPF>, context: object) => void;

  /**
   * A hook event fired by the system when one or more of an actor's conditions have changed.
   * The `conditions` object can be found in `actor.system.conditions`.
   *
   * Formerly: `pf1ToggleActorCondition`
   *
   * @see {@link pf1.registry.conditions conditions}
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param actor - The actor whose conditions have changed.
   * @param condition - The name of the condition that has changed as per `CONFIG.PF1.conditionTypes`.
   * @param state - The new state of the condition.
   */
  "pf1.condition": (
    actor: pf1.documents.ActorPF,
    condition: keyof typeof pf1.config.conditionTypes | (string & {}), // string & {} prevents the enum strings from disappearing into string
    state: boolean,
  ) => void;

  /**
   * Token floater text configuration
   *
   * Allows altering scrolling text rendered for health changes.
   *
   * Formerly: `pf1HealthDeltaRender`
   *
   * @remarks
   * - Return false to prevent the message from being rendered.
   *
   * @param actor - Actor
   * @param options - Options, not all options are valid for modifiation
   * @param textOptions - Options as passed to `createScrollingText(..., ..., options)`
   * @since PF1 v11
   */
  "pf1.token.text.configure": (
    actor: pf1.documents.ActorPF,
    options: object,
    textOptions: object,
  ) => void;

  /* ----- Actor Preparation ----- */

  /**
   * Prepare Base Data for Actor
   *
   * A hook event fired by the system when an {@link pf1.documents.ActorPF}'s base data is prepared.
   *
   * Formerly: `pf1PrepareBaseActorData`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param actor - The actor whose data is prepared.
   */
  "pf1.actor.prepareBaseData": (actor: pf1.documents.ActorPF) => void;

  /**
   * Prepare Derived Data for Actor
   *
   * A hook event fired by the system when an {@link pf1.documents.ActorPF}'s derived data is prepared.
   *
   * Formerly: `pf1PrepareDerivedActorData`
   *
   * @remarks Called by {@link Hooks.callAll}
   * @group Actor
   * @param actor - The actor whose data is prepared.
   */
  "pf1.actor.prepareDerivedData": (actor: pf1.documents.ActorPF) => void;

  /* ----- D20 Roll ----- */

  /**
   * Configure d20 roll
   *
   * A hook event fired by the system when a {@link pf1.dice.d20Roll} is rolled. Primarily used by actor non-attack rolls (e.g. skills, attributes, etc).
   *
   * Formerly: `pf1PreD20Roll`
   *
   * @remarks Called by {@link Hooks.call}
   * @group D20 Rolls
   * @param roll - The roll object, before it's evaluated
   * @param options - Options used to create the roll
   * @returns Explicitly return `false` to prevent the roll.
   */
  "pf1.roll.d20.configure": (roll: D20RollPF, options: Partial<pf1.dice.D20RollOptions>) => boolean;
};

interface DamagePart {
  /** The base damage formula */
  base: string;
  /** The damage types for the damage */
  damageType: { custom: string; values: string[] };
  /** Extra damage parts, used only by the first damage part instance in the array (e.g. `5[bonus damage]`) */
  extra: string[];
  /** Type type of damage */
  type: "crit" | "nonCrit" | "normal";
}

interface ItemLink {
  /** The unique ID of this link */
  id: string;
  dataType: string;
  /** The displayed name of this link */
  name: string;
  /** The path to the image of this link */
  img: string;
  /** The index at which this link is displayed */
  _index: number;
  /** The level at which the feature linked by this class association is gained. */
  level?: number;
}
