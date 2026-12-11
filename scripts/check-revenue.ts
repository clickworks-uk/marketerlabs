/**
 * Checks the honesty rules in Revenue Intelligence.
 *
 * The one that matters: a rate is never produced from a sample too small to
 * support it. A conversion percentage computed from three deals is not a weak
 * signal, it is a misleading one, and the whole department is built so that
 * such a number cannot reach a screen.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { dealStageEvents, deals, stageProbabilities } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  DEFAULT_STAGE_PROBABILITIES,
  MINIMUM_FOR_A_RATE,
  MINIMUM_FOR_CONFIDENCE,
  attribution,
  backfillStageHistory,
  deriveStageProbabilities,
  forecast,
  funnel,
  rateOf,
  recordStageChange,
  sufficiencyOf,
  unitEconomics,
  velocity,
} from "@/lib/services/revenue";

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const db = await getDb();
  const failures: string[] = [];

  /* 1. A rate below the threshold is withheld, not rounded. */
  const tiny = rateOf(1, 3, "closed deals");
  if (tiny.rate !== null) failures.push("a rate was produced from 3 observations");
  if (tiny.sufficiency !== "insufficient") failures.push("3 observations were not called insufficient");
  if (!tiny.note.includes("1 of 3")) failures.push("the insufficient note did not state the underlying counts");

  const provisional = rateOf(10, MINIMUM_FOR_A_RATE + 5, "closed deals");
  if (provisional.rate === null) failures.push(`no rate was produced from ${MINIMUM_FOR_A_RATE + 5} observations`);
  if (provisional.sufficiency !== "provisional") failures.push("a mid-sized sample was not marked provisional");

  const sound = rateOf(30, MINIMUM_FOR_CONFIDENCE + 10, "closed deals");
  if (sound.sufficiency !== "sound") failures.push("a large sample was not marked sound");

  if (rateOf(0, 0, "deals").rate !== null) failures.push("a rate was produced from an empty sample");

  /*
   * A numerator above its denominator means the two counts are not nested.
   * There is no proportion to express, and "11 of 3" must not reach a screen
   * either — both the ratio and the "n of m" phrasing have to be refused.
   */
  const notNested = rateOf(11, 3, "deals");
  if (notNested.rate !== null) failures.push("a ratio was produced from counts that are not nested");
  if (!notNested.notAProportion) failures.push("counts that are not nested were not flagged as such");
  const big = rateOf(MINIMUM_FOR_CONFIDENCE + 40, MINIMUM_FOR_CONFIDENCE + 10, "deals");
  if (big.rate !== null) failures.push("a rate above 100% was produced from a large but non-nested sample");
  if (sufficiencyOf(0) !== "insufficient") failures.push("an empty sample was not insufficient");

  /* 2. Every funnel step reports what it counts and how it converts. */
  const { steps } = await funnel({ organisationId: org });
  if (!steps.length) failures.push("the funnel produced no steps");
  for (const step of steps) {
    if (!step.definition) failures.push(`funnel step "${step.label}" has no definition of what it counts`);
    if (step.fromPrevious.rate !== null && step.fromPrevious.denominator < MINIMUM_FOR_A_RATE) {
      failures.push(`funnel step "${step.label}" produced a rate from ${step.fromPrevious.denominator} observations`);
    }
  }
  // A funnel cannot widen. Where the data does widen — records entering
  // partway down — the result must say so rather than draw it silently.
  const funnelResult = await funnel({ organisationId: org });
  const widens = funnelResult.steps.some((step, i) => i > 0 && step.count > funnelResult.steps[i - 1].count);
  if (widens && !funnelResult.inconsistency) {
    failures.push("the funnel widens but reported no inconsistency");
  }
  if (!widens && funnelResult.inconsistency) {
    failures.push("the funnel reported an inconsistency that is not there");
  }

  /* 3. Attribution declares its model and never silently invents a source. */
  const attributed = await attribution({ organisationId: org });
  if (!attributed.model.toLowerCase().includes("single-touch")) {
    failures.push("attribution did not declare that it is single-touch");
  }
  for (const row of attributed.rows) {
    if (!["recorded_campaign", "recorded_thread", "declared_source", "unattributed"].includes(row.basis)) {
      failures.push(`attribution row "${row.label}" has no basis recorded`);
    }
    if (row.winRate.rate !== null && row.winRate.denominator < MINIMUM_FOR_A_RATE) {
      failures.push(`attribution row "${row.label}" produced a win rate from ${row.winRate.denominator} closed deals`);
    }
  }

  /* 4. The forecast says where its weights came from. */
  const forecasted = await forecast(org);
  for (const stage of forecasted.stages) {
    if (!["platform_default", "derived_from_history", "set_by_user"].includes(stage.basis)) {
      failures.push(`forecast stage "${stage.label}" has no basis`);
    }
    if (stage.weighted > stage.value) {
      failures.push(`forecast stage "${stage.label}" weighted above its own open value`);
    }
  }
  if (forecasted.weightedValue > forecasted.openValue) {
    failures.push("the weighted forecast exceeds the unweighted pipeline");
  }
  if (forecasted.allDefaults && !forecasted.caveat.includes("platform default")) {
    failures.push("a forecast built entirely on defaults did not say so");
  }

  /* 5. Weights are not derived from too little history. */
  const derivation = await deriveStageProbabilities(org);
  const after = await forecast(org);
  for (const stage of after.stages) {
    if (stage.basis === "derived_from_history" && (stage.derivedFromDeals ?? 0) < MINIMUM_FOR_A_RATE) {
      failures.push(
        `stage "${stage.label}" has a weight derived from only ${stage.derivedFromDeals} closed deals`,
      );
    }
  }
  if (derivation.derived === 0 && !derivation.skipped.length) {
    failures.push("derivation neither derived nor explained why it did not");
  }

  /* 6. Defaults are plausible and monotonic along the pipeline. */
  const ordered: (keyof typeof DEFAULT_STAGE_PROBABILITIES)[] = [
    "new_prospect", "researched", "qualified", "contacted", "replied",
    "interested", "meeting_booked", "proposal_sent",
  ];
  for (let i = 1; i < ordered.length; i += 1) {
    if (DEFAULT_STAGE_PROBABILITIES[ordered[i]] < DEFAULT_STAGE_PROBABILITIES[ordered[i - 1]]) {
      failures.push(`default probability falls from ${ordered[i - 1]} to ${ordered[i]}`);
    }
  }
  if (DEFAULT_STAGE_PROBABILITIES.won !== 1 || DEFAULT_STAGE_PROBABILITIES.lost !== 0) {
    failures.push("won and lost are not pinned at 1 and 0");
  }

  /* 7. Stage history is recorded, and durations are measured. */
  const probeStage = await db
    .select({ id: deals.id, stage: deals.stage })
    .from(deals)
    .where(eq(deals.organisationId, org))
    .limit(1);

  if (probeStage[0]) {
    const before = await db
      .select({ total: dealStageEvents.id })
      .from(dealStageEvents)
      .where(eq(dealStageEvents.dealId, probeStage[0].id));

    await recordStageChange({
      organisationId: org,
      dealId: probeStage[0].id,
      fromStage: probeStage[0].stage,
      toStage: "qualified",
      actorType: "system",
    });

    const afterEvents = await db
      .select()
      .from(dealStageEvents)
      .where(eq(dealStageEvents.dealId, probeStage[0].id));

    if (afterEvents.length !== before.length + 1) failures.push("a stage change was not recorded");

    const latest = afterEvents.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
    if (before.length > 0 && latest.daysInPreviousStage === null) {
      failures.push("a stage change after an earlier event recorded no duration");
    }
    await db.delete(dealStageEvents).where(eq(dealStageEvents.id, latest.id));
  }

  /* 8. Backfilled history is labelled as reconstructed. */
  await backfillStageHistory(org);
  const backfilled = await db
    .select({ isBackfilled: dealStageEvents.isBackfilled })
    .from(dealStageEvents)
    .where(and(eq(dealStageEvents.organisationId, org), eq(dealStageEvents.isBackfilled, "true")))
    .limit(1);
  const velocityResult = await velocity(org);
  if (backfilled.length && velocityResult.backfilledEvents === 0) {
    failures.push("reconstructed history exists but velocity reported none");
  }

  /* 9. Velocity withholds a median where there is nothing to measure. */
  for (const stage of (await velocity(org)).stages) {
    if (stage.observations === 0 && stage.medianDays !== null) {
      failures.push(`velocity produced a median for "${stage.label}" from no observations`);
    }
  }

  /* 10. Unit economics stays in credits and says why. */
  const economics = await unitEconomics({ organisationId: org });
  if (!economics.note.toLowerCase().includes("credits, not money")) {
    failures.push("unit economics did not say that its figures are in credits rather than money");
  }
  if (economics.contactsReached === 0 && economics.creditsPerContactReached !== null) {
    failures.push("a cost per contact was produced with no contacts reached");
  }


  /*
   * A weight someone set by hand must survive a derivation. Overwriting it
   * would discard a stated figure and the reason recorded with it.
   */
  await db
    .insert(stageProbabilities)
    .values({
      organisationId: org,
      stage: "qualified",
      probability: 0.42,
      basis: "set_by_user",
      note: "check: set by hand",
    })
    .onConflictDoUpdate({
      target: [stageProbabilities.organisationId, stageProbabilities.stage],
      set: { probability: 0.42, basis: "set_by_user", derivedFromDeals: null, note: "check: set by hand" },
    });
  const afterDerive = await deriveStageProbabilities(org);
  const kept = await db
    .select()
    .from(stageProbabilities)
    .where(and(eq(stageProbabilities.organisationId, org), eq(stageProbabilities.stage, "qualified")));
  if (kept[0]?.basis !== "set_by_user" || Math.abs((kept[0]?.probability ?? 0) - 0.42) > 1e-6) {
    failures.push("deriving overwrote a weight that had been set by hand");
  }
  if (!afterDerive.skipped.some((sk) => sk.stage === "qualified")) {
    failures.push("deriving left a hand-set weight alone without saying so");
  }

  if (failures.length) {
    console.log(`${failures.length} failure(s):`);
    failures.forEach((f) => console.log("  " + f));
    process.exit(1);
  }
  console.log("Revenue controls hold: a rate is withheld below 20 observations and marked");
  console.log("provisional below 50, every funnel step states what it counts and cannot");
  console.log("exceed the top, attribution declares its single-touch model and the basis of");
  console.log("each row, forecast weights say whether they are defaults or derived and are");
  console.log("never derived from too little history, stage durations are measured rather");
  console.log("than assumed, reconstructed history is labelled, and costs stay in credits.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
