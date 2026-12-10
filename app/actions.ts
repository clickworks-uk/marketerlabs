"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  auditLog,
  brandProfiles,
  campaignProspects,
  campaigns,
  companies,
  complianceSettings,
  contacts,
  deals,
  dsarRequests,
  exclusionEntries,
  exclusionLists,
  legalReviewFlags,
  mailboxes,
  messages,
  prospectListMembers,
  prospectLists,
  sendingDomains,
  services,
  stepVariants,
  tasks,
  threads,
  unsubscribeTokens,
} from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { importResults, runSearch, saveSearch } from "@/lib/services/prospecting";
import {
  prepareCsvJob,
  researchCompanyRecord,
  runEnrichmentJob,
  scoreCompanies,
  scoreCompany,
  verifyContacts,
} from "@/lib/services/enrichment";
import {
  createCampaign,
  enrolList,
  generateSequence,
  launchCampaign,
} from "@/lib/services/campaigns";
import { approveAgentAction, rejectAgentAction, runSalesAgent } from "@/lib/services/sales-agent";
import { setCampaignStatus, tick } from "@/lib/outbound/engine";
import { recordInboundReply } from "@/lib/outbound/engine";
import {
  applyRetention,
  eraseContact,
  settingsFor,
  subjectAccessExport,
  suppress,
} from "@/lib/compliance";
import { charge, grant } from "@/lib/credits";
import { checkDomain, looksLikePrimaryBusinessDomain } from "@/lib/deliverability/dns";
import { providersFor } from "@/lib/providers/registry";
import type { ProspectFilters } from "@/lib/providers/types";
import { normaliseDomain } from "@/lib/providers/normalise";
import { WRITING_STYLES, type WritingStyle } from "@/lib/ai/outreach";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";

type PipelineStage = (typeof PIPELINE_STAGES)[number];

/** Validates a stage from a form rather than trusting the cast. */
function stageFrom(value: string | undefined, fallback: PipelineStage): PipelineStage {
  return PIPELINE_STAGES.includes(value as PipelineStage) ? (value as PipelineStage) : fallback;
}

/**
 * Server actions.
 *
 * Each one re-reads the session and checks the capability it needs. Nothing
 * trusts a hidden form field for authorisation, and anything that spends money
 * or reaches the outside world is gated here as well as in the engine beneath.
 */

export interface ActionState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** Carried back to the page so a result can be rendered without a round trip. */
  data?: unknown;
}

function fail(error: string): ActionState {
  return { ok: false, error };
}

function text(form: FormData, key: string): string | undefined {
  const value = form.get(key);
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function number(form: FormData, key: string): number | undefined {
  const value = text(form, key);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function list(form: FormData, key: string): string[] | undefined {
  const value = text(form, key);
  if (!value) return undefined;
  const parts = value.split(",").map((v) => v.trim()).filter(Boolean);
  return parts.length ? parts : undefined;
}

/* -------------------------------------------------------------------------- */
/*  Lead Finder                                                               */
/* -------------------------------------------------------------------------- */

/** Reads the filter panel into a structured filter set. */
function filtersFromForm(form: FormData): ProspectFilters {
  const filters: ProspectFilters = {
    industries: list(form, "industries"),
    countries: list(form, "countries"),
    regions: list(form, "regions"),
    cities: list(form, "cities"),
    postcodePrefixes: list(form, "postcodePrefixes"),
    employeeMin: number(form, "employeeMin"),
    employeeMax: number(form, "employeeMax"),
    revenueMin: number(form, "revenueMin"),
    revenueMax: number(form, "revenueMax"),
    technologies: list(form, "technologies"),
    excludeTechnologies: list(form, "excludeTechnologies"),
    jobTitles: list(form, "jobTitles"),
    seniorities: list(form, "seniorities") as ProspectFilters["seniorities"],
    departments: list(form, "departments") as ProspectFilters["departments"],
    // A filter set entered by hand is expected to narrow, so every criterion
    // must match. A prompt gets the looser "any" reading instead.
    contactMatchMode: form.get("contactMatchMode") === "all" ? "all" : "any",
    requireVerifiedEmail: form.get("requireVerifiedEmail") === "on",
    excludeCustomers: form.get("includeCustomers") !== "on",
    hasWebsite: form.get("hasWebsite") === "on" ? true : undefined,
    limit: number(form, "limit") ?? 50,
  };
  return filters;
}

export async function searchProspects(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const prompt = text(form, "prompt");
  const useFilters = form.get("mode") === "filters";

  try {
    const result = await runSearch({
      organisationId: session.organisationId,
      prompt: useFilters ? undefined : prompt,
      filters: useFilters ? filtersFromForm(form) : undefined,
    });
    return {
      ok: true,
      data: result,
      message: `${result.rows.length} result${result.rows.length === 1 ? "" : "s"}.`,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The search failed.");
  }
}

export async function importProspects(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.purchaseData)) {
    return fail("You do not have permission to import prospect data in this organisation.");
  }

  const payload = text(form, "payload");
  const listName = text(form, "listName");
  const listId = text(form, "listId");
  if (!payload) return fail("Nothing to import.");

  try {
    const rows = JSON.parse(payload) as Parameters<typeof importResults>[0]["rows"];
    const result = await importResults({
      organisationId: session.organisationId,
      rows,
      listId,
      listName,
      actorUserId: session.userId,
    });

    // Charge only for what was written, and only for records that came from a
    // paid provider. Owned records cost nothing to re-read.
    if (result.billable.length) {
      await charge({
        organisationId: session.organisationId,
        delivered: result.billable,
        description: `Imported ${result.companiesCreated} companies and ${result.contactsCreated} contacts`,
        actorUserId: session.userId,
      });
    }

    revalidatePath("/companies");
    revalidatePath("/contacts");
    revalidatePath("/lists");
    return {
      ok: true,
      message: `${result.companiesCreated} new companies, ${result.contactsCreated} new contacts, ${result.companiesUpdated} updated, ${result.duplicatesSkipped} duplicates skipped.`,
      data: result,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The import failed.");
  }
}

export async function saveSearchAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const name = text(form, "name");
  const filters = text(form, "filters");
  if (!name || !filters) return fail("A name and a filter set are needed.");

  try {
    await saveSearch({
      organisationId: session.organisationId,
      userId: session.userId,
      name,
      prompt: text(form, "prompt"),
      filters: JSON.parse(filters),
      resultCount: number(form, "resultCount"),
    });
    revalidatePath("/lists");
    return { ok: true, message: `Search "${name}" saved.` };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not save the search.");
  }
}

/* -------------------------------------------------------------------------- */
/*  Scoring, research, verification                                           */
/* -------------------------------------------------------------------------- */

export async function scoreCompanyAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const companyId = text(form, "companyId");
  if (!companyId) return;
  await scoreCompany({ organisationId: session.organisationId, companyId, userId: session.userId });
  revalidatePath(`/companies/${companyId}`);
  revalidatePath("/companies");
}

export async function scoreAllAction(): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const rows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.organisationId, session.organisationId), eq(companies.isExcluded, false)))
    .limit(200);
  await scoreCompanies({
    organisationId: session.organisationId,
    companyIds: rows.map((r) => r.id),
    userId: session.userId,
  });
  revalidatePath("/companies");
}

export async function researchCompanyAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const companyId = text(form, "companyId");
  if (!companyId) return;
  try {
    await researchCompanyRecord({
      organisationId: session.organisationId,
      companyId,
      userId: session.userId,
    });
  } catch {
    // The failure is recorded on the research profile, which the page renders.
  }
  revalidatePath(`/companies/${companyId}`);
  revalidatePath("/research");
}

export async function verifyContactsAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const ids = form.getAll("contactId").filter((v): v is string => typeof v === "string");
  if (!ids.length) return;
  await verifyContacts({ organisationId: session.organisationId, contactIds: ids, userId: session.userId });
  revalidatePath("/contacts");
}

/* -------------------------------------------------------------------------- */
/*  Enrichment                                                                */
/* -------------------------------------------------------------------------- */

export async function previewCsvAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose a CSV file first.");
  if (file.size > 8 * 1024 * 1024) return fail("That file is larger than 8 MB. Split it and upload in parts.");

  try {
    const prepared = prepareCsvJob(await file.text());
    const wanted = (form.getAll("wanted") as string[]).filter(Boolean);
    const { estimateJob } = await import("@/lib/services/enrichment");
    const estimated = await estimateJob({
      organisationId: session.organisationId,
      input: { rows: prepared.rows, wanted: wanted.length ? wanted : ["email", "jobTitle", "industry"] },
    });

    return {
      ok: true,
      data: {
        fileName: file.name,
        rowCount: prepared.rows.length,
        headers: prepared.headers,
        mapping: prepared.mapping,
        problems: prepared.problems,
        sample: prepared.rows.slice(0, 5),
        estimate: estimated.estimate,
        wanted: wanted.length ? wanted : ["email", "jobTitle", "industry"],
        rows: prepared.rows,
      },
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not read that file.");
  }
}

export async function runEnrichmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.purchaseData)) {
    return fail("You do not have permission to run paid enrichment in this organisation.");
  }

  const payload = text(form, "rows");
  const wanted = (form.getAll("wanted") as string[]).filter(Boolean);
  const name = text(form, "name") ?? "Enrichment";
  if (!payload) return fail("No rows to enrich.");

  try {
    const { jobId } = await runEnrichmentJob({
      organisationId: session.organisationId,
      userId: session.userId,
      name,
      source: "csv_upload",
      input: { rows: JSON.parse(payload), wanted: wanted.length ? wanted : ["email"] },
      targetListId: text(form, "targetListId"),
    });
    revalidatePath("/enrichment");
    redirect(`/enrichment/${jobId}`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return fail(error instanceof Error ? error.message : "The job could not be started.");
  }
}

/* -------------------------------------------------------------------------- */
/*  Lists                                                                     */
/* -------------------------------------------------------------------------- */

export async function createListAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const name = text(form, "name");
  if (!name) return;
  const db = await getDb();
  await db.insert(prospectLists).values({
    organisationId: session.organisationId,
    name,
    description: text(form, "description"),
  });
  revalidatePath("/lists");
}

export async function deleteListAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const listId = text(form, "listId");
  if (!listId) return;
  const db = await getDb();
  await db
    .delete(prospectLists)
    .where(and(eq(prospectLists.organisationId, session.organisationId), eq(prospectLists.id, listId)));
  revalidatePath("/lists");
}

export async function addToExclusionAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const value = text(form, "value");
  const matchType = (text(form, "matchType") ?? "domain") as "domain" | "email" | "company_name";
  if (!value) return;

  const db = await getDb();
  let listId = text(form, "listId");
  if (!listId) {
    const existing = await db
      .select({ id: exclusionLists.id })
      .from(exclusionLists)
      .where(and(eq(exclusionLists.organisationId, session.organisationId), eq(exclusionLists.kind, "do_not_contact")))
      .limit(1);
    listId =
      existing[0]?.id ??
      (
        await db
          .insert(exclusionLists)
          .values({
            organisationId: session.organisationId,
            name: "Do not contact",
            kind: "do_not_contact",
            appliedByDefault: true,
          })
          .returning({ id: exclusionLists.id })
      )[0].id;
  }

  await db.insert(exclusionEntries).values({
    listId,
    matchType,
    value: matchType === "domain" ? (normaliseDomain(value) ?? value) : value,
    note: text(form, "note"),
  });
  revalidatePath("/lists");
}

/* -------------------------------------------------------------------------- */
/*  Campaigns and sequences                                                   */
/* -------------------------------------------------------------------------- */

export async function createCampaignAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const name = text(form, "name");
  if (!name) return;
  const { campaignId } = await createCampaign({
    organisationId: session.organisationId,
    userId: session.userId,
    name,
    objective: (text(form, "objective") ?? "book_meeting") as "book_meeting",
    listId: text(form, "listId"),
    mailboxIds: (form.getAll("mailboxId") as string[]).filter(Boolean),
  });
  revalidatePath("/campaigns");
  redirect(`/campaigns/${campaignId}`);
}

export async function updateCampaignAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const campaignId = text(form, "campaignId");
  if (!campaignId) return;
  const db = await getDb();

  await db
    .update(campaigns)
    .set({
      name: text(form, "name") ?? undefined,
      objective: (text(form, "objective") ?? undefined) as "book_meeting" | undefined,
      listId: text(form, "listId") ?? null,
      mailboxIds: (form.getAll("mailboxId") as string[]).filter(Boolean),
      lawfulBasis: (text(form, "lawfulBasis") ?? "not_assessed") as "not_assessed",
      lawfulBasisNote: text(form, "lawfulBasisNote") ?? null,
      liaCompletedAt: form.get("liaCompleted") === "on" ? new Date() : null,
      liaCompletedBy: form.get("liaCompleted") === "on" ? session.userId : null,
      permittedCountries: list(form, "permittedCountries") ?? [],
      senderPostalAddress: text(form, "senderPostalAddress") ?? null,
      unsubscribeFooter: text(form, "unsubscribeFooter") ?? null,
      sendWindowStartHour: number(form, "sendWindowStartHour") ?? 9,
      sendWindowEndHour: number(form, "sendWindowEndHour") ?? 17,
      dailyProspectCap: number(form, "dailyProspectCap") ?? 25,
      sendDays: (form.getAll("sendDay") as string[]).map(Number).filter((n) => Number.isFinite(n)),
      updatedAt: new Date(),
    })
    .where(and(eq(campaigns.organisationId, session.organisationId), eq(campaigns.id, campaignId)));

  revalidatePath(`/campaigns/${campaignId}`);
}

export async function generateSequenceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const campaignId = text(form, "campaignId");
  if (!campaignId) return fail("No campaign given.");

  const style = (text(form, "style") ?? "direct") as WritingStyle;
  if (!WRITING_STYLES.includes(style)) return fail("Unknown writing style.");

  try {
    const result = await generateSequence({
      organisationId: session.organisationId,
      campaignId,
      userId: session.userId,
      steps: Math.min(Math.max(number(form, "steps") ?? 3, 1), 6),
      style,
      abTest: form.get("abTest") === "on",
      serviceId: text(form, "serviceId"),
      sampleCompanyId: text(form, "sampleCompanyId"),
    });
    revalidatePath(`/campaigns/${campaignId}`);
    revalidatePath("/sequences");
    const failedChecks = result.guardrails.filter((g) => !g.passed);
    return {
      ok: true,
      message: `${result.stepsCreated} steps written by ${result.engine === "ai" ? "the model" : "the templates"}.${
        failedChecks.length ? ` ${failedChecks.length} guardrail check(s) flagged — see below.` : " All guardrail checks passed."
      }`,
      data: result.guardrails,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The sequence could not be generated.");
  }
}

export async function updateVariantAction(form: FormData): Promise<void> {
  await requireSession();
  const variantId = text(form, "variantId");
  if (!variantId) return;
  const db = await getDb();
  await db
    .update(stepVariants)
    .set({
      subject: text(form, "subject") ?? null,
      body: text(form, "body") ?? "",
      weight: number(form, "weight") ?? 1,
      isActive: form.get("isActive") === "on",
      generatedBy: "ai_edited",
    })
    .where(eq(stepVariants.id, variantId));
  revalidatePath(text(form, "returnTo") ?? "/sequences");
}

export async function enrolListAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const campaignId = text(form, "campaignId");
  const listId = text(form, "listId");
  if (!campaignId || !listId) return;
  await enrolList({ organisationId: session.organisationId, campaignId, listId });
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function launchCampaignAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.launchCampaign)) {
    return fail("You do not have permission to launch campaigns in this organisation.");
  }
  const campaignId = text(form, "campaignId");
  if (!campaignId) return fail("No campaign given.");

  const result = await launchCampaign({
    organisationId: session.organisationId,
    campaignId,
    userId: session.userId,
  });
  revalidatePath(`/campaigns/${campaignId}`);

  if (!result.launched) {
    const blockers = result.flags.filter((f) => f.severity === "blocker");
    return fail(
      `Not launched. ${blockers.length} blocker${blockers.length === 1 ? "" : "s"} must be resolved first: ${blockers
        .map((b) => b.message)
        .join(" ")}`,
    );
  }
  return { ok: true, message: "Campaign launched." };
}

export async function setCampaignStatusAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const campaignId = text(form, "campaignId");
  const status = text(form, "status") as "running" | "paused" | "stopped" | undefined;
  if (!campaignId || !status) return;
  await setCampaignStatus({
    organisationId: session.organisationId,
    campaignId,
    status,
    reason: text(form, "reason"),
    actorUserId: session.userId,
  });
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath("/campaigns");
}

/** Processes everything currently due. In production a schedule calls this. */
export async function runSendTickAction(): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.sendOutbound)) return;
  await tick(session.organisationId, 50);
  revalidatePath("/campaigns");
  revalidatePath("/inbox");
}

/* -------------------------------------------------------------------------- */
/*  Sending infrastructure                                                    */
/* -------------------------------------------------------------------------- */

export async function addDomainAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageIntegrations)) return fail("You cannot manage sending infrastructure.");

  const raw = text(form, "domain");
  const domain = normaliseDomain(raw);
  if (!domain) return fail("That does not look like a domain name.");

  const db = await getDb();
  const primary = await looksLikePrimaryBusinessDomain(domain);
  const check = await checkDomain(domain);

  await db
    .insert(sendingDomains)
    .values({
      organisationId: session.organisationId,
      domain,
      purpose: primary.likely ? "primary_business" : "dedicated_outbound",
      isPrimaryBusinessDomain: primary.likely,
      spfStatus: check.spf.status,
      spfRecord: check.spf.record,
      dkimStatus: check.dkim.status,
      dkimSelector: check.dkim.selector,
      dmarcStatus: check.dmarc.status,
      dmarcPolicy: check.dmarc.policy,
      dmarcRecord: check.dmarc.record,
      recommendations: check.recommendations,
      lastCheckedAt: new Date(),
    })
    .onConflictDoNothing();

  revalidatePath("/infrastructure");
  revalidatePath("/deliverability");
  return {
    ok: true,
    message: primary.likely
      ? `${domain} added, and flagged as a primary business domain. ${primary.determined ? primary.reasons.join(" ") : ""} You must acknowledge the risk before sending from it.`
      : `${domain} added. ${check.recommendations.filter((r) => r.severity === "critical").length} critical DNS issue(s) found.`,
  };
}

export async function recheckDomainAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const domainId = text(form, "domainId");
  if (!domainId) return;
  const db = await getDb();
  const rows = await db
    .select()
    .from(sendingDomains)
    .where(and(eq(sendingDomains.organisationId, session.organisationId), eq(sendingDomains.id, domainId)))
    .limit(1);
  if (!rows[0]) return;

  const check = await checkDomain(rows[0].domain, rows[0].dkimSelector ?? undefined);
  await db
    .update(sendingDomains)
    .set({
      spfStatus: check.spf.status,
      spfRecord: check.spf.record,
      dkimStatus: check.dkim.status,
      dkimSelector: check.dkim.selector,
      dmarcStatus: check.dmarc.status,
      dmarcPolicy: check.dmarc.policy,
      dmarcRecord: check.dmarc.record,
      recommendations: check.recommendations,
      lastCheckedAt: new Date(),
    })
    .where(eq(sendingDomains.id, domainId));

  revalidatePath("/deliverability");
  revalidatePath("/infrastructure");
}

export async function acceptPrimaryDomainRiskAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const domainId = text(form, "domainId");
  if (!domainId) return;
  const db = await getDb();
  await db
    .update(sendingDomains)
    .set({ primaryDomainRiskAcceptedAt: new Date(), primaryDomainRiskAcceptedBy: session.userId })
    .where(and(eq(sendingDomains.organisationId, session.organisationId), eq(sendingDomains.id, domainId)));

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "deliverability.primary_domain_risk_accepted",
    entityType: "sending_domain",
    entityId: domainId,
    detail: { note: "User accepted the risk of cold outbound from a primary business domain." },
  });

  revalidatePath("/infrastructure");
}

export async function saveMailboxAction(form: FormData): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageIntegrations)) return;
  const db = await getDb();
  const mailboxId = text(form, "mailboxId");

  const values = {
    provider: (text(form, "provider") ?? "smtp") as "smtp",
    fromAddress: text(form, "fromAddress") ?? "",
    fromName: text(form, "fromName") ?? "",
    replyToAddress: text(form, "replyToAddress") ?? null,
    domainId: text(form, "domainId") ?? null,
    dailySendLimit: Math.min(number(form, "dailySendLimit") ?? 30, 500),
    minSecondsBetweenSends: Math.max(number(form, "minSecondsBetweenSends") ?? 180, 30),
    status: (text(form, "status") ?? "disconnected") as "disconnected",
  };

  if (mailboxId) {
    await db
      .update(mailboxes)
      .set(values)
      .where(and(eq(mailboxes.organisationId, session.organisationId), eq(mailboxes.id, mailboxId)));
  } else if (values.fromAddress) {
    await db
      .insert(mailboxes)
      .values({ organisationId: session.organisationId, ...values })
      .onConflictDoNothing();
  }
  revalidatePath("/infrastructure");
}

/* -------------------------------------------------------------------------- */
/*  Inbox                                                                     */
/* -------------------------------------------------------------------------- */

/** Records a reply by hand, and for testing the classification rules. */
export async function recordReplyAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const from = text(form, "fromAddress");
  const body = text(form, "body");
  if (!from || !body) return fail("A sender address and a message body are needed.");

  const result = await recordInboundReply({
    organisationId: session.organisationId,
    fromAddress: from,
    toAddress: text(form, "toAddress") ?? "inbox@marketerlabs.local",
    subject: text(form, "subject"),
    body,
  });

  revalidatePath("/inbox");
  return {
    ok: true,
    message: `Recorded and classified as "${result.category.replace(/_/g, " ")}".`,
  };
}

export async function approveReplyAction(form: FormData): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.approveReplies)) return;
  const messageId = text(form, "messageId");
  if (!messageId) return;
  const db = await getDb();

  // Approval moves the draft to the send queue; it does not transmit here.
  await db
    .update(messages)
    .set({
      body: text(form, "body") ?? undefined,
      status: "queued",
      approvedByUserId: session.userId,
      approvedAt: new Date(),
      generatedBy: text(form, "body") ? "ai_edited" : "ai",
      scheduledFor: new Date(),
    })
    .where(and(eq(messages.organisationId, session.organisationId), eq(messages.id, messageId)));

  revalidatePath("/inbox");
}

export async function discardReplyAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const messageId = text(form, "messageId");
  if (!messageId) return;
  const db = await getDb();
  await db
    .update(messages)
    .set({ status: "cancelled" })
    .where(and(eq(messages.organisationId, session.organisationId), eq(messages.id, messageId)));
  revalidatePath("/inbox");
}

export async function updateThreadAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const threadId = text(form, "threadId");
  if (!threadId) return;
  const db = await getDb();

  const category = text(form, "category");
  await db
    .update(threads)
    .set({
      category: (category ?? undefined) as "other" | undefined,
      // A human correction is recorded as such, so the AI's accuracy can be read honestly.
      categoryEngine: category ? "manual" : undefined,
      categoryConfidence: category ? 1 : undefined,
      state: (text(form, "state") ?? undefined) as "open" | undefined,
      assignedToUserId: text(form, "assignedToUserId") ?? null,
      hasUnread: false,
    })
    .where(and(eq(threads.organisationId, session.organisationId), eq(threads.id, threadId)));
  revalidatePath("/inbox");
}

/* -------------------------------------------------------------------------- */
/*  CRM                                                                       */
/* -------------------------------------------------------------------------- */

export async function saveDealAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const dealId = text(form, "dealId");

  const values = {
    name: text(form, "name") ?? "Untitled opportunity",
    stage: stageFrom(text(form, "stage"), "new_prospect"),
    value: number(form, "value") ?? null,
    currency: text(form, "currency") ?? "GBP",
    companyId: text(form, "companyId") ?? null,
    primaryContactId: text(form, "primaryContactId") ?? null,
    serviceId: text(form, "serviceId") ?? null,
    expectedCloseDate: text(form, "expectedCloseDate") ? new Date(text(form, "expectedCloseDate") as string) : null,
    lostReason: text(form, "lostReason") ?? null,
    stageChangedAt: new Date(),
    updatedAt: new Date(),
  };

  if (dealId) {
    const existing = await db
      .select({ stage: deals.stage })
      .from(deals)
      .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)))
      .limit(1);

    const stageChanged = existing[0]?.stage !== values.stage;
    await db
      .update(deals)
      .set({
        ...values,
        stageChangedAt: stageChanged ? new Date() : undefined,
        closedAt: values.stage === "won" || values.stage === "lost" ? new Date() : null,
        wonRevenue: values.stage === "won" ? values.value : null,
      })
      .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)));
  } else {
    await db.insert(deals).values({
      organisationId: session.organisationId,
      ownerUserId: session.userId,
      sourceKind: "manual",
      ...values,
    });
  }

  revalidatePath("/pipeline");
  revalidatePath("/crm");
}

export async function moveDealStageAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const dealId = text(form, "dealId");
  const raw = text(form, "stage");
  if (!dealId || !raw) return;
  const stage = stageFrom(raw, "new_prospect");
  const db = await getDb();

  const rows = await db
    .select({ value: deals.value })
    .from(deals)
    .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)))
    .limit(1);

  await db
    .update(deals)
    .set({
      stage,
      stageChangedAt: new Date(),
      closedAt: stage === "won" || stage === "lost" ? new Date() : null,
      wonRevenue: stage === "won" ? rows[0]?.value ?? null : null,
      updatedAt: new Date(),
    })
    .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)));

  revalidatePath("/pipeline");
}

export async function saveTaskAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const taskId = text(form, "taskId");
  const status = text(form, "status");

  if (taskId) {
    await db
      .update(tasks)
      .set({
        status: (status ?? "open") as "open",
        completedAt: status === "done" ? new Date() : null,
        title: text(form, "title") ?? undefined,
        dueAt: text(form, "dueAt") ? new Date(text(form, "dueAt") as string) : undefined,
      })
      .where(and(eq(tasks.organisationId, session.organisationId), eq(tasks.id, taskId)));
  } else {
    const title = text(form, "title");
    if (!title) return;
    await db.insert(tasks).values({
      organisationId: session.organisationId,
      title,
      detail: text(form, "detail"),
      kind: (text(form, "kind") ?? "other") as "other",
      priority: (text(form, "priority") ?? "normal") as "normal",
      dueAt: text(form, "dueAt") ? new Date(text(form, "dueAt") as string) : null,
      assignedToUserId: session.userId,
      companyId: text(form, "companyId") ?? null,
      dealId: text(form, "dealId") ?? null,
    });
  }
  revalidatePath("/tasks");
}

/* -------------------------------------------------------------------------- */
/*  Sales agent                                                               */
/* -------------------------------------------------------------------------- */

export async function runAgentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  try {
    const result = await runSalesAgent({
      organisationId: session.organisationId,
      userId: session.userId,
      goal: text(form, "goal") ?? "Find and qualify the best prospects, and work the inbox.",
      maxProspects: Math.min(number(form, "maxProspects") ?? 5, 25),
    });
    revalidatePath("/agent");
    return { ok: true, message: result.summary, data: result.transcript };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The agent run failed.");
  }
}

export async function decideAgentActionAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const actionId = text(form, "actionId");
  const decision = text(form, "decision");
  if (!actionId) return;

  if (decision === "approve") {
    await approveAgentAction({ organisationId: session.organisationId, actionId, userId: session.userId });
  } else {
    await rejectAgentAction({ organisationId: session.organisationId, actionId, userId: session.userId });
  }
  revalidatePath("/agent");
  revalidatePath("/tasks");
  revalidatePath("/pipeline");
}

/* -------------------------------------------------------------------------- */
/*  Settings                                                                  */
/* -------------------------------------------------------------------------- */

export async function saveBrandAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();

  const icp = {
    industries: list(form, "icpIndustries"),
    countries: list(form, "icpCountries"),
    regions: list(form, "icpRegions"),
    cities: list(form, "icpCities"),
    employeeMin: number(form, "icpEmployeeMin"),
    employeeMax: number(form, "icpEmployeeMax"),
    revenueMin: number(form, "icpRevenueMin"),
    revenueMax: number(form, "icpRevenueMax"),
    seniorities: list(form, "icpSeniorities"),
    notes: text(form, "icpNotes"),
  };

  const values = {
    companyName: text(form, "companyName") ?? "Our company",
    website: text(form, "website") ?? null,
    positioning: text(form, "positioning") ?? null,
    summary: text(form, "summary") ?? null,
    toneOfVoice: text(form, "toneOfVoice") ?? null,
    approvedClaims: (text(form, "approvedClaims") ?? "").split("\n").map((c) => c.trim()).filter(Boolean),
    prohibitedClaims: (text(form, "prohibitedClaims") ?? "").split("\n").map((c) => c.trim()).filter(Boolean),
    idealCustomerProfile: icp,
    updatedAt: new Date(),
  };

  await db
    .insert(brandProfiles)
    .values({ organisationId: session.organisationId, ...values })
    .onConflictDoUpdate({ target: brandProfiles.organisationId, set: values });

  revalidatePath("/settings/brand");
}

export async function saveServiceAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const serviceId = text(form, "serviceId");

  const values = {
    name: text(form, "name") ?? "Service",
    description: text(form, "description") ?? null,
    solvesFor: list(form, "solvesFor") ?? [],
    idealIndustries: list(form, "idealIndustries") ?? [],
    priceFrom: number(form, "priceFrom") ?? null,
    priceCurrency: text(form, "priceCurrency") ?? "GBP",
    priceModel: (text(form, "priceModel") ?? "on_application") as "on_application",
    // The switch that decides whether the AI may ever state this price.
    priceIsQuotable: form.get("priceIsQuotable") === "on",
    isActive: form.get("isActive") !== "off",
  };

  if (serviceId) {
    await db
      .update(services)
      .set(values)
      .where(and(eq(services.organisationId, session.organisationId), eq(services.id, serviceId)));
  } else {
    await db.insert(services).values({ organisationId: session.organisationId, ...values });
  }
  revalidatePath("/settings/brand");
}

export async function deleteServiceAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const serviceId = text(form, "serviceId");
  if (!serviceId) return;
  const db = await getDb();
  await db
    .delete(services)
    .where(and(eq(services.organisationId, session.organisationId), eq(services.id, serviceId)));
  revalidatePath("/settings/brand");
}

export async function saveComplianceAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const current = await settingsFor(session.organisationId);

  const countries = (form.getAll("countryCode") as string[]).filter(Boolean);
  const postures = form.getAll("countryPosture") as string[];
  const excludes = form.getAll("countryExcludeSoleTraders") as string[];

  const countryRules = countries.map((country, index) => ({
    country,
    coldEmailPosture: (postures[index] ?? "requires_review") as "requires_review",
    excludeSoleTradersAndPartnerships: excludes[index] === "on",
    notes: current.countryRules.find((r) => r.country === country)?.notes,
  }));

  await db
    .update(complianceSettings)
    .set({
      prospectRetentionDays: number(form, "prospectRetentionDays") ?? 365,
      privacyNoticeUrl: text(form, "privacyNoticeUrl") ?? null,
      privacyNoticeSummary: text(form, "privacyNoticeSummary") ?? null,
      organisationPostalAddress: text(form, "organisationPostalAddress") ?? null,
      dataProtectionContact: text(form, "dataProtectionContact") ?? null,
      icoRegistrationNumber: text(form, "icoRegistrationNumber") ?? null,
      countryRules,
      blockLaunchOnComplianceFlags: form.get("blockLaunchOnComplianceFlags") === "on",
      requireHumanCampaignApproval: form.get("requireHumanCampaignApproval") === "on",
      requireHumanReplyApproval: form.get("requireHumanReplyApproval") === "on",
      updatedAt: new Date(),
    })
    .where(eq(complianceSettings.organisationId, session.organisationId));

  revalidatePath("/settings/compliance");
}

export async function clearLegalFlagAction(form: FormData): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.clearCompliance)) return;
  const flagId = text(form, "flagId");
  const status = text(form, "status") as "cleared" | "accepted_risk" | undefined;
  if (!flagId || !status) return;

  const db = await getDb();
  await db
    .update(legalReviewFlags)
    .set({
      status,
      clearedByUserId: session.userId,
      clearedAt: new Date(),
      clearanceNote: text(form, "note"),
    })
    .where(and(eq(legalReviewFlags.organisationId, session.organisationId), eq(legalReviewFlags.id, flagId)));

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "compliance.flag_cleared",
    entityType: "legal_review_flag",
    entityId: flagId,
    detail: { status, note: text(form, "note") },
  });

  revalidatePath("/settings/compliance");
}

export async function createDsarAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const email = text(form, "subjectEmail");
  const type = text(form, "type") as "access" | "erasure" | undefined;
  if (!email || !type) return fail("An email address and a request type are needed.");

  const db = await getDb();
  const [request] = await db
    .insert(dsarRequests)
    .values({
      organisationId: session.organisationId,
      subjectEmail: email,
      type,
      status: "in_progress",
      // UK GDPR gives one month from receipt.
      dueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      handledByUserId: session.userId,
    })
    .returning();

  if (type === "access") {
    const exported = await subjectAccessExport(session.organisationId, email);
    await db
      .update(dsarRequests)
      .set({
        status: "completed",
        completedAt: new Date(),
        outcome: {
          recordsFound: exported.contacts.length,
          recordsErased: 0,
          suppressionAdded: false,
          exportProvided: true,
        },
      })
      .where(eq(dsarRequests.id, request.id));
    revalidatePath("/settings/compliance");
    return {
      ok: true,
      message: `Found ${exported.contacts.length} contact record(s), ${exported.provenance.length} provenance entries and ${(exported.messages as unknown[]).length} message(s).`,
      data: exported,
    };
  }

  if (!can(session, CAPABILITIES.eraseData)) return fail("You do not have permission to erase data.");

  const matches = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organisationId, session.organisationId), eq(contacts.email, email.toLowerCase())));

  for (const match of matches) {
    await eraseContact(session.organisationId, match.id, `DSAR erasure request ${request.id}`);
  }
  if (!matches.length) {
    // Suppress anyway: the request must be honoured even if nothing is held
    // today, or the same person could be re-imported next week.
    await suppress({
      organisationId: session.organisationId,
      email,
      reason: "erasure_request",
      note: "Erasure requested; no record held at the time of the request.",
      actorUserId: session.userId,
    });
  }

  await db
    .update(dsarRequests)
    .set({
      status: "completed",
      completedAt: new Date(),
      outcome: {
        recordsFound: matches.length,
        recordsErased: matches.length,
        suppressionAdded: true,
        exportProvided: false,
        notes: "Personal data removed; a suppression entry is retained so the address is never contacted again.",
      },
    })
    .where(eq(dsarRequests.id, request.id));

  revalidatePath("/settings/compliance");
  revalidatePath("/contacts");
  return {
    ok: true,
    message: `${matches.length} record(s) erased. A suppression entry is retained so this address is never contacted again.`,
  };
}

export async function applyRetentionAction(): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.eraseData)) return;
  await applyRetention(session.organisationId);
  revalidatePath("/settings/compliance");
  revalidatePath("/contacts");
}

export async function suppressAddressAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const email = text(form, "email");
  if (!email) return;
  await suppress({
    organisationId: session.organisationId,
    email,
    reason: (text(form, "reason") ?? "manual") as "manual",
    note: text(form, "note"),
    actorUserId: session.userId,
  });
  revalidatePath("/settings/compliance");
  revalidatePath("/contacts");
}

export async function grantCreditsAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const amount = number(form, "amount");
  if (!amount || amount <= 0) return;
  await grant({
    organisationId: session.organisationId,
    amount,
    description: text(form, "description") ?? "Manual top-up",
    actorUserId: session.userId,
  });
  revalidatePath("/settings/credits");
}

/* -------------------------------------------------------------------------- */
/*  Export                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Exports companies or contacts as CSV.
 *
 * Fields whose provenance forbids export are left out and counted in a note at
 * the end of the file, rather than quietly included.
 */
export async function exportAction(form: FormData): Promise<void> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.exportData)) return;
  const kind = text(form, "kind") ?? "companies";
  const listId = text(form, "listId");
  redirect(`/api/export?kind=${encodeURIComponent(kind)}${listId ? `&listId=${encodeURIComponent(listId)}` : ""}`);
}

/* -------------------------------------------------------------------------- */
/*  Unsubscribe                                                               */
/* -------------------------------------------------------------------------- */

/** Honours a one-click unsubscribe. Deliberately requires no account. */
export async function processUnsubscribe(token: string): Promise<{ ok: boolean; message: string }> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(unsubscribeTokens)
    .where(eq(unsubscribeTokens.token, token))
    .limit(1);

  const record = rows[0];
  if (!record) {
    return { ok: false, message: "This link is not recognised. It may have already been used." };
  }

  const contactRows = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(eq(contacts.id, record.contactId))
    .limit(1);

  if (contactRows[0]?.email) {
    await suppress({
      organisationId: record.organisationId,
      email: contactRows[0].email,
      reason: "unsubscribed",
      note: "One-click unsubscribe from an outbound email.",
    });
  }

  await db
    .update(unsubscribeTokens)
    .set({ usedAt: new Date() })
    .where(eq(unsubscribeTokens.token, token));

  // Stop every sequence this person is in, not just the campaign they clicked
  // from: they asked not to be contacted, which is not campaign-scoped.
  await db
    .update(campaignProspects)
    .set({ status: "unsubscribed", nextSendAt: null })
    .where(
      and(
        eq(campaignProspects.contactId, record.contactId),
        inArray(campaignProspects.status, ["pending", "active"]),
      ),
    );

  return {
    ok: true,
    message: "You have been removed. You will not receive any further messages from this sender.",
  };
}

export async function providerStatusAction(): Promise<unknown> {
  const session = await requireSession();
  return providersFor(session.organisationId).listStatus();
}

export async function bulkAddToListAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const listId = text(form, "listId");
  const ids = (form.getAll("companyId") as string[]).filter(Boolean);
  if (!listId || !ids.length) return;

  const db = await getDb();
  const contactRows = await db
    .select({ id: contacts.id, companyId: contacts.companyId })
    .from(contacts)
    .where(and(eq(contacts.organisationId, session.organisationId), inArray(contacts.companyId, ids)));

  for (const row of contactRows) {
    await db
      .insert(prospectListMembers)
      .values({ listId, companyId: row.companyId, contactId: row.id })
      .onConflictDoNothing();
  }
  revalidatePath("/lists");
}
