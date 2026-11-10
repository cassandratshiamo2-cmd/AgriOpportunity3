ALTER TABLE "opportunities" ADD COLUMN "opening_date" date;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "funding_benefits" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "application_instructions" text;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "opening_date" date;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "funding_benefits" text;--> statement-breakpoint
ALTER TABLE "opportunity_discovery_candidates" ADD COLUMN "application_instructions" text;