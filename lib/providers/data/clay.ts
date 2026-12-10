import { asString, pick, providerFetch } from "../http";
import { inferDepartment, inferSeniority, normaliseDomain } from "../normalise";
import type {
  DataProvider,
  Department,
  DiscoveryResult,
  EnrichmentRequest,
  EnrichmentResult,
  ProspectFilters,
  ProviderContact,
  Seniority,
  UsageRestrictions,
} from "../types";

/**
 * Clay adapter.
 *
 * Clay is an orchestration layer rather than a database: a Clay table runs its
 * own waterfall of providers and returns the result. This adapter therefore
 * posts an enrichment request to a configured Clay table webhook and reads the
 * response, rather than pretending Clay exposes a searchable corpus. Discovery
 * is not supported, and says so, instead of silently returning nothing.
 */
export class ClayProvider implements DataProvider {
  readonly id = "clay";
  readonly name = "Clay";
  readonly description =
    "Enrichment waterfall. Forwards a record to a Clay table and returns what Clay's own provider chain found.";

  readonly capabilities = {
    discoverCompanies: false,
    discoverContacts: false,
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
    licence: "Clay terms, plus the terms of whichever provider Clay sourced the field from",
    notes:
      "Clay aggregates other providers. The ultimate source is reported where Clay returns it; where it does not, provenance is recorded as Clay itself.",
  };

  readonly supportedFilters: (keyof ProspectFilters)[] = [];
  readonly requiredCredentials = ["CLAY_API_KEY", "CLAY_WEBHOOK_URL"];

  constructor(
    private readonly apiKey?: string,
    private readonly webhookUrl?: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.webhookUrl);
  }

  estimateDiscovery(): number {
    return 0;
  }

  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[] {
    return [{ operation: "contact_enrichment", quantity: requests.length }];
  }

  async discover(): Promise<DiscoveryResult> {
    throw new Error(
      "Clay does not provide prospect discovery. Use a database provider to find companies, then enrich through Clay.",
    );
  }

  async enrich(request: EnrichmentRequest): Promise<EnrichmentResult> {
    if (!this.isConfigured()) {
      throw new Error("Clay is not configured: set CLAY_API_KEY and CLAY_WEBHOOK_URL.");
    }

    const payload = await providerFetch<Record<string, unknown>>(this.id, this.webhookUrl as string, {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}` },
      body: {
        company_name: request.companyName,
        domain: normaliseDomain(request.domain ?? request.website),
        first_name: request.firstName,
        last_name: request.lastName,
        email: request.email,
        linkedin_url: request.linkedinUrl,
        requested_fields: request.wanted,
      },
      timeoutMs: 45_000,
    });

    const fields: EnrichmentResult["fields"] = [];
    const record = (pick(payload, "data", "result") ?? payload) as Record<string, unknown>;

    // Clay returns a flat record keyed by the column names of the table, so
    // only the fields that were asked for are read back out.
    for (const field of request.wanted) {
      const value = asString(record[field]) ?? asString(record[field.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)]);
      if (value) {
        fields.push({
          field,
          value,
          provider: asString(record[`${field}_source`]) ?? this.id,
          confidence: 0.7,
          usageRestrictions: this.usageRestrictions,
          wasBillable: true,
        });
      }
    }

    const title = asString(record.job_title ?? record.jobTitle);
    const contact: ProviderContact | undefined =
      request.firstName || request.lastName
        ? {
            providerRecordId: asString(record.id) ?? `${request.firstName ?? ""}-${request.lastName ?? ""}`,
            firstName: request.firstName,
            lastName: request.lastName,
            jobTitle: title,
            seniority: inferSeniority(title) as Seniority,
            department: inferDepartment(title) as Department,
            email: asString(record.email),
            phone: asString(record.phone),
            emailStatus: record.email ? "unknown" : undefined,
          }
        : undefined;

    const filled = new Set(fields.map((f) => f.field));
    return {
      provider: this.id,
      matched: fields.length > 0,
      contacts: contact ? [contact] : undefined,
      fields,
      missing: request.wanted.filter((w) => !filled.has(w)),
      billableUnits: fields.length ? [{ operation: "contact_enrichment", quantity: 1 }] : [],
    };
  }
}
