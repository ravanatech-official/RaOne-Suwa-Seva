import { NextRequest } from "next/server";
import { z } from "zod";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";

const ReceiptPayload = z.object({
  serial: z.string().min(1).max(48),
  date: z.string().min(1).max(64),
  cashier: z.string().min(1).max(120),
  paymentMethod: z.string().min(1).max(32),
  customerName: z.string().max(120).optional(),
  branchName: z.string().max(120).optional(),
  currency: z.string().max(8).optional(),
  items: z
    .array(
      z.object({
        drugName: z.string().min(1).max(140),
        quantity: z.number().int().positive(),
        price: z.number().int().nonnegative(),
        unit: z.string().min(1).max(24),
      }),
    )
    .min(1)
    .max(100),
  total: z.number().int().nonnegative(),
  paid: z.number().int().nonnegative(),
  discount: z.number().int().nonnegative(),
  balance: z.number().int(),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = ReceiptPayload.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid receipt payload" },
        { status: 400 },
      );
    }

    const bytes = await generateThermalReceiptPdf(parsed.data);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="receipt-${parsed.data.serial}.pdf"`,
      },
    });
  } catch {
    return Response.json({ error: "Failed to render PDF receipt" }, { status: 500 });
  }
}
