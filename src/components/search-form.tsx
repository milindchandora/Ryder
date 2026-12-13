import { BUTTON } from "@/components/styles";
import { inputClass } from "@/components/fields";
import { addIstDays, BOOKING_STEP_MIN, formatIstDate, istDateHourToUtc } from "@/lib/time";
import { formatMinutes } from "@/server/domain/shop/opening-hours";
import { MAX_RETURN_DAYS, type SearchContext } from "@/server/listings/search-context";

/** Every half hour of the day (D-61), as `HH:MM`. */
const TIMES = Array.from({ length: (24 * 60) / BOOKING_STEP_MIN }, (_, i) => formatMinutes(i * BOOKING_STEP_MIN));
const dateLabel = (d: string) => formatIstDate(istDateHourToUtc(d, 12));

/**
 * Pickup today or tomorrow, return day and time, vehicle type (§14). A plain GET form: works without
 * JavaScript and every search has a shareable URL. Two columns on phones, one row on wide screens.
 */
export function SearchForm({ ctx }: { ctx: SearchContext }) {
  return (
    <form action="/search" method="get" className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
      <label className="text-sm font-medium">
        Pickup day
        <select name="day" defaultValue={ctx.day} className={`${inputClass} mt-1`}>
          <option value={ctx.today}>Today, {dateLabel(ctx.today)}</option>
          <option value={ctx.tomorrow}>Tomorrow, {dateLabel(ctx.tomorrow)}</option>
        </select>
      </label>
      <label className="text-sm font-medium">
        Pickup time
        <select name="from" defaultValue={formatMinutes(ctx.from)} className={`${inputClass} mt-1`}>
          {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium">
        Return day
        <select name="until" defaultValue={ctx.until} className={`${inputClass} mt-1`}>
          {Array.from({ length: MAX_RETURN_DAYS + 1 }, (_, i) => addIstDays(ctx.day, i)).map((d) => (
            <option key={d} value={d}>{dateLabel(d)}</option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium">
        Return time
        <select name="to" defaultValue={formatMinutes(ctx.to)} className={`${inputClass} mt-1`}>
          {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      <label className="col-span-2 text-sm font-medium lg:col-span-1">
        Vehicle
        <select name="type" defaultValue={ctx.type ?? ""} className={`${inputClass} mt-1`}>
          <option value="">All vehicles</option>
          {ctx.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <button type="submit" className={`${BUTTON.primary} col-span-2 py-3 text-base lg:col-span-1`}>
        Search {ctx.city.name}
      </button>
    </form>
  );
}
