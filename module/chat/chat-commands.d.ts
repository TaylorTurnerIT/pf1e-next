export {}

declare module "./chat-commands.mjs" {
  type ChatCommand = {
    rgx: RegExp
    fn: Function;
    isRoll: boolean;
    isMultiline: boolean;
  }
}
