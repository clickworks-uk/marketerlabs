import Link from "next/link";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { activities, companies, deals, leadScores, tasks } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  contactCountForCompany,
  dealCountForCompany,
  lastActivityForCompany,
  openDealValueForCompany,
  openThreadCountForCompany,
} from "@/lib/db/subqueries";
import { exportAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  LinkButton,
  Meter,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
  buttonClass,
} from "@/components/ui";
import { formatDateTime, formatMoney, formatNumber, humanise } from "@/lib/format";
import { CrmImport } from "./crm-client";

export default async function CrmPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [accountRows, recentActivity, openTasks, dealTotals] = await Promise.all([
    db
      .select({
        id: companies.id,
        name: companies.name,
        industry: companies.industry,
        city: companies.city,
        isCustomer: companies.isCustomer,
        score: leadScores.score,
        qualification: leadScores.qualification,
        contactCount: contactCountForCompany(),
        dealCount: dealCountForCompany(),
        dealValue: openDealValueForCompany(),
        openThreads: openThreadCountForCompany(),
        lastActivity: lastActivityForCompany(),
      })
      .from(companies)
      .leftJoin(leadScores, eq(leadScores.companyId, companies.id))
      .where(eq(companies.organisationId, org))
      .orderBy(desc(dealCountForCompany()), desc(sql`coalesce(${leadScores.score}, -1)`))
      .limit(100),
    db
      .select()
      .from(activities)
      .where(eq(activities.organisationId, org))
      .orderBy(desc(activities.occurredAt))
      .limit(20),
    db
      .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, priority: tasks.priority, createdByAgent: tasks.createdByAgent })
      .from(tasks)
      .where(and(eq(tasks.organisationId, org), inArray(tasks.status, ["open", "in_progress"])))
      .orderBy(sql`${tasks.dueAt} asc nulls last`)
      .limit(8),
    db
      .select({
        open: sql<number>`count(*) filter (where stage not in ('won','lost'))::int`,
        openValue: sql<number>`coalesce(sum(value) filter (where stage not in ('won','lost')),0)::int`,
        won: sql<number>`count(*) filter (where stage = 'won')::int`,
        wonValue: sql<number>`coalesce(sum(won_revenue) filter (where stage = 'won'),0)::int`,
      })
      .from(deals)
      .where(eq(deals.organisationId, org)),
  ]);

  const totals = dealTotals[0];

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="CRM"
        description="Accounts, their people, their opportunities and everything that has happened. Built for export: nothing here is locked in."
        actions={
          <>
            <form action={exportAction}>
              <input type="hidden" name="kind" value="companies" />
              <button type="submit" className={buttonClass()}>Export companies</button>
            </form>
            <form action={exportAction}>
              <input type="hidden" name="kind" value="contacts" />
              <button type="submit" className={buttonClass()}>Export contacts</button>
            </form>
            <LinkButton href="/pipeline" variant="primary">Pipeline</LinkButton>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Accounts" value={formatNumber(accountRows.length)} />
        <Stat label="Open opportunities" value={formatNumber(Number(totals?.open ?? 0))} />
        <Stat label="Open value" value={formatMoney(Number(totals?.openValue ?? 0), "GBP", { compact: true })} />
        <Stat label="Attributed revenue" value={formatMoney(Number(totals?.wonValue ?? 0), "GBP", { compact: true })} tone={Number(totals?.won ?? 0) ? "positive" : "neutral"} sub={`${formatNumber(Number(totals?.won ?? 0))} won`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Accounts" description="Ordered by opportunity count, then by fit." />
            {!accountRows.length ? (
              <Empty
                title="No accounts"
                detail="Import prospects with Lead Finder, and they appear here as accounts."
                action={<LinkButton href="/lead-finder" variant="primary">Find prospects</LinkButton>}
              />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>Account</Th>
                    <Th align="right">Fit</Th>
                    <Th align="right">People</Th>
                    <Th align="right">Deals</Th>
                    <Th align="right">Open value</Th>
                    <Th>Last activity</Th>
                  </tr>
                </thead>
                <tbody>
                  {accountRows.map((row) => (
                    <tr key={row.id}>
                      <Td>
                        <Link href={`/companies/${row.id}`} className="font-medium hover:text-accent hover:underline">
                          {row.name}
                        </Link>
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {row.industry ? <Badge tone="neutral">{row.industry}</Badge> : null}
                          {row.isCustomer ? <Badge tone="accent">Customer</Badge> : null}
                          {row.openThreads > 0 ? <Badge tone="positive">{row.openThreads} open conversation{row.openThreads === 1 ? "" : "s"}</Badge> : null}
                        </div>
                      </Td>
                      <Td align="right" className="min-w-[110px]">
                        {row.score === null ? (
                          <span className="text-[11.5px] text-faint">not scored</span>
                        ) : (
                          <Meter value={row.score} label={`${row.name} fit`} />
                        )}
                      </Td>
                      <Td align="right" className="tnum">{formatNumber(row.contactCount)}</Td>
                      <Td align="right" className="tnum">{formatNumber(row.dealCount)}</Td>
                      <Td align="right" className="tnum">
                        {row.dealValue ? formatMoney(row.dealValue, "GBP", { compact: true }) : <span className="text-faint">—</span>}
                      </Td>
                      <Td className="whitespace-nowrap text-[12px] text-muted">
                        {row.lastActivity ? formatDateTime(row.lastActivity) : "—"}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Open tasks" action={<LinkButton href="/tasks" variant="ghost">All</LinkButton>} />
            {!openTasks.length ? (
              <p className="text-[12.5px] text-muted">Nothing outstanding.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {openTasks.map((task) => (
                  <li key={task.id} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <span className="text-[12.5px] leading-snug">{task.title}</span>
                    <span className="flex shrink-0 gap-1">
                      {task.createdByAgent ? <Badge tone="info">agent</Badge> : null}
                      {task.priority === "high" ? <Badge tone="caution">high</Badge> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Activity" description="Every recorded event, newest first." />
            <ul className="flex max-h-[480px] flex-col divide-y divide-line/60 overflow-y-auto">
              {recentActivity.map((a) => (
                <li key={a.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[12.5px] leading-snug">{a.summary}</p>
                    <Badge tone={a.actorType === "ai_agent" ? "info" : "neutral"}>
                      {a.actorType === "ai_agent" ? "agent" : humanise(a.actorType)}
                    </Badge>
                  </div>
                  <p className="text-[10.5px] text-faint">{formatDateTime(a.occurredAt)}</p>
                </li>
              ))}
            </ul>
          </Card>

          <CrmImport />

          <Card>
            <CardHeader title="External CRM" />
            <p className="text-[12.5px] leading-relaxed text-muted">
              This CRM is deliberately light. Companies, contacts, deals and activities all export as CSV, and the
              provider abstraction that powers data enrichment is the same shape an outbound sync would use — so
              pushing this into HubSpot, Salesforce, Pipedrive or Close is an adapter, not a migration.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
