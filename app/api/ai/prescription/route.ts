import { Type } from "@google/genai";
import { NextRequest } from "next/server";
import { z } from "zod";
import { validateBase64Image } from "@/lib/ai-sanitizer";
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

const PrescriptionScanSchema = z.object({
  imageBase64: z.string().min(32).max(6_000_000),
  mimeType: z.string().min(5).max(80),
  catalog: z
    .array(
      z.object({
        id: z.string().max(128),
        name: z.string().max(140),
        genericName: z.string().max(140).optional(),
        unit: z.string().max(24),
        available: z.number().int().min(0),
      }),
    )
    .max(150),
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

  const parsed = PrescriptionScanSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid prescription upload payload" },
      { status: 400, headers: HEADERS },
    );
  }

  let imageData: { cleanBase64: string; mimeType: string };
  try {
    imageData = validateBase64Image(parsed.data.imageBase64, parsed.data.mimeType);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid image upload" },
      { status: 400, headers: HEADERS },
    );
  }

  try {
    const ai = getServerGeminiClient();
    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: AI_MODELS.FAST_MULTIMODAL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: imageData.mimeType,
                data: imageData.cleanBase64,
              },
            },
            {
              text:
                "Extract ONLY prescribed medicine names, strengths, quantities, and dosage directions from this prescription image and match against our pharmacy SKU catalog JSON below. " +
                "DO NOT return any patient name, NIC, phone number, address, or doctor identity in the output. " +
                `Mark confidence as "REVIEW" whenever handwriting is unclear or no exact catalog SKU matches.\nCatalog:\n${JSON.stringify(parsed.data.catalog)}`,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          systemInstruction:
            "You are a pharmacy prescription OCR assistant. Prioritize patient safety: never guess ambiguous handwritten medicine names; set confidence to REVIEW instead.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rawText: { type: Type.STRING },
                    matchedDrugId: { type: Type.STRING },
                    matchedDrugName: { type: Type.STRING },
                    quantity: { type: Type.INTEGER },
                    dosageDirections: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                  },
                  required: ["rawText", "quantity", "dosageDirections", "confidence"],
                },
              },
              pharmacistNote: { type: Type.STRING },
            },
            required: ["items", "pharmacistNote"],
          },
        },
      }),
    );

    const ocrResult = JSON.parse((response.text ?? "{}").trim()) as {
      items?: {
        rawText: string;
        matchedDrugId?: string;
        matchedDrugName?: string;
        quantity: number;
        dosageDirections: string;
        confidence: string;
      }[];
      pharmacistNote?: string;
    };

    const validCatalogIds = new Map(parsed.data.catalog.map((c) => [c.id, c]));
    const safeItems = (ocrResult.items ?? []).map((item) => {
      const cat = item.matchedDrugId ? validCatalogIds.get(item.matchedDrugId) : undefined;
      return {
        rawText: item.rawText,
        matchedDrugId: cat?.id ?? "",
        matchedDrugName: cat?.name ?? item.matchedDrugName ?? item.rawText,
        unit: cat?.unit ?? "tabs",
        available: cat?.available ?? 0,
        quantity: Math.max(1, Math.round(item.quantity || 1)),
        dosageDirections: item.dosageDirections || "",
        confidence: cat && item.confidence === "HIGH" ? "HIGH" : "REVIEW",
      };
    });

    return Response.json(
      {
        items: safeItems,
        pharmacistNote:
          ocrResult.pharmacistNote ??
          "Verify extracted medicines and quantities before completing sale.",
        model: AI_MODELS.FAST_MULTIMODAL,
      },
      { headers: HEADERS },
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    return Response.json({ error: mapped.message }, { status: mapped.status, headers: HEADERS });
  }
}
