/**
 * The booking PDF (§12), A4 landscape, in the layout the owner chose (2026-12-12): page 1 totals, one row per
 * vehicle and status counts; then day by day, every booking of the day in pickup order whatever the vehicle
 * (added 2026-12-12); then every vehicle with its own bookings table and subtotal.
 * Times in IST, 24-hour; amounts in ₹ (Noto Sans, because the PDF's built-in fonts have no ₹ sign).
 */
import path from "node:path";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { formatPaise } from "@/lib/money";
import { formatPhone, type E164Phone } from "@/lib/phone";
import { formatIstDate, formatIstDateTime, formatIstTime, istDateHourToUtc, istWeekday } from "@/lib/time";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";
import { bookingMoney, counts, type Money, type ReportBooking, type ReportVehicle } from "@/server/domain/export/report";
import type { ShopReport } from "./bookings";
import { paginate, type Block } from "./paginate";

const FONTS = path.join(process.cwd(), "src", "server", "export", "fonts");
Font.register({
  family: "Noto Sans",
  fonts: [
    { src: path.join(FONTS, "NotoSans-Regular.ttf") },
    { src: path.join(FONTS, "NotoSans-Bold.ttf"), fontWeight: 700 },
  ],
});
Font.registerHyphenationCallback((word) => [word]);

const TEAL = "#0f766e";
/** One table row. Every block on a page is a whole number of these, so pages can be planned (see paginate.ts). */
const U = 15;
/** Units that fit under the page head: (595 − 60 padding − 48 head) / 15 = 32, minus one for safety. */
const PAGE_UNITS = 31;

const s = StyleSheet.create({
  // No "fi"/"fl" ligatures: they'd make the text layer read "Confrmed", so searching the PDF would miss words.
  page: { fontFamily: "Noto Sans", fontFeatureSettings: { liga: false, clig: false }, fontSize: 8, color: "#0f172a", paddingTop: 26, paddingBottom: 34, paddingHorizontal: 30 },
  head: { height: 38, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottomWidth: 2, borderBottomColor: TEAL, paddingBottom: 6, marginBottom: 10 },
  brand: { color: TEAL, fontWeight: 700, fontSize: 11 },
  title: { fontSize: 15, fontWeight: 700 },
  muted: { color: "#64748b" },
  cards: { height: 4 * U - 8, marginBottom: 8, flexDirection: "row", gap: 8 },
  card: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, padding: 7 },
  cardValue: { fontSize: 14, fontWeight: 700, marginTop: 2 },
  h2: { height: 2 * U, justifyContent: "flex-end", paddingBottom: 4 },
  h2Text: { fontSize: 10, fontWeight: 700 },
  tr: { height: U, flexDirection: "row", alignItems: "center", borderBottomWidth: 0.5, borderBottomColor: "#e2e8f0" },
  th: { backgroundColor: "#f1f5f9", color: "#475569", fontWeight: 700 },
  sub: { backgroundColor: "#f8fafc", fontWeight: 700 },
  cell: { paddingHorizontal: 4, maxLines: 1, textOverflow: "ellipsis" },
  chips: { height: 3 * U, flexDirection: "row", flexWrap: "wrap", alignContent: "flex-start", gap: 5 },
  chip: { borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingVertical: 2, paddingHorizontal: 6 },
  note: { height: 2 * U, color: "#64748b", paddingTop: 4 },
  part: { height: 2 * U, justifyContent: "flex-end", paddingBottom: 2 },
  partText: { fontSize: 13, fontWeight: 700, color: TEAL },
  heading: { height: 2 * U, justifyContent: "flex-end", paddingBottom: 2 },
  headingBox: { height: 22, flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: "#f0fdfa", borderLeftWidth: 3, borderLeftColor: TEAL, paddingHorizontal: 6 },
  foot: { position: "absolute", left: 30, right: 30, bottom: 14, flexDirection: "row", justifyContent: "space-between", color: "#94a3b8", fontSize: 7 },
});

export const STATUS_TEXT: Record<BookingStatus, string> = {
  HOLD: "Paying",
  PENDING_ACCEPTANCE: "Waiting for shop",
  CONFIRMED: "Confirmed",
  ACTIVE: "Picked up",
  COMPLETED: "Completed",
  EXPIRED: "Missed (refunded)",
  DECLINED: "Declined (refunded)",
  CANCELLED_BY_PLATFORM: "Cancelled by RYDER (refunded)",
};

type Col = { title: string; width: number; right?: boolean };

/** Everything that can go on a page; each has a fixed height (see `UNITS`). */
type Item =
  | { k: "cards"; cards: [string, string][] }
  | { k: "h2"; text: string }
  | { k: "part"; text: string }
  | { k: "heading"; title: string; detail: string }
  | { k: "row"; cols: Col[]; cells: string[]; look?: "th" | "sub" }
  | { k: "chips"; chips: string[] }
  | { k: "note"; text: string };

const UNITS: Record<Item["k"], number> = { cards: 4, h2: 2, part: 2, heading: 2, row: 1, chips: 3, note: 2 };
const block = (item: Item, extra: Omit<Block<Item>, "units" | "item"> = {}): Block<Item> => ({ units: UNITS[item.k], item, ...extra });

/** A table as blocks: header, rows, total. A page break inside it repeats `heading` (continued) and the header. */
function tableBlocks(cols: Col[], rows: string[][], total: string[] | undefined, heading?: { title: string; detail: string }): Block<Item>[] {
  const th = block({ k: "row", cols, cells: cols.map((c) => c.title), look: "th" });
  const repeat = [...(heading ? [block({ k: "heading", title: `${heading.title} (continued)`, detail: heading.detail })] : []), th];
  return [
    ...(heading ? [block({ k: "heading", ...heading }, { keepWithNext: 2 })] : []),
    { ...th, keepWithNext: 1 },
    ...rows.map((cells) => block({ k: "row", cols, cells }, { repeat })),
    ...(total ? [block({ k: "row", cols, cells: total, look: "sub" }, { repeat })] : []),
  ];
}

function ItemView({ item }: { item: Item }) {
  switch (item.k) {
    case "cards":
      return (
        <View style={s.cards}>
          {item.cards.map(([k, v]) => (
            <View key={k} style={s.card}>
              <Text style={s.muted}>{k}</Text>
              <Text style={s.cardValue}>{v}</Text>
            </View>
          ))}
        </View>
      );
    case "h2":
      return (
        <View style={s.h2}>
          <Text style={s.h2Text}>{item.text}</Text>
        </View>
      );
    case "part":
      return (
        <View style={s.part}>
          <Text style={s.partText}>{item.text}</Text>
        </View>
      );
    case "heading":
      return (
        <View style={s.heading}>
          <View style={s.headingBox}>
            <Text style={{ fontWeight: 700, fontSize: 9 }}>{item.title}</Text>
            <Text style={s.muted}>{item.detail}</Text>
          </View>
        </View>
      );
    case "row":
      return (
        <View style={[s.tr, item.look ? s[item.look] : {}]}>
          {item.cells.map((c, i) => (
            <Text key={i} style={[s.cell, { width: `${item.cols[i].width}%`, textAlign: item.cols[i].right ? "right" : "left" }]}>
              {c}
            </Text>
          ))}
        </View>
      );
    case "chips":
      return (
        <View style={s.chips}>
          {item.chips.map((c) => (
            <Text key={c} style={s.chip}>
              {c}
            </Text>
          ))}
        </View>
      );
    case "note":
      return <Text style={s.note}>{item.text}</Text>;
  }
}

const rupees = (paise: number) => formatPaise(paise);
const moneyCells = (m: Money) => [rupees(m.rentPaise), rupees(m.feePaise), rupees(m.balancePaise), m.latePaise ? rupees(m.latePaise) : "—"];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const BOOKING_COLS: Col[] = [
  { title: "Booking", width: 9 },
  { title: "Customer", width: 14 },
  { title: "Phone", width: 11 },
  { title: "Pickup", width: 13 },
  { title: "Return", width: 13 },
  { title: "Status", width: 14 },
  { title: "Rent", width: 6.5, right: true },
  { title: "Fee paid", width: 6.5, right: true },
  { title: "Balance", width: 6.5, right: true },
  { title: "Late", width: 6.5, right: true },
];

function bookingRow(b: ReportBooking): string[] {
  const m = bookingMoney(b);
  const sameDay = formatIstDate(b.startAt) === formatIstDate(b.endAt);
  return [
    `#${b.id.slice(0, 8).toUpperCase()}`,
    b.customerName ?? "—",
    formatPhone(b.customerPhone as E164Phone),
    formatIstDateTime(b.startAt),
    sameDay ? formatIstTime(b.endAt) : formatIstDateTime(b.endAt),
    STATUS_TEXT[b.status],
    // Bookings the shop didn't serve show their rent in brackets: their fee went back to the customer.
    counts(b) ? rupees(b.rentPaise) : `(${rupees(b.rentPaise)})`,
    ...moneyCells(m).slice(1),
  ];
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const DAY_COLS: Col[] = [
  { title: "Time", width: 10 },
  { title: "Vehicle", width: 15 },
  { title: "Number", width: 9.5 },
  { title: "Customer", width: 11 },
  { title: "Phone", width: 10.5 },
  { title: "Hours", width: 5, right: true },
  { title: "Status", width: 11 },
  { title: "Rent", width: 7, right: true },
  { title: "Fee paid", width: 7, right: true },
  { title: "Balance", width: 7, right: true },
  { title: "Late", width: 7, right: true },
];

function dayRow(b: ReportBooking, vehicle: ReportVehicle | undefined): string[] {
  const sameDay = formatIstDate(b.startAt) === formatIstDate(b.endAt);
  const m = bookingMoney(b);
  return [
    `${formatIstTime(b.startAt)}–${sameDay ? formatIstTime(b.endAt) : formatIstDateTime(b.endAt)}`,
    vehicle?.label ?? "—",
    vehicle?.registrationNumber ?? "—",
    b.customerName ?? "—",
    formatPhone(b.customerPhone as E164Phone),
    `${b.hours} h`,
    STATUS_TEXT[b.status],
    counts(b) ? rupees(b.rentPaise) : `(${rupees(b.rentPaise)})`,
    ...moneyCells(m).slice(1),
  ];
}

const VEHICLE_COLS: Col[] = [
  { title: "Vehicle", width: 22 },
  { title: "Number", width: 12 },
  { title: "Bookings", width: 11, right: true },
  { title: "Hours rented", width: 10, right: true },
  { title: "Rent", width: 9, right: true },
  { title: "Fees", width: 9, right: true },
  { title: "Balance", width: 9, right: true },
  { title: "Late", width: 9, right: true },
  { title: "Busy", width: 9, right: true },
];

/** The PDF's pages, planned before anything is drawn. Exported so tests can check the plan. */
export function planBookingPdf(data: ShopReport): Item[][] {
  const { report } = data;
  const busy = (p: number | null) => (p === null ? "—" : `${p}%`);
  const vehicleById = new Map(report.sections.map((x) => [x.vehicle.id, x.vehicle]));
  const blocks: Block<Item>[] = [
    block({
      k: "cards",
      cards: [
        ["Bookings served", String(report.counted)],
        ["Total rent", rupees(report.money.rentPaise)],
        ["Fees paid online", rupees(report.money.feePaise)],
        ["Balance at shop", rupees(report.money.balancePaise)],
        ["Late charges", rupees(report.money.latePaise)],
      ],
    }),
    block({ k: "h2", text: "By vehicle" }, { keepWithNext: 2 }),
    ...tableBlocks(
      VEHICLE_COLS,
      report.sections.map((x) => [
        x.vehicle.label,
        x.vehicle.registrationNumber,
        x.bookings.length > x.counted ? `${x.counted} (+${x.bookings.length - x.counted} not served)` : String(x.counted),
        `${x.hours} h`,
        ...moneyCells(x.money),
        busy(x.busyPercent),
      ]),
      ["All vehicles", "", String(report.counted), `${report.hours} h`, ...moneyCells(report.money), busy(report.busyPercent)],
    ),
    block({ k: "h2", text: "Bookings by status" }, { keepWithNext: 3 }),
    report.statusCounts.length === 0
      ? block({ k: "note", text: "No bookings in this range." })
      : block({ k: "chips", chips: report.statusCounts.map((c) => `${STATUS_TEXT[c.status]}: ${c.count}`) }),
    block({
      k: "note",
      text:
        "Money counts bookings the shop served (confirmed, picked up, completed). Balance is after any wait discount. Busy = hours rented ÷ hours the shop was open in this range.",
    }),
  ];

  report.days.forEach((d, i) => {
    if (i === 0) blocks.push(block({ k: "part", text: "Day by day" }, { newPage: true, keepWithNext: 4 }));
    const noon = istDateHourToUtc(d.date, 12);
    const open = data.hoursByWeekday[istWeekday(noon)];
    blocks.push(
      ...tableBlocks(
        DAY_COLS,
        d.bookings.map((b) => dayRow(b, vehicleById.get(b.vehicleId))),
        ["Day total", "", "", "", "", `${d.hours} h`, `${d.counted} served`, ...moneyCells(d.money)],
        { title: `${WEEKDAYS[istWeekday(noon)]}, ${formatIstDate(noon)}`, detail: `${open ? `Open ${open}` : "Closed"} · ${plural(d.bookings.length, "booking")}` },
      ),
    );
  });

  report.sections
    .filter((x) => x.bookings.length > 0)
    .forEach((x, i) => {
      if (i === 0) blocks.push(block({ k: "part", text: "Vehicle by vehicle" }, { newPage: true, keepWithNext: 4 }));
      blocks.push(
        ...tableBlocks(BOOKING_COLS, x.bookings.map(bookingRow), [plural(x.bookings.length, "booking"), "", "", "", "", `${x.counted} served`, ...moneyCells(x.money)], {
          title: `${x.vehicle.label} · ${x.vehicle.registrationNumber}`,
          detail: x.vehicle.terms,
        }),
      );
    });

  return paginate(blocks, PAGE_UNITS);
}

export function BookingPdf({ data, generatedAt }: { data: ShopReport; generatedAt: Date }) {
  const { range } = data;
  const rangeText =
    range.from === range.to
      ? formatIstDate(istDateHourToUtc(range.from, 12))
      : `${formatIstDate(istDateHourToUtc(range.from, 12))} – ${formatIstDate(istDateHourToUtc(range.to, 12))}`;
  const pages = planBookingPdf(data);

  // Pages are planned to fit, so the library never splits one (wrap={false}): that keeps big ranges fast.
  return (
    <Document title={`${data.shopName} bookings ${rangeText}`} author="RYDER">
      {pages.map((items, p) => (
        <Page key={p} size="A4" orientation="landscape" style={s.page} wrap={false}>
          <View style={s.head}>
            <View>
              <Text style={s.brand}>RYDER</Text>
              <Text style={s.title}>{data.shopName} · Bookings</Text>
            </View>
            <Text style={[s.muted, { textAlign: "right" }]}>
              {rangeText}
              {"\n"}Generated {formatIstDateTime(generatedAt)} IST
            </Text>
          </View>
          {items.map((item, i) => (
            <ItemView key={i} item={item} />
          ))}
          <View style={s.foot}>
            <Text>
              RYDER · {data.shopName} · {rangeText}
            </Text>
            <Text>
              Page {p + 1} of {pages.length}
            </Text>
          </View>
        </Page>
      ))}
    </Document>
  );
}

export function renderBookingPdf(data: ShopReport, generatedAt: Date): Promise<Buffer> {
  return renderToBuffer(<BookingPdf data={data} generatedAt={generatedAt} />);
}
