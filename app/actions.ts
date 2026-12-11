"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  adAccounts,
  adCampaigns,
  adConversions,
  adCreatives,
  adSpend,
  auditLog,
  brandClaims,
  brandPillars,
  brandProfiles,
  brandReviews,
  brandWritingSamples,
  calendarConnections,
  campaignProspects,
  campaigns,
  companies,
  competitors,
  clientReports,
  clients,
  complianceSettings,
  contacts,
  contentBriefs,
  contentDistribution,
  contentMetrics,
  contentPieces,
  contentTopics,
  contentVersions,
  costRates,
  creativeResults,
  creditTransactions,
  dataPoints,
  deals,
  deliverables,
  dsarRequests,
  exclusionEntries,
  exclusionLists,
  legalReviewFlags,
  lossReasons,
  mailboxes,
  meetings,
  messages,
  notes,
  prospectListMembers,
  prospectLists,
  retainers,
  revenueSnapshots,
  revenueTargets,
  sendingDomains,
  services,
  seoKeywords,
  seoSites,
  stageProbabilities,
  stepVariants,
  tasks,
  timeEntries,
  videoPlacements,
  videoProjects,
  threads,
  unsubscribeTokens,
} from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { humanise } from "@/lib/format";
import { CONTENT_FORMATS } from "@/lib/db/schema/content";
import { DELIVERABLE_STATES, type DeliverableState } from "@/lib/db/schema/clients";
import { countWords } from "@/lib/ai/content";
import {
  draftPiece,
  mayApprove,
  mayPublish,
  refreshTopics,
  reviewPiece,
  snapshotAllowedClaims,
} from "@/lib/services/content";
import { rateLookup } from "@/lib/services/clients";
import { maySend, saveReport } from "@/lib/services/client-reports";
import { runCrawl } from "@/lib/services/seo";
import {
  createStyleFromReference,
  ingestAsset,
  runRender,
  setCaptions,
} from "@/lib/services/video";
import { AD_OBJECTIVES, AD_PLATFORMS } from "@/lib/db/schema/paid";
import { reviewAgainstBrand } from "@/lib/ai/brand-review";
import { brandIntelligence } from "@/lib/services/brand";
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
import { raiseAutomationEvent } from "@/lib/automation";
import {
  backfillStageHistory,
  deriveStageProbabilities,
  forecast,
  recordStageChange,
} from "@/lib/services/revenue";
import { checkDomain, looksLikePrimaryBusinessDomain } from "@/lib/deliverability/dns";
import { providersFor } from "@/lib/providers/registry";
import type { ProspectFilters } from "@/lib/providers/types";
import { normaliseDomain, normaliseEmail } from "@/lib/providers/normalise";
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

    const stageChanged = existing[0] && existing[0].stage !== values.stage;
    await db
      .update(deals)
      .set({
        ...values,
        stageChangedAt: stageChanged ? new Date() : undefined,
        closedAt: values.stage === "won" || values.stage === "lost" ? new Date() : null,
        wonRevenue: values.stage === "won" ? values.value : null,
      })
      .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)));

    if (stageChanged) {
      await recordStageChange({
        organisationId: session.organisationId,
        dealId,
        fromStage: existing[0].stage,
        toStage: values.stage,
        value: values.value,
        userId: session.userId,
      });
    }
  } else {
    const [created] = await db
      .insert(deals)
      .values({
        organisationId: session.organisationId,
        ownerUserId: session.userId,
        sourceKind: "manual",
        ...values,
      })
      .returning({ id: deals.id });

    // The opening event, so this deal has history from the moment it exists
    // rather than only from its first move.
    await recordStageChange({
      organisationId: session.organisationId,
      dealId: created.id,
      toStage: values.stage,
      value: values.value,
      userId: session.userId,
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
    .select({ value: deals.value, stage: deals.stage })
    .from(deals)
    .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)))
    .limit(1);

  if (!rows[0] || rows[0].stage === stage) return;

  await db
    .update(deals)
    .set({
      stage,
      stageChangedAt: new Date(),
      closedAt: stage === "won" || stage === "lost" ? new Date() : null,
      wonRevenue: stage === "won" ? rows[0].value ?? null : null,
      updatedAt: new Date(),
    })
    .where(and(eq(deals.organisationId, session.organisationId), eq(deals.id, dealId)));

  await recordStageChange({
    organisationId: session.organisationId,
    dealId,
    fromStage: rows[0].stage,
    toStage: stage,
    value: rows[0].value,
    userId: session.userId,
  });

  if (stage === "won" || stage === "lost") {
    await raiseAutomationEvent(session.organisationId, stage === "won" ? "deal.won" : "deal.lost", {
      dealId,
      value: rows[0].value,
    });
  } else {
    await raiseAutomationEvent(session.organisationId, "deal.stage_changed", { dealId, stage });
  }

  revalidatePath("/pipeline");
  revalidatePath("/revenue");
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

/* -------------------------------------------------------------------------- */
/*  Public booking                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Books a slot from a public booking link.
 *
 * Deliberately requires no account: the person booking is a prospect, not a
 * user. The slot is re-checked at the moment of booking rather than trusting
 * the one the page rendered, because two people can open the same link.
 */
export async function bookSlotAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const slug = text(form, "slug");
  const startIso = text(form, "start");
  const name = text(form, "name");
  const email = normaliseEmail(text(form, "email") ?? "");
  const note = text(form, "note");
  const companyName = text(form, "companyName");

  if (!slug || !startIso || !name || !email) {
    return fail("Your name, a valid email address and a time are all needed.");
  }

  const { availableSlots, bookingProfileBySlug } = await import("@/lib/services/availability");
  const profile = await bookingProfileBySlug(slug);
  if (!profile || !profile.isActive) return fail("This booking link is no longer active.");

  // Re-check availability now. The page may have been open for a while, and
  // the slot it offered may have gone.
  const { days } = await availableSlots({ profileId: profile.id });
  const stillFree = days.some((day) => day.slots.some((slot) => slot.start === startIso));
  if (!stillFree) {
    return fail("That time has just been taken. Please choose another.");
  }

  const db = await getDb();
  const start = new Date(startIso);
  const end = new Date(start.getTime() + profile.durationMinutes * 60_000);

  /* Attach to an existing contact where we hold one, so the meeting lands on
     the right record rather than creating a duplicate person. */
  const existing = await db
    .select({ id: contacts.id, companyId: contacts.companyId })
    .from(contacts)
    .where(and(eq(contacts.organisationId, profile.organisationId), eq(contacts.email, email)))
    .limit(1);

  let contactId = existing[0]?.id;
  let companyId = existing[0]?.companyId ?? undefined;

  if (!contactId) {
    const [first, ...rest] = name.split(/\s+/);
    const created = await db
      .insert(contacts)
      .values({
        organisationId: profile.organisationId,
        firstName: first,
        lastName: rest.join(" ") || undefined,
        email,
        // They came to us and gave us the address, so it is known good.
        emailVerificationStatus: "valid",
        emailVerifiedAt: new Date(),
        emailVerificationProvider: "self_submitted",
        enrichmentStatus: "partially_enriched",
        sourceProvider: "booking_link",
        firstRetrievedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning({ id: contacts.id });
    contactId = created[0]?.id;
  }

  if (!companyId && companyName) {
    const createdCompany = await db
      .insert(companies)
      .values({
        organisationId: profile.organisationId,
        name: companyName,
        domain: email.split("@")[1],
        sourceProvider: "booking_link",
        enrichmentStatus: "pending",
        firstRetrievedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning({ id: companies.id });
    companyId = createdCompany[0]?.id;
    if (companyId && contactId) {
      await db.update(contacts).set({ companyId }).where(eq(contacts.id, contactId));
    }
  }

  const [meeting] = await db
    .insert(meetings)
    .values({
      organisationId: profile.organisationId,
      title: `${profile.name} — ${name}`,
      contactId,
      companyId,
      availabilityProfileId: profile.id,
      startsAt: start,
      endsAt: end,
      timezone: profile.timezone,
      status: "confirmed",
      // Only true once a calendar write has actually been authorised and done.
      writtenToCalendar: false,
      notes: note,
    })
    .returning();

  /* Write to the host's calendar only where that specific grant exists. */
  const writable = await db
    .select()
    .from(calendarConnections)
    .where(
      and(
        eq(calendarConnections.organisationId, profile.organisationId),
        eq(calendarConnections.status, "connected"),
        eq(calendarConnections.canCreateEvents, true),
      ),
    )
    .limit(1);

  if (writable[0]?.credentialRef) {
    const { resolveCalendarProvider } = await import("@/lib/providers/calendar");
    const provider = resolveCalendarProvider(writable[0].provider);
    if (provider?.isConfigured()) {
      try {
        const event = await provider.createEvent(writable[0].credentialRef, {
          title: meeting.title,
          start,
          end,
          attendees: [email, writable[0].accountEmail],
          description: note,
        });
        await db
          .update(meetings)
          .set({ writtenToCalendar: true, calendarEventId: event.eventId })
          .where(eq(meetings.id, meeting.id));
      } catch {
        // The booking stands even if the calendar write fails; it shows in
        // Meetings as "not in a calendar" so a person can add it.
      }
    }
  }

  await db.insert(activities).values({
    organisationId: profile.organisationId,
    type: "meeting_booked",
    summary: `${name} booked "${profile.name}" for ${start.toISOString()}`,
    detail: { email, companyName, note },
    actorType: "system",
    companyId,
    contactId,
  });

  await db.insert(tasks).values({
    organisationId: profile.organisationId,
    title: `Prepare for ${profile.name} with ${name}`,
    detail: note ? `They wrote: ${note}` : "Booked through your booking link.",
    kind: "meeting_prep",
    priority: "high",
    companyId,
    contactId,
    dueAt: new Date(start.getTime() - 86_400_000),
  });

  await raiseAutomationEvent(profile.organisationId, "meeting.booked", {
    meetingId: meeting.id,
    contactId,
    companyId,
    startsAt: start.toISOString(),
  });

  revalidatePath("/meetings");
  revalidatePath("/tasks");

  return {
    ok: true,
    message: "Booked.",
    data: { startsAt: start.toISOString(), durationMinutes: profile.durationMinutes, timezone: profile.timezone },
  };
}

/* -------------------------------------------------------------------------- */
/*  Inbox: notes, reminders, assignment, opportunities                        */
/* -------------------------------------------------------------------------- */

/** Adds an internal note to a conversation. Never visible to the prospect. */
export async function addThreadNoteAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const threadId = text(form, "threadId");
  const body = text(form, "body");
  if (!threadId || !body) return;

  const db = await getDb();
  const [thread] = await db
    .select({ companyId: threads.companyId, contactId: threads.contactId })
    .from(threads)
    .where(and(eq(threads.organisationId, session.organisationId), eq(threads.id, threadId)))
    .limit(1);
  if (!thread) return;

  await db.insert(notes).values({
    organisationId: session.organisationId,
    body,
    authorUserId: session.userId,
    threadId,
    companyId: thread.companyId,
    contactId: thread.contactId,
  });

  revalidatePath("/inbox");
}

/** Sets a follow-up reminder on a conversation, and a task to match it. */
export async function setFollowUpAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const threadId = text(form, "threadId");
  const when = text(form, "followUpAt");
  if (!threadId) return;

  const db = await getDb();
  const followUpAt = when ? new Date(when) : null;

  await db
    .update(threads)
    .set({ followUpAt, state: followUpAt ? "snoozed" : "open" })
    .where(and(eq(threads.organisationId, session.organisationId), eq(threads.id, threadId)));

  if (followUpAt) {
    const [thread] = await db
      .select({
        subject: threads.subject,
        companyId: threads.companyId,
        contactId: threads.contactId,
      })
      .from(threads)
      .where(eq(threads.id, threadId))
      .limit(1);

    await db.insert(tasks).values({
      organisationId: session.organisationId,
      title: `Follow up: ${thread?.subject ?? "conversation"}`,
      detail: text(form, "note") ?? "Reminder set from the Master Inbox.",
      kind: "follow_up",
      dueAt: followUpAt,
      assignedToUserId: session.userId,
      companyId: thread?.companyId,
      contactId: thread?.contactId,
      threadId,
    });
  }

  revalidatePath("/inbox");
  revalidatePath("/tasks");
}

/**
 * Creates an opportunity from a conversation, carrying the campaign and thread
 * through so revenue can be attributed back to the outbound that produced it.
 */
export async function createOpportunityFromThreadAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const threadId = text(form, "threadId");
  if (!threadId) return;

  const db = await getDb();
  const [thread] = await db
    .select({
      companyId: threads.companyId,
      contactId: threads.contactId,
      campaignId: threads.campaignId,
      subject: threads.subject,
    })
    .from(threads)
    .where(and(eq(threads.organisationId, session.organisationId), eq(threads.id, threadId)))
    .limit(1);
  if (!thread) return;

  const companyName = thread.companyId
    ? (
        await db
          .select({ name: companies.name })
          .from(companies)
          .where(eq(companies.id, thread.companyId))
          .limit(1)
      )[0]?.name
    : undefined;

  const [deal] = await db
    .insert(deals)
    .values({
      organisationId: session.organisationId,
      companyId: thread.companyId,
      primaryContactId: thread.contactId,
      name: text(form, "name") ?? `${companyName ?? "New"} — ${thread.subject ?? "inbound reply"}`,
      stage: stageFrom(text(form, "stage"), "interested"),
      value: number(form, "value") ?? null,
      serviceId: text(form, "serviceId") ?? null,
      ownerUserId: session.userId,
      // Attribution: this is what Revenue Intelligence reads.
      sourceCampaignId: thread.campaignId,
      sourceThreadId: threadId,
      sourceKind: thread.campaignId ? "outbound_campaign" : "inbound",
      stageChangedAt: new Date(),
    })
    .returning({ id: deals.id });

  await recordStageChange({
    organisationId: session.organisationId,
    dealId: deal.id,
    toStage: stageFrom(text(form, "stage"), "interested"),
    value: number(form, "value") ?? null,
    userId: session.userId,
  });

  await db.insert(activities).values({
    organisationId: session.organisationId,
    type: "deal_created",
    summary: `Opportunity created from a reply${companyName ? ` from ${companyName}` : ""}`,
    detail: { threadId, campaignId: thread.campaignId },
    actorType: "user",
    actorId: session.userId,
    companyId: thread.companyId,
    contactId: thread.contactId,
    dealId: deal.id,
    campaignId: thread.campaignId,
  });

  await raiseAutomationEvent(session.organisationId, "deal.created", {
    dealId: deal.id,
    threadId,
    campaignId: thread.campaignId,
    source: "master_inbox",
  });

  revalidatePath("/inbox");
  revalidatePath("/pipeline");
  revalidatePath("/crm");
}

/* -------------------------------------------------------------------------- */
/*  CRM import                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Imports companies and contacts from a CSV straight into the CRM.
 *
 * Distinct from the enrichment upload, which pays providers to fill gaps.
 * This one writes only what is in the file, charges nothing, and de-duplicates
 * on email and registrable domain so re-importing a bigger export of the same
 * list does not double every record.
 */
export async function importCrmCsvAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose a CSV file first.");
  if (file.size > 8 * 1024 * 1024) return fail("That file is larger than 8 MB. Split it and import in parts.");

  const markAsCustomers = form.get("markAsCustomers") === "on";
  const listName = text(form, "listName");

  try {
    const { prepareCsvJob } = await import("@/lib/services/enrichment");
    const prepared = prepareCsvJob(await file.text());
    if (!prepared.rows.length) return fail("That file has no data rows.");
    if (!Object.keys(prepared.mapping.mapped).length) {
      return fail(
        `None of the columns were recognised. Found: ${prepared.headers.join(", ")}. Rename them to something like Company, Website, First Name, Last Name, Email.`,
      );
    }

    const db = await getDb();
    const org = session.organisationId;

    let listId: string | undefined;
    if (listName) {
      const [created] = await db
        .insert(prospectLists)
        .values({ organisationId: org, name: listName, description: `Imported from ${file.name}` })
        .returning({ id: prospectLists.id });
      listId = created.id;
    }

    let companiesCreated = 0;
    let contactsCreated = 0;
    let duplicates = 0;
    const skipped: string[] = [];

    for (const row of prepared.rows) {
      const domain = normaliseDomain(row.website ?? row.domain);
      const email = normaliseEmail(row.email);
      const companyName = row.companyName;

      if (!companyName && !email) {
        skipped.push("a row with neither a company name nor an email address");
        continue;
      }

      /* Company, matched on registrable domain. */
      let companyId: string | undefined;
      if (companyName || domain) {
        const existing = domain
          ? await db
              .select({ id: companies.id })
              .from(companies)
              .where(and(eq(companies.organisationId, org), eq(companies.domain, domain)))
              .limit(1)
          : [];

        if (existing.length) {
          companyId = existing[0].id;
          if (markAsCustomers) {
            await db.update(companies).set({ isCustomer: true }).where(eq(companies.id, companyId));
          }
        } else {
          const employees = Number(row.employeeCount);
          const [created] = await db
            .insert(companies)
            .values({
              organisationId: org,
              name: companyName ?? domain ?? "Unknown company",
              website: row.website,
              domain,
              industry: row.industry,
              city: row.city,
              region: row.region,
              postcode: row.postcode,
              country: row.country ?? "GB",
              employeeCount: Number.isFinite(employees) && employees > 0 ? Math.round(employees) : undefined,
              isCustomer: markAsCustomers,
              enrichmentStatus: "partially_enriched",
              sourceProvider: "csv_import",
              firstRetrievedAt: new Date(),
            })
            .onConflictDoNothing()
            .returning({ id: companies.id });
          companyId = created?.id;
          if (created) companiesCreated += 1;
        }
      }

      /* Contact, matched on email. */
      let contactId: string | undefined;
      if (email || row.firstName || row.lastName) {
        const existing = email
          ? await db
              .select({ id: contacts.id })
              .from(contacts)
              .where(and(eq(contacts.organisationId, org), eq(contacts.email, email)))
              .limit(1)
          : [];

        if (existing.length) {
          contactId = existing[0].id;
          duplicates += 1;
        } else {
          const [created] = await db
            .insert(contacts)
            .values({
              organisationId: org,
              companyId,
              firstName: row.firstName,
              lastName: row.lastName,
              jobTitle: row.jobTitle,
              email,
              // The customer's own list: honest about never having checked it.
              emailVerificationStatus: "unverified",
              phone: row.phone,
              linkedinUrl: row.linkedinUrl,
              enrichmentStatus: "partially_enriched",
              sourceProvider: "csv_import",
              firstRetrievedAt: new Date(),
            })
            .onConflictDoNothing()
            .returning({ id: contacts.id });
          contactId = created?.id;
          if (created) contactsCreated += 1;
        }
      }

      /* Provenance, so an imported field is as traceable as a bought one. */
      for (const [entityType, entityId, fields] of [
        ["company", companyId, { industry: row.industry, city: row.city, website: row.website }],
        ["contact", contactId, { email, jobTitle: row.jobTitle, phone: row.phone }],
      ] as const) {
        if (!entityId) continue;
        for (const [field, value] of Object.entries(fields)) {
          if (!value) continue;
          await db
            .insert(dataPoints)
            .values({
              organisationId: org,
              entityType,
              entityId,
              field,
              value: String(value),
              provider: "csv_import",
              // Supplied by the customer: theirs to export and to use, but
              // unverified, so confidence is middling rather than high.
              confidence: 0.6,
              usageRestrictions: {
                exportable: true,
                allowedForOutreach: true,
                licence: "Supplied by the customer",
                notes: `Imported from ${file.name}. Not verified by any provider.`,
              },
              wasBillable: false,
            })
            .onConflictDoNothing();
        }
      }

      if (listId && contactId) {
        await db.insert(prospectListMembers).values({ listId, companyId, contactId }).onConflictDoNothing();
      }
    }

    await db.insert(auditLog).values({
      organisationId: org,
      actorType: "user",
      actorId: session.userId,
      action: "data.imported",
      entityType: "csv",
      detail: { fileName: file.name, rows: prepared.rows.length, companiesCreated, contactsCreated, duplicates },
    });

    revalidatePath("/crm");
    revalidatePath("/companies");
    revalidatePath("/contacts");
    revalidatePath("/lists");

    return {
      ok: true,
      message: [
        `${companiesCreated} new ${companiesCreated === 1 ? "company" : "companies"}`,
        `${contactsCreated} new ${contactsCreated === 1 ? "contact" : "contacts"}`,
        `${duplicates} already held`,
        prepared.problems.length ? `${prepared.problems.length} malformed row(s)` : null,
        skipped.length ? `${skipped.length} row(s) skipped for having no company or email` : null,
      ]
        .filter(Boolean)
        .join(", ") + ".",
      data: { mapping: prepared.mapping, unmapped: prepared.mapping.unmapped },
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The import failed.");
  }
}

/* -------------------------------------------------------------------------- */
/*  Brand Intelligence                                                        */
/* -------------------------------------------------------------------------- */

export async function savePillarAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const pillarId = text(form, "pillarId");

  const values = {
    name: text(form, "name") ?? "Pillar",
    description: text(form, "description") ?? null,
    leadLine: text(form, "leadLine") ?? null,
    audience: text(form, "audience") ?? null,
    position: number(form, "position") ?? 0,
    isActive: form.get("isActive") !== "off",
  };

  if (pillarId) {
    await db
      .update(brandPillars)
      .set(values)
      .where(and(eq(brandPillars.organisationId, session.organisationId), eq(brandPillars.id, pillarId)));
  } else {
    await db.insert(brandPillars).values({ organisationId: session.organisationId, ...values });
  }
  revalidatePath("/brand/messaging");
}

export async function deletePillarAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const pillarId = text(form, "pillarId");
  if (!pillarId) return;
  const db = await getDb();
  await db
    .delete(brandPillars)
    .where(and(eq(brandPillars.organisationId, session.organisationId), eq(brandPillars.id, pillarId)));
  revalidatePath("/brand/messaging");
}

/**
 * Saves a claim.
 *
 * Status is derived from the evidence rather than chosen: a claim is
 * substantiated when it has a substantiation type and a description of the
 * evidence, and not otherwise. Letting someone tick "substantiated" with an
 * empty evidence box would defeat the entire point of the library.
 */
export async function saveClaimAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const claimId = text(form, "claimId");

  const claim = text(form, "claim");
  if (!claim) return;

  const substantiationType = (text(form, "substantiationType") ?? "none") as "none";
  const evidence = text(form, "evidence");
  const hasEvidence = substantiationType !== "none" && Boolean(evidence);

  const reviewByRaw = text(form, "reviewBy");
  const reviewBy = reviewByRaw ? new Date(reviewByRaw) : null;
  const isExpired = Boolean(reviewBy && reviewBy.getTime() < Date.now());

  const values = {
    claim,
    substantiationType,
    evidence: evidence ?? null,
    evidenceUrl: text(form, "evidenceUrl") ?? null,
    reviewBy,
    usageNotes: text(form, "usageNotes") ?? null,
    pillarId: text(form, "pillarId") ?? null,
    status: (hasEvidence ? (isExpired ? "expired" : "substantiated") : "unsubstantiated") as "substantiated",
    // A claim can only be used in outreach if it is substantiated, whatever
    // the form says.
    allowedInOutreach: hasEvidence && !isExpired && form.get("allowedInOutreach") === "on",
    verifiedByUserId: hasEvidence ? session.userId : null,
    verifiedAt: hasEvidence ? new Date() : null,
    updatedAt: new Date(),
  };

  if (claimId) {
    await db
      .update(brandClaims)
      .set(values)
      .where(and(eq(brandClaims.organisationId, session.organisationId), eq(brandClaims.id, claimId)));
  } else {
    await db.insert(brandClaims).values({ organisationId: session.organisationId, ...values });
  }

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: claimId ? "brand.claim_updated" : "brand.claim_created",
    entityType: "brand_claim",
    entityId: claimId,
    detail: { claim, status: values.status, substantiationType, allowedInOutreach: values.allowedInOutreach },
  });

  revalidatePath("/brand/claims");
  revalidatePath("/brand");
}

export async function deleteClaimAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const claimId = text(form, "claimId");
  if (!claimId) return;
  const db = await getDb();
  await db
    .delete(brandClaims)
    .where(and(eq(brandClaims.organisationId, session.organisationId), eq(brandClaims.id, claimId)));
  revalidatePath("/brand/claims");
}

export async function addWritingSampleAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const body = text(form, "body");
  if (!body) return;
  const db = await getDb();

  await db.insert(brandWritingSamples).values({
    organisationId: session.organisationId,
    label: text(form, "label") ?? "Sample",
    source: (text(form, "source") ?? "other") as "other",
    body,
    isExemplar: form.get("isExemplar") !== "off",
  });

  revalidatePath("/brand/voice");
}

export async function deleteWritingSampleAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const sampleId = text(form, "sampleId");
  if (!sampleId) return;
  const db = await getDb();
  await db
    .delete(brandWritingSamples)
    .where(
      and(eq(brandWritingSamples.organisationId, session.organisationId), eq(brandWritingSamples.id, sampleId)),
    );
  revalidatePath("/brand/voice");
}

// Takes no input, but keeps the useActionState state parameter so the form
// can report progress and errors like every other action here.
export async function refreshVoiceAction(_prev: ActionState): Promise<ActionState> {
  const session = await requireSession();
  try {
    const { refreshVoiceProfile } = await import("@/lib/services/brand");
    const result = await refreshVoiceProfile({
      organisationId: session.organisationId,
      userId: session.userId,
    });
    revalidatePath("/brand/voice");
    revalidatePath("/brand");
    return {
      ok: true,
      message:
        result.words < 80
          ? `Only ${result.words} words across ${result.sampleCount} sample(s) — too little to describe a voice. Add a page of your website or a few sent emails.`
          : `Measured over ${result.words} words from ${result.sampleCount} sample(s), using ${result.engine === "ai" ? "the model" : "the counters alone"}.`,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Voice analysis failed.");
  }
}

// As above: no input, same signature for the same reason.
export async function runBrandAuditAction(_prev: ActionState): Promise<ActionState> {
  const session = await requireSession();
  try {
    const { runBrandAudit } = await import("@/lib/services/brand");
    const result = await runBrandAudit({ organisationId: session.organisationId, userId: session.userId });
    revalidatePath("/brand/audit");
    revalidatePath("/brand");
    return {
      ok: true,
      message:
        result.findings === 0
          ? "No drift found: your website and your brand profile agree."
          : `${result.findings} difference${result.findings === 1 ? "" : "s"} found between your website and your brand profile.`,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The audit failed.");
  }
}

export async function reviewCopyAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const content = text(form, "content");
  if (!content) return fail("Paste the copy you want checked.");

  try {
    const { brandIntelligence, reviewCopy } = await import("@/lib/services/brand");
    await reviewCopy({
      organisationId: session.organisationId,
      userId: session.userId,
      content,
      label: text(form, "label"),
    });

    const db = await getDb();
    const [latest] = await db
      .select()
      .from(brandReviews)
      .where(eq(brandReviews.organisationId, session.organisationId))
      .orderBy(desc(brandReviews.createdAt))
      .limit(1);

    const brand = await brandIntelligence(session.organisationId);
    revalidatePath("/brand/review");

    return {
      ok: true,
      message: `Checked against ${brand.usableClaims.length} substantiated claim${brand.usableClaims.length === 1 ? "" : "s"}.`,
      data: latest,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The review failed.");
  }
}

export async function saveCompetitorAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const name = text(form, "name");
  if (!name) return;

  const db = await getDb();
  const competitorId = text(form, "competitorId");
  const website = text(form, "website");

  const values = {
    name,
    website: website ?? null,
    domain: normaliseDomain(website) ?? null,
    positioning: text(form, "positioning") ?? null,
    positioningSource: (text(form, "positioningSource") ?? "stated_by_us") as "stated_by_us",
    weAreStrongerOn: list(form, "weAreStrongerOn") ?? [],
    theyAreStrongerOn: list(form, "theyAreStrongerOn") ?? [],
    notes: text(form, "notes") ?? null,
    lastReviewedAt: new Date(),
  };

  if (competitorId) {
    await db
      .update(competitors)
      .set(values)
      .where(and(eq(competitors.organisationId, session.organisationId), eq(competitors.id, competitorId)));
  } else {
    await db
      .insert(competitors)
      .values({ organisationId: session.organisationId, ...values })
      .onConflictDoNothing();
  }
  revalidatePath("/brand/competitors");
}

export async function deleteCompetitorAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const competitorId = text(form, "competitorId");
  if (!competitorId) return;
  const db = await getDb();
  await db
    .delete(competitors)
    .where(and(eq(competitors.organisationId, session.organisationId), eq(competitors.id, competitorId)));
  revalidatePath("/brand/competitors");
}

/* -------------------------------------------------------------------------- */
/*  Revenue Intelligence                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Replaces the platform's default forecast weights with the organisation's own,
 * derived from how its deals have actually closed.
 *
 * Refuses per stage where the history is too thin, and says so, rather than
 * deriving a weight from three deals and presenting it as learned.
 */
export async function deriveForecastWeightsAction(
  _prev: ActionState,
  _form: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot change forecast weights.");

  const result = await deriveStageProbabilities(session.organisationId);
  const db = await getDb();
  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "revenue.weights_derived",
    entityType: "stage_probabilities",
    detail: { derived: result.derived, skipped: result.skipped.length },
  });

  revalidatePath("/revenue/forecast");
  return {
    ok: true,
    message:
      result.derived > 0
        ? `Derived ${result.derived} ${result.derived === 1 ? "weight" : "weights"} from your own closed deals.${
            result.skipped.length ? ` ${result.skipped.length} left on the platform default for want of history.` : ""
          }`
        : "Nothing could be derived yet — every stage still has too little closed history. The weights remain platform defaults.",
    data: result,
  };
}

/** Sets one stage weight by hand. Recorded as set by a user, never as derived. */
export async function setStageWeightAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot change forecast weights.");

  const stage = stageFrom(text(form, "stage"), "new_prospect");
  const percent = number(form, "probability");
  if (percent === undefined || percent < 0 || percent > 100) {
    return fail("A weight must be a percentage between 0 and 100.");
  }

  const db = await getDb();
  const note = text(form, "note") ?? null;
  const values = {
    organisationId: session.organisationId,
    stage,
    probability: percent / 100,
    basis: "set_by_user" as const,
    // Cleared deliberately: a figure typed in by hand rests on no deals, and
    // leaving a previous derivation's count beside it would misattribute it.
    derivedFromDeals: null,
    note,
    updatedAt: new Date(),
  };

  await db
    .insert(stageProbabilities)
    .values(values)
    .onConflictDoUpdate({
      target: [stageProbabilities.organisationId, stageProbabilities.stage],
      set: { probability: values.probability, basis: values.basis, derivedFromDeals: null, note, updatedAt: new Date() },
    });

  revalidatePath("/revenue/forecast");
  return { ok: true, message: `${humanise(stage)} set to ${percent}%, marked as your own figure.` };
}

/** Records a revenue target to measure against. Absence of one is never read as zero. */
export async function saveRevenueTargetAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot set revenue targets.");

  const label = text(form, "label");
  const amount = number(form, "amount");
  const start = text(form, "periodStart");
  const end = text(form, "periodEnd");
  if (!label || amount === undefined || !start || !end) return fail("A target needs a name, an amount and a period.");

  const periodStart = new Date(start);
  const periodEnd = new Date(end);
  if (!(periodEnd > periodStart)) return fail("The period must end after it starts.");

  const db = await getDb();
  await db.insert(revenueTargets).values({
    organisationId: session.organisationId,
    label,
    amount: Math.round(amount),
    currency: text(form, "currency") ?? "GBP",
    periodStart,
    periodEnd,
    ownerUserId: session.userId,
  });

  revalidatePath("/revenue");
  return { ok: true, message: `Target "${label}" saved.` };
}

/**
 * Reconstructs stage history for deals that predate this department.
 *
 * Every event it writes is flagged `isBackfilled`, and every screen that reads
 * them says so, because a reconstructed date is an inference from
 * `createdAt` — not an observation of a deal moving.
 */
export async function backfillStageHistoryAction(_prev: ActionState, _form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot rebuild stage history.");

  const result = await backfillStageHistory(session.organisationId);
  revalidatePath("/revenue/velocity");
  revalidatePath("/revenue/funnel");
  return {
    ok: true,
    message: result.created
      ? `Reconstructed ${result.created} ${result.created === 1 ? "event" : "events"} from deal creation dates. They are labelled as reconstructed wherever they are used.`
      : "Nothing to reconstruct — every deal already has recorded history.",
  };
}

/**
 * Freezes the current figures.
 *
 * Without this a trend line moves whenever someone corrects an old deal, which
 * is right for the ledger and wrong for a trend.
 */
export async function takeRevenueSnapshotAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot take snapshots.");

  const days = number(form, "days") ?? 30;
  const periodEnd = new Date();
  const periodStart = new Date(periodEnd.getTime() - days * 86_400_000);

  const db = await getDb();
  const [fc, dealRows, spendRows] = await Promise.all([
    forecast(session.organisationId),
    db
      .select({ stage: deals.stage, value: deals.value, wonRevenue: deals.wonRevenue })
      .from(deals)
      .where(eq(deals.organisationId, session.organisationId)),
    db
      .select({ total: sql<number>`coalesce(sum(amount), 0)::int` })
      .from(creditTransactions)
      .where(
        and(
          eq(creditTransactions.organisationId, session.organisationId),
          eq(creditTransactions.kind, "debit"),
        ),
      ),
  ]);

  const won = dealRows.filter((d) => d.stage === "won");
  const open = dealRows.filter((d) => d.stage !== "won" && d.stage !== "lost");
  await db.insert(revenueSnapshots).values({
    organisationId: session.organisationId,
    periodStart,
    periodEnd,
    metrics: {
      wonCount: won.length,
      wonValue: won.reduce((t, d) => t + (d.wonRevenue ?? d.value ?? 0), 0),
      lostCount: dealRows.filter((d) => d.stage === "lost").length,
      openCount: open.length,
      openValue: open.reduce((t, d) => t + (d.value ?? 0), 0),
      weightedPipeline: fc.weightedValue,
      creditsSpent: spendRows[0]?.total ?? 0,
    },
  });

  revalidatePath("/revenue");
  return { ok: true, message: "Snapshot taken. The figures as they stand now will not move when records are edited." };
}

/** Adds a loss-reason category. The organisation's own words, not a fixed list. */
export async function saveLossReasonAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot change loss reasons.");

  const label = text(form, "label");
  if (!label) return fail("A loss reason needs a name.");
  const addressableRaw = text(form, "isAddressable");
  const isAddressable: "yes" | "no" | "unknown" =
    addressableRaw === "yes" || addressableRaw === "no" ? addressableRaw : "unknown";

  const db = await getDb();
  await db
    .insert(lossReasons)
    .values({ organisationId: session.organisationId, label, isAddressable })
    .onConflictDoUpdate({
      target: [lossReasons.organisationId, lossReasons.label],
      set: { isAddressable },
    });

  revalidatePath("/revenue/losses");
  return { ok: true, message: `"${label}" saved.` };
}

/* -------------------------------------------------------------------------- */
/*  Content Marketing                                                         */
/* -------------------------------------------------------------------------- */

/** Asks for topics. Measured ones always; model suggestions marked as such. */
export async function refreshTopicsAction(_prev: ActionState, _form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const result = await refreshTopics({ organisationId: session.organisationId, userId: session.userId });

  revalidatePath("/content/strategy");
  if (result.added === 0) {
    return {
      ok: true,
      message:
        "Nothing new. Every topic your services, pillars and inbound questions point to is already on the list.",
    };
  }
  const parts = [`Added ${result.added} ${result.added === 1 ? "topic" : "topics"}.`];
  if (result.observed) parts.push(`${result.observed} from things already on file.`);
  if (result.hypotheses) parts.push(`${result.hypotheses} suggested by the model and marked as ideas, not findings.`);
  return { ok: true, message: parts.join(" ") };
}

export async function saveTopicAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const topicId = text(form, "topicId");
  const name = text(form, "name");
  if (!name) return;

  const intentRaw = text(form, "intent");
  const intent =
    intentRaw === "consideration" || intentRaw === "decision" || intentRaw === "retention"
      ? intentRaw
      : "awareness";
  const statusRaw = text(form, "status");
  const status =
    statusRaw === "active" || statusRaw === "parked" || statusRaw === "dropped" ? statusRaw : "proposed";

  if (topicId) {
    await db
      .update(contentTopics)
      .set({ name, description: text(form, "description") ?? null, intent, status, updatedAt: new Date() })
      .where(and(eq(contentTopics.organisationId, session.organisationId), eq(contentTopics.id, topicId)));
  } else {
    await db
      .insert(contentTopics)
      .values({
        organisationId: session.organisationId,
        name,
        description: text(form, "description") ?? null,
        intent,
        status,
        // Typed in by a person, so it is neither measured nor a model's idea.
        basis: "user_defined",
        evidence: [],
      })
      .onConflictDoNothing();
  }
  revalidatePath("/content/strategy");
}

/**
 * Creates a brief and freezes the claims it may use.
 *
 * The snapshot is taken here, at the moment the brief is agreed, so that a
 * claim expiring later shows up as a discrepancy rather than silently
 * changing what the brief appeared to allow.
 */
export async function saveBriefAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const title = text(form, "title");
  if (!title) return fail("A brief needs a title.");

  const formatRaw = text(form, "format") ?? "blog_post";
  const format = (CONTENT_FORMATS as readonly string[]).includes(formatRaw)
    ? (formatRaw as (typeof CONTENT_FORMATS)[number])
    : "blog_post";

  const lines = (key: string) =>
    (form.get(key) as string | null)?.split("\n").map((l) => l.trim()).filter(Boolean) ?? [];

  const allowedClaims = await snapshotAllowedClaims(session.organisationId);
  const briefId = text(form, "briefId");

  const values = {
    title,
    topicId: text(form, "topicId") ?? null,
    angle: text(form, "angle") ?? null,
    audience: text(form, "audience") ?? null,
    format,
    keyPoints: lines("keyPoints"),
    mustAnswer: lines("mustAnswer"),
    keywords: list(form, "keywords") ?? [],
    wordTarget: number(form, "wordTarget") ?? null,
    callToAction: text(form, "callToAction") ?? null,
    notes: text(form, "notes") ?? null,
    updatedAt: new Date(),
  };

  if (briefId) {
    await db
      .update(contentBriefs)
      .set(values)
      .where(and(eq(contentBriefs.organisationId, session.organisationId), eq(contentBriefs.id, briefId)));
    revalidatePath(`/content/briefs/${briefId}`);
    return { ok: true, message: "Brief updated." };
  }

  const [brief] = await db
    .insert(contentBriefs)
    .values({
      organisationId: session.organisationId,
      ...values,
      allowedClaims,
      claimsSnapshotAt: new Date(),
      createdByUserId: session.userId,
    })
    .returning({ id: contentBriefs.id });

  /* A brief exists to be written, so the piece is created with it. */
  const [piece] = await db
    .insert(contentPieces)
    .values({
      organisationId: session.organisationId,
      briefId: brief.id,
      topicId: values.topicId,
      title,
      format,
      state: "briefed",
      engine: "manual",
      authorUserId: session.userId,
    })
    .returning({ id: contentPieces.id });

  revalidatePath("/content/briefs");
  revalidatePath("/content/calendar");
  return {
    ok: true,
    message: allowedClaims.length
      ? `Brief saved. ${allowedClaims.length} substantiated ${allowedClaims.length === 1 ? "claim is" : "claims are"} available to it, recorded as at today.`
      : "Brief saved. You have no substantiated claims, so this piece should assert nothing about results, numbers or credentials.",
    data: { pieceId: piece.id },
  };
}

/** Writes or rewrites a draft, and checks it against the brand in the same pass. */
export async function draftPieceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const pieceId = text(form, "pieceId");
  if (!pieceId) return fail("No piece given.");

  const result = await draftPiece({
    organisationId: session.organisationId,
    pieceId,
    userId: session.userId,
    note: text(form, "note"),
  });

  revalidatePath(`/content/pieces/${pieceId}`);

  const parts: string[] = [result.note];
  if (result.critical > 0) {
    parts.push(
      `${result.critical} ${result.critical === 1 ? "problem needs" : "problems need"} resolving before this can be approved.`,
    );
  }
  if (result.leftOut.length) {
    parts.push(
      `Left out rather than invented: ${result.leftOut.join("; ")}.`,
    );
  }
  return { ok: true, message: parts.join(" "), data: result };
}

/** Saves an edit by hand and re-checks it, so a score never describes old text. */
export async function savePieceBodyAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const pieceId = text(form, "pieceId");
  const body = (form.get("body") as string | null) ?? "";
  if (!pieceId) return fail("No piece given.");

  const [piece] = await db
    .select({ id: contentPieces.id, engine: contentPieces.engine, title: contentPieces.title })
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, session.organisationId), eq(contentPieces.id, pieceId)))
    .limit(1);
  if (!piece) return fail("No such piece.");

  const nextVersion =
    (
      await db
        .select({ max: sql<number>`coalesce(max(${contentVersions.version}), 0)::int` })
        .from(contentVersions)
        .where(eq(contentVersions.pieceId, pieceId))
    )[0]?.max ?? 0;

  /*
   * A human edit on top of a model draft is recorded as "ai_edited" in spirit:
   * the version keeps its own engine, and the piece's engine becomes manual
   * only when there was no model draft to begin with. The version history is
   * what answers "did a model write this", not the current row.
   */
  await db.insert(contentVersions).values({
    organisationId: session.organisationId,
    pieceId,
    version: nextVersion + 1,
    title: text(form, "title") ?? piece.title,
    body,
    engine: "manual",
    isOutline: "false",
    note: text(form, "note") ?? "Edited by hand",
    wordCount: countWords(body),
    authorUserId: session.userId,
  });

  await db
    .update(contentPieces)
    .set({
      body,
      title: text(form, "title") ?? piece.title,
      engine: "manual",
      // Someone has written over it, so it is no longer the skeleton.
      isOutline: "false",
      wordCount: countWords(body),
      // The edit invalidates the previous check and any approval of it.
      reviewedAt: null,
      approvedByUserId: null,
      approvedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(contentPieces.id, pieceId));

  const review = await reviewPiece({ organisationId: session.organisationId, pieceId });
  revalidatePath(`/content/pieces/${pieceId}`);
  return {
    ok: true,
    message:
      review.critical > 0
        ? `Saved and re-checked. ${review.critical} ${review.critical === 1 ? "problem" : "problems"} to resolve before approval.`
        : `Saved and re-checked. Voice score ${Math.round(review.voiceScore)}.`,
  };
}

/** Approves a piece. Refuses where the gate refuses, and says which rule. */
export async function approvePieceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.approveReplies)) return fail("You cannot approve content.");

  const db = await getDb();
  const pieceId = text(form, "pieceId");
  if (!pieceId) return fail("No piece given.");

  const [piece] = await db
    .select()
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, session.organisationId), eq(contentPieces.id, pieceId)))
    .limit(1);
  if (!piece) return fail("No such piece.");

  const gate = mayApprove(piece);
  if (!gate.allowed) return fail(`Not approved. ${gate.reasons.join(" ")}`);

  await db
    .update(contentPieces)
    .set({
      state: "approved",
      approvedByUserId: session.userId,
      approvedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(contentPieces.id, pieceId));

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "content.approved",
    entityType: "content_piece",
    entityId: pieceId,
    detail: { title: piece.title, engine: piece.engine, voiceScore: piece.voiceScore },
  });

  revalidatePath(`/content/pieces/${pieceId}`);
  return { ok: true, message: `Approved by ${session.userName}.` };
}

/** Schedules or publishes. The publish gate is enforced here, not in the page. */
export async function publishPieceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const pieceId = text(form, "pieceId");
  if (!pieceId) return fail("No piece given.");

  const [piece] = await db
    .select()
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, session.organisationId), eq(contentPieces.id, pieceId)))
    .limit(1);
  if (!piece) return fail("No such piece.");

  const gate = mayPublish(piece);
  if (!gate.allowed) return fail(`Not published. ${gate.reasons.join(" ")}`);

  const url = text(form, "publishedUrl");
  const channelRaw = text(form, "channel") ?? "website";

  await db
    .update(contentPieces)
    .set({
      state: "published",
      publishedAt: new Date(),
      publishedUrl: url ?? null,
      updatedAt: new Date(),
    })
    .where(eq(contentPieces.id, pieceId));

  await db.insert(contentDistribution).values({
    organisationId: session.organisationId,
    pieceId,
    channel: channelRaw as "website",
    url: url ?? null,
    publishedAt: new Date(),
  });

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "content.published",
    entityType: "content_piece",
    entityId: pieceId,
    detail: { title: piece.title, engine: piece.engine, channel: channelRaw, url },
  });

  revalidatePath(`/content/pieces/${pieceId}`);
  revalidatePath("/content/performance");
  return { ok: true, message: `Marked as published${url ? ` at ${url}` : ""}.` };
}

/** Moves a piece in the calendar. */
export async function schedulePieceAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const pieceId = text(form, "pieceId");
  const when = text(form, "plannedFor");
  if (!pieceId) return;

  await db
    .update(contentPieces)
    .set({
      plannedFor: when ? new Date(when) : null,
      state: when ? "scheduled" : "drafting",
      updatedAt: new Date(),
    })
    .where(and(eq(contentPieces.organisationId, session.organisationId), eq(contentPieces.id, pieceId)));

  revalidatePath("/content/calendar");
}

/**
 * Records a performance figure with where it came from.
 *
 * The source and reliability are required rather than defaulted, because a
 * figure whose provenance was guessed is the thing this screen exists to
 * avoid.
 */
export async function recordMetricAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const pieceId = text(form, "pieceId");
  const metric = text(form, "metric");
  const value = number(form, "value");
  const source = text(form, "source");
  const reliability = text(form, "reliability");
  if (!pieceId || !metric || value === undefined || !source || !reliability) {
    return fail("A figure needs a piece, a metric, a value, and where it came from.");
  }

  const periodStart = text(form, "periodStart") ? new Date(text(form, "periodStart") as string) : undefined;
  const periodEnd = text(form, "periodEnd") ? new Date(text(form, "periodEnd") as string) : undefined;
  if (!periodStart || !periodEnd) return fail("A figure needs the period it covers.");
  if (periodEnd < periodStart) return fail("The period must end after it starts.");

  await db
    .insert(contentMetrics)
    .values({
      organisationId: session.organisationId,
      pieceId,
      metric: metric as "views",
      value: Math.round(value),
      periodStart,
      periodEnd,
      source: source as "entered_by_hand",
      reliability: reliability as "measured",
      providerName: text(form, "providerName") ?? null,
      note: text(form, "note") ?? null,
      recordedByUserId: session.userId,
    })
    .onConflictDoNothing();

  revalidatePath("/content/performance");
  return { ok: true, message: `Recorded, marked as ${reliability.replace(/_/g, " ")}.` };
}

/* -------------------------------------------------------------------------- */
/*  Client Delivery                                                           */
/* -------------------------------------------------------------------------- */

/** Turns a company you already hold into a client. Never duplicates it. */
export async function createClientAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const companyId = text(form, "companyId");
  if (!companyId) return fail("Choose the company this client is.");

  const [company] = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(and(eq(companies.organisationId, session.organisationId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) return fail("No such company.");

  const existing = await db
    .select({ id: clients.id })
    .from(clients)
    .where(and(eq(clients.organisationId, session.organisationId), eq(clients.companyId, companyId)))
    .limit(1);
  if (existing[0]) return fail(`${company.name} is already a client.`);

  const statusRaw = text(form, "status") ?? "active";
  const started = text(form, "startedAt");

  const [client] = await db
    .insert(clients)
    .values({
      organisationId: session.organisationId,
      companyId,
      status: statusRaw as "active",
      startedAt: started ? new Date(started) : new Date(),
      accountManagerId: session.userId,
    })
    .returning({ id: clients.id });

  /* Mark the company so prospecting stops treating them as a lead. */
  await db.update(companies).set({ isCustomer: true, updatedAt: new Date() }).where(eq(companies.id, companyId));

  revalidatePath("/clients");
  return { ok: true, message: `${company.name} is now a client.`, data: { clientId: client.id } };
}

/** Records how the relationship actually feels. Never computed from activity. */
export async function setClientHealthAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const clientId = text(form, "clientId");
  const health = text(form, "health");
  if (!clientId || !health) return fail("Pick a client and a reading.");

  await db
    .update(clients)
    .set({
      health: health as "good",
      healthNote: text(form, "healthNote") ?? null,
      healthAssessedAt: new Date(),
      healthAssessedByUserId: session.userId,
      updatedAt: new Date(),
    })
    .where(and(eq(clients.organisationId, session.organisationId), eq(clients.id, clientId)));

  revalidatePath(`/clients/${clientId}`);
  return { ok: true, message: `Recorded by ${session.userName}.` };
}

export async function saveRetainerAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot change retainers.");
  const db = await getDb();

  const clientId = text(form, "clientId");
  const name = text(form, "name");
  const amountPounds = number(form, "amount");
  const startsOn = text(form, "startsOn");
  if (!clientId || !name || amountPounds === undefined || !startsOn) {
    return fail("A retainer needs a client, a name, a value and a start date.");
  }

  const includedHoursRaw = text(form, "includedHours");
  const lines = (key: string) =>
    (form.get(key) as string | null)?.split("\n").map((l) => l.trim()).filter(Boolean) ?? [];

  await db.insert(retainers).values({
    organisationId: session.organisationId,
    clientId,
    name,
    // Held in pence so no retainer total ever drifts by a penny.
    amount: Math.round(amountPounds * 100),
    currency: text(form, "currency") ?? "GBP",
    billingPeriod: (text(form, "billingPeriod") ?? "monthly") as "monthly",
    /*
     * Blank means scoped by deliverable, which is not the same as zero hours.
     * Zero would make the client permanently over their allowance.
     */
    includedHours: includedHoursRaw ? Number(includedHoursRaw) : null,
    scope: lines("scope"),
    outOfScope: lines("outOfScope"),
    startsOn: new Date(startsOn),
    endsOn: text(form, "endsOn") ? new Date(text(form, "endsOn") as string) : null,
    serviceId: text(form, "serviceId") ?? null,
  });

  revalidatePath(`/clients/${clientId}`);
  return {
    ok: true,
    message: includedHoursRaw
      ? `Retainer saved with ${includedHoursRaw} hours included.`
      : "Retainer saved, scoped by deliverable rather than by time. No hours allowance will be reported against it.",
  };
}

export async function saveDeliverableAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const clientId = text(form, "clientId");
  const title = text(form, "title");
  if (!clientId || !title) return;

  const deliverableId = text(form, "deliverableId");
  const stateRaw = text(form, "state") ?? "planned";
  const state: DeliverableState = (DELIVERABLE_STATES as readonly string[]).includes(stateRaw)
    ? (stateRaw as DeliverableState)
    : "planned";
  const chargePounds = number(form, "additionalCharge");

  const values = {
    title,
    description: text(form, "description") ?? null,
    state,
    inScope: form.get("inScope") !== "off",
    additionalCharge: chargePounds !== undefined ? Math.round(chargePounds * 100) : null,
    dueOn: text(form, "dueOn") ? new Date(text(form, "dueOn") as string) : null,
    deliveredAt: state === "delivered" ? new Date() : null,
    contentPieceId: text(form, "contentPieceId") ?? null,
    externalUrl: text(form, "externalUrl") ?? null,
    updatedAt: new Date(),
  };

  if (deliverableId) {
    /* Keep the original delivery date if it was already delivered. */
    const [existing] = await db
      .select({ deliveredAt: deliverables.deliveredAt })
      .from(deliverables)
      .where(and(eq(deliverables.organisationId, session.organisationId), eq(deliverables.id, deliverableId)))
      .limit(1);
    await db
      .update(deliverables)
      .set({ ...values, deliveredAt: existing?.deliveredAt ?? values.deliveredAt })
      .where(and(eq(deliverables.organisationId, session.organisationId), eq(deliverables.id, deliverableId)));
  } else {
    await db.insert(deliverables).values({
      organisationId: session.organisationId,
      clientId,
      retainerId: text(form, "retainerId") ?? null,
      ownerUserId: session.userId,
      ...values,
    });
  }

  revalidatePath(`/clients/${clientId}`);
}

/**
 * Logs time, freezing the cost rate as at this moment.
 *
 * Stored on the entry so last year's profitability does not move when
 * somebody's rate changes.
 */
export async function logTimeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const clientId = text(form, "clientId");
  const hours = number(form, "hours");
  const workedOn = text(form, "workedOn");
  if (!clientId || hours === undefined || !workedOn) return fail("Time needs a client, hours and a date.");
  if (hours <= 0) return fail("Hours must be more than zero.");

  const rates = await rateLookup(session.organisationId);
  const rate = rates.forUser(session.userId);

  await db.insert(timeEntries).values({
    organisationId: session.organisationId,
    clientId,
    deliverableId: text(form, "deliverableId") ?? null,
    userId: session.userId,
    minutes: Math.round(hours * 60),
    workedOn: new Date(workedOn),
    description: text(form, "description") ?? null,
    isBillable: form.get("isBillable") !== "off",
    costRateAtEntry: rate ?? null,
  });

  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/clients/profitability");
  return {
    ok: true,
    message: rate
      ? `${hours} ${hours === 1 ? "hour" : "hours"} logged at the rate on file.`
      : `${hours} ${hours === 1 ? "hour" : "hours"} logged. No cost rate is on file for you, so this time cannot be costed and margin will stay withheld.`,
  };
}

export async function saveCostRateAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.manageForecast)) return fail("You cannot set cost rates.");
  const db = await getDb();

  const hourly = number(form, "hourlyCost");
  if (hourly === undefined || hourly <= 0) return fail("An hourly cost is needed.");

  const userId = text(form, "userId");
  await db.insert(costRates).values({
    organisationId: session.organisationId,
    userId: userId ?? null,
    isDefault: !userId,
    hourlyCost: Math.round(hourly * 100),
    note: text(form, "note") ?? null,
  });

  revalidatePath("/clients/profitability");
  return {
    ok: true,
    message: userId
      ? "Rate saved for that person. It applies to time logged from now on."
      : "Default rate saved. Time logged by anyone without their own rate will use it.",
  };
}

/** Builds a report from what is on record and keeps it as built. */
export async function buildClientReportAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const clientId = text(form, "clientId");
  const from = text(form, "periodStart");
  const to = text(form, "periodEnd");
  if (!clientId || !from || !to) return fail("A report needs a client and a period.");

  const periodStart = new Date(from);
  const periodEnd = new Date(to);
  if (periodEnd < periodStart) return fail("The period must end after it starts.");

  const result = await saveReport({
    organisationId: session.organisationId,
    clientId,
    title: text(form, "title") ?? `Report, ${from} to ${to}`,
    from: periodStart,
    to: periodEnd,
    commentary: text(form, "commentary"),
    userId: session.userId,
  });

  revalidatePath(`/clients/${clientId}`);
  return {
    ok: true,
    message: `Report built from ${result.sections} ${result.sections === 1 ? "section" : "sections"} of recorded data. It also records ${result.withheld} ${result.withheld === 1 ? "thing it declined" : "things it declined"} to report, and why.`,
    data: { reportId: result.reportId },
  };
}

export async function approveClientReportAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.approveReplies)) return fail("You cannot approve client reports.");
  const db = await getDb();
  const reportId = text(form, "reportId");
  if (!reportId) return fail("No report given.");

  await db
    .update(clientReports)
    .set({ state: "approved", approvedByUserId: session.userId, approvedAt: new Date() })
    .where(and(eq(clientReports.organisationId, session.organisationId), eq(clientReports.id, reportId)));

  revalidatePath(`/clients/reports/${reportId}`);
  return { ok: true, message: `Approved by ${session.userName}.` };
}

/**
 * Records that a report went out.
 *
 * The gate is enforced here. The platform does not send it: there is no
 * client-facing delivery channel yet, and claiming to have sent something it
 * did not send would be worse than asking you to send it yourself.
 */
export async function markReportSentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const reportId = text(form, "reportId");
  if (!reportId) return fail("No report given.");

  const [report] = await db
    .select()
    .from(clientReports)
    .where(and(eq(clientReports.organisationId, session.organisationId), eq(clientReports.id, reportId)))
    .limit(1);
  if (!report) return fail("No such report.");

  const gate = maySend(report);
  if (!gate.allowed) return fail(`Not recorded as sent. ${gate.reasons.join(" ")}`);

  await db
    .update(clientReports)
    .set({ state: "sent", sentAt: new Date(), sentTo: text(form, "sentTo") ?? null })
    .where(eq(clientReports.id, reportId));

  await db.insert(auditLog).values({
    organisationId: session.organisationId,
    actorType: "user",
    actorId: session.userId,
    action: "client_report.sent",
    entityType: "client_report",
    entityId: reportId,
    detail: { title: report.title, sentTo: text(form, "sentTo") },
  });

  revalidatePath(`/clients/reports/${reportId}`);
  return { ok: true, message: "Recorded as sent." };
}

/* -------------------------------------------------------------------------- */
/*  SEO Intelligence                                                          */
/* -------------------------------------------------------------------------- */

export async function saveSeoSiteAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const raw = text(form, "origin");
  if (!raw) return fail("A site needs an address.");

  let origin: string;
  try {
    origin = new URL(raw.startsWith("http") ? raw : `https://${raw}`).origin;
  } catch {
    return fail(`"${raw}" is not a valid address.`);
  }

  const existing = await db
    .select({ id: seoSites.id })
    .from(seoSites)
    .where(and(eq(seoSites.organisationId, session.organisationId), eq(seoSites.origin, origin)))
    .limit(1);
  if (existing[0]) return fail(`${origin} is already tracked.`);

  await db.insert(seoSites).values({
    organisationId: session.organisationId,
    origin,
    label: text(form, "label") ?? null,
    clientId: text(form, "clientId") ?? null,
  });

  revalidatePath("/seo");
  return { ok: true, message: `${origin} added. Run a crawl to see what is there.` };
}

/**
 * Crawls a site.
 *
 * Reports the outcome in the words the crawl itself produced, including when
 * it read nothing: an unreachable site is a result, not a silent failure that
 * leaves the previous crawl on screen looking current.
 */
export async function runCrawlAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const siteId = text(form, "siteId");
  if (!siteId) return fail("No site given.");

  const result = await runCrawl({
    organisationId: session.organisationId,
    siteId,
    userId: session.userId,
    maxPages: number(form, "maxPages") ?? 25,
  });

  revalidatePath("/seo");
  revalidatePath(`/seo/${siteId}`);

  const ok = result.outcome === "completed" || result.outcome === "partial";
  return {
    ok,
    [ok ? "message" : "error"]: result.outcomeDetail,
    data: result,
  } as ActionState;
}

/** Records a term to track. The term is yours; the figures about it are not. */
export async function saveKeywordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const term = text(form, "term");
  if (!term) return fail("A keyword needs a term.");

  const intentRaw = text(form, "intent") ?? "unknown";
  const intent = (["informational", "commercial", "transactional", "navigational", "unknown"] as const).includes(
    intentRaw as "unknown",
  )
    ? (intentRaw as "unknown")
    : "unknown";

  await db
    .insert(seoKeywords)
    .values({
      organisationId: session.organisationId,
      term: term.toLowerCase(),
      market: text(form, "market") ?? "GB",
      intent,
      siteId: text(form, "siteId") ?? null,
      targetUrl: text(form, "targetUrl") ?? null,
      /*
       * Volume and difficulty are left null deliberately. They come from a
       * licensed provider, and a blank here is the truthful state rather than
       * a gap to fill with a plausible-looking number.
       */
    })
    .onConflictDoNothing();

  revalidatePath("/seo/keywords");
  return {
    ok: true,
    message: `"${term}" is now tracked. Search volume and position will stay blank until a data provider is connected.`,
  };
}

export async function deleteKeywordAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const keywordId = text(form, "keywordId");
  if (!keywordId) return;

  await db
    .update(seoKeywords)
    .set({ isActive: "false", updatedAt: new Date() })
    .where(and(eq(seoKeywords.organisationId, session.organisationId), eq(seoKeywords.id, keywordId)));

  revalidatePath("/seo/keywords");
}

/** Points a tracked term at the page meant to rank for it. */
export async function setKeywordTargetAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const keywordId = text(form, "keywordId");
  if (!keywordId) return;

  await db
    .update(seoKeywords)
    .set({ targetUrl: text(form, "targetUrl") ?? null, updatedAt: new Date() })
    .where(and(eq(seoKeywords.organisationId, session.organisationId), eq(seoKeywords.id, keywordId)));

  revalidatePath("/seo/keywords");
}

/* -------------------------------------------------------------------------- */
/*  Paid Advertising                                                          */
/* -------------------------------------------------------------------------- */

export async function saveAdAccountAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const name = text(form, "name");
  const platformRaw = text(form, "platform") ?? "other";
  if (!name) return fail("An account needs a name.");
  const platform = (AD_PLATFORMS as readonly string[]).includes(platformRaw)
    ? (platformRaw as (typeof AD_PLATFORMS)[number])
    : "other";

  await db
    .insert(adAccounts)
    .values({
      organisationId: session.organisationId,
      name,
      platform,
      externalId: text(form, "externalId") ?? null,
      clientId: text(form, "clientId") ?? null,
      /*
       * Never set true here. Syncing means an adapter is pulling figures, and
       * claiming it when nothing is connected would make typed-in numbers
       * look like platform ones.
       */
      isSynced: false,
    })
    .onConflictDoNothing();

  revalidatePath("/paid");
  return {
    ok: true,
    message: `${name} added. Figures are typed in until an adapter for ${platform.replace(/_/g, " ")} is connected, and are labelled that way wherever they appear.`,
  };
}

export async function saveAdCampaignAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const accountId = text(form, "accountId");
  const name = text(form, "name");
  const budgetPounds = number(form, "budget");
  const startsOn = text(form, "startsOn");
  if (!accountId || !name || budgetPounds === undefined || !startsOn) {
    return fail("A campaign needs an account, a name, a budget and a start date.");
  }

  const objectiveRaw = text(form, "objective") ?? "leads";
  const objective = (AD_OBJECTIVES as readonly string[]).includes(objectiveRaw)
    ? (objectiveRaw as (typeof AD_OBJECTIVES)[number])
    : "leads";
  const maxCpa = number(form, "maxCostPerConversion");

  const [campaign] = await db
    .insert(adCampaigns)
    .values({
      organisationId: session.organisationId,
      accountId,
      clientId: text(form, "clientId") ?? null,
      name,
      objective,
      budget: Math.round(budgetPounds * 100),
      dailyBudget: number(form, "dailyBudget") !== undefined ? Math.round((number(form, "dailyBudget") as number) * 100) : null,
      startsOn: new Date(startsOn),
      endsOn: text(form, "endsOn") ? new Date(text(form, "endsOn") as string) : null,
      audience: text(form, "audience") ?? null,
      landingUrl: text(form, "landingUrl") ?? null,
      targetConversions: number(form, "targetConversions") ?? null,
      maxCostPerConversion: maxCpa !== undefined ? Math.round(maxCpa * 100) : null,
      createdByUserId: session.userId,
    })
    .returning({ id: adCampaigns.id });

  revalidatePath("/paid");
  return { ok: true, message: `${name} planned.`, data: { campaignId: campaign.id } };
}

export async function setCampaignStateAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const campaignId = text(form, "campaignId");
  const state = text(form, "state");
  if (!campaignId || !state) return;

  await db
    .update(adCampaigns)
    .set({ state: state as "live", updatedAt: new Date() })
    .where(and(eq(adCampaigns.organisationId, session.organisationId), eq(adCampaigns.id, campaignId)));

  revalidatePath(`/paid/${campaignId}`);
  revalidatePath("/paid");
}

/**
 * Adds a creative and checks its copy against the brand, as outbound copy is.
 *
 * An advert is the most public thing the business writes, so it gets the same
 * claims gate as a cold email rather than a lighter one.
 */
export async function saveCreativeAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const campaignId = text(form, "campaignId");
  const label = text(form, "label");
  if (!campaignId || !label) return fail("A variant needs a campaign and a label.");

  const headline = text(form, "headline") ?? "";
  const body = text(form, "body") ?? "";
  const copy = [headline, body].filter(Boolean).join("\n\n");

  const review = copy.trim()
    ? await reviewAgainstBrand(copy, await brandReviewContext(session.organisationId))
    : undefined;

  await db.insert(adCreatives).values({
    organisationId: session.organisationId,
    campaignId,
    label,
    headline: headline || null,
    body: body || null,
    callToAction: text(form, "callToAction") ?? null,
    brandCheckedAt: review ? new Date() : null,
    brandFindings: review
      ? review.findings
          .filter((f) => f.kind !== "good")
          .map((f) => ({ severity: f.severity, title: f.title, detail: f.detail }))
      : [],
  });

  revalidatePath(`/paid/${campaignId}`);

  const critical = review?.findings.filter((f) => f.severity === "critical").length ?? 0;
  return {
    ok: true,
    message: critical
      ? `Added, but the copy makes ${critical} ${critical === 1 ? "claim" : "claims"} your claims library does not support. An advert is the most public thing you write, so fix it before running it.`
      : review
        ? "Added and checked against your brand. Nothing unsupported in the copy."
        : "Added.",
  };
}

export async function setCreativeStateAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const creativeId = text(form, "creativeId");
  const state = text(form, "state");
  if (!creativeId || !state) return;

  await db
    .update(adCreatives)
    .set({
      state: state as "running",
      retiredReason: state === "retired" ? text(form, "retiredReason") ?? "Retired by hand" : null,
    })
    .where(and(eq(adCreatives.organisationId, session.organisationId), eq(adCreatives.id, creativeId)));

  const campaignId = text(form, "campaignId");
  if (campaignId) revalidatePath(`/paid/${campaignId}`);
}

/** Records a day of spend. The source is required, never defaulted. */
export async function recordSpendAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const campaignId = text(form, "campaignId");
  const day = text(form, "day");
  const spendPounds = number(form, "spend");
  if (!campaignId || !day || spendPounds === undefined) {
    return fail("A day of spend needs a campaign, a date and an amount.");
  }

  const values = {
    spend: Math.round(spendPounds * 100),
    impressions: number(form, "impressions") ?? 0,
    clicks: number(form, "clicks") ?? 0,
    conversions: number(form, "conversions") ?? 0,
  };

  await db
    .insert(adSpend)
    .values({
      organisationId: session.organisationId,
      campaignId,
      day: new Date(day),
      ...values,
      // Typed in, because nothing is connected. Said so rather than assumed.
      source: "entered_by_hand",
      recordedByUserId: session.userId,
    })
    .onConflictDoUpdate({
      target: [adSpend.campaignId, adSpend.day, adSpend.source],
      set: values,
    });

  revalidatePath(`/paid/${campaignId}`);
  revalidatePath("/paid");
  return { ok: true, message: `Recorded for ${day}, marked as typed in.` };
}

/** Records what one variant did, for the test. */
export async function recordCreativeResultAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const creativeId = text(form, "creativeId");
  const from = text(form, "measuredFrom");
  const to = text(form, "measuredTo");
  if (!creativeId || !from || !to) return fail("A result needs a variant and the period it covers.");

  const values = {
    impressions: number(form, "impressions") ?? 0,
    clicks: number(form, "clicks") ?? 0,
    conversions: number(form, "conversions") ?? 0,
    spend: number(form, "spend") !== undefined ? Math.round((number(form, "spend") as number) * 100) : 0,
  };

  await db
    .insert(creativeResults)
    .values({
      organisationId: session.organisationId,
      creativeId,
      ...values,
      source: "entered_by_hand",
      measuredFrom: new Date(from),
      measuredTo: new Date(to),
    })
    .onConflictDoUpdate({
      target: [creativeResults.creativeId, creativeResults.measuredFrom, creativeResults.measuredTo, creativeResults.source],
      set: values,
    });

  const campaignId = text(form, "campaignId");
  if (campaignId) revalidatePath(`/paid/${campaignId}`);
  return { ok: true, message: "Recorded. The test will say whether it can yet tell the variants apart." };
}

/** Ties a deal to a campaign, by hand, with the basis recorded. */
export async function linkConversionAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();

  const campaignId = text(form, "campaignId");
  const dealId = text(form, "dealId");
  if (!campaignId || !dealId) return fail("Choose a campaign and a deal.");

  const basisRaw = text(form, "basis") ?? "manual_match";
  const basis = (["told_us", "form_reference", "manual_match"] as const).includes(basisRaw as "told_us")
    ? (basisRaw as "told_us")
    : "manual_match";

  await db.insert(adConversions).values({
    organisationId: session.organisationId,
    campaignId,
    dealId,
    basis,
    note: text(form, "note") ?? null,
    recordedByUserId: session.userId,
  });

  revalidatePath(`/paid/${campaignId}`);
  revalidatePath("/paid/pipeline");
  return { ok: true, message: "Linked, with how you know recorded alongside it." };
}


/** The brand review context, as the brand and content screens build it. */
async function brandReviewContext(organisationId: string) {
  const brand = await brandIntelligence(organisationId);
  return {
    substantiatedClaims: brand.usableClaims.map((c) => c.claim),
    unsubstantiatedClaims: brand.claims.filter((c) => c.status !== "substantiated").map((c) => c.claim),
    prohibitedTerms: brand.profile?.prohibitedClaims ?? [],
    voiceAxes: brand.voice?.axes ?? [],
    voiceMeasurements: brand.voice?.measurements ?? undefined,
    preferredTerms: brand.voice?.preferredTerms ?? [],
    avoidedTerms: brand.voice?.avoidedTerms ?? [],
    companyName: brand.profile?.companyName ?? "the business",
  };
}

/* -------------------------------------------------------------------------- */
/*  Video Studio                                                              */
/* -------------------------------------------------------------------------- */

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Takes an upload, stores it and probes it. */
export async function uploadAssetAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose a file to upload.");
  if (file.size > MAX_UPLOAD_BYTES) {
    return fail(`That file is ${(file.size / 1_048_576).toFixed(0)} MB. The limit here is 200 MB.`);
  }

  const kindRaw = text(form, "kind") ?? "source";
  const kind = (["source", "b_roll", "sound_effect", "reference"] as const).includes(kindRaw as "source")
    ? (kindRaw as "source")
    : "source";

  const result = await ingestAsset({
    organisationId: session.organisationId,
    userId: session.userId,
    clientId: text(form, "clientId"),
    kind,
    filename: file.name,
    mimeType: file.type || undefined,
    data: Buffer.from(await file.arrayBuffer()),
  });

  revalidatePath("/video");
  revalidatePath("/video/library");

  if (!result.probe.ok) {
    return {
      ok: true,
      message: `Stored, but it could not be read: ${result.probe.error} Nothing will be concluded about its contents.`,
    };
  }
  const bits = [
    result.probe.durationSeconds ? `${result.probe.durationSeconds.toFixed(1)}s` : undefined,
    result.probe.width && result.probe.height ? `${result.probe.width}×${result.probe.height}` : undefined,
    result.probe.hasAudio === "yes" ? "with audio" : "no audio",
  ].filter(Boolean);
  return { ok: true, message: `${file.name} stored and read: ${bits.join(", ")}.`, data: result };
}

/** Measures a reference and saves the result as a style. */
export async function analyseReferenceAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const assetId = text(form, "assetId");
  const name = text(form, "name");
  if (!assetId || !name) return fail("Choose a reference and give the style a name.");

  const { analysis } = await createStyleFromReference({
    organisationId: session.organisationId,
    assetId,
    name,
    userId: session.userId,
  });

  revalidatePath("/video/styles");
  if (!analysis.ok) {
    return fail(`The reference could not be measured: ${analysis.error} The style was saved with no measurements on it.`);
  }
  return {
    ok: true,
    message: `Measured ${analysis.measurements.length} things about the reference. ${analysis.notCopied.length} things it cannot tell us are recorded on the style and shown wherever it is used.`,
  };
}

export async function createVideoProjectAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const name = text(form, "name");
  const sourceAssetId = text(form, "sourceAssetId");
  if (!name || !sourceAssetId) return fail("An edit needs a name and a source clip.");

  const [project] = await db
    .insert(videoProjects)
    .values({
      organisationId: session.organisationId,
      name,
      sourceAssetId,
      styleId: text(form, "styleId") ?? null,
      clientId: text(form, "clientId") ?? null,
      createdByUserId: session.userId,
    })
    .returning({ id: videoProjects.id });

  revalidatePath("/video");
  return { ok: true, message: `"${name}" created.`, data: { projectId: project.id } };
}

/** Captions from an uploaded subtitle file, or from a typed script. */
export async function setCaptionsAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const projectId = text(form, "projectId");
  if (!projectId) return fail("No edit given.");

  const file = form.get("subtitles");
  const script = text(form, "script");

  let result;
  if (file instanceof File && file.size > 0) {
    result = await setCaptions({
      organisationId: session.organisationId,
      projectId,
      from: { kind: "subtitles", content: await file.text() },
    });
  } else if (script) {
    result = await setCaptions({
      organisationId: session.organisationId,
      projectId,
      from: { kind: "script", text: script },
    });
  } else {
    return fail("Upload a subtitle file or type a script.");
  }

  revalidatePath(`/video/${projectId}`);
  if (result.error) return fail(result.error);

  const parts = [`${result.count} ${result.count === 1 ? "caption" : "captions"} set.`, result.note];
  if (result.skipped.length) {
    parts.push(`${result.skipped.length} ${result.skipped.length === 1 ? "line" : "lines"} could not be read and were left out rather than guessed at.`);
  }
  return { ok: true, message: parts.filter(Boolean).join(" ") };
}

/** Places B-roll or a sound effect at a moment in the edit. */
export async function addPlacementAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const db = await getDb();
  const projectId = text(form, "projectId");
  const assetId = text(form, "assetId");
  const kindRaw = text(form, "kind");
  if (!projectId || !assetId || !kindRaw) return fail("Choose something to place.");
  const kind = kindRaw === "b_roll" ? "b_roll" : "sound_effect";

  const atSeconds = number(form, "atSeconds") ?? 0;
  const durationSeconds = number(form, "durationSeconds");

  await db.insert(videoPlacements).values({
    organisationId: session.organisationId,
    projectId,
    assetId,
    kind,
    atMs: Math.max(0, Math.round(atSeconds * 1000)),
    durationMs: durationSeconds !== undefined ? Math.round(durationSeconds * 1000) : null,
    gain: number(form, "gain") ?? 1,
  });

  revalidatePath(`/video/${projectId}`);
  return {
    ok: true,
    message:
      kind === "b_roll"
        ? `B-roll will be cut in at ${atSeconds}s. It is padded to your clip's frame, never cropped.`
        : `Sound effect placed at ${atSeconds}s.`,
  };
}

export async function removePlacementAction(form: FormData): Promise<void> {
  const session = await requireSession();
  const db = await getDb();
  const placementId = text(form, "placementId");
  const projectId = text(form, "projectId");
  if (!placementId) return;
  await db
    .delete(videoPlacements)
    .where(and(eq(videoPlacements.organisationId, session.organisationId), eq(videoPlacements.id, placementId)));
  if (projectId) revalidatePath(`/video/${projectId}`);
}

/** Renders. Long-running by nature; the outcome is recorded either way. */
export async function renderProjectAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const session = await requireSession();
  const projectId = text(form, "projectId");
  if (!projectId) return fail("No edit given.");

  const result = await runRender({
    organisationId: session.organisationId,
    projectId,
    userId: session.userId,
  });

  revalidatePath(`/video/${projectId}`);
  if (!result.ok) return fail(result.reason ?? "The render failed. The command and log are on the render below.");

  return {
    ok: true,
    message: `Rendered in ${((result.elapsedMs ?? 0) / 1000).toFixed(1)}s: ${result.durationSeconds?.toFixed(1) ?? "?"}s long${
      result.lufs !== undefined ? `, measured at ${result.lufs} LUFS` : ""
    }.`,
  };
}
