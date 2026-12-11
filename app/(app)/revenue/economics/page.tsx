import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { unitEconomics } from "@/lib/services/revenue";
import { Basis, RankedBars } from "@/components/revenue";
import { Card, CardHeader, Empty, Notice, PageHeader, Stat } from "@/components/ui";
import { daysAgo, formatMoney, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const WINDOWS = [
  { days: 0, label: "All time" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
];

export default async function EconomicsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const params = await searchParams;
  const session = await requireSession();

  const days = Number(params.days ?? 0);
  const since = Number.isFinite(days) && days > 0 ? daysAgo(days) : undefined;

  const ue = await unitEconomics({ organisationId: session.organisationId, since });

  const perUnit = [
    { label: "Per contact reached", value: ue.creditsPerContactReached, denominator: ue.contactsReached, what: "contacts reached" },
    { label: "Per meeting booked", value: ue.creditsPerMeeting, denominator: ue.meetingsBooked, what: "meetings booked" },
    { label: "Per deal won", value: ue.creditsPerWonDeal, denominator: ue.dealsWon, what: "deals won" },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Cost per outcome"
        description="What the pipeline cost in credits and what it produced. Reported in credits, not pounds, because the platform knows what a credit buys but not what a credit costs you."
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-card border border-line bg-raised px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Period</span>
        {WINDOWS.map((w) => (
          <Link
            key={w.days}
            href={w.days ? `/revenue/economics?days=${w.days}` : "/revenue/economics"}
            aria-current={days === w.days ? "page" : undefined}
            className={`rounded-card px-2 py-1 text-[12px] ${
              days === w.days ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
            }`}
          >
            {w.label}
          </Link>
        ))}
      </div>

      <Notice tone="info" title="Why there are no pounds on this screen">
        {ue.note}
      </Notice>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Credits spent" value={formatNumber(ue.creditsSpent)} />
        <Stat label="Prospects added" value={formatNumber(ue.prospectsAdded)} />
        <Stat label="Contacts reached" value={formatNumber(ue.contactsReached)} />
        <Stat
          label="Revenue won"
          value={formatMoney(ue.revenueWon, "GBP")}
          tone="positive"
          sub={`${formatNumber(ue.dealsWon)} ${ue.dealsWon === 1 ? "deal" : "deals"}`}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Credits per outcome"
            description="A ratio is only shown where the denominator is not zero. Dividing by nothing produces infinity, and infinity on a dashboard reads as a very large real number."
          />
          <ul className="flex flex-col divide-y divide-line">
            {perUnit.map((u) => (
              <li key={u.label} className="flex items-baseline justify-between gap-3 py-2.5">
                <div>
                  <p className="text-[13px] font-medium">{u.label}</p>
                  <p className="text-[11.5px] text-muted">
                    {formatNumber(u.denominator)} {u.what}
                  </p>
                </div>
                {u.value === null ? (
                  <span
                    className="text-[12.5px] text-faint"
                    title={`There are no ${u.what} in this period, so there is nothing to divide by.`}
                  >
                    not measurable
                  </span>
                ) : (
                  <span className="tnum text-[15px] font-semibold">{formatNumber(Math.round(u.value))}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader title="What the credits bought" description="From the ledger, by operation." />
          <Basis>
            Only charges appear here. Reservations that were released because a retrieval failed are not charges and
            are not counted — a failed lookup costs you nothing.
          </Basis>
          {ue.spendByOperation.length ? (
            <RankedBars
              data={ue.spendByOperation.map((row) => ({
                key: row.operation,
                label: humanise(row.operation),
                value: row.credits,
                hint: `${formatNumber(row.operations)} charged ${row.operations === 1 ? "operation" : "operations"}`,
                caption: (
                  <>
                    {formatNumber(row.operations)} {row.operations === 1 ? "operation" : "operations"}
                  </>
                ),
              }))}
            />
          ) : (
            <Empty
              title="No credits charged in this period"
              detail="Nothing billable has been retrieved. Searches against your own database, and any retrieval that failed, are free."
            />
          )}
        </Card>
      </div>
    </>
  );
}
