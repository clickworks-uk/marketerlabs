import type { ReactNode } from "react";
import Link from "next/link";

/* Shared presentational primitives. Server components throughout except where
   interaction demands otherwise, so pages stay cheap to render. */

export type Tone = "neutral" | "accent" | "positive" | "caution" | "critical" | "info";

/**
 * Solid status pills, as ClickUp draws them.
 *
 * Every fill was measured against its own text colour: at least 4.5:1 in both
 * themes. Dark mode inverts to a bright fill with dark ink, because lightening
 * a fill so it reads on a dark panel makes white text worse, not better.
 */
const PILL_CLASSES: Record<Tone, string> = {
  neutral: "bg-[color:var(--pill-neutral)] text-[color:var(--pill-ink)]",
  accent: "bg-[color:var(--pill-accent)] text-[color:var(--pill-ink)]",
  positive: "bg-[color:var(--pill-positive)] text-[color:var(--pill-ink)]",
  caution: "bg-[color:var(--pill-caution)] text-[color:var(--pill-ink)]",
  critical: "bg-[color:var(--pill-critical)] text-[color:var(--pill-ink)]",
  info: "bg-[color:var(--pill-info)] text-[color:var(--pill-ink)]",
};

/** A quieter treatment, for metadata that is not a status. */
const SOFT_CLASSES: Record<Tone, string> = {
  neutral: "bg-inset text-muted",
  accent: "bg-accent-soft text-accent",
  positive: "bg-positive-soft text-positive",
  caution: "bg-caution-soft text-caution",
  critical: "bg-critical-soft text-critical",
  info: "bg-info-soft text-info",
};

export function Badge({
  children,
  tone = "neutral",
  title,
  soft = false,
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
  /** Tinted rather than solid, where a filled pill would shout. */
  soft?: boolean;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-[4px] px-1.5 py-[3px] text-[10px] font-semibold uppercase leading-none tracking-[0.04em] whitespace-nowrap ${
        soft ? SOFT_CLASSES[tone] : PILL_CLASSES[tone]
      }`}
    >
      {children}
    </span>
  );
}

/** A small round swatch, for a space or a list in the sidebar. */
export function Dot({ tone = "accent", className = "" }: { tone?: Tone; className?: string }) {
  const fill = {
    neutral: "bg-[color:var(--pill-neutral)]",
    accent: "bg-[color:var(--pill-accent)]",
    positive: "bg-[color:var(--pill-positive)]",
    caution: "bg-[color:var(--pill-caution)]",
    critical: "bg-[color:var(--pill-critical)]",
    info: "bg-[color:var(--pill-info)]",
  }[tone];
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-[3px] ${fill} ${className}`} />;
}

/** Initials in a circle. Used where a row has an owner. */
export function Avatar({ name, size = 22 }: { name?: string | null; size?: number }) {
  const initials = (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
  /* Hue from the name, so the same person is the same colour everywhere. */
  const hues = ["--pill-accent", "--pill-info", "--pill-positive", "--pill-caution", "--pill-critical", "--pill-neutral"];
  let hash = 0;
  for (const ch of name ?? "") hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const token = hues[hash % hues.length];
  return (
    <span
      title={name ?? undefined}
      style={{ width: size, height: size, background: `var(${token})`, color: "var(--pill-ink)" }}
      className="inline-flex shrink-0 items-center justify-center rounded-full text-[9px] font-bold leading-none ring-2 ring-[color:var(--surface-raised)]"
    >
      {initials}
    </span>
  );
}

export function AvatarStack({ names, max = 3 }: { names: (string | null | undefined)[]; max?: number }) {
  const shown = names.filter(Boolean).slice(0, max) as string[];
  const extra = names.filter(Boolean).length - shown.length;
  return (
    <span className="inline-flex items-center">
      {shown.map((n, i) => (
        <span key={`${n}-${i}`} className={i ? "-ml-1.5" : ""}>
          <Avatar name={n} />
        </span>
      ))}
      {extra > 0 ? (
        <span className="-ml-1.5 inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-inset text-[9px] font-bold text-muted ring-2 ring-[color:var(--surface-raised)]">
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A progress ring, as on ClickUp's Box view.
 *
 * Takes a share rather than a count so the caller decides what "done" means,
 * and renders nothing but the ring: the figure beside it is the caller's job,
 * because a ring with a number baked in cannot say what it is a share of.
 */
export function Donut({
  value,
  size = 44,
  label,
  tone = "accent",
}: {
  /** 0 to 1. */
  value: number;
  size?: number;
  label?: string;
  tone?: Tone;
}) {
  const clamped = Math.max(0, Math.min(1, value));
  const stroke = Math.max(3, Math.round(size * 0.1));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const token = {
    neutral: "--pill-neutral",
    accent: "--pill-accent",
    positive: "--pill-positive",
    caution: "--pill-caution",
    critical: "--pill-critical",
    info: "--pill-info",
  }[tone];

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(clamped * 100)}%`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-inset" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          stroke={`var(${token})`}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
        />
      </svg>
      <span className="tnum absolute text-[10px] font-bold">{Math.round(clamped * 100)}%</span>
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
      className={`rounded-panel border border-line bg-raised shadow-[var(--shadow-card)] ${padded ? "p-3.5" : ""} ${className}`}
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
    <div
      className="relative overflow-hidden rounded-card border border-line bg-raised px-3 py-2.5 transition-colors hover:border-line-strong"
      title={hint}
    >
      {tone !== "neutral" ? <Stripe tone={tone} /> : null}
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-faint">{label}</p>
      <p className={`tnum mt-1.5 font-display text-[23px] leading-none font-bold ${valueTone}`}>{value}</p>
      {sub ? <p className="mt-1.5 text-[11.5px] leading-snug text-muted">{sub}</p> : null}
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
    <header className="mb-4 border-b border-line pb-3">
      {eyebrow ? (
        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-faint">{eyebrow}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[21px] leading-tight font-bold">{title}</h1>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div> : null}
      </div>
      {description ? (
        <p className="mt-1.5 max-w-[80ch] text-[12.5px] leading-relaxed text-muted">{description}</p>
      ) : null}
    </header>
  );
}

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-[6px] border px-2.5 py-[5px] text-[12.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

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

/**
 * A horizontally scrollable table, so the page never scrolls sideways.
 *
 * Denser than before and with a hover row, because the tables in this product
 * are for scanning dozens of rows rather than reading one.
 */
export function TableWrap({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[640px] border-collapse text-[13px] [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-sunken">
        {children}
      </table>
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
      className={`border-b border-line px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-faint ${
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
      className={`border-b border-line/60 px-2.5 py-[7px] align-top ${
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
    <div className={`relative overflow-hidden rounded-[8px] border ${border} ${bg} py-2.5 pl-3.5 pr-3`}>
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
  "w-full rounded-[6px] border border-line bg-raised px-2.5 py-[5px] text-[12.5px] text-ink placeholder:text-faint transition-colors focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent";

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
