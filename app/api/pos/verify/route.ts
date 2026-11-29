import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";

const VerifySaleSchema = z.object({
  items: z
    .array(
      z.object({
        drugId: z.string().min(1).max(128),
        qty: z.number().int().min(1).max(100_000),
        unitPriceCents: z.number().int().min(1).max(1_000_000_000),
      }),
    )
    .min(1)
    .max(100),
  discountCents: z.number().int().min(0).max(1_000_000_000),
  paidCents: z.number().int().min(0).max(1_000_000_000),
  maxDiscountPct: z.number().int().min(0).max(100).optional(),
});

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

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
      { error: "Invalid or expired Firebase token" },
      { status: 401, headers: HEADERS },
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = VerifySaleSchema.safeParse(rawJson);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid POS sale verification request" },
      { status: 400, headers: HEADERS },
    );
  }

  const { items, discountCents, paidCents, maxDiscountPct = 25 } = parsed.data;
  const computedTotal = items.reduce((sum, it) => sum + it.qty * it.unitPriceCents, 0);
  if (discountCents > computedTotal) {
    return Response.json(
      { error: "Discount exceeds computed total" },
      { status: 422, headers: HEADERS },
    );
  }

  const maxAllowedDiscount = Math.floor((computedTotal * maxDiscountPct) / 100);
  if (discountCents > maxAllowedDiscount) {
    return Response.json(
      {
        error: `Discount exceeds configured policy cap of ${maxDiscountPct}% (${maxAllowedDiscount} cents).`,
      },
      { status: 422, headers: HEADERS },
    );
  }

  const balance = paidCents + discountCents - computedTotal;
  const verifiedAt = new Date().toISOString();
  const digest = crypto
    .createHash("sha256")
    .update(`${caller.uid}:${computedTotal}:${discountCents}:${paidCents}:${verifiedAt}`)
    .digest("hex")
    .slice(0, 16);

  return Response.json(
    {
      verified: true,
      verifiedBy: caller.uid,
      verifiedAt,
      computedTotal,
      balance,
      preflightDigest: digest,
    },
    { headers: HEADERS },
  );
}
