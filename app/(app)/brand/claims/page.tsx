import { requireSession } from "@/lib/services/session";
import { brandIntelligence } from "@/lib/services/brand";
import { deleteClaimAction, saveClaimAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber, humanise, isPast, isWithinDays } from "@/lib/format";

const SUBSTANTIATION_LABELS: Record<string, string> = {
  case_study: "A case study or named client result",
  measurement: "A measurement you can reproduce",
  certification: "A certification or accreditation",
  customer_count: "A count you can evidence from your own records",
  third_party_review: "Third-party reviews or ratings",
  contract_or_warranty: "A contractual commitment or warranty",
  public_record: "A public record anyone can check",
  none: "Nothing on file",
};

const STATUS_TONE = {
  substantiated: "positive",
  draft: "neutral",
  unsubstantiated: "caution",
  expired: "critical",
  withdrawn: "neutral",
} as const;

export default async function ClaimsPage() {
  const session = await requireSession();
  const brand = await brandIntelligence(session.organisationId);

  const usable = brand.usableClaims;
  const needingEvidence = brand.claims.filter((c) => c.status === "unsubstantiated" || c.status === "draft");
  const expired = brand.claims.filter((c) => c.status === "expired" || (c.reviewBy && isPast(c.reviewBy)));
  const dueSoon = usable.filter((c) => isWithinDays(c.reviewBy, 30));

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Claims"
        description="Every claim your marketing makes, and the evidence behind it. Only claims with evidence on file reach the outreach writer."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Usable in outreach" value={formatNumber(usable.length)} tone={usable.length ? "positive" : "caution"} />
        <Stat label="Need evidence" value={formatNumber(needingEvidence.length)} tone={needingEvidence.length ? "caution" : "neutral"} />
        <Stat label="Expired" value={formatNumber(expired.length)} tone={expired.length ? "critical" : "neutral"} sub="past their review date" />
        <Stat label="Due for review soon" value={formatNumber(dueSoon.length)} tone={dueSoon.length ? "caution" : "neutral"} sub="within 30 days" />
      </div>

      <Notice tone="info" title="Why a claim needs evidence before it is used">
        An objective claim — a number, a superlative, a credential, a guarantee — needs evidence the advertiser holds
        at the time it is made. That is the rule under the CAP Code, and it is also just honesty: a prospect who asks
        &ldquo;where does that figure come from?&rdquo; deserves an answer. So a claim here is only given to the
        outreach writer once someone has recorded what backs it up. This is a control, not legal advice.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader title={`Claims library (${formatNumber(brand.claims.length)})`} />
            {!brand.claims.length ? (
              <Empty
                title="No claims recorded"
                detail="Add the things your marketing says about you — how many clients you have, what you are accredited in, what you guarantee — each with what backs it up."
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {brand.claims.map((claim) => {
                  const stale = claim.reviewBy ? isPast(claim.reviewBy) : false;
                  const effectiveStatus = stale && claim.status === "substantiated" ? "expired" : claim.status;
                  return (
                    <li
                      key={claim.id}
                      className="relative overflow-hidden rounded-card border border-line bg-sunken py-3 pl-4 pr-3"
                    >
                      <Stripe
                        tone={
                          effectiveStatus === "substantiated"
                            ? "positive"
                            : effectiveStatus === "expired"
                              ? "critical"
                              : "caution"
                        }
                      />
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 text-[13px] font-medium leading-snug">&ldquo;{claim.claim}&rdquo;</p>
                        <span className="flex shrink-0 flex-wrap gap-1">
                          <Badge tone={STATUS_TONE[effectiveStatus] ?? "neutral"}>{humanise(effectiveStatus)}</Badge>
                          {claim.allowedInOutreach && effectiveStatus === "substantiated" ? (
                            <Badge tone="accent">used in outreach</Badge>
                          ) : (
                            <Badge tone="neutral" title="Not given to the outreach writer.">
                              withheld
                            </Badge>
                          )}
                        </span>
                      </div>

                      <p className="mt-1 text-[12px] text-muted">
                        <strong className="text-ink">Backed by:</strong>{" "}
                        {SUBSTANTIATION_LABELS[claim.substantiationType] ?? claim.substantiationType}
                        {claim.evidence ? ` — ${claim.evidence}` : ""}
                      </p>
                      {claim.evidenceUrl ? (
                        <a
                          href={claim.evidenceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="text-[11.5px] text-muted underline underline-offset-2 hover:text-accent"
                        >
                          {claim.evidenceUrl}
                        </a>
                      ) : null}
                      <p className="mt-1 text-[10.5px] text-faint">
                        {claim.verifiedAt ? `Evidence recorded ${formatDate(claim.verifiedAt)}. ` : ""}
                        {claim.reviewBy
                          ? stale
                            ? `Review was due ${formatDate(claim.reviewBy)} — it is withheld until someone looks again.`
                            : `Next review ${formatDate(claim.reviewBy)}.`
                          : "No review date set."}
                      </p>

                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Edit</summary>
                        <form action={saveClaimAction} className="mt-2 flex flex-col gap-2">
                          <input type="hidden" name="claimId" value={claim.id} />
                          <Field label="Claim" htmlFor={`claim-${claim.id}`}>
                            <input id={`claim-${claim.id}`} name="claim" defaultValue={claim.claim} className={inputClass} />
                          </Field>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <Field label="Backed by" htmlFor={`type-${claim.id}`}>
                              <select
                                id={`type-${claim.id}`}
                                name="substantiationType"
                                defaultValue={claim.substantiationType}
                                className={selectClass}
                              >
                                {Object.entries(SUBSTANTIATION_LABELS).map(([value, label]) => (
                                  <option key={value} value={value}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                            </Field>
                            <Field label="Review by" htmlFor={`review-${claim.id}`}>
                              <input
                                id={`review-${claim.id}`}
                                name="reviewBy"
                                type="date"
                                defaultValue={claim.reviewBy?.toISOString().slice(0, 10) ?? ""}
                                className={inputClass}
                              />
                            </Field>
                          </div>
                          <Field label="What the evidence is" htmlFor={`evidence-${claim.id}`}>
                            <textarea
                              id={`evidence-${claim.id}`}
                              name="evidence"
                              rows={2}
                              defaultValue={claim.evidence ?? ""}
                              className={`${inputClass} resize-y`}
                            />
                          </Field>
                          <Field label="Where it lives" htmlFor={`url-${claim.id}`}>
                            <input id={`url-${claim.id}`} name="evidenceUrl" defaultValue={claim.evidenceUrl ?? ""} className={inputClass} />
                          </Field>
                          <label className="flex items-center gap-2 text-[12px]">
                            <input
                              type="checkbox"
                              name="allowedInOutreach"
                              defaultChecked={claim.allowedInOutreach}
                              className="accent-[var(--accent)]"
                            />
                            May be used in outreach, once substantiated
                          </label>
                          <div className="flex gap-2">
                            <button type="submit" className={buttonClass()}>Save</button>
                          </div>
                        </form>
                        <form action={deleteClaimAction} className="mt-1">
                          <input type="hidden" name="claimId" value={claim.id} />
                          <button type="submit" className={buttonClass("ghost", "text-[11.5px]")}>
                            Delete this claim
                          </button>
                        </form>
                      </details>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Add a claim" />
            <form action={saveClaimAction} className="flex flex-col gap-2.5">
              <Field label="The claim, as it would appear" htmlFor="newClaim">
                <textarea
                  id="newClaim"
                  name="claim"
                  rows={2}
                  required
                  className={`${inputClass} resize-y`}
                  placeholder="We have rebuilt 40 websites for West Midlands businesses"
                />
              </Field>
              <Field label="Backed by" htmlFor="newType">
                <select id="newType" name="substantiationType" className={selectClass} defaultValue="none">
                  {Object.entries(SUBSTANTIATION_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="What the evidence is"
                htmlFor="newEvidence"
                hint="Enough detail that someone else could find it. Leave blank and the claim is recorded but withheld from outreach."
              >
                <textarea
                  id="newEvidence"
                  name="evidence"
                  rows={3}
                  className={`${inputClass} resize-y`}
                  placeholder="Project log, 2024–2026: 41 completed website builds, 38 with a registered address in the West Midlands."
                />
              </Field>
              <Field label="Where it lives" htmlFor="newEvidenceUrl">
                <input id="newEvidenceUrl" name="evidenceUrl" className={inputClass} placeholder="Link to the file or record" />
              </Field>
              <Field label="Review by" htmlFor="newReviewBy" hint="Evidence goes stale. A date forces someone to look again.">
                <input id="newReviewBy" name="reviewBy" type="date" className={inputClass} />
              </Field>
              <Field label="How it may be used" htmlFor="newUsage">
                <input id="newUsage" name="usageNotes" className={inputClass} placeholder="Optional" />
              </Field>
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="allowedInOutreach" defaultChecked className="mt-0.5 accent-[var(--accent)]" />
                <span>
                  May be used in outreach
                  <span className="block text-[11px] text-faint">
                    Only takes effect once the evidence is recorded. Without it the claim stays withheld whatever this
                    says.
                  </span>
                </span>
              </label>
              <button type="submit" className={buttonClass("primary")}>Add claim</button>
            </form>
          </Card>

          {brand.profile?.approvedClaims?.length ? (
            <Card>
              <CardHeader
                title="Not yet in the library"
                description="Free text from the old brand profile. These are withheld from outreach until they are added here with evidence."
              />
              <ul className="flex flex-col gap-2">
                {brand.profile.approvedClaims.map((claim) => (
                  <li key={claim} className="rounded-card border border-dashed border-line-strong bg-sunken p-2.5">
                    <p className="text-[12px] leading-snug">&ldquo;{claim}&rdquo;</p>
                    <form action={saveClaimAction} className="mt-1.5">
                      <input type="hidden" name="claim" value={claim} />
                      <input type="hidden" name="substantiationType" value="none" />
                      <button type="submit" className={buttonClass("ghost", "text-[11.5px]")}>
                        Move into the library
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
