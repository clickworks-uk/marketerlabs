import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organisations, users } from "./core";
import { contacts } from "./leads";
import { campaigns } from "./outbound";

/* -------------------------------------------------------------------------- */
/*  Credits                                                                   */
/* -------------------------------------------------------------------------- */

/** The billable operations. Anything not listed here is free. */
export const BILLABLE_OPERATIONS = [
  "contact_enrichment",
  "verified_email_retrieval",
  "phone_number_retrieval",
  "company_enrichment",
  "ai_research",
  "ai_personalisation",
  "ai_content_generation",
  "email_verification",
] as const;

export const creditBalances = pgTable("credit_balances", {
  organisationId: uuid("organisation_id").primaryKey().references(() => organisations.id, { onDelete: "cascade" }),
  /** Credits available now. */
  balance: integer("balance").notNull().default(0),
  /** Reserved against jobs in flight, so two jobs can't spend the same credit. */
  reserved: integer("reserved").notNull().default(0),
  monthlyAllowance: integer("monthly_allowance").notNull().default(0),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Price list, per organisation so plans can differ. `costPerUnit` is in
 * credits. A row with `chargeOnFailure` false — which is the default and the
 * only value the engine writes — means a failed retrieval is never charged.
 */
export const creditPrices = pgTable("credit_prices", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  operation: text("operation", { enum: BILLABLE_OPERATIONS }).notNull(),
  costPerUnit: integer("cost_per_unit").notNull(),
  unitLabel: text("unit_label").notNull().default("record"),
  chargeOnFailure: boolean("charge_on_failure").notNull().default(false),
  /** Set where a provider's commercial terms require payment regardless. */
  chargeOnFailureJustification: text("charge_on_failure_justification"),
}, (t) => [uniqueIndex("credit_prices_org_op_idx").on(t.organisationId, t.operation)]);

/** Append-only ledger. The balance is derived from and reconciled against it. */
export const creditTransactions = pgTable("credit_transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["debit", "credit", "reservation", "reservation_release", "refund"] }).notNull(),
  operation: text("operation"),
  quantity: integer("quantity").notNull().default(1),
  amount: integer("amount").notNull(),
  balanceAfter: integer("balance_after").notNull(),
  description: text("description").notNull(),
  provider: text("provider"),
  /** What the spend was for, so a line on the bill can always be traced. */
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  jobId: uuid("job_id"),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("credit_tx_org_time_idx").on(t.organisationId, t.createdAt),
  index("credit_tx_job_idx").on(t.jobId),
]);

/* -------------------------------------------------------------------------- */
/*  Compliance and privacy                                                    */
/* -------------------------------------------------------------------------- */

export const complianceSettings = pgTable("compliance_settings", {
  organisationId: uuid("organisation_id").primaryKey().references(() => organisations.id, { onDelete: "cascade" }),
  /** Delete prospect data not engaged with after this many days. */
  prospectRetentionDays: integer("prospect_retention_days").notNull().default(365),
  /** Keep suppression entries beyond retention — required to honour opt-outs. */
  suppressionRetentionDays: integer("suppression_retention_days").notNull().default(3650),
  /** Where the privacy notice shown to prospects lives. */
  privacyNoticeUrl: text("privacy_notice_url"),
  privacyNoticeSummary: text("privacy_notice_summary"),
  /** The identifiable sender address required in marketing mail. */
  organisationPostalAddress: text("organisation_postal_address"),
  dataProtectionContact: text("data_protection_contact"),
  icoRegistrationNumber: text("ico_registration_number"),

  /**
   * Country rules. The platform does not assume B2B cold email is lawful
   * anywhere: each country is configured, defaulting to "requires review".
   */
  countryRules: jsonb("country_rules").$type<
    {
      country: string;
      /** Whether unsolicited B2B email may be sent at all. */
      coldEmailPosture: "permitted_with_conditions" | "consent_required" | "prohibited" | "requires_review";
      /** Whether sole traders / partnerships must be excluded (PECR). */
      excludeSoleTradersAndPartnerships: boolean;
      notes?: string;
    }[]
  >().notNull().default([]),

  /** Block campaign launch while any blocker-level flag is unresolved. */
  blockLaunchOnComplianceFlags: boolean("block_launch_on_compliance_flags").notNull().default(true),
  /** Require a named person to sign off each campaign before it runs. */
  requireHumanCampaignApproval: boolean("require_human_campaign_approval").notNull().default(true),
  /** Require human approval before any AI-drafted reply leaves the building. */
  requireHumanReplyApproval: boolean("require_human_reply_approval").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Where consent is the basis relied on, this is the evidence of it. */
export const consentRecords = pgTable("consent_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  basis: text("basis", { enum: ["consent", "soft_opt_in", "legitimate_interests"] }).notNull(),
  /** How consent was obtained — form, call, event, import. */
  mechanism: text("mechanism").notNull(),
  evidenceUrl: text("evidence_url"),
  evidenceNote: text("evidence_note"),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("consent_records_email_idx").on(t.organisationId, t.email)]);

/** Data subject access / erasure / rectification requests. */
export const dsarRequests = pgTable("dsar_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  subjectEmail: text("subject_email").notNull(),
  type: text("type", { enum: ["access", "erasure", "rectification", "objection", "restriction"] }).notNull(),
  status: text("status", { enum: ["received", "in_progress", "completed", "refused"] })
    .notNull()
    .default("received"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  /** Statutory deadline — one month from receipt under UK GDPR. */
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  handledByUserId: uuid("handled_by_user_id").references(() => users.id, { onDelete: "set null" }),
  /** What was found and what was done, for the accountability record. */
  outcome: jsonb("outcome").$type<{
    recordsFound: number;
    recordsErased: number;
    suppressionAdded: boolean;
    exportProvided: boolean;
    notes?: string;
  }>(),
  refusalReason: text("refusal_reason"),
}, (t) => [index("dsar_org_status_idx").on(t.organisationId, t.status)]);

/** Points where a human lawyer should look before the organisation proceeds. */
export const legalReviewFlags = pgTable("legal_review_flags", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  severity: text("severity", { enum: ["info", "warning", "blocker"] }).notNull().default("warning"),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["open", "under_review", "cleared", "accepted_risk"] })
    .notNull()
    .default("open"),
  clearedByUserId: uuid("cleared_by_user_id").references(() => users.id, { onDelete: "set null" }),
  clearedAt: timestamp("cleared_at", { withTimezone: true }),
  clearanceNote: text("clearance_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("legal_flags_org_status_idx").on(t.organisationId, t.status)]);

/* -------------------------------------------------------------------------- */
/*  Integrations and automation                                               */
/* -------------------------------------------------------------------------- */

/** Which third-party providers an organisation has connected, and their state. */
export const providerConnections = pgTable("provider_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  category: text("category", {
    enum: ["data", "verification", "sending", "calendar", "crm", "enrichment", "seo"],
  }).notNull(),
  provider: text("provider").notNull(),
  status: text("status", { enum: ["not_configured", "connected", "error", "disabled"] })
    .notNull()
    .default("not_configured"),
  /** Licence terms the customer has accepted for this provider's data. */
  licenceAcceptedAt: timestamp("licence_accepted_at", { withTimezone: true }),
  credentialRef: text("credential_ref"),
  settings: jsonb("settings").$type<Record<string, unknown>>(),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Unique per category as well as per provider: one vendor can legitimately
  // serve two roles (Google is both a sending provider and a calendar
  // provider), and those are separate connections with separate grants.
  uniqueIndex("provider_connections_org_category_provider_idx").on(t.organisationId, t.category, t.provider),
]);

/**
 * Automation Centre hooks. Events raised by this module that other Marketer
 * Labs departments (or an external webhook) can subscribe to.
 */
export const AUTOMATION_EVENTS = [
  "prospect.discovered",
  "prospect.enriched",
  "prospect.scored",
  "prospect.research_completed",
  "campaign.launched",
  "campaign.paused",
  "campaign.completed",
  "email.sent",
  "email.bounced",
  "reply.received",
  "reply.classified_interested",
  "meeting.booked",
  "deal.created",
  "deal.stage_changed",
  "deal.won",
  "deal.lost",
  "unsubscribe.received",
  "compliance.flag_raised",
  "credits.low",
] as const;

export const automationSubscriptions = pgTable("automation_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  event: text("event", { enum: AUTOMATION_EVENTS }).notNull(),
  /** Internal department to notify, or an external webhook. */
  target: text("target", {
    enum: ["marketing_director", "revenue_intelligence", "agency_command_centre", "webhook"],
  }).notNull(),
  webhookUrl: text("webhook_url"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("automation_subs_org_event_idx").on(t.organisationId, t.event)]);

/** Outbox of raised events, so delivery is observable and replayable. */
export const automationEvents = pgTable("automation_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  event: text("event", { enum: AUTOMATION_EVENTS }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  deliveredCount: integer("delivered_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("automation_events_org_idx").on(t.organisationId, t.createdAt)]);
