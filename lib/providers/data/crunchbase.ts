import { asNumber, asString, asStringArray, pick, providerFetch } from "../http";
import { employeeBand, normaliseDomain } from "../normalise";
import type {
  DataProvider,
  DiscoveryResult,
  EnrichmentRequest,
  EnrichmentResult,
  ProspectFilters,
  ProviderCompany,
  UsageRestrictions,
} from "../types";

const BASE = "https://api.crunchbase.com/api/v4";

/**
 * Crunchbase adapter. Company-level only by design: Crunchbase is a firmographic
 * and funding source, not a contact database, so this adapter contributes
 * company records and growth signals (funding rounds, headcount movement) and
 * leaves decision-maker discovery to a contact provider.
 *
 * Verify field identifiers against Crunchbase's current API reference before
 * go-live; the v4 field_ids list changes between plan tiers.
 */
export class CrunchbaseProvider implements DataProvider {
  readonly id = "crunchbase";
  readonly name = "Crunchbase";
  readonly description = "Licensed company, funding and growth-signal data. No contact details.";

  readonly capabilities = {
    discoverCompanies: true,
    discoverContacts: false,
    enrichCompany: true,
    enrichContact: false,
    findEmail: false,
    findPhone: false,
    technologies: false,
    growthSignals: true,
  };

  readonly usageRestrictions: UsageRestrictions = {
    exportable: true,
    allowedForOutreach: true,
    refreshAfterDays: 30,
    licence: "Crunchbase Enterprise/Applications licence",
    notes: "Attribution to Crunchbase is required where this data is displayed externally.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [
    "keywords", "industries", "countries", "regions", "cities",
    "employeeMin", "employeeMax", "revenueMin", "revenueMax", "limit", "offset",
  ];

  readonly requiredCredentials = ["CRUNCHBASE_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  /** Crunchbase bills by subscription rather than per record. */
  estimateDiscovery(): number {
    return 0;
  }

  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[] {
    const company = requests.filter((r) => r.domain || r.companyName).length;
    return company ? [{ operation: "company_enrichment", quantity: company }] : [];
  }

  /** Crunchbase reports headcount as a band; take the midpoint, conservatively. */
  private employeeMidpoint(band?: string): number | undefined {
    if (!band) return undefined;
    const match = band.match(/c_(\d+)_(\d+)/i) ?? band.match(/(\d+)\s*-\s*(\d+)/);
    if (match) {
      const low = Number(match[1]);
      const high = Number(match[2]);
      if (Number.isFinite(low) && Number.isFinite(high)) return Math.round((low + high) / 2);
    }
    return undefined;
  }

  private mapCompany(raw: unknown): ProviderCompany | undefined {
    const properties = pick(raw, "properties") ?? raw;
    const name = asString(pick(properties, "identifier.value", "name"));
    if (!name) return undefined;
    const website = asString(pick(properties, "website.value", "website_url", "homepage_url"));
    const employees = this.employeeMidpoint(asString(pick(properties, "num_employees_enum")));
    const rounds = pick(properties, "funding_rounds");

    return {
      providerRecordId: asString(pick(raw, "uuid", "properties.identifier.uuid")) ?? name,
      name,
      website,
      domain: normaliseDomain(website),
      industry: asStringArray(pick(properties, "categories"))[0],
      subIndustry: asStringArray(pick(properties, "category_groups"))[0],
      city: asString(pick(properties, "location_identifiers.0.value")),
      region: asString(pick(properties, "location_identifiers.1.value")),
      country: asString(pick(properties, "location_identifiers.2.value")),
      employeeCount: employees,
      employeeRange: employees ? employeeBand(employees) : asString(pick(properties, "num_employees_enum")),
      revenueMin: asNumber(pick(properties, "revenue_range")),
      description: asString(pick(properties, "short_description", "description")),
      linkedinUrl: asString(pick(properties, "linkedin.value")),
      technologies: [],
      businessModel: "unknown",
      growthSignals: rounds
        ? [
            {
              type: "funding",
              detail: `Funding activity recorded by Crunchbase: ${asString(pick(properties, "last_funding_type")) ?? "round"}`,
              observedAt: asString(pick(properties, "last_funding_at")) ?? new Date().toISOString(),
              source: "crunchbase",
            },
          ]
        : [],
    };
  }

  async discover(filters: ProspectFilters): Promise<DiscoveryResult> {
    if (!this.isConfigured()) throw new Error("Crunchbase is not configured: set CRUNCHBASE_API_KEY.");

    const query: Record<string, unknown>[] = [];
    if (filters.keywords?.length) {
      query.push({ type: "predicate", field_id: "identifier", operator_id: "contains", values: filters.keywords });
    }
    if (filters.industries?.length) {
      query.push({ type: "predicate", field_id: "categories", operator_id: "includes", values: filters.industries });
    }
    const locations = [...(filters.cities ?? []), ...(filters.regions ?? []), ...(filters.countries ?? [])];
    if (locations.length) {
      query.push({ type: "predicate", field_id: "location_identifiers", operator_id: "includes", values: locations });
    }
    if (filters.employeeMin !== undefined || filters.employeeMax !== undefined) {
      query.push({
        type: "predicate",
        field_id: "num_employees_enum",
        operator_id: "includes",
        values: this.headcountEnums(filters.employeeMin, filters.employeeMax),
      });
    }

    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      `${BASE}/searches/organizations`,
      {
        method: "POST",
        headers: { "X-cb-user-key": this.apiKey ?? "" },
        body: {
          field_ids: [
            "identifier", "short_description", "website", "categories", "category_groups",
            "location_identifiers", "num_employees_enum", "linkedin",
            "last_funding_type", "last_funding_at", "funding_total",
          ],
          query,
          limit: Math.min(filters.limit ?? 25, 100),
        },
      },
    );

    const entities = Array.isArray(payload.entities) ? payload.entities : [];
    const companies = entities.map((e) => this.mapCompany(e)).filter((c): c is ProviderCompany => Boolean(c));

    const unsupported: (keyof ProspectFilters)[] = [];
    if (filters.jobTitles?.length || filters.seniorities?.length) unsupported.push("jobTitles");
    if (filters.technologies?.length) unsupported.push("technologies");
    if (filters.postcodePrefixes?.length) unsupported.push("postcodePrefixes");

    return {
      provider: this.id,
      companies,
      contacts: [],
      totalAvailable: asNumber(pick(payload, "count")) ?? companies.length,
      unsupportedFilters: unsupported,
      creditsUsed: 0,
    };
  }

  /** Translates a headcount range onto Crunchbase's enum bands. */
  private headcountEnums(min?: number, max?: number): string[] {
    const bands: [string, number, number][] = [
      ["c_00001_00010", 1, 10],
      ["c_00011_00050", 11, 50],
      ["c_00051_00100", 51, 100],
      ["c_00101_00250", 101, 250],
      ["c_00251_00500", 251, 500],
      ["c_00501_01000", 501, 1000],
      ["c_01001_05000", 1001, 5000],
      ["c_05001_10000", 5001, 10000],
      ["c_10001_max", 10001, Number.MAX_SAFE_INTEGER],
    ];
    const lower = min ?? 0;
    const upper = max ?? Number.MAX_SAFE_INTEGER;
    return bands.filter(([, bandMin, bandMax]) => bandMax >= lower && bandMin <= upper).map(([id]) => id);
  }

  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    if (!this.isConfigured()) throw new Error("Crunchbase is not configured: set CRUNCHBASE_API_KEY.");
    const domain = normaliseDomain(request.domain ?? request.website);
    if (!domain && !request.companyName) {
      return {
        provider: this.id,
        matched: false,
        fields: [],
        missing: request.wanted,
        billableUnits: [],
        message: "Crunchbase needs a domain or company name.",
      };
    }

    const result = await this.discover({
      keywords: domain ? [domain] : [request.companyName as string],
      limit: 1,
    });
    const company = result.companies[0];
    if (!company) {
      return {
        provider: this.id,
        matched: false,
        fields: [],
        missing: request.wanted,
        billableUnits: [],
        message: "No Crunchbase organisation matched.",
      };
    }

    const fields: EnrichmentResult["fields"] = [];
    for (const [field, value] of Object.entries({
      industry: company.industry,
      employeeCount: company.employeeCount,
      description: company.description,
      linkedinUrl: company.linkedinUrl,
    })) {
      if (value !== undefined && value !== null && value !== "") {
        fields.push({
          field,
          value: String(value),
          provider: this.id,
          confidence: 0.75,
          usageRestrictions: this.usageRestrictions,
          wasBillable: true,
        });
      }
    }

    const filled = new Set(fields.map((f) => f.field));
    return {
      provider: this.id,
      matched: true,
      company,
      fields,
      missing: request.wanted.filter((w) => !filled.has(w)),
      billableUnits: [{ operation: "company_enrichment", quantity: 1 }],
    };
  }
}
