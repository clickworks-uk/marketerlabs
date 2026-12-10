import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { availabilityProfiles, calendarConnections, meetings, organisations, users } from "@/lib/db/schema";
import { resolveCalendarProvider } from "@/lib/providers/calendar";
import type { BusyPeriod } from "@/lib/providers/types";

/**
 * Availability and slot computation for booking links.
 *
 * Times are handled properly rather than approximately. An availability
 * profile stores wall-clock windows ("09:30 to 16:30") against a named time
 * zone, and a booking link is used by someone who may be anywhere, so every
 * conversion goes through the zone rather than through the server's own
 * offset. Getting this wrong by an hour twice a year is the classic way a
 * booking system quietly wastes people's time.
 */

/** The offset, in milliseconds, of a time zone at a given instant. */
function zoneOffsetAt(instant: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((part) => [part.type, part.value]),
  ) as Record<string, string>;

  const asIfUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asIfUtc - instant.getTime();
}

/**
 * The instant at which a wall-clock time occurs in a given zone.
 *
 * Resolved in two passes because the offset itself depends on the instant:
 * the first guess can land on the wrong side of a daylight-saving change, and
 * the second pass corrects it.
 */
export function zonedTimeToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const firstPass = new Date(guess - zoneOffsetAt(new Date(guess), timeZone));
  const corrected = new Date(guess - zoneOffsetAt(firstPass, timeZone));
  return corrected;
}

/** The calendar date and weekday in a given zone, for an instant. */
export function zonedDateParts(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number; weekday: number } {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((part) => [part.type, part.value]),
  ) as Record<string, string>;

  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: weekdays.indexOf(parts.weekday),
  };
}

export interface Slot {
  /** ISO instant, which is what a booking form submits. */
  start: string;
  end: string;
  /** Rendered in the host's zone, for the host-facing views. */
  hostLabel: string;
}

export interface AvailabilityDay {
  /** ISO date in the host's zone, e.g. "2026-12-15". */
  date: string;
  label: string;
  slots: Slot[];
}

export interface BookingProfile {
  id: string;
  organisationId: string;
  organisationName: string;
  name: string;
  slug: string;
  durationMinutes: number;
  timezone: string;
  hostName?: string;
  isActive: boolean;
}

/** Looks up a booking link by its slug. Used by the public page. */
export async function bookingProfileBySlug(slug: string): Promise<BookingProfile | undefined> {
  const db = await getDb();
  const rows = await db
    .select({
      id: availabilityProfiles.id,
      organisationId: availabilityProfiles.organisationId,
      organisationName: organisations.name,
      name: availabilityProfiles.name,
      slug: availabilityProfiles.slug,
      durationMinutes: availabilityProfiles.durationMinutes,
      timezone: availabilityProfiles.timezone,
      hostName: users.name,
      isActive: availabilityProfiles.isActive,
    })
    .from(availabilityProfiles)
    .innerJoin(organisations, eq(availabilityProfiles.organisationId, organisations.id))
    .leftJoin(users, eq(availabilityProfiles.userId, users.id))
    .where(eq(availabilityProfiles.slug, slug))
    .limit(1);

  const row = rows[0];
  return row ? { ...row, hostName: row.hostName ?? undefined } : undefined;
}

function overlaps(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

/**
 * Computes bookable slots for the next `days` days.
 *
 * Slots are removed for: anything outside the weekly windows, anything inside
 * the minimum notice period, days that already have `maxPerDay` meetings, any
 * overlap with a meeting already on record, and any overlap with a busy period
 * read from the connected calendar.
 *
 * Where no calendar is connected, that last check cannot run — so the result
 * reports `checkedAgainstCalendar: false` rather than implying the host is
 * definitely free.
 */
export async function availableSlots(options: {
  profileId: string;
  days?: number;
  now?: Date;
}): Promise<{ days: AvailabilityDay[]; checkedAgainstCalendar: boolean; timezone: string }> {
  const db = await getDb();
  const horizon = Math.min(options.days ?? 14, 60);
  const now = options.now ?? new Date();

  const profileRows = await db
    .select()
    .from(availabilityProfiles)
    .where(eq(availabilityProfiles.id, options.profileId))
    .limit(1);

  const profile = profileRows[0];
  if (!profile || !profile.isActive) {
    return { days: [], checkedAgainstCalendar: false, timezone: profile?.timezone ?? "Europe/London" };
  }

  const windowStart = new Date(now.getTime() + profile.minNoticeHours * 3_600_000);
  const windowEnd = new Date(now.getTime() + horizon * 86_400_000);

  /* Meetings already on record for this organisation. */
  const booked = await db
    .select({ startsAt: meetings.startsAt, endsAt: meetings.endsAt })
    .from(meetings)
    .where(
      and(
        eq(meetings.organisationId, profile.organisationId),
        inArray(meetings.status, ["proposed", "awaiting_confirmation", "confirmed"]),
        gte(meetings.endsAt, windowStart),
        lte(meetings.startsAt, windowEnd),
      ),
    );

  /* Busy periods from a connected calendar, where the read grant exists. */
  let busy: BusyPeriod[] = [];
  let checkedAgainstCalendar = false;

  const connections = await db
    .select()
    .from(calendarConnections)
    .where(
      and(
        eq(calendarConnections.organisationId, profile.organisationId),
        eq(calendarConnections.status, "connected"),
        eq(calendarConnections.canReadBusy, true),
      ),
    );

  for (const connection of connections) {
    const provider = resolveCalendarProvider(connection.provider);
    if (!provider?.isConfigured() || !connection.credentialRef) continue;
    try {
      busy = busy.concat(await provider.getBusy(connection.credentialRef, windowStart, windowEnd));
      checkedAgainstCalendar = true;
    } catch {
      // A calendar outage must not silently present a host as free, so the
      // flag stays false and the UI says the diary could not be checked.
    }
  }

  const slotMs = profile.durationMinutes * 60_000;
  const stepMs = (profile.durationMinutes + profile.bufferMinutes) * 60_000;
  const days: AvailabilityDay[] = [];

  const dayFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: profile.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const timeFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: profile.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  for (let dayOffset = 0; dayOffset < horizon; dayOffset += 1) {
    const probe = new Date(now.getTime() + dayOffset * 86_400_000);
    const { year, month, day, weekday } = zonedDateParts(probe, profile.timezone);
    const windows = profile.weeklyHours.filter((w) => w.day === weekday);
    if (!windows.length) continue;

    const slots: Slot[] = [];
    let bookedThisDay = 0;

    for (const window of windows) {
      const [startHour, startMinute] = window.start.split(":").map(Number);
      const [endHour, endMinute] = window.end.split(":").map(Number);
      if (![startHour, startMinute, endHour, endMinute].every(Number.isFinite)) continue;

      const openAt = zonedTimeToInstant(year, month, day, startHour, startMinute, profile.timezone);
      const closeAt = zonedTimeToInstant(year, month, day, endHour, endMinute, profile.timezone);

      for (let cursor = openAt.getTime(); cursor + slotMs <= closeAt.getTime(); cursor += stepMs) {
        const start = cursor;
        const end = cursor + slotMs;

        if (start < windowStart.getTime()) continue;
        if (start > windowEnd.getTime()) break;

        const clash =
          booked.some((m) => overlaps(start, end, m.startsAt.getTime(), m.endsAt.getTime())) ||
          busy.some((b) => overlaps(start, end, b.start.getTime(), b.end.getTime()));

        if (clash) {
          bookedThisDay += 1;
          continue;
        }

        slots.push({
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          hostLabel: `${timeFormatter.format(new Date(start))}–${timeFormatter.format(new Date(end))}`,
        });
      }
    }

    if (bookedThisDay >= profile.maxPerDay) continue;
    const allowed = Math.max(0, profile.maxPerDay - bookedThisDay);
    if (!slots.length) continue;

    days.push({
      date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      label: dayFormatter.format(probe),
      slots: slots.slice(0, allowed),
    });
  }

  return { days, checkedAgainstCalendar, timezone: profile.timezone };
}
