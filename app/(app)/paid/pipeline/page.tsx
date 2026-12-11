import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { PLATFORM_LABELS, pounds, spendToPipeline } from "@/lib/services/paid";
import { RankedBars } from "@/components/revenue";
import { Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function PaidPipelinePage() {
  const session = await requireSession();
  const result = await spendToPipeline({ organisationId: session.organisationId });

  const withSpend = result.rows.filter((r) => r.spent > 0);
  const unlinked = result.rows.filter((r) => r.spent > 0 && r.linkedDeals === 0);
  const totalRevenue = result.rows.reduce((t, r) => t + r.revenue, 0);

  return (
    <>
      <PageHeader
        eyebrow="Paid advertising"
        title="Spend to pipeline"
        description="What advertising spend produced, counted only where somebody recorded the link between a deal and a campaign."
      />

      <Notice tone="info" title="Why this is not automatic">
        {result.note}
      </Notice>

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Recorded spend" value={formatMoney(pounds(result.totalSpend), "GBP")} />
        <Stat label="Deals linked" value={formatNumber(result.attributed)} />
        <Stat
          label="Revenue from linked deals"
          value={formatMoney(pounds(totalRevenue), "GBP")}
          tone={totalRevenue > 0 ? "positive" : "neutral"}
        />
        <Stat
          label="Campaigns with spend and no link"
          value={formatNumber(unlinked.length)}
          tone={unlinked.length ? "caution" : "neutral"}
          sub={unlinked.length ? "Shown rather than hidden" : undefined}
        />
      </div>

      {result.rows.length ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
          <Card>
            <CardHeader title="Spend by campaign" description="Bar length is recorded spend." />
            {withSpend.length ? (
              <RankedBars
                data={withSpend
                  .sort((a, b) => b.spent - a.spent)
                  .map((r) => ({
                    key: r.campaignId,
                    label: r.name,
                    value: r.spent,
                    display: formatMoney(pounds(r.spent), "GBP"),
                    hint: `${r.linkedDeals} linked deals`,
                    caption:
                      r.linkedDeals === 0 ? (
                        <span className="text-caution">no deals linked to it</span>
                      ) : (
                        <>
                          {formatNumber(r.wonDeals)} won · {formatNumber(r.openDeals)} open
                        </>
                      ),
                  }))}
              />
            ) : (
              <Empty title="No spend recorded" detail="Record a day of spend on a campaign to see it here." />
            )}
          </Card>

          <Card>
            <CardHeader title="Per campaign" />
            <TableWrap>
              <thead>
                <tr>
                  <Th>Campaign</Th>
                  <Th align="right">Spend</Th>
                  <Th align="right">Linked</Th>
                  <Th align="right">Won</Th>
                  <Th align="right">Return</Th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.campaignId} className="border-t border-line">
                    <Td>
                      <Link
                        href={`/paid/${r.campaignId}`}
                        className="text-[13px] font-medium hover:text-accent hover:underline"
                      >
                        {r.name}
                      </Link>
                      <p className="text-[11.5px] text-muted">{PLATFORM_LABELS[r.platform] ?? r.platform}</p>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatMoney(pounds(r.spent), "GBP")}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatNumber(r.linkedDeals)}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatNumber(r.wonDeals)}</span>
                      {r.revenue > 0 ? (
                        <p className="tnum text-[11px] text-faint">{formatMoney(pounds(r.revenue), "GBP")}</p>
                      ) : null}
                    </Td>
                    <Td align="right">
                      {r.returnRatio === null ? (
                        <span
                          className="text-[12px] text-faint"
                          title={
                            r.spent === 0
                              ? "No spend recorded, so there is nothing to divide by."
                              : "No won deal is linked to this campaign, so there is no return to state. That is not a return of zero."
                          }
                        >
                          —
                        </span>
                      ) : (
                        <span className="tnum text-[13px] font-semibold">{r.returnRatio.toFixed(1)}×</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            {unlinked.length ? (
              <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
                {unlinked.length} {unlinked.length === 1 ? "campaign has" : "campaigns have"} spend and no deal
                linked to {unlinked.length === 1 ? "it" : "them"}. That may mean the advertising produced nothing,
                or that nobody recorded the link. The two look identical from here, and this screen will not guess
                which.
              </p>
            ) : null}
          </Card>
        </div>
      ) : (
        <div className="mt-4">
          <Empty title="No campaigns yet" detail="Plan one and record some spend against it." />
        </div>
      )}
    </>
  );
}
