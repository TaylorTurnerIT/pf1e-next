/**
 * Pure-TS Context-Aware Token HUD Quick Strip Builder (Phase B2).
 *
 * Orders quick actions based on right-clicked token relationship and immediate combat state:
 * - Owned token: surfaces `Stand Up` first when prone, orders strikes by immediate reach to target,
 *   caps visible chips to `maxVisible` (default 5) + `⋯` overflow toggle.
 * - Hostile enemy token: offers `Target` + immediate in-reach strike chips from controlled PC
 *   (NEVER exposes enemy HP, AC, or defenses).
 * - Friendly ally token: offers confirm-first healing item/spell chips if controlled PC carries healing
 *   (NEVER silently spends charges or consumables).
 */

export interface HudStrikeSummary {
  readonly id: string;
  readonly name: string;
  readonly img?: string;
  readonly itemType?: string;
  readonly isMelee?: boolean;
  readonly minReachFt?: number;
  readonly maxReachFt?: number;
  readonly rangeIncrementFt?: number;
  readonly uses?: number | null;
  readonly maxUses?: number | null;
  readonly isCharged?: boolean;
  readonly isHealing?: boolean;
}

export interface HudTokenSummary {
  readonly id: string;
  readonly name: string;
  readonly isOwner: boolean;
  readonly isHostile: boolean;
  readonly isFriendly: boolean;
  readonly isProne: boolean;
  readonly distanceToControlledFt?: number | null;
}

export type HudQuickChipAction =
  | "hudStandUp"
  | "hudQuickStrike"
  | "hudTarget"
  | "hudHeal"
  | "hudIdentify"
  | "hudOverflow";

export interface HudQuickChip {
  readonly id: string;
  readonly action: HudQuickChipAction;
  readonly label: string;
  readonly itemId?: string;
  readonly itemType?: string;
  readonly sourceActorId?: string;
  readonly targetTokenId?: string;
  readonly img?: string;
  readonly inReach: boolean;
  readonly priority: number;
  readonly usesLabel?: string;
}

export interface TokenHudQuickStrip {
  readonly context: "owned" | "hostile" | "ally" | "neutral";
  readonly visibleChips: readonly HudQuickChip[];
  readonly overflowChips: readonly HudQuickChip[];
  readonly hasOverflow: boolean;
}

export interface BuildTokenHudQuickStripInput {
  readonly hudToken: HudTokenSummary;
  readonly hudStrikes?: readonly HudStrikeSummary[];
  readonly controlledActorId?: string | null;
  readonly controlledStrikes?: readonly HudStrikeSummary[];
  readonly currentTargetDistanceFt?: number | null;
  readonly isAlreadyTargeted?: boolean;
  readonly canIdentify?: boolean;
  readonly canIdentifyFriendly?: boolean;
  readonly maxVisible?: number;
}

function isStrikeInReach(strike: HudStrikeSummary, distanceFt: number | null | undefined): boolean {
  if (distanceFt === null || distanceFt === undefined || !Number.isFinite(distanceFt)) return true;
  if (strike.isMelee !== false) {
    const minFt = Number(strike.minReachFt ?? 0);
    const maxFt = Number(strike.maxReachFt ?? 5);
    return distanceFt >= minFt && distanceFt <= maxFt;
  }
  const rangeInc = Number(strike.rangeIncrementFt ?? 30);
  return distanceFt <= rangeInc * 5;
}

function formatUsesLabel(strike: HudStrikeSummary): string | undefined {
  if (!strike.isCharged || strike.uses === null || strike.uses === undefined) return undefined;
  return strike.maxUses ? `${strike.uses}/${strike.maxUses}` : `${strike.uses}`;
}

export function buildTokenHudQuickStrip(input: BuildTokenHudQuickStripInput): TokenHudQuickStrip {
  const maxVisible = Math.max(1, Math.min(8, Number(input.maxVisible ?? 5)));
  const { hudToken } = input;
  const chips: HudQuickChip[] = [];
  let context: TokenHudQuickStrip["context"] = "neutral";

  if (hudToken.isOwner) {
    context = "owned";
    if (hudToken.isProne) {
      chips.push({
        id: "stand-up",
        action: "hudStandUp",
        label: "Stand Up",
        targetTokenId: hudToken.id,
        inReach: true,
        priority: 0,
      });
    }
    const orderedStrikes = [...(input.hudStrikes ?? [])].sort((a, b) => {
      const aReach = isStrikeInReach(a, input.currentTargetDistanceFt) ? 0 : 1;
      const bReach = isStrikeInReach(b, input.currentTargetDistanceFt) ? 0 : 1;
      if (aReach !== bReach) return aReach - bReach;
      return a.name.localeCompare(b.name);
    });
    for (let i = 0; i < orderedStrikes.length; i += 1) {
      const st = orderedStrikes[i]!;
      const inReach = isStrikeInReach(st, input.currentTargetDistanceFt);
      chips.push({
        id: `strike-${st.id}`,
        action: "hudQuickStrike",
        label: st.name,
        itemId: st.id,
        itemType: st.itemType ?? "attack",
        img: st.img,
        inReach,
        priority: (inReach ? 10 : 50) + i,
        usesLabel: formatUsesLabel(st),
      });
    }
  } else if (hudToken.isHostile) {
    context = "hostile";
    chips.push({
      id: "target-foe",
      action: "hudTarget",
      label: input.isAlreadyTargeted ? "Untarget" : "Target",
      targetTokenId: hudToken.id,
      inReach: true,
      priority: 0,
    });
    if (input.controlledActorId && input.controlledStrikes?.length) {
      const inReachStrikes = input.controlledStrikes
        .filter((st) => !st.isHealing && isStrikeInReach(st, hudToken.distanceToControlledFt))
        .slice(0, 4);
      for (let i = 0; i < inReachStrikes.length; i += 1) {
        const st = inReachStrikes[i]!;
        chips.push({
          id: `hostile-strike-${st.id}`,
          action: "hudQuickStrike",
          label: st.name,
          itemId: st.id,
          itemType: st.itemType ?? "attack",
          sourceActorId: input.controlledActorId,
          targetTokenId: hudToken.id,
          img: st.img,
          inReach: true,
          priority: 10 + i,
          usesLabel: formatUsesLabel(st),
        });
      }
    }
    if (input.canIdentify === true) {
      chips.push({
        id: "hostile-identify",
        action: "hudIdentify",
        label: "Identify",
        sourceActorId: input.controlledActorId ?? undefined,
        targetTokenId: hudToken.id,
        inReach: true,
        priority: 40,
      });
    }
  } else if (hudToken.isFriendly) {
    context = "ally";
    if (input.controlledActorId && input.controlledStrikes?.length) {
      const healOptions = input.controlledStrikes
        .filter((st) => st.isHealing && (st.uses === null || st.uses === undefined || st.uses > 0))
        .slice(0, 4);
      for (let i = 0; i < healOptions.length; i += 1) {
        const st = healOptions[i]!;
        chips.push({
          id: `ally-heal-${st.id}`,
          action: "hudHeal",
          label: st.name,
          itemId: st.id,
          itemType: st.itemType ?? "spell",
          sourceActorId: input.controlledActorId,
          targetTokenId: hudToken.id,
          img: st.img,
          inReach: true,
          priority: 10 + i,
          usesLabel: formatUsesLabel(st),
        });
      }
    }
    if (input.canIdentifyFriendly === true) {
      chips.push({
        id: "ally-identify",
        action: "hudIdentify",
        label: "Identify",
        sourceActorId: input.controlledActorId ?? undefined,
        targetTokenId: hudToken.id,
        inReach: true,
        priority: 40,
      });
    }
  }

  const visibleChips = chips.slice(0, maxVisible);
  const overflowChips = chips.slice(maxVisible);
  return {
    context,
    visibleChips,
    overflowChips,
    hasOverflow: overflowChips.length > 0,
  };
}
