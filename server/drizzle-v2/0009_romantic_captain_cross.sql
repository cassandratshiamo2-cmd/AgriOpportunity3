ALTER TABLE "profiles" ADD COLUMN "qualification" varchar(200);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "study_status" varchar(100);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "year_of_study" integer;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "expected_graduation_year" integer;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "opportunity_categories" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "preferred_provinces" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "career_goals" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "deadline_alerts_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "match_notifications_enabled" boolean DEFAULT true NOT NULL;