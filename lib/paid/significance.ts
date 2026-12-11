/**
 * Whether a difference between two creatives is distinguishable from chance.
 *
 * Every other "sufficiency" rule in this product is a threshold: twenty
 * observations before a rate, fifty before it stops being provisional. Those
 * are honest heuristics, but a creative test deserves better, because the
 * decision it drives is switching off an ad, and the usual failure is
 * switching off the better one after a quiet Tuesday.
 *
 * So this computes a real two-proportion test. The answer is usually "not
 * yet", and it says how much more data would settle it, which is the thing
 * the person actually needs to know.
 *
 * Deliberately a plain z-test on two independent proportions with a pooled
 * standard error. It assumes each impression is independent, which is not
 * strictly true of ad delivery — platforms optimise who sees what — so the
 * caveat is carried in the result rather than left for the reader to supply.
 */

export interface Arm {
  label: string;
  /** Trials: impressions for a click-rate test, clicks for a conversion test. */
  trials: number;
  /** Successes: clicks, or conversions. */
  successes: number;
}

export interface Comparison {
  a: Arm;
  b: Arm;
  rateA: number | null;
  rateB: number | null;
  /** Percentage-point difference, b minus a. Null when either rate is unknown. */
  differencePoints: number | null;
  /** Two-sided p-value, null when the test cannot be run. */
  pValue: number | null;
  significant: boolean;
  confidence: number;
  /** The leader, only when the difference is significant. */
  winner?: string;
  /** Plain-language account, including why not, when not. */
  verdict: string;
  /**
   * Roughly how many more trials per arm would be needed to detect a
   * difference of the size currently observed. Null when there is nothing to
   * extrapolate from.
   */
  trialsNeededPerArm: number | null;
}

/** Normal cumulative distribution, via the error function. */
function normalCdf(z: number): number {
  /* Abramowitz and Stegun 7.1.26, good to about 1.5e-7. */
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

/** Two-sided p-value for a z statistic. */
export function twoSidedP(z: number): number {
  return 2 * (1 - normalCdf(Math.abs(z)));
}

/**
 * The normal quantile, for the sample-size estimate.
 * Acklam's rational approximation; ample for a planning figure.
 */
function normalQuantile(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pLow) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * Trials per arm needed to detect the observed difference, at the given
 * confidence and 80% power. A planning figure, not a promise.
 */
export function trialsNeeded(p1: number, p2: number, confidence: number): number | null {
  const delta = Math.abs(p2 - p1);
  if (delta === 0) return null;
  const zAlpha = normalQuantile(1 - (1 - confidence) / 2);
  const zBeta = normalQuantile(0.8);
  const pBar = (p1 + p2) / 2;
  const n = ((zAlpha + zBeta) ** 2 * 2 * pBar * (1 - pBar)) / delta ** 2;
  return Number.isFinite(n) ? Math.ceil(n) : null;
}

/** The fewest successes in an arm before a comparison is attempted at all. */
export const MIN_SUCCESSES_PER_ARM = 5;

/**
 * Compares two arms.
 *
 * Refuses in three distinct situations, each with its own wording, because
 * "not enough data" covers three different problems with three different
 * remedies: no trials at all, too few successes for the normal approximation
 * to hold, and enough data but no distinguishable difference.
 */
export function compare(a: Arm, b: Arm, confidence = 0.95): Comparison {
  const base = { a, b, confidence };

  if (a.trials === 0 || b.trials === 0) {
    return {
      ...base,
      rateA: a.trials ? a.successes / a.trials : null,
      rateB: b.trials ? b.successes / b.trials : null,
      differencePoints: null,
      pValue: null,
      significant: false,
      verdict: `One of these has had no exposure at all, so there is nothing to compare. ${a.trials === 0 ? a.label : b.label} has had no trials.`,
      trialsNeededPerArm: null,
    };
  }

  const rateA = a.successes / a.trials;
  const rateB = b.successes / b.trials;
  const differencePoints = (rateB - rateA) * 100;

  /*
   * The normal approximation needs a handful of successes in each arm. Below
   * that the p-value is not merely uncertain, it is the wrong calculation, so
   * none is offered rather than one being offered with a caveat.
   */
  if (a.successes < MIN_SUCCESSES_PER_ARM || b.successes < MIN_SUCCESSES_PER_ARM) {
    const needed = trialsNeeded(rateA, rateB, confidence);
    return {
      ...base,
      rateA,
      rateB,
      differencePoints,
      pValue: null,
      significant: false,
      verdict:
        `Too few results to test: this needs at least ${MIN_SUCCESSES_PER_ARM} in each arm and has ` +
        `${a.successes} and ${b.successes}. The gap you can see may be real, but below this the arithmetic for a p-value does not hold, so none is given.`,
      trialsNeededPerArm: needed,
    };
  }

  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const standardError = Math.sqrt(pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials));
  if (standardError === 0) {
    return {
      ...base,
      rateA,
      rateB,
      differencePoints,
      pValue: null,
      significant: false,
      verdict: "Both arms performed identically, so there is nothing to separate them.",
      trialsNeededPerArm: null,
    };
  }

  const z = (rateB - rateA) / standardError;
  const pValue = twoSidedP(z);
  const significant = pValue < 1 - confidence;
  const needed = trialsNeeded(rateA, rateB, confidence);

  if (significant) {
    const winner = rateB > rateA ? b : a;
    return {
      ...base,
      rateA,
      rateB,
      differencePoints,
      pValue,
      significant: true,
      winner: winner.label,
      verdict:
        `${winner.label} is ahead by ${Math.abs(differencePoints).toFixed(2)} percentage points, and at ` +
        `${Math.round(confidence * 100)}% confidence that gap is unlikely to be chance (p = ${pValue.toFixed(3)}). ` +
        `Note that ad platforms choose who sees which variant, so this says the two groups differed, not that the creative alone caused it.`,
      trialsNeededPerArm: needed,
    };
  }

  return {
    ...base,
    rateA,
    rateB,
    differencePoints,
    pValue,
    significant: false,
    verdict:
      `No clear difference yet (p = ${pValue.toFixed(3)}, which is above the ${(1 - confidence).toFixed(2)} needed at ` +
      `${Math.round(confidence * 100)}% confidence). ${
        needed
          ? `At the gap currently showing, around ${needed.toLocaleString("en-GB")} trials per arm would be needed to settle it.`
          : "The two are performing the same."
      } Switching one off now would be a coin toss.`,
    trialsNeededPerArm: needed,
  };
}

export interface TestResult {
  metric: "click_rate" | "conversion_rate";
  comparisons: Comparison[];
  /** Named only when exactly one creative beats every other it was tested against. */
  winner?: string;
  summary: string;
}

/**
 * Runs the comparison across every pair in a test.
 *
 * A winner is declared only when one variant beats all of the others. With
 * three or more arms the chance of a false positive rises with the number of
 * comparisons, and that is said rather than silently accepted.
 */
export function runTest(
  arms: Arm[],
  metric: "click_rate" | "conversion_rate",
  confidence = 0.95,
): TestResult {
  if (arms.length < 2) {
    return {
      metric,
      comparisons: [],
      summary: "A test needs at least two variants. With one there is nothing to compare it against.",
    };
  }

  const comparisons: Comparison[] = [];
  for (let i = 0; i < arms.length; i += 1) {
    for (let j = i + 1; j < arms.length; j += 1) {
      comparisons.push(compare(arms[i], arms[j], confidence));
    }
  }

  const beats = new Map<string, number>();
  for (const c of comparisons) {
    if (c.winner) beats.set(c.winner, (beats.get(c.winner) ?? 0) + 1);
  }
  const clearWinner = [...beats.entries()].find(([, wins]) => wins === arms.length - 1);

  const multipleComparisons =
    comparisons.length > 1
      ? ` With ${arms.length} variants there are ${comparisons.length} comparisons, and running several at once makes a chance result more likely; treat a single narrow win here with more caution than a straight head to head.`
      : "";

  if (clearWinner) {
    return {
      metric,
      comparisons,
      winner: clearWinner[0],
      summary: `${clearWinner[0]} beat every other variant at ${Math.round(confidence * 100)}% confidence.${multipleComparisons}`,
    };
  }

  const anyTestable = comparisons.some((c) => c.pValue !== null);
  return {
    metric,
    comparisons,
    summary: anyTestable
      ? `No variant has separated itself from the others at ${Math.round(confidence * 100)}% confidence. Leaving the test running is the correct action.${multipleComparisons}`
      : `Not enough results yet to test any pair. The differences on screen are real counts, but they cannot yet be told apart from chance.`,
  };
}
