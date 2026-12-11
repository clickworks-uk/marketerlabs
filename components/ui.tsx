import type { ReactNode } from "react";
import Link from "next/link";

/* Shared presentational primitives. Server components throughout except where
   interaction demands otherwise, so pages stay cheap to render. */

export type Tone = "neutral" | "accent" | "positive" | "caution" | "critical" | "info";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "bg-inset text-muted border-line",
  accent: "bg-accent-soft text-accent border-accent/25",
  positive: "bg-positive-soft text-positive border-positive/25",
  caution: "bg-caution-soft text-caution border-caution/25",
  critical: "bg-critical-soft text-critical border-critical/25",
  info: "bg-info-soft text-info border-info/25",
};

export function Badge({
  children,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-[2px] text-[11px] font-medium leading-tight whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      {children}
    </span>
  );
}

/** A left severity stripe, so a row's state is visible without reading it. */
export function Stripe({ tone }: { tone: Tone }) {
  const colour = {
    neutral: "bg-line-strong",
    accent: "bg-accent",
    positive: "bg-positive",
    caution: "bg-caution",
    critical: "bg-critical",
    info: "bg-info",
  }[tone];
  return <span className={`absolute left-0 top-0 h-full w-[3px] ${colour}`} aria-hidden="true" />;
}

export function Card({
  children,
  className = "",
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section
      className={`rounded-panel border border-line bg-raised shadow-[var(--shadow-card)] ${padded ? "p-4" : ""} ${className}`}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {description ? <p className="mt-0.5 text-[12.5px] text-muted">{description}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

/** Big-number tile. Used only where the figure is the point of the panel. */
export function Stat({
  label,
  value,
  sub,
  tone = "neutral",
  hint,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  hint?: string;
}) {
  const valueTone = {
    neutral: "text-ink",
    accent: "text-accent",
    positive: "text-positive",
    caution: "text-caution",
    critical: "text-critical",
    info: "text-info",
  }[tone];
  return (
    <div className="relative overflow-hidden rounded-card border border-line bg-raised p-3" title={hint}>
      {tone !== "neutral" ? <Stripe tone={tone} /> : null}
      <p className="text-[11px] font-medium uppercase tracking-wide text-faint">{label}</p>
      <p className={`tnum mt-1 font-display text-[22px] leading-none font-semibold ${valueTone}`}>{value}</p>
      {sub ? <p className="mt-1 text-[11.5px] leading-snug text-muted">{sub}</p> : null}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
      <div className="min-w-0 max-w-[68ch]">
        {eyebrow ? (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-accent">{eyebrow}</p>
        ) : null}
        <h1 className="font-display text-[24px] leading-tight font-semibold">{title}</h1>
        {description ? <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-card border px-3 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const BUTTON_VARIANTS = {
  primary: "border-accent bg-accent text-[color:var(--accent-ink)] hover:bg-accent-hover hover:border-accent-hover",
  secondary: "border-line bg-raised text-ink hover:bg-inset",
  ghost: "border-transparent bg-transparent text-muted hover:bg-inset hover:text-ink",
  danger: "border-critical/40 bg-critical-soft text-critical hover:border-critical",
} as const;

export type ButtonVariant = keyof typeof BUTTON_VARIANTS;

export function buttonClass(variant: ButtonVariant = "secondary", extra = ""): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${extra}`;
}

export function LinkButton({
  href,
  children,
  variant = "secondary",
  className = "",
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  className?: string;
}) {
  return (
    <Link href={href} className={buttonClass(variant, className)}>
      {children}
    </Link>
  );
}

/** Empty state. Always says what to do next, never just "no data". */
export function Empty({
  title,
  detail,
  action,
}: {
  title: string;
  detail: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-panel border border-dashed border-line-strong bg-sunken/50 px-5 py-8 text-center">
      <p className="font-display text-[15px] font-semibold">{title}</p>
      <p className="mx-auto mt-1.5 max-w-[56ch] text-[13px] leading-relaxed text-muted">{detail}</p>
      {action ? <div className="mt-4 flex justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/** A horizontally scrollable table wrapper, so the page never scrolls sideways. */
export function TableWrap({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[640px] border-collapse text-[13px]">{children}</table>
    </div>
  );
}

export function Th({
  children,
  align = "left",
  className = "",
}: {
  children?: ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={`border-b border-line px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-faint ${
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"
      } ${className}`}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  className = "",
  colSpan,
}: {
  children?: ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={`border-b border-line/70 px-2.5 py-2 align-top ${
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"
      } ${className}`}
    >
      {children}
    </td>
  );
}

/** A 0–100 meter. Bar length and colour both encode the value. */
export function Meter({
  value,
  max = 100,
  tone,
  label,
  showValue = true,
}: {
  value: number;
  max?: number;
  tone?: Tone;
  label?: string;
  /** Hide the numeric readout where the figure is already stated nearby. */
  showValue?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const resolved: Tone =
    tone ?? (pct >= 80 ? "positive" : pct >= 65 ? "accent" : pct >= 50 ? "info" : pct >= 35 ? "caution" : "critical");
  const fill = {
    neutral: "bg-line-strong",
    accent: "bg-accent",
    positive: "bg-positive",
    caution: "bg-caution",
    critical: "bg-critical",
    info: "bg-info",
  }[resolved];

  return (
    <div
      className="flex items-center gap-2"
      role="meter"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-label={label ?? "score"}
    >
      <div className="h-1.5 w-full min-w-[48px] overflow-hidden rounded-full bg-inset">
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${pct}%` }} />
      </div>
      {showValue ? <span className="tnum shrink-0 text-[12px] font-semibold">{Math.round(value)}</span> : null}
    </div>
  );
}

/**
 * Marks whether a result came from a model or from the rule engine. Shown
 * everywhere a result could have come from either, because a user deciding
 * whether to trust a number should know which produced it.
 */
export function EngineBadge({ engine }: { engine: "ai" | "deterministic" | "manual" }) {
  if (engine === "manual") return <Badge tone="neutral">Set by hand</Badge>;
  return engine === "ai" ? (
    <Badge tone="info" title="A language model wrote this, grounded in the data shown.">
      AI
    </Badge>
  ) : (
    <Badge tone="neutral" title="Produced by the built-in rule engine, with no model involved.">
      Rules
    </Badge>
  );
}

/** A banner for something the user must know before acting. */
export function Notice({
  tone = "info",
  title,
  children,
  action,
}: {
  tone?: Tone;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const border = {
    neutral: "border-line",
    accent: "border-accent/40",
    positive: "border-positive/40",
    caution: "border-caution/40",
    critical: "border-critical/40",
    info: "border-info/40",
  }[tone];
  const bg = {
    neutral: "bg-inset",
    accent: "bg-accent-soft",
    positive: "bg-positive-soft",
    caution: "bg-caution-soft",
    critical: "bg-critical-soft",
    info: "bg-info-soft",
  }[tone];

  return (
    <div className={`relative overflow-hidden rounded-panel border ${border} ${bg} py-3 pl-4 pr-3`}>
      <Stripe tone={tone} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-[80ch]">
          <p className="text-[13px] font-semibold">{title}</p>
          {children ? <div className="mt-1 text-[12.5px] leading-relaxed text-ink/85">{children}</div> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[12px] font-semibold text-muted">
        {label}
      </label>
      {children}
      {hint ? <p className="text-[11.5px] leading-snug text-faint">{hint}</p> : null}
    </div>
  );
}

export const inputClass =
  "w-full rounded-card border border-line bg-raised px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent";

export const selectClass = `${inputClass} appearance-none bg-raised pr-7`;

/** Definition row for record detail panels. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/60 py-1.5 last:border-0">
      <dt className="shrink-0 text-[12px] text-faint">{label}</dt>
      <dd className="min-w-0 text-right text-[12.5px] font-medium">{children}</dd>
    </div>
  );
}

/** Labels a figure the platform declines to treat as meaningful. */
export function UnreliableMetric({ children, why }: { children: ReactNode; why: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-muted line-through decoration-faint/60">{children}</span>
      <Badge tone="neutral" title={why}>
        not measured
      </Badge>
    </span>
  );
}
