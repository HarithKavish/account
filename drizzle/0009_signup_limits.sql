CREATE TABLE "signup_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"resets_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "signup_limits_resets_at_idx" ON "signup_limits" USING btree ("resets_at");