export {};

declare module "./haunt-sheet.mjs" {
  interface HauntSheetPF {
    readonly actor: pf1.documents.ActorPF<pf1.models.actor.HauntModel>;
  }
}
