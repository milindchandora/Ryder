import type { ReactNode } from "react";
import { WEEKDAYS, formatMinutes, type DayHours } from "@/server/domain/shop/opening-hours";

export const inputClass =
  "w-full rounded-lg border border-neutral-300 bg-background px-3 py-2 text-base text-neutral-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/15";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

/** Rupee amount input. Values are sent as rupee strings and converted to paise on the server. */
export function RupeeInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-neutral-500">₹</span>
      <TextInput inputMode="decimal" autoComplete="off" {...props} />
    </div>
  );
}

/** Seven rows of open/close times in 24-hour format (D-13). */
export function OpeningHoursFields({ hours }: { hours?: DayHours[] }) {
  const byDay = new Map((hours ?? []).map((h) => [h.weekday, h]));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">Opening hours (24-hour format)</legend>
      {WEEKDAYS.map(({ day, label }) => {
        const h = byDay.get(day);
        const closed = hours ? !h : false;
        return (
          <div key={day} className="flex flex-wrap items-center gap-2">
            <span className="w-24 text-sm">{label}</span>
            <TextInput
              name={`open_${day}`}
              defaultValue={h ? formatMinutes(h.openMinute) : "08:00"}
              placeholder="08:00"
              className="!w-24"
              aria-label={`${label} opening time`}
            />
            <span className="text-neutral-500">to</span>
            <TextInput
              name={`close_${day}`}
              defaultValue={h ? formatMinutes(h.closeMinute) : "21:00"}
              placeholder="21:00"
              className="!w-24"
              aria-label={`${label} closing time`}
            />
            <label className="flex items-center gap-1 text-sm text-neutral-600">
              <input type="checkbox" name={`closed_${day}`} defaultChecked={closed} /> Closed
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}

export function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border border-neutral-200 p-5">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
