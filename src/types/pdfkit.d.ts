/** The small part of pdfkit the booking PDF uses (src/server/export/pdf.ts). pdfkit ships no types. */
declare module "pdfkit" {
  type TextOptions = { width?: number; height?: number; align?: "left" | "right" | "center"; lineBreak?: boolean; features?: string[] };
  type PageOptions = { size?: string; layout?: "portrait" | "landscape"; margin?: number };
  class PDFDocument {
    constructor(options?: PageOptions & { autoFirstPage?: boolean; info?: { Title?: string; Author?: string } });
    addPage(options?: PageOptions): this;
    registerFont(name: string, src: string | Buffer): this;
    font(name: string): this;
    fontSize(size: number): this;
    fillColor(color: string): this;
    strokeColor(color: string): this;
    lineWidth(width: number): this;
    text(text: string, x: number, y: number, options?: TextOptions): this;
    widthOfString(text: string): number;
    rect(x: number, y: number, w: number, h: number): this;
    roundedRect(x: number, y: number, w: number, h: number, r: number): this;
    moveTo(x: number, y: number): this;
    lineTo(x: number, y: number): this;
    fill(): this;
    stroke(): this;
    end(): void;
    on(event: "data", listener: (chunk: Buffer) => void): this;
    on(event: "end", listener: () => void): this;
    on(event: "error", listener: (e: Error) => void): this;
  }
  export default PDFDocument;
}
