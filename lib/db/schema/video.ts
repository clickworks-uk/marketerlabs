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
 * Video Studio.
 *
 * The honesty problem here is the word "replicate". Handed a reference video,
 * a tool can measure a handful of things about it — how long the shots are,
 * how loud it is, what shape it is, how fast captions come — and it can apply
 * those to a different piece of footage. It cannot copy the edit, the taste,
 * the music or the reason a particular cut lands. A product that says
 * "replicates your reference" and means the first thing, while the user hears
 * the second, has lied without writing a single false sentence.
 *
 * So `referenceStyles` stores measurements with the method that produced each
 * one, and `notCopied` is a column rather than a disclaimer: the things a
 * reference cannot give you are recorded on the style itself and shown
 * wherever it is used.
 */

export const ASSET_KINDS = ["source", "b_roll", "sound_effect", "reference", "render"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/**
 * An uploaded file.
 *
 * Probe results are nullable and `probeError` exists because a file that
 * could not be read is not a file of zero duration. The audit lesson from
 * elsewhere in this product applies to media too.
 */
export const videoAssets = pgTable("video_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
  kind: text("kind", { enum: ASSET_KINDS }).notNull(),
  filename: text("filename").notNull(),
  /** Where the bytes live: a path under the media root, or a Blob URL. */
  storageKey: text("storage_key").notNull(),
  storageDriver: text("storage_driver", { enum: ["local", "blob"] }).notNull().default("local"),
  mimeType: text("mime_type"),
  bytes: integer("bytes").notNull().default(0),

  /* Measured by ffprobe. Null means not measured, never zero. */
  durationSeconds: real("duration_seconds"),
  width: integer("width"),
  height: integer("height"),
  frameRate: real("frame_rate"),
  videoCodec: text("video_codec"),
  audioCodec: text("audio_codec"),
  hasAudio: text("has_audio", { enum: ["yes", "no", "unknown"] }).notNull().default("unknown"),
  probeError: text("probe_error"),
  probedAt: timestamp("probed_at", { withTimezone: true }),

  uploadedByUserId: uuid("uploaded_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("video_assets_org_kind_idx").on(t.organisationId, t.kind)]);

/**
 * What was measured from a reference, and what was not.
 *
 * Each measurement carries the method that produced it so a reader can judge
 * it. `notCopied` is the important column: it is the list of things people
 * assume a reference gives them and it does not.
 */
export const referenceStyles = pgTable("reference_styles", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  referenceAssetId: uuid("reference_asset_id").references(() => videoAssets.id, { onDelete: "set null" }),
  name: text("name").notNull(),

  /* Measured, nullable where the measurement failed. */
  aspectRatio: text("aspect_ratio"),
  width: integer("width"),
  height: integer("height"),
  frameRate: real("frame_rate"),
  /** Seconds. Total duration over (cuts + 1). */
  averageShotSeconds: real("average_shot_seconds"),
  cutCount: integer("cut_count"),
  /** EBU R128 integrated loudness, LUFS. */
  integratedLufs: real("integrated_lufs"),
  loudnessRange: real("loudness_range"),

  /** Each entry: what, the value, and how it was obtained. */
  measurements: jsonb("measurements").$type<{ what: string; value: string; method: string }[]>()
    .notNull()
    .default([]),
  /** What a reference cannot supply. Shown wherever this style is applied. */
  notCopied: jsonb("not_copied").$type<{ what: string; why: string }[]>().notNull().default([]),
  analysisError: text("analysis_error"),

  /* Chosen, not measured: burned-in captions cannot be read back out. */
  captionFont: text("caption_font").notNull().default("DejaVu Sans"),
  captionSizePx: integer("caption_size_px").notNull().default(28),
  captionColour: text("caption_colour").notNull().default("#FFFFFF"),
  captionOutline: text("caption_outline").notNull().default("#000000"),
  captionPosition: text("caption_position", { enum: ["top", "middle", "bottom"] }).notNull().default("bottom"),
  captionAllCaps: text("caption_all_caps").notNull().default("false"),
  /** Words shown at once. Short bursts are the common social style. */
  captionWordsPerCue: integer("caption_words_per_cue").notNull().default(4),

  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("reference_styles_org_name_idx").on(t.organisationId, t.name)]);

export const VIDEO_PROJECT_STATES = ["draft", "ready", "rendering", "rendered", "failed"] as const;
export type VideoProjectState = (typeof VIDEO_PROJECT_STATES)[number];

/** An edit: one source clip, a style, captions, sound effects and B-roll. */
export const videoProjects = pgTable("video_projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
  contentPieceId: uuid("content_piece_id").references(() => contentPieces.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  sourceAssetId: uuid("source_asset_id").references(() => videoAssets.id, { onDelete: "set null" }),
  styleId: uuid("style_id").references(() => referenceStyles.id, { onDelete: "set null" }),
  state: text("state", { enum: VIDEO_PROJECT_STATES }).notNull().default("draft"),
  /** Where the caption text came from. There is no transcription here. */
  captionSource: text("caption_source", { enum: ["none", "uploaded_subtitles", "typed_script"] })
    .notNull()
    .default("none"),
  notes: text("notes"),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("video_projects_org_state_idx").on(t.organisationId, t.state)]);

/** One caption cue. Times in milliseconds from the start of the edit. */
export const videoCaptions = pgTable("video_captions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => videoProjects.id, { onDelete: "cascade" }),
  ordinal: integer("ordinal").notNull(),
  startMs: integer("start_ms").notNull(),
  endMs: integer("end_ms").notNull(),
  text: text("text").notNull(),
  /** True when the timing was spread over the clip rather than transcribed. */
  timingIsEstimated: text("timing_is_estimated").notNull().default("false"),
}, (t) => [uniqueIndex("video_captions_project_ordinal_idx").on(t.projectId, t.ordinal)]);

/** A sound effect placed at a moment, or B-roll cut in at one. */
export const videoPlacements = pgTable("video_placements", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => videoProjects.id, { onDelete: "cascade" }),
  assetId: uuid("asset_id").notNull().references(() => videoAssets.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["b_roll", "sound_effect"] }).notNull(),
  /** Milliseconds into the source clip. */
  atMs: integer("at_ms").notNull().default(0),
  /** For B-roll: how much of it to use. Null means all of it. */
  durationMs: integer("duration_ms"),
  /** For sound effects, 0–2 where 1 is as supplied. */
  gain: real("gain").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("video_placements_project_idx").on(t.projectId, t.atMs)]);

/**
 * A render.
 *
 * The exact ffmpeg invocation is stored. A render nobody can reproduce is not
 * a render anybody should trust, and when one fails the command is the first
 * thing worth seeing.
 */
export const videoRenders = pgTable("video_renders", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => videoProjects.id, { onDelete: "cascade" }),
  outputAssetId: uuid("output_asset_id").references(() => videoAssets.id, { onDelete: "set null" }),
  state: text("state", { enum: ["running", "succeeded", "failed"] }).notNull().default("running"),
  command: text("command"),
  log: text("log"),
  failureReason: text("failure_reason"),
  /** Measured from the finished file, not predicted. */
  outputDurationSeconds: real("output_duration_seconds"),
  outputLufs: real("output_lufs"),
  elapsedMs: integer("elapsed_ms"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  runByUserId: uuid("run_by_user_id").references(() => users.id, { onDelete: "set null" }),
}, (t) => [index("video_renders_project_idx").on(t.projectId, t.startedAt)]);
