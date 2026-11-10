ALTER TYPE "discovery_candidate_status" ADD VALUE 'auto_published';--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "publisher_name" varchar(200);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "permission_scope" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "permission_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "source_withdrawn" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "decision_outcome" varchar(20);--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "decision_reason_codes" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "decision_at" timestamp with time zone;
