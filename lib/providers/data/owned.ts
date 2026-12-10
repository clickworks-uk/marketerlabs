import { and, eq, gte, ilike, inArray, isNotNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, contacts, dataPoints } from "@/lib/db/schema";
import type {
  DataProvider,
  DiscoveryResult,
  EnrichmentRequest,
  EnrichmentResult,
  ProspectFilters,
  ProviderCompany,
  ProviderContact,
  UsageRestrictions,
} from "../types";
import { normaliseDomain } from "../normalise";

/**
 * Searches the records an organisation already owns: everything previously
 * imported, entered by hand, or retrieved from a licensed provider and
 * therefore held under that provider's terms.
 *
 * This is not a substitute for a licensed data source — it cannot discover a
 * business the organisation has never seen. It exists because searching your
 * own book should not cost a credit, and because every list, campaign and
 * score in the platform is built on owned records regardless of where they
 * originally came from.
 */
export class OwnedRecordsProvider implements DataProvider {
  readonly id = "owned";
  readonly name = "Owned records";
  readonly description =
    "Companies and contacts this organisation already holds. Free to search; never charges credits.";

  readonly capabilities = {
    discoverCompanies: true,
    discoverContacts: true,
    enrichCompany: true,
    enrichContact: true,
    findEmail: false,
    findPhone: false,
    technologies: true,
    growthSignals: true,
  };

  readonly usageRestrictions: UsageRestrictions = {
    exportable: true,
    allowedForOutreach: true,
    licence: "Customer-owned data",
    notes: "Held by the organisation; original provider terms travel with each data point.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [
    "keywords", "industries", "subIndustries", "countries", "regions", "cities",
    "postcodePrefixes", "employeeMin", "employeeMax", "revenueMin", "revenueMax",
    "businessModels", "technologies", "excludeTechnologies", "hasWebsite",
    "growthSignals", "jobTitles", "seniorities", "departments",
    "requireVerifiedEmail", "excludeDomains", "excludeCustomers", "limit", "offset",
  ];

  readonly requiredCredentials: string[] = [];

  constructor(private readonly organisationId: string) {}

  isConfigured(): boolean {
    return true;
  }

  /** Searching data you already hold is free. */
  estimateDiscovery(): number {
    return 0;
  }

  estimateEnrichment(): { operation: string; quantity: number }[] {
    return [];
  }

  /** Builds the company-level WHERE clause from the filter set. */
  private companyConditions(filters: ProspectFilters): SQL[] {
    const where: SQL[] = [eq(companies.organisationId, this.organisationId)];

    if (filters.keywords?.length) {
      const terms = filters.keywords.map((k) =>
        or(
          ilike(companies.name, `%${k}%`),
          ilike(companies.description, `%${k}%`),
          ilike(companies.industry, `%${k}%`),
          ilike(companies.subIndustry, `%${k}%`),
        ),
      );
      const combined = or(...terms);
      if (combined) where.push(combined);
    }

    if (filters.industries?.length) {
      const terms = filters.industries.map((i) =>
        or(ilike(companies.industry, `%${i}%`), ilike(companies.subIndustry, `%${i}%`)),
      );
      const combined = or(...terms);
      if (combined) where.push(combined);
    }

    if (filters.subIndustries?.length) {
      const combined = or(...filters.subIndustries.map((i) => ilike(companies.subIndustry, `%${i}%`)));
      if (combined) where.push(combined);
    }

    if (filters.countries?.length) {
      where.push(inArray(companies.country, filters.countries));
    }

    if (filters.regions?.length) {
      const combined = or(...filters.regions.map((r) => ilike(companies.region, `%${r}%`)));
      if (combined) where.push(combined);
    }

    if (filters.cities?.length) {
      const combined = or(...filters.cities.map((c) => ilike(companies.city, `%${c}%`)));
      if (combined) where.push(combined);
    }

    if (filters.postcodePrefixes?.length) {
      const combined = or(...filters.postcodePrefixes.map((p) => ilike(companies.postcode, `${p}%`)));
      if (combined) where.push(combined);
    }

    // Size and revenue bounds are only applied to records that actually carry
    // the figure: a company with no employee count is not silently excluded by
    // a "5–50 employees" filter, it is reported as unknown so the user can see
    // the gap rather than quietly losing candidates.
    if (filters.employeeMin !== undefined) {
      const c = or(gte(companies.employeeCount, filters.employeeMin), sql`${companies.employeeCount} is null`);
      if (c) where.push(c);
    }
    if (filters.employeeMax !== undefined) {
      const c = or(lte(companies.employeeCount, filters.employeeMax), sql`${companies.employeeCount} is null`);
      if (c) where.push(c);
    }
    if (filters.revenueMin !== undefined) {
      const c = or(gte(companies.revenueMax, filters.revenueMin), sql`${companies.revenueMax} is null`);
      if (c) where.push(c);
    }
    if (filters.revenueMax !== undefined) {
      const c = or(lte(companies.revenueMin, filters.revenueMax), sql`${companies.revenueMin} is null`);
      if (c) where.push(c);
    }

    if (filters.businessModels?.length) {
      where.push(inArray(companies.businessModel, filters.businessModels as ("b2b" | "b2c")[]));
    }

    if (filters.technologies?.length) {
      for (const tech of filters.technologies) {
        where.push(sql`exists (
          select 1 from jsonb_array_elements_text(${companies.technologies}) as t(v)
          where lower(t.v) like ${`%${tech.toLowerCase()}%`}
        )`);
      }
    }

    if (filters.excludeTechnologies?.length) {
      for (const tech of filters.excludeTechnologies) {
        where.push(sql`not exists (
          select 1 from jsonb_array_elements_text(${companies.technologies}) as t(v)
          where lower(t.v) like ${`%${tech.toLowerCase()}%`}
        )`);
      }
    }

    if (filters.growthSignals?.length) {
      for (const signal of filters.growthSignals) {
        where.push(sql`exists (
          select 1 from jsonb_array_elements(${companies.growthSignals}) as g(v)
          where lower(g.v->>'type') like ${`%${signal.toLowerCase()}%`}
        )`);
      }
    }

    if (filters.hasWebsite) {
      where.push(isNotNull(companies.website));
    }

    if (filters.excludeCustomers) {
      where.push(eq(companies.isCustomer, false));
    }

    where.push(eq(companies.isExcluded, false));

    if (filters.excludeDomains?.length) {
      const normalised = filters.excludeDomains
        .map((d) => normaliseDomain(d))
        .filter((d): d is string => Boolean(d));
      if (normalised.length) {
        const c = or(sql`${companies.domain} is null`, notInArray(companies.domain, normalised));
        if (c) where.push(c);
      }
    }

    return where;
  }

  /** Builds the contact-level WHERE clause. */
  private contactConditions(filters: ProspectFilters): SQL[] {
    const where: SQL[] = [
      eq(contacts.organisationId, this.organisationId),
      eq(contacts.isErased, false),
    ];

    // Decision-maker criteria are combined per `contactMatchMode`. Defaulting
    // to "any" is deliberate: these three fields are usually three ways of
    // describing one person, and requiring all of them to match turns a
    // reasonable request into an empty result.
    const decisionMaker: SQL[] = [];
    if (filters.jobTitles?.length) {
      const combined = or(...filters.jobTitles.map((t) => ilike(contacts.jobTitle, `%${t}%`)));
      if (combined) decisionMaker.push(combined);
    }
    if (filters.seniorities?.length) {
      decisionMaker.push(inArray(contacts.seniority, filters.seniorities));
    }
    if (filters.departments?.length) {
      decisionMaker.push(inArray(contacts.department, filters.departments));
    }
    if (decisionMaker.length) {
      if (filters.contactMatchMode === "all") {
        where.push(...decisionMaker);
      } else {
        const combined = or(...decisionMaker);
        if (combined) where.push(combined);
      }
    }
    if (filters.requireVerifiedEmail) {
      where.push(isNotNull(contacts.email));
      where.push(inArray(contacts.emailVerificationStatus, ["valid", "catch_all"]));
    }
    return where;
  }

  async discover(filters: ProspectFilters): Promise<DiscoveryResult> {
    const db = await getDb();
    const limit = Math.min(filters.limit ?? 50, 500);
    const offset = filters.offset ?? 0;

    const companyWhere = this.companyConditions(filters);
    const wantsContactFilter = Boolean(
      filters.jobTitles?.length ||
        filters.seniorities?.length ||
        filters.departments?.length ||
        filters.requireVerifiedEmail,
    );

    // When decision-maker criteria are present, only return companies that
    // actually have a matching contact — "find the managing directors of X"
    // should not return companies where no such person is held.
    if (wantsContactFilter) {
      const contactWhere = this.contactConditions(filters);
      const matching = db
        .select({ id: contacts.companyId })
        .from(contacts)
        .where(and(...contactWhere, isNotNull(contacts.companyId)));
      companyWhere.push(sql`${companies.id} in ${matching}`);
    }

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(companies)
        .where(and(...companyWhere))
        .orderBy(sql`coalesce(${companies.employeeCount}, 0) desc, ${companies.name} asc`)
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(companies)
        .where(and(...companyWhere)),
    ]);

    const companyIds = rows.map((r) => r.id);
    const contactRows = companyIds.length
      ? await db
          .select()
          .from(contacts)
          .where(and(...this.contactConditions(filters), inArray(contacts.companyId, companyIds)))
      : [];

    return {
      provider: this.id,
      totalAvailable: countRows[0]?.total ?? 0,
      unsupportedFilters: [],
      creditsUsed: 0,
      companies: rows.map(
        (r): ProviderCompany => ({
          providerRecordId: r.id,
          name: r.name,
          website: r.website ?? undefined,
          domain: r.domain ?? undefined,
          industry: r.industry ?? undefined,
          subIndustry: r.subIndustry ?? undefined,
          addressLine1: r.addressLine1 ?? undefined,
          city: r.city ?? undefined,
          region: r.region ?? undefined,
          postcode: r.postcode ?? undefined,
          country: r.country ?? undefined,
          employeeCount: r.employeeCount ?? undefined,
          employeeRange: r.employeeRange ?? undefined,
          revenueMin: r.revenueMin ?? undefined,
          revenueMax: r.revenueMax ?? undefined,
          revenueCurrency: r.revenueCurrency ?? undefined,
          description: r.description ?? undefined,
          linkedinUrl: r.linkedinUrl ?? undefined,
          technologies: r.technologies,
          businessModel: r.businessModel,
          growthSignals: r.growthSignals,
        }),
      ),
      contacts: contactRows.map(
        (c): ProviderContact => ({
          providerRecordId: c.id,
          companyRecordId: c.companyId ?? undefined,
          firstName: c.firstName ?? undefined,
          lastName: c.lastName ?? undefined,
          jobTitle: c.jobTitle ?? undefined,
          department: c.department,
          seniority: c.seniority,
          email: c.email ?? undefined,
          emailStatus:
            c.emailVerificationStatus === "unverified" ? "unknown" : c.emailVerificationStatus,
          phone: c.phone ?? undefined,
          linkedinUrl: c.linkedinUrl ?? undefined,
          city: c.city ?? undefined,
          country: c.country ?? undefined,
        }),
      ),
    };
  }

  /**
   * "Enrichment" here means looking up what is already held, including the
   * provenance of each field. It never invents a value and never charges.
   */
  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    const db = await getDb();
    const domain = normaliseDomain(request.domain ?? request.website);

    const matchers: SQL[] = [];
    if (domain) matchers.push(eq(companies.domain, domain));
    if (request.companyName) matchers.push(ilike(companies.name, request.companyName));
    const nameOrDomain = matchers.length ? or(...matchers) : undefined;

    const found = nameOrDomain
      ? await db
          .select()
          .from(companies)
          .where(and(eq(companies.organisationId, this.organisationId), nameOrDomain))
          .limit(1)
      : [];

    const company = found[0];
    if (!company) {
      return {
        provider: this.id,
        matched: false,
        fields: [],
        missing: request.wanted,
        billableUnits: [],
        message: "No owned record matches this input.",
      };
    }

    const [companyContacts, provenance] = await Promise.all([
      db
        .select()
        .from(contacts)
        .where(and(eq(contacts.companyId, company.id), eq(contacts.isErased, false))),
      db
        .select()
        .from(dataPoints)
        .where(and(eq(dataPoints.entityType, "company"), eq(dataPoints.entityId, company.id))),
    ]);

    const filled = new Set(provenance.map((p) => p.field));
    return {
      provider: this.id,
      matched: true,
      company: {
        providerRecordId: company.id,
        name: company.name,
        website: company.website ?? undefined,
        domain: company.domain ?? undefined,
        industry: company.industry ?? undefined,
        city: company.city ?? undefined,
        region: company.region ?? undefined,
        country: company.country ?? undefined,
        employeeCount: company.employeeCount ?? undefined,
        description: company.description ?? undefined,
        technologies: company.technologies,
      },
      contacts: companyContacts.map((c) => ({
        providerRecordId: c.id,
        firstName: c.firstName ?? undefined,
        lastName: c.lastName ?? undefined,
        jobTitle: c.jobTitle ?? undefined,
        email: c.email ?? undefined,
        phone: c.phone ?? undefined,
        seniority: c.seniority,
        department: c.department,
      })),
      // Provenance is reported as held, with the original provider preserved —
      // re-reading a record does not relabel its data as ours.
      fields: provenance.map((p) => ({
        field: p.field,
        value: p.value,
        provider: p.provider,
        sourceUrl: p.sourceUrl ?? undefined,
        confidence: p.confidence,
        usageRestrictions: p.usageRestrictions,
        wasBillable: false,
      })),
      missing: request.wanted.filter((w) => !filled.has(w)),
      billableUnits: [],
    };
  }
}
