import { z } from "zod";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * AI outreach writer.
 *
 * Copy is generated strictly from: the seller's brand profile and services,
 * the prospect's held record, and evidenced research observations. Hypotheses
 * are deliberately NOT passed to the writer — an unverified guess about a
 * business must never appear in a message sent to that business as though it
 * were known.
 */

export const WRITING_STYLES = [
  "direct",
  "consultative",
  "warm",
  "concise",
  "technical",
  "local",
] as const;
export type WritingStyle = (typeof WRITING_STYLES)[number];

export const STYLE_GUIDANCE: Record<WritingStyle, string> = {
  direct: "Short sentences. Say what you do and ask for the meeting. No throat-clearing.",
  consultative: "Lead with the observation, explain what it usually means, then offer a conversation.",
  warm: "Plain, human and friendly, without being familiar. Still brief.",
  concise: "Under 70 words total. One observation, one sentence on what you do, one question.",
  technical: "Name the specific technical finding and its practical consequence. For a technical reader.",
  local: "Reference the town plainly as shared geography. Never imply you have met or visited.",
};

export interface OutreachContext {
  seller: {
    companyName: string;
    senderName: string;
    senderJobTitle?: string;
    summary?: string | null;
    positioning?: string | null;
    toneOfVoice?: string | null;
    approvedClaims: string[];
    prohibitedClaims: string[];
  };
  service?: {
    name: string;
    description?: string | null;
    solvesFor: string[];
    /** Only passed through when the service is marked quotable. */
    quotablePrice?: string;
  };
  prospect: {
    companyName: string;
    contactFirstName?: string | null;
    contactJobTitle?: string | null;
    industry?: string | null;
    city?: string | null;
    website?: string | null;
    employeeCount?: number | null;
  };
  /** Evidenced observations only. Hypotheses must not be passed in. */
  observations: { title: string; detail: string; category: string; evidenceSummary: string }[];
  objective:
    | "book_meeting"
    | "start_conversation"
    | "promote_service"
    | "re_engage"
    | "event_invite"
    | "other";
  /** Number of emails in the sequence, including the first. */
  steps: number;
  style: WritingStyle;
  /** Generate two variants per step for A/B testing. */
  abTest: boolean;
  unsubscribeFooter: string;
}

export interface GeneratedStep {
  stepNumber: number;
  delayDays: number;
  variants: { label: string; subject: string; body: string; style: string }[];
}

export interface OutreachResult {
  steps: GeneratedStep[];
  engine: Engine;
  /** Checks run over the generated copy, and what they found. */
  guardrailReport: { check: string; passed: boolean; detail: string }[];
}

const OBJECTIVE_ASK: Record<OutreachContext["objective"], string> = {
  book_meeting: "ask for a short call, offering a specific low-commitment next step",
  start_conversation: "ask one genuine question they could answer in a sentence",
  promote_service: "explain the service plainly and ask whether it is relevant to them",
  re_engage: "acknowledge the earlier message without implying a reply, and ask once more",
  event_invite: "invite them to the named event with the practical details",
  other: "ask a clear, single question",
};

/**
 * Phrases that manufacture a relationship or a claim. These are the specific
 * failure modes of AI cold email, so they are checked for mechanically after
 * generation rather than merely discouraged in the prompt.
 */
const FABRICATION_PATTERNS: { pattern: RegExp; check: string; detail: string }[] = [
  { pattern: /\b(?:as (?:we|I) (?:discussed|spoke|mentioned)|following (?:up on )?our (?:call|chat|conversation|meeting))\b/i, check: "No invented prior conversation", detail: "Claims a previous conversation." },
  { pattern: /\b(?:great|lovely|good) (?:to|speaking|meeting|chatting)\b/i, check: "No invented prior conversation", detail: "Implies a previous meeting or call." },
  { pattern: /\b(?:we|I) (?:met|spoke)\b/i, check: "No invented prior conversation", detail: "States a previous meeting." },
  { pattern: /\b(?:mutual|common) (?:connection|friend|contact|acquaintance)\b/i, check: "No invented mutual connection", detail: "Claims a shared connection." },
  { pattern: /\b(?:was|were) referred (?:to you )?by\b/i, check: "No invented referral", detail: "Claims a referral." },
  { pattern: /\b(?:I(?:'ve| have)|we(?:'ve| have)) (?:used|bought|ordered|visited|been (?:to|a customer))\b/i, check: "No invented custom", detail: "Claims to be a customer." },
  { pattern: /\b(?:I(?:'m| am)|we(?:'re| are)) a (?:customer|client) of\b/i, check: "No invented custom", detail: "Claims to be a customer." },
  { pattern: /\bguarantee(?:d|e)?\b/i, check: "No guarantees", detail: "Promises a guarantee." },
  { pattern: /\bwe(?:'ll| will) (?:double|triple|increase your [a-z ]+ by)\b/i, check: "No promised outcomes", detail: "Promises a specific result." },
  { pattern: /\b(?:rank(?:ing)? (?:you )?(?:#|number )?1|first page of google|top of google)\b/i, check: "No promised rankings", detail: "Promises a search ranking." },
  { pattern: /\b(?:\d+% (?:more|increase|uplift|growth))\b/i, check: "No unevidenced statistics", detail: "States a percentage outcome." },
  { pattern: /\b(?:your (?:revenue|turnover) (?:is|of)|you(?:'re| are) (?:losing|missing out on) £?\d)/i, check: "No invented financials", detail: "Asserts a figure about their business." },
];

/** Runs the guardrail checks over every generated variant. */
export function checkGeneratedCopy(
  steps: GeneratedStep[],
  context: OutreachContext,
): { report: OutreachResult["guardrailReport"]; failed: boolean } {
  const allText = steps
    .flatMap((s) => s.variants.map((v) => `${v.subject}\n${v.body}`))
    .join("\n\n");

  const report: OutreachResult["guardrailReport"] = [];
  const triggered = new Map<string, string[]>();

  for (const { pattern, check, detail } of FABRICATION_PATTERNS) {
    const match = allText.match(pattern);
    if (match) {
      const existing = triggered.get(check) ?? [];
      existing.push(`${detail} Found: "${match[0]}"`);
      triggered.set(check, existing);
    }
  }

  const checks = [...new Set(FABRICATION_PATTERNS.map((p) => p.check))];
  for (const check of checks) {
    const problems = triggered.get(check);
    report.push({
      check,
      passed: !problems,
      detail: problems ? problems.join(" ") : "No matches.",
    });
  }

  /* Prohibited claims from the brand profile. */
  const prohibited = context.seller.prohibitedClaims.filter((claim) =>
    claim.trim() ? allText.toLowerCase().includes(claim.toLowerCase()) : false,
  );
  report.push({
    check: "Brand prohibited claims",
    passed: prohibited.length === 0,
    detail: prohibited.length ? `Contains prohibited wording: ${prohibited.join(", ")}.` : "None present.",
  });

  /* Price may only appear where the service is quotable. */
  const mentionsPrice = /£\s?\d|\$\s?\d|\b\d+\s?(?:per month|pcm|a month|p\/m)\b/i.test(allText);
  report.push({
    check: "No unauthorised pricing",
    passed: !mentionsPrice || Boolean(context.service?.quotablePrice),
    detail: mentionsPrice
      ? context.service?.quotablePrice
        ? "Price mentioned, and this service is marked quotable."
        : "A price appears in the copy but this service is not marked quotable."
      : "No price mentioned.",
  });

  /* Unsubscribe wording must survive into the body. */
  report.push({
    check: "Unsubscribe present",
    passed: steps.every((s) => s.variants.every((v) => v.body.includes("{{unsubscribe}}"))),
    detail: "Every variant must carry the {{unsubscribe}} token, which is replaced with a working one-click link at send time.",
  });

  return { report, failed: report.some((r) => !r.passed) };
}

/* -------------------------------------------------------------------------- */
/*  Deterministic writer                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Template-based writer, used when no model is configured.
 *
 * It is deliberately plain. It only ever states things it was given, names the
 * single strongest evidenced observation if there is one, and otherwise says
 * nothing about the prospect's business at all.
 */
export function writeOutreachDeterministically(context: OutreachContext): OutreachResult {
  const { seller, prospect, service, observations } = context;
  const greeting = prospect.contactFirstName ? `Hi ${prospect.contactFirstName},` : "Hello,";
  const lead = observations[0];
  const serviceName = service?.name ?? "what we do";
  const signoff = `\n\nBest regards,\n${seller.senderName}${seller.senderJobTitle ? `\n${seller.senderJobTitle}` : ""}\n${seller.companyName}`;
  const footer = `\n\n${context.unsubscribeFooter}\n{{unsubscribe}}`;

  const openings = [
    lead
      ? `I had a look at ${prospect.website ?? `${prospect.companyName}'s website`} and noticed ${lead.title.toLowerCase()}. ${lead.detail}`
      : `I'm getting in touch because ${seller.companyName} works with ${prospect.industry ? `${prospect.industry.toLowerCase()} businesses` : "businesses"}${prospect.city ? ` around ${prospect.city}` : ""}.`,
    `Following up on my note${lead ? ` about ${lead.title.toLowerCase()}` : ""} — I appreciate it may not have been the right week.`,
    `Last one from me. If ${serviceName.toLowerCase()} isn't something you're looking at, I'll leave it there.`,
    `Checking in once more in case the timing is better now.`,
  ];

  const asks = [
    context.objective === "book_meeting"
      ? "Would you be open to a 15-minute call to see whether it's worth pursuing?"
      : "Is this something you're looking at at the moment?",
    "Worth a short conversation?",
    "If it's useful, reply and I'll send over the detail. If not, no problem at all.",
    "Happy to leave it if it's not relevant — just let me know.",
  ];

  const steps: GeneratedStep[] = [];
  for (let i = 0; i < context.steps; i += 1) {
    const opening = openings[Math.min(i, openings.length - 1)];
    const ask = asks[Math.min(i, asks.length - 1)];
    const middle =
      i === 0
        ? `${seller.companyName} ${seller.summary ? seller.summary.replace(/\.$/, "") : `provides ${serviceName}`}.${
            service?.solvesFor.length ? ` We mostly help with ${service.solvesFor.slice(0, 2).join(" and ")}.` : ""
          }`
        : "";

    const body = [greeting, "", opening, middle, "", ask].filter((l) => l !== undefined).join("\n").replace(/\n{3,}/g, "\n\n");

    const subjects = [
      lead ? `${prospect.companyName} — ${lead.title}` : `${serviceName} for ${prospect.companyName}`,
      `Re: ${lead ? lead.title : serviceName}`,
      `Closing the loop, ${prospect.contactFirstName ?? prospect.companyName}`,
      `${prospect.companyName} — still relevant?`,
    ];

    steps.push({
      stepNumber: i + 1,
      delayDays: i === 0 ? 0 : i === 1 ? 3 : 4,
      variants: [
        {
          label: "A",
          subject: subjects[Math.min(i, subjects.length - 1)],
          body: `${body}${signoff}${footer}`,
          style: context.style,
        },
      ],
    });
  }

  const { report } = checkGeneratedCopy(steps, context);
  return { steps, engine: "deterministic", guardrailReport: report };
}

/* -------------------------------------------------------------------------- */
/*  AI writer                                                                 */
/* -------------------------------------------------------------------------- */

const outreachSchema = z.object({
  steps: z.array(
    z.object({
      stepNumber: z.number().int(),
      delayDays: z.number().int().min(0).max(30),
      purpose: z.string().describe("One line: what this step is for."),
      variants: z.array(
        z.object({
          label: z.string().describe('"A" or "B".'),
          subject: z.string().describe("Under 60 characters. No clickbait, no false familiarity, no 'Re:' on a first email."),
          body: z.string().describe("Plain text. Must end with the sign-off, the footer line, and the literal token {{unsubscribe}} on its own line."),
        }),
      ),
    }),
  ),
});

export async function writeOutreach(context: OutreachContext): Promise<OutreachResult> {
  const fallback = writeOutreachDeterministically(context);

  const system = `
You write cold B2B outreach email for a UK business. The recipient has not heard of the sender.

${HONESTY_RULES}

How to write:
- ${STYLE_GUIDANCE[context.style]}
- British English. No exclamation marks. No "I hope this email finds you well".
- No flattery about their business that you cannot evidence.
- You may reference an observation ONLY if it appears in "Evidenced observations" below.
  Describe it as something you looked at and saw, which is true, and never overstate it.
- If there are no evidenced observations, do not invent a reason for writing. Say plainly who
  the sender is, who they work with, and ask the question.
- The sender's claims are limited to the "Approved claims" list. Do not add others.
- Do not mention price unless a quotable price is supplied.
- Every email must end with: the sign-off, then the footer line supplied, then the literal
  token {{unsubscribe}} on its own line. Do not write a URL; the token is replaced at send time.
- Step 1 subject must not start with "Re:" or "Following up" — there is nothing to follow up.
- Each follow-up must add something or shorten the ask. Never just "bumping this".
- Aim for 60–120 words per email.

The objective of this sequence: ${OBJECTIVE_ASK[context.objective]}.
`.trim();

  const prompt = `
SENDER
Company: ${context.seller.companyName}
Sender: ${context.seller.senderName}${context.seller.senderJobTitle ? `, ${context.seller.senderJobTitle}` : ""}
What they do: ${context.seller.summary ?? "not stated"}
Positioning: ${context.seller.positioning ?? "not stated"}
Tone of voice: ${context.seller.toneOfVoice ?? "plain and professional"}
Approved claims (the only claims you may make): ${context.seller.approvedClaims.length ? context.seller.approvedClaims.join(" | ") : "none supplied — make no claims about the sender beyond what they do"}
Never say: ${context.seller.prohibitedClaims.join(" | ") || "nothing specified"}

SERVICE TO LEAD WITH
${context.service ? `${context.service.name}: ${context.service.description ?? "no description"}\nSolves: ${context.service.solvesFor.join(", ") || "unspecified"}\nPrice you may quote: ${context.service.quotablePrice ?? "NONE — do not mention price"}` : "No specific service. Keep it general."}

PROSPECT
Company: ${context.prospect.companyName}
Contact: ${context.prospect.contactFirstName ?? "unknown first name"}${context.prospect.contactJobTitle ? `, ${context.prospect.contactJobTitle}` : ""}
Industry: ${context.prospect.industry ?? "unknown"}
Town: ${context.prospect.city ?? "unknown"}
Website: ${context.prospect.website ?? "unknown"}
Employees: ${context.prospect.employeeCount ?? "unknown"}

EVIDENCED OBSERVATIONS (the only things you may say about this prospect)
${context.observations.length ? context.observations.map((o) => `- ${o.title}: ${o.detail} [how this was established: ${o.evidenceSummary}]`).join("\n") : "NONE. Do not say anything specific about this prospect's business or website."}

FOOTER LINE to place before the unsubscribe token:
${context.unsubscribeFooter}

Write ${context.steps} email step${context.steps === 1 ? "" : "s"}, ${context.abTest ? "with two variants (A and B) per step, differing in angle rather than in wording" : "with one variant (A) per step"}.
`.trim();

  const generated = await tryGenerateObject({ schema: outreachSchema, system, prompt });
  if (!generated) return fallback;

  const steps: GeneratedStep[] = generated.steps.map((step) => ({
    stepNumber: step.stepNumber,
    delayDays: step.delayDays,
    variants: step.variants.map((variant) => ({
      label: variant.label,
      subject: variant.subject,
      // The unsubscribe token is appended if the model dropped it. It is not
      // optional, so it is enforced here rather than trusted to the prompt.
      body: variant.body.includes("{{unsubscribe}}")
        ? variant.body
        : `${variant.body}\n\n${context.unsubscribeFooter}\n{{unsubscribe}}`,
      style: context.style,
    })),
  }));

  const { report, failed } = checkGeneratedCopy(steps, context);

  // If generated copy trips a fabrication guardrail it is discarded, not
  // patched: the template writer's duller output is preferable to copy that
  // invents a relationship with the recipient.
  if (failed) {
    return {
      ...fallback,
      guardrailReport: [
        ...report.map((r) => ({ ...r, check: `Generated copy — ${r.check}` })),
        {
          check: "Fallback applied",
          passed: true,
          detail: "Generated copy failed a guardrail check and was discarded. The template writer's output is shown instead.",
        },
      ],
    };
  }

  return { steps, engine: "ai", guardrailReport: report };
}
