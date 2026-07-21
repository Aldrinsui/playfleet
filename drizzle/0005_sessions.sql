CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"status" text DEFAULT 'starting' NOT NULL,
	"browser" text DEFAULT 'chromium' NOT NULL,
	"ws_endpoint" text,
	"name" text,
	"headless" boolean DEFAULT true NOT NULL,
	"idle_ttl_ms" integer DEFAULT 300000 NOT NULL,
	"hard_ttl_ms" integer DEFAULT 1800000 NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"hard_expires_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_tenant_status_idx" ON "sessions" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "sessions_idle_expires_idx" ON "sessions" USING btree ("status","idle_expires_at");--> statement-breakpoint
CREATE INDEX "sessions_hard_expires_idx" ON "sessions" USING btree ("status","hard_expires_at");