import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export class GeminiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiConfigError";
  }
}

export const AI_MODELS = {
  FAST_MULTIMODAL: "gemini-4-hydrogen",
  AUDIO_TRANSCRIBE: "gemini-3.5-transcribe",
  TEXT_TO_SPEECH: "gemini-3.8-flash-lite-tts",
} as const;

export function getServerGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not configured on the server. Add it in deployment Secrets to enable cloud AI capabilities.",
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 2,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("UNAVAILABLE");
      if (!isTransient || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 450 * attempt));
    }
  }
  throw lastError;
}

export function mapGeminiError(err: unknown): {
  status: number;
  message: string;
} {
  if (err instanceof GeminiConfigError) {
    return { status: 503, message: err.message };
  }
  const msg = err instanceof Error ? err.message : "Upstream AI request failed.";
  if (msg.includes("API_KEY_INVALID") || msg.includes("PERMISSION_DENIED") || msg.includes("403")) {
    return {
      status: 502,
      message: "Gemini API key was rejected. Verify GEMINI_API_KEY in Settings -> Secrets.",
    };
  }
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return {
      status: 429,
      message: "AI rate limit temporarily reached. Please retry in a few seconds.",
    };
  }
  if (msg.includes("NOT_FOUND") || msg.includes("404")) {
    return {
      status: 502,
      message: `Requested Gemini model is unavailable: ${msg}`,
    };
  }
  return { status: 502, message: msg };
}

export { ThinkingLevel };
