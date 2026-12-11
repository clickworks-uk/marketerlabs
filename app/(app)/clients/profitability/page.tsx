import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { costRates, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { hoursOf, pounds, profitability, rateLookup } from "@/lib/services/clients";
import { SaveCostRate } from "../clients-client";
import { RankedBars } from "@/components/revenue";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { daysAgo, formatDate, formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const WINDOWS = [
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

export default async function ProfitabilityPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const params = await searchParams;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const days = Number(params.days ?? 30);
  const window = WINDOWS.some((w) => w.days === days) ? days : 30;
  const from = daysAgo(window);
  const to = new Date();

  const [rows, rates, rateRows, people] = await Promise.all([
    profitability({ organisationId: org, from, to }),
    rateLookup(org),
    db
      .select({ rate: costRates, person: users.name })
      .from(costRates)
      .leftJoin(users, eq(costRates.userId, users.id))
      .where(eq(costRates.organisationId, org))
      .orderBy(costRates.effectiveFrom),
    db.select({ id: users.id, name: users.name }).from(users).limit(50),
  ]);

  const withMargin = rows.filter((r) => r.margin !== null);
  const withheld = rows.filter((r) => r.margin === null && r.minutes > 0);
  const totalRevenue = rows.reduce((t, r) => t + r.revenue, 0);
  const totalHours = hoursOf(rows.reduce((t, r) => t + r.minutes, 0));
  const totalMargin = withMargin.reduce((t, r) => t + (r.margin ?? 0), 0);

  return (
    <>
      <PageHeader
        eyebrow="Client delivery"
        title="Profitability"
        description="What each client is worth against what it takes to serve them. Margin appears only where every logged hour has a cost rate behind it."
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-card border border-line bg-raised px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Period</span>
        {WINDOWS.map((w) => (
          <Link
            key={w.days}
            href={`/clients/profitability?days=${w.days}`}
            aria-current={window === w.days ? "page" : undefined}
            className={`rounded-card px-2 py-1 text-[12px] ${
              window === w.days ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
            }`}
          >
            {w.label}
          </Link>
        ))}
      </div>

      {!rates.hasAny ? (
        <Notice tone="caution" title="No cost rate on file, so no margin can be stated">
          The platform knows hours worked and retainer value. What an hour costs you depends on salaries, overhead
          and how you choose to load them, and it is not something that can be inferred. Record a rate below and
          margin appears for every client whose hours it covers. Until then the figures are hours against value,
          which is true and less than you probably want.
        </Notice>
      ) : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Revenue in period" value={formatMoney(pounds(totalRevenue), "GBP")} />
        <Stat label="Hours worked" value={formatNumber(totalHours)} />
        <Stat
          label="Margin, where known"
          value={withMargin.length ? formatMoney(pounds(totalMargin), "GBP") : "—"}
          tone={withMargin.length ? (totalMargin >= 0 ? "positive" : "critical") : "neutral"}
          sub={
            withMargin.length
              ? `Across ${withMargin.length} of ${rows.length} clients`
              : "No client has a complete cost picture"
          }
        />
        <Stat
          label="Withheld"
          value={formatNumber(withheld.length)}
          tone={withheld.length ? "caution" : "neutral"}
          sub={withheld.length ? "Clients with unrated hours" : undefined}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
        <Card>
          <CardHeader
            title="Revenue by client"
            description="Bar length is revenue for the period. Margin is not ranked, because it is not known for every client."
          />
          {rows.length ? (
            <RankedBars
              data={[...rows]
                .sort((a, b) => b.revenue - a.revenue)
                .map((r) => ({
                  key: r.clientId,
                  label: r.clientName,
                  value: r.revenue,
                  display: formatMoney(pounds(r.revenue), "GBP"),
                  hint: `${formatNumber(hoursOf(r.minutes))} hours worked`,
                  caption: (
                    <>
                      {formatNumber(hoursOf(r.minutes))}h
                      {r.margin !== null ? (
                        <> · margin {formatMoney(pounds(r.margin), "GBP")}</>
                      ) : (
                        <span className="text-caution"> · margin withheld</span>
                      )}
                    </>
                  ),
                }))}
            />
          ) : (
            <Empty title="No clients" detail="Add a client to see this." />
          )}
        </Card>

        <Card>
          <CardHeader title="Per client" />
          {rows.length ? (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Client</Th>
                  <Th align="right">Revenue</Th>
                  <Th align="right">Hours</Th>
                  <Th align="right">Cost</Th>
                  <Th align="right">Margin</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.clientId} className="border-t border-line align-top">
                    <Td>
                      <Link
                        href={`/clients/${r.clientId}`}
                        className="text-[13px] font-medium hover:text-accent hover:underline"
                      >
                        {r.clientName}
                      </Link>
                      {r.hoursOverIncluded !== null && r.hoursOverIncluded > 0 ? (
                        <p className="mt-1">
                          <Badge tone="caution">{formatNumber(r.hoursOverIncluded)}h over</Badge>
                        </p>
                      ) : r.includedHours === null ? (
                        <p className="mt-0.5 text-[11px] text-faint">scoped by deliverable</p>
                      ) : null}
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatMoney(pounds(r.revenue), "GBP")}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatNumber(hoursOf(r.minutes))}</span>
                      {r.includedHours !== null ? (
                        <p className="tnum text-[11px] text-faint">of {formatNumber(r.includedHours)}</p>
                      ) : null}
                    </Td>
                    <Td align="right">
                      {r.cost === null ? (
                        <span className="text-[12px] text-faint" title={r.costWithheld}>
                          withheld
                        </span>
                      ) : (
                        <span className="tnum text-[13px]">{formatMoney(pounds(r.cost), "GBP")}</span>
                      )}
                    </Td>
                    <Td align="right">
                      {r.margin === null ? (
                        <span className="text-[12px] text-faint" title={r.costWithheld}>
                          —
                        </span>
                      ) : (
                        <>
                          <span
                            className={`tnum text-[13px] font-semibold ${r.margin < 0 ? "text-critical" : "text-positive"}`}
                          >
                            {formatMoney(pounds(r.margin), "GBP")}
                          </span>
                          {r.marginPercent !== null ? (
                            <p className="tnum text-[11px] text-faint">{Math.round(r.marginPercent * 100)}%</p>
                          ) : null}
                          {r.costCaveat ? (
                            <p className="mt-0.5">
                              <Badge tone="caution" title={r.costCaveat}>
                                part estimated
                              </Badge>
                            </p>
                          ) : null}
                        </>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          ) : (
            <Empty title="Nothing to show" detail="Add a client and log some time." />
          )}
          {rows.some((r) => r.costCaveat) ? (
            <div className="mt-3 border-t border-line pt-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
                Partly costed at today&rsquo;s rate
              </p>
              <ul className="flex flex-col gap-1">
                {rows
                  .filter((r) => r.costCaveat)
                  .map((r) => (
                    <li key={r.clientId} className="text-[11.5px] leading-snug text-muted">
                      <span className="font-medium">{r.clientName}:</span> {r.costCaveat}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
          {withheld.length ? (
            <div className="mt-3 border-t border-line pt-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Why margin is withheld</p>
              <ul className="flex flex-col gap-1">
                {withheld.map((r) => (
                  <li key={r.clientId} className="text-[11.5px] leading-snug text-muted">
                    <span className="font-medium">{r.clientName}:</span> {r.costWithheld}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Cost rates"
          description="What an hour costs you. Time logged after a rate is set freezes that rate; time logged before any rate existed is costed at the rate in force today, and the figures say where that happened."
        />
        <SaveCostRate people={people} />
        {rateRows.length ? (
          <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
            {rateRows.map(({ rate, person }) => (
              <li key={rate.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="text-[12.5px]">
                  {rate.isDefault || !rate.userId ? (
                    <Badge tone="neutral">Default</Badge>
                  ) : (
                    <span className="font-medium">{person ?? "Unknown"}</span>
                  )}
                  {rate.note ? <span className="text-faint"> · {rate.note}</span> : null}
                </span>
                <span className="tnum text-[12.5px] font-semibold">
                  {formatMoney(pounds(rate.hourlyCost), "GBP")}/hour
                  <span className="text-faint"> from {formatDate(rate.effectiveFrom)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[12.5px] text-faint">None set.</p>
        )}
      </Card>
    </>
  );
}
