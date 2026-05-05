export {};

declare module "./context-note.mjs" {
  interface ContextNote {
    /**
     * @hidden
     */
    constructor: typeof ContextNote;

    text: string;
    target: string;
  }

  type ContextNoteData = Partial<{
    /**
     * Text
     */
    text: string;
    /**
     * Context
     */
    target: string;
  }>;
}
