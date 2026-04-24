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
     * Note text
     */
    text: string;
    /**
     * Note source.
     */
    source: string;
  }>;
}
