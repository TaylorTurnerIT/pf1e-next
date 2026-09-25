import * as _pf1 from "./pf1.mjs";

export {};

declare global {
  export import pf1 = _pf1; // Foundry globals

  // Foundry globals
  const Item = foundry.documents.Item;
  const Actor = foundry.documents.Actor;
  const Hooks: typeof foundry.helpers.Hooks;
  const game: foundry.Game; // fixes vscode preferring Game/Gamepad over Foundry game global
  const _replace: foundry.data.operators.ForcedReplacement;
  const _del: foundry.data.operators.ForcedDeletion;
  const _loc: game.i18n.localize;

  // CONFIG.ui side effects
  namespace ui {
    const pf1Help: pf1.applications.HelpBrowserPF;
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
      skill: pf1.models.item.SkillModel,
      spellcasting: pf1.models.item.SpellcastingModel,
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
