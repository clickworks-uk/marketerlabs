import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentBriefs, contentPieces, contentTopics } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { FORMAT_LABELS, snapshotAllowedClaims, STATE_LABELS } from "@/lib/services/content";
import { CONTENT_FORMATS } from "@/lib/db/schema/content";
import { NewBrief } from "./new-brief";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function BriefsPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  const params = await searchParams;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [briefs, topics, pieces, allowedClaims] = await Promise.all([
    db.select().from(contentBriefs).where(eq(contentBriefs.organisationId, org)).orderBy(desc(contentBriefs.createdAt)),
    db
      .select({ id: contentTopics.id, name: contentTopics.name })
      .from(contentTopics)
      .where(eq(contentTopics.organisationId, org))
      .orderBy(contentTopics.name),
    db
      .select({ id: contentPieces.id, briefId: contentPieces.briefId, state: contentPieces.state })
      .from(contentPieces)
      .where(eq(contentPieces.organisationId, org)),
    snapshotAllowedClaims(org),
  ]);

  const pieceByBrief = new Map(pieces.filter((p) => p.briefId).map((p) => [p.briefId as string, p]));

  return (
    <>
      <PageHeader
        eyebrow="Content marketing"
        title="Briefs"
        description="What a piece is for, agreed before anything is written. A brief records which claims were substantiated the day it was approved, so a claim expiring later shows up as a discrepancy rather than quietly changing what was permitted."
      />

      <Notice
        tone={allowedClaims.length ? "info" : "caution"}
        title={
          allowedClaims.length
            ? `${allowedClaims.length} substantiated ${allowedClaims.length === 1 ? "claim is" : "claims are"} available to a new brief`
            : "You have no substantiated claims"
        }
      >
        {allowedClaims.length ? (
          <>
            A brief written now will permit exactly these, and only these:{" "}
            <span className="text-ink">{allowedClaims.join("; ")}</span>. Anything else must be evidenced in the{" "}
            <Link href="/brand/claims" className="font-medium text-accent underline">
              claims library
            </Link>{" "}
            first.
          </>
        ) : (
          <>
            A brief written now will permit none, so the piece should assert nothing about results, numbers,
            credentials or customer counts. That is deliberate.{" "}
            <Link href="/brand/claims" className="font-medium text-accent underline">
              Add evidence to a claim
            </Link>{" "}
            to change it.
          </>
        )}
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <Card>
          <CardHeader title="New brief" description="The piece is created with it." />
          <NewBrief
            topics={topics}
            formats={CONTENT_FORMATS.map((f) => ({ value: f, label: FORMAT_LABELS[f] }))}
            defaultTopicId={params.topic}
            claimCount={allowedClaims.length}
          />
        </Card>

        <Card>
          <CardHeader title={`Briefs · ${formatNumber(briefs.length)}`} />
          {briefs.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {briefs.map((brief) => {
                const piece = pieceByBrief.get(brief.id);
                return (
                  <li key={brief.id} className="py-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 max-w-[52ch]">
                        {piece ? (
                          <Link
                            href={`/content/pieces/${piece.id}`}
                            className="text-[13px] font-medium hover:text-accent hover:underline"
                          >
                            {brief.title}
                          </Link>
                        ) : (
                          <p className="text-[13px] font-medium">{brief.title}</p>
                        )}
                        {brief.angle ? (
                          <p className="mt-0.5 text-[12px] leading-snug text-muted">{brief.angle}</p>
                        ) : null}
                        <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone="neutral">{FORMAT_LABELS[brief.format]}</Badge>
                          {piece ? <Badge tone="accent">{STATE_LABELS[piece.state]}</Badge> : null}
                          <Badge
                            tone={brief.allowedClaims.length ? "info" : "caution"}
                            title={
                              brief.allowedClaims.length
                                ? brief.allowedClaims.join("; ")
                                : "This brief permits no claims, so the piece must assert nothing."
                            }
                          >
                            {brief.allowedClaims.length
                              ? `${brief.allowedClaims.length} ${brief.allowedClaims.length === 1 ? "claim" : "claims"} permitted`
                              : "no claims permitted"}
                          </Badge>
                        </p>
                        {brief.keyPoints.length ? (
                          <ul className="mt-1.5 flex list-disc flex-col gap-0.5 pl-4">
                            {brief.keyPoints.slice(0, 3).map((p, i) => (
                              <li key={i} className="text-[11.5px] leading-snug text-faint">
                                {p}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                      <p className="shrink-0 text-[11.5px] text-faint">
                        {brief.claimsSnapshotAt ? `claims as at ${formatDate(brief.claimsSnapshotAt)}` : null}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty
              title="No briefs yet"
              detail="A brief fixes what a piece argues, who it is for and what it may claim, before anyone writes a word."
            />
          )}
        </Card>
      </div>
    </>
  );
}
