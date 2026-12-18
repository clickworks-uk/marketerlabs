import type { ReactNode } from "react";
import Link from "next/link";

/* Shared presentational primitives. Server components throughout except where
   interaction demands otherwise, so pages stay cheap to render. */

export type Tone = "neutral" | "accent" | "positive" | "caution" | "critical" | "info";

/**
 * Three weights, not six hues.
 *
 * With colour gone, a tone cannot identify a condition any more, so it stops
 * trying to. What a pill means is carried by the word inside it — "Rules",
 * "not measured", "Awaiting approval" — and the weight only says how loudly to
 * say it. That is why "positive" and "neutral" now look the same: in a product
 * whose job is flagging what you cannot rely on, good news is not an alarm.
 *
 * quiet  — ordinary metadata and anything reassuring
 * strong — a black fill, for what the user should not scroll past
 * danger — the one colour in the product, for destructive acts and data loss
 */
type Weight = "quiet" | "strong" | "danger";

const WEIGHT_OF: Record<Tone, Weight> = {
  neutral: "quiet",
  info: "quiet",
  positive: "quiet",
  accent: "strong",
  caution: "strong",
  critical: "danger",
};

/** Filled. Used where a label has to interrupt. */
const SOLID_CLASSES: Record<Weight, string> = {
  quiet: "bg-[color:var(--tone-quiet-bg)] text-[color:var(--tone-quiet-fg)]",
  strong: "bg-[color:var(--tone-strong-bg)] text-[color:var(--tone-strong-fg)]",
  danger: "bg-[color:var(--tone-danger-solid-bg)] text-[color:var(--tone-danger-solid-fg)]",
};

/** The default: tinted, so a screen with forty of them stays readable. */
const SOFT_CLASSES: Record<Weight, string> = {
  quiet: "bg-[color:var(--tone-quiet-bg)] text-[color:var(--tone-quiet-fg)]",
  strong: "border border-[color:var(--ink)] text-ink",
  danger: "bg-[color:var(--tone-danger-bg)] text-[color:var(--tone-danger-fg)]",
};

export function Badge({
  children,
  tone = "neutral",
  title,
  solid = false,
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
  /** Filled rather than tinted, where a label has to interrupt. */
  solid?: boolean;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[10px] font-semibold uppercase leading-none tracking-[0.08em] whitespace-nowrap ${
        solid ? SOLID_CLASSES[WEIGHT_OF[tone]] : SOFT_CLASSES[WEIGHT_OF[tone]]
      }`}
    >
      {children}
    </span>
  );
}

/** A small round swatch, for a space or a list in the sidebar. */
export function Dot({ tone = "accent", className = "" }: { tone?: Tone; className?: string }) {
  const fill = {
    quiet: "bg-[color:var(--mark-quiet)]",
    strong: "bg-[color:var(--mark-strong)]",
    danger: "bg-[color:var(--mark-danger)]",
  }[WEIGHT_OF[tone]];
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${fill} ${className}`} />;
}

/** Initials in a circle. Used where a row has an owner. */
export function Avatar({ name, size = 22 }: { name?: string | null; size?: number }) {
  const initials = (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
  /*
   * The old version hashed the name to one of six hues so a person was the
   * same colour everywhere. There is no palette to hash into now, so identity
   * comes from the initials alone and every avatar is ink on paper.
   */
  return (
    <span
      title={name ?? undefined}
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[color:var(--ink)] text-[9px] font-bold leading-none text-[color:var(--surface-raised)] ring-2 ring-[color:var(--surface-raised)]"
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
    quiet: "--mark-quiet",
    strong: "--mark-strong",
    danger: "--mark-danger",
  }[WEIGHT_OF[tone]];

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
      <span className="font-display absolute text-[10.5px]">{Math.round(clamped * 100)}%</span>
    </span>
  );
}

/** A left severity stripe, so a row's state is visible without reading it. */
export function Stripe({ tone }: { tone: Tone }) {
  const colour = {
    quiet: "bg-[color:var(--mark-quiet)]",
    strong: "bg-[color:var(--mark-strong)]",
    danger: "bg-[color:var(--mark-danger)]",
  }[WEIGHT_OF[tone]];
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
        <h2 className="font-display text-[15px] leading-tight font-normal tracking-[0.015em]">{title}</h2>
        {description ? (
          <p className="mt-1 max-w-[76ch] text-[12.5px] leading-relaxed text-muted">{description}</p>
        ) : null}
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
      className="relative overflow-hidden rounded-card border border-line bg-raised px-3.5 py-3 transition-colors hover:border-line-strong"
      title={hint}
    >
      {tone !== "neutral" ? <Stripe tone={tone} /> : null}
      <p className="font-display text-[10px] leading-none font-normal tracking-[0.14em] text-faint uppercase">{label}</p>
      {/*
       * Retroica carries the figure. Two things follow from the file itself.
       *
       * It has no £ or % glyph, so those single characters come from Inter,
       * which sits directly behind it in the stack — a visible change of face
       * mid-figure, accepted deliberately.
       *
       * Its digits are proportional: 1 is 420 units against 0 at 749, and with
       * 68 glyphs there is no tabular alternate set, so font-variant-numeric
       * cannot square them. That is harmless for one figure standing alone,
       * and is exactly why table columns keep the text face instead.
       *
       * Set two pixels larger than the text face was, because a 700 cap height
       * on a 1000 em renders visually smaller at the same size.
       */}
      <p className={`font-display mt-2.5 text-[27px] leading-none tracking-[0.01em] ${valueTone}`}>{value}</p>
      {sub ? <p className="mt-2 text-[11.5px] leading-snug text-muted">{sub}</p> : null}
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
    <header className="mb-5 border-b border-line pb-4">
      {eyebrow ? (
        <p className="font-display mb-2.5 flex items-center gap-2 text-[10px] leading-none font-normal tracking-[0.16em] text-faint uppercase">
          {eyebrow}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[25px] leading-[1.2] font-normal tracking-[0.015em]">{title}</h1>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {description ? (
        <p className="mt-2 max-w-[76ch] text-[13.5px] leading-relaxed text-muted">{description}</p>
      ) : null}
    </header>
  );
}

/*
 * Round pills. Primary is keyed to --ink over --surface-raised rather than to
 * a fixed black, so it inverts correctly: black on white in the light theme,
 * white on black in the dark one, 21:1 and 18.4:1.
 *
 * Danger is the only button that carries colour, and it carries it as a fill
 * rather than as a border, because the thing it does cannot be undone.
 */
const BUTTON_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-full border px-3 py-[5px] text-[12.5px] font-semibold transition-colors ease-[var(--ease-soft)] disabled:cursor-not-allowed disabled:opacity-40";

const BUTTON_VARIANTS = {
  primary:
    "border-transparent bg-[color:var(--ink)] text-[color:var(--surface-raised)] hover:bg-[color:var(--ink-soft)]",
  secondary: "border-line-strong bg-raised text-ink hover:border-[color:var(--ink)]",
  ghost: "border-transparent bg-transparent text-muted hover:bg-sunken hover:text-ink",
  danger:
    "border-transparent bg-[color:var(--tone-danger-solid-bg)] text-[color:var(--tone-danger-solid-fg)] hover:opacity-90",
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
    <div className="rounded-panel border border-dashed border-line-strong bg-raised px-5 py-10 text-center">
      <p className="font-display text-[16px] font-normal tracking-[0.015em]">{title}</p>
      <p className="mx-auto mt-2 max-w-[56ch] text-[13px] leading-relaxed text-muted">{detail}</p>
      {action ? <div className="mt-5 flex justify-center gap-2">{action}</div> : null}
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
      className={`font-display border-b border-line px-2.5 py-2 text-[9.5px] font-normal uppercase tracking-[0.14em] text-faint ${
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

  /*
   * Greyscale is a genuine sequential scale, so the bar's darkness carries the
   * value as well as its length does. Adjacent steps keep 1.6:1 or better.
   *
   * The old version mapped the value onto five hues, so a low score came out
   * red. That reading is gone deliberately: red is reserved for destructive
   * acts and data loss, and a weak lead score is neither.
   *
   * A semantic tone no longer sets the fill either. Callers pass things like
   * tone="positive" for an ideal-fit bar and tone="accent" for a weaker one,
   * which under a grey ramp came out backwards on screen: the better score
   * drew the paler bar. Darkness now always tracks the value. Only an explicit
   * "critical" overrides it, because that is the one thing red is for.
   */
  const fill =
    tone === "critical"
      ? "bg-mark-danger"
      : pct >= 80
      ? "bg-[color:var(--seq-3)]"
      : pct >= 50
        ? "bg-[color:var(--seq-2)]"
        : "bg-[color:var(--seq-1)]";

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
      {showValue ? <span className="font-display shrink-0 text-[12.5px]">{Math.round(value)}</span> : null}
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
    <div className={`relative overflow-hidden rounded-card border ${border} ${bg} py-3 pl-4 pr-3.5`}>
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
  "w-full rounded-control border border-line bg-raised px-3 py-[6px] text-[12.5px] text-ink placeholder:text-faint transition-colors focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-accent";

export const selectClass = `${inputClass} appearance-none bg-raised pr-8`;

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
