import type { ReactNode } from "react";
import { Badge } from "@/components/ui";
import type { Rate, Sufficiency } from "@/lib/services/revenue";
import { MINIMUM_FOR_A_RATE, MINIMUM_FOR_CONFIDENCE } from "@/lib/services/revenue";
import { formatNumber, formatPercent } from "@/lib/format";

/**
 * The presentation half of the honesty rules in `lib/services/revenue.ts`.
 *
 * The service refuses to produce a rate it cannot support; these components
 * refuse to draw one. Between them there is no path by which a figure that
 * rests on four deals reaches a screen looking like a measurement.
 */

export function SufficiencyBadge({ sufficiency, sampleSize }: { sufficiency: Sufficiency; sampleSize: number }) {
  if (sufficiency === "sound") return null;
  return sufficiency === "insufficient" ? (
    <Badge
      tone="neutral"
      title={`A proportion needs at least ${MINIMUM_FOR_A_RATE} observations before it says anything. This rests on ${sampleSize}.`}
    >
      too few
    </Badge>
  ) : (
    <Badge
      tone="caution"
      title={`Based on ${sampleSize} observations. Treat as provisional until there are ${MINIMUM_FOR_CONFIDENCE}.`}
    >
      provisional
    </Badge>
  );
}

/**
 * A proportion, shown as a proportion only when it is one.
 *
 * Below the threshold the counts are shown instead — not a greyed-out
 * percentage, because a greyed-out percentage is still a percentage and gets
 * read as one.
 */
export function RateFigure({ rate, className = "" }: { rate: Rate; className?: string }) {
  return (
    <span className={`inline-flex items-baseline gap-1.5 ${className}`} title={rate.note}>
      {rate.notAProportion ? (
        // Not "11 of 3", which reads as a broken percentage. The two counts are
        // not nested, so neither the ratio nor the "n of m" phrasing is true.
        <Badge tone="neutral" title={rate.note}>
          not comparable
        </Badge>
      ) : rate.rate === null ? (
        <>
          <span className="tnum text-[13px] text-muted">
            {formatNumber(rate.numerator)}
            <span className="text-faint"> of </span>
            {formatNumber(rate.denominator)}
          </span>
          <SufficiencyBadge sufficiency={rate.sufficiency} sampleSize={rate.denominator} />
        </>
      ) : (
        <>
          <span className="tnum text-[13px] font-semibold">{formatPercent(rate.rate, 0)}</span>
          <SufficiencyBadge sufficiency={rate.sufficiency} sampleSize={rate.denominator} />
        </>
      )}
    </span>
  );
}

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** Shown instead of the raw number at the end of the bar. */
  display?: string;
  /** Appears under the label. */
  caption?: ReactNode;
  /** Native tooltip. */
  hint?: string;
  /** Drawn hollow, for a quantity that is present but not measurable. */
  indeterminate?: boolean;
}

/**
 * Ranked horizontal bars in a single hue.
 *
 * Deliberately not a tapering funnel shape: the width of a funnel segment
 * encodes nothing, so the eye compares areas that do not mean anything. Length
 * from a common baseline is the comparison people actually read, and keeping
 * one hue stops colour from duplicating an encoding that length already
 * carries.
 */
export function RankedBars({
  data,
  max,
  caption,
}: {
  data: BarDatum[];
  /** Defaults to the largest value, so the longest bar fills the track. */
  max?: number;
  caption?: ReactNode;
}) {
  const ceiling = Math.max(max ?? 0, ...data.map((d) => d.value), 1);

  return (
    <figure className="m-0">
      <ul className="flex flex-col gap-2.5">
        {data.map((d) => {
          const pct = Math.max(0, Math.min(100, (d.value / ceiling) * 100));
          return (
            <li key={d.key}>
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <span className="truncate text-[12.5px] font-medium">{d.label}</span>
                <span className="tnum shrink-0 text-[12.5px] font-semibold">
                  {d.display ?? formatNumber(d.value)}
                </span>
              </div>
              {/*
                The track is the surface, not a pale fill: a second filled
                rectangle behind every bar reads as a second data value.
              */}
              <div className="h-2 w-full rounded-[4px] bg-inset" title={d.hint}>
                <div
                  className={`h-full rounded-[4px] ${
                    d.indeterminate ? "border border-dashed border-line-strong bg-transparent" : "bg-[color:var(--seq-3)]"
                  }`}
                  style={{ width: `${d.indeterminate ? 100 : pct}%` }}
                />
              </div>
              {d.caption ? <p className="mt-1 text-[11.5px] leading-snug text-muted">{d.caption}</p> : null}
            </li>
          );
        })}
      </ul>
      {caption ? (
        <figcaption className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/**
 * A chip whose colour encodes magnitude, in three bands.
 *
 * Three because those are the three steps of the ramp that measured at or
 * above 2:1 against both surfaces. A fourth, paler step would look like a
 * finer reading than the colour could actually deliver.
 */
export function MagnitudeChip({
  value,
  max = 1,
  children,
  title,
}: {
  value: number;
  max?: number;
  children: ReactNode;
  title?: string;
}) {
  const share = max > 0 ? value / max : 0;
  const step = share >= 0.66 ? "var(--seq-3)" : share >= 0.33 ? "var(--seq-2)" : "var(--seq-1)";
  return (
    <span className="inline-flex items-center gap-1.5" title={title}>
      <span
        aria-hidden
        className="h-2.5 w-2.5 shrink-0 rounded-[3px] ring-2 ring-[color:var(--surface-raised)]"
        style={{ background: step }}
      />
      <span className="tnum text-[13px]">{children}</span>
    </span>
  );
}

/**
 * States what a panel's figures rest on, above the figures.
 *
 * Every analytics screen in this department carries one. A caveat below a
 * chart is read after the chart has already been believed.
 */
export function Basis({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 rounded-card border border-line bg-sunken px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted">
      {children}
    </p>
  );
}
