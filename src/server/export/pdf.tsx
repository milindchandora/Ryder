/**
 * The booking PDF (§12), A4 landscape, in the layout the owner chose (2026-12-12): page 1 totals, one row per
 * vehicle and status counts; then day by day, every booking of the day in pickup order whatever the vehicle
 * (added 2026-12-12); then every vehicle with its own bookings table and subtotal.
 * Times in IST, 24-hour; amounts in ₹ (Noto Sans, because the PDF's built-in fonts have no ₹ sign).
 */
import path from "node:path";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer, type Styles } from "@react-pdf/renderer";
import { formatPaise } from "@/lib/money";
import { formatPhone, type E164Phone } from "@/lib/phone";
import { formatIstDate, formatIstDateTime, formatIstTime, istDateHourToUtc, istWeekday } from "@/lib/time";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";
import { bookingMoney, counts, type Money, type ReportBooking, type ReportVehicle } from "@/server/domain/export/report";
import type { ShopReport } from "./bookings";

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
const s = StyleSheet.create({
  // No "fi"/"fl" ligatures: they'd make the text layer read "Confrmed", so searching the PDF would miss words.
  page: { fontFamily: "Noto Sans", fontFeatureSettings: { liga: false, clig: false }, fontSize: 8, color: "#0f172a", paddingTop: 26, paddingBottom: 34, paddingHorizontal: 30 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottomWidth: 2, borderBottomColor: TEAL, paddingBottom: 6, marginBottom: 10 },
  brand: { color: TEAL, fontWeight: 700, fontSize: 11 },
  title: { fontSize: 15, fontWeight: 700 },
  muted: { color: "#64748b" },
  cards: { flexDirection: "row", gap: 8, marginBottom: 12 },
  card: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, padding: 7 },
  cardValue: { fontSize: 14, fontWeight: 700, marginTop: 2 },
  h2: { fontSize: 10, fontWeight: 700, marginTop: 6, marginBottom: 4 },
  tr: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#e2e8f0" },
  th: { backgroundColor: "#f1f5f9", color: "#475569", fontWeight: 700 },
  sub: { backgroundColor: "#f8fafc", fontWeight: 700 },
  cell: { paddingVertical: 3, paddingHorizontal: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  chip: { borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 8, paddingVertical: 2, paddingHorizontal: 6 },
  part: { fontSize: 13, fontWeight: 700, color: TEAL, marginBottom: 2 },
  vehicle: { flexDirection: "row", justifyContent: "space-between", backgroundColor: "#f0fdfa", borderLeftWidth: 3, borderLeftColor: TEAL, paddingVertical: 4, paddingHorizontal: 6, marginTop: 10 },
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
function Table({ cols, rows, total }: { cols: Col[]; rows: string[][]; total?: string[] }) {
  const line = (cells: string[], style?: Styles[string], key?: string | number) => (
    <View style={[s.tr, style ?? {}]} key={key} wrap={false}>
      {cells.map((c, i) => (
        <Text key={i} style={[s.cell, { width: `${cols[i].width}%`, textAlign: cols[i].right ? "right" : "left" }]}>
          {c}
        </Text>
      ))}
    </View>
  );
  return (
    <View>
      {line(cols.map((c) => c.title), s.th)}
      {rows.map((r, i) => line(r, undefined, i))}
      {total && line(total, s.sub)}
    </View>
  );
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

export function BookingPdf({ data, generatedAt }: { data: ShopReport; generatedAt: Date }) {
  const { report, range } = data;
  const rangeText =
    range.from === range.to
      ? formatIstDate(istDateHourToUtc(range.from, 12))
      : `${formatIstDate(istDateHourToUtc(range.from, 12))} – ${formatIstDate(istDateHourToUtc(range.to, 12))}`;
  const busy = (p: number | null) => (p === null ? "—" : `${p}%`);
  const vehicleById = new Map(report.sections.map((x) => [x.vehicle.id, x.vehicle]));

  return (
    <Document title={`${data.shopName} bookings ${rangeText}`} author="RYDER">
      <Page size="A4" orientation="landscape" style={s.page}>
        <View style={s.head} fixed>
          <View>
            <Text style={s.brand}>RYDER</Text>
            <Text style={s.title}>{data.shopName} · Bookings</Text>
          </View>
          <Text style={[s.muted, { textAlign: "right" }]}>
            {rangeText}
            {"\n"}Generated {formatIstDateTime(generatedAt)} IST
          </Text>
        </View>

        <View style={s.cards}>
          {[
            ["Bookings served", String(report.counted)],
            ["Total rent", rupees(report.money.rentPaise)],
            ["Fees paid online", rupees(report.money.feePaise)],
            ["Balance at shop", rupees(report.money.balancePaise)],
            ["Late charges", rupees(report.money.latePaise)],
          ].map(([k, v]) => (
            <View key={k} style={s.card}>
              <Text style={s.muted}>{k}</Text>
              <Text style={s.cardValue}>{v}</Text>
            </View>
          ))}
        </View>

        <Text style={s.h2}>By vehicle</Text>
        <Table
          cols={[
            { title: "Vehicle", width: 22 },
            { title: "Number", width: 12 },
            { title: "Bookings", width: 11, right: true },
            { title: "Hours rented", width: 10, right: true },
            { title: "Rent", width: 9, right: true },
            { title: "Fees", width: 9, right: true },
            { title: "Balance", width: 9, right: true },
            { title: "Late", width: 9, right: true },
            { title: "Busy", width: 9, right: true },
          ]}
          rows={report.sections.map((x) => [
            x.vehicle.label,
            x.vehicle.registrationNumber,
            x.bookings.length > x.counted ? `${x.counted} (+${x.bookings.length - x.counted} not served)` : String(x.counted),
            `${x.hours} h`,
            ...moneyCells(x.money),
            busy(x.busyPercent),
          ])}
          total={["All vehicles", "", String(report.counted), `${report.hours} h`, ...moneyCells(report.money), busy(report.busyPercent)]}
        />

        <Text style={s.h2}>Bookings by status</Text>
        {report.statusCounts.length === 0 ? (
          <Text style={s.muted}>No bookings in this range.</Text>
        ) : (
          <View style={s.chips}>
            {report.statusCounts.map((c) => (
              <Text key={c.status} style={s.chip}>
                {STATUS_TEXT[c.status]}: {c.count}
              </Text>
            ))}
          </View>
        )}
        <Text style={[s.muted, { marginTop: 8 }]}>
          Money counts bookings the shop served (confirmed, picked up, completed). Balance is after any wait discount. Busy = hours
          rented ÷ hours the shop was open in this range.
        </Text>

        {report.days.map((d, i) => {
          const noon = istDateHourToUtc(d.date, 12);
          const open = data.hoursByWeekday[istWeekday(noon)];
          return (
            <View key={d.date} break={i === 0}>
              {i === 0 && <Text style={s.part}>Day by day</Text>}
              <View style={s.vehicle} wrap={false} minPresenceAhead={40}>
                <Text style={{ fontWeight: 700, fontSize: 9 }}>
                  {WEEKDAYS[istWeekday(noon)]}, {formatIstDate(noon)}
                </Text>
                <Text style={s.muted}>
                  {open ? `Open ${open}` : "Closed"} · {plural(d.bookings.length, "booking")}
                </Text>
              </View>
              <Table
                cols={DAY_COLS}
                rows={d.bookings.map((b) => dayRow(b, vehicleById.get(b.vehicleId)))}
                total={["Day total", "", "", "", "", `${d.hours} h`, `${d.counted} served`, ...moneyCells(d.money)]}
              />
            </View>
          );
        })}

        {report.sections
          .filter((x) => x.bookings.length > 0)
          .map((x, i) => (
            <View key={x.vehicle.id} break={i === 0}>
              {i === 0 && <Text style={s.part}>Vehicle by vehicle</Text>}
              <View style={s.vehicle} wrap={false}>
                <Text style={{ fontWeight: 700, fontSize: 9 }}>
                  {x.vehicle.label} · {x.vehicle.registrationNumber}
                </Text>
                <Text style={s.muted}>{x.vehicle.terms}</Text>
              </View>
              <Table
                cols={BOOKING_COLS}
                rows={x.bookings.map(bookingRow)}
                total={[plural(x.bookings.length, "booking"), "", "", "", "", `${x.counted} served`, ...moneyCells(x.money)]}
              />
            </View>
          ))}

        <View style={s.foot} fixed>
          <Text>
            RYDER · {data.shopName} · {rangeText}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export function renderBookingPdf(data: ShopReport, generatedAt: Date): Promise<Buffer> {
  return renderToBuffer(<BookingPdf data={data} generatedAt={generatedAt} />);
}
