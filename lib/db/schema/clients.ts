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
import { organisations, services, users } from "./core";
import { companies, contacts } from "./leads";
import { deals } from "./sales";
import { campaigns } from "./outbound";
import { contentPieces } from "./content";

/**
 * Client Delivery.
 *
 * A client is a company you already hold, with a delivery record attached,
 * rather than a separate entity: the company, its contacts and the deal that
 * won it already exist, and duplicating them would immediately let the two
 * copies disagree.
 *
 * Note on workspaces. `organisations` carries `kind: "client"` and
 * `parentOrganisationId`, which is the shape a future client login would
 * take — a client signing in to see only their own data. That is a change to
 * how every query in the product is scoped, so it is deliberately not done
 * here. These tables sit inside the agency's own organisation, and nothing
 * about them prevents that later.
 *
 * The honesty rule specific to this department is about money. The platform
 * knows hours worked and retainer value, but it does not know what an hour
 * costs the agency unless somebody tells it. Until a cost rate is recorded,
 * profitability is reported as hours against value and margin is withheld,
 * because a margin computed from an assumed rate is a number someone will
 * take to a pricing conversation.
 */

export const clients = pgTable("clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  /** The company record this client is. One client per company. */
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  /** The deal that won them, where there was one. */
  wonFromDealId: uuid("won_from_deal_id").references(() => deals.id, { onDelete: "set null" }),
  primaryContactId: uuid("primary_contact_id").references(() => contacts.id, { onDelete: "set null" }),
  accountManagerId: uuid("account_manager_id").references(() => users.id, { onDelete: "set null" }),

  status: text("status", { enum: ["prospective", "onboarding", "active", "paused", "offboarding", "former"] })
    .notNull()
    .default("active"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  /** Why they left, in the agency's own words. Never inferred. */
  endedReason: text("ended_reason"),

  /**
   * How the relationship feels, recorded by a person.
   *
   * Deliberately not computed. A health score derived from email volume and
   * ticket counts looks objective and is not, and the one thing an account
   * manager actually knows is the thing the platform cannot see.
   */
  health: text("health", { enum: ["good", "watch", "at_risk", "not_assessed"] })
    .notNull()
    .default("not_assessed"),
  healthNote: text("health_note"),
  healthAssessedAt: timestamp("health_assessed_at", { withTimezone: true }),
  healthAssessedByUserId: uuid("health_assessed_by_user_id").references(() => users.id, { onDelete: "set null" }),

  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("clients_org_company_idx").on(t.organisationId, t.companyId),
  index("clients_org_status_idx").on(t.organisationId, t.status),
]);

/**
 * What was agreed, and what it covers.
 *
 * `includedHours` is nullable on purpose: plenty of retainers are scoped by
 * deliverable rather than by time, and defaulting it to zero would make every
 * such retainer look permanently over its hours.
 */
export const retainers = pgTable("retainers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),

  /** Value per billing period, in pence to avoid floating-point money. */
  amount: integer("amount").notNull(),
  currency: text("currency").notNull().default("GBP"),
  billingPeriod: text("billing_period", { enum: ["monthly", "quarterly", "annual", "one_off"] })
    .notNull()
    .default("monthly"),

  /** Null where the retainer is scoped by deliverable rather than by time. */
  includedHours: real("included_hours"),
  /** What is in scope, in the agency's own words, for the scope conversation. */
  scope: jsonb("scope").$type<string[]>().notNull().default([]),
  outOfScope: jsonb("out_of_scope").$type<string[]>().notNull().default([]),

  startsOn: timestamp("starts_on", { withTimezone: true }).notNull(),
  endsOn: timestamp("ends_on", { withTimezone: true }),
  /** False once the agreement has lapsed or been cancelled. */
  isActive: boolean("is_active").notNull().default(true),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("retainers_client_idx").on(t.clientId, t.startsOn)]);

export const DELIVERABLE_STATES = [
  "planned",
  "in_progress",
  "blocked",
  "with_client",
  "delivered",
  "cancelled",
] as const;

export type DeliverableState = (typeof DELIVERABLE_STATES)[number];

/**
 * A promised piece of work.
 *
 * Links out to the thing that actually satisfies it where there is one — a
 * content piece, a campaign — so "what did we ship" is answerable from the
 * records rather than from someone's memory of the month.
 */
export const deliverables = pgTable("deliverables", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  retainerId: uuid("retainer_id").references(() => retainers.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  state: text("state", { enum: DELIVERABLE_STATES }).notNull().default("planned"),

  /** Whether this was covered by the retainer or is extra work. */
  inScope: boolean("in_scope").notNull().default(true),
  /** Agreed separately from the retainer, in pence. */
  additionalCharge: integer("additional_charge"),

  dueOn: timestamp("due_on", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),

  /** What satisfied it, where the platform already holds the thing. */
  contentPieceId: uuid("content_piece_id").references(() => contentPieces.id, { onDelete: "set null" }),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  externalUrl: text("external_url"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("deliverables_client_idx").on(t.clientId, t.state),
  index("deliverables_due_idx").on(t.organisationId, t.dueOn),
]);

/**
 * Hours worked.
 *
 * `costRateAtEntry` is stored on the entry rather than read from the user's
 * current rate, so last year's profitability does not change when somebody
 * gets a pay rise. Null where no rate was on file, which is what makes margin
 * withholdable rather than quietly wrong.
 */
export const timeEntries = pgTable("time_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  deliverableId: uuid("deliverable_id").references(() => deliverables.id, { onDelete: "set null" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),

  minutes: integer("minutes").notNull(),
  workedOn: timestamp("worked_on", { withTimezone: true }).notNull(),
  description: text("description"),
  /** False for work the agency absorbs; it still counts against profitability. */
  isBillable: boolean("is_billable").notNull().default(true),

  /** Pence per hour, as at the moment the time was recorded. */
  costRateAtEntry: integer("cost_rate_at_entry"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("time_entries_client_idx").on(t.clientId, t.workedOn),
  index("time_entries_user_idx").on(t.userId, t.workedOn),
]);

/** What an hour of someone's time costs the agency. Without it, no margin. */
export const costRates = pgTable("cost_rates", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  /** Used where no per-person rate is set. */
  isDefault: boolean("is_default").notNull().default(false),
  /** Pence per hour. */
  hourlyCost: integer("hourly_cost").notNull(),
  effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull().defaultNow(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("cost_rates_org_idx").on(t.organisationId, t.effectiveFrom)]);

/**
 * A report sent to a client, kept as sent.
 *
 * The content is snapshotted rather than regenerated on view, because "what
 * did we tell them in November" has to stay answerable after the underlying
 * figures move. A report that silently restates itself is not a record.
 */
export const clientReports = pgTable("client_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),

  /** The figures as they stood when the report was produced. */
  snapshot: jsonb("snapshot").$type<{
    sections: {
      heading: string;
      lines: { label: string; value: string; basis: string; reliability?: string }[];
      note?: string;
    }[];
    withheld: { what: string; why: string }[];
  }>().notNull(),

  /** Commentary a person wrote. The platform never writes this unprompted. */
  commentary: text("commentary"),
  commentaryEngine: text("commentary_engine", { enum: ["manual", "ai", "none"] }).notNull().default("none"),

  state: text("state", { enum: ["draft", "approved", "sent"] }).notNull().default("draft"),
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  sentTo: text("sent_to"),

  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("client_reports_client_idx").on(t.clientId, t.periodStart)]);
