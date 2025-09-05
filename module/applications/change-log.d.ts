export type VersionInfo = {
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

declare module "./change-log.mjs" {
  interface ChangeLog {
    _versions: Map<string, VersionInfo>;
  }
}
