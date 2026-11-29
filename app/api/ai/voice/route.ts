import { NextRequest } from "next/server";
import { z } from "zod";
import { detectPromptInjectionAttempt, redactPiiText, validateBase64Audio } from "@/lib/ai-sanitizer";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";
import {
  AI_MODELS,
  getServerGeminiClient,
  mapGeminiError,
  withGeminiRetry,
} from "@/lib/gemini-server";

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

const VoiceActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("transcribe"),
    audioBase64: z.string().min(32).max(7_000_000),
    mimeType: z.string().min(5).max(80),
    language: z.enum(["en", "si", "ta"]).default("en"),
  }),
  z.object({
    action: z.literal("speak"),
    text: z.string().min(1).max(1200),
    language: z.enum(["en", "si", "ta"]).default("en"),
  }),
]);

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

  const parsed = VoiceActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid voice payload" },
      { status: 400, headers: HEADERS },
    );
  }

  if (parsed.data.action === "speak") {
    const injection = detectPromptInjectionAttempt(parsed.data.text);
    if (injection.blocked) {
      return Response.json(
        { error: injection.reason || "Blocked speech input" },
        { status: 400, headers: HEADERS },
      );
    }
  }

  try {
    const ai = getServerGeminiClient();

    if (parsed.data.action === "transcribe") {
      let audioData: { cleanBase64: string; mimeType: string };
      try {
        audioData = validateBase64Audio(parsed.data.audioBase64, parsed.data.mimeType);
      } catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : "Invalid audio payload" },
          { status: 400, headers: HEADERS },
        );
      }

      const langHint =
        parsed.data.language === "si"
          ? "Sinhala or English"
          : parsed.data.language === "ta"
            ? "Tamil or English"
            : "English";

      const res = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: AI_MODELS.AUDIO_TRANSCRIBE,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: audioData.mimeType,
                  data: audioData.cleanBase64,
                },
              },
              {
                text: `Transcribe this ${langHint} pharmacy staff voice command accurately, preserving medicine names and numbers verbatim. Output only the clean transcript.`,
              },
            ],
          },
        }),
      );

      return Response.json(
        {
          transcript: redactPiiText(res.text ?? "", 800),
          model: AI_MODELS.AUDIO_TRANSCRIBE,
        },
        { headers: HEADERS },
      );
    }

    // TTS via gemini-3.8-flash-lite-tts (unary WAV output)
    const cleanSpeechText = redactPiiText(parsed.data.text, 1000);
    const ttsRes = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: AI_MODELS.TEXT_TO_SPEECH,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: cleanSpeechText,
                speechMetadata: {
                  style: "Clear, calm, helpful clinical assistant",
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" },
            },
          },
        },
      }),
    );

    const base64Wav =
      ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? "";

    return Response.json(
      {
        audioBase64: base64Wav,
        mimeType: "audio/wav",
        model: AI_MODELS.TEXT_TO_SPEECH,
      },
      { headers: HEADERS },
    );
  } catch (err) {
    const mapped = mapGeminiError(err);
    return Response.json({ error: mapped.message }, { status: mapped.status, headers: HEADERS });
  }
}
