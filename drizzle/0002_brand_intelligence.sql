CREATE TABLE "brand_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"website" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"observed_positioning" text,
	"observed_services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observed_claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources_inspected" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"drift_findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"engine" text DEFAULT 'deterministic' NOT NULL,
	"error" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"claim" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"substantiation_type" text DEFAULT 'none' NOT NULL,
	"evidence" text,
	"evidence_url" text,
	"verified_by_user_id" uuid,
	"verified_at" timestamp with time zone,
	"review_by" timestamp with time zone,
	"allowed_in_outreach" boolean DEFAULT false NOT NULL,
	"usage_notes" text,
	"pillar_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_pillars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"lead_line" text,
	"audience" text,
	"position" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"label" text,
	"content" text NOT NULL,
	"voice_score" real,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"engine" text DEFAULT 'deterministic' NOT NULL,
	"reviewed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_voice_profiles" (
	"organisation_id" uuid PRIMARY KEY NOT NULL,
	"axes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"measurements" jsonb,
	"summary" text,
	"preferred_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"avoided_terms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"engine" text DEFAULT 'deterministic' NOT NULL,
	"derived_from_samples" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand_writing_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"label" text NOT NULL,
	"source" text DEFAULT 'other' NOT NULL,
	"body" text NOT NULL,
	"is_exemplar" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"domain" text,
	"positioning" text,
	"positioning_source" text DEFAULT 'stated_by_us' NOT NULL,
	"we_are_stronger_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"they_are_stronger_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"technologies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_profiles" ADD COLUMN "audience" text;--> statement-breakpoint
ALTER TABLE "brand_profiles" ADD COLUMN "boilerplate" text;--> statement-breakpoint
ALTER TABLE "brand_audits" ADD CONSTRAINT "brand_audits_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_claims" ADD CONSTRAINT "brand_claims_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_claims" ADD CONSTRAINT "brand_claims_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_claims" ADD CONSTRAINT "brand_claims_pillar_id_brand_pillars_id_fk" FOREIGN KEY ("pillar_id") REFERENCES "public"."brand_pillars"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_pillars" ADD CONSTRAINT "brand_pillars_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_reviews" ADD CONSTRAINT "brand_reviews_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_reviews" ADD CONSTRAINT "brand_reviews_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_voice_profiles" ADD CONSTRAINT "brand_voice_profiles_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_writing_samples" ADD CONSTRAINT "brand_writing_samples_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitors" ADD CONSTRAINT "competitors_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_audits_org_idx" ON "brand_audits" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "brand_claims_org_status_idx" ON "brand_claims" USING btree ("organisation_id","status");--> statement-breakpoint
CREATE INDEX "brand_pillars_org_idx" ON "brand_pillars" USING btree ("organisation_id","position");--> statement-breakpoint
CREATE INDEX "brand_reviews_org_idx" ON "brand_reviews" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "brand_samples_org_idx" ON "brand_writing_samples" USING btree ("organisation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "competitors_org_name_idx" ON "competitors" USING btree ("organisation_id","name");