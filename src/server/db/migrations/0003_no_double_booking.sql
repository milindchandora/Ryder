-- RYDER_INSTRUCTIONS.md §17: the database itself refuses double bookings.
-- No two ACTIVE occupancy rows (bookings or blocks) for the same vehicle may overlap.
-- Ranges are half-open [start, end), so touching ranges are allowed.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "vehicle_occupancy" ADD CONSTRAINT "vehicle_occupancy_no_overlap"
  EXCLUDE USING gist ("vehicle_id" WITH =, "occupied_range" WITH &&)
  WHERE ("is_active");
--> statement-breakpoint
ALTER TABLE "vehicle_occupancy" ADD CONSTRAINT "occupancy_range_half_open"
  CHECK (lower_inc("occupied_range") AND NOT upper_inc("occupied_range") AND NOT isempty("occupied_range"));
