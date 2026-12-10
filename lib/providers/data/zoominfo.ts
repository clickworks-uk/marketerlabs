import { asNumber, asString, asStringArray, pick, providerFetch } from "../http";
import { employeeBand, inferDepartment, inferSeniority, normaliseDomain } from "../normalise";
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

const BASE = "https://api.zoominfo.com";

/**
 * ZoomInfo adapter. ZoomInfo issues a short-lived JWT from username and
 * password, which is cached here for the life of the process rather than
 * re-requested per call.
 *
 * Verify endpoint shapes against ZoomInfo's current API reference before
 * go-live, and confirm your contract permits the intended use — ZoomInfo's
 * terms are more restrictive about onward processing than most.
 */
export class ZoomInfoProvider implements DataProvider {
  readonly id = "zoominfo";
  readonly name = "ZoomInfo";
  readonly description = "Licensed enterprise B2B database with firmographic and intent filters.";

  readonly capabilities = {
    discoverCompanies: true,
    discoverContacts: true,
    enrichCompany: true,
    enrichContact: true,
    findEmail: true,
    findPhone: true,
    technologies: true,
    growthSignals: true,
  };

  readonly usageRestrictions: UsageRestrictions = {
    exportable: false,
    allowedForOutreach: true,
    refreshAfterDays: 60,
    licence: "ZoomInfo subscription terms",
    notes:
      "Export is disabled by default: most ZoomInfo contracts restrict bulk extraction. Enable only if your agreement permits it.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [
    "keywords", "industries", "countries", "regions", "cities", "postcodePrefixes",
    "employeeMin", "employeeMax", "revenueMin", "revenueMax", "technologies",
    "jobTitles", "seniorities", "departments", "limit", "offset",
  ];

  readonly requiredCredentials = ["ZOOMINFO_USERNAME", "ZOOMINFO_PASSWORD"];

  private token?: { value: string; expiresAt: number };

  constructor(
    private readonly username?: string,
    private readonly password?: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.username && this.password);
  }

  /** Authenticates and caches the JWT until shortly before it expires. */
  private async authHeaders(): Promise<Record<string, string>> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return { authorization: `Bearer ${this.token.value}` };
    }
    const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/authenticate`, {
      method: "POST",
      body: { username: this.username, password: this.password },
    });
    const jwt = asString(pick(payload, "jwt", "token"));
    if (!jwt) throw new Error("ZoomInfo authentication did not return a token.");
    // Tokens are valid for an hour; refresh with five minutes to spare.
    this.token = { value: jwt, expiresAt: Date.now() + 55 * 60 * 1000 };
    return { authorization: `Bearer ${jwt}` };
  }

  estimateDiscovery(filters: ProspectFilters): number {
    const wantsContacts = Boolean(
      filters.jobTitles?.length || filters.seniorities?.length || filters.departments?.length,
    );
    return wantsContacts ? Math.min(filters.limit ?? 25, 100) : 0;
  }

  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[] {
    const units: { operation: string; quantity: number }[] = [];
    const contact = requests.filter((r) => r.firstName || r.lastName || r.email).length;
    const company = requests.filter((r) => r.domain || r.companyName).length;
    if (contact) units.push({ operation: "contact_enrichment", quantity: contact });
    if (company) units.push({ operation: "company_enrichment", quantity: company });
    return units;
  }

  private mapCompany(raw: unknown): ProviderCompany | undefined {
    const name = asString(pick(raw, "name", "companyName"));
    if (!name) return undefined;
    const employees = asNumber(pick(raw, "employeeCount", "employees"));
    const website = asString(pick(raw, "website", "companyWebsite"));
    return {
      providerRecordId: asString(pick(raw, "id", "companyId")) ?? name,
      name,
      website,
      domain: normaliseDomain(website),
      industry: asString(pick(raw, "primaryIndustry.0", "primaryIndustry", "industry")),
      subIndustry: asStringArray(pick(raw, "subIndustry", "industries"))[0],
      addressLine1: asString(pick(raw, "street", "address.street")),
      city: asString(pick(raw, "city", "address.city")),
      region: asString(pick(raw, "state", "address.state")),
      postcode: asString(pick(raw, "zipCode", "address.zip")),
      country: asString(pick(raw, "country", "address.country")),
      employeeCount: employees,
      employeeRange: employeeBand(employees),
      revenueMin: asNumber(pick(raw, "revenueRange.min", "revenue")),
      revenueMax: asNumber(pick(raw, "revenueRange.max", "revenue")),
      description: asString(pick(raw, "descriptionList.0.description", "description")),
      linkedinUrl: asString(pick(raw, "socialMediaUrls.linkedin", "linkedinUrl")),
      technologies: asStringArray(pick(raw, "technologies", "techStack")),
      businessModel: "unknown",
    };
  }

  private mapContact(raw: unknown): ProviderContact | undefined {
    const first = asString(pick(raw, "firstName"));
    const last = asString(pick(raw, "lastName"));
    if (!first && !last) return undefined;
    const title = asString(pick(raw, "jobTitle", "title"));
    const validity = asString(pick(raw, "emailValidationStatus", "emailStatus"));
    return {
      providerRecordId: asString(pick(raw, "id", "personId")) ?? `${first ?? ""}-${last ?? ""}`,
      companyRecordId: asString(pick(raw, "company.id", "companyId")),
      companyDomain: normaliseDomain(asString(pick(raw, "company.website", "companyWebsite"))),
      firstName: first,
      lastName: last,
      jobTitle: title,
      seniority: (asString(pick(raw, "managementLevel.0")) ?? inferSeniority(title)) as Seniority,
      department: (asString(pick(raw, "department")) ?? inferDepartment(title)) as Department,
      email: asString(pick(raw, "email")),
      emailStatus: validity === "Valid" ? "valid" : validity === "Invalid" ? "invalid" : "unknown",
      phone: asString(pick(raw, "directPhoneDoNotCall", "phone", "mobilePhoneDoNotCall")),
      linkedinUrl: asString(pick(raw, "linkedinUrl", "socialMediaUrls.linkedin")),
      city: asString(pick(raw, "city")),
      country: asString(pick(raw, "country")),
    };
  }

  async discover(filters: ProspectFilters): Promise<DiscoveryResult> {
    if (!this.isConfigured()) {
      throw new Error("ZoomInfo is not configured: set ZOOMINFO_USERNAME and ZOOMINFO_PASSWORD.");
    }
    const headers = await this.authHeaders();
    const wantsContacts = Boolean(
      filters.jobTitles?.length || filters.seniorities?.length || filters.departments?.length,
    );

    const locationParts = [...(filters.cities ?? []), ...(filters.regions ?? [])];
    const body: Record<string, unknown> = {
      rpp: Math.min(filters.limit ?? 25, 100),
      page: Math.floor((filters.offset ?? 0) / (filters.limit ?? 25)) + 1,
      companyName: filters.keywords?.join(" "),
      industryKeywords: filters.industries?.join(","),
      state: filters.regions?.join(","),
      metroRegion: locationParts.join(","),
      zipCode: filters.postcodePrefixes?.join(","),
      country: filters.countries?.join(","),
      employeeRangeMin: filters.employeeMin,
      employeeRangeMax: filters.employeeMax,
      revenueMin: filters.revenueMin,
      revenueMax: filters.revenueMax,
      techAttributes: filters.technologies?.join(","),
      ...(wantsContacts
        ? {
            jobTitle: filters.jobTitles?.join(","),
            managementLevel: filters.seniorities?.join(","),
            department: filters.departments?.join(","),
          }
        : {}),
    };

    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      `${BASE}/search/${wantsContacts ? "contact" : "company"}`,
      { method: "POST", headers, body },
    );

    const rows = Array.isArray(payload.data) ? payload.data : [];
    const contacts = wantsContacts
      ? rows.map((r) => this.mapContact(r)).filter((c): c is ProviderContact => Boolean(c))
      : [];
    const companies = wantsContacts
      ? rows.map((r) => this.mapCompany(pick(r, "company"))).filter((c): c is ProviderCompany => Boolean(c))
      : rows.map((r) => this.mapCompany(r)).filter((c): c is ProviderCompany => Boolean(c));

    return {
      provider: this.id,
      companies,
      contacts,
      totalAvailable: asNumber(pick(payload, "maxResults", "totalResults")) ?? rows.length,
      unsupportedFilters: filters.growthSignals?.length ? ["growthSignals"] : [],
      creditsUsed: contacts.length,
    };
  }

  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    if (!this.isConfigured()) {
      throw new Error("ZoomInfo is not configured: set ZOOMINFO_USERNAME and ZOOMINFO_PASSWORD.");
    }
    const headers = await this.authHeaders();
    const domain = normaliseDomain(request.domain ?? request.website);
    const fields: EnrichmentResult["fields"] = [];
    const billable: { operation: string; quantity: number }[] = [];
    let company: ProviderCompany | undefined;
    let contactList: ProviderContact[] | undefined;

    if (domain || request.companyName) {
      const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/enrich/company`, {
        method: "POST",
        headers,
        body: {
          matchCompanyInput: [{ companyWebsite: domain, companyName: request.companyName }],
          outputFields: ["name", "website", "primaryIndustry", "employeeCount", "revenueRange", "city", "state", "country", "technologies", "description"],
        },
      });
      company = this.mapCompany(pick(payload, "data.result.0.data.0", "data.0"));
      if (company) billable.push({ operation: "company_enrichment", quantity: 1 });
    }

    if (request.firstName || request.lastName || request.email) {
      const payload = await providerFetch<Record<string, unknown>>(this.id, `${BASE}/enrich/contact`, {
        method: "POST",
        headers,
        body: {
          matchPersonInput: [
            {
              firstName: request.firstName,
              lastName: request.lastName,
              emailAddress: request.email,
              companyWebsite: domain,
              companyName: request.companyName,
            },
          ],
          outputFields: ["firstName", "lastName", "jobTitle", "email", "emailValidationStatus", "directPhoneDoNotCall", "linkedinUrl", "managementLevel", "department"],
        },
      });
      const person = this.mapContact(pick(payload, "data.result.0.data.0", "data.0"));
      if (person) {
        contactList = [person];
        billable.push({ operation: "contact_enrichment", quantity: 1 });
        for (const [field, value, confidence] of [
          ["email", person.email, person.emailStatus === "valid" ? 0.9 : 0.6],
          ["phone", person.phone, 0.8],
          ["jobTitle", person.jobTitle, 0.9],
        ] as const) {
          if (value) {
            fields.push({
              field,
              value,
              provider: this.id,
              confidence,
              usageRestrictions: this.usageRestrictions,
              wasBillable: field !== "jobTitle",
            });
          }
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
