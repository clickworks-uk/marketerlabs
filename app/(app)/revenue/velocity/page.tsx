import { and, eq, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, dealStageEvents, deals } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { velocity } from "@/lib/services/revenue";
import { Basis, RankedBars, SufficiencyBadge } from "@/components/revenue";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { BackfillHistory } from "../revenue-client";
import { daysSince, formatDate, formatMoney, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function VelocityPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [vel, withoutHistory, stalest] = await Promise.all([
    velocity(org),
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
    db
      .select({
        id: deals.id,
        name: deals.name,
        stage: deals.stage,
        value: deals.value,
        stageChangedAt: deals.stageChangedAt,
        companyName: companies.name,
      })
      .from(deals)
      .leftJoin(companies, eq(deals.companyId, companies.id))
      .where(and(eq(deals.organisationId, org), sql`${deals.stage} not in ('won','lost')`))
      .orderBy(deals.stageChangedAt)
      .limit(12),
  ]);

  const measured = vel.stages.filter((s) => s.medianDays !== null);
  const unmeasured = vel.stages.filter((s) => s.medianDays === null);
  const noHistory = Number(withoutHistory[0]?.total ?? 0);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Stage durations"
        description="How long deals actually sit in each stage, measured from recorded transitions. The median, not the mean — one deal that sat in Qualified for a year would otherwise set the whole figure."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat
          label="Median days to close"
          value={vel.medianDaysToClose === null ? "—" : formatNumber(vel.medianDaysToClose)}
          sub={
            vel.medianDaysToClose === null
              ? "No deal has closed with recorded history"
              : `From ${formatNumber(vel.closedObservations)} closed ${vel.closedObservations === 1 ? "deal" : "deals"}`
          }
        />
        <Stat label="Stages with a measurable duration" value={`${measured.length} of ${vel.stages.length}`} />
        <Stat
          label="Reconstructed events"
          value={formatNumber(vel.backfilledEvents)}
          tone={vel.backfilledEvents > 0 ? "info" : "neutral"}
          sub={vel.backfilledEvents > 0 ? "Inferred, not observed" : "Everything observed as it happened"}
        />
      </div>

      {vel.backfilledEvents > 0 ? (
        <Notice tone="info" title="Part of this rests on reconstructed history">
          {formatNumber(vel.backfilledEvents)} {vel.backfilledEvents === 1 ? "event was" : "events were"} inferred from
          deal creation dates rather than observed. Each stage below shows what share of its observations came from
          reconstruction, because a duration built from an inferred start date is a weaker thing than one built from two
          recorded moves.
        </Notice>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader
            title="Median days in stage"
            description="Only stages with recorded transitions appear as bars. The rest are listed beneath."
          />
          <Basis>
            A stage needs at least one completed transition before it has a duration at all, and 20 before this screen
            treats the median as settled. Counts are shown beside each bar so a figure resting on two moves cannot be
            mistaken for one resting on two hundred.
          </Basis>
          {measured.length ? (
            <RankedBars
              data={measured.map((s) => ({
                key: s.stage,
                label: s.label,
                value: s.medianDays ?? 0,
                display: `${formatNumber(s.medianDays)} days`,
                hint: `${formatNumber(s.observations)} recorded ${s.observations === 1 ? "transition" : "transitions"} out of this stage`,
                caption: (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span>
                      {formatNumber(s.observations)} {s.observations === 1 ? "observation" : "observations"}
                    </span>
                    <SufficiencyBadge sufficiency={s.sufficiency} sampleSize={s.observations} />
                    {s.backfilledShare > 0 ? (
                      <Badge
                        tone="info"
                        title="Share of the observations behind this figure that came from reconstructed history."
                      >
                        {Math.round(s.backfilledShare * 100)}% reconstructed
                      </Badge>
                    ) : null}
                    {s.stalledNow > 0 ? (
                      <span className="text-caution">
                        {formatNumber(s.stalledNow)} sitting here longer than that now
                      </span>
                    ) : null}
                  </span>
                ),
              }))}
            />
          ) : (
            <Empty
              title="No stage has a measured duration yet"
              detail="A duration needs a deal to have moved out of a stage with that move recorded. Until then this screen has nothing to measure, and it will not estimate one."
            />
          )}

          {unmeasured.length ? (
            <div className="mt-4 border-t border-line pt-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Not yet measurable</p>
              <ul className="flex flex-wrap gap-1.5">
                {unmeasured.map((s) => (
                  <li key={s.stage}>
                    <Badge tone="neutral" title="No deal has been recorded moving out of this stage.">
                      {s.label}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Sitting longest"
              description="Open deals ordered by how long they have been in their current stage."
            />
            {stalest.length ? (
              <TableWrap>
                      <thead>
                    <tr>
                      <Th>Deal</Th>
                      <Th>Stage</Th>
                      <Th align="right">Days</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {stalest.map((d) => {
                      const days = daysSince(d.stageChangedAt);
                      const stage = vel.stages.find((s) => s.stage === d.stage);
                      const beyondMedian = stage?.medianDays !== null && stage?.medianDays !== undefined && days > stage.medianDays;
                      return (
                        <tr key={d.id} className="border-t border-line">
                          <Td>
                            <p className="text-[13px] font-medium">{d.name}</p>
                            <p className="text-[11.5px] text-muted">
                              {d.companyName ?? "No company"} · {formatMoney(d.value ?? 0, "GBP")}
                            </p>
                          </Td>
                          <Td>
                            <span className="text-[12.5px]">{humanise(d.stage)}</span>
                            <p className="text-[11px] text-faint">since {formatDate(d.stageChangedAt)}</p>
                          </Td>
                          <Td align="right">
                            <span className={`tnum text-[13px] font-semibold ${beyondMedian ? "text-caution" : ""}`}>
                              {formatNumber(days)}
                            </span>
                            {beyondMedian ? (
                              <p
                                className="text-[11px] text-faint"
                                title={`The median for ${humanise(d.stage)} is ${formatNumber(stage?.medianDays)} days, from ${formatNumber(stage?.observations)} observations.`}
                              >
                                past median
                              </p>
                            ) : null}
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                  </TableWrap>
            ) : (
              <Empty title="No open deals" detail="Nothing is sitting in a stage waiting." />
            )}
          </Card>

          <Card>
            <CardHeader title="Deals without history" />
            <p className="mb-3 text-[12.5px] leading-relaxed text-muted">
              {noHistory === 0
                ? "Every deal has recorded stage history, so every duration above was observed rather than inferred."
                : `${formatNumber(noHistory)} ${noHistory === 1 ? "deal predates" : "deals predate"} stage tracking and contribute nothing to the figures above.`}
            </p>
            <BackfillHistory dealsWithoutHistory={noHistory} />
          </Card>
        </div>
      </div>
    </>
  );
}
