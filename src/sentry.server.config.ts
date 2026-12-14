/** Sentry on the server (Node.js and edge). Loaded from instrumentation.ts; does nothing without a DSN. */
import * as Sentry from "@sentry/nextjs";
import { beforeSend, DATA_COLLECTION, SENTRY_DSN, SENTRY_ENVIRONMENT, TRACES_SAMPLE_RATE } from "@/lib/sentry-options";

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: !!SENTRY_DSN,
  environment: SENTRY_ENVIRONMENT,
  tracesSampleRate: TRACES_SAMPLE_RATE,
  dataCollection: DATA_COLLECTION,
  beforeSend,
  // Browser reports come to RYDER's own address first (see instrumentation-client.ts); the server forwards them,
  // so the Content Security Policy needs no Sentry domain and ad-blockers can't drop them.
  integrations: [Sentry.serveTunnelIntegration()],
});
