import { z } from "zod";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";
import { measureWriting, type VoiceAxis, type VoiceMeasurements } from "./voice";

/**
 * Brand consistency review.
 *
 * Checks a piece of copy against three things, in descending order of how
 * much harm getting them wrong does:
 *
 *   1. Claims the organisation cannot substantiate. An objective claim needs
 *      evidence before it is made; this is the check that keeps the platform
 *      from helping someone assert something they cannot back up.
 *   2. Terms the organisation has forbidden.
 *   3. Whether it sounds like them.
 */

export interface ReviewFinding {
  kind: "unsubstantiated_claim" | "prohibited_term" | "voice" | "readability" | "structure" | "good";
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  excerpt?: string;
  suggestion?: string;
}

export interface BrandReviewResult {
  voiceScore: number;
  findings: ReviewFinding[];
  measurements: VoiceMeasurements;
  engine: Engine;
}

export interface BrandReviewContext {
  /** Claims with evidence on file. These may be made. */
  substantiatedClaims: string[];
  /** Claims recorded but not yet substantiated. These may not. */
  unsubstantiatedClaims: string[];
  prohibitedTerms: string[];
  voiceAxes: VoiceAxis[];
  voiceMeasurements?: VoiceMeasurements;
  preferredTerms: string[];
  avoidedTerms: string[];
  companyName: string;
}

/**
 * Sentence patterns that assert something objective about the business.
 *
 * These are the shapes a claim takes, rather than a list of claims: a number,
 * a superlative, a guarantee, a credential. Anything matching has to be found
 * in the substantiated list or it is flagged.
 */
const CLAIM_SHAPES: { pattern: RegExp; what: string }[] = [
  { pattern: /\b\d+(?:,\d{3})*\+?\s+(?:clients?|customers?|businesses|companies|projects?|years?|sites?|websites?)\b/gi, what: "a countable claim" },
  { pattern: /\b(?:over|more than|up to|under|fewer than)\s+\d+[\d,]*\s*(?:%|clients?|customers?|businesses|years?|hours?|days?|weeks?)\b/gi, what: "a quantified claim" },
  // No trailing \b: "%" is not a word character, so a boundary after it never
  // matches and "40% increase" slipped through.
  { pattern: /\b\d+(?:\.\d+)?\s?%/g, what: "a percentage" },
  { pattern: /\b(?:the\s+)?(?:best|biggest|largest|fastest|cheapest|number one|no\.?\s?1|leading|top|premier|foremost)\b/gi, what: "a superlative" },
  { pattern: /\b(?:award[- ]winning|certified|accredited|approved|registered|qualified|licensed)\b/gi, what: "a credential" },
  { pattern: /\b(?:guarantee[ds]?|guaranteed|promise[ds]?|ensure[ds]?)\b/gi, what: "a guarantee" },
  { pattern: /\b(?:trusted by|chosen by|used by|rated)\b/gi, what: "a third-party endorsement" },
  { pattern: /\b(?:always|never|every|all)\s+(?:client|customer|project|time)s?\b/gi, what: "an absolute claim" },
];

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9%+ ]/g, " ").replace(/\s+/g, " ").trim();
}

/** The sentence a match sits in, so a finding can quote something readable. */
function sentenceAround(text: string, index: number): string {
  const before = text.lastIndexOf(".", index);
  const after = text.indexOf(".", index);
  return text
    .slice(before === -1 ? 0 : before + 1, after === -1 ? text.length : after + 1)
    .trim();
}

/**
 * Finds claim-shaped statements that are not on the substantiated list.
 *
 * Deliberately conservative about what counts as covered: a claim is treated
 * as substantiated only when a substantiated claim's wording actually appears
 * in the copy, not merely because it is similar.
 */
export function findUnsubstantiatedClaims(
  content: string,
  context: BrandReviewContext,
): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const normalisedContent = normalise(content);
  const covered = context.substantiatedClaims.map(normalise).filter(Boolean);
  const seen = new Set<string>();

  for (const { pattern, what } of CLAIM_SHAPES) {
    for (const match of content.matchAll(pattern)) {
      const phrase = match[0];
      const key = normalise(phrase);
      if (!key || seen.has(key)) continue;

      // Covered if a substantiated claim containing this phrase is itself
      // present in the copy — i.e. the writer used an approved form of words.
      const isCovered = covered.some(
        (claim) => claim.includes(key) && normalisedContent.includes(claim),
      );
      if (isCovered) continue;

      seen.add(key);
      const excerpt = sentenceAround(content, match.index ?? 0);

      // A claim recorded but not yet evidenced is worth naming specifically.
      const recordedButUnevidenced = context.unsubstantiatedClaims.find((claim) =>
        normalise(claim).includes(key),
      );

      findings.push({
        kind: "unsubstantiated_claim",
        severity: "critical",
        title: `${what.charAt(0).toUpperCase() + what.slice(1)} with no evidence on file: "${phrase}"`,
        detail: recordedButUnevidenced
          ? `This matches the claim "${recordedButUnevidenced}" in your library, which is recorded but has no substantiation. Add the evidence, or take the claim out of the copy.`
          : "Objective claims need evidence you hold before they are made. Either add it to the claims library with its substantiation, or remove it.",
        excerpt: excerpt.length > 240 ? `${excerpt.slice(0, 237)}…` : excerpt,
        suggestion: "Add this to the claims library with its evidence, or rewrite the sentence without the claim.",
      });
    }
  }

  return findings;
}

/** Terms the organisation has explicitly forbidden. */
export function findProhibitedTerms(content: string, context: BrandReviewContext): ReviewFinding[] {
  const lower = content.toLowerCase();
  return context.prohibitedTerms
    .filter((term) => term.trim() && lower.includes(term.toLowerCase()))
    .map((term) => ({
      kind: "prohibited_term" as const,
      severity: "critical" as const,
      title: `Uses wording you have forbidden: "${term}"`,
      detail: `"${term}" is on your prohibited list in the brand profile. Generated copy containing it is rejected outright; copy written by hand is flagged here.`,
      excerpt: sentenceAround(content, lower.indexOf(term.toLowerCase())),
      suggestion: "Rewrite without it.",
    }));
}

/** How far the copy sits from the organisation's measured voice. */
export function scoreVoice(
  content: string,
  context: BrandReviewContext,
): { score: number; findings: ReviewFinding[]; measurements: VoiceMeasurements } {
  const measurements = measureWriting([content]);
  const findings: ReviewFinding[] = [];
  const reference = context.voiceMeasurements;

  if (!reference) {
    return {
      score: 50,
      measurements,
      findings: [
        {
          kind: "voice",
          severity: "info",
          title: "No voice profile to compare against",
          detail:
            "Add a few samples of your own writing under Brand voice, and this check will compare new copy against how you actually write rather than against nothing.",
        },
      ],
    };
  }

  /* Each dimension contributes a penalty proportional to how far it strays. */
  let penalty = 0;

  const sentenceGap = Math.abs(measurements.averageSentenceWords - reference.averageSentenceWords);
  if (sentenceGap > 6) {
    penalty += Math.min(25, sentenceGap * 1.5);
    findings.push({
      kind: "voice",
      severity: sentenceGap > 12 ? "warning" : "info",
      title:
        measurements.averageSentenceWords > reference.averageSentenceWords
          ? "Sentences are longer than you usually write"
          : "Sentences are shorter than you usually write",
      detail: `This copy averages ${measurements.averageSentenceWords} words per sentence; your own writing averages ${reference.averageSentenceWords}.`,
      suggestion:
        measurements.averageSentenceWords > reference.averageSentenceWords
          ? "Break the longest sentences in two."
          : "A few of these could be joined up.",
    });
  }

  const readingGap = Math.abs(measurements.readingAgeApprox - reference.readingAgeApprox);
  if (readingGap > 2) {
    penalty += Math.min(20, readingGap * 3);
    findings.push({
      kind: "readability",
      severity: readingGap > 4 ? "warning" : "info",
      title:
        measurements.readingAgeApprox > reference.readingAgeApprox
          ? "Harder to read than your usual writing"
          : "Simpler than your usual writing",
      detail: `Reading age around ${measurements.readingAgeApprox}, against your usual ${reference.readingAgeApprox}.`,
    });
  }

  if (measurements.jargonTerms.length > reference.jargonTerms.length) {
    const extra = measurements.jargonTerms.filter((t) => !reference.jargonTerms.includes(t));
    if (extra.length) {
      penalty += Math.min(25, extra.length * 8);
      findings.push({
        kind: "voice",
        severity: "warning",
        title: `Stock business phrases you do not normally use: ${extra.slice(0, 4).join(", ")}`,
        detail:
          "These are the phrases that make cold outreach read as mass-produced. Your own writing does not use them.",
        suggestion: "Say the same thing in your own words.",
      });
    }
  }

  const avoided = context.avoidedTerms.filter((term) =>
    term.trim() ? content.toLowerCase().includes(term.toLowerCase()) : false,
  );
  if (avoided.length) {
    penalty += Math.min(15, avoided.length * 5);
    findings.push({
      kind: "voice",
      severity: "info",
      title: `Uses wording you tend to avoid: ${avoided.slice(0, 4).join(", ")}`,
      detail: "Flagged from your voice profile rather than your prohibited list, so this is a preference, not a rule.",
    });
  }

  if (measurements.exclamationsPer1000Words > reference.exclamationsPer1000Words + 3) {
    penalty += 10;
    findings.push({
      kind: "voice",
      severity: "info",
      title: "More exclamation marks than you usually use",
      detail: `${measurements.exclamationsPer1000Words} per 1,000 words, against your usual ${reference.exclamationsPer1000Words}.`,
    });
  }

  return { score: Math.max(0, Math.round(100 - penalty)), measurements, findings };
}

const reviewSchema = z.object({
  observations: z.array(
    z.object({
      kind: z.enum(["voice", "structure", "readability", "good"]),
      severity: z.enum(["info", "warning"]),
      title: z.string(),
      detail: z.string(),
      suggestion: z.string().optional(),
    }),
  ),
});

/**
 * Reviews a piece of copy against the brand.
 *
 * The claim and prohibited-term checks are mechanical and run first, because
 * they are the ones that must not depend on a model being reachable. The
 * model adds readable observations about structure and tone on top.
 */
export async function reviewAgainstBrand(
  content: string,
  context: BrandReviewContext,
): Promise<BrandReviewResult> {
  const claimFindings = findUnsubstantiatedClaims(content, context);
  const prohibitedFindings = findProhibitedTerms(content, context);
  const voice = scoreVoice(content, context);

  const findings = [...claimFindings, ...prohibitedFindings, ...voice.findings];

  if (!findings.some((f) => f.severity === "critical")) {
    findings.push({
      kind: "good",
      severity: "info",
      title: "No unsubstantiated claims and nothing on your prohibited list",
      detail: "Every claim-shaped statement in this copy is either covered by your claims library or absent.",
    });
  }

  const refined = await tryGenerateObject({
    schema: reviewSchema,
    fast: true,
    system: `
You review marketing copy against a business's own voice, for its own team.

${HONESTY_RULES}

- Claims and forbidden wording have already been checked mechanically. Do not repeat
  those findings; comment on structure, clarity and whether it sounds like them.
- You are given measurements of both this copy and their usual writing. Refer to them
  rather than to your impressions.
- Be specific and brief. "The second paragraph says the same thing as the first" is
  useful; "could be more engaging" is not.
- If the copy is good, say so once and stop.
`.trim(),
    prompt: `
Business: ${context.companyName}
Their voice: ${context.voiceAxes.map((a) => `${a.axis} ${a.value > 0.3 ? a.high : a.value < -0.3 ? a.low : "middling"}`).join("; ") || "not profiled"}
Their usual writing: ${context.voiceMeasurements ? `${context.voiceMeasurements.averageSentenceWords} words per sentence, reading age ${context.voiceMeasurements.readingAgeApprox}` : "not measured"}
This copy: ${voice.measurements.averageSentenceWords} words per sentence, reading age ${voice.measurements.readingAgeApprox}, ${voice.measurements.sampleWords} words
Words they use: ${context.preferredTerms.join(", ") || "not recorded"}
Words they avoid: ${context.avoidedTerms.join(", ") || "not recorded"}

Copy under review:
"""
${content.slice(0, 8000)}
"""
`.trim(),
  });

  if (refined) {
    findings.push(
      ...refined.observations.map(
        (o): ReviewFinding => ({
          kind: o.kind,
          severity: o.severity,
          title: o.title,
          detail: o.detail,
          suggestion: o.suggestion,
        }),
      ),
    );
  }

  return {
    voiceScore: voice.score,
    findings,
    measurements: voice.measurements,
    engine: refined ? "ai" : "deterministic",
  };
}
