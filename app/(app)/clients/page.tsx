import Link from "next/link";
import { and, eq, notInArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { clients, companies } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { STATUS_LABELS, clientList, pounds, rateLookup } from "@/lib/services/clients";
import { NewClient } from "./clients-client";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const HEALTH: Record<string, { label: string; tone: "positive" | "caution" | "critical" | "neutral" }> = {
  good: { label: "Good", tone: "positive" },
  watch: { label: "Watch", tone: "caution" },
  at_risk: { label: "At risk", tone: "critical" },
  not_assessed: { label: "Not assessed", tone: "neutral" },
};

export default async function ClientsPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [rows, available, rates] = await Promise.all([
    clientList(org),
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(
        and(
          eq(companies.organisationId, org),
          notInArray(
            companies.id,
            db.select({ id: clients.companyId }).from(clients).where(eq(clients.organisationId, org)),
          ),
        ),
      )
      .orderBy(companies.name)
      .limit(200),
    rateLookup(org),
  ]);

  const active = rows.filter((r) => r.status === "active" || r.status === "onboarding");
  const monthly = active.reduce((t, r) => t + r.monthlyValue, 0);
  const overdue = rows.reduce((t, r) => t + r.overdueDeliverables, 0);
  const unassessed = rows.filter((r) => r.health === "not_assessed").length;

  return (
    <>
      <PageHeader
        eyebrow="Client delivery"
        title="Clients"
        description="Who you work for, what was agreed, and what is owed to them. A client is a company you already hold with a delivery record attached, not a second copy of one."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Active clients" value={formatNumber(active.length)} />
        <Stat
          label="Monthly recurring"
          value={formatMoney(pounds(monthly), "GBP")}
          sub="From active retainers, normalised to a month"
        />
        <Stat
          label="Overdue deliverables"
          value={formatNumber(overdue)}
          tone={overdue > 0 ? "caution" : "neutral"}
        />
        <Stat
          label="Health not assessed"
          value={formatNumber(unassessed)}
          sub={unassessed > 0 ? "Health is recorded by a person, never computed" : undefined}
        />
      </div>

      {!rates.hasAny ? (
        <Notice tone="info" title="No cost rate on file, so margin will be withheld">
          Hours and retainer value are both known, but what an hour costs you is not something the platform can
          work out. Until a rate is recorded, profitability shows hours against value and declines to state a
          margin.{" "}
          <Link href="/clients/profitability" className="font-medium text-accent underline">
            Set a cost rate
          </Link>
          .
        </Notice>
      ) : null}

      <Card className="mt-4">
        <CardHeader title="Add a client" />
        <NewClient companies={available} />
      </Card>

      <Card className="mt-4">
        <CardHeader title={`All clients · ${formatNumber(rows.length)}`} />
        {rows.length ? (
          <TableWrap>
            <thead>
              <tr>
                <Th>Client</Th>
                <Th>Status</Th>
                <Th>Health</Th>
                <Th align="right">Monthly</Th>
                <Th align="right">Open</Th>
                <Th align="right">Overdue</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const health = HEALTH[row.health] ?? HEALTH.not_assessed;
                return (
                  <tr key={row.id} className="border-t border-line align-top">
                    <Td>
                      <Link
                        href={`/clients/${row.id}`}
                        className="text-[13px] font-medium hover:text-accent hover:underline"
                      >
                        {row.name}
                      </Link>
                      <p className="text-[11.5px] text-muted">
                        {row.industry ?? "Industry not recorded"}
                        {row.accountManager ? ` · ${row.accountManager}` : ""}
                      </p>
                    </Td>
                    <Td>
                      <Badge tone={row.status === "active" ? "accent" : "neutral"}>
                        {STATUS_LABELS[row.status] ?? row.status}
                      </Badge>
                      {row.startedAt ? (
                        <p className="mt-0.5 text-[11px] text-faint">since {formatDate(row.startedAt)}</p>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge
                        tone={health.tone}
                        title={row.healthNote ?? "Recorded by a person, not computed from activity."}
                      >
                        {health.label}
                      </Badge>
                      {row.healthAssessedAt ? (
                        <p className="mt-0.5 text-[11px] text-faint">{formatDate(row.healthAssessedAt)}</p>
                      ) : null}
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px] font-semibold">
                        {row.monthlyValue ? formatMoney(pounds(row.monthlyValue), "GBP") : "—"}
                      </span>
                      <p className="tnum text-[11px] text-faint">
                        {row.retainerCount} {row.retainerCount === 1 ? "retainer" : "retainers"}
                      </p>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatNumber(row.openDeliverables)}</span>
                    </Td>
                    <Td align="right">
                      <span className={`tnum text-[13px] ${row.overdueDeliverables ? "font-semibold text-caution" : ""}`}>
                        {formatNumber(row.overdueDeliverables)}
                      </span>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        ) : (
          <Empty
            title="No clients yet"
            detail="Add one above from a company you already hold. Winning a deal does not create a client automatically, because not every won deal becomes an ongoing relationship."
          />
        )}
      </Card>
    </>
  );
}
