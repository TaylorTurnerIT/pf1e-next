import * as _pf1 from "./pf1.mjs";

export {};

declare const game: foundry.Game; // fixes vscode preferring Game/Gamepad over Foundry game global

declare global {
  export import pf1 = _pf1;

  // Document classes
  export import ActorPF = pf1.documents.actor.ActorPF;
  export import ItemPF = pf1.documents.item.ItemPF;
  export import ChatMessagePF = pf1.documents.ChatMessagePF;
  export import TokenDocumentPF = pf1.documents.TokenDocumentPF;
  export import ActiveEffectPF = pf1.documents.ActiveEffectPF;
  export import CombatPF = pf1.documents.CombatPF;
  export import CombatantPF = pf1.documents.CombatantPF;

  // Component classes
  export import ItemChange = pf1.components.ItemChange;
  export import Action = pf1.components.Action;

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
}
