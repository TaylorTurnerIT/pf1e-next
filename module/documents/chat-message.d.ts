export {};

declare module "./chat-message.mjs" {
  interface ChatMessagePF<Model extends pf1.models.chat.BaseMessageModel = pf1.models.chat.BaseMessageModel> {
    constructor: typeof ChatMessagePF;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly title: string;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly system: Model;
  }
}
