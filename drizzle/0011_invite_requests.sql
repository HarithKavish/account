CREATE TABLE "invite_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"message" text NOT NULL,
	"return_to" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"email_error" text,
	"token_hash" text,
	"token_expires_at" timestamp with time zone,
	CONSTRAINT "invite_requests_email_unique" UNIQUE("email"),
	CONSTRAINT "invite_requests_token_hash_unique" UNIQUE("token_hash")
);
