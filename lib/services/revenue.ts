import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { humanise } from "@/lib/format";
import {
  campaigns,
  companies,
  creditTransactions,
  dealStageEvents,
  deals,
  leadScores,
  meetings,
  messages,
  revenueTargets,
  services,
  stageProbabilities,
  threads,
} from "@/lib/db/schema";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";

type Stage = (typeof PIPELINE_STAGES)[number];

/**
 * Revenue Intelligence.
 *
 * One rule runs through all of it: a rate is never shown without the count it
 * came from, and below a usable sample the platform declines to state a rate
 * at all. A conversion percentage computed from three deals is not a weak
 * signal, it is a misleading one, and a dashboard that prints it anyway will
 * be quoted in a board meeting by the end of the month.
 */

/** Below this many observations, a proportion is reported as a count only. */
export const MINIMUM_FOR_A_RATE = 20;
/** Below this, a rate is shown but marked as provisional. */
export const MINIMUM_FOR_CONFIDENCE = 50;

export type Sufficiency = "insufficient" | "provisional" | "sound";

export function sufficiencyOf(sampleSize: number): Sufficiency {
  if (sampleSize < MINIMUM_FOR_A_RATE) return "insufficient";
  if (sampleSize < MINIMUM_FOR_CONFIDENCE) return "provisional";
  return "sound";
}

/**
 * A proportion, carrying everything needed to report it honestly.
 *
 * `rate` is null below the threshold deliberately: a caller cannot
 * accidentally render a number that should not exist.
 */
export interface Rate {
  numerator: number;
  denominator: number;
  rate: number | null;
  /** Set when the two counts are not nested, so no ratio between them is valid. */
  notAProportion?: boolean;
  sufficiency: Sufficiency;
  /** Plain-language explanation, suitable for a tooltip or a caption. */
  note: string;
}

export function rateOf(numerator: number, denominator: number, what: string): Rate {
  const sufficiency = sufficiencyOf(denominator);
  if (denominator === 0) {
    return { numerator, denominator, rate: null, sufficiency: "insufficient", note: `No ${what} yet.` };
  }
  /*
   * A numerator above its denominator is not a proportion. It happens when the
   * two counts are not nested — records that entered partway down a funnel, for
   * instance — and the honest response is to refuse the figure rather than
   * publish something over 100%, or quietly clamp it to 100% and hide the fact
   * that the two numbers do not belong in a ratio together.
   */
  if (numerator > denominator) {
    return {
      numerator,
      denominator,
      rate: null,
      notAProportion: true,
      sufficiency: "insufficient",
      note: `${numerator} against ${denominator} ${what}: the larger number is not a subset of the smaller, so there is no proportion to express.`,
    };
  }
  if (sufficiency === "insufficient") {
    return {
      numerator,
      denominator,
      rate: null,
      sufficiency,
      note: `${numerator} of ${denominator} ${what}. Too few to express as a rate — one more either way would move it by ${Math.round((1 / denominator) * 100)} points.`,
    };
  }
  return {
    numerator,
    denominator,
    rate: numerator / denominator,
    sufficiency,
    note:
      sufficiency === "provisional"
        ? `${numerator} of ${denominator} ${what}. Treat as provisional until there are ${MINIMUM_FOR_CONFIDENCE}.`
        : `${numerator} of ${denominator} ${what}.`,
  };
}

/* -------------------------------------------------------------------------- */
/*  Stage history                                                             */
/* -------------------------------------------------------------------------- */

/** Records a stage transition. Called wherever a deal's stage changes. */
export async function recordStageChange(options: {
  organisationId: string;
  dealId: string;
  fromStage?: Stage | null;
  toStage: Stage;
  value?: number | null;
  userId?: string;
  actorType?: "user" | "system" | "ai_agent";
}): Promise<void> {
  const db = await getDb();

  const previous = await db
    .select({ occurredAt: dealStageEvents.occurredAt })
    .from(dealStageEvents)
    .where(eq(dealStageEvents.dealId, options.dealId))
    .orderBy(desc(dealStageEvents.occurredAt))
    .limit(1);

  const now = new Date();
  const daysInPrevious = previous[0]
    ? (now.getTime() - previous[0].occurredAt.getTime()) / 86_400_000
    : null;

  await db.insert(dealStageEvents).values({
    organisationId: options.organisationId,
    dealId: options.dealId,
    fromStage: options.fromStage ?? null,
    toStage: options.toStage,
    daysInPreviousStage: daysInPrevious,
    valueAtChange: options.value ?? null,
    changedByUserId: options.userId,
    actorType: options.actorType ?? "user",
  });
}

/**
 * Reconstructs an opening event for deals that predate stage history.
 *
 * Backfilled rows are marked as such, because they are inferred from
 * `createdAt` and `stageChangedAt` rather than observed, and a velocity figure
 * built on them should say so.
 */
export async function backfillStageHistory(organisationId: string): Promise<{ created: number }> {
  const db = await getDb();

  const missing = await db
    .select({
      id: deals.id,
      stage: deals.stage,
      value: deals.value,
      createdAt: deals.createdAt,
      stageChangedAt: deals.stageChangedAt,
    })
    .from(deals)
    .where(
      and(
        eq(deals.organisationId, organisationId),
        sql`not exists (select 1 from deal_stage_events e where e.deal_id = ${deals.id})`,
      ),
    );

  for (const deal of missing) {
    const movedLater = deal.stageChangedAt.getTime() - deal.createdAt.getTime() > 60_000;

    await db.insert(dealStageEvents).values({
      organisationId,
      dealId: deal.id,
      fromStage: null,
      toStage: movedLater ? "new_prospect" : deal.stage,
      daysInPreviousStage: null,
      valueAtChange: deal.value,
      actorType: "system",
      isBackfilled: "true",
      occurredAt: deal.createdAt,
    });

    // Where the deal has clearly moved since it was created, record the
    // current stage as a second event. The stages in between are unknown and
    // are deliberately not invented.
    if (movedLater) {
      await db.insert(dealStageEvents).values({
        organisationId,
        dealId: deal.id,
        fromStage: "new_prospect",
        toStage: deal.stage,
        daysInPreviousStage: (deal.stageChangedAt.getTime() - deal.createdAt.getTime()) / 86_400_000,
        valueAtChange: deal.value,
        actorType: "system",
        isBackfilled: "true",
        occurredAt: deal.stageChangedAt,
      });
    }
  }

  return { created: missing.length };
}

/* -------------------------------------------------------------------------- */
/*  Funnel                                                                    */
/* -------------------------------------------------------------------------- */

export interface FunnelStep {
  key: string;
  label: string;
  count: number;
  /** Conversion from the step above. */
  fromPrevious: Rate;
  /** Conversion from the top of the funnel. */
  fromTop: Rate;
  /** What this step counts, so the figure cannot be misread. */
  definition: string;
}

/**
 * The whole funnel, from prospects contacted to revenue won.
 *
 * Spans outbound and the pipeline, because the interesting leaks are at the
 * joins: between a reply and an opportunity, and between a meeting and a
 * proposal.
 */
export async function funnel(options: {
  organisationId: string;
  since?: Date;
  campaignId?: string;
}): Promise<{
  steps: FunnelStep[];
  backfilled: boolean;
  /**
   * Set when a step counts more than the one above it, which means the steps
   * are not nested and the conversions between them are meaningless. It
   * happens for real reasons — replies logged by hand, deals imported from
   * another system, meetings booked from a referral — and the honest response
   * is to name it rather than draw a funnel that widens.
   */
  inconsistency?: string;
}> {
  const db = await getDb();
  const org = options.organisationId;
  const since = options.since;

  const campaignScope = options.campaignId ? eq(messages.campaignId, options.campaignId) : sql`true`;
  const sinceScope = since ? gte(messages.createdAt, since) : sql`true`;

  const [contacted, replied, positive, meetingRows, dealRows] = await Promise.all([
    db
      .select({ total: sql<number>`count(distinct ${messages.contactId})::int` })
      .from(messages)
      .where(
        and(
          eq(messages.organisationId, org),
          eq(messages.direction, "outbound"),
          inArray(messages.status, ["sent", "delivered"]),
          campaignScope,
          sinceScope,
        ),
      ),
    db
      .select({ total: sql<number>`count(distinct ${messages.contactId})::int` })
      .from(messages)
      .where(and(eq(messages.organisationId, org), eq(messages.direction, "inbound"), sinceScope)),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(threads)
      .where(
        and(
          eq(threads.organisationId, org),
          inArray(threads.category, ["interested", "meeting_requested", "meeting_booked"]),
          options.campaignId ? eq(threads.campaignId, options.campaignId) : sql`true`,
        ),
      ),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(meetings)
      .where(and(eq(meetings.organisationId, org), inArray(meetings.status, ["confirmed", "completed"]))),
    db
      .select({ stage: deals.stage, total: sql<number>`count(*)::int` })
      .from(deals)
      .where(
        and(
          eq(deals.organisationId, org),
          options.campaignId ? eq(deals.sourceCampaignId, options.campaignId) : sql`true`,
        ),
      )
      .groupBy(deals.stage),
  ]);

  const dealsByStage = new Map(dealRows.map((r) => [r.stage, r.total]));
  const atOrPast = (stages: Stage[]) => stages.reduce((sum, s) => sum + (dealsByStage.get(s) ?? 0), 0);

  const contactedCount = contacted[0]?.total ?? 0;
  const repliedCount = replied[0]?.total ?? 0;
  const positiveCount = positive[0]?.total ?? 0;
  const meetingCount = meetingRows[0]?.total ?? 0;
  const proposalCount = atOrPast(["proposal_sent", "won"]);
  const wonCount = dealsByStage.get("won") ?? 0;

  const raw: { key: string; label: string; count: number; definition: string }[] = [
    {
      key: "contacted",
      label: "Contacted",
      count: contactedCount,
      definition: "Distinct contacts who were sent at least one message that a provider accepted.",
    },
    {
      key: "replied",
      label: "Replied",
      count: repliedCount,
      definition: "Distinct contacts who wrote back, including declines and out-of-office.",
    },
    {
      key: "positive",
      label: "Interested",
      count: positiveCount,
      definition: "Conversations classified as interested, asking to meet, or with a meeting booked.",
    },
    {
      key: "meeting",
      label: "Met",
      count: meetingCount,
      definition: "Meetings confirmed or completed. Not restricted to outbound sources.",
    },
    {
      key: "proposal",
      label: "Proposal sent",
      count: proposalCount,
      definition: "Opportunities that reached proposal, including those since won.",
    },
    { key: "won", label: "Won", count: wonCount, definition: "Opportunities closed as won." },
  ];

  const top = raw[0].count;
  const steps: FunnelStep[] = raw.map((step, index) => {
    const previous = index === 0 ? step.count : raw[index - 1].count;
    return {
      ...step,
      fromPrevious:
        index === 0
          ? rateOf(step.count, step.count, "contacted")
          : rateOf(step.count, previous, `who reached ${raw[index - 1].label.toLowerCase()}`),
      fromTop: rateOf(step.count, top, "contacted"),
    };
  });

  const backfilledRows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(dealStageEvents)
    .where(and(eq(dealStageEvents.organisationId, org), eq(dealStageEvents.isBackfilled, "true")));

  const widening = steps.filter((step, index) => index > 0 && step.count > raw[index - 1].count);
  const inconsistency = widening.length
    ? `${widening.map((s) => s.label).join(", ")} ${widening.length === 1 ? "counts" : "count"} more than the step above, so these are not a nested funnel and the conversions between them do not mean anything. That happens when records enter partway down — replies logged by hand, opportunities imported, meetings from a referral — or when outbound ran in rehearsal mode and nothing was actually sent.`
    : undefined;

  return { steps, backfilled: (backfilledRows[0]?.total ?? 0) > 0, inconsistency };
}

/* -------------------------------------------------------------------------- */
/*  Attribution                                                               */
/* -------------------------------------------------------------------------- */

export interface AttributionRow {
  key: string;
  label: string;
  /** How the link was established, so a reader knows what they are looking at. */
  basis: "recorded_campaign" | "recorded_thread" | "declared_source" | "unattributed";
  openCount: number;
  openValue: number;
  wonCount: number;
  wonValue: number;
  lostCount: number;
  winRate: Rate;
  /** Credits spent that can be tied to this source. */
  creditsSpent: number;
}

/**
 * Where revenue came from.
 *
 * Deliberately single-touch and says so: a deal is credited to the campaign
 * recorded on it. Multi-touch attribution across a sequence the platform did
 * not observe end to end would be a model, not a measurement, and this screen
 * is for measurements.
 */
export async function attribution(options: {
  organisationId: string;
  since?: Date;
}): Promise<{ rows: AttributionRow[]; unattributedValue: number; model: string }> {
  const db = await getDb();
  const org = options.organisationId;
  const since = options.since;

  const dealRows = await db
    .select({
      id: deals.id,
      stage: deals.stage,
      value: deals.value,
      wonRevenue: deals.wonRevenue,
      sourceKind: deals.sourceKind,
      sourceCampaignId: deals.sourceCampaignId,
      sourceThreadId: deals.sourceThreadId,
      campaignName: campaigns.name,
      createdAt: deals.createdAt,
    })
    .from(deals)
    .leftJoin(campaigns, eq(deals.sourceCampaignId, campaigns.id))
    .where(and(eq(deals.organisationId, org), since ? gte(deals.createdAt, since) : sql`true`));

  /* Credits spent per campaign, from the ledger. */
  const campaignSpend = await db
    .select({
      entityId: creditTransactions.entityId,
      spent: sql<number>`sum(${creditTransactions.amount})::int`,
    })
    .from(creditTransactions)
    .where(
      and(
        eq(creditTransactions.organisationId, org),
        eq(creditTransactions.kind, "debit"),
        eq(creditTransactions.entityType, "campaign"),
      ),
    )
    .groupBy(creditTransactions.entityId);
  const spendByCampaign = new Map(campaignSpend.map((r) => [r.entityId, r.spent]));

  const buckets = new Map<string, AttributionRow>();
  let unattributedValue = 0;

  for (const deal of dealRows) {
    const key = deal.sourceCampaignId ?? `kind:${deal.sourceKind}`;
    const label = deal.campaignName ?? labelForSource(deal.sourceKind);
    const basis: AttributionRow["basis"] = deal.sourceCampaignId
      ? "recorded_campaign"
      : deal.sourceThreadId
        ? "recorded_thread"
        : deal.sourceKind === "manual" || deal.sourceKind === "imported"
          ? "unattributed"
          : "declared_source";

    const row =
      buckets.get(key) ??
      ({
        key,
        label,
        basis,
        openCount: 0,
        openValue: 0,
        wonCount: 0,
        wonValue: 0,
        lostCount: 0,
        winRate: rateOf(0, 0, "closed deals"),
        creditsSpent: deal.sourceCampaignId ? (spendByCampaign.get(deal.sourceCampaignId) ?? 0) : 0,
      } satisfies AttributionRow);

    if (deal.stage === "won") {
      row.wonCount += 1;
      row.wonValue += deal.wonRevenue ?? deal.value ?? 0;
    } else if (deal.stage === "lost") {
      row.lostCount += 1;
    } else {
      row.openCount += 1;
      row.openValue += deal.value ?? 0;
    }

    if (basis === "unattributed") unattributedValue += deal.wonRevenue ?? deal.value ?? 0;
    buckets.set(key, row);
  }

  const rows = [...buckets.values()].map((row) => ({
    ...row,
    winRate: rateOf(row.wonCount, row.wonCount + row.lostCount, "closed deals"),
  }));

  rows.sort((a, b) => b.wonValue - a.wonValue || b.openValue - a.openValue);

  return {
    rows,
    unattributedValue,
    model:
      "Single-touch: a deal is credited to the campaign recorded on it when it was created. Nothing is split across touches, because the platform did not observe every touch.",
  };
}

function labelForSource(kind: string): string {
  return (
    {
      outbound_campaign: "Outbound, campaign not recorded",
      inbound: "Inbound",
      referral: "Referral",
      manual: "Added by hand",
      imported: "Imported",
      ai_agent: "Created by the sales agent",
    }[kind] ?? kind
  );
}

/* -------------------------------------------------------------------------- */
/*  Forecast                                                                  */
/* -------------------------------------------------------------------------- */

/** Starting weights, used until the organisation has history of its own. */
export const DEFAULT_STAGE_PROBABILITIES: Record<Stage, number> = {
  new_prospect: 0.01,
  researched: 0.02,
  qualified: 0.05,
  outreach_prepared: 0.05,
  contacted: 0.07,
  replied: 0.12,
  interested: 0.25,
  meeting_booked: 0.4,
  proposal_sent: 0.6,
  won: 1,
  lost: 0,
};

export interface ForecastStage {
  stage: Stage;
  label: string;
  count: number;
  value: number;
  probability: number;
  basis: "platform_default" | "derived_from_history" | "set_by_user";
  derivedFromDeals: number | null;
  weighted: number;
}

export async function forecast(organisationId: string): Promise<{
  stages: ForecastStage[];
  openValue: number;
  weightedValue: number;
  /** True when every weight is still a platform default. */
  allDefaults: boolean;
  closedDeals: number;
  caveat: string;
}> {
  const db = await getDb();

  const [stored, openRows, closedRows] = await Promise.all([
    db.select().from(stageProbabilities).where(eq(stageProbabilities.organisationId, organisationId)),
    db
      .select({
        stage: deals.stage,
        count: sql<number>`count(*)::int`,
        value: sql<number>`coalesce(sum(${deals.value}),0)::int`,
      })
      .from(deals)
      .where(and(eq(deals.organisationId, organisationId), sql`${deals.stage} not in ('won','lost')`))
      .groupBy(deals.stage),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(deals)
      .where(and(eq(deals.organisationId, organisationId), inArray(deals.stage, ["won", "lost"]))),
  ]);

  const storedByStage = new Map(stored.map((s) => [s.stage, s]));
  const openByStage = new Map(openRows.map((r) => [r.stage, r]));
  const closedDeals = closedRows[0]?.total ?? 0;

  const stages: ForecastStage[] = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost").map((stage) => {
    const record = storedByStage.get(stage);
    const open = openByStage.get(stage);
    const probability = record?.probability ?? DEFAULT_STAGE_PROBABILITIES[stage];
    const value = open?.value ?? 0;

    return {
      stage,
      label: humanise(stage),
      count: open?.count ?? 0,
      value,
      probability,
      basis: record?.basis ?? "platform_default",
      derivedFromDeals: record?.derivedFromDeals ?? null,
      weighted: Math.round(value * probability),
    };
  });

  const openValue = stages.reduce((sum, s) => sum + s.value, 0);
  const weightedValue = stages.reduce((sum, s) => sum + s.weighted, 0);
  const allDefaults = stages.every((s) => s.basis === "platform_default");

  return {
    stages,
    openValue,
    weightedValue,
    allDefaults,
    closedDeals,
    caveat: allDefaults
      ? `Every weight below is a platform default, not a measurement of your business. You have closed ${closedDeals} deal${closedDeals === 1 ? "" : "s"}; weights can be derived from your own history once there are ${MINIMUM_FOR_A_RATE}.`
      : "Weights marked “from your history” were derived from your own closed deals. The rest are platform defaults.",
  };
}

/**
 * Derives stage weights from the organisation's own closed deals.
 *
 * Refuses rather than producing a number from too little: a weight derived
 * from four deals is worse than a stated default, because it looks earned.
 */
export async function deriveStageProbabilities(organisationId: string): Promise<{
  derived: number;
  skipped: { stage: Stage; reason: string }[];
}> {
  const db = await getDb();

  // For each stage, how many deals that *reached* it went on to be won.
  const reached = await db
    .select({
      stage: dealStageEvents.toStage,
      deals: sql<number>`count(distinct ${dealStageEvents.dealId})::int`,
      won: sql<number>`count(distinct ${dealStageEvents.dealId}) filter (
        where exists (select 1 from deals d where d.id = ${dealStageEvents.dealId} and d.stage = 'won')
      )::int`,
      closed: sql<number>`count(distinct ${dealStageEvents.dealId}) filter (
        where exists (select 1 from deals d where d.id = ${dealStageEvents.dealId} and d.stage in ('won','lost'))
      )::int`,
    })
    .from(dealStageEvents)
    .where(eq(dealStageEvents.organisationId, organisationId))
    .groupBy(dealStageEvents.toStage);

  let derived = 0;
  const skipped: { stage: Stage; reason: string }[] = [];

  const userSet = new Set(
    (
      await db
        .select({ stage: stageProbabilities.stage })
        .from(stageProbabilities)
        .where(
          and(
            eq(stageProbabilities.organisationId, organisationId),
            eq(stageProbabilities.basis, "set_by_user"),
          ),
        )
    ).map((r) => r.stage),
  );

  if (!reached.length) {
    // No stage history at all. Say so for every stage rather than returning
    // an empty result that reads as "nothing to do".
    for (const stage of PIPELINE_STAGES) {
      if (stage === "won" || stage === "lost") continue;
      skipped.push({
        stage,
        reason: userSet.has(stage)
          ? "you set this weight yourself, so it was left as it is — change it by hand to replace it"
          : "no deal has been recorded moving through this stage yet, so there is nothing to derive from",
      });
    }
    return { derived, skipped };
  }

  for (const row of reached) {
    const stage = row.stage as Stage;
    if (stage === "won" || stage === "lost") continue;

    /*
     * A figure someone set by hand is their assertion about the business,
     * usually with a reason recorded beside it. Deriving must not quietly
     * replace it: on a screen whose whole premise is that every weight says
     * where it came from, silently discarding a stated figure and its note is
     * the failure this department exists to prevent. It is reported as skipped
     * so the user can see it was left alone and change it deliberately.
     */
    if (userSet.has(stage)) {
      skipped.push({
        stage,
        reason: "you set this weight yourself, so it was left as it is — change it by hand to replace it",
      });
      continue;
    }

    if (row.closed < MINIMUM_FOR_A_RATE) {
      skipped.push({
        stage,
        reason: `only ${row.closed} deal${row.closed === 1 ? "" : "s"} that reached this stage have closed — the platform default is kept`,
      });
      continue;
    }

    const probability = row.won / row.closed;
    const values = {
      probability,
      basis: "derived_from_history" as const,
      derivedFromDeals: row.closed,
      note: `${row.won} of ${row.closed} deals that reached this stage were won.`,
      updatedAt: new Date(),
    };

    await db
      .insert(stageProbabilities)
      .values({ organisationId, stage, ...values })
      .onConflictDoUpdate({
        target: [stageProbabilities.organisationId, stageProbabilities.stage],
        set: values,
      });
    derived += 1;
  }

  return { derived, skipped };
}

/* -------------------------------------------------------------------------- */
/*  Velocity                                                                  */
/* -------------------------------------------------------------------------- */

export interface StageVelocity {
  stage: Stage;
  label: string;
  observations: number;
  medianDays: number | null;
  /** Deals sitting in this stage longer than the median, right now. */
  stalledNow: number;
  sufficiency: Sufficiency;
  backfilledShare: number;
}

/**
 * How long deals spend in each stage.
 *
 * Reports the median rather than the mean, because one deal that sat in
 * Qualified for a year would otherwise set the whole figure.
 */
export async function velocity(organisationId: string): Promise<{
  stages: StageVelocity[];
  medianDaysToClose: number | null;
  closedObservations: number;
  /** Events reconstructed from `createdAt` rather than observed as they happened. */
  backfilledEvents: number;
}> {
  const db = await getDb();

  const events = await db
    .select({
      fromStage: dealStageEvents.fromStage,
      days: dealStageEvents.daysInPreviousStage,
      isBackfilled: dealStageEvents.isBackfilled,
    })
    .from(dealStageEvents)
    .where(
      and(
        eq(dealStageEvents.organisationId, organisationId),
        sql`${dealStageEvents.daysInPreviousStage} is not null`,
        sql`${dealStageEvents.fromStage} is not null`,
      ),
    );

  const median = (values: number[]): number | null => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  const openNow = await db
    .select({ stage: deals.stage, stageChangedAt: deals.stageChangedAt })
    .from(deals)
    .where(and(eq(deals.organisationId, organisationId), sql`${deals.stage} not in ('won','lost')`));

  const stages: StageVelocity[] = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost").map((stage) => {
    const forStage = events.filter((e) => e.fromStage === stage);
    const days = forStage.map((e) => e.days ?? 0);
    const medianDays = median(days);
    const backfilled = forStage.filter((e) => e.isBackfilled === "true").length;

    const stalledNow = medianDays
      ? openNow.filter(
          (d) => d.stage === stage && (Date.now() - d.stageChangedAt.getTime()) / 86_400_000 > medianDays,
        ).length
      : 0;

    return {
      stage,
      label: humanise(stage),
      observations: forStage.length,
      medianDays: medianDays === null ? null : Math.round(medianDays * 10) / 10,
      stalledNow,
      sufficiency: sufficiencyOf(forStage.length),
      backfilledShare: forStage.length ? backfilled / forStage.length : 0,
    };
  });

  /* Time from first event to close, per closed deal. */
  const closed = await db.execute(sql`
    select extract(epoch from (d.closed_at - first_event.occurred_at)) / 86400 as days
      from deals d
      join lateral (
        select min(e.occurred_at) as occurred_at
          from deal_stage_events e
         where e.deal_id = d.id
      ) first_event on true
     where d.organisation_id = ${organisationId}
       and d.closed_at is not null
       and first_event.occurred_at is not null
  `);

  const rows = (Array.isArray(closed) ? closed : ((closed as { rows?: unknown[] }).rows ?? [])) as {
    days: number | string;
  }[];
  const closeDays = rows.map((r) => Number(r.days)).filter((n) => Number.isFinite(n) && n >= 0);

  const backfilledRows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(dealStageEvents)
    .where(and(eq(dealStageEvents.organisationId, organisationId), eq(dealStageEvents.isBackfilled, "true")));

  return {
    stages,
    medianDaysToClose: closeDays.length ? Math.round((median(closeDays) ?? 0) * 10) / 10 : null,
    closedObservations: closeDays.length,
    backfilledEvents: backfilledRows[0]?.total ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/*  Unit economics                                                            */
/* -------------------------------------------------------------------------- */

export interface UnitEconomics {
  creditsSpent: number;
  /** What those credits bought, from the ledger. */
  spendByOperation: { operation: string; credits: number; operations: number }[];
  prospectsAdded: number;
  contactsReached: number;
  meetingsBooked: number;
  dealsWon: number;
  revenueWon: number;
  creditsPerContactReached: number | null;
  creditsPerMeeting: number | null;
  creditsPerWonDeal: number | null;
  /** Null unless a credit price in money has been configured. */
  note: string;
}

/**
 * What the pipeline cost, in credits, and what it produced.
 *
 * Reported in credits rather than money because the platform knows what a
 * credit buys but not what a credit costs the customer — that depends on
 * their plan. Converting it to pounds here would be an invention.
 */
export async function unitEconomics(options: {
  organisationId: string;
  since?: Date;
}): Promise<UnitEconomics> {
  const db = await getDb();
  const org = options.organisationId;
  const since = options.since;

  const [spendRows, companyRows, contactedRows, meetingRows, wonRows] = await Promise.all([
    db
      .select({
        operation: creditTransactions.operation,
        credits: sql<number>`sum(${creditTransactions.amount})::int`,
        operations: sql<number>`count(*)::int`,
      })
      .from(creditTransactions)
      .where(
        and(
          eq(creditTransactions.organisationId, org),
          eq(creditTransactions.kind, "debit"),
          since ? gte(creditTransactions.createdAt, since) : sql`true`,
        ),
      )
      .groupBy(creditTransactions.operation),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(companies)
      .where(and(eq(companies.organisationId, org), since ? gte(companies.createdAt, since) : sql`true`)),
    db
      .select({ total: sql<number>`count(distinct ${messages.contactId})::int` })
      .from(messages)
      .where(
        and(
          eq(messages.organisationId, org),
          eq(messages.direction, "outbound"),
          inArray(messages.status, ["sent", "delivered"]),
          since ? gte(messages.createdAt, since) : sql`true`,
        ),
      ),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(meetings)
      .where(and(eq(meetings.organisationId, org), inArray(meetings.status, ["confirmed", "completed"]))),
    db
      .select({
        count: sql<number>`count(*)::int`,
        revenue: sql<number>`coalesce(sum(${deals.wonRevenue}),0)::int`,
      })
      .from(deals)
      .where(and(eq(deals.organisationId, org), eq(deals.stage, "won"))),
  ]);

  const creditsSpent = spendRows.reduce((sum, r) => sum + r.credits, 0);
  const contactsReached = contactedRows[0]?.total ?? 0;
  const meetingsBooked = meetingRows[0]?.total ?? 0;
  const dealsWon = wonRows[0]?.count ?? 0;

  const per = (denominator: number) =>
    denominator > 0 && creditsSpent > 0 ? Math.round((creditsSpent / denominator) * 10) / 10 : null;

  return {
    creditsSpent,
    spendByOperation: spendRows
      .map((r) => ({ operation: r.operation ?? "other", credits: r.credits, operations: r.operations }))
      .sort((a, b) => b.credits - a.credits),
    prospectsAdded: companyRows[0]?.total ?? 0,
    contactsReached,
    meetingsBooked,
    dealsWon,
    revenueWon: wonRows[0]?.revenue ?? 0,
    creditsPerContactReached: per(contactsReached),
    creditsPerMeeting: per(meetingsBooked),
    creditsPerWonDeal: per(dealsWon),
    note:
      "Costs are in credits, not money: the platform knows what a credit buys but not what it costs you, which depends on your plan. Multiply by your own rate.",
  };
}

/* -------------------------------------------------------------------------- */
/*  Segments                                                                  */
/* -------------------------------------------------------------------------- */

export interface SegmentRow {
  label: string;
  companies: number;
  deals: number;
  won: number;
  lost: number;
  revenue: number;
  winRate: Rate;
  averageScore: number | null;
}

/**
 * Which kinds of business actually convert, so the ideal customer profile can
 * be corrected from outcomes rather than from belief.
 */
export async function segmentPerformance(
  organisationId: string,
  by: "industry" | "employeeBand" | "service" = "industry",
): Promise<{ rows: SegmentRow[]; dimension: string }> {
  const db = await getDb();

  const dimension =
    by === "industry"
      ? sql<string>`coalesce(${companies.industry}, 'Not recorded')`
      : by === "employeeBand"
        ? sql<string>`coalesce(${companies.employeeRange}, 'Not recorded')`
        : sql<string>`coalesce(${services.name}, 'No service recorded')`;

  const rows = await db
    .select({
      label: dimension,
      companies: sql<number>`count(distinct ${companies.id})::int`,
      deals: sql<number>`count(${deals.id})::int`,
      won: sql<number>`count(*) filter (where ${deals.stage} = 'won')::int`,
      lost: sql<number>`count(*) filter (where ${deals.stage} = 'lost')::int`,
      revenue: sql<number>`coalesce(sum(${deals.wonRevenue}) filter (where ${deals.stage} = 'won'), 0)::int`,
      averageScore: sql<number | null>`round(avg(${leadScores.score}))::int`,
    })
    .from(deals)
    .leftJoin(companies, eq(deals.companyId, companies.id))
    .leftJoin(services, eq(deals.serviceId, services.id))
    .leftJoin(leadScores, eq(leadScores.companyId, companies.id))
    .where(eq(deals.organisationId, organisationId))
    .groupBy(dimension)
    .orderBy(desc(sql`coalesce(sum(${deals.wonRevenue}) filter (where ${deals.stage} = 'won'), 0)`));

  return {
    dimension: by === "industry" ? "Industry" : by === "employeeBand" ? "Company size" : "Service",
    rows: rows.map((row) => ({
      ...row,
      winRate: rateOf(row.won, row.won + row.lost, "closed deals"),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/*  Targets                                                                   */
/* -------------------------------------------------------------------------- */

export async function currentTarget(organisationId: string) {
  const db = await getDb();
  const now = new Date();
  const rows = await db
    .select()
    .from(revenueTargets)
    .where(
      and(
        eq(revenueTargets.organisationId, organisationId),
        lte(revenueTargets.periodStart, now),
        gte(revenueTargets.periodEnd, now),
      ),
    )
    .orderBy(asc(revenueTargets.periodStart))
    .limit(1);

  if (!rows[0]) return undefined;

  const won = await db
    .select({ total: sql<number>`coalesce(sum(${deals.wonRevenue}),0)::int` })
    .from(deals)
    .where(
      and(
        eq(deals.organisationId, organisationId),
        eq(deals.stage, "won"),
        gte(deals.closedAt, rows[0].periodStart),
        lte(deals.closedAt, rows[0].periodEnd),
      ),
    );

  const achieved = won[0]?.total ?? 0;
  const elapsed = (Date.now() - rows[0].periodStart.getTime()) /
    (rows[0].periodEnd.getTime() - rows[0].periodStart.getTime());

  return {
    ...rows[0],
    achieved,
    shareOfTarget: rows[0].amount > 0 ? achieved / rows[0].amount : 0,
    shareOfPeriodElapsed: Math.max(0, Math.min(1, elapsed)),
  };
}
