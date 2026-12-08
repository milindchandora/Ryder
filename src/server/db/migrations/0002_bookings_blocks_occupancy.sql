CREATE TYPE "public"."block_reason" AS ENUM('WALK_IN', 'PHONE', 'WHATSAPP', 'MAINTENANCE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('HOLD', 'PENDING_ACCEPTANCE', 'CONFIRMED', 'ACTIVE', 'COMPLETED', 'EXPIRED', 'DECLINED', 'CANCELLED_BY_PLATFORM');--> statement-breakpoint
CREATE TYPE "public"."occupancy_kind" AS ENUM('BOOKING', 'BLOCK');--> statement-breakpoint
CREATE TABLE "blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"reason" "block_reason" NOT NULL,
	"note" text,
	"created_by_user_id" uuid,
	"removed_at" timestamp with time zone,
	"removed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_range" CHECK ("blocks"."start_at" < "blocks"."end_at")
);
--> statement-breakpoint
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"from_status" "booking_status",
	"to_status" "booking_status" NOT NULL,
	"actor_user_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" "booking_status" NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"hours" integer NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"hourly_price_paise" integer NOT NULL,
	"day_price_paise" integer NOT NULL,
	"rent_paise" integer NOT NULL,
	"reservation_fee_paise" integer NOT NULL,
	"balance_paise" integer NOT NULL,
	"security_deposit_paise" integer NOT NULL,
	"accept_mode" "accept_mode" NOT NULL,
	"buffer_min" integer NOT NULL,
	"late_charge_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_range" CHECK ("bookings"."start_at" < "bookings"."end_at"),
	CONSTRAINT "bookings_money" CHECK ("bookings"."rent_paise" >= "bookings"."reservation_fee_paise" AND "bookings"."balance_paise" = "bookings"."rent_paise" - "bookings"."reservation_fee_paise")
);
--> statement-breakpoint
CREATE TABLE "vehicle_occupancy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"kind" "occupancy_kind" NOT NULL,
	"booking_id" uuid,
	"block_id" uuid,
	"occupied_range" "tstzrange" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"hold_expires_at" timestamp with time zone,
	CONSTRAINT "vehicle_occupancy_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "vehicle_occupancy_block_id_unique" UNIQUE("block_id"),
	CONSTRAINT "occupancy_one_source" CHECK (("vehicle_occupancy"."kind" = 'BOOKING' AND "vehicle_occupancy"."booking_id" IS NOT NULL AND "vehicle_occupancy"."block_id" IS NULL)
          OR ("vehicle_occupancy"."kind" = 'BLOCK' AND "vehicle_occupancy"."block_id" IS NOT NULL AND "vehicle_occupancy"."booking_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_occupancy" ADD CONSTRAINT "vehicle_occupancy_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_occupancy" ADD CONSTRAINT "vehicle_occupancy_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_occupancy" ADD CONSTRAINT "vehicle_occupancy_block_id_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."blocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "blocks_vehicle_idx" ON "blocks" USING btree ("vehicle_id","start_at");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE INDEX "bookings_vehicle_idx" ON "bookings" USING btree ("vehicle_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_business_idx" ON "bookings" USING btree ("business_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_customer_idx" ON "bookings" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "vehicle_occupancy_vehicle_idx" ON "vehicle_occupancy" USING btree ("vehicle_id");