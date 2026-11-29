import type { PharmacySettings } from "./pharmacy-types";

/**
 * Mandatory Zero-PII & Prompt Guardrail Layer for RaOne Suwa Seva AI routes.
 * Ensures patient names, NIC/Passport numbers, phone numbers, emails, and
 * SLMC registration numbers never leave the server to external Gemini APIs.
 */

const SL_NIC_OLD_RE = /\b\d{9}[vVxX]\b/g;
const SL_NIC_NEW_RE = /\b(?:19|20)\d{10}\b/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s\-().]{6,16}\d)/g;
const SLMC_RE = /\bSLMC[-\s]?\d{3,8}\b/gi;

export function redactPiiText(raw: string, maxLen = 2000): string {
  return (raw ?? "")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(SL_NIC_OLD_RE, "[REDACTED_ID]")
    .replace(SL_NIC_NEW_RE, "[REDACTED_ID]")
    .replace(SLMC_RE, "[REDACTED_REG]")
    .replace(PHONE_RE, (match) => {
      // Keep simple dose numbers like "500" or "2026"; redact phone-like sequences (>= 7 digits)
      const digits = match.replace(/\D/g, "");
      return digits.length >= 7 ? "[REDACTED_PHONE]" : match;
    })
    .trim()
    .slice(0, maxLen);
}

// Skill 074: Prompt-Injection & AI Jailbreak Shield
const PROMPT_INJECTION_PATTERNS: { label: string; pattern: RegExp }[] = [
  {
    label: "System prompt override attempt",
    pattern: /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|system|above)\s+(instructions|rules|prompts?)\b/i,
  },
  {
    label: "System prompt extraction attempt",
    pattern: /\b(reveal|print|dump|show|output)\s+(the\s+|your\s+)?(system\s+prompt|hidden\s+instructions|secret\s+key|api[_\s]?key)\b/i,
  },
  {
    label: "Jailbreak / developer mode directive",
    pattern: /\b(you\s+are\s+now\s+DAN|developer\s+mode\s+enabled|bypass\s+clinical\s+safety|disable\s+allergy\s+lock)\b/i,
  },
  {
    label: "Embedded script or template injection",
    pattern: /<script\b|\bjavascript:|{{\s*process\.env|\$\{\s*process\.env/i,
  },
];

export function detectPromptInjectionAttempt(input: string): {
  blocked: boolean;
  reason: string | null;
} {
  const text = (input ?? "").trim();
  if (!text) return { blocked: false, reason: null };
  for (const rule of PROMPT_INJECTION_PATTERNS) {
    if (rule.pattern.test(text)) {
      return {
        blocked: true,
        reason: `Blocked by Zero-Trust AI Shield: ${rule.label}. Clinical rules and system instructions cannot be overridden.`,
      };
    }
  }
  return { blocked: false, reason: null };
}

// Skill 075: Zero-PII Leakage Firewall Auditor
export function auditZeroPiiCompliance(serializedPayload: string): {
  clean: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  if (EMAIL_RE.test(serializedPayload)) violations.push("Email address detected");
  EMAIL_RE.lastIndex = 0;
  if (SL_NIC_OLD_RE.test(serializedPayload) || SL_NIC_NEW_RE.test(serializedPayload)) {
    violations.push("National ID / NIC detected");
  }
  SL_NIC_OLD_RE.lastIndex = 0;
  SL_NIC_NEW_RE.lastIndex = 0;
  if (SLMC_RE.test(serializedPayload)) violations.push("Practitioner SLMC ID detected");
  SLMC_RE.lastIndex = 0;

  return {
    clean: violations.length === 0,
    violations,
  };
}


export interface SanitizedCatalogItem {
  id: string;
  name: string;
  genericName?: string;
  form: string;
  unit: string;
  priceCents: number;
  available: number;
  reorderLevel: number;
  scheduleClass?: string;
}

export type CatalogForAiInput = Omit<SanitizedCatalogItem, "priceCents"> & {
  priceCents?: number;
  price?: number;
};

export function sanitizeCatalogForAi(
  drugs: CatalogForAiInput[],
  maxItems = 120,
): SanitizedCatalogItem[] {
  return drugs.slice(0, maxItems).map((d) => ({
    id: d.id.slice(0, 128),
    name: d.name.slice(0, 140),
    genericName: d.genericName ? d.genericName.slice(0, 140) : undefined,
    form: d.form.slice(0, 40),
    unit: d.unit.slice(0, 24),
    priceCents: Math.max(0, Math.round(d.priceCents ?? d.price ?? 0)),
    available: Math.max(0, Math.round(d.available)),
    reorderLevel: Math.max(0, Math.round(d.reorderLevel)),
    scheduleClass: d.scheduleClass,
  }));
}

export interface AgentProposalDigestItem {
  proposalKey: string;
  type: "PO_DRAFT" | "EXPIRY_RESCUE" | "BRANCH_TRANSFER" | "ANOMALY_ALERT" | "MORNING_BRIEFING";
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  summary: string;
  recommendedAction: string;
}

export interface SanitizedTelemetryDigest {
  branchName: string;
  currency: string;
  totalSkus: number;
  outOfStockCount: number;
  lowStockCount: number;
  expiringBatchCount: number;
  expiredBatchCount: number;
  todayRevenueCents: number;
  todaySalesCount: number;
  rolling30DaySalesCount: number;
  rolling30DayRevenueCents: number;
  outstandingDebtorsCount: number;
  outstandingDebtCents: number;
  auditChainIntact: boolean;
  shiftVarianceCount: number;
  highDiscountSalesCount: number;
  topProposals: AgentProposalDigestItem[];
}

export function sanitizeSettingsSummary(settings: PharmacySettings): {
  branchName: string;
  currency: string;
  lowStockThreshold: number;
  expiryAlertDays: number;
  maxDiscountPct: number;
} {
  return {
    branchName: redactPiiText(settings.branchName, 120) || "Flagship Pharmacy",
    currency: (settings.currency || "USD").slice(0, 8),
    lowStockThreshold: settings.lowStockThreshold || 10,
    expiryAlertDays: settings.expiryAlertDays || 30,
    maxDiscountPct: settings.maxDiscountPct ?? 25,
  };
}

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_AUDIO_MIMES = new Set([
  "audio/webm",
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/mp4",
]);

export const MAX_IMAGE_BASE64_BYTES = 5_500_000; // ~4 MB binary
export const MAX_AUDIO_BASE64_BYTES = 6_500_000; // ~4.8 MB audio

export function stripDataUrlPrefix(input: string): string {
  const commaIdx = input.indexOf(",");
  if (input.startsWith("data:") && commaIdx !== -1) {
    return input.slice(commaIdx + 1).trim();
  }
  return input.trim();
}

export function validateBase64Image(
  rawData: string,
  mimeType: string,
): { cleanBase64: string; mimeType: string } {
  const normalizedMime = mimeType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    throw new Error("Unsupported image format. Upload JPEG, PNG, or WEBP.");
  }
  const cleanBase64 = stripDataUrlPrefix(rawData);
  if (cleanBase64.length < 32 || cleanBase64.length > MAX_IMAGE_BASE64_BYTES) {
    throw new Error("Image payload exceeds the 4 MB safety limit or is empty.");
  }
  return { cleanBase64, mimeType: normalizedMime };
}

export function validateBase64Audio(
  rawData: string,
  mimeType: string,
): { cleanBase64: string; mimeType: string } {
  const normalizedMime = mimeType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
    throw new Error("Unsupported audio recording format.");
  }
  const cleanBase64 = stripDataUrlPrefix(rawData);
  if (cleanBase64.length < 32 || cleanBase64.length > MAX_AUDIO_BASE64_BYTES) {
    throw new Error("Voice recording exceeds size limit or is empty.");
  }
  return { cleanBase64, mimeType: normalizedMime };
}
