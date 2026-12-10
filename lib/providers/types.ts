/**
 * The contract every B2B data source is adapted to. Nothing above this layer
 * knows which vendor supplied a record, which is what makes a provider
 * swappable and what lets provenance be recorded uniformly.
 *
 * Adapters call their vendor's authorised API. None of them scrape, and none
 * of them attempt to mirror a vendor's database locally — results are fetched
 * per request and stored only as the customer's own working copy, under the
 * usage restrictions the vendor attaches.
 */

import type { DEPARTMENTS, SENIORITIES } from "@/lib/db/schema/leads";

export type Seniority = (typeof SENIORITIES)[number];
export type Department = (typeof DEPARTMENTS)[number];

/** The complete filter set from section 1 of the specification. */
export interface ProspectFilters {
  /** Free-text keywords applied to name and description. */
  keywords?: string[];
  industries?: string[];
  subIndustries?: string[];
  countries?: string[];
  regions?: string[];
  cities?: string[];
  /** Postcode prefixes, e.g. ["B", "WV"] for Birmingham and Wolverhampton. */
  postcodePrefixes?: string[];
  employeeMin?: number;
  employeeMax?: number;
  revenueMin?: number;
  revenueMax?: number;
  revenueCurrency?: string;
  businessModels?: string[];
  /** Technologies the company must use. */
  technologies?: string[];
  /** Technologies that disqualify a company. */
  excludeTechnologies?: string[];
  hasWebsite?: boolean;
  /** Growth signal types the company must show, e.g. ["hiring"]. */
  growthSignals?: string[];

  /* Decision-maker criteria */
  jobTitles?: string[];
  seniorities?: Seniority[];
  departments?: Department[];
  /**
   * How to combine the decision-maker criteria above.
   *
   * "any" (the default for a natural-language request): a contact matches if
   * their title OR their seniority OR their department matches. Someone asking
   * for "the managing directors" wants whoever runs the business, so a
   * Managing Partner or an Owner should come back rather than nothing at all.
   *
   * "all": every criterion must match. This is what the filter panel uses,
   * because there a filter is expected to narrow.
   */
  contactMatchMode?: "any" | "all";
  /** Only return companies where at least one contact has a usable email. */
  requireVerifiedEmail?: boolean;

  /* Housekeeping */
  excludeDomains?: string[];
  excludeCustomers?: boolean;
  limit?: number;
  offset?: number;
}

/** A company as a provider returns it, before it becomes an owned record. */
export interface ProviderCompany {
  providerRecordId: string;
  name: string;
  website?: string;
  domain?: string;
  industry?: string;
  subIndustry?: string;
  addressLine1?: string;
  city?: string;
  region?: string;
  postcode?: string;
  country?: string;
  employeeCount?: number;
  employeeRange?: string;
  revenueMin?: number;
  revenueMax?: number;
  revenueCurrency?: string;
  description?: string;
  linkedinUrl?: string;
  technologies?: string[];
  businessModel?: string;
  growthSignals?: { type: string; detail: string; observedAt: string; source: string }[];
}

export interface ProviderContact {
  providerRecordId: string;
  /** Which adapter supplied this contact. Set by the registry when merging. */
  provider?: string;
  /** Provider's identifier for the employer, used to attach to a company. */
  companyRecordId?: string;
  companyDomain?: string;
  firstName?: string;
  lastName?: string;
  jobTitle?: string;
  department?: Department;
  seniority?: Seniority;
  email?: string;
  /** What the provider itself claims about the address, before verification. */
  emailStatus?: "valid" | "risky" | "catch_all" | "invalid" | "unknown";
  phone?: string;
  linkedinUrl?: string;
  city?: string;
  country?: string;
}

/** Licence terms a provider attaches to the data it returns. */
export interface UsageRestrictions {
  exportable: boolean;
  allowedForOutreach: boolean;
  refreshAfterDays?: number;
  licence?: string;
  notes?: string;
}

/** A single field, with everything needed to justify holding it. */
export interface ProvenancedField {
  field: string;
  value: string | null;
  provider: string;
  sourceUrl?: string;
  confidence: number;
  usageRestrictions: UsageRestrictions;
  wasBillable: boolean;
}

export interface DiscoveryResult {
  companies: ProviderCompany[];
  contacts: ProviderContact[];
  /** Total the provider says match, which may exceed what was returned. */
  totalAvailable: number;
  /** Fields in the request this provider could not filter on. */
  unsupportedFilters: string[];
  /** Credits this call consumed. */
  creditsUsed: number;
  provider: string;
}

export interface EnrichmentRequest {
  companyName?: string;
  domain?: string;
  website?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  linkedinUrl?: string;
  /** Which fields the caller wants. Providers fill what they can. */
  wanted: string[];
}

export interface EnrichmentResult {
  provider: string;
  matched: boolean;
  company?: ProviderCompany;
  contacts?: ProviderContact[];
  /** Per-field provenance for everything returned. */
  fields: ProvenancedField[];
  /** Fields asked for that this provider could not supply. */
  missing: string[];
  /** Billable units actually delivered — the only thing the ledger charges. */
  billableUnits: { operation: string; quantity: number }[];
  message?: string;
}

/** What one data provider can do. */
export interface DataProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Which capabilities this adapter implements. */
  readonly capabilities: {
    discoverCompanies: boolean;
    discoverContacts: boolean;
    enrichCompany: boolean;
    enrichContact: boolean;
    findEmail: boolean;
    findPhone: boolean;
    technologies: boolean;
    growthSignals: boolean;
  };
  /** Licence terms applied to every field this provider returns. */
  readonly usageRestrictions: UsageRestrictions;
  /** Filters the adapter can push down to the vendor's API. */
  readonly supportedFilters: (keyof ProspectFilters)[];
  /** Documentation for the credentials this adapter needs. */
  readonly requiredCredentials: string[];

  /** False when credentials are absent. Such providers are skipped, not failed. */
  isConfigured(): boolean;
  /** Estimated credits for a discovery call, before it is made. */
  estimateDiscovery(filters: ProspectFilters): number;
  estimateEnrichment(requests: EnrichmentRequest[]): { operation: string; quantity: number }[];

  discover(filters: ProspectFilters): Promise<DiscoveryResult>;
  enrich(request: EnrichmentRequest): Promise<EnrichmentResult>;
}

/* -------------------------------------------------------------------------- */
/*  Email verification                                                        */
/* -------------------------------------------------------------------------- */

export type VerificationStatus = "valid" | "risky" | "catch_all" | "invalid" | "unknown";

export interface VerificationResult {
  email: string;
  status: VerificationStatus;
  provider: string;
  /** Sub-reason, e.g. "mailbox_not_found", "role_address", "disposable". */
  reason?: string;
  confidence: number;
  /** Whether this check consumed a credit. Syntax failures never do. */
  wasBillable: boolean;
  checkedAt: Date;
}

export interface EmailVerificationProvider {
  readonly id: string;
  readonly name: string;
  readonly requiredCredentials: string[];
  isConfigured(): boolean;
  verify(email: string): Promise<VerificationResult>;
  verifyBatch(emails: string[]): Promise<VerificationResult[]>;
}

/* -------------------------------------------------------------------------- */
/*  Sending                                                                   */
/* -------------------------------------------------------------------------- */

export interface OutboundEmail {
  from: string;
  fromName: string;
  to: string;
  replyTo?: string;
  subject: string;
  /** Plain text. The engine sends text-first mail by default. */
  text: string;
  html?: string;
  headers?: Record<string, string>;
  /** RFC 8058 one-click unsubscribe target. */
  listUnsubscribeUrl?: string;
}

export interface SendResult {
  accepted: boolean;
  providerMessageId?: string;
  /** Set when the provider rejected the message outright. */
  error?: string;
  /** True when the engine was in rehearsal mode and nothing was transmitted. */
  rehearsal?: boolean;
}

export interface SendingProvider {
  readonly id: string;
  readonly name: string;
  readonly requiredCredentials: string[];
  /** Provider-imposed ceiling per mailbox per day, where published. */
  readonly providerDailyLimit?: number;
  isConfigured(): boolean;
  send(email: OutboundEmail, credentialRef?: string): Promise<SendResult>;
  /** Pull new replies for a mailbox, for the Master Inbox. */
  fetchReplies?(credentialRef: string, since: Date): Promise<InboundEmail[]>;
}

export interface InboundEmail {
  providerMessageId: string;
  from: string;
  to: string;
  subject?: string;
  text: string;
  receivedAt: Date;
  inReplyTo?: string;
  /** Set when the provider identified this as a bounce notification. */
  bounce?: { type: "hard" | "soft" | "block"; detail?: string };
}

/* -------------------------------------------------------------------------- */
/*  Calendar                                                                  */
/* -------------------------------------------------------------------------- */

export interface BusyPeriod {
  start: Date;
  end: Date;
}

export interface CalendarProvider {
  readonly id: string;
  readonly name: string;
  readonly requiredCredentials: string[];
  isConfigured(): boolean;
  /** Read-only. Requires the connection's `canReadBusy` grant. */
  getBusy(credentialRef: string, from: Date, to: Date): Promise<BusyPeriod[]>;
  /** Write. Requires the connection's `canCreateEvents` grant. */
  createEvent(
    credentialRef: string,
    event: {
      title: string;
      start: Date;
      end: Date;
      attendees: string[];
      description?: string;
      location?: string;
    },
  ): Promise<{ eventId: string }>;
}
