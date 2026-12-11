CREATE TABLE "reference_styles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"reference_asset_id" uuid,
	"name" text NOT NULL,
	"aspect_ratio" text,
	"width" integer,
	"height" integer,
	"frame_rate" real,
	"average_shot_seconds" real,
	"cut_count" integer,
	"integrated_lufs" real,
	"loudness_range" real,
	"measurements" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"not_copied" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analysis_error" text,
	"caption_font" text DEFAULT 'DejaVu Sans' NOT NULL,
	"caption_size_px" integer DEFAULT 28 NOT NULL,
	"caption_colour" text DEFAULT '#FFFFFF' NOT NULL,
	"caption_outline" text DEFAULT '#000000' NOT NULL,
	"caption_position" text DEFAULT 'bottom' NOT NULL,
	"caption_all_caps" text DEFAULT 'false' NOT NULL,
	"caption_words_per_cue" integer DEFAULT 4 NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"client_id" uuid,
	"kind" text NOT NULL,
	"filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"storage_driver" text DEFAULT 'local' NOT NULL,
	"mime_type" text,
	"bytes" integer DEFAULT 0 NOT NULL,
	"duration_seconds" real,
	"width" integer,
	"height" integer,
	"frame_rate" real,
	"video_codec" text,
	"audio_codec" text,
	"has_audio" text DEFAULT 'unknown' NOT NULL,
	"probe_error" text,
	"probed_at" timestamp with time zone,
	"uploaded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_captions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"text" text NOT NULL,
	"timing_is_estimated" text DEFAULT 'false' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at_ms" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"gain" real DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"client_id" uuid,
	"content_piece_id" uuid,
	"name" text NOT NULL,
	"source_asset_id" uuid,
	"style_id" uuid,
	"state" text DEFAULT 'draft' NOT NULL,
	"caption_source" text DEFAULT 'none' NOT NULL,
	"notes" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_renders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"output_asset_id" uuid,
	"state" text DEFAULT 'running' NOT NULL,
	"command" text,
	"log" text,
	"failure_reason" text,
	"output_duration_seconds" real,
	"output_lufs" real,
	"elapsed_ms" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"run_by_user_id" uuid
);
--> statement-breakpoint
ALTER TABLE "reference_styles" ADD CONSTRAINT "reference_styles_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_styles" ADD CONSTRAINT "reference_styles_reference_asset_id_video_assets_id_fk" FOREIGN KEY ("reference_asset_id") REFERENCES "public"."video_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference_styles" ADD CONSTRAINT "reference_styles_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_captions" ADD CONSTRAINT "video_captions_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_captions" ADD CONSTRAINT "video_captions_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_placements" ADD CONSTRAINT "video_placements_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_placements" ADD CONSTRAINT "video_placements_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_placements" ADD CONSTRAINT "video_placements_asset_id_video_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."video_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_content_piece_id_content_pieces_id_fk" FOREIGN KEY ("content_piece_id") REFERENCES "public"."content_pieces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_source_asset_id_video_assets_id_fk" FOREIGN KEY ("source_asset_id") REFERENCES "public"."video_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_style_id_reference_styles_id_fk" FOREIGN KEY ("style_id") REFERENCES "public"."reference_styles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_renders" ADD CONSTRAINT "video_renders_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_renders" ADD CONSTRAINT "video_renders_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_renders" ADD CONSTRAINT "video_renders_output_asset_id_video_assets_id_fk" FOREIGN KEY ("output_asset_id") REFERENCES "public"."video_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_renders" ADD CONSTRAINT "video_renders_run_by_user_id_users_id_fk" FOREIGN KEY ("run_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reference_styles_org_name_idx" ON "reference_styles" USING btree ("organisation_id","name");--> statement-breakpoint
CREATE INDEX "video_assets_org_kind_idx" ON "video_assets" USING btree ("organisation_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "video_captions_project_ordinal_idx" ON "video_captions" USING btree ("project_id","ordinal");--> statement-breakpoint
CREATE INDEX "video_placements_project_idx" ON "video_placements" USING btree ("project_id","at_ms");--> statement-breakpoint
CREATE INDEX "video_projects_org_state_idx" ON "video_projects" USING btree ("organisation_id","state");--> statement-breakpoint
CREATE INDEX "video_renders_project_idx" ON "video_renders" USING btree ("project_id","started_at");