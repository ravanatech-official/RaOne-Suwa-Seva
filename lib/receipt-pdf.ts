import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatMoney } from "./money";

export interface PrintableReceipt {
  serial: string;
  date: string;
  cashier: string;
  paymentMethod: string;
  customerName?: string;
  branchName?: string;
  currency?: string;
  items: {
    drugName: string;
    quantity: number;
    price: number; // cents
    unit: string;
  }[];
  total: number;
  paid: number;
  discount: number;
  balance: number;
}

export async function generateThermalReceiptPdf(
  receipt: PrintableReceipt,
): Promise<Uint8Array> {
  const W = 226; // ~80mm thermal width
  const margin = 14;
  const lineH = 13;
  const H = 236 + receipt.items.length * lineH;

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([W, H]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const gray = rgb(0.38, 0.42, 0.48);

  let y = H - margin;

  const center = (text: string, f = font, size = 9, color = rgb(0.06, 0.09, 0.16)) => {
    const w = f.widthOfTextAtSize(text, size);
    page.drawText(text, { x: Math.max(margin, (W - w) / 2), y, size, font: f, color });
    y -= size + 4;
  };
  const row = (left: string, right: string, f = font, size = 8) => {
    page.drawText(left, { x: margin, y, size, font: f });
    const rw = f.widthOfTextAtSize(right, size);
    page.drawText(right, { x: W - margin - rw, y, size, font: f });
    y -= lineH;
  };
  const rule = () => {
    page.drawLine({
      start: { x: margin, y: y + 4 },
      end: { x: W - margin, y: y + 4 },
      thickness: 0.5,
      color: gray,
    });
    y -= 8;
  };
  const small = (text: string) => {
    page.drawText(text, { x: margin, y, size: 7, font, color: gray });
    y -= 11;
  };

  center("RAONE SUWA SEVA", bold, 12);
  center(receipt.branchName || "Global Flagship Pharmacy", font, 7.5, gray);
  center("By Ravana Tech · Official Sales Receipt", font, 7, gray);
  y -= 2;
  small(`No:      ${receipt.serial}`);
  small(`Date:    ${receipt.date}`);
  small(`Served:  ${receipt.cashier}`);
  small(`Method:  ${receipt.paymentMethod}`);
  if (receipt.customerName) {
    small(`Patient: ${truncate(receipt.customerName, 26)}`);
  }
  y -= 2;
  rule();

  for (const it of receipt.items) {
    row(
      `${truncate(it.drugName, 21)} x${it.quantity}`,
      formatMoney(it.price * it.quantity, receipt.currency),
    );
  }

  rule();
  row("Total", formatMoney(receipt.total, receipt.currency), bold, 9);
  row("Paid", formatMoney(receipt.paid, receipt.currency));
  if (receipt.discount > 0) {
    row("Discount", formatMoney(receipt.discount, receipt.currency));
  }
  row(
    receipt.balance >= 0 ? "Change" : "Balance due",
    formatMoney(Math.abs(receipt.balance), receipt.currency),
    bold,
    9,
  );
  y -= 6;
  center("Thank you for choosing RaOne Suwa Seva", font, 7, gray);
  center("Ravana Tech Healthcare Systems", font, 6.5, gray);

  return pdf.save();
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "..." : s;
}
