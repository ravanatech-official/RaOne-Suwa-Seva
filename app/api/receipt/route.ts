import { NextRequest } from "next/server";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";
import { ReceiptPayloadSchema } from "@/lib/receipt-validation";
import { generateThermalReceiptPdf } from "@/lib/receipt-pdf";

const MAX_BODY_BYTES = 65_536;

const BASE_SECURITY_HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return Response.json(
      { error: "Authentication required" },
      { status: 401, headers: BASE_SECURITY_HEADERS },
    );
  }

  try {
    await verifyFirebaseIdToken(token);
  } catch {
    return Response.json(
      { error: "Invalid or unverified authentication token" },
      { status: 401, headers: BASE_SECURITY_HEADERS },
    );
  }

  try {
    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return Response.json(
        { error: "Receipt payload too large" },
        { status: 413, headers: BASE_SECURITY_HEADERS },
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return Response.json(
        { error: "Malformed JSON payload" },
        { status: 400, headers: BASE_SECURITY_HEADERS },
      );
    }

    const parsed = ReceiptPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid receipt payload" },
        { status: 400, headers: BASE_SECURITY_HEADERS },
      );
    }

    const bytes = await generateThermalReceiptPdf(parsed.data);
    return new Response(Buffer.from(bytes), {
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="receipt-${parsed.data.serial}.pdf"`,
      },
    });
  } catch {
    return Response.json(
      { error: "Failed to render PDF receipt" },
      { status: 500, headers: BASE_SECURITY_HEADERS },
    );
  }
}
