/**
 * For errors RYDER catches and recovers from (a retry follows, or the customer sees a message): log them and send
 * them to Sentry, so a problem that keeps happening on the live site is noticed even though nothing crashed.
 * Uncaught errors in pages, actions and routes reach Sentry by themselves (instrumentation.ts). Sentry masks
 * phone numbers, OTPs and payment ids (sentry-options.ts); never put secrets in `what` or `context`.
 */
import * as Sentry from "@sentry/nextjs";

export function reportError(what: string, error?: unknown, context?: Record<string, string | number | boolean | null>) {
  console.error(what, error ?? "");
  Sentry.captureException(error ?? new Error(what), { tags: { where: what }, extra: context });
}
