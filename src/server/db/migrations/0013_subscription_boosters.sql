ALTER TYPE "public"."subscription_payment_kind" ADD VALUE 'BOOSTER';--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "extra_vehicles" integer;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_extra_positive" CHECK ("subscription_payments"."extra_vehicles" IS NULL OR "subscription_payments"."extra_vehicles" > 0);