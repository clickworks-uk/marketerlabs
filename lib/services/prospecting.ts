import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  companies,
  contacts,
  dataPoints,
  exclusionEntries,
  exclusionLists,
  prospectListMembers,
  prospectLists,
  savedSearches,
} from "@/lib/db/schema";
import { providersFor } from "@/lib/providers/registry";
import type { ProspectFilters, ProviderCompany, ProviderContact } from "@/lib/providers/types";
import {
  companyNameKey,
  employeeBand,
  inferDepartment,
  inferSeniority,
  normaliseDomain,
  normaliseEmail,
} from "@/lib/providers/normalise";
import { estimate } from "@/lib/credits";
import { raiseAutomationEvent } from "@/lib/automation";
import { parseSearch, type Interpretation } from "@/lib/ai/nl-search";

/**
 * Lead Finder: search, explain, cost, and import.
 *
 * Nothing here spends a credit. Discovery against owned records is free, and
 * the paid path (importing provider results into the organisation's own
 * database) is a separate, explicitly-confirmed call with an estimate shown
 * first.
 */

export interface SearchResultRow {
  company: ProviderCompany & { providers: string[] };
  contacts: ProviderContact[];
  /** Why this company matched, derived from the filters that were applied. */
  matchReasons: string[];
  /** Filters this record could not be checked against, for honesty. */
  unknowns: string[];
  /** True when the company is already held by this organisation. */
  alreadyHeld: boolean;
  excludedBy?: string;
}

export interface SearchOutcome {
  rows: SearchResultRow[];
  totalAvailable: number;
  interpretation?: Interpretation;
  filters: ProspectFilters;
  providerResults: { provider: string; name: string; returned: number; error?: string }[];
  unsupportedFilters: string[];
  excludedCount: number;
  duplicateCount: number;
  /** Credits a subsequent import would cost. Zero for owned records. */
  importEstimate: Awaited<ReturnType<typeof estimate>>;
  hasExternalProvider: boolean;
}

/** Explains a match against the filters, naming what could not be checked. */
function explainMatch(
  company: ProviderCompany,
  companyContacts: ProviderContact[],
  filters: ProspectFilters,
): { matchReasons: string[]; unknowns: string[] } {
  const matchReasons: string[] = [];
  const unknowns: string[] = [];

  if (filters.industries?.length) {
    if (company.industry) {
      matchReasons.push(`Industry "${company.industry}" matches your filter.`);
    } else {
      unknowns.push("No industry is held, so the industry filter could not be checked.");
    }
  }

  if (filters.cities?.length || filters.regions?.length) {
    const place = [company.city, company.region].filter(Boolean).join(", ");
    if (place) matchReasons.push(`Located in ${place}.`);
    else unknowns.push("No location is held, so the location filter could not be checked.");
  }

  if (filters.employeeMin !== undefined || filters.employeeMax !== undefined) {
    if (company.employeeCount !== undefined) {
      matchReasons.push(`${company.employeeCount} employees, inside your ${filters.employeeMin ?? 1}–${filters.employeeMax ?? "any"} band.`);
    } else {
      unknowns.push("No employee count is held, so the size filter could not be checked.");
    }
  }

  if (filters.revenueMin !== undefined || filters.revenueMax !== undefined) {
    if (company.revenueMin !== undefined || company.revenueMax !== undefined) {
      matchReasons.push("Reported revenue falls inside your band.");
    } else {
      unknowns.push("No revenue figure is held, so the revenue filter could not be checked.");
    }
  }

  if (filters.technologies?.length) {
    const matched = filters.technologies.filter((t) =>
      company.technologies?.some((ct) => ct.toLowerCase().includes(t.toLowerCase())),
    );
    if (matched.length) matchReasons.push(`Uses ${matched.join(", ")}.`);
    else if (!company.technologies?.length) {
      unknowns.push("No technology data is held, so the technology filter could not be checked.");
    }
  }

  if (filters.growthSignals?.length) {
    if (company.growthSignals?.length) {
      matchReasons.push(`Growth signals on record: ${company.growthSignals.map((s) => s.type).join(", ")}.`);
    } else {
      unknowns.push("No growth signals are held for this company.");
    }
  }

  if (filters.jobTitles?.length || filters.seniorities?.length || filters.departments?.length) {
    const decisionMakers = companyContacts.filter((c) => c.jobTitle || c.seniority);
    if (decisionMakers.length) {
      // Name the actual titles found rather than echoing the filter, so a
      // request for "managing directors" that returned a Managing Partner is
      // visibly that rather than silently presented as an exact match.
      const titles = decisionMakers.slice(0, 3).map((c) => c.jobTitle ?? c.seniority);
      const exact = filters.jobTitles?.length
        ? decisionMakers.some((c) =>
            filters.jobTitles!.some((t) => c.jobTitle?.toLowerCase().includes(t.toLowerCase())),
          )
        : true;
      matchReasons.push(
        `${decisionMakers.length} decision-maker${decisionMakers.length === 1 ? "" : "s"} held: ${titles.join(", ")}.${
          exact ? "" : " None matches the exact title you asked for, but these are at the seniority you targeted."
        }`,
      );
    } else {
      unknowns.push("No decision-maker is held at this company yet; enrichment would be needed.");
    }
  }

  const withEmail = companyContacts.filter((c) => c.email).length;
  if (withEmail) matchReasons.push(`${withEmail} contact${withEmail === 1 ? "" : "s"} with an email address.`);

  if (!matchReasons.length) {
    matchReasons.push("Matched the search, but none of your filters could be confirmed against the data held.");
  }

  return { matchReasons, unknowns };
}

/** Loads the exclusion entries that apply, for filtering results. */
async function activeExclusions(organisationId: string, includeNonDefault = false) {
  const db = await getDb();
  const lists = await db
    .select()
    .from(exclusionLists)
    .where(
      includeNonDefault
        ? eq(exclusionLists.organisationId, organisationId)
        : and(eq(exclusionLists.organisationId, organisationId), eq(exclusionLists.appliedByDefault, true)),
    );
  if (!lists.length) return { domains: new Map<string, string>(), names: new Map<string, string>(), emails: new Map<string, string>() };

  const entries = await db
    .select()
    .from(exclusionEntries)
    .where(inArray(exclusionEntries.listId, lists.map((l) => l.id)));

  const listName = new Map(lists.map((l) => [l.id, l.name]));
  const domains = new Map<string, string>();
  const names = new Map<string, string>();
  const emails = new Map<string, string>();

  for (const entry of entries) {
    const label = listName.get(entry.listId) ?? "exclusion list";
    if (entry.matchType === "domain") {
      const normalised = normaliseDomain(entry.value);
      if (normalised) domains.set(normalised, label);
    } else if (entry.matchType === "company_name") {
      names.set(companyNameKey(entry.value), label);
    } else {
      const normalised = normaliseEmail(entry.value);
      if (normalised) emails.set(normalised, label);
    }
  }

  return { domains, names, emails };
}

/** Runs a search, from either a prompt or explicit filters. */
export async function runSearch(options: {
  organisationId: string;
  prompt?: string;
  filters?: ProspectFilters;
}): Promise<SearchOutcome> {
  const db = await getDb();

  let filters = options.filters ?? {};
  let interpretation: Interpretation | undefined;

  if (options.prompt?.trim()) {
    const parsed = await parseSearch(options.prompt);
    // Explicit filters from the UI win over the prompt's reading of them.
    filters = { ...parsed.filters, ...options.filters };
    interpretation = parsed.interpretation;
  }

  const registry = providersFor(options.organisationId);
  const discovery = await registry.discover(filters);
  const exclusions = await activeExclusions(options.organisationId);

  /* Which of these do we already hold? */
  const domains = discovery.companies
    .map((c) => normaliseDomain(c.domain ?? c.website))
    .filter((d): d is string => Boolean(d));

  const held = domains.length
    ? await db
        .select({ domain: companies.domain })
        .from(companies)
        .where(and(eq(companies.organisationId, options.organisationId), inArray(companies.domain, domains)))
    : [];
  const heldDomains = new Set(held.map((h) => h.domain).filter((d): d is string => Boolean(d)));

  const contactsByCompany = new Map<string, ProviderContact[]>();
  for (const contact of discovery.contacts) {
    const key = contact.companyRecordId ?? contact.companyDomain ?? "";
    const list = contactsByCompany.get(key) ?? [];
    list.push(contact);
    contactsByCompany.set(key, list);
  }

  let excludedCount = 0;
  let duplicateCount = 0;
  const seen = new Set<string>();
  const rows: SearchResultRow[] = [];

  for (const company of discovery.companies) {
    const domain = normaliseDomain(company.domain ?? company.website);
    const nameKey = companyNameKey(company.name);

    // De-duplicate within the result set itself.
    const dedupeKey = domain ?? nameKey;
    if (seen.has(dedupeKey)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(dedupeKey);

    const excludedBy =
      (domain ? exclusions.domains.get(domain) : undefined) ?? exclusions.names.get(nameKey);
    if (excludedBy) {
      excludedCount += 1;
      continue;
    }

    const companyContacts = [
      ...(contactsByCompany.get(company.providerRecordId) ?? []),
      ...(domain ? (contactsByCompany.get(domain) ?? []) : []),
    ].filter((c) => {
      const email = normaliseEmail(c.email);
      return !email || !exclusions.emails.has(email);
    });

    const { matchReasons, unknowns } = explainMatch(company, companyContacts, filters);

    rows.push({
      company,
      contacts: companyContacts,
      matchReasons,
      unknowns,
      alreadyHeld: Boolean(domain && heldDomains.has(domain)),
    });
  }

  /* What would importing these cost? Only records we do not already hold. */
  const newRows = rows.filter((r) => !r.alreadyHeld);
  const importEstimate = await estimate(
    options.organisationId,
    registry.hasExternalDataProvider()
      ? [
          { operation: "company_enrichment", quantity: newRows.filter((r) => r.company.providers.some((p) => p !== "owned")).length },
          {
            operation: "verified_email_retrieval",
            quantity: newRows.flatMap((r) => r.contacts).filter((c) => c.email && c.provider !== "owned").length,
          },
        ]
      : [],
  );

  return {
    rows,
    totalAvailable: discovery.totalAvailable,
    interpretation,
    filters,
    providerResults: discovery.providerResults,
    unsupportedFilters: discovery.unsupportedFilters,
    excludedCount,
    duplicateCount,
    importEstimate,
    hasExternalProvider: registry.hasExternalDataProvider(),
  };
}

/**
 * Imports search results into the organisation's own database, recording the
 * provenance of every field.
 *
 * Only fields that actually arrived are written, and only successfully written
 * billable fields are reported back for charging — a record that could not be
 * saved costs nothing.
 */
export async function importResults(options: {
  organisationId: string;
  rows: { company: ProviderCompany & { providers?: string[] }; contacts: ProviderContact[] }[];
  listId?: string;
  listName?: string;
  actorUserId?: string;
}): Promise<{
  companiesCreated: number;
  companiesUpdated: number;
  contactsCreated: number;
  duplicatesSkipped: number;
  listId?: string;
  billable: { operation: string; quantity: number }[];
}> {
  const db = await getDb();
  const registry = providersFor(options.organisationId);
  const restrictionsByProvider = new Map(
    registry.listStatus().filter((p) => p.usageRestrictions).map((p) => [p.id, p.usageRestrictions!]),
  );

  let listId = options.listId;
  if (!listId && options.listName) {
    const created = await db
      .insert(prospectLists)
      .values({ organisationId: options.organisationId, name: options.listName })
      .returning({ id: prospectLists.id });
    listId = created[0].id;
  }

  let companiesCreated = 0;
  let companiesUpdated = 0;
  let contactsCreated = 0;
  let duplicatesSkipped = 0;
  const billable: { operation: string; quantity: number }[] = [];

  for (const row of options.rows) {
    const domain = normaliseDomain(row.company.domain ?? row.company.website);
    const sourceProvider = row.company.providers?.[0] ?? "unknown";
    const restrictions =
      restrictionsByProvider.get(sourceProvider) ?? {
        exportable: false,
        allowedForOutreach: false,
        licence: "unknown",
        notes: "Provenance unknown, so this record is restricted until reviewed.",
      };

    /* Company: insert or fill gaps on the held record. */
    const existing = domain
      ? await db
          .select({ id: companies.id })
          .from(companies)
          .where(and(eq(companies.organisationId, options.organisationId), eq(companies.domain, domain)))
          .limit(1)
      : [];

    let companyId: string;

    if (existing.length) {
      companyId = existing[0].id;
      // Only fill what is empty: a provider refresh must not overwrite a
      // correction someone made by hand.
      await db
        .update(companies)
        .set({
          industry: sql`coalesce(${companies.industry}, ${row.company.industry ?? null})`,
          subIndustry: sql`coalesce(${companies.subIndustry}, ${row.company.subIndustry ?? null})`,
          website: sql`coalesce(${companies.website}, ${row.company.website ?? null})`,
          city: sql`coalesce(${companies.city}, ${row.company.city ?? null})`,
          region: sql`coalesce(${companies.region}, ${row.company.region ?? null})`,
          postcode: sql`coalesce(${companies.postcode}, ${row.company.postcode ?? null})`,
          country: sql`coalesce(${companies.country}, ${row.company.country ?? null})`,
          employeeCount: sql`coalesce(${companies.employeeCount}, ${row.company.employeeCount ?? null})`,
          employeeRange: sql`coalesce(${companies.employeeRange}, ${employeeBand(row.company.employeeCount) ?? null})`,
          description: sql`coalesce(${companies.description}, ${row.company.description ?? null})`,
          linkedinUrl: sql`coalesce(${companies.linkedinUrl}, ${row.company.linkedinUrl ?? null})`,
          lastRefreshedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(companies.id, companyId));
      companiesUpdated += 1;
    } else {
      const created = await db
        .insert(companies)
        .values({
          organisationId: options.organisationId,
          name: row.company.name,
          website: row.company.website,
          domain,
          industry: row.company.industry,
          subIndustry: row.company.subIndustry,
          addressLine1: row.company.addressLine1,
          city: row.company.city,
          region: row.company.region,
          postcode: row.company.postcode,
          country: row.company.country,
          employeeCount: row.company.employeeCount,
          employeeRange: row.company.employeeRange ?? employeeBand(row.company.employeeCount),
          revenueMin: row.company.revenueMin,
          revenueMax: row.company.revenueMax,
          revenueCurrency: row.company.revenueCurrency ?? "GBP",
          description: row.company.description,
          linkedinUrl: row.company.linkedinUrl,
          technologies: row.company.technologies ?? [],
          businessModel: (row.company.businessModel ?? "unknown") as "unknown",
          growthSignals: row.company.growthSignals ?? [],
          enrichmentStatus: row.company.employeeCount && row.company.industry ? "enriched" : "partially_enriched",
          sourceProvider,
          sourceRecordId: row.company.providerRecordId,
          firstRetrievedAt: new Date(),
          lastRefreshedAt: new Date(),
        })
        .returning({ id: companies.id });
      companyId = created[0].id;
      companiesCreated += 1;

      if (sourceProvider !== "owned") {
        billable.push({ operation: "company_enrichment", quantity: 1 });
      }

      await db.insert(activities).values({
        organisationId: options.organisationId,
        type: "company_added",
        summary: `${row.company.name} added from ${sourceProvider}`,
        companyId,
        actorType: options.actorUserId ? "user" : "system",
        actorId: options.actorUserId,
      });
    }

    /* Provenance for each company field that arrived. */
    const companyFields: [string, unknown][] = [
      ["industry", row.company.industry],
      ["subIndustry", row.company.subIndustry],
      ["employeeCount", row.company.employeeCount],
      ["revenueMin", row.company.revenueMin],
      ["city", row.company.city],
      ["region", row.company.region],
      ["postcode", row.company.postcode],
      ["country", row.company.country],
      ["website", row.company.website],
      ["description", row.company.description],
      ["linkedinUrl", row.company.linkedinUrl],
      ["technologies", row.company.technologies?.length ? row.company.technologies.join(", ") : undefined],
    ];

    for (const [field, value] of companyFields) {
      if (value === undefined || value === null || value === "") continue;
      await db
        .insert(dataPoints)
        .values({
          organisationId: options.organisationId,
          entityType: "company",
          entityId: companyId,
          field,
          value: String(value),
          provider: sourceProvider,
          confidence: sourceProvider === "owned" ? 1 : 0.8,
          usageRestrictions: restrictions,
          wasBillable: sourceProvider !== "owned",
        })
        .onConflictDoNothing();
    }

    /* Contacts. */
    for (const contact of row.contacts) {
      const email = normaliseEmail(contact.email);
      const contactProvider = contact.provider ?? sourceProvider;
      const contactRestrictions = restrictionsByProvider.get(contactProvider) ?? restrictions;

      if (email) {
        const existingContact = await db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.organisationId, options.organisationId), eq(contacts.email, email)))
          .limit(1);
        if (existingContact.length) {
          duplicatesSkipped += 1;
          if (listId) {
            await db
              .insert(prospectListMembers)
              .values({ listId, companyId, contactId: existingContact[0].id })
              .onConflictDoNothing();
          }
          continue;
        }
      }

      const title = contact.jobTitle;
      const createdContact = await db
        .insert(contacts)
        .values({
          organisationId: options.organisationId,
          companyId,
          firstName: contact.firstName,
          lastName: contact.lastName,
          jobTitle: title,
          department: (contact.department ?? inferDepartment(title)) as "other",
          seniority: (contact.seniority ?? inferSeniority(title)) as "unknown",
          email,
          emailVerificationStatus:
            contact.emailStatus === "valid"
              ? "valid"
              : contact.emailStatus === "invalid"
                ? "invalid"
                : contact.emailStatus === "catch_all"
                  ? "catch_all"
                  : contact.emailStatus === "risky"
                    ? "risky"
                    : "unverified",
          phone: contact.phone,
          linkedinUrl: contact.linkedinUrl,
          city: contact.city,
          country: contact.country,
          enrichmentStatus: email ? "enriched" : "partially_enriched",
          sourceProvider: contactProvider,
          sourceRecordId: contact.providerRecordId,
          firstRetrievedAt: new Date(),
          lastRefreshedAt: new Date(),
        })
        .returning({ id: contacts.id });

      const contactId = createdContact[0].id;
      contactsCreated += 1;

      if (contactProvider !== "owned") {
        if (email) billable.push({ operation: "verified_email_retrieval", quantity: 1 });
        if (contact.phone) billable.push({ operation: "phone_number_retrieval", quantity: 1 });
      }

      for (const [field, value] of [
        ["email", email],
        ["phone", contact.phone],
        ["jobTitle", title],
        ["linkedinUrl", contact.linkedinUrl],
      ] as [string, unknown][]) {
        if (value === undefined || value === null || value === "") continue;
        await db
          .insert(dataPoints)
          .values({
            organisationId: options.organisationId,
            entityType: "contact",
            entityId: contactId,
            field,
            value: String(value),
            provider: contactProvider,
            confidence: contactProvider === "owned" ? 1 : field === "email" && contact.emailStatus === "valid" ? 0.9 : 0.7,
            usageRestrictions: contactRestrictions,
            wasBillable: contactProvider !== "owned" && (field === "email" || field === "phone"),
          })
          .onConflictDoNothing();
      }

      if (listId) {
        await db
          .insert(prospectListMembers)
          .values({ listId, companyId, contactId })
          .onConflictDoNothing();
      }
    }

    if (listId && !row.contacts.length) {
      await db.insert(prospectListMembers).values({ listId, companyId }).onConflictDoNothing();
    }
  }

  /* Collapse the billable units by operation. */
  const merged = new Map<string, number>();
  for (const unit of billable) merged.set(unit.operation, (merged.get(unit.operation) ?? 0) + unit.quantity);

  await raiseAutomationEvent(options.organisationId, "prospect.discovered", {
    companiesCreated,
    contactsCreated,
    listId,
  });

  return {
    companiesCreated,
    companiesUpdated,
    contactsCreated,
    duplicatesSkipped,
    listId,
    billable: [...merged.entries()].map(([operation, quantity]) => ({ operation, quantity })),
  };
}

export async function saveSearch(options: {
  organisationId: string;
  userId?: string;
  name: string;
  prompt?: string;
  filters: ProspectFilters;
  interpretation?: Interpretation;
  resultCount?: number;
}): Promise<string> {
  const db = await getDb();
  const created = await db
    .insert(savedSearches)
    .values({
      organisationId: options.organisationId,
      createdByUserId: options.userId,
      name: options.name,
      prompt: options.prompt,
      filters: options.filters as Record<string, unknown>,
      interpretation: options.interpretation,
      lastRunAt: new Date(),
      lastResultCount: options.resultCount,
    })
    .returning({ id: savedSearches.id });
  return created[0].id;
}

/** Finds duplicate contacts and companies already held. */
export async function findDuplicates(organisationId: string) {
  const db = await getDb();

  const duplicateCompanies = await db
    .select({
      nameKey: sql<string>`lower(regexp_replace(${companies.name}, '[^a-zA-Z0-9]', '', 'g'))`,
      count: sql<number>`count(*)::int`,
      ids: sql<string[]>`array_agg(${companies.id}::text)`,
      names: sql<string[]>`array_agg(${companies.name})`,
    })
    .from(companies)
    .where(eq(companies.organisationId, organisationId))
    .groupBy(sql`lower(regexp_replace(${companies.name}, '[^a-zA-Z0-9]', '', 'g'))`)
    .having(sql`count(*) > 1`);

  const duplicateContacts = await db
    .select({
      key: sql<string>`lower(coalesce(${contacts.firstName}, '') || '|' || coalesce(${contacts.lastName}, '') || '|' || coalesce(${contacts.companyId}::text, ''))`,
      count: sql<number>`count(*)::int`,
      ids: sql<string[]>`array_agg(${contacts.id}::text)`,
    })
    .from(contacts)
    .where(and(eq(contacts.organisationId, organisationId), eq(contacts.isErased, false)))
    .groupBy(
      sql`lower(coalesce(${contacts.firstName}, '') || '|' || coalesce(${contacts.lastName}, '') || '|' || coalesce(${contacts.companyId}::text, ''))`,
    )
    .having(sql`count(*) > 1`);

  return { duplicateCompanies, duplicateContacts };
}
