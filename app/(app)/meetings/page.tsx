import Link from "next/link";
import { and, asc, eq, gte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { availabilityProfiles, calendarConnections, companies, contacts, meetings } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { Badge, Card, CardHeader, Detail, Empty, Notice, PageHeader, Stat } from "@/components/ui";
import { daysAgo, formatDateTime, formatNumber, humanise } from "@/lib/format";
import { config } from "@/lib/config";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function MeetingsPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [upcoming, profiles, connections] = await Promise.all([
    db
      .select({
        id: meetings.id,
        title: meetings.title,
        startsAt: meetings.startsAt,
        endsAt: meetings.endsAt,
        status: meetings.status,
        location: meetings.location,
        writtenToCalendar: meetings.writtenToCalendar,
        companyId: meetings.companyId,
        companyName: companies.name,
        contactFirst: contacts.firstName,
        contactLast: contacts.lastName,
      })
      .from(meetings)
      .leftJoin(companies, eq(meetings.companyId, companies.id))
      .leftJoin(contacts, eq(meetings.contactId, contacts.id))
      .where(and(eq(meetings.organisationId, org), gte(meetings.startsAt, daysAgo(1))))
      .orderBy(asc(meetings.startsAt))
      .limit(40),
    db.select().from(availabilityProfiles).where(eq(availabilityProfiles.organisationId, org)),
    db.select().from(calendarConnections).where(eq(calendarConnections.organisationId, org)),
  ]);

  const connected = connections.filter((c) => c.status === "connected");
  const canWrite = connected.filter((c) => c.canCreateEvents);

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Meetings"
        description="Availability, booking links and upcoming sales meetings. Reading your free/busy and writing an event are separate permissions."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Upcoming" value={formatNumber(upcoming.filter((m) => m.status === "confirmed" || m.status === "proposed").length)} />
        <Stat label="Availability profiles" value={formatNumber(profiles.length)} />
        <Stat label="Calendars connected" value={formatNumber(connected.length)} tone={connected.length ? "positive" : "caution"} />
        <Stat
          label="May create events"
          value={formatNumber(canWrite.length)}
          tone={canWrite.length ? "positive" : "neutral"}
          sub="a separate grant from reading"
        />
      </div>

      {!connected.length && (
        <div className="mb-4">
          <Notice tone="caution" title="No calendar is connected">
            Without one, availability cannot be checked against your real diary and no invite can be sent. Meetings can
            still be recorded by hand so the pipeline stays accurate. Connect Google or Microsoft under{" "}
            <Link href="/settings/integrations" className="underline underline-offset-2">
              Integrations
            </Link>
            .
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Upcoming meetings" />
            {!upcoming.length ? (
              <Empty
                title="Nothing booked"
                detail="When a prospect asks to meet, the sales agent prepares the booking and leaves it for you to confirm — it does not write to anyone's diary on its own."
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {upcoming.map((meeting) => (
                  <li key={meeting.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[13px] font-semibold">{meeting.title}</span>
                      <span className="flex gap-1">
                        <Badge
                          tone={
                            meeting.status === "confirmed" || meeting.status === "completed"
                              ? "positive"
                              : meeting.status === "cancelled" || meeting.status === "no_show"
                                ? "critical"
                                : "caution"
                          }
                        >
                          {humanise(meeting.status)}
                        </Badge>
                        {meeting.writtenToCalendar ? (
                          <Badge tone="positive">in the calendar</Badge>
                        ) : (
                          <Badge tone="neutral" title="No calendar write has been authorised for this meeting.">
                            not in a calendar
                          </Badge>
                        )}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-muted">
                      {formatDateTime(meeting.startsAt)} – {formatDateTime(meeting.endsAt)}
                      {meeting.location ? ` · ${meeting.location}` : ""}
                    </p>
                    <p className="mt-0.5 text-[12px]">
                      {[meeting.contactFirst, meeting.contactLast].filter(Boolean).join(" ")}
                      {meeting.companyId ? (
                        <>
                          {" at "}
                          <Link href={`/companies/${meeting.companyId}`} className="underline underline-offset-2 hover:text-accent">
                            {meeting.companyName}
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Availability" description="The windows a booking link offers." />
            {!profiles.length ? (
              <p className="text-[12.5px] text-muted">No availability profile is set up.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {profiles.map((profile) => (
                  <li key={profile.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-semibold">{profile.name}</span>
                      <Badge tone={profile.isActive ? "positive" : "neutral"}>
                        {profile.isActive ? "active" : "paused"}
                      </Badge>
                    </div>
                    <a
                      href={`/book/${profile.slug}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="mt-0.5 block truncate font-mono text-[11px] text-muted underline decoration-line-strong underline-offset-2 hover:text-accent"
                      title="Open the booking page as a prospect sees it"
                    >
                      {config.appUrl.replace(/\/$/, "")}/book/{profile.slug}
                    </a>
                    <dl className="mt-2">
                      <Detail label="Duration">{profile.durationMinutes} minutes</Detail>
                      <Detail label="Buffer">{profile.bufferMinutes} minutes</Detail>
                      <Detail label="Minimum notice">{profile.minNoticeHours} hours</Detail>
                      <Detail label="Maximum per day">{profile.maxPerDay}</Detail>
                      <Detail label="Time zone">{profile.timezone}</Detail>
                    </dl>
                    {profile.weeklyHours.length > 0 && (
                      <ul className="mt-2 flex flex-col gap-0.5">
                        {profile.weeklyHours.map((window) => (
                          <li key={`${window.day}-${window.start}`} className="flex justify-between text-[11.5px]">
                            <span className="text-faint">{DAY_NAMES[window.day]}</span>
                            <span className="tnum">
                              {window.start}–{window.end}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Calendar connections" />
            {!connections.length ? (
              <p className="text-[12.5px] text-muted">No calendar connected.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {connections.map((connection) => (
                  <li key={connection.id} className="rounded-card border border-line bg-sunken p-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium">{connection.accountEmail}</span>
                      <Badge tone={connection.status === "connected" ? "positive" : "neutral"}>
                        {humanise(connection.status)}
                      </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone={connection.canReadBusy ? "positive" : "neutral"}>
                        {connection.canReadBusy ? "may read free/busy" : "cannot read free/busy"}
                      </Badge>
                      <Badge tone={connection.canCreateEvents ? "caution" : "neutral"}>
                        {connection.canCreateEvents ? "may create events" : "cannot create events"}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[11.5px] leading-snug text-faint">
              Being able to see when someone is free does not imply permission to put something in their diary. Each is
              granted separately, and a meeting is only written to a calendar when the second grant exists.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
