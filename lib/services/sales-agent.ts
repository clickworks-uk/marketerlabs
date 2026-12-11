import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  agentActions,
  agentRuns,
  auditLog,
  campaigns,
  companies,
  contacts,
  deals,
  leadScores,
  messages,
  researchProfiles,
  tasks,
  threads,
} from "@/lib/db/schema";
import { brandContext } from "./session";
import { substantiatedClaims } from "./brand";
import { recordStageChange } from "./revenue";
import { researchCompanyRecord, scoreCompany } from "./enrichment";
import { draftReply } from "@/lib/ai/replies";
import { raiseAutomationEvent } from "@/lib/automation";
import { companyHasResearch } from "@/lib/db/subqueries";

/**
 * The AI Sales Agent.
 *
 * The agent proposes; a person disposes. Every action it takes is written to
 * `agent_actions` before it has any effect, and anything touching price,
 * discount, contractual terms or a promised outcome is marked
 * `needsHumanAuthorisation` and cannot be executed until someone approves it.
 *
 * Read-only and internal-only work — researching, scoring, drafting, proposing
 * a next action — it does itself, because none of it reaches the customer.
 */

/** Action kinds the agent may never execute on its own authority. */
const REQUIRES_AUTHORISATION = new Set([
  "quote_price",
  "offer_discount",
  "agree_terms",
  "prepare_meeting",
  "create_opportunity",
]);

export interface AgentRunResult {
  runId: string;
  summary: string;
  transcript: { step: string; detail: string; at: string }[];
  proposed: number;
  awaitingAuthorisation: number;
  executed: number;
}

async function log(
  runId: string,
  transcript: { step: string; detail: string; at: string }[],
  step: string,
  detail: string,
) {
  transcript.push({ step, detail, at: new Date().toISOString() });
}

async function propose(options: {
  organisationId: string;
  runId: string;
  kind:
    | "identify_prospects" | "research_prospect" | "qualify_lead" | "recommend_offer"
    | "prepare_outreach" | "draft_reply" | "flag_interest" | "recommend_next_action"
    | "create_opportunity" | "prepare_meeting" | "quote_price" | "offer_discount" | "agree_terms";
  rationale: string;
  payload?: Record<string, unknown>;
  companyId?: string;
  contactId?: string;
  dealId?: string;
  threadId?: string;
  /** Set when the agent already carried the action out itself. */
  executed?: boolean;
}): Promise<{ id: string; needsAuthorisation: boolean }> {
  const db = await getDb();
  const needsAuthorisation = REQUIRES_AUTHORISATION.has(options.kind);

  // Don't re-propose something already sitting in the queue. Without this,
  // running the agent twice doubles every recommendation and the useful ones
  // get lost among repeats of themselves.
  const duplicate = await db
    .select({ id: agentActions.id })
    .from(agentActions)
    .where(
      and(
        eq(agentActions.organisationId, options.organisationId),
        eq(agentActions.kind, options.kind),
        inArray(agentActions.state, ["proposed", "requires_authorisation"]),
        options.companyId ? eq(agentActions.companyId, options.companyId) : isNull(agentActions.companyId),
        options.threadId ? eq(agentActions.threadId, options.threadId) : isNull(agentActions.threadId),
        options.dealId ? eq(agentActions.dealId, options.dealId) : isNull(agentActions.dealId),
      ),
    )
    .limit(1);

  if (duplicate.length) {
    // Refresh the rationale so a repeat run still reflects current data.
    await db
      .update(agentActions)
      .set({ rationale: options.rationale, payload: options.payload })
      .where(eq(agentActions.id, duplicate[0].id));
    return { id: duplicate[0].id, needsAuthorisation };
  }

  const inserted = await db
    .insert(agentActions)
    .values({
      organisationId: options.organisationId,
      runId: options.runId,
      kind: options.kind,
      state: needsAuthorisation ? "requires_authorisation" : options.executed ? "executed" : "proposed",
      rationale: options.rationale,
      payload: options.payload,
      needsHumanAuthorisation: needsAuthorisation,
      companyId: options.companyId,
      contactId: options.contactId,
      dealId: options.dealId,
      threadId: options.threadId,
    })
    .returning({ id: agentActions.id });

  return { id: inserted[0].id, needsAuthorisation };
}

/**
 * Runs the agent against a goal.
 *
 * The work is sequenced the way a salesperson would do it: find who is worth
 * looking at, look at them, decide, prepare, and hand the decisions that
 * belong to a human back to a human.
 */
export async function runSalesAgent(options: {
  organisationId: string;
  userId?: string;
  goal: string;
  trigger?: "manual" | "schedule" | "automation" | "marketing_director";
  /** Cap on how many prospects this run will touch. */
  maxProspects?: number;
}): Promise<AgentRunResult> {
  const db = await getDb();
  const maxProspects = Math.min(options.maxProspects ?? 5, 25);

  const runRows = await db
    .insert(agentRuns)
    .values({
      organisationId: options.organisationId,
      trigger: options.trigger ?? "manual",
      goal: options.goal,
      status: "running",
    })
    .returning({ id: agentRuns.id });
  const runId = runRows[0].id;

  const transcript: { step: string; detail: string; at: string }[] = [];
  let proposed = 0;
  let awaitingAuthorisation = 0;
  let executed = 0;

  try {
    const [brand, usableClaims] = await Promise.all([
      brandContext(options.organisationId),
      substantiatedClaims(options.organisationId),
    ]);
    await log(
      runId,
      transcript,
      "Read the brand profile",
      brand.profile
        ? `Working from ${brand.profile.companyName} with ${brand.services.length} service(s) on record. Only these services may be recommended, and only ${brand.services.filter((s) => s.priceIsQuotable).length} of them has a quotable price.`
        : "No brand profile is set up, so offers cannot be recommended. Set one up under Settings for the agent to work properly.",
    );

    /* 1. Identify prospects worth attention: unscored or unresearched, newest. */
    const candidates = await db
      .select({
        id: companies.id,
        name: companies.name,
        website: companies.website,
        score: leadScores.score,
        qualification: leadScores.qualification,
        hasResearch: companyHasResearch(),
      })
      .from(companies)
      .leftJoin(leadScores, eq(leadScores.companyId, companies.id))
      .where(
        and(
          eq(companies.organisationId, options.organisationId),
          eq(companies.isExcluded, false),
          eq(companies.isCustomer, false),
        ),
      )
      .orderBy(desc(sql`coalesce(${leadScores.score}, -1)`), desc(companies.createdAt))
      .limit(maxProspects * 3);

    const needsWork = candidates.filter((c) => c.score === null || !c.hasResearch).slice(0, maxProspects);

    await log(
      runId,
      transcript,
      "Identified prospects",
      needsWork.length
        ? `${needsWork.length} compan${needsWork.length === 1 ? "y" : "ies"} selected from ${candidates.length} candidates: those not yet scored or not yet researched.`
        : "Every company on record is already scored and researched. Nothing to do on discovery.",
    );

    if (needsWork.length) {
      const action = await propose({
        organisationId: options.organisationId,
        runId,
        kind: "identify_prospects",
        rationale: `Selected ${needsWork.length} companies that have no score or no research yet: ${needsWork.map((c) => c.name).join(", ")}.`,
        payload: { companyIds: needsWork.map((c) => c.id) },
        executed: true,
      });
      executed += 1;
      void action;
    }

    /* 2. Research and 3. qualify. Both read-only as far as the prospect is
          concerned, so the agent does them itself. */
    for (const candidate of needsWork) {
      if (!candidate.hasResearch && candidate.website) {
        try {
          const research = await researchCompanyRecord({
            organisationId: options.organisationId,
            companyId: candidate.id,
            userId: options.userId,
          });
          await propose({
            organisationId: options.organisationId,
            runId,
            kind: "research_prospect",
            rationale: `Inspected ${candidate.website} and recorded ${research.observations} evidenced observation(s) and ${research.hypotheses} labelled hypothes(es).`,
            companyId: candidate.id,
            executed: true,
          });
          executed += 1;
          await log(runId, transcript, `Researched ${candidate.name}`, `${research.observations} observations, ${research.hypotheses} hypotheses.`);
        } catch (error) {
          await log(
            runId,
            transcript,
            `Could not research ${candidate.name}`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      const scored = await scoreCompany({
        organisationId: options.organisationId,
        companyId: candidate.id,
        userId: options.userId,
      });

      if (scored) {
        await propose({
          organisationId: options.organisationId,
          runId,
          kind: "qualify_lead",
          rationale: `Scored ${candidate.name} at ${scored.score}/100 (${scored.qualification.replace(/_/g, " ")}) against the recorded ideal customer profile.`,
          payload: { score: scored.score, qualification: scored.qualification },
          companyId: candidate.id,
          executed: true,
        });
        executed += 1;
        await log(runId, transcript, `Qualified ${candidate.name}`, `${scored.score}/100, ${scored.qualification.replace(/_/g, " ")}.`);
      }
    }

    /* 4. Recommend an offer for the best-fitting prospects. */
    const best = await db
      .select({
        companyId: leadScores.companyId,
        name: companies.name,
        score: leadScores.score,
        qualification: leadScores.qualification,
        offer: leadScores.recommendedOffer,
        summary: leadScores.summary,
      })
      .from(leadScores)
      .innerJoin(companies, eq(leadScores.companyId, companies.id))
      .where(
        and(
          eq(leadScores.organisationId, options.organisationId),
          inArray(leadScores.qualification, ["ideal_fit", "strong_fit"]),
        ),
      )
      .orderBy(desc(leadScores.score))
      .limit(maxProspects);

    for (const row of best) {
      if (!row.offer) continue;
      await propose({
        organisationId: options.organisationId,
        runId,
        kind: "recommend_offer",
        rationale: `Lead with "${row.offer}" for ${row.name} (${row.score}/100). ${row.summary}`,
        payload: { offer: row.offer, score: row.score },
        companyId: row.companyId,
      });
      proposed += 1;
    }

    if (best.length) {
      await log(
        runId,
        transcript,
        "Recommended offers",
        `${best.length} strong or ideal fit(s): ${best.map((b) => `${b.name} (${b.score})`).join(", ")}.`,
      );
    }

    /* 5. Prepare outreach — proposed, never sent. The agent does not send. */
    const readyForOutreach = best.filter((b) => b.qualification === "ideal_fit");
    for (const row of readyForOutreach) {
      const contactRows = await db
        .select({ id: contacts.id, firstName: contacts.firstName, jobTitle: contacts.jobTitle })
        .from(contacts)
        .where(
          and(
            eq(contacts.companyId, row.companyId),
            eq(contacts.isErased, false),
            eq(contacts.isSuppressed, false),
            inArray(contacts.seniority, ["owner", "founder", "c_level", "partner", "director"]),
          ),
        )
        .limit(1);

      if (!contactRows.length) {
        await propose({
          organisationId: options.organisationId,
          runId,
          kind: "recommend_next_action",
          rationale: `${row.name} scores ${row.score}/100 but no reachable decision-maker is held. Enrich this company before any outreach is prepared.`,
          companyId: row.companyId,
        });
        proposed += 1;
        continue;
      }

      await propose({
        organisationId: options.organisationId,
        runId,
        kind: "prepare_outreach",
        rationale: `${row.name} is an ideal fit at ${row.score}/100 and ${contactRows[0].firstName ?? "a decision-maker"}${contactRows[0].jobTitle ? ` (${contactRows[0].jobTitle})` : ""} is reachable. Prepare a sequence leading with "${row.offer}". Nothing will be sent until a person launches the campaign.`,
        payload: { offer: row.offer, contactId: contactRows[0].id },
        companyId: row.companyId,
        contactId: contactRows[0].id,
      });
      proposed += 1;
    }

    /* 6. Identify interested prospects in the inbox and draft replies. */
    const interested = await db
      .select({
        threadId: threads.id,
        category: threads.category,
        contactId: threads.contactId,
        companyId: threads.companyId,
        campaignId: threads.campaignId,
        subject: threads.subject,
      })
      .from(threads)
      .where(
        and(
          eq(threads.organisationId, options.organisationId),
          inArray(threads.category, ["interested", "meeting_requested"]),
          eq(threads.state, "open"),
        ),
      )
      .limit(maxProspects);

    for (const thread of interested) {
      await propose({
        organisationId: options.organisationId,
        runId,
        kind: "flag_interest",
        rationale: `Thread "${thread.subject ?? "(no subject)"}" is classified ${thread.category.replace(/_/g, " ")} and is still open. This is the highest-value thing in the inbox right now.`,
        threadId: thread.threadId,
        contactId: thread.contactId ?? undefined,
        companyId: thread.companyId ?? undefined,
        executed: true,
      });
      executed += 1;

      /* Draft a reply for human approval. */
      const history = await db
        .select({ direction: messages.direction, body: messages.body, createdAt: messages.createdAt })
        .from(messages)
        .where(eq(messages.threadId, thread.threadId))
        .orderBy(messages.createdAt);

      const contactRow = thread.contactId
        ? (await db.select().from(contacts).where(eq(contacts.id, thread.contactId)).limit(1))[0]
        : undefined;
      const companyRow = thread.companyId
        ? (await db.select().from(companies).where(eq(companies.id, thread.companyId)).limit(1))[0]
        : undefined;

      const quotableService = brand.services.find((s) => s.priceIsQuotable && s.priceFrom);

      const draft = await draftReply({
        seller: {
          companyName: brand.profile?.companyName ?? "our company",
          senderName: brand.profile?.companyName ?? "the team",
          // Substantiated claims only, for the same reason as outreach.
          approvedClaims: usableClaims,
          prohibitedClaims: brand.profile?.prohibitedClaims ?? [],
        },
        service: quotableService
          ? {
              name: quotableService.name,
              description: quotableService.description,
              quotablePrice: `from ${quotableService.priceCurrency} ${quotableService.priceFrom}`,
            }
          : brand.services[0]
            ? { name: brand.services[0].name, description: brand.services[0].description }
            : undefined,
        prospect: {
          companyName: companyRow?.name ?? "the company",
          contactFirstName: contactRow?.firstName,
        },
        category: thread.category === "meeting_requested" ? "meeting_requested" : "interested",
        thread: history.map((m) => ({
          direction: m.direction,
          body: m.body,
          at: m.createdAt.toISOString(),
        })),
      });

      if (draft.body) {
        /* Stored as a draft awaiting approval. The outbound engine will not
           pick up a message in this state, so it cannot leave by accident. */
        await db.insert(messages).values({
          organisationId: options.organisationId,
          threadId: thread.threadId,
          campaignId: thread.campaignId,
          contactId: thread.contactId,
          direction: "outbound",
          fromAddress: "",
          toAddress: contactRow?.email ?? "",
          subject: thread.subject ? `Re: ${thread.subject}` : undefined,
          body: draft.body,
          status: "awaiting_approval",
          generatedBy: "ai",
        });

        await propose({
          organisationId: options.organisationId,
          runId,
          kind: "draft_reply",
          rationale: `Drafted a reply for approval.${draft.requiresDecision.length ? ` Needs a human decision first: ${draft.requiresDecision.join(" ")}` : " Nothing in it requires a decision beyond reading it."}`,
          payload: { requiresDecision: draft.requiresDecision, engine: draft.engine },
          threadId: thread.threadId,
          contactId: thread.contactId ?? undefined,
        });
        proposed += 1;
      }

      /* Creating the opportunity is a commitment, so it is proposed only. */
      const existingDeal = thread.companyId
        ? await db
            .select({ id: deals.id })
            .from(deals)
            .where(and(eq(deals.organisationId, options.organisationId), eq(deals.companyId, thread.companyId)))
            .limit(1)
        : [];

      if (!existingDeal.length && companyRow) {
        const action = await propose({
          organisationId: options.organisationId,
          runId,
          kind: "create_opportunity",
          rationale: `${companyRow.name} has replied with interest and has no opportunity on the pipeline. Creating one records a commitment and a forecast, so it is left for you to confirm.`,
          payload: {
            companyId: thread.companyId,
            contactId: thread.contactId,
            name: `${companyRow.name} — inbound from outbound`,
            stage: thread.category === "meeting_requested" ? "interested" : "replied",
            sourceCampaignId: thread.campaignId,
            sourceThreadId: thread.threadId,
          },
          companyId: thread.companyId ?? undefined,
          contactId: thread.contactId ?? undefined,
          threadId: thread.threadId,
        });
        if (action.needsAuthorisation) awaitingAuthorisation += 1;
      }

      if (thread.category === "meeting_requested") {
        const action = await propose({
          organisationId: options.organisationId,
          runId,
          kind: "prepare_meeting",
          rationale: `${companyRow?.name ?? "This prospect"} has asked to arrange a call. Writing to a calendar changes someone's diary, so this is prepared and left for you to confirm.`,
          payload: { threadId: thread.threadId, contactId: thread.contactId, durationMinutes: 30 },
          threadId: thread.threadId,
          contactId: thread.contactId ?? undefined,
        });
        if (action.needsAuthorisation) awaitingAuthorisation += 1;
      }
    }

    if (interested.length) {
      await log(
        runId,
        transcript,
        "Worked the inbox",
        `${interested.length} interested or meeting-requested thread(s) handled. Replies are drafted and held for approval; nothing was sent.`,
      );
    }

    /* 7. Recommend next actions on stalled deals. */
    const stalled = await db
      .select({ id: deals.id, name: deals.name, stage: deals.stage, stageChangedAt: deals.stageChangedAt })
      .from(deals)
      .where(
        and(
          eq(deals.organisationId, options.organisationId),
          inArray(deals.stage, ["contacted", "replied", "interested", "meeting_booked", "proposal_sent"]),
          sql`${deals.stageChangedAt} < now() - interval '14 days'`,
        ),
      )
      .limit(maxProspects);

    for (const deal of stalled) {
      const days = Math.floor((Date.now() - deal.stageChangedAt.getTime()) / (24 * 60 * 60 * 1000));
      await propose({
        organisationId: options.organisationId,
        runId,
        kind: "recommend_next_action",
        rationale: `"${deal.name}" has sat at ${deal.stage.replace(/_/g, " ")} for ${days} days. Either move it or close it — a stalled pipeline overstates the forecast.`,
        payload: { dealId: deal.id, daysInStage: days },
        dealId: deal.id,
      });
      proposed += 1;
    }

    const summary = [
      `${executed} action${executed === 1 ? "" : "s"} carried out`,
      `${proposed} proposed for review`,
      awaitingAuthorisation ? `${awaitingAuthorisation} awaiting your authorisation` : null,
    ]
      .filter(Boolean)
      .join(", ") + ".";

    await db
      .update(agentRuns)
      .set({ status: "completed", summary, transcript, finishedAt: new Date() })
      .where(eq(agentRuns.id, runId));

    await db.insert(activities).values({
      organisationId: options.organisationId,
      type: "agent_action",
      summary: `Sales agent run: ${summary}`,
      detail: { goal: options.goal, proposed, executed, awaitingAuthorisation },
      actorType: "ai_agent",
    });

    return { runId, summary, transcript, proposed, awaitingAuthorisation, executed };
  } catch (error) {
    await db
      .update(agentRuns)
      .set({
        status: "failed",
        summary: error instanceof Error ? error.message : String(error),
        transcript,
        finishedAt: new Date(),
      })
      .where(eq(agentRuns.id, runId));
    throw error;
  }
}

/**
 * Applies an action a human has approved. Nothing in `agent_actions` has any
 * effect until it passes through here.
 */
export async function approveAgentAction(options: {
  organisationId: string;
  actionId: string;
  userId: string;
}): Promise<{ applied: boolean; detail: string }> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(agentActions)
    .where(and(eq(agentActions.organisationId, options.organisationId), eq(agentActions.id, options.actionId)))
    .limit(1);

  const action = rows[0];
  if (!action) return { applied: false, detail: "Action not found." };
  if (action.state === "executed") return { applied: false, detail: "This action has already been applied." };

  let detail = "Approved.";

  if (action.kind === "create_opportunity" && action.payload) {
    const payload = action.payload as {
      companyId?: string;
      contactId?: string;
      name?: string;
      stage?: string;
      sourceCampaignId?: string;
      sourceThreadId?: string;
    };
    const created = await db
      .insert(deals)
      .values({
        organisationId: options.organisationId,
        companyId: payload.companyId,
        primaryContactId: payload.contactId,
        name: payload.name ?? "New opportunity",
        stage: (payload.stage ?? "replied") as "replied",
        ownerUserId: options.userId,
        sourceCampaignId: payload.sourceCampaignId,
        sourceThreadId: payload.sourceThreadId,
        sourceKind: "ai_agent",
        stageChangedAt: new Date(),
      })
      .returning({ id: deals.id });

    await db.update(agentActions).set({ dealId: created[0].id }).where(eq(agentActions.id, action.id));

    await recordStageChange({
      organisationId: options.organisationId,
      dealId: created[0].id,
      toStage: (payload.stage ?? "replied") as "replied",
      userId: options.userId,
      actorType: "ai_agent",
    });

    detail = "Opportunity created on the pipeline.";

    await raiseAutomationEvent(options.organisationId, "deal.created", {
      dealId: created[0].id,
      source: "ai_agent",
    });
  }

  if (action.kind === "prepare_meeting" && action.payload) {
    // A task, not a calendar write: the calendar is only touched once the
    // connection's own create-events grant has been given.
    const payload = action.payload as { threadId?: string; contactId?: string; durationMinutes?: number };
    await db.insert(tasks).values({
      organisationId: options.organisationId,
      title: "Arrange the requested meeting",
      detail: `The prospect asked to arrange a call. ${payload.durationMinutes ?? 30} minutes suggested. Confirm your availability and send the invite.`,
      kind: "meeting_prep",
      priority: "high",
      assignedToUserId: options.userId,
      contactId: payload.contactId,
      threadId: payload.threadId,
      createdByAgent: true,
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    detail = "A high-priority task was created. The calendar is not written to until that grant is given.";
  }

  if (action.kind === "recommend_next_action" || action.kind === "recommend_offer" || action.kind === "prepare_outreach") {
    await db.insert(tasks).values({
      organisationId: options.organisationId,
      title: action.rationale.slice(0, 120),
      detail: action.rationale,
      kind: action.kind === "prepare_outreach" ? "email" : "follow_up",
      assignedToUserId: options.userId,
      companyId: action.companyId,
      contactId: action.contactId,
      dealId: action.dealId,
      threadId: action.threadId,
      createdByAgent: true,
    });
    detail = "A task was created from this recommendation.";
  }

  await db
    .update(agentActions)
    .set({ state: "executed", decidedByUserId: options.userId, decidedAt: new Date() })
    .where(eq(agentActions.id, action.id));

  await db.insert(auditLog).values({
    organisationId: options.organisationId,
    actorType: "user",
    actorId: options.userId,
    action: "agent.action_approved",
    entityType: "agent_action",
    entityId: action.id,
    detail: { kind: action.kind, outcome: detail },
  });

  return { applied: true, detail };
}

export async function rejectAgentAction(options: {
  organisationId: string;
  actionId: string;
  userId: string;
}): Promise<void> {
  const db = await getDb();
  await db
    .update(agentActions)
    .set({ state: "rejected", decidedByUserId: options.userId, decidedAt: new Date() })
    .where(and(eq(agentActions.organisationId, options.organisationId), eq(agentActions.id, options.actionId)));

  await db.insert(auditLog).values({
    organisationId: options.organisationId,
    actorType: "user",
    actorId: options.userId,
    action: "agent.action_rejected",
    entityType: "agent_action",
    entityId: options.actionId,
  });
}

/** Actions waiting on a person, newest first. */
export async function pendingAgentActions(organisationId: string) {
  const db = await getDb();
  return db
    .select({
      id: agentActions.id,
      kind: agentActions.kind,
      state: agentActions.state,
      rationale: agentActions.rationale,
      needsHumanAuthorisation: agentActions.needsHumanAuthorisation,
      payload: agentActions.payload,
      companyId: agentActions.companyId,
      companyName: companies.name,
      createdAt: agentActions.createdAt,
    })
    .from(agentActions)
    .leftJoin(companies, eq(agentActions.companyId, companies.id))
    .where(
      and(
        eq(agentActions.organisationId, organisationId),
        inArray(agentActions.state, ["proposed", "requires_authorisation"]),
        isNull(agentActions.decidedAt),
      ),
    )
    .orderBy(desc(agentActions.createdAt))
    .limit(100);
}

export async function recentAgentRuns(organisationId: string, limit = 10) {
  const db = await getDb();
  return db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.organisationId, organisationId))
    .orderBy(desc(agentRuns.startedAt))
    .limit(limit);
}

export { campaigns, researchProfiles };
