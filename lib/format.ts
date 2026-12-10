/** Display helpers. */

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-GB").format(value);
}

export function formatMoney(
  value: number | null | undefined,
  currency = "GBP",
  options: { compact?: boolean } = {},
): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
    notation: options.compact ? "compact" : "standard",
  }).format(value);
}

export function formatRevenueBand(
  min: number | null | undefined,
  max: number | null | undefined,
  currency = "GBP",
): string {
  if (min === null || min === undefined) {
    if (max === null || max === undefined) return "—";
    return `up to ${formatMoney(max, currency, { compact: true })}`;
  }
  if (max === null || max === undefined) return `${formatMoney(min, currency, { compact: true })}+`;
  if (min === max) return formatMoney(min, currency, { compact: true });
  return `${formatMoney(min, currency, { compact: true })}–${formatMoney(max, currency, { compact: true })}`;
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatRelative(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";

  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
  ];
  const formatter = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return formatter.format(seconds, "second");
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined) return "—";
  return `${(value * 100).toFixed(decimals)}%`;
}

/** Turns a snake_case enum value into readable text. */
export function humanise(value: string | null | undefined): string {
  if (!value) return "—";
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function truncate(value: string | null | undefined, length: number): string {
  if (!value) return "";
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

/**
 * Time comparisons used in server components.
 *
 * These live here, outside any component, so that reading the clock happens in
 * a plain function rather than during render — which keeps the React purity
 * lint honest and makes the intent ("is this overdue?") clearer at the call
 * site than a bare `Date.now()` comparison.
 */
export function isPast(value: Date | string | null | undefined): boolean {
  if (!value) return false;
  const date = typeof value === "string" ? new Date(value) : value;
  return !Number.isNaN(date.getTime()) && date.getTime() < Date.now();
}

/** Whole days elapsed since a moment. Negative for future dates. */
export function daysSince(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return 0;
  return Math.floor((Date.now() - date.getTime()) / 86_400_000);
}

/** A Date that many days in the past, for range queries. */
export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

/** True when a date falls within the next `days` days. Future dates only. */
export function isWithinDays(value: Date | string | null | undefined, days: number): boolean {
  if (!value) return false;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return false;
  const delta = date.getTime() - Date.now();
  return delta >= 0 && delta <= days * 86_400_000;
}
