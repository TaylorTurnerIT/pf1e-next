export {};

declare module "./chat-message.mjs" {
  interface ChatMessagePF<Model = pf1.models.chat.BaseMessageModel> {
    constructor: typeof ChatMessagePF;

    /**
     * @hidden
     */
    title: string;
    /**
     * @hidden
     */
    system: Model;
  }
}
