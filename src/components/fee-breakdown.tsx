import { formatPaise } from "@/lib/money";
import { describeDeposit, type Deposit } from "@/server/domain/pricing/deposit";

/** D-05: shown wherever the reservation fee appears. */
export const FEE_FOOTNOTE = "*Reservation fee is set by the rental shop and is deducted from your total rent.";

/** D-63: why the customer pays a little more than the reservation fee online. */
export const PAYMENT_CHARGE_NOTE =
  "Online payment charge: the payment company (Razorpay) keeps a small part of every online payment. This charge covers only that; RYDER and the shop keep none of it. If the booking doesn't go ahead, it comes back to you with the reservation fee.";

/** D-05: the price breakdown with the reservation fee marked * and its footnote. Amounts always come from data. */
export function FeeBreakdown({
  rentPaise,
  reservationFeePaise,
  deposit,
  waitDiscountPaise = 0,
  feeLabel = "Reservation fee (pay now)",
  convenienceFeePaise = 0,
  onlineLabel = "Total to pay online now",
}: {
  rentPaise: number;
  reservationFeePaise: number;
  /** D-42: money or a document, from the vehicle/booking. */
  deposit: Deposit;
  waitDiscountPaise?: number;
  feeLabel?: string;
  /** D-63: online payment charge paid with the fee; shown as its own line with the reason under it. */
  convenienceFeePaise?: number;
  onlineLabel?: string;
}) {
  const balance = rentPaise - reservationFeePaise - waitDiscountPaise;
  return (
    <div className="text-sm">
      <dl className="space-y-1">
        <Line label="Total rent" value={formatPaise(rentPaise)} />
        <Line label={feeLabel} value={`${formatPaise(reservationFeePaise)}*`} strong={convenienceFeePaise === 0} />
        {convenienceFeePaise > 0 && (
          <>
            <Line label="Online payment charge" value={formatPaise(convenienceFeePaise)} />
            <div className="border-t border-neutral-200 pt-1">
              <Line label={onlineLabel} value={formatPaise(reservationFeePaise + convenienceFeePaise)} strong />
            </div>
          </>
        )}
        {waitDiscountPaise > 0 && <Line label="Discount for waiting" value={`−${formatPaise(waitDiscountPaise)}`} />}
        <Line label="Balance (pay at shop)" value={formatPaise(balance)} />
        <Line label="Security deposit (at shop)" value={describeDeposit(deposit)} />
      </dl>
      <p className="mt-2 text-xs text-neutral-500">{FEE_FOOTNOTE}</p>
      {convenienceFeePaise > 0 && <p className="mt-1 text-xs text-neutral-500">{PAYMENT_CHARGE_NOTE}</p>}
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
