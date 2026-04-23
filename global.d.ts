import * as _pf1 from "./pf1.mjs";

export {};

declare const game: foundry.Game; // fixes vscode preferring Game/Gamepad over Foundry game global

declare global {
  export import pf1 = _pf1; // Foundry globals

  const Item = foundry.documents.Item;
  const Actor = foundry.documents.Actor;

  // Document classes
  export import ActorPF = pf1.documents.actor.ActorPF;
  export import ItemPF = pf1.documents.item.ItemPF;
  export import ChatMessagePF = pf1.documents.ChatMessagePF;
  export import TokenDocumentPF = pf1.documents.TokenDocumentPF;
  export import ActiveEffectPF = pf1.documents.ActiveEffectPF;
  export import CombatPF = pf1.documents.CombatPF;
  export import CombatantPF = pf1.documents.CombatantPF;

  // Component classes
  export import Change = pf1.models.components.Change;
  export import Action = pf1.models.components.Action;

  // Canvas classes
  export import TokenPF = pf1.canvas.TokenPF;
  export import MeasuredTemplatePF = pf1.canvas.MeasuredTemplatePF;

  interface DocumentClassConfig {
    // Documents
    // Actor and Item types are not technically correct, as they are not the base classes.
    // They are however the base class for system-specific classes, and provide easier access to system-specific autocomplete.
    Actor: typeof pf1.documents.actor.ActorPF;
    Item: typeof pf1.documents.item.ItemPF;
    ChatMessage: typeof pf1.documents.ChatMessagePF;
    TokenDocument: typeof pf1.documents.TokenDocumentPF;
  }

  interface LenientGlobalVariableTypes {
    game: unknown; // the type doesn't matter
    quench: unknown;
  }

  /**
   * Hack to uncollapse types so they show in their entirety
   *
   * @example
   * ```ts
   * type foo = Prettify<someType & { ...stuff }>
   * ```
   */
  type Prettify<T> = {
    [K in keyof T]: T[K];
  } & {};

  const MODELS = {
    ACTOR: {
      character: pf1.models.actor.CharacterModel,
      npc: pf1.models.actor.NPCModel,
      haunt: pf1.models.actor.HauntModel,
      trap: pf1.models.actor.TrapModel,
      vehicle: pf1.models.actor.VehicleModel,
    },

    ITEM: {
      class: pf1.models.item.ClassModel,
      race: pf1.models.item.RaceModel,
      feat: pf1.models.item.FeatModel,
      attack: pf1.models.item.AttackModel,
      spell: pf1.models.item.SpellModel,
      loot: pf1.models.item.LootModel,
      weapon: pf1.models.item.WeaponModel,
      equipment: pf1.models.item.EquipmentModel,
      implant: pf1.models.item.ImplantModel,
      consumable: pf1.models.item.ConsumableModel,
      container: pf1.models.item.ContainerModel,
      buff: pf1.models.item.BuffModel,
      ammo: pf1.models.item.AmmoModel,
    },

    MESSAGE: {
      base: pf1.models.chat.BaseMessageModel,
      item: pf1.models.chat.ItemMessageModel,
      action: pf1.models.chat.ActionMessageModel,
      check: pf1.models.chat.CheckMessageModel,
      damage: pf1.models.chat.DamageMessageModel,
    },
  };
}
