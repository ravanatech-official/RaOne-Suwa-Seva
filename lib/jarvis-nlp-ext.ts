import type { AiLanguage, DrugWithLiveStock, PaymentMethod } from "./pharmacy-types";

// Logic 51: Singlish / Tanglish / Phonetic Typo-Tolerant SKU Matcher
const SINGLISH_TANGLISH_ALIASES: Record<string, string[]> = {
  "sugar pethi": ["metformin", "glibenclamide", "insulin", "diabetes"],
  "seeni pethi": ["metformin", "diabetes"],
  "sugar": ["metformin", "glibenclamide", "insulin"],
  "pressure": ["amlodipine", "losartan", "atenolol", "cardio"],
  "presar": ["amlodipine", "losartan"],
  "una pethi": ["paracetamol", "panadol"],
  "oluva kakkuma": ["paracetamol", "ibuprofen"],
  "kakkuma": ["paracetamol", "ibuprofen", "diclofenac"],
  "gastritis": ["omeprazole", "pantoprazole", "antacid"],
  "bada davilla": ["omeprazole"],
  "sema": ["amoxicillin", "cetirizine", "salbutamol", "azithromycin"],
  "kassa": ["salbutamol", "cough", "bromhexine"],
  "paracetmol": ["paracetamol"],
  "paracetomal": ["paracetamol"],
  "amoxilin": ["amoxicillin"],
  "amoxicilin": ["amoxicillin"],
  "cetrizin": ["cetirizine"],
  "atorvastin": ["atorvastatin"],
  "omeprozol": ["omeprazole"],
};

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function phoneticFuzzySkuSearch(
  query: string,
  drugs: DrugWithLiveStock[],
): DrugWithLiveStock[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const expandedTokens = new Set<string>(q.split(/\s+/).filter((t) => t.length >= 2));
  for (const [alias, targets] of Object.entries(SINGLISH_TANGLISH_ALIASES)) {
    if (q.includes(alias)) {
      for (const t of targets) expandedTokens.add(t);
    }
  }

  const scored: { drug: DrugWithLiveStock; score: number }[] = [];
  for (const d of drugs) {
    const hay = `${d.name} ${d.genericName ?? ""} ${d.category ?? ""}`.toLowerCase();
    const words = hay.split(/\s+/).filter((w) => w.length >= 3);
    let score = 0;
    if (hay.includes(q)) score += 100;
    for (const tok of expandedTokens) {
      if (hay.includes(tok)) {
        score += 45;
        continue;
      }
      for (const w of words) {
        const dist = levenshtein(tok, w.slice(0, tok.length + 2));
        if (dist <= 2 && tok.length >= 4) {
          score += 30 - dist * 10;
          break;
        }
      }
    }
    if (score > 0) scored.push({ drug: d, score });
  }

  return scored.sort((a, b) => b.score - a.score).map((x) => x.drug);
}

// Logic 52: Handwriting OCR Confidence Heatmap Scorer
export function scoreHandwritingConfidence(item: {
  matchedDrugId?: string;
  drugName: string;
  dosageNote?: string;
  qty: number;
}): { confidencePct: number; tier: "HIGH" | "MEDIUM" | "LOW"; note: string } {
  let score = 45;
  if (item.matchedDrugId) score += 35;
  if (item.drugName.trim().length >= 5) score += 10;
  if (item.dosageNote && /\d+\s*(mg|ml|bd|tds|od|prn)/i.test(item.dosageNote)) score += 10;
  if (item.qty <= 0 || item.qty > 120) score -= 15;
  const clamped = Math.max(15, Math.min(99, score));
  const tier = clamped >= 85 ? "HIGH" : clamped >= 60 ? "MEDIUM" : "LOW";
  return {
    confidencePct: clamped,
    tier,
    note:
      tier === "HIGH"
        ? "Strong catalog match & clear regimen"
        : tier === "MEDIUM"
          ? "Verify strength / dosage visually against Rx"
          : "Low OCR certainty — mandatory pharmacist review",
  };
}

// Logic 53: Supplier Invoice Text / OCR Auto-GRN Prefill Parser
export interface ParsedGrnLine {
  drugId: string;
  drugName: string;
  batchNo: string;
  quantity: number;
  buyingPriceCents: number;
  expiryIso: string;
}

export function parseSupplierInvoiceTextForGrn(
  rawText: string,
  drugs: DrugWithLiveStock[],
): ParsedGrnLine[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const results: ParsedGrnLine[] = [];

  for (const line of lines) {
    const parts = line.split(/[,\t|;]+/).map((p) => p.trim());
    if (parts.length < 2) continue;
    const drugHits = phoneticFuzzySkuSearch(parts[0], drugs);
    const matched = drugHits[0];
    if (!matched) continue;

    const batchNo = parts[1] && !/^\d+$/.test(parts[1]) ? parts[1] : `GRN-${Date.now().toString().slice(-4)}`;
    const qtyCandidate = parts.find((p, idx) => idx >= 1 && /^\d{1,5}$/.test(p));
    const quantity = Math.max(1, Number(qtyCandidate ?? 20));
    const priceCandidate = parts.find((p, idx) => idx >= 2 && /^\d+(\.\d{1,2})?$/.test(p) && p !== qtyCandidate);
    const buyingPriceCents = priceCandidate
      ? Math.max(1, Math.round(Number(priceCandidate) * 100))
      : Math.max(1, Math.round(matched.price * 0.65));
    const dateCandidate = parts.find((p) => /^\d{4}-\d{2}-\d{2}$/.test(p));
    const fallbackDate = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);

    results.push({
      drugId: matched.id,
      drugName: matched.name,
      batchNo,
      quantity,
      buyingPriceCents,
      expiryIso: dateCandidate ?? fallbackDate,
    });
  }

  return results;
}

// Logic 54: Hands-Free Voice Stock Audit Parser
export function parseVoiceStockAuditCommand(
  query: string,
  drugs: DrugWithLiveStock[],
): { matched: boolean; drug?: DrugWithLiveStock; countedQty?: number; batchNo?: string } {
  if (!/\b(stock\s*audit|cycle\s*count|physical\s*count|audit\s*count)\b/i.test(query)) {
    return { matched: false };
  }
  const qtyMatch = query.match(/(?:count|qty|units?|=|:)\s*(\d{1,6})/i) || query.match(/\b(\d{1,5})\b$/);
  const batchMatch = query.match(/batch\s+([a-z0-9\-]+)/i);
  const hits = phoneticFuzzySkuSearch(query.replace(/stock\s*audit|cycle\s*count|count|batch\s+\S+/gi, ""), drugs);
  if (hits.length === 0 || !qtyMatch) return { matched: false };

  return {
    matched: true,
    drug: hits[0],
    countedQty: Math.max(0, Number(qtyMatch[1])),
    batchNo: batchMatch ? batchMatch[1].toUpperCase() : undefined,
  };
}

// Logic 56: Zero-Cost Semantic Query LRU Cache
const QUERY_CACHE = new Map<string, { answer: string; cachedAt: number }>();
const CACHE_TTL_MS = 10 * 60_000;

export function getCachedJarvisReply(key: string): string | null {
  const norm = key.trim().toLowerCase();
  const hit = QUERY_CACHE.get(norm);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > CACHE_TTL_MS) {
    QUERY_CACHE.delete(norm);
    return null;
  }
  return hit.answer;
}

export function setCachedJarvisReply(key: string, answer: string): void {
  const norm = key.trim().toLowerCase();
  if (QUERY_CACHE.size >= 40) {
    const firstKey = QUERY_CACHE.keys().next().value;
    if (firstKey) QUERY_CACHE.delete(firstKey);
  }
  QUERY_CACHE.set(norm, { answer, cachedAt: Date.now() });
}

// Logic 57: Screen-Aware J.A.R.V.I.S Contextual Prompts
export function getScreenAwareJarvisPrompts(pathname: string): string[] {
  if (pathname.startsWith("/pos")) {
    return [
      "Add 10 Paracetamol 500mg to cart",
      "Check sugar pethi stock availability",
      "Counsel patient for Metformin & Amoxicillin",
    ];
  }
  if (pathname.startsWith("/stock")) {
    return [
      "Show expiring batches and rescue plan",
      "Stock audit Paracetamol count 45",
      "What items need reorder right now?",
    ];
  }
  if (pathname.startsWith("/reports")) {
    return [
      "Filter last 7 days card sales",
      "Summarize today's revenue and low stock",
    ];
  }
  if (pathname.startsWith("/compliance") || pathname.startsWith("/audit")) {
    return [
      "Check SHA-256 audit integrity & morning watch",
      "Open controlled drug compliance summary",
    ];
  }
  return [
    "Give me today's Morning Watch briefing",
    "What medicines are low stock or expiring?",
    "Add 10 Paracetamol 500mg",
  ];
}

// Logic 58: Natural-Language Report Filter Parser
export function parseNaturalLanguageReportFilter(query: string): {
  daysWindow: number | null;
  paymentMethod: PaymentMethod | "ALL";
  keyword: string;
} {
  const lower = query.toLowerCase();
  let daysWindow: number | null = null;
  const daysMatch = lower.match(/last\s+(\d{1,3})\s+days?/i);
  if (daysMatch) daysWindow = Math.max(1, Number(daysMatch[1]));
  else if (/\btoday\b/.test(lower)) daysWindow = 1;
  else if (/\bthis\s+week\b/.test(lower)) daysWindow = 7;
  else if (/\bthis\s+month\b/.test(lower)) daysWindow = 30;

  let paymentMethod: PaymentMethod | "ALL" = "ALL";
  if (/\bcash\b/.test(lower)) paymentMethod = "CASH";
  else if (/\bcard\b/.test(lower)) paymentMethod = "CARD";
  else if (/\bdigital|qr\b/.test(lower)) paymentMethod = "DIGITAL";
  else if (/\binsurance\b/.test(lower)) paymentMethod = "INSURANCE";

  const stripped = lower
    .replace(/last\s+\d+\s+days?|today|this\s+week|this\s+month|cash|card|digital|qr|insurance|sales|filter|show/gi, "")
    .trim();

  return { daysWindow, paymentMethod, keyword: stripped };
}

// Logic 59: Visual Pictogram Medication Labels
export function buildVisualPictogramLabel(
  drugName: string,
  category: string | undefined,
  lang: AiLanguage,
): { icons: string; line: string } {
  const lower = `${drugName} ${category ?? ""}`.toLowerCase();
  const isBeforeMeal = /omeprazole|pantoprazole|levothyroxine/.test(lower);
  const isBedtime = /simvastatin|atorvastatin|cetirizine/.test(lower);

  if (isBeforeMeal) {
    return {
      icons: "☀️ · 🍽️❌ Before Meal",
      line:
        lang === "si"
          ? "☀️ උදේ ආහාරයට පැය ½ කට පෙර ගන්න"
          : lang === "ta"
            ? "☀️ காலை உணவுக்கு 30 நிமிடம் முன்"
            : "☀️ 1 dose 30 mins BEFORE breakfast",
    };
  }
  if (isBedtime) {
    return {
      icons: "🌙 · 🍽️ After Dinner",
      line:
        lang === "si"
          ? "🌙 රාත්‍රී ආහාරයෙන් පසු නින්දට පෙර"
          : lang === "ta"
            ? "🌙 இரவு உணவுக்குப் பின் படுக்கைக்கு முன்"
            : "🌙 1 dose AFTER dinner / bedtime",
    };
  }
  return {
    icons: "☀️ 🌙 · 🍽️ After Meals",
    line:
      lang === "si"
        ? "☀️ උදේ + 🌙 රාත්‍රී ආහාරයෙන් පසු"
        : lang === "ta"
          ? "☀️ காலை + 🌙 இரவு உணவுக்குப் பின்"
          : "☀️ Morning & 🌙 Night AFTER food",
  };
}

// Logic 60: Guided NMRA Adverse Drug Reaction (ADR) Intake Draft Generator
export function generateNmraAdrDraft(params: {
  drugName: string;
  batchNo: string;
  patientAge: string;
  reactionSummary: string;
  severity: "MILD" | "MODERATE" | "SEVERE";
  reporterName: string;
}): string {
  return [
    "NMRA PHARMACOVIGILANCE — SUSPECTED ADR FORM DRAFT",
    `Report Timestamp (UTC): ${new Date().toISOString()}`,
    `Suspected Medicine: ${params.drugName} (Batch: ${params.batchNo || "Unknown"})`,
    `Patient Age / Group: ${params.patientAge || "Adult"}`,
    `Reaction Severity: ${params.severity}`,
    `Clinical Description: ${params.reactionSummary}`,
    `Action Taken: Batch quarantined for review; prescriber notified.`,
    `Reported By: ${params.reporterName}`,
  ].join("\n");
}

// Skill 034: Pharmacist Latin Abbreviation & Slang Expander
const SIG_ABBREVIATIONS: Record<string, { freqPerDay: number; en: string; si: string }> = {
  OD: { freqPerDay: 1, en: "Once daily", si: "දිනකට 1 වරක්" },
  OM: { freqPerDay: 1, en: "Every morning", si: "සෑම උදෑසනකම" },
  ON: { freqPerDay: 1, en: "Every night", si: "සෑම රාත්‍රියකම" },
  HS: { freqPerDay: 1, en: "At bedtime", si: "නින්දට පෙර" },
  BD: { freqPerDay: 2, en: "Twice daily", si: "දිනකට 2 වරක්" },
  BID: { freqPerDay: 2, en: "Twice daily", si: "දිනකට 2 වරක්" },
  TDS: { freqPerDay: 3, en: "Three times daily", si: "දිනකට 3 වරක්" },
  TID: { freqPerDay: 3, en: "Three times daily", si: "දිනකට 3 වරක්" },
  QID: { freqPerDay: 4, en: "Four times daily", si: "දිනකට 4 වරක්" },
  AC: { freqPerDay: 0, en: "Before meals", si: "ආහාරයට පෙර" },
  PC: { freqPerDay: 0, en: "After meals", si: "ආහාරයෙන් පසු" },
  SOS: { freqPerDay: 1, en: "When required (emergency)", si: "අවශ්‍ය විට පමණක්" },
  PRN: { freqPerDay: 1, en: "As needed", si: "අවශ්‍ය වූ විට" },
  STAT: { freqPerDay: 1, en: "Immediately (single dose)", si: "වහාම" },
};

export function expandPharmacySigAbbreviations(rawSig: string, lang: AiLanguage = "en"): string {
  const tokens = rawSig.trim().split(/\s+/);
  const expanded = tokens.map((tok) => {
    const clean = tok.replace(/[^A-Za-z]/g, "").toUpperCase();
    const hit = SIG_ABBREVIATIONS[clean];
    if (!hit) return tok;
    return lang === "si" ? hit.si : hit.en;
  });
  return expanded.join(" ");
}

// Skill 092: Prescription Regimen & Total Quantity Calculator ("1 tds x 5/7" -> 15, "2 bd x 1/12" -> 120)
export function calculatePrescriptionSigQuantity(sig: string): {
  matched: boolean;
  dosePerAdmin: number;
  freqPerDay: number;
  days: number;
  totalQuantity: number;
  explanation: string;
} {
  const lower = sig.trim().toLowerCase();
  const doseMatch = lower.match(/^(\d+(?:\.\d+)?)\s+/);
  const dosePerAdmin = doseMatch ? Number(doseMatch[1]) : 1;

  let freqPerDay = 1;
  let freqLabel = "OD";
  for (const [abbr, info] of Object.entries(SIG_ABBREVIATIONS)) {
    if (info.freqPerDay > 0 && new RegExp(`\\b${abbr.toLowerCase()}\\b`).test(lower)) {
      freqPerDay = info.freqPerDay;
      freqLabel = abbr;
      break;
    }
  }

  let days = 0;
  const weekFrac = lower.match(/(\d+)\s*\/\s*7\b/);
  const monthFrac = lower.match(/(\d+)\s*\/\s*12\b/);
  const explicitDays = lower.match(/(?:for|x)\s*(\d+)\s*d(?:ays?)?\b/i);

  if (weekFrac) days = Number(weekFrac[1]);
  else if (monthFrac) days = Number(monthFrac[1]) * 30;
  else if (explicitDays) days = Number(explicitDays[1]);

  if (days <= 0) {
    return {
      matched: false,
      dosePerAdmin,
      freqPerDay,
      days: 0,
      totalQuantity: 0,
      explanation: "Specify duration e.g. '1 tds x 5/7' or '2 bd x 1/12'.",
    };
  }

  const totalQuantity = Math.ceil(dosePerAdmin * freqPerDay * days);
  return {
    matched: true,
    dosePerAdmin,
    freqPerDay,
    days,
    totalQuantity,
    explanation: `${dosePerAdmin} × ${freqLabel} (${freqPerDay}/day) × ${days} day(s) = ${totalQuantity} unit(s)`,
  };
}

// Skill 030: Elderly Large-Print Counseling Formatter
export function formatElderlyLargePrintGuide(
  lines: { drugName: string; timingLine: string }[],
  lang: AiLanguage = "en",
): string {
  const header =
    lang === "si"
      ? "=== රෝගියා සඳහා පැහැදිලි බෙහෙත් සටහන ==="
      : lang === "ta"
        ? "=== நோயாளிக்கான பெரிய எழுத்து மருந்து வழிகாட்டி ==="
        : "=== CLEAR PATIENT MEDICINE GUIDE ===";
  return [
    header,
    ...lines.map((l, i) => `${i + 1}. ${l.drugName.toUpperCase()}\n   -> ${l.timingLine}`),
  ].join("\n\n");
}

// Skill 038: Shift Handover Narrative Writer
export function generateShiftHandoverNarrative(params: {
  branchName: string;
  outgoingCashier: string;
  salesCount: number;
  expectedCashFormatted: string;
  varianceFormatted: string;
  lowStockCount: number;
  pendingProposalsCount: number;
}): string {
  return [
    `SHIFT HANDOVER SUMMARY · ${params.branchName}`,
    `Outgoing Staff: ${params.outgoingCashier}`,
    `Completed POS Bills: ${params.salesCount} | Expected Drawer Cash: ${params.expectedCashFormatted} (Variance: ${params.varianceFormatted})`,
    `Open Alerts: ${params.lowStockCount} low-stock SKU(s) · ${params.pendingProposalsCount} Autonomous Agent card(s) pending review.`,
    `Action for Incoming Shift: Verify vaccine fridge temperature (2°C–8°C) and review Schedule II/III register continuity.`,
  ].join("\n");
}

// Skill 028: Voice Multi-Item Stock Intake Command Parser ("intake Batch LOT-99 Amoxicillin qty 100")
export function parseVoiceStockIntakeCommand(
  query: string,
  drugs: DrugWithLiveStock[],
): { matched: boolean; drug?: DrugWithLiveStock; batchNo?: string; quantity?: number } {
  if (!/\b(intake|receive|grn|restock\s+batch)\b/i.test(query)) {
    return { matched: false };
  }
  const qtyMatch = query.match(/(?:qty|quantity|units?)\s+(\d{1,5})/i);
  const batchMatch = query.match(/batch\s+([A-Za-z0-9\-_]+)/i);
  const stripped = query.replace(/\b(intake|receive|grn|batch\s+\S+|qty\s+\d+|quantity\s+\d+)\b/gi, " ");
  const hits = phoneticFuzzySkuSearch(stripped, drugs);
  if (hits.length === 0 || !qtyMatch) return { matched: false };
  return {
    matched: true,
    drug: hits[0],
    batchNo: batchMatch ? batchMatch[1].toUpperCase() : undefined,
    quantity: Math.max(1, Number(qtyMatch[1])),
  };
}

// Skill 100: Final Dispensing Bag Check Discrepancy Verifier
export function verifyFinalBagVsCart(
  cartItems: { drugId: string; name: string; qty: number }[],
  scannedBarcodes: string[],
  catalog: DrugWithLiveStock[],
): { matchedAll: boolean; verifiedCount: number; missingNames: string[]; extraScans: string[] } {
  const byBarcode = new Map<string, DrugWithLiveStock>();
  for (const d of catalog) {
    if (d.barcode) byBarcode.set(d.barcode.trim().toLowerCase(), d);
  }
  const scannedCounts = new Map<string, number>();
  const extraScans: string[] = [];

  for (const code of scannedBarcodes) {
    const clean = code.trim().toLowerCase();
    if (!clean) continue;
    const drug = byBarcode.get(clean);
    if (!drug) {
      extraScans.push(code);
      continue;
    }
    scannedCounts.set(drug.id, (scannedCounts.get(drug.id) ?? 0) + 1);
  }

  const missingNames: string[] = [];
  let verifiedCount = 0;
  for (const item of cartItems) {
    const got = scannedCounts.get(item.drugId) ?? 0;
    if (got >= 1) {
      verifiedCount += 1;
    } else {
      missingNames.push(item.name);
    }
  }
  return {
    matchedAll: cartItems.length > 0 && missingNames.length === 0 && extraScans.length === 0,
    verifiedCount,
    missingNames,
    extraScans,
  };
}

