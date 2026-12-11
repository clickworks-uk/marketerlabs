import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { MINIMUM_FOR_A_RATE, segmentPerformance } from "@/lib/services/revenue";
import { Basis, RateFigure, RankedBars } from "@/components/revenue";
import { Card, CardHeader, Empty, Meter, Notice, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const DIMENSIONS = [
  { key: "industry", label: "Industry" },
  { key: "employeeBand", label: "Company size" },
  { key: "service", label: "Service sold" },
] as const;

type Dimension = (typeof DIMENSIONS)[number]["key"];

export default async function SegmentsPage({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const params = await searchParams;
  const session = await requireSession();

  const by: Dimension = DIMENSIONS.some((d) => d.key === params.by) ? (params.by as Dimension) : "industry";
  const result = await segmentPerformance(session.organisationId, by);

  const withOutcomes = result.rows.filter((r) => r.won + r.lost > 0);
  const anyRate = result.rows.some((r) => r.winRate.rate !== null);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Which segments convert"
        description="Your ideal customer profile corrected from outcomes rather than from belief. This is also the screen most likely to mislead you, so it is deliberately reluctant with rates."
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-card border border-line bg-raised px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Group by</span>
        {DIMENSIONS.map((d) => (
          <Link
            key={d.key}
            href={`/revenue/segments?by=${d.key}`}
            aria-current={by === d.key ? "page" : undefined}
            className={`rounded-card px-2 py-1 text-[12px] ${
              by === d.key ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
            }`}
          >
            {d.label}
          </Link>
        ))}
      </div>

      {!anyRate && withOutcomes.length > 0 ? (
        <Notice tone="caution" title="No segment here has enough closed deals for a win rate">
          Splitting a small number of deals across several segments leaves every segment with too few to say anything.
          The counts below are real; the rates are withheld until a segment has {MINIMUM_FOR_A_RATE} closed deals,
          because a segment that is two from two would otherwise read as a 100% win rate and get used to decide where to
          spend next quarter.
        </Notice>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.25fr]">
        <Card>
          <CardHeader title="Revenue by segment" description={`Grouped by ${result.dimension}. Bar length is won revenue.`} />
          <Basis>
            Segments with no revenue are kept in the list at zero. Dropping them would make the remaining bars look
            like the whole picture.
          </Basis>
          {result.rows.length ? (
            <RankedBars
              data={result.rows.slice(0, 12).map((r) => ({
                key: r.label,
                label: r.label,
                value: r.revenue,
                display: formatMoney(r.revenue, "GBP"),
                hint: `${formatNumber(r.companies)} companies, ${formatNumber(r.deals)} deals, ${formatNumber(r.won)} won`,
                caption: (
                  <>
                    {formatNumber(r.companies)} {r.companies === 1 ? "company" : "companies"} ·{" "}
                    {formatNumber(r.deals)} {r.deals === 1 ? "deal" : "deals"} · {formatNumber(r.won)} won
                  </>
                ),
              }))}
            />
          ) : (
            <Empty title="Nothing to group yet" detail="Import companies and record deals against them first." />
          )}
        </Card>

        <Card>
          <CardHeader title="Every segment" description="Average lead score is shown where one has been computed." />
          <TableWrap>
              <thead>
                <tr>
                  <Th>{DIMENSIONS.find((d) => d.key === by)?.label}</Th>
                  <Th align="right">Companies</Th>
                  <Th align="right">Won / lost</Th>
                  <Th align="right">Win rate</Th>
                  <Th align="right">Revenue</Th>
                  <Th>Avg score</Th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.label} className="border-t border-line align-top">
                    <Td>
                      <span className="text-[13px] font-medium">{r.label}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatNumber(r.companies)}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">
                        {formatNumber(r.won)} / {formatNumber(r.lost)}
                      </span>
                    </Td>
                    <Td align="right">
                      {r.won + r.lost > 0 ? (
                        <RateFigure rate={r.winRate} />
                      ) : (
                        <span className="text-[12px] text-faint" title="No deal in this segment has closed.">
                          —
                        </span>
                      )}
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatMoney(r.revenue, "GBP")}</span>
                    </Td>
                    <Td>
                      {r.averageScore === null ? (
                        <span className="text-[12px] text-faint" title="No company in this segment has been scored.">
                          not scored
                        </span>
                      ) : (
                        <div className="min-w-[90px]">
                          <Meter value={r.averageScore} />
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
          </TableWrap>
          <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
            Lead score and win rate are two different things, and a high average score beside a thin win rate is worth
            noticing: it means the scoring model likes a segment the outcomes do not yet support.
          </p>
        </Card>
      </div>
    </>
  );
}
