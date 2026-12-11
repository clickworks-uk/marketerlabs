import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/services/session";
import {
  FORMAT_LABELS,
  STATE_LABELS,
  draftEstimate,
  everUsedAModel,
  mayApprove,
  mayPublish,
  pieceWithContext,
} from "@/lib/services/content";
import { isAiAvailable } from "@/lib/ai/model";
import { ApprovePiece, DraftPiece, EditBody, PublishPiece } from "../../content-client";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  EngineBadge,
  Meter,
  Notice,
  PageHeader,
  Stripe,
} from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const SEVERITY: Record<string, { tone: "critical" | "caution" | "info" | "positive"; label: string }> = {
  critical: { tone: "critical", label: "Must fix" },
  warning: { tone: "caution", label: "Worth a look" },
  info: { tone: "info", label: "Note" },
};

export default async function PiecePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();

  const [context, cost] = await Promise.all([
    pieceWithContext(session.organisationId, id),
    draftEstimate(session.organisationId),
  ]);
  if (!context) notFound();

  const { piece, brief, versions, distribution, drift } = context;
  const approveGate = mayApprove(piece);
  const publishGate = mayPublish(piece);
  const usedAModel = everUsedAModel(versions);
  const findings = piece.reviewFindings;
  const critical = findings.filter((f) => f.severity === "critical");
  const others = findings.filter((f) => f.severity !== "critical" && f.kind !== "good");
  const good = findings.filter((f) => f.kind === "good");

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/content" className="hover:underline">
              Content
            </Link>{" "}
            / {FORMAT_LABELS[piece.format]}
          </>
        }
        title={piece.title}
        description={brief?.angle ?? undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{STATE_LABELS[piece.state]}</Badge>
            <EngineBadge engine={piece.engine} />
            {piece.publishedUrl ? (
              <a
                href={piece.publishedUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="text-[12.5px] font-medium text-accent hover:underline"
              >
                View live →
              </a>
            ) : null}
          </div>
        }
      />

      {piece.isOutline === "true" ? (
        <Notice tone="info" title="This is the outline, not a draft">
          Built from your brief so there is a shape to write into. Nothing here was written for you, and it
          cannot be approved or published until someone has written over it.
        </Notice>
      ) : null}

      {usedAModel && piece.engine !== "ai" ? (
        <Notice tone="info" title="A model wrote an earlier draft of this">
          The current text was edited by hand, but version history shows a model produced a draft along the way.
          That stays on the record: one human edit should not make a model-written piece indistinguishable from
          one somebody wrote themselves.
        </Notice>
      ) : null}

      {drift.withdrawn.length ? (
        <div className={piece.isOutline === "true" || (usedAModel && piece.engine !== "ai") ? "mt-3" : ""}>
          <Notice tone="caution" title="A claim this brief permitted is no longer substantiated">
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {drift.withdrawn.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="mt-2">
              The brief was written when these had evidence on file. If the copy rests on one, it needs changing
              or the claim needs re-evidencing in the{" "}
              <Link href="/brand/claims" className="font-medium text-accent underline">
                claims library
              </Link>
              .
            </p>
          </Notice>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Draft"
              description={
                piece.body
                  ? `${formatNumber(piece.wordCount)} words${brief?.wordTarget ? ` of about ${formatNumber(brief.wordTarget)}` : ""}`
                  : "Nothing written yet."
              }
            />
            <EditBody pieceId={piece.id} title={piece.title} body={piece.body} />
          </Card>

          <Card>
            <CardHeader title="Version history" description="Append-only, so who wrote what stays answerable." />
            {versions.length ? (
              <ul className="flex flex-col divide-y divide-line">
                {versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <span className="flex items-center gap-2 text-[12.5px]">
                      <span className="tnum font-semibold">v{v.version}</span>
                      <EngineBadge engine={v.engine} />
                      {v.note ? <span className="text-muted">{v.note}</span> : null}
                    </span>
                    <span className="tnum text-[11.5px] text-faint">
                      {formatNumber(v.wordCount)} words
                      {v.voiceScore !== null ? ` · voice ${Math.round(v.voiceScore)}` : ""} ·{" "}
                      {formatDateTime(v.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12.5px] text-faint">No drafts yet.</p>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Write" />
            <DraftPiece
              pieceId={piece.id}
              hasBrief={Boolean(brief)}
              cost={cost.total}
              aiAvailable={isAiAvailable}
            />
          </Card>

          <Card>
            <CardHeader
              title="Brand check"
              description={piece.reviewedAt ? `Checked ${formatDateTime(piece.reviewedAt)}` : "Not checked since the last change."}
            />
            {piece.voiceScore !== null ? (
              <div className="mb-3">
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="text-[11.5px] text-muted">Sounds like you</span>
                  <span className="tnum text-[13px] font-semibold">{Math.round(piece.voiceScore)}/100</span>
                </div>
                <Meter value={piece.voiceScore} showValue={false} label="voice score" />
              </div>
            ) : null}

            {critical.length ? (
              <ul className="flex flex-col gap-2">
                {critical.map((f, i) => (
                  <li key={i} className="relative overflow-hidden rounded-card border border-critical/40 bg-critical-soft p-2.5">
                    <Stripe tone="critical" />
                    <p className="pl-1 text-[12.5px] font-semibold">{f.title}</p>
                    <p className="mt-0.5 pl-1 text-[11.5px] leading-snug text-muted">{f.detail}</p>
                    {f.excerpt ? (
                      <p className="mt-1 pl-1 font-mono text-[11px] leading-snug text-faint">“{f.excerpt}”</p>
                    ) : null}
                    {f.suggestion ? (
                      <p className="mt-1 pl-1 text-[11.5px] leading-snug">{f.suggestion}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {others.length ? (
              <ul className={`flex flex-col gap-1.5 ${critical.length ? "mt-3" : ""}`}>
                {others.map((f, i) => {
                  const meta = SEVERITY[f.severity] ?? SEVERITY.info;
                  return (
                    <li key={i} className="rounded-card border border-line bg-sunken px-2.5 py-2">
                      <p className="flex items-center gap-1.5 text-[12.5px] font-medium">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {f.title}
                      </p>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{f.detail}</p>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {good.length && !critical.length ? (
              <p className="mt-2 text-[12px] leading-relaxed text-positive">{good[0].title}</p>
            ) : null}

            {!findings.length ? (
              <p className="text-[12.5px] text-faint">Nothing checked yet. Write or save a draft to run the check.</p>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Approve" description="A person has to put their name to this." />
            <ApprovePiece pieceId={piece.id} blockedBy={approveGate.reasons} />
            {piece.approvedAt ? (
              <p className="mt-2 text-[11.5px] text-faint">Approved {formatDateTime(piece.approvedAt)}.</p>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Publish" />
            <PublishPiece pieceId={piece.id} blockedBy={publishGate.reasons} />
            {distribution.length ? (
              <ul className="mt-3 flex flex-col gap-1 border-t border-line pt-2">
                {distribution.map((d) => (
                  <li key={d.id} className="flex items-baseline justify-between gap-2 text-[11.5px]">
                    <span>{humanise(d.channel)}</span>
                    <span className="text-faint">{d.publishedAt ? formatDateTime(d.publishedAt) : "—"}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {brief ? (
            <Card>
              <CardHeader title="The brief" />
              <div className="flex flex-col gap-2">
                {brief.audience ? <Detail label="Written for">{brief.audience}</Detail> : null}
                {brief.keyPoints.length ? (
                  <Detail label="Key points">
                    <ul className="flex list-disc flex-col gap-0.5 pl-4">
                      {brief.keyPoints.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </Detail>
                ) : null}
                {brief.mustAnswer.length ? (
                  <Detail label="Must answer">
                    <ul className="flex list-disc flex-col gap-0.5 pl-4">
                      {brief.mustAnswer.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </Detail>
                ) : null}
                <Detail label="Claims permitted">
                  {brief.allowedClaims.length ? (
                    <ul className="flex list-disc flex-col gap-0.5 pl-4">
                      {brief.allowedClaims.map((c) => (
                        <li key={c} className={drift.withdrawn.includes(c) ? "text-caution line-through" : ""}>
                          {c}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-muted">
                      None. This piece must assert nothing about results, numbers or credentials.
                    </span>
                  )}
                </Detail>
                {drift.added.length ? (
                  <p className="text-[11.5px] leading-snug text-faint">
                    {drift.added.length} {drift.added.length === 1 ? "claim has" : "claims have"} been
                    substantiated since this brief was written. They are not available to it — write a new brief
                    to use them.
                  </p>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
