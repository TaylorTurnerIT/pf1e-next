/* biome-ignore-all lint/suspicious/noDoubleEquals: entire file is deprecated */
/* eslint-ignore  */

/**
 * Semantic Version helper class
 *
 * @deprecated
 * @category Deprecated
 */
export class SemanticVersion {
  constructor() {
    foundry.utils.logCompatibilityWarning("SemanticVersion is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
  }

  static re =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?)?$/;

  major = 0;
  minor = 0;
  patch = 0;
  preRelease = "";
  buildMetaData = "";

  static fromString(str) {
    if (this.re.test(str)) {
      const result = new this();
      result.major = parseInt(RegExp.$1);
      result.minor = parseInt(RegExp.$2);
      result.patch = parseInt(RegExp.$3 || 0);
      result.preRelease = RegExp.$4 || "";
      result.buildMetaData = RegExp.$5 || "";
      return result;
    }
  }

  toString() {
    if (this.patch) return `${this.major}.${this.minor}.${this.patch}`;
    else return `${this.major}.${this.minor}`;
  }

  isHigherThan(otherVersion) {
    if (this.major > otherVersion.major) return true;
    if (this.major === otherVersion.major && this.minor > otherVersion.minor) return true;
    if (this.major === otherVersion.major && this.minor === otherVersion.minor && this.patch > otherVersion.patch)
      return true;
    return false;
  }

  isLowerThan(otherVersion) {
    if (this.major < otherVersion.major) return true;
    if (this.major === otherVersion.major && this.minor < otherVersion.minor) return true;
    if (this.major === otherVersion.major && this.minor === otherVersion.minor && this.patch < otherVersion.patch)
      return true;
    return false;
  }

  isSame(otherVersion) {
    return this.major == otherVersion.major && this.minor == otherVersion.minor && this.patch == otherVersion.patch;
  }
}
