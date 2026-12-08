/**
 * Google Maps links for shop locations (D-36).
 * Owners paste their shop's "Share" link from Google Maps; customers get a "Get directions" link.
 * Without a pasted link, directions are built from the written address so every shop has one.
 */

/** Hosts a pasted link may point to. Anything else is refused so we never send customers to another site. */
const MAPS_HOSTS = ["maps.app.goo.gl", "goo.gl", "maps.google.com", "www.google.com", "google.com", "www.google.co.in", "google.co.in"];

/**
 * Validates a pasted Google Maps link. Returns the cleaned https URL, null for an empty input,
 * or "INVALID" for anything that isn't a Google Maps link.
 */
export function normalizeMapsUrl(input: string): string | null | "INVALID" {
  const raw = input.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return "INVALID";
  }
  const host = url.hostname.toLowerCase();
  if (!MAPS_HOSTS.includes(host)) return "INVALID";
  const isShort = host === "maps.app.goo.gl" || (host === "goo.gl" && url.pathname.startsWith("/maps"));
  const isFull = host.includes("google.") && (host.startsWith("maps.") || url.pathname.startsWith("/maps"));
  if (!isShort && !isFull) return "INVALID";
  if (raw.length > 2000) return "INVALID";
  url.protocol = "https:";
  return url.toString();
}

/** The link a customer taps for directions to the shop. */
export function directionsUrl(place: { mapsUrl: string | null; address: string; area: string; city: string }): string {
  if (place.mapsUrl) return place.mapsUrl;
  const destination = `${place.address}, ${place.area}, ${place.city}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}
