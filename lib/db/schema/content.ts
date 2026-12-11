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
import { organisations, services, users } from "./core";
import { brandPillars } from "./brand";
import { campaigns } from "./outbound";

/**
 * Content Marketing.
 *
 * The department that most invites a platform to make things up: a content
 * plan is cheap to generate and expensive to check. Three things are kept
 * structural rather than left to good intentions.
 *
 * A piece records what it was allowed to say at the moment it was written, so
 * a claim that later expires does not retroactively make an old post look
 * approved. A piece records who wrote it and whether a model was involved, in
 * a revision history that cannot be edited away. And a performance figure
 * records where it came from, because "views" typed in by hand and "views"
 * read from an analytics API are not the same measurement and should never be
 * ranked against each other.
 */

export const CONTENT_FORMATS = [
  "blog_post",
  "landing_page",
  "case_study",
  "email_newsletter",
  "social_post",
  "guide",
  "faq",
  "video_script",
] as const;

export const CONTENT_STATES = [
  "idea",
  "briefed",
  "drafting",
  "in_review",
  "approved",
  "scheduled",
  "published",
  "archived",
] as const;

export type ContentFormat = (typeof CONTENT_FORMATS)[number];
export type ContentState = (typeof CONTENT_STATES)[number];

/**
 * A subject the business wants to be known for.
 *
 * `evidence` is what the suggestion actually rests on — a page that was
 * fetched, a search that was run, a service on file. A topic with no evidence
 * is explicitly an idea, and is labelled as one on screen, because a plausible
 * topic list is the easiest thing in this department to fabricate.
 */
export const contentTopics = pgTable("content_topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  /** The brand pillar this topic serves, where it serves one. */
  pillarId: uuid("pillar_id").references(() => brandPillars.id, { onDelete: "set null" }),
  /** The service it is meant to sell, where it is meant to sell one. */
  serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
  intent: text("intent", { enum: ["awareness", "consideration", "decision", "retention"] })
    .notNull()
    .default("awareness"),
  priority: integer("priority").notNull().default(0),
  /**
   * Where this topic came from. "observed" means something was actually
   * fetched or counted; "hypothesis" means a model or a person proposed it.
   * The two are never merged in a list.
   */
  basis: text("basis", { enum: ["observed", "hypothesis", "user_defined"] }).notNull().default("user_defined"),
  evidence: jsonb("evidence").$type<{ source: string; detail: string; url?: string; retrievedAt?: string }[]>()
    .notNull()
    .default([]),
  status: text("status", { enum: ["proposed", "active", "parked", "dropped"] }).notNull().default("proposed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("content_topics_org_idx").on(t.organisationId, t.status),
  uniqueIndex("content_topics_org_name_idx").on(t.organisationId, t.name),
]);

/**
 * What a piece is for, agreed before anything is written.
 *
 * `allowedClaims` is a snapshot, not a live reference: it records which claims
 * were substantiated at the moment the brief was approved. A claim that
 * expires afterwards shows up as a discrepancy on the piece rather than
 * silently changing what the brief appeared to permit.
 */
export const contentBriefs = pgTable("content_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  topicId: uuid("topic_id").references(() => contentTopics.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  /** The specific argument this piece makes, not the subject it covers. */
  angle: text("angle"),
  audience: text("audience"),
  format: text("format", { enum: CONTENT_FORMATS }).notNull().default("blog_post"),
  keyPoints: jsonb("key_points").$type<string[]>().notNull().default([]),
  /** Questions the piece must answer, usually taken from real replies. */
  mustAnswer: jsonb("must_answer").$type<string[]>().notNull().default([]),
  keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
  wordTarget: integer("word_target"),
  callToAction: text("call_to_action"),
  /** Substantiated claims as at approval. Empty means: assert nothing. */
  allowedClaims: jsonb("allowed_claims").$type<string[]>().notNull().default([]),
  claimsSnapshotAt: timestamp("claims_snapshot_at", { withTimezone: true }),
  notes: text("notes"),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("content_briefs_org_idx").on(t.organisationId, t.createdAt)]);

/**
 * A piece of content.
 *
 * `engine` says who produced the current draft. A piece whose current draft
 * came from a model cannot reach `published` without `approvedByUserId` being
 * set — enforced in the service, not merely expected of the user interface.
 */
export const contentPieces = pgTable("content_pieces", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  briefId: uuid("brief_id").references(() => contentBriefs.id, { onDelete: "set null" }),
  topicId: uuid("topic_id").references(() => contentTopics.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  slug: text("slug"),
  summary: text("summary"),
  body: text("body").notNull().default(""),
  format: text("format", { enum: CONTENT_FORMATS }).notNull().default("blog_post"),
  state: text("state", { enum: CONTENT_STATES }).notNull().default("idea"),

  /** Who produced the current draft. */
  engine: text("engine", { enum: ["ai", "deterministic", "manual"] }).notNull().default("manual"),
  /**
   * True when the current body is a skeleton produced from the brief rather
   * than written copy. Stored rather than inferred, because the publish gate
   * depends on it and matching a marker string in the body would break the
   * moment someone edited the first line.
   */
  isOutline: text("is_outline").notNull().default("false"),
  /** Measured against the organisation's own writing, 0–100. */
  voiceScore: real("voice_score"),
  /** The findings behind that score, kept so a figure is never bare. */
  reviewFindings: jsonb("review_findings").$type<{
    kind: string;
    severity: "info" | "warning" | "critical";
    title: string;
    detail: string;
    excerpt?: string;
    suggestion?: string;
  }[]>().notNull().default([]),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),

  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  approvedByUserId: uuid("approved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),

  plannedFor: timestamp("planned_for", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  publishedUrl: text("published_url"),

  wordCount: integer("word_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("content_pieces_org_state_idx").on(t.organisationId, t.state),
  index("content_pieces_org_planned_idx").on(t.organisationId, t.plannedFor),
  uniqueIndex("content_pieces_org_slug_idx").on(t.organisationId, t.slug),
]);

/**
 * Every draft, append-only.
 *
 * Kept because "did a model write this?" must stay answerable after a human
 * has edited on top of it. Without the history, one human edit makes an
 * entirely model-written piece indistinguishable from an entirely human one.
 */
export const contentVersions = pgTable("content_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  pieceId: uuid("piece_id").notNull().references(() => contentPieces.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  engine: text("engine", { enum: ["ai", "deterministic", "manual"] }).notNull(),
  isOutline: text("is_outline").notNull().default("false"),
  /** What changed and why, where the author said. */
  note: text("note"),
  voiceScore: real("voice_score"),
  wordCount: integer("word_count").notNull().default(0),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("content_versions_piece_version_idx").on(t.pieceId, t.version)]);

/** Where a piece went. One piece, many places, each with its own address. */
export const contentDistribution = pgTable("content_distribution", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  pieceId: uuid("piece_id").notNull().references(() => contentPieces.id, { onDelete: "cascade" }),
  channel: text("channel", {
    enum: ["website", "linkedin", "email_newsletter", "outbound_sequence", "x", "facebook", "instagram", "youtube", "other"],
  }).notNull(),
  url: text("url"),
  /** Set when the piece was reused inside an outbound campaign. */
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("content_distribution_piece_idx").on(t.pieceId)]);

/**
 * A performance figure, with where it came from.
 *
 * `source` is the point. A number typed in from a provider's dashboard, a
 * number read from an API and a number this platform measured itself are
 * three different things, and the screens refuse to rank pieces across
 * sources or to total figures that were not measured the same way.
 */
export const contentMetrics = pgTable("content_metrics", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  pieceId: uuid("piece_id").notNull().references(() => contentPieces.id, { onDelete: "cascade" }),
  distributionId: uuid("distribution_id").references(() => contentDistribution.id, { onDelete: "cascade" }),
  metric: text("metric", {
    enum: ["views", "unique_visitors", "reads", "shares", "comments", "conversions", "enquiries", "backlinks"],
  }).notNull(),
  value: integer("value").notNull(),
  /** The day the figure covers, so two entries cannot double-count. */
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  source: text("source", { enum: ["entered_by_hand", "provider_api", "measured_here"] }).notNull(),
  providerName: text("provider_name"),
  /**
   * Whether this metric can carry the weight people put on it. Views reported
   * by a social platform are not comparable to visits measured on your own
   * site, and the screens say so rather than averaging them.
   */
  reliability: text("reliability", { enum: ["measured", "reported_by_platform", "estimated"] })
    .notNull()
    .default("reported_by_platform"),
  note: text("note"),
  recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("content_metrics_piece_idx").on(t.pieceId, t.metric),
  uniqueIndex("content_metrics_unique_idx").on(t.pieceId, t.distributionId, t.metric, t.periodStart, t.source),
]);
