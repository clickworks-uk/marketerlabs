import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organisations, users } from "./core";

/** Statuses a prospect record moves through as data is retrieved. */
export const ENRICHMENT_STATUSES = [
  "pending",
  "processing",
  "enriched",
  "partially_enriched",
  "not_found",
  "failed",
] as const;

export const SENIORITIES = [
  "owner",
  "c_level",
  "founder",
  "partner",
  "vp",
  "director",
  "head",
  "manager",
  "senior",
  "entry",
  "unknown",
] as const;

export const DEPARTMENTS = [
  "executive",
  "marketing",
  "sales",
  "operations",
  "finance",
  "it",
  "hr",
  "product",
  "engineering",
  "legal",
  "other",
] as const;

export const EMAIL_VERIFICATION_STATUSES = [
  "unverified",
  "valid",
  "risky",
  "catch_all",
  "invalid",
  "unknown",
] as const;

/**
 * Companies. Records are organisation-scoped: the same underlying business
 * imported by two customers produces two rows, so that one customer's
 * suppression, notes and deletion requests never touch another's data.
 */
export const companies = pgTable("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),

  name: text("name").notNull(),
  website: text("website"),
  /** Normalised registrable domain — the de-duplication key. */
  domain: text("domain"),
  industry: text("industry"),
  subIndustry: text("sub_industry"),

  addressLine1: text("address_line1"),
  city: text("city"),
  region: text("region"),
  postcode: text("postcode"),
  country: text("country"),

  employeeCount: integer("employee_count"),
  employeeRange: text("employee_range"),
  revenueMin: integer("revenue_min"),
  revenueMax: integer("revenue_max"),
  revenueCurrency: text("revenue_currency").default("GBP"),

  description: text("description"),
  linkedinUrl: text("linkedin_url"),
  /** Detected/declared stack, e.g. ["WordPress", "Google Analytics"]. */
  technologies: jsonb("technologies").$type<string[]>().notNull().default([]),
  businessModel: text("business_model", {
    enum: ["b2b", "b2c", "b2b2c", "marketplace", "nonprofit", "public_sector", "unknown"],
  }).notNull().default("unknown"),

  /** Growth signals, each with its own evidence. Never inferred silently. */
  growthSignals: jsonb("growth_signals").$type<
    { type: string; detail: string; observedAt: string; source: string }[]
  >().notNull().default([]),

  enrichmentStatus: text("enrichment_status", { enum: ENRICHMENT_STATUSES })
    .notNull()
    .default("pending"),
  /** Provider that first supplied this record. */
  sourceProvider: text("source_provider"),
  sourceRecordId: text("source_record_id"),
  firstRetrievedAt: timestamp("first_retrieved_at", { withTimezone: true }),
  lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),

  isCustomer: boolean("is_customer").notNull().default(false),
  isExcluded: boolean("is_excluded").notNull().default(false),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("companies_org_idx").on(t.organisationId),
  uniqueIndex("companies_org_domain_idx").on(t.organisationId, t.domain),
  index("companies_industry_idx").on(t.organisationId, t.industry),
  index("companies_city_idx").on(t.organisationId, t.city),
  index("companies_employees_idx").on(t.organisationId, t.employeeCount),
]);

/**
 * Contacts. Business contact details only — this table is designed on the
 * assumption that everything in it is personal data under UK GDPR.
 */
export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),

  firstName: text("first_name"),
  lastName: text("last_name"),
  jobTitle: text("job_title"),
  department: text("department", { enum: DEPARTMENTS }).notNull().default("other"),
  seniority: text("seniority", { enum: SENIORITIES }).notNull().default("unknown"),

  email: text("email"),
  emailVerificationStatus: text("email_verification_status", { enum: EMAIL_VERIFICATION_STATUSES })
    .notNull()
    .default("unverified"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  emailVerificationProvider: text("email_verification_provider"),

  phone: text("phone"),
  linkedinUrl: text("linkedin_url"),
  city: text("city"),
  country: text("country"),

  enrichmentStatus: text("enrichment_status", { enum: ENRICHMENT_STATUSES })
    .notNull()
    .default("pending"),
  sourceProvider: text("source_provider"),
  sourceRecordId: text("source_record_id"),
  firstRetrievedAt: timestamp("first_retrieved_at", { withTimezone: true }),
  lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),

  /** Set when this contact is on a suppression list — blocks all sending. */
  isSuppressed: boolean("is_suppressed").notNull().default(false),
  suppressionReason: text("suppression_reason"),
  /** Hard delete request honoured: record retained as a tombstone only. */
  isErased: boolean("is_erased").notNull().default(false),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("contacts_org_idx").on(t.organisationId),
  uniqueIndex("contacts_org_email_idx").on(t.organisationId, t.email),
  index("contacts_company_idx").on(t.companyId),
  index("contacts_seniority_idx").on(t.organisationId, t.seniority),
]);

/**
 * Per-field provenance. Section 2 of the specification requires the source,
 * retrieval date, confidence and usage restrictions of *each data point*, so
 * this is modelled as its own table rather than columns on the parent record.
 */
export const dataPoints = pgTable("data_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  entityType: text("entity_type", { enum: ["company", "contact"] }).notNull(),
  entityId: uuid("entity_id").notNull(),
  /** Column name on the parent record, e.g. "email" or "employeeCount". */
  field: text("field").notNull(),
  value: text("value"),

  provider: text("provider").notNull(),
  sourceUrl: text("source_url"),
  retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
  /** 0–1. Reported by the provider where available, otherwise provider default. */
  confidence: real("confidence").notNull().default(0.5),
  /** Licence terms attached to this data point by its provider. */
  usageRestrictions: jsonb("usage_restrictions").$type<{
    /** May this value be shown in an export the customer downloads? */
    exportable: boolean;
    /** May it be used to send email? */
    allowedForOutreach: boolean;
    /** Must it be re-verified after N days? */
    refreshAfterDays?: number;
    licence?: string;
    notes?: string;
  }>().notNull(),
  /** Whether retrieving this point consumed credits. */
  wasBillable: boolean("was_billable").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("data_points_entity_idx").on(t.entityType, t.entityId),
  index("data_points_org_idx").on(t.organisationId),
  uniqueIndex("data_points_entity_field_provider_idx").on(t.entityType, t.entityId, t.field, t.provider),
]);

/** A saved Lead Finder search: the prompt, the filters it compiled to, and why. */
export const savedSearches = pgTable("saved_searches", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  /** The natural-language request exactly as the user typed it. */
  prompt: text("prompt"),
  /** Compiled structured filters. */
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull(),
  /** How the filters were produced, so the user can see the AI's reading. */
  interpretation: jsonb("interpretation").$type<{
    summary: string;
    icp: string;
    assumptions: string[];
    unmapped: string[];
    engine: "ai" | "deterministic";
  }>(),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastResultCount: integer("last_result_count"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("saved_searches_org_idx").on(t.organisationId)]);

/** A prospect list — the unit that campaigns are pointed at. */
export const prospectLists = pgTable("prospect_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  sourceSavedSearchId: uuid("source_saved_search_id").references(() => savedSearches.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("prospect_lists_org_idx").on(t.organisationId)]);

export const prospectListMembers = pgTable("prospect_list_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  listId: uuid("list_id").notNull().references(() => prospectLists.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("plm_list_idx").on(t.listId),
  uniqueIndex("plm_list_contact_idx").on(t.listId, t.contactId),
]);

/**
 * Exclusion lists. Used to keep existing customers, current prospects of a
 * colleague, or named organisations out of search results and campaigns.
 */
export const exclusionLists = pgTable("exclusion_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["customers", "competitors", "do_not_contact", "custom"] })
    .notNull()
    .default("custom"),
  /** Applied to every new search and campaign unless explicitly turned off. */
  appliedByDefault: boolean("applied_by_default").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("exclusion_lists_org_idx").on(t.organisationId)]);

export const exclusionEntries = pgTable("exclusion_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  listId: uuid("list_id").notNull().references(() => exclusionLists.id, { onDelete: "cascade" }),
  matchType: text("match_type", { enum: ["domain", "email", "company_name"] }).notNull(),
  value: text("value").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("exclusion_entries_list_idx").on(t.listId),
  index("exclusion_entries_value_idx").on(t.matchType, t.value),
]);
