import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { campaigns } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { funnel } from "@/lib/services/revenue";
import { Basis, RateFigure, RankedBars } from "@/components/revenue";
import { Card, CardHeader, Notice, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { daysAgo, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const WINDOWS = [
  { days: 0, label: "All time" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

export default async function FunnelPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; campaign?: string }>;
}) {
  const params = await searchParams;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const days = Number(params.days ?? 0);
  const since = Number.isFinite(days) && days > 0 ? daysAgo(days) : undefined;
  const campaignId = params.campaign || undefined;

  const [result, campaignRows] = await Promise.all([
    funnel({ organisationId: org, since, campaignId }),
    db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.organisationId, org)),
  ]);

  const top = result.steps[0];
  const topMeasurable = (top?.count ?? 0) > 0;
  const href = (next: { days?: number; campaign?: string }) => {
    const sp = new URLSearchParams();
    const d = next.days ?? days;
    const c = next.campaign ?? campaignId;
    if (d) sp.set("days", String(d));
    if (c) sp.set("campaign", c);
    const q = sp.toString();
    return q ? `/revenue/funnel?${q}` : "/revenue/funnel";
  };

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Funnel"
        description="Prospects contacted through to revenue won, across outbound and the pipeline. The interesting leaks are at the joins — between a reply and an opportunity, and between a meeting and a proposal."
      />

      {/* Filters in one row, above the figures. */}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-raised px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Period</span>
          {WINDOWS.map((w) => (
            <Link
              key={w.days}
              href={href({ days: w.days })}
              aria-current={days === w.days ? "page" : undefined}
              className={`rounded-card px-2 py-1 text-[12px] ${
                days === w.days ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
              }`}
            >
              {w.label}
            </Link>
          ))}
        </div>
        {campaignRows.length ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Campaign</span>
            <Link
              href={href({ campaign: "" })}
              className={`rounded-card px-2 py-1 text-[12px] ${
                !campaignId ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
              }`}
            >
              All
            </Link>
            {campaignRows.map((c) => (
              <Link
                key={c.id}
                href={href({ campaign: c.id })}
                className={`rounded-card px-2 py-1 text-[12px] ${
                  campaignId === c.id ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
                }`}
              >
                {c.name}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {result.inconsistency ? (
        <Notice tone="caution" title="These steps are not a nested funnel">
          {result.inconsistency}
        </Notice>
      ) : null}

      {result.backfilled ? (
        <div className={result.inconsistency ? "mt-3" : ""}>
          <Notice tone="info" title="Some of this history was reconstructed">
            Part of the stage history behind these counts was inferred from deal creation dates rather than observed as
            it happened.
          </Notice>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader
            title="Counts at each step"
            description="Ranked bars, not a tapering funnel: the width of a funnel segment encodes nothing, so comparing the areas compares nothing."
          />
          <Basis>
            {topMeasurable ? (
              <>
                Bars are counts, measured from a common baseline, longest at the top of the funnel. Each step&rsquo;s
                caption is its conversion from the step above it.
              </>
            ) : (
              <>
                The top of the funnel is zero: nothing has been sent, so there is no base to express the later steps as
                a share of. The bars below are therefore drawn as counts only, and no conversion is offered.
              </>
            )}
          </Basis>
          <RankedBars
            data={result.steps.map((step) => ({
              key: step.key,
              label: step.label,
              value: step.count,
              hint: step.definition,
              caption:
                topMeasurable && step.fromPrevious.denominator > 0 ? (
                  <RateFigure rate={step.fromPrevious} />
                ) : undefined,
            }))}
            caption={
              <>
                One hue throughout, because length already carries the comparison; adding colour would encode the same
                thing twice. Hover a bar for exactly what that step counts.
              </>
            }
          />
        </Card>

        <Card>
          <CardHeader
            title="What each step counts"
            description="Stated for every step, because the figure is worthless if two people read it differently."
          />
          <TableWrap>
              <thead>
                <tr>
                  <Th>Step</Th>
                  <Th align="right">Count</Th>
                  <Th align="right">From previous</Th>
                  <Th align="right">From top</Th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map((step) => (
                  <tr key={step.key} className="border-t border-line align-top">
                    <Td>
                      <p className="text-[13px] font-medium">{step.label}</p>
                      <p className="mt-0.5 max-w-[42ch] text-[11.5px] leading-snug text-muted">{step.definition}</p>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px] font-semibold">{formatNumber(step.count)}</span>
                    </Td>
                    <Td align="right">
                      {step.fromPrevious.denominator > 0 ? (
                        <RateFigure rate={step.fromPrevious} />
                      ) : (
                        <span className="text-[12px] text-faint">—</span>
                      )}
                    </Td>
                    <Td align="right">
                      {topMeasurable && step.fromTop.denominator > 0 ? (
                        <RateFigure rate={step.fromTop} />
                      ) : (
                        <span className="text-[12px] text-faint" title="The top of the funnel is zero, so there is no base to divide by.">
                          —
                        </span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
          </TableWrap>
        </Card>
      </div>
    </>
  );
}
