"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { bookSlotAction, type ActionState } from "@/app/actions";
import type { AvailabilityDay } from "@/lib/services/availability";

/** The zone cannot change mid-session, so there is nothing to subscribe to. */
const subscribeToNothing = () => () => {};
const readVisitorZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** On the server the visitor's zone is unknown, and saying so is the point. */
const readNoZoneOnServer = () => undefined;

/**
 * The public booking form.
 *
 * Shown to a prospect, not a user, so it carries no navigation, no account
 * and no jargon. Times are rendered in the visitor's own zone as well as the
 * host's, because "16:00" means different things to each of them.
 */
export function BookingForm({
  slug,
  days,
  timezone,
  durationMinutes,
  hostName,
  organisationName,
  checkedAgainstCalendar,
}: {
  slug: string;
  days: AvailabilityDay[];
  timezone: string;
  durationMinutes: number;
  hostName?: string;
  organisationName: string;
  checkedAgainstCalendar: boolean;
}) {
  const [state, book, pending] = useActionState<ActionState, FormData>(bookSlotAction, {});
  const [selected, setSelected] = useState<string | undefined>();
  const [dayIndex, setDayIndex] = useState(0);

  /*
   * The visitor's time zone is only knowable in the browser. Reading it
   * during render would make the server's HTML disagree with the client's,
   * and React would discard the markup — a hydration error and a visible
   * flicker on the one screen a prospect ever sees. useSyncExternalStore
   * exists for exactly this: a client snapshot and a server snapshot that
   * are allowed to differ.
   */
  const visitorZone = useSyncExternalStore(subscribeToNothing, readVisitorZone, readNoZoneOnServer);

  const showBothZones = Boolean(visitorZone && visitorZone !== timezone);

  const inVisitorZone = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: visitorZone,
    }).format(new Date(iso));

  if (state.ok) {
    const booked = state.data as { startsAt: string; durationMinutes: number } | undefined;
    return (
      <div className="rounded-panel border border-positive/40 bg-positive-soft p-6">
        <h2 className="font-display text-[19px] font-normal tracking-[0.015em]">You are booked in</h2>
        {booked ? (
          <p className="mt-2 text-[14px] leading-relaxed">
            {new Intl.DateTimeFormat("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
              timeZone: visitorZone ?? timezone,
            }).format(new Date(booked.startsAt))}
            , for {booked.durationMinutes} minutes
            {showBothZones ? ` (your time, ${visitorZone})` : ` (${timezone})`}.
          </p>
        ) : null}
        <p className="mt-3 text-[13px] leading-relaxed text-muted">
          {hostName ?? organisationName} will be in touch to confirm the joining details. If you need to change or
          cancel it, just reply to their email.
        </p>
      </div>
    );
  }

  if (!days.length) {
    return (
      <div className="rounded-panel border border-line bg-raised p-6">
        <h2 className="font-display text-[17px] font-normal tracking-[0.015em]">No times are free at the moment</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          There is nothing available in the next two weeks. Reply to the email you received and{" "}
          {hostName ?? "the sender"} will find a time with you directly.
        </p>
      </div>
    );
  }

  const day = days[Math.min(dayIndex, days.length - 1)];

  return (
    <form action={book} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="start" value={selected ?? ""} />

      <section>
        <h2 className="mb-2 font-display text-[15px] font-normal tracking-[0.015em]">Pick a day</h2>
        <div className="flex flex-wrap gap-1.5">
          {days.map((d, index) => (
            <button
              key={d.date}
              type="button"
              onClick={() => {
                setDayIndex(index);
                setSelected(undefined);
              }}
              className={`rounded-card border px-3 py-1.5 text-[12.5px] ${
                index === dayIndex
                  ? "border-accent bg-accent text-[color:var(--accent-ink)]"
                  : "border-line bg-raised hover:bg-inset"
              }`}
            >
              {d.label}
              <span className="ml-1.5 opacity-70">({d.slots.length})</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-1 font-display text-[15px] font-normal tracking-[0.015em]">Pick a time</h2>
        <p className="mb-2 text-[12px] text-muted">
          {durationMinutes} minutes.{" "}
          {showBothZones ? `Times shown in ${timezone} first, then your time (${visitorZone}).` : `Times shown in ${timezone}.`}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {day.slots.map((slot) => (
            <button
              key={slot.start}
              type="button"
              onClick={() => setSelected(slot.start)}
              aria-pressed={selected === slot.start}
              className={`tnum rounded-card border px-3 py-1.5 text-[12.5px] ${
                selected === slot.start
                  ? "border-accent bg-accent text-[color:var(--accent-ink)]"
                  : "border-line bg-raised hover:bg-inset"
              }`}
            >
              {slot.hostLabel}
              {showBothZones ? <span className="ml-1.5 opacity-70">· {inVisitorZone(slot.start)} your time</span> : null}
            </button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-line pt-4">
        <h2 className="font-display text-[15px] font-normal tracking-[0.015em]">Your details</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold text-muted">Your name</span>
            <input
              name="name"
              required
              className="w-full rounded-card border border-line bg-raised px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold text-muted">Email</span>
            <input
              name="email"
              type="email"
              required
              className="w-full rounded-card border border-line bg-raised px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[12px] font-semibold text-muted">Company (optional)</span>
            <input
              name="companyName"
              className="w-full rounded-card border border-line bg-raised px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[12px] font-semibold text-muted">
              Anything useful to know beforehand? (optional)
            </span>
            <textarea
              name="note"
              rows={3}
              className="w-full resize-y rounded-card border border-line bg-raised px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
            />
          </label>
        </div>
      </section>

      {state.error ? (
        <p className="rounded-card border border-critical/40 bg-critical-soft px-3 py-2 text-[13px] text-critical">
          {state.error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || !selected}
          className="inline-flex items-center rounded-card border border-accent bg-accent px-4 py-2 text-[13px] font-medium text-[color:var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Booking…" : selected ? "Confirm this time" : "Pick a time first"}
        </button>
        {!checkedAgainstCalendar ? (
          <span className="text-[11.5px] text-muted">
            These times come from {hostName ?? "the host"}&apos;s stated availability. Their live diary could not be
            checked, so they may come back to you if something has changed.
          </span>
        ) : null}
      </div>
    </form>
  );
}
