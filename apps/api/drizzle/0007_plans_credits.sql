CREATE TYPE "public"."credit_purchase_status" AS ENUM('created', 'paid', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "credit_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text DEFAULT 'razorpay' NOT NULL,
	"provider_link_id" text NOT NULL,
	"prompts" integer NOT NULL,
	"amount_paise" integer NOT NULL,
	"status" "credit_purchase_status" DEFAULT 'created' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "credit_purchases_provider_link_id_unique" UNIQUE("provider_link_id")
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "monthly_prompts" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "trial_prompts" integer;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "paid_with" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "prompt_credits" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_purchases" ADD CONSTRAINT "credit_purchases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_purchases_user_idx" ON "credit_purchases" USING btree ("user_id");