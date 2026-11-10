ALTER TYPE "public"."discovery_source_type" ADD VALUE 'html' BEFORE 'manual';--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "advert_url" text;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "advert_url" text;