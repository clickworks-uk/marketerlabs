import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { FORMAT_LABELS, STATE_LABELS, calendar } from "@/lib/services/content";
import { schedulePieceAction } from "@/app/actions";
import { Badge, Card, CardHeader, Empty, EngineBadge, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { daysAgo, formatDate, formatNumber, isPast } from "@/lib/format";
import type { ContentState } from "@/lib/db/schema/content";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<ContentState, "neutral" | "accent" | "positive" | "caution" | "info"> = {
  idea: "neutral",
  briefed: "info",
  drafting: "info",
  in_review: "caution",
  approved: "accent",
  scheduled: "accent",
  published: "positive",
  archived: "neutral",
};

export default async function CalendarPage() {
  const session = await requireSession();
  const pieces = await calendar({
    organisationId: session.organisationId,
    from: daysAgo(90),
    to: daysAgo(-180),
  });

  const published = pieces.filter((p) => p.state === "published");
  const scheduled = pieces.filter((p) => p.plannedFor && p.state !== "published" && p.state !== "archived");
  const unscheduled = pieces.filter((p) => !p.plannedFor && p.state !== "published" && p.state !== "archived");
  const overdue = scheduled.filter((p) => isPast(p.plannedFor));

  return (
    <>
      <PageHeader
        eyebrow="Content marketing"
        title="Calendar"
        description="What is planned, what is late, and what has no date yet. A piece shows as ready only when it would actually pass the publish gate."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <div className="rounded-card border border-line bg-raised p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-faint">Scheduled</p>
          <p className="tnum mt-1 font-display text-[22px] leading-none font-semibold">{formatNumber(scheduled.length)}</p>
        </div>
        <div className="rounded-card border border-line bg-raised p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-faint">Past its date</p>
          <p className={`tnum mt-1 font-display text-[22px] leading-none font-semibold ${overdue.length ? "text-caution" : ""}`}>
            {formatNumber(overdue.length)}
          </p>
        </div>
        <div className="rounded-card border border-line bg-raised p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-faint">No date</p>
          <p className="tnum mt-1 font-display text-[22px] leading-none font-semibold">{formatNumber(unscheduled.length)}</p>
        </div>
        <div className="rounded-card border border-line bg-raised p-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-faint">Published</p>
          <p className="tnum mt-1 font-display text-[22px] leading-none font-semibold text-positive">
            {formatNumber(published.length)}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {[
          { title: "Scheduled", rows: scheduled, empty: "Nothing has a date yet." },
          { title: "No date set", rows: unscheduled, empty: "Everything in flight has a date." },
          { title: "Published", rows: published, empty: "Nothing published yet." },
        ].map((group) => (
          <Card key={group.title}>
            <CardHeader title={`${group.title} · ${formatNumber(group.rows.length)}`} />
            {group.rows.length ? (
              <ul className="flex flex-col divide-y divide-line">
                {group.rows.map((piece) => {
                  const late = group.title === "Scheduled" && isPast(piece.plannedFor);
                  return (
                    <li key={piece.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <Link
                          href={`/content/pieces/${piece.id}`}
                          className="text-[13px] font-medium hover:text-accent hover:underline"
                        >
                          {piece.title}
                        </Link>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                          <Badge tone={STATE_TONE[piece.state]}>{STATE_LABELS[piece.state]}</Badge>
                          <Badge tone="neutral">{FORMAT_LABELS[piece.format]}</Badge>
                          <EngineBadge engine={piece.engine} />
                          {piece.topicName ? <span>{piece.topicName}</span> : null}
                          {piece.voiceScore !== null ? (
                            <span className="tnum">voice {Math.round(piece.voiceScore)}</span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {late ? <Badge tone="caution">past its date</Badge> : null}
                        {piece.publishedAt ? (
                          <span className="text-[11.5px] text-faint">{formatDate(piece.publishedAt)}</span>
                        ) : (
                          <form action={schedulePieceAction} className="flex items-center gap-1.5">
                            <input type="hidden" name="pieceId" value={piece.id} />
                            <input
                              type="date"
                              name="plannedFor"
                              defaultValue={
                                piece.plannedFor ? new Date(piece.plannedFor).toISOString().slice(0, 10) : ""
                              }
                              className={`${inputClass} w-[9.5rem] py-1 text-[12px]`}
                            />
                            <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                              Set
                            </button>
                          </form>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[12.5px] text-faint">{group.empty}</p>
            )}
          </Card>
        ))}

        {!pieces.length ? (
          <Empty
            title="Nothing planned"
            detail="Write a brief and the piece it creates will appear here."
            action={
              <Link href="/content/briefs" className="text-[12.5px] font-medium text-accent hover:underline">
                Write a brief →
              </Link>
            }
          />
        ) : null}
      </div>
    </>
  );
}
