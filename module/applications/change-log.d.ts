export {};

declare module "./change-log.mjs" {
  type VersionInfo = {
    version: {
      raw: pf1.utils.SemanticVersion;
      major: number;
      minor: number;
      patch: number;
      label: string;
    };
    date: {
      raw?: Date;
      label?: string;
      short?: string;
    };
    lines: Array<string>;
  };

  type ErrorEntry = {
    /**
     * The HTTP status code of the error.
     */
    number: number;
    /**
     * The error message.
     */
    message: string;
    /**
     * The URL that was requested when the error occurred
     */
    url: string;
  };

  interface ChangeLog {
    constructor: typeof ChangeLog;

    _versions: Map<string, VersionInfo>;
  }
}
