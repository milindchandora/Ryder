ALTER TYPE "public"."vehicle_status" ADD VALUE 'SUSPENDED';--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "suspended_reason" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "suspended_reason" text;