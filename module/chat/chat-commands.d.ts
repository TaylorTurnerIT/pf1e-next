export {};

declare module "./chat-commands.mjs" {
  type ChatCommandFn = (cmdId: string, match: RegExpMatchArray, msgData: object, createOptions: object) => void;

  type ChatCommand = {
    rgx: RegExp;
    fn: ChatCommandFn;
    isRoll: boolean;
    isMultiline: boolean;
  };
}
