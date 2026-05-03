export {};

declare module "./haunt-sheet.mjs" {
  interface HauntSheetPF {
    actor: pf1.documents.ActorPF<pf1.models.actor.HauntModel>;
  }
}
