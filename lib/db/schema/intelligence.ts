import {
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organisations, services, users } from "./core";
import { companies, contacts, ENRICHMENT_STATUSES, prospectLists } from "./leads";

/* -------------------------------------------------------------------------- */
/*  Enrichment                                                                */
/* -------------------------------------------------------------------------- */

export const enrichmentJobs = pgTable("enrichment_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  source: text("source", { enum: ["csv_upload", "crm_import", "list", "search", "manual"] }).notNull(),
  /** Which operations this job was asked to perform. */
  operations: jsonb("operations").$type<string[]>().notNull().default([]),
  status: text("status", { enum: ["queued", "running", "completed", "completed_with_errors", "failed", "cancelled"] })
    .notNull()
    .default("queued"),

  totalRecords: integer("total_records").notNull().default(0),
  processedRecords: integer("processed_records").notNull().default(0),
  enrichedRecords: integer("enriched_records").notNull().default(0),
  partialRecords: integer("partial_records").notNull().default(0),
  notFoundRecords: integer("not_found_records").notNull().default(0),
  failedRecords: integer("failed_records").notNull().default(0),

  /** Estimate shown to the user before they confirmed the job. */
  estimatedCredits: integer("estimated_credits").notNull().default(0),
  /** Credits actually consumed — only ever for successful billable retrievals. */
  actualCredits: integer("actual_credits").notNull().default(0),

  targetListId: uuid("target_list_id").references(() => prospectLists.id, { onDelete: "set null" }),
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("enrichment_jobs_org_idx").on(t.organisationId, t.createdAt)]);

export const enrichmentRecords = pgTable("enrichment_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: uuid("job_id").notNull().references(() => enrichmentJobs.id, { onDelete: "cascade" }),
  /** Row as supplied by the customer, kept for audit and re-runs. */
  input: jsonb("input").$type<Record<string, string>>().notNull(),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  status: text("status", { enum: ENRICHMENT_STATUSES }).notNull().default("pending"),
  /** Which requested fields were filled, and which were not. */
  fieldsFilled: jsonb("fields_filled").$type<string[]>().notNull().default([]),
  fieldsMissing: jsonb("fields_missing").$type<string[]>().notNull().default([]),
  providersUsed: jsonb("providers_used").$type<string[]>().notNull().default([]),
  creditsCharged: integer("credits_charged").notNull().default(0),
  /** Set when this input row matched a record already held. */
  duplicateOfId: uuid("duplicate_of_id"),
  message: text("message"),
  processedAt: timestamp("processed_at", { withTimezone: true }),
}, (t) => [
  index("enrichment_records_job_idx").on(t.jobId),
  index("enrichment_records_status_idx").on(t.jobId, t.status),
]);

/* -------------------------------------------------------------------------- */
/*  Lead scoring                                                              */
/* -------------------------------------------------------------------------- */

export const LEAD_QUALIFICATIONS = [
  "ideal_fit",
  "strong_fit",
  "possible_fit",
  "weak_fit",
  "not_a_fit",
  "insufficient_data",
] as const;

export const leadScores = pgTable("lead_scores", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),

  score: integer("score").notNull(),
  qualification: text("qualification", { enum: LEAD_QUALIFICATIONS }).notNull(),
  /** 0–1. Low where the underlying record is sparse. */
  confidence: real("confidence").notNull().default(0.5),

  /** Per-dimension breakdown so a score is never a bare number. */
  components: jsonb("components").$type<
    {
      dimension: string;
      weight: number;
      /** 0–100 for this dimension. */
      value: number;
      reason: string;
      /** Null where the data needed was not held — never guessed. */
      evidence: string | null;
    }[]
  >().notNull().default([]),

  summary: text("summary").notNull(),
  /** Facts the score was computed from, each traceable to a data point. */
  evidence: jsonb("evidence").$type<{ claim: string; source: string; field?: string }[]>().notNull().default([]),
  /** Statements the model proposed but could not evidence. Labelled as such. */
  hypotheses: jsonb("hypotheses").$type<string[]>().notNull().default([]),

  recommendedServiceId: uuid("recommended_service_id").references(() => services.id, { onDelete: "set null" }),
  recommendedOffer: text("recommended_offer"),
  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  scoredAt: timestamp("scored_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lead_scores_org_idx").on(t.organisationId),
  index("lead_scores_company_idx").on(t.companyId),
  index("lead_scores_score_idx").on(t.organisationId, t.score),
]);

/* -------------------------------------------------------------------------- */
/*  AI sales research                                                         */
/* -------------------------------------------------------------------------- */

export const researchProfiles = pgTable("research_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["queued", "running", "completed", "failed"] }).notNull().default("queued"),

  /** What the business appears to do, in the words of its own website. */
  businessSummary: text("business_summary"),
  productsAndServices: jsonb("products_and_services").$type<string[]>().notNull().default([]),
  marketPositioning: text("market_positioning"),
  existingMarketing: text("existing_marketing"),
  socialPresence: jsonb("social_presence").$type<{ network: string; url: string; note?: string }[]>()
    .notNull()
    .default([]),
  /** Pages actually fetched, with status codes — the audit trail for findings. */
  sourcesInspected: jsonb("sources_inspected").$type<
    { url: string; status: number; fetchedAt: string; bytes?: number }[]
  >().notNull().default([]),
  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  error: text("error"),
  researchedAt: timestamp("researched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("research_profiles_org_idx").on(t.organisationId),
  index("research_profiles_company_idx").on(t.companyId),
]);

/**
 * Individual findings. `kind` is the central honesty control: an observation
 * must carry evidence, a hypothesis is presented to the user as unverified.
 */
export const researchFindings = pgTable("research_findings", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => researchProfiles.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["observation", "hypothesis"] }).notNull(),
  category: text("category", {
    enum: ["website", "seo", "performance", "accessibility", "content", "social", "positioning", "technology", "opportunity", "other"],
  }).notNull().default("other"),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  /** Required for observations. Must be null for hypotheses. */
  evidence: jsonb("evidence").$type<{ source: string; excerpt?: string; measurement?: string }[]>(),
  /** Which of the organisation's services this points to, if any. */
  suggestedServiceId: uuid("suggested_service_id").references(() => services.id, { onDelete: "set null" }),
  severity: text("severity", { enum: ["info", "low", "medium", "high"] }).notNull().default("info"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("research_findings_profile_idx").on(t.profileId)]);
