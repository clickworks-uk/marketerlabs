import { z } from "zod";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * Reply classification and reply drafting for the Master Inbox.
 *
 * Classification runs on rules first. The rules handle the cases that matter
 * most and must never be got wrong — an unsubscribe request, an out-of-office,
 * a bounce — because those have consequences the user cannot undo. The model
 * is used to refine the remainder.
 */

export const REPLY_CATEGORIES = [
  "interested",
  "meeting_requested",
  "meeting_booked",
  "follow_up_required",
  "not_interested",
  "out_of_office",
  "unsubscribe",
  "bounce",
  "other",
] as const;

export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];

export interface Classification {
  category: ReplyCategory;
  confidence: number;
  engine: Engine;
  /** Why this category was chosen, in plain words. */
  reason: string;
  /** True when the reply must stop the sequence immediately. */
  stopSequence: boolean;
  /** True when the address must be added to the suppression list. */
  suppress: boolean;
}

/**
 * Rules in priority order. The first match wins, so the ordering encodes
 * which mistakes are worst: treating an opt-out as interest is far more
 * damaging than treating interest as a general reply.
 */
const RULES: {
  category: ReplyCategory;
  pattern: RegExp;
  confidence: number;
  reason: string;
  stopSequence: boolean;
  suppress: boolean;
}[] = [
  {
    category: "unsubscribe",
    pattern: /\b(unsubscribe|opt[\s-]?out|remove me|take me off|stop (?:emailing|contacting|messaging) me|do not (?:contact|email) me (?:again)?|no longer wish to receive|delete my (?:data|details)|erase my data)\b/i,
    confidence: 0.97,
    reason: "Contains an explicit opt-out request.",
    stopSequence: true,
    suppress: true,
  },
  {
    category: "unsubscribe",
    pattern: /\b(gdpr|data protection|ico|information commissioner|right to be forgotten|subject access)\b/i,
    confidence: 0.85,
    reason: "Raises data protection rights, which is treated as an opt-out until a human reviews it.",
    stopSequence: true,
    suppress: true,
  },
  {
    category: "bounce",
    pattern: /\b(mail delivery (?:failed|subsystem)|undeliverable|delivery status notification|address not found|user unknown|mailbox (?:unavailable|full)|recipient (?:rejected|not found)|550 5\.\d\.\d|no such user)\b/i,
    confidence: 0.95,
    reason: "Appears to be a delivery failure notification rather than a human reply.",
    stopSequence: true,
    suppress: false,
  },
  {
    category: "out_of_office",
    pattern: /\b(out of (?:the )?office|annual leave|on (?:holiday|vacation|maternity|paternity|sick) leave|away from (?:my|the) (?:desk|office)|auto(?:matic)?[\s-]?reply|currently away|limited access to email|i am away until|returning on)\b/i,
    confidence: 0.9,
    reason: "Appears to be an automatic out-of-office reply, so the sequence is paused rather than stopped.",
    stopSequence: false,
    suppress: false,
  },
  {
    category: "not_interested",
    pattern: /\b(not interested|no thank(?:s| you)|we(?:'re| are) (?:all )?(?:set|sorted|covered|happy with)|already (?:have|use|work with)|no need|not (?:for us|right now|something we)|we have an (?:agency|in[\s-]?house)|please don'?t|not a (?:fit|priority))\b/i,
    confidence: 0.85,
    reason: "States a decline. Not an opt-out, so the address is not suppressed automatically.",
    stopSequence: true,
    suppress: false,
  },
  {
    category: "meeting_booked",
    pattern: /\b(i(?:'ve| have) (?:booked|accepted)|invite (?:accepted|sent)|see you (?:on|at)|that(?:'s| is) (?:now )?(?:in|on) (?:my|the) (?:diary|calendar)|calendar invite|confirmed for)\b/i,
    confidence: 0.8,
    reason: "Refers to a confirmed appointment.",
    stopSequence: true,
    suppress: false,
  },
  {
    category: "meeting_requested",
    // Deliberately generous about phrasing: a request to talk is the single
    // most valuable thing in the inbox, and the cost of routing one to
    // "other" is a missed opportunity, while the cost of a false positive is
    // only that a salesperson reads it a moment sooner.
    pattern: /\b(happy to (?:chat|talk|speak|jump|have|arrange|set up|book|discuss|find)|(?:let(?:'s| us)?|we could|shall we|can we|could we)[^.!?]{0,24}(?:call|chat|meeting|catch[\s-]?up|speak|talk)|when (?:are|would) you (?:free|available)|send (?:me |us |over |across |through )*(?:some |your |a few |over )*(?:times|availability|dates|slots|a link)|book (?:a|some) time|calendly|what does your diary|put (?:some|a) time in|up for a (?:call|chat)|open to a (?:call|chat)|free (?:for|to have) a (?:call|chat)|diary|schedule a (?:call|chat|meeting))\b/i,
    confidence: 0.85,
    reason: "Asks to arrange a conversation.",
    stopSequence: true,
    suppress: false,
  },
  {
    category: "interested",
    pattern: /\b(interested|tell me more|sounds (?:good|interesting|useful)|would like to (?:know|hear|see) more|send (?:me |us )?(?:more |over |across )*(?:info|information|details|a proposal|a quote|pricing|prices|examples)|how much|what (?:would|does) (?:this|it|that) cost|keen to|worth a (?:look|conversation)|yes please)\b/i,
    confidence: 0.8,
    reason: "Expresses interest or asks for more information.",
    stopSequence: true,
    suppress: false,
  },
  {
    category: "follow_up_required",
    pattern: /\b(not (?:the )?right (?:time|person)|try (?:me|us) (?:again|in)|circle back|revisit|next (?:quarter|year|month)|speak to (?:my|our)|forward(?:ed|ing) (?:this|it) to|cc(?:'?ing|ed)|the person (?:you want|to speak to)|check with)\b/i,
    confidence: 0.75,
    reason: "Defers or redirects, so a human follow-up is needed.",
    stopSequence: true,
    suppress: false,
  },
];

/** Classifies a reply using rules alone. */
export function classifyReplyDeterministically(text: string, subject?: string): Classification {
  const haystack = `${subject ?? ""}\n${text}`;

  for (const rule of RULES) {
    if (rule.pattern.test(haystack)) {
      return {
        category: rule.category,
        confidence: rule.confidence,
        engine: "deterministic",
        reason: rule.reason,
        stopSequence: rule.stopSequence,
        suppress: rule.suppress,
      };
    }
  }

  return {
    category: "other",
    confidence: 0.3,
    engine: "deterministic",
    reason: "No clear signal matched. A human should read this one.",
    // Any human reply stops the sequence: continuing to mail someone who has
    // written back is the fastest way to be marked as spam.
    stopSequence: true,
    suppress: false,
  };
}

const classificationSchema = z.object({
  category: z.enum(REPLY_CATEGORIES),
  confidence: z.number().min(0).max(1),
  reason: z.string().describe("One sentence on what in the message decided it."),
});

/**
 * Classifies a reply. An opt-out, bounce or out-of-office identified by the
 * rules is final — the model is not consulted and cannot overturn it, because
 * failing to honour an opt-out is both a legal problem and a betrayal of the
 * person who asked.
 */
export async function classifyReply(text: string, subject?: string): Promise<Classification> {
  const rules = classifyReplyDeterministically(text, subject);

  if (rules.category === "unsubscribe" || rules.category === "bounce" || rules.category === "out_of_office") {
    return rules;
  }

  const refined = await tryGenerateObject({
    schema: classificationSchema,
    fast: true,
    system: `
You classify replies to B2B cold outreach so a salesperson's inbox can be triaged.

Categories:
- interested: wants to know more, or asks about cost or detail
- meeting_requested: asks to arrange a call or meeting
- meeting_booked: confirms a time is already arranged
- follow_up_required: defers, redirects to a colleague, or says "not now"
- not_interested: declines
- out_of_office: an automatic away message
- unsubscribe: asks to be removed, or invokes data protection rights
- bounce: a delivery failure notice, not a person
- other: anything else, including a question that fits none of the above

Be conservative. If a message both declines and asks to be removed, it is unsubscribe.
If you are unsure between interested and other, choose other — a false positive wastes
a salesperson's attention and may embarrass them.
`.trim(),
    prompt: `Subject: ${subject ?? "(none)"}\n\nBody:\n"""\n${text.slice(0, 4000)}\n"""`,
  });

  if (!refined) return rules;

  // The model may not downgrade an opt-out that the rules did not catch but it
  // did: an unsubscribe from either source suppresses.
  const suppress = refined.category === "unsubscribe";
  return {
    category: refined.category,
    confidence: refined.confidence,
    engine: "ai",
    reason: refined.reason,
    stopSequence: refined.category !== "out_of_office",
    suppress,
  };
}

/* -------------------------------------------------------------------------- */
/*  Reply drafting                                                            */
/* -------------------------------------------------------------------------- */

export interface ReplyDraftContext {
  seller: {
    companyName: string;
    senderName: string;
    senderJobTitle?: string;
    approvedClaims: string[];
    prohibitedClaims: string[];
  };
  service?: { name: string; description?: string | null; quotablePrice?: string };
  prospect: { companyName: string; contactFirstName?: string | null };
  category: ReplyCategory;
  /** The conversation so far, oldest first. */
  thread: { direction: "outbound" | "inbound"; body: string; at: string }[];
  /** Booking link to offer, where one is configured. */
  bookingUrl?: string;
}

export interface ReplyDraft {
  body: string;
  engine: Engine;
  /** Anything the salesperson must decide before this is sent. */
  requiresDecision: string[];
}

const draftSchema = z.object({
  body: z.string().describe("The reply, plain text, with a sign-off. Under 120 words."),
  requiresDecision: z
    .array(z.string())
    .describe("Anything the human must settle before sending: a price, a commitment, a date, a claim you could not make."),
});

/**
 * Drafts a reply. The draft is never sent automatically — it is stored for a
 * human to approve, because a reply goes out under a real person's name into a
 * conversation a stranger chose to start.
 */
export async function draftReply(context: ReplyDraftContext): Promise<ReplyDraft> {
  const first = context.prospect.contactFirstName;
  const greeting = first ? `Hi ${first},` : "Hello,";
  const signoff = `\n\nBest regards,\n${context.seller.senderName}${context.seller.senderJobTitle ? `\n${context.seller.senderJobTitle}` : ""}\n${context.seller.companyName}`;

  const templates: Record<ReplyCategory, { body: string; decisions: string[] }> = {
    interested: {
      body: `${greeting}\n\nThanks for coming back to me — glad it's of interest.\n\n${context.bookingUrl ? `The easiest next step is a short call. You can pick a time that suits here: ${context.bookingUrl}` : "Would a short call suit? Let me know a couple of times that work and I'll send an invite."}\n\nIf it's easier to answer by email, tell me what you'd most like to know and I'll come back on that.`,
      decisions: context.service?.quotablePrice
        ? []
        : ["They may ask about cost. No quotable price is set for this service, so decide what to say before sending."],
    },
    meeting_requested: {
      body: `${greeting}\n\nThanks — happy to set something up.\n\n${context.bookingUrl ? `Here are my open times: ${context.bookingUrl}. Pick whatever suits and it will land in both diaries.` : "Let me know two or three times that work for you this week or next and I'll send an invite."}`,
      decisions: context.bookingUrl ? [] : ["No booking link is configured. Confirm your availability before sending."],
    },
    meeting_booked: {
      body: `${greeting}\n\nThat's in the diary — thanks. I'll send a short agenda beforehand so we use the time well.\n\nIf anything changes in the meantime, just let me know.`,
      decisions: ["Confirm the meeting record is correct in Meetings before sending."],
    },
    follow_up_required: {
      body: `${greeting}\n\nThanks for the steer, that's helpful.\n\nI'll leave it there for now and come back at a more useful point. If it would be better to speak to someone else in the meantime, point me their way and I'll approach them directly.`,
      decisions: ["Set a follow-up reminder for the right date before sending."],
    },
    not_interested: {
      body: `${greeting}\n\nUnderstood — thanks for letting me know, I appreciate the reply.\n\nI won't chase you on this. If anything changes you know where we are.`,
      decisions: [
        "They declined but did not ask to be removed. Decide whether to add them to the suppression list.",
      ],
    },
    out_of_office: {
      body: "",
      decisions: ["This is an automatic reply. No response is needed; the sequence resumes on their return."],
    },
    unsubscribe: {
      body: "",
      decisions: [
        "This is an opt-out. It has been actioned on the suppression list. Do not send a reply unless they asked a question.",
      ],
    },
    bounce: {
      body: "",
      decisions: ["This is a delivery failure, not a person. No reply should be sent."],
    },
    other: {
      body: `${greeting}\n\nThanks for getting back to me.`,
      decisions: ["This reply did not fit a category. Read it and write the response yourself."],
    },
  };

  const template = templates[context.category];
  const fallback: ReplyDraft = {
    body: template.body ? `${template.body}${signoff}` : "",
    engine: "deterministic",
    requiresDecision: template.decisions,
  };

  // Categories where a reply should not be drafted at all.
  if (!template.body) return fallback;

  const drafted = await tryGenerateObject({
    schema: draftSchema,
    system: `
You draft a reply for a salesperson to review and send. You are not sending it.

${HONESTY_RULES}

- British English, plain, under 120 words, no exclamation marks.
- Answer what they actually asked. Do not re-pitch.
- ${context.service?.quotablePrice ? `You may state this price if asked: ${context.service.quotablePrice}.` : "You may NOT state any price. If they asked about cost, say a colleague will confirm, and put it in requiresDecision."}
- Never agree a discount, a deadline, a deliverable or a contractual term. Put any such
  request in requiresDecision and leave it out of the body.
- Never claim a capability beyond the approved claims list.
- End with a sign-off for ${context.seller.senderName}.
`.trim(),
    prompt: `
Sender: ${context.seller.senderName}${context.seller.senderJobTitle ? `, ${context.seller.senderJobTitle}` : ""} at ${context.seller.companyName}
Approved claims: ${context.seller.approvedClaims.join(" | ") || "none supplied"}
Never say: ${context.seller.prohibitedClaims.join(" | ") || "nothing specified"}
Service discussed: ${context.service?.name ?? "none specified"}
Booking link: ${context.bookingUrl ?? "none configured"}
Reply category: ${context.category}

Conversation so far (oldest first):
${context.thread.map((m) => `[${m.direction === "outbound" ? "US" : "THEM"} ${m.at}]\n${m.body.slice(0, 1500)}`).join("\n\n---\n\n")}
`.trim(),
  });

  if (!drafted) return fallback;

  return {
    body: drafted.body,
    engine: "ai",
    requiresDecision: [...new Set([...drafted.requiresDecision, ...template.decisions])],
  };
}
