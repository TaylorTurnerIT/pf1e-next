export {};

declare module "./base-actor-model.mjs" {
  interface BaseActorModel {
    /**
     * @hidden
     */
    constructor: typeof BaseActorModel;

    resources: {};

    /**
     * @hidden
     */
    parent: pf1.documents.ActorPF;
  }
}
