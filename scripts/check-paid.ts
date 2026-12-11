/**
 * Checks the controls Paid Advertising exists to enforce.
 *
 * The central one: a creative test is never called before the data can carry
 * the decision. The arithmetic is checked against known values rather than
 * against itself, because a significance test that is subtly wrong is worse
 * than none — it is wrong with authority.
 */
import { MIN_SUCCESSES_PER_ARM, compare, runTest, trialsNeeded, twoSidedP } from "@/lib/paid/significance";
import { efficiency, pace } from "@/lib/services/paid";

const DAY = 86_400_000;

async function main() {
  const failures: string[] = [];

  /* 1. The normal tail matches published values. */
  const tails: [number, number][] = [
    [0, 1],
    [1.959964, 0.05],
    [1.644854, 0.1],
    [2.575829, 0.01],
    [3, 0.0027],
  ];
  for (const [z, expected] of tails) {
    const got = twoSidedP(z);
    if (Math.abs(got - expected) > 0.001) {
      failures.push(`two-sided p for z=${z} came out ${got.toFixed(5)}, expected about ${expected}`);
    }
  }

  /*
   * 2. A worked two-proportion case. 200/1000 against 250/1000 gives
   * z = 0.05 / sqrt(0.225 * 0.775 * (2/1000)) = 2.679, p = 0.0074.
   */
  const worked = compare(
    { label: "A", trials: 1000, successes: 200 },
    { label: "B", trials: 1000, successes: 250 },
  );
  if (worked.pValue === null || Math.abs(worked.pValue - 0.0074) > 0.0005) {
    failures.push(`the worked case gave p=${worked.pValue}, expected about 0.0074`);
  }
  if (!worked.significant || worked.winner !== "B") {
    failures.push("a clearly better variant was not identified");
  }
  if (!/platforms choose who sees/i.test(worked.verdict)) {
    failures.push("a significant result did not carry the caveat about platform delivery");
  }

  /* 3. A difference too small to call is not called. */
  const tooClose = compare(
    { label: "A", trials: 1000, successes: 100 },
    { label: "B", trials: 1000, successes: 105 },
  );
  if (tooClose.significant) failures.push("a 0.5 point difference over 1000 trials was called significant");
  if (tooClose.winner) failures.push("a winner was named without significance");
  if (!tooClose.trialsNeededPerArm || tooClose.trialsNeededPerArm < 1000) {
    failures.push("no useful sample-size estimate was given for an undecided test");
  }
  if (!/coin toss|No clear difference/i.test(tooClose.verdict)) {
    failures.push("an undecided test did not say plainly that it is undecided");
  }

  /* 4. Below the minimum successes, no p-value is produced at all. */
  const sparse = compare(
    { label: "A", trials: 100, successes: 2 },
    { label: "B", trials: 100, successes: 9 },
  );
  if (sparse.pValue !== null) {
    failures.push("a p-value was produced below the minimum successes per arm, where the approximation does not hold");
  }
  if (sparse.significant) failures.push("a sparse comparison was called significant");
  if (!sparse.verdict.includes(String(MIN_SUCCESSES_PER_ARM))) {
    failures.push("the sparse-data refusal did not state the threshold");
  }

  /* 5. No exposure at all is its own case, not "no difference". */
  const unexposed = compare({ label: "A", trials: 0, successes: 0 }, { label: "B", trials: 500, successes: 50 });
  if (unexposed.pValue !== null) failures.push("a p-value was produced for an arm with no trials");
  if (!/no exposure/i.test(unexposed.verdict)) failures.push("an unexposed arm was not described as unexposed");

  /* 6. Sample size matches the textbook figure for 10% against 12%. */
  const n = trialsNeeded(0.1, 0.12, 0.95);
  if (!n || Math.abs(n - 3841) > 60) {
    failures.push(`sample size for 10% vs 12% came out ${n}, expected about 3841`);
  }

  /* 7. A multi-arm test warns that several comparisons raise the false-positive rate. */
  const three = runTest(
    [
      { label: "A", trials: 1000, successes: 100 },
      { label: "B", trials: 1000, successes: 150 },
      { label: "C", trials: 1000, successes: 102 },
    ],
    "click_rate",
  );
  if (!/comparisons/i.test(three.summary)) {
    failures.push("a three-arm test did not mention the multiple-comparisons problem");
  }
  /* B beats A and C, so it should be named. */
  if (three.winner !== "B") failures.push(`a variant that beat both others was not named: ${three.winner}`);

  /* A single variant is not a test. */
  const alone = runTest([{ label: "Only", trials: 500, successes: 50 }], "click_rate");
  if (alone.comparisons.length || alone.winner) failures.push("one variant produced a test result");

  /* 8. Pacing projects from days with figures, not from the whole period. */
  const start = new Date(Date.now() - 10 * DAY);
  const end = new Date(Date.now() + 10 * DAY);
  const pacing = pace({
    campaign: { id: "x", name: "Test", state: "live", budget: 100_000, startsOn: start, endsOn: end },
    /* Five days of £100 each. Half the run gone, half the budget spent. */
    days: Array.from({ length: 5 }, (_, i) => ({
      day: new Date(start.getTime() + i * DAY),
      spend: 10_000,
      source: "entered_by_hand",
    })),
  });
  if (pacing.spent !== 50_000) failures.push(`spend summed to ${pacing.spent}, expected 50000`);
  if (pacing.averageDailySpend !== 10_000) {
    failures.push(`average daily spend came out ${pacing.averageDailySpend}, expected 10000 from 5 days of figures`);
  }
  if (pacing.projectedTotal !== 200_000) {
    failures.push(`projection came out ${pacing.projectedTotal}, expected 200000 for a 20 day run`);
  }
  if (!pacing.projectedOverspend || pacing.projectedOverspend !== 100_000) {
    failures.push(`projected overspend came out ${pacing.projectedOverspend}, expected 100000`);
  }
  if (!pacing.allEnteredByHand) failures.push("spend entered by hand was not flagged as such");
  if (!/not from the whole period/i.test(pacing.verdict)) {
    failures.push("pacing did not say it projects from days with figures only");
  }

  /* A campaign with no spend recorded says so rather than reading as on track. */
  const noData = pace({
    campaign: { id: "y", name: "Quiet", state: "live", budget: 100_000, startsOn: start, endsOn: end },
    days: [],
  });
  if (noData.projectedTotal !== null) failures.push("a projection was made with no spend recorded");
  if (!/not the same as no spend/i.test(noData.verdict)) {
    failures.push("a campaign with no figures was not distinguished from one with no spend");
  }

  /* 9. Rates and costs are withheld where the denominator is absent. */
  const spentNothingBack = efficiency([
    { spend: 50_000, impressions: 10_000, clicks: 120, conversions: 0, source: "entered_by_hand" },
  ]);
  if (spentNothingBack.costPerConversion !== null) {
    failures.push("a cost per conversion was produced with no conversions");
  }
  if (!spentNothingBack.withheld.some((w) => /cost per conversion/i.test(w.what))) {
    failures.push("cost per conversion was absent without saying why");
  }
  if (spentNothingBack.clickRate === null) failures.push("a click rate was withheld despite having impressions");

  const nothingAtAll = efficiency([
    { spend: 0, impressions: 0, clicks: 0, conversions: 0, source: "entered_by_hand" },
  ]);
  if (nothingAtAll.clickRate !== null || nothingAtAll.costPerClick !== null) {
    failures.push("rates were produced from an empty campaign");
  }
  if (nothingAtAll.withheld.length < 2) failures.push("an empty campaign did not explain its blanks");

  /* Mixed sources are flagged rather than blended. */
  const mixed = efficiency([
    { spend: 1_000, impressions: 100, clicks: 10, conversions: 1, source: "entered_by_hand" },
    { spend: 1_000, impressions: 100, clicks: 10, conversions: 1, source: "platform_api" },
  ]);
  if (!mixed.mixedSources) failures.push("figures from two kinds of source were not flagged as mixed");

  if (failures.length) {
    console.error(`${failures.length} failure(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("Paid controls hold: the significance test matches published values for the");
  console.log("normal tail, a worked two-proportion case and a textbook sample size. A");
  console.log("difference too small to distinguish is not called, and the test says how much");
  console.log("more data would settle it; below five successes an arm gets no p-value at all,");
  console.log("because there the arithmetic does not hold. Pacing projects from the days that");
  console.log("have figures rather than the whole period, a campaign with no figures is not");
  console.log("read as on track, and every rate is withheld where its denominator is absent.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
