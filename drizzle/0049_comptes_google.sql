CREATE TABLE "comptes_google" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"nom" text,
	"refresh_token" text NOT NULL,
	"scopes" text,
	"connecte_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comptes_google_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "comptes_google" ADD CONSTRAINT "comptes_google_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;