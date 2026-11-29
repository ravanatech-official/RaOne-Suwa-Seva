import crypto from "node:crypto";
import { NextRequest } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from "@/lib/totp";

const TotpActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup") }),
  z.object({
    action: z.literal("verify"),
    secret: z.string().min(16).max(128).regex(/^[A-Z2-7=]+$/i),
    code: z.string().min(6).max(12),
    proof: z.string().min(16).max(128).optional(),
  }),
]);

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString("hex");

function getSigningKey(): string {
  return process.env.TOTP_ENCRYPTION_KEY || process.env.SESSION_SECRET || EPHEMERAL_FALLBACK;
}

function signProof(uid: string, secret: string): string {
  return crypto
    .createHmac("sha256", getSigningKey())
    .update(`${uid}:${secret}`)
    .digest("hex");
}

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return Response.json({ error: "Authentication required" }, { status: 401, headers: HEADERS });
  }

  let caller: { uid: string; email: string };
  try {
    caller = await verifyFirebaseIdToken(token);
  } catch {
    return Response.json(
      { error: "Invalid or expired authentication token" },
      { status: 401, headers: HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = TotpActionSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid 2FA request" },
      { status: 400, headers: HEADERS },
    );
  }

  if (parsed.data.action === "setup") {
    const secret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri({
      secret,
      accountName: caller.email,
      issuer: "RaOne Suwa Seva",
    });
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
      margin: 2,
      width: 220,
      color: { dark: "#041c3c", light: "#ffffff" },
    });
    const proof = signProof(caller.uid, secret);
    return Response.json(
      { secret, otpauthUri, qrDataUrl, proof },
      { headers: HEADERS },
    );
  }

  const { secret, code, proof } = parsed.data;
  if (proof) {
    const expected = signProof(caller.uid, secret);
    const a = Buffer.from(proof);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return Response.json(
        { error: "TOTP enrollment proof mismatch" },
        { status: 403, headers: HEADERS },
      );
    }
  }

  const valid = verifyTotpCode(secret, code);
  if (!valid) {
    return Response.json(
      { valid: false, error: "Invalid or expired 6-digit authenticator code" },
      { status: 400, headers: HEADERS },
    );
  }

  return Response.json(
    { valid: true, verifiedAt: new Date().toISOString() },
    { headers: HEADERS },
  );
}
