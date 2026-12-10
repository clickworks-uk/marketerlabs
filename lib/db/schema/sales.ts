import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organisations, services, users } from "./core";
import { companies, contacts } from "./leads";
import { campaigns, threads } from "./outbound";

/** The pipeline from section 12, in order. */
export const PIPELINE_STAGES = [
  "new_prospect",
  "researched",
  "qualified",
  "outreach_prepared",
  "contacted",
  "replied",
  "interested",
  "meeting_booked",
  "proposal_sent",
  "won",
  "lost",
] as const;

export const deals = pgTable("deals", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  primaryContactId: uuid("primary_contact_id").references(() => contacts.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  stage: text("stage", { enum: PIPELINE_STAGES }).notNull().default("new_prospect"),
  value: integer("value"),
  currency: text("currency").notNull().default("GBP"),
  serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),

  /** Where the opportunity came from, for revenue attribution. */
  sourceCampaignId: uuid("source_campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  sourceThreadId: uuid("source_thread_id").references(() => threads.id, { onDelete: "set null" }),
  sourceKind: text("source_kind", {
    enum: ["outbound_campaign", "inbound", "referral", "manual", "imported", "ai_agent"],
  }).notNull().default("manual"),

  expectedCloseDate: timestamp("expected_close_date", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  lostReason: text("lost_reason"),
  /** Set when a deal is won, so attributed revenue is explicit, not derived. */
  wonRevenue: integer("won_revenue"),

  stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("deals_org_stage_idx").on(t.organisationId, t.stage),
  index("deals_company_idx").on(t.companyId),
]);

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  detail: text("detail"),
  kind: text("kind", { enum: ["call", "email", "follow_up", "research", "meeting_prep", "admin", "other"] })
    .notNull()
    .default("other"),
  status: text("status", { enum: ["open", "in_progress", "done", "cancelled"] }).notNull().default("open"),
  priority: text("priority", { enum: ["low", "normal", "high"] }).notNull().default("normal"),
  dueAt: timestamp("due_at", { withTimezone: true }),
  assignedToUserId: uuid("assigned_to_user_id").references(() => users.id, { onDelete: "set null" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
  /** True when the AI Sales Agent proposed this task rather than a person. */
  createdByAgent: boolean("created_by_agent").notNull().default(false),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("tasks_org_status_idx").on(t.organisationId, t.status),
  index("tasks_due_idx").on(t.organisationId, t.dueAt),
]);

export const notes = pgTable("notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id").references(() => threads.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("notes_company_idx").on(t.companyId),
  index("notes_deal_idx").on(t.dealId),
]);

/** Activity history — the single timeline a record's page renders. */
export const activities = pgTable("activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  type: text("type", {
    enum: [
      "company_added", "contact_added", "enriched", "scored", "researched",
      "outreach_generated", "email_sent", "email_bounced", "reply_received",
      "stage_changed", "meeting_booked", "note_added", "task_created",
      "task_completed", "deal_created", "deal_won", "deal_lost",
      "unsubscribed", "suppressed", "exported", "agent_action",
    ],
  }).notNull(),
  summary: text("summary").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
  actorType: text("actor_type", { enum: ["user", "system", "ai_agent"] }).notNull().default("system"),
  actorId: text("actor_id"),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("activities_org_time_idx").on(t.organisationId, t.occurredAt),
  index("activities_company_idx").on(t.companyId),
  index("activities_deal_idx").on(t.dealId),
]);

/* -------------------------------------------------------------------------- */
/*  Calendar and meetings                                                     */
/* -------------------------------------------------------------------------- */

export const calendarConnections = pgTable("calendar_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider", { enum: ["google", "microsoft"] }).notNull(),
  accountEmail: text("account_email").notNull(),
  credentialRef: text("credential_ref"),
  status: text("status", { enum: ["connected", "needs_reauth", "disconnected"] }).notNull().default("disconnected"),
  /** Writing to a calendar is a separate, explicit grant from reading it. */
  canReadBusy: boolean("can_read_busy").notNull().default(false),
  canCreateEvents: boolean("can_create_events").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("calendar_connections_org_idx").on(t.organisationId)]);

export const availabilityProfiles = pgTable("availability_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  durationMinutes: integer("duration_minutes").notNull().default(30),
  timezone: text("timezone").notNull().default("Europe/London"),
  /** Weekly availability: day 0–6 -> windows in local time. */
  weeklyHours: jsonb("weekly_hours").$type<{ day: number; start: string; end: string }[]>()
    .notNull()
    .default([]),
  bufferMinutes: integer("buffer_minutes").notNull().default(10),
  minNoticeHours: integer("min_notice_hours").notNull().default(12),
  maxPerDay: integer("max_per_day").notNull().default(6),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("availability_org_idx").on(t.organisationId)]);

export const meetings = pgTable("meetings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
  hostUserId: uuid("host_user_id").references(() => users.id, { onDelete: "set null" }),
  availabilityProfileId: uuid("availability_profile_id").references(() => availabilityProfiles.id, { onDelete: "set null" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  timezone: text("timezone").notNull().default("Europe/London"),
  location: text("location"),
  status: text("status", {
    enum: ["proposed", "awaiting_confirmation", "confirmed", "cancelled", "completed", "no_show"],
  }).notNull().default("proposed"),
  /** False until a calendar write has actually been authorised and performed. */
  writtenToCalendar: boolean("written_to_calendar").notNull().default(false),
  calendarEventId: text("calendar_event_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("meetings_org_start_idx").on(t.organisationId, t.startsAt)]);

/* -------------------------------------------------------------------------- */
/*  AI Sales Agent                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Every action the agent takes, with whether it needed authorisation and
 * whether it got it. The agent may not promise pricing, discounts, terms or
 * outcomes, so those proposals land here as `requires_authorisation`.
 */
export const agentActions = pgTable("agent_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull(),
  kind: text("kind", {
    enum: [
      "identify_prospects", "research_prospect", "qualify_lead", "recommend_offer",
      "prepare_outreach", "draft_reply", "flag_interest", "recommend_next_action",
      "create_opportunity", "prepare_meeting", "quote_price", "offer_discount", "agree_terms",
    ],
  }).notNull(),
  state: text("state", {
    enum: ["proposed", "requires_authorisation", "approved", "rejected", "executed", "failed"],
  }).notNull().default("proposed"),
  rationale: text("rationale").notNull(),
  /** Payload the action would apply. Never applied while state is not approved. */
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  /** Set for anything touching price, discount, contract terms or guarantees. */
  needsHumanAuthorisation: boolean("needs_human_authorisation").notNull().default(false),
  decidedByUserId: uuid("decided_by_user_id").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("agent_actions_org_state_idx").on(t.organisationId, t.state),
  index("agent_actions_run_idx").on(t.runId),
]);

export const agentRuns = pgTable("agent_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  trigger: text("trigger", { enum: ["manual", "schedule", "automation", "marketing_director"] })
    .notNull()
    .default("manual"),
  goal: text("goal").notNull(),
  status: text("status", { enum: ["running", "completed", "failed"] }).notNull().default("running"),
  engine: text("engine", { enum: ["ai", "deterministic"] }).notNull().default("deterministic"),
  summary: text("summary"),
  /** Step-by-step record of what the agent looked at and concluded. */
  transcript: jsonb("transcript").$type<{ step: string; detail: string; at: string }[]>()
    .notNull()
    .default([]),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (t) => [index("agent_runs_org_idx").on(t.organisationId, t.startedAt)]);
