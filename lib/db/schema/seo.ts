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
import { clients } from "./clients";
import { contentPieces } from "./content";

/**
 * SEO Intelligence.
 *
 * This department splits cleanly in two, and the split is the design.
 *
 * What can be measured here: whether a page responds, what its title and
 * description actually say, whether it has one h1 or six, what it links to,
 * whether it is indexable. All of that comes from fetching the page, and it
 * is as true as the fetch was.
 *
 * What cannot: how many people search a term each month, how hard it is to
 * rank for, where you currently rank, who links to you. Those are products
 * sold by companies that spend a great deal of money collecting them. There
 * is no honest way to derive them from a crawl, so every one of those columns
 * is nullable and carries the provider that supplied it. Nothing in this
 * schema lets an absent volume be read as a volume of zero.
 */

export const seoSites = pgTable("seo_sites", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  /** Set when the site belongs to a client rather than to the agency. */
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
  /** Origin only, e.g. https://example.com — no path. */
  origin: text("origin").notNull(),
  label: text("label"),
  isPrimary: text("is_primary").notNull().default("false"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("seo_sites_org_origin_idx").on(t.organisationId, t.origin)]);

/**
 * One pass over a site.
 *
 * `outcome` matters as much as the pages found. A crawl that reached nothing
 * because DNS failed must not be presented as a site with no problems, and a
 * crawl that stopped because robots.txt disallowed everything is a different
 * fact again.
 */
export const seoCrawls = pgTable("seo_crawls", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  siteId: uuid("site_id").notNull().references(() => seoSites.id, { onDelete: "cascade" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  outcome: text("outcome", {
    enum: ["completed", "unreachable", "robots_blocked", "robots_unreadable", "partial", "failed"],
  }).notNull().default("completed"),
  /** Plain-language account of what happened, shown wherever the crawl is. */
  outcomeDetail: text("outcome_detail"),
  pagesFetched: integer("pages_fetched").notNull().default(0),
  pagesRequested: integer("pages_requested").notNull().default(0),
  /** Paths robots.txt told us not to read. Recorded, not quietly skipped. */
  disallowedPaths: jsonb("disallowed_paths").$type<string[]>().notNull().default([]),
  skippedByRobots: integer("skipped_by_robots").notNull().default(0),
  runByUserId: uuid("run_by_user_id").references(() => users.id, { onDelete: "set null" }),
}, (t) => [index("seo_crawls_site_idx").on(t.siteId, t.startedAt)]);

/**
 * A page as it was found.
 *
 * Every nullable column here means "not observed", never "absent". The
 * difference is the whole point: telling someone their pages have no meta
 * description when the crawler never reached them is worse than saying
 * nothing.
 */
export const seoPages = pgTable("seo_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  crawlId: uuid("crawl_id").notNull().references(() => seoCrawls.id, { onDelete: "cascade" }),
  siteId: uuid("site_id").notNull().references(() => seoSites.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  /** Null when the request never completed. */
  status: integer("status"),
  fetchError: text("fetch_error"),
  redirectedTo: text("redirected_to"),

  title: text("title"),
  titleLength: integer("title_length"),
  metaDescription: text("meta_description"),
  metaDescriptionLength: integer("meta_description_length"),
  h1s: jsonb("h1s").$type<string[]>().notNull().default([]),
  canonical: text("canonical"),
  robotsMeta: text("robots_meta"),
  wordCount: integer("word_count"),
  /** Images with no alt text, counted. */
  imagesWithoutAlt: integer("images_without_alt"),
  imageCount: integer("image_count"),
  internalLinks: integer("internal_links"),
  externalLinks: integer("external_links"),
  bytes: integer("bytes"),
  elapsedMs: integer("elapsed_ms"),

  /** The content piece published at this address, where one is recorded. */
  contentPieceId: uuid("content_piece_id").references(() => contentPieces.id, { onDelete: "set null" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("seo_pages_crawl_idx").on(t.crawlId),
  index("seo_pages_site_idx").on(t.siteId, t.url),
]);

export const SEO_ISSUE_SEVERITIES = ["critical", "warning", "note"] as const;

/**
 * Something measured about a page that is worth fixing.
 *
 * `measured` carries the actual observation, so a finding never reduces to an
 * adjective. "Title is 78 characters" is checkable; "title too long" is an
 * opinion with no working shown.
 */
export const seoIssues = pgTable("seo_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  crawlId: uuid("crawl_id").notNull().references(() => seoCrawls.id, { onDelete: "cascade" }),
  pageId: uuid("page_id").references(() => seoPages.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  severity: text("severity", { enum: SEO_ISSUE_SEVERITIES }).notNull().default("warning"),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  /** The observation the finding rests on. */
  measured: text("measured"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("seo_issues_crawl_idx").on(t.crawlId, t.severity)]);

/**
 * A term you want to be found for.
 *
 * The term itself is yours and costs nothing to record. Everything about how
 * many people search it, and how hard it is, comes from a licensed provider
 * and is null until one is connected. `volumeSource` exists so a figure can
 * never be shown without saying who supplied it and when.
 */
export const seoKeywords = pgTable("seo_keywords", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  siteId: uuid("site_id").references(() => seoSites.id, { onDelete: "set null" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
  term: text("term").notNull(),
  /** Why this term is tracked, in the user's words. */
  intent: text("intent", { enum: ["informational", "commercial", "transactional", "navigational", "unknown"] })
    .notNull()
    .default("unknown"),
  /** The page meant to rank for it, where one has been chosen. */
  targetUrl: text("target_url"),
  targetContentPieceId: uuid("target_content_piece_id").references(() => contentPieces.id, { onDelete: "set null" }),

  /* Provider-supplied, and null until a provider supplies them. */
  searchVolume: integer("search_volume"),
  difficulty: real("difficulty"),
  costPerClick: integer("cost_per_click"),
  volumeSource: text("volume_source"),
  volumeRetrievedAt: timestamp("volume_retrieved_at", { withTimezone: true }),
  /** The country and language the figures describe. A volume with no market is meaningless. */
  market: text("market").notNull().default("GB"),

  isActive: text("is_active").notNull().default("true"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("seo_keywords_org_term_market_idx").on(t.organisationId, t.term, t.market)]);

/**
 * Where a term ranked on a given day, according to a named provider.
 *
 * There is no path by which this platform writes a row here from its own
 * observation: it cannot see a search results page, and a rank it inferred
 * would be fiction.
 */
export const seoRankings = pgTable("seo_rankings", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  keywordId: uuid("keyword_id").notNull().references(() => seoKeywords.id, { onDelete: "cascade" }),
  /** Null means "not in the range the provider reported", not "position zero". */
  position: integer("position"),
  url: text("url"),
  checkedOn: timestamp("checked_on", { withTimezone: true }).notNull(),
  provider: text("provider").notNull(),
  device: text("device", { enum: ["desktop", "mobile"] }).notNull().default("desktop"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("seo_rankings_unique_idx").on(t.keywordId, t.checkedOn, t.device, t.provider)]);
