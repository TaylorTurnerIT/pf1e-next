export {};

declare module "./trap-sheet.mjs" {
  interface TrapSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.TrapModel>;
  }
}
