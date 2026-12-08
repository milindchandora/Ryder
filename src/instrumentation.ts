export async function register() {
  // D-38: in development the booking sweeper runs inside the server; in production a cron calls /api/cron/tick.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV !== "production") {
    const { startDevSweeper } = await import("@/server/bookings/run-sweep");
    startDevSweeper();
  }
}
