import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { contentOverview, mayApprove, mayPublish, STATE_LABELS } from "@/lib/services/content";
import { brandIntelligence } from "@/lib/services/brand";
import { Badge, Card, CardHeader, Empty, EngineBadge, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";
import type { ContentState } from "@/lib/db/schema/content";

export const dynamic = "force-dynamic";

export default async function ContentPage() {
  const session = await requireSession();
  const [overview, brand] = await Promise.all([
    contentOverview(session.organisationId),
    brandIntelligence(session.organisationId),
  ]);

  /*
   * Read from the brand record rather than from the readiness checklist:
   * matching a checklist's wording would break silently the next time
   * somebody rewords a label.
   */
  const hasSubstantiatedClaims = brand.usableClaims.length > 0;
  const hasVoiceProfile = Boolean(brand.voice);

  const count = (state: ContentState) => overview.byState[state] ?? 0;
  const inFlight = count("drafting") + count("in_review") + count("approved") + count("scheduled");
  const observedTopics = overview.topics
    .filter((t) => t.basis === "observed")
    .reduce((n, t) => n + t.count, 0);
  const ideaTopics = overview.topics
    .filter((t) => t.basis !== "observed")
    .reduce((n, t) => n + t.count, 0);

  return (
    <>
      <PageHeader
        eyebrow="Content marketing"
        title="Content"
        description="Plan, write, check and publish. Nothing written here may assert a claim your brand record cannot support, and nothing a model wrote goes out without a person putting their name to it."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Published" value={formatNumber(count("published"))} tone="positive" />
        <Stat label="In flight" value={formatNumber(inFlight)} sub="Drafting, in review, approved or scheduled" />
        <Stat
          label="Topics"
          value={formatNumber(observedTopics + ideaTopics)}
          sub={`${observedTopics} from things on file, ${ideaTopics} ${ideaTopics === 1 ? "idea" : "ideas"}`}
        />
        <Stat label="Briefs" value={formatNumber(overview.briefs)} />
      </div>

      {!hasSubstantiatedClaims ? (
        <Notice tone="caution" title="You have no substantiated claims, so content written here will assert nothing">
          That is the correct behaviour, not a fault: a piece cannot say you have served 200 clients until the
          claims library has evidence for it.{" "}
          <Link href="/brand/claims" className="font-medium text-accent underline">
            Add evidence to your claims
          </Link>{" "}
          and new briefs will permit them.
        </Notice>
      ) : null}

      {!hasVoiceProfile ? (
        <div className="mt-3">
          <Notice tone="info" title="No voice profile yet">
            Drafts will still be written and checked, but the voice score will have nothing of yours to compare
            against.{" "}
            <Link href="/brand/voice" className="font-medium text-accent underline">
              Analyse your writing
            </Link>{" "}
            first for that part to mean anything.
          </Notice>
        </div>
      ) : null}

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader
            title="Waiting on you"
            description="Everything part-written, checked but unapproved, or scheduled."
            action={
              <Link href="/content/calendar" className="text-[12.5px] font-medium text-accent hover:underline">
                Calendar →
              </Link>
            }
          />
          {overview.needsAttention.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {overview.needsAttention.map((piece) => {
                const approveGate = mayApprove({
                  state: piece.state,
                  body: "placeholder",
                  reviewFindings: piece.reviewFindings,
                  reviewedAt: new Date(),
                });
                const publishGate = mayPublish({
                  state: piece.state,
                  engine: piece.engine,
                  body: "placeholder",
                  approvedByUserId: piece.approvedByUserId,
                  reviewFindings: piece.reviewFindings,
                });
                const critical = piece.reviewFindings.filter((f) => f.severity === "critical").length;
                return (
                  <li key={piece.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link
                        href={`/content/pieces/${piece.id}`}
                        className="text-[13px] font-medium hover:text-accent hover:underline"
                      >
                        {piece.title}
                      </Link>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                        <Badge tone="neutral">{STATE_LABELS[piece.state]}</Badge>
                        <EngineBadge engine={piece.engine} />
                        {piece.plannedFor ? <span>planned {formatDate(piece.plannedFor)}</span> : null}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {critical > 0 ? (
                        <Badge tone="critical">
                          {critical} to resolve
                        </Badge>
                      ) : !approveGate.allowed ? (
                        <Badge tone="caution">needs checking</Badge>
                      ) : !publishGate.allowed ? (
                        <Badge tone="caution">needs approval</Badge>
                      ) : (
                        <Badge tone="positive">ready</Badge>
                      )}
                      {piece.voiceScore !== null ? (
                        <p className="tnum mt-1 text-[11.5px] text-faint">voice {Math.round(piece.voiceScore)}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty
              title="Nothing in flight"
              detail="Start from a topic, write a brief, and the piece will appear here."
              action={
                <Link href="/content/strategy" className="text-[12.5px] font-medium text-accent hover:underline">
                  Find topics →
                </Link>
              }
            />
          )}
        </Card>

        <Card>
          <CardHeader
            title="Questions people actually asked"
            description="Pulled from replies in your inbox, quoted as written."
          />
          {overview.questions.length ? (
            <>
              <ul className="flex flex-col gap-2">
                {overview.questions.map((q) => (
                  <li key={q.question} className="rounded-card border border-line bg-sunken px-2.5 py-2">
                    <p className="text-[12.5px] leading-snug">{q.question}</p>
                    {q.askedBy ? <p className="mt-1 text-[11px] text-faint">{q.askedBy}</p> : null}
                  </li>
                ))}
              </ul>
              <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
                The strongest evidence a subject is worth covering is that somebody already asked. These become
                topics verbatim rather than being paraphrased into something tidier.
              </p>
            </>
          ) : (
            <Empty
              title="No questions yet"
              detail="Once prospects reply to outbound, any question they ask will surface here as a candidate subject."
            />
          )}
        </Card>
      </div>
    </>
  );
}
