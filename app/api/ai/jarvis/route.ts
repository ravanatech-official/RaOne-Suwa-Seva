import { Type } from "@google/genai";
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  auditZeroPiiCompliance,
  detectPromptInjectionAttempt,
  redactPiiText,
} from "@/lib/ai-sanitizer";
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

const JarvisRequestSchema = z.object({
  query: z.string().min(1).max(800),
  mode: z
    .enum(["command", "clinical", "counseling", "triage", "regimen", "executive_pnl"])
    .default("command"),
  language: z.enum(["en", "si", "ta"]).default("en"),
  allergies: z.array(z.string().max(64)).max(20).optional(),
  cartNames: z.array(z.string().max(140)).max(30).optional(),
  lastReferencedDrugName: z.string().max(140).optional(),
  catalog: z
    .array(
      z.object({
        id: z.string().max(128),
        name: z.string().max(140),
        genericName: z.string().max(140).optional(),
        unit: z.string().max(24),
        priceCents: z.number().int().min(0),
        available: z.number().int().min(0),
        scheduleClass: z.string().max(40).optional(),
      }),
    )
    .max(150),
  summaryContext: z.string().max(1600).optional(),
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

  const parsed = JarvisRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid J.A.R.V.I.S request" },
      { status: 400, headers: HEADERS },
    );
  }

  // Skill 074: Prompt-Injection & AI Jailbreak Shield
  const injection = detectPromptInjectionAttempt(parsed.data.query);
  if (injection.blocked) {
    return Response.json(
      { error: injection.reason || "Blocked by Zero-Trust AI Shield." },
      { status: 400, headers: HEADERS },
    );
  }

  const safeQuery = redactPiiText(parsed.data.query, 800);
  const safeContext = redactPiiText(parsed.data.summaryContext || "", 1600);
  const safeAllergies = (parsed.data.allergies ?? []).map((a) => redactPiiText(a, 64));

  // Skill 075: Zero-PII Leakage Firewall Audit before external inference
  const outboundEnvelope = JSON.stringify({
    mode: parsed.data.mode,
    query: safeQuery,
    patientAllergies: safeAllergies,
    activeCartMedicines: parsed.data.cartNames ?? [],
    lastReferencedDrug: parsed.data.lastReferencedDrugName
      ? redactPiiText(parsed.data.lastReferencedDrugName, 140)
      : undefined,
    pharmacySummary: safeContext,
    catalogSubset: parsed.data.catalog,
  });
  const piiAudit = auditZeroPiiCompliance(outboundEnvelope);
  if (!piiAudit.clean) {
    return Response.json(
      { error: `Zero-PII Firewall blocked request: ${piiAudit.violations.join(", ")}` },
      { status: 400, headers: HEADERS },
    );
  }

  const langInstruction =
    parsed.data.language === "si"
      ? "Respond in crystal-clear Sinhala (Unicode සිංහල) that any patient or pharmacist can immediately understand."
      : parsed.data.language === "ta"
        ? "Respond in crystal-clear Tamil (Unicode தமிழ்) that any patient or pharmacist can immediately understand."
        : "Respond in crisp, helpful plain English.";

  try {
    const ai = getServerGeminiClient();
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: AI_MODELS.FAST_MULTIMODAL,
        contents: [
          {
            role: "user",
            parts: [{ text: outboundEnvelope }],
          },
        ],
        config: {
          thinkingConfig: {
            thinkingLevel:
              parsed.data.mode === "command" ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
          },
          systemInstruction:
            `You are J.A.R.V.I.S, the pharmacy copilot inside RaOne Suwa Seva. ${langInstruction} ` +
            "Available app routes: /dashboard, /pos, /debtors, /compliance, /operations, /drugs, /stock, /orders, /suppliers, /reports, /audit, /staff, /settings, /assistant. " +
            "When user asks to add medicines to POS, ONLY output addToCartItems matching exact `id`, `name`, and `unit` from catalogSubset and cap quantity at `available`. " +
            "Never suggest overriding critical allergies, pregnancy Category D/X locks, or red-flag emergency symptoms without clinician evaluation.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              intent: {
                type: Type.STRING,
                description: "One of ADD_TO_CART, NAVIGATE, REORDER_ADVICE, EXPIRY_CHECK, BRIEFING, CLINICAL_EXPLAIN, COUNSELING, GENERAL",
              },
              replyText: { type: Type.STRING },
              navigatePath: { type: Type.STRING },
              addToCartItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    drugId: { type: Type.STRING },
                    drugName: { type: Type.STRING },
                    qty: { type: Type.INTEGER },
                    unit: { type: Type.STRING },
                  },
                  required: ["drugId", "drugName", "qty", "unit"],
                },
              },
            },
            required: ["intent", "replyText"],
          },
        },
      }),
    );

    const payload = JSON.parse((response.text ?? "{}").trim()) as {
      intent?: string;
      replyText?: string;
      navigatePath?: string;
      addToCartItems?: { drugId: string; drugName: string; qty: number; unit: string }[];
    };

    const allowedIds = new Set(parsed.data.catalog.map((c) => c.id));
    const verifiedCartItems = (payload.addToCartItems ?? []).filter(
      (item) => allowedIds.has(item.drugId) && Number.isFinite(item.qty) && item.qty > 0,
    );

    return Response.json(
      {
        intent: payload.intent ?? "GENERAL",
        replyText: payload.replyText ?? "",
        navigatePath:
          payload.navigatePath && payload.navigatePath.startsWith("/")
            ? payload.navigatePath
            : undefined,
        addToCartItems: verifiedCartItems,
        model: AI_MODELS.FAST_MULTIMODAL,
      },
      { headers: HEADERS },
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    return Response.json({ error: mapped.message }, { status: mapped.status, headers: HEADERS });
  }
}
