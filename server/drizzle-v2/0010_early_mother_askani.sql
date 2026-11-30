CREATE TABLE "notification_dedupe_keys" (
	"user_id" uuid NOT NULL,
	"dedupe_key" varchar(300) NOT NULL,
	CONSTRAINT "notification_dedupe_keys_user_key_unique" UNIQUE("user_id","dedupe_key")
);
--> statement-breakpoint
ALTER TABLE "notification_dedupe_keys" ADD CONSTRAINT "notification_dedupe_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "notification_dedupe_keys" ("user_id", "dedupe_key")
SELECT DISTINCT "user_id", "dedupe_key"
FROM "notifications"
ON CONFLICT DO NOTHING;