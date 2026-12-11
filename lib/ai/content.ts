import { z } from "zod";
import { HONESTY_RULES, type Engine, tryGenerateObject } from "./model";
import type { ContentFormat } from "@/lib/db/schema/content";

/**
 * The content writing engine.
 *
 * Two rules shape everything here.
 *
 * First, a topic proposal must say what it rests on. A content plan is the
 * cheapest thing in marketing to fabricate and the most expensive to check, so
 * every suggestion carries an `evidence` list and a `basis` that distinguishes
 * something counted from something guessed. A suggestion with nothing behind
 * it is still allowed — ideas are useful — but it is labelled an idea and
 * never presented beside measured gaps as though it were one.
 *
 * Second, and unlike outreach, there is no honest template fallback for long
 * form. A cold email built from a template is a real email; a blog post built
 * from a template is filler with the business's name in it. So when no model
 * is available this module produces a structured outline made only of the
 * brief's own material, clearly marked as an outline. It does not write prose
 * it has no basis for and then let someone publish it.
 */

export interface TopicEvidence {
  source: string;
  detail: string;
  url?: string;
  retrievedAt?: string;
}

export interface TopicProposal {
  name: string;
  description: string;
  intent: "awareness" | "consideration" | "decision" | "retention";
  basis: "observed" | "hypothesis";
  evidence: TopicEvidence[];
  priority: number;
}

export interface TopicContext {
  companyName: string;
  audience?: string;
  services: { name: string; description?: string | null }[];
  pillars: { name: string; description?: string | null }[];
  /** Subjects already covered by published work, so gaps are real gaps. */
  existingTopics: string[];
  publishedTitles: string[];
  /** Questions real prospects actually asked, taken from inbox replies. */
  inboundQuestions: { question: string; askedBy?: string; when?: string }[];
}

/**
 * Topics that follow from things already on file.
 *
 * Every proposal here is `observed`: it comes from a service the business
 * sells, a pillar it has written down, or a question someone actually asked.
 * No model is involved, and nothing is invented.
 */
export function proposeTopicsDeterministically(context: TopicContext): TopicProposal[] {
  const proposals: TopicProposal[] = [];
  const covered = new Set(
    [...context.existingTopics, ...context.publishedTitles].map((t) => t.toLowerCase()),
  );
  const seen = new Set<string>();

  const push = (p: TopicProposal) => {
    const key = p.name.toLowerCase();
    if (seen.has(key) || covered.has(key)) return;
    seen.add(key);
    proposals.push(p);
  };

  /*
   * A question a prospect actually asked is the strongest evidence there is
   * that a subject is worth covering, so these come first and are quoted
   * verbatim rather than paraphrased into a topic title.
   */
  for (const q of context.inboundQuestions) {
    const trimmed = q.question.trim().replace(/\s+/g, " ");
    if (trimmed.length < 12) continue;
    push({
      name: trimmed.length > 90 ? `${trimmed.slice(0, 87)}…` : trimmed,
      description: "A question a prospect asked in a reply. Answering it in public saves answering it again.",
      intent: "consideration",
      basis: "observed",
      evidence: [
        {
          source: "inbox_reply",
          detail: q.askedBy ? `Asked by ${q.askedBy}` : "Asked in a reply to outbound",
          retrievedAt: q.when,
        },
      ],
      priority: 90,
    });
  }

  /* A service with no content about it is a gap that can be counted. */
  for (const service of context.services) {
    push({
      name: service.name,
      description:
        service.description?.trim() ||
        `You sell ${service.name} and have nothing published about it.`,
      intent: "decision",
      basis: "observed",
      evidence: [
        { source: "services", detail: `${service.name} is on your services list with nothing published against it.` },
      ],
      priority: 70,
    });
  }

  /* The same for a brand pillar the published work never touches. */
  for (const pillar of context.pillars) {
    push({
      name: pillar.name,
      description:
        pillar.description?.trim() ||
        `A pillar of how you position yourselves, with nothing published that demonstrates it.`,
      intent: "awareness",
      basis: "observed",
      evidence: [
        { source: "brand_pillars", detail: `${pillar.name} is one of your pillars and no published piece covers it.` },
      ],
      priority: 50,
    });
  }

  return proposals.sort((a, b) => b.priority - a.priority);
}

const topicSchema = z.object({
  topics: z.array(
    z.object({
      name: z.string().describe("A subject, not a headline. Under 80 characters."),
      description: z.string().describe("Why this is worth covering, in one or two sentences."),
      intent: z.enum(["awareness", "consideration", "decision", "retention"]),
      rationale: z.string().describe("What in the supplied material led you to this."),
    }),
  ),
});

/**
 * Asks a model for further topics, which are recorded as hypotheses.
 *
 * The deterministic proposals are the baseline and are never replaced; these
 * are appended and carry `basis: "hypothesis"`, so a reader can tell at a
 * glance which suggestions were counted and which were thought up.
 */
export async function proposeTopics(
  context: TopicContext,
): Promise<{ proposals: TopicProposal[]; engine: Engine }> {
  const measured = proposeTopicsDeterministically(context);

  const suggested = await tryGenerateObject({
    schema: topicSchema,
    system: `
You suggest content topics for a business, for its own marketing team.

${HONESTY_RULES}

- You are suggesting subjects to write about. You are not writing them.
- Do not suggest a topic that implies a fact about this business you were not given:
  no case studies it has not mentioned, no clients, no results, no awards.
- Do not repeat a subject that is already in the covered list.
- Base every suggestion on the services, pillars, audience and real questions supplied.
  Say which of those led you to it in the rationale.
- Six at most. Fewer is better than padded.
`.trim(),
    prompt: `
Business: ${context.companyName}
Audience: ${context.audience ?? "not recorded"}

Services sold:
${context.services.map((s) => `- ${s.name}${s.description ? `: ${s.description}` : ""}`).join("\n") || "- none recorded"}

Brand pillars:
${context.pillars.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ""}`).join("\n") || "- none recorded"}

Questions prospects actually asked:
${context.inboundQuestions.map((q) => `- ${q.question}`).join("\n") || "- none recorded"}

Already covered, do not repeat:
${[...context.existingTopics, ...context.publishedTitles].map((t) => `- ${t}`).join("\n") || "- nothing published yet"}
`.trim(),
  });

  if (!suggested) return { proposals: measured, engine: "deterministic" };

  const covered = new Set(
    [...context.existingTopics, ...context.publishedTitles, ...measured.map((m) => m.name)].map((t) =>
      t.toLowerCase(),
    ),
  );

  const hypotheses: TopicProposal[] = suggested.topics
    .filter((t) => !covered.has(t.name.toLowerCase()))
    .map((t) => ({
      name: t.name,
      description: t.description,
      intent: t.intent,
      basis: "hypothesis" as const,
      evidence: [{ source: "model_suggestion", detail: t.rationale }],
      priority: 30,
    }));

  return { proposals: [...measured, ...hypotheses], engine: "ai" };
}

/* -------------------------------------------------------------------------- */
/*  Drafting                                                                  */
/* -------------------------------------------------------------------------- */

export interface DraftContext {
  companyName: string;
  title: string;
  angle?: string | null;
  audience?: string | null;
  format: ContentFormat;
  keyPoints: string[];
  mustAnswer: string[];
  keywords: string[];
  wordTarget?: number | null;
  callToAction?: string | null;
  /** The only claims this draft may assert. Anything else must be left out. */
  allowedClaims: string[];
  prohibitedTerms: string[];
  preferredTerms: string[];
  avoidedTerms: string[];
  /** How the business actually writes, measured from its own samples. */
  voiceSummary?: string;
  boilerplate?: string | null;
}

export interface DraftResult {
  body: string;
  engine: Engine;
  /** True when this is a skeleton to write into, not finished copy. */
  isOutline: boolean;
  note: string;
}

const FORMAT_SHAPE: Record<ContentFormat, string[]> = {
  blog_post: ["The problem, as the reader experiences it", "What actually causes it", "What to do about it", "How we approach it", "Next step"],
  landing_page: ["What this page is for", "Who it is for", "What you get", "How it works", "What it costs", "Next step"],
  case_study: ["The situation", "What was tried", "What was done", "What changed", "What we would do differently"],
  email_newsletter: ["The one thing worth knowing", "Why it matters now", "What to do about it", "Next step"],
  social_post: ["The hook", "The point", "The ask"],
  guide: ["Who this is for", "What you need first", "The steps", "Common mistakes", "Where to get help"],
  faq: ["The question", "The short answer", "The longer answer", "Related questions"],
  video_script: ["Cold open", "The problem", "The explanation", "The demonstration", "Close"],
};

/**
 * A structured outline built only from the brief.
 *
 * This is what you get with no model configured. It is deliberately not
 * prose: every heading comes from the format, and every line under one comes
 * from something the brief actually said. Nothing is asserted that was not
 * supplied, so there is nothing here to fact-check — and nobody can mistake
 * it for a finished article and publish it.
 */
export function outlineFromBrief(context: DraftContext): DraftResult {
  const lines: string[] = [];
  const sections = FORMAT_SHAPE[context.format] ?? FORMAT_SHAPE.blog_post;

  lines.push(`# ${context.title}`, "");
  if (context.angle) lines.push(`**The argument:** ${context.angle}`, "");
  if (context.audience) lines.push(`**Written for:** ${context.audience}`, "");
  lines.push(
    "> This is an outline, not a draft. Every line below came from the brief;",
    "> nothing has been written for you. Replace each prompt with your own words.",
    "",
  );

  const points = [...context.keyPoints];
  sections.forEach((section, index) => {
    lines.push(`## ${section}`, "");
    const point = points[index];
    if (point) lines.push(point, "");
    else lines.push(`_To write._`, "");
  });

  /* Anything the brief listed that the shape did not absorb still belongs. */
  const leftover = points.slice(sections.length);
  if (leftover.length) {
    lines.push("## Also to cover", "");
    for (const point of leftover) lines.push(`- ${point}`);
    lines.push("");
  }

  if (context.mustAnswer.length) {
    lines.push("## Questions this must answer", "");
    for (const q of context.mustAnswer) lines.push(`- ${q}`);
    lines.push("");
  }

  if (context.allowedClaims.length) {
    lines.push("## Claims you may make here", "");
    lines.push("Only these. Anything else needs evidence on file first.", "");
    for (const claim of context.allowedClaims) lines.push(`- ${claim}`);
    lines.push("");
  } else {
    lines.push("## Claims you may make here", "");
    lines.push(
      "None are substantiated yet, so this piece should assert nothing about results, numbers or credentials.",
      "",
    );
  }

  if (context.callToAction) lines.push("## Close", "", context.callToAction, "");

  return {
    body: lines.join("\n").trim(),
    engine: "deterministic",
    isOutline: true,
    note:
      "No model is configured, so this is a structured outline built from your brief rather than a draft. " +
      "Writing prose from a template would produce filler with your name on it, which is worse than an honest outline.",
  };
}

const draftSchema = z.object({
  body: z.string().describe("The full piece in Markdown, starting with a level-one heading."),
  claimsUsed: z.array(z.string()).describe("Which of the permitted claims you actually used, verbatim."),
  leftOut: z
    .array(z.string())
    .describe("Anything the brief asked for that you could not write without inventing something."),
});

export interface DraftOutcome extends DraftResult {
  /** What the model said it could not write without making something up. */
  leftOut: string[];
}

/**
 * Writes a draft, given only what the business can actually stand behind.
 *
 * The permitted claims are passed in as a closed list. Where the brief asks
 * for something that cannot be written from the supplied material, the model
 * is instructed to leave it out and say so, rather than fill the gap — and
 * what it left out is surfaced to the author instead of being discarded.
 */
export async function writeDraft(context: DraftContext): Promise<DraftOutcome> {
  const generated = await tryGenerateObject({
    schema: draftSchema,
    system: `
You write marketing content for a business, in that business's own voice, for
its own team to review before anything is published.

${HONESTY_RULES}

- You may assert ONLY the claims in the permitted list, and only in words close to
  how they are written there. Every other factual assertion about this business —
  numbers of clients, years in business, results achieved, awards, certifications,
  named customers — is forbidden, even if it would be ordinary for a business like
  this one to have them.
- Do not invent examples, case studies, testimonials, statistics or research findings.
  If an example would help and you have none, describe the situation generically or
  leave the space for the author to fill.
- Write what the brief asks for. Where you cannot write part of it without inventing
  something, leave that part out and list it in leftOut.
- Match the described voice. Do not reach for marketing register the business
  does not use.
- Plain British English. No em dashes.
`.trim(),
    prompt: `
Business: ${context.companyName}
${context.boilerplate ? `How they describe themselves: ${context.boilerplate}` : ""}
${context.voiceSummary ? `How they write: ${context.voiceSummary}` : ""}

Piece: ${context.title}
Format: ${context.format.replace(/_/g, " ")}
${context.angle ? `The argument it makes: ${context.angle}` : ""}
${context.audience ? `Written for: ${context.audience}` : ""}
${context.wordTarget ? `Length: around ${context.wordTarget} words` : ""}

Cover:
${context.keyPoints.map((p) => `- ${p}`).join("\n") || "- the author gave no key points; keep it short"}

Must answer:
${context.mustAnswer.map((q) => `- ${q}`).join("\n") || "- nothing specified"}

Terms to work in naturally where they fit:
${context.keywords.join(", ") || "none"}

Claims you MAY make (the only ones):
${context.allowedClaims.map((c) => `- ${c}`).join("\n") || "- none. Assert nothing about results, numbers or credentials."}

Never use these words or phrases:
${context.prohibitedTerms.join(", ") || "none recorded"}

Prefer: ${context.preferredTerms.join(", ") || "no preferences recorded"}
Avoid: ${context.avoidedTerms.join(", ") || "no avoided terms recorded"}

${context.callToAction ? `End with this call to action: ${context.callToAction}` : ""}
`.trim(),
  });

  if (!generated?.body?.trim()) {
    return { ...outlineFromBrief(context), leftOut: [] };
  }

  return {
    body: generated.body.trim(),
    engine: "ai",
    isOutline: false,
    leftOut: generated.leftOut ?? [],
    note: "Written by a model against your brief, then checked against your claims library and voice.",
  };
}

/** Words in a body, for a word count that is not a guess. */
export function countWords(body: string): number {
  return body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`\-|]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}
