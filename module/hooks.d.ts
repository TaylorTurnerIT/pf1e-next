/**
 * This namespace contains hook events fired by the system.
 * All hooks introduced by the system are prefixed with `pf1` to namespace them.
 * Each hook contains a remark denoting whether it is called with [`Hooks.callAll`](https://foundryvtt.com/api/v10/classes/client.Hooks.html#callAll)
 * or [`Hooks.call`](https://foundryvtt.com/api/v10/classes/client.Hooks.html#callAll).
 * Only hooks that are called with `Hooks.call` can be stopped by returning `false` from the callback.
 *
 * @example Registering callback
 * ```javascript
 * Hooks.on("pf1PostReady", () => {
 *   console.log("The system is now ready.");
 * });
 * ```
 * @example Stopping a process by returning `false`
 * ```javascript
 * Hooks.on("pf1PreActorRollSkill", () => {
 *  return false; // No chat message will be posted
 * });
 * ```
 * @module hookEvents
 */
import { ActorPF } from "@root/documents/actor.mjs";
import { ItemPF } from "@root/documents/item.mjs";
import { ContainerSheetPF } from "./applications/item/container-sheet.mjs";
import { Action } from "@models/components/action.mjs";
import { Change } from "@models/components/change.mjs";
import { ActionUse } from "@root/components/action-use.mjs";

declare global {
  namespace Hooks {
    interface StaticCallbacks {
      // ------------------------- //
      //      Initialization       //
      // ------------------------- //
      /**
       * A hook event fired by the system when it has finished its own `init` phase.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Initialization
       */
      pf1PostInit: () => void;

      /**
       * A hook event fired by the system when it has finished its own `setup` phase.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Initialization
       */
      pf1PostSetup: () => void;

      /**
       * A hook event fired by the system when it has finished its own `ready` phase.
       * As the system's `ready` hook is asynchronous, this is the only hook that guarantees that the system is ready.
       * The default `ready` hook includes no such guarantee.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Initialization
       */
      pf1PostReady: () => void;

      // ------------------------- //
      //           Actor           //
      // ------------------------- //
      /**
       * A hook event fired by the system when one or more of an actor's conditions have changed.
       * The `conditions` object can be found in `actor.system.conditions`.
       *
       * @see {@link pf1.registry.conditions conditions}
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor whose conditions have changed.
       * @param condition - The name of the condition that has changed as per `CONFIG.PF1.conditionTypes`.
       * @param state - The new state of the condition.
       */
      pf1ToggleActorCondition: (
        actor: pf1.documents.ActorPF,
        condition: keyof typeof pf1.config.conditionTypes | (string & {}), // string & {} prevents the enum strings from disappearing into string
        state: boolean,
      ) => void;

      /**
       * A hook event fired by the system when {@link pf1.models.item.BuffModel#active} has changed in an item embedded
       * in an actor has changed.
       *
       * This is also fired when a buff with its `active` state already set to `true` is added to an actor.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor whose buff's active state has changed.
       * @param item - The buff whose active state has changed.
       * @param state - The new state of the buff.
       */
      pf1ToggleActorBuff: (actor: pf1.documents.ActorPF, item: pf1.documents.ItemPF<pf1.models.item.BuffModel>, state: boolean) => void;

      /**
       * Extended tooltip render hook just before tooltip is activated.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Sheet
       * @param sheet - Linked sheet
       * @param id - Tooltip ID
       * @param template - HTML document fragment providing live DOM to the tooltip.
       * @since PF1 v10
       */
      renderPF1ExtendedTooltip: (sheet: pf1.applications.actor.abstract.ActorSheetPF, id: string, template: DocumentFragment) => void;

      /**
       * Token HUD quick action render.
       *
       * @param hud - Token HUD
       * @param token - Token placeable
       * @param template - HTML document fragment before being added to DOM.
       * @since PF1 v11
       */
      pf1RenderQuickActions: (hud: TokenHUD, token: Token, template: DocumentFragment) => void;

      /**
       * Health Delta render hook
       *
       * Allows altering scrolling text rendered for health changes.
       *
       * @remarks
       * - Return false to prevent the message from being rendered.
       *
       * @param actor - Actor
       * @param options - Options, not all options are valid for modifiation
       * @param textOptions - Options as passed to `createScrollingText(..., ..., options)`
       * @since PF1 v11
       */
      pf1HealthDeltaRender: (actor: pf1.documents.ActorPF, options: object, textOptions: object) => void;

      /**
       * A hook event fired by the system when an {@link pf1.documents.ActorPF} gains XP.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor who gained XP.
       * @param xp - An object containing a number that can be adjusted in callbacks.
       * @param xp.value - The amount of XP gained.
       */
      pf1GainXp: (actor: pf1.documents.ActorPF, xp: { value: number }) => void;

      /**
       * A hook event fired by the system when an {@link pf1.documents.ActorPF}'s base data is prepared.
       * This happens whenever an actor is updated, and the preparation process is expected to be synchronous.
       * Data added or mutated asynchronously might not be factored in at all.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor whose data is prepared.
       */
      pf1PrepareBaseActorData: (actor: pf1.documents.ActorPF) => void;

      /**
       * A hook event fired by the system when an {@link pf1.documents.ActorPF}'s derived data is prepared.
       * This happens whenever an actor is updated, and the preparation process is expected to be synchronous.
       * Data added or mutated asynchronously might not be factored in at all.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor whose data is prepared.
       */
      pf1PrepareDerivedActorData: (actor: pf1.documents.ActorPF) => void;

      /**
       * A hook event fired by the system when an actor's {@link pf1.documents.ActorPF.performRest} is called.
       *
       * @see {@link pf1.documents.ActorPF.performRest ActorPF#performRest}
       * @remarks Called by {@link Hooks.call}
       * @group Actor
       * @param actor - The actor who is resting.
       * @param restOptions - The options passed to the method's call.
       *   Mutating this data will not affect the system's calculations, as they are finished when this hook is fired.
       *   This data can be used to base different rest calculations on, however.
       * @param updateData - The data the resting actor will be updated with.
       *   This data object can be mutated to affect the update (e.g. the number of hit points).
       * @param itemUpdates - An array of item updates to be applied to the resting actor.
       *   This array can be mutated to affect the update (e.g. which item's uses are restored).
       * @returns Explicitly return `false` to prevent the actor from resting.
       */
      pf1PreActorRest: (
        actor: pf1.documents.ActorPF,
        restOptions: pf1.documents.ActorRestOptions,
        updateData: Record<string, unknown>,
        itemUpdates: Record<string, unknown>[],
      ) => boolean;

      /**
       * A hook event fired by the system after an actor has rested.
       *
       * @see {@link pf1.documents.ActorPF.performRest ActorPF#performRest}
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor
       * @param actor - The actor who has rested.
       * @param restOptions - The options passed to the method's call.
       *   Mutating this data will not affect the system's calculations, as they are finished when this hook is fired.
       *   This data can be used to base different rest calculations on, however.
       * @param updateData - The data the resting actor was updated with.
       * @param itemUpdates - An array of item updates applied to the resting actor.
       */
      pf1ActorRest: (
        actor: pf1.documents.ActorPF,
        restOptions: pf1.documents.ActorRestOptions,
        updateData: Record<string, unknown>,
        itemUpdates: Record<string, unknown>[],
      ) => void;

      /**
       * Pre-apply damage
       *
       * A hook fired just before apply damage starts processing the provided information.
       *
       * @remarks
       * - The damage value is passed as part of the options (which preferably remains unmodified by handlers)
       */
      pf1ApplyDamage: (actor: pf1.documents.ActorPF, options: ApplyDamageOptions) => void;

      /**
       * Per-target options from apply damage dialog to be passed to {@link pf1.documents.ActorPF#applyDamage} fucntion.
       *
       * Called just before the apply damage dialog passes
       *
       * @remarks
       * - Only actor part of the target object is guaranteed to be there.
       */
      pf1ApplyDamageTargetOptions: (
        app: pf1.applications.ApplyDamage,
        target: object,
        options: ApplyDamageOptions,
      ) => void;

      // ------------------------- //
      //        Actor Rolls        //
      // ------------------------  //
      /**
       * A hook event fired by the system when an {@link ActorPF} rolls a skill.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling a skill
       * @param options - Additional options for the roll
       * @param skill - The ID of the skill being rolled
       * @returns Explicitly return `false` to prevent the actor from rolling the skill.
       */
      pf1PreActorRollSkill: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions, skill: string) => boolean;

      /**
       * A hook event fired by the system after an {@link pf1.documents.ActorPF} rolled a skill.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled a skill
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       * @param skill - The ID of the skill that was rolled
       */
      pf1ActorRollSkill: (actor: pf1.documents.ActorPF, result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>, skill: string) => void;

      /**
       * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls their BAB.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling their BAB
       * @param options - Additional options for the roll
       * @returns Explicitly return `false` to prevent the actor from rolling their BAB.
       */
      pf1PreActorRollBab: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions) => boolean;

      /**
       * A hook event fired by the system after an {@link ActorPF} rolled their BAB.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled their BAB
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       */
      pf1ActorRollBab: (actor: pf1.documents.ActorPF, result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>) => void;

      /**
       * A hook event fired by the system when an {@link ActorPF} rolls a caster level check.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling a caster level check
       * @param options - Additional options for the roll
       * @param spellbook - The key of the spellbook whose caster level is rolled
       * @returns Explicitly return `false` to prevent the actor from rolling the caster level check.
       */
      pf1PreActorRollCl: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions, spellbook: string) => boolean;

      /**
       * A hook event fired by the system after an {@link ActorPF} rolled a caster level check.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled a caster level check
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       * @param spellbook - The key of the spellbook whose caster level was rolled
       */
      pf1ActorRollCl: (actor: pf1.documents.ActorPF, result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>, spellbook: string) => void;

      /**
       * A hook event fired by the system when an {@link pf1.documents.ActorPF} rolls a concentration check.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling a concentration check
       * @param options - Additional options for the roll
       * @param spellbook - The key of the spellbook whose concentration is rolled
       * @returns Explicitly return `false` to prevent the actor from rolling the concentration check.
       */
      pf1PreActorRollConcentration: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions, spellbook: string) => boolean;

      /**
       * A hook event fired by the system after an {@link ActorPF} rolled a concentration check.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled a concentration check
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       * @param spellbook - The key of the spellbook whose concentration was rolled
       */
      pf1ActorRollConcentration: (
        actor: pf1.documents.ActorPF,
        result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
        spellbook: string,
      ) => void;

      /**
       * A hook event fired by the system when an {@link ActorPF} rolls a save.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling a save
       * @param options - Additional options for the roll
       * @param save - The key of the save being rolled
       * @returns Explicitly return `false` to prevent the actor from rolling the save.
       */
      pf1PreActorRollSave: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions, save: "fort" | "ref" | "will") => boolean;

      /**
       * A hook event fired by the system after an {@link ActorPF} rolled a save.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled a save
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       * @param save - The key of the save that was rolled
       */
      pf1ActorRollSave: (
        actor: pf1.documents.ActorPF,
        result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
        save: "fort" | "ref" | "will",
      ) => void;

      /**
       * A hook event fired by the system when an {@link ActorPF} rolls an ability check.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actor Rolls
       * @param actor - The actor rolling an ability check
       * @param options - Additional options for the roll
       * @param ability - The key of the ability being rolled
       * @returns Explicitly return `false` to prevent the actor from rolling the ability check.
       */
      pf1PreActorRollAbility: (actor: pf1.documents.ActorPF, options: pf1.dice.D20RollOptions, ability: string) => boolean;

      /**
       * A hook event fired by the system after an {@link ActorPF} rolled an ability check.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actor Rolls
       * @param actor - The actor who rolled an ability check
       * @param result - Result from {@link pf1.dice.d20Roll()}.
       * @param ability - The key of the ability that was rolled
       */
      pf1ActorRollAbility: (
        actor: pf1.documents.ActorPF,
        result: Awaited<ReturnType<typeof pf1.dice.d20Roll>>,
        ability: string,
      ) => void;

      // ------------------------- //
      //            Item           //
      // ------------------------  //
      /**
       * A hook event fired by the system when the level of a class item is changed.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Item
       * @param actor - The actor whose class item's level is being changed.
       * @param classItem - The class item whose level is being changed.
       * @param currentLevel - The current level of the class item.
       * @param newLevel - The new level of the class item.
       */
      pf1ClassLevelChange: (
        actor: pf1.documents.ActorPF,
        classItem: pf1.documents.ItemPF<pf1.models.item.ClassModel>,
        currentLevel: number,
        newLevel: number,
      ) => void;

      /**
       * A hook event fired by the system when an item's chat card is to be displayed.
       *
       * @see {@link pf1.documents.ItemPF.displayCard ItemPF#displayCard}
       * @remarks Called by {@link Hooks.call}
       * @group Item
       * @param item - The item whose chat card is being displayed.
       * @param data - Data related to the item's use.
       * @returns Explicitly return `false` to prevent the item's chat card from being displayed.
       */
      pf1DisplayCard: (
        item: pf1.documents.ItemPF,
        data: {
          /** The path of the template used to render the chat card */
          template: string;
          /**
           * The data to be passed to the {@link foundry.utils.renderTemplate} call.
           * The contents of this object can change unexpectedly, as each change to the system's chat card template
           * or item data will affect it.
           */
          templateData: Record<string, unknown>;
          /** The data passed to {@link ChatMessage.create} (excluding `content` from the rendered template) */
          msgData: Record<string, unknown>;
        },
      ) => boolean;

      // ------------------------- //
      //          Actions          //
      // ------------------------- //
      /**
       * A hook event fired by the system when an action is to be used.
       * This hook fires before any updates are applied to the actor/item, like ammo or spell slots, and before
       * any attacks are rolled.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actions
       * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
       */
      pf1CreateActionUse: (actionUse: ActionUse) => void;

      /**
       * A hook event fired by the system when an action is to be used.
       * This hook fires before any updates are applied to the actor/item, like ammo or spell slots and includes
       * all of the action's rolled attacks.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actions
       * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
       * @returns Explicitly return `false` to prevent the action from being used.
       */
      pf1PreActionUse: (actionUse: ActionUse) => boolean;

      /**
       * A hook event fired by the system when an action is used, before the chat message is created.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Actions
       * @param actionUse - The {@link ActionUse} instance containing all data relevant to the action use.
       * @returns Explicitly return `false` to prevent the action's usage chat card being displayed.
       */
      pf1PreDisplayActionUse: (actionUse: pf1.components.ActionUse) => boolean;

      /**
       * A hook event fired by the system when an action has been successfully used.
       * This hook fires after the action has been used and after any chat .
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Actions
       * @param actionUse - The {@link pf1.components.ActionUse} instance containing all data relevant to the action use.
       * @param chatMessage - The {@link pf1.documents.ChatMessagePF | null} created by using the action, or null if no message was created.
       */
      pf1PostActionUse: (actionUse: pf1.components.ActionUse, chatMessage: pf1.documents.ChatMessagePF | null) => void;

      /**
       * Pre-attack roll hook fired before rolling an attack.
       *
       * @param action - Action triggering the attack roll
       * @param config - Attack configuration
       * @param rollData - Roll data
       * @param rollOptions - Options to be passed to D20RollPF
       * @param parts - Individual Roll parts added to formula
       * @param changes - The {@link pf1.models.components.Change Change}s applicable to this attack before they're reduced to the highest bonus of each type
       */
      pf1PreAttackRoll: (
        action: Action,
        config: object,
        rollData: object,
        rollOptions: object,
        parts: string[],
        changes: Change[],
      ) => void;

      /**
       * Post attack roll hook fired after evaluating attack roll.
       *
       * @param {Action} action - Action that triggered the attack roll
       * @param {D20RollPF} roll - The attack roll
       * @param {object} config - Attack configuration
       */
      pf1AttackRoll: (action: Action, roll: D20RollPF, context: object) => void;

      /**
       * Pre-attack roll hook fired before rolling an attack.
       *
       * @param action - Action triggering the attack roll
       * @param rollData - Roll data
       * @param parts - Individual DamageParts added to formula (only the first's `extra` is used)
       * @param changes - The Changes applicable to this attack before they're reduced to the highest bonus of each type
       */
      pf1PreDamageRoll: (action: Action, rollData: object, parts: DamagePart[], changes: Change[]) => void;

      // ------------------------- //
      //          Changes          //
      // ------------------------- //
      /**
       * A hook event fired by the system when the system determines which data fields a change target should affect,
       * i.e. flattens the change target to target data fields.
       * This is called for every {@link pf1.models.components.Change Change} on every actor for every data preparation,
       * so callbacks should be efficient.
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
       * Hooks.on("pf1GetChangeFlat", (result, target, modifierType, value, actor) => {
       *   if (target === "gp") {
       *     result.push("system.currency.gp");
       *   }
       * });
       * ```
       * @remarks Called by {@link Hooks.callAll}
       * @group Changes
       * @param result - An array of target data fields.
       * @param target - The change target as per the change's `target` property,
       *   see {@link pf1.models.components.Change.target Change#target} and {@link pf1.config.buffTargets change targets}.
       * @param modifierType - The change type as per the change's `modifier` property,
       *   see {@link pf1.models.components.Change.type Change#type} and {@link pf1.config.bonusTypes change types}.
       * @param value - The numerical change value, if any.
       * @param actor - The actor the change is being applied to.
       */
      pf1GetChangeFlat: (
        result: string[],
        target: BuffTarget | (string & {}),
        modifierType: ModifierType | (string & {}) | undefined,
        value: number | undefined,
        actor: pf1.documents.ActorPF,
      ) => void;

      /**
       * A hook event fired by the system when an actor's data is prepared and the system adds inherent/default Changes.
       *
       * @example Adding a default Change that increases every actor's strength
       * ```js
       * Hooks.on("pf1AddDefaultChanges", (actor, changes) => {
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
      pf1AddDefaultChanges: (actor: pf1.documents.ActorPF, changes: pf1.models.components.Change[]) => void;

      // ------------------------- //
      //         Migration         //
      // ------------------------- //
      /**
       * A hook event fired by the system when it starts its {@link pf1.migrations.migrateWorld migration}.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Migration
       */
      pf1MigrationStarted: () => void;
      /**
       * A hook event fired by the system when it has finished its {@link pf1.migrations.migrateWorld migration}.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Migration
       */
      pf1MigrationFinished: () => void;

      // ------------------------- //
      //        Sheet Events       //
      // ------------------------- //
      /**
       * A hook event fired by the system when data is dropped onto an  {@link ContainerSheetPF}.
       *
       * @remarks Called by {@link Hooks.call}
       * @group Sheet Events
       * @param item - The container item the sheet belongs to.
       * @param sheet - The container item's sheet.
       * @param data - The data that was dropped.
       * @returns Explicitly return `false` to prevent the drop event from being handled.
       */
      pf1DropContainerSheetData: (
        item: pf1.documents.ItemPF<pf1.models.item.ContainerModel>,
        sheet: ContainerSheetPF,
        data: Record<string, unknown>,
      ) => boolean;

      // ------------------------- //
      //         Item Links        //
      // ------------------------- //
      /**
       * A hook event fired by the system after an item link is created.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Item Links
       * @param item - The item on which the link is being created.
       * @param link - The link being created.
       * @param kind - The kind of link being created.
       */
      pf1CreateItemLink: (
        item: pf1.documents.ItemPF,
        link: ItemLink,
        kind: "children" | "charges" | "classAssociations" | "ammunition",
      ) => void;
      /**
       * A hook event fired by the system after an item link is deleted.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Item Links
       * @param item - The item whose links data was changed.
       * @param link - Link data that was deleted.
       * @param kind - The type of the link that was deleted.
       */
      pf1DeleteItemLink: (
        item: pf1.documents.ItemPF,
        link: ItemLink,
        kind: "children" | "charges" | "classAssociations" | "ammunition",
      ) => void;

      // ------------------------- //
      //       Text Enrichers      //
      // ------------------------- //

      /**
       * A hook event fired by the system when the `@Apply` text enricher writes a buff to an actor.
       * Fires once per target actor. Listeners may mutate `itemData` before it is written.
       *
       * @example Set a dictionary flag from a custom bracket option
       * ```js
       * Hooks.on("pf1ApplyEnricher", (itemData, { dataset, actor, rollData }) => {
       *   const formula = dataset.mydflag;
       *   if (!formula) return;
       *   const roll = RollPF.safeRollSync(formula, rollData ?? actor.getRollData());
       *   foundry.utils.setProperty(itemData, "system.flags.dictionary.mydflag", roll.total);
       * });
       * ```
       * @remarks Called by {@link Hooks.callAll}
       * @group Text Enrichers
       * @param itemData - Mutable payload. Full item data when `context.existing` is null, `Item#update` payload otherwise.
       * @param context - Apply context.
       * @param context.actor - The actor receiving the buff.
       * @param context.dataset - The clicked enricher element's `dataset` (bracket keys lowercased).
       * @param context.existing - The existing item being re-activated, or `null` when a new item is being created.
       * @param context.message - The chat message containing the enricher, or `null`.
       * @param context.rollData - Roll data used to resolve rolls.
       */
      pf1ApplyEnricher: (
        itemData: Record<string, unknown>,
        context: {
          actor: pf1.documents.ActorPF;
          dataset: DOMStringMap;
          existing: pf1.documents.ItemPF | null;
          message: pf1.documents.ChatMessagePF | null;
          rollData: Record<string, unknown> | null;
        },
      ) => void;

      // ------------------------- //
      //          Roll Data        //
      // ------------------------- //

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
      pf1GetRollData: (document: pf1.documents.ActorPF | pf1.documents.ItemPF | pf1.models.components.Action, data: Record<string, unknown>) => void;

      /**
       * A hook event fired by the system when message roll data is created.
       * The hook is fired at the end of the system's message roll data creation process.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Roll Data
       * @param message - The chat message the roll data was derived from.
       * @param data - The roll data that can be modified.
       */
      pf1GetMessageRollData: (message: pf1.documents.ChatMessagePF, data: Record<string, unknown>) => void;

      // ------------------------- //
      //        D20 Rolls          //
      // ------------------------- //

      /**
       * A hook event fired by the system when a {@link pf1.dice.d20Roll} is rolled. Primarily used by actor non-attack rolls (e.g. skills, attributes, etc).
       *
       * @remarks Called by {@link Hooks.call}
       * @group D20 Rolls
       * @param roll - The roll object, before it's evaluated
       * @param options - Options used to create the roll
       * @returns Explicitly return `false` to prevent the roll.
       */
      pf1PreD20Roll: (roll: D20RollPF, options: Partial<pf1.dice.D20RollOptions>) => boolean;

      // ------------------------- //
      //          Party            //
      // ------------------------- //

      /**
       * Party rest hook fired just before the configuration is used to rest the actors and pass time.
       *
       * @group Party
       * @param {object} config - Rest configuration object
       * @returns Explicitly return `false` to prevent party resting.
       */
      pf1PrePartyRest: (config: object) => void;

      /**
       * Party rest hook fired after all actors have rested and time has been passed.
       *
       * @group Party
       * @param {object} config - Rest configuration object
       */
      pf1PartyRest: (config: object) => void;

      // ------------------------- //
      //          Combat           //
      // ------------------------- //

      /**
       * Hook event fired when turns are skipped in combat.
       *
       * @remarks Called by {@link Hooks.callAll}
       * @group Combat
       * @param combat - Relevant combat instance
       * @param skipped - Set of combatants whose turn was passed over.
       * @param context - Combat update context object.
       */
      pf1CombatTurnSkip: (combat: pf1.documents.CombatPF, skipped: Set<pf1.documents.CombatantPF>, context: Record<string, unknown>) => void;
    }

    /**
     * A hook event fired by the system when a registry is initialized.
     * Substitute the `Registry` part of the hook name with the name of the registry,
     * for example `pf1RegisterDamageTypes`.
     *
     * @see {@link pf1.registry.Registry.register Registry#register}
     * @see {@link pf1.registry.Registry.unregister Registry#unregister}
     * @example
     * ```js
     * Hooks.on("pf1RegisterDamageTypes", (registry, model) => {
     *   registry.register("my-module", "bleed", {
     *     name: "Bleed",
     *     icon: "ra ra-droplet",
     *     color: "red",
     *     category: "misc",
     *   });
     * });
     * ```
     * @remarks Called by {@link Hooks.callAll}
     * @group Registry
     * @param registry - The registry that is initialized.
     */
    export type pf1RegisterRegistry<R extends pf1.registry.Registry = pf1.registry.Registry> = (registry: R) => void;
  }
}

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

// Initialization
export declare const pf1PostInit: Hooks.StaticCallbacks["pf1PostInit"];
export declare const pf1PostSetup: Hooks.StaticCallbacks["pf1PostSetup"];
export declare const pf1PostReady: Hooks.StaticCallbacks["pf1PostReady"];

// Actor
export declare const pf1ToggleActorCondition: Hooks.StaticCallbacks["pf1ToggleActorCondition"];
export declare const pf1ToggleActorBuff: Hooks.StaticCallbacks["pf1ToggleActorBuff"];
export declare const pf1GainXp: Hooks.StaticCallbacks["pf1GainXp"];
export declare const renderPF1ExtendedTooltip: Hooks.StaticCallbacks["renderPF1ExtendedTooltip"];
export declare const pf1PrepareBaseActorData: Hooks.StaticCallbacks["pf1PrepareBaseActorData"];
export declare const pf1PrepareDerivedActorData: Hooks.StaticCallbacks["pf1PrepareDerivedActorData"];
export declare const pf1PreActorRest: Hooks.StaticCallbacks["pf1PreActorRest"];
export declare const pf1ActorRest: Hooks.StaticCallbacks["pf1ActorRest"];

export declare const pf1ApplyDamage: Hooks.StaticCallbacks["pf1ApplyDamage"];
export declare const pf1ApplyDamageTargetOptions: Hooks.StaticCallbacks["pf1ApplyDamageTargetOptions"];

// Actor Rolls
export declare const pf1PreActorRollSkill: Hooks.StaticCallbacks["pf1PreActorRollSkill"];
export declare const pf1PreActorRollBab: Hooks.StaticCallbacks["pf1PreActorRollBab"];
export declare const pf1PreActorRollCl: Hooks.StaticCallbacks["pf1PreActorRollCl"];
export declare const pf1PreActorRollConcentration: Hooks.StaticCallbacks["pf1PreActorRollConcentration"];
export declare const pf1PreActorRollSave: Hooks.StaticCallbacks["pf1PreActorRollSave"];
export declare const pf1PreActorRollAbility: Hooks.StaticCallbacks["pf1PreActorRollAbility"];

export declare const pf1ActorRollSkill: Hooks.StaticCallbacks["pf1ActorRollSkill"];
export declare const pf1ActorRollBab: Hooks.StaticCallbacks["pf1ActorRollBab"];
export declare const pf1ActorRollCl: Hooks.StaticCallbacks["pf1ActorRollCl"];
export declare const pf1ActorRollConcentration: Hooks.StaticCallbacks["pf1ActorRollConcentration"];
export declare const pf1ActorRollSave: Hooks.StaticCallbacks["pf1ActorRollSave"];
export declare const pf1ActorRollAbility: Hooks.StaticCallbacks["pf1ActorRollAbility"];

// Item
export declare const pf1ClassLevelChange: Hooks.StaticCallbacks["pf1ClassLevelChange"];
export declare const pf1DisplayCard: Hooks.StaticCallbacks["pf1DisplayCard"];

// Action
export declare const pf1CreateActionUse: Hooks.StaticCallbacks["pf1CreateActionUse"];
export declare const pf1PostActionUse: Hooks.StaticCallbacks["pf1PostActionUse"];
export declare const pf1PreActionUse: Hooks.StaticCallbacks["pf1PreActionUse"];
export declare const pf1PreAttackRoll: Hooks.StaticCallbacks["pf1PreAttackRoll"];
export declare const pf1PreDamageRoll: Hooks.StaticCallbacks["pf1PreDamageRoll"];
export declare const pf1AttackRoll: Hooks.StaticCallbacks["pf1AttackRoll"];
export declare const pf1PreDisplayActionUse: Hooks.StaticCallbacks["pf1PreDisplayActionUse"];

// Changes
export declare const pf1GetChangeFlat: Hooks.StaticCallbacks["pf1GetChangeFlat"];
export declare const pf1AddDefaultChanges: Hooks.StaticCallbacks["pf1AddDefaultChanges"];

// Migration
export declare const pf1MigrationStarted: Hooks.StaticCallbacks["pf1MigrationStarted"];
export declare const pf1MigrationFinished: Hooks.StaticCallbacks["pf1MigrationFinished"];

// Sheet Events
export declare const pf1DropContainerSheetData: Hooks.StaticCallbacks["pf1DropContainerSheetData"];

// Item Links
export declare const pf1CreateItemLink: Hooks.StaticCallbacks["pf1CreateItemLink"];
export declare const pf1DeleteItemLink: Hooks.StaticCallbacks["pf1DeleteItemLink"];

// Text Enrichers
export declare const pf1ApplyEnricher: Hooks.StaticCallbacks["pf1ApplyEnricher"];

// Roll Data
export declare const pf1GetRollData: Hooks.StaticCallbacks["pf1GetRollData"];
export declare const pf1GetMessageRollData: Hooks.StaticCallbacks["pf1GetMessageRollData"];

// D20 Rolls
export declare const pf1PreD20Roll: Hooks.StaticCallbacks["pf1PreD20Roll"];

// Party
export declare const pf1PrePartyRest: Hooks.StaticCallbacks["pf1PrePartyRest"];
export declare const pf1PartyRest: Hooks.StaticCallbacks["pf1PartyRest"];

// Combat
export declare const pf1CombatTurnSkip: Hooks.StaticCallbacks["pf1CombatTurnSkip"];

// Canvas
export declare const pf1RenderQuickActions: Hooks.StaticCallbacks["pf1RenderQuickActions"];

export declare const pf1HealthDeltaRender: Hooks.StaticCallbacks["pf1HealthDeltaRender"];

// Dynamic hooks

// Registry
export import pf1RegisterRegistry = Hooks.pf1RegisterRegistry;
