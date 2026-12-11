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
import { organisations, services, users } from "./core";
import { clients } from "./clients";
import { deals } from "./sales";
import { contentPieces } from "./content";

/**
 * Paid Advertising.
 *
 * Money leaves the building here, faster than anywhere else in the product,
 * on the strength of numbers that are usually too small to mean what people
 * want them to mean. Two things are therefore structural.
 *
 * Spend carries its source. A figure typed in from a dashboard and a figure
 * read from an API are different kinds of thing, and neither is totalled
 * against the other.
 *
 * A creative test is never called early. `adCreatives` holds variants and
 * `creativeResults` holds what each one actually did; whether one beat
 * another is computed, with a stated confidence level, and the answer is
 * usually "not yet" — which is the useful answer, because the alternative is
 * switching off the better ad on a Tuesday afternoon.
 */

export const AD_PLATFORMS = ["google_ads", "meta", "linkedin", "microsoft", "other"] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

export const AD_OBJECTIVES = ["awareness", "traffic", "leads", "sales", "retargeting"] as const;

export const adAccounts = pgTable("ad_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
  platform: text("platform", { enum: AD_PLATFORMS }).notNull(),
  /** The account identifier as the platform writes it. */
  externalId: text("external_id"),
  name: text("name").notNull(),
  currency: text("currency").notNull().default("GBP"),
  /**
   * Whether figures arrive automatically. False means every number was typed
   * in by a person, which is fine and is said so on screen.
   */
  isSynced: boolean("is_synced").notNull().default(false),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("ad_accounts_org_platform_name_idx").on(t.organisationId, t.platform, t.name)]);

/**
 * A campaign as planned.
 *
 * The budget is what was agreed, in pence. What was actually spent lives in
 * `adSpend` and is never back-filled from the budget: a campaign with no
 * spend recorded has no spend, not its budget's worth.
 */
export const adCampaigns = pgTable("ad_campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => adAccounts.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
  serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  objective: text("objective", { enum: AD_OBJECTIVES }).notNull().default("leads"),
  state: text("state", { enum: ["draft", "live", "paused", "ended"] }).notNull().default("draft"),

  /** Total budget for the run, in pence. */
  budget: integer("budget").notNull(),
  /** Pence per day, where the platform is set up that way. */
  dailyBudget: integer("daily_budget"),
  startsOn: timestamp("starts_on", { withTimezone: true }).notNull(),
  endsOn: timestamp("ends_on", { withTimezone: true }),

  audience: text("audience"),
  landingUrl: text("landing_url"),
  landingContentPieceId: uuid("landing_content_piece_id").references(() => contentPieces.id, { onDelete: "set null" }),

  /** What the campaign is meant to achieve, written down before it runs. */
  targetConversions: integer("target_conversions"),
  /** The most the business will pay per conversion, in pence. */
  maxCostPerConversion: integer("max_cost_per_conversion"),

  notes: text("notes"),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ad_campaigns_org_state_idx").on(t.organisationId, t.state)]);

/** A variant under test. Two or more per campaign is what makes a test. */
export const adCreatives = pgTable("ad_creatives", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").notNull().references(() => adCampaigns.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  headline: text("headline"),
  body: text("body"),
  callToAction: text("call_to_action"),
  /** Set where the copy was checked against the brand, as outbound copy is. */
  brandCheckedAt: timestamp("brand_checked_at", { withTimezone: true }),
  brandFindings: jsonb("brand_findings").$type<{ severity: string; title: string; detail: string }[]>()
    .notNull()
    .default([]),
  state: text("state", { enum: ["draft", "running", "paused", "retired"] }).notNull().default("draft"),
  /** Set only by a decision someone made, never by the engine on its own. */
  retiredReason: text("retired_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ad_creatives_campaign_idx").on(t.campaignId, t.state)]);

/**
 * What a campaign spent and got, for one day.
 *
 * `source` is required. Every figure on every screen in this department can
 * be traced to whether a person typed it or a platform reported it.
 */
export const adSpend = pgTable("ad_spend", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").notNull().references(() => adCampaigns.id, { onDelete: "cascade" }),
  /** The day this row covers. One row per campaign per day per source. */
  day: timestamp("day", { withTimezone: true }).notNull(),
  /** Pence. */
  spend: integer("spend").notNull().default(0),
  impressions: integer("impressions").notNull().default(0),
  clicks: integer("clicks").notNull().default(0),
  conversions: integer("conversions").notNull().default(0),
  source: text("source", { enum: ["entered_by_hand", "platform_api"] }).notNull(),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("ad_spend_unique_idx").on(t.campaignId, t.day, t.source)]);

/**
 * What one creative did, cumulatively.
 *
 * Separate from `adSpend` because a test is between variants within a
 * campaign, and the campaign total is not the sum of a test's arms when some
 * spend is not attributable to any one creative.
 */
export const creativeResults = pgTable("creative_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  creativeId: uuid("creative_id").notNull().references(() => adCreatives.id, { onDelete: "cascade" }),
  impressions: integer("impressions").notNull().default(0),
  clicks: integer("clicks").notNull().default(0),
  conversions: integer("conversions").notNull().default(0),
  spend: integer("spend").notNull().default(0),
  source: text("source", { enum: ["entered_by_hand", "platform_api"] }).notNull(),
  measuredFrom: timestamp("measured_from", { withTimezone: true }).notNull(),
  measuredTo: timestamp("measured_to", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("creative_results_unique_idx").on(t.creativeId, t.measuredFrom, t.measuredTo, t.source)]);

/**
 * A conversion tied to a deal, recorded by a person.
 *
 * The platform does not infer this. Joining an ad click to a deal requires
 * tracking it does not have, and a guess here would put a number next to
 * somebody's budget decision.
 */
export const adConversions = pgTable("ad_conversions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").notNull().references(() => adCampaigns.id, { onDelete: "cascade" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  /** How the link was established. Never "inferred". */
  basis: text("basis", { enum: ["told_us", "form_reference", "manual_match"] }).notNull().default("manual_match"),
  note: text("note"),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ad_conversions_campaign_idx").on(t.campaignId)]);

/** Significance level used when deciding whether a creative test has settled. */
export const DEFAULT_CONFIDENCE = 0.95;

export type AdSpendSource = "entered_by_hand" | "platform_api";
export const SPEND_SOURCE_LABELS: Record<AdSpendSource, string> = {
  entered_by_hand: "Typed in",
  platform_api: "From the platform",
};

/** Kept with the schema so the test and the screens cannot disagree. */
export const MIN_CONVERSIONS_PER_ARM = 5;
export type CreativeRealState = "draft" | "running" | "paused" | "retired";
