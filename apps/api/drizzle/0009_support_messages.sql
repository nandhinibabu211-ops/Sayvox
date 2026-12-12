CREATE TYPE "public"."support_status" AS ENUM('new', 'seen', 'done');--> statement-breakpoint
CREATE TYPE "public"."support_type" AS ENUM('problem', 'feature');--> statement-breakpoint
CREATE TABLE "support_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" "support_type" NOT NULL,
	"message" text NOT NULL,
	"app_version" text NOT NULL,
	"platform" text NOT NULL,
	"os_version" text,
	"device" text,
	"last_problem" text,
	"status" "support_status" DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_messages_created_idx" ON "support_messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "support_messages_user_idx" ON "support_messages" USING btree ("user_id");