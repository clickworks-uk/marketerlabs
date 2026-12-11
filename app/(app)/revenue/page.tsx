import Link from "next/link";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { dealStageEvents, deals, revenueSnapshots, revenueTargets } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { currentTarget, forecast, funnel, velocity } from "@/lib/services/revenue";
import { Basis, RateFigure, RankedBars } from "@/components/revenue";
import { Card, CardHeader, Empty, Meter, Notice, PageHeader, Stat } from "@/components/ui";
import { SaveTarget, TakeSnapshot } from "./revenue-client";
import { formatDate, formatMoney, formatNumber, formatPercent } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function RevenuePage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [target, fc, fn, vel, dealCounts, snapshots, targets, withoutHistory] = await Promise.all([
    currentTarget(org),
    forecast(org),
    funnel({ organisationId: org }),
    velocity(org),
    db
      .select({
        stage: deals.stage,
        count: sql<number>`count(*)::int`,
        value: sql<number>`coalesce(sum(${deals.value}),0)::int`,
        wonRevenue: sql<number>`coalesce(sum(${deals.wonRevenue}),0)::int`,
      })
      .from(deals)
      .where(eq(deals.organisationId, org))
      .groupBy(deals.stage),
    db
      .select()
      .from(revenueSnapshots)
      .where(eq(revenueSnapshots.organisationId, org))
      .orderBy(desc(revenueSnapshots.takenAt))
      .limit(6),
    db
      .select()
      .from(revenueTargets)
      .where(eq(revenueTargets.organisationId, org))
      .orderBy(desc(revenueTargets.periodStart))
      .limit(6),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(deals)
      .where(
        and(
          eq(deals.organisationId, org),
          notInArray(
            deals.id,
            db.select({ id: dealStageEvents.dealId }).from(dealStageEvents).where(eq(dealStageEvents.organisationId, org)),
          ),
        ),
      ),
  ]);

  const byStage = new Map(dealCounts.map((r) => [r.stage, r]));
  const won = byStage.get("won");
  const lost = byStage.get("lost");
  const openRows = dealCounts.filter((r) => r.stage !== "won" && r.stage !== "lost");
  const openCount = openRows.reduce((t, r) => t + r.count, 0);
  const openValue = openRows.reduce((t, r) => t + r.value, 0);
  const closed = (won?.count ?? 0) + (lost?.count ?? 0);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Revenue overview"
        description="What the pipeline is worth, what it is likely to be worth, and how much of that is a measurement rather than an assumption. Every figure here states what it rests on."
      />

      <Basis>
        You hold {formatNumber(openCount + closed)} {openCount + closed === 1 ? "deal" : "deals"}, of which{" "}
        {formatNumber(closed)} {closed === 1 ? "has" : "have"} closed. A proportion needs 20 observations before this
        department will express it as a rate at all, and 50 before it stops calling it provisional — so with{" "}
        {formatNumber(closed)} closed, most conversion figures below are shown as counts.
      </Basis>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Open pipeline"
          value={formatMoney(openValue, "GBP")}
          sub={`${formatNumber(openCount)} open ${openCount === 1 ? "deal" : "deals"}`}
        />
        <Stat
          label="Weighted pipeline"
          value={formatMoney(fc.weightedValue, "GBP")}
          tone={fc.allDefaults ? "caution" : "accent"}
          sub={
            fc.allDefaults
              ? "Every weight is still a platform default"
              : "Weighted by your own closed-deal history"
          }
          hint={fc.caveat}
        />
        <Stat
          label="Won"
          value={formatMoney(won?.wonRevenue || won?.value || 0, "GBP")}
          tone="positive"
          sub={`${formatNumber(won?.count ?? 0)} ${(won?.count ?? 0) === 1 ? "deal" : "deals"}`}
        />
        <Stat
          label="Median days to close"
          value={vel.medianDaysToClose === null ? "—" : formatNumber(vel.medianDaysToClose)}
          sub={
            vel.medianDaysToClose === null
              ? "No deal has completed a stage yet"
              : `From ${formatNumber(vel.closedObservations)} closed ${vel.closedObservations === 1 ? "deal" : "deals"}`
          }
        />
      </div>

      {fc.allDefaults && closed > 0 ? (
        <Notice tone="caution" title="The weighted figure above is not yet your business">
          {fc.caveat}{" "}
          <Link href="/revenue/forecast" className="font-medium text-accent underline">
            Derive weights from your own history
          </Link>
          .
        </Notice>
      ) : null}

      {vel.backfilledEvents > 0 ? (
        <div className="mt-3">
          <Notice tone="info" title="Some stage history was reconstructed, not observed">
            {formatNumber(vel.backfilledEvents)}{" "}
            {vel.backfilledEvents === 1 ? "event was" : "events were"} inferred from deal creation dates because the
            deals predate stage tracking. Durations that rest on them are marked wherever they appear.
          </Notice>
        </div>
      ) : null}

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Target"
            description={target ? undefined : "No target is set. That is not read as a target of zero."}
          />
          {target ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[13px] font-semibold">{target.label}</p>
                <p className="text-[11.5px] text-faint">
                  {formatDate(target.periodStart)} – {formatDate(target.periodEnd)}
                </p>
              </div>
              <div>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="text-[11.5px] text-muted">Won against target</span>
                  <span className="tnum text-[13px] font-semibold">
                    {formatMoney(target.achieved, target.currency)} of {formatMoney(target.amount, target.currency)}
                  </span>
                </div>
                <Meter value={target.shareOfTarget * 100} showValue={false} label="share of target" />
              </div>
              <div>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="text-[11.5px] text-muted">Period elapsed</span>
                  <span className="tnum text-[13px]">{formatPercent(target.shareOfPeriodElapsed, 0)}</span>
                </div>
                <Meter value={target.shareOfPeriodElapsed * 100} tone="neutral" showValue={false} label="period elapsed" />
              </div>
              <p className="text-[11.5px] leading-relaxed text-faint">
                Both bars are shown because one without the other invites the wrong conclusion: being 40% to target is
                good news in month one and bad news in month three.
              </p>
            </div>
          ) : (
            <SaveTarget />
          )}
        </Card>

        <Card>
          <CardHeader
            title="Where it leaks"
            description="The first three steps of the funnel. Length is the count; nothing is drawn as a share of something unmeasured."
            action={
              <Link href="/revenue/funnel" className="text-[12.5px] font-medium text-accent hover:underline">
                Full funnel →
              </Link>
            }
          />
          {fn.inconsistency ? (
            <Notice tone="caution" title="These steps are not a nested funnel">
              {fn.inconsistency}
            </Notice>
          ) : null}
          <div className="mt-3">
            <RankedBars
              data={fn.steps.slice(0, 4).map((step) => ({
                key: step.key,
                label: step.label,
                value: step.count,
                hint: step.definition,
                caption: step.fromPrevious.denominator > 0 ? <RateFigure rate={step.fromPrevious} /> : undefined,
              }))}
            />
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Snapshots"
            description="A trend line moves whenever an old deal is corrected. A snapshot does not."
          />
          <TakeSnapshot />
          {snapshots.length ? (
            <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
              {snapshots.map((s) => (
                <li key={s.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="text-[12.5px]">{formatDate(s.takenAt)}</span>
                  <span className="tnum text-[12.5px] text-muted">
                    {formatMoney(s.metrics.wonValue, "GBP")} won · {formatMoney(s.metrics.openValue, "GBP")} open ·{" "}
                    {formatNumber(s.metrics.creditsSpent)} credits
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-[12.5px] text-faint">None taken yet.</p>
          )}
        </Card>

        <Card>
          <CardHeader title="Targets" description="Past and future periods." />
          {targets.length ? (
            <>
              <ul className="flex flex-col divide-y divide-line">
                {targets.map((t) => (
                  <li key={t.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="text-[12.5px] font-medium">{t.label}</span>
                    <span className="tnum text-[12.5px] text-muted">
                      {formatMoney(t.amount, t.currency)} · {formatDate(t.periodStart)}–{formatDate(t.periodEnd)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 border-t border-line pt-4">
                <SaveTarget />
              </div>
            </>
          ) : (
            <Empty title="No targets" detail="Add one above to measure won revenue against it." />
          )}
        </Card>
      </div>

      {Number(withoutHistory[0]?.total ?? 0) > 0 ? (
        <div className="mt-4">
          <Notice tone="neutral" title="Some deals have no stage history">
            {formatNumber(Number(withoutHistory[0]?.total ?? 0))} deals were created before stage tracking, so they
            contribute nothing to stage durations.{" "}
            <Link href="/revenue/velocity" className="font-medium text-accent underline">
              Reconstruct what can be reconstructed
            </Link>
            .
          </Notice>
        </div>
      ) : null}
    </>
  );
}
