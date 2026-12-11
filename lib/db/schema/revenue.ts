import {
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
import { PIPELINE_STAGES, deals } from "./sales";

/**
 * Revenue Intelligence.
 *
 * Most of what this department needs already exists on `deals`: the campaign
 * and thread a deal came from, its value, and what it closed at. The one thing
 * missing was history — `deals.stageChangedAt` holds only the *last* change,
 * so "how long does a deal sit in Qualified?" was unanswerable. That is what
 * `deal_stage_events` is for.
 */

/**
 * Every stage transition, append-only.
 *
 * `daysInPreviousStage` is stored rather than derived at read time because the
 * previous event may be pruned, and because a stage's duration is a fact about
 * the moment it ended, not something to recompute later from a moving clock.
 */
export const dealStageEvents = pgTable("deal_stage_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").notNull().references(() => deals.id, { onDelete: "cascade" }),
  fromStage: text("from_stage", { enum: PIPELINE_STAGES }),
  toStage: text("to_stage", { enum: PIPELINE_STAGES }).notNull(),
  /** Null for the opening event, which has no previous stage. */
  daysInPreviousStage: real("days_in_previous_stage"),
  /** The deal's value when it moved, so a forecast can be replayed honestly. */
  valueAtChange: integer("value_at_change"),
  changedByUserId: uuid("changed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  actorType: text("actor_type", { enum: ["user", "system", "ai_agent"] }).notNull().default("user"),
  /** True for events written when history was reconstructed, not observed. */
  isBackfilled: text("is_backfilled").notNull().default("false"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("deal_stage_events_deal_idx").on(t.dealId, t.occurredAt),
  index("deal_stage_events_org_idx").on(t.organisationId, t.occurredAt),
  index("deal_stage_events_stage_idx").on(t.organisationId, t.toStage),
]);

/**
 * The probability attached to each stage for forecasting.
 *
 * `basis` is the point: a weighted forecast is only as good as its weights, and
 * a platform that hides where they came from is inviting someone to present a
 * guess to their board as a number. Defaults are marked as defaults until the
 * organisation has enough closed deals to derive its own.
 */
export const stageProbabilities = pgTable("stage_probabilities", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  stage: text("stage", { enum: PIPELINE_STAGES }).notNull(),
  /** 0–1. */
  probability: real("probability").notNull(),
  basis: text("basis", { enum: ["platform_default", "derived_from_history", "set_by_user"] })
    .notNull()
    .default("platform_default"),
  /** How many closed deals the derived figure rests on. */
  derivedFromDeals: integer("derived_from_deals"),
  note: text("note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("stage_probabilities_org_stage_idx").on(t.organisationId, t.stage)]);

/** A revenue target to measure against. Optional; absence is not assumed to be zero. */
export const revenueTargets = pgTable("revenue_targets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  amount: integer("amount").notNull(),
  currency: text("currency").notNull().default("GBP"),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("revenue_targets_org_period_idx").on(t.organisationId, t.periodStart)]);

/**
 * A recorded reason a deal was lost, beyond the free-text field.
 *
 * Categories are the organisation's own, because "lost on price" means
 * something different in every business.
 */
export const lossReasons = pgTable("loss_reasons", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  /** Whether this is something the organisation could act on. */
  isAddressable: text("is_addressable", { enum: ["yes", "no", "unknown"] }).notNull().default("unknown"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("loss_reasons_org_label_idx").on(t.organisationId, t.label)]);

/**
 * A point-in-time snapshot, so a trend survives records being edited.
 *
 * Without this, "revenue last quarter" changes whenever someone corrects an old
 * deal — which is right for the ledger and wrong for a trend line.
 */
export const revenueSnapshots = pgTable("revenue_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  metrics: jsonb("metrics").$type<{
    wonCount: number;
    wonValue: number;
    lostCount: number;
    openCount: number;
    openValue: number;
    weightedPipeline: number;
    creditsSpent: number;
  }>().notNull(),
}, (t) => [index("revenue_snapshots_org_idx").on(t.organisationId, t.periodStart)]);
