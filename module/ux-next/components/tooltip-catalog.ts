/**
 * PF1e-Next Tier-1 Rules-Reminder Tooltip Catalog.
 *
 * Supplies concise, Paizo 1PP RAW (and EitR 2021) quick-reference tooltip copy
 * for combat stances, situational toggles, weapon grips, weapon/DR traits, and
 * combat maneuvers. Static definitions register once into the shared portal
 * tooltip map (`data-tt-ref`) to avoid repeating strings across sheet rows;
 * BAB-scaled and mutually-excluded stances compute live dynamic reminders.
 *
 * Pure TypeScript only — zero Foundry VTT globals, zero DOM dependencies.
 */

import type { WeaponGrip } from "../../combat-next/index";
import type { CombatManeuverId } from "../../combat-next/strike-factory";
import type { ResourcePoolTransaction } from "../../combat-next/class-actions-engine";
import {
  PF1_CONDITION_IDS,
  PF1_NEXT_CONDITIONS,
  resolveConditionId,
} from "../../combat-next/conditions-next";
import type { RollOptionRule, RuleCitation } from "../../engine/types";
import {
  registerGlobalTooltipDefinitions,
  type TooltipRecord,
} from "./portal-tooltip";

export interface ResolvedTooltipContent {
  readonly title: string;
  readonly desc: string;
  readonly meta: string | null;
}

export interface BuildStanceTooltipInput {
  readonly option: string;
  readonly label: string;
  readonly bab: number;
  readonly actionCost: NonNullable<RollOptionRule["actionCost"]>;
  readonly suppressedBy?: string | null;
  readonly suppressedByLabel?: string | null;
  readonly resourceTransaction?: ResourcePoolTransaction | null;
  readonly maxActiveSuboptions?: number;
  readonly isUnchainedBarbarian?: boolean;
  readonly barbarianLevel?: number;
  readonly isBrawlerFlurry?: boolean;
  readonly isUnchainedMonk?: boolean;
  readonly monkLevel?: number;
  readonly brawlerLevel?: number;
  readonly bardLevel?: number;
  readonly skaldLevel?: number;
  readonly slayerLevel?: number;
  readonly investigatorLevel?: number;
  readonly rangerLevel?: number;
  readonly unchainedRogueLevel?: number;
  readonly hasImprovedQuarry?: boolean;
}

interface StaticStanceEntry {
  readonly desc: string;
  readonly actionOverride?: string;
  readonly source?: string;
}

const ACTION_COST_LABELS: Readonly<Record<NonNullable<RollOptionRule["actionCost"]>, string>> = Object.freeze({
  free: "Free action",
  swift: "Swift action",
  immediate: "Immediate action",
  move: "Move action",
  standard: "Standard action",
  "full-round": "Full-round action",
  passive: "Passive / Situational",
});

const POOL_TAG_LABELS: Readonly<Record<string, string>> = Object.freeze({
  rage: "Rage",
  "rage-rounds": "Rage",
  bloodrage: "Bloodrage",
  "bloodrage-rounds": "Bloodrage",
  "bardic-performance": "Performance",
  "bardic-performance-rounds": "Performance",
  "raging-song": "Raging Song",
  "raging-song-rounds": "Raging Song",
  "smite-evil": "Smite Evil use",
  "smite-evil-uses": "Smite Evil use",
  "smite-good": "Smite Good use",
  "smite-good-uses": "Smite Good use",
  "arcane-pool": "Arcane Pool point",
  "inquisitor-judgment": "Judgment use",
  "judgment-uses": "Judgment use",
  "inquisitor-bane": "Bane",
  "bane-rounds": "Bane",
  "cavalier-challenge": "Challenge use",
  "challenge-uses": "Challenge use",
  "sacred-weapon": "Sacred Weapon",
  "sacred-weapon-rounds": "Sacred Weapon",
  mutagen: "Mutagen dose",
  "mutagen-uses": "Mutagen dose",
  "ki-pool": "Ki point",
});

const STATIC_STANCE_TOOLTIPS: Readonly<Record<string, StaticStanceEntry>> = Object.freeze({
  "self:mode:spell-combat": {
    desc: "Cast one Magus spell (≤1 standard action) and make a full melee attack with a light or one-handed weapon at -2 to all attacks. Requires one free hand; cast defensively to avoid AoOs.",
    actionOverride: "Full-round action",
    source: "UM p. 10",
  },
  "self:mode:spellstrike": {
    desc: "Deliver a Magus melee touch spell through your weapon as a free melee attack against normal AC. Uses the weapon's crit threat range, but the spell deals ×2 damage on a crit.",
    actionOverride: "Free with touch spell",
    source: "UM p. 10",
  },
  "self:mode:rapid-shot": {
    desc: "Make one extra ranged attack at your highest BAB during a full attack. All attacks this round take -2.",
    actionOverride: "Full-round attack",
    source: "CRB p. 132",
  },
  "self:mode:manyshot": {
    desc: "First bow attack in a full attack fires two arrows simultaneously. Precision and critical hit damage apply once; DR and resistances apply separately to each arrow.",
    actionOverride: "Full-round bow attack",
    source: "CRB p. 130",
  },
  "self:mode:twf": {
    desc: "Make extra off-hand attacks during a full attack. Penalties depend on off-hand weapon weight (light off-hand: -2/-2 with TWF feat). Cannot combine with Flurry of Blows.",
    actionOverride: "Full-round attack",
    source: "CRB p. 202",
  },
  "self:mode:lunge": {
    desc: "Increase melee reach by 5 ft. until the end of your turn at the cost of -2 AC until your next turn.",
    actionOverride: "Free on attack",
    source: "CRB p. 130",
  },
  "self:mode:point-blank-shot": {
    desc: "+1 attack and +1 damage on ranged attacks against targets within 30 ft.",
    actionOverride: "Within 30 ft.",
    source: "CRB p. 131",
  },
  "self:mode:vital-strike": {
    desc: "Roll base weapon damage dice extra times on a single attack action (not on a full attack, AoO, or standard charge; tiers do not stack). Bonus dice and flat bonuses are not multiplied, nor on a crit.",
    actionOverride: "Standard attack action",
    source: "CRB p. 136",
  },
  "self:mode:flurry-of-blows": {
    desc: "Full-attack routine granting bonus attacks (cannot combine with Two-Weapon Fighting). Monk Flurry uses unarmed/monk weapons with no armor or shield; Brawler's Flurry (L2+) adds close weapons and allows light armor.",
    actionOverride: "Full-round attack",
    source: "CRB p. 57 · ACG p. 24",
  },
  "self:mode:conceal-spell": {
    desc: "Attempt Bluff/Sleight of Hand checks to disguise spellcasting manifestations so observers cannot identify or counterspell it.",
    source: "UI p. 146",
  },
  "self:mode:solid-shadows": {
    desc: "+1 spell slot metamagic increasing Shadow subschool spell reality by +20% (max 100%) against observers who disbelieve.",
    actionOverride: "+1 slot · +20% shadow reality",
    source: "UM p. 156",
  },
  "self:mode:smite-evil": {
    desc: "Add Cha (min 0) to attack and deflection AC (vs. that foe only), and Paladin level to damage vs. one evil target (double on first hit vs. evil outsiders, dragons, or undead). Bypasses target DR; use is wasted if target is non-evil.",
    source: "CRB p. 60",
  },
  "self:mode:smite-good": {
    desc: "Add Cha (min 0) to attack and deflection AC (vs. that foe only), and Antipaladin level to damage vs. one good target (double on first hit vs. good outsiders, dragons, clerics, or paladins). Bypasses target DR; use is wasted if target is non-good.",
    source: "APG p. 119",
  },
  "self:mode:rage": {
    desc: "Core: morale Str/Con (+real HP) and Will; Unchained: untyped melee atk/dmg, thrown dmg, Will, and temp HP (1-min cooldown); both take -2 AC. Cannot enter while fatigued/exhausted or combine with Bloodrage; blocks spells and Combat Expertise.",
    source: "CRB p. 32 · PU p. 10",
  },
  "self:mode:bloodrage": {
    desc: "Grants morale bonuses to Str, Con (+real HP), and Will with -2 AC; cannot enter while fatigued/exhausted or combine with Rage. Allows Bloodrager spells only (L4+); blocks other spells and Combat Expertise, and causes fatigue when ended.",
    source: "ACG p. 16",
  },
  "self:mode:studied-target": {
    desc: "Grants scaling untyped bonuses (+1 to +5) to Bluff, Knowledge, Perception, Sense Motive, Survival, weapon attack/damage, and Slayer DCs vs. the studied target. Move action (Swift at L7+ or free on Sneak Attack).",
    source: "ACG p. 53",
  },
  "self:mode:studied-combat": {
    desc: "Add half Investigator level (insight) to melee attack and damage vs. one target for Int mod rounds (min 1); 24-hour target lockout unless spending 2 Inspiration. Ending early enables Studied Strike.",
    source: "ACG p. 31",
  },
  "self:mode:inspire-courage": {
    desc: "Allies who perceive your performance gain scaling competence bonuses to weapon attack/damage and morale bonuses vs. charm and fear. Maintain as a free action.",
    source: "CRB p. 37",
  },
  "self:mode:inspire-competence": {
    desc: "One ally within 30 ft. (not yourself) gains a scaling competence bonus on checks with a chosen skill while able to hear you. Maintain as a free action.",
    source: "CRB p. 37",
  },
  "self:mode:dirge-of-doom": {
    desc: "Enemies within 30 ft. become shaken (-2 attack, saves, skill and ability checks) with no save. Cannot escalate fear beyond shaken; maintain as a free action.",
    source: "CRB p. 38",
  },
  "self:mode:inspired-rage": {
    desc: "Willing allies gain morale Str, Con, and Will with -1 AC (or substitute their own Rage values) and no post-rage fatigue. Blocks spellcasting and concentration except for the Skald's own Skald spells.",
    source: "ACG p. 50",
  },
  "self:mode:sacred-weapon": {
    desc: "Enhance your favored weapon with a temporary enhancement bonus or weapon special abilities (1 round/Warpriest level per day, usable in 1-round increments).",
    source: "ACG p. 61",
  },
  "self:mode:favored-enemy": {
    desc: "Applies your Favored Enemy untyped bonus to weapon attack, damage, Bluff, Knowledge, Perception, Sense Motive, and Survival against matching creature types.",
    source: "CRB p. 64",
  },
  "self:mode:quarry": {
    desc: "Designate one favored/studied target: +2 insight to attack (+4 and free action with Improved Quarry at L19), auto-confirm critical threats, and Take 10 on Survival tracking.",
    source: "CRB p. 66",
  },
  "self:mode:debilitating-injury": {
    desc: "Sneak attack inflicts Bewildered (-2 AC, extra vs. you), Disoriented (-2 atk, extra vs. you), or Hampered (half speed, no 5-ft. step) for 1 round.",
    actionOverride: "On sneak attack",
    source: "PU p. 21",
  },
  "self:mode:inquisitor-bane": {
    desc: "Imbue your weapon with Bane (+2 effective enhancement, raising DR bypass thresholds, and +2d6 unmultiplied damage; +4d6 Greater Bane at L12) vs. one creature type. Does not stack with an existing matching Bane property.",
    source: "APG p. 40",
  },
  "self:mode:judgment": {
    desc: "Pronounce a sacred (or profane if evil) judgment granting scaling combat bonuses for the encounter. Switch active judgments as a swift action.",
    source: "APG p. 38",
  },
  "self:mode:challenge": {
    desc: "Add Cavalier or Samurai level to melee damage against the challenged target. Takes -2 AC against attacks from anyone else.",
    source: "APG p. 32 · UC p. 19",
  },
  "self:mode:arcane-pool": {
    desc: "Spend 1 Arcane Pool point to add a temporary enhancement bonus (max +5 numeric, +10 total) or special abilities (L5+, requires ≥+1 numeric) for 1 minute.",
    source: "UM p. 10",
  },
  "self:mode:mutagen": {
    desc: "Grants +4 alchemical to one physical ability, +2 natural armor, and -2 penalty to the paired mental ability (10 min/level).",
    source: "APG p. 28",
  },
  "self:mode:sneak-attack": {
    desc: "Add precision dice when the target is denied Dex to AC or flanked (ranged within 30 ft.; blocked by concealment). Precision damage does not multiply on a critical hit.",
    actionOverride: "Precision damage",
    source: "CRB p. 68",
  },
  "self:buff:haste": {
    desc: "One extra attack at highest BAB on a full attack (primary natural attacks only; does not stack with Speed or similar effects), +1 attack, +1 dodge to AC/Reflex, and +30 ft. enhancement to speed (max 2× base).",
    actionOverride: "Transmutation",
    source: "CRB p. 293",
  },
  "attack:flanking": {
    desc: "+2 melee attack bonus when an ally threatens the target from directly opposite sides (strict Paizo RAW geometry).",
    actionOverride: "Melee only",
    source: "CRB p. 197",
  },
  "self:mode:charge": {
    desc: "Move up to 2× speed in a straight unobstructed line (min 10 ft.; up to 1× speed as a standard action if staggered) and make one melee attack at +2, taking -2 AC until your next turn.",
    actionOverride: "Full-round action",
    source: "CRB p. 198",
  },
  "self:condition:cover": {
    desc: "+4 AC and +2 Reflex saves against attacks crossing hard cover, and prevents melee AoOs. Soft cover (creatures) grants +4 AC vs. ranged attacks only, no Reflex bonus, and does not block AoOs.",
    source: "CRB p. 195",
  },
});

export const GRIP_TOOLTIP_DEFS: Readonly<Record<WeaponGrip, TooltipRecord>> = Object.freeze({
  "1h": {
    n: "One-Handed Grip (1H)",
    d: "Adds 1× Strength modifier to melee damage (1× Power Attack bonus). Keeps your off-hand free for Spell Combat, a shield, or a second weapon.",
    s: "CRB p. 141",
  },
  "2h": {
    n: "Two-Handed Grip (2H)",
    d: "Adds 1.5× Strength modifier to melee damage and +50% Power Attack damage (not for light weapons). Requires both hands; incompatible with non-buckler shields or Spell Combat.",
    s: "CRB p. 141",
  },
  offhand: {
    n: "Off-Hand Grip (OH)",
    d: "Adds 0.5× Strength modifier to melee damage (full penalty if Str is negative) and half Power Attack bonus. Applies Two-Weapon Fighting penalties on full attacks.",
    s: "CRB p. 141",
  },
  thrown: {
    n: "Thrown Grip",
    d: "Ranged attack using Dexterity to hit and Strength to damage (10 ft. range increment unless noted; -2 per increment, max 5 increments).",
    s: "CRB p. 141",
  },
  natural: {
    n: "Natural Attack",
    d: "Primary natural attacks use full BAB and 1× Str (1.5× Str if sole natural attack). Secondary natural attacks take -5 to hit and 0.5× Str.",
    s: "Bestiary p. 302",
  },
  ranged: {
    n: "Ranged Grip",
    d: "Uses Dexterity to hit. Shooting into melee without Precise Shot takes -4; firing while threatened provokes an AoO.",
    s: "CRB p. 184",
  },
});

export const WEAPON_TRAIT_TOOLTIP_DEFS: Readonly<Record<string, TooltipRecord>> = Object.freeze({
  bludgeoning: {
    n: "Bludgeoning (B)",
    d: "Crushing impact damage. Bypasses DR/bludgeoning (e.g., skeletons).",
    s: "Damage Type",
  },
  piercing: {
    n: "Piercing (P)",
    d: "Puncturing damage. Bypasses DR/piercing and avoids underwater slashing/bludgeoning penalties.",
    s: "Damage Type",
  },
  slashing: {
    n: "Slashing (S)",
    d: "Cutting damage. Bypasses DR/slashing (e.g., zombies).",
    s: "Damage Type",
  },
  magic: {
    n: "Magic",
    d: "Bypasses DR/magic. Weapons with +1 or higher enhancement bonus count as magic.",
    s: "DR Bypass · CRB p. 562",
  },
  coldIron: {
    n: "Cold Iron",
    d: "Bypasses DR/cold iron (fey and demons). A +3 enhancement bonus also bypasses DR/cold iron.",
    s: "DR Bypass · CRB p. 562",
  },
  alchemicalSilver: {
    n: "Alchemical Silver",
    d: "Bypasses DR/silver (lycanthropes and devils). A +3 enhancement bonus also bypasses DR/silver.",
    s: "DR Bypass · CRB p. 562",
  },
  adamantine: {
    n: "Adamantine",
    d: "Bypasses DR/adamantine and ignores object hardness less than 20. A +4 enhancement bonus also bypasses DR/adamantine.",
    s: "DR Bypass · CRB p. 562",
  },
  good: {
    n: "Good-Aligned",
    d: "Bypasses DR/good. A +5 enhancement bonus also bypasses alignment-based DR.",
    s: "DR Bypass · CRB p. 562",
  },
  evil: {
    n: "Evil-Aligned",
    d: "Bypasses DR/evil. A +5 enhancement bonus also bypasses alignment-based DR.",
    s: "DR Bypass · CRB p. 562",
  },
  lawful: {
    n: "Lawful-Aligned",
    d: "Bypasses DR/lawful. A +5 enhancement bonus also bypasses alignment-based DR.",
    s: "DR Bypass · CRB p. 562",
  },
  chaotic: {
    n: "Chaotic-Aligned",
    d: "Bypasses DR/chaotic. A +5 enhancement bonus also bypasses alignment-based DR.",
    s: "DR Bypass · CRB p. 562",
  },
  epic: {
    n: "Epic",
    d: "Bypasses DR/epic (requires a +6 or higher numeric enhancement bonus, not total equivalent bonus, or a mythic/epic property).",
    s: "DR Bypass · CRB p. 562",
  },
  ghostTouch: {
    n: "Ghost Touch",
    d: "Deals full damage to incorporeal creatures instead of half and enables critical hits and precision damage against them.",
    s: "Weapon Property · CRB p. 470",
  },
  "brilliant-energy": {
    n: "Brilliant Energy",
    d: "Ignores armor and shield bonuses to AC (including enhancement bonuses). Cannot harm undead, constructs, or nonliving objects.",
    s: "Weapon Property · CRB p. 469",
  },
  reach: {
    n: "Reach Weapon",
    d: "Doubles natural melee reach, but typically cannot strike adjacent enemies without a feat or alternate attack.",
    s: "Weapon Quality · CRB p. 144",
  },
  finesse: {
    n: "Finesse-Eligible",
    d: "Light or finesse weapon eligible to use Dexterity instead of Strength on melee attack rolls with Weapon Finesse.",
    s: "Weapon Quality · CRB p. 136",
  },
  "clustered-shots": {
    n: "Clustered Shots",
    d: "Total all damage from hits in a full-round ranged attack before applying the target's DR once.",
    s: "UC p. 92",
  },
  manyshot: {
    n: "Manyshot",
    d: "First bow attack fires two arrows simultaneously; precision and critical hit damage apply once, while DR applies per arrow.",
    s: "CRB p. 130",
  },
  unarmed: {
    n: "Unarmed Strike",
    d: "Provokes an AoO and deals nonlethal damage unless you have Improved Unarmed Strike or Monk unarmed training.",
    s: "CRB p. 142",
  },
  nonlethal: {
    n: "Nonlethal",
    d: "Deals nonlethal damage (e.g., sap, Merciful weapon, or unarmed without IUS). Attacking for lethal damage with a nonlethal weapon takes -4 to hit.",
    s: "CRB p. 191",
  },
  natural: {
    n: "Natural Weapon",
    d: "Cannot make iterative BAB attacks; combines with other natural weapons in a full attack.",
    s: "Bestiary p. 302",
  },
  primary: {
    n: "Primary Natural Attack",
    d: "Uses full BAB and adds 1× Strength modifier to damage (1.5× Str if it is your only natural attack).",
    s: "Bestiary p. 302",
  },
  secondary: {
    n: "Secondary Natural Attack",
    d: "Takes -5 to hit (-2 with Multiattack) and adds 0.5× Strength modifier to damage. All natural attacks become secondary when combined with manufactured weapons.",
    s: "Bestiary p. 302",
  },
  "touch-first-increment": {
    n: "Touch AC (1st Increment)",
    d: "Early firearm resolves against target Touch AC within the first range increment.",
    s: "UC p. 136",
  },
  "touch-five-increments": {
    n: "Touch AC (5 Increments)",
    d: "Advanced firearm resolves against target Touch AC within the first five range increments.",
    s: "UC p. 136",
  },
  scatter: {
    n: "Scatter",
    d: "Can fire a cone affecting all creatures inside (takes -2 attack; misfires on a 1 or 2; no precision damage).",
    s: "UC p. 137",
  },
  splash: {
    n: "Splash Weapon",
    d: "Ranged touch attack; adjacent creatures take splash damage even on a miss (determined by scatter roll).",
    s: "CRB p. 202",
  },
});

export const MANEUVER_TOOLTIP_DEFS: Readonly<Record<CombatManeuverId, TooltipRecord>> = Object.freeze({
  trip: {
    n: "Trip (CMB vs. CMD)",
    d: "Knocks target prone in place of a melee attack (uses weapon bonuses; +2 target CMD per extra leg, legless/flying immune). Provokes an AoO without Improved Trip; failing by 10+ trips you (drop a trip weapon to avoid).",
    s: "Replaces melee attack · CRB p. 201",
  },
  disarm: {
    n: "Disarm (CMB vs. CMD)",
    d: "Knocks one held item loose in place of a melee attack (uses weapon bonuses; -4 unarmed). Provokes an AoO without Improved Disarm; failing by 10+ drops your weapon.",
    s: "Replaces melee attack · CRB p. 199",
  },
  sunder: {
    n: "Sunder (CMB vs. CMD)",
    d: "Damages a held or worn item in place of a melee attack (uses weapon bonuses). Provokes an AoO without Improved Sunder; excess lethal damage spills over to the wielder only if the item is destroyed.",
    s: "Replaces melee attack · CRB p. 201",
  },
  grapple: {
    n: "Grapple (CMB vs. CMD)",
    d: "Standard action (-4 without two free hands) giving both combatants the grappled condition. Provokes an AoO without Improved Grapple; maintain as a standard action with +5.",
    s: "Standard action · CRB p. 199",
  },
  "bull-rush": {
    n: "Bull Rush (CMB vs. CMD)",
    d: "Pushes target back 5 ft. (+5 ft. per 5 over CMD) as a standard action or at the end of a charge. Provokes an AoO without Improved Bull Rush.",
    s: "Standard or Charge · CRB p. 198",
  },
  overrun: {
    n: "Overrun (CMB vs. CMD)",
    d: "Move through a target's square as a standard action or during a charge (knocks prone if exceeding CMD by 5+). Target may choose to avoid you; provokes an AoO without Improved Overrun.",
    s: "Standard or Charge · CRB p. 201",
  },
  "dirty-trick": {
    n: "Dirty Trick (CMB vs. CMD)",
    d: "Standard action inflicting blinded, dazzled, deafened, entangled, shaken, or sickened for 1 round (+1 per 5 over CMD). Target removes it as a move action; provokes an AoO without Improved Dirty Trick.",
    s: "Standard action · APG p. 320",
  },
  drag: {
    n: "Drag (CMB vs. CMD)",
    d: "Standard action pulling target 5 ft. (+5 ft. per 5 over CMD) in a straight line while moving with them. Provokes an AoO without Improved Drag.",
    s: "Standard action · APG p. 321",
  },
  steal: {
    n: "Steal (CMB vs. CMD)",
    d: "Standard action taking a loose, non-wielded item from a target. Provokes an AoO without Improved Steal.",
    s: "Standard action · APG p. 322",
  },
  reposition: {
    n: "Reposition (CMB vs. CMD)",
    d: "Standard action moving a target 5 ft. (+5 ft. per 5 over CMD) to another space within your reach (never into an intrinsically dangerous space). Provokes an AoO without Improved Reposition.",
    s: "Standard action · APG p. 322",
  },
  feint: {
    n: "Feint (Bluff vs. 10 + BAB + Wis or 10 + Sense Motive)",
    d: "Standard action (Move with Improved Feint; never provokes an AoO) denying the target its Dexterity bonus to AC against your next melee attack before the end of your next turn.",
    s: "Standard action · CRB p. 201",
  },
  "aid-another": {
    n: "Aid Another (Attack vs. AC 10)",
    d: "Standard action melee attack against AC 10 to grant one ally +2 on their next attack against that foe or +2 AC against that foe's next attack.",
    s: "Standard action · CRB p. 197",
  },
  hamstring: {
    n: "Hamstring (CMB vs. CMD)",
    d: "EitR 2021 maneuver inflicting entangled for 1 round (+1 per 5 over CMD); provokes an AoO without Powerful Maneuvers. Cannot affect crit-immune, magically flying, or >1 size larger foes.",
    s: "EitR 2021 p. 34",
  },
});

export const TIER2_TOOLTIP_DEFS: Readonly<Record<string, TooltipRecord>> = Object.freeze({
  // --- HP Adjust Popover ---
  "hp:nonlethal": {
    n: "Nonlethal Damage",
    d: "Tracked separately from lethal HP. Staggered when nonlethal equals current HP + temp HP, unconscious when it exceeds current HP + temp HP, and excess past max HP becomes lethal.",
    s: "CRB p. 191",
  },
  "hp:temp": {
    n: "Temporary Hit Points",
    d: "Absorbs damage before real HP. Temporary HP from the same source does not stack (highest applies); distinct sources stack.",
    s: "CRB p. 190",
  },
  "hp:resolve-defenses": {
    n: "Apply DR / ER",
    d: "Automatically applies Damage Reduction, Energy Resistance, Immunity, and Vulnerability for the chosen damage type before subtracting HP.",
    s: "CRB p. 562",
  },
  "hp:magical-healing": {
    n: "Magical Healing & Bleed",
    d: "Any magical healing (or a DC 15 Heal check) automatically ends active Bleed conditions.",
    s: "CRB p. 565",
  },
  "hp:dual-heal": {
    n: "Dual-Heal Nonlethal",
    d: "Healing lethal damage simultaneously removes an equal amount of nonlethal damage.",
    s: "CRB p. 191",
  },

  // --- Metamagic Drawer ---
  "mm:base-floor": {
    n: "Base Slot Floor",
    d: "Metamagic cost reducers (such as Magical Lineage or Wayang Spellhunter) cannot drop a spell below its base spell level.",
    s: "Paizo FAQ",
  },
  "mm:heightened": {
    n: "Heighten Spell",
    d: "Unlike other metamagic feats, Heighten Spell raises the spell's actual level for Save DCs and level-based protections (such as Globe of Invulnerability).",
    s: "CRB p. 126",
  },
  "mm:rod": {
    n: "Metamagic Rod",
    d: "Applies the metamagic feat without increasing spell slot level (3/day, max 1 rod per spell; Lesser L0–3, Normal L0–6, Greater L0–9).",
    s: "CRB p. 488",
  },
  "mm:free": {
    n: "Spell Perfection (Free Metamagic)",
    d: "Applies one owned metamagic feat without raising slot level or casting time (total modified level must not exceed 9th) and doubles set numerical bonuses from other feats on that spell.",
    s: "APG p. 170",
  },
  "mm:casting-time": {
    n: "Metamagic Casting Time",
    d: "Spontaneous casters applying non-Quicken metamagic increase 1-standard-action spells to a full-round action, and full-round or longer spells by +1 full round.",
    s: "CRB p. 113",
  },

  // --- Polymorph & Wild Shape Manager ---
  "poly:ws-ok": {
    n: "Wild Shape Eligible",
    d: "This form is permitted at your current Druid or Shifter Wild Shape level.",
    s: "CRB p. 52",
  },
  "poly:size-stacking": {
    n: "Polymorph Size & Stacking",
    d: "Only one polymorph effect can apply at a time. Polymorph suppresses other size-altering spells (such as Enlarge Person or Righteous Might).",
    s: "CRB p. 211",
  },
  "poly:gear-melding": {
    n: "Melded Gear Rules",
    d: "In animal, dragon, elemental, magical beast, plant, or vermin forms, armor and shield bonuses meld and become inactive (Wild armor stays active only during Wild Shape, keeping ACP/ASF/speed penalties). Continuous passive magic items keep functioning.",
    s: "CRB pp. 212, 463",
  },

  // --- GM Illusion Disbelief Tracker ---
  "ill:informed": {
    n: "+4 Informed Disbelief",
    d: "An observer warned by an ally who has already disbelieved the illusion gains a +4 circumstance bonus on the Will save to disbelieve.",
    s: "CRB p. 209",
  },
  "ill:proof": {
    n: "Incontrovertible Proof",
    d: "Irrefutable physical proof (such as passing cleanly through an illusory wall) causes automatic disbelief with no save required.",
    s: "CRB p. 209",
  },
  "ill:fleeting": {
    n: "Fleeting Spell",
    d: "Halves duration (+0 slot; ineligible for permanent or <2-round spells) and allows swift-action dismissal with zero linger. Reduces resistance to being dispelled.",
    s: "UI p. 150",
  },
  "ill:mind-blank": {
    n: "Mind Blank Protection",
    d: "Shields a creature-targeted illusion from divination effects, preventing True Seeing from piercing it (targets one creature; cannot shield area figments).",
    s: "CRB p. 313",
  },
  "ill:shadow-reality": {
    n: "Shadow Magic Reality %",
    d: "On a successful Will disbelief save, Shadow spells deal their listed reality % in damage (Solid Shadows +20%, max 100%). Nondamaging Shadow Conjuration uses that % chance; nondamaging Shadow Evocation has 0% effect, and objects auto-disbelieve.",
    s: "CRB pp. 340–341 · UM p. 156",
  },

  // --- Subsystems Hub ---
  "sub:kineticist-burn": {
    n: "Kineticist Burn & Gather Power",
    d: "Each point of Burn deals 1 nonlethal damage per character level that cannot be healed until 8 hours of rest (daily cap 3 + Con mod; per-round cap scales by level). Gather Power reduces Burn cost with both hands free.",
    s: "OA p. 10",
  },
  "sub:psychic-cast": {
    n: "Psychic Magic & Phrenic Pool",
    d: "Psychic spells use Thought (+10 concentration DC unless centered as a move action) and Emotion components (blocked by fear or negative emotion). Spend Phrenic Pool points to amplify psychic spells.",
    s: "OA pp. 62, 144",
  },
  "sub:mesmerist-medium": {
    n: "Mesmerist Stare & Medium Influence",
    d: "Hypnotic Stare applies -2 Will (-3 at L8+, 30 ft., no save); Painful Stare triggers once/round. Medium suffers spirit influence penalty at 3+ Influence and becomes an NPC for 24 hours at 5 Influence.",
    s: "OA pp. 30–31, 39–42",
  },
  "sub:occultist-focus": {
    n: "Occultist Mental Focus",
    d: "Invest Mental Focus into implement schools each morning for passive Resonant Powers and Focus Powers. Unspent generic pool points can fuel implement powers at 2× cost.",
    s: "OA pp. 46–47",
  },
  "sub:mythic-power": {
    n: "Mythic Power, Surge & Amazing Initiative",
    d: "Spend 1 Mythic Power as an immediate action for Surge (add surge die to a d20) or at Tier 2+ as a free action for Amazing Initiative (+tier passive Init; +1 extra standard action, no spells).",
    s: "MA pp. 11–12",
  },
  "sub:tech-timeworn": {
    n: "Technology Charges & Timeworn",
    d: "Technological devices consume battery charges per activation. Timeworn devices cannot be recharged and suffer a 5% glitch chance on each use.",
    s: "TG p. 59",
  },
  "sub:cybertech-load": {
    n: "Cybertech Implantation Load",
    d: "Maximum implantation capacity equals the higher of your Constitution or Intelligence score. Exceeding capacity prevents safe implantation.",
    s: "TG p. 36",
  },

  // --- Character Builder ---
  "bldr:paizo-1pp": {
    n: "Paizo 1PP RAW",
    d: "Strict Paizo First-Party Pathfinder 1e rules with standard feat prerequisites and full combat feat chains.",
    s: "Default Ruleset",
  },
  "bldr:eitr-2021": {
    n: "Elephant in the Room (2021)",
    d: "Optional feat-tax variant: grants Risky Strike and Defensive Stance at BAB +1, universal Weapon Finesse, merged Dodge/Mobility, Fighter Weapon Group feats, consolidated maneuver feats, and auto-scaling TWF.",
    s: "Optional Ruleset",
  },
  "bldr:eitr-weapon-group": {
    n: "EitR Fighter Weapon Group",
    d: "Under Elephant in the Room (2021), this feat applies to an entire Fighter Weapon Group rather than a single weapon type.",
    s: "EitR 2021",
  },
  "bldr:defense-balance": {
    n: "Bench-Pressing Defense Balance",
    d: "Compares AC and Fortitude, Reflex, and Will saves against expected CR Bestiary benchmarks (0–100) to highlight lagging saves or over-invested AC.",
    s: "Build Inspector",
  },
});

function formatRuleCitation(citation: RuleCitation): string {
  const book = citation.book === "Core Rulebook" ? "CRB" : citation.book;
  return citation.page !== undefined ? `${book} p. ${citation.page}` : book;
}

function buildConditionTooltipDefs(): Readonly<Record<string, TooltipRecord>> {
  const map: Record<string, TooltipRecord> = {};
  for (const id of PF1_CONDITION_IDS) {
    const def = PF1_NEXT_CONDITIONS[id];
    map[`cond:${id.toLowerCase()}`] = Object.freeze({
      n: def.name,
      d: def.summary,
      s: formatRuleCitation(def.citation),
    });
  }
  return Object.freeze(map);
}

/**
 * Shared 36-condition tooltip registry (`cond:<id>`) derived directly from
 * `PF1_NEXT_CONDITIONS` in `module/combat-next/conditions-next.ts`.
 */
export const CONDITION_TOOLTIP_DEFS: Readonly<Record<string, TooltipRecord>> =
  buildConditionTooltipDefs();

export const TIER3_TOOLTIP_DEFS: Readonly<Record<string, TooltipRecord>> = Object.freeze({
  // --- Build Inspector / Bench-Pressing ---
  "insp:ogb": {
    n: "O / G / B Benchmark Bands",
    d: "Calibrated CR thresholds from printed Bestiary monsters: Orange (baseline minimum), Green (reliable standard), and Blue (strong specialist). Below Orange is Red (critical gap).",
    s: "Build Inspector",
  },
  "insp:op-low": {
    n: "Low-Op Band",
    d: "Casual or flavor-first optimization band (around Orange targets): viable for relaxed tables, though CR+2 encounters carry higher risk.",
    s: "Table Band",
  },
  "insp:op-standard": {
    n: "Standard Table Band",
    d: "Balanced everyday play band (around Green targets): matches standard Paizo Adventure Path assumptions without overshadowing teammates.",
    s: "Table Band",
  },
  "insp:op-high": {
    n: "High-Op Band",
    d: "Optimized specialist band (Blue targets and above): excels against tough CR+2/+3 fights; watch for Defense Imbalance or party spotlight gaps.",
    s: "Table Band",
  },

  // --- GM Party Monitor ---
  "gm:spotlight-gini": {
    n: "Spotlight Gini",
    d: "Measures combat output inequality across party members from 0.00 (even split) to 1.00 (single carry). Values above 0.35 flag one PC driving most of the fight.",
    s: "Encounter Tuner",
  },
  "gm:pc-down": {
    n: "PC Down Risk",
    d: "Simulated chance that at least one party member drops to 0 HP or below during the encounter (Balanced target zone: ≤55%).",
    s: "Encounter Tuner",
  },
  "gm:tpk-risk": {
    n: "TPK Risk",
    d: "Simulated probability of a Total Party Kill where every PC is defeated (Balanced target zone: ≤15%).",
    s: "Encounter Tuner",
  },

  // --- Chat Cards & Turn-Start Strip ---
  "chat:through-space": {
    n: "Acrobatics Through Space",
    d: "Moving through a threatened square uses Acrobatics vs. opponent CMD (half speed; +10 DC at full speed). Moving directly through an opponent's space raises the DC to CMD + 5 (+2 per extra opponent).",
    s: "CRB p. 87",
  },
  "turn:stabilize": {
    n: "Stabilize Check (Dying)",
    d: "At negative HP and dying, roll a DC 10 Constitution check (penalized by your negative HP total) at turn start to become stable, or lose 1 HP.",
    s: "CRB pp. 190, 566",
  },
  "turn:bleed": {
    n: "Bleed Damage",
    d: "Deals listed bleed damage at the start of your turn. Ends on a DC 15 Heal check or any magical healing; multiple bleed effects of the same type do not stack (highest applies).",
    s: "CRB p. 565",
  },
  "turn:burning": {
    n: "Burning (Extinguish Save)",
    d: "Takes 1d6 fire damage each round until extinguished with a DC 15 Reflex save (+4 if spending a full-round action to drop and roll on the ground).",
    s: "CRB p. 444",
  },
  "turn:fast-healing": {
    n: "Fast Healing",
    d: "Automatically restores listed HP (and equal nonlethal) at the start of each turn while alive. Extraordinary ability: never clears bleed and cannot revive a dead creature.",
    s: "Bestiary p. 300",
  },
  "turn:regeneration": {
    n: "Regeneration",
    d: "Restores listed HP (and equal nonlethal) at turn start and prevents death from HP damage unless suppressed for 1 round by a listed damage type dealing >0 damage. Extraordinary ability: does not stop bleed.",
    s: "Bestiary p. 303",
  },
  "turn:concentration": {
    n: "Maintain Concentration",
    d: "Maintaining a Concentration-duration spell requires a standard action each round; taking damage forces a Concentration check (DC 10 + damage dealt + spell level).",
    s: "CRB p. 206",
  },

  // --- NPC Compact Sheet Defenses ---
  "npc:dr": {
    n: "Damage Reduction (DR)",
    d: "Subtracts listed value from physical weapon and natural attack damage unless bypassed (DR/X and Y requires both; +1 magic, +3 cold iron/silver, +4 adamantine, +5 alignment). Does not reduce energy, spells, or force.",
    s: "CRB p. 562",
  },
  "npc:er": {
    n: "Energy Resistance (ER)",
    d: "Subtracts listed value from each instance of matching energy damage (acid, cold, electricity, fire, sonic) before HP loss.",
    s: "CRB p. 563",
  },
  "npc:sr": {
    n: "Spell Resistance (SR)",
    d: "Casters of SR: Yes spells and SLAs must succeed on a caster level check (1d20 + CL ≥ SR) or the spell has no effect on this creature.",
    s: "CRB p. 564",
  },
  "npc:immune": {
    n: "Immunities",
    d: "Takes zero damage or suffers no effect from listed energy types, conditions, or spell descriptors.",
    s: "Bestiary p. 301",
  },
  "npc:weak": {
    n: "Weaknesses & Vulnerabilities",
    d: "Takes +50% damage from vulnerable energy types (rounded down) regardless of whether a saving throw succeeds, plus any listed weakness penalties.",
    s: "Bestiary p. 305",
  },
  "npc:regen": {
    n: "Regeneration",
    d: "Heals listed HP (and equal nonlethal) at turn start and prevents HP death unless suppressed for 1 round by a listed damage type dealing >0 damage (Ex; does not stop bleed).",
    s: "Bestiary p. 303",
  },
  "npc:fast-healing": {
    n: "Fast Healing",
    d: "Heals listed HP (and equal nonlethal) at turn start while alive. Cannot revive a dead creature and does not stop bleed.",
    s: "Bestiary p. 300",
  },

  // --- NPC Compact Sheet Universal Monster Rules (UMRs) ---
  "umr:grab": {
    n: "Grab (Ex)",
    d: "On a hit with the listed attack against a target up to its size, starts a grapple as a free action (+4 racial CMB; does not provoke AoO). May hold with one limb at -20 to avoid gaining grappled.",
    s: "Bestiary p. 301",
  },
  "umr:pounce": {
    n: "Pounce (Ex)",
    d: "When making a charge, can make a full attack (including rake attacks if it also has the Rake ability).",
    s: "Bestiary p. 302",
  },
  "umr:rake": {
    n: "Rake (Ex)",
    d: "Gains extra claw attacks against a foe it begins its turn grappling (or during a Pounce charge).",
    s: "Bestiary p. 303",
  },
  "umr:trample": {
    n: "Trample (Ex)",
    d: "Full-round action to move up to 2× speed through creatures at least one size smaller. Targets choose either an AoO at -4 (no save) or a Reflex save for half damage.",
    s: "Bestiary p. 305",
  },
  "umr:incorporeal": {
    n: "Incorporeal (Ex)",
    d: "Immune to nonmagical attacks; takes half damage from magic weapons, spells, and SLAs (full from force and ghost touch). Adds Cha (min +1) deflection AC and moves through solid objects.",
    s: "Bestiary p. 301",
  },
  "umr:swarm": {
    n: "Swarm Traits",
    d: "Auto-hits occupied squares with Distraction (Fort save or nauseated 1 round). Fine/Diminutive immune to weapon damage (Tiny takes half); +50% damage from area/splash; immune to crits, flanking, and most maneuvers.",
    s: "Bestiary p. 315",
  },
  "umr:rend": {
    n: "Rend (Ex)",
    d: "If two or more listed natural attacks hit the same target in one round, automatically deals extra tearing damage (max once per round per target).",
    s: "Bestiary p. 303",
  },
  "umr:constrict": {
    n: "Constrict (Ex)",
    d: "Deals extra crushing damage automatically whenever it succeeds on a grapple check (including initial Grab).",
    s: "Bestiary p. 298",
  },
  "umr:swallow-whole": {
    n: "Swallow Whole (Ex)",
    d: "On a maintained grapple check against a foe at least one size smaller, swallows the target (grappled inside, automatic crush/acid damage). Cut free by dealing 1/10 max HP with light piercing/slashing vs. AC 10 + half natural armor.",
    s: "Bestiary p. 305",
  },
  "umr:breath-weapon": {
    n: "Breath Weapon (Su)",
    d: "Standard action area attack (cone or line) allowing a Reflex save for half damage (typically DC 10 + ½ HD + Con mod) with a listed recharge interval; does not provoke AoOs.",
    s: "Bestiary p. 298",
  },
  "umr:ferocity": {
    n: "Ferocity (Ex)",
    d: "Remains conscious and can continue fighting while disabled or dying below 0 HP, though staggered and losing 1 HP per round until stabilized or dead at -Con.",
    s: "Bestiary p. 300",
  },
  "umr:frightful-presence": {
    n: "Frightful Presence (Ex)",
    d: "Triggered by attacking, charging, or flying overhead: foes within range must pass a Will save or become shaken (or panicked if ≤4 HD). Passing grants 24-hour immunity.",
    s: "Bestiary p. 300",
  },
  "umr:poison": {
    n: "Poison (Ex)",
    d: "Exposure forces a Fortitude save (DC 10 + ½ HD + Con mod) on onset and each listed frequency interval until cured by consecutive saves or duration ends.",
    s: "Bestiary p. 302",
  },
  "umr:disease": {
    n: "Disease (Ex/Su)",
    d: "Contracted targets save after onset and at each listed frequency interval or suffer listed ability/condition effects until cured by consecutive Fortitude saves.",
    s: "Bestiary p. 299",
  },
  "umr:energy-drain": {
    n: "Energy Drain (Su)",
    d: "Inflicts negative levels on hit (-1 attacks, saves, skills, checks, CMB/CMD, CL, and -5 max HP each) and grants the attacker +5 temp HP per level drained (1 hr). Fort save after 24 hours to remove.",
    s: "Bestiary p. 300",
  },
  "umr:gaze": {
    n: "Gaze Attack (Su)",
    d: "Creatures within range looking at the monster must save at the start of their turn. Averting eyes gives 50% chance to avoid saving (grants monster concealment); blindfolding avoids saving (total concealment).",
    s: "Bestiary p. 300",
  },
  "umr:web": {
    n: "Web (Ex)",
    d: "Ranged touch attack (max 50 ft., 10-ft. increment) entangling the target as a net. Escape via Escape Artist or Strength check (DC = web DC) or by slashing/burning the webbing.",
    s: "Bestiary p. 305",
  },
  "umr:see-in-darkness": {
    n: "See in Darkness (Su)",
    d: "Sees perfectly in darkness of any kind, including magical Deeper Darkness.",
    s: "Bestiary p. 304",
  },
  "umr:blindsight": {
    n: "Blindsight (Ex)",
    d: "Pinpoints creatures and objects within listed range without sight, negating darkness, invisibility, and most concealment (still blocked by total cover/line of effect).",
    s: "Bestiary p. 298",
  },
  "umr:blindsense": {
    n: "Blindsense (Ex)",
    d: "Notices and pinpoints creature squares within listed range without sight, but unseen foes still retain total concealment (50% miss chance).",
    s: "Bestiary p. 298",
  },
  "umr:tremorsense": {
    n: "Tremorsense (Ex)",
    d: "Automatically pinpoints anything in contact with the ground within listed range. Cannot detect flying, levitating, or incorporeal creatures.",
    s: "Bestiary p. 305",
  },
  "umr:scent": {
    n: "Scent (Ex)",
    d: "Detects approaching creatures within 30 ft. (60 ft. upwind, 15 ft. downwind), identifies direction as a move action, and pinpoints any creature within 5 ft.",
    s: "Bestiary p. 304",
  },
  "umr:telepathy": {
    n: "Telepathy (Su)",
    d: "Communicates silently with any creature within listed range that has a language (no shared language required).",
    s: "Bestiary p. 305",
  },
  "umr:change-shape": {
    n: "Change Shape (Su)",
    d: "Standard action polymorph ability to assume listed forms as the referenced polymorph spell (grants +10 Disguise to appear as that type).",
    s: "Bestiary p. 298",
  },
  "umr:amorphous": {
    n: "Amorphous (Ex)",
    d: "Immune to precision damage (such as Sneak Attack) and critical hits, and cannot be flanked.",
    s: "Bestiary p. 298",
  },
  "umr:flight": {
    n: "Flight (Ex/Su)",
    d: "Fly speed with maneuverability modifier to Fly checks: Clumsy -8, Poor -4, Average +0, Good +4, Perfect +8. Hovering requires DC 15 Fly; winged flyers fall if taking damage and failing DC 10 Fly.",
    s: "Bestiary p. 300 · CRB p. 96",
  },
});

const NPC_DEFENSE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  dr: "npc:dr",
  "damage-reduction": "npc:dr",
  er: "npc:er",
  resist: "npc:er",
  resistance: "npc:er",
  "energy-resistance": "npc:er",
  sr: "npc:sr",
  "spell-resistance": "npc:sr",
  immune: "npc:immune",
  immunities: "npc:immune",
  weak: "npc:weak",
  weakness: "npc:weak",
  weaknesses: "npc:weak",
  vulnerability: "npc:weak",
  vulnerabilities: "npc:weak",
  regen: "npc:regen",
  regeneration: "npc:regen",
  "fast-healing": "npc:fast-healing",
  fasthealing: "npc:fast-healing",
});

function slugifyTooltipKey(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function getConditionTooltipRef(conditionId: string): string | null {
  if (typeof conditionId !== "string") return null;
  const trimmed = conditionId.trim();
  if (!trimmed) return null;
  const stripped = trimmed.toLowerCase().startsWith("cond:")
    ? trimmed.slice(5).trim()
    : trimmed;
  if (!stripped) return null;
  const directKey = `cond:${stripped.toLowerCase().replaceAll("_", "-")}`;
  if (Object.hasOwn(CONDITION_TOOLTIP_DEFS, directKey)) {
    return directKey;
  }
  const resolved = resolveConditionId(stripped);
  if (resolved) {
    const ref = `cond:${resolved}`;
    if (Object.hasOwn(CONDITION_TOOLTIP_DEFS, ref)) {
      return ref;
    }
  }
  return null;
}

export function getNpcDefenseTooltipRef(key: string): string | null {
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  const withoutPrefix = trimmed.toLowerCase().startsWith("npc:")
    ? trimmed.slice(4).trim()
    : trimmed;
  const slug = slugifyTooltipKey(withoutPrefix);
  if (!slug) return null;
  const direct = `npc:${slug}`;
  if (Object.hasOwn(TIER3_TOOLTIP_DEFS, direct)) {
    return direct;
  }
  if (Object.hasOwn(NPC_DEFENSE_ALIASES, slug)) {
    const mapped = NPC_DEFENSE_ALIASES[slug]!;
    return Object.hasOwn(TIER3_TOOLTIP_DEFS, mapped) ? mapped : null;
  }
  return null;
}

export function getUmrTooltipRef(nameOrKey: string): string | null {
  if (typeof nameOrKey !== "string") return null;
  const trimmed = nameOrKey.trim();
  if (!trimmed) return null;
  const withoutPrefix = trimmed.toLowerCase().startsWith("umr:")
    ? trimmed.slice(4).trim()
    : trimmed;
  const slug = slugifyTooltipKey(withoutPrefix);
  if (!slug) return null;
  const direct = `umr:${slug}`;
  if (Object.hasOwn(TIER3_TOOLTIP_DEFS, direct)) {
    return direct;
  }
  const withoutRange = withoutPrefix
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+\d+\s*(?:ft\.?|feet|miles?|rounds?|\/\w+)\b.*$/i, "")
    .trim();
  const rangeSlug = slugifyTooltipKey(withoutRange);
  if (rangeSlug) {
    const rangeRef = `umr:${rangeSlug}`;
    if (Object.hasOwn(TIER3_TOOLTIP_DEFS, rangeRef)) {
      return rangeRef;
    }
  }
  return null;
}

export function getGripTooltipRef(grip: WeaponGrip): string | null {
  return Object.hasOwn(GRIP_TOOLTIP_DEFS, grip) ? `grip:${grip}` : null;
}

export function getTraitTooltipRef(traitKey: string): string | null {
  return Object.hasOwn(WEAPON_TRAIT_TOOLTIP_DEFS, traitKey) ? `trait:${traitKey}` : null;
}

export function getManeuverTooltipRef(maneuverId: CombatManeuverId): string | null {
  return Object.hasOwn(MANEUVER_TOOLTIP_DEFS, maneuverId) ? `maneuver:${maneuverId}` : null;
}

function buildStaticTooltipRecordMap(): Readonly<Record<string, TooltipRecord>> {
  const map: Record<string, TooltipRecord> = {};
  for (const [key, def] of Object.entries(GRIP_TOOLTIP_DEFS)) {
    map[`grip:${key}`] = def;
  }
  for (const [key, def] of Object.entries(WEAPON_TRAIT_TOOLTIP_DEFS)) {
    map[`trait:${key}`] = def;
  }
  for (const [key, def] of Object.entries(MANEUVER_TOOLTIP_DEFS)) {
    map[`maneuver:${key}`] = def;
  }
  return Object.freeze(map);
}

export const TIER1_STATIC_TOOLTIP_DEFINITIONS: Readonly<Record<string, TooltipRecord>> =
  buildStaticTooltipRecordMap();

export const ALL_DEFAULT_TOOLTIP_DEFINITIONS: Readonly<Record<string, TooltipRecord>> = Object.freeze({
  ...TIER1_STATIC_TOOLTIP_DEFINITIONS,
  ...TIER2_TOOLTIP_DEFS,
  ...CONDITION_TOOLTIP_DEFS,
  ...TIER3_TOOLTIP_DEFS,
});

/**
 * Registers all Tier-1 static `data-tt-ref` definitions (grips, weapon/DR traits,
 * and combat maneuvers) into the shared global portal tooltip registry.
 */
export function registerTier1TooltipDefinitions(): void {
  registerGlobalTooltipDefinitions(TIER1_STATIC_TOOLTIP_DEFINITIONS);
}

/**
 * Registers all default Tier-1, Tier-2, 36-condition, and Tier-3 `data-tt-ref`
 * definitions into the shared global portal tooltip registry.
 */
export function registerDefaultTooltipDefinitions(): void {
  registerGlobalTooltipDefinitions(ALL_DEFAULT_TOOLTIP_DEFINITIONS);
}

function formatResourceCost(tx: ResourcePoolTransaction | null | undefined): string | null {
  if (!tx || tx.amount <= 0) return null;
  const normalizedTag = tx.poolTag.trim().toLowerCase().replaceAll("_", "-");
  const rawLabel = (Object.hasOwn(POOL_TAG_LABELS, normalizedTag) ? POOL_TAG_LABELS[normalizedTag] : null)
    ?? tx.poolTag.trim().replaceAll(/[_-]+/g, " ");
  const period = String(tx.per ?? "use").trim().toLowerCase();

  if (period === "round") {
    const base = rawLabel.replace(/\s+rounds?$/i, "");
    return `Costs ${tx.amount} ${base}/round`;
  }

  const unit = tx.amount === 1 || rawLabel.endsWith("s") ? rawLabel : `${rawLabel}s`;
  if (period === "minute") {
    return `Costs ${tx.amount} ${unit}/min`;
  }
  if (period === "day") {
    return `Costs ${tx.amount} ${unit}/day`;
  }
  return `Costs ${tx.amount} ${unit}`;
}

function buildScaledStanceDesc(option: string, bab: number): StaticStanceEntry | null {
  const safeBab = Math.max(0, Math.floor(Number.isFinite(bab) ? bab : 0));
  const step = 1 + Math.floor(safeBab / 4);
  const dmg1h = step * 2;
  const dmg2h = step * 3;
  const dmgOff = step;
  const babPrefix = safeBab < 1 ? "Requires BAB +1. " : "";

  switch (option) {
    case "self:mode:power-attack":
      return {
        desc: `${babPrefix}Trade -${step} melee attack/CMB for +${dmg1h} damage (+${dmg2h} two-handed or sole natural, +${dmgOff} off-hand/secondary) at BAB +${safeBab} until your next turn. Excludes touch attacks; light/unarmed weapons never get 2H scaling.`,
        actionOverride: "Free on melee attack",
        source: "CRB p. 131",
      };
    case "self:mode:deadly-aim":
      return {
        desc: `${babPrefix}Trade -${step} ranged attack for +${dmg1h} ranged damage at BAB +${safeBab} until your next turn. Applies to firearm touch attacks; excludes rays, spell touch attacks, and splash weapons.`,
        actionOverride: "Free on ranged attack",
        source: "CRB p. 121",
      };
    case "self:mode:piranha-strike":
      return {
        desc: `${babPrefix}Trade -${step} melee attack/CMB with light weapons for +${dmg1h} damage (+${dmgOff} off-hand/secondary) at BAB +${safeBab} until your next turn. Excludes touch attacks; cannot combine with Power Attack.`,
        actionOverride: "Free on light melee attack",
        source: "Sargava p. 25",
      };
    case "self:mode:combat-expertise":
      return {
        desc: `${babPrefix}Trade -${step} melee attack for +${step} dodge bonus to AC at BAB +${safeBab} until your next turn (penalty also applies to CMB). Cannot be used while raging.`,
        actionOverride: "Free on melee attack",
        source: "CRB p. 119",
      };
    case "self:mode:risky-strike":
      return {
        desc: `${babPrefix}Trade -${step} attack/CMB for +${dmg1h} damage (+${dmg2h} non-light 2H melee or sole natural, +${dmgOff} off-hand/secondary) at BAB +${safeBab} until your next turn. Applies to melee and ranged attacks (excludes rays, spell touch, and splash weapons).`,
        actionOverride: "Free on attack",
        source: "EitR 2021",
      };
    case "self:mode:defensive-stance":
      return {
        desc: `${babPrefix}Trade -${step} melee attack for +${step} dodge bonus to AC at BAB +${safeBab} until your next turn (penalty also applies to CMB). Cannot be used while raging.`,
        actionOverride: "Free on melee attack",
        source: "EitR 2021",
      };
    default:
      return null;
  }
}

function safePositiveLevel(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const lvl = Math.floor(value);
  return lvl >= 1 ? lvl : null;
}

function buildClassVariantStanceDesc(input: BuildStanceTooltipInput): StaticStanceEntry | null {
  switch (input.option) {
    case "self:mode:rage": {
      const barbLvl = safePositiveLevel(input.barbarianLevel);
      if (input.isUnchainedBarbarian === undefined && barbLvl === null) {
        return null;
      }
      const isUnchained = input.isUnchainedBarbarian === true;
      const tierLabel = barbLvl !== null
        ? (barbLvl >= 20 ? "Mighty Rage" : (barbLvl >= 11 ? "Greater Rage" : "Rage"))
        : "Rage";
      const step = barbLvl !== null
        ? (barbLvl >= 20 ? 4 : (barbLvl >= 11 ? 3 : 2))
        : 2;

      if (isUnchained) {
        const desc = barbLvl !== null
          ? `Unchained ${tierLabel} (L${barbLvl}): +${step} untyped melee attack/damage, thrown damage, and Will saves, +${step * barbLvl} temp HP (1-min cooldown), and -2 AC. Cannot enter while fatigued/exhausted or combine with Bloodrage; blocks spells and Combat Expertise.`
          : "Unchained Rage: +2/+3/+4 untyped melee attack/damage, thrown damage, and Will saves (+2/+3/+4 temp HP/Barbarian level, 1-min cooldown) at L1/L11/L20, and -2 AC. Cannot enter while fatigued/exhausted or combine with Bloodrage; blocks spells and Combat Expertise.";
        return { desc, source: "PU p. 10" };
      }

      const strCon = step * 2;
      const desc = barbLvl !== null
        ? `Core ${tierLabel} (L${barbLvl}): +${strCon} morale Str and Con (+${step} real HP/HD), +${step} morale Will saves, and -2 AC. Cannot enter while fatigued/exhausted or combine with Bloodrage; blocks spells and Combat Expertise, and causes fatigue when ended.`
        : "Core Rage: +4/+6/+8 morale Str and Con (+2/+3/+4 real HP/HD), +2/+3/+4 morale Will saves at L1/L11/L20, and -2 AC. Cannot enter while fatigued/exhausted or combine with Bloodrage; blocks spells and Combat Expertise, and causes fatigue when ended.";
      return { desc, source: "CRB p. 32" };
    }

    case "self:mode:flurry-of-blows": {
      const monkLvl = safePositiveLevel(input.monkLevel);
      const brawlerLvl = safePositiveLevel(input.brawlerLevel);
      if (
        input.isBrawlerFlurry === undefined
        && input.isUnchainedMonk === undefined
        && monkLvl === null
        && brawlerLvl === null
      ) {
        return null;
      }

      const useBrawler = input.isBrawlerFlurry === true
        || (brawlerLvl !== null && monkLvl === null && input.isUnchainedMonk !== true);
      if (useBrawler) {
        if (brawlerLvl !== null) {
          if (brawlerLvl < 2) {
            return {
              desc: "Brawler's Flurry unlocks at Brawler L2. Full-attack routine with unarmed, close, or monk weapons (light armor allowed; no shield; cannot combine with Two-Weapon Fighting).",
              actionOverride: "Full-round attack",
              source: "ACG p. 24",
            };
          }
          const extraCount = brawlerLvl >= 15 ? 3 : (brawlerLvl >= 8 ? 2 : 1);
          const twfTier = brawlerLvl >= 15 ? "Greater TWF" : (brawlerLvl >= 8 ? "Improved TWF" : "TWF");
          const extraText = extraCount === 1 ? "1 extra attack" : `${extraCount} extra attacks`;
          return {
            desc: `Brawler's Flurry (L${brawlerLvl}): ${extraText} (${twfTier}, -2 to all attacks, 1× Str/PA) using unarmed, close, or monk weapons. Allows light armor (no shield); cannot combine with Two-Weapon Fighting.`,
            actionOverride: "Full-round attack",
            source: "ACG p. 24",
          };
        }
        return {
          desc: "Brawler's Flurry (L2+): Grants TWF/ITWF/GTWF extra attacks at L2/L8/L15 (-2 to all attacks, 1× Str/PA) using unarmed, close, or monk weapons. Allows light armor (no shield); cannot combine with Two-Weapon Fighting.",
          actionOverride: "Full-round attack",
          source: "ACG p. 24",
        };
      }

      if (input.isUnchainedMonk === true) {
        if (monkLvl !== null) {
          const extraCount = monkLvl >= 11 ? 2 : 1;
          const extraText = extraCount === 1 ? "1 extra attack" : "2 extra attacks";
          return {
            desc: `Unchained Monk Flurry (L${monkLvl}): ${extraText} at highest BAB with no attack penalty using unarmed strikes or monk weapons. Requires no armor or shield; cannot combine with Two-Weapon Fighting.`,
            actionOverride: "Full-round attack",
            source: "PU p. 15",
          };
        }
        return {
          desc: "Unchained Monk Flurry: 1 extra attack at highest BAB (2 at L11+) with no attack penalty using unarmed strikes or monk weapons. Requires no armor or shield; cannot combine with Two-Weapon Fighting.",
          actionOverride: "Full-round attack",
          source: "PU p. 15",
        };
      }

      if (monkLvl !== null) {
        const extraCount = monkLvl >= 15 ? 3 : (monkLvl >= 8 ? 2 : 1);
        const twfTier = monkLvl >= 15 ? "Greater TWF" : (monkLvl >= 8 ? "Improved TWF" : "TWF");
        const extraText = extraCount === 1 ? "1 extra attack" : `${extraCount} extra attacks`;
        return {
          desc: `Chained Monk Flurry (L${monkLvl}): Treats Monk level as BAB (+${monkLvl}) with ${extraText} (${twfTier}, -2 to all attacks, 1× Str/PA) using unarmed strikes or monk weapons. Requires no armor or shield; cannot combine with Two-Weapon Fighting.`,
          actionOverride: "Full-round attack",
          source: "CRB p. 57",
        };
      }
      return {
        desc: "Chained Monk Flurry: Treats Monk level as BAB with TWF/ITWF/GTWF extra attacks at L1/L8/L15 (-2 to all attacks, 1× Str/PA) using unarmed strikes or monk weapons. Requires no armor or shield; cannot combine with Two-Weapon Fighting.",
        actionOverride: "Full-round attack",
        source: "CRB p. 57",
      };
    }

    case "self:mode:inspire-courage": {
      const bardLvl = safePositiveLevel(input.bardLevel);
      if (bardLvl === null) return null;
      const bonus = bardLvl >= 17 ? 4 : (bardLvl >= 11 ? 3 : (bardLvl >= 5 ? 2 : 1));
      return {
        desc: `Allies who perceive your performance gain +${bonus} competence to weapon attack and damage rolls and +${bonus} morale on saves vs. charm and fear (Bard L${bardLvl}). Maintain as a free action.`,
        source: "CRB p. 37",
      };
    }

    case "self:mode:inspire-competence": {
      const bardLvl = safePositiveLevel(input.bardLevel);
      if (bardLvl === null || bardLvl < 3) return null;
      const bonus = bardLvl >= 19 ? 6 : (bardLvl >= 15 ? 5 : (bardLvl >= 11 ? 4 : (bardLvl >= 7 ? 3 : 2)));
      return {
        desc: `One ally within 30 ft. (not yourself) gains a +${bonus} competence bonus on checks with a chosen skill while able to hear you (Bard L${bardLvl}). Maintain as a free action.`,
        source: "CRB p. 37",
      };
    }

    case "self:mode:inspired-rage": {
      const skaldLvl = safePositiveLevel(input.skaldLevel);
      if (skaldLvl === null) return null;
      const willBonus = skaldLvl >= 16 ? 3 : (skaldLvl >= 8 ? 2 : 1);
      const strConBonus = willBonus * 2;
      return {
        desc: `Willing allies gain +${strConBonus} morale Str and Con, +${willBonus} morale Will saves, and -1 AC (Skald L${skaldLvl}; or substitute their own Rage values) with no post-rage fatigue. Blocks spellcasting and concentration except for the Skald's own Skald spells.`,
        source: "ACG p. 50",
      };
    }

    case "self:mode:studied-target": {
      const slayerLvl = safePositiveLevel(input.slayerLevel);
      if (slayerLvl === null) return null;
      const bonus = Math.min(5, 1 + Math.floor(slayerLvl / 5));
      const targetText = bonus === 1 ? "1 target" : `up to ${bonus} targets`;
      const actionNote = slayerLvl >= 7
        ? "Swift action (or free on Sneak Attack)"
        : "Move action (Swift at L7+ or free on Sneak Attack)";
      return {
        desc: `Grants +${bonus} untyped bonus to weapon attack/damage, Bluff, Knowledge, Perception, Sense Motive, Survival, and Slayer DCs vs. ${targetText} (Slayer L${slayerLvl}). ${actionNote}.`,
        actionOverride: slayerLvl >= 7 ? "Swift action" : "Move action",
        source: "ACG p. 53",
      };
    }

    case "self:mode:studied-combat": {
      const invLvl = safePositiveLevel(input.investigatorLevel);
      if (invLvl === null) return null;
      const bonus = Math.max(1, Math.floor(invLvl / 2));
      const desc = invLvl >= 4
        ? `Grants +${bonus} insight to melee attack and damage vs. one target for Int mod rounds (min 1; Investigator L${invLvl}); 24-hour target lockout unless spending 2 Inspiration. Ending early enables Studied Strike.`
        : `Unlocks at Investigator L4 (+${bonus} insight to melee attack and damage vs. one target for Int mod rounds, min 1; 24-hour lockout unless spending 2 Inspiration). Ending early enables Studied Strike.`;
      return {
        desc,
        source: "ACG p. 31",
      };
    }

    case "self:mode:quarry": {
      const rangerLvl = safePositiveLevel(input.rangerLevel);
      const slayerLvl = safePositiveLevel(input.slayerLevel);
      if (input.hasImprovedQuarry === undefined && rangerLvl === null && slayerLvl === null) {
        return null;
      }
      const isImproved = input.hasImprovedQuarry === true
        || (input.hasImprovedQuarry !== false && ((rangerLvl !== null && rangerLvl >= 19) || (slayerLvl !== null && slayerLvl >= 19)));
      const source = slayerLvl !== null && rangerLvl === null ? "ACG p. 55" : "CRB p. 66";
      if (isImproved) {
        return {
          desc: "Improved Quarry: Designate one favored/studied target as a free action for +4 insight to attack, automatic critical threat confirmation, and Take 10 on Survival tracking (10-min cooldown).",
          actionOverride: "Free action",
          source,
        };
      }
      return {
        desc: "Quarry: Designate one favored/studied target as a standard action for +2 insight to attack, automatic critical threat confirmation, and Take 10 on Survival tracking.",
        actionOverride: "Standard action",
        source,
      };
    }

    case "self:mode:debilitating-injury": {
      const rogueLvl = safePositiveLevel(input.unchainedRogueLevel);
      if (rogueLvl === null) return null;
      if (rogueLvl < 4) {
        return {
          desc: "Unlocks at Unchained Rogue L4. Sneak attack inflicts Bewildered (-2 AC, extra vs. you), Disoriented (-2 atk, extra vs. you), or Hampered (half speed, no 5-ft. step) for 1 round.",
          actionOverride: "On sneak attack",
          source: "PU p. 21",
        };
      }
      const vsSelf = rogueLvl >= 16 ? -8 : (rogueLvl >= 10 ? -6 : -4);
      const doubleNote = rogueLvl >= 10 ? "; Double Debilitation allows 2 active" : "";
      return {
        desc: `Sneak attack (Unchained Rogue L${rogueLvl}${doubleNote}) inflicts Bewildered (-2 AC, ${vsSelf} vs. you), Disoriented (-2 atk, ${vsSelf} vs. you), or Hampered (half speed, no 5-ft. step) for 1 round.`,
        actionOverride: "On sneak attack",
        source: "PU p. 21",
      };
    }

    default:
      return null;
  }
}

/**
 * Resolves concise title, rules-reminder description, and action/source metadata
 * for any combat stance, class mode, or situational toggle in the Roll Options Dock.
 */
export function buildStanceTooltip(input: BuildStanceTooltipInput): ResolvedTooltipContent {
  const scaled = buildScaledStanceDesc(input.option, input.bab)
    ?? buildClassVariantStanceDesc(input);
  const staticEntry = scaled ?? (Object.hasOwn(STATIC_STANCE_TOOLTIPS, input.option) ? STATIC_STANCE_TOOLTIPS[input.option] : undefined);

  const actionLabel = ACTION_COST_LABELS[input.actionCost] ?? "Free action";
  const costLabel = formatResourceCost(input.resourceTransaction);

  let desc = staticEntry?.desc
    ?? `Toggle ${input.label} (${actionLabel.toLowerCase()}).`;

  if (input.option === "self:mode:judgment" && input.maxActiveSuboptions && input.maxActiveSuboptions > 1) {
    desc = `${desc} Up to ${input.maxActiveSuboptions} simultaneous judgments active.`;
  }

  if (input.suppressedBy) {
    const blocker = input.suppressedByLabel?.trim() || input.suppressedBy;
    desc = `Disabled while ${blocker} is active. ${desc}`;
  }

  const metaParts: string[] = [];
  const effectiveAction = staticEntry?.actionOverride ?? actionLabel;
  if (effectiveAction) {
    metaParts.push(effectiveAction);
  }
  if (staticEntry?.source) {
    metaParts.push(staticEntry.source);
  }
  if (costLabel && !metaParts.some((m) => m.includes(costLabel))) {
    metaParts.push(costLabel);
  }

  return Object.freeze({
    title: input.label,
    desc,
    meta: metaParts.length > 0 ? metaParts.join(" · ") : null,
  });
}
