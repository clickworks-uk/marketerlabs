import { and, asc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  auditLog,
  campaignProspects,
  campaignSteps,
  campaigns,
  companies,
  contacts,
  dataPoints,
  emailEvents,
  mailboxes,
  messages,
  sendingDomains,
  stepVariants,
  threads,
  unsubscribeTokens,
} from "@/lib/db/schema";
import { config } from "@/lib/config";
import { isSuppressed, settingsFor, suppress } from "@/lib/compliance";
import { resolveSendingProvider } from "@/lib/providers/sending";
import { emailDomain, normaliseEmail } from "@/lib/providers/normalise";
import { raiseAutomationEvent } from "@/lib/automation";

/**
 * The outbound sending engine.
 *
 * One function decides whether a given message may be sent, and everything
 * goes through it. The checks are ordered so that the irreversible ones come
 * first: suppression, then data-use permission, then geography, then the
 * mailbox's own health and limits.
 */

export interface SendDecision {
  allowed: boolean;
  reason?: string;
  /** Set when the prospect should be removed from the campaign entirely. */
  terminal?: boolean;
}

/** Replaces personalisation variables, reporting any it could not fill. */
export function renderTemplate(
  template: string,
  variables: Record<string, string | null | undefined>,
): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  const text = template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, key: string) => {
    if (key === "unsubscribe") return match; // Substituted later, per recipient.
    const value = variables[key];
    if (value === undefined || value === null || value === "") {
      unresolved.push(key);
      return "";
    }
    return value;
  });
  return { text: text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n"), unresolved };
}

export const PERSONALISATION_VARIABLES = [
  { token: "firstName", description: "Contact's first name" },
  { token: "lastName", description: "Contact's last name" },
  { token: "fullName", description: "Contact's full name" },
  { token: "jobTitle", description: "Contact's job title" },
  { token: "companyName", description: "Prospect company name" },
  { token: "companyCity", description: "Prospect town or city" },
  { token: "companyIndustry", description: "Prospect industry" },
  { token: "companyWebsite", description: "Prospect website" },
  { token: "senderName", description: "Your name" },
  { token: "senderCompany", description: "Your company name" },
  { token: "unsubscribe", description: "One-click opt-out link (always required)" },
] as const;

/**
 * Decides whether one message may leave. Called immediately before every send,
 * never cached — a prospect who unsubscribed thirty seconds ago must not be
 * mailed because the queue was built before that.
 */
export async function maySend(options: {
  organisationId: string;
  campaignId: string;
  contactId: string;
  mailboxId: string;
}): Promise<SendDecision> {
  const db = await getDb();

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.organisationId, options.organisationId), eq(contacts.id, options.contactId)))
    .limit(1);
  const contact = contactRows[0];

  if (!contact) return { allowed: false, reason: "Contact no longer exists.", terminal: true };
  if (contact.isErased) {
    return { allowed: false, reason: "This contact's data has been erased on request.", terminal: true };
  }
  if (!contact.email) return { allowed: false, reason: "No email address is held.", terminal: true };

  /* 1. Suppression — the check that must never be skipped. */
  const suppression = await isSuppressed(options.organisationId, contact.email, options.campaignId);
  if (suppression.suppressed) {
    return {
      allowed: false,
      reason: `Address is suppressed (${suppression.reason}).`,
      terminal: true,
    };
  }

  /* 2. Verification state. An address known to be bad is never mailed. */
  if (contact.emailVerificationStatus === "invalid") {
    return { allowed: false, reason: "Address failed verification.", terminal: true };
  }

  /* 3. Data-use permission from provenance. If the provider's terms do not
        permit outreach, the record cannot be mailed whatever else is true. */
  const restricted = await db
    .select({ provider: dataPoints.provider })
    .from(dataPoints)
    .where(
      and(
        eq(dataPoints.entityType, "contact"),
        eq(dataPoints.entityId, options.contactId),
        eq(dataPoints.field, "email"),
        sql`(${dataPoints.usageRestrictions} ->> 'allowedForOutreach') = 'false'`,
      ),
    )
    .limit(1);

  if (restricted.length) {
    return {
      allowed: false,
      reason: `The terms recorded for this address (source: ${restricted[0].provider}) do not permit use for outreach.`,
      terminal: true,
    };
  }

  /* 4. Campaign state and geography. */
  const campaignRows = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, options.campaignId))
    .limit(1);
  const campaign = campaignRows[0];
  if (!campaign) return { allowed: false, reason: "Campaign no longer exists.", terminal: true };
  if (campaign.status !== "running") {
    return { allowed: false, reason: `Campaign is ${campaign.status}.` };
  }

  const hasBlockers = campaign.complianceFlags.some((f) => f.severity === "blocker");
  if (hasBlockers && !campaign.complianceClearedAt) {
    return { allowed: false, reason: "Campaign has unresolved compliance blockers." };
  }

  if (campaign.permittedCountries.length) {
    const companyRows = contact.companyId
      ? await db
          .select({ country: companies.country })
          .from(companies)
          .where(eq(companies.id, contact.companyId))
          .limit(1)
      : [];
    const country = contact.country ?? companyRows[0]?.country;
    if (!country) {
      return {
        allowed: false,
        reason: "No country is held for this prospect, so the campaign's geographic rules cannot be applied.",
        terminal: true,
      };
    }
    if (!campaign.permittedCountries.includes(country)) {
      return {
        allowed: false,
        reason: `${country} is not among this campaign's permitted countries.`,
        terminal: true,
      };
    }
  }

  /* 5. Mailbox health and limits. */
  const mailboxRows = await db.select().from(mailboxes).where(eq(mailboxes.id, options.mailboxId)).limit(1);
  const mailbox = mailboxRows[0];
  if (!mailbox) return { allowed: false, reason: "Sending mailbox no longer exists." };
  if (mailbox.status !== "connected") return { allowed: false, reason: `Mailbox is ${mailbox.status}.` };
  if (mailbox.healthState === "halted") {
    return { allowed: false, reason: `Mailbox sending is halted: ${mailbox.healthNote ?? "health check failed"}.` };
  }

  const today = new Date().toISOString().slice(0, 10);
  const sentToday = mailbox.sentTodayDate === today ? mailbox.sentToday : 0;
  if (sentToday >= mailbox.dailySendLimit) {
    return { allowed: false, reason: `Mailbox has reached its daily limit of ${mailbox.dailySendLimit}.` };
  }

  if (mailbox.lastSendAt) {
    const since = (Date.now() - mailbox.lastSendAt.getTime()) / 1000;
    if (since < mailbox.minSecondsBetweenSends) {
      return {
        allowed: false,
        reason: `Minimum gap between sends not yet elapsed (${Math.ceil(mailbox.minSecondsBetweenSends - since)}s remaining).`,
      };
    }
  }

  /* 6. Primary business domain protection. */
  if (mailbox.domainId) {
    const domainRows = await db
      .select()
      .from(sendingDomains)
      .where(eq(sendingDomains.id, mailbox.domainId))
      .limit(1);
    const domain = domainRows[0];
    if (domain?.isPrimaryBusinessDomain && !domain.primaryDomainRiskAcceptedAt) {
      return {
        allowed: false,
        reason: `${domain.domain} looks like this organisation's primary business domain. Sending cold outbound from it risks the reputation of the domain your client mail and invoices depend on. Acknowledge the risk in Sending Infrastructure to proceed, or add a dedicated outbound domain.`,
      };
    }
  }

  /* 7. Send window. */
  const now = new Date();
  const day = now.getDay();
  const hour = now.getHours();
  if (!campaign.sendDays.includes(day)) {
    return { allowed: false, reason: "Outside this campaign's sending days." };
  }
  if (hour < campaign.sendWindowStartHour || hour >= campaign.sendWindowEndHour) {
    return {
      allowed: false,
      reason: `Outside the sending window (${campaign.sendWindowStartHour}:00–${campaign.sendWindowEndHour}:00).`,
    };
  }

  return { allowed: true };
}

/** Issues a one-click unsubscribe URL for a recipient. */
export async function unsubscribeUrlFor(options: {
  organisationId: string;
  contactId: string;
  campaignId?: string;
}): Promise<string> {
  const db = await getDb();
  const token = crypto.randomUUID().replace(/-/g, "");
  await db.insert(unsubscribeTokens).values({
    token,
    organisationId: options.organisationId,
    contactId: options.contactId,
    campaignId: options.campaignId,
  });
  return `${config.appUrl.replace(/\/$/, "")}/unsubscribe/${token}`;
}

/** Picks the next variant for a step, honouring the A/B weights. */
function pickVariant<T extends { weight: number; isActive: boolean }>(variants: T[], seed: number): T | undefined {
  const active = variants.filter((v) => v.isActive);
  if (!active.length) return undefined;
  const total = active.reduce((sum, v) => sum + Math.max(v.weight, 0), 0);
  if (total <= 0) return active[seed % active.length];
  // Deterministic by seed so the same prospect always gets the same variant
  // if the queue is rebuilt, which keeps A/B results honest.
  let point = seed % total;
  for (const variant of active) {
    point -= Math.max(variant.weight, 0);
    if (point < 0) return variant;
  }
  return active[active.length - 1];
}

/** Stable small integer from a uuid, used to assign variants. */
function seedFrom(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 100_000;
  return hash;
}

export interface TickResult {
  processed: number;
  sent: number;
  skipped: { contactId: string; reason: string }[];
  rehearsal: boolean;
}

/**
 * Processes every organisation that has a campaign running.
 *
 * This is what a schedule calls. It deliberately does not take an
 * organisation: a scheduled job has no session, and picking "the first
 * organisation" would quietly send for one customer and not the others.
 */
export async function tickAllOrganisations(limitPerOrganisation = 50): Promise<{
  organisations: number;
  processed: number;
  sent: number;
  rehearsal: boolean;
  perOrganisation: { organisationId: string; processed: number; sent: number; skipped: number }[];
}> {
  const db = await getDb();

  const running = await db
    .selectDistinct({ organisationId: campaigns.organisationId })
    .from(campaigns)
    .where(eq(campaigns.status, "running"));

  const perOrganisation: { organisationId: string; processed: number; sent: number; skipped: number }[] = [];
  let processed = 0;
  let sent = 0;

  for (const row of running) {
    try {
      const result = await tick(row.organisationId, limitPerOrganisation);
      processed += result.processed;
      sent += result.sent;
      perOrganisation.push({
        organisationId: row.organisationId,
        processed: result.processed,
        sent: result.sent,
        skipped: result.skipped.length,
      });
    } catch (error) {
      // One customer's failure must not stop the others being processed.
      console.error(`[outbound] tick failed for organisation ${row.organisationId}`, error);
      perOrganisation.push({ organisationId: row.organisationId, processed: 0, sent: 0, skipped: 0 });
    }
  }

  return { organisations: running.length, processed, sent, rehearsal: !config.liveSending, perOrganisation };
}

/**
 * Processes everything currently due across an organisation's running
 * campaigns. Designed to be called on a schedule, and safe to call at any
 * time: it only acts on prospects whose next send is already due.
 */
export async function tick(organisationId: string, limit = 50): Promise<TickResult> {
  const db = await getDb();
  const now = new Date();
  const result: TickResult = { processed: 0, sent: 0, skipped: [], rehearsal: !config.liveSending };

  const running = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.organisationId, organisationId), eq(campaigns.status, "running")));
  if (!running.length) return result;

  const campaignIds = running.map((c) => c.id);

  const due = await db
    .select()
    .from(campaignProspects)
    .where(
      and(
        inArray(campaignProspects.campaignId, campaignIds),
        inArray(campaignProspects.status, ["pending", "active"]),
        or(sql`${campaignProspects.nextSendAt} is null`, lte(campaignProspects.nextSendAt, now)),
      ),
    )
    .orderBy(asc(campaignProspects.nextSendAt))
    .limit(limit);

  for (const prospect of due) {
    result.processed += 1;
    const outcome = await sendNextStep({ organisationId, prospectId: prospect.id });
    if (outcome.sent) result.sent += 1;
    else if (outcome.reason) result.skipped.push({ contactId: prospect.contactId, reason: outcome.reason });
  }

  return result;
}

/**
 * Sends the next due step for one enrolled prospect, or records why it could
 * not. Everything about one send lives here: variant choice, rendering,
 * permission, the provider call, the event, the activity and the counters.
 */
export async function sendNextStep(options: {
  organisationId: string;
  prospectId: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const db = await getDb();

  const prospectRows = await db
    .select()
    .from(campaignProspects)
    .where(eq(campaignProspects.id, options.prospectId))
    .limit(1);
  const prospect = prospectRows[0];
  if (!prospect) return { sent: false, reason: "Enrolment not found." };

  const campaignRows = await db.select().from(campaigns).where(eq(campaigns.id, prospect.campaignId)).limit(1);
  const campaign = campaignRows[0];
  if (!campaign) return { sent: false, reason: "Campaign not found." };

  const nextStepNumber = prospect.currentStepNumber + 1;
  const stepRows = await db
    .select()
    .from(campaignSteps)
    .where(and(eq(campaignSteps.campaignId, campaign.id), eq(campaignSteps.stepNumber, nextStepNumber)))
    .limit(1);
  const step = stepRows[0];

  if (!step) {
    await db
      .update(campaignProspects)
      .set({ status: "completed", completedAt: new Date(), nextSendAt: null })
      .where(eq(campaignProspects.id, prospect.id));
    return { sent: false, reason: "Sequence complete." };
  }

  /* Choose a mailbox from the campaign's rotation, by load. */
  const mailboxIds = campaign.mailboxIds;
  if (!mailboxIds.length) return { sent: false, reason: "No mailbox is attached to this campaign." };

  const availableMailboxes = await db
    .select()
    .from(mailboxes)
    .where(and(inArray(mailboxes.id, mailboxIds), eq(mailboxes.status, "connected")))
    .orderBy(asc(mailboxes.sentToday));

  if (!availableMailboxes.length) return { sent: false, reason: "No connected mailbox is available." };

  let chosenMailbox: typeof availableMailboxes[number] | undefined;
  let lastReason: string | undefined;
  for (const candidate of availableMailboxes) {
    const decision = await maySend({
      organisationId: options.organisationId,
      campaignId: campaign.id,
      contactId: prospect.contactId,
      mailboxId: candidate.id,
    });
    if (decision.allowed) {
      chosenMailbox = candidate;
      break;
    }
    lastReason = decision.reason;
    if (decision.terminal) {
      // A terminal reason is about the prospect, not the mailbox, so trying
      // another mailbox would be pointless and would re-run the checks.
      await db
        .update(campaignProspects)
        .set({ status: "skipped", skipReason: decision.reason, nextSendAt: null })
        .where(eq(campaignProspects.id, prospect.id));
      return { sent: false, reason: decision.reason };
    }
  }

  if (!chosenMailbox) {
    // Retryable: try again in fifteen minutes rather than dropping the prospect.
    await db
      .update(campaignProspects)
      .set({ nextSendAt: new Date(Date.now() + 15 * 60 * 1000) })
      .where(eq(campaignProspects.id, prospect.id));
    return { sent: false, reason: lastReason };
  }

  /* Render. */
  const variants = await db.select().from(stepVariants).where(eq(stepVariants.stepId, step.id));
  const variant = pickVariant(variants, seedFrom(prospect.id));
  if (!variant) return { sent: false, reason: "This step has no active content." };

  const contactRows = await db.select().from(contacts).where(eq(contacts.id, prospect.contactId)).limit(1);
  const contact = contactRows[0];
  if (!contact?.email) return { sent: false, reason: "Contact has no email address." };

  const companyRows = contact.companyId
    ? await db.select().from(companies).where(eq(companies.id, contact.companyId)).limit(1)
    : [];
  const company = companyRows[0];

  const variables: Record<string, string | null | undefined> = {
    firstName: contact.firstName,
    lastName: contact.lastName,
    fullName: [contact.firstName, contact.lastName].filter(Boolean).join(" ") || null,
    jobTitle: contact.jobTitle,
    companyName: company?.name,
    companyCity: company?.city,
    companyIndustry: company?.industry,
    companyWebsite: company?.website,
    senderName: chosenMailbox.fromName,
    senderCompany: campaign.name,
  };

  const renderedSubject = renderTemplate(variant.subject ?? "", variables);
  const renderedBody = renderTemplate(variant.body, variables);

  // A message with an unfilled variable would go out with a gap in it, which
  // reads as careless at best and as a mail-merge failure at worst. It is held
  // rather than sent.
  if (renderedBody.unresolved.length || renderedSubject.unresolved.length) {
    const missing = [...new Set([...renderedBody.unresolved, ...renderedSubject.unresolved])];
    await db
      .update(campaignProspects)
      .set({ status: "skipped", skipReason: `Missing personalisation data: ${missing.join(", ")}.`, nextSendAt: null })
      .where(eq(campaignProspects.id, prospect.id));
    return { sent: false, reason: `Missing personalisation data: ${missing.join(", ")}.` };
  }

  const unsubscribeUrl = await unsubscribeUrlFor({
    organisationId: options.organisationId,
    contactId: contact.id,
    campaignId: campaign.id,
  });
  const body = renderedBody.text.replace(/\{\{\s*unsubscribe\s*\}\}/g, unsubscribeUrl);

  /* Thread. */
  const existingThread = await db
    .select({ id: threads.id })
    .from(threads)
    .where(and(eq(threads.campaignId, campaign.id), eq(threads.contactId, contact.id)))
    .limit(1);

  const threadId =
    existingThread[0]?.id ??
    (
      await db
        .insert(threads)
        .values({
          organisationId: options.organisationId,
          contactId: contact.id,
          companyId: contact.companyId,
          campaignId: campaign.id,
          mailboxId: chosenMailbox.id,
          subject: renderedSubject.text,
        })
        .returning({ id: threads.id })
    )[0].id;

  /* Record the message before attempting the send, so a provider failure
     leaves a visible record rather than a silent gap. */
  const inserted = await db
    .insert(messages)
    .values({
      organisationId: options.organisationId,
      threadId,
      campaignId: campaign.id,
      stepId: step.id,
      variantId: variant.id,
      contactId: contact.id,
      mailboxId: chosenMailbox.id,
      direction: "outbound",
      fromAddress: chosenMailbox.fromAddress,
      toAddress: contact.email,
      subject: renderedSubject.text,
      body,
      status: "queued",
      generatedBy: variant.generatedBy,
      scheduledFor: new Date(),
    })
    .returning({ id: messages.id });
  const messageId = inserted[0].id;

  const provider = resolveSendingProvider(chosenMailbox.provider);
  const sendResult = await provider.send(
    {
      from: chosenMailbox.fromAddress,
      fromName: chosenMailbox.fromName,
      to: contact.email,
      replyTo: chosenMailbox.replyToAddress ?? undefined,
      subject: renderedSubject.text,
      text: body,
      listUnsubscribeUrl: unsubscribeUrl,
    },
    chosenMailbox.credentialRef ?? undefined,
  );

  if (!sendResult.accepted) {
    await db
      .update(messages)
      .set({ status: "failed", failureReason: sendResult.error })
      .where(eq(messages.id, messageId));
    await db.insert(emailEvents).values({
      organisationId: options.organisationId,
      messageId,
      campaignId: campaign.id,
      mailboxId: chosenMailbox.id,
      type: "failed",
      detail: sendResult.error,
    });
    await db
      .update(campaignProspects)
      .set({ nextSendAt: new Date(Date.now() + 60 * 60 * 1000) })
      .where(eq(campaignProspects.id, prospect.id));
    return { sent: false, reason: sendResult.error };
  }

  const sentAt = new Date();
  await db
    .update(messages)
    .set({ status: "sent", sentAt, providerMessageId: sendResult.providerMessageId })
    .where(eq(messages.id, messageId));

  await db.insert(emailEvents).values({
    organisationId: options.organisationId,
    messageId,
    campaignId: campaign.id,
    mailboxId: chosenMailbox.id,
    type: "sent",
    detail: sendResult.rehearsal
      ? "Rehearsal mode: recorded and counted, but not transmitted to any provider."
      : `Accepted by ${provider.name}.`,
  });

  /* Counters. */
  const today = sentAt.toISOString().slice(0, 10);
  await db
    .update(mailboxes)
    .set({
      sentToday: chosenMailbox.sentTodayDate === today ? chosenMailbox.sentToday + 1 : 1,
      sentTodayDate: today,
      lastSendAt: sentAt,
    })
    .where(eq(mailboxes.id, chosenMailbox.id));

  await db
    .update(threads)
    .set({ lastMessageAt: sentAt })
    .where(eq(threads.id, threadId));

  /* Schedule the following step. */
  const followingStep = await db
    .select({ delayDays: campaignSteps.delayDays })
    .from(campaignSteps)
    .where(and(eq(campaignSteps.campaignId, campaign.id), eq(campaignSteps.stepNumber, nextStepNumber + 1)))
    .limit(1);

  await db
    .update(campaignProspects)
    .set({
      status: followingStep.length ? "active" : "completed",
      currentStepNumber: nextStepNumber,
      nextSendAt: followingStep.length
        ? new Date(Date.now() + Math.max(followingStep[0].delayDays, 1) * 24 * 60 * 60 * 1000)
        : null,
      completedAt: followingStep.length ? null : sentAt,
    })
    .where(eq(campaignProspects.id, prospect.id));

  await db.insert(activities).values({
    organisationId: options.organisationId,
    type: "email_sent",
    summary: `Step ${nextStepNumber} sent to ${contact.email}${sendResult.rehearsal ? " (rehearsal)" : ""}`,
    detail: { campaignId: campaign.id, variant: variant.label, subject: renderedSubject.text },
    actorType: "system",
    companyId: contact.companyId,
    contactId: contact.id,
    campaignId: campaign.id,
  });

  await raiseAutomationEvent(options.organisationId, "email.sent", {
    campaignId: campaign.id,
    contactId: contact.id,
    stepNumber: nextStepNumber,
    rehearsal: Boolean(sendResult.rehearsal),
  });

  return { sent: true };
}

/* -------------------------------------------------------------------------- */
/*  Inbound                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Records an inbound reply, classifies it, stops the sequence and applies any
 * suppression the reply demands. This is the path by which a recipient's wishes
 * actually take effect, so it errs towards stopping.
 */
export async function recordInboundReply(options: {
  organisationId: string;
  fromAddress: string;
  toAddress: string;
  subject?: string;
  body: string;
  receivedAt?: Date;
  providerMessageId?: string;
  bounce?: { type: "hard" | "soft" | "block"; detail?: string };
}): Promise<{ threadId?: string; category: string }> {
  const db = await getDb();
  const { classifyReply } = await import("@/lib/ai/replies");
  const from = normaliseEmail(options.fromAddress) ?? options.fromAddress;
  const receivedAt = options.receivedAt ?? new Date();

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.organisationId, options.organisationId), eq(contacts.email, from)))
    .limit(1);
  const contact = contactRows[0];

  const existingThread = contact
    ? await db
        .select({ id: threads.id, campaignId: threads.campaignId })
        .from(threads)
        .where(and(eq(threads.organisationId, options.organisationId), eq(threads.contactId, contact.id)))
        .orderBy(sql`${threads.lastMessageAt} desc`)
        .limit(1)
    : [];

  const classification = options.bounce
    ? {
        category: "bounce" as const,
        confidence: 1,
        engine: "deterministic" as const,
        reason: `Provider reported a ${options.bounce.type} bounce.`,
        stopSequence: true,
        suppress: options.bounce.type === "hard",
      }
    : await classifyReply(options.body, options.subject);

  const threadId =
    existingThread[0]?.id ??
    (
      await db
        .insert(threads)
        .values({
          organisationId: options.organisationId,
          contactId: contact?.id,
          companyId: contact?.companyId,
          campaignId: existingThread[0]?.campaignId,
          subject: options.subject,
          category: classification.category,
          categoryConfidence: classification.confidence,
          categoryEngine: classification.engine,
          hasUnread: true,
          lastMessageAt: receivedAt,
        })
        .returning({ id: threads.id })
    )[0].id;

  await db.insert(messages).values({
    organisationId: options.organisationId,
    threadId,
    contactId: contact?.id,
    direction: "inbound",
    fromAddress: from,
    toAddress: options.toAddress,
    subject: options.subject,
    body: options.body,
    status: "received",
    receivedAt,
    providerMessageId: options.providerMessageId,
  });

  await db
    .update(threads)
    .set({
      category: classification.category,
      categoryConfidence: classification.confidence,
      categoryEngine: classification.engine,
      hasUnread: true,
      lastMessageAt: receivedAt,
      state: "open",
    })
    .where(eq(threads.id, threadId));

  await db.insert(emailEvents).values({
    organisationId: options.organisationId,
    campaignId: existingThread[0]?.campaignId,
    type: options.bounce ? "bounced" : "replied",
    bounceType: options.bounce?.type,
    detail: classification.reason,
    occurredAt: receivedAt,
  });

  /* Stop the sequence. Any human reply ends it; an out-of-office only pauses. */
  if (contact && classification.stopSequence) {
    await db
      .update(campaignProspects)
      .set({
        status: classification.category === "bounce" ? "bounced" : classification.category === "unsubscribe" ? "unsubscribed" : "replied",
        nextSendAt: null,
      })
      .where(and(eq(campaignProspects.contactId, contact.id), inArray(campaignProspects.status, ["pending", "active"])));
  } else if (contact && classification.category === "out_of_office") {
    // Resume after a week rather than abandoning the prospect.
    await db
      .update(campaignProspects)
      .set({ nextSendAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) })
      .where(and(eq(campaignProspects.contactId, contact.id), inArray(campaignProspects.status, ["pending", "active"])));
  }

  if (classification.suppress) {
    await suppress({
      organisationId: options.organisationId,
      email: from,
      reason:
        classification.category === "unsubscribe"
          ? "unsubscribed"
          : options.bounce?.type === "hard"
            ? "hard_bounced"
            : "manual",
      note: classification.reason,
    });
  }

  await recomputeMailboxHealth(options.organisationId);

  await raiseAutomationEvent(
    options.organisationId,
    options.bounce ? "email.bounced" : classification.category === "interested" || classification.category === "meeting_requested" ? "reply.classified_interested" : "reply.received",
    { contactId: contact?.id, threadId, category: classification.category },
  );

  return { threadId, category: classification.category };
}

/**
 * Recomputes bounce and complaint rates per mailbox and halts any that have
 * gone bad. Thresholds are conservative and the action is to stop sending,
 * because a mailbox that keeps sending through a bounce spike gets the whole
 * domain filtered.
 */
export async function recomputeMailboxHealth(organisationId: string): Promise<void> {
  const db = await getDb();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const stats = await db
    .select({
      mailboxId: emailEvents.mailboxId,
      sent: sql<number>`count(*) filter (where ${emailEvents.type} in ('sent','delivered'))::int`,
      bounced: sql<number>`count(*) filter (where ${emailEvents.type} = 'bounced')::int`,
      complained: sql<number>`count(*) filter (where ${emailEvents.type} = 'complained')::int`,
    })
    .from(emailEvents)
    .where(and(eq(emailEvents.organisationId, organisationId), sql`${emailEvents.occurredAt} >= ${since}`, isNotNull(emailEvents.mailboxId)))
    .groupBy(emailEvents.mailboxId);

  for (const row of stats) {
    if (!row.mailboxId || row.sent === 0) continue;
    const bounceRate = row.bounced / row.sent;
    const complaintRate = row.complained / row.sent;

    // Below 20 sends the rates are too noisy to act on, so health is held at
    // "healthy" rather than halting a mailbox on a single early bounce.
    const enoughVolume = row.sent >= 20;

    let healthState: "healthy" | "watch" | "at_risk" | "halted" = "healthy";
    let healthNote: string | null = null;

    if (enoughVolume) {
      if (complaintRate >= 0.003) {
        healthState = "halted";
        healthNote = `Complaint rate ${(complaintRate * 100).toFixed(2)}% over ${row.sent} sends. Sending halted; this is above the level at which mailbox providers begin filtering a sender outright.`;
      } else if (bounceRate >= 0.05) {
        healthState = "halted";
        healthNote = `Bounce rate ${(bounceRate * 100).toFixed(1)}% over ${row.sent} sends. Sending halted. Verify your list before resuming.`;
      } else if (bounceRate >= 0.03 || complaintRate >= 0.001) {
        healthState = "at_risk";
        healthNote = `Bounce rate ${(bounceRate * 100).toFixed(1)}%, complaint rate ${(complaintRate * 100).toFixed(2)}%. Both are approaching the level at which deliverability degrades.`;
      } else if (bounceRate >= 0.02) {
        healthState = "watch";
        healthNote = `Bounce rate ${(bounceRate * 100).toFixed(1)}% over ${row.sent} sends. Worth watching.`;
      }
    }

    await db
      .update(mailboxes)
      .set({ bounceRate, complaintRate, healthState, healthNote })
      .where(eq(mailboxes.id, row.mailboxId));

    if (healthState === "halted") {
      await db.insert(auditLog).values({
        organisationId,
        actorType: "system",
        action: "outbound.mailbox_halted",
        entityType: "mailbox",
        entityId: row.mailboxId,
        detail: { bounceRate, complaintRate, sent: row.sent, note: healthNote },
      });
    }
  }
}

/** Pauses, resumes or stops a campaign, with the reason on the record. */
export async function setCampaignStatus(options: {
  organisationId: string;
  campaignId: string;
  status: "running" | "paused" | "stopped";
  reason?: string;
  actorUserId?: string;
}): Promise<void> {
  const db = await getDb();
  await db
    .update(campaigns)
    .set({
      status: options.status,
      stoppedAt: options.status === "stopped" ? new Date() : null,
      stopReason: options.status === "stopped" ? options.reason : null,
      updatedAt: new Date(),
    })
    .where(and(eq(campaigns.organisationId, options.organisationId), eq(campaigns.id, options.campaignId)));

  if (options.status === "stopped") {
    // Stopping clears the queue: a stopped campaign must not resume sending
    // because someone pressed start again a month later.
    await db
      .update(campaignProspects)
      .set({ status: "stopped", nextSendAt: null })
      .where(and(eq(campaignProspects.campaignId, options.campaignId), inArray(campaignProspects.status, ["pending", "active"])));
  }

  await db.insert(auditLog).values({
    organisationId: options.organisationId,
    actorType: options.actorUserId ? "user" : "system",
    actorId: options.actorUserId,
    action: `outbound.campaign_${options.status}`,
    entityType: "campaign",
    entityId: options.campaignId,
    detail: { reason: options.reason },
  });

  await raiseAutomationEvent(
    options.organisationId,
    options.status === "running" ? "campaign.launched" : options.status === "paused" ? "campaign.paused" : "campaign.completed",
    { campaignId: options.campaignId, reason: options.reason },
  );
}

export { settingsFor, emailDomain };
