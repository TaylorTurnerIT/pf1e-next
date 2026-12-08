import type { ConcentrationNeededRow } from "../../ux-next/sheets/character-sheet.ts";

export const ALT_SHEET_FLAG_SCOPE: "pf1-next";
export const ALT_SHEET_FLAG_KEY: "altSheetConfig";
export const ALT_SHEET_DEFAULT_THEME: "theme-default";

export interface AltSheetConfig {
  headerSidebar: "true" | "false";
  theme: "theme-default";
  skills: Record<string, { as?: boolean }>;
  features: {
    minimizeClasses: boolean;
  };
  links: {
    mode: "none" | "familiar";
  };
}

export interface AltSkillRow {
  itemId: string;
  identifier: string;
  fullIdentifier: string;
  displayName: string;
  rank: number;
  mod: number;
  cs: boolean;
  rt: boolean;
  acp: boolean;
  untrained: boolean;
  custom: boolean;
  subskills: boolean;
  isSubskill: boolean;
  reference: string | null;
  alwaysShown: boolean;
  hasMasterRank: boolean;
  masterRank: number;
  masterMod: number;
}

export function defaultAltSheetConfig(): AltSheetConfig;
export function normalizeAltSheetConfig(raw: unknown): AltSheetConfig;
export function blendColors(color1: string, color2: string, percentage: number): string;
export function skillAlwaysShown(altConfig: AltSheetConfig | null | undefined, skillId: string): boolean;
export function buildAltSkillRows(
  skillEntries: ReadonlyArray<Record<string, unknown>>,
  altConfig: AltSheetConfig | null | undefined,
  linkedSkills?: Record<string, { rank?: number }> | null,
): AltSkillRow[];
export function buildAltKnownSkills(allRows: ReadonlyArray<AltSkillRow>): AltSkillRow[];
export function computeAltNeededConcentration(
  concentrationBonus: number,
  spellLevel: number,
): ConcentrationNeededRow[];
export function registerAltSheetHandlebarsHelpers(
  handlebarsObj?: {
    helpers?: Record<string, unknown>;
    registerHelper?: (name: string, fn: (...args: unknown[]) => unknown) => void;
  },
): void;
