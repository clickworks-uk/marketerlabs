import { z } from "zod";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * Brand voice analysis.
 *
 * The measurements are counted from the text, not guessed: sentence length,
 * exclamation density, jargon, reading age. The model's job is to name the
 * voice those measurements add up to, and it is given the measurements rather
 * than asked to invent them. That way a user can disagree with the
 * description on the evidence rather than on taste.
 */

export interface VoiceMeasurements {
  averageSentenceWords: number;
  longestSentenceWords: number;
  exclamationsPer1000Words: number;
  questionsPer1000Words: number;
  passiveHints: number;
  jargonTerms: string[];
  readingAgeApprox: number;
  sampleWords: number;
}

export interface VoiceAxis {
  axis: string;
  low: string;
  high: string;
  /** -1 (the low end) to 1 (the high end). */
  value: number;
  evidence: string;
}

export interface VoiceProfile {
  axes: VoiceAxis[];
  measurements: VoiceMeasurements;
  summary: string;
  preferredTerms: string[];
  avoidedTerms: string[];
  engine: Engine;
}

/** Business-speak that makes copy sound like every other cold email. */
const JARGON = [
  "leverage", "synergy", "synergies", "best-in-class", "best in class", "cutting-edge",
  "cutting edge", "world-class", "paradigm", "holistic", "bespoke solution", "solutioning",
  "value-add", "value add", "low-hanging fruit", "move the needle", "circle back",
  "touch base", "reach out", "deep dive", "game-changer", "game changer", "disrupt",
  "seamless", "robust", "turnkey", "scalable solution", "thought leader", "ecosystem",
  "unlock", "supercharge", "revolutionise", "revolutionize", "next-generation",
  "state-of-the-art", "industry-leading", "one-stop shop", "win-win",
];

const PASSIVE_HINTS =
  /\b(?:is|are|was|were|be|been|being|been)\s+(?:\w+ly\s+)?(?:\w+(?:ed|en))\b(?:\s+by\b)?/gi;

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

function countSyllables(word: string): number {
  const cleaned = word.toLowerCase().replace(/[^a-z]/g, "");
  if (cleaned.length <= 3) return 1;
  const groups = cleaned
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "")
    .replace(/^y/, "")
    .match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

/** Counts what is countable. No model involved, so it is always available. */
export function measureWriting(samples: string[]): VoiceMeasurements {
  const text = samples.join("\n\n");
  const words = text.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  const sentences = splitSentences(text);
  const wordCount = Math.max(words.length, 1);

  const sentenceLengths = sentences.map((s) => s.split(/\s+/).filter(Boolean).length);
  const lower = text.toLowerCase();

  const syllables = words.reduce((sum, word) => sum + countSyllables(word), 0);
  // Flesch–Kincaid grade level, plus five to approximate a reading age.
  const grade =
    0.39 * (wordCount / Math.max(sentences.length, 1)) + 11.8 * (syllables / wordCount) - 15.59;

  return {
    averageSentenceWords:
      sentenceLengths.length > 0
        ? Math.round((sentenceLengths.reduce((a, b) => a + b, 0) / sentenceLengths.length) * 10) / 10
        : 0,
    longestSentenceWords: sentenceLengths.length ? Math.max(...sentenceLengths) : 0,
    exclamationsPer1000Words: Math.round(((text.match(/!/g)?.length ?? 0) / wordCount) * 1000 * 10) / 10,
    questionsPer1000Words: Math.round(((text.match(/\?/g)?.length ?? 0) / wordCount) * 1000 * 10) / 10,
    passiveHints: text.match(PASSIVE_HINTS)?.length ?? 0,
    jargonTerms: [...new Set(JARGON.filter((term) => lower.includes(term)))],
    readingAgeApprox: Math.max(7, Math.min(21, Math.round(grade + 5))),
    sampleWords: wordCount,
  };
}

/** Turns the measurements into axes, with the figure behind each one. */
export function deriveAxes(measurements: VoiceMeasurements): VoiceAxis[] {
  const clamp = (value: number) => Math.max(-1, Math.min(1, Math.round(value * 100) / 100));

  return [
    {
      axis: "Sentence length",
      low: "short and clipped",
      high: "long and considered",
      // 12 words is clipped, 28 is long.
      value: clamp((measurements.averageSentenceWords - 20) / 8),
      evidence: `Averages ${measurements.averageSentenceWords} words per sentence, longest ${measurements.longestSentenceWords}.`,
    },
    {
      axis: "Formality",
      low: "conversational",
      high: "formal",
      // Passive constructions and a high reading age read as formal.
      value: clamp(
        (measurements.readingAgeApprox - 13) / 5 +
          (measurements.passiveHints / Math.max(measurements.sampleWords / 200, 1)) * 0.3 -
          (measurements.questionsPer1000Words > 4 ? 0.4 : 0),
      ),
      evidence: `Reading age around ${measurements.readingAgeApprox}, ${measurements.passiveHints} passive construction${measurements.passiveHints === 1 ? "" : "s"}, ${measurements.questionsPer1000Words} question${measurements.questionsPer1000Words === 1 ? "" : "s"} per 1,000 words.`,
    },
    {
      axis: "Energy",
      low: "measured",
      high: "enthusiastic",
      value: clamp(measurements.exclamationsPer1000Words / 4 + measurements.questionsPer1000Words / 12),
      evidence: `${measurements.exclamationsPer1000Words} exclamation mark${measurements.exclamationsPer1000Words === 1 ? "" : "s"} per 1,000 words.`,
    },
    {
      axis: "Plainness",
      low: "plain English",
      high: "business jargon",
      value: clamp(measurements.jargonTerms.length / 4),
      evidence: measurements.jargonTerms.length
        ? `Uses ${measurements.jargonTerms.length} stock business phrase${measurements.jargonTerms.length === 1 ? "" : "s"}: ${measurements.jargonTerms.slice(0, 6).join(", ")}.`
        : "No stock business phrases found.",
    },
  ];
}

const voiceSchema = z.object({
  summary: z.string().describe("Two or three sentences describing how this business sounds, drawn only from the measurements and the samples."),
  preferredTerms: z.array(z.string()).describe("Words and phrases this business actually uses, taken from the samples."),
  avoidedTerms: z.array(z.string()).describe("Words that would sound wrong coming from them, with a reason implied by the samples."),
});

/**
 * Derives a voice profile from the organisation's own writing.
 *
 * Works with no model: the measurements and axes are counted, and the summary
 * falls back to a plain description of them.
 */
export async function analyseVoice(samples: string[]): Promise<VoiceProfile> {
  const measurements = measureWriting(samples);
  const axes = deriveAxes(measurements);

  const describe = (axis: VoiceAxis) =>
    axis.value > 0.3 ? axis.high : axis.value < -0.3 ? axis.low : `between ${axis.low} and ${axis.high}`;

  const deterministic: VoiceProfile = {
    axes,
    measurements,
    summary:
      measurements.sampleWords < 80
        ? `Only ${measurements.sampleWords} words of writing have been supplied, which is too little to describe a voice. Add a page of your website, a proposal or a few sent emails.`
        : `Sentences are ${describe(axes[0])}, the tone is ${describe(axes[1])}, the energy is ${describe(axes[2])}, and the language is ${describe(axes[3])}. Measured over ${measurements.sampleWords} words.`,
    preferredTerms: [],
    avoidedTerms: measurements.jargonTerms,
    engine: "deterministic",
  };

  if (measurements.sampleWords < 80) return deterministic;

  const refined = await tryGenerateObject({
    schema: voiceSchema,
    system: `
You describe how a business writes, for a tool that will later check new copy against it.

${HONESTY_RULES}

- You are given measurements that were counted from the text. Do not contradict them,
  and do not invent new ones.
- "preferredTerms" must be words and phrases that actually appear in the samples.
- "avoidedTerms" are words that would sound wrong from this business. Include any
  stock business jargon the measurements flagged.
- Describe, do not flatter. "Plain and a little blunt" is a useful description;
  "professional yet approachable" is not.
`.trim(),
    prompt: `
Measured from ${measurements.sampleWords} words:
- Average sentence: ${measurements.averageSentenceWords} words (longest ${measurements.longestSentenceWords})
- Reading age: about ${measurements.readingAgeApprox}
- Exclamation marks per 1,000 words: ${measurements.exclamationsPer1000Words}
- Questions per 1,000 words: ${measurements.questionsPer1000Words}
- Passive constructions: ${measurements.passiveHints}
- Stock business phrases found: ${measurements.jargonTerms.join(", ") || "none"}

Samples:
"""
${samples.join("\n\n---\n\n").slice(0, 12_000)}
"""
`.trim(),
  });

  if (!refined) return deterministic;

  return {
    ...deterministic,
    summary: refined.summary,
    preferredTerms: refined.preferredTerms,
    avoidedTerms: [...new Set([...refined.avoidedTerms, ...measurements.jargonTerms])],
    engine: "ai",
  };
}
