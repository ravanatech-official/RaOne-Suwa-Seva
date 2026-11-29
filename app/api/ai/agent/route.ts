import { Type } from "@google/genai";
import { NextRequest } from "next/server";
import { z } from "zod";
import { auditZeroPiiCompliance, redactPiiText } from "@/lib/ai-sanitizer";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";
import {
  AI_MODELS,
  getServerGeminiClient,
  mapGeminiError,
  ThinkingLevel,
  withGeminiRetry,
} from "@/lib/gemini-server";

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

const AgentRequestSchema = z.object({
  language: z.enum(["en", "si", "ta"]).default("en"),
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
    rolling30DaySalesCount: z.number().int().min(0),
    rolling30DayRevenueCents: z.number().int().min(0),
    outstandingDebtorsCount: z.number().int().min(0),
    outstandingDebtCents: z.number().int().min(0),
    auditChainIntact: z.boolean(),
    shiftVarianceCount: z.number().int().min(0),
    highDiscountSalesCount: z.number().int().min(0),
    topProposals: z
      .array(
        z.object({
          proposalKey: z.string().max(128),
          type: z.string().max(40),
          severity: z.string().max(20),
          title: z.string().max(160),
          summary: z.string().max(800),
          recommendedAction: z.string().max(200),
        }),
      )
      .max(20),
  }),
});

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return Response.json(
      { error: "Authentication required" },
      { status: 401, headers: HEADERS },
    );
  }

  try {
    await verifyFirebaseIdToken(token);
  } catch {
    return Response.json(
      { error: "Invalid or expired authentication token" },
      { status: 401, headers: HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = AgentRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid agent digest payload" },
      { status: 400, headers: HEADERS },
    );
  }

  const sanitizedDigest = {
    ...parsed.data.digest,
    branchName: redactPiiText(parsed.data.digest.branchName, 120),
    topProposals: parsed.data.digest.topProposals.map((p) => ({
      ...p,
      title: redactPiiText(p.title, 160),
      summary: redactPiiText(p.summary, 800),
      recommendedAction: redactPiiText(p.recommendedAction, 200),
    })),
  };

  const piiAudit = auditZeroPiiCompliance(JSON.stringify(sanitizedDigest));
  if (!piiAudit.clean) {
    return Response.json(
      { error: `Zero-PII policy blocked outbound telemetry (${piiAudit.violations.join(", ")})` },
      { status: 400, headers: HEADERS },
    );
  }

  const langLabel =
    parsed.data.language === "si"
      ? "Sinhala (Unicode සිංහල, warm clear wording for pharmacy staff)"
      : parsed.data.language === "ta"
        ? "Tamil (Unicode தமிழ், clear wording for pharmacy staff)"
        : "English (concise, executive clinical operations tone)";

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
                text: `Generate the daily Autonomous Pharmacy Morning Briefing and priority actions in ${langLabel} from this anonymized telemetry JSON:\n${JSON.stringify(sanitizedDigest)}`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          systemInstruction:
            "You are the RaOne Suwa Seva Autonomous Pharmacy Operations Analyst. " +
            "Never invent stock numbers or drug names not present in the telemetry JSON. " +
            "Remind managers that Draft POs and Stock Transfers always require explicit human approval before execution.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              briefingText: { type: Type.STRING },
              topPriorities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              riskStatus: { type: Type.STRING },
            },
            required: ["headline", "briefingText", "topPriorities", "riskStatus"],
          },
        },
      }),
    );

    const parsedJson = JSON.parse((response.text ?? "{}").trim()) as {
      headline?: string;
      briefingText?: string;
      topPriorities?: string[];
      riskStatus?: string;
    };

    return Response.json(
      {
        headline: parsedJson.headline ?? "Autonomous Pharmacy Watch",
        briefingText: parsedJson.briefingText ?? "",
        topPriorities: Array.isArray(parsedJson.topPriorities)
          ? parsedJson.topPriorities.slice(0, 6)
          : [],
        riskStatus: parsedJson.riskStatus ?? "NOMINAL",
        model: AI_MODELS.FAST_MULTIMODAL,
      },
      { headers: HEADERS },
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    return Response.json({ error: mapped.message }, { status: mapped.status, headers: HEADERS });
  }
}
