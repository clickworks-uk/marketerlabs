import { requireSession } from "@/lib/services/session";
import { brandIntelligence } from "@/lib/services/brand";
import { deletePillarAction, savePillarAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  LinkButton,
  Notice,
  PageHeader,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatNumber, truncate } from "@/lib/format";

export default async function MessagingPage() {
  const session = await requireSession();
  const brand = await brandIntelligence(session.organisationId);
  const claimsByPillar = (pillarId: string) => brand.claims.filter((c) => c.pillarId === pillarId);

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Messaging"
        description="The few things you always want to land, so every message is not written from scratch. A pillar paired with an evidenced claim is what makes outreach specific rather than generic."
      />

      {!brand.usableClaims.length && (
        <div className="mb-4">
          <Notice
            tone="caution"
            title="No substantiated claims to attach"
            action={<LinkButton href="/brand/claims">Open the claims library</LinkButton>}
          >
            A pillar says what you want to land; a claim is the evidence that makes it land. Without any, your
            messaging is assertion alone.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title={`Pillars (${formatNumber(brand.pillars.length)})`} description="Ordered as you would use them." />
            {!brand.pillars.length ? (
              <Empty
                title="No pillars yet"
                detail="Three to five is usually right. Each should be something a prospect would care about, not something you care about."
              />
            ) : (
              <ol className="flex flex-col gap-2">
                {brand.pillars.map((pillar) => {
                  const attached = claimsByPillar(pillar.id);
                  const evidenced = attached.filter((c) => c.status === "substantiated" && c.allowedInOutreach);
                  return (
                    <li key={pillar.id} className="rounded-card border border-line bg-sunken p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[13px] font-semibold">
                          {pillar.position}. {pillar.name}
                        </span>
                        <span className="flex gap-1">
                          {pillar.audience ? <Badge tone="neutral">{pillar.audience}</Badge> : null}
                          <Badge tone={evidenced.length ? "positive" : "caution"}>
                            {evidenced.length
                              ? `${evidenced.length} evidenced claim${evidenced.length === 1 ? "" : "s"}`
                              : "no evidence attached"}
                          </Badge>
                          {!pillar.isActive ? <Badge tone="neutral">paused</Badge> : null}
                        </span>
                      </div>
                      {pillar.description ? (
                        <p className="mt-1 text-[12.5px] leading-snug text-muted">{pillar.description}</p>
                      ) : null}
                      {pillar.leadLine ? (
                        <p className="mt-1.5 rounded-card border border-accent/30 bg-accent-soft px-2.5 py-1.5 text-[12.5px]">
                          <strong>As a lead line:</strong> &ldquo;{pillar.leadLine}&rdquo;
                        </p>
                      ) : null}
                      {attached.length > 0 && (
                        <ul className="mt-2 flex flex-col gap-0.5">
                          {attached.map((claim) => (
                            <li key={claim.id} className="text-[11.5px] leading-snug text-muted">
                              <Badge tone={claim.status === "substantiated" ? "positive" : "caution"}>
                                {claim.status === "substantiated" ? "evidenced" : "no evidence"}
                              </Badge>{" "}
                              {truncate(claim.claim, 110)}
                            </li>
                          ))}
                        </ul>
                      )}

                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Edit</summary>
                        <form action={savePillarAction} className="mt-2 flex flex-col gap-2">
                          <input type="hidden" name="pillarId" value={pillar.id} />
                          <Field label="Name" htmlFor={`name-${pillar.id}`}>
                            <input id={`name-${pillar.id}`} name="name" defaultValue={pillar.name} className={inputClass} />
                          </Field>
                          <Field label="What it means" htmlFor={`desc-${pillar.id}`}>
                            <textarea id={`desc-${pillar.id}`} name="description" rows={2} defaultValue={pillar.description ?? ""} className={`${inputClass} resize-y`} />
                          </Field>
                          <Field label="As a lead line" htmlFor={`lead-${pillar.id}`}>
                            <input id={`lead-${pillar.id}`} name="leadLine" defaultValue={pillar.leadLine ?? ""} className={inputClass} />
                          </Field>
                          <div className="grid grid-cols-2 gap-2">
                            <Field label="Audience" htmlFor={`aud-${pillar.id}`}>
                              <input id={`aud-${pillar.id}`} name="audience" defaultValue={pillar.audience ?? ""} className={inputClass} />
                            </Field>
                            <Field label="Order" htmlFor={`pos-${pillar.id}`}>
                              <input id={`pos-${pillar.id}`} name="position" type="number" min={0} defaultValue={pillar.position} className={inputClass} />
                            </Field>
                          </div>
                          <button type="submit" className={buttonClass()}>Save</button>
                        </form>
                        <form action={deletePillarAction} className="mt-1">
                          <input type="hidden" name="pillarId" value={pillar.id} />
                          <button type="submit" className={buttonClass("ghost", "text-[11.5px]")}>Delete</button>
                        </form>
                      </details>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>

        <div>
          <Card>
            <CardHeader title="Add a pillar" />
            <form action={savePillarAction} className="flex flex-col gap-2.5">
              <Field label="Name" htmlFor="pillarName">
                <input id="pillarName" name="name" required className={inputClass} placeholder="Local and reachable" />
              </Field>
              <Field label="What it means" htmlFor="pillarDescription">
                <textarea
                  id="pillarDescription"
                  name="description"
                  rows={3}
                  className={`${inputClass} resize-y`}
                  placeholder="We are twenty minutes away and you can speak to the person who built your site."
                />
              </Field>
              <Field
                label="As a lead line"
                htmlFor="pillarLeadLine"
                hint="How it is phrased when it opens a message."
              >
                <input id="pillarLeadLine" name="leadLine" className={inputClass} />
              </Field>
              <Field label="Audience" htmlFor="pillarAudience" hint="If it differs by segment.">
                <input id="pillarAudience" name="audience" className={inputClass} placeholder="Owner-managed businesses" />
              </Field>
              <Field label="Order" htmlFor="pillarPosition">
                <input id="pillarPosition" name="position" type="number" min={0} defaultValue={brand.pillars.length + 1} className={inputClass} />
              </Field>
              <button type="submit" className={buttonClass("primary")}>Add pillar</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
