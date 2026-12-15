/**
 * Shop locations and "nearest first" (D-71). A shop's position is stored on its branch; a customer's position
 * comes from their own phone (a cookie, never saved by RYDER) and is only used to sort and show distances.
 * Pure: no database or framework code.
 */
import type { OpenStatus } from "./closing";

export type LatLng = { lat: number; lng: number };

/** The cookie on the customer's own phone that holds their rough position ("22.307,73.181"). */
export const CUSTOMER_LOCATION_COOKIE = "ryder_loc";
/** How long the phone keeps it: about one outing. After that RYDER asks again. */
export const CUSTOMER_LOCATION_MAX_AGE_S = 6 * 60 * 60;

/** A shop's stored position, or null when the owner hasn't set one. */
export function shopLocation(lat: number | null, lng: number | null): LatLng | null {
  return lat === null || lng === null ? null : { lat, lng };
}

/** Positions are kept to 5 decimals (about 1 m) for shops; a customer's to 3 (about 100 m), which is enough to sort. */
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

function valid(p: LatLng): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
}

/** What the owner typed (or the phone filled in). Both empty → no location; one alone or out of range → INVALID. */
export function parseLatLng(lat: string, lng: string): LatLng | null | "INVALID" {
  const a = lat.trim();
  const b = lng.trim();
  if (!a && !b) return null;
  if (!/^-?\d{1,3}(\.\d+)?$/.test(a) || !/^-?\d{1,3}(\.\d+)?$/.test(b)) return "INVALID";
  const p = { lat: round(Number(a), 5), lng: round(Number(b), 5) };
  return valid(p) ? p : "INVALID";
}

/**
 * A full Google Maps link often carries the position: `…/@22.3072,73.1812,17z`, `?q=22.30,73.18` or `ll=`.
 * Short share links (maps.app.goo.gl) don't; then the owner uses "Use my current location".
 */
export function coordsFromMapsUrl(url: string | null): LatLng | null {
  if (!url) return null;
  const m = /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(url) ?? /[?&](?:q|ll|query)=(-?\d{1,3}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i.exec(url);
  if (!m) return null;
  const p = { lat: round(Number(m[1]), 5), lng: round(Number(m[2]), 5) };
  return valid(p) ? p : null;
}

/** The customer's cookie, "22.307,73.181". Anything else → null. */
export function parseCustomerLocation(value: string | undefined): LatLng | null {
  const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(value ?? "");
  if (!m) return null;
  const p = { lat: round(Number(m[1]), 3), lng: round(Number(m[2]), 3) };
  return valid(p) ? p : null;
}

export function formatCustomerLocation(p: LatLng): string {
  return `${round(p.lat, 3)},${round(p.lng, 3)}`;
}

/** Straight-line distance in km (haversine). Roads are longer; good enough to sort shops and say "about 2 km". */
export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "400 m", "1.2 km", "12 km". */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(100, Math.round((km * 1000) / 100) * 100)} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

const BAND_KM = 0.5;

export type RankableShop = { name: string; vehicles: number; status: OpenStatus; location: LatLng | null };

/**
 * The order customers see shops in (home rows and the Shops list, D-71). With the customer's location: nearest
 * first; inside each 0.5 km band, a shop open now goes first; shops that haven't set a
 * location come after all the others. (Distances count in 0.5 km bands, so the order is stable.) Without it: open now first, then more vehicles, then name.
 * Returns each shop with its distance (km) or null.
 */
export function rankShops<S extends RankableShop>(shops: S[], from: LatLng | null): (S & { distanceKm: number | null })[] {
  const withDistance = shops.map((s) => ({ ...s, distanceKm: from && s.location ? distanceKm(from, s.location) : null }));
  const fallback = (a: S, b: S) => Number(b.status.open) - Number(a.status.open) || b.vehicles - a.vehicles || a.name.localeCompare(b.name);
  return withDistance.sort((a, b) => {
    if (a.distanceKm === null || b.distanceKm === null) {
      if (a.distanceKm !== b.distanceKm) return a.distanceKm === null ? 1 : -1;
      return fallback(a, b);
    }
    // Distances in 0.5 km bands: inside a band an open shop goes first, then the nearer one.
    const band = Math.floor(a.distanceKm / BAND_KM) - Math.floor(b.distanceKm / BAND_KM);
    return band || Number(b.status.open) - Number(a.status.open) || a.distanceKm - b.distanceKm || fallback(a, b);
  });
}
