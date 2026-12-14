/**
 * Error monitoring (Sentry, §15), shared by the server and the browser setup.
 *
 * Off unless NEXT_PUBLIC_SENTRY_DSN is set, so development and tests send nothing. Privacy first (§17: never log
 * OTPs, payment details or secrets): no cookies, headers, request bodies, query strings or user details are
 * collected, and any phone number, OTP-like code, Razorpay id or token left in a message is masked before sending.
 */
import type { ErrorEvent } from "@sentry/nextjs";

type Init = NonNullable<Parameters<typeof import("@sentry/nextjs").init>[0]>;

export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

/** Vercel tells us which deployment this is; locally it's "development". */
export const SENTRY_ENVIRONMENT = process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? process.env.NODE_ENV;

/** Share of requests traced for speed (0 = errors only). Errors are always sent. */
export const TRACES_SAMPLE_RATE = Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? "0") || 0;

export const DATA_COLLECTION: Init["dataCollection"] = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
};

const MASKS: [RegExp, string][] = [
  [/\+?91[\s-]?[6-9]\d{9}\b/g, "[phone]"], // Indian mobile with country code
  [/\b[6-9]\d{9}\b/g, "[phone]"], // bare 10-digit mobile
  [/\b(pay|order|rfnd|plan|sub)_[A-Za-z0-9]{6,}\b/g, "$1_[id]"], // Razorpay ids
  [/\brzp_(test|live)_[A-Za-z0-9]+\b/g, "rzp_$1_[key]"],
  [/\b\d{6}\b/g, "[code]"], // OTPs
  [/\b(bearer|token|secret|signature)(["'=:\s]+)[^\s"',;]+/gi, "$1$2[hidden]"],
];

export function scrub(text: string): string {
  return MASKS.reduce((s, [re, to]) => s.replace(re, to), text);
}

/** Masks personal data in every message, exception text, breadcrumb and URL before it leaves RYDER. */
export function beforeSend(event: ErrorEvent): ErrorEvent {
  if (event.message) event.message = scrub(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrub(ex.value);
    // Code lines around each stack frame, and any captured local values.
    for (const f of ex.stacktrace?.frames ?? []) {
      if (f.context_line) f.context_line = scrub(f.context_line);
      if (f.pre_context) f.pre_context = f.pre_context.map(scrub);
      if (f.post_context) f.post_context = f.post_context.map(scrub);
      if (f.vars) f.vars = JSON.parse(scrub(JSON.stringify(f.vars)));
    }
  }
  if (event.extra) event.extra = JSON.parse(scrub(JSON.stringify(event.extra)));
  for (const b of event.breadcrumbs ?? []) {
    if (b.message) b.message = scrub(b.message);
    if (b.data) b.data = JSON.parse(scrub(JSON.stringify(b.data)));
  }
  if (event.request) {
    if (event.request.url) event.request.url = scrub(event.request.url.split("?")[0]);
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  delete event.user;
  return event;
}
