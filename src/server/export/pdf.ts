/**
 * The booking PDF (§12), A4 landscape, in the layout the owner chose (2026-12-12): page 1 totals, one row per
 * vehicle and status counts; then day by day, every booking of the day in pickup order whatever the vehicle
 * (added 2026-12-12); then every vehicle with its own bookings table and subtotal.
 * Times in IST, 24-hour; amounts in ₹ (Noto Sans, because the PDF's built-in fonts have no ₹ sign).
 *
 * Drawn straight with pdfkit (2026-12-14): every block has a fixed height, pages are planned first
 * (paginate.ts), and each line is drawn at its place. About 4× faster than the React PDF layout engine,
 * so 3 months of a busy shop takes a few seconds (load test, D-59).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { formatPaise } from "@/lib/money";
import { formatPhone, type E164Phone } from "@/lib/phone";
import { formatIstDate, formatIstDateTime, formatIstTime, istDateHourToUtc, istWeekday } from "@/lib/time";
import type { BookingStatus } from "@/server/domain/booking/lifecycle";
import { bookingMoney, counts, type Money, type ReportBooking, type ReportVehicle } from "@/server/domain/export/report";
import type { ShopReport } from "./bookings";
import { paginate, type Block } from "./paginate";

const FONTS = path.join(process.cwd(), "src", "server", "export", "fonts");

/**
 * Noto Sans without its layout tables (GSUB, GPOS, GDEF, kern). With them, every line goes through OpenType
 * shaping, which was most of the PDF's time; our text is Latin, digits and ₹, which need none of it (no ligatures
 * or kerning either). Made once in memory; the font files on disk are unchanged (OFL allows this).
 */
export function withoutLayoutTables(font: Buffer): Buffer {
  const drop = new Set(["GSUB", "GPOS", "GDEF", "kern", "morx", "kerx"]);
  const count = font.readUInt16BE(4);
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 12 + i * 16;
    return { tag: font.toString("latin1", at, at + 4), checksum: font.readUInt32BE(at + 4), offset: font.readUInt32BE(at + 8), length: font.readUInt32BE(at + 12) };
  }).filter((t) => !drop.has(t.tag));
  const n = tables.length;
  const log2 = Math.floor(Math.log2(n));
  const header = Buffer.alloc(12 + n * 16);
  font.copy(header, 0, 0, 4); // sfnt version
  header.writeUInt16BE(n, 4);
  header.writeUInt16BE(2 ** log2 * 16, 6);
  header.writeUInt16BE(log2, 8);
  header.writeUInt16BE(n * 16 - 2 ** log2 * 16, 10);
  const parts: Buffer[] = [header];
  let offset = header.length;
  tables.forEach((t, i) => {
    const at = 12 + i * 16;
    header.write(t.tag, at, "latin1");
    header.writeUInt32BE(t.checksum, at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(t.length, at + 12);
    const padded = Buffer.alloc(Math.ceil(t.length / 4) * 4);
    font.copy(padded, 0, t.offset, t.offset + t.length);
    parts.push(padded);
    offset += padded.length;
  });
  return Buffer.concat(parts);
}

let fonts: { regular: Buffer; bold: Buffer } | undefined;
function pdfFonts() {
  fonts ??= {
    regular: withoutLayoutTables(readFileSync(path.join(FONTS, "NotoSans-Regular.ttf"))),
    bold: withoutLayoutTables(readFileSync(path.join(FONTS, "NotoSans-Bold.ttf"))),
  };
  return fonts;
}

const TEAL = "#0f766e";
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";

/** One table row. Every block on a page is a whole number of these, so pages can be planned (see paginate.ts). */
const U = 15;
/** Units that fit under the page head: (595 − 60 padding − 48 head) / 15 = 32, minus one for safety. */
const PAGE_UNITS = 31;
// A4 landscape, in points.
const PAGE_W = 841.89;
const PAGE_H = 595.28;
const LEFT = 30;
const WIDTH = PAGE_W - 2 * LEFT;
const TOP = 26;
/** Where the first block starts: the head is 38 high plus 10 below it. */
const BODY_TOP = TOP + 48;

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

type Doc = InstanceType<typeof PDFDocument>;
type TextOpts = { width?: number; align?: "left" | "right" | "center"; font?: string; size?: number; color?: string };

/**
 * Width of `text` in points. Text is drawn without kerning or ligatures (features: []), so its width is exactly
 * the sum of its characters' widths: each character is measured once and cached, which keeps long PDFs fast.
 */
const charWidths = new Map<string, number>();
function textWidth(doc: Doc, font: string, size: number, text: string): number {
  let w = 0;
  for (const ch of text) {
    const key = font + ch;
    let cw = charWidths.get(key);
    if (cw === undefined) {
      cw = doc.font(font).fontSize(1000).widthOfString(ch) / 1000;
      charWidths.set(key, cw);
    }
    w += cw;
  }
  return w * size;
}

/** One line of text at (x, y): never wraps; cut with "…" if it doesn't fit `width`. No ligatures, so the text stays searchable. */
function line(doc: Doc, text: string, x: number, y: number, o: TextOpts = {}) {
  const font = o.font ?? "r";
  const size = o.size ?? 8;
  let t = text;
  if (o.width !== undefined && textWidth(doc, font, size, t) > o.width) {
    while (t.length > 1 && textWidth(doc, font, size, `${t}…`) > o.width) t = t.slice(0, -1);
    t = `${t.trimEnd()}…`;
  }
  doc.font(font).fontSize(size).fillColor(o.color ?? INK);
  doc.text(t, x, y, { width: o.width, align: o.align ?? "left", lineBreak: false, features: [] });
}

function drawItem(doc: Doc, item: Item, y: number) {
  switch (item.k) {
    case "cards": {
      const gap = 8;
      const w = (WIDTH - gap * (item.cards.length - 1)) / item.cards.length;
      item.cards.forEach(([label, value], i) => {
        const x = LEFT + i * (w + gap);
        doc.roundedRect(x, y, w, 4 * U - 8, 6).lineWidth(1).strokeColor(LINE).stroke();
        line(doc, label, x + 7, y + 7, { width: w - 14, color: MUTED });
        line(doc, value, x + 7, y + 20, { width: w - 14, font: "b", size: 14 });
      });
      return;
    }
    case "h2":
      line(doc, item.text, LEFT, y + 2 * U - 18, { font: "b", size: 10 });
      return;
    case "part":
      line(doc, item.text, LEFT, y + 2 * U - 20, { font: "b", size: 13, color: TEAL });
      return;
    case "heading": {
      const top = y + 2 * U - 2 - 22;
      doc.rect(LEFT, top, WIDTH, 22).fillColor("#f0fdfa").fill();
      doc.rect(LEFT, top, 3, 22).fillColor(TEAL).fill();
      const detailW = Math.min(textWidth(doc, "r", 8, item.detail) + 2, WIDTH / 2);
      line(doc, item.title, LEFT + 9, top + 5, { font: "b", size: 9, width: WIDTH - detailW - 24 });
      line(doc, item.detail, LEFT + WIDTH - 6 - detailW, top + 6, { width: detailW, color: MUTED, align: "right" });
      return;
    }
    case "row": {
      if (item.look) doc.rect(LEFT, y, WIDTH, U).fillColor(item.look === "th" ? "#f1f5f9" : "#f8fafc").fill();
      doc.moveTo(LEFT, y + U - 0.25).lineTo(LEFT + WIDTH, y + U - 0.25).lineWidth(0.5).strokeColor(LINE).stroke();
      let x = LEFT;
      item.cells.forEach((cell, i) => {
        const col = item.cols[i];
        const w = (WIDTH * col.width) / 100;
        line(doc, cell, x + 4, y + 3, {
          width: w - 8,
          align: col.right ? "right" : "left",
          font: item.look ? "b" : "r",
          color: item.look === "th" ? "#475569" : INK,
        });
        x += w;
      });
      return;
    }
    case "chips": {
      let x = LEFT;
      let top = y;
      for (const chip of item.chips) {
        const w = textWidth(doc, "r", 8, chip) + 12;
        if (x + w > LEFT + WIDTH) {
          x = LEFT;
          top += 20;
        }
        doc.roundedRect(x, top, w, 15, 7.5).lineWidth(1).strokeColor(LINE).stroke();
        line(doc, chip, x + 6, top + 3);
        x += w + 5;
      }
      return;
    }
    case "note":
      doc.font("r").fontSize(8).fillColor(MUTED).text(item.text, LEFT, y + 4, { width: WIDTH, height: 2 * U - 4, features: [] });
      return;
  }
}

/** Renders the booking PDF. Pages come from `planBookingPdf`, so nothing is ever split by the PDF library. */
export function renderBookingPdf(data: ShopReport, generatedAt: Date): Promise<Buffer> {
  const { range } = data;
  const day = (d: string) => formatIstDate(istDateHourToUtc(d, 12));
  const rangeText = range.from === range.to ? day(range.from) : `${day(range.from)} – ${day(range.to)}`;
  const pages = planBookingPdf(data);

  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margin: 0,
    autoFirstPage: false,
    info: { Title: `${data.shopName} bookings ${rangeText}`, Author: "RYDER" },
  });
  const { regular, bold } = pdfFonts();
  doc.registerFont("r", regular);
  doc.registerFont("b", bold);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  pages.forEach((items, p) => {
    doc.addPage({ size: "A4", layout: "landscape", margin: 0 });
    // Head: brand and shop on the left, range and time on the right, teal line under it.
    line(doc, "RYDER", LEFT, TOP, { font: "b", size: 11, color: TEAL });
    line(doc, `${data.shopName} · Bookings`, LEFT, TOP + 13, { font: "b", size: 15, width: WIDTH * 0.62 });
    line(doc, rangeText, LEFT + WIDTH * 0.62, TOP + 10, { width: WIDTH * 0.38, align: "right", color: MUTED });
    line(doc, `Generated ${formatIstDateTime(generatedAt)} IST`, LEFT + WIDTH * 0.62, TOP + 21, { width: WIDTH * 0.38, align: "right", color: MUTED });
    doc.rect(LEFT, TOP + 36, WIDTH, 2).fillColor(TEAL).fill();

    let y = BODY_TOP;
    for (const item of items) {
      drawItem(doc, item, y);
      y += UNITS[item.k] * U;
    }

    const footY = PAGE_H - 14 - 9;
    line(doc, `RYDER · ${data.shopName} · ${rangeText}`, LEFT, footY, { size: 7, color: "#94a3b8", width: WIDTH * 0.7 });
    line(doc, `Page ${p + 1} of ${pages.length}`, LEFT + WIDTH * 0.7, footY, { size: 7, color: "#94a3b8", width: WIDTH * 0.3, align: "right" });
  });
  doc.end();
  return done;
}
