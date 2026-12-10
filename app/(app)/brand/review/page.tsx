import { requireSession } from "@/lib/services/session";
import { brandIntelligence, recentReviews } from "@/lib/services/brand";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader } from "@/components/ui";
import { formatDateTime, formatNumber, truncate } from "@/lib/format";
import { CopyReview } from "./review-client";

export default async function BrandReviewPage() {
  const session = await requireSession();
  const [brand, reviews] = await Promise.all([
    brandIntelligence(session.organisationId),
    recentReviews(session.organisationId, 8),
  ]);

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Consistency Check"
        description="Paste any copy — a landing page, an advert, an email someone wrote by hand — and see what it claims without evidence, what it says that you have forbidden, and how far it sits from how you write."
      />

      <Notice tone="info" title="What this catches that a proofread does not">
        The claim check is mechanical: it looks for the shapes a claim takes — a number, a superlative, a credential,
        a guarantee — and asks whether you hold evidence for each one. A sentence can be well written, on brand and
        entirely unsupportable, and that is exactly the sentence that causes trouble later.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CopyReview usableClaims={brand.usableClaims.length} hasVoice={Boolean(brand.voice?.measurements)} />
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Checked against" />
            {brand.usableClaims.length ? (
              <ul className="flex flex-col gap-1.5">
                {brand.usableClaims.map((claim) => (
                  <li key={claim.id} className="text-[12px] leading-snug">
                    <Badge tone="positive">evidenced</Badge>{" "}
                    <span className="text-muted">{truncate(claim.claim, 90)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12.5px] text-muted">
                No substantiated claims on file, so every claim-shaped statement in your copy will be flagged. Add
                them under Claims with their evidence.
              </p>
            )}

            {brand.profile?.prohibitedClaims?.length ? (
              <div className="mt-3 border-t border-line pt-2">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Never say</p>
                <div className="flex flex-wrap gap-1">
                  {brand.profile.prohibitedClaims.map((term) => (
                    <Badge key={term} tone="critical">{term}</Badge>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader title={`Recent checks (${formatNumber(reviews.length)})`} />
            {!reviews.length ? (
              <Empty title="Nothing checked yet" detail="Results are kept so a decision about a piece of copy can be traced back." />
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {reviews.map((review) => {
                  const critical = review.findings.filter((f) => f.severity === "critical").length;
                  return (
                    <li key={review.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[12.5px] font-medium">{review.label ?? "Untitled"}</span>
                        <Badge tone={critical ? "critical" : "positive"}>
                          {critical ? `${critical} to fix` : "clear"}
                        </Badge>
                      </div>
                      <p className="truncate text-[11.5px] text-muted">{truncate(review.content, 70)}</p>
                      <p className="text-[10.5px] text-faint">
                        {review.voiceScore !== null ? `Voice ${Math.round(review.voiceScore)}/100 · ` : ""}
                        {formatDateTime(review.createdAt)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
