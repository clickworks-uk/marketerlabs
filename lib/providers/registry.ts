import { config } from "@/lib/config";
import { ApolloProvider } from "./data/apollo";
import { ClayProvider } from "./data/clay";
import { CrunchbaseProvider } from "./data/crunchbase";
import { LushaProvider } from "./data/lusha";
import { OwnedRecordsProvider } from "./data/owned";
import { ZoomInfoProvider } from "./data/zoominfo";
import {
  LocalVerificationProvider,
  NeverBounceProvider,
  ZeroBounceProvider,
} from "./verification";
import type {
  DataProvider,
  DiscoveryResult,
  EmailVerificationProvider,
  EnrichmentRequest,
  EnrichmentResult,
  ProspectFilters,
  ProviderCompany,
  ProviderContact,
} from "./types";
import { companyNameKey, normaliseDomain, normaliseEmail } from "./normalise";

/** Describes a provider for the settings screen, without exposing credentials. */
export interface ProviderStatus {
  id: string;
  name: string;
  description: string;
  category: "data" | "verification";
  configured: boolean;
  requiredCredentials: string[];
  capabilities: Record<string, boolean>;
  supportedFilters: string[];
  usageRestrictions?: DataProvider["usageRestrictions"];
}

/**
 * The provider abstraction layer.
 *
 * Callers ask the registry for results, never a named vendor. That means a
 * customer can connect Apollo today and ZoomInfo tomorrow without a single
 * change above this file, and it means every record arrives carrying which
 * provider supplied it and under what terms.
 */
export class ProviderRegistry {
  private readonly dataProviders: DataProvider[];
  private readonly verificationProviders: EmailVerificationProvider[];

  constructor(private readonly organisationId: string) {
    // Order matters: owned records are consulted first so that a company the
    // organisation already holds is never paid for twice.
    this.dataProviders = [
      new OwnedRecordsProvider(organisationId),
      new ApolloProvider(config.providers.apollo),
      new ZoomInfoProvider(config.providers.zoominfoUsername, config.providers.zoominfoPassword),
      new LushaProvider(config.providers.lusha),
      new CrunchbaseProvider(config.providers.crunchbase),
      new ClayProvider(config.providers.clay, process.env.CLAY_WEBHOOK_URL),
    ];

    // Local syntax and policy checks run first and cost nothing; a paid
    // mailbox check only runs on addresses that survive them.
    this.verificationProviders = [
      new LocalVerificationProvider(),
      new ZeroBounceProvider(config.providers.zerobounce),
      new NeverBounceProvider(config.providers.neverbounce),
    ];
  }

  /** Every provider, configured or not, for the integrations screen. */
  listStatus(): ProviderStatus[] {
    return [
      ...this.dataProviders.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        category: "data" as const,
        configured: p.isConfigured(),
        requiredCredentials: p.requiredCredentials,
        capabilities: p.capabilities as unknown as Record<string, boolean>,
        supportedFilters: p.supportedFilters as string[],
        usageRestrictions: p.usageRestrictions,
      })),
      ...this.verificationProviders.map((p) => ({
        id: p.id,
        name: p.name,
        description: "Email verification.",
        category: "verification" as const,
        configured: p.isConfigured(),
        requiredCredentials: p.requiredCredentials,
        capabilities: { verify: true },
        supportedFilters: [],
      })),
    ];
  }

  /** Providers that can actually be called right now. */
  activeDataProviders(): DataProvider[] {
    return this.dataProviders.filter((p) => p.isConfigured());
  }

  /** The paid mailbox checker, if one is connected. */
  activeVerificationProvider(): EmailVerificationProvider | undefined {
    return this.verificationProviders.find((p) => p.id !== "local" && p.isConfigured());
  }

  localVerificationProvider(): EmailVerificationProvider {
    return this.verificationProviders[0];
  }

  /** Whether any provider beyond the organisation's own records is connected. */
  hasExternalDataProvider(): boolean {
    return this.activeDataProviders().some((p) => p.id !== "owned");
  }

  /**
   * Credit estimate for a discovery run, shown before anything is spent.
   * Owned records are free, so an estimate of zero is a true statement that
   * the search costs nothing rather than a missing figure.
   */
  estimateDiscovery(filters: ProspectFilters): {
    total: number;
    byProvider: { provider: string; name: string; credits: number }[];
  } {
    const byProvider = this.activeDataProviders()
      .filter((p) => p.capabilities.discoverCompanies || p.capabilities.discoverContacts)
      .map((p) => ({ provider: p.id, name: p.name, credits: p.estimateDiscovery(filters) }));
    return { total: byProvider.reduce((sum, p) => sum + p.credits, 0), byProvider };
  }

  estimateEnrichment(requests: EnrichmentRequest[]): {
    byOperation: Record<string, number>;
    byProvider: { provider: string; name: string; units: { operation: string; quantity: number }[] }[];
  } {
    const byOperation: Record<string, number> = {};
    const byProvider = this.activeDataProviders()
      .filter((p) => p.capabilities.enrichCompany || p.capabilities.enrichContact)
      .map((p) => {
        const units = p.estimateEnrichment(requests);
        return { provider: p.id, name: p.name, units };
      });

    // The waterfall stops at the first provider that answers, so the estimate
    // is the most expensive single path, not the sum of every provider.
    for (const provider of byProvider) {
      for (const unit of provider.units) {
        byOperation[unit.operation] = Math.max(byOperation[unit.operation] ?? 0, unit.quantity);
      }
    }
    return { byOperation, byProvider };
  }

  /**
   * Runs discovery across every connected provider and merges the results,
   * de-duplicating on domain and then on a normalised company name.
   *
   * A provider that fails does not fail the search: its error is reported
   * alongside the results so the user can see which source was unavailable.
   */
  async discover(filters: ProspectFilters): Promise<{
    companies: (ProviderCompany & { providers: string[] })[];
    contacts: (ProviderContact & { provider: string })[];
    totalAvailable: number;
    creditsUsed: number;
    unsupportedFilters: string[];
    providerResults: { provider: string; name: string; returned: number; error?: string }[];
  }> {
    const providers = this.activeDataProviders().filter(
      (p) => p.capabilities.discoverCompanies || p.capabilities.discoverContacts,
    );

    const settled = await Promise.allSettled(
      providers.map(async (p) => ({ provider: p, result: await p.discover(filters) })),
    );

    const byDomain = new Map<string, ProviderCompany & { providers: string[] }>();
    const byName = new Map<string, ProviderCompany & { providers: string[] }>();
    const contacts: (ProviderContact & { provider: string })[] = [];
    const seenContacts = new Set<string>();
    const providerResults: { provider: string; name: string; returned: number; error?: string }[] = [];
    const unsupported = new Set<string>();
    let totalAvailable = 0;
    let creditsUsed = 0;

    settled.forEach((outcome, index) => {
      const provider = providers[index];
      if (outcome.status === "rejected") {
        providerResults.push({
          provider: provider.id,
          name: provider.name,
          returned: 0,
          error:
            outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
        });
        return;
      }

      const { result } = outcome.value as { result: DiscoveryResult };
      providerResults.push({ provider: provider.id, name: provider.name, returned: result.companies.length });
      totalAvailable = Math.max(totalAvailable, result.totalAvailable);
      creditsUsed += result.creditsUsed;
      result.unsupportedFilters.forEach((f) => unsupported.add(f));

      for (const company of result.companies) {
        const domain = normaliseDomain(company.domain ?? company.website);
        const nameKey = companyNameKey(company.name);
        const existing = (domain && byDomain.get(domain)) || byName.get(nameKey);

        if (existing) {
          // Merge: keep the first non-empty value for each field, and record
          // that a second provider corroborated the company.
          if (!existing.providers.includes(result.provider)) existing.providers.push(result.provider);
          mergeInto(existing, company);
          continue;
        }

        const entry = { ...company, providers: [result.provider] };
        if (domain) byDomain.set(domain, entry);
        byName.set(nameKey, entry);
      }

      for (const contact of result.contacts) {
        // De-duplicate on email where present, otherwise on name plus employer.
        const key =
          normaliseEmail(contact.email) ??
          `${(contact.firstName ?? "").toLowerCase()}|${(contact.lastName ?? "").toLowerCase()}|${contact.companyDomain ?? contact.companyRecordId ?? ""}`;
        if (seenContacts.has(key)) continue;
        seenContacts.add(key);
        contacts.push({ ...contact, provider: result.provider });
      }
    });

    const companies = [...new Set([...byDomain.values(), ...byName.values()])];

    return {
      companies,
      contacts,
      totalAvailable: Math.max(totalAvailable, companies.length),
      creditsUsed,
      unsupportedFilters: [...unsupported],
      providerResults,
    };
  }

  /**
   * Enrichment waterfall: tries each provider in turn and stops as soon as
   * every requested field is filled. This is what keeps spend down — a field
   * already supplied is never bought again from the next provider.
   */
  async enrich(request: EnrichmentRequest): Promise<{
    results: EnrichmentResult[];
    merged: EnrichmentResult;
  }> {
    const providers = this.activeDataProviders().filter(
      (p) => p.capabilities.enrichCompany || p.capabilities.enrichContact,
    );

    const results: EnrichmentResult[] = [];
    const fields = new Map<string, EnrichmentResult["fields"][number]>();
    const billable: { operation: string; quantity: number }[] = [];
    let company: ProviderCompany | undefined;
    let contacts: ProviderContact[] | undefined;
    let outstanding = [...request.wanted];

    for (const provider of providers) {
      if (outstanding.length === 0) break;
      try {
        const result = await provider.enrich({ ...request, wanted: outstanding });
        results.push(result);

        for (const field of result.fields) {
          // Higher confidence wins; equal confidence keeps the earlier
          // provider, which is the cheaper one by registry ordering.
          const existing = fields.get(field.field);
          if (!existing || field.confidence > existing.confidence) fields.set(field.field, field);
        }
        if (result.company && !company) company = result.company;
        if (result.contacts?.length && !contacts) contacts = result.contacts;
        billable.push(...result.billableUnits);
        outstanding = outstanding.filter((w) => !fields.has(w));
      } catch (error) {
        results.push({
          provider: provider.id,
          matched: false,
          fields: [],
          missing: outstanding,
          billableUnits: [],
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      results,
      merged: {
        provider: "registry",
        matched: fields.size > 0 || Boolean(company),
        company,
        contacts,
        fields: [...fields.values()],
        missing: outstanding,
        billableUnits: billable,
      },
    };
  }

  /**
   * Verifies an address. Local checks run first; a paid provider is only
   * called for addresses they cannot settle, so an obviously malformed or
   * disposable address never costs anything.
   */
  async verifyEmail(email: string) {
    const local = await this.localVerificationProvider().verify(email);
    if (local.status === "invalid") return local;

    const paid = this.activeVerificationProvider();
    if (!paid) return local;

    try {
      return await paid.verify(email);
    } catch {
      // A verification outage must not be reported as a bad address.
      return { ...local, reason: "verification_provider_unavailable" };
    }
  }
}

/** True for a value that carries no information and may be overwritten. */
function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * Fills gaps in `target` from `source` without overwriting anything already
 * known. Used when two providers describe the same company: the record keeps
 * whichever provider answered first for each individual field.
 */
function mergeInto(target: ProviderCompany, source: ProviderCompany): void {
  const sourceRecord = source as unknown as Record<string, unknown>;
  const targetRecord = target as unknown as Record<string, unknown>;
  for (const key of Object.keys(sourceRecord)) {
    if (key === "providerRecordId") continue;
    if (isEmptyValue(targetRecord[key]) && !isEmptyValue(sourceRecord[key])) {
      targetRecord[key] = sourceRecord[key];
    }
  }
}

export function providersFor(organisationId: string): ProviderRegistry {
  return new ProviderRegistry(organisationId);
}
