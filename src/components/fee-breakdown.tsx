import { formatPaise } from "@/lib/money";
import { describeDeposit, type Deposit } from "@/server/domain/pricing/deposit";

/** D-05: shown wherever the reservation fee appears. */
export const FEE_FOOTNOTE = "*Reservation fee is set by the rental shop and is deducted from your total rent.";

/** D-05: the price breakdown with the reservation fee marked * and its footnote. Amounts always come from data. */
export function FeeBreakdown({
  rentPaise,
  reservationFeePaise,
  deposit,
  waitDiscountPaise = 0,
  feeLabel = "Reservation fee (pay now)",
}: {
  rentPaise: number;
  reservationFeePaise: number;
  /** D-42: money or a document, from the vehicle/booking. */
  deposit: Deposit;
  waitDiscountPaise?: number;
  feeLabel?: string;
}) {
  const balance = rentPaise - reservationFeePaise - waitDiscountPaise;
  return (
    <div className="text-sm">
      <dl className="space-y-1">
        <Line label="Total rent" value={formatPaise(rentPaise)} />
        <Line label={feeLabel} value={`${formatPaise(reservationFeePaise)}*`} strong />
        {waitDiscountPaise > 0 && <Line label="Discount for waiting" value={`−${formatPaise(waitDiscountPaise)}`} />}
        <Line label="Balance (pay at shop)" value={formatPaise(balance)} />
        <Line label="Security deposit (at shop)" value={describeDeposit(deposit)} />
      </dl>
      <p className="mt-2 text-xs text-neutral-500">{FEE_FOOTNOTE}</p>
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
