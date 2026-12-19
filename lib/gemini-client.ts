/**
 * Optional BYOK (bring-your-own-key) Gemini, called directly from the browser.
 *
 * Zero-cost design: cloud AI is OFF by default and the local engines
 * (lib/agent-engine.ts, jarvis skills, clinical safety) are the default path —
 * POS must never block on AI. A pharmacy owner may paste their OWN Gemini API
 * key in Settings; it is stored on this device only (sessionStorage by
 * default, localStorage only with the explicit "remember on this device"
 * opt-in), never in Firestore, never in the repo, never NEXT_PUBLIC_*.
 * The owner's key means the owner's quota/billing and data-use terms.
 *
 * Every helper returns a typed result instead of throwing for the
 * not-configured case: { ok: false, unavailable: true } means "cloud AI not
 * configured — use the local fallback", { ok: false, unavailable: false }
 * means the request was attempted and failed.
 */
import {
  auditZeroPiiCompliance,
  detectPromptInjectionAttempt,
  redactPiiText,
  validateBase64Audio,
  validateBase64Image,
  type SanitizedCatalogItem,
  type SanitizedTelemetryDigest,
} from "./ai-sanitizer";
import type { AiLanguage } from "./pharmacy-types";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
// NOTE: the previous server client referenced gemini-4-hydrogen /
// gemini-3.5-transcribe / gemini-3.8-flash-lite-tts, whose existence on an
// owner's key was never verified. The model ID is therefore configurable in
// Settings with the sane default above; a 404 surfaces as a typed failure.

const KEY_STORAGE = "suwa-seva:gemini-byok-key";
const MODEL_STORAGE = "suwa-seva:gemini-byok-model";
const REMEMBER_STORAGE = "suwa-seva:gemini-byok-remember";

function storage(kind: "session" | "local"): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function getGeminiApiKey(): string | null {
  const key =
    storage("session")?.getItem(KEY_STORAGE) ??
    storage("local")?.getItem(KEY_STORAGE);
  return key?.trim() ? key.trim() : null;
}

export function isGeminiConfigured(): boolean {
  return getGeminiApiKey() !== null;
}

export function isGeminiKeyRemembered(): boolean {
  return storage("local")?.getItem(REMEMBER_STORAGE) === "1";
}

export function getGeminiModel(): string {
  const model =
    storage("session")?.getItem(MODEL_STORAGE) ??
    storage("local")?.getItem(MODEL_STORAGE);
  return model?.trim() ? model.trim() : DEFAULT_GEMINI_MODEL;
}

/** Save (or clear, with an empty key) the owner key + model on this device. */
export function saveGeminiSettings(params: {
  apiKey: string;
  model?: string;
  rememberOnDevice: boolean;
}): void {
  const session = storage("session");
  const local = storage("local");
  const key = params.apiKey.trim();
  const model = (params.model ?? "").trim();
  // Always clear both stores first so a key never lingers in the other one.
  session?.removeItem(KEY_STORAGE);
  local?.removeItem(KEY_STORAGE);
  session?.removeItem(MODEL_STORAGE);
  local?.removeItem(MODEL_STORAGE);
  local?.removeItem(REMEMBER_STORAGE);
  if (!key) return;
  const target = params.rememberOnDevice ? local : session;
  target?.setItem(KEY_STORAGE, key);
  if (model) target?.setItem(MODEL_STORAGE, model);
  if (params.rememberOnDevice) local?.setItem(REMEMBER_STORAGE, "1");
}

export function clearGeminiSettings(): void {
  saveGeminiSettings({ apiKey: "", rememberOnDevice: false });
}

export type GeminiResult<T> =
  | { ok: true; data: T; model: string }
  | { ok: false; unavailable: true; reason: string }
  | { ok: false; unavailable: false; reason: string };

const UNAVAILABLE: GeminiResult<never> = {
  ok: false,
  unavailable: true,
  reason:
    "Cloud AI is not configured. Add the pharmacy owner's own Gemini API key in Settings, or keep using the built-in local engines.",
};

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

interface GenerateParams {
  systemInstruction: string;
  parts: GeminiPart[];
  /** REST responseSchema (uppercase OpenAPI-style types), optional. */
  responseSchema?: Record<string, unknown>;
  json?: boolean;
}

async function generateGeminiText(
  params: GenerateParams,
): Promise<GeminiResult<string>> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return UNAVAILABLE;
  const model = getGeminiModel();

  let lastReason = "Gemini request failed.";
  // One retry on transient 429/503, mirroring the old server helper.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            // Header, not ?key=, so the key stays out of URLs/logs.
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: params.systemInstruction }] },
            contents: [{ role: "user", parts: params.parts }],
            generationConfig: params.json
              ? {
                  responseMimeType: "application/json",
                  ...(params.responseSchema
                    ? { responseSchema: params.responseSchema }
                    : {}),
                }
              : undefined,
          }),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string; status?: string };
        };
        const detail = body.error?.message ?? res.statusText;
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          return {
            ok: false,
            unavailable: false,
            reason: `Gemini API key was rejected (${res.status}). Check the key in Settings. ${detail}`,
          };
        }
        if (res.status === 404) {
          return {
            ok: false,
            unavailable: false,
            reason: `Gemini model "${model}" was not found for this key. Change the model ID in Settings. ${detail}`,
          };
        }
        lastReason =
          res.status === 429
            ? "Gemini rate limit reached on the owner's key. Retry in a few seconds."
            : `Gemini request failed (${res.status}). ${detail}`;
        if ((res.status === 429 || res.status === 503) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 450 * attempt));
          continue;
        }
        return { ok: false, unavailable: false, reason: lastReason };
      }
      const data = (await res.json().catch(() => ({}))) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("")
        .trim();
      if (!text) {
        return {
          ok: false,
          unavailable: false,
          reason: "Gemini returned an empty response.",
        };
      }
      return { ok: true, data: text, model };
    } catch (err) {
      lastReason =
        err instanceof Error ? err.message : "Network error reaching Gemini.";
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 450 * attempt));
        continue;
      }
    }
  }
  return { ok: false, unavailable: false, reason: lastReason };
}

async function generateGeminiJson<T>(
  params: GenerateParams,
): Promise<GeminiResult<T>> {
  const result = await generateGeminiText({ ...params, json: true });
  if (!result.ok) return result;
  try {
    return { ok: true, data: JSON.parse(result.data) as T, model: result.model };
  } catch {
    return {
      ok: false,
      unavailable: false,
      reason: "Gemini returned malformed JSON.",
    };
  }
}

function langInstruction(language: AiLanguage): string {
  return language === "si"
    ? "Respond in crystal-clear Sinhala (Unicode සිංහල) that any patient or pharmacist can immediately understand."
    : language === "ta"
      ? "Respond in crystal-clear Tamil (Unicode தமிழ்) that any patient or pharmacist can immediately understand."
      : "Respond in crisp, helpful plain English.";
}

/* ---------------- Morning briefing / agent digest ---------------- */

export interface GeminiBriefing {
  headline: string;
  briefingText: string;
  topPriorities: string[];
  riskStatus: string;
}

export async function generateGeminiBriefing(params: {
  language: AiLanguage;
  digest: SanitizedTelemetryDigest;
}): Promise<GeminiResult<GeminiBriefing>> {
  if (!isGeminiConfigured()) return UNAVAILABLE;
  const sanitizedDigest = {
    ...params.digest,
    branchName: redactPiiText(params.digest.branchName, 120),
    topProposals: params.digest.topProposals.map((p) => ({
      ...p,
      title: redactPiiText(p.title, 160),
      summary: redactPiiText(p.summary, 800),
      recommendedAction: redactPiiText(p.recommendedAction, 200),
    })),
  };
  const piiAudit = auditZeroPiiCompliance(JSON.stringify(sanitizedDigest));
  if (!piiAudit.clean) {
    return {
      ok: false,
      unavailable: false,
      reason: `Zero-PII policy blocked outbound telemetry (${piiAudit.violations.join(", ")})`,
    };
  }
  const langLabel =
    params.language === "si"
      ? "Sinhala (Unicode සිංහල, warm clear wording for pharmacy staff)"
      : params.language === "ta"
        ? "Tamil (Unicode தமிழ், clear wording for pharmacy staff)"
        : "English (concise, executive clinical operations tone)";
  const result = await generateGeminiJson<Partial<GeminiBriefing>>({
    systemInstruction:
      "You are the RaOne Suwa Seva Autonomous Pharmacy Operations Analyst. " +
      "Never invent stock numbers or drug names not present in the telemetry JSON. " +
      "Remind managers that Draft POs and Stock Transfers always require explicit human approval before execution.",
    parts: [
      {
        text: `Generate the daily Autonomous Pharmacy Morning Briefing and priority actions in ${langLabel} from this anonymized telemetry JSON:\n${JSON.stringify(sanitizedDigest)}`,
      },
    ],
    responseSchema: {
      type: "OBJECT",
      properties: {
        headline: { type: "STRING" },
        briefingText: { type: "STRING" },
        topPriorities: { type: "ARRAY", items: { type: "STRING" } },
        riskStatus: { type: "STRING" },
      },
      required: ["headline", "briefingText", "topPriorities", "riskStatus"],
    },
  });
  if (!result.ok) return result;
  return {
    ok: true,
    model: result.model,
    data: {
      headline: result.data.headline ?? "Autonomous Pharmacy Watch",
      briefingText: result.data.briefingText ?? "",
      topPriorities: Array.isArray(result.data.topPriorities)
        ? result.data.topPriorities.slice(0, 6)
        : [],
      riskStatus: result.data.riskStatus ?? "NOMINAL",
    },
  };
}

/* ---------------- J.A.R.V.I.S chat / counseling ---------------- */

export interface GeminiJarvisReply {
  intent: string;
  replyText: string;
  navigatePath?: string;
  addToCartItems: { drugId: string; drugName: string; qty: number; unit: string }[];
}

export async function askGeminiJarvis(params: {
  query: string;
  mode?: "command" | "clinical" | "counseling" | "triage" | "regimen" | "executive_pnl";
  language: AiLanguage;
  allergies?: string[];
  cartNames?: string[];
  lastReferencedDrugName?: string;
  catalog: SanitizedCatalogItem[];
  summaryContext?: string;
}): Promise<GeminiResult<GeminiJarvisReply>> {
  if (!isGeminiConfigured()) return UNAVAILABLE;
  const injection = detectPromptInjectionAttempt(params.query);
  if (injection.blocked) {
    return {
      ok: false,
      unavailable: false,
      reason: injection.reason || "Blocked by Zero-Trust AI Shield.",
    };
  }
  const catalog = params.catalog.slice(0, 150);
  const outboundEnvelope = JSON.stringify({
    mode: params.mode ?? "command",
    query: redactPiiText(params.query, 800),
    patientAllergies: (params.allergies ?? []).map((a) => redactPiiText(a, 64)),
    activeCartMedicines: params.cartNames ?? [],
    lastReferencedDrug: params.lastReferencedDrugName
      ? redactPiiText(params.lastReferencedDrugName, 140)
      : undefined,
    pharmacySummary: redactPiiText(params.summaryContext || "", 1600),
    catalogSubset: catalog,
  });
  const piiAudit = auditZeroPiiCompliance(outboundEnvelope);
  if (!piiAudit.clean) {
    return {
      ok: false,
      unavailable: false,
      reason: `Zero-PII Firewall blocked request: ${piiAudit.violations.join(", ")}`,
    };
  }
  const result = await generateGeminiJson<Partial<GeminiJarvisReply>>({
    systemInstruction:
      `You are J.A.R.V.I.S, the pharmacy copilot inside RaOne Suwa Seva. ${langInstruction(params.language)} ` +
      "Available app routes: /dashboard, /pos, /debtors, /compliance, /operations, /drugs, /stock, /orders, /suppliers, /reports, /audit, /staff, /settings, /assistant. " +
      "When user asks to add medicines to POS, ONLY output addToCartItems matching exact `id`, `name`, and `unit` from catalogSubset and cap quantity at `available`. " +
      "Never suggest overriding critical allergies, pregnancy Category D/X locks, or red-flag emergency symptoms without clinician evaluation.",
    parts: [{ text: outboundEnvelope }],
    responseSchema: {
      type: "OBJECT",
      properties: {
        intent: {
          type: "STRING",
          description:
            "One of ADD_TO_CART, NAVIGATE, REORDER_ADVICE, EXPIRY_CHECK, BRIEFING, CLINICAL_EXPLAIN, COUNSELING, GENERAL",
        },
        replyText: { type: "STRING" },
        navigatePath: { type: "STRING" },
        addToCartItems: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              drugId: { type: "STRING" },
              drugName: { type: "STRING" },
              qty: { type: "INTEGER" },
              unit: { type: "STRING" },
            },
            required: ["drugId", "drugName", "qty", "unit"],
          },
        },
      },
      required: ["intent", "replyText"],
    },
  });
  if (!result.ok) return result;
  const allowedIds = new Set(catalog.map((c) => c.id));
  return {
    ok: true,
    model: result.model,
    data: {
      intent: result.data.intent ?? "GENERAL",
      replyText: result.data.replyText ?? "",
      navigatePath:
        result.data.navigatePath && result.data.navigatePath.startsWith("/")
          ? result.data.navigatePath
          : undefined,
      addToCartItems: (result.data.addToCartItems ?? []).filter(
        (item) =>
          allowedIds.has(item.drugId) &&
          Number.isFinite(item.qty) &&
          item.qty > 0,
      ),
    },
  };
}

/* ---------------- Prescription vision OCR ---------------- */

export interface GeminiPrescriptionItem {
  rawText: string;
  matchedDrugId: string;
  matchedDrugName: string;
  quantity: number;
  dosageDirections: string;
  confidence: "HIGH" | "REVIEW";
}

export async function scanPrescriptionWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  catalog: SanitizedCatalogItem[];
}): Promise<
  GeminiResult<{ items: GeminiPrescriptionItem[]; pharmacistNote: string }>
> {
  if (!isGeminiConfigured()) return UNAVAILABLE;
  let imageData: { cleanBase64: string; mimeType: string };
  try {
    imageData = validateBase64Image(params.imageBase64, params.mimeType);
  } catch (err) {
    return {
      ok: false,
      unavailable: false,
      reason: err instanceof Error ? err.message : "Invalid image upload",
    };
  }
  const catalog = params.catalog.slice(0, 150).map((c) => ({
    id: c.id,
    name: c.name,
    genericName: c.genericName,
    unit: c.unit,
    available: c.available,
  }));
  const result = await generateGeminiJson<{
    items?: {
      rawText: string;
      matchedDrugId?: string;
      matchedDrugName?: string;
      quantity: number;
      dosageDirections: string;
      confidence: string;
    }[];
    pharmacistNote?: string;
  }>({
    systemInstruction:
      "You are a pharmacy prescription OCR assistant. Prioritize patient safety: never guess ambiguous handwritten medicine names; set confidence to REVIEW instead.",
    parts: [
      { inlineData: { mimeType: imageData.mimeType, data: imageData.cleanBase64 } },
      {
        text:
          "Extract ONLY prescribed medicine names, strengths, quantities, and dosage directions from this prescription image and match against our pharmacy SKU catalog JSON below. " +
          "DO NOT return any patient name, NIC, phone number, address, or doctor identity in the output. " +
          `Mark confidence as "REVIEW" whenever handwriting is unclear or no exact catalog SKU matches.\nCatalog:\n${JSON.stringify(catalog)}`,
      },
    ],
    responseSchema: {
      type: "OBJECT",
      properties: {
        items: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              rawText: { type: "STRING" },
              matchedDrugId: { type: "STRING" },
              matchedDrugName: { type: "STRING" },
              quantity: { type: "INTEGER" },
              dosageDirections: { type: "STRING" },
              confidence: { type: "STRING" },
            },
            required: ["rawText", "quantity", "dosageDirections", "confidence"],
          },
        },
        pharmacistNote: { type: "STRING" },
      },
      required: ["items", "pharmacistNote"],
    },
  });
  if (!result.ok) return result;
  const validCatalogIds = new Map(catalog.map((c) => [c.id, c]));
  const items = (result.data.items ?? []).map((item) => {
    const cat = item.matchedDrugId ? validCatalogIds.get(item.matchedDrugId) : undefined;
    return {
      rawText: item.rawText,
      matchedDrugId: cat?.id ?? "",
      matchedDrugName: cat?.name ?? item.matchedDrugName ?? item.rawText,
      quantity: Math.max(1, Math.round(item.quantity || 1)),
      dosageDirections: item.dosageDirections || "",
      confidence: (cat && item.confidence === "HIGH" ? "HIGH" : "REVIEW") as
        | "HIGH"
        | "REVIEW",
    };
  });
  return {
    ok: true,
    model: result.model,
    data: {
      items,
      pharmacistNote:
        result.data.pharmacistNote ??
        "Verify extracted medicines and quantities before completing sale.",
    },
  };
}

/* ---------------- Voice transcription fallback ----------------
 * Default voice path is the browser Web Speech API (free, on-device where
 * supported). This BYOK transcription is only a fallback for browsers
 * without SpeechRecognition. TTS is Web Speech speechSynthesis only. */

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  language: AiLanguage;
}): Promise<GeminiResult<string>> {
  if (!isGeminiConfigured()) return UNAVAILABLE;
  let audioData: { cleanBase64: string; mimeType: string };
  try {
    audioData = validateBase64Audio(params.audioBase64, params.mimeType);
  } catch (err) {
    return {
      ok: false,
      unavailable: false,
      reason: err instanceof Error ? err.message : "Invalid audio upload",
    };
  }
  const langLabel =
    params.language === "si"
      ? "Sinhala"
      : params.language === "ta"
        ? "Tamil"
        : "English";
  return generateGeminiText({
    systemInstruction:
      "Transcribe the pharmacy voice command exactly. Output only the transcript text, no commentary.",
    parts: [
      { inlineData: { mimeType: audioData.mimeType, data: audioData.cleanBase64 } },
      { text: `Transcribe this ${langLabel} voice command.` },
    ],
  });
}
