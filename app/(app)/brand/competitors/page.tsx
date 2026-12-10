import { requireSession } from "@/lib/services/session";
import { brandIntelligence } from "@/lib/services/brand";
import { deleteCompetitorAction, saveCompetitorAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
  PageHeader,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";

export default async function CompetitorsPage() {
  const session = await requireSession();
  const brand = await brandIntelligence(session.organisationId);

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Competitors"
        description="Your own read of the market, recorded so messaging can be positioned against it. Every judgement here is yours — the platform does not pretend to know who is better."
      />

      <Notice tone="info" title="This is your view, not a verdict">
        Where positioning was read from a competitor&rsquo;s own website it is marked as observed. Everything else is
        marked as stated by you, because an opinion about a rival dressed up as a finding is the fastest way to end
        up making a claim you cannot support.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader title={`Competitors (${formatNumber(brand.competitors.length)})`} />
            {!brand.competitors.length ? (
              <Empty
                title="None recorded"
                detail="Add the firms you lose to. Knowing where they are stronger is what stops outreach promising things you cannot beat them on."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {brand.competitors.map((competitor) => (
                  <li key={competitor.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[13px] font-semibold">{competitor.name}</span>
                      <span className="flex items-center gap-1.5">
                        <Badge tone={competitor.positioningSource === "observed" ? "info" : "neutral"}>
                          {competitor.positioningSource === "observed" ? "read from their site" : "your view"}
                        </Badge>
                        {competitor.lastReviewedAt ? (
                          <span className="text-[10.5px] text-faint">
                            reviewed {formatDate(competitor.lastReviewedAt)}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {competitor.website ? (
                      <a
                        href={competitor.website}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-[11.5px] text-muted underline underline-offset-2 hover:text-accent"
                      >
                        {competitor.domain ?? competitor.website}
                      </a>
                    ) : null}
                    {competitor.positioning ? (
                      <p className="mt-1 text-[12.5px] leading-snug text-muted">{competitor.positioning}</p>
                    ) : null}

                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div>
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-positive">
                          Where you are stronger
                        </p>
                        {competitor.weAreStrongerOn.length ? (
                          <div className="flex flex-wrap gap-1">
                            {competitor.weAreStrongerOn.map((item) => (
                              <Badge key={item} tone="positive">{item}</Badge>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11.5px] text-faint">Nothing recorded.</p>
                        )}
                      </div>
                      <div>
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-caution">
                          Where they are stronger
                        </p>
                        {competitor.theyAreStrongerOn.length ? (
                          <div className="flex flex-wrap gap-1">
                            {competitor.theyAreStrongerOn.map((item) => (
                              <Badge key={item} tone="caution">{item}</Badge>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11.5px] text-faint">
                            Nothing recorded. A competitor you are better than in every respect is usually a
                            competitor you have not looked at properly.
                          </p>
                        )}
                      </div>
                    </div>

                    {competitor.notes ? (
                      <p className="mt-2 text-[11.5px] leading-snug text-muted">{competitor.notes}</p>
                    ) : null}

                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Edit</summary>
                      <form action={saveCompetitorAction} className="mt-2 flex flex-col gap-2">
                        <input type="hidden" name="competitorId" value={competitor.id} />
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Field label="Name" htmlFor={`cname-${competitor.id}`}>
                            <input id={`cname-${competitor.id}`} name="name" defaultValue={competitor.name} className={inputClass} />
                          </Field>
                          <Field label="Website" htmlFor={`cweb-${competitor.id}`}>
                            <input id={`cweb-${competitor.id}`} name="website" defaultValue={competitor.website ?? ""} className={inputClass} />
                          </Field>
                        </div>
                        <Field label="How they position themselves" htmlFor={`cpos-${competitor.id}`}>
                          <textarea id={`cpos-${competitor.id}`} name="positioning" rows={2} defaultValue={competitor.positioning ?? ""} className={`${inputClass} resize-y`} />
                        </Field>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Field label="You are stronger on" htmlFor={`cus-${competitor.id}`} hint="Comma separated">
                            <input id={`cus-${competitor.id}`} name="weAreStrongerOn" defaultValue={competitor.weAreStrongerOn.join(", ")} className={inputClass} />
                          </Field>
                          <Field label="They are stronger on" htmlFor={`cthem-${competitor.id}`} hint="Comma separated">
                            <input id={`cthem-${competitor.id}`} name="theyAreStrongerOn" defaultValue={competitor.theyAreStrongerOn.join(", ")} className={inputClass} />
                          </Field>
                        </div>
                        <Field label="Notes" htmlFor={`cnotes-${competitor.id}`}>
                          <textarea id={`cnotes-${competitor.id}`} name="notes" rows={2} defaultValue={competitor.notes ?? ""} className={`${inputClass} resize-y`} />
                        </Field>
                        <button type="submit" className={buttonClass()}>Save</button>
                      </form>
                      <form action={deleteCompetitorAction} className="mt-1">
                        <input type="hidden" name="competitorId" value={competitor.id} />
                        <button type="submit" className={buttonClass("ghost", "text-[11.5px]")}>Remove</button>
                      </form>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div>
          <Card>
            <CardHeader title="Add a competitor" />
            <form action={saveCompetitorAction} className="flex flex-col gap-2.5">
              <Field label="Name" htmlFor="compName">
                <input id="compName" name="name" required className={inputClass} />
              </Field>
              <Field label="Website" htmlFor="compWebsite">
                <input id="compWebsite" name="website" className={inputClass} />
              </Field>
              <Field label="How they position themselves" htmlFor="compPositioning">
                <textarea id="compPositioning" name="positioning" rows={3} className={`${inputClass} resize-y`} />
              </Field>
              <Field label="Where that came from" htmlFor="compSource">
                <select id="compSource" name="positioningSource" className={selectClass} defaultValue="stated_by_us">
                  <option value="stated_by_us">Our own view</option>
                  <option value="observed">Read from their website</option>
                </select>
              </Field>
              <Field label="You are stronger on" htmlFor="compUs" hint="Comma separated">
                <input id="compUs" name="weAreStrongerOn" className={inputClass} placeholder="Local, speed, direct access" />
              </Field>
              <Field label="They are stronger on" htmlFor="compThem" hint="Comma separated">
                <input id="compThem" name="theyAreStrongerOn" className={inputClass} placeholder="Scale, brand recognition" />
              </Field>
              <Field label="Notes" htmlFor="compNotes">
                <textarea id="compNotes" name="notes" rows={2} className={`${inputClass} resize-y`} />
              </Field>
              <button type="submit" className={buttonClass("primary")}>Add competitor</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
