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

/**
 * Organisations are the tenancy boundary for the whole platform. Every record
 * that can hold personal data carries an `organisationId` so that retention,
 * suppression and subject-access requests can be executed per customer.
 */
export const organisations = pgTable("organisations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  /** "agency" organisations can own client workspaces (Agency Command Centre). */
  kind: text("kind", { enum: ["direct", "agency", "client"] })
    .notNull()
    .default("direct"),
  parentOrganisationId: uuid("parent_organisation_id"),
  country: text("country").notNull().default("GB"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("organisations_slug_idx").on(t.slug)]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("users_email_idx").on(t.email)]);

/**
 * Organisation-level permissions. Capabilities that can cause outside-world or
 * financial effects are granted explicitly rather than implied by role.
 */
export const memberships = pgTable("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "admin", "manager", "member", "viewer"] })
    .notNull()
    .default("member"),
  /** Explicit grants, e.g. "outbound.send", "data.purchase", "pricing.quote". */
  capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("memberships_org_user_idx").on(t.organisationId, t.userId)]);

/**
 * Brand Intelligence. The outreach writer, scoring engine and sales agent are
 * all grounded in this record; nothing they produce may exceed what is stated
 * here, which is what keeps generated copy honest.
 */
export const brandProfiles = pgTable("brand_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  companyName: text("company_name").notNull(),
  website: text("website"),
  positioning: text("positioning"),
  /** Short description of what the business actually does. */
  summary: text("summary"),
  toneOfVoice: text("tone_of_voice"),
  /** Who the business sells to, in its own words. */
  audience: text("audience"),
  /** One paragraph the organisation is happy to see quoted verbatim. */
  boilerplate: text("boilerplate"),
  /**
   * Free-text claims, kept for organisations that have not moved to the
   * claims library. Substantiated claims from `brand_claims` are what the
   * outreach writer actually receives; these are a fallback and are reported
   * in the UI as unsubstantiated.
   */
  approvedClaims: jsonb("approved_claims").$type<string[]>().notNull().default([]),
  /** Things the AI must never say (competitor names, guarantees, etc). */
  prohibitedClaims: jsonb("prohibited_claims").$type<string[]>().notNull().default([]),
  /** Ideal customer profile used to seed Lead Finder and scoring. */
  idealCustomerProfile: jsonb("ideal_customer_profile").$type<{
    industries?: string[];
    countries?: string[];
    regions?: string[];
    cities?: string[];
    employeeMin?: number;
    employeeMax?: number;
    revenueMin?: number;
    revenueMax?: number;
    jobTitles?: string[];
    seniorities?: string[];
    departments?: string[];
    technologies?: string[];
    notes?: string;
  }>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("brand_profiles_org_idx").on(t.organisationId)]);

/**
 * The services an organisation sells. The sales agent may only recommend and
 * describe what is recorded here, and may only quote a price when
 * `priceIsQuotable` is true — otherwise it must route to a human.
 */
export const services = pgTable("services", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  /** Problems this service solves — used to match prospects to an offer. */
  solvesFor: jsonb("solves_for").$type<string[]>().notNull().default([]),
  idealIndustries: jsonb("ideal_industries").$type<string[]>().notNull().default([]),
  priceFrom: integer("price_from"),
  priceCurrency: text("price_currency").notNull().default("GBP"),
  priceModel: text("price_model", { enum: ["one_off", "monthly", "retainer", "day_rate", "on_application"] })
    .notNull()
    .default("on_application"),
  /** When false the AI must not state a price, even if one is recorded. */
  priceIsQuotable: boolean("price_is_quotable").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("services_org_idx").on(t.organisationId)]);

/**
 * Append-only audit trail. Written for every credit charge, outbound send,
 * data purchase, export, compliance decision and AI action that changes state.
 */
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull(),
  actorType: text("actor_type", { enum: ["user", "system", "ai_agent"] }).notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("audit_log_org_created_idx").on(t.organisationId, t.createdAt),
  index("audit_log_entity_idx").on(t.entityType, t.entityId),
]);
