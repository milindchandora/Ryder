CREATE TABLE "cancellation_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"amount_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"subscription_payment_id" uuid,
	"paid_at" timestamp with time zone,
	CONSTRAINT "cancellation_fees_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "cancellation_fees_amount_positive" CHECK ("cancellation_fees"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD COLUMN "cancellation_fees_paise" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cancellation_fees" ADD CONSTRAINT "cancellation_fees_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellation_fees" ADD CONSTRAINT "cancellation_fees_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellation_fees" ADD CONSTRAINT "cancellation_fees_subscription_payment_id_subscription_payments_id_fk" FOREIGN KEY ("subscription_payment_id") REFERENCES "public"."subscription_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cancellation_fees_owed_idx" ON "cancellation_fees" USING btree ("business_id","created_at") WHERE "cancellation_fees"."subscription_payment_id" IS NULL;--> statement-breakpoint
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_cancellation_fees" CHECK ("subscription_payments"."cancellation_fees_paise" >= 0 AND "subscription_payments"."cancellation_fees_paise" <= "subscription_payments"."amount_paise");