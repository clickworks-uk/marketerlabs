import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  companies,
  contacts,
  dataPoints,
  enrichmentJobs,
  enrichmentRecords,
  leadScores,
  prospectListMembers,
  researchFindings,
  researchProfiles,
} from "@/lib/db/schema";
import { providersFor } from "@/lib/providers/registry";
import type { EnrichmentRequest } from "@/lib/providers/types";
import { normaliseDomain, normaliseEmail } from "@/lib/providers/normalise";
import * as credits from "@/lib/credits";
import { brandContext } from "./session";
import { scoreLead, type ScoreInput } from "@/lib/ai/scoring";
import { researchCompany } from "@/lib/ai/research";
import { raiseAutomationEvent } from "@/lib/automation";
import { inferColumnMapping, parseCsv, splitFullName } from "@/lib/csv";

/**
 * The enrichment engine, lead scoring runner and research runner.
 *
 * The invariant that matters most: credits are reserved up front from the
 * estimate, charged only for units a provider actually delivered, and the
 * remainder released. A record that comes back "not found" or "failed" costs
 * the customer nothing.
 */

export const ENRICHABLE_FIELDS = [
  "email",
  "phone",
  "jobTitle",
  "linkedinUrl",
  "industry",
  "employeeCount",
  "description",
  "technologies",
  "city",
  "country",
] as const;

export interface JobInput {
  /** One row per record to enrich, keyed by our field names. */
  rows: Record<string, string>[];
  wanted: string[];
}

/** Turns a CSV upload into job input, reporting how columns were understood. */
export function prepareCsvJob(csvText: string): {
  rows: Record<string, string>[];
  mapping: ReturnType<typeof inferColumnMapping>;
  problems: { line: number; detail: string }[];
  headers: string[];
} {
  const parsed = parseCsv(csvText);
  const mapping = inferColumnMapping(parsed.headers);

  const rows = parsed.rows.map((row) => {
    const mapped: Record<string, string> = {};
    for (const [field, header] of Object.entries(mapping.mapped)) {
      const value = row[header];
      if (value) mapped[field] = value;
    }
    // A single "Contact Name" column is split rather than discarded.
    if (!mapped.firstName && mapped.fullName) {
      const split = splitFullName(mapped.fullName);
      if (split.firstName) mapped.firstName = split.firstName;
      if (split.lastName) mapped.lastName = split.lastName;
    }
    // Keep the untouched row so nothing the customer uploaded is lost.
    mapped.__raw = JSON.stringify(row);
    return mapped;
  });

  return { rows, mapping, problems: parsed.problems, headers: parsed.headers };
}

/** Builds provider requests and a cost estimate, before any job is created. */
export async function estimateJob(options: {
  organisationId: string;
  input: JobInput;
}): Promise<{
  requests: EnrichmentRequest[];
  estimate: Awaited<ReturnType<typeof credits.estimate>>;
  providerBreakdown: ReturnType<ReturnType<typeof providersFor>["estimateEnrichment"]>["byProvider"];
}> {
  const registry = providersFor(options.organisationId);

  const requests: EnrichmentRequest[] = options.input.rows.map((row) => ({
    companyName: row.companyName,
    domain: normaliseDomain(row.website ?? row.domain),
    website: row.website,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    linkedinUrl: row.linkedinUrl,
    wanted: options.input.wanted,
  }));

  const providerEstimate = registry.estimateEnrichment(requests);
  const units = Object.entries(providerEstimate.byOperation).map(([operation, quantity]) => ({
    operation,
    quantity,
  }));

  return {
    requests,
    estimate: await credits.estimate(options.organisationId, units),
    providerBreakdown: providerEstimate.byProvider,
  };
}

/**
 * Creates and runs an enrichment job.
 *
 * Runs inline and reports per-record status. For very large files this would be
 * moved behind a durable queue; the record-level state machine and the credit
 * accounting are already shaped for that, so only the scheduling changes.
 */
export async function runEnrichmentJob(options: {
  organisationId: string;
  userId?: string;
  name: string;
  source: "csv_upload" | "crm_import" | "list" | "search" | "manual";
  input: JobInput;
  targetListId?: string;
}): Promise<{ jobId: string }> {
  const db = await getDb();
  const registry = providersFor(options.organisationId);
  const { requests, estimate } = await estimateJob({
    organisationId: options.organisationId,
    input: options.input,
  });

  const jobRows = await db
    .insert(enrichmentJobs)
    .values({
      organisationId: options.organisationId,
      createdByUserId: options.userId,
      name: options.name,
      source: options.source,
      operations: options.input.wanted,
      status: "running",
      totalRecords: options.input.rows.length,
      estimatedCredits: estimate.total,
      targetListId: options.targetListId,
      startedAt: new Date(),
    })
    .returning({ id: enrichmentJobs.id });
  const jobId = jobRows[0].id;

  /* Record rows up front so the dashboard shows the full job immediately. */
  const recordIds: string[] = [];
  for (const row of options.input.rows) {
    const inserted = await db
      .insert(enrichmentRecords)
      .values({
        jobId,
        input: row,
        status: "pending",
        fieldsMissing: options.input.wanted,
      })
      .returning({ id: enrichmentRecords.id });
    recordIds.push(inserted[0].id);
  }

  /* Reserve the estimate. If there is not enough, the job fails before any
     provider is called, so nothing is spent and nothing is half-done. */
  let reservationId: string | undefined;
  try {
    const reservation = await credits.reserve({
      organisationId: options.organisationId,
      amount: estimate.total,
      jobId,
      description: `Enrichment job: ${options.name}`,
      actorUserId: options.userId,
    });
    reservationId = reservation.reservationId;
  } catch (error) {
    await db
      .update(enrichmentJobs)
      .set({
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(enrichmentJobs.id, jobId));
    await db.update(enrichmentRecords).set({ status: "failed", message: "Insufficient credits." }).where(eq(enrichmentRecords.jobId, jobId));
    return { jobId };
  }

  const restrictionsByProvider = new Map(
    registry.listStatus().filter((p) => p.usageRestrictions).map((p) => [p.id, p.usageRestrictions!]),
  );

  let enriched = 0;
  let partial = 0;
  let notFound = 0;
  let failed = 0;
  let chargedTotal = 0;

  for (let index = 0; index < requests.length; index += 1) {
    const recordId = recordIds[index];
    const request = requests[index];
    await db.update(enrichmentRecords).set({ status: "processing" }).where(eq(enrichmentRecords.id, recordId));

    try {
      /* Duplicate detection before spending anything. */
      const email = normaliseEmail(request.email);
      if (email) {
        const existing = await db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.organisationId, options.organisationId), eq(contacts.email, email)))
          .limit(1);
        if (existing.length) {
          await db
            .update(enrichmentRecords)
            .set({
              status: "enriched",
              duplicateOfId: existing[0].id,
              contactId: existing[0].id,
              message: "Already held; matched on email address. No credits charged.",
              fieldsFilled: [],
              fieldsMissing: [],
              processedAt: new Date(),
            })
            .where(eq(enrichmentRecords.id, recordId));
          enriched += 1;
          continue;
        }
      }

      const { merged, results } = await registry.enrich(request);
      const providersUsed = results.filter((r) => r.matched).map((r) => r.provider);

      if (!merged.matched) {
        await db
          .update(enrichmentRecords)
          .set({
            status: "not_found",
            message:
              results.map((r) => r.message).filter(Boolean).join(" ") ||
              "No connected provider could match this record. No credits charged.",
            providersUsed: results.map((r) => r.provider),
            creditsCharged: 0,
            processedAt: new Date(),
          })
          .where(eq(enrichmentRecords.id, recordId));
        notFound += 1;
        continue;
      }

      /* Persist the company. */
      const domain = normaliseDomain(merged.company?.domain ?? merged.company?.website ?? request.domain);
      let companyId: string | undefined;

      if (merged.company || request.companyName || domain) {
        const existingCompany = domain
          ? await db
              .select({ id: companies.id })
              .from(companies)
              .where(and(eq(companies.organisationId, options.organisationId), eq(companies.domain, domain)))
              .limit(1)
          : [];

        if (existingCompany.length) {
          companyId = existingCompany[0].id;
          await db
            .update(companies)
            .set({
              industry: sql`coalesce(${companies.industry}, ${merged.company?.industry ?? null})`,
              employeeCount: sql`coalesce(${companies.employeeCount}, ${merged.company?.employeeCount ?? null})`,
              description: sql`coalesce(${companies.description}, ${merged.company?.description ?? null})`,
              city: sql`coalesce(${companies.city}, ${merged.company?.city ?? null})`,
              lastRefreshedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(companies.id, companyId));
        } else {
          const createdCompany = await db
            .insert(companies)
            .values({
              organisationId: options.organisationId,
              name: merged.company?.name ?? request.companyName ?? domain ?? "Unknown company",
              website: merged.company?.website ?? request.website,
              domain,
              industry: merged.company?.industry,
              city: merged.company?.city,
              region: merged.company?.region,
              country: merged.company?.country,
              employeeCount: merged.company?.employeeCount,
              description: merged.company?.description,
              linkedinUrl: merged.company?.linkedinUrl,
              technologies: merged.company?.technologies ?? [],
              enrichmentStatus: merged.missing.length ? "partially_enriched" : "enriched",
              sourceProvider: providersUsed[0],
              firstRetrievedAt: new Date(),
              lastRefreshedAt: new Date(),
            })
            .returning({ id: companies.id });
          companyId = createdCompany[0].id;
        }
      }

      /* Persist the contact. */
      let contactId: string | undefined;
      const providerContact = merged.contacts?.[0];
      const firstName = providerContact?.firstName ?? request.firstName;
      const lastName = providerContact?.lastName ?? request.lastName;
      const resolvedEmail = normaliseEmail(providerContact?.email ?? request.email);

      if (firstName || lastName || resolvedEmail) {
        const createdContact = await db
          .insert(contacts)
          .values({
            organisationId: options.organisationId,
            companyId,
            firstName,
            lastName,
            jobTitle: providerContact?.jobTitle ?? undefined,
            department: (providerContact?.department ?? "other") as "other",
            seniority: (providerContact?.seniority ?? "unknown") as "unknown",
            email: resolvedEmail,
            emailVerificationStatus: "unverified",
            phone: providerContact?.phone,
            linkedinUrl: providerContact?.linkedinUrl ?? request.linkedinUrl,
            enrichmentStatus: merged.missing.length ? "partially_enriched" : "enriched",
            sourceProvider: providersUsed[0],
            firstRetrievedAt: new Date(),
            lastRefreshedAt: new Date(),
          })
          .onConflictDoNothing()
          .returning({ id: contacts.id });
        contactId = createdContact[0]?.id;

        /* Verify the address, which is itself billable only when a paid
           provider actually performs a mailbox check. */
        if (contactId && resolvedEmail && options.input.wanted.includes("email")) {
          const verification = await registry.verifyEmail(resolvedEmail);
          await db
            .update(contacts)
            .set({
              emailVerificationStatus: verification.status === "unknown" ? "unverified" : verification.status,
              emailVerifiedAt: verification.checkedAt,
              emailVerificationProvider: verification.provider,
            })
            .where(eq(contacts.id, contactId));
          if (verification.wasBillable) {
            merged.billableUnits.push({ operation: "email_verification", quantity: 1 });
          }
        }
      }

      /* Provenance for every field delivered. */
      for (const field of merged.fields) {
        const entityType = ["email", "phone", "jobTitle", "linkedinUrl"].includes(field.field)
          ? "contact"
          : "company";
        const entityId = entityType === "contact" ? contactId : companyId;
        if (!entityId) continue;
        await db
          .insert(dataPoints)
          .values({
            organisationId: options.organisationId,
            entityType,
            entityId,
            field: field.field,
            value: field.value,
            provider: field.provider,
            sourceUrl: field.sourceUrl,
            confidence: field.confidence,
            usageRestrictions:
              field.usageRestrictions ??
              restrictionsByProvider.get(field.provider) ?? {
                exportable: false,
                allowedForOutreach: false,
                notes: "Provenance unknown.",
              },
            wasBillable: field.wasBillable,
          })
          .onConflictDoNothing();
      }

      if (contactId && options.targetListId) {
        await db
          .insert(prospectListMembers)
          .values({ listId: options.targetListId, companyId, contactId })
          .onConflictDoNothing();
      }

      /* Charge for delivered units only. */
      const delivered = merged.billableUnits.filter((u) => u.quantity > 0);
      const charge = delivered.length
        ? await credits.charge({
            organisationId: options.organisationId,
            delivered,
            description: `Enrichment: ${request.companyName ?? request.email ?? "record"}`,
            provider: providersUsed.join(", "),
            entityType: "enrichment_record",
            entityId: recordId,
            jobId,
            actorUserId: options.userId,
          })
        : { charged: 0, lines: [] };
      chargedTotal += charge.charged;

      const filled = merged.fields.map((f) => f.field);
      const status = merged.missing.length === 0 ? "enriched" : filled.length ? "partially_enriched" : "not_found";
      if (status === "enriched") enriched += 1;
      else if (status === "partially_enriched") partial += 1;
      else notFound += 1;

      await db
        .update(enrichmentRecords)
        .set({
          status,
          companyId,
          contactId,
          fieldsFilled: filled,
          fieldsMissing: merged.missing,
          providersUsed,
          creditsCharged: charge.charged,
          message:
            status === "partially_enriched"
              ? `Filled ${filled.length} of ${options.input.wanted.length} requested fields. Not found: ${merged.missing.join(", ")}. Charged only for what was delivered.`
              : status === "enriched"
                ? "All requested fields filled."
                : "No usable fields were returned. No credits charged.",
          processedAt: new Date(),
        })
        .where(eq(enrichmentRecords.id, recordId));

      if (contactId || companyId) {
        await db.insert(activities).values({
          organisationId: options.organisationId,
          type: "enriched",
          summary: `Enriched ${request.companyName ?? resolvedEmail ?? "record"} via ${providersUsed.join(", ") || "owned records"}`,
          detail: { filled, missing: merged.missing, credits: charge.charged },
          companyId,
          contactId,
          actorType: options.userId ? "user" : "system",
          actorId: options.userId,
        });
      }
    } catch (error) {
      failed += 1;
      await db
        .update(enrichmentRecords)
        .set({
          status: "failed",
          // A failure is never charged, and the reason is kept so the customer
          // can see whether it was their data or the provider.
          creditsCharged: 0,
          message: error instanceof Error ? error.message : String(error),
          processedAt: new Date(),
        })
        .where(eq(enrichmentRecords.id, recordId));
    }

    await db
      .update(enrichmentJobs)
      .set({
        processedRecords: index + 1,
        enrichedRecords: enriched,
        partialRecords: partial,
        notFoundRecords: notFound,
        failedRecords: failed,
        actualCredits: chargedTotal,
      })
      .where(eq(enrichmentJobs.id, jobId));
  }

  /* Release whatever was reserved and not spent. */
  if (reservationId) {
    await credits.release({
      organisationId: options.organisationId,
      reservationId,
      amount: estimate.total,
      jobId,
    });
  }

  await db
    .update(enrichmentJobs)
    .set({
      status: failed > 0 ? "completed_with_errors" : "completed",
      processedRecords: requests.length,
      enrichedRecords: enriched,
      partialRecords: partial,
      notFoundRecords: notFound,
      failedRecords: failed,
      actualCredits: chargedTotal,
      finishedAt: new Date(),
    })
    .where(eq(enrichmentJobs.id, jobId));

  await raiseAutomationEvent(options.organisationId, "prospect.enriched", {
    jobId,
    enriched,
    partial,
    notFound,
    failed,
    credits: chargedTotal,
  });

  return { jobId };
}

/* -------------------------------------------------------------------------- */
/*  Scoring                                                                   */
/* -------------------------------------------------------------------------- */

/** Scores one company, storing the breakdown and the evidence. */
export async function scoreCompany(options: {
  organisationId: string;
  companyId: string;
  userId?: string;
}): Promise<{ score: number; qualification: string } | undefined> {
  const db = await getDb();
  const [companyRows, brand] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(and(eq(companies.organisationId, options.organisationId), eq(companies.id, options.companyId)))
      .limit(1),
    brandContext(options.organisationId),
  ]);

  const company = companyRows[0];
  if (!company) return undefined;

  const [companyContacts, profileRows] = await Promise.all([
    db
      .select()
      .from(contacts)
      .where(and(eq(contacts.companyId, options.companyId), eq(contacts.isErased, false))),
    db
      .select({ id: researchProfiles.id })
      .from(researchProfiles)
      .where(eq(researchProfiles.companyId, options.companyId))
      .limit(1),
  ]);

  // Only evidenced observations feed the score; hypotheses never do.
  const observations = profileRows.length
    ? await db
        .select({
          title: researchFindings.title,
          detail: researchFindings.detail,
          category: researchFindings.category,
          severity: researchFindings.severity,
        })
        .from(researchFindings)
        .where(and(eq(researchFindings.profileId, profileRows[0].id), eq(researchFindings.kind, "observation")))
    : [];

  const input: ScoreInput = {
    company: {
      name: company.name,
      industry: company.industry,
      subIndustry: company.subIndustry,
      city: company.city,
      region: company.region,
      country: company.country,
      employeeCount: company.employeeCount,
      revenueMin: company.revenueMin,
      revenueMax: company.revenueMax,
      website: company.website,
      technologies: company.technologies,
      growthSignals: company.growthSignals,
      description: company.description,
    },
    contacts: companyContacts.map((c) => ({
      jobTitle: c.jobTitle,
      seniority: c.seniority,
      email: c.email,
      emailVerificationStatus: c.emailVerificationStatus,
      phone: c.phone,
    })),
    icp: brand.profile?.idealCustomerProfile ?? null,
    services: brand.services.map((s) => ({
      id: s.id,
      name: s.name,
      solvesFor: s.solvesFor,
      idealIndustries: s.idealIndustries,
    })),
    researchObservations: observations,
  };

  const result = await scoreLead(input);

  await db.delete(leadScores).where(eq(leadScores.companyId, options.companyId));
  await db.insert(leadScores).values({
    organisationId: options.organisationId,
    companyId: options.companyId,
    contactId: companyContacts[0]?.id,
    score: result.score,
    qualification: result.qualification,
    confidence: result.confidence,
    components: result.components,
    summary: result.summary,
    evidence: result.evidence,
    hypotheses: result.hypotheses,
    recommendedServiceId: result.recommendedServiceId,
    recommendedOffer: result.recommendedOffer,
    engine: result.engine,
  });

  if (result.engine === "ai") {
    await credits.charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_personalisation", quantity: 1 }],
      description: `Lead score narrative: ${company.name}`,
      entityType: "company",
      entityId: options.companyId,
      actorUserId: options.userId,
    });
  }

  await db.insert(activities).values({
    organisationId: options.organisationId,
    type: "scored",
    summary: `${company.name} scored ${result.score}/100 (${result.qualification.replace(/_/g, " ")})`,
    detail: { confidence: result.confidence, engine: result.engine },
    companyId: options.companyId,
    actorType: "system",
  });

  await raiseAutomationEvent(options.organisationId, "prospect.scored", {
    companyId: options.companyId,
    score: result.score,
    qualification: result.qualification,
  });

  return { score: result.score, qualification: result.qualification };
}

/** Scores a batch, used after an import or from the companies screen. */
export async function scoreCompanies(options: {
  organisationId: string;
  companyIds: string[];
  userId?: string;
}): Promise<{ scored: number }> {
  let scored = 0;
  for (const companyId of options.companyIds) {
    const result = await scoreCompany({ ...options, companyId });
    if (result) scored += 1;
  }
  return { scored };
}

/* -------------------------------------------------------------------------- */
/*  Research                                                                  */
/* -------------------------------------------------------------------------- */

/** Researches one company and stores findings with their evidence. */
export async function researchCompanyRecord(options: {
  organisationId: string;
  companyId: string;
  userId?: string;
}): Promise<{ profileId: string; observations: number; hypotheses: number }> {
  const db = await getDb();
  const [companyRows, brand] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(and(eq(companies.organisationId, options.organisationId), eq(companies.id, options.companyId)))
      .limit(1),
    brandContext(options.organisationId),
  ]);

  const company = companyRows[0];
  if (!company) throw new Error("Company not found.");

  await db.delete(researchProfiles).where(eq(researchProfiles.companyId, options.companyId));
  const created = await db
    .insert(researchProfiles)
    .values({ organisationId: options.organisationId, companyId: options.companyId, status: "running" })
    .returning({ id: researchProfiles.id });
  const profileId = created[0].id;

  try {
    const result = await researchCompany({
      companyName: company.name,
      website: company.website,
      industry: company.industry,
      sellerServices: brand.services.map((s) => ({ id: s.id, name: s.name, solvesFor: s.solvesFor })),
    });

    await db
      .update(researchProfiles)
      .set({
        status: "completed",
        businessSummary: result.businessSummary,
        productsAndServices: result.productsAndServices,
        marketPositioning: result.marketPositioning,
        existingMarketing: result.existingMarketing,
        socialPresence: result.socialPresence,
        sourcesInspected: result.sourcesInspected,
        engine: result.engine,
        researchedAt: new Date(),
      })
      .where(eq(researchProfiles.id, profileId));

    for (const finding of result.findings) {
      await db.insert(researchFindings).values({
        profileId,
        kind: finding.kind,
        category: finding.category,
        title: finding.title,
        detail: finding.detail,
        evidence: finding.evidence,
        suggestedServiceId: finding.suggestedServiceId,
        severity: finding.severity,
      });
    }

    /* Technologies observed during research are written back to the company,
       with provenance, so the record improves as a by-product. */
    const technologyFinding = result.findings.find((f) => f.category === "technology");
    if (technologyFinding || result.existingMarketing) {
      const detected = result.existingMarketing?.match(/Detected on their site: ([^.]+)\./)?.[1];
      if (detected) {
        const list = detected.split(",").map((t) => t.trim()).filter(Boolean);
        if (list.length) {
          await db
            .update(companies)
            .set({ technologies: list, updatedAt: new Date() })
            .where(eq(companies.id, options.companyId));
          await db
            .insert(dataPoints)
            .values({
              organisationId: options.organisationId,
              entityType: "company",
              entityId: options.companyId,
              field: "technologies",
              value: list.join(", "),
              provider: "marketerlabs_research",
              sourceUrl: company.website ?? undefined,
              confidence: 0.9,
              usageRestrictions: {
                exportable: true,
                allowedForOutreach: true,
                licence: "Observed from the company's own public website",
              },
              wasBillable: false,
            })
            .onConflictDoNothing();
        }
      }
    }

    if (result.engine === "ai") {
      await credits.charge({
        organisationId: options.organisationId,
        delivered: [{ operation: "ai_research", quantity: 1 }],
        description: `AI research: ${company.name}`,
        entityType: "company",
        entityId: options.companyId,
        actorUserId: options.userId,
      });
    }

    await db.insert(activities).values({
      organisationId: options.organisationId,
      type: "researched",
      summary: `Researched ${company.name}: ${result.findings.filter((f) => f.kind === "observation").length} observations from ${result.sourcesInspected.length} page(s)`,
      detail: { engine: result.engine, sources: result.sourcesInspected.map((s) => s.url) },
      companyId: options.companyId,
      actorType: "system",
    });

    await raiseAutomationEvent(options.organisationId, "prospect.research_completed", {
      companyId: options.companyId,
      observations: result.findings.filter((f) => f.kind === "observation").length,
    });

    return {
      profileId,
      observations: result.findings.filter((f) => f.kind === "observation").length,
      hypotheses: result.findings.filter((f) => f.kind === "hypothesis").length,
    };
  } catch (error) {
    await db
      .update(researchProfiles)
      .set({ status: "failed", error: error instanceof Error ? error.message : String(error) })
      .where(eq(researchProfiles.id, profileId));
    throw error;
  }
}

/** Verifies a batch of held addresses. */
export async function verifyContacts(options: {
  organisationId: string;
  contactIds: string[];
  userId?: string;
}): Promise<{ verified: number; charged: number; byStatus: Record<string, number> }> {
  const db = await getDb();
  const registry = providersFor(options.organisationId);

  const rows = await db
    .select({ id: contacts.id, email: contacts.email })
    .from(contacts)
    .where(
      and(
        eq(contacts.organisationId, options.organisationId),
        inArray(contacts.id, options.contactIds),
        eq(contacts.isErased, false),
      ),
    );

  const byStatus: Record<string, number> = {};
  let charged = 0;
  let verified = 0;

  for (const row of rows) {
    if (!row.email) continue;
    const result = await registry.verifyEmail(row.email);
    byStatus[result.status] = (byStatus[result.status] ?? 0) + 1;
    verified += 1;

    await db
      .update(contacts)
      .set({
        emailVerificationStatus: result.status === "unknown" ? "unverified" : result.status,
        emailVerifiedAt: result.checkedAt,
        emailVerificationProvider: result.provider,
        // An address confirmed bad is suppressed immediately: continuing to
        // mail it damages the sending domain for everything else.
        isSuppressed: result.status === "invalid" ? true : undefined,
        suppressionReason: result.status === "invalid" ? "hard_bounced" : undefined,
        updatedAt: new Date(),
      })
      .where(eq(contacts.id, row.id));

    if (result.wasBillable) {
      const charge = await credits.charge({
        organisationId: options.organisationId,
        delivered: [{ operation: "email_verification", quantity: 1 }],
        description: `Email verification: ${row.email}`,
        provider: result.provider,
        entityType: "contact",
        entityId: row.id,
        actorUserId: options.userId,
      });
      charged += charge.charged;
    }
  }

  return { verified, charged, byStatus };
}

