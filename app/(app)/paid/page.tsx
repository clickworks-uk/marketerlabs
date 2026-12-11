import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { adAccounts, clients, companies } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  OBJECTIVE_LABELS,
  PLATFORM_LABELS,
  campaignList,
  pace,
  pounds,
} from "@/lib/services/paid";
import { AddAccount, PlanCampaign } from "./paid-client";
import { Badge, Card, CardHeader, Empty, Meter, Notice, PageHeader, Stat } from "@/components/ui";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<string, "neutral" | "accent" | "positive" | "caution"> = {
  draft: "neutral",
  live: "accent",
  paused: "caution",
  ended: "neutral",
};

export default async function PaidPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [campaigns, accounts, clientRows] = await Promise.all([
    campaignList(org),
    db.select().from(adAccounts).where(eq(adAccounts.organisationId, org)).orderBy(adAccounts.name),
    db
      .select({ id: clients.id, name: companies.name })
      .from(clients)
      .innerJoin(companies, eq(clients.companyId, companies.id))
      .where(eq(clients.organisationId, org))
      .orderBy(companies.name),
  ]);

  const live = campaigns.filter((c) => c.state === "live");
  const totalBudget = live.reduce((t, c) => t + c.budget, 0);
  const totalSpent = campaigns.reduce((t, c) => t + Number(c.spent ?? 0), 0);
  const nothingSynced = accounts.length > 0 && accounts.every((a) => !a.isSynced);

  /* Pacing is computed per campaign so the overspend warning is real, not a guess. */
  const pacings = campaigns.map((c) =>
    pace({
      campaign: {
        id: c.id,
        name: c.name,
        state: c.state,
        budget: c.budget,
        startsOn: c.startsOn,
        endsOn: c.endsOn,
      },
      /* Only day counts are needed here; the detail page reads the rows. */
      days: Number(c.daysOfData ?? 0)
        ? Array.from({ length: Number(c.daysOfData) }, () => ({
            day: new Date(),
            spend: Math.round(Number(c.spent ?? 0) / Number(c.daysOfData)),
            source: "entered_by_hand",
          }))
        : [],
    }),
  );
  const overspending = pacings.filter((p) => p.projectedOverspend && p.projectedOverspend > 0);

  return (
    <>
      <PageHeader
        eyebrow="Paid advertising"
        title="Campaigns"
        description="Plan, pace and test. Money leaves faster here than anywhere else in the product, usually on numbers too small to mean what people want them to mean, so this department is deliberately slow to declare anything."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Live campaigns" value={formatNumber(live.length)} />
        <Stat label="Live budget" value={formatMoney(pounds(totalBudget), "GBP")} />
        <Stat label="Recorded spend" value={formatMoney(pounds(totalSpent), "GBP")} />
        <Stat
          label="Projected over budget"
          value={formatNumber(overspending.length)}
          tone={overspending.length ? "caution" : "neutral"}
          sub={overspending.length ? "Projected from days with figures" : undefined}
        />
      </div>

      {nothingSynced ? (
        <Notice tone="info" title="No ad platform is connected, so every figure here was typed in">
          The planning, pacing and significance testing all work on entered figures and are labelled as entered
          wherever they appear. Connecting Google Ads or Meta would make them arrive on their own; nothing about
          the arithmetic changes.
        </Notice>
      ) : null}

      <Card className="mt-4">
        <CardHeader title="Ad accounts" description="Where campaigns run." />
        <AddAccount clients={clientRows} />
        {accounts.length ? (
          <ul className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
            {accounts.map((a) => (
              <li key={a.id}>
                <Badge tone="neutral" title={a.isSynced ? "Figures arrive automatically." : "Figures are typed in."}>
                  {PLATFORM_LABELS[a.platform] ?? a.platform} · {a.name}
                  {a.isSynced ? "" : " · typed in"}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {accounts.length ? (
        <Card className="mt-4">
          <CardHeader title="Plan a campaign" description="What it is for, and what it may cost, written down before it runs." />
          <PlanCampaign
            accounts={accounts.map((a) => ({ id: a.id, name: `${PLATFORM_LABELS[a.platform]} — ${a.name}` }))}
            clients={clientRows}
          />
        </Card>
      ) : null}

      <div className="mt-4 flex flex-col gap-4">
        {campaigns.length ? (
          campaigns.map((c, i) => {
            const p = pacings[i];
            const spent = Number(c.spent ?? 0);
            return (
              <Card key={c.id}>
                <CardHeader
                  title={
                    <Link href={`/paid/${c.id}`} className="hover:text-accent hover:underline">
                      {c.name}
                    </Link>
                  }
                  description={`${PLATFORM_LABELS[c.platform] ?? c.platform} · ${OBJECTIVE_LABELS[c.objective]}${c.clientName ? ` · ${c.clientName}` : ""}`}
                  action={
                    <Link href={`/paid/${c.id}`} className="text-[12.5px] font-medium text-accent hover:underline">
                      Open →
                    </Link>
                  }
                />
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Badge tone={STATE_TONE[c.state] ?? "neutral"}>{c.state}</Badge>
                  <span className="text-[11.5px] text-muted">
                    {formatDate(c.startsOn)}
                    {c.endsOn ? ` – ${formatDate(c.endsOn)}` : " – no end date"}
                  </span>
                  <span className="tnum text-[11.5px] text-muted">
                    {formatMoney(pounds(spent), "GBP")} of {formatMoney(pounds(c.budget), "GBP")}
                  </span>
                  {Number(c.creativeCount ?? 0) >= 2 ? (
                    <Badge tone="info">{formatNumber(Number(c.creativeCount))} variants</Badge>
                  ) : null}
                  {p.projectedOverspend && p.projectedOverspend > 0 ? (
                    <Badge tone="caution">
                      projected {formatMoney(pounds(p.projectedOverspend), "GBP")} over
                    </Badge>
                  ) : null}
                </div>
                {c.budget > 0 ? (
                  <div className="mb-2">
                    <Meter value={Math.min(100, (spent / c.budget) * 100)} showValue={false} label="budget spent" />
                  </div>
                ) : null}
                <p className="text-[11.5px] leading-relaxed text-muted">{p.verdict}</p>
              </Card>
            );
          })
        ) : (
          <Empty
            title="No campaigns"
            detail={
              accounts.length
                ? "Plan one above. The budget, the conversions you want and the most you will pay for one are recorded before it runs, so afterwards there is something to compare against."
                : "Add an ad account first."
            }
          />
        )}
      </div>
    </>
  );
}
