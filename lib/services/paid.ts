import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  adAccounts,
  adCampaigns,
  adConversions,
  adCreatives,
  adSpend,
  clients,
  companies,
  creativeResults,
  deals,
} from "@/lib/db/schema";
import { runTest, type Arm, type TestResult } from "@/lib/paid/significance";

/**
 * Paid Advertising.
 *
 * Budget pacing is projected from what has actually been spent, never from
 * the budget divided by the days. A campaign that has not started spending
 * is behind, not on track, and a campaign with no spend recorded has no
 * spend rather than its budget's worth.
 */

export function pounds(pence: number): number {
  return pence / 100;
}

/* -------------------------------------------------------------------------- */
/*  Pacing                                                                    */
/* -------------------------------------------------------------------------- */

export interface Pacing {
  campaignId: string;
  name: string;
  state: string;
  budget: number;
  spent: number;
  /** Null before the campaign starts. */
  shareOfBudgetSpent: number | null;
  shareOfRunElapsed: number | null;
  daysElapsed: number;
  daysTotal: number | null;
  /** Spend per day so far, from recorded days only. */
  averageDailySpend: number | null;
  /** What the run would cost at the current rate. Null without a fixed end. */
  projectedTotal: number | null;
  projectedOverspend: number | null;
  /** Days of recorded spend behind the projection. */
  daysOfData: number;
  verdict: string;
  /** Set where every figure came from a person rather than a platform. */
  allEnteredByHand: boolean;
}

/**
 * How a campaign is tracking against its budget.
 *
 * The projection uses the mean of the days that actually have spend recorded
 * rather than the whole elapsed period, because a gap in the records is
 * missing data, not a day of zero spend — and treating it as zero would
 * flatter the projection exactly when someone is about to rely on it.
 */
export function pace(options: {
  campaign: { id: string; name: string; state: string; budget: number; startsOn: Date; endsOn: Date | null };
  days: { day: Date; spend: number; source: string }[];
  now?: Date;
}): Pacing {
  const now = options.now ?? new Date();
  const { campaign } = options;
  const spent = options.days.reduce((t, d) => t + d.spend, 0);
  const daysOfData = options.days.filter((d) => d.spend > 0).length;

  const started = campaign.startsOn <= now;
  const msElapsed = now.getTime() - campaign.startsOn.getTime();
  const daysElapsed = started ? Math.max(0, Math.floor(msElapsed / 86_400_000)) : 0;
  const daysTotal = campaign.endsOn
    ? Math.max(1, Math.ceil((campaign.endsOn.getTime() - campaign.startsOn.getTime()) / 86_400_000))
    : null;

  const shareOfBudgetSpent = campaign.budget > 0 ? spent / campaign.budget : null;
  const shareOfRunElapsed =
    daysTotal === null ? null : Math.max(0, Math.min(1, daysElapsed / daysTotal));

  const averageDailySpend = daysOfData > 0 ? Math.round(spent / daysOfData) : null;
  const projectedTotal =
    averageDailySpend !== null && daysTotal !== null ? averageDailySpend * daysTotal : null;
  const projectedOverspend =
    projectedTotal !== null ? Math.max(0, projectedTotal - campaign.budget) : null;

  const allEnteredByHand = options.days.length > 0 && options.days.every((d) => d.source === "entered_by_hand");

  let verdict: string;
  if (!started) {
    verdict = "Has not started yet.";
  } else if (daysOfData === 0) {
    verdict =
      "No spend has been recorded. That is not the same as no spend: if the campaign is live, the figures have not been entered.";
  } else if (projectedTotal === null) {
    verdict = `Spending about ${formatPence(averageDailySpend ?? 0)} on each day that has figures. With no end date there is nothing to project against.`;
  } else if (projectedOverspend && projectedOverspend > 0) {
    verdict = `At ${formatPence(averageDailySpend ?? 0)} a day this run would reach ${formatPence(projectedTotal)}, which is ${formatPence(projectedOverspend)} over the ${formatPence(campaign.budget)} budget. Projected from the ${daysOfData} ${daysOfData === 1 ? "day" : "days"} that have figures, not from the whole period.`;
  } else {
    verdict = `At ${formatPence(averageDailySpend ?? 0)} a day this run would reach ${formatPence(projectedTotal)}, within the ${formatPence(campaign.budget)} budget. Projected from ${daysOfData} ${daysOfData === 1 ? "day" : "days"} of figures.`;
  }

  return {
    campaignId: campaign.id,
    name: campaign.name,
    state: campaign.state,
    budget: campaign.budget,
    spent,
    shareOfBudgetSpent,
    shareOfRunElapsed,
    daysElapsed,
    daysTotal,
    averageDailySpend,
    projectedTotal,
    projectedOverspend,
    daysOfData,
    verdict,
    allEnteredByHand,
  };
}

function formatPence(pence: number): string {
  return `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/* -------------------------------------------------------------------------- */
/*  Efficiency                                                                */
/* -------------------------------------------------------------------------- */

export interface Efficiency {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  /** Null rather than zero or infinity where the denominator is absent. */
  clickRate: number | null;
  conversionRate: number | null;
  costPerClick: number | null;
  costPerConversion: number | null;
  /** Set when a figure is withheld, with the reason. */
  withheld: { what: string; why: string }[];
  /** True when spend figures came from more than one kind of source. */
  mixedSources: boolean;
  sources: string[];
}

/**
 * Rates and costs, each refused where its denominator is absent.
 *
 * Cost per conversion with no conversions is not "infinite" and not "£0": it
 * is unknown, and a dashboard that shows either will be read as a number.
 */
export function efficiency(rows: {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  source: string;
}[]): Efficiency {
  const spend = rows.reduce((t, r) => t + r.spend, 0);
  const impressions = rows.reduce((t, r) => t + r.impressions, 0);
  const clicks = rows.reduce((t, r) => t + r.clicks, 0);
  const conversions = rows.reduce((t, r) => t + r.conversions, 0);
  const sources = [...new Set(rows.map((r) => r.source))];
  const withheld: { what: string; why: string }[] = [];

  if (impressions === 0) {
    withheld.push({ what: "Click rate", why: "No impressions recorded, so there is nothing to divide by." });
  }
  if (clicks === 0) {
    withheld.push({
      what: "Conversion rate and cost per click",
      why: "No clicks recorded. A rate with no denominator is not zero, it is unknown.",
    });
  }
  if (conversions === 0) {
    withheld.push({
      what: "Cost per conversion",
      why:
        spend > 0
          ? "Money has been spent and nothing has converted yet, so there is no cost per conversion to state. That is worth knowing in itself."
          : "Nothing spent and nothing converted.",
    });
  }

  return {
    spend,
    impressions,
    clicks,
    conversions,
    clickRate: impressions > 0 ? clicks / impressions : null,
    conversionRate: clicks > 0 ? conversions / clicks : null,
    costPerClick: clicks > 0 ? Math.round(spend / clicks) : null,
    costPerConversion: conversions > 0 ? Math.round(spend / conversions) : null,
    withheld,
    mixedSources: sources.length > 1,
    sources,
  };
}

/* -------------------------------------------------------------------------- */
/*  Reading                                                                   */
/* -------------------------------------------------------------------------- */

export async function campaignList(organisationId: string) {
  const db = await getDb();
  return db
    .select({
      id: adCampaigns.id,
      name: adCampaigns.name,
      state: adCampaigns.state,
      objective: adCampaigns.objective,
      budget: adCampaigns.budget,
      startsOn: adCampaigns.startsOn,
      endsOn: adCampaigns.endsOn,
      maxCostPerConversion: adCampaigns.maxCostPerConversion,
      targetConversions: adCampaigns.targetConversions,
      platform: adAccounts.platform,
      accountName: adAccounts.name,
      isSynced: adAccounts.isSynced,
      clientName: companies.name,
      spent: sql<number>`(
        select coalesce(sum(s.spend), 0)::int from ad_spend s where s.campaign_id = ad_campaigns.id
      )`,
      conversions: sql<number>`(
        select coalesce(sum(s.conversions), 0)::int from ad_spend s where s.campaign_id = ad_campaigns.id
      )`,
      clicks: sql<number>`(
        select coalesce(sum(s.clicks), 0)::int from ad_spend s where s.campaign_id = ad_campaigns.id
      )`,
      creativeCount: sql<number>`(
        select count(*)::int from ad_creatives c where c.campaign_id = ad_campaigns.id and c.state <> 'retired'
      )`,
      daysOfData: sql<number>`(
        select count(*)::int from ad_spend s where s.campaign_id = ad_campaigns.id and s.spend > 0
      )`,
    })
    .from(adCampaigns)
    .innerJoin(adAccounts, eq(adCampaigns.accountId, adAccounts.id))
    .leftJoin(clients, eq(adCampaigns.clientId, clients.id))
    .leftJoin(companies, eq(clients.companyId, companies.id))
    .where(eq(adCampaigns.organisationId, organisationId))
    .orderBy(desc(adCampaigns.state), asc(adCampaigns.name));
}

export async function campaignDetail(organisationId: string, campaignId: string) {
  const db = await getDb();
  const [row] = await db
    .select({
      campaign: adCampaigns,
      account: adAccounts,
      clientName: companies.name,
    })
    .from(adCampaigns)
    .innerJoin(adAccounts, eq(adCampaigns.accountId, adAccounts.id))
    .leftJoin(clients, eq(adCampaigns.clientId, clients.id))
    .leftJoin(companies, eq(clients.companyId, companies.id))
    .where(and(eq(adCampaigns.organisationId, organisationId), eq(adCampaigns.id, campaignId)))
    .limit(1);
  if (!row) return undefined;

  const [spendRows, creatives, conversions] = await Promise.all([
    db.select().from(adSpend).where(eq(adSpend.campaignId, campaignId)).orderBy(asc(adSpend.day)),
    db.select().from(adCreatives).where(eq(adCreatives.campaignId, campaignId)).orderBy(asc(adCreatives.label)),
    db
      .select({ conversion: adConversions, dealName: deals.name, dealValue: deals.value, dealStage: deals.stage })
      .from(adConversions)
      .leftJoin(deals, eq(adConversions.dealId, deals.id))
      .where(eq(adConversions.campaignId, campaignId)),
  ]);

  const results = creatives.length
    ? await db
        .select()
        .from(creativeResults)
        .where(
          inArray(
            creativeResults.creativeId,
            creatives.map((c) => c.id),
          ),
        )
    : [];

  return {
    ...row,
    spendRows,
    creatives,
    results,
    conversions,
    pacing: pace({ campaign: row.campaign, days: spendRows }),
    efficiency: efficiency(spendRows),
  };
}

/**
 * The creative test for a campaign, on whichever metric has the data.
 *
 * Conversion rate is the question people actually care about, but clicks are
 * usually the only arm with enough events to test, so both are offered and
 * each says for itself whether it can be read.
 */
export function creativeTests(
  creatives: { id: string; label: string; state: string }[],
  results: { creativeId: string; impressions: number; clicks: number; conversions: number; spend: number }[],
  confidence = 0.95,
): { clicks: TestResult; conversions: TestResult; totals: Map<string, { impressions: number; clicks: number; conversions: number; spend: number }> } {
  const totals = new Map<string, { impressions: number; clicks: number; conversions: number; spend: number }>();
  for (const c of creatives) totals.set(c.id, { impressions: 0, clicks: 0, conversions: 0, spend: 0 });
  for (const r of results) {
    const entry = totals.get(r.creativeId);
    if (!entry) continue;
    entry.impressions += r.impressions;
    entry.clicks += r.clicks;
    entry.conversions += r.conversions;
    entry.spend += r.spend;
  }

  const testable = creatives.filter((c) => c.state !== "draft");
  const clickArms: Arm[] = testable.map((c) => ({
    label: c.label,
    trials: totals.get(c.id)?.impressions ?? 0,
    successes: totals.get(c.id)?.clicks ?? 0,
  }));
  const conversionArms: Arm[] = testable.map((c) => ({
    label: c.label,
    trials: totals.get(c.id)?.clicks ?? 0,
    successes: totals.get(c.id)?.conversions ?? 0,
  }));

  return {
    clicks: runTest(clickArms, "click_rate", confidence),
    conversions: runTest(conversionArms, "conversion_rate", confidence),
    totals,
  };
}

/**
 * Spend against what it produced in the pipeline.
 *
 * Only deals somebody explicitly tied to a campaign are counted. The platform
 * has no click tracking that reaches a CRM record, and inferring the link
 * would put a fabricated number beside a budget decision.
 */
export async function spendToPipeline(options: {
  organisationId: string;
  from?: Date;
  to?: Date;
}) {
  const db = await getDb();
  const campaigns = await campaignList(options.organisationId);

  const linked = await db
    .select({
      campaignId: adConversions.campaignId,
      basis: adConversions.basis,
      dealId: adConversions.dealId,
      stage: deals.stage,
      value: deals.value,
      wonRevenue: deals.wonRevenue,
    })
    .from(adConversions)
    .leftJoin(deals, eq(adConversions.dealId, deals.id))
    .where(
      and(
        eq(adConversions.organisationId, options.organisationId),
        options.from ? gte(adConversions.createdAt, options.from) : sql`true`,
        options.to ? lte(adConversions.createdAt, options.to) : sql`true`,
      ),
    );

  const byCampaign = new Map<string, typeof linked>();
  for (const row of linked) {
    const list = byCampaign.get(row.campaignId) ?? [];
    list.push(row);
    byCampaign.set(row.campaignId, list);
  }

  const rows = campaigns.map((c) => {
    const theirs = byCampaign.get(c.id) ?? [];
    const won = theirs.filter((t) => t.stage === "won");
    const open = theirs.filter((t) => t.stage && t.stage !== "won" && t.stage !== "lost");
    const revenue = won.reduce((t, w) => t + (w.wonRevenue ?? w.value ?? 0), 0);
    return {
      campaignId: c.id,
      name: c.name,
      platform: c.platform,
      spent: Number(c.spent ?? 0),
      linkedDeals: theirs.length,
      wonDeals: won.length,
      openDeals: open.length,
      /* Pence of deal value against pence of spend; both in the same unit. */
      revenue: revenue * 100,
      returnRatio: Number(c.spent ?? 0) > 0 && revenue > 0 ? (revenue * 100) / Number(c.spent) : null,
    };
  });

  const totalSpend = rows.reduce((t, r) => t + r.spent, 0);
  const attributed = rows.reduce((t, r) => t + r.linkedDeals, 0);

  return {
    rows,
    totalSpend,
    attributed,
    note:
      "Only deals somebody tied to a campaign by hand are counted here. There is no click tracking between an ad and a CRM record, " +
      "so an unlinked deal is unlinked rather than quietly assigned to whichever campaign was running at the time.",
  };
}

export const PLATFORM_LABELS: Record<string, string> = {
  google_ads: "Google Ads",
  meta: "Meta",
  linkedin: "LinkedIn",
  microsoft: "Microsoft",
  other: "Other",
};

export const OBJECTIVE_LABELS: Record<string, string> = {
  awareness: "Awareness",
  traffic: "Traffic",
  leads: "Leads",
  sales: "Sales",
  retargeting: "Retargeting",
};
