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
import { companies, contacts, prospectLists } from "./leads";

/* -------------------------------------------------------------------------- */
/*  Sending infrastructure                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A domain used for outbound. `isPrimaryBusinessDomain` is the guard rail that
 * stops a customer burning the domain their invoices and client mail depend on:
 * campaigns on such a domain require an explicit, recorded acknowledgement.
 */
export const sendingDomains = pgTable("sending_domains", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  purpose: text("purpose", { enum: ["dedicated_outbound", "primary_business", "unknown"] })
    .notNull()
    .default("unknown"),
  isPrimaryBusinessDomain: boolean("is_primary_business_domain").notNull().default(false),
  /** Recorded only when a human accepts the risk of sending cold mail from it. */
  primaryDomainRiskAcceptedAt: timestamp("primary_domain_risk_accepted_at", { withTimezone: true }),
  primaryDomainRiskAcceptedBy: uuid("primary_domain_risk_accepted_by").references(() => users.id, { onDelete: "set null" }),

  spfStatus: text("spf_status", { enum: ["pass", "fail", "missing", "multiple_records", "unchecked"] })
    .notNull()
    .default("unchecked"),
  spfRecord: text("spf_record"),
  dkimStatus: text("dkim_status", { enum: ["pass", "fail", "missing", "unchecked"] })
    .notNull()
    .default("unchecked"),
  dkimSelector: text("dkim_selector"),
  dmarcStatus: text("dmarc_status", { enum: ["pass", "fail", "missing", "unchecked"] })
    .notNull()
    .default("unchecked"),
  dmarcPolicy: text("dmarc_policy", { enum: ["none", "quarantine", "reject", "unknown"] })
    .notNull()
    .default("unknown"),
  dmarcRecord: text("dmarc_record"),
  /** Human-readable remediation steps produced by the DNS checker. */
  recommendations: jsonb("recommendations").$type<
    { check: string; severity: "info" | "warning" | "critical"; action: string; recordType?: string; host?: string; value?: string }[]
  >().notNull().default([]),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("sending_domains_org_domain_idx").on(t.organisationId, t.domain)]);

export const mailboxes = pgTable("mailboxes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  domainId: uuid("domain_id").references(() => sendingDomains.id, { onDelete: "set null" }),
  provider: text("provider", { enum: ["google", "microsoft", "smtp", "resend", "sendgrid"] }).notNull(),
  fromAddress: text("from_address").notNull(),
  fromName: text("from_name").notNull(),
  replyToAddress: text("reply_to_address"),
  status: text("status", { enum: ["connected", "needs_reauth", "disconnected", "paused", "error"] })
    .notNull()
    .default("disconnected"),
  /** Reference into the secret store. Never the credential itself. */
  credentialRef: text("credential_ref"),

  /** Hard ceiling per 24h, chosen by the customer within provider limits. */
  dailySendLimit: integer("daily_send_limit").notNull().default(40),
  /** Minimum gap between sends, to keep a mailbox's pattern human-scaled. */
  minSecondsBetweenSends: integer("min_seconds_between_sends").notNull().default(180),
  sentToday: integer("sent_today").notNull().default(0),
  sentTodayDate: text("sent_today_date"),

  /** Rolling health, recomputed from events — not a vanity score. */
  bounceRate: real("bounce_rate").notNull().default(0),
  complaintRate: real("complaint_rate").notNull().default(0),
  healthState: text("health_state", { enum: ["healthy", "watch", "at_risk", "halted"] })
    .notNull()
    .default("healthy"),
  healthNote: text("health_note"),
  lastSendAt: timestamp("last_send_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("mailboxes_org_idx").on(t.organisationId),
  uniqueIndex("mailboxes_org_address_idx").on(t.organisationId, t.fromAddress),
]);

/* -------------------------------------------------------------------------- */
/*  Campaigns and sequences                                                   */
/* -------------------------------------------------------------------------- */

export const LAWFUL_BASES = [
  "legitimate_interests",
  "consent",
  "contract",
  "not_assessed",
] as const;

export const campaigns = pgTable("campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  objective: text("objective", {
    enum: ["book_meeting", "start_conversation", "promote_service", "re_engage", "event_invite", "other"],
  }).notNull().default("book_meeting"),
  status: text("status", { enum: ["draft", "scheduled", "running", "paused", "stopped", "completed"] })
    .notNull()
    .default("draft"),

  listId: uuid("list_id").references(() => prospectLists.id, { onDelete: "set null" }),
  /** Mailboxes this campaign may send from, rotated in order. */
  mailboxIds: jsonb("mailbox_ids").$type<string[]>().notNull().default([]),

  /** Local sending window, so mail arrives during the prospect's working day. */
  sendWindowStartHour: integer("send_window_start_hour").notNull().default(9),
  sendWindowEndHour: integer("send_window_end_hour").notNull().default(17),
  sendDays: jsonb("send_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  timezone: text("timezone").notNull().default("Europe/London"),
  dailyProspectCap: integer("daily_prospect_cap").notNull().default(25),

  /* --- Compliance, recorded per campaign rather than assumed --- */
  lawfulBasis: text("lawful_basis", { enum: LAWFUL_BASES }).notNull().default("not_assessed"),
  /** The organisation's own record of why this basis applies. */
  lawfulBasisNote: text("lawful_basis_note"),
  /** Legitimate Interests Assessment, where that basis is relied on. */
  liaCompletedAt: timestamp("lia_completed_at", { withTimezone: true }),
  liaCompletedBy: uuid("lia_completed_by").references(() => users.id, { onDelete: "set null" }),
  /** Countries this campaign is permitted to reach. */
  permittedCountries: jsonb("permitted_countries").$type<string[]>().notNull().default([]),
  /** Raised by the compliance checker; blocks launch until cleared. */
  complianceFlags: jsonb("compliance_flags").$type<
    { code: string; severity: "info" | "warning" | "blocker"; message: string; requiresLegalReview: boolean }[]
  >().notNull().default([]),
  complianceClearedAt: timestamp("compliance_cleared_at", { withTimezone: true }),
  complianceClearedBy: uuid("compliance_cleared_by").references(() => users.id, { onDelete: "set null" }),

  /** Unsubscribe wording appended to every message in this campaign. */
  unsubscribeFooter: text("unsubscribe_footer"),
  /** Postal address — required to identify the sender in marketing mail. */
  senderPostalAddress: text("sender_postal_address"),

  startsAt: timestamp("starts_at", { withTimezone: true }),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  stopReason: text("stop_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("campaigns_org_idx").on(t.organisationId, t.status)]);

export const campaignSteps = pgTable("campaign_steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  stepNumber: integer("step_number").notNull(),
  kind: text("kind", { enum: ["email", "wait", "manual_task"] }).notNull().default("email"),
  /** Days to wait after the previous step before this one is eligible. */
  delayDays: integer("delay_days").notNull().default(0),
  /** Stop the sequence for a prospect who has replied. */
  stopOnReply: boolean("stop_on_reply").notNull().default(true),
  label: text("label"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("campaign_steps_order_idx").on(t.campaignId, t.stepNumber)]);

/** A/B variants of a step. Weight decides the split. */
export const stepVariants = pgTable("step_variants", {
  id: uuid("id").primaryKey().defaultRandom(),
  stepId: uuid("step_id").notNull().references(() => campaignSteps.id, { onDelete: "cascade" }),
  label: text("label").notNull().default("A"),
  subject: text("subject"),
  body: text("body").notNull(),
  weight: integer("weight").notNull().default(1),
  isActive: boolean("is_active").notNull().default(true),
  /** Writing style the AI used, kept so results can be compared by style. */
  style: text("style"),
  generatedBy: text("generated_by", { enum: ["human", "ai", "ai_edited"] }).notNull().default("human"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("step_variants_step_idx").on(t.stepId)]);

/** Enrolment of one contact in one campaign. */
export const campaignProspects = pgTable("campaign_prospects", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  status: text("status", {
    enum: ["pending", "active", "replied", "bounced", "unsubscribed", "completed", "stopped", "skipped"],
  }).notNull().default("pending"),
  currentStepNumber: integer("current_step_number").notNull().default(0),
  nextSendAt: timestamp("next_send_at", { withTimezone: true }),
  /** Why a prospect was skipped — suppression, geography, missing email. */
  skipReason: text("skip_reason"),
  enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("campaign_prospects_unique_idx").on(t.campaignId, t.contactId),
  index("campaign_prospects_due_idx").on(t.status, t.nextSendAt),
]);

/* -------------------------------------------------------------------------- */
/*  Messages and events                                                       */
/* -------------------------------------------------------------------------- */

/** A conversation with one contact, which is what the Master Inbox lists. */
export const threads = pgTable("threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "set null" }),
  subject: text("subject"),

  category: text("category", {
    enum: [
      "interested",
      "meeting_requested",
      "meeting_booked",
      "follow_up_required",
      "not_interested",
      "out_of_office",
      "unsubscribe",
      "bounce",
      "other",
      "unclassified",
    ],
  }).notNull().default("unclassified"),
  categoryConfidence: real("category_confidence").notNull().default(0),
  categoryEngine: text("category_engine", { enum: ["ai", "deterministic", "manual"] })
    .notNull()
    .default("deterministic"),

  state: text("state", { enum: ["open", "snoozed", "closed"] }).notNull().default("open"),
  assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, { onDelete: "set null" }),
  followUpAt: timestamp("follow_up_at", { withTimezone: true }),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  hasUnread: boolean("has_unread").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("threads_org_state_idx").on(t.organisationId, t.state),
  index("threads_category_idx").on(t.organisationId, t.category),
]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id").references(() => threads.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  stepId: uuid("step_id").references(() => campaignSteps.id, { onDelete: "set null" }),
  variantId: uuid("variant_id").references(() => stepVariants.id, { onDelete: "set null" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "set null" }),

  direction: text("direction", { enum: ["outbound", "inbound"] }).notNull(),
  fromAddress: text("from_address").notNull(),
  toAddress: text("to_address").notNull(),
  subject: text("subject"),
  body: text("body").notNull(),

  status: text("status", {
    enum: ["draft", "awaiting_approval", "queued", "sent", "delivered", "bounced", "failed", "cancelled", "received"],
  }).notNull().default("draft"),
  /** Set when a human approved an AI-drafted reply before it was sent. */
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  generatedBy: text("generated_by", { enum: ["human", "ai", "ai_edited"] }).notNull().default("human"),

  providerMessageId: text("provider_message_id"),
  failureReason: text("failure_reason"),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("messages_org_idx").on(t.organisationId),
  index("messages_thread_idx").on(t.threadId),
  index("messages_campaign_idx").on(t.campaignId),
  index("messages_due_idx").on(t.status, t.scheduledFor),
]);

/**
 * Delivery events. Opens are recorded if a provider reports them but are
 * deliberately excluded from the headline metrics: privacy features such as
 * Apple Mail Privacy Protection make open rate unreliable as a measure.
 */
export const emailEvents = pgTable("email_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").references(() => messages.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  mailboxId: uuid("mailbox_id").references(() => mailboxes.id, { onDelete: "set null" }),
  type: text("type", {
    enum: ["queued", "sent", "delivered", "deferred", "bounced", "complained", "replied", "unsubscribed", "failed", "opened"],
  }).notNull(),
  bounceType: text("bounce_type", { enum: ["hard", "soft", "block", "unknown"] }),
  detail: text("detail"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("email_events_campaign_idx").on(t.campaignId, t.type),
  index("email_events_org_idx").on(t.organisationId, t.occurredAt),
]);

/**
 * Suppression. Checked before every single send, with no exception path.
 * Scope "organisation" blocks everywhere; "campaign" blocks one campaign.
 */
export const suppressions = pgTable("suppressions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  matchType: text("match_type", { enum: ["email", "domain"] }).notNull(),
  value: text("value").notNull(),
  reason: text("reason", {
    enum: ["unsubscribed", "complained", "hard_bounced", "manual", "erasure_request", "do_not_contact", "imported"],
  }).notNull(),
  scope: text("scope", { enum: ["organisation", "campaign"] }).notNull().default("organisation"),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  note: text("note"),
  /** Suppressions are permanent by design; expiry exists only for soft bounces. */
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("suppressions_lookup_idx").on(t.organisationId, t.matchType, t.value),
]);

/** One-click unsubscribe tokens, so a recipient never needs to log in. */
export const unsubscribeTokens = pgTable("unsubscribe_tokens", {
  token: text("token").primaryKey(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("unsubscribe_tokens_contact_idx").on(t.contactId)]);
