/** Sentry in the browser: errors on customers' and shops' phones. Does nothing without a DSN. */
import * as Sentry from "@sentry/nextjs";
import { beforeSend, DATA_COLLECTION, SENTRY_DSN, SENTRY_ENVIRONMENT, TRACES_SAMPLE_RATE } from "@/lib/sentry-options";

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: !!SENTRY_DSN,
  environment: SENTRY_ENVIRONMENT,
  tracesSampleRate: TRACES_SAMPLE_RATE,
  dataCollection: DATA_COLLECTION,
  beforeSend,
  // Send through RYDER's own server (served by serveTunnelIntegration on the server).
  tunnel: true,
  // No session replay: it would record what customers type (names, phone numbers).
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
