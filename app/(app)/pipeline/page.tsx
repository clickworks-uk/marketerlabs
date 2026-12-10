import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, contacts, deals, services } from "@/lib/db/schema";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";
import { requireSession } from "@/lib/services/session";
import { moveDealStageAction, saveDealAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  PageHeader,
  Stat,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { daysSince, formatMoney, formatNumber, formatRelative, humanise } from "@/lib/format";

const OPEN_STAGES = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost");

export default async function PipelinePage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [dealRows, companyRows, contactRows, serviceRows] = await Promise.all([
    db
      .select({
        id: deals.id,
        name: deals.name,
        stage: deals.stage,
        value: deals.value,
        currency: deals.currency,
        stageChangedAt: deals.stageChangedAt,
        expectedCloseDate: deals.expectedCloseDate,
        sourceKind: deals.sourceKind,
        companyId: deals.companyId,
        companyName: companies.name,
      })
      .from(deals)
      .leftJoin(companies, eq(deals.companyId, companies.id))
      .where(eq(deals.organisationId, org))
      .orderBy(desc(deals.stageChangedAt)),
    db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.organisationId, org)).limit(300),
    db
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.organisationId, org))
      .limit(300),
    db.select({ id: services.id, name: services.name }).from(services).where(eq(services.organisationId, org)),
  ]);

  const byStage = (stage: string) => dealRows.filter((d) => d.stage === stage);
  const openDeals = dealRows.filter((d) => !["won", "lost"].includes(d.stage));
  const openValue = openDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
  const wonDeals = byStage("won");
  const wonValue = wonDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
  const lostDeals = byStage("lost");
  const winRate = wonDeals.length + lostDeals.length > 0 ? wonDeals.length / (wonDeals.length + lostDeals.length) : 0;

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Pipeline"
        description="Every opportunity by stage. A deal that has not moved in a fortnight is flagged, because a stale pipeline overstates the forecast."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Open deals" value={formatNumber(openDeals.length)} />
        <Stat label="Open value" value={formatMoney(openValue, "GBP", { compact: true })} />
        <Stat label="Won" value={formatMoney(wonValue, "GBP", { compact: true })} tone={wonDeals.length ? "positive" : "neutral"} sub={`${formatNumber(wonDeals.length)} closed`} />
        <Stat
          label="Win rate"
          value={wonDeals.length + lostDeals.length ? `${Math.round(winRate * 100)}%` : "—"}
          sub={`${formatNumber(wonDeals.length)} won, ${formatNumber(lostDeals.length)} lost`}
          tone={wonDeals.length + lostDeals.length < 5 ? "neutral" : winRate >= 0.3 ? "positive" : "caution"}
          hint={wonDeals.length + lostDeals.length < 5 ? "Too few closed deals for this to mean much yet." : undefined}
        />
      </div>

      {!dealRows.length ? (
        <Card>
          <Empty
            title="No opportunities yet"
            detail="The sales agent proposes an opportunity when a prospect replies with interest, and you confirm it. You can also add one by hand below."
          />
        </Card>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 pb-2">
          <div className="flex min-w-max gap-3">
            {PIPELINE_STAGES.map((stage) => {
              const stageDeals = byStage(stage);
              const stageValue = stageDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
              return (
                <section key={stage} className="flex w-[232px] shrink-0 flex-col rounded-panel border border-line bg-sunken">
                  <header className="border-b border-line px-3 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="text-[12px] font-semibold">{humanise(stage)}</h2>
                      <span className="tnum text-[11px] text-faint">{formatNumber(stageDeals.length)}</span>
                    </div>
                    {stageValue > 0 ? (
                      <p className="tnum text-[11px] text-muted">{formatMoney(stageValue, "GBP", { compact: true })}</p>
                    ) : null}
                  </header>
                  <ul className="flex min-h-[80px] flex-col gap-2 p-2">
                    {stageDeals.map((deal) => {
                      const daysInStage = daysSince(deal.stageChangedAt);
                      const stale = daysInStage >= 14 && !["won", "lost"].includes(deal.stage);
                      return (
                        <li key={deal.id} className="rounded-card border border-line bg-raised p-2.5">
                          <p className="text-[12px] font-medium leading-snug">{deal.name}</p>
                          {deal.companyId ? (
                            <Link href={`/companies/${deal.companyId}`} className="text-[11px] text-muted hover:text-accent hover:underline">
                              {deal.companyName}
                            </Link>
                          ) : null}
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {deal.value ? (
                              <span className="tnum text-[11.5px] font-semibold">{formatMoney(deal.value, deal.currency)}</span>
                            ) : null}
                            {deal.sourceKind === "ai_agent" ? <Badge tone="info">agent</Badge> : null}
                            {deal.sourceKind === "outbound_campaign" ? <Badge tone="accent">outbound</Badge> : null}
                          </div>
                          <p className={`mt-1 text-[10.5px] ${stale ? "font-semibold text-caution" : "text-faint"}`}>
                            {stale ? `Stalled ${daysInStage} days` : `Moved ${formatRelative(deal.stageChangedAt)}`}
                          </p>
                          {!["won", "lost"].includes(deal.stage) ? (
                            <form action={moveDealStageAction} className="mt-1.5">
                              <input type="hidden" name="dealId" value={deal.id} />
                              <select
                                name="stage"
                                defaultValue={deal.stage}
                                className="w-full rounded-card border border-line bg-sunken px-1.5 py-1 text-[11px]"
                                aria-label={`Move ${deal.name} to another stage`}
                              >
                                {PIPELINE_STAGES.map((s) => (
                                  <option key={s} value={s}>
                                    {humanise(s)}
                                  </option>
                                ))}
                              </select>
                              <button type="submit" className="mt-1 w-full rounded-card border border-line bg-raised px-1.5 py-1 text-[11px] hover:bg-inset">
                                Move
                              </button>
                            </form>
                          ) : null}
                        </li>
                      );
                    })}
                    {!stageDeals.length ? <li className="px-1 py-2 text-[11px] text-faint">Empty</li> : null}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-4">
        <Card>
          <CardHeader title="Add an opportunity" />
          <form action={saveDealAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name" htmlFor="dealName">
              <input id="dealName" name="name" required className={inputClass} placeholder="Website rebuild — Brierley Motors" />
            </Field>
            <Field label="Company" htmlFor="dealCompany">
              <select id="dealCompany" name="companyId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {companyRows.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Primary contact" htmlFor="dealContact">
              <select id="dealContact" name="primaryContactId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {contactRows.map((c) => (
                  <option key={c.id} value={c.id}>
                    {[c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed"}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Service" htmlFor="dealService">
              <select id="dealService" name="serviceId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {serviceRows.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Value (£)" htmlFor="dealValue">
              <input id="dealValue" name="value" type="number" min={0} className={inputClass} placeholder="3500" />
            </Field>
            <Field label="Stage" htmlFor="dealStage">
              <select id="dealStage" name="stage" className={selectClass} defaultValue="new_prospect">
                {OPEN_STAGES.map((s) => (
                  <option key={s} value={s}>{humanise(s)}</option>
                ))}
              </select>
            </Field>
            <Field label="Expected close" htmlFor="dealClose">
              <input id="dealClose" name="expectedCloseDate" type="date" className={inputClass} />
            </Field>
            <div className="flex items-end">
              <button type="submit" className={buttonClass("primary")}>
                Add opportunity
              </button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
