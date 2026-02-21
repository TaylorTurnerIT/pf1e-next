export {};

declare module "./chat-message.mjs" {
  interface ChatMessagePF {
    constructor: typeof ChatMessagePF;

    /**
     * @hidden
     */
    title: string;
    /**
     * @hidden
     */
    system: pf1.models.chat.BaseMessageModel;
  }
}
