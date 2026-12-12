/**
 * D-57: when the shop's share of a reservation fee is released to it. Razorpay Route holds the transfer until
 * the booking's pickup time (`on_hold_until`), so if RYDER cancels before pickup (lock or suspension, §10.5.4)
 * the share is still in Razorpay and the reversal always works. After release it waits in the shop's Razorpay
 * balance until the next settlement, so a cancellation shortly after pickup time is still covered.
 * A booking confirmed after its pickup time has started (staff accepting late) is released at once.
 */
export function payoutHoldUntil(pickupAt: Date, now: Date): Date {
  return pickupAt > now ? pickupAt : now;
}
