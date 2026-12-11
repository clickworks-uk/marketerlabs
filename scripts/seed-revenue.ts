/**
 * Seeds a closed-deal history so Revenue Intelligence has something to measure.
 *
 * Deliberately uneven. The screens' whole purpose is the difference between a
 * figure that rests on enough observations and one that does not, so this seed
 * produces both: enough closed deals overall to derive forecast weights for the
 * later stages, too few in the early stages to derive anything, and segments
 * that range from well-evidenced to a single deal. A seed where every number is
 * confident would demonstrate the opposite of what this department is for.
 *
 * Every company it writes is fictional and carries the same `sample_dataset`
 * provenance as the rest of the sample data, so the send engine continues to
 * refuse to email any of them.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  companies,
  dataPoints,
  dealStageEvents,
  deals,
  lossReasons,
  revenueTargets,
  services,
} from "@/lib/db/schema";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";

type PipelineStage = (typeof PIPELINE_STAGES)[number];
import { requireSession } from "@/lib/services/session";

const DAY = 86_400_000;

/** Industries weighted so one is well-evidenced and others are not. */
const INDUSTRIES: { industry: string; employeeRange: string; count: number }[] = [
  { industry: "Professional services", employeeRange: "11-50", count: 16 },
  { industry: "Construction", employeeRange: "11-50", count: 9 },
  { industry: "Manufacturing", employeeRange: "51-200", count: 6 },
  { industry: "Retail", employeeRange: "1-10", count: 3 },
  { industry: "Hospitality", employeeRange: "1-10", count: 2 },
];

const LOSS_REASONS: { label: string; isAddressable: "yes" | "no" | "unknown" }[] = [
  { label: "Went with a cheaper quote", isAddressable: "yes" },
  { label: "Budget pulled", isAddressable: "no" },
  { label: "Went quiet after the proposal", isAddressable: "yes" },
  { label: "Kept it in-house", isAddressable: "no" },
  { label: "Wrong fit — too small", isAddressable: "unknown" },
];

/**
 * A deterministic pseudo-random source.
 *
 * Seeded, so two runs of this script produce the same history and a figure on
 * screen can be checked against the seed rather than against a coin toss.
 */
function rng(seed: number) {
  // mulberry32. A textbook LCG is wrong here: its multiplier pushes the
  // product past 2^53, where a double silently drops low bits, and the stream
  // stops being uniform. Math.imul keeps every step in 32-bit integer range.
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export async function seedRevenue() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const existing = await db
    .select({ id: deals.id })
    .from(deals)
    .where(eq(deals.organisationId, org));
  if (existing.length > 5) {
    console.log(`${existing.length} deals already exist; nothing written.`);
    return;
  }

  const serviceRows = await db.select({ id: services.id }).from(services).where(eq(services.organisationId, org));
  const random = rng(20_261_210);

  await db
    .insert(lossReasons)
    .values(LOSS_REASONS.map((r) => ({ organisationId: org, ...r })))
    .onConflictDoNothing();

  /* A target for the quarter in progress. */
  const now = new Date();
  const quarter = Math.floor(now.getMonth() / 3);
  const periodStart = new Date(now.getFullYear(), quarter * 3, 1);
  const periodEnd = new Date(now.getFullYear(), quarter * 3 + 3, 0, 23, 59, 59);
  const label = `Q${quarter + 1} ${now.getFullYear()}`;
  const existingTarget = await db
    .select({ id: revenueTargets.id })
    .from(revenueTargets)
    .where(and(eq(revenueTargets.organisationId, org), eq(revenueTargets.label, label)));
  if (!existingTarget.length) {
    await db.insert(revenueTargets).values({
      organisationId: org,
      label,
      periodStart,
      periodEnd,
      amount: 120_000,
      currency: "GBP",
      ownerUserId: session.userId,
    });
  }

  /*
   * Stage order a deal walks through. Where a deal is lost, it is lost from
   * wherever it had reached — not all from one stage, because a pipeline where
   * every loss happens at the same point is not a pipeline anyone has.
   */
  const PATH: PipelineStage[] = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost");

  let created = 0;
  for (const band of INDUSTRIES) {
    for (let i = 0; i < band.count; i += 1) {
      const slug = `${band.industry.toLowerCase().replace(/[^a-z]+/g, "-")}-${i + 1}`;
      /*
       * Idempotent: the domain is the de-duplication key, so re-running this
       * script after an interrupted run reuses the company rather than failing
       * on the unique index.
       */
      const inserted = await db
        .insert(companies)
        .values({
          organisationId: org,
          name: `${band.industry} Example ${i + 1}`,
          domain: `${slug}.example`,
          industry: band.industry,
          employeeRange: band.employeeRange,
          country: "United Kingdom",
          sourceProvider: "sample_dataset",
        })
        .onConflictDoNothing()
        .returning({ id: companies.id });

      const company =
        inserted[0] ??
        (
          await db
            .select({ id: companies.id })
            .from(companies)
            .where(and(eq(companies.organisationId, org), eq(companies.domain, `${slug}.example`)))
            .limit(1)
        )[0];
      if (!company) throw new Error(`Could not create or find ${slug}.example`);

      /* Provenance, on the same terms as the rest of the sample data. */
      await db.insert(dataPoints).values({
        organisationId: org,
        entityType: "company",
        entityId: company.id,
        field: "name",
        value: `${band.industry} Example ${i + 1}`,
        provider: "sample_dataset",
        confidence: 0.3,
        usageRestrictions: { exportable: false, allowedForOutreach: false },
      });

      /* How far this deal got, and whether it closed. */
      const roll = random();
      const reached = Math.min(PATH.length - 1, 2 + Math.floor(random() * (PATH.length - 2)));
      const outcome: "won" | "lost" | "open" = roll < 0.3 ? "won" : roll < 0.78 ? "lost" : "open";
      const value = 4_000 + Math.round(random() * 26_000);

      const ageDays = 30 + Math.floor(random() * 300);
      const createdAt = new Date(now.getTime() - ageDays * DAY);

      const finalStage: PipelineStage = outcome === "open" ? PATH[reached] : outcome;
      const lostReason =
        outcome === "lost"
          ? // One in six losses is left blank on purpose: an uncategorised loss
            // is a real thing, and the screen must count it as one.
            random() < 0.17
            ? null
            : LOSS_REASONS[Math.floor(random() * LOSS_REASONS.length)].label
          : null;

      const closedAt = outcome === "open" ? null : new Date(createdAt.getTime() + (10 + random() * (ageDays - 10)) * DAY);
      const [deal] = await db
        .insert(deals)
        .values({
          organisationId: org,
          companyId: company.id,
          name: `${band.industry} Example ${i + 1} — website and search`,
          stage: finalStage,
          value,
          wonRevenue: outcome === "won" ? value : null,
          serviceId: serviceRows.length ? serviceRows[Math.floor(random() * serviceRows.length)].id : null,
          ownerUserId: session.userId,
          sourceKind: random() < 0.55 ? "outbound_campaign" : random() < 0.8 ? "referral" : "inbound",
          closedAt,
          lostReason,
          createdAt,
          stageChangedAt: closedAt ?? new Date(createdAt.getTime() + random() * ageDays * DAY),
        })
        .returning({ id: deals.id });

      /*
       * Observed stage history. Written as observations, not reconstruction:
       * these transitions have dates, so `isBackfilled` stays false and the
       * durations built from them are measurements.
       */
      const walk: PipelineStage[] = [...PATH.slice(0, reached + 1)];
      if (outcome !== "open") walk.push(outcome);

      let at = createdAt;
      let previous: PipelineStage | null = null;
      const span = ((closedAt ?? now).getTime() - createdAt.getTime()) / Math.max(1, walk.length - 1);
      for (const stage of walk) {
        const days = previous === null ? null : Math.round(((at.getTime() - createdAt.getTime()) / DAY) * 10) / 10;
        await db.insert(dealStageEvents).values({
          organisationId: org,
          dealId: deal.id,
          fromStage: previous,
          toStage: stage,
          daysInPreviousStage:
            previous === null ? null : Math.max(0.5, Math.round(((span * (0.5 + random())) / DAY) * 10) / 10),
          valueAtChange: value,
          changedByUserId: session.userId,
          actorType: "user",
          isBackfilled: "false",
          occurredAt: at,
        });
        void days;
        previous = stage;
        at = new Date(at.getTime() + span);
      }
      created += 1;
    }
  }

  const closed = await db.select({ stage: deals.stage }).from(deals).where(eq(deals.organisationId, org));
  const won = closed.filter((d) => d.stage === "won").length;
  const lost = closed.filter((d) => d.stage === "lost").length;
  console.log(
    `Seeded ${created} fictional companies and deals: ${won} won, ${lost} lost, ${closed.length - won - lost} open.`,
  );
  console.log(
    `${won + lost} closed deals — enough for this department to express some rates and still withhold others.`,
  );
}

if (process.argv[1]?.includes("seed-revenue")) {
  seedRevenue().then(() => process.exit(0));
}
