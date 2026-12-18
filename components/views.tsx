import type { ReactNode } from "react";
import Link from "next/link";
import { Avatar, AvatarStack, Badge, Donut, type Tone } from "@/components/ui";

/**
 * The view layer, modelled on ClickUp.
 *
 * ClickUp's useful idea is not the colour scheme, it is that one set of
 * records can be looked at several ways and that the way you are looking at
 * it is always visible and one click from changing. A list, a board and a
 * table answer different questions about the same rows: what is next, where
 * is everything stuck, and what are the numbers.
 *
 * The honesty rules the rest of this product follows do not change here. A
 * board column still shows a count it actually has, and a card still carries
 * the provenance of what is on it.
 */

export type ViewKind = "list" | "board" | "table" | "box";

const VIEW_ICONS: Record<ViewKind, ReactNode> = {
  list: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" strokeLinecap="round" />
    </svg>
  ),
  board: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2" y="2.5" width="3.6" height="11" rx="1" />
      <rect x="6.6" y="2.5" width="3.6" height="7.5" rx="1" />
      <rect x="11.2" y="2.5" width="2.8" height="9.5" rx="1" />
    </svg>
  ),
  table: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2" y="3" width="12" height="10" rx="1.2" />
      <path d="M2 6.5h12M6.5 6.5V13" />
    </svg>
  ),
  box: (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2" y="2.5" width="5" height="5" rx="1" />
      <rect x="9" y="2.5" width="5" height="5" rx="1" />
      <rect x="2" y="8.5" width="5" height="5" rx="1" />
      <rect x="9" y="8.5" width="5" height="5" rx="1" />
    </svg>
  ),
};

/**
 * The view tabs.
 *
 * Each view is a real URL rather than client state, so a particular way of
 * looking at the data can be linked to, bookmarked and reloaded.
 */
export function ViewSwitcher({
  views,
  active,
}: {
  views: { kind: ViewKind; label: string; href: string }[];
  active: ViewKind;
}) {
  return (
    <nav aria-label="View" className="flex items-center gap-0.5">
      {views.map((v) => {
        const on = v.kind === active;
        return (
          <Link
            key={v.kind}
            href={v.href}
            aria-current={on ? "page" : undefined}
            className={`font-display inline-flex items-center gap-1.5 rounded-full px-2.5 py-[5px] text-[11px] uppercase tracking-[0.1em] transition-colors ${
              on
                ? "bg-[color:var(--ink)] text-[color:var(--surface-raised)]"
                : "text-muted hover:bg-sunken hover:text-ink"
            }`}
          >
            {VIEW_ICONS[v.kind]}
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The toolbar strip under the title: view tabs on the left, controls on the
 * right. ClickUp's Filter / Group by / Sort row.
 */
export function Toolbar({
  views,
  active,
  children,
  meta,
}: {
  views?: { kind: ViewKind; label: string; href: string }[];
  active?: ViewKind;
  /** Filter, group and sort controls. */
  children?: ReactNode;
  /** A short factual line, e.g. how many rows and where they came from. */
  meta?: ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-raised px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {views && active ? <ViewSwitcher views={views} active={active} /> : null}
        {meta ? <span className="text-[11.5px] text-faint">{meta}</span> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-1.5">{children}</div> : null}
    </div>
  );
}

/** A labelled control in the toolbar, e.g. "Group by: Stage". */
export function ToolbarControl({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="inline-flex items-center gap-1.5 rounded-control px-1.5 py-[3px] text-[12px] text-muted hover:bg-inset">
      <span className="font-display text-[10px] uppercase tracking-[0.12em] text-faint">{label}</span>
      {children}
    </label>
  );
}

/**
 * A collapsible group of rows with its count, as ClickUp groups by status.
 *
 * Open by default and implemented with <details>, so grouping survives with
 * no JavaScript and the whole page remains printable and searchable.
 */
export function GroupSection({
  title,
  tone = "neutral",
  count,
  summary,
  children,
  defaultOpen = true,
}: {
  title: string;
  tone?: Tone;
  count: number;
  /** A fact about the group, shown beside the count. */
  summary?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details open={defaultOpen} className="group mb-2 rounded-card border border-line bg-raised">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 16 16"
          className="h-3 w-3 shrink-0 text-faint transition-transform group-open:rotate-90"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <Badge tone={tone}>{title}</Badge>
        <span className="tnum text-[11.5px] font-semibold text-muted">{count}</span>
        {summary ? <span className="ml-auto text-[11.5px] text-faint">{summary}</span> : null}
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
}

/* -------------------------------------------------------------------------- */
/*  Board                                                                     */
/* -------------------------------------------------------------------------- */

export function Board({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2">
      <div className="flex min-w-max items-start gap-3">{children}</div>
    </div>
  );
}

export function BoardColumn({
  title,
  tone = "neutral",
  count,
  subtitle,
  children,
  action,
}: {
  title: string;
  tone?: Tone;
  count: number;
  /** A measured fact about the column, never a target. */
  subtitle?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="flex w-[280px] shrink-0 flex-col rounded-panel bg-sunken p-2">
      <header className="mb-2 flex items-center gap-2 px-1">
        <Badge tone={tone}>{title}</Badge>
        <span className="tnum text-[11.5px] font-semibold text-muted">{count}</span>
        {subtitle ? <span className="ml-auto truncate text-[11px] text-faint">{subtitle}</span> : null}
      </header>
      <div className="flex flex-col gap-2">{children}</div>
      {action ? <div className="mt-2 px-1">{action}</div> : null}
    </section>
  );
}

export type Priority = "low" | "moderate" | "high" | "none";

const PRIORITY_BAR: Record<Priority, string> = {
  low: "bg-[color:var(--priority-low)]",
  moderate: "bg-[color:var(--priority-moderate)]",
  high: "bg-[color:var(--priority-high)]",
  none: "bg-line-strong",
};

const PRIORITY_LABEL: Record<Priority, string> = {
  low: "Low",
  moderate: "Moderate",
  high: "High",
  none: "No priority",
};

/**
 * A card on a board.
 *
 * The coloured bar across the top is the priority, as in the reference. It is
 * a redundant encoding: the same thing is written in the label beside it, so
 * the card does not depend on colour alone.
 */
export function BoardCard({
  href,
  title,
  priority = "none",
  priorityLabel,
  meta,
  footer,
  owners,
  progress,
}: {
  href?: string;
  title: ReactNode;
  priority?: Priority;
  /**
   * What the bar means here, where it is not a priority somebody set. On the
   * pipeline it is how long the deal has sat, which is measured; calling that
   * "High" would invent an urgency nobody recorded.
   */
  priorityLabel?: string;
  /** One or two lines of supporting detail. */
  meta?: ReactNode;
  /** Counts and dates along the bottom. */
  footer?: ReactNode;
  owners?: (string | null | undefined)[];
  /** 0 to 1, drawn as a small ring. */
  progress?: number;
}) {
  const body = (
    <>
      <span className={`block h-1 w-full rounded-t-card ${PRIORITY_BAR[priority]}`} aria-hidden />
      <div className="p-2.5">
        <p className="font-display mb-1.5 text-[9.5px] uppercase tracking-[0.14em] text-faint">
          {priorityLabel ?? PRIORITY_LABEL[priority]}
        </p>
        <p className="text-[13px] font-semibold leading-snug">{title}</p>
        {meta ? <div className="mt-1 text-[11.5px] leading-snug text-muted">{meta}</div> : null}
        {(owners?.length || progress !== undefined || footer) && (
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2">
            <span className="flex items-center gap-2">
              {owners?.length ? <AvatarStack names={owners} /> : null}
              {footer ? <span className="tnum text-[11px] text-faint">{footer}</span> : null}
            </span>
            {progress !== undefined ? <Donut value={progress} size={26} /> : null}
          </div>
        )}
      </div>
    </>
  );

  const shell =
    "block overflow-hidden rounded-card border border-line bg-raised shadow-[var(--shadow-card)] transition-all hover:border-line-strong hover:shadow-[var(--shadow-pop)]";

  return href ? (
    <Link href={href} className={shell}>
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  );
}

/**
 * A person's workload, as ClickUp's Box view draws it.
 *
 * Shows not-done against done with the share completed, and says what the
 * share is of, because a ring on its own is a decoration.
 */
export function WorkloadCard({
  name,
  notDone,
  done,
  children,
}: {
  name: string;
  notDone: number;
  done: number;
  children?: ReactNode;
}) {
  const total = notDone + done;
  return (
    <section className="rounded-panel border border-line bg-raised p-3">
      <header className="mb-3 flex items-center gap-2">
        <Avatar name={name} size={26} />
        <span className="font-display truncate text-[12.5px] tracking-[0.02em]">{name}</span>
      </header>
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-4">
          <span>
            <span className="tnum block text-[20px] leading-none font-bold">{notDone}</span>
            <span className="font-display text-[9.5px] uppercase tracking-[0.12em] text-faint">Not done</span>
          </span>
          <span>
            <span className="tnum block text-[20px] leading-none font-bold">{done}</span>
            <span className="font-display text-[9.5px] uppercase tracking-[0.12em] text-faint">Done</span>
          </span>
        </div>
        {total > 0 ? (
          <Donut value={done / total} size={40} label={`${done} of ${total} done`} tone="positive" />
        ) : (
          <span className="text-[11px] text-faint">nothing assigned</span>
        )}
      </div>
      {total > 0 ? (
        <p className="mt-2 text-[10.5px] text-faint">{`${done} of ${total} done`}</p>
      ) : null}
      {children ? <div className="mt-3 border-t border-line pt-2">{children}</div> : null}
    </section>
  );
}
