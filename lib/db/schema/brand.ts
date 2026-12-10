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

/**
 * Brand Intelligence.
 *
 * This department decides what the rest of the platform is allowed to say.
 * Every AI feature — outreach, replies, scoring narratives, the sales agent —
 * is grounded in these records and may not exceed them.
 */

/* -------------------------------------------------------------------------- */
/*  Messaging                                                                 */
/* -------------------------------------------------------------------------- */

/** The few things the organisation always wants to land. */
export const brandPillars = pgTable("brand_pillars", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  /** How this pillar is phrased when it is the lead of a message. */
  leadLine: text("lead_line"),
  /** Which audience this pillar is aimed at, where it differs by segment. */
  audience: text("audience"),
  position: integer("position").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("brand_pillars_org_idx").on(t.organisationId, t.position)]);

/* -------------------------------------------------------------------------- */
/*  Claims                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * How a claim is backed up. A claim with no substantiation is not a claim the
 * platform will let an AI make — under the CAP Code an advertiser must hold
 * evidence for an objective claim before making it, and "the model wrote it"
 * is not evidence.
 */
export const SUBSTANTIATION_TYPES = [
  "case_study",
  "measurement",
  "certification",
  "customer_count",
  "third_party_review",
  "contract_or_warranty",
  "public_record",
  "none",
] as const;

export const CLAIM_STATUSES = [
  "draft",
  "substantiated",
  "unsubstantiated",
  "expired",
  "withdrawn",
] as const;

export const brandClaims = pgTable("brand_claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),

  /** The claim exactly as it would appear in copy. */
  claim: text("claim").notNull(),
  status: text("status", { enum: CLAIM_STATUSES }).notNull().default("draft"),

  substantiationType: text("substantiation_type", { enum: SUBSTANTIATION_TYPES })
    .notNull()
    .default("none"),
  /** What the evidence actually is, in enough detail to find it again. */
  evidence: text("evidence"),
  evidenceUrl: text("evidence_url"),

  verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, { onDelete: "set null" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  /**
   * Evidence goes stale. "We work with 40 local businesses" was true last
   * year; a review date forces someone to look again rather than letting a
   * claim quietly become false.
   */
  reviewBy: timestamp("review_by", { withTimezone: true }),

  /** Where this claim may be used. */
  allowedInOutreach: boolean("allowed_in_outreach").notNull().default(false),
  usageNotes: text("usage_notes"),

  pillarId: uuid("pillar_id").references(() => brandPillars.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("brand_claims_org_status_idx").on(t.organisationId, t.status)]);

/* -------------------------------------------------------------------------- */
/*  Voice                                                                     */
/* -------------------------------------------------------------------------- */

/** A piece of the organisation's own writing, used to derive its voice. */
export const brandWritingSamples = pgTable("brand_writing_samples", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  source: text("source", { enum: ["website", "email", "proposal", "social", "other"] })
    .notNull()
    .default("other"),
  body: text("body").notNull(),
  /** Marked by a human as a good example of how the business should sound. */
  isExemplar: boolean("is_exemplar").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("brand_samples_org_idx").on(t.organisationId)]);

/**
 * The derived voice profile.
 *
 * Each axis carries the evidence it was measured from, so a user can disagree
 * with it on the facts rather than on taste.
 */
export const brandVoiceProfiles = pgTable("brand_voice_profiles", {
  organisationId: uuid("organisation_id").primaryKey().references(() => organisations.id, { onDelete: "cascade" }),
  /** -1 to 1 on each axis, with what it was measured from. */
  axes: jsonb("axes").$type<
    {
      axis: string;
      /** The two ends, e.g. "formal" and "conversational". */
      low: string;
      high: string;
      value: number;
      evidence: string;
    }[]
  >().notNull().default([]),
  /** Measured, not stylistic: average sentence length, and so on. */
  measurements: jsonb("measurements").$type<{
    averageSentenceWords: number;
    longestSentenceWords: number;
    exclamationsPer1000Words: number;
    questionsPer1000Words: number;
    passiveHints: number;
    jargonTerms: string[];
    readingAgeApprox: number;
    sampleWords: number;
  }>(),
  summary: text("summary"),
  /** Words and phrases the organisation uses, and ones it avoids. */
  preferredTerms: jsonb("preferred_terms").$type<string[]>().notNull().default([]),
  avoidedTerms: jsonb("avoided_terms").$type<string[]>().notNull().default([]),
  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  derivedFromSamples: integer("derived_from_samples").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/*  Audit                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * An audit of the organisation's own public presence, compared against what
 * it has recorded here. The point is drift: a business says one thing on its
 * website and another in its brand profile, and the outreach writer is
 * working from the wrong one.
 */
export const brandAudits = pgTable("brand_audits", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  website: text("website"),
  status: text("status", { enum: ["queued", "running", "completed", "failed"] }).notNull().default("queued"),

  /** What the site says, in its own words. */
  observedPositioning: text("observed_positioning"),
  observedServices: jsonb("observed_services").$type<string[]>().notNull().default([]),
  /** Claim-shaped sentences found on the site, for review against the library. */
  observedClaims: jsonb("observed_claims").$type<{ text: string; source: string }[]>()
    .notNull()
    .default([]),
  sourcesInspected: jsonb("sources_inspected").$type<
    { url: string; status: number; fetchedAt: string; bytes?: number }[]
  >().notNull().default([]),

  /** Where the recorded brand and the live site disagree. */
  driftFindings: jsonb("drift_findings").$type<
    {
      kind: "missing_from_profile" | "missing_from_site" | "contradiction" | "unsubstantiated_on_site";
      severity: "info" | "warning" | "critical";
      title: string;
      detail: string;
      evidence?: string;
    }[]
  >().notNull().default([]),

  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  error: text("error"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("brand_audits_org_idx").on(t.organisationId, t.createdAt)]);

/* -------------------------------------------------------------------------- */
/*  Competitors                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Competitors, for positioning. Deliberately thin: this is the organisation's
 * own read of the market, recorded so messaging can be positioned against it.
 * Anything observed rather than asserted carries its source.
 */
export const competitors = pgTable("competitors", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  website: text("website"),
  domain: text("domain"),
  /** How they position themselves, in their words where we have fetched them. */
  positioning: text("positioning"),
  positioningSource: text("positioning_source", { enum: ["observed", "stated_by_us"] })
    .notNull()
    .default("stated_by_us"),
  /** Where we believe we are stronger, and where they are. Our own view. */
  weAreStrongerOn: jsonb("we_are_stronger_on").$type<string[]>().notNull().default([]),
  theyAreStrongerOn: jsonb("they_are_stronger_on").$type<string[]>().notNull().default([]),
  notes: text("notes"),
  technologies: jsonb("technologies").$type<string[]>().notNull().default([]),
  lastReviewedAt: timestamp("last_reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("competitors_org_name_idx").on(t.organisationId, t.name)]);

/* -------------------------------------------------------------------------- */
/*  Consistency review                                                        */
/* -------------------------------------------------------------------------- */

/** A piece of copy checked against the brand, kept so decisions are traceable. */
export const brandReviews = pgTable("brand_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  label: text("label"),
  content: text("content").notNull(),
  /** 0–100. How closely this reads like the organisation's own writing. */
  voiceScore: real("voice_score"),
  findings: jsonb("findings").$type<
    {
      kind: "unsubstantiated_claim" | "prohibited_term" | "voice" | "readability" | "structure" | "good";
      severity: "info" | "warning" | "critical";
      title: string;
      detail: string;
      excerpt?: string;
      suggestion?: string;
    }[]
  >().notNull().default([]),
  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("brand_reviews_org_idx").on(t.organisationId, t.createdAt)]);
