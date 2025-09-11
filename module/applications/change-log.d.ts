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

  interface ChangeLog {
    _versions: Map<string, VersionInfo>;
  }
}
