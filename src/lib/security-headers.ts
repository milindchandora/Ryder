/**
 * Security headers for every response (Phase 8). Set in next.config.ts, so pages can still be cached (no nonces).
 *
 * The Content Security Policy lets the browser load scripts, frames and data only from RYDER itself and
 * Razorpay (its payment window, D-39/D-48). Inline scripts stay allowed: Next.js and our theme script
 * (D-46) need them without nonces, and React escapes everything we render. `frame-ancestors 'none'` stops other
 * sites from showing RYDER inside a frame (clickjacking). Razorpay's redirect mode (cards/netbanking on phones)
 * posts a form to Razorpay, so `form-action` allows it. Images may also come from Cloudinary (vehicle photos, D-74). Development adds what Next.js's dev tools need.
 */
const RAZORPAY = "https://*.razorpay.com";

export function securityHeaders(isDev: boolean): { key: string; value: string }[] {
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' ${RAZORPAY}${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Vehicle photos are served by Cloudinary (D-74).
    `img-src 'self' data: blob: ${RAZORPAY} https://res.cloudinary.com`,
    "font-src 'self' data:",
    `connect-src 'self' ${RAZORPAY}${isDev ? " ws: wss:" : ""}`,
    `frame-src ${RAZORPAY}`,
    `form-action 'self' ${RAZORPAY}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    // Phones test the dev server over plain http on Wi-Fi; only production forces https.
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  return [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // RYDER uses no camera, microphone or location; payment is allowed for Razorpay's window.
    { key: "Permissions-Policy", value: `camera=(), microphone=(), geolocation=(self), payment=(self "${RAZORPAY.replace("*.", "api.")}")` },
    ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]),
  ];
}
