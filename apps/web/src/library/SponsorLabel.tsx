import {
  DEFAULT_SPONSORBLOCK_COLORS,
  type SponsorBlockColors,
  type SponsorBlockLabel,
} from "@uroboros/contract";
import { CircleDollarSign, KeyRound, Megaphone, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useSponsorColors } from "@/api/preferences";
import { cn } from "@/lib/utils";

import { labelColor, readableOn } from "./sponsorLabelColors";

/** Each whole-video label's name, as its pill says it. */
export const SPONSOR_LABEL_NAMES: Record<SponsorBlockLabel, string> = {
  sponsor: "Sponsor",
  exclusive_access: "Exclusive access",
  selfpromo: "Self-promotion",
};

const ICONS: Record<SponsorBlockLabel, LucideIcon> = {
  sponsor: CircleDollarSign,
  exclusive_access: KeyRound,
  selfpromo: Megaphone,
};

const SIZES = {
  /** On a thumbnail: the name hides where the thumbnail is under 13rem wide (`@container/thumb`). */
  thumb: {
    pill: "gap-1 px-1.5 py-0.5 text-xs",
    icon: "size-3.5",
    name: "@max-[13rem]/thumb:sr-only",
  },
  /** On a list row's small thumbnail: the icon alone, the name for screen readers. */
  icon: { pill: "p-1", icon: "size-3", name: "sr-only" },
  /** Beside a video's title, on its page. */
  title: { pill: "gap-1.5 px-2.5 py-1 text-sm", icon: "size-4", name: "" },
};

/**
 * A whole-video label's pill (docs/automation.md#sponsorblock): its icon and name on the label's
 * color from `colors`, in black or white, whichever reads better on it.
 */
export function SponsorLabelPill({
  label,
  colors,
  size = "thumb",
  className,
}: {
  label: SponsorBlockLabel;
  colors: SponsorBlockColors;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const Icon = ICONS[label];
  const fill = labelColor(label, colors);
  const s = SIZES[size];
  return (
    <span
      data-sponsor-label={label}
      title={SPONSOR_LABEL_NAMES[label]}
      // The one fill from data rather than a token, as the timeline's SponsorBlock bands are.
      style={{ backgroundColor: fill, color: readableOn(fill) }}
      className={cn(
        "inline-flex w-fit shrink-0 items-center rounded-full font-medium whitespace-nowrap",
        s.pill,
        className,
      )}
    >
      <Icon className={s.icon} aria-hidden />
      <span className={s.name}>{SPONSOR_LABEL_NAMES[label]}</span>
    </span>
  );
}

/** `SponsorLabelPill` in the signed-in person's colors, SponsorBlock's until they have loaded. */
export function SponsorLabel(props: {
  label: SponsorBlockLabel;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return <SponsorLabelPill {...props} colors={useSponsorColors() ?? DEFAULT_SPONSORBLOCK_COLORS} />;
}

/**
 * A video page's title with its whole-video label's pill before it (`label`, a `SponsorLabel` or
 * `SponsorLabelPill`), the title wrapping beside it.
 */
export function LabeledTitle({ title, label }: { title: string; label: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      {label}
      <h1 className="min-w-0 text-xl font-bold">{title}</h1>
    </div>
  );
}
