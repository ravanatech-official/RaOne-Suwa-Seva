import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";

const VerifySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("sign"),
    serial: z.string().min(1).max(48),
    totalCents: z.number().int().min(0),
    issuedAt: z.string().min(4).max(64),
  }),
  z.object({
    action: z.literal("verify"),
    serial: z.string().min(1).max(48),
    totalCents: z.number().int().min(0),
    issuedAt: z.string().min(4).max(64),
    signature: z.string().min(16).max(128),
  }),
]);

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString("hex");

function getReceiptHmacSecret(): string {
  return process.env.SESSION_SECRET || process.env.TOTP_ENCRYPTION_KEY || EPHEMERAL_FALLBACK;
}

function signReceipt(serial: string, totalCents: number, issuedAt: string): string {
  return crypto
    .createHmac("sha256", getReceiptHmacSecret())
    .update(`${serial}|${totalCents}|${issuedAt}`)
    .digest("hex")
    .slice(0, 32);
}

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (token) {
    try {
      await verifyFirebaseIdToken(token);
    } catch {
      return Response.json(
        { error: "Invalid Firebase authentication token" },
        { status: 401, headers: HEADERS },
      );
    }
  } else {
    const isDemoHeader = req.headers.get("x-raone-demo") === "1";
    if (!isDemoHeader) {
      return Response.json(
        { error: "Authentication or Demo Sandbox header required" },
        { status: 401, headers: HEADERS },
      );
    }
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = VerifySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid receipt verification payload" },
      { status: 400, headers: HEADERS },
    );
  }

  if (parsed.data.action === "sign") {
    const signature = signReceipt(
      parsed.data.serial,
      parsed.data.totalCents,
      parsed.data.issuedAt,
    );
    return Response.json({ signature }, { headers: HEADERS });
  }

  const expected = signReceipt(
    parsed.data.serial,
    parsed.data.totalCents,
    parsed.data.issuedAt,
  );
  const a = Buffer.from(parsed.data.signature);
  const b = Buffer.from(expected);
  const authentic = a.length === b.length && crypto.timingSafeEqual(a, b);
  return Response.json(
    { authentic, serial: parsed.data.serial },
    { headers: HEADERS },
  );
}
