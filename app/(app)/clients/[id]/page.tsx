import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentPieces, services } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  DELIVERABLE_LABELS,
  STATUS_LABELS,
  clientDetail,
  hoursOf,
  pounds,
  profitability,
  rateLookup,
} from "@/lib/services/clients";
import { saveDeliverableAction } from "@/app/actions";
import { BuildReport, LogTime, NewRetainer, SetHealth } from "../clients-client";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  Field,
  Notice,
  PageHeader,
  Stat,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { daysAgo, formatDate, formatMoney, formatNumber, humanise, isPast } from "@/lib/format";
import { DELIVERABLE_STATES } from "@/lib/db/schema/clients";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<string, "neutral" | "accent" | "positive" | "caution" | "critical"> = {
  planned: "neutral",
  in_progress: "accent",
  blocked: "critical",
  with_client: "caution",
  delivered: "positive",
  cancelled: "neutral",
};

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const detail = await clientDetail(org, id);
  if (!detail) notFound();

  const from = daysAgo(30);
  const to = new Date();
  const [profit, rates, serviceRows, publishedPieces] = await Promise.all([
    profitability({ organisationId: org, from, to, clientId: id }),
    rateLookup(org),
    db.select({ id: services.id, name: services.name }).from(services).where(eq(services.organisationId, org)),
    db
      .select({ id: contentPieces.id, title: contentPieces.title })
      .from(contentPieces)
      .where(and(eq(contentPieces.organisationId, org), eq(contentPieces.state, "published")))
      .limit(100),
  ]);

  const p = profit[0];
  const open = detail.deliverables.filter((d) => !["delivered", "cancelled"].includes(d.deliverable.state));
  const done = detail.deliverables.filter((d) => d.deliverable.state === "delivered");
  const activeRetainers = detail.retainers.filter((r) => r.isActive);
  const myRate = rates.forUser(session.userId);

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/clients" className="hover:underline">
              Clients
            </Link>{" "}
            / {STATUS_LABELS[detail.client.status] ?? detail.client.status}
          </>
        }
        title={detail.company.name}
        description={
          detail.client.startedAt
            ? `Client since ${formatDate(detail.client.startedAt)}${detail.accountManager ? `, managed by ${detail.accountManager}` : ""}`
            : undefined
        }
        actions={
          <Link href={`/companies/${detail.company.id}`} className="text-[12.5px] font-medium text-accent hover:underline">
            Company record →
          </Link>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Revenue, last 30 days"
          value={p ? formatMoney(pounds(p.revenue), "GBP") : "—"}
          sub={p && p.additionalCharges ? `incl. ${formatMoney(pounds(p.additionalCharges), "GBP")} extras` : undefined}
        />
        <Stat
          label="Hours worked"
          value={p ? formatNumber(hoursOf(p.minutes)) : "0"}
          sub={
            p?.includedHours !== null && p?.includedHours !== undefined
              ? `of ${formatNumber(p.includedHours)} included`
              : "Scoped by deliverable, not by time"
          }
          tone={p?.hoursOverIncluded && p.hoursOverIncluded > 0 ? "caution" : "neutral"}
        />
        <Stat
          label="Margin"
          value={p?.margin !== null && p?.margin !== undefined ? formatMoney(pounds(p.margin), "GBP") : "Withheld"}
          tone={p?.margin === null ? "neutral" : p && p.margin !== null && p.margin < 0 ? "critical" : "positive"}
          hint={p?.costWithheld}
          sub={
            p?.marginPercent !== null && p?.marginPercent !== undefined
              ? `${Math.round(p.marginPercent * 100)}% of revenue`
              : "No cost rate behind every hour"
          }
        />
        <Stat label="Open deliverables" value={formatNumber(open.length)} />
      </div>

      {p?.costWithheld ? (
        <Notice tone="info" title="Margin is withheld for this client">
          {p.costWithheld}{" "}
          <Link href="/clients/profitability" className="font-medium text-accent underline">
            Set a cost rate
          </Link>{" "}
          and it will appear.
        </Notice>
      ) : null}

      {p?.costCaveat ? (
        <div className={p?.costWithheld ? "mt-3" : ""}>
          <Notice tone="caution" title="Part of this cost is an estimate">
            {p.costCaveat}
          </Notice>
        </div>
      ) : null}

      {p?.hoursOverIncluded && p.hoursOverIncluded > 0 ? (
        <div className={p?.costWithheld || p?.costCaveat ? "mt-3" : ""}>
          <Notice tone="caution" title={`${formatNumber(p.hoursOverIncluded)} hours beyond the retainer`}>
            Counted from recorded time against the hours the active retainers include. Not an estimate.
          </Notice>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title={`Deliverables · ${formatNumber(open.length)} open`}
              description={`${formatNumber(done.length)} delivered in total.`}
            />
            {detail.deliverables.length ? (
              <ul className="flex flex-col divide-y divide-line">
                {detail.deliverables.map(({ deliverable: d, owner, contentTitle, campaignName }) => {
                  const late = d.dueOn && isPast(d.dueOn) && !["delivered", "cancelled"].includes(d.state);
                  return (
                    <li key={d.id} className="py-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 max-w-[48ch]">
                          <p className="text-[13px] font-medium">{d.title}</p>
                          {d.description ? (
                            <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{d.description}</p>
                          ) : null}
                          <p className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge tone={STATE_TONE[d.state] ?? "neutral"}>{DELIVERABLE_LABELS[d.state]}</Badge>
                            {!d.inScope ? (
                              <Badge tone="caution" title="Recorded as outside the retainer.">
                                out of scope
                                {d.additionalCharge ? ` · ${formatMoney(pounds(d.additionalCharge), "GBP")}` : ""}
                              </Badge>
                            ) : null}
                            {late ? <Badge tone="critical">overdue</Badge> : null}
                            {contentTitle ? (
                              <span className="text-[11.5px] text-faint">satisfied by “{contentTitle}”</span>
                            ) : null}
                            {campaignName ? (
                              <span className="text-[11.5px] text-faint">campaign: {campaignName}</span>
                            ) : null}
                          </p>
                        </div>
                        <div className="shrink-0 text-right text-[11.5px] text-faint">
                          {d.dueOn ? <p>due {formatDate(d.dueOn)}</p> : <p>no date</p>}
                          {d.deliveredAt ? <p>delivered {formatDate(d.deliveredAt)}</p> : null}
                          {owner ? <p>{owner}</p> : null}
                        </div>
                      </div>
                      <form action={saveDeliverableAction} className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <input type="hidden" name="clientId" value={id} />
                        <input type="hidden" name="deliverableId" value={d.id} />
                        <input type="hidden" name="title" value={d.title} />
                        <input type="hidden" name="inScope" value={d.inScope ? "on" : "off"} />
                        <select name="state" defaultValue={d.state} className={`${selectClass} py-1 text-[12px]`}>
                          {DELIVERABLE_STATES.map((s) => (
                            <option key={s} value={s}>
                              {DELIVERABLE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                          Update
                        </button>
                      </form>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty title="Nothing promised yet" detail="Add a deliverable below so what is owed is on record." />
            )}

            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Add a deliverable</p>
              <form action={saveDeliverableAction} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="clientId" value={id} />
                <Field label="What">
                  <input name="title" className={inputClass} required placeholder="Two blog posts" />
                </Field>
                <Field label="Due">
                  <input name="dueOn" type="date" className={inputClass} />
                </Field>
                <Field label="Against retainer">
                  <select name="retainerId" className={selectClass} defaultValue="">
                    <option value="">Not against a retainer</option>
                    {activeRetainers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Satisfied by">
                  <select name="contentPieceId" className={selectClass} defaultValue="">
                    <option value="">Nothing yet</option>
                    {publishedPieces.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="In scope?">
                  <select name="inScope" className={selectClass} defaultValue="on">
                    <option value="on">Covered by the retainer</option>
                    <option value="off">Extra, agreed separately</option>
                  </select>
                </Field>
                <Field label="Extra charge (£)" hint="Only where it is out of scope.">
                  <input name="additionalCharge" type="number" min={0} step="0.01" className={inputClass} />
                </Field>
                <div className="sm:col-span-2">
                  <button type="submit" className={buttonClass()}>
                    Add deliverable
                  </button>
                </div>
              </form>
            </div>
          </Card>

          <Card>
            <CardHeader title="Time" description="Recent entries. Each froze the cost rate as at the moment it was logged." />
            <LogTime
              clientId={id}
              deliverables={open.map((d) => ({ id: d.deliverable.id, title: d.deliverable.title }))}
              hasRate={myRate !== undefined}
            />
            {detail.recentTime.length ? (
              <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
                {detail.recentTime.map(({ entry, who }) => (
                  <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <span className="text-[12.5px]">
                      <span className="tnum font-semibold">{hoursOf(entry.minutes)}h</span>{" "}
                      {entry.description ?? "No description"}
                      {!entry.isBillable ? <Badge tone="neutral">non-billable</Badge> : null}
                    </span>
                    <span className="text-[11.5px] text-faint">
                      {who ?? "Unknown"} · {formatDate(entry.workedOn)}
                      {entry.costRateAtEntry === null ? " · no rate on file" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Health" description="Recorded by a person." />
            <SetHealth
              clientId={id}
              current={detail.client.health}
              note={detail.client.healthNote}
            />
          </Card>

          <Card>
            <CardHeader title={`Retainers · ${formatNumber(activeRetainers.length)} active`} />
            {detail.retainers.length ? (
              <ul className="mb-4 flex flex-col divide-y divide-line">
                {detail.retainers.map((r) => (
                  <li key={r.id} className="py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium">{r.name}</span>
                      <span className="tnum text-[12.5px] font-semibold">
                        {formatMoney(pounds(r.amount), r.currency)}
                        <span className="text-faint"> / {humanise(r.billingPeriod).toLowerCase()}</span>
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {r.includedHours !== null ? (
                        <>{r.includedHours} hours included</>
                      ) : (
                        <span title="No hours allowance, so this retainer is never reported as over one.">
                          scoped by deliverable
                        </span>
                      )}
                      {" · "}
                      from {formatDate(r.startsOn)}
                      {!r.isActive ? " · ended" : ""}
                    </p>
                    {r.scope.length ? (
                      <Detail label="In scope">
                        <ul className="flex list-disc flex-col gap-0.5 pl-4">
                          {r.scope.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </Detail>
                    ) : null}
                    {r.outOfScope.length ? (
                      <Detail label="Explicitly out of scope">
                        <ul className="flex list-disc flex-col gap-0.5 pl-4">
                          {r.outOfScope.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </Detail>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-3 text-[12.5px] text-faint">None recorded.</p>
            )}
            <div className="border-t border-line pt-3">
              <NewRetainer clientId={id} services={serviceRows} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Reports" />
            <BuildReport clientId={id} clientName={detail.company.name} />
            {detail.reports.length ? (
              <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
                {detail.reports.map((r) => (
                  <li key={r.id} className="flex items-baseline justify-between gap-2 py-2">
                    <Link
                      href={`/clients/reports/${r.id}`}
                      className="text-[12.5px] font-medium hover:text-accent hover:underline"
                    >
                      {r.title}
                    </Link>
                    <span className="flex items-center gap-1.5 text-[11px] text-faint">
                      <Badge tone={r.state === "sent" ? "positive" : r.state === "approved" ? "accent" : "neutral"}>
                        {humanise(r.state)}
                      </Badge>
                      {formatDate(r.periodStart)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          {detail.contacts.length ? (
            <Card>
              <CardHeader title="Contacts" />
              <ul className="flex flex-col gap-1">
                {detail.contacts.map((c) => (
                  <li key={c.id} className="text-[12.5px]">
                    {[c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed"}
                    {c.email ? <span className="text-faint"> · {c.email}</span> : null}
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
