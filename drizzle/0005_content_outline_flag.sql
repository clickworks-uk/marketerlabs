ALTER TABLE "content_pieces" ADD COLUMN "is_outline" text DEFAULT 'false' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_versions" ADD COLUMN "is_outline" text DEFAULT 'false' NOT NULL;