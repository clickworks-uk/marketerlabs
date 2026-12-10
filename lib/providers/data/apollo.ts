import {
  asNumber,
  asString,
  asStringArray,
  pick,
  providerFetch,
} from "../http";
import {
  employeeBand,
  inferDepartment,
  inferSeniority,
  normaliseDomain,
} from "../normalise";
import type {
  DataProvider,
  Department,
  DiscoveryResult,
  EnrichmentRequest,
  EnrichmentResult,
  ProspectFilters,
  ProviderCompany,
  ProviderContact,
  Seniority,
  UsageRestrictions,
} from "../types";

const BASE = "https://api.apollo.io/api/v1";

/**
 * Apollo.io adapter, against their authorised REST API.
 *
 * Endpoint paths and payload shapes are read defensively because vendors
 * revise them: every field is pulled through `pick` with fallbacks rather than
 * assuming one shape. Verify the mapping against Apollo's current API
 * reference before relying on this in production, and check your contract
 * covers the use you are putting the data to.
 */
export class ApolloProvider implements DataProvider {
  readonly id = "apollo";
  readonly name = "Apollo.io";
  readonly description =
    "Licensed B2B company and contact database with technographic and headcount filters.";

  readonly capabilities = {
    discoverCompanies: true,
    discoverContacts: true,
    enrichCompany: true,
    enrichContact: true,
    findEmail: true,
    findPhone: true,
    technologies: true,
    growthSignals: false,
  };

  readonly usageRestrictions: UsageRestrictions = {
    exportable: true,
    allowedForOutreach: true,
    refreshAfterDays: 90,
    licence: "Apollo.io subscription terms",
    notes:
      "Contact data is licensed, not owned. Re-verify before each campaign and honour deletion requests received through Apollo as well as locally.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [
    "keywords", "industries", "countries", "regions", "cities", "employeeMin",
    "employeeMax", "revenueMin", "revenueMax", "technologies", "jobTitles",
    "seniorities", "departments", "limit", "offset",
  ];

  readonly requiredCredentials = ["APOLLO_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private headers(): Record<string, string> {
    return { "x-api-key": this.apiKey ?? "" };
  }

  /** Apollo bills per revealed contact, not per search page. */
  estimateDiscovery(filters: ProspectFilters): number {
    const wantsContacts = Boolean(
      filters.jobTitles?.length || filters.seniorities?.length || filters.departments?.length,
    );
    return wantsContacts ? Math.min(filters.limit ?? 25, 100) : 0;
  }

  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[] {
    const units: { operation: string; quantity: number }[] = [];
    const wantsEmail = requests.filter((r) => r.wanted.includes("email")).length;
    const wantsPhone = requests.filter((r) => r.wanted.includes("phone")).length;
    const wantsCompany = requests.filter((r) =>
      r.wanted.some((w) => ["industry", "employeeCount", "technologies", "description"].includes(w)),
    ).length;
    if (wantsEmail) units.push({ operation: "verified_email_retrieval", quantity: wantsEmail });
    if (wantsPhone) units.push({ operation: "phone_number_retrieval", quantity: wantsPhone });
    if (wantsCompany) units.push({ operation: "company_enrichment", quantity: wantsCompany });
    return units;
  }

  /** Maps our filter set onto Apollo's search parameters. */
  private buildSearchBody(filters: ProspectFilters): Record<string, unknown> {
    const locations = [
      ...(filters.cities ?? []),
      ...(filters.regions ?? []),
      ...(filters.countries ?? []),
    ].filter(Boolean);

    const ranges: string[] = [];
    if (filters.employeeMin !== undefined || filters.employeeMax !== undefined) {
      ranges.push(`${filters.employeeMin ?? 1},${filters.employeeMax ?? 100000}`);
    }

    return {
      page: Math.floor((filters.offset ?? 0) / (filters.limit ?? 25)) + 1,
      per_page: Math.min(filters.limit ?? 25, 100),
      q_organization_keyword_tags: filters.industries?.length ? filters.industries : undefined,
      q_keywords: filters.keywords?.length ? filters.keywords.join(" ") : undefined,
      person_locations: locations.length ? locations : undefined,
      organization_locations: locations.length ? locations : undefined,
      organization_num_employees_ranges: ranges.length ? ranges : undefined,
      person_titles: filters.jobTitles?.length ? filters.jobTitles : undefined,
      person_seniorities: filters.seniorities?.length ? filters.seniorities : undefined,
      person_departments: filters.departments?.length ? filters.departments : undefined,
      currently_using_any_of_technology_uids: filters.technologies?.length
        ? filters.technologies.map((t) => t.toLowerCase().replace(/\s+/g, "_"))
        : undefined,
      revenue_range:
        filters.revenueMin !== undefined || filters.revenueMax !== undefined
          ? { min: filters.revenueMin, max: filters.revenueMax }
          : undefined,
    };
  }

  private mapCompany(raw: unknown): ProviderCompany | undefined {
    const name = asString(pick(raw, "name", "organization.name"));
    if (!name) return undefined;
    const website = asString(pick(raw, "website_url", "organization.website_url", "primary_domain"));
    const employees = asNumber(pick(raw, "estimated_num_employees", "organization.estimated_num_employees"));
    return {
      providerRecordId: asString(pick(raw, "id", "organization.id")) ?? name,
      name,
      website,
      domain: normaliseDomain(asString(pick(raw, "primary_domain", "organization.primary_domain")) ?? website),
      industry: asString(pick(raw, "industry", "organization.industry")),
      subIndustry: asStringArray(pick(raw, "keywords", "organization.keywords"))[0],
      addressLine1: asString(pick(raw, "street_address", "organization.street_address")),
      city: asString(pick(raw, "city", "organization.city")),
      region: asString(pick(raw, "state", "organization.state")),
      postcode: asString(pick(raw, "postal_code", "organization.postal_code")),
      country: asString(pick(raw, "country", "organization.country")),
      employeeCount: employees,
      employeeRange: employeeBand(employees),
      revenueMin: asNumber(pick(raw, "annual_revenue", "organization.annual_revenue")),
      revenueMax: asNumber(pick(raw, "annual_revenue", "organization.annual_revenue")),
      description: asString(pick(raw, "short_description", "organization.short_description")),
      linkedinUrl: asString(pick(raw, "linkedin_url", "organization.linkedin_url")),
      technologies: asStringArray(pick(raw, "technology_names", "organization.technology_names")),
      businessModel: "unknown",
    };
  }

  private mapContact(raw: unknown): ProviderContact | undefined {
    const id = asString(pick(raw, "id"));
    if (!id) return undefined;
    const title = asString(pick(raw, "title"));
    const emailStatusRaw = asString(pick(raw, "email_status"));
    return {
      providerRecordId: id,
      companyRecordId: asString(pick(raw, "organization_id", "organization.id")),
      companyDomain: normaliseDomain(asString(pick(raw, "organization.primary_domain", "organization.website_url"))),
      firstName: asString(pick(raw, "first_name")),
      lastName: asString(pick(raw, "last_name")),
      jobTitle: title,
      seniority: (asString(pick(raw, "seniority")) ?? inferSeniority(title)) as Seniority,
      department: inferDepartment(title) as Department,
      email: asString(pick(raw, "email")),
      emailStatus:
        emailStatusRaw === "verified"
          ? "valid"
          : emailStatusRaw === "unavailable"
            ? "unknown"
            : emailStatusRaw === "guessed"
              ? "risky"
              : "unknown",
      phone: asString(pick(raw, "sanitized_phone", "phone_numbers.0.sanitized_number")),
      linkedinUrl: asString(pick(raw, "linkedin_url")),
      city: asString(pick(raw, "city")),
      country: asString(pick(raw, "country")),
    };
  }

  async discover(filters: ProspectFilters): Promise<DiscoveryResult> {
    if (!this.isConfigured()) {
      throw new Error("Apollo is not configured: set APOLLO_API_KEY.");
    }

    const wantsContacts = Boolean(
      filters.jobTitles?.length || filters.seniorities?.length || filters.departments?.length,
    );
    const endpoint = wantsContacts ? "mixed_people/search" : "mixed_companies/search";

    const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/${endpoint}`, {
      method: "POST",
      headers: this.headers(),
      body: this.buildSearchBody(filters),
    });

    const people = Array.isArray(payload.people)
      ? payload.people
      : Array.isArray(payload.contacts)
        ? payload.contacts
        : [];
    const orgs = Array.isArray(payload.organizations)
      ? payload.organizations
      : Array.isArray(payload.accounts)
        ? payload.accounts
        : [];

    const companies = new Map<string, ProviderCompany>();
    for (const org of orgs) {
      const mapped = this.mapCompany(org);
      if (mapped) companies.set(mapped.providerRecordId, mapped);
    }
    const contacts: ProviderContact[] = [];
    for (const person of people) {
      const mapped = this.mapContact(person);
      if (mapped) contacts.push(mapped);
      const org = pick(person, "organization");
      if (org) {
        const mappedOrg = this.mapCompany(org);
        if (mappedOrg && !companies.has(mappedOrg.providerRecordId)) {
          companies.set(mappedOrg.providerRecordId, mappedOrg);
        }
      }
    }

    const unsupported: string[] = [];
    if (filters.postcodePrefixes?.length) unsupported.push("postcodePrefixes");
    if (filters.growthSignals?.length) unsupported.push("growthSignals");
    if (filters.excludeTechnologies?.length) unsupported.push("excludeTechnologies");
    if (filters.businessModels?.length) unsupported.push("businessModels");

    return {
      provider: this.id,
      companies: [...companies.values()],
      contacts,
      totalAvailable: asNumber(pick(payload, "pagination.total_entries")) ?? companies.size,
      unsupportedFilters: unsupported,
      // Only revealed contacts are billable; a company search page is not.
      creditsUsed: contacts.filter((c) => c.email).length,
    };
  }

  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    if (!this.isConfigured()) {
      throw new Error("Apollo is not configured: set APOLLO_API_KEY.");
    }

    const wantsPerson = Boolean(request.firstName || request.lastName || request.email || request.linkedinUrl);
    const domain = normaliseDomain(request.domain ?? request.website);
    const fields: EnrichmentResult["fields"] = [];
    const billable: { operation: string; quantity: number }[] = [];
    let company: ProviderCompany | undefined;
    let contactList: ProviderContact[] | undefined;

    if (domain) {
      const payload = await providerFetch<Record<string, unknown>>(
        this.id,
        `${BASE}/organizations/enrich?domain=${encodeURIComponent(domain)}`,
        { headers: this.headers() },
      );
      company = this.mapCompany(pick(payload, "organization") ?? payload);
      if (company) {
        billable.push({ operation: "company_enrichment", quantity: 1 });
        for (const [field, value] of Object.entries({
          industry: company.industry,
          employeeCount: company.employeeCount,
          description: company.description,
          linkedinUrl: company.linkedinUrl,
          city: company.city,
          technologies: company.technologies?.join(", "),
        })) {
          if (value !== undefined && value !== null && value !== "") {
            fields.push({
              field,
              value: String(value),
              provider: this.id,
              confidence: 0.8,
              usageRestrictions: this.usageRestrictions,
              wasBillable: true,
            });
          }
        }
      }
    }

    if (wantsPerson) {
      const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/people/match`, {
        method: "POST",
        headers: this.headers(),
        body: {
          first_name: request.firstName,
          last_name: request.lastName,
          email: request.email,
          domain,
          organization_name: request.companyName,
          linkedin_url: request.linkedinUrl,
          reveal_personal_emails: false,
          reveal_phone_number: request.wanted.includes("phone"),
        },
      });
      const person = this.mapContact(pick(payload, "person") ?? payload);
      if (person) {
        contactList = [person];
        if (person.email) {
          billable.push({ operation: "verified_email_retrieval", quantity: 1 });
          fields.push({
            field: "email",
            value: person.email,
            provider: this.id,
            confidence: person.emailStatus === "valid" ? 0.9 : 0.6,
            usageRestrictions: this.usageRestrictions,
            wasBillable: true,
          });
        }
        if (person.phone) {
          billable.push({ operation: "phone_number_retrieval", quantity: 1 });
          fields.push({
            field: "phone",
            value: person.phone,
            provider: this.id,
            confidence: 0.75,
            usageRestrictions: this.usageRestrictions,
            wasBillable: true,
          });
        }
        if (person.jobTitle) {
          fields.push({
            field: "jobTitle",
            value: person.jobTitle,
            provider: this.id,
            confidence: 0.85,
            usageRestrictions: this.usageRestrictions,
            wasBillable: false,
          });
        }
      }
    }

    const filled = new Set(fields.map((f) => f.field));
    return {
      provider: this.id,
      matched: Boolean(company || contactList?.length),
      company,
      contacts: contactList,
      fields,
      missing: request.wanted.filter((w) => !filled.has(w)),
      billableUnits: billable,
    };
  }
}
