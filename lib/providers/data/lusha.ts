import { asString, pick, providerFetch } from "../http";
import { employeeBand, inferDepartment, inferSeniority, normaliseDomain } from "../normalise";
import { asNumber, asStringArray } from "../http";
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

const BASE = "https://api.lusha.com";

/**
 * Lusha adapter. Lusha is strongest at contact enrichment — resolving a known
 * person at a known company to a business email and direct dial — so this
 * adapter implements enrichment fully and prospecting only through Lusha's
 * contact search.
 *
 * Verify endpoint shapes against Lusha's current API reference before go-live.
 */
export class LushaProvider implements DataProvider {
  readonly id = "lusha";
  readonly name = "Lusha";
  readonly description = "Licensed contact enrichment: business emails and direct dials.";

  readonly capabilities = {
    discoverCompanies: false,
    discoverContacts: true,
    enrichCompany: true,
    enrichContact: true,
    findEmail: true,
    findPhone: true,
    technologies: false,
    growthSignals: false,
  };

  readonly usageRestrictions: UsageRestrictions = {
    exportable: true,
    allowedForOutreach: true,
    refreshAfterDays: 90,
    licence: "Lusha subscription terms",
    notes: "Licensed contact data. Honour opt-outs both locally and with Lusha.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [
    "jobTitles", "seniorities", "departments", "countries", "cities",
    "industries", "employeeMin", "employeeMax", "limit", "offset",
  ];

  readonly requiredCredentials = ["LUSHA_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private headers(): Record<string, string> {
    return { api_key: this.apiKey ?? "" };
  }

  estimateDiscovery(filters: ProspectFilters): number {
    return Math.min(filters.limit ?? 25, 100);
  }

  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[] {
    const units: { operation: string; quantity: number }[] = [];
    const email = requests.filter((r) => r.wanted.includes("email")).length;
    const phone = requests.filter((r) => r.wanted.includes("phone")).length;
    if (email) units.push({ operation: "verified_email_retrieval", quantity: email });
    if (phone) units.push({ operation: "phone_number_retrieval", quantity: phone });
    return units;
  }

  private mapContact(raw: unknown): ProviderContact | undefined {
    const first = asString(pick(raw, "firstName", "first_name", "data.firstName"));
    const last = asString(pick(raw, "lastName", "last_name", "data.lastName"));
    if (!first && !last) return undefined;
    const title = asString(pick(raw, "jobTitle", "title", "data.jobTitle"));
    const emails = asStringArray(pick(raw, "emailAddresses", "emails", "data.emailAddresses"));
    const phones = asStringArray(pick(raw, "phoneNumbers", "phones", "data.phoneNumbers"));
    return {
      providerRecordId: asString(pick(raw, "id", "contactId")) ?? `${first ?? ""}-${last ?? ""}`,
      companyDomain: normaliseDomain(asString(pick(raw, "companyDomain", "company.domain"))),
      firstName: first,
      lastName: last,
      jobTitle: title,
      seniority: inferSeniority(title) as Seniority,
      department: inferDepartment(title) as Department,
      email: emails[0],
      emailStatus: emails.length ? "valid" : "unknown",
      phone: phones[0],
      linkedinUrl: asString(pick(raw, "linkedinUrl", "social.linkedin")),
      country: asString(pick(raw, "location.country", "country")),
      city: asString(pick(raw, "location.city", "city")),
    };
  }

  private mapCompany(raw: unknown): ProviderCompany | undefined {
    const name = asString(pick(raw, "name", "data.name"));
    if (!name) return undefined;
    const employees = asNumber(pick(raw, "employees", "employeeCount", "data.employees"));
    const website = asString(pick(raw, "website", "domain", "data.website"));
    return {
      providerRecordId: asString(pick(raw, "id")) ?? name,
      name,
      website,
      domain: normaliseDomain(website),
      industry: asString(pick(raw, "industry", "data.industry")),
      city: asString(pick(raw, "location.city", "city")),
      region: asString(pick(raw, "location.state", "state")),
      country: asString(pick(raw, "location.country", "country")),
      employeeCount: employees,
      employeeRange: employeeBand(employees),
      description: asString(pick(raw, "description", "data.description")),
      linkedinUrl: asString(pick(raw, "social.linkedin", "linkedinUrl")),
      technologies: [],
      businessModel: "unknown",
    };
  }

  async discover(filters: ProspectFilters): Promise<DiscoveryResult> {
    if (!this.isConfigured()) throw new Error("Lusha is not configured: set LUSHA_API_KEY.");

    const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/prospecting/contact/search`, {
      method: "POST",
      headers: this.headers(),
      body: {
        pages: {
          page: Math.floor((filters.offset ?? 0) / (filters.limit ?? 25)),
          size: Math.min(filters.limit ?? 25, 100),
        },
        filters: {
          contacts: {
            include: {
              jobTitles: filters.jobTitles,
              seniority: filters.seniorities,
              departments: filters.departments,
              locations: filters.cities ?? filters.countries,
            },
          },
          companies: {
            include: {
              industries: filters.industries,
              sizes:
                filters.employeeMin !== undefined || filters.employeeMax !== undefined
                  ? [{ min: filters.employeeMin ?? 1, max: filters.employeeMax ?? 100000 }]
                  : undefined,
              locations: filters.cities ?? filters.regions ?? filters.countries,
            },
          },
        },
      },
    });

    const rows = Array.isArray(payload.data) ? payload.data : [];
    const contacts = rows.map((r) => this.mapContact(r)).filter((c): c is ProviderContact => Boolean(c));
    const companies = rows
      .map((r) => this.mapCompany(pick(r, "company")))
      .filter((c): c is ProviderCompany => Boolean(c));

    const unsupported: (keyof ProspectFilters)[] = [];
    if (filters.technologies?.length) unsupported.push("technologies");
    if (filters.postcodePrefixes?.length) unsupported.push("postcodePrefixes");
    if (filters.growthSignals?.length) unsupported.push("growthSignals");
    if (filters.revenueMin !== undefined || filters.revenueMax !== undefined) unsupported.push("revenueMin");

    return {
      provider: this.id,
      companies,
      contacts,
      totalAvailable: asNumber(pick(payload, "totalResults", "total")) ?? contacts.length,
      unsupportedFilters: unsupported,
      creditsUsed: contacts.filter((c) => c.email || c.phone).length,
    };
  }

  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    if (!this.isConfigured()) throw new Error("Lusha is not configured: set LUSHA_API_KEY.");

    const domain = normaliseDomain(request.domain ?? request.website);
    const fields: EnrichmentResult["fields"] = [];
    const billable: { operation: string; quantity: number }[] = [];
    let company: ProviderCompany | undefined;
    let contactList: ProviderContact[] | undefined;

    if (domain && request.wanted.some((w) => ["industry", "employeeCount", "description"].includes(w))) {
      const payload = await providerFetch<Record<string, unknown>>(
        this.id,
        `${BASE}/company?domain=${encodeURIComponent(domain)}`,
        { headers: this.headers() },
      );
      company = this.mapCompany(pick(payload, "data") ?? payload);
      if (company) billable.push({ operation: "company_enrichment", quantity: 1 });
    }

    if (request.firstName || request.lastName || request.email) {
      const params = new URLSearchParams();
      if (request.firstName) params.set("firstName", request.firstName);
      if (request.lastName) params.set("lastName", request.lastName);
      if (request.email) params.set("email", request.email);
      if (domain) params.set("companyDomain", domain);
      else if (request.companyName) params.set("companyName", request.companyName);

      const payload = await providerFetch<Record<string, unknown>>(
        this.id,
        `${BASE}/v2/person?${params.toString()}`,
        { headers: this.headers() },
      );
      const person = this.mapContact(pick(payload, "data") ?? payload);
      if (person) {
        contactList = [person];
        if (person.email && request.wanted.includes("email")) {
          billable.push({ operation: "verified_email_retrieval", quantity: 1 });
          fields.push({
            field: "email",
            value: person.email,
            provider: this.id,
            confidence: 0.85,
            usageRestrictions: this.usageRestrictions,
            wasBillable: true,
          });
        }
        if (person.phone && request.wanted.includes("phone")) {
          billable.push({ operation: "phone_number_retrieval", quantity: 1 });
          fields.push({
            field: "phone",
            value: person.phone,
            provider: this.id,
            confidence: 0.8,
            usageRestrictions: this.usageRestrictions,
            wasBillable: true,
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
