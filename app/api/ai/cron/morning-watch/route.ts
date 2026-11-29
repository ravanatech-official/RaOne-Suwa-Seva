import { timingSafeEqual } from "crypto";
import { Type } from "@google/genai";
import { NextRequest } from "next/server";
import { z } from "zod";
import { redactPiiText } from "@/lib/ai-sanitizer";
import { extractBearerToken } from "@/lib/firebase-auth-verify";
import {
  AI_MODELS,
  getServerGeminiClient,
  mapGeminiError,
  ThinkingLevel,
  withGeminiRetry,
} from "@/lib/gemini-server";
import { assertSafeWebhookUrl } from "@/lib/security-ssrf";

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

const CronMorningWatchSchema = z.object({
  language: z.enum(["en", "si", "ta"]).default("en"),
  webhookUrl: z.string().min(10).max(240).optional(),
  digest: z.object({
    branchName: z.string().min(1).max(120),
    currency: z.string().min(1).max(8),
    totalSkus: z.number().int().min(0),
    outOfStockCount: z.number().int().min(0),
    lowStockCount: z.number().int().min(0),
    expiringBatchCount: z.number().int().min(0),
    expiredBatchCount: z.number().int().min(0),
    todayRevenueCents: z.number().int().min(0),
    todaySalesCount: z.number().int().min(0),
    auditChainIntact: z.boolean(),
    shiftVarianceCount: z.number().int().min(0),
  }),
});

function verifyCronSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return Response.json(
      { error: "Cron authorization token required" },
      { status: 401, headers: HEADERS },
    );
  }

  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return Response.json(
      { error: "CRON_SECRET is not configured on the server" },
      { status: 503, headers: HEADERS },
    );
  }

  if (!verifyCronSecret(token, expectedSecret)) {
    return Response.json(
      { error: "Invalid cron authorization token" },
      { status: 401, headers: HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = CronMorningWatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid cron digest payload" },
      { status: 400, headers: HEADERS },
    );
  }

  let safeWebhook: URL | null = null;
  if (parsed.data.webhookUrl) {
    try {
      safeWebhook = assertSafeWebhookUrl(parsed.data.webhookUrl);
    } catch (err) {
      return Response.json(
        { error: err instanceof Error ? err.message : "Blocked webhook URL" },
        { status: 422, headers: HEADERS },
      );
    }
  }

  const safeDigest = {
    ...parsed.data.digest,
    branchName: redactPiiText(parsed.data.digest.branchName, 120),
  };

  try {
    const ai = getServerGeminiClient();
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: AI_MODELS.FAST_MULTIMODAL,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Create a concise 07:00 AM Cloud Scheduler Morning Watch alert in ${parsed.data.language} for pharmacy owners from this Zero-PII telemetry JSON:\n${JSON.stringify(safeDigest)}`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            "You are the RaOne Suwa Seva Morning Watch scheduler. Summarize critical stockouts, expiring batches, and SHA-256 chain integrity concisely.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              message: { type: Type.STRING },
            },
            required: ["headline", "message"],
          },
        },
      }),
    );

    const payload = JSON.parse((response.text ?? "{}").trim()) as {
      headline?: string;
      message?: string;
    };

    const headline = payload.headline ?? "RaOne Suwa Seva · 07:00 AM Morning Watch";
    const message = payload.message ?? "";

    let webhookDelivered = false;
    if (safeWebhook) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const upstream = await fetch(safeWebhook.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `[${headline}]\n${message}`,
            content: `[${headline}]\n${message}`,
            sentAt: new Date().toISOString(),
          }),
          signal: controller.signal,
        });
        webhookDelivered = upstream.ok;
      } finally {
        clearTimeout(timer);
      }
    }

    return Response.json(
      {
        headline,
        message,
        webhookDelivered,
        model: AI_MODELS.FAST_MULTIMODAL,
      },
      { headers: HEADERS },
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    return Response.json({ error: mapped.message }, { status: mapped.status, headers: HEADERS });
  }
}
