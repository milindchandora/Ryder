import * as Sentry from "@sentry/nextjs";

export async function register() {
  // Error monitoring (Sentry); does nothing until NEXT_PUBLIC_SENTRY_DSN is set.
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.server.config");
  }
  // D-38: in development the booking sweeper runs inside the server; in production a cron calls /api/cron/tick.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV !== "production") {
    const { startDevSweeper } = await import("@/server/bookings/run-sweep");
    startDevSweeper();
  }
}

/** Errors thrown while rendering pages, running server actions or route handlers go to Sentry. */
export const onRequestError = Sentry.captureRequestError;
