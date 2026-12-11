import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { deals } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  OBJECTIVE_LABELS,
  PLATFORM_LABELS,
  campaignDetail,
  creativeTests,
  pounds,
} from "@/lib/services/paid";
import { setCampaignStateAction, setCreativeStateAction } from "@/app/actions";
import { AddCreative, LinkConversion, RecordCreativeResult, RecordSpend } from "../paid-client";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Meter,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  TableWrap,
  Td,
  Th,
  buttonClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatMoney, formatNumber, formatPercent, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const detail = await campaignDetail(org, id);
  if (!detail) notFound();

  const openDeals = await db
    .select({ id: deals.id, name: deals.name })
    .from(deals)
    .where(and(eq(deals.organisationId, org), sql`${deals.stage} <> 'lost'`))
    .orderBy(deals.name)
    .limit(200);

  const { campaign, account, pacing, efficiency: eff, creatives, results, conversions } = detail;
  const tests = creativeTests(creatives, results);
  const runningCreatives = creatives.filter((c) => c.state !== "retired");
  const overCpa =
    campaign.maxCostPerConversion !== null &&
    eff.costPerConversion !== null &&
    eff.costPerConversion > campaign.maxCostPerConversion;

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/paid" className="hover:underline">
              Paid advertising
            </Link>{" "}
            / {PLATFORM_LABELS[account.platform] ?? account.platform}
          </>
        }
        title={campaign.name}
        description={`${OBJECTIVE_LABELS[campaign.objective]} · ${formatDate(campaign.startsOn)}${campaign.endsOn ? ` – ${formatDate(campaign.endsOn)}` : " – no end date"}${detail.clientName ? ` · ${detail.clientName}` : ""}`}
        actions={
          <form action={setCampaignStateAction} className="flex items-center gap-1.5">
            <input type="hidden" name="campaignId" value={campaign.id} />
            <select name="state" defaultValue={campaign.state} className={`${selectClass} py-1 text-[12px]`}>
              <option value="draft">Draft</option>
              <option value="live">Live</option>
              <option value="paused">Paused</option>
              <option value="ended">Ended</option>
            </select>
            <button type="submit" className={buttonClass("secondary", "text-[12px]")}>
              Set
            </button>
          </form>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Spent"
          value={formatMoney(pounds(eff.spend), "GBP")}
          sub={`of ${formatMoney(pounds(campaign.budget), "GBP")}`}
        />
        <Stat label="Clicks" value={formatNumber(eff.clicks)} sub={`${formatNumber(eff.impressions)} impressions`} />
        <Stat
          label="Conversions"
          value={formatNumber(eff.conversions)}
          sub={campaign.targetConversions ? `target ${formatNumber(campaign.targetConversions)}` : undefined}
        />
        <Stat
          label="Cost per conversion"
          value={eff.costPerConversion === null ? "—" : formatMoney(pounds(eff.costPerConversion), "GBP")}
          tone={overCpa ? "critical" : "neutral"}
          sub={
            campaign.maxCostPerConversion
              ? `most you will pay: ${formatMoney(pounds(campaign.maxCostPerConversion), "GBP")}`
              : undefined
          }
        />
      </div>

      {overCpa ? (
        <Notice tone="critical" title="Past what you said you would pay">
          You recorded {formatMoney(pounds(campaign.maxCostPerConversion as number), "GBP")} as the most you would
          pay for a conversion, before this ran. It is currently{" "}
          {formatMoney(pounds(eff.costPerConversion as number), "GBP")}. That comparison is only possible because
          the figure was written down in advance.
        </Notice>
      ) : null}

      {eff.withheld.length ? (
        <div className={overCpa ? "mt-3" : ""}>
          <Notice tone="neutral" title="Figures this campaign cannot yet support">
            <ul className="flex flex-col gap-1">
              {eff.withheld.map((w) => (
                <li key={w.what}>
                  <span className="font-medium">{w.what}:</span> {w.why}
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader title="Pacing" description="Projected from the days that have figures." />
          <div className="mb-3 flex flex-col gap-2">
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[11.5px] text-muted">Budget spent</span>
                <span className="tnum text-[12.5px] font-semibold">
                  {pacing.shareOfBudgetSpent === null ? "—" : formatPercent(pacing.shareOfBudgetSpent, 0)}
                </span>
              </div>
              <Meter value={(pacing.shareOfBudgetSpent ?? 0) * 100} showValue={false} label="budget spent" />
            </div>
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[11.5px] text-muted">Run elapsed</span>
                <span className="tnum text-[12.5px]">
                  {pacing.shareOfRunElapsed === null ? "no end date" : formatPercent(pacing.shareOfRunElapsed, 0)}
                </span>
              </div>
              <Meter value={(pacing.shareOfRunElapsed ?? 0) * 100} tone="neutral" showValue={false} label="run elapsed" />
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">{pacing.verdict}</p>
          {pacing.allEnteredByHand ? (
            <p className="mt-2 text-[11.5px] text-faint">Every figure behind this was typed in.</p>
          ) : null}
          <div className="mt-4 border-t border-line pt-3">
            <RecordSpend campaignId={campaign.id} />
          </div>
          {detail.spendRows.length ? (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Day</Th>
                  <Th align="right">Spend</Th>
                  <Th align="right">Impr.</Th>
                  <Th align="right">Clicks</Th>
                  <Th align="right">Conv.</Th>
                </tr>
              </thead>
              <tbody>
                {detail.spendRows.map((row) => (
                  <tr key={row.id} className="border-t border-line">
                    <Td>
                      <span className="text-[12.5px]">{formatDate(row.day)}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[12.5px]">{formatMoney(pounds(row.spend), "GBP")}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[12.5px]">{formatNumber(row.impressions)}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[12.5px]">{formatNumber(row.clicks)}</span>
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[12.5px]">{formatNumber(row.conversions)}</span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title="Creative test"
            description="Whether the difference between variants can be told apart from chance."
          />

          {runningCreatives.length < 2 ? (
            <Notice tone="neutral" title="Not a test yet">
              A test needs at least two variants that have run. With one there is nothing to compare it against.
            </Notice>
          ) : (
            <div className="flex flex-col gap-3">
              {([
                { label: "Click rate", test: tests.clicks },
                { label: "Conversion rate", test: tests.conversions },
              ] as const).map(({ label, test }) => (
                <div key={label} className="rounded-card border border-line bg-sunken p-3">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12.5px] font-semibold">{label}</p>
                    {test.winner ? (
                      <Badge tone="positive">{test.winner} ahead</Badge>
                    ) : (
                      <Badge tone="neutral">no winner yet</Badge>
                    )}
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted">{test.summary}</p>
                  {test.comparisons.length ? (
                    <ul className="mt-2 flex flex-col gap-1.5 border-t border-line pt-2">
                      {test.comparisons.map((c, i) => (
                        <li key={i} className="relative overflow-hidden rounded-card bg-raised px-2 py-1.5">
                          <Stripe tone={c.significant ? "positive" : "neutral"} />
                          <p className="pl-1 text-[11.5px] font-medium">
                            {c.a.label} vs {c.b.label}
                            {c.rateA !== null && c.rateB !== null ? (
                              <span className="tnum font-normal text-muted">
                                {" "}
                                — {formatPercent(c.rateA, 2)} vs {formatPercent(c.rateB, 2)}
                              </span>
                            ) : null}
                            {c.pValue !== null ? (
                              <span className="tnum font-normal text-faint"> · p = {c.pValue.toFixed(3)}</span>
                            ) : null}
                          </p>
                          <p className="mt-0.5 pl-1 text-[11px] leading-snug text-muted">{c.verdict}</p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 border-t border-line pt-3">
            <AddCreative campaignId={campaign.id} />
          </div>

          {creatives.length ? (
            <>
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Variants</p>
                <ul className="flex flex-col divide-y divide-line">
                  {creatives.map((c) => {
                    const t = tests.totals.get(c.id);
                    const critical = c.brandFindings.filter((f) => f.severity === "critical");
                    return (
                      <li key={c.id} className="py-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 max-w-[40ch]">
                            <p className="text-[12.5px] font-semibold">
                              {c.label}
                              {c.headline ? <span className="font-normal text-muted"> — {c.headline}</span> : null}
                            </p>
                            {c.body ? <p className="text-[11.5px] text-muted">{c.body}</p> : null}
                            {critical.length ? (
                              <p className="mt-1">
                                <Badge tone="critical" title={critical.map((f) => f.detail).join(" ")}>
                                  {critical.length} unsupported {critical.length === 1 ? "claim" : "claims"}
                                </Badge>
                              </p>
                            ) : c.brandCheckedAt ? (
                              <p className="mt-1">
                                <Badge tone="positive">brand checked</Badge>
                              </p>
                            ) : null}
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="tnum text-[11.5px] text-muted">
                              {formatNumber(t?.impressions ?? 0)} impr · {formatNumber(t?.clicks ?? 0)} clicks ·{" "}
                              {formatNumber(t?.conversions ?? 0)} conv
                            </p>
                            <form action={setCreativeStateAction} className="mt-1 flex items-center justify-end gap-1.5">
                              <input type="hidden" name="creativeId" value={c.id} />
                              <input type="hidden" name="campaignId" value={campaign.id} />
                              <select
                                name="state"
                                defaultValue={c.state}
                                className={`${selectClass} py-0.5 text-[11.5px]`}
                              >
                                <option value="draft">Draft</option>
                                <option value="running">Running</option>
                                <option value="paused">Paused</option>
                                <option value="retired">Retired</option>
                              </select>
                              <button type="submit" className={buttonClass("ghost", "text-[11.5px] px-2 py-0.5")}>
                                Set
                              </button>
                            </form>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="mt-3 border-t border-line pt-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                  Record what a variant did
                </p>
                <RecordCreativeResult
                  campaignId={campaign.id}
                  creatives={creatives.map((c) => ({ id: c.id, label: c.label }))}
                />
              </div>
            </>
          ) : null}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title={`Deals tied to this campaign · ${formatNumber(conversions.length)}`}
          description="Recorded by a person, with how they know. The platform does not guess the link between a click and a deal."
        />
        <LinkConversion campaignId={campaign.id} deals={openDeals} />
        {conversions.length ? (
          <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
            {conversions.map(({ conversion, dealName, dealValue, dealStage }) => (
              <li key={conversion.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="text-[12.5px]">
                  {dealName ?? "Deal removed"}
                  {dealStage ? <span className="text-faint"> · {humanise(dealStage)}</span> : null}
                  {conversion.note ? <span className="text-muted"> — {conversion.note}</span> : null}
                </span>
                <span className="flex items-center gap-2 text-[11.5px]">
                  <Badge tone="neutral">{humanise(conversion.basis)}</Badge>
                  {dealValue ? <span className="tnum">{formatMoney(dealValue, "GBP")}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card className="mt-4">
        <CardHeader title="What was agreed before it ran" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Detail label="Audience">{campaign.audience ?? "Not recorded"}</Detail>
          <Detail label="Landing page">{campaign.landingUrl ?? "Not recorded"}</Detail>
          <Detail label="Conversions wanted">
            {campaign.targetConversions ? formatNumber(campaign.targetConversions) : "Not recorded"}
          </Detail>
          <Detail label="Most you will pay per conversion">
            {campaign.maxCostPerConversion
              ? formatMoney(pounds(campaign.maxCostPerConversion), "GBP")
              : "Not recorded"}
          </Detail>
        </div>
        {!campaign.targetConversions || !campaign.maxCostPerConversion ? (
          <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
            A target and a ceiling recorded before a campaign runs are what make afterwards a judgement rather than
            a feeling. Without them there is nothing to compare the result against.
          </p>
        ) : null}
      </Card>
    </>
  );
}
