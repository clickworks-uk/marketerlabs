import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { services } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { deleteServiceAction, saveServiceAction } from "@/app/actions";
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
  selectClass,
} from "@/components/ui";
import { formatMoney, formatNumber, humanise } from "@/lib/format";

export default async function ServicesPage() {
  const session = await requireSession();
  const db = await getDb();
  const serviceRows = await db
    .select()
    .from(services)
    .where(eq(services.organisationId, session.organisationId));

  const quotable = serviceRows.filter((s) => s.priceIsQuotable);

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Services"
        description="What you sell. The sales agent may only recommend what is listed here, and may only state a price for a service marked quotable."
        actions={<LinkButton href="/brand">Brand profile</LinkButton>}
      />

      <Notice tone="info" title="Why the quotable switch matters">
        A price is a commitment. With the switch off, the agent routes any question about cost to a person instead of
        answering it, and the outreach writer is never told the figure at all — so it cannot leak into an email.
        {quotable.length
          ? ` ${quotable.length} of your ${serviceRows.length} service${serviceRows.length === 1 ? " is" : "s are"} quotable.`
          : " None of your services are currently quotable, so no price will ever be stated."}
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title={`Services (${formatNumber(serviceRows.length)})`} />
            {!serviceRows.length ? (
              <Empty
                title="No services"
                detail="Add at least one. Until then the sales agent has nothing to recommend and lead scoring cannot assess service fit."
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {serviceRows.map((service) => (
                  <li key={service.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[13px] font-semibold">{service.name}</span>
                      <span className="flex gap-1">
                        <Badge tone={service.isActive ? "positive" : "neutral"}>
                          {service.isActive ? "active" : "paused"}
                        </Badge>
                        {service.priceFrom ? (
                          <Badge tone={service.priceIsQuotable ? "caution" : "neutral"}>
                            {service.priceIsQuotable
                              ? `may quote ${formatMoney(service.priceFrom, service.priceCurrency)}`
                              : `${formatMoney(service.priceFrom, service.priceCurrency)} — never quoted`}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">price on application</Badge>
                        )}
                        <Badge tone="neutral">{humanise(service.priceModel)}</Badge>
                      </span>
                    </div>
                    {service.description ? (
                      <p className="mt-1 text-[12.5px] leading-snug text-muted">{service.description}</p>
                    ) : null}
                    {service.solvesFor.length > 0 && (
                      <p className="mt-1 text-[11.5px] text-faint">
                        Matched to research findings in: {service.solvesFor.join(", ")}
                      </p>
                    )}
                    {service.idealIndustries.length > 0 && (
                      <p className="text-[11.5px] text-faint">Ideal industries: {service.idealIndustries.join(", ")}</p>
                    )}

                    <details className="mt-2">
                      <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Edit</summary>
                      <form action={saveServiceAction} className="mt-2 flex flex-col gap-2">
                        <input type="hidden" name="serviceId" value={service.id} />
                        <Field label="Name" htmlFor={`sname-${service.id}`}>
                          <input id={`sname-${service.id}`} name="name" defaultValue={service.name} className={inputClass} />
                        </Field>
                        <Field label="Description" htmlFor={`sdesc-${service.id}`}>
                          <textarea id={`sdesc-${service.id}`} name="description" rows={2} defaultValue={service.description ?? ""} className={`${inputClass} resize-y`} />
                        </Field>
                        <Field label="Problems it solves" htmlFor={`ssolves-${service.id}`} hint="Comma separated. Matched against research categories: website, seo, performance, accessibility, content, social, technology.">
                          <input id={`ssolves-${service.id}`} name="solvesFor" defaultValue={service.solvesFor.join(", ")} className={inputClass} />
                        </Field>
                        <Field label="Ideal industries" htmlFor={`sind-${service.id}`}>
                          <input id={`sind-${service.id}`} name="idealIndustries" defaultValue={service.idealIndustries.join(", ")} className={inputClass} />
                        </Field>
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Price from" htmlFor={`sprice-${service.id}`}>
                            <input id={`sprice-${service.id}`} name="priceFrom" type="number" min={0} defaultValue={service.priceFrom ?? ""} className={inputClass} />
                          </Field>
                          <Field label="Model" htmlFor={`smodel-${service.id}`}>
                            <select id={`smodel-${service.id}`} name="priceModel" defaultValue={service.priceModel} className={selectClass}>
                              <option value="on_application">On application</option>
                              <option value="one_off">One off</option>
                              <option value="monthly">Monthly</option>
                              <option value="retainer">Retainer</option>
                              <option value="day_rate">Day rate</option>
                            </select>
                          </Field>
                        </div>
                        <label className="flex items-center gap-2 text-[12px]">
                          <input type="checkbox" name="priceIsQuotable" defaultChecked={service.priceIsQuotable} className="accent-[var(--accent)]" />
                          The AI may state this price without asking
                        </label>
                        <button type="submit" className={buttonClass()}>Save</button>
                      </form>
                      <form action={deleteServiceAction} className="mt-1">
                        <input type="hidden" name="serviceId" value={service.id} />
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
            <CardHeader title="Add a service" />
            <form action={saveServiceAction} className="flex flex-col gap-2.5">
              <Field label="Name" htmlFor="newServiceName">
                <input id="newServiceName" name="name" required className={inputClass} placeholder="Website design and build" />
              </Field>
              <Field label="Description" htmlFor="newServiceDescription">
                <textarea id="newServiceDescription" name="description" rows={2} className={`${inputClass} resize-y`} />
              </Field>
              <Field label="Problems it solves" htmlFor="newSolvesFor" hint="Comma separated. Matched against research categories.">
                <input id="newSolvesFor" name="solvesFor" className={inputClass} placeholder="website, performance, seo" />
              </Field>
              <Field label="Ideal industries" htmlFor="newIdealIndustries">
                <input id="newIdealIndustries" name="idealIndustries" className={inputClass} placeholder="Automotive, Trades" />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Price from (£)" htmlFor="newPriceFrom">
                  <input id="newPriceFrom" name="priceFrom" type="number" min={0} className={inputClass} />
                </Field>
                <Field label="Model" htmlFor="newPriceModel">
                  <select id="newPriceModel" name="priceModel" className={selectClass}>
                    <option value="on_application">On application</option>
                    <option value="one_off">One off</option>
                    <option value="monthly">Monthly</option>
                    <option value="retainer">Retainer</option>
                    <option value="day_rate">Day rate</option>
                  </select>
                </Field>
              </div>
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="priceIsQuotable" className="mt-0.5 accent-[var(--accent)]" />
                <span>
                  The AI may state this price without asking
                  <span className="block text-[11px] text-faint">
                    Leave off and any pricing question is routed to a person.
                  </span>
                </span>
              </label>
              <button type="submit" className={buttonClass("primary")}>Add service</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
