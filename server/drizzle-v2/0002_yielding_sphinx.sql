CREATE TYPE "public"."discovery_candidate_status" AS ENUM('pending_review', 'approved', 'rejected', 'duplicate', 'expired');--> statement-breakpoint
CREATE TYPE "public"."discovery_run_status" AS ENUM('queued', 'running', 'completed', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."discovery_source_type" AS ENUM('api', 'rss', 'manual');--> statement-breakpoint
CREATE TYPE "public"."opportunity_verification_status" AS ENUM('unverified', 'verified');--> statement-breakpoint
CREATE TABLE "opportunity_discovery_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid,
	"triggered_by" uuid,
	"status" "discovery_run_status" DEFAULT 'queued' NOT NULL,
	"discovered_count" integer DEFAULT 0 NOT NULL,
	"imported_count" integer DEFAULT 0 NOT NULL,
	"review_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"error_summary" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "opportunity_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"base_url" text NOT NULL,
	"source_type" "discovery_source_type" NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"access_approved" boolean DEFAULT false NOT NULL,
	"terms_url" text,
	"access_notes" text,
	"poll_interval_minutes" integer DEFAULT 1440 NOT NULL,
	"last_checked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunity_discovery_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"run_id" uuid,
	"external_identifier" varchar(500),
	"canonical_url" text,
	"source_url" text NOT NULL,
	"title" varchar(250),
	"description" text,
	"category" varchar(100),
	"organisation" varchar(200),
	"location" varchar(200),
	"requirements" text[] DEFAULT '{}' NOT NULL,
	"education_requirements" text[] DEFAULT '{}' NOT NULL,
	"eligibility_requirements" text[] DEFAULT '{}' NOT NULL,
	"skills_requirements" text[] DEFAULT '{}' NOT NULL,
	"closing_date" date,
	"official_application_url" text,
	"status" "discovery_candidate_status" DEFAULT 'pending_review' NOT NULL,
	"verification_status" "opportunity_verification_status" DEFAULT 'unverified' NOT NULL,
	"last_checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review_notes" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"opportunity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "source_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "source_external_id" varchar(500);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "canonical_url" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "verification_status" "opportunity_verification_status" DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_runs" ADD CONSTRAINT "opportunity_discovery_runs_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_runs" ADD CONSTRAINT "opportunity_discovery_runs_triggered_by_users_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD CONSTRAINT "opportunity_discovery_candidates_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD CONSTRAINT "opportunity_discovery_candidates_run_id_opportunity_discovery_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."opportunity_discovery_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD CONSTRAINT "opportunity_discovery_candidates_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD CONSTRAINT "opportunity_discovery_candidates_opportunity_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opportunity_discovery_runs_started_idx" ON "opportunity_discovery_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "opportunity_discovery_runs_source_idx" ON "opportunity_discovery_runs" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_sources_base_url_unique_idx" ON "opportunity_sources" USING btree ("base_url");--> statement-breakpoint
CREATE INDEX "opportunity_sources_enabled_idx" ON "opportunity_sources" USING btree ("enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_discovery_candidate_source_external_unique_idx" ON "opportunity_discovery_candidates" USING btree ("source_id","external_identifier") WHERE "opportunity_discovery_candidates"."external_identifier" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_discovery_candidate_canonical_url_unique_idx" ON "opportunity_discovery_candidates" USING btree ("source_id","canonical_url") WHERE "opportunity_discovery_candidates"."canonical_url" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "opportunity_discovery_candidates_review_idx" ON "opportunity_discovery_candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "opportunity_discovery_candidates_source_idx" ON "opportunity_discovery_candidates" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "opportunity_discovery_candidates_run_idx" ON "opportunity_discovery_candidates" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_source_external_unique_idx" ON "opportunities" USING btree ("source_id","source_external_id") WHERE "opportunities"."source_external_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_canonical_url_unique_idx" ON "opportunities" USING btree ("canonical_url") WHERE "opportunities"."canonical_url" IS NOT NULL;