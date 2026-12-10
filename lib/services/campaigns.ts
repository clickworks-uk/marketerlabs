import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  campaignProspects,
  campaignSteps,
  campaigns,
  companies,
  contacts,
  emailEvents,
  leadScores,
  mailboxes,
  messages,
  prospectListMembers,
  researchFindings,
  researchProfiles,
  stepVariants,
} from "@/lib/db/schema";
import { assessCampaign, isSuppressed, settingsFor } from "@/lib/compliance";
import * as credits from "@/lib/credits";
import { brandContext } from "./session";
import { substantiatedClaims } from "./brand";
import { writeOutreach, type OutreachContext, type WritingStyle } from "@/lib/ai/outreach";
import { setCampaignStatus } from "@/lib/outbound/engine";

/**
 * Campaign construction and measurement.
 */

export async function createCampaign(options: {
  organisationId: string;
  userId?: string;
  name: string;
  objective: "book_meeting" | "start_conversation" | "promote_service" | "re_engage" | "event_invite" | "other";
  listId?: string;
  mailboxIds?: string[];
}): Promise<{ campaignId: string }> {
  const db = await getDb();
  const settings = await settingsFor(options.organisationId);

  const created = await db
    .insert(campaigns)
    .values({
      organisationId: options.organisationId,
      createdByUserId: options.userId,
      name: options.name,
      objective: options.objective,
      listId: options.listId,
      mailboxIds: options.mailboxIds ?? [],
      // Defaults inherited from compliance settings so a new campaign starts
      // from the organisation's own decisions rather than from nothing.
      senderPostalAddress: settings.organisationPostalAddress,
      unsubscribeFooter: settings.organisationPostalAddress
        ? `${settings.organisationPostalAddress}\nIf you would rather not hear from us, opt out here:`
        : undefined,
      permittedCountries: ["GB"],
    })
    .returning({ id: campaigns.id });

  return { campaignId: created[0].id };
}

/** Generates a sequence for a campaign, grounded in a sample prospect. */
export async function generateSequence(options: {
  organisationId: string;
  campaignId: string;
  userId?: string;
  steps: number;
  style: WritingStyle;
  abTest: boolean;
  serviceId?: string;
  /** Company whose research grounds the copy. Defaults to the best-scored. */
  sampleCompanyId?: string;
}): Promise<{ stepsCreated: number; engine: string; guardrails: { check: string; passed: boolean; detail: string }[] }> {
  const db = await getDb();
  const [campaignRows, brand, usableClaims] = await Promise.all([
    db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.organisationId, options.organisationId), eq(campaigns.id, options.campaignId)))
      .limit(1),
    brandContext(options.organisationId),
    substantiatedClaims(options.organisationId),
  ]);

  const campaign = campaignRows[0];
  if (!campaign) throw new Error("Campaign not found.");

  /* Pick the sample prospect the copy is written against. */
  let sampleCompanyId = options.sampleCompanyId;
  if (!sampleCompanyId && campaign.listId) {
    const member = await db
      .select({ companyId: prospectListMembers.companyId })
      .from(prospectListMembers)
      .leftJoin(leadScores, eq(leadScores.companyId, prospectListMembers.companyId))
      .where(eq(prospectListMembers.listId, campaign.listId))
      .orderBy(desc(sql`coalesce(${leadScores.score}, 0)`))
      .limit(1);
    sampleCompanyId = member[0]?.companyId ?? undefined;
  }

  const sampleCompany = sampleCompanyId
    ? (await db.select().from(companies).where(eq(companies.id, sampleCompanyId)).limit(1))[0]
    : undefined;

  const sampleContact = sampleCompanyId
    ? (
        await db
          .select()
          .from(contacts)
          .where(and(eq(contacts.companyId, sampleCompanyId), eq(contacts.isErased, false)))
          .limit(1)
      )[0]
    : undefined;

  /* Evidenced observations only — a hypothesis must never reach the writer. */
  const observations = sampleCompanyId
    ? await db
        .select({
          title: researchFindings.title,
          detail: researchFindings.detail,
          category: researchFindings.category,
          evidence: researchFindings.evidence,
        })
        .from(researchFindings)
        .innerJoin(researchProfiles, eq(researchFindings.profileId, researchProfiles.id))
        .where(
          and(
            eq(researchProfiles.companyId, sampleCompanyId),
            eq(researchFindings.kind, "observation"),
            inArray(researchFindings.severity, ["medium", "high"]),
          ),
        )
        .limit(4)
    : [];

  const service = options.serviceId
    ? brand.services.find((s) => s.id === options.serviceId)
    : brand.services[0];

  const mailbox = campaign.mailboxIds.length
    ? (await db.select().from(mailboxes).where(eq(mailboxes.id, campaign.mailboxIds[0])).limit(1))[0]
    : undefined;

  const context: OutreachContext = {
    seller: {
      companyName: brand.profile?.companyName ?? "our company",
      senderName: mailbox?.fromName ?? "the team",
      summary: brand.profile?.summary,
      positioning: brand.profile?.positioning,
      toneOfVoice: brand.profile?.toneOfVoice,
      // Only claims with evidence on file reach the writer. A claim the
      // organisation has typed in but not substantiated is deliberately
      // withheld: an objective claim needs evidence before it is made, and
      // a cold email is the worst place to discover you had none.
      approvedClaims: usableClaims,
      prohibitedClaims: brand.profile?.prohibitedClaims ?? [],
    },
    service: service
      ? {
          name: service.name,
          description: service.description,
          solvesFor: service.solvesFor,
          // A price reaches the writer only if the service is marked quotable.
          quotablePrice:
            service.priceIsQuotable && service.priceFrom
              ? `from ${service.priceCurrency} ${service.priceFrom}${service.priceModel === "monthly" ? " per month" : ""}`
              : undefined,
        }
      : undefined,
    prospect: {
      companyName: sampleCompany?.name ?? "{{companyName}}",
      contactFirstName: sampleContact?.firstName ?? "{{firstName}}",
      contactJobTitle: sampleContact?.jobTitle,
      industry: sampleCompany?.industry,
      city: sampleCompany?.city,
      website: sampleCompany?.website,
      employeeCount: sampleCompany?.employeeCount,
    },
    observations: observations.map((o) => ({
      title: o.title,
      detail: o.detail,
      category: o.category,
      evidenceSummary:
        o.evidence?.map((e) => e.measurement ?? e.excerpt ?? e.source).join("; ") ?? "measured during research",
    })),
    objective: campaign.objective,
    steps: options.steps,
    style: options.style,
    abTest: options.abTest,
    unsubscribeFooter: campaign.unsubscribeFooter ?? "You are receiving this as a business contact.",
  };

  const result = await writeOutreach(context);

  /* Replace the sequence wholesale. */
  await db.delete(campaignSteps).where(eq(campaignSteps.campaignId, options.campaignId));

  for (const step of result.steps) {
    const createdStep = await db
      .insert(campaignSteps)
      .values({
        campaignId: options.campaignId,
        stepNumber: step.stepNumber,
        kind: "email",
        delayDays: step.delayDays,
        stopOnReply: true,
        label: step.stepNumber === 1 ? "Opening email" : `Follow-up ${step.stepNumber - 1}`,
      })
      .returning({ id: campaignSteps.id });

    for (const variant of step.variants) {
      await db.insert(stepVariants).values({
        stepId: createdStep[0].id,
        label: variant.label,
        subject: variant.subject,
        body: variant.body,
        weight: 1,
        style: variant.style,
        generatedBy: result.engine === "ai" ? "ai" : "human",
      });
    }
  }

  if (result.engine === "ai") {
    await credits.charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_content_generation", quantity: 1 }],
      description: `Sequence generated for ${campaign.name}`,
      entityType: "campaign",
      entityId: options.campaignId,
      actorUserId: options.userId,
    });
  }

  await db.insert(activities).values({
    organisationId: options.organisationId,
    type: "outreach_generated",
    summary: `${result.steps.length}-step sequence generated for ${campaign.name} (${result.engine === "ai" ? "AI" : "templates"})`,
    detail: { style: options.style, abTest: options.abTest },
    campaignId: options.campaignId,
    actorType: result.engine === "ai" ? "ai_agent" : "system",
  });

  return { stepsCreated: result.steps.length, engine: result.engine, guardrails: result.guardrailReport };
}

/**
 * Enrols a list into a campaign, checking each prospect before adding them.
 * Prospects who cannot be mailed are enrolled as "skipped" with the reason, so
 * the user can see who was left out and why rather than wondering where they
 * went.
 */
export async function enrolList(options: {
  organisationId: string;
  campaignId: string;
  listId: string;
}): Promise<{ enrolled: number; skipped: { reason: string; count: number }[] }> {
  const db = await getDb();

  const members = await db
    .select({
      contactId: prospectListMembers.contactId,
      companyId: prospectListMembers.companyId,
    })
    .from(prospectListMembers)
    .where(eq(prospectListMembers.listId, options.listId));

  const contactIds = members.map((m) => m.contactId).filter((id): id is string => Boolean(id));
  if (!contactIds.length) return { enrolled: 0, skipped: [] };

  const contactRows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.organisationId, options.organisationId), inArray(contacts.id, contactIds)));

  let enrolled = 0;
  const skipReasons = new Map<string, number>();

  for (const contact of contactRows) {
    let skipReason: string | undefined;

    if (contact.isErased) skipReason = "Data erased on request";
    else if (!contact.email) skipReason = "No email address held";
    else if (contact.emailVerificationStatus === "invalid") skipReason = "Address failed verification";
    else {
      const suppression = await isSuppressed(options.organisationId, contact.email, options.campaignId);
      if (suppression.suppressed) skipReason = `Suppressed (${suppression.reason})`;
    }

    await db
      .insert(campaignProspects)
      .values({
        campaignId: options.campaignId,
        contactId: contact.id,
        companyId: contact.companyId,
        status: skipReason ? "skipped" : "pending",
        skipReason,
        nextSendAt: skipReason ? null : new Date(),
      })
      .onConflictDoNothing();

    if (skipReason) skipReasons.set(skipReason, (skipReasons.get(skipReason) ?? 0) + 1);
    else enrolled += 1;
  }

  return {
    enrolled,
    skipped: [...skipReasons.entries()].map(([reason, count]) => ({ reason, count })),
  };
}

/** Runs the compliance assessment and launches the campaign if it clears. */
export async function launchCampaign(options: {
  organisationId: string;
  campaignId: string;
  userId?: string;
}): Promise<{ launched: boolean; flags: Awaited<ReturnType<typeof assessCampaign>>["flags"] }> {
  const db = await getDb();
  const { flags, canLaunch } = await assessCampaign(options.organisationId, options.campaignId);

  if (!canLaunch) return { launched: false, flags };

  const stepCount = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(campaignSteps)
    .where(eq(campaignSteps.campaignId, options.campaignId));

  if ((stepCount[0]?.total ?? 0) === 0) {
    return {
      launched: false,
      flags: [
        ...flags,
        {
          code: "no_steps",
          severity: "blocker" as const,
          message: "This campaign has no email steps. Build the sequence before launching.",
          requiresLegalReview: false,
        },
      ],
    };
  }

  await db
    .update(campaigns)
    .set({
      complianceClearedAt: new Date(),
      complianceClearedBy: options.userId,
      startsAt: new Date(),
    })
    .where(eq(campaigns.id, options.campaignId));

  await setCampaignStatus({
    organisationId: options.organisationId,
    campaignId: options.campaignId,
    status: "running",
    actorUserId: options.userId,
  });

  return { launched: true, flags };
}

/* -------------------------------------------------------------------------- */
/*  Analytics                                                                 */
/* -------------------------------------------------------------------------- */

export interface CampaignMetrics {
  prospectsContacted: number;
  emailsSent: number;
  delivered: number;
  bounced: number;
  bounceRate: number;
  replies: number;
  replyRate: number;
  positiveReplies: number;
  positiveReplyRate: number;
  meetingsBooked: number;
  unsubscribes: number;
  unsubscribeRate: number;
  complaints: number;
  qualifiedOpportunities: number;
  wonRevenue: number;
  /** Recorded but deliberately not used as a success measure. */
  openEventsRecorded: number;
}

/**
 * Campaign measurement.
 *
 * Open rate is excluded from every headline here. Mail privacy features
 * pre-fetch images, so a recorded "open" may be a machine rather than a
 * person, and optimising towards it means optimising towards noise. Opens are
 * counted so the number is available, and labelled as unreliable where shown.
 */
export async function campaignMetrics(
  organisationId: string,
  campaignId?: string,
): Promise<CampaignMetrics> {
  const db = await getDb();
  const scope = campaignId ? eq(emailEvents.campaignId, campaignId) : sql`true`;

  const eventRows = await db
    .select({ type: emailEvents.type, total: sql<number>`count(*)::int` })
    .from(emailEvents)
    .where(and(eq(emailEvents.organisationId, organisationId), scope))
    .groupBy(emailEvents.type);

  const counts = new Map(eventRows.map((r) => [r.type, r.total]));

  const prospectScope = campaignId ? eq(campaignProspects.campaignId, campaignId) : sql`true`;
  const prospectRows = await db
    .select({ status: campaignProspects.status, total: sql<number>`count(*)::int` })
    .from(campaignProspects)
    .where(prospectScope)
    .groupBy(campaignProspects.status);
  const prospectCounts = new Map(prospectRows.map((r) => [r.status, r.total]));

  const contacted = await db
    .select({ total: sql<number>`count(distinct ${messages.contactId})::int` })
    .from(messages)
    .where(
      and(
        eq(messages.organisationId, organisationId),
        eq(messages.direction, "outbound"),
        inArray(messages.status, ["sent", "delivered"]),
        campaignId ? eq(messages.campaignId, campaignId) : sql`true`,
      ),
    );

  const positiveRows = await db.execute(
    sql`select count(*)::int as total
        from threads
        where organisation_id = ${organisationId}
          and category in ('interested', 'meeting_requested', 'meeting_booked')
          ${campaignId ? sql`and campaign_id = ${campaignId}` : sql``}`,
  );

  const meetingRows = await db.execute(
    sql`select count(*)::int as total
        from meetings m
        where m.organisation_id = ${organisationId}
          and m.status in ('confirmed', 'completed')
          ${campaignId ? sql`and m.thread_id in (select id from threads where campaign_id = ${campaignId})` : sql``}`,
  );

  const dealRows = await db.execute(
    sql`select
          count(*) filter (where stage in ('qualified','interested','meeting_booked','proposal_sent','won'))::int as qualified,
          coalesce(sum(won_revenue) filter (where stage = 'won'), 0)::int as won_revenue
        from deals
        where organisation_id = ${organisationId}
          ${campaignId ? sql`and source_campaign_id = ${campaignId}` : sql``}`,
  );

  const readRows = <T,>(result: unknown): T[] =>
    Array.isArray(result) ? (result as T[]) : (((result as { rows?: T[] }).rows ?? []) as T[]);

  const sent = (counts.get("sent") ?? 0) + (counts.get("delivered") ?? 0);
  const delivered = counts.get("delivered") ?? 0;
  const bounced = counts.get("bounced") ?? 0;
  const replies = counts.get("replied") ?? 0;
  const unsubscribes = counts.get("unsubscribed") ?? (prospectCounts.get("unsubscribed") ?? 0);
  const positive = readRows<{ total: number }>(positiveRows)[0]?.total ?? 0;
  const meetings = readRows<{ total: number }>(meetingRows)[0]?.total ?? 0;
  const deals = readRows<{ qualified: number; won_revenue: number }>(dealRows)[0];

  const safeRate = (numerator: number, denominator: number) => (denominator > 0 ? numerator / denominator : 0);

  return {
    prospectsContacted: contacted[0]?.total ?? 0,
    emailsSent: sent,
    delivered,
    bounced,
    bounceRate: safeRate(bounced, sent),
    replies,
    replyRate: safeRate(replies, sent),
    positiveReplies: positive,
    positiveReplyRate: safeRate(positive, sent),
    meetingsBooked: meetings,
    unsubscribes,
    unsubscribeRate: safeRate(unsubscribes, sent),
    complaints: counts.get("complained") ?? 0,
    qualifiedOpportunities: deals?.qualified ?? 0,
    wonRevenue: deals?.won_revenue ?? 0,
    openEventsRecorded: counts.get("opened") ?? 0,
  };
}

/** Per-variant results, so an A/B test can be read honestly. */
export async function variantPerformance(organisationId: string, campaignId: string) {
  const db = await getDb();

  const rows = await db
    .select({
      variantId: stepVariants.id,
      label: stepVariants.label,
      style: stepVariants.style,
      subject: stepVariants.subject,
      stepNumber: campaignSteps.stepNumber,
      sent: sql<number>`count(distinct ${messages.id})::int`,
      replies: sql<number>`count(distinct case when ${messages.threadId} in (
        select thread_id from messages m2 where m2.direction = 'inbound'
      ) then ${messages.id} end)::int`,
    })
    .from(stepVariants)
    .innerJoin(campaignSteps, eq(stepVariants.stepId, campaignSteps.id))
    .leftJoin(messages, eq(messages.variantId, stepVariants.id))
    .where(eq(campaignSteps.campaignId, campaignId))
    .groupBy(stepVariants.id, stepVariants.label, stepVariants.style, stepVariants.subject, campaignSteps.stepNumber)
    .orderBy(campaignSteps.stepNumber, stepVariants.label);

  return rows.map((r) => ({
    ...r,
    replyRate: r.sent > 0 ? r.replies / r.sent : 0,
    // Below this many sends a difference between variants is noise, and saying
    // so prevents a user declaring a winner from four emails.
    significant: r.sent >= 100,
  }));
}

/**
 * Recommendations from measured performance. Each one names the number it is
 * based on, and the engine declines to advise where there is too little data.
 */
export async function optimisationAdvice(
  organisationId: string,
  campaignId: string,
): Promise<{ advice: { severity: "info" | "warning" | "critical"; title: string; detail: string }[] }> {
  const metrics = await campaignMetrics(organisationId, campaignId);
  const variants = await variantPerformance(organisationId, campaignId);
  const advice: { severity: "info" | "warning" | "critical"; title: string; detail: string }[] = [];

  if (metrics.emailsSent < 50) {
    advice.push({
      severity: "info",
      title: "Too early to draw conclusions",
      detail: `Only ${metrics.emailsSent} emails have been sent. Reply rates below roughly 50 sends swing wildly, so no recommendation would be reliable yet.`,
    });
    return { advice };
  }

  if (metrics.bounceRate > 0.03) {
    advice.push({
      severity: "critical",
      title: `Bounce rate is ${(metrics.bounceRate * 100).toFixed(1)}%`,
      detail:
        "Above about 3% starts to damage sending reputation, and above 5% mailbox providers begin filtering the domain. Verify the list before sending more, and pause the campaign if it climbs.",
    });
  }

  if (metrics.complaints > 0) {
    advice.push({
      severity: "critical",
      title: `${metrics.complaints} spam complaint${metrics.complaints === 1 ? "" : "s"} recorded`,
      detail:
        "Complaints are the strongest negative signal there is. Review who is being targeted and how the opening line reads to someone who has never heard of you.",
    });
  }

  if (metrics.replyRate < 0.02) {
    advice.push({
      severity: "warning",
      title: `Reply rate is ${(metrics.replyRate * 100).toFixed(1)}%`,
      detail:
        "Below about 2% usually points at targeting rather than copy. Check the lead scores of who is enrolled: a tighter list of better-fitting companies generally beats rewriting the email.",
    });
  } else if (metrics.positiveReplyRate < metrics.replyRate / 4) {
    advice.push({
      severity: "warning",
      title: "People reply, but mostly to decline",
      detail: `${metrics.replies} replies of which ${metrics.positiveReplies} were positive. The message is getting read but landing wrong — the offer or the ask is the thing to change, not the volume.`,
    });
  }

  if (metrics.unsubscribeRate > 0.01) {
    advice.push({
      severity: "warning",
      title: `Unsubscribe rate is ${(metrics.unsubscribeRate * 100).toFixed(1)}%`,
      detail: "Above 1% suggests the list is poorly matched to the offer, or the sequence is too persistent.",
    });
  }

  const comparable = variants.filter((v) => v.significant);
  if (comparable.length >= 2) {
    const best = comparable.reduce((a, b) => (b.replyRate > a.replyRate ? b : a));
    const worst = comparable.reduce((a, b) => (b.replyRate < a.replyRate ? b : a));
    if (best.replyRate > worst.replyRate * 1.5) {
      advice.push({
        severity: "info",
        title: `Variant ${best.label} on step ${best.stepNumber} is ahead`,
        detail: `${(best.replyRate * 100).toFixed(1)}% reply rate over ${best.sent} sends, against ${(worst.replyRate * 100).toFixed(1)}% over ${worst.sent} for variant ${worst.label}. Enough volume to act on: weight sending towards ${best.label}.`,
      });
    }
  } else if (variants.length >= 2) {
    advice.push({
      severity: "info",
      title: "A/B test has not reached a readable volume",
      detail: `No variant has 100 sends yet. ${variants.map((v) => `${v.label}: ${v.sent}`).join(", ")}. Leave the split alone until they do.`,
    });
  }

  if (metrics.meetingsBooked > 0) {
    advice.push({
      severity: "info",
      title: `${metrics.meetingsBooked} meeting${metrics.meetingsBooked === 1 ? "" : "s"} booked`,
      detail: `From ${metrics.prospectsContacted} prospects contacted — ${((metrics.meetingsBooked / Math.max(metrics.prospectsContacted, 1)) * 100).toFixed(1)}%. This is the number worth optimising, rather than opens or clicks.`,
    });
  }

  if (metrics.openEventsRecorded > 0) {
    advice.push({
      severity: "info",
      title: "Open events are recorded but not used as a measure",
      detail: `${metrics.openEventsRecorded} open events have been recorded. Mail privacy features pre-fetch images on the recipient's behalf, so an "open" may be a machine rather than a person. Replies and meetings are measured instead.`,
    });
  }

  return { advice };
}
