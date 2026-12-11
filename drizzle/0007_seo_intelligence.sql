CREATE TABLE "seo_crawls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text DEFAULT 'completed' NOT NULL,
	"outcome_detail" text,
	"pages_fetched" integer DEFAULT 0 NOT NULL,
	"pages_requested" integer DEFAULT 0 NOT NULL,
	"disallowed_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skipped_by_robots" integer DEFAULT 0 NOT NULL,
	"run_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "seo_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"crawl_id" uuid NOT NULL,
	"page_id" uuid,
	"kind" text NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"measured" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seo_keywords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"site_id" uuid,
	"client_id" uuid,
	"term" text NOT NULL,
	"intent" text DEFAULT 'unknown' NOT NULL,
	"target_url" text,
	"target_content_piece_id" uuid,
	"search_volume" integer,
	"difficulty" real,
	"cost_per_click" integer,
	"volume_source" text,
	"volume_retrieved_at" timestamp with time zone,
	"market" text DEFAULT 'GB' NOT NULL,
	"is_active" text DEFAULT 'true' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seo_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"crawl_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"url" text NOT NULL,
	"status" integer,
	"fetch_error" text,
	"redirected_to" text,
	"title" text,
	"title_length" integer,
	"meta_description" text,
	"meta_description_length" integer,
	"h1s" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"canonical" text,
	"robots_meta" text,
	"word_count" integer,
	"images_without_alt" integer,
	"image_count" integer,
	"internal_links" integer,
	"external_links" integer,
	"bytes" integer,
	"elapsed_ms" integer,
	"content_piece_id" uuid,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seo_rankings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"keyword_id" uuid NOT NULL,
	"position" integer,
	"url" text,
	"checked_on" timestamp with time zone NOT NULL,
	"provider" text NOT NULL,
	"device" text DEFAULT 'desktop' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seo_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"client_id" uuid,
	"origin" text NOT NULL,
	"label" text,
	"is_primary" text DEFAULT 'false' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "seo_crawls" ADD CONSTRAINT "seo_crawls_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_crawls" ADD CONSTRAINT "seo_crawls_site_id_seo_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."seo_sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_crawls" ADD CONSTRAINT "seo_crawls_run_by_user_id_users_id_fk" FOREIGN KEY ("run_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_issues" ADD CONSTRAINT "seo_issues_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_issues" ADD CONSTRAINT "seo_issues_crawl_id_seo_crawls_id_fk" FOREIGN KEY ("crawl_id") REFERENCES "public"."seo_crawls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_issues" ADD CONSTRAINT "seo_issues_page_id_seo_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."seo_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_keywords" ADD CONSTRAINT "seo_keywords_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_keywords" ADD CONSTRAINT "seo_keywords_site_id_seo_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."seo_sites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_keywords" ADD CONSTRAINT "seo_keywords_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_keywords" ADD CONSTRAINT "seo_keywords_target_content_piece_id_content_pieces_id_fk" FOREIGN KEY ("target_content_piece_id") REFERENCES "public"."content_pieces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_pages" ADD CONSTRAINT "seo_pages_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_pages" ADD CONSTRAINT "seo_pages_crawl_id_seo_crawls_id_fk" FOREIGN KEY ("crawl_id") REFERENCES "public"."seo_crawls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_pages" ADD CONSTRAINT "seo_pages_site_id_seo_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."seo_sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_pages" ADD CONSTRAINT "seo_pages_content_piece_id_content_pieces_id_fk" FOREIGN KEY ("content_piece_id") REFERENCES "public"."content_pieces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_rankings" ADD CONSTRAINT "seo_rankings_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_rankings" ADD CONSTRAINT "seo_rankings_keyword_id_seo_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "public"."seo_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_sites" ADD CONSTRAINT "seo_sites_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seo_sites" ADD CONSTRAINT "seo_sites_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seo_crawls_site_idx" ON "seo_crawls" USING btree ("site_id","started_at");--> statement-breakpoint
CREATE INDEX "seo_issues_crawl_idx" ON "seo_issues" USING btree ("crawl_id","severity");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_keywords_org_term_market_idx" ON "seo_keywords" USING btree ("organisation_id","term","market");--> statement-breakpoint
CREATE INDEX "seo_pages_crawl_idx" ON "seo_pages" USING btree ("crawl_id");--> statement-breakpoint
CREATE INDEX "seo_pages_site_idx" ON "seo_pages" USING btree ("site_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_rankings_unique_idx" ON "seo_rankings" USING btree ("keyword_id","checked_on","device","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_sites_org_origin_idx" ON "seo_sites" USING btree ("organisation_id","origin");