import { cookies } from "next/headers";
import { CUSTOMER_LOCATION_COOKIE, parseCustomerLocation, type LatLng } from "@/server/domain/shop/location";

/**
 * The customer's rough position from their own phone's cookie (D-71), or null. RYDER never stores it; it is read
 * on each request only to sort shops and show distances. Call inside <Suspense> (it reads a cookie).
 */
export async function customerLocation(): Promise<LatLng | null> {
  return parseCustomerLocation((await cookies()).get(CUSTOMER_LOCATION_COOKIE)?.value);
}
